# ADR-006: Marco Procesal (CNPCF/CCom), PAdES-LTA, Modelo de 3 Fechas y Evidencia Pericial

- **Estado:** Aprobada (Estrategia v1 → Fase 2)
- **Fecha:** 2026-12-13
- **Componentes relacionados:** [01-arquitectura-y-flujos.md](file:///c:/Antigravity/Projects/FideSign/docs/01-arquitectura-y-flujos.md), [02-reglas-negocio-y-regulatorio.md](file:///c:/Antigravity/Projects/FideSign/docs/02-reglas-negocio-y-regulatorio.md), [03-modelo-datos-y-api.md](file:///c:/Antigravity/Projects/FideSign/docs/03-modelo-datos-y-api.md), [05-compliance-y-controles.md](file:///c:/Antigravity/Projects/FideSign/docs/05-compliance-y-controles.md)

## Contexto

La legislación mercantil y procesal mexicana distingue claramente entre:
1. **Validez de la firma electrónica (Art. 97 del Código de Comercio):** test funcional de fiabilidad y control exclusivo del firmante, que la `e.firma` del SAT satisface sin requerir un PSC.
2. **Presunción legal de integridad y fecha cierta (Arts. 89 y 93 del Código de Comercio):** requiere constancia NOM-151 emitida por un **PSC acreditado** ante la Secretaría de Economía.

Asimismo, en litigio bajo el **Código Nacional de Procedimientos Civiles y Familares (CNPCF)** (Arts. 308, 320, 328 y 331 fr. I), cuando no existe presunción NOM-151 de PSC, el documento se sostiene mediante una **prueba pericial informática favorable**.

Por otro lado, la `e.firma` del SAT caduca cada 4 años, tiene propósito fiscal (no acredita representación legal) y el SAT revoca certificados con frecuencia; además, los desfasamientos entre fecha del contrato y fecha de estampado son explotables en juicio (especialmente en pagarés bajo Art. 170 LGTOC).

## Decisión

1. **Separación de Niveles Comerciales y Etiquetado Explícito:**
   - **Nivel Operativo / Pericial Favorable (v1):** Cumple Art. 97 CCom + CNPCF con evidencia técnica completa y precios públicos transparentes. Se prohíbe prometer fecha cierta retroactiva o presunción del Art. 93 sin constancia de PSC.
   - **Nivel Probatorio Pleno (Fase 2):** Agrega constancia NOM-151 y TSA de PSC mayorista vía `TimestampProvider`.
   - **No acreditación propia como PSC:** Se descarta acreditarse directamente como PSC (Modalidades B/C: ~$269k MXN derechos, fianza y seguro de 11,600 UMA anuales c/u, HSM FIPS-140-3 redundante, 7 personas y refrendo a 10 años); se consumirá PSC mayorista por API.

2. **Evolución a PAdES-LTA + Expediente Pericial Autosuficiente:**
   - Evolucionar el ensamblador PAdES hacia **PAdES-LTA** (archivado de certificado, cadena intermedia/raíz, OCSP/CRL, sello RFC 3161 conmutable y refrendo periódico antes del vencimiento del algoritmo/sello).
   - En v1 se permite un TSA RFC 3161 técnico/público detrás de `TimestampProvider` (etiquetado explícitamente como *sello técnico sin presunción NOM-151*), conmutable por configuración a un PSC acreditado en Fase 2.
   - Generar una **Página / Expediente de Evidencias** verificable por un perito externo sin depender de que FideSign siga operando, respaldada por una bitácora *append-only* con **hashes encadenados** (`EVIDENCE_EVENTS`, ISO 27037/27041).

3. **Modelo Obligatorio de 3 Fechas Separadas:**
   - **Fecha de celebración** (declarada, congelada dentro del hash antes de la primera firma).
   - **Fecha técnica de estampado** (inmutable, del TSA/sistema, mostrada en la Página de Evidencias).
   - **Fecha de entrada en vigor** (opcional, explícita).
   - Validaciones automáticas (advertencia o bloqueo duro en pagarés/actas) cuando haya desfase con la vigencia del `.cer` o fechas futuras, incluyendo cláusula obligatoria de consentimiento en plantillas.

4. **Vínculo Firmante ↔ Poder ↔ Expediente:**
   - El `.cer` del SAT no acredita facultades de representación; dicho vínculo se registra explícitamente en los metadatos del expediente/contrato.

## Alternativas Descartadas

- **Vender v1 como equivalente legal a NOM-151:** Descartada por riesgo regulatorio y comercial frente a impugnación en juicio.
- **Usar un único campo de fecha para firma y celebración:** Descartada porque el reloj del TSA es inamovible y los desfases destruyen la credibilidad probatoria en pagarés y actas.

## Consecuencias Técnicas

- **Positivas:** Un perito informático externo puede validar integridad, autoría y cronología a 4–10+ años con el solo expediente de evidencias; la arquitectura queda lista para enchufar un PSC mayorista sin reescribir firmas.
- **Negativas / Trade-offs:** Requiere implementar el archivado DSS/LTA, el job de refrendo periódico de sellos y la tabla `EVIDENCE_EVENTS` con cadena de hashes al conectar Neon.
