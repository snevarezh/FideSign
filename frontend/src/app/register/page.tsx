"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { GoogleLogoIcon } from "@/components/GoogleLogoIcon";
import { SiteHeader } from "@/components/SiteHeader";
import { getGoogleLoginUrl, registerAccount } from "@/lib/api";

const PLANS_INFO = [
  {
    code: "FREE",
    title: "Free / Sandbox",
    price: "$0 MXN",
    limits: "5 firmas/mes · 50 verificaciones/mes · 15 docs",
    features: "Firma e.firma SAT Zero-Knowledge + Portal QR público",
  },
  {
    code: "PRO",
    title: "Pro (PyME & Developer)",
    price: "Bajo demanda",
    limits: "100 firmas/mes · 1,000 verificaciones/mes · 500 docs",
    features: "API Keys B2B · Retención GCS configurable · Webhooks · Multi-Firmante",
  },
  {
    code: "ENTERPRISE",
    title: "Enterprise",
    price: "A la medida",
    limits: "500+ firmas/mes · Aprobaciones ilimitadas",
    features: "Todo Pro + Expedientes Vault + Digitalización IA + NOM-151 TSA",
  },
];

export default function RegisterPage() {
  const [firstName, setFirstName] = useState("");
  const [lastName1, setLastName1] = useState("");
  const [lastName2, setLastName2] = useState("");
  const [tenantName, setTenantName] = useState("");
  const [rfc, setRfc] = useState("");
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [devVerifyUrl, setDevVerifyUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const qEmail = sp.get("email");
    const qName = sp.get("name");
    if (qEmail) setEmail(qEmail);
    if (qName) {
      const parts = qName.trim().split(/\s+/).filter(Boolean);
      if (parts.length >= 3) {
        setLastName2(parts[parts.length - 1]);
        setLastName1(parts[parts.length - 2]);
        setFirstName(parts.slice(0, -2).join(" "));
      } else if (parts.length === 2) {
        setFirstName(parts[0]);
        setLastName1(parts[1]);
      } else if (parts.length === 1) {
        setFirstName(parts[0]);
      }
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !firstName.trim() || !lastName1.trim()) return;
    const combinedFullName = [firstName.trim(), lastName1.trim(), lastName2.trim()]
      .filter(Boolean)
      .join(" ");
    const resolvedTenant =
      tenantName.trim() || `Espacio de ${firstName.trim()} ${lastName1.trim()}`;
    setLoading(true);
    setError(null);
    setSentMessage(null);
    setDevVerifyUrl(null);

    try {
      const res = await registerAccount({
        email: email.trim(),
        fullName: combinedFullName,
        tenantName: resolvedTenant,
        rfc: rfc.trim() || undefined,
      });
      setSentMessage(res.message);
      if (res.dev_verify_url) setDevVerifyUrl(res.dev_verify_url);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Error al registrar cuenta.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <SiteHeader active="login" />

      <main className="mx-auto grid max-w-5xl gap-8 px-4 py-12 sm:px-6 lg:grid-cols-12">
        <section className="space-y-5 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs lg:col-span-6">
          <div>
            <span className="inline-block rounded-full bg-[#E0F2FE] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E3A8A]">
              Alta de Cuenta y Organización
            </span>
            <h1 className="font-display mt-2 text-2xl font-bold text-[#0F172A]">
              Crear cuenta en FideSign
            </h1>
            <p className="mt-1 text-xs text-[#334155]">
              Comienza gratis con el plan Free (5 firmas/mes) sin tarjeta ni trámites.
              Puedes escalar a Pro o Enterprise cuando tu operación lo requiera.
            </p>
          </div>

          <a
            href={getGoogleLoginUrl()}
            className="flex w-full items-center justify-center gap-2.5 rounded-[10px] border border-[#CBD5E1] bg-white px-4 py-2.5 text-sm font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC]"
          >
            <GoogleLogoIcon className="h-[18px] w-[18px] shrink-0" />
            <span>Registrarse con Google</span>
          </a>

          <div className="relative flex items-center py-1">
            <div className="grow border-t border-[#CBD5E1]" />
            <span className="mx-3 shrink text-xs text-[#334155]">
              o registra tu empresa con correo
            </span>
            <div className="grow border-t border-[#CBD5E1]" />
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="grid gap-2.5 sm:grid-cols-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[#334155]">
                  Nombre(s) *
                </span>
                <input
                  type="text"
                  required
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  placeholder="Ej. María Elena"
                  className="w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#0284C7]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[#334155]">
                  Primer apellido *
                </span>
                <input
                  type="text"
                  required
                  value={lastName1}
                  onChange={(e) => setLastName1(e.target.value)}
                  placeholder="Ej. Gómez"
                  className="w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#0284C7]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[#334155]">
                  2° apellido (opcional)
                </span>
                <input
                  type="text"
                  value={lastName2}
                  onChange={(e) => setLastName2(e.target.value)}
                  placeholder="Opcional"
                  className="w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#0284C7]"
                />
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[#334155]">
                  Empresa / organización (opcional)
                </span>
                <input
                  type="text"
                  value={tenantName}
                  onChange={(e) => setTenantName(e.target.value)}
                  placeholder="Uso personal si se deja vacío"
                  className="w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#0284C7]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-[#334155]">
                  RFC (opcional)
                </span>
                <input
                  type="text"
                  maxLength={13}
                  value={rfc}
                  onChange={(e) => setRfc(e.target.value.toUpperCase())}
                  placeholder="GOME850412AB1"
                  className="w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 font-mono text-sm text-[#0F172A] outline-none focus:border-[#0284C7]"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-[#334155]">
                Correo electrónico corporativo o personal
              </span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nombre@empresa.mx"
                className="w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#0284C7]"
              />
            </label>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-[10px] bg-[#0284C7] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0369A1] disabled:bg-slate-300"
            >
              {loading ? "Creando cuenta..." : "Crear cuenta y enviar Magic Link"}
            </button>
          </form>

          {error && (
            <div className="rounded-[10px] border border-[#DC2626]/40 bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
              {error}
            </div>
          )}

          {sentMessage && (
            <div className="space-y-2 rounded-[10px] border border-[#059669]/40 bg-[#ECFDF5] p-3 text-xs text-[#065F46]">
              <p>{sentMessage}</p>
              {devVerifyUrl && (
                <p>
                  <span className="font-semibold">Modo DEV:</span>{" "}
                  <a href={devVerifyUrl} className="underline">
                    Abrir enlace de activación
                  </a>
                </p>
              )}
            </div>
          )}

          <p className="text-center text-xs text-[#334155]">
            ¿Ya tienes cuenta?{" "}
            <Link href="/login" className="font-semibold text-[#0284C7] hover:underline">
              Iniciar sesión &rarr;
            </Link>
          </p>
        </section>

        <aside className="space-y-4 lg:col-span-6">
          <div className="rounded-[12px] bg-[#0F172A] p-6 text-white">
            <h2 className="font-display text-lg font-bold">
              Planes y Capacidades por Nivel
            </h2>
            <p className="mt-1 text-xs text-slate-300">
              Cada organización inicia en <strong>Free / Sandbox</strong> y puede escalar
              cuotas de firmado, verificación, almacenamiento e integraciones.
            </p>
          </div>

          <div className="space-y-3">
            {PLANS_INFO.map((p) => (
              <div
                key={p.code}
                className="rounded-[12px] border border-[#CBD5E1] bg-white p-4 shadow-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-sm font-bold text-[#0F172A]">
                    {p.title}
                  </span>
                  <span className="rounded-full bg-[#E0F2FE] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#1E3A8A]">
                    {p.price}
                  </span>
                </div>
                <p className="mt-1.5 font-mono text-xs font-medium text-[#0284C7]">
                  {p.limits}
                </p>
                <p className="mt-1 text-xs text-[#334155]">{p.features}</p>
              </div>
            ))}
          </div>
        </aside>
      </main>
    </div>
  );
}
