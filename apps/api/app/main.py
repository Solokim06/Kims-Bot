from contextlib import asynccontextmanager
from time import perf_counter
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

import structlog

from apps.api.app.api.routes.health import router as health_router
from apps.api.app.api.routes.projects import router as projects_router
from apps.api.app.api.routes.agent import router as agent_router
from apps.api.app.core.config import get_settings
from apps.api.app.core.logging import configure_logging, get_logger
from apps.api.app.db.session import dispose_database

settings = get_settings()

configure_logging(debug=settings.debug)

logger = get_logger(__name__)


@asynccontextmanager
async def lifespan(application: FastAPI):
    """Manage resources belonging to the API process."""

    logger.info(
        "application_starting",
        environment=settings.app_environment,
        version=settings.app_version,
    )

    yield

    await dispose_database()

    logger.info("application_stopped")


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description=(
        "Kims Bot API: secure project management, "
        "AI-assisted development, and local agent orchestration."
    ),
    debug=settings.debug,
    lifespan=lifespan,
    docs_url="/docs" if not settings.is_production else None,
    redoc_url="/redoc" if not settings.is_production else None,
    openapi_url="/openapi.json" if not settings.is_production else None,
)


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=[
        "Authorization",
        "Content-Type",
        "Accept",
        "X-Request-ID",
    ],
    expose_headers=["X-Request-ID"],
    max_age=600,
)


@app.middleware("http")
async def request_context_middleware(
    request: Request,
    call_next,
):
    """Attach a request ID and record request duration."""

    request_id = request.headers.get("X-Request-ID")

    if not request_id or len(request_id) > 128:
        request_id = str(uuid4())

    request.state.request_id = request_id

    structlog.contextvars.clear_contextvars()
    structlog.contextvars.bind_contextvars(
        request_id=request_id,
        method=request.method,
        path=request.url.path,
    )

    started_at = perf_counter()

    try:
        response = await call_next(request)

        response.headers["X-Request-ID"] = request_id

        logger.info(
            "http_request_completed",
            status_code=response.status_code,
            duration_ms=round((perf_counter() - started_at) * 1000, 2),
        )

        return response

    except Exception:
        logger.exception(
            "http_request_failed",
            duration_ms=round((perf_counter() - started_at) * 1000, 2),
        )

        return JSONResponse(
            status_code=500,
            content={
                "detail": "An unexpected server error occurred.",
                "request_id": request_id,
            },
            headers={"X-Request-ID": request_id},
        )

    finally:
        structlog.contextvars.clear_contextvars()


@app.get("/", tags=["Health"], include_in_schema=False)
async def root():
    return {
        "service": settings.app_name,
        "status": "ok",
        "health": "/health",
    }


app.include_router(health_router)
app.include_router(projects_router)
app.include_router(agent_router)
