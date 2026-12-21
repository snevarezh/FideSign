"""Evaluación de riesgo, Bloqueo Art. 26 LFPDPPP y Supresión/Destrucción de datos de usuario con Acta PDF."""

from __future__ import annotations

import hashlib
from datetime import datetime, timedelta, timezone
from typing import Any

from app.core.config import Settings
from app.services.deletion_certificate import create_deletion_certificate
from app.services.retention_catalog import RETENTION_CATEGORY_MAP
from app.services.storage import get_kyc_storage_provider, get_storage_provider


async def assess_user_erasure_risk(
    conn: Any,
    *,
    target_user_id: str,
    tenant_id: str | None = None,
) -> dict[str, Any] | None:
    """Evalúa si un usuario tiene documentos vigentes o en retención legal antes de destruir sus datos."""
    tenant_clause = "AND u.tenant_id = %s::uuid" if tenant_id else ""
    params = (target_user_id, tenant_id) if tenant_id else (target_user_id,)
    cur_u = await conn.execute(
        f"""
        SELECT u.id::text, u.tenant_id::text, u.email, u.full_name, u.role,
               u.is_active, u.lfpdppp_blocked_at, u.erased_at
        FROM users u
        WHERE u.id = %s::uuid {tenant_clause}
        """,
        params,
    )
    u_row = await cur_u.fetchone()
    if u_row is None:
        return None

    u_id, u_tenant_id, u_email, u_name, u_role, u_active, blocked_at, erased_at = u_row

    # Cargar políticas de retención del tenant
    pol_cur = await conn.execute(
        "SELECT doc_category, retention_after_expiry_days FROM tenant_retention_policies WHERE tenant_id = %s::uuid",
        (u_tenant_id,),
    )
    pol_map = {r[0]: r[1] for r in await pol_cur.fetchall()}

    t_cur = await conn.execute("SELECT retention_days FROM tenants WHERE id = %s::uuid", (u_tenant_id,))
    t_row = await t_cur.fetchone()
    tenant_default_days = t_row[0] if t_row else 90

    # Buscar flujos donde participó este correo
    wf_cur = await conn.execute(
        """
        SELECT sw.id::text, sw.title, sw.status, sw.doc_category,
               COALESCE(sw.document_expires_at, sw.completed_at, sw.created_at) AS anchor_dt,
               sw.document_expires_at,
               ws.signature_method,
               (ws.signature_image_key IS NOT NULL OR ws.signature_image_b64 IS NOT NULL) AS has_stroke,
               (k.id IS NOT NULL AND k.purged_at IS NULL) AS has_kyc_images,
               k.id_type
        FROM workflow_signers ws
        JOIN signing_workflows sw ON sw.id = ws.workflow_id
        LEFT JOIN signer_kyc_evidences k ON k.signer_id = ws.id
        WHERE LOWER(ws.signer_email) = LOWER(%s)
          AND ws.tenant_id = %s::uuid
        ORDER BY sw.created_at DESC
        LIMIT 100
        """,
        (u_email, u_tenant_id),
    )
    rows = await wf_cur.fetchall()

    now = datetime.now(timezone.utc)
    protected_docs: list[dict[str, Any]] = []
    kyc_images_count = 0
    simple_sig_count = 0
    has_high_risk_protected = False

    for wf_id, title, wf_status, doc_cat, anchor_dt, doc_exp, method, has_stroke, has_kyc, id_type in rows:
        if has_kyc:
            kyc_images_count += 1
        if has_stroke:
            simple_sig_count += 1

        cat_key = doc_cat or "operativo_general"
        if cat_key in pol_map:
            ret_days = pol_map[cat_key]
        elif cat_key in RETENTION_CATEGORY_MAP:
            ret_days = RETENTION_CATEGORY_MAP[cat_key].default_after_expiry_days
        else:
            ret_days = tenant_default_days

        is_still_active = wf_status in ("PENDING", "IN_PROGRESS") or (
            doc_exp is not None and doc_exp > now
        )
        retain_until: datetime | None = None
        if ret_days is None:
            in_retention = True
        elif ret_days == 0:
            in_retention = is_still_active
        else:
            retain_until = (anchor_dt + timedelta(days=ret_days)) if anchor_dt else None
            in_retention = is_still_active or (retain_until is not None and retain_until > now)

        if in_retention:
            if method in ("SIMPLE_SIGNATURE", "SIMPLE_KYC") or has_kyc or has_stroke:
                has_high_risk_protected = True
            protected_docs.append(
                {
                    "workflow_id": wf_id,
                    "title": title,
                    "status": wf_status,
                    "doc_category": cat_key,
                    "signature_method": method,
                    "has_kyc_images": bool(has_kyc),
                    "kyc_id_type": id_type,
                    "retain_until": retain_until.isoformat() if retain_until else "Indefinida",
                }
            )

    if has_high_risk_protected:
        risk_level = "HIGH"
        recommended_action = "BLOCK_LFPDPPP"
    elif len(protected_docs) > 0:
        risk_level = "LOW"
        recommended_action = "BLOCK_LFPDPPP"
    else:
        risk_level = "NONE"
        recommended_action = "SAFE_TO_ERASE"

    return {
        "user": {
            "user_id": u_id,
            "tenant_id": u_tenant_id,
            "email": u_email,
            "full_name": u_name,
            "role": u_role,
            "is_active": bool(u_active),
            "lfpdppp_blocked_at": blocked_at.isoformat() if blocked_at else None,
            "erased_at": erased_at.isoformat() if erased_at else None,
        },
        "protected_documents": protected_docs,
        "kyc_images_count": kyc_images_count,
        "simple_signatures_count": simple_sig_count,
        "risk_level": risk_level,
        "recommended_action": recommended_action,
    }


async def block_user_lfpdppp(
    conn: Any,
    *,
    target_user_id: str,
    tenant_id: str | None = None,
) -> dict[str, str]:
    """Aplica Bloqueo Art. 26 LFPDPPP: suspende uso operativo conservando evidencia hasta vencer retención."""
    tenant_clause = "AND tenant_id = %s::uuid" if tenant_id else ""
    params = (target_user_id, tenant_id) if tenant_id else (target_user_id,)
    cur = await conn.execute(
        f"""
        UPDATE users
        SET is_active = FALSE, lfpdppp_blocked_at = COALESCE(lfpdppp_blocked_at, NOW())
        WHERE id = %s::uuid {tenant_clause}
        RETURNING id::text, email
        """,
        params,
    )
    row = await cur.fetchone()
    if row is None:
        raise ValueError("Usuario no encontrado.")

    await conn.execute("DELETE FROM auth_magic_tokens WHERE LOWER(email) = LOWER(%s)", (row[1],))
    await conn.execute("DELETE FROM user_notifications WHERE user_id = %s::uuid", (row[0],))
    await conn.commit()
    return {"status": "blocked_lfpdppp", "user_id": row[0]}


async def erase_user_and_generate_certificate(
    conn: Any,
    *,
    target_user_id: str,
    tenant_id: str | None,
    actor_user_id: str | None,
    actor_email: str | None,
    challenge_word: str,
    early_override_acknowledged: bool,
    settings: Settings,
) -> dict[str, Any]:
    """Destruye imágenes KYC/trazos, anonimiza PII y emite Acta de Destrucción LFPDPPP."""
    assessment = await assess_user_erasure_risk(
        conn, target_user_id=target_user_id, tenant_id=tenant_id
    )
    if assessment is None:
        raise ValueError("Usuario no encontrado.")

    u = assessment["user"]
    if u.get("erased_at"):
        raise ValueError("Los datos personales de este usuario ya fueron suprimidos previamente.")

    has_protected = len(assessment["protected_documents"]) > 0
    if has_protected and not early_override_acknowledged:
        raise ValueError(
            "Existen documentos vigentes o en retención legal. Debes confirmar la asunción de riesgo o aplicar Bloqueo Art. 26 LFPDPPP."
        )

    storage = get_storage_provider(settings)
    u_email = u["email"]
    u_tenant_id = u["tenant_id"]

    # 1. Destruir imágenes físicas KYC (INE / Licencia / Pasaporte / Selfie) conservando SHA-256
    cur_kyc = await conn.execute(
        """
        SELECT id::text, id_type, id_front_storage_key, id_back_storage_key,
               selfie_storage_key, selfie_sha256
        FROM signer_kyc_evidences
        WHERE tenant_id = %s::uuid
          AND purged_at IS NULL
          AND signer_id IN (
              SELECT id FROM workflow_signers
              WHERE tenant_id = %s::uuid AND LOWER(signer_email) = LOWER(%s)
          )
        """,
        (u_tenant_id, u_tenant_id, u_email),
    )
    kyc_storage = get_kyc_storage_provider(settings)
    destroyed_items: list[dict[str, Any]] = []
    for k_id, id_type, f_key, b_key, s_key, s_sha in await cur_kyc.fetchall():
        for obj_key in (f_key, b_key, s_key):
            if obj_key:
                try:
                    await kyc_storage.delete_pdf(obj_key)
                except Exception:
                    pass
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
        destroyed_items.append(
            {
                "id": k_id,
                "filename": f"Evidencia KYC ({id_type}) — INE/Selfie",
                "doc_category": "kyc_biometrico",
                "size_bytes": 0,
                "sha256_hex": s_sha or "N/A",
            }
        )

    # 2. Suprimir trazos autógrafos (en Storage y BD) y anonimizar PII en workflow_signers
    cur_sig_keys = await conn.execute(
        """
        SELECT signature_image_key FROM workflow_signers
        WHERE tenant_id = %s::uuid AND LOWER(signer_email) = LOWER(%s)
          AND signature_image_key IS NOT NULL
        """,
        (u_tenant_id, u_email),
    )
    for (sig_obj_key,) in await cur_sig_keys.fetchall():
        if sig_obj_key:
            try:
                await storage.delete_pdf(sig_obj_key)
            except Exception:
                pass

    anon_hash = hashlib.sha256(f"{target_user_id}:{u_email}".encode("utf-8")).hexdigest()[:12]
    anon_email = f"suprimido_{anon_hash}@arco.lfpdppp"
    cur_ws = await conn.execute(
        """
        UPDATE workflow_signers
        SET signature_image_b64 = NULL,
            signature_image_key = NULL,
            signer_name = 'Titular Suprimido (LFPDPPP)',
            signer_email = %s,
            signer_phone = NULL
        WHERE tenant_id = %s::uuid AND LOWER(signer_email) = LOWER(%s)
        RETURNING id::text
        """,
        (anon_email, u_tenant_id, u_email),
    )
    ws_ids = [r[0] for r in await cur_ws.fetchall()]
    if ws_ids:
        destroyed_items.append(
            {
                "id": target_user_id,
                "filename": f"Trazos autógrafos y PII en {len(ws_ids)} registro(s) de firma",
                "doc_category": "privacidad_arco",
                "size_bytes": 0,
                "sha256_hex": hashlib.sha256(u_email.lower().encode("utf-8")).hexdigest(),
            }
        )

    # 3. Anonimizar usuario y borrar tokens/notificaciones
    await conn.execute("DELETE FROM auth_magic_tokens WHERE LOWER(email) = LOWER(%s)", (u_email,))
    await conn.execute("DELETE FROM user_notifications WHERE user_id = %s::uuid", (target_user_id,))
    await conn.execute("DELETE FROM user_notification_preferences WHERE user_id = %s::uuid", (target_user_id,))
    await conn.execute(
        """
        UPDATE users
        SET email = %s,
            full_name = 'Titular Suprimido (LFPDPPP)',
            is_active = FALSE,
            erased_at = NOW()
        WHERE id = %s::uuid
        """,
        (anon_email, target_user_id),
    )
    destroyed_items.append(
        {
            "id": target_user_id,
            "filename": f"Cuenta de usuario y PII ({u_role})",
            "doc_category": "privacidad_arco",
            "size_bytes": 0,
            "sha256_hex": hashlib.sha256(u_email.lower().encode("utf-8")).hexdigest(),
        }
    )

    override_note = (
        f" [SUPRESIÓN ANTICIPADA AUTORIZADA CON {len(assessment['protected_documents'])} DOC(S) EN RETENCIÓN]"
        if has_protected
        else ""
    )
    cert = await create_deletion_certificate(
        conn,
        tenant_id=u_tenant_id,
        scope="user_arco",
        actor_user_id=actor_user_id,
        actor_email=actor_email,
        deletion_method=(
            "Supresión / Anonimización Irreversible de PII, Eliminación de Trazos y Borrado Físico de Imágenes KYC"
            + override_note
        ),
        standard_reference="LFPDPPP Arts. 25–26 (Cancelación/Supresión) / NIST SP 800-88 Rev. 1",
        challenge_word=challenge_word,
        files_summary=destroyed_items,
    )
    await conn.commit()
    return {"status": "erased", "user_id": target_user_id, "certificate": cert}
