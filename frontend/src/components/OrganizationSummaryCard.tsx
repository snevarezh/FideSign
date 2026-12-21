"use client";

import { OrganizationSummaryResponse, TENANT_ROLE_OPTIONS } from "@/lib/api";

interface OrganizationSummaryCardProps {
  summary: OrganizationSummaryResponse;
  title?: string;
  onClose?: () => void;
}

export function OrganizationSummaryCard({
  summary,
  title,
  onClose,
}: OrganizationSummaryCardProps) {
  const { tenant, users, documents, credits, storage, compliance, alerts } = summary;
  const quotaMb = storage.quota_mb ?? null;
  const usedMb = Number(storage.used_mb || 0);

  return (
    <div className="space-y-4 rounded-[12px] border border-[#0284C7]/40 bg-[#F8FAFC] p-5 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-base font-bold text-[#0F172A]">
              {title || `Ficha Ejecutiva · ${tenant.name}`}
            </h3>
            <span className="rounded-full bg-[#0F172A] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-white">
              {tenant.plan.toUpperCase()}
            </span>
            {tenant.rfc && (
              <span className="rounded-full border border-slate-300 bg-white px-2.5 py-0.5 font-mono text-[11px] text-slate-700">
                RFC: {tenant.rfc}
              </span>
            )}
          </div>
          <p className="mt-1 text-[11px] text-slate-600">
            Custodia:{" "}
            <strong className="text-[#0F172A]">
              {tenant.storage_custody_mode === "CLIENT_OWN_REPO" ? "Repositorio Propio" : "Bóveda FideSign (GCS)"}
            </strong>{" "}
            · Eliminación: <strong className="text-[#0F172A]">{tenant.deletion_mode}</strong> · Retención KYC:{" "}
            <strong className="text-[#0F172A]">{tenant.kyc_retention_days} días</strong>
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="rounded-[8px] border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Cerrar ficha
          </button>
        )}
      </div>

      {alerts.length > 0 && (
        <div className="space-y-1 rounded-[10px] border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          {alerts.map((a, idx) => (
            <div key={idx}>• {a}</div>
          ))}
        </div>
      )}

      {/* KPIs principales */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-[10px] border border-[#CBD5E1] bg-white p-3.5 text-xs">
          <div className="text-slate-600">Usuarios habilitados</div>
          <div className="mt-1 font-mono text-lg font-bold text-[#0F172A]">{users.active}</div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {users.verified} verificados · {users.pending_verification} pendientes · {users.external_contacts} externos
          </div>
        </div>

        <div className="rounded-[10px] border border-[#CBD5E1] bg-white p-3.5 text-xs">
          <div className="text-slate-600">Volumen documental</div>
          <div className="mt-1 font-mono text-lg font-bold text-[#0F172A]">
            {documents.signed_completed} <span className="text-xs font-normal text-slate-500">firmados</span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            <span className="font-semibold text-[#0284C7]">{documents.in_progress} en proceso</span> ·{" "}
            {documents.canceled_or_declined} cancelados · {documents.in_trash} papelera
          </div>
        </div>

        <div className="rounded-[10px] border border-[#CBD5E1] bg-white p-3.5 text-xs">
          <div className="text-slate-600">Saldo prepago (disponible vs usado)</div>
          <div className="mt-1 font-mono text-lg font-bold text-[#059669]">
            ${credits.available_mxn.toFixed(2)} MXN
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            Usado mes: <span className="font-mono">${credits.used_this_month_mxn.toFixed(2)}</span> · Histórico:{" "}
            <span className="font-mono">${credits.used_total_mxn.toFixed(2)}</span>
          </div>
        </div>

        <div className="rounded-[10px] border border-[#CBD5E1] bg-white p-3.5 text-xs">
          <div className="text-slate-600">Cuota de repositorio</div>
          <div className="mt-1 font-mono text-lg font-bold text-[#0F172A]">
            {usedMb.toFixed(1)} MB{" "}
            <span className="text-xs font-normal text-slate-500">
              / {quotaMb ? `${(quotaMb / 1024).toFixed(2)} GB` : "Ilimitado"}
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {storage.storage_pct}% usado · {storage.vault_active_files} archivos · {storage.vault_folders} carpetas
          </div>
        </div>
      </div>

      {/* Desglose de usuarios por rol + Cumplimiento */}
      <div className="grid gap-3 lg:grid-cols-3">
        <div className="rounded-[10px] border border-[#CBD5E1] bg-white p-3.5 text-xs lg:col-span-2">
          <div className="mb-2 font-semibold text-[#0F172A]">Usuarios habilitados por rol RBAC</div>
          <div className="grid gap-2 sm:grid-cols-3">
            {TENANT_ROLE_OPTIONS.map((r) => (
              <div
                key={r.value}
                className="flex items-center justify-between rounded-[8px] border border-slate-200 bg-slate-50 px-2.5 py-1.5"
              >
                <span className="font-mono text-[11px] text-slate-700">{r.value}</span>
                <span className="font-mono text-xs font-bold text-[#0F172A]">
                  {users.by_role[r.value] ?? 0}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-[10px] border border-[#CBD5E1] bg-white p-3.5 text-xs">
          <div className="mb-2 font-semibold text-[#0F172A]">Cumplimiento, Firmas e Integración</div>
          <ul className="space-y-1 text-[11px] text-slate-600">
            <li className="flex justify-between">
              <span>Firmas del mes vs cuota:</span>
              <strong className="font-mono text-[#0F172A]">
                {documents.signatures_this_month} /{" "}
                {documents.signatures_quota < 0 ? "∞" : documents.signatures_quota}
              </strong>
            </li>
            <li className="flex justify-between">
              <span>Aprobaciones internas (mes):</span>
              <strong className="font-mono text-[#0F172A]">{documents.approvals_this_month}</strong>
            </li>
            <li className="flex justify-between">
              <span>Evidencias KYC activas:</span>
              <strong className="font-mono text-[#0F172A]">{compliance.active_kyc_evidences}</strong>
            </li>
            <li className="flex justify-between">
              <span>Actas de destrucción PDF:</span>
              <strong className="font-mono text-[#0F172A]">{compliance.deletion_certificates}</strong>
            </li>
            <li className="flex justify-between">
              <span>API Keys activas:</span>
              <strong className="font-mono text-[#0F172A]">{compliance.active_api_keys}</strong>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
