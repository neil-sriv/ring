"""Thin Ring wiring over vendored genesis-idp.

Sync ``HttpIdentityClient`` only. Dual-sync runs in FastAPI BackgroundTasks
and CLI scripts.
"""

from __future__ import annotations

from ring.auth.idp_client.directory import (
    DirectoryClient,
    DirectoryClientConfig,
    HttpDirectoryClient,
)
from ring.auth.idp_client.token import (
    DirectoryTokenConfig,
    DirectoryTokenSource,
)
from ring.fastapp.config import RingConfig, get_config
from ring.vendor.genesis_idp import (
    HttpIdentityClient,
    IdentityClient,
    IdentityClientConfig,
)

_override: IdentityClient | None = None
_http_client: HttpIdentityClient | None = None
_directory_override: DirectoryClient | None = None
_directory_client: HttpDirectoryClient | None = None


def identity_client_config_from_ring(
    config: RingConfig | None = None,
) -> IdentityClientConfig:
    """Map Ring settings onto genesis-idp ``IdentityClientConfig``."""
    ring_config = config or get_config()
    return IdentityClientConfig(
        base_url=ring_config.IDENTITY_SERVICE_BASE_URL,
        api_token=ring_config.IDP_DIRECTORY_API_TOKEN,
        timeout_seconds=ring_config.AUTH_DUAL_SYNC_TIMEOUT_SECONDS,
    )


def set_identity_client_override(
    client: IdentityClient | None,
) -> None:
    """Tests inject a fake; pass None to restore HTTP construction."""
    global _override
    _override = client


def get_identity_client() -> IdentityClient | None:
    """Return override, a cached HTTP client, or None if unconfigured."""
    if _override is not None:
        return _override
    config = identity_client_config_from_ring()
    if not config.configured:
        return None
    global _http_client
    if _http_client is None:
        _http_client = HttpIdentityClient(config)
    return _http_client


def reset_identity_client_cache() -> None:
    """Drop the cached HTTP client (tests)."""
    global _http_client
    if _http_client is not None:
        _http_client.close()
    _http_client = None


def directory_client_config_from_ring(
    config: RingConfig | None = None,
) -> tuple[DirectoryClientConfig, DirectoryTokenConfig]:
    """Map Ring settings onto the directory HTTP client and token source."""
    ring_config = config or get_config()
    timeout = ring_config.AUTH_DUAL_SYNC_TIMEOUT_SECONDS
    return (
        DirectoryClientConfig(
            base_url=ring_config.IDENTITY_SERVICE_BASE_URL,
            timeout_seconds=timeout,
        ),
        DirectoryTokenConfig(
            token_url=ring_config.GENESIS_AUTHN_TOKEN_URL,
            client_id=ring_config.GENESIS_DIRECTORY_CLIENT_ID,
            private_key_pem=ring_config.GENESIS_DIRECTORY_PRIVATE_KEY,
            resource=ring_config.GENESIS_DIRECTORY_RESOURCE,
            scope=ring_config.GENESIS_DIRECTORY_SCOPE,
            key_id=ring_config.GENESIS_DIRECTORY_KEY_ID,
            timeout_seconds=timeout,
        ),
    )


def directory_configured(config: RingConfig | None = None) -> bool:
    client_config, token_config = directory_client_config_from_ring(config)
    return client_config.configured and token_config.configured


def set_directory_client_override(
    client: DirectoryClient | None,
) -> None:
    """Tests inject a fake; pass None to restore HTTP construction."""
    global _directory_override
    _directory_override = client


def get_directory_client() -> DirectoryClient | None:
    """Return override, a cached directory client, or None if unconfigured."""
    if _directory_override is not None:
        return _directory_override
    if not directory_configured():
        return None
    client_config, token_config = directory_client_config_from_ring()
    global _directory_client
    if _directory_client is None:
        _directory_client = HttpDirectoryClient(
            client_config, DirectoryTokenSource(token_config)
        )
    return _directory_client


def reset_directory_client_cache() -> None:
    """Drop the cached directory HTTP client (tests)."""
    global _directory_client
    if _directory_client is not None:
        _directory_client.close()
    _directory_client = None
