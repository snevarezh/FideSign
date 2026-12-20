"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  CertificateValidation,
  finalizePadesSigning,
  preparePadesSigning,
} from "@/lib/api";
import {
  base64ToUint8Array,
  decryptKeyToWebCrypto,
  EfirmaCertificateInfo,
  parseCerCertificate,
  signPayloadWithEfirma,
} from "@/lib/efirma";

interface EfirmaSignPanelProps {
  pdfFile: File | null;
}

interface CompletedPadesResult {
  certificate: EfirmaCertificateInfo;
  satValidation: CertificateValidation;
  signedFilename: string;
  signedSha256: string;
  verificationUuid: string;
  downloadUrl: string;
  locallyVerified: boolean;
}

function formatMxDateInput(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

function parseMxDate(value: string): { isoDate: string } | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!match) return null;
  const [, dd, mm, yyyy] = match;
  const day = Number(dd);
  const month = Number(mm);
  const year = Number(yyyy);
  if (year < 1900 || year > 2100 || month < 1 || month > 12) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return { isoDate: `${yyyy}-${mm}-${dd}` };
}

export function EfirmaSignPanel({ pdfFile }: EfirmaSignPanelProps) {
  const [cerFile, setCerFile] = useState<File | null>(null);
  const [keyFile, setKeyFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [documentType, setDocumentType] = useState("GENERAL");
  const [declaredDate, setDeclaredDate] = useState("");
  const nativeDateRef = useRef<HTMLInputElement | null>(null);
  const [isSigning, setIsSigning] = useState(false);
  const [stepLabel, setStepLabel] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<CompletedPadesResult | null>(null);

  useEffect(() => {
    return () => {
      if (result?.downloadUrl) {
        URL.revokeObjectURL(result.downloadUrl);
      }
    };
  }, [result]);

  const isReady = Boolean(
    pdfFile && cerFile && keyFile && password.length > 0 && !isSigning
  );

  const triggerDownload = (url: string, filename: string) => {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleSign = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!pdfFile || !cerFile || !keyFile || !password) return;

    setIsSigning(true);
    setErrorMessage(null);
    if (result?.downloadUrl) {
      URL.revokeObjectURL(result.downloadUrl);
    }
    setResult(null);

    try {
      setStepLabel("Validando credenciales localmente en RAM...");
      const [cerBuffer, keyBuffer] = await Promise.all([
        cerFile.arrayBuffer(),
        keyFile.arrayBuffer(),
      ]);
      const { certificate, info } = parseCerCertificate(cerBuffer);
      await decryptKeyToWebCrypto(keyBuffer, password, certificate);

      setStepLabel("Preparando PDF PAdES y validando .cer contra SAT...");
      let declaredIso: string | undefined;
      if (declaredDate.trim()) {
        const parsed = parseMxDate(declaredDate);
        if (!parsed) {
          throw new Error(
            "La fecha de celebración declarada debe tener el formato dd/mm/aaaa (ej. 14/12/2026)."
          );
        }
        declaredIso = `${parsed.isoDate}T12:00:00Z`;
      }

      const prepared = await preparePadesSigning(
        pdfFile,
        info.certificateDerBase64,
        {
          documentType,
          declaredCelebrationAt: declaredIso,
        }
      );

      setStepLabel("Firmando atributos CMS en el navegador...");
      const signedAttrsBytes = base64ToUint8Array(prepared.signed_attrs_base64);
      const localSig = await signPayloadWithEfirma({
        payloadBytes: signedAttrsBytes,
        cerFile,
        keyFile,
        password,
      });

      setStepLabel("Ensamblando y verificando PDF PAdES...");
      const finalized = await finalizePadesSigning(
        prepared.session_id,
        localSig.signatureBase64
      );

      const downloadUrl = URL.createObjectURL(finalized.blob);
      triggerDownload(downloadUrl, finalized.filename);

      setResult({
        certificate: localSig.certificate,
        satValidation: prepared.certificate,
        signedFilename: finalized.filename,
        signedSha256: finalized.signedSha256,
        verificationUuid: finalized.verificationUuid || prepared.session_id,
        downloadUrl,
        locallyVerified: localSig.locallyVerified,
      });
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "No se pudo completar la firma PAdES."
      );
    } finally {
      setIsSigning(false);
      setStepLabel(null);
    }
  };

  return (
    <form
      onSubmit={handleSign}
      className="space-y-4 rounded-[12px] border border-[#CBD5E1] bg-white p-5 shadow-xs sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-base font-bold text-[#0F172A]">
          Credenciales e.firma (SAT)
        </h2>
        <span className="shrink-0 rounded-full bg-[#E0F2FE] px-2.5 py-1 text-[11px] font-semibold text-[#1E3A8A]">
          Nivel Operativo (Art. 97 CCom)
        </span>
      </div>

      <div className="flex items-center gap-2 rounded-[10px] border border-[#059669]/40 bg-[#ECFDF5] px-3 py-2 text-xs text-[#065F46]">
        <span className="h-2 w-2 shrink-0 rounded-full bg-[#059669]" />
        <span>
          Tu archivo <code className="font-mono font-semibold">.key</code> y
          contraseña se descifran únicamente en RAM y{" "}
          <strong>NUNCA</strong> se envían al servidor.
        </span>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-slate-700">
            Certificado (.cer)
          </span>
          <input
            type="file"
            accept=".cer"
            onChange={(e) => {
              setCerFile(e.target.files?.[0] ?? null);
              setResult(null);
              setErrorMessage(null);
            }}
            className="block w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-slate-200 file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-slate-800"
          />
        </label>

        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-slate-700">
            Llave privada (.key)
          </span>
          <input
            type="file"
            accept=".key"
            onChange={(e) => {
              setKeyFile(e.target.files?.[0] ?? null);
              setResult(null);
              setErrorMessage(null);
            }}
            className="block w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-slate-200 file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-slate-800"
          />
        </label>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-slate-700">
            Tipo de documento
          </span>
          <select
            value={documentType}
            onChange={(e) => setDocumentType(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-500"
          >
            <option value="GENERAL">Contrato / Documento general</option>
            <option value="PAGARE">Pagaré (Art. 170 LGTOC)</option>
            <option value="ACTA">Acta corporativa</option>
          </select>
        </label>

        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-slate-700">
            Fecha de celebración declarada{" "}
            {documentType === "PAGARE" ? "(obligatoria)" : "(opcional)"}
          </span>
          <div className="relative flex items-center">
            <input
              type="text"
              inputMode="numeric"
              maxLength={10}
              placeholder="dd/mm/aaaa"
              value={declaredDate}
              onChange={(e) => setDeclaredDate(formatMxDateInput(e.target.value))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 pr-10 text-sm text-slate-900 outline-none focus:border-slate-500"
            />
            <input
              ref={nativeDateRef}
              type="date"
              tabIndex={-1}
              aria-hidden="true"
              value={parseMxDate(declaredDate)?.isoDate ?? ""}
              onChange={(e) => {
                const v = e.target.value;
                if (!v) {
                  setDeclaredDate("");
                  return;
                }
                const [y, m, d] = v.split("-");
                if (y && m && d) {
                  setDeclaredDate(`${d}/${m}/${y}`);
                }
              }}
              className="pointer-events-none absolute right-2 h-0 w-0 opacity-0"
            />
            <button
              type="button"
              title="Seleccionar fecha en calendario"
              onClick={() => {
                const el = nativeDateRef.current;
                if (!el) return;
                if (typeof el.showPicker === "function") {
                  el.showPicker();
                } else {
                  el.focus();
                  el.click();
                }
              }}
              className="absolute right-2.5 rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-4 w-4"
              >
                <rect width="18" height="18" x="3" y="4" rx="2" ry="2" />
                <line x1="16" x2="16" y1="2" y2="6" />
                <line x1="8" x2="8" y1="2" y2="6" />
                <line x1="3" x2="21" y1="10" y2="10" />
              </svg>
            </button>
          </div>
        </label>
      </div>

      <label className="block space-y-1.5">
        <span className="text-xs font-medium text-slate-700">
          Contraseña de la clave privada
        </span>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="••••••••"
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-500"
        />
      </label>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <span className="text-xs text-[#334155]">
          {stepLabel
            ? stepLabel
            : pdfFile
              ? `Documento: ${pdfFile.name}`
              : "Primero selecciona un archivo PDF"}
        </span>
        <button
          type="submit"
          disabled={!isReady}
          className="rounded-[10px] bg-[#0F172A] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#1E293B] disabled:cursor-not-allowed disabled:bg-slate-300"
        >
          {isSigning ? "Firmando PAdES..." : "Generar Firma PAdES con e.firma"}
        </button>
      </div>

      {errorMessage && (
        <div className="rounded-[10px] border border-[#DC2626]/40 bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
          {errorMessage}
        </div>
      )}

      {result && (
        <div className="space-y-3 rounded-[10px] border border-[#059669]/40 bg-[#ECFDF5] p-4 text-xs text-[#065F46]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[#0F172A]">
              PDF firmado con PAdES listo para descargar
            </span>
            <span className="rounded-full bg-[#059669] px-2.5 py-0.5 text-[11px] font-semibold text-white">
              SAT: {result.satValidation.ocsp_status} (
              {result.satValidation.validation_source})
            </span>
          </div>

          <dl className="grid gap-1.5 pt-1 sm:grid-cols-2">
            <div>
              <dt className="text-emerald-700">Titular</dt>
              <dd className="font-medium">{result.certificate.nombreTitular}</dd>
            </div>
            <div>
              <dt className="text-emerald-700">RFC</dt>
              <dd className="font-mono font-medium">{result.certificate.rfc}</dd>
            </div>
            <div>
              <dt className="text-emerald-700">Archivo generado</dt>
              <dd className="font-medium">{result.signedFilename}</dd>
            </div>
            <div>
              <dt className="text-emerald-700">Verificación local</dt>
              <dd className="font-medium">
                {result.locallyVerified ? "Firma válida" : "Sin verificar"}
              </dd>
            </div>
          </dl>

          {result.signedSha256 && (
            <div>
              <div className="text-emerald-700">SHA-256 del PDF firmado</div>
              <div className="break-all font-mono text-[11px]">
                {result.signedSha256}
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            <a
              href={result.downloadUrl}
              download={result.signedFilename}
              className="inline-flex items-center rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-emerald-800"
            >
              Descargar {result.signedFilename}
            </a>

            {result.verificationUuid && (
              <Link
                href={`/verify/${result.verificationUuid}`}
                className="inline-flex items-center rounded-lg border border-emerald-700 bg-white px-3.5 py-2 text-xs font-medium text-emerald-800 transition hover:bg-emerald-100"
              >
                Ver Página de Evidencias
              </Link>
            )}
          </div>
        </div>
      )}
    </form>
  );
}
