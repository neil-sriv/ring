"""One-time full compare of Ring users against genesis subjects."""

from __future__ import annotations

from loguru import logger

from ring.auth.dual_sync.shadow import ShadowError, compare_genesis_subjects
from ring.auth.idp_client.factory import get_directory_client
from ring.scripts.dependencies import (
    ScriptDependencies,
    get_script_dependencies,
    script_depends,
)


def run_script(
    deps: ScriptDependencies = script_depends(get_script_dependencies),
) -> dict[str, object]:
    """GET every genesis_sub and diff email, name, created time, credential.

    This is a one-time check after backfill. It is not a login dual-read.
    """
    client = get_directory_client()
    if client is None:
        raise ShadowError("directory client is not configured")
    logger.info("genesis compare starting")
    result = compare_genesis_subjects(deps.db, client)
    logger.info("genesis compare done {}", result)
    return result
