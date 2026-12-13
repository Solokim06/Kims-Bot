"""Configuration for the Kims Bot local agent."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


AGENT_DIRECTORY = Path(__file__).resolve().parents[1]


class AgentSettings(BaseSettings):
    """Validated local agent settings."""

    model_config = SettingsConfigDict(
        env_prefix="KIMSBOT_AGENT_",
        env_file=AGENT_DIRECTORY / ".env.local",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    api_base_url: str = "http://127.0.0.1:8001"

    # The local bridge must never bind to a public network interface.
    host: Literal["127.0.0.1"] = "127.0.0.1"
    port: int = Field(default=8765, ge=1024, le=65535)

    agent_version: str = "1.0.0"

    allowed_origins: tuple[str, ...] = (
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    )

    request_timeout_seconds: float = Field(default=30.0, gt=0, le=60)
    pairing_poll_interval_seconds: int = Field(default=3, ge=1, le=15)
    heartbeat_interval_seconds: int = Field(default=30, ge=10, le=120)

    @field_validator("api_base_url")
    @classmethod
    def validate_api_base_url(cls, value: str) -> str:
        value = value.strip().rstrip("/")

        if not value.startswith(("http://", "https://")):
            raise ValueError("API base URL must use HTTP or HTTPS.")

        return value


@lru_cache(maxsize=1)
def get_agent_settings() -> AgentSettings:
    """Return the cached local agent configuration."""

    return AgentSettings()
