"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { verifyMagicLink } from "@/lib/api";

function VerifyMagicLinkContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const token = searchParams.get("token");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setError("Token de acceso no proporcionado.");
      return;
    }

    verifyMagicLink(token)
      .then(() => {
        router.replace("/dashboard");
      })
      .catch((err: unknown) => {
        setError(
          err instanceof Error
            ? err.message
            : "No se pudo validar el Magic Link."
        );
      });
  }, [token, router]);

  return (
    <main className="mx-auto max-w-md px-4 py-16 text-center sm:px-6">
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        {error ? (
          <div className="space-y-4">
            <p className="text-sm font-medium text-rose-800">{error}</p>
            <Link
              href="/login"
              className="inline-block rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white"
            >
              Solicitar nuevo Magic Link
            </Link>
          </div>
        ) : (
          <p className="text-sm text-slate-600">
            Validando tu acceso a FideSign...
          </p>
        )}
      </div>
    </main>
  );
}

export default function VerifyAuthPage() {
  return (
    <Suspense
      fallback={
        <main className="mx-auto max-w-md px-4 py-16 text-center text-sm text-slate-500">
          Cargando...
        </main>
      }
    >
      <VerifyMagicLinkContent />
    </Suspense>
  );
}
