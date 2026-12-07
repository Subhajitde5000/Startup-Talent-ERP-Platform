'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { AccessRead, api, FolderRead, OrganizationRead, RoomRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import {
  allFolders,
  date,
  isNotFound,
  message,
  Pager,
  useResource,
  useRoomOrganization,
} from '@/components/data-room/shared';
import {
  AppShell,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  Modal,
  PageHeader,
  SkeletonTable,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { AccessRequestsSkeleton } from './loading';

type RequestStatus = 'pending' | 'approved' | 'denied' | 'revoked' | 'expired';

const STATUS_CHIPS: { value: RequestStatus; label: string }[] = [
  { value: 'pending', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'denied', label: 'Declined' },
  { value: 'revoked', label: 'Revoked' },
  { value: 'expired', label: 'Expired' },
];

function statusBadgeVariant(status: string) {
  if (status === 'approved') return 'soft';
  if (status === 'pending') return 'warn';
  return 'neutral';
}

function AccessRequestsInner() {
  const { user } = useAuth() as { user: { display_name?: string; avatar_url?: string } | null };
  const organization = useRoomOrganization('startup');

  return (
    <AppShell role="startup" userName={user?.display_name} userAvatarUrl={user?.avatar_url}>
      {organization.loading ? (
        <AccessRequestsSkeleton />
      ) : organization.error ? (
        <>
          <PageHeader
            breadcrumbs={[
              { label: 'Data room', href: '/startup/data-room' },
              { label: 'Access requests' },
            ]}
            title="Access requests"
            subtitle="Review requests to view confidential startup documents."
          />
          <Card variant="warn" role="alert">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
              <span>{organization.error}</span>
              <Button variant="dark" onClick={organization.reload}>Retry</Button>
            </div>
          </Card>
        </>
      ) : !organization.data ? (
        <EmptyState
          icon="startupProfile"
          title="No startup workspace"
          description="Create or join a startup to manage its data room requests."
          actionLabel="Go to profile"
          actionHref="/startup/profile"
        />
      ) : (
        <RequestsWorkspace key={organization.data.id} org={organization.data} />
      )}
    </AppShell>
  );
}

function RequestsWorkspace({ org }: { org: OrganizationRead }) {
  const manage = ['owner', 'admin'].includes(org.my_role ?? '');

  const roomResource = useResource(
    useCallback(
      async (signal: AbortSignal) => {
        let room: RoomRead;
        try {
          room = await api.dataRooms.get(org.id, signal);
        } catch (error) {
          if (isNotFound(error)) return null;
          throw error;
        }
        const folders = await allFolders(org.id, signal);
        return { room, folders };
      },
      [org.id]
    )
  );

  if (roomResource.loading) return <AccessRequestsSkeleton />;

  if (roomResource.error) {
    return (
      <>
        <PageHeader
          breadcrumbs={[
            { label: org.name, href: '/startup/dashboard' },
            { label: 'Data room', href: '/startup/data-room' },
            { label: 'Access requests' },
          ]}
          title="Access requests"
          subtitle="Review requests to view confidential startup documents."
        />
        <Card variant="warn" role="alert">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
            <span>{roomResource.error}</span>
            <Button variant="dark" onClick={roomResource.reload}>Retry</Button>
          </div>
        </Card>
      </>
    );
  }

  const room = roomResource.data?.room;
  const folders = roomResource.data?.folders ?? [];

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: org.name, href: '/startup/dashboard' },
          { label: 'Data room', href: '/startup/data-room' },
          { label: 'Access requests' },
        ]}
        title="Access requests"
        subtitle="Review requests to view confidential startup documents."
        actions={
          <Link href="/startup/data-room" className="fm-btn fm-btn--ghost">
            <Icon name="documents" size={16} />
            Back to data room
          </Link>
        }
      />

      {!room ? (
        <EmptyState
          icon="documents"
          title="Your data room is not configured"
          description="Create your data room before reviewing investor access requests."
          actionLabel="Open data room"
          actionHref="/startup/data-room"
        />
      ) : !manage ? (
        <EmptyState
          icon="trust"
          title="Owner or administrator access required"
          description="Members and viewers cannot manage investor grants or read the audit log."
          actionLabel="Back to data room"
          actionHref="/startup/data-room"
        />
      ) : (
        <AccessRequestsPanel org={org} room={room} folders={folders} />
      )}
    </>
  );
}

function AccessRequestsPanel({
  org,
  room,
  folders,
}: {
  org: OrganizationRead;
  room: RoomRead;
  folders: FolderRead[];
}) {
  const { toast } = useToast();
  const [status, setStatus] = useState<RequestStatus>('pending');
  const [offset, setOffset] = useState(0);

  const [decision, setDecision] = useState<{
    request: AccessRead;
    action: 'approve' | 'deny' | 'revoke';
  } | null>(null);
  const [scope, setScope] = useState<string[]>([]);
  const [expiresAt, setExpiresAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [decisionError, setDecisionError] = useState('');

  const resource = useResource(
    useCallback(
      (signal: AbortSignal) => api.dataRoomAccess.forStartup(org.id, { status, offset, limit: 20 }, signal),
      [org.id, status, offset]
    )
  );

  const openDecision = (request: AccessRead, action: 'approve' | 'deny' | 'revoke') => {
    setScope([]);
    setExpiresAt('');
    setDecisionError('');
    setDecision({ request, action });
  };

  const toggleScope = (folderId: string) => {
    setScope((prev) =>
      prev.includes(folderId) ? prev.filter((id) => id !== folderId) : [...prev, folderId]
    );
  };

  const submitDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decision || busy) return;
    setBusy(true);
    setDecisionError('');
    try {
      await api.dataRoomAccess.decide(org.id, decision.request.id, {
        action: decision.action,
        ...(decision.action === 'approve'
          ? {
              scope,
              ...(expiresAt ? { expires_at: new Date(expiresAt).toISOString() } : {}),
            }
          : {}),
      });
      setDecision(null);
      toast({
        title:
          decision.action === 'approve'
            ? 'Access approved.'
            : decision.action === 'deny'
            ? 'Request declined.'
            : 'Access revoked.',
      });
      resource.reload();
    } catch (err) {
      setDecisionError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const statusLabel = status === 'denied' ? 'Declined' : status[0].toUpperCase() + status.slice(1);

  return (
    <>
      {room.nda_required && !room.nda_file_id && (
        <Banner
          action={
            <Link href="/startup/data-room" className="fm-btn fm-btn--sm">
              Upload NDA PDF
            </Link>
          }
        >
          Upload a ready legal PDF in room settings before approving NDA-protected access.
        </Banner>
      )}

      <div className="fm-row" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1.5 1 560px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <FilterChips
            options={STATUS_CHIPS}
            value={status}
            onChange={(val) => {
              setStatus(val as RequestStatus);
              setOffset(0);
            }}
            ariaLabel="Filter requests by status"
          />

          <Card>
            <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 16, fontWeight: 700 }}>
              {statusLabel} data room requests
            </h2>

            {resource.loading ? (
              <SkeletonTable rows={4} />
            ) : resource.error ? (
              <Card variant="warn" role="alert">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <span>{resource.error}</span>
                  <Button variant="dark" onClick={resource.reload}>Retry</Button>
                </div>
              </Card>
            ) : resource.data && resource.data.items.length === 0 ? (
              <EmptyState
                icon="requests"
                title={`No ${statusLabel.toLowerCase()} requests`}
                description="Investor requests for folder access will appear here as they arrive."
                actionLabel="Back to data room"
                actionHref="/startup/data-room"
              />
            ) : (
              resource.data && (
                <>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {resource.data.items.map((request) => (
                      <Card key={request.id} style={{ padding: 16 }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flex: '1 1 280px' }}>
                            <Avatar name={request.requester_name ?? 'Investor'} size={40} />
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ fontWeight: 700, fontSize: 14 }}>
                                {request.requester_name ?? 'Investor'}
                              </div>
                              <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                                {request.requester_org_name ?? 'Firm unavailable'} · {date(request.created_at)}
                              </div>
                              <p style={{ margin: '8px 0 0', fontSize: 13 }}>
                                {request.message || 'No request message provided.'}
                              </p>
                              <div style={{ marginTop: 8, fontSize: 12, color: 'var(--fm-muted)' }}>
                                {request.status === 'pending'
                                  ? 'Scope will be selected at approval.'
                                  : `Approved scope: ${
                                      request.scope
                                        .map((id) => folders.find((f) => f.id === id)?.name ?? 'Deleted folder')
                                        .join(', ') || 'None'
                                    }`}{' '}
                                ·{' '}
                                {request.nda_signed_at
                                  ? `NDA acknowledged ${date(request.nda_signed_at)}`
                                  : request.status === 'pending'
                                  ? 'NDA policy pinned on approval'
                                  : request.nda_required
                                  ? 'NDA not acknowledged'
                                  : 'No NDA required'}
                              </div>
                              <div style={{ marginTop: 4, fontSize: 12, color: 'var(--fm-muted)' }}>
                                Expires: {date(request.expires_at)}
                              </div>
                            </div>
                          </div>
                          <Badge variant={statusBadgeVariant(request.status)}>
                            {request.status === 'denied' ? 'Declined' : request.status}
                          </Badge>
                        </div>

                        {(request.status === 'pending' || request.status === 'approved') && (
                          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--fm-track)' }}>
                            {request.status === 'pending' && (
                              <>
                                <Button variant="ghost" onClick={() => openDecision(request, 'deny')}>
                                  Decline
                                </Button>
                                <Button
                                  variant="primary"
                                  disabled={!folders.length || !room.is_active || (room.nda_required && !room.nda_file_id)}
                                  onClick={() => openDecision(request, 'approve')}
                                >
                                  Approve with scope
                                </Button>
                              </>
                            )}
                            {request.status === 'approved' && (
                              <Button variant="ghost" onClick={() => openDecision(request, 'revoke')}>
                                Revoke access
                              </Button>
                            )}
                          </div>
                        )}
                      </Card>
                    ))}
                  </div>
                  <Pager page={resource.data} offset={offset} onChange={setOffset} />
                </>
              )
            )}
          </Card>
        </div>

        {/* Right Column: Room Policy Hero */}
        <div style={{ flex: '1 1 300px' }}>
          <Card variant="hero" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#BFD8CB' }}>
              Room policy
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h2 className="fm-display" style={{ margin: 0, fontSize: 24 }}>{room.name}</h2>
              <Badge variant={room.is_active ? 'soft' : 'warn'}>
                {room.is_active ? 'Active' : 'Inactive'}
              </Badge>
            </div>
            <p style={{ margin: 0, fontSize: 13, color: '#DCEBE3' }}>
              {room.nda_required
                ? room.nda_file_id
                  ? 'NDA acknowledgment required and pinned on approval.'
                  : 'NDA required, but no legal PDF is uploaded yet.'
                : 'NDA is not required for new approvals.'}
            </p>
            <div style={{ fontSize: 13, color: '#BFD8CB' }}>
              {folders.length} folder{folders.length === 1 ? '' : 's'} available for scoped grants
            </div>
            <Link href="/startup/data-room" className="fm-btn fm-btn--light" style={{ alignSelf: 'flex-start', color: 'var(--fm-green-deep)' }}>
              Manage data room
              <Icon name="next" size={16} />
            </Link>
          </Card>
        </div>
      </div>

      {/* Decision Modal */}
      <Modal
        open={Boolean(decision)}
        onOpenChange={(open) => {
          if (!open) setDecision(null);
        }}
        title={
          decision?.action === 'approve'
            ? 'Approve with scope'
            : decision?.action === 'deny'
            ? 'Decline request?'
            : 'Revoke access?'
        }
        description={
          decision?.action === 'approve'
            ? `NDA policy: ${room.nda_required ? 'required; the current PDF will be pinned to this grant' : 'not required'}. Maximum expiry is 365 days.`
            : 'This transition is final. A subsequent application creates a new request.'
        }
      >
        <form onSubmit={submitDecision} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {decision?.action === 'approve' && (
            <>
              <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                <legend style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>
                  Exact approved folders (no child inheritance)
                </legend>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {folders.map((folder) => (
                    <label key={folder.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={scope.includes(folder.id)}
                        onChange={() => toggleScope(folder.id)}
                      />
                      <span>{folder.name}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                <span>Access expires (optional; default 30 days)</span>
                <input
                  type="datetime-local"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                  style={{
                    height: 44,
                    borderRadius: 12,
                    border: '1px solid var(--fm-border)',
                    padding: '0 12px',
                    fontWeight: 400,
                  }}
                />
              </label>
            </>
          )}
          {decisionError && <Banner>{decisionError}</Banner>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => setDecision(null)}>Cancel</Button>
            <Button type="submit" variant="dark" loading={busy}>
              {decision?.action === 'approve'
                ? 'Approve'
                : decision?.action === 'deny'
                ? 'Decline'
                : 'Revoke'}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

export default function StartupDataRoomRequestsPage() {
  return (
    <ToastProvider>
      <AccessRequestsInner />
    </ToastProvider>
  );
}
