'use client';

/**
 * /admin/compliance/[id]
 *
 * - `?kind=processing|vendor|dpia` (Step 15j): one register record from
 *   /admin/compliance/* with its audited change history (analyst and above).
 * - Without `kind`: a compliance-area dossier. Areas are not tracked yet
 *   (Step 15k left them out), so this shows an empty state with a way back.
 */
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Clock,
  FileText,
  Info,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { fmtDate, fmtDateTime } from '../../users/format';
import {
  LEGAL_BASIS_LABEL,
  RECORD_KIND,
  dpiaChip,
  dpiaStatusLabel,
  processingChip,
  recordRef,
  riskClass,
  termsText,
  vendorChip,
} from '../format';
import { Card, StatChip } from '@/components/admin-ui';

export default function CompliancePage({ params, searchParams }) {
  const kind = searchParams?.kind;
  if (RECORD_KIND[kind]) {
    return (
      <RoleGuard adminLevel="analyst">
        <RegisterRecord kind={kind} id={params?.id} />
      </RoleGuard>
    );
  }
  return (
    <RoleGuard adminLevel="analyst">
      <AreaDossierNotTracked params={params} />
    </RoleGuard>
  );
}

const LOADERS = {
  processing: (id, signal) => api.admin.compliance.getProcessing(id, signal),
  vendor: (id, signal) => api.admin.compliance.getVendor(id, signal),
  dpia: (id, signal) => api.admin.compliance.getDpia(id, signal),
};

/** Step 15j: one processing record, vendor or DPIA with its change history. */
function RegisterRecord({ kind, id }) {
  const [rec, setRec] = useState(null);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const meta = RECORD_KIND[kind];
  const ref = recordRef(kind, id);

  useEffect(() => {
    if (!id) return undefined;
    const controller = new AbortController();
    setError('');
    setRec(null);
    LOADERS[kind](id, controller.signal)
      .then(setRec)
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setError(err?.status === 404 || err?.status === 422 ? `This ${meta.label.toLowerCase()} does not exist.` : err?.message || 'Could not load this record.');
        }
      });
    return () => controller.abort();
  }, [kind, id, meta.label, reloadKey]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  const backHref = `/admin/compliance?tab=${meta.tab}`;
  const back = (
    <Link
      href={backHref}
      className="p-2 rounded-lg border border-[#E5E1D8] bg-white text-[#4A5568] hover:text-[#0F1B2D] transition shrink-0 mt-1"
      title="Back to Compliance"
    >
      <ArrowLeft size={16} />
    </Link>
  );

  if (error || !rec) {
    return (
      <AdminShell active="Compliance">
        <div className="flex items-center gap-3 mb-6">
          {back}
          <span className="font-mono text-xs font-bold text-[#B8955A]">{ref}</span>
        </div>
        {error ? <ErrorBlock title="Could not load this record" message={error} onRetry={reload} /> : <LoadingBlock label="Loading record" />}
      </AdminShell>
    );
  }

  const title = kind === 'processing' ? rec.activity : kind === 'vendor' ? rec.vendor : rec.system_name;
  const chip = kind === 'processing' ? processingChip(rec.status) : kind === 'vendor' ? vendorChip(rec.status) : dpiaChip(rec.status);
  const statusText = kind === 'dpia' ? dpiaStatusLabel(rec.status) : String(rec.status).replace(/_/g, ' ');
  const risk = (r) =>
    r ? <span className={`px-2 py-0.5 rounded text-[11px] font-semibold capitalize ${riskClass(r)}`}>{r}</span> : '—';

  const fields =
    kind === 'processing'
      ? [
          ['Purpose', rec.purpose],
          ['Legal basis', LEGAL_BASIS_LABEL[rec.legal_basis] || rec.legal_basis],
          ['Data subjects', rec.subject_types],
          ['Recipients', rec.recipients],
          ['Retention', rec.retention],
          ['Region', rec.region],
        ]
      : kind === 'vendor'
        ? [
            ['Service', rec.service],
            ['Region', rec.region],
            ['Data-processing terms', rec.terms],
            ['Terms status', termsText(rec)],
            ['Risk tier', risk(rec.risk_tier)],
          ]
        : [
            ['Inherent risk', risk(rec.risk_level)],
            ['Residual risk', risk(rec.residual_risk)],
            ['Reviewing officer', rec.reviewer?.display_name || 'Not assigned'],
            ['Author', rec.created_by?.display_name],
            ['Decided', rec.decided_at ? fmtDateTime(rec.decided_at) : 'Not decided'],
            ['Next review', `${fmtDate(rec.next_review_on)}${rec.review_overdue ? ' (overdue)' : ''}`],
          ];

  return (
    <AdminShell active="Compliance">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-[#E5E1D8] pb-5">
        <div className="flex items-start gap-3">
          {back}
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="font-mono text-xs font-bold text-[#B8955A] uppercase" title={rec.id}>{ref}</span>
              <StatChip status={chip} />
              <span className="text-xs text-[#A0A7B4]">•</span>
              <span className="text-xs text-[#4A5568]">{meta.label}</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">{title}</h1>
          </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          <Card title="Record Details" titleIcon={FileText}>
            <div className="space-y-2.5 text-xs">
              {fields.map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4 py-1.5 border-b border-[#E5E1D8] last:border-0">
                  <span className="text-[#4A5568] shrink-0">{label}</span>
                  <span className="font-medium text-[#0F1B2D] text-right">{value || '—'}</span>
                </div>
              ))}
            </div>
            {kind === 'dpia' && (rec.summary || rec.conditions) && (
              <div className="mt-4 space-y-3 text-xs">
                {rec.summary && (
                  <div>
                    <span className="text-[#A0A7B4] block text-[11px] mb-1 font-semibold uppercase tracking-wider">Assessment summary</span>
                    <p className="p-3 rounded-lg border border-[#E5E1D8] bg-white text-[#0F1B2D] leading-relaxed whitespace-pre-wrap">{rec.summary}</p>
                  </div>
                )}
                {rec.conditions && (
                  <div>
                    <span className="text-[#A0A7B4] block text-[11px] mb-1 font-semibold uppercase tracking-wider">Conditions</span>
                    <p className="p-3 rounded-lg border border-[#E5E1D8] bg-white text-[#0F1B2D] leading-relaxed whitespace-pre-wrap">{rec.conditions}</p>
                  </div>
                )}
              </div>
            )}
          </Card>

          <Card title="Change History" titleIcon={Clock}>
            {rec.history.length === 0 ? (
              <p className="text-xs text-[#718096]">No recorded changes.</p>
            ) : (
              <ul className="space-y-3 text-xs">
                {rec.history.map((h) => (
                  <li key={h.id} className="border-b border-[#E5E1D8]/60 pb-2.5 last:border-0">
                    <div className="flex justify-between gap-2">
                      <span className="font-semibold text-[#0F1B2D] capitalize">
                        {String(h.action || '').split('.').pop().replace(/_/g, ' ')}
                      </span>
                      <span className="text-[11px] text-[#A0A7B4] shrink-0">{fmtDateTime(h.created_at)}</span>
                    </div>
                    <span className="text-[11px] text-[#718096] block">
                      {h.actor?.display_name || 'System'}
                      {h.reason ? ` — ${h.reason}` : ''}
                    </span>
                    {changedText(h) && <span className="text-[11px] text-[#4A5568] block mt-0.5">{changedText(h)}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Auditor Quick Summary" titleIcon={Info}>
            <div className="space-y-3 text-xs">
              <div className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">Record reference:</span>
                <span className="font-mono font-bold text-[#0F1B2D]">{ref}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">Status:</span>
                <span className="font-medium text-[#0F1B2D] capitalize">{statusText}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">Created:</span>
                <span className="font-medium text-[#0F1B2D]">{fmtDateTime(rec.created_at)}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">Last changed:</span>
                <span className="font-medium text-[#0F1B2D]">{fmtDateTime(rec.updated_at)}</span>
              </div>
            </div>
            <div className="mt-4 pt-3 border-t border-[#E5E1D8] space-y-2">
              <Link
                href={backHref}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F1B2D] text-white hover:bg-[#1A2B42] text-xs font-semibold transition text-center shadow-xs"
              >
                <span>Return to Compliance Board →</span>
              </Link>
            </div>
          </Card>
        </div>
      </div>
    </AdminShell>
  );
}

/** Field changes in one audit row, e.g. "status: active → retired". */
function changedText(h) {
  const before = h.before || {};
  const after = h.after || {};
  if (!h.before) return '';
  const keys = Object.keys(after).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(before[k]));
  return keys
    .slice(0, 3)
    .map((k) => `${k.replace(/_id$/, '').replace(/_/g, ' ')}: ${shortVal(before[k])} → ${shortVal(after[k])}`)
    .join(' · ');
}

function shortVal(v) {
  if (v === null || v === undefined || v === '') return '—';
  const text = typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v) ? v.slice(0, 8) : String(v).replace(/_/g, ' ');
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
}

/**
 * Step 15k: compliance-area dossiers (owners, evidence, review history) are
 * not tracked yet, so this says so instead of showing a made-up record.
 */
function AreaDossierNotTracked({ params }) {
  const area = decodeURIComponent(params?.id || '');
  return (
    <AdminShell active="Compliance">
      <div className="flex items-center gap-3 mb-6">
        <Link
          href="/admin/compliance"
          className="p-2 rounded-lg border border-[#E5E1D8] bg-white text-[#4A5568] hover:text-[#0F1B2D] transition shrink-0"
          title="Back to Compliance"
        >
          <ArrowLeft size={16} />
        </Link>
        <span className="font-mono text-xs font-bold text-[#B8955A] uppercase break-all">{area || 'compliance'}</span>
      </div>
      <EmptyBlock
        title="Compliance-area dossiers are not tracked yet"
        hint="There is no record of compliance areas, owners or evidence reviews yet. Processing records, vendors and DPIAs open from their register tabs."
      >
        <Link href="/admin/compliance" className="text-xs font-semibold text-[#B8955A] hover:underline">
          Back to Compliance
        </Link>
      </EmptyBlock>
    </AdminShell>
  );
}
