"""Keyset (cursor) pagination on ``(created_at, id)`` (first used by Step 10).

Offset paging skips or repeats rows when new ones arrive between pages,
which a busy feed always has. A cursor names the last row of the previous
page instead; the next page is everything strictly after it in the sort
order. ``id`` breaks ties between rows with the same timestamp, so the
order is total and no row is lost or seen twice.

The cursor is opaque to clients (URL-safe base64 of ``<iso time>|<uuid>``).
A tampered or malformed cursor is a 422 on ``query.cursor``.

Usage::

    after = decode_cursor(cursor)
    stmt = stmt.where(keyset_filter(Model.created_at, Model.id, after, descending=True))
    stmt = stmt.order_by(*keyset_order(Model.created_at, Model.id, descending=True))
    rows = (await db.execute(stmt.limit(limit + 1))).scalars().all()
    page, next_cursor = page_of(rows, limit, lambda r: (r.created_at, r.id))
"""

import base64
import binascii
import uuid
from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from typing import Any, TypeVar

from sqlalchemy import and_, or_, true
from sqlalchemy.sql.elements import ColumnElement

from app.core.exceptions import validation_error

T = TypeVar("T")
Key = tuple[datetime, uuid.UUID]


def _utc(value: datetime) -> datetime:
    # SQLite hands back naive datetimes; every stored time is UTC.
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def encode_cursor(created_at: datetime, row_id: uuid.UUID) -> str:
    raw = f"{_utc(created_at).isoformat()}|{row_id}".encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def decode_cursor(value: str | None) -> Key | None:
    if not value:
        return None
    try:
        padded = value + "=" * (-len(value) % 4)
        stamp, row_id = base64.urlsafe_b64decode(padded.encode()).decode().split("|", 1)
        return _utc(datetime.fromisoformat(stamp)), uuid.UUID(row_id)
    except (ValueError, binascii.Error, UnicodeDecodeError) as exc:
        raise validation_error(
            "Invalid cursor.",
            details=[{"loc": ["query", "cursor"], "msg": "Invalid cursor.", "type": "value_error"}],
        ) from exc


def keyset_filter(
    created_col: Any, id_col: Any, after: Key | None, *, descending: bool
) -> ColumnElement[bool]:
    """Rows strictly after ``after`` in the chosen order (all rows if None)."""
    if after is None:
        return true()
    at, row_id = after
    # ``at`` is aware UTC: PostgreSQL compares timestamptz exactly, and
    # SQLAlchemy's SQLite DateTime writes the same UTC wall time as the
    # stored text (services always store UTC times with microseconds).
    # The redundant ``<=`` / ``>=`` bound lets PostgreSQL turn the OR into an
    # index range, so a deep page does not rescan everything before it.
    if descending:
        return and_(
            created_col <= at, or_(created_col < at, and_(created_col == at, id_col < row_id))
        )
    return and_(created_col >= at, or_(created_col > at, and_(created_col == at, id_col > row_id)))


def keyset_order(created_col: Any, id_col: Any, *, descending: bool) -> tuple[Any, Any]:
    if descending:
        return created_col.desc(), id_col.desc()
    return created_col.asc(), id_col.asc()


def page_of(rows: Sequence[T], limit: int, key: Callable[[T], Key]) -> tuple[list[T], str | None]:
    """Trim a ``limit + 1`` fetch to ``limit`` rows and build the next cursor."""
    page = list(rows[:limit])
    if len(rows) > limit and page:
        return page, encode_cursor(*key(page[-1]))
    return page, None


# ------------------------------------------------------------------ scored cursors

ScoredKey = tuple[int, datetime, uuid.UUID]


def encode_scored_cursor(score: int, created_at: datetime, row_id: uuid.UUID) -> str:
    """Cursor for lists ordered by ``(score DESC, created_at DESC, id DESC)``
    (Step 10e "Top this week"). Not interchangeable with plain cursors: each
    decoder rejects the other's format with a 422."""
    raw = f"s{int(score)}|{_utc(created_at).isoformat()}|{row_id}".encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def decode_scored_cursor(value: str | None) -> ScoredKey | None:
    if not value:
        return None
    try:
        padded = value + "=" * (-len(value) % 4)
        score, stamp, row_id = base64.urlsafe_b64decode(padded.encode()).decode().split("|", 2)
        if not score.startswith("s"):
            raise ValueError("not a scored cursor")
        return int(score[1:]), _utc(datetime.fromisoformat(stamp)), uuid.UUID(row_id)
    except (ValueError, binascii.Error, UnicodeDecodeError) as exc:
        raise validation_error(
            "Invalid cursor.",
            details=[{"loc": ["query", "cursor"], "msg": "Invalid cursor.", "type": "value_error"}],
        ) from exc


def scored_keyset_filter(
    score_expr: Any, created_col: Any, id_col: Any, after: ScoredKey | None
) -> ColumnElement[bool]:
    """Rows strictly after ``after`` in ``(score, created_at, id)`` DESC order."""
    if after is None:
        return true()
    score, at, row_id = after
    return or_(
        score_expr < score,
        and_(
            score_expr == score,
            or_(created_col < at, and_(created_col == at, id_col < row_id)),
        ),
    )
