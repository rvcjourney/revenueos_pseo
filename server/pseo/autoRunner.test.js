import test from 'node:test';
import assert from 'node:assert/strict';
import { processEntriesSequentially, runResumeAutoRun, startResumeRun, isAutoRunActive } from './autoRunner.js';

// Pure control-flow tests for the sequential/stop-on-failure/resume engine —
// no Supabase, no Claude, no network. Every Supabase-backed piece
// (fetchEntry/setEntryStatus/fetchLatestPlan/fetchPlanEntries) and the two
// heavy pipeline calls (getContentForEntry/publishEntry) are injected via
// `deps`, the same "injectable deps, real implementation by default"
// convention already used throughout this codebase's publisher adapters
// (fetchImpl/pollImpl/sshClientFactory).

// An in-memory fake `lpb_pseo_entries` table + a call log, so a test can
// assert both the FINAL state of every entry and the exact ORDER operations
// happened in (the thing that actually proves "sequential, not batched").
function makeStore(initialEntries) {
  const store = new Map(initialEntries.map((e) => [e.id, { ...e }]));
  const calls = [];
  const regenerateFlags = {};
  const deps = {
    fetchEntry: async (id) => store.get(id) || null,
    setEntryStatus: async (id, generation_status, generation_error = null) => {
      const e = store.get(id);
      if (e) {
        e.generation_status = generation_status;
        e.generation_error = generation_error;
      }
      calls.push(`status:${id}:${generation_status}`);
    },
    getContentForEntry: async ({ entry, regenerate }) => {
      calls.push(`generate:${entry.id}`);
      regenerateFlags[entry.id] = regenerate;
      const e = store.get(entry.id);
      if (e) e.generated_content = { fake: true };
      return { content: { fake: true } };
    },
    publishEntry: async ({ entry }) => {
      calls.push(`publish:${entry.id}`);
      return { ok: true, live: true, liveUrl: `https://example.com/${entry.id}` };
    },
    fetchLatestPlan: async () => ({ id: 'plan-1' }),
    fetchPlanEntries: async () => [...store.values()],
  };
  return { store, calls, regenerateFlags, deps };
}

// ============================================================================
// A — sequential execution: generate -> publish -> next entry generates.
// Never "generate every page, then publish every page."
// ============================================================================

test('A: processes entries strictly sequentially — page N publishes before page N+1 is ever generated', async () => {
  const entries = [
    { id: 'e1', keyword: 'k1', generation_status: 'queued' },
    { id: 'e2', keyword: 'k2', generation_status: 'queued' },
    { id: 'e3', keyword: 'k3', generation_status: 'queued' },
  ];
  const { calls, deps } = makeStore(entries);

  const result = await processEntriesSequentially({ project: { id: 'p1' }, entries, logTag: '[test]', deps });

  assert.equal(result.stopped, false);
  assert.deepEqual(
    calls.filter((c) => c.startsWith('generate:') || c.startsWith('publish:')),
    ['generate:e1', 'publish:e1', 'generate:e2', 'publish:e2', 'generate:e3', 'publish:e3']
  );
});

test('A2: every page reaches the persisted generating -> generated -> publishing -> live status sequence', async () => {
  const entries = [{ id: 'e1', keyword: 'k1', generation_status: 'queued' }];
  const { calls, store, deps } = makeStore(entries);

  await processEntriesSequentially({ project: { id: 'p1' }, entries, logTag: '[test]', deps });

  assert.deepEqual(
    calls.filter((c) => c.startsWith('status:')),
    ['status:e1:generating', 'status:e1:generated', 'status:e1:publishing', 'status:e1:live']
  );
  assert.equal(store.get('e1').generation_status, 'live');
});

// ============================================================================
// B — stop-on-failure: the run stops the instant a page fails; later pages
// are never generated or published, and already-completed pages are
// untouched.
// ============================================================================

test('B: a failed publish stops the run immediately — later entries are never generated or published', async () => {
  const entries = [
    { id: 'e1', keyword: 'k1', generation_status: 'queued' },
    { id: 'e2', keyword: 'k2', generation_status: 'queued' },
    { id: 'e3', keyword: 'k3', generation_status: 'queued' },
  ];
  const { store, calls, deps } = makeStore(entries);
  deps.publishEntry = async ({ entry }) => {
    calls.push(`publish:${entry.id}`);
    if (entry.id === 'e2') return { ok: true, published: false, message: 'No publishing integration connected' };
    return { ok: true, live: true, liveUrl: `https://example.com/${entry.id}` };
  };

  const result = await processEntriesSequentially({ project: { id: 'p1' }, entries, logTag: '[test]', deps });

  assert.equal(result.stopped, true);
  assert.equal(result.stoppedAt, 1); // e2's index
  assert.equal(result.reason, 'publish-failed');
  assert.equal(store.get('e1').generation_status, 'live', 'page 1 completed successfully and stays that way');
  assert.equal(store.get('e2').generation_status, 'failed');
  assert.equal(store.get('e2').generation_error, 'No publishing integration connected');
  assert.equal(store.get('e3').generation_status, 'queued', 'page 3 was never touched at all');
  assert.ok(!calls.includes('generate:e3'), 'page 3 must never be generated');
  assert.ok(!calls.includes('publish:e3'), 'page 3 must never be published');
});

test('B2: a thrown generation error also stops the run (not just a publish failure)', async () => {
  const entries = [
    { id: 'e1', keyword: 'k1', generation_status: 'queued' },
    { id: 'e2', keyword: 'k2', generation_status: 'queued' },
  ];
  const { store, calls, deps } = makeStore(entries);
  deps.getContentForEntry = async ({ entry }) => {
    calls.push(`generate:${entry.id}`);
    if (entry.id === 'e1') throw new Error('Claude call failed');
    return { content: {} };
  };

  const result = await processEntriesSequentially({ project: { id: 'p1' }, entries, logTag: '[test]', deps });

  assert.equal(result.stopped, true);
  assert.equal(result.reason, 'generation-failed');
  assert.equal(store.get('e1').generation_status, 'failed');
  assert.equal(store.get('e1').generation_error, 'Claude call failed');
  assert.equal(store.get('e2').generation_status, 'queued');
  assert.ok(!calls.includes('generate:e2'));
  assert.ok(!calls.includes('publish:e1'), 'a page that failed generation must never reach publish');
});

test('B3: a "committed" (not yet independently confirmed live) result is NOT a failure and does not stop the run', async () => {
  const entries = [
    { id: 'e1', keyword: 'k1', generation_status: 'queued' },
    { id: 'e2', keyword: 'k2', generation_status: 'queued' },
  ];
  const { store, deps } = makeStore(entries);
  deps.publishEntry = async ({ entry }) => ({ ok: true, committed: true, live: false, verify: { detail: 'timed out' } });

  const result = await processEntriesSequentially({ project: { id: 'p1' }, entries, logTag: '[test]', deps });

  assert.equal(result.stopped, false);
  assert.equal(store.get('e1').generation_status, 'committed');
  assert.equal(store.get('e2').generation_status, 'committed');
});

// ============================================================================
// C — resume: skip already-successful pages, reuse saved content for a page
// that failed AFTER reaching generated_content, then continue to later pages.
// ============================================================================

test('C: resume skips live pages untouched, never regenerates a failed-but-already-generated page, then continues', async () => {
  const entries = [
    { id: 'e1', keyword: 'k1', generation_status: 'live' },
    { id: 'e2', keyword: 'k2', generation_status: 'live' },
    { id: 'e3', keyword: 'k3', generation_status: 'failed', generated_content: { fake: true } },
    { id: 'e4', keyword: 'k4', generation_status: 'idle' },
    { id: 'e5', keyword: 'k5', generation_status: 'idle' },
  ];
  const { store, calls, regenerateFlags, deps } = makeStore(entries);
  deps.fetchPlanEntries = async () => entries.map((e) => store.get(e.id));

  const result = await runResumeAutoRun({ project: { id: 'p1' }, deps });

  assert.equal(result.resumed, true);
  assert.equal(result.stopped, false);
  // Page 1/2 (already live) are never restarted — not even touched.
  assert.ok(!calls.some((c) => c.includes(':e1')), 'an already-live page must never be regenerated or republished');
  assert.ok(!calls.some((c) => c.includes(':e2')), 'an already-live page must never be regenerated or republished');
  // e3 resumes first (in original order), fully completes, THEN e4, THEN e5.
  assert.deepEqual(
    calls.filter((c) => c.startsWith('generate:') || c.startsWith('publish:')),
    ['generate:e3', 'publish:e3', 'generate:e4', 'publish:e4', 'generate:e5', 'publish:e5']
  );
  // autoRunner itself never forces regeneration — getContentForEntry's own
  // existing "reuse generated_content when present" behavior (unchanged by
  // this work) is what actually skips the real Claude spend for e3.
  assert.equal(regenerateFlags.e3, false);
  assert.equal(store.get('e3').generation_status, 'live');
  assert.equal(store.get('e4').generation_status, 'live');
  assert.equal(store.get('e5').generation_status, 'live');
});

test('C2: resume never restarts from page 1 — it starts at the first non-terminal entry, in original order', async () => {
  const entries = [
    { id: 'e1', keyword: 'k1', generation_status: 'live' },
    { id: 'e2', keyword: 'k2', generation_status: 'committed' },
    { id: 'e3', keyword: 'k3', generation_status: 'idle' },
  ];
  const { calls, deps } = makeStore(entries);
  deps.fetchPlanEntries = async () => entries;

  await runResumeAutoRun({ project: { id: 'p1' }, deps });

  assert.ok(!calls.some((c) => c.includes(':e1')));
  assert.ok(!calls.some((c) => c.includes(':e2')), '"committed" already counts as a completed, non-failure page');
  assert.ok(calls.includes('generate:e3'));
});

// ============================================================================
// D — resume after a generation failure: a page that failed BEFORE it ever
// got saved content may legitimately regenerate.
// ============================================================================

test('D: resume may regenerate a page that failed before it ever had saved content, then continues to the next page', async () => {
  const entries = [
    { id: 'e1', keyword: 'k1', generation_status: 'live' },
    { id: 'e2', keyword: 'k2', generation_status: 'failed', generated_content: null },
    { id: 'e3', keyword: 'k3', generation_status: 'idle' },
  ];
  const { store, calls, regenerateFlags, deps } = makeStore(entries);
  deps.fetchPlanEntries = async () => entries.map((e) => store.get(e.id));

  const result = await runResumeAutoRun({ project: { id: 'p1' }, deps });

  assert.equal(result.resumed, true);
  assert.ok(!calls.some((c) => c.includes(':e1')), 'page 1 (already live) must never be regenerated');
  assert.deepEqual(
    calls.filter((c) => c.startsWith('generate:') || c.startsWith('publish:')),
    ['generate:e2', 'publish:e2', 'generate:e3', 'publish:e3']
  );
  // Never explicitly forced by autoRunner either way — always regenerate:false;
  // getContentForEntry() (unchanged) is what actually does real work here
  // since e2 has no generated_content to reuse.
  assert.equal(regenerateFlags.e2, false);
  assert.equal(store.get('e2').generation_status, 'live');
  assert.equal(store.get('e3').generation_status, 'live');
});

test('D2: if the resumed page fails again, the run stops again — later pages are still never touched', async () => {
  const entries = [
    { id: 'e1', keyword: 'k1', generation_status: 'live' },
    { id: 'e2', keyword: 'k2', generation_status: 'failed', generated_content: null },
    { id: 'e3', keyword: 'k3', generation_status: 'idle' },
  ];
  const { store, calls, deps } = makeStore(entries);
  deps.fetchPlanEntries = async () => entries.map((e) => store.get(e.id));
  deps.publishEntry = async ({ entry }) => {
    calls.push(`publish:${entry.id}`);
    return { ok: true, published: false, message: 'still no integration connected' };
  };

  const result = await runResumeAutoRun({ project: { id: 'p1' }, deps });

  assert.equal(result.stopped, true);
  assert.equal(store.get('e2').generation_status, 'failed');
  assert.equal(store.get('e3').generation_status, 'idle', 'page 3 must never be generated after page 2 fails again');
  assert.ok(!calls.includes('generate:e3'));
});

// ============================================================================
// Resume — no-op cases and the concurrent-run guard.
// ============================================================================

test('resume: a project with no plan yet is a clean no-op, not an error', async () => {
  const { deps } = makeStore([]);
  deps.fetchLatestPlan = async () => null;

  const result = await runResumeAutoRun({ project: { id: 'p1' }, deps });
  assert.equal(result.resumed, false);
  assert.equal(result.reason, 'no-plan');
});

test('resume: a project where every page already reached a successful terminal state is a clean no-op', async () => {
  const entries = [
    { id: 'e1', keyword: 'k1', generation_status: 'live' },
    { id: 'e2', keyword: 'k2', generation_status: 'committed' },
  ];
  const { calls, deps } = makeStore(entries);
  deps.fetchPlanEntries = async () => entries;

  const result = await runResumeAutoRun({ project: { id: 'p1' }, deps });
  assert.equal(result.resumed, false);
  assert.equal(result.reason, 'nothing-pending');
  assert.equal(calls.length, 0);
});

test('startResumeRun / isAutoRunActive: refuses a duplicate concurrent resume for the same project', () => {
  const entries = [{ id: 'e1', keyword: 'k1', generation_status: 'live' }];
  const { deps } = makeStore(entries);
  deps.fetchPlanEntries = async () => entries;

  const project = { id: `resume-guard-test-${Date.now()}` };
  assert.equal(isAutoRunActive(project.id), false);

  // activeRuns.add() happens synchronously before the background async work
  // starts, so the second call is guaranteed to see the guard regardless of
  // how the fake deps resolve.
  const first = startResumeRun({ project, deps });
  assert.equal(first.started, true);

  const second = startResumeRun({ project, deps });
  assert.equal(second.started, false);
  assert.equal(second.reason, 'already-running');
});
