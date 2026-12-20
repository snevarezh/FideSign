---
trigger: glob
globs: "backend/app/api/routes/*.py, backend/app/services/evidence_store.py, backend/app/services/auth.py, backend/app/services/storage.py, backend/migrations/**"
description: "Reglas de aislamiento multi-tenant (Neon RLS), seguridad de secretos, GCS y bitácora append-only."
---

# Reglas de Seguridad, Neon RLS, GCS y Bitácora Pericial

1. **Aislamiento Multi-Tenant (RLS):**
   - Toda consulta o mutación sobre `documents`, `signature_audits`, `api_keys` o `document_signers` debe estar acotada por `tenant_id` y respetar las políticas RLS de Neon.
   - El portal público `/v1/verify/{uuid}` solo debe exponer la proyección pública acotada por `verification_uuid`, sin filtrar datos internos del tenant ni otros documentos.
2. **Bitácora Inmutable (`EVIDENCE_EVENTS`):**
   - Los eventos de evidencia son estrictamente *append-only* con hashes encadenados (`prev_event_hash` -> `event_hash`). Nunca actualizar ni eliminar filas históricas de auditoría.
3. **Cero Exposición de Secretos y PII:**
   - Nunca registrar en logs ni devolver en errores JSON: tokens JWT, secretos de API Keys (`fs_live_...`), credenciales de Google/AWS/Neon ni llaves privadas.
4. **Almacenamiento y Retención (LFPDPPP):**
   - Todo acceso a PDFs debe pasar por `StorageProvider` (`backend/app/services/storage.py`) respetando `retention_days` del tenant (incluyendo modo efímero `0` días).
