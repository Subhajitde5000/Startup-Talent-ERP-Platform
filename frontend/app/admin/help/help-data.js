import {
  Book,
  AlertTriangle,
  ShieldCheck,
  ShieldAlert,
  Banknote,
  FileText,
  Phone,
} from 'lucide-react';

/**
 * Step 15h: the topic shelves of the admin help library. `key` is the
 * article `topic` slug on the server (/admin/help/articles?topic=…); the
 * number of guides on each card comes from `counts.by_topic`, never from here.
 */
export const helpTopics = [
  { key: 'getting-started', label: 'Console Onboarding & Tour', icon: Book, desc: 'First week checklist, console tour, hardware key setup, data masking and auditing.' },
  { key: 'runbooks', label: 'Operational Incident Runbooks', icon: AlertTriangle, desc: 'Severity ladders, provider outage playbooks, failover triggers, and rollback checklists.' },
  { key: 'moderation', label: 'Moderation Decision Trees', icon: ShieldAlert, desc: 'Policy enforcement guidance, scam indicators, take-down protocols, and appeal rubrics.' },
  { key: 'verification', label: 'Entity Verification Manual', icon: ShieldCheck, desc: 'Checklists, evidence thresholds, corporate registry lookups, and dual-review rules.' },
  { key: 'money', label: 'Financial Controls & Payouts', icon: Banknote, desc: 'Maker-checker procedures, payout batches, refund approvals, and settlement reconciliation.' },
  { key: 'compliance', label: 'Statutory Compliance & DPDP', icon: ShieldCheck, desc: 'Data-rights request fulfillment, regulatory hold procedures, and breach notification clocks.' },
];

/** Navigation shortcuts to other console pages (no live data in the badges). */
export const quickLinks = [
  { label: 'Admin User Manual', href: '/admin/manual', icon: Book, badge: 'Manual' },
  { label: 'System Status & Incidents', href: '/admin/system', icon: AlertTriangle, badge: 'System' },
  { label: 'Escalation Directory', href: '/admin/settings', icon: ShieldCheck, badge: 'Settings' },
  { label: 'On-Call Telemetry', href: '/admin/system', icon: Phone, badge: 'System' },
  { label: 'Audit Trail Registry', href: '/admin/audit', icon: FileText, badge: 'Audit' },
];
