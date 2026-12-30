"""Directory HTTP requests send a Cloudflare-safe User-Agent."""

from __future__ import annotations

import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread

import pytest

from ring.auth.idp_client.directory import (
    DirectoryClientConfig,
    HttpDirectoryClient,
    SubjectCreate,
)
from ring.auth.idp_client.token import (
    USER_AGENT,
    DirectoryTokenConfig,
    DirectoryTokenSource,
)

_HASH = "$2b$12$abcdefghijklmnopqrstuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu"
_SUBJECT = {
    "id": "usr_genesis0001",
    "email": "ada@example.com",
    "name": "Ada",
    "credential_present": True,
    "created_at": "2026-01-01T00:00:00Z",
    "updated_at": "2026-01-01T00:00:00Z",
    "email_verified": True,
}


class _DirectoryHandler(BaseHTTPRequestHandler):
    last_user_agent: str = ""
    last_method: str = ""

    def do_GET(self) -> None:  # noqa: N802
        self._record_and_reply()

    def do_POST(self) -> None:  # noqa: N802
        length = int(self.headers.get("Content-Length", "0"))
        self.rfile.read(length)
        self._record_and_reply()

    def _record_and_reply(self) -> None:
        _DirectoryHandler.last_user_agent = self.headers.get("User-Agent", "")
        _DirectoryHandler.last_method = self.command
        body = json.dumps(_SUBJECT).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:
        return None


def _assert_ring_user_agent(user_agent: str) -> None:
    assert user_agent
    assert "Python-urllib" not in user_agent
    assert user_agent == USER_AGENT


def test_directory_http_user_agent_is_not_missing_or_urllib_default(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    server = HTTPServer(("127.0.0.1", 0), _DirectoryHandler)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        host, port = server.server_address[:2]
        tokens = DirectoryTokenSource(
            DirectoryTokenConfig(
                token_url="http://127.0.0.1:1/oauth/token",
                client_id="ring-directory",
                client_secret="directory-secret",
                resource="https://id.neilsriv.tech",
                scope="directory:write",
            )
        )
        monkeypatch.setattr(
            tokens, "access_token", lambda: "directory-access-token"
        )
        client = HttpDirectoryClient(
            DirectoryClientConfig(base_url=f"http://{host}:{port}"),
            tokens,
        )
        subject = client.get_by_email("ada@example.com")
        assert subject is not None
        assert _DirectoryHandler.last_method == "GET"
        _assert_ring_user_agent(_DirectoryHandler.last_user_agent)

        created = client.create_subject(
            SubjectCreate(
                email="ada@example.com",
                name="Ada",
                hashed_password=_HASH,
                created_at="2026-01-01T00:00:00Z",
            )
        )
        assert created.id == "usr_genesis0001"
        assert _DirectoryHandler.last_method == "POST"
        _assert_ring_user_agent(_DirectoryHandler.last_user_agent)
    finally:
        server.shutdown()
