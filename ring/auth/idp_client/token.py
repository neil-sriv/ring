"""AuthN client-credentials tokens for Ring's directory client.

Ring authenticates with client_secret_basic. The access token is cached until
shortly before expiry.
"""

from __future__ import annotations

import base64
import json
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass

import jwt

# Cloudflare blocks Python-urllib's default User-Agent (403, error 1010).
USER_AGENT = "ring-directory/1.0"
_REFRESH_BEFORE_SECONDS = 30


class DirectoryTokenError(Exception):
    """Token endpoint or client secret could not produce an access token."""


@dataclass(frozen=True)
class DirectoryTokenConfig:
    token_url: str
    client_id: str
    client_secret: str
    resource: str
    scope: str
    timeout_seconds: float = 10.0

    @property
    def configured(self) -> bool:
        return bool(
            self.token_url
            and self.client_id
            and self.client_secret
            and self.resource
            and self.scope
        )


class DirectoryTokenSource:
    """Fetch and cache a directory-audience access token."""

    def __init__(self, config: DirectoryTokenConfig) -> None:
        self._config = config
        self._lock = threading.Lock()
        self._token = ""
        self._expires_at = 0.0

    def access_token(self) -> str:
        now = time.time()
        with self._lock:
            if (
                self._token
                and now < self._expires_at - _REFRESH_BEFORE_SECONDS
            ):
                return self._token
        token, expires_at = self._fetch()
        with self._lock:
            self._token = token
            self._expires_at = expires_at
            return self._token

    def _fetch(self) -> tuple[str, float]:
        body = urllib.parse.urlencode(
            {
                "grant_type": "client_credentials",
                "scope": self._config.scope,
                "resource": self._config.resource,
            }
        ).encode()
        request = urllib.request.Request(
            self._config.token_url,
            data=body,
            headers={
                "Authorization": _basic_auth(
                    self._config.client_id, self._config.client_secret
                ),
                "Content-Type": "application/x-www-form-urlencoded",
                "Accept": "application/json",
                "User-Agent": USER_AGENT,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(
                request, timeout=self._config.timeout_seconds
            ) as response:
                raw = response.read()
        except urllib.error.HTTPError as exc:
            raise DirectoryTokenError(
                f"token endpoint http {exc.code}"
            ) from exc
        except (TimeoutError, urllib.error.URLError) as exc:
            raise DirectoryTokenError("token endpoint unreachable") from exc
        try:
            payload = json.loads(raw)
        except ValueError as exc:
            raise DirectoryTokenError(
                "token endpoint returned invalid JSON"
            ) from exc
        token = (
            payload.get("access_token") if isinstance(payload, dict) else None
        )
        if not isinstance(token, str) or not token:
            raise DirectoryTokenError("token endpoint omitted access_token")
        expires_at = _token_expiry(token, payload)
        return token, expires_at


def _basic_auth(client_id: str, client_secret: str) -> str:
    raw = f"{client_id}:{client_secret}".encode()
    token = base64.b64encode(raw).decode("ascii")
    return f"Basic {token}"


def _token_expiry(token: str, payload: dict[str, object]) -> float:
    try:
        claims = jwt.decode(
            token, options={"verify_signature": False, "verify_exp": False}
        )
        exp = claims.get("exp")
        if isinstance(exp, (int, float)):
            return float(exp)
    except jwt.PyJWTError:
        pass
    expires_in = payload.get("expires_in")
    if isinstance(expires_in, (int, float)) and expires_in > 0:
        return time.time() + float(expires_in)
    raise DirectoryTokenError("access token has no expiry")
