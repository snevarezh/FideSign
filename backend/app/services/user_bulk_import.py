"""Generación de plantilla CSV y carga masiva de usuarios internos y contactos externos."""

from __future__ import annotations

import csv
import io
from typing import Any

from app.services.rbac import TENANT_ROLES

CSV_TEMPLATE_HEADERS = [
    "tipo_usuario",
    "rol",
    "nombre_completo",
    "correo",
    "telefono",
    "rfc",
    "calidad_habitual",
]


def build_users_csv_template() -> bytes:
    """Genera una plantilla CSV (UTF-8 con BOM para Excel) con ejemplos claros."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(CSV_TEMPLATE_HEADERS)
    writer.writerow(
        [
            "INTERNAL",
            "OPERATOR_SENDER",
            "Ana García López",
            "ana.garcia@empresa.mx",
            "+525512345678",
            "GALA900101XXX",
            "Apoderado Legal",
        ]
    )
    writer.writerow(
        [
            "INTERNAL",
            "SIGNER_INTERNAL",
            "Carlos Ruiz Pérez",
            "carlos.ruiz@empresa.mx",
            "+525587654321",
            "",
            "Testigo",
        ]
    )
    writer.writerow(
        [
            "EXTERNAL",
            "EXTERNAL_CONTACT",
            "Laura Méndez Soto",
            "laura@cliente.com",
            "+525599887766",
            "MESL880512ABC",
            "Arrendatario",
        ]
    )
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


async def process_users_csv_import(
    conn: Any,
    *,
    csv_bytes: bytes,
    target_tenant_id: str,
    actor_user_id: str | None,
    allow_internal: bool,
) -> dict[str, Any]:
    """Procesa un CSV de usuarios internos y/o contactos externos para un tenant."""
    try:
        text = csv_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = csv_bytes.decode("latin-1", errors="replace")

    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise ValueError("El archivo CSV está vacío o no tiene encabezados.")

    normalized_fields = {f.strip().lower(): f for f in reader.fieldnames if f}
    if "correo" not in normalized_fields or "nombre_completo" not in normalized_fields:
        raise ValueError(
            "La plantilla debe incluir al menos las columnas: tipo_usuario, rol, nombre_completo, correo."
        )

    uid = actor_user_id if actor_user_id and not str(actor_user_id).startswith("apikey:") else None
    created_internal = 0
    created_external = 0
    updated = 0
    errors: list[dict[str, Any]] = []

    for row_idx, raw_row in enumerate(reader, start=2):
        row = {(k.strip().lower() if k else ""): (v.strip() if v else "") for k, v in raw_row.items()}
        email = row.get("correo", "").lower()
        full_name = row.get("nombre_completo", "")
        u_type = (row.get("tipo_usuario") or "EXTERNAL").upper()
        role_raw = (row.get("rol") or "").upper()
        phone = row.get("telefono") or None
        rfc = (row.get("rfc") or "").upper() or None
        capacity = row.get("calidad_habitual") or None

        if not email or "@" not in email:
            errors.append({"row": row_idx, "email": email, "reason": "Correo electrónico inválido o vacío."})
            continue
        if not full_name:
            errors.append({"row": row_idx, "email": email, "reason": "Nombre completo obligatorio."})
            continue

        if u_type in ("INTERNAL", "INTERNO"):
            if not allow_internal:
                errors.append(
                    {
                        "row": row_idx,
                        "email": email,
                        "reason": "Tu rol solo permite importar contactos EXTERNOS (INTERNAL rechazado).",
                    }
                )
                continue
            target_role = role_raw if role_raw in TENANT_ROLES else "OPERATOR_SENDER"
            if target_role == "MEMBER":
                target_role = "OPERATOR_SENDER"

            cur_ex = await conn.execute("SELECT id::text FROM users WHERE LOWER(email) = LOWER(%s)", (email,))
            ex = await cur_ex.fetchone()
            if ex:
                await conn.execute(
                    """
                    UPDATE users
                    SET full_name = COALESCE(%s, full_name),
                        role = %s,
                        tenant_id = %s::uuid
                    WHERE id = %s::uuid
                    """,
                    (full_name, target_role, target_tenant_id, ex[0]),
                )
                updated += 1
            else:
                await conn.execute(
                    """
                    INSERT INTO users (
                        tenant_id, email, full_name, role, auth_provider,
                        is_active, identity_verified, invited_by
                    )
                    VALUES (%s::uuid, %s, %s, %s, 'magic_link', TRUE, FALSE, %s::uuid)
                    """,
                    (target_tenant_id, email, full_name, target_role, uid),
                )
                created_internal += 1
        elif u_type in ("EXTERNAL", "EXTERNO"):
            cur_ex = await conn.execute(
                "SELECT id::text FROM tenant_external_contacts WHERE tenant_id = %s::uuid AND LOWER(email) = LOWER(%s)",
                (target_tenant_id, email),
            )
            ex = await cur_ex.fetchone()
            await conn.execute(
                """
                INSERT INTO tenant_external_contacts (
                    tenant_id, full_name, email, phone, expected_rfc,
                    default_capacity, identity_status, created_by
                )
                VALUES (%s::uuid, %s, %s, %s, %s, %s, 'PENDING_VERIFICATION', %s::uuid)
                ON CONFLICT (tenant_id, email) DO UPDATE SET
                    full_name = EXCLUDED.full_name,
                    phone = COALESCE(EXCLUDED.phone, tenant_external_contacts.phone),
                    expected_rfc = COALESCE(EXCLUDED.expected_rfc, tenant_external_contacts.expected_rfc),
                    default_capacity = COALESCE(EXCLUDED.default_capacity, tenant_external_contacts.default_capacity)
                """,
                (target_tenant_id, full_name, email, phone, rfc, capacity, uid),
            )
            if ex:
                updated += 1
            else:
                created_external += 1
        else:
            errors.append(
                {
                    "row": row_idx,
                    "email": email,
                    "reason": f"tipo_usuario '{u_type}' inválido (usa INTERNAL o EXTERNAL).",
                }
            )

    await conn.commit()
    return {
        "created_internal": created_internal,
        "created_external": created_external,
        "updated": updated,
        "errors": errors,
    }
