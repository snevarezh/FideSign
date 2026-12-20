"""Async PostgreSQL connection pool for Neon."""

from __future__ import annotations

from pathlib import Path
from psycopg_pool import AsyncConnectionPool

from app.core.config import Settings

DEFAULT_MVP_TENANT_ID = "00000000-0000-0000-0000-000000000001"
SCHEMA_PATH = Path(__file__).resolve().parent / "schema.sql"

_pool: AsyncConnectionPool | None = None


async def init_db_pool(settings: Settings) -> AsyncConnectionPool | None:
    """Inicializa el pool de conexiones a Neon y aplica el esquema idempotente."""
    global _pool
    if not settings.database_url:
        return None

    if _pool is None:
        _pool = AsyncConnectionPool(
            conninfo=settings.database_url,
            min_size=0,
            max_size=5,
            max_idle=180,
            max_lifetime=1800,
            check=AsyncConnectionPool.check_connection,
            open=False,
        )
        await _pool.open()

        ddl = SCHEMA_PATH.read_text(encoding="utf-8")
        async with _pool.connection() as conn:
            await conn.execute(ddl)
            await conn.commit()

    return _pool


async def close_db_pool() -> None:
    """Cierra limpiamente el pool de conexiones."""
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


def get_db_pool() -> AsyncConnectionPool | None:
    """Retorna el pool activo si DATABASE_URL está configurado."""
    return _pool
