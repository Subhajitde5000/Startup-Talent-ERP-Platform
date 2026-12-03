'use client';

/**
 * /admin/templates (Step 15p): templates from /admin/content?type=template,
 * with category tabs and counts from the same response (by_category). The
 * search runs on the server (title, reference, tags). The drawer loads the
 * current body. Usage and feedback are not tracked, so they show "—".
 */
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FileText, RefreshCcw, Plus, ExternalLink, FolderOpen, ArrowRight } from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { Card, Btn, StatChip, TabBar, ResponsiveTable, DetailDrawer, MetricCard } from '@/components/admin-ui';
import { fmtDate } from '../users/format';
import { TEMPLATE_CATEGORIES, audiencesLabel, categoryLabel, contentStatusLabel } from './templates-data';

export default function AdminTemplatesDirectoryPage() {
  return (
    <RoleGuard adminLevel="analyst">
      <TemplatesDirectory />
    </RoleGuard>
  );
}

function TemplatesDirectory() {
  const router = useRouter();
  const { hasPermission } = useAdminAuth();
  const canEdit = hasPermission('content.edit');
  const [activeCategory, setActiveCategory] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [query, setQuery] = useState('');
  const [reload, setReload] = useState(0);
  const [state, setState] = useState({ page: null, error: '' });
  const [selectedTemplate, setSelectedTemplate] = useState(null);
  const [preview, setPreview] = useState({ body: null, error: '' });

  const refresh = useCallback(() => setReload((k) => k + 1), []);

  useEffect(() => {
    const t = setTimeout(() => setQuery(searchQuery.trim()), 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  useEffect(() => {
    const controller = new AbortController();
    setState((s) => ({ page: s.page, error: '' }));
    api.admin.content
      .list(
        {
          type: 'template',
          category: activeCategory === 'All' ? undefined : activeCategory,
          q: query || undefined,
          limit: 100,
        },
        controller.signal,
      )
      .then((page) => setState({ page, error: '' }))
      .catch((err) => {
        if (err?.name !== 'AbortError') setState({ page: null, error: err?.message || 'Could not load templates.' });
      });
    return () => controller.abort();
  }, [activeCategory, query, reload]);

  useEffect(() => {
    if (!selectedTemplate) return undefined;
    const controller = new AbortController();
    setPreview({ body: null, error: '' });
    api.admin.content
      .get(selectedTemplate.id, controller.signal)
      .then((d) => setPreview({ body: d.body, error: '' }))
      .catch((err) => {
        if (err?.name !== 'AbortError') setPreview({ body: null, error: err?.message || 'Could not load the body.' });
      });
    return () => controller.abort();
  }, [selectedTemplate]);

  const page = state.page;
  const templates = page?.items ?? [];
  const byCat = page?.by_category;
  const totalTemplates = page?.by_type.template;
  const count = (n) => (n === undefined ? '…' : String(n));

  const categoryTabs = [
    { key: 'All', label: 'All Templates', count: totalTemplates },
    ...TEMPLATE_CATEGORIES.map((c) => ({ key: c.value, label: c.label, count: byCat?.[c.value] })),
  ];

  return (
    <AdminShell active="Templates & Rubrics" onRefresh={refresh}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-[#F3EBDD] text-[#8C6B32]">
              Hiring & Legal Toolkit
            </span>
            <span className="text-xs text-[#A0A7B4]">•</span>
            <span className="text-xs text-[#4A5568]">Standardized Contract Library</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">
            Hiring, Offer & Advisory Templates
          </h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            Central repository of vetted executive offer letters, ESOP vesting schedules, FAST advisory contracts, and
            bilateral NDAs with {'{{PLACEHOLDER}}'} tokens.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn small secondary icon={RefreshCcw} onClick={refresh} title="Reload templates">
            Refresh
          </Btn>
          <Link
            href="/admin/content"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E1D8] bg-white text-xs font-medium text-[#4A5568] hover:text-[#0F1B2D] hover:bg-[#FAF8F4] transition shadow-xs"
            title="Back to Content & Legal CMS"
          >
            <FileText size={13} />
            <span>Content CMS</span>
          </Link>
          {canEdit && (
            <Btn small icon={Plus} onClick={() => router.push('/admin/templates/new')} title="Create New Template">
              Create New Template
            </Btn>
          )}
        </div>
      </div>

      {/* KPI Overview */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        <MetricCard label="All Templates" value={count(totalTemplates)} sub="Every status" status="live" />
        <MetricCard label="Offer Letters" value={count(byCat?.offer_letters)} sub="Executive & Core team" status="verified" />
        <MetricCard label="Employment Contracts" value={count(byCat?.employment_contracts)} sub="Full-stack & Remote" status="standard" />
        <MetricCard label="Advisory & FAST" value={count(byCat?.consulting_advisory)} sub="Standard vesting clauses" status="live" />
      </div>

      {/* Tabs */}
      <TabBar active={activeCategory} onChange={setActiveCategory} tabs={categoryTabs} />

      {/* Filters Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#E5E1D8] pb-3 mb-6">
        <div className="relative">
          <label htmlFor="template-search-input" className="sr-only">Search templates</label>
          <input
            id="template-search-input"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search template title, ID, or tag…"
            className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-3 text-xs w-64 sm:w-80 outline-none focus:border-[#B8955A] shadow-xs"
          />
        </div>
        <div className="text-xs text-[#4A5568] flex items-center gap-2">
          {page && (
            <span>
              Showing <strong>{templates.length}</strong> of <strong>{page.total}</strong> templates
            </span>
          )}
        </div>
      </div>

      {/* Table */}
      <Card title="Standardized Templates Repository" titleIcon={FolderOpen} padded={false}>
        {state.error ? (
          <div className="p-4">
            <ErrorBlock message={state.error} onRetry={refresh} title="Could not load templates" />
          </div>
        ) : !page ? (
          <div className="p-4">
            <LoadingBlock label="Loading templates" rows={3} />
          </div>
        ) : templates.length === 0 ? (
          <div className="p-4">
            <EmptyBlock title={query ? 'No templates match this search' : 'No templates in this category yet'} />
          </div>
        ) : (
          <ResponsiveTable>
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                  {['Template ID', 'Title & Category', 'Audience', 'Version', 'Owner / Quorum', 'Usage Count', 'Status', 'Last Modified', 'Action'].map((h) => (
                    <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {templates.map((t) => (
                  <tr
                    key={t.id}
                    onClick={() => setSelectedTemplate(t)}
                    className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] cursor-pointer transition"
                  >
                    <td className="p-3 font-mono font-medium text-[#0F1B2D] whitespace-nowrap">{t.reference}</td>
                    <td className="p-3 max-w-sm">
                      <div className="font-semibold text-[#0F1B2D] truncate" title={t.title}>
                        {t.title}
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className="text-[10px] text-[#B8955A] font-medium">{categoryLabel(t.category)}</span>
                        {t.tags.slice(0, 2).map((tg) => (
                          <span key={tg} className="text-[9px] px-1.5 py-0.2 rounded bg-gray-100 text-[#4A5568]">
                            {tg}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="p-3 text-[#4A5568] whitespace-nowrap">{audiencesLabel(t.audiences)}</td>
                    <td className="p-3 font-mono text-[#4A5568] whitespace-nowrap">{t.version}</td>
                    <td className="p-3 text-[#4A5568] whitespace-nowrap">{t.owner?.display_name ?? '—'}</td>
                    <td className="p-3 font-mono text-[#A0A7B4] whitespace-nowrap" title="Usage is not tracked yet">—</td>
                    <td className="p-3 whitespace-nowrap" title={contentStatusLabel(t.status)}>
                      <StatChip status={t.status === 'published' ? 'resolved' : 'pending'} />
                    </td>
                    <td className="p-3 text-[#4A5568] whitespace-nowrap">{fmtDate(t.updated_at)}</td>
                    <td className="p-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <Link
                        href={`/admin/templates/${t.id}`}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#B8955A] hover:text-[#8C6B32] transition"
                      >
                        <span>{canEdit && t.status !== 'archived' ? 'Edit' : 'View'}</span>
                        <ArrowRight size={11} />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ResponsiveTable>
        )}
      </Card>

      {/* Drawer */}
      {selectedTemplate && (
        <DetailDrawer open onClose={() => setSelectedTemplate(null)} title={`Template: ${selectedTemplate.reference}`}>
          <div className="space-y-4 text-xs">
            {/* Top Full-Page Navigation Banner */}
            <div className="flex items-center justify-between p-3 rounded-xl border border-[#B8955A]/40 bg-[#FAF8F4]">
              <div>
                <span className="text-[10px] uppercase font-bold tracking-wider text-[#B8955A] block">
                  Dedicated Template Editor
                </span>
                <span className="font-mono text-xs font-semibold text-[#0F1B2D]">/admin/templates/{selectedTemplate.reference}</span>
              </div>
              <Link
                href={`/admin/templates/${selectedTemplate.id}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F1B2D] text-white hover:bg-[#1A2B42] text-xs font-medium transition shadow-xs group"
                title={`Open full page editor for ${selectedTemplate.reference}`}
              >
                <span>Open Full Page</span>
                <ExternalLink size={12} className="group-hover:translate-x-0.5 transition-transform" />
              </Link>
            </div>

            <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 space-y-2">
              <div className="font-semibold text-sm text-[#0F1B2D]">{selectedTemplate.title}</div>
              <div className="text-[11px] text-[#4A5568]">
                Category: <strong>{categoryLabel(selectedTemplate.category)}</strong> • Version:{' '}
                <strong>{selectedTemplate.version}</strong>
              </div>
              {selectedTemplate.description && (
                <p className="text-[#4A5568] text-xs leading-relaxed">{selectedTemplate.description}</p>
              )}
            </div>

            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Template Contract Preview</span>
              <div className="p-3 rounded-lg border border-[#E5E1D8] bg-white font-mono text-[11px] text-[#0F1B2D] max-h-48 overflow-y-auto whitespace-pre-wrap leading-relaxed">
                {preview.error ? (
                  <span className="text-[#B42318]">{preview.error}</span>
                ) : preview.body === null ? (
                  <span className="text-[#A0A7B4]">Loading…</span>
                ) : (
                  preview.body
                )}
              </div>
            </div>

            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Metadata & Governance</span>
              <div className="p-3 rounded-lg border border-[#E5E1D8] bg-white space-y-1.5">
                <div>Owner: <strong>{selectedTemplate.owner?.display_name ?? 'Unassigned'}</strong></div>
                <div>Target Audience: <strong>{audiencesLabel(selectedTemplate.audiences)}</strong></div>
                <div>User Feedback Score: <span className="text-[#A0A7B4]">not tracked yet</span></div>
                <div>
                  Status: <span className="font-mono font-medium text-[#286749]">{contentStatusLabel(selectedTemplate.status)}</span>
                  {selectedTemplate.published_at ? ` · published ${fmtDate(selectedTemplate.published_at)}` : ''}
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 pt-2">
              <Link
                href={`/admin/templates/${selectedTemplate.id}`}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F1B2D] text-white hover:bg-[#1A2B42] text-xs font-semibold transition text-center shadow-xs"
              >
                <span>{canEdit ? 'Edit Full Template Document →' : 'View Full Template Document →'}</span>
              </Link>
              <Btn onClick={() => setSelectedTemplate(null)} secondary className="sm:w-24">
                Close
              </Btn>
            </div>
          </div>
        </DetailDrawer>
      )}
    </AdminShell>
  );
}
