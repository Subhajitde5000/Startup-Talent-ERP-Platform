// Demo data for the Step 15k compliance-operations views (overview board,
// retention, incidents, legal holds, policies, reports, calendar) and the
// area dossier on /admin/compliance/[id]. The Step 15j registers (processing
// records, vendors, DPIAs) and Step 15i consent notices are live API data;
// their old demo rows now live in backend/scripts/seed_dev.py.
export const compliancePrimaryTabs = [
  { key: 'overview', label: 'Overview' },
  { key: 'processing-records', label: 'Processing records' },
  { key: 'retention-and-deletion', label: 'Retention & deletion' },
  { key: 'incidents-and-breaches', label: 'Incidents & breaches' },
  { key: 'legal-holds', label: 'Legal holds' },
  { key: 'vendors-and-transfers', label: 'Vendors & transfers' },
];

export const complianceMoreTabs = [
  { key: 'consent-and-notices', label: 'Consent & notices' },
  { key: 'risk-and-dpias', label: 'Risk & DPIAs' },
  { key: 'policies-and-training', label: 'Policies & training' },
  { key: 'reports-and-exports', label: 'Reports & exports' },
  { key: 'calendar', label: 'Calendar' },
];

export const complianceTabs = [
  ...compliancePrimaryTabs,
  ...complianceMoreTabs,
];

export const rangeFilters = [
  { key: '7-days', label: 'Last 7 days' },
  { key: '30-days', label: 'Last 30 days' },
  { key: '90-days', label: 'Last 90 days' },
  { key: 'this-quarter', label: 'This quarter' },
  { key: 'this-year', label: 'This financial year' },
  { key: 'custom', label: 'Custom range' },
];

export const postureAreas = [
  {
    id: 'data-rights',
    area: 'Data rights',
    status: 'on-track',
    statusLabel: 'On track',
    owner: 'Data protection officer',
    nextDeadline: 'Requests due in 7 days',
    lastReview: '2 Nov 2026',
    evidence: 'On-time completion rate (90 days), extensions used, refusals with reasons',
  },
  {
    id: 'retention-and-deletion',
    area: 'Retention and deletion',
    status: 'needs-attention',
    statusLabel: 'Needs attention',
    owner: 'Data steward',
    nextDeadline: 'Weekly retention job',
    lastReview: '30 Oct 2026',
    evidence: 'Jobs run on schedule, failures, backlog, backup overwrite status',
  },
  {
    id: 'consent-and-notices',
    area: 'Consent and notices',
    status: 'on-track',
    statusLabel: 'On track',
    owner: 'Compliance officer',
    nextDeadline: 'Notice version review',
    lastReview: '15 Oct 2026',
    evidence: 'Current versions, acceptance rates, withdrawn consents',
  },
  {
    id: 'security-and-incidents',
    area: 'Security and incidents',
    status: 'overdue',
    statusLabel: 'Overdue',
    owner: 'Security administrator',
    nextDeadline: 'Breach clock — 48h left',
    lastReview: '2 Nov 2026',
    evidence: 'Open incidents, time to contain, notifications due',
  },
  {
    id: 'vendors',
    area: 'Vendors',
    status: 'on-track',
    statusLabel: 'On track',
    owner: 'Vendor manager',
    nextDeadline: 'Assessment due — 14 days',
    lastReview: '10 Oct 2026',
    evidence: 'Vendors without current data-processing terms, sub-processor changes',
  },
  {
    id: 'kyc-and-aml',
    area: 'KYC and AML',
    status: 'on-track',
    statusLabel: 'On track',
    owner: 'Compliance officer',
    nextDeadline: 'Re-verification wave',
    lastReview: '1 Nov 2026',
    evidence: 'Verification backlog and times, screening alert handling',
  },
  {
    id: 'securities-related-features',
    area: 'Securities-related features',
    status: 'needs-attention',
    statusLabel: 'Needs attention',
    owner: 'Legal counsel',
    nextDeadline: 'Investor module review',
    lastReview: '20 Sep 2026',
    evidence: 'Legal review status, event approvals, disclaimers current',
  },
  {
    id: 'trust-and-safety',
    area: 'Trust and safety obligations',
    status: 'on-track',
    statusLabel: 'On track',
    owner: 'Trust and safety lead',
    nextDeadline: 'Grievance SLA review',
    lastReview: '25 Oct 2026',
    evidence: 'Grievance response times, report acknowledgment times',
  },
  {
    id: 'ai-governance',
    area: 'AI governance',
    status: 'under-review',
    statusLabel: 'Under review',
    owner: 'AI quality lead',
    nextDeadline: 'Rubric audit',
    lastReview: '5 Oct 2026',
    evidence: 'Review turnaround, bias test status, model registry reviews',
  },
  {
    id: 'accessibility',
    area: 'Accessibility and consumer protection',
    status: 'on-track',
    statusLabel: 'On track',
    owner: 'Product counsel',
    nextDeadline: 'Audit item closure',
    lastReview: '12 Oct 2026',
    evidence: 'Open items from audits (Content and Billing)',
  },
];

export const incidents = [
  { id: 'INC-2026-014', type: 'personal_data_breach', severity: 'notifiable', awareAt: '2026-11-02T09:40:00+05:30', status: 'Open', subjects: 340, clock: 'Regulator notice due in 48h' },
  { id: 'INC-2026-015', type: 'security_incident', severity: 'medium', awareAt: '2026-10-30T14:20:00+05:30', status: 'Contained', subjects: 0, clock: 'Contained' },
  { id: 'INC-2026-016', type: 'misuse_by_staff', severity: 'low', awareAt: '2026-10-28T11:00:00+05:30', status: 'Closed', subjects: 2, clock: 'Closed' },
];

export const legalHolds = [
  { id: 'HOLD-001', scope: 'Account usr_8f21c', reason: 'Regulator investigation', requestedBy: 'Compliance', placedBy: 'Compliance officer', date: '2026-10-25', status: 'Active' },
  { id: 'HOLD-002', scope: 'Case TCK-2026-048213', reason: 'Litigation hold', requestedBy: 'Legal', placedBy: 'Compliance officer', date: '2026-10-30', status: 'Active' },
];

export const policiesAndTraining = [
  { id: 'POL-01', title: 'DPDP Personal Data Governance & Processing Standard', scope: 'All Staff', completion: '98%', status: 'Compliant', renewDate: 'Annual (Q1)' },
  { id: 'POL-02', title: 'Incident Response & Statutory Breach Notification Runbook', scope: 'Engineering & SRE', completion: '100%', status: 'Compliant', renewDate: 'Bi-annual' },
  { id: 'POL-03', title: 'Information Security & Access Control Policy (ISO 27001)', scope: 'Platform Admin', completion: '96%', status: 'Compliant', renewDate: 'Annual (Q2)' },
  { id: 'POL-04', title: 'Anti-Bribery, Anti-Money Laundering & Investor KYC Protocols', scope: 'Operations & Finance', completion: '95%', status: 'Compliant', renewDate: 'Annual (Q1)' },
];

export const reportsAndExports = [
  { id: 'EXP-8821', title: 'SOC 2 Type II Statutory Evidence Bundle', period: 'FY 2025-26 Q2', generatedAt: '01 Nov 2026', format: 'ZIP / Cryptographically Signed PDF', status: 'Ready' },
  { id: 'EXP-8820', title: 'Quarterly DPDP Data Protection Officer Compliance Audit', period: 'Q3 2026', generatedAt: '28 Oct 2026', format: 'PDF Package', status: 'Ready' },
  { id: 'EXP-8819', title: 'Sub-Processor Cross-Border Data Transfer Registry', period: 'Oct 2026', generatedAt: '15 Oct 2026', format: 'CSV / JSON Ledger', status: 'Archived' },
];

export const complianceCalendar = [
  { date: '15 Nov 2026', title: 'Annual Cert-In Cyber Security Audit Milestone', type: 'Statutory Audit', owner: 'CISO Office', status: 'Upcoming' },
  { date: '30 Nov 2026', title: 'Vendor Data Processing Addendum (DPA) Expiry Review', type: 'Contractual', owner: 'Vendor Lead', status: 'Pending' },
  { date: '15 Dec 2026', title: 'DPDP Rights Processing Quarterly Review', type: 'Regulatory Filing', owner: 'DPO', status: 'Scheduled' },
  { date: '31 Dec 2026', title: 'Annual Cryptographic Key Rotation & Deletion Sweep', type: 'Technical Review', owner: 'SecOps', status: 'Scheduled' },
];
