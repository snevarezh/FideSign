"""Authentication routes for fidesign-iam (Magic Link, Google OAuth, JWT session)."""

from __future__ import annotations

import secrets
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.responses import RedirectResponse

from app.core.config import Settings, get_settings
from app.schemas.iam import (
    MagicLinkRequest,
    MagicLinkRequestResponse,
    MagicLinkVerifyRequest,
    PlanEntitlementsResponse,
    RegisterUserRequest,
    UserSessionResponse,
)
from app.services.auth import (
    SESSION_COOKIE_NAME,
    AuthenticatedActor,
    consume_magic_link_token,
    create_magic_link_token,
    create_session_jwt,
    get_current_user,
    upsert_user_and_tenant,
)
from app.services.email import get_email_provider
from app.services.plans import get_plan_definition, get_tenant_usage

router = APIRouter(prefix="/v1/auth", tags=["auth"])


def _set_session_cookie(response: Response, token: str, settings: Settings) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        httponly=True,
        secure=(settings.app_env == "production"),
        samesite="lax",
        max_age=settings.jwt_expire_hours * 3600,
        domain=settings.cookie_domain or None,
        path="/",
    )


async def _actor_to_response(actor: AuthenticatedActor) -> UserSessionResponse:
    is_super = actor.role == "SUPERADMIN"
    plan_def = get_plan_definition(actor.plan, is_superadmin=is_super)
    usage = await get_tenant_usage(actor.tenant_id)
    return UserSessionResponse(
        user_id=actor.user_id,
        tenant_id=actor.tenant_id,
        email=actor.email,
        full_name=actor.full_name,
        role=actor.role,
        is_superadmin=is_super,
        tenant_name=actor.tenant_name,
        plan=actor.plan,
        retention_days=actor.retention_days,
        entitlements=PlanEntitlementsResponse(
            plan_code=plan_def.code,
            display_name=plan_def.display_name,
            max_signatures_per_month=plan_def.max_signatures_per_month,
            max_verifications_per_month=plan_def.max_verifications_per_month,
            max_stored_documents=plan_def.max_stored_documents,
            signatures_this_month=int(usage["signatures_this_month"]),
            verifications_this_month=int(usage["verifications_this_month"]),
            stored_documents=int(usage["stored_documents"]),
            credit_balance_mxn=float(usage["credit_balance_mxn"]),
            overage_price_mxn=float(plan_def.overage_price_mxn),
            paid_overage_this_month=int(usage["paid_overage_this_month"]),
            suggest_enterprise=bool(
                plan_def.code == "pro" and int(usage["signatures_this_month"]) >= 500
            ),
            features=plan_def.features,
        ),
    )


@router.post("/register", response_model=MagicLinkRequestResponse)
async def register_account(
    payload: RegisterUserRequest,
    settings: Settings = Depends(get_settings),
) -> MagicLinkRequestResponse:
    """Registra una cuenta y organización nuevas y envía Magic Link de activación."""
    email = payload.email.strip().lower()
    if "@" not in email or "." not in email.split("@")[-1]:
        raise HTTPException(status_code=400, detail="Correo electrónico inválido.")
    if not payload.full_name.strip() or not payload.tenant_name.strip():
        raise HTTPException(
            status_code=400,
            detail="El nombre completo y el nombre de la empresa u organización son obligatorios.",
        )

    await upsert_user_and_tenant(
        email=email,
        full_name=payload.full_name.strip(),
        auth_provider="MAGIC_LINK",
        tenant_name_override=payload.tenant_name.strip(),
        rfc=payload.rfc.strip().upper() if payload.rfc and payload.rfc.strip() else None,
        plan="free",
    )

    raw_token = await create_magic_link_token(email, settings)
    base_url = settings.frontend_base_url.rstrip("/")
    verify_url = f"{base_url}/auth/verify?token={raw_token}"

    email_provider = get_email_provider(settings)
    html_body = (
        f"<p>Hola {payload.full_name.strip()},</p>"
        f"<p>Tu cuenta para <strong>{payload.tenant_name.strip()}</strong> en <strong>FideSign</strong> está lista. "
        f"Haz clic en el siguiente enlace para activar tu sesión (expira en {settings.magic_link_ttl_minutes} minutos):</p>"
        f'<p><a href="{verify_url}">Activar cuenta y entrar a FideSign</a></p>'
    )
    await email_provider.send_email(
        to_email=email,
        subject="Activa tu cuenta en FideSign",
        html_body=html_body,
    )

    dev_url = (
        verify_url
        if settings.app_env == "development" and email_provider.provider_name == "console"
        else None
    )
    return MagicLinkRequestResponse(
        status="registered",
        message="Cuenta creada. Revisa tu correo para activar tu acceso con el Magic Link.",
        dev_verify_url=dev_url,
    )


@router.post("/magic-link/request", response_model=MagicLinkRequestResponse)
async def request_magic_link(
    payload: MagicLinkRequest,
    settings: Settings = Depends(get_settings),
) -> MagicLinkRequestResponse:
    """Envía un enlace de acceso único (Magic Link) al correo indicado."""
    email = payload.email.strip().lower()
    if "@" not in email or "." not in email.split("@")[-1]:
        raise HTTPException(status_code=400, detail="Correo electrónico inválido.")

    raw_token = await create_magic_link_token(email, settings)
    base_url = settings.frontend_base_url.rstrip("/")
    verify_url = f"{base_url}/auth/verify?token={raw_token}"

    email_provider = get_email_provider(settings)
    html_body = (
        f"<p>Hola,</p>"
        f"<p>Haz clic en el siguiente enlace para iniciar sesión en <strong>FideSign</strong> "
        f"(expira en {settings.magic_link_ttl_minutes} minutos):</p>"
        f'<p><a href="{verify_url}">Iniciar sesión en FideSign</a></p>'
        f"<p>Si no solicitaste este acceso, puedes ignorar este correo.</p>"
    )
    await email_provider.send_email(
        to_email=email,
        subject="Tu acceso a FideSign (Magic Link)",
        html_body=html_body,
    )

    dev_url = (
        verify_url
        if settings.app_env == "development" and email_provider.provider_name == "console"
        else None
    )
    return MagicLinkRequestResponse(
        status="sent",
        message="Revisa tu correo para acceder con tu Magic Link.",
        dev_verify_url=dev_url,
    )


@router.post("/magic-link/verify", response_model=UserSessionResponse)
async def verify_magic_link(
    payload: MagicLinkVerifyRequest,
    response: Response,
    settings: Settings = Depends(get_settings),
) -> UserSessionResponse:
    """Valida el Magic Link y emite la cookie HttpOnly con el JWT de sesión."""
    email = await consume_magic_link_token(payload.token.strip())
    if not email:
        raise HTTPException(
            status_code=401,
            detail="El Magic Link es inválido, ya fue utilizado o expiró.",
        )

    actor = await upsert_user_and_tenant(email=email, auth_provider="MAGIC_LINK")
    jwt_token = create_session_jwt(actor, settings)
    _set_session_cookie(response, jwt_token, settings)
    return await _actor_to_response(actor)


@router.get("/google/login")
async def google_login(settings: Settings = Depends(get_settings)) -> RedirectResponse:
    """Redirige al flujo OAuth 2.0 / OIDC de Google."""
    if not settings.google_client_id or not settings.google_redirect_uri:
        raise HTTPException(
            status_code=501,
            detail="Google OAuth no está configurado en este entorno.",
        )

    state = secrets.token_urlsafe(16)
    params = urlencode(
        {
            "client_id": settings.google_client_id,
            "redirect_uri": settings.google_redirect_uri,
            "response_type": "code",
            "scope": "openid email profile",
            "state": state,
            "access_type": "online",
            "prompt": "select_account",
        }
    )
    return RedirectResponse(f"https://accounts.google.com/o/oauth2/v2/auth?{params}")


@router.get("/google/callback")
async def google_callback(
    code: str = Query(...),
    settings: Settings = Depends(get_settings),
) -> RedirectResponse:
    """Intercambia el code de Google por perfil OIDC y redirige al dashboard con sesión."""
    if (
        not settings.google_client_id
        or not settings.google_client_secret
        or not settings.google_redirect_uri
    ):
        raise HTTPException(status_code=501, detail="Google OAuth no configurado.")

    async with httpx.AsyncClient(timeout=10) as client:
        token_resp = await client.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": settings.google_client_id,
                "client_secret": settings.google_client_secret,
                "redirect_uri": settings.google_redirect_uri,
                "grant_type": "authorization_code",
            },
        )
        if token_resp.status_code != 200:
            raise HTTPException(status_code=401, detail="No se pudo autenticar con Google.")
        access_token = token_resp.json().get("access_token")

        userinfo_resp = await client.get(
            "https://openidconnect.googleapis.com/v1/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        if userinfo_resp.status_code != 200:
            raise HTTPException(status_code=401, detail="No se pudo obtener el perfil de Google.")
        info = userinfo_resp.json()

    email = info.get("email")
    if not email or not info.get("email_verified", False):
        raise HTTPException(status_code=401, detail="Correo de Google no verificado.")

    actor = await upsert_user_and_tenant(
        email=email,
        full_name=info.get("name"),
        auth_provider="GOOGLE_OIDC",
    )
    jwt_token = create_session_jwt(actor, settings)

    base_url = settings.frontend_base_url.rstrip("/")
    redirect = RedirectResponse(url=f"{base_url}/dashboard", status_code=302)
    _set_session_cookie(redirect, jwt_token, settings)
    return redirect


@router.get("/me", response_model=UserSessionResponse)
async def get_me(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> UserSessionResponse:
    """Retorna la sesión activa del usuario y su tenant."""
    return await _actor_to_response(actor)


@router.post("/logout")
async def logout(
    response: Response,
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    """Cierra la sesión eliminando la cookie HttpOnly."""
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        domain=settings.cookie_domain or None,
        path="/",
    )
    return {"status": "ok"}
