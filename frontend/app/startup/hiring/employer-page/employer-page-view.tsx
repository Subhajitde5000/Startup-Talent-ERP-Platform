'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { RequestVerificationModal, fmtDay } from '@/app/employer/trust/verification';
import { typeLabel } from '@/app/admin/verifications/format';
import { errorMessage, extractFieldErrors } from '../startup-hiring-shared';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  SkeletonText,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { EmployerPageSkeleton } from './loading';

const STAGE_LABELS: Record<string, string> = {
  idea: 'Idea',
  prototype: 'Prototype',
  early_revenue: 'Early revenue',
  growth: 'Growth',
  mature: 'Mature',
};

function EmployerPageContent() {
  const { user } = useAuth() as { user: { id?: string; display_name?: string; avatar_url?: string } | null };
  const { toast } = useToast();

  const [org, setOrg] = useState<any>(null);
  const [orgState, setOrgState] = useState<'loading' | 'ready' | 'error' | 'empty'>('loading');
  const [orgError, setOrgError] = useState('');
  const [orgReloadKey, setOrgReloadKey] = useState(0);

  const [profileTab, setProfileTab] = useState<'Editor' | 'Public preview'>('Editor');
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [err, setErr] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [profile, setProfile] = useState<any>(null);
  const [openJobCount, setOpenJobCount] = useState<number | null>(null);
  const [form, setForm] = useState({ tagline: '', summary: '', mission: '' });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [publicPage, setPublicPage] = useState<{ state: string; data: any; error: string }>({
    state: 'idle',
    data: null,
    error: '',
  });
  const [verifPage, setVerifPage] = useState<any>(null);
  const [requestOption, setRequestOption] = useState<any>(null);

  useEffect(() => {
    const controller = new AbortController();
    setOrgState('loading');
    setOrgError('');
    api.organizations
      .mine(controller.signal)
      .then((orgs) => {
        if (controller.signal.aborted) return;
        const found = (orgs || []).find((o) => o.type === 'startup') || null;
        setOrg(found);
        setOrgState(found ? 'ready' : 'empty');
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setOrgError(errorMessage(e, 'Could not load your startup organization.'));
        setOrgState('error');
      });
    return () => controller.abort();
  }, [orgReloadKey]);

  const myRole = org?.my_role || 'viewer';
  const canEdit = myRole === 'owner' || myRole === 'admin';
  const verified = Boolean(org?.verified_at);

  useEffect(() => {
    if (!org?.id) return undefined;
    const controller = new AbortController();
    setState('loading');
    Promise.all([
      api.startupProfile.get(org.id, controller.signal),
      api.jobs
        .list(org.id, { status: 'open', limit: 1 }, controller.signal)
        .then((p) => p.total)
        .catch(() => null),
      api.verifications
        .listOrganization(org.id, { limit: 20 }, controller.signal)
        .catch(() => null),
    ])
      .then(([sp, count, vp]) => {
        if (controller.signal.aborted) return;
        setProfile(sp);
        setOpenJobCount(count);
        setVerifPage(vp);
        setForm({ tagline: sp.tagline || '', summary: org.summary || '', mission: sp.mission || '' });
        setState('ready');
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setErr(errorMessage(e, 'Could not load the employer page.'));
        setState('error');
      });
    return () => controller.abort();
  }, [org?.id, org?.summary, reloadKey]);

  useEffect(() => {
    if (!org?.id || profileTab !== 'Public preview') return undefined;
    const controller = new AbortController();
    setPublicPage({ state: 'loading', data: null, error: '' });
    api.careers
      .company(org.id, false, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setPublicPage({ state: 'ready', data, error: '' });
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setPublicPage({
          state: e instanceof ApiError && e.status === 404 ? 'absent' : 'error',
          data: null,
          error: errorMessage(e, 'Could not load the public page.'),
        });
      });
    return () => controller.abort();
  }, [org?.id, profileTab, reloadKey]);

  const setField = (key: 'tagline' | 'summary' | 'mission') => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  const save = async () => {
    if (!canEdit || !profile || !org?.id) return;
    setSaving(true);
    setErrors({});
    setFormError('');
    const nextFieldErrors: Record<string, string | undefined> = {};
    let updatedOrg: any = null;
    try {
      const summary = form.summary.trim() || null;
      if (summary !== (org.summary || null)) {
        try {
          updatedOrg = await api.organizations.update(org.id, { summary });
        } catch (e) {
          const f = extractFieldErrors(e) as Record<string, string>;
          if (f.summary) nextFieldErrors.summary = f.summary;
          else throw e;
        }
      }
      const body: Record<string, string | null> = {};
      const tagline = form.tagline.trim() || null;
      const mission = form.mission.trim() || null;
      if (tagline !== (profile.tagline || null)) body.tagline = tagline;
      if (mission !== (profile.mission || null)) body.mission = mission;
      if (Object.keys(body).length) {
        try {
          setProfile(await api.startupProfile.update(org.id, body));
        } catch (e) {
          const f = extractFieldErrors(e) as Record<string, string>;
          if (f.tagline || f.mission) {
            Object.assign(nextFieldErrors, { tagline: f.tagline, mission: f.mission });
          } else {
            throw e;
          }
        }
      }
      if (Object.keys(nextFieldErrors).length) setErrors(nextFieldErrors);
      else toast({ title: 'Employer page saved.' });
    } catch (e) {
      setFormError(errorMessage(e, 'Could not save the employer page.'));
    } finally {
      setSaving(false);
      if (updatedOrg) setOrg(updatedOrg);
    }
  };

  const previewSource =
    profileTab === 'Public preview' && publicPage.data
      ? {
          name: publicPage.data.name,
          tagline: publicPage.data.tagline,
          about: publicPage.data.summary,
          mission: publicPage.data.mission,
          stage: publicPage.data.stage,
          sector: publicPage.data.sector,
          openJobs: publicPage.data.open_jobs_count,
          city: publicPage.data.city,
        }
      : {
          name: org?.name,
          tagline: form.tagline.trim(),
          about: form.summary.trim(),
          mission: form.mission.trim(),
          stage: profile?.stage,
          sector: profile?.sector,
          openJobs: openJobCount,
          city: org?.city,
        };

  const inputStyle: React.CSSProperties = {
    width: '100%',
    minHeight: 42,
    padding: '0 12px',
    borderRadius: 'var(--fm-r-sm)',
    border: '1px solid var(--fm-border)',
    background: 'var(--fm-surface)',
    color: 'var(--fm-ink)',
    fontSize: 14,
    marginTop: 6,
  };

  const verifItems = verifPage?.items || [];
  const verifOptions = verifPage?.options || [];
  const pendingReq = verifItems.find((v: any) => v.status === 'pending');
  const latestRejected = !pendingReq
    ? verifItems.find((v: any) => v.status === 'rejected' || v.status === 'revoked')
    : null;
  const submittable = verifOptions.filter((o: any) => o.can_submit);
  const roleBlocked = verifOptions.some((o: any) => o.blocked_reason === 'ROLE');

  return (
    <AppShell
      role="startup"
      userName={user?.display_name || undefined}
      userAvatarUrl={user?.avatar_url || undefined}
    >
      {orgState === 'loading' ? (
        <EmployerPageSkeleton />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Startup', href: '/startup/dashboard' },
              { label: 'Hiring', href: '/startup/hiring' },
              { label: 'Employer page' },
            ]}
            title="Employer page"
            subtitle="Build candidate trust and manage your company's hiring presence."
            actions={
              <>
                <Link href="/startup/hiring" className="fm-btn fm-btn--ghost">
                  Back to hiring
                </Link>
                {orgState === 'ready' && (
                  <FilterChips
                    ariaLabel="Preview mode"
                    value={profileTab}
                    onChange={(v) => setProfileTab(v as 'Editor' | 'Public preview')}
                    options={[
                      { value: 'Editor', label: 'Editor' },
                      { value: 'Public preview', label: 'Public preview' },
                    ]}
                  />
                )}
              </>
            }
          />

          {orgState === 'error' ? (
            <Card variant="warn">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Icon name="warning" size={18} />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load your startup organization</div>
                    <div style={{ fontSize: 13, color: 'var(--fm-amber-ink)', marginTop: 2 }}>{orgError}</div>
                  </div>
                </div>
                <Button variant="dark" onClick={() => setOrgReloadKey((k) => k + 1)}>
                  Retry
                </Button>
              </div>
            </Card>
          ) : orgState === 'empty' || !org ? (
            <Card variant="lg">
              <EmptyState
                icon="hiring"
                title="No startup workspace yet"
                description="Create or join a startup organization to manage your employer page."
                actionLabel="Set up your startup"
                actionHref="/onboarding"
              />
            </Card>
          ) : (
            <>
              {!verified && (
                <Card variant="warn">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15, color: 'var(--fm-amber-ink)' }}>
                    <Icon name={pendingReq ? 'runway' : 'trust'} size={18} />
                    <span>
                      Employer verification · {pendingReq ? 'Under review' : latestRejected ? 'Not approved' : 'Not started'}
                    </span>
                  </div>
                  <p style={{ fontSize: 13, margin: '8px 0 14px', lineHeight: 1.5, color: 'var(--fm-amber-ink)' }}>
                    {pendingReq
                      ? `Your ${typeLabel(pendingReq.verification_type)} verification request was submitted on ${fmtDay(pendingReq.submitted_at)} and is being reviewed by the Forma trust team.`
                      : latestRejected?.applicant_message
                        ? `Previous review note: ${latestRejected.applicant_message}`
                        : 'Verified employers get a badge on their company page and job posts. Submit your startup documents to request verification.'}
                  </p>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
                    {[
                      ['Business registration', profile?.legal_entity || 'Not provided in startup profile'],
                      ['Official email domain', 'Needs verification'],
                      ['Company website', org.website || 'Not provided'],
                    ].map(([label, detail]) => (
                      <div
                        key={label}
                        style={{
                          padding: 12,
                          borderRadius: 'var(--fm-r-sm)',
                          background: 'var(--fm-surface)',
                          border: '1px solid var(--fm-amber-border)',
                        }}
                      >
                        <div style={{ fontWeight: 600, fontSize: 12 }}>{label}</div>
                        <div className="fm-muted" style={{ fontSize: 12, marginTop: 4, wordBreak: 'break-word' }}>
                          {detail}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 14 }}>
                    {submittable.map((opt: any) => (
                      <Button key={opt.verification_type} variant="dark" onClick={() => setRequestOption(opt)}>
                        <Icon name="trust" size={15} />
                        <span>Request {typeLabel(opt.verification_type)} verification</span>
                      </Button>
                    ))}
                    {submittable.length === 0 && !pendingReq && (
                      <Button
                        variant="dark"
                        disabled
                        title={
                          roleBlocked || !canEdit
                            ? 'Only organization owners and admins can request verification.'
                            : 'Verification status is currently unavailable.'
                        }
                      >
                        <Icon name="trust" size={15} />
                        <span>Submit for verification</span>
                      </Button>
                    )}
                    <Link
                      href={`/employer/trust?org_id=${org.id}&tab=verification`}
                      className="fm-btn fm-btn--sm-outline"
                    >
                      <span>View trust &amp; verification details</span>
                      <Icon name="next" size={14} />
                    </Link>
                  </div>
                </Card>
              )}

              {requestOption && (
                <RequestVerificationModal
                  org={org}
                  option={requestOption}
                  onClose={() => setRequestOption(null)}
                  onSubmitted={() => {
                    setRequestOption(null);
                    setReloadKey((k) => k + 1);
                    toast({ title: 'Verification request submitted. We will e-mail you when the review is done.' });
                  }}
                />
              )}

              {state === 'loading' ? (
                <EmployerPageSkeleton />
              ) : state === 'error' ? (
                <Card variant="warn">
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <Icon name="warning" size={18} />
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load the employer page</div>
                        <div style={{ fontSize: 13, color: 'var(--fm-amber-ink)', marginTop: 2 }}>{err}</div>
                      </div>
                    </div>
                    <Button variant="dark" onClick={() => setReloadKey((k) => k + 1)}>
                      Retry
                    </Button>
                  </div>
                </Card>
              ) : (
                <>
                  <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                    <Card variant="lg" style={{ flex: '1 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
                      <h2 className="fm-section-title">Company page editor</h2>
                      {!canEdit && (
                        <div
                          style={{
                            padding: '10px 12px',
                            borderRadius: 'var(--fm-r-sm)',
                            background: 'var(--fm-bg)',
                            fontSize: 12,
                            color: 'var(--fm-muted)',
                          }}
                        >
                          Only owners and admins can edit the employer page.
                        </div>
                      )}

                      <div>
                        <label htmlFor="fm-emp-tagline" style={{ fontSize: 13, fontWeight: 600 }}>Tagline</label>
                        <input
                          id="fm-emp-tagline"
                          value={form.tagline}
                          onChange={setField('tagline')}
                          disabled={!canEdit}
                          maxLength={160}
                          aria-invalid={Boolean(errors.tagline)}
                          style={inputStyle}
                        />
                        {errors.tagline && (
                          <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>{errors.tagline}</p>
                        )}
                      </div>

                      <div>
                        <label htmlFor="fm-emp-summary" style={{ fontSize: 13, fontWeight: 600 }}>About us</label>
                        <textarea
                          id="fm-emp-summary"
                          rows={5}
                          value={form.summary}
                          onChange={setField('summary')}
                          disabled={!canEdit}
                          aria-invalid={Boolean(errors.summary)}
                          style={{
                            width: '100%',
                            padding: '10px 12px',
                            borderRadius: 'var(--fm-r-sm)',
                            border: '1px solid var(--fm-border)',
                            background: 'var(--fm-surface)',
                            color: 'var(--fm-ink)',
                            fontSize: 14,
                            marginTop: 6,
                            lineHeight: 1.5,
                          }}
                        />
                        {errors.summary && (
                          <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>{errors.summary}</p>
                        )}
                      </div>

                      <div>
                        <label htmlFor="fm-emp-mission" style={{ fontSize: 13, fontWeight: 600 }}>Mission</label>
                        <input
                          id="fm-emp-mission"
                          value={form.mission}
                          onChange={setField('mission')}
                          disabled={!canEdit}
                          maxLength={300}
                          aria-invalid={Boolean(errors.mission)}
                          style={inputStyle}
                        />
                        {errors.mission && (
                          <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>{errors.mission}</p>
                        )}
                      </div>

                      {formError && (
                        <p role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: 0 }}>{formError}</p>
                      )}

                      {canEdit && (
                        <div>
                          <Button variant="dark" loading={saving} onClick={save}>
                            {saving ? 'Saving…' : 'Save employer page'}
                          </Button>
                        </div>
                      )}

                      {profile && !profile.summary_public && (
                        <p className="fm-muted" style={{ fontSize: 12, margin: 0, lineHeight: 1.45 }}>
                          About and mission are hidden on your public page until &ldquo;Summary&rdquo; is made public in the startup profile.
                        </p>
                      )}
                    </Card>

                    <Card variant="lg" style={{ flex: '1 1 380px', minWidth: 0 }}>
                      <h2 className="fm-section-title" style={{ marginBottom: 14 }}>
                        {profileTab === 'Editor' ? 'Candidate preview' : 'Public employer page preview'}
                      </h2>

                      {profileTab === 'Public preview' && publicPage.state === 'loading' ? (
                        <SkeletonText lines={5} />
                      ) : profileTab === 'Public preview' && publicPage.state === 'error' ? (
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                          <span className="fm-muted" style={{ fontSize: 13 }}>{publicPage.error}</span>
                          <Button variant="dark" onClick={() => setReloadKey((k) => k + 1)}>
                            Retry
                          </Button>
                        </div>
                      ) : profileTab === 'Public preview' && publicPage.state === 'absent' ? (
                        <EmptyState
                          icon="startupProfile"
                          title="Not public yet"
                          description="Your company page appears to candidates once you have an open, public job and a visible startup profile."
                        />
                      ) : (
                        <div style={{ borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-border)', overflow: 'hidden' }}>
                          <div style={{ height: 76, background: 'var(--fm-green-deep)' }} />
                          <div style={{ padding: '0 18px 18px' }}>
                            <div style={{ marginTop: -24 }}>
                              <Avatar name={previewSource.name || 'Startup'} size={52} />
                            </div>
                            <div className="fm-display" style={{ fontSize: 20, fontWeight: 700, marginTop: 10 }}>
                              {previewSource.name}
                            </div>
                            {previewSource.tagline && (
                              <p className="fm-muted" style={{ fontSize: 13, margin: '4px 0 0' }}>{previewSource.tagline}</p>
                            )}
                            {previewSource.about ? (
                              <p className="fm-muted" style={{ fontSize: 13, margin: '12px 0 0', whiteSpace: 'pre-line', lineHeight: 1.55 }}>
                                {previewSource.about}
                              </p>
                            ) : (
                              <p className="fm-muted" style={{ fontSize: 12, margin: '12px 0 0', fontStyle: 'italic' }}>
                                No &ldquo;About us&rdquo; text yet.
                              </p>
                            )}
                            {previewSource.mission && (
                              <p style={{ fontSize: 13, margin: '10px 0 0', lineHeight: 1.5 }}>
                                <strong>Mission:</strong> {previewSource.mission}
                              </p>
                            )}
                            {(previewSource.stage || previewSource.sector) && (
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
                                {previewSource.stage && (
                                  <Badge variant="neutral">{STAGE_LABELS[previewSource.stage] || previewSource.stage}</Badge>
                                )}
                                {previewSource.sector && <Badge variant="neutral">{previewSource.sector}</Badge>}
                              </div>
                            )}
                            {previewSource.openJobs != null && (
                              <div style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--fm-border)' }}>
                                <div style={{ fontWeight: 700, fontSize: 13 }}>Open jobs</div>
                                <div className="fm-muted" style={{ fontSize: 12, marginTop: 2 }}>
                                  {previewSource.openJobs} role{previewSource.openJobs === 1 ? '' : 's'}
                                  {previewSource.city ? ` · ${previewSource.city}` : ''}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </Card>
                  </div>

                  <div className="fm-row">
                    <Card style={{ flex: '1 1 320px', minWidth: 0 }}>
                      <div className="fm-eyebrow">Hiring preferences</div>
                      <p className="fm-muted" style={{ fontSize: 13, margin: '8px 0 0', lineHeight: 1.5 }}>
                        Organisation-wide hiring defaults (default blind review, candidate acknowledgement, working hours) are not stored yet. Blind review can be switched on per job in the job editor.
                      </p>
                    </Card>

                    <Card style={{ flex: '1 1 320px', minWidth: 0 }}>
                      <div className="fm-eyebrow">Trust &amp; safety</div>
                      <p className="fm-muted" style={{ fontSize: 13, margin: '8px 0 12px', lineHeight: 1.5 }}>
                        Never charge candidates fees. Evaluate fairly using job-related criteria. Candidate data is shared only with consent and retained according to your configured policy.
                      </p>
                      <Link href="/help" className="fm-btn fm-btn--sm-outline">
                        <span>Contact support</span>
                        <Icon name="next" size={14} />
                      </Link>
                    </Card>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </AppShell>
  );
}

export default function StartupEmployerPage() {
  return (
    <ToastProvider>
      <EmployerPageContent />
    </ToastProvider>
  );
}
