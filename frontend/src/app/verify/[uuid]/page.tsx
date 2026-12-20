"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { EvidencePageData, getEvidenceByUuid } from "@/lib/api";

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8001";

function formatAssuranceBadge(level: string): {
  label: string;
  description: string;
} {
  if (level === "FULL_PSC_NOM151") {
    return {
      label: "Nivel Probatorio Pleno (NOM-151 / PSC)",
      description:
        "Cuenta con constancia de conservación y fecha cierta conforme a los Arts. 89 y 93 del Código de Comercio.",
    };
  }
  return {
    label: "Nivel Operativo / Pericial Favorable (Art. 97 CCom)",
    description:
      "Firma electrónica avanzada e.firma verificable pericialmente (CNPCF Arts. 308, 320, 328 y 331 fr. I). No incluye presunción NOM-151 de PSC.",
  };
}

export default function EvidenceByUuidPage() {
  const params = useParams<{ uuid: string }>();
  const uuid = params?.uuid ?? "";

  const [data, setData] = useState<EvidencePageData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!uuid) return;
    setLoading(true);
    getEvidenceByUuid(uuid)
      .then((res) => {
        setData(res);
        setError(null);
      })
      .catch((err: unknown) => {
        setError(
          err instanceof Error
            ? err.message
            : "No se pudo consultar la constancia."
        );
      })
      .finally(() => setLoading(false));
  }, [uuid]);

  const assurance = data ? formatAssuranceBadge(data.assurance_level) : null;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <SiteHeader active="verify" />

      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold text-[#0F172A]">
              Página de Evidencias FideSign
            </h1>
            <p className="mt-0.5 font-mono text-xs text-[#334155]">
              UUID: {uuid}
            </p>
          </div>
          <Link
            href="/verify"
            className="rounded-[10px] border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC]"
          >
            Inspeccionar otro PDF
          </Link>
        </div>

      {loading && (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
          Consultando expediente de evidencias...
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-900">
          {error}
        </div>
      )}

      {data && assurance && (
        <div className="space-y-6">
          <section className="overflow-hidden rounded-[12px] border border-[#CBD5E1] bg-white shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#059669] px-5 py-3.5 text-white">
              <div className="flex items-center gap-2">
                <span className="font-bold">✓</span>
                <span className="font-display text-sm font-bold">
                  {assurance.label}
                </span>
              </div>
              <span className="rounded-full bg-white/20 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-white">
                {data.status} · {data.document_type}
              </span>
            </div>
            <div className="p-5">
              <p className="text-xs leading-relaxed text-[#334155]">
                {assurance.description}
              </p>
              <div className="mt-4 flex flex-wrap gap-2.5">
                <a
                  href={`${API_BASE_URL}/v1/verify/${encodeURIComponent(uuid)}/pdf`}
                  className="inline-flex items-center rounded-[10px] bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#0369A1]"
                >
                  Descargar PDF firmado
                </a>
                {(data.status === "SIGNED" || data.status === "COMPLETED") && (
                  <a
                    href={`${API_BASE_URL}/v1/verify/${encodeURIComponent(uuid)}/audit-report.pdf`}
                    className="inline-flex items-center rounded-[10px] border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC]"
                  >
                    Informe Técnico de Auditoría (PDF)
                  </a>
                )}
                <a
                  href={`${API_BASE_URL}/v1/verify/${encodeURIComponent(uuid)}/bundle`}
                  className="inline-flex items-center rounded-[10px] border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC]"
                >
                  Descargar Expediente Pericial (JSON)
                </a>
              </div>
            </div>
          </section>

          <section className="space-y-4 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs">
            <h2 className="font-display text-base font-bold text-[#0F172A]">
              Documento y Modelo de 3 Fechas
            </h2>

            <dl className="grid gap-3 text-xs sm:grid-cols-2">
              <div>
                <dt className="text-slate-500">Documento</dt>
                <dd className="font-medium text-slate-900">{data.title}</dd>
              </div>
              <div>
                <dt className="text-slate-500">
                  Fecha técnica de estampado (inmutable)
                </dt>
                <dd className="font-medium text-slate-900">
                  {data.signed_at
                    ? new Date(data.signed_at).toLocaleString("es-MX")
                    : "Pendiente"}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">
                  Fecha de celebración declarada
                </dt>
                <dd className="text-slate-800">
                  {data.declared_celebration_at
                    ? new Date(data.declared_celebration_at).toLocaleDateString(
                        "es-MX"
                      )
                    : "No declarada por separado"}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Fecha de entrada en vigor</dt>
                <dd className="text-slate-800">
                  {data.effective_at
                    ? new Date(data.effective_at).toLocaleDateString("es-MX")
                    : "No especificada"}
                </dd>
              </div>
            </dl>

            <div className="space-y-2 border-t border-slate-100 pt-3 text-xs">
              <div>
                <span className="text-slate-500">SHA-256 original:</span>
                <p className="break-all font-mono text-[11px] text-slate-800">
                  {data.original_sha256}
                </p>
              </div>
              {data.signed_sha256 && (
                <div>
                  <span className="text-slate-500">SHA-256 PDF firmado:</span>
                  <p className="break-all font-mono text-[11px] text-slate-800">
                    {data.signed_sha256}
                  </p>
                </div>
              )}
            </div>
          </section>

          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-semibold text-slate-900">
              Firmantes Verificados ({data.signatures.length})
            </h2>
            {data.signatures.map((sig, idx) => (
              <div
                key={`${sig.cert_serial_hex}-${idx}`}
                className="rounded-lg border border-slate-100 bg-slate-50 p-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">
                    {sig.signer_name} ({sig.signer_rfc})
                  </span>
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
                    {sig.authority_type || "SAT"}: {sig.ocsp_status} (
                    {sig.validation_source})
                  </span>
                </div>
                <p className="mt-1 text-slate-600">
                  Emisor: {sig.issuer_name || "SAT"} · Serie:{" "}
                  <span className="font-mono">{sig.cert_serial_hex}</span>
                </p>
              </div>
            ))}
          </section>

          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-semibold text-slate-900">
              Bitácora Append-Only (Hashes Encadenados)
            </h2>
            <div className="space-y-2">
              {data.events.map((ev, idx) => (
                <div
                  key={`${ev.event_hash}-${idx}`}
                  className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {ev.event_type}
                    </span>
                    <span className="text-slate-500">
                      {new Date(ev.occurred_at).toLocaleString("es-MX")}
                    </span>
                  </div>
                  <p className="mt-1 break-all font-mono text-[10px] text-slate-600">
                    prev: {ev.prev_event_hash} → hash: {ev.event_hash}
                  </p>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
      </main>
    </div>
  );
}
