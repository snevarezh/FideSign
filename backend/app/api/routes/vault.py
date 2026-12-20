"""Enterprise Vault routes: folders, PDF preview, soft-delete, crypto-shredding, and RBAC/ACL."""

from __future__ import annotations

import csv
import hashlib
import io
import json
import re
from datetime import datetime
from uuid import uuid4

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Response,
    UploadFile,
    status,
)

from app.core.config import Settings, get_settings
from app.db.database import get_db_pool
from app.schemas.vault import (
    VaultAclCreateRequest,
    VaultAclItem,
    VaultAuditItem,
    VaultConfigResponse,
    VaultConfigUpdate,
    VaultFileItem,
    VaultFolderCreateRequest,
    VaultFolderItem,
    VaultLevelRule,
    VaultPurgeRequest,
    VaultSchemaImpactItem,
    VaultSchemaImpactResponse,
    VaultSchemaItem,
    VaultSchemaUpdateRequest,
    VaultSearchFileItem,
    VaultSearchResponse,
    VaultTenantUserItem,
)
from app.services.auth import AuthenticatedActor, get_current_user
from app.services.deletion_certificate import create_deletion_certificate
from app.services.plans import require_feature
from app.services.retention_catalog import RETENTION_CATEGORY_MAP
from app.services.vault_storage import (
    decrypt_vault_payload,
    encrypt_vault_payload,
    ensure_tenant_gcs_bucket,
    get_vault_object,
    purge_vault_object,
    put_vault_object,
)

router = APIRouter(prefix="/v1/vault", tags=["vault"])

PURGE_CONFIRMATION_PHRASE = "ELIMINAR DEFINITIVAMENTE"

ROLE_PRESETS: dict[str, dict[str, bool]] = {
    "RECORDS_MANAGER": {
        "can_read": True,
        "can_write": True,
        "can_sign": True,
        "can_soft_delete": True,
        "can_purge": False,
    },
    "EDITOR_SIGNER": {
        "can_read": True,
        "can_write": True,
        "can_sign": True,
        "can_soft_delete": False,
        "can_purge": False,
    },
    "UPLOADER_ONLY": {
        "can_read": False,
        "can_write": True,
        "can_sign": False,
        "can_soft_delete": False,
        "can_purge": False,
    },
    "VIEWER_AUDITOR": {
        "can_read": True,
        "can_write": False,
        "can_sign": False,
        "can_soft_delete": False,
        "can_purge": False,
    },
}

STANDARD_TEMPLATES: dict[str, list[str]] = {
    "RH_EMPLEADOS": [
        "/Empleados",
        "/Empleados/01_Contratacion",
        "/Empleados/02_Identificacion_KYC",
        "/Empleados/03_Adendas_y_Renovaciones",
        "/Empleados/04_Finiquito_y_Baja",
    ],
    "CONTRATOS": [
        "/Contratos",
        "/Contratos/Clientes",
        "/Contratos/Proveedores",
        "/Contratos/Confidencialidad_NDA",
    ],
    "EXPEDIENTES": [
        "/Expedientes",
        "/Expedientes/Activos",
        "/Expedientes/Historico",
    ],
}


def _require_vault_plan(actor: AuthenticatedActor = Depends(get_current_user)) -> AuthenticatedActor:
    require_feature(actor.plan, actor.role, "vault_access", "Gestión de Expedientes (Plan Empresas)")
    return actor


def _require_tenant_admin(actor: AuthenticatedActor) -> None:
    if actor.role not in ("OWNER", "SUPERADMIN"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo el Administrador de la Empresa puede modificar configuración, roles o custodia.",
        )


async def _log_vault_audit(
    conn,
    *,
    tenant_id: str,
    actor_user_id: str | None,
    action: str,
    target_ref: str,
    details: dict,
) -> None:
    uid = actor_user_id if actor_user_id and not actor_user_id.startswith("apikey:") else None
    await conn.execute(
        """
        INSERT INTO vault_access_audit (tenant_id, actor_user_id, action, target_ref, details_json)
        VALUES (%s::uuid, %s::uuid, %s, %s, %s::jsonb)
        """,
        (tenant_id, uid, action, target_ref, json.dumps(details)),
    )


async def _check_folder_permission(
    conn,
    *,
    actor: AuthenticatedActor,
    folder_id: str | None,
    perm_column: str,
) -> None:
    if actor.role in ("OWNER", "SUPERADMIN"):
        return

    cur = await conn.execute(
        f"""
        SELECT COALESCE(BOOL_OR({perm_column}), FALSE)
        FROM vault_folder_acls
        WHERE tenant_id = %s::uuid
          AND user_id = %s::uuid
          AND (folder_id IS NULL OR folder_id = %s::uuid)
        """,
        (actor.tenant_id, actor.user_id, folder_id),
    )
    allowed = bool((await cur.fetchone())[0])
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"No tienes permiso ({perm_column}) sobre este expediente o carpeta.",
        )


async def _get_or_init_config(conn, tenant_id: str, settings: Settings) -> tuple[str, str | None, bool, str, list[str], str | None]:
    cur = await conn.execute(
        """
        SELECT custody_mode, gcs_bucket_name, template_key, folder_levels_json, external_root_id
        FROM vault_configs
        WHERE tenant_id = %s::uuid
        """,
        (tenant_id,),
    )
    row = await cur.fetchone()
    if row is not None:
        levels = row[3] if isinstance(row[3], list) else json.loads(row[3] or "[]")
        dedicated = bool(row[1] and row[1].startswith("fidesign-vault-"))
        return row[0], row[1], dedicated, row[2], levels, row[4]

    bucket_name, dedicated = ensure_tenant_gcs_bucket(tenant_id, settings)
    default_levels = ["Contratos", "{año}", "{tipo_documento}"]
    await conn.execute(
        """
        INSERT INTO vault_configs (tenant_id, custody_mode, gcs_bucket_name, template_key, folder_levels_json)
        VALUES (%s::uuid, 'FIDESIGN_GCS', %s, 'CONTRATOS', %s::jsonb)
        ON CONFLICT (tenant_id) DO NOTHING
        """,
        (tenant_id, bucket_name, json.dumps(default_levels)),
    )
    await conn.commit()
    return "FIDESIGN_GCS", bucket_name, dedicated, "CONTRATOS", default_levels, None


async def _create_folder_path(
    conn,
    *,
    tenant_id: str,
    full_path: str,
    created_by: str | None,
) -> VaultFolderItem:
    parts = [p.strip() for p in full_path.strip("/").split("/") if p.strip()]
    if not parts:
        raise HTTPException(status_code=400, detail="Ruta de carpeta inválida.")

    parent_id: str | None = None
    current_path = ""
    last_row = None

    uid = created_by if created_by and not created_by.startswith("apikey:") else None
    for part in parts:
        current_path = f"{current_path}/{part}"
        cur = await conn.execute(
            """
            SELECT id::text, parent_id::text, name, full_path, created_at
            FROM vault_folders
            WHERE tenant_id = %s::uuid AND full_path = %s
            """,
            (tenant_id, current_path),
        )
        row = await cur.fetchone()
        if row is None:
            cur_ins = await conn.execute(
                """
                INSERT INTO vault_folders (tenant_id, parent_id, name, full_path, created_by)
                VALUES (%s::uuid, %s::uuid, %s, %s, %s::uuid)
                RETURNING id::text, parent_id::text, name, full_path, created_at
                """,
                (tenant_id, parent_id, part, current_path, uid),
            )
            row = await cur_ins.fetchone()
        parent_id = row[0]
        last_row = row

    return VaultFolderItem(
        id=last_row[0],
        parent_id=last_row[1],
        name=last_row[2],
        full_path=last_row[3],
        created_at=last_row[4],
    )


@router.get("/config", response_model=VaultConfigResponse)
async def get_vault_config(
    actor: AuthenticatedActor = Depends(_require_vault_plan),
    settings: Settings = Depends(get_settings),
) -> VaultConfigResponse:
    """Obtiene la configuración de custodia y estructura de carpetas del tenant."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        custody_mode, bucket, dedicated, tpl, levels, ext_root = await _get_or_init_config(
            conn, actor.tenant_id, settings
        )

    return VaultConfigResponse(
        tenant_id=actor.tenant_id,
        custody_mode=custody_mode,
        gcs_bucket_name=bucket,
        dedicated_bucket_active=dedicated,
        template_key=tpl,
        folder_levels=levels,
        external_root_id=ext_root,
    )


@router.put("/config", response_model=VaultConfigResponse)
async def update_vault_config(
    payload: VaultConfigUpdate,
    actor: AuthenticatedActor = Depends(_require_vault_plan),
    settings: Settings = Depends(get_settings),
) -> VaultConfigResponse:
    """Actualiza el modo de custodia, plantilla estándar y niveles de carpetas."""
    _require_tenant_admin(actor)
    if payload.custody_mode not in {"FIDESIGN_GCS", "GOOGLE_DRIVE", "ONEDRIVE"}:
        raise HTTPException(status_code=400, detail="Modo de custodia inválido.")
    if not payload.folder_levels or len(payload.folder_levels) > 5:
        raise HTTPException(status_code=400, detail="Define entre 1 y 5 niveles de carpetas.")

    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        _, existing_bucket, dedicated, _, _, _ = await _get_or_init_config(
            conn, actor.tenant_id, settings
        )
        bucket_name = existing_bucket
        if payload.custody_mode == "FIDESIGN_GCS" and not bucket_name:
            bucket_name, dedicated = ensure_tenant_gcs_bucket(actor.tenant_id, settings)

        await conn.execute(
            """
            UPDATE vault_configs
            SET custody_mode = %s,
                gcs_bucket_name = %s,
                template_key = %s,
                folder_levels_json = %s::jsonb,
                external_root_id = %s,
                updated_at = NOW()
            WHERE tenant_id = %s::uuid
            """,
            (
                payload.custody_mode,
                bucket_name,
                payload.template_key,
                json.dumps([lv.strip() for lv in payload.folder_levels if lv.strip()]),
                payload.external_root_id,
                actor.tenant_id,
            ),
        )
        await _log_vault_audit(
            conn,
            tenant_id=actor.tenant_id,
            actor_user_id=actor.user_id,
            action="VAULT_CONFIG_UPDATED",
            target_ref=payload.custody_mode,
            details={"template_key": payload.template_key, "levels": payload.folder_levels},
        )
        await conn.commit()

    return VaultConfigResponse(
        tenant_id=actor.tenant_id,
        custody_mode=payload.custody_mode,
        gcs_bucket_name=bucket_name,
        dedicated_bucket_active=dedicated,
        template_key=payload.template_key,
        folder_levels=[lv.strip() for lv in payload.folder_levels if lv.strip()],
        external_root_id=payload.external_root_id,
    )


PATTERN_SPECS: dict[str, tuple[str, str]] = {
    "YEAR": (r"^\d{4}$", "Año de 4 dígitos (ej. 2026)"),
    "RFC": (r"^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$", "RFC mexicano válido (12 o 13 caracteres)"),
    "YYYY_MM": (r"^\d{4}-(0[1-9]|1[0-2])$", "Año-Mes (ej. 2026-12)"),
    "ALPHANUM_CODE": (r"^[A-Za-z0-9_-]{2,40}$", "Código alfanumérico sin espacios (ej. EMP-001)"),
}


def _validate_segment_against_rule(segment: str, rule: VaultLevelRule) -> tuple[bool, str | None]:
    mode = rule.mode.upper()
    if mode == "FREE":
        return True, None
    if mode == "CATALOG":
        allowed = [v.strip() for v in rule.allowed_values if v.strip()]
        if segment in allowed:
            return True, None
        return False, f"'{segment}' no está en el catálogo permitido ({', '.join(allowed)})"
    if mode == "PATTERN":
        key = (rule.pattern_key or "ALPHANUM_CODE").upper()
        if key == "CUSTOM_REGEX" and rule.custom_regex:
            try:
                if re.match(rule.custom_regex, segment):
                    return True, None
                return False, f"'{segment}' no coincide con el patrón {rule.custom_regex}"
            except re.error:
                return False, "Expresión regular inválida en la regla"
        regex, desc = PATTERN_SPECS.get(key, PATTERN_SPECS["ALPHANUM_CODE"])
        if re.match(regex, segment):
            return True, None
        return False, f"'{segment}' no cumple formato: {desc}"
    return True, None


def _evaluate_folder_compliance(
    full_path: str,
    levels: list[VaultLevelRule],
    allow_extra_depth: bool,
) -> tuple[bool, str | None]:
    parts = [p for p in full_path.strip("/").split("/") if p]
    if len(parts) <= 1:
        return True, None
    for idx in range(1, len(parts)):
        rule_idx = idx - 1
        if rule_idx >= len(levels):
            if allow_extra_depth:
                return True, None
            return False, f"Excede el nivel máximo configurado ({len(levels) + 1} niveles)"
        ok, reason = _validate_segment_against_rule(parts[idx], levels[rule_idx])
        if not ok:
            return False, f"Nivel {idx + 1}: {reason}"
    return True, None


async def _load_tenant_schemas_by_root_name(
    conn, tenant_id: str
) -> dict[str, tuple[str, list[VaultLevelRule], bool]]:
    cur = await conn.execute(
        """
        SELECT f.name, f.id::text, s.levels_json, s.allow_extra_depth
        FROM vault_folder_schemas s
        JOIN vault_folders f ON f.id = s.root_folder_id
        WHERE s.tenant_id = %s::uuid
        """,
        (tenant_id,),
    )
    rows = await cur.fetchall()
    result: dict[str, tuple[str, list[VaultLevelRule], bool]] = {}
    for r in rows:
        raw_levels = r[2] if isinstance(r[2], list) else json.loads(r[2] or "[]")
        parsed_levels = [VaultLevelRule(**lv) for lv in raw_levels]
        result[r[0]] = (r[1], parsed_levels, bool(r[3]))
    return result


@router.get("/folders", response_model=list[VaultFolderItem])
async def list_vault_folders(
    actor: AuthenticatedActor = Depends(_require_vault_plan),
) -> list[VaultFolderItem]:
    """Lista las carpetas visibles según el rol y ACLs, evaluando cumplimiento de esquema."""
    pool = get_db_pool()
    if pool is None:
        return []

    async with pool.connection() as conn:
        schemas_by_root = await _load_tenant_schemas_by_root_name(conn, actor.tenant_id)
        if actor.role in ("OWNER", "SUPERADMIN"):
            cur = await conn.execute(
                """
                SELECT id::text, parent_id::text, name, full_path, created_at
                FROM vault_folders
                WHERE tenant_id = %s::uuid
                ORDER BY full_path ASC
                """,
                (actor.tenant_id,),
            )
        else:
            cur = await conn.execute(
                """
                SELECT DISTINCT f.id::text, f.parent_id::text, f.name, f.full_path, f.created_at
                FROM vault_folders f
                JOIN vault_folder_acls a ON a.tenant_id = f.tenant_id
                WHERE f.tenant_id = %s::uuid
                  AND a.user_id = %s::uuid
                  AND (a.can_read = TRUE OR a.can_write = TRUE)
                  AND (a.folder_id IS NULL OR a.folder_id = f.id)
                ORDER BY f.full_path ASC
                """,
                (actor.tenant_id, actor.user_id),
            )
        rows = await cur.fetchall()

    items: list[VaultFolderItem] = []
    for r in rows:
        parts = [p for p in r[3].strip("/").split("/") if p]
        root_name = parts[0] if parts else ""
        is_ok = True
        reason: str | None = None
        if root_name in schemas_by_root:
            _, lvls, extra = schemas_by_root[root_name]
            is_ok, reason = _evaluate_folder_compliance(r[3], lvls, extra)
        items.append(
            VaultFolderItem(
                id=r[0],
                parent_id=r[1],
                name=r[2],
                full_path=r[3],
                is_compliant=is_ok,
                compliance_reason=reason,
                created_at=r[4],
            )
        )
    return items


@router.post("/folders/apply-template", response_model=list[VaultFolderItem])
async def apply_standard_template(
    template_key: str = Query(...),
    actor: AuthenticatedActor = Depends(_require_vault_plan),
) -> list[VaultFolderItem]:
    """Crea la estructura estándar de carpetas para RH, Contratos o Expedientes."""
    _require_tenant_admin(actor)
    paths = STANDARD_TEMPLATES.get(template_key.upper())
    if not paths:
        raise HTTPException(status_code=400, detail="Plantilla desconocida.")

    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    created: list[VaultFolderItem] = []
    async with pool.connection() as conn:
        for p in paths:
            created.append(
                await _create_folder_path(
                    conn,
                    tenant_id=actor.tenant_id,
                    full_path=p,
                    created_by=actor.user_id,
                )
            )
        await conn.commit()
    return created


@router.post("/folders", response_model=VaultFolderItem)
async def create_vault_folder(
    payload: VaultFolderCreateRequest,
    actor: AuthenticatedActor = Depends(_require_vault_plan),
) -> VaultFolderItem:
    """Crea una carpeta validando las reglas de gobernanza de su carpeta Nivel 1."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    clean_name = payload.name.strip().strip("/")
    if not clean_name or "/" in clean_name:
        raise HTTPException(
            status_code=400,
            detail="Ingresa un nombre válido de carpeta para este nivel (sin '/').",
        )

    async with pool.connection() as conn:
        await _check_folder_permission(
            conn,
            actor=actor,
            folder_id=payload.parent_id,
            perm_column="can_write",
        )
        prefix = ""
        if payload.parent_id:
            cur_p = await conn.execute(
                "SELECT full_path FROM vault_folders WHERE id = %s::uuid AND tenant_id = %s::uuid",
                (payload.parent_id, actor.tenant_id),
            )
            p_row = await cur_p.fetchone()
            if p_row is None:
                raise HTTPException(status_code=404, detail="Carpeta padre no encontrada.")
            prefix = p_row[0]

            target_path = f"{prefix}/{clean_name}"
            root_name = [p for p in target_path.strip("/").split("/") if p][0]
            schemas_by_root = await _load_tenant_schemas_by_root_name(conn, actor.tenant_id)
            if root_name in schemas_by_root:
                _, lvls, extra = schemas_by_root[root_name]
                ok, reason = _evaluate_folder_compliance(target_path, lvls, extra)
                if not ok:
                    raise HTTPException(
                        status_code=422,
                        detail=f"Regla de estructura ({root_name}): {reason}",
                    )
        else:
            target_path = f"/{clean_name}"

        item = await _create_folder_path(
            conn,
            tenant_id=actor.tenant_id,
            full_path=target_path,
            created_by=actor.user_id,
        )
        await conn.commit()
    return item


@router.delete("/folders/{folder_id}")
async def delete_vault_folder(
    folder_id: str,
    confirmation_name: str | None = Query(default=None),
    actor: AuthenticatedActor = Depends(_require_vault_plan),
) -> dict[str, str]:
    """Elimina una carpeta (y sus subcarpetas vacías) validando confirmación por nivel."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        await _check_folder_permission(
            conn,
            actor=actor,
            folder_id=folder_id,
            perm_column="can_soft_delete",
        )
        cur_f = await conn.execute(
            "SELECT name, full_path FROM vault_folders WHERE id = %s::uuid AND tenant_id = %s::uuid",
            (folder_id, actor.tenant_id),
        )
        row_f = await cur_f.fetchone()
        if row_f is None:
            raise HTTPException(status_code=404, detail="Carpeta no encontrada.")
        folder_name, target_path = row_f[0], row_f[1]

        parts = [p for p in target_path.strip("/").split("/") if p]
        depth = len(parts)
        require_confirm = depth <= 3
        if depth >= 2 and parts:
            schemas_by_root = await _load_tenant_schemas_by_root_name(conn, actor.tenant_id)
            if parts[0] in schemas_by_root:
                _, lvls, _ = schemas_by_root[parts[0]]
                rule_idx = depth - 2
                if rule_idx < len(lvls) and lvls[rule_idx].require_delete_confirmation is not None:
                    require_confirm = bool(lvls[rule_idx].require_delete_confirmation)
        if depth == 1:
            require_confirm = True

        if require_confirm and (confirmation_name or "").strip() != folder_name:
            raise HTTPException(
                status_code=400,
                detail=f"Debes escribir exactamente '{folder_name}' para confirmar la eliminación de esta carpeta (Nivel {depth}).",
            )

        cur_files = await conn.execute(
            """
            SELECT COUNT(*)
            FROM vault_files vf
            JOIN vault_folders fld ON fld.id = vf.folder_id
            WHERE vf.tenant_id = %s::uuid
              AND vf.status IN ('ACTIVE', 'DELETED')
              AND (fld.id = %s::uuid OR fld.full_path LIKE %s)
            """,
            (actor.tenant_id, folder_id, f"{target_path.rstrip('/')}/%"),
        )
        file_count = int((await cur_files.fetchone())[0])
        if file_count > 0:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"La carpeta '{target_path}' contiene {file_count} archivo(s) activo(s) o en Papelera. "
                    "Púrgalos definitivamente antes de eliminar la carpeta."
                ),
            )

        await conn.execute(
            "DELETE FROM vault_folders WHERE id = %s::uuid AND tenant_id = %s::uuid",
            (folder_id, actor.tenant_id),
        )
        await _log_vault_audit(
            conn,
            tenant_id=actor.tenant_id,
            actor_user_id=actor.user_id,
            action="FOLDER_DELETED",
            target_ref=target_path,
            details={"folder_id": folder_id},
        )
        await conn.commit()

    return {"status": "deleted", "full_path": target_path}


@router.get("/schemas", response_model=list[VaultSchemaItem])
async def list_vault_schemas(
    actor: AuthenticatedActor = Depends(_require_vault_plan),
) -> list[VaultSchemaItem]:
    """Lista todas las carpetas Nivel 1 y la regla de estructura asignada a cada una."""
    pool = get_db_pool()
    if pool is None:
        return []

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT
                f.id::text,
                f.name,
                f.full_path,
                COALESCE(s.template_key, 'FREE'),
                COALESCE(s.levels_json, '[]'::jsonb),
                COALESCE(s.allow_extra_depth, TRUE),
                s.updated_at
            FROM vault_folders f
            LEFT JOIN vault_folder_schemas s ON s.root_folder_id = f.id
            WHERE f.tenant_id = %s::uuid
              AND f.parent_id IS NULL
            ORDER BY f.full_path ASC
            """,
            (actor.tenant_id,),
        )
        rows = await cur.fetchall()

    return [
        VaultSchemaItem(
            root_folder_id=r[0],
            root_folder_name=r[1],
            root_folder_path=r[2],
            template_key=r[3],
            levels=[
                VaultLevelRule(**lv)
                for lv in (r[4] if isinstance(r[4], list) else json.loads(r[4] or "[]"))
            ],
            allow_extra_depth=bool(r[5]),
            updated_at=r[6],
        )
        for r in rows
    ]


@router.post("/schemas/{root_folder_id}/preview-impact", response_model=VaultSchemaImpactResponse)
async def preview_schema_impact(
    root_folder_id: str,
    payload: VaultSchemaUpdateRequest,
    actor: AuthenticatedActor = Depends(_require_vault_plan),
) -> VaultSchemaImpactResponse:
    """Evalúa qué carpetas existentes quedarían fuera de regla antes de guardar el cambio."""
    _require_tenant_admin(actor)
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        cur_root = await conn.execute(
            "SELECT full_path FROM vault_folders WHERE id = %s::uuid AND tenant_id = %s::uuid AND parent_id IS NULL",
            (root_folder_id, actor.tenant_id),
        )
        root_row = await cur_root.fetchone()
        if root_row is None:
            raise HTTPException(status_code=404, detail="Carpeta Nivel 1 no encontrada.")
        root_prefix = root_row[0].rstrip("/") + "/"

        cur_desc = await conn.execute(
            """
            SELECT id::text, full_path
            FROM vault_folders
            WHERE tenant_id = %s::uuid
              AND full_path LIKE %s
            ORDER BY full_path ASC
            """,
            (actor.tenant_id, f"{root_prefix}%"),
        )
        desc_rows = await cur_desc.fetchall()

    non_compliant: list[VaultSchemaImpactItem] = []
    for r in desc_rows:
        ok, reason = _evaluate_folder_compliance(r[1], payload.levels, payload.allow_extra_depth)
        if not ok:
            non_compliant.append(
                VaultSchemaImpactItem(
                    folder_id=r[0],
                    full_path=r[1],
                    reason=reason or "No cumple la nueva regla",
                )
            )

    return VaultSchemaImpactResponse(
        total_checked=len(desc_rows),
        non_compliant_count=len(non_compliant),
        non_compliant_folders=non_compliant,
    )


@router.put("/schemas/{root_folder_id}", response_model=VaultSchemaItem)
async def update_vault_schema(
    root_folder_id: str,
    payload: VaultSchemaUpdateRequest,
    actor: AuthenticatedActor = Depends(_require_vault_plan),
) -> VaultSchemaItem:
    """Guarda la regla de estructura para una carpeta Nivel 1 sin alterar archivos existentes."""
    _require_tenant_admin(actor)
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    levels_dump = [lv.model_dump() for lv in payload.levels]
    async with pool.connection() as conn:
        cur_root = await conn.execute(
            "SELECT id::text, name, full_path FROM vault_folders WHERE id = %s::uuid AND tenant_id = %s::uuid AND parent_id IS NULL",
            (root_folder_id, actor.tenant_id),
        )
        root_row = await cur_root.fetchone()
        if root_row is None:
            raise HTTPException(status_code=404, detail="Carpeta Nivel 1 no encontrada.")

        cur_up = await conn.execute(
            """
            INSERT INTO vault_folder_schemas (tenant_id, root_folder_id, template_key, levels_json, allow_extra_depth, updated_at)
            VALUES (%s::uuid, %s::uuid, %s, %s::jsonb, %s, NOW())
            ON CONFLICT (root_folder_id)
            DO UPDATE SET
                template_key = EXCLUDED.template_key,
                levels_json = EXCLUDED.levels_json,
                allow_extra_depth = EXCLUDED.allow_extra_depth,
                updated_at = NOW()
            RETURNING updated_at
            """,
            (
                actor.tenant_id,
                root_folder_id,
                payload.template_key,
                json.dumps(levels_dump),
                payload.allow_extra_depth,
            ),
        )
        updated_at = (await cur_up.fetchone())[0]
        await _log_vault_audit(
            conn,
            tenant_id=actor.tenant_id,
            actor_user_id=actor.user_id,
            action="VAULT_SCHEMA_UPDATED",
            target_ref=root_row[2],
            details={
                "template_key": payload.template_key,
                "levels_count": len(levels_dump),
                "allow_extra_depth": payload.allow_extra_depth,
            },
        )
        await conn.commit()

    return VaultSchemaItem(
        root_folder_id=root_row[0],
        root_folder_name=root_row[1],
        root_folder_path=root_row[2],
        template_key=payload.template_key,
        levels=payload.levels,
        allow_extra_depth=payload.allow_extra_depth,
        updated_at=updated_at,
    )


@router.get("/files", response_model=list[VaultFileItem])
async def list_vault_files(
    folder_id: str | None = Query(default=None),
    include_deleted: bool = Query(default=False),
    actor: AuthenticatedActor = Depends(_require_vault_plan),
) -> list[VaultFileItem]:
    """Lista los archivos activos (o en Papelera) de una carpeta."""
    pool = get_db_pool()
    if pool is None:
        return []

    async with pool.connection() as conn:
        await _check_folder_permission(
            conn,
            actor=actor,
            folder_id=folder_id,
            perm_column="can_read",
        )
        statuses = ("ACTIVE", "DELETED") if include_deleted else ("ACTIVE",)
        if folder_id:
            cur = await conn.execute(
                """
                SELECT id::text, folder_id::text, document_id::text, filename,
                       sha256_hex, size_bytes, status, deleted_at, purged_at, created_at
                FROM vault_files
                WHERE tenant_id = %s::uuid
                  AND folder_id = %s::uuid
                  AND status = ANY(%s)
                ORDER BY created_at DESC
                """,
                (actor.tenant_id, folder_id, list(statuses)),
            )
        else:
            cur = await conn.execute(
                """
                SELECT id::text, folder_id::text, document_id::text, filename,
                       sha256_hex, size_bytes, status, deleted_at, purged_at, created_at
                FROM vault_files
                WHERE tenant_id = %s::uuid
                  AND status = ANY(%s)
                ORDER BY created_at DESC
                """,
                (actor.tenant_id, list(statuses)),
            )
        rows = await cur.fetchall()

    return [
        VaultFileItem(
            id=r[0],
            folder_id=r[1],
            document_id=r[2],
            filename=r[3],
            sha256_hex=r[4],
            size_bytes=int(r[5]),
            status=r[6],
            deleted_at=r[7],
            purged_at=r[8],
            created_at=r[9],
        )
        for r in rows
    ]


@router.post("/files", response_model=VaultFileItem)
async def upload_vault_file(
    folder_id: str = Form(...),
    pdf_file: UploadFile = File(...),
    doc_category: str = Form("operativo_general"),
    document_expires_at: str | None = Form(None),
    actor: AuthenticatedActor = Depends(_require_vault_plan),
    settings: Settings = Depends(get_settings),
) -> VaultFileItem:
    """Sube un PDF cifrado con DEK única (AES-256-GCM) al expediente."""
    pdf_bytes = await pdf_file.read()
    if not pdf_bytes.startswith(b"%PDF"):
        raise HTTPException(status_code=400, detail="Solo se admiten archivos PDF válidos.")

    clean_category = doc_category if doc_category in RETENTION_CATEGORY_MAP else "operativo_general"
    parsed_exp: datetime | None = None
    if document_expires_at and document_expires_at.strip():
        try:
            parsed_exp = datetime.fromisoformat(document_expires_at.strip().replace("Z", "+00:00"))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="document_expires_at inválido (use ISO-8601).") from exc

    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    sha256_hex = hashlib.sha256(pdf_bytes).hexdigest()
    encrypted_bytes, dek_b64 = encrypt_vault_payload(pdf_bytes, settings)
    file_uuid = str(uuid4())
    storage_key = f"tenants/{actor.tenant_id}/vault/{folder_id}/{file_uuid}.bin"

    async with pool.connection() as conn:
        await _check_folder_permission(
            conn,
            actor=actor,
            folder_id=folder_id,
            perm_column="can_write",
        )
        _, bucket_name, _, _, _, _ = await _get_or_init_config(
            conn, actor.tenant_id, settings
        )
        put_vault_object(
            bucket_name=bucket_name,
            storage_key=storage_key,
            encrypted_bytes=encrypted_bytes,
            settings=settings,
        )

        uid = actor.user_id if not actor.user_id.startswith("apikey:") else None
        cur = await conn.execute(
            """
            INSERT INTO vault_files (
                id, tenant_id, folder_id, filename, storage_key, dek_encrypted_b64,
                sha256_hex, size_bytes, status, doc_category, document_expires_at, created_by
            )
            VALUES (%s::uuid, %s::uuid, %s::uuid, %s, %s, %s, %s, %s, 'ACTIVE', %s, %s, %s::uuid)
            RETURNING id::text, folder_id::text, document_id::text, filename,
                      sha256_hex, size_bytes, status, deleted_at, purged_at, created_at
            """,
            (
                file_uuid,
                actor.tenant_id,
                folder_id,
                pdf_file.filename or "documento.pdf",
                storage_key,
                dek_b64,
                sha256_hex,
                len(pdf_bytes),
                clean_category,
                parsed_exp,
                uid,
            ),
        )
        r = await cur.fetchone()
        await _log_vault_audit(
            conn,
            tenant_id=actor.tenant_id,
            actor_user_id=actor.user_id,
            action="FILE_UPLOADED",
            target_ref=r[3],
            details={"file_id": r[0], "folder_id": r[1], "sha256": sha256_hex},
        )
        await conn.commit()

    return VaultFileItem(
        id=r[0],
        folder_id=r[1],
        document_id=r[2],
        filename=r[3],
        sha256_hex=r[4],
        size_bytes=int(r[5]),
        status=r[6],
        deleted_at=r[7],
        purged_at=r[8],
        created_at=r[9],
    )


@router.get("/files/{file_id}/preview")
async def preview_vault_file(
    file_id: str,
    actor: AuthenticatedActor = Depends(_require_vault_plan),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Descifra al vuelo y retorna el PDF para el previsualizador integrado."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT folder_id::text, filename, storage_key, dek_encrypted_b64, status
            FROM vault_files
            WHERE id = %s::uuid AND tenant_id = %s::uuid
            """,
            (file_id, actor.tenant_id),
        )
        row = await cur.fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Archivo no encontrado.")
        if row[4] == "PURGED" or not row[3]:
            raise HTTPException(
                status_code=410,
                detail="Este archivo fue purgado definitivamente mediante Crypto-Shredding.",
            )

        await _check_folder_permission(
            conn,
            actor=actor,
            folder_id=row[0],
            perm_column="can_read",
        )
        _, bucket_name, _, _, _, _ = await _get_or_init_config(
            conn, actor.tenant_id, settings
        )

    encrypted = get_vault_object(
        bucket_name=bucket_name,
        storage_key=row[2],
        settings=settings,
    )
    raw_pdf = decrypt_vault_payload(encrypted, row[3], settings)
    return Response(
        content=raw_pdf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{row[1]}"'},
    )


@router.post("/files/{file_id}/trash", response_model=VaultFileItem)
async def soft_delete_vault_file(
    file_id: str,
    actor: AuthenticatedActor = Depends(_require_vault_plan),
) -> VaultFileItem:
    """Envía un archivo a Papelera (Soft-Delete) conservando evidencia en bitácora."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        cur_f = await conn.execute(
            "SELECT folder_id::text, filename FROM vault_files WHERE id = %s::uuid AND tenant_id = %s::uuid",
            (file_id, actor.tenant_id),
        )
        row_f = await cur_f.fetchone()
        if row_f is None:
            raise HTTPException(status_code=404, detail="Archivo no encontrado.")

        await _check_folder_permission(
            conn,
            actor=actor,
            folder_id=row_f[0],
            perm_column="can_soft_delete",
        )
        uid = actor.user_id if not actor.user_id.startswith("apikey:") else None
        cur = await conn.execute(
            """
            UPDATE vault_files
            SET status = 'DELETED', deleted_at = NOW(), deleted_by = %s::uuid
            WHERE id = %s::uuid AND tenant_id = %s::uuid
            RETURNING id::text, folder_id::text, document_id::text, filename,
                      sha256_hex, size_bytes, status, deleted_at, purged_at, created_at
            """,
            (uid, file_id, actor.tenant_id),
        )
        r = await cur.fetchone()
        await _log_vault_audit(
            conn,
            tenant_id=actor.tenant_id,
            actor_user_id=actor.user_id,
            action="FILE_SOFT_DELETED",
            target_ref=row_f[1],
            details={"file_id": file_id},
        )
        await conn.commit()

    return VaultFileItem(
        id=r[0],
        folder_id=r[1],
        document_id=r[2],
        filename=r[3],
        sha256_hex=r[4],
        size_bytes=int(r[5]),
        status=r[6],
        deleted_at=r[7],
        purged_at=r[8],
        created_at=r[9],
    )


@router.post("/files/{file_id}/restore", response_model=VaultFileItem)
async def restore_vault_file(
    file_id: str,
    actor: AuthenticatedActor = Depends(_require_vault_plan),
) -> VaultFileItem:
    """Restaura un archivo desde la Papelera."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        cur_f = await conn.execute(
            "SELECT folder_id::text, filename, status FROM vault_files WHERE id = %s::uuid AND tenant_id = %s::uuid",
            (file_id, actor.tenant_id),
        )
        row_f = await cur_f.fetchone()
        if row_f is None:
            raise HTTPException(status_code=404, detail="Archivo no encontrado.")
        if row_f[2] == "PURGED":
            raise HTTPException(status_code=410, detail="Un archivo purgado no puede restaurarse.")

        await _check_folder_permission(
            conn,
            actor=actor,
            folder_id=row_f[0],
            perm_column="can_soft_delete",
        )
        cur = await conn.execute(
            """
            UPDATE vault_files
            SET status = 'ACTIVE', deleted_at = NULL, deleted_by = NULL
            WHERE id = %s::uuid AND tenant_id = %s::uuid
            RETURNING id::text, folder_id::text, document_id::text, filename,
                      sha256_hex, size_bytes, status, deleted_at, purged_at, created_at
            """,
            (file_id, actor.tenant_id),
        )
        r = await cur.fetchone()
        await _log_vault_audit(
            conn,
            tenant_id=actor.tenant_id,
            actor_user_id=actor.user_id,
            action="FILE_RESTORED",
            target_ref=row_f[1],
            details={"file_id": file_id},
        )
        await conn.commit()

    return VaultFileItem(
        id=r[0],
        folder_id=r[1],
        document_id=r[2],
        filename=r[3],
        sha256_hex=r[4],
        size_bytes=int(r[5]),
        status=r[6],
        deleted_at=r[7],
        purged_at=r[8],
        created_at=r[9],
    )


@router.post("/files/{file_id}/purge", response_model=VaultFileItem)
async def purge_vault_file(
    file_id: str,
    payload: VaultPurgeRequest,
    actor: AuthenticatedActor = Depends(_require_vault_plan),
    settings: Settings = Depends(get_settings),
) -> VaultFileItem:
    """Vacía definitivamente un archivo aplicando Crypto-Shredding (NIST SP 800-88)."""
    if payload.confirmation_text.strip() != PURGE_CONFIRMATION_PHRASE:
        raise HTTPException(
            status_code=400,
            detail=f"Debes escribir exactamente '{PURGE_CONFIRMATION_PHRASE}' para confirmar la destrucción definitiva.",
        )

    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        cur_f = await conn.execute(
            "SELECT folder_id::text, filename, storage_key FROM vault_files WHERE id = %s::uuid AND tenant_id = %s::uuid",
            (file_id, actor.tenant_id),
        )
        row_f = await cur_f.fetchone()
        if row_f is None:
            raise HTTPException(status_code=404, detail="Archivo no encontrado.")

        await _check_folder_permission(
            conn,
            actor=actor,
            folder_id=row_f[0],
            perm_column="can_purge",
        )
        _, bucket_name, _, _, _, _ = await _get_or_init_config(
            conn, actor.tenant_id, settings
        )
        purge_vault_object(
            bucket_name=bucket_name,
            storage_key=row_f[2],
            settings=settings,
        )

        cur = await conn.execute(
            """
            UPDATE vault_files
            SET status = 'PURGED', dek_encrypted_b64 = NULL, purged_at = NOW()
            WHERE id = %s::uuid AND tenant_id = %s::uuid
            RETURNING id::text, folder_id::text, document_id::text, filename,
                      sha256_hex, size_bytes, status, deleted_at, purged_at, created_at
            """,
            (file_id, actor.tenant_id),
        )
        r = await cur.fetchone()
        await _log_vault_audit(
            conn,
            tenant_id=actor.tenant_id,
            actor_user_id=actor.user_id,
            action="FILE_CRYPTO_PURGED",
            target_ref=row_f[1],
            details={"file_id": file_id, "method": "CRYPTO_SHREDDING_AES256GCM"},
        )
        await create_deletion_certificate(
            conn,
            tenant_id=actor.tenant_id,
            scope="vault",
            actor_user_id=actor.user_id,
            actor_email=actor.email,
            deletion_method="Crypto-Shredding AES-256-GCM (Destrucción de DEK + Purga de todas las generaciones en GCS)",
            standard_reference="NIST SP 800-88 Rev. 1 (Purge) / LFPDPPP",
            challenge_word=payload.confirmation_text.strip(),
            files_summary=[
                {
                    "id": r[0],
                    "filename": r[3],
                    "doc_category": "vault_expediente",
                    "size_bytes": int(r[5]),
                    "sha256_hex": r[4],
                }
            ],
        )
        await conn.commit()

    return VaultFileItem(
        id=r[0],
        folder_id=r[1],
        document_id=r[2],
        filename=r[3],
        sha256_hex=r[4],
        size_bytes=int(r[5]),
        status=r[6],
        deleted_at=r[7],
        purged_at=r[8],
        created_at=r[9],
    )


@router.get("/users", response_model=list[VaultTenantUserItem])
async def list_tenant_users(
    actor: AuthenticatedActor = Depends(_require_vault_plan),
) -> list[VaultTenantUserItem]:
    """Lista los usuarios de la empresa para gestión de permisos."""
    _require_tenant_admin(actor)
    pool = get_db_pool()
    if pool is None:
        return []
    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT id::text, email, full_name, role, is_active
            FROM users
            WHERE tenant_id = %s::uuid
            ORDER BY created_at ASC
            """,
            (actor.tenant_id,),
        )
        rows = await cur.fetchall()
    return [
        VaultTenantUserItem(
            user_id=r[0],
            email=r[1],
            full_name=r[2],
            role=r[3],
            is_active=bool(r[4]),
        )
        for r in rows
    ]


@router.get("/acls", response_model=list[VaultAclItem])
async def list_vault_acls(
    actor: AuthenticatedActor = Depends(_require_vault_plan),
) -> list[VaultAclItem]:
    """Lista todas las reglas de acceso (RBAC/ACL) del módulo de expedientes."""
    _require_tenant_admin(actor)
    pool = get_db_pool()
    if pool is None:
        return []

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT
                a.id::text,
                a.user_id::text,
                u.email,
                u.full_name,
                a.folder_id::text,
                f.full_path,
                a.role_preset,
                a.can_read,
                a.can_write,
                a.can_sign,
                a.can_soft_delete,
                a.can_purge,
                g.email,
                a.created_at
            FROM vault_folder_acls a
            JOIN users u ON u.id = a.user_id
            LEFT JOIN vault_folders f ON f.id = a.folder_id
            LEFT JOIN users g ON g.id = a.granted_by
            WHERE a.tenant_id = %s::uuid
            ORDER BY a.created_at DESC
            """,
            (actor.tenant_id,),
        )
        rows = await cur.fetchall()

    return [
        VaultAclItem(
            id=r[0],
            user_id=r[1],
            user_email=r[2],
            user_name=r[3],
            folder_id=r[4],
            folder_path=r[5] or "/* (Raíz completa)",
            role_preset=r[6],
            can_read=bool(r[7]),
            can_write=bool(r[8]),
            can_sign=bool(r[9]),
            can_soft_delete=bool(r[10]),
            can_purge=bool(r[11]),
            granted_by_email=r[12],
            created_at=r[13],
        )
        for r in rows
    ]


@router.post("/acls", response_model=VaultAclItem)
async def create_vault_acl(
    payload: VaultAclCreateRequest,
    actor: AuthenticatedActor = Depends(_require_vault_plan),
) -> VaultAclItem:
    """Asigna un rol por caso de uso o permisos personalizados sobre una carpeta."""
    _require_tenant_admin(actor)
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    email = payload.user_email.strip().lower()
    if "@" not in email:
        raise HTTPException(status_code=400, detail="Correo de usuario inválido.")

    preset = payload.role_preset.upper()
    base_perms = ROLE_PRESETS.get(preset, ROLE_PRESETS["VIEWER_AUDITOR"])
    perms = {
        "can_read": payload.can_read if payload.can_read is not None else base_perms["can_read"],
        "can_write": payload.can_write if payload.can_write is not None else base_perms["can_write"],
        "can_sign": payload.can_sign if payload.can_sign is not None else base_perms["can_sign"],
        "can_soft_delete": payload.can_soft_delete if payload.can_soft_delete is not None else base_perms["can_soft_delete"],
        "can_purge": payload.can_purge if payload.can_purge is not None else base_perms["can_purge"],
    }

    async with pool.connection() as conn:
        cur_u = await conn.execute(
            "SELECT id::text FROM users WHERE email = %s AND tenant_id = %s::uuid",
            (email, actor.tenant_id),
        )
        u_row = await cur_u.fetchone()
        if u_row is None:
            cur_u_new = await conn.execute(
                """
                INSERT INTO users (tenant_id, email, full_name, role, auth_provider)
                VALUES (%s::uuid, %s, %s, 'MEMBER', 'MAGIC_LINK')
                RETURNING id::text
                """,
                (actor.tenant_id, email, (payload.user_full_name or email.split("@")[0]).strip()),
            )
            target_user_id = (await cur_u_new.fetchone())[0]
        else:
            target_user_id = u_row[0]

        granted_uid = actor.user_id if not actor.user_id.startswith("apikey:") else None
        cur_ins = await conn.execute(
            """
            INSERT INTO vault_folder_acls (
                tenant_id, user_id, folder_id, role_preset,
                can_read, can_write, can_sign, can_soft_delete, can_purge, granted_by
            )
            VALUES (%s::uuid, %s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s, %s::uuid)
            RETURNING id::text
            """,
            (
                actor.tenant_id,
                target_user_id,
                payload.folder_id,
                preset,
                perms["can_read"],
                perms["can_write"],
                perms["can_sign"],
                perms["can_soft_delete"],
                perms["can_purge"],
                granted_uid,
            ),
        )
        acl_id = (await cur_ins.fetchone())[0]
        await _log_vault_audit(
            conn,
            tenant_id=actor.tenant_id,
            actor_user_id=actor.user_id,
            action="PERMISSION_GRANTED",
            target_ref=email,
            details={"acl_id": acl_id, "folder_id": payload.folder_id, "role_preset": preset, **perms},
        )

        cur = await conn.execute(
            """
            SELECT
                a.id::text, a.user_id::text, u.email, u.full_name, a.folder_id::text,
                f.full_path, a.role_preset, a.can_read, a.can_write, a.can_sign,
                a.can_soft_delete, a.can_purge, g.email, a.created_at
            FROM vault_folder_acls a
            JOIN users u ON u.id = a.user_id
            LEFT JOIN vault_folders f ON f.id = a.folder_id
            LEFT JOIN users g ON g.id = a.granted_by
            WHERE a.id = %s::uuid
            """,
            (acl_id,),
        )
        r = await cur.fetchone()
        await conn.commit()

    return VaultAclItem(
        id=r[0],
        user_id=r[1],
        user_email=r[2],
        user_name=r[3],
        folder_id=r[4],
        folder_path=r[5] or "/* (Raíz completa)",
        role_preset=r[6],
        can_read=bool(r[7]),
        can_write=bool(r[8]),
        can_sign=bool(r[9]),
        can_soft_delete=bool(r[10]),
        can_purge=bool(r[11]),
        granted_by_email=r[12],
        created_at=r[13],
    )


@router.delete("/acls/{acl_id}")
async def revoke_vault_acl(
    acl_id: str,
    actor: AuthenticatedActor = Depends(_require_vault_plan),
) -> dict[str, str]:
    """Revoca una regla de acceso dejando registro en la bitácora."""
    _require_tenant_admin(actor)
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            DELETE FROM vault_folder_acls
            WHERE id = %s::uuid AND tenant_id = %s::uuid
            RETURNING id::text
            """,
            (acl_id, actor.tenant_id),
        )
        row = await cur.fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Regla de acceso no encontrada.")
        await _log_vault_audit(
            conn,
            tenant_id=actor.tenant_id,
            actor_user_id=actor.user_id,
            action="PERMISSION_REVOKED",
            target_ref=acl_id,
            details={"acl_id": acl_id},
        )
        await conn.commit()
    return {"status": "revoked"}


@router.get("/acls/export")
async def export_privileges_matrix(
    format: str = Query(default="csv"),
    actor: AuthenticatedActor = Depends(_require_vault_plan),
) -> Response:
    """Exporta la matriz completa de privilegios para Access Review (CSV o JSON)."""
    _require_tenant_admin(actor)
    items = await list_vault_acls(actor)

    if format.lower() == "json":
        payload = json.dumps([item.model_dump(mode="json") for item in items], indent=2, ensure_ascii=False)
        return Response(
            content=payload,
            media_type="application/json",
            headers={"Content-Disposition": 'attachment; filename="fidesign_matriz_accesos.json"'},
        )

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "Usuario",
        "Nombre",
        "Carpeta",
        "Rol Caso de Uso",
        "Ver",
        "Subir/Crear",
        "Firmar",
        "Papelera (Soft-Delete)",
        "Purga Definitiva",
        "Otorgado Por",
        "Fecha Asignacion",
    ])
    for item in items:
        writer.writerow([
            item.user_email,
            item.user_name or "",
            item.folder_path or "/*",
            item.role_preset,
            "SI" if item.can_read else "NO",
            "SI" if item.can_write else "NO",
            "SI" if item.can_sign else "NO",
            "SI" if item.can_soft_delete else "NO",
            "SI" if item.can_purge else "NO",
            item.granted_by_email or "",
            item.created_at.isoformat(),
        ])

    csv_bytes = ("\ufeff" + buf.getvalue()).encode("utf-8")
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="fidesign_matriz_accesos.csv"'},
    )


@router.get("/audit", response_model=list[VaultAuditItem])
async def list_vault_audit(
    actor: AuthenticatedActor = Depends(_require_vault_plan),
) -> list[VaultAuditItem]:
    """Consulta la bitácora inmutable de accesos y purgas del módulo de expedientes."""
    _require_tenant_admin(actor)
    pool = get_db_pool()
    if pool is None:
        return []

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT a.id::text, u.email, a.action, a.target_ref, a.details_json, a.occurred_at
            FROM vault_access_audit a
            LEFT JOIN users u ON u.id = a.actor_user_id
            WHERE a.tenant_id = %s::uuid
            ORDER BY a.occurred_at DESC
            LIMIT 100
            """,
            (actor.tenant_id,),
        )
        rows = await cur.fetchall()

    return [
        VaultAuditItem(
            id=r[0],
            actor_email=r[1],
            action=r[2],
            target_ref=r[3],
            details_json=r[4] if isinstance(r[4], dict) else json.loads(r[4] or "{}"),
            occurred_at=r[5],
        )
        for r in rows
    ]


@router.get("/search", response_model=VaultSearchResponse)
async def search_vault(
    q: str = Query(default="", min_length=1, max_length=120),
    include_deleted: bool = Query(default=False),
    actor: AuthenticatedActor = Depends(_require_vault_plan),
) -> VaultSearchResponse:
    """Busca carpetas y archivos disponibles según los permisos del usuario."""
    pool = get_db_pool()
    if pool is None:
        return VaultSearchResponse(folders=[], files=[])

    pattern = f"%{q.strip()}%"
    statuses = ("ACTIVE", "DELETED") if include_deleted else ("ACTIVE",)
    is_admin = actor.role in ("OWNER", "SUPERADMIN")

    async with pool.connection() as conn:
        if is_admin:
            cur_f = await conn.execute(
                """
                SELECT id::text, parent_id::text, name, full_path, created_at
                FROM vault_folders
                WHERE tenant_id = %s::uuid
                  AND (name ILIKE %s OR full_path ILIKE %s)
                ORDER BY full_path ASC
                LIMIT 30
                """,
                (actor.tenant_id, pattern, pattern),
            )
            cur_files = await conn.execute(
                """
                SELECT vf.id::text, vf.folder_id::text, vf.document_id::text, vf.filename,
                       vf.sha256_hex, vf.size_bytes, vf.status, vf.deleted_at,
                       vf.purged_at, vf.created_at, fld.full_path
                FROM vault_files vf
                JOIN vault_folders fld ON fld.id = vf.folder_id
                WHERE vf.tenant_id = %s::uuid
                  AND vf.status = ANY(%s)
                  AND (vf.filename ILIKE %s OR vf.sha256_hex ILIKE %s)
                ORDER BY vf.created_at DESC
                LIMIT 40
                """,
                (actor.tenant_id, list(statuses), pattern, pattern),
            )
        else:
            cur_f = await conn.execute(
                """
                SELECT DISTINCT f.id::text, f.parent_id::text, f.name, f.full_path, f.created_at
                FROM vault_folders f
                JOIN vault_folder_acls a ON a.tenant_id = f.tenant_id
                WHERE f.tenant_id = %s::uuid
                  AND a.user_id = %s::uuid
                  AND (a.can_read = TRUE OR a.can_write = TRUE)
                  AND (a.folder_id IS NULL OR a.folder_id = f.id)
                  AND (f.name ILIKE %s OR f.full_path ILIKE %s)
                ORDER BY f.full_path ASC
                LIMIT 30
                """,
                (actor.tenant_id, actor.user_id, pattern, pattern),
            )
            cur_files = await conn.execute(
                """
                SELECT DISTINCT vf.id::text, vf.folder_id::text, vf.document_id::text, vf.filename,
                       vf.sha256_hex, vf.size_bytes, vf.status, vf.deleted_at,
                       vf.purged_at, vf.created_at, fld.full_path
                FROM vault_files vf
                JOIN vault_folders fld ON fld.id = vf.folder_id
                JOIN vault_folder_acls a ON a.tenant_id = vf.tenant_id
                WHERE vf.tenant_id = %s::uuid
                  AND a.user_id = %s::uuid
                  AND a.can_read = TRUE
                  AND (a.folder_id IS NULL OR a.folder_id = vf.folder_id)
                  AND vf.status = ANY(%s)
                  AND (vf.filename ILIKE %s OR vf.sha256_hex ILIKE %s)
                ORDER BY vf.created_at DESC
                LIMIT 40
                """,
                (actor.tenant_id, actor.user_id, list(statuses), pattern, pattern),
            )

        folder_rows = await cur_f.fetchall()
        file_rows = await cur_files.fetchall()

    return VaultSearchResponse(
        folders=[
            VaultFolderItem(
                id=r[0],
                parent_id=r[1],
                name=r[2],
                full_path=r[3],
                created_at=r[4],
            )
            for r in folder_rows
        ],
        files=[
            VaultSearchFileItem(
                id=r[0],
                folder_id=r[1],
                document_id=r[2],
                filename=r[3],
                sha256_hex=r[4],
                size_bytes=int(r[5]),
                status=r[6],
                deleted_at=r[7],
                purged_at=r[8],
                created_at=r[9],
                folder_path=r[10],
            )
            for r in file_rows
        ],
    )


@router.post("/trash/empty")
async def empty_vault_trash(
    payload: VaultPurgeRequest,
    actor: AuthenticatedActor = Depends(_require_vault_plan),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Vacía la papelera de Bóveda validando la palabra variable, aplicando Crypto-Shredding y generando Acta de Borrado."""
    if not (actor.is_superadmin or actor.role in ("OWNER", "ADMIN", "SUPERADMIN")):
        raise HTTPException(
            status_code=403,
            detail="Solo el administrador de la empresa puede vaciar la papelera de la Bóveda.",
        )

    word = payload.confirmation_text.strip().upper()
    if not word:
        raise HTTPException(status_code=400, detail="Debes escribir la palabra variable de confirmación.")

    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    uid = actor.user_id if not actor.user_id.startswith("apikey:") else actor.tenant_id

    async with pool.connection() as conn:
        cur_ch = await conn.execute(
            """
            SELECT id::text
            FROM trash_challenges
            WHERE tenant_id = %s::uuid
              AND user_id = %s::uuid
              AND scope = 'vault'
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

        cur_files = await conn.execute(
            """
            SELECT id::text, filename, storage_key, sha256_hex, size_bytes, doc_category
            FROM vault_files
            WHERE tenant_id = %s::uuid
              AND status = 'DELETED'
              AND purged_at IS NULL
            """,
            (actor.tenant_id,),
        )
        trashed = await cur_files.fetchall()
        if not trashed:
            raise HTTPException(status_code=400, detail="La papelera de la Bóveda está vacía.")

        _, bucket_name, _, _, _, _ = await _get_or_init_config(
            conn, actor.tenant_id, settings
        )

        files_summary: list[dict] = []
        for f_id, fname, s_key, sha_hex, sz, doc_cat in trashed:
            purge_vault_object(
                bucket_name=bucket_name,
                storage_key=s_key,
                settings=settings,
            )
            await conn.execute(
                """
                UPDATE vault_files
                SET status = 'PURGED', dek_encrypted_b64 = NULL, purged_at = NOW()
                WHERE id = %s::uuid AND tenant_id = %s::uuid
                """,
                (f_id, actor.tenant_id),
            )
            files_summary.append(
                {
                    "id": f_id,
                    "filename": fname,
                    "doc_category": doc_cat or "operativo_general",
                    "size_bytes": int(sz or 0),
                    "sha256_hex": sha_hex or "N/A",
                }
            )

        await conn.execute(
            "UPDATE trash_challenges SET used_at = NOW() WHERE id = %s::uuid",
            (ch_row[0],),
        )
        await _log_vault_audit(
            conn,
            tenant_id=actor.tenant_id,
            actor_user_id=actor.user_id,
            action="VAULT_TRASH_EMPTIED",
            target_ref=f"{len(files_summary)} archivo(s)",
            details={"method": "CRYPTO_SHREDDING_AES256GCM", "challenge_word": word},
        )
        cert = await create_deletion_certificate(
            conn,
            tenant_id=actor.tenant_id,
            scope="vault",
            actor_user_id=actor.user_id,
            actor_email=actor.email,
            deletion_method="Crypto-Shredding AES-256-GCM (Destrucción de DEK + Purga de todas las generaciones en GCS)",
            standard_reference="NIST SP 800-88 Rev. 1 (Purge) / LFPDPPP",
            challenge_word=word,
            files_summary=files_summary,
        )
        await conn.commit()

    return {"purged_count": len(files_summary), "certificate": cert}
