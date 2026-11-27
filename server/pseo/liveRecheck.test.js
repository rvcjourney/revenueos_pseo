import test from 'node:test';
import assert from 'node:assert/strict';
import { recheckEntryLive, runLiveRechecks, updateEntryFields, liveFields, resolveRecheckUrl, urlFromPublishMessage, deriveStaticPageUrl, RECHECK_WINDOW_MS } from './liveRecheck.js';
import { decidePublishVerificationOutcome } from './publishEntry.js';
import { noDeployPathMessage } from './deployPath.js';

const URL = 'https://example.com/pseo-pages/b2b-leads';
const entry = (over = {}) => ({ id: 'e1', project_id: 'p1', keyword: 'b2b leads', generation_status: 'committed', expected_url: URL, generated_content: { meta: { title: 'B2B Leads' } }, project: { source_url: 'https://example.com' }, ...over });

function fakes({ live = true } = {}) {
  const verifyCalls = [];
  const updates = [];
  return {
    verifyCalls,
    updates,
    deps: {
      verifyPageLive: async (args) => (verifyCalls.push(args), live ? { live: true } : { live: false, detail: 'HTTP 404' }),
      updateEntryFields: async (id, fields, opts) => (updates.push({ id, fields, opts }), { error: null }),
      now: () => new Date('2026-11-26T10:00:00Z'),
      getDeploymentTarget: async () => null,
      getSourceTarget: async () => null,
    },
  };
}

test('recheck: a page that now loads is marked live (green), with the live check only', async () => {
  const { verifyCalls, updates, deps } = fakes();
  const r = await recheckEntryLive(entry(), deps);
  assert.deepEqual(r, { live: true, liveUrl: URL });
  assert.equal(verifyCalls.length, 1);
  assert.equal(verifyCalls[0].url, URL);
  assert.equal(verifyCalls[0].homepageUrl, 'https://example.com');
  assert.deepEqual(verifyCalls[0].expectedMarkers, ['b2b leads', 'B2B Leads']);
  assert.ok(verifyCalls[0].timeoutMs <= 30000, 'a quick check, not the 8-minute publish wait');
  assert.deepEqual(updates[0].fields, liveFields(URL, new Date('2026-11-26T10:00:00Z')));
  assert.equal(updates[0].fields.generation_status, 'live');
  assert.equal(updates[0].fields.generation_error, null, 'the "Not deployed"/"Waiting" message is cleared');
});

test('recheck: only updates a row still in committed/verification_failed (never clobbers a re-publish in progress)', async () => {
  const { updates, deps } = fakes();
  await recheckEntryLive(entry({ generation_status: 'verification_failed' }), deps);
  const seen = [];
  updates[0].opts.filter({ in: (col, vals) => (seen.push([col, vals]), 'q') });
  assert.deepEqual(seen, [['generation_status', ['committed', 'verification_failed']]]);
});

test('recheck: still not live -> nothing written, the reason is returned', async () => {
  const { updates, deps } = fakes({ live: false });
  const r = await recheckEntryLive(entry(), deps);
  assert.deepEqual(r, { live: false, detail: 'HTTP 404' });
  assert.equal(updates.length, 0);
});

test('recheck: no saved URL or a non-recheck status -> no check at all', async () => {
  const { verifyCalls, deps } = fakes();
  assert.match((await recheckEntryLive(entry({ expected_url: null }), deps)).detail, /Could not work out this page's URL/);
  assert.match((await recheckEntryLive(entry({ generation_status: 'generating' }), deps)).detail, /nothing to re-check/);
  assert.equal(verifyCalls.length, 0);
});

test('background sweep: last 48 hours only, every candidate checked, one error does not stop the rest', async () => {
  const { deps } = fakes();
  let since;
  const candidates = [entry({ id: 'a' }), entry({ id: 'b', expected_url: 'https://boom' }), entry({ id: 'c' })];
  const verify = deps.verifyPageLive;
  const r = await runLiveRechecks({
    ...deps,
    verifyPageLive: async (args) => {
      if (args.url === 'https://boom') throw new Error('network down');
      return verify(args);
    },
    loadCandidates: async (s) => ((since = s), candidates),
  });
  assert.equal(since, new Date(Date.parse('2026-11-26T10:00:00Z') - RECHECK_WINDOW_MS).toISOString());
  assert.deepEqual(r, { checked: 3, live: 2 });
});

test('updateEntryFields: a column the database does not have yet is dropped and the rest still saved', async () => {
  const sent = [];
  const db = {
    from: () => ({
      update: (fields) => ({
        eq: async () => {
          sent.push(fields);
          return 'expected_url' in fields ? { error: { code: 'PGRST204', message: "Could not find the 'expected_url' column of 'lpb_pseo_entries' in the schema cache" } } : { error: null };
        },
      }),
    }),
  };
  const { error } = await updateEntryFields('e1', { generation_status: 'committed', expected_url: URL }, { db });
  assert.equal(error, null);
  assert.deepEqual(sent, [{ generation_status: 'committed', expected_url: URL }, { generation_status: 'committed' }]);
});

test('a non-live publish saves the URL it checked and when, so it can be re-checked', () => {
  const publishResult = { ok: true, filePath: '/pseo-pages/b2b-leads' };
  const committed = decidePublishVerificationOutcome({ verify: { live: false, timedOut: true, detail: 'timed out' }, expectedUrl: URL, publishResult });
  assert.equal(committed.fields.expected_url, URL);
  assert.ok(committed.fields.publish_attempted_at);
  const failed = decidePublishVerificationOutcome({ verify: { live: false, definitive: true, detail: '404' }, expectedUrl: URL, publishResult });
  assert.equal(failed.fields.generation_status, 'verification_failed');
  assert.equal(failed.fields.expected_url, URL);
});

test('an unlinked site on our VPS says it is waiting for the rebuild, not "an admin needs to link"', () => {
  const msg = noDeployPathMessage('motm-websites/x', { hostedOnOurVps: true });
  assert.equal(msg, "Waiting for the site to rebuild — we'll re-check automatically.");
  assert.doesNotMatch(msg, /admin needs to link/);
});

// Older pages (published before expected_url was saved).
const GITHUB = { method: 'github', config: { owner: 'o', repo: 'r' } };
const old = (over = {}) => entry({ expected_url: null, generation_error: null, ...over });

test('older page: the URL the publish step checked is taken from its "committed" message', async () => {
  const msg = 'Not deployed: nothing we know of deploys o/r. Committed pseo-pages/x.html — but live verification timed out at https://example.com/pseo-pages/b2b-leads.html: no recognizable content';
  assert.equal(urlFromPublishMessage(msg), 'https://example.com/pseo-pages/b2b-leads.html');
  assert.equal(urlFromPublishMessage('Committed — but live verification failed: 404'), null, 'the definitive message has no URL');
  assert.equal(await resolveRecheckUrl(old({ generation_error: msg }), { getDeploymentTarget: async () => { throw new Error('not needed'); } }), 'https://example.com/pseo-pages/b2b-leads.html');
});

test('older page: otherwise site URL + the GitHub static page path, like the publish step', async () => {
  assert.equal(deriveStaticPageUrl({ sourceUrl: 'https://example.com/about', target: GITHUB, entry: old() }), 'https://example.com/pseo-pages/b2b-leads.html');
  const folder = { method: 'github', config: { pseoOutputFolder: 'pseo-pages' } };
  assert.equal(deriveStaticPageUrl({ sourceUrl: 'https://example.com', target: folder, entry: old() }), 'https://example.com/b2b-leads', 'a set output folder publishes at /<slug>');
  assert.equal(deriveStaticPageUrl({ sourceUrl: 'https://example.com', target: { method: 'nextjs', config: {} }, entry: old() }), null);
  const deps = { getDeploymentTarget: async () => null, getSourceTarget: async (projectId) => (projectId === 'p1' ? GITHUB : null) };
  assert.equal(await resolveRecheckUrl(old({ generation_error: 'Not deployed: ... rebuilding the live site failed: npm error' }), deps), 'https://example.com/pseo-pages/b2b-leads.html');
});

test('older page: a deployment target (WordPress/VPS/Vercel) URL is not guessed', async () => {
  const deps = { getDeploymentTarget: async () => ({ method: 'wordpress' }), getSourceTarget: async () => GITHUB };
  assert.equal(await resolveRecheckUrl(old(), deps), null);
});

test('older page: the button / job check the worked-out URL and mark it live', async () => {
  const { verifyCalls, updates, deps } = fakes();
  const r = await recheckEntryLive(old(), { ...deps, getSourceTarget: async () => GITHUB });
  assert.equal(verifyCalls[0].url, 'https://example.com/pseo-pages/b2b-leads.html');
  assert.equal(r.live, true);
  assert.equal(updates[0].fields.live_url, 'https://example.com/pseo-pages/b2b-leads.html');
});

test('updateEntryFields: when the only field is a column the database lacks, nothing more is sent and no error', async () => {
  const sent = [];
  const db = { from: () => ({ update: (fields) => ({ eq: async () => (sent.push(fields), { error: { code: 'PGRST204', message: "Could not find the 'site_shell_hash' column of 'lpb_pseo_entries' in the schema cache" } }) }) }) };
  const { error } = await updateEntryFields('e1', { site_shell_hash: 'h' }, { db });
  assert.equal(error, null);
  assert.equal(sent.length, 1);
});
