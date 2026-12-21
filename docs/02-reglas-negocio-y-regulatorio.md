# 02. Reglas de Negocio y Marco Regulatorio

## 1. Matriz de Cumplimiento Legal en México

FideSign habilita la firma electrónica avanzada con **e.firma (FIEL)** emitida por el SAT, alineando sus controles técnicos con la legislación mexicana aplicable:

| Marco Normativo | Requisito Legal | Implementación Técnica en FideSign |
| :--- | :--- | :--- |
| **LFEA (Ley de Firma Electrónica Avanzada)** | **Autoría e Integridad:** La firma debe estar vinculada de manera única al firmante y detectar cualquier alteración posterior. | Firma `RSASSA-PKCS1-v1_5` sobre digest `SHA-256` del PDF embebida bajo estándar **PAdES (ISO 32000)** con `pyHanko`. |
| **LFEA (Art. 2 y 7)** | **Control exclusivo del firmante:** Los datos de creación de firma deben permanecer bajo control exclusivo del titular. | Arquitectura **Zero-Knowledge**: `.key` y contraseña se descifran únicamente en RAM del navegador ([efirma.ts](file:///c:/Antigravity/Projects/FideSign/frontend/src/lib/efirma.ts)). |
| **Código de Comercio (Art. 89 y 97)** | **Fiabilidad del método y no repudio:** Verificabilidad del certificado vigente al momento de la firma. | Validación en tiempo real contra **OCSP/CRL del SAT** previa al ensamblaje PAdES y registro inmutable en `signature_audits`. |
| **NOM-151-SCFI-2016** | **Conservación de mensajes de datos y fecha cierta (opcional/empresarial).** | Desacoplada del núcleo MVP mediante la interfaz `TimestampProvider` para conectar un PSC mayorista en Fase 2/3. |

---

## 2. Ciclo de Vida del Documento

```mermaid
stateDiagram-v2
    [*] --> DRAFT: Carga inicial del PDF
    DRAFT --> PENDING_SIGNATURES: Solicitud de firma iniciada
    PENDING_SIGNATURES --> SIGNED: Firma PAdES ensamblada y cert. GOOD
    PENDING_SIGNATURES --> REVOKED_CERT: SAT reporta certificado revocado
    PENDING_SIGNATURES --> EXPIRED: Certificado fuera de vigencia o plazo vencido
    SIGNED --> [*]
    REVOKED_CERT --> [*]
    EXPIRED --> [*]
```

| Estado | Descripción | Transiciones Permitidas |
| :--- | :--- | :--- |
| `DRAFT` | PDF cargado y validado estructuralmente; aún sin flujo de firma activo. | `PENDING_SIGNATURES` |
| `PENDING_SIGNATURES` | En espera de una o más firmas criptográficas válidas. | `SIGNED`, `REVOKED_CERT`, `EXPIRED` |
| `SIGNED` | Todas las firmas requeridas fueron validadas contra el SAT y embebidas en el PDF PAdES. | Estado terminal (inmutable) |
| `REVOKED_CERT` | El servicio OCSP o la CRL del SAT reportó el certificado como revocado. | Estado terminal (rechazado) |
| `EXPIRED` | El certificado `.cer` está fuera de su ventana `notBefore`/`notAfter` o expiró el flujo. | Estado terminal |

---

## 3. Reglas de Validación de Certificados SAT (Resiliencia OCSP / CRL)

Los servicios gubernamentales del SAT presentan latencia intermitente. El backend aplica la siguiente política:

1. **Verificación local previa (Frontend):** `parseCerCertificate` valida fechas `validFrom`/`validTo` y correspondencia matemática entre `.cer` y `.key` antes de firmar.
2. **Consulta OCSP primaria (Backend):** Se consulta el responder OCSP indicado en el AIA (*Authority Information Access*) del `.cer` con timeout configurado (`SAT_OCSP_TIMEOUT_SECONDS=10` en [config.py](file:///c:/Antigravity/Projects/FideSign/backend/app/core/config.py)) y reintentos con backoff exponencial.
3. **Fallback a caché CRL:** Si OCSP falla por timeout o error 5xx tras los reintentos, el motor consulta la CRL (*Certificate Revocation List*) cacheada localmente (actualizada periódicamente) antes de rechazar por indisponibilidad.
4. **Criterio de rechazo estricto:** Si OCSP o CRL confirman estado `REVOKED`, o si no existe evidencia vigente de validez, el ensamblaje PAdES se bloquea.
5. **PAdES-LTV (Long-Term Validation):** Al ensamblar la firma PAdES, `fidesign-core` debe embeber la respuesta OCSP/CRL en el diccionario **DSS** del PDF (vía `pyHanko`) para garantizar verificabilidad a largo plazo incluso tras la expiración del `.cer`.

---

## 4. Política de Desacoplamiento NOM-151 (`TimestampProvider`)

- FideSign **no es un Prestador de Servicios de Certificación (PSC)** acreditado por la Secretaría de Economía.
- El **MVP (Fase 1)** opera de forma 100% autónoma con la e.firma del SAT (`TSA_ENABLED=false`).
- La extensión para sellado de tiempo RFC 3161 / NOM-151 vive aislada detrás de la clase abstracta `TimestampProvider` en [timestamp.py](file:///c:/Antigravity/Projects/FideSign/backend/app/services/timestamp.py):
  - En Fase 1 se inyecta `DisabledTimestampProvider`.
  - En Fase 2/3 se implementará un adaptador concreto (ej. `PscRfc3161TimestampProvider`) activado por bandera `TSA_ENABLED=true` y `TSA_URL`, sin modificar el flujo Zero-Knowledge ni el motor PAdES.

---

## 5. Reglas de Flujo Multi-Firmante (Fase 2)

El motor multi-firmante (detallado en [ADR-003](file:///c:/Antigravity/Projects/FideSign/docs/adr/003-flujo-multifirmante-pades.md)) opera bajo las siguientes reglas:

1. **Modos de enrutamiento:** `SEQUENTIAL` (etapas en orden estricto `stage_order`), `PARALLEL` (todos activos simultáneamente) y `HYBRID` (combinación de etapas secuenciales y paralelas).
2. **Reglas de grupo (`group_rule`):**
   - `ALL`: todos los firmantes del grupo deben completar su firma (`SIGNED`).
   - `ANY_ONE`: en cuanto firma un integrante del grupo, el grupo se completa y los restantes pasan automáticamente a `SKIPPED`.
3. **Roles y validación de identidad:** Se soportan roles `SIGNER`, `APPROVER` y `CC`. Si se define `expected_rfc` en el participante, el `.cer` presentado debe coincidir con ese RFC.
4. **Serialización PAdES:** Las firmas concurrentes sobre un mismo documento se serializan mediante lock corto por `document_id` para aplicar cada firma como un *Incremental Update* válido sin invalidar firmas anteriores.

---

## 6. Retención Post-Vencimiento, Papelera y Actas de Borrado (ADR-004 / ADR-007)

1. **Políticas de retención post-vencimiento por tipo de documento (`backend/app/services/retention_catalog.py`, `tenant_retention_policies`):**
   - Los plazos legales (1–2 años laboral LFT, 3 años pagaré Art. 165 LGTOC, 5–10 años civil/mercantil/fiscal CCom/CFF, LFPIORPI, NOM-004, GDPR, SOX, ISO 15489) se contabilizan **a partir del vencimiento o terminación del documento** (`COALESCE(document_expires_at, completed_at, signed_at, created_at)`).
   - El administrador de la empresa puede ajustar por categoría (`PUT /v1/tenant/retention-policies`) el plazo post-vencimiento y la acción automática (`MOVE_TO_TRASH` o `AUTO_PURGE`), o restaurar los valores predeterminados (`POST /v1/tenant/retention-policies/reset`).
   - En modo `CLIENT_OWN_REPO`, FideSign purga los binarios inmediatamente (`0` días) tras su entrega y delega la custodia al cliente, conservando únicamente hashes SHA-256 para `/verify/{uuid}` (sin perder su cuota de almacenamiento incluida en el plan).
   - **Modo de eliminación (`deletion_mode`):** El administrador elige entre `AUTO` (borrado/papelera automática) o `MANUAL_ALERTS` (no borra automáticamente; emite notificaciones `RETENTION_EXPIRING_ALERT` y alertas en `/dashboard` con ≤30 días de anticipación).
   - **Cuotas de almacenamiento aislado (`tenants/{tenant_id}/`, `plans.py`):** Free `100 MB`, Pro `5 GB`, Enterprise `50 GB`; bloques de expansión con margen de custodia y respaldo: `+10 GB ($59 MXN/mes)`, `+50 GB ($249 MXN/mes)`, `+100 GB ($449 MXN/mes)`.
2. **Papelera, palabra variable y Acta de Borrado Irrecuperable (`backend/app/services/deletion_certificate.py`):**
   - Los documentos y archivos de bóveda pueden enviarse a Papelera (`soft-delete`) y restaurarse antes de su destrucción definitiva.
   - El vaciado de Papelera (`POST /v1/tenant/trash/empty` o `POST /v1/vault/trash/empty`) exige introducir una **palabra variable única** (`POST /v1/tenant/trash/challenge`, vigencia 10 min) y ejecuta destrucción irreversible (**Crypto-Shredding AES-256-GCM / NIST SP 800-88 Rev. 1** en Bóveda o eliminación física + nulificación de puntero en documentos estándar).
   - Cada purga definitiva registra un **Acta de Borrado** (`deletion_certificates`) descargable en PDF (`GET /v1/tenant/deletion-certificates/{id}/pdf`) con folio, método aplicado, hashes SHA-256 de los archivos destruidos y sello de integridad.
   - **Baja y Supresión de Usuarios LFPDPPP (`user_erasure.py`, `UserErasureModal.tsx`):** Antes de destruir imágenes KYC (`INE/Selfie`), trazos autógrafos o PII de un usuario (`/v1/tenant/users/{id}/erasure-assessment` o `/v1/admin/users/{id}/erasure-assessment`), el sistema evalúa documentos vigentes y plazos post-vencimiento. Si existen documentos protegidos (especialmente con Firma Simple o `SIMPLE_KYC`), recomienda **Bloqueo Art. 26 LFPDPPP** (`POST .../block`) y exige palabra variable (`scope=user_arco`) + aceptación explícita de riesgo para destrucción anticipada, emitiendo un **Acta de Destrucción de Datos Personales (PDF)**.
3. **Notificaciones asíncronas (Outbox + Amazon SES):** El envío de correos (`Magic Link`, invitaciones, constancias) y webhooks HMAC-SHA256 nunca bloquea el endpoint de firma; se encola en `notification_outbox` dentro de la misma transacción ACID y se envía en producción vía **Amazon SES** (o **Mailpit** en desarrollo).
4. **Autenticación sin contraseñas:**
   - **PyMEs / Developers:** Magic Link (Amazon SES) + Google OAuth (OIDC).
   - **Corporativos:** Microsoft Entra ID (OIDC), SSO (SAML 2.0 / Okta), TOTP y **KYC criptográfico con e.firma**.

---

## 7. Políticas de Firma Híbrida y Anclaje Blockchain (ADR-005)

1. **Políticas configurables por documento (`fidesign-intake` → `fidesign-core`):**
   - `EFIRMA_ONLY`: Exige `e.firma` del SAT (Zero-Knowledge + PAdES + OCSP/CRL, máxima fuerza probatoria bajo LFEA).
   - `HYBRID_CHOICE`: Permite elegir entre `e.firma` SAT, **Firma Electrónica Simple** (`SIMPLE_SIGNATURE`: trazo biométrico en pantalla + OTP por correo/WhatsApp/SMS + huella SHA-256 + *User-Agent* + estampa incremental con **QR verificable y folio**) o **Firma Simple + KYC Propio** (`SIMPLE_KYC`: añade captura de INE/Licencia/Pasaporte frente/reverso y selfie en vivo con hashes SHA-256 en `signer_kyc_evidences` y purga automática según `kyc_retention_days`). Cada participante puede incluir **Calidad del firmante** (`signer_capacity`, ej. *Representante Legal, Arrendatario, Testigo*) y ubicación visual sobre el PDF (`PdfVisualPlacer.tsx` → `box_json`). Todo flujo incorpora pie de página con folio y hash en cada hoja (`stamp_printed_footer_all_pages`) y hoja final de Constancia de Firmas (`append_signature_certificate_page`) en flujos sin PAdES, validables vía `/verify/{uuid}` (`evidence_store.py`).
   - `PRINT_AND_SCAN_FALLBACK`: Descarga del PDF prellenado para firma autógrafa en papel y carga escaneada.
2. **Anclaje Blockchain opcional (`fidesign-trust`):**
   - Agrupación periódica de hashes SHA-256 de documentos PAdES finalizados en un **Merkle Tree**, anclando únicamente el `Merkle Root` en una red L2 (Base / Arbitrum).
   - Actúa como prueba pública e inmutable complementaria (sin sustituir la validez jurídica mexicana ni el sellado NOM-151).
3. **Marca y Cuota Gratuita (*Product-Led Growth*):**
   - El plan gratuito incluye una cuota mensual de documentos sin costo cuyo sello visual PAdES muestra el **logo, marca y URL de verificación de FideSign** (`https://fidesign.mx/verify/{uuid}`) como canal de difusión orgánico. Los planes de pago / *White-Label* permiten personalizar o retirar el branding.
4. **Compliance y Controles (SCF):** Ver matriz completa de controles en [05-compliance-y-controles.md](file:///c:/Antigravity/Projects/FideSign/docs/05-compliance-y-controles.md).

---

## 8. Encuadre Procesal (CNPCF / CCom) y Niveles Comerciales (ADR-006)

1. **Separación de niveles (prohibido vender equivalencia falsa):**
   - **Nivel Operativo / Pericial Favorable (v1):** Satisface el **Art. 97 del Código de Comercio** (fiabilidad y control exclusivo con `e.firma`) y habilita prueba pericial informática favorable bajo el **CNPCF** (Art. 308 equivalencia funcional, Art. 320 documento privado no objetado, Art. 328 objeción de falsedad con carga probatoria y Art. 331 fr. I cotejo indubitable).
   - **Nivel Probatorio Pleno (Fase 2 — PSC):** Agrega presunción de integridad y fecha cierta (**Arts. 89 y 93 CCom**) mediante constancia NOM-151 de un PSC acreditado.
2. **Transparencia:** La UI, la Página de Evidencias y los contratos etiquetan explícitamente el nivel del documento y advierten los límites (sin promesa de fecha cierta retroactiva ni Art. 93 sin PSC).
3. **Modelo Híbrido de Evidencia y Soporte Probatorio (`audit_report.py`, `technical_opinions`, `/documents/{uuid}`):**
   - **Nivel 1 (Autoservicio):** `GET /v1/verify/{uuid}/audit-report.pdf` genera en 1 clic el **Informe Técnico de Auditoría (PDF)** disponible en `/documents/{uuid}` (solo documentos completados/firmados) y en `/verify/{uuid}`.
   - **Nivel 2 (Bajo solicitud):** `POST /v1/tenant/documents/{uuid}/opinions` solicita un **Dictamen Técnico Criptográfico Formal** (`DT-YYYY-XXXX`, SLA 24–48h hábiles) revisado y emitido por Superadmin (`POST /v1/admin/opinions/{id}/issue`), con cláusula explícita de reporte de hechos técnicos (no asesoría jurídica ni peritaje judicial), arquitectura Zero-Knowledge y sin cobertura de litigio.

---

## 9. Modelo de 3 Fechas y Validaciones Duras (Pagarés / Actas)

El reloj del TSA es inamovible (no existe sellado retroactivo ni futuro). Todo documento debe separar explícitamente:
1. **Fecha de celebración:** Declarada y editable antes de la primera firma (captura en formato mexicano `dd/mm/aaaa` en `EfirmaSignPanel.tsx`); se congela dentro del hash del PDF.
2. **Fecha técnica de estampado:** Inmutable (del TSA / sistema), visible en la Página de Evidencias.
3. **Fecha de entrada en vigor:** Opcional y explícita.

**Reglas de validación automática:**
- Advertir o bloquear si la fecha de celebración es anterior a la emisión del `.cer`, anterior a la constitución/poder registrado o futura.
- Incluir cláusula obligatoria en plantillas cuando exista desfase entre celebración y estampado.
- **Validación dura (bloqueante)** para **pagarés** (Art. 170 LGTOC exige fecha de suscripción formal) y actas corporativas.

---

## 10. Restricción Fiscal del `.cer` y Poderes de Representación

El certificado `e.firma` del SAT tiene propósito fiscal, no implica responsabilidad del SAT por uso mercantil y **no acredita facultades de representación legal**. El vínculo **firmante ↔ poder/facultades ↔ expediente** debe registrarse explícitamente en los metadatos del contrato/expediente.

---

## 7. Modelo Comercial, Planes y Saldo Prepago (`backend/app/services/plans.py`)

El consumo se contabiliza **por firma plasmada** (`e.firma` SAT o Firma Simple OTP + trazo) al completarse cada acto de firma.

| Plan | Cuota mensual incluida | Tarifa adicional (con saldo prepago) | Módulos incluidos |
| :--- | :--- | :--- | :--- |
| **Free / Sandbox** | **5** firmas / mes (15 docs almacenados, 50 verificaciones/mes) | **$35.00 MXN** / firma adicional | Firma individual PAdES (`e.firma`) y verificación pública |
| **Pro (PyME & Developer)** | **100** firmas / mes (500 docs almacenados, 1,000 verificaciones/mes) | **$18.00 MXN** / firma adicional (tarifa preferencial) | Multifirma (`fidesign-core`), API Keys, Webhooks, retención configurable |
| **Enterprise** | **500+** firmas / mes (sugerido automáticamente al superar 500 firmas en Pro) | **$10.00 MXN** / firma adicional o paquete a medida | Todo Pro + `fidesign-vault` (Expedientes + custodia dual), `fidesign-intake` (IA), conector NOM-151 (PSC) y aprobaciones internas con CA interna *(Planificado)* |

- **Regla de Saldo Prepago (`credit_balance_mxn` + `tenant_credit_ledger`):** Cualquier plan puede abonar saldo para cubrir firmas adicionales al superar su cuota mensual. Si se agota tanto la cuota mensual como el saldo disponible, se bloquea la firma (`HTTP 402`) con aviso al firmante y alerta visual para el administrador.
- **Firmas y aprobaciones internas (`fidesign-approvals` — Implementado):** Operarán con certificados emitidos por una CA interna por colaborador/organización bajo estas cuotas: **Free: 50/mes**, **Pro: 1,500/mes** (con tarifa baja por adicional con saldo prepago) y **Enterprise: ilimitadas**. Únicamente cuando una aprobación exija `e.firma` del SAT consumirá cuota/saldo de firma electrónica.
- **Matriz de Riesgos y Atribución ([riskMatrix.ts](file:///c:/Antigravity/Projects/FideSign/frontend/src/lib/riskMatrix.ts)):** En `/sign` y `/workflows`, según el tipo de documento (`ACUSE`, `CONTRATO`, `LABORAL`, `PAGARE`, `ACTA`) y nivel de riesgo (`BAJO`, `MEDIO`, `ALTO`), la plataforma recomienda el método (`SIMPLE_SIGNATURE`, `EFIRMA_SAT` o `e.firma + NOM-151`), sugiere testigos/aval cuando corresponde, advierte sobre correos genéricos (`ventas@`, `admin@`, `info@`) y registra `signer_ip` y `signer_user_agent` en `workflow_signers`.

---

## 11. Reglas de Organizaciones (`tenants`) y KYC Progresivo por Plan

Toda cuenta pertenece a un `tenant`, pero el nivel de requisitos documentales escala de forma progresiva (*Just-in-Time*) para equilibrar **cero fricción de adopción** y **certeza jurídica**:

| Nivel / Plan | Perfil típico | Registro inicial (sin fricción) | Requisitos al operar / escalar | Respaldo jurídico |
| :--- | :--- | :--- | :--- | :--- |
| **Free** | Persona Física / Prueba | Google OAuth o correo verificado + `Nombre(s)`, `Primer apellido`, `2° apellido (opcional)` + aceptación Términos/Privacidad (IP + fecha). Organización opcional (se genera espacio personal). | Confirmación de correo; si firma con e.firma, el `.cer` SAT aporta RFC y nombre oficial. | Atribución al titular del correo verificado (`Art. 89 CCom`) y fiabilidad plena con e.firma (`Art. 97 CCom`). |
| **Pro** | PyME, Despacho, Freelancer activo | Igual que Free. | Razón social / nombre comercial, **RFC** (Física o Moral), C.P. fiscal y **teléfono móvil verificado** del administrador. | Vincula los flujos de firma y la facturación a un contribuyente identificable ante el SAT. |
| **Enterprise** | Corporativos, Bancos, API B2B | Igual que Pro. | Constancia de Situación Fiscal (CSF), acta/poder de representación, **validación única con `.cer` público** del representante legal, **dominio corporativo verificado** (DNS TXT) y logo propio *(Planificado)*. | Acredita existencia legal, representación de apoderados y origen en dominio corporativo autenticado. |

- **Firmantes invitados (`/sign/{token}`):** Nunca requieren crear cuenta; su identidad se respalda mediante e.firma SAT o correo nominativo + OTP (Correo/WhatsApp/SMS) + IP + User-Agent.

---

## 12. Control de Acceso Basado en Roles (RBAC), Carga Masiva CSV y Verificación de Identidad

Implementado en `backend/app/services/rbac.py`, `backend/app/services/user_bulk_import.py`, `backend/app/api/routes/tenant.py`, `backend/app/api/routes/admin.py`, `frontend/src/app/dashboard/page.tsx` y `frontend/src/app/admin/page.tsx`:

| Rol | Alcance | Capacidades principales |
| :--- | :--- | :--- |
| **`SUPERADMIN`** | Plataforma | Administración global de todos los *tenants*, planes, créditos, dictámenes y carga masiva global (`/v1/admin/*`). |
| **`OWNER`** | Empresa (*Tenant*) | Propietario del tenant: control total, facturación, políticas de retención, usuarios internos y externos. |
| **`ADMIN`** | Empresa (*Tenant*) | Administrador de empresa: configura preferencias, da de alta/modifica usuarios internos y externos, ejecuta carga masiva CSV y gestión LFPDPPP. |
| **`REPO_MANAGER`** | Empresa (*Tenant*) | Gestor de repositorio: administra expedientes y carpetas, archiva, solicita firmas y da de alta contactos externos (sin gestionar usuarios internos ni facturación). |
| **`OPERATOR_SENDER`** | Empresa (*Tenant*) | Operador solicitante: crea flujos y solicita firmas, archiva documentos en repositorio y da de alta firmantes externos (`tenant_external_contacts` y CSV `EXTERNAL`). No puede dar de alta usuarios internos ni modificar políticas de empresa. |
| **`SIGNER_INTERNAL`** | Empresa (*Tenant*) | Firmante interno: únicamente firma documentos asignados y consulta sus expedientes. |
| **`AUDITOR_VIEWER`** | Empresa (*Tenant*) | Auditor / Consulta: solo lectura de documentos firmados, informes técnicos y actas de destrucción. |
| **`EXTERNAL_CONTACT`** | Directorio Externo (`tenant_external_contacts`) | Firmantes externos recurrentes (clientes, proveedores, contrapartes) sin acceso administrativo al tenant. |

### Carga Masiva vía Plantilla CSV
- Endpoint de descarga de plantilla oficial UTF-8 BOM: `GET /v1/tenant/users/template.csv` y `GET /v1/admin/users/template.csv` (`tipo_usuario,rol,nombre_completo,correo,telefono,rfc,calidad_habitual`).
- Endpoint de importación: `POST /v1/tenant/users/bulk-import` y `POST /v1/admin/users/bulk-import`.
- **Regla de seguridad:** `OPERATOR_SENDER` y `REPO_MANAGER` únicamente pueden importar filas `EXTERNAL`; cualquier fila `INTERNAL` en su carga es rechazada fila por fila en el reporte de errores. `OWNER`, `ADMIN` y `SUPERADMIN` pueden importar tanto `INTERNAL` como `EXTERNAL`.

### Verificación Real de Identidad en Altas Pre-registradas
El pre-registro individual o por CSV únicamente **pre-autoriza** el perfil (`users.identity_verified = FALSE` en internos):
1. **Acceso a plataforma (usuarios internos):** `identity_verified` cambia a `TRUE` únicamente cuando el titular valida la posesión real del correo mediante **Magic Link** o **Google OAuth** (`backend/app/services/auth.py`).
2. **Al momento de firmar (internos y externos):** La identidad jurídica se acredita mediante **e.firma SAT** (`.cer`/`.key` con validación de RFC esperado cuando se configura), **OTP en vivo** (Correo/WhatsApp/SMS) o **INE / Licencia + Selfie en vivo** (`SIMPLE_KYC`), además de IP y User-Agent en la bitácora.

### Aislamiento de Evidencia Biométrica (KYC) y Trazos Autógrafos
- **Bucket dedicado para KYC (`KYC_GCS_BUCKET_NAME`):** Las imágenes de identificación oficial y selfie en vivo se almacenan aisladas de los PDFs en el bucket `fidesign_kyc_vault` (`backend/app/services/storage.py` → `get_kyc_storage_provider`), con acceso público bloqueado (`public_access_prevention=enforced`).
- **Trazos autógrafos fuera de PostgreSQL:** Los trazos de firma simple se guardan como archivos PNG en Storage (`tenants/{tenant_id}/signatures/...`), conservando en `workflow_signers` únicamente `signature_image_key` y `signature_image_sha256` (`backend/app/api/routes/workflows.py`), lo que facilita su purga LFPDPPP (`backend/app/services/user_erasure.py`).

### Alta Independiente de Organizaciones y Ficha Ejecutiva (`org_summary.py`)
- **Perfilamiento de 3 preguntas (`POST /v1/admin/tenants` y `GET /v1/admin/tenants/preset-preview`):** Permite dar de alta organizaciones sin depender de un usuario inicial, sugiriendo plan, retención, modo de eliminación, retención KYC y plantilla de bóveda según tamaño (`SOLO`, `PYME`, `ENTERPRISE`), industria (`GENERAL`, `FINTECH_REAL_ESTATE`, `HR_LEGAL`, `HEALTH_TECH`) y preferencia de custodia (`FIDESIGN_GCS` vs `CLIENT_OWN_REPO`).
- **Ficha Ejecutiva por Organización (`GET /v1/tenant/organization-summary` y `GET /v1/admin/tenants/{tenant_id}/summary`):** Expone tanto al Admin/Owner de la empresa (`/dashboard`) como al SuperAdmin (`/admin`) el desglose de usuarios por rol RBAC, verificación de identidad, contactos externos, documentos firmados/en proceso/cancelados/papelera, saldo prepago disponible vs consumido, cuota de repositorio y alertas de capacidad.

### Bitácora Híbrida de Auditoría Inmutable (`audit_logs.py` → `fidesign_audit_logs`)
- **Arquitectura *Hot → Cold WORM*:** Los eventos críticos de seguridad y gobernanza (`USER_LOGIN`, `USER_INTERNAL_CREATED`, `USER_ROLE_UPDATED`, `ADMIN_TENANT_CREATED`, `ADMIN_USERS_BULK_IMPORTED`, etc.) se registran en `security_audit_logs` con cadena criptográfica independiente por tenant (`prev_event_hash → event_hash`, PostgreSQL 30 días) y se archivan comprimidos en `.jsonl.gz` dentro del bucket dedicado `fidesign_audit_logs` (`tenants/{tenant_id}/audit/YYYY/MM/...` y `platform/admin-audit/...`), conservando en `audit_log_batches` únicamente el índice y `batch_sha256`.
- **Autoservicio independiente del cliente:** Los roles `OWNER`, `ADMIN` y `AUDITOR_VIEWER` pueden consultar, exportar a CSV, descargar sus lotes `.jsonl.gz` y verificar criptográficamente su integridad desde `/dashboard` (`GET /v1/tenant/audit-logs`, `GET /v1/tenant/audit-batches/{id}/download`, `POST /v1/tenant/audit-batches/{id}/verify`) sin depender de FideSign.
