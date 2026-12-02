'use client';

/**
 * Step 15h: the admin help library — public help articles and internal
 * staff runbooks from /admin/help/articles (analyst and above read). Topic
 * counts come from the server's `counts.by_topic`; writing articles is a
 * manager action on the API and has no editor on this page yet.
 */
import React, { useState, useMemo, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  Book,
  ArrowRight,
  ChevronRight,
  RefreshCcw,
} from 'lucide-react';
import Pill from '../support/pill';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import {
  Card,
  Btn,
  DetailDrawer,
  toast,
} from '@/components/admin-ui';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { ActionToast } from '../users/reason-dialog';
import { fmtCount, fmtDateTime } from '../users/format';
import { helpTopics, quickLinks } from './help-data';

const RECENT = 8;
const TOPIC_PAGE = 50;

const STATUS_TONE = { published: 'ok', draft: 'warn', archived: 'muted' };
const audienceText = (a) => (a === 'admin' ? 'Internal runbook' : a ? `For ${a === 'jobseeker' ? 'job seekers' : `${a}s`}` : 'Everyone');

export default function AdminHelpPage() {
  return (
    <RoleGuard adminLevel="analyst">
      <HelpLibrary />
    </RoleGuard>
  );
}

function HelpLibrary() {
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [page, setPage] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selectedTopic, setSelectedTopic] = useState(null);
  const [topicPage, setTopicPage] = useState(null);
  const [topicError, setTopicError] = useState('');
  const [articleId, setArticleId] = useState(null);
  const [article, setArticle] = useState(null);
  const [articleError, setArticleError] = useState('');

  const reload = () => setReloadKey((k) => k + 1);

  useEffect(() => {
    const t = setTimeout(() => setSearchQuery(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Recently updated (or search results) plus the library-wide counts.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.admin.help
      .list({ q: searchQuery || undefined, limit: searchQuery ? 20 : RECENT }, controller.signal)
      .then(setPage)
      .catch((err) => {
        if (err?.name !== 'AbortError') setError(err?.message || 'Could not load the help library.');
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
      .then(setTopicPage)
      .catch((err) => {
        if (err?.name !== 'AbortError') setTopicError(err?.message || 'Could not load this topic.');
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
      .then(setArticle)
      .catch((err) => {
        if (err?.name !== 'AbortError') setArticleError(err?.message || 'Could not load this article.');
      });
    return () => controller.abort();
  }, [articleId]);

  const handleRefresh = useCallback(() => {
    setReloadKey((k) => k + 1);
    toast('Help library refreshed');
  }, []);

  const filteredTopics = useMemo(() => {
    if (!searchQuery) return helpTopics;
    const q = searchQuery.toLowerCase();
    return helpTopics.filter(
      (t) => t.label.toLowerCase().includes(q) || t.desc.toLowerCase().includes(q)
    );
  }, [searchQuery]);

  const byTopic = page?.counts?.by_topic || {};
  const articles = page?.items || [];

  return (
    <AdminShell active="Help & Runbooks" onRefresh={handleRefresh}>
      <ActionToast />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">Administrative Runbooks & Guides</h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            Internal procedures, incident escalation playbooks, compliance guidelines, and operational checklists.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn small secondary onClick={handleRefresh} icon={RefreshCcw}>
            Sync
          </Btn>
        </div>
      </div>

      {/* Featured Admin User Manual Banner */}
      <div className="rounded-xl border border-[#B8955A]/50 bg-gradient-to-r from-[#0F1B2D] to-[#1E293B] p-4 text-white mb-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[#B8955A] text-[#0F1B2D]">
            <Book size={20} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-serif font-bold text-white">Official Admin Portal User Manual (PDF & Interactive)</span>
            </div>
            <p className="text-xs text-[#CBD5E1] mt-0.5">
              Operational reference for the admin console modules, SOP workflows, and statutory DPDP/RBI guidelines.
            </p>
          </div>
        </div>
        <Link
          href="/admin/manual"
          className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-[#B8955A] px-3.5 py-2 text-xs font-bold text-[#0F1B2D] hover:bg-[#D4AF37] transition shadow-xs"
        >
          <span>Open User Manual</span>
          <ArrowRight size={13} />
        </Link>
      </div>

      {/* Quick Action Cards (Fixing ADMIN-ISSUE-010 dead links) */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        {quickLinks.map((ql) => {
          const Icon = ql.icon;
          return (
            <Link
              key={ql.label}
              href={ql.href}
              className="flex items-center justify-between rounded-xl border border-[#E5E1D8] bg-white p-3.5 shadow-xs hover:border-[#B8955A] transition group"
            >
              <div className="flex items-center gap-2.5">
                <Icon size={16} className="text-[#B8955A]" />
                <span className="text-xs font-semibold text-[#0F1B2D] group-hover:text-[#B8955A] transition">
                  {ql.label}
                </span>
              </div>
              <span className="rounded bg-[#FAF8F4] border border-[#E5E1D8] px-2 py-0.5 text-[10px] font-mono text-[#4A5568]">
                {ql.badge}
              </span>
            </Link>
          );
        })}
      </div>

      {/* Search Bar */}
      <div className="border-b border-[#E5E1D8] pb-3 mb-6">
        <label htmlFor="help-search-input" className="sr-only">Search runbooks</label>
        <input
          id="help-search-input"
          type="text"
          value={searchInput}
          maxLength={100}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Search runbooks, error codes, procedures…"
          className="h-10 rounded-xl border border-[#E5E1D8] bg-white px-3.5 text-xs w-full max-w-md outline-none focus:border-[#B8955A]"
        />
      </div>

      {/* Topics Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 mb-8">
        {filteredTopics.map((topic) => {
          const Icon = topic.icon;
          return (
            <Card key={topic.key} padded className="hover:border-[#B8955A] transition cursor-pointer">
              <div
                onClick={() => setSelectedTopic(topic)}
                className="space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div className="p-2 rounded-lg bg-[#FAF8F4] text-[#0F1B2D]">
                    <Icon size={18} />
                  </div>
                  <span className="rounded-full bg-[#FAF8F4] border border-[#E5E1D8] px-2 py-0.5 text-[11px] text-[#4A5568]">
                    {page ? `${fmtCount(byTopic[topic.key] || 0)} ${byTopic[topic.key] === 1 ? 'Guide' : 'Guides'}` : '…'}
                  </span>
                </div>
                <div>
                  <h3 className="font-semibold text-sm text-[#0F1B2D]">{topic.label}</h3>
                  <p className="text-xs text-[#4A5568] mt-1 leading-relaxed">{topic.desc}</p>
                </div>
                <div className="pt-2 border-t border-[#E5E1D8] flex items-center justify-between text-xs font-semibold text-[#B8955A]">
                  <span>Open Topic</span>
                  <ChevronRight size={14} />
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      {/* Recently Updated Guides (or search results) */}
      {loading && !page ? (
        <LoadingBlock label="Loading help articles" rows={1} />
      ) : error ? (
        <ErrorBlock title="Could not load the help library" message={error} onRetry={reload} />
      ) : (
        <Card title={searchQuery ? 'Matching Guides' : 'Recently Updated Operational Manuals'} titleIcon={Book}>
          {articles.length === 0 ? (
            <EmptyBlock
              title={searchQuery ? 'No guides match this search' : 'No guides yet'}
              hint={searchQuery ? 'Search matches article titles and summaries.' : 'Articles and internal runbooks appear here once a manager publishes them.'}
            />
          ) : (
            <div className="space-y-2 text-xs">
              {articles.map((guide) => (
                <ArticleRow key={guide.id} guide={guide} onOpen={() => setArticleId(guide.id)} />
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Topic Detail Drawer */}
      {selectedTopic && !articleId && (
        <DetailDrawer open onClose={() => setSelectedTopic(null)} title={`Manual: ${selectedTopic.label}`}>
          <div className="space-y-4 text-xs">
            <p className="text-[#4A5568] leading-relaxed">{selectedTopic.desc}</p>
            {topicError ? (
              <ErrorBlock title="Could not load this topic" message={topicError} onRetry={reload} />
            ) : !topicPage ? (
              <LoadingBlock label="Loading guides" rows={1} />
            ) : topicPage.items.length === 0 ? (
              <EmptyBlock title="No guides in this topic yet" />
            ) : (
              <div className="space-y-2">
                {topicPage.items.map((guide) => (
                  <ArticleRow key={guide.id} guide={guide} onOpen={() => setArticleId(guide.id)} />
                ))}
                {topicPage.total > topicPage.items.length && (
                  <p className="text-[11px] text-[#718096]">
                    Showing the {fmtCount(topicPage.items.length)} most recently updated of {fmtCount(topicPage.total)}.
                  </p>
                )}
              </div>
            )}
            <div className="pt-2">
              <Btn onClick={() => setSelectedTopic(null)} className="w-full">
                Close Runbook
              </Btn>
            </div>
          </div>
        </DetailDrawer>
      )}

      {/* Article Drawer */}
      {articleId && (
        <DetailDrawer open onClose={() => setArticleId(null)} title={article ? article.title : 'Guide'}>
          <div className="space-y-4 text-xs">
            {articleError ? (
              <ErrorBlock title="Could not load this article" message={articleError} onRetry={() => setArticleId(articleId)} />
            ) : !article ? (
              <LoadingBlock label="Loading article" rows={1} />
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Pill tone={STATUS_TONE[article.status]}>{article.status}</Pill>
                  <span className="rounded bg-[#FAF8F4] border border-[#E5E1D8] px-2 py-0.5 text-[10px] text-[#4A5568]">
                    {audienceText(article.audience)}
                  </span>
                  {article.topic && (
                    <span className="rounded bg-[#FAF8F4] border border-[#E5E1D8] px-2 py-0.5 text-[10px] font-mono text-[#4A5568]">
                      {article.topic}
                    </span>
                  )}
                </div>
                {article.summary && <p className="text-[#4A5568] leading-relaxed">{article.summary}</p>}
                <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 text-xs text-[#0F1B2D] whitespace-pre-wrap leading-relaxed">
                  {article.body || 'No body yet.'}
                </div>
                <p className="text-[11px] text-[#718096]">
                  Updated {fmtDateTime(article.updated_at)}
                  {article.updated_by?.display_name ? ` by ${article.updated_by.display_name}` : ''}
                </p>
              </>
            )}
            <div className="pt-2">
              <Btn secondary onClick={() => setArticleId(null)} className="w-full">
                {selectedTopic ? 'Back to topic' : 'Close'}
              </Btn>
            </div>
          </div>
        </DetailDrawer>
      )}
    </AdminShell>
  );
}

function ArticleRow({ guide, onOpen }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full text-left flex items-center justify-between gap-3 border-b border-[#E5E1D8]/60 pb-2 last:border-0 hover:text-[#B8955A]"
    >
      <div className="min-w-0">
        <span className="font-semibold text-[#0F1B2D]">{guide.title}</span>
        {guide.internal && <span className="ml-2 text-[10px] font-semibold uppercase text-[#B8955A]">Internal</span>}
        {guide.status !== 'published' && <span className="ml-2 text-[10px] uppercase text-[#A0A7B4]">{guide.status}</span>}
        {guide.updated_by?.display_name && (
          <span className="text-[11px] text-[#A0A7B4] ml-2">by {guide.updated_by.display_name}</span>
        )}
      </div>
      <span className="text-[11px] text-[#4A5568] shrink-0">{fmtDateTime(guide.updated_at)}</span>
    </button>
  );
}
