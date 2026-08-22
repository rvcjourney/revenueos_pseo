import { decryptCredential } from '../../lib/credentialsCrypto.js';
import { slugifyForFile, renderContentBodyHtml } from '../staticPageRenderer.js';

// Deployment adapter — WordPress ("Final Stage: Deployment Integration").
// Lives in server/pseo/publishers/, same registry extension point as
// vercelAdapter.js/vpsAdapter.js.
//
// Unlike Vercel/VPS, this is the "the deployment provider API performs
// deployment directly" case: WordPress's own REST API (built into WP core
// since 5.6, authenticated with an Application Password — WP's own
// generated per-account credential, distinct from the account's real login
// password) both PUBLISHES and DEPLOYS the page in one call. There is no
// separate git/commit step and no separate build/host to trigger.
//
// Reuses renderContentBodyHtml()/slugifyForFile() (staticPageRenderer.js) —
// the exact same content->HTML assembly the GitHub external-target
// publisher's static-file fallback already uses — rather than a third,
// hand-copied HTML builder.

function authHeader(username, applicationPassword) {
  const basic = Buffer.from(`${username}:${applicationPassword}`).toString('base64');
  return { Authorization: `Basic ${basic}` };
}

function apiBase(siteUrl) {
  return `${String(siteUrl).replace(/\/+$/, '')}/wp-json/wp/v2`;
}

// Read-only — GET /users/me confirms the site really is a WordPress REST
// API, the Application Password authenticates, and reports which role the
// account has, so a token that can log in but can't actually publish is
// still correctly rejected here rather than only failing later at deploy
// time. Never creates or modifies anything.
export async function verifyWordpressTarget({ config, token, fetchImpl = fetch }) {
  const siteUrl = config?.siteUrl;
  const username = config?.username;
  if (!siteUrl) return { ok: false, error: 'A WordPress site URL is required' };
  if (!username) return { ok: false, error: 'A WordPress username is required' };
  if (!token) return { ok: false, error: 'A WordPress application password is required' };

  let parsed;
  try {
    parsed = new URL(siteUrl);
  } catch {
    return { ok: false, error: 'siteUrl is not a valid URL' };
  }

  let res;
  try {
    res = await fetchImpl(`${apiBase(siteUrl)}/users/me?context=edit`, { headers: authHeader(username, token) });
  } catch (err) {
    return { ok: false, error: `Could not reach ${parsed.hostname}: ${err.message}` };
  }
  if (res.status === 401) return { ok: false, error: 'WordPress rejected this username/application password' };
  if (res.status === 404) {
    return { ok: false, error: `${parsed.hostname} does not expose the WordPress REST API at /wp-json/wp/v2 (is this actually a WordPress site?)` };
  }
  if (!res.ok) return { ok: false, error: `WordPress API error: HTTP ${res.status}` };

  const data = await res.json();
  const roles = Array.isArray(data.roles) ? data.roles : [];
  const canPublish = roles.length ? roles.some((r) => ['administrator', 'editor', 'author'].includes(r)) : true;
  if (!canPublish) {
    return { ok: false, error: `This WordPress account (roles: ${roles.join(', ') || 'none'}) does not appear to have permission to publish posts` };
  }

  return { ok: true, wpUserId: data.id, username: data.slug || username, roles };
}

// Idempotent — looks up an existing post by slug first (GET ?slug=) and
// updates it in place on a republish rather than creating a duplicate, same
// "replace in place" convention as this codebase's other idempotent
// publishers (publishPage.js's injectPostIntoPostsArray()/
// insertOrReplaceRoute()). Never throws — degrades to
// { success: false, ... } on any failure, same convention as every other
// adapter here.
export async function deployToWordpressTarget({ target, entry, content, fetchImpl = fetch }) {
  const config = target.config || {};
  const password = decryptCredential(target.encrypted_credentials);
  const LOG = '[pseo:publish:wordpress-target]';
  const { siteUrl, username } = config;
  if (!siteUrl || !username) {
    return { success: false, provider: 'wordpress', deploymentId: null, url: null, message: 'Missing siteUrl/username configuration' };
  }

  const slug = slugifyForFile(entry?.keyword || content?.meta?.title || 'page');
  const title = content?.meta?.title || entry?.keyword || 'Untitled';
  const bodyHtml = renderContentBodyHtml(content || {});
  const headers = { ...authHeader(username, password), 'Content-Type': 'application/json' };

  let existingId = null;
  try {
    const lookupRes = await fetchImpl(`${apiBase(siteUrl)}/posts?slug=${encodeURIComponent(slug)}&status=any&context=edit`, { headers });
    if (lookupRes.ok) {
      const existing = await lookupRes.json();
      if (Array.isArray(existing) && existing.length) existingId = existing[0].id;
    }
  } catch (err) {
    console.warn(`${LOG} lookup-by-slug failed (continuing as a new post) — ${err.message}`);
  }

  const payload = { title, slug, content: bodyHtml, status: 'publish' };
  // WordPress's REST API uses POST for BOTH create (/posts) and update
  // (/posts/{id}) — there is no separate PUT verb in its contract.
  const requestUrl = existingId ? `${apiBase(siteUrl)}/posts/${existingId}` : `${apiBase(siteUrl)}/posts`;
  console.log(`${LOG} ${existingId ? 'updating' : 'creating'} post — slug=${slug} site=${siteUrl}`);

  let res;
  try {
    res = await fetchImpl(requestUrl, { method: 'POST', headers, body: JSON.stringify(payload) });
  } catch (err) {
    return { success: false, provider: 'wordpress', deploymentId: null, url: null, message: `Could not reach ${siteUrl}: ${err.message}` };
  }
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errBody = await res.json();
      if (errBody?.message) detail = errBody.message;
    } catch {
      // non-JSON error body — the bare status is all we have
    }
    return { success: false, provider: 'wordpress', deploymentId: null, url: null, message: `WordPress rejected the publish request: ${detail}` };
  }

  const data = await res.json();
  return {
    success: true,
    provider: 'wordpress',
    deploymentId: data.id ?? null,
    url: data.link || null,
    filePath: null,
    message: existingId ? 'Updated the existing WordPress post.' : 'Created a new WordPress post.',
  };
}
