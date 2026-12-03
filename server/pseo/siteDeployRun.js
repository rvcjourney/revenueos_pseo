// What the client site's OWN deploy did with a commit we pushed, read from
// GitHub Actions. Many client sites (exportGTM, indiGTM, motsb2b, ...) deploy
// themselves with a "Deploy" workflow on push. When such a deploy fails or is
// still running, the live check alone can only say "timed out, HTTP 404",
// which tells a non-technical user nothing. This reads the workflow run for
// the commit and turns it into a plain message: still building (nothing to
// do), or failed (the reason, and what to do).
//
// Best effort, never throws: a token without Actions access, a site with no
// workflow, or a GitHub hiccup all return { state: 'unknown' | 'none' }, and
// the caller keeps its old message.

import { decryptCredential } from '../lib/credentialsCrypto.js';

const GITHUB_API = 'https://api.github.com';
const LOG = '[pseo:site-deploy]';
const REQUEST_TIMEOUT_MS = 15000;
const MAX_LOG_CHARS = 400000;

// Plain-language messages. The UI matches on these first sentences.
export const BUILDING_MESSAGE = 'The website is still building this page.';
export const FAILED_MESSAGE = "The website's update failed, so this page isn't live yet.";
export const DEPLOYED_NOT_LIVE_MESSAGE = "The website finished updating, but this page isn't showing yet.";

async function getJson(url, { headers, fetchImpl }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { headers, signal: controller.signal });
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, data: await res.json() };
  } finally {
    clearTimeout(timer);
  }
}

async function getText(url, { headers, fetchImpl }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { headers, signal: controller.signal, redirect: 'follow' });
    if (!res.ok) return null;
    const text = await res.text();
    return text.length > MAX_LOG_CHARS ? text.slice(-MAX_LOG_CHARS) : text;
  } finally {
    clearTimeout(timer);
  }
}

// Known deploy failures, in the words a non-technical user needs: what went
// wrong, and what to do. First match wins, so the specific ones come first.
const FAILURE_PATTERNS = [
  {
    test: /could not read Username for 'https:\/\/github\.com'|Authentication failed for 'https:\/\/github\.com|Permission denied \(publickey\)|Repository not found/i,
    reason: "the website's server could not log in to GitHub to download the new page",
    hint: "ask your developer to fix the server's GitHub login for this site. When it's fixed, click Re-publish",
  },
  {
    test: /ENOSPC|no space left on device/i,
    reason: "the website's server is out of disk space",
    hint: 'ask your developer to free up disk space on the server, then click Re-publish',
  },
  {
    test: /JavaScript heap out of memory|Killed\s+(npm|node|next)|exit code 137/i,
    reason: "the website's server ran out of memory while building",
    hint: 'click Re-publish to try again. If it happens again, ask your developer to check the server',
  },
  {
    test: /Run Command Timeout|command timed out|operation was canceled/i,
    reason: "the website's build took longer than its time limit",
    hint: 'click Re-publish to try again. If it keeps happening, ask your developer to raise the deploy time limit',
  },
  {
    test: /cannot lock ref|Another deploy of .* is still running|ENOTEMPTY/i,
    reason: 'two updates of the website ran at the same time',
    hint: 'click Re-publish to try again',
  },
  {
    test: /Failed to compile|Type error:|Build failed|build worker exited|ELIFECYCLE|npm ERR!|npm error/i,
    reason: "the website's build hit an error in the site's code",
    hint: 'ask your developer to look at the deploy log below',
  },
];

export function explainDeployFailure(logText) {
  const text = String(logText || '');
  for (const p of FAILURE_PATTERNS) {
    if (p.test.test(text)) return { reason: p.reason, hint: p.hint };
  }
  return { reason: null, hint: 'ask your developer to look at the deploy log below' };
}

function runSummary(run) {
  return { id: run.id, url: run.html_url, status: run.status, conclusion: run.conclusion, sha: run.head_sha, createdAt: run.created_at, name: run.name };
}

// Pure: given the branch's recent push runs (newest first) and our commit,
// decide what happened to the deploy that carries our commit. A later run on
// the same branch carries our commit too (each deploy pulls the whole
// branch), so if ours was cancelled or failed but a later one succeeded, the
// page is deployed.
export function decideDeployState(runs, sha) {
  const list = Array.isArray(runs) ? runs : [];
  const ours = list.find((r) => r.head_sha === sha);
  if (!ours) return { state: 'none', run: null }; // this commit started no deploy workflow
  const ourTime = Date.parse(ours.created_at);
  const carrying = list.filter((r) => Date.parse(r.created_at) >= ourTime);

  const succeeded = carrying.filter((r) => r.status === 'completed' && r.conclusion === 'success');
  if (succeeded.length) return { state: 'deployed', run: runSummary(succeeded[succeeded.length - 1]) };

  const running = carrying.filter((r) => r.status !== 'completed');
  if (running.length) return { state: 'building', run: runSummary(running[running.length - 1]) };

  const failed = carrying.find((r) => r.status === 'completed' && ['failure', 'timed_out', 'startup_failure'].includes(r.conclusion));
  if (failed) return { state: 'failed', run: runSummary(failed) };
  return { state: 'unknown', run: runSummary(ours) };
}

// { state: 'building' | 'deployed' | 'failed' | 'none' | 'unknown', run?, reason?, hint? }
export async function getSiteDeployStatus({ owner, repo, branch = 'main', sha, headers, fetchImpl = fetch }) {
  if (!owner || !repo || !sha || !headers) return { state: 'unknown' };
  const base = `${GITHUB_API}/repos/${owner}/${repo}`;
  try {
    let fullSha = sha;
    if (sha.length < 40) {
      const commit = await getJson(`${base}/commits/${sha}`, { headers, fetchImpl });
      if (!commit.ok || !commit.data?.sha) return { state: 'unknown' };
      fullSha = commit.data.sha;
    }
    const runs = await getJson(`${base}/actions/runs?branch=${encodeURIComponent(branch)}&event=push&per_page=30`, { headers, fetchImpl });
    if (!runs.ok) {
      console.log(`${LOG} ${owner}/${repo}: can't read Actions runs (HTTP ${runs.status}) — token may lack Actions access`);
      return { state: 'unknown' };
    }
    const decided = decideDeployState(runs.data?.workflow_runs, fullSha);
    if (decided.state !== 'failed') return decided;

    // Why it failed: the failed job's log, matched against known causes.
    let logText = '';
    const jobs = await getJson(`${base}/actions/runs/${decided.run.id}/jobs?per_page=20`, { headers, fetchImpl });
    const failedJob = jobs.ok ? (jobs.data?.jobs || []).find((j) => j.conclusion === 'failure' || j.conclusion === 'timed_out') : null;
    if (failedJob) logText = (await getText(`${base}/actions/jobs/${failedJob.id}/logs`, { headers, fetchImpl })) || '';
    return { ...decided, ...explainDeployFailure(logText) };
  } catch (err) {
    console.log(`${LOG} ${owner}/${repo}: reading the deploy run failed — ${err.message}`);
    return { state: 'unknown' };
  }
}

// A short, machine-readable reference kept at the end of the message, so the
// background re-check can find the commit again without a new DB column.
export function deployRef({ owner, repo, branch = 'main', sha }) {
  return `(GitHub: ${owner}/${repo}@${branch}, commit ${String(sha).slice(0, 7)})`;
}

const DEPLOY_REF_RE = /\(GitHub: ([\w.-]+)\/([\w.-]+)@([\w./-]+), commit ([0-9a-f]{7,40})\)/;
// Older messages from the Next.js publisher: "Committed <file> to owner/repo@branch (sha7)."
const NEXTJS_MESSAGE_RE = / to ([\w.-]+)\/([\w.-]+)@([\w./-]+) \(([0-9a-f]{7,40})\)/;
export function parseDeployRef(message) {
  const m = DEPLOY_REF_RE.exec(message || '') || NEXTJS_MESSAGE_RE.exec(message || '');
  return m ? { owner: m[1], repo: m[2], branch: m[3], sha: m[4] } : null;
}

// The message for a page that isn't confirmed live, from its deploy status,
// or null to keep the caller's own message.
export function siteDeployMessage(status, ref) {
  const tail = ref ? ` ${deployRef(ref)}` : '';
  const log = status?.run?.url ? ` Deploy log: ${status.run.url}` : '';
  switch (status?.state) {
    case 'building':
      return `${BUILDING_MESSAGE} This is normal and can take 10 to 20 minutes. Nothing to do: it will be marked live automatically.${tail}`;
    case 'failed': {
      const reason = status.reason ? ` Reason: ${status.reason}.` : '';
      return `${FAILED_MESSAGE}${reason} What to do: ${status.hint || 'ask your developer to look at the deploy log below'}.${log}${tail}`;
    }
    case 'deployed':
      return `${DEPLOYED_NOT_LIVE_MESSAGE} It is checked again every 10 minutes. If it still isn't live in an hour, click Re-publish.${log}${tail}`;
    default:
      return null;
  }
}

// For a GitHub connection: the plain message for a page committed in `sha`
// that isn't confirmed live, or null (no deploy workflow, no Actions access,
// ...) to keep the caller's own message.
export async function describeSiteDeploy({ target, sha, deps = {} }) {
  const { owner, repo } = target?.config || {};
  const branch = target?.config?.branch || 'main';
  if (!owner || !repo || !sha) return null;
  let token;
  try {
    token = (deps.decryptCredential || decryptCredential)(target.encrypted_credentials);
  } catch {
    return null;
  }
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'pseo-agent' };
  const status = await (deps.getSiteDeployStatus || getSiteDeployStatus)({ owner, repo, branch, sha, headers, fetchImpl: deps.fetchImpl });
  if (status.state !== 'none' && status.state !== 'unknown') console.log(`${LOG} ${owner}/${repo}@${String(sha).slice(0, 7)}: site deploy ${status.state}${status.reason ? ` — ${status.reason}` : ''}${status.run?.url ? ` — ${status.run.url}` : ''}`);
  return siteDeployMessage(status, { owner, repo, branch, sha });
}
