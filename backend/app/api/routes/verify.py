"""Public universal PDF signature verification and forensic evidence endpoints."""

import json
from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile

from app.core.config import Settings, get_settings
from app.schemas.verify import EvidencePageResponse, VerifyInspectResponse
from app.services.audit_report import render_evidence_report_pdf
from app.services.auth import AuthenticatedActor, get_current_user
from app.services.evidence_store import (
    db_get_document_storage_info,
    db_get_evidence_by_uuid,
    verify_evidence_hash_chain,
)
from app.services.pdf_inspector import inspect_pdf_signatures
from app.services.plans import increment_verification_usage
from app.services.storage import get_storage_provider

router = APIRouter(prefix="/v1/verify", tags=["verify"])


@router.get("/{verification_uuid}", response_model=EvidencePageResponse)
async def get_evidence_page(verification_uuid: UUID) -> EvidencePageResponse:
    """Retorna la Página de Evidencias pública para un documento firmado por UUID."""
    data = await db_get_evidence_by_uuid(str(verification_uuid))
    if data is None:
        raise HTTPException(
            status_code=404,
            detail="No se encontró constancia de verificación para este UUID.",
        )
    return EvidencePageResponse(**data)


@router.get("/{verification_uuid}/bundle")
async def download_forensic_bundle(verification_uuid: UUID) -> Response:
    """Descarga el Expediente Pericial en JSON con la bitácora y verificación de hash chain."""
    data = await db_get_evidence_by_uuid(str(verification_uuid))
    if data is None:
        raise HTTPException(
            status_code=404,
            detail="No se encontró expediente para este UUID.",
        )

    chain_valid = verify_evidence_hash_chain(data["events"])
    bundle = {
        "schema_version": "fidesign.evidence.v1",
        "hash_chain_valid": chain_valid,
        **data,
    }
    payload = json.dumps(bundle, default=str, indent=2, ensure_ascii=False)
    filename = f"expediente_{verification_uuid}.json"
    return Response(
        content=payload.encode("utf-8"),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/{verification_uuid}/pdf")
async def download_verified_pdf(
    verification_uuid: UUID,
    settings: Settings = Depends(get_settings),
) -> Response:
    """Descarga el PDF firmado almacenado en GCS/Storage para cotejo pericial."""
    info = await db_get_document_storage_info(str(verification_uuid))
    if info is None:
        raise HTTPException(
            status_code=404,
            detail="El PDF binario no se encuentra almacenado o expiró por política de retención.",
        )
    storage_path, title = info
    storage = get_storage_provider(settings)
    pdf_bytes = await storage.read_pdf(storage_path)
    if pdf_bytes is None:
        raise HTTPException(
            status_code=404,
            detail="El PDF binario fue purgado o no está disponible en Storage.",
        )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{title}"'},
    )


@router.get("/{verification_uuid}/audit-report.pdf")
async def download_audit_report_pdf(
    verification_uuid: UUID,
    settings: Settings = Depends(get_settings),
) -> Response:
    """Nivel 1 (Autoservicio): Descarga el Informe Técnico de Auditoría en PDF."""
    data = await db_get_evidence_by_uuid(str(verification_uuid))
    if data is None:
        raise HTTPException(
            status_code=404,
            detail="No se encontró expediente de verificación para este UUID.",
        )
    if str(data.get("status", "")).upper() not in ("SIGNED", "COMPLETED"):
        raise HTTPException(
            status_code=400,
            detail="El Informe Técnico de Auditoría solo está disponible cuando el documento está completado/firmado.",
        )

    verify_url = f"{settings.frontend_base_url.rstrip('/')}/verify/{verification_uuid}"
    pdf_bytes, _sha = render_evidence_report_pdf(
        evidence=data,
        verify_url=verify_url,
        formal_opinion=None,
    )
    filename = f"Informe_Auditoria_{str(verification_uuid)[:8].upper()}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/inspect", response_model=VerifyInspectResponse)
async def inspect_signed_pdf(
    pdf_file: UploadFile = File(...),
    settings: Settings = Depends(get_settings),
    actor: AuthenticatedActor = Depends(get_current_user),
) -> VerifyInspectResponse:
    """Inspecciona cualquier PDF firmado (PAdES/e.firma) — libre uso para usuarios registrados."""
    await increment_verification_usage(actor.tenant_id)
    pdf_bytes = await pdf_file.read()
    if not pdf_bytes.startswith(b"%PDF"):
        raise HTTPException(status_code=400, detail="El archivo cargado no es un PDF válido.")

    try:
        return await inspect_pdf_signatures(
            pdf_bytes=pdf_bytes,
            filename=pdf_file.filename or "documento.pdf",
            settings=settings,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"No se pudieron leer las firmas del PDF: {exc}",
        ) from exc
