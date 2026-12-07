/* The community board's pure helpers (Step 10): the new-post placement per
   feed tab and the tag checks that mirror the server. No extra dependency:
   the module is transpiled to CommonJS and run in a VM, like the client tests. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load() {
  const source = fs.readFileSync(path.join(__dirname, '../app/community/community-format.js'), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, allowJs: true },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, Intl, Date, Math });
  return exports;
}
const { placeNewPost, tagsError, MAX_TAGS } = load();

const post = (id, extra = {}) => ({ id, post_type: 'discussion', helpful_votes: 0, space: { slug: 'ask-community' }, ...extra });
const ids = (list) => list && Array.from(list, (p) => p.id); // host-realm array for deepEqual
const base = { tab: 'for-you', spaceSlug: 'all', postType: undefined, joined: false, hasMore: false };

test('for you: the new post goes first; space and type filters must match', () => {
  const list = [post('a'), post('b')];
  assert.deepEqual(ids(placeNewPost(list, post('n'), base)), ['n', 'a', 'b']);
  assert.equal(placeNewPost(list, post('n'), { ...base, spaceSlug: 'product-tech' }), null);
  assert.deepEqual(ids(placeNewPost(list, post('n'), { ...base, spaceSlug: 'ask-community' })), ['n', 'a', 'b']);
  assert.equal(placeNewPost(list, post('n'), { ...base, postType: 'question' }), null);
});

test('following: only when I joined the space', () => {
  const list = [post('a')];
  assert.equal(placeNewPost(list, post('n'), { ...base, tab: 'following', joined: false }), null);
  assert.deepEqual(ids(placeNewPost(list, post('n'), { ...base, tab: 'following', joined: true })), ['n', 'a']);
});

test('unanswered: only questions', () => {
  const list = [post('q1', { post_type: 'question' })];
  assert.equal(placeNewPost(list, post('n'), { ...base, tab: 'unanswered' }), null);
  const q = post('n', { post_type: 'question' });
  assert.deepEqual(ids(placeNewPost(list, q, { ...base, tab: 'unanswered' })), ['n', 'q1']);
});

test('saved: never', () => {
  assert.equal(placeNewPost([post('a')], post('n'), { ...base, tab: 'saved' }), null);
});

test('top: before the first post with 0 votes; later page when none is loaded', () => {
  const list = [post('v5', { helpful_votes: 5 }), post('v1', { helpful_votes: 1 }), post('z', { helpful_votes: 0 })];
  assert.deepEqual(ids(placeNewPost(list, post('n'), { ...base, tab: 'top' })), ['v5', 'v1', 'n', 'z']);
  const voted = list.slice(0, 2);
  assert.deepEqual(ids(placeNewPost(voted, post('n'), { ...base, tab: 'top', hasMore: false })), ['v5', 'v1', 'n']);
  assert.equal(placeNewPost(voted, post('n'), { ...base, tab: 'top', hasMore: true }), null);
});

test('no duplicate when the post is already in the list', () => {
  assert.deepEqual(ids(placeNewPost([post('n'), post('a')], post('n'), base)), ['n', 'a']);
});

test('tags: the server pattern and at most 5 (duplicates count once, any case)', () => {
  assert.equal(MAX_TAGS, 5);
  assert.equal(tagsError(''), '');
  assert.equal(tagsError('#GST, SaaS, c++, next.js, a_b'), '');
  assert.equal(tagsError('GST, gst, Gst, saas, b2b, upi, stripe'), '');
  assert.match(tagsError('a, b, c, d, e, f'), /At most 5 tags/);
  assert.match(tagsError('good, bad tag'), /starts with a letter or digit/);
  assert.match(tagsError('-dash'), /starts with a letter or digit/);
  assert.match(tagsError('x'.repeat(31)), /1-30/);
});
