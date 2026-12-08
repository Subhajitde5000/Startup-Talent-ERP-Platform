'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import RoleGuard from '@/components/role-guard';
import { api, ApiError } from '@/lib/api/client';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  ToastProvider,
} from '@/components/ui/index';
import { fmtDate, fmtDateTime } from '../../users/format';
import { AdminComplianceDetailSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type ProcessingDetail = Awaited<ReturnType<typeof api.admin.compliance.getProcessing>>;
type VendorDetail = Awaited<ReturnType<typeof api.admin.compliance.getVendor>>;
type DpiaDetail = Awaited<ReturnType<typeof api.admin.compliance.getDpia>>;
type RecordKind = 'processing' | 'vendor' | 'dpia';
type AnyRecord = ProcessingDetail | VendorDetail | DpiaDetail;
type HistoryRow = AnyRecord['history'][number];

const RECORD_KIND: Record<RecordKind, { label: string; prefix: string; tab: string }> = {
  processing: { label: 'Processing record', prefix: 'ROPA', tab: 'processing-records' },
  vendor: { label: 'Vendor', prefix: 'VND', tab: 'vendors-and-transfers' },
  dpia: { label: 'DPIA', prefix: 'DPIA', tab: 'risk-and-dpias' },
};

const LEGAL_BASIS_LABEL: Record<string, string> = {
  consent: 'Consent',
  contract: 'Contract',
  legal_obligation: 'Legal obligation',
  legitimate_interest: 'Legitimate interest',
  vital_interest: 'Vital interest',
  public_task: 'Public task',
};

const DPIA_STATUS_LABEL: Record<string, string> = {
  draft: 'Draft',
  in_review: 'In review',
  approved: 'Approved',
  approved_with_conditions: 'Approved with conditions',
  rejected: 'Rejected',
};

const recordRef = (kind: RecordKind, id: string) =>
  id ? `${RECORD_KIND[kind]?.prefix || 'REC'}-${String(id).slice(0, 8).toUpperCase()}` : '—';

const dpiaStatusLabel = (s: string | null | undefined) =>
  (s && DPIA_STATUS_LABEL[s]) || (s ? String(s).replace(/_/g, ' ') : '—');

const fmtDay = (value: string | null | undefined) =>
  value
    ? new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' })
    : '';

function termsText(v: { terms_state?: string | null; terms_expires_on?: string | null }): string {
  const until = fmtDay(v.terms_expires_on);
  switch (v.terms_state) {
    case 'current':
      return until ? `Current (until ${until})` : 'Current';
    case 'expiring':
      return `Expiring ${until}`;
    case 'expired':
      return `Expired ${until}`;
    default:
      return 'No terms on record';
  }
}

function statusBadgeVariant(s: string | null | undefined): 'warn' | 'soft' | 'neutral' {
  if (!s) return 'neutral';
  if (s === 'critical' || s === 'high' || s === 'rejected' || s === 'expired') return 'warn';
  if (s === 'active' || s === 'approved' || s === 'current') return 'soft';
  return 'neutral';
}

function shortVal(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  const text =
    typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v)
      ? v.slice(0, 8)
      : String(v).replace(/_/g, ' ');
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
}

function changedText(h: HistoryRow): string {
  const before = (h.before ?? {}) as Record<string, unknown>;
  const after = (h.after ?? {}) as Record<string, unknown>;
  if (!h.before) return '';
  const keys = Object.keys(after).filter(
    (k) => JSON.stringify(after[k]) !== JSON.stringify(before[k])
  );
  return keys
    .slice(0, 3)
    .map((k) => `${k.replace(/_id$/, '').replace(/_/g, ' ')}: ${shortVal(before[k])} → ${shortVal(after[k])}`)
    .join(' · ');
}

const LOADERS: Record<RecordKind, (id: string, signal: AbortSignal) => Promise<AnyRecord>> = {
  processing: (id, signal) => api.admin.compliance.getProcessing(id, signal),
  vendor: (id, signal) => api.admin.compliance.getVendor(id, signal),
  dpia: (id, signal) => api.admin.compliance.getDpia(id, signal),
};

function RegisterRecordView({ kind, id }: { kind: RecordKind; id: string }) {
  const [rec, setRec] = useState<AnyRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const meta = RECORD_KIND[kind];
  const ref = recordRef(kind, id);
  const backHref = `/admin/compliance?tab=${meta.tab}`;

  useEffect(() => {
    if (!id) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setRec(null);
    LOADERS[kind](id, controller.signal)
      .then(setRec)
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          const status = (err as { status?: number })?.status;
          setError(
            status === 404 || status === 422
              ? `This ${meta.label.toLowerCase()} does not exist.`
              : err instanceof ApiError
                ? err.message
                : 'Could not load this record.'
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [kind, id, meta.label, reloadKey]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  if (loading && !rec) {
    return <AdminComplianceDetailSkeletonContent />;
  }

  if (error || !rec) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Governance & Compliance', href: backHref },
            { label: ref },
          ]}
          title={meta.label}
          actions={
            <Link href={backHref} style={{ textDecoration: 'none' }}>
              <Button variant="light">Back to Compliance</Button>
            </Link>
          }
        />
        <Banner
          action={
            <Button variant="sm" onClick={reload}>
              Retry
            </Button>
          }
        >
          <strong>Could not load this record:</strong> {error || 'Record unavailable.'}
        </Banner>
      </div>
    );
  }

  const title =
    kind === 'processing'
      ? (rec as ProcessingDetail).activity
      : kind === 'vendor'
        ? (rec as VendorDetail).vendor
        : (rec as DpiaDetail).system_name;

  const statusText =
    kind === 'dpia' ? dpiaStatusLabel(rec.status) : String(rec.status).replace(/_/g, ' ');

  const fields: Array<[string, React.ReactNode]> =
    kind === 'processing'
      ? (() => {
          const p = rec as ProcessingDetail;
          return [
            ['Purpose', p.purpose || '—'],
            ['Legal basis', LEGAL_BASIS_LABEL[p.legal_basis] || p.legal_basis],
            ['Data subjects', p.subject_types || '—'],
            ['Recipients', p.recipients || '—'],
            ['Retention', p.retention || '—'],
            ['Region', p.region || '—'],
          ];
        })()
      : kind === 'vendor'
        ? (() => {
            const v = rec as VendorDetail;
            return [
              ['Service', v.service || '—'],
              ['Region', v.region || '—'],
              ['Data-processing terms', v.terms || '—'],
              ['Terms status', termsText(v)],
              [
                'Risk tier',
                v.risk_tier ? (
                  <Badge variant={statusBadgeVariant(v.risk_tier)}>{v.risk_tier}</Badge>
                ) : (
                  '—'
                ),
              ],
            ];
          })()
        : (() => {
            const d = rec as DpiaDetail;
            return [
              [
                'Inherent risk',
                d.risk_level ? (
                  <Badge variant={statusBadgeVariant(d.risk_level)}>{d.risk_level}</Badge>
                ) : (
                  '—'
                ),
              ],
              [
                'Residual risk',
                d.residual_risk ? (
                  <Badge variant={statusBadgeVariant(d.residual_risk)}>{d.residual_risk}</Badge>
                ) : (
                  '—'
                ),
              ],
              ['Reviewing officer', d.reviewer?.display_name || 'Not assigned'],
              ['Author', d.created_by?.display_name || '—'],
              ['Decided', d.decided_at ? fmtDateTime(d.decided_at) : 'Not decided'],
              [
                'Next review',
                `${fmtDate(d.next_review_on)}${d.review_overdue ? ' (overdue)' : ''}`,
              ],
            ];
          })();

  const dpiaRec = kind === 'dpia' ? (rec as DpiaDetail) : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Governance & Compliance', href: backHref },
          { label: meta.label },
          { label: ref },
        ]}
        title={title}
        subtitle={`${ref} · ${meta.label} · ${statusText}`}
        actions={
          <Link href={backHref} style={{ textDecoration: 'none' }}>
            <Button variant="primary">
              Return to Compliance Board
              <Icon name="next" size={16} />
            </Button>
          </Link>
        }
      />

      <div className="fm-row">
        <div style={{ flex: '2 1 460px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="hero">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
              <div>
                <div style={{ fontSize: 12, opacity: 0.75, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  Record Details
                </div>
                <div style={{ fontSize: 18, fontWeight: 700, marginTop: 2 }}>{ref}</div>
              </div>
              <Badge variant={statusBadgeVariant(rec.status)}>{statusText}</Badge>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
              {fields.map(([fieldLabel, value], idx) => (
                <div
                  key={fieldLabel}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 12,
                    paddingBottom: idx === fields.length - 1 ? 0 : 10,
                    borderBottom: idx === fields.length - 1 ? 'none' : '1px solid rgba(255,255,255,0.12)',
                  }}
                >
                  <span style={{ opacity: 0.78, flexShrink: 0 }}>{fieldLabel}</span>
                  <span style={{ fontWeight: 600, textAlign: 'right' }}>{value}</span>
                </div>
              ))}
            </div>

            {dpiaRec && (dpiaRec.summary || dpiaRec.conditions) && (
              <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                {dpiaRec.summary && (
                  <div style={{ padding: 12, borderRadius: 'var(--fm-r-md)', background: 'rgba(255,255,255,0.08)', fontSize: 13 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, opacity: 0.75, marginBottom: 4 }}>
                      ASSESSMENT SUMMARY
                    </div>
                    <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{dpiaRec.summary}</div>
                  </div>
                )}
                {dpiaRec.conditions && (
                  <div style={{ padding: 12, borderRadius: 'var(--fm-r-md)', background: 'rgba(255,255,255,0.08)', fontSize: 13 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, opacity: 0.75, marginBottom: 4 }}>
                      CONDITIONS
                    </div>
                    <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{dpiaRec.conditions}</div>
                  </div>
                )}
              </div>
            )}
          </Card>

          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <Icon name="runway" size={18} />
              <div style={{ fontSize: 16, fontWeight: 700 }}>Change History</div>
            </div>

            {rec.history.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--fm-muted)' }}>No recorded changes.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {rec.history.map((h) => (
                  <div
                    key={h.id}
                    style={{
                      paddingBottom: 10,
                      borderBottom: '1px solid var(--fm-track)',
                      fontSize: 13,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontWeight: 600, textTransform: 'capitalize' }}>
                        {String(h.action || '').split('.').pop()?.replace(/_/g, ' ') || 'Updated'}
                      </span>
                      <span style={{ fontSize: 11, color: 'var(--fm-muted)', flexShrink: 0 }}>
                        {fmtDateTime(h.created_at)}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                      {h.actor?.display_name || 'System'}
                      {h.reason ? ` — ${h.reason}` : ''}
                    </div>
                    {changedText(h) && (
                      <div style={{ fontSize: 12, color: 'var(--fm-ink)', marginTop: 4 }}>
                        {changedText(h)}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <Card style={{ flex: '1 1 280px', minWidth: 0, alignSelf: 'flex-start' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <Icon name="info" size={18} />
            <div style={{ fontSize: 16, fontWeight: 700 }}>Auditor Quick Summary</div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: 8, borderBottom: '1px solid var(--fm-track)' }}>
              <span style={{ color: 'var(--fm-muted)' }}>Record reference</span>
              <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{ref}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: 8, borderBottom: '1px solid var(--fm-track)' }}>
              <span style={{ color: 'var(--fm-muted)' }}>Status</span>
              <span style={{ fontWeight: 600, textTransform: 'capitalize' }}>{statusText}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: 8, borderBottom: '1px solid var(--fm-track)' }}>
              <span style={{ color: 'var(--fm-muted)' }}>Created</span>
              <span style={{ fontWeight: 500 }}>{fmtDateTime(rec.created_at)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--fm-muted)' }}>Last changed</span>
              <span style={{ fontWeight: 500 }}>{fmtDateTime(rec.updated_at)}</span>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}

function ComplianceDetailRouter() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const id = params?.id ?? '';
  const rawKind = searchParams?.get('kind') ?? '';

  if (rawKind === 'processing' || rawKind === 'vendor' || rawKind === 'dpia') {
    return <RegisterRecordView kind={rawKind} id={id} />;
  }

  const area = decodeURIComponent(id || '');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Governance & Compliance', href: '/admin/compliance' },
          { label: area || 'Compliance' },
        ]}
        title={area || 'Compliance Area'}
        actions={
          <Link href="/admin/compliance" style={{ textDecoration: 'none' }}>
            <Button variant="light">Back to Compliance</Button>
          </Link>
        }
      />
      <Card>
        <EmptyState
          icon="policies"
          title="Compliance-area dossiers are not tracked yet"
          description="There is no record of compliance areas, owners, or evidence reviews yet. Processing records, vendors, and DPIAs open from their register tabs."
          actionLabel="Back to Compliance"
          actionHref="/admin/compliance"
        />
      </Card>
    </div>
  );
}

export default function AdminComplianceDetailPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminComplianceDetailSkeletonContent />}>
            <ComplianceDetailRouter />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
