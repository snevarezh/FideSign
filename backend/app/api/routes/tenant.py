"""Tenant management routes for fidesign-iam (documents, retention policy, API Keys)."""

from __future__ import annotations

import secrets
from datetime import datetime, timedelta, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile
from pydantic import BaseModel

from app.core.config import Settings, get_settings
from app.db.database import get_db_pool
from app.schemas.iam import (
    ApiKeyCreatedResponse,
    ApiKeyCreateRequest,
    ApiKeyListItem,
    TenantDocumentItem,
    TenantSettingsResponse,
    TenantSettingsUpdate,
)
from app.services.audit_logs import (
    archive_audit_logs_to_gcs,
    export_audit_logs_csv_bytes,
    list_audit_batches,
    list_audit_logs,
    record_security_event,
    verify_audit_batch_integrity,
)
from app.services.audit_report import render_evidence_report_pdf
from app.services.auth import AuthenticatedActor, get_current_user, hash_secret
from app.services.email import get_email_provider
from app.services.evidence_store import db_get_evidence_by_uuid
from app.services.org_summary import get_organization_summary
from app.services.deletion_certificate import (
    create_deletion_certificate,
    generate_variable_challenge_word,
    render_deletion_certificate_pdf,
)
from app.services.plans import get_tenant_storage_usage, require_feature
from app.services.rbac import (
    ROLE_LABELS,
    TENANT_ROLES,
    can_manage_external_contacts,
    can_manage_internal_users,
    can_request_signatures,
    is_tenant_admin,
    normalize_role,
    require_role,
)
from app.services.retention import get_expiring_documents_for_tenant, run_retention_purge
from app.services.retention_catalog import RETENTION_CATEGORIES, RETENTION_CATEGORY_MAP
from app.services.storage import get_audit_storage_provider, get_storage_provider
from app.services.user_bulk_import import build_users_csv_template, process_users_csv_import
from app.services.user_erasure import (
    assess_user_erasure_risk,
    block_user_lfpdppp,
    erase_user_and_generate_certificate,
)

router = APIRouter(prefix="/v1/tenant", tags=["tenant"])


@router.get("/documents", response_model=list[TenantDocumentItem])
async def list_tenant_documents(
    trash: bool = Query(default=False),
    actor: AuthenticatedActor = Depends(get_current_user),
) -> list[TenantDocumentItem]:
    """Lista los documentos firmados activos o en papelera del tenant autenticado."""
    pool = get_db_pool()
    if pool is None:
        return []

    trash_filter = "AND deleted_at IS NOT NULL" if trash else "AND deleted_at IS NULL"

    async with pool.connection() as conn:
        cur = await conn.execute(
            f"""
            SELECT
                id::text, verification_uuid::text, title, document_type,
                assurance_level, status, signed_at, expires_at,
                doc_category, document_expires_at, deleted_at, purged_at
            FROM documents
            WHERE tenant_id = %s
              {trash_filter}
            ORDER BY COALESCE(deleted_at, created_at) DESC
            LIMIT 100
            """,
            (actor.tenant_id,),
        )
        rows = await cur.fetchall()

    return [
        TenantDocumentItem(
            document_id=r[0],
            verification_uuid=r[1],
            title=r[2],
            document_type=r[3],
            assurance_level=r[4],
            status=r[5],
            signed_at=r[6],
            expires_at=r[7],
            doc_category=r[8] or "operativo_general",
            document_expires_at=r[9],
            deleted_at=r[10],
            purged_at=r[11],
        )
        for r in rows
    ]


@router.get("/settings", response_model=TenantSettingsResponse)
async def get_tenant_settings(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> TenantSettingsResponse:
    """Consulta la configuración actual del tenant."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT id::text, name, rfc, plan, retention_days,
                   storage_custody_mode, kyc_retention_days,
                   deletion_mode, extra_storage_gb
            FROM tenants WHERE id = %s
            """,
            (actor.tenant_id,),
        )
        row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Tenant no encontrado.")

    return TenantSettingsResponse(
        tenant_id=row[0],
        name=row[1],
        rfc=row[2],
        plan=row[3],
        retention_days=row[4],
        storage_custody_mode=row[5] or "FIDESIGN_GCS",
        kyc_retention_days=int(row[6]) if row[6] is not None else 90,
        deletion_mode=row[7] or "AUTO",
        extra_storage_gb=int(row[8]) if row[8] is not None else 0,
    )


@router.patch("/settings", response_model=TenantSettingsResponse)
async def update_tenant_settings(
    payload: TenantSettingsUpdate,
    actor: AuthenticatedActor = Depends(get_current_user),
) -> TenantSettingsResponse:
    """Actualiza el nombre y la política de retención en GCS (LFPDPPP) del tenant."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    if payload.clear_retention or payload.retention_days is not None:
        require_feature(actor.plan, actor.role, "custom_retention", "Retención personalizada GCS")

    if payload.retention_days is not None and payload.retention_days < 0:
        raise HTTPException(
            status_code=400, detail="retention_days no puede ser negativo."
        )
    if payload.kyc_retention_days is not None and payload.kyc_retention_days < 0:
        raise HTTPException(
            status_code=400, detail="kyc_retention_days no puede ser negativo."
        )
    if payload.storage_custody_mode and payload.storage_custody_mode not in (
        "FIDESIGN_GCS",
        "CLIENT_OWN_REPO",
    ):
        raise HTTPException(status_code=400, detail="storage_custody_mode inválido.")
    if payload.deletion_mode and payload.deletion_mode not in ("AUTO", "MANUAL_ALERTS"):
        raise HTTPException(status_code=400, detail="deletion_mode debe ser 'AUTO' o 'MANUAL_ALERTS'.")

    async with pool.connection() as conn:
        if payload.deletion_mode:
            await conn.execute(
                "UPDATE tenants SET deletion_mode = %s WHERE id = %s",
                (payload.deletion_mode, actor.tenant_id),
            )
        if payload.storage_custody_mode:
            await conn.execute(
                "UPDATE tenants SET storage_custody_mode = %s WHERE id = %s",
                (payload.storage_custody_mode, actor.tenant_id),
            )
            if payload.storage_custody_mode == "CLIENT_OWN_REPO":
                await conn.execute(
                    "UPDATE tenants SET retention_days = 0, kyc_retention_days = 0 WHERE id = %s",
                    (actor.tenant_id,),
                )

        if payload.storage_custody_mode != "CLIENT_OWN_REPO":
            if payload.clear_retention:
                await conn.execute(
                    "UPDATE tenants SET retention_days = NULL WHERE id = %s",
                    (actor.tenant_id,),
                )
            elif payload.retention_days is not None:
                await conn.execute(
                    "UPDATE tenants SET retention_days = %s WHERE id = %s",
                    (payload.retention_days, actor.tenant_id),
                )
            if payload.kyc_retention_days is not None:
                await conn.execute(
                    "UPDATE tenants SET kyc_retention_days = %s WHERE id = %s",
                    (payload.kyc_retention_days, actor.tenant_id),
                )

        if payload.name and payload.name.strip():
            await conn.execute(
                "UPDATE tenants SET name = %s WHERE id = %s",
                (payload.name.strip(), actor.tenant_id),
            )

        cur = await conn.execute(
            """
            SELECT id::text, name, rfc, plan, retention_days,
                   storage_custody_mode, kyc_retention_days,
                   deletion_mode, extra_storage_gb
            FROM tenants WHERE id = %s
            """,
            (actor.tenant_id,),
        )
        row = await cur.fetchone()
        await conn.commit()

    return TenantSettingsResponse(
        tenant_id=row[0],
        name=row[1],
        rfc=row[2],
        plan=row[3],
        retention_days=row[4],
        storage_custody_mode=row[5] or "FIDESIGN_GCS",
        kyc_retention_days=int(row[6]) if row[6] is not None else 90,
        deletion_mode=row[7] or "AUTO",
        extra_storage_gb=int(row[8]) if row[8] is not None else 0,
    )


@router.get("/storage")
async def get_tenant_storage(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> dict:
    """Consulta el consumo de almacenamiento aislado en GCS y cuota disponible del tenant."""
    pool = get_db_pool()
    if pool is None:
        return {}
    async with pool.connection() as conn:
        cur = await conn.execute(
            "SELECT extra_storage_gb FROM tenants WHERE id = %s::uuid",
            (actor.tenant_id,),
        )
        row = await cur.fetchone()
        extra_gb = int(row[0]) if row and row[0] is not None else 0
        return await get_tenant_storage_usage(
            conn,
            tenant_id=actor.tenant_id,
            plan_code=actor.plan,
            is_superadmin=actor.is_superadmin,
            extra_storage_gb=extra_gb,
        )


@router.get("/retention/alerts")
async def get_tenant_retention_alerts(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> list[dict]:
    """Lista los documentos fuera de vigencia o próximos a vencer retención (<= 30 días)."""
    pool = get_db_pool()
    if pool is None:
        return []
    async with pool.connection() as conn:
        return await get_expiring_documents_for_tenant(conn, tenant_id=actor.tenant_id)


@router.post("/retention/purge")
async def trigger_tenant_retention_purge(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> dict[str, int]:
    """Ejecuta la purga inmediata de binarios expirados para el tenant autenticado."""
    return await run_retention_purge(tenant_id=actor.tenant_id)


@router.get("/api-keys", response_model=list[ApiKeyListItem])
async def list_api_keys(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> list[ApiKeyListItem]:
    """Lista las API Keys del tenant (solo prefijo y estado, nunca el secreto)."""
    pool = get_db_pool()
    if pool is None:
        return []

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT id::text, name, prefix, is_active, last_used_at, created_at
            FROM api_keys
            WHERE tenant_id = %s
            ORDER BY created_at DESC
            """,
            (actor.tenant_id,),
        )
        rows = await cur.fetchall()

    return [
        ApiKeyListItem(
            id=r[0],
            name=r[1],
            prefix=r[2],
            is_active=r[3],
            last_used_at=r[4],
            created_at=r[5],
        )
        for r in rows
    ]


@router.post("/api-keys", response_model=ApiKeyCreatedResponse)
async def create_api_key(
    payload: ApiKeyCreateRequest,
    actor: AuthenticatedActor = Depends(get_current_user),
) -> ApiKeyCreatedResponse:
    """Genera una API Key B2B (fs_live_...) almacenando únicamente su hash SHA-256."""
    require_feature(actor.plan, actor.role, "api_keys", "API Keys B2B")
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="El nombre de la API Key es obligatorio.")

    raw_secret = f"fs_live_{secrets.token_urlsafe(24)}"
    prefix = raw_secret[:15]
    key_hash = hash_secret(raw_secret)

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            INSERT INTO api_keys (tenant_id, name, prefix, key_hash)
            VALUES (%s, %s, %s, %s)
            RETURNING id::text, created_at
            """,
            (actor.tenant_id, name, prefix, key_hash),
        )
        row = await cur.fetchone()
        await conn.commit()

    return ApiKeyCreatedResponse(
        id=row[0],
        name=name,
        prefix=prefix,
        secret_key=raw_secret,
        created_at=row[1],
    )


@router.delete("/api-keys/{key_id}")
async def revoke_api_key(
    key_id: UUID,
    actor: AuthenticatedActor = Depends(get_current_user),
) -> dict[str, str]:
    """Revoca una API Key del tenant."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            UPDATE api_keys
            SET is_active = FALSE
            WHERE id = %s AND tenant_id = %s
            RETURNING id::text
            """,
            (str(key_id), actor.tenant_id),
        )
        row = await cur.fetchone()
        await conn.commit()

    if row is None:
        raise HTTPException(status_code=404, detail="API Key no encontrada.")
    return {"status": "revoked"}


# ---------------------------------------------------------------------------
# Políticas de Retención Documental Post-Vencimiento
# ---------------------------------------------------------------------------


class RetentionPolicyItem(BaseModel):
    doc_category: str
    name: str
    standard_basis: str
    scope: str
    notes: str
    default_after_expiry_days: int | None
    retention_after_expiry_days: int | None
    auto_action: str
    is_custom: bool


class RetentionPolicyUpdateEntry(BaseModel):
    doc_category: str
    retention_after_expiry_days: int | None = None
    auto_action: str = "MOVE_TO_TRASH"


class RetentionPoliciesUpdateRequest(BaseModel):
    policies: list[RetentionPolicyUpdateEntry]


class TrashChallengeResponse(BaseModel):
    challenge_id: str
    challenge_word: str
    scope: str
    expires_at: datetime


class TrashEmptyRequest(BaseModel):
    challenge_word: str


def _require_tenant_admin(actor: AuthenticatedActor) -> None:
    require_role(
        is_tenant_admin(actor.role, actor.is_superadmin),
        "administrar la empresa, usuarios internos o políticas de retención",
    )


@router.get("/organization-summary")
async def get_my_organization_summary(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> dict:
    """Devuelve la ficha ejecutiva de la organización para el Administrador/Owner."""
    _require_tenant_admin(actor)
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")
    async with pool.connection() as conn:
        summary = await get_organization_summary(conn, tenant_id=actor.tenant_id)
    if summary is None:
        raise HTTPException(status_code=404, detail="Organización no encontrada.")
    return summary


@router.get("/retention-policies", response_model=list[RetentionPolicyItem])
async def get_retention_policies(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> list[RetentionPolicyItem]:
    """Lista todas las categorías documentales (nacionales e internacionales) con sus políticas post-vencimiento."""
    pool = get_db_pool()
    custom_map: dict[str, tuple[int | None, str]] = {}
    if pool is not None:
        async with pool.connection() as conn:
            cur = await conn.execute(
                """
                SELECT doc_category, retention_after_expiry_days, auto_action
                FROM tenant_retention_policies
                WHERE tenant_id = %s::uuid
                """,
                (actor.tenant_id,),
            )
            for cat, days, action in await cur.fetchall():
                custom_map[cat] = (days, action or "MOVE_TO_TRASH")

    result: list[RetentionPolicyItem] = []
    for item in RETENTION_CATEGORIES:
        is_custom = item.code in custom_map
        days, action = custom_map.get(
            item.code, (item.default_after_expiry_days, item.recommended_action)
        )
        result.append(
            RetentionPolicyItem(
                doc_category=item.code,
                name=item.name,
                standard_basis=item.standard_basis,
                scope=item.scope,
                notes=item.notes,
                default_after_expiry_days=item.default_after_expiry_days,
                retention_after_expiry_days=days,
                auto_action=action,
                is_custom=is_custom,
            )
        )
    return result


@router.put("/retention-policies", response_model=list[RetentionPolicyItem])
async def update_retention_policies(
    payload: RetentionPoliciesUpdateRequest,
    actor: AuthenticatedActor = Depends(get_current_user),
) -> list[RetentionPolicyItem]:
    """Permite al administrador de la empresa personalizar los plazos post-vencimiento por tipo de documento."""
    _require_tenant_admin(actor)
    require_feature(actor.plan, actor.role, "custom_retention", "Políticas de retención post-vencimiento")

    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    uid = actor.user_id if not actor.user_id.startswith("apikey:") else None
    async with pool.connection() as conn:
        for entry in payload.policies:
            if entry.doc_category not in RETENTION_CATEGORY_MAP:
                raise HTTPException(
                    status_code=400,
                    detail=f"Categoría documental desconocida: {entry.doc_category}",
                )
            if entry.retention_after_expiry_days is not None and entry.retention_after_expiry_days < 0:
                raise HTTPException(
                    status_code=400,
                    detail="retention_after_expiry_days no puede ser negativo.",
                )
            if entry.auto_action not in ("MOVE_TO_TRASH", "AUTO_PURGE"):
                raise HTTPException(
                    status_code=400,
                    detail="auto_action debe ser MOVE_TO_TRASH o AUTO_PURGE.",
                )
            await conn.execute(
                """
                INSERT INTO tenant_retention_policies (
                    tenant_id, doc_category, retention_after_expiry_days, auto_action, updated_by, updated_at
                )
                VALUES (%s::uuid, %s, %s, %s, %s::uuid, NOW())
                ON CONFLICT (tenant_id, doc_category)
                DO UPDATE SET
                    retention_after_expiry_days = EXCLUDED.retention_after_expiry_days,
                    auto_action = EXCLUDED.auto_action,
                    updated_by = EXCLUDED.updated_by,
                    updated_at = NOW()
                """,
                (
                    actor.tenant_id,
                    entry.doc_category,
                    entry.retention_after_expiry_days,
                    entry.auto_action,
                    uid,
                ),
            )
        await conn.commit()

    return await get_retention_policies(actor=actor)


@router.post("/retention-policies/reset", response_model=list[RetentionPolicyItem])
async def reset_retention_policies(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> list[RetentionPolicyItem]:
    """Restaura todas las categorías a los valores legales predeterminados (nacionales e internacionales)."""
    _require_tenant_admin(actor)
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        await conn.execute(
            "DELETE FROM tenant_retention_policies WHERE tenant_id = %s::uuid",
            (actor.tenant_id,),
        )
        await conn.commit()
    return await get_retention_policies(actor=actor)


# ---------------------------------------------------------------------------
# Papelera de Documentos, Palabra Variable y Actas de Borrado Irrecuperable
# ---------------------------------------------------------------------------


@router.post("/documents/{doc_id}/trash")
async def move_document_to_trash(
    doc_id: UUID,
    actor: AuthenticatedActor = Depends(get_current_user),
) -> dict[str, str]:
    """Envía un documento firmado a la Papelera (Soft-Delete)."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    uid = actor.user_id if not actor.user_id.startswith("apikey:") else None
    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            UPDATE documents
            SET deleted_at = NOW(), deleted_by = %s::uuid
            WHERE id = %s::uuid AND tenant_id = %s::uuid AND purged_at IS NULL
            RETURNING id::text
            """,
            (uid, str(doc_id), actor.tenant_id),
        )
        row = await cur.fetchone()
        await conn.commit()
    if row is None:
        raise HTTPException(status_code=404, detail="Documento no encontrado o ya purgado.")
    return {"status": "trashed", "document_id": row[0]}


@router.post("/documents/{doc_id}/restore")
async def restore_document_from_trash(
    doc_id: UUID,
    actor: AuthenticatedActor = Depends(get_current_user),
) -> dict[str, str]:
    """Restaura un documento desde la Papelera."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            UPDATE documents
            SET deleted_at = NULL, deleted_by = NULL
            WHERE id = %s::uuid AND tenant_id = %s::uuid AND purged_at IS NULL
            RETURNING id::text
            """,
            (str(doc_id), actor.tenant_id),
        )
        row = await cur.fetchone()
        await conn.commit()
    if row is None:
        raise HTTPException(status_code=404, detail="Documento no encontrado o ya purgado.")
    return {"status": "restored", "document_id": row[0]}


@router.post("/trash/challenge", response_model=TrashChallengeResponse)
async def create_trash_challenge(
    scope: str = Query(default="documents"),
    actor: AuthenticatedActor = Depends(get_current_user),
) -> TrashChallengeResponse:
    """Genera una palabra variable única (válida 10 min) para confirmar el vaciado definitivo de papelera."""
    _require_tenant_admin(actor)
    if scope not in ("documents", "vault", "user_arco"):
        raise HTTPException(status_code=400, detail="scope debe ser 'documents', 'vault' o 'user_arco'.")

    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    word = generate_variable_challenge_word()
    expires_at = datetime.now(timezone.utc) + timedelta(minutes=10)
    uid = actor.user_id if not actor.user_id.startswith("apikey:") else actor.tenant_id

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            INSERT INTO trash_challenges (tenant_id, user_id, scope, challenge_word, expires_at)
            VALUES (%s::uuid, %s::uuid, %s, %s, %s)
            RETURNING id::text
            """,
            (actor.tenant_id, uid, scope, word, expires_at),
        )
        row = await cur.fetchone()
        await conn.commit()

    return TrashChallengeResponse(
        challenge_id=row[0],
        challenge_word=word,
        scope=scope,
        expires_at=expires_at,
    )


@router.post("/trash/empty")
async def empty_documents_trash(
    payload: TrashEmptyRequest,
    actor: AuthenticatedActor = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Vacía la papelera de documentos validando la palabra variable y genera el Acta de Borrado."""
    _require_tenant_admin(actor)
    word = payload.challenge_word.strip().upper()
    if not word:
        raise HTTPException(status_code=400, detail="Debes escribir la palabra variable de confirmación.")

    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    storage = get_storage_provider(settings)
    uid = actor.user_id if not actor.user_id.startswith("apikey:") else actor.tenant_id

    async with pool.connection() as conn:
        cur_ch = await conn.execute(
            """
            SELECT id::text
            FROM trash_challenges
            WHERE tenant_id = %s::uuid
              AND user_id = %s::uuid
              AND scope = 'documents'
              AND challenge_word = %s
              AND used_at IS NULL
              AND expires_at > NOW()
            ORDER BY created_at DESC
            LIMIT 1
            """,
            (actor.tenant_id, uid, word),
        )
        ch_row = await cur_ch.fetchone()
        if ch_row is None:
            raise HTTPException(
                status_code=400,
                detail="Palabra variable incorrecta, ya utilizada o expirada. Solicita una nueva palabra de confirmación.",
            )

        cur_docs = await conn.execute(
            """
            SELECT id::text, title, storage_path, doc_category, signed_sha256, original_sha256
            FROM documents
            WHERE tenant_id = %s::uuid
              AND deleted_at IS NOT NULL
              AND purged_at IS NULL
            """,
            (actor.tenant_id,),
        )
        trashed_rows = await cur_docs.fetchall()
        if not trashed_rows:
            raise HTTPException(status_code=400, detail="La papelera de documentos está vacía.")

        files_summary: list[dict] = []
        for doc_id, title, s_path, doc_cat, s_sha, o_sha in trashed_rows:
            if s_path:
                try:
                    await storage.delete_pdf(s_path)
                except Exception:
                    pass
            await conn.execute(
                "UPDATE documents SET storage_path = NULL, purged_at = NOW() WHERE id = %s::uuid",
                (doc_id,),
            )
            files_summary.append(
                {
                    "id": doc_id,
                    "filename": title,
                    "doc_category": doc_cat or "operativo_general",
                    "size_bytes": 0,
                    "sha256_hex": s_sha or o_sha or "N/A",
                }
            )

        await conn.execute(
            "UPDATE trash_challenges SET used_at = NOW() WHERE id = %s::uuid",
            (ch_row[0],),
        )
        cert = await create_deletion_certificate(
            conn,
            tenant_id=actor.tenant_id,
            scope="documents",
            actor_user_id=actor.user_id,
            actor_email=actor.email,
            deletion_method="Eliminación Física GCS / Sobrescritura 2 Pasos (urandom + ceros + unlink) y Nulificación de Puntero",
            standard_reference="LFPDPPP / NIST SP 800-88 Rev. 1 (Clear & Purge)",
            challenge_word=word,
            files_summary=files_summary,
        )
        await conn.commit()

    return {"purged_count": len(files_summary), "certificate": cert}


@router.get("/deletion-certificates")
async def list_deletion_certificates(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> list[dict]:
    """Lista las Actas de Borrado Irrecuperable emitidas para el tenant."""
    pool = get_db_pool()
    if pool is None:
        return []

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT id::text, folio, scope, actor_email, deletion_method,
                   standard_reference, challenge_word, total_files, total_bytes,
                   certificate_sha256, created_at
            FROM deletion_certificates
            WHERE tenant_id = %s::uuid
            ORDER BY created_at DESC
            LIMIT 50
            """,
            (actor.tenant_id,),
        )
        rows = await cur.fetchall()

    return [
        {
            "id": r[0],
            "folio": r[1],
            "scope": r[2],
            "actor_email": r[3],
            "deletion_method": r[4],
            "standard_reference": r[5],
            "challenge_word": r[6],
            "total_files": int(r[7]),
            "total_bytes": int(r[8]),
            "certificate_sha256": r[9],
            "created_at": r[10].isoformat() if hasattr(r[10], "isoformat") else str(r[10]),
        }
        for r in rows
    ]


@router.get("/deletion-certificates/{cert_id}/pdf")
async def download_deletion_certificate_pdf(
    cert_id: UUID,
    actor: AuthenticatedActor = Depends(get_current_user),
) -> Response:
    """Genera y descarga el Acta de Borrado Irrecuperable en formato PDF."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT dc.folio, t.name, t.rfc, dc.scope, dc.actor_email,
                   dc.deletion_method, dc.standard_reference, dc.challenge_word,
                   dc.total_files, dc.total_bytes, dc.files_summary_json,
                   dc.certificate_sha256, dc.created_at
            FROM deletion_certificates dc
            JOIN tenants t ON t.id = dc.tenant_id
            WHERE dc.id = %s::uuid AND dc.tenant_id = %s::uuid
            """,
            (str(cert_id), actor.tenant_id),
        )
        row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Acta de borrado no encontrada.")

    pdf_bytes = render_deletion_certificate_pdf(
        folio=row[0],
        tenant_name=row[1],
        tenant_rfc=row[2] or "",
        scope=row[3],
        actor_email=row[4],
        deletion_method=row[5],
        standard_reference=row[6],
        challenge_word=row[7],
        total_files=int(row[8]),
        total_bytes=int(row[9]),
        files_summary=row[10] if isinstance(row[10], list) else [],
        certificate_sha256=row[11],
        created_at=row[12],
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{row[0]}.pdf"'},
    )


# ---------------------------------------------------------------------------
# Nivel 2: Dictamen Técnico Criptográfico Formal (Bajo Solicitud)
# ---------------------------------------------------------------------------


class TechnicalOpinionCreateRequest(BaseModel):
    reason: str
    recipient_name: str
    reference_number: str | None = None
    disclaimer_accepted: bool


@router.get("/documents/{verification_uuid}/opinions")
async def list_document_opinions(
    verification_uuid: UUID,
    actor: AuthenticatedActor = Depends(get_current_user),
) -> list[dict]:
    """Lista las solicitudes y dictámenes formales emitidos para un documento."""
    pool = get_db_pool()
    if pool is None:
        return []

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT id::text, folio, verification_uuid::text, requester_email,
                   reason, recipient_name, reference_number, status,
                   admin_notes, report_sha256, reviewed_at, created_at
            FROM technical_opinions
            WHERE verification_uuid = %s::uuid AND tenant_id = %s::uuid
            ORDER BY created_at DESC
            """,
            (str(verification_uuid), actor.tenant_id),
        )
        rows = await cur.fetchall()

    return [
        {
            "id": r[0],
            "folio": r[1],
            "verification_uuid": r[2],
            "requester_email": r[3],
            "reason": r[4],
            "recipient_name": r[5],
            "reference_number": r[6],
            "status": r[7],
            "admin_notes": r[8],
            "report_sha256": r[9],
            "reviewed_at": r[10].isoformat() if r[10] else None,
            "created_at": r[11].isoformat() if r[11] else None,
        }
        for r in rows
    ]


@router.post("/documents/{verification_uuid}/opinions")
async def request_technical_opinion(
    verification_uuid: UUID,
    payload: TechnicalOpinionCreateRequest,
    actor: AuthenticatedActor = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Solicita un Dictamen Técnico Criptográfico Formal (Nivel 2, SLA 24-48h hábiles)."""
    if not payload.disclaimer_accepted:
        raise HTTPException(
            status_code=400,
            detail="Debes aceptar la cláusula de delimitación legal para enviar la solicitud.",
        )
    allowed_reasons = {
        "IMPUGNACION_FIRMA",
        "REQUERIMIENTO_AUTORIDAD",
        "AUDITORIA_EXTERNA",
        "OTRO",
    }
    norm_reason = payload.reason.strip().upper()
    if norm_reason not in allowed_reasons:
        raise HTTPException(status_code=400, detail="Motivo de solicitud inválido.")
    if not payload.recipient_name.strip():
        raise HTTPException(status_code=400, detail="El nombre del destinatario o autoridad es obligatorio.")

    evidence = await db_get_evidence_by_uuid(str(verification_uuid))
    if evidence is None:
        raise HTTPException(status_code=404, detail="Expediente no encontrado.")
    if str(evidence.get("status", "")).upper() not in ("SIGNED", "COMPLETED"):
        raise HTTPException(
            status_code=400,
            detail="Solo puedes solicitar un Dictamen Técnico Formal para documentos completados/firmados.",
        )

    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    now = datetime.now(timezone.utc)
    folio = f"DT-{now.strftime('%Y')}-{secrets.token_hex(2).upper()}"
    uid = actor.user_id if not actor.user_id.startswith("apikey:") else None

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            INSERT INTO technical_opinions (
                folio, tenant_id, verification_uuid, requested_by, requester_email,
                reason, recipient_name, reference_number, disclaimer_accepted, status
            )
            VALUES (%s, %s::uuid, %s::uuid, %s::uuid, %s, %s, %s, %s, TRUE, 'PENDING_REVIEW')
            RETURNING id::text, created_at
            """,
            (
                folio,
                actor.tenant_id,
                str(verification_uuid),
                uid,
                actor.email,
                norm_reason,
                payload.recipient_name.strip(),
                payload.reference_number.strip() if payload.reference_number and payload.reference_number.strip() else None,
            ),
        )
        row = await cur.fetchone()
        await conn.commit()

    # Notificar internamente al equipo FideSign
    try:
        email_provider = get_email_provider(settings)
        notify_to = settings.superadmin_email or settings.email_from
        if notify_to:
            await email_provider.send_email(
                to_email=notify_to,
                subject=f"[FideSign Dictamen Formal] Nueva solicitud {folio}",
                html_body=(
                    f"<p>Nueva solicitud de <strong>Dictamen Técnico Criptográfico Formal</strong>:</p>"
                    f"<ul>"
                    f"<li><strong>Folio:</strong> {folio}</li>"
                    f"<li><strong>Expediente:</strong> {verification_uuid}</li>"
                    f"<li><strong>Solicitante:</strong> {actor.email}</li>"
                    f"<li><strong>Motivo:</strong> {norm_reason}</li>"
                    f"<li><strong>Destinatario / Autoridad:</strong> {payload.recipient_name.strip()}</li>"
                    f"</ul>"
                ),
            )
    except Exception:
        pass

    return {
        "id": row[0],
        "folio": folio,
        "status": "PENDING_REVIEW",
        "estimated_sla": "24 a 48 horas hábiles",
        "created_at": row[1].isoformat() if hasattr(row[1], "isoformat") else str(row[1]),
    }


@router.get("/opinions/{opinion_id}/pdf")
async def download_formal_opinion_pdf(
    opinion_id: UUID,
    actor: AuthenticatedActor = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Descarga el Dictamen Técnico Criptográfico Formal emitido por FideSign."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT folio, verification_uuid::text, reason, recipient_name,
                   reference_number, status, admin_notes
            FROM technical_opinions
            WHERE id = %s::uuid AND tenant_id = %s::uuid
            """,
            (str(opinion_id), actor.tenant_id),
        )
        row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Dictamen no encontrado.")
    if row[5] != "ISSUED":
        raise HTTPException(
            status_code=400,
            detail="Este dictamen aún se encuentra en revisión técnica por el equipo de FideSign.",
        )

    evidence = await db_get_evidence_by_uuid(row[1])
    if evidence is None:
        raise HTTPException(status_code=404, detail="Expediente asociado no encontrado.")

    verify_url = f"{settings.frontend_base_url.rstrip('/')}/verify/{row[1]}"
    pdf_bytes, _sha = render_evidence_report_pdf(
        evidence=evidence,
        verify_url=verify_url,
        formal_opinion={
            "folio": row[0],
            "reason": row[2],
            "recipient_name": row[3],
            "reference_number": row[4],
            "admin_notes": row[6],
        },
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{row[0]}.pdf"'},
    )


# ---------------------------------------------------------------------------
# Baja, Bloqueo Art. 26 LFPDPPP y Supresión de Usuarios con Acta
# ---------------------------------------------------------------------------


class UserEraseRequest(BaseModel):
    challenge_word: str
    early_override_acknowledged: bool = False


@router.get("/users")
async def list_tenant_users(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> list[dict]:
    """Lista los usuarios registrados del tenant con su rol y estado de verificación."""
    _require_tenant_admin(actor)
    pool = get_db_pool()
    if pool is None:
        return []

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT id::text, email, full_name, role, is_active,
                   lfpdppp_blocked_at, erased_at, created_at, identity_verified
            FROM users
            WHERE tenant_id = %s::uuid
            ORDER BY created_at DESC
            LIMIT 200
            """,
            (actor.tenant_id,),
        )
        rows = await cur.fetchall()

    return [
        {
            "user_id": r[0],
            "email": r[1],
            "full_name": r[2],
            "role": normalize_role(r[3]),
            "role_label": ROLE_LABELS.get(normalize_role(r[3]), r[3]),
            "is_active": bool(r[4]),
            "lfpdppp_blocked_at": r[5].isoformat() if r[5] else None,
            "erased_at": r[6].isoformat() if r[6] else None,
            "created_at": r[7].isoformat() if r[7] else None,
            "identity_verified": bool(r[8]),
        }
        for r in rows
    ]


class TenantUserCreateRequest(BaseModel):
    email: str
    full_name: str
    role: str = "SIGNER_INTERNAL"


class TenantUserRoleUpdateRequest(BaseModel):
    role: str


class ExternalContactCreateRequest(BaseModel):
    email: str
    full_name: str
    phone: str | None = None
    rfc: str | None = None
    default_quality: str | None = None
    notes: str | None = None


@router.post("/users")
async def create_tenant_user(
    payload: TenantUserCreateRequest,
    actor: AuthenticatedActor = Depends(get_current_user),
) -> dict:
    """Pre-registra un usuario interno del tenant (requiere OWNER/ADMIN/SUPERADMIN)."""
    require_role(
        can_manage_internal_users(actor.role, actor.is_superadmin),
        "dar de alta usuarios internos",
    )
    email = payload.email.strip().lower()
    full_name = payload.full_name.strip()
    role = normalize_role(payload.role)
    if "@" not in email or not full_name:
        raise HTTPException(status_code=400, detail="Correo y nombre completo son obligatorios.")
    if role not in TENANT_ROLES:
        raise HTTPException(
            status_code=400,
            detail=f"Rol inválido. Opciones permitidas: {', '.join(TENANT_ROLES)}",
        )

    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    inviter_uuid = actor.user_id if not actor.user_id.startswith("apikey:") else None
    async with pool.connection() as conn:
        cur_existing = await conn.execute(
            "SELECT id::text, tenant_id::text FROM users WHERE LOWER(email) = LOWER(%s) LIMIT 1",
            (email,),
        )
        row = await cur_existing.fetchone()
        if row is not None:
            if row[1] != actor.tenant_id:
                raise HTTPException(
                    status_code=409,
                    detail="Este correo ya pertenece a otra organización en FideSign.",
                )
            await conn.execute(
                """
                UPDATE users
                SET full_name = %s, role = %s, is_active = TRUE
                WHERE id = %s::uuid
                """,
                (full_name, role, row[0]),
            )
            await conn.commit()
            return {
                "user_id": row[0],
                "email": email,
                "full_name": full_name,
                "role": role,
                "identity_verified": False,
                "updated": True,
            }

        cur_ins = await conn.execute(
            """
            INSERT INTO users (tenant_id, email, full_name, role, is_active, identity_verified, invited_by)
            VALUES (%s::uuid, %s, %s, %s, TRUE, FALSE, %s::uuid)
            RETURNING id::text
            """,
            (actor.tenant_id, email, full_name, role, inviter_uuid),
        )
        new_row = await cur_ins.fetchone()
        await record_security_event(
            conn,
            action="USER_INTERNAL_CREATED",
            scope="TENANT",
            tenant_id=actor.tenant_id,
            actor_user_id=actor.user_id,
            actor_email=actor.email,
            actor_role=actor.role,
            target_type="user",
            target_id=new_row[0],
            metadata={"email": email, "role": role},
        )
        await conn.commit()
        return {
            "user_id": new_row[0],
            "email": email,
            "full_name": full_name,
            "role": role,
            "identity_verified": False,
            "updated": False,
        }


@router.patch("/users/{target_user_id}/role")
async def update_tenant_user_role(
    target_user_id: UUID,
    payload: TenantUserRoleUpdateRequest,
    actor: AuthenticatedActor = Depends(get_current_user),
) -> dict:
    """Actualiza el rol de un usuario interno del tenant."""
    require_role(
        can_manage_internal_users(actor.role, actor.is_superadmin),
        "modificar roles de usuarios internos",
    )
    role = normalize_role(payload.role)
    if role not in TENANT_ROLES:
        raise HTTPException(
            status_code=400,
            detail=f"Rol inválido. Opciones permitidas: {', '.join(TENANT_ROLES)}",
        )
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            UPDATE users
            SET role = %s
            WHERE id = %s::uuid AND tenant_id = %s::uuid
            RETURNING id::text, email, full_name, role
            """,
            (role, str(target_user_id), actor.tenant_id),
        )
        row = await cur.fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Usuario no encontrado en esta organización.")
        await record_security_event(
            conn,
            action="USER_ROLE_UPDATED",
            scope="TENANT",
            tenant_id=actor.tenant_id,
            actor_user_id=actor.user_id,
            actor_email=actor.email,
            actor_role=actor.role,
            target_type="user",
            target_id=row[0],
            metadata={"email": row[1], "new_role": row[3]},
        )
        await conn.commit()

    return {
        "user_id": row[0],
        "email": row[1],
        "full_name": row[2],
        "role": row[3],
        "role_label": ROLE_LABELS.get(row[3], row[3]),
    }


@router.get("/users/template.csv")
async def download_tenant_users_csv_template(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> Response:
    """Descarga la plantilla CSV oficial para carga masiva de usuarios internos y externos."""
    require_role(
        can_manage_external_contacts(actor.role, actor.is_superadmin),
        "descargar la plantilla de carga masiva",
    )
    csv_bytes = build_users_csv_template()
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="fidesign_plantilla_usuarios.csv"'},
    )


@router.post("/users/bulk-import")
async def bulk_import_tenant_users(
    csv_file: UploadFile = File(...),
    actor: AuthenticatedActor = Depends(get_current_user),
) -> dict:
    """Carga masiva vía CSV de usuarios internos (solo Admin/Owner) y externos (Admin/Operator)."""
    require_role(
        can_manage_external_contacts(actor.role, actor.is_superadmin),
        "importar usuarios o contactos externos",
    )
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    raw = await csv_file.read()
    if len(raw) > 2 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="El archivo CSV excede el límite de 2 MB.")

    allow_internal = can_manage_internal_users(actor.role, actor.is_superadmin)
    inviter_uuid = actor.user_id if not actor.user_id.startswith("apikey:") else None
    async with pool.connection() as conn:
        result = await process_users_csv_import(
            conn,
            csv_bytes=raw,
            target_tenant_id=actor.tenant_id,
            actor_user_id=inviter_uuid,
            allow_internal=allow_internal,
        )
        await conn.commit()
    return result


@router.get("/external-contacts")
async def list_external_contacts(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> list[dict]:
    """Lista los contactos externos autorizados del tenant para flujos de firma."""
    require_role(
        can_request_signatures(actor.role, actor.is_superadmin)
        or can_manage_external_contacts(actor.role, actor.is_superadmin),
        "consultar contactos externos",
    )
    pool = get_db_pool()
    if pool is None:
        return []

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT id::text, email, full_name, phone, rfc, default_quality, notes, created_at
            FROM tenant_external_contacts
            WHERE tenant_id = %s::uuid
            ORDER BY full_name ASC, created_at DESC
            LIMIT 300
            """,
            (actor.tenant_id,),
        )
        rows = await cur.fetchall()

    return [
        {
            "contact_id": r[0],
            "email": r[1],
            "full_name": r[2],
            "phone": r[3],
            "rfc": r[4],
            "default_quality": r[5],
            "notes": r[6],
            "created_at": r[7].isoformat() if r[7] else None,
        }
        for r in rows
    ]


@router.post("/external-contacts")
async def upsert_external_contact(
    payload: ExternalContactCreateRequest,
    actor: AuthenticatedActor = Depends(get_current_user),
) -> dict:
    """Da de alta o actualiza un contacto externo (permitido a Admin, RepoManager y OperatorSender)."""
    require_role(
        can_manage_external_contacts(actor.role, actor.is_superadmin),
        "dar de alta firmantes externos",
    )
    email = payload.email.strip().lower()
    full_name = payload.full_name.strip()
    if "@" not in email or not full_name:
        raise HTTPException(status_code=400, detail="Correo y nombre completo son obligatorios.")

    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    inviter_uuid = actor.user_id if not actor.user_id.startswith("apikey:") else None
    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            INSERT INTO tenant_external_contacts
                (tenant_id, email, full_name, phone, rfc, default_quality, notes, created_by)
            VALUES (%s::uuid, %s, %s, %s, %s, %s, %s, %s::uuid)
            ON CONFLICT (tenant_id, email) DO UPDATE SET
                full_name = EXCLUDED.full_name,
                phone = COALESCE(EXCLUDED.phone, tenant_external_contacts.phone),
                rfc = COALESCE(EXCLUDED.rfc, tenant_external_contacts.rfc),
                default_quality = COALESCE(EXCLUDED.default_quality, tenant_external_contacts.default_quality),
                notes = COALESCE(EXCLUDED.notes, tenant_external_contacts.notes),
                updated_at = NOW()
            RETURNING id::text, email, full_name, phone, rfc, default_quality
            """,
            (
                actor.tenant_id,
                email,
                full_name,
                (payload.phone or "").strip() or None,
                (payload.rfc or "").strip().upper() or None,
                (payload.default_quality or "").strip() or None,
                (payload.notes or "").strip() or None,
                inviter_uuid,
            ),
        )
        row = await cur.fetchone()
        await conn.commit()

    return {
        "contact_id": row[0],
        "email": row[1],
        "full_name": row[2],
        "phone": row[3],
        "rfc": row[4],
        "default_quality": row[5],
    }


@router.delete("/external-contacts/{contact_id}")
async def delete_external_contact(
    contact_id: UUID,
    actor: AuthenticatedActor = Depends(get_current_user),
) -> dict:
    """Elimina un contacto externo del directorio del tenant."""
    require_role(
        can_manage_external_contacts(actor.role, actor.is_superadmin),
        "eliminar contactos externos",
    )
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        await conn.execute(
            "DELETE FROM tenant_external_contacts WHERE id = %s::uuid AND tenant_id = %s::uuid",
            (str(contact_id), actor.tenant_id),
        )
        await conn.commit()
    return {"deleted": True, "contact_id": str(contact_id)}


@router.get("/users/{target_user_id}/erasure-assessment")
async def get_tenant_user_erasure_assessment(
    target_user_id: UUID,
    actor: AuthenticatedActor = Depends(get_current_user),
) -> dict:
    """Evalúa documentos vigentes y políticas de retención antes de suprimir un usuario."""
    _require_tenant_admin(actor)
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        res = await assess_user_erasure_risk(
            conn, target_user_id=str(target_user_id), tenant_id=actor.tenant_id
        )
    if res is None:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")
    return res


@router.post("/users/{target_user_id}/block")
async def block_tenant_user_lfpdppp(
    target_user_id: UUID,
    actor: AuthenticatedActor = Depends(get_current_user),
) -> dict:
    """Aplica Bloqueo Art. 26 LFPDPPP conservando evidencia hasta concluir retención."""
    _require_tenant_admin(actor)
    if str(target_user_id) == actor.user_id:
        raise HTTPException(status_code=400, detail="No puedes bloquear tu propia cuenta activa.")

    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        try:
            return await block_user_lfpdppp(
                conn, target_user_id=str(target_user_id), tenant_id=actor.tenant_id
            )
        except ValueError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/users/{target_user_id}/erase")
async def erase_tenant_user_lfpdppp(
    target_user_id: UUID,
    payload: UserEraseRequest,
    actor: AuthenticatedActor = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Destruye datos personales, trazos e imágenes INE/Selfie del usuario y emite Acta LFPDPPP."""
    _require_tenant_admin(actor)
    if str(target_user_id) == actor.user_id:
        raise HTTPException(status_code=400, detail="No puedes suprimir tu propia cuenta activa.")

    word = payload.challenge_word.strip().upper()
    if not word:
        raise HTTPException(status_code=400, detail="Debes escribir la palabra variable de confirmación.")

    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    uid = actor.user_id if not actor.user_id.startswith("apikey:") else actor.tenant_id
    async with pool.connection() as conn:
        cur_ch = await conn.execute(
            """
            SELECT id::text FROM trash_challenges
            WHERE tenant_id = %s::uuid AND user_id = %s::uuid
              AND scope = 'user_arco' AND challenge_word = %s
              AND used_at IS NULL AND expires_at > NOW()
            ORDER BY created_at DESC LIMIT 1
            """,
            (actor.tenant_id, uid, word),
        )
        ch_row = await cur_ch.fetchone()
        if ch_row is None:
            raise HTTPException(
                status_code=400,
                detail="Palabra variable incorrecta, ya utilizada o expirada.",
            )
        try:
            res = await erase_user_and_generate_certificate(
                conn,
                target_user_id=str(target_user_id),
                tenant_id=actor.tenant_id,
                actor_user_id=actor.user_id,
                actor_email=actor.email,
                challenge_word=word,
                early_override_acknowledged=payload.early_override_acknowledged,
                settings=settings,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        await conn.execute("UPDATE trash_challenges SET used_at = NOW() WHERE id = %s::uuid", (ch_row[0],))
        await conn.commit()
        return res


def _require_audit_viewer(actor: AuthenticatedActor) -> None:
    require_role(
        actor.is_superadmin
        or normalize_role(actor.role) in ("OWNER", "ADMIN", "AUDITOR_VIEWER", "SUPERADMIN"),
        "consultar o exportar la bitácora de auditoría de la empresa",
    )


@router.get("/audit-logs")
async def get_tenant_audit_logs(
    action: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    actor: AuthenticatedActor = Depends(get_current_user),
) -> list[dict]:
    """Consulta los eventos críticos de seguridad recientes del tenant (capa caliente)."""
    _require_audit_viewer(actor)
    pool = get_db_pool()
    if pool is None:
        return []
    async with pool.connection() as conn:
        return await list_audit_logs(
            conn,
            tenant_id=actor.tenant_id,
            scope="TENANT",
            action_filter=action,
            limit=limit,
        )


@router.get("/audit-logs/export.csv")
async def export_tenant_audit_logs_csv(
    action: str | None = Query(default=None),
    actor: AuthenticatedActor = Depends(get_current_user),
) -> Response:
    """Exporta los eventos recientes del tenant a CSV UTF-8 BOM."""
    _require_audit_viewer(actor)
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")
    async with pool.connection() as conn:
        events = await list_audit_logs(
            conn,
            tenant_id=actor.tenant_id,
            scope="TENANT",
            action_filter=action,
            limit=500,
        )
    csv_bytes = export_audit_logs_csv_bytes(events)
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="fidesign_bitacora_auditoria.csv"'},
    )


@router.get("/audit-batches")
async def get_tenant_audit_batches(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> list[dict]:
    """Lista los lotes inmutables .jsonl.gz del tenant archivados en GCS."""
    _require_audit_viewer(actor)
    pool = get_db_pool()
    if pool is None:
        return []
    async with pool.connection() as conn:
        return await list_audit_batches(conn, tenant_id=actor.tenant_id, scope="TENANT")


@router.get("/audit-batches/{batch_id}/download")
async def download_tenant_audit_batch(
    batch_id: UUID,
    actor: AuthenticatedActor = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Descarga el lote crudo .jsonl.gz del tenant desde GCS para auditoría independiente."""
    _require_audit_viewer(actor)
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")
    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT gcs_object_key, batch_date::text
            FROM audit_log_batches
            WHERE id = %s::uuid AND tenant_id = %s::uuid
            LIMIT 1
            """,
            (str(batch_id), actor.tenant_id),
        )
        row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Lote de auditoría no encontrado.")
    gz_bytes = await get_audit_storage_provider(settings).read_pdf(row[0])
    if gz_bytes is None:
        raise HTTPException(status_code=404, detail="Archivo no encontrado en GCS.")
    return Response(
        content=gz_bytes,
        media_type="application/gzip",
        headers={"Content-Disposition": f'attachment; filename="audit_{row[1]}_{str(batch_id)[:8]}.jsonl.gz"'},
    )


@router.post("/audit-batches/{batch_id}/verify")
async def verify_tenant_audit_batch(
    batch_id: UUID,
    actor: AuthenticatedActor = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Verifica criptográficamente el SHA-256 y la cadena de hashes de un lote en GCS."""
    _require_audit_viewer(actor)
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")
    async with pool.connection() as conn:
        res = await verify_audit_batch_integrity(
            conn,
            settings,
            batch_id=str(batch_id),
            tenant_id=actor.tenant_id,
        )
    if not res.get("found"):
        raise HTTPException(status_code=404, detail="Lote de auditoría no encontrado.")
    return res


@router.post("/audit-batches/archive-now")
async def archive_tenant_audit_now(
    actor: AuthenticatedActor = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Archiva manualmente los eventos actuales del tenant hacia GCS (.jsonl.gz)."""
    _require_tenant_admin(actor)
    return await archive_audit_logs_to_gcs(
        settings=settings,
        tenant_id=actor.tenant_id,
        force_all=True,
    )
