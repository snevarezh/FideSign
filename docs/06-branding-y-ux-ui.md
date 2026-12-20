# 06. Branding, Identidad Visual y Sistema de Diseño UX/UI (Brandbook v2.0)

Este documento constituye la fuente de verdad en el repositorio para garantizar que toda nueva pantalla, componente web, documento PDF, correo transaccional o presentación mantenga la identidad oficial de **FideSign** a lo largo del ciclo de vida del producto.

---

## 1. Esencia de Marca y Tono de Voz
- **Posicionamiento:** *"Certeza Jurídica y Precisión Criptográfica"*.
- **Pilares visuales:**
  1. **Rigor Jurídico:** Obsidiana Jurídica (`#0F172A`) y plumilla fuente clásica de trazos definidos.
  2. **Agilidad Criptográfica:** Rúbrica continua en Trazo Celeste (`#38BDF8`) y Cian FideSign (`#0284C7`).
  3. **Transparencia Total:** Fondos limpios (`#FFFFFF` / `#F8FAFC`) y tipografía geométrica clara.
- **Tono de voz:** Directo, técnico-ejecutivo y confiable. Sin tecnicismos innecesarios frente a usuarios finales, pero con precisión criptográfica y normativa completa frente a desarrolladores, áreas legales y auditores TI.

---

## 2. Sistema Cromático y Regla 60-30-10

### Paleta Principal, Extendida y Semántica (Tokens en `frontend/src/app/globals.css`)

| Token CSS (`@theme`) | Nombre Oficial | HEX | Rol y Uso Obligatorio |
|---|---|---|---|
| `--color-brand-obsidian` | Obsidiana Jurídica | `#0F172A` | Texto principal, plumilla, encabezados Dark Mode, tarjeta API |
| `--color-brand-cyan` | Cian FideSign | `#0284C7` | Marca `Sign`, botones primarios (CTA), enlaces y acentos activos |
| `--color-brand-sky` | Trazo Celeste | `#38BDF8` | Rúbrica del logotipo, resaltados en modo oscuro e indicadores |
| `--color-brand-cobalt` | Azul Cobalto | `#1E3A8A` | Encabezados institucionales, badges normativos y sellos |
| `--color-brand-slate` | Pizarra Corporativa | `#334155` | Párrafos de lectura larga, subtítulos e iconografía neutra |
| `--color-surface-canvas` | Niebla Digital | `#F8FAFC` | Fondo general de aplicación (`body`), tablas y tarjetas claras |
| `--color-surface-ice` | Hielo Criptográfico | `#E0F2FE` | Tint de badges, avisos informativos y campos prellenados (`intake`) |
| `--color-border-neutral` | Borde Neutro | `#CBD5E1` | Divisores, bordes de tarjetas, tablas e inputs |
| `--color-status-valid` | Esmeralda Validado | `#059669` | Firma válida, OCSP vigente, banner Zero-Knowledge (`#ECFDF5`) |
| `--color-status-pending` | Ámbar Preventivo | `#D97706` | Pendiente de firma, alertas de vigencia próxima |
| `--color-status-revoked` | Carmesí Revocado | `#DC2626` | Certificado revocado/caducado, errores críticos |
| `--color-trust-indigo` | Índigo Blockchain | `#4F46E5` | Distintivo Módulo Trust: NOM-151 y anclaje Merkle L2 |

### Regla de Proporción 60-30-10
- **60% Superficies neutras:** `#FFFFFF` / `#F8FAFC` en modo claro (`#0F172A` en bloques oscuros).
- **30% Estructura y tipografía:** `#0F172A` / `#334155` y bordes `#CBD5E1`.
- **10% Acentos de acción y marca:** `#0284C7` / `#38BDF8`.

---

## 3. Sistema Tipográfico por Contexto

Configurado en [frontend/src/app/globals.css](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/globals.css) y [frontend/src/app/layout.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/layout.tsx):

| Contexto | Familia Web | Equivalente Office / PDF | Uso |
|---|---|---|---|
| **Titulares y Display** | `Plus Jakarta Sans` (`font-display`, 600–800, tracking `-0.02em`) | `Aptos Display` / `Segoe UI Bold` | H1–H3, portadas y títulos de sección |
| **UI y Cuerpo de Texto** | `Inter` (`font-sans`, 400–700) | `Aptos` / `Calibri` / `Arial` | Formularios, botones (`14px` SemiBold), contratos |
| **Datos Criptográficos** | `JetBrains Mono` (`font-mono`, 400–500) | `Consolas` / `Courier New` | Hashes SHA-256, UUIDs, RFC, números de serie SAT y snippets JSON/REST |
| **Correos (Amazon SES)** | `Arial` / `Helvetica` | `Arial` / `Segoe UI` | Fuentes web-safe para Gmail, Outlook y Apple Mail |

---

## 4. Logotipo y Reglas de Uso

- **Zona de protección:** Margen libre mínimo de `1X` alrededor de todo el perímetro, donde `X` es la altura de la letra mayúscula `'F'`.
- **Tamaño mínimo digital:** `120 px` de ancho para el logotipo horizontal; `32 px` para el isotipo solo.
- **Usos obligatorios (DO):**
  - Usar versión invertida (`_Dark`) cuando el fondo tenga luminosidad menor al 40% (`#0F172A`, `#1E293B` o negro).
  - Mantener bloqueada la relación de aspecto original.
  - Usar isotipo solo (`icon-fidesign.png`) cuando el ancho disponible sea menor a `110 px` (favicons, íconos móviles).
- **Usos prohibidos (DON'T):**
  - No cambiar el ángulo de la plumilla ni invertir los colores entre `Fide` (`#0F172A`) y `Sign` (`#0284C7`).
  - No separar la plumilla del trazo celeste; conforman una sola unidad gráfica.
  - No aplicar sombras paralelas, brillos 3D, contornos exteriores ni deformar horizontalmente.
  - No colocar el logotipo de plumilla negra sobre fotografías oscuras o fondos azul marino.

### Inventario de Activos en el Repositorio
- `frontend/public/logo-fidesign.png`: Logotipo oficial recortado sin margen sobrante.
- `frontend/public/icon-fidesign.png`: Isotipo solo (`120x120`) para favicon y app icon.
- `frontend/public/brand/` *(reservado para archivos maestros SVG cuando se exporten)*.
- `backend/app/assets/` *(reservado para PNGs transparentes usados en sellos visuales PAdES `pyHanko` y correos SES)*.

---

## 5. Patrones UX/UI Obligatorios

- **Geometría:** Radio de `12px` (`rounded-[12px]`) en tarjetas, `10px` (`rounded-[10px]`) en botones e inputs, borde sutil `1px` en `#CBD5E1`.
- **Navegación compartida:** Todas las páginas del sitio web deben usar [SiteHeader.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/components/SiteHeader.tsx) para preservar consistencia de marca. `SiteHeader` opera en **Modo Visitante** (sin sesión: *Soluciones*, *Seguridad Legal*, *Desarrolladores*, *Precios*) y en **Modo App** (con sesión: *Firmar Documentos*, *Verificar PDF*, *Aprobaciones*, *Expedientes*, *Mi Panel* y menú de usuario/saldo). La raíz `/` ([page.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/page.tsx)) aloja el Landing Page comercial con fondo interactivo *Scrollytelling* en HTML5 Canvas ([CinematicBackground.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/components/CinematicBackground.tsx), respetando `prefers-reduced-motion: reduce`), mientras que el flujo unificado guiado de firma individual y multi-firmante vive en `/sign` ([sign/page.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/sign/page.tsx), con pestañas *+ Nuevo documento* y *En curso y enviados* y asistente de *Nivel de respaldo del documento* en [riskMatrix.ts](file:///c:/Antigravity/Projects/FideSign/frontend/src/lib/riskMatrix.ts)) y la herramienta de validación en `/verify` ([verify/page.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/verify/page.tsx)), ambas protegidas por sesión de usuario registrado.
- **Panel de Firma Zero-Knowledge ([EfirmaSignPanel.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/components/EfirmaSignPanel.tsx)):**
  - Debe incluir el banner fijo en Esmeralda (`#ECFDF5` / borde `#059669`) declarando que `.key` y contraseña nunca salen de la RAM del navegador.
  - Fechas capturadas por usuarios en México deben mostrarse y validarse en formato **`dd/mm/aaaa`**.
- **Portal Público `/verify/{uuid}` ([verify/[uuid]/page.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/app/verify/%5Buuid%5D/page.tsx)):**
  - Diseño centrado *mobile-first* con banner superior en Esmeralda Validado (`#059669`), hashes SHA-256 en `font-mono` y botón de descarga en Cian FideSign (`#0284C7`).

---

## 6. Checklist para Nuevas Pantallas y Releases
Antes de dar por terminada cualquier nueva vista o funcionalidad UI, verificar:
1. ¿Usa exclusivamente los tokens de color de `globals.css` (sin colores arbitrarios fuera de la paleta)?
2. ¿Respeta `font-display` en titulares, `font-sans` en cuerpo y `font-mono` en datos criptográficos/UUIDs?
3. ¿Reutiliza `SiteHeader` y los radios `12px` (tarjetas) / `10px` (botones)?
4. ¿Incluye el logotipo con su zona de protección y variante clara/oscura correcta según el fondo?
