"""Schemas for service health checks."""

from pydantic import BaseModel


class HealthResponse(BaseModel):
    """Respuesta del endpoint de salud del servicio."""

    status: str
    service: str
    version: str
    environment: str
    tsa_enabled: bool
