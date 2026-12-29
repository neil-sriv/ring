"""SQLAlchemy model for user management.

This module defines the User model for managing user accounts in the Ring system,
including authentication, group memberships, and associated data.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Optional

from sqlalchemy import Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ring.api_identifier.api_identified_model import APIIdentified
from ring.api_identifier.util import APIPrefix, register_api_class
from ring.created_at import CreatedAtMixin
from ring.letters.models.response_model import Response
from ring.parties.models.user_group_assocation import user_group_association
from ring.ring_pydantic.linked_schemas import UserLinked
from ring.ring_pydantic.pydantic_model import PydanticModel
from ring.sqlalchemy_base import Base

if TYPE_CHECKING:
    from ring.notifications.models.inbox_item import InboxItem
    from ring.notifications.models.subscription import Subscription
    from ring.parties.models.group_model import Group


@register_api_class(APIPrefix.USER)
class User(Base, APIIdentified, PydanticModel, CreatedAtMixin):
    """SQLAlchemy model representing a user in the system.

    This model represents a user account with authentication details,
    group memberships, and associated responses and notifications.

    Attributes:
        id (int): Primary key
        name (Optional[str]): User's display name
        email (str): User's unique email address
        hashed_password (str): Securely hashed password
        api_identifier (str): Unique API identifier with 'usr' prefix
        genesis_sub (str | None): Genesis directory subject id, unset until
            backfill. Not a foreign key and not Ring's api_identifier.
        groups (list[Group]): Groups the user is a member of
        responses (list[Response]): User's responses to questions
        notification_subscriptions (list[Subscription]): Web push subscriptions
        inbox_items (list[InboxItem]): In-app inbox rows for this user
        spotify_refresh_token (str | None): Spotify refresh token, if linked
        created_at (datetime): Timestamp of user creation
    """

    __allow_unmapped__ = True
    __tablename__ = "user"

    API_ID_PREFIX = APIPrefix.USER
    PYDANTIC_MODEL = UserLinked

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    name: Mapped[Optional[str]] = mapped_column(nullable=True)
    email: Mapped[str] = mapped_column(unique=True, index=True)
    hashed_password: Mapped[str] = mapped_column()
    api_identifier: Mapped[str] = mapped_column(unique=True, index=True)
    genesis_sub: Mapped[Optional[str]] = mapped_column(
        unique=True, index=True, nullable=True, default=None
    )
    admin: Mapped[bool] = mapped_column(
        default=False, server_default="false", nullable=False
    )
    # OAuth refresh token for the user's own Spotify account. Never serialize
    # this onto API responses; the user schemas do not declare the field.
    spotify_refresh_token: Mapped[Optional[str]] = mapped_column(
        Text, nullable=True, default=None
    )

    groups: Mapped[list["Group"]] = relationship(
        secondary=user_group_association, back_populates="members"
    )
    responses: Mapped[list["Response"]] = relationship(
        back_populates="participant",
    )

    notification_subscriptions: list[Subscription]
    inbox_items: list[InboxItem]

    def __init__(
        self,
        email: str,
        name: Optional[str],
        hashed_password: str,
    ) -> None:
        """Initialize a new user.

        Args:
            email (str): User's email address
            name (Optional[str]): User's display name
            hashed_password (str): Pre-hashed password
        """
        APIIdentified.__init__(self)
        self.email = email
        self.name = name
        self.hashed_password = hashed_password

    @classmethod
    def create(
        cls,
        email: str,
        name: Optional[str],
        hashed_password: str,
    ) -> User:
        """Create a new user instance.

        Args:
            email (str): User's email address
            name (Optional[str]): User's display name
            hashed_password (str): Pre-hashed password

        Returns:
            User: New user instance
        """
        return cls(email, name, hashed_password)
