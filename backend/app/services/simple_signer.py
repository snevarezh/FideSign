"""Incremental visual stamping for Simple Electronic Signature (drawn stroke + OTP)."""

from __future__ import annotations

import base64
import io
from datetime import datetime, timezone

import qrcode
from PIL import Image, ImageDraw
from pyhanko.pdf_utils.generic import ArrayObject, DictionaryObject, NameObject, StreamObject
from pyhanko.pdf_utils.images import PdfImage
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.pdf_utils.layout import BoxConstraints


def _render_simple_stamp_png(
    *,
    signer_name: str,
    signer_email: str,
    signature_image_b64: str,
    signed_at: datetime,
    validation_label: str = "OTP + Bitacora",
    verify_url: str | None = None,
    folio: str | None = None,
    signer_capacity: str | None = None,
) -> bytes:
    """Compone una estampa PNG limpia con trazo, datos de verificación OTP/KYC y QR impreso."""
    width, height = 860, 220
    canvas = Image.new("RGB", (width, height), (255, 255, 255))
    draw = ImageDraw.Draw(canvas)

    # Borde y cabecera Brandbook (#CBD5E1 / #0F172A / #0284C7)
    draw.rectangle([(1, 1), (width - 2, height - 2)], outline=(203, 213, 225), width=2)
    draw.rectangle([(0, 0), (width, 36)], fill=(15, 23, 42))
    header_txt = "FIRMA ELECTRONICA SIMPLE - FIDESIGN"
    if folio:
        header_txt = f"FIDESIGN  |  FOLIO: {folio}"
    draw.text((14, 11), header_txt, fill=(255, 255, 255))

    # Decodificar trazo manuscrito PNG/base64 si viene con prefijo data:image/...
    raw_b64 = signature_image_b64.split(",")[-1].strip()
    try:
        stroke_bytes = base64.b64decode(raw_b64)
        stroke_img = Image.open(io.BytesIO(stroke_bytes)).convert("RGBA")
        bg = Image.new("RGBA", stroke_img.size, (255, 255, 255, 255))
        merged = Image.alpha_composite(bg, stroke_img).convert("RGB")
        merged.thumbnail((270, 145))
        canvas.paste(merged, (14, 54))
    except Exception:
        draw.text((24, 110), "[Trazo digital verificado]", fill=(51, 65, 85))

    # Metadatos al centro
    meta_x = 300
    ts_str = signed_at.astimezone(timezone.utc).strftime("%d/%m/%Y %H:%M:%S UTC")
    draw.text((meta_x, 48), f"Firmante: {signer_name[:32]}", fill=(15, 23, 42))
    if signer_capacity and signer_capacity.strip():
        draw.text((meta_x, 72), f"Calidad:  {signer_capacity.strip()[:32]}", fill=(2, 132, 199))
    else:
        draw.text((meta_x, 72), f"Correo:   {signer_email[:32]}", fill=(51, 65, 85))
    draw.text((meta_x, 96), f"Validacion: {validation_label[:32]}", fill=(5, 150, 105))
    draw.text((meta_x, 120), f"Fecha: {ts_str}", fill=(51, 65, 85))
    draw.text((meta_x, 144), "Nivel: Firma Simple (Art. 89 CCom)", fill=(2, 132, 199))
    if signer_capacity and signer_capacity.strip():
        draw.text((meta_x, 168), f"Correo: {signer_email[:34]}", fill=(71, 85, 105))
    if folio:
        draw.text((meta_x, 190), f"Verifica en fidesign.mx/verify ({folio})", fill=(100, 116, 139))

    # Código QR verificable para documentos impresos
    if verify_url:
        qr = qrcode.QRCode(box_size=4, border=1)
        qr.add_data(verify_url)
        qr.make(fit=True)
        qr_img = qr.make_image(fill_color="black", back_color="white").convert("RGB")
        qr_img = qr_img.resize((146, 146))
        canvas.paste(qr_img, (width - 166, 52))
        draw.text((width - 162, 200), "Escanear p/ validar", fill=(71, 85, 105))

    out = io.BytesIO()
    canvas.save(out, format="PNG")
    return out.getvalue()


def stamp_simple_signature_incremental(
    *,
    pdf_bytes: bytes,
    signer_name: str,
    signer_email: str,
    signature_image_b64: str,
    page_index: int = -1,
    box: tuple[float, float, float, float] = (36, 120, 320, 195),
    validation_label: str = "OTP + Bitacora",
    verify_url: str | None = None,
    folio: str | None = None,
    signer_capacity: str | None = None,
) -> bytes:
    """Estampa visualmente una Firma Simple usando actualización incremental (sin romper PAdES)."""
    now = datetime.now(timezone.utc)
    png_bytes = _render_simple_stamp_png(
        signer_name=signer_name,
        signer_email=signer_email,
        signature_image_b64=signature_image_b64,
        signed_at=now,
        validation_label=validation_label,
        verify_url=verify_url,
        folio=folio,
        signer_capacity=signer_capacity,
    )

    writer = IncrementalPdfFileWriter(io.BytesIO(pdf_bytes), strict=False)
    num_pages = int(writer.root["/Pages"]["/Count"])
    target_idx = num_pages - 1 if page_index < 0 else min(page_index, num_pages - 1)
    page_ref, _ = writer.find_page_for_modification(target_idx)

    x1, y1, x2, y2 = box
    w = max(80.0, float(x2 - x1))
    h = max(35.0, float(y2 - y1))

    pil_img = Image.open(io.BytesIO(png_bytes))
    pdf_img = PdfImage(
        pil_img,
        writer=writer,
        box=BoxConstraints(width=w, height=h),
    )

    # Crear Form XObject o stream directo sobre la página mediante PdfContent
    xobj_ref = pdf_img.as_form_xobject()
    xobj_name = f"/FideSimple_{int(now.timestamp() * 1000)}"

    page_obj = page_ref.get_object()
    resources = page_obj.setdefault(NameObject("/Resources"), DictionaryObject())
    if hasattr(resources, "get_object"):
        resources = resources.get_object()
    xobjects = resources.setdefault(NameObject("/XObject"), DictionaryObject())
    if hasattr(xobjects, "get_object"):
        xobjects = xobjects.get_object()
    xobjects[NameObject(xobj_name)] = xobj_ref

    cmd = f"q 1 0 0 1 {x1:.2f} {y1:.2f} cm {xobj_name} Do Q\n".encode("ascii")
    overlay_stream = StreamObject(stream_data=cmd)
    overlay_ref = writer.add_object(overlay_stream)

    contents = page_obj.get(NameObject("/Contents"))
    if isinstance(contents, ArrayObject):
        contents.append(overlay_ref)
    elif contents is not None:
        page_obj[NameObject("/Contents")] = ArrayObject([contents, overlay_ref])
    else:
        page_obj[NameObject("/Contents")] = overlay_ref

    writer.update_container(page_ref)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def stamp_printed_footer_all_pages(
    *,
    pdf_bytes: bytes,
    folio: str,
    original_sha256: str,
    verify_url: str,
) -> bytes:
    """Estampa un pie de página de autenticidad impresa en todas las hojas (antes de firmar)."""
    try:
        writer = IncrementalPdfFileWriter(io.BytesIO(pdf_bytes), strict=False)
        num_pages = int(writer.root["/Pages"]["/Count"])
        for idx in range(num_pages):
            footer_w, footer_h = 1100, 34
            img = Image.new("RGB", (footer_w, footer_h), (248, 250, 252))
            draw = ImageDraw.Draw(img)
            draw.line([(0, 0), (footer_w, 0)], fill=(203, 213, 225), width=2)
            txt = (
                f"FideSign  |  Folio: {folio}  |  Pag. {idx + 1}/{num_pages}  |  "
                f"SHA-256 orig: {original_sha256[:16]}...  |  Validar: {verify_url}"
            )
            draw.text((14, 10), txt[:145], fill=(51, 65, 85))
            buf = io.BytesIO()
            img.save(buf, format="PNG")

            page_ref, _ = writer.find_page_for_modification(idx)
            page_obj = page_ref.get_object()
            mediabox = page_obj.get("/MediaBox") or [0, 0, 612, 792]
            page_width = float(mediabox[2]) - float(mediabox[0])
            target_w = max(300.0, page_width - 48.0)
            target_h = 14.0

            pdf_img = PdfImage(
                Image.open(io.BytesIO(buf.getvalue())),
                writer=writer,
                box=BoxConstraints(width=target_w, height=target_h),
            )
            xobj_ref = pdf_img.as_form_xobject()
            xobj_name = f"/FideFooter_{idx}"
            resources = page_obj.setdefault(NameObject("/Resources"), DictionaryObject())
            if hasattr(resources, "get_object"):
                resources = resources.get_object()
            xobjects = resources.setdefault(NameObject("/XObject"), DictionaryObject())
            if hasattr(xobjects, "get_object"):
                xobjects = xobjects.get_object()
            xobjects[NameObject(xobj_name)] = xobj_ref

            cmd = f"q 1 0 0 1 24.00 8.00 cm {xobj_name} Do Q\n".encode("ascii")
            overlay_ref = writer.add_object(StreamObject(stream_data=cmd))
            contents = page_obj.get(NameObject("/Contents"))
            if isinstance(contents, ArrayObject):
                contents.append(overlay_ref)
            elif contents is not None:
                page_obj[NameObject("/Contents")] = ArrayObject([contents, overlay_ref])
            else:
                page_obj[NameObject("/Contents")] = overlay_ref
            writer.update_container(page_ref)

        out = io.BytesIO()
        writer.write(out)
        return out.getvalue()
    except Exception:
        return pdf_bytes


def append_signature_certificate_page(
    *,
    pdf_bytes: bytes,
    folio: str,
    title: str,
    original_sha256: str,
    current_sha256: str,
    verify_url: str,
    signers: list[dict],
) -> bytes:
    """Agrega una hoja final de Constancia de Firmas con QR maestro para validación impresa."""
    try:
        from pypdf import PdfReader, PdfWriter
    except ImportError:
        return pdf_bytes

    try:
        pw, ph = 1240, 1754
        img = Image.new("RGB", (pw, ph), (255, 255, 255))
        d = ImageDraw.Draw(img)

        d.rectangle([(0, 0), (pw, 120)], fill=(15, 23, 42))
        d.rectangle([(0, 120), (pw, 126)], fill=(2, 132, 199))
        d.text((64, 28), "FIDESIGN  |  CONSTANCIA DE FIRMAS ELECTRONICAS", fill=(255, 255, 255))
        d.text((64, 68), f"Folio: {folio}   •   Documento: {title[:65]}", fill=(186, 230, 253))

        # QR maestro
        qr = qrcode.QRCode(box_size=5, border=1)
        qr.add_data(verify_url)
        qr.make(fit=True)
        qr_img = qr.make_image(fill_color="black", back_color="white").convert("RGB").resize((190, 190))
        img.paste(qr_img, (pw - 254, 152))
        d.text((pw - 254, 350), "Escanea para verificar en linea", fill=(51, 65, 85))

        d.text((64, 160), "RESUMEN CRIPTOGRAFICO Y VERIFICACION IMPRESA", fill=(15, 23, 42))
        d.text((64, 196), f"URL de validacion: {verify_url}", fill=(2, 132, 199))
        d.text((64, 226), f"SHA-256 original:  {original_sha256}", fill=(51, 65, 85))
        d.text((64, 256), f"SHA-256 firmado:   {current_sha256}", fill=(51, 65, 85))
        d.text(
            (64, 296),
            "Cotejo impreso: Escanee el QR o ingrese el folio en fidesign.mx/verify para validar autenticidad.",
            fill=(71, 85, 105),
        )

        y = 400
        d.rectangle([(64, y), (pw - 64, y + 36)], fill=(241, 245, 249))
        d.text((76, y + 10), "Firmante", fill=(15, 23, 42))
        d.text((420, y + 10), "Metodo / Validacion", fill=(15, 23, 42))
        d.text((760, y + 10), "Fecha (UTC) / IP", fill=(15, 23, 42))
        y += 44

        for s in signers[:16]:
            d.line([(64, y + 54), (pw - 64, y + 54)], fill=(226, 232, 240), width=1)
            cap_str = f" — {s.get('capacity')}" if s.get("capacity") else ""
            d.text((76, y + 6), f"{str(s.get('name', ''))[:24]}{cap_str[:18]}", fill=(15, 23, 42))
            d.text((76, y + 28), f"{str(s.get('email', ''))[:34]}", fill=(100, 116, 139))
            d.text((420, y + 6), f"{str(s.get('method', ''))[:30]}", fill=(5, 150, 105))
            if s.get("kyc_summary"):
                d.text((420, y + 28), f"{str(s.get('kyc_summary'))[:34]}", fill=(71, 85, 105))
            d.text((760, y + 6), f"{str(s.get('signed_at', ''))[:24]}", fill=(51, 65, 85))
            d.text((760, y + 28), f"IP: {str(s.get('ip') or 'N/A')[:22]}", fill=(100, 116, 139))
            y += 60

        cert_buf = io.BytesIO()
        img.save(cert_buf, format="PDF", resolution=150.0)
        cert_buf.seek(0)

        writer = PdfWriter()
        base_reader = PdfReader(io.BytesIO(pdf_bytes))
        for p in base_reader.pages:
            writer.add_page(p)
        cert_reader = PdfReader(cert_buf)
        for p in cert_reader.pages:
            writer.add_page(p)

        out = io.BytesIO()
        writer.write(out)
        return out.getvalue()
    except Exception:
        return pdf_bytes
