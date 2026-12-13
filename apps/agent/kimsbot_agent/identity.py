"""Stable identity for this Kims Bot agent installation."""

import json
import secrets
from pathlib import Path
from typing import Any

from platformdirs import user_data_dir


APP_DATA_DIRECTORY = Path(
    user_data_dir(
        appname="KimsBot",
        appauthor="KimsBot",
        ensure_exists=True,
    )
)

IDENTITY_FILE = APP_DATA_DIRECTORY / "installation.json"


def _read_identity() -> dict[str, Any]:
    if not IDENTITY_FILE.exists():
        return {}

    try:
        data = json.loads(IDENTITY_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def _write_identity(data: dict[str, Any]) -> None:
    APP_DATA_DIRECTORY.mkdir(parents=True, exist_ok=True)
    temporary_file = IDENTITY_FILE.with_suffix(".tmp")

    try:
        temporary_file.write_text(
            json.dumps(data),
            encoding="utf-8",
        )
        temporary_file.replace(IDENTITY_FILE)
    except OSError:
        temporary_file.unlink(missing_ok=True)
        raise RuntimeError(
            "Unable to save the local agent identity."
        ) from None


def get_installation_id() -> str:
    """Load or create a stable random installation identifier."""

    data = _read_identity()
    installation_id = data.get("installation_id")

    if (
        isinstance(installation_id, str)
        and len(installation_id) >= 32
        and installation_id.strip() == installation_id
    ):
        return installation_id

    installation_id = secrets.token_urlsafe(32)
    data["installation_id"] = installation_id
    _write_identity(data)
    return installation_id


def save_device_id(device_id: str) -> None:
    """Persist the approved cloud device identifier."""

    if not isinstance(device_id, str) or not device_id.strip():
        raise ValueError("A valid device identifier is required.")

    data = _read_identity()
    data["installation_id"] = data.get("installation_id") or (
        secrets.token_urlsafe(32)
    )
    data["device_id"] = device_id.strip()
    _write_identity(data)


def get_device_id() -> str | None:
    """Return the persisted cloud device identifier, if paired."""

    device_id = _read_identity().get("device_id")

    if isinstance(device_id, str) and device_id.strip():
        return device_id

    return None


def clear_device_id() -> None:
    """Remove the cloud device association without changing installation ID."""

    data = _read_identity()
    data.pop("device_id", None)

    if data:
        _write_identity(data)
    elif IDENTITY_FILE.exists():
        IDENTITY_FILE.unlink()
