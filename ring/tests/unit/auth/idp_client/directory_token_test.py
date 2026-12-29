"""Directory private_key_jwt assertion and token cache."""

from __future__ import annotations

import json
import urllib.parse
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

from ring.auth.idp_client.token import (
    DirectoryTokenConfig,
    DirectoryTokenSource,
)


def _rsa_pem() -> str:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    return key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode()


class _TokenHandler(BaseHTTPRequestHandler):
    last_form: dict[str, str] = {}

    def do_POST(self) -> None:  # noqa: N802
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length).decode()
        form = dict(
            part.split("=", 1) for part in raw.split("&") if "=" in part
        )
        _TokenHandler.last_form = {key: value for key, value in form.items()}
        body = json.dumps(
            {
                "access_token": "directory-access-token",
                "expires_in": 300,
                "token_type": "Bearer",
            }
        ).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:
        return None


def test_token_request_uses_private_key_jwt_and_directory_resource() -> None:
    server = HTTPServer(("127.0.0.1", 0), _TokenHandler)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        host, port = server.server_address[:2]
        token_url = f"http://{host}:{port}/oauth/token"
        source = DirectoryTokenSource(
            DirectoryTokenConfig(
                token_url=token_url,
                client_id="ring-directory",
                private_key_pem=_rsa_pem(),
                resource="https://id.neilsriv.tech",
                scope="directory:write",
            )
        )
        token = source.access_token()
        assert token
        assert source.access_token() == token
        form = {
            key: urllib.parse.unquote(value)
            for key, value in _TokenHandler.last_form.items()
        }
        assert form["grant_type"] == "client_credentials"
        assert form["client_id"] == "ring-directory"
        assert form["scope"] == "directory:write"
        assert form["resource"] == "https://id.neilsriv.tech"
        assertion = form["client_assertion"]
        header = jwt.get_unverified_header(assertion)
        claims = jwt.decode(assertion, options={"verify_signature": False})
        assert header["alg"] == "RS256"
        assert claims["iss"] == "ring-directory"
        assert claims["sub"] == "ring-directory"
        assert claims["aud"] == token_url
        assert claims["jti"]
    finally:
        server.shutdown()
