"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import {
  checkBackendHealth,
  createVaultFolder,
  createWorkflow,
  getCurrentSession,
  getWorkflowPdfUrl,
  getWorkflowSignerLink,
  HealthStatus,
  listVaultFolders,
  listWorkflows,
  resendWorkflowSignerInvitation,
  SignerBoxSpec,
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
  IN_PROGRESS: { label: "En progreso", cls: "bg-[#E0F2FE] text-[#0284C7] border-[#38BDF8]" },
  COMPLETED: { label: "Completado", cls: "bg-[#ECFDF5] text-[#059669] border-[#6EE7B7]" },
  DECLINED: { label: "Rechazado", cls: "bg-[#FEF2F2] text-[#DC2626] border-[#FCA5A5]" },
  EXPIRED: { label: "Expirado", cls: "bg-[#FFFBEB] text-[#D97706] border-[#FCD34D]" },
};

const SIGNER_STATUS_BADGES: Record<string, { label: string; cls: string }> = {
  PENDING: { label: "Turno activo", cls: "bg-[#E0F2FE] text-[#0284C7]" },
  WAITING: { label: "En espera", cls: "bg-[#F1F5F9] text-[#475569]" },
  SIGNED: { label: "Firmado", cls: "bg-[#ECFDF5] text-[#059669]" },
  DECLINED: { label: "Rechazado", cls: "bg-[#FEF2F2] text-[#DC2626]" },
  SKIPPED: { label: "Omitido (Grupo)", cls: "bg-[#F8FAFC] text-[#64748B]" },
};

interface StepDraft {
  group_rule: "ALL" | "ANY_ONE";
  signers: {
    signer_name: string;
    signer_email: string;
    signer_phone?: string | null;
    otp_channel?: "EMAIL" | "WHATSAPP" | "SMS";
    expected_rfc?: string | null;
    signature_method: "EFIRMA_SAT" | "SIMPLE_SIGNATURE" | "SIMPLE_KYC";
    box_json?: SignerBoxSpec | null;
  }[];
}

export default function WorkflowsPage() {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [user, setUser] = useState<UserSession | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);

  const [tab, setTab] = useState<"list" | "create">("list");
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [loadingWorkflows, setLoadingWorkflows] = useState(false);

  // Create form state
  const [title, setTitle] = useState("");
  const [riskCategory, setRiskCategory] = useState<DocRiskCategory>("CONTRATO");
  const [riskLevel, setRiskLevel] = useState<RiskLevel>("MEDIO");
  const [documentType, setDocumentType] = useState("CONTRATO");
  const [placementMode, setPlacementMode] = useState<"AUTO_GRID" | "MANUAL_COORDS">("AUTO_GRID");
  const riskRec = getRiskRecommendation(riskCategory, riskLevel);
  const [expiresInDays, setExpiresInDays] = useState<number | null>(15);
  const [customDays, setCustomDays] = useState("15");
  const [pdfFile, setPdfFile] = useState<File | null>(null);

  // Vault integration
  const [vaultFolders, setVaultFolders] = useState<VaultFolderItem[]>([]);
  const [targetFolderId, setTargetFolderId] = useState<string>("");
  const [showNewSubfolder, setShowNewSubfolder] = useState(false);
  const [newSubfolderParentId, setNewSubfolderParentId] = useState("");
  const [newSubfolderName, setNewSubfolderName] = useState("");
  const [creatingFolder, setCreatingFolder] = useState(false);

  // Steps & Signers (grouped by step)
  const [steps, setSteps] = useState<StepDraft[]>([
    {
      group_rule: "ALL",
      signers: [
        {
          signer_name: "",
          signer_email: "",
          expected_rfc: "",
          signature_method: "EFIRMA_SAT",
          box_json: { page: -1, x1: 36, y1: 120, x2: 280, y2: 192 },
        },
      ],
    },
  ]);
  const [activeCoordSignerIdx, setActiveCoordSignerIdx] = useState(0);
  const [draggedStepIdx, setDraggedStepIdx] = useState<number | null>(null);
  const [dragOverStepIdx, setDragOverStepIdx] = useState<number | null>(null);

  const signers: WorkflowSignerCreate[] = steps.flatMap((st, stepIdx) =>
    st.signers.map((s) => ({
      ...s,
      step_order: stepIdx + 1,
      group_rule: st.signers.length > 1 ? st.group_rule : "ALL",
    }))
  );

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<WorkflowCreateResponse | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      const d = sp.get("doc") as DocRiskCategory | null;
      const r = sp.get("risk") as RiskLevel | null;
      if (d && DOC_RISK_CATEGORIES.some((c) => c.value === d)) {
        setRiskCategory(d);
        const mapped = DOC_RISK_CATEGORIES.find((c) => c.value === d);
        if (mapped) setDocumentType(mapped.workflowType);
        setTab("create");
      }
      if (r && RISK_LEVELS.some((x) => x.value === r)) {
        setRiskLevel(r);
        setTab("create");
      }
    }
    checkBackendHealth().then(setHealth).catch(() => null);
    getCurrentSession()
      .then(async (u) => {
        setUser(u);
        const canMulti = Boolean(u?.is_superadmin || u?.entitlements?.features?.multi_signer);
        const canVault = Boolean(u?.is_superadmin || u?.entitlements?.features?.vault_access);
        if (u && canMulti) {
          setLoadingWorkflows(true);
          const list = await listWorkflows();
          setWorkflows(list);
          setLoadingWorkflows(false);
          if (canVault) {
            const folders = await listVaultFolders();
            setVaultFolders(folders);
          }
        }
      })
      .finally(() => setLoadingAuth(false));
  }, []);

  const refreshWorkflows = async () => {
    setLoadingWorkflows(true);
    const list = await listWorkflows();
    setWorkflows(list);
    setLoadingWorkflows(false);
  };

  const nextDefaultBox = (offset: number): SignerBoxSpec => ({
    page: -1,
    x1: 36 + (offset % 2) * 280,
    y1: 120 + Math.floor(offset / 2) * 85,
    x2: 280 + (offset % 2) * 280,
    y2: 192 + Math.floor(offset / 2) * 85,
  });

  const addStep = () => {
    const offset = signers.length;
    setSteps((prev) => [
      ...prev,
      {
        group_rule: "ALL",
        signers: [
          {
            signer_name: "",
            signer_email: "",
            expected_rfc: "",
            signature_method: "EFIRMA_SAT",
            box_json: nextDefaultBox(offset),
          },
        ],
      },
    ]);
  };

  const removeStep = (stepIdx: number) => {
    if (steps.length <= 1) return;
    setSteps((prev) => prev.filter((_, i) => i !== stepIdx));
    setActiveCoordSignerIdx(0);
  };

  const moveStep = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || toIdx < 0 || toIdx >= steps.length) return;
    setSteps((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, moved);
      return copy;
    });
    setActiveCoordSignerIdx(0);
  };

  const setStepRule = (stepIdx: number, rule: "ALL" | "ANY_ONE") => {
    setSteps((prev) =>
      prev.map((st, i) => (i === stepIdx ? { ...st, group_rule: rule } : st))
    );
  };

  const addSignerToStep = (stepIdx: number) => {
    const offset = signers.length;
    setSteps((prev) =>
      prev.map((st, i) =>
        i === stepIdx
          ? {
              ...st,
              signers: [
                ...st.signers,
                {
                  signer_name: "",
                  signer_email: "",
                  expected_rfc: "",
                  signature_method: "EFIRMA_SAT",
                  box_json: nextDefaultBox(offset),
                },
              ],
            }
          : st
      )
    );
  };

  const removeSignerFromStep = (stepIdx: number, signerIdx: number) => {
    setSteps((prev) => {
      const target = prev[stepIdx];
      if (!target) return prev;
      if (target.signers.length <= 1) {
        if (prev.length <= 1) return prev;
        return prev.filter((_, i) => i !== stepIdx);
      }
      return prev.map((st, i) =>
        i === stepIdx
          ? { ...st, signers: st.signers.filter((_, j) => j !== signerIdx) }
          : st
      );
    });
    setActiveCoordSignerIdx(0);
  };

  const updateSignerInStep = (
    stepIdx: number,
    signerIdx: number,
    patch: Partial<StepDraft["signers"][number]>
  ) => {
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

  const updateSignerBoxByFlatIdx = (flatIdx: number, box: SignerBoxSpec) => {
    let cursor = 0;
    setSteps((prev) =>
      prev.map((st) => ({
        ...st,
        signers: st.signers.map((s) => {
          const isMatch = cursor === flatIdx;
          cursor += 1;
          return isMatch ? { ...s, box_json: box } : s;
        }),
      }))
    );
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const normX = (e.clientX - rect.left) / rect.width;
    const normY = (e.clientY - rect.top) / rect.height;
    // Standard US Letter: 612 x 792 PDF points (origin bottom-left)
    const pdfX = Math.round(Math.max(20, Math.min(350, normX * 612 - 120)));
    const pdfY = Math.round(Math.max(20, Math.min(700, (1 - normY) * 792 - 36)));
    const currentBox: SignerBoxSpec = signers[activeCoordSignerIdx]?.box_json || {
      page: -1,
      x1: 36,
      y1: 120,
      x2: 280,
      y2: 192,
    };
    updateSignerBoxByFlatIdx(activeCoordSignerIdx, {
      page: currentBox.page,
      x1: pdfX,
      y1: pdfY,
      x2: pdfX + 240,
      y2: pdfY + 72,
    });
  };

  const handleCreateSubfolder = async () => {
    if (!newSubfolderName.trim()) return;
    setCreatingFolder(true);
    setErrorMsg(null);
    try {
      const created = await createVaultFolder(
        newSubfolderName.trim(),
        newSubfolderParentId || null
      );
      const updatedFolders = await listVaultFolders();
      setVaultFolders(updatedFolders);
      setTargetFolderId(created.id);
      setShowNewSubfolder(false);
      setNewSubfolderName("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "No se pudo crear la carpeta.");
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!pdfFile) {
      setErrorMsg("Selecciona un archivo PDF para iniciar la solicitud de firmas.");
      return;
    }
    if (!title.trim()) {
      setErrorMsg("Ingresa un título para la solicitud.");
      return;
    }
    for (const s of signers) {
      if (!s.signer_name.trim() || !s.signer_email.trim()) {
        setErrorMsg("Todos los firmantes deben tener nombre y correo electrónico.");
        return;
      }
      if (
        s.signature_method === "SIMPLE_SIGNATURE" &&
        (s.otp_channel === "WHATSAPP" || s.otp_channel === "SMS") &&
        !s.signer_phone?.trim()
      ) {
        setErrorMsg(`Ingresa el teléfono (+52...) para enviar OTP por ${s.otp_channel} a ${s.signer_name}.`);
        return;
      }
    }

    const inferredRoutingMode: "SEQUENTIAL" | "PARALLEL" | "HYBRID" =
      steps.length === 1 && steps[0].signers.length > 1 && steps[0].group_rule === "ALL"
        ? "PARALLEL"
        : steps.every((st) => st.signers.length === 1)
        ? "SEQUENTIAL"
        : "HYBRID";

    setSubmitting(true);
    try {
      const res = await createWorkflow(pdfFile, {
        title: title.trim(),
        document_type: documentType,
        risk_level: riskLevel,
        routing_mode: inferredRoutingMode,
        placement_mode: placementMode,
        expires_in_days: expiresInDays,
        target_vault_folder_id: targetFolderId || null,
        signers: signers.map((s) => ({
          ...s,
          expected_rfc: s.expected_rfc?.trim() ? s.expected_rfc.trim().toUpperCase() : null,
          box_json: placementMode === "MANUAL_COORDS" ? s.box_json : null,
        })),
      });
      setCreatedResult(res);
      await refreshWorkflows();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Error al crear la solicitud.");
    } finally {
      setSubmitting(false);
    }
  };

  const copyLink = async (url: string) => {
    await navigator.clipboard.writeText(url);
    setCopiedUrl(url);
    setTimeout(() => setCopiedUrl(null), 2000);
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <SiteHeader active="workflows" health={health} />

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl">
              Multifirma Empresarial
            </h1>
            <p className="mt-1 text-sm text-[#475569]">
              Orquesta flujos de firma secuenciales, paralelos o por grupo combinando e.firma (SAT) y Firma Electrónica Simple.
            </p>
          </div>
          {(user?.is_superadmin || user?.entitlements?.features?.multi_signer) && (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setTab("list");
                  setCreatedResult(null);
                }}
                className={`rounded-[10px] px-4 py-2 text-sm font-semibold transition ${
                  tab === "list"
                    ? "bg-[#0F172A] text-white"
                    : "border border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC]"
                }`}
              >
                Solicitudes ({workflows.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab("create");
                  setCreatedResult(null);
                }}
                className={`rounded-[10px] px-4 py-2 text-sm font-semibold transition ${
                  tab === "create"
                    ? "bg-[#0284C7] text-white"
                    : "bg-[#0284C7]/10 text-[#0284C7] hover:bg-[#0284C7]/20"
                }`}
              >
                + Nueva solicitud
              </button>
            </div>
          )}
        </div>

        {user?.entitlements &&
          !user.is_superadmin &&
          user.entitlements.max_signatures_per_month > 0 &&
          user.entitlements.signatures_this_month >=
            user.entitlements.max_signatures_per_month &&
          (user.entitlements.credit_balance_mxn ?? 0) <
            (user.entitlements.overage_price_mxn ?? 35) && (
            <div className="mb-6 rounded-[12px] border border-[#FCA5A5] bg-[#FEF2F2] px-4 py-3 text-xs text-[#DC2626]">
              <strong>Aviso de saldo agotado:</strong> Alcanzaste las{" "}
              {user.entitlements.max_signatures_per_month} firmas incluidas este mes y el saldo actual ($
              {(user.entitlements.credit_balance_mxn ?? 0).toFixed(2)} MXN) no alcanza para cubrir firmas adicionales ($
              {(user.entitlements.overage_price_mxn ?? 35).toFixed(2)} MXN/firma). Tus firmantes no podrán completar nuevas firmas hasta recargar saldo.
            </div>
          )}

        {loadingAuth ? (
          <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-8 text-center text-sm text-[#64748B]">
            Cargando sesión y permisos...
          </div>
        ) : !user ? (
          <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-8 text-center">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              Inicia sesión para gestionar flujos de multifirma
            </h2>
            <p className="mt-2 text-sm text-[#475569]">
              Si recibiste un enlace de firma externo, ábrelo directamente desde tu correo sin necesidad de crear cuenta.
            </p>
            <Link
              href="/login"
              className="mt-5 inline-block rounded-[10px] bg-[#0F172A] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1E293B]"
            >
              Ir a Iniciar Sesión
            </Link>
          </div>
        ) : !(user.is_superadmin || user.entitlements?.features?.multi_signer) ? (
          <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-8">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              Función exclusiva de planes Pro y Empresarial
            </h2>
            <p className="mt-2 text-sm text-[#475569]">
              Tu plan actual (<span className="font-semibold">{user.entitlements?.display_name || user.plan || "Gratuito"}</span>) solo permite firma individual. Actualiza a Pro o Empresarial para lanzar solicitudes multi-firmante con archivo automático en Expedientes.
            </p>
            <Link
              href="/dashboard"
              className="mt-5 inline-block rounded-[10px] bg-[#0284C7] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#0369A1]"
            >
              Ver mi plan en Mi Panel
            </Link>
          </div>
        ) : tab === "create" ? (
          createdResult ? (
            <div className="rounded-[12px] border border-[#6EE7B7] bg-white p-6 shadow-sm">
              <div className="flex items-center gap-2 text-[#059669]">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#ECFDF5] font-bold">
                  ✓
                </span>
                <h2 className="font-display text-lg font-bold">
                  Solicitud lanzada: {createdResult.workflow.title}
                </h2>
              </div>
              <p className="mt-2 text-sm text-[#475569]">
                Se enviaron las notificaciones por correo a los firmantes con turno activo. También puedes compartir sus enlaces únicos directamente:
              </p>
              <div className="mt-4 space-y-2.5">
                {createdResult.active_links.map((item) => (
                  <div
                    key={item.sign_url}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-3"
                  >
                    <div>
                      <div className="text-xs font-semibold text-[#0F172A]">{item.signer_email}</div>
                      <div className="font-mono text-xs text-[#0284C7] break-all">{item.sign_url}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyLink(item.sign_url)}
                      className="rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9]"
                    >
                      {copiedUrl === item.sign_url ? "Copiado" : "Copiar enlace"}
                    </button>
                  </div>
                ))}
              </div>
              <div className="mt-6 flex gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setCreatedResult(null);
                    setTab("list");
                  }}
                  className="rounded-[10px] bg-[#0F172A] px-4 py-2 text-sm font-semibold text-white"
                >
                  Ver todas las solicitudes
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreatedResult(null);
                    setTitle("");
                    setPdfFile(null);
                  }}
                  className="rounded-[10px] border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-semibold text-[#334155]"
                >
                  Crear otra solicitud
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-6">
              {errorMsg && (
                <div className="rounded-[10px] border border-[#FCA5A5] bg-[#FEF2F2] px-4 py-3 text-sm text-[#DC2626]">
                  {errorMsg}
                </div>
              )}

              {/* 1. Datos generales y PDF */}
              <section className="rounded-[12px] border border-[#CBD5E1] bg-white p-6">
                <h2 className="font-display text-base font-bold text-[#0F172A]">
                  1. Documento y Configuración General
                </h2>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-[#334155]">
                      Título de la solicitud *
                    </label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="Ej. Contrato de Servicios TechCorp 2026"
                      className="mt-1.5 w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-sm outline-none focus:border-[#0284C7]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#334155]">
                      Tipo de documento (Matriz de Riesgo)
                    </label>
                    <select
                      value={riskCategory}
                      onChange={(e) => {
                        const cat = e.target.value as DocRiskCategory;
                        setRiskCategory(cat);
                        const found = DOC_RISK_CATEGORIES.find((c) => c.value === cat);
                        if (found) setDocumentType(found.workflowType);
                      }}
                      className="mt-1.5 w-full rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-2 text-sm outline-none focus:border-[#0284C7]"
                    >
                      {DOC_RISK_CATEGORIES.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-[#334155]">
                      Nivel de riesgo del documento
                    </label>
                    <div className="mt-1.5 grid gap-2 sm:grid-cols-3">
                      {RISK_LEVELS.map((r) => (
                        <button
                          key={r.value}
                          type="button"
                          onClick={() => setRiskLevel(r.value)}
                          className={`rounded-[10px] border px-3 py-2 text-left transition ${
                            riskLevel === r.value
                              ? "border-[#0284C7] bg-[#E0F2FE] text-[#0284C7]"
                              : "border-[#CBD5E1] bg-[#F8FAFC] text-[#334155]"
                          }`}
                        >
                          <div className="text-xs font-bold">{r.label}</div>
                          <div className="text-[11px] opacity-85">{r.desc}</div>
                        </button>
                      ))}
                    </div>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF] p-3 text-xs">
                      <div>
                        <strong className="text-[#0369A1]">Recomendación: {riskRec.headline}</strong>
                        <div className="text-[11px] text-[#334155]">{riskRec.legalNote}</div>
                      </div>
                      {riskRec.suggestedWitnesses > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const offset = signers.length;
                            const newSigners = Array.from(
                              { length: riskRec.suggestedWitnesses },
                              (_, idx) => ({
                                signer_name: `${riskRec.witnessLabel} ${idx + 1}`,
                                signer_email: "",
                                expected_rfc: "",
                                signature_method: riskRec.recommendedMethod,
                                box_json: nextDefaultBox(offset + idx),
                              })
                            );
                            setSteps((prev) => [
                              ...prev,
                              { group_rule: "ALL", signers: newSigners },
                            ]);
                          }}
                          className="rounded-[8px] bg-[#0284C7] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0369A1]"
                        >
                          + Agregar {riskRec.suggestedWitnesses} {riskRec.witnessLabel}(s) sugeridos
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-[#334155]">
                      Archivo PDF a firmar *
                    </label>
                    <input
                      type="file"
                      accept="application/pdf"
                      onChange={(e) => setPdfFile(e.target.files?.[0] || null)}
                      className="mt-1.5 w-full rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-1.5 text-sm"
                    />
                  </div>
                </div>

                {/* Vigencia abierta con presets */}
                <div className="mt-5 border-t border-[#E2E8F0] pt-4">
                  <label className="block text-xs font-semibold text-[#334155]">
                    Vigencia de la solicitud
                  </label>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {EXPIRATION_PRESETS.map((p) => {
                      const activePreset = expiresInDays === p.days;
                      return (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => {
                            setExpiresInDays(p.days);
                            setCustomDays(p.days !== null ? String(p.days) : "");
                          }}
                          className={`rounded-[10px] border px-3 py-1.5 text-xs font-semibold transition ${
                            activePreset
                              ? "border-[#0284C7] bg-[#E0F2FE] text-[#0284C7]"
                              : "border-[#CBD5E1] bg-white text-[#475569] hover:bg-[#F8FAFC]"
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                    <div className="flex items-center gap-1.5 pl-2">
                      <span className="text-xs text-[#64748B]">Personalizado (días):</span>
                      <input
                        type="number"
                        min={1}
                        max={365}
                        value={customDays}
                        onChange={(e) => {
                          setCustomDays(e.target.value);
                          const n = parseInt(e.target.value, 10);
                          setExpiresInDays(Number.isFinite(n) && n > 0 ? n : null);
                        }}
                        className="w-20 rounded-[10px] border border-[#CBD5E1] px-2.5 py-1 text-xs outline-none focus:border-[#0284C7]"
                        placeholder="Ej. 45"
                      />
                    </div>
                  </div>
                </div>

                {/* Carpeta destino en Expedientes (si el plan incluye Vault) */}
                {(user.is_superadmin || user.entitlements?.features?.vault_access) && (
                  <div className="mt-5 border-t border-[#E2E8F0] pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="block text-xs font-semibold text-[#334155]">
                        Carpeta destino en Expedientes (archivo automático al completarse)
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowNewSubfolder(!showNewSubfolder)}
                        className="text-xs font-semibold text-[#0284C7] hover:underline"
                      >
                        {showNewSubfolder ? "Cancelar nueva carpeta" : "+ Crear subcarpeta conforme a reglas"}
                      </button>
                    </div>
                    <select
                      value={targetFolderId}
                      onChange={(e) => setTargetFolderId(e.target.value)}
                      className="mt-1.5 w-full rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-2 text-sm outline-none focus:border-[#0284C7]"
                    >
                      <option value="">-- No archivar automáticamente en Expedientes --</option>
                      {vaultFolders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.full_path}
                        </option>
                      ))}
                    </select>

                    {showNewSubfolder && (
                      <div className="mt-3 grid gap-3 rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-3 sm:grid-cols-3">
                        <select
                          value={newSubfolderParentId}
                          onChange={(e) => setNewSubfolderParentId(e.target.value)}
                          className="rounded-[10px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                        >
                          <option value="">Raíz (Nivel 1)</option>
                          {vaultFolders.map((f) => (
                            <option key={f.id} value={f.id}>
                              Dentro de: {f.full_path}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={newSubfolderName}
                          onChange={(e) => setNewSubfolderName(e.target.value)}
                          placeholder="Nombre (según nomenclatura)"
                          className="rounded-[10px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          disabled={creatingFolder}
                          onClick={handleCreateSubfolder}
                          className="rounded-[10px] bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E293B] disabled:opacity-50"
                        >
                          {creatingFolder ? "Creando..." : "Crear y seleccionar"}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* 2. Posición de firmas */}
              <section className="rounded-[12px] border border-[#CBD5E1] bg-white p-6">
                <h2 className="font-display text-base font-bold text-[#0F172A]">
                  2. Posición de Sellos y Firmas en el PDF
                </h2>
                <div className="mt-3 flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => setPlacementMode("AUTO_GRID")}
                    className={`rounded-[10px] border px-4 py-2 text-xs font-semibold transition ${
                      placementMode === "AUTO_GRID"
                        ? "border-[#0284C7] bg-[#E0F2FE] text-[#0284C7]"
                        : "border-[#CBD5E1] bg-white text-[#475569]"
                    }`}
                  >
                    Cuadrícula automática (Recomendado)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlacementMode("MANUAL_COORDS")}
                    className={`rounded-[10px] border px-4 py-2 text-xs font-semibold transition ${
                      placementMode === "MANUAL_COORDS"
                        ? "border-[#0284C7] bg-[#E0F2FE] text-[#0284C7]"
                        : "border-[#CBD5E1] bg-white text-[#475569]"
                    }`}
                  >
                    Coordenadas manuales en hoja
                  </button>
                </div>

                {placementMode === "MANUAL_COORDS" && (
                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    <div>
                      <p className="text-xs text-[#475569]">
                        Selecciona el firmante y haz clic en la hoja simulada (612×792 pt) para fijar la esquina inferior izquierda de su sello:
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {signers.map((s, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setActiveCoordSignerIdx(idx)}
                            className={`rounded-[8px] border px-2.5 py-1 text-xs font-semibold ${
                              activeCoordSignerIdx === idx
                                ? "border-[#0284C7] bg-[#0284C7] text-white"
                                : "border-[#CBD5E1] bg-[#F8FAFC] text-[#334155]"
                            }`}
                          >
                            #{idx + 1} {s.signer_name || "Firmante"}
                          </button>
                        ))}
                      </div>
                      <div className="mt-3 space-y-1 text-xs font-mono text-[#475569]">
                        {signers.map((s, idx) => (
                          <div key={idx}>
                            #{idx + 1}: pág {s.box_json?.page === -1 ? "última" : (s.box_json?.page ?? 0) + 1} ·
                            ({s.box_json?.x1 ?? 36}, {s.box_json?.y1 ?? 120})
                          </div>
                        ))}
                      </div>
                    </div>

                    <div
                      onClick={handleCanvasClick}
                      className="relative mx-auto h-72 w-56 cursor-crosshair rounded-[8px] border-2 border-dashed border-[#94A3B8] bg-[#F8FAFC] shadow-inner"
                      title="Haz clic para ubicar el sello del firmante seleccionado"
                    >
                      <span className="absolute top-2 left-2 text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                        Hoja PDF (Última pág.)
                      </span>
                      {signers.map((s, idx) => {
                        const b = s.box_json || { page: -1, x1: 36, y1: 120, x2: 276, y2: 192 };
                        const leftPct = (b.x1 / 612) * 100;
                        const topPct = (1 - b.y2 / 792) * 100;
                        const widthPct = ((b.x2 - b.x1) / 612) * 100;
                        const heightPct = ((b.y2 - b.y1) / 792) * 100;
                        return (
                          <div
                            key={idx}
                            style={{
                              left: `${leftPct}%`,
                              top: `${topPct}%`,
                              width: `${widthPct}%`,
                              height: `${heightPct}%`,
                            }}
                            className={`absolute flex items-center justify-center rounded border text-[9px] font-bold ${
                              activeCoordSignerIdx === idx
                                ? "border-[#0284C7] bg-[#E0F2FE]/90 text-[#0284C7]"
                                : "border-[#64748B] bg-white/90 text-[#334155]"
                            }`}
                          >
                            #{idx + 1}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>

              {/* 3. Pasos y Firmantes (Y / O) */}
              <section className="rounded-[12px] border border-[#CBD5E1] bg-white p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-base font-bold text-[#0F172A]">
                      3. Secuencia de Pasos y Firmantes
                    </h2>
                    <p className="mt-0.5 text-xs text-[#64748B]">
                      Los pasos se ejecutan en orden (Paso 1 → Paso 2...). Si agregas varios firmantes en un mismo paso, elige si deben firmar todos (Y / AND) o basta con uno (O / OR).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={addStep}
                    className="rounded-[10px] border border-[#0284C7] bg-[#E0F2FE] px-3 py-1.5 text-xs font-semibold text-[#0284C7] hover:bg-[#BAE6FD]"
                  >
                    + Agregar Paso {steps.length + 1}
                  </button>
                </div>

                <div className="mt-4 space-y-4">
                  {steps.map((step, stepIdx) => (
                    <div
                      key={stepIdx}
                      draggable={steps.length > 1}
                      onDragStart={(e) => {
                        setDraggedStepIdx(stepIdx);
                        e.dataTransfer.effectAllowed = "move";
                      }}
                      onDragOver={(e) => {
                        if (draggedStepIdx === null) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        if (dragOverStepIdx !== stepIdx) {
                          setDragOverStepIdx(stepIdx);
                        }
                      }}
                      onDragLeave={() => {
                        if (dragOverStepIdx === stepIdx) setDragOverStepIdx(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (draggedStepIdx !== null && draggedStepIdx !== stepIdx) {
                          moveStep(draggedStepIdx, stepIdx);
                        }
                        setDraggedStepIdx(null);
                        setDragOverStepIdx(null);
                      }}
                      onDragEnd={() => {
                        setDraggedStepIdx(null);
                        setDragOverStepIdx(null);
                      }}
                      className={`rounded-[12px] border bg-[#F8FAFC] p-4 transition ${
                        draggedStepIdx === stepIdx
                          ? "border-[#0284C7] opacity-60"
                          : dragOverStepIdx === stepIdx
                          ? "border-[#0284C7] ring-2 ring-[#BAE6FD]"
                          : "border-[#CBD5E1]"
                      }`}
                    >
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-2.5">
                        <div className="flex flex-wrap items-center gap-2.5">
                          {steps.length > 1 && (
                            <span
                              title="Arrastra para reordenar este paso"
                              className="cursor-grab select-none rounded px-1 py-0.5 text-sm font-bold text-[#94A3B8] hover:bg-[#E2E8F0] hover:text-[#475569]"
                            >
                              ⋮⋮
                            </span>
                          )}
                          <span className="inline-flex items-center rounded-full bg-[#0F172A] px-3 py-0.5 text-xs font-bold text-white">
                            Paso {stepIdx + 1}
                          </span>
                          {steps.length > 1 && (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={stepIdx === 0}
                                onClick={() => moveStep(stepIdx, stepIdx - 1)}
                                title="Subir paso"
                                className="rounded-[6px] border border-[#CBD5E1] bg-white px-2 py-0.5 text-xs font-bold text-[#334155] hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                disabled={stepIdx === steps.length - 1}
                                onClick={() => moveStep(stepIdx, stepIdx + 1)}
                                title="Bajar paso"
                                className="rounded-[6px] border border-[#CBD5E1] bg-white px-2 py-0.5 text-xs font-bold text-[#334155] hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                ↓
                              </button>
                            </div>
                          )}
                          {step.signers.length > 1 ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-semibold text-[#475569]">
                                Regla del paso:
                              </span>
                              <button
                                type="button"
                                onClick={() => setStepRule(stepIdx, "ALL")}
                                className={`rounded-[8px] border px-2.5 py-1 text-xs font-semibold transition ${
                                  step.group_rule === "ALL"
                                    ? "border-[#0284C7] bg-[#E0F2FE] text-[#0284C7]"
                                    : "border-[#CBD5E1] bg-white text-[#475569] hover:bg-[#F1F5F9]"
                                }`}
                              >
                                Y (AND) — Todos deben firmar
                              </button>
                              <button
                                type="button"
                                onClick={() => setStepRule(stepIdx, "ANY_ONE")}
                                className={`rounded-[8px] border px-2.5 py-1 text-xs font-semibold transition ${
                                  step.group_rule === "ANY_ONE"
                                    ? "border-[#0284C7] bg-[#E0F2FE] text-[#0284C7]"
                                    : "border-[#CBD5E1] bg-white text-[#475569] hover:bg-[#F1F5F9]"
                                }`}
                              >
                                O (OR) — Basta con uno
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-[#64748B]">
                              1 firmante en este paso
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => addSignerToStep(stepIdx)}
                            className="rounded-[8px] border border-[#0284C7] bg-white px-2.5 py-1 text-xs font-semibold text-[#0284C7] hover:bg-[#E0F2FE]"
                          >
                            + Agregar firmante a este paso
                          </button>
                          {steps.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeStep(stepIdx)}
                              className="rounded-[8px] border border-[#FCA5A5] bg-white px-2.5 py-1 text-xs font-semibold text-[#DC2626] hover:bg-[#FEF2F2]"
                            >
                              Eliminar paso
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="space-y-2.5">
                        {step.signers.map((s, signerIdx) => (
                          <div
                            key={signerIdx}
                            className="grid gap-3 rounded-[10px] border border-[#E2E8F0] bg-white p-3 sm:grid-cols-12"
                          >
                            <div className="sm:col-span-3">
                              <label className="block text-[11px] font-semibold text-[#475569]">
                                Nombre completo *
                              </label>
                              <input
                                type="text"
                                value={s.signer_name}
                                onChange={(e) =>
                                  updateSignerInStep(stepIdx, signerIdx, {
                                    signer_name: e.target.value,
                                  })
                                }
                                placeholder="Ej. Ana López"
                                className="mt-1 w-full rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                              />
                            </div>
                            <div className="sm:col-span-3">
                              <label className="block text-[11px] font-semibold text-[#475569]">
                                Correo electrónico *
                              </label>
                              <input
                                type="email"
                                value={s.signer_email}
                                onChange={(e) =>
                                  updateSignerInStep(stepIdx, signerIdx, {
                                    signer_email: e.target.value,
                                  })
                                }
                                placeholder="ana@empresa.mx"
                                className="mt-1 w-full rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                              />
                              {isGenericEmail(s.signer_email) && (
                                <div className="mt-1.5 rounded bg-[#FFFBEB] p-1.5 text-[10px] text-[#92400E]">
                                  <span>⚠️ Correo genérico detectado.</span>
                                  {s.signature_method === "SIMPLE_SIGNATURE" &&
                                    (s.otp_channel || "EMAIL") === "EMAIL" && (
                                      <div className="mt-1 flex flex-wrap gap-1">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            updateSignerInStep(stepIdx, signerIdx, {
                                              otp_channel: "WHATSAPP",
                                            })
                                          }
                                          className="rounded bg-[#059669] px-1.5 py-0.5 font-semibold text-white"
                                        >
                                          Usar WhatsApp
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            updateSignerInStep(stepIdx, signerIdx, {
                                              otp_channel: "SMS",
                                            })
                                          }
                                          className="rounded bg-[#0284C7] px-1.5 py-0.5 font-semibold text-white"
                                        >
                                          Usar SMS
                                        </button>
                                      </div>
                                    )}
                                </div>
                              )}
                            </div>
                            <div className="sm:col-span-3">
                              <label className="block text-[11px] font-semibold text-[#475569]">
                                Método de firma
                              </label>
                              <select
                                value={s.signature_method}
                                onChange={(e) =>
                                  updateSignerInStep(stepIdx, signerIdx, {
                                    signature_method: e.target.value as
                                      | "EFIRMA_SAT"
                                      | "SIMPLE_SIGNATURE"
                                      | "SIMPLE_KYC",
                                  })
                                }
                                className="mt-1 w-full rounded-[8px] border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs"
                              >
                                <option value="EFIRMA_SAT">e.firma (SAT)</option>
                                <option value="SIMPLE_SIGNATURE">
                                  Firma Simple (OTP + Trazo)
                                </option>
                                <option value="SIMPLE_KYC">
                                  Firma Simple (OTP) + INE / Licencia + Selfie
                                </option>
                              </select>
                            </div>
                            <div className="sm:col-span-2">
                              {s.signature_method === "EFIRMA_SAT" ? (
                                <>
                                  <label className="block text-[11px] font-semibold text-[#475569]">
                                    RFC esperado (opc.)
                                  </label>
                                  <input
                                    type="text"
                                    value={s.expected_rfc || ""}
                                    onChange={(e) =>
                                      updateSignerInStep(stepIdx, signerIdx, {
                                        expected_rfc: e.target.value,
                                      })
                                    }
                                    placeholder="Opcional"
                                    className="mt-1 w-full rounded-[8px] border border-[#CBD5E1] bg-white px-2 py-1.5 font-mono text-xs uppercase"
                                  />
                                </>
                              ) : (
                                <>
                                  <label className="block text-[11px] font-semibold text-[#475569]">
                                    Canal OTP
                                  </label>
                                  <select
                                    value={s.otp_channel || "EMAIL"}
                                    onChange={(e) =>
                                      updateSignerInStep(stepIdx, signerIdx, {
                                        otp_channel: e.target.value as
                                          | "EMAIL"
                                          | "WHATSAPP"
                                          | "SMS",
                                      })
                                    }
                                    className="mt-1 w-full rounded-[8px] border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs"
                                  >
                                    <option value="EMAIL">Correo (defecto)</option>
                                    <option value="WHATSAPP">WhatsApp (+52)</option>
                                    <option value="SMS">SMS (+52)</option>
                                  </select>
                                  {(s.otp_channel === "WHATSAPP" || s.otp_channel === "SMS") && (
                                    <input
                                      type="tel"
                                      value={s.signer_phone || ""}
                                      onChange={(e) =>
                                        updateSignerInStep(stepIdx, signerIdx, {
                                          signer_phone: e.target.value,
                                        })
                                      }
                                      placeholder="+525512345678 *"
                                      className="mt-1.5 w-full rounded-[8px] border border-[#0284C7] bg-white px-2 py-1 font-mono text-xs"
                                    />
                                  )}
                                </>
                              )}
                            </div>
                            <div className="flex items-end justify-end sm:col-span-1">
                              {(step.signers.length > 1 || steps.length > 1) && (
                                <button
                                  type="button"
                                  onClick={() => removeSignerFromStep(stepIdx, signerIdx)}
                                  className="rounded-[8px] border border-[#FCA5A5] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#DC2626] hover:bg-[#FEF2F2]"
                                >
                                  Quitar
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setTab("list")}
                  className="rounded-[10px] border border-[#CBD5E1] bg-white px-5 py-2.5 text-sm font-semibold text-[#334155]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-[10px] bg-[#0F172A] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#1E293B] disabled:opacity-50"
                >
                  {submitting ? "Lanzando solicitud..." : "Enviar solicitud de firmas"}
                </button>
              </div>
            </form>
          )
        ) : (
          <div className="space-y-4">
            {loadingWorkflows ? (
              <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-8 text-center text-sm text-[#64748B]">
                Cargando solicitudes...
              </div>
            ) : workflows.length === 0 ? (
              <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-10 text-center">
                <p className="text-sm text-[#475569]">
                  Aún no has creado solicitudes de multifirma en este espacio de trabajo.
                </p>
                <button
                  type="button"
                  onClick={() => setTab("create")}
                  className="mt-4 rounded-[10px] bg-[#0284C7] px-5 py-2 text-sm font-semibold text-white"
                >
                  + Crear primera solicitud
                </button>
              </div>
            ) : (
              workflows.map((wf) => {
                const badge = STATUS_BADGES[wf.status] || STATUS_BADGES.IN_PROGRESS;
                const signedCount = wf.signers.filter((s) => s.status === "SIGNED").length;
                return (
                  <div
                    key={wf.id}
                    className="rounded-[12px] border border-[#CBD5E1] bg-white p-5 transition hover:border-[#94A3B8]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-display text-base font-bold text-[#0F172A]">
                            {wf.title}
                          </h3>
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                          <span className="rounded-full bg-[#F1F5F9] px-2.5 py-0.5 text-[11px] font-medium text-[#475569]">
                            {wf.routing_mode}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-[#64748B]">
                          Tipo: {wf.document_type} · Avance: {signedCount}/{wf.signers.length} firmantes ·
                          Creado: {new Date(wf.created_at).toLocaleDateString("es-MX")}
                          {wf.expires_at && ` · Vence: ${new Date(wf.expires_at).toLocaleDateString("es-MX")}`}
                        </p>
                      </div>
                      <a
                        href={getWorkflowPdfUrl(wf.id)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#E2E8F0]"
                      >
                        Descargar PDF actual
                      </a>
                    </div>

                    <div className="mt-4 flex flex-wrap gap-2">
                      {wf.signers.map((s) => {
                        const sb = SIGNER_STATUS_BADGES[s.status] || SIGNER_STATUS_BADGES.WAITING;
                        return (
                          <div
                            key={s.id}
                            className="flex items-center gap-2 rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-xs"
                          >
                            <span className="font-mono text-[10px] text-[#64748B]">P{s.step_order}</span>
                            <span className="font-semibold text-[#0F172A]">{s.signer_name}</span>
                            <span className="text-[10px] text-[#64748B]">
                              ({s.signature_method === "EFIRMA_SAT" ? "e.firma" : "Simple"})
                            </span>
                            <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${sb.cls}`}>
                              {sb.label}
                            </span>
                            {s.signer_ip && (
                              <span
                                title={s.signer_user_agent || ""}
                                className="font-mono text-[10px] text-[#64748B]"
                              >
                                · IP {s.signer_ip}
                              </span>
                            )}
                            {(wf.status === "PENDING" || wf.status === "IN_PROGRESS") &&
                              (s.status === "PENDING" || s.status === "WAITING") && (
                                <div className="flex items-center gap-1.5 pl-1">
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
                                    className="rounded border border-[#0284C7] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#0284C7] hover:bg-[#E0F2FE]/50"
                                  >
                                    Reenviar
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
                                    className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
                                  >
                                    Copiar liga
                                  </button>
                                </div>
                              )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </main>
    </div>
  );
}
