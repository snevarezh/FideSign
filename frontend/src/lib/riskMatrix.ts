export type DocRiskCategory = "ACUSE" | "CONTRATO" | "LABORAL" | "PAGARE" | "ACTA";
export type RiskLevel = "BAJO" | "MEDIO" | "ALTO";

export interface RiskRecommendation {
  recommendedMethod: "SIMPLE_SIGNATURE" | "EFIRMA_SAT";
  recommendNom151: boolean;
  suggestedWitnesses: number;
  witnessLabel: string;
  suggestMultiSigner: boolean;
  warnGenericEmail: boolean;
  headline: string;
  legalNote: string;
  downgradeWarning?: string;
}

export const DOC_RISK_CATEGORIES: { value: DocRiskCategory; label: string; workflowType: string }[] = [
  { value: "ACUSE", label: "Acuse / Carta / NDA", workflowType: "GENERAL" },
  { value: "CONTRATO", label: "Contrato Comercial / Proveedor / Arrendamiento", workflowType: "CONTRATO" },
  { value: "LABORAL", label: "Contrato Laboral / Finiquito / RH", workflowType: "LABORAL" },
  { value: "PAGARE", label: "Pagaré / Título de Crédito", workflowType: "PAGARE" },
  { value: "ACTA", label: "Acta Corporativa / Asamblea / Poder", workflowType: "ACTA" },
];

export const RISK_LEVELS: { value: RiskLevel; label: string; desc: string }[] = [
  { value: "BAJO", label: "Estándar", desc: "Trámite cotidiano o uso interno" },
  { value: "MEDIO", label: "Reforzado", desc: "Contratos comerciales, clientes o proveedores" },
  { value: "ALTO", label: "Máximo respaldo", desc: "Montos altos, pagarés o actas formales" },
];

const GENERIC_LOCAL_PARTS = new Set([
  "info",
  "ventas",
  "admin",
  "administracion",
  "contacto",
  "facturacion",
  "soporte",
  "hola",
  "gerencia",
  "rh",
  "compras",
  "atencion",
  "office",
  "noreply",
]);

export function isGenericEmail(email: string): boolean {
  const clean = email.trim().toLowerCase();
  const atIdx = clean.indexOf("@");
  if (atIdx <= 0) return false;
  const local = clean.slice(0, atIdx);
  return GENERIC_LOCAL_PARTS.has(local);
}

export function getRiskRecommendation(
  category: DocRiskCategory,
  risk: RiskLevel
): RiskRecommendation {
  if (category === "PAGARE") {
    return {
      recommendedMethod: "EFIRMA_SAT",
      recommendNom151: risk === "ALTO",
      suggestedWitnesses: risk === "BAJO" ? 0 : 1,
      witnessLabel: "Aval",
      suggestMultiSigner: risk !== "BAJO",
      warnGenericEmail: true,
      headline:
        risk === "ALTO"
          ? "e.firma (SAT) + Aval + NOM-151 recomendada"
          : "e.firma (SAT) obligatoria recomendada",
      legalNote:
        "El Art. 170 de la LGTOC exige fecha de suscripción cierta y firma fiable para títulos de crédito.",
      downgradeWarning:
        "Advertencia legal: Un pagaré con Firma Simple es fácilmente atacable en juicio ejecutivo. Se recomienda e.firma (SAT).",
    };
  }

  if (category === "ACTA") {
    return {
      recommendedMethod: "EFIRMA_SAT",
      recommendNom151: risk === "ALTO",
      suggestedWitnesses: risk === "BAJO" ? 0 : 1,
      witnessLabel: "Secretario / Escrutador",
      suggestMultiSigner: risk !== "BAJO",
      warnGenericEmail: true,
      headline:
        risk === "ALTO"
          ? "e.firma (SAT) de socios + Constancia NOM-151"
          : "e.firma (SAT) recomendada",
      legalNote:
        "Las actas corporativas y poderes requieren máxima certeza de identidad y fecha bajo CNPCF y LGSM.",
      downgradeWarning:
        "Advertencia legal: Para actas corporativas se recomienda firmarlos con e.firma (SAT) y no Firma Simple.",
    };
  }

  if (category === "LABORAL") {
    if (risk === "BAJO") {
      return {
        recommendedMethod: "SIMPLE_SIGNATURE",
        recommendNom151: false,
        suggestedWitnesses: 0,
        witnessLabel: "Testigo",
        suggestMultiSigner: true,
        warnGenericEmail: true,
        headline: "Firma Simple (OTP + Trazo) recomendada",
        legalNote:
          "Válida bajo Arts. 89 CCom y 1803 CCF usando correo nominativo personal del colaborador.",
      };
    }
    return {
      recommendedMethod: "EFIRMA_SAT",
      recommendNom151: risk === "ALTO",
      suggestedWitnesses: risk === "ALTO" ? 2 : 1,
      witnessLabel: "Testigo",
      suggestMultiSigner: true,
      warnGenericEmail: true,
      headline:
        risk === "ALTO"
          ? "e.firma (SAT) + 2 Testigos + NOM-151 recomendada"
          : "e.firma (SAT) o Firma Simple + 1 Testigo",
      legalNote:
        "En finiquitos y convenios laborales de riesgo medio/alto, sumar testigos y e.firma reduce el riesgo de impugnación.",
      downgradeWarning:
        risk === "ALTO"
          ? "Sugerencia: En respaldo máximo conviene usar e.firma o al menos 2 testigos con correo nominativo."
          : undefined,
    };
  }

  if (category === "CONTRATO") {
    if (risk === "BAJO") {
      return {
        recommendedMethod: "SIMPLE_SIGNATURE",
        recommendNom151: false,
        suggestedWitnesses: 0,
        witnessLabel: "Testigo",
        suggestMultiSigner: true,
        warnGenericEmail: false,
        headline: "Firma Simple (OTP + Trazo) o e.firma (SAT)",
        legalNote:
          "Para contratos operativos de bajo monto, Firma Simple acredita consentimiento bajo Arts. 89 CCom y 1803 CCF.",
      };
    }
    return {
      recommendedMethod: "EFIRMA_SAT",
      recommendNom151: risk === "ALTO",
      suggestedWitnesses: risk === "ALTO" ? 2 : 0,
      witnessLabel: "Testigo",
      suggestMultiSigner: true,
      warnGenericEmail: true,
      headline:
        risk === "ALTO"
          ? "e.firma (SAT) + 2 Testigos + NOM-151 recomendada"
          : "e.firma (SAT) recomendada (o Simple con correo nominativo)",
      legalNote:
        "En contratos relevantes se recomienda e.firma (Art. 97 CCom) y evitar correos genéricos (ventas@, info@) para acreditar atribución.",
      downgradeWarning:
        risk === "ALTO"
          ? "Sugerencia: En operaciones de máximo respaldo, la e.firma (SAT) ofrece la mayor certeza de autoría."
          : undefined,
    };
  }

  // ACUSE / CARTA / NDA
  if (risk === "BAJO") {
    return {
      recommendedMethod: "SIMPLE_SIGNATURE",
      recommendNom151: false,
      suggestedWitnesses: 0,
      witnessLabel: "Testigo",
      suggestMultiSigner: false,
      warnGenericEmail: false,
      headline: "Firma Simple (Trazo) recomendada",
      legalNote:
        "Suficiente para acuses, cartas simples y NDAs cotidianos bajo Arts. 89 CCom y 1803 CCF.",
    };
  }
  return {
    recommendedMethod: "EFIRMA_SAT",
    recommendNom151: risk === "ALTO",
    suggestedWitnesses: 0,
    witnessLabel: "Testigo",
    suggestMultiSigner: false,
    warnGenericEmail: true,
    headline:
      risk === "ALTO"
        ? "e.firma (SAT) + Constancia NOM-151 recomendada"
        : "e.firma (SAT) recomendada",
    legalNote:
      "La e.firma (Art. 97 CCom) otorga certeza automática; en respaldo máximo suma sello de tiempo NOM-151 al estar conectado.",
  };
}
