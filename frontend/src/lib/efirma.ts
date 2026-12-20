import forge from "node-forge";
import { PDFDocument } from "pdf-lib";

export interface EfirmaCertificateInfo {
  rfc: string;
  nombreTitular: string;
  serialNumberHex: string;
  validFrom: Date;
  validTo: Date;
  isCurrentlyValid: boolean;
  certificateDerBase64: string;
}

export interface EfirmaSignatureResult {
  certificate: EfirmaCertificateInfo;
  pdfPageCount: number;
  pdfSha256Hex: string;
  signatureBase64: string;
  algorithm: "RSASSA-PKCS1-v1_5-SHA256";
  signedAtIso: string;
  locallyVerified: boolean;
}

export interface EfirmaPayloadSignatureResult {
  certificate: EfirmaCertificateInfo;
  signatureBase64: string;
  locallyVerified: boolean;
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const RFC_REGEX = /[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}/i;

function arrayBufferToBinaryString(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return chunks.join("");
}

function binaryStringToUint8Array(binary: string): Uint8Array {
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bufferToHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function getWebCrypto(): SubtleCrypto {
  if (typeof globalThis === "undefined" || !globalThis.crypto?.subtle) {
    throw new Error(
      "WebCrypto API (crypto.subtle) no está disponible en este entorno. Usa HTTPS o localhost."
    );
  }
  return globalThis.crypto.subtle;
}

function extractSubjectAttribute(
  cert: forge.pki.Certificate,
  oidOrShortName: string
): string | null {
  const attr = cert.subject.attributes.find(
    (a) => a.type === oidOrShortName || a.shortName === oidOrShortName
  );
  if (!attr || typeof attr.value !== "string") {
    return null;
  }
  return attr.value.trim();
}

function extractRfcFromCertificate(cert: forge.pki.Certificate): string {
  // En certificados e.firma del SAT, el RFC suele estar en OID 2.5.4.45 (x500UniqueIdentifier)
  // o en OID 2.5.4.5 (serialNumber) para personas morales.
  const candidateOids = ["2.5.4.45", "2.5.4.5"];
  for (const oid of candidateOids) {
    const raw = extractSubjectAttribute(cert, oid);
    if (raw) {
      const match = raw.toUpperCase().match(RFC_REGEX);
      if (match) {
        return match[0];
      }
    }
  }

  for (const attr of cert.subject.attributes) {
    if (typeof attr.value === "string") {
      const match = attr.value.toUpperCase().match(RFC_REGEX);
      if (match) {
        return match[0];
      }
    }
  }

  return "NO_ENCONTRADO";
}

/**
 * Lee y decodifica un certificado X.509 (.cer en formato DER) en memoria.
 */
export function parseCerCertificate(cerBuffer: ArrayBuffer): {
  info: EfirmaCertificateInfo;
  certificate: forge.pki.Certificate;
} {
  try {
    const derBinary = arrayBufferToBinaryString(cerBuffer);
    const asn1 = forge.asn1.fromDer(forge.util.createBuffer(derBinary));
    const certificate = forge.pki.certificateFromAsn1(asn1);

    const nombreTitular =
      extractSubjectAttribute(certificate, "2.5.4.3") ||
      extractSubjectAttribute(certificate, "CN") ||
      extractSubjectAttribute(certificate, "2.5.4.10") ||
      "Titular desconocido";

    const rfc = extractRfcFromCertificate(certificate);
    const now = new Date();
    const validFrom = certificate.validity.notBefore;
    const validTo = certificate.validity.notAfter;

    return {
      certificate,
      info: {
        rfc,
        nombreTitular,
        serialNumberHex: certificate.serialNumber,
        validFrom,
        validTo,
        isCurrentlyValid: now >= validFrom && now <= validTo,
        certificateDerBase64: uint8ArrayToBase64(new Uint8Array(cerBuffer)),
      },
    };
  } catch {
    throw new Error(
      "No se pudo leer el archivo .cer. Verifica que sea un certificado X.509 DER válido del SAT."
    );
  }
}

/**
 * Descifra en RAM un archivo .key (PKCS#8 DER cifrado) usando node-forge y lo importa
 * como CryptoKey no exportable en WebCrypto.
 * Jamás envía la llave privada ni la contraseña fuera del navegador.
 */
export async function decryptKeyToWebCrypto(
  keyBuffer: ArrayBuffer,
  password: string,
  expectedCertificate?: forge.pki.Certificate
): Promise<CryptoKey> {
  if (!password) {
    throw new Error("Debes ingresar la contraseña de la llave privada (.key).");
  }

  const subtle = getWebCrypto();
  let pkcs8Bytes: Uint8Array | null = null;

  try {
    const keyBinary = arrayBufferToBinaryString(keyBuffer);
    const encryptedAsn1 = forge.asn1.fromDer(forge.util.createBuffer(keyBinary));
    const decryptedAsn1 = forge.pki.decryptPrivateKeyInfo(
      encryptedAsn1,
      password
    );

    if (!decryptedAsn1) {
      throw new Error(
        "Contraseña incorrecta o archivo .key PKCS#8 inválido."
      );
    }

    if (expectedCertificate) {
      const rsaPrivate = forge.pki.privateKeyFromAsn1(
        decryptedAsn1
      ) as forge.pki.rsa.PrivateKey;
      const rsaPublic =
        expectedCertificate.publicKey as forge.pki.rsa.PublicKey;

      if (
        rsaPrivate.n &&
        rsaPublic.n &&
        rsaPrivate.n.compareTo(rsaPublic.n) !== 0
      ) {
        throw new Error(
          "La llave privada (.key) no corresponde al certificado (.cer) seleccionado."
        );
      }
    }

    const decryptedDerBinary = forge.asn1.toDer(decryptedAsn1).getBytes();
    pkcs8Bytes = binaryStringToUint8Array(decryptedDerBinary);

    // Importar en WebCrypto como llave no exportable (extractable = false)
    const pkcs8Copy = pkcs8Bytes.buffer.slice(
      pkcs8Bytes.byteOffset,
      pkcs8Bytes.byteOffset + pkcs8Bytes.byteLength
    ) as ArrayBuffer;

    return await subtle.importKey(
      "pkcs8",
      pkcs8Copy,
      {
        name: "RSASSA-PKCS1-v1_5",
        hash: "SHA-256",
      },
      false,
      ["sign"]
    );
  } catch (error) {
    if (error instanceof Error) {
      throw error;
    }
    throw new Error("Error inesperado al descifrar la llave privada (.key).");
  } finally {
    // Limpiar bytes sensibles de la llave descifrada en RAM
    if (pkcs8Bytes) {
      pkcs8Bytes.fill(0);
    }
  }
}

async function verifySignatureLocally(
  certificate: forge.pki.Certificate,
  dataBuffer: ArrayBuffer,
  signatureBuffer: ArrayBuffer
): Promise<boolean> {
  const subtle = getWebCrypto();
  const spkiAsn1 = forge.pki.publicKeyToAsn1(certificate.publicKey);
  const spkiDerBinary = forge.asn1.toDer(spkiAsn1).getBytes();
  const spkiBytes = binaryStringToUint8Array(spkiDerBinary);
  const spkiBuffer = spkiBytes.buffer.slice(
    spkiBytes.byteOffset,
    spkiBytes.byteOffset + spkiBytes.byteLength
  ) as ArrayBuffer;

  const publicKey = await subtle.importKey(
    "spki",
    spkiBuffer,
    {
      name: "RSASSA-PKCS1-v1_5",
      hash: "SHA-256",
    },
    false,
    ["verify"]
  );

  return subtle.verify(
    { name: "RSASSA-PKCS1-v1_5" },
    publicKey,
    signatureBuffer,
    dataBuffer
  );
}

/**
 * Firma en RAM un payload binario (ej. CMS SignedAttributes DER de PAdES)
 * usando el .cer y .key del usuario sin enviar llaves ni contraseña por red.
 */
export async function signPayloadWithEfirma(params: {
  payloadBytes: Uint8Array;
  cerFile: File;
  keyFile: File;
  password: string;
}): Promise<EfirmaPayloadSignatureResult> {
  const { payloadBytes, cerFile, keyFile, password } = params;
  const subtle = getWebCrypto();

  const [cerBuffer, keyBuffer] = await Promise.all([
    cerFile.arrayBuffer(),
    keyFile.arrayBuffer(),
  ]);

  const { certificate, info } = parseCerCertificate(cerBuffer);
  const privateCryptoKey = await decryptKeyToWebCrypto(
    keyBuffer,
    password,
    certificate
  );

  const payloadCopy = payloadBytes.buffer.slice(
    payloadBytes.byteOffset,
    payloadBytes.byteOffset + payloadBytes.byteLength
  ) as ArrayBuffer;

  const signatureBuffer = await subtle.sign(
    { name: "RSASSA-PKCS1-v1_5" },
    privateCryptoKey,
    payloadCopy
  );

  const locallyVerified = await verifySignatureLocally(
    certificate,
    payloadCopy,
    signatureBuffer
  );

  return {
    certificate: info,
    signatureBase64: uint8ArrayToBase64(new Uint8Array(signatureBuffer)),
    locallyVerified,
  };
}

/**
 * Ejecuta el flujo completo Zero-Knowledge en el navegador:
 * 1. Valida el PDF con pdf-lib y calcula su hash SHA-256 con WebCrypto.
 * 2. Lee el certificado .cer (X.509 DER) y extrae RFC y nombre del titular.
 * 3. Descifra el .key (PKCS#8) en RAM con la contraseña.
 * 4. Firma el hash SHA-256 del PDF usando WebCrypto (RSASSA-PKCS1-v1_5).
 */
export async function signPdfHashWithEfirma(params: {
  pdfFile: File;
  cerFile: File;
  keyFile: File;
  password: string;
}): Promise<EfirmaSignatureResult> {
  const { pdfFile, cerFile, keyFile, password } = params;
  const subtle = getWebCrypto();

  const [pdfBuffer, cerBuffer, keyBuffer] = await Promise.all([
    pdfFile.arrayBuffer(),
    cerFile.arrayBuffer(),
    keyFile.arrayBuffer(),
  ]);

  // 1. Validar estructura PDF con pdf-lib
  let pdfPageCount = 0;
  try {
    const pdfDoc = await PDFDocument.load(pdfBuffer, {
      ignoreEncryption: true,
    });
    pdfPageCount = pdfDoc.getPageCount();
  } catch {
    throw new Error(
      "El archivo seleccionado no es un documento PDF válido o está dañado."
    );
  }

  // 2. Calcular digest SHA-256 del PDF
  const digestBuffer = await subtle.digest("SHA-256", pdfBuffer);
  const pdfSha256Hex = bufferToHex(digestBuffer);

  // 3. Parsear .cer y extraer RFC + nombre del titular
  const { certificate, info } = parseCerCertificate(cerBuffer);

  // 4. Descifrar .key en RAM e importar en WebCrypto
  const privateCryptoKey = await decryptKeyToWebCrypto(
    keyBuffer,
    password,
    certificate
  );

  // 5. Firmar el hash SHA-256 del PDF con RSASSA-PKCS1-v1_5
  const signatureBuffer = await subtle.sign(
    { name: "RSASSA-PKCS1-v1_5" },
    privateCryptoKey,
    pdfBuffer
  );

  // 6. Verificar localmente la firma contra la llave pública del .cer
  const locallyVerified = await verifySignatureLocally(
    certificate,
    pdfBuffer,
    signatureBuffer
  );

  return {
    certificate: info,
    pdfPageCount,
    pdfSha256Hex,
    signatureBase64: uint8ArrayToBase64(new Uint8Array(signatureBuffer)),
    algorithm: "RSASSA-PKCS1-v1_5-SHA256",
    signedAtIso: new Date().toISOString(),
    locallyVerified,
  };
}
