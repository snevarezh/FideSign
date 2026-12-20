# 04. Glosario de Definiciones (Industria y Sistema)

Este glosario reúne los acrónimos, estándares técnicos, marcos regulatorios y conceptos propios de **FideSign** para mantener un lenguaje ubicuo entre desarrolladores, agentes de IA y documentación.

---

## 1. Términos Estándar y de Industria

| Término | Definición Corta |
| :--- | :--- |
| **ACID** | Propiedades de las transacciones en bases de datos (*Atomicity, Consistency, Isolation, Durability*) que garantizan integridad ante fallos o concurrencia (usadas en PostgreSQL para serializar firmas paralelas). |
| **ADRs** | *Architecture Decision Records*. Documentos breves en `/docs/adr/` que registran decisiones técnicas clave, su contexto, alternativas descartadas y consecuencias. |
| **Amazon SES** | *Simple Email Service* (AWS). Servicio de correo transaccional pago por uso (\$0.10 / 1,000 correos) elegido para FideSign en producción (requiere salida de *Sandbox* para envíos a destinatarios no verificados). |
| **CNPCF** | *Código Nacional de Procedimientos Civiles y Familiares* (México). Marco procesal (Arts. 308, 320, 328, 331 fr. I) que habilita la equivalencia funcional y prueba pericial informática de documentos electrónicos. |
| **DKIM** | *DomainKeys Identified Mail*. Firma criptográfica en registros DNS que autentica que un correo fue enviado legítimamente por el dominio `fidesign.mx` sin alteraciones. |
| **DMARC** | *Domain-based Message Authentication, Reporting, and Conformance*. Política DNS que indica a los receptores cómo tratar correos que fallen SPF o DKIM y protege contra suplantación. |
| **DSS** | *Document Security Store*. Diccionario dentro de un PDF PAdES-LTV donde se embeben certificados y respuestas OCSP/CRL para validar la firma años después. |
| **Escrow** | Mecanismo de custodia condicional (en contratos inteligentes o financieros) donde fondos o accesos se liberan automáticamente tras un evento verificable como `document.completed`. |
| **GCS** | *Google Cloud Storage*. Servicio de almacenamiento de objetos en la nube elegido en FideSign para alojar de forma segura los PDFs originales, revisiones incrementales y documentos firmados. |
| **GDPR** | *General Data Protection Regulation* (Unión Europea). Estándar de privacidad que guía controles de minimización, retención configurable y eliminación de datos en FideSign. |
| **IAM** | *Identity and Access Management* (AWS). Sistema de permisos y llaves granulares utilizado para restringir el envío de Amazon SES exclusivamente al dominio `fidesign.mx`. |
| **ISO 27001** | Norma internacional de Sistemas de Gestión de Seguridad de la Información (SGSI), tomada como referencia junto con SCF para controles de acceso y auditoría. |
| **ISO 27037 / 27041** | Normas internacionales de preservación, recolección y aseguramiento de evidencia digital forense para garantizar su admisibilidad en periciales. |
| **ISO32000** | Norma internacional que define el formato **PDF**, incluyendo la estructura interna de diccionarios `/Sig`, `/ByteRange` y actualizaciones incrementales para firmas digitales. |
| **JWT** | *JSON Web Token*. Estándar abierto (RFC 7519) para representar sesiones o identidad de forma compacta y firmada entre el frontend, Auth y el backend FastAPI. |
| **KYC** | *Know Your Customer*. Proceso de verificación de identidad de un cliente o representante legal (en FideSign, validado criptográficamente mediante su **e.firma** vigente ante el SAT). |
| **LFPDPPP** | *Ley Federal de Protección de Datos Personales en Posesión de los Particulares* (México). Marco que motiva la política configurable de retención/borrado de PDFs en GCS. |
| **LGTOC** | *Ley General de Títulos y Operaciones de Crédito* (México). Su Art. 170 exige fecha de suscripción como requisito formal en pagarés. |
| **L2 (Layer 2)** | Red blockchain de segunda capa sobre Ethereum (ej. Base o Arbitrum) con costos de transacción muy bajos, evaluada para anclaje opcional de `Merkle Root` en `fidesign-trust`. |
| **Land & Expand** | Estrategia *Product-Led Growth* (estilo Supabase): entrada sin fricción en capa gratuita/Sandbox y expansión orgánica por volumen, automatización y funciones Enterprise. |
| **LLM** | *Large Language Model*. Modelo de lenguaje utilizado en `fidesign-intake` para detectar y deduplicar campos variables en paquetes de documentos `.docx`. |
| **Magic Link** | Mecanismo de autenticación sin contraseña que envía al correo del usuario/firmante un enlace único, temporal y de un solo uso (respaldado por hash en BD). |
| **Mailpit** | Servidor SMTP ligero en Docker utilizado en desarrollo local (`DEV`) para capturar y visualizar correos de prueba sin realizar envíos reales. |
| **Neon** | Plataforma de **PostgreSQL serverless** en la nube (separación de cómputo y almacenamiento) con *scale-to-zero*, *branching* tipo Git (`dev`/`prd`), RLS nativo y capa gratuita. |
| **NOM-151 (NOM-151-SCFI-2016)** | Norma Oficial Mexicana emitida por la Secretaría de Economía que regula la conservación de mensajes de datos y la emisión de constancias digitales con sello de tiempo a través de un **PSC** acreditado, otorgando presunción legal de **fecha cierta** e integridad ante tribunales conforme al Código de Comercio (en FideSign se integra de forma opcional y desacoplada vía `TimestampProvider`). |
| **OCR** | *Optical Character Recognition*. Extracción de texto desde imágenes o documentos escaneados para precargar expedientes en `fidesign-intake`. |
| **OCSP** | *Online Certificate Status Protocol*. Protocolo en tiempo real para consultar al SAT si un certificado `.cer` sigue vigente (`GOOD`) o fue revocado (`REVOKED`). |
| **OIDC** | *OpenID Connect*. Capa de identidad sobre OAuth 2.0 utilizada por proveedores como Google o Microsoft Entra ID para autenticar usuarios de forma estandarizada. |
| **Okta** | Plataforma líder de gestión de identidad y SSO empresarial (SAML 2.0 / OIDC) usada comúnmente por clientes corporativos. |
| **PAdES** | *PDF Advanced Electronic Signatures*. Perfil europeo/internacional sobre ISO 32000 que garantiza firmas electrónicas avanzadas verificables nativamente en Adobe Acrobat Reader. |
| **PAdES-LTV** | *Long-Term Validation*. Extensión de PAdES que incrusta evidencias OCSP/CRL en el diccionario DSS del PDF para validar la firma incluso tras expirar el certificado. |
| **PAdES-LTA** | *Long-Term Validation with Archival*. Evolución de PAdES-LTV que además añade sellos de tiempo de archivo y refrendos periódicos antes del vencimiento de algoritmos/certificados. |
| **PDF/A** | Subconjunto estandarizado de PDF (ISO 19005) orientado a preservación a largo plazo, generado de forma determinística desde `.docx` en `fidesign-intake`. |
| **QUIC** | Protocolo de transporte moderno sobre UDP (base de HTTP/3) utilizado por `cloudflared` para mantener conexiones rápidas y cifradas entre el VPS y Cloudflare. |
| **Resend** | Plataforma de envío de correo transaccional evaluada inicialmente (descartada para FideSign por límite de 3 dominios gratuitos en favor de Amazon SES). |
| **RLS** | *Row Level Security*. Característica nativa de PostgreSQL que aísla filas por `tenant_id` a nivel de motor de base de datos para garantizar seguridad multi-tenant. |
| **SCF** | *Secure Controls Framework*. Marco unificado de controles de ciberseguridad y privacidad usado en FideSign para mapear cumplimiento (SOC 2, GDPR, LFPDPPP, ISO 27001). |
| **SOC 2** | Estándar de auditoría (AICPA) basado en *Trust Services Criteria* (seguridad, disponibilidad, confidencialidad y privacidad) para plataformas SaaS B2B. |
| **SPF** | *Sender Policy Framework*. Registro DNS (`TXT`) que lista los servidores autorizados para enviar correos en nombre de `fidesign.mx`. |
| **TOTP** | *Time-based One-Time Password*. Código temporal de 6 dígitos generado por apps autenticadoras (2FA) para reforzar el acceso de cuentas corporativas. |
| **Trust Store** | Almacén local de certificados raíz públicos oficiales (SAT, Secretaría de Economía, PSCs) usado para verificar criptográficamente que un certificado no sea apócrifo o autofirmado. |
| **UMA** | *Unidad de Medida y Actualización* (México). Referencia económica usada para calcular multas, derechos, fianzas y seguros regulatorios (como los requisitos de PSC). |
| **VLM** | *Vision-Language Model*. Modelo multimodal capaz de interpretar formularios escaneados o llenados a mano para poblar esquemas CSV en `fidesign-intake`. |
| **White-Label** | Modalidad de planes de pago donde el cliente personaliza o retira el logotipo y marca visible de FideSign en el sello del PDF y vistas de firma. |
| **WORM** | *Write Once, Read Many*. Almacenamiento inmutable que impide modificar o borrar registros una vez escritos, útil para bitácoras y evidencias periciales. |
| **ZDR** | *Zero Data Retention*. Política contractual/técnica con proveedores de IA/OCR para que no almacenen ni entrenen modelos con los documentos procesados. |

---

## 2. Conceptos Propios de FideSign

| Término | Definición Corta |
| :--- | :--- |
| **ByteRange** | Arreglo de desplazamientos de bytes dentro de un PDF que delimita exactamente qué porciones del archivo cubre el digest SHA-256 de una firma PAdES. |
| **e.firma (FIEL)** | Firma Electrónica Avanzada emitida por el SAT en México, compuesta por un certificado público (`.cer` X.509 DER) y una llave privada cifrada (`.key` PKCS#8 DER). |
| **fidesign-core** | Dominio núcleo criptográfico: firma Zero-Knowledge (`e.firma`), firma simple opcional, validación SAT OCSP/CRL, orquestación multi-firmante y ensamblaje PAdES (`pyHanko`). |
| **fidesign-iam** | Dominio de identidad y multi-tenancy: login sin contraseñas, aislamiento RLS (`tenant_id`), API Keys y cuotas/planes. |
| **fidesign-intake** | Dominio opcional Post-MVP de digitalización documental IA (`.docx`, deduplicación CSV, OCR/VLM, plantillas dinámicas) que entrega PDF/A a `fidesign-core`. |
| **fidesign-trust** | Dominio de verificación y custodia: portal `/verify/{uuid}`, webhooks (`notification_outbox`), adaptador NOM-151 y anclaje opcional en blockchain L2. |
| **Hash Chain** | Cadena de hashes en bitácora *append-only* (`EVIDENCE_EVENTS`), donde cada evento incluye el hash del evento anterior para detectar cualquier alteración histórica. |
| **Incremental Update** | Mecanismo de ISO 32000 que anexa una nueva firma al final del PDF sin modificar los bytes previos, preservando la validez de firmas anteriores en flujos multi-firmante. |
| **Merkle Tree / Merkle Root** | Estructura de árbol de hashes criptográficos que agrupa múltiples SHA-256 de PDFs en una sola raíz (`Merkle Root`) para notarización económica e inmutable en L2. |
| **Outbox Pattern** | Patrón de mensajería donde cada notificación (`EMAIL`, `WEBHOOK`) se registra en la misma transacción SQL que la firma y se despacha de forma asíncrona con reintentos. |
| **TimestampProvider** | Interfaz abstracta en `backend/app/services/timestamp.py` que desacopla el sellado de tiempo NOM-151 (PSC) del núcleo MVP. |
| **Zero-Knowledge Signing** | Principio inquebrantable de FideSign donde el `.key` y su contraseña se descifran exclusivamente en la RAM del navegador y jamás cruzan la red. |
| **CA Interna** | Autoridad Certificadora X.509 privada por organización ([internal_ca.py](file:///c:/Antigravity/Projects/FideSign/backend/app/services/internal_ca.py)) que emite credenciales digitales a cada colaborador para aprobar operaciones internas sin PDF. |
| **fidesign-approvals** | Módulo de aprobaciones internas sin PDF basado en JSON canónico, pasos `Y (ALL)` / `O (ANY_ONE)`, CA interna y widget embebible (`?embed=1`). |
| **fidesign-vault** | Módulo de gestión de expedientes digitales con estructura por niveles, custodia dual (GCS / Google Drive / OneDrive), RBAC/ACL auditables y borrado criptográfico. |
| **Saldo Prepago (Wallet)** | Balance en MXN (`tenants.credit_balance_mxn`) auditable vía `tenant_credit_ledger` que permite cubrir firmas o aprobaciones adicionales al agotar la cuota mensual del plan. |
