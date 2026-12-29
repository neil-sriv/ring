"""Configuration management for Ring.

This module provides configuration settings for the Ring application using Pydantic's
BaseSettings. It loads configuration from environment variables and provides type-safe
access to settings like database URIs, JWT keys, and CORS origins.
"""

from __future__ import annotations

from functools import lru_cache
from typing import Annotated

from dotenv import load_dotenv
from llm_service import Configuration
from pydantic import AnyUrl, BeforeValidator, computed_field
from pydantic_settings import BaseSettings


def parse_cors(origins: str) -> list[str]:
    """Parse CORS origins from a space-separated string.

    Args:
        origins (str): Space-separated string of allowed origins

    Returns:
        list[str]: List of cleaned origin URLs
    """
    return [origin.strip() for origin in origins.split(" ")] if origins else []


class RingConfig(BaseSettings):
    """Configuration settings for Ring.

    This class defines all configuration settings for the Ring application,
    using Pydantic for validation and type safety. Settings are loaded from
    environment variables.

    Attributes:
        environment (str): Current environment (e.g., "development", "production")
        sqlalchemy_database_uri (str): Database connection string
        JWT_SIGNING_KEY (str): Key used for signing JWTs
        JWT_SIGNING_ALGORITHM (str): Algorithm used for JWT signing
        VAPID_PRIVATE_KEY (str): Private key for VAPID web push notifications
        root_path (str): Base path for API routes (default: "/api/v1")
        APP_BASE_URL (str): Public origin the web app is served on, used to
            build links in outbound email
        BUCKET_NAME (str): S3 bucket name for file storage (default: "rings3files")
        DISABLE_SCHEDULER (bool): Skip APScheduler lifespan start/shutdown
        BACKEND_CORS_ORIGINS (list[AnyUrl] | str): List of allowed CORS origins
        BACKEND_CORS_ORIGIN_REGEX (str): Regex matched against the Origin header
            to allow additional origins (e.g. per-PR preview deploys)
        SPOTIFY_CLIENT_ID (str): Spotify app client id; empty disables linking
        SPOTIFY_CLIENT_SECRET (str): Spotify app client secret
        SPOTIFY_REDIRECT_URI (str): Registered OAuth redirect URI
        IDENTITY_SERVICE_BASE_URL (str): IdP origin; empty disables HTTP
        IDP_DIRECTORY_API_TOKEN (str): Static Bearer token for identity routes
        GENESIS_AUTHN_TOKEN_URL (str): AuthN token endpoint for directory JWT
        GENESIS_DIRECTORY_CLIENT_ID (str): Confidential directory client id
        GENESIS_DIRECTORY_PRIVATE_KEY (str): PEM private key for private_key_jwt
        GENESIS_DIRECTORY_KEY_ID (str): Optional JWK kid; empty uses thumbprint
        GENESIS_DIRECTORY_RESOURCE (str): Directory resource audience
        GENESIS_DIRECTORY_SCOPE (str): Directory client-credentials scope
        AUTH_DUAL_WRITE (bool): Upsert identities on user changes
        AUTH_DUAL_READ (bool): Unused. Ongoing dual-read is removed.
        AUTH_DUAL_SYNC_TIMEOUT_SECONDS (float): Identity-service HTTP timeout
    """

    environment: str
    sqlalchemy_database_uri: str
    cockroach_database_uri: str
    JWT_SIGNING_KEY: str
    JWT_SIGNING_ALGORITHM: str
    VAPID_PRIVATE_KEY: str
    root_path: str = "/api/v1"
    # Must stay on the scheme and host the frontend is served from: the build
    # bakes in an absolute VITE_API_URL, so a link on a different origin makes
    # every API call from that page cross-origin.
    APP_BASE_URL: str = "https://ring.neilsriv.tech"
    BUCKET_NAME: str = "rings3files"
    # When true, skip APScheduler start/shutdown (used by cloud-prod-db mode so a
    # local API pointed at Cockroach Cloud does not run prod scheduled jobs).
    DISABLE_SCHEDULER: bool = False
    BACKEND_CORS_ORIGINS: Annotated[
        list[AnyUrl] | str,
        BeforeValidator(parse_cors),
    ] = []
    # Allows wildcard-style origins that can't be enumerated in
    # BACKEND_CORS_ORIGINS, e.g. Cloudflare Pages / Vercel PR preview URLs:
    # BACKEND_CORS_ORIGIN_REGEX="^https://[a-z0-9-]+\.ring-cvq\.pages\.dev$"
    BACKEND_CORS_ORIGIN_REGEX: str = ""
    # Link unfurling (rich URL previews). The fetcher is time- and
    # size-bounded to stay resilient against slow or huge pages.
    LINK_UNFURL_TIMEOUT_SECONDS: float = 5.0
    LINK_UNFURL_MAX_BYTES: int = 2_000_000
    LINK_UNFURL_MAX_REDIRECTS: int = 5
    LINK_UNFURL_USER_AGENT: str = (
        "RingLinkUnfurl/1.0 (+https://ring.neilsriv.tech)"
    )
    # In-process cache TTL for previews; set to 0 to disable caching.
    LINK_UNFURL_CACHE_TTL_SECONDS: int = 900
    # Spotify OAuth (authorization code). All three must be non-empty for
    # account linking. Leave them blank to report linking as unavailable.
    SPOTIFY_CLIENT_ID: str = ""
    SPOTIFY_CLIENT_SECRET: str = ""
    SPOTIFY_REDIRECT_URI: str = ""
    # Genesis IdP dual-sync (v2) via vendored genesis-idp. Both flags
    # default off. Dual-write and dual-read never fail the Ring request;
    # they run in BackgroundTasks with this HTTP timeout. IdP origin is
    # https://id.neilsriv.tech (prod) or http://127.0.0.1:4465 (local
    # genesis IdP). Paths are fixed in the SDK:
    # PUT/GET /api/v1/identities/{external_id}. Ring does not call AuthN.
    # Auth is Authorization: Bearer $IDP_DIRECTORY_API_TOKEN.
    IDENTITY_SERVICE_BASE_URL: str = ""
    IDP_DIRECTORY_API_TOKEN: str = ""
    # Directory calls for backfill use client_credentials + private_key_jwt.
    # Ring holds the private key; genesis stores only the public JWK.
    GENESIS_AUTHN_TOKEN_URL: str = ""
    GENESIS_DIRECTORY_CLIENT_ID: str = ""
    GENESIS_DIRECTORY_PRIVATE_KEY: str = ""
    GENESIS_DIRECTORY_KEY_ID: str = ""
    GENESIS_DIRECTORY_RESOURCE: str = "https://id.neilsriv.tech"
    GENESIS_DIRECTORY_SCOPE: str = "directory:write"
    AUTH_DUAL_WRITE: bool = False
    AUTH_DUAL_READ: bool = False
    AUTH_DUAL_SYNC_TIMEOUT_SECONDS: float = 2.0


@lru_cache
def get_config() -> RingConfig:
    """Get the Ring configuration, with caching.

    This function loads environment variables and returns a cached RingConfig
    instance. The @lru_cache decorator ensures we only load the configuration
    once per process.

    Returns:
        RingConfig: The application configuration
    """
    load_dotenv()
    return RingConfig()


def _llm_client_config(llm_config: LLMConfig) -> Configuration:
    config = Configuration(
        host="http://ring-llm:8006",
        api_key={"APIKeyHeader": llm_config.llm_service_api_key},
    )
    return config


class LLMConfig(BaseSettings):
    llm_service_api_key: str

    @computed_field
    @property
    def config(self) -> Configuration:
        return _llm_client_config(self)


@lru_cache
def get_llm_config() -> LLMConfig:
    load_dotenv()
    return LLMConfig()
