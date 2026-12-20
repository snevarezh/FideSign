# FideSign — Índice Maestro del Proyecto

## 1. Visión y Objetivo
FideSign es una plataforma SaaS B2B y API REST *developer-first* en México para la firma electrónica avanzada y verificación de documentos PDF utilizando la **e.firma (FIEL)** del SAT.
- **Objetivo MVP:** Permitir a usuarios y empresas firmar documentos PDF con validez jurídica conforme a la Ley de Firma Electrónica Avanzada (LFEA), validar certificados en tiempo real contra el SAT (OCSP/CRL) y exponer una API REST moderna con webhooks y verificación pública mediante QR.

---

## 2. Documentación Viva (Docs-as-Code) y ADRs
Todo agente o desarrollador debe consultar y mantener sincronizados los siguientes documentos:

- **Arquitectura y Flujos:** [docs/01-arquitectura-y-flujos.md](file:///c:/Antigravity/Projects/FideSign/docs/01-arquitectura-y-flujos.md)
- **Reglas de Negocio y Marco Regulatorio:** [docs/02-reglas-negocio-y-regulatorio.md](file:///c:/Antigravity/Projects/FideSign/docs/02-reglas-negocio-y-regulatorio.md)
- **Modelo de Datos y Contratos API:** [docs/03-modelo-datos-y-api.md](file:///c:/Antigravity/Projects/FideSign/docs/03-modelo-datos-y-api.md)
- **Glosario de Definiciones:** [docs/04-glosario.md](file:///c:/Antigravity/Projects/FideSign/docs/04-glosario.md)
- **Compliance y Controles (SCF):** [docs/05-compliance-y-controles.md](file:///c:/Antigravity/Projects/FideSign/docs/05-compliance-y-controles.md)
- **Branding y Sistema UX/UI (Brandbook v2.0):** [docs/06-branding-y-ux-ui.md](file:///c:/Antigravity/Projects/FideSign/docs/06-branding-y-ux-ui.md)
- **Registro de Decisiones de Arquitectura (ADRs):**
  - [ADR-001: Arquitectura Zero-Knowledge (Client-Side Signing)](file:///c:/Antigravity/Projects/FideSign/docs/adr/001-zero-knowledge-client-signing.md)
  - [ADR-002: Desacoplamiento NOM-151 vía TimestampProvider](file:///c:/Antigravity/Projects/FideSign/docs/adr/002-desacoplamiento-nom151.md)
  - [ADR-003: Flujo Multi-Firmante PAdES (Secuencial, Paralelo y Grupos)](file:///c:/Antigravity/Projects/FideSign/docs/adr/003-flujo-multifirmante-pades.md)
  - [ADR-004: Stack de Datos (Neon), Storage (GCS), Auth y Notificaciones (Amazon SES)](file:///c:/Antigravity/Projects/FideSign/docs/adr/004-stack-datos-storage-auth-notificaciones.md)
  - [ADR-005: Arquitectura Modular en 4 Dominios, fidesign-intake (IA) y Anclaje Blockchain](file:///c:/Antigravity/Projects/FideSign/docs/adr/005-arquitectura-modular-intake-y-anclaje.md)
  - [ADR-006: Marco Procesal (CNPCF/CCom), PAdES-LTA, Modelo de 3 Fechas y Evidencia Pericial](file:///c:/Antigravity/Projects/FideSign/docs/adr/006-marco-procesal-pades-lta-y-tres-fechas.md)
  - [ADR-007: Módulo de Gestión de Expedientes (`fidesign-vault`), Custodia Dual, Borrado Criptográfico y RBAC/ACL Auditables](file:///c:/Antigravity/Projects/FideSign/docs/adr/007-modulo-expedientes-custodia-y-roles.md)
- **Reglas de Gobernanza (`.agents/rules/`):**
  - [documentation-dod.md](file:///c:/Antigravity/Projects/FideSign/.agents/rules/documentation-dod.md) (`always_on` — Definition of Done documental)
  - [brandbook-ui.md](file:///c:/Antigravity/Projects/FideSign/.agents/rules/brandbook-ui.md) (`glob` — Brandbook v2.0 y UX/UI en `frontend/src/`)
  - [crypto-pades-sat.md](file:///c:/Antigravity/Projects/FideSign/.agents/rules/crypto-pades-sat.md) (`glob` — Zero-Knowledge, PAdES `pyHanko` y SAT)
  - [neon-rls-security.md](file:///c:/Antigravity/Projects/FideSign/.agents/rules/neon-rls-security.md) (`glob` — Neon RLS, GCS y bitácora *append-only*)
  - [legal-dates-compliance.md](file:///c:/Antigravity/Projects/FideSign/.agents/rules/legal-dates-compliance.md) (`model_decision` — 3 Fechas, pagarés y niveles probatorios)
  - [pre-prod-checklist.md](file:///c:/Antigravity/Projects/FideSign/.agents/rules/pre-prod-checklist.md) (`manual` — invocar con `@pre-prod-checklist`)

---

## 3. Reglas Arquitectónicas y Regulatorias (Inquebrantables)
1. **Arquitectura Zero-Knowledge (Client-Side Signing):** El archivo `.key` y la contraseña de la e.firma NUNCA deben enviarse al servidor ni almacenarse. Todo el proceso de descifrado de llave privada y firma criptográfica ocurre localmente en el navegador del cliente (`frontend/src/lib/efirma.ts`).
2. **Estándar PAdES:** Los PDFs firmados deben incrustar la firma bajo el estándar ISO 32000 / PAdES para que sean verificables nativamente en Adobe Acrobat Reader, además de incluir una representación visual con QR y cadena digital.
3. **Desacoplamiento NOM-151:** No somos un Prestador de Servicios de Certificación (PSC) acreditado por la Secretaría de Economía. El núcleo del MVP opera de forma 100% autónoma con la e.firma del SAT mediante la interfaz desacoplada `TimestampProvider` (`backend/app/services/timestamp.py`) para integrar en Fase 2 el estampado de tiempo TSA (NOM-151) mediante bandera opcional.
4. **Validación SAT Resiliente:** Implementar caché inteligente de CRLs y reintentos para consultas OCSP del SAT debido a la latencia intermitente de los servicios gubernamentales.
5. **Definition of Done Documental:** Ningún cambio en endpoints, esquemas, flujos criptográficos o reglas de negocio está completo sin actualizar `/docs` o agregar un ADR en `/docs/adr/`.
6. **Consistencia de Marca (Brandbook v2.0):** Toda nueva pantalla, componente UI, sello PDF o plantilla de correo debe respetar los tokens cromáticos, tipográficos, de logotipo y de UX definidos en [docs/06-branding-y-ux-ui.md](file:///c:/Antigravity/Projects/FideSign/docs/06-branding-y-ux-ui.md) y `frontend/src/app/globals.css`.

---

## 4. Stack Tecnológico y Estructura
- **Frontend & Firmador Web:** Next.js (App Router, TypeScript), Tailwind CSS, `pdf-lib`, `node-forge` + WebCrypto API (`frontend/`).
- **Backend & Motor PDF/OCSP:** Python 3.12 (FastAPI) + `pyHanko` para ensamblaje PAdES y validación OCSP/CRL (`backend/`).
- **Base de Datos & Auth:** PostgreSQL (Supabase) con aislamiento multi-tenant (RLS) y almacenamiento cifrado para PDFs.
- **Despliegue:** Docker / Docker Compose (`docker-compose.yml`).

## 5. Estructura de Fases
- **Fase 1 (MVP):** Firmador web client-side con e.firma, validación OCSP/CRL SAT, generación de PDF PAdES con QR y portal público de verificación.
- **Fase 2 (API B2B):** Gestión de API Keys, flujo multi-firmante, envío de invitaciones y webhooks (`document.signed`).
- **Fase 3 (Enterprise):** Conector opcional NOM-151 (TSA PSC) y firma híbrida (e.firma + firma simple/biométrica).
