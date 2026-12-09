'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import RoleGuard from '@/components/role-guard';
import { useAdminAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  SkeletonRow,
  StatCard,
  Switch,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ReasonDrawer, type ReasonSubmitValues } from '@/components/ui/ReasonDrawer';
import { fmtCount, label } from '../users/format';
import { AdminConfigSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type FlagsPage = Awaited<ReturnType<typeof api.admin.config.listFlags>>;
type FlagRow = FlagsPage['items'][number];
type LimitsPage = Awaited<ReturnType<typeof api.admin.config.listLimits>>;
type LimitRow = LimitsPage['items'][number];
type LimitUpdateBody = Parameters<typeof api.admin.config.updateLimit>[1];

const LIST_LIMIT = 100;

function useList<T>(load: (signal: AbortSignal) => Promise<T>, reloadKey: number) {
  const [state, setState] = useState<{ page: T | null; error: string }>({ page: null, error: '' });
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal)
      .then((page) => setState({ page, error: '' }))
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setState({
            page: null,
            error: err instanceof ApiError ? err.message : 'Could not load this list.',
          });
        }
      });
    return () => controller.abort();
  }, [load, reloadKey]);
  return state;
}

const loadFlags = (signal: AbortSignal) => api.admin.config.listFlags({ limit: LIST_LIMIT }, signal);
const loadLimits = (signal: AbortSignal) => api.admin.config.listLimits({ limit: LIST_LIMIT }, signal);

const isLive = (f: Pick<FlagRow, 'status'>) => f.status === 'on' || f.status === 'staged';
const switchedStatus = (f: Pick<FlagRow, 'status' | 'rollout_pct'>): 'off' | 'on' | 'staged' =>
  isLive(f) ? 'off' : f.rollout_pct >= 100 ? 'on' : 'staged';

function limitValue(l: Pick<LimitRow, 'value_num' | 'value_text'>): string {
  if (l.value_num !== null && l.value_num !== undefined) {
    const n = Number(l.value_num);
    return Number.isFinite(n) ? n.toLocaleString('en-IN', { maximumFractionDigits: 4 }) : String(l.value_num);
  }
  return l.value_text ?? '—';
}

interface ConfigDialogState {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  messageLabel?: string;
  messagePlaceholder?: string;
  messageField?: string;
  messageMaxLength?: number;
  messageRequired?: boolean;
  onSubmit: (values: ReasonSubmitValues) => Promise<void>;
}

function ConfigConsoleView({ initialTab = 'feature-flags' }: { initialTab?: string }) {
  const router = useRouter();
  const adminAuth = useAdminAuth() as unknown as {
    hasLevel?: (level: string) => boolean;
  } | null;
  const canManage = adminAuth?.hasLevel?.('manager') ?? false;
  const canAdjustLimits = adminAuth?.hasLevel?.('super_admin') ?? false;
  const { toast } = useToast();

  const [activeTab, setActiveTab] = useState(initialTab);
  const [reload, setReload] = useState(0);
  const [dialog, setDialog] = useState<ConfigDialogState | null>(null);

  const flags = useList<FlagsPage>(loadFlags, reload);
  const limits = useList<LimitsPage>(loadLimits, reload);

  const handleRefresh = useCallback(() => {
    setReload((k) => k + 1);
    toast({ title: 'Configuration reloaded' });
  }, [toast]);

  const retry = () => setReload((k) => k + 1);

  const openFlagSwitch = (f: FlagRow) => {
    const next = switchedStatus(f);
    setDialog({
      title: next === 'off' ? `Turn off ${f.name}?` : `Turn on ${f.name}?`,
      description:
        next === 'off'
          ? `The flag goes to "off" in ${f.environments.join(', ')}.`
          : `The flag goes to "${next}" at ${f.rollout_pct}% rollout in ${f.environments.join(', ')}.`,
      confirmLabel: next === 'off' ? 'Turn off' : 'Turn on',
      destructive: next === 'off',
      messageRequired: true,
      onSubmit: async ({ reason }) => {
        const updated = await api.admin.config.updateFlag(f.id, { reason, status: next });
        setDialog(null);
        toast({ title: `Flag '${updated.key}' updated`, description: `Status is now ${updated.status}.` });
        setReload((k) => k + 1);
      },
    });
  };

  const openAdjustLimit = (l: LimitRow) => {
    const numeric = l.value_text === null || l.value_text === undefined;
    const field = numeric ? 'value_num' : 'value_text';
    setDialog({
      title: `Adjust ${l.label}`,
      description: `Current value: ${limitValue(l)}${l.unit ? ` ${l.unit}` : ''}.`,
      confirmLabel: 'Save limit',
      messageLabel: numeric ? `New value${l.unit ? ` (${l.unit})` : ''}` : 'New value',
      messagePlaceholder: numeric ? 'A number, e.g. 1000' : 'The new value',
      messageField: field,
      messageMaxLength: numeric ? 40 : 200,
      messageRequired: true,
      onSubmit: async ({ reason, applicant_message: value }) => {
        const body = { reason, [field]: value ?? '' } as LimitUpdateBody;
        const updated = await api.admin.config.updateLimit(l.id, body);
        setDialog(null);
        toast({ title: `Limit '${updated.limit_key}' updated` });
        setReload((k) => k + 1);
      },
    });
  };

  if (!flags.page && !flags.error && !limits.page && !limits.error) {
    return <AdminConfigSkeletonContent />;
  }

  const counts = flags.page?.counts;
  const configTabs = [
    { value: 'feature-flags', label: 'Feature Flags & Rollouts', count: flags.page?.total },
    { value: 'rate-limits', label: 'System Limits & Throttles', count: limits.page?.total },
    { value: 'maintenance', label: 'Freeze Windows & Maintenance' },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <style>{`
        .fm-cfg-desktop { display: block; }
        .fm-cfg-mobile { display: none; }
        @media (max-width: 767px) {
          .fm-cfg-desktop { display: none; }
          .fm-cfg-mobile { display: flex; flex-direction: column; gap: 12px; }
        }
      `}</style>

      <PageHeader
        breadcrumbs={[{ label: 'Infrastructure & Operations' }, { label: 'Configuration' }]}
        title="Platform Configuration & Flags"
        subtitle="Live feature flag toggles, canary percentages, system throttling limits, and scheduled code freeze windows."
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="light" onClick={handleRefresh}>
              <Icon name="activity" size={16} />
              Sync
            </Button>
            {canManage && (
              <Button variant="primary" onClick={() => router.push('/admin/config/new')}>
                <Icon name="add" size={16} />
                Create Flag
              </Button>
            )}
          </div>
        }
      />

      <div className="fm-row">
        <StatCard
          label="Active Feature Flags"
          value={counts ? fmtCount(counts.on) : '—'}
          hint={flags.page ? `${fmtCount(flags.page.total)} flags in total` : 'Loading…'}
          icon="config"
        />
        <StatCard
          label="Staged Rollouts"
          value={counts ? fmtCount(counts.staged) : '—'}
          hint="Partial rollout in progress"
          icon="filter"
        />
        <StatCard label="Next Freeze Window" value="—" hint="Not tracked yet" icon="calendar" />
        <StatCard label="Config Drift Gaps" value="—" hint="Not tracked yet" icon="warning" />
      </div>

      <FilterChips ariaLabel="Configuration sections" value={activeTab} onChange={setActiveTab} options={configTabs} />

      {activeTab === 'feature-flags' && (
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <Icon name="filter" size={18} />
            <div style={{ fontSize: 16, fontWeight: 700 }}>Live Feature Flags &amp; Rollouts</div>
          </div>

          <ListState
            state={flags}
            onRetry={retry}
            noun="feature flags"
            hint="Managers create flags with Create Flag; each change is audited."
          >
            {(page) => (
              <>
                <div className="fm-cfg-desktop" style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                        <th style={{ padding: '10px 8px' }}>Flag Name &amp; Identifier</th>
                        <th style={{ padding: '10px 8px' }}>Owner Team</th>
                        <th style={{ padding: '10px 8px' }}>Rollout Percentage</th>
                        <th style={{ padding: '10px 8px' }}>Environment Status</th>
                        <th style={{ padding: '10px 8px', textAlign: 'right' }}>Live Switch</th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.items.map((f) => (
                        <tr key={f.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                          <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                            <div style={{ fontWeight: 600 }}>{f.name}</div>
                            <div style={{ fontFamily: 'monospace', fontSize: 11, color: 'var(--fm-muted)' }}>{f.key}</div>
                          </td>
                          <td style={{ padding: '10px 8px', textTransform: 'capitalize', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                            {label(f.owner_team)}
                          </td>
                          <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontWeight: 600, whiteSpace: 'nowrap' }}>
                            {f.rollout_pct}%
                          </td>
                          <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                            <Badge variant={f.status === 'on' ? 'soft' : f.status === 'staged' ? 'warn' : 'neutral'}>
                              {f.status}
                            </Badge>
                            <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--fm-muted)' }}>
                              {f.environments.join(', ')}
                            </span>
                          </td>
                          <td style={{ padding: '10px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <Switch
                              checked={isLive(f)}
                              onCheckedChange={() => openFlagSwitch(f)}
                              disabled={!canManage || f.status === 'archived'}
                              label={isLive(f) ? 'On' : 'Off'}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="fm-cfg-mobile">
                  {page.items.map((f) => (
                    <div key={f.id} style={{ padding: 14, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-track)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700 }}>{f.name}</div>
                        <div style={{ fontFamily: 'monospace', fontSize: 11, color: 'var(--fm-muted)' }}>{f.key}</div>
                        <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 4 }}>
                          {f.rollout_pct}% · {f.environments.join(', ')}
                        </div>
                      </div>
                      <Switch
                        checked={isLive(f)}
                        onCheckedChange={() => openFlagSwitch(f)}
                        disabled={!canManage || f.status === 'archived'}
                        label={isLive(f) ? 'On' : 'Off'}
                      />
                    </div>
                  ))}
                </div>
                <ListFooter total={page.total} shown={page.items.length} />
              </>
            )}
          </ListState>
        </Card>
      )}

      {activeTab === 'rate-limits' && (
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <Icon name="config" size={18} />
            <div style={{ fontSize: 16, fontWeight: 700 }}>Operational Throttle &amp; Rate Limits</div>
          </div>

          <ListState
            state={limits}
            onRetry={retry}
            noun="platform limits"
            hint="Super admins add limits through the configuration API; each change is audited."
          >
            {(page) => (
              <>
                <div className="fm-cfg-desktop" style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                        <th style={{ padding: '10px 8px' }}>Limit Scope</th>
                        <th style={{ padding: '10px 8px' }}>Threshold Limit</th>
                        <th style={{ padding: '10px 8px' }}>Unit</th>
                        <th style={{ padding: '10px 8px' }}>Owner Team</th>
                        {canAdjustLimits && <th style={{ padding: '10px 8px', textAlign: 'right' }}>Action</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {page.items.map((l) => (
                        <tr key={l.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                          <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                            <div style={{ fontWeight: 600 }}>{l.label}</div>
                            <div style={{ fontFamily: 'monospace', fontSize: 11, color: 'var(--fm-muted)' }}>
                              {l.limit_key} · {label(l.scope)}
                            </div>
                          </td>
                          <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontWeight: 700, whiteSpace: 'nowrap' }}>
                            {limitValue(l)}
                          </td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>{l.unit || '—'}</td>
                          <td style={{ padding: '10px 8px', textTransform: 'capitalize', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                            {label(l.owner_team)}
                          </td>
                          {canAdjustLimits && (
                            <td style={{ padding: '10px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <Button variant="sm" onClick={() => openAdjustLimit(l)}>
                                Adjust Limit
                              </Button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="fm-cfg-mobile">
                  {page.items.map((l) => (
                    <div key={l.id} style={{ padding: 14, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-track)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ fontWeight: 700 }}>{l.label}</div>
                      <div style={{ fontFamily: 'monospace', fontSize: 12, color: 'var(--fm-muted)' }}>
                        {limitValue(l)} {l.unit || ''} · {label(l.owner_team)}
                      </div>
                      {canAdjustLimits && (
                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <Button variant="sm" onClick={() => openAdjustLimit(l)}>
                            Adjust Limit
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                <ListFooter total={page.total} shown={page.items.length} />
              </>
            )}
          </ListState>
        </Card>
      )}

      {activeTab === 'maintenance' && (
        <Card>
          <EmptyState
            icon="calendar"
            title="Freeze windows and maintenance are not tracked yet"
            description="There is no record of code freezes or maintenance windows yet, so nothing is scheduled here."
            actionLabel="View feature flags"
            onAction={() => setActiveTab('feature-flags')}
          />
        </Card>
      )}

      {dialog && (
        <ReasonDrawer
          open={Boolean(dialog)}
          title={dialog.title}
          description={dialog.description}
          confirmLabel={dialog.confirmLabel}
          destructive={dialog.destructive}
          messageLabel={dialog.messageLabel}
          messagePlaceholder={dialog.messagePlaceholder}
          messageField={dialog.messageField}
          messageMaxLength={dialog.messageMaxLength}
          messageRequired={dialog.messageRequired}
          onSubmit={dialog.onSubmit}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

function ListState<T extends { items: unknown[] }>({
  state,
  onRetry,
  noun,
  hint,
  children,
}: {
  state: { page: T | null; error: string };
  onRetry: () => void;
  noun: string;
  hint?: string;
  children: (page: T) => React.ReactNode;
}) {
  if (state.error) {
    return (
      <Banner action={<Button variant="sm" onClick={onRetry}>Retry</Button>}>
        <strong>Could not load the {noun}:</strong> {state.error}
      </Banner>
    );
  }
  if (!state.page) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <SkeletonRow />
        <SkeletonRow />
        <SkeletonRow />
      </div>
    );
  }
  if (state.page.items.length === 0) {
    return (
      <EmptyState
        icon="config"
        title={`No ${noun} yet`}
        description={hint || `No ${noun} have been configured yet.`}
      />
    );
  }
  return <>{children(state.page)}</>;
}

function ListFooter({ total, shown }: { total: number; shown: number }) {
  if (total <= shown) return null;
  return (
    <div style={{ paddingTop: 10, marginTop: 10, borderTop: '1px solid var(--fm-track)', fontSize: 12, color: 'var(--fm-muted)' }}>
      Showing the first {fmtCount(shown)} of {fmtCount(total)}.
    </div>
  );
}

export default function AdminConfigPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminConfigSkeletonContent />}>
            <ConfigConsoleView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
