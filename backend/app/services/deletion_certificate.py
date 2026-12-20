"""Generación y registro de Actas de Borrado Definitivo e Irrecuperable (NIST SP 800-88 / LFPDPPP)."""

from __future__ import annotations

import hashlib
import io
import json
import secrets
from datetime import datetime, timezone
from typing import Any

from PIL import Image, ImageDraw, ImageFont


def generate_variable_challenge_word() -> str:
    """Genera una palabra de confirmación variable única (ej. PURGAR-7K4M)."""
    prefixes = ("PURGAR", "BORRAR", "VACIAR", "DESTRUIR")
    alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
    prefix = secrets.choice(prefixes)
    suffix = "".join(secrets.choice(alphabet) for _ in range(4))
    return f"{prefix}-{suffix}"


def _load_font(size: int, bold: bool = False) -> ImageFont.ImageFont | ImageFont.FreeTypeFont:
    candidates = (
        ["arialbd.ttf", "DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"]
        if bold
        else ["arial.ttf", "DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"]
    )
    for path in candidates:
        try:
            return ImageFont.truetype(path, size=size)
        except Exception:
            continue
    return ImageFont.load_default()


async def create_deletion_certificate(
    conn: Any,
    *,
    tenant_id: str,
    scope: str,
    actor_user_id: str | None,
    actor_email: str | None,
    deletion_method: str,
    standard_reference: str,
    challenge_word: str | None,
    files_summary: list[dict[str, Any]],
) -> dict[str, Any]:
    """Registra un Acta de Borrado en deletion_certificates y retorna sus metadatos."""
    now = datetime.now(timezone.utc)
    rand_code = secrets.token_hex(2).upper()
    folio = f"ACTA-BORRADO-{now.strftime('%Y%m%d%H%M')}-{rand_code}"
    total_files = len(files_summary)
    total_bytes = sum(int(f.get("size_bytes") or 0) for f in files_summary)

    canonical_payload = {
        "folio": folio,
        "tenant_id": tenant_id,
        "scope": scope,
        "actor_email": actor_email or "sistema-retencion",
        "deletion_method": deletion_method,
        "standard_reference": standard_reference,
        "challenge_word": challenge_word,
        "total_files": total_files,
        "total_bytes": total_bytes,
        "files": files_summary,
        "timestamp_utc": now.isoformat(),
    }
    cert_sha256 = hashlib.sha256(
        json.dumps(canonical_payload, sort_keys=True, ensure_ascii=False).encode("utf-8")
    ).hexdigest()

    uid = actor_user_id if actor_user_id and not str(actor_user_id).startswith("apikey:") else None

    cur = await conn.execute(
        """
        INSERT INTO deletion_certificates (
            tenant_id, folio, scope, actor_user_id, actor_email,
            deletion_method, standard_reference, challenge_word,
            total_files, total_bytes, files_summary_json, certificate_sha256, created_at
        )
        VALUES (%s::uuid, %s, %s, %s::uuid, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s)
        RETURNING id::text, created_at
        """,
        (
            tenant_id,
            folio,
            scope,
            uid,
            actor_email,
            deletion_method,
            standard_reference,
            challenge_word,
            total_files,
            total_bytes,
            json.dumps(files_summary, ensure_ascii=False),
            cert_sha256,
            now,
        ),
    )
    row = await cur.fetchone()
    return {
        "id": row[0],
        "folio": folio,
        "scope": scope,
        "actor_email": actor_email,
        "deletion_method": deletion_method,
        "standard_reference": standard_reference,
        "challenge_word": challenge_word,
        "total_files": total_files,
        "total_bytes": total_bytes,
        "files_summary": files_summary,
        "certificate_sha256": cert_sha256,
        "created_at": row[1].isoformat() if hasattr(row[1], "isoformat") else str(row[1]),
    }


def _wrap_text(text: str, max_chars: int) -> list[str]:
    words = text.split()
    lines: list[str] = []
    current = ""
    for w in words:
        candidate = f"{current} {w}".strip()
        if len(candidate) <= max_chars:
            current = candidate
        else:
            if current:
                lines.append(current)
            current = w
    if current:
        lines.append(current)
    return lines or [""]


def render_deletion_certificate_pdf(
    *,
    folio: str,
    tenant_name: str,
    tenant_rfc: str,
    scope: str,
    actor_email: str | None,
    deletion_method: str,
    standard_reference: str,
    challenge_word: str | None,
    total_files: int,
    total_bytes: int,
    files_summary: list[dict[str, Any]],
    certificate_sha256: str,
    created_at: datetime,
) -> bytes:
    """Renderiza un PDF multipágina con el Acta de Borrado Definitivo e Irrecuperable."""
    page_w, page_h = 1240, 1754  # ~150 DPI A4
    margin_x = 76
    f_title = _load_font(28, bold=True)
    f_h2 = _load_font(20, bold=True)
    f_bold = _load_font(16, bold=True)
    f_body = _load_font(15, bold=False)
    f_small = _load_font(13, bold=False)

    pages: list[Image.Image] = []

    def _new_page(page_num: int) -> tuple[Image.Image, ImageDraw.ImageDraw, int]:
        img = Image.new("RGB", (page_w, page_h), (255, 255, 255))
        d = ImageDraw.Draw(img)
        # Header oscuro Brandbook #0F172A + acento #0284C7
        d.rectangle([(0, 0), (page_w, 128)], fill=(15, 23, 42))
        d.rectangle([(0, 128), (page_w, 134)], fill=(2, 132, 199))
        d.text((margin_x, 28), "FIDESIGN  |  ACTA DE BORRADO DEFINITIVO E IRRECUPERABLE", font=f_title, fill=(255, 255, 255))
        d.text(
            (margin_x, 76),
            f"Folio: {folio}   •   Página {page_num}",
            font=f_body,
            fill=(186, 230, 253),
        )
        return img, d, 164

    img, draw, y = _new_page(1)
    ts_utc = created_at.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")

    # Bloque de datos generales
    draw.rounded_rectangle([(margin_x, y), (page_w - margin_x, y + 210)], radius=12, outline=(203, 213, 225), width=2, fill=(248, 250, 252))
    draw.text((margin_x + 22, y + 18), "1. IDENTIFICACIÓN DE LA OPERACIÓN DE DESTRUCCIÓN", font=f_h2, fill=(15, 23, 42))
    draw.text((margin_x + 22, y + 56), f"Organización / Titular: {tenant_name} (RFC: {tenant_rfc or 'N/A'})", font=f_body, fill=(30, 41, 59))
    draw.text((margin_x + 22, y + 86), f"Responsable ejecutor: {actor_email or 'Purga Automática Programada'}", font=f_body, fill=(30, 41, 59))
    draw.text((margin_x + 22, y + 116), f"Ámbito / Repositorio: {scope.upper()}   |   Fecha y hora: {ts_utc}", font=f_body, fill=(30, 41, 59))
    draw.text(
        (margin_x + 22, y + 146),
        f"Palabra variable de confirmación: {challenge_word or 'N/A (Ejecución automática por vencimiento)'}",
        font=f_body,
        fill=(30, 41, 59),
    )
    draw.text(
        (margin_x + 22, y + 176),
        f"Totales destruidos: {total_files} documento(s)   |   Volumen: {total_bytes:,} bytes",
        font=f_bold,
        fill=(2, 132, 199),
    )
    y += 234

    # Bloque de método técnico e irrecuperabilidad
    draw.rounded_rectangle([(margin_x, y), (page_w - margin_x, y + 240)], radius=12, outline=(220, 38, 38), width=2, fill=(254, 242, 242))
    draw.text((margin_x + 22, y + 18), "2. MÉTODO DE BORRADO Y CONSTANCIA DE IRRECUPERABILIDAD", font=f_h2, fill=(153, 27, 27))
    draw.text((margin_x + 22, y + 56), f"Método aplicado: {deletion_method}", font=f_bold, fill=(15, 23, 42))
    draw.text((margin_x + 22, y + 84), f"Estándar / Marco normativo: {standard_reference}", font=f_body, fill=(51, 65, 85))

    explanation = (
        "CERTIFICACIÓN TÉCNICA: Los binarios listados han sido eliminados de forma permanente e irreversible. "
        "En almacenamiento cifrado (Crypto-Shredding), se destruyó la llave de cifrado por objeto (DEK AES-256-GCM) "
        "y se purgaron todas las generaciones/versiones del objeto en Google Cloud Storage (o sobrescritura aleatoria + ceros "
        "previa a unlink en disco). Sin la llave DEK ni versiones en repositorio, la reconstrucción criptográfica o física es imposible. "
        "FideSign conserva únicamente los hashes SHA-256 y metadatos de bitácora para acreditar el cumplimiento ante auditorías."
    )
    ey = y + 118
    for line in _wrap_text(explanation, 108):
        draw.text((margin_x + 22, ey), line, font=f_small, fill=(51, 65, 85))
        ey += 22
    y += 264

    # Tabla de archivos destruidos
    draw.text((margin_x, y), "3. RELACIÓN DE DOCUMENTOS DESTRUIDOS", font=f_h2, fill=(15, 23, 42))
    y += 34

    def _draw_table_header(d: ImageDraw.ImageDraw, top_y: int) -> int:
        d.rectangle([(margin_x, top_y), (page_w - margin_x, top_y + 34)], fill=(241, 245, 249))
        d.text((margin_x + 10, top_y + 8), "#", font=f_bold, fill=(15, 23, 42))
        d.text((margin_x + 50, top_y + 8), "Documento / Archivo", font=f_bold, fill=(15, 23, 42))
        d.text((margin_x + 470, top_y + 8), "Categoría", font=f_bold, fill=(15, 23, 42))
        d.text((margin_x + 650, top_y + 8), "Tamaño", font=f_bold, fill=(15, 23, 42))
        d.text((margin_x + 760, top_y + 8), "Huella SHA-256 (No repudio)", font=f_bold, fill=(15, 23, 42))
        return top_y + 38

    y = _draw_table_header(draw, y)
    page_num = 1

    for idx, item in enumerate(files_summary, start=1):
        if y > page_h - 170:
            pages.append(img)
            page_num += 1
            img, draw, y = _new_page(page_num)
            y = _draw_table_header(draw, y)

        fname = str(item.get("filename") or item.get("title") or "documento.pdf")[:38]
        cat = str(item.get("doc_category") or "operativo_general")[:18]
        sz = f"{int(item.get('size_bytes') or 0):,} B"
        sha = str(item.get("sha256_hex") or "N/A")[:32] + ("..." if len(str(item.get("sha256_hex") or "")) > 32 else "")

        draw.line([(margin_x, y + 28), (page_w - margin_x, y + 28)], fill=(226, 232, 240), width=1)
        draw.text((margin_x + 10, y + 6), str(idx), font=f_small, fill=(51, 65, 85))
        draw.text((margin_x + 50, y + 6), fname, font=f_small, fill=(15, 23, 42))
        draw.text((margin_x + 470, y + 6), cat, font=f_small, fill=(51, 65, 85))
        draw.text((margin_x + 650, y + 6), sz, font=f_small, fill=(51, 65, 85))
        draw.text((margin_x + 760, y + 6), sha, font=f_small, fill=(71, 85, 105))
        y += 30

    # Pie de página con sello SHA-256 del acta
    if y > page_h - 130:
        pages.append(img)
        page_num += 1
        img, draw, y = _new_page(page_num)

    footer_y = page_h - 110
    draw.line([(margin_x, footer_y), (page_w - margin_x, footer_y)], fill=(203, 213, 225), width=2)
    draw.text((margin_x, footer_y + 14), f"Sello de integridad del Acta (SHA-256): {certificate_sha256}", font=f_bold, fill=(15, 23, 42))
    draw.text(
        (margin_x, footer_y + 42),
        "Documento generado automáticamente por FideSign • Evidencia de cumplimiento LFPDPPP / NIST SP 800-88 Rev. 1",
        font=f_small,
        fill=(100, 116, 139),
    )
    pages.append(img)

    out = io.BytesIO()
    pages[0].save(
        out,
        format="PDF",
        resolution=150.0,
        save_all=True,
        append_images=pages[1:],
    )
    return out.getvalue()
