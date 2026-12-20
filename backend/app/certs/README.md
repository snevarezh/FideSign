# Trust Store Oficial de México (SAT / Secretaría de Economía / PSCs)

Coloca aquí los certificados raíz públicos oficiales (`.cer` DER o `.pem`) de:
- Autoridad Certificadora Raíz del **SAT**
- Autoridad Certificadora Raíz de la **Secretaría de Economía**
- PSCs acreditados por la Secretaría de Economía

El inspector (`backend/app/services/pdf_inspector.py`) los carga automáticamente al validar la cadena de confianza (`TRUSTED_OFFICIAL_MX`).
