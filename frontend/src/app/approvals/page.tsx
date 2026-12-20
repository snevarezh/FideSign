"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import {
  ApprovalCreateResponse,
  ApprovalItem,
  checkBackendHealth,
  createInternalApproval,
  getApprovalProof,
  getCurrentSession,
  HealthStatus,
  listInternalApprovals,
  UserSession,
} from "@/lib/api";

interface StepDraft {
  group_rule: "ALL" | "ANY_ONE";
  approvers: {
    approver_name: string;
    approver_email: string;
    auth_method: "INTERNAL_CA" | "EFIRMA_SAT";
  }[];
}

export default function ApprovalsPage() {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [user, setUser] = useState<UserSession | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);

  const [tab, setTab] = useState<"list" | "create">("list");
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);

  // Create form
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("COMPRAS");
  const [externalRef, setExternalRef] = useState("");
  const [callbackUrl, setCallbackUrl] = useState("");
  const [expiresInDays, setExpiresInDays] = useState<number | null>(7);
  const [fields, setFields] = useState<{ key: string; value: string }[]>([
    { key: "concepto", value: "" },
    { key: "monto_mxn", value: "" },
  ]);
  const [steps, setSteps] = useState<StepDraft[]>([
    {
      group_rule: "ALL",
      approvers: [{ approver_name: "", approver_email: "", auth_method: "INTERNAL_CA" }],
    },
  ]);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [createdRes, setCreatedRes] = useState<ApprovalCreateResponse | null>(null);
  const [proofModal, setProofModal] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    checkBackendHealth().then(setHealth).catch(() => null);
    getCurrentSession()
      .then(async (u) => {
        setUser(u);
        if (u) {
          setLoadingList(true);
          setApprovals(await listInternalApprovals());
          setLoadingList(false);
        }
      })
      .finally(() => setLoadingAuth(false));
  }, []);

  const addField = () => setFields([...fields, { key: "", value: "" }]);
  const removeField = (idx: number) => {
    if (fields.length <= 1) return;
    setFields(fields.filter((_, i) => i !== idx));
  };

  const addStep = () =>
    setSteps([
      ...steps,
      {
        group_rule: "ALL",
        approvers: [{ approver_name: "", approver_email: "", auth_method: "INTERNAL_CA" }],
      },
    ]);

  const addApproverToStep = (stepIdx: number) => {
    setSteps((prev) =>
      prev.map((st, i) =>
        i === stepIdx
          ? {
              ...st,
              approvers: [
                ...st.approvers,
                { approver_name: "", approver_email: "", auth_method: "INTERNAL_CA" },
              ],
            }
          : st
      )
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!title.trim()) {
      setErrorMsg("Ingresa un título para la solicitud.");
      return;
    }
    const payloadObj: Record<string, string> = {};
    for (const f of fields) {
      if (f.key.trim()) payloadObj[f.key.trim()] = f.value;
    }
    if (Object.keys(payloadObj).length === 0) {
      setErrorMsg("Agrega al menos un campo de datos para aprobar.");
      return;
    }
    const flatSteps = steps.flatMap((st, sIdx) =>
      st.approvers.map((a) => ({
        step_order: sIdx + 1,
        group_rule: st.approvers.length > 1 ? st.group_rule : ("ALL" as const),
        approver_name: a.approver_name,
        approver_email: a.approver_email,
        auth_method: a.auth_method,
      }))
    );
    for (const st of flatSteps) {
      if (!st.approver_name.trim() || !st.approver_email.trim()) {
        setErrorMsg("Todos los aprobadores deben tener nombre y correo.");
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await createInternalApproval({
        title: title.trim(),
        category,
        external_ref: externalRef.trim() || null,
        callback_url: callbackUrl.trim() || null,
        expires_in_days: expiresInDays,
        payload_json: payloadObj,
        steps: flatSteps,
      });
      setCreatedRes(res);
      setApprovals(await listInternalApprovals());
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Error al crear aprobación.");
    } finally {
      setSubmitting(false);
    }
  };

  const openProof = async (approvalId: string) => {
    try {
      const data = await getApprovalProof(approvalId);
      setProofModal(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "No se pudo cargar la prueba.");
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <SiteHeader active="approvals" health={health} />

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl">
              Aprobaciones Internas (Sin PDF / CA Interna)
            </h1>
            <p className="mt-1 text-sm text-[#475569]">
              Autoriza órdenes de compra, gastos o procesos internos firmando datos estructurados (JSON) con la CA interna de tu organización o incrustando el widget en tu ERP.
            </p>
          </div>
          {user && (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setTab("list");
                  setCreatedRes(null);
                }}
                className={`rounded-[10px] px-4 py-2 text-sm font-semibold ${
                  tab === "list"
                    ? "bg-[#0F172A] text-white"
                    : "border border-[#CBD5E1] bg-white text-[#334155]"
                }`}
              >
                Solicitudes ({approvals.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab("create");
                  setCreatedRes(null);
                }}
                className={`rounded-[10px] px-4 py-2 text-sm font-semibold ${
                  tab === "create"
                    ? "bg-[#0284C7] text-white"
                    : "bg-[#0284C7]/10 text-[#0284C7]"
                }`}
              >
                + Nueva aprobación
              </button>
            </div>
          )}
        </div>

        {loadingAuth ? (
          <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-8 text-center text-sm text-[#64748B]">
            Cargando...
          </div>
        ) : !user ? (
          <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-8 text-center">
            <h2 className="font-display text-lg font-bold">Inicia sesión para gestionar aprobaciones</h2>
            <Link
              href="/login"
              className="mt-4 inline-block rounded-[10px] bg-[#0F172A] px-5 py-2 text-sm font-semibold text-white"
            >
              Iniciar sesión
            </Link>
          </div>
        ) : tab === "create" ? (
          createdRes ? (
            <div className="rounded-[12px] border border-[#6EE7B7] bg-white p-6">
              <h2 className="font-display text-lg font-bold text-[#059669]">
                ✓ Aprobación creada: {createdRes.approval.title}
              </h2>
              <p className="mt-1 font-mono text-xs text-[#475569]">
                SHA-256 canónico: {createdRes.approval.payload_sha256}
              </p>
              <div className="mt-4 space-y-3">
                {createdRes.active_links.map((l) => (
                  <div
                    key={l.approve_url}
                    className="rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-3 text-xs"
                  >
                    <div className="font-semibold text-[#0F172A]">{l.approver_email}</div>
                    <div className="mt-1">
                      Portal directo:{" "}
                      <a href={l.approve_url} className="font-mono text-[#0284C7] underline" target="_blank" rel="noreferrer">
                        {l.approve_url}
                      </a>
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-[#475569]">
                      Embed iframe: {`<iframe src="${l.embed_url}" width="100%" height="460" />`}
                    </div>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  setCreatedRes(null);
                  setTab("list");
                }}
                className="mt-5 rounded-[10px] bg-[#0F172A] px-4 py-2 text-sm font-semibold text-white"
              >
                Volver al listado
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-6">
              {errorMsg && (
                <div className="rounded-[10px] border border-[#FCA5A5] bg-[#FEF2F2] p-3 text-xs text-[#DC2626]">
                  {errorMsg}
                </div>
              )}

              <section className="rounded-[12px] border border-[#CBD5E1] bg-white p-6">
                <h2 className="font-display text-base font-bold">1. Operación y Datos (Payload JSON)</h2>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-[#334155]">Título *</label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="Ej. Orden de Compra #OC-2026-089"
                      className="mt-1 w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#334155]">Categoría</label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="mt-1 w-full rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-2 text-sm"
                    >
                      <option value="COMPRAS">Compras / Órdenes</option>
                      <option value="GASTOS">Reembolsos / Gastos</option>
                      <option value="RH">Recursos Humanos</option>
                      <option value="LEGAL">Legal / Cumplimiento</option>
                      <option value="GENERAL">General</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#334155]">
                      Referencia externa (ID ERP/CRM opcional)
                    </label>
                    <input
                      type="text"
                      value={externalRef}
                      onChange={(e) => setExternalRef(e.target.value)}
                      placeholder="Ej. ERP-OC-8891"
                      className="mt-1 w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#334155]">
                      Webhook Callback URL (opcional)
                    </label>
                    <input
                      type="url"
                      value={callbackUrl}
                      onChange={(e) => setCallbackUrl(e.target.value)}
                      placeholder="https://erp.tuempresa.mx/webhooks/fidesign"
                      className="mt-1 w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <div className="mt-5 border-t border-[#E2E8F0] pt-4">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-[#334155]">
                      Campos estructurados a firmar (se genera hash SHA-256 canónico)
                    </label>
                    <button
                      type="button"
                      onClick={addField}
                      className="text-xs font-semibold text-[#0284C7] hover:underline"
                    >
                      + Agregar campo
                    </button>
                  </div>
                  <div className="mt-2 space-y-2">
                    {fields.map((f, idx) => (
                      <div key={idx} className="flex gap-2">
                        <input
                          type="text"
                          value={f.key}
                          onChange={(e) =>
                            setFields(fields.map((it, i) => (i === idx ? { ...it, key: e.target.value } : it)))
                          }
                          placeholder="Campo (ej. proveedor)"
                          className="w-1/3 rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 font-mono text-xs"
                        />
                        <input
                          type="text"
                          value={f.value}
                          onChange={(e) =>
                            setFields(fields.map((it, i) => (i === idx ? { ...it, value: e.target.value } : it)))
                          }
                          placeholder="Valor (ej. Aceros del Norte SA)"
                          className="flex-1 rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
                        />
                        {fields.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeField(idx)}
                            className="rounded-[8px] border border-[#FCA5A5] px-2.5 text-xs text-[#DC2626]"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              <section className="rounded-[12px] border border-[#CBD5E1] bg-white p-6">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-bold">2. Pasos de Aprobación (Y / O)</h2>
                  <button
                    type="button"
                    onClick={addStep}
                    className="rounded-[10px] border border-[#0284C7] bg-[#E0F2FE] px-3 py-1.5 text-xs font-semibold text-[#0284C7]"
                  >
                    + Agregar Paso {steps.length + 1}
                  </button>
                </div>

                <div className="mt-4 space-y-4">
                  {steps.map((st, sIdx) => (
                    <div key={sIdx} className="rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-4">
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded-full bg-[#0F172A] px-3 py-0.5 text-xs font-bold text-white">
                            Paso {sIdx + 1}
                          </span>
                          {st.approvers.length > 1 && (
                            <div className="flex gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setSteps(steps.map((x, i) => (i === sIdx ? { ...x, group_rule: "ALL" } : x)))
                                }
                                className={`rounded px-2 py-0.5 text-xs font-semibold ${
                                  st.group_rule === "ALL"
                                    ? "bg-[#0284C7] text-white"
                                    : "border border-[#CBD5E1] bg-white text-[#475569]"
                                }`}
                              >
                                Y (AND)
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setSteps(steps.map((x, i) => (i === sIdx ? { ...x, group_rule: "ANY_ONE" } : x)))
                                }
                                className={`rounded px-2 py-0.5 text-xs font-semibold ${
                                  st.group_rule === "ANY_ONE"
                                    ? "bg-[#0284C7] text-white"
                                    : "border border-[#CBD5E1] bg-white text-[#475569]"
                                }`}
                              >
                                O (OR)
                              </button>
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => addApproverToStep(sIdx)}
                          className="text-xs font-semibold text-[#0284C7] hover:underline"
                        >
                          + Agregar aprobador al Paso {sIdx + 1}
                        </button>
                      </div>

                      <div className="space-y-2">
                        {st.approvers.map((ap, aIdx) => (
                          <div key={aIdx} className="grid gap-2 sm:grid-cols-3">
                            <input
                              type="text"
                              value={ap.approver_name}
                              onChange={(e) =>
                                setSteps(
                                  steps.map((x, i) =>
                                    i === sIdx
                                      ? {
                                          ...x,
                                          approvers: x.approvers.map((y, j) =>
                                            j === aIdx ? { ...y, approver_name: e.target.value } : y
                                          ),
                                        }
                                      : x
                                  )
                                )
                              }
                              placeholder="Nombre del aprobador *"
                              className="rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                            />
                            <input
                              type="email"
                              value={ap.approver_email}
                              onChange={(e) =>
                                setSteps(
                                  steps.map((x, i) =>
                                    i === sIdx
                                      ? {
                                          ...x,
                                          approvers: x.approvers.map((y, j) =>
                                            j === aIdx ? { ...y, approver_email: e.target.value } : y
                                          ),
                                        }
                                      : x
                                  )
                                )
                              }
                              placeholder="correo@empresa.mx *"
                              className="rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                            />
                            <select
                              value={ap.auth_method}
                              onChange={(e) =>
                                setSteps(
                                  steps.map((x, i) =>
                                    i === sIdx
                                      ? {
                                          ...x,
                                          approvers: x.approvers.map((y, j) =>
                                            j === aIdx
                                              ? {
                                                  ...y,
                                                  auth_method: e.target.value as
                                                    | "INTERNAL_CA"
                                                    | "EFIRMA_SAT",
                                                }
                                              : y
                                          ),
                                        }
                                      : x
                                  )
                                )
                              }
                              className="rounded-[8px] border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs"
                            >
                              <option value="INTERNAL_CA">CA Interna (Cert. colaborador)</option>
                              <option value="EFIRMA_SAT">e.firma SAT (Descontable)</option>
                            </select>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <div className="flex justify-end gap-3">
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-[10px] bg-[#0F172A] px-6 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {submitting ? "Creando..." : "Enviar solicitud de aprobación"}
                </button>
              </div>
            </form>
          )
        ) : (
          <div className="space-y-4">
            {loadingList ? (
              <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-8 text-center text-sm text-[#64748B]">
                Cargando aprobaciones...
              </div>
            ) : approvals.length === 0 ? (
              <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-10 text-center">
                <p className="text-sm text-[#475569]">
                  No hay solicitudes de aprobación interna aún. Puedes crearlas desde aquí o vía API (<code className="font-mono">POST /v1/approvals</code>).
                </p>
              </div>
            ) : (
              approvals.map((ap) => (
                <div key={ap.id} className="rounded-[12px] border border-[#CBD5E1] bg-white p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-display text-base font-bold">{ap.title}</h3>
                        <span className="rounded-full bg-[#E0F2FE] px-2.5 py-0.5 text-[11px] font-semibold text-[#0284C7]">
                          {ap.status}
                        </span>
                        <span className="rounded-full bg-[#F1F5F9] px-2.5 py-0.5 text-[11px] text-[#475569]">
                          {ap.category}
                        </span>
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-[#64748B]">
                        SHA-256: {ap.payload_sha256}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openProof(ap.id)}
                      className="rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-1.5 text-xs font-semibold hover:bg-[#E2E8F0]"
                    >
                      Ver prueba criptográfica JSON
                    </button>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    {ap.steps.map((s) => (
                      <span
                        key={s.id}
                        className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-xs"
                      >
                        P{s.step_order} · <strong>{s.approver_name}</strong> ({s.status})
                      </span>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {proofModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="max-h-[80vh] w-full max-w-2xl overflow-auto rounded-[12px] bg-white p-6">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold">Prueba Criptográfica (CA Interna / e.firma)</h3>
                <button
                  type="button"
                  onClick={() => setProofModal(null)}
                  className="rounded px-2 py-1 text-sm font-bold text-[#64748B]"
                >
                  ×
                </button>
              </div>
              <pre className="mt-3 overflow-auto rounded-[8px] bg-[#0F172A] p-4 font-mono text-[11px] text-[#E2E8F0]">
                {JSON.stringify(proofModal, null, 2)}
              </pre>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
