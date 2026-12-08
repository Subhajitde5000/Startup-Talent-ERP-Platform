'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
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
  Icon,
  PageHeader,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ReasonDrawer, type ReasonSubmitValues } from '@/components/ui/ReasonDrawer';
import {
  OpportunityFields,
  STATUS_MOVES,
  changedFields,
  errorsByField,
  formFromOpportunity,
  stagesLabel,
  statusChoices,
  statusLabel,
  verificationLabel,
  type OpportunityDetail,
  type OpportunityFormState,
  type OpportunityUpdateBody,
} from '@/components/ui/OpportunityFields';
import { fmtDateTime, label } from '../../users/format';
import { AdminOpportunityDetailSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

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

function OpportunityEditorView() {
  const params = useParams<{ id: string }>();
  const oppId = params?.id ?? '';
  const router = useRouter();

  const adminAuth = useAdminAuth() as unknown as {
    hasPermission?: (perm: string) => boolean;
  } | null;
  const canEdit = adminAuth?.hasPermission?.('opportunities.edit') ?? false;
  const canPublish = adminAuth?.hasPermission?.('opportunities.publish') ?? false;
  const { toast } = useToast();

  const [reload, setReload] = useState(0);
  const [state, setState] = useState<{ opp: OpportunityDetail | null; loading: boolean; error: string }>({
    opp: null,
    loading: true,
    error: '',
  });
  const [form, setForm] = useState<OpportunityFormState>(() => formFromOpportunity(null));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!oppId) return undefined;
    const controller = new AbortController();
    setState((s) => ({ opp: s.opp, loading: true, error: '' }));
    api.admin.opportunities
      .get(oppId, controller.signal)
      .then((opp) => {
        setState({ opp, loading: false, error: '' });
        setForm(formFromOpportunity(opp));
      })
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setState({
            opp: null,
            loading: false,
            error: err instanceof ApiError ? err.message : 'Could not load this opportunity.',
          });
        }
      });
    return () => controller.abort();
  }, [oppId, reload]);

  const refresh = useCallback(() => setReload((k) => k + 1), []);
  const opp = state.opp;

  if (state.loading && !opp) {
    return <AdminOpportunityDetailSkeletonContent />;
  }

  if (state.error || !opp) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Ecosystem & Grants' },
            { label: 'Opportunities', href: '/admin/opportunities' },
            { label: 'Opportunity' },
          ]}
          title="Opportunity"
          actions={
            <Link href="/admin/opportunities" style={{ textDecoration: 'none' }}>
              <Button variant="light">Back to Directory</Button>
            </Link>
          }
        />
        <Banner action={<Button variant="sm" onClick={refresh}>Retry</Button>}>
          <strong>Could not load this opportunity:</strong> {state.error || 'Not found.'}
        </Banner>
      </div>
    );
  }

  const editable =
    canEdit && opp.status !== 'archived' && (canPublish || ['draft', 'under_review'].includes(opp.status));

  const handleSave = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!editable) return;
    if (!Object.keys(changedFields(form, opp)).length) {
      toast({ title: 'Nothing has changed' });
      return;
    }
    const missing: Record<string, string> = {};
    if (!form.name.trim()) missing.name = 'Give the programme a name.';
    if (!form.support_summary.trim()) missing.support_summary = 'Describe the grant value or support.';
    if (!form.stages.length) missing.stages = 'Pick at least one stage.';
    setErrors(missing);
    if (Object.keys(missing).length) return;
    setConfirming(true);
  };

  const save = async ({ reason }: ReasonSubmitValues) => {
    try {
      const updated = await api.admin.opportunities.update(opp.id, {
        reason,
        ...changedFields(form, opp),
      } as OpportunityUpdateBody);
      setConfirming(false);
      setErrors({});
      setState({ opp: updated, loading: false, error: '' });
      setForm(formFromOpportunity(updated));
      toast({
        title: `Opportunity ${updated.reference} saved`,
        description: `Status: ${statusLabel(updated.status)}.`,
      });
    } catch (err) {
      const onForm = errorsByField(apiFieldErrors(err));
      if (Object.keys(onForm).length) {
        setErrors(onForm);
        setConfirming(false);
        return;
      }
      throw err;
    }
  };

  const readOnlyNote = !canEdit
    ? 'Read-only: your level can view listings but not change them.'
    : opp.status === 'archived'
      ? 'Archived listings are final and cannot be changed.'
      : !editable
        ? 'Only a manager can change a live or paused listing.'
        : '';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Ecosystem & Grants' },
          { label: 'Opportunities', href: '/admin/opportunities' },
          { label: opp.reference },
        ]}
        title={`${editable ? 'Edit' : 'View'} Grant / Program: ${opp.name}`}
        subtitle={`${opp.reference} · ${verificationLabel(opp.verification_source)} · ${statusLabel(opp.status)}${opp.is_expired ? ' (deadline passed)' : ''}`}
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link href="/admin/opportunities" style={{ textDecoration: 'none' }}>
              <Button variant="light">Back to Directory</Button>
            </Link>
            {opp.url && (
              <a href={opp.url} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>
                <Button variant="light">
                  Visit Portal
                  <Icon name="openElsewhere" size={15} />
                </Button>
              </a>
            )}
            {editable && (
              <Button variant="primary" onClick={() => handleSave()}>
                <Icon name="done" size={16} />
                Save Changes
              </Button>
            )}
          </div>
        }
      />

      <div className="fm-row">
        <Card style={{ flex: '2 1 460px', minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
            <Icon name="hires" size={18} />
            <div style={{ fontSize: 16, fontWeight: 700 }}>Grant &amp; Program Configuration</div>
          </div>

          <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {readOnlyNote && <Banner>{readOnlyNote}</Banner>}

            <OpportunityFields
              idPrefix="opp"
              form={form}
              setForm={setForm}
              errors={errors}
              disabled={!editable}
              descriptionRows={4}
              statusOptions={statusChoices({
                current: opp.status,
                isManager: canPublish,
                moves: STATUS_MOVES,
              })}
            />

            {editable && (
              <div style={{ display: 'flex', gap: 8, paddingTop: 12, borderTop: '1px solid var(--fm-track)' }}>
                <Button type="submit" variant="primary" style={{ flex: 1 }}>
                  Save Changes
                </Button>
                <Button variant="light" onClick={() => router.push('/admin/opportunities')} style={{ flex: 1 }}>
                  Cancel
                </Button>
              </div>
            )}
          </form>
        </Card>

        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="hero">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <span style={{ fontSize: 12, opacity: 0.78, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                Traffic &amp; Stage Targeting
              </span>
              <Badge variant={opp.status === 'active' ? 'soft' : 'warn'}>{statusLabel(opp.status)}</Badge>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: 8, borderBottom: '1px solid rgba(255,255,255,0.12)' }}>
                <span style={{ opacity: 0.8 }}>Total Referrals</span>
                <strong>—</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: 8, borderBottom: '1px solid rgba(255,255,255,0.12)' }}>
                <span style={{ opacity: 0.8 }}>Link Health</span>
                <span>Not checked</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: 8, borderBottom: '1px solid rgba(255,255,255,0.12)' }}>
                <span style={{ opacity: 0.8 }}>Scam Verification</span>
                <span>Not tracked</span>
              </div>
              <div>
                <div style={{ fontSize: 11, opacity: 0.75, marginBottom: 4 }}>Accepted Startup Stages</div>
                <div style={{ fontWeight: 600 }}>{stagesLabel(opp.stages)}</div>
              </div>
              <div style={{ fontSize: 11, opacity: 0.75, marginTop: 4 }}>
                Startups cannot apply through the platform yet, so there are no referrals or link checks to show.
              </div>
            </div>
          </Card>

          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <Icon name="runway" size={18} />
              <div style={{ fontSize: 16, fontWeight: 700 }}>Change History</div>
            </div>

            {opp.history?.length ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {opp.history.map((h) => (
                  <div key={h.id} style={{ paddingBottom: 10, borderBottom: '1px solid var(--fm-track)', fontSize: 13 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontWeight: 600 }}>{label(h.action.replace('opportunity.', ''))}</span>
                      <span style={{ fontSize: 11, color: 'var(--fm-muted)', flexShrink: 0 }}>
                        {fmtDateTime(h.created_at)}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                      {h.actor?.display_name ?? 'System'}
                      {h.reason ? ` — ${h.reason}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState icon="activity" title="No recorded changes" description="Updates to this opportunity appear here." />
            )}
          </Card>
        </div>
      </div>

      <ReasonDrawer
        open={confirming}
        title={`Save changes to ${opp.reference}?`}
        description={`Changed: ${Object.keys(changedFields(form, opp)).map(label).join(', ')}.`}
        confirmLabel="Save changes"
        messageLabel="Audit Reason"
        messageRequired
        onSubmit={save}
        onClose={() => setConfirming(false)}
      />
    </div>
  );
}

export default function AdminOpportunityDetailPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminOpportunityDetailSkeletonContent />}>
            <OpportunityEditorView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
