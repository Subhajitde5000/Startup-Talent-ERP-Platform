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
import { fmtDate } from '../users/format';
import {
  TEMPLATE_CATEGORIES,
  audiencesLabel,
  categoryLabel,
  contentStatusLabel,
} from './templates-data';
import { AdminTemplatesSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type TemplatesPage = Awaited<ReturnType<typeof api.admin.content.list>>;
type TemplateRow = TemplatesPage['items'][number];
type ContentCategory = NonNullable<Parameters<typeof api.admin.content.list>[0]>['category'];

function TemplatesDirectoryView() {
  const router = useRouter();
  const adminAuth = useAdminAuth() as unknown as {
    hasPermission?: (perm: string) => boolean;
  } | null;
  const canEdit = adminAuth?.hasPermission?.('content.edit') ?? false;
  const { toast } = useToast();

  const [activeCategory, setActiveCategory] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [query, setQuery] = useState('');
  const [reload, setReload] = useState(0);
  const [state, setState] = useState<{ page: TemplatesPage | null; loading: boolean; error: string }>({
    page: null,
    loading: true,
    error: '',
  });
  const [selectedTemplate, setSelectedTemplate] = useState<TemplateRow | null>(null);
  const [preview, setPreview] = useState<{ body: string | null; error: string }>({
    body: null,
    error: '',
  });

  const refresh = useCallback(() => {
    setReload((k) => k + 1);
    toast({ title: 'Templates refreshed' });
  }, [toast]);

  useEffect(() => {
    const t = setTimeout(() => setQuery(searchQuery.trim()), 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  useEffect(() => {
    const controller = new AbortController();
    setState((s) => ({ page: s.page, loading: true, error: '' }));
    api.admin.content
      .list(
        {
          type: 'template',
          category: activeCategory === 'All' ? undefined : (activeCategory as ContentCategory),
          q: query || undefined,
          limit: 100,
        },
        controller.signal
      )
      .then((page) => setState({ page, loading: false, error: '' }))
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setState({
            page: null,
            loading: false,
            error: err instanceof ApiError ? err.message : 'Could not load templates.',
          });
        }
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
        if ((err as { name?: string })?.name !== 'AbortError') {
          setPreview({
            body: null,
            error: err instanceof ApiError ? err.message : 'Could not load the body.',
          });
        }
      });
    return () => controller.abort();
  }, [selectedTemplate]);

  if (state.loading && !state.page) {
    return <AdminTemplatesSkeletonContent />;
  }

  const page = state.page;
  const templates = page?.items ?? [];
  const byCat = page?.by_category as Record<string, number> | undefined;
  const totalTemplates = page?.by_type?.template;
  const count = (n: number | undefined) => (n === undefined ? '—' : String(n));

  const categoryTabs = [
    { value: 'All', label: 'All Templates', count: totalTemplates },
    ...TEMPLATE_CATEGORIES.map((c) => ({
      value: c.value,
      label: c.label,
      count: byCat?.[c.value],
    })),
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <style>{`
        .fm-tpl-desktop { display: block; }
        .fm-tpl-mobile { display: none; }
        @media (max-width: 767px) {
          .fm-tpl-desktop { display: none; }
          .fm-tpl-mobile { display: flex; flex-direction: column; gap: 12px; }
        }
      `}</style>

      <PageHeader
        breadcrumbs={[{ label: 'Hiring & Legal Toolkit' }, { label: 'Templates' }]}
        title="Hiring, Offer & Advisory Templates"
        subtitle="Central repository of vetted executive offer letters, ESOP vesting schedules, FAST advisory contracts, and bilateral NDAs with {{PLACEHOLDER}} tokens."
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="light" onClick={refresh}>
              <Icon name="activity" size={16} />
              Refresh
            </Button>
            <Link href="/admin/content" style={{ textDecoration: 'none' }}>
              <Button variant="light">Content CMS</Button>
            </Link>
            {canEdit && (
              <Button variant="primary" onClick={() => router.push('/admin/templates/new')}>
                <Icon name="add" size={16} />
                Create New Template
              </Button>
            )}
          </div>
        }
      />

      <div className="fm-row">
        <StatCard label="All Templates" value={count(totalTemplates)} hint="Every status" icon="documents" />
        <StatCard label="Offer Letters" value={count(byCat?.offer_letters)} hint="Executive & Core team" icon="offers" />
        <StatCard
          label="Employment Contracts"
          value={count(byCat?.employment_contracts)}
          hint="Full-stack & Remote"
          icon="hiring"
        />
        <StatCard
          label="Advisory & FAST"
          value={count(byCat?.consulting_advisory)}
          hint="Standard vesting clauses"
          icon="policies"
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
          <FilterChips
            ariaLabel="Template categories"
            value={activeCategory}
            onChange={setActiveCategory}
            options={categoryTabs}
          />
          <SearchPill
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search template title, ID, or tag…"
            label="Search templates"
          />
        </div>
        {page && page.total > 0 && (
          <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 10 }}>
            Showing <strong>{templates.length}</strong> of <strong>{page.total}</strong> templates
          </div>
        )}
      </Card>

      <Card>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
          <Icon name="documents" size={18} />
          <div style={{ fontSize: 16, fontWeight: 700 }}>Standardized Templates Repository</div>
        </div>

        {state.error ? (
          <Banner action={<Button variant="sm" onClick={refresh}>Retry</Button>}>
            <strong>Could not load templates:</strong> {state.error}
          </Banner>
        ) : templates.length === 0 ? (
          <EmptyState
            icon="documents"
            title={query ? 'No templates match this search' : 'No templates in this category yet'}
            description={
              query
                ? 'Try another title, reference ID, or tag.'
                : 'Create a template to standardize offer letters and agreements.'
            }
            actionLabel={query ? 'Clear search' : canEdit ? 'Create New Template' : undefined}
            onAction={
              query
                ? () => setSearchQuery('')
                : canEdit
                  ? () => router.push('/admin/templates/new')
                  : undefined
            }
          />
        ) : (
          <>
            <div className="fm-tpl-desktop" style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                    <th style={{ padding: '10px 8px' }}>Template ID</th>
                    <th style={{ padding: '10px 8px' }}>Title &amp; Category</th>
                    <th style={{ padding: '10px 8px' }}>Audience</th>
                    <th style={{ padding: '10px 8px' }}>Version</th>
                    <th style={{ padding: '10px 8px' }}>Owner</th>
                    <th style={{ padding: '10px 8px' }}>Usage</th>
                    <th style={{ padding: '10px 8px' }}>Status</th>
                    <th style={{ padding: '10px 8px' }}>Last Modified</th>
                    <th style={{ padding: '10px 8px', textAlign: 'right' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {templates.map((t) => (
                    <tr
                      key={t.id}
                      onClick={() => setSelectedTemplate(t)}
                      style={{ borderBottom: '1px solid var(--fm-track)', cursor: 'pointer' }}
                    >
                      <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontWeight: 700, whiteSpace: 'nowrap' }}>{t.reference}</td>
                      <td style={{ padding: '10px 8px', maxWidth: 260 }}>
                        <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={t.title}>
                          {t.title}
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2, fontSize: 11, color: 'var(--fm-muted)' }}>
                          <span>{categoryLabel(t.category)}</span>
                          {t.tags.slice(0, 2).map((tg) => (
                            <span key={tg}>· {tg}</span>
                          ))}
                        </div>
                      </td>
                      <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>{audiencesLabel(t.audiences)}</td>
                      <td style={{ padding: '10px 8px', fontFamily: 'monospace', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>{t.version}</td>
                      <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>{t.owner?.display_name ?? '—'}</td>
                      <td style={{ padding: '10px 8px', fontFamily: 'monospace', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>—</td>
                      <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                        <Badge variant={t.status === 'published' ? 'soft' : 'warn'}>{contentStatusLabel(t.status)}</Badge>
                      </td>
                      <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>{fmtDate(t.updated_at)}</td>
                      <td style={{ padding: '10px 8px', textAlign: 'right', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                        <Link href={`/admin/templates/${t.id}`} style={{ textDecoration: 'none' }}>
                          <Button variant="sm">
                            {canEdit && t.status !== 'archived' ? 'Edit' : 'View'}
                            <Icon name="next" size={14} />
                          </Button>
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="fm-tpl-mobile">
              {templates.map((t) => (
                <div
                  key={t.id}
                  onClick={() => setSelectedTemplate(t)}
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
                    <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{t.reference}</span>
                    <Badge variant={t.status === 'published' ? 'soft' : 'warn'}>{contentStatusLabel(t.status)}</Badge>
                  </div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{t.title}</div>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                    {categoryLabel(t.category)} · v{t.version}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>

      <Drawer
        open={Boolean(selectedTemplate)}
        onOpenChange={(open) => {
          if (!open) setSelectedTemplate(null);
        }}
        title={selectedTemplate ? `Template: ${selectedTemplate.reference}` : 'Template'}
      >
        {selectedTemplate && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13 }}>
            <Card variant="hero">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 11, opacity: 0.78, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                    Dedicated Template Editor
                  </div>
                  <div style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>{selectedTemplate.reference}</div>
                </div>
                <Link href={`/admin/templates/${selectedTemplate.id}`} style={{ textDecoration: 'none', flexShrink: 0 }}>
                  <Button variant="light">
                    Open Full Page
                    <Icon name="openElsewhere" size={15} />
                  </Button>
                </Link>
              </div>
            </Card>

            <div style={{ padding: 12, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-border)', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{selectedTemplate.title}</div>
              <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                Category: <strong>{categoryLabel(selectedTemplate.category)}</strong> · Version:{' '}
                <strong>{selectedTemplate.version}</strong>
              </div>
              {selectedTemplate.description && <p style={{ margin: 0, lineHeight: 1.5 }}>{selectedTemplate.description}</p>}
            </div>

            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Template Contract Preview
              </div>
              <div
                style={{
                  padding: 12,
                  borderRadius: 'var(--fm-r-md)',
                  border: '1px solid var(--fm-border)',
                  fontFamily: 'monospace',
                  fontSize: 12,
                  maxHeight: 200,
                  overflowY: 'auto',
                  whiteSpace: 'pre-wrap',
                  lineHeight: 1.5,
                }}
              >
                {preview.error ? (
                  <span style={{ color: '#B42318' }}>{preview.error}</span>
                ) : preview.body === null ? (
                  <span style={{ color: 'var(--fm-muted)' }}>Loading…</span>
                ) : (
                  preview.body
                )}
              </div>
            </div>

            <div style={{ padding: 12, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-border)', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div><strong>Owner:</strong> {selectedTemplate.owner?.display_name ?? 'Unassigned'}</div>
              <div><strong>Target Audience:</strong> {audiencesLabel(selectedTemplate.audiences)}</div>
              <div>
                <strong>Status:</strong> {contentStatusLabel(selectedTemplate.status)}
                {selectedTemplate.published_at ? ` · published ${fmtDate(selectedTemplate.published_at)}` : ''}
              </div>
              <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>User feedback score is not tracked yet.</div>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <Link href={`/admin/templates/${selectedTemplate.id}`} style={{ flex: 1, textDecoration: 'none' }}>
                <Button variant="primary" style={{ width: '100%' }}>
                  {canEdit ? 'Edit Full Template Document' : 'View Full Template Document'}
                </Button>
              </Link>
              <Button variant="light" onClick={() => setSelectedTemplate(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}

export default function AdminTemplatesDirectoryPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminTemplatesSkeletonContent />}>
            <TemplatesDirectoryView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
