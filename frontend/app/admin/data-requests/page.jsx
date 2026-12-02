'use client';

/**
 * Step 15i: the data-rights and authority request register. Support staff
 * and above read and work requests; every value comes from
 * /admin/data-requests (counts are register-wide).
 */
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  FileText,
  Search,
  RefreshCcw,
  ArrowLeft,
  ChevronRight,
  ExternalLink,
  ArrowRight,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import {
  Card,
  Btn,
  ResponsiveTable,
  DetailDrawer,
  MetricCard,
  toast,
} from '@/components/admin-ui';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { ActionToast } from '../users/reason-dialog';
import { fmtCount, fmtDate } from '../users/format';
import {
  STATUS_LABEL,
  clockText,
  isClosed,
  requestRef,
  requesterText,
  statusClass,
  statusLabel,
  subjectText,
  typeLabel,
} from './format';

const PAGE_SIZE = 20;

export default function AdminDataRequestsPage() {
  return (
    <RoleGuard adminLevel="support">
      <DataRequestsRegister />
    </RoleGuard>
  );
}

function DataRequestsRegister() {
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [offset, setOffset] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [page, setPage] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedRequest, setSelectedRequest] = useState(null);

  const reload = () => setReloadKey((k) => k + 1);

  useEffect(() => {
    const t = setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setOffset(0);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const filter =
      statusFilter === 'all' ? {} : statusFilter === 'open' ? { open_only: true } : statusFilter === 'overdue' ? { overdue: true } : { status: statusFilter };
    api.admin.dataRequests
      .list({ ...filter, q: searchQuery || undefined, limit: PAGE_SIZE, offset }, controller.signal)
      .then(setPage)
      .catch((err) => {
        if (err?.name !== 'AbortError') setError(err?.message || 'Could not load the data requests.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [statusFilter, searchQuery, offset, reloadKey]);

  const handleRefresh = useCallback(() => {
    setReloadKey((k) => k + 1);
    toast('Data requests registry refreshed');
  }, []);

  const requestsList = page?.items || [];
  const total = page?.total ?? 0;
  const counts = page?.counts;
  const kpi = (n) => (counts ? fmtCount(n) : error ? '—' : '…');
  const filtered = statusFilter !== 'all' || searchQuery;

  return (
    <AdminShell active="Compliance" onRefresh={handleRefresh}>
      <ActionToast />
      {/* Breadcrumb Navigation */}
      <div className="flex items-center gap-2 text-xs text-[#718096] mb-4">
        <Link href="/admin/compliance" className="hover:text-[#0F1B2D] transition flex items-center gap-1">
          <ArrowLeft size={13} />
          <span>Back to Compliance Posture</span>
        </Link>
        <span>/</span>
        <span className="text-[#0F1B2D] font-medium">Data Rights & Statutory Requests</span>
      </div>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D] flex items-center gap-2">
            <FileText size={22} className="text-[#B8955A]" />
            <span>Data Rights & Statutory Requests</span>
          </h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            Statutory registry for DPDP user rights (access, erasure, portability) and formal law enforcement disclosures.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn small secondary icon={RefreshCcw} onClick={handleRefresh} title="Sync requests">
            Sync
          </Btn>
          <Link
            href="/admin/compliance"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E1D8] bg-white text-xs font-medium text-[#0F1B2D] hover:bg-[#FAF8F4] transition"
          >
            <span>Compliance Posture</span>
          </Link>
        </div>
      </div>

      {/* KPI Overview */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        <MetricCard label="Open Requests" value={kpi(counts?.open)} sub={counts ? `${fmtCount(counts.authority_open)} from authorities · ${fmtCount(counts.unassigned)} unassigned` : 'Statutory clock ticking'} status="pending" />
        <MetricCard
          label="Overdue"
          value={kpi(counts?.overdue)}
          sub="Past the statutory deadline"
          status={counts?.overdue ? 'critical' : 'live'}
        />
        <MetricCard
          label="Due Within 7 Days"
          value={kpi(counts?.due_within_7_days)}
          sub="Open, deadline this week"
          status="medium"
        />
        <MetricCard
          label="Closed (Last 30 Days)"
          value={kpi(counts?.closed_last_30_days)}
          sub="Fulfilled, rejected or expired"
          status="resolved"
        />
      </div>

      {/* Filters Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#E5E1D8] pb-3 mb-6">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-2.5 text-[#718096]" />
            <label htmlFor="data-requests-search" className="sr-only">Search requests</label>
            <input
              id="data-requests-search"
              type="text"
              value={searchInput}
              maxLength={100}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search authority, data subject, scope or full ID…"
              className="h-9 rounded-lg border border-[#E5E1D8] bg-white pl-8 pr-3 text-xs w-64 sm:w-80 outline-none"
            />
          </div>

          <label htmlFor="data-requests-status-filter" className="sr-only">Filter by status</label>
          <select
            id="data-requests-status-filter"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setOffset(0);
            }}
            className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none"
          >
            <option value="all">Status: All Requests</option>
            <option value="open">All open</option>
            <option value="overdue">Overdue</option>
            {Object.entries(STATUS_LABEL).map(([key, text]) => (
              <option key={key} value={key}>{text}</option>
            ))}
          </select>
        </div>

        <span className="text-xs text-[#718096]">
          Showing {fmtCount(requestsList.length)} of {fmtCount(total)} statutory requests
        </span>
      </div>

      {/* Main Table */}
      {loading && !page ? (
        <LoadingBlock label="Loading data requests" />
      ) : error ? (
        <ErrorBlock title="Could not load the data requests" message={error} onRetry={reload} />
      ) : requestsList.length === 0 ? (
        <EmptyBlock
          title={filtered ? 'No requests match these filters' : 'No data requests yet'}
          hint={
            filtered
              ? 'Search matches the authority, the data subject, the scope or a full request id.'
              : 'Requests appear here when a user asks for their data or its erasure, or when a manager records an authority notice.'
          }
        />
      ) : (
      <Card title="Statutory Requests Registry" titleIcon={FileText} padded={false}>
        <ResponsiveTable>
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                {['Request ID', 'Authority / Data Principal', 'Statutory Scope', 'Right / Notice Type', 'Received', 'Statutory Due', 'Status', 'Action'].map((h) => (
                  <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {requestsList.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => setSelectedRequest(r)}
                  className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] cursor-pointer transition"
                >
                  <td className="p-3 font-mono font-medium text-[#0F1B2D] whitespace-nowrap" title={r.id}>{requestRef(r.id)}</td>
                  <td className="p-3 font-semibold text-[#0F1B2D] max-w-xs truncate" title={requesterText(r)}>
                    {requesterText(r)}
                  </td>
                  <td className="p-3 text-[#4A5568] max-w-xs truncate" title={r.scope_preview || ''}>
                    {r.scope_preview || '—'}
                  </td>
                  <td className="p-3 whitespace-nowrap">
                    <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-700">
                      {typeLabel(r.request_type)}
                    </span>
                  </td>
                  <td className="p-3 text-[#718096] whitespace-nowrap">{fmtDate(r.received_at)}</td>
                  <td className="p-3 whitespace-nowrap">
                    <span className={`font-medium ${r.overdue ? 'text-rose-700' : !isClosed(r.status) ? 'text-amber-800' : 'text-[#718096]'}`}>
                      {fmtDate(r.due_at)}
                    </span>
                    {!isClosed(r.status) && <span className="block text-[11px] text-[#718096]">{clockText(r)}</span>}
                  </td>
                  <td className="p-3 whitespace-nowrap">
                    <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${statusClass(r.status)}`}>
                      {statusLabel(r.status)}
                    </span>
                  </td>
                  <td className="p-3 whitespace-nowrap">
                    <span className="text-xs font-medium text-[#B8955A] hover:underline flex items-center gap-1">
                      Inspect <ChevronRight size={13} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ResponsiveTable>
        {total > PAGE_SIZE && (
          <div className="flex items-center justify-between border-t border-[#E5E1D8] p-3 text-xs text-[#718096]">
            <span>
              Showing {fmtCount(offset + 1)}–{fmtCount(offset + requestsList.length)} of {fmtCount(total)}
            </span>
            <div className="flex gap-2">
              <Btn small secondary disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
                Previous
              </Btn>
              <Btn small secondary disabled={loading || offset + requestsList.length >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>
                Next
              </Btn>
            </div>
          </div>
        )}
      </Card>
      )}

      {/* Drawer */}
      {selectedRequest && (
        <DetailDrawer
          open
          onClose={() => setSelectedRequest(null)}
          title={`Request: ${requestRef(selectedRequest.id)}`}
        >
          <div className="space-y-4 text-xs">
            {/* Direct Link to Request Detail Workspace */}
            <div className="rounded-xl border border-[#E5E1D8] bg-gradient-to-r from-[#FAF8F4] via-amber-50/40 to-[#FAF8F4] p-3.5 flex items-center justify-between gap-3 shadow-xs">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-[#0F1B2D] text-[#B8955A] flex items-center justify-center shrink-0 shadow-xs">
                  <ExternalLink size={16} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-xs text-[#0F1B2D]">Open Full Request Workspace</span>
                    <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold bg-[#B8955A]/15 text-[#8C6D37]">
                      {requestRef(selectedRequest.id)}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#718096] truncate mt-0.5">
                    Records inventory, status, deadline and audit history
                  </p>
                </div>
              </div>
              <Link
                href={`/admin/data-requests/${selectedRequest.id}`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F1B2D] text-white hover:bg-[#1C2B42] text-xs font-semibold shrink-0 transition shadow-xs group"
                title={`Open ${requestRef(selectedRequest.id)}`}
              >
                <span>Open Workspace</span>
                <ArrowRight size={13} className="text-[#B8955A] group-hover:translate-x-0.5 transition-transform" />
              </Link>
            </div>

            <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-sm text-[#0F1B2D]">{typeLabel(selectedRequest.request_type)}</span>
                <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${statusClass(selectedRequest.status)}`}>
                  {statusLabel(selectedRequest.status)}
                </span>
              </div>
              <div className="text-[11px] text-[#4A5568]">
                From: <strong>{requesterText(selectedRequest)}</strong> • Due: <strong>{fmtDate(selectedRequest.due_at)}</strong>
              </div>
            </div>

            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Target Data Subject</span>
              <div className="p-3 rounded-xl border border-[#E5E1D8] bg-white font-medium text-[#0F1B2D]">
                {subjectText(selectedRequest)}
              </div>
            </div>

            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Statutory Request Scope</span>
              <p className="p-3 rounded-xl border border-[#E5E1D8] bg-white text-[#4A5568] leading-relaxed">
                {selectedRequest.scope_preview || 'No scope recorded.'}
              </p>
            </div>

            <div className="p-3 rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] flex items-center justify-between">
              <div>
                <span className="text-[11px] text-[#718096] block">Records Identified</span>
                <span className="font-mono font-bold text-sm text-[#0F1B2D]">{fmtCount(selectedRequest.records_identified)} records</span>
              </div>
              <div>
                <span className="text-[11px] text-[#718096] block">Compliance Clock</span>
                <span className={`font-semibold text-xs ${selectedRequest.overdue ? 'text-rose-700' : 'text-[#0F1B2D]'}`}>{clockText(selectedRequest)}</span>
              </div>
            </div>

            <div className="pt-2 border-t border-[#E5E1D8] space-y-2">
              <Btn onClick={() => setSelectedRequest(null)} secondary className="w-full">
                Close Drawer
              </Btn>
            </div>
          </div>
        </DetailDrawer>
      )}
    </AdminShell>
  );
}
