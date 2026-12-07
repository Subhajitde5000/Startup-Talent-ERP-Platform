'use client';

import React, { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  SkeletonCard,
  ToastProvider,
} from '@/components/ui/index';
import { api, type UserMeRead } from '@/lib/api/client';
import { useCareerResource, errorLabel } from '@/components/career-data';
import { useAuth } from '@/lib/auth-context';
import { DrillsSkeletonContent } from './loading';

interface DrillItem {
  id: string;
  title: string;
  category?: string | null;
  duration_min?: number | null;
  difficulty?: string | null;
  description?: string | null;
  prompts?: string[] | null;
}

function DrillsContent() {
  const { user } = useAuth() as { user: UserMeRead | null };
  const [categoryFilter, setCategoryFilter] = useState('All');

  const drillsRes = useCareerResource('practice:drills', (signal) =>
    api.practice.listDrills({ limit: 50 }, signal)
  );

  const drills = useMemo(() => (drillsRes.data?.items || []) as DrillItem[], [drillsRes.data]);
  const categories = useMemo(() => {
    const uniq = Array.from(new Set(drills.map((d) => d.category).filter(Boolean))) as string[];
    return ['All', ...uniq];
  }, [drills]);

  const filtered = useMemo(() => {
    if (categoryFilter === 'All') return drills;
    return drills.filter((d) => d.category === categoryFilter);
  }, [drills, categoryFilter]);

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
        <PageHeader
          title="Targeted Skill Drills"
          subtitle="Focused exercises designed to master specific interview questions."
          breadcrumbs={[
            { label: 'Interview practice', href: '/jobseeker/practice' },
            { label: 'Quick Drills' },
          ]}
          actions={
            <Link href="/jobseeker/practice/new" className="fm-btn fm-btn--primary" style={{ color: '#fff' }}>
              <Icon name="practice" size={16} />
              Full Interview Simulation
            </Link>
          }
        />

        {categories.length > 1 && (
          <div style={{ overflowX: 'auto', minWidth: 0, paddingBottom: 4 }}>
            <FilterChips
              ariaLabel="Filter drills by category"
              value={categoryFilter}
              onChange={setCategoryFilter}
              options={categories.map((cat) => ({ value: cat, label: cat }))}
            />
          </div>
        )}

        {drillsRes.loading ? (
          <div className="fm-row">
            <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
            <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
            <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
          </div>
        ) : drillsRes.error ? (
          <Banner
            action={
              <Button variant="ghost" className="fm-btn--sm" onClick={drillsRes.reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load drills:</strong> {errorLabel(drillsRes.error)}
          </Banner>
        ) : filtered.length === 0 ? (
          <Card>
            <EmptyState
              icon="practice"
              title="No drills found"
              description="Try selecting a different category or start a custom practice session."
              actionLabel={categoryFilter !== 'All' ? 'Show all drills' : 'Start custom session'}
              actionHref={categoryFilter !== 'All' ? undefined : '/jobseeker/practice/new'}
              onAction={categoryFilter !== 'All' ? () => setCategoryFilter('All') : undefined}
            />
          </Card>
        ) : (
          <div className="fm-row">
            {filtered.map((drill) => (
              <div key={drill.id} style={{ flex: '1 1 280px', minWidth: 0, display: 'flex' }}>
                <Card style={{ width: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
                      {drill.category ? <Badge variant="neutral">{drill.category}</Badge> : <span />}
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--fm-muted)' }}>
                        <Icon name="calendar" size={13} />
                        {drill.duration_min ? `${drill.duration_min} min` : drill.difficulty || 'Flexible'}
                      </span>
                    </div>
                    <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--fm-ink)', overflowWrap: 'anywhere' }}>
                      {drill.title}
                    </h2>
                    <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.55, overflowWrap: 'anywhere' }}>
                      {drill.description ||
                        drill.prompts?.[0] ||
                        'Practice concise structure using Situation, Task, Action, and Result.'}
                    </p>
                  </div>

                  <div
                    style={{
                      paddingTop: 12,
                      borderTop: '1px solid var(--fm-border)',
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <Badge variant="soft">AI Feedback Enabled</Badge>
                    <Link
                      href={`/jobseeker/practice/new?drill=${drill.id}`}
                      className="fm-btn fm-btn--primary fm-btn--sm"
                      style={{ color: '#fff' }}
                    >
                      Start Drill
                      <Icon name="next" size={14} />
                    </Link>
                  </div>
                </Card>
              </div>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}

export default function DrillsPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><DrillsSkeletonContent /></AppShell>}>
        <DrillsContent />
      </Suspense>
    </ToastProvider>
  );
}
