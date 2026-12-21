"use client";

import { useEffect, useState } from "react";
import {
  blockUserLfpdppp,
  DeletionCertificateItem,
  downloadDeletionCertificatePdf,
  eraseUserLfpdppp,
  getUserErasureAssessment,
  requestTrashChallenge,
  TrashChallengeResponse,
  UserErasureAssessment,
} from "@/lib/api";

interface UserErasureModalProps {
  userId: string;
  adminScope?: boolean;
  onClose: () => void;
  onCompleted: () => Promise<void> | void;
}

export function UserErasureModal({
  userId,
  adminScope = false,
  onClose,
  onCompleted,
}: UserErasureModalProps) {
  const [assessment, setAssessment] = useState<UserErasureAssessment | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<TrashChallengeResponse | null>(null);
  const [confirmWord, setConfirmWord] = useState("");
  const [ackRisk, setAckRisk] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [issuedCert, setIssuedCert] = useState<DeletionCertificateItem | null>(null);
  const [blockedOk, setBlockedOk] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await getUserErasureAssessment(userId, adminScope);
        if (!cancelled) setAssessment(res);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "No se pudo evaluar el usuario.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, adminScope]);

  const handleBlock = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await blockUserLfpdppp(userId, adminScope);
      setBlockedOk(true);
      await onCompleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al aplicar bloqueo.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartErase = async () => {
    setError(null);
    try {
      const ch = await requestTrashChallenge("user_arco");
      setChallenge(ch);
      setConfirmWord("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo generar palabra variable.");
    }
  };

  const handleConfirmErase = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await eraseUserLfpdppp(userId, confirmWord, ackRisk, adminScope);
      setIssuedCert(res.certificate);
      setChallenge(null);
      await onCompleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo suprimir al usuario.");
    } finally {
      setSubmitting(false);
    }
  };

  const hasProtected = (assessment?.protected_documents.length ?? 0) > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div className="w-full max-w-xl space-y-4 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-lg max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-lg font-bold text-[#0F172A]">
              Baja y Supresión de Datos (LFPDPPP Arts. 25–26)
            </h3>
            {assessment && (
              <p className="text-xs text-[#475569]">
                Titular: <strong>{assessment.user.full_name || "Sin nombre"}</strong> (
                <code className="font-mono">{assessment.user.email}</code>)
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-[#CBD5E1] px-2 py-1 text-xs font-semibold text-[#334155]"
          >
            ✕
          </button>
        </div>

        {loading && (
          <p className="text-xs text-slate-500">
            Analizando documentos vigentes y plazos de retención legal...
          </p>
        )}

        {error && (
          <div className="rounded-[10px] border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
            {error}
          </div>
        )}

        {blockedOk && (
          <div className="space-y-3 rounded-[10px] border border-sky-200 bg-[#E0F2FE] p-4 text-xs text-[#0F172A]">
            <p className="font-bold">Bloqueo Art. 26 LFPDPPP aplicado</p>
            <p>
              La cuenta quedó desactivada operativamente y sin acceso, pero se conserva bloqueada la evidencia probatoria hasta que concluyan los plazos legales de retención.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white"
            >
              Cerrar
            </button>
          </div>
        )}

        {issuedCert && (
          <div className="space-y-3 rounded-[10px] border border-emerald-300 bg-[#ECFDF5] p-4 text-xs text-[#065F46]">
            <p className="font-bold text-sm">
              Supresión definitiva completada — Acta emitida
            </p>
            <p>
              Se destruyeron las imágenes KYC (INE/Selfie), trazos autógrafos y PII del titular, conservando únicamente huellas SHA-256. Folio:{" "}
              <code className="font-mono font-bold text-[#0F172A]">{issuedCert.folio}</code>
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-semibold text-[#334155]"
              >
                Cerrar
              </button>
              <button
                type="button"
                onClick={() => downloadDeletionCertificatePdf(issuedCert.id, issuedCert.folio)}
                className="rounded-lg bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1]"
              >
                Descargar Acta de Destrucción (PDF)
              </button>
            </div>
          </div>
        )}

        {assessment && !blockedOk && !issuedCert && (
          <div className="space-y-4 text-xs">
            {assessment.user.erased_at ? (
              <div className="rounded-[10px] border border-slate-200 bg-slate-50 p-3 text-slate-700">
                Los datos personales de este usuario ya fueron suprimidos el{" "}
                {new Date(assessment.user.erased_at).toLocaleString("es-MX")}.
              </div>
            ) : (
              <>
                {/* Diagnóstico de Riesgo */}
                <div
                  className={`rounded-[10px] border p-3.5 ${
                    assessment.risk_level === "HIGH"
                      ? "border-rose-300 bg-rose-50 text-rose-950"
                      : assessment.risk_level === "LOW"
                      ? "border-amber-300 bg-amber-50 text-amber-950"
                      : "border-emerald-200 bg-emerald-50 text-emerald-950"
                  }`}
                >
                  <p className="font-bold">
                    {assessment.risk_level === "HIGH"
                      ? "⚠ Riesgo Probatorio ALTO: No es momento de destruir la evidencia"
                      : assessment.risk_level === "LOW"
                      ? "ℹ Documentos vigentes con e.firma SAT (Riesgo bajo)"
                      : "✓ Sin documentos vigentes ni en plazo de retención"}
                  </p>
                  <p className="mt-1 leading-relaxed">
                    {assessment.risk_level === "HIGH"
                      ? `El titular participó en ${assessment.protected_documents.length} documento(s) vigentes o en retención legal con Firma Simple / INE+Selfie. Destruir sus trazos e imágenes ahora impedirá hacer un cotejo visual o pericial si alguien objeta la firma.`
                      : assessment.risk_level === "LOW"
                      ? `Tiene ${assessment.protected_documents.length} documento(s) vigentes firmados con e.firma SAT (la prueba principal vive en el PDF PAdES), aunque se recomienda aplicar Bloqueo Art. 26 LFPDPPP hasta concluir la vigencia.`
                      : "Todos los plazos legales de retención han concluido. Puedes proceder con la supresión definitiva."}
                  </p>
                </div>

                {hasProtected && (
                  <div className="max-h-40 overflow-y-auto rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                    <p className="mb-1.5 font-semibold text-[#0F172A]">
                      Documentos protegidos por vigencia / política ({assessment.protected_documents.length}):
                    </p>
                    <ul className="space-y-1 text-[11px] text-[#334155]">
                      {assessment.protected_documents.map((d) => (
                        <li key={d.workflow_id} className="flex flex-wrap justify-between gap-2">
                          <span className="font-medium">
                            {d.title} ({d.signature_method})
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">
                            Retener hasta:{" "}
                            {d.retain_until === "Indefinida"
                              ? "Indefinida"
                              : new Date(d.retain_until).toLocaleDateString("es-MX")}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {!challenge ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-3">
                    {hasProtected && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={handleBlock}
                        className="rounded-[10px] bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1]"
                      >
                        Aplicar Bloqueo LFPDPPP (Recomendado)
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleStartErase}
                      className="ml-auto rounded-[10px] border border-[#DC2626] px-4 py-2 text-xs font-semibold text-[#DC2626] hover:bg-rose-50"
                    >
                      {hasProtected
                        ? "Destruir anticipadamente (+ Acta)"
                        : "Suprimir definitivamente (+ Acta)"}
                    </button>
                  </div>
                ) : (
                  <form
                    onSubmit={handleConfirmErase}
                    className="space-y-3 rounded-[10px] border border-[#DC2626]/40 bg-rose-50/40 p-4"
                  >
                    {hasProtected && (
                      <label className="flex items-start gap-2 text-[11px] text-rose-950">
                        <input
                          type="checkbox"
                          required
                          checked={ackRisk}
                          onChange={(e) => setAckRisk(e.target.checked)}
                          className="mt-0.5 rounded border-rose-400"
                        />
                        <span>
                          Asumo bajo responsabilidad de la empresa la destrucción anticipada de imágenes INE/Selfie y trazos autógrafos, entendiendo que los documentos listados siguen dentro de su plazo de vigencia o retención legal.
                        </span>
                      </label>
                    )}

                    <label className="block space-y-1">
                      <span className="font-semibold text-[#0F172A]">
                        Escribe la palabra variable{" "}
                        <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[#DC2626]">
                          {challenge.challenge_word}
                        </code>{" "}
                        para confirmar:
                      </span>
                      <input
                        type="text"
                        required
                        value={confirmWord}
                        onChange={(e) => setConfirmWord(e.target.value)}
                        placeholder={challenge.challenge_word}
                        className="w-full rounded-[8px] border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-xs uppercase"
                      />
                    </label>

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setChallenge(null)}
                        className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#334155]"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={
                          submitting ||
                          (hasProtected && !ackRisk) ||
                          confirmWord.trim().toUpperCase() !== challenge.challenge_word
                        }
                        className="rounded-lg bg-[#DC2626] px-4 py-1.5 text-xs font-semibold text-white disabled:bg-slate-300"
                      >
                        {submitting ? "Suprimiendo..." : "Confirmar Supresión y Emitir Acta"}
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
