import { decryptCredential } from '../../lib/credentialsCrypto.js';
import { slugifyForFile } from '../staticPageRenderer.js';

// Deployment adapter — Vercel ("Final Stage: Deployment Integration").
// Lives in server/pseo/publishers/ alongside githubTargetPublisher.js — the
// exact extension point publishTargets.js's own comment already anticipated
// ("Adding WordPress/Vercel/Netlify/etc. later means adding one more case
// [there] plus one more file under publishers/"). Wired through
// publishTargets.js's small method registry; never imported directly by
// pseoRoutes.js/publishEntry.js.
//
// Two deploy() paths, verified live against Vercel's current REST API docs
// (not from memory):
//
// 1. REAL deployment — used whenever `target.config.gitCommit` is present
//    (set by publishEntry.js's publishToDeploymentTarget() after it commits
//    a page via the project's separately-connected 'github' SOURCE target —
//    "GitHub source and Vercel deployment as two separate connections").
//    POST /v13/deployments with `gitSource: { type:'github', org, repo,
//    ref, sha }` deploys the EXACT commit Vercel builds fresh from git — no
//    file-tree upload, no risk of clobbering unrelated files. This is safer
//    AND simpler than fetching+resubmitting a full file tree: Vercel's own
//    file-listing endpoint (GET /v6/deployments/{id}/files) only returns
//    data for deployments that were THEMSELVES created via direct file
//    upload — it does not work for git-linked deployments, which is the
//    realistic case here, so a "merge the current tree and re-upload"
//    approach was considered and rejected as not actually implementable
//    correctly for a git-linked project. The resulting deployment is then
//    polled by its OWN specific ID (GET /v13/deployments/{idOrUrl}), never
//    "whatever's latest" — fixes a real correctness gap in the fallback
//    path below, where a concurrent unrelated deployment could be mistaken
//    for this one.
//
// 2. FALLBACK — used when no git commit info is available (no separately-
//    connected source target, e.g. the user manages their own git push
//    outside this app). Optionally triggers a configured Vercel Deploy Hook
//    (a purpose-built "redeploy from current git HEAD" mechanism that never
//    uploads files itself), then polls "whatever Vercel's latest deployment
//    is" — imprecise but honest about what it can know without git
//    coordinates; this is the ORIGINAL implementation, kept intact.

const VERCEL_API = 'https://api.vercel.com';
const POLL_INTERVAL_MS = 5000;
const POLL_TIMEOUT_MS = 90000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function authHeaders(token) {
  return { Authorization: `Bearer ${token}` };
}

function withTeamQuery(params, config) {
  const q = new URLSearchParams(params);
  if (config?.teamId) q.set('teamId', config.teamId);
  return q.toString();
}

// Read-only — GET the project confirms the token can see it, without
// deploying or changing anything (same "GET the resource, check it back"
// convention as githubTargetPublisher.js's verifyGithubTarget()). Never
// logs the token itself. `projectName` is captured so
// saveAndVerifyPublishTarget() (publishTargets.js) can merge it into
// config — POST /v13/deployments' schema requires a `name` field even
// though `project` (the id) is what actually takes precedence.
export async function verifyVercelTarget({ config, token, fetchImpl = fetch }) {
  const projectId = config?.projectId;
  if (!projectId) return { ok: false, error: 'A Vercel project ID (or name) is required' };
  if (!token) return { ok: false, error: 'A Vercel API token is required' };

  let res;
  try {
    res = await fetchImpl(`${VERCEL_API}/v9/projects/${encodeURIComponent(projectId)}?${withTeamQuery({}, config)}`, {
      headers: authHeaders(token),
    });
  } catch (err) {
    return { ok: false, error: `Could not reach Vercel: ${err.message}` };
  }

  if (res.status === 401 || res.status === 403) {
    return { ok: false, error: 'Vercel rejected this token — it may be invalid, expired, or lack access to this project' };
  }
  if (res.status === 404) {
    return { ok: false, error: `Vercel project "${projectId}" was not found, or this token/team does not have access to it` };
  }
  if (!res.ok) return { ok: false, error: `Vercel API error: HTTP ${res.status}` };

  const data = await res.json();
  return { ok: true, projectName: data.name, framework: data.framework || null, linkedRepo: data.link?.repo || null };
}

// ---- fallback path (unchanged from the original implementation) ----

// Polls the project's most recent deployment until it's READY (or errors
// out / times out). Injectable (`fetchImpl`) purely for testing. Never
// throws.
async function pollLatestDeployment({ config, token, fetchImpl }) {
  const start = Date.now();
  let delay = POLL_INTERVAL_MS;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    let res;
    try {
      res = await fetchImpl(`${VERCEL_API}/v6/deployments?${withTeamQuery({ projectId: config.projectId, limit: '1' }, config)}`, {
        headers: authHeaders(token),
      });
    } catch (err) {
      return { ok: false, error: `Could not reach Vercel while polling deployment status: ${err.message}` };
    }
    if (!res.ok) return { ok: false, error: `Vercel API error while polling deployments: HTTP ${res.status}` };

    const data = await res.json();
    const latest = data?.deployments?.[0];
    if (latest) {
      if (latest.readyState === 'READY') {
        return { ok: true, deploymentId: latest.uid, url: latest.url ? `https://${latest.url}` : null };
      }
      if (latest.readyState === 'ERROR' || latest.readyState === 'CANCELED') {
        return { ok: false, error: `Vercel deployment ${latest.uid} ended in state "${latest.readyState}"` };
      }
    }

    const elapsed = Date.now() - start;
    if (elapsed >= POLL_TIMEOUT_MS) {
      return { ok: false, error: `Timed out after ${Math.round(POLL_TIMEOUT_MS / 1000)}s waiting for a Vercel deployment to become ready` };
    }
    await sleep(Math.min(delay, POLL_TIMEOUT_MS - elapsed));
  }
}

async function deployViaFallback({ config, token, fetchImpl, pollImpl }) {
  const LOG = '[pseo:publish:vercel-target]';
  if (config.deployHookUrl) {
    console.log(`${LOG} triggering configured Vercel Deploy Hook`);
    try {
      const hookRes = await fetchImpl(config.deployHookUrl, { method: 'POST' });
      if (!hookRes.ok) {
        return { ok: false, error: `Deploy Hook returned HTTP ${hookRes.status}` };
      }
    } catch (err) {
      return { ok: false, error: `Could not reach the configured Deploy Hook: ${err.message}` };
    }
  } else {
    console.log(`${LOG} no source commit and no Deploy Hook configured — assuming Vercel's own GitHub integration already triggered a deployment from the latest push`);
  }

  const result = await pollImpl({ config, token, fetchImpl });
  if (!result.ok) return result;
  return {
    ok: true,
    deploymentId: result.deploymentId,
    url: result.url,
    message: config.deployHookUrl
      ? 'Deploy Hook triggered and the resulting Vercel deployment is READY.'
      : "No Deploy Hook configured — found Vercel's most recent deployment already READY (assumed triggered by a prior git push).",
  };
}

// ---- real deployment path (POST /v13/deployments with gitSource) ----

// Creates a new deployment from an exact commit. `name` is required by
// Vercel's schema even though `project` overrides it — falls back to the
// projectId itself if no `projectName` was captured at verify/save time.
async function createDeploymentFromCommit({ config, token, gitCommit, fetchImpl }) {
  const body = {
    name: config.projectName || config.projectId,
    project: config.projectId,
    target: 'production',
    gitSource: { type: 'github', org: gitCommit.owner, repo: gitCommit.repo, ref: gitCommit.branch, sha: gitCommit.sha },
  };

  let res;
  try {
    res = await fetchImpl(`${VERCEL_API}/v13/deployments?${withTeamQuery({}, config)}`, {
      method: 'POST',
      headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (err) {
    return { ok: false, error: `Could not reach Vercel to create a deployment: ${err.message}` };
  }
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errBody = await res.json();
      if (errBody?.error?.message) detail = errBody.error.message;
    } catch {
      // non-JSON error body — the bare status is all we have
    }
    return { ok: false, error: `Vercel rejected the deployment request: ${detail}` };
  }

  const data = await res.json();
  return { ok: true, deploymentId: data.id, readyState: data.readyState, url: data.url ? `https://${data.url}` : null, alias: data.alias };
}

// Polls ONE SPECIFIC deployment (by the id the create call just returned)
// until READY/ERROR/CANCELED or timeout — never "latest," which is what
// makes this correct even if something else deploys concurrently.
async function pollDeploymentById({ deploymentId, config, token, fetchImpl }) {
  const start = Date.now();
  let delay = POLL_INTERVAL_MS;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    let res;
    try {
      res = await fetchImpl(`${VERCEL_API}/v13/deployments/${encodeURIComponent(deploymentId)}?${withTeamQuery({}, config)}`, {
        headers: authHeaders(token),
      });
    } catch (err) {
      return { ok: false, error: `Could not reach Vercel while polling deployment ${deploymentId}: ${err.message}` };
    }
    if (!res.ok) return { ok: false, error: `Vercel API error while polling deployment ${deploymentId}: HTTP ${res.status}` };

    const data = await res.json();
    if (data.readyState === 'READY') {
      const alias = Array.isArray(data.alias) && data.alias.length ? `https://${data.alias[0]}` : null;
      return { ok: true, url: alias || (data.url ? `https://${data.url}` : null) };
    }
    if (data.readyState === 'ERROR' || data.readyState === 'CANCELED') {
      return { ok: false, error: `Vercel deployment ${deploymentId} ended in state "${data.readyState}"` };
    }

    const elapsed = Date.now() - start;
    if (elapsed >= POLL_TIMEOUT_MS) {
      return { ok: false, error: `Timed out after ${Math.round(POLL_TIMEOUT_MS / 1000)}s waiting for deployment ${deploymentId} to become ready` };
    }
    await sleep(Math.min(delay, POLL_TIMEOUT_MS - elapsed));
  }
}

async function deployViaGitCommit({ config, token, gitCommit, fetchImpl, pollByIdImpl }) {
  if (!gitCommit.owner || !gitCommit.repo || !gitCommit.sha) {
    return { ok: false, error: 'Incomplete git commit information (owner/repo/sha) — cannot create a real deployment from it' };
  }
  const created = await createDeploymentFromCommit({ config, token, gitCommit, fetchImpl });
  if (!created.ok) return created;

  if (created.readyState === 'READY') {
    return { ok: true, deploymentId: created.deploymentId, url: created.url, message: `Deployed commit ${gitCommit.sha.slice(0, 7)} — already READY.` };
  }

  const polled = await pollByIdImpl({ deploymentId: created.deploymentId, config, token, fetchImpl });
  if (!polled.ok) return polled;
  return { ok: true, deploymentId: created.deploymentId, url: polled.url || created.url, message: `Deployed commit ${gitCommit.sha.slice(0, 7)} — READY.` };
}

// Never throws — same "describe what happened, don't crash the caller"
// convention as every other external-network PSEO module (liveCheck.js/
// competitorResearch.js/hostingDetection.js). `config.pageUrlTemplate`
// (optional, e.g. "https://mysite.com/insights/{slug}") lets the caller know
// THIS entry's exact expected URL for the later live-check step — without
// it, `url` falls back to the deployment's own URL, which is honestly
// correct (it IS the live deployment) but not specific to this one page; the
// live-check step downstream will then correctly fail to confirm THIS page's
// content there rather than falsely reporting it live, which is the safe
// outcome either way.
export async function deployToVercelTarget({ target, entry, fetchImpl = fetch, pollImpl = pollLatestDeployment, pollByIdImpl = pollDeploymentById }) {
  const config = target.config || {};
  const token = decryptCredential(target.encrypted_credentials);

  const result =
    config.gitCommit && config.gitCommit.sha
      ? await deployViaGitCommit({ config, token, gitCommit: config.gitCommit, fetchImpl, pollByIdImpl })
      : await deployViaFallback({ config, token, fetchImpl, pollImpl });

  if (!result.ok) {
    return { success: false, provider: 'vercel', deploymentId: null, url: null, message: result.error };
  }

  const slug = slugifyForFile(entry?.keyword || '');
  const pageUrl = config.pageUrlTemplate ? config.pageUrlTemplate.replace('{slug}', slug) : result.url;

  return {
    success: true,
    provider: 'vercel',
    deploymentId: result.deploymentId,
    url: pageUrl,
    filePath: null,
    message: result.message,
  };
}
