"""add user genesis_sub

Revision ID: 74870c253e72
Revises: 3eb1b3194582
Create Date: 2026-12-29 19:35:00.081247

"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "74870c253e72"
down_revision: Union[str, None] = "3eb1b3194582"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add nullable unique genesis_sub on user."""
    op.add_column("user", sa.Column("genesis_sub", sa.String(), nullable=True))
    op.create_index(
        op.f("ix_user_genesis_sub"),
        "user",
        ["genesis_sub"],
        unique=True,
    )


def downgrade() -> None:
    """Drop genesis_sub."""
    op.drop_index(op.f("ix_user_genesis_sub"), table_name="user")
    op.drop_column("user", "genesis_sub")
