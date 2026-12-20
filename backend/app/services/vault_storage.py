"""Vault storage provider with per-object AES-256-GCM encryption and Crypto-Shredding."""

from __future__ import annotations

import base64
import hashlib
import os
from pathlib import Path

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import Settings

try:
    from google.cloud import storage as gcs_storage
except ImportError:  # pragma: no cover
    gcs_storage = None


def _derive_kek(settings: Settings) -> bytes:
    """Deriva la KEK (Key Encryption Key) de 256 bits desde JWT_SECRET_KEY."""
    return hashlib.sha256(
        f"fidesign-vault-kek:{settings.jwt_secret_key}".encode("utf-8")
    ).digest()


def encrypt_vault_payload(raw_bytes: bytes, settings: Settings) -> tuple[bytes, str]:
    """Cifra un archivo con una DEK única AES-256-GCM y retorna (ciphertext, dek_enc_b64)."""
    dek = AESGCM.generate_key(bit_length=256)
    data_nonce = os.urandom(12)
    encrypted_data = data_nonce + AESGCM(dek).encrypt(data_nonce, raw_bytes, None)

    kek = _derive_kek(settings)
    kek_nonce = os.urandom(12)
    encrypted_dek = kek_nonce + AESGCM(kek).encrypt(kek_nonce, dek, None)
    return encrypted_data, base64.b64encode(encrypted_dek).decode("ascii")


def decrypt_vault_payload(
    encrypted_data: bytes, dek_encrypted_b64: str, settings: Settings
) -> bytes:
    """Descifra un archivo del Vault usando su DEK cifrada."""
    kek = _derive_kek(settings)
    raw_dek_blob = base64.b64decode(dek_encrypted_b64)
    kek_nonce, enc_dek = raw_dek_blob[:12], raw_dek_blob[12:]
    dek = AESGCM(kek).decrypt(kek_nonce, enc_dek, None)

    data_nonce, ciphertext = encrypted_data[:12], encrypted_data[12:]
    return AESGCM(dek).decrypt(data_nonce, ciphertext, None)


def ensure_tenant_gcs_bucket(tenant_id: str, settings: Settings) -> tuple[str, bool]:
    """Aprovisiona (o verifica) un bucket dedicado en GCS para la empresa.

    Retorna (bucket_name, created_dedicated). Si la Service Account no tiene permiso
    para crear buckets a nivel proyecto, hace fallback seguro al bucket principal con
    prefijo aislado por tenant.
    """
    short_id = tenant_id.replace("-", "")[:12].lower()
    dedicated_name = f"fidesign-vault-{short_id}"

    if settings.storage_provider.lower() != "gcs" or gcs_storage is None:
        return dedicated_name, False

    try:
        client = gcs_storage.Client()
        bucket = client.bucket(dedicated_name)
        if bucket.exists():
            return dedicated_name, True
        new_bucket = client.create_bucket(dedicated_name, location="US")
        new_bucket.versioning_enabled = True
        new_bucket.patch()
        return dedicated_name, True
    except Exception:
        fallback = settings.gcs_bucket_name or dedicated_name
        return fallback, False


def put_vault_object(
    *,
    bucket_name: str | None,
    storage_key: str,
    encrypted_bytes: bytes,
    settings: Settings,
) -> None:
    """Guarda el objeto cifrado en GCS (bucket dedicado o fallback) o en disco local."""
    if settings.storage_provider.lower() == "gcs" and gcs_storage is not None:
        target_bucket = bucket_name or settings.gcs_bucket_name
        if target_bucket:
            client = gcs_storage.Client()
            blob = client.bucket(target_bucket).blob(storage_key)
            blob.upload_from_string(encrypted_bytes, content_type="application/octet-stream")
            return

    base = Path(settings.local_storage_dir) / "vault"
    target = base / storage_key
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(encrypted_bytes)


def get_vault_object(
    *,
    bucket_name: str | None,
    storage_key: str,
    settings: Settings,
) -> bytes:
    """Descarga el objeto cifrado desde GCS o almacenamiento local."""
    if settings.storage_provider.lower() == "gcs" and gcs_storage is not None:
        target_bucket = bucket_name or settings.gcs_bucket_name
        if target_bucket:
            client = gcs_storage.Client()
            blob = client.bucket(target_bucket).blob(storage_key)
            if blob.exists():
                return blob.download_as_bytes()

    target = Path(settings.local_storage_dir) / "vault" / storage_key
    if not target.exists():
        raise FileNotFoundError(f"Archivo no encontrado en Vault: {storage_key}")
    return target.read_bytes()


def purge_vault_object(
    *,
    bucket_name: str | None,
    storage_key: str,
    settings: Settings,
) -> None:
    """Elimina todas las versiones del objeto en GCS o sobrescribe y borra en disco local."""
    if settings.storage_provider.lower() == "gcs" and gcs_storage is not None:
        target_bucket = bucket_name or settings.gcs_bucket_name
        if target_bucket:
            client = gcs_storage.Client()
            bucket = client.bucket(target_bucket)
            for blob in client.list_blobs(bucket, prefix=storage_key, versions=True):
                if blob.name == storage_key:
                    blob.delete(generation=blob.generation)
            return

    target = Path(settings.local_storage_dir) / "vault" / storage_key
    if target.exists():
        size = target.stat().st_size
        if size > 0:
            target.write_bytes(os.urandom(size))
            target.write_bytes(b"\x00" * size)
        target.unlink()
