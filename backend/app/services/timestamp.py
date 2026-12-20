"""TimestampProvider interface and RFC 3161 adapter (v1 technical TSA & Phase 2 NOM-151 PSC)."""

from __future__ import annotations

from abc import ABC, abstractmethod

from pyhanko.sign import timestamps

from app.core.config import Settings


class TimestampProvider(ABC):
    """Interfaz abstracta para proveedores de estampado de tiempo (TSA / NOM-151).

    Permite operar con TSA técnico RFC 3161 en v1 (sin presunción NOM-151)
    y conmutar por configuración a un PSC acreditado en Fase 2/3.
    """

    @property
    @abstractmethod
    def provider_name(self) -> str:
        """Identificador legible del proveedor de sellado de tiempo."""

    @abstractmethod
    def get_pyhanko_timestamper(self) -> timestamps.TimeStamper | None:
        """Retorna un TimeStamper compatible con pyHanko o None si está deshabilitado."""


class DisabledTimestampProvider(TimestampProvider):
    """Implementación por defecto cuando TSA_ENABLED=false."""

    @property
    def provider_name(self) -> str:
        return "disabled"

    def get_pyhanko_timestamper(self) -> timestamps.TimeStamper | None:
        return None


class Rfc3161TimestampProvider(TimestampProvider):
    """Adaptador estándar RFC 3161 sobre HTTP/HTTPS (compatible con TSA técnico o PSC)."""

    def __init__(self, tsa_url: str, timeout: int = 8) -> None:
        self._tsa_url = tsa_url
        self._timeout = timeout

    @property
    def provider_name(self) -> str:
        return "rfc3161"

    def get_pyhanko_timestamper(self) -> timestamps.TimeStamper:
        return timestamps.HTTPTimeStamper(
            url=self._tsa_url,
            https=self._tsa_url.lower().startswith("https://"),
            timeout=self._timeout,
        )


def get_timestamp_provider(settings: Settings) -> TimestampProvider:
    """Fábrica de proveedor de estampado de tiempo según configuración."""
    if settings.tsa_enabled and settings.tsa_url:
        return Rfc3161TimestampProvider(settings.tsa_url)
    return DisabledTimestampProvider()
