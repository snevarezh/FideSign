# ADR-005: Arquitectura Modular en 4 Dominios, `fidesign-intake` (IA) y Anclaje Blockchain

- **Estado:** Aprobada (Visión Post-MVP / Fases 2–4)
- **Fecha:** 2026-12-12
- **Componentes relacionados:** [01-arquitectura-y-flujos.md](file:///c:/Antigravity/Projects/FideSign/docs/01-arquitectura-y-flujos.md), [02-reglas-negocio-y-regulatorio.md](file:///c:/Antigravity/Projects/FideSign/docs/02-reglas-negocio-y-regulatorio.md), [04-glosario.md](file:///c:/Antigravity/Projects/FideSign/docs/04-glosario.md)

## Contexto

FideSign atiende dos segmentos complementarios bajo una estrategia **Product-Led Growth (*Land & Expand*)**:
1. **Desarrolladores / SaaS (API-First):** Consumen firma PAdES, validación SAT y verificación pública mediante API REST y componentes embebibles.
2. **Instituciones y PyMEs con procesos documentales intensivos** (escuelas, clínicas, RH, inmobiliarias): Requieren digitalizar, prellenar masivamente y recolectar firmas sobre formatos legados (`.docx`), con opciones cuando el firmante final no cuenta con `e.firma` vigente.

Para evitar un monolito rígido y proteger el núcleo criptográfico Zero-Knowledge, se requiere delimitar fronteras claras entre dominios.

## Decisión

1. **Separación en 4 Dominios Modulares (contratos HTTP síncronos + eventos vía Outbox):**
   - `fidesign-iam`: Identidad sin contraseñas, aislamiento multi-tenant (RLS), API Keys (`fs_live_...` / `sandbox`) y control de planes/cuotas.
   - `fidesign-core` *(MVP actual)*: Motor criptográfico Zero-Knowledge (`e.firma` SAT), firma electrónica simple opcional, validación OCSP/CRL, orquestación multi-firmante y ensamblaje PAdES (`pyHanko`).
   - `fidesign-intake` *(Post-MVP)*: Digitalización documental con IA sobre `.docx` legados, entregando un **PDF/A** limpio a `fidesign-core` vía contrato interno (`POST /v1/envelopes`).
   - `fidesign-trust`: Portal público `/verify/{uuid}`, despacho de webhooks (`notification_outbox`), adaptador NOM-151 (`TimestampProvider`) y notarización blockchain opcional.

2. **Pipeline de 8 Etapas en `fidesign-intake`:**
   1. Reconocimiento y deduplicación de variables entre múltiples `.docx` con parser + LLM → esquema unificado y CSV en blanco.
   2. Precarga opcional vía OCR/VLM (expedientes manuscritos) o importación directa de CSV/Excel.
   3. Definición de firmantes, orden y reglas `ANY_ONE` (firmantes sustitutos).
   4. Inyección de marcadores (`{{variable}}`) en el XML del `.docx` preservando diseño.
   5. Versionado de plantilla y generación de enlaces únicos por expediente.
   6. Formulario web responsivo para revisión/corrección de datos y previsualización.
   7. Conversión determinística a PDF/A y firma bajo política configurable (`EFIRMA_ONLY`, `HYBRID_CHOICE`, `PRINT_AND_SCAN_FALLBACK`).
   8. Entrega, notificación y custodia en GCS.

3. **Anclaje Blockchain Opcional (`fidesign-trust`):**
   - Agrupación periódica de hashes SHA-256 de PDFs PAdES finalizados en un **Merkle Tree**, anclando únicamente el `Merkle Root` en una red **L2** (Base / Arbitrum) como prueba pública e inmutable complementaria (sin sustituir validez legal mexicana ni NOM-151), además de emisión de eventos tras `document.completed` para integraciones (*escrow*, accesos).

## Alternativas Descartadas

- **Acoplar parsing `.docx`, LLM y OCR dentro del núcleo PAdES:** Descartada porque introduce dependencias pesadas y superficie de fallo en el servicio crítico de firma.
- **Exigir `e.firma` obligatoria en todos los trámites escolares/administrativos:** Descartada porque frena la adopción en usuarios finales sin FIEL; se resuelve con políticas configurables por documento (`HYBRID_CHOICE`).

## Consecuencias Técnicas

- **Positivas:** El núcleo criptográfico (`fidesign-core`) permanece limpio, auditable y ligero en el VPS `CPX02`; `fidesign-intake` puede escalar en workers separados cuando se active.
- **Negativas / Trade-offs:** Requiere mantener contratos internos versionados (`POST /v1/envelopes`) entre `fidesign-intake` y `fidesign-core`, y diferenciar claramente en UX el valor probatorio entre `EFIRMA_ONLY` (LFEA) y firma simple (`HYBRID_CHOICE`).
