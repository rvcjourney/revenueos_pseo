import test from 'node:test';
import assert from 'node:assert/strict';
import { decidePublishVerificationOutcome } from './publishEntry.js';

// decidePublishVerificationOutcome() is the pure "given verifyPageLive()'s
// own result, what should be written to lpb_pseo_entries, and is this page
// actually LIVE" decision (CLAUDE.md's Final Stage deployment integration,
// step 6: "only mark the PSEO page LIVE when verification succeeds").
// verifyPageLive() itself is NOT re-implemented or re-tested here — this
// only exercises the decision that consumes its output, matching this
// codebase's own established convention for testing route/orchestration
// logic without network/Supabase I/O (see pseoRoutes.test.js's
// deriveExternalProjectName() extraction).

test('live verification success — marks the entry published/live with the expected fields', () => {
  const verify = { live: true, timedOut: false, attempts: 2, elapsedMs: 4200, lastStatus: 200, detail: 'content marker matched' };
  const publishResult = { provider: 'wordpress', filePath: null, message: 'Created a new WordPress post.' };

  const decision = decidePublishVerificationOutcome({ verify, expectedUrl: 'https://myshop.example/best-cnc-guide/', publishResult });

  assert.equal(decision.live, true);
  assert.equal(decision.fields.status, 'published');
  assert.equal(decision.fields.live_url, 'https://myshop.example/best-cnc-guide/');
  assert.equal(decision.fields.generation_status, 'live');
  assert.equal(decision.fields.generation_error, null);
  assert.ok(decision.fields.published_at);
  assert.ok(decision.fields.verified_at);
});

test('live verification failure (timeout) — never marks the entry published/live, records a clear reason', () => {
  const verify = { live: false, timedOut: true, attempts: 6, elapsedMs: 480000, lastStatus: 200, detail: 'response resolved to the site homepage' };
  const publishResult = { provider: 'vercel', filePath: null, message: 'Deploy Hook triggered and the resulting Vercel deployment is READY.' };

  const decision = decidePublishVerificationOutcome({ verify, expectedUrl: 'https://my-site.vercel.app', publishResult });

  assert.equal(decision.live, false);
  assert.equal(decision.fields.generation_status, 'committed');
  assert.match(decision.fields.generation_error, /timed out/i);
  assert.match(decision.fields.generation_error, /Deploy Hook triggered/);
  // The success fields must never be present on a non-live outcome.
  assert.equal('status' in decision.fields, false);
  assert.equal('live_url' in decision.fields, false);
});

test('live verification failure (HTTP responded but content unrecognizable) — still never marks LIVE', () => {
  // Mirrors CLAUDE.md's explicit requirement: "if HTTP responds but
  // recognizable generated content is missing, do NOT mark it LIVE."
  const verify = {
    live: false,
    timedOut: false,
    attempts: 1,
    elapsedMs: 900,
    lastStatus: 200,
    detail: 'rendered page did not contain any recognizable content from the generated page',
  };
  const publishResult = { provider: 'vps', filePath: null, message: 'Deploy webhook triggered successfully.' };

  const decision = decidePublishVerificationOutcome({ verify, expectedUrl: 'https://mysite.com/insights/best-cnc-guide', publishResult });

  assert.equal(decision.live, false);
  assert.equal(decision.fields.generation_status, 'committed');
  assert.match(decision.fields.generation_error, /recognizable content/i);
});

test('no expected URL at all — still resolves to a clear non-live outcome, never throws', () => {
  const verify = { live: false, timedOut: false, attempts: 0, elapsedMs: 0, lastStatus: null, detail: 'Could not derive a public URL to check' };
  const publishResult = { provider: 'vps', filePath: null, message: 'Deploy webhook triggered successfully.' };

  const decision = decidePublishVerificationOutcome({ verify, expectedUrl: null, publishResult });

  assert.equal(decision.live, false);
  assert.match(decision.fields.generation_error, /\(no URL\)/);
});
