'use client';

import React, { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Camera,
  User,
  KeyRound,
  CheckCircle2,
  AlertTriangle,
  ArrowLeft,
  Save,
  Copy,
  RefreshCw,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { FieldError, fieldErrorsFrom } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { adminInitials } from '@/lib/admin-format';

const inputClass =
  'w-full rounded-lg border border-[#E5E1D8] px-3 py-2 text-xs text-[#0F1B2D] focus:border-[#0F1B2D] focus:outline-none';
const disabledClass =
  'w-full rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] px-3 py-2 text-xs font-semibold text-[#0F1B2D] cursor-not-allowed';
const labelClass = 'block text-[11px] font-bold uppercase tracking-wider text-[#7B8CA3] mb-1';

/** Form state keyed by API field names, so 422 `loc` keys land on their input. */
function formFromAdmin(admin) {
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

const blankToNull = (value) => (value.trim() === '' ? null : value.trim());

function parseAllowlist(text) {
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
function apiFieldErrors(err) {
  const out = fieldErrorsFrom(err);
  if (err?.details && !Array.isArray(err.details) && typeof err.details.field === 'string') {
    out[err.details.field] = err.message;
  }
  if (err && Array.isArray(err.details)) {
    for (const d of err.details) {
      const loc = Array.isArray(d.loc) ? d.loc : [];
      const named = [...loc].reverse().find((part) => typeof part === 'string' && part !== 'body');
      if (named && !out[named]) out[named] = d.msg || 'Invalid value.';
    }
  }
  return out;
}

export default function AdminProfileEditPage() {
  return (
    <RoleGuard adminLevel="analyst">
      <AdminProfileEditView />
    </RoleGuard>
  );
}

function AdminProfileEditView() {
  const router = useRouter();
  const { admin, hasPermission, refreshAdmin } = useAdminAuth();
  const canManageAccess = hasPermission('admin.staff.manage');
  const [formData, setFormData] = useState(() => formFromAdmin(admin));
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  // True after a save where the profile part succeeded but the access part failed.
  const partialSaveRef = useRef(false);
  const [toast, setToast] = useState('');
  const [toastIsError, setToastIsError] = useState(false);

  // Recovery-code regeneration (needs a current authenticator code).
  const [regenOpen, setRegenOpen] = useState(false);
  const [regenCode, setRegenCode] = useState('');
  const [regenError, setRegenError] = useState('');
  const [regenBusy, setRegenBusy] = useState(false);
  const [newCodes, setNewCodes] = useState([]);

  const notify = (msg, isError = false) => {
    setToast(msg);
    setToastIsError(isError);
    setTimeout(() => setToast(''), 3000);
  };

  const setField = (name, value) => {
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (fieldErrors[name]) setFieldErrors((prev) => ({ ...prev, [name]: undefined }));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setFormError('');
    setFieldErrors({});

    const original = formFromAdmin(admin);
    const profileBody = {};
    if (formData.display_name.trim() !== original.display_name) profileBody.display_name = formData.display_name.trim();
    for (const key of ['title', 'department', 'emergency_phone', 'avatar_initials']) {
      if (formData[key].trim() !== original[key]) profileBody[key] = blankToNull(formData[key]);
    }

    const accessBody = {};
    if (canManageAccess) {
      const nextList = parseAllowlist(formData.ip_allowlist);
      if (nextList.join(',') !== (admin.ip_allowlist || []).join(',')) accessBody.ip_allowlist = nextList;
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
        // An earlier attempt saved the profile part; the rest was reverted, so we're done.
        partialSaveRef.current = false;
        notify('Administrator security profile saved successfully.');
        router.push('/admin/profile');
        return;
      }
      notify('Nothing to save — no changes made.');
      return;
    }

    setSaving(true);
    let profileSaved = false;
    try {
      if (Object.keys(profileBody).length) {
        await api.admin.updateMe(profileBody);
        profileSaved = true;
      }
      if (Object.keys(accessBody).length) await api.admin.updateStaff(admin.id, accessBody);
      partialSaveRef.current = false;
      const fresh = await refreshAdmin();
      setFormData(formFromAdmin(fresh));
      notify('Administrator security profile saved successfully.');
      router.push('/admin/profile');
    } catch (err) {
      setFieldErrors(apiFieldErrors(err));
      const message = err?.message || 'Could not save your profile.';
      if (profileSaved || partialSaveRef.current) {
        partialSaveRef.current = true;
        setFormError(`Your profile details were saved, but the access settings were not: ${message}`);
        // Keep the user's unsaved access edits on screen; only the saved part refreshes.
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
      const res = await api.admin.regenerateRecoveryCodes({ code: regenCode.trim() });
      setNewCodes(res.recovery_codes);
      setRegenCode('');
      setRegenOpen(false);
      await refreshAdmin();
    } catch (err) {
      setRegenError(apiFieldErrors(err).code || err?.message || 'Could not generate new codes.');
    } finally {
      setRegenBusy(false);
    }
  };

  const copyCodes = async () => {
    try {
      await navigator.clipboard.writeText(newCodes.join('\n'));
      notify('Recovery codes copied.');
    } catch {
      notify('Copy failed — select the codes and copy them manually.', true);
    }
  };

  const mfa = admin.mfa || {};
  const mfaStatus = mfa.totp_enabled
    ? `Authenticator app (TOTP) · ${mfa.recovery_codes_remaining} recovery codes left`
    : 'Not enrolled';
  const previewInitials = formData.avatar_initials.trim().toUpperCase() || adminInitials(admin);

  return (
    <AdminShell active="Profile" activeNav="Administrator Profile">
      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        {toast && (
          <div role="status" className="fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-lg bg-[#0F1B2D] px-4 py-3 text-xs font-semibold text-white shadow-xl animate-in fade-in">
            {toastIsError ? (
              <AlertTriangle size={16} className="text-amber-400" />
            ) : (
              <CheckCircle2 size={16} className="text-[#B8955A]" />
            )}
            <span>{toast}</span>
          </div>
        )}

        {/* Top Header */}
        <div className="mb-6 flex items-center justify-between border-b border-[#E5E1D8] pb-4">
          <div>
            <Link
              href="/admin/profile"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#5A6E85] hover:text-[#0F1B2D] transition mb-1"
            >
              <ArrowLeft size={14} /> Back to Administrator Profile
            </Link>
            <h1 className="font-serif text-2xl font-bold text-[#0F1B2D]">
              Edit Administrator Security Profile
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <Link href="/admin/profile">
              <button
                type="button"
                className="rounded-lg border border-[#E5E1D8] bg-white px-4 py-2 text-xs font-semibold text-[#5A6E85] hover:bg-[#FAF8F4] transition shadow-xs"
              >
                Cancel
              </button>
            </Link>
            <button
              type="submit"
              form="admin-edit-form"
              disabled={saving}
              className="flex items-center gap-1.5 rounded-lg bg-[#0F1B2D] px-5 py-2 text-xs font-bold text-white hover:bg-[#1C2B42] transition shadow-xs disabled:opacity-50"
            >
              <Save size={14} className="text-[#B8955A]" />
              {saving ? 'Saving…' : 'Save Profile'}
            </button>
          </div>
        </div>

        {formError && (
          <div role="alert" className="mb-6 rounded-lg border border-[#B42318]/30 bg-[#FBE9E7] p-3 text-xs text-[#B42318]">
            {formError}
          </div>
        )}

        <form id="admin-edit-form" onSubmit={handleSave} className="space-y-8" noValidate>
          {/* SECTION 1: PROFILE PICTURE (DP) */}
          <div className="rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm">
            <h2 className="font-serif text-base font-bold text-[#0F1B2D] mb-1 flex items-center gap-2">
              <Camera size={18} className="text-[#B8955A]" />
              Operator Security Avatar (DP)
            </h2>
            <p className="text-xs text-[#5A6E85] mb-5">
              Configure your security monogram initials. They identify you across the admin console. Photo upload is not available yet.
            </p>

            <div className="flex flex-col sm:flex-row items-center gap-6">
              <div className="relative">
                <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#0F1B2D] font-serif text-2xl font-bold text-white shadow-md border-2 border-white ring-2 ring-[#B8955A]/40">
                  {admin.avatar_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={admin.avatar_url} alt={admin.display_name} className="h-full w-full object-cover" />
                  ) : (
                    <span>{previewInitials}</span>
                  )}
                </div>
              </div>

              <div className="space-y-1 text-center sm:text-left">
                <label htmlFor="admin-initials" className={labelClass}>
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
                  className={`${inputClass} w-28 font-mono uppercase`}
                />
                <FieldError>{fieldErrors.avatar_initials}</FieldError>
                <p className="text-[11px] text-[#7B8CA3]">1 to 3 letters. Leave blank to use your name.</p>
              </div>
            </div>
          </div>

          {/* SECTION 2: ADMINISTRATOR IDENTITY */}
          <div className="rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm space-y-4">
            <h2 className="font-serif text-base font-bold text-[#0F1B2D] mb-1 flex items-center gap-2">
              <User size={18} className="text-[#B8955A]" />
              Operator Information
            </h2>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="admin-name" className={labelClass}>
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
                  className={inputClass}
                />
                <FieldError>{fieldErrors.display_name}</FieldError>
              </div>

              <div>
                <label htmlFor="admin-title" className={labelClass}>
                  Role Title
                </label>
                <input
                  id="admin-title"
                  type="text"
                  maxLength={160}
                  value={formData.title}
                  onChange={(e) => setField('title', e.target.value)}
                  aria-invalid={Boolean(fieldErrors.title)}
                  className={inputClass}
                />
                <FieldError>{fieldErrors.title}</FieldError>
              </div>

              <div>
                <label htmlFor="admin-department" className={labelClass}>
                  Department / Pod
                </label>
                <input
                  id="admin-department"
                  type="text"
                  maxLength={80}
                  value={formData.department}
                  onChange={(e) => setField('department', e.target.value)}
                  aria-invalid={Boolean(fieldErrors.department)}
                  className={inputClass}
                />
                <FieldError>{fieldErrors.department}</FieldError>
              </div>

              <div>
                <label htmlFor="admin-email" className={labelClass}>
                  Operator Internal Email
                </label>
                <input id="admin-email" type="email" disabled value={admin.email} className={disabledClass} />
                <p className="mt-1 text-[11px] text-[#7B8CA3]">Your sign-in email cannot be changed here.</p>
              </div>
            </div>
          </div>

          {/* SECTION 3: SECURITY & ACCESS RESTRICTIONS */}
          <div className="rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm space-y-4">
            <h2 className="font-serif text-base font-bold text-[#0F1B2D] mb-1 flex items-center gap-2">
              <KeyRound size={18} className="text-[#B8955A]" />
              Access Posture & Ingress Restrictions
            </h2>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="admin-allowlist" className={labelClass}>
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
                  className={`${canManageAccess ? inputClass : disabledClass} font-mono`}
                />
                <FieldError>{fieldErrors.ip_allowlist}</FieldError>
                <p className="mt-1 text-[11px] text-[#7B8CA3]">
                  {canManageAccess
                    ? `IPs or CIDR ranges, comma-separated. Empty means any network. Your current IP (${admin.current_ip || 'unknown'}) must stay inside the list.`
                    : 'Only a super admin can change IP restrictions.'}
                </p>
              </div>

              <div>
                <label htmlFor="admin-ttl" className={labelClass}>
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
                  className={canManageAccess ? inputClass : disabledClass}
                />
                <FieldError>{fieldErrors.session_ttl_min}</FieldError>
                <p className="mt-1 text-[11px] text-[#7B8CA3]">
                  Idle minutes before sign-out (5–480). Sessions always end after 8 hours.
                  {!canManageAccess && ' Only a super admin can change this.'}
                </p>
              </div>

              <div>
                <label htmlFor="admin-phone" className={labelClass}>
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
                  className={inputClass}
                />
                <FieldError>{fieldErrors.emergency_phone}</FieldError>
              </div>

              <div>
                <label htmlFor="admin-mfa" className={labelClass}>
                  MFA Authentication Key
                </label>
                <input id="admin-mfa" type="text" disabled value={mfaStatus} className={disabledClass} />
                {mfa.totp_enabled && !regenOpen && (
                  <button
                    type="button"
                    onClick={() => {
                      setRegenOpen(true);
                      setNewCodes([]);
                    }}
                    className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-[#B8955A] hover:underline"
                  >
                    <RefreshCw size={12} /> Regenerate recovery codes
                  </button>
                )}
                {regenOpen && (
                  <div className="mt-2 space-y-2 rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] p-3">
                    <p className="text-[11px] text-[#5A6E85]">
                      Your old unused codes stop working. Enter a current authenticator code to continue.
                    </p>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        value={regenCode}
                        onChange={(e) => setRegenCode(e.target.value)}
                        onKeyDown={(e) => {
                          // Enter here must not submit the profile form.
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleRegenerate();
                          }
                        }}
                        placeholder="123456"
                        aria-label="Authenticator code"
                        className={`${inputClass} w-28 font-mono tracking-widest`}
                      />
                      <button
                        type="button"
                        onClick={handleRegenerate}
                        disabled={regenBusy}
                        className="rounded-lg bg-[#0F1B2D] px-3 py-2 text-xs font-bold text-white hover:bg-[#1C2B42] disabled:opacity-50"
                      >
                        {regenBusy ? 'Generating…' : 'Generate'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRegenOpen(false);
                          setRegenCode('');
                          setRegenError('');
                        }}
                        className="text-xs font-semibold text-[#5A6E85] hover:text-[#0F1B2D]"
                      >
                        Cancel
                      </button>
                    </div>
                    <FieldError>{regenError}</FieldError>
                  </div>
                )}
                {newCodes.length > 0 && (
                  <div className="mt-2 space-y-2 rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] p-3">
                    <p className="text-[11px] font-semibold text-[#0F1B2D]">
                      New recovery codes — save them now, they will not be shown again.
                    </p>
                    <ul className="grid grid-cols-2 gap-1 font-mono text-xs text-[#0F1B2D]">
                      {newCodes.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      onClick={copyCodes}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#B8955A] hover:underline"
                    >
                      <Copy size={12} /> Copy all codes
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* SUBMIT FOOTER */}
          <div className="flex items-center justify-between rounded-2xl border border-[#E5E1D8] bg-white p-4 shadow-sm">
            <span className="text-xs text-[#5A6E85]">
              Administrative preference updates are recorded in the system audit trail.
            </span>
            <div className="flex items-center gap-2">
              <Link href="/admin/profile">
                <button
                  type="button"
                  className="rounded-lg border border-[#E5E1D8] px-4 py-2 text-xs font-semibold text-[#5A6E85] hover:bg-[#FAF8F4]"
                >
                  Cancel
                </button>
              </Link>
              <button
                type="submit"
                disabled={saving}
                className="flex items-center gap-1.5 rounded-lg bg-[#0F1B2D] px-6 py-2 text-xs font-bold text-white hover:bg-[#1C2B42] transition shadow-xs disabled:opacity-50"
              >
                <Save size={14} className="text-[#B8955A]" />
                {saving ? 'Saving…' : 'Save Profile'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </AdminShell>
  );
}
