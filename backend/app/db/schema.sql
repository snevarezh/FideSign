-- FideSign PostgreSQL Schema (Neon + RLS + Evidencia Pericial)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS tenants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    rfc TEXT,
    plan TEXT NOT NULL DEFAULT 'free',
    retention_days INTEGER DEFAULT 90,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Tenant por defecto para operaciones públicas del MVP
INSERT INTO tenants (id, name, rfc, plan, retention_days)
VALUES (
    '00000000-0000-0000-0000-000000000001',
    'FideSign Public MVP',
    NULL,
    'free',
    90
)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id),
    verification_uuid UUID NOT NULL UNIQUE,
    title TEXT NOT NULL,
    document_type TEXT NOT NULL DEFAULT 'GENERAL',
    assurance_level TEXT NOT NULL DEFAULT 'OPERATIONAL_EFIRMA',
    status TEXT NOT NULL DEFAULT 'DRAFT',
    routing_mode TEXT NOT NULL DEFAULT 'SINGLE',
    revision_count INTEGER NOT NULL DEFAULT 0,
    original_sha256 TEXT NOT NULL,
    signed_sha256 TEXT,
    storage_path TEXT,
    declared_celebration_at TIMESTAMPTZ,
    effective_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    signed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS signature_audits (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id),
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    signer_rfc TEXT NOT NULL,
    signer_name TEXT NOT NULL,
    issuer_name TEXT,
    authority_type TEXT,
    cert_serial_hex TEXT NOT NULL,
    ocsp_status TEXT NOT NULL,
    validation_source TEXT NOT NULL,
    tsa_applied BOOLEAN NOT NULL DEFAULT FALSE,
    signed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS evidence_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id),
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    actor_ref TEXT NOT NULL,
    metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    prev_event_hash TEXT NOT NULL,
    event_hash TEXT NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pades_sessions (
    session_id UUID PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES tenants(id),
    filename TEXT NOT NULL,
    document_type TEXT NOT NULL DEFAULT 'GENERAL',
    declared_celebration_at TIMESTAMPTZ,
    effective_at TIMESTAMPTZ,
    original_sha256 TEXT NOT NULL,
    cer_bytes BYTEA NOT NULL,
    chain_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    prepared_digest_json JSONB NOT NULL,
    signed_attrs_der BYTEA NOT NULL,
    output_pdf_bytes BYTEA NOT NULL,
    signer_name TEXT NOT NULL,
    signer_rfc TEXT NOT NULL,
    issuer_name TEXT NOT NULL,
    authority_type TEXT NOT NULL,
    cert_serial_hex TEXT NOT NULL,
    ocsp_status TEXT NOT NULL,
    validation_source TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    email TEXT NOT NULL UNIQUE,
    full_name TEXT,
    role TEXT NOT NULL DEFAULT 'OWNER',
    auth_provider TEXT NOT NULL DEFAULT 'MAGIC_LINK',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_login_at TIMESTAMPTZ
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS usage_counters (
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    period_ym TEXT NOT NULL,
    verifications_count INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (tenant_id, period_ym)
);

CREATE TABLE IF NOT EXISTS auth_magic_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    used_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS api_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    last_used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_documents_verification_uuid ON documents(verification_uuid);
CREATE INDEX IF NOT EXISTS idx_documents_tenant_created ON documents(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_signature_audits_doc ON signature_audits(document_id);
CREATE INDEX IF NOT EXISTS idx_evidence_events_doc ON evidence_events(document_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_pades_sessions_expires ON pades_sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_auth_magic_tokens_hash ON auth_magic_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_api_keys_tenant ON api_keys(tenant_id);

-- Row Level Security (RLS) multi-tenant
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE signature_audits ENABLE ROW LEVEL SECURITY;
ALTER TABLE evidence_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies WHERE tablename = 'documents' AND policyname = 'tenant_isolation_documents'
    ) THEN
        CREATE POLICY tenant_isolation_documents ON documents
            USING (
                current_setting('app.current_tenant_id', true) IS NULL
                OR current_setting('app.current_tenant_id', true) = ''
                OR tenant_id::text = current_setting('app.current_tenant_id', true)
            );
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies WHERE tablename = 'signature_audits' AND policyname = 'tenant_isolation_signature_audits'
    ) THEN
        CREATE POLICY tenant_isolation_signature_audits ON signature_audits
            USING (
                current_setting('app.current_tenant_id', true) IS NULL
                OR current_setting('app.current_tenant_id', true) = ''
                OR tenant_id::text = current_setting('app.current_tenant_id', true)
            );
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies WHERE tablename = 'evidence_events' AND policyname = 'tenant_isolation_evidence_events'
    ) THEN
        CREATE POLICY tenant_isolation_evidence_events ON evidence_events
            USING (
                current_setting('app.current_tenant_id', true) IS NULL
                OR current_setting('app.current_tenant_id', true) = ''
                OR tenant_id::text = current_setting('app.current_tenant_id', true)
            );
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies WHERE tablename = 'api_keys' AND policyname = 'tenant_isolation_api_keys'
    ) THEN
        CREATE POLICY tenant_isolation_api_keys ON api_keys
            USING (
                current_setting('app.current_tenant_id', true) IS NULL
                OR current_setting('app.current_tenant_id', true) = ''
                OR tenant_id::text = current_setting('app.current_tenant_id', true)
            );
    END IF;
END
$$;

-- Módulo de Gestión de Expedientes (fidesign-vault — ADR-007)
CREATE TABLE IF NOT EXISTS vault_configs (
    tenant_id UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    custody_mode TEXT NOT NULL DEFAULT 'FIDESIGN_GCS',
    gcs_bucket_name TEXT,
    template_key TEXT NOT NULL DEFAULT 'CONTRATOS',
    folder_levels_json JSONB NOT NULL DEFAULT '["Contratos", "{año}", "{tipo_documento}"]'::jsonb,
    external_root_id TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vault_folders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    parent_id UUID REFERENCES vault_folders(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    full_path TEXT NOT NULL,
    created_by UUID REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, full_path)
);

CREATE TABLE IF NOT EXISTS vault_files (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    folder_id UUID NOT NULL REFERENCES vault_folders(id) ON DELETE CASCADE,
    document_id UUID REFERENCES documents(id) ON DELETE SET NULL,
    filename TEXT NOT NULL,
    storage_key TEXT NOT NULL,
    dek_encrypted_b64 TEXT,
    sha256_hex TEXT NOT NULL,
    size_bytes BIGINT NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    deleted_at TIMESTAMPTZ,
    deleted_by UUID REFERENCES users(id),
    purged_at TIMESTAMPTZ,
    created_by UUID REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vault_folder_acls (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    folder_id UUID REFERENCES vault_folders(id) ON DELETE CASCADE,
    role_preset TEXT NOT NULL DEFAULT 'VIEWER_AUDITOR',
    can_read BOOLEAN NOT NULL DEFAULT TRUE,
    can_write BOOLEAN NOT NULL DEFAULT FALSE,
    can_sign BOOLEAN NOT NULL DEFAULT FALSE,
    can_soft_delete BOOLEAN NOT NULL DEFAULT FALSE,
    can_purge BOOLEAN NOT NULL DEFAULT FALSE,
    granted_by UUID REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vault_access_audit (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    actor_user_id UUID REFERENCES users(id),
    action TEXT NOT NULL,
    target_ref TEXT NOT NULL,
    details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_vault_folders_tenant ON vault_folders(tenant_id, full_path);
CREATE INDEX IF NOT EXISTS idx_vault_files_folder ON vault_files(tenant_id, folder_id, status);
CREATE INDEX IF NOT EXISTS idx_vault_acls_user ON vault_folder_acls(tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_vault_audit_tenant ON vault_access_audit(tenant_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS vault_folder_schemas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    root_folder_id UUID NOT NULL REFERENCES vault_folders(id) ON DELETE CASCADE UNIQUE,
    template_key TEXT NOT NULL DEFAULT 'CUSTOM',
    levels_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    allow_extra_depth BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Flujos Multi-Firmante (ADR-003)
CREATE TABLE IF NOT EXISTS signing_workflows (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    created_by UUID REFERENCES users(id),
    title TEXT NOT NULL,
    document_type TEXT NOT NULL DEFAULT 'GENERAL',
    routing_mode TEXT NOT NULL DEFAULT 'SEQUENTIAL',
    placement_mode TEXT NOT NULL DEFAULT 'AUTO_GRID',
    status TEXT NOT NULL DEFAULT 'PENDING',
    target_vault_folder_id UUID REFERENCES vault_folders(id) ON DELETE SET NULL,
    original_sha256 TEXT NOT NULL,
    current_sha256 TEXT NOT NULL,
    current_storage_key TEXT NOT NULL,
    expires_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workflow_signers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workflow_id UUID NOT NULL REFERENCES signing_workflows(id) ON DELETE CASCADE,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    step_order INTEGER NOT NULL DEFAULT 1,
    group_rule TEXT NOT NULL DEFAULT 'ALL',
    signer_name TEXT NOT NULL,
    signer_email TEXT NOT NULL,
    expected_rfc TEXT,
    signature_method TEXT NOT NULL DEFAULT 'EFIRMA_SAT',
    token_hash TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'WAITING',
    box_json JSONB,
    otp_code_hash TEXT,
    otp_expires_at TIMESTAMPTZ,
    signature_image_b64 TEXT,
    signed_at TIMESTAMPTZ,
    decline_reason TEXT,
    verification_uuid UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workflows_tenant ON signing_workflows(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_workflow_signers_wf ON workflow_signers(workflow_id, step_order);
CREATE INDEX IF NOT EXISTS idx_workflow_signers_token ON workflow_signers(token_hash);

-- =============================================================================
-- SALDO PREPAGO Y CONTADOR DE FIRMAS POR TENANT (Wallet / Overage)
-- =============================================================================
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS credit_balance_mxn NUMERIC(12, 2) NOT NULL DEFAULT 0.00;
ALTER TABLE usage_counters ADD COLUMN IF NOT EXISTS signatures_count INT NOT NULL DEFAULT 0;
ALTER TABLE usage_counters ADD COLUMN IF NOT EXISTS paid_overage_count INT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS tenant_credit_ledger (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    entry_type          VARCHAR(24) NOT NULL, -- TOPUP | SIGNATURE_DEBIT | ADJUSTMENT
    amount_mxn          NUMERIC(12, 2) NOT NULL,
    unit_price_mxn      NUMERIC(10, 2),
    signatures_qty      INT NOT NULL DEFAULT 0,
    description         TEXT,
    created_by_user_id  UUID REFERENCES users(id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_credit_ledger_tenant ON tenant_credit_ledger(tenant_id, created_at DESC);

-- =============================================================================
-- MÓDULO DE APROBACIONES INTERNAS Y CA INTERNA (fidesign-approvals)
-- =============================================================================
ALTER TABLE usage_counters ADD COLUMN IF NOT EXISTS approvals_count INT NOT NULL DEFAULT 0;
ALTER TABLE usage_counters ADD COLUMN IF NOT EXISTS paid_overage_approvals_count INT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS tenant_internal_cas (
    tenant_id           UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    ca_cert_pem         TEXT NOT NULL,
    ca_key_enc_b64      TEXT NOT NULL,
    serial_hex          VARCHAR(128) NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS collaborator_certificates (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id             UUID REFERENCES users(id),
    email               VARCHAR(255) NOT NULL,
    full_name           VARCHAR(255) NOT NULL,
    cert_pem            TEXT NOT NULL,
    key_enc_b64         TEXT NOT NULL,
    serial_hex          VARCHAR(128) NOT NULL,
    fingerprint_sha256  VARCHAR(64) NOT NULL,
    valid_from          TIMESTAMPTZ NOT NULL,
    valid_to            TIMESTAMPTZ NOT NULL,
    revoked_at          TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_collab_certs_tenant_email ON collaborator_certificates(tenant_id, email);

CREATE TABLE IF NOT EXISTS internal_approvals (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    created_by_user_id  UUID REFERENCES users(id),
    title               TEXT NOT NULL,
    category            VARCHAR(64) NOT NULL DEFAULT 'GENERAL',
    external_ref        VARCHAR(128),
    payload_json        JSONB NOT NULL,
    payload_sha256      VARCHAR(64) NOT NULL,
    status              VARCHAR(24) NOT NULL DEFAULT 'IN_PROGRESS', -- IN_PROGRESS | APPROVED | REJECTED | EXPIRED
    callback_url        TEXT,
    expires_at          TIMESTAMPTZ,
    completed_at        TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_approvals_tenant ON internal_approvals(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS internal_approval_steps (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    approval_id         UUID NOT NULL REFERENCES internal_approvals(id) ON DELETE CASCADE,
    step_order          INT NOT NULL,
    group_rule          VARCHAR(16) NOT NULL DEFAULT 'ALL', -- ALL | ANY_ONE
    approver_user_id    UUID REFERENCES users(id),
    approver_name       VARCHAR(255) NOT NULL,
    approver_email      VARCHAR(255) NOT NULL,
    auth_method         VARCHAR(32) NOT NULL DEFAULT 'INTERNAL_CA', -- INTERNAL_CA | EFIRMA_SAT
    status              VARCHAR(24) NOT NULL DEFAULT 'WAITING', -- WAITING | PENDING | APPROVED | REJECTED | SKIPPED
    token_hash          VARCHAR(64) UNIQUE NOT NULL,
    signature_b64       TEXT,
    cert_fingerprint    VARCHAR(64),
    decision_comment    TEXT,
    decided_at          TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_approval_steps_token ON internal_approval_steps(token_hash);

-- Evidencia técnica en firmantes de flujo (IP, User-Agent y riesgo declarado)
ALTER TABLE workflow_signers ADD COLUMN IF NOT EXISTS signer_ip VARCHAR(64);
ALTER TABLE workflow_signers ADD COLUMN IF NOT EXISTS signer_user_agent TEXT;
ALTER TABLE workflow_signers ADD COLUMN IF NOT EXISTS signer_phone VARCHAR(32);
ALTER TABLE workflow_signers ADD COLUMN IF NOT EXISTS otp_channel VARCHAR(16) NOT NULL DEFAULT 'EMAIL';
ALTER TABLE workflow_signers ADD COLUMN IF NOT EXISTS otp_provider_message_id VARCHAR(128);
ALTER TABLE signing_workflows ADD COLUMN IF NOT EXISTS risk_level VARCHAR(16) NOT NULL DEFAULT 'MEDIO';
ALTER TABLE signing_workflows ADD COLUMN IF NOT EXISTS message TEXT;
ALTER TABLE workflow_signers ADD COLUMN IF NOT EXISTS send_copy_on_complete BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE workflow_signers ADD COLUMN IF NOT EXISTS token_enc TEXT;
ALTER TABLE workflow_signers ADD COLUMN IF NOT EXISTS otp_attempts INTEGER NOT NULL DEFAULT 0;

-- Política de custodia y retención automática LFPDPPP
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS storage_custody_mode VARCHAR(24) NOT NULL DEFAULT 'FIDESIGN_GCS';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS kyc_retention_days INTEGER NOT NULL DEFAULT 90;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS purged_at TIMESTAMPTZ;
ALTER TABLE signing_workflows ADD COLUMN IF NOT EXISTS purged_at TIMESTAMPTZ;

-- Notificaciones in-app y preferencias por usuario
CREATE TABLE IF NOT EXISTS user_notification_preferences (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    disable_all_external BOOLEAN NOT NULL DEFAULT FALSE,
    email_on_completed BOOLEAN NOT NULL DEFAULT TRUE,
    email_on_declined BOOLEAN NOT NULL DEFAULT TRUE,
    email_on_name_adjusted BOOLEAN NOT NULL DEFAULT TRUE,
    mobile_on_completed_channel VARCHAR(16) NOT NULL DEFAULT 'NONE',
    notify_phone VARCHAR(32),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    event_type VARCHAR(48) NOT NULL,
    title VARCHAR(200) NOT NULL,
    body TEXT NOT NULL,
    link_url VARCHAR(255),
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_user_notifications_user_created
    ON user_notifications(user_id, created_at DESC);

-- Políticas de retención documental post-vencimiento, papelera y actas de borrado
ALTER TABLE documents ADD COLUMN IF NOT EXISTS doc_category VARCHAR(48) NOT NULL DEFAULT 'operativo_general';
ALTER TABLE documents ADD COLUMN IF NOT EXISTS document_expires_at TIMESTAMPTZ;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES users(id);

ALTER TABLE signing_workflows ADD COLUMN IF NOT EXISTS doc_category VARCHAR(48) NOT NULL DEFAULT 'operativo_general';
ALTER TABLE signing_workflows ADD COLUMN IF NOT EXISTS document_expires_at TIMESTAMPTZ;
ALTER TABLE signing_workflows ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

ALTER TABLE vault_files ADD COLUMN IF NOT EXISTS doc_category VARCHAR(48) NOT NULL DEFAULT 'operativo_general';
ALTER TABLE vault_files ADD COLUMN IF NOT EXISTS document_expires_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS tenant_retention_policies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    doc_category VARCHAR(48) NOT NULL,
    retention_after_expiry_days INTEGER, -- NULL = Indefinida, 0 = Efímero post-vencimiento
    auto_action VARCHAR(24) NOT NULL DEFAULT 'MOVE_TO_TRASH', -- MOVE_TO_TRASH | AUTO_PURGE
    updated_by UUID REFERENCES users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, doc_category)
);

CREATE TABLE IF NOT EXISTS trash_challenges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    scope VARCHAR(24) NOT NULL, -- 'documents' | 'vault'
    challenge_word VARCHAR(32) NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS deletion_certificates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    folio VARCHAR(64) NOT NULL UNIQUE,
    scope VARCHAR(24) NOT NULL, -- 'documents' | 'vault' | 'auto_purge'
    actor_user_id UUID,
    actor_email TEXT,
    deletion_method TEXT NOT NULL,
    standard_reference TEXT NOT NULL,
    challenge_word VARCHAR(32),
    total_files INTEGER NOT NULL DEFAULT 0,
    total_bytes BIGINT NOT NULL DEFAULT 0,
    files_summary_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    certificate_sha256 VARCHAR(64) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_deletion_certificates_tenant
    ON deletion_certificates(tenant_id, created_at DESC);

-- Evidencia KYC propia (Opción A: INE / Licencia / Pasaporte + Selfie) con purga automática LFPDPPP
CREATE TABLE IF NOT EXISTS signer_kyc_evidences (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    workflow_id UUID NOT NULL REFERENCES signing_workflows(id) ON DELETE CASCADE,
    signer_id UUID NOT NULL UNIQUE REFERENCES workflow_signers(id) ON DELETE CASCADE,
    id_type VARCHAR(32) NOT NULL, -- 'INE' | 'LICENCIA' | 'PASAPORTE'
    id_front_storage_key TEXT,
    id_back_storage_key TEXT,
    selfie_storage_key TEXT,
    id_front_sha256 VARCHAR(64) NOT NULL,
    id_back_sha256 VARCHAR(64),
    selfie_sha256 VARCHAR(64) NOT NULL,
    liveness_challenge VARCHAR(64) NOT NULL DEFAULT 'CAPTURA_EN_VIVO',
    signer_ip VARCHAR(64),
    signer_user_agent TEXT,
    purged_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_signer_kyc_workflow ON signer_kyc_evidences(workflow_id);

-- Calidad con la que firma cada participante (ej. Representante Legal, Arrendatario, Testigo)
ALTER TABLE workflow_signers ADD COLUMN IF NOT EXISTS signer_capacity VARCHAR(120);
ALTER TABLE workflow_signers ADD COLUMN IF NOT EXISTS invite_to_register BOOLEAN NOT NULL DEFAULT FALSE;

-- Bloqueo Art. 26 LFPDPPP y supresión definitiva de titulares
ALTER TABLE users ADD COLUMN IF NOT EXISTS lfpdppp_blocked_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS erased_at TIMESTAMPTZ;

-- Modo de eliminación (AUTO vs MANUAL_ALERTS) y cuota de almacenamiento GCS por tenant
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS deletion_mode VARCHAR(24) NOT NULL DEFAULT 'AUTO';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS extra_storage_gb INTEGER NOT NULL DEFAULT 0;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS size_bytes BIGINT NOT NULL DEFAULT 0;

-- Verificación de identidad de usuarios y directorio de contactos externos por tenant
ALTER TABLE users ADD COLUMN IF NOT EXISTS identity_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS invited_by UUID REFERENCES users(id);

CREATE TABLE IF NOT EXISTS tenant_external_contacts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone VARCHAR(32),
    expected_rfc VARCHAR(20),
    default_capacity VARCHAR(120),
    identity_status VARCHAR(32) NOT NULL DEFAULT 'PENDING_VERIFICATION',
    created_by UUID REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, email)
);
CREATE INDEX IF NOT EXISTS idx_tenant_ext_contacts_tenant ON tenant_external_contacts(tenant_id, created_at DESC);

-- Solicitudes y emisión de Dictámenes Técnicos Criptográficos Formales (Nivel 2)
CREATE TABLE IF NOT EXISTS technical_opinions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    folio VARCHAR(48) NOT NULL UNIQUE,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    verification_uuid UUID NOT NULL,
    requested_by UUID REFERENCES users(id),
    requester_email TEXT NOT NULL,
    reason VARCHAR(64) NOT NULL,
    recipient_name TEXT NOT NULL,
    reference_number VARCHAR(120),
    disclaimer_accepted BOOLEAN NOT NULL DEFAULT TRUE,
    status VARCHAR(24) NOT NULL DEFAULT 'PENDING_REVIEW', -- PENDING_REVIEW | ISSUED | REJECTED
    admin_notes TEXT,
    reviewed_by UUID REFERENCES users(id),
    reviewed_at TIMESTAMPTZ,
    report_sha256 VARCHAR(64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_technical_opinions_uuid ON technical_opinions(verification_uuid, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_technical_opinions_status ON technical_opinions(status, created_at DESC);

-- Homologación de contactos externos y migración de trazos de firma a Storage
ALTER TABLE tenant_external_contacts ADD COLUMN IF NOT EXISTS rfc VARCHAR(20);
ALTER TABLE tenant_external_contacts ADD COLUMN IF NOT EXISTS default_quality VARCHAR(120);
ALTER TABLE tenant_external_contacts ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE tenant_external_contacts ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE workflow_signers ADD COLUMN IF NOT EXISTS signature_image_key TEXT;
ALTER TABLE workflow_signers ADD COLUMN IF NOT EXISTS signature_image_sha256 VARCHAR(64);

-- Bitácora híbrida de auditoría de seguridad (Hot 30d en Postgres -> Cold WORM .jsonl.gz en GCS)
CREATE TABLE IF NOT EXISTS security_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scope VARCHAR(16) NOT NULL DEFAULT 'TENANT', -- 'TENANT' | 'PLATFORM'
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    actor_user_id UUID,
    actor_email TEXT,
    actor_role VARCHAR(32),
    action VARCHAR(80) NOT NULL,
    target_type VARCHAR(48),
    target_id TEXT,
    ip_address VARCHAR(64),
    user_agent TEXT,
    metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    prev_event_hash VARCHAR(64) NOT NULL,
    event_hash VARCHAR(64) NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sec_audit_tenant_time
    ON security_audit_logs(tenant_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_sec_audit_scope_time
    ON security_audit_logs(scope, occurred_at DESC);

CREATE TABLE IF NOT EXISTS audit_log_batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scope VARCHAR(16) NOT NULL DEFAULT 'TENANT',
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    batch_date DATE NOT NULL,
    gcs_object_key TEXT NOT NULL UNIQUE,
    event_count INTEGER NOT NULL DEFAULT 0,
    compressed_bytes BIGINT NOT NULL DEFAULT 0,
    first_event_hash VARCHAR(64) NOT NULL,
    last_event_hash VARCHAR(64) NOT NULL,
    batch_sha256 VARCHAR(64) NOT NULL,
    first_event_at TIMESTAMPTZ NOT NULL,
    last_event_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_batches_tenant_date
    ON audit_log_batches(tenant_id, batch_date DESC);
