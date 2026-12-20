# ADR-003: Flujo Multi-Firmante PAdES (Secuencial, Paralelo y Grupos Alternativos)

- **Estado:** Aprobada (Implementación activa — `pro` / `enterprise`)
- **Fecha:** 2026-12-14
- **Componentes relacionados:** [pades_signer.py](file:///c:/Antigravity/Projects/FideSign/backend/app/services/pades_signer.py), [workflows.py](file:///c:/Antigravity/Projects/FideSign/backend/app/api/routes/workflows.py), [03-modelo-datos-y-api.md](file:///c:/Antigravity/Projects/FideSign/docs/03-modelo-datos-y-api.md)

## Contexto

Los flujos empresariales B2B requieren que un mismo documento PDF pueda ser firmado por múltiples participantes bajo distintas reglas de negocio:
1. **Orden secuencial estricto:** El firmante 2 no puede firmar ni ser notificado hasta que firme el participante 1.
2. **Orden indistinto (paralelo):** Varios participantes pueden firmar en cualquier orden.
3. **Firmas alternativas (*uno u otro*):** Un grupo de apoderados o representantes donde basta con que firme **cualquiera** de ellos para avanzar o completar la etapa.

En **PAdES (ISO 32000)**, cada firma electrónica avanzada calcula un `ByteRange` criptográfico sobre los bytes exactos del PDF en ese instante. Si dos firmantes preparan su firma simultáneamente sobre la misma revisión base del PDF o si el documento se re-serializa con otra librería, las firmas previas quedan invalidadas en Adobe Acrobat.

## Decisión

1. **Modelo unificado por etapas y reglas de grupo (`document_signers`):**
   - Cada documento tiene un `routing_mode` (`SEQUENTIAL`, `PARALLEL`, `HYBRID`) y participantes asignados a una etapa (`stage_order`).
   - Cada grupo dentro de una etapa define `group_rule`:
     - `ALL`: todos los integrantes del grupo deben firmar para completar la etapa.
     - `ANY_ONE`: en cuanto un integrante firma, el grupo se da por satisfecho y los demás integrantes pendientes pasan a estado `SKIPPED`.
   - **Método de firma configurable por participante:** El creador elige en cada paso si el firmante usa **`EFIRMA_SAT`** (e.firma Zero-Knowledge + PAdES) o **`SIMPLE_SIGNATURE`** (trazo manuscrito en pantalla + OTP por correo + huella SHA-256 + IP/timestamp).
   - **Vigencia y Rechazo (estilo Approvals):** Vigencia configurable (presets `3`, `7`, `15`, `30` días, abierto o sin vencimiento). Si un participante rechaza, el flujo pasa a `DECLINED`, salvo en grupos `ANY_ONE` mientras exista otro firmante disponible.
   - **Ubicación de firmas e integración con Vault:** El usuario elige entre posicionado automático en cuadrícula (`AUTO_GRID`) o selector visual de coordenadas (`MANUAL_COORDS`), y en planes `enterprise` elige la carpeta destino en `fidesign-vault` (o crea una subcarpeta válida al lanzar el flujo).
   - Validación opcional de `expected_rfc` para impedir que firme una persona distinta a la designada.

2. **Actualizaciones Incrementales PAdES + Lock por Documento:**
   - Toda firma `#2..#N` se aplica estrictamente con `IncrementalPdfFileWriter` de `pyHanko` ([pades_signer.py](file:///c:/Antigravity/Projects/FideSign/backend/app/services/pades_signer.py)) sobre la última revisión firmada (`revision_count`), usando un nombre de campo único (`FideSign_<idx>_<uuid>`) y una caja QR sin colisiones.
   - Durante el ensamblaje (`prepare → finalize`), el backend adquiere un **lock corto por `document_id`** (vía base de datos o caché distribuida) para serializar firmas concurrentes en modo paralelo/indistinto y garantizar que cada `ByteRange` se calcule sobre la revisión más reciente.

3. **Acceso sin fricción (Magic Links):**
   - Cada firmante activo recibe un enlace único `/sign/{token}` (almacenando únicamente `token_hash` en base de datos) para ejecutar la firma Zero-Knowledge en su navegador.

## Alternativas Descartadas

1. **Firmar hashes independientes fuera del PDF y estamparlos juntos al final:** Descartada porque el firmante no estaría firmando criptográficamente el `ByteRange` real de un documento PAdES verificable de forma nativa en Adobe Acrobat Reader.
2. **Re-renderizar el PDF con `pdf-lib` entre firmas:** Descartada porque altera los objetos y referencias cruzadas del PDF, rompiendo las firmas PAdES anteriores.

## Consecuencias Técnicas

- **Positivas:** Todas las firmas del flujo quedan incrustadas como revisiones incrementales PAdES independientes y válidas en Adobe Acrobat; el mismo modelo de datos soporta secuencias, paralelismo y grupos `ANY_ONE` sin casos especiales.
- **Negativas / Trade-offs:** En firmas paralelas concurrentes al mismo segundo, el segundo firmante espera brevemente (1–2 s) la liberación del lock del documento; además se requiere almacenamiento de revisiones del PDF y persistencia transaccional antes de habilitar Fase 2.
