'use client';

/**
 * Compliance console. Step 15j wires the record registers only:
 * processing records, vendors and DPIAs (/admin/compliance/*), plus the
 * Step 15i consent notices (/admin/consents). Analyst and above read them;
 * rows open /admin/compliance/[id]?kind=… for the record and its history.
 *
 * Step 15k wires the operations tabs: incidents (72-hour regulator clock),
 * active legal holds (managers place new ones), policies and training, the
 * upcoming calendar, and the summary strip (GET /admin/compliance/overview).
 * The posture board, retention and reports tabs have no backend yet (plans
 * K4/K5) and say so instead of showing made-up figures.
 */
import React, { useState, useMemo, useCallback, useEffect } from 'react';
import Link from 'next/link';
import {
  FileText,
  Clock,
  Lock as LockIcon,
  AlertCircle,
  Building2,
  Calendar as CalendarIcon,
  RefreshCcw,
  ChevronDown,
  ExternalLink,
  CheckCircle2,
  ShieldAlert,
  BookOpen,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { fmtCount, fmtDate, fmtDateTime, label } from '../users/format';
import { ActionToast } from '../users/reason-dialog';
import HoldForm from './hold-form';
import {
  LEGAL_BASIS_LABEL,
  RECORD_KIND,
  consentChip,
  dpiaChip,
  dpiaStatusLabel,
  processingChip,
  recordRef,
  riskClass,
  termsText,
  vendorChip,
  calendarChip,
  clockText,
  fmtPct,
  statusChip,
  trainingChip,
} from './format';
import {
  Card,
  Btn,
  StatChip,
  MetricCard,
  ResponsiveTable,
  toast,
} from '@/components/admin-ui';
import { compliancePrimaryTabs, complianceMoreTabs } from './compliance-data';

const REGISTER_LIMIT = 100;

/** Live tabs (Steps 15i/15j registers, Step 15k operations) and the API call behind each. */
const REGISTER_LOADERS = {
  'processing-records': (q, signal) => api.admin.compliance.listProcessing({ q, limit: REGISTER_LIMIT }, signal),
  'vendors-and-transfers': (q, signal) => api.admin.compliance.listVendors({ q, limit: REGISTER_LIMIT }, signal),
  'risk-and-dpias': (q, signal) => api.admin.compliance.listDpias({ q, limit: REGISTER_LIMIT }, signal),
  'consent-and-notices': (_q, signal) => api.admin.consents.list({ limit: REGISTER_LIMIT }, signal),
  'incidents-and-breaches': (q, signal) => api.admin.compliance.listIncidents({ q, limit: REGISTER_LIMIT }, signal),
  'legal-holds': (q, signal) => api.admin.compliance.listHolds({ q, status: 'active', limit: REGISTER_LIMIT }, signal),
  'policies-and-training': (q, signal) => api.admin.compliance.listTrainings({ q, limit: REGISTER_LIMIT }, signal),
  calendar: (q, signal) => api.admin.compliance.listCalendar({ q, status: 'upcoming', limit: REGISTER_LIMIT }, signal),
};

const TAB_KEYS = new Set([...compliancePrimaryTabs, ...complianceMoreTabs].map((t) => t.key));

export default function AdminCompliancePage({ initialTab, searchParams }) {
  // ?tab= lets /admin/compliance/[id] link back to the register it came from.
  const fromUrl = TAB_KEYS.has(searchParams?.tab) ? searchParams.tab : undefined;
  return (
    <RoleGuard adminLevel="analyst">
      <ComplianceConsole initialTab={fromUrl || initialTab} />
    </RoleGuard>
  );
}

function ComplianceConsole({ initialTab = 'overview' }) {
  const { hasLevel } = useAdminAuth();
  const canManage = hasLevel('manager'); // POST /admin/compliance/legal-holds
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState('--:--:--');
  const [activeTab, setActiveTab] = useState(initialTab);
  const [moreOpen, setMoreOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [holdFormOpen, setHoldFormOpen] = useState(false);

  // Summary strip (Step 15k): one overview call, reloaded with Refresh.
  const [overview, setOverview] = useState({ data: null, error: '' });
  const [overviewReload, setOverviewReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api.admin.compliance
      .overview(controller.signal)
      .then((data) => setOverview({ data, error: '' }))
      .catch((err) => {
        if (err?.name !== 'AbortError') setOverview({ data: null, error: err?.message || 'Could not load the compliance overview.' });
      });
    return () => controller.abort();
  }, [overviewReload]);

  useEffect(() => {
    setLastUpdated(
      new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })
    );
  }, []);

  // Live registers: loaded when their tab is open; search runs on the server.
  const [registerQuery, setRegisterQuery] = useState('');
  const [register, setRegister] = useState({ tab: null, page: null, error: '' });
  const [registerReload, setRegisterReload] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setRegisterQuery(searchQuery.trim()), 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  useEffect(() => {
    const load = REGISTER_LOADERS[activeTab];
    if (!load) return undefined;
    const controller = new AbortController();
    setRegister((r) => ({ tab: activeTab, page: r.tab === activeTab ? r.page : null, error: '' }));
    load(registerQuery || undefined, controller.signal)
      .then((page) => {
        setRegister({ tab: activeTab, page, error: '' });
        setLastUpdated(new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }));
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setRegister({ tab: activeTab, page: null, error: err?.message || 'Could not load this register.' });
        }
      });
    return () => controller.abort();
  }, [activeTab, registerQuery, registerReload]);

  const retryRegister = () => setRegisterReload((k) => k + 1);

  const handleRefresh = useCallback(() => {
    setRegisterReload((k) => k + 1);
    setOverviewReload((k) => k + 1);
    setRefreshing(true);
    setTimeout(() => {
      setRefreshing(false);
      setLastUpdated(
        new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })
      );
      toast('Compliance data refreshed');
    }, 600);
  }, []);

  const handleHoldPlaced = (hold) => {
    setHoldFormOpen(false);
    toast(`Legal hold ${hold.reference} placed`);
    setRegisterReload((k) => k + 1);
    setOverviewReload((k) => k + 1);
  };

  // Check if active tab belongs to the "More" dropdown
  const activeMoreTab = useMemo(() => {
    return complianceMoreTabs.find((m) => m.key === activeTab);
  }, [activeTab]);

  return (
    <AdminShell active="Compliance" onRefresh={handleRefresh}>
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">Compliance and Reporting</h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-3xl">
            Data-protection posture, processing records, retention schedules, legal holds, incidents, third-party vendors, and DPDP statutory governance.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Btn small secondary icon={RefreshCcw} onClick={handleRefresh} title="Refresh">
            Refresh
          </Btn>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-3">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label htmlFor="compliance-search-input" className="sr-only">
              Search compliance activities, incidents, vendors
            </label>
            <input
              id="compliance-search-input"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search activities, incidents, vendors…"
              className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-3 text-xs w-64 sm:w-72 outline-none focus:border-[#B8955A] shadow-xs"
            />
          </div>
        </div>
        <div className="text-xs text-[#4A5568] flex items-center gap-1.5 self-end sm:self-auto">
          <span>Updated:</span>
          <span className="font-mono font-medium text-[#0F1B2D]">{lastUpdated}</span>
        </div>
      </div>

      {/* KPI Metrics (Step 15k: GET /admin/compliance/overview). */}
      <SummaryStrip overview={overview} onRetry={() => setOverviewReload((k) => k + 1)} />

      {/* Main Tab Bar with 'More' dropdown & Side 'Data Requests' Link */}
      <div className="relative flex flex-col gap-2 border-b border-[#E5E1D8] mb-6 min-w-0 pb-2 sm:flex-row sm:items-center sm:gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist">
          {compliancePrimaryTabs.map((t) => {
            const isActive = activeTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => {
                  setActiveTab(t.key);
                  setMoreOpen(false);
                }}
                className={`whitespace-nowrap px-3.5 py-2 text-xs font-medium border-b-2 transition ${
                  isActive
                    ? 'border-[#B8955A] text-[#0F1B2D] font-semibold'
                    : 'border-transparent text-[#4A5568] hover:text-[#0F1B2D] hover:border-gray-300'
                }`}
              >
                {t.label}
              </button>
            );
          })}

        </div>

        {/* More menu stays outside the scrolling region so it is never clipped. */}
        <div className="relative shrink-0 self-start sm:self-center">
          <button
            type="button"
            onClick={() => setMoreOpen(!moreOpen)}
            aria-expanded={moreOpen}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-2 text-xs font-semibold transition ${
              activeMoreTab
                ? 'border-[#B8955A] bg-[#F3EBDD] text-[#0F1B2D]'
                : 'border-[#E5E1D8] bg-white text-[#4A5568] hover:border-[#B8955A] hover:text-[#0F1B2D]'
            }`}
          >
            <span>{activeMoreTab ? `More: ${activeMoreTab.label}` : 'More options'}</span>
            <ChevronDown size={14} className={`transition-transform duration-150 ${moreOpen ? 'rotate-180' : ''}`} />
          </button>

          {moreOpen && (
            <div className="absolute right-0 top-full z-40 mt-2 max-h-64 w-[min(18rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-[#E5E1D8] bg-white p-1.5 shadow-xl animate-in fade-in zoom-in-95">
              {complianceMoreTabs.map((m) => {
                const isSelected = activeTab === m.key;
                return (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => {
                      setActiveTab(m.key);
                      setMoreOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-xs transition ${
                      isSelected
                        ? 'bg-[#FAF8F4] font-semibold text-[#0F1B2D]'
                        : 'text-[#4A5568] hover:bg-[#FAF8F4] hover:text-[#0F1B2D]'
                    }`}
                  >
                    <span>{m.label}</span>
                    {isSelected && <span className="h-1.5 w-1.5 rounded-full bg-[#B8955A]" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Tab Bar Side Option: Data Requests Link */}
        <div className="flex shrink-0 items-center self-start sm:self-center">
          <Link
            href="/admin/data-requests"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E1D8] bg-white text-xs font-semibold text-[#0F1B2D] hover:bg-[#FAF8F4] hover:border-[#B8955A] transition shadow-xs whitespace-nowrap group"
            title="Navigate to /admin/data-requests page"
          >
            <span>Data Requests</span>
            <ExternalLink size={13} className="text-[#B8955A] group-hover:translate-x-0.5 transition-transform" />
          </Link>
        </div>
      </div>

      {/* Tab Panels */}
      <div>
        {/* =========================================================================
            PRIMARY TAB 1: Overview
           ========================================================================= */}
        {activeTab === 'overview' && (
          <div>
            <div className="mb-4">
              <h2 className="text-sm font-semibold text-[#0F1B2D]">Compliance Posture Board</h2>
              <p className="text-xs text-[#4A5568]">Per-area posture, owners and review dates.</p>
            </div>
            <EmptyBlock
              title="Posture areas are not tracked yet"
              hint="There is no record of compliance areas, owners or reviews yet. The counts above come from the live incident, legal hold, training, calendar and register data."
            />
          </div>
        )}

        {/* =========================================================================
            PRIMARY TAB 2: Processing records
           ========================================================================= */}
        {activeTab === 'processing-records' && (
          <div>
            <div className="mb-4">
              <h2 className="text-sm font-semibold text-[#0F1B2D]">Records of Processing Activities (RoPA)</h2>
              <p className="text-xs text-[#4A5568]">Inventory of personal data processing activities with legal basis, retention periods, and jurisdictions.</p>
            </div>
            <RegisterState register={register} onRetry={retryRegister} tab="processing-records" noun="processing records" searching={Boolean(registerQuery)}>
              {(page) => (
            <Card title="Processing Activities Register" titleIcon={FileText} padded={false}>
              <ResponsiveTable>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                      {['ID', 'Activity', 'Purpose', 'Legal basis', 'Data subjects', 'Recipients', 'Retention', 'Region', 'Status'].map((h) => (
                        <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {page.items.map((r) => (
                      <tr key={r.id} className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] transition">
                        <td className="p-3 font-mono font-medium whitespace-nowrap">
                          <RecordLink kind="processing" id={r.id} />
                        </td>
                        <td className="p-3 text-[#0F1B2D] whitespace-nowrap">{r.activity}</td>
                        <td className="p-3 text-[#4A5568] max-w-xs truncate" title={r.purpose || ''}>{r.purpose || '—'}</td>
                        <td className="p-3 text-[#4A5568] whitespace-nowrap">{LEGAL_BASIS_LABEL[r.legal_basis] || r.legal_basis}</td>
                        <td className="p-3 text-[#4A5568] whitespace-nowrap">{r.subject_types || '—'}</td>
                        <td className="p-3 text-[#4A5568] max-w-[12rem] truncate" title={r.recipients || ''}>{r.recipients || '—'}</td>
                        <td className="p-3 text-[#4A5568] whitespace-nowrap">{r.retention || '—'}</td>
                        <td className="p-3 text-[#4A5568] whitespace-nowrap">{r.region || '—'}</td>
                        <td className="p-3 whitespace-nowrap"><StatChip status={processingChip(r.status)} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ResponsiveTable>
              <RegisterFooter page={page} />
            </Card>
              )}
            </RegisterState>
          </div>
        )}

        {/* =========================================================================
            PRIMARY TAB 3: Retention & deletion
           ========================================================================= */}
        {activeTab === 'retention-and-deletion' && (
          <div>
            <div className="mb-4">
              <h2 className="text-sm font-semibold text-[#0F1B2D]">Retention Schedules & Automated Deletions</h2>
              <p className="text-xs text-[#4A5568]">Purge jobs, backup expiry and deletion sampling.</p>
            </div>
            <EmptyBlock
              title="Retention jobs are not tracked yet"
              hint="No automated retention or deletion job exists yet, so there are no runs, backups or sampling results to show."
            />
          </div>
        )}

        {/* =========================================================================
            PRIMARY TAB 4: Incidents & breaches
           ========================================================================= */}
        {activeTab === 'incidents-and-breaches' && (
          <div>
            <div className="mb-4">
              <h2 className="text-sm font-semibold text-[#0F1B2D]">Incidents & Breaches Log</h2>
              <p className="text-xs text-[#4A5568]">Incident management log with statutory breach notification clocks.</p>
            </div>
            <Card title="Incident Register" titleIcon={AlertCircle} padded={false}>
              <RegisterState
                register={register}
                onRetry={retryRegister}
                tab="incidents-and-breaches"
                noun="incidents"
                searching={Boolean(registerQuery)}
                hint="Support staff and above report incidents through the compliance API; each change is audited."
              >
                {(page) => (
                  <>
                    <ResponsiveTable>
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                            {['ID', 'Type', 'Severity', 'Aware at', 'Status', 'Subjects (est.)', 'Clock'].map((h) => (
                              <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {page.items.map((i) => {
                            const clock = clockText(i);
                            return (
                              <tr key={i.id} className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] transition">
                                <td className="p-3 font-mono font-medium text-[#0F1B2D] whitespace-nowrap">{i.reference}</td>
                                <td className="p-3 text-[#0F1B2D] whitespace-nowrap">{label(i.incident_type)}</td>
                                <td className="p-3 whitespace-nowrap"><StatChip status={statusChip(i.severity)} /></td>
                                <td className="p-3 text-[#4A5568] whitespace-nowrap">{fmtDateTime(i.aware_at)}</td>
                                <td className="p-3 whitespace-nowrap"><StatChip status={statusChip(i.status)} /></td>
                                <td className="p-3 text-[#4A5568] whitespace-nowrap">{fmtCount(i.subject_count)}</td>
                                <td className={`p-3 font-medium whitespace-nowrap ${clock.urgent ? 'text-[#B42318]' : 'text-[#4A5568]'}`}>{clock.text}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </ResponsiveTable>
                    <RegisterFooter page={page} />
                  </>
                )}
              </RegisterState>
            </Card>
          </div>
        )}

        {/* =========================================================================
            PRIMARY TAB 5: Legal holds
           ========================================================================= */}
        {activeTab === 'legal-holds' && (
          <div>
            <div className="mb-4">
              <h2 className="text-sm font-semibold text-[#0F1B2D]">Legal Holds Registry</h2>
              <p className="text-xs text-[#4A5568]">Preservation holds on accounts, organizations, tickets, cases and data requests. Records only: automatic deletion does not exist yet, so a hold blocks nothing.</p>
            </div>
            <Card title="Active Legal Holds" titleIcon={LockIcon} padded={false}>
              <RegisterState
                register={register}
                onRetry={retryRegister}
                tab="legal-holds"
                noun="active legal holds"
                searching={Boolean(registerQuery)}
                hint="Managers place holds with the button below; each change is audited."
              >
                {(page) => (
                  <>
                    <ResponsiveTable>
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                            {['Hold ID', 'Scope', 'Reason', 'Requested by', 'Placed by', 'Date', 'Status'].map((h) => (
                              <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {page.items.map((h) => (
                            <tr key={h.id} className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] transition">
                              <td className="p-3 font-mono font-medium text-[#0F1B2D] whitespace-nowrap">{h.reference}</td>
                              <td className="p-3 text-[#0F1B2D] whitespace-nowrap">{h.scope}</td>
                              <td className="p-3 text-[#4A5568] max-w-[18rem] truncate" title={h.hold_reason}>{h.hold_reason}</td>
                              <td className="p-3 text-[#4A5568] whitespace-nowrap capitalize">{label(h.requested_by)}</td>
                              <td className="p-3 text-[#4A5568] whitespace-nowrap">{h.placed_by?.display_name || '—'}</td>
                              <td className="p-3 text-[#4A5568] whitespace-nowrap">{fmtDate(h.placed_at)}</td>
                              <td className="p-3 whitespace-nowrap"><StatChip status={statusChip(h.status)} /></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </ResponsiveTable>
                    <RegisterFooter page={page} />
                  </>
                )}
              </RegisterState>
              {canManage && (
                <div className="p-3 bg-[#FAF8F4]/60 border-t border-[#E5E1D8]">
                  <Btn secondary onClick={() => setHoldFormOpen(true)} title="Place legal hold">
                    Place new legal hold
                  </Btn>
                </div>
              )}
            </Card>
          </div>
        )}

        {/* =========================================================================
            PRIMARY TAB 6: Vendors & transfers
           ========================================================================= */}
        {activeTab === 'vendors-and-transfers' && (
          <div>
            <div className="mb-4">
              <h2 className="text-sm font-semibold text-[#0F1B2D]">Third-Party Vendors & Data Transfers</h2>
              <p className="text-xs text-[#4A5568]">Sub-processor inventory, cross-border transfer agreements, and risk tiers.</p>
            </div>
            <RegisterState register={register} onRetry={retryRegister} tab="vendors-and-transfers" noun="vendors" searching={Boolean(registerQuery)}>
              {(page) => (
            <Card title="Vendor Register" titleIcon={Building2} padded={false}>
              <ResponsiveTable>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                      {['ID', 'Vendor', 'Service', 'Region', 'Terms', 'Risk Tier', 'Status'].map((h) => (
                        <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {page.items.map((v) => (
                      <tr key={v.id} className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] transition">
                        <td className="p-3 font-mono font-medium whitespace-nowrap">
                          <RecordLink kind="vendor" id={v.id} />
                        </td>
                        <td className="p-3 font-medium text-[#0F1B2D] whitespace-nowrap">{v.vendor}</td>
                        <td className="p-3 text-[#4A5568] whitespace-nowrap">{v.service || '—'}</td>
                        <td className="p-3 text-[#4A5568] whitespace-nowrap">{v.region || '—'}</td>
                        <td className="p-3 text-[#4A5568] whitespace-nowrap" title={v.terms || ''}>{termsText(v)}</td>
                        <td className="p-3 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded text-[11px] font-semibold capitalize ${riskClass(v.risk_tier)}`}>{v.risk_tier}</span>
                        </td>
                        <td className="p-3 whitespace-nowrap"><StatChip status={vendorChip(v.status)} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ResponsiveTable>
              <RegisterFooter page={page} />
            </Card>
              )}
            </RegisterState>
          </div>
        )}

        {/* =========================================================================
            MORE SUB-TAB 1: Consent & notices
           ========================================================================= */}
        {activeTab === 'consent-and-notices' && (
          <div>
            <div className="mb-4">
              <h2 className="text-sm font-semibold text-[#0F1B2D]">Consent Records & Statutory Notices</h2>
              <p className="text-xs text-[#4A5568]">Audited consent artifacts, multilingual notice acceptance telemetry, and withdrawal logs under DPDP rules.</p>
            </div>
            <RegisterState register={register} onRetry={retryRegister} tab="consent-and-notices" noun="consent notices" searching={false}>
              {(page) => (
            <Card title="Consent Notices" titleIcon={CheckCircle2} padded={false}>
              <ResponsiveTable>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                      {['Notice Key', 'Policy / Consent Title', 'Version', 'Language', 'Opt-in Rate', 'Status', 'Last Audit Date'].map((h) => (
                        <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {page.items.map((c) => (
                      <tr key={c.id} className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] transition">
                        <td className="p-3 font-mono font-medium text-[#0F1B2D] whitespace-nowrap">{c.key}</td>
                        <td className="p-3 font-medium text-[#0F1B2D] whitespace-nowrap">{c.title}</td>
                        <td className="p-3 font-mono text-[11px] text-[#4A5568] whitespace-nowrap">{c.version}</td>
                        <td className="p-3 text-[#4A5568] whitespace-nowrap uppercase">{c.language}</td>
                        <td className="p-3 font-mono font-bold text-emerald-800 whitespace-nowrap" title={`${fmtCount(c.stats.accepted)} accepted · ${fmtCount(c.stats.withdrawn)} withdrawn`}>
                          {c.stats.opt_in_rate ?? '—'}
                        </td>
                        <td className="p-3 whitespace-nowrap"><StatChip status={consentChip(c.status)} /></td>
                        <td className="p-3 text-[#718096] whitespace-nowrap">{fmtDate(c.last_audited_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ResponsiveTable>
              <RegisterFooter page={page} />
            </Card>
              )}
            </RegisterState>
          </div>
        )}

        {/* =========================================================================
            MORE SUB-TAB 2: Risk & DPIAs
           ========================================================================= */}
        {activeTab === 'risk-and-dpias' && (
          <div>
            <div className="mb-4">
              <h2 className="text-sm font-semibold text-[#0F1B2D]">Data Protection Impact Assessments (DPIA)</h2>
              <p className="text-xs text-[#4A5568]">Formal assessments evaluating privacy risks for high-impact platform algorithms and automated profiling.</p>
            </div>
            <RegisterState register={register} onRetry={retryRegister} tab="risk-and-dpias" noun="DPIAs" searching={Boolean(registerQuery)}>
              {(page) => (
            <Card title="DPIA Register" titleIcon={ShieldAlert} padded={false}>
              <ResponsiveTable>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                      {['DPIA ID', 'System / Feature Evaluated', 'Inherent Risk', 'Residual Risk', 'Reviewing Officer', 'Status', 'Next Review'].map((h) => (
                        <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {page.items.map((d) => (
                      <tr key={d.id} className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] transition">
                        <td className="p-3 font-mono font-medium whitespace-nowrap">
                          <RecordLink kind="dpia" id={d.id} />
                        </td>
                        <td className="p-3 font-medium text-[#0F1B2D] whitespace-nowrap">{d.system_name}</td>
                        <td className="p-3 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded text-[11px] font-semibold capitalize ${riskClass(d.risk_level)}`}>
                            {d.risk_level}
                          </span>
                        </td>
                        <td className="p-3 whitespace-nowrap">
                          {d.residual_risk ? (
                            <span className={`px-2 py-0.5 rounded text-[11px] font-semibold capitalize ${riskClass(d.residual_risk)}`}>
                              {d.residual_risk}
                            </span>
                          ) : (
                            <span className="text-[#A0A7B4]">—</span>
                          )}
                        </td>
                        <td className="p-3 text-[#4A5568] whitespace-nowrap">{d.reviewer?.display_name || 'Not assigned'}</td>
                        <td className="p-3 whitespace-nowrap" title={dpiaStatusLabel(d.status)}><StatChip status={dpiaChip(d.status)} /></td>
                        <td className={`p-3 whitespace-nowrap ${d.review_overdue ? 'text-rose-700 font-semibold' : 'text-[#718096]'}`}>
                          {fmtDate(d.next_review_on)}{d.review_overdue ? ' (overdue)' : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ResponsiveTable>
              <RegisterFooter page={page} />
            </Card>
              )}
            </RegisterState>
          </div>
        )}

        {/* =========================================================================
            MORE SUB-TAB 3: Policies & training
           ========================================================================= */}
        {activeTab === 'policies-and-training' && (
          <div>
            <div className="mb-4">
              <h2 className="text-sm font-semibold text-[#0F1B2D]">Corporate Compliance Policies & Employee Training</h2>
              <p className="text-xs text-[#4A5568]">Mandatory staff trainings with their reported completion (target 90%) and renewal date.</p>
            </div>
            <Card title="Policy Certification Registry" titleIcon={BookOpen} padded={false}>
              <RegisterState
                register={register}
                onRetry={retryRegister}
                tab="policies-and-training"
                noun="trainings"
                searching={Boolean(registerQuery)}
              >
                {(page) => (
                  <>
                    <ResponsiveTable>
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                            {['Policy ID', 'Statutory Policy Title', 'Staff Scope', 'Completion Rate', 'Status', 'Renews On'].map((h) => (
                              <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {page.items.map((t) => (
                            <tr key={t.id} className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] transition">
                              <td className="p-3 font-mono font-medium text-[#0F1B2D] whitespace-nowrap">{`POL-${t.id.slice(0, 8).toUpperCase()}`}</td>
                              <td className="p-3 font-medium text-[#0F1B2D] whitespace-nowrap">{t.title}</td>
                              <td className="p-3 text-[#4A5568] whitespace-nowrap">{t.scope || '—'}</td>
                              <td className="p-3 whitespace-nowrap">
                                <span className="font-mono font-bold text-xs text-[#0F1B2D]">{fmtPct(t.completion_pct)}</span>
                              </td>
                              <td className="p-3 whitespace-nowrap"><StatChip status={trainingChip(t)} /></td>
                              <td className={`p-3 whitespace-nowrap ${t.renewal_overdue ? 'font-medium text-[#B42318]' : 'text-[#718096]'}`}>{t.renew_on ? fmtDate(t.renew_on) : '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </ResponsiveTable>
                    <RegisterFooter page={page} />
                  </>
                )}
              </RegisterState>
            </Card>
          </div>
        )}

        {/* =========================================================================
            MORE SUB-TAB 4: Reports & exports
           ========================================================================= */}
        {activeTab === 'reports-and-exports' && (
          <div>
            <div className="mb-4">
              <h2 className="text-sm font-semibold text-[#0F1B2D]">Statutory Reports & Evidence Bundles</h2>
              <p className="text-xs text-[#4A5568]">Audit packages for regulators, external auditors and certifiers.</p>
            </div>
            <EmptyBlock
              title="No reports or exports yet"
              hint="There is no report generator yet, so no evidence packages can be produced or downloaded from here. Audit log exports are on /admin/audit."
            />
          </div>
        )}

        {/* =========================================================================
            MORE SUB-TAB 5: Calendar
           ========================================================================= */}
        {activeTab === 'calendar' && (
          <CalendarTab register={register} onRetry={retryRegister} searching={Boolean(registerQuery)} />
        )}
      </div>

      {/* Evidentiary Footer Note */}
      <div className="mt-8 text-xs text-[#4A5568] text-center sm:text-left border-t border-[#E5E1D8] pt-4">
        Evidence, not assertions — every compliance statement links directly to underlying immutable audit logs. The server enforces role-based access; compliance evidence records are non-repudiable.
      </div>

      {holdFormOpen && <HoldForm onClose={() => setHoldFormOpen(false)} onPlaced={handleHoldPlaced} />}
      <ActionToast />
    </AdminShell>
  );
}

/** Step 15k summary strip: obligations due, overdue items, open incidents, active holds. */
function SummaryStrip({ overview, onRetry }) {
  if (overview.error) {
    return (
      <div className="mb-6">
        <ErrorBlock title="Could not load the compliance overview" message={overview.error} onRetry={onRetry} />
      </div>
    );
  }
  const o = overview.data;
  if (!o) {
    return (
      <div className="mb-6">
        <LoadingBlock label="Loading compliance overview…" rows={1} />
      </div>
    );
  }
  const due = o.calendar.due_next_30_days + o.registers.vendor_terms_expiring;
  const overdue =
    o.calendar.overdue + o.trainings.renewal_overdue + o.registers.dpia_review_overdue + o.registers.vendor_terms_expired;
  const clocks = o.incidents.clock_overdue + o.incidents.clock_due_soon;
  const cards = [
    {
      label: 'Obligations Due (30 days)',
      value: fmtCount(due),
      status: due ? 'pending' : 'ok',
      sub: `${fmtCount(o.calendar.due_next_30_days)} calendar items · ${fmtCount(o.registers.vendor_terms_expiring)} vendor terms expiring`,
    },
    {
      label: 'Overdue Items',
      value: fmtCount(overdue),
      status: overdue ? 'overdue' : 'ok',
      sub: `${fmtCount(o.calendar.overdue)} calendar · ${fmtCount(o.trainings.renewal_overdue)} trainings · ${fmtCount(o.registers.dpia_review_overdue)} DPIA reviews · ${fmtCount(o.registers.vendor_terms_expired)} vendor terms`,
    },
    {
      label: 'Open Incidents',
      value: fmtCount(o.incidents.open),
      status: o.incidents.clock_overdue ? 'critical' : o.incidents.open ? 'open' : 'ok',
      sub: clocks
        ? `${fmtCount(o.incidents.clock_overdue)} regulator clocks overdue · ${fmtCount(o.incidents.clock_due_soon)} due within 24h`
        : 'No regulator clock overdue or due within 24h',
    },
    {
      label: 'Active Legal Holds',
      value: fmtCount(o.legal_holds_active),
      status: null,
      sub: 'Recorded holds (deletion is not blocked automatically yet)',
    },
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6">
      {cards.map((c) => (
        <MetricCard key={c.label} label={c.label} value={c.value} sub={c.sub} status={c.status} />
      ))}
    </div>
  );
}

/** Step 15k calendar tab: upcoming items, soonest first (overdue ones are still upcoming). */
function CalendarTab({ register, onRetry, searching }) {
  return (
    <div>
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold text-[#0F1B2D]">Compliance Milestones & Statutory Deadlines</h2>
          <p className="mt-1 text-xs text-[#4A5568]">Track upcoming filings, audits, reviews, and control milestones from one place.</p>
        </div>
        {register.tab === 'calendar' && register.page && (
          <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[#FDF3E0] px-2.5 py-1 text-[10px] font-semibold text-[#9A6210]">
            <Clock size={12} />
            {fmtCount(register.page.counts.upcoming)} upcoming milestones
          </span>
        )}
      </div>
      <RegisterState
        register={register}
        onRetry={onRetry}
        tab="calendar"
        noun="upcoming milestones"
        searching={searching}
      >
        {(page) => {
          const next = page.items.find((i) => !i.overdue) || null;
          const owned = page.items.filter((i) => i.owner).length;
          const coverage = page.items.length ? Math.round((owned / page.items.length) * 100) : 0;
          return (
            <>
              <div className="mb-5 grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-[#E5E1D8] bg-white p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#6B7280]">Next deadline</span>
                    <CalendarIcon size={16} className="text-[#B8955A]" />
                  </div>
                  <p className="font-mono text-lg font-bold text-[#0F1B2D]">{next ? fmtDate(next.due_date) : '—'}</p>
                  <p className="mt-1 truncate text-xs text-[#4A5568]">{next?.title || 'No upcoming deadline'}</p>
                </div>
                <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-rose-700">Priority review</span>
                    <AlertCircle size={16} className="text-rose-600" />
                  </div>
                  <p className="text-lg font-bold text-rose-800">
                    {fmtCount(page.counts.overdue)} {page.counts.overdue === 1 ? 'item' : 'items'}
                  </p>
                  <p className="mt-1 text-xs text-rose-700">Past their due date and still open</p>
                </div>
                <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#6B7280]">Coverage</span>
                    <CheckCircle2 size={16} className="text-[#2E7D5B]" />
                  </div>
                  <p className="text-lg font-bold text-[#0F1B2D]">{coverage}%</p>
                  <p className="mt-1 text-xs text-[#4A5568]">Milestones shown have an assigned owner</p>
                </div>
              </div>

              <Card title="Upcoming schedule" titleIcon={CalendarIcon} padded={false}>
                <div className="divide-y divide-[#E5E1D8]">
                  {page.items.map((item, idx) => (
                    <div key={item.id} className="group flex flex-col gap-4 p-4 transition hover:bg-[#FAF8F4] sm:flex-row sm:items-center">
                      <div className="flex shrink-0 items-center gap-3 sm:w-36">
                        <div className={`grid h-11 w-11 place-items-center rounded-xl ${
                          item.overdue ? 'bg-rose-50 text-rose-700' : idx === 0 || item === next ? 'bg-[#FDF3E0] text-[#9A6210]' : 'bg-[#E8F0F8] text-[#2F5D8A]'
                        }`}>
                          <CalendarIcon size={19} />
                        </div>
                        <div>
                          <p className="font-mono text-xs font-bold text-[#0F1B2D]">{fmtDate(item.due_date)}</p>
                          <p className="mt-0.5 text-[10px] text-[#6B7280]">{item.overdue ? 'Overdue' : item === next ? 'Next up' : `Milestone ${idx + 1}`}</p>
                        </div>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-xs font-semibold text-[#0F1B2D]">{item.title}</h3>
                          <span className="rounded-full bg-[#F3F4F6] px-2 py-0.5 text-[10px] capitalize text-[#4A5568]">{label(item.item_type)}</span>
                        </div>
                        <p className="mt-1 text-xs text-[#6B7280]">
                          Responsible owner: <span className="font-medium text-[#4A5568]">{item.owner?.display_name || 'Unassigned'}</span>
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-3 sm:justify-end">
                        <StatChip status={calendarChip(item)} />
                      </div>
                    </div>
                  ))}
                </div>
                <RegisterFooter page={page} />
              </Card>
            </>
          );
        }}
      </RegisterState>
    </div>
  );
}

/** Loading / error / empty for a live register tab; `children(page)` renders the table. */
function RegisterState({ register, onRetry, tab, noun, searching, hint, children }) {
  if (register.tab === tab && register.error) {
    return <ErrorBlock title={`Could not load the ${noun}`} message={register.error} onRetry={onRetry} />;
  }
  if (register.tab !== tab || !register.page) return <LoadingBlock label={`Loading ${noun}`} />;
  if (register.page.items.length === 0) {
    return (
      <EmptyBlock
        title={searching ? `No ${noun} match this search` : `No ${noun} recorded yet`}
        hint={
          searching
            ? 'Search matches names and descriptions in this register.'
            : hint || 'Managers add entries through the compliance API; each change is audited.'
        }
      />
    );
  }
  return children(register.page);
}

function RegisterFooter({ page }) {
  if (page.total <= page.items.length) return null;
  return (
    <p className="border-t border-[#E5E1D8] p-3 text-[11px] text-[#718096]">
      Showing the first {fmtCount(page.items.length)} of {fmtCount(page.total)}. Narrow the list with search.
    </p>
  );
}

function RecordLink({ kind, id }) {
  return (
    <Link
      href={`/admin/compliance/${id}?kind=${kind}`}
      className="text-[#0F1B2D] hover:text-[#B8955A] hover:underline"
      title={`Open ${RECORD_KIND[kind].label.toLowerCase()} ${id}`}
    >
      {recordRef(kind, id)}
    </Link>
  );
}

export { AdminCompliancePage };
