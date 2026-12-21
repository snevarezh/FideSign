"""Application settings loaded from environment variables."""

from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Configuración principal del backend de FideSign."""

    app_name: str = "FideSign API"
    app_env: str = "development"
    app_version: str = "0.1.0"

    cors_origins: list[str] = ["http://localhost:3000"]
    frontend_base_url: str = "http://localhost:3000"

    # Desacoplamiento NOM-151 (habilitable en Fase 2/3)
    tsa_enabled: bool = False
    tsa_url: str | None = None

    # Base de datos Neon PostgreSQL y Storage
    database_url: str | None = None
    storage_provider: str = "local"  # local | gcs
    local_storage_dir: str = "./storage"
    gcs_bucket_name: str | None = None
    kyc_gcs_bucket_name: str | None = None
    audit_gcs_bucket_name: str | None = None

    # Autenticación IAM (JWT, Magic Link, Google OAuth)
    jwt_secret_key: str = "dev-insecure-change-me-in-prod"
    jwt_expire_hours: int = 168  # 7 días
    magic_link_ttl_minutes: int = 15
    cookie_domain: str | None = None
    google_client_id: str | None = None
    google_client_secret: str | None = None
    google_redirect_uri: str | None = None
    superadmin_emails: list[str] = ["sergionevarezh@gmail.com"]

    # Correo transaccional (console | smtp para Mailpit / Amazon SES)
    email_provider: str = "console"
    smtp_host: str = "localhost"
    smtp_port: int = 1025
    smtp_username: str | None = None
    smtp_password: str | None = None
    smtp_from_email: str = "no-reply@fidesign.mx"
    smtp_use_tls: bool = False

    # Segundo dispositivo OTP (Meta WhatsApp Cloud API directo)
    meta_whatsapp_enabled: bool = False
    meta_whatsapp_phone_number_id: str | None = None
    meta_whatsapp_access_token: str | None = None
    meta_whatsapp_template_name: str = "fidesign_otp"
    meta_whatsapp_template_lang: str = "es_MX"
    meta_whatsapp_api_version: str = "v25.0"

    # Segundo dispositivo OTP (AWS End User Messaging: WhatsApp / SMS)
    aws_sms_enabled: bool = False
    aws_region: str = "us-east-1"
    aws_sms_origination_number: str | None = None
    aws_whatsapp_origination_id: str | None = None
    aws_whatsapp_template_name: str = "fidesign_otp"

    # Parámetros base de resiliencia para servicios del SAT
    sat_ocsp_timeout_seconds: int = 10
    sat_ocsp_strict: bool = False
    pades_session_ttl_seconds: int = 600

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    """Retorna una instancia cacheada de Settings."""
    return Settings()
