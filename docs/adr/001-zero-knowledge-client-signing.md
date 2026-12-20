# ADR-001: Arquitectura Zero-Knowledge (Client-Side Signing)

- **Estado:** Aceptada
- **Fecha:** 2026-12-09
- **Componentes relacionados:** [efirma.ts](file:///c:/Antigravity/Projects/FideSign/frontend/src/lib/efirma.ts), [EfirmaSignPanel.tsx](file:///c:/Antigravity/Projects/FideSign/frontend/src/components/EfirmaSignPanel.tsx)

## Contexto

La **e.firma (FIEL)** del SAT otorga plena validez jurídica y fiscal a su titular en México (trámites ante el SAT, contratos mercantiles, actos jurídicos). Si una plataforma SaaS recibe el archivo `.key` (llave privada PKCS#8) y la contraseña del usuario en sus servidores, asume un riesgo crítico de custodia, fuga de credenciales y potencial responsabilidad legal por suplantación.

## Decisión

Implementar una arquitectura **Zero-Knowledge (Client-Side Signing)** donde:
1. El archivo `.key` y la contraseña del usuario **nunca se envían por red ni se almacenan** en el backend.
2. El navegador lee el `.cer` (X.509 DER), descifra el `.key` en RAM mediante `node-forge` (`decryptPrivateKeyInfo`), lo importa como `CryptoKey` no exportable (`extractable: false`) en **WebCrypto**, y firma el digest SHA-256 del PDF (`RSASSA-PKCS1-v1_5`).
3. Los buffers temporales con bytes de la llave descifrada se sobrescriben con ceros en un bloque `finally`.
4. Al backend (`FastAPI + pyHanko`) únicamente se envían el PDF, el `.cer` público y la firma resultante para validación OCSP/CRL y ensamblaje PAdES.

## Alternativas Descartadas

1. **Firma Server-Side (subir `.key` + contraseña al API):** Descartada por exponer la llave privada del usuario en tránsito y en memoria del servidor, violando el principio de control exclusivo del firmante (LFEA).
2. **Instalación de agente de escritorio nativo:** Descartada para el MVP por fricción de adopción en usuarios B2B y soporte multiplataforma; WebCrypto + `node-forge` operan directamente en cualquier navegador moderno.

## Consecuencias Técnicas

- **Positivas:** Eliminación total de custodia de llaves privadas en el servidor; cumplimiento directo con el control exclusivo del firmante; menor superficie de ataque.
- **Negativas / Trade-offs:** El ensamblaje PAdES en `pyHanko` requiere recibir la firma externa calculada en el cliente (flujo de firma diferida / *external signing* en `pyHanko`) en lugar de firmar directamente con `SimpleSigner` en Python.
