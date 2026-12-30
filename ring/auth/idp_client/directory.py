"""Genesis directory client for subject lookup, create, read, and replace.

Ring never sends api_identifier. Responses never include a password hash.
"""

from __future__ import annotations

import json
import re
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Protocol

from ring.auth.idp_client.token import USER_AGENT, DirectoryTokenSource

_SUBJECT_ID = re.compile(r"^usr_[A-Za-z0-9_-]{8,128}$")
_RETRYABLE_ERROR = "credential_store_unavailable"
_IDENTITIES_PATH = "/api/v1/identities"
_SUBJECTS_PATH = "/api/v1/subjects"


def format_created_at(value: datetime | None) -> str:
    instant = _as_utc(value if value is not None else datetime.now(UTC))
    return instant.strftime("%Y-%m-%dT%H:%M:%SZ")


def created_at_equal(
    left: datetime | str | None,
    right: datetime | str | None,
) -> bool:
    if left is None or right is None:
        return left is None and right is None
    return _as_utc(left) == _as_utc(right)


def normalize_directory_name(name: str | None) -> str | None:
    """Match genesis ``cleanName``: TrimSpace, and blank becomes None."""
    if not isinstance(name, str):
        return None
    trimmed = name.strip()
    return trimmed or None


def _as_utc(value: datetime | str | int | float) -> datetime:
    if isinstance(value, (int, float)):
        return datetime.fromtimestamp(value, UTC).replace(microsecond=0)
    if isinstance(value, str):
        text = value.strip()
        if text.isdigit():
            return datetime.fromtimestamp(int(text), UTC)
        if text.endswith("Z"):
            text = text[:-1] + "+00:00"
        parsed = datetime.fromisoformat(text)
    else:
        parsed = value
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC).replace(microsecond=0)


def require_hash(hashed_password: str) -> str:
    if (
        not isinstance(hashed_password, str)
        or not 20 <= len(hashed_password) <= 512
        or not hashed_password.startswith("$")
    ):
        raise ValueError("hashed_password must start with $")
    return hashed_password


@dataclass(frozen=True)
class DirectoryClientConfig:
    base_url: str
    timeout_seconds: float = 10.0
    write_retries: int = 3

    @property
    def configured(self) -> bool:
        return bool(self.base_url)


@dataclass(frozen=True)
class Subject:
    id: str
    email: str
    name: str | None
    credential_present: bool
    created_at: str
    updated_at: str
    email_verified: bool = False


@dataclass(frozen=True)
class SubjectCreate:
    email: str
    name: str | None
    hashed_password: str
    created_at: str

    def __post_init__(self) -> None:
        require_hash(self.hashed_password)

    def request_body(self) -> dict[str, object]:
        return {
            "email": self.email,
            "name": self.name,
            "hashed_password": self.hashed_password,
            "created_at": self.created_at,
        }

    def __repr__(self) -> str:
        return (
            "SubjectCreate("
            f"email={self.email!r}, name={self.name!r}, "
            f"created_at={self.created_at!r})"
        )


@dataclass(frozen=True)
class SubjectPut:
    email: str
    name: str | None
    hashed_password: str

    def __post_init__(self) -> None:
        require_hash(self.hashed_password)

    def request_body(self) -> dict[str, object]:
        return {
            "email": self.email,
            "name": self.name,
            "hashed_password": self.hashed_password,
        }

    def __repr__(self) -> str:
        return f"SubjectPut(email={self.email!r}, name={self.name!r})"


class DirectoryClientError(Exception):
    def __init__(
        self,
        message: str,
        *,
        status_code: int | None = None,
        path: str | None = None,
        error: str | None = None,
        error_description: str | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.path = path
        self.error = error
        self.error_description = error_description


class DirectoryClient(Protocol):
    def get_by_email(self, email: str) -> Subject | None: ...

    def create_subject(self, payload: SubjectCreate) -> Subject: ...

    def get_subject(self, subject_id: str) -> Subject | None: ...

    def put_subject(self, subject_id: str, payload: SubjectPut) -> Subject: ...


class HttpDirectoryClient:
    def __init__(
        self,
        config: DirectoryClientConfig,
        tokens: DirectoryTokenSource,
    ) -> None:
        self._config = config
        self._tokens = tokens

    def close(self) -> None:
        return None

    def get_by_email(self, email: str) -> Subject | None:
        query = urllib.parse.urlencode({"email": email})
        path = f"{_IDENTITIES_PATH}?{query}"
        raw = self._request("GET", path, None, retry=False, allow_404=True)
        if raw is None:
            return None
        return _parse_subject(raw, path)

    def create_subject(self, payload: SubjectCreate) -> Subject:
        raw = self._request(
            "POST",
            _SUBJECTS_PATH,
            payload.request_body(),
            retry=True,
        )
        if raw is None:
            raise DirectoryClientError(
                "empty create response", path=_SUBJECTS_PATH
            )
        return _parse_subject(raw, _SUBJECTS_PATH)

    def get_subject(self, subject_id: str) -> Subject | None:
        path = _subject_path(subject_id)
        raw = self._request("GET", path, None, retry=False, allow_404=True)
        if raw is None:
            return None
        return _parse_subject(raw, path)

    def put_subject(self, subject_id: str, payload: SubjectPut) -> Subject:
        path = _subject_path(subject_id)
        raw = self._request("PUT", path, payload.request_body(), retry=True)
        if raw is None:
            raise DirectoryClientError("empty put response", path=path)
        return _parse_subject(raw, path)

    def _request(
        self,
        method: str,
        path: str,
        body: dict[str, object] | None,
        *,
        retry: bool,
        allow_404: bool = False,
    ) -> bytes | None:
        attempts = self._config.write_retries if retry else 1
        last_error: DirectoryClientError | None = None
        for attempt in range(attempts):
            try:
                return self._send(method, path, body, allow_404=allow_404)
            except DirectoryClientError as exc:
                last_error = exc
                retryable = (
                    retry
                    and exc.status_code == 502
                    and exc.error == _RETRYABLE_ERROR
                    and attempt + 1 < attempts
                )
                if not retryable:
                    raise
        if last_error is not None:
            raise last_error
        raise DirectoryClientError(
            f"no attempt calling {method} {path}", path=path
        )

    def _send(
        self,
        method: str,
        path: str,
        body: dict[str, object] | None,
        *,
        allow_404: bool,
    ) -> bytes | None:
        url = f"{self._config.base_url.rstrip('/')}{path}"
        headers = {
            "Authorization": f"Bearer {self._tokens.access_token()}",
            "User-Agent": USER_AGENT,
        }
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(
            url, data=data, headers=headers, method=method
        )
        try:
            with urllib.request.urlopen(
                request, timeout=self._config.timeout_seconds
            ) as response:
                return response.read()
        except urllib.error.HTTPError as exc:
            raw = exc.read()
            if allow_404 and exc.code == 404:
                return None
            error, description = _error_fields(raw)
            detail = f" error={error}" if error else ""
            raise DirectoryClientError(
                f"http {exc.code} calling {method} {path}{detail}",
                status_code=exc.code,
                path=path,
                error=error,
                error_description=description,
            ) from exc
        except TimeoutError as exc:
            raise DirectoryClientError(
                f"timeout calling {method} {path}", path=path
            ) from exc
        except urllib.error.URLError as exc:
            if isinstance(exc.reason, TimeoutError):
                raise DirectoryClientError(
                    f"timeout calling {method} {path}", path=path
                ) from exc
            raise DirectoryClientError(
                f"transport error calling {method} {path}", path=path
            ) from exc


class FakeDirectoryClient:
    def __init__(self) -> None:
        self.subjects: dict[str, Subject] = {}
        self.hashes: dict[str, str] = {}
        self.create_calls: list[SubjectCreate] = []
        self.put_calls: list[tuple[str, SubjectPut]] = []
        self.email_gets: list[str] = []
        self.subject_gets: list[str] = []
        self.fail_writes: bool = False
        self.fail_reads: bool = False
        self._next = 1

    def seed(
        self,
        *,
        subject_id: str,
        email: str,
        name: str | None,
        hashed_password: str | None,
        created_at: str,
    ) -> Subject:
        subject = Subject(
            id=subject_id,
            email=email.strip().lower(),
            name=name,
            credential_present=hashed_password is not None,
            created_at=created_at,
            updated_at=created_at,
        )
        self.subjects[subject_id] = subject
        if hashed_password is not None:
            self.hashes[subject_id] = hashed_password
        return subject

    def get_by_email(self, email: str) -> Subject | None:
        self.email_gets.append(email)
        if self.fail_reads:
            raise DirectoryClientError("fake email lookup failed")
        needle = email.strip().lower()
        for subject in self.subjects.values():
            if subject.email == needle:
                return subject
        return None

    def create_subject(self, payload: SubjectCreate) -> Subject:
        self.create_calls.append(payload)
        if self.fail_writes:
            raise DirectoryClientError("fake create failed")
        needle = payload.email.strip().lower()
        if any(subject.email == needle for subject in self.subjects.values()):
            raise DirectoryClientError(
                "http 409", status_code=409, error="conflict"
            )
        subject_id = f"usr_genesis{self._next:04d}"
        self._next += 1
        now = format_created_at(datetime.now(UTC))
        subject = Subject(
            id=subject_id,
            email=payload.email.strip().lower(),
            name=payload.name,
            credential_present=True,
            created_at=payload.created_at,
            updated_at=now,
        )
        self.subjects[subject_id] = subject
        self.hashes[subject_id] = payload.hashed_password
        return subject

    def get_subject(self, subject_id: str) -> Subject | None:
        self.subject_gets.append(subject_id)
        if self.fail_reads:
            raise DirectoryClientError("fake get failed")
        return self.subjects.get(subject_id)

    def put_subject(self, subject_id: str, payload: SubjectPut) -> Subject:
        self.put_calls.append((subject_id, payload))
        if self.fail_writes:
            raise DirectoryClientError("fake put failed")
        existing = self.subjects.get(subject_id)
        if existing is None:
            raise DirectoryClientError(
                "http 404", status_code=404, error="not_found"
            )
        needle = payload.email.strip().lower()
        owner = next(
            (
                subject
                for subject in self.subjects.values()
                if subject.email == needle
            ),
            None,
        )
        if owner is not None and owner.id != subject_id:
            raise DirectoryClientError(
                "http 409", status_code=409, error="conflict"
            )
        updated = Subject(
            id=subject_id,
            email=payload.email.strip().lower(),
            name=payload.name,
            credential_present=True,
            created_at=existing.created_at,
            updated_at=format_created_at(datetime.now(UTC)),
        )
        self.subjects[subject_id] = updated
        self.hashes[subject_id] = payload.hashed_password
        return updated


def _subject_path(subject_id: str) -> str:
    return f"{_SUBJECTS_PATH}/{urllib.parse.quote(subject_id, safe='')}"


def _parse_subject(raw: bytes, path: str) -> Subject:
    try:
        body = json.loads(raw)
    except ValueError as exc:
        raise DirectoryClientError(
            f"invalid JSON from {path}", path=path
        ) from exc
    if not isinstance(body, dict):
        raise DirectoryClientError(
            f"invalid subject response from {path}", path=path
        )
    if "hashed_password" in body:
        raise DirectoryClientError(
            f"subject response from {path} included hashed_password",
            path=path,
        )
    if "external_id" in body or "api_identifier" in body:
        raise DirectoryClientError(
            f"subject response from {path} included an app id",
            path=path,
        )
    try:
        subject_id = _text(body, "id")
        if not _SUBJECT_ID.match(subject_id):
            raise TypeError("id")
        name = body["name"]
        if name is not None and not isinstance(name, str):
            raise TypeError("name")
        present = body["credential_present"]
        if type(present) is not bool:
            raise TypeError("credential_present")
        verified = body.get("email_verified", False)
        if type(verified) is not bool:
            verified = bool(verified)
        created = body["created_at"]
        updated = body["updated_at"]
        return Subject(
            id=subject_id,
            email=_text(body, "email"),
            name=name,
            credential_present=present,
            created_at=_created_text(created),
            updated_at=_created_text(updated),
            email_verified=verified,
        )
    except (KeyError, TypeError, ValueError) as exc:
        raise DirectoryClientError(
            f"invalid subject response from {path}", path=path
        ) from exc


def _created_text(value: object) -> str:
    if isinstance(value, str) and value:
        return value
    if isinstance(value, (int, float)):
        return format_created_at(datetime.fromtimestamp(value, UTC))
    raise TypeError("created_at")


def _text(body: dict[str, object], key: str) -> str:
    value = body[key]
    if not isinstance(value, str):
        raise TypeError(key)
    return value


def _error_fields(raw: bytes) -> tuple[str | None, str | None]:
    try:
        body = json.loads(raw)
    except ValueError:
        return None, None
    if not isinstance(body, dict):
        return None, None
    error = body.get("error")
    description = body.get("error_description")
    return (
        error if isinstance(error, str) else None,
        description if isinstance(description, str) else None,
    )
