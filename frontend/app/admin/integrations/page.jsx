'use client';

/**
 * /admin/integrations (Step 15m, read-only): third-party providers and
 * their inbound webhook endpoints from /admin/integrations/providers and
 * /admin/integrations/webhooks (analyst and above). Quota, rotation,
 * delivery-rate and latency figures are the values staff recorded on each
 * row; no live probe or webhook event log exists yet, so there is no
 * dead-letter queue or test button here. Secrets are never returned: a
 * webhook only says whether a secret reference is set.
 */
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Key,
  RefreshCcw,
  Server,
  Zap,
  Share2,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { fmtCount, fmtDate } from '../users/format';
import { ActionToast } from '../users/reason-dialog';
import {
  Card,
  Btn,
  StatChip,
  TabBar,
  ResponsiveTable,
  DetailDrawer,
  MetricCard,
  toast,
} from '@/components/admin-ui';

const LIST_LIMIT = 100;

const CATEGORY_LABEL = {
  payments: 'Payments',
  identity: 'Identity',
  communications: 'Communications',
  ai: 'AI Services',
  storage: 'Storage',
  analytics: 'Analytics',
  other: 'Other',
};

const SIGNATURE_LABEL = { hmac_sha256: 'HMAC-SHA256', jwt_rs256: 'JWT RS256' };

const ROTATION_TEXT = { none: 'No date set', current: 'Current', due_soon: 'Due soon', overdue: 'Overdue' };

const pct = (v) => (v === null || v === undefined ? '—' : `${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`);
const shortId = (id) => String(id).slice(0, 8);

function rotationText(p) {
  if (!p.secret_rotation_due) return ROTATION_TEXT.none;
  const day = fmtDate(p.secret_rotation_due);
  return p.rotation_state === 'overdue' ? `${day} (overdue)` : p.rotation_state === 'due_soon' ? `${day} (due soon)` : day;
}

const fallbackText = (p) => (p.fallback_enabled ? p.fallback_strategy || 'Enabled (no strategy written down)' : 'No fallback');

export default function AdminIntegrationsPage({ initialTab = 'providers' }) {
  return (
    <RoleGuard adminLevel="analyst">
      <IntegrationsConsole initialTab={initialTab} />
    </RoleGuard>
  );
}

function useList(load, reloadKey) {
  const [state, setState] = useState({ page: null, error: '' });
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal)
      .then((page) => setState({ page, error: '' }))
      .catch((err) => {
        if (err?.name !== 'AbortError') setState({ page: null, error: err?.message || 'Could not load this list.' });
      });
    return () => controller.abort();
  }, [load, reloadKey]);
  return state;
}

const loadProviders = (signal) => api.admin.integrations.listProviders({ limit: LIST_LIMIT }, signal);
const loadWebhooks = (signal) => api.admin.integrations.listWebhooks({ limit: LIST_LIMIT }, signal);

function IntegrationsConsole({ initialTab }) {
  const [activeTab, setActiveTab] = useState(initialTab);
  const [selectedProvider, setSelectedProvider] = useState(null);
  const [reload, setReload] = useState(0);

  const providers = useList(loadProviders, reload);
  const webhooks = useList(loadWebhooks, reload);

  const handleRefresh = useCallback(() => {
    setReload((k) => k + 1);
    toast('Integrations reloaded');
  }, []);
  const retry = () => setReload((k) => k + 1);

  const items = providers.page?.items;
  const withFallback = useMemo(() => (items || []).filter((p) => p.fallback_enabled), [items]);
  const withRotation = useMemo(() => (items || []).filter((p) => p.secret_rotation_due), [items]);

  const pc = providers.page?.counts;
  const wc = webhooks.page?.counts;
  const unhealthy = (items || []).filter((p) => p.status === 'degraded' || p.status === 'failed');
  const summaryStrip = [
    {
      label: 'Active Providers',
      value: pc ? fmtCount(pc.active) : '…',
      status: 'live',
      sub: pc ? `${fmtCount(providers.page.total)} providers in total` : 'Loading',
    },
    {
      label: 'Degraded Gateways',
      value: pc ? fmtCount(pc.degraded + pc.failed) : '…',
      status: pc && pc.degraded + pc.failed ? 'medium' : 'resolved',
      sub: pc ? (unhealthy.length ? unhealthy.map((p) => p.name).join(', ') : 'All providers healthy') : 'Loading',
    },
    {
      label: 'Credentials Expiring',
      value: pc ? fmtCount(pc.rotation_due_soon + pc.rotation_overdue) : '…',
      status: pc && pc.rotation_overdue ? 'critical' : 'pending',
      sub: pc ? `${fmtCount(pc.rotation_overdue)} overdue · ${fmtCount(pc.rotation_due_soon)} due soon` : 'Loading',
    },
    {
      label: 'Webhook Deliveries',
      value: wc ? pct(wc.avg_delivery_rate_pct) : '…',
      status: wc && wc.avg_delivery_rate_pct !== null ? 'resolved' : null,
      sub: wc ? `Average recorded rate over ${fmtCount(wc.active)} active endpoints` : 'Loading',
    },
  ];

  const integrationTabs = [
    { key: 'providers', label: 'Third-Party Providers', count: providers.page?.total },
    { key: 'webhooks', label: 'Incoming Webhooks', count: webhooks.page?.total },
    { key: 'failover', label: 'Failover Playbooks', count: items ? withFallback.length : undefined },
    { key: 'credentials', label: 'API Keys & Secret Rotation', count: items ? withRotation.length : undefined },
  ];

  return (
    <AdminShell active="Integrations" onRefresh={handleRefresh}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">Third-Party Integrations & APIs</h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            External service connections, webhook endpoints, failover strategies, and API credential rotation.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn small secondary icon={RefreshCcw} onClick={handleRefresh} title="Reload integrations">
            Sync
          </Btn>
        </div>
      </div>

      {/* KPI Overview */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        {summaryStrip.map((s) => (
          <MetricCard key={s.label} label={s.label} value={s.value} sub={s.sub} status={s.status} />
        ))}
      </div>

      {/* Tabs */}
      <TabBar active={activeTab} onChange={setActiveTab} tabs={integrationTabs} />

      {/* Providers Tab */}
      {activeTab === 'providers' && (
        <Card title="Connected External Cloud Providers" titleIcon={Server} padded={false}>
          <ListState state={providers} onRetry={retry} noun="providers">
            {(page) => (
              <ResponsiveTable>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                      {['Provider Name', 'Service Category', 'Monthly Quota', 'Secret Rotation Due', 'Fallback Strategy', 'Status'].map((h) => (
                        <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {page.items.map((p) => (
                      <tr
                        key={p.id}
                        onClick={() => setSelectedProvider(p)}
                        className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] cursor-pointer transition"
                      >
                        <td className="p-3 font-semibold text-[#0F1B2D] whitespace-nowrap">{p.name}</td>
                        <td className="p-3 text-[#4A5568] whitespace-nowrap">{CATEGORY_LABEL[p.category] || p.category}</td>
                        <td className="p-3 font-mono text-[#0F1B2D] whitespace-nowrap">{pct(p.quota_used_pct)}</td>
                        <td className={`p-3 whitespace-nowrap ${p.rotation_state === 'overdue' ? 'font-medium text-[#B42318]' : 'text-[#4A5568]'}`}>{rotationText(p)}</td>
                        <td className="p-3 font-medium text-[#B8955A] whitespace-nowrap">{fallbackText(p)}</td>
                        <td className="p-3 whitespace-nowrap">
                          <StatChip status={p.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <ListFooter page={page} />
              </ResponsiveTable>
            )}
          </ListState>
        </Card>
      )}

      {/* Webhooks Tab */}
      {activeTab === 'webhooks' && (
        <Card title="Ingress Webhooks Telemetry" titleIcon={Zap} padded={false}>
          <ListState state={webhooks} onRetry={retry} noun="webhook endpoints">
            {(page) => (
              <ResponsiveTable>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                      {['Webhook ID', 'Source Provider', 'Endpoint Route', 'Signature Cryptography', 'Success Rate', 'Avg Latency', 'Health'].map((h) => (
                        <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {page.items.map((w) => (
                      <tr key={w.id} className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4]">
                        <td className="p-3 font-mono font-medium text-[#0F1B2D]" title={w.id}>{shortId(w.id)}</td>
                        <td className="p-3 font-medium text-[#0F1B2D]">{w.provider.name}</td>
                        <td className="p-3 font-mono text-[#4A5568]">{w.endpoint_path}</td>
                        <td className="p-3 font-mono text-emerald-800">
                          {SIGNATURE_LABEL[w.signature_scheme] || w.signature_scheme}
                          {!w.secret_ref_set && <span className="ml-1 font-sans text-[11px] text-[#B42318]">(no secret set)</span>}
                        </td>
                        <td className="p-3 font-mono font-bold text-[#0F1B2D]">{pct(w.delivery_rate_pct)}</td>
                        <td className="p-3 font-mono text-[#4A5568]">{w.avg_latency_ms === null ? '—' : `${fmtCount(w.avg_latency_ms)}ms`}</td>
                        <td className="p-3"><StatChip status={w.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <ListFooter page={page} />
              </ResponsiveTable>
            )}
          </ListState>
        </Card>
      )}

      {/* Failover Tab: providers with a fallback switched on */}
      {activeTab === 'failover' && (
        <Card title="Failover Playbooks" titleIcon={Share2} padded={false}>
          <ListState
            state={providers}
            onRetry={retry}
            noun="providers"
            rows={withFallback}
            emptyTitle="No provider has a fallback"
            emptyHint="Managers switch on a provider's fallback and describe the strategy through the integrations API."
          >
            {() => (
              <ResponsiveTable>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                      {['Provider Name', 'Service Category', 'Fallback Strategy', 'Status'].map((h) => (
                        <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {withFallback.map((p) => (
                      <tr key={p.id} className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4]">
                        <td className="p-3 font-semibold text-[#0F1B2D] whitespace-nowrap">{p.name}</td>
                        <td className="p-3 text-[#4A5568] whitespace-nowrap">{CATEGORY_LABEL[p.category] || p.category}</td>
                        <td className="p-3 font-medium text-[#B8955A]">{fallbackText(p)}</td>
                        <td className="p-3 whitespace-nowrap"><StatChip status={p.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ResponsiveTable>
            )}
          </ListState>
        </Card>
      )}

      {/* Credentials Tab: rotation due dates (secret values are never shown) */}
      {activeTab === 'credentials' && (
        <Card title="API Keys & Secret Rotation" titleIcon={Key} padded={false}>
          <ListState
            state={providers}
            onRetry={retry}
            noun="providers"
            rows={withRotation}
            emptyTitle="No rotation dates recorded"
            emptyHint="Managers set a provider's secret rotation date through the integrations API."
          >
            {() => (
              <ResponsiveTable>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                      {['Provider Name', 'Provider Key', 'Rotation Due', 'Rotation State'].map((h) => (
                        <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {withRotation.map((p) => (
                      <tr key={p.id} className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4]">
                        <td className="p-3 font-semibold text-[#0F1B2D] whitespace-nowrap">{p.name}</td>
                        <td className="p-3 font-mono text-[#4A5568] whitespace-nowrap">{p.provider_key}</td>
                        <td className="p-3 text-[#4A5568] whitespace-nowrap">{fmtDate(p.secret_rotation_due)}</td>
                        <td className="p-3 whitespace-nowrap">
                          <StatChip status={p.rotation_state === 'overdue' ? 'overdue' : p.rotation_state === 'due_soon' ? 'pending' : 'ok'} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ResponsiveTable>
            )}
          </ListState>
        </Card>
      )}

      {/* Provider Details Drawer */}
      {selectedProvider && (
        <DetailDrawer
          open
          onClose={() => setSelectedProvider(null)}
          title={`Integration: ${selectedProvider.name}`}
        >
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-xl bg-[#FAF8F4] border border-[#E5E1D8] p-3">
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">Provider Key</span>
                <span className="font-mono font-semibold text-xs text-[#0F1B2D]">{selectedProvider.provider_key}</span>
              </div>
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">Health</span>
                <StatChip status={selectedProvider.status} />
              </div>
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">Monthly Quota</span>
                <span className="font-mono text-[#0F1B2D]">{pct(selectedProvider.quota_used_pct)}</span>
              </div>
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">Rotation Due</span>
                <span className="text-[#0F1B2D]">{rotationText(selectedProvider)}</span>
              </div>
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">Webhook Endpoints</span>
                <span className="font-mono text-[#0F1B2D]">{fmtCount(selectedProvider.webhook_count)}</span>
              </div>
            </div>
            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Fallback Strategy</span>
              <div className="p-3 rounded-xl border border-[#E5E1D8] bg-white font-medium text-[#0F1B2D]">
                {fallbackText(selectedProvider)}
              </div>
            </div>
            <div className="flex gap-2 pt-2">
              <Btn onClick={() => setSelectedProvider(null)} className="flex-1">
                Close
              </Btn>
            </div>
          </div>
        </DetailDrawer>
      )}
      <ActionToast />
    </AdminShell>
  );
}

/** Loading / error / empty for a list; `rows` narrows the page (e.g. providers with a fallback). */
function ListState({ state, onRetry, noun, rows, emptyTitle, emptyHint, children }) {
  if (state.error) return <ErrorBlock title={`Could not load the ${noun}`} message={state.error} onRetry={onRetry} />;
  if (!state.page) return <LoadingBlock label={`Loading ${noun}`} />;
  const shown = rows || state.page.items;
  if (shown.length === 0) {
    return (
      <EmptyBlock
        title={emptyTitle || `No ${noun} yet`}
        hint={emptyHint || 'Managers add these through the integrations API; each change is audited.'}
      />
    );
  }
  return children(state.page);
}

function ListFooter({ page }) {
  if (page.total <= page.items.length) return null;
  return (
    <p className="border-t border-[#E5E1D8] p-3 text-[11px] text-[#718096]">
      Showing the first {fmtCount(page.items.length)} of {fmtCount(page.total)}.
    </p>
  );
}

export { AdminIntegrationsPage };
