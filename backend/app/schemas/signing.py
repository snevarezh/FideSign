"""Schemas for certificate validation and two-step PAdES signing."""

from datetime import datetime
from pydantic import BaseModel


class CertificateValidateRequest(BaseModel):
    """Solicitud para validar un certificado .cer (X.509 DER) en Base64."""

    certificate_der_base64: str


class CertificateValidateResponse(BaseModel):
    """Resultado de la validación de certificado contra OCSP/CRL (SAT / SE / PSC)."""

    valid: bool
    ocsp_status: str
    validation_source: str
    rfc: str
    nombre_titular: str
    issuer_name: str = "Desconocido"
    authority_type: str = "SAT"
    serial_number_hex: str
    valid_from: datetime
    valid_to: datetime
    detail: str | None = None


class DocumentPrepareResponse(BaseModel):
    """Respuesta del paso 1: contenedor PAdES preparado y SignedAttributes a firmar en cliente."""

    session_id: str
    signed_attrs_base64: str
    document_digest_hex: str
    certificate: CertificateValidateResponse


class DocumentFinalizeRequest(BaseModel):
    """Solicitud del paso 2: firma generada en el navegador sobre signed_attrs."""

    session_id: str
    signature_base64: str
