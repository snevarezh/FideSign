"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  getCachedSession,
  getCurrentSession,
  HealthStatus,
  InAppNotificationItem,
  listNotifications,
  logoutSession,
  markNotificationsRead,
  UserSession,
} from "@/lib/api";

interface SiteHeaderProps {
  active?: "sign" | "verify" | "dashboard" | "login" | "vault" | "workflows" | "approvals";
  health?: HealthStatus | null;
  healthError?: string | null;
}

export function SiteHeader({ active, health, healthError }: SiteHeaderProps) {
  const router = useRouter();
  const [user, setUser] = useState<UserSession | null>(null);
  const [checkedAuth, setCheckedAuth] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifs, setNotifs] = useState<InAppNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const notifRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const cached = getCachedSession();
    if (cached) {
      setUser(cached);
      setCheckedAuth(true);
    }
  }, []);

  useEffect(() => {
    getCurrentSession()
      .then((u) => {
        setUser(u);
        if (u) {
          listNotifications()
            .then((res) => {
              setNotifs(res.items);
              setUnreadCount(res.unread_count);
            })
            .catch(() => {});
        }
      })
      .catch(() => setUser(null))
      .finally(() => setCheckedAuth(true));
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleLogout = async () => {
    await logoutSession();
    setUser(null);
    setMenuOpen(false);
    router.push("/login");
    router.refresh();
  };

  const initials = user
    ? (user.full_name || user.email)
        .split(/[\s@]+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((p) => p[0]?.toUpperCase())
        .join("")
    : "";

  return (
    <header className="sticky top-0 z-30 border-b border-[#CBD5E1] bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-2 sm:px-6">
        <Link href="/" className="flex items-center gap-3 py-0.5">
          <img
            src="/logo-fidesign.png"
            alt="FideSign"
            className="h-[66px] w-auto sm:h-[72px]"
          />
        </Link>

        {checkedAuth && user ? (
          <nav className="flex flex-wrap items-center gap-1.5 text-xs font-medium sm:gap-2 sm:text-sm">
            <Link
              href="/sign"
              className={`rounded-[10px] px-3 py-1.5 transition ${
                active === "sign" || active === "workflows"
                  ? "bg-[#E0F2FE] font-semibold text-[#0284C7]"
                  : "text-[#334155] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
              }`}
            >
              Firmar Documentos
            </Link>
            <Link
              href="/verify"
              className={`rounded-[10px] px-3 py-1.5 transition ${
                active === "verify"
                  ? "bg-[#E0F2FE] font-semibold text-[#0284C7]"
                  : "text-[#334155] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
              }`}
            >
              Verificar PDF
            </Link>
            <Link
              href="/approvals"
              className={`rounded-[10px] px-3 py-1.5 transition ${
                active === "approvals"
                  ? "bg-[#E0F2FE] font-semibold text-[#0284C7]"
                  : "text-[#334155] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
              }`}
            >
              Aprobaciones
            </Link>
            <Link
              href="/vault"
              className={`rounded-[10px] px-3 py-1.5 transition ${
                active === "vault"
                  ? "bg-[#E0F2FE] font-semibold text-[#0284C7]"
                  : "text-[#334155] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
              }`}
            >
              Expedientes
            </Link>
            <Link
              href="/dashboard"
              className={`rounded-[10px] px-3 py-1.5 transition ${
                active === "dashboard"
                  ? "bg-[#E0F2FE] font-semibold text-[#0284C7]"
                  : "text-[#334155] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
              }`}
            >
              Mi Panel
            </Link>
          </nav>
        ) : checkedAuth ? (
          <nav className="hidden flex-wrap items-center gap-2 text-xs font-medium sm:flex sm:gap-4 sm:text-sm">
            <Link
              href="/#soluciones"
              className="rounded-[10px] px-3 py-1.5 text-[#334155] transition hover:bg-[#F8FAFC] hover:text-[#0F172A]"
            >
              Soluciones
            </Link>
            <Link
              href="/#seguridad"
              className="rounded-[10px] px-3 py-1.5 text-[#334155] transition hover:bg-[#F8FAFC] hover:text-[#0F172A]"
            >
              Seguridad Legal
            </Link>
            <Link
              href="/#desarrolladores"
              className="rounded-[10px] px-3 py-1.5 text-[#334155] transition hover:bg-[#F8FAFC] hover:text-[#0F172A]"
            >
              Desarrolladores
            </Link>
            <Link
              href="/#planes"
              className="rounded-[10px] px-3 py-1.5 text-[#334155] transition hover:bg-[#F8FAFC] hover:text-[#0F172A]"
            >
              Precios
            </Link>
          </nav>
        ) : null}

        <div className="flex items-center gap-2.5">
          {checkedAuth && user && (health || healthError) && (
            <div className="hidden items-center gap-1.5 rounded-full border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1 text-[11px] sm:inline-flex">
              {health ? (
                <>
                  <span className="h-2 w-2 rounded-full bg-[#059669]" />
                  <span className="font-medium text-[#059669]">
                    API v{health.version}
                  </span>
                </>
              ) : (
                <>
                  <span className="h-2 w-2 rounded-full bg-[#D97706]" />
                  <span className="font-medium text-[#D97706]">
                    API sin conexión
                  </span>
                </>
              )}
            </div>
          )}

          {checkedAuth && user ? (
            <div className="flex items-center gap-2">
              <div className="relative" ref={notifRef}>
                <button
                  type="button"
                  onClick={() => setNotifOpen((prev) => !prev)}
                  className="relative flex h-9 w-9 items-center justify-center rounded-[10px] border border-[#CBD5E1] bg-white text-sm text-[#334155] transition hover:bg-[#F8FAFC]"
                  title="Notificaciones"
                  aria-label="Notificaciones"
                >
                  🔔
                  {unreadCount > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#0284C7] px-1 text-[10px] font-bold text-white">
                      {unreadCount > 9 ? "9+" : unreadCount}
                    </span>
                  )}
                </button>
                {notifOpen && (
                  <div className="absolute right-0 z-50 mt-2 w-80 rounded-[12px] border border-[#CBD5E1] bg-white p-3 shadow-lg">
                    <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-2">
                      <span className="text-xs font-bold text-[#0F172A]">Notificaciones</span>
                      <div className="flex items-center gap-2">
                        {unreadCount > 0 && (
                          <button
                            type="button"
                            onClick={async () => {
                              await markNotificationsRead();
                              setUnreadCount(0);
                              setNotifs((prev) => prev.map((n) => ({ ...n, is_read: true })));
                            }}
                            className="text-[11px] font-semibold text-[#0284C7] hover:underline"
                          >
                            Marcar leídas
                          </button>
                        )}
                        <Link
                          href="/preferences"
                          onClick={() => setNotifOpen(false)}
                          className="text-[11px] font-semibold text-[#64748B] hover:text-[#0F172A]"
                        >
                          Preferencias
                        </Link>
                      </div>
                    </div>
                    <div className="mt-2 max-h-72 space-y-1.5 overflow-y-auto">
                      {notifs.length === 0 ? (
                        <p className="py-4 text-center text-xs text-[#64748B]">
                          Sin notificaciones recientes.
                        </p>
                      ) : (
                        notifs.map((n) => (
                          <Link
                            key={n.id}
                            href={n.link_url || "/sign"}
                            onClick={async () => {
                              if (!n.is_read) {
                                await markNotificationsRead(n.id);
                                setUnreadCount((c) => Math.max(0, c - 1));
                                setNotifs((prev) =>
                                  prev.map((x) => (x.id === n.id ? { ...x, is_read: true } : x))
                                );
                              }
                              setNotifOpen(false);
                            }}
                            className={`block rounded-[8px] border p-2 text-xs transition ${
                              n.is_read
                                ? "border-transparent bg-white hover:bg-[#F8FAFC]"
                                : "border-[#BAE6FD] bg-[#F0F9FF]"
                            }`}
                          >
                            <div className="font-semibold text-[#0F172A]">{n.title}</div>
                            <div className="mt-0.5 text-[11px] text-[#475569]">{n.body}</div>
                            <div className="mt-1 text-[10px] text-[#94A3B8]">
                              {new Date(n.created_at).toLocaleString("es-MX")}
                            </div>
                          </Link>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((prev) => !prev)}
                className="flex items-center gap-2 rounded-[10px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC]"
                title={`Conectado como ${user.email}`}
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0F172A] text-[10px] font-bold text-white">
                  {initials || "U"}
                </span>
                <span className="hidden max-w-[140px] truncate sm:inline">
                  {user.full_name || user.email}
                </span>
                <span className="h-2 w-2 rounded-full bg-[#059669]" title="Sesión activa" />
              </button>

              {menuOpen && (
                <div className="absolute right-0 z-50 mt-2 w-68 rounded-[12px] border border-[#CBD5E1] bg-white p-3 shadow-lg">
                  <div className="border-b border-[#E2E8F0] pb-2.5">
                    <div className="text-xs font-bold text-[#0F172A] truncate">
                      {user.full_name || "Usuario FideSign"}
                    </div>
                    <div className="text-[11px] text-[#64748B] truncate">{user.email}</div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[10px] font-semibold text-[#0284C7]">
                        {user.is_superadmin
                          ? "SUPERADMIN"
                          : user.entitlements?.display_name || user.plan.toUpperCase()}
                      </span>
                      <span className="font-mono text-[10px] font-semibold text-[#059669]">
                        ${(user.entitlements?.credit_balance_mxn ?? 0).toFixed(2)} MXN
                      </span>
                    </div>
                    <div className="mt-1 text-[10px] text-[#64748B] truncate">
                      Org: {user.tenant_name}
                    </div>
                  </div>

                  <div className="mt-2 space-y-1 text-xs">
                    <Link
                      href="/dashboard"
                      onClick={() => setMenuOpen(false)}
                      className="block rounded-[8px] px-2.5 py-1.5 font-medium text-[#334155] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                    >
                      Mi Panel y Cuotas
                    </Link>
                    <Link
                      href="/preferences"
                      onClick={() => setMenuOpen(false)}
                      className="block rounded-[8px] px-2.5 py-1.5 font-medium text-[#334155] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                    >
                      Preferencias
                    </Link>
                    {user.is_superadmin && (
                      <Link
                        href="/admin"
                        onClick={() => setMenuOpen(false)}
                        className="block rounded-[8px] px-2.5 py-1.5 font-medium text-[#0284C7] hover:bg-[#F0F9FF]"
                      >
                        Administración Global
                      </Link>
                    )}
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="w-full rounded-[8px] px-2.5 py-1.5 text-left font-semibold text-[#DC2626] hover:bg-[#FEF2F2]"
                    >
                      Cerrar sesión
                    </button>
                  </div>
                </div>
              )}
              </div>
            </div>
          ) : (
            checkedAuth && active !== "login" && (
              <div className="flex items-center gap-2">
                <Link
                  href="/login"
                  className="rounded-[10px] px-3 py-2 text-xs font-semibold text-[#334155] transition hover:bg-[#F8FAFC] hover:text-[#0F172A] sm:text-sm"
                >
                  Iniciar sesión
                </Link>
                <Link
                  href="/register"
                  className="rounded-[10px] bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#1E293B] sm:text-sm"
                >
                  Crear cuenta gratis
                </Link>
              </div>
            )
          )}
        </div>
      </div>
    </header>
  );
}
