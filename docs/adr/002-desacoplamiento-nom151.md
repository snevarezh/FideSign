# ADR-002: Desacoplamiento de NOM-151 (TSA) vía TimestampProvider

- **Estado:** Aceptada
- **Fecha:** 2026-12-09
- **Componentes relacionados:** [timestamp.py](file:///c:/Antigravity/Projects/FideSign/backend/app/services/timestamp.py), [config.py](file:///c:/Antigravity/Projects/FideSign/backend/app/core/config.py)

## Contexto

En México, las constancias de conservación de mensajes de datos conforme a la **NOM-151-SCFI-2016** y los sellos de tiempo (TSA) acreditados deben ser emitidos por un **Prestador de Servicios de Certificación (PSC)** autorizado por la Secretaría de Economía. FideSign no es un PSC acreditado y su objetivo en Fase 1 (MVP) es operar de forma autónoma con la e.firma del SAT sin depender de contratos mayoristas ni costos por transacción de terceros.

## Decisión

Desacoplar completamente el sellado de tiempo TSA / NOM-151 del núcleo MVP mediante el patrón *Strategy / Adapter*:
1. Definir la interfaz abstracta `TimestampProvider` en `backend/app/services/timestamp.py`.
2. Proveer `DisabledTimestampProvider` como implementación por defecto cuando `TSA_ENABLED=false`.
3. Reservar la inyección de un proveedor concreto (ej. cliente RFC 3161 de un PSC mayorista) para Fase 2/3, activado únicamente por configuración (`TSA_ENABLED=true`, `TSA_URL`).

## Alternativas Descartadas

1. **Integrar un PSC desde el día 1 como requisito obligatorio:** Descartada porque bloquea el MVP con dependencias comerciales/contractuales externas y encarece cada firma de prueba o plan básico.
2. **Omitir cualquier abstracción de TSA en el código:** Descartada porque obligaría a refactorizar el ensamblador PAdES (`pyHanko`) cuando se incorpore la NOM-151 en clientes Enterprise.

## Consecuencias Técnicas

- **Positivas:** El MVP opera de manera 100% autónoma y gratuita en validación criptográfica; la transición a Fase 2/3 requiere únicamente implementar una subclase de `TimestampProvider` y habilitar la bandera en entorno.
- **Negativas / Trade-offs:** Las firmas de Fase 1 no incluyen constancia NOM-151 de PSC; esto debe comunicarse con claridad en la matriz regulatoria (`docs/02-reglas-negocio-y-regulatorio.md`).
