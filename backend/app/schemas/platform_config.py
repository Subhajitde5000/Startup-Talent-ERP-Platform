"""Platform configuration (Step 15l): strict inputs and views.

Server-owned fields (ids, ``changed_by``, ``updated_by``, timestamps) never
appear in an input, and the keys (``key``, ``limit_key``) are fixed after
creation, so they are not in the update models. Flag and limit inputs forbid
extra keys and need a reason (3-500 characters). Preference updates follow
``PATCH /admin/me`` (your own account): no reason, still audited.
"""

import json
import math
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Any
from uuid import UUID

from pydantic import BaseModel, Field, JsonValue, field_validator, model_validator

from app.models.platform_config import (
    DESCRIPTION_MAX,
    JSON_VALUE_MAX_BYTES,
    KEY_PATTERN,
    LIMIT_TEXT_MAX,
    LOCKED_CATEGORIES,
    NAME_MAX,
    STRING_VALUE_MAX,
    UNIT_MAX,
    Density,
    FlagEnvironment,
    FlagKind,
    FlagStatus,
    FontScale,
    LimitScope,
    NotificationCategory,
    PlatformTeam,
    Theme,
)
from app.schemas.admin import AdminReasonRequest, _Strict
from app.schemas.common import clean_text
from app.schemas.compliance import _required, _Update
from app.schemas.moderation import AdminCaseHistoryItem, ModerationPersonRef

ConfigKey = Annotated[str, Field(min_length=2, max_length=63, pattern=KEY_PATTERN)]
Environments = Annotated[list[FlagEnvironment], Field(min_length=1, max_length=3)]

_DEFAULT_VALUES: dict[FlagKind, Any] = {
    FlagKind.boolean: False,
    FlagKind.number: 0,
    FlagKind.string: "",
    FlagKind.json: {},
}


def default_flag_value(kind: FlagKind) -> Any:
    value = _DEFAULT_VALUES[kind]
    return dict(value) if isinstance(value, dict) else value


def check_flag_value(kind: FlagKind, value: Any) -> Any:
    """The value must match the flag type. Raises ValueError otherwise."""
    if kind == FlagKind.boolean:
        if not isinstance(value, bool):
            raise ValueError("A boolean flag needs true or false.")
    elif kind == FlagKind.number:
        if isinstance(value, bool) or not isinstance(value, int | float):
            raise ValueError("A number flag needs a number.")
        if isinstance(value, float) and not math.isfinite(value):
            raise ValueError("A number flag needs a finite number.")
    elif kind == FlagKind.string:
        if not isinstance(value, str):
            raise ValueError("A string flag needs a string.")
        if len(value) > STRING_VALUE_MAX:
            raise ValueError(f"A string value can be at most {STRING_VALUE_MAX} characters.")
    else:
        if not isinstance(value, dict | list):
            raise ValueError("A json flag needs an object or an array.")
        size = len(json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode())
        if size > JSON_VALUE_MAX_BYTES:
            raise ValueError(f"A json value can be at most {JSON_VALUE_MAX_BYTES} bytes.")
    return value


def _unique(values: list[FlagEnvironment] | None) -> list[FlagEnvironment] | None:
    if values is None:
        return None
    if len(set(values)) != len(values):
        raise ValueError("List each environment once.")
    return values


# ------------------------------------------------------------ feature flags


class _FlagFields(AdminReasonRequest):
    @field_validator("name", check_fields=False)
    @classmethod
    def _name(cls, value: str | None) -> str | None:
        return _required(value, NAME_MAX) if value is not None else None

    @field_validator("description", check_fields=False)
    @classmethod
    def _description(cls, value: str | None) -> str | None:
        return clean_text(value, DESCRIPTION_MAX)

    @field_validator("environments", check_fields=False)
    @classmethod
    def _environments(cls, value: list[FlagEnvironment] | None) -> list[FlagEnvironment] | None:
        return _unique(value)


class FeatureFlagCreate(_FlagFields):
    """``value`` defaults by type (false, 0, "" or {}). A new flag cannot
    start archived."""

    key: ConfigKey
    name: str = Field(max_length=NAME_MAX)
    description: str | None = Field(default=None, max_length=DESCRIPTION_MAX)
    flag_type: FlagKind = FlagKind.boolean
    value: JsonValue = None
    status: FlagStatus = FlagStatus.off
    environments: Environments = Field(default_factory=lambda: [FlagEnvironment.production])
    rollout_pct: int = Field(default=0, ge=0, le=100)
    owner_team: PlatformTeam

    @model_validator(mode="after")
    def _consistent(self) -> "FeatureFlagCreate":
        if self.status == FlagStatus.archived:
            raise ValueError("A new flag cannot be archived.")
        if "value" not in self.model_fields_set:
            self.value = default_flag_value(self.flag_type)
        elif self.value is None:
            raise ValueError("value cannot be null.")
        check_flag_value(self.flag_type, self.value)
        return self


class FeatureFlagUpdate(_FlagFields, _Update):
    """Changing ``flag_type`` needs a ``value`` of the new type unless the
    current value already fits. Archiving is final."""

    NOT_NULL = (
        "name",
        "flag_type",
        "value",
        "status",
        "environments",
        "rollout_pct",
        "owner_team",
    )

    name: str | None = Field(default=None, max_length=NAME_MAX)
    description: str | None = Field(default=None, max_length=DESCRIPTION_MAX)
    flag_type: FlagKind | None = None
    value: JsonValue = None
    status: FlagStatus | None = None
    environments: Environments | None = None
    rollout_pct: int | None = Field(default=None, ge=0, le=100)
    owner_team: PlatformTeam | None = None


class FeatureFlagRead(BaseModel):
    id: UUID
    key: str
    name: str
    description: str | None
    flag_type: FlagKind
    value: JsonValue
    status: FlagStatus
    environments: list[FlagEnvironment]
    rollout_pct: int
    owner_team: PlatformTeam
    changed_by: ModerationPersonRef | None
    created_at: datetime
    updated_at: datetime


class FeatureFlagDetail(FeatureFlagRead):
    history: list[AdminCaseHistoryItem]


class FlagCounts(BaseModel):
    off: int
    on: int
    staged: int
    archived: int


class FeatureFlagPage(BaseModel):
    items: list[FeatureFlagRead]
    total: int
    limit: int
    offset: int
    counts: FlagCounts


# ------------------------------------------------------------ platform limits


class _LimitFields(AdminReasonRequest):
    @field_validator("label", check_fields=False)
    @classmethod
    def _label(cls, value: str | None) -> str | None:
        return _required(value, NAME_MAX) if value is not None else None

    @field_validator("value_text", check_fields=False)
    @classmethod
    def _text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = clean_text(value, LIMIT_TEXT_MAX)
        if cleaned is None:
            raise ValueError("must not be blank")
        return cleaned

    @field_validator("unit", check_fields=False)
    @classmethod
    def _unit(cls, value: str | None) -> str | None:
        return clean_text(value, UNIT_MAX)


LimitNumber = Annotated[Decimal, Field(ge=0, max_digits=18, decimal_places=4)]


class PlatformLimitCreate(_LimitFields):
    """Exactly one of ``value_num`` / ``value_text``."""

    limit_key: ConfigKey
    label: str = Field(max_length=NAME_MAX)
    value_num: LimitNumber | None = None
    value_text: str | None = Field(default=None, max_length=LIMIT_TEXT_MAX)
    unit: str | None = Field(default=None, max_length=UNIT_MAX)
    scope: LimitScope = LimitScope.global_
    owner_team: PlatformTeam

    @model_validator(mode="after")
    def _one_value(self) -> "PlatformLimitCreate":
        if (self.value_num is None) == (self.value_text is None):
            raise ValueError("Give exactly one of value_num or value_text.")
        return self


class PlatformLimitUpdate(_LimitFields, _Update):
    """To switch between a number and a text value, send the new one and
    null the other in the same request."""

    NOT_NULL = ("label", "scope", "owner_team")

    label: str | None = Field(default=None, max_length=NAME_MAX)
    value_num: LimitNumber | None = None
    value_text: str | None = Field(default=None, max_length=LIMIT_TEXT_MAX)
    unit: str | None = Field(default=None, max_length=UNIT_MAX)
    scope: LimitScope | None = None
    owner_team: PlatformTeam | None = None

    @model_validator(mode="after")
    def _not_both(self) -> "PlatformLimitUpdate":
        if self.value_num is not None and self.value_text is not None:
            raise ValueError("Give exactly one of value_num or value_text.")
        return self


class PlatformLimitRead(BaseModel):
    id: UUID
    limit_key: str
    label: str
    value_num: Decimal | None
    value_text: str | None
    unit: str | None
    scope: LimitScope
    owner_team: PlatformTeam
    updated_by: ModerationPersonRef | None
    created_at: datetime
    updated_at: datetime


class PlatformLimitDetail(PlatformLimitRead):
    history: list[AdminCaseHistoryItem]


class PlatformLimitPage(BaseModel):
    items: list[PlatformLimitRead]
    total: int
    limit: int
    offset: int


# ------------------------------------------------------------ admin preferences


class _NoNulls(_Strict):
    """At least one field; a given field cannot be null."""

    @model_validator(mode="after")
    def _given(self) -> "_NoNulls":
        if not self.model_fields_set:
            raise ValueError("Give at least one field to change.")
        for name in self.model_fields_set:
            if getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null.")
        return self


class ChannelsUpdate(_NoNulls):
    in_app: bool | None = None
    email: bool | None = None
    push: bool | None = None


class NotificationsUpdate(_NoNulls):
    """Security and escalations are always on: they accept ``true`` only."""

    security: ChannelsUpdate | None = None
    escalations: ChannelsUpdate | None = None
    sla_breaches: ChannelsUpdate | None = None
    approvals: ChannelsUpdate | None = None
    maintenance: ChannelsUpdate | None = None

    @model_validator(mode="after")
    def _locked(self) -> "NotificationsUpdate":
        for category in LOCKED_CATEGORIES:
            channels = getattr(self, category.value)
            if channels is None:
                continue
            for name in channels.model_fields_set:
                if getattr(channels, name) is False:
                    raise ValueError(
                        f"{category.value} notifications are always on and cannot be turned off."
                    )
        return self


class AdminPreferencesUpdate(_NoNulls):
    notifications: NotificationsUpdate | None = None
    theme: Theme | None = None
    density: Density | None = None
    font_scale: FontScale | None = None
    high_contrast: bool | None = None
    reduce_motion: bool | None = None


class NotificationPreference(BaseModel):
    category: NotificationCategory
    in_app: bool
    email: bool
    push: bool
    locked: bool


class AdminPreferencesRead(BaseModel):
    notifications: list[NotificationPreference]
    theme: Theme
    density: Density
    font_scale: FontScale
    high_contrast: bool
    reduce_motion: bool
    # Null until you change something (the defaults apply until then).
    updated_at: datetime | None
