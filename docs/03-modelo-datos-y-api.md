# 03. Modelo de Datos y Contratos API

## 1. Esquema Entidad-Relación Multi-Tenant (PostgreSQL / Supabase + RLS)

Todas las tablas operativas están aisladas por `tenant_id` mediante **Row Level Security (RLS)** en PostgreSQL/Supabase.

```mermaid
erDiagram
    TENANTS ||--o{ API_KEYS : "posee"
    TENANTS ||--o{ DOCUMENTS : "administra"
    TENANTS ||--o{ NOTIFICATION_OUTBOX : "encola"
    DOCUMENTS ||--o{ DOCUMENT_SIGNERS : "asigna"
    DOCUMENTS ||--o{ SIGNATURE_AUDITS : "registra"
    DOCUMENTS ||--o{ EVIDENCE_EVENTS : "encadena"

    TENANTS {
        uuid id PK
        text name
        text rfc
        text plan
        int retention_days
        timestamptz created_at
    }

    API_KEYS {
        uuid id PK
        uuid tenant_id FK
        text key_hash
        text prefix
        boolean is_active
        timestamptz last_used_at
        timestamptz created_at
    }

    DOCUMENTS {
        uuid id PK
        uuid tenant_id FK
        uuid verification_uuid UK
        text title
        text document_type
        text assurance_level
        text status
        text routing_mode
        int revision_count
        text original_sha256
        text signed_sha256
        text storage_path
        timestamptz declared_celebration_at
        timestamptz effective_at
        timestamptz expires_at
        timestamptz created_at
        timestamptz signed_at
    }

    EVIDENCE_EVENTS {
        uuid id PK
        uuid tenant_id FK
        uuid document_id FK
        text event_type
        text actor_ref
        jsonb metadata_json
        text prev_event_hash
        text event_hash
        timestamptz occurred_at
    }

    NOTIFICATION_OUTBOX {
        uuid id PK
        uuid tenant_id FK
        text channel
        text recipient
        text event_type
        jsonb payload_json
        text status
        int attempts
        timestamptz next_retry_at
        timestamptz created_at
    }

    DOCUMENT_SIGNERS {
        uuid id PK
        uuid tenant_id FK
        uuid document_id FK
        int stage_order
        text group_key
        text group_rule
        text role
        text signer_email
        text expected_rfc
        text status
        text token_hash
        jsonb box_json
        timestamptz signed_at
    }

    SIGNATURE_AUDITS {
        uuid id PK
        uuid tenant_id FK
        uuid document_id FK
        text signer_rfc
        text signer_name
        text cert_serial_hex
        text ocsp_status
        text validation_source
        boolean tsa_applied
        timestamptz signed_at
    }
```

### Reglas de Aislamiento (RLS)
- Ninguna consulta autenticada por usuario o API Key puede leer o escribir filas cuyo `tenant_id` no coincida con el contexto de sesión (`auth.jwt() ->> 'tenant_id'`).
- El portal público de verificación (`/verify/{uuid}`) consulta únicamente una vista/proyección pública acotada por `verification_uuid` sin exponer datos internos del tenant ni el contenido privado de otros documentos.

---

## 2. Especificación de Endpoints REST

### Estado de Implementación
- **Implementado:**
  - `GET /health` ([health.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/health.py))
  - `POST /v1/certificates/validate` ([documents.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/documents.py))
  - `POST /v1/documents/prepare` y `POST /v1/documents/finalize` ([documents.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/documents.py), flujo PAdES en dos pasos con `pyHanko`, sesiones *stateless* en Neon y almacenamiento vía [storage.py](file:///c:/Antigravity/Projects/FideSign/backend/app/services/storage.py))
  - `GET /v1/verify/{uuid}` ([verify.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/verify.py), [evidence_store.py](file:///c:/Antigravity/Projects/FideSign/backend/app/services/evidence_store.py), interfaz en [verify/[uuid]/page.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/verify/%5Buuid%5D/page.tsx))
  - `GET /v1/verify/{uuid}/bundle` y `GET /v1/verify/{uuid}/pdf` ([verify.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/verify.py), descarga de expediente pericial JSON con verificación de *hash chain* y PDF desde GCS/Storage)
  - `POST /v1/verify/inspect` ([verify.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/verify.py), [pdf_inspector.py](file:///c:/Antigravity/Projects/FideSign/backend/app/services/pdf_inspector.py), interfaz en [verify/page.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/verify/page.tsx))
  - `POST /v1/auth/register`, `POST /v1/auth/magic-link/*`, `GET /v1/auth/google/*`, `GET /v1/auth/me`, `POST /v1/auth/logout` ([auth.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/auth.py), [services/auth.py](file:///c:/Antigravity/Projects/FideSign/backend/app/services/auth.py), [email.py](file:///c:/Antigravity/Projects/FideSign/backend/app/services/email.py), vistas [login/page.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/login/page.tsx), [register/page.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/register/page.tsx) y [auth/verify/page.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/auth/verify/page.tsx))
  - `GET /v1/tenant/documents`, `GET/PATCH /v1/tenant/settings`, `GET/POST/DELETE /v1/tenant/api-keys` ([tenant.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/tenant.py), [plans.py](file:///c:/Antigravity/Projects/FideSign/backend/app/services/plans.py), vista [dashboard/page.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/dashboard/page.tsx))
  - `GET /v1/admin/overview`, `PATCH /v1/admin/tenants/{tenant_id}`, `PATCH /v1/admin/users/{user_id}`, `POST /v1/admin/users` ([admin.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/admin.py), vista [admin/page.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/admin/page.tsx), rol `SUPERADMIN`)
  - `GET/PUT /v1/vault/config`, `GET/POST /v1/vault/folders`, `GET/PUT /v1/vault/schemas`, `POST /v1/vault/schemas/{root_id}/preview-impact`, `GET /v1/vault/search`, `GET/POST /v1/vault/files`, `GET /v1/vault/files/{id}/preview`, `POST /v1/vault/files/{id}/trash|restore|purge`, `GET/POST/DELETE /v1/vault/acls`, `GET /v1/vault/acls/export`, `GET /v1/vault/audit` ([vault.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/vault.py), [vault_storage.py](file:///c:/Antigravity/Projects/FideSign/backend/app/services/vault_storage.py), vista [vault/page.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/vault/page.tsx), exclusivo plan `enterprise` / `SUPERADMIN`)
  - Esquema SQL + RLS en Neon: [schema.sql](file:///c:/Antigravity/Projects/FideSign/backend/app/db/schema.sql) y [database.py](file:///c:/Antigravity/Projects/FideSign/backend/app/db/database.py)
- **Planificado (Fase 1 / Fase 2):** persistencia en PostgreSQL (`DOCUMENTS`, `SIGNATURE_AUDITS`) y `/verify/{uuid}`

| Método y Ruta | Fase | Propósito | Autenticación |
| :--- | :--- | :--- | :--- |
| `GET /health` | MVP Base | Estado del servicio API y bandera `tsa_enabled`. | Pública |
| `POST /v1/certificates/validate` | Fase 1 (Implementado) | Valida un `.cer` (X.509 DER) contra OCSP/CRL del SAT y extrae titular/RFC/vigencia. | Pública en MVP / API Key en Fase 2 |
| `POST /v1/documents/prepare` | Fase 1 (Implementado) | Valida `.cer`, reserva el campo `/Sig` PAdES en el PDF y retorna `signed_attrs_base64` para firma en navegador. | Pública en MVP / API Key en Fase 2 |
| `POST /v1/documents/finalize` | Fase 1 (Implementado) | Recibe `session_id` y `signature_base64` del cliente, ensambla el PDF PAdES con `pyHanko` y devuelve el PDF firmado. | Pública en MVP / API Key en Fase 2 |
| `GET /verify/{uuid}` / `GET /v1/verify/{uuid}` | Fase 1 (Implementado) | Portal público / Página de Evidencias: retorna nivel probatorio, modelo de 3 fechas, titular, RFC, sello SAT y bitácora *append-only* `EVIDENCE_EVENTS`. | Pública |
| `POST /v1/verify/inspect` | Fase 1 (Implementado) | **Validador Universal gratuito:** recibe cualquier PDF firmado (SAT, Secretaría de Economía, PSCs), inspecciona firmas PAdES (`pyHanko`), sellos RFC 3161 / adjuntos NOM-151, algoritmo histórico (`SHA-1`) y consulta OCSP/CRL. Raíces oficiales opcionales en `backend/app/certs/`. | Pública |
| `GET /embed/{token}` | Fase 2 (Planificado) | Vista embebible (*iframe* / `@fidesign/embed`) para que apps B2B integren el firmador Zero-Knowledge en 15 minutos sin reimplementar criptografía. | Token de firmante |
| `POST /v1/documents/{id}/signers` | Fase 2 (Planificado) | Configura participantes multi-firmante (`stage_order`, `group_rule` `ALL`/`ANY_ONE`, `expected_rfc`, `box_json`) y envía invitaciones. | Bearer / API Key |
| `GET /sign/{token}` | Fase 2 (Planificado) | Resuelve el *Magic Link* del firmante activo y entrega los metadatos del PDF a firmar en navegador. | Token de firmante |
| `POST /v1/envelopes` | Post-MVP (Planificado) | Contrato interno de `fidesign-intake` → `fidesign-core` para iniciar sobres de firma a partir de PDF/A generados desde `.docx`. | API interna / Bearer |

### Contratos de Referencia

#### `GET /health` (Implementado)
```json
{
  "status": "ok",
  "service": "FideSign API",
  "version": "0.1.0",
  "environment": "development",
  "tsa_enabled": false
}
```

#### `POST /v1/certificates/validate` (Planificado)
- **Request:** `{ "certificate_der_base64": "<base64>" }`
- **Response (`200 OK`):**
```json
{
  "valid": true,
  "ocsp_status": "GOOD",
  "validation_source": "OCSP",
  "rfc": "PEPJ800101ABC",
  "nombre_titular": "JUAN PEREZ PRUEBA",
  "serial_number_hex": "303030...",
  "valid_from": "2025-01-01T00:00:00Z",
  "valid_to": "2029-01-01T00:00:00Z"
}
```

#### `POST /v1/documents` (Planificado — Ensamblaje PAdES)
- **Request (sin `.key` ni contraseña):**
  - `pdf_file`: archivo PDF original
  - `certificate_der_base64`: certificado público `.cer`
  - `signature_base64`: firma PKCS#1/CMS generada en el navegador ([efirma.ts](file:///c:/Antigravity/Projects/FideSign/frontend/src/lib/efirma.ts))
  - `pdf_sha256_hex`: digest SHA-256 calculado en cliente
- **Response (`201 Created`):**
```json
{
  "document_id": "9f8c7b6a-...",
  "verification_uuid": "4d3e2f1a-...",
  "status": "SIGNED",
  "signed_sha256": "...",
  "verify_url": "https://fidesign.mx/verify/4d3e2f1a-..."
}
```

---

## 3. Payloads de Webhooks (Fase 2 — API B2B)

Los eventos se envían por `POST` con firma HMAC-SHA256 en la cabecera `X-FideSign-Signature`.

- `signer.signed`: Un participante completó su firma PAdES incremental.
- `signer.declined`: Un participante rechazó firmar el documento (`DECLINED`).
- `document.signed` / `document.completed`: Todas las etapas del flujo quedaron completadas y el PDF final está disponible.

### Evento: `document.signed`
```json
{
  "event": "document.signed",
  "event_id": "evt_01J...",
  "occurred_at": "2026-12-09T22:00:00Z",
  "data": {
    "document_id": "9f8c7b6a-...",
    "verification_uuid": "4d3e2f1a-...",
    "status": "SIGNED",
    "signer_rfc": "PEPJ800101ABC",
    "ocsp_status": "GOOD",
    "tsa_applied": false
  }
}
```

---

## 4. Módulo Multi-Firmante (`fidesign-core` / Workflows)

Implementado en [workflows.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/workflows.py), [workflows.py (schemas)](file:///c:/Antigravity/Projects/FideSign/backend/app/schemas/workflows.py), [simple_signer.py](file:///c:/Antigravity/Projects/FideSign/backend/app/services/simple_signer.py) y vistas [workflows/page.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/workflows/page.tsx) y [sign/[token]/page.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/sign/%5Btoken%5D/page.tsx).

### Endpoints Autenticados (Requiere plan con `multi_signer`)
- `POST /v1/workflows`: Crea un flujo multi-firmante (`SEQUENTIAL`, `PARALLEL`, `HYBRID`), con `AUTO_GRID` o `MANUAL_COORDS`, vigencia configurable (`expires_in_days`), mensaje opcional del remitente (`message`, máx. 1,000 caracteres, incluido en el correo de invitación y en `/sign/{raw_token}`), carpeta destino opcional en `fidesign-vault` y lista de participantes (`EFIRMA_SAT` o `SIMPLE_SIGNATURE`, con `send_copy_on_complete` para adjuntar el PDF final al completar). Envía invitaciones por `EmailProvider` a los firmantes activos y pre-aviso de firma programada a los pasos en espera (`WAITING`, conservando su enlace cifrado con `token_enc`).
- `GET /v1/workflows`: Lista los flujos del tenant autenticado con el estado actualizado de cada participante.
- `GET /v1/workflows/{workflow_id}/pdf`: Descarga el PDF en su estado actual (con las firmas incrementales acumuladas).
- `POST /v1/workflows/{workflow_id}/cancel`: Cancela una solicitud en estado `PENDING` o `IN_PROGRESS`, invalidando los enlaces de firmantes pendientes y notificándoles por correo. Asimismo, en grupos `ANY_ONE`, los firmantes omitidos (`SKIPPED`) reciben aviso por correo.
- `POST /v1/workflows/{workflow_id}/signers/{signer_id}/resend` y `GET /v1/workflows/{workflow_id}/signers/{signer_id}/link`: Reenvía la invitación por correo (o pre-aviso `WAITING`) desencriptando `token_enc` sin invalidar firmas previas y registra `WORKFLOW_INVITATION_RESENT` en auditoría, o devuelve la liga única para copiarla manualmente.
- `GET /v1/notifications` y `POST /v1/notifications/read`: Centro de notificaciones dentro de la aplicación ([notifications.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/notifications.py)) para eventos de firma completada, rechazada o ajuste de nombre (`SIGNER_NAME_ADJUSTED`).
- `GET /v1/notifications/preferences` y `PUT /v1/notifications/preferences`: Preferencias de notificación por usuario (silenciar canales externos dejando solo notificaciones in-app, checkboxes de correo y aviso por WhatsApp/SMS únicamente al concluir la firma).

### Endpoints Públicos de Firmante (`/v1/sign/{raw_token}`)
- `GET /v1/sign/{raw_token}`: Devuelve el contexto de firma (`WorkflowSignContextResponse`) validando el token SHA-256 sin requerir cuenta.
- `GET /v1/sign/{raw_token}/pdf`: Sirve el PDF actual del flujo al firmante invitado.
- `POST /v1/sign/{raw_token}/otp`: Genera y envía un código OTP de 6 dígitos al firmante (`SIMPLE_SIGNATURE`), reiniciando `otp_attempts = 0`. En riesgo/respaldo Estándar (`BAJO`) la UI preselecciona `EMAIL` (Amazon SES); en Reforzado (`MEDIO`) y Máximo respaldo (`ALTO`) o correos genéricos preselecciona `WHATSAPP` (Meta WhatsApp Cloud API directo mediante `_send_meta_whatsapp_otp` en [otp_delivery.py](file:///c:/Antigravity/Projects/FideSign/backend/app/services/otp_delivery.py)) o `SMS` (AWS End User Messaging). En Estándar/Reforzado el teléfono es opcional para el solicitante (si viene vacío, el firmante lo ingresa en `/sign/{raw_token}` y se notifica in-app al solicitante); en Máximo respaldo (`ALTO`) el solicitante debe capturarlo de antemano.
- `POST /v1/sign/{raw_token}/simple`: Valida OTP (máximo 5 intentos fallidos antes de devolver `HTTP 429`), permite ajuste de nombre del firmante (`corrected_signer_name`), estampa el trazo en canvas y metadatos (IP/fecha) vía actualización incremental PAdES (`stamp_simple_signature_incremental`).
- `POST /v1/sign/{raw_token}/efirma/prepare`: Valida el certificado `.cer` (y `expected_rfc` si aplica) y prepara los atributos firmables PAdES.
- `POST /v1/sign/{raw_token}/efirma/finalize`: Recibe la firma RSA generada en el navegador, ensambla la firma PAdES incremental y avanza el turno o archiva en Expedientes (`vault_files`) al completar.
- `POST /v1/sign/{raw_token}/decline`: Registra el rechazo del firmante y cancela el flujo (salvo grupos `ANY_ONE` con otro firmante disponible).

---

## 5. Módulo de Aprobaciones Internas y CA Interna (`fidesign-approvals`)

Implementado en [approvals.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/approvals.py), [approvals.py (schemas)](file:///c:/Antigravity/Projects/FideSign/backend/app/schemas/approvals.py), [internal_ca.py](file:///c:/Antigravity/Projects/FideSign/backend/app/services/internal_ca.py) y vistas [approvals/page.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/approvals/page.tsx) y [approve/[token]/page.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/approve/%5Btoken%5D/page.tsx).

### Endpoints Autenticados (Sesión o `X-API-Key`)
- `POST /v1/approvals`: Crea un flujo de aprobación sin PDF (`payload_json` canónico con SHA-256), pasos `ALL` / `ANY_ONE` (`INTERNAL_CA` o `EFIRMA_SAT`) y `callback_url` opcional. Retorna `approve_url` y `embed_url` (`?embed=1`).
- `GET /v1/approvals`: Lista solicitudes del tenant.
- `GET /v1/approvals/{approval_id}/proof`: Devuelve el paquete de prueba criptográfica JSON con la CA interna del tenant (`tenant_internal_ca_pem`) y verificación criptográfica en tiempo real.

### Endpoints Públicos / Widget Embebible (`/v1/approve/{raw_token}`)
- `GET /v1/approve/{raw_token}`: Contexto de la operación para `/approve/{token}` y modo embebido `?embed=1` (emite `postMessage` al `iframe` padre).
- `POST /v1/approve/{raw_token}/decide`: Aprueba firmando con el certificado X.509 emitido por la CA interna del tenant para el colaborador (cuotas: Free 50/mes, Pro 1,500/mes, Enterprise ilimitadas) o rechaza la solicitud.
- `POST /v1/approve/{raw_token}/efirma`: Aprueba con firma RSA detached de `e.firma` (SAT) sobre el JSON canónico (descuenta de cuota/saldo de firma electrónica).

---

## 6. Administración de Saldo y Control de Acceso

- `POST /v1/admin/tenants/{tenant_id}/credits` ([admin.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/admin.py)): Abona saldo prepago en MXN (`tenants.credit_balance_mxn`) y registra el movimiento en `tenant_credit_ledger` (solo `SUPERADMIN`).
- **Control de acceso en endpoints operativos:** `POST /v1/documents/prepare`, `POST /v1/documents/finalize`, `POST /v1/documents/simple` (Firma Simple individual en `/sign`) ([documents.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/documents.py)) y `POST /v1/verify/inspect` ([verify.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/verify.py)) requieren sesión autenticada (`get_current_user`). La validación en `/verify` es ilimitada para usuarios registrados; únicamente `/v1/verify/{uuid}` (QR público) y `/v1/sign/{token}` / `/v1/approve/{token}` (enlaces únicos, con registro de `signer_ip` y `signer_user_agent`) permanecen públicos para terceros invitados.

---

## 7. Gestión de Organizaciones, RBAC, Contactos Externos y Bitácora Híbrida GCS

- **Infraestructura de Storage en Google Cloud Storage (`US-EAST1`, [storage.py](file:///c:/Antigravity/Projects/FideSign/backend/app/services/storage.py)):**
  - `fidesign_pro` (`GCS_BUCKET_NAME`): PDFs firmados, bóveda (`vault_files`) y trazos autógrafos (`tenants/{tenant_id}/signatures/...`, retirados de `workflow_signers.signature_image_b64`).
  - `fidesign_kyc_vault` (`KYC_GCS_BUCKET_NAME`): Evidencias biométricas e identificaciones (`INE` / `LICENCIA` / `PASAPORTE` + `Selfie`).
  - `fidesign_audit_logs` (`AUDIT_GCS_BUCKET_NAME`): Lotes diarios comprimidos `.jsonl.gz` encadenados por tenant (`tenants/{tenant_id}/audit/YYYY/MM/...`) y plataforma (`platform/admin-audit/...`).
- **Tablas nuevas ([schema.sql](file:///c:/Antigravity/Projects/FideSign/backend/app/db/schema.sql)):** `tenant_external_contacts`, `security_audit_logs` (capa caliente 30 días), `audit_log_batches` (índice SHA-256) y `users.identity_verified` / `users.invited_by`.
- **Endpoints Tenant ([tenant.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/tenant.py)):**
  - `GET /v1/tenant/organization-summary`: Ficha ejecutiva de la organización.
  - `POST /v1/tenant/users`, `PATCH /v1/tenant/users/{id}/role`, `GET /v1/tenant/users/template.csv`, `POST /v1/tenant/users/bulk-import`: Gestión RBAC y carga masiva CSV.
  - `GET/POST /v1/tenant/external-contacts`, `DELETE /v1/tenant/external-contacts/{id}`: Directorio aislado de firmantes externos.
  - `GET /v1/tenant/audit-logs`, `GET /v1/tenant/audit-logs/export.csv`, `GET /v1/tenant/audit-batches`, `GET /v1/tenant/audit-batches/{id}/download`, `POST /v1/tenant/audit-batches/{id}/verify`, `POST /v1/tenant/audit-batches/archive-now`: Consulta, exportación y verificación SHA-256 autónoma.
- **Endpoints SuperAdmin ([admin.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/admin.py)):**
  - `GET /v1/admin/tenants/preset-preview`, `POST /v1/admin/tenants`, `GET /v1/admin/tenants/{id}/summary`, `GET /v1/admin/users/template.csv`, `POST /v1/admin/users/bulk-import`, `GET /v1/admin/audit-logs`, `GET /v1/admin/audit-batches`, `POST /v1/admin/audit-batches/{id}/verify`, `POST /v1/admin/audit-batches/archive-now`.
