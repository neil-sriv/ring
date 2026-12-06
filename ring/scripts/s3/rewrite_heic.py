"""One-off S3 rewrite: HEIC objects to JPEG at the same key.

Downloads each key, sniffs the body, and for HEIC writes a backup at
``<key>.heic.bak`` then puts JPEG bytes at the original key with
Content-Type ``image/jpeg``. ``--fix-content-type`` sets ``image/jpeg`` on
bodies that are already JPEG. Default is dry-run. Idempotent: a second
apply skips JPEG-at-key objects and does not overwrite an existing
``.heic.bak``.

Does not touch the DB, the upload path, or email HTML.

Response image keys are
``{group.api_identifier}/{letter.api_identifier}/{response.api_identifier}/{sha1}``
(see ``ring.letters.crud.response.upload_image``).

Transcode requires ``pillow`` and ``pillow-heif``::

    uv pip install pillow pillow-heif

Texas Exes / Parth (letter ``lttr_2f436d8a-aebe-43ce-9ff9-62eedf674ef0``,
response ``rspn_e5dfae5c-0d6e-43b6-803f-3a2146f95df5``). Dry-run::

    python -m ring.scripts.s3.rewrite_heic \\
      --bucket rings3files \\
      --prefix '{GROUP_API_ID}/lttr_2f436d8a-aebe-43ce-9ff9-62eedf674ef0/rspn_e5dfae5c-0d6e-43b6-803f-3a2146f95df5/' \\
      --fix-content-type \\
      f303e0dbdf4f6b1e4230b50aab6312ad09ceda7a \\
      806349914f38bc910830870e42f37056bfb184db \\
      ba251718b0c8ef66075f861a7454e526403bf90a

Add ``--apply`` to write. Do not run ``--apply`` against prod from CI or
a cloud agent; Neil runs it with prod AWS creds.
"""

from __future__ import annotations

import io
from collections import Counter
from dataclasses import dataclass
from typing import Any, Callable

import boto3
import click
from botocore.config import Config
from botocore.exceptions import ClientError
from loguru import logger

JPEG_CONTENT_TYPE = "image/jpeg"
BACKUP_SUFFIX = ".heic.bak"
DEFAULT_BUCKET = "rings3files"
JPEG_QUALITY = 90

_HEIC_BRANDS = frozenset(
    {b"heic", b"heix", b"hevc", b"heim", b"heis", b"hevm", b"hevs"}
)
_AVIF_BRANDS = frozenset({b"avif", b"avis"})
_HEIF_CONTAINER = frozenset({b"mif1", b"msf1"})
_MISSING_CODES = frozenset({"404", "NoSuchKey", "NotFound"})


@dataclass(frozen=True)
class KeyResult:
    key: str
    action: str
    sniffed: str
    content_type: str = ""


def resolve_key(prefix: str, key: str) -> str:
    if not prefix:
        return key
    return f"{prefix.rstrip('/')}/{key.lstrip('/')}"


def _ftyp_brands(data: bytes) -> set[bytes]:
    if len(data) < 12 or data[4:8] != b"ftyp":
        return set()
    brands = {data[8:12]}
    for offset in range(16, min(len(data), 64) - 3, 4):
        brands.add(data[offset : offset + 4])
    return brands


def sniff(data: bytes) -> str:
    if data[:3] == b"\xff\xd8\xff":
        return "jpeg"
    brands = _ftyp_brands(data)
    if not brands:
        return "other"
    if brands & _AVIF_BRANDS and not (brands & _HEIC_BRANDS):
        return "other"
    if brands & _HEIC_BRANDS or brands & _HEIF_CONTAINER:
        return "heic"
    return "other"


def _content_type_is_jpeg(content_type: str) -> bool:
    return content_type.split(";", 1)[0].strip().lower() == JPEG_CONTENT_TYPE


def heic_to_jpeg(data: bytes, quality: int = JPEG_QUALITY) -> bytes:
    try:
        from PIL import Image, ImageOps
        from pillow_heif import register_heif_opener
    except ImportError as exc:
        raise RuntimeError(
            "HEIC transcode needs pillow and pillow-heif: "
            "uv pip install pillow pillow-heif"
        ) from exc

    register_heif_opener()
    with Image.open(io.BytesIO(data)) as img:
        img = ImageOps.exif_transpose(img)
        if img.mode != "RGB":
            img = img.convert("RGB")
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=quality, optimize=True)
        return buf.getvalue()


def _s3_client() -> Any:
    return boto3.client(
        "s3",
        config=Config(
            connect_timeout=60,
            read_timeout=300,
            retries={"max_attempts": 3, "mode": "standard"},
        ),
    )


def _is_missing(exc: ClientError) -> bool:
    code = str(exc.response.get("Error", {}).get("Code", ""))
    return code in _MISSING_CODES


def _get_object(
    client: Any, bucket: str, key: str
) -> tuple[bytes, str] | None:
    try:
        obj = client.get_object(Bucket=bucket, Key=key)
    except ClientError as exc:
        if _is_missing(exc):
            return None
        raise
    body = obj["Body"].read()
    return body, str(obj.get("ContentType") or "")


def _exists(client: Any, bucket: str, key: str) -> bool:
    try:
        client.head_object(Bucket=bucket, Key=key)
    except ClientError as exc:
        if _is_missing(exc):
            return False
        raise
    return True


def _put(
    client: Any, bucket: str, key: str, body: bytes, content_type: str
) -> None:
    client.put_object(
        Bucket=bucket, Key=key, Body=body, ContentType=content_type
    )


def process_key(
    client: Any,
    bucket: str,
    key: str,
    *,
    dry_run: bool,
    fix_content_type: bool,
    transcode: Callable[[bytes], bytes],
) -> KeyResult:
    got = _get_object(client, bucket, key)
    if got is None:
        logger.warning("missing {}", key)
        return KeyResult(key, "missing", "missing")

    body, content_type = got
    kind = sniff(body)
    if kind == "heic":
        if dry_run:
            logger.info("would rewrite HEIC {}", key)
            return KeyResult(key, "would_rewrite", kind, content_type)
        backup_key = f"{key}{BACKUP_SUFFIX}"
        if not _exists(client, bucket, backup_key):
            _put(
                client,
                bucket,
                backup_key,
                body,
                content_type or "image/heic",
            )
            logger.info("backed up {} -> {}", key, backup_key)
        jpeg = transcode(body)
        _put(client, bucket, key, jpeg, JPEG_CONTENT_TYPE)
        logger.info("rewrote {} to JPEG", key)
        return KeyResult(key, "rewrote", kind, JPEG_CONTENT_TYPE)

    if kind == "jpeg":
        if _content_type_is_jpeg(content_type):
            logger.info("already JPEG {}", key)
            return KeyResult(key, "skipped_jpeg", kind, content_type)
        if not fix_content_type:
            logger.info(
                "JPEG body with Content-Type {} {}; "
                "pass --fix-content-type to set image/jpeg",
                content_type,
                key,
            )
            return KeyResult(key, "skipped_jpeg", kind, content_type)
        if dry_run:
            logger.info("would fix Content-Type on JPEG {}", key)
            return KeyResult(key, "would_fix_content_type", kind, content_type)
        _put(client, bucket, key, body, JPEG_CONTENT_TYPE)
        logger.info("fixed Content-Type on {}", key)
        return KeyResult(key, "fixed_content_type", kind, JPEG_CONTENT_TYPE)

    logger.info("skipping non-image {} sniffed={}", key, kind)
    return KeyResult(key, "skipped_other", kind, content_type)


def run_script(
    keys: list[str] | None = None,
    prefix: str = "",
    bucket: str = DEFAULT_BUCKET,
    dry_run: bool = True,
    fix_content_type: bool = False,
    s3_client: Any | None = None,
    transcode: Callable[[bytes], bytes] | None = None,
) -> list[KeyResult]:
    if not keys:
        raise ValueError("keys is required")
    client = s3_client if s3_client is not None else _s3_client()
    convert = transcode if transcode is not None else heic_to_jpeg
    logger.info(
        "rewrite_heic bucket={} prefix={} dry_run={} "
        "fix_content_type={} keys={}",
        bucket,
        prefix,
        dry_run,
        fix_content_type,
        len(keys),
    )
    results = [
        process_key(
            client,
            bucket,
            resolve_key(prefix, raw),
            dry_run=dry_run,
            fix_content_type=fix_content_type,
            transcode=convert,
        )
        for raw in keys
    ]
    counts = dict(Counter(result.action for result in results))
    logger.info("rewrite_heic done {}", counts)
    return results


@click.command()
@click.argument("keys", nargs=-1, required=True)
@click.option("--bucket", default=DEFAULT_BUCKET, show_default=True)
@click.option(
    "--prefix",
    default="",
    help="Group/letter/response S3 prefix prepended to each key suffix.",
)
@click.option(
    "--dry-run/--apply",
    default=True,
    show_default=True,
    help="Dry-run logs intended writes; --apply puts objects.",
)
@click.option(
    "--fix-content-type",
    is_flag=True,
    default=False,
    help="Set Content-Type image/jpeg on existing JPEG bodies.",
)
def main(
    keys: tuple[str, ...],
    bucket: str,
    prefix: str,
    dry_run: bool,
    fix_content_type: bool,
) -> None:
    run_script(
        keys=list(keys),
        prefix=prefix,
        bucket=bucket,
        dry_run=dry_run,
        fix_content_type=fix_content_type,
    )


if __name__ == "__main__":
    main()
