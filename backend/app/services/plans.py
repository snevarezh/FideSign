"""Plan definitions, feature entitlements, and monthly quota enforcement."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from fastapi import HTTPException, status

from app.db.database import get_db_pool


@dataclass(frozen=True)
class PlanDefinition:
    """Definición comercial y técnica de un plan de FideSign."""

    code: str
    display_name: str
    max_signatures_per_month: int  # -1 = ilimitado
    max_verifications_per_month: int  # -1 = ilimitado
    max_stored_documents: int  # -1 = ilimitado
    max_internal_approvals_per_month: int  # -1 = ilimitado
    overage_price_mxn: float
    overage_approval_price_mxn: float
    features: dict[str, bool]


PLAN_CATALOG: dict[str, PlanDefinition] = {
    "free": PlanDefinition(
        code="free",
        display_name="Free / Sandbox",
        max_signatures_per_month=5,
        max_verifications_per_month=-1,
        max_stored_documents=15,
        max_internal_approvals_per_month=50,
        overage_price_mxn=35.0,
        overage_approval_price_mxn=1.50,
        features={
            "api_keys": False,
            "custom_retention": False,
            "webhooks": False,
            "multi_signer": False,
            "intake_ai": False,
            "nom151_tsa": False,
            "vault_access": False,
        },
    ),
    "pro": PlanDefinition(
        code="pro",
        display_name="Pro (PyME & Developer)",
        max_signatures_per_month=100,
        max_verifications_per_month=-1,
        max_stored_documents=500,
        max_internal_approvals_per_month=1500,
        overage_price_mxn=18.0,
        overage_approval_price_mxn=0.50,
        features={
            "api_keys": True,
            "custom_retention": True,
            "webhooks": True,
            "multi_signer": True,
            "intake_ai": False,
            "nom151_tsa": False,
            "vault_access": False,
        },
    ),
    "enterprise": PlanDefinition(
        code="enterprise",
        display_name="Enterprise (500+ firmas/mes)",
        max_signatures_per_month=500,
        max_verifications_per_month=-1,
        max_stored_documents=-1,
        max_internal_approvals_per_month=-1,
        overage_price_mxn=10.0,
        overage_approval_price_mxn=0.0,
        features={
            "api_keys": True,
            "custom_retention": True,
            "webhooks": True,
            "multi_signer": True,
            "intake_ai": True,
            "nom151_tsa": True,
            "vault_access": True,
        },
    ),
}


def get_plan_definition(plan_code: str, is_superadmin: bool = False) -> PlanDefinition:
    """Retorna la definición de plan (o acceso ilimitado si es SUPERADMIN)."""
    if is_superadmin:
        return PlanDefinition(
            code=plan_code or "enterprise",
            display_name="Administrador FideSign (Sin restricciones)",
            max_signatures_per_month=-1,
            max_verifications_per_month=-1,
            max_stored_documents=-1,
            max_internal_approvals_per_month=-1,
            overage_price_mxn=0.0,
            overage_approval_price_mxn=0.0,
            features={k: True for k in PLAN_CATALOG["enterprise"].features},
        )
    return PLAN_CATALOG.get((plan_code or "free").lower(), PLAN_CATALOG["free"])


def _current_period_ym() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m")


async def get_tenant_usage(tenant_id: str) -> dict[str, int | float]:
    """Calcula el consumo mensual del tenant (firmas, verificaciones, expedientes y saldo)."""
    pool = get_db_pool()
    if pool is None:
        return {
            "signatures_this_month": 0,
            "paid_overage_this_month": 0,
            "verifications_this_month": 0,
            "stored_documents": 0,
            "credit_balance_mxn": 0.0,
        }

    period_ym = _current_period_ym()
    async with pool.connection() as conn:
        cur_sig = await conn.execute(
            """
            SELECT COUNT(*)
            FROM signature_audits
            WHERE tenant_id = %s::uuid
              AND signed_at >= date_trunc('month', NOW())
            """,
            (tenant_id,),
        )
        audit_sig_count = int((await cur_sig.fetchone())[0])

        cur_docs = await conn.execute(
            """
            SELECT COUNT(*)
            FROM documents
            WHERE tenant_id = %s::uuid
              AND storage_path IS NOT NULL
            """,
            (tenant_id,),
        )
        stored_count = int((await cur_docs.fetchone())[0])

        cur_ver = await conn.execute(
            """
            SELECT verifications_count, signatures_count, paid_overage_count
            FROM usage_counters
            WHERE tenant_id = %s::uuid AND period_ym = %s
            """,
            (tenant_id, period_ym),
        )
        ver_row = await cur_ver.fetchone()
        ver_count = int(ver_row[0]) if ver_row else 0
        counter_sig_count = int(ver_row[1]) if ver_row and ver_row[1] is not None else 0
        paid_overage = int(ver_row[2]) if ver_row and ver_row[2] is not None else 0

        cur_bal = await conn.execute(
            "SELECT credit_balance_mxn FROM tenants WHERE id = %s::uuid",
            (tenant_id,),
        )
        bal_row = await cur_bal.fetchone()
        credit_balance = float(bal_row[0]) if bal_row and bal_row[0] is not None else 0.0

    return {
        "signatures_this_month": max(audit_sig_count, counter_sig_count),
        "paid_overage_this_month": paid_overage,
        "verifications_this_month": ver_count,
        "stored_documents": stored_count,
        "credit_balance_mxn": credit_balance,
    }


async def increment_verification_usage(tenant_id: str) -> None:
    """Incrementa el contador mensual de verificaciones del tenant."""
    pool = get_db_pool()
    if pool is None:
        return
    period_ym = _current_period_ym()
    async with pool.connection() as conn:
        await conn.execute(
            """
            INSERT INTO usage_counters (tenant_id, period_ym, verifications_count, updated_at)
            VALUES (%s::uuid, %s, 1, NOW())
            ON CONFLICT (tenant_id, period_ym)
            DO UPDATE SET
                verifications_count = usage_counters.verifications_count + 1,
                updated_at = NOW()
            """,
            (tenant_id, period_ym),
        )
        await conn.commit()


async def consume_signature_credit_or_quota(
    tenant_id: str,
    plan_code: str,
    role: str,
    retention_days: int | None = None,
    description: str = "Firma electrónica plasmada",
    charge: bool = True,
) -> dict[str, float | bool]:
    """Valida cuota mensual o saldo prepago por firma plasmada y descuenta si charge=True."""
    if role == "SUPERADMIN":
        return {"used_wallet": False, "charged_mxn": 0.0}

    plan = get_plan_definition(plan_code)
    usage = await get_tenant_usage(tenant_id)

    if (
        retention_days != 0
        and plan.max_stored_documents >= 0
        and int(usage["stored_documents"]) >= plan.max_stored_documents
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"Alcanzaste el límite de {plan.max_stored_documents} expedientes almacenados "
                f"de tu plan {plan.display_name}. Libera espacio o actualiza tu plan."
            ),
        )

    sigs_used = int(usage["signatures_this_month"])
    balance = float(usage["credit_balance_mxn"])
    needs_wallet = (
        plan.max_signatures_per_month >= 0 and sigs_used >= plan.max_signatures_per_month
    )

    if needs_wallet and balance < plan.overage_price_mxn:
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail=(
                "No es posible firmar el documento por falta de saldo en la aplicación. "
                f"Se agotaron las {plan.max_signatures_per_month} firmas mensuales del plan {plan.display_name} "
                f"y el saldo actual (${balance:.2f} MXN) es menor a la tarifa por firma adicional (${plan.overage_price_mxn:.2f} MXN)."
            ),
        )

    if not charge:
        return {"used_wallet": needs_wallet, "charged_mxn": plan.overage_price_mxn if needs_wallet else 0.0}

    pool = get_db_pool()
    if pool is None:
        return {"used_wallet": needs_wallet, "charged_mxn": 0.0}

    period_ym = _current_period_ym()
    async with pool.connection() as conn:
        if needs_wallet:
            cur_upd = await conn.execute(
                """
                UPDATE tenants
                SET credit_balance_mxn = credit_balance_mxn - %s
                WHERE id = %s::uuid AND credit_balance_mxn >= %s
                RETURNING credit_balance_mxn
                """,
                (plan.overage_price_mxn, tenant_id, plan.overage_price_mxn),
            )
            if await cur_upd.fetchone() is None:
                raise HTTPException(
                    status_code=status.HTTP_402_PAYMENT_REQUIRED,
                    detail="No es posible firmar el documento por falta de saldo en la aplicación.",
                )
            await conn.execute(
                """
                INSERT INTO tenant_credit_ledger
                    (tenant_id, entry_type, amount_mxn, unit_price_mxn, signatures_qty, description)
                VALUES (%s::uuid, 'SIGNATURE_DEBIT', %s, %s, 1, %s)
                """,
                (tenant_id, -plan.overage_price_mxn, plan.overage_price_mxn, description),
            )

        await conn.execute(
            """
            INSERT INTO usage_counters (tenant_id, period_ym, signatures_count, paid_overage_count, updated_at)
            VALUES (%s::uuid, %s, 1, %s, NOW())
            ON CONFLICT (tenant_id, period_ym)
            DO UPDATE SET
                signatures_count = GREATEST(usage_counters.signatures_count, %s) + 1,
                paid_overage_count = usage_counters.paid_overage_count + %s,
                updated_at = NOW()
            """,
            (
                tenant_id,
                period_ym,
                1 if needs_wallet else 0,
                sigs_used,
                1 if needs_wallet else 0,
            ),
        )
        await conn.commit()

    return {
        "used_wallet": needs_wallet,
        "charged_mxn": plan.overage_price_mxn if needs_wallet else 0.0,
    }


async def consume_approval_credit_or_quota(
    tenant_id: str,
    plan_code: str,
    role: str,
    description: str = "Aprobación interna con CA",
) -> dict[str, float | bool]:
    """Descuenta cuota mensual de aprobaciones internas (Free:50, Pro:1500, Enterprise:ilimitado) o saldo."""
    if role == "SUPERADMIN":
        return {"used_wallet": False, "charged_mxn": 0.0}

    plan = get_plan_definition(plan_code)
    if plan.max_internal_approvals_per_month < 0:
        return {"used_wallet": False, "charged_mxn": 0.0}

    pool = get_db_pool()
    if pool is None:
        return {"used_wallet": False, "charged_mxn": 0.0}

    period_ym = _current_period_ym()
    async with pool.connection() as conn:
        cur = await conn.execute(
            "SELECT approvals_count FROM usage_counters WHERE tenant_id = %s::uuid AND period_ym = %s",
            (tenant_id, period_ym),
        )
        row = await cur.fetchone()
        used = int(row[0]) if row and row[0] is not None else 0

        cur_bal = await conn.execute(
            "SELECT credit_balance_mxn FROM tenants WHERE id = %s::uuid",
            (tenant_id,),
        )
        bal_row = await cur_bal.fetchone()
        balance = float(bal_row[0]) if bal_row and bal_row[0] is not None else 0.0

        needs_wallet = used >= plan.max_internal_approvals_per_month
        if needs_wallet and balance < plan.overage_approval_price_mxn:
            raise HTTPException(
                status_code=status.HTTP_402_PAYMENT_REQUIRED,
                detail=(
                    "No es posible aprobar por falta de saldo en la aplicación. "
                    f"Se agotaron las {plan.max_internal_approvals_per_month} aprobaciones mensuales "
                    f"del plan {plan.display_name}."
                ),
            )

        if needs_wallet:
            await conn.execute(
                """
                UPDATE tenants SET credit_balance_mxn = credit_balance_mxn - %s
                WHERE id = %s::uuid AND credit_balance_mxn >= %s
                """,
                (plan.overage_approval_price_mxn, tenant_id, plan.overage_approval_price_mxn),
            )
            await conn.execute(
                """
                INSERT INTO tenant_credit_ledger
                    (tenant_id, entry_type, amount_mxn, unit_price_mxn, signatures_qty, description)
                VALUES (%s::uuid, 'SIGNATURE_DEBIT', %s, %s, 1, %s)
                """,
                (
                    tenant_id,
                    -plan.overage_approval_price_mxn,
                    plan.overage_approval_price_mxn,
                    description,
                ),
            )

        await conn.execute(
            """
            INSERT INTO usage_counters (tenant_id, period_ym, approvals_count, paid_overage_approvals_count, updated_at)
            VALUES (%s::uuid, %s, 1, %s, NOW())
            ON CONFLICT (tenant_id, period_ym)
            DO UPDATE SET
                approvals_count = usage_counters.approvals_count + 1,
                paid_overage_approvals_count = usage_counters.paid_overage_approvals_count + %s,
                updated_at = NOW()
            """,
            (tenant_id, period_ym, 1 if needs_wallet else 0, 1 if needs_wallet else 0),
        )
        await conn.commit()

    return {
        "used_wallet": needs_wallet,
        "charged_mxn": plan.overage_approval_price_mxn if needs_wallet else 0.0,
    }


async def topup_tenant_credits(
    tenant_id: str,
    amount_mxn: float,
    actor_user_id: str | None = None,
    description: str = "Recarga de saldo prepago",
) -> float:
    """Abona saldo en MXN al tenant y registra el movimiento en el ledger."""
    if amount_mxn <= 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El monto a abonar debe ser mayor a $0.00 MXN.",
        )
    pool = get_db_pool()
    if pool is None:
        return 0.0
    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            UPDATE tenants
            SET credit_balance_mxn = credit_balance_mxn + %s
            WHERE id = %s::uuid
            RETURNING credit_balance_mxn
            """,
            (amount_mxn, tenant_id),
        )
        row = await cur.fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Tenant no encontrado.")
        await conn.execute(
            """
            INSERT INTO tenant_credit_ledger
                (tenant_id, entry_type, amount_mxn, signatures_qty, description, created_by_user_id)
            VALUES (%s::uuid, 'TOPUP', %s, 0, %s, %s::uuid)
            """,
            (tenant_id, amount_mxn, description, actor_user_id),
        )
        await conn.commit()
        return float(row[0])


async def enforce_signature_quota(
    tenant_id: str,
    plan_code: str,
    role: str,
    retention_days: int | None,
) -> None:
    """Valida disponibilidad de cuota o saldo antes de iniciar el proceso de firma."""
    await consume_signature_credit_or_quota(
        tenant_id=tenant_id,
        plan_code=plan_code,
        role=role,
        retention_days=retention_days,
        charge=False,
    )


async def enforce_verification_quota(
    tenant_id: str,
    plan_code: str,
    role: str,
) -> None:
    """Valida que el tenant tenga cuota disponible para inspecciones API/panel."""
    if role == "SUPERADMIN":
        await increment_verification_usage(tenant_id)
        return

    plan = get_plan_definition(plan_code)
    usage = await get_tenant_usage(tenant_id)

    if (
        plan.max_verifications_per_month >= 0
        and usage["verifications_this_month"] >= plan.max_verifications_per_month
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"Alcanzaste el límite de {plan.max_verifications_per_month} verificaciones "
                f"mensuales de tu plan {plan.display_name}."
            ),
        )

    await increment_verification_usage(tenant_id)


def require_feature(plan_code: str, role: str, feature_key: str, label: str) -> None:
    """Exige que el plan tenga habilitada cierta funcionalidad (o rol SUPERADMIN)."""
    if role == "SUPERADMIN":
        return
    plan = get_plan_definition(plan_code)
    if not plan.features.get(feature_key, False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"La funcionalidad '{label}' no está incluida en tu plan {plan.display_name}. "
                "Actualiza a un plan Pro o Enterprise."
            ),
        )
