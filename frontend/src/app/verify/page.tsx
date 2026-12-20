"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PdfUploadZone } from "@/components/PdfUploadZone";
import { SiteHeader } from "@/components/SiteHeader";
import { getCurrentSession, inspectSignedPdf, UserSession, VerifyInspectResponse } from "@/lib/api";

function formatAuthorityLabel(authorityType?: string): string {
  switch (authorityType) {
    case "SAT":
      return "SAT (e.firma)";
    case "SE":
      return "Secretaría de Economía";
    case "SELF_SIGNED":
      return "Autofirmado";
    default:
      return "PSC / Otra AC";
  }
}

export default function VerifyPage() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [isInspecting, setIsInspecting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [report, setReport] = useState<VerifyInspectResponse | null>(null);
  const [user, setUser] = useState<UserSession | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);

  useEffect(() => {
    getCurrentSession()
      .then(setUser)
      .catch(() => setUser(null))
      .finally(() => setLoadingAuth(false));
  }, []);

  const handleFileSelect = async (file: File | null) => {
    setPdfFile(file);
    setErrorMessage(null);
    setReport(null);
    if (!file) return;

    setIsInspecting(true);
    try {
      const data = await inspectSignedPdf(file);
      setReport(data);
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : "No se pudo verificar el PDF."
      );
    } finally {
      setIsInspecting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <SiteHeader active="verify" />

      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        {loadingAuth ? (
          <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-8 text-center text-sm text-[#64748B]">
            Verificando sesión...
          </div>
        ) : !user ? (
          <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-8 text-center shadow-xs">
            <span className="inline-flex rounded-full bg-[#ECFDF5] px-3 py-1 text-[11px] font-semibold text-[#059669]">
              VALIDACIÓN ILIMITADA PARA USUARIOS REGISTRADOS
            </span>
            <h1 className="mt-4 font-display text-2xl font-bold text-[#0F172A]">
              Inicia sesión para validar documentos firmados
            </h1>
            <p className="mt-2 text-sm text-[#475569]">
              La inspección criptográfica de PDFs y validación contra OCSP/CRL del SAT es gratuita e ilimitada para usuarios con cuenta en FideSign.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Link
                href="/register"
                className="rounded-[10px] bg-[#0F172A] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#1E293B]"
              >
                Crear cuenta gratis
              </Link>
              <Link
                href="/login"
                className="rounded-[10px] border border-[#CBD5E1] bg-white px-6 py-2.5 text-sm font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
              >
                Iniciar sesión
              </Link>
            </div>
          </div>
        ) : (
          <>
        <div className="mb-6">
          <h1 className="font-display text-2xl font-bold text-[#0F172A]">
            Validador Universal de Firmas PDF
          </h1>
          <p className="mt-1 text-xs text-[#334155]">
            Verifica integridad PAdES, certificados SAT / Secretaría de Economía
            / PSC y sellos de tiempo NOM-151.
          </p>
        </div>

      <div className="space-y-6">
        <PdfUploadZone selectedFile={pdfFile} onFileSelect={handleFileSelect} />

        {isInspecting && (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600">
            Inspeccionando firmas PAdES, sellos RFC 3161 y estado OCSP/CRL...
          </div>
        )}

        {errorMessage && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900">
            {errorMessage}
          </div>
        )}

        {report && (
          <section className="space-y-4">
            <div
              className={`rounded-xl border p-5 ${
                !report.signed
                  ? "border-amber-200 bg-amber-50 text-amber-950"
                  : report.all_intact
                    ? "border-emerald-200 bg-emerald-50 text-emerald-950"
                    : "border-rose-200 bg-rose-50 text-rose-950"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold">
                  {!report.signed
                    ? "Documento sin firmas digitales incrustadas"
                    : report.all_intact
                      ? `Documento íntegro (${report.signature_count} ${
                          report.signature_count === 1 ? "firma" : "firmas"
                        })`
                      : "Advertencia: al menos una firma presenta alteraciones"}
                </h2>
                <span className="rounded-full bg-white/80 px-2.5 py-0.5 text-xs font-medium">
                  {report.filename}
                </span>
              </div>
              <p className="mt-2 break-all font-mono text-[11px] opacity-80">
                SHA-256: {report.pdf_sha256_hex}
              </p>
              {report.nom151_attachments &&
                report.nom151_attachments.length > 0 && (
                  <p className="mt-2 text-xs font-medium">
                    Constancia NOM-151 adjunta:{" "}
                    {report.nom151_attachments.join(", ")}
                  </p>
                )}
            </div>

            {report.signatures.map((sig, idx) => (
              <div
                key={`${sig.field_name}-${idx}`}
                className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <span className="text-xs text-slate-500">
                      Firma #{idx + 1} · {sig.field_name} ·{" "}
                      {formatAuthorityLabel(sig.certificate.authority_type)}
                    </span>
                    <h3 className="text-sm font-semibold text-slate-900">
                      {sig.certificate.nombre_titular}
                    </h3>
                  </div>

                  <div className="flex flex-wrap gap-1.5 text-[11px] font-medium">
                    <span
                      className={`rounded-full px-2.5 py-0.5 ${
                        sig.intact && sig.cryptographically_valid
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-rose-100 text-rose-800"
                      }`}
                    >
                      {sig.intact && sig.cryptographically_valid
                        ? "Integridad OK"
                        : "Alterado"}
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 ${
                        sig.certificate.ocsp_status === "GOOD"
                          ? "bg-emerald-100 text-emerald-800"
                          : sig.certificate.ocsp_status === "REVOKED" ||
                              sig.certificate.ocsp_status === "EXPIRED"
                            ? "bg-rose-100 text-rose-800"
                            : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {sig.certificate.authority_type || "AC"}:{" "}
                      {sig.certificate.ocsp_status} (
                      {sig.certificate.validation_source})
                    </span>
                    {sig.legacy_algorithm && (
                      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-amber-800">
                        Algoritmo histórico ({sig.digest_algorithm.toUpperCase()})
                      </span>
                    )}
                  </div>
                </div>

                <dl className="grid gap-3 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-slate-500">RFC</dt>
                    <dd className="font-mono font-medium text-slate-900">
                      {sig.certificate.rfc}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Autoridad Emisora</dt>
                    <dd className="text-slate-800">
                      {sig.certificate.issuer_name || "Desconocido"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Serie del Certificado</dt>
                    <dd className="break-all font-mono text-[11px] text-slate-800">
                      {sig.certificate.serial_number_hex}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Vigencia del Certificado</dt>
                    <dd className="text-slate-800">
                      {new Date(sig.certificate.valid_from).toLocaleDateString(
                        "es-MX"
                      )}{" "}
                      –{" "}
                      {new Date(sig.certificate.valid_to).toLocaleDateString(
                        "es-MX"
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Fecha declarada de firma</dt>
                    <dd className="text-slate-800">
                      {sig.signed_at
                        ? new Date(sig.signed_at).toLocaleString("es-MX")
                        : "No declarada"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">
                      Sello de Tiempo (RFC 3161 / TSA)
                    </dt>
                    <dd className="text-slate-800">
                      {sig.timestamp?.present
                        ? `${
                            sig.timestamp.timestamp_dt
                              ? new Date(
                                  sig.timestamp.timestamp_dt
                                ).toLocaleString("es-MX")
                              : "Presente"
                          }${sig.timestamp.tsa_name ? ` (${sig.timestamp.tsa_name})` : ""}`
                        : "Sin sello TSA"}
                    </dd>
                  </div>
                </dl>
              </div>
            ))}
          </section>
        )}
      </div>
          </>
        )}
      </main>
    </div>
  );
}
