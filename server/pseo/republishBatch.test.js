import test from 'node:test';
import assert from 'node:assert/strict';
import { republishStaticPagesToGithub, RECHECK_AFTER_TIMEOUT_MS } from './publishEntry.js';

const PROJECT = { id: 'p1', source_url: 'https://site.example', content_preferences: null };
const SOURCE = { method: 'github', config: { owner: 'org', repo: 'site' } };
const page = (id) => ({ id, keyword: `kw ${id}`, generation_status: 'live', generated_content: { meta: { title: `T ${id}` }, sections: [], faq: [], cta: null } });

function fakes({ batch, plan, verify }) {
  const calls = { batch: [], rebuilds: 0, verify: [], updates: [] };
  return {
    calls,
    deps: {
      resolveContactDestination: async () => ({ verified: false }),
      publishStaticBatchToGithub: async (args) => (calls.batch.push(args), batch(args)),
      resolveSourceDeployPath: async () => ({ kind: 'vps-service' }),
      publishPlan: () => (plan ? plan(calls) : { afterCommit: null, noDeployWarning: null }),
      verifyPageLive: async (args) => (calls.verify.push(args), verify ? verify(args) : { live: true }),
      updateEntryFields: async (id, fields) => (calls.updates.push({ id, fields }), { error: null }),
    },
  };
}

const committedAll = ({ items }) => items.map(({ entry }) => ({ entryId: entry.id, ok: true, commitSha: 'abc1234', filePath: `/pseo-pages/${entry.id}.html`, url: null }));

test('all pages in one batch call, ONE site rebuild for all of them, then each page live-checked and marked live', async () => {
  const pages = [page('a'), page('b'), page('c')];
  const { calls, deps } = fakes({
    batch: committedAll,
    plan: (c) => ({ afterCommit: async () => (c.rebuilds++, { ok: true }), noDeployWarning: null }),
  });
  const results = await republishStaticPagesToGithub({ project: PROJECT, sourceTarget: SOURCE, pages, siteProfile: null, deps });
  assert.equal(calls.batch.length, 1);
  assert.equal(calls.batch[0].items.length, 3);
  assert.equal(calls.rebuilds, 1, 'one rebuild, not one per page');
  assert.deepEqual(calls.verify.map((v) => v.url), ['https://site.example/pseo-pages/a.html', 'https://site.example/pseo-pages/b.html', 'https://site.example/pseo-pages/c.html']);
  assert.deepEqual(calls.updates.map((u) => [u.id, u.fields.generation_status]), [['a', 'live'], ['b', 'live'], ['c', 'live']]);
  assert.deepEqual(results.map((r) => r.status), ['live', 'live', 'live']);
});

test('a page whose commit failed is left untouched (still live with its old copy) and reported as failed', async () => {
  const { calls, deps } = fakes({
    batch: ({ items }) => items.map(({ entry }) => (entry.id === 'b' ? { entryId: 'b', ok: false, error: '[commit] HTTP 422' } : { entryId: entry.id, ok: true, filePath: `/pseo-pages/${entry.id}.html` })),
  });
  const results = await republishStaticPagesToGithub({ project: PROJECT, sourceTarget: SOURCE, pages: [page('a'), page('b')], siteProfile: null, deps });
  assert.deepEqual(calls.updates.map((u) => u.id), ['a']);
  assert.deepEqual(results.find((r) => r.entryId === 'b'), { entryId: 'b', ok: false, error: '[commit] HTTP 422' });
});

test('nothing committed -> no rebuild and no live checks', async () => {
  const { calls, deps } = fakes({ batch: ({ items }) => items.map(({ entry }) => ({ entryId: entry.id, ok: false, error: 'x' })), plan: (c) => ({ afterCommit: async () => (c.rebuilds++, { ok: true }) }) });
  await republishStaticPagesToGithub({ project: PROJECT, sourceTarget: SOURCE, pages: [page('a')], siteProfile: null, deps });
  assert.equal(calls.rebuilds, 0);
  assert.equal(calls.verify.length, 0);
});

test('the one rebuild failed -> every committed page is "Not deployed: <reason>" (re-checkable), no live checks', async () => {
  const { calls, deps } = fakes({ batch: committedAll, plan: () => ({ afterCommit: async () => ({ ok: false, detail: 'npm error' }) }) });
  await republishStaticPagesToGithub({ project: PROJECT, sourceTarget: SOURCE, pages: [page('a'), page('b')], siteProfile: null, deps });
  assert.equal(calls.verify.length, 0);
  for (const u of calls.updates) {
    assert.equal(u.fields.generation_status, 'committed');
    assert.match(u.fields.generation_error, /^Not deployed: .*rebuilding the live site failed: npm error/);
    assert.equal(u.fields.expected_url, `https://site.example/pseo-pages/${u.id}.html`);
  }
});

test('after one page times out, the rest get a short check (not 8 minutes each); "Not deployed" warning kept', async () => {
  const { calls, deps } = fakes({
    batch: committedAll,
    plan: () => ({ afterCommit: null, noDeployWarning: 'Not deployed: nothing we know of deploys org/site.' }),
    verify: () => ({ live: false, timedOut: true, detail: 'timed out' }),
  });
  await republishStaticPagesToGithub({ project: PROJECT, sourceTarget: SOURCE, pages: [page('a'), page('b'), page('c')], siteProfile: null, deps });
  assert.deepEqual(calls.verify.map((v) => v.timeoutMs), [undefined, RECHECK_AFTER_TIMEOUT_MS, RECHECK_AFTER_TIMEOUT_MS]);
  assert.match(calls.updates[0].fields.generation_error, /^Not deployed: nothing we know of deploys org\/site\. /);
  assert.equal(calls.updates[0].fields.generation_status, 'committed');
});

test('each re-published page is stamped with the shell it now carries (site_shell_hash)', async () => {
  const { calls, deps } = fakes({ batch: committedAll });
  await republishStaticPagesToGithub({ project: PROJECT, sourceTarget: SOURCE, pages: [page('a')], siteProfile: { siteShell: { hash: 'shell-2' } }, deps });
  assert.equal(calls.updates[0].fields.site_shell_hash, 'shell-2');
  assert.equal(calls.updates[0].fields.generation_status, 'live');
});
