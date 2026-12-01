import test from 'node:test';
import assert from 'node:assert/strict';
import { coalesceRebuild, deployAfterCommit } from './deployPath.js';

// A rebuild we finish by hand, to control the order of events.
function controllableRebuilds() {
  const started = [];
  const run = () =>
    new Promise((resolve) => {
      started.push(resolve);
    });
  return { started, run };
}
const tick = () => new Promise((r) => setImmediate(r));

test('coalesceRebuild: nothing running -> starts a rebuild at once', async () => {
  const registry = new Map();
  let calls = 0;
  const out = await coalesceRebuild('site-a', async () => (++calls, { ok: true }), registry);
  assert.deepEqual(out, { ok: true });
  assert.equal(calls, 1);
  await tick();
  assert.equal(registry.size, 0, 'nothing left behind once idle');
});

test('coalesceRebuild: pages committed during a rebuild share ONE follow-up rebuild that starts after it', async () => {
  const registry = new Map();
  const { started, run } = controllableRebuilds();
  const first = coalesceRebuild('site-a', run, registry);
  await tick();
  assert.equal(started.length, 1);

  // 9 more pages finish their commit while rebuild 1 is running.
  const later = Array.from({ length: 9 }, () => coalesceRebuild('site-a', run, registry));
  await tick();
  assert.equal(started.length, 1, 'the follow-up waits for the running rebuild (it may have pulled before these commits)');

  started[0]({ ok: true, n: 1 });
  assert.deepEqual(await first, { ok: true, n: 1 });
  await tick();
  assert.equal(started.length, 2, 'exactly one follow-up rebuild for all 9 pages');
  started[1]({ ok: true, n: 2 });
  const results = await Promise.all(later);
  assert.ok(results.every((r) => r.n === 2), 'all 9 pages get the follow-up rebuild result');
  await tick();
  assert.equal(registry.size, 0);
});

test('coalesceRebuild: a failed rebuild does not block the next one', async () => {
  const registry = new Map();
  const { started, run } = controllableRebuilds();
  const first = coalesceRebuild('site-a', () => run().then((r) => { if (!r.ok) throw new Error('boom'); return r; }), registry);
  const second = coalesceRebuild('site-a', run, registry);
  await tick();
  started[0]({ ok: false });
  await assert.rejects(first, /boom/);
  await tick();
  assert.equal(started.length, 2);
  started[1]({ ok: true });
  assert.deepEqual(await second, { ok: true });
});

test('coalesceRebuild: different sites never wait for each other', async () => {
  const registry = new Map();
  const { started, run } = controllableRebuilds();
  coalesceRebuild('site-a', run, registry);
  coalesceRebuild('site-b', run, registry);
  await tick();
  assert.equal(started.length, 2);
  started.forEach((resolve) => resolve({ ok: true }));
});

test('deployAfterCommit: 10 pages of a brand-new site (no setup) -> at most 2 deploy calls, not 10', async () => {
  const path = { kind: 'vps-service', repoFullName: 'motm-websites/client-brand-new-site', slug: `brand-new-${Date.now()}`, appDir: null };
  const { started, run } = controllableRebuilds();
  let deployCalls = 0;
  const deploy = () => (deployCalls++, run());
  const afterCommits = Array.from({ length: 10 }, () => deployAfterCommit(path, { deploy }));
  const results = afterCommits.map((fn) => fn());
  await tick();
  assert.equal(deployCalls, 1);
  started[0]({ ok: true, liveUrl: 'x' });
  await tick();
  await tick();
  assert.equal(deployCalls, 2);
  started[1]({ ok: true, liveUrl: 'x' });
  const out = await Promise.all(results);
  assert.ok(out.every((r) => r.ok));
  assert.equal(deployCalls, 2);
});
