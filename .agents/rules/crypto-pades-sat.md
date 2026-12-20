---
trigger: glob
globs: "frontend/src/lib/efirma.ts, backend/app/services/pades_signer.py, backend/app/services/sat_validator.py, backend/app/services/pdf_inspector.py, backend/app/services/timestamp.py"
description: "Invariantes criptográficas Zero-Knowledge, PAdES (pyHanko) y validación SAT (OCSP/CRL)."
---

# Reglas de Criptografía Zero-Knowledge, PAdES y SAT

1. **Zero-Knowledge Estricto (ADR-001):**
   - El archivo `.key` y la contraseña de la `e.firma` NUNCA salen del navegador ni se envían al backend.
   - En `frontend/src/lib/efirma.ts`, importar la llave privada con `extractable: false` en WebCrypto y sobrescribir con ceros los buffers sensibles en `finally`.
2. **Estándar PAdES y Compatibilidad SAT (`pyHanko`):**
   - Usar siempre `IncrementalPdfFileWriter` para no invalidar firmas previas en flujos multi-firmante.
   - Preservar el parche de `asn1crypto` (`NameTypeAndValue._oid_specs["unique_identifier"] = core.Any`) porque los certificados `.cer` reales del SAT codifican `OID 2.5.4.45` como `PrintableString` (tag 19) en vez de `OctetBitString` (tag 3).
   - Incluir cadena CA emisora (AIA `CA_ISSUERS`), DSS/LTV cuando esté disponible y auto-verificación post-ensamblaje antes de responder al cliente.
3. **Desacoplamiento TSA / NOM-151 (ADR-002):**
   - Todo sellado de tiempo debe pasar por la interfaz `TimestampProvider` (`backend/app/services/timestamp.py`). No acoplar lógica de negocio a un PSC específico ni bloquear una firma si un TSA externo falla cuando `TSA_ENABLED=false`.
4. **Resiliencia SAT:**
   - Mantener reintentos en OCSP y fallback a caché CRL en `sat_validator.py`.
