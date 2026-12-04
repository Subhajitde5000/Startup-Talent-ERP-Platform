'use client';

/**
 * /admin/ai-quality (Step 15o): the human review queue
 * (/admin/ai-quality/reviews, sorted by SLA deadline), the summary from
 * /overview and the model registry (/models). Analysts and above read;
 * managers mark a model audited or change its status (with a reason).
 * Bias and drift testing and safety incidents are not built yet, so that
 * tab and card say so instead of showing numbers.
 */
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { Scale, Brain, ArrowRight, CheckCircle2, AlertTriangle } from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { Card, TabBar, ResponsiveTable, toast } from '@/components/admin-ui';
import ReasonDialog, { ActionToast } from '../users/reason-dialog';
import { fmtCount, fmtDate } from '../users/format';
import {
  AI_MODEL_STATUSES,
  AI_REVIEW_STATUSES,
  featureLabel,
  modelStatusLabel,
  slaText,
  sourceLabel,
  turnaroundText,
} from './ai-quality-data';

const QUEUE_FILTERS = [
  { value: '', label: 'All reviews' },
  { value: 'overdue', label: 'Overdue' },
  ...Object.entries(AI_REVIEW_STATUSES).map(([value, label]) => ({ value, label })),
];

function useLoad(load, deps) {
  const [state, setState] = useState({ data: null, error: '' });
  useEffect(() => {
    const controller = new AbortController();
    setState((s) => ({ data: s.data, error: '' }));
    load(controller.signal)
      .then((data) => setState({ data, error: '' }))
      .catch((err) => {
        if (err?.name !== 'AbortError') setState({ data: null, error: err?.message || 'Could not load this section.' });
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

export default function AdminAiQualityPage() {
  return (
    <RoleGuard adminLevel="analyst">
      <AiQualityConsole />
    </RoleGuard>
  );
}

function AiQualityConsole() {
  const { hasPermission } = useAdminAuth();
  const canManageModels = hasPermission('ai_quality.models.manage');
  const [activeTab, setActiveTab] = useState('queue');
  const [queueFilter, setQueueFilter] = useState('');
  const [reload, setReload] = useState(0);
  const [auditing, setAuditing] = useState(null);

  const overview = useLoad((signal) => api.admin.aiQuality.overview(signal), [reload]);
  const reviews = useLoad(
    (signal) =>
      api.admin.aiQuality.listReviews(
        queueFilter === 'overdue' ? { overdue: true, limit: 100 } : { status: queueFilter || undefined, limit: 100 },
        signal,
      ),
    [reload, queueFilter],
  );
  const models = useLoad((signal) => api.admin.aiQuality.listModels({ limit: 100 }, signal), [reload]);
  const refresh = useCallback(() => setReload((k) => k + 1), []);

  const ov = overview.data;
  const waiting = reviews.data ? reviews.data.counts.open + reviews.data.counts.in_review : null;

  const tabs = [
    { key: 'queue', label: 'Human Review Queue', count: waiting ?? undefined },
    { key: 'monitoring', label: 'Bias & Drift Monitoring' },
    { key: 'models', label: 'Model & Prompt Registry', count: models.data?.total },
  ];

  const saveAudit = async ({ reason, choice }) => {
    const updated = await api.admin.aiQuality.updateModel(auditing.id, {
      reason,
      mark_audited: true,
      ...(choice && choice !== auditing.status ? { status: choice } : {}),
    });
    setAuditing(null);
    toast(`${updated.model_name} marked audited (${modelStatusLabel(updated.status)})`);
    refresh();
  };

  const kpi = (value) => (overview.error ? '—' : ov ? value : '…');

  return (
    <AdminShell active="AI Quality & Review" onRefresh={refresh}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-[#E5E1D8] pb-5">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">
            AI Quality, Bias Audits & Human Oversight
          </h1>
          <p className="text-xs text-[#4A5568] mt-1">
            Blinded human review of contested AI interview scores, rubric validation, and anti-hallucination audits.
          </p>
        </div>
      </div>

      {overview.error && (
        <div className="mb-4">
          <ErrorBlock message={overview.error} onRetry={refresh} title="Could not load the summary" />
        </div>
      )}

      {/* Summary KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-4 mb-6">
        <div className="p-4 rounded-xl border border-[#E5E1D8] bg-white shadow-xs">
          <span className="text-[11px] text-[#4A5568] block">Reviews Waiting</span>
          <span className="text-xl font-serif font-bold text-[#0F1B2D]">{kpi(`${ov?.waiting} cases`)}</span>
          <p className="text-[11px] text-[#A0A7B4] mt-0.5">
            {ov?.overdue ? `${ov.overdue} past the SLA deadline` : 'Disputed and sampled AI scores'}
          </p>
        </div>
        <div className="p-4 rounded-xl border border-[#E5E1D8] bg-white shadow-xs">
          <span className="text-[11px] text-[#4A5568] block">Median Turnaround Time</span>
          <span className="text-xl font-serif font-bold text-[#0F1B2D]">{kpi(turnaroundText(ov?.median_turnaround_hours))}</span>
          <p className="text-[11px] text-[#286749] mt-0.5">SLA target: 5 business days</p>
        </div>
        <div className="p-4 rounded-xl border border-[#E5E1D8] bg-white shadow-xs">
          <span className="text-[11px] text-[#4A5568] block">30d Overturn Rate</span>
          <span className="text-xl font-serif font-bold text-[#0F1B2D]">
            {kpi(ov?.overturn_rate_30d === null || ov?.overturn_rate_30d === undefined ? '—' : `${ov.overturn_rate_30d}%`)}
          </span>
          <p className="text-[11px] text-[#A0A7B4] mt-0.5">
            {ov ? `${ov.overturned_30d} of ${ov.decided_30d} decided reviews overturned` : 'Healthy calibration range: 10-20%'}
          </p>
        </div>
        <div className="p-4 rounded-xl border border-[#E5E1D8] bg-white shadow-xs">
          <span className="text-[11px] text-[#4A5568] block">Open Safety Incidents</span>
          <span className="text-xl font-serif font-bold text-[#A0A7B4]">—</span>
          <p className="text-[11px] text-[#A0A7B4] mt-0.5">Incident tracking is not built yet</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="mb-6">
        <TabBar tabs={tabs} active={activeTab} onChange={setActiveTab} />
      </div>

      {/* Tab 1: Review Queue */}
      {activeTab === 'queue' && (
        <Card
          title="Appeals & Disputed Score Review Queue (Blinded)"
          titleIcon={Brain}
          action={
            <select
              value={queueFilter}
              onChange={(e) => setQueueFilter(e.target.value)}
              aria-label="Filter reviews"
              className="h-8 rounded-lg border border-[#E5E1D8] bg-white px-2 text-xs outline-none"
            >
              {QUEUE_FILTERS.map((f) => (
                <option key={f.value} value={f.value}>{f.label}</option>
              ))}
            </select>
          }
        >
          {reviews.error ? (
            <ErrorBlock message={reviews.error} onRetry={refresh} title="Could not load the review queue" />
          ) : !reviews.data ? (
            <LoadingBlock label="Loading reviews" rows={2} />
          ) : reviews.data.items.length === 0 ? (
            <EmptyBlock title={queueFilter ? 'No reviews match this filter' : 'No AI reviews yet'} />
          ) : (
            <ResponsiveTable>
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FAF8F4] text-[#4A5568] border-b border-[#E5E1D8]">
                  <tr>
                    <th className="py-3 px-4 font-medium">Review ID & Feature</th>
                    <th className="py-3 px-4 font-medium">Category / Evaluation</th>
                    <th className="py-3 px-4 font-medium">Source</th>
                    <th className="py-3 px-4 font-medium">Disputed Dimension</th>
                    <th className="py-3 px-4 font-medium">AI Score</th>
                    <th className="py-3 px-4 font-medium">SLA Deadline</th>
                    <th className="py-3 px-4 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E1D8]">
                  {reviews.data.items.map((rev) => (
                    <tr key={rev.id} className="hover:bg-[#FAF8F4]/50">
                      <td className="py-3 px-4 font-medium text-[#0F1B2D]">
                        <div>{featureLabel(rev.feature)}</div>
                        <span className="font-mono text-[11px] text-[#A0A7B4]">AI-REV-{rev.id.slice(0, 8).toUpperCase()}</span>
                      </td>
                      <td className="py-3 px-4 text-[#0F1B2D]">{rev.category || '—'}</td>
                      <td className="py-3 px-4 text-[#4A5568]">{sourceLabel(rev.source)}</td>
                      <td className="py-3 px-4 text-[#4A5568] max-w-xs">{rev.disputed_dimension || '—'}</td>
                      <td className="py-3 px-4">
                        <span className="font-mono font-bold text-[#0F1B2D] px-2 py-0.5 rounded bg-[#FAF8F4] border border-[#E5E1D8]">
                          {rev.ai_score === null ? '—' : `${rev.ai_score}/100`}
                        </span>
                      </td>
                      <td className={`py-3 px-4 font-medium ${rev.is_overdue ? 'text-[#B42318]' : 'text-[#B8955A]'}`}>
                        {slaText(rev)}
                      </td>
                      <td className="py-3 px-4">
                        <Link
                          href={`/admin/ai-quality/reviews/${rev.id}`}
                          className="text-[#B8955A] hover:underline font-medium inline-flex items-center gap-1"
                        >
                          <span>{rev.status === 'open' || rev.status === 'in_review' ? 'Start Blind Review' : 'View Review'}</span>
                          <ArrowRight size={12} />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ResponsiveTable>
          )}
        </Card>
      )}

      {/* Tab 2: Monitoring */}
      {activeTab === 'monitoring' && (
        <Card title="Demographic Parity & Bias Test Matrix" titleIcon={Scale}>
          <EmptyBlock
            title="No bias or drift tests yet"
            hint="Counterfactual bias testing is not built yet, so there are no parity or accuracy results to show. Matching fairness measurements are on the Matching & Search page."
          />
        </Card>
      )}

      {/* Tab 3: Model Registry */}
      {activeTab === 'models' && (
        <Card title="Production AI Model Deployment Registry" titleIcon={Brain}>
          {models.error ? (
            <ErrorBlock message={models.error} onRetry={refresh} title="Could not load the model registry" />
          ) : !models.data ? (
            <LoadingBlock label="Loading models" rows={2} />
          ) : (
            <>
              {models.data.items.length === 0 ? (
                <EmptyBlock title="No models registered yet" />
              ) : (
                <ResponsiveTable>
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#FAF8F4] text-[#4A5568] border-b border-[#E5E1D8]">
                      <tr>
                        <th className="py-3 px-4 font-medium">Model Identifier</th>
                        <th className="py-3 px-4 font-medium">Feature Surface</th>
                        <th className="py-3 px-4 font-medium">Hosting & Provider</th>
                        <th className="py-3 px-4 font-medium">Last Audited</th>
                        <th className="py-3 px-4 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E1D8]">
                      {models.data.items.map((m) => (
                        <tr key={m.id} className="hover:bg-[#FAF8F4]/50">
                          <td className="py-3 px-4 font-mono font-bold text-[#0F1B2D]">{m.model_name}</td>
                          <td className="py-3 px-4 text-[#0F1B2D]">
                            <div>{featureLabel(m.feature)}</div>
                            <span className="text-[11px] text-[#A0A7B4]">{fmtCount(m.usage_30d.calls)} calls in 30 days</span>
                          </td>
                          <td className="py-3 px-4 text-[#4A5568]">{m.provider || '—'}</td>
                          <td className="py-3 px-4 text-[#4A5568]">
                            <div>{m.last_audited_at ? fmtDate(m.last_audited_at) : 'Never'}</div>
                            {canManageModels && (
                              <button
                                type="button"
                                onClick={() => setAuditing(m)}
                                className="text-[11px] font-semibold text-[#B8955A] hover:underline"
                              >
                                Record audit
                              </button>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`inline-flex items-center gap-1 font-medium ${
                                m.status === 'active' ? 'text-[#286749]' : 'text-[#9A6210]'
                              }`}
                            >
                              {m.status === 'active' ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />}
                              {modelStatusLabel(m.status)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ResponsiveTable>
              )}
              {models.data.unregistered.length > 0 && (
                <div className="mt-4 rounded-lg border border-[#F3EBDD] bg-[#FAF8F4] p-3 text-xs text-[#9A7A45]">
                  <span className="font-semibold">Used but not registered (last 30 days):</span>{' '}
                  {models.data.unregistered
                    .map((u) => `${u.model_name} (${featureLabel(u.feature)}, ${fmtCount(u.usage_30d.calls)} calls)`)
                    .join(' · ')}
                </div>
              )}
            </>
          )}
        </Card>
      )}

      {auditing && (
        <ReasonDialog
          title={`Record an audit of ${auditing.model_name}`}
          description="Sets the last-audited date to now. The status is recorded for reference only; it does not switch the model on or off."
          confirmLabel="Record audit"
          choices={AI_MODEL_STATUSES}
          initialChoice={auditing.status}
          choiceLabel="Status after this audit"
          choiceField="status"
          onSubmit={saveAudit}
          onClose={() => setAuditing(null)}
        />
      )}
      <ActionToast />
    </AdminShell>
  );
}
