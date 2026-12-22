const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8001";

export interface HealthStatus {
  status: string;
  service: string;
  version: string;
  environment: string;
  tsa_enabled: boolean;
}

export interface CertificateValidation {
  valid: boolean;
  ocsp_status: string;
  validation_source: string;
  rfc: string;
  nombre_titular: string;
  issuer_name?: string;
  authority_type?: string;
  serial_number_hex: string;
  valid_from: string;
  valid_to: string;
  detail?: string | null;
}

export interface TimestampInfo {
  present: boolean;
  timestamp_dt?: string | null;
  tsa_name?: string | null;
  valid?: boolean | null;
}

export interface PreparePadesResponse {
  session_id: string;
  signed_attrs_base64: string;
  document_digest_hex: string;
  certificate: CertificateValidation;
}

export interface FinalizePadesResponse {
  blob: Blob;
  filename: string;
  signedSha256: string;
  verificationUuid: string;
  verifyUrl: string;
}

export interface EvidenceSignatureItem {
  signer_rfc: string;
  signer_name: string;
  issuer_name?: string | null;
  authority_type?: string | null;
  cert_serial_hex: string;
  ocsp_status: string;
  validation_source: string;
  tsa_applied: boolean;
  signed_at: string;
}

export interface EvidenceEventItem {
  event_type: string;
  actor_ref: string;
  metadata: Record<string, unknown>;
  prev_event_hash: string;
  event_hash: string;
  occurred_at: string;
}

export interface EvidencePageData {
  document_id: string;
  verification_uuid: string;
  title: string;
  document_type: string;
  assurance_level: string;
  status: string;
  original_sha256: string;
  signed_sha256?: string | null;
  declared_celebration_at?: string | null;
  effective_at?: string | null;
  signed_at?: string | null;
  created_at: string;
  signatures: EvidenceSignatureItem[];
  events: EvidenceEventItem[];
}

export interface InspectedSignature {
  field_name: string;
  intact: boolean;
  cryptographically_valid: boolean;
  covers_whole_document: boolean;
  digest_algorithm: string;
  legacy_algorithm: boolean;
  trust_status: string;
  signed_at?: string | null;
  timestamp?: TimestampInfo;
  certificate: CertificateValidation;
}

export interface VerifyInspectResponse {
  filename: string;
  pdf_sha256_hex: string;
  signed: boolean;
  signature_count: number;
  all_intact: boolean;
  nom151_attachments?: string[];
  signatures: InspectedSignature[];
}

export async function checkBackendHealth(): Promise<HealthStatus> {
  const response = await fetch(`${API_BASE_URL}/health`, {
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Error al consultar /health (${response.status})`);
  }

  return response.json() as Promise<HealthStatus>;
}

export async function preparePadesSigning(
  pdfFile: File,
  certificateDerBase64: string,
  options?: {
    documentType?: string;
    declaredCelebrationAt?: string;
    effectiveAt?: string;
  }
): Promise<PreparePadesResponse> {
  const formData = new FormData();
  formData.append("pdf_file", pdfFile);
  formData.append("certificate_der_base64", certificateDerBase64);
  if (options?.documentType) {
    formData.append("document_type", options.documentType);
  }
  if (options?.declaredCelebrationAt) {
    formData.append("declared_celebration_at", options.declaredCelebrationAt);
  }
  if (options?.effectiveAt) {
    formData.append("effective_at", options.effectiveAt);
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/v1/documents/prepare`, {
      method: "POST",
      body: formData,
      credentials: "include",
    });
  } catch {
    throw new Error(
      `No se pudo conectar con el backend en ${API_BASE_URL}. Verifica que FastAPI esté encendido.`
    );
  }

  if (!response.ok) {
    const errBody = (await response.json().catch(() => null)) as {
      detail?: string;
    } | null;
    throw new Error(
      errBody?.detail || `Error al preparar PAdES (${response.status})`
    );
  }

  return response.json() as Promise<PreparePadesResponse>;
}

export async function finalizePadesSigning(
  sessionId: string,
  signatureBase64: string
): Promise<FinalizePadesResponse> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/v1/documents/finalize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        session_id: sessionId,
        signature_base64: signatureBase64,
      }),
    });
  } catch {
    throw new Error(
      `No se pudo conectar con el backend en ${API_BASE_URL}. Verifica que FastAPI esté encendido.`
    );
  }

  if (!response.ok) {
    const errBody = (await response.json().catch(() => null)) as {
      detail?: string;
    } | null;
    throw new Error(
      errBody?.detail || `Error al ensamblar PDF PAdES (${response.status})`
    );
  }

  const blob = await response.blob();
  const filename =
    response.headers.get("X-FideSign-Filename") || "documento_firmado.pdf";
  const signedSha256 =
    response.headers.get("X-FideSign-Signed-Sha256") || "";
  const verificationUuid =
    response.headers.get("X-FideSign-Verification-Uuid") || "";
  const verifyUrl =
    response.headers.get("X-FideSign-Verify-Url") || "";

  return { blob, filename, signedSha256, verificationUuid, verifyUrl };
}

export async function getEvidenceByUuid(
  uuid: string
): Promise<EvidencePageData> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/v1/verify/${encodeURIComponent(uuid)}`, {
      cache: "no-store",
    });
  } catch {
    throw new Error(
      `No se pudo conectar con el backend en ${API_BASE_URL}. Verifica que FastAPI esté encendido.`
    );
  }

  if (!response.ok) {
    const errBody = (await response.json().catch(() => null)) as {
      detail?: string;
    } | null;
    throw new Error(
      errBody?.detail || `No se encontró el expediente (${response.status})`
    );
  }

  return response.json() as Promise<EvidencePageData>;
}

export async function inspectSignedPdf(
  pdfFile: File
): Promise<VerifyInspectResponse> {
  const formData = new FormData();
  formData.append("pdf_file", pdfFile);

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/v1/verify/inspect`, {
      method: "POST",
      body: formData,
    });
  } catch {
    throw new Error(
      `No se pudo conectar con el backend en ${API_BASE_URL}. Verifica que FastAPI esté encendido.`
    );
  }

  if (!response.ok) {
    const errBody = (await response.json().catch(() => null)) as {
      detail?: string;
    } | null;
    throw new Error(
      errBody?.detail || `Error al verificar PDF (${response.status})`
    );
  }

  return response.json() as Promise<VerifyInspectResponse>;
}

export interface PlanEntitlements {
  plan_code: string;
  display_name: string;
  max_signatures_per_month: number;
  max_verifications_per_month: number;
  max_stored_documents: number;
  signatures_this_month: number;
  verifications_this_month: number;
  stored_documents: number;
  credit_balance_mxn?: number;
  overage_price_mxn?: number;
  paid_overage_this_month?: number;
  suggest_enterprise?: boolean;
  features: Record<string, boolean>;
}

export interface UserSession {
  user_id: string;
  tenant_id: string;
  email: string;
  full_name?: string | null;
  role: string;
  is_superadmin?: boolean;
  tenant_name: string;
  plan: string;
  retention_days?: number | null;
  entitlements?: PlanEntitlements | null;
}

export interface MagicLinkResponse {
  status: string;
  message: string;
  dev_verify_url?: string | null;
}

export interface TenantDocumentItem {
  document_id: string;
  verification_uuid: string;
  title: string;
  document_type: string;
  assurance_level: string;
  status: string;
  signed_at?: string | null;
  expires_at?: string | null;
  doc_category?: string;
  document_expires_at?: string | null;
  deleted_at?: string | null;
  purged_at?: string | null;
}

export interface ApiKeyListItem {
  id: string;
  name: string;
  prefix: string;
  is_active: boolean;
  last_used_at?: string | null;
  created_at: string;
}

export interface ApiKeyCreatedResponse {
  id: string;
  name: string;
  prefix: string;
  secret_key: string;
  created_at: string;
}

export function getGoogleLoginUrl(): string {
  return `${API_BASE_URL}/v1/auth/google/login`;
}

export async function registerAccount(params: {
  email: string;
  fullName: string;
  tenantName: string;
  rfc?: string;
}): Promise<MagicLinkResponse> {
  const response = await fetch(`${API_BASE_URL}/v1/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: params.email,
      full_name: params.fullName,
      tenant_name: params.tenantName,
      rfc: params.rfc || null,
    }),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo completar el registro.");
  }
  return response.json() as Promise<MagicLinkResponse>;
}

export async function requestMagicLink(email: string): Promise<MagicLinkResponse> {
  const response = await fetch(`${API_BASE_URL}/v1/auth/magic-link/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo enviar el Magic Link.");
  }
  return response.json() as Promise<MagicLinkResponse>;
}

export async function verifyMagicLink(token: string): Promise<UserSession> {
  const response = await fetch(`${API_BASE_URL}/v1/auth/magic-link/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ token }),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "El Magic Link es inválido o expiró.");
  }
  return response.json() as Promise<UserSession>;
}

const UI_SESSION_KEY = "fidesign_ui_session";
let _cachedSession: UserSession | null = null;

export function getCachedSession(): UserSession | null {
  if (_cachedSession) return _cachedSession;
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(UI_SESSION_KEY);
    if (!raw) return null;
    _cachedSession = JSON.parse(raw) as UserSession;
    return _cachedSession;
  } catch {
    return null;
  }
}

export function setCachedSession(user: UserSession | null): void {
  _cachedSession = user;
  if (typeof window === "undefined") return;
  try {
    if (user) {
      window.sessionStorage.setItem(UI_SESSION_KEY, JSON.stringify(user));
    } else {
      window.sessionStorage.removeItem(UI_SESSION_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export async function getCurrentSession(): Promise<UserSession | null> {
  const response = await fetch(`${API_BASE_URL}/v1/auth/me`, {
    credentials: "include",
    cache: "no-store",
  });
  if (response.status === 401) {
    setCachedSession(null);
    return null;
  }
  if (!response.ok) throw new Error("Error al validar sesión.");
  const data = (await response.json()) as UserSession;
  setCachedSession(data);
  return data;
}

export async function logoutSession(): Promise<void> {
  setCachedSession(null);
  await fetch(`${API_BASE_URL}/v1/auth/logout`, {
    method: "POST",
    credentials: "include",
  });
}

export async function listTenantDocuments(trash = false): Promise<TenantDocumentItem[]> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/documents?trash=${trash}`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) throw new Error("No se pudieron cargar los documentos.");
  return response.json() as Promise<TenantDocumentItem[]>;
}

export interface TenantSettingsItem {
  tenant_id: string;
  name: string;
  rfc?: string | null;
  plan: string;
  retention_days?: number | null;
  storage_custody_mode: "FIDESIGN_GCS" | "CLIENT_OWN_REPO";
  kyc_retention_days: number;
  deletion_mode?: "AUTO" | "MANUAL_ALERTS";
  extra_storage_gb?: number;
}

export async function getTenantSettings(): Promise<TenantSettingsItem> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/settings`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) throw new Error("No se pudo cargar la configuración.");
  return response.json() as Promise<TenantSettingsItem>;
}

export async function updateTenantRetention(params: {
  name?: string;
  retentionDays: number | null;
  storageCustodyMode?: "FIDESIGN_GCS" | "CLIENT_OWN_REPO";
  kycRetentionDays?: number;
  deletionMode?: "AUTO" | "MANUAL_ALERTS";
}): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({
      name: params.name,
      retention_days: params.retentionDays,
      clear_retention: params.retentionDays === null,
      storage_custody_mode: params.storageCustodyMode,
      kyc_retention_days: params.kycRetentionDays,
      deletion_mode: params.deletionMode,
    }),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo actualizar la configuración.");
  }
}

export async function purgeTenantExpiredFiles(): Promise<{
  documents_purged: number;
  workflows_purged: number;
}> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/retention/purge`, {
    method: "POST",
    credentials: "include",
  });
  if (!response.ok) throw new Error("No se pudo ejecutar la purga.");
  return response.json() as Promise<{
    documents_purged: number;
    workflows_purged: number;
  }>;
}

export interface TenantStorageInfo {
  used_bytes: number;
  used_mb: number;
  included_mb: number;
  extra_storage_gb: number;
  quota_mb: number;
  usage_pct: number;
  gcs_prefix: string;
  expansion_blocks: Array<{
    code: string;
    gb: number;
    price_mxn_month: number;
    label: string;
  }>;
}

export interface RetentionAlertItem {
  document_id: string;
  verification_uuid: string;
  title: string;
  doc_category: string;
  due_at: string;
  days_left: number;
  status: "EXPIRED" | "EXPIRING_SOON";
}

export async function getTenantStorage(): Promise<TenantStorageInfo | null> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/storage`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) return null;
  return response.json() as Promise<TenantStorageInfo>;
}

export async function getTenantRetentionAlerts(): Promise<RetentionAlertItem[]> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/retention/alerts`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) return [];
  return response.json() as Promise<RetentionAlertItem[]>;
}

export async function listApiKeys(): Promise<ApiKeyListItem[]> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/api-keys`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) throw new Error("No se pudieron cargar las API Keys.");
  return response.json() as Promise<ApiKeyListItem[]>;
}

export async function createApiKey(name: string): Promise<ApiKeyCreatedResponse> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/api-keys`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ name }),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo generar la API Key.");
  }
  return response.json() as Promise<ApiKeyCreatedResponse>;
}

export async function revokeApiKey(keyId: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/api-keys/${keyId}`, {
    method: "DELETE",
    credentials: "include",
  });
  if (!response.ok) throw new Error("No se pudo revocar la API Key.");
}

export interface AdminTenantItem {
  tenant_id: string;
  name: string;
  rfc?: string | null;
  plan: string;
  retention_days?: number | null;
  users_count: number;
  signatures_this_month: number;
  stored_documents: number;
  created_at: string;
}

export interface AdminUserItem {
  user_id: string;
  tenant_id: string;
  tenant_name: string;
  email: string;
  full_name?: string | null;
  role: string;
  auth_provider: string;
  is_active: boolean;
  created_at: string;
  last_login_at?: string | null;
}

export interface AdminOverviewResponse {
  tenants: AdminTenantItem[];
  users: AdminUserItem[];
  available_plans: string[];
  available_roles: string[];
}

export async function getAdminOverview(): Promise<AdminOverviewResponse> {
  const response = await fetch(`${API_BASE_URL}/v1/admin/overview`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo cargar el panel de administración.");
  }
  return response.json() as Promise<AdminOverviewResponse>;
}

export async function updateAdminTenant(
  tenantId: string,
  payload: { plan?: string; retention_days?: number | null; clear_retention?: boolean; name?: string }
): Promise<AdminTenantItem> {
  const response = await fetch(`${API_BASE_URL}/v1/admin/tenants/${tenantId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo actualizar la organización.");
  }
  return response.json() as Promise<AdminTenantItem>;
}

export async function updateAdminUser(
  userId: string,
  payload: { role?: string; is_active?: boolean; tenant_id?: string }
): Promise<AdminUserItem> {
  const response = await fetch(`${API_BASE_URL}/v1/admin/users/${userId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo actualizar el usuario.");
  }
  return response.json() as Promise<AdminUserItem>;
}

export async function createAdminUser(payload: {
  email: string;
  full_name: string;
  role: string;
  tenant_id?: string | null;
  tenant_name?: string | null;
  plan: string;
}): Promise<AdminUserItem> {
  const response = await fetch(`${API_BASE_URL}/v1/admin/users`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo crear el usuario.");
  }
  return response.json() as Promise<AdminUserItem>;
}

export interface VaultConfig {
  tenant_id: string;
  custody_mode: string;
  gcs_bucket_name?: string | null;
  dedicated_bucket_active: boolean;
  template_key: string;
  folder_levels: string[];
  external_root_id?: string | null;
}

export interface VaultFolderItem {
  id: string;
  parent_id?: string | null;
  name: string;
  full_path: string;
  is_compliant?: boolean;
  compliance_reason?: string | null;
  created_at: string;
}

export interface VaultFileItem {
  id: string;
  folder_id: string;
  document_id?: string | null;
  filename: string;
  sha256_hex: string;
  size_bytes: number;
  status: string;
  deleted_at?: string | null;
  purged_at?: string | null;
  created_at: string;
}

export interface VaultAclItem {
  id: string;
  user_id: string;
  user_email: string;
  user_name?: string | null;
  folder_id?: string | null;
  folder_path?: string | null;
  role_preset: string;
  can_read: boolean;
  can_write: boolean;
  can_sign: boolean;
  can_soft_delete: boolean;
  can_purge: boolean;
  granted_by_email?: string | null;
  created_at: string;
}

export interface VaultAuditItem {
  id: string;
  actor_email?: string | null;
  action: string;
  target_ref: string;
  details_json: Record<string, unknown>;
  occurred_at: string;
}

export async function getVaultConfig(): Promise<VaultConfig> {
  const response = await fetch(`${API_BASE_URL}/v1/vault/config`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo cargar la configuración de expedientes.");
  }
  return response.json() as Promise<VaultConfig>;
}

export async function updateVaultConfig(payload: {
  custody_mode: string;
  template_key: string;
  folder_levels: string[];
  external_root_id?: string | null;
}): Promise<VaultConfig> {
  const response = await fetch(`${API_BASE_URL}/v1/vault/config`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo guardar la configuración.");
  }
  return response.json() as Promise<VaultConfig>;
}

export async function listVaultFolders(): Promise<VaultFolderItem[]> {
  const response = await fetch(`${API_BASE_URL}/v1/vault/folders`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) return [];
  return response.json() as Promise<VaultFolderItem[]>;
}

export async function applyVaultTemplate(templateKey: string): Promise<VaultFolderItem[]> {
  const response = await fetch(
    `${API_BASE_URL}/v1/vault/folders/apply-template?template_key=${encodeURIComponent(templateKey)}`,
    { method: "POST", credentials: "include" }
  );
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo aplicar la plantilla.");
  }
  return response.json() as Promise<VaultFolderItem[]>;
}

export async function createVaultFolder(name: string, parentId?: string | null): Promise<VaultFolderItem> {
  const response = await fetch(`${API_BASE_URL}/v1/vault/folders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ name, parent_id: parentId || null }),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo crear la carpeta.");
  }
  return response.json() as Promise<VaultFolderItem>;
}

export async function deleteVaultFolder(
  folderId: string,
  confirmationName?: string
): Promise<void> {
  const query = confirmationName
    ? `?confirmation_name=${encodeURIComponent(confirmationName)}`
    : "";
  const response = await fetch(`${API_BASE_URL}/v1/vault/folders/${folderId}${query}`, {
    method: "DELETE",
    credentials: "include",
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo eliminar la carpeta.");
  }
}

export async function listVaultFiles(folderId?: string | null, includeDeleted = false): Promise<VaultFileItem[]> {
  const params = new URLSearchParams();
  if (folderId) params.set("folder_id", folderId);
  if (includeDeleted) params.set("include_deleted", "true");
  const response = await fetch(`${API_BASE_URL}/v1/vault/files?${params.toString()}`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No tienes permiso para ver esta carpeta.");
  }
  return response.json() as Promise<VaultFileItem[]>;
}

export async function uploadVaultFile(folderId: string, pdfFile: File): Promise<VaultFileItem> {
  const form = new FormData();
  form.append("folder_id", folderId);
  form.append("pdf_file", pdfFile);
  const response = await fetch(`${API_BASE_URL}/v1/vault/files`, {
    method: "POST",
    credentials: "include",
    body: form,
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo subir el PDF.");
  }
  return response.json() as Promise<VaultFileItem>;
}

export function getVaultFilePreviewUrl(fileId: string): string {
  return `${API_BASE_URL}/v1/vault/files/${fileId}/preview`;
}

export async function trashVaultFile(fileId: string): Promise<VaultFileItem> {
  const response = await fetch(`${API_BASE_URL}/v1/vault/files/${fileId}/trash`, {
    method: "POST",
    credentials: "include",
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo enviar a Papelera.");
  }
  return response.json() as Promise<VaultFileItem>;
}

export async function restoreVaultFile(fileId: string): Promise<VaultFileItem> {
  const response = await fetch(`${API_BASE_URL}/v1/vault/files/${fileId}/restore`, {
    method: "POST",
    credentials: "include",
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo restaurar el archivo.");
  }
  return response.json() as Promise<VaultFileItem>;
}

export async function purgeVaultFile(fileId: string, confirmationText: string): Promise<VaultFileItem> {
  const response = await fetch(`${API_BASE_URL}/v1/vault/files/${fileId}/purge`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ confirmation_text: confirmationText }),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo purgar el archivo.");
  }
  return response.json() as Promise<VaultFileItem>;
}

export async function listVaultAcls(): Promise<VaultAclItem[]> {
  const response = await fetch(`${API_BASE_URL}/v1/vault/acls`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) return [];
  return response.json() as Promise<VaultAclItem[]>;
}

export async function createVaultAcl(payload: {
  user_email: string;
  user_full_name?: string;
  folder_id?: string | null;
  role_preset: string;
  can_read?: boolean;
  can_write?: boolean;
  can_sign?: boolean;
  can_soft_delete?: boolean;
  can_purge?: boolean;
}): Promise<VaultAclItem> {
  const response = await fetch(`${API_BASE_URL}/v1/vault/acls`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo asignar el permiso.");
  }
  return response.json() as Promise<VaultAclItem>;
}

export async function revokeVaultAcl(aclId: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/v1/vault/acls/${aclId}`, {
    method: "DELETE",
    credentials: "include",
  });
  if (!response.ok) throw new Error("No se pudo revocar el permiso.");
}

export function getVaultAclsExportUrl(format: "csv" | "json"): string {
  return `${API_BASE_URL}/v1/vault/acls/export?format=${format}`;
}

export async function listVaultAudit(): Promise<VaultAuditItem[]> {
  const response = await fetch(`${API_BASE_URL}/v1/vault/audit`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) return [];
  return response.json() as Promise<VaultAuditItem[]>;
}

export interface VaultSearchFileItem extends VaultFileItem {
  folder_path: string;
}

export interface VaultSearchResponse {
  folders: VaultFolderItem[];
  files: VaultSearchFileItem[];
}

export async function searchVault(
  query: string,
  includeDeleted = false
): Promise<VaultSearchResponse> {
  const params = new URLSearchParams({ q: query });
  if (includeDeleted) params.set("include_deleted", "true");
  const response = await fetch(`${API_BASE_URL}/v1/vault/search?${params.toString()}`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) {
    return { folders: [], files: [] };
  }
  return response.json() as Promise<VaultSearchResponse>;
}

export interface VaultLevelRule {
  level: number;
  mode: "CATALOG" | "PATTERN" | "FREE";
  label: string;
  allowed_values: string[];
  pattern_key?: string | null;
  custom_regex?: string | null;
  require_delete_confirmation?: boolean | null;
}

export interface VaultSchemaItem {
  root_folder_id: string;
  root_folder_name: string;
  root_folder_path: string;
  template_key: string;
  levels: VaultLevelRule[];
  allow_extra_depth: boolean;
  updated_at?: string | null;
}

export interface VaultSchemaImpactItem {
  folder_id: string;
  full_path: string;
  reason: string;
}

export interface VaultSchemaImpactResponse {
  total_checked: number;
  non_compliant_count: number;
  non_compliant_folders: VaultSchemaImpactItem[];
}

export async function listVaultSchemas(): Promise<VaultSchemaItem[]> {
  const response = await fetch(`${API_BASE_URL}/v1/vault/schemas`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) return [];
  return response.json() as Promise<VaultSchemaItem[]>;
}

export async function previewSchemaImpact(
  rootFolderId: string,
  payload: { template_key: string; levels: VaultLevelRule[]; allow_extra_depth: boolean }
): Promise<VaultSchemaImpactResponse> {
  const response = await fetch(
    `${API_BASE_URL}/v1/vault/schemas/${rootFolderId}/preview-impact`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(payload),
    }
  );
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo evaluar el impacto del cambio.");
  }
  return response.json() as Promise<VaultSchemaImpactResponse>;
}

export async function updateVaultSchema(
  rootFolderId: string,
  payload: { template_key: string; levels: VaultLevelRule[]; allow_extra_depth: boolean }
): Promise<VaultSchemaItem> {
  const response = await fetch(`${API_BASE_URL}/v1/vault/schemas/${rootFolderId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo guardar la regla de estructura.");
  }
  return response.json() as Promise<VaultSchemaItem>;
}

// ---------------------------------------------------------------------------
// Multi-Signer Workflows (fidesign-core + Approvals-style UX)
// ---------------------------------------------------------------------------

export interface SignerBoxSpec {
  page: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface WorkflowSignerCreate {
  step_order: number;
  group_rule: "ALL" | "ANY_ONE";
  signer_name: string;
  signer_email: string;
  signer_phone?: string | null;
  otp_channel?: "EMAIL" | "WHATSAPP" | "SMS";
  expected_rfc?: string | null;
  signer_capacity?: string | null;
  signature_method: "EFIRMA_SAT" | "SIMPLE_SIGNATURE" | "SIMPLE_KYC";
  send_copy_on_complete?: boolean;
  invite_to_register?: boolean;
  box_json?: SignerBoxSpec | null;
}

export interface WorkflowCreatePayload {
  title: string;
  document_type: string;
  risk_level?: string;
  routing_mode: "SEQUENTIAL" | "PARALLEL" | "HYBRID";
  placement_mode: "AUTO_GRID" | "MANUAL_COORDS";
  expires_in_days: number | null;
  target_vault_folder_id?: string | null;
  message?: string | null;
  signers: WorkflowSignerCreate[];
}

export interface WorkflowSignerItem {
  id: string;
  step_order: number;
  group_rule: "ALL" | "ANY_ONE";
  signer_name: string;
  signer_email: string;
  signer_phone?: string | null;
  otp_channel?: "EMAIL" | "WHATSAPP" | "SMS";
  expected_rfc?: string | null;
  signer_capacity?: string | null;
  signature_method: "EFIRMA_SAT" | "SIMPLE_SIGNATURE" | "SIMPLE_KYC";
  send_copy_on_complete?: boolean;
  status: "WAITING" | "PENDING" | "SIGNED" | "DECLINED" | "SKIPPED" | "CANCELLED";
  box_json?: SignerBoxSpec | null;
  signed_at?: string | null;
  decline_reason?: string | null;
  verification_uuid?: string | null;
  signer_ip?: string | null;
  signer_user_agent?: string | null;
}

export interface WorkflowItem {
  id: string;
  title: string;
  document_type: string;
  risk_level?: string;
  routing_mode: "SEQUENTIAL" | "PARALLEL" | "HYBRID";
  placement_mode: "AUTO_GRID" | "MANUAL_COORDS";
  status: string;
  target_vault_folder_id?: string | null;
  message?: string | null;
  original_sha256: string;
  current_sha256: string;
  expires_at?: string | null;
  completed_at?: string | null;
  created_at: string;
  signers: WorkflowSignerItem[];
}

export interface WorkflowCreateResponse {
  workflow: WorkflowItem;
  active_links: { signer_email: string; sign_url: string }[];
}

export interface WorkflowSignContextResponse {
  workflow_id: string;
  title: string;
  document_type: string;
  message?: string | null;
  routing_mode: string;
  workflow_status: string;
  expires_at?: string | null;
  signer_id: string;
  signer_name: string;
  signer_email: string;
  signer_phone_masked?: string | null;
  otp_channel?: "EMAIL" | "WHATSAPP" | "SMS";
  expected_rfc?: string | null;
  signer_capacity?: string | null;
  signature_method: "EFIRMA_SAT" | "SIMPLE_SIGNATURE" | "SIMPLE_KYC";
  signer_status: string;
  step_order: number;
  group_rule: string;
  total_signers: number;
  signed_count: number;
}

export async function signDocumentSimple(
  pdfFile: File,
  signatureImageB64: string,
  signerName?: string
): Promise<{ blob: Blob; filename: string; signedSha256: string }> {
  const form = new FormData();
  form.append("pdf_file", pdfFile);
  form.append("signature_image_b64", signatureImageB64);
  if (signerName) form.append("signer_name", signerName);

  const response = await fetch(`${API_BASE_URL}/v1/documents/simple`, {
    method: "POST",
    credentials: "include",
    body: form,
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo estampar la firma simple.");
  }
  const blob = await response.blob();
  const filename = response.headers.get("X-FideSign-Filename") || "documento_firma_simple.pdf";
  const signedSha256 = response.headers.get("X-FideSign-Signed-Sha256") || "";
  return { blob, filename, signedSha256 };
}

export async function createWorkflow(
  pdfFile: File,
  metadata: WorkflowCreatePayload
): Promise<WorkflowCreateResponse> {
  const form = new FormData();
  form.append("pdf_file", pdfFile);
  form.append("metadata_json", JSON.stringify(metadata));

  const response = await fetch(`${API_BASE_URL}/v1/workflows`, {
    method: "POST",
    credentials: "include",
    body: form,
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo crear el flujo de multifirma.");
  }
  return response.json() as Promise<WorkflowCreateResponse>;
}

export async function listWorkflows(): Promise<WorkflowItem[]> {
  const response = await fetch(`${API_BASE_URL}/v1/workflows`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) return [];
  return response.json() as Promise<WorkflowItem[]>;
}

export function getWorkflowPdfUrl(workflowId: string): string {
  return `${API_BASE_URL}/v1/workflows/${workflowId}/pdf`;
}

export async function cancelWorkflow(workflowId: string): Promise<WorkflowItem> {
  const response = await fetch(`${API_BASE_URL}/v1/workflows/${workflowId}/cancel`, {
    method: "POST",
    credentials: "include",
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo cancelar la solicitud de firma.");
  }
  return response.json() as Promise<WorkflowItem>;
}

export async function resendWorkflowSignerInvitation(
  workflowId: string,
  signerId: string
): Promise<{ sent: boolean; signer_email: string; sign_url: string }> {
  const response = await fetch(
    `${API_BASE_URL}/v1/workflows/${encodeURIComponent(workflowId)}/signers/${encodeURIComponent(signerId)}/resend`,
    { method: "POST", credentials: "include" }
  );
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo reenviar la invitación.");
  }
  return response.json();
}

export async function getWorkflowSignerLink(
  workflowId: string,
  signerId: string
): Promise<{ signer_id: string; signer_email: string; sign_url: string }> {
  const response = await fetch(
    `${API_BASE_URL}/v1/workflows/${encodeURIComponent(workflowId)}/signers/${encodeURIComponent(signerId)}/link`,
    { credentials: "include", cache: "no-store" }
  );
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo obtener la liga de firma.");
  }
  return response.json();
}

export async function getSignContext(rawToken: string): Promise<WorkflowSignContextResponse> {
  const response = await fetch(`${API_BASE_URL}/v1/sign/${encodeURIComponent(rawToken)}`, {
    cache: "no-store",
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "Enlace de firma inválido o expirado.");
  }
  return response.json() as Promise<WorkflowSignContextResponse>;
}

export function getSignPdfUrl(rawToken: string): string {
  return `${API_BASE_URL}/v1/sign/${encodeURIComponent(rawToken)}/pdf`;
}

export async function requestSignOtp(
  rawToken: string,
  signerPhone?: string
): Promise<{ status: string; message: string; dev_otp?: string; expires_in_seconds?: number }> {
  const response = await fetch(`${API_BASE_URL}/v1/sign/${encodeURIComponent(rawToken)}/otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ signer_phone: signerPhone?.trim() || null }),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo enviar el código OTP.");
  }
  return response.json() as Promise<{ status: string; message: string; dev_otp?: string; expires_in_seconds?: number }>;
}

export interface SimpleKycPayload {
  id_type: "INE" | "LICENCIA" | "PASAPORTE";
  front_b64: string;
  back_b64?: string;
  selfie_b64: string;
  liveness_note?: string;
}

export async function submitSimpleSignature(
  rawToken: string,
  otpCode: string,
  signatureImageB64: string,
  correctedSignerName?: string,
  kyc?: SimpleKycPayload
): Promise<{ status: string; sha256: string }> {
  const response = await fetch(`${API_BASE_URL}/v1/sign/${encodeURIComponent(rawToken)}/simple`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      otp_code: otpCode,
      signature_image_b64: signatureImageB64,
      corrected_signer_name: correctedSignerName?.trim() || null,
      kyc_id_type: kyc?.id_type || null,
      kyc_front_b64: kyc?.front_b64 || null,
      kyc_back_b64: kyc?.back_b64 || null,
      kyc_selfie_b64: kyc?.selfie_b64 || null,
      kyc_liveness_note: kyc?.liveness_note || null,
    }),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo registrar la firma simple.");
  }
  return response.json() as Promise<{ status: string; sha256: string }>;
}

// ---------------------------------------------------------------------------
// In-App Notifications & User Preferences
// ---------------------------------------------------------------------------

export interface InAppNotificationItem {
  id: string;
  event_type: string;
  title: string;
  body: string;
  link_url?: string | null;
  is_read: boolean;
  created_at: string;
}

export interface InAppNotificationListResponse {
  unread_count: number;
  items: InAppNotificationItem[];
}

export interface NotificationPrefs {
  disable_all_external: boolean;
  email_on_completed: boolean;
  email_on_declined: boolean;
  email_on_name_adjusted: boolean;
  mobile_on_completed_channel: "NONE" | "WHATSAPP" | "SMS";
  notify_phone?: string | null;
}

export async function listNotifications(): Promise<InAppNotificationListResponse> {
  const response = await fetch(`${API_BASE_URL}/v1/notifications`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) return { unread_count: 0, items: [] };
  return response.json() as Promise<InAppNotificationListResponse>;
}

export async function markNotificationsRead(notificationId?: string): Promise<void> {
  await fetch(`${API_BASE_URL}/v1/notifications/read`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ notification_id: notificationId || null }),
  });
}

export async function getNotificationPrefs(): Promise<NotificationPrefs> {
  const response = await fetch(`${API_BASE_URL}/v1/notifications/preferences`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) {
    return {
      disable_all_external: false,
      email_on_completed: true,
      email_on_declined: true,
      email_on_name_adjusted: true,
      mobile_on_completed_channel: "NONE",
      notify_phone: null,
    };
  }
  return response.json() as Promise<NotificationPrefs>;
}

export async function updateNotificationPrefs(
  payload: NotificationPrefs
): Promise<NotificationPrefs> {
  const response = await fetch(`${API_BASE_URL}/v1/notifications/preferences`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudieron guardar las preferencias.");
  }
  return response.json() as Promise<NotificationPrefs>;
}

export async function prepareWorkflowEfirma(
  rawToken: string,
  cerFile: File
): Promise<{ session_id: string; signed_attrs_base64: string; document_digest_base64: string }> {
  const form = new FormData();
  form.append("cer_file", cerFile);

  const response = await fetch(
    `${API_BASE_URL}/v1/sign/${encodeURIComponent(rawToken)}/efirma/prepare`,
    {
      method: "POST",
      body: form,
    }
  );
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo preparar la firma e.firma.");
  }
  return response.json() as Promise<{
    session_id: string;
    signed_attrs_base64: string;
    document_digest_base64: string;
  }>;
}

export async function finalizeWorkflowEfirma(
  rawToken: string,
  sessionId: string,
  signatureBase64: string
): Promise<{ status: string; verification_uuid: string; sha256: string }> {
  const response = await fetch(
    `${API_BASE_URL}/v1/sign/${encodeURIComponent(rawToken)}/efirma/finalize`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: sessionId, signature_base64: signatureBase64 }),
    }
  );
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo finalizar la firma e.firma.");
  }
  return response.json() as Promise<{ status: string; verification_uuid: string; sha256: string }>;
}

export async function topupTenantCreditsAdmin(
  tenantId: string,
  amountMxn: number,
  description?: string
): Promise<{ tenant_id: string; credit_balance_mxn: number }> {
  const response = await fetch(`${API_BASE_URL}/v1/admin/tenants/${tenantId}/credits`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ amount_mxn: amountMxn, description }),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo abonar saldo al tenant.");
  }
  return response.json() as Promise<{ tenant_id: string; credit_balance_mxn: number }>;
}

export async function declineWorkflowSign(
  rawToken: string,
  reason?: string
): Promise<{ status: string; workflow_cancelled: boolean }> {
  const response = await fetch(`${API_BASE_URL}/v1/sign/${encodeURIComponent(rawToken)}/decline`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason: reason || null }),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo rechazar la solicitud.");
  }
  return response.json() as Promise<{ status: string; workflow_cancelled: boolean }>;
}

// ---------------------------------------------------------------------------
// Internal Approvals & Headless CA Signing (fidesign-approvals)
// ---------------------------------------------------------------------------

export interface ApprovalStepCreate {
  step_order: number;
  group_rule: "ALL" | "ANY_ONE";
  approver_name: string;
  approver_email: string;
  auth_method: "INTERNAL_CA" | "EFIRMA_SAT";
}

export interface ApprovalCreatePayload {
  title: string;
  category: string;
  external_ref?: string | null;
  payload_json: Record<string, unknown>;
  expires_in_days: number | null;
  callback_url?: string | null;
  steps: ApprovalStepCreate[];
}

export interface ApprovalStepItem {
  id: string;
  step_order: number;
  group_rule: "ALL" | "ANY_ONE";
  approver_name: string;
  approver_email: string;
  auth_method: "INTERNAL_CA" | "EFIRMA_SAT";
  status: "WAITING" | "PENDING" | "APPROVED" | "REJECTED" | "SKIPPED";
  signature_b64?: string | null;
  cert_fingerprint?: string | null;
  decision_comment?: string | null;
  decided_at?: string | null;
}

export interface ApprovalItem {
  id: string;
  title: string;
  category: string;
  external_ref?: string | null;
  payload_json: Record<string, unknown>;
  payload_sha256: string;
  status: string;
  callback_url?: string | null;
  expires_at?: string | null;
  completed_at?: string | null;
  created_at: string;
  steps: ApprovalStepItem[];
}

export interface ApprovalCreateResponse {
  approval: ApprovalItem;
  active_links: { approver_email: string; approve_url: string; embed_url: string }[];
}

export interface ApprovalPublicContextResponse {
  approval_id: string;
  title: string;
  category: string;
  external_ref?: string | null;
  payload_json: Record<string, unknown>;
  payload_sha256: string;
  approval_status: string;
  expires_at?: string | null;
  step_id: string;
  approver_name: string;
  approver_email: string;
  auth_method: "INTERNAL_CA" | "EFIRMA_SAT";
  step_status: string;
  step_order: number;
  group_rule: string;
  total_steps: number;
  approved_count: number;
}

export async function createInternalApproval(
  payload: ApprovalCreatePayload
): Promise<ApprovalCreateResponse> {
  const response = await fetch(`${API_BASE_URL}/v1/approvals`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo crear la solicitud de aprobación.");
  }
  return response.json() as Promise<ApprovalCreateResponse>;
}

export async function listInternalApprovals(): Promise<ApprovalItem[]> {
  const response = await fetch(`${API_BASE_URL}/v1/approvals`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) return [];
  return response.json() as Promise<ApprovalItem[]>;
}

export async function getApprovalProof(approvalId: string): Promise<Record<string, unknown>> {
  const response = await fetch(`${API_BASE_URL}/v1/approvals/${approvalId}/proof`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error("No se pudo obtener la prueba criptográfica.");
  }
  return response.json() as Promise<Record<string, unknown>>;
}

export async function getPublicApprovalContext(
  rawToken: string
): Promise<ApprovalPublicContextResponse> {
  const response = await fetch(`${API_BASE_URL}/v1/approve/${encodeURIComponent(rawToken)}`, {
    cache: "no-store",
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "Enlace de aprobación inválido o expirado.");
  }
  return response.json() as Promise<ApprovalPublicContextResponse>;
}

export async function decideInternalApproval(
  rawToken: string,
  decision: "APPROVED" | "REJECTED",
  comment?: string
): Promise<{
  status: string;
  approval_status: string;
  cert_fingerprint?: string;
  signature_b64?: string;
  payload_sha256: string;
}> {
  const response = await fetch(
    `${API_BASE_URL}/v1/approve/${encodeURIComponent(rawToken)}/decide`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision, comment: comment || null }),
    }
  );
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo registrar la decisión.");
  }
  return response.json();
}

export async function decideApprovalWithEfirma(
  rawToken: string,
  certificateDerBase64: string,
  signatureBase64: string,
  comment?: string
): Promise<{
  status: string;
  approval_status: string;
  cert_fingerprint: string;
  payload_sha256: string;
}> {
  const response = await fetch(
    `${API_BASE_URL}/v1/approve/${encodeURIComponent(rawToken)}/efirma`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        certificate_der_base64: certificateDerBase64,
        signature_base64: signatureBase64,
        comment: comment || null,
      }),
    }
  );
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo aprobar con e.firma.");
  }
  return response.json();
}

// ---------------------------------------------------------------------------
// Políticas de Retención Post-Vencimiento, Papelera Variable y Actas de Borrado
// ---------------------------------------------------------------------------

export interface RetentionPolicyItem {
  doc_category: string;
  name: string;
  standard_basis: string;
  scope: string;
  notes: string;
  default_after_expiry_days: number | null;
  retention_after_expiry_days: number | null;
  auto_action: "MOVE_TO_TRASH" | "AUTO_PURGE";
  is_custom: boolean;
}

export interface TrashChallengeResponse {
  challenge_id: string;
  challenge_word: string;
  scope: "documents" | "vault" | "user_arco";
  expires_at: string;
}

export interface DeletionCertificateItem {
  id: string;
  folio: string;
  scope: string;
  actor_email?: string | null;
  deletion_method: string;
  standard_reference: string;
  challenge_word?: string | null;
  total_files: number;
  total_bytes: number;
  certificate_sha256: string;
  created_at: string;
}

export async function getRetentionPolicies(): Promise<RetentionPolicyItem[]> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/retention-policies`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) throw new Error("No se pudieron cargar las políticas de retención.");
  return response.json() as Promise<RetentionPolicyItem[]>;
}

export async function updateRetentionPolicies(
  policies: Array<{
    doc_category: string;
    retention_after_expiry_days: number | null;
    auto_action: "MOVE_TO_TRASH" | "AUTO_PURGE";
  }>
): Promise<RetentionPolicyItem[]> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/retention-policies`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ policies }),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudieron guardar las políticas de retención.");
  }
  return response.json() as Promise<RetentionPolicyItem[]>;
}

export async function resetRetentionPolicies(): Promise<RetentionPolicyItem[]> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/retention-policies/reset`, {
    method: "POST",
    credentials: "include",
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudieron restaurar las políticas predeterminadas.");
  }
  return response.json() as Promise<RetentionPolicyItem[]>;
}

export async function trashTenantDocument(docId: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/documents/${docId}/trash`, {
    method: "POST",
    credentials: "include",
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo enviar el documento a la papelera.");
  }
}

export async function restoreTenantDocument(docId: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/documents/${docId}/restore`, {
    method: "POST",
    credentials: "include",
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo restaurar el documento.");
  }
}

export async function requestTrashChallenge(
  scope: "documents" | "vault" | "user_arco"
): Promise<TrashChallengeResponse> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/trash/challenge?scope=${scope}`, {
    method: "POST",
    credentials: "include",
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo generar la palabra variable de confirmación.");
  }
  return response.json() as Promise<TrashChallengeResponse>;
}

export async function emptyDocumentsTrash(
  challengeWord: string
): Promise<{ purged_count: number; certificate: DeletionCertificateItem }> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/trash/empty`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ challenge_word: challengeWord }),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo vaciar la papelera.");
  }
  return response.json();
}

export async function emptyVaultTrash(
  challengeWord: string
): Promise<{ purged_count: number; certificate: DeletionCertificateItem }> {
  const response = await fetch(`${API_BASE_URL}/v1/vault/trash/empty`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ challenge_word: challengeWord }),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo vaciar la papelera de la Bóveda.");
  }
  return response.json();
}

export async function listDeletionCertificates(): Promise<DeletionCertificateItem[]> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/deletion-certificates`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) return [];
  return response.json() as Promise<DeletionCertificateItem[]>;
}

export async function downloadDeletionCertificatePdf(
  certId: string,
  folio: string
): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/deletion-certificates/${certId}/pdf`, {
    credentials: "include",
  });
  if (!response.ok) {
    throw new Error("No se pudo descargar el Acta de Borrado.");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${folio}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// Evidencia y Soporte Probatorio (Nivel 2: Dictámenes Técnicos Formales)
// ---------------------------------------------------------------------------

export interface TechnicalOpinionItem {
  id: string;
  folio: string;
  verification_uuid: string;
  requester_email: string;
  reason: string;
  recipient_name: string;
  reference_number?: string | null;
  status: "PENDING_REVIEW" | "ISSUED" | "REJECTED";
  admin_notes?: string | null;
  report_sha256?: string | null;
  reviewed_at?: string | null;
  created_at: string;
}

export interface AdminTechnicalOpinionItem extends TechnicalOpinionItem {
  tenant_name: string;
}

export async function listDocumentOpinions(
  verificationUuid: string
): Promise<TechnicalOpinionItem[]> {
  const response = await fetch(
    `${API_BASE_URL}/v1/tenant/documents/${encodeURIComponent(verificationUuid)}/opinions`,
    { credentials: "include", cache: "no-store" }
  );
  if (!response.ok) return [];
  return response.json() as Promise<TechnicalOpinionItem[]>;
}

export async function requestTechnicalOpinion(
  verificationUuid: string,
  payload: {
    reason: "IMPUGNACION_FIRMA" | "REQUERIMIENTO_AUTORIDAD" | "AUDITORIA_EXTERNA" | "OTRO";
    recipient_name: string;
    reference_number?: string;
    disclaimer_accepted: boolean;
  }
): Promise<{ id: string; folio: string; status: string; estimated_sla: string }> {
  const response = await fetch(
    `${API_BASE_URL}/v1/tenant/documents/${encodeURIComponent(verificationUuid)}/opinions`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(payload),
    }
  );
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo enviar la solicitud de Dictamen Técnico.");
  }
  return response.json();
}

export async function downloadFormalOpinionPdf(
  opinionId: string,
  folio: string
): Promise<void> {
  const response = await fetch(
    `${API_BASE_URL}/v1/tenant/opinions/${encodeURIComponent(opinionId)}/pdf`,
    { credentials: "include" }
  );
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo descargar el Dictamen Técnico.");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${folio}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function listAdminOpinions(): Promise<AdminTechnicalOpinionItem[]> {
  const response = await fetch(`${API_BASE_URL}/v1/admin/opinions`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) return [];
  return response.json() as Promise<AdminTechnicalOpinionItem[]>;
}

export async function issueAdminOpinion(
  opinionId: string,
  adminNotes?: string
): Promise<{ id: string; folio: string; status: string; report_sha256: string }> {
  const response = await fetch(
    `${API_BASE_URL}/v1/admin/opinions/${encodeURIComponent(opinionId)}/issue`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ admin_notes: adminNotes || null }),
    }
  );
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo emitir el Dictamen Técnico.");
  }
  return response.json();
}

export interface PendingInboxSignatureItem {
  workflow_id: string;
  title: string;
  document_type: string;
  sender_org: string;
  signature_method: string;
  signer_capacity?: string | null;
  step_order: number;
  sign_path?: string | null;
  sign_url?: string | null;
  expires_at?: string | null;
  created_at?: string | null;
}

export async function listMyPendingSignatures(): Promise<PendingInboxSignatureItem[]> {
  const response = await fetch(`${API_BASE_URL}/v1/workflows/inbox`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) return [];
  return response.json() as Promise<PendingInboxSignatureItem[]>;
}

// ---------------------------------------------------------------------------
// Baja, Bloqueo Art. 26 LFPDPPP y Supresión de Usuarios con Acta
// ---------------------------------------------------------------------------

export interface TenantUserListItem {
  user_id: string;
  email: string;
  full_name?: string | null;
  role: string;
  is_active: boolean;
  lfpdppp_blocked_at?: string | null;
  erased_at?: string | null;
  created_at?: string | null;
  role_label?: string;
  identity_verified?: boolean;
}

export interface UserErasureAssessment {
  user: {
    user_id: string;
    tenant_id: string;
    email: string;
    full_name?: string | null;
    role: string;
    is_active: boolean;
    lfpdppp_blocked_at?: string | null;
    erased_at?: string | null;
  };
  protected_documents: Array<{
    workflow_id: string;
    title: string;
    status: string;
    doc_category: string;
    signature_method: string;
    has_kyc_images: boolean;
    kyc_id_type?: string | null;
    retain_until: string;
  }>;
  kyc_images_count: number;
  simple_signatures_count: number;
  risk_level: "HIGH" | "LOW" | "NONE";
  recommended_action: "BLOCK_LFPDPPP" | "SAFE_TO_ERASE";
}

export async function listTenantUsers(): Promise<TenantUserListItem[]> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/users`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) return [];
  return response.json() as Promise<TenantUserListItem[]>;
}

export async function getUserErasureAssessment(
  userId: string,
  adminScope = false
): Promise<UserErasureAssessment> {
  const prefix = adminScope ? "/v1/admin" : "/v1/tenant";
  const response = await fetch(
    `${API_BASE_URL}${prefix}/users/${encodeURIComponent(userId)}/erasure-assessment`,
    { credentials: "include", cache: "no-store" }
  );
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo evaluar el riesgo de supresión.");
  }
  return response.json() as Promise<UserErasureAssessment>;
}

export async function blockUserLfpdppp(
  userId: string,
  adminScope = false
): Promise<{ status: string; user_id: string }> {
  const prefix = adminScope ? "/v1/admin" : "/v1/tenant";
  const response = await fetch(
    `${API_BASE_URL}${prefix}/users/${encodeURIComponent(userId)}/block`,
    { method: "POST", credentials: "include" }
  );
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo aplicar el Bloqueo LFPDPPP.");
  }
  return response.json();
}

export async function eraseUserLfpdppp(
  userId: string,
  challengeWord: string,
  earlyOverrideAcknowledged: boolean,
  adminScope = false
): Promise<{ status: string; user_id: string; certificate: DeletionCertificateItem }> {
  const prefix = adminScope ? "/v1/admin" : "/v1/tenant";
  const response = await fetch(
    `${API_BASE_URL}${prefix}/users/${encodeURIComponent(userId)}/erase`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        challenge_word: challengeWord,
        early_override_acknowledged: earlyOverrideAcknowledged,
      }),
    }
  );
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo completar la supresión del usuario.");
  }
  return response.json();
}

export const TENANT_ROLE_OPTIONS: Array<{
  value: string;
  label: string;
  description: string;
}> = [
  {
    value: "OWNER",
    label: "Propietario (OWNER)",
    description: "Control total de la empresa, facturación, políticas y usuarios.",
  },
  {
    value: "ADMIN",
    label: "Administrador de Empresa (ADMIN)",
    description: "Configura preferencias, usuarios internos/externos, retención y repositorio.",
  },
  {
    value: "REPO_MANAGER",
    label: "Gestor de Repositorio (REPO_MANAGER)",
    description: "Administra carpetas/expedientes, descarga, archiva, solicita firmas y da de alta externos.",
  },
  {
    value: "OPERATOR_SENDER",
    label: "Operador Solicitante (OPERATOR_SENDER)",
    description: "Solicita firmas, archiva documentos y da de alta firmantes externos (no internos).",
  },
  {
    value: "SIGNER_INTERNAL",
    label: "Firmante Interno (SIGNER_INTERNAL)",
    description: "Solo firma documentos asignados y consulta sus expedientes.",
  },
  {
    value: "AUDITOR_VIEWER",
    label: "Auditor / Consulta (AUDITOR_VIEWER)",
    description: "Solo lectura de documentos firmados, informes técnicos y actas de destrucción.",
  },
];

export interface TenantExternalContactItem {
  contact_id: string;
  email: string;
  full_name: string;
  phone?: string | null;
  rfc?: string | null;
  default_quality?: string | null;
  notes?: string | null;
  created_at?: string | null;
}

export interface BulkImportUsersResult {
  total_rows: number;
  created_internal: number;
  created_external: number;
  updated: number;
  errors: Array<{ row: number; email?: string; error: string }>;
}

export async function createTenantUser(payload: {
  email: string;
  full_name: string;
  role: string;
}): Promise<{ user_id: string; email: string; full_name: string; role: string; updated: boolean }> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/users`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo dar de alta al usuario interno.");
  }
  return response.json();
}

export async function updateTenantUserRole(
  userId: string,
  role: string
): Promise<{ user_id: string; role: string; role_label: string }> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/users/${encodeURIComponent(userId)}/role`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ role }),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo actualizar el rol del usuario.");
  }
  return response.json();
}

export function getTenantUsersCsvTemplateUrl(): string {
  return `${API_BASE_URL}/v1/tenant/users/template.csv`;
}

export function getAdminUsersCsvTemplateUrl(): string {
  return `${API_BASE_URL}/v1/admin/users/template.csv`;
}

export async function bulkImportTenantUsers(file: File): Promise<BulkImportUsersResult> {
  const formData = new FormData();
  formData.append("csv_file", file);
  const response = await fetch(`${API_BASE_URL}/v1/tenant/users/bulk-import`, {
    method: "POST",
    credentials: "include",
    body: formData,
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "Error al procesar la plantilla CSV.");
  }
  return response.json() as Promise<BulkImportUsersResult>;
}

export async function bulkImportAdminUsers(
  tenantId: string,
  file: File
): Promise<BulkImportUsersResult> {
  const formData = new FormData();
  formData.append("tenant_id", tenantId);
  formData.append("csv_file", file);
  const response = await fetch(`${API_BASE_URL}/v1/admin/users/bulk-import`, {
    method: "POST",
    credentials: "include",
    body: formData,
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "Error al procesar la plantilla CSV en Administración Global.");
  }
  return response.json() as Promise<BulkImportUsersResult>;
}

export async function listExternalContacts(): Promise<TenantExternalContactItem[]> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/external-contacts`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) return [];
  return response.json() as Promise<TenantExternalContactItem[]>;
}

export async function upsertExternalContact(payload: {
  email: string;
  full_name: string;
  phone?: string;
  rfc?: string;
  default_quality?: string;
}): Promise<TenantExternalContactItem> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/external-contacts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo guardar el contacto externo.");
  }
  return response.json() as Promise<TenantExternalContactItem>;
}

export async function deleteExternalContact(contactId: string): Promise<void> {
  const response = await fetch(
    `${API_BASE_URL}/v1/tenant/external-contacts/${encodeURIComponent(contactId)}`,
    { method: "DELETE", credentials: "include" }
  );
  if (!response.ok) {
    throw new Error("No se pudo eliminar el contacto externo.");
  }
}

export interface OrgPresetPreview {
  size_tier: string;
  industry: string;
  plan: string;
  storage_custody_mode: "FIDESIGN_GCS" | "CLIENT_OWN_REPO";
  deletion_mode: "AUTO" | "MANUAL_ALERTS";
  retention_days: number;
  kyc_retention_days: number;
  vault_template_key: string;
  recommended_signature_method: string;
  recommended_roles: string[];
}

export interface OrganizationSummaryResponse {
  tenant: {
    tenant_id: string;
    name: string;
    rfc?: string | null;
    plan: string;
    retention_days?: number | null;
    storage_custody_mode: string;
    deletion_mode: string;
    kyc_retention_days: number;
    created_at?: string | null;
  };
  users: {
    total: number;
    active: number;
    verified: number;
    pending_verification: number;
    blocked_lfpdppp: number;
    erased: number;
    by_role: Record<string, number>;
    external_contacts: number;
  };
  documents: {
    signed_completed: number;
    signed_this_month: number;
    in_progress: number;
    canceled_or_declined: number;
    in_trash: number;
    signatures_this_month: number;
    signatures_quota: number;
    signatures_pct: number;
    approvals_this_month: number;
  };
  credits: {
    available_mxn: number;
    used_this_month_mxn: number;
    used_total_mxn: number;
    topup_total_mxn: number;
  };
  storage: {
    used_mb: number;
    quota_mb?: number | null;
    extra_storage_gb: number;
    storage_pct: number;
    vault_active_files: number;
    vault_folders: number;
  };
  compliance: {
    active_kyc_evidences: number;
    deletion_certificates: number;
    active_api_keys: number;
  };
  alerts: string[];
}

export async function previewAdminOrgPreset(params: {
  size_tier: string;
  industry: string;
  custody_preference: string;
}): Promise<OrgPresetPreview> {
  const qs = new URLSearchParams(params).toString();
  const response = await fetch(`${API_BASE_URL}/v1/admin/tenants/preset-preview?${qs}`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) throw new Error("No se pudo calcular la configuración sugerida.");
  return response.json() as Promise<OrgPresetPreview>;
}

export async function createAdminTenant(payload: {
  name: string;
  rfc?: string;
  size_tier: string;
  industry: string;
  custody_preference: string;
  plan?: string;
  deletion_mode?: string;
  retention_days?: number;
  kyc_retention_days?: number;
  initial_credit_mxn?: number;
}): Promise<{ tenant_id: string; name: string; plan: string }> {
  const response = await fetch(`${API_BASE_URL}/v1/admin/tenants`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(err?.detail || "No se pudo crear la organización.");
  }
  return response.json();
}

export async function getAdminTenantSummary(
  tenantId: string
): Promise<OrganizationSummaryResponse> {
  const response = await fetch(
    `${API_BASE_URL}/v1/admin/tenants/${encodeURIComponent(tenantId)}/summary`,
    { credentials: "include", cache: "no-store" }
  );
  if (!response.ok) {
    throw new Error("No se pudo cargar la ficha ejecutiva de la organización.");
  }
  return response.json() as Promise<OrganizationSummaryResponse>;
}

export async function getTenantOrganizationSummary(): Promise<OrganizationSummaryResponse | null> {
  const response = await fetch(`${API_BASE_URL}/v1/tenant/organization-summary`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) return null;
  return response.json() as Promise<OrganizationSummaryResponse>;
}

export interface SecurityAuditLogItem {
  id: string;
  scope: string;
  tenant_id?: string | null;
  actor_email?: string | null;
  actor_role?: string | null;
  action: string;
  target_type?: string | null;
  target_id?: string | null;
  ip_address?: string | null;
  metadata: Record<string, unknown>;
  prev_event_hash: string;
  event_hash: string;
  occurred_at: string;
}

export interface AuditBatchItem {
  id: string;
  scope: string;
  tenant_id?: string | null;
  batch_date: string;
  gcs_object_key: string;
  event_count: number;
  compressed_bytes: number;
  first_event_hash: string;
  last_event_hash: string;
  batch_sha256: string;
  first_event_at?: string | null;
  last_event_at?: string | null;
}

export interface AuditBatchVerifyResult {
  found: boolean;
  verified: boolean;
  batch_sha256_match?: boolean;
  chain_valid?: boolean;
  events_checked?: number;
  expected_events?: number;
  gcs_object_key?: string;
  error?: string;
}

export async function listAuditLogs(adminScope = false, action = ""): Promise<SecurityAuditLogItem[]> {
  const prefix = adminScope ? "/v1/admin" : "/v1/tenant";
  const qs = action ? `?action=${encodeURIComponent(action)}` : "";
  const response = await fetch(`${API_BASE_URL}${prefix}/audit-logs${qs}`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) return [];
  return response.json() as Promise<SecurityAuditLogItem[]>;
}

export async function listAuditBatches(adminScope = false): Promise<AuditBatchItem[]> {
  const prefix = adminScope ? "/v1/admin" : "/v1/tenant";
  const response = await fetch(`${API_BASE_URL}${prefix}/audit-batches`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) return [];
  return response.json() as Promise<AuditBatchItem[]>;
}

export async function verifyAuditBatch(
  batchId: string,
  adminScope = false
): Promise<AuditBatchVerifyResult> {
  const prefix = adminScope ? "/v1/admin" : "/v1/tenant";
  const response = await fetch(
    `${API_BASE_URL}${prefix}/audit-batches/${encodeURIComponent(batchId)}/verify`,
    { method: "POST", credentials: "include" }
  );
  if (!response.ok) {
    throw new Error("No se pudo verificar la integridad del lote.");
  }
  return response.json() as Promise<AuditBatchVerifyResult>;
}

export async function archiveAuditNow(
  adminScope = false
): Promise<{ batches_created: number; events_archived: number }> {
  const prefix = adminScope ? "/v1/admin" : "/v1/tenant";
  const response = await fetch(`${API_BASE_URL}${prefix}/audit-batches/archive-now`, {
    method: "POST",
    credentials: "include",
  });
  if (!response.ok) {
    throw new Error("No se pudo archivar la bitácora hacia GCS.");
  }
  return response.json();
}

export function getTenantAuditCsvExportUrl(action = ""): string {
  const qs = action ? `?action=${encodeURIComponent(action)}` : "";
  return `${API_BASE_URL}/v1/tenant/audit-logs/export.csv${qs}`;
}

export function getTenantAuditBatchDownloadUrl(batchId: string): string {
  return `${API_BASE_URL}/v1/tenant/audit-batches/${encodeURIComponent(batchId)}/download`;
}
