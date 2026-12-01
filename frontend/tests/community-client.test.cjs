/* Step 10a: community space calls go through the one shared client
 * (bearer header, single-flight refresh, error envelope). Same isolated VM
 * approach as the other client tests; no extra test dependency. */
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
  const window = { localStorage, sessionStorage, dispatchEvent() {} };
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../lib/api/client.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  vm.runInNewContext(code, { exports, process: { env: {} }, window, fetch, URLSearchParams, Response, Event });
  return { ...exports, localStorage, sessionStorage };
}
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });

test('space calls use the bearer client, the right paths and methods', async () => {
  const requests = [];
  const client = loadClient(async (url, options) => {
    requests.push({ url, options });
    return options.method === 'DELETE' ? new Response(null, { status: 204 }) : json({ items: [], total: 0 });
  });
  client.setTokens({ access_token: 'access', refresh_token: 'refresh' });
  await client.api.community.spaces({ include_locked: true, limit: 100 });
  await client.api.community.space('ask community');
  await client.api.community.join('ask-community');
  const left = await client.api.community.leave('ask-community');
  assert.equal(left, undefined);
  assert.equal(requests[0].url, '/api/v1/community/spaces?include_locked=true&limit=100');
  assert.equal(requests[0].options.method, 'GET');
  assert.equal(requests[1].url, '/api/v1/community/spaces/ask%20community');
  assert.equal(requests[2].url, '/api/v1/community/spaces/ask-community/membership');
  assert.equal(requests[2].options.method, 'PUT');
  assert.equal(requests[3].options.method, 'DELETE');
  assert.ok(requests.every(r => r.options.headers.Authorization === 'Bearer access'));
});

test('space calls keep single-flight automatic refresh', async () => {
  let refreshes = 0;
  const client = loadClient(async (url, options) => {
    if (url.endsWith('/auth/refresh')) {
      refreshes++;
      await new Promise(resolve => setTimeout(resolve, 5));
      return json({ access_token: 'renewed', refresh_token: 'rotated' });
    }
    return options.headers.Authorization === 'Bearer access'
      ? json({ error: { code: 'TOKEN_EXPIRED', message: 'Expired' } }, 401)
      : json({ items: [], total: 0 });
  });
  client.setTokens({ access_token: 'access', refresh_token: 'refresh' });
  await Promise.all([client.api.community.spaces(), client.api.community.join('ask-community')]);
  assert.equal(refreshes, 1);
  assert.equal(client.getAccessToken(), 'renewed');
});

test('server errors keep their code and message for the toast', async () => {
  const client = loadClient(async () =>
    json({ error: { code: 'FORBIDDEN', message: 'Following a space needs an active account with a verified email.' } }, 403));
  client.setTokens({ access_token: 'access', refresh_token: 'refresh' });
  await assert.rejects(client.api.community.join('ask-community'), error => {
    assert.equal(error.status, 403);
    assert.equal(error.code, 'FORBIDDEN');
    assert.match(error.message, /verified email/);
    return true;
  });
});
