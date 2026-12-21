"""Schemas for fidesign-iam (Magic Link, Google OAuth, Tenant Settings, API Keys)."""

from datetime import datetime
from pydantic import BaseModel


class MagicLinkRequest(BaseModel):
    """Solicitud de envío de Magic Link sin contraseña."""

    email: str


class RegisterUserRequest(BaseModel):
    """Solicitud de registro de nuevo usuario y organización (tenant)."""

    email: str
    full_name: str
    tenant_name: str
    rfc: str | None = None
    requested_plan: str = "free"


class PlanEntitlementsResponse(BaseModel):
    """Cuotas, consumo actual y funcionalidades habilitadas para la sesión."""

    plan_code: str
    display_name: str
    max_signatures_per_month: int
    max_verifications_per_month: int
    max_stored_documents: int
    signatures_this_month: int
    verifications_this_month: int
    stored_documents: int
    credit_balance_mxn: float = 0.0
    overage_price_mxn: float = 35.0
    paid_overage_this_month: int = 0
    suggest_enterprise: bool = False
    features: dict[str, bool]


class MagicLinkRequestResponse(BaseModel):
    """Confirmación de envío de Magic Link."""

    status: str
    message: str
    dev_verify_url: str | None = None


class MagicLinkVerifyRequest(BaseModel):
    """Token recibido en el Magic Link."""

    token: str


class UserSessionResponse(BaseModel):
    """Datos del usuario y tenant autenticados."""

    user_id: str
    tenant_id: str
    email: str
    full_name: str | None = None
    role: str
    is_superadmin: bool = False
    tenant_name: str
    plan: str
    retention_days: int | None = None
    entitlements: PlanEntitlementsResponse | None = None


class TenantSettingsResponse(BaseModel):
    """Configuración del tenant."""

    tenant_id: str
    name: str
    rfc: str | None = None
    plan: str
    retention_days: int | None = None
    storage_custody_mode: str = "FIDESIGN_GCS"
    kyc_retention_days: int = 90
    deletion_mode: str = "AUTO"
    extra_storage_gb: int = 0


class TenantSettingsUpdate(BaseModel):
    """Actualización de política de retención y nombre del tenant."""

    name: str | None = None
    retention_days: int | None = None
    clear_retention: bool = False
    storage_custody_mode: str | None = None  # FIDESIGN_GCS | CLIENT_OWN_REPO
    kyc_retention_days: int | None = None
    deletion_mode: str | None = None  # AUTO | MANUAL_ALERTS


class ApiKeyCreateRequest(BaseModel):
    """Solicitud de creación de API Key B2B."""

    name: str


class ApiKeyCreatedResponse(BaseModel):
    """Respuesta única al crear una API Key (muestra el secreto una sola vez)."""

    id: str
    name: str
    prefix: str
    secret_key: str
    created_at: datetime


class ApiKeyListItem(BaseModel):
    """Elemento listado de API Keys (sin secreto)."""

    id: str
    name: str
    prefix: str
    is_active: bool
    last_used_at: datetime | None = None
    created_at: datetime


class TenantDocumentItem(BaseModel):
    """Resumen de documento firmado perteneciente al tenant."""

    document_id: str
    verification_uuid: str
    title: str
    document_type: str
    assurance_level: str
    status: str
    signed_at: datetime | None = None
    expires_at: datetime | None = None
    doc_category: str = "operativo_general"
    document_expires_at: datetime | None = None
    deleted_at: datetime | None = None
    purged_at: datetime | None = None


class AdminTenantItem(BaseModel):
    """Resumen de organización para panel SuperAdmin."""

    tenant_id: str
    name: str
    rfc: str | None = None
    plan: str
    retention_days: int | None = None
    users_count: int
    signatures_this_month: int
    stored_documents: int
    created_at: datetime


class AdminUserItem(BaseModel):
    """Resumen de usuario para panel SuperAdmin."""

    user_id: str
    tenant_id: str
    tenant_name: str
    email: str
    full_name: str | None = None
    role: str
    auth_provider: str
    is_active: bool
    created_at: datetime
    last_login_at: datetime | None = None


class AdminOverviewResponse(BaseModel):
    """Vista global de administración FideSign."""

    tenants: list[AdminTenantItem]
    users: list[AdminUserItem]
    available_plans: list[str]
    available_roles: list[str]


class AdminTenantUpdate(BaseModel):
    """Actualización administrativa de plan, retención o nombre de un tenant."""

    plan: str | None = None
    retention_days: int | None = None
    clear_retention: bool = False
    name: str | None = None


class AdminUserUpdate(BaseModel):
    """Actualización administrativa de rol o estado de un usuario."""

    role: str | None = None
    is_active: bool | None = None
    tenant_id: str | None = None


class AdminUserCreateRequest(BaseModel):
    """Alta directa de usuario y/o tenant por el Administrador FideSign."""

    email: str
    full_name: str
    role: str = "OWNER"
    tenant_id: str | None = None
    tenant_name: str | None = None
    plan: str = "free"
