import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <SiteHeader />

      <main className="mx-auto max-w-3xl space-y-6 px-4 py-10 sm:px-6">
        <div className="space-y-2">
          <span className="inline-block rounded-full bg-[#E0F2FE] px-3 py-1 text-[11px] font-semibold text-[#1E3A8A]">
            LFPDPPP · ARQUITECTURA ZERO-KNOWLEDGE
          </span>
          <h1 className="font-display text-3xl font-bold text-[#0F172A]">
            Aviso de Privacidad Integral
          </h1>
          <p className="text-xs text-[#334155]">
            Última actualización: diciembre de 2026 · Titular del servicio:{" "}
            <strong>FideSign</strong> (fidesign.mx)
          </p>
        </div>

        <article className="space-y-6 rounded-[12px] border border-[#CBD5E1] bg-white p-6 text-sm leading-relaxed text-[#334155] shadow-xs sm:p-8">
          <section className="space-y-2">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              1. Principio de Privacidad por Diseño (Zero-Knowledge)
            </h2>
            <p>
              Conforme a la Ley Federal de Protección de Datos Personales en
              Posesión de los Particulares (<strong>LFPDPPP</strong>), FideSign
              opera bajo una arquitectura criptográfica{" "}
              <strong>Zero-Knowledge</strong>: su archivo de clave privada (
              <code className="font-mono text-xs">.key</code>) y su contraseña
              de la <code className="font-mono text-xs">e.firma</code> del SAT
              se procesan exclusivamente en la memoria volátil (RAM) de su
              navegador y <strong>nunca se transmiten ni almacenan</strong> en
              nuestros servidores.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              2. Datos Personales que Recabamos
            </h2>
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                <strong>Datos de acceso, cuenta y pre-registro empresarial:</strong>{" "}
                Correo electrónico y nombre de perfil proporcionados mediante
                Google OAuth (OIDC) o Magic Link. Cuando una organización cliente
                da de alta colaboradores internos o contactos externos
                (individualmente o mediante carga masiva CSV), dicha organización
                actúa como <strong>Responsable</strong> de la licitud de esos
                datos y FideSign como <strong>Encargado</strong> del tratamiento;
                el perfil permanece como pendiente de verificación hasta que el
                titular valida directamente su correo o firma.
              </li>
              <li>
                <strong>Datos públicos del certificado (.cer):</strong> Nombre o
                razón social del titular, RFC, número de serie del certificado
                del SAT y vigencia, necesarios para validar su estado OCSP/CRL e
                integrar la firma PAdES.
              </li>
              <li>
                <strong>Evidencia técnica y bitácoras inmutables:</strong> Huellas
                criptográficas SHA-256 de los documentos, marca temporal técnica,
                dirección IP, navegador (<em>User-Agent</em>) y cadena de eventos
                de firma. Los eventos críticos de seguridad y gobernanza se
                conservan en <strong>bitácoras inmutables encadenadas por
                SHA-256</strong> en almacenamiento cifrado para garantizar el
                no-repudio.
              </li>
              <li>
                <strong>Firma Electrónica Simple (en flujos que la habiliten):</strong>{" "}
                Imagen del trazo autógrafo digital dibujado en pantalla, código
                de verificación temporal (OTP) enviado al correo electrónico o
                teléfono celular (WhatsApp/SMS) del firmante y metadatos técnicos
                de sesión (IP, navegador y fecha UTC) para acreditar el
                consentimiento.
              </li>
              <li>
                <strong>Datos Personales Sensibles y Verificación de Identidad (opcional / bajo solicitud):</strong>{" "}
                Cuando el plan o documento lo requiera y previo consentimiento
                expreso del titular, fotografía de identificación oficial vigente
                (INE, Licencia de conducir o Pasaporte) y captura facial en vivo
                (<em>selfie</em>) para reforzar la atribución de la firma. Estas
                imágenes y los trazos autógrafos se almacenan en repositorios
                aislados con acceso público bloqueado y se purgan automáticamente
                al cumplirse el plazo de retención configurado.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              3. Custodia Documental, Repositorio del Cliente y Retención Automática
            </h2>
            <p>
              Cada organización titular puede elegir entre dos modalidades de
              resguardo:
            </p>
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                <strong>Custodia cifrada en FideSign:</strong> Los PDFs y, en su
                caso, las evidencias de identificación se conservan cifrados por
                el plazo configurado automáticamente (por ejemplo, 30, 90 o 365
                días). Al vencer dicho plazo, un proceso automático ejecuta la{" "}
                <strong>purga criptográfica</strong> de los archivos binarios,
                manteniendo únicamente las huellas SHA-256 y la bitácora mínima
                indispensable para el portal de verificación QR (
                <code className="font-mono text-xs">/verify/&#123;uuid&#125;</code>
                ).
              </li>
              <li>
                <strong>Repositorio propio del Cliente (Modo Efímero / 0 días):</strong>{" "}
                Cuando el cliente configura su propio repositorio o elige modo
                efímero, FideSign entrega el documento y su paquete de evidencia
                al cliente y elimina automáticamente los archivos binarios de
                sus servidores. A partir de esa entrega,{" "}
                <strong>
                  el cliente asume íntegramente la responsabilidad legal de
                  custodia, resguardo, plazos de retención y cumplimiento
                  LFPDPPP
                </strong>{" "}
                respecto de las copias almacenadas en su infraestructura.
              </li>
            </ul>
          </section>

          <section id="cookies" className="space-y-2">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              4. Uso de Cookies y Tecnologías Similares
            </h2>
            <p>
              Conforme a la LFPDPPP, informamos que este sitio web utiliza{" "}
              <strong>cookies técnicas estrictamente necesarias</strong> (como la
              cookie de sesión segura <code className="font-mono text-xs">HttpOnly</code>)
              y almacenamiento local del navegador para recordar sus preferencias
              de acceso. FideSign no utiliza cookies publicitarias ni vende
              información de navegación a terceros. Usted puede deshabilitarlas
              desde la configuración de su navegador, aunque esto puede impedir
              el inicio de sesión.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              5. Derechos ARCO, Bloqueo Art. 26 LFPDPPP y Encargados de Infraestructura
            </h2>
            <p>
              Usted puede ejercer sus derechos de Acceso, Rectificación,
              Cancelación u Oposición (ARCO) o solicitar la baja de su cuenta y
              documentos custodiados escribiendo a{" "}
              <a
                href="mailto:privacidad@fidesign.mx"
                className="font-semibold text-[#0284C7] hover:underline"
              >
                privacidad@fidesign.mx
              </a>
              . Cuando existan documentos firmados dentro de su plazo legal de
              retención vigente, FideSign aplicará el{" "}
              <strong>bloqueo previsto en el Art. 26 de la LFPDPPP</strong>{" "}
              impidiendo nuevos usos antes de ejecutar la supresión definitiva,
              emitiendo el <strong>Acta de Destrucción PDF</strong>{" "}
              correspondiente.
            </p>
            <p>
              Para operar el servicio de forma segura (Art. 36 LFPDPPP), FideSign
              utiliza proveedores de infraestructura tecnológica bajo acuerdos de
              confidencialidad y seguridad: <strong>Google Cloud Storage</strong>{" "}
              (región <code className="font-mono text-xs">US-EAST1</code> para
              custodia cifrada y aislada de documentos, evidencias KYC y
              bitácoras inmutables), <strong>Meta WhatsApp Cloud API</strong>{" "}
              (cuando el solicitante habilita códigos OTP o notificaciones por
              WhatsApp) y servicios de correo transaccional SMTP para envío de
              invitaciones y enlaces de acceso.
            </p>
          </section>

          <div className="border-t border-[#CBD5E1] pt-4 text-xs">
            <Link
              href="/terminos"
              className="font-semibold text-[#0284C7] hover:underline"
            >
              Ver Términos y Condiciones de Uso &rarr;
            </Link>
          </div>
        </article>
      </main>
    </div>
  );
}
