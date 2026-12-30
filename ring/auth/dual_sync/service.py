"""Dual-write and dual-read against the genesis identity service.

Ring's ``user`` table stays authoritative. These helpers never raise to the
caller: failures are logged and counted. Dual-read never serves identity-
service data to the client. Ring writes the IdP (or whichever origin is
configured); it does not call AuthN directly.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

from fastapi import BackgroundTasks
from loguru import logger
from sqlalchemy.orm import Session

from ring.auth.dual_sync.metrics import DualSyncSnapshot, metrics
from ring.auth.idp_client.directory import (
    DirectoryClient,
    DirectoryClientError,
    SubjectCreate,
    SubjectPut,
    format_created_at,
    normalize_directory_name,
)
from ring.auth.idp_client.factory import (
    get_directory_client,
    get_identity_client,
)
from ring.fastapp.config import get_config
from ring.parties.models.user_model import User
from ring.vendor.genesis_idp import (
    Identity,
    created_at_equal,
)

_DIFF_FIELDS = (
    "external_id",
    "email",
    "name",
    "admin",
    "created_at",
    "credential_present",
)


@dataclass(frozen=True)
class LocalIdentity:
    """Primitive snapshot so background work does not touch the ORM."""

    user_id: int
    external_id: str
    email: str
    name: str | None
    hashed_password: str
    admin: bool
    created_at: datetime | None
    genesis_sub: str | None

    @property
    def credential_present(self) -> bool:
        """True when Ring has a stored password hash."""
        return bool(self.hashed_password)


def local_identity_from_user(user: User) -> LocalIdentity:
    """Copy the fields the identity service stores. Uses ``usr_`` id."""
    return LocalIdentity(
        user_id=user.id,
        external_id=user.api_identifier,
        email=user.email,
        name=normalize_directory_name(user.name),
        hashed_password=user.hashed_password,
        admin=bool(user.admin),
        created_at=user.created_at,
        genesis_sub=user.genesis_sub,
    )


def diff_identity(
    local: LocalIdentity,
    remote: Identity | None,
) -> list[str]:
    """Diff the six contract fields. ``['missing']`` if remote is None.

    Does not compare service ``id`` or ``updated_at``. Does not log hashes.
    """
    if remote is None:
        return ["missing"]
    diffs: list[str] = []
    if local.external_id != remote.external_id:
        diffs.append("external_id")
    if local.email.lower() != remote.email.lower():
        diffs.append("email")
    if normalize_directory_name(local.name) != normalize_directory_name(
        remote.name
    ):
        diffs.append("name")
    if local.admin != remote.admin:
        diffs.append("admin")
    if not created_at_equal(local.created_at, remote.created_at):
        diffs.append("created_at")
    if local.credential_present != remote.credential_present:
        diffs.append("credential_present")
    return diffs


def schedule_identity_upsert(
    background_tasks: BackgroundTasks,
    user: User,
    db: Session | None = None,
) -> None:
    """After a successful Ring commit, write the directory subject.

    Linked users are replaced with PUT. Unlinked users match by email,
    or POST a new subject, then store genesis_sub. Ring never sends
    api_identifier. Failures are logged and do not fail the Ring request.
    """
    del background_tasks
    if not get_config().AUTH_DUAL_WRITE:
        return
    local = local_identity_from_user(user)
    run_identity_upsert(local, db=db, user=user)


def schedule_identity_compare(
    background_tasks: BackgroundTasks,
    user: User,
) -> None:
    """After a successful legacy read, GET the identity and log diffs."""
    if not get_config().AUTH_DUAL_READ:
        return
    local = local_identity_from_user(user)
    background_tasks.add_task(run_identity_compare, local)


def run_identity_upsert(
    local: LocalIdentity,
    db: Session | None = None,
    user: User | None = None,
) -> bool:
    """Create or replace one directory subject. Swallows all errors."""
    client = get_directory_client()
    if client is None:
        metrics.record_write_skipped()
        logger.warning(
            "auth.dual_write skipped email={} reason=not_configured",
            local.email,
        )
        return False
    genesis_sub = local.genesis_sub
    try:
        if genesis_sub:
            _put_subject(client, genesis_sub, local)
        else:
            genesis_sub = _link_or_create(client, local)
            _store_genesis_sub(genesis_sub, db=db, user=user, local=local)
            _put_subject(client, genesis_sub, local)
    except Exception:
        metrics.record_write_failure()
        logger.exception(
            "auth.dual_write failure email={} genesis_sub={}",
            local.email,
            genesis_sub,
        )
        _log_write_rate(metrics.snapshot())
        return False
    metrics.record_write_success()
    logger.info(
        "auth.dual_write success email={} genesis_sub={}",
        local.email,
        genesis_sub,
    )
    _log_write_rate(metrics.snapshot())
    return True


def _put_subject(
    client: DirectoryClient,
    genesis_sub: str,
    local: LocalIdentity,
) -> None:
    client.put_subject(
        genesis_sub,
        SubjectPut(
            email=local.email,
            name=normalize_directory_name(local.name),
            hashed_password=local.hashed_password,
        ),
    )


def _link_or_create(client: DirectoryClient, local: LocalIdentity) -> str:
    existing = client.get_by_email(local.email)
    if existing is not None:
        return existing.id
    try:
        created = client.create_subject(
            SubjectCreate(
                email=local.email,
                name=normalize_directory_name(local.name),
                hashed_password=local.hashed_password,
                created_at=format_created_at(local.created_at),
            )
        )
    except DirectoryClientError as exc:
        if exc.status_code != 409:
            raise
        matched = client.get_by_email(local.email)
        if matched is None:
            raise
        return matched.id
    return created.id


def _store_genesis_sub(
    genesis_sub: str,
    *,
    db: Session | None,
    user: User | None,
    local: LocalIdentity,
) -> None:
    try:
        if user is not None:
            user.genesis_sub = genesis_sub
            if db is not None:
                db.commit()
            return
        if db is None:
            return
        stored = db.get(User, local.user_id)
        if stored is None:
            return
        stored.genesis_sub = genesis_sub
        db.commit()
    except Exception:
        if db is not None:
            db.rollback()
        logger.exception(
            "auth.dual_write store failed email={} genesis_sub={}",
            local.email,
            genesis_sub,
        )
        raise


def run_identity_compare(local: LocalIdentity) -> None:
    """GET the identity and log missing / field mismatch. Never returns it."""
    client = get_identity_client()
    if client is None:
        logger.warning(
            "auth.dual_read skipped external_id={} reason=not_configured",
            local.external_id,
        )
        return
    try:
        remote = client.get_identity(local.external_id)
    except Exception:
        metrics.record_read_failure()
        logger.exception(
            "auth.dual_read failure external_id={}",
            local.external_id,
        )
        return
    diffs = diff_identity(local, remote)
    if diffs == ["missing"]:
        metrics.record_read_missing()
        logger.warning(
            "auth.dual_read missing external_id={} email={}",
            local.external_id,
            local.email,
        )
    elif diffs:
        metrics.record_read_mismatch()
        logger.warning(
            "auth.dual_read mismatch external_id={} fields={}",
            local.external_id,
            ",".join(diffs),
        )
    else:
        metrics.record_read_match()
        logger.info(
            "auth.dual_read match external_id={}",
            local.external_id,
        )
    snapshot = metrics.snapshot()
    logger.info(
        "auth.dual_read stats drift_count={} missing={} mismatches={}",
        snapshot.drift_count,
        snapshot.read_missing,
        snapshot.read_mismatches,
    )


def _log_write_rate(snapshot: DualSyncSnapshot) -> None:
    rate = snapshot.write_success_rate
    rate_text = "n/a" if rate is None else f"{rate:.3f}"
    logger.info(
        "auth.dual_write stats successes={} failures={} skipped={} "
        "success_rate={}",
        snapshot.write_successes,
        snapshot.write_failures,
        snapshot.write_skipped,
        rate_text,
    )


assert _DIFF_FIELDS == (
    "external_id",
    "email",
    "name",
    "admin",
    "created_at",
    "credential_present",
)
