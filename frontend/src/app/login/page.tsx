"use client";

import Link from "next/link";
import { useState } from "react";
import { GoogleLogoIcon } from "@/components/GoogleLogoIcon";
import { SiteHeader } from "@/components/SiteHeader";
import { getGoogleLoginUrl, requestMagicLink } from "@/lib/api";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [devVerifyUrl, setDevVerifyUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setLoading(true);
    setError(null);
    setSentMessage(null);
    setDevVerifyUrl(null);

    try {
      const res = await requestMagicLink(email.trim());
      setSentMessage(res.message);
      if (res.dev_verify_url) {
        setDevVerifyUrl(res.dev_verify_url);
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "No se pudo enviar el enlace."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <SiteHeader active="login" />

      <main className="mx-auto max-w-md px-4 py-14 sm:px-6">
        <section className="space-y-5 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs">
          <div>
            <span className="inline-block rounded-full bg-[#E0F2FE] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E3A8A]">
              Acceso Passwordless
            </span>
            <h1 className="font-display mt-2 text-xl font-bold text-[#0F172A]">
              Iniciar sesión sin contraseña
            </h1>
            <p className="mt-1 text-xs text-[#334155]">
              Accede a tu panel de empresa, historial de documentos, retención
              en GCS y API Keys.
            </p>
          </div>

          <a
            href={getGoogleLoginUrl()}
            className="flex w-full items-center justify-center gap-2.5 rounded-[10px] border border-[#CBD5E1] bg-white px-4 py-2.5 text-sm font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC]"
          >
            <GoogleLogoIcon className="h-[18px] w-[18px] shrink-0" />
            <span>Continuar con Google</span>
          </a>

          <div className="relative flex items-center py-1">
            <div className="grow border-t border-[#CBD5E1]" />
            <span className="mx-3 shrink text-xs text-[#334155]">
              o con Magic Link
            </span>
            <div className="grow border-t border-[#CBD5E1]" />
          </div>

          <form onSubmit={handleMagicLink} className="space-y-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[#334155]">
                Correo electrónico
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
              {loading ? "Enviando enlace..." : "Enviar Magic Link"}
            </button>
          </form>

        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
            {error}
          </div>
        )}

        {sentMessage && (
          <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-950">
            <p>{sentMessage}</p>
            {devVerifyUrl && (
              <p>
                <span className="font-semibold">Modo DEV (sin SMTP):</span>{" "}
                <a href={devVerifyUrl} className="underline">
                  Abrir enlace de acceso ahora
                </a>
              </p>
            )}
          </div>
        )}

        <p className="border-t border-[#CBD5E1] pt-3 text-center text-xs text-[#334155]">
          ¿Aún no tienes cuenta?{" "}
          <Link
            href="/register"
            className="font-semibold text-[#0284C7] hover:underline"
          >
            Registra tu empresa gratis &rarr;
          </Link>
        </p>
      </section>
      </main>
    </div>
  );
}
