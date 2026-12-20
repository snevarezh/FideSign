# 01. Arquitectura y Flujos del Sistema

## 1. Principio Rector: Zero-Knowledge Client-Side Signing

FideSign separa estrictamente la **posesión de la llave privada (`.key`)** del **ensamblaje PAdES y la validación SAT (OCSP/CRL)**. Ningún secreto del firmante (llave privada PKCS#8 ni contraseña) cruza la red hacia los servidores de FideSign.

### Implementación actual relacionada
- Módulo criptográfico en navegador: `frontend/src/lib/efirma.ts` (`parseCerCertificate`, `decryptKeyToWebCrypto`, `signPayloadWithEfirma`, `signPdfHashWithEfirma`)
- Interfaz de carga, firma local y sistema visual (Brandbook v2.0): `frontend/src/app/globals.css` (tokens `@theme`), `frontend/src/app/layout.tsx`, `frontend/src/components/SiteHeader.tsx`, `frontend/src/components/PdfUploadZone.tsx`, `frontend/src/components/EfirmaSignPanel.tsx` (captura de fecha declarada en formato `dd/mm/aaaa`), y páginas legales `frontend/src/app/privacidad/page.tsx`, `frontend/src/app/terminos/page.tsx`
- Cliente API frontend: `frontend/src/lib/api.ts` (`preparePadesSigning`, `finalizePadesSigning`)
- Validador SAT OCSP/CRL y cadena CA: `backend/app/services/sat_validator.py` (`validate_sat_certificate`, `fetch_certificate_chain_der`)
- Ensamblador PAdES diferido (`pyHanko` + sello QR + cadena SAT + DSS/LTV + auto-verificación post-ensamblaje): `backend/app/services/pades_signer.py` (`prepare_pades_signing`, `finalize_pades_signing`)
- Inspector PAdES y verificador de integridad: `backend/app/services/pdf_inspector.py` (`inspect_pdf_signatures`, `verify_pdf_cryptographic_integrity`) y `backend/app/api/routes/verify.py`
- Rutas REST de firma y validación: `backend/app/api/routes/documents.py`
- Desacoplamiento TSA (`Rfc3161TimestampProvider` / `DisabledTimestampProvider`): `backend/app/services/timestamp.py`
- Despliegue Producción (Cloudflare Tunnel + Docker + Neon + GCS): `docker-compose.prod.yml`, `frontend/Dockerfile.prod`, `backend/.env.prod.example`, `backend/app/services/storage.py` (`GcsStorageProvider`)

---

## 2. Diagrama de Secuencia: Flujo Zero-Knowledge de Firma PAdES

```mermaid
sequenceDiagram
    autonumber
    actor U as Usuario Firmante
    participant B as Navegador (Next.js + WebCrypto)
    participant API as Backend (FastAPI + pyHanko)
    participant SAT as Servicios SAT (OCSP / CRL)
    participant DB as PostgreSQL (Neon + RLS)

    U->>B: Selecciona PDF, certificado (.cer), llave (.key) y contraseña
    Note over B: Descifrado PKCS#8 en RAM (node-forge)<br/>Importación no exportable en WebCrypto
    B->>B: Valida PDF (pdf-lib) y calcula digest SHA-256
    B->>B: Firma digest SHA-256 con RSASSA-PKCS1-v1_5 (RAM)
    B->>B: Limpia buffers de llave privada en RAM y verifica firma local

    B->>API: Envía PDF/hash + .cer público + firma PKCS#1/CMS (SIN .key ni contraseña)
    API->>SAT: Consulta estado de revocación del .cer (OCSP)
    alt OCSP responde
        SAT-->>API: Estado GOOD / REVOKED / UNKNOWN
    else Timeout o falla intermitente SAT
        API->>SAT: Fallback a caché local / descarga de CRL
        SAT-->>API: Lista CRL vigente
    end

    alt Certificado vigente y válido
        API->>API: Ensambla firma PAdES (ISO 32000) con pyHanko + QR de verificación
        opt TSA_ENABLED=true (Fase 2/3)
            API->>API: Solicita TimeStampToken vía TimestampProvider
        end
        API->>DB: Registra documento firmado y auditoría (RLS por tenant_id)
        API-->>B: Retorna PDF PAdES firmado y UUID de verificación
    else Certificado revocado o expirado
        API-->>B: Rechaza firma (HTTP 422) con detalle de estado SAT
    end
```

---

## 3. Topología de Servicios

```mermaid
flowchart LR
    subgraph Client["Navegador del Cliente (Zero-Knowledge)"]
        UI["Next.js App Router (frontend/src/app/page.tsx)"]
        CRYPTO["node-forge + pdf-lib + WebCrypto (frontend/src/lib/efirma.ts)"]
        UI --> CRYPTO
    end

    subgraph Server["Infraestructura FideSign (Docker / Cloud)"]
        API["FastAPI + pyHanko (backend/app/main.py)"]
        TSA["TimestampProvider (backend/app/services/timestamp.py)"]
        CACHE["Caché CRL / OCSP"]
        API --> TSA
        API --> CACHE
    end

    subgraph Data["Persistencia (Neon + GCS)"]
        PG["PostgreSQL con RLS"]
        STORAGE["Storage Cifrado (PDFs)"]
    end

    subgraph External["Servicios Externos"]
        SAT["SAT OCSP / CRL"]
        PSC["PSC NOM-151 (Opcional Fase 2/3)"]
    end

    CRYPTO -->|"HTTPS: .cer público, firma, PDF"| API
    API --> SAT
    TSA -.->|"Solo si TSA_ENABLED=true"| PSC
    API --> PG
    API --> STORAGE
```

---

## 4. Límites Estrictos de Seguridad (Qué cruza la red vs. qué muere en RAM)

| Dato / Artefacto | Ubicación de Procesamiento | ¿Cruza la Red? | Regla de Seguridad |
| :--- | :--- | :--- | :--- |
| Archivo `.key` (PKCS#8 cifrado) | RAM del navegador | **NUNCA** | Prohibido enviarlo al backend o almacenarlo. |
| Contraseña de la e.firma | RAM del navegador | **NUNCA** | Solo se usa para `decryptPrivateKeyInfo` en RAM. |
| Llave privada descifrada (`CryptoKey`) | WebCrypto (`extractable: false`) | **NUNCA** | Los buffers temporales se sobrescriben con ceros en `finally`. |
| Certificado público (`.cer` X.509) | Navegador y Backend | Sí | Material público; necesario para OCSP/CRL y cadena PAdES. |
| Digest SHA-256 y firma generada | Navegador → Backend | Sí | Prueba criptográfica generada localmente por el firmante. |
| Documento PDF original y firmado | Navegador ↔ Backend / Storage | Sí | Almacenado cifrado en reposo con aislamiento multi-tenant (RLS). |

---

## 5. Topología de Producción (Hetzner VPS + Cloudflare Tunnel)

- **Orquestación:** `docker-compose.prod.yml` ejecuta `cloudflared` (`fidesign-tunnel-prd`), `backend` (`uvicorn ... --workers 1`) y `frontend` (`frontend/Dockerfile.prod` con `output: "standalone"` en `frontend/next.config.ts`).
- **Enrutamiento y TLS:** Cloudflare Tunnel expone los servicios sin abrir puertos HTTP/HTTPS (`80`/`443`/`3000`/`8000`) en el firewall del VPS:
  - `https://fidesign.mx` y `https://www.fidesign.mx` → `http://frontend:3000`
  - `https://api.fidesign.mx` → `http://backend:8000`
- **Variables de producción:** `backend/.env.prod.example` (`CORS_ORIGINS`, `FRONTEND_BASE_URL=https://fidesign.mx`) y `.env` en el VPS con `CLOUDFLARE_TUNNEL_TOKEN`.

---

## 6. Arquitectura Modular en 4 Dominios (ADR-005)

Para proteger el núcleo criptográfico Zero-Knowledge y escalar de forma desacoplada, FideSign organiza sus responsabilidades en 4 dominios:

```mermaid
flowchart LR
    IAM["fidesign-iam (Auth, RLS, API Keys, Planes)"]
    INTAKE["fidesign-intake (IA .docx, OCR, CSV -> PDF/A)"]
    CORE["fidesign-core (Zero-Knowledge, OCSP/CRL, PAdES)"]
    TRUST["fidesign-trust (Verify QR, Outbox, NOM-151, L2 Merkle)"]

    IAM -->|"JWT / Tenant Context"| CORE
    INTAKE -->|"POST /v1/envelopes (PDF/A)"| CORE
    CORE -->|"Eventos Outbox / Hashes"| TRUST
```

- **`fidesign-iam`:** Identidad sin contraseñas y registro (`backend/app/api/routes/auth.py`, `backend/app/services/auth.py`, `backend/app/services/email.py`, `frontend/src/app/register/page.tsx`), roles (`SUPERADMIN`, `OWNER`, `MEMBER`), panel de tenant (`backend/app/api/routes/tenant.py`, `frontend/src/app/dashboard/page.tsx`), administración global (`backend/app/api/routes/admin.py`, `frontend/src/app/admin/page.tsx`), aislamiento multi-tenant (RLS), API Keys (`fs_live_...`) y cuotas/planes (`backend/app/services/plans.py`: `free`, `pro`, `enterprise`).
- **`fidesign-core` *(MVP actual)*:** Motor Zero-Knowledge (`e.firma`), firma simple opcional, validación SAT OCSP/CRL, evolución a **PAdES-LTA** (archivado de cadena completa, OCSP/CRL, sello RFC 3161 conmutable en v1 vs. PSC en Fase 2, y refrendo periódico), flujo multi-firmante y ensamblaje PAdES (`pyHanko`). Al conectar Neon, las sesiones `prepare → finalize` (`_SESSIONS`) migrarán de RAM a BD/GCS para operar 100% *stateless*.
- **`fidesign-intake` *(Post-MVP)*:** Pipeline de 8 etapas con IA/OCR (bajo política **ZDR**) para formatos `.docx` legados, entregando un PDF/A limpio a `fidesign-core`. Por el consumo de RAM de `LibreOffice` (con fuentes métricas equivalentes), operará inicialmente solo como contenedor local en `DEV` (sin entorno `QAS` por ahora) y posteriormente en worker aislado fuera del VPS `CPX02`.
- **`fidesign-trust`:** Portal público `/verify/{uuid}`, **Validador Universal `/verify`** (para cualquier PDF firmado con `e.firma` / SE / PSC), **Página / Expediente de Evidencias** autosuficiente para pericial (con ambas fechas etiquetadas y cadena de eventos *append-only* `EVIDENCE_EVENTS`), widget embebible (`/embed/{token}` / `@fidesign/embed`), webhooks (`notification_outbox`), adaptador NOM-151 (`TimestampProvider`) y anclaje externo (transparencia tipo Merkle, WORM o L2).
- **`fidesign-vault` *(Exclusivo Plan Enterprise — Fase 1 Implementada)*:** Módulo de gestión de expedientes ([ADR-007](file:///c:/Antigravity/Projects/FideSign/docs/adr/007-modulo-expedientes-custodia-y-roles.md)) con custodia GCS dedicada por tenant y cifrado AES-256-GCM por objeto ([vault_storage.py](file:///c:/Antigravity/Projects/FideSign/backend/app/services/vault_storage.py)), explorador por niveles, previsualizador PDF, papelera Soft-Delete con Crypto-Shredding y RBAC/ACL auditables con exportación CSV/JSON ([vault.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/vault.py), [vault/page.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/vault/page.tsx)).
- **`fidesign-approvals` *(Implementado)*:** Módulo de **Aprobaciones Internas de la Compañía** ([approvals.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/approvals.py), [internal_ca.py](file:///c:/Antigravity/Projects/FideSign/backend/app/services/internal_ca.py), [approvals/page.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/approvals/page.tsx), [approve/[token]/page.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/approve/%5Btoken%5D/page.tsx)) para autorizaciones sin PDF mediante payloads JSON canónicos firmados con CA interna por organización/colaborador (o `e.firma` SAT), pasos `ALL`/`ANY_ONE` y widget embebible `?embed=1`.


