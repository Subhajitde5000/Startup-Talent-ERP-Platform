"""Opaque keyset cursors for feeds (AGENTS.md section 5: cursor pagination
for Community). Step 10b.

A cursor is URL-safe base64 of a small JSON object: a ``kind`` naming the
sort it belongs to, plus the sort-key values of the last row returned. The
caller asks for the rows that come after those values in the same order, so
pages stay fast at any depth (no OFFSET) and stable while new rows arrive.

Cursors are not signed: forging one only moves the caller's own position in
a list they may read anyway. Every value is type-checked on decode, and a
cursor made for another sort is rejected, so a bad cursor is always a 422
(``INVALID_CURSOR``), never a 500.
"""

import base64
import binascii
import json
import uuid
from collections.abc import Sequence
from datetime import datetime
from typing import Literal

from app.core.exceptions import AppException

CursorValue = datetime | uuid.UUID | int
CursorType = Literal["datetime", "uuid", "int"]

MAX_CURSOR_LENGTH = 512


def _invalid() -> AppException:
    msg = "The cursor is invalid or belongs to a different list. Start again without it."
    return AppException(
        "INVALID_CURSOR",
        msg,
        422,
        [{"loc": ["query", "cursor"], "msg": msg, "type": "value_error"}],
    )


def encode_cursor(kind: str, values: Sequence[CursorValue]) -> str:
    """Pack the last row's sort-key values into an opaque token."""
    packed: list[str | int] = []
    for value in values:
        if isinstance(value, datetime):
            packed.append(value.isoformat())
        elif isinstance(value, uuid.UUID):
            packed.append(str(value))
        else:
            packed.append(int(value))
    raw = json.dumps({"k": kind, "v": packed}, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def decode_cursor(token: str, kind: str, types: Sequence[CursorType]) -> list[CursorValue]:
    """Unpack a token made by ``encode_cursor`` for the same ``kind``; the
    values come back typed in ``types`` order. Raises a 422 otherwise."""
    if not token or len(token) > MAX_CURSOR_LENGTH:
        raise _invalid()
    try:
        raw = base64.urlsafe_b64decode(token + "=" * (-len(token) % 4))
        data = json.loads(raw)
    except (binascii.Error, ValueError):
        raise _invalid() from None
    if not isinstance(data, dict) or data.get("k") != kind:
        raise _invalid()
    values = data.get("v")
    if not isinstance(values, list) or len(values) != len(types):
        raise _invalid()
    out: list[CursorValue] = []
    try:
        for value, typ in zip(values, types, strict=True):
            if typ == "datetime" and isinstance(value, str):
                out.append(datetime.fromisoformat(value))
            elif typ == "uuid" and isinstance(value, str):
                out.append(uuid.UUID(value))
            elif typ == "int" and isinstance(value, int) and not isinstance(value, bool):
                out.append(value)
            else:
                raise ValueError(typ)
    except ValueError:
        raise _invalid() from None
    return out
