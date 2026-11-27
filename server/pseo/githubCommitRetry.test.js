import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.CREDENTIALS_ENCRYPTION_KEY ||= crypto.randomBytes(32).toString('hex');

const { commitFilesToRepo, MAX_COMMIT_RETRIES } = await import('./publishPage.js');
const { publishStaticBatchToGithub, DEFAULT_STATIC_OUTPUT } = await import('./publishers/githubTargetPublisher.js');
const { encryptCredential } = await import('../lib/credentialsCrypto.js');

// ---- an in-memory GitHub with real fast-forward semantics ----
// Trees are { path: content } maps; PATCH refs/heads only succeeds when the new
// commit's parent IS the current head (otherwise 422 "Update is not a fast
// forward", like GitHub). `hooks` let a test inject a concurrent commit or
// a transient "Failed to create tree".
function fakeGithub({ files = {} } = {}) {
  const state = { head: 'c0', commits: { c0: { tree: 't0', parent: null } }, trees: { t0: { ...files } }, blobs: {}, n: 0 };
  const calls = [];
  const hooks = { beforePatch: null, failTree: 0, failStatus: null };
  const json = (body, status = 200) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  const newSha = (p) => `${p}${++state.n}`;
  // Someone else (another process, the site's CI) commits to the branch.
  const externalCommit = (changes) => {
    const tree = newSha('t');
    state.trees[tree] = { ...state.trees[state.commits[state.head].tree], ...changes };
    const sha = newSha('ext');
    state.commits[sha] = { tree, parent: state.head };
    state.head = sha;
  };
  const impl = async (url, opts = {}) => {
    const u = String(url);
    const method = opts.method || 'GET';
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push(`${method} ${u.replace(/^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+/, '')}`);
    if (method === 'GET' && /\/git\/ref\/heads\/main$/.test(u)) return json({ object: { sha: state.head } });
    if (method === 'GET' && /\/git\/commits\//.test(u)) return json({ tree: { sha: state.commits[u.split('/').pop()].tree } });
    if (method === 'GET' && /\/contents\//.test(u)) {
      const [, path, ref] = u.match(/\/contents\/([^?]+)\?ref=(.+)$/);
      const content = state.trees[state.commits[ref].tree][decodeURIComponent(path)];
      return content === undefined ? json({ message: 'Not Found' }, 404) : json({ type: 'file', content: Buffer.from(content).toString('base64') });
    }
    if (method === 'POST' && u.endsWith('/git/blobs')) {
      const sha = newSha('b');
      state.blobs[sha] = body.content;
      return json({ sha });
    }
    if (method === 'POST' && u.endsWith('/git/trees')) {
      if (hooks.failTree > 0) {
        hooks.failTree--;
        return json({ message: 'Failed to create tree' }, 422);
      }
      const tree = newSha('t');
      state.trees[tree] = { ...state.trees[body.base_tree] };
      for (const e of body.tree) {
        if (e.sha === null) delete state.trees[tree][e.path];
        else state.trees[tree][e.path] = state.blobs[e.sha];
      }
      return json({ sha: tree });
    }
    if (method === 'POST' && u.endsWith('/git/commits')) {
      const sha = newSha('c');
      state.commits[sha] = { tree: body.tree, parent: body.parents[0], message: body.message };
      return json({ sha });
    }
    if (method === 'PATCH' && /\/git\/refs\/heads\/main$/.test(u)) {
      if (hooks.failStatus) return json({ message: 'Forbidden' }, hooks.failStatus);
      if (hooks.beforePatch) {
        const hook = hooks.beforePatch;
        hooks.beforePatch = null;
        hook();
      }
      if (state.commits[body.sha].parent !== state.head) return json({ message: 'Update is not a fast forward' }, 422);
      state.head = body.sha;
      return json({ object: { sha: body.sha } });
    }
    throw new Error(`unmocked ${method} ${u}`);
  };
  return { state, calls, hooks, impl, externalCommit, headFiles: () => state.trees[state.commits[state.head].tree] };
}

async function withFetch(impl, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = real;
  }
}

const noSleep = { sleep: async () => {}, random: () => 0 };
const HEADERS = { Authorization: 'Bearer x' };

test('non-fast-forward race: another commit lands mid-commit -> retried on the new head, nothing lost', async () => {
  const gh = fakeGithub({ files: { 'index.json': '["a"]' } });
  // Just before our ref update, someone else commits a new page and manifest row.
  gh.hooks.beforePatch = () => gh.externalCommit({ 'other.html': 'OTHER', 'index.json': '["a","other"]' });
  const seenHeads = [];
  const files = async ({ headSha }) => {
    seenHeads.push(headSha);
    const manifest = JSON.parse(gh.state.trees[gh.state.commits[headSha].tree]['index.json']); // what a real caller reads at headSha
    return [{ path: 'mine.html', content: 'MINE' }, { path: 'index.json', content: JSON.stringify([...manifest, 'mine']) }];
  };
  const sha = await withFetch(gh.impl, () => commitFilesToRepo('org', 'repo', 'main', files, 'msg', HEADERS, noSleep));
  assert.equal(gh.state.head, sha);
  assert.equal(seenHeads.length, 2, 'files rebuilt on the fresh head for the retry');
  assert.notEqual(seenHeads[0], seenHeads[1]);
  assert.deepEqual(gh.headFiles(), { 'index.json': '["a","other","mine"]', 'other.html': 'OTHER', 'mine.html': 'MINE' }, "the other commit's page AND manifest row survive");
  assert.equal(gh.state.commits[sha].parent.startsWith('ext'), true, 'our commit sits on top of the other one');
});

test('a transient 422 "Failed to create tree" is retried', async () => {
  const gh = fakeGithub();
  gh.hooks.failTree = 2;
  await withFetch(gh.impl, () => commitFilesToRepo('org', 'repo', 'main', [{ path: 'a.html', content: 'A' }], 'msg', HEADERS, noSleep));
  assert.deepEqual(gh.headFiles(), { 'a.html': 'A' });
  assert.equal(gh.calls.filter((c) => c === 'POST /git/trees').length, 3);
  assert.equal(gh.calls.filter((c) => c === 'POST /git/blobs').length, 1, 'blobs are reused across attempts');
});

test('gives up after 5 retries with growing backoff + jitter; the error keeps GitHub\'s message', async () => {
  const gh = fakeGithub();
  gh.hooks.failTree = 99;
  const delays = [];
  await assert.rejects(
    withFetch(gh.impl, () => commitFilesToRepo('org', 'repo', 'main', [{ path: 'a', content: 'A' }], 'msg', HEADERS, { sleep: async (ms) => delays.push(ms), random: () => 0.5 })),
    (err) => err.status === 422 && /Failed to create tree: HTTP 422 .*Failed to create tree/.test(err.message)
  );
  assert.equal(MAX_COMMIT_RETRIES, 5);
  assert.equal(gh.calls.filter((c) => c === 'POST /git/trees').length, 6, '1 attempt + 5 retries');
  assert.deepEqual(delays, [750, 1250, 2250, 4250, 8250], '500ms * 2^n + jitter (random 0.5 -> 250ms)');
});

test('a non-retryable error (403) fails at once', async () => {
  const gh = fakeGithub();
  gh.hooks.failStatus = 403;
  const delays = [];
  await assert.rejects(withFetch(gh.impl, () => commitFilesToRepo('org', 'repo', 'main', [{ path: 'a', content: 'A' }], 'msg', HEADERS, { sleep: async (ms) => delays.push(ms) })), (err) => err.status === 403);
  assert.equal(delays.length, 0);
});

test('commits to one repo+branch are serialized: parallel publishes never race (no 422 at all)', async () => {
  const gh = fakeGithub({ files: { 'index.json': '[]' } });
  let inFlight = 0;
  let maxInFlight = 0;
  const slow = async (url, opts) => {
    const isRead = /\/git\/ref\/heads\//.test(String(url)) && (opts?.method || 'GET') === 'GET';
    if (isRead) maxInFlight = Math.max(maxInFlight, ++inFlight);
    await new Promise((r) => setTimeout(r, 2));
    const res = await gh.impl(url, opts);
    if ((opts?.method || 'GET') === 'PATCH') inFlight--;
    return res;
  };
  const page = (name) => async ({ headSha }) => {
    const manifest = JSON.parse(gh.state.trees[gh.state.commits[headSha].tree]['index.json']);
    return [{ path: `${name}.html`, content: name }, { path: 'index.json', content: JSON.stringify([...manifest, name]) }];
  };
  const delays = [];
  await withFetch(slow, () =>
    Promise.all(['p1', 'p2', 'p3', 'p4'].map((n) => commitFilesToRepo('org', 'Repo', 'main', page(n), n, HEADERS, { sleep: async (ms) => delays.push(ms) })))
  );
  assert.equal(maxInFlight, 1, 'one commit at a time per repo+branch');
  assert.equal(delays.length, 0, 'no retries were needed');
  assert.deepEqual(JSON.parse(gh.headFiles()['index.json']).sort(), ['p1', 'p2', 'p3', 'p4']);
});

// ---- batch re-publish: many pages, few commits ----

test('batch: 30 pages -> 2 commits (25 + 5), manifest updated once per commit, a failed group is reported per page', async () => {
  const commits = [];
  const target = { method: 'github', config: { owner: 'org', repo: 'site' }, encrypted_credentials: encryptCredential('tok') };
  const items = Array.from({ length: 30 }, (_, i) => ({ entry: { id: `e${i}`, keyword: `page ${i}` }, content: { meta: { title: `Page ${i}` }, sections: [], faq: [] } }));
  const fakeCommit = async (owner, repo, branch, files, message) => {
    commits.push({ owner, repo, branch, message, files: await files({ headSha: 'h' }).catch(() => null) });
    if (commits.length === 2) throw new Error('Failed to update branch ref: HTTP 422');
    return `sha${commits.length}`;
  };
  // The manifest read inside files() hits the network; give it a fake that has none yet.
  const results = await withFetch(async () => ({ ok: false, status: 404, json: async () => ({}) }), () =>
    publishStaticBatchToGithub({ target, project: { id: 'p', source_url: 'https://site.example' }, items, siteProfile: null, deps: { commitFilesToRepo: fakeCommit } })
  );
  assert.equal(commits.length, 2);
  assert.equal(commits[0].message, 'pseo: re-publish 25 page(s)');
  const paths = commits[0].files.map((f) => f.path);
  assert.equal(paths.filter((p) => p.startsWith(`${DEFAULT_STATIC_OUTPUT.repoDir}/`) && p.endsWith('.html')).length, 25);
  assert.equal(JSON.parse(commits[0].files.find((f) => f.path === DEFAULT_STATIC_OUTPUT.manifestPath).content).length, 25);
  assert.deepEqual(results.slice(0, 2), [
    { entryId: 'e0', ok: true, commitSha: 'sha1', filePath: '/pseo-pages/page-0.html', url: null },
    { entryId: 'e1', ok: true, commitSha: 'sha1', filePath: '/pseo-pages/page-1.html', url: null },
  ]);
  assert.equal(results.filter((r) => r.ok).length, 25);
  assert.deepEqual(results[29], { entryId: 'e29', ok: false, error: '[commit] Failed to update branch ref: HTTP 422' });
});

test('GitHub 401 -> "GitHub token expired, reconnect in Publishing settings", not retried', async () => {
  const gh = fakeGithub();
  gh.hooks.failStatus = 401;
  const delays = [];
  await assert.rejects(
    withFetch(gh.impl, () => commitFilesToRepo('org', 'repo', 'main', [{ path: 'a', content: 'A' }], 'msg', HEADERS, { sleep: async (ms) => delays.push(ms) })),
    (err) => err.status === 401 && err.message.startsWith('GitHub token expired, reconnect in Publishing settings')
  );
  assert.equal(delays.length, 0);
  // A 401 on the very first call (reading the branch) says the same.
  const expired = async () => ({ ok: false, status: 401, json: async () => ({}), text: async () => 'Bad credentials' });
  await assert.rejects(withFetch(expired, () => commitFilesToRepo('org', 'repo', 'main', [{ path: 'a', content: 'A' }], 'msg', HEADERS, noSleep)), /^Error: GitHub token expired, reconnect in Publishing settings \(Failed to fetch branch ref: HTTP 401\)$/);
});

test('a connection with no saved credential fails with a clear reason (not Buffer "Received null")', async () => {
  const { decryptCredential } = await import('../lib/credentialsCrypto.js');
  for (const empty of [null, undefined, '']) assert.throws(() => decryptCredential(empty), /^Error: No saved credentials for this publishing connection — reconnect it in Publishing settings$/);
});
