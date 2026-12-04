'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import {
  DEPARTMENT_OPTIONS,
  EMPLOYMENT_TYPE_OPTIONS,
  VISIBILITY_OPTIONS,
  WORK_MODE_OPTIONS,
  errorMessage,
  extractFieldErrors,
  labelFor,
} from '../../startup-hiring-shared';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  Switch,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { JobEditorSkeleton } from './loading';

type SelectedSkill = {
  skill_id: string;
  name: string;
  is_required?: boolean;
};

function JobEditorContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const editJobId = searchParams?.get('jobId') || '';
  const { user } = useAuth() as { user: { id?: string; display_name?: string; avatar_url?: string } | null };
  const { toast } = useToast();

  const [org, setOrg] = useState<any>(null);
  const [orgState, setOrgState] = useState<'loading' | 'ready' | 'error' | 'empty'>('loading');
  const [orgError, setOrgError] = useState('');
  const [orgReloadKey, setOrgReloadKey] = useState(0);

  const [loading, setLoading] = useState(Boolean(editJobId));
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');

  const [title, setTitle] = useState('');
  const [department, setDepartment] = useState('engineering');
  const [employmentType, setEmploymentType] = useState('full_time');
  const [workMode, setWorkMode] = useState('remote');
  const [location, setLocation] = useState('Remote · India');
  const [description, setDescription] = useState('');
  const [responsibilities, setResponsibilities] = useState('');
  const [requirements, setRequirements] = useState('');
  const [whatWeOffer, setWhatWeOffer] = useState('');
  const [salaryMin, setSalaryMin] = useState('');
  const [salaryMax, setSalaryMax] = useState('');
  const [showSalaryPublicly, setShowSalaryPublicly] = useState(true);
  const [blindReview, setBlindReview] = useState(false);
  const [visibility, setVisibility] = useState('public');
  const [fairHiring, setFairHiring] = useState(true);
  const [skillQuery, setSkillQuery] = useState('');
  const [skillResults, setSkillResults] = useState<any[]>([]);
  const [selectedSkills, setSelectedSkills] = useState<SelectedSkill[]>([]);
  const [jobStatus, setJobStatus] = useState('draft');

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
  const isAdmin = myRole === 'owner' || myRole === 'admin';

  useEffect(() => {
    if (!org?.id || !editJobId || !isAdmin) {
      setLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    setLoading(true);
    setLoadError('');
    api.jobs
      .get(org.id, editJobId, controller.signal)
      .then((job) => {
        if (controller.signal.aborted) return;
        setTitle(job.title || '');
        setDepartment(job.department || 'engineering');
        setEmploymentType(job.employment_type || 'full_time');
        setWorkMode(job.work_mode || 'remote');
        setLocation(job.location || '');
        setDescription(job.description || '');
        setResponsibilities(job.responsibilities || '');
        setRequirements(job.requirements || '');
        setWhatWeOffer(job.what_we_offer || '');
        setSalaryMin(job.salary_min != null ? String(job.salary_min) : '');
        setSalaryMax(job.salary_max != null ? String(job.salary_max) : '');
        setShowSalaryPublicly(Boolean(job.show_salary_publicly));
        setBlindReview(Boolean(job.blind_review_enabled));
        setVisibility(job.visibility || 'public');
        setFairHiring(Boolean(job.fair_hiring_confirmed));
        setJobStatus(job.status || 'draft');
        setSelectedSkills(
          (job.skills || []).map((s: any) => ({
            skill_id: s.skill_id,
            name: s.name,
            is_required: s.is_required,
          }))
        );
        setLoading(false);
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setLoadError(errorMessage(e, 'Could not load job for editing.'));
        setLoading(false);
      });
    return () => controller.abort();
  }, [org?.id, editJobId, isAdmin]);

  useEffect(() => {
    const q = skillQuery.trim();
    if (!q) {
      setSkillResults([]);
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api.skills
        .search({ q, limit: 8, signal: controller.signal })
        .then((rows) => {
          if (!controller.signal.aborted) setSkillResults(rows || []);
        })
        .catch(() => {});
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [skillQuery]);

  const handleSave = async (publishAfter: boolean) => {
    if (!org?.id) return;
    setSaving(true);
    setFieldErrors({});
    setFormError('');
    const payload: any = {
      title: title.trim(),
      department,
      employment_type: employmentType,
      work_mode: workMode,
      location: location.trim() || null,
      description: description.trim() || null,
      responsibilities: responsibilities.trim() || null,
      requirements: requirements.trim() || null,
      what_we_offer: whatWeOffer.trim() || null,
      salary_min: salaryMin.trim() || null,
      salary_max: salaryMax.trim() || null,
      show_salary_publicly: showSalaryPublicly,
      visibility,
      fair_hiring_confirmed: fairHiring,
      skills: selectedSkills.map((s) => ({
        skill_id: s.skill_id,
        is_required: s.is_required !== false,
      })),
    };

    try {
      const savedJob = editJobId
        ? await api.jobs.update(org.id, editJobId, payload)
        : await api.jobs.create(org.id, payload);

      if (blindReview && !savedJob.blind_review_enabled) {
        await api.applicants.settings(org.id, savedJob.id, { blind_review_enabled: true });
      }
      if (publishAfter && savedJob.status !== 'open') {
        await api.jobs.publish(org.id, savedJob.id);
        toast({ title: 'Job published.' });
      } else {
        toast({ title: editJobId ? 'Job updated.' : 'Job draft saved.' });
      }
      router.push(`/startup/hiring/${savedJob.id}`);
    } catch (e) {
      setFieldErrors(extractFieldErrors(e) as Record<string, string>);
      setFormError(errorMessage(e, 'Could not save job.'));
    } finally {
      setSaving(false);
    }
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

  const textareaStyle: React.CSSProperties = {
    width: '100%',
    padding: '10px 12px',
    borderRadius: 'var(--fm-r-sm)',
    border: '1px solid var(--fm-border)',
    background: 'var(--fm-surface)',
    color: 'var(--fm-ink)',
    fontSize: 14,
    marginTop: 6,
    lineHeight: 1.5,
  };

  return (
    <AppShell
      role="startup"
      userName={user?.display_name || undefined}
      userAvatarUrl={user?.avatar_url || undefined}
    >
      {orgState === 'loading' || loading ? (
        <JobEditorSkeleton />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Startup', href: '/startup/dashboard' },
              { label: 'Hiring', href: '/startup/hiring' },
              { label: editJobId ? 'Edit job post' : 'Create a job post' },
            ]}
            title={editJobId ? 'Edit job post' : 'Create a job post'}
            subtitle="Tell candidates what the role involves and what success looks like."
            actions={
              <>
                <Link href="/startup/hiring" className="fm-btn fm-btn--ghost">
                  Back to hiring
                </Link>
                {orgState === 'ready' && isAdmin && !loadError && (
                  <Button variant="ghost" loading={saving} onClick={() => handleSave(false)}>
                    {saving ? 'Saving…' : 'Save draft'}
                  </Button>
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
                description="Create or join a startup organization to post jobs."
                actionLabel="Set up your startup"
                actionHref="/onboarding"
              />
            </Card>
          ) : !isAdmin ? (
            <Card variant="lg">
              <EmptyState
                icon="hiring"
                title="Restricted"
                description="Only startup owners and admins can create or edit job posts."
                actionLabel="Back to hiring"
                actionHref="/startup/hiring"
              />
            </Card>
          ) : loadError ? (
            <Card variant="warn">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Icon name="warning" size={18} />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load job details</div>
                    <div style={{ fontSize: 13, color: 'var(--fm-amber-ink)', marginTop: 2 }}>{loadError}</div>
                  </div>
                </div>
                <Link href="/startup/hiring" className="fm-btn fm-btn--dark">
                  Back to hiring
                </Link>
              </div>
            </Card>
          ) : (
            <>
              {formError && (
                <Card variant="warn" role="alert">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, fontWeight: 600 }}>
                    <Icon name="warning" size={18} />
                    <span>{formError}</span>
                  </div>
                </Card>
              )}

              <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSave(true);
                  }}
                  style={{ flex: '1.5 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}
                >
                  <Card variant="lg" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <h2 className="fm-section-title">Basics</h2>
                    <div>
                      <label htmlFor="fm-job-title" style={{ fontSize: 13, fontWeight: 600 }}>Job title</label>
                      <input
                        id="fm-job-title"
                        required
                        minLength={1}
                        maxLength={200}
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="e.g. Backend Engineer"
                        style={inputStyle}
                      />
                      {fieldErrors.title && (
                        <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>{fieldErrors.title}</p>
                      )}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
                      <div>
                        <label htmlFor="fm-job-dept" style={{ fontSize: 13, fontWeight: 600 }}>Department</label>
                        <select id="fm-job-dept" value={department} onChange={(e) => setDepartment(e.target.value)} style={inputStyle}>
                          {DEPARTMENT_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>{o.label}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="fm-job-type" style={{ fontSize: 13, fontWeight: 600 }}>Employment type</label>
                        <select id="fm-job-type" value={employmentType} onChange={(e) => setEmploymentType(e.target.value)} style={inputStyle}>
                          {EMPLOYMENT_TYPE_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>{o.label}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="fm-job-mode" style={{ fontSize: 13, fontWeight: 600 }}>Work mode</label>
                        <select id="fm-job-mode" value={workMode} onChange={(e) => setWorkMode(e.target.value)} style={inputStyle}>
                          {WORK_MODE_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>{o.label}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="fm-job-loc" style={{ fontSize: 13, fontWeight: 600 }}>Location</label>
                        <input
                          id="fm-job-loc"
                          value={location}
                          onChange={(e) => setLocation(e.target.value)}
                          placeholder="e.g. Bengaluru / Remote"
                          style={inputStyle}
                        />
                      </div>
                    </div>
                  </Card>

                  <Card variant="lg" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <h2 className="fm-section-title">Description</h2>
                    <div>
                      <label htmlFor="fm-job-desc" style={{ fontSize: 13, fontWeight: 600 }}>About the role</label>
                      <textarea
                        id="fm-job-desc"
                        rows={3}
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="Describe the role and its impact."
                        style={textareaStyle}
                      />
                      {fieldErrors.description && (
                        <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>{fieldErrors.description}</p>
                      )}
                    </div>
                    <div>
                      <label htmlFor="fm-job-resp" style={{ fontSize: 13, fontWeight: 600 }}>What you&apos;ll do</label>
                      <textarea
                        id="fm-job-resp"
                        rows={3}
                        value={responsibilities}
                        onChange={(e) => setResponsibilities(e.target.value)}
                        placeholder="List responsibilities."
                        style={textareaStyle}
                      />
                    </div>
                    <div>
                      <label htmlFor="fm-job-req" style={{ fontSize: 13, fontWeight: 600 }}>What we&apos;re looking for</label>
                      <textarea
                        id="fm-job-req"
                        rows={3}
                        value={requirements}
                        onChange={(e) => setRequirements(e.target.value)}
                        placeholder="Share essential skills and experience."
                        style={textareaStyle}
                      />
                    </div>
                    <div>
                      <label htmlFor="fm-job-offer" style={{ fontSize: 13, fontWeight: 600 }}>What we offer</label>
                      <textarea
                        id="fm-job-offer"
                        rows={3}
                        value={whatWeOffer}
                        onChange={(e) => setWhatWeOffer(e.target.value)}
                        placeholder="Compensation, benefits and flexibility."
                        style={textareaStyle}
                      />
                    </div>
                  </Card>

                  <Card variant="lg" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <h2 className="fm-section-title">Requirements &amp; compensation</h2>
                    <div>
                      <label htmlFor="fm-job-skills" style={{ fontSize: 13, fontWeight: 600 }}>Must-have skills</label>
                      <input
                        id="fm-job-skills"
                        value={skillQuery}
                        onChange={(e) => setSkillQuery(e.target.value)}
                        placeholder="Search skills to add…"
                        style={inputStyle}
                      />
                      {skillResults.length > 0 && (
                        <div
                          style={{
                            marginTop: 8,
                            display: 'flex',
                            flexWrap: 'wrap',
                            gap: 6,
                            padding: 10,
                            borderRadius: 'var(--fm-r-sm)',
                            border: '1px solid var(--fm-border)',
                            background: 'var(--fm-bg)',
                          }}
                        >
                          {skillResults
                            .filter((s) => !selectedSkills.some((x) => x.skill_id === s.id))
                            .map((s) => (
                              <button
                                key={s.id}
                                type="button"
                                onClick={() => {
                                  setSelectedSkills((prev) => [
                                    ...prev,
                                    { skill_id: s.id, name: s.name, is_required: true },
                                  ]);
                                  setSkillQuery('');
                                  setSkillResults([]);
                                }}
                                className="fm-btn fm-btn--sm-outline"
                              >
                                + {s.name}
                              </button>
                            ))}
                        </div>
                      )}
                      {selectedSkills.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                          {selectedSkills.map((s) => (
                            <Badge key={s.skill_id} variant="soft">
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                <span>{s.name}</span>
                                <button
                                  type="button"
                                  aria-label={`Remove ${s.name}`}
                                  onClick={() =>
                                    setSelectedSkills((prev) => prev.filter((x) => x.skill_id !== s.skill_id))
                                  }
                                  style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', color: 'inherit', display: 'inline-flex' }}
                                >
                                  <Icon name="close" size={12} />
                                </button>
                              </span>
                            </Badge>
                          ))}
                        </div>
                      )}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
                      <div>
                        <label htmlFor="fm-job-smin" style={{ fontSize: 13, fontWeight: 600 }}>Minimum annual salary (INR)</label>
                        <input
                          id="fm-job-smin"
                          type="number"
                          min="0"
                          value={salaryMin}
                          onChange={(e) => setSalaryMin(e.target.value)}
                          placeholder="e.g. 1200000"
                          style={inputStyle}
                        />
                      </div>
                      <div>
                        <label htmlFor="fm-job-smax" style={{ fontSize: 13, fontWeight: 600 }}>Maximum annual salary (INR)</label>
                        <input
                          id="fm-job-smax"
                          type="number"
                          min="0"
                          value={salaryMax}
                          onChange={(e) => setSalaryMax(e.target.value)}
                          placeholder="e.g. 1800000"
                          style={inputStyle}
                        />
                      </div>
                    </div>
                    {fieldErrors.salary_max && (
                      <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: 0 }}>{fieldErrors.salary_max}</p>
                    )}

                    <Switch
                      label="Show salary publicly"
                      checked={showSalaryPublicly}
                      onCheckedChange={setShowSalaryPublicly}
                    />
                  </Card>

                  <Card variant="lg" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <h2 className="fm-section-title">Hiring process &amp; publish settings</h2>
                    <Switch
                      label="Enable blind review for first screening"
                      checked={blindReview}
                      onCheckedChange={setBlindReview}
                    />
                    <Switch
                      label="I confirm this role follows fair hiring practices (required to publish)"
                      checked={fairHiring}
                      onCheckedChange={setFairHiring}
                    />
                    <div>
                      <label htmlFor="fm-job-vis" style={{ fontSize: 13, fontWeight: 600 }}>Visibility</label>
                      <select
                        id="fm-job-vis"
                        value={visibility}
                        onChange={(e) => setVisibility(e.target.value)}
                        style={inputStyle}
                      >
                        {VISIBILITY_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>{o.label}</option>
                        ))}
                      </select>
                    </div>
                  </Card>

                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 10 }}>
                    <Button variant="ghost" loading={saving} onClick={() => handleSave(false)}>
                      Save draft
                    </Button>
                    <Button type="submit" variant="dark" loading={saving}>
                      {saving ? 'Saving…' : jobStatus === 'open' ? 'Save changes' : 'Save & publish'}
                    </Button>
                  </div>
                </form>

                {/* Live candidate preview */}
                <aside style={{ flex: '1 1 320px', minWidth: 0, position: 'sticky', top: 24 }}>
                  <Card variant="lg">
                    <div className="fm-eyebrow" style={{ marginBottom: 12 }}>
                      Candidate preview
                    </div>
                    <div
                      style={{
                        padding: 16,
                        borderRadius: 'var(--fm-r-md)',
                        border: '1px solid var(--fm-border)',
                        background: 'var(--fm-bg)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <Avatar name={org.name || 'Startup'} size={42} />
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 14 }}>{org.name}</div>
                          <div className="fm-muted" style={{ fontSize: 12 }}>
                            {org.verification_status === 'verified' ? 'Verified startup' : 'Startup'}
                          </div>
                        </div>
                      </div>

                      <div className="fm-display" style={{ fontSize: 22, fontWeight: 700, marginTop: 14 }}>
                        {title || 'Your job title'}
                      </div>
                      <div className="fm-muted" style={{ fontSize: 12, marginTop: 4 }}>
                        {labelFor(DEPARTMENT_OPTIONS, department)} ·{' '}
                        {labelFor(EMPLOYMENT_TYPE_OPTIONS, employmentType)} · {location || 'Remote'}
                      </div>

                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
                        <Badge variant="neutral">{labelFor(EMPLOYMENT_TYPE_OPTIONS, employmentType)}</Badge>
                        <Badge variant="neutral">{labelFor(WORK_MODE_OPTIONS, workMode)}</Badge>
                      </div>

                      <div style={{ fontWeight: 700, fontSize: 13, marginTop: 16 }}>About the role</div>
                      <p className="fm-muted" style={{ fontSize: 12, margin: '4px 0 0', whiteSpace: 'pre-line', lineHeight: 1.5 }}>
                        {description || 'Your job description preview will appear here as you write.'}
                      </p>

                      <div style={{ fontWeight: 700, fontSize: 13, marginTop: 14 }}>What we&apos;re looking for</div>
                      <p className="fm-muted" style={{ fontSize: 12, margin: '4px 0 16px', whiteSpace: 'pre-line', lineHeight: 1.5 }}>
                        {requirements || 'Add clear and inclusive must-have criteria.'}
                      </p>

                      <Button variant="dark" disabled style={{ width: '100%' }}>
                        Apply for this job
                      </Button>
                    </div>
                  </Card>
                </aside>
              </div>
            </>
          )}
        </div>
      )}
    </AppShell>
  );
}

export default function StartupJobEditorPage() {
  return (
    <ToastProvider>
      <JobEditorContent />
    </ToastProvider>
  );
}
