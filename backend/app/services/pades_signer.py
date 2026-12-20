"""Two-step Zero-Knowledge PAdES PDF assembly service using pyHanko."""

from __future__ import annotations

import hashlib
import io
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from asn1crypto import cms, core, x509 as asn1_x509
from pyhanko import stamp
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.sign import fields, signers
from pyhanko.sign.fields import SigSeedSubFilter
from pyhanko.sign.signers.pdf_signer import PdfTBSDocument
from pyhanko.sign.validation.dss import DocumentSecurityStore
from pyhanko_certvalidator.registry import SimpleCertificateStore

from app.core.config import Settings
from app.db.database import DEFAULT_MVP_TENANT_ID
from app.services.evidence_store import (
    db_pop_pades_session,
    db_record_signed_document,
    db_save_pades_session,
)
from app.services.pdf_inspector import verify_pdf_cryptographic_integrity
from app.services.sat_validator import fetch_certificate_chain_der, fetch_revinfo_der
from app.services.storage import get_storage_provider
from app.services.timestamp import get_timestamp_provider

# Los certificados e.firma del SAT codifican OID 2.5.4.45 (unique_identifier / RFC)
# como PrintableString (tag 19) en lugar de OctetBitString (tag 3) de RFC 5280.
# Permitir Any preserva los bytes DER exactos sin romper el parser de asn1crypto/pyHanko.
asn1_x509.NameTypeAndValue._oid_specs["unique_identifier"] = core.Any


@dataclass
class PadesSigningSession:
    """Estado temporal de una firma PAdES en curso (sin llaves privadas)."""

    session_id: str
    tenant_id: str
    created_at: float
    filename: str
    document_type: str
    declared_celebration_at: datetime | None
    effective_at: datetime | None
    original_sha256: str
    cer_bytes: bytes
    chain_der: list[bytes]
    prepared_digest: signers.pdf_byterange.PreparedByteRangeDigest
    signed_attrs_der: bytes
    output_pdf_bytes: bytes
    signer_name: str
    signer_rfc: str
    issuer_name: str
    authority_type: str
    cert_serial_hex: str
    ocsp_status: str
    validation_source: str


_SESSIONS: dict[str, PadesSigningSession] = {}


def _cleanup_expired_sessions(ttl_seconds: int) -> None:
    now = time.time()
    expired = [
        sid
        for sid, session in _SESSIONS.items()
        if (now - session.created_at) > ttl_seconds
    ]
    for sid in expired:
        _SESSIONS.pop(sid, None)


def _get_signature_byte_length(asn1_cert: asn1_x509.Certificate) -> int:
    bit_size = getattr(asn1_cert.public_key, "bit_size", 2048)
    return max(256, (bit_size + 7) // 8)


def _build_cert_registry(chain_der: list[bytes]) -> SimpleCertificateStore | None:
    if not chain_der:
        return None
    store = SimpleCertificateStore()
    for cert_der in chain_der:
        try:
            store.register(asn1_x509.Certificate.load(cert_der))
        except Exception:
            continue
    return store


def _build_qr_stamp_style(signer_capacity: str | None = None) -> stamp.QRStampStyle:
    cap_line = f"\nCalidad: {signer_capacity[:40]}" if signer_capacity and signer_capacity.strip() else ""
    return stamp.QRStampStyle(
        stamp_text=(
            "FIRMADO CON E.FIRMA (FIDESIGN)\n"
            "Titular: %(signer)s\n"
            "RFC: %(rfc)s"
            f"{cap_line}\n"
            "Fecha: %(ts)s\n"
            "Verificar: %(url)s"
        ),
        border_width=1,
        border_color=(0.15, 0.23, 0.35),
        background_opacity=0.9,
    )


def _validate_three_dates_rules(
    *,
    document_type: str,
    declared_celebration_at: datetime | None,
    cert_valid_from: datetime | None,
) -> None:
    norm_type = document_type.upper()
    if norm_type == "PAGARE" and declared_celebration_at is None:
        raise ValueError(
            "Para pagarés (Art. 170 LGTOC) es obligatorio indicar la fecha de celebración/suscripción."
        )

    if declared_celebration_at is not None:
        now = datetime.now(timezone.utc)
        if declared_celebration_at > now + timedelta(minutes=5):
            raise ValueError(
                "La fecha de celebración declarada no puede ser futura."
            )
        if (
            norm_type in ("PAGARE", "ACTA")
            and cert_valid_from is not None
            and declared_celebration_at < cert_valid_from
        ):
            raise ValueError(
                "Para pagarés/actas, la fecha de celebración no puede ser anterior a la emisión del certificado."
            )


async def prepare_pades_signing(
    pdf_bytes: bytes,
    cer_bytes: bytes,
    filename: str,
    settings: Settings,
    tenant_id: str = DEFAULT_MVP_TENANT_ID,
    signer_name: str = "Titular e.firma",
    signer_rfc: str = "N/A",
    issuer_name: str = "Desconocido",
    authority_type: str = "SAT",
    cert_serial_hex: str = "",
    ocsp_status: str = "UNKNOWN",
    validation_source: str = "LOCAL_VALIDITY",
    cert_valid_from: datetime | None = None,
    document_type: str = "GENERAL",
    declared_celebration_at: datetime | None = None,
    effective_at: datetime | None = None,
    sig_page: int = -1,
    sig_box: tuple[float, float, float, float] = (36, 36, 420, 108),
    signer_capacity: str | None = None,
) -> tuple[str, bytes, bytes]:
    """Prepara el contenedor PAdES + sello QR + cadena SAT y guarda la sesión."""
    _validate_three_dates_rules(
        document_type=document_type,
        declared_celebration_at=declared_celebration_at,
        cert_valid_from=cert_valid_from,
    )

    _cleanup_expired_sessions(settings.pades_session_ttl_seconds)
    original_sha256 = hashlib.sha256(pdf_bytes).hexdigest()

    asn1_cert = asn1_x509.Certificate.load(cer_bytes)
    sig_len = _get_signature_byte_length(asn1_cert)
    chain_der = await fetch_certificate_chain_der(
        cer_bytes, timeout=settings.sat_ocsp_timeout_seconds
    )
    cert_registry = _build_cert_registry(chain_der)

    external_signer = signers.ExternalSigner(
        signing_cert=asn1_cert,
        cert_registry=cert_registry,
        signature_value=sig_len,
    )

    verification_uuid = str(uuid.uuid4())
    field_name = f"FideSign_{verification_uuid[:8]}"
    base_url = settings.frontend_base_url.rstrip("/")
    verify_url = f"{base_url}/verify/{verification_uuid}"

    writer = IncrementalPdfFileWriter(io.BytesIO(pdf_bytes))
    pdf_signer = signers.PdfSigner(
        signers.PdfSignatureMetadata(
            field_name=field_name,
            md_algorithm="sha256",
            subfilter=SigSeedSubFilter.PADES,
            reason="Firma electrónica avanzada con e.firma (FideSign)",
            location="México",
        ),
        signer=external_signer,
        new_field_spec=fields.SigFieldSpec(
            sig_field_name=field_name,
            on_page=sig_page,
            box=sig_box,
        ),
        stamp_style=_build_qr_stamp_style(signer_capacity),
    )

    prepared_digest, _tbs_doc, output = await pdf_signer.async_digest_doc_for_signing(
        writer,
        appearance_text_params={
            "url": verify_url,
            "signer": signer_name[:42],
            "rfc": signer_rfc,
        },
    )
    signed_attrs = await external_signer.signed_attrs(
        prepared_digest.document_digest,
        "sha256",
        use_pades=True,
    )
    signed_attrs_der = signed_attrs.dump()

    output.seek(0)
    output_pdf_bytes = output.read()

    saved_in_db = await db_save_pades_session(
        session_id=verification_uuid,
        tenant_id=tenant_id,
        filename=filename,
        document_type=document_type.upper(),
        declared_celebration_at=declared_celebration_at,
        effective_at=effective_at,
        original_sha256=original_sha256,
        cer_bytes=cer_bytes,
        chain_der=chain_der,
        prepared_digest=prepared_digest,
        signed_attrs_der=signed_attrs_der,
        output_pdf_bytes=output_pdf_bytes,
        signer_name=signer_name,
        signer_rfc=signer_rfc,
        issuer_name=issuer_name,
        authority_type=authority_type,
        cert_serial_hex=cert_serial_hex,
        ocsp_status=ocsp_status,
        validation_source=validation_source,
        ttl_seconds=settings.pades_session_ttl_seconds,
    )

    if not saved_in_db:
        _SESSIONS[verification_uuid] = PadesSigningSession(
            session_id=verification_uuid,
            tenant_id=tenant_id,
            created_at=time.time(),
            filename=filename,
            document_type=document_type.upper(),
            declared_celebration_at=declared_celebration_at,
            effective_at=effective_at,
            original_sha256=original_sha256,
            cer_bytes=cer_bytes,
            chain_der=chain_der,
            prepared_digest=prepared_digest,
            signed_attrs_der=signed_attrs_der,
            output_pdf_bytes=output_pdf_bytes,
            signer_name=signer_name,
            signer_rfc=signer_rfc,
            issuer_name=issuer_name,
            authority_type=authority_type,
            cert_serial_hex=cert_serial_hex,
            ocsp_status=ocsp_status,
            validation_source=validation_source,
        )

    return verification_uuid, signed_attrs_der, prepared_digest.document_digest


async def finalize_pades_signing(
    session_id: str,
    signature_bytes: bytes,
    settings: Settings,
) -> tuple[bytes, str, str, str]:
    """Inyecta la firma, valida integridad PAdES, guarda en Storage/Neon y retorna (pdf_bytes, filename, sha256, verification_uuid)."""
    _cleanup_expired_sessions(settings.pades_session_ttl_seconds)

    db_session = await db_pop_pades_session(session_id)
    if db_session is not None:
        session = PadesSigningSession(
            session_id=db_session["session_id"],
            tenant_id=db_session["tenant_id"],
            created_at=time.time(),
            filename=db_session["filename"],
            document_type=db_session["document_type"],
            declared_celebration_at=db_session["declared_celebration_at"],
            effective_at=db_session["effective_at"],
            original_sha256=db_session["original_sha256"],
            cer_bytes=db_session["cer_bytes"],
            chain_der=db_session["chain_der"],
            prepared_digest=db_session["prepared_digest"],
            signed_attrs_der=db_session["signed_attrs_der"],
            output_pdf_bytes=db_session["output_pdf_bytes"],
            signer_name=db_session["signer_name"],
            signer_rfc=db_session["signer_rfc"],
            issuer_name=db_session["issuer_name"],
            authority_type=db_session["authority_type"],
            cert_serial_hex=db_session["cert_serial_hex"],
            ocsp_status=db_session["ocsp_status"],
            validation_source=db_session["validation_source"],
        )
    else:
        mem_session = _SESSIONS.pop(session_id, None)
        if mem_session is None:
            raise KeyError("La sesión de firma no existe o expiró. Intenta nuevamente.")
        session = mem_session

    asn1_cert = asn1_x509.Certificate.load(session.cer_bytes)
    signed_attrs = cms.CMSAttributes.load(session.signed_attrs_der)
    cert_registry = _build_cert_registry(session.chain_der)

    external_signer = signers.ExternalSigner(
        signing_cert=asn1_cert,
        cert_registry=cert_registry,
        signature_value=signature_bytes,
    )

    tsa_provider = get_timestamp_provider(settings)
    timestamper = tsa_provider.get_pyhanko_timestamper()
    tsa_applied = False

    if timestamper is not None:
        try:
            cms_obj = await external_signer.async_sign_prescribed_attributes(
                "sha256",
                signed_attrs=signed_attrs,
                timestamper=timestamper,
            )
            tsa_applied = True
        except Exception:
            # No bloquear la firma del usuario si el servidor TSA falla o hace timeout
            cms_obj = await external_signer.async_sign_prescribed_attributes(
                "sha256",
                signed_attrs=signed_attrs,
            )
    else:
        cms_obj = await external_signer.async_sign_prescribed_attributes(
            "sha256",
            signed_attrs=signed_attrs,
        )

    output_stream = io.BytesIO(session.output_pdf_bytes)
    await PdfTBSDocument.async_finish_signing(
        output_stream,
        session.prepared_digest,
        cms_obj,
    )

    # Embeber diccionario DSS (PAdES-LTV) con cadena CA y evidencia OCSP/CRL del SAT
    try:
        ocsps_der, crls_der = await fetch_revinfo_der(
            session.cer_bytes, timeout=settings.sat_ocsp_timeout_seconds
        )
        chain_certs = [asn1_cert]
        for c_der in session.chain_der:
            try:
                chain_certs.append(asn1_x509.Certificate.load(c_der))
            except Exception:
                continue
        if len(chain_certs) > 1 or ocsps_der or crls_der:
            output_stream.seek(0)
            DocumentSecurityStore.add_dss(
                output_stream,
                sig_contents=cms_obj["content"]["signer_infos"][0]["signature"].native
                if False
                else cms_obj.dump(),
                certs=chain_certs,
                ocsps=ocsps_der or None,
                crls=crls_der or None,
                force_write=True,
            )
    except Exception:
        pass

    signed_pdf_bytes = output_stream.getvalue()
    if not await verify_pdf_cryptographic_integrity(signed_pdf_bytes):
        raise ValueError(
            "La firma PAdES ensamblada no superó la verificación criptográfica de integridad."
        )

    signed_sha256 = hashlib.sha256(signed_pdf_bytes).hexdigest()
    base_name = session.filename.rsplit(".", 1)[0] if "." in session.filename else session.filename
    signed_filename = f"{base_name}_firmado.pdf"

    storage = get_storage_provider(settings)
    object_key = f"{session.tenant_id}/{session.session_id}/{signed_filename}"
    storage_path = await storage.save_pdf(object_key, signed_pdf_bytes)

    await db_record_signed_document(
        tenant_id=session.tenant_id,
        verification_uuid=session.session_id,
        title=signed_filename,
        document_type=session.document_type,
        original_sha256=session.original_sha256,
        signed_sha256=signed_sha256,
        storage_path=storage_path,
        declared_celebration_at=session.declared_celebration_at,
        effective_at=session.effective_at,
        signer_rfc=session.signer_rfc,
        signer_name=session.signer_name,
        issuer_name=session.issuer_name,
        authority_type=session.authority_type,
        cert_serial_hex=session.cert_serial_hex,
        ocsp_status=session.ocsp_status,
        validation_source=session.validation_source,
        tsa_applied=tsa_applied,
    )

    return signed_pdf_bytes, signed_filename, signed_sha256, session.session_id
