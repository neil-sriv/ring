from __future__ import annotations

from pathlib import Path

import pytest

from ring.scripts.script_path import (
    candidate_script_paths,
    resolve_script_file,
)


def test_repo_relative_path_from_src_root(tmp_path: Path) -> None:
    script = tmp_path / "ring" / "scripts" / "example.py"
    script.parent.mkdir(parents=True)
    script.write_text("ok\n", encoding="utf-8")
    resolved = resolve_script_file(
        "ring/scripts/example.py",
        cwd=tmp_path,
    )
    assert resolved == script.resolve()


def test_repo_relative_path_from_src_ring(tmp_path: Path) -> None:
    ring_root = tmp_path / "ring"
    script = ring_root / "scripts" / "example.py"
    script.parent.mkdir(parents=True)
    script.write_text("ok\n", encoding="utf-8")
    resolved = resolve_script_file(
        "ring/scripts/example.py",
        cwd=ring_root,
    )
    assert resolved == script.resolve()
    assert "ring/ring/scripts" not in str(resolved)


def test_missing_script_lists_resolved_paths(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError) as exc_info:
        resolve_script_file("ring/scripts/missing.py", cwd=tmp_path)
    message = str(exc_info.value)
    assert str(tmp_path / "ring" / "scripts" / "missing.py") in message
    assert "json-args" not in message
    assert "SECRET" not in message


def test_candidates_do_not_duplicate_absolute_paths(tmp_path: Path) -> None:
    absolute = tmp_path / "ring" / "scripts" / "example.py"
    paths = candidate_script_paths(absolute, cwd=tmp_path)
    assert paths == [absolute]
