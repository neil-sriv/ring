"""Backfill genesis_sub for every Ring user by directory email."""

from __future__ import annotations

from loguru import logger

from ring.auth.dual_sync.shadow import ShadowError, backfill_genesis_subjects
from ring.auth.idp_client.factory import get_directory_client
from ring.scripts.dependencies import (
    ScriptDependencies,
    get_script_dependencies,
    script_depends,
)


def run_script(
    dry_run: bool = True,
    deps: ScriptDependencies = script_depends(get_script_dependencies),
) -> dict[str, int | bool]:
    """Match each user by email, or create a directory subject.

    Fails if any Ring user has a missing or duplicate email. Sends the
    stored password hash, never plaintext, and never Ring's api_identifier.
    """
    client = get_directory_client()
    if client is None:
        raise ShadowError("directory client is not configured")
    logger.info("genesis backfill starting dry_run={}", dry_run)
    result = backfill_genesis_subjects(deps.db, client, dry_run=dry_run)
    logger.info("genesis backfill done {}", result)
    return result
