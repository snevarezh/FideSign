# ADR-007: Módulo de Gestión de Expedientes (`fidesign-vault`), Custodia Dual, Borrado Criptográfico y RBAC/ACL Auditables

- **Estado:** Aprobado (Diseño consolidado — Pendiente de implementación en código)
- **Fecha:** 2026-12-14
- **Dominio:** `fidesign-vault` (Exclusivo Plan `enterprise` / `SUPERADMIN`, integrado con `fidesign-core`)

---

## 1. Contexto
Las empresas cliente necesitan organizar los documentos firmados y por firmar dentro de una estructura de expedientes (empleados, contratos, proveedores, alumnos/pacientes), con soporte para custodia administrada por FideSign o en su propia nube privada (Google Drive / OneDrive), visualización jerárquica de carpetas, previsualizador PDF integrado y control granular de accesos auditable.

---

## 2. Decisiones Arquitectónicas

### A. Gobernanza por Carpeta Nivel 1 (Plantillas como Reglas, No Sobrescritura)
1. **Carpetas Nivel 1:** Cada empresa puede tener una o varias carpetas raíz de Nivel 1 (ej. `/Empleados`, `/Contratos`, `/Expedientes`). Cada carpeta Nivel 1 posee su propia **regla de estructura** (`vault_folder_schemas`).
2. **Modos por Nivel (Nivel 2 en adelante):** En cada nivel definido, el administrador elige:
   - `CATALOG`: Lista cerrada de nombres permitidos (la UI ofrece un selector con las opciones válidas).
   - `PATTERN`: Nomenclatura obligatoria validada (ej. `YEAR` 4 dígitos, `RFC`, `YYYY-MM` o patrón personalizado).
   - `FREE`: Libre creación de subcarpetas.
   - Adicionalmente, el cliente decide si permite o bloquea subcarpetas más allá del último nivel configurado (`allow_extra_depth`).
3. **Evolución No Destructiva y Marcado Gráfico:**
   - Cambiar la plantilla de un Nivel 1 **nunca borra, mueve ni renombra** carpetas o archivos existentes.
   - Antes de aplicar un cambio de regla, la UI muestra una **evaluación de impacto** indicando cuántas carpetas existentes quedarán fuera de la nueva norma.
   - Las carpetas existentes que no cumplan la regla vigente se muestran gráficamente en el explorador con un badge en **Ámbar Preventivo (`⚠ Fuera de regla`)**, su motivo exacto y un filtro rápido para revisarlas.
4. **Integración con Firma y Multifirmas:** Al enviar o finalizar un flujo en `fidesign-core`, el PDF firmado y su expediente pericial se archivan automáticamente en la carpeta del expediente destino.

### B. Custodia Dual detrás de `VaultStorageProvider`
1. **Fase 1 (Implementación inicial) — Custodia FideSign (`GCS_TENANT_BUCKET`):**
   - Al habilitar el módulo para una empresa `enterprise`, FideSign aprovisiona automáticamente un **bucket dedicado en Google Cloud Storage** (`fidesign-vault-{tenant_id}`) utilizando la Service Account de plataforma.
   - Incluye aislamiento físico por tenant, cifrado en reposo y *Object Versioning*.
2. **Fase 2 — Custodia Privada (`GOOGLE_DRIVE` / `ONEDRIVE`):**
   - Conexión OAuth 2.0 con mínimo privilegio (`drive.file` en Google Drive; carpeta dedicada de app en OneDrive/SharePoint).
   - `refresh_token` cifrado con **AES-256-GCM** en Neon.
   - FideSign conserva en Neon los hashes `SHA-256` y la bitácora *append-only* para garantizar verificación de integridad en `/verify/{uuid}` incluso cuando el binario vive en la nube privada del cliente.

### C. Soft-Delete y Borrado Seguro ("Grado Militar" / NIST SP 800-88)
1. **Papelera (Soft-Delete):** Eliminar un documento lo mueve a estado `DELETED` (Papelera) conservando su trazabilidad en la bitácora.
2. **Vaciado Definitivo (Purge) con Confirmación Reforzada:**
   - Exige confirmación explícita tipo Google/GitHub: el usuario autorizado debe escribir una palabra/frase exacta (ej. `ELIMINAR DEFINITIVAMENTE`) tras leer la advertencia de pérdida irreversible de evidencia documental.
   - **Mecanismo técnico de borrado:**
     - En almacenamiento en la nube (GCS): **Crypto-Shredding** (cifrado por objeto con DEK única y destrucción de la llave conforme a NIST SP 800-88 *Cryptographic Erase*) + eliminación de todas las generaciones/versiones del objeto en el bucket.
     - En disco local temporal: sobrescritura previa al borrado físico (`unlink`).

### D. Roles por Caso de Uso, ACL por Carpeta y Exportación de Privilegios
1. **Principio *Deny-by-Default*:** Todo usuario nuevo (excepto `OWNER`) inicia sin acceso a carpetas hasta recibir una asignación explícita.
2. **Roles preconfigurados por caso de uso + permisos combinables:**
   - `OWNER` (Administrador Empresa): Control total de estructura, custodia, roles y purga.
   - `RECORDS_MANAGER` (Gestor / Archivo): Ver, subir, organizar, firmar y enviar a papelera (sin purga definitiva salvo permiso explícito).
   - `EDITOR_SIGNER` (Operador / Firmante): Ver, subir y firmar/enviar a firma (sin borrado).
   - `UPLOADER_ONLY` (Solo Carga — ej. reclutador/proveedor/sucursal): Solo subida en carpetas asignadas, sin borrado ni lectura global.
   - `VIEWER_AUDITOR` (Auditor / Solo Lectura): Previsualización y descarga de expedientes periciales, cero escritura/borrado.
   - Plantillas rápidas por área (*RH / Nómina*, *Legal / Contratos*, *Auditor Externo*, *Solo Carga*).
3. **Deslinde de Responsabilidad y Trazabilidad:**
   - Toda asignación o revocación de permisos se registra en bitácora inmutable (`PERMISSION_GRANTED`, `PERMISSION_REVOKED`, `ROLE_CHANGED`) indicando autor, fecha/hora y alcance. La empresa cliente es responsable de las políticas de acceso que configure.
4. **Exportación de Matriz de Privilegios:**
   - Exportación en **CSV / JSON** de la matriz completa (*Usuario, Rol, Carpetas asignadas, Permisos efectivos, Último acceso, Autorizante*) para revisiones periódicas de acceso (*Access Reviews* SOC 2 / ISO 27001).

---

## 3. Consecuencias
- El acceso queda estrictamente restringido al plan **`enterprise`** (y `SUPERADMIN`).
- La separación entre `VaultStorageProvider` y la bitácora en Neon permite soportar primero GCS dedicado y conectar Google Drive / OneDrive después sin cambiar la interfaz de explorador ni el previsualizador PDF.
