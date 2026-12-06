from __future__ import annotations

import io

import pytest
from botocore.exceptions import ClientError
from click.testing import CliRunner

from ring.scripts.s3.rewrite_heic import (
    BACKUP_SUFFIX,
    JPEG_CONTENT_TYPE,
    KeyResult,
    main,
    process_key,
    resolve_key,
    run_script,
    sniff,
)

JPEG_BODY = b"\xff\xd8\xff\xe0" + b"\x00" * 16
OTHER_BODY = b"\x89PNG\r\n\x1a\n" + b"\x00" * 8
TRANSCODED = b"\xff\xd8\xff\xdb" + b"\x11" * 16


def _heic_body(major: bytes = b"heic", compatible: bytes = b"mif1") -> bytes:
    payload = b"ftyp" + major + b"\x00\x00\x00\x00" + compatible
    size = (4 + len(payload)).to_bytes(4, "big")
    return size + payload


def _missing(operation: str) -> ClientError:
    return ClientError(
        {"Error": {"Code": "NoSuchKey", "Message": "Not Found"}},
        operation,
    )


class FakeS3:
    def __init__(
        self, objects: dict[str, tuple[bytes, str]] | None = None
    ) -> None:
        self.objects: dict[str, tuple[bytes, str]] = dict(objects or {})
        self.puts: list[tuple[str, bytes, str]] = []

    def get_object(self, Bucket: str, Key: str) -> dict:
        if Key not in self.objects:
            raise _missing("GetObject")
        body, content_type = self.objects[Key]
        return {"Body": io.BytesIO(body), "ContentType": content_type}

    def put_object(
        self, Bucket: str, Key: str, Body: bytes, ContentType: str
    ) -> None:
        self.objects[Key] = (Body, ContentType)
        self.puts.append((Key, Body, ContentType))

    def head_object(self, Bucket: str, Key: str) -> dict[str, str]:
        if Key not in self.objects:
            raise _missing("HeadObject")
        return {"ContentType": self.objects[Key][1]}


def _transcode(data: bytes) -> bytes:
    assert sniff(data) == "heic"
    return TRANSCODED


class TestSniff:
    def test_jpeg(self) -> None:
        assert sniff(JPEG_BODY) == "jpeg"

    def test_heic_major_brand(self) -> None:
        assert sniff(_heic_body()) == "heic"

    def test_mif1_without_avif(self) -> None:
        assert sniff(_heic_body(major=b"mif1", compatible=b"heic")) == "heic"

    def test_mif1_miaf_is_heic(self) -> None:
        assert sniff(_heic_body(major=b"mif1", compatible=b"miaf")) == "heic"

    def test_avif_is_not_heic(self) -> None:
        assert sniff(_heic_body(major=b"avif", compatible=b"mif1")) == "other"

    def test_avis_is_not_heic(self) -> None:
        assert sniff(_heic_body(major=b"avis", compatible=b"mif1")) == "other"

    def test_does_not_read_past_ftyp_box(self) -> None:
        payload = b"ftypisom" + b"\x00\x00\x00\x00" + b"mp41"
        size = (4 + len(payload)).to_bytes(4, "big")
        assert sniff(size + payload + b"heic") == "other"

    def test_png(self) -> None:
        assert sniff(OTHER_BODY) == "other"


class TestResolveKey:
    def test_joins_prefix_and_suffix(self) -> None:
        assert (
            resolve_key("grp_x/lttr_y/rspn_z/", "abc")
            == "grp_x/lttr_y/rspn_z/abc"
        )

    def test_empty_prefix_is_full_key(self) -> None:
        assert resolve_key("", "grp_x/abc") == "grp_x/abc"


class TestRewrite:
    def test_dry_run_heic_does_not_write(self) -> None:
        key = "grp/lttr/rspn/aaa"
        client = FakeS3({key: (_heic_body(), "application/octet-stream")})

        def boom(_data: bytes) -> bytes:
            raise AssertionError("dry-run must not transcode")

        result = process_key(
            client,
            "rings3files",
            key,
            dry_run=True,
            fix_content_type=False,
            transcode=boom,
        )
        assert result == KeyResult(
            key, "would_rewrite", "heic", "application/octet-stream"
        )
        assert client.puts == []
        assert client.objects[key][0] == _heic_body()

    def test_apply_backs_up_and_puts_jpeg(self) -> None:
        key = "grp/lttr/rspn/aaa"
        heic = _heic_body()
        client = FakeS3({key: (heic, "image/heic")})
        result = process_key(
            client,
            "rings3files",
            key,
            dry_run=False,
            fix_content_type=False,
            transcode=_transcode,
        )
        assert result.action == "rewrote"
        backup = f"{key}{BACKUP_SUFFIX}"
        assert client.objects[backup] == (heic, "image/heic")
        assert client.objects[key] == (TRANSCODED, JPEG_CONTENT_TYPE)

    def test_apply_does_not_write_if_transcode_fails(self) -> None:
        key = "grp/lttr/rspn/aaa"
        heic = _heic_body()
        client = FakeS3({key: (heic, "image/heic")})

        def boom(_data: bytes) -> bytes:
            raise RuntimeError("no pillow")

        with pytest.raises(RuntimeError, match="no pillow"):
            process_key(
                client,
                "rings3files",
                key,
                dry_run=False,
                fix_content_type=False,
                transcode=boom,
            )
        assert client.puts == []
        assert client.objects[key] == (heic, "image/heic")

    def test_apply_refuses_non_jpeg_transcode(self) -> None:
        key = "grp/lttr/rspn/aaa"
        heic = _heic_body()
        client = FakeS3({key: (heic, "image/heic")})

        with pytest.raises(ValueError, match="did not produce JPEG"):
            process_key(
                client,
                "rings3files",
                key,
                dry_run=False,
                fix_content_type=False,
                transcode=lambda _data: OTHER_BODY,
            )
        assert client.puts == []
        assert client.objects[key] == (heic, "image/heic")

    def test_apply_is_idempotent(self) -> None:
        key = "grp/lttr/rspn/aaa"
        heic = _heic_body()
        client = FakeS3({key: (heic, "image/heic")})
        first = process_key(
            client,
            "rings3files",
            key,
            dry_run=False,
            fix_content_type=True,
            transcode=_transcode,
        )
        puts_after_first = list(client.puts)
        second = process_key(
            client,
            "rings3files",
            key,
            dry_run=False,
            fix_content_type=True,
            transcode=_transcode,
        )
        assert first.action == "rewrote"
        assert second.action == "skipped_jpeg"
        assert client.puts == puts_after_first
        assert client.objects[f"{key}{BACKUP_SUFFIX}"] == (heic, "image/heic")
        assert client.objects[key] == (TRANSCODED, JPEG_CONTENT_TYPE)

    def test_does_not_overwrite_existing_backup(self) -> None:
        key = "grp/lttr/rspn/aaa"
        backup = f"{key}{BACKUP_SUFFIX}"
        original_backup = b"keep-me"
        client = FakeS3(
            {
                key: (_heic_body(), "image/heic"),
                backup: (original_backup, "image/heic"),
            }
        )
        process_key(
            client,
            "rings3files",
            key,
            dry_run=False,
            fix_content_type=False,
            transcode=_transcode,
        )
        assert client.objects[backup] == (original_backup, "image/heic")
        assert client.objects[key] == (TRANSCODED, JPEG_CONTENT_TYPE)

    def test_fix_content_type_on_jpeg(self) -> None:
        key = "grp/lttr/rspn/bbb"
        client = FakeS3({key: (JPEG_BODY, "application/octet-stream")})
        result = process_key(
            client,
            "rings3files",
            key,
            dry_run=False,
            fix_content_type=True,
            transcode=_transcode,
        )
        assert result.action == "fixed_content_type"
        assert client.objects[key] == (JPEG_BODY, JPEG_CONTENT_TYPE)
        assert f"{key}{BACKUP_SUFFIX}" not in client.objects

    def test_dry_run_fix_content_type_does_not_write(self) -> None:
        key = "grp/lttr/rspn/bbb"
        client = FakeS3({key: (JPEG_BODY, "binary/octet-stream")})
        result = process_key(
            client,
            "rings3files",
            key,
            dry_run=True,
            fix_content_type=True,
            transcode=_transcode,
        )
        assert result.action == "would_fix_content_type"
        assert client.puts == []

    def test_jpeg_without_fix_flag_skips(self) -> None:
        key = "grp/lttr/rspn/bbb"
        client = FakeS3({key: (JPEG_BODY, "application/octet-stream")})
        result = process_key(
            client,
            "rings3files",
            key,
            dry_run=False,
            fix_content_type=False,
            transcode=_transcode,
        )
        assert result.action == "skipped_jpeg"
        assert client.puts == []

    def test_missing_key(self) -> None:
        client = FakeS3()
        result = process_key(
            client,
            "rings3files",
            "nope",
            dry_run=False,
            fix_content_type=False,
            transcode=_transcode,
        )
        assert result.action == "missing"
        assert client.puts == []

    def test_skips_png(self) -> None:
        key = "grp/lttr/rspn/ccc"
        client = FakeS3({key: (OTHER_BODY, "image/png")})
        result = process_key(
            client,
            "rings3files",
            key,
            dry_run=False,
            fix_content_type=True,
            transcode=_transcode,
        )
        assert result.action == "skipped_other"
        assert client.puts == []


class TestRunScript:
    def test_defaults_to_dry_run(self) -> None:
        key = "grp/lttr/rspn/aaa"
        client = FakeS3({key: (_heic_body(), "image/heic")})
        results = run_script(
            keys=["aaa"],
            prefix="grp/lttr/rspn/",
            s3_client=client,
            transcode=_transcode,
        )
        assert results[0].action == "would_rewrite"
        assert client.puts == []

    def test_requires_keys(self) -> None:
        with pytest.raises(ValueError, match="keys is required"):
            run_script(s3_client=FakeS3(), transcode=_transcode)

    def test_apply_with_prefix_rewrites(self) -> None:
        prefix = "grp/lttr/rspn/"
        client = FakeS3({f"{prefix}aaa": (_heic_body(), "image/heic")})
        results = run_script(
            keys=["aaa"],
            prefix=prefix,
            dry_run=False,
            s3_client=client,
            transcode=_transcode,
        )
        assert results[0].action == "rewrote"
        assert client.objects[f"{prefix}aaa"] == (
            TRANSCODED,
            JPEG_CONTENT_TYPE,
        )


class TestCli:
    def test_help_defaults_to_dry_run(self) -> None:
        result = CliRunner().invoke(main, ["--help"])
        assert result.exit_code == 0
        assert "--dry-run / --apply" in result.output
        assert "[default: dry-run]" in result.output
        assert "--fix-content-type" in result.output
        assert "[default: rings3files]" not in result.output

    def test_bucket_is_required(self) -> None:
        result = CliRunner().invoke(main, ["abc"])
        assert result.exit_code != 0
        assert "Missing option '--bucket'" in result.output
