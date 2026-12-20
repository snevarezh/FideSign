"""Catálogo de categorías documentales y plazos de retención post-vencimiento (estándares MX e internacionales)."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class DocumentRetentionCategory:
    """Definición de una categoría documental con su plazo predeterminado post-vencimiento."""

    code: str
    name: str
    standard_basis: str
    scope: str  # "Nacional (MX)" | "Internacional" | "Mixto (MX / Int)"
    default_after_expiry_days: int | None  # None = Indefinida
    recommended_action: str  # "MOVE_TO_TRASH" | "AUTO_PURGE"
    notes: str


RETENTION_CATEGORIES: list[DocumentRetentionCategory] = [
    DocumentRetentionCategory(
        code="pagare",
        name="Pagaré / Título de Crédito",
        standard_basis="Art. 165 LGTOC",
        scope="Nacional (MX)",
        default_after_expiry_days=1095,  # 3 años
        recommended_action="MOVE_TO_TRASH",
        notes="La acción cambiaria directa prescribe a los 3 años contados desde la fecha de vencimiento del título.",
    ),
    DocumentRetentionCategory(
        code="laboral",
        name="Contrato Laboral / Finiquito / Nómina",
        standard_basis="Arts. 516–519 LFT",
        scope="Nacional (MX)",
        default_after_expiry_days=730,  # 2 años
        recommended_action="MOVE_TO_TRASH",
        notes="Las acciones laborales prescriben en 1 a 2 años posteriores a la terminación de la relación de trabajo.",
    ),
    DocumentRetentionCategory(
        code="contrato_mercantil",
        name="Contrato Mercantil / Proveedores / Servicios",
        standard_basis="Art. 1047 CCom / Art. 30 CFF",
        scope="Nacional (MX)",
        default_after_expiry_days=3650,  # 10 años
        recommended_action="MOVE_TO_TRASH",
        notes="Prescripción ordinaria en materia mercantil de 10 años tras la exigibilidad o terminación del contrato.",
    ),
    DocumentRetentionCategory(
        code="contrato_civil",
        name="Contrato Civil / Arrendamiento / Comodato",
        standard_basis="Código Civil Federal / Estatales",
        scope="Nacional (MX)",
        default_after_expiry_days=1825,  # 5 años
        recommended_action="MOVE_TO_TRASH",
        notes="Plazo conservador de 5 años posteriores al término de vigencia o desocupación.",
    ),
    DocumentRetentionCategory(
        code="fiscal_contable",
        name="Comprobante Fiscal / Factura / Soporte Contable",
        standard_basis="Art. 30 CFF / NOM-151-SCFI-2016",
        scope="Nacional (MX)",
        default_after_expiry_days=1825,  # 5 años
        recommended_action="MOVE_TO_TRASH",
        notes="La contabilidad y documentación comprobatoria debe conservarse 5 años desde el ejercicio fiscal (10 años en actos de capital).",
    ),
    DocumentRetentionCategory(
        code="nda",
        name="NDA / Acuerdo de Confidencialidad",
        standard_basis="ISO 15489-1 / Práctica Corporativa",
        scope="Mixto (MX / Int)",
        default_after_expiry_days=1825,  # 5 años
        recommended_action="MOVE_TO_TRASH",
        notes="Retención recomendada de 5 años una vez concluido el periodo de confidencialidad pactado.",
    ),
    DocumentRetentionCategory(
        code="corporativo_actas",
        name="Actas de Asamblea / Poderes / Libros Sociales",
        standard_basis="LGSM / Art. 30 CFF",
        scope="Nacional (MX)",
        default_after_expiry_days=None,  # Indefinida
        recommended_action="MOVE_TO_TRASH",
        notes="Por mandato fiscal y societario se recomienda conservación indefinida durante la vida de la sociedad.",
    ),
    DocumentRetentionCategory(
        code="pld_kyc",
        name="Expediente PLD / AML / Identificación de Cliente",
        standard_basis="Art. 18 IV LFPIORPI / Rec. 11 GAFI",
        scope="Mixto (MX / Int)",
        default_after_expiry_days=1825,  # 5 años
        recommended_action="MOVE_TO_TRASH",
        notes="Conservación obligatoria de al menos 5 años posteriores a la realización de la operación o cierre de relación (10 años en sector financiero CNBV).",
    ),
    DocumentRetentionCategory(
        code="seguro_fianza",
        name="Póliza de Seguro / Fianza / Garantía",
        standard_basis="Art. 81 Ley sobre el Contrato de Seguro",
        scope="Nacional (MX)",
        default_after_expiry_days=1825,  # 5 años
        recommended_action="MOVE_TO_TRASH",
        notes="Prescripción de 2 años en seguros generales y 5 años en seguros de vida tras la vigencia o siniestro.",
    ),
    DocumentRetentionCategory(
        code="privacidad_arco",
        name="Consentimiento LFPDPPP / Solicitudes ARCO",
        standard_basis="LFPDPPP / Reglamento INAI",
        scope="Nacional (MX)",
        default_after_expiry_days=1095,  # 3 años
        recommended_action="AUTO_PURGE",
        notes="Prueba de consentimiento y atención de derechos ARCO por 3 años tras el cese de la relación jurídica.",
    ),
    DocumentRetentionCategory(
        code="salud_clinico",
        name="Expediente Clínico / Consentimiento Médico",
        standard_basis="NOM-004-SSA3-2012",
        scope="Nacional (MX)",
        default_after_expiry_days=1825,  # 5 años
        recommended_action="MOVE_TO_TRASH",
        notes="Conservación mínima obligatoria de 5 años contados a partir de la fecha del último acto médico.",
    ),
    DocumentRetentionCategory(
        code="internacional_gdpr",
        name="Contrato Internacional / Datos UE (GDPR)",
        standard_basis="GDPR Art. 5(1)(e) (Minimización)",
        scope="Internacional",
        default_after_expiry_days=1095,  # 3 años
        recommended_action="AUTO_PURGE",
        notes="Principio europeo de limitación del plazo de conservación: purga programada tras concluir la finalidad contractual.",
    ),
    DocumentRetentionCategory(
        code="sox_auditoria",
        name="Control Interno / Auditoría / Cumplimiento",
        standard_basis="Sarbanes-Oxley Sec. 802 / ISO 27001",
        scope="Internacional",
        default_after_expiry_days=2555,  # 7 años
        recommended_action="MOVE_TO_TRASH",
        notes="Estándar internacional de 7 años posteriores al cierre del ejercicio o auditoría.",
    ),
    DocumentRetentionCategory(
        code="operativo_general",
        name="Documento Operativo / Acuse / Memorándum",
        standard_basis="ISO 15489-1 (Gestión Documental)",
        scope="Mixto (MX / Int)",
        default_after_expiry_days=365,  # 1 año
        recommended_action="MOVE_TO_TRASH",
        notes="Documentos administrativos de bajo impacto sin plazo legal especial; 1 año tras su emisión o cierre.",
    ),
]

RETENTION_CATEGORY_MAP: dict[str, DocumentRetentionCategory] = {
    item.code: item for item in RETENTION_CATEGORIES
}
