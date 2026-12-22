"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { EfirmaSignPanel } from "@/components/EfirmaSignPanel";
import { PdfUploadZone } from "@/components/PdfUploadZone";
import { PdfVisualPlacer } from "@/components/PdfVisualPlacer";
import { SiteHeader } from "@/components/SiteHeader";
import { VaultFolderPicker } from "@/components/VaultFolderPicker";
import {
  cancelWorkflow,
  checkBackendHealth,
  createWorkflow,
  getCurrentSession,
  getWorkflowPdfUrl,
  getWorkflowSignerLink,
  HealthStatus,
  listVaultFolders,
  listWorkflows,
  resendWorkflowSignerInvitation,
  signDocumentSimple,
  UserSession,
  VaultFolderItem,
  WorkflowCreateResponse,
  WorkflowItem,
  WorkflowSignerCreate,
} from "@/lib/api";
import {
  DOC_RISK_CATEGORIES,
  DocRiskCategory,
  getRiskRecommendation,
  isGenericEmail,
  RISK_LEVELS,
  RiskLevel,
} from "@/lib/riskMatrix";

const EXPIRATION_PRESETS: { label: string; days: number | null }[] = [
  { label: "3 días", days: 3 },
  { label: "7 días", days: 7 },
  { label: "15 días", days: 15 },
  { label: "30 días", days: 30 },
  { label: "Sin vencimiento", days: null },
];

const STATUS_BADGES: Record<string, { label: string; cls: string }> = {
  PENDING: { label: "Pendiente", cls: "bg-[#E0F2FE] text-[#0284C7] border-[#38BDF8]" },
  IN_PROGRESS: { label: "En progreso", cls: "bg-[#E0F2FE] text-[#0284C7] border-[#38BDF8]" },
  COMPLETED: { label: "Completado", cls: "bg-[#ECFDF5] text-[#059669] border-[#6EE7B7]" },
  DECLINED: { label: "Rechazado", cls: "bg-[#FEF2F2] text-[#DC2626] border-[#FCA5A5]" },
  CANCELLED: { label: "Cancelado", cls: "bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]" },
  EXPIRED: { label: "Expirado", cls: "bg-[#FFFBEB] text-[#D97706] border-[#FCD34D]" },
};

const SIGNER_STATUS_BADGES: Record<string, { label: string; cls: string }> = {
  PENDING: { label: "Turno activo", cls: "bg-[#E0F2FE] text-[#0284C7]" },
  WAITING: { label: "En espera", cls: "bg-[#F1F5F9] text-[#475569]" },
  SIGNED: { label: "Firmado", cls: "bg-[#ECFDF5] text-[#059669]" },
  DECLINED: { label: "Rechazado", cls: "bg-[#FEF2F2] text-[#DC2626]" },
  CANCELLED: { label: "Cancelado", cls: "bg-[#F1F5F9] text-[#475569]" },
  SKIPPED: { label: "Omitido", cls: "bg-[#F8FAFC] text-[#64748B]" },
};

interface StepSignerDraft {
  first_name: string;
  last_name_1: string;
  last_name_2: string;
  signer_email: string;
  signer_phone?: string | null;
  otp_channel?: "EMAIL" | "WHATSAPP" | "SMS";
  expected_rfc?: string | null;
  signer_capacity?: string;
  signature_method: "EFIRMA_SAT" | "SIMPLE_SIGNATURE" | "SIMPLE_KYC";
  send_copy_on_complete: boolean;
  invite_to_register?: boolean;
  box_json?: {
    page: number;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null;
}

const CAPACITY_PRESETS = [
  "Representante Legal",
  "Parte Contratante",
  "Arrendador",
  "Arrendatario",
  "Comprador",
  "Vendedor",
  "Aval / Obligado Solidario",
  "Testigo",
  "Vo. Bo. / Autorización",
];

function splitNameParts(fullName: string): { first_name: string; last_name_1: string; last_name_2: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 3) {
    return {
      first_name: parts.slice(0, -2).join(" "),
      last_name_1: parts[parts.length - 2],
      last_name_2: parts[parts.length - 1],
    };
  }
  if (parts.length === 2) {
    return { first_name: parts[0], last_name_1: parts[1], last_name_2: "" };
  }
  return { first_name: fullName.trim(), last_name_1: "", last_name_2: "" };
}

interface StepDraft {
  group_rule: "ALL" | "ANY_ONE";
  signers: StepSignerDraft[];
}

export default function SignDocumentsPage() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [user, setUser] = useState<UserSession | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);

  const [mainTab, setMainTab] = useState<"new" | "list">("new");

  // Paso 2: ¿Quiénes firman? + Respaldo
  const [whoSigns, setWhoSigns] = useState<"SELF" | "OTHERS" | null>(null);
  const [docCategory, setDocCategory] = useState<DocRiskCategory>("CONTRATO");
  const [riskLevel, setRiskLevel] = useState<RiskLevel>("MEDIO");
  const [selectedMethod, setSelectedMethod] = useState<"EFIRMA_SAT" | "SIMPLE_SIGNATURE">("EFIRMA_SAT");
  const rec = getRiskRecommendation(docCategory, riskLevel);

  // Firma simple (Solo yo)
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const [hasDrawn, setHasDrawn] = useState(false);
  const [simpleName, setSimpleName] = useState("");
  const [simpleLoading, setSimpleLoading] = useState(false);
  const [simpleError, setSimpleError] = useState<string | null>(null);
  const [simpleResult, setSimpleResult] = useState<{ filename: string; sha256: string } | null>(null);

  // Otras personas (Multifirma guiada)
  const [docTitle, setDocTitle] = useState("");
  const [senderMessage, setSenderMessage] = useState("");
  const [expiresInDays, setExpiresInDays] = useState<number | null>(15);
  const [vaultFolders, setVaultFolders] = useState<VaultFolderItem[]>([]);
  const [targetFolderId, setTargetFolderId] = useState("");
  const [steps, setSteps] = useState<StepDraft[]>([
    {
      group_rule: "ALL",
      signers: [
        {
          first_name: "",
          last_name_1: "",
          last_name_2: "",
          signer_email: "",
          otp_channel: "WHATSAPP",
          expected_rfc: "",
          signature_method: "EFIRMA_SAT",
          send_copy_on_complete: true,
        },
      ],
    },
  ]);
  const [wfSubmitting, setWfSubmitting] = useState(false);
  const [wfError, setWfError] = useState<string | null>(null);
  const [wfCreated, setWfCreated] = useState<WorkflowCreateResponse | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [placementMode, setPlacementMode] = useState<"AUTO_GRID" | "MANUAL_COORDS">("AUTO_GRID");

  // Lista en curso
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [loadingWorkflows, setLoadingWorkflows] = useState(false);

  const loadWorkflowsAndVault = async () => {
    setLoadingWorkflows(true);
    try {
      const [wfs, folders] = await Promise.all([
        listWorkflows().catch(() => []),
        listVaultFolders().catch(() => []),
      ]);
      setWorkflows(wfs);
      setVaultFolders(folders);
    } finally {
      setLoadingWorkflows(false);
    }
  };

  useEffect(() => {
    checkBackendHealth()
      .then((data) => {
        setHealth(data);
        setHealthError(null);
      })
      .catch((err: unknown) => {
        setHealthError(err instanceof Error ? err.message : "Backend no disponible");
      });
    getCurrentSession()
      .then((u) => {
        setUser(u);
        if (u?.full_name) setSimpleName(u.full_name);
        if (u) void loadWorkflowsAndVault();
      })
      .catch(() => setUser(null))
      .finally(() => setLoadingAuth(false));
  }, []);

  const handleSelectPdf = (file: File | null) => {
    setPdfFile(file);
    setSimpleResult(null);
    setSimpleError(null);
    setWfCreated(null);
    setWfError(null);
    if (file && !docTitle.trim()) {
      setDocTitle(file.name.replace(/\.pdf$/i, ""));
    }
  };

  const defaultOtpForRisk = (lvl: RiskLevel): "EMAIL" | "WHATSAPP" =>
    lvl === "BAJO" ? "EMAIL" : "WHATSAPP";

  const handleCategoryOrRiskChange = (cat: DocRiskCategory, lvl: RiskLevel) => {
    setDocCategory(cat);
    setRiskLevel(lvl);
    const nextRec = getRiskRecommendation(cat, lvl);
    const nextOtp = defaultOtpForRisk(lvl);
    setSelectedMethod(nextRec.recommendedMethod);
    setSteps((prev) =>
      prev.map((st) => ({
        ...st,
        signers: st.signers.map((s) => ({
          ...s,
          signature_method: nextRec.recommendedMethod,
          otp_channel: nextOtp,
        })),
      }))
    );
  };

  // Canvas helpers
  const getPt = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current;
    if (!c) return { x: 0, y: 0 };
    const r = c.getBoundingClientRect();
    const cx = "touches" in e ? e.touches[0].clientX : e.clientX;
    const cy = "touches" in e ? e.touches[0].clientY : e.clientY;
    return { x: ((cx - r.left) / r.width) * c.width, y: ((cy - r.top) / r.height) * c.height };
  };

  const startDraw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    const ctx2d = canvasRef.current?.getContext("2d");
    if (!ctx2d) return;
    isDrawingRef.current = true;
    const pt = getPt(e);
    ctx2d.beginPath();
    ctx2d.moveTo(pt.x, pt.y);
    ctx2d.lineWidth = 2.5;
    ctx2d.lineCap = "round";
    ctx2d.strokeStyle = "#0F172A";
  };

  const moveDraw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const ctx2d = canvasRef.current?.getContext("2d");
    if (!ctx2d) return;
    const pt = getPt(e);
    ctx2d.lineTo(pt.x, pt.y);
    ctx2d.stroke();
    setHasDrawn(true);
  };

  const endDraw = () => {
    isDrawingRef.current = false;
  };

  const clearCanvas = () => {
    const c = canvasRef.current;
    const ctx2d = c?.getContext("2d");
    if (!c || !ctx2d) return;
    ctx2d.clearRect(0, 0, c.width, c.height);
    setHasDrawn(false);
  };

  const handleSimpleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSimpleError(null);
    setSimpleResult(null);
    if (!pdfFile) {
      setSimpleError("Selecciona primero un documento PDF.");
      return;
    }
    if (!hasDrawn || !canvasRef.current) {
      setSimpleError("Dibuja tu firma en el recuadro antes de estampar.");
      return;
    }
    setSimpleLoading(true);
    try {
      const imgB64 = canvasRef.current.toDataURL("image/png");
      const res = await signDocumentSimple(pdfFile, imgB64, simpleName);
      const url = URL.createObjectURL(res.blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename;
      a.click();
      URL.revokeObjectURL(url);
      setSimpleResult({ filename: res.filename, sha256: res.signedSha256 });
    } catch (err) {
      setSimpleError(err instanceof Error ? err.message : "No se pudo estampar la firma simple.");
    } finally {
      setSimpleLoading(false);
    }
  };

  // Multi-signer step helpers
  const updateSigner = (stepIdx: number, signerIdx: number, patch: Partial<StepSignerDraft>) => {
    setSteps((prev) =>
      prev.map((st, i) =>
        i === stepIdx
          ? {
              ...st,
              signers: st.signers.map((s, j) => (j === signerIdx ? { ...s, ...patch } : s)),
            }
          : st
      )
    );
  };

  const addMeToStep = (stepIdx: number) => {
    if (!user) return;
    const myParts = splitNameParts(user.full_name || user.email.split("@")[0] || "");
    const myEmail = user.email.trim();
    setSteps((prev) =>
      prev.map((st, i) => {
        if (i !== stepIdx) return st;
        const emptyIdx = st.signers.findIndex(
          (s) => !s.first_name.trim() && !s.last_name_1.trim() && !s.signer_email.trim()
        );
        if (emptyIdx >= 0) {
          return {
            ...st,
            signers: st.signers.map((s, j) =>
              j === emptyIdx ? { ...s, ...myParts, signer_email: myEmail } : s
            ),
          };
        }
        return {
          ...st,
          signers: [
            ...st.signers,
            {
              ...myParts,
              signer_email: myEmail,
              otp_channel: defaultOtpForRisk(riskLevel),
              expected_rfc: "",
              signature_method: rec.recommendedMethod,
              send_copy_on_complete: true,
            },
          ],
        };
      })
    );
  };

  const addSignerToStep = (stepIdx: number) => {
    setSteps((prev) =>
      prev.map((st, i) =>
        i === stepIdx
          ? {
              ...st,
              signers: [
                ...st.signers,
                {
                  first_name: "",
                  last_name_1: "",
                  last_name_2: "",
                  signer_email: "",
                  otp_channel: defaultOtpForRisk(riskLevel),
                  expected_rfc: "",
                  signature_method: rec.recommendedMethod,
                  send_copy_on_complete: true,
                },
              ],
            }
          : st
      )
    );
  };

  const removeSignerFromStep = (stepIdx: number, signerIdx: number) => {
    setSteps((prev) => {
      const next = prev
        .map((st, i) =>
          i === stepIdx
            ? { ...st, signers: st.signers.filter((_, j) => j !== signerIdx) }
            : st
        )
        .filter((st) => st.signers.length > 0);
      return next.length > 0 ? next : prev;
    });
  };

  const addNextStep = () => {
    setSteps((prev) => [
      ...prev,
      {
        group_rule: "ALL",
        signers: [
          {
            first_name: "",
            last_name_1: "",
            last_name_2: "",
            signer_email: "",
            otp_channel: defaultOtpForRisk(riskLevel),
            expected_rfc: "",
            signature_method: rec.recommendedMethod,
            send_copy_on_complete: true,
          },
        ],
      },
    ]);
  };

  const moveStep = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= steps.length) return;
    setSteps((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  };

  const handleCreateWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    setWfError(null);
    setWfCreated(null);
    if (!pdfFile) {
      setWfError("Primero selecciona un archivo PDF.");
      return;
    }

    const flatSigners: WorkflowSignerCreate[] = steps.flatMap((st, sIdx) =>
      st.signers.map((s) => ({
        step_order: sIdx + 1,
        group_rule: st.signers.length > 1 ? st.group_rule : "ALL",
        signer_name: [s.first_name.trim(), s.last_name_1.trim(), s.last_name_2.trim()]
          .filter(Boolean)
          .join(" "),
        signer_email: s.signer_email.trim(),
        signer_phone: s.signer_phone?.trim() || null,
        otp_channel: s.otp_channel || "EMAIL",
        expected_rfc: s.expected_rfc?.trim() || null,
        signer_capacity: s.signer_capacity?.trim() || null,
        signature_method: s.signature_method,
        send_copy_on_complete: s.send_copy_on_complete,
        invite_to_register: Boolean(s.invite_to_register),
        box_json: placementMode === "MANUAL_COORDS" ? s.box_json || null : null,
      }))
    );

    const incompleteName = steps.some((st) =>
      st.signers.some((s) => !s.first_name.trim() || !s.last_name_1.trim())
    );
    if (incompleteName || flatSigners.some((s) => !s.signer_email)) {
      setWfError("Completa Nombre(s), Primer apellido y Correo de cada firmante.");
      return;
    }
    if (riskLevel === "ALTO") {
      const missingPhone = flatSigners.find(
        (s) =>
          (s.signature_method === "SIMPLE_SIGNATURE" || s.signature_method === "SIMPLE_KYC") &&
          (s.otp_channel === "WHATSAPP" || s.otp_channel === "SMS") &&
          !s.signer_phone
      );
      if (missingPhone) {
        setWfError(
          `En respaldo Máximo debes capturar el teléfono con +52 para ${missingPhone.signer_name} (${missingPhone.otp_channel}).`
        );
        return;
      }
    }

    const mappedCat = DOC_RISK_CATEGORIES.find((c) => c.value === docCategory);
    setWfSubmitting(true);
    try {
      const res = await createWorkflow(pdfFile, {
        title: docTitle.trim() || pdfFile.name.replace(/\.pdf$/i, ""),
        document_type: mappedCat?.workflowType || "GENERAL",
        risk_level: riskLevel,
        routing_mode: steps.length > 1 ? "SEQUENTIAL" : flatSigners.length > 1 ? "PARALLEL" : "SEQUENTIAL",
        placement_mode: placementMode,
        expires_in_days: expiresInDays,
        target_vault_folder_id: targetFolderId || null,
        message: senderMessage.trim() || null,
        signers: flatSigners,
      });
      setWfCreated(res);
      await loadWorkflowsAndVault();
    } catch (err) {
      setWfError(err instanceof Error ? err.message : "No se pudo enviar la solicitud de firma.");
    } finally {
      setWfSubmitting(false);
    }
  };

  const handleCancelWorkflow = async (wf: WorkflowItem) => {
    if (!window.confirm(`¿Cancelar la solicitud "${wf.title}"? Los firmantes pendientes ya no podrán firmar.`)) {
      return;
    }
    try {
      await cancelWorkflow(wf.id);
      await loadWorkflowsAndVault();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "No se pudo cancelar la solicitud.");
    }
  };

  const resetWizard = () => {
    setPdfFile(null);
    setWhoSigns(null);
    setDocTitle("");
    setSenderMessage("");
    setTargetFolderId("");
    setExpiresInDays(15);
    setSteps([
      {
        group_rule: "ALL",
        signers: [
          {
            first_name: "",
            last_name_1: "",
            last_name_2: "",
            signer_email: "",
            otp_channel: defaultOtpForRisk(riskLevel),
            expected_rfc: "",
            signature_method: "EFIRMA_SAT",
            send_copy_on_complete: true,
          },
        ],
      },
    ]);
    setWfCreated(null);
    setWfError(null);
    setSimpleResult(null);
    setSimpleError(null);
  };

  const abortWizard = () => {
    if (whoSigns && !wfCreated && !simpleResult) {
      if (!window.confirm("¿Deseas cerrar y descartar esta solicitud en borrador?")) {
        return;
      }
    }
    resetWizard();
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#F8FAFC] text-[#0F172A]">
      <SiteHeader active="sign" health={health} healthError={healthError} />

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6 lg:py-10">
        {loadingAuth ? (
          <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-10 text-center text-sm text-[#64748B]">
            Verificando sesión...
          </div>
        ) : !user ? (
          <div className="mx-auto max-w-2xl rounded-[12px] border border-[#CBD5E1] bg-white p-8 text-center shadow-xs">
            <div className="mx-auto inline-flex items-center gap-2 rounded-full bg-[#E0F2FE] px-3 py-1 text-[11px] font-semibold text-[#0284C7]">
              CUENTA GRATUITA · 5 FIRMAS AL MES INCLUIDAS
            </div>
            <h1 className="mt-4 font-display text-2xl font-bold text-[#0F172A]">
              Inicia sesión para firmar documentos
            </h1>
            <p className="mt-2 text-sm text-[#475569]">
              Crea tu cuenta gratis en segundos con Google o correo electrónico para firmar documentos con e.firma o enviarlos a otras personas.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Link
                href="/register"
                className="rounded-[10px] bg-[#0F172A] px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-[#1E293B]"
              >
                Crear cuenta gratis
              </Link>
              <Link
                href="/login"
                className="rounded-[10px] border border-[#CBD5E1] bg-white px-6 py-2.5 text-sm font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC]"
              >
                Ya tengo cuenta
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Encabezado unificado + selector de vista */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h1 className="font-display text-2xl font-extrabold text-[#0F172A] sm:text-3xl">
                  Firmar Documentos
                </h1>
                <p className="mt-1 text-sm text-[#475569]">
                  Firma un documento al instante o envíalo a una o varias personas en pocos pasos.
                </p>
              </div>
              <div className="flex rounded-[10px] border border-[#CBD5E1] bg-white p-1">
                <button
                  type="button"
                  onClick={() => setMainTab("new")}
                  className={`rounded-[8px] px-3.5 py-1.5 text-xs font-semibold transition ${
                    mainTab === "new"
                      ? "bg-[#0F172A] text-white"
                      : "text-[#475569] hover:text-[#0F172A]"
                  }`}
                >
                  + Nuevo documento
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMainTab("list");
                    void loadWorkflowsAndVault();
                  }}
                  className={`rounded-[8px] px-3.5 py-1.5 text-xs font-semibold transition ${
                    mainTab === "list"
                      ? "bg-[#0284C7] text-white"
                      : "text-[#475569] hover:text-[#0F172A]"
                  }`}
                >
                  En curso y enviados ({workflows.length})
                </button>
              </div>
            </div>

            {mainTab === "list" ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#64748B]">
                    Seguimiento de solicitudes enviadas a otros firmantes
                  </span>
                  <button
                    type="button"
                    onClick={() => void loadWorkflowsAndVault()}
                    className="rounded-[8px] border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]"
                  >
                    {loadingWorkflows ? "Actualizando..." : "Actualizar lista"}
                  </button>
                </div>

                {workflows.length === 0 ? (
                  <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-10 text-center">
                    <p className="text-sm font-semibold text-[#0F172A]">
                      Aún no has enviado documentos a otras personas
                    </p>
                    <p className="mt-1 text-xs text-[#64748B]">
                      Sube un PDF en &quot;+ Nuevo documento&quot; y elige &quot;Otras personas&quot; para enviar tu primera invitación.
                    </p>
                    <button
                      type="button"
                      onClick={() => setMainTab("new")}
                      className="mt-4 rounded-[10px] bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1]"
                    >
                      Iniciar nuevo documento
                    </button>
                  </div>
                ) : (
                  workflows.map((wf) => {
                    const badge = STATUS_BADGES[wf.status] || {
                      label: wf.status,
                      cls: "bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]",
                    };
                    const signedCount = wf.signers.filter((s) => s.status === "SIGNED").length;
                    return (
                      <div
                        key={wf.id}
                        className="rounded-[12px] border border-[#CBD5E1] bg-white p-5 shadow-xs"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <h2 className="font-display text-base font-bold text-[#0F172A]">
                                {wf.title}
                              </h2>
                              <span
                                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.cls}`}
                              >
                                {badge.label}
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-[#64748B]">
                              {signedCount} de {wf.signers.length} firma(s) · Creado el{" "}
                              {new Date(wf.created_at).toLocaleDateString("es-MX")}
                            </p>
                            {wf.message && (
                              <p className="mt-1.5 text-xs italic text-[#475569]">
                                &ldquo;{wf.message}&rdquo;
                              </p>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {(wf.status === "PENDING" || wf.status === "IN_PROGRESS") && (
                              <button
                                type="button"
                                onClick={() => void handleCancelWorkflow(wf)}
                                className="rounded-[10px] border border-[#FCA5A5] bg-[#FEF2F2] px-3 py-1.5 text-xs font-semibold text-[#DC2626] hover:bg-[#FEE2E2]"
                              >
                                Cancelar solicitud
                              </button>
                            )}
                            <a
                              href={getWorkflowPdfUrl(wf.id)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#E2E8F0]"
                            >
                              Descargar PDF
                            </a>
                          </div>
                        </div>

                        <div className="mt-4 divide-y divide-[#F1F5F9] rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC]">
                          {wf.signers.map((s) => {
                            const sb = SIGNER_STATUS_BADGES[s.status] || {
                              label: s.status,
                              cls: "bg-[#F1F5F9] text-[#475569]",
                            };
                            return (
                              <div
                                key={s.id}
                                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                              >
                                <div>
                                  <span className="font-semibold text-[#0F172A]">
                                    Paso {s.step_order}: {s.signer_name}
                                  </span>{" "}
                                  <span className="text-[#64748B]">({s.signer_email})</span>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-[11px] text-[#475569]">
                                    {s.signature_method === "EFIRMA_SAT" ? "e.firma" : "Firma Simple"}
                                  </span>
                                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${sb.cls}`}>
                                    {sb.label}
                                  </span>
                                  {(wf.status === "PENDING" || wf.status === "IN_PROGRESS") &&
                                    (s.status === "PENDING" || s.status === "WAITING") && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={async () => {
                                            try {
                                              await resendWorkflowSignerInvitation(wf.id, s.id);
                                              window.alert(`Invitación reenviada a ${s.signer_email}`);
                                            } catch (err: unknown) {
                                              window.alert(
                                                err instanceof Error ? err.message : "No se pudo reenviar."
                                              );
                                            }
                                          }}
                                          className="rounded-[8px] border border-[#0284C7] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0284C7] hover:bg-[#E0F2FE]/50"
                                        >
                                          Reenviar correo
                                        </button>
                                        <button
                                          type="button"
                                          onClick={async () => {
                                            try {
                                              const res = await getWorkflowSignerLink(wf.id, s.id);
                                              await navigator.clipboard.writeText(res.sign_url);
                                              window.alert(`Liga copiada para ${s.signer_email}`);
                                            } catch (err: unknown) {
                                              window.alert(
                                                err instanceof Error ? err.message : "No se pudo copiar."
                                              );
                                            }
                                          }}
                                          className="rounded-[8px] border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                                        >
                                          Copiar liga
                                        </button>
                                      </>
                                    )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            ) : (
              <div className="space-y-5">
                {/* PASO 1: Subir documento */}
                <section className="rounded-[12px] border border-[#CBD5E1] bg-white p-5 shadow-xs">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0F172A] text-xs font-bold text-white">
                        1
                      </span>
                      <h2 className="font-display text-base font-bold text-[#0F172A]">
                        Sube tu documento PDF
                      </h2>
                    </div>
                    {pdfFile && (
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={resetWizard}
                          className="text-xs font-semibold text-[#0284C7] hover:underline"
                        >
                          Cambiar documento
                        </button>
                        <button
                          type="button"
                          onClick={abortWizard}
                          className="rounded-[8px] border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1 text-xs font-semibold text-[#475569] hover:border-[#FCA5A5] hover:bg-[#FEF2F2] hover:text-[#DC2626]"
                        >
                          ✕ Cerrar
                        </button>
                      </div>
                    )}
                  </div>

                  {!pdfFile ? (
                    <div className="mt-4">
                      <PdfUploadZone selectedFile={pdfFile} onFileSelect={handleSelectPdf} />
                    </div>
                  ) : (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF] px-4 py-2.5 text-xs">
                      <div>
                        <span className="font-semibold text-[#0F172A]">{pdfFile.name}</span>{" "}
                        <span className="text-[#475569]">
                          ({(pdfFile.size / 1024).toFixed(0)} KB)
                        </span>
                      </div>
                      <span className="font-semibold text-[#059669]">✓ Listo</span>
                    </div>
                  )}
                </section>

                {/* PASO 2: ¿Quiénes van a firmar? (solo aparece cuando ya hay PDF) */}
                {pdfFile && (
                  <section className="rounded-[12px] border border-[#CBD5E1] bg-white p-5 shadow-xs">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0F172A] text-xs font-bold text-white">
                        2
                      </span>
                      <h2 className="font-display text-base font-bold text-[#0F172A]">
                        ¿Quiénes van a firmar este documento?
                      </h2>
                    </div>

                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => {
                          setWhoSigns("SELF");
                          setWfCreated(null);
                        }}
                        className={`rounded-[12px] border p-4 text-left transition ${
                          whoSigns === "SELF"
                            ? "border-[#0284C7] bg-[#F0F9FF] ring-2 ring-[#BAE6FD]"
                            : "border-[#CBD5E1] bg-[#F8FAFC] hover:bg-white"
                        }`}
                      >
                        <div className="text-sm font-bold text-[#0F172A]">Solo yo</div>
                        <p className="mt-1 text-xs text-[#475569]">
                          Firmo aquí mismo en este equipo y descargo mi PDF al instante.
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setWhoSigns("OTHERS");
                          setSimpleResult(null);
                        }}
                        className={`rounded-[12px] border p-4 text-left transition ${
                          whoSigns === "OTHERS"
                            ? "border-[#0284C7] bg-[#F0F9FF] ring-2 ring-[#BAE6FD]"
                            : "border-[#CBD5E1] bg-[#F8FAFC] hover:bg-white"
                        }`}
                      >
                        <div className="text-sm font-bold text-[#0F172A]">
                          Otras personas (o yo y otras personas)
                        </div>
                        <p className="mt-1 text-xs text-[#475569]">
                          Envía invitaciones por correo o WhatsApp y da seguimiento a cada firma.
                        </p>
                      </button>
                    </div>

                    {whoSigns && (
                      <div className="mt-5 space-y-3 border-t border-[#E2E8F0] pt-4">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label className="block text-xs font-semibold text-[#334155]">
                              Tipo de documento
                            </label>
                            <select
                              value={docCategory}
                              onChange={(e) =>
                                handleCategoryOrRiskChange(
                                  e.target.value as DocRiskCategory,
                                  riskLevel
                                )
                              }
                              className="mt-1 w-full rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#0F172A] outline-none focus:border-[#0284C7]"
                            >
                              {DOC_RISK_CATEGORIES.map((c) => (
                                <option key={c.value} value={c.value}>
                                  {c.label}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="block text-xs font-semibold text-[#334155]">
                              Nivel de respaldo del documento
                            </label>
                            <div className="mt-1 grid grid-cols-3 gap-1.5">
                              {RISK_LEVELS.map((r) => (
                                <button
                                  key={r.value}
                                  type="button"
                                  onClick={() => handleCategoryOrRiskChange(docCategory, r.value)}
                                  title={r.desc}
                                  className={`rounded-[8px] border px-2 py-2 text-center transition ${
                                    riskLevel === r.value
                                      ? "border-[#0284C7] bg-[#E0F2FE] text-[#0284C7]"
                                      : "border-[#CBD5E1] bg-[#F8FAFC] text-[#334155] hover:bg-white"
                                  }`}
                                >
                                  <div className="text-[11px] font-bold leading-tight">{r.label}</div>
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>

                        <div className="rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF] px-3.5 py-2.5 text-xs">
                          <span className="font-bold text-[#0369A1]">Sugerencia FideSign: </span>
                          <span className="font-semibold text-[#0F172A]">{rec.headline}</span>
                          <p className="mt-0.5 text-[11px] text-[#475569]">{rec.legalNote}</p>
                        </div>
                      </div>
                    )}
                  </section>
                )}

                {/* PASO 3A: Solo yo */}
                {pdfFile && whoSigns === "SELF" && (
                  <section className="space-y-4 rounded-[12px] border border-[#CBD5E1] bg-white p-5 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0F172A] text-xs font-bold text-white">
                          3
                        </span>
                        <h2 className="font-display text-base font-bold text-[#0F172A]">
                          Elige cómo deseas firmar
                        </h2>
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedMethod("EFIRMA_SAT")}
                          className={`rounded-[8px] border px-3 py-1.5 text-xs font-semibold transition ${
                            selectedMethod === "EFIRMA_SAT"
                              ? "border-[#0F172A] bg-[#0F172A] text-white"
                              : "border-[#CBD5E1] bg-[#F8FAFC] text-[#475569]"
                          }`}
                        >
                          e.firma (SAT)
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedMethod("SIMPLE_SIGNATURE")}
                          className={`rounded-[8px] border px-3 py-1.5 text-xs font-semibold transition ${
                            selectedMethod === "SIMPLE_SIGNATURE"
                              ? "border-[#0284C7] bg-[#0284C7] text-white"
                              : "border-[#CBD5E1] bg-[#F8FAFC] text-[#475569]"
                          }`}
                        >
                          Firma Simple (Trazo)
                        </button>
                      </div>
                    </div>

                    {selectedMethod === "SIMPLE_SIGNATURE" && rec.downgradeWarning && (
                      <div className="rounded-[10px] border border-[#FCD34D] bg-[#FFFBEB] p-3 text-xs text-[#92400E]">
                        {rec.downgradeWarning}
                      </div>
                    )}

                    {selectedMethod === "EFIRMA_SAT" ? (
                      <EfirmaSignPanel pdfFile={pdfFile} />
                    ) : (
                      <form
                        onSubmit={handleSimpleSubmit}
                        className="space-y-4 rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-4"
                      >
                        {simpleError && (
                          <div className="rounded-[8px] border border-[#FCA5A5] bg-[#FEF2F2] p-2.5 text-xs text-[#DC2626]">
                            {simpleError}
                          </div>
                        )}
                        {simpleResult && (
                          <div className="rounded-[8px] border border-[#6EE7B7] bg-[#ECFDF5] p-3 text-xs text-[#059669]">
                            <strong>✓ PDF firmado y descargado ({simpleResult.filename})</strong>
                            <div className="mt-1 font-mono text-[10px] break-all">
                              SHA-256: {simpleResult.sha256}
                            </div>
                          </div>
                        )}
                        <div>
                          <label className="block text-xs font-semibold text-[#334155]">
                            Nombre que aparecerá en el sello
                          </label>
                          <input
                            type="text"
                            value={simpleName}
                            onChange={(e) => setSimpleName(e.target.value)}
                            placeholder={user.email}
                            className="mt-1 w-full rounded-[8px] border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <div className="flex items-center justify-between">
                            <label className="block text-xs font-semibold text-[#334155]">
                              Dibuja tu firma *
                            </label>
                            <button
                              type="button"
                              onClick={clearCanvas}
                              className="text-xs font-semibold text-[#64748B] hover:text-[#0F172A]"
                            >
                              Limpiar
                            </button>
                          </div>
                          <canvas
                            ref={canvasRef}
                            width={440}
                            height={150}
                            onMouseDown={startDraw}
                            onMouseMove={moveDraw}
                            onMouseUp={endDraw}
                            onMouseLeave={endDraw}
                            onTouchStart={startDraw}
                            onTouchMove={moveDraw}
                            onTouchEnd={endDraw}
                            className="mt-1.5 w-full cursor-crosshair touch-none rounded-[10px] border border-[#CBD5E1] bg-white"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={simpleLoading}
                          className="w-full rounded-[10px] bg-[#0F172A] py-2.5 text-sm font-semibold text-white hover:bg-[#1E293B] disabled:opacity-50"
                        >
                          {simpleLoading ? "Firmando..." : "Firmar y descargar PDF"}
                        </button>
                      </form>
                    )}
                  </section>
                )}

                {/* PASO 3B: Otras personas */}
                {pdfFile && whoSigns === "OTHERS" && (
                  <form
                    onSubmit={handleCreateWorkflow}
                    className="space-y-5 rounded-[12px] border border-[#CBD5E1] bg-white p-5 shadow-xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0F172A] text-xs font-bold text-white">
                        3
                      </span>
                      <h2 className="font-display text-base font-bold text-[#0F172A]">
                        ¿A quiénes se lo enviamos?
                      </h2>
                    </div>

                    {wfError && (
                      <div className="rounded-[10px] border border-[#FCA5A5] bg-[#FEF2F2] p-3 text-xs text-[#DC2626]">
                        {wfError}
                      </div>
                    )}

                    {wfCreated && (
                      <div className="space-y-2 rounded-[10px] border border-[#6EE7B7] bg-[#ECFDF5] p-4 text-xs text-[#065F46]">
                        <p className="font-bold">✓ Invitaciones enviadas correctamente</p>
                        <p>Los firmantes activos ya recibieron su correo con el enlace para firmar.</p>
                        <div className="space-y-1.5 pt-1">
                          {wfCreated.active_links.map((lnk) => (
                            <div
                              key={lnk.sign_url}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] bg-white px-3 py-1.5 border border-[#A7F3D0]"
                            >
                              <span className="font-medium text-[#0F172A]">{lnk.signer_email}</span>
                              <button
                                type="button"
                                onClick={() => {
                                  void navigator.clipboard.writeText(lnk.sign_url);
                                  setCopiedUrl(lnk.sign_url);
                                  setTimeout(() => setCopiedUrl(null), 2000);
                                }}
                                className="font-semibold text-[#0284C7] hover:underline"
                              >
                                {copiedUrl === lnk.sign_url ? "✓ Copiado" : "Copiar enlace"}
                              </button>
                            </div>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => setMainTab("list")}
                          className="mt-2 rounded-[8px] bg-[#059669] px-3 py-1.5 font-semibold text-white hover:bg-[#047857]"
                        >
                          Ver en &quot;En curso y enviados&quot; →
                        </button>
                      </div>
                    )}

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-semibold text-[#334155]">
                          Nombre del documento
                        </label>
                        <input
                          type="text"
                          required
                          value={docTitle}
                          onChange={(e) => setDocTitle(e.target.value)}
                          placeholder="Ej. Contrato de Prestación de Servicios"
                          className="mt-1 w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#334155]">
                          Mensaje para los firmantes (opcional)
                        </label>
                        <textarea
                          rows={2}
                          maxLength={1000}
                          value={senderMessage}
                          onChange={(e) => setSenderMessage(e.target.value)}
                          placeholder="Ej. Hola, les comparto el contrato revisado. Favor de firmar antes del viernes."
                          className="mt-1 w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-xs"
                        />
                      </div>
                    </div>

                    {/* Pasos de firmantes */}
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#334155]">
                          Orden y personas que firman
                        </span>
                        <button
                          type="button"
                          onClick={addNextStep}
                          className="rounded-[8px] border border-[#0284C7] px-2.5 py-1 text-xs font-semibold text-[#0284C7] hover:bg-[#F0F9FF]"
                        >
                          + Agregar siguiente paso
                        </button>
                      </div>

                      {steps.map((st, sIdx) => (
                        <div
                          key={sIdx}
                          className="space-y-3 rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-3.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="rounded-full bg-[#0F172A] px-2.5 py-0.5 text-[11px] font-bold text-white">
                                Paso {sIdx + 1}
                              </span>
                              {st.signers.length > 1 && (
                                <select
                                  value={st.group_rule}
                                  onChange={(e) =>
                                    setSteps((prev) =>
                                      prev.map((x, i) =>
                                        i === sIdx
                                          ? { ...x, group_rule: e.target.value as "ALL" | "ANY_ONE" }
                                          : x
                                      )
                                    )
                                  }
                                  className="rounded-[8px] border border-[#CBD5E1] bg-white px-2 py-1 text-[11px] font-medium"
                                >
                                  <option value="ALL">Todos deben firmar (Y)</option>
                                  <option value="ANY_ONE">Con que firme uno basta (O)</option>
                                </select>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              {sIdx > 0 && (
                                <button
                                  type="button"
                                  onClick={() => moveStep(sIdx, -1)}
                                  className="rounded border border-[#CBD5E1] bg-white px-2 py-0.5 text-[11px]"
                                >
                                  ↑
                                </button>
                              )}
                              {sIdx < steps.length - 1 && (
                                <button
                                  type="button"
                                  onClick={() => moveStep(sIdx, 1)}
                                  className="rounded border border-[#CBD5E1] bg-white px-2 py-0.5 text-[11px]"
                                >
                                  ↓
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => addMeToStep(sIdx)}
                                className="rounded-[8px] border border-[#BAE6FD] bg-[#F0F9FF] px-2.5 py-1 text-[11px] font-semibold text-[#0284C7] hover:bg-[#E0F2FE]"
                                title="Autorrellenar con mi nombre y correo"
                              >
                                + Yo firmo aquí
                              </button>
                              <button
                                type="button"
                                onClick={() => addSignerToStep(sIdx)}
                                className="rounded-[8px] bg-white border border-[#CBD5E1] px-2.5 py-1 text-[11px] font-semibold text-[#334155] hover:bg-[#E2E8F0]"
                              >
                                + Persona en este paso
                              </button>
                            </div>
                          </div>

                          {st.signers.map((sig, j) => (
                            <div
                              key={j}
                              className="space-y-2 rounded-[8px] border border-[#E2E8F0] bg-white p-3"
                            >
                              <div className="grid gap-2 sm:grid-cols-3">
                                <input
                                  type="text"
                                  required
                                  placeholder="Nombre(s) *"
                                  value={sig.first_name}
                                  onChange={(e) =>
                                    updateSigner(sIdx, j, { first_name: e.target.value })
                                  }
                                  className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
                                />
                                <input
                                  type="text"
                                  required
                                  placeholder="Primer apellido *"
                                  value={sig.last_name_1}
                                  onChange={(e) =>
                                    updateSigner(sIdx, j, { last_name_1: e.target.value })
                                  }
                                  className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
                                />
                                <input
                                  type="text"
                                  placeholder="2° apellido (opcional)"
                                  value={sig.last_name_2}
                                  onChange={(e) =>
                                    updateSigner(sIdx, j, { last_name_2: e.target.value })
                                  }
                                  className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
                                />
                              </div>
                              <div className="grid gap-2 sm:grid-cols-2">
                                <input
                                  type="email"
                                  required
                                  placeholder="Correo electrónico *"
                                  value={sig.signer_email}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    const generic = isGenericEmail(val);
                                    updateSigner(sIdx, j, {
                                      signer_email: val,
                                      otp_channel:
                                        generic && sig.otp_channel === "EMAIL"
                                          ? "WHATSAPP"
                                          : sig.otp_channel,
                                    });
                                  }}
                                  className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
                                />
                                <div className="flex gap-1.5">
                                  <select
                                    value={sig.signature_method}
                                    onChange={(e) =>
                                      updateSigner(sIdx, j, {
                                        signature_method: e.target.value as
                                          | "EFIRMA_SAT"
                                          | "SIMPLE_SIGNATURE"
                                          | "SIMPLE_KYC",
                                      })
                                    }
                                    className="w-full rounded-[8px] border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs"
                                  >
                                    <option value="EFIRMA_SAT">e.firma (SAT)</option>
                                    <option value="SIMPLE_SIGNATURE">Firma Simple (OTP)</option>
                                    <option value="SIMPLE_KYC">Firma Simple (OTP) + INE / Licencia + Selfie</option>
                                  </select>
                                  {(steps.length > 1 || st.signers.length > 1) && (
                                    <button
                                      type="button"
                                      onClick={() => removeSignerFromStep(sIdx, j)}
                                      className="rounded-[8px] border border-[#FCA5A5] px-2 text-xs text-[#DC2626] hover:bg-[#FEF2F2]"
                                      title="Quitar firmante"
                                    >
                                      ✕
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div className="grid gap-2 sm:grid-cols-2">
                                <select
                                  value={
                                    CAPACITY_PRESETS.includes(sig.signer_capacity || "")
                                      ? sig.signer_capacity || ""
                                      : sig.signer_capacity
                                      ? "__CUSTOM__"
                                      : ""
                                  }
                                  onChange={(e) => {
                                    const v = e.target.value;
                                    if (v === "__CUSTOM__") {
                                      updateSigner(sIdx, j, { signer_capacity: "Otra calidad" });
                                    } else {
                                      updateSigner(sIdx, j, { signer_capacity: v });
                                    }
                                  }}
                                  className="rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                                >
                                  <option value="">Calidad del firmante (opcional)</option>
                                  {CAPACITY_PRESETS.map((c) => (
                                    <option key={c} value={c}>
                                      {c}
                                    </option>
                                  ))}
                                  <option value="__CUSTOM__">Escribir otra calidad...</option>
                                </select>
                                {sig.signer_capacity !== undefined &&
                                  sig.signer_capacity !== "" &&
                                  !CAPACITY_PRESETS.includes(sig.signer_capacity) && (
                                    <input
                                      type="text"
                                      placeholder="Ej. Apoderado Especial, Albacea..."
                                      value={sig.signer_capacity}
                                      onChange={(e) =>
                                        updateSigner(sIdx, j, { signer_capacity: e.target.value })
                                      }
                                      className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
                                    />
                                  )}
                              </div>

                              {(sig.signature_method === "SIMPLE_SIGNATURE" || sig.signature_method === "SIMPLE_KYC") && (
                                <div className="space-y-1.5">
                                  <div className="grid gap-2 sm:grid-cols-2">
                                    <select
                                      value={sig.otp_channel || "EMAIL"}
                                      onChange={(e) =>
                                        updateSigner(sIdx, j, {
                                          otp_channel: e.target.value as
                                            | "EMAIL"
                                            | "WHATSAPP"
                                            | "SMS",
                                        })
                                      }
                                      className="rounded-[8px] border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1.5 text-xs"
                                    >
                                      <option value="EMAIL">Código OTP por Correo</option>
                                      <option value="WHATSAPP">Código OTP por WhatsApp</option>
                                      <option value="SMS">Código OTP por SMS</option>
                                    </select>
                                    {(sig.otp_channel === "WHATSAPP" ||
                                      sig.otp_channel === "SMS") && (
                                      <input
                                        type="tel"
                                        placeholder={
                                          riskLevel === "ALTO"
                                            ? "Teléfono obligatorio con +52 *"
                                            : "Teléfono +52 (opcional; el firmante lo completará)"
                                        }
                                        value={sig.signer_phone || ""}
                                        onChange={(e) =>
                                          updateSigner(sIdx, j, { signer_phone: e.target.value })
                                        }
                                        className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
                                      />
                                    )}
                                  </div>
                                  <p className="text-[11px] text-[#64748B]">
                                    {sig.otp_channel === "WHATSAPP" || sig.otp_channel === "SMS"
                                      ? sig.signer_phone?.trim()
                                        ? "El código de 6 dígitos llegará al celular indicado (segundo dispositivo)."
                                        : riskLevel === "ALTO"
                                        ? "En respaldo Máximo es obligatorio capturar el teléfono de antemano."
                                        : "Si no tienes su número ahora, el firmante podrá ingresarlo al abrir la liga."
                                      : riskLevel !== "BAJO"
                                      ? "Recomendación: para mayor protección frente a reenvíos de correo, usa WhatsApp o SMS."
                                      : "El código de 6 dígitos se enviará al correo del firmante."}
                                  </p>
                                </div>
                              )}

                              {sig.signer_email && isGenericEmail(sig.signer_email) && (
                                <p className="text-[11px] text-[#B45309]">
                                  Este parece un correo genérico ({sig.signer_email.split("@")[0]}@). Para mayor certeza de quién firma, usa un correo personal o código por WhatsApp.
                                </p>
                              )}

                              <label className="flex items-center gap-2 pt-0.5 text-[11px] text-[#475569]">
                                <input
                                  type="checkbox"
                                  checked={sig.send_copy_on_complete}
                                  onChange={(e) =>
                                    updateSigner(sIdx, j, {
                                      send_copy_on_complete: e.target.checked,
                                    })
                                  }
                                  className="rounded border-[#CBD5E1]"
                                />
                                Enviar copia del PDF firmado a este firmante al completar
                              </label>
                              <label className="flex items-center gap-2 text-[11px] text-[#475569]">
                                <input
                                  type="checkbox"
                                  checked={Boolean(sig.invite_to_register)}
                                  onChange={(e) =>
                                    updateSigner(sIdx, j, {
                                      invite_to_register: e.target.checked,
                                    })
                                  }
                                  className="rounded border-[#CBD5E1]"
                                />
                                Invitar al firmante a registrarse gratis en FideSign (opcional)
                              </label>
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>

                    {/* Ubicación de firmas en el documento */}
                    <div className="space-y-3 rounded-[10px] border border-[#E2E8F0] bg-white p-4 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-semibold text-[#0F172A]">
                            Ubicación de las firmas en el PDF
                          </span>
                          <p className="text-[11px] text-[#64748B]">
                            Elige ubicación automática o haz clic sobre el documento para colocar cada firma en su zona exacta.
                          </p>
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPlacementMode("AUTO_GRID")}
                            className={`rounded-lg border px-3 py-1.5 text-[11px] font-semibold ${
                              placementMode === "AUTO_GRID"
                                ? "border-[#0F172A] bg-[#0F172A] text-white"
                                : "border-[#CBD5E1] bg-white text-[#334155]"
                            }`}
                          >
                            Automática
                          </button>
                          <button
                            type="button"
                            onClick={() => setPlacementMode("MANUAL_COORDS")}
                            className={`rounded-lg border px-3 py-1.5 text-[11px] font-semibold ${
                              placementMode === "MANUAL_COORDS"
                                ? "border-[#0284C7] bg-[#0284C7] text-white"
                                : "border-[#CBD5E1] bg-white text-[#334155]"
                            }`}
                          >
                            Ubicar en el documento (Visual)
                          </button>
                        </div>
                      </div>

                      {placementMode === "MANUAL_COORDS" && pdfFile && (
                        <PdfVisualPlacer
                          pdfFile={pdfFile}
                          signers={steps.flatMap((st, sIdx) =>
                            st.signers.map((sig, j) => ({
                              key: `${sIdx}-${j}`,
                              label:
                                [sig.first_name.trim(), sig.last_name_1.trim()]
                                  .filter(Boolean)
                                  .join(" ") || `Firmante ${sIdx + 1}.${j + 1}`,
                              capacity: sig.signer_capacity || null,
                              method: sig.signature_method,
                              box: sig.box_json || null,
                            }))
                          )}
                          onChangeBox={(signerKey, box) => {
                            const [sIdxStr, jStr] = signerKey.split("-");
                            updateSigner(Number(sIdxStr), Number(jStr), { box_json: box });
                          }}
                        />
                      )}
                    </div>

                    {/* Opciones adicionales colapsadas */}
                    <details className="rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5 text-xs">
                      <summary className="cursor-pointer font-semibold text-[#334155]">
                        Opciones adicionales (vigencia y carpeta de Expedientes)
                      </summary>
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block font-semibold text-[#334155]">
                            Vigencia del enlace
                          </label>
                          <select
                            value={expiresInDays ?? "NONE"}
                            onChange={(e) =>
                              setExpiresInDays(
                                e.target.value === "NONE" ? null : Number(e.target.value)
                              )
                            }
                            className="mt-1 w-full rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                          >
                            {EXPIRATION_PRESETS.map((p) => (
                              <option key={p.label} value={p.days ?? "NONE"}>
                                {p.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block font-semibold text-[#334155]">
                            Guardar al completar en Expedientes
                          </label>
                          <VaultFolderPicker
                            folders={vaultFolders}
                            value={targetFolderId}
                            onChange={setTargetFolderId}
                          />
                        </div>
                      </div>
                    </details>

                    <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                      <button
                        type="button"
                        onClick={abortWizard}
                        className="rounded-[10px] border border-[#CBD5E1] bg-white px-5 py-3 text-sm font-semibold text-[#475569] transition hover:border-[#FCA5A5] hover:bg-[#FEF2F2] hover:text-[#DC2626]"
                      >
                        Cerrar y descartar
                      </button>
                      <button
                        type="submit"
                        disabled={wfSubmitting}
                        className="flex-1 rounded-[10px] bg-[#0284C7] py-3 text-sm font-semibold text-white transition hover:bg-[#0369A1] disabled:opacity-50"
                      >
                        {wfSubmitting ? "Enviando invitaciones..." : "Enviar documento a firmar"}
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
