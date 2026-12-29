"""AuthN client-credentials tokens for Ring's directory client.

Ring authenticates with private_key_jwt. The access token is cached until
shortly before expiry.
"""

from __future__ import annotations

import hashlib
import json
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from dataclasses import dataclass

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from jwt.algorithms import ECAlgorithm, RSAAlgorithm

_ASSERTION_TYPE = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer"
_REFRESH_BEFORE_SECONDS = 30
_ASSERTION_TTL_SECONDS = 60


class DirectoryTokenError(Exception):
    """Token endpoint or private key could not produce an access token."""


@dataclass(frozen=True)
class DirectoryTokenConfig:
    token_url: str
    client_id: str
    private_key_pem: str
    resource: str
    scope: str
    key_id: str = ""
    timeout_seconds: float = 2.0

    @property
    def configured(self) -> bool:
        return bool(
            self.token_url
            and self.client_id
            and self.private_key_pem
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
        self._key = _load_private_key(config.private_key_pem)
        self._alg = _algorithm_for(self._key)
        self._kid = config.key_id or _thumbprint(self._key)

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
        assertion = self._assertion()
        body = urllib.parse.urlencode(
            {
                "grant_type": "client_credentials",
                "client_id": self._config.client_id,
                "client_assertion_type": _ASSERTION_TYPE,
                "client_assertion": assertion,
                "scope": self._config.scope,
                "resource": self._config.resource,
            }
        ).encode()
        request = urllib.request.Request(
            self._config.token_url,
            data=body,
            headers={
                "Content-Type": "application/x-www-form-urlencoded",
                "Accept": "application/json",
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

    def _assertion(self) -> str:
        now = int(time.time())
        return jwt.encode(
            {
                "iss": self._config.client_id,
                "sub": self._config.client_id,
                "aud": self._config.token_url,
                "jti": uuid.uuid4().hex,
                "iat": now,
                "exp": now + _ASSERTION_TTL_SECONDS,
            },
            self._key,
            algorithm=self._alg,
            headers={"kid": self._kid, "typ": "JWT"},
        )


def _normalize_pem(raw: str) -> bytes:
    text = raw.strip().replace("\\n", "\n")
    return text.encode()


def _load_private_key(
    pem: str,
) -> rsa.RSAPrivateKey | ec.EllipticCurvePrivateKey:
    try:
        key = serialization.load_pem_private_key(
            _normalize_pem(pem), password=None
        )
    except ValueError as exc:
        raise DirectoryTokenError("directory private key is invalid") from exc
    if isinstance(key, (rsa.RSAPrivateKey, ec.EllipticCurvePrivateKey)):
        return key
    raise DirectoryTokenError("directory private key must be RSA or EC")


def _algorithm_for(
    key: rsa.RSAPrivateKey | ec.EllipticCurvePrivateKey,
) -> str:
    if isinstance(key, rsa.RSAPrivateKey):
        return "RS256"
    if isinstance(key.curve, ec.SECP256R1):
        return "ES256"
    raise DirectoryTokenError("directory private key curve is unsupported")


def _thumbprint(
    key: rsa.RSAPrivateKey | ec.EllipticCurvePrivateKey,
) -> str:
    public = key.public_key()
    if isinstance(key, rsa.RSAPrivateKey):
        jwk = json.loads(RSAAlgorithm.to_jwk(public))
        members = {"e": jwk["e"], "kty": "RSA", "n": jwk["n"]}
    else:
        jwk = json.loads(ECAlgorithm.to_jwk(public))
        members = {
            "crv": jwk["crv"],
            "kty": "EC",
            "x": jwk["x"],
            "y": jwk["y"],
        }
    digest = jwt.utils.base64url_encode(
        hashlib.sha256(
            json.dumps(members, separators=(",", ":"), sort_keys=True).encode()
        ).digest()
    )
    return digest.decode()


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
