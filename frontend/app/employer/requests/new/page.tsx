'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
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
import { api, ApiError, type OrganizationRead, type UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { jobError } from '@/components/employer-jobs-workspace';
import { FieldError, fieldErrorsFrom } from '@/components/async-state';
import { useCareerResource } from '@/components/career-data';
import { formatMoney } from '@/lib/mentorship-labels';
import { EmployerNewRequestSkeletonContent } from './loading';

type MemberItem = Awaited<ReturnType<typeof api.organizations.members>>['items'][number];
type AuthUser = UserMeRead & {
  organizations?: Array<{ type?: string; membership_type?: string }>;
};

const DEPARTMENTS: Array<[string, string]> = [
  ['engineering', 'Engineering'],
  ['product', 'Product'],
  ['design', 'Design'],
  ['sales', 'Sales'],
  ['marketing', 'Marketing'],
  ['operations', 'Operations'],
  ['finance', 'Finance'],
  ['people', 'People'],
  ['legal', 'Legal'],
  ['support', 'Support'],
  ['other', 'Other'],
];

const MAX_SKILLS = 20;

function requestFieldErrors(err: unknown): Record<string, string> {
  const out = fieldErrorsFrom(err) as Record<string, string>;
  const apiErr = err as { details?: Array<{ loc?: unknown[]; msg?: string }> } | undefined;
  if (apiErr && Array.isArray(apiErr.details)) {
    for (const d of apiErr.details) {
      const loc = Array.isArray(d.loc) ? d.loc : [];
      if (loc[1] === 'skills' && !out.skills) out.skills = d.msg || 'Invalid skill.';
    }
  }
  return out;
}

function requestError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) {
      return error.message || 'You do not have permission to create hiring requests in this organization.';
    }
    return error.message;
  }
  return 'Could not connect. Please try again.';
}

function NewHiringRequestInner({
  org,
  orgs,
  onSwitchOrg,
}: {
  org: OrganizationRead;
  orgs: OrganizationRead[];
  onSwitchOrg: (orgId: string) => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const canWrite = Boolean(org && ['owner', 'admin'].includes(org.my_role ?? ''));
  const isViewer = org.my_role === 'viewer';
  const href = useCallback(
    (path: string) => `${path}${path.includes('?') ? '&' : '?'}org_id=${encodeURIComponent(org.id)}`,
    [org.id],
  );

  const [roleTitle, setRoleTitle] = useState('');
  const [department, setDepartment] = useState('');
  const [headcount, setHeadcount] = useState<number | string>(1);
  const [urgency, setUrgency] = useState('normal');
  const [whyNow, setWhyNow] = useState('growth');
  const [budget, setBudget] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [employmentType, setEmploymentType] = useState('full_time');
  const [workMode, setWorkMode] = useState('hybrid');
  const [hiringManager, setHiringManager] = useState('');
  const [approver, setApprover] = useState('');
  const [justification, setJustification] = useState('');

  const [skills, setSkills] = useState<string[]>([]);
  const [newSkill, setNewSkill] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  const membersRes = useCareerResource(`request-members:${org.id}`, (signal: AbortSignal) =>
    isViewer ? Promise.resolve(null) : api.organizations.members(org.id, { status: 'active', limit: 100 }, signal),
  );
  const members = ((membersRes.data?.items || []) as MemberItem[]).filter((m) => m.role !== 'viewer');
  const approvers = members.filter((m) => m.role === 'owner' || m.role === 'admin');
  const approverName = approvers.find((m) => m.user_id === approver)?.display_name;

  const handleAddSkill = (e: React.SyntheticEvent) => {
    e.preventDefault();
    const name = newSkill.trim().replace(/\s+/g, ' ');
    if (!name) return;
    if (skills.some((s) => s.toLowerCase() === name.toLowerCase())) {
      setNewSkill('');
      return;
    }
    if (skills.length >= MAX_SKILLS) {
      setErrors((prev) => ({ ...prev, skills: `Up to ${MAX_SKILLS} competencies.` }));
      return;
    }
    setSkills([...skills, name]);
    setNewSkill('');
  };

  const handleRemoveSkill = (skillToRemove: string) => {
    setSkills(skills.filter((s) => s !== skillToRemove));
  };

  const save = async (submit: boolean) => {
    setBusy(true);
    setErrors({});
    setFormError('');
    const body: Parameters<typeof api.hiringRequests.create>[1] = {
      role_title: roleTitle,
      department: (department || null) as Parameters<typeof api.hiringRequests.create>[1]['department'],
      headcount: Number(headcount) || 1,
      urgency: urgency as Parameters<typeof api.hiringRequests.create>[1]['urgency'],
      why_now: (whyNow || null) as Parameters<typeof api.hiringRequests.create>[1]['why_now'],
      justification: justification.trim() || null,
      budget_amount: budget.trim() === '' ? null : budget.trim(),
      currency: 'INR',
      target_start: targetDate || null,
      employment_type: employmentType as Parameters<typeof api.hiringRequests.create>[1]['employment_type'],
      work_mode: workMode as Parameters<typeof api.hiringRequests.create>[1]['work_mode'],
      hiring_manager_id: hiringManager || null,
      skills,
      submit,
    };
    if (canWrite && approver) body.approver_id = approver;
    try {
      await api.hiringRequests.create(org.id, body);
      toast({
        title: submit ? 'Hiring request submitted for approval.' : 'Draft hiring request saved.',
      });
      setTimeout(() => router.push(href('/employer/hiring')), 900);
    } catch (error) {
      const fields = requestFieldErrors(error);
      setErrors(fields);
      setFormError(
        Object.keys(fields).length ? 'Please fix the highlighted fields.' : requestError(error),
      );
      setBusy(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    save(true);
  };

  const projected =
    budget.trim() !== '' && !Number.isNaN(Number(budget))
      ? formatMoney(Number(budget) * (Number(headcount) || 1), 'INR')
      : null;

  if (isViewer) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Employer', href: '/employer/dashboard' },
            { label: 'Hiring Overview', href: href('/employer/hiring') },
            { label: 'New Hiring Request' },
          ]}
          title="Create Internal Hiring Request"
          subtitle={`${org.name} · Headcount proposals`}
        />
        <Banner>Viewers cannot create hiring requests.</Banner>
      </div>
    );
  }

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Employer', href: '/employer/dashboard' },
          { label: 'Hiring Overview', href: href('/employer/hiring') },
          { label: 'New Hiring Request' },
        ]}
        title="Create Internal Hiring Request"
        subtitle={`${org.name} · Propose a new headcount need and route it through team budget sign-off before publishing a live job post.`}
        actions={
          <>
            {orgs.length > 1 && (
              <select
                aria-label="Switch organization"
                value={org.id}
                onChange={(e) => onSwitchOrg(e.target.value)}
                className="fm-input"
                style={{ width: 'auto', minHeight: 44 }}
              >
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            )}
            <Link href={href('/employer/hiring')} className="fm-btn fm-btn--ghost">
              Cancel
            </Link>
          </>
        }
      />

      {formError && <Banner>{formError}</Banner>}

      <form onSubmit={handleSubmit} style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        {/* Main Form Column */}
        <div style={{ flex: '1.5 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <h2 className="fm-card-title" style={{ margin: '0 0 14px' }}>
              Role Overview & Justification
            </h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <label htmlFor="req-title" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                    Proposed Role Title *
                  </label>
                  <input
                    id="req-title"
                    type="text"
                    required
                    value={roleTitle}
                    onChange={(e) => setRoleTitle(e.target.value)}
                    placeholder="e.g. Lead Frontend Architect"
                    maxLength={160}
                    aria-invalid={Boolean(errors.role_title)}
                    className="fm-input"
                  />
                  <FieldError>{errors.role_title}</FieldError>
                </div>

                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <label htmlFor="req-dept" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                    Department / Function
                  </label>
                  <select
                    id="req-dept"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    aria-invalid={Boolean(errors.department)}
                    className="fm-input"
                  >
                    <option value="">Select a department</option>
                    {DEPARTMENTS.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <FieldError>{errors.department}</FieldError>
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
                <div style={{ flex: '1 1 140px', minWidth: 0 }}>
                  <label htmlFor="req-headcount" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                    Target Headcount
                  </label>
                  <input
                    id="req-headcount"
                    type="number"
                    min={1}
                    max={100}
                    value={headcount}
                    onChange={(e) => setHeadcount(e.target.value)}
                    aria-invalid={Boolean(errors.headcount)}
                    className="fm-input"
                  />
                  <FieldError>{errors.headcount}</FieldError>
                </div>

                <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                  <label htmlFor="req-urgency" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                    Urgency Level
                  </label>
                  <select
                    id="req-urgency"
                    value={urgency}
                    onChange={(e) => setUrgency(e.target.value)}
                    className="fm-input"
                  >
                    <option value="low">Low (Backlog / Pipeline)</option>
                    <option value="normal">Medium (Q1 Expansion)</option>
                    <option value="high">High (Immediate Backfill)</option>
                    <option value="urgent">Urgent (Critical Path)</option>
                  </select>
                  <FieldError>{errors.urgency}</FieldError>
                </div>

                <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                  <label htmlFor="req-why" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                    Business Driver (&quot;Why Now&quot;)
                  </label>
                  <select
                    id="req-why"
                    value={whyNow}
                    onChange={(e) => setWhyNow(e.target.value)}
                    className="fm-input"
                  >
                    <option value="growth">Growth & Scaling</option>
                    <option value="replacement">Replacement / Backfill</option>
                    <option value="new_project">New Product Milestone</option>
                    <option value="skill_gap">Specialized Skill Gap</option>
                  </select>
                  <FieldError>{errors.why_now}</FieldError>
                </div>
              </div>

              <div>
                <label htmlFor="req-justification" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                  Business Justification & Impact
                </label>
                <textarea
                  id="req-justification"
                  rows={3}
                  value={justification}
                  onChange={(e) => setJustification(e.target.value)}
                  placeholder="Describe why this hire is critical to your team's quarterly OKRs..."
                  maxLength={2000}
                  aria-invalid={Boolean(errors.justification)}
                  className="fm-input"
                  style={{ minHeight: 90, paddingTop: 10, paddingBottom: 10 }}
                />
                <FieldError>{errors.justification}</FieldError>
              </div>
            </div>
          </Card>

          <Card>
            <h2 className="fm-card-title" style={{ margin: '0 0 14px' }}>
              Budget & Employment Terms
            </h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
                <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                  <label htmlFor="req-budget" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                    Maximum Annual CTC Budget (₹)
                  </label>
                  <input
                    id="req-budget"
                    type="number"
                    min={0}
                    step="1"
                    inputMode="numeric"
                    value={budget}
                    onChange={(e) => setBudget(e.target.value)}
                    placeholder="e.g. 2400000"
                    aria-invalid={Boolean(errors.budget_amount)}
                    className="fm-input"
                  />
                  <FieldError>{errors.budget_amount}</FieldError>
                </div>

                <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                  <label htmlFor="req-target-date" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                    Target Joining Date
                  </label>
                  <input
                    id="req-target-date"
                    type="date"
                    value={targetDate}
                    onChange={(e) => setTargetDate(e.target.value)}
                    aria-invalid={Boolean(errors.target_start)}
                    className="fm-input"
                  />
                  <FieldError>{errors.target_start}</FieldError>
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
                <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                  <label htmlFor="req-emp-type" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                    Employment Agreement
                  </label>
                  <select
                    id="req-emp-type"
                    value={employmentType}
                    onChange={(e) => setEmploymentType(e.target.value)}
                    className="fm-input"
                  >
                    <option value="full_time">Full-time Permanent</option>
                    <option value="part_time">Part-time</option>
                    <option value="contract">Fixed-term Contract</option>
                    <option value="temporary">Temporary</option>
                    <option value="internship">Paid Internship</option>
                  </select>
                  <FieldError>{errors.employment_type}</FieldError>
                </div>

                <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                  <label htmlFor="req-work-mode" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                    Work Location & Mode
                  </label>
                  <select
                    id="req-work-mode"
                    value={workMode}
                    onChange={(e) => setWorkMode(e.target.value)}
                    className="fm-input"
                  >
                    <option value="hybrid">Hybrid</option>
                    <option value="remote">100% Remote</option>
                    <option value="onsite">On-site</option>
                  </select>
                  <FieldError>{errors.work_mode}</FieldError>
                </div>
              </div>

              <div>
                <label htmlFor="req-skill-input" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                  Key Competencies & Must-Haves
                </label>
                {skills.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                    {skills.map((s) => (
                      <Badge key={s} variant="soft">
                        <span>{s}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveSkill(s)}
                          aria-label={`Remove skill ${s}`}
                          style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', display: 'inline-flex', color: 'inherit' }}
                        >
                          <Icon name="close" size={12} />
                        </button>
                      </Badge>
                    ))}
                  </div>
                )}
                <div style={{ display: 'flex', gap: 10 }}>
                  <input
                    id="req-skill-input"
                    type="text"
                    value={newSkill}
                    maxLength={80}
                    onChange={(e) => setNewSkill(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddSkill(e);
                    }}
                    placeholder="Add another required competency..."
                    className="fm-input"
                    style={{ flex: 1 }}
                  />
                  <Button variant="ghost" onClick={handleAddSkill}>
                    <Icon name="add" size={16} />
                    Add
                  </Button>
                </div>
                <FieldError>{errors.skills}</FieldError>
              </div>
            </div>
          </Card>

          <Card>
            <h2 className="fm-card-title" style={{ margin: '0 0 14px' }}>
              Stakeholders & Approvers
            </h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <label htmlFor="req-manager" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                  Hiring Manager
                </label>
                <select
                  id="req-manager"
                  value={hiringManager}
                  onChange={(e) => setHiringManager(e.target.value)}
                  disabled={membersRes.loading}
                  aria-invalid={Boolean(errors.hiring_manager_id)}
                  className="fm-input"
                >
                  <option value="">{membersRes.loading ? 'Loading team…' : 'Not assigned yet'}</option>
                  {members.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.display_name}
                      {m.title ? ` (${m.title})` : ''}
                    </option>
                  ))}
                </select>
                <FieldError>{errors.hiring_manager_id}</FieldError>
              </div>

              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <label htmlFor="req-approvers" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                  Approver
                </label>
                <select
                  id="req-approvers"
                  value={approver}
                  onChange={(e) => setApprover(e.target.value)}
                  disabled={!canWrite || membersRes.loading}
                  aria-invalid={Boolean(errors.approver_id)}
                  className="fm-input"
                >
                  <option value="">Any owner or admin</option>
                  {approvers.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.display_name} ({m.role === 'owner' ? 'Owner' : 'Admin'})
                    </option>
                  ))}
                </select>
                {!canWrite && (
                  <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                    Owners and admins designate approvers.
                  </p>
                )}
                <FieldError>{errors.approver_id}</FieldError>
              </div>
            </div>

            {Boolean(membersRes.error) && (
              <div style={{ marginTop: 12 }}>
                <Banner
                  action={
                    <Button variant="sm" onClick={membersRes.reload}>
                      Retry
                    </Button>
                  }
                >
                  <strong>Could not load your team.</strong> {requestError(membersRes.error)}
                </Banner>
              </div>
            )}
          </Card>

          <Card>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <Button type="submit" variant="primary" loading={busy}>
                <Icon name="done" size={16} />
                {busy ? 'Saving…' : 'Submit for Approval'}
              </Button>
              <Button variant="ghost" onClick={() => save(false)} disabled={busy}>
                Save Draft
              </Button>
              <Link href={href('/employer/hiring')} className="fm-btn fm-btn--ghost">
                Cancel
              </Link>
            </div>
          </Card>
        </div>

        {/* Right Summary Panel */}
        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <h2 className="fm-card-title" style={{ margin: '0 0 12px' }}>
              Plan & Budget Impact
            </h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ color: 'var(--fm-muted)' }}>Projected Annual CTC</span>
                <strong style={{ color: 'var(--fm-ink)' }}>
                  {projected ? `${projected} (${Number(headcount) || 1} × budget)` : 'Enter a budget'}
                </strong>
              </div>
              <p style={{ margin: 0, paddingTop: 10, borderTop: '1px solid var(--fm-border)', fontSize: 12, color: 'var(--fm-muted)', lineHeight: 1.55 }}>
                {approverName
                  ? `${approverName} approves this request`
                  : 'Any owner or admin can approve this request'}
                . Once approved, an owner or admin converts it into a draft job — nothing is published until then.
              </p>
            </div>
          </Card>

          <Card variant="soft">
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 13, color: 'var(--fm-muted)' }}>
              <Icon name="trust" size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <p style={{ margin: 0, lineHeight: 1.5 }}>
                  Headcount requests follow your organization’s budget and fair-hiring approval workflow.
                </p>
                <Link href="/employer/trust" className="fm-link" style={{ display: 'inline-block', marginTop: 6, fontSize: 13 }}>
                  Trust & Safety Guidelines
                </Link>
              </div>
            </div>
          </Card>
        </div>
      </form>
    </div>
  );
}

function EmployerNewHiringRequestContent() {
  const { user, loading: authLoading, hasRole } = useAuth() as {
    user: AuthUser | null;
    loading: boolean;
    hasRole: (role: string) => boolean;
  };
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const selectedOrgId = params.get('org_id');

  const allowed =
    hasRole('employer') ||
    Boolean(
      user?.organizations?.some((o) =>
        ['employer'].includes(String(o.type || o.membership_type || '')),
      ),
    );

  const [orgState, setOrgState] = useState<{
    loading: boolean;
    orgs: OrganizationRead[];
    error: string;
  }>({ loading: true, orgs: [], error: '' });
  const [orgRetry, setOrgRetry] = useState(0);

  useEffect(() => {
    if (authLoading) return;
    if (!user || !allowed) {
      setOrgState({ loading: false, orgs: [], error: '' });
      return;
    }
    const controller = new AbortController();
    setOrgState({ loading: true, orgs: [], error: '' });
    api.organizations
      .mine(controller.signal)
      .then((orgs) => {
        if (!controller.signal.aborted) {
          setOrgState({
            loading: false,
            orgs: orgs.filter((o) => o.type === 'employer' && o.status === 'active'),
            error: '',
          });
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setOrgState({ loading: false, orgs: [], error: jobError(err) });
        }
      });
    return () => controller.abort();
  }, [authLoading, user, allowed, orgRetry]);

  const org = useMemo(() => {
    if (selectedOrgId) {
      return orgState.orgs.find((o) => o.id === selectedOrgId) ?? null;
    }
    return orgState.orgs.length === 1 ? orgState.orgs[0] : null;
  }, [orgState.orgs, selectedOrgId]);

  if (authLoading || orgState.loading) {
    return <EmployerNewRequestSkeletonContent />;
  }

  if (orgState.error) {
    return (
      <Banner
        action={
          <Button variant="sm" onClick={() => setOrgRetry((n) => n + 1)}>
            Retry
          </Button>
        }
      >
        <strong>Could not load your organizations.</strong> {orgState.error}
      </Banner>
    );
  }

  if (!orgState.orgs.length) {
    return (
      <Card variant="lg">
        <EmptyState
          icon="requests"
          title="No active employer organization"
          description="Create or activate an employer organization before creating a hiring request."
          actionLabel="View Organization Profile"
          actionHref="/employer/profile"
        />
      </Card>
    );
  }

  if (!org) {
    return (
      <Card variant="lg">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 420 }}>
          <label htmlFor="req-org-select" style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
            Organization
          </label>
          <select
            id="req-org-select"
            value=""
            onChange={(e) => router.push(`${pathname}?org_id=${encodeURIComponent(e.target.value)}`)}
            className="fm-input"
          >
            <option value="" disabled>
              Select an organization
            </option>
            {orgState.orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </div>
      </Card>
    );
  }

  return (
    <NewHiringRequestInner
      key={org.id}
      org={org}
      orgs={orgState.orgs}
      onSwitchOrg={(id) => router.push(`${pathname}?org_id=${encodeURIComponent(id)}`)}
    />
  );
}

export default function EmployerNewHiringRequestPage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<EmployerNewRequestSkeletonContent />}>
          <EmployerNewHiringRequestContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
