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
