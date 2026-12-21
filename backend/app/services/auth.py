"""Authentication and tenant resolution service for fidesign-iam."""

from __future__ import annotations

import hashlib
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import Cookie, Depends, Header, HTTPException, status

from app.core.config import Settings, get_settings
from app.db.database import get_db_pool
from app.services.audit_logs import record_security_event

SESSION_COOKIE_NAME = "fidesign_session"


@dataclass
class AuthenticatedActor:
    """Identidad autenticada (usuario web por JWT o sistema B2B por API Key)."""

    user_id: str
    tenant_id: str
    email: str
    full_name: str | None
    role: str
    tenant_name: str
    plan: str
    retention_days: int | None


def hash_secret(raw_value: str) -> str:
    """Calcula SHA-256 hexadecimal para almacenar tokens o API Keys sin texto plano."""
    return hashlib.sha256(raw_value.encode("utf-8")).hexdigest()


def create_session_jwt(actor: AuthenticatedActor, settings: Settings) -> str:
    """Emite un JWT firmado HS256 para sesión web."""
    now = datetime.now(timezone.utc)
    payload = {
        "sub": actor.user_id,
        "tenant_id": actor.tenant_id,
        "email": actor.email,
        "role": actor.role,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=settings.jwt_expire_hours)).timestamp()),
    }
    return jwt.encode(payload, settings.jwt_secret_key, algorithm="HS256")


def decode_session_jwt(token: str, settings: Settings) -> dict | None:
    """Decodifica y valida un JWT de sesión."""
    try:
        return jwt.decode(token, settings.jwt_secret_key, algorithms=["HS256"])
    except jwt.PyJWTError:
        return None


async def create_magic_link_token(email: str, settings: Settings) -> str:
    """Genera un token único de Magic Link y guarda su hash SHA-256 en Neon."""
    pool = get_db_pool()
    if pool is None:
        raise RuntimeError("Base de datos Neon no configurada.")

    norm_email = email.strip().lower()
    raw_token = secrets.token_urlsafe(32)
    token_hash = hash_secret(raw_token)
    expires_at = datetime.now(timezone.utc) + timedelta(
        minutes=settings.magic_link_ttl_minutes
    )

    async with pool.connection() as conn:
        await conn.execute(
            "DELETE FROM auth_magic_tokens WHERE expires_at < NOW()"
        )
        await conn.execute(
            """
            INSERT INTO auth_magic_tokens (email, token_hash, expires_at)
            VALUES (%s, %s, %s)
            """,
            (norm_email, token_hash, expires_at),
        )
        await conn.commit()

    return raw_token


async def consume_magic_link_token(raw_token: str) -> str | None:
    """Valida e invalida atómicamente un token de Magic Link. Retorna el email o None."""
    pool = get_db_pool()
    if pool is None:
        return None

    token_hash = hash_secret(raw_token)
    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            UPDATE auth_magic_tokens
            SET used_at = NOW()
            WHERE token_hash = %s
              AND used_at IS NULL
              AND expires_at >= NOW()
            RETURNING email
            """,
            (token_hash,),
        )
        row = await cur.fetchone()
        await conn.commit()
    return str(row[0]) if row else None


def _is_configured_superadmin(email: str, settings: Settings | None = None) -> bool:
    cfg = settings or get_settings()
    allowed = {item.strip().lower() for item in cfg.superadmin_emails if item.strip()}
    return email.strip().lower() in allowed


async def upsert_user_and_tenant(
    email: str,
    full_name: str | None = None,
    auth_provider: str = "MAGIC_LINK",
    tenant_name_override: str | None = None,
    rfc: str | None = None,
    plan: str = "free",
) -> AuthenticatedActor:
    """Obtiene o crea el usuario y su tenant propio en Neon."""
    pool = get_db_pool()
    if pool is None:
        raise RuntimeError("Base de datos Neon no configurada.")

    norm_email = email.strip().lower()
    is_super = _is_configured_superadmin(norm_email)
    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT
                u.id::text, u.tenant_id::text, u.email, u.full_name, u.role,
                t.name, t.plan, t.retention_days, u.is_active
            FROM users u
            JOIN tenants t ON t.id = u.tenant_id
            WHERE u.email = %s
            """,
            (norm_email,),
        )
        row = await cur.fetchone()

        if row is not None:
            if not bool(row[8]):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Tu cuenta ha sido deshabilitada por un administrador.",
                )
            effective_role = "SUPERADMIN" if is_super else row[4]
            await conn.execute(
                """
                UPDATE users
                SET last_login_at = NOW(),
                    identity_verified = TRUE,
                    full_name = COALESCE(full_name, %s),
                    role = %s
                WHERE id = %s
                """,
                (full_name, effective_role, row[0]),
            )
            await record_security_event(
                conn,
                action="USER_LOGIN",
                scope="TENANT",
                tenant_id=row[1],
                actor_user_id=row[0],
                actor_email=row[2],
                actor_role=effective_role,
                target_type="user",
                target_id=row[0],
                metadata={"auth_provider": auth_provider},
            )
            await conn.commit()
            return AuthenticatedActor(
                user_id=row[0],
                tenant_id=row[1],
                email=row[2],
                full_name=row[3] or full_name,
                role=effective_role,
                tenant_name=row[5],
                plan=row[6],
                retention_days=row[7],
            )

        tenant_name = (tenant_name_override or full_name or norm_email.split("@")[0]).strip()
        initial_plan = "enterprise" if is_super else (plan if plan in {"free", "pro", "enterprise"} else "free")
        initial_role = "SUPERADMIN" if is_super else "OWNER"
        cur_t = await conn.execute(
            """
            INSERT INTO tenants (name, rfc, plan, retention_days)
            VALUES (%s, %s, %s, 90)
            RETURNING id::text, name, plan, retention_days
            """,
            (tenant_name, rfc, initial_plan),
        )
        t_row = await cur_t.fetchone()
        tenant_id = t_row[0]

        cur_u = await conn.execute(
            """
            INSERT INTO users (tenant_id, email, full_name, role, auth_provider, identity_verified, last_login_at)
            VALUES (%s, %s, %s, %s, %s, TRUE, NOW())
            RETURNING id::text, role
            """,
            (tenant_id, norm_email, full_name, initial_role, auth_provider),
        )
        u_row = await cur_u.fetchone()
        await record_security_event(
            conn,
            action="USER_REGISTERED_AND_LOGIN",
            scope="TENANT",
            tenant_id=tenant_id,
            actor_user_id=u_row[0],
            actor_email=norm_email,
            actor_role=u_row[1],
            target_type="user",
            target_id=u_row[0],
            metadata={"auth_provider": auth_provider, "plan": initial_plan},
        )
        await conn.commit()

        return AuthenticatedActor(
            user_id=u_row[0],
            tenant_id=tenant_id,
            email=norm_email,
            full_name=full_name,
            role=u_row[1],
            tenant_name=t_row[1],
            plan=t_row[2],
            retention_days=t_row[3],
        )


async def _load_actor_by_user_id(user_id: str) -> AuthenticatedActor | None:
    pool = get_db_pool()
    if pool is None:
        return None
    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            SELECT
                u.id::text, u.tenant_id::text, u.email, u.full_name, u.role,
                t.name, t.plan, t.retention_days
            FROM users u
            JOIN tenants t ON t.id = u.tenant_id
            WHERE u.id = %s
              AND u.is_active = TRUE
            """,
            (user_id,),
        )
        row = await cur.fetchone()
    if row is None:
        return None
    return AuthenticatedActor(
        user_id=row[0],
        tenant_id=row[1],
        email=row[2],
        full_name=row[3],
        role=row[4],
        tenant_name=row[5],
        plan=row[6],
        retention_days=row[7],
    )


async def _load_actor_by_api_key(raw_key: str) -> AuthenticatedActor | None:
    pool = get_db_pool()
    if pool is None:
        return None
    key_hash = hash_secret(raw_key)
    async with pool.connection() as conn:
        cur = await conn.execute(
            """
            UPDATE api_keys ak
            SET last_used_at = NOW()
            FROM tenants t
            WHERE ak.tenant_id = t.id
              AND ak.key_hash = %s
              AND ak.is_active = TRUE
            RETURNING ak.id::text, t.id::text, t.name, t.plan, t.retention_days
            """,
            (key_hash,),
        )
        row = await cur.fetchone()
        await conn.commit()
    if row is None:
        return None
    return AuthenticatedActor(
        user_id=f"apikey:{row[0]}",
        tenant_id=row[1],
        email="api@fidesign.mx",
        full_name=row[2],
        role="API_KEY",
        tenant_name=row[2],
        plan=row[3],
        retention_days=row[4],
    )


async def get_optional_user(
    fidesign_session: str | None = Cookie(default=None),
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
) -> AuthenticatedActor | None:
    """Resuelve el actor autenticado si existe sesión JWT o API Key; si no, retorna None."""
    if x_api_key:
        actor = await _load_actor_by_api_key(x_api_key.strip())
        if actor:
            return actor

    token = fidesign_session
    if not token and authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()

    if not token:
        return None

    payload = decode_session_jwt(token, settings)
    if not payload or "sub" not in payload:
        return None

    return await _load_actor_by_user_id(str(payload["sub"]))


async def get_current_user(
    actor: AuthenticatedActor | None = Depends(get_optional_user),
) -> AuthenticatedActor:
    """Exige usuario o API Key autenticada (HTTP 401 si no)."""
    if actor is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sesión no válida o expirada. Inicia sesión nuevamente.",
        )
    return actor


async def require_superadmin(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> AuthenticatedActor:
    """Exige rol SUPERADMIN (Administrador de FideSign sin restricciones)."""
    if actor.role != "SUPERADMIN":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Acceso restringido al Administrador de FideSign.",
        )
    return actor
