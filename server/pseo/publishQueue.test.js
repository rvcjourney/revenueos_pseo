import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { enqueuePublish, queueState, publishQueuePositions, PER_SITE_CONCURRENCY, QUEUED_STATUS, _setDepsForTest } from './publishQueue.js';
import { beginEntryPublish, endEntryPublish, isEntryPublishing } from './entryLocks.js';

const tick = () => new Promise((r) => setImmediate(r));
async function settle(times = 5) {
  for (let i = 0; i < times; i++) await tick();
}

// Fake DB + publish. publishEntry calls wait until the test finishes them.
function harness({ projectIds = ['site-1'], entryCount = 5, publishImpl } = {}) {
  const statuses = [];
  const publishing = [];
  const order = [];
  const entries = new Map();
  for (const pid of projectIds) {
    for (let i = 1; i <= entryCount; i++) entries.set(`${pid}-e${i}`, { id: `${pid}-e${i}`, project_id: pid, keyword: `kw ${i}`, generated_content: { ok: 1 } });
  }
  _setDepsForTest({
    setStatus: async (entryId, fields) => statuses.push({ entryId, ...fields }),
    loadProject: async (projectId) => ({ id: projectId }),
    loadEntry: async (entryId) => entries.get(entryId) || null,
    publishEntry:
      publishImpl ||
      (({ entry }) =>
        new Promise((resolve) => {
          order.push(entry.id);
          publishing.push({ id: entry.id, finish: () => resolve({ live: true, committed: true }) });
        })),
  });
  return { statuses, publishing, order, entries };
}

afterEach(() => _setDepsForTest(null));

test('a brand-new site needs no setup: its first click is accepted and published', async () => {
  const h = harness({ projectIds: ['site-added-today'], entryCount: 1 });
  const out = await enqueuePublish({ projectId: 'site-added-today', entryId: 'site-added-today-e1', userId: 'u1' });
  assert.equal(out.accepted, true);
  assert.equal(out.alreadyQueued, false);
  assert.equal(h.statuses[0].generation_status, QUEUED_STATUS, 'saved as queued in the database first');
  await settle();
  assert.deepEqual(h.order, ['site-added-today-e1']);
  h.publishing[0].finish();
  await settle();
  assert.equal(queueState('site-added-today', 'site-added-today-e1'), null, 'gone from the queue once done');
  assert.equal(isEntryPublishing('site-added-today-e1'), false, 'page lock released');
});

test('many clicks on one site: all accepted at once, run in click order, a few at a time, with queue positions', async () => {
  const h = harness({ entryCount: 6 });
  for (let i = 1; i <= 6; i++) await enqueuePublish({ projectId: 'site-1', entryId: `site-1-e${i}`, userId: 'u1' });
  await settle();
  assert.equal(h.publishing.length, PER_SITE_CONCURRENCY, `only ${PER_SITE_CONCURRENCY} at once per site`);
  assert.deepEqual(h.order, ['site-1-e1', 'site-1-e2', 'site-1-e3'].slice(0, PER_SITE_CONCURRENCY));
  const positions = publishQueuePositions('site-1');
  assert.equal(positions[`site-1-e${PER_SITE_CONCURRENCY + 1}`], 1, 'next one in line is position 1');
  assert.equal(Object.keys(positions).length, 6 - PER_SITE_CONCURRENCY);

  while (h.order.length < 6 || h.publishing.some((p) => !p.done)) {
    const next = h.publishing.find((p) => !p.done);
    if (!next) {
      await settle();
      continue;
    }
    next.done = true;
    next.finish();
    await settle();
  }
  assert.deepEqual(h.order, ['site-1-e1', 'site-1-e2', 'site-1-e3', 'site-1-e4', 'site-1-e5', 'site-1-e6']);
  assert.deepEqual(publishQueuePositions('site-1'), {});
});

test('clicking a page that is already queued or publishing is not an error', async () => {
  const h = harness({ entryCount: 1 });
  await enqueuePublish({ projectId: 'site-1', entryId: 'site-1-e1', userId: 'u1' });
  await settle();
  const again = await enqueuePublish({ projectId: 'site-1', entryId: 'site-1-e1', userId: 'u1' });
  assert.equal(again.accepted, true);
  assert.equal(again.alreadyQueued, true);
  assert.equal(again.state.state, 'running');
  assert.equal(h.order.length, 1, 'never published twice');
  h.publishing[0].finish();
  await settle();
});

test('two sites do not wait for each other', async () => {
  const h = harness({ projectIds: ['site-a', 'site-b'], entryCount: PER_SITE_CONCURRENCY });
  for (let i = 1; i <= PER_SITE_CONCURRENCY; i++) {
    await enqueuePublish({ projectId: 'site-a', entryId: `site-a-e${i}`, userId: 'u1' });
  }
  await enqueuePublish({ projectId: 'site-b', entryId: 'site-b-e1', userId: 'u1' });
  await settle();
  assert.ok(h.order.includes('site-b-e1'), 'site B starts even though site A is busy');
  h.publishing.forEach((p) => p.finish());
  await settle();
});

test('a publish that throws marks the page failed with the reason, and the queue carries on', async () => {
  let n = 0;
  const h = harness({
    entryCount: 2,
    publishImpl: async ({ entry }) => {
      n++;
      if (entry.id === 'site-1-e1') throw new Error('[commit] GitHub said no');
      return { live: true, committed: true };
    },
  });
  await enqueuePublish({ projectId: 'site-1', entryId: 'site-1-e1', userId: 'u1' });
  await enqueuePublish({ projectId: 'site-1', entryId: 'site-1-e2', userId: 'u1' });
  await settle(10);
  assert.equal(n, 2);
  const failed = h.statuses.find((s) => s.entryId === 'site-1-e1' && s.generation_status === 'failed');
  assert.match(failed.generation_error, /GitHub said no/);
  assert.equal(isEntryPublishing('site-1-e1'), false);
});

test('nowhere to publish -> the page says so (failed with the message)', async () => {
  const h = harness({ entryCount: 1, publishImpl: async () => ({ published: false, message: 'No connection' }) });
  await enqueuePublish({ projectId: 'site-1', entryId: 'site-1-e1', userId: 'u1' });
  await settle(10);
  assert.ok(h.statuses.some((s) => s.generation_status === 'failed' && s.generation_error === 'No connection'));
});

test('a page an auto-run is publishing right now waits for it instead of publishing at the same time', async () => {
  const h = harness({ entryCount: 1 });
  assert.equal(beginEntryPublish('site-1-e1'), true); // the auto-run holds it
  _setDepsForTest({
    setStatus: async (entryId, fields) => h.statuses.push({ entryId, ...fields }),
    loadProject: async (projectId) => ({ id: projectId }),
    loadEntry: async (entryId) => h.entries.get(entryId),
    publishEntry: async ({ entry }) => (h.order.push(entry.id), { live: true }),
    acquireEntryPublish: async (entryId) => {
      while (!beginEntryPublish(entryId)) await tick();
      return 0;
    },
  });
  await enqueuePublish({ projectId: 'site-1', entryId: 'site-1-e1', userId: 'u1' });
  await settle(10);
  assert.deepEqual(h.order, [], 'waits while the page is locked');
  endEntryPublish('site-1-e1'); // auto-run finished
  await settle(10);
  assert.deepEqual(h.order, ['site-1-e1']);
});
