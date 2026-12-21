"""Automatic retention purge service (post-expiration policies & LFPDPPP compliance)."""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

from app.core.config import Settings, get_settings
from app.db.database import get_db_pool
from app.services.deletion_certificate import create_deletion_certificate
from app.services.notifications import create_in_app_notification
from app.services.retention_catalog import RETENTION_CATEGORY_MAP
from app.services.storage import get_kyc_storage_provider, get_storage_provider
from app.services.vault_storage import purge_vault_object

logger = logging.getLogger("fidesign.retention")


def _resolve_policy(
    doc_category: str,
    tenant_policies: dict[str, tuple[int | None, str]],
    tenant_fallback_days: int | None,
) -> tuple[int | None, str]:
    """Retorna (dias_post_vencimiento, accion) para una categoría documental."""
    if doc_category in tenant_policies:
        return tenant_policies[doc_category]
    cat = RETENTION_CATEGORY_MAP.get(doc_category)
    if cat is not None:
        return cat.default_after_expiry_days, cat.recommended_action
    return tenant_fallback_days, "MOVE_TO_TRASH"


async def run_retention_purge(
    tenant_id: str | None = None,
    settings: Settings | None = None,
) -> dict[str, int]:
    """Evalúa políticas post-vencimiento: mueve a papelera o purga binarios, preservando hashes."""
    pool = get_db_pool()
    if pool is None:
        return {"documents_purged": 0, "documents_trashed": 0, "workflows_purged": 0, "vault_trashed": 0, "vault_purged": 0}

    cfg = settings or get_settings()
    storage = get_storage_provider(cfg)
    docs_purged = 0
    docs_trashed = 0
    wfs_purged = 0
    vault_trashed = 0
    vault_purged = 0
    now = datetime.now(timezone.utc)

    tenant_filter = "AND d.tenant_id = %s::uuid" if tenant_id else ""
    wf_filter = "AND sw.tenant_id = %s::uuid" if tenant_id else ""
    vf_filter = "AND vf.tenant_id = %s::uuid" if tenant_id else ""
    params = (tenant_id,) if tenant_id else ()

    async with pool.connection() as conn:
        # Cargar políticas personalizadas por tenant
        pol_cur = await conn.execute(
            "SELECT tenant_id::text, doc_category, retention_after_expiry_days, auto_action FROM tenant_retention_policies"
            + (" WHERE tenant_id = %s::uuid" if tenant_id else ""),
            params,
        )
        policies_by_tenant: dict[str, dict[str, tuple[int | None, str]]] = {}
        for tid, cat, days, action in await pol_cur.fetchall():
            policies_by_tenant.setdefault(tid, {})[cat] = (days, action or "MOVE_TO_TRASH")

        purged_by_tenant: dict[str, list[dict]] = {}
        manual_alerts_by_tenant: dict[str, int] = {}

        # 1. Evaluar documentos individuales
        cur_docs = await conn.execute(
            f"""
            SELECT d.id::text, d.tenant_id::text, d.title, d.storage_path, d.doc_category,
                   COALESCE(d.document_expires_at, d.signed_at, d.created_at),
                   t.storage_custody_mode, t.retention_days, d.signed_sha256, d.original_sha256,
                   d.deleted_at, t.deletion_mode
            FROM documents d
            JOIN tenants t ON t.id = d.tenant_id
            WHERE d.storage_path IS NOT NULL
              AND d.purged_at IS NULL
              {tenant_filter}
            LIMIT 300
            """,
            params,
        )
        for doc_id, tid, title, s_key, doc_cat, anchor_dt, custody_mode, t_ret_days, s_sha, o_sha, deleted_at, del_mode in await cur_docs.fetchall():
            is_client_own = custody_mode == "CLIENT_OWN_REPO"
            days, action = _resolve_policy(doc_cat or "operativo_general", policies_by_tenant.get(tid, {}), t_ret_days)

            should_expire = is_client_own or (days == 0) or (
                days is not None and days > 0 and anchor_dt is not None and anchor_dt + timedelta(days=days) <= now
            )
            if not should_expire:
                continue

            if not is_client_own and (del_mode or "AUTO") == "MANUAL_ALERTS":
                if deleted_at is None:
                    manual_alerts_by_tenant[tid] = manual_alerts_by_tenant.get(tid, 0) + 1
                continue

            if not is_client_own and action == "MOVE_TO_TRASH" and deleted_at is None:
                await conn.execute(
                    "UPDATE documents SET deleted_at = NOW() WHERE id = %s::uuid",
                    (doc_id,),
                )
                docs_trashed += 1
            elif is_client_own or action == "AUTO_PURGE":
                try:
                    await storage.delete_pdf(s_key)
                except Exception as exc:
                    logger.warning("No se pudo borrar PDF %s: %s", s_key, exc)
                await conn.execute(
                    "UPDATE documents SET storage_path = NULL, purged_at = NOW() WHERE id = %s::uuid",
                    (doc_id,),
                )
                purged_by_tenant.setdefault(tid, []).append({
                    "id": doc_id,
                    "filename": title,
                    "doc_category": doc_cat or "operativo_general",
                    "size_bytes": 0,
                    "sha256_hex": s_sha or o_sha or "N/A",
                })
                docs_purged += 1

        # 2. Evaluar archivos en Vault (si existen)
        cur_vf = await conn.execute(
            f"""
            SELECT vf.id::text, vf.tenant_id::text, vf.filename, vf.storage_key, vf.doc_category,
                   COALESCE(vf.document_expires_at, vf.created_at),
                   t.storage_custody_mode, t.retention_days, vf.sha256_hex, vf.size_bytes, vf.status,
                   vc.bucket_name, t.deletion_mode
            FROM vault_files vf
            JOIN tenants t ON t.id = vf.tenant_id
            LEFT JOIN vault_configs vc ON vc.tenant_id = vf.tenant_id
            WHERE vf.status != 'PURGED'
              AND vf.purged_at IS NULL
              {vf_filter}
            LIMIT 300
            """,
            params,
        )
        for vf_id, tid, fname, s_key, doc_cat, anchor_dt, custody_mode, t_ret_days, sha_hex, sz, st, b_name, del_mode in await cur_vf.fetchall():
            is_client_own = custody_mode == "CLIENT_OWN_REPO"
            days, action = _resolve_policy(doc_cat or "operativo_general", policies_by_tenant.get(tid, {}), t_ret_days)

            should_expire = is_client_own or (days == 0) or (
                days is not None and days > 0 and anchor_dt is not None and anchor_dt + timedelta(days=days) <= now
            )
            if not should_expire:
                continue

            if not is_client_own and (del_mode or "AUTO") == "MANUAL_ALERTS":
                if st == "ACTIVE":
                    manual_alerts_by_tenant[tid] = manual_alerts_by_tenant.get(tid, 0) + 1
                continue

            if not is_client_own and action == "MOVE_TO_TRASH" and st == "ACTIVE":
                await conn.execute(
                    "UPDATE vault_files SET status = 'DELETED', deleted_at = NOW() WHERE id = %s::uuid",
                    (vf_id,),
                )
                vault_trashed += 1
            elif is_client_own or action == "AUTO_PURGE":
                try:
                    purge_vault_object(bucket_name=b_name, storage_key=s_key, settings=cfg)
                except Exception as exc:
                    logger.warning("No se pudo purgar Vault %s: %s", s_key, exc)
                await conn.execute(
                    "UPDATE vault_files SET status = 'PURGED', dek_encrypted_b64 = NULL, purged_at = NOW() WHERE id = %s::uuid",
                    (vf_id,),
                )
                purged_by_tenant.setdefault(tid, []).append({
                    "id": vf_id,
                    "filename": fname,
                    "doc_category": doc_cat or "operativo_general",
                    "size_bytes": int(sz or 0),
                    "sha256_hex": sha_hex or "N/A",
                })
                vault_purged += 1

        # 3. Purgar PDFs temporales de flujos finalizados expirados
        cur_wfs = await conn.execute(
            f"""
            SELECT sw.id::text, sw.current_storage_key
            FROM signing_workflows sw
            JOIN tenants t ON t.id = sw.tenant_id
            WHERE sw.current_storage_key IS NOT NULL
              AND sw.purged_at IS NULL
              AND sw.status IN ('COMPLETED', 'DECLINED', 'CANCELLED', 'EXPIRED')
              {wf_filter}
              AND (
                  t.storage_custody_mode = 'CLIENT_OWN_REPO'
                  OR t.retention_days = 0
                  OR (
                      t.retention_days IS NOT NULL
                      AND t.retention_days > 0
                      AND COALESCE(sw.document_expires_at, sw.completed_at, sw.created_at) < NOW() - make_interval(days => t.retention_days)
                  )
              )
            LIMIT 200
            """,
            params,
        )
        for wf_id, s_key in await cur_wfs.fetchall():
            try:
                await storage.delete_pdf(s_key)
            except Exception as exc:
                logger.warning("No se pudo borrar PDF de flujo %s: %s", s_key, exc)
            await conn.execute(
                "UPDATE signing_workflows SET purged_at = NOW() WHERE id = %s::uuid",
                (wf_id,),
            )
            wfs_purged += 1

        # 4. Purgar imágenes KYC (INE/Licencia/Selfie) expiradas según kyc_retention_days (conservando SHA-256)
        kyc_filter = "AND k.tenant_id = %s::uuid" if tenant_id else ""
        cur_kyc = await conn.execute(
            f"""
            SELECT k.id::text, k.tenant_id::text, k.id_front_storage_key, k.id_back_storage_key,
                   k.selfie_storage_key, k.id_type, k.selfie_sha256
            FROM signer_kyc_evidences k
            JOIN tenants t ON t.id = k.tenant_id
            WHERE k.purged_at IS NULL
              {kyc_filter}
              AND (
                  t.storage_custody_mode = 'CLIENT_OWN_REPO'
                  OR t.kyc_retention_days = 0
                  OR (
                      t.kyc_retention_days > 0
                      AND k.created_at < NOW() - make_interval(days => t.kyc_retention_days)
                  )
              )
            LIMIT 200
            """,
            params,
        )
        kyc_storage = get_kyc_storage_provider(settings)
        for k_id, tid, f_key, b_key, s_key, id_tp, s_sha in await cur_kyc.fetchall():
            for obj_key in (f_key, b_key, s_key):
                if obj_key:
                    try:
                        await kyc_storage.delete_pdf(obj_key)
                    except Exception as exc:
                        logger.warning("No se pudo borrar evidencia KYC %s: %s", obj_key, exc)
            await conn.execute(
                """
                UPDATE signer_kyc_evidences
                SET id_front_storage_key = NULL,
                    id_back_storage_key = NULL,
                    selfie_storage_key = NULL,
                    purged_at = NOW()
                WHERE id = %s::uuid
                """,
                (k_id,),
            )
            purged_by_tenant.setdefault(tid, []).append({
                "id": k_id,
                "filename": f"kyc_{id_tp}_{k_id[:8]}",
                "doc_category": "kyc_biometrico",
                "size_bytes": 0,
                "sha256_hex": s_sha or "N/A",
            })

        # Emitir notificaciones para tenants en modo MANUAL_ALERTS
        for tid, expired_cnt in manual_alerts_by_tenant.items():
            if expired_cnt > 0:
                cur_adm = await conn.execute(
                    "SELECT id::text FROM users WHERE tenant_id = %s::uuid AND role IN ('OWNER', 'ADMIN', 'SUPERADMIN') AND is_active = TRUE LIMIT 3",
                    (tid,),
                )
                for (adm_id,) in await cur_adm.fetchall():
                    await create_in_app_notification(
                        conn,
                        user_id=adm_id,
                        tenant_id=tid,
                        event_type="RETENTION_EXPIRING_ALERT",
                        title="Documentos fuera de vigencia (Revisión manual)",
                        body=f"Tienes {expired_cnt} documento(s) que ya cumplieron su plazo de retención y esperan tu decisión manual en Mi Panel.",
                        link_url="/dashboard",
                    )

        # Emitir Actas de Borrado para cada tenant con purga automática
        for tid, items in purged_by_tenant.items():
            if items:
                await create_deletion_certificate(
                    conn,
                    tenant_id=tid,
                    scope="auto_purge",
                    actor_user_id=None,
                    actor_email="sistema-retencion-automatica@fidesign.mx",
                    deletion_method="Purga Automática Post-Vencimiento (Crypto-Shredding AES-256-GCM / Eliminación Física GCS)",
                    standard_reference="LFPDPPP / NIST SP 800-88 Rev. 1 (Purge)",
                    challenge_word=None,
                    files_summary=items,
                )

        await conn.commit()

    return {
        "documents_purged": docs_purged,
        "documents_trashed": docs_trashed,
        "workflows_purged": wfs_purged,
        "vault_trashed": vault_trashed,
        "vault_purged": vault_purged,
    }


async def get_expiring_documents_for_tenant(conn, *, tenant_id: str) -> list[dict]:
    """Lista documentos que ya vencieron su política de retención o vencerán en <= 30 días."""
    pol_cur = await conn.execute(
        "SELECT doc_category, retention_after_expiry_days, auto_action FROM tenant_retention_policies WHERE tenant_id = %s::uuid",
        (tenant_id,),
    )
    pol_map = {r[0]: (r[1], r[2] or "MOVE_TO_TRASH") for r in await pol_cur.fetchall()}

    t_cur = await conn.execute("SELECT retention_days FROM tenants WHERE id = %s::uuid", (tenant_id,))
    t_row = await t_cur.fetchone()
    t_fallback = t_row[0] if t_row else 90

    cur_docs = await conn.execute(
        """
        SELECT id::text, verification_uuid::text, title, doc_category,
               COALESCE(document_expires_at, signed_at, created_at) AS anchor_dt
        FROM documents
        WHERE tenant_id = %s::uuid
          AND storage_path IS NOT NULL
          AND purged_at IS NULL
          AND deleted_at IS NULL
        ORDER BY created_at DESC
        LIMIT 200
        """,
        (tenant_id,),
    )
    now = datetime.now(timezone.utc)
    alerts: list[dict] = []
    for doc_id, ver_uuid, title, doc_cat, anchor_dt in await cur_docs.fetchall():
        days, _act = _resolve_policy(doc_cat or "operativo_general", pol_map, t_fallback)
        if days is None or anchor_dt is None:
            continue
        due_at = anchor_dt + timedelta(days=days)
        days_left = (due_at - now).days
        if days_left <= 30:
            alerts.append(
                {
                    "document_id": doc_id,
                    "verification_uuid": ver_uuid,
                    "title": title,
                    "doc_category": doc_cat or "operativo_general",
                    "due_at": due_at.isoformat(),
                    "days_left": days_left,
                    "status": "EXPIRED" if days_left <= 0 else "EXPIRING_SOON",
                }
            )
    return alerts
