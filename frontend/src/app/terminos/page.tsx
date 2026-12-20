import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";

export default function TermsOfServicePage() {
  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <SiteHeader />

      <main className="mx-auto max-w-3xl space-y-6 px-4 py-10 sm:px-6">
        <div className="space-y-2">
          <span className="inline-block rounded-full bg-[#E0F2FE] px-3 py-1 text-[11px] font-semibold text-[#1E3A8A]">
            MARCO LEGAL MEXICANO · CCOM &amp; CNPCF
          </span>
          <h1 className="font-display text-3xl font-bold text-[#0F172A]">
            Términos y Condiciones de Uso
          </h1>
          <p className="text-xs text-[#334155]">
            Última actualización: diciembre de 2026 · Plataforma{" "}
            <strong>FideSign</strong> (fidesign.mx)
          </p>
        </div>

        <article className="space-y-6 rounded-[12px] border border-[#CBD5E1] bg-white p-6 text-sm leading-relaxed text-[#334155] shadow-xs sm:p-8">
          <section className="space-y-2">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              1. Naturaleza del Servicio
            </h2>
            <p>
              FideSign provee infraestructura tecnológica para la firma
              electrónica avanzada de documentos PDF bajo el estándar{" "}
              <strong>PAdES (ISO 32000)</strong> utilizando la{" "}
              <code className="font-mono text-xs">e.firma</code> emitida por el
              Servicio de Administración Tributaria (SAT), así como herramientas
              de validación OCSP/CRL y verificación pública mediante QR.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              2. Alcance Jurídico y Niveles Probatorios
            </h2>
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                <strong>Nivel Operativo / Pericial Favorable:</strong> Las
                firmas realizadas con <code className="font-mono text-xs">e.firma</code>{" "}
                SAT satisfacen los criterios de fiabilidad funcional del{" "}
                <strong>Artículo 97 del Código de Comercio</strong> y producen
                evidencia técnica verificable pericialmente conforme a los
                artículos 308, 320, 328 y 331 fr. I del Código Nacional de
                Procedimientos Civiles y Familiares (<strong>CNPCF</strong>).
              </li>
              <li>
                <strong>Sin presunción NOM-151 por defecto:</strong> FideSign no
                es un Prestador de Servicios de Certificación (PSC) acreditado
                por la Secretaría de Economía. Salvo que el documento cuente
                explícitamente con una constancia NOM-151 / sello de tiempo de
                un PSC habilitado, el documento no incluye presunción legal de
                fecha cierta (Arts. 89 y 93 del Código de Comercio).
              </li>
              <li>
                <strong>Firma Electrónica Simple (trazo + OTP):</strong> En
                flujos multi-firmante donde la empresa organizadora habilite la
                opción de Firma Electrónica Simple para determinados
                participantes, la manifestación de voluntad se acredita mediante
                validación OTP por correo electrónico, captura de trazo en
                pantalla, huella SHA-256 y bitácora técnica (Arts. 89 y 1803 del
                Código de Comercio / CCF), con un nivel probatorio distinto al de
                la <code className="font-mono text-xs">e.firma</code> avanzada del
                SAT y etiquetado explícitamente en la evidencia del documento.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              3. Control Exclusivo y Facultades de Representación
            </h2>
            <p>
              El usuario es el único responsable de la custodia, resguardo y uso
              de sus archivos <code className="font-mono text-xs">.cer</code>,{" "}
              <code className="font-mono text-xs">.key</code> y contraseña. La
              titularidad de una <code className="font-mono text-xs">e.firma</code>{" "}
              del SAT acredita la identidad criptográfica del firmante, pero no
              sustituye los poderes o facultades de representación legal que cada
              acto jurídico requiera entre las partes.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              4. Custodia, Retención Automática y Delegación al Cliente
            </h2>
            <p>
              El cliente es responsable de definir una política de retención en
              FideSign acorde a los plazos legales de prescripción de sus actos
              jurídicos (mercantiles, civiles, laborales o fiscales) o de
              respaldar sus documentos y paquetes de evidencia pericial en su
              propio repositorio antes del vencimiento del plazo configurado.
              Cuando el cliente seleccione{" "}
              <strong>Repositorio Propio / Modo Efímero (0 días)</strong>,
              FideSign no conservará copias de los archivos ni de las
              evidencias biométricas/de identidad tras su entrega, delegándose al
              cliente toda responsabilidad de resguardo, disponibilidad probatoria
              y cumplimiento ante titulares.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              5. Uso Aceptable y Disponibilidad
            </h2>
            <p>
              Queda prohibido utilizar la plataforma o su API REST para fines
              ilícitos, suplantación de identidad o alteración de documentos ya
              firmados. La validación OCSP/CRL en vivo depende de la
              disponibilidad de los servicios públicos del SAT, aplicando
              mecanismos de resiliencia y caché de CRL cuando sea necesario.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              6. Evidencia Técnica, Informes de Auditoría y Delimitación de Responsabilidad
            </h2>
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                <strong>Naturaleza del documento:</strong> El{" "}
                <em>Informe Técnico de Auditoría</em> y el{" "}
                <em>Dictamen Técnico Criptográfico Formal</em> son{" "}
                <strong>
                  reportes de hechos y registros técnicos criptográficos
                </strong>{" "}
                procesados en la infraestructura de FideSign;{" "}
                <strong>
                  no constituyen asesoría jurídica, opinión legal ni un peritaje
                  judicial
                </strong>{" "}
                (ni implican obligación de ratificación judicial por parte de
                FideSign).
              </li>
              <li>
                <strong>Alcance de la garantía:</strong> FideSign acredita
                exclusivamente la{" "}
                <strong>
                  integridad matemática, el momento del registro y la validez
                  criptográfica/OCSP
                </strong>{" "}
                de los certificados utilizados. No avala la legalidad, veracidad
                ni el cumplimiento de las cláusulas contenidas en el documento
                firmado.
              </li>
              <li>
                <strong>Arquitectura Zero-Knowledge y custodia de credenciales:</strong>{" "}
                FideSign nunca solicita, almacena ni tiene acceso a la llave
                privada (<code className="font-mono text-xs">.key</code>) ni a la
                contraseña de la <code className="font-mono text-xs">e.firma</code>{" "}
                del firmante, por lo que no se hace responsable por el mal uso,
                préstamo o negligencia en el resguardo de dichas credenciales por
                parte del usuario.
              </li>
              <li>
                <strong>Sin cobertura de litigio:</strong> El servicio no incluye
                honorarios de abogados, peritos externos ni gastos o costas
                judiciales.
              </li>
              <li>
                <strong>Notificación oportuna:</strong> Para el{" "}
                <em>Dictamen Técnico Criptográfico Formal</em>, el cliente deberá
                solicitarlo oportunamente en cuanto exista una impugnación o
                requerimiento para permitir la revisión del expediente.
              </li>
            </ul>
          </section>

          <div className="border-t border-[#CBD5E1] pt-4 text-xs">
            <Link
              href="/privacidad"
              className="font-semibold text-[#0284C7] hover:underline"
            >
              Ver Aviso de Privacidad Integral &rarr;
            </Link>
          </div>
        </article>
      </main>
    </div>
  );
}
