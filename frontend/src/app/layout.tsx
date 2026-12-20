import type { Metadata } from "next";
import { CookieBanner } from "@/components/CookieBanner";
import "./globals.css";

export const metadata: Metadata = {
  title: "FideSign — Certeza Jurídica y Precisión Criptográfica",
  description:
    "Plataforma Zero-Knowledge para firma electrónica avanzada PAdES con e.firma del SAT, validación OCSP/CRL y verificación pública QR.",
  icons: {
    icon: "/icon-fidesign.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es-MX">
      <body className="min-h-screen bg-[#F8FAFC] text-[#0F172A] antialiased">
        {children}
        <CookieBanner />
      </body>
    </html>
  );
}
