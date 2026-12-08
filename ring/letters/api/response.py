"""Response API endpoints.

This module provides FastAPI endpoints for managing responses, including editing
response text and uploading images. Note that the image upload endpoint is
deprecated in favor of the question-level image upload endpoint.
"""

from __future__ import annotations

from typing import cast

from fastapi import APIRouter, Depends, HTTPException, UploadFile

from ring.authz.authz import load_and_check
from ring.authz.enforcer import Action
from ring.fastapp.dependencies import (
    AuthenticatedRequestDependencies,
    get_request_dependencies,
)
from ring.letters.crud import (
    question as question_crud,
)
from ring.letters.crud import (
    response as response_crud,
)
from ring.letters.crud.response import delete_image_from_response
from ring.letters.models.response_model import Response
from ring.letters.schemas.response import ResponseCreateBase
from ring.parties.models.user_model import User
from ring.ring_pydantic.linked_schemas import ResponseLinked

router = APIRouter()


def _require_response_owner_or_admin(user: User, response: Response) -> None:
    """Match the UI: only the author (or group admin) may mutate a response."""
    if (
        user == response.participant
        or user == response.question.letter.group.admin
    ):
        return
    raise HTTPException(
        status_code=403,
        detail=(
            "Only the response author or group admin can modify this response"
        ),
    )


@router.post(
    "/response/{response_api_id}:edit_response",
    response_model=ResponseLinked,
)
def edit_response(
    response_api_id: str,
    response: ResponseCreateBase,
    req_dep: AuthenticatedRequestDependencies = Depends(
        get_request_dependencies,
    ),
) -> Response:
    """Update the text content of a response.

    Args:
        response_api_id (str): API identifier of the response to edit
        response (ResponseCreateBase): Updated response content
        req_dep (AuthenticatedRequestDependencies): Request dependencies including database session and auth

    Returns:
        Response: Updated response

    Raises:
        PermissionError: If the caller is not a member of the response's group
        HTTPException: If the caller is not the author or group admin
        IDNotFoundException: If response with given API ID is not found
    """
    update_response = cast(
        Response,
        load_and_check(
            req_dep.db,
            req_dep.current_user,
            Action.READ,
            response_api_id,
        ),
    )
    _require_response_owner_or_admin(req_dep.current_user, update_response)
    question_crud.edit_response(
        req_dep.db,
        update_response,
        response.response_text,
    )
    req_dep.db.commit()
    return update_response


@router.post(
    "/response/{response_api_id}:upload_image",
    response_model=ResponseLinked,
    deprecated=True,
)
def upload_image(
    response_api_id: str,
    response_images: list[UploadFile],
    req_dep: AuthenticatedRequestDependencies = Depends(
        get_request_dependencies,
    ),
) -> Response:
    """Upload images to attach to a response.

    This endpoint is deprecated. Use the question-level image upload endpoint instead.

    Args:
        response_api_id (str): API identifier of the response
        response_images (list[UploadFile]): List of image files to upload
        req_dep (AuthenticatedRequestDependencies): Request dependencies including database session and auth

    Returns:
        Response: Updated response with attached images

    Raises:
        PermissionError: If the caller is not a member of the response's group
        HTTPException: If the caller is not the author or group admin, or a
            HEIC/HEIF upload cannot be converted to JPEG
        IDNotFoundException: If response with given API ID is not found
    """
    update_response = cast(
        Response,
        load_and_check(
            req_dep.db,
            req_dep.current_user,
            Action.READ,
            response_api_id,
        ),
    )
    _require_response_owner_or_admin(req_dep.current_user, update_response)
    try:
        response_crud.upload_image(
            req_dep.db,
            update_response,
            response_images,
        )
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    req_dep.db.commit()
    return update_response


@router.delete(
    "/response/{response_api_id}:delete_image",
    response_model=ResponseLinked,
)
def delete_image(
    response_api_id: str,
    s3_url: str,
    req_dep: AuthenticatedRequestDependencies = Depends(
        get_request_dependencies,
    ),
) -> Response:
    """Delete an image from a response.

    Removes the image association and deletes the Image model row.
    The S3 file is not deleted to avoid data loss.

    Args:
        response_api_id (str): API identifier of the response
        s3_url (str): S3 URL of the image to delete
        req_dep (AuthenticatedRequestDependencies): Request dependencies including database session and auth

    Returns:
        Response: Updated response without the deleted image

    Raises:
        PermissionError: If the caller is not a member of the response's group
        HTTPException: If the caller is not the author or group admin
        IDNotFoundException: If response with given API ID is not found
        ValueError: If image is not found in the response
    """
    db_response = cast(
        Response,
        load_and_check(
            req_dep.db,
            req_dep.current_user,
            Action.READ,
            response_api_id,
        ),
    )
    _require_response_owner_or_admin(req_dep.current_user, db_response)

    delete_image_from_response(
        req_dep.db,
        db_response,
        s3_url,
    )
    req_dep.db.commit()

    return db_response
