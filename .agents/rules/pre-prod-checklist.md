---
trigger: manual
description: "Checklist de verificación previa antes de desplegar cambios de FideSign al VPS de producción."
---

# Checklist Pre-Producción (`@pre-prod-checklist`)

Ejecutar antes de construir o reiniciar contenedores en el VPS (`5.222.83.215`):

1. **Frontend:** Ejecutar `cd frontend; cmd /c "npx tsc --noEmit"` sin errores.
2. **Backend:** Verificar sintaxis/tests en `backend/` y comprobar que `backend/.env.prod` en el VPS no se sobrescriba ni exponga credenciales.
3. **Documentación (DoD):** Confirmar que `/docs/*` y `GEMINI.md` reflejan cualquier cambio en rutas, esquemas o UI.
4. **Post-Deploy:** Verificar `HTTP 200` en `https://fidesign.mx/`, `https://fidesign.mx/verify`, `https://fidesign.mx/login` y `https://api.fidesign.mx/health`.
