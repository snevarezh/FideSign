---
trigger: model_decision
description: "Reglas legales mexicanas sobre Modelo de 3 Fechas, pagarés (Art. 170 LGTOC), actas corporativas y niveles probatorios (Art. 97 vs Arts. 89/93 CCom)."
---

# Reglas Legales: Modelo de 3 Fechas y Niveles Probatorios

1. **Separación de Niveles Probatorios (ADR-006):**
   - Nunca etiquetar una firma `e.firma` sin constancia NOM-151 de PSC como "fecha cierta" ni prometer presunción del Art. 93 del Código de Comercio. Etiquetarla como **Nivel Operativo / Pericial Favorable (Art. 97 CCom + CNPCF Arts. 308, 320, 328, 331 fr. I)**.
2. **Modelo de 3 Fechas:**
   - Mantener siempre separados: `declared_celebration_at` (declarada por el usuario, congelada en el hash antes de firmar), `signed_at` (fecha técnica inmutable de estampado) y `effective_at` (entrada en vigor opcional).
3. **Validaciones Duras:**
   - Para **pagarés** (`PAGARE`, Art. 170 LGTOC) y **actas corporativas** (`ACTA`), exigir fecha de celebración y validar coherencia temporal (no anterior a emisión del `.cer` ni futura cuando aplique).
4. **Referencia:** [docs/02-reglas-negocio-y-regulatorio.md](file:///c:/Antigravity/Projects/FideSign/docs/02-reglas-negocio-y-regulatorio.md) y [ADR-006](file:///c:/Antigravity/Projects/FideSign/docs/adr/006-marco-procesal-pades-lta-y-tres-fechas.md).
