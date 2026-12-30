from __future__ import annotations

import os
import shlex
import subprocess
from pathlib import Path
from typing import Any

import click

from dev_util.dev import cmd_run, dev_group

SETUP_DIR = Path(__file__).resolve().parents[1]
NETWORK_NAME = "ring-network"


def docker_prefix() -> list[str]:
    return shlex.split(os.environ.get("RING_DOCKER", "docker"))


def ring_network_exists() -> bool:
    try:
        result = subprocess.run(
            [*docker_prefix(), "network", "inspect", NETWORK_NAME],
            check=False,
            capture_output=True,
            timeout=10,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0


def localhost_certs_present(root: Path) -> bool:
    return (root / "localhost.crt").is_file() and (
        root / "localhost.key"
    ).is_file()


def machine_setup_commands(
    *,
    network_exists: bool,
    ssl_needed: bool,
    chmod_node_key: bool,
) -> list[list[str]]:
    commands: list[list[str]] = []
    if not network_exists:
        commands.append([*docker_prefix(), "network", "create", NETWORK_NAME])
    if ssl_needed:
        commands.append(["bash", "dev_util/ssl.sh"])
    if chmod_node_key:
        commands.append(["chmod", "600", "certs/node.key"])
    return commands


def core_hooks_path_is_set(cwd: Path | None = None) -> bool:
    result = subprocess.run(
        ["git", "config", "--get", "core.hooksPath"],
        cwd=cwd or SETUP_DIR,
        check=False,
        capture_output=True,
        text=True,
    )
    return result.returncode == 0


def requirements_commands(*, install_hooks: bool) -> list[list[str]]:
    commands: list[list[str]] = [
        ["uv", "sync", "--group", "dev", "--group", "ai"],
        [
            "uv",
            "pip",
            "compile",
            "--group",
            "dev",
            "--group",
            "ai",
            "-o",
            "ring/requirements.txt",
            "pyproject.toml",
        ],
    ]
    if install_hooks:
        commands.append(["pre-commit", "install"])
    commands.append(["ring", "fe", "install"])
    return commands


@dev_group("setup")
@click.pass_context
def setup(ctx: click.Context) -> None:
    pass


@cmd_run("requirements", setup, cwd=SETUP_DIR)
def requirements(
    ctx: click.Context,
    *args: list[Any],
    **kwargs: dict[Any, Any],
) -> list[list[str]]:
    install_hooks = not core_hooks_path_is_set()
    if not install_hooks:
        click.echo(
            "Skipping pre-commit install because core.hooksPath is set.",
            err=True,
        )
    commands = requirements_commands(install_hooks=install_hooks)
    commands.extend(
        machine_setup_commands(
            network_exists=ring_network_exists(),
            ssl_needed=not localhost_certs_present(SETUP_DIR),
            chmod_node_key=(SETUP_DIR / "certs" / "node.key").is_file(),
        )
    )
    return commands


@cmd_run("local-ssl", setup, cwd=SETUP_DIR)
def local_ssl(
    ctx: click.Context,
    *args: list[Any],
    **kwargs: dict[Any, Any],
) -> list[str]:
    return [
        "bash",
        "dev_util/ssl.sh",
    ]
