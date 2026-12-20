"""Schemas for universal PDF signature inspection (/v1/verify/inspect)."""

from datetime import datetime
from pydantic import BaseModel

from app.schemas.signing import CertificateValidateResponse


class TimestampInfo(BaseModel):
    """Información de sello de tiempo RFC 3161 / DocTimeStamp (NOM-151)."""

    present: bool = False
    timestamp_dt: datetime | None = None
    tsa_name: str | None = None
    valid: bool | None = None


class InspectedSignature(BaseModel):
    """Detalle de una firma PAdES/CMS encontrada dentro de un PDF."""

    field_name: str
    intact: bool
    cryptographically_valid: bool
    covers_whole_document: bool
    digest_algorithm: str = "sha256"
    legacy_algorithm: bool = False
    trust_status: str = "UNVERIFIED_CHAIN"  # TRUSTED_OFFICIAL_MX | UNVERIFIED_CHAIN | SELF_SIGNED
    signed_at: datetime | None = None
    timestamp: TimestampInfo = TimestampInfo()
    certificate: CertificateValidateResponse


class VerifyInspectResponse(BaseModel):
    """Respuesta del validador universal de PDFs firmados."""

    filename: str
    pdf_sha256_hex: str
    signed: bool
    signature_count: int
    all_intact: bool
    nom151_attachments: list[str] = []
    signatures: list[InspectedSignature]


class EvidenceSignatureItem(BaseModel):
    """Registro de firma almacenado para la Página de Evidencias."""

    signer_rfc: str
    signer_name: str
    issuer_name: str | None = None
    authority_type: str | None = None
    cert_serial_hex: str
    ocsp_status: str
    validation_source: str
    tsa_applied: bool
    signed_at: datetime


class EvidenceEventItem(BaseModel):
    """Evento inmutable de la bitácora append-only con hashes encadenados."""

    event_type: str
    actor_ref: str
    metadata: dict = {}
    prev_event_hash: str
    event_hash: str
    occurred_at: datetime


class EvidencePageResponse(BaseModel):
    """Respuesta pública de la Página de Evidencias (/v1/verify/{uuid})."""

    document_id: str
    verification_uuid: str
    title: str
    document_type: str
    assurance_level: str
    status: str
    original_sha256: str
    signed_sha256: str | None = None
    declared_celebration_at: datetime | None = None
    effective_at: datetime | None = None
    signed_at: datetime | None = None
    created_at: datetime
    signatures: list[EvidenceSignatureItem] = []
    events: list[EvidenceEventItem] = []
