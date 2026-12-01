// UI configuration only (Step 15b phase B): every record on /admin/audit now
// comes from the API. Demo audit rows moved to backend/scripts/seed_dev.py.
export const auditTabs = [
  { key: 'explorer', label: 'Explorer' },
  { key: 'sensitive-access', label: 'Sensitive access' },
  { key: 'admin-actions', label: 'Admin actions' },
  { key: 'configuration-and-releases', label: 'Configuration & releases' },
  { key: 'security', label: 'Security' },
  { key: 'alerts', label: 'Alerts' },
  { key: 'integrity-and-coverage', label: 'Integrity & coverage' },
  { key: 'export-requests', label: 'Export requests' },
];

export const rangeFilters = [
  { key: '24-hours', label: 'Last 24 hours' },
  { key: '7-days', label: 'Last 7 days' },
  { key: '30-days', label: 'Last 30 days' },
  { key: '90-days', label: 'Last 90 days' },
  { key: 'custom', label: 'Custom range' },
];
