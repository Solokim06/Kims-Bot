from collections.abc import AsyncIterator

from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from apps.api.app.core.config import get_settings
from apps.api.app.core.logging import get_logger

logger = get_logger(__name__)

_engine = None
_session_factory: async_sessionmaker[AsyncSession] | None = None
_engine_url: str | None = None


def get_engine():
    """Create and cache the asynchronous SQLAlchemy engine."""

    global _engine, _session_factory, _engine_url

    settings = get_settings()

    if not settings.database_url:
        raise RuntimeError(
            "DATABASE_URL is not configured. "
            "Add the Supabase PostgreSQL connection string to the API environment."
        )

    if _engine is not None and _engine_url == settings.database_url:
        return _engine

    if _engine is not None:
        raise RuntimeError(
            "The database URL changed after the engine was initialized. "
            "Restart the API before changing database configuration."
        )

    _engine = create_async_engine(
        settings.database_url,
        pool_size=settings.database_pool_size,
        max_overflow=settings.database_max_overflow,
        pool_timeout=settings.database_pool_timeout,
        pool_pre_ping=True,
        pool_recycle=1800,
        echo=settings.debug,
        connect_args={
            "server_settings": {
                "application_name": "kims-bot-api",
            },
        },
    )

    _session_factory = async_sessionmaker(
        bind=_engine,
        class_=AsyncSession,
        expire_on_commit=False,
        autoflush=False,
        autocommit=False,
    )

    _engine_url = settings.database_url

    logger.info("database_engine_initialized")

    return _engine


def get_session_factory() -> async_sessionmaker[AsyncSession]:
    """Return the cached asynchronous session factory."""

    global _session_factory

    if _session_factory is None:
        get_engine()

    if _session_factory is None:
        raise RuntimeError("Database session factory could not be initialized.")

    return _session_factory


async def get_db() -> AsyncIterator[AsyncSession]:
    """Provide one database session per API request."""

    try:
        session_factory = get_session_factory()
    except RuntimeError as exc:
        logger.error("database_configuration_unavailable", reason=str(exc))
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is not configured.",
        ) from exc

    async with session_factory() as session:
        try:
            yield session
        except BaseException:
            await session.rollback()
            raise


async def dispose_database() -> None:
    """Close all pooled database connections during application shutdown."""

    global _engine, _session_factory, _engine_url

    if _engine is None:
        return

    await _engine.dispose()

    _engine = None
    _session_factory = None
    _engine_url = None

    logger.info("database_engine_disposed")
