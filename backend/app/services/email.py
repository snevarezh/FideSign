"""Decoupled EmailProvider interface (Console/Mailpit for DEV, Amazon SES SMTP for PRD)."""

from __future__ import annotations

import asyncio
import logging
import re
import smtplib
from abc import ABC, abstractmethod
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid

from app.core.config import Settings

logger = logging.getLogger("fidesign.email")


class EmailProvider(ABC):
    """Interfaz abstracta para envío de correo transaccional."""

    @property
    @abstractmethod
    def provider_name(self) -> str:
        """Identificador del proveedor."""

    @abstractmethod
    async def send_email(
        self,
        to_email: str,
        subject: str,
        html_body: str,
        attachments: list[tuple[str, bytes]] | None = None,
    ) -> None:
        """Envía un correo HTML de forma asíncrona (con adjuntos PDF opcionales)."""


class ConsoleEmailProvider(EmailProvider):
    """Proveedor para desarrollo sin servidor SMTP: registra el enlace en consola."""

    @property
    def provider_name(self) -> str:
        return "console"

    async def send_email(
        self,
        to_email: str,
        subject: str,
        html_body: str,
        attachments: list[tuple[str, bytes]] | None = None,
    ) -> None:
        att_info = f" | Attachments={len(attachments)}" if attachments else ""
        logger.info("[DEV EMAIL] To=%s | Subject=%s%s | Body=%s", to_email, subject, att_info, html_body)
        print(f"[DEV EMAIL] To={to_email} | Subject={subject}{att_info}\n{html_body}\n", flush=True)


class SmtpEmailProvider(EmailProvider):
    """Proveedor SMTP estándar compatible con Mailpit (DEV) y Amazon SES SMTP (PRD)."""

    def __init__(self, settings: Settings) -> None:
        self._host = settings.smtp_host
        self._port = settings.smtp_port
        self._username = settings.smtp_username
        self._password = settings.smtp_password
        self._from_email = settings.smtp_from_email
        self._use_tls = settings.smtp_use_tls

    @property
    def provider_name(self) -> str:
        return "smtp"

    def _send_sync(
        self,
        to_email: str,
        subject: str,
        html_body: str,
        attachments: list[tuple[str, bytes]] | None = None,
    ) -> None:
        msg = EmailMessage()
        from_header = (
            self._from_email
            if "<" in self._from_email
            else formataddr(("FideSign", self._from_email))
        )
        from_domain = self._from_email.split("@")[-1].rstrip(">").strip() or "fidesign.mx"

        msg["From"] = from_header
        msg["To"] = to_email
        msg["Subject"] = subject
        msg["Date"] = formatdate(localtime=True)
        msg["Message-ID"] = make_msgid(domain=from_domain)

        plain_text = re.sub(r"<[^>]+>", " ", html_body)
        plain_text = re.sub(r"\s+", " ", plain_text).strip()
        msg.set_content(plain_text or "Notificación de FideSign.")

        full_html = (
            html_body
            if "<html" in html_body.lower()
            else f'<!DOCTYPE html><html lang="es"><body style="font-family:Arial,sans-serif;color:#0f172a;">{html_body}</body></html>'
        )
        msg.add_alternative(full_html, subtype="html")

        for filename, data in attachments or []:
            msg.add_attachment(
                data,
                maintype="application",
                subtype="pdf",
                filename=filename,
            )

        with smtplib.SMTP(self._host, self._port, timeout=10) as server:
            if self._use_tls:
                server.starttls()
            if self._username and self._password:
                server.login(self._username, self._password)
            server.send_message(msg)

    async def send_email(
        self,
        to_email: str,
        subject: str,
        html_body: str,
        attachments: list[tuple[str, bytes]] | None = None,
    ) -> None:
        await asyncio.to_thread(self._send_sync, to_email, subject, html_body, attachments)


def get_email_provider(settings: Settings) -> EmailProvider:
    """Fábrica de proveedor de correo según configuración."""
    if settings.email_provider == "smtp":
        return SmtpEmailProvider(settings)
    return ConsoleEmailProvider()
