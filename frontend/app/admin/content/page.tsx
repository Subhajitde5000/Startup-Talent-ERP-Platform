'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import RoleGuard from '@/components/role-guard';
import { useAdminAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  Drawer,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  SearchPill,
  SkeletonRow,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { fmtDate, label, roleLabel } from '../users/format';
import { audiencesLabel, contentStatusLabel, contentTypeLabel } from '../templates/templates-data';
import { AdminContentSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type HelpPage = Awaited<ReturnType<typeof api.admin.help.list>>;
type ConsentPage = Awaited<ReturnType<typeof api.admin.consents.list>>;
type ContentPage = Awaited<ReturnType<typeof api.admin.content.list>>;

interface UnifiedRow {
  key: string;
  ref: string;
  title: string;
  audience: string;
  version: string;
  owner: string;
  status: string;
  statusText: string;
  updated: string;
  summary: string | null;
  meta: string[];
  href: string;
  hrefLabel: string;
  editor?: boolean;
}

const TAB_TYPES: Record<string, 'announcement' | 'rubric'> = {
  announcements: 'announcement',
  rubrics: 'rubric',
};
const LIVE = ['published', 'active'];

function rowsFor(tab: string, data: HelpPage | ConsentPage | ContentPage | null): UnifiedRow[] {
  if (!data) return [];
  if (tab === 'articles') {
    const help = data as HelpPage;
    return help.items.map((a) => ({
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
    const consents = data as ConsentPage;
    return consents.items.map((c) => ({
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
  const content = data as ContentPage;
  return content.items.map((i) => ({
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
    meta: [
      `Type: ${contentTypeLabel(i.content_type)}`,
      i.tags.length ? `Tags: ${i.tags.join(', ')}` : '',
    ].filter(Boolean),
    href: `/admin/templates/${i.id}`,
    hrefLabel: 'Edit Document / Template',
    editor: true,
  }));
}

function ContentConsoleView({ initialTab = 'articles' }: { initialTab?: string }) {
  const router = useRouter();
  const adminAuth = useAdminAuth() as unknown as {
    hasPermission?: (perm: string) => boolean;
  } | null;
  const canCreate = adminAuth?.hasPermission?.('content.edit') ?? false;
  const { toast } = useToast();

  const [activeTab, setActiveTab] = useState(initialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [query, setQuery] = useState('');
  const [selectedItem, setSelectedItem] = useState<UnifiedRow | null>(null);
  const [reload, setReload] = useState(0);
  const [summary, setSummary] = useState<{
    help: HelpPage['counts'] | null;
    consents: ConsentPage | null;
    content: ContentPage['by_type'] | null;
  }>({ help: null, consents: null, content: null });
  const [table, setTable] = useState<{
    data: HelpPage | ConsentPage | ContentPage | null;
    error: string;
    tab: string | null;
  }>({ data: null, error: '', tab: null });

  const refresh = useCallback(() => {
    setReload((k) => k + 1);
    toast({ title: 'Content CMS refreshed' });
  }, [toast]);

  useEffect(() => {
    const t = setTimeout(() => setQuery(searchQuery.trim()), 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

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

    let load: Promise<HelpPage | ConsentPage | ContentPage>;
    if (activeTab === 'articles') load = api.admin.help.list({ q, limit: 100 }, signal);
    else if (activeTab === 'policies') load = api.admin.consents.list({ limit: 100 }, signal);
    else load = api.admin.content.list({ type: TAB_TYPES[activeTab], q, limit: 100 }, signal);

    load
      .then((data) => setTable({ data, error: '', tab: activeTab }))
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setTable({
            data: null,
            error: err instanceof ApiError ? err.message : 'Could not load this tab.',
            tab: activeTab,
          });
        }
      });
    return () => controller.abort();
  }, [activeTab, query, reload]);

  let rows = rowsFor(activeTab, table.tab === activeTab ? table.data : null);
  if (activeTab === 'policies' && query) {
    const q = query.toLowerCase();
    rows = rows.filter((r) => r.title.toLowerCase().includes(q) || r.ref.toLowerCase().includes(q));
  }

  const activePolicies = summary.consents
    ? summary.consents.items.filter((c) => c.status === 'active').length
    : null;
  const show = (n: number | null | undefined) => (n === null || n === undefined ? '—' : String(n));
  const newType = activeTab === 'announcements' ? 'announcement' : activeTab === 'rubrics' ? 'rubric' : 'template';

  const contentTabs = [
    { value: 'articles', label: 'Help Articles', count: summary.help?.total },
    { value: 'announcements', label: 'System Announcements', count: summary.content?.announcement },
    { value: 'rubrics', label: 'AI Evaluation Rubrics', count: summary.content?.rubric },
    { value: 'policies', label: 'Legal & Terms Documents', count: summary.consents?.total },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <style>{`
        .fm-cnt-desktop { display: block; }
        .fm-cnt-mobile { display: none; }
        @media (max-width: 767px) {
          .fm-cnt-desktop { display: none; }
          .fm-cnt-mobile { display: flex; flex-direction: column; gap: 12px; }
        }
      `}</style>

      <PageHeader
        breadcrumbs={[{ label: 'Content & Legal' }, { label: 'CMS' }]}
        title="Content Management & Legal CMS"
        subtitle="Knowledge base articles, official terms of service, legal compliance notices, offer templates, and AI rubrics."
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="light" onClick={refresh}>
              <Icon name="activity" size={16} />
              Refresh
            </Button>
            <Link href="/admin/templates" style={{ textDecoration: 'none' }}>
              <Button variant="light">
                Templates Console
                <Icon name="openElsewhere" size={15} />
              </Button>
            </Link>
            {canCreate && (
              <Button variant="primary" onClick={() => router.push(`/admin/templates/new?type=${newType}`)}>
                <Icon name="add" size={16} />
                Create New
              </Button>
            )}
          </div>
        }
      />

      <div className="fm-row">
        <StatCard
          label="Published Articles"
          value={show(summary.help?.published)}
          hint={summary.help ? `${summary.help.draft} draft · ${summary.help.internal} internal` : 'Help Center'}
          icon="manual"
        />
        <StatCard
          label="Active Legal Policies"
          value={show(activePolicies)}
          hint="Consent and terms documents"
          icon="policies"
        />
        <StatCard
          label="Hiring Templates"
          value={show(summary.content?.template)}
          hint="All statuses"
          icon="documents"
        />
        <StatCard
          label="AI Eval Rubrics"
          value={show(summary.content?.rubric)}
          hint="All statuses"
          icon="practice"
        />
      </div>

      <Card>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <FilterChips ariaLabel="Content categories" value={activeTab} onChange={setActiveTab} options={contentTabs} />
          <SearchPill
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search title, document ID…"
            label="Search content items"
          />
        </div>
        {(activeTab === 'articles' || activeTab === 'policies') && (
          <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 10 }}>
            Read-only here; edit in {activeTab === 'articles' ? 'Help Center' : 'Compliance'}.
          </div>
        )}
      </Card>

      <Card>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
          <Icon name="documents" size={18} />
          <div style={{ fontSize: 16, fontWeight: 700 }}>Published Documents &amp; Policies</div>
        </div>

        {table.error ? (
          <Banner action={<Button variant="sm" onClick={refresh}>Retry</Button>}>
            <strong>Could not load this tab:</strong> {table.error}
          </Banner>
        ) : table.tab !== activeTab || !table.data ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon="documents"
            title={query ? 'Nothing matches this search' : 'Nothing here yet'}
            description={query ? 'Try another title or document ID.' : 'No documents are recorded in this section yet.'}
            actionLabel={query ? 'Clear search' : undefined}
            onAction={query ? () => setSearchQuery('') : undefined}
          />
        ) : (
          <>
            <div className="fm-cnt-desktop" style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                    <th style={{ padding: '10px 8px' }}>Document ID</th>
                    <th style={{ padding: '10px 8px' }}>Title</th>
                    <th style={{ padding: '10px 8px' }}>Audience</th>
                    <th style={{ padding: '10px 8px' }}>Version</th>
                    <th style={{ padding: '10px 8px' }}>Owner / Authority</th>
                    <th style={{ padding: '10px 8px' }}>Views (30d)</th>
                    <th style={{ padding: '10px 8px' }}>Status</th>
                    <th style={{ padding: '10px 8px' }}>Last Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((item) => (
                    <tr
                      key={item.key}
                      onClick={() => setSelectedItem(item)}
                      style={{ borderBottom: '1px solid var(--fm-track)', cursor: 'pointer' }}
                    >
                      <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontWeight: 700, whiteSpace: 'nowrap' }}>{item.ref}</td>
                      <td style={{ padding: '10px 8px', fontWeight: 600, maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={item.title}>
                        {item.title}
                      </td>
                      <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>{item.audience}</td>
                      <td style={{ padding: '10px 8px', fontFamily: 'monospace', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>{item.version}</td>
                      <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>{item.owner}</td>
                      <td style={{ padding: '10px 8px', fontFamily: 'monospace', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>—</td>
                      <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                        <Badge variant={LIVE.includes(item.status) ? 'soft' : 'warn'}>{item.statusText}</Badge>
                      </td>
                      <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>{fmtDate(item.updated)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="fm-cnt-mobile">
              {rows.map((item) => (
                <div
                  key={item.key}
                  onClick={() => setSelectedItem(item)}
                  style={{
                    padding: 14,
                    borderRadius: 'var(--fm-r-md)',
                    border: '1px solid var(--fm-track)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{item.ref}</span>
                    <Badge variant={LIVE.includes(item.status) ? 'soft' : 'warn'}>{item.statusText}</Badge>
                  </div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{item.title}</div>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                    {item.audience} · {fmtDate(item.updated)}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>

      <Drawer
        open={Boolean(selectedItem)}
        onOpenChange={(open) => {
          if (!open) setSelectedItem(null);
        }}
        title={selectedItem ? `Document: ${selectedItem.ref}` : 'Document'}
      >
        {selectedItem && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13 }}>
            {selectedItem.editor && (
              <Card variant="hero">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 11, opacity: 0.78, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                      Dedicated Template / Document Editor
                    </div>
                    <div style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>{selectedItem.ref}</div>
                  </div>
                  <Link href={selectedItem.href} style={{ textDecoration: 'none', flexShrink: 0 }}>
                    <Button variant="light">
                      Open Full Page
                      <Icon name="openElsewhere" size={15} />
                    </Button>
                  </Link>
                </div>
              </Card>
            )}

            <div style={{ padding: 12, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-border)', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{selectedItem.title}</div>
              <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                Audience: {selectedItem.audience} · Version: {selectedItem.version}
              </div>
              {selectedItem.summary && <p style={{ margin: 0, lineHeight: 1.5 }}>{selectedItem.summary}</p>}
            </div>

            <div style={{ padding: 12, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-border)', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div><strong>Owner:</strong> {selectedItem.owner}</div>
              <div><strong>Status:</strong> {selectedItem.statusText}</div>
              {selectedItem.meta.map((m) => (
                <div key={m}>{m}</div>
              ))}
              <div><strong>Last updated:</strong> {fmtDate(selectedItem.updated)}</div>
              <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Views and helpfulness ratings are not tracked yet.</div>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <Link href={selectedItem.href} style={{ flex: 1, textDecoration: 'none' }}>
                <Button variant="primary" style={{ width: '100%' }}>
                  {selectedItem.hrefLabel}
                </Button>
              </Link>
              <Button variant="light" onClick={() => setSelectedItem(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}

export default function AdminContentPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminContentSkeletonContent />}>
            <ContentConsoleView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
