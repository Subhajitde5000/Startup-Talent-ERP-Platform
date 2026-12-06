'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AppShell,
  Banner,
  Button,
  Card,
  Icon,
  PageHeader,
  ToastProvider,
} from '@/components/ui/index';
import { api, type UserMeRead } from '@/lib/api/client';
import { errorLabel } from '@/components/career-data';
import { fieldErrorsFrom } from '@/components/async-state';
import { useAuth } from '@/lib/auth-context';
import { NewPracticeSkeletonContent } from './loading';

const DIFFICULTIES = [
  { label: 'Standard', value: 'easy' },
  { label: 'Challenging', value: 'medium' },
  { label: 'Founder Strict', value: 'hard' },
] as const;

const FOCUS_AREAS = [
  { title: 'Behavioral & Leadership', desc: 'Conflict resolution, prioritization, and ownership' },
  { title: 'Technical & Architecture', desc: 'Design systems, tokens, engineering handoff, scalability' },
  { title: 'Founder Culture Fit', desc: 'Startup pace, vision alignment, and fast-growth adaptation' },
] as const;

interface DrillSummary {
  id: string;
  title: string;
  category?: string;
  difficulty?: string;
  prompts?: unknown[];
}

function NewPracticeSetupContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth() as { user: UserMeRead | null };
  const drillId = searchParams?.get('drill') || '';

  const [role, setRole] = useState('Senior Product Designer');
  const [sessionType, setSessionType] = useState('Technical & Architecture');
  const [questionCount, setQuestionCount] = useState(3);
  const [difficulty, setDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [mode, setMode] = useState<'text' | 'video'>('text');
  const [selectedDrill, setSelectedDrill] = useState<DrillSummary | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!drillId) return;
    const ctrl = new AbortController();
    api.practice
      .getDrill(drillId, ctrl.signal)
      .then((d) => {
        if (ctrl.signal.aborted) return;
        const drill = d as DrillSummary;
        setSelectedDrill(drill);
        setSessionType(drill.category || 'Technical & Architecture');
        if (drill.difficulty === 'easy' || drill.difficulty === 'medium' || drill.difficulty === 'hard') {
          setDifficulty(drill.difficulty);
        }
        if (drill.prompts?.length) {
          setQuestionCount(Math.min(15, Math.max(1, drill.prompts.length)));
        }
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [drillId]);

  const handleStart = async () => {
    setIsStarting(true);
    setError('');
    setFieldErrors({});
    try {
      const created = await api.practice.createSession({
        drill_id: selectedDrill?.id || null,
        target_role: role.trim() || null,
        focus_area: sessionType,
        difficulty,
        question_count: questionCount,
        is_video_mode: mode === 'video',
      });
      if (created.is_video_mode) {
        router.push(`/jobseeker/practice/${created.id}/video`);
      } else {
        await api.practice.startSession(created.id);
        router.push(`/jobseeker/practice/${created.id}`);
      }
    } catch (err) {
      setFieldErrors(fieldErrorsFrom(err) as Record<string, string>);
      setError(errorLabel(err));
      setIsStarting(false);
    }
  };

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      <div className="space-y-6" style={{ maxWidth: 880, paddingBottom: 40 }}>
        <PageHeader
          title="Configure AI Practice Session"
          subtitle={
            selectedDrill
              ? `Using drill: ${selectedDrill.title} (${selectedDrill.category}).`
              : 'Choose your focus area, difficulty, and question count. Completely private and unshared.'
          }
          breadcrumbs={[
            { label: 'Interview practice', href: '/jobseeker/practice' },
            { label: 'New Session' },
          ]}
          actions={
            <Link href="/jobseeker/practice" className="fm-btn fm-btn--ghost">
              Back to Practice Hub
            </Link>
          }
        />

        {error && (
          <Banner>
            <strong>Error:</strong> {error}
          </Banner>
        )}

        <Card>
          <div className="space-y-6">
            {/* Target Role */}
            <div>
              <label htmlFor="targetRole" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Target Role &amp; Discipline
              </label>
              <input
                id="targetRole"
                type="text"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                className="fm-input"
              />
              {fieldErrors.target_role && (
                <p role="alert" style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                  {fieldErrors.target_role}
                </p>
              )}
            </div>

            {/* Interview Focus Area */}
            <div>
              <span style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 8 }}>
                Interview Focus Area
              </span>
              <div className="fm-row" style={{ gap: 10 }}>
                {FOCUS_AREAS.map((t) => {
                  const isSelected = sessionType === t.title;
                  return (
                    <button
                      key={t.title}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => setSessionType(t.title)}
                      style={{
                        flex: '1 1 200px',
                        textAlign: 'left',
                        borderRadius: 'var(--fm-r-sm)',
                        border: `1px solid ${isSelected ? 'var(--fm-green)' : 'var(--fm-border)'}`,
                        background: isSelected ? 'var(--fm-green-soft)' : 'var(--fm-bg)',
                        padding: 14,
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--fm-ink)' }}>{t.title}</div>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 4, lineHeight: 1.5 }}>{t.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Question Count & Difficulty */}
            <div className="fm-row" style={{ paddingTop: 12, borderTop: '1px solid var(--fm-border)' }}>
              <div style={{ flex: '1 1 260px' }}>
                <span style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 8 }}>
                  Number of Questions
                </span>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {[3, 5, 8].map((count) => {
                    const active = questionCount === count;
                    return (
                      <button
                        key={count}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setQuestionCount(count)}
                        className={`fm-chip ${active ? 'fm-chip--active' : ''}`}
                      >
                        {count} Questions (~{count * 3} mins)
                      </button>
                    );
                  })}
                </div>
                {fieldErrors.question_count && (
                  <p role="alert" style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                    {fieldErrors.question_count}
                  </p>
                )}
              </div>

              <div style={{ flex: '1 1 260px' }}>
                <span style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 8 }}>
                  Difficulty Level
                </span>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {DIFFICULTIES.map((diff) => {
                    const active = difficulty === diff.value;
                    return (
                      <button
                        key={diff.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setDifficulty(diff.value)}
                        className={`fm-chip ${active ? 'fm-chip--active' : ''}`}
                      >
                        {diff.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Interview Mode */}
            <div>
              <span style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 8 }}>
                Interview Mode
              </span>
              <div className="fm-row" style={{ gap: 10 }}>
                {(
                  [
                    {
                      id: 'text',
                      title: 'Text Mode',
                      desc: 'Type structured answers and receive 4-dimension rubric scoring.',
                      icon: 'message' as const,
                    },
                    {
                      id: 'video',
                      title: 'Video Mode (AI Body Language + Voice)',
                      desc: 'Live webcam + speech-to-text with confidence, posture, eye contact & delivery scoring.',
                      icon: 'events' as const,
                    },
                  ] as const
                ).map((m) => {
                  const isSelected = mode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => setMode(m.id)}
                      style={{
                        flex: '1 1 240px',
                        textAlign: 'left',
                        borderRadius: 'var(--fm-r-sm)',
                        border: `1px solid ${isSelected ? 'var(--fm-green)' : 'var(--fm-border)'}`,
                        background: isSelected ? 'var(--fm-green-soft)' : 'var(--fm-bg)',
                        padding: 14,
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, color: 'var(--fm-ink)' }}>
                        <Icon name={m.icon} size={15} />
                        {m.title}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 4, lineHeight: 1.5 }}>{m.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <Banner>
              <span>
                {mode === 'video'
                  ? 'Video and audio are processed locally in your browser. No video is ever uploaded or stored on our servers—only your text transcript and summary scores are saved.'
                  : 'Your practice transcripts are private to your account. Nothing is shared with platform employers.'}
              </span>
            </Banner>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button variant="primary" onClick={handleStart} disabled={isStarting}>
                <Icon name="practice" size={16} />
                {isStarting ? 'Preparing AI Interviewer...' : 'Launch Practice Session'}
              </Button>
            </div>
          </div>
        </Card>
      </div>
    </AppShell>
  );
}

export default function NewPracticeSetupPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><NewPracticeSkeletonContent /></AppShell>}>
        <NewPracticeSetupContent />
      </Suspense>
    </ToastProvider>
  );
}
