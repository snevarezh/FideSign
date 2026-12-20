"""Neon PostgreSQL persistence for stateless PAdES sessions, documents, and hash-chained evidence."""

from __future__ import annotations

import base64
import hashlib
import json
from datetime import datetime, timedelta, timezone
from typing import Any

from psycopg.types.json import Jsonb
from pyhanko.sign.signers.pdf_byterange import PreparedByteRangeDigest

from app.db.database import DEFAULT_MVP_TENANT_ID, get_db_pool

GENESIS_EVENT_HASH = "0" * 64


def _compute_event_hash(
    prev_hash: str,
    event_type: str,
    actor_ref: str,
    metadata: dict[str, Any],
    occurred_at_iso: str,
) -> str:
    payload = json.dumps(
        {
            "prev": prev_hash,
            "event_type": event_type,
            "actor_ref": actor_ref,
            "metadata": metadata,
            "occurred_at": occurred_at_iso,
        },
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def serialize_prepared_digest(prepared: PreparedByteRangeDigest) -> dict[str, Any]:
    """Serializa PreparedByteRangeDigest de pyHanko para almacenamiento stateless en JSONB."""
    return {
        "document_digest_b64": base64.b64encode(prepared.document_digest).decode("ascii"),
        "reserved_region_start": prepared.reserved_region_start,
        "reserved_region_end": prepared.reserved_region_end,
    }


def deserialize_prepared_digest(data: dict[str, Any]) -> PreparedByteRangeDigest:
    """Reconstruye PreparedByteRangeDigest desde JSONB."""
    return PreparedByteRangeDigest(
        document_digest=base64.b64decode(data["document_digest_b64"]),
        reserved_region_start=int(data["reserved_region_start"]),
        reserved_region_end=int(data["reserved_region_end"]),
    )


async def db_save_pades_session(
    *,
    session_id: str,
    tenant_id: str = DEFAULT_MVP_TENANT_ID,
    filename: str,
    document_type: str,
    declared_celebration_at: datetime | None,
    effective_at: datetime | None,
    original_sha256: str,
    cer_bytes: bytes,
    chain_der: list[bytes],
    prepared_digest: PreparedByteRangeDigest,
    signed_attrs_der: bytes,
    output_pdf_bytes: bytes,
    signer_name: str,
    signer_rfc: str,
    issuer_name: str,
    authority_type: str,
    cert_serial_hex: str,
    ocsp_status: str,
    validation_source: str,
    ttl_seconds: int,
) -> bool:
    """Guarda una sesión PAdES en Neon. Retorna False si no hay pool configurado."""
    pool = get_db_pool()
    if pool is None:
        return False

    expires_at = datetime.now(timezone.utc) + timedelta(seconds=ttl_seconds)
    chain_b64 = [base64.b64encode(c).decode("ascii") for c in (chain_der or [])]
    digest_json = serialize_prepared_digest(prepared_digest)

    async with pool.connection() as conn:
        await conn.execute(
            "DELETE FROM pades_sessions WHERE expires_at < NOW()"
        )
        await conn.execute(
            """
            INSERT INTO pades_sessions (
                session_id, tenant_id, filename, document_type,
                declared_celebration_at, effective_at, original_sha256,
                cer_bytes, chain_json, prepared_digest_json,
                signed_attrs_der, output_pdf_bytes,
                signer_name, signer_rfc, issuer_name, authority_type,
                cert_serial_hex, ocsp_status, validation_source, expires_at
            )
            VALUES (
                %s, %s, %s, %s,
                %s, %s, %s,
                %s, %s, %s,
                %s, %s,
                %s, %s, %s, %s,
                %s, %s, %s, %s
            )
            """,
            (
                session_id,
                tenant_id,
                filename,
                document_type,
                declared_celebration_at,
                effective_at,
                original_sha256,
                cer_bytes,
                Jsonb(chain_b64),
                Jsonb(digest_json),
                signed_attrs_der,
                output_pdf_bytes,
                signer_name,
                signer_rfc,
                issuer_name,
                authority_type,
                cert_serial_hex,
                ocsp_status,
                validation_source,
                expires_at,
            ),
        )
        await conn.commit()
    return True


async def db_pop_pades_session(session_id: str) -> dict[str, Any] | None:
    """Recupera y elimina atómicamente una sesión PAdES válida desde Neon."""
    pool = get_db_pool()
    if pool is None:
        return None

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            DELETE FROM pades_sessions
            WHERE session_id = %s AND expires_at >= NOW()
            RETURNING
                session_id::text, tenant_id::text, filename, document_type,
                declared_celebration_at, effective_at, original_sha256,
                cer_bytes, chain_json, prepared_digest_json,
                signed_attrs_der, output_pdf_bytes,
                signer_name, signer_rfc, issuer_name, authority_type,
                cert_serial_hex, ocsp_status, validation_source
            """,
            (session_id,),
        )
        row = await cur.fetchone()
        await conn.commit()

    if row is None:
        return None

    return {
        "session_id": row[0],
        "tenant_id": row[1],
        "filename": row[2],
        "document_type": row[3],
        "declared_celebration_at": row[4],
        "effective_at": row[5],
        "original_sha256": row[6],
        "cer_bytes": bytes(row[7]),
        "chain_der": [base64.b64decode(item) for item in (row[8] or [])],
        "prepared_digest": deserialize_prepared_digest(row[9]),
        "signed_attrs_der": bytes(row[10]),
        "output_pdf_bytes": bytes(row[11]),
        "signer_name": row[12],
        "signer_rfc": row[13],
        "issuer_name": row[14],
        "authority_type": row[15],
        "cert_serial_hex": row[16],
        "ocsp_status": row[17],
        "validation_source": row[18],
    }


async def db_record_signed_document(
    *,
    tenant_id: str,
    verification_uuid: str,
    title: str,
    document_type: str,
    original_sha256: str,
    signed_sha256: str,
    storage_path: str,
    declared_celebration_at: datetime | None,
    effective_at: datetime | None,
    signer_rfc: str,
    signer_name: str,
    issuer_name: str,
    authority_type: str,
    cert_serial_hex: str,
    ocsp_status: str,
    validation_source: str,
    tsa_applied: bool,
) -> None:
    """Persiste el documento firmado, su auditoría y la cadena de eventos forense."""
    pool = get_db_pool()
    if pool is None:
        return

    now = datetime.now(timezone.utc)
    async with pool.connection() as conn:
        cur_tenant = await conn.execute(
            "SELECT retention_days FROM tenants WHERE id = %s",
            (tenant_id,),
        )
        t_row = await cur_tenant.fetchone()
        retention_days = t_row[0] if t_row else 90
        expires_at = (
            now + timedelta(days=retention_days)
            if retention_days is not None
            else None
        )

        cur_doc = await conn.execute(
            """
            INSERT INTO documents (
                tenant_id, verification_uuid, title, document_type,
                assurance_level, status, routing_mode, revision_count,
                original_sha256, signed_sha256, storage_path,
                declared_celebration_at, effective_at, expires_at, signed_at
            )
            VALUES (
                %s, %s, %s, %s,
                'OPERATIONAL_EFIRMA', 'SIGNED', 'SINGLE', 1,
                %s, %s, %s,
                %s, %s, %s, %s
            )
            RETURNING id::text
            """,
            (
                tenant_id,
                verification_uuid,
                title,
                document_type,
                original_sha256,
                signed_sha256,
                storage_path,
                declared_celebration_at,
                effective_at,
                expires_at,
                now,
            ),
        )
        doc_row = await cur_doc.fetchone()
        document_id = doc_row[0]

        await conn.execute(
            """
            INSERT INTO signature_audits (
                tenant_id, document_id, signer_rfc, signer_name,
                issuer_name, authority_type, cert_serial_hex,
                ocsp_status, validation_source, tsa_applied, signed_at
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                tenant_id,
                document_id,
                signer_rfc,
                signer_name,
                issuer_name,
                authority_type,
                cert_serial_hex,
                ocsp_status,
                validation_source,
                tsa_applied,
                now,
            ),
        )

        ev1_time = now.isoformat()
        ev1_meta = {"original_sha256": original_sha256, "document_type": document_type}
        ev1_hash = _compute_event_hash(
            GENESIS_EVENT_HASH, "DOCUMENT_PREPARED", signer_rfc, ev1_meta, ev1_time
        )
        await conn.execute(
            """
            INSERT INTO evidence_events (
                tenant_id, document_id, event_type, actor_ref,
                metadata_json, prev_event_hash, event_hash, occurred_at
            )
            VALUES (%s, %s, 'DOCUMENT_PREPARED', %s, %s, %s, %s, %s)
            """,
            (
                tenant_id,
                document_id,
                signer_rfc,
                Jsonb(ev1_meta),
                GENESIS_EVENT_HASH,
                ev1_hash,
                now,
            ),
        )

        ev2_now = now + timedelta(microseconds=1)
        ev2_time = ev2_now.isoformat()
        ev2_meta = {
            "signed_sha256": signed_sha256,
            "ocsp_status": ocsp_status,
            "validation_source": validation_source,
            "cert_serial_hex": cert_serial_hex,
        }
        ev2_hash = _compute_event_hash(
            ev1_hash, "DOCUMENT_SIGNED_PADES", signer_rfc, ev2_meta, ev2_time
        )
        await conn.execute(
            """
            INSERT INTO evidence_events (
                tenant_id, document_id, event_type, actor_ref,
                metadata_json, prev_event_hash, event_hash, occurred_at
            )
            VALUES (%s, %s, 'DOCUMENT_SIGNED_PADES', %s, %s, %s, %s, %s)
            """,
            (
                tenant_id,
                document_id,
                signer_rfc,
                Jsonb(ev2_meta),
                ev1_hash,
                ev2_hash,
                ev2_now,
            ),
        )

        await conn.commit()


async def db_get_evidence_by_uuid(verification_uuid: str) -> dict[str, Any] | None:
    """Consulta la Página de Evidencias pública por verification_uuid."""
    pool = get_db_pool()
    if pool is None:
        return None

    async with pool.connection() as conn:
        cur_doc = await conn.execute(
            """
            SELECT
                id::text, verification_uuid::text, title, document_type,
                assurance_level, status, original_sha256, signed_sha256,
                declared_celebration_at, effective_at, signed_at, created_at
            FROM documents
            WHERE verification_uuid = %s
            """,
            (verification_uuid,),
        )
        d = await cur_doc.fetchone()
        if d is None:
            cur_wf = await conn.execute(
                """
                SELECT id::text, title, document_type, status,
                       original_sha256, current_sha256, completed_at, created_at
                FROM signing_workflows
                WHERE id = %s::uuid
                """,
                (verification_uuid,),
            )
            wf = await cur_wf.fetchone()
            if wf is None:
                return None

            cur_wfs = await conn.execute(
                """
                SELECT ws.signer_name, ws.signer_email, ws.expected_rfc,
                       ws.signature_method, ws.signed_at, ws.signer_ip,
                       k.id_type, k.selfie_sha256, ws.signer_capacity
                FROM workflow_signers ws
                LEFT JOIN signer_kyc_evidences k ON k.signer_id = ws.id
                WHERE ws.workflow_id = %s::uuid AND ws.status = 'SIGNED'
                ORDER BY ws.step_order ASC, ws.signed_at ASC
                """,
                (wf[0],),
            )
            wf_sigs = []
            wf_events = []
            for s_name, s_email, s_rfc, s_meth, s_at, s_ip, k_type, k_sha, s_cap in await cur_wfs.fetchall():
                wf_sigs.append(
                    {
                        "signer_rfc": s_rfc or s_email,
                        "signer_name": f"{s_name} ({s_cap})" if s_cap else s_name,
                        "issuer_name": f"FideSign ({s_meth})",
                        "authority_type": "KYC + OTP" if s_meth == "SIMPLE_KYC" else "SIMPLE_OTP" if s_meth == "SIMPLE_SIGNATURE" else "SAT",
                        "cert_serial_hex": f"FS-{wf[0][:8].upper()}",
                        "ocsp_status": f"KYC:{k_type}" if k_type else "VERIFICADO",
                        "validation_source": s_meth,
                        "tsa_applied": False,
                        "signed_at": s_at or wf[7],
                    }
                )
                wf_events.append(
                    {
                        "event_type": f"SIGNED_{s_meth}",
                        "actor_ref": s_email,
                        "metadata": {
                            "signer_name": s_name,
                            "ip": s_ip or "N/A",
                            **({"kyc_id_type": k_type, "kyc_selfie_sha256": k_sha} if k_type else {}),
                        },
                        "prev_event_hash": "0" * 64,
                        "event_hash": wf[5] or wf[4],
                        "occurred_at": s_at or wf[7],
                    }
                )

            return {
                "document_id": wf[0],
                "verification_uuid": wf[0],
                "title": wf[1],
                "document_type": wf[2],
                "assurance_level": "SIMPLE_KYC_OR_WORKFLOW",
                "status": wf[3],
                "original_sha256": wf[4],
                "signed_sha256": wf[5],
                "declared_celebration_at": None,
                "effective_at": None,
                "signed_at": wf[6],
                "created_at": wf[7],
                "signatures": wf_sigs,
                "events": wf_events,
            }

        doc_id = d[0]
        cur_sigs = await conn.execute(
            """
            SELECT
                signer_rfc, signer_name, issuer_name, authority_type,
                cert_serial_hex, ocsp_status, validation_source, tsa_applied, signed_at
            FROM signature_audits
            WHERE document_id = %s
            ORDER BY signed_at ASC
            """,
            (doc_id,),
        )
        sigs = [
            {
                "signer_rfc": r[0],
                "signer_name": r[1],
                "issuer_name": r[2],
                "authority_type": r[3],
                "cert_serial_hex": r[4],
                "ocsp_status": r[5],
                "validation_source": r[6],
                "tsa_applied": r[7],
                "signed_at": r[8],
            }
            for r in await cur_sigs.fetchall()
        ]

        cur_ev = await conn.execute(
            """
            SELECT event_type, actor_ref, metadata_json, prev_event_hash, event_hash, occurred_at
            FROM evidence_events
            WHERE document_id = %s
            ORDER BY occurred_at ASC, id ASC
            """,
            (doc_id,),
        )
        events = [
            {
                "event_type": r[0],
                "actor_ref": r[1],
                "metadata": r[2],
                "prev_event_hash": r[3],
                "event_hash": r[4],
                "occurred_at": r[5],
            }
            for r in await cur_ev.fetchall()
        ]

    return {
        "document_id": d[0],
        "verification_uuid": d[1],
        "title": d[2],
        "document_type": d[3],
        "assurance_level": d[4],
        "status": d[5],
        "original_sha256": d[6],
        "signed_sha256": d[7],
        "declared_celebration_at": d[8],
        "effective_at": d[9],
        "signed_at": d[10],
        "created_at": d[11],
        "signatures": sigs,
        "events": events,
    }


def verify_evidence_hash_chain(events: list[dict[str, Any]]) -> bool:
    """Verifica que la bitácora append-only mantenga intactos los hashes encadenados."""
    expected_prev = GENESIS_EVENT_HASH
    for ev in events:
        if ev["prev_event_hash"] != expected_prev:
            return False
        occurred = ev["occurred_at"]
        occurred_iso = (
            occurred.astimezone(timezone.utc).isoformat()
            if isinstance(occurred, datetime)
            else str(occurred)
        )
        recomputed = _compute_event_hash(
            expected_prev,
            ev["event_type"],
            ev["actor_ref"],
            ev.get("metadata") or {},
            occurred_iso,
        )
        if ev["event_hash"] != recomputed:
            return False
        expected_prev = ev["event_hash"]
    return True


async def db_get_document_storage_info(
    verification_uuid: str,
) -> tuple[str, str] | None:
    """Retorna (storage_path, title) del documento firmado si existe."""
    pool = get_db_pool()
    if pool is None:
        return None

    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT storage_path, title
            FROM documents
            WHERE verification_uuid = %s AND storage_path IS NOT NULL
            """,
            (verification_uuid,),
        )
        row = await cur.fetchone()
    if row is None:
        return None
    return str(row[0]), str(row[1])
