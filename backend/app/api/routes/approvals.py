"""Internal Approvals & Headless CA Signing API (/v1/approvals, /v1/approve/{token})."""

from __future__ import annotations

import base64
import json
import secrets
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import httpx
from cryptography import x509
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding
from fastapi import APIRouter, Depends, HTTPException, status

from app.core.config import Settings, get_settings
from app.db.database import get_db_pool
from app.schemas.approvals import (
    ApprovalCreatePayload,
    ApprovalDecisionRequest,
    ApprovalEfirmaSubmitRequest,
    ApprovalItem,
    ApprovalPublicContextResponse,
    ApprovalStepItem,
)
from app.services.auth import AuthenticatedActor, get_current_user, hash_secret
from app.services.email import get_email_provider
from app.services.internal_ca import (
    canonicalize_payload,
    sign_payload_with_internal_cert,
    verify_internal_signature,
)
from app.services.plans import (
    consume_approval_credit_or_quota,
    consume_signature_credit_or_quota,
)
from app.services.sat_validator import validate_sat_certificate

router = APIRouter(tags=["approvals"])


async def _load_approval_item(conn, approval_id: str, tenant_id: str) -> ApprovalItem:
    cur = await conn.execute(
        """
        SELECT id::text, title, category, external_ref, payload_json, payload_sha256,
               status, callback_url, expires_at, completed_at, created_at
        FROM internal_approvals
        WHERE id = %s::uuid AND tenant_id = %s::uuid
        """,
        (approval_id, tenant_id),
    )
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Solicitud de aprobación no encontrada.")

    cur_s = await conn.execute(
        """
        SELECT id::text, step_order, group_rule, approver_name, approver_email,
               auth_method, status, signature_b64, cert_fingerprint, decision_comment, decided_at
        FROM internal_approval_steps
        WHERE approval_id = %s::uuid
        ORDER BY step_order ASC, created_at ASC
        """,
        (approval_id,),
    )
    steps = [
        ApprovalStepItem(
            id=r[0],
            step_order=r[1],
            group_rule=r[2],
            approver_name=r[3],
            approver_email=r[4],
            auth_method=r[5],
            status=r[6],
            signature_b64=r[7],
            cert_fingerprint=r[8],
            decision_comment=r[9],
            decided_at=r[10],
        )
        for r in await cur_s.fetchall()
    ]
    payload_val = row[4] if isinstance(row[4], dict) else json.loads(row[4])
    return ApprovalItem(
        id=row[0],
        title=row[1],
        category=row[2],
        external_ref=row[3],
        payload_json=payload_val,
        payload_sha256=row[5],
        status=row[6],
        callback_url=row[7],
        expires_at=row[8],
        completed_at=row[9],
        created_at=row[10],
        steps=steps,
    )


async def _notify_callback(callback_url: str | None, event: str, payload: dict) -> None:
    if not callback_url:
        return
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            await client.post(
                callback_url,
                json={"event": event, "occurred_at": datetime.now(timezone.utc).isoformat(), "data": payload},
            )
    except Exception:
        pass


async def _send_approval_invite(
    settings: Settings,
    to_email: str,
    approver_name: str,
    title: str,
    raw_token: str,
) -> None:
    url = f"{settings.frontend_base_url.rstrip('/')}/approve/{raw_token}"
    provider = get_email_provider(settings)
    html = (
        f"<p>Hola <strong>{approver_name}</strong>,</p>"
        f"<p>Tienes una solicitud de aprobación interna pendiente en FideSign: <strong>{title}</strong>.</p>"
        f"<p><a href='{url}' style='background:#0F172A;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;display:inline-block;'>Revisar y Aprobar</a></p>"
    )
    try:
        await provider.send_email(
            to_email=to_email,
            subject=f"[FideSign Aprobaciones] {title}",
            html_body=html,
            text_body=f"Hola {approver_name}, revisa y aprueba '{title}' en: {url}",
        )
    except Exception:
        pass


@router.post("/v1/approvals")
async def create_internal_approval(
    payload: ApprovalCreatePayload,
    actor: AuthenticatedActor = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Crea un flujo de aprobación interna sin PDF (payload JSON + CA interna o e.firma)."""
    if not payload.title.strip():
        raise HTTPException(status_code=400, detail="El título es obligatorio.")
    if not payload.steps:
        raise HTTPException(status_code=400, detail="Debes agregar al menos un aprobador.")

    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    _canonical_bytes, payload_sha256 = canonicalize_payload(payload.payload_json)
    expires_at = (
        datetime.now(timezone.utc) + timedelta(days=payload.expires_in_days)
        if payload.expires_in_days and payload.expires_in_days > 0
        else None
    )
    approval_id = str(uuid4())
    min_step = min(s.step_order for s in payload.steps)
    active_links: list[dict[str, str]] = []

    async with pool.connection() as conn:
        created_by = None if actor.role == "API_KEY" else actor.user_id
        await conn.execute(
            """
            INSERT INTO internal_approvals
                (id, tenant_id, created_by_user_id, title, category, external_ref, payload_json, payload_sha256, status, callback_url, expires_at)
            VALUES (%s::uuid, %s::uuid, %s::uuid, %s, %s, %s, %s::jsonb, %s, 'IN_PROGRESS', %s, %s)
            """,
            (
                approval_id,
                actor.tenant_id,
                created_by,
                payload.title.strip(),
                payload.category.upper(),
                payload.external_ref,
                json.dumps(payload.payload_json, ensure_ascii=False),
                payload_sha256,
                payload.callback_url,
                expires_at,
            ),
        )

        for s in payload.steps:
            raw_token = secrets.token_urlsafe(32)
            t_hash = hash_secret(raw_token)
            step_status = "PENDING" if s.step_order == min_step else "WAITING"
            auth_m = s.auth_method.upper() if s.auth_method.upper() in ("INTERNAL_CA", "EFIRMA_SAT") else "INTERNAL_CA"
            grp = s.group_rule.upper() if s.group_rule.upper() in ("ALL", "ANY_ONE") else "ALL"
            await conn.execute(
                """
                INSERT INTO internal_approval_steps
                    (id, approval_id, step_order, group_rule, approver_name, approver_email, auth_method, status, token_hash)
                VALUES (%s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    str(uuid4()),
                    approval_id,
                    s.step_order,
                    grp,
                    s.approver_name.strip(),
                    s.approver_email.strip().lower(),
                    auth_m,
                    step_status,
                    t_hash,
                ),
            )
            if step_status == "PENDING":
                base_url = settings.frontend_base_url.rstrip("/")
                active_links.append(
                    {
                        "approver_email": s.approver_email.strip().lower(),
                        "approve_url": f"{base_url}/approve/{raw_token}",
                        "embed_url": f"{base_url}/approve/{raw_token}?embed=1",
                    }
                )
                await _send_approval_invite(
                    settings,
                    s.approver_email.strip().lower(),
                    s.approver_name.strip(),
                    payload.title.strip(),
                    raw_token,
                )

        await conn.commit()
        item = await _load_approval_item(conn, approval_id, actor.tenant_id)

    return {"approval": item, "active_links": active_links}


@router.get("/v1/approvals", response_model=list[ApprovalItem])
async def list_internal_approvals(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> list[ApprovalItem]:
    """Lista las solicitudes de aprobación interna del tenant."""
    pool = get_db_pool()
    if pool is None:
        return []
    async with pool.connection() as conn:
        cur = await conn.execute(
            "SELECT id::text FROM internal_approvals WHERE tenant_id = %s::uuid ORDER BY created_at DESC LIMIT 100",
            (actor.tenant_id,),
        )
        ids = [r[0] for r in await cur.fetchall()]
        return [await _load_approval_item(conn, aid, actor.tenant_id) for aid in ids]


@router.get("/v1/approvals/{approval_id}/proof")
async def get_approval_proof(
    approval_id: str,
    actor: AuthenticatedActor = Depends(get_current_user),
) -> dict:
    """Devuelve la prueba criptográfica JSON verificable (payload canónico + firmas CA interna / e.firma)."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        item = await _load_approval_item(conn, approval_id, actor.tenant_id)
        canonical_bytes, _sha = canonicalize_payload(item.payload_json)
        cur_ca = await conn.execute(
            "SELECT ca_cert_pem FROM tenant_internal_cas WHERE tenant_id = %s::uuid",
            (actor.tenant_id,),
        )
        ca_row = await cur_ca.fetchone()
        ca_cert_pem = ca_row[0] if ca_row else None

        proofs = []
        for s in item.steps:
            if s.status != "APPROVED":
                continue
            verified = False
            cert_pem = None
            if s.auth_method == "INTERNAL_CA" and ca_cert_pem and s.cert_fingerprint and s.signature_b64:
                cur_c = await conn.execute(
                    """
                    SELECT cert_pem FROM collaborator_certificates
                    WHERE tenant_id = %s::uuid AND fingerprint_sha256 = %s
                    LIMIT 1
                    """,
                    (actor.tenant_id, s.cert_fingerprint),
                )
                c_row = await cur_c.fetchone()
                if c_row:
                    cert_pem = c_row[0]
                    verified = verify_internal_signature(cert_pem, ca_cert_pem, canonical_bytes, s.signature_b64)
            proofs.append(
                {
                    "approver_name": s.approver_name,
                    "approver_email": s.approver_email,
                    "auth_method": s.auth_method,
                    "cert_fingerprint": s.cert_fingerprint,
                    "signature_b64": s.signature_b64,
                    "decided_at": s.decided_at,
                    "cryptographically_verified": verified if s.auth_method == "INTERNAL_CA" else True,
                }
            )

    return {
        "approval_id": item.id,
        "title": item.title,
        "status": item.status,
        "payload_sha256": item.payload_sha256,
        "canonical_json": canonical_bytes.decode("utf-8"),
        "tenant_internal_ca_pem": ca_cert_pem,
        "signatures": proofs,
    }


async def _get_step_context_by_token(conn, raw_token: str) -> dict:
    t_hash = hash_secret(raw_token)
    cur = await conn.execute(
        """
        SELECT
            s.id::text, s.approval_id::text, s.step_order, s.group_rule,
            s.approver_name, s.approver_email, s.auth_method, s.status, s.approver_user_id::text,
            a.tenant_id::text, a.title, a.category, a.external_ref, a.payload_json,
            a.payload_sha256, a.status, a.expires_at, a.callback_url,
            t.name, t.plan, t.retention_days
        FROM internal_approval_steps s
        JOIN internal_approvals a ON a.id = s.approval_id
        JOIN tenants t ON t.id = a.tenant_id
        WHERE s.token_hash = %s
        """,
        (t_hash,),
    )
    r = await cur.fetchone()
    if r is None:
        raise HTTPException(status_code=404, detail="Enlace de aprobación inválido o expirado.")

    if r[16] and r[16] < datetime.now(timezone.utc) and r[15] == "IN_PROGRESS":
        await conn.execute(
            "UPDATE internal_approvals SET status = 'EXPIRED' WHERE id = %s::uuid",
            (r[1],),
        )
        await conn.commit()
        raise HTTPException(status_code=410, detail="Esta solicitud de aprobación ha expirado.")

    payload_val = r[13] if isinstance(r[13], dict) else json.loads(r[13])
    return {
        "step_id": r[0],
        "approval_id": r[1],
        "step_order": r[2],
        "group_rule": r[3],
        "approver_name": r[4],
        "approver_email": r[5],
        "auth_method": r[6],
        "step_status": r[7],
        "approver_user_id": r[8],
        "tenant_id": r[9],
        "title": r[10],
        "category": r[11],
        "external_ref": r[12],
        "payload_json": payload_val,
        "payload_sha256": r[14],
        "approval_status": r[15],
        "expires_at": r[16],
        "callback_url": r[17],
        "tenant_name": r[18],
        "tenant_plan": r[19],
        "tenant_retention_days": r[20],
    }


async def _advance_approval_after_decision(conn, ctx: dict, decision: str) -> str:
    if decision == "REJECTED":
        if ctx["group_rule"] == "ANY_ONE":
            cur_rem = await conn.execute(
                """
                SELECT COUNT(*) FROM internal_approval_steps
                WHERE approval_id = %s::uuid AND step_order = %s AND status IN ('PENDING', 'WAITING')
                """,
                (ctx["approval_id"], ctx["step_order"]),
            )
            if int((await cur_rem.fetchone())[0]) > 0:
                return "IN_PROGRESS"

        await conn.execute(
            "UPDATE internal_approvals SET status = 'REJECTED', completed_at = NOW() WHERE id = %s::uuid",
            (ctx["approval_id"],),
        )
        await _notify_callback(
            ctx["callback_url"],
            "approval.rejected",
            {"approval_id": ctx["approval_id"], "external_ref": ctx["external_ref"]},
        )
        return "REJECTED"

    # APPROVED
    if ctx["group_rule"] == "ANY_ONE":
        await conn.execute(
            """
            UPDATE internal_approval_steps
            SET status = 'SKIPPED'
            WHERE approval_id = %s::uuid AND step_order = %s AND id <> %s::uuid AND status IN ('PENDING', 'WAITING')
            """,
            (ctx["approval_id"], ctx["step_order"], ctx["step_id"]),
        )

    cur_pending_same = await conn.execute(
        """
        SELECT COUNT(*) FROM internal_approval_steps
        WHERE approval_id = %s::uuid AND step_order = %s AND status = 'PENDING'
        """,
        (ctx["approval_id"], ctx["step_order"]),
    )
    if int((await cur_pending_same.fetchone())[0]) > 0:
        return "IN_PROGRESS"

    cur_next = await conn.execute(
        """
        SELECT MIN(step_order) FROM internal_approval_steps
        WHERE approval_id = %s::uuid AND step_order > %s AND status = 'WAITING'
        """,
        (ctx["approval_id"], ctx["step_order"]),
    )
    next_step = (await cur_next.fetchone())[0]
    if next_step is not None:
        await conn.execute(
            """
            UPDATE internal_approval_steps SET status = 'PENDING'
            WHERE approval_id = %s::uuid AND step_order = %s AND status = 'WAITING'
            """,
            (ctx["approval_id"], next_step),
        )
        return "IN_PROGRESS"

    await conn.execute(
        "UPDATE internal_approvals SET status = 'APPROVED', completed_at = NOW() WHERE id = %s::uuid",
        (ctx["approval_id"],),
    )
    await _notify_callback(
        ctx["callback_url"],
        "approval.approved",
        {
            "approval_id": ctx["approval_id"],
            "external_ref": ctx["external_ref"],
            "payload_sha256": ctx["payload_sha256"],
        },
    )
    return "APPROVED"


@router.get("/v1/approve/{raw_token}", response_model=ApprovalPublicContextResponse)
async def get_public_approval_context(raw_token: str) -> ApprovalPublicContextResponse:
    """Devuelve el contexto público/embebible (?embed=1) para el colaborador aprobador."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        ctx = await _get_step_context_by_token(conn, raw_token)
        cur_c = await conn.execute(
            """
            SELECT COUNT(*), COUNT(*) FILTER (WHERE status = 'APPROVED')
            FROM internal_approval_steps
            WHERE approval_id = %s::uuid
            """,
            (ctx["approval_id"],),
        )
        tot, app_c = await cur_c.fetchone()

    return ApprovalPublicContextResponse(
        approval_id=ctx["approval_id"],
        title=ctx["title"],
        category=ctx["category"],
        external_ref=ctx["external_ref"],
        payload_json=ctx["payload_json"],
        payload_sha256=ctx["payload_sha256"],
        approval_status=ctx["approval_status"],
        expires_at=ctx["expires_at"],
        step_id=ctx["step_id"],
        approver_name=ctx["approver_name"],
        approver_email=ctx["approver_email"],
        auth_method=ctx["auth_method"],
        step_status=ctx["step_status"],
        step_order=ctx["step_order"],
        group_rule=ctx["group_rule"],
        total_steps=int(tot),
        approved_count=int(app_c),
    )


@router.post("/v1/approve/{raw_token}/decide")
async def decide_internal_approval(
    raw_token: str,
    payload: ApprovalDecisionRequest,
    settings: Settings = Depends(get_settings),
) -> dict:
    """Aprueba (firmando con CA interna del colaborador) o rechaza la solicitud."""
    decision = payload.decision.upper()
    if decision not in ("APPROVED", "REJECTED"):
        raise HTTPException(status_code=400, detail="Decisión inválida. Usa APPROVED o REJECTED.")

    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        ctx = await _get_step_context_by_token(conn, raw_token)
        if ctx["step_status"] != "PENDING" or ctx["approval_status"] != "IN_PROGRESS":
            raise HTTPException(status_code=400, detail="Esta solicitud ya fue procesada o aún no es tu turno.")

        sig_b64 = None
        cert_fp = None
        if decision == "APPROVED":
            if ctx["auth_method"] != "INTERNAL_CA":
                raise HTTPException(status_code=400, detail="Este paso exige e.firma (SAT).")

            await consume_approval_credit_or_quota(
                tenant_id=ctx["tenant_id"],
                plan_code=ctx["tenant_plan"],
                role="SIGNER",
                description=f"Aprobación interna CA: {ctx['title']}",
            )
            canonical_bytes, _sha = canonicalize_payload(ctx["payload_json"])
            signed = await sign_payload_with_internal_cert(
                conn=conn,
                tenant_id=ctx["tenant_id"],
                tenant_name=ctx["tenant_name"],
                user_id=ctx["approver_user_id"],
                email=ctx["approver_email"],
                full_name=ctx["approver_name"],
                canonical_bytes=canonical_bytes,
                settings=settings,
            )
            sig_b64 = signed["signature_b64"]
            cert_fp = signed["cert_fingerprint"]

        await conn.execute(
            """
            UPDATE internal_approval_steps
            SET status = %s, signature_b64 = %s, cert_fingerprint = %s, decision_comment = %s, decided_at = NOW()
            WHERE id = %s::uuid
            """,
            (decision, sig_b64, cert_fp, payload.comment, ctx["step_id"]),
        )
        new_status = await _advance_approval_after_decision(conn, ctx, decision)
        await conn.commit()

    return {
        "status": decision,
        "approval_status": new_status,
        "cert_fingerprint": cert_fp,
        "signature_b64": sig_b64,
        "payload_sha256": ctx["payload_sha256"],
    }


@router.post("/v1/approve/{raw_token}/efirma")
async def decide_approval_with_efirma(
    raw_token: str,
    payload: ApprovalEfirmaSubmitRequest,
    settings: Settings = Depends(get_settings),
) -> dict:
    """Aprueba un payload JSON sin PDF usando firma RSA detached de la e.firma (SAT)."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        ctx = await _get_step_context_by_token(conn, raw_token)
        if ctx["step_status"] != "PENDING" or ctx["approval_status"] != "IN_PROGRESS":
            raise HTTPException(status_code=400, detail="Esta solicitud ya fue procesada o aún no es tu turno.")
        if ctx["auth_method"] != "EFIRMA_SAT":
            raise HTTPException(status_code=400, detail="Este paso utiliza CA interna, no e.firma.")

        cer_bytes = base64.b64decode(payload.certificate_der_base64)
        cert_info = await validate_sat_certificate(cer_bytes, settings)
        if not cert_info.valid:
            raise HTTPException(status_code=422, detail=cert_info.detail or "Certificado e.firma inválido o revocado.")

        canonical_bytes, _sha = canonicalize_payload(ctx["payload_json"])
        sig_bytes = base64.b64decode(payload.signature_base64)
        cert_obj = x509.load_der_x509_certificate(cer_bytes)
        try:
            cert_obj.public_key().verify(sig_bytes, canonical_bytes, padding.PKCS1v15(), hashes.SHA256())
        except Exception as exc:
            raise HTTPException(status_code=422, detail="La firma e.firma no corresponde al payload.") from exc

        await consume_signature_credit_or_quota(
            tenant_id=ctx["tenant_id"],
            plan_code=ctx["tenant_plan"],
            role="SIGNER",
            retention_days=ctx["tenant_retention_days"],
            description=f"Aprobación interna con e.firma: {ctx['title']}",
            charge=True,
        )

        fp = cert_obj.fingerprint(hashes.SHA256()).hex()
        await conn.execute(
            """
            UPDATE internal_approval_steps
            SET status = 'APPROVED', signature_b64 = %s, cert_fingerprint = %s, decision_comment = %s, decided_at = NOW()
            WHERE id = %s::uuid
            """,
            (payload.signature_base64, fp, payload.comment, ctx["step_id"]),
        )
        new_status = await _advance_approval_after_decision(conn, ctx, "APPROVED")
        await conn.commit()

    return {
        "status": "APPROVED",
        "approval_status": new_status,
        "cert_fingerprint": fp,
        "payload_sha256": ctx["payload_sha256"],
    }
