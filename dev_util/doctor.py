"""Local machine preflight for `ring doctor`.

Prints exact fix commands. Never prints secrets or .env values.
"""

from __future__ import annotations

import importlib
import os
import shlex
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse

import click

from dev_util.dev import UNLIMITED_ARGS_SETTINGS, dev
from dev_util.setup import core_hooks_path_is_set

ROOT_DIR = Path(__file__).resolve().parents[1]
USER_AGENT = "ring-doctor/1.0"
NETWORK_NAME = "ring-network"
PROBE_TIMEOUT_SECONDS = 2.0

# Subsets later callers (`compose up`, `deploy`, `run script`) can reuse.
COMPOSE_PREFLIGHT = ("docker", "network")
DEPLOY_PREFLIGHT = ("docker",)
SCRIPT_PREFLIGHT = ("docker", "network")
LOCAL_PREFLIGHT = (
    "docker",
    "uv",
    "python",
    "deps",
    "hooks",
    "env",
    "network",
    "ssl",
    "db",
    "genesis",
)

REQUIRED_IMPORTS = ("pillow_heif", "llm_service", "pytest")
UV_SYNC_FIX = "uv sync --group dev --group ai"
REQUIRED_ENV_NAMES = (
    "ENVIRONMENT",
    "SQLALCHEMY_DATABASE_URI",
    "COCKROACH_DATABASE_URI",
    "JWT_SIGNING_KEY",
    "JWT_SIGNING_ALGORITHM",
    "VAPID_PRIVATE_KEY",
)
ENV_NAME_ALIASES: dict[str, tuple[str, ...]] = {
    "ENVIRONMENT": ("ENVIRONMENT", "environment"),
    "SQLALCHEMY_DATABASE_URI": (
        "SQLALCHEMY_DATABASE_URI",
        "sqlalchemy_database_uri",
    ),
    "COCKROACH_DATABASE_URI": (
        "COCKROACH_DATABASE_URI",
        "cockroach_database_uri",
    ),
}
GENESIS_URL_NAMES = (
    "IDENTITY_SERVICE_BASE_URL",
    "GENESIS_AUTHN_TOKEN_URL",
)
GENESIS_CREDENTIAL_NAMES = (
    "GENESIS_DIRECTORY_CLIENT_ID",
    "GENESIS_DIRECTORY_CLIENT_SECRET",
)
SSL_RELATIVE_PATHS = (
    "localhost.crt",
    "localhost.key",
    "certs/node.key",
)


@dataclass(frozen=True)
class CheckResult:
    name: str
    ok: bool
    detail: str
    fix: str | None = None


def _can_import(name: str) -> bool:
    try:
        importlib.import_module(name)
        return True
    except ImportError:
        return False


def docker_prefix() -> list[str]:
    return shlex.split(os.environ.get("RING_DOCKER", "docker"))


def docker_fix() -> str:
    if shutil.which("docker") is None:
        return "Install OrbStack or Docker Desktop, then open it"
    if sys.platform == "darwin":
        return "open -a OrbStack"
    return "sudo service docker start"


def docker_info_ok() -> bool:
    try:
        result = subprocess.run(
            [*docker_prefix(), "info"],
            check=False,
            capture_output=True,
            timeout=10,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0


def docker_network_exists(name: str = NETWORK_NAME) -> bool:
    try:
        result = subprocess.run(
            [*docker_prefix(), "network", "inspect", name],
            check=False,
            capture_output=True,
            timeout=10,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0


def cockroach_probe() -> bool | None:
    """True if SELECT 1 works, False if the container is up but unhealthy.

    None means the container is not running.
    """
    inspect_cmd = [
        *docker_prefix(),
        "inspect",
        "-f",
        "{{.State.Running}}",
        "ring-cockroach",
    ]
    try:
        inspect = subprocess.run(
            inspect_cmd,
            check=False,
            capture_output=True,
            text=True,
            timeout=10,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    if inspect.returncode != 0 or inspect.stdout.strip() != "true":
        return None
    try:
        probe = subprocess.run(
            [
                *docker_prefix(),
                "exec",
                "ring-cockroach",
                "./cockroach",
                "sql",
                "--certs-dir=/root/.cockroach-certs",
                "-d",
                "ring",
                "-e",
                "SELECT 1",
            ],
            check=False,
            capture_output=True,
            timeout=10,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return probe.returncode == 0


def env_file_names(path: Path) -> set[str]:
    names: set[str] = set()
    if not path.is_file():
        return names
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].strip()
        if "=" not in line:
            continue
        names.add(line.split("=", 1)[0].strip())
    return names


def _env_value(
    name: str,
    *,
    path: Path,
    environ: Mapping[str, str],
) -> str:
    from_env = environ.get(name, "").strip()
    if from_env:
        return from_env
    if not path.is_file():
        return ""
    value = ""
    prefix = f"{name}="
    for line in path.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if stripped.startswith("export "):
            stripped = stripped[7:].strip()
        if stripped.startswith(prefix):
            value = stripped.split("=", 1)[1].strip().strip("'\"")
    return value


def _name_present(
    canonical: str,
    present: set[str],
) -> bool:
    aliases = ENV_NAME_ALIASES.get(canonical, (canonical,))
    return any(alias in present for alias in aliases)


def probe_http(url: str) -> str:
    """Reachability only. Returns ok, http, blocked-1010, or unreachable."""
    request = urllib.request.Request(
        url,
        method="GET",
        headers={"User-Agent": USER_AGENT},
    )
    try:
        with urllib.request.urlopen(
            request, timeout=PROBE_TIMEOUT_SECONDS
        ) as response:
            response.read(200)
            return "ok"
    except urllib.error.HTTPError as exc:
        snippet = exc.read(200)
        if exc.code == 403 and b"1010" in snippet:
            return "blocked-1010"
        return "http"
    except (urllib.error.URLError, TimeoutError, OSError, ValueError):
        return "unreachable"


def check_docker() -> CheckResult:
    if docker_info_ok():
        return CheckResult("docker", True, "daemon is up")
    return CheckResult("docker", False, "daemon is not up", docker_fix())


def check_uv() -> CheckResult:
    if shutil.which("uv"):
        return CheckResult("uv", True, "uv is on PATH")
    return CheckResult(
        "uv",
        False,
        "uv is not on PATH",
        "curl -LsSf https://astral.sh/uv/install.sh | sh",
    )


def check_python() -> CheckResult:
    version = sys.version_info
    if version >= (3, 12):
        return CheckResult(
            "python",
            True,
            f"Python {version.major}.{version.minor}",
        )
    return CheckResult(
        "python",
        False,
        f"Python {version.major}.{version.minor} (need 3.12+)",
        "uv python install 3.12",
    )


def check_deps() -> CheckResult:
    missing = [name for name in REQUIRED_IMPORTS if not _can_import(name)]
    if missing:
        return CheckResult(
            "deps",
            False,
            "missing " + ", ".join(missing),
            UV_SYNC_FIX,
        )
    return CheckResult(
        "deps",
        True,
        "pillow_heif, llm_service, pytest importable",
    )


def check_hooks(*, cwd: Path) -> CheckResult:
    if core_hooks_path_is_set(cwd):
        return CheckResult(
            "hooks",
            True,
            "core.hooksPath is set; "
            "ring setup requirements skips pre-commit install",
        )
    return CheckResult(
        "hooks",
        True,
        "core.hooksPath unset; ring setup requirements installs hooks",
    )


def check_env(*, root: Path, environ: Mapping[str, str]) -> CheckResult:
    env_path = root / ".env"
    present = set(environ)
    present.update(env_file_names(env_path))
    if not env_path.is_file() and not any(
        _name_present(name, present) for name in REQUIRED_ENV_NAMES
    ):
        return CheckResult(
            "env",
            False,
            "no .env file",
            "cp .env.cloud.example .env",
        )
    missing = [
        name for name in REQUIRED_ENV_NAMES if not _name_present(name, present)
    ]
    if missing:
        return CheckResult(
            "env",
            False,
            "missing " + ", ".join(missing),
            "Add those names to .env (see README). Never paste values here.",
        )
    return CheckResult("env", True, "required names are set")


def check_network() -> CheckResult:
    if docker_network_exists():
        return CheckResult("network", True, f"{NETWORK_NAME} exists")
    return CheckResult(
        "network",
        False,
        f"{NETWORK_NAME} is missing",
        f"docker network create {NETWORK_NAME}",
    )


def check_ssl(*, root: Path) -> CheckResult:
    missing = [
        relative
        for relative in SSL_RELATIVE_PATHS
        if not (root / relative).is_file()
    ]
    if missing:
        return CheckResult(
            "ssl",
            False,
            "missing " + ", ".join(missing),
            "ring setup local-ssl && chmod 600 certs/node.key",
        )
    return CheckResult("ssl", True, "localhost certs and node.key present")


def check_db() -> CheckResult:
    status = cockroach_probe()
    if status is None:
        return CheckResult(
            "db",
            True,
            "ring-cockroach is not running; start with ring compose up",
        )
    if status:
        return CheckResult("db", True, "ring-cockroach accepted SELECT 1")
    return CheckResult(
        "db",
        False,
        "ring-cockroach is running but SQL probe failed",
        "ring compose up",
    )


def check_genesis(
    *,
    root: Path,
    environ: Mapping[str, str],
    skip_network: bool,
) -> CheckResult:
    env_path = root / ".env"
    present = set(environ)
    present.update(env_file_names(env_path))
    configured_urls = [
        name
        for name in GENESIS_URL_NAMES
        if _env_value(name, path=env_path, environ=environ)
    ]
    if not configured_urls:
        return CheckResult(
            "genesis",
            True,
            "unset (optional locally; directory uses client_secret_basic, "
            "not private_key_jwt)",
        )
    missing_creds = [
        name for name in GENESIS_CREDENTIAL_NAMES if name not in present
    ]
    if missing_creds:
        return CheckResult(
            "genesis",
            False,
            "missing " + ", ".join(missing_creds),
            "Set GENESIS_DIRECTORY_CLIENT_ID and "
            "GENESIS_DIRECTORY_CLIENT_SECRET (client_secret_basic)",
        )
    if skip_network:
        return CheckResult(
            "genesis",
            True,
            "names set; skipped HTTP probe",
        )
    for name in configured_urls:
        url = _env_value(name, path=env_path, environ=environ)
        parsed = urlparse(url)
        if not parsed.scheme or not parsed.netloc:
            return CheckResult(
                "genesis",
                False,
                f"{name} is not a URL",
                f"Set {name} to the genesis origin, not a secret",
            )
        result = probe_http(url)
        if result == "blocked-1010":
            return CheckResult(
                "genesis",
                False,
                f"Cloudflare 1010 reaching {name}",
                "Directory HTTP must send a Ring User-Agent",
            )
        if result == "unreachable":
            return CheckResult(
                "genesis",
                False,
                f"{name} is unreachable",
                f"Check {name} and network access",
            )
    return CheckResult("genesis", True, "endpoint reachable")


def collect_checks(
    *,
    names: Sequence[str] | None = None,
    root: Path | None = None,
    environ: Mapping[str, str] | None = None,
    skip_network: bool = False,
) -> list[CheckResult]:
    selected = tuple(names) if names is not None else LOCAL_PREFLIGHT
    repo = root or ROOT_DIR
    env = environ if environ is not None else os.environ
    docker = check_docker()
    results: list[CheckResult] = []
    for name in selected:
        if name == "docker":
            results.append(docker)
        elif name == "uv":
            results.append(check_uv())
        elif name == "python":
            results.append(check_python())
        elif name == "deps":
            results.append(check_deps())
        elif name == "hooks":
            results.append(check_hooks(cwd=repo))
        elif name == "env":
            results.append(check_env(root=repo, environ=env))
        elif name == "network":
            if docker.ok:
                results.append(check_network())
            else:
                results.append(
                    CheckResult(
                        "network",
                        True,
                        "skipped; docker is not up",
                    )
                )
        elif name == "ssl":
            results.append(check_ssl(root=repo))
        elif name == "db":
            if docker.ok:
                results.append(check_db())
            else:
                results.append(
                    CheckResult("db", True, "skipped; docker is not up")
                )
        elif name == "genesis":
            results.append(
                check_genesis(
                    root=repo,
                    environ=env,
                    skip_network=skip_network,
                )
            )
        else:
            raise ValueError(f"unknown doctor check {name}")
    return results


def format_results(results: Sequence[CheckResult]) -> str:
    lines: list[str] = []
    for result in results:
        prefix = "OK  " if result.ok else "FAIL"
        lines.append(f"{prefix}  {result.name:<8}  {result.detail}")
        if not result.ok and result.fix:
            lines.append(f"      fix: {result.fix}")
    failed = sum(1 for result in results if not result.ok)
    if failed:
        lines.append(f"{failed} check(s) failed")
    else:
        lines.append("ring doctor passed")
    return "\n".join(lines) + "\n"


def require_preflight(names: Sequence[str]) -> None:
    """Run a doctor subset. Exit before Docker work if any check fails."""
    results = collect_checks(names=names)
    if all(result.ok for result in results):
        return
    click.echo(format_results(results), nl=False)
    raise SystemExit(1)


@dev.command("doctor", context_settings=UNLIMITED_ARGS_SETTINGS)
@click.option(
    "--skip-network",
    is_flag=True,
    default=False,
    help="Skip genesis HTTP probes.",
)
def doctor_cmd(skip_network: bool) -> None:
    """Check Docker, uv, deps, env names, and endpoints. Print fix commands."""
    results = collect_checks(skip_network=skip_network)
    click.echo(format_results(results), nl=False)
    if any(not result.ok for result in results):
        raise SystemExit(1)
