"""HEIC uploads convert to JPEG and S3 objects get a real ContentType."""

from __future__ import annotations

from io import BytesIO
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
from fastapi import HTTPException, UploadFile
from fastapi.testclient import TestClient
from PIL import Image as PILImage
from sqlalchemy.orm import Session
from starlette.datastructures import Headers

from ring.letters.crud.response import (
    HEIC_CONVERT_FAILED,
    _prepare_upload,
    upload_image,
)
from ring.parties.models.user_model import User
from ring.s3.models.s3_model import MediaType
from ring.tests.factories.letters.letter_factory import LetterFactory
from ring.tests.factories.letters.question_factory import QuestionFactory
from ring.tests.factories.letters.response_factory import ResponseFactory
from ring.tests.factories.parties.group_factory import GroupFactory

_HEIC_BYTES = (
    Path(__file__).resolve().parents[3] / "assets" / "sample.heic"
).read_bytes()


def _upload(
    data: bytes, filename: str, content_type: str | None
) -> UploadFile:
    headers = Headers(
        {"content-type": content_type} if content_type is not None else {}
    )
    return UploadFile(BytesIO(data), filename=filename, headers=headers)


def _jpeg_bytes() -> bytes:
    buf = BytesIO()
    PILImage.new("RGB", (4, 4), (10, 20, 30)).save(buf, format="JPEG")
    return buf.getvalue()


class TestPrepareUpload:
    def test_heic_fixture_converts_to_jpeg(self) -> None:
        fileobj, content_type = _prepare_upload(
            _upload(_HEIC_BYTES, "photo.heic", "image/heic")
        )
        assert content_type == "image/jpeg"
        assert fileobj.read(3) == b"\xff\xd8\xff"

    def test_heic_octet_stream_sniffs_and_converts(self) -> None:
        fileobj, content_type = _prepare_upload(
            _upload(_HEIC_BYTES, "IMG_1234.HEIC", "application/octet-stream")
        )
        assert content_type == "image/jpeg"
        assert fileobj.read(3) == b"\xff\xd8\xff"

    def test_heic_magic_without_filename_converts(self) -> None:
        fileobj, content_type = _prepare_upload(
            _upload(_HEIC_BYTES, "blob", "application/octet-stream")
        )
        assert content_type == "image/jpeg"
        assert fileobj.read(3) == b"\xff\xd8\xff"

    def test_jpeg_passthrough_keeps_type(self) -> None:
        jpeg = _jpeg_bytes()
        fileobj, content_type = _prepare_upload(
            _upload(jpeg, "photo.jpg", "image/jpeg")
        )
        assert content_type == "image/jpeg"
        assert fileobj.read() == jpeg

    def test_video_is_not_converted(self) -> None:
        mp4 = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 16
        fileobj, content_type = _prepare_upload(
            _upload(mp4, "clip.mp4", "video/mp4")
        )
        assert content_type == "video/mp4"
        assert fileobj.read() == mp4

    def test_bad_heic_raises_400(self) -> None:
        with pytest.raises(HTTPException) as exc_info:
            _prepare_upload(_upload(b"not-heic", "photo.heic", "image/heic"))
        assert exc_info.value.status_code == 400
        assert exc_info.value.detail == HEIC_CONVERT_FAILED


class TestUploadImage:
    @patch("ring.letters.crud.response.get_s3_client_dependencies")
    def test_heic_upload_sends_jpeg_and_content_type(
        self, mock_s3: MagicMock, db_session: Session
    ) -> None:
        client = MagicMock()
        mock_s3.return_value = client
        response = ResponseFactory.create()
        db_session.commit()

        upload_image(
            db_session,
            response,
            [_upload(_HEIC_BYTES, "photo.heic", "image/heic")],
        )

        client.upload_fileobj.assert_called_once()
        fileobj, bucket, key = client.upload_fileobj.call_args.args
        extra = client.upload_fileobj.call_args.kwargs["ExtraArgs"]
        assert extra == {"ContentType": "image/jpeg"}
        assert bucket == "rings3files"
        assert response.api_identifier in key
        assert fileobj.read(3) == b"\xff\xd8\xff"
        assert response.image_associations[0].image.media_type == (
            MediaType.IMAGE
        )

    @patch("ring.letters.crud.response.get_s3_client_dependencies")
    def test_jpeg_upload_sets_content_type(
        self, mock_s3: MagicMock, db_session: Session
    ) -> None:
        client = MagicMock()
        mock_s3.return_value = client
        response = ResponseFactory.create()
        db_session.commit()
        jpeg = _jpeg_bytes()

        upload_image(
            db_session,
            response,
            [_upload(jpeg, "photo.jpg", "image/jpeg")],
        )

        extra = client.upload_fileobj.call_args.kwargs["ExtraArgs"]
        fileobj = client.upload_fileobj.call_args.args[0]
        assert extra == {"ContentType": "image/jpeg"}
        assert fileobj.read() == jpeg


class TestUploadImageAPI:
    def test_failed_heic_conversion_returns_400(
        self,
        authenticated_client: TestClient,
        current_user: User,
        db_session: Session,
    ) -> None:
        group = GroupFactory.create(admin=current_user, members=[current_user])
        letter = LetterFactory.create(group=group)
        question = QuestionFactory.create(letter=letter)
        db_session.commit()

        rv = authenticated_client.post(
            f"/questions/question/{question.api_identifier}:upload_image",
            files={
                "response_image": ("photo.heic", b"not-heic", "image/heic")
            },
        )
        assert rv.status_code == 400
        assert rv.json()["detail"] == HEIC_CONVERT_FAILED
