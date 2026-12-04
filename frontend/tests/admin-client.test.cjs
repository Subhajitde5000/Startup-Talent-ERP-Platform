/* Step 15a: the admin console session in the one shared client (no extra test dependency). */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function storage() {
  const data = new Map();
  return {
    getItem: key => data.get(key) || null,
    setItem: (key, val) => data.set(key, String(val)),
    removeItem: key => data.delete(key),
    data
  };
}
function loadClient(fetch) {
  const localStorage = storage(), sessionStorage = storage();
  const events = [];
  const window = { localStorage, sessionStorage, dispatchEvent(event) { events.push(event.type); } };
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../lib/api/client.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  vm.runInNewContext(code, { exports, process: { env: {} }, window, fetch, URLSearchParams, Response, Event });
  return { ...exports, localStorage, sessionStorage, events };
}
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const tokenBody = access => ({ access_token: access, token_type: 'bearer', expires_in: 600, session_expires_at: '2026-11-28T18:00:00Z' });
const authOf = options => (options.headers || {}).Authorization || null;

test('admin sign-in keeps the access token in memory only, never in storage', async () => {
  const requests = [];
  const client = loadClient(async (url, options) => {
    requests.push({ url, options });
    if (url.endsWith('/admin/auth/login')) return json({ status: 'mfa_required', challenge_token: 'chal', expires_in: 300 });
    if (url.endsWith('/admin/auth/mfa/verify')) return json(tokenBody('admin-access'));
    return json({ id: 'me', permission_level: 'manager' });
  });
  const challenge = await client.api.admin.auth.login({ email: 'a@example.com', password: 'pw' });
  assert.equal(challenge.status, 'mfa_required');
  assert.equal(authOf(requests[0].options), null);
  await client.api.admin.auth.verifyMfa({ challenge_token: 'chal', code: '123456' });
  assert.equal(client.getAdminAccessToken(), 'admin-access');
  await client.api.admin.me();
  assert.equal(requests[2].url, '/api/v1/admin/me');
  assert.equal(authOf(requests[2].options), 'Bearer admin-access');
  assert.equal(client.localStorage.data.size, 0);
  assert.equal(client.sessionStorage.data.size, 0);
});

test('a 401 refreshes once through the cookie (no body, no bearer) and retries', async () => {
  const requests = [];
  let meCalls = 0;
  const client = loadClient(async (url, options) => {
    requests.push({ url, options });
    if (url.endsWith('/admin/auth/refresh')) return json(tokenBody('fresh'));
    meCalls += 1;
    return meCalls === 1 ? json({ error: { code: 'TOKEN_EXPIRED', message: 'expired' } }, 401) : json({ id: 'me' });
  });
  const me = await client.api.admin.me();
  assert.equal(me.id, 'me');
  const refresh = requests.find(r => r.url.endsWith('/admin/auth/refresh'));
  assert.equal(refresh.options.method, 'POST');
  assert.equal(refresh.options.body, undefined);
  assert.equal(authOf(refresh.options), null);
  assert.equal(authOf(requests[requests.length - 1].options), 'Bearer fresh');
  assert.equal(client.getAdminAccessToken(), 'fresh');
  assert.equal(client.localStorage.data.size, 0);
});

test('concurrent 401s share one refresh (the cookie rotates)', async () => {
  let refreshes = 0;
  const client = loadClient(async (url, options) => {
    if (url.endsWith('/admin/auth/refresh')) { refreshes += 1; return json(tokenBody('fresh')); }
    return authOf(options) === 'Bearer fresh' ? json({ ok: true }) : json({}, 401);
  });
  await Promise.all([client.api.admin.me(), client.api.admin.sessions(), client.api.admin.me()]);
  assert.equal(refreshes, 1);
});

test('a failed admin refresh fires only the admin event and never touches the user session', async () => {
  const client = loadClient(async url => (url.endsWith('/admin/auth/refresh') ? json({}, 401) : json({}, 401)));
  client.setTokens({ access_token: 'user-access', refresh_token: 'user-refresh' });
  await assert.rejects(client.api.admin.me(), err => err.status === 401);
  assert.deepEqual(client.events, ['forma:admin-unauthenticated']);
  assert.equal(client.getAccessToken(), 'user-access');
  assert.equal(client.getRefreshToken(), 'user-refresh');
  assert.equal(client.getAdminAccessToken(), null);
});

test('admin and user tokens never cross: readiness review uses the admin token', async () => {
  const requests = [];
  const client = loadClient(async (url, options) => {
    requests.push({ url, options });
    if (url.endsWith('/admin/auth/mfa/verify')) return json(tokenBody('admin-access'));
    return json({ id: 'x' });
  });
  client.setTokens({ access_token: 'user-access', refresh_token: 'user-refresh' });
  await client.api.admin.auth.verifyMfa({ challenge_token: 'chal', code: '123456' });
  await client.api.readiness.signOff('org', 'crit');
  await client.api.readiness.reject('org', 'crit', { reason: 'Needs evidence' });
  await client.api.users.me();
  assert.equal(authOf(requests[1].options), 'Bearer admin-access');
  assert.equal(authOf(requests[2].options), 'Bearer admin-access');
  assert.equal(authOf(requests[3].options), 'Bearer user-access');
});

test('own-account methods hit the 15a paths', async () => {
  const requests = [];
  const client = loadClient(async (url, options) => { requests.push({ url, options }); return options.method === 'DELETE' ? new Response(null, { status: 204 }) : json({}); });
  await client.api.admin.updateMe({ title: 'Lead' });
  await client.api.admin.sessions({ limit: 50 });
  await client.api.admin.revokeSession('sid');
  await client.api.admin.regenerateRecoveryCodes({ code: '123456' });
  await client.api.admin.updateStaff('uid', { session_ttl_min: 45 });
  await client.api.admin.auth.logout();
  assert.deepEqual(requests.map(r => `${r.options.method} ${r.url}`), [
    'PATCH /api/v1/admin/me',
    'GET /api/v1/admin/me/sessions?limit=50',
    'DELETE /api/v1/admin/me/sessions/sid',
    'POST /api/v1/admin/me/mfa/recovery-codes',
    'PATCH /api/v1/admin/staff/uid',
    'POST /api/v1/admin/auth/logout',
  ]);
  assert.equal(client.getAdminAccessToken(), null);
});

test('Step 15b audit calls use the admin token, drop empty filters and send strict bodies', async () => {
  const requests = [];
  const client = loadClient(async (url, options) => {
    requests.push({ url, options });
    if (url.endsWith('/admin/auth/mfa/verify')) return json(tokenBody('admin-access'));
    if (url.includes('/download')) return json({ url: 'https://files.example.com/x', expires_in: 300, file_name: 'a.csv' });
    return json({ items: [], total: 0, limit: 50, offset: 0 });
  });
  await client.api.admin.auth.verifyMfa({ challenge_token: 'chal', code: '123456' });
  await client.api.admin.audit.events({ from: '2026-11-01T00:00:00Z', category: 'security', q: undefined, limit: 50 });
  const events = requests[1];
  assert.match(events.url, /^\/api\/v1\/admin\/audit\/events\?/);
  assert.match(events.url, /from=2026-11-01T00%3A00%3A00Z/);
  assert.match(events.url, /category=security/);
  assert.doesNotMatch(events.url, /q=/);
  assert.equal(authOf(events.options), 'Bearer admin-access');

  await client.api.admin.audit.runIntegrityCheck();
  assert.equal(requests[2].options.method, 'POST');
  assert.deepEqual(JSON.parse(requests[2].options.body), { mode: 'incremental' });

  await client.api.admin.audit.approveExport('exp-1');
  assert.equal(requests[3].url, '/api/v1/admin/audit/exports/exp-1/approve');
  assert.deepEqual(JSON.parse(requests[3].options.body), {});

  await client.api.admin.audit.denyExport('exp-1', 'Too broad');
  assert.deepEqual(JSON.parse(requests[4].options.body), { reason: 'Too broad' });

  const link = await client.api.admin.audit.downloadExport('exp-1');
  assert.equal(link.url, 'https://files.example.com/x');
  assert.equal(requests[5].url, '/api/v1/admin/audit/exports/exp-1/download');

  await client.api.admin.myAuditEvents({ limit: 20 });
  assert.equal(requests[6].url, '/api/v1/admin/me/audit-events?limit=20');
  assert.equal(client.localStorage.data.size, 0);
  assert.equal(client.sessionStorage.data.size, 0);
});

test('Step 15b: a 409 SELF_ACTION surfaces as ApiError with its code', async () => {
  const client = loadClient(async () =>
    json({ error: { code: 'SELF_ACTION', message: 'You cannot approve your own export request.' } }, 409),
  );
  await assert.rejects(client.api.admin.audit.approveExport('exp-1'), err => {
    assert.equal(err.status, 409);
    assert.equal(err.code, 'SELF_ACTION');
    return true;
  });
});

test('Step 15d verification calls: admin queue on the admin token, submission on the user token', async () => {
  const requests = [];
  const client = loadClient(async (url, options) => {
    requests.push({ url, options });
    if (url.endsWith('/admin/auth/mfa/verify')) return json(tokenBody('admin-access'));
    if (url.endsWith('/evidence')) return json({ url: 'https://files.example.com/e', expires_in: 60, file_name: 'a.pdf' });
    return json({ items: [], total: 0, limit: 20, offset: 0 });
  });
  client.setTokens({ access_token: 'user-access', refresh_token: 'user-refresh' });
  await client.api.admin.auth.verifyMfa({ challenge_token: 'chal', code: '123456' });

  await client.api.admin.verifications.list({ status: 'pending', category: 'employer', q: undefined, sort: 'sla_asc', limit: 20 });
  assert.equal(requests[1].url, '/api/v1/admin/verifications?status=pending&category=employer&sort=sla_asc&limit=20');
  assert.equal(authOf(requests[1].options), 'Bearer admin-access');

  await client.api.admin.verifications.summary();
  assert.equal(requests[2].url, '/api/v1/admin/verifications/summary');

  await client.api.admin.verifications.updateCheck('v1', 'c1', { result: 'passed', detail: null, reason: 'Matches MCA' });
  assert.equal(requests[3].url, '/api/v1/admin/verifications/v1/checks/c1');
  assert.equal(requests[3].options.method, 'PATCH');
  assert.deepEqual(JSON.parse(requests[3].options.body), { result: 'passed', detail: null, reason: 'Matches MCA' });

  await client.api.admin.verifications.approve('v1', 'All good');
  assert.deepEqual(JSON.parse(requests[4].options.body), { reason: 'All good' });
  await client.api.admin.verifications.reject('v1', { reason: 'Stale', applicant_message: 'Upload a fresh copy' });
  assert.equal(requests[5].url, '/api/v1/admin/verifications/v1/reject');
  assert.deepEqual(JSON.parse(requests[5].options.body), { reason: 'Stale', applicant_message: 'Upload a fresh copy' });
  await client.api.admin.verifications.revoke('v1', { reason: 'Fraud' });
  assert.equal(requests[6].url, '/api/v1/admin/verifications/v1/revoke');

  const link = await client.api.admin.verifications.evidence('v1', 'c1');
  assert.equal(link.url, 'https://files.example.com/e');
  assert.equal(requests[7].url, '/api/v1/admin/verifications/v1/checks/c1/evidence');

  await client.api.verifications.listOrganization('org1', { limit: 50 });
  assert.equal(requests[8].url, '/api/v1/organizations/org1/verifications?limit=50');
  assert.equal(authOf(requests[8].options), 'Bearer user-access');
  await client.api.verifications.submitOrganization('org1', { verification_type: 'company', documents: [] });
  assert.equal(requests[9].options.method, 'POST');
  assert.equal(authOf(requests[9].options), 'Bearer user-access');
  await client.api.verifications.listMine();
  assert.equal(requests[10].url, '/api/v1/users/me/verifications');
  // The admin token is never persisted.
  assert.ok(![...client.localStorage.data.values()].includes('admin-access'));
  assert.equal(client.sessionStorage.data.size, 0);
});

test('Step 15e moderation calls use the admin token, drop empty filters and send strict bodies', async () => {
  const requests = [];
  const client = loadClient(async (url, options) => {
    requests.push({ url, options });
    if (url.endsWith('/admin/auth/mfa/verify')) return json(tokenBody('admin-access'));
    return json({ items: [], total: 0, limit: 20, offset: 0 });
  });
  await client.api.admin.auth.verifyMfa({ challenge_token: 'chal', code: '123456' });

  await client.api.admin.moderation.summary();
  assert.equal(requests[1].url, '/api/v1/admin/moderation/summary');
  assert.equal(authOf(requests[1].options), 'Bearer admin-access');
  await client.api.admin.moderation.listCases({ active_only: true, q: undefined, sla: 'breached', sort: 'sla_asc', limit: 50 });
  assert.equal(requests[2].url, '/api/v1/admin/moderation/cases?active_only=true&sla=breached&sort=sla_asc&limit=50');
  await client.api.admin.moderation.getCase('c1');
  assert.equal(requests[3].url, '/api/v1/admin/moderation/cases/c1');
  await client.api.admin.moderation.updateCase('c1', { status: 'in_review', reason: 'Looking now' });
  assert.equal(requests[4].options.method, 'PATCH');
  assert.deepEqual(JSON.parse(requests[4].options.body), { status: 'in_review', reason: 'Looking now' });
  await client.api.admin.moderation.assignCase('c1', { assignee_id: null });
  assert.equal(requests[5].url, '/api/v1/admin/moderation/cases/c1/assign');
  assert.deepEqual(JSON.parse(requests[5].options.body), { assignee_id: null });
  await client.api.admin.moderation.escalateCase('c1', 'Needs a manager');
  assert.deepEqual(JSON.parse(requests[6].options.body), { reason: 'Needs a manager' });
  await client.api.admin.moderation.resolveCase('c1', { action: 'removed', reason: 'Scam job', note: null });
  assert.equal(requests[7].url, '/api/v1/admin/moderation/cases/c1/resolve');
  assert.deepEqual(JSON.parse(requests[7].options.body), { action: 'removed', reason: 'Scam job', note: null });

  await client.api.admin.reports.list({ category: 'scam', severity: undefined, limit: 20 });
  assert.equal(requests[8].url, '/api/v1/admin/reports?category=scam&limit=20');
  await client.api.admin.reports.get('r1');
  assert.equal(requests[9].url, '/api/v1/admin/reports/r1');
  await client.api.admin.reports.dismiss('r1', 'Duplicate');
  assert.equal(requests[10].url, '/api/v1/admin/reports/r1/dismiss');
  assert.equal(requests[10].options.method, 'POST');
  assert.deepEqual(JSON.parse(requests[10].options.body), { reason: 'Duplicate' });
  assert.ok(requests.slice(1).every(r => authOf(r.options) === 'Bearer admin-access'));
  assert.equal(client.sessionStorage.data.size, 0);
  assert.ok(![...client.localStorage.data.values()].includes('admin-access'));
});

test('Steps 15k–15m: compliance operations, configuration, preferences, integrations and system use the admin token', async () => {
  const requests = [];
  const client = loadClient(async (url, options) => {
    requests.push({ url, options });
    if (url.endsWith('/admin/auth/mfa/verify')) return json(tokenBody('admin-access'));
    return json({ items: [], total: 0, limit: 20, offset: 0 });
  });
  await client.api.admin.auth.verifyMfa({ challenge_token: 'chal', code: '123456' });
  const at = () => requests[requests.length - 1];
  const body = () => JSON.parse(at().options.body);

  // Step 15k
  await client.api.admin.compliance.overview();
  assert.equal(at().url, '/api/v1/admin/compliance/overview');
  await client.api.admin.compliance.listIncidents({ q: 'breach', status: undefined, clock_state: 'overdue', limit: 100 });
  assert.equal(at().url, '/api/v1/admin/compliance/incidents?q=breach&clock_state=overdue&limit=100');
  await client.api.admin.compliance.reportIncident({ reason: 'Found it', incident_type: 'other', severity: 'low', aware_at: '2026-11-28T10:00:00Z', summary: 'Lost laptop' });
  assert.equal(at().options.method, 'POST');
  assert.equal(body().incident_type, 'other');
  await client.api.admin.compliance.listHolds({ status: 'active', limit: 100 });
  assert.equal(at().url, '/api/v1/admin/compliance/legal-holds?status=active&limit=100');
  await client.api.admin.compliance.placeHold({ reason: 'Court order', scope: 'Account', target_type: 'other', target_id: null, hold_reason: 'Litigation', requested_by: 'court' });
  assert.equal(at().url, '/api/v1/admin/compliance/legal-holds');
  assert.deepEqual(body(), { reason: 'Court order', scope: 'Account', target_type: 'other', target_id: null, hold_reason: 'Litigation', requested_by: 'court' });
  await client.api.admin.compliance.releaseHold('h1', 'Case closed');
  assert.equal(at().url, '/api/v1/admin/compliance/legal-holds/h1/release');
  assert.deepEqual(body(), { reason: 'Case closed' });
  await client.api.admin.compliance.listTrainings({ below_target: true });
  assert.equal(at().url, '/api/v1/admin/compliance/trainings?below_target=true');
  await client.api.admin.compliance.listCalendar({ status: 'upcoming', overdue: false });
  assert.equal(at().url, '/api/v1/admin/compliance/calendar?status=upcoming&overdue=false');
  await client.api.admin.compliance.updateCalendarItem('c1', { reason: 'Filed', status: 'done' });
  assert.equal(at().url, '/api/v1/admin/compliance/calendar/c1');
  assert.equal(at().options.method, 'PATCH');

  // Step 15l
  await client.api.admin.config.listFlags({ status: 'staged', limit: 100 });
  assert.equal(at().url, '/api/v1/admin/config/flags?status=staged&limit=100');
  await client.api.admin.config.createFlag({ reason: 'New flag', key: 'new-flag', name: 'New flag', owner_team: 'ai_quality', status: 'staged', rollout_pct: 25, environments: ['production'] });
  assert.equal(at().options.method, 'POST');
  assert.equal(body().owner_team, 'ai_quality');
  await client.api.admin.config.updateFlag('f1', { reason: 'Switch off', status: 'off' });
  assert.equal(at().url, '/api/v1/admin/config/flags/f1');
  assert.deepEqual(body(), { reason: 'Switch off', status: 'off' });
  await client.api.admin.config.listLimits({ scope: 'global' });
  assert.equal(at().url, '/api/v1/admin/config/limits?scope=global');
  await client.api.admin.config.updateLimit('l1', { reason: 'Raise it', value_num: '2000' });
  assert.equal(at().url, '/api/v1/admin/config/limits/l1');
  assert.deepEqual(body(), { reason: 'Raise it', value_num: '2000' });
  await client.api.admin.preferences();
  assert.equal(at().url, '/api/v1/admin/me/preferences');
  await client.api.admin.updatePreferences({ high_contrast: true, notifications: { approvals: { in_app: false } } });
  assert.equal(at().options.method, 'PATCH');
  assert.deepEqual(body(), { high_contrast: true, notifications: { approvals: { in_app: false } } });

  // Step 15m
  await client.api.admin.integrations.listProviders({ rotation_state: 'overdue', category: undefined });
  assert.equal(at().url, '/api/v1/admin/integrations/providers?rotation_state=overdue');
  await client.api.admin.integrations.listWebhooks({ provider_id: 'p1', limit: 100 });
  assert.equal(at().url, '/api/v1/admin/integrations/webhooks?provider_id=p1&limit=100');
  await client.api.admin.system.summary();
  assert.equal(at().url, '/api/v1/admin/system/summary');
  await client.api.admin.system.listServices({ tier: 1 });
  assert.equal(at().url, '/api/v1/admin/system/services?tier=1');
  await client.api.admin.system.recordHealth('s1', { reason: 'Probe', status: 'degraded' });
  assert.equal(at().url, '/api/v1/admin/system/services/s1/health');
  await client.api.admin.system.listIncidents({ open: true, limit: 100 });
  assert.equal(at().url, '/api/v1/admin/system/incidents?open=true&limit=100');
  await client.api.admin.system.listAlerts({ state: 'firing' });
  assert.equal(at().url, '/api/v1/admin/system/alerts?state=firing');
  await client.api.admin.system.updateAlert('a1', { reason: 'Seen', state: 'acknowledged' });
  assert.equal(at().url, '/api/v1/admin/system/alerts/a1');
  assert.equal(at().options.method, 'PATCH');

  assert.ok(requests.slice(1).every(r => authOf(r.options) === 'Bearer admin-access'));
  assert.equal(client.sessionStorage.data.size, 0);
  assert.equal(client.localStorage.data.size, 0);
});

test('Step 15l: a 409 KEY_TAKEN and a 422 on a field surface with code and details', async () => {
  let call = 0;
  const client = loadClient(async () => {
    call += 1;
    if (call === 1) return json({ error: { code: 'KEY_TAKEN', message: 'This key is already used.' } }, 409);
    return json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid', details: [{ loc: ['body', 'target_id'], msg: 'No such user.' }] } }, 422);
  });
  await assert.rejects(client.api.admin.config.createFlag({ reason: 'x', key: 'k1', name: 'K', owner_team: 'data' }), (err) => err.status === 409 && err.code === 'KEY_TAKEN');
  await assert.rejects(client.api.admin.compliance.placeHold({ reason: 'x' }), (err) => err.status === 422 && err.details[0].loc[1] === 'target_id');
});
