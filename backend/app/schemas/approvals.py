"""Schemas for Internal Approvals & Headless CA Signing (fidesign-approvals)."""

from datetime import datetime
from typing import Any
from pydantic import BaseModel


class ApprovalStepCreate(BaseModel):
    """Definición de un participante en un flujo de aprobación interna."""

    step_order: int = 1
    group_rule: str = "ALL"  # ALL | ANY_ONE
    approver_name: str
    approver_email: str
    auth_method: str = "INTERNAL_CA"  # INTERNAL_CA | EFIRMA_SAT


class ApprovalCreatePayload(BaseModel):
    """Solicitud de aprobación interna sin PDF obligatorio (JSON / Payload estructurado)."""

    title: str
    category: str = "GENERAL"  # GENERAL | COMPRAS | RH | LEGAL | GASTOS
    external_ref: str | None = None
    payload_json: dict[str, Any]
    expires_in_days: int | None = 7
    callback_url: str | None = None
    steps: list[ApprovalStepCreate]


class ApprovalStepItem(BaseModel):
    """Estado y prueba criptográfica de un paso de aprobación."""

    id: str
    step_order: int
    group_rule: str
    approver_name: str
    approver_email: str
    auth_method: str
    status: str  # WAITING | PENDING | APPROVED | REJECTED | SKIPPED
    signature_b64: str | None = None
    cert_fingerprint: str | None = None
    decision_comment: str | None = None
    decided_at: datetime | None = None


class ApprovalItem(BaseModel):
    """Resumen y detalle de una solicitud de aprobación interna."""

    id: str
    title: str
    category: str
    external_ref: str | None = None
    payload_json: dict[str, Any]
    payload_sha256: str
    status: str
    callback_url: str | None = None
    expires_at: datetime | None = None
    completed_at: datetime | None = None
    created_at: datetime
    steps: list[ApprovalStepItem]


class ApprovalPublicContextResponse(BaseModel):
    """Contexto público / embebible (?embed=1) para /approve/{token}."""

    approval_id: str
    title: str
    category: str
    external_ref: str | None = None
    payload_json: dict[str, Any]
    payload_sha256: str
    approval_status: str
    expires_at: datetime | None = None
    step_id: str
    approver_name: str
    approver_email: str
    auth_method: str
    step_status: str
    step_order: int
    group_rule: str
    total_steps: int
    approved_count: int


class ApprovalDecisionRequest(BaseModel):
    """Decisión del colaborador (APPROVED o REJECTED) usando CA interna."""

    decision: str  # APPROVED | REJECTED
    comment: str | None = None


class ApprovalEfirmaSubmitRequest(BaseModel):
    """Decisión aprobada con firma RSA detached de e.firma sobre payload_sha256."""

    certificate_der_base64: str
    signature_base64: str
    comment: str | None = None
