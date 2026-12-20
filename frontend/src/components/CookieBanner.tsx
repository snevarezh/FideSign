"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

const STORAGE_KEY = "fidesign_cookie_consent";

export function CookieBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    // No mostrar dentro de widgets embebidos (?embed=1)
    if (new URLSearchParams(window.location.search).get("embed") === "1") return;
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (!saved) setVisible(true);
    } catch {
      setVisible(true);
    }
  }, []);

  const accept = (mode: "all" | "essential") => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ mode, acceptedAt: new Date().toISOString() })
      );
    } catch {
      // ignore storage errors
    }
    setVisible(false);
  };

  if (!visible) return null;

  return (
    <aside
      aria-label="Aviso de cookies"
      className="fixed right-4 bottom-4 left-4 z-40 mx-auto max-w-md rounded-[12px] border border-[#CBD5E1] bg-white/95 p-4 text-xs text-[#334155] shadow-lg backdrop-blur-md sm:left-auto"
    >
      <div className="font-display text-sm font-bold text-[#0F172A]">
        Privacidad y Cookies
      </div>
      <p className="mt-1 leading-relaxed">
        Utilizamos únicamente cookies técnicas esenciales para tu sesión segura y preferencias del sitio (sin publicidad de terceros).{" "}
        <Link
          href="/privacidad#cookies"
          className="font-semibold text-[#0284C7] hover:underline"
        >
          Ver política de privacidad
        </Link>
        .
      </p>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <button
          type="button"
          onClick={() => accept("essential")}
          className="rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-1.5 font-semibold text-[#334155] transition hover:bg-[#F8FAFC]"
        >
          Solo esenciales
        </button>
        <button
          type="button"
          onClick={() => accept("all")}
          className="rounded-[10px] bg-[#0F172A] px-3.5 py-1.5 font-semibold text-white transition hover:bg-[#1E293B]"
        >
          Entendido
        </button>
      </div>
    </aside>
  );
}
