"""Schemas for Multi-Signer Workflows (fidesign-core + Approvals-style UX)."""

from datetime import datetime
from pydantic import BaseModel, Field


class SignerBoxSpec(BaseModel):
    """Coordenadas visuales de la firma en el PDF (puntos PDF)."""

    page: int = -1  # -1 = última página, 0-based en páginas específicas
    x1: float = 36
    y1: float = 36
    x2: float = 380
    y2: float = 108


class WorkflowSignerCreate(BaseModel):
    """Definición de un participante en una solicitud de multifirma."""

    step_order: int = 1
    group_rule: str = "ALL"  # ALL | ANY_ONE
    signer_name: str
    signer_email: str
    signer_phone: str | None = None
    otp_channel: str = "EMAIL"  # EMAIL | WHATSAPP | SMS
    expected_rfc: str | None = None
    signer_capacity: str | None = Field(default=None, max_length=120)
    signature_method: str = "EFIRMA_SAT"  # EFIRMA_SAT | SIMPLE_SIGNATURE | SIMPLE_KYC
    send_copy_on_complete: bool = True
    invite_to_register: bool = False
    box_json: SignerBoxSpec | None = None


class WorkflowCreatePayload(BaseModel):
    """Metadatos JSON al lanzar un flujo multi-firmante."""

    title: str
    document_type: str = "GENERAL"
    risk_level: str = "MEDIO"  # BAJO | MEDIO | ALTO
    routing_mode: str = "SEQUENTIAL"  # SEQUENTIAL | PARALLEL | HYBRID
    placement_mode: str = "AUTO_GRID"  # AUTO_GRID | MANUAL_COORDS
    expires_in_days: int | None = 15
    target_vault_folder_id: str | None = None
    message: str | None = Field(default=None, max_length=1000)
    signers: list[WorkflowSignerCreate]


class WorkflowSignerItem(BaseModel):
    """Estado de un firmante dentro de un flujo."""

    id: str
    step_order: int
    group_rule: str
    signer_name: str
    signer_email: str
    signer_phone: str | None = None
    otp_channel: str = "EMAIL"
    expected_rfc: str | None = None
    signer_capacity: str | None = None
    signature_method: str
    send_copy_on_complete: bool = True
    invite_to_register: bool = False
    status: str  # WAITING | PENDING | SIGNED | DECLINED | SKIPPED | CANCELLED
    box_json: dict | None = None
    signed_at: datetime | None = None
    decline_reason: str | None = None
    verification_uuid: str | None = None
    signer_ip: str | None = None
    signer_user_agent: str | None = None


class WorkflowItem(BaseModel):
    """Resumen y detalle de un flujo multi-firmante."""

    id: str
    title: str
    document_type: str
    risk_level: str = "MEDIO"
    routing_mode: str
    placement_mode: str
    status: str
    target_vault_folder_id: str | None = None
    message: str | None = None
    original_sha256: str
    current_sha256: str
    expires_at: datetime | None = None
    completed_at: datetime | None = None
    created_at: datetime
    signers: list[WorkflowSignerItem]


class WorkflowSignContextResponse(BaseModel):
    """Contexto público cargado por /sign/{token} para el firmante invitado."""

    workflow_id: str
    title: str
    document_type: str
    risk_level: str = "MEDIO"
    message: str | None = None
    routing_mode: str
    workflow_status: str
    expires_at: datetime | None = None
    signer_id: str
    signer_name: str
    signer_email: str
    signer_phone_masked: str | None = None
    otp_channel: str = "EMAIL"
    expected_rfc: str | None = None
    signer_capacity: str | None = None
    signature_method: str
    signer_status: str
    step_order: int
    group_rule: str
    total_signers: int
    signed_count: int


class OtpSendRequest(BaseModel):
    """Solicitud opcional de código OTP (permite completar teléfono si el solicitante lo dejó en blanco)."""

    signer_phone: str | None = Field(default=None, max_length=32)


class SimpleSignatureSubmitRequest(BaseModel):
    """Envío de Firma Electrónica Simple (OTP + trazo en canvas, opcionalmente con KYC INE/Selfie)."""

    otp_code: str
    signature_image_b64: str
    corrected_signer_name: str | None = Field(default=None, max_length=200)
    kyc_id_type: str | None = Field(default=None, max_length=32)  # INE | LICENCIA | PASAPORTE
    kyc_front_b64: str | None = None
    kyc_back_b64: str | None = None
    kyc_selfie_b64: str | None = None
    kyc_liveness_note: str | None = Field(default=None, max_length=64)


class WorkflowDeclineRequest(BaseModel):
    """Rechazo de firma por parte de un participante."""

    reason: str | None = None


class WorkflowEfirmaPrepareResponse(BaseModel):
    """Respuesta de preparación PAdES para firmante en flujo multi-firmante."""

    session_id: str
    signed_attrs_base64: str
    document_digest_base64: str


class WorkflowEfirmaFinalizeRequest(BaseModel):
    """Firma CMS generada en navegador para finalizar paso e.firma."""

    session_id: str
    signature_base64: str
