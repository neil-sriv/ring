"""API dual-write: flag off by default; directory fake when on."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from ring.auth.dual_sync.metrics import metrics
from ring.auth.dual_sync.service import LocalIdentity, run_identity_upsert
from ring.auth.idp_client.directory import (
    FakeDirectoryClient,
    format_created_at,
)
from ring.auth.idp_client.factory import set_directory_client_override
from ring.fastapp.config import get_config
from ring.parties.models.user_model import User
from ring.tests.factories.parties.invite_factory import InviteFactory
from ring.tests.factories.parties.user_factory import UserFactory
from ring.tests.unit.conftest import TClientForUser

HASH = "$2b$12$" + ("a" * 53)


@pytest.fixture
def fake_directory() -> FakeDirectoryClient:
    fake = FakeDirectoryClient()
    set_directory_client_override(fake)
    metrics.reset()
    yield fake
    set_directory_client_override(None)
    metrics.reset()


def _enable_dual(
    monkeypatch: pytest.MonkeyPatch,
    *,
    write: bool = False,
    read: bool = False,
) -> None:
    config = get_config()
    monkeypatch.setattr(config, "AUTH_DUAL_WRITE", write)
    monkeypatch.setattr(config, "AUTH_DUAL_READ", read)


def _link_user(user: User, fake: FakeDirectoryClient) -> None:
    user.genesis_sub = f"usr_linked{user.id:04d}xx"
    fake.seed(
        subject_id=user.genesis_sub,
        email=user.email,
        name=user.name,
        hashed_password=user.hashed_password,
        created_at=format_created_at(user.created_at),
    )


def test_flags_default_off() -> None:
    config = get_config()
    assert config.AUTH_DUAL_WRITE is False
    assert config.IDENTITY_SERVICE_BASE_URL == ""
    assert config.GENESIS_DIRECTORY_CLIENT_SECRET == ""


def test_create_user_does_not_dual_write_when_flag_off(
    unauthenticated_client: TestClient,
    faker,
    fake_directory: FakeDirectoryClient,
) -> None:
    email, name, password = faker.email(), faker.name(), faker.password()
    response = unauthenticated_client.post(
        "/parties/user",
        json={"email": email, "name": name, "password": password},
    )
    assert response.status_code == 201
    assert fake_directory.create_calls == []


def test_create_user_posts_subject_and_stores_genesis_sub(
    unauthenticated_client: TestClient,
    faker,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    fake_directory: FakeDirectoryClient,
) -> None:
    _enable_dual(monkeypatch, write=True)
    email, name, password = faker.email(), faker.name(), faker.password()
    response = unauthenticated_client.post(
        "/parties/user",
        json={"email": email, "name": name, "password": password},
    )
    assert response.status_code == 201
    db_session.expire_all()
    user = db_session.query(User).filter(User.email == email).one()
    assert len(fake_directory.create_calls) == 1
    payload = fake_directory.create_calls[0]
    body = payload.request_body()
    assert "api_identifier" not in body
    assert user.api_identifier not in str(body)
    assert payload.hashed_password == user.hashed_password
    assert payload.hashed_password.startswith("$")
    assert payload.hashed_password != password
    assert payload.created_at
    assert user.genesis_sub is not None
    assert user.genesis_sub.startswith("usr_")
    assert metrics.snapshot().write_successes == 1


def test_create_user_links_existing_directory_email(
    unauthenticated_client: TestClient,
    faker,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    fake_directory: FakeDirectoryClient,
) -> None:
    _enable_dual(monkeypatch, write=True)
    email, name, password = faker.email(), faker.name(), faker.password()
    fake_directory.seed(
        subject_id="usr_invitedapi1",
        email=email,
        name="Invited",
        hashed_password=None,
        created_at="2024-01-15T12:00:00Z",
    )
    response = unauthenticated_client.post(
        "/parties/user",
        json={"email": email, "name": name, "password": password},
    )
    assert response.status_code == 201
    db_session.expire_all()
    user = db_session.query(User).filter(User.email == email).one()
    assert fake_directory.create_calls == []
    assert user.genesis_sub == "usr_invitedapi1"
    assert fake_directory.put_calls[0][0] == "usr_invitedapi1"
    assert (
        fake_directory.put_calls[0][1].hashed_password == user.hashed_password
    )


def test_dual_write_failure_does_not_fail_signup(
    unauthenticated_client: TestClient,
    faker,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    fake_directory: FakeDirectoryClient,
) -> None:
    _enable_dual(monkeypatch, write=True)
    fake_directory.fail_writes = True
    email, name, password = faker.email(), faker.name(), faker.password()
    response = unauthenticated_client.post(
        "/parties/user",
        json={"email": email, "name": name, "password": password},
    )
    assert response.status_code == 201
    db_session.expire_all()
    user = db_session.query(User).filter(User.email == email).one()
    assert user.genesis_sub is None
    assert metrics.snapshot().write_failures == 1


def test_register_dual_writes(
    unauthenticated_client: TestClient,
    faker,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    fake_directory: FakeDirectoryClient,
) -> None:
    _enable_dual(monkeypatch, write=True)
    invite = InviteFactory.create()
    db_session.commit()
    password = faker.password()
    response = unauthenticated_client.post(
        f"/parties/register/{invite.one_time_token.token}",
        json={
            "email": invite.email,
            "name": faker.name(),
            "password": password,
        },
    )
    assert response.status_code == 200
    assert fake_directory.create_calls[0].hashed_password.startswith("$")
    assert fake_directory.create_calls[0].hashed_password != password
    db_session.expire_all()
    user = db_session.query(User).filter(User.email == invite.email).one()
    assert user.genesis_sub is not None


def test_login_does_not_dual_read(
    unauthenticated_client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    fake_directory: FakeDirectoryClient,
) -> None:
    _enable_dual(monkeypatch, read=True)
    user = UserFactory.create(password="test-password")
    db_session.commit()
    response = unauthenticated_client.post(
        "/login/access-token",
        data={"username": user.email, "password": "test-password"},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["token_type"] == "bearer"
    assert "email" not in body
    assert fake_directory.subject_gets == []
    assert fake_directory.email_gets == []


def test_me_does_not_dual_read(
    get_client_for_user: TClientForUser,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    fake_directory: FakeDirectoryClient,
) -> None:
    _enable_dual(monkeypatch, read=True)
    user = UserFactory.create()
    db_session.commit()
    client = get_client_for_user(user)
    response = client.get("/parties/me")
    assert response.status_code == 200
    assert response.json()["email"] == user.email
    assert "genesis_sub" not in response.json()
    assert fake_directory.subject_gets == []


def test_update_me_puts_subject(
    authenticated_client: TestClient,
    current_user: User,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    fake_directory: FakeDirectoryClient,
) -> None:
    _enable_dual(monkeypatch, write=True)
    _link_user(current_user, fake_directory)
    db_session.commit()
    response = authenticated_client.patch(
        "/parties/me",
        json={"name": "New Name"},
    )
    assert response.status_code == 200
    subject_id, payload = fake_directory.put_calls[0]
    assert subject_id == current_user.genesis_sub
    assert payload.name == "New Name"
    assert payload.hashed_password == current_user.hashed_password
    assert "api_identifier" not in payload.request_body()


def test_password_change_puts_hash_not_plaintext(
    authenticated_client: TestClient,
    current_user: User,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    fake_directory: FakeDirectoryClient,
) -> None:
    _enable_dual(monkeypatch, write=True)
    _link_user(current_user, fake_directory)
    db_session.commit()
    response = authenticated_client.patch(
        "/parties/me/password",
        json={
            "current_password": "password",
            "new_password": "newer-password",
        },
    )
    assert response.status_code == 200
    _, payload = fake_directory.put_calls[0]
    assert payload.hashed_password.startswith("$")
    assert payload.hashed_password != "newer-password"
    assert payload.hashed_password == current_user.hashed_password


@pytest.mark.admin(True)
def test_admin_edit_puts_subject(
    authenticated_client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    fake_directory: FakeDirectoryClient,
) -> None:
    _enable_dual(monkeypatch, write=True)
    user = UserFactory.create()
    db_session.commit()
    _link_user(user, fake_directory)
    db_session.commit()
    response = authenticated_client.patch(
        f"/parties/user/{user.api_identifier}",
        json={"name": "Admin Set"},
    )
    assert response.status_code == 200
    assert fake_directory.put_calls[0][1].name == "Admin Set"
    fake_directory.put_calls.clear()
    admin_resp = authenticated_client.patch(
        f"/parties/{user.api_identifier}/admin"
    )
    assert admin_resp.status_code == 200
    assert fake_directory.put_calls[0][0] == user.genesis_sub
    assert "admin" not in fake_directory.put_calls[0][1].request_body()


def test_stats_requires_admin(
    authenticated_client: TestClient,
) -> None:
    response = authenticated_client.get("/auth/dual-sync/stats")
    assert response.status_code == 403


@pytest.mark.admin(True)
def test_stats_endpoint_reports_counts(
    authenticated_client: TestClient,
    fake_directory: FakeDirectoryClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _enable_dual(monkeypatch, write=True, read=True)
    fake_directory.seed(
        subject_id="usr_statstat1",
        email="s@example.com",
        name="S",
        hashed_password=HASH,
        created_at=format_created_at(datetime.now(UTC)),
    )
    run_identity_upsert(
        LocalIdentity(
            user_id=1,
            external_id="usr_statstat",
            email="s@example.com",
            name="S",
            hashed_password=HASH,
            admin=False,
            created_at=datetime.now(UTC),
            genesis_sub="usr_statstat1",
        )
    )
    response = authenticated_client.get("/auth/dual-sync/stats")
    assert response.status_code == 200
    body = response.json()
    assert body["dual_write_enabled"] is True
    assert body["write_successes"] == 1
    assert body["write_success_rate"] == 1.0
