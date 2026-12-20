"""REST endpoints for SAT certificate validation and two-step PAdES signing."""

import base64
from datetime import datetime

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile

from app.core.config import Settings, get_settings
from app.db.database import DEFAULT_MVP_TENANT_ID
from app.schemas.signing import (
    CertificateValidateRequest,
    CertificateValidateResponse,
    DocumentFinalizeRequest,
    DocumentPrepareResponse,
)
from app.services.auth import AuthenticatedActor, get_current_user
from app.services.pades_signer import finalize_pades_signing, prepare_pades_signing
from app.services.plans import consume_signature_credit_or_quota, enforce_signature_quota
from app.services.sat_validator import validate_sat_certificate
from app.services.simple_signer import stamp_simple_signature_incremental

router = APIRouter(prefix="/v1", tags=["signing"])


@router.post("/certificates/validate", response_model=CertificateValidateResponse)
async def validate_certificate(
    payload: CertificateValidateRequest,
    settings: Settings = Depends(get_settings),
) -> CertificateValidateResponse:
    """Valida un certificado .cer público contra vigencia local y OCSP/CRL del SAT."""
    try:
        cer_bytes = base64.b64decode(payload.certificate_der_base64, validate=True)
        res = await validate_sat_certificate(cer_bytes, settings)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Certificado inválido: {exc}") from exc

    return CertificateValidateResponse(
        valid=res.valid,
        ocsp_status=res.ocsp_status,
        validation_source=res.validation_source,
        rfc=res.rfc,
        nombre_titular=res.nombre_titular,
        issuer_name=res.issuer_name,
        authority_type=res.authority_type,
        serial_number_hex=res.serial_number_hex,
        valid_from=res.valid_from,
        valid_to=res.valid_to,
        detail=res.detail,
    )


@router.post("/documents/prepare", response_model=DocumentPrepareResponse)
async def prepare_document_signature(
    pdf_file: UploadFile = File(...),
    certificate_der_base64: str = Form(...),
    document_type: str = Form("GENERAL"),
    declared_celebration_at: str | None = Form(None),
    effective_at: str | None = Form(None),
    actor: AuthenticatedActor = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> DocumentPrepareResponse:
    """Paso 1 PAdES: valida .cer, reserva el campo /Sig en el PDF y devuelve signed_attrs."""
    try:
        cer_bytes = base64.b64decode(certificate_der_base64, validate=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="certificate_der_base64 inválido.") from exc

    parsed_celebration: datetime | None = None
    parsed_effective: datetime | None = None
    try:
        if declared_celebration_at:
            parsed_celebration = datetime.fromisoformat(declared_celebration_at.replace("Z", "+00:00"))
        if effective_at:
            parsed_effective = datetime.fromisoformat(effective_at.replace("Z", "+00:00"))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Formato de fecha ISO-8601 inválido.") from exc

    if actor is not None:
        await enforce_signature_quota(
            tenant_id=actor.tenant_id,
            plan_code=actor.plan,
            role=actor.role,
            retention_days=actor.retention_days,
        )

    try:
        cert_result = await validate_sat_certificate(cer_bytes, settings)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if not cert_result.valid:
        raise HTTPException(
            status_code=422,
            detail=f"Certificado rechazado ({cert_result.ocsp_status}): {cert_result.detail or 'No vigente o revocado.'}",
        )

    pdf_bytes = await pdf_file.read()
    if not pdf_bytes.startswith(b"%PDF"):
        raise HTTPException(status_code=400, detail="El archivo cargado no es un PDF válido.")

    try:
        session_id, signed_attrs_der, doc_digest = await prepare_pades_signing(
            pdf_bytes=pdf_bytes,
            cer_bytes=cer_bytes,
            filename=pdf_file.filename or "documento.pdf",
            settings=settings,
            tenant_id=actor.tenant_id if actor else DEFAULT_MVP_TENANT_ID,
            signer_name=cert_result.nombre_titular,
            signer_rfc=cert_result.rfc,
            issuer_name=cert_result.issuer_name,
            authority_type=cert_result.authority_type,
            cert_serial_hex=cert_result.serial_number_hex,
            ocsp_status=cert_result.ocsp_status,
            validation_source=cert_result.validation_source,
            cert_valid_from=cert_result.valid_from,
            document_type=document_type,
            declared_celebration_at=parsed_celebration,
            effective_at=parsed_effective,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"No se pudo preparar el contenedor PAdES del PDF: {exc}",
        ) from exc

    return DocumentPrepareResponse(
        session_id=session_id,
        signed_attrs_base64=base64.b64encode(signed_attrs_der).decode("ascii"),
        document_digest_hex=doc_digest.hex(),
        certificate=CertificateValidateResponse(
            valid=cert_result.valid,
            ocsp_status=cert_result.ocsp_status,
            validation_source=cert_result.validation_source,
            rfc=cert_result.rfc,
            nombre_titular=cert_result.nombre_titular,
            issuer_name=cert_result.issuer_name,
            authority_type=cert_result.authority_type,
            serial_number_hex=cert_result.serial_number_hex,
            valid_from=cert_result.valid_from,
            valid_to=cert_result.valid_to,
            detail=cert_result.detail,
        ),
    )


@router.post("/documents/finalize")
async def finalize_document_signature(
    payload: DocumentFinalizeRequest,
    settings: Settings = Depends(get_settings),
    actor: AuthenticatedActor = Depends(get_current_user),
) -> Response:
    """Paso 2 PAdES: inyecta la firma generada en cliente y retorna el PDF firmado."""
    try:
        signature_bytes = base64.b64decode(payload.signature_base64, validate=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="signature_base64 inválido.") from exc

    if actor is not None:
        await consume_signature_credit_or_quota(
            tenant_id=actor.tenant_id,
            plan_code=actor.plan,
            role=actor.role,
            retention_days=actor.retention_days,
            description="Firma individual e.firma PAdES",
            charge=True,
        )

    try:
        signed_pdf_bytes, signed_filename, signed_sha256, verification_uuid = await finalize_pades_signing(
            session_id=payload.session_id,
            signature_bytes=signature_bytes,
            settings=settings,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Error al ensamblar el PDF PAdES: {exc}",
        ) from exc

    base_url = settings.frontend_base_url.rstrip("/")
    return Response(
        content=signed_pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{signed_filename}"',
            "X-FideSign-Signed-Sha256": signed_sha256,
            "X-FideSign-Filename": signed_filename,
            "X-FideSign-Verification-Uuid": verification_uuid,
            "X-FideSign-Verify-Url": f"{base_url}/verify/{verification_uuid}",
        },
    )


@router.post("/documents/simple")
async def sign_document_simple(
    pdf_file: UploadFile = File(...),
    signature_image_b64: str = Form(...),
    signer_name: str = Form(""),
    actor: AuthenticatedActor = Depends(get_current_user),
) -> Response:
    """Estampa Firma Electrónica Simple (trazo) de forma incremental en un PDF individual."""
    import hashlib

    pdf_bytes = await pdf_file.read()
    if not pdf_bytes.startswith(b"%PDF"):
        raise HTTPException(status_code=400, detail="El archivo cargado no es un PDF válido.")

    await consume_signature_credit_or_quota(
        tenant_id=actor.tenant_id,
        plan_code=actor.plan,
        role=actor.role,
        retention_days=actor.retention_days,
        description="Firma Simple individual",
        charge=True,
    )

    display_name = signer_name.strip() or actor.full_name or actor.email
    stamped = stamp_simple_signature_incremental(
        pdf_bytes=pdf_bytes,
        signer_name=display_name,
        signer_email=actor.email,
        signature_image_b64=signature_image_b64,
        page_index=-1,
        box=(36, 36, 300, 112),
    )
    sha_hex = hashlib.sha256(stamped).hexdigest()
    orig_name = (pdf_file.filename or "documento.pdf").rsplit(".", 1)[0]
    out_name = f"{orig_name}_firma_simple.pdf"
    return Response(
        content=stamped,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{out_name}"',
            "X-FideSign-Signed-Sha256": sha_hex,
            "X-FideSign-Filename": out_name,
        },
    )
