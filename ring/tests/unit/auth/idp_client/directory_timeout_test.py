"""Directory token and subject HTTP timeouts default to 10 seconds."""

from __future__ import annotations

import json
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread

import pytest

from ring.auth.idp_client.directory import (
    DirectoryClientConfig,
    HttpDirectoryClient,
)
from ring.auth.idp_client.factory import directory_client_config_from_ring
from ring.auth.idp_client.token import (
    DirectoryTokenConfig,
    DirectoryTokenSource,
)
from ring.fastapp.config import RingConfig

_DELAY_SECONDS = 3.0
_SUBJECT = {
    "id": "usr_genesis0001",
    "email": "ada@example.com",
    "name": "Ada",
    "credential_present": True,
    "created_at": "2026-01-01T00:00:00Z",
    "updated_at": "2026-01-01T00:00:00Z",
    "email_verified": True,
}


def _ring_config() -> RingConfig:
    return RingConfig(
        environment="test",
        sqlalchemy_database_uri="postgresql://unused:unused@db/unused",
        cockroach_database_uri="cockroachdb://unused:unused@db/unused",
        JWT_SIGNING_KEY="test-signing-key",
        JWT_SIGNING_ALGORITHM="HS256",
        VAPID_PRIVATE_KEY="test-vapid-key",
    )


class _SlowTokenHandler(BaseHTTPRequestHandler):
    def do_POST(self) -> None:  # noqa: N802
        length = int(self.headers.get("Content-Length", "0"))
        self.rfile.read(length)
        time.sleep(_DELAY_SECONDS)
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


class _SlowDirectoryHandler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:  # noqa: N802
        time.sleep(_DELAY_SECONDS)
        body = json.dumps(_SUBJECT).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:
        return None


def test_directory_timeouts_default_to_ten_seconds(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("AUTH_DUAL_SYNC_TIMEOUT_SECONDS", raising=False)
    client_config, token_config = directory_client_config_from_ring(
        _ring_config()
    )
    assert token_config.timeout_seconds == 10.0
    assert client_config.timeout_seconds == 10.0
    assert (
        DirectoryTokenConfig(
            token_url="http://127.0.0.1/oauth/token",
            client_id="ring-directory",
            client_secret="directory-secret",
            resource="https://id.neilsriv.tech",
            scope="directory:write",
        ).timeout_seconds
        == 10.0
    )
    assert (
        DirectoryClientConfig(base_url="http://127.0.0.1").timeout_seconds
        == 10.0
    )


def test_token_request_waits_past_two_seconds() -> None:
    server = HTTPServer(("127.0.0.1", 0), _SlowTokenHandler)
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
        assert source.access_token() == "directory-access-token"
    finally:
        server.shutdown()


def test_subject_request_waits_past_two_seconds(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    server = HTTPServer(("127.0.0.1", 0), _SlowDirectoryHandler)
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
        assert subject.id == "usr_genesis0001"
    finally:
        server.shutdown()
