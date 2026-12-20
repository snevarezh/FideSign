"""Resilient SAT certificate validator (X.509, OCSP with CRL cache fallback)."""

from __future__ import annotations

import re
import time
from dataclasses import dataclass
from datetime import datetime, timezone

import httpx
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.x509 import ocsp
from cryptography.x509.oid import AuthorityInformationAccessOID, ExtensionOID, NameOID

from app.core.config import Settings

RFC_PATTERN = re.compile(r"[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}", re.IGNORECASE)
X500_UNIQUE_ID_OID = x509.ObjectIdentifier("2.5.4.45")

# Caché en memoria de CRLs: {crl_url: (fetched_at_epoch, CertificateRevocationList)}
_CRL_CACHE: dict[str, tuple[float, x509.CertificateRevocationList]] = {}
_CRL_CACHE_TTL_SECONDS = 3600


@dataclass
class CertificateValidationResult:
    """Resultado de la validación de un certificado X.509 (SAT / SE / PSC)."""

    valid: bool
    ocsp_status: str  # GOOD | REVOKED | EXPIRED | UNKNOWN
    validation_source: str  # OCSP | CRL | LOCAL_VALIDITY
    rfc: str
    nombre_titular: str
    issuer_name: str
    authority_type: str  # SAT | SE | SELF_SIGNED | PSC_OR_OTHER
    serial_number_hex: str
    valid_from: datetime
    valid_to: datetime
    detail: str | None = None


def _classify_authority(cert: x509.Certificate) -> tuple[str, str]:
    issuer_name = (
        _extract_attr(cert.issuer, NameOID.COMMON_NAME)
        or _extract_attr(cert.issuer, NameOID.ORGANIZATION_NAME)
        or "Emisor desconocido"
    )
    if cert.issuer == cert.subject:
        return issuer_name, "SELF_SIGNED"

    issuer_text = " ".join(str(attr.value) for attr in cert.issuer).lower()
    if (
        "servicio de administracion tributaria" in issuer_text
        or "administración tributaria" in issuer_text
        or "a.c. del sat" in issuer_text
        or "sat.gob.mx" in issuer_text
    ):
        return issuer_name, "SAT"
    if (
        "secretaria de economia" in issuer_text
        or "secretaría de economía" in issuer_text
        or "economia.gob.mx" in issuer_text
    ):
        return issuer_name, "SE"
    return issuer_name, "PSC_OR_OTHER"


def _extract_attr(subject: x509.Name, oid: x509.ObjectIdentifier) -> str | None:
    attrs = subject.get_attributes_for_oid(oid)
    if not attrs:
        return None
    val = attrs[0].value
    return str(val).strip() if val else None


def _extract_rfc(subject: x509.Name) -> str:
    for oid in (X500_UNIQUE_ID_OID, NameOID.SERIAL_NUMBER):
        raw = _extract_attr(subject, oid)
        if raw:
            match = RFC_PATTERN.search(raw.upper())
            if match:
                return match.group(0)

    for attr in subject:
        if isinstance(attr.value, str):
            match = RFC_PATTERN.search(attr.value.upper())
            if match:
                return match.group(0)

    return "NO_ENCONTRADO"


def _get_ocsp_urls(cert: x509.Certificate) -> list[str]:
    try:
        aia = cert.extensions.get_extension_for_oid(
            ExtensionOID.AUTHORITY_INFORMATION_ACCESS
        ).value
    except x509.ExtensionNotFound:
        return []

    return [
        desc.access_location.value
        for desc in aia
        if desc.access_method == AuthorityInformationAccessOID.OCSP
        and isinstance(desc.access_location, x509.UniformResourceIdentifier)
    ]


def _get_crl_urls(cert: x509.Certificate) -> list[str]:
    try:
        cdp = cert.extensions.get_extension_for_oid(
            ExtensionOID.CRL_DISTRIBUTION_POINTS
        ).value
    except x509.ExtensionNotFound:
        return []

    urls: list[str] = []
    for dist_point in cdp:
        if dist_point.full_name:
            for name in dist_point.full_name:
                if isinstance(name, x509.UniformResourceIdentifier):
                    urls.append(name.value)
    return urls


async def _fetch_issuer_cert(cert: x509.Certificate, timeout: int) -> x509.Certificate | None:
    try:
        aia = cert.extensions.get_extension_for_oid(
            ExtensionOID.AUTHORITY_INFORMATION_ACCESS
        ).value
    except x509.ExtensionNotFound:
        return None

    ca_urls = [
        desc.access_location.value
        for desc in aia
        if desc.access_method == AuthorityInformationAccessOID.CA_ISSUERS
        and isinstance(desc.access_location, x509.UniformResourceIdentifier)
    ]

    async with httpx.AsyncClient(timeout=timeout) as client:
        for url in ca_urls:
            try:
                resp = await client.get(url)
                if resp.status_code == 200:
                    try:
                        return x509.load_der_x509_certificate(resp.content)
                    except ValueError:
                        return x509.load_pem_x509_certificate(resp.content)
            except Exception:
                continue
    return None


async def fetch_certificate_chain_der(
    cer_bytes: bytes,
    timeout: int = 10,
    max_depth: int = 4,
) -> list[bytes]:
    """Descarga la cadena de certificados emisores (CA intermedia / raíz) vía AIA CA_ISSUERS."""
    chain_der: list[bytes] = []
    seen_serials: set[int] = set()

    try:
        current = x509.load_der_x509_certificate(cer_bytes)
    except ValueError:
        return chain_der


async def fetch_revinfo_der(
    cer_bytes: bytes,
    timeout: int = 10,
) -> tuple[list[bytes], list[bytes]]:
    """Obtiene bytes DER de respuestas OCSP y/o CRLs para embeber en PAdES-LTV (DSS)."""
    ocsps_der: list[bytes] = []
    crls_der: list[bytes] = []

    try:
        cert = x509.load_der_x509_certificate(cer_bytes)
    except ValueError:
        return ocsps_der, crls_der

    ocsp_urls = _get_ocsp_urls(cert)
    if ocsp_urls:
        issuer = await _fetch_issuer_cert(cert, timeout)
        if issuer is not None:
            builder = ocsp.OCSPRequestBuilder().add_certificate(cert, issuer, hashes.SHA1())
            req_bytes = builder.build().public_bytes(serialization.Encoding.DER)
            async with httpx.AsyncClient(timeout=timeout) as client:
                for url in ocsp_urls:
                    try:
                        resp = await client.post(
                            url,
                            content=req_bytes,
                            headers={"Content-Type": "application/ocsp-request"},
                        )
                        if resp.status_code == 200:
                            ocsp_resp = ocsp.load_der_ocsp_response(resp.content)
                            if ocsp_resp.response_status == ocsp.OCSPResponseStatus.SUCCESSFUL:
                                ocsps_der.append(resp.content)
                                break
                    except Exception:
                        continue

    crl_urls = _get_crl_urls(cert)
    if crl_urls and not ocsps_der:
        async with httpx.AsyncClient(timeout=timeout) as client:
            for url in crl_urls:
                try:
                    resp = await client.get(url)
                    if resp.status_code == 200:
                        crls_der.append(resp.content)
                        break
                except Exception:
                    continue

    return ocsps_der, crls_der

    seen_serials.add(current.serial_number)
    for _ in range(max_depth):
        if current.issuer == current.subject:
            break
        issuer = await _fetch_issuer_cert(current, timeout)
        if issuer is None or issuer.serial_number in seen_serials:
            break
        seen_serials.add(issuer.serial_number)
        chain_der.append(issuer.public_bytes(serialization.Encoding.DER))
        current = issuer

    return chain_der


async def fetch_revinfo_der(
    cer_bytes: bytes,
    timeout: int = 10,
) -> tuple[list[bytes], list[bytes]]:
    """Obtiene bytes DER de respuestas OCSP y/o CRLs para embeber en PAdES-LTV (DSS)."""
    ocsps_der: list[bytes] = []
    crls_der: list[bytes] = []

    try:
        cert = x509.load_der_x509_certificate(cer_bytes)
    except ValueError:
        return ocsps_der, crls_der

    ocsp_urls = _get_ocsp_urls(cert)
    if ocsp_urls:
        issuer = await _fetch_issuer_cert(cert, timeout)
        if issuer is not None:
            builder = ocsp.OCSPRequestBuilder().add_certificate(cert, issuer, hashes.SHA1())
            req_bytes = builder.build().public_bytes(serialization.Encoding.DER)
            async with httpx.AsyncClient(timeout=timeout) as client:
                for url in ocsp_urls:
                    try:
                        resp = await client.post(
                            url,
                            content=req_bytes,
                            headers={"Content-Type": "application/ocsp-request"},
                        )
                        if resp.status_code == 200:
                            ocsp_resp = ocsp.load_der_ocsp_response(resp.content)
                            if ocsp_resp.response_status == ocsp.OCSPResponseStatus.SUCCESSFUL:
                                ocsps_der.append(resp.content)
                                break
                    except Exception:
                        continue

    crl_urls = _get_crl_urls(cert)
    if crl_urls and not ocsps_der:
        async with httpx.AsyncClient(timeout=timeout) as client:
            for url in crl_urls:
                try:
                    resp = await client.get(url)
                    if resp.status_code == 200:
                        crls_der.append(resp.content)
                        break
                except Exception:
                    continue

    return ocsps_der, crls_der


async def _check_ocsp(
    cert: x509.Certificate,
    issuer: x509.Certificate,
    ocsp_url: str,
    timeout: int,
) -> str | None:
    builder = ocsp.OCSPRequestBuilder().add_certificate(cert, issuer, hashes.SHA1())
    req_bytes = builder.build().public_bytes(serialization.Encoding.DER)

    async with httpx.AsyncClient(timeout=timeout) as client:
        for _ in range(2):
            try:
                resp = await client.post(
                    ocsp_url,
                    content=req_bytes,
                    headers={"Content-Type": "application/ocsp-request"},
                )
                if resp.status_code != 200:
                    continue
                ocsp_resp = ocsp.load_der_ocsp_response(resp.content)
                if ocsp_resp.response_status != ocsp.OCSPResponseStatus.SUCCESSFUL:
                    continue
                if ocsp_resp.certificate_status == ocsp.OCSPCertStatus.GOOD:
                    return "GOOD"
                if ocsp_resp.certificate_status == ocsp.OCSPCertStatus.REVOKED:
                    return "REVOKED"
                return "UNKNOWN"
            except Exception:
                continue
    return None


async def _check_crl(
    cert: x509.Certificate,
    crl_urls: list[str],
    timeout: int,
) -> str | None:
    now_epoch = time.time()
    async with httpx.AsyncClient(timeout=timeout) as client:
        for url in crl_urls:
            cached = _CRL_CACHE.get(url)
            crl_obj: x509.CertificateRevocationList | None = None

            if cached and (now_epoch - cached[0]) < _CRL_CACHE_TTL_SECONDS:
                crl_obj = cached[1]
            else:
                try:
                    resp = await client.get(url)
                    if resp.status_code == 200:
                        try:
                            crl_obj = x509.load_der_x509_crl(resp.content)
                        except ValueError:
                            crl_obj = x509.load_pem_x509_crl(resp.content)
                        _CRL_CACHE[url] = (now_epoch, crl_obj)
                except Exception:
                    continue

            if crl_obj is not None:
                revoked = crl_obj.get_revoked_certificate_by_serial_number(
                    cert.serial_number
                )
                return "REVOKED" if revoked is not None else "GOOD"
    return None


async def validate_sat_certificate(
    cer_bytes: bytes,
    settings: Settings,
) -> CertificateValidationResult:
    """Valida un certificado X.509 DER (.cer) contra vigencia local y OCSP/CRL del SAT."""
    try:
        cert = x509.load_der_x509_certificate(cer_bytes)
    except ValueError as exc:
        raise ValueError("El archivo .cer no es un certificado X.509 DER válido.") from exc

    nombre_titular = (
        _extract_attr(cert.subject, NameOID.COMMON_NAME)
        or _extract_attr(cert.subject, NameOID.ORGANIZATION_NAME)
        or "Titular desconocido"
    )
    issuer_name, authority_type = _classify_authority(cert)
    rfc = _extract_rfc(cert.subject)
    if rfc == "NO_ENCONTRADO" and authority_type in ("SE", "PSC_OR_OTHER"):
        rfc = "N/A"
    serial_hex = format(cert.serial_number, "x")
    valid_from = cert.not_valid_before_utc
    valid_to = cert.not_valid_after_utc
    now = datetime.now(timezone.utc)

    if now < valid_from or now > valid_to:
        return CertificateValidationResult(
            valid=False,
            ocsp_status="EXPIRED",
            validation_source="LOCAL_VALIDITY",
            rfc=rfc,
            nombre_titular=nombre_titular,
            issuer_name=issuer_name,
            authority_type=authority_type,
            serial_number_hex=serial_hex,
            valid_from=valid_from,
            valid_to=valid_to,
            detail="El certificado se encuentra fuera de su periodo de vigencia.",
        )

    ocsp_urls = _get_ocsp_urls(cert)
    crl_urls = _get_crl_urls(cert)
    timeout = settings.sat_ocsp_timeout_seconds

    if ocsp_urls:
        issuer = await _fetch_issuer_cert(cert, timeout)
        if issuer is not None:
            for url in ocsp_urls:
                status = await _check_ocsp(cert, issuer, url, timeout)
                if status in ("GOOD", "REVOKED"):
                    return CertificateValidationResult(
                        valid=(status == "GOOD"),
                        ocsp_status=status,
                        validation_source="OCSP",
                        rfc=rfc,
                        nombre_titular=nombre_titular,
                        issuer_name=issuer_name,
                        authority_type=authority_type,
                        serial_number_hex=serial_hex,
                        valid_from=valid_from,
                        valid_to=valid_to,
                    )

    if crl_urls:
        crl_status = await _check_crl(cert, crl_urls, timeout)
        if crl_status in ("GOOD", "REVOKED"):
            return CertificateValidationResult(
                valid=(crl_status == "GOOD"),
                ocsp_status=crl_status,
                validation_source="CRL",
                rfc=rfc,
                nombre_titular=nombre_titular,
                issuer_name=issuer_name,
                authority_type=authority_type,
                serial_number_hex=serial_hex,
                valid_from=valid_from,
                valid_to=valid_to,
            )

    return CertificateValidationResult(
        valid=not settings.sat_ocsp_strict,
        ocsp_status="UNKNOWN",
        validation_source="LOCAL_VALIDITY",
        rfc=rfc,
        nombre_titular=nombre_titular,
        issuer_name=issuer_name,
        authority_type=authority_type,
        serial_number_hex=serial_hex,
        valid_from=valid_from,
        valid_to=valid_to,
        detail="No se pudo confirmar OCSP/CRL (certificado sin AIA/CDP o servicio no disponible).",
    )
