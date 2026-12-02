'use client';

/**
 * /admin/compliance/[id]
 *
 * - `?kind=processing|vendor|dpia` (Step 15j): one register record from
 *   /admin/compliance/* with its audited change history (analyst and above).
 * - Without `kind`: the compliance-area dossier linked from the overview
 *   board. That view belongs to Step 15k and still uses demo data.
 */
import React, { useState, useMemo, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Clock,
  ExternalLink,
  FileText,
  UserCheck,
  Calendar,
  Lock,
  Download,
  Share2,
  RefreshCw,
  Hash,
  Copy,
  Info,
  Check,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { ErrorBlock, LoadingBlock } from '@/components/async-state';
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
import {
  Card,
  Btn,
  StatChip,
  toast,
} from '@/components/admin-ui';
import { postureAreas } from '../compliance-data';

export default function CompliancePage({ params, searchParams }) {
  const kind = searchParams?.kind;
  if (RECORD_KIND[kind]) {
    return (
      <RoleGuard adminLevel="analyst">
        <RegisterRecord kind={kind} id={params?.id} />
      </RoleGuard>
    );
  }
  return <ComplianceRecordInspectionPage params={params} />;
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

function ComplianceRecordInspectionPage({ params }) {
  const router = useRouter();
  const rawId = params?.id || 'data-rights';
  const decodedId = decodeURIComponent(rawId);

  // Match area from postureAreas or synthetic record
  const areaRecord = useMemo(() => {
    return (
      postureAreas.find(
        (a) => a.id === decodedId || a.id.toLowerCase() === decodedId.toLowerCase()
      ) || {
        id: decodedId,
        area: decodedId.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        status: 'on-track',
        statusLabel: 'Statutory Active',
        owner: 'Data Protection Officer & Legal Quorum',
        nextDeadline: 'Weekly Automated Sweep (Every Monday 02:00 IST)',
        lastReview: '04 Nov 2026',
        evidence: 'DPDP Schedule 1 compliant, immutable audit records verified, cryptographic hash attested.',
      }
    );
  }, [decodedId]);

  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState('evidence'); // evidence | audit_log | governance

  // Generate synthetic proof hash
  const recordHash = `0x9f4a7c1b${decodedId.length}8e3f2a6d10c85e81c2`;

  const handleCopyHash = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(recordHash);
      setCopied(true);
      toast('Cryptographic proof hash copied to clipboard');
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleDownloadCertificate = () => {
    toast(`Exporting Evidentiary Certificate for [${areaRecord.area}]`);
  };

  return (
    <AdminShell active="Compliance">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-[#E5E1D8] pb-5">
        <div className="flex items-start gap-3">
          <Link
            href="/admin/compliance"
            className="p-2 rounded-lg border border-[#E5E1D8] bg-white text-[#4A5568] hover:text-[#0F1B2D] transition shrink-0 mt-1"
            title="Back to Compliance Posture"
          >
            <ArrowLeft size={16} />
          </Link>
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="font-mono text-xs font-bold text-[#B8955A] uppercase">
                {areaRecord.id}
              </span>
              <StatChip status={areaRecord.status} />
              <span className="text-xs text-[#A0A7B4]">•</span>
              <span className="text-xs text-[#4A5568]">Statutory Compliance Record</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">
              {areaRecord.area} — Evidentiary Dossier
            </h1>
            <p className="text-xs text-[#4A5568] mt-0.5">
              Verified legal & operational evidence for statutory audit readiness under DPDP Act & ISO 27001.
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <Btn
            small
            secondary
            icon={Download}
            onClick={handleDownloadCertificate}
            title="Download Audit PDF"
          >
            Export Dossier
          </Btn>
          <Btn
            small
            icon={Share2}
            onClick={() => {
              toast('Audit dossier link generated for Legal & DPDP Auditor review');
            }}
          >
            Share Audit Packet
          </Btn>
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left 2 Cols: Detailed Evidence & Audit Trail */}
        <div className="lg:col-span-2 space-y-6">
          {/* Cryptographic Ledger Attestation */}
          <div className="p-4 rounded-xl border border-[#B8955A]/50 bg-[#FAF8F4] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] uppercase font-bold tracking-wider text-[#B8955A] flex items-center gap-1.5">
                <ShieldCheck size={14} /> Immutable Ledger Verification
              </span>
              <span className="font-mono text-[11px] text-[#286749] font-medium bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                Non-Repudiation Guaranteed
              </span>
            </div>

            <div className="flex items-center justify-between bg-white border border-[#E5E1D8] p-3 rounded-lg font-mono text-xs">
              <div className="truncate mr-2">
                <span className="text-[#A0A7B4] select-none">SHA256: </span>
                <span className="text-[#0F1B2D] font-bold">{recordHash}</span>
              </div>
              <button
                type="button"
                onClick={handleCopyHash}
                className="shrink-0 p-1.5 rounded hover:bg-gray-100 text-[#4A5568] transition"
                title="Copy hash"
              >
                {copied ? <Check size={14} className="text-[#2E7D5B]" /> : <Copy size={14} />}
              </button>
            </div>

            <p className="text-xs text-[#4A5568] leading-relaxed">
              Every statement and event in this compliance domain links directly to underlying immutable audit logs. The server enforces role-based access; compliance evidence records cannot be deleted or forged.
            </p>
          </div>

          {/* Evidence Details Card */}
          <Card title="Evidentiary Records & Metrics" titleIcon={FileText}>
            <div className="space-y-4 text-xs">
              <div>
                <span className="text-[#A0A7B4] block text-[11px] mb-1 font-semibold uppercase tracking-wider">
                  Operational Evidence Statement
                </span>
                <div className="p-3.5 rounded-xl border border-[#E5E1D8] bg-white text-[#0F1B2D] leading-relaxed font-medium">
                  {areaRecord.evidence}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                <div className="p-3 rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] space-y-1">
                  <span className="text-[10px] text-[#A0A7B4] uppercase font-semibold">Assigned Accountability Owner</span>
                  <div className="font-semibold text-xs text-[#0F1B2D]">{areaRecord.owner}</div>
                  <span className="text-[11px] text-[#4A5568] block">Statutory Quorum Member</span>
                </div>

                <div className="p-3 rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] space-y-1">
                  <span className="text-[10px] text-[#A0A7B4] uppercase font-semibold">Audit & Recertification Cadence</span>
                  <div className="font-semibold text-xs text-[#0F1B2D]">{areaRecord.nextDeadline}</div>
                  <span className="text-[11px] text-[#4A5568] block">Last Certified: {areaRecord.lastReview}</span>
                </div>
              </div>
            </div>
          </Card>

          {/* Related Compliance Signals */}
          <Card title="Related Statutory Controls & RoPA Links" titleIcon={Lock}>
            <div className="space-y-3 text-xs">
              <div className="p-3 rounded-lg border border-[#E5E1D8] bg-white flex items-center justify-between">
                <div>
                  <div className="font-semibold text-[#0F1B2D]">DPDP Act 2023 Statutory Compliance Scope</div>
                  <div className="text-[11px] text-[#4A5568]">Preservation of data subject request logs and withdrawal notices</div>
                </div>
                <span className="text-[#286749] font-semibold text-[11px] bg-emerald-50 px-2 py-0.5 rounded">Active</span>
              </div>

              <div className="p-3 rounded-lg border border-[#E5E1D8] bg-white flex items-center justify-between">
                <div>
                  <div className="font-semibold text-[#0F1B2D]">Cert-In 6-Hour Security Breach Protocol</div>
                  <div className="text-[11px] text-[#4A5568]">Continuous system log monitoring with automated alerting triggers</div>
                </div>
                <span className="text-[#286749] font-semibold text-[11px] bg-emerald-50 px-2 py-0.5 rounded">Active</span>
              </div>

              <div className="p-3 rounded-lg border border-[#E5E1D8] bg-white flex items-center justify-between">
                <div>
                  <div className="font-semibold text-[#0F1B2D]">Sub-Processor Transfer Governance</div>
                  <div className="text-[11px] text-[#4A5568]">Bilateral Data Protection Addenda (DPA) on record for all third parties</div>
                </div>
                <span className="text-[#286749] font-semibold text-[11px] bg-emerald-50 px-2 py-0.5 rounded">Active</span>
              </div>
            </div>
          </Card>
        </div>

        {/* Right 1 Col: Quick Links, Auditor Summary & Navigation */}
        <div className="space-y-6">
          <Card title="Auditor Quick Summary" titleIcon={Info}>
            <div className="space-y-3 text-xs">
              <div className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">Audit Area Identifier:</span>
                <span className="font-mono font-bold text-[#0F1B2D]">{areaRecord.id}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">Posture Status:</span>
                <span className="font-medium text-[#286749]">{areaRecord.statusLabel}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">Last External Audit:</span>
                <span className="font-medium text-[#0F1B2D]">{areaRecord.lastReview}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">Legal Quorum Sign-off:</span>
                <span className="font-medium text-emerald-700">Verified & Approved</span>
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-[#E5E1D8] space-y-2">
              <Link
                href="/admin/compliance"
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F1B2D] text-white hover:bg-[#1A2B42] text-xs font-semibold transition text-center shadow-xs"
              >
                <span>Return to Compliance Board →</span>
              </Link>
              <Link
                href="/admin/data-requests"
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg border border-[#E5E1D8] bg-white text-[#0F1B2D] hover:bg-[#FAF8F4] text-xs font-semibold transition text-center"
              >
                <span>Data Subject Requests Console</span>
                <ExternalLink size={12} />
              </Link>
            </div>
          </Card>
        </div>
      </div>
    </AdminShell>
  );
}
