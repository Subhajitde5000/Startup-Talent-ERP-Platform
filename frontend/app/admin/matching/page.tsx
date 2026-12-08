'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import RoleGuard from '@/components/role-guard';
import { useAdminAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  Drawer,
  EmptyState,
  Icon,
  PageHeader,
  SearchPill,
  SkeletonRow,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { fmtDateTime, label } from '../users/format';
import { AdminMatchingSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type RulesPage = Awaited<ReturnType<typeof api.admin.matching.listRules>>;
type RuleRow = RulesPage['items'][number];
type RuleDetail = Awaited<ReturnType<typeof api.admin.matching.getRule>>;
type MetricsPage = Awaited<ReturnType<typeof api.admin.matching.listMetrics>>;
type CalibrateResult = Awaited<ReturnType<typeof api.admin.matching.calibrate>>;

const SURFACES: Record<string, string> = {
  investor_discover: 'Investor Dealflow Discover',
  job_recommendations: 'Candidate Job Recommendations',
  mentor_matching: 'Startup Mentor Requests',
  job_search: 'Public Job Search',
};

const RULE_STATUS: Record<string, string> = {
  active: 'Live',
  paused: 'Paused',
  draft: 'Draft',
};

const surfaceLabel = (s: string | null | undefined) =>
  (s && SURFACES[s]) ?? (s ? label(s) : 'All surfaces');
const weightText = (r: Pick<RuleRow, 'kind' | 'weight'>) =>
  r.kind === 'cap' ? `Cap ${Number(r.weight)}% Max` : `${Number(r.weight)}%`;

function metricValue(m: MetricsPage['latest'][number]): string | null {
  if (m.value === null || m.value === undefined) return null;
  const n = Number(m.value);
  const shown = Number.isFinite(n) ? n.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : String(m.value);
  return m.unit === 'percent' ? `${shown}%` : shown;
}

function apiFieldErrors(err: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const e = err as { details?: unknown; message?: string };
  if (Array.isArray(e?.details)) {
    for (const d of e.details as Array<{ loc?: unknown[]; msg?: string }>) {
      const loc = (Array.isArray(d.loc) ? d.loc : []).filter((p) => p !== 'body' && p !== 'query');
      const key = loc.join('.');
      if (key && !out[key]) out[key] = d.msg || 'Invalid value.';
    }
  } else if (e?.details && typeof e.details === 'object' && 'field' in e.details) {
    const field = (e.details as { field?: unknown }).field;
    if (typeof field === 'string' && e.message) out[field] = e.message;
  }
  return out;
}

function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, reload: number) {
  const [state, setState] = useState<{ data: T | null; error: string }>({ data: null, error: '' });
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal)
      .then((data) => setState({ data, error: '' }))
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setState({
            data: null,
            error: err instanceof ApiError ? err.message : 'Could not load this section.',
          });
        }
      });
    return () => controller.abort();
  }, [load, reload]);
  return state;
}

const loadRules = (signal: AbortSignal) => api.admin.matching.listRules({ limit: 100 }, signal);
const loadMetrics = (signal: AbortSignal) => api.admin.matching.listMetrics({ limit: 1 }, signal);

function MatchingConsoleView() {
  const adminAuth = useAdminAuth() as unknown as {
    hasPermission?: (perm: string) => boolean;
  } | null;
  const canManage = adminAuth?.hasPermission?.('matching.manage') ?? false;
  const { toast } = useToast();

  const [reload, setReload] = useState(0);
  const rules = useLoad(loadRules, reload);
  const metrics = useLoad(loadMetrics, reload);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRule, setSelectedRule] = useState<RuleRow | null>(null);
  const [ruleDetail, setRuleDetail] = useState<{ rule: RuleDetail | null; error: string }>({
    rule: null,
    error: '',
  });
  const [isCalibrating, setIsCalibrating] = useState(false);

  const refresh = useCallback(() => setReload((k) => k + 1), []);
  const items = useMemo(() => rules.data?.items ?? [], [rules.data]);
  const counts = rules.data?.counts;
  const latest = useMemo(() => metrics.data?.latest ?? [], [metrics.data]);

  useEffect(() => {
    if (!selectedRule) return undefined;
    const controller = new AbortController();
    setRuleDetail({ rule: null, error: '' });
    api.admin.matching
      .getRule(selectedRule.id, controller.signal)
      .then((rule) => setRuleDetail({ rule, error: '' }))
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setRuleDetail({
            rule: null,
            error: err instanceof ApiError ? err.message : 'Could not load the history.',
          });
        }
      });
    return () => controller.abort();
  }, [selectedRule]);

  const lastChange = useMemo(() => {
    if (!items.length) return null;
    return items.reduce((a, b) => (new Date(b.updated_at) > new Date(a.updated_at) ? b : a));
  }, [items]);

  const filteredRules = useMemo(() => {
    if (!searchQuery.trim()) return items;
    const q = searchQuery.toLowerCase();
    return items.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.key.toLowerCase().includes(q) ||
        surfaceLabel(r.surface).toLowerCase().includes(q)
    );
  }, [items, searchQuery]);

  if (!rules.data && !rules.error && !metrics.data && !metrics.error) {
    return <AdminMatchingSkeletonContent />;
  }

  const okCount = latest.filter((m) => m.status === 'ok').length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <style>{`
        .fm-mat-desktop { display: block; }
        .fm-mat-mobile { display: none; }
        @media (max-width: 767px) {
          .fm-mat-desktop { display: none; }
          .fm-mat-mobile { display: flex; flex-direction: column; gap: 12px; }
        }
      `}</style>

      <PageHeader
        breadcrumbs={[{ label: 'Rules Registry' }, { label: 'Matching & Search' }]}
        title="Matching, Ranking & Search Algorithms"
        subtitle="Configuration of candidate-job fit, mentor discovery, investor dealflow prioritization, and fairness guardrails. Recorded weights; ranking does not read them yet."
        actions={
          canManage ? (
            <Button variant="primary" onClick={() => setIsCalibrating(true)} disabled={!items.length}>
              <Icon name="filter" size={16} />
              Calibrate Weights
            </Button>
          ) : undefined
        }
      />

      <div className="fm-row">
        <StatCard
          label="Active Ranking Engines"
          value={counts ? String(counts.active) : '—'}
          hint={counts ? `${counts.paused} paused · ${counts.draft} draft` : 'Loading'}
          icon="activity"
        />
        <StatCard
          label="Fairness Compliance"
          value={metrics.data ? (latest.length ? `${okCount} of ${latest.length}` : '—') : '—'}
          hint={latest.length ? 'Metrics OK at latest measurement' : 'No measurements recorded'}
          icon="trust"
        />
        <StatCard label="Average Match Latency" value="—" hint="Not measured" icon="runway" />
        <StatCard
          label="Last Rule Change"
          value={lastChange ? fmtDateTime(lastChange.updated_at).split(',')[0] : '—'}
          hint={
            lastChange
              ? `${lastChange.name}${lastChange.updated_by ? ` · ${lastChange.updated_by.display_name}` : ''}`
              : 'No rules yet'
          }
          icon="calendar"
        />
      </div>

      <Card>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
          <Icon name="trust" size={18} />
          <div style={{ fontSize: 16, fontWeight: 700 }}>Algorithm Fairness &amp; Exposure Guardrails</div>
        </div>

        {metrics.error ? (
          <Banner action={<Button variant="sm" onClick={refresh}>Retry</Button>}>
            <strong>Could not load fairness metrics:</strong> {metrics.error}
          </Banner>
        ) : !metrics.data ? (
          <SkeletonRow />
        ) : latest.length === 0 ? (
          <EmptyState
            icon="trust"
            title="No fairness measurements yet"
            description="No fairness measurements have been recorded yet."
          />
        ) : (
          <div className="fm-row">
            {latest.map((fm) => {
              const val = metricValue(fm);
              const toneVariant = fm.status === 'ok' ? 'soft' : 'warn';
              return (
                <div
                  key={fm.id}
                  style={{
                    flex: '1 1 240px',
                    minWidth: 0,
                    padding: 14,
                    borderRadius: 'var(--fm-r-md)',
                    border: '1px solid var(--fm-border)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{fm.label}</span>
                    <Badge variant={toneVariant}>{fm.status.toUpperCase()}</Badge>
                  </div>
                  <div style={{ fontSize: 15, fontWeight: 700 }}>
                    {[val, fm.note].filter(Boolean).join(' · ') || fm.status}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>
                    Measured {fmtDateTime(fm.measured_at)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <Card>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
            marginBottom: 14,
          }}
        >
          <div style={{ fontSize: 16, fontWeight: 700 }}>Active Ranking &amp; Recommendation Engines</div>
          <SearchPill
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search engine or key…"
            label="Search rules"
          />
        </div>

        {rules.error ? (
          <Banner action={<Button variant="sm" onClick={refresh}>Retry</Button>}>
            <strong>Could not load matching rules:</strong> {rules.error}
          </Banner>
        ) : !rules.data ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <SkeletonRow />
            <SkeletonRow />
          </div>
        ) : filteredRules.length === 0 ? (
          <EmptyState
            icon="filter"
            title={searchQuery ? 'No rules match this search' : 'No matching rules yet'}
            description={searchQuery ? 'Try another engine name, key, or surface.' : 'Matching rules appear here once configured.'}
            actionLabel={searchQuery ? 'Clear search' : undefined}
            onAction={searchQuery ? () => setSearchQuery('') : undefined}
          />
        ) : (
          <>
            <div className="fm-mat-desktop" style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                    <th style={{ padding: '10px 8px' }}>Rule Name &amp; Key</th>
                    <th style={{ padding: '10px 8px' }}>Surface</th>
                    <th style={{ padding: '10px 8px' }}>Influence Weight</th>
                    <th style={{ padding: '10px 8px' }}>Description</th>
                    <th style={{ padding: '10px 8px' }}>Fairness Audit</th>
                    <th style={{ padding: '10px 8px' }}>Status</th>
                    <th style={{ padding: '10px 8px', textAlign: 'right' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRules.map((r) => (
                    <tr key={r.id} onClick={() => setSelectedRule(r)} style={{ borderBottom: '1px solid var(--fm-track)', cursor: 'pointer' }}>
                      <td style={{ padding: '10px 8px' }}>
                        <div style={{ fontWeight: 600 }}>{r.name}</div>
                        <div style={{ fontFamily: 'monospace', fontSize: 11, color: 'var(--fm-muted)' }}>{r.key}</div>
                      </td>
                      <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>{surfaceLabel(r.surface)}</td>
                      <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontWeight: 700, color: 'var(--fm-green)', whiteSpace: 'nowrap' }}>
                        {weightText(r)}
                      </td>
                      <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', maxWidth: 260 }}>{r.description || '—'}</td>
                      <td style={{ padding: '10px 8px', color: 'var(--fm-green)', fontWeight: 500, whiteSpace: 'nowrap' }}>{r.fairness_check || '—'}</td>
                      <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                        <Badge variant={r.status === 'active' ? 'soft' : 'warn'}>{RULE_STATUS[r.status] ?? r.status}</Badge>
                      </td>
                      <td style={{ padding: '10px 8px', textAlign: 'right', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                        <Button variant="sm" onClick={() => (canManage ? setIsCalibrating(true) : setSelectedRule(r))}>
                          {canManage ? 'Adjust' : 'View'}
                          <Icon name="chevronRight" size={14} />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="fm-mat-mobile">
              {filteredRules.map((r) => (
                <div
                  key={r.id}
                  onClick={() => setSelectedRule(r)}
                  style={{
                    padding: 14,
                    borderRadius: 'var(--fm-r-md)',
                    border: '1px solid var(--fm-track)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{r.name}</div>
                      <div style={{ fontFamily: 'monospace', fontSize: 11, color: 'var(--fm-muted)' }}>{r.key}</div>
                    </div>
                    <Badge variant={r.status === 'active' ? 'soft' : 'warn'}>{RULE_STATUS[r.status] ?? r.status}</Badge>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                    {surfaceLabel(r.surface)} · <strong>{weightText(r)}</strong>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>

      <Drawer
        open={Boolean(selectedRule) && !isCalibrating}
        onOpenChange={(open) => {
          if (!open) setSelectedRule(null);
        }}
        title={selectedRule ? `Algorithm Rule: ${selectedRule.key}` : 'Algorithm Rule'}
      >
        {selectedRule && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13 }}>
            <div style={{ padding: 12, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-border)' }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{selectedRule.name}</div>
              <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 4 }}>
                Surface: <strong>{surfaceLabel(selectedRule.surface)}</strong> · Weight:{' '}
                <strong>{weightText(selectedRule)}</strong> · {RULE_STATUS[selectedRule.status] ?? selectedRule.status}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                Rule Logic Description
              </div>
              <div style={{ padding: 12, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-border)', lineHeight: 1.5 }}>
                {selectedRule.description || 'No description.'}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                Fairness Check
              </div>
              <div style={{ padding: 12, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-border)' }}>
                <div style={{ fontWeight: 600, color: 'var(--fm-green)' }}>{selectedRule.fairness_check || 'None recorded'}</div>
                <div style={{ fontSize: 11, color: 'var(--fm-muted)', marginTop: 4 }}>
                  Written by staff when the rule was set up or changed.
                </div>
              </div>
            </div>

            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Change History
              </div>
              {ruleDetail.error ? (
                <Banner>{ruleDetail.error}</Banner>
              ) : !ruleDetail.rule ? (
                <SkeletonRow />
              ) : ruleDetail.rule.history.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>No recorded changes.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {ruleDetail.rule.history.map((h) => (
                    <div key={h.id} style={{ paddingBottom: 8, borderBottom: '1px solid var(--fm-track)', fontSize: 12 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ fontWeight: 600 }}>{label(h.action.replace('matching.rule.', ''))}</span>
                        <span style={{ color: 'var(--fm-muted)' }}>{fmtDateTime(h.created_at)}</span>
                      </div>
                      <div style={{ color: 'var(--fm-muted)', marginTop: 2 }}>
                        {h.actor?.display_name ?? 'System'}
                        {h.reason ? ` — ${h.reason}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              {canManage && (
                <Button
                  variant="primary"
                  style={{ flex: 1 }}
                  onClick={() => {
                    setSelectedRule(null);
                    setIsCalibrating(true);
                  }}
                >
                  Calibrate Weights
                </Button>
              )}
              <Button variant="light" onClick={() => setSelectedRule(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Drawer>

      {isCalibrating && (
        <CalibrationDrawer
          rules={items}
          onClose={() => setIsCalibrating(false)}
          onSaved={(result) => {
            setIsCalibrating(false);
            toast({
              title: 'Calibration saved',
              description: `${result.changed} weight${result.changed === 1 ? '' : 's'} recorded.`,
            });
            refresh();
          }}
        />
      )}
    </div>
  );
}

function CalibrationDrawer({
  rules,
  onClose,
  onSaved,
}: {
  rules: RuleRow[];
  onClose: () => void;
  onSaved: (result: CalibrateResult) => void;
}) {
  const saved = useMemo(() => Object.fromEntries(rules.map((r) => [r.id, Number(r.weight)])), [rules]);
  const [weights, setWeights] = useState<Record<string, number>>(saved);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const changed = rules.filter((r) => weights[r.id] !== saved[r.id]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!changed.length) {
      setFormError('No weight has changed.');
      return;
    }
    setSaving(true);
    setErrors({});
    setFormError('');
    try {
      const result = await api.admin.matching.calibrate({
        reason,
        rules: changed.map((r) => ({ id: r.id, weight: String(weights[r.id]) })),
      });
      onSaved(result);
    } catch (err) {
      setSaving(false);
      const fields = apiFieldErrors(err);
      setErrors(fields);
      if (!fields.reason) setFormError(err instanceof ApiError ? err.message : 'The calibration could not be saved.');
    }
  };

  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
      title="Algorithm Weight Calibration Suite"
    >
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13 }}>
        <Card variant="hero">
          <div style={{ fontSize: 11, opacity: 0.78, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Recorded weights
          </div>
          <p style={{ margin: '6px 0 0', fontSize: 12, opacity: 0.9, lineHeight: 1.5 }}>
            Saving records the new weights and your reason in the audit log. The ranking code does not read these rules
            yet, so nothing is re-ranked.
          </p>
        </Card>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontWeight: 600 }}>Individual Surface Weights</span>
          <Button variant="sm" onClick={() => setWeights(saved)}>
            Reset to saved
          </Button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {rules.map((rule, i) => {
            const currentVal = weights[rule.id];
            const errMsg = errors[`rules.${changed.indexOf(rule)}.weight`] || errors[`rules.${i}.id`];
            return (
              <div
                key={rule.id}
                style={{
                  padding: 12,
                  borderRadius: 'var(--fm-r-md)',
                  border: '1px solid var(--fm-border)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>{rule.name}</div>
                    <div style={{ fontSize: 11, fontFamily: 'monospace', color: 'var(--fm-muted)' }}>
                      {rule.key} · {surfaceLabel(rule.surface)} · {rule.kind === 'cap' ? 'cap' : 'weight'}
                    </div>
                  </div>
                  <Badge variant="soft">{currentVal}%</Badge>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={currentVal}
                  aria-label={`Weight for ${rule.name}`}
                  onChange={(e) => setWeights((prev) => ({ ...prev, [rule.id]: Number(e.target.value) }))}
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--fm-muted)' }}>
                  <span>0%</span>
                  <span>Saved: {saved[rule.id]}%</span>
                  <span>100%</span>
                </div>
                {errMsg && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errMsg}</span>}
              </div>
            );
          })}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor="calibration-reason" style={{ fontWeight: 600 }}>
            Reason (recorded in the audit log)
          </label>
          <textarea
            id="calibration-reason"
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why are these weights changing? (3–500 characters)"
            aria-invalid={Boolean(errors.reason)}
            style={{
              width: '100%',
              padding: 10,
              borderRadius: 'var(--fm-r-sm)',
              border: '1px solid var(--fm-border)',
              background: 'var(--fm-surface)',
            }}
          />
          {errors.reason && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.reason}</span>}
        </div>

        {formError && <Banner>{formError}</Banner>}

        <div style={{ display: 'flex', gap: 8, paddingTop: 8, borderTop: '1px solid var(--fm-track)' }}>
          <Button type="submit" variant="primary" loading={saving} style={{ flex: 1 }}>
            {saving ? 'Saving…' : `Save Calibration${changed.length ? ` (${changed.length} changed)` : ''}`}
          </Button>
          <Button variant="light" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
        </div>
      </form>
    </Drawer>
  );
}

export default function AdminMatchingPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminMatchingSkeletonContent />}>
            <MatchingConsoleView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
