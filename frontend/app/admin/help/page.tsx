'use client';

/**
 * Step 15h: the admin help library — public help articles and internal
 * staff runbooks from /admin/help/articles (analyst and above read). Topic
 * counts come from the server's `counts.by_topic`; writing articles is a
 * manager action on the API and has no editor on this page yet.
 */
import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import RoleGuard from '@/components/role-guard';
import { api } from '@/lib/api/client';
import type { IconName } from '@/lib/icons';
import { fmtCount, fmtDateTime } from '../users/format';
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
  SkeletonRow,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { AdminHelpSkeletonContent } from './loading';

interface HelpTopic {
  key: string;
  label: string;
  icon: IconName;
  desc: string;
}

interface QuickLink {
  label: string;
  href: string;
  icon: IconName;
  badge: string;
}

interface HelpArticleSummary {
  id: string;
  title: string;
  internal?: boolean;
  status: string;
  updated_at: string;
  updated_by?: { display_name?: string | null } | null;
}

interface HelpArticleDetail extends HelpArticleSummary {
  audience?: string | null;
  topic?: string | null;
  summary?: string | null;
  body?: string | null;
}

interface HelpListResponse {
  items: HelpArticleSummary[];
  total: number;
  counts?: {
    by_topic?: Record<string, number>;
  };
}

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

const RECENT = 8;
const TOPIC_PAGE = 50;

const HELP_TOPICS: HelpTopic[] = [
  {
    key: 'getting-started',
    label: 'Console Onboarding & Tour',
    icon: 'manual',
    desc: 'First week checklist, console tour, hardware key setup, data masking and auditing.',
  },
  {
    key: 'runbooks',
    label: 'Operational Incident Runbooks',
    icon: 'warning',
    desc: 'Severity ladders, provider outage playbooks, failover triggers, and rollback checklists.',
  },
  {
    key: 'moderation',
    label: 'Moderation Decision Trees',
    icon: 'moderation',
    desc: 'Policy enforcement guidance, scam indicators, take-down protocols, and appeal rubrics.',
  },
  {
    key: 'verification',
    label: 'Entity Verification Manual',
    icon: 'trust',
    desc: 'Checklists, evidence thresholds, corporate registry lookups, and dual-review rules.',
  },
  {
    key: 'money',
    label: 'Financial Controls & Payouts',
    icon: 'commitments',
    desc: 'Maker-checker procedures, payout batches, refund approvals, and settlement reconciliation.',
  },
  {
    key: 'compliance',
    label: 'Statutory Compliance & DPDP',
    icon: 'policies',
    desc: 'Data-rights request fulfillment, regulatory hold procedures, and breach notification clocks.',
  },
];

const QUICK_LINKS: QuickLink[] = [
  { label: 'Admin User Manual', href: '/admin/manual', icon: 'manual', badge: 'Manual' },
  { label: 'System Status & Incidents', href: '/admin/system', icon: 'warning', badge: 'System' },
  { label: 'Escalation Directory', href: '/admin/settings', icon: 'settings', badge: 'Settings' },
  { label: 'On-Call Telemetry', href: '/admin/system', icon: 'system', badge: 'System' },
  { label: 'Audit Trail Registry', href: '/admin/audit', icon: 'documents', badge: 'Audit' },
];

function audienceText(a?: string | null): string {
  if (a === 'admin') return 'Internal runbook';
  if (a) return `For ${a === 'jobseeker' ? 'job seekers' : `${a}s`}`;
  return 'Everyone';
}

function HelpLibrary() {
  const { toast } = useToast();
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [page, setPage] = useState<HelpListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selectedTopic, setSelectedTopic] = useState<HelpTopic | null>(null);
  const [topicPage, setTopicPage] = useState<HelpListResponse | null>(null);
  const [topicError, setTopicError] = useState('');
  const [articleId, setArticleId] = useState<string | null>(null);
  const [article, setArticle] = useState<HelpArticleDetail | null>(null);
  const [articleError, setArticleError] = useState('');

  const reload = () => setReloadKey((k) => k + 1);

  useEffect(() => {
    const t = setTimeout(() => setSearchQuery(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.admin.help
      .list({ q: searchQuery || undefined, limit: searchQuery ? 20 : RECENT }, controller.signal)
      .then((res) => setPage(res as HelpListResponse))
      .catch((err: unknown) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setError(err instanceof Error ? err.message : 'Could not load the help library.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [searchQuery, reloadKey]);

  useEffect(() => {
    if (!selectedTopic) return undefined;
    const controller = new AbortController();
    setTopicPage(null);
    setTopicError('');
    api.admin.help
      .list({ topic: selectedTopic.key, limit: TOPIC_PAGE }, controller.signal)
      .then((res) => setTopicPage(res as HelpListResponse))
      .catch((err: unknown) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setTopicError(err instanceof Error ? err.message : 'Could not load this topic.');
        }
      });
    return () => controller.abort();
  }, [selectedTopic, reloadKey]);

  useEffect(() => {
    if (!articleId) return undefined;
    const controller = new AbortController();
    setArticle(null);
    setArticleError('');
    api.admin.help
      .get(articleId, controller.signal)
      .then((res) => setArticle(res as HelpArticleDetail))
      .catch((err: unknown) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setArticleError(err instanceof Error ? err.message : 'Could not load this article.');
        }
      });
    return () => controller.abort();
  }, [articleId]);

  const handleRefresh = useCallback(() => {
    setReloadKey((k) => k + 1);
    toast({ title: 'Help library refreshed' });
  }, [toast]);

  const filteredTopics = useMemo(() => {
    if (!searchQuery) return HELP_TOPICS;
    const q = searchQuery.toLowerCase();
    return HELP_TOPICS.filter(
      (t) => t.label.toLowerCase().includes(q) || t.desc.toLowerCase().includes(q)
    );
  }, [searchQuery]);

  const byTopic = page?.counts?.by_topic || {};
  const articles = page?.items || [];

  return (
    <AppShell role="admin">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Admin', href: '/admin' },
            { label: 'Help & Runbooks' },
          ]}
          title="Administrative Runbooks & Guides"
          subtitle="Internal procedures, incident escalation playbooks, compliance guidelines, and operational checklists."
          actions={
            <Button variant="light" onClick={handleRefresh}>
              Sync
            </Button>
          }
        />

        {/* Featured Admin User Manual Hero */}
        <Card variant="hero">
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 16,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 44,
                  height: 44,
                  borderRadius: 12,
                  background: 'var(--bg-surface)',
                  color: 'var(--text-primary)',
                  flexShrink: 0,
                }}
              >
                <Icon name="manual" size={22} />
              </span>
              <div>
                <div style={{ fontSize: 16, fontWeight: 700 }}>
                  Official Admin Portal User Manual (PDF &amp; Interactive)
                </div>
                <div style={{ fontSize: 13, opacity: 0.85, marginTop: 2 }}>
                  Operational reference for the admin console modules, SOP workflows, and statutory DPDP/RBI guidelines.
                </div>
              </div>
            </div>
            <Link href="/admin/manual">
              <Button variant="primary">Open User Manual</Button>
            </Link>
          </div>
        </Card>

        {/* Quick Links */}
        <div className="fm-row">
          {QUICK_LINKS.map((ql) => (
            <div key={ql.label} className="fm-col-4">
              <Link href={ql.href} style={{ textDecoration: 'none', display: 'block' }}>
                <Card>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      <Icon name={ql.icon} size={16} />
                      <span
                        style={{
                          fontSize: 13,
                          fontWeight: 600,
                          color: 'var(--text-primary)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {ql.label}
                      </span>
                    </div>
                    <Badge variant="neutral">{ql.badge}</Badge>
                  </div>
                </Card>
              </Link>
            </div>
          ))}
        </div>

        {/* Search Bar */}
        <Card>
          <div style={{ position: 'relative', maxWidth: 460 }}>
            <label htmlFor="help-search-input" className="fm-sr-only">
              Search runbooks
            </label>
            <input
              id="help-search-input"
              type="search"
              className="fm-input"
              value={searchInput}
              maxLength={100}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search runbooks, error codes, procedures…"
              style={{ paddingLeft: 36 }}
            />
            <span
              style={{
                position: 'absolute',
                left: 12,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-muted)',
                pointerEvents: 'none',
                display: 'inline-flex',
              }}
            >
              <Icon name="search" size={16} />
            </span>
          </div>
        </Card>

        {/* Topics Grid */}
        <div className="fm-row">
          {filteredTopics.map((topic) => {
            const count = byTopic[topic.key] || 0;
            return (
              <div key={topic.key} className="fm-col-4">
                <Card style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: 36,
                        height: 36,
                        borderRadius: 10,
                        background: 'var(--bg-muted)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <Icon name={topic.icon} size={18} />
                    </span>
                    <Badge variant="neutral">
                      {page ? `${fmtCount(count)} ${count === 1 ? 'Guide' : 'Guides'}` : '…'}
                    </Badge>
                  </div>
                  <div style={{ flex: 1 }}>
                    <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>
                      {topic.label}
                    </h3>
                    <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                      {topic.desc}
                    </p>
                  </div>
                  <div style={{ paddingTop: 10, borderTop: '1px solid var(--border-subtle)' }}>
                    <Button variant="ghost" onClick={() => setSelectedTopic(topic)}>
                      Open Topic
                    </Button>
                  </div>
                </Card>
              </div>
            );
          })}
        </div>

        {/* Recently Updated Guides (or search results) */}
        {loading && !page ? (
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          </Card>
        ) : error ? (
          <Banner
            action={
              <Button variant="sm" onClick={reload}>
                Retry
              </Button>
            }
          >
            {error}
          </Banner>
        ) : (
          <Card>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                marginBottom: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Icon name="manual" size={16} />
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
                  {searchQuery ? 'Matching Guides' : 'Recently Updated Operational Manuals'}
                </h2>
              </div>
              <Badge variant="neutral">{fmtCount(articles.length)}</Badge>
            </div>

            {articles.length === 0 ? (
              <EmptyState
                icon="manual"
                title={searchQuery ? 'No guides match this search' : 'No guides yet'}
                description={
                  searchQuery
                    ? 'Search matches article titles and summaries.'
                    : 'Articles and internal runbooks appear here once a manager publishes them.'
                }
                actionLabel={searchQuery ? 'Clear search' : undefined}
                onAction={searchQuery ? () => setSearchInput('') : undefined}
              />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {articles.map((guide) => (
                  <ArticleRow key={guide.id} guide={guide} onOpen={() => setArticleId(guide.id)} />
                ))}
              </div>
            )}
          </Card>
        )}

        {/* Topic Detail Drawer */}
        <Drawer
          open={Boolean(selectedTopic && !articleId)}
          onOpenChange={(open) => {
            if (!open) setSelectedTopic(null);
          }}
          title={selectedTopic ? `Manual: ${selectedTopic.label}` : 'Manual'}
          description={selectedTopic?.desc}
          footer={
            <Button variant="light" onClick={() => setSelectedTopic(null)}>
              Close Runbook
            </Button>
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
            {topicError ? (
              <Banner
                action={
                  <Button variant="sm" onClick={reload}>
                    Retry
                  </Button>
                }
              >
                {topicError}
              </Banner>
            ) : !topicPage ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <SkeletonRow />
                <SkeletonRow />
              </div>
            ) : topicPage.items.length === 0 ? (
              <EmptyState
                icon="manual"
                title="No guides in this topic yet"
                description="Published guides for this topic will appear here."
              />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {topicPage.items.map((guide) => (
                  <ArticleRow key={guide.id} guide={guide} onOpen={() => setArticleId(guide.id)} />
                ))}
                {topicPage.total > topicPage.items.length && (
                  <p style={{ margin: '4px 0 0', fontSize: 11, color: 'var(--text-muted)' }}>
                    Showing the {fmtCount(topicPage.items.length)} most recently updated of{' '}
                    {fmtCount(topicPage.total)}.
                  </p>
                )}
              </div>
            )}
          </div>
        </Drawer>

        {/* Article Detail Drawer */}
        <Drawer
          open={Boolean(articleId)}
          onOpenChange={(open) => {
            if (!open) setArticleId(null);
          }}
          title={article ? article.title : 'Guide'}
          footer={
            <Button variant="light" onClick={() => setArticleId(null)}>
              {selectedTopic ? 'Back to topic' : 'Close'}
            </Button>
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13 }}>
            {articleError ? (
              <Banner
                action={
                  <Button variant="sm" onClick={() => setArticleId(articleId)}>
                    Retry
                  </Button>
                }
              >
                {articleError}
              </Banner>
            ) : !article ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <SkeletonRow />
                <SkeletonRow />
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                  <Badge variant={article.status === 'published' ? 'soft' : 'warn'}>
                    {article.status}
                  </Badge>
                  <Badge variant="neutral">{audienceText(article.audience)}</Badge>
                  {article.topic && <Badge variant="neutral">{article.topic}</Badge>}
                </div>
                {article.summary && (
                  <p style={{ margin: 0, color: 'var(--text-muted)', lineHeight: 1.5 }}>{article.summary}</p>
                )}
                <div
                  style={{
                    padding: 14,
                    borderRadius: 12,
                    background: 'var(--bg-muted)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                    whiteSpace: 'pre-wrap',
                    lineHeight: 1.6,
                    fontSize: 13,
                  }}
                >
                  {article.body || 'No body yet.'}
                </div>
                <p style={{ margin: 0, fontSize: 11, color: 'var(--text-muted)' }}>
                  Updated {fmtDateTime(article.updated_at)}
                  {article.updated_by?.display_name ? ` by ${article.updated_by.display_name}` : ''}
                </p>
              </>
            )}
          </div>
        </Drawer>
      </div>
    </AppShell>
  );
}

function ArticleRow({ guide, onOpen }: { guide: HelpArticleSummary; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      style={{
        width: '100%',
        textAlign: 'left',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        padding: '10px 12px',
        borderRadius: 12,
        background: 'var(--bg-muted)',
        border: '1px solid var(--border-subtle)',
        cursor: 'pointer',
      }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, minWidth: 0 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>{guide.title}</span>
        {guide.internal && <Badge variant="warn">Internal</Badge>}
        {guide.status !== 'published' && <Badge variant="neutral">{guide.status}</Badge>}
        {guide.updated_by?.display_name && (
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            by {guide.updated_by.display_name}
          </span>
        )}
      </div>
      <span style={{ fontSize: 11, color: 'var(--text-muted)', flexShrink: 0 }}>
        {fmtDateTime(guide.updated_at)}
      </span>
    </button>
  );
}

export default function AdminHelpPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <Suspense fallback={<AdminHelpSkeletonContent />}>
          <HelpLibrary />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
