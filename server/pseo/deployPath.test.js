import test from 'node:test';
import assert from 'node:assert/strict';
import { findVpsDeploy, resolveSourceDeployPath, deployAfterCommit, noDeployPathMessage, publishPlan } from './deployPath.js';
import { detectHostingProvider } from './hostingDetection.js';

const ORG = 'motm-websites';
async function withOrg(fn) {
  const before = process.env.GITHUB_ORG;
  process.env.GITHUB_ORG = ORG;
  try {
    return await fn();
  } finally {
    if (before === undefined) delete process.env.GITHUB_ORG;
    else process.env.GITHUB_ORG = before;
  }
}

const builderRow = (id, app_dir = null) => async () => ({ id, app_dir, github_repo: `${ORG}/client-motsb2b` });
const noBuilderRow = async () => null;
const sourceTarget = (config = {}) => ({ method: 'github', encrypted_credentials: null, config: { owner: ORG, repo: 'client-motsb2b', branch: 'main', ...config } });
const project = { id: 'ext-motsb2b', source_url: 'https://motsb2b.com' };
const hosting = (provider, confidence = 'high', reason = 'test') => async () => ({ provider, confidence, reason, signals: [] });
const neverDetect = async () => assert.fail('hosting detection must not run when the VPS deploy service is known');

// ---- repo -> deploy slug ----

test('findVpsDeploy: lpb_projects.github_repo gives the slug (and app_dir) first', () =>
  withOrg(async () => {
    let looked;
    const out = await findVpsDeploy({ owner: ORG, repo: 'client-motsb2b', config: { deploySlug: 'other-slug' }, deps: { lookupBuilderProject: async (r) => ((looked = r), { id: 'motsb2b-x7f2', app_dir: 'artifacts/motsb2b' }) } });
    assert.equal(looked, `${ORG}/client-motsb2b`);
    assert.deepEqual(out, { slug: 'motsb2b-x7f2', appDir: 'artifacts/motsb2b', source: 'lpb_projects' });
  }));

test('findVpsDeploy: falls back to a valid deploy slug saved on the GitHub connection', () =>
  withOrg(async () => {
    const out = await findVpsDeploy({ owner: ORG, repo: 'client-motsb2b', config: { deploySlug: 'motsb2b-x7f2', deployAppDir: 'site' }, deps: { lookupBuilderProject: noBuilderRow } });
    assert.deepEqual(out, { slug: 'motsb2b-x7f2', appDir: 'site', source: 'connection' });
  }));

test('findVpsDeploy: an invalid saved slug, no mapping, or a repo outside the org gives no slug (with the reason)', () =>
  withOrg(async () => {
    const bad = await findVpsDeploy({ owner: ORG, repo: 'client-motsb2b', config: { deploySlug: '../etc' }, deps: { lookupBuilderProject: noBuilderRow } });
    assert.equal(bad.slug, null);
    assert.match(bad.reason, /deploy slug "\.\.\/etc" saved on the connection is not valid/);
    const none = await findVpsDeploy({ owner: ORG, repo: 'client-motsb2b', deps: { lookupBuilderProject: noBuilderRow } });
    assert.match(none.reason, /no builder project has github_repo = motm-websites\/client-motsb2b, and no deploy slug is saved/);
    const outside = await findVpsDeploy({ owner: 'someone-else', repo: 'site', deps: { lookupBuilderProject: async () => assert.fail('no lookup for outside repos') } });
    assert.match(outside.reason, /outside motm-websites/);
  }));

// ---- the three outcomes ----

test('resolveSourceDeployPath: repo built by our VPS -> vps-service, without hosting detection', () =>
  withOrg(async () => {
    const path = await resolveSourceDeployPath({ project, sourceTarget: sourceTarget(), deps: { lookupBuilderProject: builderRow('motsb2b-x7f2'), detectHosting: neverDetect } });
    assert.deepEqual(path, { kind: 'vps-service', repoFullName: `${ORG}/client-motsb2b`, slug: 'motsb2b-x7f2', appDir: undefined, source: 'lpb_projects' });
  }));

test('resolveSourceDeployPath: site on Vercel / Netlify / GitHub Pages -> self-deploy (commit only)', () =>
  withOrg(async () => {
    for (const provider of ['vercel', 'netlify', 'github-pages']) {
      const path = await resolveSourceDeployPath({ project, sourceTarget: sourceTarget(), deps: { lookupBuilderProject: noBuilderRow, detectHosting: hosting(provider), headers: {} } });
      assert.equal(path.kind, 'self-deploy', provider);
      assert.equal(path.provider, provider);
    }
  }));

test('resolveSourceDeployPath: nothing we know of deploys it -> none, with a clear "Not deployed" message', () =>
  withOrg(async () => {
    const unknown = await resolveSourceDeployPath({ project, sourceTarget: sourceTarget(), deps: { lookupBuilderProject: noBuilderRow, detectHosting: hosting('unknown', 'low'), headers: {} } });
    assert.equal(unknown.kind, 'none');
    assert.equal(unknown.message, noDeployPathMessage(`${ORG}/client-motsb2b`));
    assert.match(unknown.message, /^Not deployed: nothing we know of deploys motm-websites\/client-motsb2b to the live site after a commit, so this page may not appear\. Connect a deploy path:/);

    const weakVercel = await resolveSourceDeployPath({ project, sourceTarget: sourceTarget(), deps: { lookupBuilderProject: noBuilderRow, detectHosting: hosting('vercel', 'low'), headers: {} } });
    assert.equal(weakVercel.kind, 'none', 'a low-confidence guess is not a deploy path');

    const ourVps = await resolveSourceDeployPath({ project, sourceTarget: sourceTarget(), deps: { lookupBuilderProject: noBuilderRow, detectHosting: hosting('vps', 'high'), headers: {} } });
    assert.equal(ourVps.kind, 'none');
    assert.match(ourVps.message, /^Not deployed: this site is served by our VPS, but motm-websites\/client-motsb2b isn't linked to its site build/);
  }));

test('publishPlan: every path commits — rebuild for our VPS, plain commit for self-deploy, commit + warning when unknown; nothing blocks', () => {
  const vps = publishPlan({ kind: 'vps-service', repoFullName: 'o/r', slug: 's' }, { deploy: async () => ({ ok: true }) });
  assert.equal(typeof vps.afterCommit, 'function');
  assert.equal(vps.noDeployWarning, null);
  assert.deepEqual(publishPlan({ kind: 'self-deploy', provider: 'vercel' }), { afterCommit: null, noDeployWarning: null });
  assert.deepEqual(publishPlan({ kind: 'none', message: 'Not deployed: …' }), { afterCommit: null, noDeployWarning: 'Not deployed: …' });
});

test('deployAfterCommit: one VPS rebuild per page with the repo, slug and app dir; nothing for self-deploy', async () => {
  const calls = [];
  const run = deployAfterCommit({ kind: 'vps-service', repoFullName: `${ORG}/client-motsb2b`, slug: 'motsb2b-x7f2', appDir: 'site' }, { deploy: async (args) => (calls.push(args), { ok: true, liveUrl: 'https://motsb2b-x7f2.b2botix.ai' }) });
  assert.deepEqual(await run(), { ok: true, liveUrl: 'https://motsb2b-x7f2.b2botix.ai' });
  assert.deepEqual(calls, [{ repoFullName: `${ORG}/client-motsb2b`, slug: 'motsb2b-x7f2', appDir: 'site' }]);
  assert.equal(deployAfterCommit({ kind: 'self-deploy' }), null);
  assert.equal(deployAfterCommit({ kind: 'none' }), null);
});

// ---- 409 (already building) / 429 (rate limit): wait and retry, up to ~5 min ----

const VPS_PATH = { kind: 'vps-service', repoFullName: `${ORG}/client-motsb2b`, slug: 'motsb2b-x7f2' };
function fakeClock() {
  let t = 0;
  return { now: () => t, sleep: async (ms) => { t += ms; } };
}
function scriptedDeploy(results) {
  const calls = [];
  return { calls, deploy: async (args) => (calls.push(args), results[Math.min(calls.length - 1, results.length - 1)]) };
}

test('deployAfterCommit: 409 and 429 are retried after a wait until the rebuild succeeds', async () => {
  const clock = fakeClock();
  const waits = [];
  const { calls, deploy } = scriptedDeploy([
    { ok: false, status: 409, detail: 'deploy already in progress for motsb2b-x7f2' },
    { ok: false, status: 429, detail: 'Too many requests' },
    { ok: true, liveUrl: 'https://motsb2b-x7f2.b2botix.ai' },
  ]);
  const run = deployAfterCommit(VPS_PATH, { deploy, now: clock.now, sleep: async (ms) => (waits.push(ms), clock.sleep(ms)) });
  assert.deepEqual(await run(), { ok: true, liveUrl: 'https://motsb2b-x7f2.b2botix.ai' });
  assert.equal(calls.length, 3);
  assert.deepEqual(waits, [15_000, 15_000]);
});

test('deployAfterCommit: still busy after ~5 minutes -> fails with the reason and how long it waited', async () => {
  const clock = fakeClock();
  const { calls, deploy } = scriptedDeploy([{ ok: false, status: 409, detail: 'deploy already in progress for motsb2b-x7f2' }]);
  const out = await deployAfterCommit(VPS_PATH, { deploy, ...clock })();
  assert.equal(out.ok, false);
  assert.equal(out.status, 409);
  assert.equal(out.detail, 'deploy already in progress for motsb2b-x7f2 (still busy after retrying for 300s)');
  assert.equal(calls.length, 21, '1 try + 20 retries 15s apart: the last attempt is at exactly 5 minutes');
  assert.ok(clock.now() <= 5 * 60 * 1000);
});

test('deployAfterCommit: any other failure (e.g. a broken build, 500) fails at once, no retry', async () => {
  const clock = fakeClock();
  const { calls, deploy } = scriptedDeploy([{ ok: false, status: 500, detail: 'npm run build failed' }]);
  const out = await deployAfterCommit(VPS_PATH, { deploy, ...clock })();
  assert.deepEqual(out, { ok: false, status: 500, detail: 'npm run build failed' });
  assert.equal(calls.length, 1);
  assert.equal(clock.now(), 0, 'never waited');
});

// ---- hosting detection now recognises Netlify and GitHub Pages ----

function liveResponse(headers = {}, url = 'https://client.example/') {
  const lower = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return async () => ({ ok: true, url, headers: { get: (n) => lower.get(n.toLowerCase()) ?? null } });
}
const noDns = { resolveCname: async () => [], resolve4: async () => [] };
const noTree = (t) => t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 404 }));

test('hosting detection: Netlify from its response header or netlify.toml; GitHub Pages from its server header or *.github.io', async (t) => {
  noTree(t);
  const detect = (fetchImpl) => detectHostingProvider({ owner: 'o', repoName: 'r', headers: {}, liveUrl: 'https://client.example', fetchImpl, dnsImpl: noDns });
  assert.equal((await detect(liveResponse({ 'x-nf-request-id': 'abc', server: 'Netlify' }))).provider, 'netlify');
  assert.equal((await detect(liveResponse({ server: 'GitHub.com', 'x-github-request-id': 'id' }))).provider, 'github-pages');
  assert.equal((await detect(liveResponse({}, 'https://acme.github.io/'))).provider, 'github-pages');
  assert.equal((await detect(liveResponse({ server: 'Caddy' }))).provider, 'unknown', 'a bare Caddy header alone is still too weak');
});

test('hosting detection: netlify.toml in the repo is a Netlify signal', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ tree: [{ path: 'netlify.toml' }, { path: 'index.html' }] }) }));
  const out = await detectHostingProvider({ owner: 'o', repoName: 'r', headers: {}, liveUrl: null, fetchImpl: liveResponse(), dnsImpl: noDns });
  assert.equal(out.provider, 'netlify');
  assert.ok(out.signals.some((s) => s.type === 'repo-config' && /netlify\.toml/.test(s.description)));
});
