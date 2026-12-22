# 05. Marco de Compliance y Controles (Basado en Secure Controls Framework — SCF)

Este documento mapea los controles técnicos y operativos de **FideSign** contra el **Secure Controls Framework (SCF)** para alinear el producto con estándares internacionales (**SOC 2**, **GDPR**, **ISO 27001 / ISO 32000**) y regulación mexicana (**LFPDPPP**, **LFEA**, **Código de Comercio**, **NOM-151**).

---

## 1. Matriz de Controles por Dominio SCF

| Dominio SCF | Control FideSign | Implementación Técnica / Política | Marcos Cubiertos |
| :--- | :--- | :--- | :--- |
| **CRY (Criptografía)** | Firma Zero-Knowledge en cliente | `.key` y contraseña mueren en RAM del navegador (`extractable: false` en WebCrypto); limpieza de buffers en `finally`. | LFEA, SOC 2, ISO 27001 |
| **CRY / DCH (Integridad)** | Estándar PAdES-LTA (DSS + Refrendo) | Ensamblaje `pyHanko` con firma `RSASSA-PKCS1-v1_5` SHA-256, cadena CA completa, diccionario **DSS**, sello RFC 3161 conmutable y refrendo periódico antes del vencimiento del algoritmo. | ISO 32000, LFEA, Código de Comercio, CNPCF |
| **DCH (Evidencia Simple)** | Blindaje de `HYBRID_CHOICE` | OTP verificado + hash SHA-256 antes/después + *User-Agent* + **Sello PAdES institucional de FideSign**. | Código de Comercio Art. 89, SOC 2 |
| **PRI (Privacidad)** | Retención configurable y modo efímero | `TENANTS.retention_days` (`0` = borrado inmediato de GCS tras descarga); al expirar `expires_at` se elimina el binario conservando solo hashes y auditoría. | **LFPDPPP**, **GDPR** (Minimización / Derecho al olvido) |
| **PRI / AAT (IA Segura)** | Zero Data Retention (ZDR) en `fidesign-intake` | Parseo XML determinístico previo; no enviar expedientes reales al LLM cuando baste la plantilla vacía; OCR/VLM únicamente bajo política **ZDR**. | **LFPDPPP**, **GDPR**, SOC 2 |
| **IAC (Control de Acceso)** | Multi-tenancy con RLS + Auth sin contraseñas | Aislamiento por `tenant_id` en Neon PostgreSQL (**RLS**); Magic Link + OIDC (Google / Entra ID), SAML 2.0 (Okta), TOTP y KYC con `e.firma`. | SOC 2, ISO 27001, SOX (controles de acceso) |
| **NET (Seguridad de Red)** | Zero-Trust Origin Exposure | VPS Hetzner sin puertos HTTP/HTTPS abiertos (`80`/`443`/`3000`/`8000` cerrados); exposición exclusiva vía Cloudflare Tunnel (**QUIC**). | SOC 2, ISO 27001 |
| **MON / LOG (Auditoría)** | Bitácora *Append-Only*, Híbrida WORM y Evidencia Forense | Tablas `SIGNATURE_AUDITS`, `EVIDENCE_EVENTS`, `SECURITY_AUDIT_LOGS` (capa caliente 30d) → `AUDIT_LOG_BATCHES` en bucket GCS dedicado `fidesign_audit_logs` (`.jsonl.gz` encadenados por `tenant_id` con verificación `SHA-256`) y `DELETION_CERTIFICATES` PDF. | SOC 2, LFEA, NOM-151, SOX, **ISO 27037 / 27041**, CNPCF |

---

## 2. Políticas Operativas Propuestas (Listas para Clientes B2B)

1. **Política de Custodia Cero de Llaves Privadas:** FideSign certifica técnicamente que no recibe, procesa ni almacena llaves privadas `.key` ni contraseñas de `e.firma`.
2. **Política de Retención y Purga Automática (LFPDPPP / GDPR):** Cada organización define `retention_days`. Los documentos expirados se purgan de **GCS**, manteniendo únicamente evidencia criptográfica no identificable o mínima en `SIGNATURE_AUDITS` para preservar la verificabilidad de `/verify/{uuid}`.
3. **Política de Uso de IA con Retención Cero (ZDR):** Ningún documento procesado por `fidesign-intake` se utiliza para entrenar modelos externos; los proveedores de LLM/OCR deben operar bajo acuerdo **Zero Data Retention**.
4. **Política de Continuidad y Resiliencia SAT:** Validación OCSP con reintentos, fallback a caché CRL y empotrado **PAdES-LTV (DSS)** para que la validez jurídica no dependa de la disponibilidad futura de servidores externos.

---

## 3. Análisis de Riesgos de Retención (Sobre-Retención vs. Sub-Retención)

| Escenario | Riesgos Jurídicos y Técnicos | Mitigación en FideSign |
| :--- | :--- | :--- |
| **Retener más tiempo del necesario (Sobre-retención)** | • Violación a los principios de **finalidad y proporcionalidad (LFPDPPP)**.<br>• Mayor superficie de exposición en caso de incidente con datos sensibles (INE / biometría facial).<br>• Sanciones administrativas por conservar datos cuya finalidad ya concluyó. | • Purga automática programada por `retention_days` y `kyc_retention_days` (conservando solo hashes SHA-256 y bitácora mínima).<br>• Borrado criptográfico en `fidesign-vault`. |
| **Retener menos tiempo del necesario (Sub-retención)** | • Pérdida de evidencia documental o de identidad antes de que prescriban acciones legales (ej. **1–2 años** laboral, **3 años** pagaré Art. 165 LGTOC, **5–10 años** contratos civiles/mercantiles).<br>• Indefensión en juicio si el cliente no descargó el paquete pericial antes de la purga. | • Advertencia explícita al configurar retención corta (`0` o `30` días).<br>• Descarga inmediata del PDF firmado + correo adjunto al completar.<br>• Opción de archivo en `fidesign-vault` con retención extendida. |
| **Repositorio propio del Cliente (`CLIENT_OWN_REPO`)** | • Riesgo de desalineación de responsabilidades si el cliente asume que FideSign mantiene un respaldo tras pedir borrado inmediato. | • Modo **Efímero (0 días)** forzado automáticamente (`retention_days = 0`, `kyc_retention_days = 0`) con delegación explícita en Aviso de Privacidad y Términos de Uso. |

---

## 4. Aislamiento de Buckets GCS, RBAC y Bloqueo Art. 26 LFPDPPP

- **Separación física en GCS (`US-EAST1`):** `fidesign_pro` (PDFs y trazos autógrafos), `fidesign_kyc_vault` (INE/Licencia/Pasaporte + Selfie con acceso público bloqueado) y `fidesign_audit_logs` (bitácoras inmutables `.jsonl.gz` por tenant).
- **Pre-registro y verificación de identidad:** El alta individual o masiva (CSV) deja `users.identity_verified = FALSE` hasta que el titular valida su correo por Magic Link / Google OAuth o firma criptográficamente; la empresa cliente actúa como Responsable del pre-registro.
- **Bloqueo Art. 26 LFPDPPP:** Antes de suprimir datos de titulares vinculados a documentos vigentes, se aplica bloqueo preventivo para no destruir evidencia exigible y, al concluir la vigencia, se emite un Acta de Destrucción PDF con `certificate_sha256`.
