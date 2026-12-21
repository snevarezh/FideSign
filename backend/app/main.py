"""FastAPI application entrypoint for FideSign."""

import asyncio
import sys
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes.admin import router as admin_router
from app.api.routes.auth import router as auth_router
from app.api.routes.documents import router as documents_router
from app.api.routes.health import router as health_router
from app.api.routes.notifications import router as notifications_router
from app.api.routes.tenant import router as tenant_router
from app.api.routes.vault import router as vault_router
from app.api.routes.verify import router as verify_router
from app.api.routes.approvals import router as approvals_router
from app.api.routes.workflows import router as workflows_router
from app.core.config import get_settings
from app.db.database import close_db_pool, init_db_pool
from app.services.audit_logs import archive_audit_logs_to_gcs
from app.services.retention import run_retention_purge

if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())


async def _retention_worker(settings) -> None:
    while True:
        try:
            await run_retention_purge(settings=settings)
        except Exception:
            pass
        try:
            await archive_audit_logs_to_gcs(settings=settings, older_than_days=30)
        except Exception:
            pass
        await asyncio.sleep(21600)  # cada 6 horas


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = get_settings()
    await init_db_pool(settings)
    task = asyncio.create_task(_retention_worker(settings))
    try:
        yield
    finally:
        task.cancel()
        await close_db_pool()


def create_app() -> FastAPI:
    """Construye y configura la instancia principal de FastAPI."""
    settings = get_settings()

    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description="API para firma electrónica avanzada PAdES con e.firma (SAT) y verificación.",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=[
            "Content-Disposition",
            "X-FideSign-Signed-Sha256",
            "X-FideSign-Filename",
            "X-FideSign-Verification-Uuid",
            "X-FideSign-Verify-Url",
        ],
    )

    app.include_router(health_router)
    app.include_router(auth_router)
    app.include_router(tenant_router)
    app.include_router(admin_router)
    app.include_router(vault_router)
    app.include_router(workflows_router)
    app.include_router(notifications_router)
    app.include_router(approvals_router)
    app.include_router(documents_router)
    app.include_router(verify_router)
    return app


app = create_app()
