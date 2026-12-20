# ADR-004: Stack de Datos (Neon), Storage (GCS), Auth y Notificaciones (Amazon SES)

- **Estado:** Aprobada (Pendiente de implementación)
- **Fecha:** 2026-12-11
- **Componentes relacionados:** [02-reglas-negocio-y-regulatorio.md](file:///c:/Antigravity/Projects/FideSign/docs/02-reglas-negocio-y-regulatorio.md), [03-modelo-datos-y-api.md](file:///c:/Antigravity/Projects/FideSign/docs/03-modelo-datos-y-api.md), [04-glosario.md](file:///c:/Antigravity/Projects/FideSign/docs/04-glosario.md)

## Contexto

Para evolucionar el MVP actual (sesiones en memoria) hacia persistencia multi-tenant, portal público `/verify/{uuid}`, notificaciones y flujo multi-firmante sin saturar el VPS de producción (Hetzner `CPX02`, 1 GB RAM) y manteniendo el presupuesto inicial optimizado, se evaluaron opciones de base de datos, almacenamiento de binarios, autenticación y mensajería.

## Decisión

1. **Base de Datos — Neon (PostgreSQL 15+ Serverless):**
   - Se adopta **Neon** como motor PostgreSQL externo para conservar **RLS** nativo, transacciones **ACID** (lock por `document_id` en firmas concurrentes) y migración estándar sin vendor lock-in.
   - Se descarta **Cloudflare D1** por ser SQLite (sin RLS ni conexiones `asyncpg` estándar).

2. **Almacenamiento de PDFs — Google Cloud Storage (GCS) + Política de Retención por Tenant:**
   - Los PDFs originales, revisiones incrementales PAdES y documentos finales se almacenan en **GCS** detrás de una interfaz desacoplada `StorageProvider`.
   - Cada tenant configura su política de retención (`retention_days`, incluyendo modo efímero `0` = borrado inmediato tras descarga). Al vencer `expires_at`, se elimina el binario en GCS conservando hashes y `signature_audits` para que `/verify/{uuid}` siga operando conforme a LFPDPPP.

3. **Notificaciones — Amazon SES + Mailpit (DEV) + Patrón Outbox:**
   - Envío de correo transaccional en producción mediante **Amazon SES** (\$0.10 USD / 1,000 correos, hasta 10,000 dominios por región, autenticado con `SPF`, `DKIM` y `DMARC` en Cloudflare sobre `fidesign.mx`, con usuario **IAM** restringido al dominio y *Configuration Set* dedicado para aislar métricas/reputación de otros proyectos).
   - En entornos locales (`DEV`), los correos se interceptan con **Mailpit** (SMTP `1025`) sin envíos reales; para `QAS` se aísla mediante Mailpit o una región AWS en *Sandbox* separada.
   - Toda notificación (`EMAIL`, `WEBHOOK` firmado con HMAC-SHA256) se inserta en `notification_outbox` dentro de la misma transacción SQL de la firma y se despacha de forma asíncrona con reintentos exponenciales detrás de una interfaz `EmailProvider`.

4. **Autenticación B2B (PyMEs vs. Corporativos):**
   - Se evita el esquema tradicional de correo + contraseña.
   - **PyMEs / Developers (MVP):** **Magic Link** (vía Amazon SES) + **Google OAuth (OIDC)**, respaldados por sesiones JWT `HttpOnly`.
   - **Corporativos / Enterprise (Fase 3):** **Microsoft Entra ID (OIDC)**, SSO (**SAML 2.0** con Okta/Entra ID), **TOTP (2FA)** y **KYC criptográfico con e.firma** (firma de *challenge* en navegador para verificar RFC de empresa/representante).

5. **Posicionamiento de Firmas Multi-Firmante:**
   - Se implementará un **selector visual de coordenadas** sobre la vista previa del PDF en el frontend (`box_json`: `{page, x, y, width, height}`) mapeado a `SigFieldSpec` en `pyHanko`.

## Alternativas Descartadas

- **Supabase Pro (\$25/mes) / Postgres en Docker sobre 1 GB RAM:** Descartadas en esta etapa para evitar costo fijo mensual inicial o competir por memoria RAM en el VPS `CPX02`.
- **Email + Contraseña clásico:** Descartado por mayor carga de soporte, riesgo de contraseñas reutilizadas y baja compatibilidad con políticas de baja de empleados en corporativos.

## Consecuencias Técnicas

- **Positivas:** Costo inicial mínimo en BD, 0 MB de RAM extra en el VPS para BD/Storage/Email, cumplimiento directo de LFPDPPP mediante retención configurable y experiencia sin contraseñas.
- **Negativas / Trade-offs:** En el plan gratuito de Neon, la BD se suspende tras 5 min de inactividad (~1 s de *cold start* en el primer request); se requiere configurar Service Account mínima en GCS, solicitar salida de *Sandbox* en Amazon SES (24–48 h) y configurar registros DNS en Cloudflare.
