"""One-off S3 rewrite: HEIC objects to JPEG at the same key.

For HEIC, backup at ``<key>.heic.bak`` then put JPEG at the original key
with Content-Type ``image/jpeg``. ``--fix-content-type`` sets
``image/jpeg`` on bodies that are already JPEG. Default is dry-run.
Idempotent: skips JPEG-at-key and does not overwrite an existing backup.

Transcode needs ``pillow`` and ``pillow-heif``::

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

Add ``--apply`` to write. Do not run ``--apply`` against prod from CI
or a cloud agent; Neil runs it with prod AWS creds. After ``--apply``,
invalidate the rewritten keys on CloudFront
(``du32exnxihxuf.cloudfront.net``) so the letter UI and emails do not
keep serving cached HEIC.
"""

from __future__ import annotations

import io
from collections.abc import Callable
from dataclasses import dataclass

import boto3
import click
from botocore.config import Config
from botocore.exceptions import ClientError
from loguru import logger

JPEG_CONTENT_TYPE = "image/jpeg"
BACKUP_SUFFIX = ".heic.bak"
DEFAULT_BUCKET = "rings3files"

_HEIC_BRANDS = frozenset(
    {b"heic", b"heix", b"hevc", b"heim", b"heis", b"hevm", b"hevs"}
)
_AVIF_BRANDS = frozenset({b"avif", b"avis"})
_HEIF_CONTAINER = frozenset({b"mif1", b"msf1"})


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
    size = int.from_bytes(data[0:4], "big")
    if size < 16 or size > len(data):
        return {data[8:12]}
    brands = {data[8:12]}
    for offset in range(16, size - 3, 4):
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


def heic_to_jpeg(data: bytes) -> bytes:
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
        img.save(buf, format="JPEG", quality=90, optimize=True)
        return buf.getvalue()


def _is_missing(exc: ClientError) -> bool:
    return exc.response["Error"]["Code"] in {"404", "NoSuchKey"}


def _s3_client() -> object:
    return boto3.client(
        "s3",
        config=Config(
            connect_timeout=60,
            read_timeout=300,
            retries={"max_attempts": 3, "mode": "standard"},
        ),
    )


def process_key(
    client: object,
    bucket: str,
    key: str,
    *,
    dry_run: bool,
    fix_content_type: bool,
    transcode: Callable[[bytes], bytes] = heic_to_jpeg,
) -> KeyResult:
    try:
        obj = client.get_object(Bucket=bucket, Key=key)
    except ClientError as exc:
        if not _is_missing(exc):
            raise
        logger.warning("missing {}", key)
        return KeyResult(key, "missing", "missing")

    body = obj["Body"].read()
    content_type = obj.get("ContentType") or ""
    kind = sniff(body)
    if kind == "heic":
        if dry_run:
            logger.info("would rewrite HEIC {}", key)
            return KeyResult(key, "would_rewrite", kind, content_type)
        jpeg = transcode(body)
        if sniff(jpeg) != "jpeg":
            raise ValueError(f"transcode of {key} did not produce JPEG")
        backup_key = f"{key}{BACKUP_SUFFIX}"
        try:
            client.head_object(Bucket=bucket, Key=backup_key)
        except ClientError as exc:
            if not _is_missing(exc):
                raise
            client.put_object(
                Bucket=bucket,
                Key=backup_key,
                Body=body,
                ContentType=content_type or "image/heic",
            )
            logger.info("backed up {} -> {}", key, backup_key)
        client.put_object(
            Bucket=bucket,
            Key=key,
            Body=jpeg,
            ContentType=JPEG_CONTENT_TYPE,
        )
        logger.info("rewrote {} to JPEG", key)
        return KeyResult(key, "rewrote", kind, JPEG_CONTENT_TYPE)

    if kind == "jpeg":
        ctype = content_type.split(";", 1)[0].strip().lower()
        if ctype == JPEG_CONTENT_TYPE:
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
        client.put_object(
            Bucket=bucket,
            Key=key,
            Body=body,
            ContentType=JPEG_CONTENT_TYPE,
        )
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
    s3_client: object | None = None,
    transcode: Callable[[bytes], bytes] = heic_to_jpeg,
) -> list[KeyResult]:
    if not keys:
        raise ValueError("keys is required")
    client = s3_client if s3_client is not None else _s3_client()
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
            transcode=transcode,
        )
        for raw in keys
    ]
    logger.info("rewrite_heic done {}", [r.action for r in results])
    return results


@click.command()
@click.argument("keys", nargs=-1, required=True)
@click.option("--bucket", required=True)
@click.option("--prefix", default="")
@click.option("--dry-run/--apply", default=True, show_default=True)
@click.option("--fix-content-type", is_flag=True, default=False)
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
