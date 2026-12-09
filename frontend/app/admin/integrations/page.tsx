'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import RoleGuard from '@/components/role-guard';
import { api, ApiError } from '@/lib/api/client';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  Drawer,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  SkeletonRow,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { fmtCount, fmtDate } from '../users/format';
import { AdminIntegrationsSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type ProvidersPage = Awaited<ReturnType<typeof api.admin.integrations.listProviders>>;
type ProviderRow = ProvidersPage['items'][number];
type WebhooksPage = Awaited<ReturnType<typeof api.admin.integrations.listWebhooks>>;

const LIST_LIMIT = 100;

const CATEGORY_LABEL: Record<string, string> = {
  payments: 'Payments',
  identity: 'Identity',
  communications: 'Communications',
  ai: 'AI Services',
  storage: 'Storage',
  analytics: 'Analytics',
  other: 'Other',
};

const SIGNATURE_LABEL: Record<string, string> = {
  hmac_sha256: 'HMAC-SHA256',
  jwt_rs256: 'JWT RS256',
};

const ROTATION_TEXT: Record<string, string> = {
  none: 'No date set',
  current: 'Current',
  due_soon: 'Due soon',
  overdue: 'Overdue',
};

const pct = (v: number | string | null | undefined) =>
  v === null || v === undefined
    ? '—'
    : `${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`;
const shortId = (id: string) => String(id).slice(0, 8);

function rotationText(p: Pick<ProviderRow, 'secret_rotation_due' | 'rotation_state'>): string {
  if (!p.secret_rotation_due) return ROTATION_TEXT.none;
  const day = fmtDate(p.secret_rotation_due);
  if (p.rotation_state === 'overdue') return `${day} (overdue)`;
  if (p.rotation_state === 'due_soon') return `${day} (due soon)`;
  return day;
}

const fallbackText = (p: Pick<ProviderRow, 'fallback_enabled' | 'fallback_strategy'>) =>
  p.fallback_enabled ? p.fallback_strategy || 'Enabled (no strategy written down)' : 'No fallback';

function statusVariant(s: string | null | undefined): 'soft' | 'warn' | 'neutral' {
  if (!s) return 'neutral';
  if (s === 'active' || s === 'healthy' || s === 'ok') return 'soft';
  if (s === 'degraded' || s === 'failed' || s === 'overdue' || s === 'due_soon') return 'warn';
  return 'neutral';
}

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

const loadProviders = (signal: AbortSignal) =>
  api.admin.integrations.listProviders({ limit: LIST_LIMIT }, signal);
const loadWebhooks = (signal: AbortSignal) =>
  api.admin.integrations.listWebhooks({ limit: LIST_LIMIT }, signal);

function IntegrationsConsoleView({ initialTab = 'providers' }: { initialTab?: string }) {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState(initialTab);
  const [selectedProvider, setSelectedProvider] = useState<ProviderRow | null>(null);
  const [reload, setReload] = useState(0);

  const providers = useList<ProvidersPage>(loadProviders, reload);
  const webhooks = useList<WebhooksPage>(loadWebhooks, reload);

  const handleRefresh = useCallback(() => {
    setReload((k) => k + 1);
    toast({ title: 'Integrations reloaded' });
  }, [toast]);
  const retry = () => setReload((k) => k + 1);

  const items = providers.page?.items;
  const withFallback = useMemo(() => (items ?? []).filter((p) => p.fallback_enabled), [items]);
  const withRotation = useMemo(() => (items ?? []).filter((p) => p.secret_rotation_due), [items]);

  if (!providers.page && !providers.error && !webhooks.page && !webhooks.error) {
    return <AdminIntegrationsSkeletonContent />;
  }

  const pc = providers.page?.counts;
  const wc = webhooks.page?.counts;
  const unhealthy = (items ?? []).filter((p) => p.status === 'degraded' || p.status === 'failed');

  const integrationTabs = [
    { value: 'providers', label: 'Third-Party Providers', count: providers.page?.total },
    { value: 'webhooks', label: 'Incoming Webhooks', count: webhooks.page?.total },
    { value: 'failover', label: 'Failover Playbooks', count: items ? withFallback.length : undefined },
    { value: 'credentials', label: 'API Keys & Secret Rotation', count: items ? withRotation.length : undefined },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <style>{`
        .fm-int-desktop { display: block; }
        .fm-int-mobile { display: none; }
        @media (max-width: 767px) {
          .fm-int-desktop { display: none; }
          .fm-int-mobile { display: flex; flex-direction: column; gap: 12px; }
        }
      `}</style>

      <PageHeader
        breadcrumbs={[{ label: 'Infrastructure & Operations' }, { label: 'Integrations' }]}
        title="Third-Party Integrations & APIs"
        subtitle="External service connections, webhook endpoints, failover strategies, and API credential rotation."
        actions={
          <Button variant="light" onClick={handleRefresh}>
            <Icon name="activity" size={16} />
            Sync
          </Button>
        }
      />

      <div className="fm-row">
        <StatCard
          label="Active Providers"
          value={pc ? fmtCount(pc.active) : '—'}
          hint={providers.page ? `${fmtCount(providers.page.total)} providers in total` : 'Loading…'}
          icon="integrations"
        />
        <StatCard
          label="Degraded Gateways"
          value={pc ? fmtCount(pc.degraded + pc.failed) : '—'}
          hint={
            pc
              ? unhealthy.length
                ? unhealthy.map((p) => p.name).join(', ')
                : 'All providers healthy'
              : 'Loading…'
          }
          icon="warning"
        />
        <StatCard
          label="Credentials Expiring"
          value={pc ? fmtCount(pc.rotation_due_soon + pc.rotation_overdue) : '—'}
          hint={
            pc
              ? `${fmtCount(pc.rotation_overdue)} overdue · ${fmtCount(pc.rotation_due_soon)} due soon`
              : 'Loading…'
          }
          icon="trust"
        />
        <StatCard
          label="Webhook Deliveries"
          value={wc ? pct(wc.avg_delivery_rate_pct) : '—'}
          hint={wc ? `Average rate over ${fmtCount(wc.active)} active endpoints` : 'Loading…'}
          icon="activity"
        />
      </div>

      <FilterChips
        ariaLabel="Integration sections"
        value={activeTab}
        onChange={setActiveTab}
        options={integrationTabs}
      />

      {activeTab === 'providers' && (
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <Icon name="integrations" size={18} />
            <div style={{ fontSize: 16, fontWeight: 700 }}>Connected External Cloud Providers</div>
          </div>

          <ListState state={providers} onRetry={retry} noun="providers">
            {(page) => (
              <>
                <div className="fm-int-desktop" style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                        <th style={{ padding: '10px 8px' }}>Provider Name</th>
                        <th style={{ padding: '10px 8px' }}>Service Category</th>
                        <th style={{ padding: '10px 8px' }}>Monthly Quota</th>
                        <th style={{ padding: '10px 8px' }}>Secret Rotation Due</th>
                        <th style={{ padding: '10px 8px' }}>Fallback Strategy</th>
                        <th style={{ padding: '10px 8px' }}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.items.map((p) => (
                        <tr
                          key={p.id}
                          onClick={() => setSelectedProvider(p)}
                          style={{ borderBottom: '1px solid var(--fm-track)', cursor: 'pointer' }}
                        >
                          <td style={{ padding: '10px 8px', fontWeight: 600, whiteSpace: 'nowrap' }}>{p.name}</td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                            {CATEGORY_LABEL[p.category] || p.category}
                          </td>
                          <td style={{ padding: '10px 8px', fontFamily: 'monospace' }}>{pct(p.quota_used_pct)}</td>
                          <td style={{ padding: '10px 8px', color: p.rotation_state === 'overdue' ? '#B42318' : 'var(--fm-muted)', fontWeight: p.rotation_state === 'overdue' ? 600 : 400 }}>
                            {rotationText(p)}
                          </td>
                          <td style={{ padding: '10px 8px', fontWeight: 500 }}>{fallbackText(p)}</td>
                          <td style={{ padding: '10px 8px' }}>
                            <Badge variant={statusVariant(p.status)}>{p.status}</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="fm-int-mobile">
                  {page.items.map((p) => (
                    <div
                      key={p.id}
                      onClick={() => setSelectedProvider(p)}
                      style={{
                        padding: 14,
                        borderRadius: 'var(--fm-r-md)',
                        border: '1px solid var(--fm-track)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ fontWeight: 700 }}>{p.name}</span>
                        <Badge variant={statusVariant(p.status)}>{p.status}</Badge>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                        {CATEGORY_LABEL[p.category] || p.category} · Quota {pct(p.quota_used_pct)}
                      </div>
                    </div>
                  ))}
                </div>
                <ListFooter total={page.total} shown={page.items.length} />
              </>
            )}
          </ListState>
        </Card>
      )}

      {activeTab === 'webhooks' && (
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <Icon name="activity" size={18} />
            <div style={{ fontSize: 16, fontWeight: 700 }}>Ingress Webhooks Telemetry</div>
          </div>

          <ListState state={webhooks} onRetry={retry} noun="webhook endpoints">
            {(page) => (
              <>
                <div className="fm-int-desktop" style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                        <th style={{ padding: '10px 8px' }}>Webhook ID</th>
                        <th style={{ padding: '10px 8px' }}>Source Provider</th>
                        <th style={{ padding: '10px 8px' }}>Endpoint Route</th>
                        <th style={{ padding: '10px 8px' }}>Signature Cryptography</th>
                        <th style={{ padding: '10px 8px' }}>Success Rate</th>
                        <th style={{ padding: '10px 8px' }}>Avg Latency</th>
                        <th style={{ padding: '10px 8px' }}>Health</th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.items.map((w) => (
                        <tr key={w.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                          <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontWeight: 700 }} title={w.id}>
                            {shortId(w.id)}
                          </td>
                          <td style={{ padding: '10px 8px', fontWeight: 600 }}>{w.provider.name}</td>
                          <td style={{ padding: '10px 8px', fontFamily: 'monospace', color: 'var(--fm-muted)' }}>{w.endpoint_path}</td>
                          <td style={{ padding: '10px 8px', fontFamily: 'monospace', color: 'var(--fm-green)' }}>
                            {SIGNATURE_LABEL[w.signature_scheme] || w.signature_scheme}
                            {!w.secret_ref_set && <span style={{ marginLeft: 6, color: '#B42318' }}>(no secret set)</span>}
                          </td>
                          <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontWeight: 700 }}>{pct(w.delivery_rate_pct)}</td>
                          <td style={{ padding: '10px 8px', fontFamily: 'monospace', color: 'var(--fm-muted)' }}>
                            {w.avg_latency_ms === null ? '—' : `${fmtCount(w.avg_latency_ms)}ms`}
                          </td>
                          <td style={{ padding: '10px 8px' }}>
                            <Badge variant={statusVariant(w.status)}>{w.status}</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="fm-int-mobile">
                  {page.items.map((w) => (
                    <div key={w.id} style={{ padding: 14, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-track)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ fontWeight: 700 }}>{w.provider.name}</span>
                        <Badge variant={statusVariant(w.status)}>{w.status}</Badge>
                      </div>
                      <div style={{ fontFamily: 'monospace', fontSize: 12, color: 'var(--fm-muted)' }}>{w.endpoint_path}</div>
                    </div>
                  ))}
                </div>
                <ListFooter total={page.total} shown={page.items.length} />
              </>
            )}
          </ListState>
        </Card>
      )}

      {activeTab === 'failover' && (
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <Icon name="integrations" size={18} />
            <div style={{ fontSize: 16, fontWeight: 700 }}>Failover Playbooks</div>
          </div>

          <ListState
            state={providers}
            onRetry={retry}
            noun="providers"
            rows={withFallback}
            emptyTitle="No provider has a fallback"
            emptyHint="Managers switch on a provider's fallback and describe the strategy through the integrations API."
          >
            {() => (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                      <th style={{ padding: '10px 8px' }}>Provider Name</th>
                      <th style={{ padding: '10px 8px' }}>Service Category</th>
                      <th style={{ padding: '10px 8px' }}>Fallback Strategy</th>
                      <th style={{ padding: '10px 8px' }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {withFallback.map((p) => (
                      <tr key={p.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                        <td style={{ padding: '10px 8px', fontWeight: 600 }}>{p.name}</td>
                        <td style={{ padding: '10px 8px', color: 'var(--fm-muted)' }}>{CATEGORY_LABEL[p.category] || p.category}</td>
                        <td style={{ padding: '10px 8px', fontWeight: 500 }}>{fallbackText(p)}</td>
                        <td style={{ padding: '10px 8px' }}>
                          <Badge variant={statusVariant(p.status)}>{p.status}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </ListState>
        </Card>
      )}

      {activeTab === 'credentials' && (
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <Icon name="trust" size={18} />
            <div style={{ fontSize: 16, fontWeight: 700 }}>API Keys &amp; Secret Rotation</div>
          </div>

          <ListState
            state={providers}
            onRetry={retry}
            noun="providers"
            rows={withRotation}
            emptyTitle="No rotation dates recorded"
            emptyHint="Managers set a provider's secret rotation date through the integrations API."
          >
            {() => (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                      <th style={{ padding: '10px 8px' }}>Provider Name</th>
                      <th style={{ padding: '10px 8px' }}>Provider Key</th>
                      <th style={{ padding: '10px 8px' }}>Rotation Due</th>
                      <th style={{ padding: '10px 8px' }}>Rotation State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {withRotation.map((p) => (
                      <tr key={p.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                        <td style={{ padding: '10px 8px', fontWeight: 600 }}>{p.name}</td>
                        <td style={{ padding: '10px 8px', fontFamily: 'monospace', color: 'var(--fm-muted)' }}>{p.provider_key}</td>
                        <td style={{ padding: '10px 8px', color: 'var(--fm-muted)' }}>{fmtDate(p.secret_rotation_due)}</td>
                        <td style={{ padding: '10px 8px' }}>
                          <Badge variant={statusVariant(p.rotation_state)}>
                            {ROTATION_TEXT[p.rotation_state] ?? p.rotation_state}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </ListState>
        </Card>
      )}

      <Drawer
        open={Boolean(selectedProvider)}
        onOpenChange={(open) => {
          if (!open) setSelectedProvider(null);
        }}
        title={selectedProvider ? `Integration: ${selectedProvider.name}` : 'Integration'}
      >
        {selectedProvider && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13 }}>
            <Card variant="hero">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div>
                  <div style={{ fontSize: 11, fontFamily: 'monospace', opacity: 0.78 }}>{selectedProvider.provider_key}</div>
                  <div style={{ fontSize: 18, fontWeight: 700, marginTop: 2 }}>{selectedProvider.name}</div>
                </div>
                <Badge variant={statusVariant(selectedProvider.status)}>{selectedProvider.status}</Badge>
              </div>
            </Card>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 12,
                padding: 14,
                borderRadius: 'var(--fm-r-md)',
                border: '1px solid var(--fm-border)',
              }}
            >
              <div>
                <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>Monthly Quota</div>
                <div style={{ fontFamily: 'monospace', fontWeight: 700 }}>{pct(selectedProvider.quota_used_pct)}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>Rotation Due</div>
                <div>{rotationText(selectedProvider)}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>Webhook Endpoints</div>
                <div style={{ fontFamily: 'monospace', fontWeight: 700 }}>{fmtCount(selectedProvider.webhook_count)}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>Category</div>
                <div>{CATEGORY_LABEL[selectedProvider.category] || selectedProvider.category}</div>
              </div>
            </div>

            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                Fallback Strategy
              </div>
              <div style={{ padding: 12, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-border)', fontWeight: 500 }}>
                {fallbackText(selectedProvider)}
              </div>
            </div>

            <Button variant="light" onClick={() => setSelectedProvider(null)}>
              Close
            </Button>
          </div>
        )}
      </Drawer>
    </div>
  );
}

function ListState<T extends { items: unknown[] }>({
  state,
  onRetry,
  noun,
  rows,
  emptyTitle,
  emptyHint,
  children,
}: {
  state: { page: T | null; error: string };
  onRetry: () => void;
  noun: string;
  rows?: unknown[];
  emptyTitle?: string;
  emptyHint?: string;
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
  const shown = rows ?? state.page.items;
  if (shown.length === 0) {
    return (
      <EmptyState
        icon="integrations"
        title={emptyTitle || `No ${noun} yet`}
        description={emptyHint || 'Managers add these through the integrations API; each change is audited.'}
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

export default function AdminIntegrationsPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminIntegrationsSkeletonContent />}>
            <IntegrationsConsoleView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
