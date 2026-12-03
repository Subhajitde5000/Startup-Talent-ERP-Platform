'use client';

/**
 * /admin/content (Step 15p; /admin/rubrics opens it on the rubrics tab).
 * Announcements and rubrics come from /admin/content; the Help Articles tab
 * reads /admin/help/articles (Step 15h) and the Legal tab reads
 * /admin/consents (Step 15i), both read-only here with links to their own
 * pages. Views and feedback are not tracked, so those cells show "—".
 */
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FileText, RefreshCcw, Plus, ExternalLink, FolderOpen } from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { Card, Btn, StatChip, TabBar, ResponsiveTable, DetailDrawer, MetricCard } from '@/components/admin-ui';
import { fmtDate, label, roleLabel } from '../users/format';
import { audiencesLabel, contentStatusLabel, contentTypeLabel } from '../templates/templates-data';

const TAB_TYPES = { announcements: 'announcement', rubrics: 'rubric' };
const LIVE = ['published', 'active'];

/** One table row shape for every tab. */
function rowsFor(tab, data) {
  if (!data) return [];
  if (tab === 'articles') {
    return data.items.map((a) => ({
      key: a.id,
      ref: a.slug,
      title: a.title,
      audience: a.audience ? roleLabel(a.audience) : 'All Roles',
      version: '—',
      owner: a.updated_by?.display_name ?? '—',
      status: a.status,
      statusText: `${label(a.status)}${a.internal ? ' · internal' : ''}`,
      updated: a.updated_at,
      summary: a.summary,
      meta: [`Topic: ${a.topic || '—'}`],
      href: '/admin/help',
      hrefLabel: 'Open in Help Center admin',
    }));
  }
  if (tab === 'policies') {
    return data.items.map((c) => ({
      key: c.id,
      ref: c.key,
      title: c.title,
      audience: `Language: ${c.language}`,
      version: c.version,
      owner: 'Compliance',
      status: c.status,
      statusText: label(c.status),
      updated: c.published_at ?? c.updated_at,
      summary: null,
      meta: [`Last audited: ${c.last_audited_at ? fmtDate(c.last_audited_at) : 'never'}`],
      href: '/admin/compliance',
      hrefLabel: 'Open in Compliance',
    }));
  }
  return data.items.map((i) => ({
    key: i.id,
    ref: i.reference,
    title: i.title,
    audience: audiencesLabel(i.audiences),
    version: i.version,
    owner: i.owner?.display_name ?? '—',
    status: i.status,
    statusText: contentStatusLabel(i.status),
    updated: i.updated_at,
    summary: i.description,
    meta: [`Type: ${contentTypeLabel(i.content_type)}`, i.tags.length ? `Tags: ${i.tags.join(', ')}` : null].filter(Boolean),
    href: `/admin/templates/${i.id}`,
    hrefLabel: 'Edit Document / Template →',
    editor: true,
  }));
}

function AdminContentPage({ initialTab = 'articles' }) {
  return (
    <RoleGuard adminLevel="analyst">
      <ContentConsole initialTab={initialTab} />
    </RoleGuard>
  );
}

export default AdminContentPage;
export { AdminContentPage };

function ContentConsole({ initialTab }) {
  const router = useRouter();
  const { hasPermission } = useAdminAuth();
  const canCreate = hasPermission('content.edit');
  const [activeTab, setActiveTab] = useState(initialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [query, setQuery] = useState('');
  const [selectedItem, setSelectedItem] = useState(null);
  const [reload, setReload] = useState(0);
  const [summary, setSummary] = useState({ help: null, consents: null, content: null });
  const [table, setTable] = useState({ data: null, error: '', tab: null });

  const refresh = useCallback(() => setReload((k) => k + 1), []);

  useEffect(() => {
    const t = setTimeout(() => setQuery(searchQuery.trim()), 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // Counts for the KPI cards and tabs (independent of the search).
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.allSettled([
      api.admin.help.list({ limit: 1 }, signal),
      api.admin.consents.list({ limit: 100 }, signal),
      api.admin.content.list({ limit: 1 }, signal),
    ]).then(([help, consents, content]) => {
      if (signal.aborted) return;
      setSummary({
        help: help.status === 'fulfilled' ? help.value.counts : null,
        consents: consents.status === 'fulfilled' ? consents.value : null,
        content: content.status === 'fulfilled' ? content.value.by_type : null,
      });
    });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const q = query || undefined;
    setTable((s) => ({ data: s.tab === activeTab ? s.data : null, error: '', tab: activeTab }));
    let load;
    if (activeTab === 'articles') load = api.admin.help.list({ q, limit: 100 }, signal);
    else if (activeTab === 'policies') load = api.admin.consents.list({ limit: 100 }, signal);
    else load = api.admin.content.list({ type: TAB_TYPES[activeTab], q, limit: 100 }, signal);
    load
      .then((data) => setTable({ data, error: '', tab: activeTab }))
      .catch((err) => {
        if (err?.name !== 'AbortError') setTable({ data: null, error: err?.message || 'Could not load this tab.', tab: activeTab });
      });
    return () => controller.abort();
  }, [activeTab, query, reload]);

  let rows = rowsFor(activeTab, table.tab === activeTab ? table.data : null);
  if (activeTab === 'policies' && query) {
    // The consents API has no text search; filter the (small) list here.
    const q = query.toLowerCase();
    rows = rows.filter((r) => r.title.toLowerCase().includes(q) || r.ref.toLowerCase().includes(q));
  }

  const activePolicies = summary.consents ? summary.consents.items.filter((c) => c.status === 'active').length : null;
  const show = (n) => (n === null || n === undefined ? '—' : String(n));
  const contentTabs = [
    { key: 'articles', label: 'Help Articles', count: summary.help?.total },
    { key: 'announcements', label: 'System Announcements', count: summary.content?.announcement },
    { key: 'rubrics', label: 'AI Evaluation Rubrics', count: summary.content?.rubric },
    { key: 'policies', label: 'Legal & Terms Documents', count: summary.consents?.total },
  ];
  const newType = activeTab === 'announcements' ? 'announcement' : activeTab === 'rubrics' ? 'rubric' : 'template';

  return (
    <AdminShell active="Content & Legal" onRefresh={refresh}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">Content Management & Legal CMS</h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            Knowledge base articles, official terms of service, legal compliance notices, offer templates, and AI rubrics.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn small secondary icon={RefreshCcw} onClick={refresh} title="Reload">
            Refresh
          </Btn>
          {canCreate && (
            <Btn
              small
              icon={Plus}
              onClick={() => router.push(`/admin/templates/new?type=${newType}`)}
              title={`Create a new ${contentTypeLabel(newType).toLowerCase()}`}
            >
              Create New
            </Btn>
          )}
        </div>
      </div>

      {/* KPI Overview */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        <MetricCard
          label="Published Articles"
          value={show(summary.help?.published)}
          sub={summary.help ? `${summary.help.draft} draft · ${summary.help.internal} internal` : 'Help Center'}
          status="live"
        />
        <MetricCard label="Active Legal Policies" value={show(activePolicies)} sub="Consent and terms documents" status="verified" />
        <MetricCard label="Hiring Templates" value={show(summary.content?.template)} sub="All statuses" status="standard" />
        <MetricCard label="AI Eval Rubrics" value={show(summary.content?.rubric)} sub="All statuses" status="live" />
      </div>

      {/* Tabs Bar with Templates Navigation Link */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6 border-b border-[#E5E1D8]">
        <div className="flex-1 min-w-0">
          <TabBar active={activeTab} onChange={setActiveTab} tabs={contentTabs} />
        </div>
        <div className="shrink-0 pb-2 sm:pb-0">
          <Link
            href="/admin/templates"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] text-xs font-semibold text-[#0F1B2D] hover:bg-[#F3EBDD] hover:border-[#B8955A] transition shadow-xs whitespace-nowrap group"
            title="Navigate to Dedicated Templates Management Console (/admin/templates)"
          >
            <FolderOpen size={13} className="text-[#B8955A]" />
            <span>Hiring & Offer Templates Console</span>
            <ExternalLink size={12} className="text-[#4A5568] group-hover:translate-x-0.5 transition-transform" />
          </Link>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#E5E1D8] pb-3 mb-6">
        <div>
          <label htmlFor="content-search-input" className="sr-only">Search content items</label>
          <input
            id="content-search-input"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search title, document ID…"
            className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-3 text-xs w-64 sm:w-80 outline-none"
          />
        </div>
        {(activeTab === 'articles' || activeTab === 'policies') && (
          <p className="text-[11px] text-[#A0A7B4]">
            Read-only here; edit in {activeTab === 'articles' ? 'Help Center' : 'Compliance'}.
          </p>
        )}
      </div>

      {/* Table */}
      <Card title="Published Documents & Policies" titleIcon={FileText} padded={false}>
        {table.error ? (
          <div className="p-4">
            <ErrorBlock message={table.error} onRetry={refresh} title="Could not load this tab" />
          </div>
        ) : table.tab !== activeTab || !table.data ? (
          <div className="p-4">
            <LoadingBlock label="Loading documents" rows={3} />
          </div>
        ) : rows.length === 0 ? (
          <div className="p-4">
            <EmptyBlock title={query ? 'Nothing matches this search' : 'Nothing here yet'} />
          </div>
        ) : (
          <ResponsiveTable>
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                  {['Document ID', 'Title', 'Audience', 'Version', 'Owner / Authority', 'Views (30d)', 'Status', 'Last Updated'].map((h) => (
                    <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((item) => (
                  <tr
                    key={item.key}
                    onClick={() => setSelectedItem(item)}
                    className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] cursor-pointer transition"
                  >
                    <td className="p-3 font-mono font-medium text-[#0F1B2D] whitespace-nowrap">{item.ref}</td>
                    <td className="p-3 font-medium text-[#0F1B2D] max-w-sm truncate" title={item.title}>
                      {item.title}
                    </td>
                    <td className="p-3 text-[#4A5568] whitespace-nowrap">{item.audience}</td>
                    <td className="p-3 font-mono text-[#4A5568] whitespace-nowrap">{item.version}</td>
                    <td className="p-3 text-[#4A5568] whitespace-nowrap">{item.owner}</td>
                    <td className="p-3 font-mono text-[#A0A7B4] whitespace-nowrap" title="Views are not tracked yet">—</td>
                    <td className="p-3 whitespace-nowrap" title={item.statusText}>
                      <StatChip status={LIVE.includes(item.status) ? 'resolved' : 'pending'} />
                    </td>
                    <td className="p-3 text-[#4A5568] whitespace-nowrap">{fmtDate(item.updated)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ResponsiveTable>
        )}
      </Card>

      {/* Content Drawer */}
      {selectedItem && (
        <DetailDrawer open onClose={() => setSelectedItem(null)} title={`Document: ${selectedItem.ref}`}>
          <div className="space-y-4 text-xs">
            {selectedItem.editor && (
              <div className="flex items-center justify-between p-3 rounded-xl border border-[#B8955A]/40 bg-[#FAF8F4]">
                <div>
                  <span className="text-[10px] uppercase font-bold tracking-wider text-[#B8955A] block">
                    Dedicated Template / Document Editor
                  </span>
                  <span className="font-mono text-xs font-semibold text-[#0F1B2D]">/admin/templates/{selectedItem.ref}</span>
                </div>
                <Link
                  href={selectedItem.href}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F1B2D] text-white hover:bg-[#1A2B42] text-xs font-medium transition shadow-xs group"
                  title={`Open full page editor for ${selectedItem.ref}`}
                >
                  <span>Open Full Page</span>
                  <ExternalLink size={12} className="group-hover:translate-x-0.5 transition-transform" />
                </Link>
              </div>
            )}

            <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 space-y-2">
              <div className="font-semibold text-sm text-[#0F1B2D]">{selectedItem.title}</div>
              <div className="text-[11px] text-[#4A5568]">
                Audience: {selectedItem.audience} • Current Version: {selectedItem.version}
              </div>
              {selectedItem.summary && <p className="text-[#4A5568] leading-relaxed">{selectedItem.summary}</p>}
            </div>
            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Document Status & Metadata</span>
              <div className="p-3 rounded-lg border border-[#E5E1D8] bg-white space-y-1.5">
                <div>Owner: <strong>{selectedItem.owner}</strong></div>
                <div>Status: <strong>{selectedItem.statusText}</strong></div>
                {selectedItem.meta.map((m) => (
                  <div key={m}>{m}</div>
                ))}
                <div>Last updated: {fmtDate(selectedItem.updated)}</div>
                <div className="text-[#A0A7B4]">Views and helpfulness ratings are not tracked yet.</div>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-2 pt-2">
              <Link
                href={selectedItem.href}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F1B2D] text-white hover:bg-[#1A2B42] text-xs font-semibold transition text-center shadow-xs"
              >
                <span>{selectedItem.hrefLabel}</span>
              </Link>
              <Btn onClick={() => setSelectedItem(null)} secondary className="sm:w-24">
                Close
              </Btn>
            </div>
          </div>
        </DetailDrawer>
      )}
    </AdminShell>
  );
}
