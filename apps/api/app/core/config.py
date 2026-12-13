from functools import lru_cache
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Central application configuration loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=(".env", ".env.local"),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
        validate_default=True,
    )

    # Application
    app_name: str = "Kims Bot API"
    app_version: str = "1.0.0"
    app_environment: Literal["development", "testing", "staging", "production"] = (
        "development"
    )
    debug: bool = False
    host: str = "127.0.0.1"
    port: int = Field(default=8000, ge=1, le=65535)

    # API
    api_prefix: str = "/api"

    # Browser origins allowed to call the API.
    cors_origins: list[str] = Field(
        default_factory=lambda: [
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:4173",
            "http://127.0.0.1:4173",
        ]
    )

    # Supabase authentication
    supabase_url: str | None = None
    supabase_anon_key: str | None = None
    supabase_jwt_secret: str | None = None
    supabase_jwt_audience: str = "authenticated"

    # Database
    database_url: str | None = None
    database_pool_size: int = Field(default=5, ge=1, le=50)
    database_max_overflow: int = Field(default=2, ge=0, le=100)
    database_pool_timeout: int = Field(default=30, ge=1, le=300)

    # Redis
    redis_url: str | None = None

    # Google Gemini
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-2.5-flash"

    # Local agent
    local_agent_host: str = "127.0.0.1"
    local_agent_port: int = Field(default=8765, ge=1, le=65535)

    # Request limits
    request_timeout_seconds: int = Field(default=30, ge=1, le=300)
    max_request_body_bytes: int = Field(
        default=1_048_576,
        ge=1_024,
        le=20_971_520,
    )

    @field_validator("supabase_url", mode="before")
    @classmethod
    def normalize_supabase_url(cls, value: object) -> object:
        if isinstance(value, str):
            normalized = value.strip().rstrip("/")
            return normalized or None
        return value

    @field_validator("database_url", mode="before")
    @classmethod
    def normalize_database_url(cls, value: object) -> object:
        if not isinstance(value, str):
            return value

        normalized = value.strip()
        if not normalized:
            return None

        # SQLAlchemy requires the asyncpg dialect for asynchronous PostgreSQL.
        if normalized.startswith("postgres://"):
            return normalized.replace(
                "postgres://",
                "postgresql+asyncpg://",
                1,
            )

        if normalized.startswith("postgresql://"):
            return normalized.replace(
                "postgresql://",
                "postgresql+asyncpg://",
                1,
            )

        return normalized

    @property
    def supabase_issuer(self) -> str | None:
        if not self.supabase_url:
            return None
        return f"{self.supabase_url}/auth/v1"

    @property
    def supabase_jwks_url(self) -> str | None:
        if not self.supabase_url:
            return None
        return f"{self.supabase_url}/auth/v1/.well-known/jwks.json"

    @property
    def is_production(self) -> bool:
        return self.app_environment == "production"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return one validated settings instance per application process."""
    return Settings()
