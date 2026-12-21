"""Matriz RBAC para Plataforma (SUPERADMIN) y Tenant (OWNER, ADMIN, REPO_MANAGER, OPERATOR_SENDER, SIGNER_INTERNAL, AUDITOR_VIEWER)."""

from __future__ import annotations

from fastapi import HTTPException, status

PLATFORM_ROLES = ["SUPERADMIN"]

TENANT_ROLES = [
    "OWNER",
    "ADMIN",
    "REPO_MANAGER",
    "OPERATOR_SENDER",
    "SIGNER_INTERNAL",
    "AUDITOR_VIEWER",
    "MEMBER",  # Compatibilidad retroactiva -> equivale a OPERATOR_SENDER
]

ALL_VALID_ROLES = PLATFORM_ROLES + TENANT_ROLES

ROLE_LABELS: dict[str, str] = {
    "SUPERADMIN": "Superadministrador FideSign",
    "OWNER": "Administrador Principal (Empresa)",
    "ADMIN": "Co-Administrador Operativo",
    "REPO_MANAGER": "Gestor de Repositorio / Archivo",
    "OPERATOR_SENDER": "Operador Solicitante de Firmas",
    "SIGNER_INTERNAL": "Firmante Interno",
    "AUDITOR_VIEWER": "Auditor / Solo Lectura",
    "MEMBER": "Operador (Legacy)",
}


def normalize_role(role: str | None) -> str:
    r = (role or "OPERATOR_SENDER").strip().upper()
    if r == "MEMBER":
        return "OPERATOR_SENDER"
    return r if r in ALL_VALID_ROLES else "OPERATOR_SENDER"


def is_tenant_admin(role: str | None, is_superadmin: bool = False) -> bool:
    if is_superadmin:
        return True
    return normalize_role(role) in ("SUPERADMIN", "OWNER", "ADMIN")


def can_manage_internal_users(role: str | None, is_superadmin: bool = False) -> bool:
    return is_tenant_admin(role, is_superadmin)


def can_manage_external_contacts(role: str | None, is_superadmin: bool = False) -> bool:
    if is_superadmin:
        return True
    return normalize_role(role) in ("SUPERADMIN", "OWNER", "ADMIN", "REPO_MANAGER", "OPERATOR_SENDER")


def can_request_signatures(role: str | None, is_superadmin: bool = False) -> bool:
    if is_superadmin:
        return True
    return normalize_role(role) in ("SUPERADMIN", "OWNER", "ADMIN", "REPO_MANAGER", "OPERATOR_SENDER")


def can_manage_repository(role: str | None, is_superadmin: bool = False) -> bool:
    if is_superadmin:
        return True
    return normalize_role(role) in ("SUPERADMIN", "OWNER", "ADMIN", "REPO_MANAGER")


def require_role(allowed: bool, action_label: str) -> None:
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Tu rol actual no tiene permisos para: {action_label}.",
        )
