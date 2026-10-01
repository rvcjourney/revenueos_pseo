// Publishes a PSEO page into a connected Next.js repo as a native route file
// (app/pseo/<slug>/page.tsx or pages/pseo/<slug>.tsx), committed via the
// user's own GitHub token. The site's own CI/CD (Vercel, a VPS pull+build,
// GitHub Actions, ...) deploys it; publishToVerifiedTarget() then live-checks
// the clean public URL this adapter reports — never assumed live here.

import { decryptCredential } from '../../lib/credentialsCrypto.js';
import { runExclusiveForProject } from '../../lib/githubSync.js';
import { commitFilesToRepo } from '../publishPage.js';
import { fetchTree } from '../readSite.js';
import { verifyGithubTarget } from './githubTargetPublisher.js';
import { detectNextjsLayout, generateNextjsPage, slugify } from '../nextjsComponentGenerator.js';

const LOG = '[pseo:publish:nextjs]';

function targetHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': 'landing-page-builder-pseo',
  };
}

function siteOrigin(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

// Same read-only repo/push-access check as the plain GitHub target, plus a
// check that the repo actually has a Next.js app/ or pages/ layout — so a
// non-Next.js repo is rejected at connect time, not on the first publish.
export async function verifyNextjsTarget({ config, token, deps = {} }) {
  const verifyRepo = deps.verifyGithubTarget || verifyGithubTarget;
  const getTree = deps.fetchTree || fetchTree;
  const { owner, repo } = config || {};

  const repoCheck = await verifyRepo({ owner, repo, token });
  if (!repoCheck.ok) return repoCheck;

  const branch = config.branch || repoCheck.defaultBranch;
  const paths = await getTree(owner, repo, branch, targetHeaders(token));
  if (!paths) return { ok: false, error: `Could not read the file tree of ${owner}/${repo}@${branch}` };
  if (!paths.some((p) => /(^|\/)next\.config\.(js|ts|mjs|cjs)$/.test(p))) {
    return { ok: false, error: `${owner}/${repo} does not look like a Next.js project (no next.config.* found)` };
  }
  const layout = detectNextjsLayout(paths);
  if (!layout) {
    return { ok: false, error: `${owner}/${repo} has a next.config but no app/ (with layout/page) or pages/ directory` };
  }

  return { ...repoCheck, detail: `Next.js ${layout.routerType === 'app' ? 'App Router' : 'Pages Router'} at ${layout.baseDir}/` };
}

export async function publishToNextjsTarget({ target, project, entry, content, siteProfile, deps = {} }) {
  const getTree = deps.fetchTree || fetchTree;
  const commit = deps.commitFilesToRepo || commitFilesToRepo;
  const generatePage = deps.generateNextjsPage || generateNextjsPage;
  const { owner, repo } = target.config || {};
  const branch = target.config?.branch || 'main';

  if (!owner || !repo) return { ok: false, provider: 'nextjs', message: 'Next.js target is missing its repository owner/name' };

  let token;
  try {
    token = decryptCredential(target.encrypted_credentials);
  } catch (err) {
    return { ok: false, provider: 'nextjs', message: `Could not decrypt the stored GitHub token: ${err.message}` };
  }
  const headers = targetHeaders(token);

  const paths = await getTree(owner, repo, branch, headers);
  if (!paths) return { ok: false, provider: 'nextjs', message: `Could not read the file tree of ${owner}/${repo}@${branch}` };
  const layout = detectNextjsLayout(paths);
  if (!layout) {
    return { ok: false, provider: 'nextjs', message: `${owner}/${repo} has no Next.js app/ or pages/ directory to publish into` };
  }

  const slug = slugify(entry?.keyword || content?.meta?.title);
  const origin = siteOrigin(target.config?.siteUrl || project?.source_url);
  const { routePath } = generatePage({ layout, slug, content, entry, siteProfile });
  const url = origin ? `${origin}${routePath}` : null;
  const page = generatePage({ layout, slug, content, entry, companyName: project?.company_name, canonicalUrl: url, siteProfile });

  const designFields = Object.entries(page.design || {}).filter(([, v]) => v).map(([k]) => k);
  console.log(`${LOG} ${owner}/${repo}@${branch} — ${layout.routerType} router, writing ${page.filePath} — design fields: ${designFields.join(', ') || 'none'}`);

  let commitSha;
  try {
    commitSha = await runExclusiveForProject(`external-target:${owner}/${repo}`, () =>
      commit(owner, repo, branch, [{ path: page.filePath, content: page.code }], `PSEO: publish ${routePath}`, headers)
    );
  } catch (err) {
    console.error(`${LOG} commit failed:`, err.message);
    return { ok: false, provider: 'nextjs', message: `Committing ${page.filePath} to ${owner}/${repo} failed: ${err.message}` };
  }

  console.log(`${LOG} committed ${commitSha} — expected live at ${url || '(unknown site URL)'}`);
  return {
    ok: true,
    provider: 'nextjs',
    commitSha,
    filePath: page.filePath,
    routePath,
    url,
    design: page.design || null,
    message: `Committed ${page.filePath} to ${owner}/${repo}@${branch} (${commitSha.slice(0, 7)}). The site's own deployment pipeline builds it; live status is confirmed independently.`,
  };
}
