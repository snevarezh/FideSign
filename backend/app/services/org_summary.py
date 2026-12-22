"""Servicio compartido de perfilamiento de organizaciones (3 preguntas) y ficha ejecutiva."""

from __future__ import annotations

from typing import Any

from app.services.plans import PLAN_CATALOG, get_plan_definition, get_tenant_storage_usage, topup_tenant_credits
from app.services.rbac import TENANT_ROLES, normalize_role


def resolve_org_preset(
    *,
    size_tier: str = "PYME",
    industry: str = "GENERAL",
    custody_preference: str = "FIDESIGN_GCS",
) -> dict[str, Any]:
    """Calcula la configuración sugerida a partir de 3 preguntas de perfilamiento."""
    size = size_tier.strip().upper()
    ind = industry.strip().upper()
    custody = "CLIENT_OWN_REPO" if custody_preference.strip().upper() == "CLIENT_OWN_REPO" else "FIDESIGN_GCS"

    if size == "SOLO":
        plan = "free"
        recommended_roles = ["OWNER"]
    elif size == "ENTERPRISE":
        plan = "enterprise"
        recommended_roles = ["OWNER", "ADMIN", "REPO_MANAGER", "OPERATOR_SENDER", "SIGNER_INTERNAL", "AUDITOR_VIEWER"]
    else:
        plan = "pro"
        recommended_roles = ["OWNER", "ADMIN", "OPERATOR_SENDER", "SIGNER_INTERNAL"]

    # Valores por industria
    if ind == "FINTECH_REAL_ESTATE":
        retention_days = 1825  # 5 años post-vencimiento
        deletion_mode = "MANUAL_ALERTS"
        kyc_retention_days = 180
        vault_template = "CREDITO_INMOBILIARIO"
        sig_method = "EFIRMA_SAT o OTP + INE/Selfie"
    elif ind == "HR_LEGAL":
        retention_days = 730  # 2 años base (LFT / corporativo)
        deletion_mode = "MANUAL_ALERTS"
        kyc_retention_days = 90
        vault_template = "EXPEDIENTES_RH_LEGAL"
        sig_method = "EFIRMA_SAT"
    elif ind == "HEALTH_TECH":
        retention_days = 365
        deletion_mode = "AUTO"
        kyc_retention_days = 30
        vault_template = "CONTRATOS_TECH"
        sig_method = "OTP + INE/Selfie"
    else:
        retention_days = 1095  # 3 años
        deletion_mode = "AUTO"
        kyc_retention_days = 90
        vault_template = "CONTRATOS"
        sig_method = "EFIRMA_SAT / OTP"

    if custody == "CLIENT_OWN_REPO":
        kyc_retention_days = 0
        deletion_mode = "AUTO"

    return {
        "size_tier": size,
        "industry": ind,
        "plan": plan,
        "storage_custody_mode": custody,
        "deletion_mode": deletion_mode,
        "retention_days": retention_days,
        "kyc_retention_days": kyc_retention_days,
        "vault_template_key": vault_template,
        "recommended_signature_method": sig_method,
        "recommended_roles": recommended_roles,
    }


async def create_organization_with_preset(
    conn: Any,
    *,
    name: str,
    rfc: str | None = None,
    size_tier: str = "PYME",
    industry: str = "GENERAL",
    custody_preference: str = "FIDESIGN_GCS",
    plan_override: str | None = None,
    deletion_mode_override: str | None = None,
    retention_days_override: int | None = None,
    kyc_retention_days_override: int | None = None,
    initial_credit_mxn: float = 0.0,
    actor_user_id: str | None = None,
) -> dict[str, Any]:
    """Crea un tenant independiente aplicando el perfilamiento y opcionalmente abona saldo."""
    preset = resolve_org_preset(
        size_tier=size_tier,
        industry=industry,
        custody_preference=custody_preference,
    )
    plan = (plan_override or preset["plan"]).strip().lower()
    if plan not in PLAN_CATALOG:
        raise ValueError(f"Plan inválido: {plan}")

    custody = preset["storage_custody_mode"]
    deletion_mode = (deletion_mode_override or preset["deletion_mode"]).strip().upper()
    if deletion_mode not in ("AUTO", "MANUAL_ALERTS"):
        deletion_mode = preset["deletion_mode"]
    retention_days = retention_days_override if retention_days_override is not None else preset["retention_days"]
    kyc_days = kyc_retention_days_override if kyc_retention_days_override is not None else preset["kyc_retention_days"]

    cur = await conn.execute(
        """
        INSERT INTO tenants (
            name, rfc, plan, retention_days,
            storage_custody_mode, deletion_mode, kyc_retention_days
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s)
        RETURNING id::text, name, rfc, plan, retention_days,
                  storage_custody_mode, deletion_mode, kyc_retention_days, created_at
        """,
        (
            name.strip(),
            (rfc or "").strip().upper() or None,
            plan,
            retention_days,
            custody,
            deletion_mode,
            kyc_days,
        ),
    )
    row = await cur.fetchone()
    tenant_id = row[0]

    await conn.execute(
        """
        INSERT INTO vault_configs (tenant_id, custody_mode, template_key)
        VALUES (%s::uuid, %s, %s)
        ON CONFLICT (tenant_id) DO NOTHING
        """,
        (tenant_id, custody, preset["vault_template_key"]),
    )

    balance = 0.0
    if initial_credit_mxn and initial_credit_mxn > 0:
        await conn.commit()
        balance = await topup_tenant_credits(
            tenant_id=tenant_id,
            amount_mxn=float(initial_credit_mxn),
            actor_user_id=actor_user_id,
            description="Saldo inicial al crear organización",
        )
    else:
        await conn.commit()

    return {
        "tenant_id": tenant_id,
        "name": row[1],
        "rfc": row[2],
        "plan": row[3],
        "retention_days": row[4],
        "storage_custody_mode": row[5],
        "deletion_mode": row[6],
        "kyc_retention_days": row[7],
        "credit_balance_mxn": balance,
        "preset_applied": preset,
        "created_at": row[8].isoformat() if row[8] else None,
    }


async def get_organization_summary(conn: Any, *, tenant_id: str) -> dict[str, Any] | None:
    """Construye la ficha ejecutiva completa de una organización (SuperAdmin y Admin de empresa)."""
    cur_t = await conn.execute(
        """
        SELECT id::text, name, rfc, plan, retention_days,
               storage_custody_mode, deletion_mode, kyc_retention_days,
               COALESCE(credit_balance_mxn, 0), COALESCE(extra_storage_gb, 0),
               created_at
        FROM tenants
        WHERE id = %s::uuid
        LIMIT 1
        """,
        (tenant_id,),
    )
    t_row = await cur_t.fetchone()
    if t_row is None:
        return None

    plan_code = t_row[3]
    plan_def = get_plan_definition(plan_code, is_superadmin=False)
    extra_gb = int(t_row[9] or 0)

    # 1. Usuarios por rol y estado de identidad
    cur_u = await conn.execute(
        """
        SELECT role, is_active, identity_verified, lfpdppp_blocked_at, erased_at
        FROM users
        WHERE tenant_id = %s::uuid
        """,
        (tenant_id,),
    )
    role_counts: dict[str, int] = {r: 0 for r in TENANT_ROLES}
    total_users = 0
    active_users = 0
    verified_users = 0
    pending_users = 0
    blocked_users = 0
    erased_users = 0

    for u_role, is_active, id_verified, blocked_at, erased_at in await cur_u.fetchall():
        total_users += 1
        if erased_at is not None:
            erased_users += 1
            continue
        if blocked_at is not None:
            blocked_users += 1
        if is_active:
            active_users += 1
        if id_verified:
            verified_users += 1
        elif is_active:
            pending_users += 1
        norm = normalize_role(u_role)
        role_counts[norm] = role_counts.get(norm, 0) + 1

    cur_ext = await conn.execute(
        "SELECT COUNT(*) FROM tenant_external_contacts WHERE tenant_id = %s::uuid",
        (tenant_id,),
    )
    external_contacts_count = int((await cur_ext.fetchone())[0] or 0)

    # 2. Volumen documental y flujos
    cur_wf = await conn.execute(
        """
        SELECT
            COUNT(*) FILTER (WHERE status = 'COMPLETED') AS completed_total,
            COUNT(*) FILTER (WHERE status = 'COMPLETED' AND completed_at >= date_trunc('month', NOW())) AS completed_month,
            COUNT(*) FILTER (WHERE status IN ('PENDING', 'IN_PROGRESS', 'WAITING')) AS in_progress,
            COUNT(*) FILTER (WHERE status IN ('CANCELED', 'DECLINED')) AS canceled_declined
        FROM signing_workflows
        WHERE tenant_id = %s::uuid AND purged_at IS NULL
        """,
        (tenant_id,),
    )
    wf_r = await cur_wf.fetchone()

    cur_docs = await conn.execute(
        """
        SELECT
            COUNT(*) FILTER (WHERE status = 'SIGNED' AND deleted_at IS NULL AND purged_at IS NULL) AS single_signed,
            COUNT(*) FILTER (WHERE deleted_at IS NOT NULL AND purged_at IS NULL) AS in_trash
        FROM documents
        WHERE tenant_id = %s::uuid
        """,
        (tenant_id,),
    )
    doc_r = await cur_docs.fetchone()

    cur_usage = await conn.execute(
        """
        SELECT COALESCE(signatures_count, 0), COALESCE(approvals_count, 0)
        FROM usage_counters
        WHERE tenant_id = %s::uuid AND period_ym = to_char(NOW(), 'YYYY-MM')
        LIMIT 1
        """,
        (tenant_id,),
    )
    u_cnt_row = await cur_usage.fetchone()
    sigs_month = int(u_cnt_row[0]) if u_cnt_row else 0
    approvals_month = int(u_cnt_row[1]) if u_cnt_row else 0

    # 3. Saldo prepago (disponible vs consumido)
    cur_ledger = await conn.execute(
        """
        SELECT
            COALESCE(SUM(ABS(amount_mxn)) FILTER (WHERE entry_type = 'SIGNATURE_DEBIT' AND created_at >= date_trunc('month', NOW())), 0),
            COALESCE(SUM(ABS(amount_mxn)) FILTER (WHERE entry_type = 'SIGNATURE_DEBIT'), 0),
            COALESCE(SUM(amount_mxn) FILTER (WHERE entry_type = 'TOPUP'), 0)
        FROM tenant_credit_ledger
        WHERE tenant_id = %s::uuid
        """,
        (tenant_id,),
    )
    led_r = await cur_ledger.fetchone()

    # 4. Cuota de repositorio y almacenamiento
    storage_usage = await get_tenant_storage_usage(
        conn,
        tenant_id=tenant_id,
        plan_code=plan_code,
        is_superadmin=False,
        extra_storage_gb=extra_gb,
    )
    cur_vault = await conn.execute(
        """
        SELECT
            (SELECT COUNT(*) FROM vault_files WHERE tenant_id = %s::uuid AND status = 'ACTIVE'),
            (SELECT COUNT(*) FROM vault_folders WHERE tenant_id = %s::uuid)
        """,
        (tenant_id, tenant_id),
    )
    v_r = await cur_vault.fetchone()

    # 5. Indicadores de cumplimiento KYC, Actas y API
    cur_comp = await conn.execute(
        """
        SELECT
            (SELECT COUNT(*) FROM signer_kyc_evidences WHERE tenant_id = %s::uuid AND purged_at IS NULL),
            (SELECT COUNT(*) FROM deletion_certificates WHERE tenant_id = %s::uuid),
            (SELECT COUNT(*) FROM api_keys WHERE tenant_id = %s::uuid AND is_active = TRUE)
        """,
        (tenant_id, tenant_id, tenant_id),
    )
    c_r = await cur_comp.fetchone()

    quota_mb = storage_usage.get("quota_mb")
    used_mb = float(storage_usage.get("used_mb") or 0.0)
    storage_pct = round((used_mb / float(quota_mb)) * 100, 1) if quota_mb and float(quota_mb) > 0 else 0.0

    sig_quota = plan_def.max_signatures_per_month
    sig_pct = round((sigs_month / sig_quota) * 100, 1) if sig_quota > 0 else 0.0

    alerts: list[str] = []
    if sig_quota > 0 and sig_pct >= 80:
        alerts.append(f"Consumo de firmas al {sig_pct}% de la cuota mensual.")
    if quota_mb and storage_pct >= 80:
        alerts.append(f"Repositorio al {storage_pct}% de su capacidad contratada.")
    if plan_code == "pro" and sigs_month >= 500:
        alerts.append("Volumen superior a 500 firmas/mes: candidato a plan Enterprise.")

    return {
        "tenant": {
            "tenant_id": t_row[0],
            "name": t_row[1],
            "rfc": t_row[2],
            "plan": plan_code,
            "retention_days": t_row[4],
            "storage_custody_mode": t_row[5],
            "deletion_mode": t_row[6],
            "kyc_retention_days": t_row[7],
            "created_at": t_row[10].isoformat() if t_row[10] else None,
        },
        "users": {
            "total": total_users,
            "active": active_users,
            "verified": verified_users,
            "pending_verification": pending_users,
            "blocked_lfpdppp": blocked_users,
            "erased": erased_users,
            "by_role": role_counts,
            "external_contacts": external_contacts_count,
        },
        "documents": {
            "signed_completed": int(wf_r[0] or 0) + int(doc_r[0] or 0),
            "signed_this_month": int(wf_r[1] or 0),
            "in_progress": int(wf_r[2] or 0),
            "canceled_or_declined": int(wf_r[3] or 0),
            "in_trash": int(doc_r[1] or 0),
            "signatures_this_month": sigs_month,
            "signatures_quota": sig_quota,
            "signatures_pct": sig_pct,
            "approvals_this_month": approvals_month,
        },
        "credits": {
            "available_mxn": round(float(t_row[8] or 0), 2),
            "used_this_month_mxn": round(float(led_r[0] or 0), 2),
            "used_total_mxn": round(float(led_r[1] or 0), 2),
            "topup_total_mxn": round(float(led_r[2] or 0), 2),
        },
        "storage": {
            **storage_usage,
            "storage_pct": storage_pct,
            "vault_active_files": int(v_r[0] or 0),
            "vault_folders": int(v_r[1] or 0),
        },
        "compliance": {
            "active_kyc_evidences": int(c_r[0] or 0),
            "deletion_certificates": int(c_r[1] or 0),
            "active_api_keys": int(c_r[2] or 0),
        },
        "alerts": alerts,
    }
