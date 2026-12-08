'use client';

/**
 * Step 15g: trust policies, their automatic checks (rules) and blocklists.
 * Support staff read everything and use the evaluation sandbox (the real
 * keyword / blocklist matcher, nothing stored); managers create and edit.
 */
import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  Drawer,
  EmptyState,
  Icon,
  PageHeader,
  ProgressBar,
  SearchPill,
  SkeletonRow,
  SkeletonTable,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import RoleGuard from '@/components/role-guard';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { fmtCount, fmtDate, fmtDateTime } from '../users/format';
import { POLICY_ACTION_LABEL, policyActionLabel, policyRef, ruleRef } from '../moderation/format';
import { AdminPoliciesSkeletonContent } from './loading';

type PolicyListItem = Awaited<ReturnType<typeof api.admin.policies.list>>['items'][number];
type PolicyPageData = Awaited<ReturnType<typeof api.admin.policies.list>>;
type PolicyDetail = Awaited<ReturnType<typeof api.admin.policies.get>>;
type PolicyRuleItem = Awaited<ReturnType<typeof api.admin.policies.listRules>>['items'][number];
type PolicyRulePage = Awaited<ReturnType<typeof api.admin.policies.listRules>>;
type BlocklistItem = Awaited<ReturnType<typeof api.admin.policies.listBlocklists>>['items'][number];
type BlocklistPage = Awaited<ReturnType<typeof api.admin.policies.listBlocklists>>;
type BlocklistDetail = Awaited<ReturnType<typeof api.admin.policies.getBlocklist>>;
type EvaluateResult = Awaited<ReturnType<typeof api.admin.policies.evaluate>>;

const LIST_LIMIT = 100;

const SURFACE_LABEL: Record<string, string> = {
  job_posting: 'Job Postings',
  screening_question: 'Screening Questions',
  message: 'Messages',
  offer_letter: 'Offer Letters',
  assessment: 'Assessment Prompts',
  profile: 'Profiles',
  mentorship_session: 'Mentorship Sessions',
  applicant_note: 'Applicant Notes',
  data_room: 'Data Rooms',
  review: 'Reviews',
};

const surfaceLabel = (s: string | null | undefined) =>
  (s && SURFACE_LABEL[s]) || (s ? String(s).replace(/_/g, ' ') : 'All surfaces');

const RULE_TYPE_LABEL: Record<string, string> = {
  keyword: 'Keyword Match',
  blocklist: 'Blocklist Match',
  regex: 'Pattern (not run yet)',
  classifier: 'Classifier (not run yet)',
  heuristic: 'Heuristic (not run yet)',
};

const EXECUTABLE_TYPES = new Set(['keyword', 'blocklist']);
const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'] as const;
const RULE_STATE_LABEL: Record<string, string> = {
  active: 'Live',
  paused: 'Paused',
  draft: 'Draft',
};
const POLICY_STATUS_LABEL: Record<string, string> = {
  active: 'Active',
  draft: 'Draft',
  retired: 'Retired',
};
const STRONG_ACTIONS = new Set(['remove', 'suspend', 'restrict', 'hide']);

const severityText = (s?: string | null) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '—');
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

function apiFieldErrors(err: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const e = err as {
    message?: string;
    details?: Array<{ loc?: unknown[]; msg?: string }> | { field?: string };
  };
  if (e && Array.isArray(e.details)) {
    for (const d of e.details) {
      const loc = (Array.isArray(d.loc) ? d.loc : []).filter(
        (p) => p !== 'body' && p !== 'query',
      );
      const key = loc.join('.');
      if (key && !out[key]) out[key] = d.msg || 'Invalid value.';
    }
  } else if (e?.details && !Array.isArray(e.details) && typeof e.details.field === 'string') {
    out[e.details.field] = e.message || 'Invalid value.';
  }
  return out;
}

function useSubmit(fields: string[]) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setErrors({});
    setFormError('');
    setSaving(true);
    try {
      await fn();
    } catch (err: unknown) {
      const found = apiFieldErrors(err);
      setErrors(found);
      const shown = Object.keys(found).some((k) => fields.includes(k.split('.')[0]));
      const e = err as {
        message?: string;
        details?: Array<{ loc?: unknown[]; msg?: string }>;
      };
      const bodyMsg = Array.isArray(e?.details)
        ? e.details.find((d) => Array.isArray(d.loc) && d.loc.every((x) => x === 'body'))?.msg
        : null;
      setFormError(
        shown
          ? ''
          : (bodyMsg && String(bodyMsg).replace(/^Value error, /, '')) ||
              e?.message ||
              'Could not save.',
      );
      setSaving(false);
    }
  };
  return { errors, formError, saving, run };
}

function PoliciesView() {
  const adminAuth = useAdminAuth() as unknown as {
    admin?: { name?: string | null; email?: string | null } | null;
    hasPermission?: (perm: string) => boolean;
  } | null;
  const admin = adminAuth?.admin ?? null;
  const canManage = adminAuth?.hasPermission ? adminAuth.hasPermission('policies.manage') : false;
  const { toast } = useToast();

  const [activeTab, setActiveTab] = useState('policies');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  const [policies, setPolicies] = useState<{
    loading: boolean;
    error: string;
    page: PolicyPageData | null;
  }>({ loading: true, error: '', page: null });
  const [rules, setRules] = useState<{
    loading: boolean;
    error: string;
    page: PolicyRulePage | null;
  }>({ loading: true, error: '', page: null });
  const [blocklists, setBlocklists] = useState<{
    loading: boolean;
    error: string;
    page: BlocklistPage | null;
  }>({ loading: true, error: '', page: null });

  const [selectedPolicyId, setSelectedPolicyId] = useState<string | null>(null);
  const [policyDetail, setPolicyDetail] = useState<PolicyDetail | null>(null);
  const [policyError, setPolicyError] = useState('');
  const [policyForm, setPolicyForm] = useState<'create' | PolicyDetail | null>(null);
  const [ruleForm, setRuleForm] = useState<'create' | PolicyRuleItem | null>(null);
  const [blocklistView, setBlocklistView] = useState<string | null>(null);
  const [togglingRule, setTogglingRule] = useState<string | null>(null);
  const [allPolicies, setAllPolicies] = useState<PolicyListItem[]>([]);

  useEffect(() => {
    const t = setTimeout(() => setSearchQuery(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    const controller = new AbortController();
    setPolicies((s) => ({ ...s, loading: true, error: '' }));
    api.admin.policies
      .list(
        { q: searchQuery || undefined, sort: 'severity_desc', limit: LIST_LIMIT },
        controller.signal,
      )
      .then((page) => {
        if (!controller.signal.aborted) setPolicies({ loading: false, error: '', page });
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setPolicies({
            loading: false,
            error: e?.message || 'Could not load the policies.',
            page: null,
          });
        }
      });
    return () => controller.abort();
  }, [searchQuery, reloadKey]);

  useEffect(() => {
    const controller = new AbortController();
    setRules((s) => ({ ...s, loading: true, error: '' }));
    setBlocklists((s) => ({ ...s, loading: true, error: '' }));
    api.admin.policies
      .listRules({ limit: LIST_LIMIT }, controller.signal)
      .then((page) => {
        if (!controller.signal.aborted) setRules({ loading: false, error: '', page });
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setRules({
            loading: false,
            error: e?.message || 'Could not load the rules.',
            page: null,
          });
        }
      });
    api.admin.policies
      .listBlocklists({ limit: LIST_LIMIT }, controller.signal)
      .then((page) => {
        if (!controller.signal.aborted) setBlocklists({ loading: false, error: '', page });
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setBlocklists({
            loading: false,
            error: e?.message || 'Could not load the blocklists.',
            page: null,
          });
        }
      });
    api.admin.policies
      .list({ sort: 'title_asc', limit: LIST_LIMIT }, controller.signal)
      .then((page) => {
        if (!controller.signal.aborted) setAllPolicies(page.items);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [reloadKey]);

  useEffect(() => {
    if (!selectedPolicyId) {
      setPolicyDetail(null);
      return undefined;
    }
    const controller = new AbortController();
    setPolicyError('');
    api.admin.policies
      .get(selectedPolicyId, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setPolicyDetail(res);
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setPolicyError(e?.message || 'Could not load this policy.');
        }
      });
    return () => controller.abort();
  }, [selectedPolicyId, reloadKey]);

  const policyItems = useMemo(() => policies.page?.items ?? [], [policies.page]);
  const ruleItems = useMemo(() => rules.page?.items ?? [], [rules.page]);
  const blocklistItems = useMemo(() => blocklists.page?.items ?? [], [blocklists.page]);
  const openPolicies = useMemo(
    () => allPolicies.filter((p) => p.status !== 'retired'),
    [allPolicies],
  );

  const toggleRule = useCallback(
    async (rule: PolicyRuleItem) => {
      const next = rule.state === 'active' ? 'paused' : 'active';
      setTogglingRule(rule.id);
      try {
        await api.admin.policies.updateRule(rule.id, {
          state: next,
          reason: next === 'active' ? 'Activating the check' : 'Pausing the check',
        });
        toast({ title: `${rule.name} ${next === 'active' ? 'is live' : 'paused'}` });
        reload();
      } catch (err: unknown) {
        const msg = (err as { message?: string })?.message;
        toast({ title: msg || 'The rule could not be updated.', variant: 'warn' });
      } finally {
        setTogglingRule(null);
      }
    },
    [reload, toast],
  );

  const tabLabel = (label: string, count?: number) =>
    typeof count === 'number' ? `${label} (${fmtCount(count)})` : label;

  const tabItems = [
    {
      value: 'policies',
      label: tabLabel('Policy Rules', policies.page?.counts?.total),
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 260px', maxWidth: 420 }}>
              <SearchPill
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                maxLength={100}
                placeholder="Search policies by title, category or full ID…"
                aria-label="Search policies"
              />
            </div>
            <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
              {policies.page
                ? `${fmtCount(policies.page.counts.active)} active · ${fmtCount(policies.page.counts.draft)} draft · ${fmtCount(policies.page.counts.retired)} retired`
                : ''}
            </span>
          </Card>

          {policies.loading && !policies.page ? (
            <div className="fm-row">
              {[0, 1].map((i) => (
                <Card key={i} style={{ flex: '1 1 360px', minWidth: 0 }}>
                  <SkeletonRow />
                  <SkeletonRow />
                </Card>
              ))}
            </div>
          ) : policies.error ? (
            <Banner
              action={
                <Button variant="sm" onClick={reload}>
                  Retry
                </Button>
              }
            >
              <strong>Could not load the policies.</strong> {policies.error}
            </Banner>
          ) : policyItems.length === 0 ? (
            <Card>
              <EmptyState
                icon="policies"
                title={searchQuery ? 'No policies match this search' : 'No policies yet'}
                description={
                  searchQuery
                    ? 'Search matches the title, the category, or a full policy ID.'
                    : 'Managers draft policies with Draft rule.'
                }
                actionLabel={searchQuery ? 'Clear search' : canManage ? 'Draft rule' : 'Check sandbox'}
                onAction={
                  searchQuery
                    ? () => setSearchInput('')
                    : canManage
                      ? () => setPolicyForm('create')
                      : () => setActiveTab('sandbox')
                }
              />
            </Card>
          ) : (
            <div className="fm-row">
              {policyItems.map((pol) => (
                <Card
                  key={pol.id}
                  style={{
                    flex: '1 1 380px',
                    minWidth: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 14,
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                      <Badge variant="soft">
                        {policyRef(pol.id)} · v{pol.version}
                      </Badge>
                      <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                        {pol.effective_date
                          ? `Effective: ${fmtDate(pol.effective_date)}`
                          : 'No effective date'}
                      </span>
                    </div>

                    <h3 className="fm-card-title" style={{ margin: '0 0 6px' }}>
                      {pol.title}
                    </h3>
                    <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.5 }}>
                      {pol.summary || 'No summary.'}
                    </p>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 10, borderTop: '1px solid var(--fm-track)', fontSize: 12 }}>
                      <div>
                        <span style={{ color: 'var(--fm-muted)' }}>Surfaces: </span>
                        <strong>
                          {pol.surfaces.length ? pol.surfaces.map(surfaceLabel).join(', ') : 'All surfaces'}
                        </strong>
                      </div>
                      <div>
                        <span style={{ color: 'var(--fm-muted)' }}>Enforcement: </span>
                        <strong style={{ color: 'var(--fm-amber-ink)' }}>
                          {pol.actions.length
                            ? pol.actions.map(policyActionLabel).join(' · ')
                            : 'None listed'}
                        </strong>
                      </div>
                    </div>
                  </div>

                  <div style={{ paddingTop: 12, borderTop: '1px solid var(--fm-track)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                      <Badge variant={pol.status === 'active' ? 'soft' : 'warn'}>
                        {POLICY_STATUS_LABEL[pol.status] || pol.status}
                      </Badge>
                      <span style={{ color: 'var(--fm-muted)' }}>
                        Checks: <strong>{pol.active_rule_count} live / {pol.rule_count}</strong>
                      </span>
                    </div>
                    <Button variant="sm" onClick={() => setSelectedPolicyId(pol.id)}>
                      <span>Inspect full policy</span>
                      <Icon name="next" size={14} />
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      ),
    },
    {
      value: 'rules',
      label: tabLabel('Automatic Checks', rules.page?.total),
      content: (
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
            <h2 className="fm-section-title" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Icon name="config" size={18} />
              <span>Automated real-time rule engines</span>
            </h2>
            <Button
              variant="sm"
              disabled={!canManage || openPolicies.length === 0}
              title={
                !canManage
                  ? 'Needs manager level'
                  : openPolicies.length === 0
                    ? 'Create a policy first'
                    : 'Add an automatic check'
              }
              onClick={() => setRuleForm('create')}
            >
              <Icon name="add" size={14} />
              <span>Add rule</span>
            </Button>
          </div>

          {rules.loading && !rules.page ? (
            <SkeletonTable rows={5} />
          ) : rules.error ? (
            <Banner
              action={
                <Button variant="sm" onClick={reload}>
                  Retry
                </Button>
              }
            >
              <strong>Could not load the rules.</strong> {rules.error}
            </Banner>
          ) : ruleItems.length === 0 ? (
            <EmptyState
              icon="config"
              title="No automatic checks yet"
              description="Rules belong to a policy: keyword and blocklist rules run in the evaluation sandbox today."
              actionLabel={canManage && openPolicies.length > 0 ? 'Add rule' : 'Open sandbox'}
              onAction={
                canManage && openPolicies.length > 0
                  ? () => setRuleForm('create')
                  : () => setActiveTab('sandbox')
              }
            />
          ) : (
            <>
              <style>{`
                .fm-rules-desktop { display: block; overflow-x: auto; }
                .fm-rules-mobile { display: none; flex-direction: column; gap: 12px; }
                @media (max-width: 767px) {
                  .fm-rules-desktop { display: none; }
                  .fm-rules-mobile { display: flex; }
                }
              `}</style>

              <div className="fm-rules-desktop">
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--fm-border)' }}>
                      {['Rule ID & Name', 'Policy', 'Surface', 'Type', 'Action', 'Severity', 'State'].map((h) => (
                        <th key={h} style={{ padding: '10px', color: 'var(--fm-muted)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {ruleItems.map((r) => (
                      <tr key={r.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                        <td style={{ padding: '10px' }}>
                          <div style={{ fontWeight: 700 }}>{r.name}</div>
                          <div style={{ fontSize: 12, color: 'var(--fm-muted)' }} title={r.id}>
                            {ruleRef(r.id)}
                          </div>
                        </td>
                        <td style={{ padding: '10px', color: 'var(--fm-muted)' }} title={r.policy.id}>
                          <div>{r.policy.title}</div>
                          <div style={{ fontSize: 11 }}>{policyRef(r.policy.id)}</div>
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>{surfaceLabel(r.surface)}</td>
                        <td style={{ padding: '10px', color: 'var(--fm-muted)' }}>
                          <div>{RULE_TYPE_LABEL[r.rule_type]}</div>
                          {r.blocklist && <div style={{ fontSize: 11 }}>{r.blocklist.name}</div>}
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                          <Badge variant={STRONG_ACTIONS.has(r.action) ? 'warn' : 'soft'}>
                            {policyActionLabel(r.action)}
                          </Badge>
                        </td>
                        <td style={{ padding: '10px', fontWeight: 600, whiteSpace: 'nowrap' }}>
                          {severityText(r.severity)}
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <Badge variant={r.state === 'active' ? 'soft' : 'warn'}>
                              {RULE_STATE_LABEL[r.state] || r.state}
                            </Badge>
                            {canManage && (
                              <>
                                {EXECUTABLE_TYPES.has(r.rule_type) && r.policy.status !== 'retired' && (
                                  <Button
                                    variant="sm"
                                    disabled={togglingRule === r.id}
                                    onClick={() => toggleRule(r)}
                                  >
                                    {r.state === 'active' ? 'Pause' : 'Activate'}
                                  </Button>
                                )}
                                <Button variant="sm" onClick={() => setRuleForm(r)}>
                                  Edit
                                </Button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="fm-rules-mobile">
                {ruleItems.map((r) => (
                  <Card key={r.id} style={{ padding: 14 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 15 }}>{r.name}</div>
                        <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                          {ruleRef(r.id)} · {surfaceLabel(r.surface)}
                        </div>
                      </div>
                      <Badge variant={r.state === 'active' ? 'soft' : 'warn'}>
                        {RULE_STATE_LABEL[r.state] || r.state}
                      </Badge>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 12 }}>
                      <Badge variant={STRONG_ACTIONS.has(r.action) ? 'warn' : 'soft'}>
                        {policyActionLabel(r.action)}
                      </Badge>
                      {canManage && (
                        <div style={{ display: 'flex', gap: 8 }}>
                          {EXECUTABLE_TYPES.has(r.rule_type) && r.policy.status !== 'retired' && (
                            <Button
                              variant="sm"
                              disabled={togglingRule === r.id}
                              onClick={() => toggleRule(r)}
                            >
                              {r.state === 'active' ? 'Pause' : 'Activate'}
                            </Button>
                          )}
                          <Button variant="sm" onClick={() => setRuleForm(r)}>
                            Edit
                          </Button>
                        </div>
                      )}
                    </div>
                  </Card>
                ))}
              </div>
            </>
          )}
        </Card>
      ),
    },
    {
      value: 'blocklists',
      label: tabLabel('Blocklists & Dictionaries', blocklists.page?.total),
      content: blocklists.loading && !blocklists.page ? (
        <div className="fm-row">
          {[0, 1, 2].map((i) => (
            <Card key={i} style={{ flex: '1 1 260px', minWidth: 0 }}>
              <SkeletonRow />
              <SkeletonRow />
            </Card>
          ))}
        </div>
      ) : blocklists.error ? (
        <Banner
          action={
            <Button variant="sm" onClick={reload}>
              Retry
            </Button>
          }
        >
          <strong>Could not load the blocklists.</strong> {blocklists.error}
        </Banner>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {canManage && (
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button variant="dark" onClick={() => setBlocklistView('create')}>
                <Icon name="add" size={16} />
                <span>New blocklist</span>
              </Button>
            </div>
          )}

          {blocklistItems.length === 0 ? (
            <Card>
              <EmptyState
                icon="filter"
                title="No blocklists yet"
                description="Blocklists are phrase dictionaries that blocklist rules match against."
                actionLabel={canManage ? 'New blocklist' : 'Open sandbox'}
                onAction={canManage ? () => setBlocklistView('create') : () => setActiveTab('sandbox')}
              />
            </Card>
          ) : (
            <div className="fm-row">
              {blocklistItems.map((blk) => (
                <Card
                  key={blk.id}
                  style={{
                    flex: '1 1 280px',
                    minWidth: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <h3 className="fm-card-title" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <Icon name="filter" size={16} />
                        <span>{blk.name}</span>
                      </h3>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--fm-muted)' }}>
                      <span>{fmtCount(blk.entry_count)} active entries</span>
                      <span>Updated: {fmtDate(blk.updated_at)}</span>
                    </div>
                    <div style={{ padding: 12, borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-bg)', border: '1px solid var(--fm-border)' }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--fm-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>
                        Sample matches
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {blk.examples.length ? (
                          blk.examples.map((ex) => (
                            <Badge key={ex} variant="soft">
                              &ldquo;{ex}&rdquo;
                            </Badge>
                          ))
                        ) : (
                          <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>No entries yet.</span>
                        )}
                      </div>
                    </div>
                  </div>
                  <Button
                    variant="sm"
                    onClick={() => setBlocklistView(blk.id)}
                    style={{ width: '100%' }}
                  >
                    {canManage ? 'Manage dictionary entries' : 'View dictionary entries'}
                  </Button>
                </Card>
              ))}
            </div>
          )}
        </div>
      ),
    },
    {
      value: 'sandbox',
      label: 'Rule Test Sandbox',
      content: <Sandbox />,
    },
  ];

  return (
    <AppShell role="admin" userName={admin?.name || admin?.email || 'Admin'}>
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Admin', href: '/admin/dashboard' },
            { label: 'Moderation', href: '/admin/moderation' },
            { label: 'Policies & Blocklists' },
          ]}
          title="Policy Rules & Automated Enforcement"
          subtitle="Single source of truth for platform standards, automated content filters, and screening blocklists."
          actions={
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <Button variant="ghost" loading={policies.loading} onClick={reload}>
                {!policies.loading && <Icon name="activity" size={16} />}
                <span>{policies.loading ? 'Syncing…' : 'Sync'}</span>
              </Button>
              <Button
                variant="dark"
                disabled={!canManage}
                title={canManage ? 'Draft a new policy' : 'Needs manager level'}
                onClick={() => setPolicyForm('create')}
              >
                <Icon name="add" size={16} />
                <span>Draft rule</span>
              </Button>
            </div>
          }
        />

        {policies.loading && policies.page && (
          <ProgressBar value={65} aria-label="Refreshing policies" />
        )}

        <Tabs value={activeTab} onValueChange={setActiveTab} items={tabItems} />

        {/* Policy Detail Drawer */}
        <Drawer
          open={Boolean(selectedPolicyId) && !policyForm}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setSelectedPolicyId(null);
          }}
          title={selectedPolicyId ? `${policyRef(selectedPolicyId)} policy detail` : 'Policy detail'}
          footer={
            <Button variant="ghost" onClick={() => setSelectedPolicyId(null)}>
              Close
            </Button>
          }
        >
          {policyError ? (
            <Banner
              action={
                <Button variant="sm" onClick={reload}>
                  Retry
                </Button>
              }
            >
              <strong>Could not load this policy.</strong> {policyError}
            </Banner>
          ) : !policyDetail ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <Card variant="soft">
                <div style={{ fontSize: 12, color: 'var(--fm-muted)' }} title={policyDetail.id}>
                  {policyRef(policyDetail.id)}
                </div>
                <div style={{ fontWeight: 700, fontSize: 15, marginTop: 2 }}>
                  {policyDetail.title}
                </div>
                <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--fm-muted)', whiteSpace: 'pre-line' }}>
                  {policyDetail.summary || 'No summary.'}
                </p>
              </Card>

              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {[
                  ['Category', policyDetail.category],
                  ['Version', policyDetail.version],
                  ['Status', POLICY_STATUS_LABEL[policyDetail.status] || policyDetail.status],
                  ['Severity', severityText(policyDetail.severity)],
                  ['Effective', policyDetail.effective_date ? fmtDate(policyDetail.effective_date) : 'Not set'],
                  ['Owner', policyDetail.owner?.display_name || 'Unassigned'],
                  ['Open cases citing it', fmtCount(policyDetail.active_cases)],
                  ['Last updated', fmtDateTime(policyDetail.updated_at)],
                ].map(([k, v], idx, arr) => (
                  <div
                    key={k}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      padding: '10px 0',
                      borderBottom: idx < arr.length - 1 ? '1px solid var(--fm-track)' : 'none',
                      fontSize: 13,
                    }}
                  >
                    <span style={{ color: 'var(--fm-muted)' }}>{k}</span>
                    <strong>{v}</strong>
                  </div>
                ))}
              </div>

              <Card>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 8 }}>
                  Automatic checks ({policyDetail.rules.length})
                </div>
                {policyDetail.rules.length ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {policyDetail.rules.map((r) => (
                      <div
                        key={r.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '8px 10px',
                          borderRadius: 'var(--fm-r-sm)',
                          border: '1px solid var(--fm-border)',
                          background: 'var(--fm-bg)',
                          fontSize: 13,
                        }}
                      >
                        <span>
                          <strong>{r.name}</strong> · {RULE_TYPE_LABEL[r.rule_type]}
                        </span>
                        <Badge variant={r.state === 'active' ? 'soft' : 'warn'}>
                          {RULE_STATE_LABEL[r.state]}
                        </Badge>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>No checks yet.</p>
                )}
              </Card>

              <Button
                variant="dark"
                disabled={!canManage}
                title={canManage ? undefined : 'Needs manager level'}
                onClick={() => setPolicyForm(policyDetail)}
                style={{ width: '100%' }}
              >
                <Icon name="edit" size={16} />
                <span>Edit policy</span>
              </Button>
              {!canManage && (
                <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>
                  Editing policies needs manager level.
                </p>
              )}
            </div>
          )}
        </Drawer>

        {policyForm && (
          <PolicyFormDrawer
            policy={policyForm === 'create' ? null : policyForm}
            onClose={() => setPolicyForm(null)}
            onSaved={(saved) => {
              toast({
                title:
                  policyForm === 'create'
                    ? `Policy "${saved.title}" created`
                    : `Policy "${saved.title}" saved`,
              });
              setPolicyForm(null);
              setSelectedPolicyId(saved.id);
              reload();
            }}
          />
        )}

        {ruleForm && (
          <RuleFormDrawer
            rule={ruleForm === 'create' ? null : ruleForm}
            policies={openPolicies}
            blocklists={blocklistItems}
            onClose={() => setRuleForm(null)}
            onSaved={(saved) => {
              toast({
                title:
                  ruleForm === 'create'
                    ? `Rule "${saved.name}" added`
                    : `Rule "${saved.name}" saved`,
              });
              setRuleForm(null);
              reload();
            }}
          />
        )}

        {blocklistView && (
          <BlocklistDrawer
            blocklistId={blocklistView === 'create' ? null : blocklistView}
            canManage={canManage}
            onClose={() => setBlocklistView(null)}
            onSaved={(saved) => {
              toast({
                title:
                  blocklistView === 'create'
                    ? `Blocklist "${saved.name}" created`
                    : `Blocklist "${saved.name}" saved`,
              });
              setBlocklistView(null);
              reload();
            }}
          />
        )}
      </div>
    </AppShell>
  );
}

function Sandbox() {
  const [testText, setTestText] = useState('');
  const [surface, setSurface] = useState('');
  const [testResult, setTestResult] = useState<EvaluateResult | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [running, setRunning] = useState(false);

  const handleTestRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testText.trim()) return;
    setErrors({});
    setFormError('');
    setRunning(true);
    try {
      const result = await api.admin.policies.evaluate({
        text: testText,
        surface: (surface || null) as Parameters<typeof api.admin.policies.evaluate>[0]['surface'],
      });
      setTestResult(result);
    } catch (err: unknown) {
      const found = apiFieldErrors(err);
      setErrors(found);
      const msg = (err as { message?: string })?.message;
      setFormError(found.text || found.surface ? '' : msg || 'The evaluation failed.');
      setTestResult(null);
    } finally {
      setRunning(false);
    }
  };

  return (
    <Card>
      <h2 className="fm-section-title" style={{ margin: '0 0 12px', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
        <Icon name="practice" size={18} />
        <span>Interactive policy evaluation sandbox</span>
      </h2>

      <form onSubmit={handleTestRule} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label htmlFor="sandbox-text" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
            Input content simulation (job description, screening question, or message)
          </label>
          <textarea
            id="sandbox-text"
            rows={4}
            maxLength={5000}
            value={testText}
            onChange={(e) => setTestText(e.target.value)}
            placeholder="Paste candidate screening question, draft job description, or message to test it against the live keyword and blocklist checks. Nothing is saved."
            className="fm-input"
            style={{ minHeight: 110, padding: '10px 12px' }}
            aria-invalid={Boolean(errors.text)}
          />
          {errors.text && (
            <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
              {errors.text}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <label htmlFor="sandbox-surface" className="fm-sr-only">
            Surface
          </label>
          <select
            id="sandbox-surface"
            value={surface}
            onChange={(e) => setSurface(e.target.value)}
            className="fm-input"
            style={{ width: 'auto', minHeight: 44 }}
          >
            <option value="">Any surface</option>
            {Object.entries(SURFACE_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>

          <Button type="submit" variant="primary" loading={running} disabled={running || !testText.trim()}>
            <Icon name="next" size={16} />
            <span>{running ? 'Evaluating…' : 'Run policy evaluation'}</span>
          </Button>

          <Button
            variant="ghost"
            onClick={() => {
              setTestText('');
              setTestResult(null);
              setErrors({});
              setFormError('');
            }}
          >
            Clear
          </Button>
        </div>

        {errors.surface && (
          <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
            {errors.surface}
          </span>
        )}
        {formError && <Banner>{formError}</Banner>}

        {testResult && (
          <Card variant={testResult.matched ? 'warn' : 'soft'}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14 }}>
              <Icon name={testResult.matched ? 'warning' : 'done'} size={18} />
              <span>
                {!testResult.matched
                  ? 'Compliant — No active rule violations detected'
                  : `Violations triggered (${testResult.matches.length}) · suggested action: ${policyActionLabel(testResult.suggested_action)}`}
              </span>
            </div>
            <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
              {testResult.rules_checked} live check{testResult.rules_checked === 1 ? '' : 's'} evaluated.
              {testResult.rules_checked === 0
                ? ' There are no live keyword or blocklist checks for this surface.'
                : ''}
            </p>

            {testResult.matches.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
                {testResult.matches.map((h) => (
                  <div
                    key={h.rule_id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: 10,
                      borderRadius: 'var(--fm-r-sm)',
                      background: 'var(--fm-surface)',
                      border: '1px solid var(--fm-border)',
                      fontSize: 13,
                    }}
                  >
                    <div>
                      <strong>
                        {ruleRef(h.rule_id)} {h.rule_name}
                      </strong>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                        {h.policy_title} · {severityText(h.severity)} · matched:{' '}
                        {h.phrases.map((p) => `“${p}”`).join(', ')}
                      </div>
                    </div>
                    <Badge variant="warn">{policyActionLabel(h.action)}</Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>
        )}
      </form>
    </Card>
  );
}

/* ---------------------------------------------------------------- form drawers */

const POLICY_FIELDS = [
  'title',
  'version',
  'category',
  'effective_date',
  'severity',
  'status',
  'summary',
  'surfaces',
  'actions',
  'reason',
];

function PolicyFormDrawer({
  policy,
  onClose,
  onSaved,
}: {
  policy: PolicyDetail | null;
  onClose: () => void;
  onSaved: (saved: PolicyDetail) => void;
}) {
  const editing = Boolean(policy);
  const [form, setForm] = useState(() => ({
    title: policy?.title || '',
    version: policy?.version || '1.0',
    category: policy?.category || '',
    effective_date: policy?.effective_date || '',
    severity: (policy?.severity || 'medium') as (typeof SEVERITIES)[number],
    status: (policy?.status || 'draft') as 'draft' | 'active' | 'retired',
    summary: policy?.summary || '',
    surfaces: policy?.surfaces || ([] as string[]),
    actions: policy?.actions || ([] as string[]),
  }));
  const [reason, setReason] = useState('');
  const { errors, formError, saving, run } = useSubmit(POLICY_FIELDS);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      const body = {
        ...form,
        effective_date: form.effective_date || null,
        summary: form.summary.trim() || null,
      };
      let saved: PolicyDetail;
      if (editing && policy) {
        const changed: Record<string, unknown> = { reason };
        for (const [k, v] of Object.entries(body)) {
          const pRecord = policy as unknown as Record<string, unknown>;
          const before =
            k === 'effective_date' || k === 'summary' ? pRecord[k] || null : pRecord[k];
          if (JSON.stringify(before) !== JSON.stringify(v)) changed[k] = v;
        }
        saved = await api.admin.policies.update(
          policy.id,
          changed as Parameters<typeof api.admin.policies.update>[1],
        );
      } else {
        saved = await api.admin.policies.create({
          ...body,
          reason,
        } as Parameters<typeof api.admin.policies.create>[0]);
      }
      onSaved(saved);
    });
  };

  return (
    <Drawer
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !saving) onClose();
      }}
      title={editing && policy ? `Edit ${policy.title}` : 'Draft a new policy'}
    >
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor="pol-title" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
            Title
          </label>
          <input
            id="pol-title"
            className="fm-input"
            maxLength={200}
            value={form.title}
            onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
            aria-invalid={Boolean(errors.title)}
            style={{ minHeight: 40 }}
          />
          {errors.title && (
            <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
              {errors.title}
            </span>
          )}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="pol-category" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              Category
            </label>
            <input
              id="pol-category"
              className="fm-input"
              maxLength={60}
              value={form.category}
              onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
              placeholder="Fair Recruitment"
              aria-invalid={Boolean(errors.category)}
              style={{ minHeight: 40 }}
            />
            {errors.category && (
              <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                {errors.category}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="pol-version" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              Version
            </label>
            <input
              id="pol-version"
              className="fm-input"
              maxLength={20}
              value={form.version}
              onChange={(e) => setForm((f) => ({ ...f, version: e.target.value }))}
              aria-invalid={Boolean(errors.version)}
              style={{ minHeight: 40 }}
            />
            {errors.version && (
              <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                {errors.version}
              </span>
            )}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="pol-effective" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              Effective date
            </label>
            <input
              id="pol-effective"
              type="date"
              className="fm-input"
              value={form.effective_date}
              onChange={(e) => setForm((f) => ({ ...f, effective_date: e.target.value }))}
              style={{ minHeight: 40 }}
            />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="pol-severity" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              Severity
            </label>
            <select
              id="pol-severity"
              className="fm-input"
              value={form.severity}
              onChange={(e) =>
                setForm((f) => ({ ...f, severity: e.target.value as (typeof SEVERITIES)[number] }))
              }
              style={{ minHeight: 40 }}
            >
              {SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {cap(s)}
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="pol-status" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              Status
            </label>
            <select
              id="pol-status"
              className="fm-input"
              value={form.status}
              onChange={(e) =>
                setForm((f) => ({ ...f, status: e.target.value as 'draft' | 'active' | 'retired' }))
              }
              style={{ minHeight: 40 }}
            >
              <option value="draft">Draft</option>
              <option value="active">Active</option>
              {editing && <option value="retired">Retired</option>}
            </select>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor="pol-summary" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
            Summary
          </label>
          <textarea
            id="pol-summary"
            rows={3}
            maxLength={4000}
            className="fm-input"
            value={form.summary}
            onChange={(e) => setForm((f) => ({ ...f, summary: e.target.value }))}
            style={{ minHeight: 84, padding: '8px 10px' }}
          />
        </div>

        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
            Surfaces it covers
          </legend>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 14px', fontSize: 12 }}>
            {Object.entries(SURFACE_LABEL).map(([key, text]) => (
              <label key={key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={form.surfaces.includes(key)}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      surfaces: e.target.checked
                        ? [...f.surfaces, key]
                        : f.surfaces.filter((v) => v !== key),
                    }))
                  }
                />
                <span>{text}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
            Enforcement actions
          </legend>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 14px', fontSize: 12 }}>
            {Object.entries(POLICY_ACTION_LABEL).map(([key, text]) => (
              <label key={key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={form.actions.includes(key)}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      actions: e.target.checked
                        ? [...f.actions, key]
                        : f.actions.filter((v) => v !== key),
                    }))
                  }
                />
                <span>{text}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor="pol-reason" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
            Reason (recorded in the audit log)
          </label>
          <textarea
            id="pol-reason"
            rows={2}
            maxLength={500}
            className="fm-input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why this change? (3–500 characters)"
            style={{ minHeight: 68, padding: '8px 10px' }}
          />
          {errors.reason && (
            <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
              {errors.reason}
            </span>
          )}
        </div>

        {formError && <Banner>{formError}</Banner>}

        <div style={{ display: 'flex', gap: 10, paddingTop: 6 }}>
          <Button type="submit" variant="primary" loading={saving} style={{ flex: 1 }}>
            {saving ? 'Saving…' : editing ? 'Save policy' : 'Create policy'}
          </Button>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
        </div>
      </form>
    </Drawer>
  );
}

const RULE_FIELDS = [
  'name',
  'rule_type',
  'surface',
  'severity',
  'action',
  'state',
  'pattern',
  'blocklist_id',
  'reason',
];

function RuleFormDrawer({
  rule,
  policies,
  blocklists,
  onClose,
  onSaved,
}: {
  rule: PolicyRuleItem | null;
  policies: PolicyListItem[];
  blocklists: BlocklistItem[];
  onClose: () => void;
  onSaved: (saved: PolicyRuleItem) => void;
}) {
  const editing = Boolean(rule);
  const [policyId, setPolicyId] = useState(rule?.policy.id || policies[0]?.id || '');
  const [form, setForm] = useState(() => ({
    name: rule?.name || '',
    rule_type: (rule?.rule_type || 'keyword') as PolicyRuleItem['rule_type'],
    surface: rule?.surface || '',
    severity: (rule?.severity || 'medium') as (typeof SEVERITIES)[number],
    action: rule?.action || 'flag',
    state: (rule?.state || 'draft') as 'active' | 'paused' | 'draft',
    pattern: rule?.pattern || '',
    blocklist_id: rule?.blocklist?.id || '',
  }));
  const [reason, setReason] = useState('');
  const { errors, formError, saving, run } = useSubmit([...RULE_FIELDS, 'policy']);

  const policy = policies.find((p) => p.id === policyId);
  const surfaces = policy?.surfaces?.length ? policy.surfaces : Object.keys(SURFACE_LABEL);
  const executable = EXECUTABLE_TYPES.has(form.rule_type);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      const body = {
        name: form.name,
        surface: form.surface || null,
        severity: form.severity,
        action: form.action,
        state: executable ? form.state : 'draft',
        pattern: form.rule_type === 'blocklist' ? null : form.pattern.trim() || null,
        blocklist_id: form.rule_type === 'blocklist' ? form.blocklist_id || null : null,
      };
      let saved: PolicyRuleItem;
      if (editing && rule) {
        const before: Record<string, unknown> = {
          name: rule.name,
          surface: rule.surface,
          severity: rule.severity,
          action: rule.action,
          state: rule.state,
          pattern: rule.pattern,
          blocklist_id: rule.blocklist?.id || null,
        };
        const changed: Record<string, unknown> = { reason };
        for (const [k, v] of Object.entries(body)) {
          if (before[k] !== v) changed[k] = v;
        }
        saved = await api.admin.policies.updateRule(
          rule.id,
          changed as Parameters<typeof api.admin.policies.updateRule>[1],
        );
      } else {
        if (!policyId) {
          throw Object.assign(new Error('Pick the policy this rule belongs to.'), { details: [] });
        }
        saved = await api.admin.policies.createRule(policyId, {
          ...body,
          rule_type: form.rule_type,
          reason,
        } as Parameters<typeof api.admin.policies.createRule>[1]);
      }
      onSaved(saved);
    });
  };

  return (
    <Drawer
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !saving) onClose();
      }}
      title={editing && rule ? `Edit rule: ${rule.name}` : 'Add an automatic check'}
    >
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {!editing && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="rule-policy" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              Policy
            </label>
            <select
              id="rule-policy"
              className="fm-input"
              value={policyId}
              onChange={(e) => setPolicyId(e.target.value)}
              style={{ minHeight: 40 }}
            >
              {policies.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} · v{p.version}
                </option>
              ))}
            </select>
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor="rule-name" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
            Name
          </label>
          <input
            id="rule-name"
            className="fm-input"
            maxLength={200}
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            aria-invalid={Boolean(errors.name)}
            style={{ minHeight: 40 }}
          />
          {errors.name && (
            <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
              {errors.name}
            </span>
          )}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="rule-type" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              Type
            </label>
            <select
              id="rule-type"
              className="fm-input"
              value={form.rule_type}
              disabled={editing}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  rule_type: e.target.value as PolicyRuleItem['rule_type'],
                }))
              }
              style={{ minHeight: 40 }}
            >
              {Object.entries(RULE_TYPE_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="rule-surface" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              Surface
            </label>
            <select
              id="rule-surface"
              className="fm-input"
              value={form.surface}
              onChange={(e) => setForm((f) => ({ ...f, surface: e.target.value }))}
              style={{ minHeight: 40 }}
            >
              <option value="">All of the policy&apos;s surfaces</option>
              {surfaces.map((s) => (
                <option key={s} value={s}>
                  {surfaceLabel(s)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="rule-severity" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              Severity
            </label>
            <select
              id="rule-severity"
              className="fm-input"
              value={form.severity}
              onChange={(e) =>
                setForm((f) => ({ ...f, severity: e.target.value as (typeof SEVERITIES)[number] }))
              }
              style={{ minHeight: 40 }}
            >
              {SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {cap(s)}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="rule-action" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              Action
            </label>
            <select
              id="rule-action"
              className="fm-input"
              value={form.action}
              onChange={(e) => setForm((f) => ({ ...f, action: e.target.value as PolicyRuleItem['action'] }))}
              style={{ minHeight: 40 }}
            >
              {Object.keys(POLICY_ACTION_LABEL).map((a) => (
                <option key={a} value={a}>
                  {policyActionLabel(a)}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="rule-state" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              State
            </label>
            <select
              id="rule-state"
              className="fm-input"
              value={executable ? form.state : 'draft'}
              disabled={!executable}
              onChange={(e) =>
                setForm((f) => ({ ...f, state: e.target.value as 'active' | 'paused' | 'draft' }))
              }
              style={{ minHeight: 40 }}
            >
              {Object.entries(RULE_STATE_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
        </div>

        {!executable && (
          <Card variant="warn" style={{ padding: 10, fontSize: 12 }}>
            Pattern, classifier, and heuristic rules are recorded as descriptions only and stay in draft.
          </Card>
        )}

        {form.rule_type === 'blocklist' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="rule-blocklist" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              Blocklist
            </label>
            <select
              id="rule-blocklist"
              className="fm-input"
              value={form.blocklist_id}
              onChange={(e) => setForm((f) => ({ ...f, blocklist_id: e.target.value }))}
              style={{ minHeight: 40 }}
            >
              <option value="">Pick a blocklist…</option>
              {blocklists.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.entry_count} entries)
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="rule-pattern" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              {form.rule_type === 'keyword'
                ? 'Phrases (one per line, whole-word, case-insensitive)'
                : 'Description'}
            </label>
            <textarea
              id="rule-pattern"
              rows={5}
              maxLength={4000}
              className="fm-input"
              value={form.pattern}
              onChange={(e) => setForm((f) => ({ ...f, pattern: e.target.value }))}
              style={{ minHeight: 110, padding: '8px 10px' }}
            />
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor="rule-reason" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
            Reason (recorded in the audit log)
          </label>
          <textarea
            id="rule-reason"
            rows={2}
            maxLength={500}
            className="fm-input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why this change? (3–500 characters)"
            style={{ minHeight: 68, padding: '8px 10px' }}
          />
          {errors.reason && (
            <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
              {errors.reason}
            </span>
          )}
        </div>

        {formError && <Banner>{formError}</Banner>}

        <div style={{ display: 'flex', gap: 10, paddingTop: 6 }}>
          <Button type="submit" variant="primary" loading={saving} style={{ flex: 1 }}>
            {saving ? 'Saving…' : editing ? 'Save rule' : 'Add rule'}
          </Button>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
        </div>
      </form>
    </Drawer>
  );
}

const BLOCKLIST_FIELDS = ['name', 'category', 'entries', 'reason'];

function BlocklistDrawer({
  blocklistId,
  canManage,
  onClose,
  onSaved,
}: {
  blocklistId: string | null;
  canManage: boolean;
  onClose: () => void;
  onSaved: (saved: BlocklistDetail) => void;
}) {
  const creating = !blocklistId;
  const [detail, setDetail] = useState<BlocklistDetail | null>(null);
  const [loadError, setLoadError] = useState('');
  const [form, setForm] = useState({ name: '', category: '', entries: '' });
  const [reason, setReason] = useState('');
  const { errors, formError, saving, run } = useSubmit(BLOCKLIST_FIELDS);

  useEffect(() => {
    if (creating || !blocklistId) return undefined;
    const controller = new AbortController();
    api.admin.policies
      .getBlocklist(blocklistId, controller.signal)
      .then((d) => {
        if (controller.signal.aborted) return;
        setDetail(d);
        setForm({ name: d.name, category: d.category, entries: d.entries.join('\n') });
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setLoadError(e?.message || 'Could not load this blocklist.');
        }
      });
    return () => controller.abort();
  }, [blocklistId, creating]);

  const entries = useMemo(
    () => form.entries.split('\n').map((s) => s.trim()).filter(Boolean),
    [form.entries],
  );

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      let saved: BlocklistDetail;
      if (creating) {
        saved = await api.admin.policies.createBlocklist({
          name: form.name,
          category: form.category,
          entries,
          reason,
        });
      } else if (detail) {
        const changed: Record<string, unknown> = { reason };
        if (form.name !== detail.name) changed.name = form.name;
        if (form.category !== detail.category) changed.category = form.category;
        if (JSON.stringify(entries) !== JSON.stringify(detail.entries)) changed.entries = entries;
        saved = await api.admin.policies.updateBlocklist(
          detail.id,
          changed as Parameters<typeof api.admin.policies.updateBlocklist>[1],
        );
      } else {
        return;
      }
      onSaved(saved);
    });
  };

  const title = creating ? 'New blocklist' : detail ? detail.name : 'Blocklist';

  return (
    <Drawer
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !saving) onClose();
      }}
      title={title}
    >
      {loadError ? (
        <Banner>{loadError}</Banner>
      ) : !creating && !detail ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      ) : !canManage && detail ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--fm-muted)' }}>
            <span>
              {detail.entry_count} entries · used by {detail.rule_count} rule
              {detail.rule_count === 1 ? '' : 's'}
            </span>
            <span>Updated {fmtDateTime(detail.updated_at)}</span>
          </div>
          <Card variant="soft" style={{ maxHeight: 340, overflowY: 'auto' }}>
            {detail.entries.length ? (
              <ul style={{ margin: 0, paddingLeft: 16, fontSize: 12, lineHeight: 1.7 }}>
                {detail.entries.map((en) => (
                  <li key={en}>{en}</li>
                ))}
              </ul>
            ) : (
              <p style={{ margin: 0, color: 'var(--fm-muted)' }}>No entries.</p>
            )}
          </Card>
          <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>
            Editing blocklists needs manager level.
          </p>
        </div>
      ) : (
        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {detail && (
            <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>
              Used by {detail.rule_count} rule{detail.rule_count === 1 ? '' : 's'}. Changes apply to those rules at once.
            </p>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <label htmlFor="blk-name" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
                Name
              </label>
              <input
                id="blk-name"
                className="fm-input"
                maxLength={120}
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                style={{ minHeight: 40 }}
              />
              {errors.name && (
                <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                  {errors.name}
                </span>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <label htmlFor="blk-category" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
                Category
              </label>
              <input
                id="blk-category"
                className="fm-input"
                maxLength={60}
                value={form.category}
                onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                placeholder="Scam Prevention"
                style={{ minHeight: 40 }}
              />
              {errors.category && (
                <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                  {errors.category}
                </span>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="blk-entries" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              Entries (one per line, up to 1,000; each up to 120 characters)
            </label>
            <textarea
              id="blk-entries"
              rows={10}
              className="fm-input"
              value={form.entries}
              onChange={(e) => setForm((f) => ({ ...f, entries: e.target.value }))}
              style={{ minHeight: 200, padding: '8px 10px' }}
            />
            <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{entries.length} entries</span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="blk-reason" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              Reason (recorded in the audit log)
            </label>
            <textarea
              id="blk-reason"
              rows={2}
              maxLength={500}
              className="fm-input"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Why this change? (3–500 characters)"
              style={{ minHeight: 68, padding: '8px 10px' }}
            />
            {errors.reason && (
              <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                {errors.reason}
              </span>
            )}
          </div>

          {formError && <Banner>{formError}</Banner>}

          <div style={{ display: 'flex', gap: 10, paddingTop: 6 }}>
            <Button type="submit" variant="primary" loading={saving} style={{ flex: 1 }}>
              {saving ? 'Saving…' : creating ? 'Create blocklist' : 'Save blocklist'}
            </Button>
            <Button variant="ghost" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </Drawer>
  );
}

export default function AdminPoliciesPage() {
  return (
    <AdminRoleGuard adminLevel="support">
      <ToastProvider>
        <Suspense
          fallback={
            <AppShell role="admin">
              <AdminPoliciesSkeletonContent />
            </AppShell>
          }
        >
          <PoliciesView />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
