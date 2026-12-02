"""Security alert producer (Step 15g, part 2).

Kept apart from ``fraud_service`` (the admin side) so the sign-in code can
import it without pulling in moderation: it depends on models only.
Raising an alert is a system event, not an admin action, and is not
audited; staff changes to the alert are (``fraud_service.update_alert``).
"""

import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.fraud import ALERT_ACTIVE, AlertStatus, AlertType, SecurityAlert
from app.models.moderation import SeverityLevel

_ACTIVE = [s.value for s in ALERT_ACTIVE]


def _now() -> datetime:
    return datetime.now(UTC)


async def raise_alert(
    db: AsyncSession,
    alert_type: AlertType,
    *,
    severity: SeverityLevel,
    summary: str,
    user_id: uuid.UUID | None,
    ip: str | None,
    detail: str | None = None,
) -> SecurityAlert:
    """Record a security event in the caller's transaction (the caller
    commits). Repeats of an active alert for the same user are counted."""
    now = _now()
    existing = None
    if user_id is not None:
        existing = (
            await db.execute(
                select(SecurityAlert)
                .where(
                    SecurityAlert.alert_type == alert_type,
                    SecurityAlert.user_id == user_id,
                    SecurityAlert.status.in_(_ACTIVE),
                )
                .order_by(SecurityAlert.created_at.desc())
                .limit(1)
                .with_for_update()
            )
        ).scalar_one_or_none()
    ip = ip[:45] if ip else None
    if existing is not None:
        existing.occurrences += 1
        existing.last_seen_at = now
        existing.ip = ip or existing.ip
        existing.updated_at = now
        return existing
    alert = SecurityAlert(
        id=uuid.uuid4(),
        alert_type=alert_type,
        severity=severity,
        summary=summary[:200],
        detail=detail,
        user_id=user_id,
        ip=ip,
        status=AlertStatus.open,
        occurrences=1,
        last_seen_at=now,
        created_at=now,
        updated_at=now,
    )
    db.add(alert)
    return alert
