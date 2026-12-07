'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  SkeletonCard,
  ToastProvider,
} from '@/components/ui/index';
import { api, type UserMeRead } from '@/lib/api/client';
import { useCareerResource, errorLabel } from '@/components/career-data';
import { useAuth } from '@/lib/auth-context';
import { RubricSkeletonContent } from './loading';

interface RubricLevel {
  label: string;
  description: string;
}

interface RubricCriterion {
  key: string;
  title: string;
  weight_pct: number;
  description: string;
  levels: RubricLevel[];
}

function RubricContent() {
  const { user } = useAuth() as { user: UserMeRead | null };

  const rubricRes = useCareerResource('practice:rubric', (signal) =>
    api.practice.rubric(signal)
  );

  const criteria = (rubricRes.data?.criteria || []) as RubricCriterion[];

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
        <PageHeader
          title="Interview Scoring Rubric"
          subtitle="Transparent evaluation standards used by the AI trainer to grade responses."
          breadcrumbs={[
            { label: 'Interview practice', href: '/jobseeker/practice' },
            { label: 'Scoring Rubric' },
          ]}
          actions={
            <Link href="/jobseeker/practice/new" className="fm-btn fm-btn--primary" style={{ color: '#fff' }}>
              Practice With This Rubric
              <Icon name="next" size={16} />
            </Link>
          }
        />

        {rubricRes.loading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : rubricRes.error ? (
          <Banner
            action={
              <Button variant="ghost" className="fm-btn--sm" onClick={rubricRes.reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load rubric:</strong> {errorLabel(rubricRes.error)}
          </Banner>
        ) : criteria.length === 0 ? (
          <Card>
            <EmptyState
              icon="readiness"
              title="Rubric unavailable"
              description="Could not load rubric criteria."
              actionLabel="Back to Practice Hub"
              actionHref="/jobseeker/practice"
            />
          </Card>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {criteria.map((crit, idx) => (
              <Card key={crit.key}>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    paddingBottom: 12,
                    borderBottom: '1px solid var(--fm-border)',
                    marginBottom: 12,
                  }}
                >
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 17, fontWeight: 700, color: 'var(--fm-ink)' }}>
                    {idx + 1}. {crit.title}
                  </h2>
                  <Badge variant="warn">Weight: {crit.weight_pct}%</Badge>
                </div>

                <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.55, overflowWrap: 'anywhere' }}>
                  {crit.description}
                </p>

                <div className="fm-row" style={{ gap: 12 }}>
                  {crit.levels.map((lvl, lIdx) => (
                    <div
                      key={lIdx}
                      style={{
                        flex: '1 1 200px',
                        minWidth: 0,
                        padding: 14,
                        borderRadius: 'var(--fm-r-sm)',
                        border: '1px solid var(--fm-border)',
                        background: 'var(--fm-bg)',
                        fontSize: 13,
                      }}
                    >
                      <strong style={{ display: 'block', color: 'var(--fm-ink)', marginBottom: 4 }}>
                        {lvl.label}
                      </strong>
                      <p style={{ margin: 0, color: 'var(--fm-muted)', lineHeight: 1.5, overflowWrap: 'anywhere' }}>
                        {lvl.description}
                      </p>
                    </div>
                  ))}
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}

export default function RubricPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><RubricSkeletonContent /></AppShell>}>
        <RubricContent />
      </Suspense>
    </ToastProvider>
  );
}
