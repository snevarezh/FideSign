"use client";

import { useEffect, useState } from "react";
import {
  archiveAuditNow,
  AuditBatchItem,
  AuditBatchVerifyResult,
  getTenantAuditBatchDownloadUrl,
  getTenantAuditCsvExportUrl,
  listAuditBatches,
  listAuditLogs,
  SecurityAuditLogItem,
  verifyAuditBatch,
} from "@/lib/api";

interface AuditLogViewerProps {
  adminScope?: boolean;
  title?: string;
}

export function AuditLogViewer({ adminScope = false, title }: AuditLogViewerProps) {
  const [logs, setLogs] = useState<SecurityAuditLogItem[]>([]);
  const [batches, setBatches] = useState<AuditBatchItem[]>([]);
  const [actionFilter, setActionFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [archiving, setArchiving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [verifyMap, setVerifyMap] = useState<Record<string, AuditBatchVerifyResult>>({});

  const loadAudit = async (filter = actionFilter) => {
    setLoading(true);
    try {
      const [evList, bList] = await Promise.all([
        listAuditLogs(adminScope, filter),
        listAuditBatches(adminScope),
      ]);
      setLogs(evList);
      setBatches(bList);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAudit("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminScope]);

  const handleArchiveNow = async () => {
    setArchiving(true);
    setStatusMsg(null);
    try {
      const res = await archiveAuditNow(adminScope);
      setStatusMsg(
        `Archivado en GCS completado: ${res.batches_created} lote(s) .jsonl.gz creado(s), ${res.events_archived} evento(s) movidos a almacenamiento inmutable.`
      );
      await loadAudit();
    } catch (err: unknown) {
      setStatusMsg(err instanceof Error ? err.message : "No se pudo archivar a GCS.");
    } finally {
      setArchiving(false);
    }
  };

  const handleVerifyBatch = async (batchId: string) => {
    try {
      const res = await verifyAuditBatch(batchId, adminScope);
      setVerifyMap((prev) => ({ ...prev, [batchId]: res }));
    } catch {
      setVerifyMap((prev) => ({
        ...prev,
        [batchId]: { found: true, verified: false, error: "Error al verificar lote." },
      }));
    }
  };

  return (
    <section className="space-y-4 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-bold text-[#0F172A]">
            {title || "Bitácora de Auditoría Inmutable (PostgreSQL 30d → GCS WORM)"}
          </h2>
          <p className="text-xs text-slate-600">
            Cadena criptográfica independiente por organización (`prev_event_hash → event_hash`). Los eventos recientes permanecen 30 días en consulta rápida y se archivan comprimidos (`.jsonl.gz`) en{" "}
            <code className="font-mono">fidesign_audit_logs</code>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!adminScope && (
            <a
              href={getTenantAuditCsvExportUrl(actionFilter)}
              className="rounded-[10px] border border-[#0284C7] bg-[#E0F2FE]/40 px-3 py-1.5 text-xs font-semibold text-[#0284C7] hover:bg-[#E0F2FE]"
            >
              Exportar CSV
            </a>
          )}
          <button
            type="button"
            onClick={handleArchiveNow}
            disabled={archiving || logs.length === 0}
            className="rounded-[10px] bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {archiving ? "Archivando..." : "Archivar lote a GCS ahora"}
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="rounded-[10px] border border-[#0284C7]/40 bg-[#E0F2FE]/50 px-3 py-2 text-xs text-[#0F172A]">
          {statusMsg}
        </div>
      )}

      {/* Filtro rápido */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          loadAudit(actionFilter);
        }}
        className="flex flex-wrap items-center gap-2"
      >
        <input
          type="text"
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          placeholder="Filtrar por acción (ej. USER_LOGIN, USER_ROLE_UPDATED)..."
          className="min-w-[260px] flex-1 rounded-[10px] border border-[#CBD5E1] px-3 py-1.5 text-xs"
        />
        <button
          type="submit"
          className="rounded-[10px] border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
        >
          Filtrar
        </button>
      </form>

      {/* Eventos recientes en capa caliente */}
      {loading ? (
        <p className="text-xs text-slate-500">Cargando bitácora...</p>
      ) : logs.length === 0 ? (
        <p className="rounded-[10px] border border-slate-200 bg-slate-50 px-3 py-3 text-xs text-slate-600">
          Sin eventos pendientes en la capa caliente (o todos los eventos ya fueron archivados en GCS).
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3">Fecha UTC</th>
                <th className="py-2 pr-3">Acción</th>
                <th className="py-2 pr-3">Actor</th>
                <th className="py-2 pr-3">Recurso</th>
                <th className="py-2">Hash evento</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.slice(0, 25).map((ev) => (
                <tr key={ev.id}>
                  <td className="py-2 pr-3 font-mono text-[11px] text-slate-600">
                    {new Date(ev.occurred_at).toLocaleString("es-MX")}
                  </td>
                  <td className="py-2 pr-3">
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#0F172A]">
                      {ev.action}
                    </span>
                  </td>
                  <td className="py-2 pr-3 text-[11px]">
                    <div className="font-medium text-slate-800">{ev.actor_email || "Sistema"}</div>
                    <div className="font-mono text-[10px] text-slate-500">{ev.actor_role || "—"}</div>
                  </td>
                  <td className="py-2 pr-3 font-mono text-[11px] text-slate-600">
                    {ev.target_type ? `${ev.target_type}:${(ev.target_id || "").slice(0, 8)}` : "—"}
                  </td>
                  <td className="py-2 font-mono text-[10px] text-slate-500" title={ev.event_hash}>
                    {ev.event_hash.slice(0, 14)}…
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Lotes archivados en GCS WORM */}
      {batches.length > 0 && (
        <div className="space-y-2 border-t border-slate-200 pt-4">
          <h3 className="text-xs font-bold uppercase tracking-wide text-[#0F172A]">
            Lotes Archivados en GCS (.jsonl.gz — {batches.length})
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Fecha</th>
                  <th className="py-2 pr-3">Eventos / Tamaño</th>
                  <th className="py-2 pr-3">SHA-256 Archivo</th>
                  <th className="py-2 text-right">Integridad y Descarga</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {batches.map((b) => {
                  const v = verifyMap[b.id];
                  return (
                    <tr key={b.id}>
                      <td className="py-2 pr-3 font-mono text-[11px] font-semibold text-[#0F172A]">
                        {b.batch_date}
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-slate-600">
                        {b.event_count} ev · {(b.compressed_bytes / 1024).toFixed(1)} KB
                      </td>
                      <td className="py-2 pr-3 font-mono text-[10px] text-slate-500" title={b.batch_sha256}>
                        {b.batch_sha256.slice(0, 16)}…
                      </td>
                      <td className="py-2 text-right">
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {v && (
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                v.verified
                                  ? "bg-[#ECFDF5] text-[#059669]"
                                  : "bg-rose-50 text-rose-700"
                              }`}
                            >
                              {v.verified
                                ? `Íntegro (${v.events_checked} ev)`
                                : v.error || "Alterado"}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => handleVerifyBatch(b.id)}
                            className="rounded-[8px] border border-[#059669] bg-[#ECFDF5] px-2.5 py-1 text-[11px] font-semibold text-[#059669] hover:bg-[#D1FAE5]"
                          >
                            Verificar SHA-256
                          </button>
                          {!adminScope && (
                            <a
                              href={getTenantAuditBatchDownloadUrl(b.id)}
                              className="rounded-[8px] border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Descargar .jsonl.gz
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
