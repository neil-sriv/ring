from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any

import click

from dev_util.dev import cmd_run, dev_group

SETUP_DIR = Path(__file__).resolve().parents[1]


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
    return requirements_commands(install_hooks=install_hooks)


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
