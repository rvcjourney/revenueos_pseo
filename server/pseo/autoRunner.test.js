import test from 'node:test';
import assert from 'node:assert/strict';
import { processEntriesSequentially, runResumeAutoRun, startResumeRun, isAutoRunActive } from './autoRunner.js';
import { requestStop, clearStopRequest } from './runCancellation.js';
import { deployFailedOutcome } from './publishEntry.js';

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
    setEntryStatus: async (id, generation_status, generation_error = null, extraFields = {}) => {
      const e = store.get(id);
      if (e) {
        e.generation_status = generation_status;
        e.generation_error = generation_error;
        Object.assign(e, extraFields);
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
      // Simulates publishEntry.js's own publish path (decidePublishVerificationOutcome())
      // already having written generation_status='live' directly to Supabase
      // — processEntriesSequentially must trust this and not write it again
      // itself (same "publishEntry() is the sole writer" contract E4 below
      // establishes for the 'stopped' outcome).
      const e = store.get(entry.id);
      if (e) e.generation_status = 'live';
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

  // 'live' is NOT in this list — it's written directly by publishEntry()
  // itself (simulated above), not via a second setEntryStatus() call from
  // processEntriesSequentially (the redundant-write bug this fix closes).
  assert.deepEqual(
    calls.filter((c) => c.startsWith('status:')),
    ['status:e1:generating', 'status:e1:generated', 'status:e1:publishing']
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
    const e = store.get(entry.id);
    if (e) e.generation_status = 'live';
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
  deps.publishEntry = async ({ entry }) => {
    // Simulates publishEntry.js's decidePublishVerificationOutcome() having
    // already written generation_status='committed' (with the full,
    // contextual generation_error) directly — processEntriesSequentially
    // must not overwrite it with the bare verify.detail.
    const e = store.get(entry.id);
    if (e) {
      e.generation_status = 'committed';
      e.generation_error = 'Committed via github but live verification timed out at https://example.com: timed out';
    }
    return { ok: true, committed: true, live: false, verify: { detail: 'timed out' } };
  };

  const result = await processEntriesSequentially({ project: { id: 'p1' }, entries, logTag: '[test]', deps });

  assert.equal(result.stopped, false);
  assert.equal(store.get('e1').generation_status, 'committed');
  assert.equal(store.get('e2').generation_status, 'committed');
  // The full, contextual message survives — not replaced with the bare
  // verify.detail ("timed out"), which is exactly the root-cause bug this
  // fix closes (CLAUDE.md §16/§17).
  assert.match(store.get('e1').generation_error, /Committed via github but live verification timed out/);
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

// ============================================================================
// E — Stop/Resume: a project-level stop request halts the run cleanly,
// distinct from a failure, and preserves whatever progress already landed.
// ============================================================================

test('E: a stop requested before the run starts halts immediately — nothing is touched at all', async () => {
  const entries = [
    { id: 'e1', keyword: 'k1', generation_status: 'queued' },
    { id: 'e2', keyword: 'k2', generation_status: 'queued' },
  ];
  const { store, calls, deps } = makeStore(entries);
  const project = { id: 'stop-test-1' };
  requestStop(project.id);

  try {
    const result = await processEntriesSequentially({ project, entries, logTag: '[test]', deps });
    assert.equal(result.stopped, true);
    assert.equal(result.stoppedAt, 0);
    assert.equal(result.reason, 'user-stop');
    assert.equal(calls.length, 0, 'nothing should have been touched at all');
    assert.equal(store.get('e1').generation_status, 'queued');
  } finally {
    clearStopRequest(project.id);
  }
});

test('E2: a stop requested after page 1 finishes halts before page 2 starts — page 1 stays completed', async () => {
  const entries = [
    { id: 'e1', keyword: 'k1', generation_status: 'queued' },
    { id: 'e2', keyword: 'k2', generation_status: 'queued' },
  ];
  const { store, calls, deps } = makeStore(entries);
  const project = { id: 'stop-test-2' };
  deps.publishEntry = async ({ entry }) => {
    calls.push(`publish:${entry.id}`);
    if (entry.id === 'e1') requestStop(project.id); // simulate the user clicking Stop while e1 was in flight
    const e = store.get(entry.id);
    if (e) e.generation_status = 'live';
    return { ok: true, live: true, liveUrl: `https://example.com/${entry.id}` };
  };

  try {
    const result = await processEntriesSequentially({ project, entries, logTag: '[test]', deps });
    assert.equal(result.stopped, true);
    assert.equal(result.stoppedAt, 1); // halted before starting e2 (index 1)
    assert.equal(result.reason, 'user-stop');
    assert.equal(store.get('e1').generation_status, 'live', 'page 1 completed successfully before the stop was noticed and stays that way');
    assert.equal(store.get('e2').generation_status, 'queued', 'page 2 must never be touched');
    assert.ok(!calls.includes('generate:e2'));
  } finally {
    clearStopRequest(project.id);
  }
});

test('E3: a stop that lands mid-generation (thrown from getContentForEntry) is marked "stopped", never "failed" — and never regenerated content is saved', async () => {
  const entries = [{ id: 'e1', keyword: 'k1', generation_status: 'queued' }];
  const { store, calls, deps } = makeStore(entries);
  const project = { id: 'stop-test-3' };
  deps.getContentForEntry = async ({ entry }) => {
    calls.push(`generate:${entry.id}`);
    const err = new Error('Content generation stopped by user request');
    err.stoppedByUser = true;
    throw err;
  };

  const result = await processEntriesSequentially({ project, entries, logTag: '[test]', deps });

  assert.equal(result.stopped, true);
  assert.equal(result.reason, 'user-stop');
  assert.equal(store.get('e1').generation_status, 'stopped');
  assert.equal(store.get('e1').stopped_by_user, true);
  assert.equal(store.get('e1').stopped_at_stage, 'generating');
  assert.notEqual(store.get('e1').generation_status, 'failed', 'a deliberate stop must never read as a genuine failure');
});

test('E4: publishEntry() reporting result.stopped is recorded as "stopped" (already written by publishEntry itself), never overwritten with "live" or "failed"', async () => {
  const entries = [
    { id: 'e1', keyword: 'k1', generation_status: 'queued' },
    { id: 'e2', keyword: 'k2', generation_status: 'queued' },
  ];
  const { store, calls, deps } = makeStore(entries);
  deps.publishEntry = async ({ entry }) => {
    calls.push(`publish:${entry.id}`);
    // Simulates publishEntry.js's own publish path having already written
    // generation_status='stopped' directly (decidePublishVerificationOutcome()
    // / publishPage.js's own stop branch) — processEntriesSequentially must
    // trust this and not call setEntryStatus again.
    store.get(entry.id).generation_status = 'stopped';
    store.get(entry.id).stopped_by_user = true;
    store.get(entry.id).stopped_at_stage = 'verifying';
    return { ok: true, live: false, committed: true, stopped: true };
  };

  const result = await processEntriesSequentially({ project: { id: 'p1' }, entries, logTag: '[test]', deps });

  assert.equal(result.stopped, true);
  assert.equal(result.reason, 'user-stop');
  assert.equal(store.get('e1').generation_status, 'stopped');
  // processEntriesSequentially itself must not have called setEntryStatus a
  // second time for e1 after the publish result came back — publishEntry()
  // already wrote the final state.
  assert.ok(!calls.includes('status:e1:live'));
  assert.ok(!calls.includes('status:e1:failed'));
  assert.equal(store.get('e2').generation_status, 'queued', 'page 2 must never be touched after a stop');
});

test('E5: an unrecognized publish result shape (no live/committed/stopped field at all) is treated as a failure, never silently assumed live', async () => {
  const entries = [{ id: 'e1', keyword: 'k1', generation_status: 'queued' }];
  const { store, deps } = makeStore(entries);
  deps.publishEntry = async () => ({ ok: true }); // malformed/unexpected — no live/committed/stopped/published field

  const result = await processEntriesSequentially({ project: { id: 'p1' }, entries, logTag: '[test]', deps });

  assert.equal(result.stopped, true);
  assert.equal(result.reason, 'publish-failed');
  assert.equal(store.get('e1').generation_status, 'failed');
  assert.match(store.get('e1').generation_error, /unrecognized result shape/i);
});

// GitHub publish to a VPS-built site (deployPath.js): a commit whose site
// rebuild failed is 'committed' with a "Not deployed" message (written by
// publishToVerifiedTarget, deployFailedOutcome) and the run carries on.
test('a failed site rebuild after a commit does not stop the run', async () => {
  const shape = { ok: true, ...deployFailedOutcome({ detail: 'npm error ENOENT' }).result };
  const entries = [
    { id: 'e1', keyword: 'k1', generation_status: 'queued' },
    { id: 'e2', keyword: 'k2', generation_status: 'queued' },
  ];
  const { calls, deps } = makeStore(entries);
  deps.publishEntry = async ({ entry }) => (calls.push(`publish:${entry.id}`), shape);
  const result = await processEntriesSequentially({ project: { id: 'p1' }, entries, logTag: '[test]', deps });
  assert.equal(result.stopped, false);
  assert.equal(result.committedCount, 2);
  assert.ok(calls.includes('publish:e2'), 'the next page is still published');
});

test('deployFailedOutcome: committed with a "Not deployed: <reason>" message', () => {
  const { fields, result } = deployFailedOutcome({ detail: 'npm error ENOENT' }, 'https://example.com/pseo-pages/k1.html', new Date('2026-11-26T10:00:00Z'));
  assert.deepEqual(fields, {
    generation_status: 'committed',
    generation_error: 'Not deployed: the page was committed to GitHub, but rebuilding the live site failed: npm error ENOENT',
    expected_url: 'https://example.com/pseo-pages/k1.html',
    publish_attempted_at: '2026-11-26T10:00:00.000Z',
  }, 'the URL and time are saved so the page can be re-checked');
  assert.equal(result.committed, true);
  assert.equal(result.live, false);
  assert.equal('published' in result, false, 'never published:false, which would stop an auto-run');
});

// No known deploy path: the page is committed as before (with a "Not
// deployed" message if not confirmed live) — the run is NOT stopped, so no
// site that publishes today stops publishing.
test('a "Not deployed" commit (no known deploy path) does not stop the run', async () => {
  const entries = [
    { id: 'e1', keyword: 'k1', generation_status: 'queued' },
    { id: 'e2', keyword: 'k2', generation_status: 'queued' },
  ];
  const { calls, deps } = makeStore(entries);
  deps.publishEntry = async ({ entry }) => (calls.push(`publish:${entry.id}`), { ok: true, committed: true, live: false });
  const result = await processEntriesSequentially({ project: { id: 'p1' }, entries, logTag: '[test]', deps });
  assert.notEqual(result.stopped, true);
  assert.ok(calls.includes('publish:e2'), 'page 2 is still published');
});
