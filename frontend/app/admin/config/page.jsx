'use client';

/**
 * /admin/config (Step 15l): feature flags and platform limits from
 * /admin/config/flags and /admin/config/limits (analyst and above read).
 * Managers switch flags on and off; super admins adjust limits. Every write
 * goes through ReasonDialog (reason recorded in the audit log). Freeze
 * windows, maintenance and config drift are not tracked yet, so those parts
 * say so instead of showing made-up figures.
 */
import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Wrench,
  SlidersHorizontal,
  RefreshCcw,
  Calendar,
  Plus,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { fmtCount, label } from '../users/format';
import ReasonDialog, { ActionToast } from '../users/reason-dialog';
import {
  Card,
  Btn,
  StatChip,
  TabBar,
  ResponsiveTable,
  MetricCard,
  ToggleSwitch,
  toast,
} from '@/components/admin-ui';

const LIST_LIMIT = 100;

export default function AdminConfigPage({ initialTab = 'feature-flags' }) {
  return (
    <RoleGuard adminLevel="analyst">
      <ConfigConsole initialTab={initialTab} />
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

const loadFlags = (signal) => api.admin.config.listFlags({ limit: LIST_LIMIT }, signal);
const loadLimits = (signal) => api.admin.config.listLimits({ limit: LIST_LIMIT }, signal);

/** The live switch: off ↔ staged (below 100% rollout) or on (at 100%). */
const isLive = (f) => f.status === 'on' || f.status === 'staged';
const switchedStatus = (f) => (isLive(f) ? 'off' : f.rollout_pct >= 100 ? 'on' : 'staged');

function limitValue(l) {
  if (l.value_num !== null && l.value_num !== undefined) {
    const n = Number(l.value_num);
    return Number.isFinite(n) ? n.toLocaleString('en-IN', { maximumFractionDigits: 4 }) : String(l.value_num);
  }
  return l.value_text ?? '—';
}

function ConfigConsole({ initialTab }) {
  const router = useRouter();
  const { hasLevel } = useAdminAuth();
  const canManage = hasLevel('manager'); // flag writes
  const canAdjustLimits = hasLevel('super_admin'); // limit writes
  const [activeTab, setActiveTab] = useState(initialTab);
  const [reload, setReload] = useState(0);
  const [dialog, setDialog] = useState(null);

  const flags = useList(loadFlags, reload);
  const limits = useList(loadLimits, reload);

  const handleRefresh = useCallback(() => {
    setReload((k) => k + 1);
    toast('Configuration reloaded');
  }, []);

  const retry = () => setReload((k) => k + 1);

  const openFlagSwitch = (f) => {
    const next = switchedStatus(f);
    setDialog({
      title: next === 'off' ? `Turn off ${f.name}?` : `Turn on ${f.name}?`,
      description:
        next === 'off'
          ? `The flag goes to "off" in ${f.environments.join(', ')}.`
          : `The flag goes to "${next}" at ${f.rollout_pct}% rollout in ${f.environments.join(', ')}.`,
      confirmLabel: next === 'off' ? 'Turn off' : 'Turn on',
      destructive: next === 'off',
      onSubmit: async ({ reason }) => {
        const updated = await api.admin.config.updateFlag(f.id, { reason, status: next });
        setDialog(null);
        toast(`Flag '${updated.key}' is now ${updated.status}`);
        setReload((k) => k + 1);
      },
    });
  };

  const openAdjustLimit = (l) => {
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
        const updated = await api.admin.config.updateLimit(l.id, { reason, [field]: value ?? '' });
        setDialog(null);
        toast(`Limit '${updated.limit_key}' updated`);
        setReload((k) => k + 1);
      },
    });
  };

  const counts = flags.page?.counts;
  const summaryStrip = [
    {
      label: 'Active Feature Flags',
      value: counts ? fmtCount(counts.on) : '…',
      status: 'live',
      sub: counts ? `${fmtCount(flags.page.total)} flags in total` : 'Loading',
    },
    {
      label: 'Staged Rollouts',
      value: counts ? fmtCount(counts.staged) : '…',
      status: 'pending',
      sub: 'Partial rollout in progress',
    },
    { label: 'Next Freeze Window', value: '—', status: null, sub: 'Not tracked yet' },
    { label: 'Config Drift Gaps', value: '—', status: null, sub: 'Not tracked yet' },
  ];

  const configTabs = [
    { key: 'feature-flags', label: 'Feature Flags & Rollouts', count: flags.page?.total },
    { key: 'rate-limits', label: 'System Limits & Throttles', count: limits.page?.total },
    { key: 'maintenance', label: 'Freeze Windows & Maintenance' },
  ];

  return (
    <AdminShell active="Configuration" onRefresh={handleRefresh}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">Platform Configuration & Flags</h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            Live feature flag toggles, canary percentages, system throttling limits, and scheduled code freeze windows.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn small secondary icon={RefreshCcw} onClick={handleRefresh} title="Reload configuration">
            Sync
          </Btn>
          {canManage && (
            <Btn
              small
              icon={Plus}
              onClick={() => router.push('/admin/config/new')}
              title="Create new feature flag"
            >
              Create Flag
            </Btn>
          )}
        </div>
      </div>

      {/* KPI Overview */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        {summaryStrip.map((s) => (
          <MetricCard key={s.label} label={s.label} value={s.value} sub={s.sub} status={s.status} />
        ))}
      </div>

      {/* Tabs */}
      <TabBar active={activeTab} onChange={setActiveTab} tabs={configTabs} />

      {/* Feature Flags Tab */}
      {activeTab === 'feature-flags' && (
        <Card title="Live Feature Flags & Rollouts" titleIcon={SlidersHorizontal} padded={false}>
          <ListState
            state={flags}
            onRetry={retry}
            noun="feature flags"
            hint="Managers create flags with Create Flag; each change is audited."
          >
            {(page) => (
              <ResponsiveTable>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                      {['Flag Name & Identifier', 'Owner Team', 'Rollout Percentage', 'Environment Status', 'Live Switch'].map((h) => (
                        <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {page.items.map((f) => (
                      <tr key={f.id} className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4]">
                        <td className="p-3 whitespace-nowrap">
                          <div className="font-semibold text-[#0F1B2D]">{f.name}</div>
                          <div className="font-mono text-[11px] text-[#A0A7B4]">{f.key}</div>
                        </td>
                        <td className="p-3 capitalize text-[#4A5568] whitespace-nowrap">{label(f.owner_team)}</td>
                        <td className="p-3 font-mono font-medium text-[#0F1B2D] whitespace-nowrap">{f.rollout_pct}%</td>
                        <td className="p-3 whitespace-nowrap">
                          <StatChip status={f.status} />
                          <span className="ml-2 text-[11px] text-[#718096]">{f.environments.join(', ')}</span>
                        </td>
                        <td className="p-3 whitespace-nowrap">
                          <ToggleSwitch
                            checked={isLive(f)}
                            onChange={() => openFlagSwitch(f)}
                            disabled={!canManage || f.status === 'archived'}
                            label={`Toggle ${f.name}`}
                            id={`flag-toggle-${f.key}`}
                          />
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

      {/* Rate Limits Tab */}
      {activeTab === 'rate-limits' && (
        <Card title="Operational Throttle & Rate Limits" titleIcon={Wrench} padded={false}>
          <ListState
            state={limits}
            onRetry={retry}
            noun="platform limits"
            hint="Super admins add limits through the configuration API; each change is audited."
          >
            {(page) => (
              <ResponsiveTable>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                      {['Limit Scope', 'Threshold Limit', 'Unit', 'Owner Team', ...(canAdjustLimits ? ['Action'] : [])].map((h) => (
                        <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {page.items.map((l) => (
                      <tr key={l.id} className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4]">
                        <td className="p-3 whitespace-nowrap">
                          <div className="font-semibold text-[#0F1B2D]">{l.label}</div>
                          <div className="font-mono text-[11px] text-[#A0A7B4]">{l.limit_key} · {label(l.scope)}</div>
                        </td>
                        <td className="p-3 font-mono font-bold text-[#0F1B2D] whitespace-nowrap">{limitValue(l)}</td>
                        <td className="p-3 text-[#4A5568] whitespace-nowrap">{l.unit || '—'}</td>
                        <td className="p-3 capitalize text-[#4A5568] whitespace-nowrap">{label(l.owner_team)}</td>
                        {canAdjustLimits && (
                          <td className="p-3 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openAdjustLimit(l)}
                              className="text-xs font-medium text-[#B8955A] hover:underline"
                            >
                              Adjust Limit
                            </button>
                          </td>
                        )}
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

      {/* Maintenance & Freeze Tab */}
      {activeTab === 'maintenance' && (
        <Card title="Scheduled Maintenance & Freezes" titleIcon={Calendar} padded>
          <EmptyBlock
            title="Freeze windows and maintenance are not tracked yet"
            hint="There is no record of code freezes or maintenance windows yet, so nothing is scheduled here."
          />
        </Card>
      )}

      {dialog && <ReasonDialog {...dialog} onClose={() => setDialog(null)} />}
      <ActionToast />
    </AdminShell>
  );
}

function ListState({ state, onRetry, noun, hint, children }) {
  if (state.error) return <ErrorBlock title={`Could not load the ${noun}`} message={state.error} onRetry={onRetry} />;
  if (!state.page) return <LoadingBlock label={`Loading ${noun}`} />;
  if (state.page.items.length === 0) return <EmptyBlock title={`No ${noun} yet`} hint={hint} />;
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

export { AdminConfigPage };
