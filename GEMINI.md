# FideSign — Contexto Maestro del Proyecto

## 1. Visión y Objetivo
FideSign es una plataforma SaaS B2B y API REST *developer-first* en México para la firma electrónica avanzada y verificación de documentos PDF utilizando la **e.firma (FIEL)** del SAT.
- **Objetivo MVP:** Permitir a usuarios y empresas firmar documentos PDF con validez jurídica conforme a la Ley de Firma Electrónica Avanzada, validar certificados en tiempo real contra el SAT (OCSP/CRL) y exponer una API REST moderna con webhooks y verificación pública mediante QR.

## 2. Reglas Arquitectónicas y Regulatorias (Inquebrantables)
1. **Arquitectura Zero-Knowledge (Client-Side Signing):** El archivo `.key` y la contraseña de la e.firma NUNCA deben enviarse al servidor ni almacenarse. Todo el proceso de descifrado de llave privada y firma criptográfica ocurre localmente en el navegador del cliente.
2. **Estándar PAdES:** Los PDFs firmados deben incrustar la firma bajo el estándar ISO 32000 / PAdES para que sean verificables nativamente en Adobe Acrobat Reader, además de incluir una representación visual con QR y cadena digital.
3. **Desacoplamiento NOM-151:** No somos un Prestador de Servicios de Certificación (PSC) acreditado por la Secretaría de Economía. El núcleo del MVP opera de forma 100% autónoma con la e.firma del SAT. Dejar una interfaz/adaptador desacoplado (`TimestampProvider`) para integrar en Fase 2 el estampado de tiempo TSA (NOM-151) de un PSC mayorista mediante bandera opcional.
4. **Validación SAT Resiliente:** Implementar caché inteligente de CRLs y reintentos para consultas OCSP del SAT debido a la latencia intermitente de los servicios gubernamentales.

## 3. Stack Tecnológico
- **Frontend & Firmador Web:** Next.js (App Router, TypeScript), Tailwind CSS, `pdf-lib`, `node-forge` / WebCrypto API.
- **Backend & Motor PDF/OCSP:** Python (FastAPI) + `pyHanko` para ensamblaje PAdES y validación OCSP/CRL.
- **Base de Datos & Auth:** PostgreSQL (Supabase) con aislamiento multi-tenant (RLS) y almacenamiento cifrado para PDFs.
- **Despliegue:** Docker / Docker Compose.

## 4. Estructura de Fases
- **Fase 1 (MVP):** Firmador web client-side con e.firma, validación OCSP/CRL SAT, generación de PDF PAdES con QR y portal público de verificación.
- **Fase 2 (API B2B):** Gestión de API Keys, flujo multi-firmante, envío de invitaciones y webhooks (`document.signed`).
- **Fase 3 (Enterprise):** Conector opcional NOM-151 (TSA PSC) y firma híbrida (e.firma + firma simple/biométrica).