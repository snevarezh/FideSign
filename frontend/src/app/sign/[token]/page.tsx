"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  checkBackendHealth,
  declineWorkflowSign,
  finalizeWorkflowEfirma,
  getSignContext,
  getSignPdfUrl,
  HealthStatus,
  prepareWorkflowEfirma,
  requestSignOtp,
  submitSimpleSignature,
  WorkflowSignContextResponse,
} from "@/lib/api";
import { base64ToUint8Array, signPayloadWithEfirma } from "@/lib/efirma";

export default function PublicSignPage() {
  const params = useParams<{ token: string }>();
  const rawToken = typeof params?.token === "string" ? params.token : "";

  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [ctx, setCtx] = useState<WorkflowSignContextResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // e.firma state
  const [cerFile, setCerFile] = useState<File | null>(null);
  const [keyFile, setKeyFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");

  // Simple signature state
  const [otpSent, setOtpSent] = useState(false);
  const [otpSecondsLeft, setOtpSecondsLeft] = useState<number | null>(null);
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [signerPhoneInput, setSignerPhoneInput] = useState("");
  const [hasDrawn, setHasDrawn] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName1, setLastName1] = useState("");
  const [lastName2, setLastName2] = useState("");
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);

  // KYC (Opción A: INE/Licencia/Pasaporte + Selfie)
  const [kycIdType, setKycIdType] = useState<"INE" | "LICENCIA" | "PASAPORTE">("INE");
  const [kycFrontB64, setKycFrontB64] = useState<string>("");
  const [kycBackB64, setKycBackB64] = useState<string>("");
  const [kycSelfieB64, setKycSelfieB64] = useState<string>("");
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Decline modal
  const [showDecline, setShowDecline] = useState(false);
  const [declineReason, setDeclineReason] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [successInfo, setSuccessInfo] = useState<{
    message: string;
    sha256?: string;
    verification_uuid?: string;
  } | null>(null);

  const loadContext = async () => {
    if (!rawToken) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await getSignContext(rawToken);
      setCtx(data);
      const parts = data.signer_name.trim().split(/\s+/).filter(Boolean);
      if (parts.length >= 3) {
        setLastName2(parts[parts.length - 1]);
        setLastName1(parts[parts.length - 2]);
        setFirstName(parts.slice(0, -2).join(" "));
      } else if (parts.length === 2) {
        setFirstName(parts[0]);
        setLastName1(parts[1]);
        setLastName2("");
      } else {
        setFirstName(data.signer_name.trim());
        setLastName1("");
        setLastName2("");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "No se pudo cargar la solicitud.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (otpSecondsLeft === null || otpSecondsLeft <= 0) return;
    const timer = window.setInterval(() => {
      setOtpSecondsLeft((prev) => (prev !== null && prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [otpSecondsLeft]);

  useEffect(() => {
    checkBackendHealth().then(setHealth).catch(() => null);
    loadContext();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawToken]);

  // Canvas drawing helpers
  const getCanvasPoint = (
    e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>
  ) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const clientX = "touches" in e ? e.touches[0].clientX : e.clientX;
    const clientY = "touches" in e ? e.touches[0].clientY : e.clientY;
    return {
      x: ((clientX - rect.left) / rect.width) * canvas.width,
      y: ((clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const startDraw = (
    e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>
  ) => {
    const canvas = canvasRef.current;
    const ctx2d = canvas?.getContext("2d");
    if (!canvas || !ctx2d) return;
    isDrawingRef.current = true;
    const pt = getCanvasPoint(e);
    ctx2d.beginPath();
    ctx2d.moveTo(pt.x, pt.y);
    ctx2d.lineWidth = 2.5;
    ctx2d.lineCap = "round";
    ctx2d.strokeStyle = "#0F172A";
  };

  const moveDraw = (
    e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>
  ) => {
    if (!isDrawingRef.current) return;
    const ctx2d = canvasRef.current?.getContext("2d");
    if (!ctx2d) return;
    const pt = getCanvasPoint(e);
    ctx2d.lineTo(pt.x, pt.y);
    ctx2d.stroke();
    setHasDrawn(true);
  };

  const endDraw = () => {
    isDrawingRef.current = false;
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    const ctx2d = canvas?.getContext("2d");
    if (!canvas || !ctx2d) return;
    ctx2d.clearRect(0, 0, canvas.width, canvas.height);
    setHasDrawn(false);
  };

  const handleEfirmaSign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cerFile || !keyFile || !password) {
      setErrorMsg("Selecciona tu archivo .cer, .key e ingresa tu contraseña.");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const prep = await prepareWorkflowEfirma(rawToken, cerFile);
      const signed = await signPayloadWithEfirma({
        payloadBytes: base64ToUint8Array(prep.signed_attrs_base64),
        cerFile,
        keyFile,
        password,
      });
      const res = await finalizeWorkflowEfirma(rawToken, prep.session_id, signed.signatureBase64);
      setSuccessInfo({
        message: "Tu firma electrónica avanzada (e.firma PAdES) fue estampada correctamente.",
        sha256: res.sha256,
        verification_uuid: res.verification_uuid,
      });
      await loadContext();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Error al firmar con e.firma.");
    } finally {
      setSubmitting(false);
      setPassword("");
    }
  };

  const handleSendOtp = async () => {
    setErrorMsg(null);
    const needsPhone =
      ctx &&
      (ctx.otp_channel === "WHATSAPP" || ctx.otp_channel === "SMS") &&
      !ctx.signer_phone_masked;
    if (needsPhone && signerPhoneInput.replace(/\D/g, "").length < 10) {
      setErrorMsg(`Ingresa tu número celular con +52 para recibir el código por ${ctx.otp_channel}.`);
      return;
    }
    try {
      const res = await requestSignOtp(rawToken, needsPhone ? signerPhoneInput : undefined);
      setOtpSent(true);
      setOtpSecondsLeft(res.expires_in_seconds ?? 600);
      if (res.dev_otp) setDevOtp(res.dev_otp);
      if (needsPhone) await loadContext();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "No se pudo enviar el código OTP.");
    }
  };

  const compressFileToJpegB64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const maxDim = 1280;
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          const cx = c.getContext("2d");
          if (!cx) {
            reject(new Error("No se pudo procesar la imagen."));
            return;
          }
          cx.drawImage(img, 0, 0, w, h);
          resolve(c.toDataURL("image/jpeg", 0.82));
        };
        img.onerror = () => reject(new Error("Archivo de imagen inválido."));
        img.src = String(reader.result);
      };
      reader.onerror = () => reject(new Error("No se pudo leer el archivo."));
      reader.readAsDataURL(file);
    });

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  const startSelfieCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError("Tu navegador no permite cámara en vivo; usa el botón 'Subir o tomar foto'.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 960 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 80);
    } catch {
      setCameraError("No se otorgó permiso de cámara; puedes usar 'Subir o tomar foto' como alternativa.");
    }
  };

  const captureSelfieFromVideo = () => {
    if (!videoRef.current) return;
    const v = videoRef.current;
    const c = document.createElement("canvas");
    c.width = v.videoWidth || 640;
    c.height = v.videoHeight || 480;
    const cx = c.getContext("2d");
    if (!cx) return;
    cx.drawImage(v, 0, 0, c.width, c.height);
    setKycSelfieB64(c.toDataURL("image/jpeg", 0.84));
    stopCamera();
  };

  const handleSimpleSign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpCode.trim()) {
      setErrorMsg("Ingresa el código OTP enviado a tu correo.");
      return;
    }
    if (!hasDrawn || !canvasRef.current) {
      setErrorMsg("Dibuja tu firma en el recuadro antes de continuar.");
      return;
    }
    if (editingName && (!firstName.trim() || !lastName1.trim())) {
      setErrorMsg("Si corriges tu nombre, ingresa al menos Nombre(s) y Primer apellido.");
      return;
    }
    const isKyc = ctx?.signature_method === "SIMPLE_KYC";
    if (isKyc) {
      if (!kycFrontB64) {
        setErrorMsg("Captura la fotografía frontal de tu identificación oficial.");
        return;
      }
      if (kycIdType !== "PASAPORTE" && !kycBackB64) {
        setErrorMsg("Captura también el reverso de tu INE o Licencia de conducir.");
        return;
      }
      if (!kycSelfieB64) {
        setErrorMsg("Toma tu selfie en vivo para validar tu identidad.");
        return;
      }
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const imgB64 = canvasRef.current.toDataURL("image/png");
      const correctedName = editingName
        ? [firstName.trim(), lastName1.trim(), lastName2.trim()].filter(Boolean).join(" ")
        : undefined;
      const res = await submitSimpleSignature(
        rawToken,
        otpCode.trim(),
        imgB64,
        correctedName,
        isKyc
          ? {
              id_type: kycIdType,
              front_b64: kycFrontB64,
              back_b64: kycIdType !== "PASAPORTE" ? kycBackB64 : undefined,
              selfie_b64: kycSelfieB64,
              liveness_note: "CAPTURA_EN_VIVO",
            }
          : undefined
      );
      stopCamera();
      setSuccessInfo({
        message: isKyc
          ? "Tu Firma Electrónica Simple con validación de identidad (INE/Selfie) fue registrada."
          : "Tu Firma Electrónica Simple fue registrada correctamente.",
        sha256: res.sha256,
      });
      await loadContext();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "No se pudo registrar la firma simple.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecline = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await declineWorkflowSign(rawToken, declineReason);
      setShowDecline(false);
      setSuccessInfo({
        message: res.workflow_cancelled
          ? "Rechazaste el documento. El flujo de firmas ha sido cancelado."
          : "Rechazaste participar en el documento.",
      });
      await loadContext();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "No se pudo procesar el rechazo.");
    } finally {
      setSubmitting(false);
    }
  };

  const canSign =
    ctx &&
    (ctx.workflow_status === "PENDING" || ctx.workflow_status === "IN_PROGRESS") &&
    ctx.signer_status === "PENDING";

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <header className="border-b border-[#CBD5E1] bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link href="/" className="flex items-center gap-2">
            <img src="/logo-fidesign.png" alt="FideSign" className="h-12 w-auto" />
          </Link>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#BAE6FD] bg-[#F0F9FF] px-3 py-1 text-xs font-semibold text-[#0284C7]">
            <span className="h-2 w-2 rounded-full bg-[#059669]" />
            Firma segura sin necesidad de crear cuenta
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {loading ? (
          <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-10 text-center text-sm text-[#64748B]">
            Cargando documento y contexto de firma...
          </div>
        ) : !ctx ? (
          <div className="rounded-[12px] border border-[#FCA5A5] bg-white p-8 text-center">
            <h1 className="font-display text-lg font-bold text-[#DC2626]">
              Enlace no disponible
            </h1>
            <p className="mt-2 text-sm text-[#475569]">{errorMsg || "Token inválido."}</p>
            <Link
              href="/"
              className="mt-5 inline-block rounded-[10px] bg-[#0F172A] px-5 py-2 text-sm font-semibold text-white"
            >
              Ir al inicio
            </Link>
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Columna izquierda: Visor PDF */}
            <div className="lg:col-span-7">
              <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h1 className="font-display text-lg font-bold text-[#0F172A]">{ctx.title}</h1>
                    <p className="text-xs text-[#64748B]">
                      {ctx.document_type} · Avance: {ctx.signed_count}/{ctx.total_signers} firmas
                    </p>
                  </div>
                  <a
                    href={getSignPdfUrl(rawToken)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#E2E8F0]"
                  >
                    Abrir PDF en nueva pestaña
                  </a>
                </div>
                <div className="md:hidden rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF] p-4 text-xs text-[#0369A1] space-y-2.5">
                  <p className="font-semibold text-[#0F172A]">
                    Revisa el documento antes de firmar
                  </p>
                  <p>
                    En dispositivos móviles, el PDF se abre en una pestaña aparte para evitar que el visor del teléfono oculte los pasos de firma de FideSign.
                  </p>
                  <a
                    href={getSignPdfUrl(rawToken)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-block rounded-[8px] bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white"
                  >
                    Abrir PDF para revisar ↗
                  </a>
                </div>
                <iframe
                  src={`${getSignPdfUrl(rawToken)}#toolbar=0`}
                  title="Vista previa del documento PDF"
                  className="hidden md:block h-[620px] w-full rounded-[8px] border border-[#CBD5E1] bg-[#F1F5F9]"
                />
              </div>
            </div>

            {/* Columna derecha: Acción del firmante */}
            <div className="space-y-4 lg:col-span-5">
              <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-6">
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-full bg-[#E0F2FE] px-2.5 py-0.5 text-[11px] font-semibold text-[#0284C7]">
                    Paso {ctx.step_order} ({ctx.routing_mode})
                  </span>
                  <span className="rounded-full bg-[#F1F5F9] px-2.5 py-0.5 text-[11px] font-semibold text-[#334155]">
                    {ctx.signature_method === "EFIRMA_SAT"
                      ? "e.firma (SAT)"
                      : ctx.signature_method === "SIMPLE_KYC"
                      ? "Firma Simple + Identificación y Selfie"
                      : "Firma Simple"}
                  </span>
                </div>

                <h2 className="mt-3 font-display text-base font-bold text-[#0F172A]">
                  Hola, {ctx.signer_name}
                </h2>
                {ctx.signer_capacity && (
                  <p className="mt-1 text-xs font-medium text-[#0284C7]">
                    Calidad con la que firmas: <strong>{ctx.signer_capacity}</strong>
                  </p>
                )}
                <p className="text-xs text-[#64748B]">{ctx.signer_email}</p>
                {ctx.expires_at && (
                  <p className="mt-1 text-xs text-[#D97706]">
                    Vigencia límite: {new Date(ctx.expires_at).toLocaleDateString("es-MX")}
                  </p>
                )}

                {ctx.message && (
                  <div className="mt-3 rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF] p-3 text-xs text-[#0F172A]">
                    <p className="font-semibold text-[#0284C7]">Mensaje del remitente:</p>
                    <p className="mt-1 whitespace-pre-line text-[#334155]">{ctx.message}</p>
                  </div>
                )}

                {errorMsg && (
                  <div className="mt-4 rounded-[10px] border border-[#FCA5A5] bg-[#FEF2F2] p-3 text-xs text-[#DC2626]">
                    {errorMsg}
                  </div>
                )}

                {successInfo && (
                  <div className="mt-4 rounded-[10px] border border-[#6EE7B7] bg-[#ECFDF5] p-4 text-xs text-[#059669]">
                    <p className="font-semibold">{successInfo.message}</p>
                    {successInfo.verification_uuid && (
                      <p className="mt-1 font-mono text-[11px]">
                        UUID: {successInfo.verification_uuid}
                      </p>
                    )}
                    {successInfo.sha256 && (
                      <p className="mt-1 font-mono text-[10px] break-all">
                        SHA-256: {successInfo.sha256}
                      </p>
                    )}
                    <div className="mt-3 border-t border-[#A7F3D0] pt-2.5 text-[11px] text-[#0F172A]">
                      ¿Quieres guardar tus documentos y ver tus firmas pendientes en un solo lugar?{" "}
                      <Link
                        href={`/register?email=${encodeURIComponent(ctx.signer_email)}&name=${encodeURIComponent(ctx.signer_name)}`}
                        className="font-semibold text-[#0284C7] underline hover:text-[#0369A1]"
                      >
                        Crea tu cuenta gratis en FideSign →
                      </Link>
                    </div>
                  </div>
                )}

                {!canSign ? (
                  <div className="mt-5 rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-4 text-xs text-[#475569]">
                    {ctx.workflow_status === "CANCELLED" || ctx.signer_status === "CANCELLED"
                      ? "Esta solicitud de firma fue cancelada por el remitente."
                      : ctx.signer_status === "SIGNED"
                      ? "Ya firmaste este documento. Puedes descargar el PDF actualizado desde la vista previa."
                      : ctx.signer_status === "WAITING"
                      ? `Tu firma tiene dependencia de firmantes anteriores (estás asignado al Paso ${ctx.step_order}). En breve te estaremos informando por correo cuando el documento esté listo para plasmar tu firma.`
                      : ctx.signer_status === "SKIPPED"
                      ? "Otro integrante de tu grupo completó esta firma."
                      : `Estado del flujo: ${ctx.workflow_status} (${ctx.signer_status}).`}
                  </div>
                ) : ctx.signature_method === "EFIRMA_SAT" ? (
                  <form onSubmit={handleEfirmaSign} className="mt-5 space-y-4">
                    <div className="rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF] p-3 text-xs text-[#0369A1]">
                      <strong>Zero-Knowledge:</strong> Tu archivo <code className="font-mono">.key</code> y contraseña se procesan únicamente en la memoria de tu navegador y nunca se envían al servidor.
                    </div>
                    {ctx.expected_rfc && (
                      <div className="text-xs text-[#475569]">
                        RFC requerido: <span className="font-mono font-bold">{ctx.expected_rfc}</span>
                      </div>
                    )}
                    <div>
                      <label className="block text-xs font-semibold text-[#334155]">
                        Certificado (.cer) *
                      </label>
                      <input
                        type="file"
                        accept=".cer"
                        onChange={(e) => setCerFile(e.target.files?.[0] || null)}
                        className="mt-1 w-full rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#334155]">
                        Llave privada (.key) *
                      </label>
                      <input
                        type="file"
                        accept=".key"
                        onChange={(e) => setKeyFile(e.target.files?.[0] || null)}
                        className="mt-1 w-full rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#334155]">
                        Contraseña de la e.firma *
                      </label>
                      <input
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="mt-1 w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-xs outline-none focus:border-[#0284C7]"
                        placeholder="••••••••"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full rounded-[10px] bg-[#0F172A] py-2.5 text-sm font-semibold text-white hover:bg-[#1E293B] disabled:opacity-50"
                    >
                      {submitting ? "Firmando documento..." : "Firmar con e.firma (SAT)"}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleSimpleSign} className="mt-5 space-y-4">
                    <div className="rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF] p-3 text-xs text-[#0369A1]">
                      <strong>No necesitas crear cuenta.</strong> Completa estos 3 pasos rápidos para firmar:
                    </div>

                    <div className="rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[#334155]">
                          Tu nombre aparecerá como:{" "}
                          <strong className="text-[#0F172A]">
                            {editingName
                              ? [firstName.trim(), lastName1.trim(), lastName2.trim()]
                                  .filter(Boolean)
                                  .join(" ") || ctx.signer_name
                              : ctx.signer_name}
                          </strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => setEditingName((v) => !v)}
                          className="font-semibold text-[#0284C7] hover:underline"
                        >
                          {editingName ? "Cancelar ajuste" : "Corregir mi nombre"}
                        </button>
                      </div>
                      {editingName && (
                        <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
                          <input
                            type="text"
                            placeholder="Nombre(s) *"
                            value={firstName}
                            onChange={(e) => setFirstName(e.target.value)}
                            className="rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                          />
                          <input
                            type="text"
                            placeholder="Primer apellido *"
                            value={lastName1}
                            onChange={(e) => setLastName1(e.target.value)}
                            className="rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                          />
                          <input
                            type="text"
                            placeholder="2° apellido (opcional)"
                            value={lastName2}
                            onChange={(e) => setLastName2(e.target.value)}
                            className="rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      )}
                    </div>

                    <div className="space-y-2 rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-3">
                      <div className="text-xs font-bold text-[#0F172A]">
                        1. Verifica tu identidad (código de 6 dígitos)
                      </div>
                      {(ctx.otp_channel === "WHATSAPP" || ctx.otp_channel === "SMS") &&
                        !ctx.signer_phone_masked && (
                          <div>
                            <label className="block text-[11px] font-semibold text-[#334155]">
                              Ingresa tu número de {ctx.otp_channel === "WHATSAPP" ? "WhatsApp" : "celular"} con +52 *
                            </label>
                            <input
                              type="tel"
                              value={signerPhoneInput}
                              onChange={(e) => setSignerPhoneInput(e.target.value)}
                              placeholder="Ej. +525512345678"
                              className="mt-1 w-full rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#0284C7]"
                            />
                          </div>
                        )}
                      <button
                        type="button"
                        onClick={handleSendOtp}
                        className="w-full rounded-[10px] border border-[#0284C7] bg-[#E0F2FE] px-3 py-2 text-xs font-semibold text-[#0284C7] hover:bg-[#BAE6FD]"
                      >
                        {otpSent
                          ? "Reenviar código de verificación"
                          : ctx.otp_channel === "WHATSAPP"
                          ? `Enviar código por WhatsApp (${ctx.signer_phone_masked || "celular"})`
                          : ctx.otp_channel === "SMS"
                          ? `Enviar código por SMS (${ctx.signer_phone_masked || "celular"})`
                          : `Enviar código a mi correo (${ctx.signer_email})`}
                      </button>
                      {otpSecondsLeft !== null ? (
                        <div className="flex items-center justify-between text-[11px]">
                          <span
                            className={`font-semibold ${
                              otpSecondsLeft === 0
                                ? "text-[#DC2626]"
                                : otpSecondsLeft <= 120
                                ? "text-[#D97706]"
                                : "text-[#059669]"
                            }`}
                          >
                            {otpSecondsLeft === 0
                              ? "Código expirado — solicita uno nuevo"
                              : "Código enviado y vigente"}
                          </span>
                          <span className="font-mono font-bold text-[#0F172A]">
                            {String(Math.floor(otpSecondsLeft / 60)).padStart(2, "0")}:
                            {String(otpSecondsLeft % 60).padStart(2, "0")}
                          </span>
                        </div>
                      ) : (
                        <p className="text-[11px] text-[#64748B]">
                          El código tiene una vigencia de 10 minutos a partir de su envío.
                        </p>
                      )}
                      {devOtp && (
                        <span className="block font-mono text-xs text-[#059669]">OTP Dev: {devOtp}</span>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-[#0F172A]">
                        2. Ingresa el código de 6 dígitos *
                      </label>
                      <input
                        type="text"
                        maxLength={6}
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value)}
                        placeholder="Ej. 482910"
                        className="mt-1 w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 font-mono text-sm outline-none focus:border-[#0284C7]"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between">
                        <label className="block text-xs font-bold text-[#0F172A]">
                          3. Dibuja tu firma en el recuadro *
                        </label>
                        <button
                          type="button"
                          onClick={clearCanvas}
                          className="text-xs font-semibold text-[#64748B] hover:text-[#0F172A]"
                        >
                          Limpiar trazo
                        </button>
                      </div>
                      <canvas
                        ref={canvasRef}
                        width={420}
                        height={150}
                        onMouseDown={startDraw}
                        onMouseMove={moveDraw}
                        onMouseUp={endDraw}
                        onMouseLeave={endDraw}
                        onTouchStart={startDraw}
                        onTouchMove={moveDraw}
                        onTouchEnd={endDraw}
                        className="mt-1.5 w-full touch-none rounded-[10px] border border-[#CBD5E1] bg-white cursor-crosshair"
                      />
                    </div>

                    {ctx.signature_method === "SIMPLE_KYC" && (
                      <div className="space-y-3 rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-3.5 text-xs">
                        <div>
                          <p className="font-semibold text-[#0F172A]">
                            Paso adicional: Identificación oficial y Selfie en vivo
                          </p>
                          <p className="mt-0.5 text-[11px] text-[#64748B]">
                            Tus imágenes se resguardan cifradas conforme al Aviso de Privacidad (LFPDPPP) y se purgan al vencer el plazo configurado; solo permanece su huella SHA-256.
                          </p>
                        </div>

                        <label className="block space-y-1">
                          <span className="font-semibold text-[#334155]">Documento oficial</span>
                          <select
                            value={kycIdType}
                            onChange={(e) =>
                              setKycIdType(e.target.value as "INE" | "LICENCIA" | "PASAPORTE")
                            }
                            className="w-full rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                          >
                            <option value="INE">Credencial para votar (INE / IFE)</option>
                            <option value="LICENCIA">Licencia de conducir vigente</option>
                            <option value="PASAPORTE">Pasaporte vigente</option>
                          </select>
                        </label>

                        <div className="grid gap-2 sm:grid-cols-2">
                          <label className="block space-y-1 rounded-[8px] border border-[#E2E8F0] bg-white p-2.5">
                            <span className="font-medium text-[#0F172A]">
                              Frente del documento *
                            </span>
                            <input
                              type="file"
                              accept="image/*"
                              capture="environment"
                              onChange={async (e) => {
                                const f = e.target.files?.[0];
                                if (!f) return;
                                try {
                                  setKycFrontB64(await compressFileToJpegB64(f));
                                } catch (err) {
                                  setErrorMsg(err instanceof Error ? err.message : "Error al cargar frente.");
                                }
                              }}
                              className="block w-full text-[11px] text-[#475569]"
                            />
                            {kycFrontB64 && (
                              <img
                                src={kycFrontB64}
                                alt="Frente identificación"
                                className="mt-1.5 h-20 w-full rounded object-cover border border-[#CBD5E1]"
                              />
                            )}
                          </label>

                          {kycIdType !== "PASAPORTE" && (
                            <label className="block space-y-1 rounded-[8px] border border-[#E2E8F0] bg-white p-2.5">
                              <span className="font-medium text-[#0F172A]">
                                Reverso del documento *
                              </span>
                              <input
                                type="file"
                                accept="image/*"
                                capture="environment"
                                onChange={async (e) => {
                                  const f = e.target.files?.[0];
                                  if (!f) return;
                                  try {
                                    setKycBackB64(await compressFileToJpegB64(f));
                                  } catch (err) {
                                    setErrorMsg(err instanceof Error ? err.message : "Error al cargar reverso.");
                                  }
                                }}
                                className="block w-full text-[11px] text-[#475569]"
                              />
                              {kycBackB64 && (
                                <img
                                  src={kycBackB64}
                                  alt="Reverso identificación"
                                  className="mt-1.5 h-20 w-full rounded object-cover border border-[#CBD5E1]"
                                />
                              )}
                            </label>
                          )}
                        </div>

                        <div className="space-y-2 rounded-[8px] border border-[#E2E8F0] bg-white p-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium text-[#0F172A]">
                              Selfie en vivo *
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {!cameraActive ? (
                                <button
                                  type="button"
                                  onClick={startSelfieCamera}
                                  className="rounded-md bg-[#0284C7] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0369A1]"
                                >
                                  Abrir cámara
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={captureSelfieFromVideo}
                                    className="rounded-md bg-[#059669] px-2.5 py-1 text-[11px] font-semibold text-white"
                                  >
                                    Capturar Selfie
                                  </button>
                                  <button
                                    type="button"
                                    onClick={stopCamera}
                                    className="rounded-md border border-[#CBD5E1] px-2 py-1 text-[11px] text-[#334155]"
                                  >
                                    Cancelar
                                  </button>
                                </>
                              )}
                            </div>
                          </div>

                          {cameraError && (
                            <p className="text-[11px] text-amber-700">{cameraError}</p>
                          )}

                          {cameraActive && (
                            <video
                              ref={videoRef}
                              playsInline
                              muted
                              className="w-full max-h-56 rounded-[8px] bg-black object-cover"
                            />
                          )}

                          {!cameraActive && (
                            <label className="block text-[11px] text-[#64748B]">
                              O subir / tomar foto directamente:
                              <input
                                type="file"
                                accept="image/*"
                                capture="user"
                                onChange={async (e) => {
                                  const f = e.target.files?.[0];
                                  if (!f) return;
                                  try {
                                    setKycSelfieB64(await compressFileToJpegB64(f));
                                  } catch (err) {
                                    setErrorMsg(err instanceof Error ? err.message : "Error al cargar selfie.");
                                  }
                                }}
                                className="mt-1 block w-full text-[11px] text-[#475569]"
                              />
                            </label>
                          )}

                          {kycSelfieB64 && (
                            <img
                              src={kycSelfieB64}
                              alt="Selfie capturada"
                              className="h-24 w-24 rounded-full object-cover border-2 border-[#059669]"
                            />
                          )}
                        </div>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full rounded-[10px] bg-[#0F172A] py-2.5 text-sm font-semibold text-white hover:bg-[#1E293B] disabled:opacity-50"
                    >
                      {submitting ? "Registrando firma..." : "Confirmar y estampar firma"}
                    </button>
                  </form>
                )}

                {canSign && (
                  <div className="mt-4 border-t border-[#E2E8F0] pt-4">
                    {!showDecline ? (
                      <button
                        type="button"
                        onClick={() => setShowDecline(true)}
                        className="w-full rounded-[10px] border border-[#FCA5A5] py-2 text-xs font-semibold text-[#DC2626] hover:bg-[#FEF2F2]"
                      >
                        Rechazar solicitud
                      </button>
                    ) : (
                      <div className="space-y-2">
                        <textarea
                          rows={2}
                          value={declineReason}
                          onChange={(e) => setDeclineReason(e.target.value)}
                          placeholder="Motivo del rechazo (opcional)"
                          className="w-full rounded-[10px] border border-[#CBD5E1] p-2 text-xs"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={handleDecline}
                            disabled={submitting}
                            className="flex-1 rounded-[10px] bg-[#DC2626] py-2 text-xs font-semibold text-white"
                          >
                            Confirmar rechazo
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowDecline(false)}
                            className="rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-xs"
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
