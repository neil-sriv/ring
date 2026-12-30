from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from dev_util.dev import dev
from dev_util.setup import (
    core_hooks_path_is_set,
    machine_setup_commands,
    requirements_commands,
)


def test_requirements_install_dependencies_when_hooks_are_skipped() -> None:
    assert dev.name == "dev"
    commands = requirements_commands(install_hooks=False)
    assert commands[0] == ["uv", "sync", "--group", "dev", "--group", "ai"]
    assert ["pre-commit", "install"] not in commands
    assert commands[-1] == ["ring", "fe", "install"]


def test_requirements_install_hooks_when_hooks_path_is_unset() -> None:
    commands = requirements_commands(install_hooks=True)
    assert ["pre-commit", "install"] in commands
    assert commands[-1] == ["ring", "fe", "install"]


def test_core_hooks_path_is_set_does_not_unset_git_config(
    tmp_path: Path,
) -> None:
    subprocess.run(
        ["git", "init"],
        cwd=tmp_path,
        check=True,
        capture_output=True,
    )
    assert core_hooks_path_is_set(tmp_path) is False

    hooks_path = str(tmp_path / "hooks")
    subprocess.run(
        ["git", "config", "core.hooksPath", hooks_path],
        cwd=tmp_path,
        check=True,
    )
    assert core_hooks_path_is_set(tmp_path) is True

    remaining = subprocess.run(
        ["git", "config", "--get", "core.hooksPath"],
        cwd=tmp_path,
        check=True,
        capture_output=True,
        text=True,
    )
    assert remaining.stdout.strip() == hooks_path


def test_machine_setup_skips_network_and_ssl_when_present() -> None:
    assert (
        machine_setup_commands(
            network_exists=True,
            ssl_needed=False,
            chmod_node_key=False,
        )
        == []
    )


def test_machine_setup_creates_network_and_certs_when_missing() -> None:
    commands = machine_setup_commands(
        network_exists=False,
        ssl_needed=True,
        chmod_node_key=True,
    )
    assert commands[0] == ["docker", "network", "create", "ring-network"]
    assert ["bash", "dev_util/ssl.sh"] in commands
    assert ["chmod", "600", "certs/node.key"] in commands


def test_machine_setup_honors_ring_docker(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("RING_DOCKER", "sudo docker")
    commands = machine_setup_commands(
        network_exists=False,
        ssl_needed=False,
        chmod_node_key=False,
    )
    assert commands == [
        ["sudo", "docker", "network", "create", "ring-network"]
    ]
