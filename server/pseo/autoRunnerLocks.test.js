import test from 'node:test';
import assert from 'node:assert/strict';
import { processEntriesSequentially } from './autoRunner.js';
import { beginEntryPublish, endEntryPublish, isEntryPublishing } from './entryLocks.js';

// The auto-run shares the per-page publish lock with manual Publish and the
// publish queue (entryLocks.js).
function makeDeps(store, calls) {
  return {
    fetchEntry: async (id) => store.get(id) || null,
    setEntryStatus: async (id, generation_status) => {
      store.get(id).generation_status = generation_status;
      calls.push(`status:${id}:${generation_status}`);
    },
    getContentForEntry: async ({ entry }) => (calls.push(`generate:${entry.id}`), { content: {} }),
    publishEntry: async ({ entry }) => {
      calls.push(`publish:${entry.id}`);
      assert.equal(isEntryPublishing(entry.id), true, 'the auto-run holds the page lock while publishing');
      store.get(entry.id).generation_status = 'live';
      return { live: true, committed: true };
    },
  };
}

test('auto-run: holds each page lock while working on it and releases every lock at the end', async () => {
  const store = new Map([['a1', { id: 'a1', generation_status: 'queued' }], ['a2', { id: 'a2', generation_status: 'queued' }]]);
  const calls = [];
  const out = await processEntriesSequentially({ project: { id: 'pa' }, entries: [...store.values()], logTag: '[t]', deps: makeDeps(store, calls) });
  assert.equal(out.stopped, false);
  assert.equal(isEntryPublishing('a1'), false);
  assert.equal(isEntryPublishing('a2'), false);
});

test('auto-run: a page someone is publishing by hand is waited for, then skipped if that publish made it live', async () => {
  const store = new Map([['b1', { id: 'b1', generation_status: 'publishing' }]]);
  const calls = [];
  assert.equal(beginEntryPublish('b1'), true); // a manual publish is running
  const run = processEntriesSequentially({ project: { id: 'pb' }, entries: [...store.values()], logTag: '[t]', deps: makeDeps(store, calls) });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(calls, [], 'nothing happens while the manual publish holds the page');
  store.get('b1').generation_status = 'live';
  endEntryPublish('b1');
  await run;
  assert.deepEqual(calls, [], 'not published a second time');
  assert.equal(isEntryPublishing('b1'), false);
});

test('auto-run: a page waiting in the publish queue is left to the queue', async () => {
  const store = new Map([['c1', { id: 'c1', generation_status: 'publish_queued' }], ['c2', { id: 'c2', generation_status: 'queued' }]]);
  const calls = [];
  await processEntriesSequentially({ project: { id: 'pc' }, entries: [...store.values()], logTag: '[t]', deps: makeDeps(store, calls) });
  assert.ok(!calls.some((c) => c.includes('c1')), 'queued page untouched by the auto-run');
  assert.ok(calls.includes('publish:c2'));
});
