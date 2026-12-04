'use client';

/**
 * Step 15g: trust policies, their automatic checks (rules) and blocklists.
 * Support staff read everything and use the evaluation sandbox (the real
 * keyword / blocklist matcher, nothing stored); managers create and edit.
 * There are no hit counts or precision figures: the platform does not
 * record rule hits yet, so none are shown.
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  ListFilter,
  Code,
  Plus,
  Search,
  CheckCircle2,
  AlertTriangle,
  Play,
  RotateCcw,
  Pencil,
  Pause,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { Card, Btn, TabBar, ResponsiveTable, DetailDrawer, toast } from '@/components/admin-ui';
import { EmptyBlock, ErrorBlock, FieldError, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { ActionToast, apiFieldErrors } from '../users/reason-dialog';
import { fmtCount, fmtDate, fmtDateTime } from '../users/format';
import { policyActionLabel, policyRef, ruleRef } from '../moderation/format';
import {
  BlocklistDrawer,
  EXECUTABLE_TYPES,
  POLICY_STATUS_LABEL,
  PolicyFormDrawer,
  RULE_STATE_LABEL,
  RULE_TYPE_LABEL,
  RuleFormDrawer,
  SURFACE_LABEL,
  surfaceLabel,
} from './policy-forms';

const LIST_LIMIT = 100;

const STATUS_CLASS = {
  active: 'bg-[#E7F4EE] text-[#286749]',
  draft: 'bg-[#FDF3E0] text-[#9A6210]',
  retired: 'bg-slate-100 text-slate-600',
};
const STATE_DOT = {
  active: { text: 'text-[#286749]', dot: 'bg-[#2E7D5B]' },
  paused: { text: 'text-[#9A6210]', dot: 'bg-[#D69E2E]' },
  draft: { text: 'text-[#718096]', dot: 'bg-[#A0A7B4]' },
};
const STRONG_ACTIONS = new Set(['remove', 'suspend', 'restrict', 'hide']);
const severityText = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '—');

export default function AdminPoliciesPage() {
  return (
    <RoleGuard adminLevel="support">
      <PoliciesView />
    </RoleGuard>
  );
}

function PoliciesView() {
  const { hasPermission } = useAdminAuth();
  const canManage = hasPermission('policies.manage');

  const [activeTab, setActiveTab] = useState('policies');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  const [policies, setPolicies] = useState({ loading: true, error: '', page: null });
  const [rules, setRules] = useState({ loading: true, error: '', page: null });
  const [blocklists, setBlocklists] = useState({ loading: true, error: '', page: null });

  const [selectedPolicyId, setSelectedPolicyId] = useState(null);
  const [policyDetail, setPolicyDetail] = useState(null);
  const [policyError, setPolicyError] = useState('');
  const [policyForm, setPolicyForm] = useState(null); // null | 'create' | detail
  const [ruleForm, setRuleForm] = useState(null); // null | 'create' | rule
  const [blocklistView, setBlocklistView] = useState(null); // null | 'create' | id
  const [togglingRule, setTogglingRule] = useState(null);
  const [allPolicies, setAllPolicies] = useState([]);

  useEffect(() => {
    const t = setTimeout(() => setSearchQuery(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    const controller = new AbortController();
    setPolicies((s) => ({ ...s, loading: true, error: '' }));
    api.admin.policies
      .list({ q: searchQuery || undefined, sort: 'severity_desc', limit: LIST_LIMIT }, controller.signal)
      .then((page) => setPolicies({ loading: false, error: '', page }))
      .catch((err) => {
        if (err?.name !== 'AbortError') setPolicies({ loading: false, error: err?.message || 'Could not load the policies.', page: null });
      });
    return () => controller.abort();
  }, [searchQuery, reloadKey]);

  useEffect(() => {
    const controller = new AbortController();
    setRules((s) => ({ ...s, loading: true, error: '' }));
    setBlocklists((s) => ({ ...s, loading: true, error: '' }));
    api.admin.policies
      .listRules({ limit: LIST_LIMIT }, controller.signal)
      .then((page) => setRules({ loading: false, error: '', page }))
      .catch((err) => {
        if (err?.name !== 'AbortError') setRules({ loading: false, error: err?.message || 'Could not load the rules.', page: null });
      });
    api.admin.policies
      .listBlocklists({ limit: LIST_LIMIT }, controller.signal)
      .then((page) => setBlocklists({ loading: false, error: '', page }))
      .catch((err) => {
        if (err?.name !== 'AbortError') setBlocklists({ loading: false, error: err?.message || 'Could not load the blocklists.', page: null });
      });
    // Unfiltered list for the rule form's policy picker (the search box filters the cards only).
    api.admin.policies
      .list({ sort: 'title_asc', limit: LIST_LIMIT }, controller.signal)
      .then((page) => setAllPolicies(page.items))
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
      .then(setPolicyDetail)
      .catch((err) => {
        if (err?.name !== 'AbortError') setPolicyError(err?.message || 'Could not load this policy.');
      });
    return () => controller.abort();
  }, [selectedPolicyId, reloadKey]);

  const policyItems = policies.page?.items || [];
  const ruleItems = rules.page?.items || [];
  const blocklistItems = blocklists.page?.items || [];
  const openPolicies = allPolicies.filter((p) => p.status !== 'retired');

  const tabs = [
    { key: 'policies', label: 'Policy Rules', count: policies.page?.counts?.total },
    { key: 'rules', label: 'Automatic Checks', count: rules.page?.total },
    { key: 'blocklists', label: 'Blocklists & Dictionaries', count: blocklists.page?.total },
    { key: 'sandbox', label: 'Rule Test Sandbox' },
  ];

  const toggleRule = async (rule) => {
    const next = rule.state === 'active' ? 'paused' : 'active';
    setTogglingRule(rule.id);
    try {
      await api.admin.policies.updateRule(rule.id, {
        state: next,
        reason: next === 'active' ? 'Activating the check' : 'Pausing the check',
      });
      toast(`${rule.name} ${next === 'active' ? 'is live' : 'paused'}`);
      reload();
    } catch (err) {
      toast(err?.message || 'The rule could not be updated.');
    } finally {
      setTogglingRule(null);
    }
  };

  return (
    <AdminShell active="Policies & Blocklists" onRefresh={reload}>
      <ActionToast />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-[#E5E1D8] pb-5">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">
            Policy Rules & Automated Enforcement
          </h1>
          <p className="text-xs text-[#4A5568] mt-1">
            Single source of truth for platform standards, automated content filters, and screening blocklists.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn
            icon={Plus}
            disabled={!canManage}
            title={canManage ? 'Draft a new policy' : 'Needs manager level'}
            onClick={() => setPolicyForm('create')}
          >
            Draft Rule
          </Btn>
        </div>
      </div>

      {/* Tabs */}
      <div className="mb-6">
        <TabBar tabs={tabs} active={activeTab} onChange={setActiveTab} />
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* Tab 1: Policies                                                    */}
      {/* ------------------------------------------------------------------ */}
      {activeTab === 'policies' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative w-full max-w-sm">
              <label htmlFor="policy-search" className="sr-only">Search Policies</label>
              <Search className="absolute left-3 top-2.5 text-[#A0A7B4]" size={15} />
              <input
                id="policy-search"
                type="text"
                placeholder="Search policies by title, category or full ID..."
                value={searchInput}
                maxLength={100}
                onChange={(e) => setSearchInput(e.target.value)}
                className="w-full h-9 pl-9 pr-3 rounded-lg border border-[#E5E1D8] bg-white text-xs focus:outline-none focus:border-[#B8955A]"
              />
            </div>
            <span className="text-xs text-[#4A5568]">
              {policies.page
                ? `${fmtCount(policies.page.counts.active)} active · ${fmtCount(policies.page.counts.draft)} draft · ${fmtCount(policies.page.counts.retired)} retired`
                : ''}
            </span>
          </div>

          {policies.loading && !policies.page ? (
            <LoadingBlock label="Loading policies" />
          ) : policies.error ? (
            <ErrorBlock title="Could not load the policies" message={policies.error} onRetry={reload} />
          ) : policyItems.length === 0 ? (
            <EmptyBlock
              title={searchQuery ? 'No policies match this search' : 'No policies yet'}
              hint={searchQuery ? 'Search matches the title, the category or a full policy id.' : 'Managers draft policies with Draft Rule.'}
            />
          ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {policyItems.map((pol) => (
              <div
                key={pol.id}
                className="rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-xs hover:border-[#B8955A] transition flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-mono text-[11px] font-semibold text-[#B8955A] bg-[#F3EBDD] px-2 py-0.5 rounded" title={pol.id}>
                      {policyRef(pol.id)} · v{pol.version}
                    </span>
                    <span className="text-[11px] text-[#4A5568]">
                      {pol.effective_date ? `Effective: ${fmtDate(pol.effective_date)}` : 'No effective date'}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-[#0F1B2D] mb-1.5">{pol.title}</h3>
                  <p className="text-xs text-[#4A5568] leading-relaxed mb-3">{pol.summary || 'No summary.'}</p>

                  <div className="space-y-1.5 text-xs border-t border-[#FAF8F4] pt-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[#A0A7B4]">Surfaces:</span>
                      <span className="font-medium text-[#0F1B2D]">{pol.surfaces.length ? pol.surfaces.map(surfaceLabel).join(', ') : 'All surfaces'}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[#A0A7B4]">Enforcement:</span>
                      <span className="text-[#B42318] font-medium">{pol.actions.length ? pol.actions.map(policyActionLabel).join(' · ') : 'None listed'}</span>
                    </div>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-[#E5E1D8] flex items-center justify-between">
                  <span className="text-xs text-[#4A5568] flex items-center gap-2">
                    <span className={`px-1.5 py-0.5 rounded text-[11px] font-semibold ${STATUS_CLASS[pol.status]}`}>{POLICY_STATUS_LABEL[pol.status]}</span>
                    Checks: <b className="text-[#0F1B2D]">{pol.active_rule_count} live / {pol.rule_count}</b>
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedPolicyId(pol.id)}
                    className="text-xs text-[#B8955A] hover:underline font-medium"
                  >
                    Inspect Full Policy →
                  </button>
                </div>
              </div>
            ))}
          </div>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* Tab 2: Automatic Checks                                            */}
      {/* ------------------------------------------------------------------ */}
      {activeTab === 'rules' && (
        <Card
          title="Automated Real-Time Rule Engines"
          titleIcon={Code}
          action={
            <Btn
              small
              icon={Plus}
              disabled={!canManage || openPolicies.length === 0}
              title={!canManage ? 'Needs manager level' : openPolicies.length === 0 ? 'Create a policy first' : 'Add an automatic check'}
              onClick={() => setRuleForm('create')}
            >
              Add Rule
            </Btn>
          }
        >
          {rules.loading && !rules.page ? (
            <LoadingBlock label="Loading automatic checks" />
          ) : rules.error ? (
            <ErrorBlock title="Could not load the rules" message={rules.error} onRetry={reload} />
          ) : ruleItems.length === 0 ? (
            <EmptyBlock title="No automatic checks yet" hint="Rules belong to a policy: keyword and blocklist rules run in the evaluation sandbox today." />
          ) : (
          <ResponsiveTable>
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FAF8F4] text-[#4A5568] border-b border-[#E5E1D8]">
                <tr>
                  <th className="py-3 px-4 font-medium">Rule ID & Name</th>
                  <th className="py-3 px-4 font-medium">Policy</th>
                  <th className="py-3 px-4 font-medium">Surface</th>
                  <th className="py-3 px-4 font-medium">Type</th>
                  <th className="py-3 px-4 font-medium">Action</th>
                  <th className="py-3 px-4 font-medium">Severity</th>
                  <th className="py-3 px-4 font-medium">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E1D8]">
                {ruleItems.map((r) => {
                  const dot = STATE_DOT[r.state] || STATE_DOT.draft;
                  return (
                  <tr key={r.id} className="hover:bg-[#FAF8F4]/50">
                    <td className="py-3 px-4 font-medium text-[#0F1B2D]">
                      <div>{r.name}</div>
                      <span className="font-mono text-[11px] text-[#A0A7B4]" title={r.id}>{ruleRef(r.id)}</span>
                    </td>
                    <td className="py-3 px-4 text-[#4A5568]" title={r.policy.id}>
                      <div className="truncate max-w-[12rem]">{r.policy.title}</div>
                      <span className="font-mono text-[11px] text-[#A0A7B4]">{policyRef(r.policy.id)}</span>
                    </td>
                    <td className="py-3 px-4 text-[#0F1B2D]">{surfaceLabel(r.surface)}</td>
                    <td className="py-3 px-4 text-[#4A5568]">
                      {RULE_TYPE_LABEL[r.rule_type]}
                      {r.blocklist && <span className="block text-[11px] text-[#A0A7B4]">{r.blocklist.name}</span>}
                    </td>
                    <td className="py-3 px-4">
                      <span className={`px-2 py-0.5 rounded font-semibold ${
                        STRONG_ACTIONS.has(r.action) ? 'bg-[#FBE9E7] text-[#B42318]' : 'bg-[#FDF3E0] text-[#9A6210]'
                      }`}>
                        {policyActionLabel(r.action)}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-[#0F1B2D] font-medium">{severityText(r.severity)}</td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <span className={`inline-flex items-center gap-1 ${dot.text}`} title={r.executable ? undefined : 'Recorded as a description; not run yet'}>
                          <span className={`h-1.5 w-1.5 rounded-full ${dot.dot}`} />
                          {RULE_STATE_LABEL[r.state]}
                        </span>
                        {canManage && (
                          <>
                            {EXECUTABLE_TYPES.has(r.rule_type) && r.policy.status !== 'retired' && (
                              <button
                                type="button"
                                disabled={togglingRule === r.id}
                                onClick={() => toggleRule(r)}
                                className="text-[11px] text-[#B8955A] hover:underline disabled:opacity-50 inline-flex items-center gap-0.5"
                                aria-label={r.state === 'active' ? `Pause ${r.name}` : `Activate ${r.name}`}
                              >
                                {r.state === 'active' ? <><Pause size={11} /> Pause</> : <><Play size={11} /> Activate</>}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setRuleForm(r)}
                              className="text-[11px] text-[#4A5568] hover:underline inline-flex items-center gap-0.5"
                              aria-label={`Edit ${r.name}`}
                            >
                              <Pencil size={11} /> Edit
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </ResponsiveTable>
          )}
        </Card>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* Tab 3: Blocklists                                                  */}
      {/* ------------------------------------------------------------------ */}
      {activeTab === 'blocklists' && (
        blocklists.loading && !blocklists.page ? (
          <LoadingBlock label="Loading blocklists" />
        ) : blocklists.error ? (
          <ErrorBlock title="Could not load the blocklists" message={blocklists.error} onRetry={reload} />
        ) : (
        <div className="space-y-3">
          {canManage && (
            <div className="flex justify-end">
              <Btn small secondary icon={Plus} onClick={() => setBlocklistView('create')}>New Blocklist</Btn>
            </div>
          )}
          {blocklistItems.length === 0 ? (
            <EmptyBlock title="No blocklists yet" hint="Blocklists are phrase dictionaries that blocklist rules match against." />
          ) : (
          <div className="grid gap-4 sm:grid-cols-3">
            {blocklistItems.map((blk) => (
              <Card key={blk.id} title={blk.name} titleIcon={ListFilter}>
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs text-[#4A5568]">
                    <span>{fmtCount(blk.entry_count)} Active Entries</span>
                    <span>Updated: {fmtDate(blk.updated_at)}</span>
                  </div>
                  <div className="p-3 rounded-lg bg-[#FAF8F4] border border-[#E5E1D8] space-y-1.5">
                    <span className="text-[11px] font-medium text-[#A0A7B4] block uppercase">Sample Matches:</span>
                    <div className="flex flex-wrap gap-1">
                      {blk.examples.length ? blk.examples.map((ex) => (
                        <span key={ex} className="rounded bg-white border border-[#E5E1D8] px-2 py-0.5 text-[11px] text-[#0F1B2D]">
                          &quot;{ex}&quot;
                        </span>
                      )) : <span className="text-[11px] text-[#718096]">No entries yet.</span>}
                    </div>
                  </div>
                  <Btn small secondary className="w-full justify-center" onClick={() => setBlocklistView(blk.id)}>
                    {canManage ? 'Manage Dictionary Entries' : 'View Dictionary Entries'}
                  </Btn>
                </div>
              </Card>
            ))}
          </div>
          )}
        </div>
        )
      )}

      {/* ------------------------------------------------------------------ */}
      {/* Tab 4: Rule Test Sandbox                                           */}
      {/* ------------------------------------------------------------------ */}
      {activeTab === 'sandbox' && <Sandbox />}

      {/* Policy Drawer */}
      {selectedPolicyId && !policyForm && (
        <DetailDrawer
          open
          onClose={() => setSelectedPolicyId(null)}
          title={`${policyRef(selectedPolicyId)} Policy Detail`}
        >
          {policyError ? (
            <ErrorBlock title="Could not load this policy" message={policyError} onRetry={reload} />
          ) : !policyDetail ? (
            <LoadingBlock label="Loading the policy" rows={3} />
          ) : (
          <div className="space-y-4 text-xs">
            <div className="p-3 rounded-lg bg-[#FAF8F4] border border-[#E5E1D8]">
              <span className="text-[11px] font-mono text-[#B8955A]" title={policyDetail.id}>{policyRef(policyDetail.id)}</span>
              <h3 className="text-sm font-semibold text-[#0F1B2D]">{policyDetail.title}</h3>
              <p className="text-xs text-[#4A5568] mt-1 whitespace-pre-line">{policyDetail.summary || 'No summary.'}</p>
            </div>
            <div className="space-y-2">
              {[
                ['Category', policyDetail.category],
                ['Version', policyDetail.version],
                ['Status', POLICY_STATUS_LABEL[policyDetail.status]],
                ['Severity', severityText(policyDetail.severity)],
                ['Effective', policyDetail.effective_date ? fmtDate(policyDetail.effective_date) : 'Not set'],
                ['Owner', policyDetail.owner?.display_name || 'Unassigned'],
                ['Open cases citing it', fmtCount(policyDetail.active_cases)],
                ['Last updated', fmtDateTime(policyDetail.updated_at)],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                  <span className="text-[#4A5568]">{k}</span>
                  <span className="font-medium text-[#0F1B2D]">{v}</span>
                </div>
              ))}
            </div>
            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Automatic checks ({policyDetail.rules.length})</span>
              {policyDetail.rules.length ? (
                <ul className="space-y-1.5">
                  {policyDetail.rules.map((r) => (
                    <li key={r.id} className="flex items-center justify-between p-2 rounded-lg border border-[#E5E1D8] bg-white">
                      <span className="text-[#0F1B2D]">{r.name} <span className="text-[11px] text-[#718096]">· {RULE_TYPE_LABEL[r.rule_type]}</span></span>
                      <span className={`text-[11px] ${(STATE_DOT[r.state] || STATE_DOT.draft).text}`}>{RULE_STATE_LABEL[r.state]}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[#718096]">No checks yet.</p>
              )}
            </div>
            <Btn
              className="w-full justify-center"
              icon={Pencil}
              disabled={!canManage}
              title={canManage ? undefined : 'Needs manager level'}
              onClick={() => setPolicyForm(policyDetail)}
            >
              Edit Policy
            </Btn>
            {!canManage && <p className="text-[11px] text-[#718096]">Editing policies needs manager level.</p>}
          </div>
          )}
        </DetailDrawer>
      )}

      {policyForm && (
        <PolicyFormDrawer
          policy={policyForm === 'create' ? null : policyForm}
          onClose={() => setPolicyForm(null)}
          onSaved={(saved) => {
            toast(policyForm === 'create' ? `Policy "${saved.title}" created` : `Policy "${saved.title}" saved`);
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
            toast(ruleForm === 'create' ? `Rule "${saved.name}" added` : `Rule "${saved.name}" saved`);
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
            toast(blocklistView === 'create' ? `Blocklist "${saved.name}" created` : `Blocklist "${saved.name}" saved`);
            setBlocklistView(null);
            reload();
          }}
        />
      )}
    </AdminShell>
  );
}

/** The real matcher: POST /admin/policies/evaluate (live keyword + blocklist rules; nothing stored). */
function Sandbox() {
  const [testText, setTestText] = useState('');
  const [surface, setSurface] = useState('');
  const [testResult, setTestResult] = useState(null);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [running, setRunning] = useState(false);

  const handleTestRule = async (e) => {
    e.preventDefault();
    if (!testText.trim()) return;
    setErrors({});
    setFormError('');
    setRunning(true);
    try {
      const result = await api.admin.policies.evaluate({ text: testText, surface: surface || null });
      setTestResult(result);
    } catch (err) {
      const found = apiFieldErrors(err);
      setErrors(found);
      setFormError(found.text || found.surface ? '' : err?.message || 'The evaluation failed.');
      setTestResult(null);
    } finally {
      setRunning(false);
    }
  };

  return (
    <Card title="Interactive Policy Evaluation Sandbox" titleIcon={Play}>
      <form onSubmit={handleTestRule} className="space-y-4">
        <div>
          <label htmlFor="sandbox-text" className="block text-xs font-medium text-[#0F1B2D] mb-1.5">
            Input Content Simulation (Job Description, Screening Question, or Message)
          </label>
          <textarea
            id="sandbox-text"
            rows={4}
            maxLength={5000}
            value={testText}
            onChange={(e) => setTestText(e.target.value)}
            placeholder="Paste candidate screening question, draft job description, or message to test it against the live keyword and blocklist checks. Nothing is saved."
            className="w-full p-3 rounded-lg border border-[#E5E1D8] bg-white text-xs focus:outline-none focus:border-[#B8955A]"
            aria-invalid={Boolean(errors.text)}
          />
          <FieldError>{errors.text}</FieldError>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="sandbox-surface" className="sr-only">Surface</label>
          <select
            id="sandbox-surface"
            value={surface}
            onChange={(e) => setSurface(e.target.value)}
            className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none"
          >
            <option value="">Any surface</option>
            {Object.entries(SURFACE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <Btn type="submit" icon={Play} disabled={running || !testText.trim()}>
            {running ? 'Evaluating…' : 'Run Policy Evaluation'}
          </Btn>
          <Btn
            secondary
            icon={RotateCcw}
            onClick={() => {
              setTestText('');
              setTestResult(null);
              setErrors({});
              setFormError('');
            }}
          >
            Clear
          </Btn>
        </div>
        <FieldError>{errors.surface}</FieldError>
        {formError && <p role="alert" className="text-[11px] text-rose-700">{formError}</p>}

        {testResult && (
          <div className="mt-4 p-4 rounded-xl border border-[#E5E1D8] bg-[#FAF8F4]">
            <h4 className="text-xs font-semibold text-[#0F1B2D] mb-2 flex items-center gap-1.5">
              {!testResult.matched ? (
                <>
                  <CheckCircle2 size={16} className="text-[#2E7D5B]" />
                  <span>Compliant — No Active Rule Violations Detected</span>
                </>
              ) : (
                <>
                  <AlertTriangle size={16} className="text-[#B42318]" />
                  <span>
                    Violations Triggered ({testResult.matches.length}) · suggested action: {policyActionLabel(testResult.suggested_action)}
                  </span>
                </>
              )}
            </h4>
            <p className="text-[11px] text-[#718096]">
              {testResult.rules_checked} live check{testResult.rules_checked === 1 ? '' : 's'} evaluated.
              {testResult.rules_checked === 0 ? ' There are no live keyword or blocklist checks for this surface.' : ''}
            </p>

            {testResult.matches.length > 0 && (
              <div className="space-y-2 mt-2">
                {testResult.matches.map((h) => (
                  <div key={h.rule_id} className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-[#E5E1D8] text-xs">
                    <div>
                      <span className="font-semibold text-[#0F1B2D]">{ruleRef(h.rule_id)} {h.rule_name}</span>
                      <p className="text-[11px] text-[#4A5568]">
                        {h.policy_title} · {severityText(h.severity)} · matched: {h.phrases.map((p) => `“${p}”`).join(', ')}
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded font-bold bg-[#FBE9E7] text-[#B42318] uppercase">
                      {policyActionLabel(h.action)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </form>
    </Card>
  );
}
