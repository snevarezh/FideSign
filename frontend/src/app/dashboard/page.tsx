"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AuditLogViewer } from "@/components/AuditLogViewer";
import { OrganizationSummaryCard } from "@/components/OrganizationSummaryCard";
import { SiteHeader } from "@/components/SiteHeader";
import { UserErasureModal } from "@/components/UserErasureModal";
import {
  ApiKeyCreatedResponse,
  ApiKeyListItem,
  bulkImportTenantUsers,
  BulkImportUsersResult,
  createApiKey,
  createTenantUser,
  deleteExternalContact,
  DeletionCertificateItem,
  downloadDeletionCertificatePdf,
  emptyDocumentsTrash,
  getCurrentSession,
  getRetentionPolicies,
  getTenantRetentionAlerts,
  getTenantOrganizationSummary,
  getTenantSettings,
  getTenantStorage,
  getTenantUsersCsvTemplateUrl,
  listApiKeys,
  listDeletionCertificates,
  listExternalContacts,
  listMyPendingSignatures,
  listTenantDocuments,
  listTenantUsers,
  logoutSession,
  OrganizationSummaryResponse,
  PendingInboxSignatureItem,
  purgeTenantExpiredFiles,
  requestTrashChallenge,
  resetRetentionPolicies,
  restoreTenantDocument,
  RetentionAlertItem,
  RetentionPolicyItem,
  revokeApiKey,
  TENANT_ROLE_OPTIONS,
  TenantDocumentItem,
  TenantExternalContactItem,
  TenantStorageInfo,
  TenantUserListItem,
  TrashChallengeResponse,
  trashTenantDocument,
  updateRetentionPolicies,
  updateTenantRetention,
  updateTenantUserRole,
  upsertExternalContact,
  UserSession,
} from "@/lib/api";

export default function DashboardPage() {
  const router = useRouter();
  const [session, setSession] = useState<UserSession | null>(null);
  const [docs, setDocs] = useState<TenantDocumentItem[]>([]);
  const [trashedDocs, setTrashedDocs] = useState<TenantDocumentItem[]>([]);
  const [pendingInbox, setPendingInbox] = useState<PendingInboxSignatureItem[]>([]);
  const [tenantUsers, setTenantUsers] = useState<TenantUserListItem[]>([]);
  const [externalContacts, setExternalContacts] = useState<TenantExternalContactItem[]>([]);
  const [erasureUserId, setErasureUserId] = useState<string | null>(null);

  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserName, setNewUserName] = useState("");
  const [newUserRole, setNewUserRole] = useState("SIGNER_INTERNAL");
  const [creatingUser, setCreatingUser] = useState(false);

  const [extEmail, setExtEmail] = useState("");
  const [extName, setExtName] = useState("");
  const [extPhone, setExtPhone] = useState("");
  const [extQuality, setExtQuality] = useState("");
  const [savingExt, setSavingExt] = useState(false);

  const [bulkFile, setBulkFile] = useState<File | null>(null);
  const [bulkImporting, setBulkImporting] = useState(false);
  const [bulkResult, setBulkResult] = useState<BulkImportUsersResult | null>(null);
  const [userMgmtMsg, setUserMgmtMsg] = useState<string | null>(null);
  const [showDocTrash, setShowDocTrash] = useState(false);
  const [keys, setKeys] = useState<ApiKeyListItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Políticas de retención post-vencimiento
  const [policies, setPolicies] = useState<RetentionPolicyItem[]>([]);
  const [savingPolicies, setSavingPolicies] = useState(false);
  const [policiesMsg, setPoliciesMsg] = useState<string | null>(null);

  // Papelera con palabra variable y Actas de Borrado
  const [deletionCerts, setDeletionCerts] = useState<DeletionCertificateItem[]>([]);
  const [trashChallenge, setTrashChallenge] = useState<TrashChallengeResponse | null>(null);
  const [trashConfirmInput, setTrashConfirmInput] = useState("");
  const [emptyingTrash, setEmptyingTrash] = useState(false);
  const [lastCertificate, setLastCertificate] = useState<DeletionCertificateItem | null>(null);

  const [tenantName, setTenantName] = useState("");
  const [retentionValue, setRetentionValue] = useState<string>("90");
  const [custodyMode, setCustodyMode] = useState<"FIDESIGN_GCS" | "CLIENT_OWN_REPO">("FIDESIGN_GCS");
  const [deletionMode, setDeletionMode] = useState<"AUTO" | "MANUAL_ALERTS">("AUTO");
  const [kycRetentionDays, setKycRetentionDays] = useState<number>(90);
  const [storageInfo, setStorageInfo] = useState<TenantStorageInfo | null>(null);
  const [orgSummary, setOrgSummary] = useState<OrganizationSummaryResponse | null>(null);
  const [retentionAlerts, setRetentionAlerts] = useState<RetentionAlertItem[]>([]);
  const [savingSettings, setSavingSettings] = useState(false);
  const [purging, setPurging] = useState(false);
  const [settingsSavedMsg, setSettingsSavedMsg] = useState<string | null>(null);

  const [newKeyName, setNewKeyName] = useState("");
  const [createdKey, setCreatedKey] = useState<ApiKeyCreatedResponse | null>(
    null
  );
  const [actionError, setActionError] = useState<string | null>(null);

  const loadAll = async () => {
    const me = await getCurrentSession();
    if (!me) {
      router.replace("/login");
      return;
    }
    setSession(me);
    setTenantName(me.tenant_name);
    setRetentionValue(
      me.retention_days === null || me.retention_days === undefined
        ? "null"
        : String(me.retention_days)
    );

    const [docList, trashList, keyList, tSettings, policyList, certList, inboxList, tUsers, extList, stInfo, rAlerts, summaryData] = await Promise.all([
      listTenantDocuments(false),
      listTenantDocuments(true).catch(() => []),
      listApiKeys(),
      getTenantSettings().catch(() => null),
      getRetentionPolicies().catch(() => []),
      listDeletionCertificates().catch(() => []),
      listMyPendingSignatures().catch(() => []),
      listTenantUsers().catch(() => []),
      listExternalContacts().catch(() => []),
      getTenantStorage().catch(() => null),
      getTenantRetentionAlerts().catch(() => []),
      getTenantOrganizationSummary().catch(() => null),
    ]);
    setDocs(docList);
    setTrashedDocs(trashList);
    setKeys(keyList);
    setPolicies(policyList);
    setDeletionCerts(certList);
    setPendingInbox(inboxList);
    setTenantUsers(tUsers);
    setExternalContacts(extList);
    setStorageInfo(stInfo);
    setRetentionAlerts(rAlerts);
    setOrgSummary(summaryData);
    if (tSettings) {
      setCustodyMode(tSettings.storage_custody_mode);
      setDeletionMode(tSettings.deletion_mode || "AUTO");
      setKycRetentionDays(tSettings.kyc_retention_days);
      setRetentionValue(
        tSettings.retention_days === null || tSettings.retention_days === undefined
          ? "null"
          : String(tSettings.retention_days)
      );
    }
    setLoading(false);
  };

  useEffect(() => {
    loadAll().catch(() => {
      router.replace("/login");
    });
  }, [router]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsSavedMsg(null);
    setActionError(null);
    try {
      const retentionDays =
        custodyMode === "CLIENT_OWN_REPO"
          ? 0
          : retentionValue === "null"
          ? null
          : Number(retentionValue);
      await updateTenantRetention({
        name: tenantName,
        retentionDays,
        storageCustodyMode: custodyMode,
        kycRetentionDays: custodyMode === "CLIENT_OWN_REPO" ? 0 : kycRetentionDays,
        deletionMode,
      });
      setSettingsSavedMsg("Configuración de custodia y retención guardada.");
    } catch (err: unknown) {
      setActionError(
        err instanceof Error ? err.message : "No se pudo guardar la configuración."
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeyName.trim()) return;
    setActionError(null);
    try {
      const created = await createApiKey(newKeyName.trim());
      setCreatedKey(created);
      setNewKeyName("");
      setKeys(await listApiKeys());
    } catch (err: unknown) {
      setActionError(
        err instanceof Error ? err.message : "No se pudo generar la API Key."
      );
    }
  };

  const handleRevokeKey = async (keyId: string) => {
    await revokeApiKey(keyId);
    setKeys(await listApiKeys());
  };

  const handleLogout = async () => {
    await logoutSession();
    router.replace("/login");
  };

  if (loading || !session) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-12 text-center text-sm text-slate-600">
        Cargando panel de empresa...
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <SiteHeader active="dashboard" />

      <main className="mx-auto max-w-5xl space-y-8 px-4 py-10 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#CBD5E1] pb-5">
          <div>
            <h1 className="font-display text-2xl font-bold text-[#0F172A]">
              Panel de Empresa — {session.tenant_name}
            </h1>
            <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#334155]">
              <span>{session.email}</span>
              <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-[#1E3A8A]">
                Plan: {session.entitlements?.display_name || session.plan}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold uppercase ${
                  session.is_superadmin
                    ? "bg-[#4F46E5]/10 text-[#4F46E5]"
                    : "bg-slate-100 text-[#334155]"
                }`}
              >
                Rol: {session.role}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
            {session.is_superadmin && (
              <Link
                href="/admin"
                className="rounded-[10px] bg-[#4F46E5] px-3.5 py-2 text-white transition hover:bg-[#4338CA]"
              >
                Panel Admin FideSign
              </Link>
            )}
            <Link
              href="/vault"
              className="rounded-[10px] border border-[#CBD5E1] bg-white px-3.5 py-2 text-[#0F172A] transition hover:bg-[#F8FAFC]"
            >
              Expedientes
            </Link>
            <Link
              href="/"
              className="rounded-[10px] bg-[#0284C7] px-3.5 py-2 text-white transition hover:bg-[#0369A1]"
            >
              Firmar PDF
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-[10px] border border-[#CBD5E1] bg-white px-3.5 py-2 text-[#334155] transition hover:bg-[#F8FAFC]"
            >
              Cerrar sesión
            </button>
          </div>
        </div>

        {actionError && (
          <div className="rounded-[10px] border border-[#DC2626]/40 bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
            {actionError}
          </div>
        )}

        {session.entitlements && (
          <section className="space-y-4 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-[#0F172A]">
                Cuotas y Funcionalidades del Plan
              </h2>
              <span className="font-mono text-xs font-semibold text-[#0284C7]">
                {session.is_superadmin
                  ? "Acceso total sin restricciones"
                  : session.entitlements.display_name}
              </span>
            </div>

            <div className="grid gap-4 sm:grid-cols-4">
              <div className="rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-3.5 text-xs">
                <div className="text-[#334155]">Firmas este mes</div>
                <div className="mt-1 font-mono text-lg font-bold text-[#0F172A]">
                  {session.entitlements.signatures_this_month} /{" "}
                  {session.entitlements.max_signatures_per_month < 0
                    ? "∞"
                    : session.entitlements.max_signatures_per_month}
                </div>
                {(session.entitlements.paid_overage_this_month ?? 0) > 0 && (
                  <div className="mt-0.5 text-[11px] text-[#0284C7]">
                    +{session.entitlements.paid_overage_this_month} con saldo prepago
                  </div>
                )}
              </div>
              <div className="rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-3.5 text-xs">
                <div className="text-[#334155]">Saldo prepago disponible</div>
                <div className="mt-1 font-mono text-lg font-bold text-[#059669]">
                  ${(session.entitlements.credit_balance_mxn ?? 0).toFixed(2)} MXN
                </div>
                <div className="mt-0.5 text-[11px] text-[#64748B]">
                  Tarifa adicional: ${(session.entitlements.overage_price_mxn ?? 35).toFixed(2)}/firma
                </div>
              </div>
              <div className="rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-3.5 text-xs">
                <div className="text-[#334155]">Verificaciones este mes</div>
                <div className="mt-1 font-mono text-lg font-bold text-[#0F172A]">
                  {session.entitlements.verifications_this_month} /{" "}
                  {session.entitlements.max_verifications_per_month < 0
                    ? "∞"
                    : session.entitlements.max_verifications_per_month}
                </div>
              </div>
              <div className="rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-3.5 text-xs">
                <div className="text-[#334155]">Expedientes almacenados</div>
                <div className="mt-1 font-mono text-lg font-bold text-[#0F172A]">
                  {session.entitlements.stored_documents} /{" "}
                  {session.entitlements.max_stored_documents < 0
                    ? "∞"
                    : session.entitlements.max_stored_documents}
                </div>
              </div>
            </div>

            {!session.is_superadmin &&
              session.entitlements.max_signatures_per_month > 0 &&
              session.entitlements.signatures_this_month >=
                session.entitlements.max_signatures_per_month &&
              (session.entitlements.credit_balance_mxn ?? 0) <
                (session.entitlements.overage_price_mxn ?? 35) && (
                <div className="rounded-[10px] border border-[#FCA5A5] bg-[#FEF2F2] p-3.5 text-xs text-[#DC2626]">
                  <strong>Saldo agotado:</strong> Se consumieron las{" "}
                  {session.entitlements.max_signatures_per_month} firmas incluidas este mes y no hay saldo suficiente para firmas adicionales. Tus usuarios no podrán firmar nuevos documentos hasta recargar saldo.
                </div>
              )}

            {session.entitlements.suggest_enterprise && (
              <div className="rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF] p-3.5 text-xs text-[#0369A1]">
                <strong>Volumen alto detectado ({session.entitlements.signatures_this_month} firmas/mes):</strong>{" "}
                Tu organización superó las 500 firmas mensuales. Conviene migrar al plan <strong>Enterprise</strong> para obtener tarifa preferencial ($10.00 MXN/firma adicional), Expedientes Vault y NOM-151.
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1 text-[11px] font-semibold">
              {[
                ["api_keys", "API Keys B2B"],
                ["custom_retention", "Retención GCS"],
                ["webhooks", "Webhooks"],
                ["multi_signer", "Multi-Firmante"],
                ["intake_ai", "Intake IA (.docx)"],
                ["nom151_tsa", "NOM-151 TSA"],
                ["vault_access", "Expedientes Vault"],
              ].map(([key, label]) => {
                const enabled = Boolean(session.entitlements?.features[key]);
                return (
                  <span
                    key={key}
                    className={`rounded-full px-2.5 py-0.5 ${
                      enabled
                        ? "bg-[#ECFDF5] text-[#059669]"
                        : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    {enabled ? "✓" : "✕"} {label}
                  </span>
                );
              })}
            </div>
          </section>
        )}

        {pendingInbox.length > 0 && (
          <section className="space-y-3 rounded-[12px] border border-[#0284C7]/40 bg-[#F0F9FF] p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-[#0F172A]">
                Pendientes por mi firma ({pendingInbox.length})
              </h2>
              <span className="rounded-full bg-[#E0F2FE] px-2.5 py-0.5 text-[11px] font-semibold text-[#0284C7]">
                Solicitudes dirigidas a {session?.email}
              </span>
            </div>
            <div className="divide-y divide-[#BAE6FD] rounded-[10px] border border-[#BAE6FD] bg-white">
              {pendingInbox.map((item) => (
                <div
                  key={item.workflow_id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="font-semibold text-[#0F172A]">{item.title}</div>
                    <div className="text-[11px] text-[#475569]">
                      Enviado por <strong>{item.sender_org}</strong>
                      {item.signer_capacity ? ` · Calidad: ${item.signer_capacity}` : ""} ·{" "}
                      {item.signature_method === "EFIRMA_SAT"
                        ? "e.firma (SAT)"
                        : item.signature_method === "SIMPLE_KYC"
                        ? "Firma Simple (OTP) + INE/Selfie"
                        : "Firma Simple (OTP)"}
                    </div>
                  </div>
                  {item.sign_path && (
                    <Link
                      href={item.sign_path}
                      className="rounded-[10px] bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1]"
                    >
                      Firmar ahora →
                    </Link>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="space-y-4 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-base font-bold text-[#0F172A]">
              {showDocTrash
                ? `Papelera de Documentos (${trashedDocs.length})`
                : `Documentos Firmados (${docs.length})`}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowDocTrash(!showDocTrash)}
                className={`rounded-full px-3 py-1 text-xs font-semibold ${
                  showDocTrash
                    ? "bg-[#FEF2F2] text-[#DC2626]"
                    : "bg-slate-100 text-[#334155] hover:bg-slate-200"
                }`}
              >
                {showDocTrash
                  ? `Ver activos (${docs.length})`
                  : `Papelera (${trashedDocs.length})`}
              </button>
              {showDocTrash && trashedDocs.length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    setActionError(null);
                    setLastCertificate(null);
                    try {
                      const ch = await requestTrashChallenge("documents");
                      setTrashChallenge(ch);
                      setTrashConfirmInput("");
                    } catch (err) {
                      setActionError(err instanceof Error ? err.message : "No se pudo iniciar el vaciado.");
                    }
                  }}
                  className="rounded-lg bg-[#DC2626] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#B91C1C]"
                >
                  Vaciar Papelera
                </button>
              )}
            </div>
          </div>

        {(showDocTrash ? trashedDocs : docs).length === 0 ? (
          <p className="text-xs text-slate-500">
            {showDocTrash ? (
              "La papelera de documentos está vacía."
            ) : (
              <>
                Aún no hay documentos firmados en este tenant.{" "}
                <Link href="/" className="underline">
                  Firma tu primer PDF
                </Link>
                .
              </>
            )}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-4">Documento</th>
                  <th className="py-2 pr-4">Categoría</th>
                  <th className="py-2 pr-4">{showDocTrash ? "En papelera" : "Firmado"}</th>
                  <th className="py-2 pr-4">Evidencia</th>
                  <th className="py-2 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(showDocTrash ? trashedDocs : docs).map((doc) => (
                  <tr key={doc.document_id}>
                    <td className="py-2.5 pr-4 font-medium text-slate-900">
                      {doc.title}
                      {doc.purged_at && (
                        <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                          Binario purgado
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-4 text-slate-600">
                      {doc.doc_category || doc.document_type}
                    </td>
                    <td className="py-2.5 pr-4 text-slate-600">
                      {showDocTrash
                        ? doc.deleted_at
                          ? new Date(doc.deleted_at).toLocaleString("es-MX")
                          : "—"
                        : doc.signed_at
                        ? new Date(doc.signed_at).toLocaleString("es-MX")
                        : "—"}
                    </td>
                    <td className="py-2.5 pr-4">
                      <Link
                        href={`/documents/${doc.verification_uuid}`}
                        className="font-medium text-[#0284C7] underline hover:text-[#0369A1]"
                      >
                        Detalle y evidencia
                      </Link>
                    </td>
                    <td className="py-2.5 text-right">
                      {!doc.purged_at && (
                        showDocTrash ? (
                          <button
                            type="button"
                            onClick={async () => {
                              await restoreTenantDocument(doc.document_id);
                              await loadAll();
                            }}
                            className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Restaurar
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={async () => {
                              await trashTenantDocument(doc.document_id);
                              await loadAll();
                            }}
                            className="rounded border border-rose-200 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50"
                          >
                            Enviar a papelera
                          </button>
                        )
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <form
          onSubmit={handleSaveSettings}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-xs"
        >
          <h2 className="text-base font-semibold text-slate-900">
            Política de Custodia y Retención Automática (LFPDPPP)
          </h2>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">
              Nombre del Tenant / Empresa
            </span>
            <input
              type="text"
              value={tenantName}
              onChange={(e) => setTenantName(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">
              Tipo de repositorio / custodia
            </span>
            <select
              value={custodyMode}
              onChange={(e) =>
                setCustodyMode(e.target.value as "FIDESIGN_GCS" | "CLIENT_OWN_REPO")
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
            >
              <option value="FIDESIGN_GCS">
                Custodia cifrada en FideSign (purga automática al vencer plazo)
              </option>
              <option value="CLIENT_OWN_REPO">
                Repositorio propio del Cliente (Efímero 0 días — responsabilidad del cliente)
              </option>
            </select>
          </label>

          {custodyMode === "CLIENT_OWN_REPO" ? (
            <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-[11px] text-sky-900">
              En modo <strong>Repositorio del Cliente</strong>, FideSign purga los binarios automáticamente tras su entrega (0 días) y delega la custodia legal y LFPDPPP al cliente, conservando solo hashes SHA-256.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-700">
                    Retención de PDFs binarios
                  </span>
                  <select
                    value={retentionValue}
                    onChange={(e) => setRetentionValue(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  >
                    <option value="0">Efímero (0 días — solo hashes)</option>
                    <option value="30">30 días (descarga oportuna requerida)</option>
                    <option value="90">90 días (recomendado)</option>
                    <option value="365">365 días (1 año)</option>
                    <option value="1825">5 años (prescripción ampliada)</option>
                    <option value="null">Indefinida</option>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-700">
                    Retención de evidencia KYC (INE/Selfie)
                  </span>
                  <select
                    value={String(kycRetentionDays)}
                    onChange={(e) => setKycRetentionDays(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  >
                    <option value="0">0 días (solo hash en bitácora)</option>
                    <option value="30">30 días</option>
                    <option value="90">90 días (recomendado LFPDPPP)</option>
                    <option value="365">365 días</option>
                  </select>
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700">
                  Modo de eliminación al vencer política
                </span>
                <select
                  value={deletionMode}
                  onChange={(e) =>
                    setDeletionMode(e.target.value as "AUTO" | "MANUAL_ALERTS")
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  <option value="AUTO">
                    Borrado automático (mueve a Papelera o purga según categoría)
                  </option>
                  <option value="MANUAL_ALERTS">
                    Eliminación manual con notificaciones (no borra solo; te alerta al vencer)
                  </option>
                </select>
              </label>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={savingSettings}
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
            >
              {savingSettings ? "Guardando..." : "Guardar configuración"}
            </button>
            <button
              type="button"
              disabled={purging}
              onClick={async () => {
                setPurging(true);
                setSettingsSavedMsg(null);
                try {
                  const res = await purgeTenantExpiredFiles();
                  setSettingsSavedMsg(
                    `Purga ejecutada: ${res.documents_purged} doc(s) y ${res.workflows_purged} flujo(s) purgados.`
                  );
                } catch (err) {
                  setActionError(err instanceof Error ? err.message : "Error al purgar.");
                } finally {
                  setPurging(false);
                }
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {purging ? "Purgando..." : "Purgar expirados ahora"}
            </button>
          </div>

          {settingsSavedMsg && (
            <p className="text-xs text-emerald-700">{settingsSavedMsg}</p>
          )}
        </form>

        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="text-base font-semibold text-slate-900">
            API Keys B2B (<code>X-API-Key</code>)
          </h2>

          <form onSubmit={handleCreateKey} className="flex gap-2">
            <input
              type="text"
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              placeholder="Ej. ERP Producción"
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
            />
            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800"
            >
              Generar
            </button>
          </form>

          {createdKey && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
              <p className="font-semibold">
                Copia tu API Key ahora (no se volverá a mostrar):
              </p>
              <p className="mt-1 break-all font-mono text-[11px]">
                {createdKey.secret_key}
              </p>
            </div>
          )}

          <div className="space-y-2">
            {keys.map((k) => (
              <div
                key={k.id}
                className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-medium text-slate-900">{k.name}</span>{" "}
                  <span className="font-mono text-slate-500">{k.prefix}...</span>
                  {!k.is_active && (
                    <span className="ml-2 text-rose-600">(Revocada)</span>
                  )}
                </div>
                {k.is_active && (
                  <button
                    type="button"
                    onClick={() => handleRevokeKey(k.id)}
                    className="text-rose-700 underline hover:text-rose-900"
                  >
                    Revocar
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Almacenamiento Aislado en GCS y Cuotas */}
      {storageInfo && (
        <section className="space-y-4 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-[#0F172A]">
                Almacenamiento Aislado bajo Custodia (GCS)
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Carpeta aislada:{" "}
                <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-[#0F172A]">
                  {storageInfo.gcs_prefix}
                </code>
                {custodyMode === "CLIENT_OWN_REPO" && (
                  <span className="ml-2 text-[#0284C7]">
                    · En modo Repositorio Propio no se cobra almacenamiento adicional, pero conservas tu cuota disponible.
                  </span>
                )}
              </p>
            </div>
            <div className="text-right font-mono text-xs font-bold text-[#0F172A]">
              {storageInfo.used_mb} MB /{" "}
              {storageInfo.quota_mb < 0
                ? "Ilimitado"
                : storageInfo.quota_mb >= 1024
                ? `${(storageInfo.quota_mb / 1024).toFixed(1)} GB`
                : `${storageInfo.quota_mb} MB`}
            </div>
          </div>

          {storageInfo.quota_mb > 0 && (
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                style={{ width: `${Math.min(100, storageInfo.usage_pct)}%` }}
                className={`h-full transition-all ${
                  storageInfo.usage_pct >= 90
                    ? "bg-[#DC2626]"
                    : storageInfo.usage_pct >= 70
                    ? "bg-[#D97706]"
                    : "bg-[#0284C7]"
                }`}
              />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
            <span className="font-semibold text-[#0F172A]">
              Bloques de expansión (custodia cifrada + respaldo):
            </span>
            {storageInfo.expansion_blocks.map((b) => (
              <span
                key={b.code}
                className="rounded-full border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1 font-medium text-[#334155]"
              >
                {b.label}
              </span>
            ))}
          </div>
        </section>
      )}

      {/* Alertas de Vigencia y Retención (Modo Manual o Próximos a Vencer) */}
      {retentionAlerts.length > 0 && (
        <section className="space-y-3 rounded-[12px] border border-amber-300 bg-amber-50/60 p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold text-amber-950">
              Documentos fuera de vigencia o próximos a vencer ({retentionAlerts.length})
            </h2>
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
              {deletionMode === "MANUAL_ALERTS"
                ? "Modo Manual activo: tú decides cuándo enviar a Papelera"
                : "Revisión preventiva (≤ 30 días)"}
            </span>
          </div>
          <div className="divide-y divide-amber-200 rounded-[10px] border border-amber-200 bg-white">
            {retentionAlerts.map((al) => (
              <div
                key={al.document_id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
              >
                <div>
                  <span className="font-semibold text-slate-900">{al.title}</span>{" "}
                  <span className="font-mono text-[11px] text-slate-500">({al.doc_category})</span>
                  <div className="text-[11px] text-slate-600">
                    {al.days_left <= 0
                      ? `Venció hace ${Math.abs(al.days_left)} día(s)`
                      : `Vence en ${al.days_left} día(s)`}{" "}
                    ({new Date(al.due_at).toLocaleDateString("es-MX")})
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Link
                    href={`/documents/${al.verification_uuid}`}
                    className="rounded border border-[#CBD5E1] px-2.5 py-1 text-[11px] font-medium text-[#334155] hover:bg-slate-50"
                  >
                    Ver detalle
                  </Link>
                  <button
                    type="button"
                    onClick={async () => {
                      await trashTenantDocument(al.document_id);
                      await loadAll();
                    }}
                    className="rounded border border-rose-200 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50"
                  >
                    Enviar a papelera
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Módulo: Políticas de Retención Post-Vencimiento por Tipo de Documento */}
      <section className="space-y-4 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-[#0F172A]">
              Políticas de Retención por Tipo de Documento (Post-Vencimiento)
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Los plazos legales (ej. 1–2 años laboral LFT, 3 años pagaré Art. 165 LGTOC, 5–10 años civil/mercantil)
              corren <strong>después del vencimiento o terminación</strong> del documento. Valores predeterminados
              basados en estándares nacionales (MX) e internacionales (ISO 15489, GDPR, SOX, GAFI).
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={savingPolicies}
              onClick={async () => {
                setSavingPolicies(true);
                setPoliciesMsg(null);
                try {
                  const resetList = await resetRetentionPolicies();
                  setPolicies(resetList);
                  setPoliciesMsg("Políticas restauradas a valores legales predeterminados.");
                } catch (err) {
                  setActionError(err instanceof Error ? err.message : "No se pudieron restaurar.");
                } finally {
                  setSavingPolicies(false);
                }
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Restaurar predeterminados
            </button>
            <button
              type="button"
              disabled={savingPolicies}
              onClick={async () => {
                setSavingPolicies(true);
                setPoliciesMsg(null);
                setActionError(null);
                try {
                  const updated = await updateRetentionPolicies(
                    policies.map((p) => ({
                      doc_category: p.doc_category,
                      retention_after_expiry_days: p.retention_after_expiry_days,
                      auto_action: p.auto_action,
                    }))
                  );
                  setPolicies(updated);
                  setPoliciesMsg("Políticas de retención post-vencimiento guardadas.");
                } catch (err) {
                  setActionError(err instanceof Error ? err.message : "No se pudieron guardar las políticas.");
                } finally {
                  setSavingPolicies(false);
                }
              }}
              className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              {savingPolicies ? "Guardando..." : "Guardar políticas"}
            </button>
          </div>
        </div>

        {policiesMsg && <p className="text-xs font-medium text-emerald-700">{policiesMsg}</p>}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3">Tipo de Documento</th>
                <th className="py-2 pr-3">Estándar / Base Legal</th>
                <th className="py-2 pr-3">Retención Post-Vencimiento</th>
                <th className="py-2">Acción al Vencer Plazo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {policies.map((pol) => {
                const selectVal =
                  pol.retention_after_expiry_days === null
                    ? "null"
                    : String(pol.retention_after_expiry_days);
                const presetValues = ["0", "90", "180", "365", "730", "1095", "1825", "2555", "3650", "null"];
                const isCustomPreset = !presetValues.includes(selectVal);
                return (
                  <tr key={pol.doc_category} className="align-top">
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold text-slate-900">{pol.name}</div>
                      <div className="mt-0.5 text-[11px] text-slate-500">{pol.notes}</div>
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <div className="font-medium text-slate-800">{pol.standard_basis}</div>
                      <span className="mt-0.5 inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                        {pol.scope}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3">
                      <select
                        value={isCustomPreset ? "custom" : selectVal}
                        onChange={(e) => {
                          const v = e.target.value;
                          if (v === "custom") return;
                          const nextDays = v === "null" ? null : Number(v);
                          setPolicies((prev) =>
                            prev.map((item) =>
                              item.doc_category === pol.doc_category
                                ? { ...item, retention_after_expiry_days: nextDays }
                                : item
                            )
                          );
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                      >
                        <option value="0">0 días (Efímero post-vencimiento)</option>
                        <option value="90">90 días (3 meses)</option>
                        <option value="180">180 días (6 meses)</option>
                        <option value="365">365 días (1 año)</option>
                        <option value="730">730 días (2 años)</option>
                        <option value="1095">1,095 días (3 años)</option>
                        <option value="1825">1,825 días (5 años)</option>
                        <option value="2555">2,555 días (7 años)</option>
                        <option value="3650">3,650 días (10 años)</option>
                        <option value="null">Indefinida</option>
                        {isCustomPreset && (
                          <option value="custom">{pol.retention_after_expiry_days} días (personalizado)</option>
                        )}
                      </select>
                      <div className="mt-1 text-[10px] text-slate-400">
                        Predeterminado:{" "}
                        {pol.default_after_expiry_days === null
                          ? "Indefinida"
                          : `${pol.default_after_expiry_days} días`}
                      </div>
                    </td>
                    <td className="py-2.5">
                      <select
                        value={pol.auto_action}
                        onChange={(e) => {
                          const act = e.target.value as "MOVE_TO_TRASH" | "AUTO_PURGE";
                          setPolicies((prev) =>
                            prev.map((item) =>
                              item.doc_category === pol.doc_category
                                ? { ...item, auto_action: act }
                                : item
                            )
                          );
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                      >
                        <option value="MOVE_TO_TRASH">Enviar a Papelera</option>
                        <option value="AUTO_PURGE">Purga automática (+ Acta)</option>
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Actas de Borrado Irrecuperable */}
      <section className="space-y-3 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs">
        <h2 className="font-display text-base font-bold text-[#0F172A]">
          Actas de Borrado Definitivo e Irrecuperable ({deletionCerts.length})
        </h2>
        <p className="text-xs text-slate-600">
          Cada vaciado de papelera o purga definitiva emite un acta foliada con el método criptográfico/físico
          aplicado y las huellas SHA-256 de los archivos destruidos para auditorías LFPDPPP e ISO 27001.
        </p>
        {deletionCerts.length === 0 ? (
          <p className="text-xs text-slate-500">Aún no se han emitido actas de borrado en este tenant.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-4">Folio</th>
                  <th className="py-2 pr-4">Fecha</th>
                  <th className="py-2 pr-4">Ámbito / Método</th>
                  <th className="py-2 pr-4">Archivos</th>
                  <th className="py-2 text-right">Acta PDF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {deletionCerts.map((cert) => (
                  <tr key={cert.id}>
                    <td className="py-2.5 pr-4 font-mono font-semibold text-slate-900">
                      {cert.folio}
                    </td>
                    <td className="py-2.5 pr-4 text-slate-600">
                      {new Date(cert.created_at).toLocaleString("es-MX")}
                    </td>
                    <td className="py-2.5 pr-4 text-slate-600">
                      <span className="font-semibold uppercase">{cert.scope}</span> — {cert.standard_reference}
                    </td>
                    <td className="py-2.5 pr-4 text-slate-600">{cert.total_files}</td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => downloadDeletionCertificatePdf(cert.id, cert.folio)}
                        className="rounded-lg border border-sky-300 bg-sky-50 px-3 py-1 text-[11px] font-semibold text-sky-800 hover:bg-sky-100"
                      >
                        Descargar Acta PDF
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Resumen Ejecutivo de la Organización (solo OWNER / ADMIN / SUPERADMIN) */}
      {orgSummary && (
        <section>
          <OrganizationSummaryCard
            summary={orgSummary}
            title={`Ficha Ejecutiva · ${orgSummary.tenant.name}`}
          />
        </section>
      )}

      {/* Usuarios de la Empresa, Roles RBAC, Carga Masiva CSV y Contactos Externos */}
      {session && ["OWNER", "ADMIN", "SUPERADMIN", "REPO_MANAGER", "OPERATOR_SENDER"].includes(session.role) && (
        <section className="space-y-5 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-[#0F172A]">
                Equipo Interno, Roles RBAC y Contactos Externos
              </h2>
              <p className="text-xs text-slate-600">
                Pre-registra colaboradores y firmantes externos. Su identidad real queda validada al iniciar sesión (Magic Link/Google) y criptográficamente al firmar (e.firma, OTP o INE + Selfie).
              </p>
            </div>
            <a
              href={getTenantUsersCsvTemplateUrl()}
              className="rounded-[10px] border border-[#0284C7] bg-[#E0F2FE]/40 px-3 py-1.5 text-xs font-semibold text-[#0284C7] hover:bg-[#E0F2FE]"
            >
              Descargar plantilla CSV
            </a>
          </div>

          {userMgmtMsg && (
            <div className="rounded-[10px] border border-[#0284C7]/40 bg-[#E0F2FE]/60 px-3 py-2 text-xs font-medium text-[#0F172A]">
              {userMgmtMsg}
            </div>
          )}

          {/* Carga Masiva CSV */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!bulkFile) return;
              setBulkImporting(true);
              setUserMgmtMsg(null);
              setBulkResult(null);
              try {
                const res = await bulkImportTenantUsers(bulkFile);
                setBulkResult(res);
                setBulkFile(null);
                setUserMgmtMsg(
                  `Carga CSV procesada: ${res.created_internal} internos, ${res.created_external} externos, ${res.updated} actualizados.`
                );
                await loadAll();
              } catch (err: unknown) {
                setUserMgmtMsg(err instanceof Error ? err.message : "Error al importar CSV.");
              } finally {
                setBulkImporting(false);
              }
            }}
            className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-slate-200 bg-slate-50 p-3"
          >
            <div className="text-xs text-slate-700">
              <span className="font-semibold text-[#0F172A]">Carga masiva vía CSV:</span>{" "}
              {["OWNER", "ADMIN", "SUPERADMIN"].includes(session.role)
                ? "Puedes importar filas INTERNAL y EXTERNAL."
                : "Como Operador/Gestor puedes importar contactos EXTERNAL (no internos)."}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => setBulkFile(e.target.files?.[0] || null)}
                className="text-xs text-slate-600 file:mr-2 file:rounded-[8px] file:border file:border-slate-300 file:bg-white file:px-3 file:py-1 file:text-xs file:font-semibold"
              />
              <button
                type="submit"
                disabled={!bulkFile || bulkImporting}
                className="rounded-[10px] bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {bulkImporting ? "Importando..." : "Cargar plantilla CSV"}
              </button>
            </div>
          </form>

          {bulkResult && (
            <div className="rounded-[10px] border border-slate-200 bg-slate-50 p-3 text-xs">
              <p className="font-semibold text-[#0F172A]">
                Resultado ({bulkResult.total_rows} filas): {bulkResult.created_internal} internos ·{" "}
                {bulkResult.created_external} externos · {bulkResult.updated} actualizados · {bulkResult.errors.length} errores.
              </p>
              {bulkResult.errors.length > 0 && (
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] text-rose-700">
                  {bulkResult.errors.slice(0, 6).map((errItem, idx) => (
                    <li key={idx}>
                      Fila {errItem.row} ({errItem.email || "sin correo"}): {errItem.error}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Alta y tabla de usuarios internos (solo OWNER / ADMIN / SUPERADMIN) */}
          {["OWNER", "ADMIN", "SUPERADMIN"].includes(session.role) && (
            <div className="space-y-3 border-t border-slate-200 pt-4">
              <h3 className="text-xs font-bold uppercase tracking-wide text-[#0F172A]">
                Usuarios Internos ({tenantUsers.length})
              </h3>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newUserEmail.trim() || !newUserName.trim()) return;
                  setCreatingUser(true);
                  setUserMgmtMsg(null);
                  try {
                    await createTenantUser({
                      email: newUserEmail.trim(),
                      full_name: newUserName.trim(),
                      role: newUserRole,
                    });
                    setNewUserEmail("");
                    setNewUserName("");
                    setUserMgmtMsg("Usuario interno guardado. Quedará verificado al iniciar sesión por primera vez.");
                    await loadAll();
                  } catch (err: unknown) {
                    setUserMgmtMsg(err instanceof Error ? err.message : "No se pudo dar de alta al usuario.");
                  } finally {
                    setCreatingUser(false);
                  }
                }}
                className="grid gap-2 sm:grid-cols-4"
              >
                <input
                  type="email"
                  required
                  value={newUserEmail}
                  onChange={(e) => setNewUserEmail(e.target.value)}
                  placeholder="correo@empresa.mx"
                  className="rounded-[10px] border border-[#CBD5E1] px-3 py-1.5 text-xs"
                />
                <input
                  type="text"
                  required
                  value={newUserName}
                  onChange={(e) => setNewUserName(e.target.value)}
                  placeholder="Nombre completo"
                  className="rounded-[10px] border border-[#CBD5E1] px-3 py-1.5 text-xs"
                />
                <select
                  value={newUserRole}
                  onChange={(e) => setNewUserRole(e.target.value)}
                  className="rounded-[10px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                >
                  {TENANT_ROLE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={creatingUser}
                  className="rounded-[10px] bg-[#0284C7] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0369A1]"
                >
                  {creatingUser ? "Guardando..." : "+ Alta Usuario Interno"}
                </button>
              </form>

              {tenantUsers.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 pr-4">Usuario</th>
                        <th className="py-2 pr-4">Rol RBAC</th>
                        <th className="py-2 pr-4">Identidad</th>
                        <th className="py-2 pr-4">Estado LFPDPPP</th>
                        <th className="py-2 text-right">Gestión</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {tenantUsers.map((u) => (
                        <tr key={u.user_id}>
                          <td className="py-2.5 pr-4">
                            <div className="font-semibold text-slate-900">{u.full_name || "Sin nombre"}</div>
                            <div className="font-mono text-[11px] text-slate-500">{u.email}</div>
                          </td>
                          <td className="py-2.5 pr-4">
                            <select
                              value={u.role}
                              disabled={u.user_id === session.user_id || Boolean(u.erased_at)}
                              onChange={async (e) => {
                                try {
                                  await updateTenantUserRole(u.user_id, e.target.value);
                                  setUserMgmtMsg(`Rol actualizado para ${u.email}.`);
                                  await loadAll();
                                } catch (err: unknown) {
                                  setUserMgmtMsg(err instanceof Error ? err.message : "No se pudo cambiar el rol.");
                                }
                              }}
                              className="rounded-[8px] border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] disabled:opacity-60"
                            >
                              {TENANT_ROLE_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.value}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-2.5 pr-4">
                            {u.identity_verified ? (
                              <span className="rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-semibold text-[#059669]">
                                Verificado
                              </span>
                            ) : (
                              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                                Pendiente 1er ingreso
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 pr-4">
                            {u.erased_at ? (
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                                Suprimido (LFPDPPP)
                              </span>
                            ) : u.lfpdppp_blocked_at ? (
                              <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[11px] font-semibold text-[#0284C7]">
                                Bloqueado Art. 26
                              </span>
                            ) : u.is_active ? (
                              <span className="rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-semibold text-[#059669]">
                                Activo
                              </span>
                            ) : (
                              <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                                Suspendido
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 text-right">
                            {u.user_id !== session?.user_id && !u.erased_at && (
                              <button
                                type="button"
                                onClick={() => setErasureUserId(u.user_id)}
                                className="rounded-lg border border-rose-200 px-3 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50"
                              >
                                Baja / LFPDPPP
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Directorio de Contactos Externos */}
          <div className="space-y-3 border-t border-slate-200 pt-4">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#0F172A]">
              Directorio de Firmantes Externos ({externalContacts.length})
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!extEmail.trim() || !extName.trim()) return;
                setSavingExt(true);
                setUserMgmtMsg(null);
                try {
                  await upsertExternalContact({
                    email: extEmail.trim(),
                    full_name: extName.trim(),
                    phone: extPhone.trim() || undefined,
                    default_quality: extQuality.trim() || undefined,
                  });
                  setExtEmail("");
                  setExtName("");
                  setExtPhone("");
                  setExtQuality("");
                  setUserMgmtMsg("Contacto externo guardado en el directorio de la empresa.");
                  await loadAll();
                } catch (err: unknown) {
                  setUserMgmtMsg(err instanceof Error ? err.message : "No se pudo guardar el contacto.");
                } finally {
                  setSavingExt(false);
                }
              }}
              className="grid gap-2 sm:grid-cols-5"
            >
              <input
                type="email"
                required
                value={extEmail}
                onChange={(e) => setExtEmail(e.target.value)}
                placeholder="externo@cliente.mx"
                className="rounded-[10px] border border-[#CBD5E1] px-3 py-1.5 text-xs"
              />
              <input
                type="text"
                required
                value={extName}
                onChange={(e) => setExtName(e.target.value)}
                placeholder="Nombre completo"
                className="rounded-[10px] border border-[#CBD5E1] px-3 py-1.5 text-xs"
              />
              <input
                type="text"
                value={extPhone}
                onChange={(e) => setExtPhone(e.target.value)}
                placeholder="WhatsApp (+52...)"
                className="rounded-[10px] border border-[#CBD5E1] px-3 py-1.5 text-xs"
              />
              <input
                type="text"
                value={extQuality}
                onChange={(e) => setExtQuality(e.target.value)}
                placeholder="Calidad (ej. Proveedor)"
                className="rounded-[10px] border border-[#CBD5E1] px-3 py-1.5 text-xs"
              />
              <button
                type="submit"
                disabled={savingExt}
                className="rounded-[10px] border border-[#0284C7] bg-white px-3 py-1.5 text-xs font-semibold text-[#0284C7] hover:bg-[#E0F2FE]/40"
              >
                {savingExt ? "Guardando..." : "+ Alta Externo"}
              </button>
            </form>

            {externalContacts.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-4">Contacto Externo</th>
                      <th className="py-2 pr-4">WhatsApp / Tel.</th>
                      <th className="py-2 pr-4">Calidad habitual</th>
                      <th className="py-2 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {externalContacts.map((c) => (
                      <tr key={c.contact_id}>
                        <td className="py-2 pr-4">
                          <div className="font-semibold text-slate-900">{c.full_name}</div>
                          <div className="font-mono text-[11px] text-slate-500">{c.email}</div>
                        </td>
                        <td className="py-2 pr-4 font-mono text-[11px] text-slate-600">{c.phone || "—"}</td>
                        <td className="py-2 pr-4 text-slate-700">{c.default_quality || "—"}</td>
                        <td className="py-2 text-right">
                          <button
                            type="button"
                            onClick={async () => {
                              await deleteExternalContact(c.contact_id);
                              await loadAll();
                            }}
                            className="text-[11px] font-medium text-rose-700 hover:underline"
                          >
                            Eliminar
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Bitácora Inmutable de Auditoría de la Organización (autoservicio) */}
      {session && ["OWNER", "ADMIN", "AUDITOR_VIEWER", "SUPERADMIN"].includes(session.role) && (
        <AuditLogViewer adminScope={false} />
      )}
      </main>

      {erasureUserId && (
        <UserErasureModal
          userId={erasureUserId}
          adminScope={false}
          onClose={() => setErasureUserId(null)}
          onCompleted={loadAll}
        />
      )}

      {/* Modal Vaciar Papelera con Palabra Variable y Acta de Borrado */}
      {(trashChallenge || lastCertificate) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          {lastCertificate ? (
            <div className="w-full max-w-md space-y-4 rounded-[12px] border border-emerald-300 bg-white p-6 shadow-lg">
              <h3 className="font-display text-lg font-bold text-emerald-800">
                Papelera vaciada — Borrado Irrecuperable
              </h3>
              <p className="text-xs leading-relaxed text-slate-700">
                Se destruyeron definitivamente <strong>{lastCertificate.total_files}</strong> documento(s) y se generó el{" "}
                <strong>Acta de Borrado</strong> folio{" "}
                <code className="font-mono text-slate-900">{lastCertificate.folio}</code>.
              </p>
              <p className="rounded-lg bg-slate-50 p-2.5 font-mono text-[11px] text-slate-600">
                Método: {lastCertificate.deletion_method}
                <br />
                SHA-256 Acta: {lastCertificate.certificate_sha256.slice(0, 28)}...
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLastCertificate(null)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700"
                >
                  Cerrar
                </button>
                <button
                  type="button"
                  onClick={() => downloadDeletionCertificatePdf(lastCertificate.id, lastCertificate.folio)}
                  className="rounded-lg bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800"
                >
                  Descargar Acta de Borrado (PDF)
                </button>
              </div>
            </div>
          ) : trashChallenge ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setEmptyingTrash(true);
                setActionError(null);
                try {
                  const res = await emptyDocumentsTrash(trashConfirmInput);
                  setTrashChallenge(null);
                  setTrashConfirmInput("");
                  setLastCertificate(res.certificate);
                  await loadAll();
                } catch (err) {
                  setActionError(err instanceof Error ? err.message : "No se pudo vaciar la papelera.");
                } finally {
                  setEmptyingTrash(false);
                }
              }}
              className="w-full max-w-md space-y-4 rounded-[12px] border border-[#DC2626]/40 bg-white p-6 shadow-lg"
            >
              <h3 className="font-display text-lg font-bold text-[#DC2626]">
                Vaciar Papelera Definitivamente
              </h3>
              <p className="text-xs leading-relaxed text-slate-700">
                Vas a destruir físicamente los <strong>{trashedDocs.length}</strong> documento(s) en papelera. Esta acción es{" "}
                <strong>irrecuperable</strong> y generará un <strong>Acta de Borrado PDF</strong> con el método aplicado.
              </p>
              <label className="block space-y-1.5 text-xs">
                <span className="font-semibold text-slate-900">
                  Introduce la palabra variable{" "}
                  <code className="rounded bg-rose-50 px-1.5 py-0.5 font-mono text-[#DC2626]">
                    {trashChallenge.challenge_word}
                  </code>{" "}
                  para continuar:
                </span>
                <input
                  type="text"
                  required
                  value={trashConfirmInput}
                  onChange={(e) => setTrashConfirmInput(e.target.value)}
                  placeholder={trashChallenge.challenge_word}
                  className="w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 font-mono text-xs uppercase outline-none focus:border-[#DC2626]"
                />
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setTrashChallenge(null);
                    setTrashConfirmInput("");
                  }}
                  className="rounded-[10px] border border-[#CBD5E1] px-4 py-2 text-xs font-semibold text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={
                    emptyingTrash ||
                    trashConfirmInput.trim().toUpperCase() !== trashChallenge.challenge_word
                  }
                  className="rounded-[10px] bg-[#DC2626] px-4 py-2 text-xs font-semibold text-white disabled:bg-slate-300"
                >
                  {emptyingTrash ? "Destruyendo..." : "Vaciar Papelera y Emitir Acta"}
                </button>
              </div>
            </form>
          ) : null}
        </div>
      )}
    </div>
  );
}
