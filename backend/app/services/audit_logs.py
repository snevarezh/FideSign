"""Servicio de bitácora híbrida de auditoría (Hot en PostgreSQL -> Cold WORM .jsonl.gz en GCS)."""

from __future__ import annotations

import csv
import gzip
import hashlib
import io
import json
import logging
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from app.core.config import Settings, get_settings
from app.db.database import get_db_pool
from app.services.storage import get_audit_storage_provider

logger = logging.getLogger("fidesign.audit")


def compute_audit_event_hash(
    *,
    prev_event_hash: str,
    occurred_at_iso: str,
    scope: str,
    tenant_id: str | None,
    actor_email: str | None,
    actor_role: str | None,
    action: str,
    target_type: str | None,
    target_id: str | None,
    ip_address: str | None,
    metadata: dict[str, Any],
) -> str:
    """Calcula SHA-256 determinístico encadenado para un evento de auditoría."""
    canonical = json.dumps(
        {
            "prev_event_hash": prev_event_hash,
            "occurred_at": occurred_at_iso,
            "scope": scope,
            "tenant_id": tenant_id or "",
            "actor_email": actor_email or "",
            "actor_role": actor_role or "",
            "action": action,
            "target_type": target_type or "",
            "target_id": target_id or "",
            "ip_address": ip_address or "",
            "metadata": metadata,
        },
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


async def _get_chain_tip(conn: Any, *, scope: str, tenant_id: str | None) -> str:
    """Obtiene el último event_hash de la cadena del tenant (tabla caliente o último lote GCS)."""
    if scope == "PLATFORM" or not tenant_id:
        cur = await conn.execute(
            """
            SELECT event_hash FROM security_audit_logs
            WHERE scope = 'PLATFORM'
            ORDER BY occurred_at DESC, id DESC LIMIT 1
            """
        )
        row = await cur.fetchone()
        if row:
            return row[0]
        cur_b = await conn.execute(
            """
            SELECT last_event_hash FROM audit_log_batches
            WHERE scope = 'PLATFORM'
            ORDER BY last_event_at DESC, created_at DESC LIMIT 1
            """
        )
        b_row = await cur_b.fetchone()
        return b_row[0] if b_row else "GENESIS"

    cur = await conn.execute(
        """
        SELECT event_hash FROM security_audit_logs
        WHERE scope = 'TENANT' AND tenant_id = %s::uuid
        ORDER BY occurred_at DESC, id DESC LIMIT 1
        """,
        (tenant_id,),
    )
    row = await cur.fetchone()
    if row:
        return row[0]

    cur_b = await conn.execute(
        """
        SELECT last_event_hash FROM audit_log_batches
        WHERE scope = 'TENANT' AND tenant_id = %s::uuid
        ORDER BY last_event_at DESC, created_at DESC LIMIT 1
        """,
        (tenant_id,),
    )
    b_row = await cur_b.fetchone()
    return b_row[0] if b_row else "GENESIS"


async def record_security_event(
    conn: Any,
    *,
    action: str,
    scope: str = "TENANT",
    tenant_id: str | None = None,
    actor_user_id: str | None = None,
    actor_email: str | None = None,
    actor_role: str | None = None,
    target_type: str | None = None,
    target_id: str | None = None,
    ip_address: str | None = None,
    user_agent: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> str | None:
    """Registra un evento crítico encadenado en security_audit_logs (sin interrumpir el flujo)."""
    try:
        meta = metadata or {}
        now = datetime.now(timezone.utc)
        now_iso = now.isoformat()
        clean_uid = actor_user_id if actor_user_id and not str(actor_user_id).startswith("apikey:") else None
        prev_hash = await _get_chain_tip(conn, scope=scope, tenant_id=tenant_id)
        ev_hash = compute_audit_event_hash(
            prev_event_hash=prev_hash,
            occurred_at_iso=now_iso,
            scope=scope,
            tenant_id=tenant_id,
            actor_email=actor_email,
            actor_role=actor_role,
            action=action,
            target_type=target_type,
            target_id=target_id,
            ip_address=ip_address,
            metadata=meta,
        )
        await conn.execute(
            """
            INSERT INTO security_audit_logs (
                scope, tenant_id, actor_user_id, actor_email, actor_role,
                action, target_type, target_id, ip_address, user_agent,
                metadata_json, prev_event_hash, event_hash, occurred_at
            )
            VALUES (
                %s, %s::uuid, %s::uuid, %s, %s,
                %s, %s, %s, %s, %s,
                %s::jsonb, %s, %s, %s
            )
            """,
            (
                scope,
                tenant_id,
                clean_uid,
                actor_email,
                actor_role,
                action,
                target_type,
                target_id,
                ip_address,
                user_agent,
                json.dumps(meta, ensure_ascii=False),
                prev_hash,
                ev_hash,
                now,
            ),
        )
        return ev_hash
    except Exception as exc:
        logger.warning("No se pudo registrar evento de auditoría %s: %s", action, exc)
        return None


async def list_audit_logs(
    conn: Any,
    *,
    tenant_id: str | None = None,
    scope: str = "TENANT",
    action_filter: str | None = None,
    limit: int = 100,
) -> list[dict[str, Any]]:
    """Lista los eventos recientes en la capa caliente de PostgreSQL."""
    clauses: list[str] = []
    params: list[Any] = []
    if scope != "ALL":
        clauses.append("scope = %s")
        params.append(scope)
    if tenant_id:
        clauses.append("tenant_id = %s::uuid")
        params.append(tenant_id)
    if action_filter and action_filter.strip():
        clauses.append("action ILIKE %s")
        params.append(f"%{action_filter.strip()}%")

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    params.append(min(max(limit, 1), 500))

    cur = await conn.execute(
        f"""
        SELECT id::text, scope, tenant_id::text, actor_email, actor_role,
               action, target_type, target_id, ip_address,
               metadata_json, prev_event_hash, event_hash, occurred_at
        FROM security_audit_logs
        {where_sql}
        ORDER BY occurred_at DESC, id DESC
        LIMIT %s
        """,
        tuple(params),
    )
    rows = await cur.fetchall()
    return [
        {
            "id": r[0],
            "scope": r[1],
            "tenant_id": r[2],
            "actor_email": r[3],
            "actor_role": r[4],
            "action": r[5],
            "target_type": r[6],
            "target_id": r[7],
            "ip_address": r[8],
            "metadata": r[9] or {},
            "prev_event_hash": r[10],
            "event_hash": r[11],
            "occurred_at": r[12].isoformat() if r[12] else None,
        }
        for r in rows
    ]


async def archive_audit_logs_to_gcs(
    settings: Settings | None = None,
    *,
    tenant_id: str | None = None,
    older_than_days: int = 30,
    force_all: bool = False,
) -> dict[str, Any]:
    """Empaqueta eventos en .jsonl.gz por tenant/día hacia GCS y registra el índice en Postgres."""
    cfg = settings or get_settings()
    pool = get_db_pool()
    if pool is None:
        return {"batches_created": 0, "events_archived": 0}

    storage = get_audit_storage_provider(cfg)
    batches_created = 0
    events_archived = 0

    async with pool.connection() as conn:
        clauses: list[str] = []
        params: list[Any] = []
        if not force_all:
            clauses.append("occurred_at < NOW() - make_interval(days => %s)")
            params.append(older_than_days)
        if tenant_id:
            clauses.append("tenant_id = %s::uuid")
            params.append(tenant_id)
        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""

        cur = await conn.execute(
            f"""
            SELECT id::text, scope, tenant_id::text, actor_user_id::text, actor_email, actor_role,
                   action, target_type, target_id, ip_address, user_agent,
                   metadata_json, prev_event_hash, event_hash, occurred_at
            FROM security_audit_logs
            {where_sql}
            ORDER BY occurred_at ASC, id ASC
            LIMIT 10000
            """,
            tuple(params),
        )
        rows = await cur.fetchall()
        if not rows:
            return {"batches_created": 0, "events_archived": 0}

        grouped: dict[tuple[str, str | None, str], list[tuple[Any, ...]]] = {}
        for r in rows:
            day_str = r[14].astimezone(timezone.utc).strftime("%Y-%m-%d")
            grouped.setdefault((r[1], r[2], day_str), []).append(r)

        for (grp_scope, grp_tid, day_str), grp_rows in grouped.items():
            lines: list[str] = []
            ids_to_delete: list[str] = []
            for r in grp_rows:
                ids_to_delete.append(r[0])
                payload_obj = {
                    "id": r[0],
                    "scope": r[1],
                    "tenant_id": r[2],
                    "actor_user_id": r[3],
                    "actor_email": r[4],
                    "actor_role": r[5],
                    "action": r[6],
                    "target_type": r[7],
                    "target_id": r[8],
                    "ip_address": r[9],
                    "user_agent": r[10],
                    "metadata": r[11] or {},
                    "prev_event_hash": r[12],
                    "event_hash": r[13],
                    "occurred_at": r[14].isoformat(),
                }
                lines.append(json.dumps(payload_obj, ensure_ascii=False))

            ndjson_bytes = ("\n".join(lines) + "\n").encode("utf-8")
            gz_bytes = gzip.compress(ndjson_bytes, mtime=0)
            batch_sha256 = hashlib.sha256(gz_bytes).hexdigest()
            yyyy, mm, _ = day_str.split("-")
            batch_uid = uuid4().hex[:8]
            if grp_scope == "PLATFORM" or not grp_tid:
                obj_key = f"platform/admin-audit/{yyyy}/{mm}/{day_str}_{batch_uid}.jsonl.gz"
            else:
                obj_key = f"tenants/{grp_tid}/audit/{yyyy}/{mm}/{day_str}_{batch_uid}.jsonl.gz"

            stored_key = await storage.save_pdf(obj_key, gz_bytes)
            await conn.execute(
                """
                INSERT INTO audit_log_batches (
                    scope, tenant_id, batch_date, gcs_object_key,
                    event_count, compressed_bytes, first_event_hash, last_event_hash,
                    batch_sha256, first_event_at, last_event_at
                )
                VALUES (
                    %s, %s::uuid, %s::date, %s,
                    %s, %s, %s, %s,
                    %s, %s, %s
                )
                """,
                (
                    grp_scope,
                    grp_tid,
                    day_str,
                    stored_key,
                    len(grp_rows),
                    len(gz_bytes),
                    grp_rows[0][13],
                    grp_rows[-1][13],
                    batch_sha256,
                    grp_rows[0][14],
                    grp_rows[-1][14],
                ),
            )
            await conn.execute(
                "DELETE FROM security_audit_logs WHERE id = ANY(%s::uuid[])",
                (ids_to_delete,),
            )
            batches_created += 1
            events_archived += len(grp_rows)

        await conn.commit()

    return {"batches_created": batches_created, "events_archived": events_archived}


async def list_audit_batches(
    conn: Any,
    *,
    tenant_id: str | None = None,
    scope: str = "TENANT",
    limit: int = 60,
) -> list[dict[str, Any]]:
    """Lista los lotes comprimidos archivados en GCS."""
    clauses: list[str] = []
    params: list[Any] = []
    if scope != "ALL":
        clauses.append("scope = %s")
        params.append(scope)
    if tenant_id:
        clauses.append("tenant_id = %s::uuid")
        params.append(tenant_id)
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    params.append(min(max(limit, 1), 200))

    cur = await conn.execute(
        f"""
        SELECT id::text, scope, tenant_id::text, batch_date::text,
               gcs_object_key, event_count, compressed_bytes,
               first_event_hash, last_event_hash, batch_sha256,
               first_event_at, last_event_at, created_at
        FROM audit_log_batches
        {where_sql}
        ORDER BY batch_date DESC, created_at DESC
        LIMIT %s
        """,
        tuple(params),
    )
    return [
        {
            "id": r[0],
            "scope": r[1],
            "tenant_id": r[2],
            "batch_date": r[3],
            "gcs_object_key": r[4],
            "event_count": int(r[5]),
            "compressed_bytes": int(r[6]),
            "first_event_hash": r[7],
            "last_event_hash": r[8],
            "batch_sha256": r[9],
            "first_event_at": r[10].isoformat() if r[10] else None,
            "last_event_at": r[11].isoformat() if r[11] else None,
            "created_at": r[12].isoformat() if r[12] else None,
        }
        for r in await cur.fetchall()
    ]


async def verify_audit_batch_integrity(
    conn: Any,
    settings: Settings,
    *,
    batch_id: str,
    tenant_id: str | None = None,
) -> dict[str, Any]:
    """Descarga un lote .jsonl.gz de GCS y verifica su SHA-256 y cadena completa de hashes."""
    if tenant_id:
        cur = await conn.execute(
            """
            SELECT gcs_object_key, batch_sha256, event_count, first_event_hash, last_event_hash
            FROM audit_log_batches
            WHERE id = %s::uuid AND tenant_id = %s::uuid
            LIMIT 1
            """,
            (batch_id, tenant_id),
        )
    else:
        cur = await conn.execute(
            """
            SELECT gcs_object_key, batch_sha256, event_count, first_event_hash, last_event_hash
            FROM audit_log_batches
            WHERE id = %s::uuid
            LIMIT 1
            """,
            (batch_id,),
        )
    row = await cur.fetchone()
    if row is None:
        return {"found": False, "verified": False, "error": "Lote no encontrado."}

    obj_key, expected_sha, expected_count, _first_h, expected_last_h = row
    storage = get_audit_storage_provider(settings)
    gz_bytes = await storage.read_pdf(obj_key)
    if gz_bytes is None:
        return {"found": True, "verified": False, "error": "Archivo no encontrado en GCS."}

    actual_sha = hashlib.sha256(gz_bytes).hexdigest()
    sha_ok = actual_sha == expected_sha

    raw_text = gzip.decompress(gz_bytes).decode("utf-8")
    lines = [ln for ln in raw_text.splitlines() if ln.strip()]

    chain_ok = True
    prev_expected: str | None = None
    last_seen_hash = ""
    for idx, ln in enumerate(lines):
        ev = json.loads(ln)
        if idx > 0 and ev.get("prev_event_hash") != prev_expected:
            chain_ok = False
            break
        recomputed = compute_audit_event_hash(
            prev_event_hash=ev["prev_event_hash"],
            occurred_at_iso=ev["occurred_at"],
            scope=ev["scope"],
            tenant_id=ev.get("tenant_id"),
            actor_email=ev.get("actor_email"),
            actor_role=ev.get("actor_role"),
            action=ev["action"],
            target_type=ev.get("target_type"),
            target_id=ev.get("target_id"),
            ip_address=ev.get("ip_address"),
            metadata=ev.get("metadata") or {},
        )
        if recomputed != ev.get("event_hash"):
            chain_ok = False
            break
        prev_expected = ev["event_hash"]
        last_seen_hash = ev["event_hash"]

    count_ok = len(lines) == int(expected_count)
    tail_ok = (last_seen_hash == expected_last_h) if lines else False
    return {
        "found": True,
        "verified": bool(sha_ok and chain_ok and count_ok and tail_ok),
        "batch_sha256_match": sha_ok,
        "chain_valid": chain_ok,
        "events_checked": len(lines),
        "expected_events": int(expected_count),
        "gcs_object_key": obj_key,
    }


def export_audit_logs_csv_bytes(events: list[dict[str, Any]]) -> bytes:
    """Exporta una lista de eventos de auditoría a CSV UTF-8 BOM para Excel/auditoría."""
    buf = io.StringIO()
    buf.write("\ufeff")
    writer = csv.writer(buf)
    writer.writerow([
        "fecha_utc",
        "alcance",
        "tenant_id",
        "actor_correo",
        "actor_rol",
        "accion",
        "recurso_tipo",
        "recurso_id",
        "ip",
        "event_hash",
        "prev_event_hash",
        "detalle_json",
    ])
    for ev in events:
        writer.writerow([
            ev.get("occurred_at") or "",
            ev.get("scope") or "",
            ev.get("tenant_id") or "",
            ev.get("actor_email") or "",
            ev.get("actor_role") or "",
            ev.get("action") or "",
            ev.get("target_type") or "",
            ev.get("target_id") or "",
            ev.get("ip_address") or "",
            ev.get("event_hash") or "",
            ev.get("prev_event_hash") or "",
            json.dumps(ev.get("metadata") or {}, ensure_ascii=False),
        ])
    return buf.getvalue().encode("utf-8")
