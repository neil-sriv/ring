"""Backfill and one-time compare against the genesis directory.

Email is the join key. Ring stores the directory subject in genesis_sub
and never sends api_identifier.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass

from loguru import logger
from sqlalchemy import select
from sqlalchemy.orm import Session

from ring.auth.idp_client.directory import (
    DirectoryClient,
    DirectoryClientError,
    Subject,
    SubjectCreate,
    created_at_equal,
    format_created_at,
    normalize_directory_name,
)
from ring.parties.models.user_model import User

_COMPARE_FIELDS = (
    "email",
    "name",
    "created_at",
    "credential_present",
)
_PREEXISTING_OK_FIELDS = frozenset({"name", "created_at"})


class ShadowError(Exception):
    """Backfill or compare cannot continue."""


@dataclass(frozen=True)
class LocalSubject:
    email: str
    name: str | None
    hashed_password: str
    created_at: object
    genesis_sub: str | None

    @property
    def credential_present(self) -> bool:
        return bool(self.hashed_password)


def local_subject_from_user(user: User) -> LocalSubject:
    return LocalSubject(
        email=user.email,
        name=normalize_directory_name(user.name),
        hashed_password=user.hashed_password,
        created_at=user.created_at,
        genesis_sub=user.genesis_sub,
    )


def require_unique_emails(users: list[User]) -> None:
    """Fail if any Ring user has a missing or duplicate email."""
    missing: list[int] = []
    by_email: dict[str, list[int]] = defaultdict(list)
    for user in users:
        email = (user.email or "").strip()
        if not email:
            missing.append(user.id)
            continue
        by_email[email.lower()].append(user.id)
    if missing:
        raise ShadowError(
            "backfill failed: Ring user missing email " f"ids={missing}"
        )
    duplicates = {
        email: ids for email, ids in by_email.items() if len(ids) > 1
    }
    if duplicates:
        raise ShadowError(
            "backfill failed: duplicate Ring emails " f"{sorted(duplicates)}"
        )


def email_looks_valid(email: str) -> bool:
    """Match the directory contract: one @, dotted domain, max 320."""
    text = email.strip()
    if not (1 <= len(text) <= 320) or text.count("@") != 1:
        return False
    local, _, domain = text.partition("@")
    return bool(local) and "." in domain


def invalid_email_skip_reason(
    email: str, exc: DirectoryClientError | None = None
) -> str | None:
    """Return a skip reason for a locally invalid email or directory 400."""
    if not email_looks_valid(email):
        return "invalid_email"
    if exc is None:
        return None
    if exc.status_code != 400 or exc.error != "invalid_request":
        return None
    description = (exc.error_description or "").lower()
    path = exc.path or ""
    if "email" in description or path.startswith("/api/v1/identities"):
        return exc.error_description or "invalid_request"
    return None


def diff_subject(local: LocalSubject, remote: Subject | None) -> list[str]:
    if remote is None:
        return ["missing"]
    diffs: list[str] = []
    if local.email.lower() != remote.email.lower():
        diffs.append("email")
    if normalize_directory_name(local.name) != normalize_directory_name(
        remote.name
    ):
        diffs.append("name")
    if not created_at_equal(local.created_at, remote.created_at):
        diffs.append("created_at")
    if local.credential_present != remote.credential_present:
        diffs.append("credential_present")
    return diffs


def subject_existed_before_ring_link(
    local: LocalSubject, remote: Subject | None
) -> bool:
    """True when genesis kept a created_at Ring did not mint.

    Ring's POST copies the Ring user's created_at onto a new subject, and
    PUT never rewrites created_at. A later GET whose created_at differs
    from the Ring user is therefore a subject that already existed when
    Ring linked it.
    """
    if remote is None:
        return False
    return not created_at_equal(local.created_at, remote.created_at)


def backfill_genesis_subjects(
    db: Session,
    client: DirectoryClient,
    *,
    dry_run: bool = True,
) -> dict[str, object]:
    users = list(db.scalars(select(User)).all())
    require_unique_emails(users)
    matched = 0
    created = 0
    skipped = 0
    skipped_invalid: list[dict[str, object]] = []
    for user in users:
        if user.genesis_sub:
            skipped += 1
            continue
        local_reason = invalid_email_skip_reason(user.email)
        if local_reason is not None:
            logger.warning(
                "genesis backfill skip user_id={} email={} reason={}",
                user.id,
                user.email,
                local_reason,
            )
            skipped_invalid.append(
                {
                    "id": user.id,
                    "email": user.email,
                    "reason": local_reason,
                }
            )
            continue
        try:
            remote = client.get_by_email(user.email)
            if remote is not None:
                logger.info(
                    "genesis backfill match email={} genesis_sub={}",
                    user.email,
                    remote.id,
                )
                if not dry_run:
                    user.genesis_sub = remote.id
                    db.commit()
                matched += 1
                continue
            local = local_subject_from_user(user)
            payload = SubjectCreate(
                email=user.email,
                name=local.name,
                hashed_password=user.hashed_password,
                created_at=format_created_at(user.created_at),
            )
            logger.info("genesis backfill create email={}", user.email)
            if dry_run:
                created += 1
                continue
            subject = client.create_subject(payload)
            user.genesis_sub = subject.id
            db.commit()
            created += 1
        except DirectoryClientError as exc:
            reason = invalid_email_skip_reason(user.email, exc)
            if reason is None:
                raise
            logger.warning(
                "genesis backfill skip user_id={} email={} reason={}",
                user.id,
                user.email,
                reason,
            )
            skipped_invalid.append(
                {
                    "id": user.id,
                    "email": user.email,
                    "reason": reason,
                }
            )
    return {
        "users": len(users),
        "matched": matched,
        "created": created,
        "skipped": skipped,
        "skipped_invalid": skipped_invalid,
        "dry_run": int(dry_run),
    }


def compare_genesis_subjects(
    db: Session,
    client: DirectoryClient,
) -> dict[str, object]:
    users = list(db.scalars(select(User)).all())
    require_unique_emails(users)
    missing_sub = [user.id for user in users if not user.genesis_sub]
    if missing_sub:
        raise ShadowError(
            "compare failed: Ring user missing genesis_sub "
            f"ids={missing_sub}"
        )
    matched = 0
    drifted = 0
    preexisting_differences: list[dict[str, object]] = []
    for user in users:
        local = local_subject_from_user(user)
        remote = client.get_subject(user.genesis_sub or "")
        diffs = diff_subject(local, remote)
        if not diffs:
            matched += 1
            continue
        hard = [
            field for field in diffs if field not in _PREEXISTING_OK_FIELDS
        ]
        if subject_existed_before_ring_link(local, remote) and not hard:
            preexisting_differences.append(
                {
                    "email": user.email,
                    "genesis_sub": user.genesis_sub,
                    "fields": diffs,
                }
            )
            logger.info(
                "genesis compare preexisting email={} genesis_sub={} "
                "fields={}",
                user.email,
                user.genesis_sub,
                ",".join(diffs),
            )
            continue
        drifted += 1
        logger.warning(
            "genesis compare mismatch email={} genesis_sub={} fields={}",
            user.email,
            user.genesis_sub,
            ",".join(diffs),
        )
    if drifted:
        raise ShadowError(
            f"compare failed: {drifted} of {len(users)} users drifted"
        )
    return {
        "users": len(users),
        "matched": matched,
        "drifted": drifted,
        "preexisting_differences": preexisting_differences,
    }


assert _COMPARE_FIELDS == (
    "email",
    "name",
    "created_at",
    "credential_present",
)
