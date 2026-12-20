"""Internal Certificate Authority (CA) per tenant and collaborator signing for fidesign-approvals."""

from __future__ import annotations

import base64
import hashlib
import json
import os
from datetime import datetime, timedelta, timezone

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.x509.oid import NameOID

from app.core.config import Settings


def _derive_aes_key(settings: Settings) -> bytes:
    """Deriva una llave AES-256 determinista para cifrar llaves privadas de la CA interna."""
    raw = (
        getattr(settings, "vault_master_key_b64", None)
        or getattr(settings, "secret_key", None)
        or "fidesign-internal-ca-dev-master-key"
    )
    return hashlib.sha256(raw.encode("utf-8")).digest()


def _encrypt_pem_key(pem_bytes: bytes, settings: Settings) -> str:
    key = _derive_aes_key(settings)
    nonce = os.urandom(12)
    ct = AESGCM(key).encrypt(nonce, pem_bytes, None)
    return base64.b64encode(nonce + ct).decode("ascii")


def _decrypt_pem_key(enc_b64: str, settings: Settings) -> bytes:
    key = _derive_aes_key(settings)
    raw = base64.b64decode(enc_b64)
    return AESGCM(key).decrypt(raw[:12], raw[12:], None)


def canonicalize_payload(payload: dict) -> tuple[bytes, str]:
    """Serializa un payload JSON de forma canónica determinista y retorna (bytes, sha256_hex)."""
    canonical_str = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    canonical_bytes = canonical_str.encode("utf-8")
    return canonical_bytes, hashlib.sha256(canonical_bytes).hexdigest()


async def ensure_tenant_ca(conn, tenant_id: str, tenant_name: str, settings: Settings) -> tuple[str, bytes]:
    """Obtiene o crea la CA interna X.509 del tenant. Retorna (ca_cert_pem, ca_private_key_pem)."""
    cur = await conn.execute(
        "SELECT ca_cert_pem, ca_key_enc_b64 FROM tenant_internal_cas WHERE tenant_id = %s::uuid",
        (tenant_id,),
    )
    row = await cur.fetchone()
    if row is not None:
        return row[0], _decrypt_pem_key(row[1], settings)

    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = issuer = x509.Name(
        [
            x509.NameAttribute(NameOID.COUNTRY_NAME, "MX"),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, tenant_name[:60] or "FideSign Tenant"),
            x509.NameAttribute(NameOID.COMMON_NAME, f"FideSign Internal CA - {tenant_name[:40]}"),
        ]
    )
    now = datetime.now(timezone.utc)
    serial = x509.random_serial_number()
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(private_key.public_key())
        .serial_number(serial)
        .not_valid_before(now - timedelta(minutes=5))
        .not_valid_after(now + timedelta(days=3650))
        .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=True,
                key_cert_sign=True,
                crl_sign=True,
                content_commitment=False,
                key_encipherment=False,
                data_encipherment=False,
                key_agreement=False,
                encipher_only=False,
                decipher_only=False,
            ),
            critical=True,
        )
        .sign(private_key, hashes.SHA256())
    )

    ca_cert_pem = cert.public_bytes(serialization.Encoding.PEM).decode("utf-8")
    ca_key_pem = private_key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    enc_key = _encrypt_pem_key(ca_key_pem, settings)
    await conn.execute(
        """
        INSERT INTO tenant_internal_cas (tenant_id, ca_cert_pem, ca_key_enc_b64, serial_hex)
        VALUES (%s::uuid, %s, %s, %s)
        ON CONFLICT (tenant_id) DO NOTHING
        """,
        (tenant_id, ca_cert_pem, enc_key, format(serial, "x")),
    )
    return ca_cert_pem, ca_key_pem


async def ensure_collaborator_cert(
    conn,
    tenant_id: str,
    tenant_name: str,
    user_id: str | None,
    email: str,
    full_name: str,
    settings: Settings,
) -> tuple[str, bytes, str]:
    """Obtiene o emite un certificado X.509 para el colaborador firmado por la CA interna del tenant."""
    cur = await conn.execute(
        """
        SELECT cert_pem, key_enc_b64, fingerprint_sha256
        FROM collaborator_certificates
        WHERE tenant_id = %s::uuid AND LOWER(email) = LOWER(%s) AND revoked_at IS NULL
        ORDER BY created_at DESC
        LIMIT 1
        """,
        (tenant_id, email),
    )
    row = await cur.fetchone()
    if row is not None:
        return row[0], _decrypt_pem_key(row[1], settings), row[2]

    ca_cert_pem, ca_key_pem = await ensure_tenant_ca(conn, tenant_id, tenant_name, settings)
    ca_cert = x509.load_pem_x509_certificate(ca_cert_pem.encode("utf-8"))
    ca_key = serialization.load_pem_private_key(ca_key_pem, password=None)

    user_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = x509.Name(
        [
            x509.NameAttribute(NameOID.COUNTRY_NAME, "MX"),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, tenant_name[:60] or "FideSign Tenant"),
            x509.NameAttribute(NameOID.COMMON_NAME, full_name[:60] or email),
            x509.NameAttribute(NameOID.EMAIL_ADDRESS, email[:60]),
        ]
    )
    now = datetime.now(timezone.utc)
    serial = x509.random_serial_number()
    user_cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(ca_cert.subject)
        .public_key(user_key.public_key())
        .serial_number(serial)
        .not_valid_before(now - timedelta(minutes=5))
        .not_valid_after(now + timedelta(days=730))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=True,
                content_commitment=True,
                key_cert_sign=False,
                crl_sign=False,
                key_encipherment=False,
                data_encipherment=False,
                key_agreement=False,
                encipher_only=False,
                decipher_only=False,
            ),
            critical=True,
        )
        .sign(ca_key, hashes.SHA256())
    )

    cert_pem = user_cert.public_bytes(serialization.Encoding.PEM).decode("utf-8")
    key_pem = user_key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    fingerprint = user_cert.fingerprint(hashes.SHA256()).hex()
    enc_key = _encrypt_pem_key(key_pem, settings)

    await conn.execute(
        """
        INSERT INTO collaborator_certificates
            (tenant_id, user_id, email, full_name, cert_pem, key_enc_b64, serial_hex, fingerprint_sha256, valid_from, valid_to)
        VALUES (%s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            tenant_id,
            user_id,
            email.lower(),
            full_name,
            cert_pem,
            enc_key,
            format(serial, "x"),
            fingerprint,
            user_cert.not_valid_before_utc,
            user_cert.not_valid_after_utc,
        ),
    )
    return cert_pem, key_pem, fingerprint


async def sign_payload_with_internal_cert(
    conn,
    tenant_id: str,
    tenant_name: str,
    user_id: str | None,
    email: str,
    full_name: str,
    canonical_bytes: bytes,
    settings: Settings,
) -> dict[str, str]:
    """Firma el payload canónico usando el certificado de CA interna del colaborador."""
    cert_pem, key_pem, fingerprint = await ensure_collaborator_cert(
        conn=conn,
        tenant_id=tenant_id,
        tenant_name=tenant_name,
        user_id=user_id,
        email=email,
        full_name=full_name,
        settings=settings,
    )
    priv_key = serialization.load_pem_private_key(key_pem, password=None)
    sig = priv_key.sign(canonical_bytes, padding.PKCS1v15(), hashes.SHA256())
    return {
        "signature_b64": base64.b64encode(sig).decode("ascii"),
        "cert_fingerprint": fingerprint,
        "cert_pem": cert_pem,
    }


def verify_internal_signature(
    cert_pem: str,
    ca_cert_pem: str,
    canonical_bytes: bytes,
    signature_b64: str,
) -> bool:
    """Verifica la firma del colaborador y que su certificado haya sido emitido por la CA del tenant."""
    try:
        cert = x509.load_pem_x509_certificate(cert_pem.encode("utf-8"))
        ca_cert = x509.load_pem_x509_certificate(ca_cert_pem.encode("utf-8"))
        ca_pub = ca_cert.public_key()
        ca_pub.verify(
            cert.signature,
            cert.tbs_certificate_bytes,
            padding.PKCS1v15(),
            cert.signature_hash_algorithm,
        )
        sig_bytes = base64.b64decode(signature_b64)
        cert.public_key().verify(sig_bytes, canonical_bytes, padding.PKCS1v15(), hashes.SHA256())
        return True
    except Exception:
        return False
