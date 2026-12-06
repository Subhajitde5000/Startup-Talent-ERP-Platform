/* Steps 10a-10h: community calls in the one shared client (no extra test dependency). */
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
  return exports;
}
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const auth = options => (options.headers || {}).Authorization || null;

function recorder(respond = () => json({})) {
  const requests = [];
  const client = loadClient(async (url, options) => {
    requests.push({ url, method: options.method, body: options.body ? JSON.parse(options.body) : undefined, auth: auth(options) });
    return respond(url, options);
  });
  client.setTokens({ access_token: 'member', refresh_token: 'refresh' });
  return { client, requests };
}

test('spaces, membership and members use the member bearer client and encode the slug', async () => {
  const { client, requests } = recorder();
  await client.api.community.spaces({ joined: true, limit: 100 });
  await client.api.community.space('ask community');
  await client.api.community.join('product-tech');
  await client.api.community.leave('product-tech');
  await client.api.community.members('product-tech', { limit: 20, offset: 40 });
  assert.deepEqual(requests.map(r => `${r.method} ${r.url}`), [
    'GET /api/v1/community/spaces?joined=true&limit=100',
    'GET /api/v1/community/spaces/ask%20community',
    'PUT /api/v1/community/spaces/product-tech/membership',
    'DELETE /api/v1/community/spaces/product-tech/membership',
    'GET /api/v1/community/spaces/product-tech/members?limit=20&offset=40',
  ]);
  assert.ok(requests.every(r => r.auth === 'Bearer member'));
  assert.ok(requests.every(r => r.body === undefined));
});

test('posts, comments and accepted answers hit the right routes with only client fields', async () => {
  const { client, requests } = recorder();
  const body = { space_id: 's1', post_type: 'showcase', title: 'Pilots', content: 'Twenty pilots', tags: ['IoT'], is_anonymous: false, author_role: 'startup' };
  await client.api.community.createPost(body);
  await client.api.community.post('p1');
  await client.api.community.updatePost('p1', { title: 'New' });
  await client.api.community.deletePost('p1');
  await client.api.community.myPosts({ cursor: 'abc', limit: 20 });
  await client.api.community.comments('p1', { limit: 20 });
  await client.api.community.addComment('p1', { body: 'Answer', author_role: 'mentor' });
  await client.api.community.replies('c1', { cursor: 'n' });
  await client.api.community.acceptAnswer('p1', 'c1');
  await client.api.community.clearAnswer('p1');
  for (const action of ['pin', 'unpin', 'lock', 'unlock']) await client.api.community[action]('p1');
  assert.deepEqual(requests.map(r => `${r.method} ${r.url}`), [
    'POST /api/v1/community/posts',
    'GET /api/v1/community/posts/p1',
    'PATCH /api/v1/community/posts/p1',
    'DELETE /api/v1/community/posts/p1',
    'GET /api/v1/community/me/posts?cursor=abc&limit=20',
    'GET /api/v1/community/posts/p1/comments?limit=20',
    'POST /api/v1/community/posts/p1/comments',
    'GET /api/v1/community/comments/c1/replies?cursor=n',
    'PUT /api/v1/community/posts/p1/accepted-answer',
    'DELETE /api/v1/community/posts/p1/accepted-answer',
    'PUT /api/v1/community/posts/p1/pin',
    'DELETE /api/v1/community/posts/p1/pin',
    'PUT /api/v1/community/posts/p1/lock',
    'DELETE /api/v1/community/posts/p1/lock',
  ]);
  assert.deepEqual(requests[0].body, body);
  assert.deepEqual(requests[8].body, { comment_id: 'c1' });
});

test('reactions toggle with PUT / DELETE, views and stats use their routes', async () => {
  const { client, requests } = recorder((url) =>
    url.endsWith('/views') ? new Response(null, { status: 204 }) : json({ target_id: 'p1', kind: 'helpful', active: true, helpful_votes: 3 }));
  const state = await client.api.community.reactPost('p1', 'helpful', true);
  assert.equal(state.helpful_votes, 3);
  await client.api.community.reactPost('p1', 'bookmark', false);
  await client.api.community.reactComment('c1', true);
  await client.api.community.reactComment('c1', false);
  await client.api.community.bookmarks({ limit: 20 });
  assert.equal(await client.api.community.recordView('p1'), undefined);
  await client.api.community.myStats();
  assert.deepEqual(requests.map(r => `${r.method} ${r.url}`), [
    'PUT /api/v1/community/posts/p1/reactions/helpful',
    'DELETE /api/v1/community/posts/p1/reactions/bookmark',
    'PUT /api/v1/community/comments/c1/reactions/helpful',
    'DELETE /api/v1/community/comments/c1/reactions/helpful',
    'GET /api/v1/community/me/bookmarks?limit=20',
    'POST /api/v1/community/posts/p1/views',
    'GET /api/v1/community/me/stats',
  ]);
});

test('a 422 keeps field details and a 409 keeps the server code and message', async () => {
  const { client } = recorder((url) =>
    url.endsWith('/posts')
      ? json({ detail: [{ loc: ['body', 'title'], msg: 'String should have at least 3 characters', type: 'string_too_short' }] }, 422)
      : json({ error: { code: 'OWN_CONTENT', message: 'You cannot vote on your own post.' } }, 409));
  await assert.rejects(client.api.community.createPost({ space_id: 's', title: 'x', content: 'y' }), err => {
    assert.equal(err.status, 422);
    assert.equal(err.details.map(d => d.loc.at(-1)).join(), 'title');
    return true;
  });
  await assert.rejects(client.api.community.reactPost('p1', 'helpful', true), err => {
    assert.equal(err.status, 409);
    assert.equal(err.code, 'OWN_CONTENT');
    assert.equal(err.message, 'You cannot vote on your own post.');
    return true;
  });
});

test('a 401 on a community call refreshes once and retries with the new token', async () => {
  let calls = 0;
  const { client, requests } = recorder((url) => {
    if (url.endsWith('/auth/refresh')) return json({ access_token: 'fresh', refresh_token: 'r2', token_type: 'bearer', expires_in: 900 });
    calls += 1;
    return calls === 1 ? json({ error: { code: 'TOKEN_EXPIRED', message: 'expired' } }, 401) : json({ items: [], total: 0, limit: 100, offset: 0 });
  });
  const page = await client.api.community.spaces({ limit: 100 });
  assert.equal(page.items.length, 0);
  assert.equal(requests.filter(r => r.url.endsWith('/auth/refresh')).length, 1);
  assert.equal(requests.at(-1).auth, 'Bearer fresh');
});

test('admin space calls use the admin session, never the member token', async () => {
  const { client, requests } = recorder((url) =>
    url.endsWith('/admin/auth/refresh') ? json({ access_token: 'admin', token_type: 'bearer', expires_in: 600 }) : json({ items: [] }));
  await client.api.admin.community.spaces({ archived: true, q: 'lounge' });
  await client.api.admin.community.updateSpace('s1', { name: 'Renamed', reason: 'tidy' });
  await client.api.admin.community.setMemberRole('s1', 'u1', { role_in_space: 'moderator', reason: 'helps' });
  const calls = requests.filter(r => !r.url.endsWith('/admin/auth/refresh'));
  assert.deepEqual(calls.map(r => `${r.method} ${r.url}`).slice(-3), [
    'GET /api/v1/admin/community/spaces?archived=true&q=lounge',
    'PATCH /api/v1/admin/community/spaces/s1',
    'PUT /api/v1/admin/community/spaces/s1/members/u1',
  ]);
  assert.ok(calls.every(r => r.auth !== 'Bearer member'));
});

test('feed, trending tags, polls and the draft scan use member routes and only client fields (10e-10g)', async () => {
  const { client, requests } = recorder();
  await client.api.community.feed({ tab: 'top_week', space: 'tools-stack', tag: 'UPI', post_type: 'poll', cursor: 'c1', limit: 20 });
  await client.api.community.trendingTags({ space: 'tools-stack', limit: 10 });
  await client.api.community.votePoll('p1', 'o2');
  await client.api.community.closePoll('p1');
  await client.api.community.scan({ title: 'Hi', content: 'Call +91 98450 12345' });
  assert.deepEqual(requests.map(r => `${r.method} ${r.url}`), [
    'GET /api/v1/community/feed?tab=top_week&space=tools-stack&tag=UPI&post_type=poll&cursor=c1&limit=20',
    'GET /api/v1/community/tags/trending?space=tools-stack&limit=10',
    'PUT /api/v1/community/posts/p1/poll/vote',
    'POST /api/v1/community/posts/p1/poll/close',
    'POST /api/v1/community/scan',
  ]);
  assert.deepEqual(requests[2].body, { option_id: 'o2' });
  assert.equal(requests[3].body, undefined);
  assert.deepEqual(requests[4].body, { title: 'Hi', content: 'Call +91 98450 12345' });
  assert.ok(requests.every(r => r.auth === 'Bearer member'));
});

test('reports, space hide / restore and the Reported tab use member routes (10g-10h)', async () => {
  const { client, requests } = recorder();
  const report = { target_type: 'post', target_id: 'p1', category: 'privacy', description: 'Shares a phone number' };
  await client.api.reports.create(report);
  await client.api.reports.mine({ limit: 20 });
  await client.api.community.hidePost('p1', { reason: 'Off topic' });
  await client.api.community.unhidePost('p1');
  await client.api.community.hideComment('c1', { reason: 'Rude' });
  await client.api.community.unhideComment('c1');
  await client.api.community.reported({ space: 'ask-community', limit: 20 });
  assert.deepEqual(requests.map(r => `${r.method} ${r.url}`), [
    'POST /api/v1/reports',
    'GET /api/v1/reports?limit=20',
    'PUT /api/v1/community/posts/p1/hidden',
    'DELETE /api/v1/community/posts/p1/hidden',
    'PUT /api/v1/community/comments/c1/hidden',
    'DELETE /api/v1/community/comments/c1/hidden',
    'GET /api/v1/community/reported?space=ask-community&limit=20',
  ]);
  assert.deepEqual(requests[0].body, report);
  assert.deepEqual(requests[2].body, { reason: 'Off topic' });
  assert.ok(requests.every(r => r.auth === 'Bearer member'));
});

test('a blocked post keeps the CONTENT_BLOCKED code and the field of each rule', async () => {
  const { client } = recorder(() => json({
    error: {
      code: 'CONTENT_BLOCKED',
      message: "This can't be posted: it breaks the community rules (Aadhaar number).",
      details: [{ loc: ['body', 'content'], msg: 'Aadhaar number', type: 'content_blocked', rule: 'aadhaar' }],
    },
  }, 422));
  await assert.rejects(client.api.community.createPost({ space_id: 's', post_type: 'question', title: 't', content: 'c' }), err => {
    assert.equal(err.status, 422);
    assert.equal(err.code, 'CONTENT_BLOCKED');
    assert.equal(err.details[0].loc.at(-1), 'content');
    return true;
  });
});

test('admin reported list and post / comment moderation use the admin session (10h)', async () => {
  const { client, requests } = recorder((url) =>
    url.endsWith('/admin/auth/refresh') ? json({ access_token: 'admin', token_type: 'bearer', expires_in: 600 }) : json({ items: [], total: 0 }));
  await client.api.admin.community.reported({ limit: 20, offset: 40, space: 'hiring-careers', target_type: 'post' });
  await client.api.admin.community.moderatePost('p1', { action: 'lock', reason: 'Heated thread' });
  await client.api.admin.community.moderateComment('c1', { action: 'hide', reason: 'Abusive' });
  const calls = requests.filter(r => !r.url.endsWith('/admin/auth/refresh'));
  assert.deepEqual(calls.map(r => `${r.method} ${r.url}`).slice(-3), [
    'GET /api/v1/admin/community/reported?limit=20&offset=40&space=hiring-careers&target_type=post',
    'POST /api/v1/admin/community/posts/p1/moderation',
    'POST /api/v1/admin/community/comments/c1/moderation',
  ]);
  assert.deepEqual(calls.at(-2).body, { action: 'lock', reason: 'Heated thread' });
  assert.ok(calls.every(r => r.auth !== 'Bearer member'));
});
