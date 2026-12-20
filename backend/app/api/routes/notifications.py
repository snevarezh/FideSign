"""Endpoints for In-App Notifications and User Notification Preferences."""

from __future__ import annotations

from datetime import datetime
from pydantic import BaseModel, Field
from fastapi import APIRouter, Depends, HTTPException

from app.db.database import get_db_pool
from app.services.auth import AuthenticatedActor, get_current_user
from app.services.notifications import get_user_notification_prefs

router = APIRouter(tags=["notifications"])


class NotificationItem(BaseModel):
    id: str
    event_type: str
    title: str
    body: str
    link_url: str | None = None
    is_read: bool
    created_at: datetime


class NotificationListResponse(BaseModel):
    unread_count: int
    items: list[NotificationItem]


class MarkReadRequest(BaseModel):
    notification_id: str | None = None  # None = marcar todas como leídas


class NotificationPrefsPayload(BaseModel):
    disable_all_external: bool = False
    email_on_completed: bool = True
    email_on_declined: bool = True
    email_on_name_adjusted: bool = True
    mobile_on_completed_channel: str = Field(default="NONE")  # NONE | WHATSAPP | SMS
    notify_phone: str | None = Field(default=None, max_length=32)


def _require_real_user(actor: AuthenticatedActor) -> str:
    if actor.user_id.startswith("apikey:"):
        raise HTTPException(status_code=403, detail="Solo disponible para sesiones de usuario.")
    return actor.user_id


@router.get("/v1/notifications", response_model=NotificationListResponse)
async def list_notifications(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> NotificationListResponse:
    uid = _require_real_user(actor)
    pool = get_db_pool()
    if pool is None:
        return NotificationListResponse(unread_count=0, items=[])

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT id::text, event_type, title, body, link_url, is_read, created_at
            FROM user_notifications
            WHERE user_id = %s::uuid
            ORDER BY created_at DESC
            LIMIT 30
            """,
            (uid,),
        )
        rows = await cur.fetchall()
        cur_cnt = await conn.execute(
            "SELECT COUNT(*) FROM user_notifications WHERE user_id = %s::uuid AND is_read = FALSE",
            (uid,),
        )
        unread = int((await cur_cnt.fetchone())[0])

    return NotificationListResponse(
        unread_count=unread,
        items=[
            NotificationItem(
                id=r[0],
                event_type=r[1],
                title=r[2],
                body=r[3],
                link_url=r[4],
                is_read=bool(r[5]),
                created_at=r[6],
            )
            for r in rows
        ],
    )


@router.post("/v1/notifications/read")
async def mark_notifications_read(
    payload: MarkReadRequest,
    actor: AuthenticatedActor = Depends(get_current_user),
) -> dict[str, str]:
    uid = _require_real_user(actor)
    pool = get_db_pool()
    if pool is None:
        return {"status": "ok"}

    async with pool.connection() as conn:
        if payload.notification_id:
            await conn.execute(
                "UPDATE user_notifications SET is_read = TRUE WHERE id = %s::uuid AND user_id = %s::uuid",
                (payload.notification_id, uid),
            )
        else:
            await conn.execute(
                "UPDATE user_notifications SET is_read = TRUE WHERE user_id = %s::uuid AND is_read = FALSE",
                (uid,),
            )
        await conn.commit()
    return {"status": "ok"}


@router.get("/v1/notifications/preferences", response_model=NotificationPrefsPayload)
async def get_notification_preferences(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> NotificationPrefsPayload:
    uid = _require_real_user(actor)
    pool = get_db_pool()
    if pool is None:
        return NotificationPrefsPayload()
    async with pool.connection() as conn:
        prefs = await get_user_notification_prefs(conn, uid)
    return NotificationPrefsPayload(
        disable_all_external=prefs.disable_all_external,
        email_on_completed=prefs.email_on_completed,
        email_on_declined=prefs.email_on_declined,
        email_on_name_adjusted=prefs.email_on_name_adjusted,
        mobile_on_completed_channel=prefs.mobile_on_completed_channel,
        notify_phone=prefs.notify_phone,
    )


@router.put("/v1/notifications/preferences", response_model=NotificationPrefsPayload)
async def update_notification_preferences(
    payload: NotificationPrefsPayload,
    actor: AuthenticatedActor = Depends(get_current_user),
) -> NotificationPrefsPayload:
    uid = _require_real_user(actor)
    pool = get_db_pool()
    if pool is None:
        raise HTTPException(status_code=503, detail="Base de datos no disponible.")

    channel = payload.mobile_on_completed_channel.upper()
    if channel not in ("NONE", "WHATSAPP", "SMS"):
        raise HTTPException(status_code=400, detail="Canal móvil inválido.")
    phone = payload.notify_phone.strip() if payload.notify_phone and payload.notify_phone.strip() else None
    if channel in ("WHATSAPP", "SMS") and not phone and not payload.disable_all_external:
        raise HTTPException(status_code=400, detail="Ingresa un teléfono con +52 para avisos por WhatsApp/SMS.")

    async with pool.connection() as conn:
        await conn.execute(
            """
            INSERT INTO user_notification_preferences (
                user_id, disable_all_external, email_on_completed, email_on_declined,
                email_on_name_adjusted, mobile_on_completed_channel, notify_phone, updated_at
            )
            VALUES (%s::uuid, %s, %s, %s, %s, %s, %s, NOW())
            ON CONFLICT (user_id) DO UPDATE SET
                disable_all_external = EXCLUDED.disable_all_external,
                email_on_completed = EXCLUDED.email_on_completed,
                email_on_declined = EXCLUDED.email_on_declined,
                email_on_name_adjusted = EXCLUDED.email_on_name_adjusted,
                mobile_on_completed_channel = EXCLUDED.mobile_on_completed_channel,
                notify_phone = EXCLUDED.notify_phone,
                updated_at = NOW()
            """,
            (
                uid,
                payload.disable_all_external,
                payload.email_on_completed,
                payload.email_on_declined,
                payload.email_on_name_adjusted,
                channel,
                phone,
            ),
        )
        await conn.commit()

    return NotificationPrefsPayload(
        disable_all_external=payload.disable_all_external,
        email_on_completed=payload.email_on_completed,
        email_on_declined=payload.email_on_declined,
        email_on_name_adjusted=payload.email_on_name_adjusted,
        mobile_on_completed_channel=channel,
        notify_phone=phone,
    )
