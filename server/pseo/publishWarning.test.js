import test from 'node:test';
import assert from 'node:assert/strict';
import { decidePublishVerificationOutcome } from './publishEntry.js';

const LIVE = { live: true, attempts: 1, elapsedMs: 10 };
const URL = 'https://site.example/page/';

test('live publish with an adapter warning: marked live, warning kept as the entry message', () => {
  const d = decidePublishVerificationOutcome({ verify: LIVE, expectedUrl: URL, publishResult: { success: true, url: URL, warning: 'SEO metadata not saved (Rank Math: HTTP 403).' } });
  assert.equal(d.live, true);
  assert.equal(d.fields.generation_status, 'live');
  assert.equal(d.fields.live_url, URL);
  assert.equal(d.fields.generation_error, 'SEO metadata not saved (Rank Math: HTTP 403).');
});

test('live publish without a warning: entry message cleared as before', () => {
  const d = decidePublishVerificationOutcome({ verify: LIVE, expectedUrl: URL, publishResult: { success: true, url: URL } });
  assert.equal(d.fields.generation_status, 'live');
  assert.equal(d.fields.generation_error, null);
});

test('sitesBuildsItself: a GitHub commit with no rebuild of ours waits for the site; our VPS rebuild or other targets do not', async () => {
  const { sitesBuildsItself } = await import('./publishEntry.js');
  assert.equal(sitesBuildsItself({ method: 'github' }, null), true, 'e.g. exportGTM / indiGTM: their own GitHub Action builds them');
  assert.equal(sitesBuildsItself({ method: 'github' }, async () => ({ ok: true })), false, 'we rebuilt it ourselves first');
  assert.equal(sitesBuildsItself({ method: 'wordpress' }, null), false);
});
