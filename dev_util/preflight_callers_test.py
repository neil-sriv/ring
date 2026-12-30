from __future__ import annotations

import pytest
from click.testing import CliRunner

from dev_util.dev import dev
from dev_util.doctor import (
    COMPOSE_PREFLIGHT,
    DEPLOY_PREFLIGHT,
    SCRIPT_PREFLIGHT,
)


def _docker_down(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("dev_util.doctor.docker_info_ok", lambda: False)
    monkeypatch.setattr(
        "dev_util.doctor.shutil.which", lambda _: "/usr/bin/docker"
    )
    monkeypatch.setattr("dev_util.doctor.sys.platform", "darwin")


def _block_docker(monkeypatch: pytest.MonkeyPatch) -> list[list[str]]:
    calls: list[list[str]] = []

    def fake_run(cmd: list[str], **_kwargs: object) -> object:
        calls.append(list(cmd))
        raise AssertionError("docker should not run after failed preflight")

    monkeypatch.setattr("dev_util.dev.subprocess_run", fake_run)
    monkeypatch.setattr("dev_util.deploy.subprocess_run", fake_run)
    return calls


def test_compose_up_fails_before_docker(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _docker_down(monkeypatch)
    calls = _block_docker(monkeypatch)
    result = CliRunner().invoke(dev, ["compose", "up"])
    assert result.exit_code == 1
    assert "open -a OrbStack" in result.output
    assert calls == []
    assert tuple(COMPOSE_PREFLIGHT) == ("docker", "network")


def test_deploy_prod_fails_before_docker(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _docker_down(monkeypatch)
    calls = _block_docker(monkeypatch)
    result = CliRunner().invoke(dev, ["deploy", "prod"])
    assert result.exit_code == 1
    assert "open -a OrbStack" in result.output
    assert calls == []
    assert tuple(DEPLOY_PREFLIGHT) == ("docker",)


def test_deploy_host_fails_before_docker(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _docker_down(monkeypatch)
    calls = _block_docker(monkeypatch)
    result = CliRunner().invoke(dev, ["deploy", "host"])
    assert result.exit_code == 1
    assert "open -a OrbStack" in result.output
    assert calls == []


def test_run_script_fails_before_docker(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _docker_down(monkeypatch)
    calls = _block_docker(monkeypatch)
    result = CliRunner().invoke(
        dev,
        ["run", "script", "--script", "ring/scripts/example.py"],
    )
    assert result.exit_code == 1
    assert "open -a OrbStack" in result.output
    assert calls == []
    assert tuple(SCRIPT_PREFLIGHT) == ("docker", "network")
