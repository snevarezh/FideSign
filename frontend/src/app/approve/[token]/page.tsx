"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { SiteHeader } from "@/components/SiteHeader";
import {
  ApprovalPublicContextResponse,
  decideApprovalWithEfirma,
  decideInternalApproval,
  getPublicApprovalContext,
} from "@/lib/api";
import { signPayloadWithEfirma } from "@/lib/efirma";

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || "");
      resolve(res.includes(",") ? res.split(",")[1] : res);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export default function PublicApprovePage() {
  const params = useParams<{ token: string }>();
  const rawToken = typeof params?.token === "string" ? params.token : "";

  const [isEmbed, setIsEmbed] = useState(false);
  const [ctx, setCtx] = useState<ApprovalPublicContextResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [resultMsg, setResultMsg] = useState<string | null>(null);

  // e.firma state (only when auth_method === EFIRMA_SAT)
  const [cerFile, setCerFile] = useState<File | null>(null);
  const [keyFile, setKeyFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");

  const load = async () => {
    if (!rawToken) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      setCtx(await getPublicApprovalContext(rawToken));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "No se pudo cargar la aprobación.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      setIsEmbed(sp.get("embed") === "1");
    }
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawToken]);

  const notifyParent = (status: string, extra?: Record<string, unknown>) => {
    if (typeof window !== "undefined" && window.parent !== window) {
      window.parent.postMessage(
        { type: "fidesign.approval.decided", approval_id: ctx?.approval_id, status, ...extra },
        "*"
      );
    }
  };

  const handleDecision = async (decision: "APPROVED" | "REJECTED") => {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await decideInternalApproval(rawToken, decision, comment);
      setResultMsg(
        decision === "APPROVED"
          ? `Aprobado y firmado con CA interna (Huella: ${res.cert_fingerprint?.slice(0, 16)}...).`
          : "Solicitud rechazada."
      );
      notifyParent(decision, res);
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "No se pudo procesar la decisión.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleEfirmaApprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ctx || !cerFile || !keyFile || !password) {
      setErrorMsg("Selecciona .cer, .key y contraseña.");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const canonicalStr = JSON.stringify(ctx.payload_json, Object.keys(ctx.payload_json).sort());
      const payloadBytes = new TextEncoder().encode(canonicalStr);
      const signed = await signPayloadWithEfirma({ payloadBytes, cerFile, keyFile, password });
      const cerB64 = await fileToBase64(cerFile);
      const res = await decideApprovalWithEfirma(rawToken, cerB64, signed.signatureBase64, comment);
      setResultMsg(`Aprobado con e.firma SAT (Huella: ${res.cert_fingerprint.slice(0, 16)}...).`);
      notifyParent("APPROVED", res);
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Error al firmar con e.firma.");
    } finally {
      setSubmitting(false);
      setPassword("");
    }
  };

  const canDecide = ctx && ctx.approval_status === "IN_PROGRESS" && ctx.step_status === "PENDING";

  return (
    <div className={isEmbed ? "min-h-screen bg-white p-4 text-[#0F172A]" : "min-h-screen bg-[#F8FAFC] text-[#0F172A]"}>
      {!isEmbed && <SiteHeader />}

      <main className={isEmbed ? "mx-auto max-w-xl" : "mx-auto max-w-2xl px-4 py-8 sm:px-6"}>
        {loading ? (
          <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-8 text-center text-sm text-[#64748B]">
            Cargando solicitud de aprobación...
          </div>
        ) : !ctx ? (
          <div className="rounded-[12px] border border-[#FCA5A5] bg-white p-6 text-center text-sm text-[#DC2626]">
            {errorMsg || "Enlace inválido."}
          </div>
        ) : (
          <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="rounded-full bg-[#E0F2FE] px-2.5 py-0.5 text-[11px] font-semibold text-[#0284C7]">
                {ctx.category} · Paso {ctx.step_order}
              </span>
              <span className="font-mono text-[11px] text-[#64748B]">
                {ctx.approved_count}/{ctx.total_steps} aprobaciones
              </span>
            </div>

            <h1 className="mt-3 font-display text-lg font-bold text-[#0F172A]">{ctx.title}</h1>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Aprobador: <strong>{ctx.approver_name}</strong> ({ctx.approver_email})
            </p>

            {/* Datos estructurados sin PDF */}
            <div className="mt-4 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-4">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                Datos de la operación
              </div>
              <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {Object.entries(ctx.payload_json).map(([k, v]) => (
                  <div key={k} className="rounded bg-white px-3 py-2 border border-[#E2E8F0]">
                    <dt className="font-mono text-[10px] text-[#64748B]">{k}</dt>
                    <dd className="text-xs font-semibold text-[#0F172A] break-all">
                      {typeof v === "object" ? JSON.stringify(v) : String(v)}
                    </dd>
                  </div>
                ))}
              </dl>
              <div className="mt-2 font-mono text-[10px] text-[#64748B] break-all">
                SHA-256 canónico: {ctx.payload_sha256}
              </div>
            </div>

            {errorMsg && (
              <div className="mt-4 rounded-[10px] border border-[#FCA5A5] bg-[#FEF2F2] p-3 text-xs text-[#DC2626]">
                {errorMsg}
              </div>
            )}

            {resultMsg && (
              <div className="mt-4 rounded-[10px] border border-[#6EE7B7] bg-[#ECFDF5] p-3 text-xs font-semibold text-[#059669]">
                {resultMsg}
              </div>
            )}

            {!canDecide ? (
              <div className="mt-4 rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-4 text-xs text-[#475569]">
                Estado actual: <strong>{ctx.step_status}</strong> (Solicitud: {ctx.approval_status}).
              </div>
            ) : (
              <div className="mt-5 space-y-4">
                <textarea
                  rows={2}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Comentario de autorización o rechazo (opcional)"
                  className="w-full rounded-[10px] border border-[#CBD5E1] p-2.5 text-xs outline-none focus:border-[#0284C7]"
                />

                {ctx.auth_method === "INTERNAL_CA" ? (
                  <div className="flex gap-3">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleDecision("APPROVED")}
                      className="flex-1 rounded-[10px] bg-[#059669] py-2.5 text-sm font-semibold text-white hover:bg-[#047857] disabled:opacity-50"
                    >
                      {submitting ? "Firmando..." : "Aprobar (Certificado CA Interna)"}
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleDecision("REJECTED")}
                      className="rounded-[10px] border border-[#FCA5A5] bg-white px-4 py-2.5 text-sm font-semibold text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-50"
                    >
                      Rechazar
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleEfirmaApprove} className="space-y-3">
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        type="file"
                        accept=".cer"
                        onChange={(e) => setCerFile(e.target.files?.[0] || null)}
                        className="rounded-[8px] border border-[#CBD5E1] px-2 py-1.5 text-xs"
                      />
                      <input
                        type="file"
                        accept=".key"
                        onChange={(e) => setKeyFile(e.target.files?.[0] || null)}
                        className="rounded-[8px] border border-[#CBD5E1] px-2 py-1.5 text-xs"
                      />
                    </div>
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Contraseña e.firma"
                      className="w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-xs"
                    />
                    <div className="flex gap-3">
                      <button
                        type="submit"
                        disabled={submitting}
                        className="flex-1 rounded-[10px] bg-[#0F172A] py-2.5 text-sm font-semibold text-white"
                      >
                        {submitting ? "Firmando..." : "Aprobar con e.firma (SAT)"}
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handleDecision("REJECTED")}
                        className="rounded-[10px] border border-[#FCA5A5] bg-white px-4 py-2.5 text-sm font-semibold text-[#DC2626]"
                      >
                        Rechazar
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
