import { supabase } from '../lib/supabase.js';
import { deployViaVpsService } from '../lib/deploy.js';
import { decryptCredential } from '../lib/credentialsCrypto.js';
import { detectHostingProvider } from './hostingDetection.js';

// How a page committed to a client's GitHub repo actually reaches the live
// site, decided BEFORE anything is committed (publishEntry.js,
// publishViaConnectedTargets()). Only used when the project has a GitHub
// (source) connection and NO deployment target (VPS/Vercel/WordPress), which
// is exactly the case where pages used to end "Published — verification
// failed": the commit worked, but nothing rebuilt the site.
//
//   vps-service  the repo is built and served by this app's own VPS deploy
//                service: redeploy it after each commit (one rebuild per page)
//   self-deploy  the live site is on a platform that deploys on push itself
//                (Vercel / Netlify / GitHub Pages): commit only, as before
//   none         nothing we know of deploys the commit: commit anyway (some
//                sites deploy in ways we can't see), and if the page isn't
//                confirmed live, its message says "Not deployed" and how to fix it

const LOG = '[pseo:deploy-path]';

// Same rules vps-deploy-service enforces (server.js SLUG_RE / REPO_RE):
// checked here so a bad value fails with a clear message, not an HTTP 400.
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,60}$/;
export const SELF_DEPLOY_PROVIDERS = { vercel: 'Vercel', netlify: 'Netlify', 'github-pages': 'GitHub Pages' };

// The builder project (pseo_projects row) whose repo this is: its id IS the
// deploy service's slug. Newest first if a repo was ever reused.
async function lookupBuilderProject(repoFullName) {
  const { data, error } = await supabase
    .from('pseo_projects')
    .select('id, app_dir, github_repo, created_at')
    .in('github_repo', [...new Set([repoFullName, repoFullName.toLowerCase()])])
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw new Error(`builder project lookup failed: ${error.message}`);
  return data?.[0] || null;
}

// { slug, appDir, source } when this app's VPS deploy service can rebuild the
// repo, else { slug: null, reason }.
export async function findVpsDeploy({ owner, repo, config = {}, deps = {} }) {
  if (!owner || !repo) return { slug: null, reason: 'the GitHub connection has no owner/repo' };
  const org = process.env.GITHUB_ORG;
  const inOrg = !org || owner.toLowerCase() === org.toLowerCase();

  // Automatic repo -> builder-project mapping: only ever for repos in our own
  // org (where the slug is inferred, not given). A pseo_projects row still wins
  // over any connection-saved slug, exactly as before.
  if (inOrg) {
    const row = await (deps.lookupBuilderProject || lookupBuilderProject)(`${owner}/${repo}`);
    if (row && SLUG_RE.test(row.id)) return { slug: row.id, appDir: row.app_dir || undefined, source: 'pseo_projects' };
  }

  // An explicit deploy slug saved on the connection is a trusted operator
  // declaration that our shared VPS deploy service builds this repo under that
  // slug — honored even for a repo OUTSIDE GITHUB_ORG. That is exactly the
  // RevenueOS landing-page case: the landing sites live in a different GitHub
  // org (revenueos-sites) but are built by the same deploy service, so the
  // integration saves the landing page's own slug (+ appDir) on the connection.
  const saved = typeof config.deploySlug === 'string' ? config.deploySlug.trim() : '';
  if (saved && SLUG_RE.test(saved)) return { slug: saved, appDir: config.deployAppDir || undefined, source: 'connection' };

  if (!inOrg) return { slug: null, reason: `${owner}/${repo} is outside ${org}, the only organisation the VPS deploy service builds, and no deploy slug is saved on the connection` };
  return { slug: null, reason: `no builder project has github_repo = ${owner}/${repo}${saved ? `, and the deploy slug "${saved}" saved on the connection is not valid` : ', and no deploy slug is saved on the connection'}` };
}

function githubApiHeaders(sourceTarget) {
  try {
    const token = decryptCredential(sourceTarget.encrypted_credentials);
    return { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'pseo-agent' };
  } catch {
    return undefined; // hosting detection falls back to its own default
  }
}

export function noDeployPathMessage(repoFullName, { hostedOnOurVps = false } = {}) {
  if (hostedOnOurVps) {
    // The site may still rebuild on its own; liveRecheck.js checks again every 10 minutes.
    return "Waiting for the site to rebuild — we'll re-check automatically.";
  }
  return `Not deployed: nothing we know of deploys ${repoFullName} to the live site after a commit, so this page may not appear. Connect a deploy path: a deployment target (VPS, Vercel or WordPress) under Manage Connections, a link to the site's build on our VPS, or hosting that deploys automatically from GitHub (Vercel, Netlify or GitHub Pages).`;
}

export async function resolveSourceDeployPath({ project, sourceTarget, deps = {} }) {
  const { owner, repo, branch } = sourceTarget?.config || {};
  const repoFullName = `${owner}/${repo}`;

  const vps = await findVpsDeploy({ owner, repo, config: sourceTarget?.config, deps });
  if (vps.slug) {
    console.log(`${LOG} ${repoFullName} -> VPS deploy service slug=${vps.slug}${vps.appDir ? ` appDir=${vps.appDir}` : ''} (from ${vps.source})`);
    return { kind: 'vps-service', repoFullName, slug: vps.slug, appDir: vps.appDir, source: vps.source };
  }

  const detect = deps.detectHosting || detectHostingProvider;
  const hosting = await detect({ owner, repoName: repo, ref: branch || 'main', headers: deps.headers ?? githubApiHeaders(sourceTarget), liveUrl: project?.source_url || null, logId: repoFullName });
  if (SELF_DEPLOY_PROVIDERS[hosting.provider] && hosting.confidence !== 'low') {
    console.log(`${LOG} ${repoFullName} -> deploys itself on ${SELF_DEPLOY_PROVIDERS[hosting.provider]} (${hosting.reason})`);
    return { kind: 'self-deploy', repoFullName, provider: hosting.provider, detail: hosting.reason };
  }

  const hostedOnOurVps = hosting.provider === 'vps' && hosting.confidence !== 'low';
  console.warn(`${LOG} ${repoFullName} -> NO deploy path (${vps.reason}; hosting=${hosting.provider}/${hosting.confidence})`);
  return { kind: 'none', repoFullName, message: noDeployPathMessage(repoFullName, { hostedOnOurVps }), detail: `${vps.reason}; hosting detection: ${hosting.reason}` };
}

// What publishToVerifiedTarget() gets for this path: a rebuild after the
// commit (our VPS), or a "Not deployed" warning (nothing known). Every path
// commits; nothing is blocked.
export function publishPlan(path, deps = {}) {
  return { afterCommit: deployAfterCommit(path, deps), noDeployWarning: path?.kind === 'none' ? path.message : null };
}

// The deploy service answers 409 while that site is already building and 429
// over its rate limit (10/min): both clear up on their own, so wait and retry
// for up to DEPLOY_RETRY_WINDOW_MS before failing the page.
const RETRYABLE_STATUSES = new Set([409, 429]);
export const DEPLOY_RETRY_WINDOW_MS = 5 * 60 * 1000;
export const DEPLOY_RETRY_DELAY_MS = 15 * 1000;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// One site rebuild at a time per site, shared by everyone who needs one.
// The VPS deploy service rebuilds the WHOLE site from the repo each time, so
// pages committed while a rebuild is running only need ONE more rebuild after
// it (it pulls all their commits), not one each:
//   - nothing running: start a rebuild now;
//   - a rebuild running: join the single "next" rebuild, which starts when
//     the running one ends (the running one may have pulled the repo before
//     this caller's commit landed, so it cannot be trusted to include it).
// So 10 pages published together mean 1-2 rebuilds instead of 10, and our
// server stops hammering the deploy service with 409 retries (which also
// used up its shared 10-requests-a-minute limit and failed OTHER sites).
// Keyed by the site's deploy slug, created on first use: every site, new or
// old, gets this with no setup. In-memory and per process, like the commit
// lock (githubSync.js runExclusiveForProject).
const rebuildsBySite = new Map(); // site key -> { current, next }

export function coalesceRebuild(key, run, registry = rebuildsBySite) {
  let state = registry.get(key);
  if (!state) {
    state = { current: null, next: null };
    registry.set(key, state);
  }
  const start = () => {
    const promise = Promise.resolve().then(run);
    state.current = promise;
    promise
      .then(() => {}, () => {})
      .then(() => {
        if (state.current === promise) state.current = null;
        if (!state.current && !state.next && registry.get(key) === state) registry.delete(key);
      });
    return promise;
  };
  if (!state.current) return start();
  if (!state.next) {
    state.next = state.current
      .then(() => {}, () => {})
      .then(() => {
        state.next = null;
        return start();
      });
  }
  return state.next;
}

// The rebuild to run right after a successful commit, or null when the site
// deploys itself. Rebuilds of the same site are merged (coalesceRebuild above).
export function deployAfterCommit(path, deps = {}) {
  if (path?.kind !== 'vps-service') return null;
  const deploy = deps.deploy || deployViaVpsService;
  const sleep = deps.sleep || wait;
  const now = deps.now || Date.now;
  const windowMs = deps.windowMs ?? DEPLOY_RETRY_WINDOW_MS;
  const delayMs = deps.delayMs ?? DEPLOY_RETRY_DELAY_MS;
  const args = { repoFullName: path.repoFullName, slug: path.slug, appDir: path.appDir };
  const rebuild = async () => {
    const started = now();
    for (let attempt = 1; ; attempt++) {
      const result = await deploy(args);
      if (result?.ok || !RETRYABLE_STATUSES.has(result?.status)) return result;
      const waited = now() - started;
      if (waited + delayMs > windowMs) {
        return { ...result, detail: `${result.detail} (still busy after retrying for ${Math.round(waited / 1000)}s)` };
      }
      console.log(`${LOG} ${path.slug}: deploy service busy (HTTP ${result.status}: ${result.detail}) — retrying in ${Math.round(delayMs / 1000)}s (attempt ${attempt + 1})`);
      await sleep(delayMs);
    }
  };
  const coalesce = deps.coalesce || coalesceRebuild;
  return () => coalesce(`vps:${path.slug}`, rebuild);
}
