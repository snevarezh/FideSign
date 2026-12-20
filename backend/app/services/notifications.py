"""In-app notifications and user notification preferences service."""

from __future__ import annotations

import html
import logging
from dataclasses import dataclass

from app.core.config import Settings
from app.services.email import get_email_provider
from app.services.otp_delivery import send_mobile_otp

logger = logging.getLogger("fidesign.notifications")


@dataclass
class UserNotificationPrefs:
    disable_all_external: bool = False
    email_on_completed: bool = True
    email_on_declined: bool = True
    email_on_name_adjusted: bool = True
    mobile_on_completed_channel: str = "NONE"  # NONE | WHATSAPP | SMS
    notify_phone: str | None = None


async def get_user_notification_prefs(conn, user_id: str) -> UserNotificationPrefs:
    cur = await conn.execute(
        """
        SELECT disable_all_external, email_on_completed, email_on_declined,
               email_on_name_adjusted, mobile_on_completed_channel, notify_phone
        FROM user_notification_preferences
        WHERE user_id = %s::uuid
        """,
        (user_id,),
    )
    row = await cur.fetchone()
    if row is None:
        return UserNotificationPrefs()
    return UserNotificationPrefs(
        disable_all_external=bool(row[0]),
        email_on_completed=bool(row[1]),
        email_on_declined=bool(row[2]),
        email_on_name_adjusted=bool(row[3]),
        mobile_on_completed_channel=(row[4] or "NONE").upper(),
        notify_phone=row[5],
    )


async def create_in_app_notification(
    conn,
    *,
    user_id: str,
    tenant_id: str,
    event_type: str,
    title: str,
    body: str,
    link_url: str | None = "/sign",
) -> None:
    await conn.execute(
        """
        INSERT INTO user_notifications (user_id, tenant_id, event_type, title, body, link_url)
        VALUES (%s::uuid, %s::uuid, %s, %s, %s, %s)
        """,
        (user_id, tenant_id, event_type, title[:200], body, link_url),
    )


async def notify_creator_event(
    conn,
    *,
    user_id: str,
    user_email: str,
    user_name: str,
    tenant_id: str,
    event_type: str,  # WORKFLOW_COMPLETED | WORKFLOW_DECLINED | SIGNER_NAME_ADJUSTED
    notif_title: str,
    notif_body: str,
    email_subject: str,
    email_html: str,
    settings: Settings,
    attachments: list[tuple[str, bytes]] | None = None,
    skip_email: bool = False,
    doc_title: str = "",
) -> None:
    """Registra notificación in-app siempre y respeta preferencias para correo / WhatsApp / SMS."""
    await create_in_app_notification(
        conn,
        user_id=user_id,
        tenant_id=tenant_id,
        event_type=event_type,
        title=notif_title,
        body=notif_body,
        link_url="/sign",
    )

    prefs = await get_user_notification_prefs(conn, user_id)
    if prefs.disable_all_external:
        return

    should_email = (
        (event_type == "WORKFLOW_COMPLETED" and prefs.email_on_completed)
        or (event_type == "WORKFLOW_DECLINED" and prefs.email_on_declined)
        or (event_type == "SIGNER_NAME_ADJUSTED" and prefs.email_on_name_adjusted)
    )
    if should_email and not skip_email and user_email:
        try:
            await get_email_provider(settings).send_email(
                to_email=user_email,
                subject=email_subject,
                html_body=email_html,
                attachments=attachments,
            )
        except Exception as exc:
            logger.warning("Fallo correo de notificación a %s: %s", user_email, exc)

    # WhatsApp / SMS aplica únicamente al concluirse la firma de un documento
    if (
        event_type == "WORKFLOW_COMPLETED"
        and prefs.mobile_on_completed_channel in ("WHATSAPP", "SMS")
        and prefs.notify_phone
    ):
        try:
            await send_mobile_otp(
                channel=prefs.mobile_on_completed_channel,
                phone=prefs.notify_phone,
                signer_name=user_name or user_email,
                title=doc_title or notif_title,
                otp_code="LISTO",
                settings=settings,
            )
        except Exception as exc:
            logger.warning(
                "Fallo aviso móvil (%s) a %s: %s",
                prefs.mobile_on_completed_channel,
                prefs.notify_phone,
                exc,
            )


def safe_html(text: str) -> str:
    return html.escape(text)
