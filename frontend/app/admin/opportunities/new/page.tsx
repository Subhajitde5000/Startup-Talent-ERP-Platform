'use client';

import React, { Suspense, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import RoleGuard from '@/components/role-guard';
import { useAdminAuth } from '@/lib/auth-context';
import { ApiError } from '@/lib/api/client';
import {
  AppShell,
  Badge,
  Button,
  Card,
  ChecklistRow,
  Icon,
  PageHeader,
  ProgressBar,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ReasonDrawer, type ReasonSubmitValues } from '@/components/ui/ReasonDrawer';
import {
  OpportunityFields,
  STATUS_MOVES,
  categoryLabel,
  createOpportunity,
  errorsByField,
  fmtDeadline,
  formFromOpportunity,
  stagesLabel,
  statusChoices,
  statusLabel,
  verificationLabel,
  type OpportunityFormState,
} from '@/components/ui/OpportunityFields';
import { AdminNewOpportunitySkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

const SUBMIT_LABEL: Record<string, string> = {
  draft: 'Save Draft',
  under_review: 'Submit for Review',
  active: 'Publish Opportunity',
};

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

function NewOpportunityView() {
  const router = useRouter();
  const adminAuth = useAdminAuth() as unknown as {
    hasPermission?: (perm: string) => boolean;
  } | null;
  const isManager = adminAuth?.hasPermission?.('opportunities.publish') ?? false;
  const { toast } = useToast();

  const emptyForm = (): OpportunityFormState => ({
    ...formFromOpportunity(null),
    status: isManager ? 'active' : 'under_review',
  });

  const [form, setForm] = useState<OpportunityFormState>(emptyForm);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState<string | null>(null);

  const handleDiscard = () => {
    setForm(emptyForm());
    setErrors({});
    toast({ title: 'Form cleared' });
  };

  const startSave = (status: string) => (e?: React.FormEvent) => {
    e?.preventDefault();
    const missing: Record<string, string> = {};
    if (!form.name.trim()) missing.name = 'Give the programme a name.';
    if (!form.support_summary.trim()) missing.support_summary = 'Describe the grant value or support.';
    if (!form.stages.length) missing.stages = 'Pick at least one stage.';
    setErrors(missing);
    if (Object.keys(missing).length) return;
    setConfirming(status);
  };

  const save = async ({ reason }: ReasonSubmitValues) => {
    if (!confirming) return;
    try {
      const saved = await createOpportunity(
        { ...form, status: confirming as OpportunityFormState['status'] },
        reason
      );
      const targetStatus = confirming;
      setConfirming(null);
      toast({
        title: 'Opportunity saved',
        description: `"${saved.name}" saved as ${statusLabel(saved.status)}.`,
      });
      router.push(targetStatus === 'draft' ? `/admin/opportunities/${saved.id}` : '/admin/opportunities');
    } catch (err) {
      const createdId = (err as { createdId?: string })?.createdId;
      if (createdId) {
        setConfirming(null);
        toast({
          title: 'Saved as draft',
          description: `Publishing failed: ${err instanceof ApiError ? err.message : 'Unknown error'}`,
          variant: 'warn',
        });
        router.push(`/admin/opportunities/${createdId}`);
        return;
      }
      const onForm = errorsByField(apiFieldErrors(err));
      if (Object.keys(onForm).length) {
        setErrors(onForm);
        setConfirming(null);
        return;
      }
      throw err;
    }
  };

  const isNameDone = Boolean(form.name.trim());
  const isProviderDone = Boolean(form.provider.trim());
  const isAmountDone = Boolean(form.support_summary.trim());
  const isUrlDone = form.url.startsWith('https://') && form.url.length > 10;
  const isDescriptionDone = form.description.trim().length > 15;

  const completionPercent = useMemo(() => {
    const checks = [isNameDone, isProviderDone, isAmountDone, isUrlDone, isDescriptionDone];
    return Math.round((checks.filter(Boolean).length / checks.length) * 100);
  }, [isNameDone, isProviderDone, isAmountDone, isUrlDone, isDescriptionDone]);

  const checklist: Array<[boolean, string]> = [
    [isNameDone, 'Program name defined'],
    [isProviderDone, 'Agency / Provider assigned'],
    [isAmountDone, 'Grant amount / terms set'],
    [isUrlDone, 'Official application portal URL (https)'],
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Ecosystem & Grants' },
          { label: 'Opportunities', href: '/admin/opportunities' },
          { label: 'New Opportunity' },
        ]}
        title="Curate New Funding Opportunity"
        subtitle="Configure non-dilutive government schemes, corporate incubators, and global seed accelerators for verified founders."
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="light" onClick={() => startSave('draft')()}>
              Save Draft
            </Button>
            <Button variant="light" onClick={handleDiscard}>
              <Icon name="delete" size={16} />
              Discard
            </Button>
            <Button variant="primary" onClick={() => startSave(form.status)()}>
              <Icon name="done" size={16} />
              {SUBMIT_LABEL[form.status] ?? 'Save'}
            </Button>
          </div>
        }
      />

      <div className="fm-row">
        <Card style={{ flex: '2 1 460px', minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
            <Icon name="hires" size={18} />
            <div style={{ fontSize: 16, fontWeight: 700 }}>Program Specifications</div>
          </div>

          <form onSubmit={startSave(form.status)} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <OpportunityFields
              form={form}
              setForm={setForm}
              errors={errors}
              descriptionRows={4}
              statusOptions={statusChoices({ current: null, isManager, moves: STATUS_MOVES })}
            />

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', paddingTop: 12, borderTop: '1px solid var(--fm-track)' }}>
              <Button type="submit" variant="primary" style={{ flex: 1 }}>
                <Icon name="done" size={16} />
                {SUBMIT_LABEL[form.status] ?? 'Save'}
              </Button>
              <Button variant="light" onClick={() => startSave('draft')()} style={{ flex: 1 }}>
                Save Draft
              </Button>
              <Button variant="light" onClick={() => router.push('/admin/opportunities')}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>

        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="hero">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <Badge variant="soft">{categoryLabel(form.category)}</Badge>
              <Badge variant="neutral">{verificationLabel(form.verification_source)}</Badge>
            </div>
            <div style={{ fontSize: 11, opacity: 0.72, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              Founder Directory Card Preview
            </div>
            <div style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>
              {form.name || 'Program Name (Draft)'}
            </div>
            <div style={{ fontSize: 12, opacity: 0.82, marginTop: 2 }}>
              {form.provider || 'Funding Agency'}
            </div>
            <p style={{ fontSize: 13, opacity: 0.88, lineHeight: 1.5, marginTop: 10 }}>
              {form.description || 'No description yet.'}
            </p>
            <div
              style={{
                marginTop: 12,
                padding: 12,
                borderRadius: 'var(--fm-r-md)',
                background: 'rgba(255,255,255,0.08)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                fontSize: 12,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ opacity: 0.78 }}>Grant Value</span>
                <strong>{form.support_summary || '—'}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ opacity: 0.78 }}>Target Stage</span>
                <span>{stagesLabel(form.stages)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ opacity: 0.78 }}>Deadline</span>
                <span style={{ fontFamily: 'monospace' }}>{fmtDeadline(form.deadline)}</span>
              </div>
            </div>
          </Card>

          <Card>
            <div style={{ marginBottom: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span style={{ fontSize: 16, fontWeight: 700 }}>Publishing Readiness</span>
                <span style={{ fontWeight: 700, fontSize: 14 }}>{completionPercent}%</span>
              </div>
              <ProgressBar value={completionPercent} />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {checklist.map(([done, text]) => (
                <ChecklistRow key={text} done={done} label={text} />
              ))}
            </div>
          </Card>
        </div>
      </div>

      <ReasonDrawer
        open={Boolean(confirming)}
        title={
          confirming === 'active'
            ? 'Publish this opportunity?'
            : confirming
              ? `Save as ${statusLabel(confirming)}?`
              : 'Save opportunity'
        }
        description={
          confirming === 'active'
            ? 'The listing is created and then made active; both steps are recorded with your reason.'
            : 'The listing is saved on the server; you can keep editing it afterwards.'
        }
        confirmLabel={confirming ? SUBMIT_LABEL[confirming] ?? 'Save' : 'Save'}
        messageLabel="Audit Reason"
        messageRequired
        onSubmit={save}
        onClose={() => setConfirming(null)}
      />
    </div>
  );
}

export default function AdminNewOpportunityPage() {
  return (
    <AdminRoleGuard adminLevel="support">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminNewOpportunitySkeletonContent />}>
            <NewOpportunityView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
