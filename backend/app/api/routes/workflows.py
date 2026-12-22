"""Multi-Signer Workflows and Public Signer Portal (/v1/workflows, /v1/sign/{token})."""

from __future__ import annotations

import base64
import hashlib
import html
import json
import secrets
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Request,
    Response,
    UploadFile,
    status,
)
from cryptography.fernet import Fernet

from app.core.config import Settings, get_settings
from app.db.database import get_db_pool
from app.schemas.workflows import (
    OtpSendRequest,
    SimpleSignatureSubmitRequest,
    WorkflowCreatePayload,
    WorkflowDeclineRequest,
    WorkflowEfirmaFinalizeRequest,
    WorkflowEfirmaPrepareResponse,
    WorkflowItem,
    WorkflowSignContextResponse,
    WorkflowSignerItem,
)
from app.services.auth import AuthenticatedActor, get_current_user, hash_secret
from app.services.audit_logs import record_security_event
from app.services.email import get_email_provider
from app.services.notifications import create_in_app_notification, notify_creator_event
from app.services.otp_delivery import mask_phone, send_mobile_otp
from app.services.pades_signer import finalize_pades_signing, prepare_pades_signing
from app.services.plans import (
    consume_signature_credit_or_quota,
    enforce_signature_quota,
    require_feature,
)
from app.services.rbac import can_request_signatures, require_role
from app.services.sat_validator import validate_sat_certificate
from app.services.simple_signer import (
    append_signature_certificate_page,
    stamp_printed_footer_all_pages,
    stamp_simple_signature_incremental,
)
from app.services.storage import get_kyc_storage_provider, get_storage_provider
from app.services.vault_storage import (
    encrypt_vault_payload,
    ensure_tenant_gcs_bucket,
    put_vault_object,
)

router = APIRouter(tags=["workflows"])


def _token_fernet(settings: Settings) -> Fernet:
    key = base64.urlsafe_b64encode(
        hashlib.sha256(settings.jwt_secret_key.encode("utf-8")).digest()
    )
    return Fernet(key)


def _encrypt_raw_token(raw_token: str, settings: Settings) -> str:
    return _token_fernet(settings).encrypt(raw_token.encode("utf-8")).decode("ascii")


def _decrypt_raw_token(token_enc: str | None, settings: Settings) -> str | None:
    if not token_enc:
        return None
    try:
        return _token_fernet(settings).decrypt(token_enc.encode("ascii")).decode("utf-8")
    except Exception:
        return None


def _extract_client_metadata(request: Request) -> tuple[str | None, str | None]:
    """Extrae la IP real (vía X-Forwarded-For o socket) y el User-Agent del firmante."""
    xff = request.headers.get("x-forwarded-for")
    ip = xff.split(",")[0].strip() if xff else (request.client.host if request.client else None)
    ua = request.headers.get("user-agent")
    return (ip[:64] if ip else None, ua[:512] if ua else None)


def _compute_auto_grid_box(signer_index: int, is_simple: bool = False) -> tuple[float, float, float, float]:
    """Calcula coordenadas no traslapadas en cuadrícula de 2 columnas en la última página."""
    col = signer_index % 2
    row = signer_index // 2
    width = 250.0 if not is_simple else 250.0
    height = 72.0
    x1 = 36.0 + col * 276.0
    y1 = 36.0 + (row % 4) * 86.0
    return (x1, y1, x1 + width, y1 + height)


async def _load_workflow_item(conn, workflow_id: str, tenant_id: str | None = None) -> WorkflowItem | None:
    if tenant_id:
        cur = await conn.execute(
            """
            SELECT id::text, title, document_type, risk_level, routing_mode, placement_mode, status,
                   target_vault_folder_id::text, original_sha256, current_sha256,
                   expires_at, completed_at, created_at, message
            FROM signing_workflows
            WHERE id = %s::uuid AND tenant_id = %s::uuid
            """,
            (workflow_id, tenant_id),
        )
    else:
        cur = await conn.execute(
            """
            SELECT id::text, title, document_type, risk_level, routing_mode, placement_mode, status,
                   target_vault_folder_id::text, original_sha256, current_sha256,
                   expires_at, completed_at, created_at, message
            FROM signing_workflows
            WHERE id = %s::uuid
            """,
            (workflow_id,),
        )
    w = await cur.fetchone()
    if w is None:
        return None

    cur_s = await conn.execute(
        """
        SELECT id::text, step_order, group_rule, signer_name, signer_email,
               expected_rfc, signature_method, status, box_json, signed_at,
               decline_reason, verification_uuid::text, signer_ip, signer_user_agent,
               signer_phone, otp_channel, send_copy_on_complete, signer_capacity
        FROM workflow_signers
        WHERE workflow_id = %s::uuid
        ORDER BY step_order ASC, created_at ASC
        """,
        (workflow_id,),
    )
    s_rows = await cur_s.fetchall()

    return WorkflowItem(
        id=w[0],
        title=w[1],
        document_type=w[2],
        risk_level=w[3] or "MEDIO",
        routing_mode=w[4],
        placement_mode=w[5],
        status=w[6],
        target_vault_folder_id=w[7],
        message=w[13],
        original_sha256=w[8],
        current_sha256=w[9],
        expires_at=w[10],
        completed_at=w[11],
        created_at=w[12],
        signers=[
            WorkflowSignerItem(
                id=s[0],
                step_order=int(s[1]),
                group_rule=s[2],
                signer_name=s[3],
                signer_email=s[4],
                expected_rfc=s[5],
                signature_method=s[6],
                status=s[7],
                box_json=s[8] if isinstance(s[8], dict) else (json.loads(s[8]) if s[8] else None),
                signed_at=s[9],
                decline_reason=s[10],
                verification_uuid=s[11],
                signer_ip=s[12],
                signer_user_agent=s[13],
                signer_phone=s[14],
                otp_channel=s[15] or "EMAIL",
                send_copy_on_complete=bool(s[16]) if s[16] is not None else True,
                signer_capacity=s[17],
            )
            for s in s_rows
        ],
    )


async def _send_signer_invitation(
    *,
    to_email: str,
    signer_name: str,
    title: str,
    raw_token: str,
    signature_method: str,
    settings: Settings,
    message: str | None = None,
    invite_to_register: bool = False,
) -> None:
    base_url = settings.frontend_base_url.rstrip("/")
    sign_url = f"{base_url}/sign/{raw_token}"
    method_label = (
        "e.firma del SAT"
        if signature_method == "EFIRMA_SAT"
        else "Firma Simple + Identificación (INE/Licencia + Selfie)"
        if signature_method == "SIMPLE_KYC"
        else "Firma Electrónica Simple (OTP + Trazo)"
    )
    safe_name = html.escape(signer_name)
    safe_title = html.escape(title)
    msg_block = ""
    if message and message.strip():
        safe_msg = html.escape(message.strip()).replace("\n", "<br>")
        msg_block = (
            "<div style='margin:16px 0;padding:12px 16px;background:#f8fafc;"
            "border-left:4px solid #0284c7;border-radius:6px;color:#334155;'>"
            "<div style='font-size:12px;font-weight:600;color:#0284c7;margin-bottom:4px;'>"
            "Mensaje del remitente:</div>"
            f"<div style='font-size:14px;'>{safe_msg}</div>"
            "</div>"
        )
    email_provider = get_email_provider(settings)
    await email_provider.send_email(
        to_email=to_email,
        subject=f"Solicitud de firma en FideSign: {title}",
        html_body=(
            f"<p>Hola {safe_name},</p>"
            f"<p>Se te ha invitado a firmar el documento <strong>{safe_title}</strong> "
            f"mediante <strong>{method_label}</strong>.</p>"
            f"{msg_block}"
            f'<p style="margin:20px 0;"><a href="{sign_url}" '
            'style="background:#0284c7;color:#ffffff;padding:10px 18px;border-radius:8px;'
            'text-decoration:none;font-weight:600;">Abrir documento para firmar</a></p>'
            "<p style='color:#64748b;font-size:13px;'>No necesitas crear una cuenta ni iniciar sesión en FideSign; haz clic en el botón para revisar y firmar el documento.</p>"
            + (
                f"<p style='margin-top:12px;padding:10px 12px;background:#f0f9ff;border-radius:8px;font-size:12px;color:#0369a1;'>"
                f"¿Aún no tienes cuenta? <a href='{base_url}/register?email={html.escape(to_email)}&name={html.escape(signer_name)}' style='color:#0284c7;font-weight:600;'>"
                f"Regístrate gratis en FideSign</a> para conservar tu historial de documentos y agilizar futuras firmas.</p>"
                if invite_to_register
                else ""
            )
        ),
    )


async def _send_signer_waiting_notice(
    *,
    to_email: str,
    signer_name: str,
    title: str,
    step_order: int,
    raw_token: str,
    settings: Settings,
    message: str | None = None,
    invite_to_register: bool = False,
) -> None:
    """Informa a firmantes de pasos posteriores que su firma depende de firmas previas."""
    base_url = settings.frontend_base_url.rstrip("/")
    sign_url = f"{base_url}/sign/{raw_token}"
    safe_name = html.escape(signer_name)
    safe_title = html.escape(title)
    msg_block = ""
    if message and message.strip():
        safe_msg = html.escape(message.strip()).replace("\n", "<br>")
        msg_block = (
            "<div style='margin:16px 0;padding:12px 16px;background:#f8fafc;"
            "border-left:4px solid #0284c7;border-radius:6px;color:#334155;'>"
            "<div style='font-size:12px;font-weight:600;color:#0284c7;margin-bottom:4px;'>"
            "Mensaje del remitente:</div>"
            f"<div style='font-size:14px;'>{safe_msg}</div>"
            "</div>"
        )
    email_provider = get_email_provider(settings)
    await email_provider.send_email(
        to_email=to_email,
        subject=f"Firma programada en FideSign (Paso {step_order}): {title}",
        html_body=(
            f"<p>Hola {safe_name},</p>"
            f"<p>Fuiste incluido como firmante (<strong>Paso {step_order}</strong>) del documento "
            f"<strong>{safe_title}</strong>.</p>"
            "<p>Actualmente hay firmas previas requeridas antes que la tuya. "
            "<strong>Te enviaremos otro correo en cuanto el documento esté listo para que firmes.</strong></p>"
            f"{msg_block}"
            f'<p style="margin:20px 0;"><a href="{sign_url}" '
            'style="border:1px solid #cbd5e1;color:#0f172a;padding:9px 16px;border-radius:8px;'
            'text-decoration:none;font-weight:600;">Consultar estado del documento</a></p>'
        ),
    )


async def _archive_completed_workflow_to_vault(
    conn,
    *,
    workflow_id: str,
    tenant_id: str,
    folder_id: str,
    title: str,
    pdf_bytes: bytes,
    sha256_hex: str,
    settings: Settings,
) -> None:
    """Archiva automáticamente el PDF completado en la carpeta destino de fidesign-vault."""
    cur_cfg = await conn.execute(
        "SELECT gcs_bucket_name FROM vault_configs WHERE tenant_id = %s::uuid",
        (tenant_id,),
    )
    row_cfg = await cur_cfg.fetchone()
    bucket_name = row_cfg[0] if row_cfg else ensure_tenant_gcs_bucket(tenant_id, settings)[0]

    enc_bytes, dek_b64 = encrypt_vault_payload(pdf_bytes, settings)
    file_uuid = str(uuid4())
    storage_key = f"tenants/{tenant_id}/vault/{folder_id}/{file_uuid}.bin"
    put_vault_object(
        bucket_name=bucket_name,
        storage_key=storage_key,
        encrypted_bytes=enc_bytes,
        settings=settings,
    )
    safe_name = title if title.lower().endswith(".pdf") else f"{title}_firmado.pdf"
    await conn.execute(
        """
        INSERT INTO vault_files (
            id, tenant_id, folder_id, filename, storage_key, dek_encrypted_b64,
            sha256_hex, size_bytes, status
        )
        VALUES (%s::uuid, %s::uuid, %s::uuid, %s, %s, %s, %s, %s, 'ACTIVE')
        """,
        (file_uuid, tenant_id, folder_id, safe_name, storage_key, dek_b64, sha256_hex, len(pdf_bytes)),
    )


async def _advance_workflow_after_signature(
    conn,
    *,
    workflow_id: str,
    signed_signer_id: str,
    step_order: int,
    group_rule: str,
    tenant_id: str,
    title: str,
    target_vault_folder_id: str | None,
    new_pdf_bytes: bytes,
    new_sha256: str,
    settings: Settings,
) -> None:
    # 1. Si es ANY_ONE, saltar otros firmantes pendientes/en espera de la misma etapa y notificarles
    if group_rule == "ANY_ONE":
        cur_skip = await conn.execute(
            """
            SELECT signer_name, signer_email
            FROM workflow_signers
            WHERE workflow_id = %s::uuid
              AND step_order = %s
              AND id != %s::uuid
              AND status IN ('WAITING', 'PENDING')
            """,
            (workflow_id, step_order, signed_signer_id),
        )
        skipped_rows = await cur_skip.fetchall()
        await conn.execute(
            """
            UPDATE workflow_signers
            SET status = 'SKIPPED'
            WHERE workflow_id = %s::uuid
              AND step_order = %s
              AND id != %s::uuid
              AND status IN ('WAITING', 'PENDING')
            """,
            (workflow_id, step_order, signed_signer_id),
        )
        if skipped_rows:
            email_provider = get_email_provider(settings)
            safe_title = html.escape(title)
            for sk_name, sk_email in skipped_rows:
                try:
                    await email_provider.send_email(
                        to_email=sk_email,
                        subject=f"Ya no se requiere tu firma en FideSign: {title}",
                        html_body=(
                            f"<p>Hola {html.escape(sk_name)},</p>"
                            f"<p>Otro integrante de tu grupo ya completó la firma del documento "
                            f"<strong>{safe_title}</strong> (Paso {step_order}), por lo que "
                            "<strong>ya no es necesaria tu firma</strong>.</p>"
                        ),
                    )
                except Exception:
                    pass

    # 2. Verificar si quedan firmantes PENDING en esta misma etapa
    cur_curr = await conn.execute(
        """
        SELECT COUNT(*)
        FROM workflow_signers
        WHERE workflow_id = %s::uuid
          AND step_order = %s
          AND status = 'PENDING'
        """,
        (workflow_id, step_order),
    )
    pending_in_step = int((await cur_curr.fetchone())[0])

    if pending_in_step == 0:
        # Buscar siguiente etapa con firmantes en WAITING
        cur_next = await conn.execute(
            """
            SELECT MIN(step_order)
            FROM workflow_signers
            WHERE workflow_id = %s::uuid AND status = 'WAITING'
            """,
            (workflow_id,),
        )
        next_step = (await cur_next.fetchone())[0]
        if next_step is not None:
            # Promover siguiente etapa a PENDING y generar nuevos tokens para invitar
            cur_promote = await conn.execute(
                """
                SELECT id::text, signer_name, signer_email, signature_method, token_enc
                FROM workflow_signers
                WHERE workflow_id = %s::uuid AND step_order = %s AND status = 'WAITING'
                """,
                (workflow_id, int(next_step)),
            )
            to_promote = await cur_promote.fetchall()
            cur_msg = await conn.execute(
                "SELECT message FROM signing_workflows WHERE id = %s::uuid",
                (workflow_id,),
            )
            wf_msg_row = await cur_msg.fetchone()
            wf_message = wf_msg_row[0] if wf_msg_row else None
            for p_row in to_promote:
                existing_raw = _decrypt_raw_token(p_row[4], settings)
                if existing_raw:
                    raw_to_send = existing_raw
                    await conn.execute(
                        "UPDATE workflow_signers SET status = 'PENDING' WHERE id = %s::uuid",
                        (p_row[0],),
                    )
                else:
                    raw_to_send = secrets.token_urlsafe(32)
                    await conn.execute(
                        """
                        UPDATE workflow_signers
                        SET status = 'PENDING', token_hash = %s, token_enc = %s
                        WHERE id = %s::uuid
                        """,
                        (hash_secret(raw_to_send), _encrypt_raw_token(raw_to_send, settings), p_row[0]),
                    )
                await _send_signer_invitation(
                    to_email=p_row[2],
                    signer_name=p_row[1],
                    title=title,
                    raw_token=raw_to_send,
                    signature_method=p_row[3],
                    settings=settings,
                    message=wf_message,
                )
            await conn.execute(
                "UPDATE signing_workflows SET status = 'IN_PROGRESS' WHERE id = %s::uuid",
                (workflow_id,),
            )
            return

    # 3. Verificar si ya no queda nadie WAITING ni PENDING en todo el workflow
    cur_rem = await conn.execute(
        """
        SELECT COUNT(*)
        FROM workflow_signers
        WHERE workflow_id = %s::uuid AND status IN ('WAITING', 'PENDING')
        """,
        (workflow_id,),
    )
    remaining = int((await cur_rem.fetchone())[0])
    if remaining == 0:
        # Si no hay firmas e.firma PAdES que puedan invalidarse, anexar Hoja Final de Constancia de Firmas
        cur_wf_meta = await conn.execute(
            "SELECT original_sha256, current_storage_key FROM signing_workflows WHERE id = %s::uuid",
            (workflow_id,),
        )
        wf_meta = await cur_wf_meta.fetchone()
        cur_all_s = await conn.execute(
            """
            SELECT ws.signer_name, ws.signer_email, ws.signature_method, ws.signed_at,
                   ws.signer_ip, k.id_type, k.selfie_sha256, ws.signer_capacity
            FROM workflow_signers ws
            LEFT JOIN signer_kyc_evidences k ON k.signer_id = ws.id
            WHERE ws.workflow_id = %s::uuid AND ws.status = 'SIGNED'
            ORDER BY ws.step_order ASC, ws.signed_at ASC
            """,
            (workflow_id,),
        )
        all_s_rows = await cur_all_s.fetchall()
        has_efirma = any(r[2] == "EFIRMA_SAT" for r in all_s_rows)
        if not has_efirma and wf_meta and wf_meta[1]:
            const_pdf = append_signature_certificate_page(
                pdf_bytes=new_pdf_bytes,
                folio=f"FS-{workflow_id[:8].upper()}",
                title=title,
                original_sha256=wf_meta[0] or new_sha256,
                current_sha256=new_sha256,
                verify_url=f"{settings.frontend_base_url.rstrip('/')}/verify/{workflow_id}",
                signers=[
                    {
                        "name": r[0],
                        "email": r[1],
                        "method": r[2],
                        "signed_at": r[3].astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC") if r[3] else "",
                        "ip": r[4],
                        "kyc_summary": f"ID {r[5]} (SHA256: {str(r[6])[:12]}...)" if r[5] else "",
                        "capacity": r[7] or "",
                    }
                    for r in all_s_rows
                ],
            )
            if const_pdf != new_pdf_bytes:
                new_pdf_bytes = const_pdf
                new_sha256 = hashlib.sha256(new_pdf_bytes).hexdigest()
                await get_storage_provider(settings).save_pdf(wf_meta[1], new_pdf_bytes)
                await conn.execute(
                    "UPDATE signing_workflows SET current_sha256 = %s WHERE id = %s::uuid",
                    (new_sha256, workflow_id),
                )

        await conn.execute(
            """
            UPDATE signing_workflows
            SET status = 'COMPLETED', completed_at = NOW()
            WHERE id = %s::uuid
            """,
            (workflow_id,),
        )
        if target_vault_folder_id:
            await _archive_completed_workflow_to_vault(
                conn,
                workflow_id=workflow_id,
                tenant_id=tenant_id,
                folder_id=target_vault_folder_id,
                title=title,
                pdf_bytes=new_pdf_bytes,
                sha256_hex=new_sha256,
                settings=settings,
            )
        cur_copies = await conn.execute(
            """
            SELECT signer_name, signer_email
            FROM workflow_signers
            WHERE workflow_id = %s::uuid
              AND status = 'SIGNED'
              AND send_copy_on_complete = TRUE
            """,
            (workflow_id,),
        )
        copy_rows = await cur_copies.fetchall()
        email_provider = get_email_provider(settings)
        safe_pdf_name = title if title.lower().endswith(".pdf") else f"{title}_firmado.pdf"
        safe_title = html.escape(title)
        sent_emails: set[str] = set()
        for c_name, c_email in copy_rows:
            sent_emails.add(c_email.lower())
            try:
                await email_provider.send_email(
                    to_email=c_email,
                    subject=f"Documento completado y firmado: {title}",
                    html_body=(
                        f"<p>Hola {html.escape(c_name)},</p>"
                        f"<p>Todas las partes concluyeron la firma del documento <strong>{safe_title}</strong>.</p>"
                        "<p>Adjunto encontrarás tu copia del PDF firmado con validez criptográfica.</p>"
                        f"<p style='color:#64748b;font-size:12px;'>SHA-256 final: <code>{new_sha256}</code></p>"
                    ),
                    attachments=[(safe_pdf_name, new_pdf_bytes)],
                )
            except Exception:
                pass

        cur_creator = await conn.execute(
            """
            SELECT u.id::text, u.email, COALESCE(u.full_name, u.email)
            FROM signing_workflows sw
            JOIN users u ON u.id = sw.created_by
            WHERE sw.id = %s::uuid
            """,
            (workflow_id,),
        )
        creator_row = await cur_creator.fetchone()
        if creator_row and creator_row[0]:
            await notify_creator_event(
                conn,
                user_id=creator_row[0],
                user_email=creator_row[1],
                user_name=creator_row[2],
                tenant_id=tenant_id,
                event_type="WORKFLOW_COMPLETED",
                notif_title=f"Documento completado: {title}",
                notif_body=f"Todas las partes concluyeron la firma de '{title}'.",
                email_subject=f"Proceso completado en FideSign: {title}",
                email_html=(
                    f"<p>Hola {html.escape(creator_row[2])},</p>"
                    f"<p>Te informamos que todos los firmantes han completado la firma de <strong>{safe_title}</strong>.</p>"
                    "<p>Adjunto encontrarás el documento final firmado (también disponible en tu panel de FideSign).</p>"
                    f"<p style='color:#64748b;font-size:12px;'>SHA-256 final: <code>{new_sha256}</code></p>"
                ),
                settings=settings,
                attachments=[(safe_pdf_name, new_pdf_bytes)],
                skip_email=(creator_row[1].lower() in sent_emails),
                doc_title=title,
            )
    else:
        await conn.execute(
            "UPDATE signing_workflows SET status = 'IN_PROGRESS' WHERE id = %s::uuid",
            (workflow_id,),
        )


@router.post("/v1/workflows", response_model=dict)
async def create_workflow(
    pdf_file: UploadFile = File(...),
    metadata_json: str = Form(...),
    actor: AuthenticatedActor = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Crea un flujo multi-firmante (estilo Approvals) y envía invitaciones a quienes están en turno."""
    require_feature(actor.plan, actor.role, "multi_signer", "Flujo Multi-Firmante")
    require_role(can_request_signatures(actor.role, actor.is_superadmin), "solicitar firmas")
    await enforce_signature_quota(
        tenant_id=actor.tenant_id,
        plan_code=actor.plan,
        role=actor.role,
        retention_days=actor.retention_days,
    )

    try:
        payload = WorkflowCreatePayload.model_validate_json(metadata_json)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Metadatos inválidos: {exc}") from exc

    if not payload.signers:
        raise HTTPException(status_code=400, detail="Agrega al menos un firmante.")
    if payload.routing_mode not in {"SEQUENTIAL", "PARALLEL", "HYBRID"}:
        raise HTTPException(status_code=400, detail="routing_mode inválido.")

    pdf_bytes = await pdf_file.read()
    if not pdf_bytes.startswith(b"%PDF"):
        raise HTTPException(status_code=400, detail="El archivo cargado no es un PDF válido.")

    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    wf_id = str(uuid4())
    orig_sha256 = hashlib.sha256(pdf_bytes).hexdigest()
    verify_url = f"{settings.frontend_base_url.rstrip('/')}/verify/{wf_id}"
    folio = f"FS-{wf_id[:8].upper()}"
    pdf_with_footer = stamp_printed_footer_all_pages(
        pdf_bytes=pdf_bytes,
        folio=folio,
        original_sha256=orig_sha256,
        verify_url=verify_url,
    )
    storage_key = f"workflows/{actor.tenant_id}/{wf_id}/current.pdf"
    storage = get_storage_provider(settings)
    await storage.save_pdf(storage_key, pdf_with_footer)

    expires_at = (
        datetime.now(timezone.utc) + timedelta(days=payload.expires_in_days)
        if payload.expires_in_days and payload.expires_in_days > 0
        else None
    )

    min_step = min(s.step_order for s in payload.signers)
    created_links: list[dict[str, str]] = []
    uid = actor.user_id if not actor.user_id.startswith("apikey:") else None

    clean_message = payload.message.strip() if payload.message and payload.message.strip() else None
    norm_risk = payload.risk_level.upper() if payload.risk_level.upper() in ("BAJO", "MEDIO", "ALTO") else "MEDIO"
    if norm_risk == "ALTO":
        for s in payload.signers:
            if (
                s.signature_method.upper() == "SIMPLE_SIGNATURE"
                and s.otp_channel.upper() in ("WHATSAPP", "SMS")
                and not (s.signer_phone and s.signer_phone.strip())
            ):
                raise HTTPException(
                    status_code=400,
                    detail=f"En respaldo Máximo debes capturar el teléfono de {s.signer_name} para enviar OTP por {s.otp_channel.upper()}.",
                )

    async with pool.connection() as conn:
        await conn.execute(
            """
            INSERT INTO signing_workflows (
                id, tenant_id, created_by, title, document_type, risk_level, routing_mode,
                placement_mode, status, target_vault_folder_id, original_sha256,
                current_sha256, current_storage_key, expires_at, message
            )
            VALUES (%s::uuid, %s::uuid, %s::uuid, %s, %s, %s, %s, %s, 'PENDING', %s::uuid, %s, %s, %s, %s, %s)
            """,
            (
                wf_id,
                actor.tenant_id,
                uid,
                payload.title.strip() or (pdf_file.filename or "Documento"),
                payload.document_type.upper(),
                payload.risk_level.upper() if payload.risk_level.upper() in ("BAJO", "MEDIO", "ALTO") else "MEDIO",
                payload.routing_mode,
                payload.placement_mode,
                payload.target_vault_folder_id,
                orig_sha256,
                orig_sha256,
                storage_key,
                expires_at,
                clean_message,
            ),
        )

        for idx, s in enumerate(payload.signers):
            raw_token = secrets.token_urlsafe(32)
            token_hash = hash_secret(raw_token)
            token_enc = _encrypt_raw_token(raw_token, settings)
            is_active_now = (payload.routing_mode == "PARALLEL") or (s.step_order == min_step)
            initial_status = "PENDING" if is_active_now else "WAITING"
            box_dict = s.box_json.model_dump() if s.box_json else None

            await conn.execute(
                """
                INSERT INTO workflow_signers (
                    workflow_id, tenant_id, step_order, group_rule, signer_name,
                    signer_email, signer_phone, otp_channel, expected_rfc,
                    signer_capacity, signature_method, send_copy_on_complete, invite_to_register,
                    token_hash, token_enc, status, box_json
                )
                VALUES (%s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
                """,
                (
                    wf_id,
                    actor.tenant_id,
                    s.step_order,
                    s.group_rule.upper(),
                    s.signer_name.strip(),
                    s.signer_email.strip().lower(),
                    s.signer_phone.strip() if s.signer_phone else None,
                    s.otp_channel.upper() if s.otp_channel.upper() in ("EMAIL", "WHATSAPP", "SMS") else "EMAIL",
                    s.expected_rfc.strip().upper() if s.expected_rfc else None,
                    s.signer_capacity.strip() if s.signer_capacity and s.signer_capacity.strip() else None,
                    s.signature_method.upper(),
                    bool(s.send_copy_on_complete),
                    bool(s.invite_to_register),
                    token_hash,
                    token_enc,
                    initial_status,
                    json.dumps(box_dict) if box_dict else None,
                ),
            )
            if is_active_now:
                await _send_signer_invitation(
                    to_email=s.signer_email.strip().lower(),
                    signer_name=s.signer_name.strip(),
                    title=payload.title.strip(),
                    raw_token=raw_token,
                    signature_method=s.signature_method.upper(),
                    settings=settings,
                    message=clean_message,
                    invite_to_register=bool(s.invite_to_register),
                )
                created_links.append(
                    {
                        "signer_email": s.signer_email.strip().lower(),
                        "sign_url": f"{settings.frontend_base_url.rstrip('/')}/sign/{raw_token}",
                    }
                )
            else:
                await _send_signer_waiting_notice(
                    to_email=s.signer_email.strip().lower(),
                    signer_name=s.signer_name.strip(),
                    title=payload.title.strip(),
                    step_order=s.step_order,
                    raw_token=raw_token,
                    settings=settings,
                    message=clean_message,
                )

        await conn.commit()
        wf_item = await _load_workflow_item(conn, wf_id, actor.tenant_id)

    return {"workflow": wf_item.model_dump(mode="json"), "active_links": created_links}


@router.get("/v1/workflows/inbox")
async def list_pending_inbox_signatures(
    actor: AuthenticatedActor = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> list[dict]:
    """Lista las solicitudes de firma pendientes dirigidas al correo del usuario autenticado."""
    pool = get_db_pool()
    if pool is None:
        return []

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT sw.id::text, sw.title, sw.document_type, t.name,
                   ws.signature_method, ws.signer_capacity, ws.step_order,
                   ws.token_enc, sw.expires_at, sw.created_at
            FROM workflow_signers ws
            JOIN signing_workflows sw ON sw.id = ws.workflow_id
            JOIN tenants t ON t.id = sw.tenant_id
            WHERE LOWER(ws.signer_email) = LOWER(%s)
              AND ws.status = 'PENDING'
              AND sw.status IN ('PENDING', 'IN_PROGRESS')
            ORDER BY sw.created_at DESC
            LIMIT 30
            """,
            (actor.email,),
        )
        rows = await cur.fetchall()

    base_url = settings.frontend_base_url.rstrip("/")
    items: list[dict] = []
    for wf_id, title, doc_type, org_name, method, capacity, step_ord, t_enc, exp_at, created_at in rows:
        raw_token = _decrypt_raw_token(t_enc, settings)
        items.append(
            {
                "workflow_id": wf_id,
                "title": title,
                "document_type": doc_type,
                "sender_org": org_name,
                "signature_method": method,
                "signer_capacity": capacity,
                "step_order": int(step_ord),
                "sign_path": f"/sign/{raw_token}" if raw_token else None,
                "sign_url": f"{base_url}/sign/{raw_token}" if raw_token else None,
                "expires_at": exp_at.isoformat() if exp_at else None,
                "created_at": created_at.isoformat() if created_at else None,
            }
        )
    return items


@router.get("/v1/workflows", response_model=list[WorkflowItem])
async def list_workflows(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> list[WorkflowItem]:
    """Lista los flujos multi-firmante de la organización."""
    require_feature(actor.plan, actor.role, "multi_signer", "Flujo Multi-Firmante")
    require_role(can_request_signatures(actor.role, actor.is_superadmin), "solicitar firmas")
    pool = get_db_pool()
    if pool is None:
        return []
    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT id::text
            FROM signing_workflows
            WHERE tenant_id = %s::uuid
            ORDER BY created_at DESC
            LIMIT 50
            """,
            (actor.tenant_id,),
        )
        ids = [r[0] for r in await cur.fetchall()]
        result: list[WorkflowItem] = []
        for wid in ids:
            item = await _load_workflow_item(conn, wid, actor.tenant_id)
            if item:
                result.append(item)
        return result


@router.get("/v1/workflows/{workflow_id}/pdf")
async def download_workflow_pdf(
    workflow_id: str,
    actor: AuthenticatedActor = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Descarga el PDF actual del flujo multi-firmante."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")
    async with pool.connection() as conn:
        cur = await conn.execute(
            "SELECT title, current_storage_key FROM signing_workflows WHERE id = %s::uuid AND tenant_id = %s::uuid",
            (workflow_id, actor.tenant_id),
        )
        row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Flujo no encontrado.")
    pdf_bytes = await get_storage_provider(settings).read_pdf(row[1])
    if pdf_bytes is None:
        raise HTTPException(status_code=404, detail="PDF no encontrado en almacenamiento.")
    safe_name = row[0] if row[0].lower().endswith(".pdf") else f"{row[0]}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )


@router.post("/v1/workflows/{workflow_id}/cancel", response_model=WorkflowItem)
async def cancel_workflow(
    workflow_id: str,
    actor: AuthenticatedActor = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> WorkflowItem:
    """Cancela una solicitud de firma que aún no ha concluido y notifica a firmantes pendientes."""
    require_feature(actor.plan, actor.role, "multi_signer", "Flujo Multi-Firmante")
    require_role(can_request_signatures(actor.role, actor.is_superadmin), "solicitar firmas")
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        cur = await conn.execute(
            "SELECT status, title FROM signing_workflows WHERE id = %s::uuid AND tenant_id = %s::uuid",
            (workflow_id, actor.tenant_id),
        )
        row = await cur.fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Solicitud de firma no encontrada.")
        if row[0] not in ("PENDING", "IN_PROGRESS"):
            raise HTTPException(
                status_code=409,
                detail=f"No se puede cancelar una solicitud en estado {row[0]}.",
            )
        cur_notify = await conn.execute(
            """
            SELECT signer_name, signer_email
            FROM workflow_signers
            WHERE workflow_id = %s::uuid AND status IN ('PENDING', 'WAITING')
            """,
            (workflow_id,),
        )
        notify_rows = await cur_notify.fetchall()

        await conn.execute(
            "UPDATE signing_workflows SET status = 'CANCELLED' WHERE id = %s::uuid",
            (workflow_id,),
        )
        await conn.execute(
            """
            UPDATE workflow_signers
            SET status = 'CANCELLED'
            WHERE workflow_id = %s::uuid AND status IN ('PENDING', 'WAITING')
            """,
            (workflow_id,),
        )
        await conn.commit()

        wf_title = row[1]
        if notify_rows:
            email_provider = get_email_provider(settings)
            safe_title = html.escape(wf_title)
            for n_name, n_email in notify_rows:
                try:
                    await email_provider.send_email(
                        to_email=n_email,
                        subject=f"Solicitud de firma cancelada en FideSign: {wf_title}",
                        html_body=(
                            f"<p>Hola {html.escape(n_name)},</p>"
                            f"<p>El remitente ha cancelado la solicitud de firma del documento "
                            f"<strong>{safe_title}</strong>.</p>"
                            "<p>Ya no es necesario realizar ninguna acción.</p>"
                        ),
                    )
                except Exception:
                    pass

        wf_item = await _load_workflow_item(conn, workflow_id, actor.tenant_id)
    assert wf_item is not None
    return wf_item


@router.post("/v1/workflows/{workflow_id}/signers/{signer_id}/resend")
async def resend_workflow_signer_invitation(
    workflow_id: str,
    signer_id: str,
    actor: AuthenticatedActor = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Reenvía la invitación por correo a un firmante pendiente (o en espera) sin invalidar firmas previas."""
    require_feature(actor.plan, actor.role, "multi_signer", "Flujo Multi-Firmante")
    require_role(can_request_signatures(actor.role, actor.is_superadmin), "solicitar firmas")
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT sw.status, sw.title, sw.message,
                   ws.signer_name, ws.signer_email, ws.signature_method,
                   ws.status, ws.step_order, ws.token_enc, ws.invite_to_register
            FROM signing_workflows sw
            JOIN workflow_signers ws ON ws.workflow_id = sw.id
            WHERE sw.id = %s::uuid AND sw.tenant_id = %s::uuid AND ws.id = %s::uuid
            LIMIT 1
            """,
            (workflow_id, actor.tenant_id, signer_id),
        )
        row = await cur.fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Firmante o solicitud no encontrada.")

        wf_status, wf_title, wf_msg, s_name, s_email, s_method, s_status, step_order, token_enc, invite_reg = row
        if wf_status not in ("PENDING", "IN_PROGRESS"):
            raise HTTPException(status_code=409, detail=f"La solicitud está en estado {wf_status}.")
        if s_status not in ("PENDING", "WAITING"):
            raise HTTPException(status_code=409, detail=f"El firmante ya se encuentra en estado {s_status}.")

        raw_token = _decrypt_raw_token(token_enc, settings)
        if not raw_token:
            raw_token = secrets.token_urlsafe(32)
            await conn.execute(
                "UPDATE workflow_signers SET token_hash = %s, token_enc = %s WHERE id = %s::uuid",
                (hash_secret(raw_token), _encrypt_raw_token(raw_token, settings), signer_id),
            )

        if s_status == "PENDING":
            await _send_signer_invitation(
                to_email=s_email,
                signer_name=s_name,
                title=wf_title,
                raw_token=raw_token,
                signature_method=(s_method or "EFIRMA_SAT").upper(),
                settings=settings,
                message=wf_msg,
                invite_to_register=bool(invite_reg),
            )
        else:
            await _send_signer_waiting_notice(
                to_email=s_email,
                signer_name=s_name,
                title=wf_title,
                step_order=int(step_order or 1),
                raw_token=raw_token,
                settings=settings,
                message=wf_msg,
            )

        await record_security_event(
            conn,
            action="WORKFLOW_INVITATION_RESENT",
            scope="TENANT",
            tenant_id=actor.tenant_id,
            actor_user_id=actor.user_id,
            actor_email=actor.email,
            actor_role=actor.role,
            target_type="workflow_signer",
            target_id=signer_id,
            metadata={"workflow_id": workflow_id, "signer_email": s_email, "signer_status": s_status},
        )
        await conn.commit()

    sign_url = f"{settings.frontend_base_url.rstrip('/')}/sign/{raw_token}"
    return {
        "sent": True,
        "workflow_id": workflow_id,
        "signer_id": signer_id,
        "signer_email": s_email,
        "status": s_status,
        "sign_url": sign_url,
    }


@router.get("/v1/workflows/{workflow_id}/signers/{signer_id}/link")
async def get_workflow_signer_link(
    workflow_id: str,
    signer_id: str,
    actor: AuthenticatedActor = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Devuelve la liga única de firma de un firmante pendiente para copiarla manualmente."""
    require_feature(actor.plan, actor.role, "multi_signer", "Flujo Multi-Firmante")
    require_role(can_request_signatures(actor.role, actor.is_superadmin), "solicitar firmas")
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT sw.status, ws.status, ws.signer_email, ws.token_enc
            FROM signing_workflows sw
            JOIN workflow_signers ws ON ws.workflow_id = sw.id
            WHERE sw.id = %s::uuid AND sw.tenant_id = %s::uuid AND ws.id = %s::uuid
            LIMIT 1
            """,
            (workflow_id, actor.tenant_id, signer_id),
        )
        row = await cur.fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Firmante o solicitud no encontrada.")
        wf_status, s_status, s_email, token_enc = row
        if wf_status not in ("PENDING", "IN_PROGRESS") or s_status not in ("PENDING", "WAITING"):
            raise HTTPException(status_code=409, detail="El enlace ya no está activo.")
        raw_token = _decrypt_raw_token(token_enc, settings)
        if not raw_token:
            raw_token = secrets.token_urlsafe(32)
            await conn.execute(
                "UPDATE workflow_signers SET token_hash = %s, token_enc = %s WHERE id = %s::uuid",
                (hash_secret(raw_token), _encrypt_raw_token(raw_token, settings), signer_id),
            )
            await conn.commit()

    return {
        "signer_id": signer_id,
        "signer_email": s_email,
        "sign_url": f"{settings.frontend_base_url.rstrip('/')}/sign/{raw_token}",
    }


async def _get_signer_context_by_token(conn, raw_token: str) -> dict:
    t_hash = hash_secret(raw_token.strip())
    cur = await conn.execute(
        """
        SELECT
            ws.id::text, ws.workflow_id::text, ws.tenant_id::text, ws.step_order,
            ws.group_rule, ws.signer_name, ws.signer_email, ws.expected_rfc,
            ws.signature_method, ws.status, ws.box_json,
            sw.title, sw.document_type, sw.routing_mode, sw.placement_mode,
            sw.status, sw.current_storage_key, sw.target_vault_folder_id::text,
            sw.expires_at, ws.signer_phone, ws.otp_channel, sw.message, ws.signer_capacity
        FROM workflow_signers ws
        JOIN signing_workflows sw ON sw.id = ws.workflow_id
        WHERE ws.token_hash = %s
        """,
        (t_hash,),
    )
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Enlace de firma inválido o ya reemplazado.")
    if row[18] and row[18] < datetime.now(timezone.utc) and row[15] not in ("COMPLETED", "DECLINED"):
        await conn.execute(
            "UPDATE signing_workflows SET status = 'EXPIRED' WHERE id = %s::uuid",
            (row[1],),
        )
        await conn.commit()
        raise HTTPException(status_code=410, detail="La solicitud de firma ha expirado.")

    return {
        "signer_id": row[0],
        "workflow_id": row[1],
        "tenant_id": row[2],
        "step_order": int(row[3]),
        "group_rule": row[4],
        "signer_name": row[5],
        "signer_email": row[6],
        "expected_rfc": row[7],
        "signature_method": row[8],
        "signer_status": row[9],
        "box_json": row[10] if isinstance(row[10], dict) else (json.loads(row[10]) if row[10] else None),
        "title": row[11],
        "document_type": row[12],
        "routing_mode": row[13],
        "placement_mode": row[14],
        "workflow_status": row[15],
        "current_storage_key": row[16],
        "target_vault_folder_id": row[17],
        "expires_at": row[18],
        "signer_phone": row[19],
        "otp_channel": row[20] or "EMAIL",
        "message": row[21],
        "signer_capacity": row[22],
    }


@router.get("/v1/sign/{raw_token}", response_model=WorkflowSignContextResponse)
async def get_sign_context(raw_token: str) -> WorkflowSignContextResponse:
    """Retorna la información pública del documento para el firmante invitado."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        ctx = await _get_signer_context_by_token(conn, raw_token)
        cur_cnt = await conn.execute(
            """
            SELECT
                COUNT(*),
                COUNT(*) FILTER (WHERE status = 'SIGNED')
            FROM workflow_signers
            WHERE workflow_id = %s::uuid
            """,
            (ctx["workflow_id"],),
        )
        cnt_row = await cur_cnt.fetchone()

    return WorkflowSignContextResponse(
        workflow_id=ctx["workflow_id"],
        title=ctx["title"],
        document_type=ctx["document_type"],
        message=ctx.get("message"),
        routing_mode=ctx["routing_mode"],
        workflow_status=ctx["workflow_status"],
        expires_at=ctx["expires_at"],
        signer_id=ctx["signer_id"],
        signer_name=ctx["signer_name"],
        signer_email=ctx["signer_email"],
        signer_phone_masked=mask_phone(ctx.get("signer_phone")),
        otp_channel=ctx.get("otp_channel", "EMAIL"),
        expected_rfc=ctx["expected_rfc"],
        signer_capacity=ctx.get("signer_capacity"),
        signature_method=ctx["signature_method"],
        signer_status=ctx["signer_status"],
        step_order=ctx["step_order"],
        group_rule=ctx["group_rule"],
        total_signers=int(cnt_row[0]),
        signed_count=int(cnt_row[1]),
    )


@router.get("/v1/sign/{raw_token}/pdf")
async def get_sign_pdf(
    raw_token: str,
    settings: Settings = Depends(get_settings),
) -> Response:
    """Sirve el PDF actual para previsualización del firmante invitado."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")
    async with pool.connection() as conn:
        ctx = await _get_signer_context_by_token(conn, raw_token)
    pdf_bytes = await get_storage_provider(settings).read_pdf(ctx["current_storage_key"])
    if pdf_bytes is None:
        raise HTTPException(status_code=404, detail="PDF no encontrado en almacenamiento.")
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{ctx["title"]}.pdf"'},
    )


@router.post("/v1/sign/{raw_token}/otp")
async def request_simple_signature_otp(
    raw_token: str,
    payload: OtpSendRequest | None = None,
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    """Envía un código OTP de 6 dígitos al firmante (permite capturar teléfono si venía en blanco)."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    otp_code = f"{secrets.randbelow(900000) + 100000}"
    otp_hash = hash_secret(otp_code)
    otp_exp = datetime.now(timezone.utc) + timedelta(minutes=10)

    async with pool.connection() as conn:
        ctx = await _get_signer_context_by_token(conn, raw_token)
        if ctx["signer_status"] != "PENDING":
            raise HTTPException(status_code=400, detail="Este enlace no está activo para firmar.")

        otp_channel = (ctx.get("otp_channel") or "EMAIL").upper()
        phone = ctx.get("signer_phone")
        phone_just_added = False
        if otp_channel in ("WHATSAPP", "SMS") and not phone:
            raw_phone = (payload.signer_phone or "").strip() if payload else ""
            digits = "".join(ch for ch in raw_phone if ch.isdigit())
            if len(digits) < 10:
                raise HTTPException(
                    status_code=400,
                    detail=f"Ingresa un número de teléfono válido con +52 para recibir el código por {otp_channel}.",
                )
            phone = raw_phone if raw_phone.startswith("+") else (f"+52{digits}" if len(digits) == 10 else f"+{digits}")
            phone_just_added = True

        await conn.execute(
            """
            UPDATE workflow_signers
            SET otp_code_hash = %s, otp_expires_at = %s, otp_attempts = 0,
                signer_phone = COALESCE(signer_phone, %s)
            WHERE id = %s::uuid
            """,
            (otp_hash, otp_exp, phone, ctx["signer_id"]),
        )
        if phone_just_added and phone:
            cur_cr = await conn.execute(
                "SELECT created_by::text FROM signing_workflows WHERE id = %s::uuid",
                (ctx["workflow_id"],),
            )
            cr_row = await cur_cr.fetchone()
            if cr_row and cr_row[0]:
                await create_in_app_notification(
                    conn,
                    user_id=cr_row[0],
                    tenant_id=ctx["tenant_id"],
                    event_type="SIGNER_PHONE_PROVIDED",
                    title=f"Firmante registró su teléfono: {ctx['title']}",
                    body=f"{ctx['signer_name']} ({ctx['signer_email']}) ingresó {mask_phone(phone)} para recibir su OTP por {otp_channel}.",
                    link_url="/sign",
                )
        await conn.commit()

    if otp_channel in ("WHATSAPP", "SMS"):
        if not phone:
            raise HTTPException(
                status_code=400,
                detail=f"Este paso requiere envío de OTP por {otp_channel}, pero no hay teléfono registrado.",
            )
        msg_id = await send_mobile_otp(
            channel=otp_channel,
            phone=phone,
            signer_name=ctx["signer_name"],
            title=ctx["title"],
            otp_code=otp_code,
            settings=settings,
        )
        async with pool.connection() as conn:
            await conn.execute(
                "UPDATE workflow_signers SET otp_provider_message_id = %s WHERE id = %s::uuid",
                (msg_id, ctx["signer_id"]),
            )
            await conn.commit()
        resp = {
            "status": "sent",
            "message": f"Código OTP enviado por {otp_channel} al número {mask_phone(phone)}.",
            "expires_in_seconds": 600,
            "otp_expires_at": otp_exp.isoformat(),
        }
        if settings.app_env == "development" and not settings.aws_sms_enabled:
            resp["dev_otp"] = otp_code
        return resp

    email_provider = get_email_provider(settings)
    await email_provider.send_email(
        to_email=ctx["signer_email"],
        subject=f"Código de verificación OTP FideSign: {otp_code}",
        html_body=(
            f"<p>Hola {ctx['signer_name']},</p>"
            f"<p>Tu código de verificación OTP para firmar <strong>{ctx['title']}</strong> es:</p>"
            f"<p style='font-size:22px;font-weight:bold;letter-spacing:4px;'>{otp_code}</p>"
            f"<p>Expira en 10 minutos.</p>"
        ),
    )
    resp = {
        "status": "sent",
        "message": f"Código OTP enviado a {ctx['signer_email']}.",
        "expires_in_seconds": 600,
        "otp_expires_at": otp_exp.isoformat(),
    }
    if settings.app_env == "development" and email_provider.provider_name == "console":
        resp["dev_otp"] = otp_code
    return resp


@router.post("/v1/sign/{raw_token}/simple")
async def submit_simple_signature(
    raw_token: str,
    payload: SimpleSignatureSubmitRequest,
    request: Request,
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    """Valida OTP, estampa Firma Electrónica Simple incremental y avanza el flujo."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        ctx = await _get_signer_context_by_token(conn, raw_token)
        if ctx["signer_status"] != "PENDING" or ctx["workflow_status"] in ("DECLINED", "COMPLETED", "EXPIRED"):
            raise HTTPException(status_code=400, detail="No es tu turno o el flujo ya cerró.")
        if ctx["signature_method"] not in ("SIMPLE_SIGNATURE", "SIMPLE_KYC"):
            raise HTTPException(status_code=400, detail="Este paso requiere e.firma SAT.")

        cur_t = await conn.execute(
            "SELECT plan, retention_days, storage_custody_mode, kyc_retention_days FROM tenants WHERE id = %s::uuid",
            (ctx["tenant_id"],),
        )
        t_row = await cur_t.fetchone()
        t_plan = t_row[0] if t_row else "free"
        t_ret = t_row[1] if t_row else 90
        t_custody = (t_row[2] if t_row and len(t_row) > 2 else None) or "FIDESIGN_GCS"
        t_kyc_ret = int(t_row[3]) if t_row and len(t_row) > 3 and t_row[3] is not None else 90

        cur_otp = await conn.execute(
            "SELECT otp_code_hash, otp_expires_at, otp_attempts FROM workflow_signers WHERE id = %s::uuid",
            (ctx["signer_id"],),
        )
        otp_row = await cur_otp.fetchone()
        attempts = int(otp_row[2] or 0) if otp_row else 0
        if attempts >= 5:
            raise HTTPException(
                status_code=429,
                detail="Demasiados intentos fallidos de código OTP. Solicita un nuevo código.",
            )
        if (
            not otp_row
            or not otp_row[0]
            or otp_row[0] != hash_secret(payload.otp_code.strip())
            or (otp_row[1] and otp_row[1] < datetime.now(timezone.utc))
        ):
            new_attempts = attempts + 1
            await conn.execute(
                "UPDATE workflow_signers SET otp_attempts = %s WHERE id = %s::uuid",
                (new_attempts, ctx["signer_id"]),
            )
            await conn.commit()
            raise HTTPException(
                status_code=401,
                detail=f"Código OTP inválido o expirado (intento {new_attempts} de 5).",
            )

        await consume_signature_credit_or_quota(
            tenant_id=ctx["tenant_id"],
            plan_code=t_plan,
            role="SIGNER",
            retention_days=t_ret,
            description=f"Firma Simple en flujo: {ctx['title']}",
            charge=True,
        )

        cur_idx = await conn.execute(
            "SELECT COUNT(*) FROM workflow_signers WHERE workflow_id = %s::uuid AND status = 'SIGNED'",
            (ctx["workflow_id"],),
        )
        signed_idx = int((await cur_idx.fetchone())[0])

        storage = get_storage_provider(settings)
        current_pdf = await storage.read_pdf(ctx["current_storage_key"])
        if current_pdf is None:
            raise HTTPException(status_code=404, detail="PDF no encontrado en almacenamiento.")

        box_cfg = ctx["box_json"]
        if box_cfg:
            page_idx = int(box_cfg.get("page", -1))
            box_tuple = (
                float(box_cfg.get("x1", 36)),
                float(box_cfg.get("y1", 120)),
                float(box_cfg.get("x2", 300)),
                float(box_cfg.get("y2", 195)),
            )
        else:
            page_idx = -1
            box_tuple = _compute_auto_grid_box(signed_idx, is_simple=True)

        effective_name = ctx["signer_name"]
        adjusted_from: str | None = None
        if payload.corrected_signer_name and payload.corrected_signer_name.strip():
            cand = " ".join(payload.corrected_signer_name.strip().split())
            if len([p for p in cand.split(" ") if len(p) >= 2]) < 2:
                raise HTTPException(
                    status_code=400,
                    detail="Ingresa al menos nombre y primer apellido.",
                )
            if cand != effective_name:
                adjusted_from = effective_name
                effective_name = cand

        # Validar KYC (INE / Licencia / Pasaporte + Selfie) si el paso es SIMPLE_KYC
        is_kyc = ctx["signature_method"] == "SIMPLE_KYC"
        kyc_record: dict[str, str | None] | None = None
        if is_kyc:
            id_type = (payload.kyc_id_type or "").strip().upper()
            if id_type not in ("INE", "LICENCIA", "PASAPORTE"):
                raise HTTPException(
                    status_code=400,
                    detail="Selecciona el tipo de identificación oficial (INE, LICENCIA o PASAPORTE).",
                )
            if not payload.kyc_front_b64 or not payload.kyc_selfie_b64:
                raise HTTPException(
                    status_code=400,
                    detail="Debes capturar la fotografía frontal de tu identificación y tu selfie en vivo.",
                )
            if id_type != "PASAPORTE" and not payload.kyc_back_b64:
                raise HTTPException(
                    status_code=400,
                    detail="Para INE o Licencia de conducir debes capturar también el reverso.",
                )

            def _decode_img(b64_str: str) -> bytes:
                raw = b64_str.split(",")[-1].strip()
                try:
                    data = base64.b64decode(raw, validate=True)
                except Exception as exc:
                    raise HTTPException(status_code=400, detail="Imagen KYC inválida.") from exc
                if len(data) < 200 or len(data) > 6 * 1024 * 1024:
                    raise HTTPException(
                        status_code=400,
                        detail="Cada imagen KYC debe pesar entre 200 bytes y 6 MB.",
                    )
                return data

            front_bytes = _decode_img(payload.kyc_front_b64)
            selfie_bytes = _decode_img(payload.kyc_selfie_b64)
            back_bytes = _decode_img(payload.kyc_back_b64) if payload.kyc_back_b64 else None

            front_sha = hashlib.sha256(front_bytes).hexdigest()
            selfie_sha = hashlib.sha256(selfie_bytes).hexdigest()
            back_sha = hashlib.sha256(back_bytes).hexdigest() if back_bytes else None

            store_images = t_custody != "CLIENT_OWN_REPO" and t_kyc_ret > 0
            front_key: str | None = None
            back_key: str | None = None
            selfie_key: str | None = None
            if store_images:
                kyc_storage = get_kyc_storage_provider(settings)
                base_kyc = f"tenants/{ctx['tenant_id']}/kyc/{ctx['workflow_id']}/{ctx['signer_id']}"
                front_key = await kyc_storage.save_pdf(f"{base_kyc}/front.jpg", front_bytes)
                selfie_key = await kyc_storage.save_pdf(f"{base_kyc}/selfie.jpg", selfie_bytes)
                if back_bytes:
                    back_key = await kyc_storage.save_pdf(f"{base_kyc}/back.jpg", back_bytes)

            kyc_record = {
                "id_type": id_type,
                "front_key": front_key,
                "back_key": back_key,
                "selfie_key": selfie_key,
                "front_sha": front_sha,
                "back_sha": back_sha,
                "selfie_sha": selfie_sha,
                "purged_now": None if store_images else "YES",
            }

        val_label = (
            f"OTP + {kyc_record['id_type']} + Selfie"
            if kyc_record
            else f"OTP {ctx.get('otp_channel', 'EMAIL')} + Bitacora"
        )
        wf_verify_url = f"{settings.frontend_base_url.rstrip('/')}/verify/{ctx['workflow_id']}"
        wf_folio = f"FS-{ctx['workflow_id'][:8].upper()}"
        stamped_pdf = stamp_simple_signature_incremental(
            pdf_bytes=current_pdf,
            signer_name=effective_name,
            signer_email=ctx["signer_email"],
            signature_image_b64=payload.signature_image_b64,
            page_index=page_idx,
            box=box_tuple,
            validation_label=val_label,
            verify_url=wf_verify_url,
            folio=wf_folio,
            signer_capacity=ctx.get("signer_capacity"),
        )
        new_sha256 = hashlib.sha256(stamped_pdf).hexdigest()
        await storage.save_pdf(ctx["current_storage_key"], stamped_pdf)

        signer_ip, signer_ua = _extract_client_metadata(request)
        if kyc_record:
            await conn.execute(
                """
                INSERT INTO signer_kyc_evidences (
                    tenant_id, workflow_id, signer_id, id_type,
                    id_front_storage_key, id_back_storage_key, selfie_storage_key,
                    id_front_sha256, id_back_sha256, selfie_sha256,
                    liveness_challenge, signer_ip, signer_user_agent, purged_at
                )
                VALUES (
                    %s::uuid, %s::uuid, %s::uuid, %s,
                    %s, %s, %s,
                    %s, %s, %s,
                    %s, %s, %s, %s
                )
                ON CONFLICT (signer_id) DO UPDATE SET
                    id_type = EXCLUDED.id_type,
                    id_front_storage_key = EXCLUDED.id_front_storage_key,
                    id_back_storage_key = EXCLUDED.id_back_storage_key,
                    selfie_storage_key = EXCLUDED.selfie_storage_key,
                    id_front_sha256 = EXCLUDED.id_front_sha256,
                    id_back_sha256 = EXCLUDED.id_back_sha256,
                    selfie_sha256 = EXCLUDED.selfie_sha256,
                    purged_at = EXCLUDED.purged_at
                """,
                (
                    ctx["tenant_id"],
                    ctx["workflow_id"],
                    ctx["signer_id"],
                    kyc_record["id_type"],
                    kyc_record["front_key"],
                    kyc_record["back_key"],
                    kyc_record["selfie_key"],
                    kyc_record["front_sha"],
                    kyc_record["back_sha"],
                    kyc_record["selfie_sha"],
                    payload.kyc_liveness_note or "CAPTURA_EN_VIVO",
                    signer_ip,
                    signer_ua,
                    datetime.now(timezone.utc) if kyc_record["purged_now"] else None,
                ),
            )
        # Guardar trazo autógrafo en Storage (GCS / local) en lugar de PostgreSQL
        sig_key: str | None = None
        sig_sha: str | None = None
        try:
            raw_sig_b64 = payload.signature_image_b64.split(",")[-1].strip()
            sig_bytes = base64.b64decode(raw_sig_b64, validate=True)
            sig_sha = hashlib.sha256(sig_bytes).hexdigest()
            sig_key = await storage.save_pdf(
                f"tenants/{ctx['tenant_id']}/signatures/{ctx['workflow_id']}/{ctx['signer_id']}.png",
                sig_bytes,
            )
        except Exception:
            sig_key = None

        await conn.execute(
            """
            UPDATE workflow_signers
            SET status = 'SIGNED', signer_name = %s,
                signature_image_b64 = NULL,
                signature_image_key = %s,
                signature_image_sha256 = %s,
                signed_at = NOW(),
                signer_ip = %s, signer_user_agent = %s
            WHERE id = %s::uuid
            """,
            (effective_name, sig_key, sig_sha, signer_ip, signer_ua, ctx["signer_id"]),
        )
        if adjusted_from:
            cur_creator = await conn.execute(
                """
                SELECT u.id::text, u.email, COALESCE(u.full_name, u.email)
                FROM signing_workflows sw
                JOIN users u ON u.id = sw.created_by
                WHERE sw.id = %s::uuid
                """,
                (ctx["workflow_id"],),
            )
            cr = await cur_creator.fetchone()
            if cr and cr[0]:
                await notify_creator_event(
                    conn,
                    user_id=cr[0],
                    user_email=cr[1],
                    user_name=cr[2],
                    tenant_id=ctx["tenant_id"],
                    event_type="SIGNER_NAME_ADJUSTED",
                    notif_title=f"Firmante ajustó su nombre: {ctx['title']}",
                    notif_body=f"{adjusted_from} ({ctx['signer_email']}) corrigió su nombre a '{effective_name}' antes de firmar.",
                    email_subject=f"Un firmante ajustó su nombre en FideSign: {ctx['title']}",
                    email_html=(
                        f"<p>Hola {html.escape(cr[2])},</p>"
                        f"<p>El firmante <strong>{html.escape(adjusted_from)}</strong> ({html.escape(ctx['signer_email'])}) "
                        f"ajustó su nombre a <strong>{html.escape(effective_name)}</strong> al firmar "
                        f"<strong>{html.escape(ctx['title'])}</strong>.</p>"
                    ),
                    settings=settings,
                    doc_title=ctx["title"],
                )
        await conn.execute(
            "UPDATE signing_workflows SET current_sha256 = %s WHERE id = %s::uuid",
            (new_sha256, ctx["workflow_id"]),
        )
        await _advance_workflow_after_signature(
            conn,
            workflow_id=ctx["workflow_id"],
            signed_signer_id=ctx["signer_id"],
            step_order=ctx["step_order"],
            group_rule=ctx["group_rule"],
            tenant_id=ctx["tenant_id"],
            title=ctx["title"],
            target_vault_folder_id=ctx["target_vault_folder_id"],
            new_pdf_bytes=stamped_pdf,
            new_sha256=new_sha256,
            settings=settings,
        )
        await conn.commit()

    return {"status": "signed", "sha256": new_sha256}


@router.post("/v1/sign/{raw_token}/efirma/prepare", response_model=WorkflowEfirmaPrepareResponse)
async def prepare_workflow_efirma(
    raw_token: str,
    cer_file: UploadFile = File(...),
    settings: Settings = Depends(get_settings),
) -> WorkflowEfirmaPrepareResponse:
    """Prepara la firma PAdES incremental con e.firma SAT para un participante en turno."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    cer_bytes = await cer_file.read()
    cert_result = await validate_sat_certificate(cer_bytes, settings)
    if not cert_result.valid:
        raise HTTPException(
            status_code=422,
            detail=f"Certificado rechazado ({cert_result.ocsp_status}): {cert_result.detail or ''}",
        )

    async with pool.connection() as conn:
        ctx = await _get_signer_context_by_token(conn, raw_token)
        if ctx["signer_status"] != "PENDING" or ctx["workflow_status"] in ("DECLINED", "COMPLETED", "EXPIRED"):
            raise HTTPException(status_code=400, detail="No es tu turno o el flujo ya cerró.")
        if ctx["signature_method"] != "EFIRMA_SAT":
            raise HTTPException(status_code=400, detail="Este paso requiere Firma Simple.")
        if ctx["expected_rfc"] and cert_result.rfc.upper() != ctx["expected_rfc"].upper():
            raise HTTPException(
                status_code=403,
                detail=f"Este turno corresponde al RFC {ctx['expected_rfc']}, no a {cert_result.rfc}.",
            )

        cur_idx = await conn.execute(
            "SELECT COUNT(*) FROM workflow_signers WHERE workflow_id = %s::uuid AND status = 'SIGNED'",
            (ctx["workflow_id"],),
        )
        signed_idx = int((await cur_idx.fetchone())[0])

    current_pdf = await get_storage_provider(settings).read_pdf(ctx["current_storage_key"])
    if current_pdf is None:
        raise HTTPException(status_code=404, detail="PDF no encontrado en almacenamiento.")
    box_cfg = ctx["box_json"]
    if box_cfg:
        page_idx = int(box_cfg.get("page", -1))
        box_tuple = (
            float(box_cfg.get("x1", 36)),
            float(box_cfg.get("y1", 36)),
            float(box_cfg.get("x2", 380)),
            float(box_cfg.get("y2", 108)),
        )
    else:
        page_idx = -1
        box_tuple = _compute_auto_grid_box(signed_idx, is_simple=False)

    session_id, signed_attrs_der, doc_digest = await prepare_pades_signing(
        pdf_bytes=current_pdf,
        cer_bytes=cer_bytes,
        filename=f"{ctx['title']}.pdf",
        settings=settings,
        tenant_id=ctx["tenant_id"],
        signer_name=cert_result.nombre_titular,
        signer_rfc=cert_result.rfc,
        issuer_name=cert_result.issuer_name,
        authority_type=cert_result.authority_type,
        cert_serial_hex=cert_result.serial_number_hex,
        ocsp_status=cert_result.ocsp_status,
        validation_source=cert_result.validation_source,
        cert_valid_from=cert_result.valid_from,
        document_type=ctx["document_type"],
        sig_page=page_idx,
        sig_box=box_tuple,
        signer_capacity=ctx.get("signer_capacity"),
    )

    return WorkflowEfirmaPrepareResponse(
        session_id=session_id,
        signed_attrs_base64=base64.b64encode(signed_attrs_der).decode("ascii"),
        document_digest_base64=base64.b64encode(doc_digest).decode("ascii"),
    )


@router.post("/v1/sign/{raw_token}/efirma/finalize")
async def finalize_workflow_efirma(
    raw_token: str,
    payload: WorkflowEfirmaFinalizeRequest,
    request: Request,
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    """Finaliza la firma PAdES incremental del firmante y avanza el flujo multi-firmante."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    sig_bytes = base64.b64decode(payload.signature_base64)
    pdf_bytes, _filename, new_sha256, verification_uuid = await finalize_pades_signing(
        session_id=payload.session_id,
        signature_bytes=sig_bytes,
        settings=settings,
    )

    async with pool.connection() as conn:
        ctx = await _get_signer_context_by_token(conn, raw_token)
        cur_t = await conn.execute(
            "SELECT plan, retention_days FROM tenants WHERE id = %s::uuid",
            (ctx["tenant_id"],),
        )
        t_row = await cur_t.fetchone()
        t_plan = t_row[0] if t_row else "free"
        t_ret = t_row[1] if t_row else 90

        await consume_signature_credit_or_quota(
            tenant_id=ctx["tenant_id"],
            plan_code=t_plan,
            role="SIGNER",
            retention_days=t_ret,
            description=f"Firma e.firma en flujo: {ctx['title']}",
            charge=True,
        )

        storage = get_storage_provider(settings)
        await storage.save_pdf(ctx["current_storage_key"], pdf_bytes)

        signer_ip, signer_ua = _extract_client_metadata(request)
        await conn.execute(
            """
            UPDATE workflow_signers
            SET status = 'SIGNED', signed_at = NOW(), verification_uuid = %s::uuid,
                signer_ip = %s, signer_user_agent = %s
            WHERE id = %s::uuid
            """,
            (verification_uuid, signer_ip, signer_ua, ctx["signer_id"]),
        )
        await conn.execute(
            "UPDATE signing_workflows SET current_sha256 = %s WHERE id = %s::uuid",
            (new_sha256, ctx["workflow_id"]),
        )
        await _advance_workflow_after_signature(
            conn,
            workflow_id=ctx["workflow_id"],
            signed_signer_id=ctx["signer_id"],
            step_order=ctx["step_order"],
            group_rule=ctx["group_rule"],
            tenant_id=ctx["tenant_id"],
            title=ctx["title"],
            target_vault_folder_id=ctx["target_vault_folder_id"],
            new_pdf_bytes=pdf_bytes,
            new_sha256=new_sha256,
            settings=settings,
        )
        await conn.commit()

    return {"status": "signed", "verification_uuid": verification_uuid, "sha256": new_sha256}


@router.post("/v1/sign/{raw_token}/decline")
async def decline_workflow_signature(
    raw_token: str,
    payload: WorkflowDeclineRequest,
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    """Rechaza el documento; cancela el flujo salvo en grupos ANY_ONE con otros firmantes vivos."""
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    async with pool.connection() as conn:
        ctx = await _get_signer_context_by_token(conn, raw_token)
        if ctx["signer_status"] != "PENDING":
            raise HTTPException(status_code=400, detail="Este enlace ya no está activo.")

        await conn.execute(
            """
            UPDATE workflow_signers
            SET status = 'DECLINED', decline_reason = %s
            WHERE id = %s::uuid
            """,
            (payload.reason, ctx["signer_id"]),
        )

        cancel_workflow = True
        if ctx["group_rule"] == "ANY_ONE":
            cur_alive = await conn.execute(
                """
                SELECT COUNT(*)
                FROM workflow_signers
                WHERE workflow_id = %s::uuid
                  AND step_order = %s
                  AND id != %s::uuid
                  AND status IN ('PENDING', 'WAITING', 'SIGNED')
                """,
                (ctx["workflow_id"], ctx["step_order"], ctx["signer_id"]),
            )
            if int((await cur_alive.fetchone())[0]) > 0:
                cancel_workflow = False

        if cancel_workflow:
            await conn.execute(
                "UPDATE signing_workflows SET status = 'DECLINED' WHERE id = %s::uuid",
                (ctx["workflow_id"],),
            )
            cur_creator = await conn.execute(
                """
                SELECT u.id::text, u.email, COALESCE(u.full_name, u.email)
                FROM signing_workflows sw
                JOIN users u ON u.id = sw.created_by
                WHERE sw.id = %s::uuid
                """,
                (ctx["workflow_id"],),
            )
            creator_row = await cur_creator.fetchone()
            if creator_row and creator_row[0]:
                reason_txt = html.escape(payload.reason) if payload.reason else "Sin motivo especificado"
                await notify_creator_event(
                    conn,
                    user_id=creator_row[0],
                    user_email=creator_row[1],
                    user_name=creator_row[2],
                    tenant_id=ctx["tenant_id"],
                    event_type="WORKFLOW_DECLINED",
                    notif_title=f"Solicitud rechazada: {ctx['title']}",
                    notif_body=f"{ctx['signer_name']} ({ctx['signer_email']}) rechazó firmar. Motivo: {payload.reason or 'Sin motivo especificado'}.",
                    email_subject=f"Solicitud rechazada en FideSign: {ctx['title']}",
                    email_html=(
                        f"<p>Hola {html.escape(creator_row[2])},</p>"
                        f"<p><strong>{html.escape(ctx['signer_name'])}</strong> ({html.escape(ctx['signer_email'])}) "
                        f"rechazó firmar el documento <strong>{html.escape(ctx['title'])}</strong>.</p>"
                        f"<p><strong>Motivo:</strong> {reason_txt}</p>"
                    ),
                    settings=settings,
                    doc_title=ctx["title"],
                )

        await conn.commit()

    return {"status": "declined", "workflow_cancelled": str(cancel_workflow).lower()}
