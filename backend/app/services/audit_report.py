"""Generador PDF para Informe Técnico de Auditoría (Nivel 1) y Dictamen Técnico Formal (Nivel 2)."""

from __future__ import annotations

import hashlib
import io
from datetime import datetime, timezone
from typing import Any

import qrcode
from PIL import Image, ImageDraw, ImageFont


LEGAL_DISCLAIMER_PARAGRAPHS = [
    "1. NATURALEZA DEL DOCUMENTO: El presente Informe Técnico de Auditoría / Dictamen Técnico Criptográfico constituye un reporte objetivo de hechos y registros técnicos criptográficos procesados en la infraestructura de FideSign. NO constituye asesoría jurídica, opinión legal ni un peritaje judicial, ni implica obligación de ratificación judicial por parte de FideSign.",
    "2. ALCANCE DE LA GARANTÍA: FideSign acredita exclusivamente la integridad matemática (SHA-256), el momento del registro técnico y la validez criptográfica/OCSP de los certificados utilizados al momento de la firma. FideSign no avala la legalidad, veracidad ni el cumplimiento de las cláusulas contenidas en el documento firmado.",
    "3. ARQUITECTURA ZERO-KNOWLEDGE Y CUSTODIA DE CREDENCIALES: FideSign nunca solicita, almacena ni tiene acceso a la llave privada (.key) ni a la contraseña de la e.firma del firmante, por lo que no asume responsabilidad por el mal uso, préstamo o negligencia en el resguardo de dichas credenciales por parte del usuario.",
    "4. SIN COBERTURA DE LITIGIO: El servicio no incluye honorarios de abogados, peritos externos ni gastos o costas judiciales.",
]


def _load_font(size: int, bold: bool = False, mono: bool = False) -> ImageFont.ImageFont | ImageFont.FreeTypeFont:
    if mono:
        candidates = ["consola.ttf", "DejaVuSansMono.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"]
    elif bold:
        candidates = ["arialbd.ttf", "DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"]
    else:
        candidates = ["arial.ttf", "DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"]
    for path in candidates:
        try:
            return ImageFont.truetype(path, size=size)
        except Exception:
            continue
    return ImageFont.load_default()


def _wrap(text: str, max_chars: int) -> list[str]:
    words = text.split()
    lines: list[str] = []
    cur = ""
    for w in words:
        cand = f"{cur} {w}".strip()
        if len(cand) <= max_chars:
            cur = cand
        else:
            if cur:
                lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines or [""]


def _fmt_utc(dt: Any) -> str:
    if dt is None:
        return "N/A"
    if isinstance(dt, str):
        return dt[:19].replace("T", " ") + " UTC"
    if isinstance(dt, datetime):
        return dt.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    return str(dt)


def render_evidence_report_pdf(
    *,
    evidence: dict[str, Any],
    verify_url: str,
    formal_opinion: dict[str, Any] | None = None,
) -> tuple[bytes, str]:
    """Genera PDF del Informe Técnico de Auditoría (Nivel 1) o Dictamen Técnico Formal (Nivel 2)."""
    is_formal = formal_opinion is not None
    pw, ph = 1240, 1754
    mx = 72

    f_title = _load_font(26, bold=True)
    f_h2 = _load_font(18, bold=True)
    f_bold = _load_font(15, bold=True)
    f_body = _load_font(14, bold=False)
    f_mono = _load_font(13, mono=True)
    f_small = _load_font(12, bold=False)

    pages: list[Image.Image] = []
    now_utc = datetime.now(timezone.utc)

    def new_page(pnum: int) -> tuple[Image.Image, ImageDraw.ImageDraw, int]:
        img = Image.new("RGB", (pw, ph), (255, 255, 255))
        d = ImageDraw.Draw(img)
        d.rectangle([(0, 0), (pw, 122)], fill=(15, 23, 42))
        d.rectangle([(0, 122), (pw, 128)], fill=(2, 132, 199))
        header_title = (
            "FIDESIGN  |  DICTAMEN TECNICO CRIPTOGRAFICO FORMAL"
            if is_formal
            else "FIDESIGN  |  INFORME TECNICO DE AUDITORIA DE FIRMA"
        )
        d.text((mx, 28), header_title, font=f_title, fill=(255, 255, 255))
        sub = (
            f"Folio: {formal_opinion['folio']}  •  Emitido: {now_utc.strftime('%Y-%m-%d %H:%M UTC')}  •  Pag. {pnum}"
            if is_formal and formal_opinion
            else f"Expediente: {evidence['verification_uuid']}  •  Generado: {now_utc.strftime('%Y-%m-%d %H:%M UTC')}  •  Pag. {pnum}"
        )
        d.text((mx, 74), sub, font=f_body, fill=(186, 230, 253))
        return img, d, 156

    img, d, y = new_page(1)

    # QR de verificación pública en esquina superior derecha
    qr = qrcode.QRCode(box_size=4, border=1)
    qr.add_data(verify_url)
    qr.make(fit=True)
    qr_img = qr.make_image(fill_color="black", back_color="white").convert("RGB").resize((146, 146))
    img.paste(qr_img, (pw - mx - 146, y))
    d.text((pw - mx - 146, y + 152), "Verificar en linea", font=f_small, fill=(71, 85, 105))

    # Bloque 1: Identificación del expediente
    d.text((mx, y), "1. IDENTIFICACION DEL EXPEDIENTE", font=f_h2, fill=(15, 23, 42))
    y += 30
    d.text((mx, y), f"Documento: {str(evidence.get('title', 'Documento'))[:54]}", font=f_bold, fill=(15, 23, 42))
    y += 24
    d.text((mx, y), f"UUID Expediente: {evidence['verification_uuid']}", font=f_mono, fill=(51, 65, 85))
    y += 22
    d.text((mx, y), f"Estatus: {evidence.get('status', 'SIGNED')}  |  Tipo: {evidence.get('document_type', 'GENERAL')}", font=f_body, fill=(5, 150, 105))
    y += 22
    d.text((mx, y), f"Creacion (UTC): {_fmt_utc(evidence.get('created_at'))}   |   Cierre (UTC): {_fmt_utc(evidence.get('signed_at'))}", font=f_body, fill=(51, 65, 85))
    y += 22
    nom_ref = (
        "Constancia NOM-151 / PSC habilitada"
        if evidence.get("assurance_level") == "FULL_PSC_NOM151"
        else "Sin constancia NOM-151 (Nivel Operativo Art. 97 / Art. 89 CCom)"
    )
    d.text((mx, y), f"Respaldo normativo: {nom_ref}", font=f_body, fill=(2, 132, 199))
    y += 42

    if is_formal and formal_opinion:
        d.rounded_rectangle([(mx, y), (pw - mx, y + 114)], radius=10, outline=(2, 132, 199), width=2, fill=(224, 242, 254))
        d.text((mx + 18, y + 14), f"DESTINATARIO / AUTORIDAD: {formal_opinion['recipient_name'][:64]}", font=f_bold, fill=(15, 23, 42))
        d.text((mx + 18, y + 42), f"Motivo: {formal_opinion['reason']}   |   Referencia / Juicio: {formal_opinion.get('reference_number') or 'N/A'}", font=f_body, fill=(30, 58, 138))
        d.text((mx + 18, y + 70), f"Revision institucional FideSign: {formal_opinion.get('admin_notes') or 'Sin anomalias criptograficas ni de bitacora.'}"[:94], font=f_small, fill=(51, 65, 85))
        y += 136

    # Bloque 2: Integridad Criptográfica (SHA-256)
    d.text((mx, y), "2. INTEGRIDAD CRIPTOGRAFICA (SHA-256)", font=f_h2, fill=(15, 23, 42))
    y += 28
    d.rounded_rectangle([(mx, y), (pw - mx, y + 76)], radius=8, outline=(203, 213, 225), width=1, fill=(248, 250, 252))
    d.text((mx + 16, y + 14), f"SHA-256 Original: {evidence.get('original_sha256') or 'N/A'}", font=f_mono, fill=(15, 23, 42))
    d.text((mx + 16, y + 42), f"SHA-256 Firmado:  {evidence.get('signed_sha256') or 'N/A'}", font=f_mono, fill=(5, 150, 105))
    y += 98

    # Bloque 3: Evidencia por Firmante
    d.text((mx, y), "3. EVIDENCIA POR FIRMANTE Y VALIDACION OCSP / SAT", font=f_h2, fill=(15, 23, 42))
    y += 30

    sigs = evidence.get("signatures") or []
    pnum = 1
    for idx, s in enumerate(sigs, start=1):
        if y > ph - 260:
            pages.append(img)
            pnum += 1
            img, d, y = new_page(pnum)
        d.rounded_rectangle([(mx, y), (pw - mx, y + 104)], radius=8, outline=(203, 213, 225), width=1, fill=(255, 255, 255))
        d.text((mx + 16, y + 12), f"Firmante #{idx}: {str(s.get('signer_name', 'N/A'))[:58]}", font=f_bold, fill=(15, 23, 42))
        d.text((mx + 16, y + 38), f"RFC / Identificador: {s.get('signer_rfc', 'N/A')}   |   Serie .cer / Folio: {s.get('cert_serial_hex', 'N/A')}", font=f_mono, fill=(51, 65, 85))
        d.text((mx + 16, y + 62), f"Estatus OCSP/SAT: {s.get('ocsp_status', 'N/A')} ({s.get('validation_source', 'N/A')})   |   TSA NOM-151: {'Si' if s.get('tsa_applied') else 'No'}", font=f_body, fill=(5, 150, 105))
        d.text((mx + 16, y + 82), f"Fecha/Hora firma (UTC): {_fmt_utc(s.get('signed_at'))}", font=f_small, fill=(71, 85, 105))
        y += 116

    # Bloque 4: Instrucciones de Verificación Independiente
    if y > ph - 360:
        pages.append(img)
        pnum += 1
        img, d, y = new_page(pnum)

    d.text((mx, y), "4. VERIFICACION INDEPENDIENTE", font=f_h2, fill=(15, 23, 42))
    y += 28
    verif_text = (
        f"a) Adobe Acrobat Reader: Abra el PDF firmado en Adobe Acrobat Reader y abra el Panel de Firmas para validar matematicamente la firma PAdES (ISO 32000). "
        f"b) Portal Publico FideSign: Ingrese a {verify_url} o escanee el codigo QR de este documento para cotejar los hashes SHA-256 y la bitacora inmutable."
    )
    for line in _wrap(verif_text, 106):
        d.text((mx, y), line, font=f_small, fill=(51, 65, 85))
        y += 20
    y += 16

    # Bloque 5: Delimitación Legal de Responsabilidad
    if y > ph - 340:
        pages.append(img)
        pnum += 1
        img, d, y = new_page(pnum)

    d.rounded_rectangle([(mx, y), (pw - mx, ph - 96)], radius=10, outline=(15, 23, 42), width=2, fill=(248, 250, 252))
    d.text((mx + 18, y + 14), "5. SELLO INSTITUCIONAL Y DELIMITACION DE RESPONSABILIDAD", font=f_bold, fill=(15, 23, 42))
    dy = y + 42
    for para in LEGAL_DISCLAIMER_PARAGRAPHS:
        for line in _wrap(para, 102):
            if dy < ph - 114:
                d.text((mx + 18, dy), line, font=f_small, fill=(51, 65, 85))
                dy += 18
        dy += 6

    report_seed = f"{evidence['verification_uuid']}|{evidence.get('signed_sha256')}|{now_utc.isoformat()}|{formal_opinion['folio'] if formal_opinion else 'NIVEL1'}"
    report_sha = hashlib.sha256(report_seed.encode("utf-8")).hexdigest()
    d.text((mx, ph - 72), f"Huella de integridad del reporte (SHA-256): {report_sha}", font=f_mono, fill=(15, 23, 42))
    d.text((mx, ph - 48), "Emitido por infraestructura tecnologica FideSign (fidesign.mx) • Arquitectura Zero-Knowledge", font=f_small, fill=(100, 116, 139))
    pages.append(img)

    out = io.BytesIO()
    pages[0].save(out, format="PDF", resolution=150.0, save_all=True, append_images=pages[1:])
    return out.getvalue(), report_sha
