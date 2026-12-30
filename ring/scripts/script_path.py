"""Resolve repo-relative script paths in the API container.

The image WORKDIR is `/src` locally. Prod exec often lands in `/src/ring`.
Documented paths look like `ring/scripts/parties/backfill_authn_identities.py`.
"""

from __future__ import annotations

import pathlib


def candidate_script_paths(
    script: str | pathlib.Path,
    *,
    cwd: pathlib.Path,
) -> list[pathlib.Path]:
    given = pathlib.Path(script)
    if given.is_absolute():
        return [given]
    candidates = [cwd / given]
    parts = given.parts
    if parts and parts[0] == "ring":
        rest = pathlib.Path(*parts[1:]) if len(parts) > 1 else pathlib.Path()
        candidates.append(cwd / rest)
    elif parts:
        candidates.append(cwd / "ring" / given)
    unique: list[pathlib.Path] = []
    seen: set[pathlib.Path] = set()
    for path in candidates:
        if path in seen:
            continue
        seen.add(path)
        unique.append(path)
    return unique


def resolve_script_file(
    script: str | pathlib.Path,
    *,
    cwd: pathlib.Path | None = None,
) -> pathlib.Path:
    base = cwd if cwd is not None else pathlib.Path.cwd()
    tried = candidate_script_paths(script, cwd=base)
    for path in tried:
        if path.is_file():
            return path.resolve()
    shown = ", ".join(str(path) for path in tried)
    raise FileNotFoundError(shown)
