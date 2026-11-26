import dns from 'node:dns/promises';
import { githubHeaders } from '../lib/githubSync.js';
import { fetchTree } from './readSite.js';

const LOG = '[pseo:hosting-detection]';

// ---- Hosting provider detection ("Stage 2" of the deployment-adapter
// architecture — CLAUDE.md §16, external publishing targets) ----
//
// Answers a DIFFERENT question from Stage 1 (readSite.js's
// detectWebsiteTechnology): not "what is this site built with" but "where is
// it actually served from." Deliberately independent — a Next.js site is
// NEVER assumed to be on Vercel, a React app is NEVER assumed to be on
// Vercel, and a WordPress site is NEVER assumed to be any one specific
// WordPress host. Reuses fetchTree() (readSite.js) rather than a second
// hand-copied tree-fetch — the same "reuse the highest-risk part, don't
// duplicate it" convention as this codebase's other GitHub-API callers.
//
// Not wired to change any behavior yet: today's only caller
// (publishers/githubTargetPublisher.js) just logs the result, the exact same
// observational-only integration Stage 1 already uses. Hosting adapter
// selection (Stage 3) and credential requests don't exist yet, and this
// module never blocks a publish — every internal failure (tree fetch, live
// URL fetch, DNS lookup) is caught at its own layer, so a partial or total
// failure to gather evidence always degrades to a low-confidence "unknown"
// result rather than throwing, same "describe what happened, don't crash the
// caller" convention as readSiteProfile()/researchCompetitors()/liveCheck.js.

const STRENGTH_WEIGHT = { strong: 3, medium: 2, weak: 1 };
// Same default as lib/dnsVerify.js/lib/domain.js — intentionally NOT shared
// via import; each of those files already keeps its own local copy of this
// constant, and this module follows the same per-file convention.
const DEFAULT_VPS_PUBLIC_IP = '72.60.99.90';
const FETCH_TIMEOUT_MS = 10000;

function getVpsPublicIp() {
  return process.env.VPS_PUBLIC_IP || DEFAULT_VPS_PUBLIC_IP;
}

function signal(provider, strength, type, description) {
  return { provider, strength, type, description };
}

// ---- repo-config signals ----
// A committed config file only ever shows intent/history, never certainty on
// its own — every repo-config signal here is deliberately weak or medium,
// never strong by itself (a strong result always needs live/DNS
// corroboration, or an unambiguous own-infra hostname match below).
const REPO_VERCEL_JSON_RE = /(^|\/)vercel\.json$/i;
const REPO_VERCEL_DIR_RE = /(^|\/)\.vercel\//i;
const REPO_WP_CONFIG_RE = /(^|\/)wp-config\.php$/i;
const REPO_WP_CONTENT_RE = /(^|\/)wp-content\//i;
const REPO_DOCKERFILE_RE = /(^|\/)Dockerfile$/i;
const REPO_DOCKER_COMPOSE_RE = /(^|\/)docker-compose\.ya?ml$/i;
const REPO_NETLIFY_TOML_RE = /(^|\/)netlify\.toml$/i;
const REPO_CADDYFILE_RE = /(^|\/)Caddyfile$/i;
const REPO_NGINX_CONF_RE = /(^|\/)nginx\.conf$/i;

function collectRepoConfigSignals(paths) {
  if (!Array.isArray(paths)) return [];
  const signals = [];

  const vercelJson = paths.find((p) => REPO_VERCEL_JSON_RE.test(p));
  if (vercelJson) signals.push(signal('vercel', 'medium', 'repo-config', `Found ${vercelJson} (Vercel project config committed to the repo)`));
  const vercelDir = paths.find((p) => REPO_VERCEL_DIR_RE.test(p));
  if (vercelDir) signals.push(signal('vercel', 'medium', 'repo-config', `Found ${vercelDir} (Vercel CLI-linked project marker)`));
  const netlifyToml = paths.find((p) => REPO_NETLIFY_TOML_RE.test(p));
  if (netlifyToml) signals.push(signal('netlify', 'medium', 'repo-config', `Found ${netlifyToml} (Netlify build config committed to the repo)`));

  // Deliberately WEAK, never medium/strong: this is Stage 1's own tech
  // fingerprint, not evidence of who hosts it — WordPress technology does
  // not imply any specific WordPress hosting provider (this module's own
  // stated requirement). It only ever nudges the wordpress-hosting bucket,
  // and needs live/DNS corroboration to become a confident answer.
  const wpConfig = paths.find((p) => REPO_WP_CONFIG_RE.test(p));
  const wpContent = paths.find((p) => REPO_WP_CONTENT_RE.test(p));
  if (wpConfig || wpContent) {
    signals.push(
      signal('wordpress-hosting', 'weak', 'repo-config', `Found ${wpConfig || wpContent} — confirms WordPress technology, not itself proof of which host serves it`)
    );
  }

  const selfHostFiles = [
    paths.find((p) => REPO_DOCKERFILE_RE.test(p)),
    paths.find((p) => REPO_DOCKER_COMPOSE_RE.test(p)),
    paths.find((p) => REPO_CADDYFILE_RE.test(p)),
    paths.find((p) => REPO_NGINX_CONF_RE.test(p)),
  ].filter(Boolean);
  for (const f of selfHostFiles) {
    signals.push(signal('vps', 'weak', 'repo-config', `Found ${f} (self-hosting/deployment config committed to the repo)`));
  }

  return signals;
}

// ---- live-URL signals (HTTP headers + final redirected URL) ----
async function fetchWithTimeout(url, fetchImpl, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { redirect: 'follow', signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// Every check here is a REAL, specific fingerprint — never a guess from
// absence. A generic `server: nginx` alone (very common behind many
// platforms, not just self-hosting) is deliberately kept weak, and only
// counted when nothing more specific (Vercel/managed-WP headers) was found.
function collectLiveHeaderSignals(res) {
  const signals = [];
  const h = res.headers;
  const get = (name) => (h && typeof h.get === 'function' ? h.get(name) : null);
  const server = (get('server') || '').toLowerCase();

  if (get('x-vercel-id') || get('x-vercel-cache') || get('x-matched-path') || server.includes('vercel')) {
    signals.push(signal('vercel', 'strong', 'http-header', 'Response carries a Vercel-specific header (x-vercel-id/x-vercel-cache/x-matched-path or Server: Vercel)'));
  }
  if (get('x-nf-request-id') || server.includes('netlify')) {
    signals.push(signal('netlify', 'strong', 'http-header', 'Response carries a Netlify-specific header (x-nf-request-id or Server: Netlify)'));
  }
  if (server === 'github.com' && get('x-github-request-id')) {
    signals.push(signal('github-pages', 'strong', 'http-header', 'Response is served by GitHub Pages (Server: GitHub.com with x-github-request-id)'));
  }

  try {
    const finalHost = new URL(res.url || '').hostname.toLowerCase();
    if (finalHost.endsWith('.vercel.app')) {
      signals.push(signal('vercel', 'strong', 'redirect', `Request resolved to ${finalHost} (a *.vercel.app domain)`));
    }
    if (finalHost.endsWith('.netlify.app')) {
      signals.push(signal('netlify', 'strong', 'redirect', `Request resolved to ${finalHost} (a *.netlify.app domain)`));
    }
    if (finalHost.endsWith('.github.io')) {
      signals.push(signal('github-pages', 'strong', 'redirect', `Request resolved to ${finalHost} (a *.github.io domain)`));
    }
    if (finalHost.endsWith('.b2botix.ai')) {
      signals.push(signal('vps', 'strong', 'redirect', `Request resolved to ${finalHost} — this app's own VPS/Caddy infrastructure`));
    }
  } catch {
    // res.url missing/unparseable — simply no redirect-based signal, not an error
  }

  const poweredBy = get('x-powered-by') || '';
  if (get('x-ac') || /wp engine/i.test(poweredBy)) {
    signals.push(signal('wordpress-hosting', 'strong', 'http-header', 'Response carries a WP Engine-specific header (x-ac or X-Powered-By: WP Engine)'));
  }
  if (get('x-kinsta-cache')) {
    signals.push(signal('wordpress-hosting', 'strong', 'http-header', 'Response carries the Kinsta-specific x-kinsta-cache header'));
  }
  if (get('x-pantheon-styx-hostname')) {
    signals.push(
      signal('wordpress-hosting', 'medium', 'http-header', 'Response carries the Pantheon-specific x-pantheon-styx-hostname header (Pantheon also hosts non-WordPress sites, so this alone is only medium)')
    );
  }
  const link = get('link') || '';
  if (/rel="?https:\/\/api\.w\.org\//i.test(link)) {
    signals.push(signal('wordpress-hosting', 'medium', 'http-header', 'Link header advertises the WordPress REST API (rel="https://api.w.org/") — confirms WordPress is live, not which host'));
  }
  if (get('x-pingback')) {
    signals.push(signal('wordpress-hosting', 'medium', 'http-header', 'Response carries the classic WordPress X-Pingback header'));
  }

  // Only counted when nothing more specific already fired for this
  // response — a raw web-server header is common behind managed platforms
  // too, so it's the weakest, last-resort signal here.
  if (server && /^(nginx|apache|caddy|litespeed)/.test(server) && !signals.some((s) => s.provider === 'vercel' || s.provider === 'wordpress-hosting')) {
    signals.push(signal('vps', 'weak', 'http-header', `Server header reports a raw web server ("${server}") with no managed-platform header alongside it`));
  }

  return signals;
}

async function collectLiveUrlSignals({ liveUrl, fetchImpl }) {
  if (!liveUrl) return { signals: [], errors: [] };

  const hostnameSignals = [];
  try {
    const hostname = new URL(liveUrl).hostname.toLowerCase();
    if (hostname.endsWith('.b2botix.ai')) {
      hostnameSignals.push(signal('vps', 'strong', 'hostname', `${hostname} is this app's own generated-site domain (b2botix.ai), served by vps-deploy-service`));
    }
  } catch {
    return { signals: [], errors: ['liveUrl could not be parsed as a URL'] };
  }

  try {
    const res = await fetchWithTimeout(liveUrl, fetchImpl, FETCH_TIMEOUT_MS);
    const headerSignals = collectLiveHeaderSignals(res);
    return { signals: [...hostnameSignals, ...headerSignals], errors: [] };
  } catch (err) {
    // The live fetch itself failed — the hostname-based signal (if any) is
    // still real, independently-derived evidence, so it's kept rather than
    // discarded just because the network call on top of it failed.
    return { signals: hostnameSignals, errors: [`Live URL check failed: ${err.message}`] };
  }
}

// ---- DNS signals ----
async function collectDnsSignals({ liveUrl, dnsImpl }) {
  if (!liveUrl) return { signals: [], errors: [] };

  let hostname;
  try {
    hostname = new URL(liveUrl).hostname;
  } catch {
    return { signals: [], errors: ['Could not parse hostname from liveUrl for DNS lookup'] };
  }

  const signals = [];
  const errors = [];

  let cnames = [];
  try {
    cnames = await dnsImpl.resolveCname(hostname);
  } catch {
    // No CNAME record at this name — the normal case for an apex domain,
    // not a failure worth reporting.
  }
  for (const raw of cnames) {
    const target = raw.toLowerCase().replace(/\.$/, '');
    if (target.endsWith('.vercel-dns.com')) {
      signals.push(signal('vercel', 'strong', 'dns', `CNAME points at ${target} (Vercel's documented DNS target)`));
    } else if (target.endsWith('.b2botix.ai')) {
      signals.push(signal('vps', 'strong', 'dns', `CNAME points at ${target} — this app's own VPS infrastructure`));
    }
  }

  try {
    const addresses = await dnsImpl.resolve4(hostname);
    const vpsIp = getVpsPublicIp();
    if (addresses.includes(vpsIp)) {
      signals.push(signal('vps', 'strong', 'dns', `A record resolves to ${vpsIp}, this app's own configured VPS_PUBLIC_IP`));
    }
  } catch (err) {
    errors.push(`A record lookup failed: ${err.message}`);
  }

  return { signals, errors };
}

// ---- decision — never guesses past what was actually found ----
// Scores every provider by summing its signals' weights, then only commits
// to an answer when the leader is clearly ahead (margin >= 2, i.e. at least
// one medium-strength signal's worth of separation). A lone weak signal, a
// near-tie between two providers, or no signals at all all fall back to
// unknown/low — exactly the "if evidence is insufficient or conflicting,
// return unknown with low confidence, never guess" requirement.
function decide(signals) {
  const scores = {};
  const hasStrong = {};
  for (const s of signals) {
    scores[s.provider] = (scores[s.provider] || 0) + STRENGTH_WEIGHT[s.strength];
    if (s.strength === 'strong') hasStrong[s.provider] = true;
  }
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);

  if (!ranked.length) {
    return { provider: 'unknown', confidence: 'low', reason: 'No hosting signals could be gathered — no recognizable repo config, no distinguishing live-URL headers, no conclusive DNS records.' };
  }

  const [topProvider, topScore] = ranked[0];
  const runnerUp = ranked[1];
  const runnerUpScore = runnerUp ? runnerUp[1] : 0;

  if (topScore - runnerUpScore < 2) {
    if (runnerUpScore > 0) {
      return {
        provider: 'unknown',
        confidence: 'low',
        reason: `Conflicting signals — "${topProvider}" (score ${topScore}) and "${runnerUp[0]}" (score ${runnerUpScore}) were not clearly distinguishable. Never guessing between them.`,
      };
    }
    return {
      provider: 'unknown',
      confidence: 'low',
      reason: `Insufficient evidence — the only signal(s) found for "${topProvider}" were too weak on their own (score ${topScore}) to confidently identify a hosting provider.`,
    };
  }

  const confidence = hasStrong[topProvider] ? 'high' : 'medium';
  const reason = signals
    .filter((s) => s.provider === topProvider)
    .map((s) => s.description)
    .join('; ');
  return { provider: topProvider, confidence, reason };
}

// Entry point. `liveUrl` is the site's real public URL (e.g. an external
// PSEO project's project.source_url, or an LPB project's own live_url) —
// optional; repo-config signals alone still run without it. `fetchImpl`/
// `dnsImpl` are injectable purely for testing (same convention as
// readWebsiteSnapshot()'s `options.fetchImpl`), defaulting to the real
// global fetch / node:dns/promises.
export async function detectHostingProvider({
  owner,
  repoName,
  ref = 'HEAD',
  headers = githubHeaders(),
  liveUrl = null,
  logId,
  fetchImpl = globalThis.fetch,
  dnsImpl = dns,
}) {
  const tag = `${LOG} [hosting-detect:${logId || `${owner}/${repoName}`}]`;
  console.log(`${tag} starting — liveUrl=${liveUrl || '(none)'}`);

  const paths = await fetchTree(owner, repoName, ref, headers);
  if (!paths) console.warn(`${tag} could not fetch the repo tree — continuing with live-URL/DNS signals only`);
  const repoSignals = collectRepoConfigSignals(paths);

  const [{ signals: liveSignals, errors: liveErrors }, { signals: dnsSignals, errors: dnsErrors }] = await Promise.all([
    collectLiveUrlSignals({ liveUrl, fetchImpl }),
    collectDnsSignals({ liveUrl, dnsImpl }),
  ]);

  const allSignals = [...repoSignals, ...liveSignals, ...dnsSignals];
  const errors = [...liveErrors, ...dnsErrors];
  if (errors.length) console.warn(`${tag} non-fatal errors while gathering signals: ${errors.join(' | ')}`);

  const { provider, confidence, reason } = decide(allSignals);
  console.log(`${tag} done — provider=${provider} confidence=${confidence} signalCount=${allSignals.length}`);
  return { provider, confidence, signals: allSignals, reason };
}
