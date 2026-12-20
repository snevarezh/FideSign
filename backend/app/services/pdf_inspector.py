"""Universal PDF PAdES/CMS signature inspector using pyHanko + SAT/SE/PSC validator."""

from __future__ import annotations

import hashlib
import io
from pathlib import Path

from asn1crypto import core, pem, x509 as asn1_x509
from pyhanko.pdf_utils.reader import PdfFileReader
from pyhanko.sign.validation import async_validate_pdf_signature
from pyhanko.sign.validation.status import ModificationLevel
from pyhanko_certvalidator import ValidationContext

from app.core.config import Settings
from app.schemas.signing import CertificateValidateResponse
from app.schemas.verify import InspectedSignature, TimestampInfo, VerifyInspectResponse
from app.services.sat_validator import validate_sat_certificate

# Compatibilidad ASN.1 para certificados del SAT (OID 2.5.4.45 PrintableString)
asn1_x509.NameTypeAndValue._oid_specs["unique_identifier"] = core.Any

CERTS_DIR = Path(__file__).resolve().parent.parent / "certs"


def _load_official_trust_roots() -> list[asn1_x509.Certificate]:
    roots: list[asn1_x509.Certificate] = []
    if not CERTS_DIR.exists():
        return roots

    for path in CERTS_DIR.iterdir():
        if path.suffix.lower() not in (".cer", ".crt", ".pem"):
            continue
        try:
            raw = path.read_bytes()
            if pem.detect(raw):
                _, _, der_bytes = pem.unarmor(raw)
                roots.append(asn1_x509.Certificate.load(der_bytes))
            else:
                roots.append(asn1_x509.Certificate.load(raw))
        except Exception:
            continue
    return roots


def _extract_nom151_attachments(reader: PdfFileReader) -> list[str]:
    found: list[str] = []
    try:
        names = reader.root.get("/Names")
        if not names:
            return found
        embedded = names.get("/EmbeddedFiles")
        if not embedded:
            return found

        def _walk(node: object) -> None:
            if not hasattr(node, "get"):
                return
            arr = node.get("/Names")
            if arr:
                for i in range(0, len(arr), 2):
                    name = str(arr[i])
                    lower = name.lower()
                    if lower.endswith(".asn") or "nom151" in lower or "constancia" in lower:
                        found.append(name)
            kids = node.get("/Kids")
            if kids:
                for kid in kids:
                    _walk(kid.get_object() if hasattr(kid, "get_object") else kid)

        _walk(embedded)
    except Exception:
        pass
    return found


def _extract_digest_algorithm(emb_sig: object) -> str:
    try:
        signer_info = getattr(emb_sig, "signer_info", None)
        if signer_info is not None:
            algo = signer_info["digest_algorithm"]["algorithm"].native
            return str(algo).lower()
    except Exception:
        pass
    return "sha256"


def _extract_timestamp_info(status: object) -> TimestampInfo:
    ts_val = getattr(status, "timestamp_validity", None)
    if ts_val is None:
        return TimestampInfo(present=False)

    tsa_name: str | None = None
    try:
        ts_cert = getattr(ts_val, "signing_cert", None)
        if ts_cert is not None:
            tsa_name = ts_cert.subject.human_friendly
    except Exception:
        tsa_name = None

    return TimestampInfo(
        present=True,
        timestamp_dt=getattr(ts_val, "timestamp", None),
        tsa_name=tsa_name,
        valid=bool(getattr(ts_val, "valid", False) and getattr(ts_val, "intact", False)),
    )


async def verify_pdf_cryptographic_integrity(pdf_bytes: bytes) -> bool:
    """Verifica rápidamente que todas las firmas incrustadas en un PDF sean íntegras y válidas."""
    reader = PdfFileReader(io.BytesIO(pdf_bytes), strict=False)
    embedded = reader.embedded_signatures
    if not embedded:
        return False

    for emb_sig in embedded:
        signer_cert = emb_sig.signer_cert
        other_certs = list(getattr(emb_sig, "other_embedded_certs", []) or [])
        vc_math = ValidationContext(
            trust_roots=[signer_cert],
            other_certs=other_certs,
            allow_fetching=False,
            weak_hash_algos=(),
        )
        status = await async_validate_pdf_signature(emb_sig, vc_math)
        if not (status.intact and status.valid):
            return False
    return True


async def inspect_pdf_signatures(
    pdf_bytes: bytes,
    filename: str,
    settings: Settings,
) -> VerifyInspectResponse:
    """Inspecciona todas las firmas digitales incrustadas en un PDF (SAT, SE, PSC, NOM-151)."""
    pdf_sha256_hex = hashlib.sha256(pdf_bytes).hexdigest()

    reader = PdfFileReader(io.BytesIO(pdf_bytes), strict=False)
    embedded = reader.embedded_signatures
    nom151_attachments = _extract_nom151_attachments(reader)

    if not embedded:
        return VerifyInspectResponse(
            filename=filename,
            pdf_sha256_hex=pdf_sha256_hex,
            signed=False,
            signature_count=0,
            all_intact=False,
            nom151_attachments=nom151_attachments,
            signatures=[],
        )

    official_roots = _load_official_trust_roots()
    inspected: list[InspectedSignature] = []

    for emb_sig in embedded:
        signer_cert = emb_sig.signer_cert
        cer_bytes = signer_cert.dump()
        sat_res = await validate_sat_certificate(cer_bytes, settings)

        other_certs = list(getattr(emb_sig, "other_embedded_certs", []) or [])
        digest_algo = _extract_digest_algorithm(emb_sig)
        legacy_algo = digest_algo in ("sha1", "md5")

        # Verificar integridad matemática contra el propio certificado embebido
        # permitiendo algoritmos históricos como SHA-1 para inspección de documentos antiguos.
        vc_math = ValidationContext(
            trust_roots=[signer_cert],
            other_certs=other_certs,
            allow_fetching=False,
            weak_hash_algos=(),
        )
        status = await async_validate_pdf_signature(emb_sig, vc_math)

        # Evaluar confianza contra el Trust Store oficial mexicano (si hay raíces cargadas)
        if sat_res.authority_type == "SELF_SIGNED":
            trust_status = "SELF_SIGNED"
        elif official_roots:
            vc_official = ValidationContext(
                trust_roots=official_roots,
                other_certs=other_certs,
                allow_fetching=False,
                weak_hash_algos=(),
            )
            official_status = await async_validate_pdf_signature(emb_sig, vc_official)
            trust_status = (
                "TRUSTED_OFFICIAL_MX"
                if getattr(official_status, "trusted", False)
                else "UNVERIFIED_CHAIN"
            )
        else:
            trust_status = "UNVERIFIED_CHAIN"

        covers_whole = (
            status.modification_level
            in (ModificationLevel.NONE, ModificationLevel.LTA_UPDATES)
            if hasattr(status, "modification_level")
            and status.modification_level is not None
            else bool(status.coverage)
        )

        inspected.append(
            InspectedSignature(
                field_name=emb_sig.field_name or "Firma",
                intact=bool(status.intact),
                cryptographically_valid=bool(status.valid),
                covers_whole_document=covers_whole,
                digest_algorithm=digest_algo,
                legacy_algorithm=legacy_algo,
                trust_status=trust_status,
                signed_at=getattr(status, "signer_reported_dt", None),
                timestamp=_extract_timestamp_info(status),
                certificate=CertificateValidateResponse(
                    valid=sat_res.valid,
                    ocsp_status=sat_res.ocsp_status,
                    validation_source=sat_res.validation_source,
                    rfc=sat_res.rfc,
                    nombre_titular=sat_res.nombre_titular,
                    issuer_name=sat_res.issuer_name,
                    authority_type=sat_res.authority_type,
                    serial_number_hex=sat_res.serial_number_hex,
                    valid_from=sat_res.valid_from,
                    valid_to=sat_res.valid_to,
                    detail=sat_res.detail,
                ),
            )
        )

    all_intact = all(s.intact and s.cryptographically_valid for s in inspected)

    return VerifyInspectResponse(
        filename=filename,
        pdf_sha256_hex=pdf_sha256_hex,
        signed=True,
        signature_count=len(inspected),
        all_intact=all_intact,
        nom151_attachments=nom151_attachments,
        signatures=inspected,
    )
