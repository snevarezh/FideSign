"""Decoupled OTP delivery for secondary-device verification (Meta WhatsApp Cloud API / AWS End User Messaging)."""

from __future__ import annotations

import json
import logging
from uuid import uuid4

import httpx

from app.core.config import Settings

logger = logging.getLogger(__name__)


def mask_phone(phone: str | None) -> str | None:
    """Enmascara un número telefónico dejando visibles solo los últimos 4 dígitos."""
    if not phone:
        return None
    digits = "".join(ch for ch in phone if ch.isdigit())
    if len(digits) <= 4:
        return phone
    return f"***{digits[-4:]}"


async def _send_meta_whatsapp_otp(
    *,
    phone: str,
    otp_code: str,
    settings: Settings,
) -> str:
    """Envía plantilla de Autenticación (OTP) vía Meta WhatsApp Cloud API."""
    if not settings.meta_whatsapp_phone_number_id or not settings.meta_whatsapp_access_token:
        raise RuntimeError("Faltan META_WHATSAPP_PHONE_NUMBER_ID o META_WHATSAPP_ACCESS_TOKEN")

    url = (
        f"https://graph.facebook.com/{settings.meta_whatsapp_api_version}/"
        f"{settings.meta_whatsapp_phone_number_id}/messages"
    )
    payload = {
        "messaging_product": "whatsapp",
        "to": phone.lstrip("+"),
        "type": "template",
        "template": {
            "name": settings.meta_whatsapp_template_name,
            "language": {"code": settings.meta_whatsapp_template_lang},
            "components": [
                {
                    "type": "body",
                    "parameters": [{"type": "text", "text": otp_code}],
                },
                {
                    "type": "button",
                    "sub_type": "url",
                    "index": "0",
                    "parameters": [{"type": "text", "text": otp_code}],
                },
            ],
        },
    }
    headers = {
        "Authorization": f"Bearer {settings.meta_whatsapp_access_token}",
        "Content-Type": "application/json",
    }

    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.post(url, json=payload, headers=headers)

    if resp.status_code >= 400:
        raise RuntimeError(f"Meta WhatsApp API {resp.status_code}: {resp.text[:300]}")

    data = resp.json()
    messages = data.get("messages") or []
    if messages and isinstance(messages[0], dict) and messages[0].get("id"):
        return str(messages[0]["id"])
    return f"meta-wa-{uuid4().hex[:10]}"


async def send_mobile_otp(
    *,
    channel: str,
    phone: str,
    signer_name: str,
    title: str,
    otp_code: str,
    settings: Settings,
) -> str:
    """Envía un código OTP por WHATSAPP (Meta directo o AWS) o SMS (AWS), o modo consola si no está activo."""
    norm_channel = channel.upper()

    if norm_channel == "WHATSAPP" and settings.meta_whatsapp_enabled:
        try:
            return await _send_meta_whatsapp_otp(phone=phone, otp_code=otp_code, settings=settings)
        except Exception as exc:
            logger.warning("Fallo envío Meta WhatsApp a %s: %s", phone, exc)
            raise RuntimeError(f"No se pudo enviar el código por WHATSAPP: {exc}") from exc

    if not settings.aws_sms_enabled:
        msg_id = f"dev-{norm_channel.lower()}-{uuid4().hex[:10]}"
        logger.info(
            "[DEV OTP %s] Para=%s (%s) | Doc='%s' | Código=%s | msg_id=%s",
            norm_channel,
            phone,
            signer_name,
            title,
            otp_code,
            msg_id,
        )
        return msg_id

    try:
        import boto3  # type: ignore

        if norm_channel == "WHATSAPP":
            if not settings.aws_whatsapp_origination_id:
                raise RuntimeError("Falta AWS_WHATSAPP_ORIGINATION_ID")
            client = boto3.client("socialmessaging", region_name=settings.aws_region)
            meta_payload = {
                "messaging_product": "whatsapp",
                "to": phone.lstrip("+"),
                "type": "template",
                "template": {
                    "name": settings.aws_whatsapp_template_name,
                    "language": {"code": "es_MX"},
                    "components": [
                        {
                            "type": "body",
                            "parameters": [{"type": "text", "text": otp_code}],
                        }
                    ],
                },
            }
            resp = client.send_whatsapp_message(
                originationPhoneNumberId=settings.aws_whatsapp_origination_id,
                message=json.dumps(meta_payload).encode("utf-8"),
                metaApiVersion="v20.0",
            )
            return str(resp.get("messageId") or f"aws-wa-{uuid4().hex[:10]}")

        # SMS vía AWS End User Messaging (pinpoint-sms-voice-v2)
        client = boto3.client("pinpoint-sms-voice-v2", region_name=settings.aws_region)
        kwargs: dict = {
            "DestinationPhoneNumber": phone,
            "MessageBody": f"FideSign: tu codigo de firma para '{title[:40]}' es {otp_code}. Valido 15 min.",
            "MessageType": "TRANSACTIONAL",
        }
        if settings.aws_sms_origination_number:
            kwargs["OriginationIdentity"] = settings.aws_sms_origination_number
        resp = client.send_text_message(**kwargs)
        return str(resp.get("MessageId") or f"aws-sms-{uuid4().hex[:10]}")
    except Exception as exc:
        logger.warning("Fallo envío AWS %s a %s: %s", norm_channel, phone, exc)
        raise RuntimeError(f"No se pudo enviar el código por {norm_channel}: {exc}") from exc
