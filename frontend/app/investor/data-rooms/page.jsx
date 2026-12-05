'use client';

import { Suspense, useCallback, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHeader,
  SearchPill,
  StatCard,
  Switch,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { FieldError } from '@/components/async-state';
import {
  date,
  fieldErrorsFrom,
  message,
  useResource,
  useRoomOrganization,
} from '@/components/data-room/shared';
import { api } from '@/lib/api/client';
import { InvestorDisclaimer } from '../investor-data';
import InvestorDataRoomsLoading, { DataRoomsSkeleton } from './loading';

const STATUS_TABS = [
  { value: 'approved', label: 'Access granted' },
  { value: 'pending', label: 'Requested' },
  { value: 'expired', label: 'Expired' },
  { value: 'revoked', label: 'Revoked' },
  { value: 'denied', label: 'Declined' },
];

function statusBadgeVariant(status) {
  if (status === 'approved') return 'green';
  if (status === 'expired' || status === 'revoked' || status === 'denied') return 'warn';
  return 'neutral';
}

function NewRequestModal({ open, onOpenChange, onSaved }) {
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [startupId, setStartupId] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fields, setFields] = useState({});

  const resource = useResource(
    useCallback(
      (signal) => api.investorDiscovery.list({ q: query || undefined, limit: 20, offset }, signal),
      [query, offset]
    )
  );

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    setFields({});
    try {
      await api.dataRoomAccess.create({
        startup_org_id: startupId,
        message: note || null,
      });
      toast({ title: 'Data room access requested.', variant: 'success' });
      setStartupId('');
      setNote('');
      onSaved();
      onOpenChange(false);
    } catch (err) {
      setError(message(err));
      setFields(fieldErrorsFrom(err));
    } finally {
      setBusy(false);
    }
  };

  const page = resource.data;

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Request data room access"
      description="The founder chooses the approved folders and expiry. A startup without an active configured room cannot receive this request."
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setQuery(search);
            setOffset(0);
          }}
          style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}
        >
          <div style={{ flex: 1, minWidth: 200 }}>
            <SearchPill
              value={search}
              onChange={setSearch}
              placeholder="Search discoverable startups..."
              label="Search startups"
            />
          </div>
          <Button type="submit" variant="ghost" size="sm">
            Search
          </Button>
        </form>

        {resource.loading && (
          <div style={{ padding: '12px 0', fontSize: 13 }} className="fm-muted">
            Loading discoverable startups…
          </div>
        )}

        {!resource.loading && resource.error && (
          <Card variant="warn">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <span style={{ fontSize: 13 }}>{resource.error}</span>
              <Button type="button" variant="primary" size="sm" onClick={resource.reload}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {!resource.loading && !resource.error && page && (
          <>
            {page.items.length === 0 ? (
              <EmptyState
                icon="search"
                title="No discoverable startups match"
                description="Try clearing your search query to browse available startups."
                actionLabel={query ? 'Clear search' : undefined}
                onAction={
                  query
                    ? () => {
                        setSearch('');
                        setQuery('');
                        setOffset(0);
                      }
                    : undefined
                }
              />
            ) : (
              <div
                style={{
                  maxHeight: 210,
                  overflowY: 'auto',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                {page.items.map((startup) => (
                  <label
                    key={startup.org_id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '10px 12px',
                      borderRadius: 'var(--fm-r-sm)',
                      border: `1px solid ${startupId === startup.org_id ? 'var(--fm-green)' : 'var(--fm-border)'}`,
                      background:
                        startupId === startup.org_id ? 'var(--fm-green-soft)' : 'var(--fm-surface)',
                      fontSize: 13,
                      fontWeight: 500,
                      cursor: busy ? 'not-allowed' : 'pointer',
                    }}
                  >
                    <input
                      type="radio"
                      name="startup"
                      checked={startupId === startup.org_id}
                      onChange={() => setStartupId(startup.org_id)}
                      disabled={busy}
                    />
                    <span>{startup.name}</span>
                  </label>
                ))}
              </div>
            )}

            {page.total > page.limit && (
              <nav
                aria-label="Startup list pagination"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  fontSize: 12.5,
                }}
              >
                <span className="fm-muted">
                  {offset + 1}–{Math.min(offset + page.limit, page.total)} of {page.total}
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={offset === 0}
                    onClick={() => setOffset(Math.max(0, offset - page.limit))}
                  >
                    Previous
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={offset + page.limit >= page.total}
                    onClick={() => setOffset(offset + page.limit)}
                  >
                    Next
                  </Button>
                </div>
              </nav>
            )}
          </>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <FieldError>{fields.startup_org_id}</FieldError>

          <label
            htmlFor="dr-request-note"
            style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
          >
            Message to the startup
            <textarea
              id="dr-request-note"
              className="fm-textarea"
              maxLength={2000}
              value={note}
              disabled={busy}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Share your fund thesis and what folders you need to review..."
            />
          </label>
          <FieldError>{fields.message}</FieldError>

          {error && (
            <Card variant="warn">
              <span style={{ fontSize: 13 }}>{error}</span>
            </Card>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={busy} disabled={!startupId}>
              {busy ? 'Requesting…' : 'Request access'}
            </Button>
          </div>
        </form>
      </div>
    </Modal>
  );
}

function AccessList({ org }) {
  const { toast } = useToast();
  const [status, setStatus] = useState('approved');
  const [offset, setOffset] = useState(0);
  const [ndaOnly, setNdaOnly] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [withdrawingId, setWithdrawingId] = useState(null);
  const [actionError, setActionError] = useState('');

  const write = ['owner', 'admin', 'member'].includes(org.my_role ?? '');
  const resource = useResource(
    useCallback(
      (signal) => api.dataRoomAccess.list({ status, limit: 20, offset }, signal),
      [status, offset]
    )
  );

  const rows = resource.data?.items ?? [];
  const displayed = ndaOnly
    ? rows.filter((request) => request.nda_required && !request.nda_signed_at)
    : rows;
  const effective = rows.filter(
    (request) =>
      request.status === 'approved' &&
      (!request.nda_required || request.nda_signed_at) &&
      request.expires_at &&
      Date.parse(request.expires_at) > Date.now()
  );
  const pendingNdaCount = rows.filter(
    (request) => request.status === 'approved' && request.nda_required && !request.nda_signed_at
  ).length;
  const expiringSoonCount = rows.filter(
    (request) =>
      request.status === 'approved' &&
      request.expires_at &&
      Date.parse(request.expires_at) > Date.now() &&
      Date.parse(request.expires_at) <= Date.now() + 7 * 86400000
  ).length;

  const withdraw = async (id) => {
    if (withdrawingId) return;
    setWithdrawingId(id);
    setActionError('');
    try {
      await api.dataRoomAccess.withdraw(id);
      toast({ title: 'Data room request withdrawn.', variant: 'success' });
      resource.reload();
    } catch (err) {
      const msg = message(err);
      setActionError(msg);
      toast({ title: msg, variant: 'error' });
    } finally {
      setWithdrawingId(null);
    }
  };

  const page = resource.data;

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
        <Button variant="ghost" size="sm" onClick={resource.reload}>
          Refresh
        </Button>
        <Button variant="primary" disabled={!write} onClick={() => setRequesting(true)}>
          <Icon name="add" size={16} />
          Request new access
        </Button>
      </div>

      {actionError && (
        <Card variant="warn">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Icon name="warning" size={18} />
            <span style={{ fontSize: 13 }}>{actionError}</span>
          </div>
        </Card>
      )}

      {/* Row 1: 4 Stat Cards */}
      <div className="fm-row">
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <StatCard
            label="Rooms open"
            icon="documents"
            value={!resource.loading && !resource.error && rows.length > 0 ? effective.length : undefined}
            actionLabel={!resource.loading && !resource.error && rows.length === 0 ? 'Request access' : undefined}
            onAction={!resource.loading && !resource.error && rows.length === 0 && write ? () => setRequesting(true) : undefined}
            hint={rows.length > 0 ? 'Active on this page' : undefined}
          />
        </div>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <StatCard
            label="NDAs to acknowledge"
            icon="trust"
            value={!resource.loading && !resource.error && rows.length > 0 ? pendingNdaCount : undefined}
            hint="Required before entry"
          />
        </div>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <StatCard
            label="Expiring in 7 days"
            icon="calendar"
            value={!resource.loading && !resource.error && rows.length > 0 ? expiringSoonCount : undefined}
            hint="On this page"
          />
        </div>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <StatCard
            label="Access policy"
            icon="info"
            value="Audited"
            hint="Personal access only"
          />
        </div>
      </div>

      {/* Tabs + NDA filter */}
      <Tabs
        value={status}
        onValueChange={(val) => {
          setStatus(val);
          setNdaOnly(false);
          setOffset(0);
        }}
        items={STATUS_TABS.map((tab) => ({
          value: tab.value,
          label: tab.label,
          content:
            tab.value !== status ? null : (
              <div key={status} style={{ animation: 'fmTabIn 150ms var(--fm-ease-out)' }}>
                <style>{'@keyframes fmTabIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }'}</style>

                {status === 'approved' && (
                  <div style={{ marginBottom: 14 }}>
                    <Switch
                      checked={ndaOnly}
                      onCheckedChange={setNdaOnly}
                      label="NDA pending on this page"
                    />
                  </div>
                )}

                {resource.loading && <DataRoomsSkeleton />}

                {!resource.loading && resource.error && (
                  <Card variant="warn">
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 16,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <Icon name="warning" size={20} />
                        <div>
                          <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                            Could not load data room access
                          </h2>
                          <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                            {resource.error}
                          </p>
                        </div>
                      </div>
                      <Button variant="primary" onClick={resource.reload}>
                        Retry
                      </Button>
                    </div>
                  </Card>
                )}

                {!resource.loading && !resource.error && page && (
                  <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                    {/* Left Column: Access Requests */}
                    <div style={{ flex: '1.6 1 420px', minWidth: 0 }}>
                      <Card>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 12,
                            marginBottom: 14,
                            flexWrap: 'wrap',
                          }}
                        >
                          <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                            {tab.label}
                          </h2>
                          {displayed.length > 0 && (
                            <span className="fm-muted" style={{ fontSize: 13 }}>
                              {displayed.length} {displayed.length === 1 ? 'grant' : 'grants'}
                            </span>
                          )}
                        </div>

                        {displayed.length === 0 ? (
                          <EmptyState
                            icon="documents"
                            title={ndaOnly ? 'No pending NDAs on this page' : `No ${status} requests`}
                            description={
                              ndaOnly
                                ? 'Try another page or turn off the pending NDA filter.'
                                : 'Request access to a startup’s data room to begin.'
                            }
                            actionLabel={ndaOnly ? 'Show all granted' : write ? 'Request new access' : undefined}
                            onAction={
                              ndaOnly
                                ? () => setNdaOnly(false)
                                : write
                                  ? () => setRequesting(true)
                                  : undefined
                            }
                          />
                        ) : (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                            {displayed.map((request) => (
                              <div
                                key={request.id}
                                style={{
                                  border: '1px solid var(--fm-border)',
                                  borderRadius: 'var(--fm-r-md)',
                                  padding: 16,
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: 12,
                                }}
                              >
                                <div
                                  style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'flex-start',
                                    gap: 12,
                                    flexWrap: 'wrap',
                                  }}
                                >
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                                    <Avatar name={request.startup_name ?? 'Startup'} size={40} />
                                    <div style={{ minWidth: 0 }}>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                        <span className="fm-display" style={{ fontSize: 16, fontWeight: 700 }}>
                                          {request.startup_name ?? 'Startup'}
                                        </span>
                                        <Badge variant={statusBadgeVariant(request.status)}>
                                          {request.status}
                                        </Badge>
                                      </div>
                                      <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 12.5 }}>
                                        Expires {date(request.expires_at)}
                                      </p>
                                    </div>
                                  </div>
                                </div>

                                <div
                                  style={{
                                    display: 'grid',
                                    gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                                    gap: 12,
                                    padding: '12px 0',
                                    borderTop: '1px solid var(--fm-border)',
                                    borderBottom: '1px solid var(--fm-border)',
                                    fontSize: 12.5,
                                  }}
                                >
                                  <div>
                                    <span className="fm-muted" style={{ display: 'block' }}>
                                      Approved scope
                                    </span>
                                    <strong style={{ display: 'block', marginTop: 4 }}>
                                      {request.status === 'pending'
                                        ? 'Awaiting founder approval'
                                        : `${request.scope.length} explicitly approved folders`}
                                    </strong>
                                  </div>
                                  <div>
                                    <span className="fm-muted" style={{ display: 'block' }}>
                                      NDA status
                                    </span>
                                    <strong style={{ display: 'block', marginTop: 4 }}>
                                      {request.status === 'pending'
                                        ? 'Policy pinned on approval'
                                        : !request.nda_required
                                          ? 'Not required'
                                          : request.nda_signed_at
                                            ? `Acknowledged ${date(request.nda_signed_at)}`
                                            : 'Pending acknowledgment'}
                                    </strong>
                                  </div>
                                  <div>
                                    <span className="fm-muted" style={{ display: 'block' }}>
                                      Access policy
                                    </span>
                                    <strong style={{ display: 'block', marginTop: 4 }}>
                                      Personal access only · audited
                                    </strong>
                                  </div>
                                </div>

                                <div
                                  style={{
                                    display: 'flex',
                                    flexWrap: 'wrap',
                                    alignItems: 'center',
                                    gap: 8,
                                  }}
                                >
                                  {request.status === 'approved' && request.startup_org_id && (
                                    <Link
                                      className="fm-btn fm-btn--primary fm-btn--sm"
                                      style={{ color: '#fff' }}
                                      href={`/investor/data-rooms/${request.startup_org_id}${
                                        request.nda_required && !request.nda_signed_at ? '/nda' : ''
                                      }`}
                                    >
                                      <Icon name="documents" size={16} />
                                      {request.nda_required && !request.nda_signed_at
                                        ? 'Acknowledge NDA to open'
                                        : 'Open data room'}
                                    </Link>
                                  )}
                                  {request.status === 'pending' && write && (
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      loading={withdrawingId === request.id}
                                      onClick={() => withdraw(request.id)}
                                    >
                                      {withdrawingId === request.id ? 'Withdrawing…' : 'Withdraw request'}
                                    </Button>
                                  )}
                                  <span className="fm-muted" style={{ fontSize: 12, marginLeft: 'auto' }}>
                                    Scope extensions are managed by the founder.
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {page.total > page.limit && (
                          <nav
                            aria-label="Pagination"
                            style={{
                              marginTop: 16,
                              paddingTop: 12,
                              borderTop: '1px solid var(--fm-border)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              fontSize: 12.5,
                            }}
                          >
                            <span className="fm-muted">
                              {offset + 1}–{Math.min(offset + page.limit, page.total)} of {page.total}
                            </span>
                            <div style={{ display: 'flex', gap: 8 }}>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={offset === 0}
                                onClick={() => setOffset(Math.max(0, offset - page.limit))}
                              >
                                Previous
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={offset + page.limit >= page.total}
                                onClick={() => setOffset(offset + page.limit)}
                              >
                                Next
                              </Button>
                            </div>
                          </nav>
                        )}
                      </Card>
                    </div>

                    {/* Right Column: Hero + Summary */}
                    <div
                      style={{
                        flex: '1 1 280px',
                        minWidth: 0,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 'var(--fm-gap)',
                      }}
                    >
                      <Card variant="hero">
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                          <span className="fm-eyebrow" style={{ color: 'var(--fm-gold)' }}>
                            Personal data room access
                          </span>
                          <h2
                            className="fm-display"
                            style={{ margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--fm-cream)' }}
                          >
                            {effective.length > 0
                              ? `${effective.length} active ${effective.length === 1 ? 'room' : 'rooms'} ready`
                              : 'Request founder approval'}
                          </h2>
                          <p style={{ margin: 0, fontSize: 13.5, opacity: 0.9, lineHeight: 1.55 }}>
                            {pendingNdaCount > 0
                              ? `${pendingNdaCount} approved ${pendingNdaCount === 1 ? 'room requires' : 'rooms require'} NDA acknowledgment before opening.`
                              : 'Every grant is scoped to specific folders and expires automatically based on founder settings.'}
                          </p>
                          <div style={{ marginTop: 4 }}>
                            <Button
                              variant="light"
                              size="sm"
                              disabled={!write}
                              onClick={() => setRequesting(true)}
                            >
                              <Icon name="add" size={16} />
                              Request new access
                            </Button>
                          </div>
                        </div>
                      </Card>

                      <Card>
                        <h3 className="fm-display" style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                          NDA &amp; retrieval policy
                        </h3>
                        <p className="fm-muted" style={{ margin: '0 0 12px', fontSize: 13, lineHeight: 1.55 }}>
                          Document retrievals are logged under your personal investor-firm membership. You can track diligence checklists alongside each room.
                        </p>
                        <Link href="/investor/pipeline" className="fm-btn fm-btn--ghost fm-btn--sm">
                          <Icon name="pipeline" size={16} />
                          Open pipeline
                        </Link>
                      </Card>
                    </div>
                  </div>
                )}
              </div>
            ),
        }))}
      />

      <InvestorDisclaimer
        onLearnMore={() => toast({ title: 'Platform disclaimer opened.', variant: 'info' })}
      />

      <NewRequestModal
        open={requesting}
        onOpenChange={setRequesting}
        onSaved={() => {
          setStatus('pending');
          setOffset(0);
          resource.reload();
        }}
      />
    </>
  );
}

function DataRoomsContent() {
  const organization = useRoomOrganization('investor_firm');

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Deal flow', href: '/investor/dashboard' },
            { label: 'Data rooms' },
          ]}
          title="Data room access"
          subtitle="Manage personal document access, founder approvals and NDA status."
        />

        {organization.loading && <DataRoomsSkeleton />}

        {!organization.loading && organization.error && (
          <Card variant="warn">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 16,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <Icon name="warning" size={20} />
                <div>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                    Could not load your investor firm
                  </h2>
                  <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                    {organization.error}
                  </p>
                </div>
              </div>
              <Button variant="primary" onClick={organization.reload}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {!organization.loading && !organization.error && !organization.data && (
          <Card>
            <EmptyState
              icon="documents"
              title="No active investor firm"
              description="An active investor-firm membership is required to request or use personal data-room access."
              actionLabel="Complete investor profile"
              actionHref="/investor/profile/edit"
            />
          </Card>
        )}

        {!organization.loading && !organization.error && organization.data && (
          <AccessList org={organization.data} />
        )}
      </div>
    </AppShell>
  );
}

export default function InvestorDataRoomsPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorDataRoomsLoading />}>
        <DataRoomsContent />
      </Suspense>
    </ToastProvider>
  );
}
