"""Tests for the one-time genesis subject compare script."""

from __future__ import annotations

import pytest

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
