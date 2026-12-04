"""Shared factories for the Step 15q dashboard / notifications tests (not a
test module). Rows are written straight to the database, the way the
earlier steps' services would leave them."""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditExportRequest
from app.models.compliance import DpiaAssessment, DpiaStatus
from app.models.fraud import SecurityAlert
from app.models.moderation import ModerationCase
from app.models.platform_config import PlatformTeam
from app.models.profile import CasePriority, DataRequest, DataRequestStatus, DataRequestType
from app.models.system_status import AlertState, SystemAlert, SystemService
from app.models.user import User
from app.tests.moderation_helpers import make_case
from app.tests.verification_helpers import make_user

SECRET_NAME = "Zephyrine Quillfeather"
SECRET_EMAIL = "zephyrine.q@example.com"


def now() -> datetime:
    return datetime.now(UTC)


async def secret_user(db: AsyncSession) -> User:
    user = await make_user(db, SECRET_EMAIL)
    user.display_name = SECRET_NAME
    await db.commit()
    return user


async def overdue_case(
    db: AsyncSession,
    *,
    hours_late: float = 2,
    assigned_to: uuid.UUID | None = None,
    label: str = SECRET_NAME,
) -> ModerationCase:
    """An open moderation case whose SLA passed ``hours_late`` hours ago."""
    created = now() - timedelta(days=3)
    return await make_case(
        db,
        subject_type="user",
        subject_id=uuid.uuid4(),
        label=label,
        created_at=created,
        sla_due_at=now() - timedelta(hours=hours_late),
        assigned_to=assigned_to,
    )


async def case_due_in(
    db: AsyncSession, hours: float, *, assigned_to: uuid.UUID | None = None
) -> ModerationCase:
    return await make_case(
        db,
        subject_type="user",
        subject_id=uuid.uuid4(),
        label="Subject",
        sla_due_at=now() + timedelta(hours=hours),
        assigned_to=assigned_to,
    )


async def security_alert(
    db: AsyncSession, *, severity: str = "high", created_at: datetime | None = None
) -> SecurityAlert:
    at = created_at or now()
    alert = SecurityAlert(
        id=uuid.uuid4(),
        alert_type="refresh_token_reuse",
        severity=severity,
        summary=f"Token reuse for {SECRET_EMAIL}",
        ip="203.0.113.7",
        status="open",
        occurrences=1,
        last_seen_at=at,
        created_at=at,
    )
    db.add(alert)
    await db.commit()
    return alert


async def service(db: AsyncSession, key: str = "api", *, tier: int = 1) -> SystemService:
    svc = SystemService(
        id=uuid.uuid4(),
        service_key=key,
        name=f"Service {key}",
        tier=tier,
        status="operational",
        owner=PlatformTeam.platform,
        checked_at=now(),
    )
    db.add(svc)
    await db.commit()
    return svc


async def firing_alert(db: AsyncSession, *, severity: str = "critical") -> SystemAlert:
    svc = await service(db, f"svc-{uuid.uuid4().hex[:6]}")
    alert = SystemAlert(
        id=uuid.uuid4(),
        service_id=svc.id,
        rule="p95 latency above 800 ms",
        severity=severity,
        state=AlertState.firing,
        started_at=now() - timedelta(minutes=5),
    )
    db.add(alert)
    await db.commit()
    return alert


async def overdue_data_request(db: AsyncSession, subject: User) -> DataRequest:
    request = DataRequest(
        request_type=DataRequestType.erasure,
        data_subject_id=subject.id,
        status=DataRequestStatus.received,
        priority=CasePriority.normal,
        received_at=now() - timedelta(days=31),
        due_at=now() - timedelta(days=1),
    )
    db.add(request)
    await db.commit()
    return request


async def export_request(db: AsyncSession, requester_id: uuid.UUID) -> AuditExportRequest:
    request = AuditExportRequest(
        id=uuid.uuid4(),
        scope={"category": "admin_action"},
        purpose="Quarterly regulator review",
        requester_id=requester_id,
        format="csv",
        status="pending",
    )
    db.add(request)
    await db.commit()
    return request


async def dpia_in_review(db: AsyncSession, created_by: uuid.UUID | None = None) -> DpiaAssessment:
    dpia = DpiaAssessment(
        id=uuid.uuid4(),
        system_name="Matching engine",
        risk_level="medium",
        status=DpiaStatus.in_review,
        created_by=created_by,
    )
    db.add(dpia)
    await db.commit()
    return dpia
