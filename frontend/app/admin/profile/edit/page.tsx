'use client';

import React, { Suspense, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import RoleGuard from '@/components/role-guard';
import { fieldErrorsFrom } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { adminInitials } from '@/lib/admin-format';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  Icon,
  PageHeader,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { AdminProfileEditSkeletonContent } from './loading';

interface AdminEditIdentity {
  id: string;
  display_name?: string;
  email?: string;
  title?: string | null;
  department?: string | null;
  emergency_phone?: string | null;
  avatar_initials?: string | null;
  avatar_url?: string | null;
  ip_allowlist?: string[];
  current_ip?: string | null;
  session_ttl_min?: number;
  mfa?: {
    totp_enabled?: boolean;
    recovery_codes_remaining?: number;
  } | null;
}

interface ProfileFormState {
  display_name: string;
  title: string;
  department: string;
  emergency_phone: string;
  avatar_initials: string;
  ip_allowlist: string;
  session_ttl_min: string;
}

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

/** Form state keyed by API field names, so 422 `loc` keys land on their input. */
function formFromAdmin(admin: AdminEditIdentity): ProfileFormState {
  return {
    display_name: admin.display_name || '',
    title: admin.title || '',
    department: admin.department || '',
    emergency_phone: admin.emergency_phone || '',
    avatar_initials: admin.avatar_initials || '',
    ip_allowlist: (admin.ip_allowlist || []).join(', '),
    session_ttl_min: String(admin.session_ttl_min ?? ''),
  };
}

const blankToNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());

function parseAllowlist(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/**
 * 422 details for list fields end in an index (`ip_allowlist.0`): file them
 * under the field. Service-level 422s name their field as `details.field`
 * (e.g. "your current IP must stay inside your own allow-list").
 */
function apiFieldErrors(err: unknown): Record<string, string> {
  const out = fieldErrorsFrom(err) as Record<string, string>;
  const e = err as { message?: string; details?: unknown };
  if (e?.details && !Array.isArray(e.details) && typeof (e.details as { field?: unknown }).field === 'string') {
    out[(e.details as { field: string }).field] = e.message || 'Invalid value.';
  }
  if (e && Array.isArray(e.details)) {
    for (const d of e.details as Array<{ loc?: unknown[]; msg?: string }>) {
      const loc = Array.isArray(d.loc) ? d.loc : [];
      const named = [...loc].reverse().find((part): part is string => typeof part === 'string' && part !== 'body');
      if (named && !out[named]) out[named] = d.msg || 'Invalid value.';
    }
  }
  return out;
}

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 11,
  fontWeight: 700,
  textTransform: 'uppercase',
  letterSpacing: '0.05em',
  color: 'var(--text-muted)',
  marginBottom: 6,
};

const disabledInputStyle: React.CSSProperties = {
  background: 'var(--bg-muted)',
  color: 'var(--text-primary)',
  fontWeight: 600,
  cursor: 'not-allowed',
};

function FieldErrText({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" style={{ margin: '4px 0 0', fontSize: 11, color: '#be123c' }}>
      {message}
    </p>
  );
}

export default function AdminProfileEditPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <Suspense fallback={<AdminProfileEditSkeletonContent />}>
          <AdminProfileEditView />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}

function AdminProfileEditView() {
  const router = useRouter();
  const { admin, hasPermission, refreshAdmin } = useAdminAuth() as unknown as {
    admin: AdminEditIdentity | null;
    hasPermission: (perm: string) => boolean;
    refreshAdmin: () => Promise<AdminEditIdentity>;
  };
  const { toast } = useToast();
  const canManageAccess = hasPermission('admin.staff.manage');

  const [formData, setFormData] = useState<ProfileFormState | null>(() =>
    admin ? formFromAdmin(admin) : null
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | undefined>>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  // True after a save where the profile part succeeded but the access part failed.
  const partialSaveRef = useRef(false);

  // Recovery-code regeneration (needs a current authenticator code).
  const [regenOpen, setRegenOpen] = useState(false);
  const [regenCode, setRegenCode] = useState('');
  const [regenError, setRegenError] = useState('');
  const [regenBusy, setRegenBusy] = useState(false);
  const [newCodes, setNewCodes] = useState<string[]>([]);

  if (!admin || !formData) {
    return (
      <AppShell role="admin">
        <AdminProfileEditSkeletonContent />
      </AppShell>
    );
  }

  const setField = (name: keyof ProfileFormState, value: string) => {
    setFormData((prev) => (prev ? { ...prev, [name]: value } : prev));
    if (fieldErrors[name]) setFieldErrors((prev) => ({ ...prev, [name]: undefined }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setFieldErrors({});

    const original = formFromAdmin(admin);
    const profileBody: Record<string, unknown> = {};
    if (formData.display_name.trim() !== original.display_name) {
      profileBody.display_name = formData.display_name.trim();
    }
    for (const key of ['title', 'department', 'emergency_phone', 'avatar_initials'] as const) {
      if (formData[key].trim() !== original[key]) {
        profileBody[key] = blankToNull(formData[key]);
      }
    }

    const accessBody: Record<string, unknown> = {};
    if (canManageAccess) {
      const nextList = parseAllowlist(formData.ip_allowlist);
      if (nextList.join(',') !== (admin.ip_allowlist || []).join(',')) {
        accessBody.ip_allowlist = nextList;
      }
      if (formData.session_ttl_min !== original.session_ttl_min) {
        const ttl = Number(formData.session_ttl_min);
        if (!Number.isInteger(ttl) || ttl < 5 || ttl > 480) {
          setFieldErrors({ session_ttl_min: 'Enter a whole number of minutes from 5 to 480.' });
          return;
        }
        accessBody.session_ttl_min = ttl;
      }
    }

    if (!Object.keys(profileBody).length && !Object.keys(accessBody).length) {
      if (partialSaveRef.current) {
        partialSaveRef.current = false;
        toast({ title: 'Administrator security profile saved successfully.' });
        router.push('/admin/profile');
        return;
      }
      toast({ title: 'Nothing to save — no changes made.' });
      return;
    }

    setSaving(true);
    let profileSaved = false;
    try {
      if (Object.keys(profileBody).length) {
        await api.admin.updateMe(profileBody);
        profileSaved = true;
      }
      if (Object.keys(accessBody).length) {
        await api.admin.updateStaff(admin.id, accessBody);
      }
      partialSaveRef.current = false;
      const fresh = await refreshAdmin();
      setFormData(formFromAdmin(fresh));
      toast({ title: 'Administrator security profile saved successfully.' });
      router.push('/admin/profile');
    } catch (err: unknown) {
      setFieldErrors(apiFieldErrors(err));
      const message = err instanceof Error ? err.message : 'Could not save your profile.';
      if (profileSaved || partialSaveRef.current) {
        partialSaveRef.current = true;
        setFormError(`Your profile details were saved, but the access settings were not: ${message}`);
        refreshAdmin().catch(() => {});
      } else {
        setFormError(message);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleRegenerate = async () => {
    setRegenError('');
    if (!/^\d{6}$/.test(regenCode.trim())) {
      setRegenError('Enter the current 6-digit code from your authenticator app.');
      return;
    }
    setRegenBusy(true);
    try {
      const res = (await api.admin.regenerateRecoveryCodes({ code: regenCode.trim() })) as {
        recovery_codes: string[];
      };
      setNewCodes(res.recovery_codes);
      setRegenCode('');
      setRegenOpen(false);
      await refreshAdmin();
    } catch (err: unknown) {
      setRegenError(
        apiFieldErrors(err).code || (err instanceof Error ? err.message : 'Could not generate new codes.')
      );
    } finally {
      setRegenBusy(false);
    }
  };

  const copyCodes = async () => {
    try {
      await navigator.clipboard.writeText(newCodes.join('\n'));
      toast({ title: 'Recovery codes copied.' });
    } catch {
      toast({ title: 'Copy failed — select the codes and copy them manually.' });
    }
  };

  const mfa = admin.mfa || {};
  const mfaStatus = mfa.totp_enabled
    ? `Authenticator app (TOTP) · ${mfa.recovery_codes_remaining ?? 0} recovery codes left`
    : 'Not enrolled';
  const previewInitials = formData.avatar_initials.trim().toUpperCase() || adminInitials(admin);

  return (
    <AppShell role="admin">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Admin Console', href: '/admin/dashboard' },
            { label: 'Administrator Profile', href: '/admin/profile' },
            { label: 'Edit' },
          ]}
          title="Edit Administrator Security Profile"
          subtitle="Update your operator monogram, identity details, ingress allow-list, and recovery codes."
          actions={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Link href="/admin/profile">
                <Button variant="light">Cancel</Button>
              </Link>
              <Button type="submit" form="admin-edit-form" variant="primary" disabled={saving}>
                {saving ? 'Saving…' : 'Save Profile'}
              </Button>
            </div>
          }
        />

        {formError && <Banner>{formError}</Banner>}

        <form
          id="admin-edit-form"
          onSubmit={handleSave}
          style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
          noValidate
        >
          {/* Section 1: Operator Security Avatar */}
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <Icon name="users" size={16} />
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
                Operator Security Avatar (DP)
              </h2>
            </div>
            <p style={{ margin: '0 0 16px', fontSize: 12, color: 'var(--text-muted)' }}>
              Configure your security monogram initials. They identify you across the admin console. Photo upload is not available yet.
            </p>

            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 20 }}>
              <div
                style={{
                  width: 84,
                  height: 84,
                  borderRadius: 999,
                  background: '#0F1B2D',
                  color: '#FFFFFF',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 26,
                  fontWeight: 700,
                  overflow: 'hidden',
                  flexShrink: 0,
                  border: '2px solid rgba(184, 149, 90, 0.5)',
                }}
              >
                {admin.avatar_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={admin.avatar_url}
                    alt={admin.display_name || 'Admin'}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                ) : (
                  <span>{previewInitials}</span>
                )}
              </div>

              <div>
                <label htmlFor="admin-initials" style={labelStyle}>
                  Security Monogram
                </label>
                <input
                  id="admin-initials"
                  type="text"
                  maxLength={3}
                  value={formData.avatar_initials}
                  onChange={(e) => setField('avatar_initials', e.target.value)}
                  placeholder={adminInitials(admin)}
                  aria-invalid={Boolean(fieldErrors.avatar_initials)}
                  className="fm-input"
                  style={{ width: 112, fontFamily: 'var(--font-mono, monospace)', textTransform: 'uppercase' }}
                />
                <FieldErrText message={fieldErrors.avatar_initials} />
                <p style={{ margin: '4px 0 0', fontSize: 11, color: 'var(--text-muted)' }}>
                  1 to 3 letters. Leave blank to use your name.
                </p>
              </div>
            </div>
          </Card>

          {/* Section 2: Administrator Identity */}
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
              <Icon name="users" size={16} />
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
                Operator Information
              </h2>
            </div>

            <div className="fm-row">
              <div className="fm-col-6">
                <label htmlFor="admin-name" style={labelStyle}>
                  Administrator Name *
                </label>
                <input
                  id="admin-name"
                  type="text"
                  required
                  maxLength={160}
                  value={formData.display_name}
                  onChange={(e) => setField('display_name', e.target.value)}
                  aria-invalid={Boolean(fieldErrors.display_name)}
                  className="fm-input"
                />
                <FieldErrText message={fieldErrors.display_name} />
              </div>

              <div className="fm-col-6">
                <label htmlFor="admin-title" style={labelStyle}>
                  Role Title
                </label>
                <input
                  id="admin-title"
                  type="text"
                  maxLength={160}
                  value={formData.title}
                  onChange={(e) => setField('title', e.target.value)}
                  aria-invalid={Boolean(fieldErrors.title)}
                  className="fm-input"
                />
                <FieldErrText message={fieldErrors.title} />
              </div>

              <div className="fm-col-6">
                <label htmlFor="admin-department" style={labelStyle}>
                  Department / Pod
                </label>
                <input
                  id="admin-department"
                  type="text"
                  maxLength={80}
                  value={formData.department}
                  onChange={(e) => setField('department', e.target.value)}
                  aria-invalid={Boolean(fieldErrors.department)}
                  className="fm-input"
                />
                <FieldErrText message={fieldErrors.department} />
              </div>

              <div className="fm-col-6">
                <label htmlFor="admin-email" style={labelStyle}>
                  Operator Internal Email
                </label>
                <input
                  id="admin-email"
                  type="email"
                  disabled
                  value={admin.email || ''}
                  className="fm-input"
                  style={disabledInputStyle}
                />
                <p style={{ margin: '4px 0 0', fontSize: 11, color: 'var(--text-muted)' }}>
                  Your sign-in email cannot be changed here.
                </p>
              </div>
            </div>
          </Card>

          {/* Section 3: Security & Access Restrictions */}
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
              <Icon name="trust" size={16} />
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
                Access Posture &amp; Ingress Restrictions
              </h2>
            </div>

            <div className="fm-row">
              <div className="fm-col-6">
                <label htmlFor="admin-allowlist" style={labelStyle}>
                  Whitelisted IP Address Restriction
                </label>
                <input
                  id="admin-allowlist"
                  type="text"
                  value={formData.ip_allowlist}
                  disabled={!canManageAccess}
                  onChange={(e) => setField('ip_allowlist', e.target.value)}
                  placeholder={canManageAccess ? '203.0.113.7, 198.51.100.0/24' : 'No IP allow-list (any network)'}
                  aria-invalid={Boolean(fieldErrors.ip_allowlist)}
                  className="fm-input"
                  style={{
                    fontFamily: 'var(--font-mono, monospace)',
                    ...(!canManageAccess ? disabledInputStyle : undefined),
                  }}
                />
                <FieldErrText message={fieldErrors.ip_allowlist} />
                <p style={{ margin: '4px 0 0', fontSize: 11, color: 'var(--text-muted)' }}>
                  {canManageAccess
                    ? `IPs or CIDR ranges, comma-separated. Empty means any network. Your current IP (${admin.current_ip || 'unknown'}) must stay inside the list.`
                    : 'Only a super admin can change IP restrictions.'}
                </p>
              </div>

              <div className="fm-col-6">
                <label htmlFor="admin-ttl" style={labelStyle}>
                  Session Re-authentication Policy
                </label>
                <input
                  id="admin-ttl"
                  type="number"
                  min={5}
                  max={480}
                  step={1}
                  value={formData.session_ttl_min}
                  disabled={!canManageAccess}
                  onChange={(e) => setField('session_ttl_min', e.target.value)}
                  aria-invalid={Boolean(fieldErrors.session_ttl_min)}
                  className="fm-input"
                  style={!canManageAccess ? disabledInputStyle : undefined}
                />
                <FieldErrText message={fieldErrors.session_ttl_min} />
                <p style={{ margin: '4px 0 0', fontSize: 11, color: 'var(--text-muted)' }}>
                  Idle minutes before sign-out (5–480). Sessions always end after 8 hours.
                  {!canManageAccess && ' Only a super admin can change this.'}
                </p>
              </div>

              <div className="fm-col-6">
                <label htmlFor="admin-phone" style={labelStyle}>
                  Emergency On-Call Escalation Phone
                </label>
                <input
                  id="admin-phone"
                  type="tel"
                  maxLength={32}
                  value={formData.emergency_phone}
                  onChange={(e) => setField('emergency_phone', e.target.value)}
                  placeholder="+91 98765 43210"
                  aria-invalid={Boolean(fieldErrors.emergency_phone)}
                  className="fm-input"
                />
                <FieldErrText message={fieldErrors.emergency_phone} />
              </div>

              <div className="fm-col-6">
                <label htmlFor="admin-mfa" style={labelStyle}>
                  MFA Authentication Key
                </label>
                <input
                  id="admin-mfa"
                  type="text"
                  disabled
                  value={mfaStatus}
                  className="fm-input"
                  style={disabledInputStyle}
                />
                {mfa.totp_enabled && !regenOpen && (
                  <div style={{ marginTop: 8 }}>
                    <Button
                      type="button"
                      variant="sm"
                      onClick={() => {
                        setRegenOpen(true);
                        setNewCodes([]);
                      }}
                    >
                      Regenerate recovery codes
                    </Button>
                  </div>
                )}

                {regenOpen && (
                  <div
                    style={{
                      marginTop: 10,
                      padding: 12,
                      borderRadius: 12,
                      background: 'var(--bg-muted)',
                      border: '1px solid var(--border-subtle)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                    }}
                  >
                    <p style={{ margin: 0, fontSize: 11, color: 'var(--text-muted)' }}>
                      Your old unused codes stop working. Enter a current authenticator code to continue.
                    </p>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                      <input
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        value={regenCode}
                        onChange={(e) => setRegenCode(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleRegenerate();
                          }
                        }}
                        placeholder="123456"
                        aria-label="Authenticator code"
                        className="fm-input"
                        style={{ width: 120, fontFamily: 'var(--font-mono, monospace)', letterSpacing: '0.15em' }}
                      />
                      <Button type="button" variant="dark" onClick={handleRegenerate} disabled={regenBusy}>
                        {regenBusy ? 'Generating…' : 'Generate'}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => {
                          setRegenOpen(false);
                          setRegenCode('');
                          setRegenError('');
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                    <FieldErrText message={regenError} />
                  </div>
                )}

                {newCodes.length > 0 && (
                  <div
                    style={{
                      marginTop: 10,
                      padding: 12,
                      borderRadius: 12,
                      background: 'var(--bg-muted)',
                      border: '1px solid var(--border-subtle)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-primary)' }}>
                        New recovery codes — save them now, they will not be shown again.
                      </span>
                      <Badge variant="warn">One-time view</Badge>
                    </div>
                    <ul
                      style={{
                        margin: 0,
                        padding: 0,
                        listStyle: 'none',
                        display: 'grid',
                        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                        gap: 6,
                        fontFamily: 'var(--font-mono, monospace)',
                        fontSize: 12,
                        color: 'var(--text-primary)',
                      }}
                    >
                      {newCodes.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                    <div>
                      <Button type="button" variant="sm" onClick={copyCodes}>
                        Copy all codes
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </Card>

          {/* Submit Footer */}
          <Card>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Administrative preference updates are recorded in the system audit trail.
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Link href="/admin/profile">
                  <Button type="button" variant="light">
                    Cancel
                  </Button>
                </Link>
                <Button type="submit" variant="primary" disabled={saving}>
                  {saving ? 'Saving…' : 'Save Profile'}
                </Button>
              </div>
            </div>
          </Card>
        </form>
      </div>
    </AppShell>
  );
}
