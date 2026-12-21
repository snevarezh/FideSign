"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { UserErasureModal } from "@/components/UserErasureModal";
import {
  AdminOverviewResponse,
  AdminTechnicalOpinionItem,
  bulkImportAdminUsers,
  BulkImportUsersResult,
  createAdminUser,
  getAdminOverview,
  getAdminUsersCsvTemplateUrl,
  getCurrentSession,
  issueAdminOpinion,
  listAdminOpinions,
  topupTenantCreditsAdmin,
  updateAdminTenant,
  updateAdminUser,
  UserSession,
} from "@/lib/api";

export default function AdminPage() {
  const router = useRouter();
  const [session, setSession] = useState<UserSession | null>(null);
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [opinions, setOpinions] = useState<AdminTechnicalOpinionItem[]>([]);
  const [erasureUserId, setErasureUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [newEmail, setNewEmail] = useState("");
  const [newFullName, setNewFullName] = useState("");
  const [newTenantName, setNewTenantName] = useState("");
  const [newRole, setNewRole] = useState("OWNER");
  const [newPlan, setNewPlan] = useState("free");
  const [creatingUser, setCreatingUser] = useState(false);

  const [bulkTenantId, setBulkTenantId] = useState("");
  const [bulkFile, setBulkFile] = useState<File | null>(null);
  const [bulkImporting, setBulkImporting] = useState(false);
  const [bulkResult, setBulkResult] = useState<BulkImportUsersResult | null>(null);

  const loadAdmin = async () => {
    const me = await getCurrentSession();
    if (!me) {
      router.replace("/login");
      return;
    }
    if (!me.is_superadmin && me.role !== "SUPERADMIN") {
      router.replace("/dashboard");
      return;
    }
    setSession(me);
    const [data, ops] = await Promise.all([getAdminOverview(), listAdminOpinions()]);
    setOverview(data);
    setOpinions(ops);
    setLoading(false);
  };

  useEffect(() => {
    loadAdmin().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : "Acceso denegado.");
      setLoading(false);
    });
  }, [router]);

  const handlePlanChange = async (tenantId: string, plan: string) => {
    setError(null);
    setStatusMsg(null);
    try {
      await updateAdminTenant(tenantId, { plan });
      setOverview(await getAdminOverview());
      setStatusMsg("Plan de organización actualizado.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Error al actualizar plan.");
    }
  };

  const handleRoleChange = async (userId: string, role: string) => {
    setError(null);
    setStatusMsg(null);
    try {
      await updateAdminUser(userId, { role });
      setOverview(await getAdminOverview());
      setStatusMsg("Rol de usuario actualizado.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Error al actualizar rol.");
    }
  };

  const handleToggleActive = async (userId: string, current: boolean) => {
    setError(null);
    setStatusMsg(null);
    try {
      await updateAdminUser(userId, { is_active: !current });
      setOverview(await getAdminOverview());
      setStatusMsg("Estado del usuario actualizado.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Error al cambiar estado.");
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail.trim() || !newFullName.trim()) return;
    setCreatingUser(true);
    setError(null);
    setStatusMsg(null);
    try {
      await createAdminUser({
        email: newEmail.trim(),
        full_name: newFullName.trim(),
        tenant_name: newTenantName.trim() || undefined,
        role: newRole,
        plan: newPlan,
      });
      setNewEmail("");
      setNewFullName("");
      setNewTenantName("");
      setOverview(await getAdminOverview());
      setStatusMsg("Usuario y organización creados correctamente.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "No se pudo crear el usuario.");
    } finally {
      setCreatingUser(false);
    }
  };

  const handleBulkImport = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetTenant = bulkTenantId || overview?.tenants[0]?.tenant_id || "";
    if (!targetTenant || !bulkFile) return;
    setBulkImporting(true);
    setError(null);
    setStatusMsg(null);
    setBulkResult(null);
    try {
      const res = await bulkImportAdminUsers(targetTenant, bulkFile);
      setBulkResult(res);
      setBulkFile(null);
      setOverview(await getAdminOverview());
      setStatusMsg(
        `Importación completada: ${res.created_internal} internos, ${res.created_external} externos, ${res.updated} actualizados.`
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Error al importar plantilla CSV.");
    } finally {
      setBulkImporting(false);
    }
  };

  const handleTopupCredits = async (tenantId: string, tenantName: string) => {
    const raw = window.prompt(`Monto en MXN a abonar a "${tenantName}":`, "500");
    if (!raw) return;
    const amount = parseFloat(raw);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Ingresa un monto numérico mayor a 0.");
      return;
    }
    setError(null);
    setStatusMsg(null);
    try {
      const res = await topupTenantCreditsAdmin(tenantId, amount, "Abono administrativo desde /admin");
      setOverview(await getAdminOverview());
      setStatusMsg(`Saldo abonado a ${tenantName}. Nuevo saldo: $${res.credit_balance_mxn.toFixed(2)} MXN`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "No se pudo abonar el saldo.");
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
        <SiteHeader active="dashboard" />
        <main className="mx-auto max-w-6xl px-4 py-12 text-center text-sm text-[#334155]">
          Cargando panel de Administrador FideSign...
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <SiteHeader active="dashboard" />

      <main className="mx-auto max-w-6xl space-y-8 px-4 py-10 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#CBD5E1] pb-5">
          <div>
            <span className="inline-block rounded-full bg-[#4F46E5]/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#4F46E5]">
              SUPERADMIN · SIN RESTRICCIONES
            </span>
            <h1 className="font-display mt-1 text-2xl font-bold text-[#0F172A]">
              Administración Global de FideSign
            </h1>
            <p className="text-xs text-[#334155]">
              Sesión activa: {session?.email} · Control total de organizaciones, planes y roles.
            </p>
          </div>
          <Link
            href="/dashboard"
            className="rounded-[10px] border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
          >
            &larr; Volver a Mi Panel
          </Link>
        </div>

        {error && (
          <div className="rounded-[10px] border border-[#DC2626]/40 bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
            {error}
          </div>
        )}
        {statusMsg && (
          <div className="rounded-[10px] border border-[#059669]/40 bg-[#ECFDF5] p-3 text-xs text-[#065F46]">
            {statusMsg}
          </div>
        )}

        {overview && (
          <>
            {/* Alta rápida de usuario / organización */}
            <section className="space-y-4 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs">
              <h2 className="font-display text-base font-bold text-[#0F172A]">
                Registrar Nuevo Usuario u Organización
              </h2>
              <form onSubmit={handleCreateUser} className="grid gap-3 sm:grid-cols-6">
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="correo@empresa.mx"
                  className="rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-xs sm:col-span-2"
                />
                <input
                  type="text"
                  required
                  value={newFullName}
                  onChange={(e) => setNewFullName(e.target.value)}
                  placeholder="Nombre completo"
                  className="rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={newTenantName}
                  onChange={(e) => setNewTenantName(e.target.value)}
                  placeholder="Empresa / Tenant"
                  className="rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-xs"
                />
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value)}
                  className="rounded-[10px] border border-[#CBD5E1] bg-white px-2.5 py-2 text-xs"
                >
                  {overview.available_roles.map((r) => (
                    <option key={r} value={r}>
                      Rol: {r}
                    </option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <select
                    value={newPlan}
                    onChange={(e) => setNewPlan(e.target.value)}
                    className="w-full rounded-[10px] border border-[#CBD5E1] bg-white px-2.5 py-2 text-xs"
                  >
                    {overview.available_plans.map((p) => (
                      <option key={p} value={p}>
                        {p.toUpperCase()}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    disabled={creatingUser}
                    className="shrink-0 rounded-[10px] bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1]"
                  >
                    {creatingUser ? "..." : "Crear"}
                  </button>
                </div>
              </form>

              <div className="mt-4 border-t border-slate-200 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-xs font-bold text-[#0F172A]">
                      Carga Masiva de Usuarios y Contactos Externos (Plantilla CSV)
                    </h3>
                    <p className="text-[11px] text-slate-600">
                      Descarga la plantilla oficial, llénala con usuarios <code className="font-mono">INTERNAL</code> o{" "}
                      <code className="font-mono">EXTERNAL</code> y cárgala en la empresa seleccionada.
                    </p>
                  </div>
                  <a
                    href={getAdminUsersCsvTemplateUrl()}
                    className="rounded-[10px] border border-[#0284C7] bg-[#E0F2FE]/40 px-3 py-1.5 text-xs font-semibold text-[#0284C7] hover:bg-[#E0F2FE]"
                  >
                    Descargar plantilla CSV
                  </a>
                </div>
                <form onSubmit={handleBulkImport} className="mt-3 flex flex-wrap items-center gap-2">
                  <select
                    value={bulkTenantId || overview.tenants[0]?.tenant_id || ""}
                    onChange={(e) => setBulkTenantId(e.target.value)}
                    className="rounded-[10px] border border-[#CBD5E1] bg-white px-2.5 py-2 text-xs"
                  >
                    {overview.tenants.map((t) => (
                      <option key={t.tenant_id} value={t.tenant_id}>
                        {t.name} ({t.plan.toUpperCase()})
                      </option>
                    ))}
                  </select>
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    onChange={(e) => setBulkFile(e.target.files?.[0] || null)}
                    className="text-xs text-slate-600 file:mr-2 file:rounded-[8px] file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold"
                  />
                  <button
                    type="submit"
                    disabled={!bulkFile || bulkImporting}
                    className="rounded-[10px] bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {bulkImporting ? "Importando..." : "Cargar plantilla CSV"}
                  </button>
                </form>
                {bulkResult && (
                  <div className="mt-3 rounded-[10px] border border-slate-200 bg-slate-50 p-3 text-xs">
                    <p className="font-semibold text-[#0F172A]">
                      Resultado ({bulkResult.total_rows} filas): {bulkResult.created_internal} internos creados ·{" "}
                      {bulkResult.created_external} externos creados · {bulkResult.updated} actualizados ·{" "}
                      {bulkResult.errors.length} errores.
                    </p>
                    {bulkResult.errors.length > 0 && (
                      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] text-rose-700">
                        {bulkResult.errors.slice(0, 8).map((errItem, idx) => (
                          <li key={idx}>
                            Fila {errItem.row} ({errItem.email || "sin correo"}): {errItem.error}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            </section>

            {/* Organizaciones y Planes */}
            <section className="space-y-3 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs">
              <h2 className="font-display text-base font-bold text-[#0F172A]">
                Organizaciones / Tenants ({overview.tenants.length})
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#CBD5E1] text-[#334155]">
                    <tr>
                      <th className="py-2 pr-3">Organización</th>
                      <th className="py-2 pr-3">Usuarios</th>
                      <th className="py-2 pr-3">Firmas mes</th>
                      <th className="py-2 pr-3">Expedientes</th>
                      <th className="py-2 pr-3">Retención</th>
                      <th className="py-2">Plan asignado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {overview.tenants.map((t) => (
                      <tr key={t.tenant_id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold text-[#0F172A]">{t.name}</div>
                          <div className="font-mono text-[10px] text-[#334155]">
                            {t.tenant_id}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono">{t.users_count}</td>
                        <td className="py-2.5 pr-3 font-mono">{t.signatures_this_month}</td>
                        <td className="py-2.5 pr-3 font-mono">{t.stored_documents}</td>
                        <td className="py-2.5 pr-3 font-mono">
                          {t.retention_days === null || t.retention_days === undefined
                            ? "∞"
                            : `${t.retention_days}d`}
                        </td>
                        <td className="py-2.5 flex items-center gap-2">
                          <select
                            value={t.plan}
                            onChange={(e) => handlePlanChange(t.tenant_id, e.target.value)}
                            className="rounded-[10px] border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-semibold uppercase text-[#0F172A]"
                          >
                            {overview.available_plans.map((p) => (
                              <option key={p} value={p}>
                                {p.toUpperCase()}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => handleTopupCredits(t.tenant_id, t.name)}
                            className="rounded-[10px] border border-[#059669] bg-[#ECFDF5] px-2.5 py-1 text-xs font-semibold text-[#059669] hover:bg-[#D1FAE5]"
                          >
                            + Saldo
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Usuarios y Roles */}
            <section className="space-y-3 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs">
              <h2 className="font-display text-base font-bold text-[#0F172A]">
                Usuarios Registrados ({overview.users.length})
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#CBD5E1] text-[#334155]">
                    <tr>
                      <th className="py-2 pr-3">Usuario</th>
                      <th className="py-2 pr-3">Organización</th>
                      <th className="py-2 pr-3">Acceso</th>
                      <th className="py-2 pr-3">Rol</th>
                      <th className="py-2">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {overview.users.map((u) => (
                      <tr key={u.user_id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold text-[#0F172A]">
                            {u.full_name || "Sin nombre"}
                          </div>
                          <div className="font-mono text-[11px] text-[#334155]">
                            {u.email}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3">{u.tenant_name}</td>
                        <td className="py-2.5 pr-3 font-mono text-[11px]">
                          {u.auth_provider}
                        </td>
                        <td className="py-2.5 pr-3">
                          <select
                            value={u.role}
                            onChange={(e) => handleRoleChange(u.user_id, e.target.value)}
                            className="rounded-[10px] border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-semibold"
                          >
                            {overview.available_roles.map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleToggleActive(u.user_id, u.is_active)}
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                u.is_active
                                  ? "bg-[#ECFDF5] text-[#059669]"
                                  : "bg-[#FEF2F2] text-[#DC2626]"
                              }`}
                            >
                              {u.is_active ? "Activo" : "Suspendido"}
                            </button>
                            {u.user_id !== session?.user_id && (
                              <button
                                type="button"
                                onClick={() => setErasureUserId(u.user_id)}
                                className="rounded-lg border border-rose-200 px-2 py-0.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50"
                              >
                                Baja / LFPDPPP
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Dictámenes Técnicos Criptográficos Formales (Nivel 2) */}
            <section className="space-y-3 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs">
              <h2 className="font-display text-base font-bold text-[#0F172A]">
                Dictámenes Técnicos Formales (Nivel 2) ({opinions.length})
              </h2>
              {opinions.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No hay solicitudes de Dictamen Técnico Formal pendientes ni emitidas.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#CBD5E1] text-[#334155]">
                      <tr>
                        <th className="py-2 pr-3">Folio</th>
                        <th className="py-2 pr-3">Organización / Solicitante</th>
                        <th className="py-2 pr-3">Motivo / Destinatario</th>
                        <th className="py-2 pr-3">Estatus</th>
                        <th className="py-2 text-right">Acción</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {opinions.map((op) => (
                        <tr key={op.id}>
                          <td className="py-2.5 pr-3 font-mono font-semibold text-[#0F172A]">
                            {op.folio}
                            <div className="text-[10px] font-normal text-slate-500">
                              {op.verification_uuid.slice(0, 8)}...
                            </div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="font-semibold text-[#0F172A]">{op.tenant_name}</div>
                            <div className="font-mono text-[11px] text-[#334155]">{op.requester_email}</div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-[#0F172A]">{op.reason}</div>
                            <div className="text-[11px] text-[#475569]">
                              {op.recipient_name} {op.reference_number ? `(${op.reference_number})` : ""}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                op.status === "ISSUED"
                                  ? "bg-[#ECFDF5] text-[#059669]"
                                  : "bg-[#E0F2FE] text-[#0284C7]"
                              }`}
                            >
                              {op.status === "ISSUED" ? "Emitido" : "Pendiente"}
                            </span>
                          </td>
                          <td className="py-2.5 text-right">
                            {op.status === "PENDING_REVIEW" ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  const notes = window.prompt(
                                    `Notas técnicas de revisión para ${op.folio} (opcional):`,
                                    "Expediente verificado sin anomalias criptograficas ni de bitacora."
                                  );
                                  if (notes === null) return;
                                  setError(null);
                                  try {
                                    const res = await issueAdminOpinion(op.id, notes);
                                    setStatusMsg(`Dictamen ${res.folio} emitido y notificado al usuario.`);
                                    await loadAdmin();
                                  } catch (err) {
                                    setError(err instanceof Error ? err.message : "Error al emitir.");
                                  }
                                }}
                                className="rounded-[10px] bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E293B]"
                              >
                                Emitir Dictamen
                              </button>
                            ) : (
                              <Link
                                href={`/documents/${op.verification_uuid}`}
                                className="text-xs font-semibold text-[#0284C7] hover:underline"
                              >
                                Ver expediente →
                              </Link>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </main>

      {erasureUserId && (
        <UserErasureModal
          userId={erasureUserId}
          adminScope={true}
          onClose={() => setErasureUserId(null)}
          onCompleted={loadAdmin}
        />
      )}
    </div>
  );
}
