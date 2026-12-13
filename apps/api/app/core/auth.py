import asyncio
import time
from dataclasses import dataclass
from typing import Any

import httpx
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWK

from apps.api.app.core.config import get_settings
from apps.api.app.core.logging import get_logger

logger = get_logger(__name__)

bearer_scheme = HTTPBearer(auto_error=False)

JWKS_CACHE_SECONDS = 300
JWKS_TIMEOUT_SECONDS = 5.0

_jwks_cache: dict[str, Any] | None = None
_jwks_expires_at = 0.0
_jwks_lock = asyncio.Lock()


@dataclass(frozen=True, slots=True)
class AuthenticatedUser:
    """Verified identity extracted from a Supabase access token."""

    id: str
    email: str | None
    role: str
    claims: dict[str, Any]


class AuthenticationConfigurationError(Exception):
    """Raised when authentication cannot be configured safely."""


class SigningKeyUnavailableError(Exception):
    """Raised when a required Supabase signing key cannot be retrieved."""


def _unauthorized(
    detail: str = "Invalid or expired authentication credentials.",
) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def _service_unavailable(
    detail: str = "Authentication service is temporarily unavailable.",
) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail=detail,
    )


async def _fetch_jwks(*, force_refresh: bool = False) -> dict[str, Any]:
    """Fetch and cache Supabase public signing keys."""

    global _jwks_cache, _jwks_expires_at

    settings = get_settings()

    if not settings.supabase_jwks_url:
        raise AuthenticationConfigurationError(
            "SUPABASE_URL is not configured."
        )

    async with _jwks_lock:
        if (
            not force_refresh
            and _jwks_cache is not None
            and time.monotonic() < _jwks_expires_at
        ):
            return _jwks_cache

        try:
            async with httpx.AsyncClient(
                timeout=JWKS_TIMEOUT_SECONDS,
                follow_redirects=False,
            ) as client:
                response = await client.get(settings.supabase_jwks_url)
                response.raise_for_status()
                payload = response.json()

        except (httpx.HTTPError, ValueError) as exc:
            logger.warning(
                "supabase_jwks_fetch_failed",
                error_type=type(exc).__name__,
            )
            raise SigningKeyUnavailableError from exc

        if not isinstance(payload, dict):
            raise SigningKeyUnavailableError

        keys = payload.get("keys")

        if not isinstance(keys, list) or not keys:
            raise SigningKeyUnavailableError

        valid_keys = [
            key
            for key in keys
            if isinstance(key, dict)
            and isinstance(key.get("kid"), str)
            and key.get("use", "sig") == "sig"
        ]

        if not valid_keys:
            raise SigningKeyUnavailableError

        _jwks_cache = {"keys": valid_keys}
        _jwks_expires_at = time.monotonic() + JWKS_CACHE_SECONDS

        return _jwks_cache


async def _get_signing_key(token: str) -> tuple[Any, str]:
    """Resolve a token's public key using its untrusted key ID."""

    try:
        header = jwt.get_unverified_header(token)
    except jwt.InvalidTokenError as exc:
        raise _unauthorized() from exc

    algorithm = header.get("alg")
    key_id = header.get("kid")

    # Only these asymmetric algorithms are accepted through JWKS.
    allowed_algorithms = {"ES256", "RS256"}

    if algorithm not in allowed_algorithms:
        raise _unauthorized()

    if not isinstance(key_id, str) or not key_id:
        raise _unauthorized()

    for attempt in range(2):
        jwks = await _fetch_jwks(force_refresh=attempt == 1)

        matching_key = next(
            (
                key
                for key in jwks["keys"]
                if key.get("kid") == key_id
            ),
            None,
        )

        if matching_key is None:
            continue

        declared_algorithm = matching_key.get("alg")

        if declared_algorithm and declared_algorithm != algorithm:
            raise _unauthorized()

        try:
            signing_key = PyJWK.from_dict(
                matching_key,
                algorithm=algorithm,
            ).key
        except (jwt.InvalidKeyError, jwt.PyJWTError, ValueError) as exc:
            logger.warning(
                "supabase_signing_key_invalid",
                key_id=key_id,
            )
            raise SigningKeyUnavailableError from exc

        return signing_key, algorithm

    raise _unauthorized()


async def _decode_access_token(token: str) -> dict[str, Any]:
    """Verify a Supabase JWT and return its validated claims."""

    settings = get_settings()

    if not settings.supabase_issuer:
        raise AuthenticationConfigurationError(
            "SUPABASE_URL is not configured."
        )

    try:
        header = jwt.get_unverified_header(token)
    except jwt.InvalidTokenError as exc:
        raise _unauthorized() from exc

    algorithm = header.get("alg")

    if algorithm in {"ES256", "RS256"}:
        signing_key, verified_algorithm = await _get_signing_key(token)

    elif algorithm == "HS256":
        if not settings.supabase_jwt_secret:
            raise AuthenticationConfigurationError(
                "HS256 was presented, but SUPABASE_JWT_SECRET is not configured."
            )

        signing_key = settings.supabase_jwt_secret
        verified_algorithm = "HS256"

    else:
        raise _unauthorized()

    try:
        claims = jwt.decode(
            token,
            key=signing_key,
            algorithms=[verified_algorithm],
            issuer=settings.supabase_issuer,
            audience=settings.supabase_jwt_audience,
            options={
                "require": ["exp", "iat", "sub"],
                "verify_signature": True,
                "verify_exp": True,
                "verify_iat": True,
                "verify_iss": True,
                "verify_aud": True,
            },
            leeway=5,
        )

    except jwt.ExpiredSignatureError as exc:
        raise _unauthorized("Your session has expired. Please sign in again.") from exc

    except jwt.InvalidTokenError as exc:
        raise _unauthorized() from exc

    if not isinstance(claims, dict):
        raise _unauthorized()

    subject = claims.get("sub")
    role = claims.get("role")

    if not isinstance(subject, str) or not subject.strip():
        raise _unauthorized()

    # User-facing endpoints must never accept anon or service-role tokens.
    if role != "authenticated":
        raise _unauthorized()

    return claims


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> AuthenticatedUser:
    """FastAPI dependency requiring a verified Supabase user session."""

    if credentials is None or credentials.scheme.lower() != "bearer":
        raise _unauthorized("A bearer access token is required.")

    token = credentials.credentials

    if not token or len(token) > 16_384:
        raise _unauthorized()

    try:
        claims = await _decode_access_token(token)

    except AuthenticationConfigurationError as exc:
        logger.error("authentication_not_configured", reason=str(exc))
        raise _service_unavailable(
            "Authentication is not configured on this server."
        ) from exc

    except SigningKeyUnavailableError as exc:
        raise _service_unavailable(
            "Unable to verify authentication at this time."
        ) from exc

    email = claims.get("email")

    return AuthenticatedUser(
        id=claims["sub"],
        email=email if isinstance(email, str) else None,
        role="authenticated",
        claims=claims,
    )


def clear_jwks_cache() -> None:
    """Clear cached public keys, primarily for tests and controlled rotation."""

    global _jwks_cache, _jwks_expires_at

    _jwks_cache = None
    _jwks_expires_at = 0.0
