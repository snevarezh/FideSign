"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { checkBackendHealth, getCurrentSession, HealthStatus, UserSession } from "@/lib/api";

const CinematicBackground = dynamic(
  () => import("@/components/CinematicBackground").then((m) => m.CinematicBackground),
  { ssr: false }
);

export default function LandingPage() {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [user, setUser] = useState<UserSession | null>(null);

  useEffect(() => {
    checkBackendHealth().then(setHealth).catch(() => null);
    getCurrentSession().then(setUser).catch(() => null);
  }, []);

  return (
    <div className="relative flex min-h-screen flex-col text-[#0F172A]">
      <CinematicBackground />
      <SiteHeader health={health} />

      <main className="flex-1">
        {/* 1. Hero limpio estilo Facturify sobre fondo animado */}
        <section className="relative overflow-hidden border-b border-[#E2E8F0]/80 py-16 sm:py-24">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 sm:px-6 lg:grid-cols-12">
            <div className="space-y-6 rounded-[16px] bg-[#F8FAFC]/88 p-6 backdrop-blur-md lg:col-span-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#BAE6FD] bg-[#E0F2FE]/70 px-3.5 py-1 text-xs font-semibold text-[#0284C7]">
                <span className="h-2 w-2 animate-pulse rounded-full bg-[#059669]" />
                Firma con e.firma (SAT) · Aprobaciones · Expedientes
              </div>

              <h1 className="font-display text-4xl font-extrabold tracking-tight text-[#0F172A] sm:text-5xl sm:leading-[1.1]">
                Firma contratos y autoriza operaciones{" "}
                <span className="bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] bg-clip-text text-transparent">
                  sin compartir tus llaves
                </span>
              </h1>

              <p className="text-base leading-relaxed text-[#475569] sm:text-lg">
                Firma documentos PDF con tu <strong>e.firma del SAT</strong> directamente desde tu navegador, sin subir tu archivo <code className="font-mono text-sm text-[#0F172A]">.key</code> ni tu contraseña. Envía contratos a varios firmantes, autoriza gastos internos al instante y mantén tus expedientes en orden.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  href={user ? "/sign" : "/register"}
                  className="rounded-[10px] bg-[#0F172A] px-6 py-3 text-sm font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-[#1E293B] hover:shadow-md"
                >
                  {user ? "Ir a Firmar PDF →" : "Comenzar gratis (5 firmas/mes)"}
                </Link>
                <a
                  href="#soluciones"
                  className="rounded-[10px] border border-[#CBD5E1] bg-white px-6 py-3 text-sm font-semibold text-[#0F172A] transition hover:-translate-y-0.5 hover:bg-[#F8FAFC]"
                >
                  Ver cómo funciona
                </a>
              </div>

              <div className="flex flex-wrap gap-x-6 gap-y-2 pt-2 text-xs font-medium text-[#475569]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="font-bold text-[#059669]">✓</span> Sin tarjeta para empezar
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="font-bold text-[#059669]">✓</span> Validación ilimitada con cuenta
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="font-bold text-[#059669]">✓</span> Válido en Adobe Acrobat
                </span>
              </div>
            </div>

            {/* Visual interactivo de confianza */}
            <div className="lg:col-span-6">
              <div className="rounded-[16px] border border-[#CBD5E1] bg-white/85 p-6 shadow-lg backdrop-blur-md transition duration-300 hover:shadow-xl">
                <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-[#0F172A] font-display text-sm font-bold text-white">
                      FS
                    </div>
                    <div>
                      <div className="text-xs font-bold text-[#0F172A]">Contrato_Servicios_2026.pdf</div>
                      <div className="text-[11px] text-[#64748B]">Documento certificado · Vigencia validada ante el SAT</div>
                    </div>
                  </div>
                  <span className="rounded-full bg-[#ECFDF5] px-3 py-1 text-[11px] font-bold text-[#059669]">
                    ✓ Vigente SAT
                  </span>
                </div>

                <div className="mt-4 space-y-3">
                  <div className="flex items-center justify-between rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs transition hover:border-[#38BDF8]">
                    <div>
                      <div className="font-semibold text-[#0F172A]">Paso 1 · Representante Legal</div>
                      <div className="text-[11px] text-[#64748B]">Firmado con e.firma sin salir de su equipo</div>
                    </div>
                    <span className="rounded bg-[#ECFDF5] px-2 py-0.5 font-semibold text-[#059669]">Firmado</span>
                  </div>
                  <div className="flex items-center justify-between rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs transition hover:border-[#38BDF8]">
                    <div>
                      <div className="font-semibold text-[#0F172A]">Paso 2 · Cliente o Proveedor</div>
                      <div className="text-[11px] text-[#64748B]">Enlace directo por correo (con e.firma o firma simple)</div>
                    </div>
                    <span className="rounded bg-[#E0F2FE] px-2 py-0.5 font-semibold text-[#0284C7]">En turno</span>
                  </div>
                  <div className="flex items-center justify-between rounded-[10px] border border-[#E2E8F0] bg-[#0F172A] p-3 text-xs text-white">
                    <span className="text-[11px] text-[#38BDF8]">Historial de auditoría inalterable · Código QR</span>
                    <span className="text-[11px] text-slate-300">Respaldo Legal</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 2. Franja de Seguridad y Marco Legal */}
        <section id="seguridad" className="border-b border-[#E2E8F0]/80 bg-white/75 py-10 backdrop-blur-md">
          <div className="mx-auto grid max-w-6xl gap-6 px-4 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
            {[
              {
                title: "Privacidad Total",
                desc: "Tu archivo .key y contraseña nunca salen de tu computadora o celular.",
              },
              {
                title: "Verificación SAT en vivo",
                desc: "Comprobamos al instante que cada e.firma esté vigente y no haya sido revocada.",
              },
              {
                title: "Compatible con Adobe",
                desc: "Cualquier persona puede abrir el PDF en Adobe Acrobat y comprobar las firmas.",
              },
              {
                title: "Validez Jurídica en México",
                desc: "Diseñado bajo el Código de Comercio, LFEA y estándares periciales vigentes.",
              },
            ].map((item) => (
              <div key={item.title} className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                <div className="text-xs font-bold text-[#0284C7]">✓ {item.title}</div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#475569]">{item.desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* 3. Bloques alternados estilo Facturify */}
        <section id="soluciones" className="mx-auto max-w-6xl space-y-20 px-4 py-16 sm:px-6 sm:py-20">
          <div className="mx-auto max-w-2xl rounded-[14px] bg-[#F8FAFC]/85 px-6 py-4 text-center backdrop-blur-md">
            <h2 className="font-display text-2xl font-extrabold text-[#0F172A] sm:text-3xl">
              Una plataforma diseñada para operar con confianza
            </h2>
            <p className="mt-2 text-sm text-[#475569]">
              Desde firmar un contrato en segundos hasta ordenar el archivo digital y las autorizaciones de toda tu empresa.
            </p>
          </div>

          {/* Bloque 1: Firma Individual & Multifirma */}
          <div className="grid items-center gap-10 lg:grid-cols-12">
            <div className="space-y-4 rounded-[14px] bg-[#F8FAFC]/88 p-6 backdrop-blur-md lg:col-span-6">
              <span className="inline-block rounded-full bg-[#E0F2FE] px-3 py-1 text-[11px] font-bold text-[#0284C7]">
                MULTIFIRMA INTELIGENTE
              </span>
              <h3 className="font-display text-2xl font-bold text-[#0F172A]">
                Define quién firma primero y quién después, sin complicaciones
              </h3>
              <p className="text-sm leading-relaxed text-[#475569]">
                Organiza el orden de firma arrastrando pasos. Combina la <strong>e.firma del SAT</strong> para tus directivos con <strong>Firma Simple</strong> (código al correo y trazo en pantalla) para clientes o proveedores que no tienen FIEL, sin obligarlos a crear cuenta.
              </p>
              <ul className="space-y-1.5 text-xs text-[#334155]">
                <li>• Elige si en un paso deben firmar todos (Y) o basta con uno (O)</li>
                <li>• Ubica las firmas automáticamente o elige el lugar exacto en la hoja</li>
                <li>• Guarda el documento firmado en tu carpeta de Expedientes al concluir</li>
              </ul>
            </div>
            <div className="rounded-[12px] border border-[#CBD5E1] bg-white/85 p-5 shadow-sm backdrop-blur-md lg:col-span-6">
              <div className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between rounded-[8px] border border-[#CBD5E1] bg-[#F8FAFC] p-3">
                  <div>
                    <span className="mr-2 rounded-full bg-[#0F172A] px-2 py-0.5 text-[10px] font-bold text-white">Paso 1</span>
                    <strong>Dirección Legal</strong> · <span className="text-[#0284C7]">Basta con uno (O)</span>
                  </div>
                  <span className="text-[11px] font-semibold text-[#059669]">e.firma SAT</span>
                </div>
                <div className="flex items-center justify-between rounded-[8px] border border-[#CBD5E1] bg-[#F8FAFC] p-3">
                  <div>
                    <span className="mr-2 rounded-full bg-[#0F172A] px-2 py-0.5 text-[10px] font-bold text-white">Paso 2</span>
                    <strong>Cliente / Proveedor</strong> · <span className="text-[#64748B]">Enlace único</span>
                  </div>
                  <span className="text-[11px] font-semibold text-[#0284C7]">Firma Simple</span>
                </div>
              </div>
            </div>
          </div>

          {/* Bloque 2: Aprobaciones Internas sin PDF (Lenguaje de negocio claro) */}
          <div className="grid items-center gap-10 lg:grid-cols-12">
            <div className="order-2 rounded-[12px] border border-[#CBD5E1] bg-white p-5 shadow-sm lg:order-1 lg:col-span-6">
              <div className="rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#0F172A]">Orden de Compra #OC-2026-089</span>
                  <span className="rounded bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-bold text-[#059669]">Credencial Corporativa</span>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded border border-[#E2E8F0] bg-white p-2">
                    <span className="text-[#64748B]">Proveedor:</span> <strong>Aceros MX</strong>
                  </div>
                  <div className="rounded border border-[#E2E8F0] bg-white p-2">
                    <span className="text-[#64748B]">Monto:</span> <strong>$185,000 MXN</strong>
                  </div>
                </div>
                <div className="mt-3 flex gap-2">
                  <span className="flex-1 rounded-[8px] bg-[#059669] py-1.5 text-center font-semibold text-white">
                    Aprobar operación
                  </span>
                  <span className="rounded-[8px] border border-[#FCA5A5] bg-white px-3 py-1.5 font-semibold text-[#DC2626]">
                    Rechazar
                  </span>
                </div>
              </div>
            </div>
            <div className="order-1 space-y-4 rounded-[14px] bg-[#F8FAFC]/88 p-6 backdrop-blur-md lg:order-2 lg:col-span-6">
              <span className="inline-block rounded-full bg-[#ECFDF5] px-3 py-1 text-[11px] font-bold text-[#059669]">
                APROBACIONES INTERNAS · SIN PDF
              </span>
              <h3 className="font-display text-2xl font-bold text-[#0F172A]">
                Autoriza compras, gastos y procesos sin generar PDFs
              </h3>
              <p className="text-sm leading-relaxed text-[#475569]">
                Agiliza las autorizaciones del día a día. Cada colaborador cuenta con su propia credencial digital corporativa para aprobar órdenes de compra, presupuestos o vacaciones con un clic, ya sea desde FideSign o integrado directamente dentro de tu propio sistema.
              </p>
            </div>
          </div>

          {/* Bloque 3: Expedientes Vault */}
          <div className="grid items-center gap-10 lg:grid-cols-12">
            <div className="space-y-4 rounded-[14px] bg-[#F8FAFC]/88 p-6 backdrop-blur-md lg:col-span-6">
              <span className="inline-block rounded-full bg-[#E0F2FE] px-3 py-1 text-[11px] font-bold text-[#0284C7]">
                EXPEDIENTES EN ORDEN
              </span>
              <h3 className="font-display text-2xl font-bold text-[#0F172A]">
                Tu archivo digital ordenado y bajo tu control
              </h3>
              <p className="text-sm leading-relaxed text-[#475569]">
                Evita carpetas desordenadas: define reglas automáticas para nombrar expedientes (por año, RFC o sucursal), controla quién puede ver o borrar documentos y elige guardarlos en FideSign o en tu propio <strong>Google Drive o OneDrive</strong>.
              </p>
            </div>
            <div className="rounded-[12px] border border-[#CBD5E1] bg-white/85 p-5 shadow-sm backdrop-blur-md lg:col-span-6">
              <div className="space-y-2 text-xs text-[#334155]">
                <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-medium">📁 /Contratos / Norte / 2026</div>
                <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 pl-6">📄 Contrato_Firmado_eFirma.pdf</div>
                <div className="rounded border border-[#6EE7B7] bg-[#ECFDF5] px-3 py-2 text-[#059669]">
                  ✓ Resguardo: Nube privada cifrada (o tu Google Drive / OneDrive)
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 4. Sección Desarrolladores (Aquí sí lenguaje técnico) */}
        <section id="desarrolladores" className="border-t border-[#E2E8F0]/80 bg-[#0F172A]/85 py-16 text-white backdrop-blur-md">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-5">
              <span className="rounded-full bg-[#38BDF8]/15 px-3 py-1 font-mono text-[11px] font-semibold text-[#38BDF8]">
                PARA DESARROLLADORES · API REST
              </span>
              <h2 className="font-display text-2xl font-extrabold sm:text-3xl">
                Integra firma y aprobaciones en minutos
              </h2>
              <p className="text-sm leading-relaxed text-slate-300">
                Olvídate de programar ASN.1, CMS o reintentos ante caídas del SAT. Usa nuestra API REST con API Keys B2B, Webhooks HMAC y widget embebible.
              </p>
              <Link
                href={user ? "/dashboard" : "/register"}
                className="inline-block rounded-[10px] bg-[#38BDF8] px-5 py-2.5 text-xs font-bold text-[#0F172A] transition hover:bg-[#7DD3FC]"
              >
                {user ? "Gestionar API Keys →" : "Crear cuenta y probar API →"}
              </Link>
            </div>
            <div className="rounded-[12px] border border-slate-800 bg-slate-950/80 p-5 font-mono text-xs lg:col-span-7">
              <div className="text-slate-400">// Flujo PAdES Zero-Knowledge &amp; Aprobaciones Headless</div>
              <div className="mt-3 space-y-2">
                <div><span className="text-[#38BDF8]">POST</span> /v1/documents/prepare <span className="text-slate-400">→ SignedAttributes</span></div>
                <div><span className="text-[#38BDF8]">POST</span> /v1/documents/finalize <span className="text-slate-400">→ PDF PAdES + QR + OCSP</span></div>
                <div><span className="text-[#38BDF8]">POST</span> /v1/approvals <span className="text-slate-400">→ Flujo JSON canónico + embed iframe</span></div>
                <div><span className="text-[#059669]">GET</span>  /v1/verify/&#123;uuid&#125; <span className="text-slate-400">→ Evidencia pericial pública</span></div>
              </div>
            </div>
          </div>
        </section>

        {/* 5. Planes y Precios */}
        <section id="planes" className="py-16 sm:py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mx-auto max-w-2xl rounded-[14px] bg-white/90 px-6 py-4 text-center shadow-xs backdrop-blur-md">
              <h2 className="font-display text-2xl font-extrabold text-[#0F172A] sm:text-3xl">
                Planes claros y saldo prepago sin plazos forzosos
              </h2>
              <p className="mt-2 text-sm text-[#475569]">
                Empieza gratis con tu cuenta registrada. Si superas tu cuota mensual, abona saldo y paga solo por firma adicional según tu plan.
              </p>
            </div>

            <div className="mt-10 grid gap-6 lg:grid-cols-3">
              <div className="flex flex-col justify-between rounded-[12px] border border-[#CBD5E1] bg-[#F8FAFC] p-6 transition hover:-translate-y-1 hover:shadow-md">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-[#64748B]">Free / Sandbox</div>
                  <div className="mt-2 flex items-baseline gap-1">
                    <span className="font-display text-3xl font-extrabold text-[#0F172A]">$0</span>
                    <span className="text-xs text-[#64748B]">MXN / mes</span>
                  </div>
                  <p className="mt-2 text-xs text-[#475569]">Para profesionistas y pruebas iniciales con cuenta registrada.</p>
                  <ul className="mt-5 space-y-2 text-xs text-[#334155]">
                    <li>✓ <strong>5 firmas</strong> electrónicas / mes</li>
                    <li>✓ <strong>50 aprobaciones</strong> internas / mes</li>
                    <li>✓ <strong>Validación de PDFs ilimitada</strong></li>
                    <li>✓ Recarga de saldo opcional ($35 MXN/firma extra)</li>
                  </ul>
                </div>
                <Link
                  href="/register"
                  className="mt-6 block rounded-[10px] border border-[#0F172A] bg-white py-2.5 text-center text-xs font-semibold text-[#0F172A] transition hover:bg-[#0F172A] hover:text-white"
                >
                  Crear cuenta gratis
                </Link>
              </div>

              <div className="flex flex-col justify-between rounded-[12px] border-2 border-[#0284C7] bg-white p-6 shadow-md transition hover:-translate-y-1 hover:shadow-lg">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-[#0284C7]">Pro · PyME &amp; Dev</span>
                    <span className="rounded-full bg-[#E0F2FE] px-2.5 py-0.5 text-[10px] font-bold text-[#0284C7]">
                      MÁS POPULAR
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-1">
                    <span className="font-display text-3xl font-extrabold text-[#0F172A]">100</span>
                    <span className="text-xs font-semibold text-[#475569]">firmas / mes incluidas</span>
                  </div>
                  <p className="mt-2 text-xs text-[#475569]">Hasta 500 firmas/mes con tarifa preferencial de saldo antes de Enterprise.</p>
                  <ul className="mt-5 space-y-2 text-xs text-[#334155]">
                    <li>✓ <strong>100 firmas</strong> / mes + saldo preferencial (<strong>$18 MXN</strong>/extra)</li>
                    <li>✓ <strong>1,500 aprobaciones</strong> internas / mes ($0.50 MXN/extra)</li>
                    <li>✓ <strong>Multifirma</strong> (e.firma + Firma Simple)</li>
                    <li>✓ <strong>API, Webhooks</strong> e integración en tu sistema</li>
                  </ul>
                </div>
                <Link
                  href={user ? "/dashboard" : "/register"}
                  className="mt-6 block rounded-[10px] bg-[#0284C7] py-2.5 text-center text-xs font-semibold text-white transition hover:bg-[#0369A1]"
                >
                  {user ? "Ver Mi Panel / Saldo" : "Comenzar y activar Pro"}
                </Link>
              </div>

              <div className="flex flex-col justify-between rounded-[12px] border border-[#0F172A] bg-[#0F172A] p-6 text-white transition hover:-translate-y-1 hover:shadow-md">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-[#38BDF8]">Enterprise</div>
                  <div className="mt-2 flex items-baseline gap-1">
                    <span className="font-display text-3xl font-extrabold">500+</span>
                    <span className="text-xs text-slate-300">firmas / mes</span>
                  </div>
                  <p className="mt-2 text-xs text-slate-300">Para corporativos, financieras y alto volumen documental.</p>
                  <ul className="mt-5 space-y-2 text-xs text-slate-200">
                    <li>✓ <strong>500+ firmas</strong> / mes + tarifa preferencial ($10 MXN/extra)</li>
                    <li>✓ <strong>Aprobaciones internas ilimitadas</strong></li>
                    <li>✓ <strong>Expedientes Vault</strong> (Drive, OneDrive o nube propia)</li>
                    <li>✓ Conector opcional <strong>NOM-151 (PSC)</strong> e Intake IA</li>
                  </ul>
                </div>
                <Link
                  href="/register"
                  className="mt-6 block rounded-[10px] bg-[#38BDF8] py-2.5 text-center text-xs font-bold text-[#0F172A] transition hover:bg-[#7DD3FC]"
                >
                  Solicitar plan Enterprise
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-800 bg-[#0F172A] text-slate-300">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-6 text-xs sm:px-6">
          <div className="flex items-center gap-3">
            <span className="font-display text-sm font-bold text-white">
              Fide<span className="text-[#38BDF8]">Sign</span>
            </span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-400">Infraestructura de Firma Electrónica y Aprobaciones</span>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-slate-400">
            <Link href="/#soluciones" className="hover:text-white">Soluciones</Link>
            <Link href="/#planes" className="hover:text-white">Precios</Link>
            <Link href="/privacidad" className="hover:text-white">Privacidad</Link>
            <Link href="/terminos" className="hover:text-white">Términos</Link>
            <span>© 2026 fidesign.mx</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
