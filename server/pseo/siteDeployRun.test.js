import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decideDeployState,
  explainDeployFailure,
  getSiteDeployStatus,
  siteDeployMessage,
  parseDeployRef,
  deployRef,
  describeSiteDeploy,
  BUILDING_MESSAGE,
  FAILED_MESSAGE,
} from './siteDeployRun.js';
import { refreshSiteDeployNote, RECHECK_STATUSES } from './liveRecheck.js';

const SHA = 'a'.repeat(40);
const LATER = 'b'.repeat(40);
const run = (sha, at, status, conclusion = null, id = Math.floor(Math.random() * 1e6)) => ({ id, head_sha: sha, created_at: at, status, conclusion, html_url: `https://github.com/o/r/actions/runs/${id}` });

test('decideDeployState: our run still running -> building', () => {
  const r = decideDeployState([run(SHA, '2026-12-03T06:00:00Z', 'in_progress')], SHA);
  assert.equal(r.state, 'building');
});

test('decideDeployState: our run failed -> failed', () => {
  const r = decideDeployState([run(SHA, '2026-12-03T06:00:00Z', 'completed', 'failure', 7)], SHA);
  assert.equal(r.state, 'failed');
  assert.equal(r.run.id, 7);
});

test('decideDeployState: ours cancelled but a later run (which carries our commit) succeeded -> deployed', () => {
  const runs = [run(LATER, '2026-12-03T06:10:00Z', 'completed', 'success'), run(SHA, '2026-12-03T06:00:00Z', 'completed', 'cancelled')];
  assert.equal(decideDeployState(runs, SHA).state, 'deployed');
});

test('decideDeployState: ours failed but a later run is building -> building', () => {
  const runs = [run(LATER, '2026-12-03T06:10:00Z', 'queued'), run(SHA, '2026-12-03T06:00:00Z', 'completed', 'failure')];
  assert.equal(decideDeployState(runs, SHA).state, 'building');
});

test('decideDeployState: an OLDER successful run does not count', () => {
  const runs = [run(SHA, '2026-12-03T06:00:00Z', 'completed', 'failure'), run(LATER, '2026-12-03T05:00:00Z', 'completed', 'success')];
  assert.equal(decideDeployState(runs, SHA).state, 'failed');
});

test('decideDeployState: no run for our commit -> none (site deploys some other way)', () => {
  assert.equal(decideDeployState([run(LATER, '2026-12-03T06:00:00Z', 'completed', 'success')], SHA).state, 'none');
  assert.equal(decideDeployState([], SHA).state, 'none');
});

test('explainDeployFailure: the real failures seen on client sites', () => {
  assert.match(explainDeployFailure("fatal: could not read Username for 'https://github.com': No such device or address").reason, /log in to GitHub/);
  assert.match(explainDeployFailure('2026/12/02 04:33:28 Run Command Timeout').reason, /time limit/);
  assert.match(explainDeployFailure("error: cannot lock ref 'refs/remotes/origin/main'").reason, /same time/);
  assert.match(explainDeployFailure('ENOSPC: no space left on device').reason, /disk space/);
  assert.match(explainDeployFailure('Failed to compile.\n./src/app/page.tsx Type error: x').reason, /site's code/);
  const unknown = explainDeployFailure('something else');
  assert.equal(unknown.reason, null);
  assert.match(unknown.hint, /developer/);
});

test('siteDeployMessage: plain wording, what to do, and a parseable reference', () => {
  const ref = { owner: 'motm-websites', repo: 'exportGTM', branch: 'main', sha: SHA };
  const building = siteDeployMessage({ state: 'building' }, ref);
  assert.ok(building.startsWith(BUILDING_MESSAGE));
  assert.match(building, /Nothing to do/);
  const failed = siteDeployMessage({ state: 'failed', reason: "the website's server could not log in to GitHub", hint: 'ask your developer', run: { url: 'https://x/run/1' } }, ref);
  assert.ok(failed.startsWith(FAILED_MESSAGE));
  assert.match(failed, /Reason: .*log in to GitHub/);
  assert.match(failed, /What to do: ask your developer/);
  assert.match(failed, /Deploy log: https:\/\/x\/run\/1/);
  assert.deepEqual(parseDeployRef(failed), { owner: 'motm-websites', repo: 'exportGTM', branch: 'main', sha: 'aaaaaaa' });
  assert.equal(siteDeployMessage({ state: 'none' }, ref), null);
  assert.equal(siteDeployMessage({ state: 'unknown' }, ref), null);
});

test('parseDeployRef: also reads the older Next.js publisher message', () => {
  const msg = "Waiting for the site to rebuild — we'll re-check automatically. Committed src/app/pseo/x/page.tsx to motm-websites/exportGTM@main (43bbe94). The site's own deployment pipeline builds it.";
  assert.deepEqual(parseDeployRef(msg), { owner: 'motm-websites', repo: 'exportGTM', branch: 'main', sha: '43bbe94' });
  assert.equal(parseDeployRef('HTTP 404'), null);
  assert.equal(deployRef({ owner: 'o', repo: 'r', sha: SHA }), '(GitHub: o/r@main, commit aaaaaaa)');
});

function fakeGithub(routes) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    for (const [re, body] of routes) {
      if (re.test(url)) {
        if (body === 403) return { ok: false, status: 403, json: async () => ({}), text: async () => '' };
        return { ok: true, status: 200, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
      }
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  };
  return { fetchImpl, calls };
}

test('getSiteDeployStatus: failed run -> reads the failed job log and explains it', async () => {
  const gh = fakeGithub([
    [/\/commits\/43bbe94$/, { sha: SHA }],
    [/\/actions\/runs\?branch=main/, { workflow_runs: [run(SHA, '2026-12-03T05:43:45Z', 'completed', 'failure', 99)] }],
    [/\/actions\/runs\/99\/jobs/, { jobs: [{ id: 5, conclusion: 'failure' }] }],
    [/\/actions\/jobs\/5\/logs/, "fatal: could not read Username for 'https://github.com': No such device or address"],
  ]);
  const s = await getSiteDeployStatus({ owner: 'o', repo: 'r', sha: '43bbe94', headers: {}, fetchImpl: gh.fetchImpl });
  assert.equal(s.state, 'failed');
  assert.match(s.reason, /log in to GitHub/);
});

test('getSiteDeployStatus: token without Actions access -> unknown, never throws', async () => {
  const gh = fakeGithub([[/\/actions\/runs/, 403]]);
  const s = await getSiteDeployStatus({ owner: 'o', repo: 'r', sha: SHA, headers: {}, fetchImpl: gh.fetchImpl });
  assert.equal(s.state, 'unknown');
  const broken = await getSiteDeployStatus({ owner: 'o', repo: 'r', sha: SHA, headers: {}, fetchImpl: async () => { throw new Error('network down'); } });
  assert.equal(broken.state, 'unknown');
});

test('describeSiteDeploy: builds the message from the connection; null when nothing to say', async () => {
  const target = { method: 'github', encrypted_credentials: 'x', config: { owner: 'o', repo: 'r', branch: 'main' } };
  const deps = { decryptCredential: () => 'tok', getSiteDeployStatus: async () => ({ state: 'building' }) };
  assert.ok((await describeSiteDeploy({ target, sha: SHA, deps })).startsWith(BUILDING_MESSAGE));
  assert.equal(await describeSiteDeploy({ target, sha: SHA, deps: { ...deps, getSiteDeployStatus: async () => ({ state: 'none' }) } }), null);
  assert.equal(await describeSiteDeploy({ target, sha: SHA, deps: { decryptCredential: () => { throw new Error('bad'); } } }), null);
});

test('refreshSiteDeployNote: updates a still-not-live page with what its site deploy is doing', async () => {
  const updates = [];
  const entry = { id: 'e1', project_id: 'p1', generation_error: 'Committed src/app/pseo/x/page.tsx to o/r@main (43bbe94). The site builds it.' };
  const note = await refreshSiteDeployNote(entry, {
    getSourceTarget: async () => ({ method: 'github', config: { owner: 'o', repo: 'r' } }),
    describeSiteDeploy: async ({ target, sha }) => (assert.equal(target.config.repo, 'r'), assert.equal(sha, '43bbe94'), `${FAILED_MESSAGE} Reason: x.`),
    updateEntryFields: async (id, fields, opts) => (updates.push({ id, fields, opts }), { error: null }),
  });
  assert.ok(note.startsWith(FAILED_MESSAGE));
  assert.equal(updates.length, 1);
  assert.equal(updates[0].fields.generation_error, note);
  assert.ok(typeof updates[0].opts.filter === 'function');
  assert.ok(RECHECK_STATUSES.includes('committed'));
});

test('refreshSiteDeployNote: no commit reference -> nothing read, nothing written', async () => {
  let looked = false;
  const note = await refreshSiteDeployNote({ id: 'e1', generation_error: 'HTTP 404' }, { getSourceTarget: async () => ((looked = true), null) });
  assert.equal(note, null);
  assert.equal(looked, false);
});
