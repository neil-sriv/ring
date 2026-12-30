"""Tests for the one-time genesis subject compare script."""

from __future__ import annotations

import pytest
from loguru import logger

from ring.auth.dual_sync.shadow import ShadowError
from ring.auth.idp_client.directory import (
    FakeDirectoryClient,
    format_created_at,
)
from ring.auth.idp_client.factory import set_directory_client_override
from ring.scripts.dependencies import ScriptDependencies
from ring.scripts.parties.compare_genesis_subjects import run_script
from ring.tests.factories.parties.user_factory import UserFactory
from ring.tests.unit.scripts.script_tester import ScriptTestBase


class TestCompareGenesisSubjects(ScriptTestBase):
    def setup_method(self) -> None:
        self.fake = FakeDirectoryClient()
        set_directory_client_override(self.fake)

    def teardown_method(self) -> None:
        set_directory_client_override(None)

    def test_matching_subjects_pass(
        self, script_deps: ScriptDependencies
    ) -> None:
        user = UserFactory.create()
        user.genesis_sub = "usr_compare01"
        script_deps.db.commit()
        self.fake.seed(
            subject_id=user.genesis_sub,
            email=user.email,
            name=user.name,
            hashed_password=user.hashed_password,
            created_at=format_created_at(user.created_at),
        )
        result = self.run(run_script, deps=script_deps)
        assert result["matched"] == 1
        assert result["drifted"] == 0
        assert result["preexisting_differences"] == []
        assert self.fake.subject_gets == [user.genesis_sub]

    def test_field_mismatch_fails(
        self, script_deps: ScriptDependencies
    ) -> None:
        user = UserFactory.create()
        user.genesis_sub = "usr_compare02"
        script_deps.db.commit()
        self.fake.seed(
            subject_id=user.genesis_sub,
            email="other@example.com",
            name=user.name,
            hashed_password=user.hashed_password,
            created_at=format_created_at(user.created_at),
        )
        with pytest.raises(ShadowError, match="drifted"):
            self.run(run_script, deps=script_deps)

    def test_missing_genesis_sub_fails(
        self, script_deps: ScriptDependencies
    ) -> None:
        UserFactory.create()
        script_deps.db.commit()
        with pytest.raises(ShadowError, match="missing genesis_sub"):
            self.run(run_script, deps=script_deps)

    def test_trimmed_and_blank_names_match(
        self, script_deps: ScriptDependencies
    ) -> None:
        padded = UserFactory.create()
        padded.name = "Smit "
        padded.genesis_sub = "usr_compare03"
        blank = UserFactory.create()
        blank.name = "   "
        blank.genesis_sub = "usr_compare04"
        script_deps.db.commit()
        self.fake.seed(
            subject_id=padded.genesis_sub,
            email=padded.email,
            name="Smit",
            hashed_password=padded.hashed_password,
            created_at=format_created_at(padded.created_at),
        )
        self.fake.seed(
            subject_id=blank.genesis_sub,
            email=blank.email,
            name=None,
            hashed_password=blank.hashed_password,
            created_at=format_created_at(blank.created_at),
        )
        result = self.run(run_script, deps=script_deps)
        assert result["matched"] == 2
        assert result["drifted"] == 0
        assert result["preexisting_differences"] == []

    def test_preexisting_name_and_created_at_are_reported(
        self, script_deps: ScriptDependencies
    ) -> None:
        user = UserFactory.create()
        user.name = "Neil"
        user.genesis_sub = "usr_yhLMTbFagMnr1gfr"
        script_deps.db.commit()
        self.fake.seed(
            subject_id=user.genesis_sub,
            email=user.email,
            name="Neil Srivastava",
            hashed_password=user.hashed_password,
            created_at="2020-01-01T00:00:00Z",
        )
        captured: list[str] = []
        handler_id = logger.add(lambda message: captured.append(str(message)))
        try:
            result = self.run(run_script, deps=script_deps)
        finally:
            logger.remove(handler_id)
        assert result["matched"] == 0
        assert result["drifted"] == 0
        assert result["preexisting_differences"] == [
            {
                "email": user.email,
                "genesis_sub": user.genesis_sub,
                "fields": ["name", "created_at"],
            }
        ]
        done = [line for line in captured if "genesis compare done" in line]
        assert len(done) == 1
        assert str(result) in done[0]

    def test_preexisting_email_mismatch_still_fails(
        self, script_deps: ScriptDependencies
    ) -> None:
        user = UserFactory.create()
        user.genesis_sub = "usr_compare05"
        script_deps.db.commit()
        self.fake.seed(
            subject_id=user.genesis_sub,
            email="other@example.com",
            name=user.name,
            hashed_password=user.hashed_password,
            created_at="2020-01-01T00:00:00Z",
        )
        with pytest.raises(ShadowError, match="drifted"):
            self.run(run_script, deps=script_deps)

    def test_preexisting_credential_mismatch_still_fails(
        self, script_deps: ScriptDependencies
    ) -> None:
        user = UserFactory.create()
        user.genesis_sub = "usr_compare06"
        script_deps.db.commit()
        self.fake.seed(
            subject_id=user.genesis_sub,
            email=user.email,
            name="Other",
            hashed_password=None,
            created_at="2020-01-01T00:00:00Z",
        )
        with pytest.raises(ShadowError, match="drifted"):
            self.run(run_script, deps=script_deps)

    def test_minted_subject_name_mismatch_still_fails(
        self, script_deps: ScriptDependencies
    ) -> None:
        user = UserFactory.create()
        user.name = "Neil"
        user.genesis_sub = "usr_compare07"
        script_deps.db.commit()
        self.fake.seed(
            subject_id=user.genesis_sub,
            email=user.email,
            name="Someone Else",
            hashed_password=user.hashed_password,
            created_at=format_created_at(user.created_at),
        )
        with pytest.raises(ShadowError, match="drifted"):
            self.run(run_script, deps=script_deps)
