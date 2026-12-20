"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import {
  getCurrentSession,
  getNotificationPrefs,
  NotificationPrefs,
  updateNotificationPrefs,
  UserSession,
} from "@/lib/api";

export default function PreferencesPage() {
  const router = useRouter();
  const [session, setSession] = useState<UserSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [prefs, setPrefs] = useState<NotificationPrefs>({
    disable_all_external: false,
    email_on_completed: true,
    email_on_declined: true,
    email_on_name_adjusted: true,
    mobile_on_completed_channel: "NONE",
    notify_phone: "",
  });
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([getCurrentSession(), getNotificationPrefs()])
      .then(([me, nPrefs]) => {
        if (!me) {
          router.replace("/login");
          return;
        }
        setSession(me);
        setPrefs(nPrefs);
      })
      .catch(() => router.replace("/login"))
      .finally(() => setLoading(false));
  }, [router]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    setErrorMsg(null);
    try {
      const updated = await updateNotificationPrefs(prefs);
      setPrefs(updated);
      setSavedMsg("Preferencias guardadas correctamente.");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "No se pudieron guardar las preferencias."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <SiteHeader />

      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        {loading || !session ? (
          <div className="rounded-[12px] border border-[#CBD5E1] bg-white p-8 text-center text-sm text-[#64748B]">
            Cargando preferencias...
          </div>
        ) : (
          <div className="space-y-6">
            <div>
              <h1 className="font-display text-2xl font-extrabold text-[#0F172A]">
                Preferencias de Usuario
              </h1>
              <p className="mt-1 text-sm text-[#475569]">
                Configura cómo deseas recibir avisos de tus documentos en FideSign ({session.email}).
              </p>
            </div>

            <section className="space-y-4 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs">
              <div>
                <h2 className="font-display text-base font-bold text-[#0F172A]">
                  Preferencias de Notificaciones
                </h2>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Las notificaciones dentro de la aplicación (campanita 🔔) siempre permanecen activas. Aquí decides qué avisos externos deseas recibir.
                </p>
              </div>

              {errorMsg && (
                <div className="rounded-[10px] border border-[#FCA5A5] bg-[#FEF2F2] p-3 text-xs text-[#DC2626]">
                  {errorMsg}
                </div>
              )}

              <form onSubmit={handleSave} className="space-y-4 text-xs">
                <label className="flex items-start gap-2.5 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                  <input
                    type="checkbox"
                    checked={prefs.disable_all_external}
                    onChange={(e) =>
                      setPrefs((p) => ({ ...p, disable_all_external: e.target.checked }))
                    }
                    className="mt-0.5 rounded border-[#CBD5E1]"
                  />
                  <div>
                    <div className="font-semibold text-[#0F172A]">
                      Deshabilitar todas las notificaciones externas (solo en la aplicación)
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#64748B]">
                      No recibirás correos, WhatsApp ni SMS; consultarás todo desde la campanita 🔔 en FideSign.
                    </div>
                  </div>
                </label>

                {!prefs.disable_all_external && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2.5 rounded-[10px] border border-[#E2E8F0] p-3.5">
                      <div className="font-semibold text-[#0F172A]">
                        Avisos por correo electrónico
                      </div>
                      <label className="flex items-center gap-2 text-[#334155]">
                        <input
                          type="checkbox"
                          checked={prefs.email_on_completed}
                          onChange={(e) =>
                            setPrefs((p) => ({ ...p, email_on_completed: e.target.checked }))
                          }
                          className="rounded border-[#CBD5E1]"
                        />
                        Al completarse todas las firmas de un documento
                      </label>
                      <label className="flex items-center gap-2 text-[#334155]">
                        <input
                          type="checkbox"
                          checked={prefs.email_on_declined}
                          onChange={(e) =>
                            setPrefs((p) => ({ ...p, email_on_declined: e.target.checked }))
                          }
                          className="rounded border-[#CBD5E1]"
                        />
                        Si algún firmante rechaza la solicitud
                      </label>
                      <label className="flex items-center gap-2 text-[#334155]">
                        <input
                          type="checkbox"
                          checked={prefs.email_on_name_adjusted}
                          onChange={(e) =>
                            setPrefs((p) => ({
                              ...p,
                              email_on_name_adjusted: e.target.checked,
                            }))
                          }
                          className="rounded border-[#CBD5E1]"
                        />
                        Cuando un firmante ajuste su nombre antes de firmar
                      </label>
                    </div>

                    <div className="space-y-2.5 rounded-[10px] border border-[#E2E8F0] p-3.5">
                      <div className="font-semibold text-[#0F172A]">
                        Aviso por WhatsApp o SMS (solo al concluir firma)
                      </div>
                      <select
                        value={prefs.mobile_on_completed_channel}
                        onChange={(e) =>
                          setPrefs((p) => ({
                            ...p,
                            mobile_on_completed_channel: e.target.value as
                              | "NONE"
                              | "WHATSAPP"
                              | "SMS",
                          }))
                        }
                        className="w-full rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
                      >
                        <option value="NONE">No enviar aviso al móvil</option>
                        <option value="WHATSAPP">WhatsApp al concluir un documento</option>
                        <option value="SMS">SMS al concluir un documento</option>
                      </select>
                      {prefs.mobile_on_completed_channel !== "NONE" && (
                        <input
                          type="tel"
                          placeholder="Teléfono con +52 (ej. +525512345678)"
                          value={prefs.notify_phone || ""}
                          onChange={(e) =>
                            setPrefs((p) => ({ ...p, notify_phone: e.target.value }))
                          }
                          className="w-full rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs text-[#0F172A]"
                        />
                      )}
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-3">
                  <button
                    type="submit"
                    disabled={saving}
                    className="rounded-[10px] bg-[#0F172A] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-[#1E293B] disabled:opacity-50"
                  >
                    {saving ? "Guardando..." : "Guardar preferencias"}
                  </button>
                  {savedMsg && <span className="text-xs font-medium text-[#059669]">{savedMsg}</span>}
                </div>
              </form>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
