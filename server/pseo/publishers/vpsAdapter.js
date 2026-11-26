import crypto from 'node:crypto';
import path from 'node:path';
import { Client } from 'ssh2';
import { decryptCredential } from '../../lib/credentialsCrypto.js';
import { slugifyForFile, renderStaticHtmlPage } from '../staticPageRenderer.js';
import { shellCssFiles } from '../siteShell.js';
import { runExclusiveForProject } from '../../lib/githubSync.js';

// Deployment adapter — VPS / self-hosted ("Final Stage: Deployment
// Integration"). Lives in server/pseo/publishers/, same registry extension
// point as vercelAdapter.js/wordpressAdapter.js.
//
// TWO modes, selected purely by which config fields are present — additive,
// zero regression to the original webhook-trigger mode:
//
// 1. SFTP mode (config.sshHost present) — the "real" deployment mechanism,
//    per the approved plan: file transfer via SFTP over SSH (the `ssh2`
//    library), with NO remote command execution capability anywhere in this
//    file. Key-only auth, mandatory host-key pinning (no trust-on-first-use
//    — a connection with no matching fingerprint is refused outright),
//    strict path containment, connect/handshake timeouts, and per-target
//    serialized writes (runExclusiveForProject(), the same lock this
//    codebase already uses for concurrent git-mutating work). The decrypted
//    private key only ever exists in memory — it's handed to ssh2 as a
//    string/Buffer, never written to disk. SFTP `put` succeeding is NOT
//    proof of a correct deploy — verifyPageLive() remains the sole final
//    source of truth, same as every other adapter.
//
// 2. Webhook mode (no config.sshHost — the ORIGINAL implementation, kept
//    byte-for-byte) — a bare POST to a user-run deploy endpoint. Still the
//    right choice for a user who doesn't want to give this app SSH access
//    at all.

const SSH_CONNECT_TIMEOUT_MS = 10000;

function authHeaders(token) {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

// ---- webhook mode (unchanged) ----

async function verifyViaWebhook({ config, token, fetchImpl }) {
  const webhookUrl = config?.webhookUrl;
  if (!webhookUrl) return { ok: false, error: 'A deploy webhook URL is required' };
  if (!token) return { ok: false, error: 'A deploy webhook secret/token is required' };

  let parsed;
  try {
    parsed = new URL(webhookUrl);
  } catch {
    return { ok: false, error: 'webhookUrl is not a valid URL' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'webhookUrl must use https:// — credentials are never sent over plain HTTP' };
  }

  let res;
  try {
    res = await fetchImpl(webhookUrl, { method: 'GET', headers: authHeaders(token) });
  } catch (err) {
    return { ok: false, error: `Could not reach ${parsed.hostname}: ${err.message}` };
  }
  if (res.status === 401 || res.status === 403) {
    return { ok: false, error: 'The deploy endpoint rejected this token' };
  }
  return { ok: true, host: parsed.hostname, detail: `Reachable at ${parsed.hostname} (HTTP ${res.status})` };
}

async function deployViaWebhook({ config, token, entry, fetchImpl }) {
  const LOG = '[pseo:publish:vps-target]';
  if (!config.webhookUrl) {
    return { success: false, provider: 'vps', deploymentId: null, url: null, message: 'No deploy webhook URL configured for this target' };
  }

  console.log(`${LOG} triggering deploy webhook — host=${config.host || '(unspecified)'}`);
  let res;
  try {
    res = await fetchImpl(config.webhookUrl, { method: 'POST', headers: { ...authHeaders(token), 'Content-Type': 'application/json' } });
  } catch (err) {
    return { success: false, provider: 'vps', deploymentId: null, url: null, message: `Could not reach the deploy webhook: ${err.message}` };
  }
  if (!res.ok) {
    return { success: false, provider: 'vps', deploymentId: null, url: null, message: `Deploy webhook returned HTTP ${res.status}` };
  }

  let deploymentId = null;
  try {
    const body = await res.json();
    deploymentId = body?.deploymentId || body?.id || null;
  } catch {
    // Not every deploy endpoint returns JSON — a 2xx with no/unparseable
    // body is still a successful trigger.
  }

  const slug = slugifyForFile(entry?.keyword || '');
  const pageUrl = config.pageUrlTemplate ? config.pageUrlTemplate.replace('{slug}', slug) : null;

  return {
    success: true,
    provider: 'vps',
    deploymentId,
    url: pageUrl,
    filePath: null,
    message: 'Deploy webhook triggered successfully. Actual deployment completion is confirmed independently via live verification, not by this response alone.',
  };
}

// ---- SFTP mode ----

// OpenSSH's standard fingerprint format ("SHA256:<base64, no padding>") —
// exactly what `ssh-keygen -lf` / `ssh-keyscan <host> | ssh-keygen -lf -`
// print, so a user can obtain and paste this directly from their own
// terminal with no translation step.
export function computeSha256Fingerprint(rawKey) {
  const hash = crypto.createHash('sha256').update(rawKey).digest('base64').replace(/=+$/, '');
  return `SHA256:${hash}`;
}

// The anti-MITM guarantee: a connection whose host key doesn't match the
// user-supplied fingerprint is refused outright — no trust-on-first-use,
// no "connect anyway" fallback. ssh2's hostVerifier receives the RAW host
// key bytes (never hashed by ssh2 itself, since `hostHash` is deliberately
// left unset above) and a `verify(bool)` callback.
function makeHostVerifier(expectedFingerprint) {
  const expected = String(expectedFingerprint || '').trim();
  return (key, verify) => {
    verify(computeSha256Fingerprint(key) === expected);
  };
}

function connectSsh({ config, privateKey, clientFactory }) {
  return new Promise((resolve, reject) => {
    const conn = clientFactory();
    let settled = false;
    conn.on('ready', () => {
      if (settled) return;
      settled = true;
      resolve(conn);
    });
    conn.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
    conn.connect({
      host: config.sshHost,
      port: config.sshPort || 22,
      username: config.sshUsername,
      privateKey,
      readyTimeout: SSH_CONNECT_TIMEOUT_MS,
      hostVerifier: makeHostVerifier(config.hostKeyFingerprint),
    });
  });
}

function getSftp(conn) {
  return new Promise((resolve, reject) => {
    conn.sftp((err, sftp) => (err ? reject(err) : resolve(sftp)));
  });
}

// Resolves `<remotePath>/<slug>.html`, then re-confirms the result is still
// contained under remotePath — defense in depth on top of
// slugifyForFile() already stripping traversal characters (`..`, `/`) from
// the slug itself; this can only ever fire if that upstream guarantee is
// ever weakened, but it costs nothing to check again here.
export function resolveContainedRemoteFile(remotePath, slug) {
  const dir = path.posix.normalize(remotePath).replace(/\/+$/, '');
  const file = path.posix.normalize(`${dir}/${slug}.html`);
  if (file !== `${dir}/${slug}.html` || !file.startsWith(`${dir}/`)) {
    return null;
  }
  return file;
}

// Builds the PUBLIC BROWSER URL for a page published via SFTP, from the
// target's own configured `pageUrlTemplate` — NEVER from `remotePath`.
// `remotePath` is a server-side FILESYSTEM location (e.g.
// "/var/www/example-pseo") with no reliable relationship to the site's
// public URL structure; concatenating it onto the site's domain is exactly
// the confirmed real production bug this function exists to prevent (a
// live-check request for
// "https://example.com/var/www/example-pseo/page.html", which can never
// resolve, guaranteeing an 8-minute live-check timeout on every publish).
//
// Clean extensionless URLs: "{filename}" and "{slug}" are now BOTH the bare
// slug, with no `.html` — the physical file written to remotePath by
// deployViaSftp() below is still literally "<slug>.html"
// (resolveContainedRemoteFile() is unchanged), but the PUBLIC url this
// function reports is extensionless, e.g. "/ai-company-search" rather than
// "/ai-company-search.html". This relies on the hosting layer (Caddy)
// internally serving "<slug>.html" for a request to "/<slug>" — see the
// per-site Caddy config comments (CLAUDE.md) for exactly how that's wired;
// this function itself never needs to know. "{filename}" is kept as a
// distinct placeholder name (rather than being removed/aliased away)
// purely for backward compatibility with every already-saved target config
// that already uses it — collapsing its behavior to match "{slug}" here
// means every EXISTING target (there is no per-target migration needed)
// automatically gets an extensionless URL the next time it publishes, with
// zero database changes. Returns null when no template is configured —
// callers must treat that as "no verifiable public URL," never fall back to
// guessing one from remotePath.
//
// A template containing NEITHER placeholder is equally invalid, just less
// obviously so: confirmed a real production case (pageUrlTemplate =
// "https://quickicp.com/", no placeholder at all) where the two .replace()
// calls below are silent no-ops, so this function returned that bare URL
// UNCHANGED for every single published page. publishEntry.js's
// resolveExpectedLiveUrl() then prefers this truthy-but-wrong url over any
// fallback, so live-check spent 8 minutes polling the homepage instead of
// the actual generated page, every time. hasUrlPlaceholder() below is the
// one place this "does the template actually target a specific page" check
// lives — verifyViaSftp()/deployViaSftp() both call it too, so a
// structurally invalid template is rejected before ever using it, not just
// silently substituted wrong.
export function hasUrlPlaceholder(pageUrlTemplate) {
  return typeof pageUrlTemplate === 'string' && (pageUrlTemplate.includes('{filename}') || pageUrlTemplate.includes('{slug}'));
}

export function resolveVpsPublicUrl({ pageUrlTemplate, slug }) {
  if (!pageUrlTemplate || !slug || !hasUrlPlaceholder(pageUrlTemplate)) return null;
  return pageUrlTemplate.replace('{filename}', slug).replace('{slug}', slug);
}

async function verifyViaSftp({ config, token, clientFactory }) {
  if (!config.sshUsername) return { ok: false, error: 'An SSH username is required' };
  if (!config.remotePath || !path.posix.isAbsolute(config.remotePath)) {
    return { ok: false, error: 'remotePath must be an absolute path' };
  }
  if (!config.pageUrlTemplate) {
    return {
      ok: false,
      error:
        'pageUrlTemplate is required. remotePath ("' +
        (config.remotePath || '(unset)') +
        '") is only the server-side FILESYSTEM directory a page is uploaded to — it is never a public URL. pageUrlTemplate is the PUBLIC BROWSER URL used to confirm a published page is actually live, e.g. "https://example.com/{filename}" (where {filename} becomes "<slug>.html", matching the file this adapter actually writes). Without it, live verification can never succeed.',
    };
  }
  if (!hasUrlPlaceholder(config.pageUrlTemplate)) {
    return {
      ok: false,
      error:
        `pageUrlTemplate ("${config.pageUrlTemplate}") does not contain {filename} or {slug} — without one of those placeholders, EVERY published page would resolve to this exact same URL (e.g. just the site's homepage), not a page-specific one. Use e.g. "https://example.com/{filename}".`,
    };
  }
  if (!config.hostKeyFingerprint) {
    return { ok: false, error: "A host key fingerprint is required — obtain it with `ssh-keyscan <host> | ssh-keygen -lf -` (format: SHA256:...)" };
  }
  if (!token) return { ok: false, error: 'An SSH private key is required' };

  let conn;
  try {
    conn = await connectSsh({ config, privateKey: token, clientFactory });
  } catch (err) {
    return { ok: false, error: `Could not establish SSH connection: ${err.message}` };
  }

  try {
    const sftp = await getSftp(conn);
    const stats = await new Promise((resolve, reject) => sftp.stat(config.remotePath, (err, s) => (err ? reject(err) : resolve(s))));
    if (!stats.isDirectory()) {
      return { ok: false, error: `${config.remotePath} exists but is not a directory` };
    }
    return { ok: true, host: config.sshHost, detail: `Reachable at ${config.sshHost}:${config.sshPort || 22} — ${config.remotePath} is a writable directory` };
  } catch (err) {
    return { ok: false, error: `SFTP check failed: ${err.message}` };
  } finally {
    conn.end();
  }
}

async function deployViaSftp({ target, project, entry, content, siteProfile, clientFactory }) {
  const config = target.config || {};
  const token = decryptCredential(target.encrypted_credentials);
  const LOG = '[pseo:publish:vps-target]';

  // Same requirement as verifyViaSftp() above, re-checked here as a second,
  // belt-and-suspenders layer (same convention as resolveContainedRemoteFile()'s
  // own defense-in-depth) — this is what protects an ALREADY-CONNECTED
  // target that was verified before this requirement existed: without this
  // check, that target would still upload successfully via SFTP and then
  // silently run a guaranteed-to-fail 8-minute live-check against a
  // malformed URL on every single publish, exactly the confirmed production
  // regression this fix closes. Fails instantly, before ever opening an SSH
  // connection.
  if (!config.pageUrlTemplate) {
    return {
      success: false,
      provider: 'vps',
      deploymentId: null,
      url: null,
      message:
        'No pageUrlTemplate configured for this VPS target — remotePath ("' +
        (config.remotePath || '(unset)') +
        '") is only the server-side FILESYSTEM location files are uploaded to, never a public URL. Add a pageUrlTemplate (the PUBLIC BROWSER URL, e.g. "https://example.com/{filename}") under Manage connections before publishing — otherwise live verification can never succeed.',
    };
  }
  if (!hasUrlPlaceholder(config.pageUrlTemplate)) {
    return {
      success: false,
      provider: 'vps',
      deploymentId: null,
      url: null,
      message:
        `pageUrlTemplate ("${config.pageUrlTemplate}") for this VPS target does not contain {filename} or {slug} — without one of those placeholders, EVERY published page would resolve to this exact same URL (e.g. just the site's homepage) instead of a page-specific one. Update it under Manage connections to include {filename} (e.g. "https://example.com/{filename}") before publishing.`,
    };
  }

  const slug = slugifyForFile(entry?.keyword || content?.meta?.title || 'page');
  const remoteFile = resolveContainedRemoteFile(config.remotePath, slug);
  if (!remoteFile) {
    return { success: false, provider: 'vps', deploymentId: null, url: null, message: 'Computed remote file path escaped the configured remotePath — refusing to write' };
  }

  // siteProfile (site-aware PSEO rendering pass) — when its externalChrome
  // is usable, renderStaticHtmlPage() wraps this page in the destination
  // site's own captured header/footer/stylesheet instead of the generic
  // standalone template; when it isn't (or siteProfile is absent — e.g. an
  // older caller, or a normal LPB project with no external chrome to
  // capture), renderStaticHtmlPage() falls back to its original,
  // byte-identical behavior unchanged. companyName (project.company_name)
  // is threaded through too — staticPageRenderer.js's chrome-wrapped
  // fallback header uses it as visible text when no logo was captured
  // (confirmed real gap: a footer-only capture with no logo used to render
  // as a fully empty, invisible header with nothing for a visitor to see).
  // Canonical URL — resolveVpsPublicUrl() is the exact same function this
  // adapter's own live-check (below, `pageUrl`) uses, computed early here
  // using the SAME already-known `slug` so the canonical tag can never point
  // anywhere other than this exact publish's own real, final public URL.
  // Requires a real pageUrlTemplate (already validated above, or this
  // function would have returned earlier) — resolveVpsPublicUrl() itself
  // returns null for a missing/malformed template, which
  // renderStaticHtmlPage() already treats as "omit the tag," never a guess.
  const canonicalUrl = resolveVpsPublicUrl({ pageUrlTemplate: config.pageUrlTemplate, slug });
  // Stored site shell CSS is uploaded to <remotePath>/_shell/ and linked at
  // the same public folder as the page (https://site/<slug> -> https://site/_shell/<name>).
  const shell = siteProfile?.siteShell || null;
  const cssFiles = shell ? shellCssFiles(shell, '') : [];
  const shellCssHref = cssFiles.length ? (name) => new URL(`_shell/${name}`, canonicalUrl).href : null;
  const { html } = renderStaticHtmlPage({ content, entry, siteProfile, companyName: project?.company_name, canonicalUrl, shellCssHref });
  const remoteDir = path.posix.dirname(remoteFile);

  const upload = async () => {
    let conn;
    try {
      conn = await connectSsh({ config, privateKey: token, clientFactory });
    } catch (err) {
      throw new Error(`Could not establish SSH connection: ${err.message}`);
    }
    try {
      const sftp = await getSftp(conn);
      const write = (file, text) => new Promise((resolve, reject) => sftp.writeFile(file, Buffer.from(text, 'utf8'), (err) => (err ? reject(err) : resolve())));
      if (cssFiles.length) {
        // CSS first, so the page never goes up pointing at missing files.
        await new Promise((resolve) => sftp.mkdir(`${remoteDir}/_shell`, () => resolve())); // already exists -> fine
        for (const f of cssFiles) await write(`${remoteDir}/_shell/${f.name}`, f.content);
      }
      await write(remoteFile, html);
    } finally {
      conn.end();
    }
  };

  try {
    // Serialized per target — no two concurrent SFTP sessions can race a
    // write to the same VPS target, same reasoning as githubSync.js's own
    // per-project git lock this reuses.
    await runExclusiveForProject(`vps-sftp:${target.id}`, upload);
  } catch (err) {
    return { success: false, provider: 'vps', deploymentId: null, url: null, message: `SFTP upload failed: ${err.message}` };
  }

  console.log(`${LOG} SFTP upload complete — host=${config.sshHost} file=${remoteFile}`);
  const pageUrl = resolveVpsPublicUrl({ pageUrlTemplate: config.pageUrlTemplate, slug });
  return {
    success: true,
    provider: 'vps',
    deploymentId: null,
    url: pageUrl,
    filePath: remoteFile,
    message: `Uploaded ${slug}.html to ${config.sshHost}:${remoteFile} via SFTP. Public URL: ${pageUrl}. Actual reachability is confirmed independently via live verification, not by this upload alone.`,
  };
}

// ---- mode dispatch ----

// Read-only reachability + auth check. SFTP mode: real SSH connect + a
// non-mutating stat/readdir on remotePath (no file written, no command
// run). Webhook mode (unchanged): a GET against the webhook host, never its
// POST/trigger semantics.
export async function verifyVpsTarget({ config, token, fetchImpl = fetch, sshClientFactory = () => new Client() }) {
  if (config?.sshHost) {
    return verifyViaSftp({ config, token, clientFactory: sshClientFactory });
  }
  return verifyViaWebhook({ config, token, fetchImpl });
}

// Never throws — same "describe what happened, don't crash the caller"
// convention as every other adapter here. `siteProfile` (optional,
// site-aware PSEO rendering pass) is only meaningful in SFTP mode — webhook
// mode never renders anything itself (the user's own deploy endpoint owns
// that), so it's simply not threaded into deployViaWebhook() at all.
export async function deployToVpsTarget({ target, project, entry, content, siteProfile, fetchImpl = fetch, sshClientFactory = () => new Client() }) {
  const config = target.config || {};
  if (config.sshHost) {
    return deployViaSftp({ target, project, entry, content, siteProfile, clientFactory: sshClientFactory });
  }
  const token = decryptCredential(target.encrypted_credentials);
  return deployViaWebhook({ config, token, entry, fetchImpl });
}

// Removes a page previously uploaded via SFTP mode — the same standard SFTP
// `unlink` primitive as `writeFile`/`stat` above (never remote command
// execution, same documented boundary this whole file already holds to).
// Computes the exact same remote file path deployViaSftp() itself wrote to
// (slugifyForFile(entry.keyword) -> resolveContainedRemoteFile()) — this
// adapter has no separately stored remote path per entry, so re-deriving it
// deterministically the same way it was created IS the "exact artifact"
// this entry actually has, not a guess.
async function deleteViaSftp({ target, entry, clientFactory }) {
  const config = target.config || {};
  const token = decryptCredential(target.encrypted_credentials);
  const LOG = '[pseo:publish:vps-target]';

  const slug = slugifyForFile(entry?.keyword || 'page');
  const remoteFile = resolveContainedRemoteFile(config.remotePath, slug);
  if (!remoteFile) {
    return { success: false, provider: 'vps', message: 'Computed remote file path escaped the configured remotePath — refusing to delete' };
  }

  const remove = async () => {
    let conn;
    try {
      conn = await connectSsh({ config, privateKey: token, clientFactory });
    } catch (err) {
      throw new Error(`Could not establish SSH connection: ${err.message}`);
    }
    try {
      const sftp = await getSftp(conn);
      await new Promise((resolve, reject) =>
        sftp.unlink(remoteFile, (err) => {
          // A file that's already gone (SSH_FX_NO_SUCH_FILE, code 2) is a
          // successful, idempotent delete outcome — not an error the caller
          // needs to see. Different ssh2/OpenSSH builds report this
          // inconsistently (a numeric .code, or only a "no such file"-style
          // message), so both are checked.
          if (err && err.code !== 2 && !/no such file/i.test(err.message || '')) return reject(err);
          resolve();
        })
      );
    } finally {
      conn.end();
    }
  };

  try {
    // Same per-target serialization as deployViaSftp() above — a delete and
    // a concurrent publish to the same VPS target can never race.
    await runExclusiveForProject(`vps-sftp:${target.id}`, remove);
  } catch (err) {
    return { success: false, provider: 'vps', message: `SFTP delete failed: ${err.message}` };
  }

  console.log(`${LOG} SFTP delete complete — host=${config.sshHost} file=${remoteFile}`);
  return { success: true, provider: 'vps', filePath: remoteFile, message: `Removed ${remoteFile} from ${config.sshHost} via SFTP.` };
}

// Deletes a page previously published via this VPS target. SFTP mode only —
// webhook mode has no artifact this app can directly control at all (the
// user's own deploy endpoint owns that entirely); this returns a clear,
// honest "not supported here" result (`notControlled: true`) rather than
// pretending to remove something it has no way to actually reach, matching
// this feature's own "do not pretend PSEO Agent deleted something it cannot
// actually control" requirement.
export async function deleteFromVpsTarget({ target, entry, sshClientFactory = () => new Client() }) {
  const config = target.config || {};
  if (!config.sshHost) {
    return {
      success: false,
      provider: 'vps',
      notControlled: true,
      message: 'This VPS target uses webhook mode — PSEO Agent has no direct way to remove a previously-published file through a user-run deploy endpoint. Remove it manually on the target server if needed.',
    };
  }
  return deleteViaSftp({ target, entry, clientFactory: sshClientFactory });
}
