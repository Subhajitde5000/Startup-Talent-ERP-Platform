/**
 * Labels for the AI quality pages (Step 15o). The records themselves come
 * from /admin/ai-quality/*; the old demo rows now live in the dev seed
 * (backend/scripts/seed_dev.py, seed_step15o).
 */

export const AI_FEATURES = {
  practice_turn: 'Mock Interview Turns',
  practice_score: 'Mock Interview Scoring',
  resume_tailor: 'Resume Tailoring',
};

export const AI_REVIEW_SOURCES = {
  user_appeal: 'User Appeal',
  escalation: 'Staff Escalation',
  qa_sample: 'Quality Sample',
};

export const AI_REVIEW_STATUSES = {
  open: 'Ready for Review',
  in_review: 'In Review',
  resolved: 'Resolved',
  closed: 'Closed',
};

export const AI_DECISIONS = [
  { value: 'confirm', label: 'Confirm the AI score' },
  { value: 'overturn', label: 'Overturn the AI score' },
  { value: 'recalibrate', label: 'Needs rubric recalibration' },
];

export const AI_MODEL_STATUSES = [
  { value: 'active', label: 'Healthy' },
  { value: 'degraded', label: 'Degraded' },
  { value: 'disabled', label: 'Disabled' },
  { value: 'retired', label: 'Retired' },
];

export const featureLabel = (f) => AI_FEATURES[f] ?? f;
export const sourceLabel = (s) => AI_REVIEW_SOURCES[s] ?? s;
export const reviewStatusLabel = (s) => AI_REVIEW_STATUSES[s] ?? s;
export const decisionLabel = (d) => AI_DECISIONS.find((x) => x.value === d)?.label ?? d;
export const modelStatusLabel = (s) => AI_MODEL_STATUSES.find((x) => x.value === s)?.label ?? s;

/** "2 days remaining" / "Overdue by 1 day" / "Resolved" for a review row. */
export function slaText(review, now = Date.now()) {
  if (review.status === 'resolved' || review.status === 'closed') return reviewStatusLabel(review.status);
  const ms = new Date(review.sla_deadline).getTime() - now;
  const days = Math.ceil(Math.abs(ms) / 86_400_000);
  const unit = `${days} day${days === 1 ? '' : 's'}`;
  if (ms < 0) return `Overdue by ${unit}`;
  if (ms < 86_400_000) return 'Due today';
  return `${unit} remaining`;
}

/** Median turnaround in hours, shown as hours or days. */
export function turnaroundText(hours) {
  if (hours === null || hours === undefined) return '—';
  if (hours < 48) return `${Math.round(hours * 10) / 10} hours`;
  return `${Math.round((hours / 24) * 10) / 10} days`;
}
