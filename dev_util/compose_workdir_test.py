from __future__ import annotations

from dev_util.dev import dev
from dev_util.run import run_script, run_shell


def _option_default(command: object, name: str) -> object:
    for param in command.params:  # type: ignore[attr-defined]
        if param.name == name:
            return param.default
    raise AssertionError(name)


def test_run_script_and_shell_pin_src_workdir() -> None:
    assert dev.name == "dev"
    assert _option_default(run_script, "directory") == ""
    assert _option_default(run_shell, "directory") == ""


def test_empty_directory_pins_src() -> None:
    from dev_util.compose import compose_workdir_args

    assert compose_workdir_args("") == ["-w", "/src"]
    assert compose_workdir_args(None) == []
    assert compose_workdir_args("ring") == ["-w", "/src/ring"]
