"""Loopback-only HTTP bridge for the Kims Bot desktop agent."""

from contextlib import asynccontextmanager
from typing import Any, Literal
import asyncio
import json

from fastapi import FastAPI, HTTPException, Request, Header
from fastapi.middleware.cors import CORSMiddleware
from starlette.responses import JSONResponse
from pydantic import BaseModel, Field

from apps.agent.kimsbot_agent import __version__
from apps.agent.kimsbot_agent.config import get_agent_settings
from apps.agent.kimsbot_agent.pairing_worker import pairing_worker
from apps.agent.kimsbot_agent.heartbeat_worker import heartbeat_worker
from apps.agent.kimsbot_agent.job_worker import job_worker
from apps.agent.kimsbot_agent.job_client import (
    CloudJobClient,
    JobClientError,
)
from apps.agent.kimsbot_agent.credential_store import get_device_credential
from apps.agent.kimsbot_agent.identity import get_device_id
from apps.agent.kimsbot_agent.extension_auth import (
    create_bootstrap_code,
    exchange_bootstrap_code,
    verify_extension_credential,
)


settings = get_agent_settings()

ALLOWED_HOSTS = {
    f"127.0.0.1:{settings.port}",
    f"localhost:{settings.port}",
}


class ExtensionRegistrationBody(BaseModel):
    code: str = Field(min_length=32, max_length=256)


class ExtensionRegistrationResult(BaseModel):
    credential: str


class ExtensionProgressBody(BaseModel):
    job_id: str = Field(min_length=1, max_length=100)
    progress: dict[str, Any] = Field(default_factory=dict)


class ExtensionFileGenerationBody(BaseModel):
    job_id: str = Field(min_length=1, max_length=100)
    file_index: int = Field(ge=0)


class ExtensionRepairBody(BaseModel):
    job_id: str = Field(min_length=1, max_length=100)
    attempt: int = Field(ge=1, le=2)
    diagnostics: list[dict[str, Any]] = Field(min_length=1, max_length=100)
    files: list[dict[str, Any]] = Field(min_length=1)


class ExtensionCompletionBody(BaseModel):
    job_id: str = Field(min_length=1, max_length=100)
    result: dict[str, Any] = Field(default_factory=dict)


class ExtensionCodeCompletionBody(BaseModel):
    language: str = Field(min_length=1, max_length=80)
    prefix: str = Field(min_length=1, max_length=12_000)
    suffix: str = Field(default="", max_length=2_000)
    mode: Literal["inline", "list"] = "inline"
    trigger: str = Field(default="", max_length=80)


class ExtensionFailureBody(BaseModel):
    job_id: str = Field(min_length=1, max_length=100)
    error: str = Field(min_length=1, max_length=10000)


class ExtensionHealthResult(BaseModel):
    authenticated: bool
    service: str


class PairingClaimBody(BaseModel):
    challenge: str = Field(min_length=32, max_length=256)


class PairingClaimResult(BaseModel):
    accepted: bool
    session_id: str
    status: str


@asynccontextmanager
async def lifespan(_: FastAPI):
    await heartbeat_worker.start()
    await job_worker.start()
    try:
        yield
    finally:
        await job_worker.shutdown()
        await heartbeat_worker.shutdown()
        await pairing_worker.shutdown()


app = FastAPI(
    title="Kims Bot Local Agent",
    version=__version__,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.allowed_origins),
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)


@app.middleware("http")
async def protect_loopback_requests(request: Request, call_next):
    """Reject unexpected hosts and browser origins."""

    host = request.headers.get("host", "").lower()

    if host not in ALLOWED_HOSTS:
        return JSONResponse(
            status_code=403,
            content={"detail": "Invalid local host."},
        )

    if request.url.path == "/health" and request.method == "GET":
        return await call_next(request)

    client_host = request.client.host if request.client else ""

    if client_host not in {"127.0.0.1", "::1", "localhost"}:
        return JSONResponse(
            status_code=403,
            content={"detail": "Loopback access required."},
        )

    origin = request.headers.get("origin")
    path = request.url.path

    # The local CLI may request a bootstrap code only from an originless
    # loopback request. Browser-origin requests cannot create registration codes.
    if path == "/extension/bootstrap" and request.method == "POST":
        if origin is not None:
            return JSONResponse(
                status_code=403,
                content={"detail": "Bootstrap is available only to the local CLI."},
            )
        return await call_next(request)

    # Bootstrap registration is authorized only by its short-lived, single-use code.
    if path == "/extension/register" and request.method == "POST":
        if origin is not None and origin not in settings.allowed_origins:
            return JSONResponse(
                status_code=403,
                content={"detail": "Untrusted browser origin."},
            )
        return await call_next(request)

    # Every other extension endpoint requires its own credential,
    # even when the request originates from an otherwise trusted browser.
    if path.startswith("/extension/"):
        authorization = request.headers.get("authorization", "")
        scheme, _, credential = authorization.partition(" ")

        if (
            scheme.lower() != "bearer"
            or not verify_extension_credential(credential)
        ):
            return JSONResponse(
                status_code=403,
                content={"detail": "Authenticated local extension access required."},
            )

        if origin is not None and origin not in settings.allowed_origins:
            return JSONResponse(
                status_code=403,
                content={"detail": "Untrusted browser origin."},
            )

        return await call_next(request)

    if origin in settings.allowed_origins:
        return await call_next(request)

    if origin is not None:
        return JSONResponse(
            status_code=403,
            content={"detail": "Untrusted browser origin."},
        )

    return JSONResponse(
        status_code=403,
        content={"detail": "Authenticated local extension access required."},
    )


@app.get("/health")
async def health() -> dict[str, Any]:
    """Return local bridge health without exposing credentials."""

    return {
        "ok": True,
        "name": "Kims Bot Local Agent",
        "service": "kimsbot-local-agent",
        "version": __version__,
        "status": "online",
        **pairing_worker.status,
        **heartbeat_worker.status,
        **job_worker.status,
    }


@app.post(
    "/pairing/claim",
    response_model=PairingClaimResult,
)
async def begin_pairing(
    payload: PairingClaimBody,
) -> PairingClaimResult:
    """Forward a browser-provided challenge to the cloud pairing service."""

    try:
        result = await pairing_worker.start(payload.challenge)

        return PairingClaimResult(**result)

    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=str(exc),
        ) from exc
    except RuntimeError as exc:
        raise HTTPException(
            status_code=409,
            detail=str(exc),
        ) from exc
    except Exception:
        raise HTTPException(
            status_code=503,
            detail="The local agent could not start secure device pairing.",
        ) from None


@app.post("/extension/bootstrap")
async def extension_bootstrap() -> dict[str, Any]:
    """Create a one-time registration code inside the running agent process."""

    code = await create_bootstrap_code()
    return {
        "code": code,
        "expires_in": 120,
    }


@app.post(
    "/extension/register",
    response_model=ExtensionRegistrationResult,
)
async def register_extension(
    payload: ExtensionRegistrationBody,
) -> ExtensionRegistrationResult:
    """Exchange a one-time bootstrap code for an extension credential."""

    credential = await exchange_bootstrap_code(payload.code)

    if credential is None:
        raise HTTPException(
            status_code=401,
            detail="Invalid, expired, or already-used registration code.",
        )

    return ExtensionRegistrationResult(credential=credential)


@app.get(
    "/extension/health",
    response_model=ExtensionHealthResult,
)
async def extension_health(
    authorization: str | None = Header(default=None),
) -> ExtensionHealthResult:
    """Verify that the VS Code extension has a valid local credential."""

    scheme, _, credential = (authorization or "").partition(" ")

    if (
        scheme.lower() != "bearer"
        or not verify_extension_credential(credential)
    ):
        raise HTTPException(
            status_code=401,
            detail="Extension authentication required.",
        )

    return ExtensionHealthResult(
        authenticated=True,
        service="kimsbot-vscode-bridge",
    )



@app.post("/extension/heartbeat")
async def extension_heartbeat() -> dict[str, Any]:
    """Record that the authenticated VS Code extension is connected."""
    job_worker.record_extension_heartbeat()
    return {"ok": True, "extension_installed": True}


@app.post("/extension/completions")
async def extension_code_completions(
    payload: ExtensionCodeCompletionBody,
) -> dict[str, Any]:
    """Forward bounded editor context to the paired cloud AI service."""

    device_id = await asyncio.to_thread(get_device_id)
    if not device_id:
        raise HTTPException(
            status_code=503,
            detail="The local agent has no paired cloud device.",
        )

    credential = await asyncio.to_thread(get_device_credential, device_id)
    if not credential:
        raise HTTPException(
            status_code=503,
            detail="The paired cloud device credential is unavailable.",
        )

    client = CloudJobClient(device_id, credential)

    try:
        return await client.complete_code(payload.model_dump())
    except JobClientError as exc:
        raise HTTPException(
            status_code=502,
            detail="The cloud code-completion request failed.",
        ) from exc


@app.get("/extension/jobs/{job_id}/status")
async def extension_cloud_job_status(job_id: str) -> dict[str, Any]:
    """Proxy the authenticated extension's status check to the cloud."""
    try:
        return await job_worker.get_cloud_status(job_id)

    except JobClientError as exc:
        # Only this exact cloud response proves that the old handoff is stale.
        # Other 404s, authentication errors and connectivity failures must
        # never release the local queue entry.
        message = str(exc)
        marker = "Cloud job request failed with HTTP 404:"

        if marker in message:
            raw_detail = message.split(marker, 1)[1].strip()

            try:
                payload = json.loads(raw_detail)
            except (TypeError, ValueError):
                payload = {}

            if payload.get("detail") == "Agent job not found.":
                try:
                    await job_worker.acknowledge_stale(job_id)
                except ValueError as ack_error:
                    raise HTTPException(
                        status_code=404,
                        detail=str(ack_error),
                    ) from ack_error

                return {"job_id": job_id, "status": "missing"}

        raise HTTPException(
            status_code=503,
            detail="Could not check the cloud job status.",
        ) from None

    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    except Exception:
        raise HTTPException(
            status_code=503,
            detail="Could not check the cloud job status.",
        ) from None


@app.post("/extension/jobs/{job_id}/cancelled")
async def extension_acknowledge_cancelled(job_id: str) -> dict[str, bool]:
    """Acknowledge cancellation and release the matching local active job."""
    try:
        await job_worker.acknowledge_cancelled(job_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    return {"acknowledged": True}


@app.get("/extension/next")
async def extension_next_job() -> dict[str, Any]:
    """Deliver the next generated job to the authenticated VS Code extension."""

    job = await job_worker.next_for_extension()
    return {"job": job}


@app.get("/extension/wait")
async def extension_wait_for_event(revision: int = 0) -> dict[str, Any]:
    """Wait for a prepared-job or job-lifecycle event.

    The existing extension bearer middleware protects this endpoint.
    The bounded wait also acts as a recovery check if an event is missed.
    """

    if revision < 0:
        raise HTTPException(
            status_code=422,
            detail="Event revision cannot be negative.",
        )

    return await job_worker.wait_for_extension_change(
        revision=revision,
        timeout=20.0,
    )


@app.post("/extension/generate-file")
async def extension_generate_file(
    payload: ExtensionFileGenerationBody,
) -> dict[str, Any]:
    """Generate the next planned file through the authenticated local worker."""

    try:
        generated_file = await job_worker.generate_next_file(
            payload.job_id,
            payload.file_index,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        traceback_text = __import__("traceback").format_exc()
        print(
            f"\n========== KIMS BOT FILE GENERATION FAILURE ==========\n"
            f"Job: {payload.job_id}\n"
            f"File index: {payload.file_index}\n"
            f"Exception: {type(exc).__name__}: {exc}\n"
            f"{traceback_text}\n"
            f"======================================================\n",
            flush=True,
        )
        raise HTTPException(
            status_code=503,
            detail=f"File generation failed: {type(exc).__name__}: {exc}",
        ) from exc

    return {"file": generated_file}


@app.post("/extension/progress")
async def extension_job_progress(
    payload: ExtensionProgressBody,
) -> dict[str, bool]:
    try:
        await job_worker.report_progress(
            payload.job_id,
            payload.progress,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except JobClientError as exc:
        import logging
        logging.getLogger(__name__).exception(
            "Cloud progress reporting failed for job %s",
            payload.job_id,
        )
        status_code = (
            exc.status_code
            if exc.status_code is not None
            and 400 <= exc.status_code < 600
            else 503
        )
        raise HTTPException(
            status_code=status_code,
            detail=str(exc)[:1000],
        ) from exc
    except Exception as exc:
        import logging
        logging.getLogger(__name__).exception(
            "Unexpected progress reporting failure for job %s",
            payload.job_id,
        )
        raise HTTPException(
            status_code=503,
            detail=f"Could not report project progress: {type(exc).__name__}.",
        ) from exc

    return {"updated": True}


@app.post("/extension/repair")
async def extension_job_repair(
    payload: ExtensionRepairBody,
) -> dict[str, Any]:
    """Request authenticated cloud corrections for the active project."""

    try:
        repair = await job_worker.repair(
            payload.job_id,
            payload.attempt,
            payload.diagnostics,
            payload.files,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception:
        raise HTTPException(
            status_code=503,
            detail="Could not obtain project corrections from the cloud.",
        ) from None

    return {"repair": repair}


@app.post("/extension/done")
async def extension_job_complete(
    payload: ExtensionCompletionBody,
) -> dict[str, bool]:
    try:
        await job_worker.complete(payload.job_id, payload.result)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except JobClientError as exc:
        import logging
        logging.getLogger(__name__).exception(
            "Cloud completion reporting failed for job %s",
            payload.job_id,
        )
        status_code = (
            exc.status_code
            if exc.status_code is not None
            and 400 <= exc.status_code < 600
            else 503
        )
        raise HTTPException(
            status_code=status_code,
            detail=str(exc)[:1000],
        ) from exc
    except Exception as exc:
        import logging
        logging.getLogger(__name__).exception(
            "Unexpected cloud completion failure for job %s",
            payload.job_id,
        )
        raise HTTPException(
            status_code=503,
            detail=f"Could not complete the cloud project job: {type(exc).__name__}.",
        ) from exc

    return {"completed": True}


@app.post("/extension/failed")
async def extension_job_failed(
    payload: ExtensionFailureBody,
) -> dict[str, bool]:
    try:
        await job_worker.fail(payload.job_id, payload.error)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        import logging
        logging.getLogger(__name__).exception(
            "Cloud failure reporting failed for job %s: %s",
            payload.job_id,
            exc,
        )
        raise HTTPException(
            status_code=503,
            detail=f"Could not report the project failure to the cloud: {type(exc).__name__}: {str(exc)[:1000]}",
        ) from exc

    return {"failed": True}
