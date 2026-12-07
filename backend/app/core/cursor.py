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

from sqlalchemy import true, tuple_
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
    # A row-value comparison (both dialects support it) lets PostgreSQL
    # start the index scan at the cursor instead of filtering from the top,
    # so deep pages stay as cheap as the first one (10e).
    if descending:
        return tuple_(created_col, id_col) < tuple_(at, row_id)
    return tuple_(created_col, id_col) > tuple_(at, row_id)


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


# ------------------------------------------------------------------ ranked lists
#
# Step 10e "Top this week" sorts by a score first (helpful votes), then by
# ``(created_at, id)``. Its cursor carries the score too, so it is a
# different cursor from the plain one: passing one kind to the other list is
# a 422. A score that changes between two page loads can make one post
# repeat or be skipped once; that is the documented trade-off of ranking by
# a live counter without offsets.

RankedKey = tuple[int, datetime, uuid.UUID]


def encode_ranked_cursor(score: int, created_at: datetime, row_id: uuid.UUID) -> str:
    raw = f"r{int(score)}|{_utc(created_at).isoformat()}|{row_id}".encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def decode_ranked_cursor(value: str | None) -> RankedKey | None:
    if not value:
        return None
    try:
        padded = value + "=" * (-len(value) % 4)
        score, stamp, row_id = base64.urlsafe_b64decode(padded.encode()).decode().split("|", 2)
        if not score.startswith("r"):
            raise ValueError("not a ranked cursor")
        return int(score[1:]), _utc(datetime.fromisoformat(stamp)), uuid.UUID(row_id)
    except (ValueError, binascii.Error, UnicodeDecodeError) as exc:
        raise validation_error(
            "Invalid cursor.",
            details=[{"loc": ["query", "cursor"], "msg": "Invalid cursor.", "type": "value_error"}],
        ) from exc


def ranked_filter(
    score_col: Any, created_col: Any, id_col: Any, after: RankedKey | None
) -> ColumnElement[bool]:
    """Rows strictly after ``after`` in ``score DESC, created_at DESC, id DESC``."""
    if after is None:
        return true()
    return tuple_(score_col, created_col, id_col) < tuple_(*after)


def ranked_page_of(
    rows: Sequence[T], limit: int, key: Callable[[T], RankedKey]
) -> tuple[list[T], str | None]:
    page = list(rows[:limit])
    if len(rows) > limit and page:
        return page, encode_ranked_cursor(*key(page[-1]))
    return page, None
