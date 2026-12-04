// Tab lists for /admin/compliance. Every tab's data comes from the API
// (Steps 15i–15k); the old demo rows live in backend/scripts/seed_dev.py.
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
