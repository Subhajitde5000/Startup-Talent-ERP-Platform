/**
 * Labels for /admin/analytics (Step 15q). Every figure comes from
 * GET /admin/analytics; the range keys are the API's `range` values and the
 * tab keys (other than `overview`) are its `sections[].key` values.
 */
export const analyticsTabs = [
  { key: 'overview', label: 'Platform Overview' },
  { key: 'startups', label: 'Startups & Rounds' },
  { key: 'mentors', label: 'Mentors & Sessions' },
  { key: 'investors', label: 'Investors & Data Rooms' },
  { key: 'jobs', label: 'Job Applications & Hires' },
  { key: 'marketplace-health', label: 'Marketplace Health' },
];

export const rangeFilters = [
  { key: '7-days', label: 'Last 7 days' },
  { key: '30-days', label: 'Last 30 days' },
  { key: '90-days', label: 'Last 90 days' },
  { key: 'this-quarter', label: 'This quarter' },
  { key: 'this-year', label: 'This financial year' },
];

/** Funnel rows of the table: label and the `funnel[]` field they read. */
export const funnelStages = [
  { key: 'registered', stage: '1. Account Registered' },
  { key: 'profile_completed', stage: '2. Profile Completed' },
  { key: 'verified', stage: '3. Identity Verified' },
  { key: 'first_key_action', stage: '4. First Key Action' },
];

/** Funnel columns, in the order of the table header. */
export const funnelRoles = [
  { key: 'startup', label: 'Startups' },
  { key: 'mentor', label: 'Mentors' },
  { key: 'investor', label: 'Investors' },
  { key: 'employer', label: 'Employers' },
  { key: 'jobseeker', label: 'Job Seekers' },
];
