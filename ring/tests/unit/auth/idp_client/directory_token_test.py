"""Directory client_secret_basic token request and cache."""

from __future__ import annotations

import base64
import json
import urllib.parse
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread

from ring.auth.idp_client.token import (
    USER_AGENT,
    DirectoryTokenConfig,
    DirectoryTokenSource,
)


def assert_ring_user_agent(user_agent: str) -> None:
    assert user_agent
    assert "Python-urllib" not in user_agent
    assert user_agent == USER_AGENT


class _TokenHandler(BaseHTTPRequestHandler):
    last_form: dict[str, str] = {}
    last_authorization: str = ""
    last_user_agent: str = ""

    def do_POST(self) -> None:  # noqa: N802
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length).decode()
        form = dict(
            part.split("=", 1) for part in raw.split("&") if "=" in part
        )
        _TokenHandler.last_form = {key: value for key, value in form.items()}
        _TokenHandler.last_authorization = self.headers.get(
            "Authorization", ""
        )
        _TokenHandler.last_user_agent = self.headers.get("User-Agent", "")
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


def test_token_request_uses_client_secret_basic_and_directory_resource() -> (
    None
):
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
                client_secret="directory-secret",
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
        assert form["scope"] == "directory:write"
        assert form["resource"] == "https://id.neilsriv.tech"
        assert "client_id" not in form
        assert "client_secret" not in form
        assert "client_assertion" not in form
        scheme, encoded = _TokenHandler.last_authorization.split(" ", 1)
        assert scheme == "Basic"
        decoded = base64.b64decode(encoded).decode()
        assert decoded == "ring-directory:directory-secret"
    finally:
        server.shutdown()


def test_token_request_user_agent_is_not_missing_or_urllib_default() -> None:
    server = HTTPServer(("127.0.0.1", 0), _TokenHandler)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        host, port = server.server_address[:2]
        source = DirectoryTokenSource(
            DirectoryTokenConfig(
                token_url=f"http://{host}:{port}/oauth/token",
                client_id="ring-directory",
                client_secret="directory-secret",
                resource="https://id.neilsriv.tech",
                scope="directory:write",
            )
        )
        source.access_token()
        assert_ring_user_agent(_TokenHandler.last_user_agent)
    finally:
        server.shutdown()
