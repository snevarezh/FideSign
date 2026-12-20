"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import {
  downloadFormalOpinionPdf,
  EvidencePageData,
  getCurrentSession,
  getEvidenceByUuid,
  listDocumentOpinions,
  requestTechnicalOpinion,
  TechnicalOpinionItem,
} from "@/lib/api";

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8001";

const REASON_LABELS: Record<string, string> = {
  IMPUGNACION_FIRMA: "Impugnación de firma",
  REQUERIMIENTO_AUTORIDAD: "Requerimiento de autoridad",
  AUDITORIA_EXTERNA: "Auditoría externa",
  OTRO: "Otro",
};

export default function DocumentDetailPage() {
  const params = useParams<{ uuid: string }>();
  const router = useRouter();
  const uuid = params?.uuid ?? "";

  const [evidence, setEvidence] = useState<EvidencePageData | null>(null);
  const [opinions, setOpinions] = useState<TechnicalOpinionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modal Nivel 2: Solicitar Dictamen Técnico Formal
  const [showModal, setShowModal] = useState(false);
  const [reason, setReason] = useState<
    "IMPUGNACION_FIRMA" | "REQUERIMIENTO_AUTORIDAD" | "AUDITORIA_EXTERNA" | "OTRO"
  >("IMPUGNACION_FIRMA");
  const [recipientName, setRecipientName] = useState("");
  const [referenceNumber, setReferenceNumber] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [requestSuccess, setRequestSuccess] = useState<{
    folio: string;
    estimated_sla: string;
  } | null>(null);

  const loadData = async () => {
    if (!uuid) return;
    setLoading(true);
    setError(null);
    try {
      const me = await getCurrentSession();
      if (!me) {
        router.replace("/login");
        return;
      }
      const [ev, ops] = await Promise.all([
        getEvidenceByUuid(uuid),
        listDocumentOpinions(uuid),
      ]);
      setEvidence(ev);
      setOpinions(ops);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "No se pudo cargar el expediente."
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uuid]);

  const isCompleted =
    evidence?.status === "SIGNED" || evidence?.status === "COMPLETED";

  const handleRequestOpinion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accepted) {
      setError("Debes aceptar la cláusula de delimitación legal.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await requestTechnicalOpinion(uuid, {
        reason,
        recipient_name: recipientName.trim(),
        reference_number: referenceNumber.trim() || undefined,
        disclaimer_accepted: accepted,
      });
      setRequestSuccess({ folio: res.folio, estimated_sla: res.estimated_sla });
      setRecipientName("");
      setReferenceNumber("");
      setAccepted(false);
      await loadData();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "No se pudo enviar la solicitud."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <SiteHeader active="dashboard" />

      <main className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link
              href="/dashboard"
              className="text-xs font-semibold text-[#0284C7] hover:underline"
            >
              ← Volver a Mi Panel
            </Link>
            <h1 className="mt-1 font-display text-2xl font-bold text-[#0F172A]">
              {evidence?.title || "Detalle del Expediente"}
            </h1>
            <p className="font-mono text-xs text-[#475569]">UUID: {uuid}</p>
          </div>
        </div>

        {loading && (
          <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-8 text-center text-xs text-slate-500">
            Cargando expediente y evidencia...
          </div>
        )}

        {error && (
          <div className="rounded-[12px] border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900">
            {error}
          </div>
        )}

        {evidence && (
          <>
            {/* Estado y Descarga Principal + Evidencia Secundaria */}
            <section className="rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      isCompleted
                        ? "bg-[#ECFDF5] text-[#059669]"
                        : "bg-amber-50 text-amber-800"
                    }`}
                  >
                    {isCompleted ? "✓ Completado / Firmado" : evidence.status}
                  </span>
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 font-mono text-[11px] text-[#334155]">
                    {evidence.document_type}
                  </span>
                </div>
                <Link
                  href={`/verify/${encodeURIComponent(uuid)}`}
                  className="text-xs font-semibold text-[#0284C7] hover:underline"
                >
                  Abrir vista pública QR →
                </Link>
              </div>

              <div className="grid gap-3 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-xs">
                <div>
                  <span className="font-semibold text-[#334155]">SHA-256 Original: </span>
                  <code className="break-all font-mono text-[11px] text-[#0F172A]">
                    {evidence.original_sha256}
                  </code>
                </div>
                {evidence.signed_sha256 && (
                  <div>
                    <span className="font-semibold text-[#334155]">SHA-256 Firmado: </span>
                    <code className="break-all font-mono text-[11px] text-[#059669]">
                      {evidence.signed_sha256}
                    </code>
                  </div>
                )}
              </div>

              {/* Acciones: Descarga Principal vs Evidencia Secundaria */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-4">
                <a
                  href={`${API_BASE_URL}/v1/verify/${encodeURIComponent(uuid)}/pdf`}
                  className="inline-flex items-center rounded-[10px] bg-[#0284C7] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-[#0369A1]"
                >
                  Descargar PDF firmado
                </a>

                {isCompleted && (
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={`${API_BASE_URL}/v1/verify/${encodeURIComponent(uuid)}/audit-report.pdf`}
                      className="inline-flex items-center rounded-[10px] border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC]"
                    >
                      Informe Técnico de Auditoría (PDF)
                    </a>
                    <a
                      href={`${API_BASE_URL}/v1/verify/${encodeURIComponent(uuid)}/bundle`}
                      className="inline-flex items-center rounded-[10px] border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC]"
                    >
                      JSON Pericial
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        setRequestSuccess(null);
                        setShowModal(true);
                      }}
                      className="inline-flex items-center rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2 text-xs font-medium text-[#334155] transition hover:border-[#0F172A] hover:text-[#0F172A]"
                    >
                      Solicitar Dictamen Técnico Formal
                    </button>
                  </div>
                )}
              </div>
            </section>

            {/* Firmantes y Estatus OCSP */}
            <section className="rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs space-y-3">
              <h2 className="font-display text-base font-bold text-[#0F172A]">
                Evidencia Criptográfica por Firmante ({evidence.signatures.length})
              </h2>
              <div className="divide-y divide-slate-100 text-xs">
                {evidence.signatures.map((s, idx) => (
                  <div key={idx} className="py-3 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#0F172A]">{s.signer_name}</span>
                      <span className="rounded-full bg-[#ECFDF5] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#059669]">
                        OCSP/Estado: {s.ocsp_status}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-[#475569]">
                      RFC/ID: {s.signer_rfc} · Serie .cer/Folio: {s.cert_serial_hex} ·{" "}
                      {new Date(s.signed_at).toLocaleString("es-MX")}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Historial de Dictámenes Técnicos Formales (Nivel 2) */}
            {isCompleted && (
              <section className="rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-[#0F172A]">
                    Dictámenes Técnicos Criptográficos Formales ({opinions.length})
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setRequestSuccess(null);
                      setShowModal(true);
                    }}
                    className="text-xs font-semibold text-[#0284C7] hover:underline"
                  >
                    + Nueva solicitud formal
                  </button>
                </div>
                {opinions.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No has solicitado un Dictamen Técnico Formal para este expediente. Para aclaraciones habituales puedes descargar directamente el Informe Técnico de Auditoría (Nivel 1).
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 pr-3">Folio</th>
                          <th className="py-2 pr-3">Motivo</th>
                          <th className="py-2 pr-3">Destinatario / Autoridad</th>
                          <th className="py-2 pr-3">Estatus</th>
                          <th className="py-2 text-right">Descarga</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {opinions.map((op) => (
                          <tr key={op.id}>
                            <td className="py-2.5 pr-3 font-mono font-semibold text-[#0F172A]">
                              {op.folio}
                            </td>
                            <td className="py-2.5 pr-3 text-[#334155]">
                              {REASON_LABELS[op.reason] || op.reason}
                            </td>
                            <td className="py-2.5 pr-3 text-[#334155]">
                              {op.recipient_name}
                              {op.reference_number && (
                                <span className="ml-1 font-mono text-[11px] text-slate-500">
                                  ({op.reference_number})
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 pr-3">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                  op.status === "ISSUED"
                                    ? "bg-[#ECFDF5] text-[#059669]"
                                    : "bg-[#E0F2FE] text-[#0284C7]"
                                }`}
                              >
                                {op.status === "ISSUED"
                                  ? "Emitido"
                                  : "En revisión (24-48h hábiles)"}
                              </span>
                            </td>
                            <td className="py-2.5 text-right">
                              {op.status === "ISSUED" ? (
                                <button
                                  type="button"
                                  onClick={() => downloadFormalOpinionPdf(op.id, op.folio)}
                                  className="rounded-lg border border-[#0284C7] bg-[#E0F2FE] px-3 py-1 text-[11px] font-semibold text-[#0F172A] hover:bg-[#BAE6FD]"
                                >
                                  Descargar Dictamen PDF
                                </button>
                              ) : (
                                <span className="text-[11px] text-slate-400">Pendiente</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </main>

      {/* Modal Solicitud Dictamen Técnico Formal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          {requestSuccess ? (
            <div className="w-full max-w-md space-y-4 rounded-[12px] border border-[#059669]/40 bg-white p-6 shadow-lg">
              <h3 className="font-display text-lg font-bold text-[#059669]">
                Solicitud registrada correctamente
              </h3>
              <p className="text-xs leading-relaxed text-[#334155]">
                Tu solicitud de <strong>Dictamen Técnico Criptográfico Formal</strong> quedó registrada con el folio{" "}
                <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono font-bold text-[#0F172A]">
                  {requestSuccess.folio}
                </code>
                .
              </p>
              <div className="rounded-[10px] bg-[#E0F2FE] p-3 text-xs text-[#0F172A]">
                Tiempo estimado de atención y emisión: <strong>{requestSuccess.estimated_sla}</strong>. Recibirás un correo cuando esté listo para descarga en este mismo expediente.
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="rounded-[10px] bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white"
                >
                  Entendido
                </button>
              </div>
            </div>
          ) : (
            <form
              onSubmit={handleRequestOpinion}
              className="w-full max-w-lg space-y-4 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-lg"
            >
              <h3 className="font-display text-lg font-bold text-[#0F172A]">
                Solicitar Dictamen Técnico Criptográfico Formal
              </h3>

              <div className="rounded-[10px] bg-[#E0F2FE] p-3 text-xs leading-relaxed text-[#0F172A]">
                Exclusivo para <strong>impugnaciones formales, auditorías externas o requerimientos de autoridad</strong>. Nuestro equipo técnico revisará el expediente y emitirá el dictamen foliado en <strong>24 a 48 horas hábiles</strong>.
              </div>

              <label className="block space-y-1 text-xs">
                <span className="font-semibold text-[#0F172A]">Motivo de la solicitud *</span>
                <select
                  value={reason}
                  onChange={(e) =>
                    setReason(
                      e.target.value as
                        | "IMPUGNACION_FIRMA"
                        | "REQUERIMIENTO_AUTORIDAD"
                        | "AUDITORIA_EXTERNA"
                        | "OTRO"
                    )
                  }
                  className="w-full rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                >
                  <option value="IMPUGNACION_FIRMA">Impugnación de firma</option>
                  <option value="REQUERIMIENTO_AUTORIDAD">Requerimiento de autoridad</option>
                  <option value="AUDITORIA_EXTERNA">Auditoría externa</option>
                  <option value="OTRO">Otro</option>
                </select>
              </label>

              <label className="block space-y-1 text-xs">
                <span className="font-semibold text-[#0F172A]">
                  Nombre del destinatario o autoridad *
                </span>
                <input
                  type="text"
                  required
                  value={recipientName}
                  onChange={(e) => setRecipientName(e.target.value)}
                  placeholder="Ej. Juzgado Tercero Mercantil / Área Legal Corporativa"
                  className="w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-xs"
                />
              </label>

              <label className="block space-y-1 text-xs">
                <span className="font-semibold text-[#0F172A]">
                  Número de expediente o referencia (opcional)
                </span>
                <input
                  type="text"
                  value={referenceNumber}
                  onChange={(e) => setReferenceNumber(e.target.value)}
                  placeholder="Ej. Exp. 412/2026"
                  className="w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 font-mono text-xs"
                />
              </label>

              <label className="flex items-start gap-2 rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-3 text-[11px] leading-relaxed text-[#334155]">
                <input
                  type="checkbox"
                  required
                  checked={accepted}
                  onChange={(e) => setAccepted(e.target.checked)}
                  className="mt-0.5 rounded border-[#CBD5E1]"
                />
                <span>
                  Acepto que este documento es un{" "}
                  <strong>reporte de hechos técnicos criptográficos</strong> (integridad SHA-256, registro y validación OCSP/SAT bajo arquitectura Zero-Knowledge);{" "}
                  <strong>no constituye asesoría jurídica, opinión legal ni un peritaje judicial</strong>, ni incluye honorarios de abogados, peritos externos o costas judiciales.
                </span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="rounded-[10px] border border-[#CBD5E1] px-4 py-2 text-xs font-semibold text-[#334155]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting || !accepted || !recipientName.trim()}
                  className="rounded-[10px] bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white disabled:bg-slate-300"
                >
                  {submitting ? "Enviando..." : "Enviar solicitud formal"}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
