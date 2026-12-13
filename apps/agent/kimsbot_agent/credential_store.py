"""Secure device credential storage using the operating system keyring."""

import hashlib
import secrets

import keyring
from keyring.errors import KeyringError


SERVICE_NAME = "KimsBot.LocalAgent"


class CredentialStoreError(RuntimeError):
    """Raised when secure credential storage is unavailable."""


def _get_usable_keyring():
    """Return an available operating-system credential backend."""

    try:
        backend = keyring.get_keyring()

        if getattr(backend, "priority", 0) <= 0:
            raise CredentialStoreError(
                "No secure operating-system credential store is available."
            )

        return backend
    except CredentialStoreError:
        raise
    except Exception:
        raise CredentialStoreError(
            "Unable to access the operating-system credential store."
        ) from None


def check_credential_store() -> None:
    """Verify that credentials can be securely written and deleted."""

    _get_usable_keyring()

    username = f"preflight:{secrets.token_urlsafe(12)}"
    probe = secrets.token_urlsafe(32)

    try:
        keyring.set_password(SERVICE_NAME, username, probe)

        stored = keyring.get_password(SERVICE_NAME, username)
        if stored != probe:
            raise CredentialStoreError(
                "The secure credential store did not verify its test entry."
            )

        keyring.delete_password(SERVICE_NAME, username)

    except CredentialStoreError:
        raise
    except Exception:
        try:
            keyring.delete_password(SERVICE_NAME, username)
        except Exception:
            pass

        raise CredentialStoreError(
            "Secure credential storage could not complete its verification."
        ) from None


def save_device_credential(device_id: str, credential: str) -> None:
    """Save a device credential in the operating-system credential store."""

    if not device_id or len(device_id) > 128:
        raise ValueError("Invalid device identifier.")

    if not credential or len(credential) < 32:
        raise ValueError("Invalid device credential.")

    _get_usable_keyring()

    try:
        keyring.set_password(
            SERVICE_NAME,
            f"device:{device_id}",
            credential,
        )
    except Exception:
        raise CredentialStoreError(
            "Unable to save the device credential securely."
        ) from None


def get_device_credential(device_id: str) -> str | None:
    """Retrieve a device credential from the operating-system store."""

    if not device_id or len(device_id) > 128:
        raise ValueError("Invalid device identifier.")

    _get_usable_keyring()

    try:
        return keyring.get_password(
            SERVICE_NAME,
            f"device:{device_id}",
        )
    except Exception:
        raise CredentialStoreError(
            "Unable to retrieve the device credential securely."
        ) from None


def delete_device_credential(device_id: str) -> None:
    """Delete a stored device credential."""

    if not device_id or len(device_id) > 128:
        raise ValueError("Invalid device identifier.")

    _get_usable_keyring()

    try:
        keyring.delete_password(
            SERVICE_NAME,
            f"device:{device_id}",
        )
    except keyring.errors.PasswordDeleteError:
        return
    except Exception:
        raise CredentialStoreError(
            "Unable to delete the device credential securely."
        ) from None


def _extension_credential_username(credential: str) -> str:
    """Derive a non-secret Credential Manager key for one extension token."""
    digest = hashlib.sha256(credential.encode("utf-8")).hexdigest()
    return f"vscode-extension:{digest}"


def save_extension_credential(credential: str) -> None:
    """Store one extension credential without invalidating other VS Code windows."""

    if not credential or len(credential) < 32 or len(credential) > 256:
        raise ValueError("Invalid extension credential.")

    _get_usable_keyring()

    try:
        keyring.set_password(
            SERVICE_NAME,
            _extension_credential_username(credential),
            credential,
        )
    except Exception:
        raise CredentialStoreError(
            "Unable to save the extension credential securely."
        ) from None


def get_extension_credential(credential: str | None = None) -> str | None:
    """Retrieve a specific extension token, or the legacy token when omitted."""

    _get_usable_keyring()

    username = (
        _extension_credential_username(credential)
        if credential
        else "vscode-extension"
    )

    try:
        return keyring.get_password(SERVICE_NAME, username)
    except Exception:
        raise CredentialStoreError(
            "Unable to retrieve the extension credential securely."
        ) from None


def delete_extension_credential(credential: str | None = None) -> None:
    """Delete one extension token, or the legacy token when omitted."""

    _get_usable_keyring()

    username = (
        _extension_credential_username(credential)
        if credential
        else "vscode-extension"
    )

    try:
        keyring.delete_password(SERVICE_NAME, username)
    except keyring.errors.PasswordDeleteError:
        return
    except Exception:
        raise CredentialStoreError(
            "Unable to delete the extension credential securely."
        ) from None
