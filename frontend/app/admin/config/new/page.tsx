'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import RoleGuard from '@/components/role-guard';
import { api, ApiError } from '@/lib/api/client';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  Icon,
  PageHeader,
  ProgressBar,
  Switch,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ReasonDrawer, type ReasonSubmitValues } from '@/components/ui/ReasonDrawer';
import { AdminNewConfigSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type FlagCreateBody = Parameters<typeof api.admin.config.createFlag>[0];
type OwnerTeam = NonNullable<FlagCreateBody['owner_team']>;

const DRAFT_STORAGE_KEY = 'admin_feature_flag_draft_v1';

const OWNER_TEAMS: Array<{ value: OwnerTeam; label: string }> = [
  { value: 'product', label: 'Product Engineering' },
  { value: 'ai_quality', label: 'AI Quality & Models' },
  { value: 'trust', label: 'Trust, Safety & KYC' },
  { value: 'security', label: 'Infrastructure & Security' },
  { value: 'platform', label: 'Platform Core SRE' },
  { value: 'payments', label: 'Payments' },
  { value: 'identity', label: 'Identity' },
  { value: 'hiring', label: 'Hiring' },
  { value: 'data', label: 'Data' },
];

const TEAM_LABEL: Record<string, string> = Object.fromEntries(OWNER_TEAMS.map((t) => [t.value, t.label]));

const FORM_FIELDS: Record<string, string> = {
  key: 'key',
  name: 'name',
  owner_team: 'owner',
  rollout_pct: 'rollout',
  description: 'description',
};

interface FlagFormState {
  key: string;
  name: string;
  owner: OwnerTeam;
  rollout: number;
  enabled: boolean;
  description: string;
}

const emptyForm: FlagFormState = {
  key: '',
  name: '',
  owner: 'product',
  rollout: 50,
  enabled: true,
  description: '',
};

function restoreDraft(data: Record<string, unknown>): FlagFormState {
  const owner = String(data.owner || '').replace(/-/g, '_');
  const rollout = Number(data.rollout);
  return {
    key: String(data.key || ''),
    name: String(data.name || ''),
    owner: (TEAM_LABEL[owner] ? owner : emptyForm.owner) as OwnerTeam,
    rollout: Number.isFinite(rollout) ? Math.min(100, Math.max(0, rollout)) : emptyForm.rollout,
    enabled: data.enabled !== false,
    description: String(data.description || ''),
  };
}

const flagStatus = (form: FlagFormState): 'off' | 'on' | 'staged' =>
  !form.enabled ? 'off' : form.rollout >= 100 ? 'on' : 'staged';

const STATUS_TEXT: Record<string, string> = { off: 'Off', staged: 'Staged', on: 'On' };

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

const inputStyle: React.CSSProperties = {
  width: '100%',
  height: 40,
  padding: '0 12px',
  borderRadius: 'var(--fm-r-sm)',
  border: '1px solid var(--fm-border)',
  background: 'var(--fm-surface)',
  fontSize: 13,
  color: 'var(--fm-ink)',
};

function NewFeatureFlagView() {
  const router = useRouter();
  const { toast } = useToast();

  const [form, setForm] = useState<FlagFormState>(emptyForm);
  const [lastAutoSaved, setLastAutoSaved] = useState<string | null>(null);
  const [hasDraftNotice, setHasDraftNotice] = useState(false);
  const [draftSavedAt, setDraftSavedAt] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as { data?: Record<string, unknown>; savedAt?: string };
        if (parsed?.data && (parsed.data.name || parsed.data.key)) {
          setForm(restoreDraft(parsed.data));
          setDraftSavedAt(parsed.savedAt || 'Earlier session');
          setHasDraftNotice(true);
        }
      }
    } catch {
      // ignore storage access issues
    }
  }, []);

  const handleSaveDraft = useCallback(() => {
    const timestamp = new Date().toLocaleTimeString('en-IN', { hour12: false });
    try {
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ data: form, savedAt: timestamp }));
      setLastAutoSaved(timestamp);
      toast({ title: 'Draft saved locally', description: `Saved at ${timestamp}.` });
    } catch {
      toast({ title: 'Failed to save draft', variant: 'warn' });
    }
  }, [form, toast]);

  useEffect(() => {
    if (!form.name && !form.key) return;
    const interval = setInterval(() => {
      try {
        const timestamp = new Date().toLocaleTimeString('en-IN', { hour12: false });
        localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ data: form, savedAt: timestamp }));
        setLastAutoSaved(timestamp);
      } catch {
        // ignore
      }
    }, 15000);
    return () => clearInterval(interval);
  }, [form]);

  const handleClearDraft = () => {
    try {
      localStorage.removeItem(DRAFT_STORAGE_KEY);
      setForm(emptyForm);
      setHasDraftNotice(false);
      setLastAutoSaved(null);
      setErrors({});
      toast({ title: 'Draft discarded', description: 'Form reset.' });
    } catch {
      // ignore
    }
  };

  const completionPercent = useMemo(() => {
    let score = 0;
    if (form.name.trim()) score += 35;
    if (form.key.trim()) score += 35;
    if (form.description.trim()) score += 20;
    if (form.owner) score += 10;
    return score;
  }, [form]);

  const status = flagStatus(form);

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const missing: Record<string, string> = {};
    if (!form.name.trim()) missing.name = 'Give the flag a name.';
    if (!form.key.trim()) missing.key = 'Give the flag a key.';
    setErrors(missing);
    if (Object.keys(missing).length) return;
    setConfirming(true);
  };

  const create = async ({ reason }: ReasonSubmitValues) => {
    setIsSubmitting(true);
    try {
      const flag = await api.admin.config.createFlag({
        reason,
        key: form.key.trim(),
        name: form.name.trim(),
        description: form.description.trim() || null,
        status,
        rollout_pct: form.rollout,
        owner_team: form.owner,
        environments: ['production'],
      });
      try {
        localStorage.removeItem(DRAFT_STORAGE_KEY);
      } catch {
        // ignore
      }
      setConfirming(false);
      toast({
        title: `Feature flag "${flag.name}" created`,
        description: `Status: ${flag.status}.`,
      });
      router.push('/admin/config');
    } catch (err) {
      setIsSubmitting(false);
      const fields = apiFieldErrors(err);
      if ((err as { code?: string })?.code === 'KEY_TAKEN') {
        fields.key = err instanceof ApiError ? err.message : 'Flag key already exists.';
      }
      const onForm: Record<string, string> = {};
      for (const [apiField, formField] of Object.entries(FORM_FIELDS)) {
        if (fields[apiField]) onForm[formField] = fields[apiField];
      }
      if (Object.keys(onForm).length) {
        setErrors(onForm);
        setConfirming(false);
        return;
      }
      throw err;
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Infrastructure & Operations' },
          { label: 'Configuration', href: '/admin/config' },
          { label: 'New Flag' },
        ]}
        title="Create New Feature Flag & Canary Rollout"
        subtitle={`Register a dynamic configuration switch and set its rollout percentage.${lastAutoSaved ? ` Auto-saved at ${lastAutoSaved}.` : ''}`}
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link href="/admin/config" style={{ textDecoration: 'none' }}>
              <Button variant="light">Back</Button>
            </Link>
            <Button variant="light" onClick={handleSaveDraft}>
              Save Draft
            </Button>
            <Button variant="primary" onClick={() => handleSubmit()} loading={isSubmitting}>
              <Icon name="done" size={16} />
              {isSubmitting ? 'Deploying…' : 'Deploy Flag'}
            </Button>
          </div>
        }
      />

      {hasDraftNotice && (
        <Banner
          action={
            <div style={{ display: 'flex', gap: 8 }}>
              <Button variant="sm" onClick={() => setHasDraftNotice(false)}>
                Dismiss
              </Button>
              <Button variant="sm" onClick={handleClearDraft}>
                Discard Draft
              </Button>
            </div>
          }
        >
          <strong>Draft restored</strong> from {draftSavedAt}. Your unsaved modifications have been recovered.
        </Banner>
      )}

      <div className="fm-row">
        <Card style={{ flex: '2 1 460px', minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
            <Icon name="filter" size={18} />
            <div style={{ fontSize: 16, fontWeight: 700 }}>Feature Flag Configuration</div>
          </div>

          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <label htmlFor="flag-name" style={{ fontWeight: 600 }}>
                Feature Flag Display Name <span style={{ color: '#B42318' }}>*</span>
              </label>
              <input
                id="flag-name"
                type="text"
                value={form.name}
                onChange={(e) => {
                  const name = e.target.value;
                  const autoKey = name
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, '-')
                    .replace(/^-|-$/g, '');
                  setForm((prev) => ({
                    ...prev,
                    name,
                    key: prev.key === '' || prev.key === autoKey.slice(0, -1) ? autoKey : prev.key,
                  }));
                }}
                placeholder="e.g. AI Voice Interview Practice v2"
                maxLength={200}
                aria-invalid={Boolean(errors.name)}
                style={inputStyle}
                required
              />
              {errors.name && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.name}</span>}
            </div>

            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: 4 }}>
                <label htmlFor="flag-key" style={{ fontWeight: 600 }}>
                  Unique Key Identifier <span style={{ color: '#B42318' }}>*</span>
                </label>
                <input
                  id="flag-key"
                  type="text"
                  value={form.key}
                  onChange={(e) => setForm({ ...form, key: e.target.value })}
                  placeholder="ai-interview-practice-v2"
                  maxLength={63}
                  aria-invalid={Boolean(errors.key)}
                  style={{ ...inputStyle, fontFamily: 'monospace' }}
                  required
                />
                {errors.key && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.key}</span>}
                <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                  Lowercase letters, digits and hyphens; fixed after creation.
                </div>
              </div>

              <div style={{ flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: 4 }}>
                <label htmlFor="flag-owner" style={{ fontWeight: 600 }}>
                  Owner Engineering Squad
                </label>
                <select
                  id="flag-owner"
                  value={form.owner}
                  onChange={(e) => setForm({ ...form, owner: e.target.value as OwnerTeam })}
                  style={inputStyle}
                >
                  {OWNER_TEAMS.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
                {errors.owner && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.owner}</span>}
              </div>
            </div>

            <div
              style={{
                padding: 14,
                borderRadius: 'var(--fm-r-md)',
                border: '1px solid var(--fm-border)',
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div>
                  <div style={{ fontWeight: 600 }}>Initial Activation State</div>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                    Starts as <strong>{STATUS_TEXT[status]}</strong>
                    {form.enabled ? (form.rollout >= 100 ? ' (full rollout)' : ' (partial rollout)') : ''}
                  </div>
                </div>
                <Switch
                  checked={form.enabled}
                  onCheckedChange={() => setForm((prev) => ({ ...prev, enabled: !prev.enabled }))}
                  label={form.enabled ? 'Enabled' : 'Off'}
                />
              </div>

              <div style={{ borderTop: '1px solid var(--fm-track)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 600 }}>Canary Rollout Percentage</span>
                  <Badge variant="soft">{form.rollout}%</Badge>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={form.rollout}
                  aria-label="Canary rollout percentage"
                  onChange={(e) => setForm({ ...form, rollout: Number(e.target.value) })}
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--fm-muted)' }}>
                  <span>0% (Internal only)</span>
                  <span>50% (Canary)</span>
                  <span>100% (General Availability)</span>
                </div>
                {errors.rollout && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.rollout}</span>}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <label htmlFor="flag-desc" style={{ fontWeight: 600 }}>
                Description &amp; Rollout Purpose
              </label>
              <textarea
                id="flag-desc"
                rows={3}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Detail what this flag controls and fallback behavior if disabled…"
                maxLength={2000}
                aria-invalid={Boolean(errors.description)}
                style={{
                  width: '100%',
                  padding: 12,
                  borderRadius: 'var(--fm-r-sm)',
                  border: '1px solid var(--fm-border)',
                  background: 'var(--fm-surface)',
                  resize: 'vertical',
                }}
              />
              {errors.description && (
                <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.description}</span>
              )}
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', paddingTop: 10, borderTop: '1px solid var(--fm-track)' }}>
              <Button type="submit" variant="primary" loading={isSubmitting} style={{ flex: 1 }}>
                <Icon name="done" size={16} />
                {isSubmitting ? 'Deploying…' : 'Deploy Feature Flag'}
              </Button>
              <Button variant="light" onClick={handleSaveDraft} style={{ flex: 1 }}>
                Save Draft
              </Button>
              <Button variant="light" onClick={() => router.push('/admin/config')}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>

        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="hero">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <span style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 12 }}>{form.key || 'flag-key'}</span>
              <Badge variant={form.enabled ? 'soft' : 'neutral'}>{STATUS_TEXT[status].toUpperCase()}</Badge>
            </div>

            <div style={{ fontSize: 18, fontWeight: 700 }}>{form.name || 'Untitled Feature Flag'}</div>
            <div style={{ fontSize: 12, opacity: 0.82, marginTop: 2 }}>
              Owner: {TEAM_LABEL[form.owner]}
            </div>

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
                <span style={{ opacity: 0.78 }}>Rollout Exposure</span>
                <strong style={{ fontFamily: 'monospace' }}>{form.rollout}%</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ opacity: 0.78 }}>Environment</span>
                <strong>Production</strong>
              </div>
            </div>

            <p style={{ fontSize: 12, opacity: 0.85, lineHeight: 1.5, margin: '10px 0 14px' }}>
              {form.description || 'No description entered yet.'}
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                <span style={{ opacity: 0.8 }}>Configuration Completeness</span>
                <strong>{completionPercent}%</strong>
              </div>
              <ProgressBar value={completionPercent} />
            </div>
          </Card>

          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <Icon name="info" size={16} />
              <div style={{ fontSize: 14, fontWeight: 700 }}>Audited change</div>
            </div>
            <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)', lineHeight: 1.5 }}>
              Creating the flag stores it with your reason in the audit log. Status, rollout, and environments can be
              changed later from Configuration.
            </p>
          </Card>
        </div>
      </div>

      <ReasonDrawer
        open={confirming}
        title={`Create flag ${form.key.trim()}?`}
        description={`"${form.name.trim()}" starts as ${STATUS_TEXT[status].toLowerCase()} at ${form.rollout}% rollout in production.`}
        confirmLabel="Create flag"
        messageLabel="Audit Reason"
        messageRequired
        onSubmit={create}
        onClose={() => setConfirming(false)}
      />
    </div>
  );
}

export default function AdminNewConfigPage() {
  return (
    <AdminRoleGuard adminLevel="manager">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminNewConfigSkeletonContent />}>
            <NewFeatureFlagView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
