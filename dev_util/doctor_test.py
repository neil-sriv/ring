from __future__ import annotations

from pathlib import Path

import pytest
from click.testing import CliRunner

from dev_util.doctor import (
    COMPOSE_PREFLIGHT,
    USER_AGENT,
    CheckResult,
    check_deps,
    check_env,
    check_genesis,
    check_hooks,
    collect_checks,
    docker_fix,
    format_results,
    probe_http,
    require_preflight,
)


def test_docker_fix_on_macos(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        "dev_util.doctor.shutil.which", lambda _: "/usr/bin/docker"
    )
    monkeypatch.setattr("dev_util.doctor.sys.platform", "darwin")
    assert docker_fix() == "open -a OrbStack"


def test_docker_down_prints_orbstack_fix(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    monkeypatch.setattr("dev_util.doctor.docker_info_ok", lambda: False)
    monkeypatch.setattr(
        "dev_util.doctor.shutil.which", lambda _: "/usr/bin/docker"
    )
    monkeypatch.setattr("dev_util.doctor.sys.platform", "darwin")
    results = collect_checks(
        names=("docker",),
        root=tmp_path,
        environ={},
        skip_network=True,
    )
    assert results == [
        CheckResult(
            "docker",
            False,
            "daemon is not up",
            "open -a OrbStack",
        )
    ]


def test_require_preflight_is_silent_when_ok(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.setattr("dev_util.doctor.docker_info_ok", lambda: True)
    require_preflight(("docker",))
    captured = capsys.readouterr()
    assert captured.out == ""
    assert captured.err == ""


def test_require_preflight_exits_with_fix(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.setattr("dev_util.doctor.docker_info_ok", lambda: False)
    monkeypatch.setattr(
        "dev_util.doctor.shutil.which", lambda _: "/usr/bin/docker"
    )
    monkeypatch.setattr("dev_util.doctor.sys.platform", "darwin")
    with pytest.raises(SystemExit) as exc:
        require_preflight(("docker",))
    assert exc.value.code == 1
    out = capsys.readouterr().out
    assert "open -a OrbStack" in out
    assert "fix: open -a OrbStack" in out


def test_compose_preflight_skips_network_when_docker_is_down(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    monkeypatch.setattr("dev_util.doctor.docker_info_ok", lambda: False)
    results = collect_checks(
        names=COMPOSE_PREFLIGHT,
        root=tmp_path,
        environ={},
    )
    by_name = {result.name: result for result in results}
    assert by_name["docker"].ok is False
    assert by_name["network"].ok is True
    assert "skipped" in by_name["network"].detail


def test_network_missing_prints_create_command(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    monkeypatch.setattr("dev_util.doctor.docker_info_ok", lambda: True)
    monkeypatch.setattr("dev_util.doctor.docker_network_exists", lambda: False)
    results = collect_checks(
        names=("network",),
        root=tmp_path,
        environ={},
    )
    assert results[0].ok is False
    assert results[0].fix == "docker network create ring-network"


def test_missing_import_prints_uv_sync(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        "dev_util.doctor.REQUIRED_IMPORTS", ("not_a_real_ring_mod",)
    )
    result = check_deps()
    assert result.ok is False
    assert "not_a_real_ring_mod" in result.detail
    assert result.fix == "uv sync --group dev --group ai"


def test_env_missing_names_never_prints_values(tmp_path: Path) -> None:
    secret = "s3cret-value-must-not-leak"
    (tmp_path / ".env").write_text(
        f"JWT_SIGNING_KEY={secret}\n",
        encoding="utf-8",
    )
    result = check_env(root=tmp_path, environ={})
    assert result.ok is False
    assert "ENVIRONMENT" in result.detail
    assert secret not in result.detail
    assert secret not in format_results([result])


def test_env_accepts_pydantic_lowercase_names(tmp_path: Path) -> None:
    result = check_env(
        root=tmp_path,
        environ={
            "environment": "local",
            "sqlalchemy_database_uri": "postgresql://ring@localhost/ring",
            "cockroach_database_uri": "postgresql://ring@localhost/ring",
            "JWT_SIGNING_KEY": "test-signing-key",
            "JWT_SIGNING_ALGORITHM": "test-alg",
            "VAPID_PRIVATE_KEY": "test-vapid",
        },
    )
    assert result.ok is True


def test_hooks_ok_when_hooks_path_is_set(tmp_path: Path) -> None:
    import subprocess

    subprocess.run(
        ["git", "init"], cwd=tmp_path, check=True, capture_output=True
    )
    subprocess.run(
        ["git", "config", "core.hooksPath", str(tmp_path / "hooks")],
        cwd=tmp_path,
        check=True,
    )
    result = check_hooks(cwd=tmp_path)
    assert result.ok is True
    assert "skips pre-commit install" in result.detail


def test_genesis_unset_is_ok(tmp_path: Path) -> None:
    result = check_genesis(root=tmp_path, environ={}, skip_network=False)
    assert result.ok is True
    assert "client_secret_basic" in result.detail


def test_genesis_1010_does_not_print_url(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    hidden = "https://authn.example.invalid/oauth/token"
    monkeypatch.setattr(
        "dev_util.doctor.probe_http", lambda url: "blocked-1010"
    )
    result = check_genesis(
        root=tmp_path,
        environ={
            "GENESIS_AUTHN_TOKEN_URL": hidden,
            "GENESIS_DIRECTORY_CLIENT_ID": "ring-directory",
            "GENESIS_DIRECTORY_CLIENT_SECRET": "directory-secret",
        },
        skip_network=False,
    )
    assert result.ok is False
    assert "1010" in result.detail
    assert hidden not in result.detail
    assert "directory-secret" not in format_results([result])


def test_probe_http_sends_ring_user_agent(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen: list[str] = []

    class _Resp:
        def read(self, _n: int) -> bytes:
            return b"ok"

        def __enter__(self) -> _Resp:
            return self

        def __exit__(self, *_args: object) -> None:
            return None

    def fake_urlopen(request: object, timeout: float = 0) -> _Resp:
        agent = request.get_header("User-agent")  # type: ignore[attr-defined]
        seen.append(agent)
        return _Resp()

    monkeypatch.setattr("dev_util.doctor.urllib.request.urlopen", fake_urlopen)
    assert probe_http("http://127.0.0.1:9/") == "ok"
    assert seen == [USER_AGENT]
    assert "Python-urllib" not in seen[0]


def test_cli_does_not_print_env_values(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    secret = "cli-secret-must-not-leak"
    (tmp_path / ".env").write_text(
        f"JWT_SIGNING_KEY={secret}\n",
        encoding="utf-8",
    )
    monkeypatch.setattr("dev_util.doctor.docker_info_ok", lambda: True)
    monkeypatch.setattr("dev_util.doctor.docker_network_exists", lambda: True)
    monkeypatch.setattr("dev_util.doctor.cockroach_probe", lambda: None)
    monkeypatch.setattr("dev_util.doctor.ROOT_DIR", tmp_path)
    from dev_util.doctor import doctor_cmd

    runner = CliRunner()
    result = runner.invoke(doctor_cmd, ["--skip-network"])
    assert secret not in result.output
    assert result.exit_code != 0
