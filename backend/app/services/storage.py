"""Decoupled StorageProvider interface (Local for DEV, GCS for PRD)."""

from __future__ import annotations

import asyncio
from abc import ABC, abstractmethod
from pathlib import Path

from app.core.config import Settings


class StorageProvider(ABC):
    """Interfaz abstracta para almacenamiento de PDFs firmados."""

    @property
    @abstractmethod
    def provider_name(self) -> str:
        """Nombre del proveedor de almacenamiento."""

    @abstractmethod
    async def save_pdf(self, object_key: str, content: bytes) -> str:
        """Guarda los bytes del PDF y retorna la ruta/URI lógica almacenada."""

    @abstractmethod
    async def read_pdf(self, object_key: str) -> bytes | None:
        """Lee los bytes de un PDF almacenado o retorna None si no existe."""

    @abstractmethod
    async def delete_pdf(self, object_key: str) -> bool:
        """Elimina un PDF almacenado si existe."""


class LocalStorageProvider(StorageProvider):
    """Almacenamiento en disco local para desarrollo o MVP sin bucket GCS."""

    def __init__(self, base_dir: str) -> None:
        self._base_path = Path(base_dir).resolve()
        self._base_path.mkdir(parents=True, exist_ok=True)

    @property
    def provider_name(self) -> str:
        return "local"

    async def save_pdf(self, object_key: str, content: bytes) -> str:
        safe_key = object_key.lstrip("/").replace("..", "")
        target = self._base_path / safe_key
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
        return str(safe_key)

    async def read_pdf(self, object_key: str) -> bytes | None:
        safe_key = object_key.lstrip("/").replace("..", "")
        target = self._base_path / safe_key
        if not target.exists():
            return None
        return target.read_bytes()

    async def delete_pdf(self, object_key: str) -> bool:
        import os

        safe_key = object_key.lstrip("/").replace("..", "")
        target = self._base_path / safe_key
        if target.exists():
            size = target.stat().st_size
            if size > 0:
                target.write_bytes(os.urandom(size))
                target.write_bytes(b"\x00" * size)
            target.unlink(missing_ok=True)
            return True
        return False


class GcsStorageProvider(StorageProvider):
    """Adaptador para Google Cloud Storage (ADR-004)."""

    def __init__(self, bucket_name: str) -> None:
        from google.cloud import storage

        self._bucket_name = bucket_name
        self._client = storage.Client()
        self._bucket = self._client.bucket(bucket_name)

    @property
    def provider_name(self) -> str:
        return "gcs"

    def _upload_sync(self, safe_key: str, content: bytes) -> str:
        blob = self._bucket.blob(safe_key)
        blob.upload_from_string(content, content_type="application/pdf")
        return f"gs://{self._bucket_name}/{safe_key}"

    def _download_sync(self, safe_key: str) -> bytes | None:
        blob = self._bucket.blob(safe_key)
        if not blob.exists():
            return None
        return blob.download_as_bytes()

    async def save_pdf(self, object_key: str, content: bytes) -> str:
        safe_key = object_key.lstrip("/").replace("..", "")
        return await asyncio.to_thread(self._upload_sync, safe_key, content)

    async def read_pdf(self, object_key: str) -> bytes | None:
        safe_key = object_key.lstrip("/").replace("..", "")
        if safe_key.startswith(f"gs://{self._bucket_name}/"):
            safe_key = safe_key.removeprefix(f"gs://{self._bucket_name}/")
        return await asyncio.to_thread(self._download_sync, safe_key)

    def _delete_sync(self, safe_key: str) -> bool:
        blob = self._bucket.blob(safe_key)
        if not blob.exists():
            return False
        blob.delete()
        return True

    async def delete_pdf(self, object_key: str) -> bool:
        safe_key = object_key.lstrip("/").replace("..", "")
        if safe_key.startswith(f"gs://{self._bucket_name}/"):
            safe_key = safe_key.removeprefix(f"gs://{self._bucket_name}/")
        return await asyncio.to_thread(self._delete_sync, safe_key)


def get_storage_provider(settings: Settings) -> StorageProvider:
    """Fábrica de proveedor de almacenamiento según configuración."""
    if settings.storage_provider == "gcs" and settings.gcs_bucket_name:
        return GcsStorageProvider(settings.gcs_bucket_name)
    return LocalStorageProvider(settings.local_storage_dir)


def get_kyc_storage_provider(settings: Settings) -> StorageProvider:
    """Proveedor aislado para evidencia KYC (INE/Licencia/Selfie) con bucket dedicado."""
    if settings.storage_provider == "gcs":
        target_bucket = settings.kyc_gcs_bucket_name or settings.gcs_bucket_name
        if target_bucket:
            return GcsStorageProvider(target_bucket)
    return LocalStorageProvider(f"{settings.local_storage_dir.rstrip('/')}/kyc")


def get_audit_storage_provider(settings: Settings) -> StorageProvider:
    """Proveedor dedicado para bitácoras de auditoría comprimidas (.jsonl.gz)."""
    if settings.storage_provider == "gcs":
        target_bucket = settings.audit_gcs_bucket_name or settings.gcs_bucket_name
        if target_bucket:
            return GcsStorageProvider(target_bucket)
    return LocalStorageProvider(f"{settings.local_storage_dir.rstrip('/')}/audit")
