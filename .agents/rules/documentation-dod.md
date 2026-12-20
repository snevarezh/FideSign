---
trigger: always_on
description: "Definition of Done documental obligatoria para todo cambio técnico o de diseño en FideSign."
---

# Regla Obligatoria: Definition of Done (DoD) Documental — FideSign

Esta regla aplica a toda tarea ejecutada por agentes de IA o desarrolladores en el repositorio **FideSign**.

## Criterio Obligatorio de Cierre (Definition of Done)

En **cada interacción** que involucre cambios técnicos o definiciones de diseño, el agente debe **juzgar explícitamente si corresponde actualizar la documentación**. Ninguna tarea que modifique o agregue:
- Endpoints REST o payloads de webhooks,
- Esquemas de base de datos o políticas RLS,
- Flujos criptográficos (client-side o PAdES / OCSP / CRL),
- Reglas de negocio, estados del documento, decisiones arquitectónicas o términos nuevos del dominio,
- Vistas o componentes de interfaz de usuario (verificando cumplimiento de `docs/06-branding-y-ux-ui.md`),

se considera **terminada** hasta cumplir con los siguientes puntos:

1. **Actualización de Documentación Viva (`/docs`):**
   - Actualizar el documento correspondiente (`docs/01-arquitectura-y-flujos.md`, `docs/02-reglas-negocio-y-regulatorio.md`, `docs/03-modelo-datos-y-api.md` o `docs/06-branding-y-ux-ui.md`) para reflejar exactamente el comportamiento implementado.
   - Si la tarea introduce una nueva decisión arquitectónica relevante o cambia una existente, crear un nuevo ADR numerado en `docs/adr/NNN-titulo-corto.md` e indexarlo en `GEMINI.md`.
   - Si se introducen acrónimos técnicos, estándares o conceptos propios del sistema que no estén en `docs/04-glosario.md`, agregarlos al glosario con una definición corta.

2. **Trazabilidad Exacta al Código Fuente:**
   - Cada documento actualizado debe referenciar las **rutas exactas de los archivos del código fuente** (y nombres de módulos/clases/endpoints reales) conforme se vayan creando o modificando.
   - Está prohibido documentar rutas o símbolos inexistentes como si ya estuvieran implementados; cualquier contrato futuro debe marcarse explícitamente como *Planificado*.

3. **Verificación Final:**
   - Antes de reportar una tarea como completada, verificar que `GEMINI.md` (Índice Maestro) y `/docs/*` permanezcan coherentes con el código actual del repositorio.
