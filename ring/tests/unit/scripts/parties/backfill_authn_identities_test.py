"""Tests for the genesis_sub backfill script."""

from __future__ import annotations

import pytest

from ring.auth.dual_sync.shadow import ShadowError, require_unique_emails
from ring.auth.idp_client.directory import (
    FakeDirectoryClient,
    format_created_at,
)
from ring.auth.idp_client.factory import set_directory_client_override
from ring.parties.models.user_model import User
from ring.scripts.dependencies import ScriptDependencies
from ring.scripts.parties.backfill_authn_identities import run_script
from ring.tests.factories.parties.user_factory import UserFactory
from ring.tests.unit.scripts.script_tester import ScriptTestBase


class TestBackfillGenesisSubjects(ScriptTestBase):
    def setup_method(self) -> None:
        self.fake = FakeDirectoryClient()
        set_directory_client_override(self.fake)

    def teardown_method(self) -> None:
        set_directory_client_override(None)

    def test_email_match_stores_existing_subject(
        self, script_deps: ScriptDependencies
    ) -> None:
        user = UserFactory.create()
        script_deps.db.commit()
        self.fake.seed(
            subject_id="usr_existing1",
            email=user.email,
            name=user.name,
            hashed_password=None,
            created_at=format_created_at(user.created_at),
        )
        result = self.run(run_script, dry_run=False, deps=script_deps)
        script_deps.db.refresh(user)
        assert result["matched"] == 1
        assert result["created"] == 0
        assert user.genesis_sub == "usr_existing1"
        assert self.fake.create_calls == []

    def test_missing_email_creates_subject(
        self, script_deps: ScriptDependencies
    ) -> None:
        user = UserFactory.create()
        script_deps.db.commit()
        result = self.run(run_script, dry_run=False, deps=script_deps)
        script_deps.db.refresh(user)
        assert result["created"] == 1
        assert user.genesis_sub is not None
        assert user.genesis_sub.startswith("usr_")
        payload = self.fake.create_calls[0]
        assert payload.email == user.email
        assert payload.hashed_password == user.hashed_password
        assert payload.hashed_password.startswith("$")
        assert "api_identifier" not in payload.request_body()
        assert user.api_identifier not in str(payload.request_body())

    def test_dry_run_does_not_write(
        self, script_deps: ScriptDependencies
    ) -> None:
        user = UserFactory.create()
        script_deps.db.commit()
        result = self.run(run_script, dry_run=True, deps=script_deps)
        script_deps.db.refresh(user)
        assert result["created"] == 1
        assert user.genesis_sub is None
        assert self.fake.create_calls == []

    def test_already_linked_user_is_skipped(
        self, script_deps: ScriptDependencies
    ) -> None:
        user = UserFactory.create()
        user.genesis_sub = "usr_alreadylinked"
        script_deps.db.commit()
        result = self.run(run_script, dry_run=False, deps=script_deps)
        assert result["skipped"] == 1
        assert self.fake.email_gets == []
        assert self.fake.create_calls == []

    def test_missing_email_fails_loudly(
        self, script_deps: ScriptDependencies
    ) -> None:
        user = UserFactory.create()
        user.email = ""
        script_deps.db.commit()
        with pytest.raises(ShadowError, match="missing email"):
            self.run(run_script, dry_run=False, deps=script_deps)

    def test_duplicate_email_fails_loudly(self) -> None:
        first = User(email="dup@example.com", name="A", hashed_password="x")
        second = User(email="Dup@example.com", name="B", hashed_password="y")
        first.id = 1
        second.id = 2
        with pytest.raises(ShadowError, match="duplicate"):
            require_unique_emails([first, second])
