"""Global SuperAdmin routes for FideSign platform management."""

from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from pydantic import BaseModel

from app.core.config import Settings, get_settings
from app.db.database import get_db_pool
from app.schemas.iam import (
    AdminOverviewResponse,
    AdminTenantItem,
    AdminTenantUpdate,
    AdminUserCreateRequest,
    AdminUserItem,
    AdminUserUpdate,
)
from app.services.audit_logs import (
    archive_audit_logs_to_gcs,
    list_audit_batches,
    list_audit_logs,
    record_security_event,
    verify_audit_batch_integrity,
)
from app.services.audit_report import render_evidence_report_pdf
from app.services.auth import AuthenticatedActor, require_superadmin
from app.services.email import get_email_provider
from app.services.evidence_store import db_get_evidence_by_uuid
from app.services.org_summary import (
    create_organization_with_preset,
    get_organization_summary,
    resolve_org_preset,
)
from app.services.plans import PLAN_CATALOG
from app.services.rbac import ALL_VALID_ROLES, normalize_role
from app.services.user_bulk_import import build_users_csv_template, process_users_csv_import
from app.services.user_erasure import (
    assess_user_erasure_risk,
    block_user_lfpdppp,
    erase_user_and_generate_certificate,
)

router = APIRouter(prefix="/v1/admin", tags=["admin"])

VALID_ROLES = ALL_VALID_ROLES
VALID_PLANS = list(PLAN_CATALOG.keys())


@router.get("/overview", response_model=AdminOverviewResponse)
async def get_admin_overview(
    _admin: AuthenticatedActor = Depends(require_superadmin),
) -> AdminOverviewResponse:
    """Lista todas las organizaciones (tenants) y usuarios de la plataforma."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        cur_t = await conn.execute(
            """
            SELECT
                t.id::text,
                t.name,
                t.rfc,
                t.plan,
                t.retention_days,
                (SELECT COUNT(*) FROM users u WHERE u.tenant_id = t.id),
                (SELECT COUNT(*) FROM signature_audits sa WHERE sa.tenant_id = t.id AND sa.signed_at >= date_trunc('month', NOW())),
                (SELECT COUNT(*) FROM documents d WHERE d.tenant_id = t.id AND d.storage_path IS NOT NULL),
                t.created_at
            FROM tenants t
            ORDER BY t.created_at DESC
            """
        )
        t_rows = await cur_t.fetchall()

        cur_u = await conn.execute(
            """
            SELECT
                u.id::text,
                u.tenant_id::text,
                t.name,
                u.email,
                u.full_name,
                u.role,
                u.auth_provider,
                u.is_active,
                u.created_at,
                u.last_login_at
            FROM users u
            JOIN tenants t ON t.id = u.tenant_id
            ORDER BY u.created_at DESC
            """
        )
        u_rows = await cur_u.fetchall()

    return AdminOverviewResponse(
        tenants=[
            AdminTenantItem(
                tenant_id=r[0],
                name=r[1],
                rfc=r[2],
                plan=r[3],
                retention_days=r[4],
                users_count=int(r[5]),
                signatures_this_month=int(r[6]),
                stored_documents=int(r[7]),
                created_at=r[8],
            )
            for r in t_rows
        ],
        users=[
            AdminUserItem(
                user_id=r[0],
                tenant_id=r[1],
                tenant_name=r[2],
                email=r[3],
                full_name=r[4],
                role=r[5],
                auth_provider=r[6],
                is_active=bool(r[7]),
                created_at=r[8],
                last_login_at=r[9],
            )
            for r in u_rows
        ],
        available_plans=VALID_PLANS,
        available_roles=VALID_ROLES,
    )


@router.get("/tenants/preset-preview")
async def preview_org_preset_admin(
    size_tier: str = "PYME",
    industry: str = "GENERAL",
    custody_preference: str = "FIDESIGN_GCS",
    _admin: AuthenticatedActor = Depends(require_superadmin),
) -> dict:
    """Devuelve la configuración recomendada según las 3 preguntas de perfilamiento."""
    return resolve_org_preset(
        size_tier=size_tier,
        industry=industry,
        custody_preference=custody_preference,
    )


class AdminTenantCreateRequest(BaseModel):
    name: str
    rfc: str | None = None
    size_tier: str = "PYME"
    industry: str = "GENERAL"
    custody_preference: str = "FIDESIGN_GCS"
    plan: str | None = None
    deletion_mode: str | None = None
    retention_days: int | None = None
    kyc_retention_days: int | None = None
    initial_credit_mxn: float = 0.0


@router.post("/tenants")
async def create_tenant_admin(
    payload: AdminTenantCreateRequest,
    admin: AuthenticatedActor = Depends(require_superadmin),
) -> dict:
    """Crea una organización independiente aplicando el perfilamiento de 3 preguntas."""
    if not payload.name.strip():
        raise HTTPException(status_code=400, detail="El nombre o razón social es obligatorio.")
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    actor_uuid = admin.user_id if not admin.user_id.startswith("apikey:") else None
    async with pool.connection() as conn:
        try:
            created = await create_organization_with_preset(
                conn,
                name=payload.name.strip(),
                rfc=payload.rfc,
                size_tier=payload.size_tier,
                industry=payload.industry,
                custody_preference=payload.custody_preference,
                plan_override=payload.plan,
                deletion_mode_override=payload.deletion_mode,
                retention_days_override=payload.retention_days,
                kyc_retention_days_override=payload.kyc_retention_days,
                initial_credit_mxn=payload.initial_credit_mxn,
                actor_user_id=actor_uuid,
            )
            await record_security_event(
                conn,
                action="ADMIN_TENANT_CREATED",
                scope="PLATFORM",
                tenant_id=created["tenant_id"],
                actor_user_id=admin.user_id,
                actor_email=admin.email,
                actor_role=admin.role,
                target_type="tenant",
                target_id=created["tenant_id"],
                metadata={"name": created["name"], "plan": created["plan"]},
            )
            await conn.commit()
            return created
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/tenants/{tenant_id}/summary")
async def get_tenant_summary_admin(
    tenant_id: str,
    _admin: AuthenticatedActor = Depends(require_superadmin),
) -> dict:
    """Devuelve la ficha ejecutiva completa de una organización para el SuperAdmin."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")
    async with pool.connection() as conn:
        summary = await get_organization_summary(conn, tenant_id=tenant_id)
    if summary is None:
        raise HTTPException(status_code=404, detail="Organización no encontrada.")
    return summary


@router.patch("/tenants/{tenant_id}", response_model=AdminTenantItem)
async def update_tenant_admin(
    tenant_id: str,
    payload: AdminTenantUpdate,
    _admin: AuthenticatedActor = Depends(require_superadmin),
) -> AdminTenantItem:
    """Actualiza el plan, retención o nombre de cualquier tenant."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    if payload.plan is not None and payload.plan.lower() not in PLAN_CATALOG:
        raise HTTPException(
            status_code=400,
            detail=f"Plan inválido. Opciones: {', '.join(VALID_PLANS)}",
        )
    if payload.retention_days is not None and payload.retention_days < 0:
        raise HTTPException(status_code=400, detail="retention_days no puede ser negativo.")

    async with pool.connection() as conn:
        if payload.plan is not None:
            await conn.execute(
                "UPDATE tenants SET plan = %s WHERE id = %s::uuid",
                (payload.plan.lower(), tenant_id),
            )
        if payload.clear_retention:
            await conn.execute(
                "UPDATE tenants SET retention_days = NULL WHERE id = %s::uuid",
                (tenant_id,),
            )
        elif payload.retention_days is not None:
            await conn.execute(
                "UPDATE tenants SET retention_days = %s WHERE id = %s::uuid",
                (payload.retention_days, tenant_id),
            )
        if payload.name and payload.name.strip():
            await conn.execute(
                "UPDATE tenants SET name = %s WHERE id = %s::uuid",
                (payload.name.strip(), tenant_id),
            )

        cur = await conn.execute(
            """
            SELECT
                t.id::text, t.name, t.rfc, t.plan, t.retention_days,
                (SELECT COUNT(*) FROM users u WHERE u.tenant_id = t.id),
                (SELECT COUNT(*) FROM signature_audits sa WHERE sa.tenant_id = t.id AND sa.signed_at >= date_trunc('month', NOW())),
                (SELECT COUNT(*) FROM documents d WHERE d.tenant_id = t.id AND d.storage_path IS NOT NULL),
                t.created_at
            FROM tenants t
            WHERE t.id = %s::uuid
            """,
            (tenant_id,),
        )
        r = await cur.fetchone()
        await conn.commit()

    if r is None:
        raise HTTPException(status_code=404, detail="Tenant no encontrado.")

    return AdminTenantItem(
        tenant_id=r[0],
        name=r[1],
        rfc=r[2],
        plan=r[3],
        retention_days=r[4],
        users_count=int(r[5]),
        signatures_this_month=int(r[6]),
        stored_documents=int(r[7]),
        created_at=r[8],
    )


@router.patch("/users/{user_id}", response_model=AdminUserItem)
async def update_user_admin(
    user_id: str,
    payload: AdminUserUpdate,
    _admin: AuthenticatedActor = Depends(require_superadmin),
) -> AdminUserItem:
    """Actualiza el rol, estado activo o tenant de cualquier usuario."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    if payload.role is not None and payload.role.upper() not in VALID_ROLES:
        raise HTTPException(
            status_code=400,
            detail=f"Rol inválido. Opciones: {', '.join(VALID_ROLES)}",
        )

    async with pool.connection() as conn:
        if payload.role is not None:
            await conn.execute(
                "UPDATE users SET role = %s WHERE id = %s::uuid",
                (payload.role.upper(), user_id),
            )
        if payload.is_active is not None:
            await conn.execute(
                "UPDATE users SET is_active = %s WHERE id = %s::uuid",
                (payload.is_active, user_id),
            )
        if payload.tenant_id is not None:
            await conn.execute(
                "UPDATE users SET tenant_id = %s::uuid WHERE id = %s::uuid",
                (payload.tenant_id, user_id),
            )

        cur = await conn.execute(
            """
            SELECT
                u.id::text, u.tenant_id::text, t.name, u.email, u.full_name,
                u.role, u.auth_provider, u.is_active, u.created_at, u.last_login_at
            FROM users u
            JOIN tenants t ON t.id = u.tenant_id
            WHERE u.id = %s::uuid
            """,
            (user_id,),
        )
        r = await cur.fetchone()
        await conn.commit()

    if r is None:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")

    return AdminUserItem(
        user_id=r[0],
        tenant_id=r[1],
        tenant_name=r[2],
        email=r[3],
        full_name=r[4],
        role=r[5],
        auth_provider=r[6],
        is_active=bool(r[7]),
        created_at=r[8],
        last_login_at=r[9],
    )


@router.post("/users", response_model=AdminUserItem)
async def create_user_admin(
    payload: AdminUserCreateRequest,
    _admin: AuthenticatedActor = Depends(require_superadmin),
) -> AdminUserItem:
    """Da de alta un usuario (en tenant existente o creando uno nuevo) con rol y plan."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    email = payload.email.strip().lower()
    if "@" not in email:
        raise HTTPException(status_code=400, detail="Correo electrónico inválido.")
    role = payload.role.upper()
    if role not in VALID_ROLES:
        raise HTTPException(
            status_code=400,
            detail=f"Rol inválido. Opciones: {', '.join(VALID_ROLES)}",
        )
    plan = payload.plan.lower()
    if plan not in PLAN_CATALOG:
        raise HTTPException(
            status_code=400,
            detail=f"Plan inválido. Opciones: {', '.join(VALID_PLANS)}",
        )

    async with pool.connection() as conn:
        cur_exists = await conn.execute(
            "SELECT id FROM users WHERE email = %s",
            (email,),
        )
        if await cur_exists.fetchone() is not None:
            raise HTTPException(status_code=409, detail="Ya existe un usuario con ese correo.")

        target_tenant_id = payload.tenant_id
        if not target_tenant_id:
            t_name = (payload.tenant_name or payload.full_name or email.split("@")[0]).strip()
            cur_t = await conn.execute(
                """
                INSERT INTO tenants (name, plan, retention_days)
                VALUES (%s, %s, 90)
                RETURNING id::text
                """,
                (t_name, plan),
            )
            target_tenant_id = (await cur_t.fetchone())[0]

        cur_u = await conn.execute(
            """
            INSERT INTO users (tenant_id, email, full_name, role, auth_provider)
            VALUES (%s::uuid, %s, %s, %s, 'MAGIC_LINK')
            RETURNING id::text
            """,
            (target_tenant_id, email, payload.full_name.strip(), role),
        )
        new_user_id = (await cur_u.fetchone())[0]

        cur = await conn.execute(
            """
            SELECT
                u.id::text, u.tenant_id::text, t.name, u.email, u.full_name,
                u.role, u.auth_provider, u.is_active, u.created_at, u.last_login_at
            FROM users u
            JOIN tenants t ON t.id = u.tenant_id
            WHERE u.id = %s::uuid
            """,
            (new_user_id,),
        )
        r = await cur.fetchone()
        await conn.commit()

    return AdminUserItem(
        user_id=r[0],
        tenant_id=r[1],
        tenant_name=r[2],
        email=r[3],
        full_name=r[4],
        role=r[5],
        auth_provider=r[6],
        is_active=bool(r[7]),
        created_at=r[8],
        last_login_at=r[9],
    )


@router.post("/tenants/{tenant_id}/credits")
async def topup_tenant_credits_admin(
    tenant_id: str,
    payload: dict,
    admin: AuthenticatedActor = Depends(require_superadmin),
) -> dict:
    """Abona saldo prepago en MXN a un tenant (solo SUPERADMIN)."""
    from app.services.plans import topup_tenant_credits

    amount = float(payload.get("amount_mxn") or 0)
    desc = str(payload.get("description") or "Abono administrativo de saldo").strip()
    new_balance = await topup_tenant_credits(
        tenant_id=tenant_id,
        amount_mxn=amount,
        actor_user_id=admin.user_id,
        description=desc,
    )
    return {"tenant_id": tenant_id, "credit_balance_mxn": new_balance}


class AdminIssueOpinionRequest(BaseModel):
    admin_notes: str | None = None


@router.get("/opinions")
async def list_admin_opinions(
    _admin: AuthenticatedActor = Depends(require_superadmin),
) -> list[dict]:
    """Lista las solicitudes de Dictamen Técnico Formal de toda la plataforma."""
    pool = get_db_pool()
    if pool is None:
        return []

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT o.id::text, o.folio, t.name, o.verification_uuid::text,
                   o.requester_email, o.reason, o.recipient_name,
                   o.reference_number, o.status, o.admin_notes,
                   o.report_sha256, o.created_at, o.reviewed_at
            FROM technical_opinions o
            JOIN tenants t ON t.id = o.tenant_id
            ORDER BY CASE WHEN o.status = 'PENDING_REVIEW' THEN 0 ELSE 1 END, o.created_at DESC
            LIMIT 100
            """
        )
        rows = await cur.fetchall()

    return [
        {
            "id": r[0],
            "folio": r[1],
            "tenant_name": r[2],
            "verification_uuid": r[3],
            "requester_email": r[4],
            "reason": r[5],
            "recipient_name": r[6],
            "reference_number": r[7],
            "status": r[8],
            "admin_notes": r[9],
            "report_sha256": r[10],
            "created_at": r[11].isoformat() if r[11] else None,
            "reviewed_at": r[12].isoformat() if r[12] else None,
        }
        for r in rows
    ]


@router.post("/opinions/{opinion_id}/issue")
async def issue_admin_opinion(
    opinion_id: str,
    payload: AdminIssueOpinionRequest,
    admin: AuthenticatedActor = Depends(require_superadmin),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Revisa y emite la versión formal del Dictamen Técnico Criptográfico (Nivel 2)."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT folio, verification_uuid::text, requester_email, reason,
                   recipient_name, reference_number, status
            FROM technical_opinions
            WHERE id = %s::uuid
            """,
            (opinion_id,),
        )
        row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Solicitud de dictamen no encontrada.")

    evidence = await db_get_evidence_by_uuid(row[1])
    if evidence is None:
        raise HTTPException(status_code=404, detail="Expediente asociado no encontrado.")

    notes = (
        payload.admin_notes.strip()
        if payload.admin_notes and payload.admin_notes.strip()
        else "Expediente verificado sin anomalias criptograficas, de integridad SHA-256 ni de bitacora."
    )
    verify_url = f"{settings.frontend_base_url.rstrip('/')}/verify/{row[1]}"
    _pdf_bytes, report_sha = render_evidence_report_pdf(
        evidence=evidence,
        verify_url=verify_url,
        formal_opinion={
            "folio": row[0],
            "reason": row[3],
            "recipient_name": row[4],
            "reference_number": row[5],
            "admin_notes": notes,
        },
    )

    uid = admin.user_id if not admin.user_id.startswith("apikey:") else None
    async with pool.connection() as conn:
        await conn.execute(
            """
            UPDATE technical_opinions
            SET status = 'ISSUED',
                admin_notes = %s,
                reviewed_by = %s::uuid,
                reviewed_at = NOW(),
                report_sha256 = %s
            WHERE id = %s::uuid
            """,
            (notes, uid, report_sha, opinion_id),
        )
        await conn.commit()

    try:
        email_provider = get_email_provider(settings)
        doc_url = f"{settings.frontend_base_url.rstrip('/')}/documents/{row[1]}"
        await email_provider.send_email(
            to_email=row[2],
            subject=f"Dictamen Técnico Formal emitido: {row[0]}",
            html_body=(
                f"<p>Tu <strong>Dictamen Técnico Criptográfico Formal</strong> (folio <code>{row[0]}</code>) "
                "fue revisado y emitido por el equipo técnico de FideSign.</p>"
                f"<p><a href='{doc_url}'>Descárgalo aquí desde el detalle del documento</a>.</p>"
            ),
        )
    except Exception:
        pass

    return {"id": opinion_id, "folio": row[0], "status": "ISSUED", "report_sha256": report_sha}


class AdminUserEraseRequest(BaseModel):
    challenge_word: str
    early_override_acknowledged: bool = False


@router.get("/users/{target_user_id}/erasure-assessment")
async def admin_user_erasure_assessment(
    target_user_id: str,
    _admin: AuthenticatedActor = Depends(require_superadmin),
) -> dict:
    """Evalúa documentos vigentes y políticas de retención antes de suprimir cualquier usuario."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        res = await assess_user_erasure_risk(conn, target_user_id=target_user_id, tenant_id=None)
    if res is None:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")
    return res


@router.post("/users/{target_user_id}/block")
async def admin_block_user_lfpdppp(
    target_user_id: str,
    admin: AuthenticatedActor = Depends(require_superadmin),
) -> dict:
    """Aplica Bloqueo Art. 26 LFPDPPP conservando evidencia hasta concluir retención."""
    if target_user_id == admin.user_id:
        raise HTTPException(status_code=400, detail="No puedes bloquear tu propia cuenta.")

    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        try:
            return await block_user_lfpdppp(conn, target_user_id=target_user_id, tenant_id=None)
        except ValueError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/users/{target_user_id}/erase")
async def admin_erase_user_lfpdppp(
    target_user_id: str,
    payload: AdminUserEraseRequest,
    admin: AuthenticatedActor = Depends(require_superadmin),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Destruye datos personales, trazos e imágenes KYC de un usuario y emite Acta LFPDPPP."""
    if target_user_id == admin.user_id:
        raise HTTPException(status_code=400, detail="No puedes suprimir tu propia cuenta.")

    word = payload.challenge_word.strip().upper()
    if not word:
        raise HTTPException(status_code=400, detail="Debes escribir la palabra variable de confirmación.")

    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    uid = admin.user_id if not admin.user_id.startswith("apikey:") else admin.tenant_id
    async with pool.connection() as conn:
        cur_ch = await conn.execute(
            """
            SELECT id::text FROM trash_challenges
            WHERE tenant_id = %s::uuid AND user_id = %s::uuid
              AND scope = 'user_arco' AND challenge_word = %s
              AND used_at IS NULL AND expires_at > NOW()
            ORDER BY created_at DESC LIMIT 1
            """,
            (admin.tenant_id, uid, word),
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
                target_user_id=target_user_id,
                tenant_id=None,
                actor_user_id=admin.user_id,
                actor_email=admin.email,
                challenge_word=word,
                early_override_acknowledged=payload.early_override_acknowledged,
                settings=settings,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        await conn.execute("UPDATE trash_challenges SET used_at = NOW() WHERE id = %s::uuid", (ch_row[0],))
        await conn.commit()
        return res


@router.get("/users/template.csv")
async def download_admin_users_csv_template(
    _admin: AuthenticatedActor = Depends(require_superadmin),
) -> Response:
    """Descarga la plantilla CSV oficial para carga masiva global (SUPERADMIN)."""
    csv_bytes = build_users_csv_template()
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="fidesign_plantilla_usuarios.csv"'},
    )


@router.post("/users/bulk-import")
async def bulk_import_admin_users(
    tenant_id: str = Form(...),
    csv_file: UploadFile = File(...),
    admin: AuthenticatedActor = Depends(require_superadmin),
) -> dict:
    """Carga masiva vía CSV de usuarios internos y contactos externos para cualquier tenant."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    raw = await csv_file.read()
    if len(raw) > 2 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="El archivo CSV excede el límite de 2 MB.")

    inviter_uuid = admin.user_id if not admin.user_id.startswith("apikey:") else None
    async with pool.connection() as conn:
        result = await process_users_csv_import(
            conn,
            csv_bytes=raw,
            target_tenant_id=tenant_id,
            actor_user_id=inviter_uuid,
            allow_internal=True,
        )
        await record_security_event(
            conn,
            action="ADMIN_USERS_BULK_IMPORTED",
            scope="PLATFORM",
            tenant_id=tenant_id,
            actor_user_id=admin.user_id,
            actor_email=admin.email,
            actor_role=admin.role,
            target_type="tenant",
            target_id=tenant_id,
            metadata={
                "created_internal": result["created_internal"],
                "created_external": result["created_external"],
                "updated": result["updated"],
            },
        )
        await conn.commit()
    return result


@router.get("/audit-logs")
async def get_admin_audit_logs(
    scope: str = "ALL",
    tenant_id: str | None = None,
    action: str | None = None,
    limit: int = 120,
    _admin: AuthenticatedActor = Depends(require_superadmin),
) -> list[dict]:
    """Consulta global de eventos de auditoría (plataforma y tenants)."""
    pool = get_db_pool()
    if pool is None:
        return []
    async with pool.connection() as conn:
        return await list_audit_logs(
            conn,
            tenant_id=tenant_id,
            scope=scope,
            action_filter=action,
            limit=limit,
        )


@router.get("/audit-batches")
async def get_admin_audit_batches(
    scope: str = "ALL",
    tenant_id: str | None = None,
    _admin: AuthenticatedActor = Depends(require_superadmin),
) -> list[dict]:
    """Lista global de lotes .jsonl.gz archivados en GCS."""
    pool = get_db_pool()
    if pool is None:
        return []
    async with pool.connection() as conn:
        return await list_audit_batches(conn, tenant_id=tenant_id, scope=scope)


@router.post("/audit-batches/{batch_id}/verify")
async def verify_admin_audit_batch(
    batch_id: str,
    _admin: AuthenticatedActor = Depends(require_superadmin),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Verifica SHA-256 y cadena completa de un lote en GCS."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")
    async with pool.connection() as conn:
        res = await verify_audit_batch_integrity(conn, settings, batch_id=batch_id)
    if not res.get("found"):
        raise HTTPException(status_code=404, detail="Lote no encontrado.")
    return res


@router.post("/audit-batches/archive-now")
async def archive_admin_audit_now(
    _admin: AuthenticatedActor = Depends(require_superadmin),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Archiva manualmente todos los eventos pendientes hacia GCS (.jsonl.gz)."""
    return await archive_audit_logs_to_gcs(settings=settings, force_all=True)
