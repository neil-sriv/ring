from __future__ import annotations

from dev_util.dev import dev
from dev_util.letters import create_next


def _option_default(command: object, name: str) -> object:
    for param in command.params:  # type: ignore[attr-defined]
        if param.name == name:
            return param.default
    raise AssertionError(name)


def test_create_next_pins_src_workdir() -> None:
    assert dev.name == "dev"
    assert _option_default(create_next, "directory") == ""
