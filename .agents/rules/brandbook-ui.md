---
trigger: glob
globs: "frontend/src/**/*.tsx, frontend/src/**/*.css"
description: "Reglas obligatorias del Brandbook v2.0 y UX/UI para el frontend Next.js + Tailwind v4."
---

# Reglas de Brandbook v2.0 y UX/UI — FideSign

Al crear o editar pantallas y componentes en `frontend/src/`:

1. **Paleta y Tokens:** Usa exclusivamente los tokens de `frontend/src/app/globals.css` (`#0F172A` Obsidiana, `#0284C7` Cian FideSign, `#38BDF8` Trazo Celeste, `#1E3A8A` Azul Cobalto, `#334155` Pizarra, `#F8FAFC` Niebla Digital, `#E0F2FE` Hielo Criptográfico, `#CBD5E1` Borde Neutro, `#059669` Esmeralda Validado, `#D97706` Ámbar Preventivo, `#DC2626` Carmesí Revocado) respetando la proporción 60-30-10.
2. **Tipografías:** Usa `font-display` (`Plus Jakarta Sans`) en `h1`–`h3` y títulos de sección, `font-sans` (`Inter`) en UI/cuerpo, y `font-mono` (`JetBrains Mono`) en hashes SHA-256, UUIDs, RFC, números de serie SAT y snippets API.
3. **Geometría y Navegación:** Usa `rounded-[12px]` en tarjetas, `rounded-[10px]` en botones e inputs, bordes `border-[#CBD5E1]`, e incluye `SiteHeader` (`frontend/src/components/SiteHeader.tsx`) en toda nueva página pública o de panel.
4. **Logotipo:** Usa `/logo-fidesign.png` (o `/icon-fidesign.png` si ancho `< 110px`). No deformar, no invertir colores entre `Fide` y `Sign`, y no usar plumilla oscura sobre fondos oscuros.
5. **Formato Local y Zero-Knowledge:**
   - Toda fecha ingresada o mostrada al usuario final en México debe respetar **`dd/mm/aaaa`** (no `<input type="date">` sin máscara cuando el navegador pueda mostrar `mm/dd/yyyy`).
   - El panel de firma debe mostrar siempre el aviso visible Zero-Knowledge en Esmeralda (`#ECFDF5` / `#059669`).
6. **Referencia completa:** [docs/06-branding-y-ux-ui.md](file:///c:/Antigravity/Projects/FideSign/docs/06-branding-y-ux-ui.md).
