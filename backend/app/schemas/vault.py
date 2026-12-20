"""Schemas for fidesign-vault (Enterprise Document Records, Custody, and RBAC/ACL)."""

from datetime import datetime
from pydantic import BaseModel


class VaultConfigResponse(BaseModel):
    """Configuración actual del módulo de expedientes del tenant."""

    tenant_id: str
    custody_mode: str  # FIDESIGN_GCS | GOOGLE_DRIVE | ONEDRIVE
    gcs_bucket_name: str | None = None
    dedicated_bucket_active: bool = False
    template_key: str
    folder_levels: list[str]
    external_root_id: str | None = None


class VaultConfigUpdate(BaseModel):
    """Actualización de custodia, plantilla y niveles de carpetas."""

    custody_mode: str = "FIDESIGN_GCS"
    template_key: str = "CONTRATOS"
    folder_levels: list[str]
    external_root_id: str | None = None


class VaultFolderItem(BaseModel):
    """Carpeta dentro del árbol de expedientes."""

    id: str
    parent_id: str | None = None
    name: str
    full_path: str
    is_compliant: bool = True
    compliance_reason: str | None = None
    created_at: datetime


class VaultFolderCreateRequest(BaseModel):
    """Creación manual de carpeta o ruta jerárquica."""

    name: str
    parent_id: str | None = None


class VaultFileItem(BaseModel):
    """Archivo dentro de un expediente."""

    id: str
    folder_id: str
    document_id: str | None = None
    filename: str
    sha256_hex: str
    size_bytes: int
    status: str  # ACTIVE | DELETED | PURGED
    deleted_at: datetime | None = None
    purged_at: datetime | None = None
    created_at: datetime


class VaultPurgeRequest(BaseModel):
    """Confirmación explícita tipo Google para borrado criptográfico definitivo."""

    confirmation_text: str


class VaultAclItem(BaseModel):
    """Regla de acceso asignada a un usuario sobre una carpeta (o raíz global)."""

    id: str
    user_id: str
    user_email: str
    user_name: str | None = None
    folder_id: str | None = None
    folder_path: str | None = None
    role_preset: str
    can_read: bool
    can_write: bool
    can_sign: bool
    can_soft_delete: bool
    can_purge: bool
    granted_by_email: str | None = None
    created_at: datetime


class VaultAclCreateRequest(BaseModel):
    """Asignación de rol por caso de uso o permisos personalizados por carpeta."""

    user_email: str
    user_full_name: str | None = None
    folder_id: str | None = None
    role_preset: str = "VIEWER_AUDITOR"
    can_read: bool | None = None
    can_write: bool | None = None
    can_sign: bool | None = None
    can_soft_delete: bool | None = None
    can_purge: bool | None = None


class VaultTenantUserItem(BaseModel):
    """Usuario perteneciente al tenant para selector de permisos."""

    user_id: str
    email: str
    full_name: str | None = None
    role: str
    is_active: bool


class VaultAuditItem(BaseModel):
    """Evento de auditoría de permisos o purgas en el Vault."""

    id: str
    actor_email: str | None = None
    action: str
    target_ref: str
    details_json: dict
    occurred_at: datetime


class VaultSearchFileItem(VaultFileItem):
    """Archivo encontrado en búsqueda universal incluyendo su ruta de carpeta."""

    folder_path: str


class VaultSearchResponse(BaseModel):
    """Resultados de búsqueda universal en carpetas y archivos accesibles."""

    folders: list[VaultFolderItem]
    files: list[VaultSearchFileItem]


class VaultLevelRule(BaseModel):
    """Regla de gobernanza para un nivel específico debajo de una carpeta Nivel 1."""

    level: int  # 2, 3, 4, ...
    mode: str  # CATALOG | PATTERN | FREE
    label: str
    allowed_values: list[str] = []
    pattern_key: str | None = None  # YEAR | RFC | YYYY_MM | ALPHANUM_CODE | CUSTOM_REGEX
    custom_regex: str | None = None
    require_delete_confirmation: bool | None = None


class VaultSchemaItem(BaseModel):
    """Esquema de gobernanza asignado a una carpeta Nivel 1."""

    root_folder_id: str
    root_folder_name: str
    root_folder_path: str
    template_key: str
    levels: list[VaultLevelRule]
    allow_extra_depth: bool
    updated_at: datetime | None = None


class VaultSchemaUpdateRequest(BaseModel):
    """Actualización de regla de estructura para una carpeta Nivel 1."""

    template_key: str = "CUSTOM"
    levels: list[VaultLevelRule]
    allow_extra_depth: bool = False


class VaultSchemaImpactItem(BaseModel):
    """Carpeta existente que incumpliría la nueva regla."""

    folder_id: str
    full_path: str
    reason: str


class VaultSchemaImpactResponse(BaseModel):
    """Evaluación de impacto antes de cambiar una regla de estructura."""

    total_checked: int
    non_compliant_count: int
    non_compliant_folders: list[VaultSchemaImpactItem]
