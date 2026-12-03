'use client';

/**
 * /admin/ai-quality/reviews/[id] (Step 15o): one blinded AI review from
 * /admin/ai-quality/reviews/{id}. Analysts and above read the case; a
 * manager who did not open it claims it (or takes it over), decides it with
 * a human score and notes, or closes it — each with a reason. The AI output
 * itself (/subject) is loaded only when a manager asks for it, because every
 * view is recorded as sensitive access. A decision is recorded only; it does
 * not change the user's score yet.
 */
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { ArrowLeft, Brain, Eye, EyeOff, Scale, Save, UserCheck, XCircle, History } from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { ErrorBlock, FieldError, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { Card, Btn, toast } from '@/components/admin-ui';
import ReasonDialog, { ActionToast, apiFieldErrors } from '../../../users/reason-dialog';
import { fmtDateTime, label } from '../../../users/format';
import {
  AI_DECISIONS,
  decisionLabel,
  featureLabel,
  reviewStatusLabel,
  slaText,
  sourceLabel,
} from '../../ai-quality-data';

export default function AiBlindReviewPage({ params }) {
  return (
    <RoleGuard adminLevel="analyst">
      <AiBlindReview reviewId={params?.id} />
    </RoleGuard>
  );
}

function AiBlindReview({ reviewId }) {
  const { admin, hasPermission } = useAdminAuth();
  const isReviewer = hasPermission('ai_quality.review');

  const [reload, setReload] = useState(0);
  const [state, setState] = useState({ review: null, error: '' });
  const [subject, setSubject] = useState({ data: null, error: '', loading: false });
  const [humanScore, setHumanScore] = useState(50);
  const [showAiScore, setShowAiScore] = useState(false);
  const [notes, setNotes] = useState('');
  const [decision, setDecision] = useState('confirm');
  const [errors, setErrors] = useState({});
  const [dialog, setDialog] = useState(null); // 'claim' | 'close' | 'decide'

  useEffect(() => {
    const controller = new AbortController();
    api.admin.aiQuality
      .getReview(reviewId, controller.signal)
      .then((review) => {
        setState({ review, error: '' });
        if (review.human_score !== null) setHumanScore(review.human_score);
        if (review.decision) setDecision(review.decision);
        if (review.decision_notes) setNotes(review.decision_notes);
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') setState({ review: null, error: err?.message || 'Could not load this review.' });
      });
    return () => controller.abort();
  }, [reviewId, reload]);

  const refresh = useCallback(() => setReload((k) => k + 1), []);
  const review = state.review;

  const loadSubject = async () => {
    setSubject({ data: null, error: '', loading: true });
    try {
      setSubject({ data: await api.admin.aiQuality.reviewSubject(reviewId), error: '', loading: false });
    } catch (err) {
      setSubject({ data: null, error: err?.message || 'Could not load the AI output.', loading: false });
    }
  };

  if (state.error || !review) {
    return (
      <AdminShell active="AI Quality & Review">
        <div className="mb-4">
          <Link href="/admin/ai-quality" className="inline-flex items-center gap-1 text-xs text-[#718096] hover:text-[#0F1B2D]">
            <ArrowLeft size={13} /> AI Quality
          </Link>
        </div>
        {state.error ? (
          <ErrorBlock message={state.error} onRetry={refresh} title="Could not load this review" />
        ) : (
          <LoadingBlock label="Loading review" rows={3} />
        )}
      </AdminShell>
    );
  }

  const waiting = review.status === 'open' || review.status === 'in_review';
  const openedByMe = review.requested_by?.id === admin?.id;
  const claimedByMe = review.status === 'in_review' && review.reviewer?.id === admin?.id;
  const canClaim = isReviewer && waiting && !openedByMe && !claimedByMe;
  const canDecide = isReviewer && claimedByMe && !openedByMe;
  const canClose = isReviewer && waiting;
  const displayId = `AI-REV-${review.id.slice(0, 8).toUpperCase()}`;

  const startDecide = (e) => {
    e?.preventDefault();
    if (!canDecide) return;
    const missing = {};
    if (!notes.trim()) missing.decision_notes = 'Explain the decision against the rubric.';
    setErrors(missing);
    if (!Object.keys(missing).length) setDialog('decide');
  };

  const runAction = async ({ reason }) => {
    try {
      let updated;
      if (dialog === 'claim') updated = await api.admin.aiQuality.claim(review.id, reason);
      else if (dialog === 'close') updated = await api.admin.aiQuality.close(review.id, reason);
      else {
        updated = await api.admin.aiQuality.decide(review.id, {
          reason,
          decision,
          human_score: humanScore,
          decision_notes: notes.trim(),
        });
      }
      const done = dialog;
      setDialog(null);
      setErrors({});
      setState({ review: updated, error: '' });
      toast(
        done === 'claim'
          ? `You are now reviewing ${displayId}`
          : done === 'close'
            ? `${displayId} closed without a decision`
            : `${displayId} decided: ${decisionLabel(updated.decision)} (${updated.human_score}/100)`,
      );
    } catch (err) {
      const fields = apiFieldErrors(err);
      const onForm = {};
      for (const k of ['decision', 'human_score', 'decision_notes']) if (fields[k]) onForm[k] = fields[k];
      if (Object.keys(onForm).length) {
        setErrors(onForm);
        setDialog(null);
        return;
      }
      throw err;
    }
  };

  const practice = subject.data?.practice;
  const tailor = subject.data?.tailor;

  return (
    <AdminShell active="AI Quality & Review" onRefresh={refresh}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-[#E5E1D8] pb-5">
        <div className="flex items-center gap-3">
          <Link
            href="/admin/ai-quality"
            className="p-2 rounded-lg border border-[#E5E1D8] bg-white text-[#4A5568] hover:text-[#0F1B2D] transition"
            title="Back to AI Quality"
          >
            <ArrowLeft size={16} />
          </Link>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold text-[#B8955A]">{displayId}</span>
              <span className="px-2 py-0.2 rounded text-[10px] bg-[#FAF8F4] border border-[#E5E1D8] text-[#0F1B2D] font-medium">
                Blinded {featureLabel(review.feature)} · {sourceLabel(review.source)}
              </span>
              <span className={`px-2 py-0.2 rounded text-[10px] font-medium ${review.is_overdue ? 'bg-[#FBE9E7] text-[#B42318]' : 'bg-[#F3EBDD] text-[#9A7A45]'}`}>
                {reviewStatusLabel(review.status)} · {slaText(review)}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">
              {review.category || featureLabel(review.feature)}
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canClaim && (
            <Btn secondary icon={UserCheck} onClick={() => setDialog('claim')}>
              {review.status === 'in_review' ? 'Take Over Review' : 'Claim Review'}
            </Btn>
          )}
          {canClose && (
            <Btn secondary icon={XCircle} onClick={() => setDialog('close')}>
              Close
            </Btn>
          )}
          {canDecide && (
            <Btn icon={Save} onClick={startDecide}>
              Submit Human Determination
            </Btn>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left 2 Cols: AI output & evaluation */}
        <div className="lg:col-span-2 space-y-6">
          <Card title="Candidate Answer Transcript (Blinded)" titleIcon={Brain}>
            <div className="space-y-4 text-xs">
              {!subject.data && (
                <div className="p-4 rounded-lg bg-[#FAF8F4] border border-[#E5E1D8] text-center space-y-2">
                  {isReviewer ? (
                    <>
                      <p className="text-[#4A5568]">
                        The AI output is hidden until you open it. Each view is recorded in the audit log; the user&apos;s
                        identity is never shown.
                      </p>
                      <Btn small secondary icon={Eye} onClick={loadSubject} disabled={subject.loading}>
                        {subject.loading ? 'Loading…' : 'Show blinded output'}
                      </Btn>
                      {subject.error && <p className="text-[#B42318]" role="alert">{subject.error}</p>}
                    </>
                  ) : (
                    <p className="text-[#4A5568]">Only managers can open the AI output under review.</p>
                  )}
                </div>
              )}

              {practice && (
                <>
                  <div className="p-3 rounded-lg bg-[#FAF8F4] border border-[#E5E1D8]">
                    <span className="font-medium text-[#4A5568] block mb-1">Practice Session:</span>
                    <p className="font-semibold text-[#0F1B2D]">
                      {[practice.title, practice.target_role, practice.focus_area].filter(Boolean).join(' · ') || 'Untitled session'}
                    </p>
                    <p className="text-[11px] text-[#718096] mt-0.5">
                      {label(practice.difficulty)} difficulty
                      {practice.completed_at ? ` · completed ${fmtDateTime(practice.completed_at)}` : ''}
                    </p>
                  </div>
                  <div>
                    <span className="font-medium text-[#4A5568] block mb-1.5">Transcript:</span>
                    <div className="p-4 rounded-lg bg-white border border-[#E5E1D8] leading-relaxed text-[#0F1B2D] space-y-2 font-mono text-[11px] max-h-96 overflow-y-auto">
                      {practice.turns.length === 0 ? (
                        <p className="text-[#A0A7B4]">No transcript was saved for this session.</p>
                      ) : (
                        practice.turns.map((t, i) => (
                          <p key={i}>
                            <span className="font-semibold text-[#9A7A45]">{t.speaker === 'candidate' ? 'Candidate' : 'Interviewer'}:</span>{' '}
                            {t.content}
                          </p>
                        ))
                      )}
                    </div>
                  </div>
                  {practice.feedback && (
                    <div>
                      <span className="font-medium text-[#4A5568] block mb-1.5">AI Feedback:</span>
                      <p className="p-3 rounded-lg bg-white border border-[#E5E1D8] text-[#4A5568] leading-relaxed">{practice.feedback}</p>
                    </div>
                  )}
                </>
              )}

              {tailor && (
                <div className="space-y-3">
                  <div className="p-3 rounded-lg bg-[#FAF8F4] border border-[#E5E1D8]">
                    <span className="font-medium text-[#4A5568] block mb-1">Resume Tailoring Run:</span>
                    <p className="font-semibold text-[#0F1B2D]">
                      {tailor.job_title || 'Unknown job'}
                      {tailor.resume_target_role ? ` · resume for ${tailor.resume_target_role}` : ''}
                    </p>
                    <p className="text-[11px] text-[#718096] mt-0.5">{fmtDateTime(tailor.created_at)}</p>
                  </div>
                  <p><span className="font-medium text-[#4A5568]">Matched keywords:</span> {tailor.matched_keywords.join(', ') || '—'}</p>
                  <p><span className="font-medium text-[#4A5568]">Missing keywords:</span> {tailor.missing_keywords.join(', ') || '—'}</p>
                  <p><span className="font-medium text-[#4A5568]">Suggestions made:</span> {tailor.suggestions.length}</p>
                </div>
              )}

              {review.disputed_dimension && (
                <div className="rounded-lg border border-[#F3EBDD] bg-[#FAF8F4] p-3 text-xs text-[#9A7A45]">
                  <span className="font-semibold">Disputed Dimension:</span> {review.disputed_dimension}
                </div>
              )}
            </div>
          </Card>

          {/* Scoring Form */}
          <Card title="Human Senior Reviewer Evaluation" titleIcon={Scale}>
            <form onSubmit={startDecide} className="space-y-4 text-xs">
              {!canDecide && (
                <p className="rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] p-2.5 text-[#4A5568]">
                  {review.status === 'resolved'
                    ? `Decided by ${review.reviewer?.display_name ?? 'a manager'} on ${fmtDateTime(review.decided_at)}.`
                    : review.status === 'closed'
                      ? 'Closed without a decision.'
                      : !isReviewer
                        ? 'Read-only: only managers decide AI reviews.'
                        : openedByMe
                          ? 'You opened this review, so another manager must decide it.'
                          : review.status === 'in_review'
                            ? `Being reviewed by ${review.reviewer?.display_name ?? 'another manager'}. Take it over to decide it.`
                            : 'Claim this review to record a decision.'}
                </p>
              )}

              <div>
                <label htmlFor="review-decision" className="block font-medium text-[#0F1B2D] mb-1.5">
                  Determination
                </label>
                <select
                  id="review-decision"
                  value={decision}
                  disabled={!canDecide}
                  onChange={(e) => setDecision(e.target.value)}
                  className="h-9 w-full rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none disabled:bg-[#FAF8F4]"
                >
                  {AI_DECISIONS.map((d) => (
                    <option key={d.value} value={d.value}>{d.label}</option>
                  ))}
                </select>
                <FieldError>{errors.decision}</FieldError>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="human-score" className="font-medium text-[#0F1B2D]">
                    Independent Blind Score (0 - 100)
                  </label>
                  <span className="font-bold text-base text-[#B8955A]">{humanScore} / 100</span>
                </div>
                <input
                  id="human-score"
                  type="range"
                  min="0"
                  max="100"
                  value={humanScore}
                  disabled={!canDecide}
                  onChange={(e) => setHumanScore(Number(e.target.value))}
                  className="w-full h-2 bg-[#E5E1D8] rounded-lg appearance-none cursor-pointer accent-[#B8955A]"
                />
                <FieldError>{errors.human_score}</FieldError>
              </div>

              <div>
                <label htmlFor="review-notes" className="block font-medium text-[#0F1B2D] mb-1.5">
                  Justification & Feedback
                </label>
                <textarea
                  id="review-notes"
                  rows={3}
                  value={notes}
                  disabled={!canDecide}
                  onChange={(e) => setNotes(e.target.value)}
                  aria-invalid={Boolean(errors.decision_notes)}
                  placeholder="Explain why the score was revised or upheld in accordance with the published rubric..."
                  className="w-full p-2.5 rounded-lg border border-[#E5E1D8] bg-white text-xs focus:outline-none focus:border-[#B8955A] disabled:bg-[#FAF8F4]"
                />
                <FieldError>{errors.decision_notes}</FieldError>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowAiScore(!showAiScore)}
                  className="inline-flex items-center gap-1.5 text-xs text-[#4A5568] hover:text-[#0F1B2D] border border-[#E5E1D8] rounded-lg px-3 py-1.5 bg-white"
                >
                  {showAiScore ? <EyeOff size={14} /> : <Eye size={14} />}
                  <span>{showAiScore ? 'Hide AI Baseline' : 'Reveal AI Baseline Score'}</span>
                </button>
              </div>
            </form>
          </Card>
        </div>

        {/* Sidebar Context */}
        <div className="space-y-4 text-xs">
          <Card title="AI Baseline Evaluation">
            {showAiScore ? (
              <div className="space-y-3">
                <div className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                  <span className="text-[#4A5568]">Model Generated Score</span>
                  <span className="font-mono font-bold text-[#B42318]">
                    {review.ai_score === null ? '—' : `${review.ai_score} / 100`}
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                  <span className="text-[#4A5568]">{review.status === 'resolved' ? 'Human Score' : 'Your Revised Score'}</span>
                  <span className="font-mono font-bold text-[#286749]">{humanScore} / 100</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                  <span className="text-[#4A5568]">Delta</span>
                  <span className="font-mono font-bold text-[#286749]">
                    {review.ai_score === null
                      ? '—'
                      : `${humanScore - review.ai_score >= 0 ? '+' : ''}${humanScore - review.ai_score} pts`}
                  </span>
                </div>
                <p className="text-[#A0A7B4] leading-relaxed pt-1">
                  Rubric: {review.rubric_version || 'not recorded'}
                </p>
              </div>
            ) : (
              <div className="py-6 text-center text-[#A0A7B4]">
                <Eye size={20} className="mx-auto mb-2 opacity-50" />
                <p>AI baseline hidden to prevent cognitive anchoring.</p>
              </div>
            )}
          </Card>

          <Card title="Governance Audit Safeguards">
            <div className="space-y-2 text-[#4A5568] leading-relaxed">
              <p>✓ Blinded evaluation: the user&apos;s identity is not shown.</p>
              <p>✓ The decision, both scores and your reason are kept in the audit log.</p>
              <p>✓ The person who opened a review cannot decide it.</p>
              <p className="text-[#A0A7B4]">A decision is recorded only; it does not change the user&apos;s score yet.</p>
            </div>
          </Card>

          <Card title="Review History" titleIcon={History}>
            <div className="space-y-1 mb-2 text-[#4A5568]">
              <p>Opened by {review.requested_by?.display_name ?? 'the user'} on {fmtDateTime(review.submitted_at)}</p>
              <p>SLA deadline {fmtDateTime(review.sla_deadline)}</p>
            </div>
            {review.history.length ? (
              <ul className="space-y-2">
                {review.history.map((h) => (
                  <li key={h.id} className="border-t border-[#E5E1D8] pt-2">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium text-[#0F1B2D]">{label(h.action.replace('ai.review.', ''))}</span>
                      <span className="text-[#A0A7B4] whitespace-nowrap">{fmtDateTime(h.created_at)}</span>
                    </div>
                    <div className="text-[11px] text-[#4A5568]">
                      {h.actor?.display_name ?? 'System'}
                      {h.reason ? ` — ${h.reason}` : ''}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[#A0A7B4]">No recorded actions.</p>
            )}
          </Card>
        </div>
      </div>

      {dialog && (
        <ReasonDialog
          title={
            dialog === 'claim'
              ? review.status === 'in_review'
                ? `Take over ${displayId}?`
                : `Claim ${displayId}?`
              : dialog === 'close'
                ? `Close ${displayId} without a decision?`
                : `Record "${decisionLabel(decision)}" at ${humanScore}/100?`
          }
          description={
            dialog === 'claim'
              ? 'You become the reviewer and the only person who can decide it.'
              : dialog === 'close'
                ? 'Use this when the review is no longer needed. It cannot be reopened.'
                : 'The decision is final and is recorded with your reason.'
          }
          confirmLabel={dialog === 'claim' ? 'Claim' : dialog === 'close' ? 'Close review' : 'Submit determination'}
          destructive={dialog === 'close'}
          onSubmit={runAction}
          onClose={() => setDialog(null)}
        />
      )}
      <ActionToast />
    </AdminShell>
  );
}
