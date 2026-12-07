import { supabase } from '../lib/supabase.js';
import { verifyPageLive, deriveExpectedLiveUrl } from './liveCheck.js';
import { getVerifiedSourceTarget, getVerifiedDeploymentTarget } from './publishTargets.js';
import { resolvePseoOutputFolder, DEFAULT_STATIC_OUTPUT } from './publishers/githubTargetPublisher.js';
import { slugifyForFile } from './staticPageRenderer.js';
import { describeSiteDeploy, parseDeployRef } from './siteDeployRun.js';

// Re-runs ONLY the live check for pages that were published but not confirmed
// live ('committed' / 'verification_failed'): no regenerate, no re-publish, no
// credits. Used by the "Check live again" button and a 10-minute background job.

const LOG = '[pseo:live-recheck]';
export const RECHECK_STATUSES = ['committed', 'verification_failed'];
export const RECHECK_WINDOW_MS = 48 * 60 * 60 * 1000;
export const RECHECK_INTERVAL_MS = 10 * 60 * 1000;
const RECHECK_TIMEOUT_MS = 20 * 1000; // a quick look, not the 8-minute publish wait
const MAX_PER_SWEEP = 50;

// Updates an entry, dropping any column the database doesn't have yet
// (PGRST204, supabase/migrations not re-run) so the fields that exist still land.
export async function updateEntryFields(entryId, fields, { logTag = LOG, filter, db = supabase } = {}) {
  let rest = { ...fields };
  for (let tries = 0; tries < 4; tries++) {
    let query = db.from('pseo_entries').update(rest).eq('id', entryId);
    if (filter) query = filter(query);
    const { error } = await query;
    const missing = error?.code === 'PGRST204' && /'(\w+)' column/.exec(error.message || '')?.[1];
    if (!missing || !(missing in rest)) return { error: error || null };
    console.warn(`${logTag} column '${missing}' not found (supabase/migrations migration not applied yet) — saving without it`);
    const { [missing]: _dropped, ...remaining } = rest;
    rest = remaining;
    if (!Object.keys(rest).length) return { error: null }; // nothing left that this database has
  }
  return { error: new Error('too many missing columns') };
}

export function liveFields(url, now = new Date()) {
  const nowIso = now.toISOString();
  return { status: 'published', live_url: url, published_at: nowIso, verified_at: nowIso, generation_status: 'live', generation_error: null };
}

// Pages published before expected_url was saved. A 'committed' page's message
// holds the exact URL the publish step checked ("... timed out at <url>: ...").
const CHECKED_URL_RE = / live verification (?:timed out|failed) at (https?:\/\/\S+?): /;
export function urlFromPublishMessage(message) {
  return CHECKED_URL_RE.exec(message || '')?.[1] || null;
}

// Otherwise the same URL the GitHub static publish uses: site URL + the page's
// path in the output folder (pseo-pages/<slug>.html, or /<slug> for a set
// folder), the same derivation delete uses for a page with no page_path.
// shortcut: wrong for React-routed / Next.js repos (their route comes from the
// repo); those pages need a re-publish, which saves expected_url.
export function deriveStaticPageUrl({ sourceUrl, target, entry }) {
  if (target?.method !== 'github') return null;
  const slugSource = entry.keyword || entry.generated_content?.meta?.title;
  if (!slugSource) return null;
  if (target.config?.urlPattern) return target.config.urlPattern.replace('{slug}', slugifyForFile(slugSource)); // checked public URL (urlProbe.js)
  const output = resolvePseoOutputFolder(target.config) || DEFAULT_STATIC_OUTPUT;
  return deriveExpectedLiveUrl(sourceUrl, output.publicPathFor(slugifyForFile(slugSource)));
}

export async function resolveRecheckUrl(entry, deps = {}) {
  if (entry.expected_url) return entry.expected_url;
  const fromMessage = urlFromPublishMessage(entry.generation_error);
  if (fromMessage) return fromMessage;
  // A deployment target (WordPress/VPS/Vercel) reports its own URL; it can't be rebuilt here.
  if (await (deps.getDeploymentTarget || getVerifiedDeploymentTarget)(entry.project_id)) return null;
  const target = await (deps.getSourceTarget || getVerifiedSourceTarget)(entry.project_id);
  return deriveStaticPageUrl({ sourceUrl: entry.project?.source_url, target, entry });
}

// entry: { id, project_id, keyword, generation_status, generation_error, expected_url, generated_content?, project: { source_url } }
// -> { live, detail }. Marks the page live only if it is still in a recheck
// status (a regenerate/re-publish started meanwhile is never overwritten).
export async function recheckEntryLive(entry, deps = {}) {
  const verify = deps.verifyPageLive || verifyPageLive;
  const update = deps.updateEntryFields || updateEntryFields;
  if (!RECHECK_STATUSES.includes(entry.generation_status)) return { live: false, detail: `Page is ${entry.generation_status}, nothing to re-check` };
  const url = await resolveRecheckUrl(entry, deps);
  if (!url) return { live: false, detail: "Could not work out this page's URL, so it can only be checked by re-publishing it" };

  const result = await verify({
    url,
    entryId: entry.id,
    homepageUrl: entry.project?.source_url || null,
    expectedMarkers: [entry.keyword, entry.generated_content?.meta?.title].filter(Boolean),
    timeoutMs: deps.timeoutMs ?? RECHECK_TIMEOUT_MS,
    logTag: LOG,
  });
  if (!result.live) {
    const note = await refreshSiteDeployNote(entry, deps).catch(() => null);
    return { live: false, detail: note || result.detail || 'Not live yet' };
  }

  const { error } = await update(entry.id, liveFields(url, deps.now?.()), { filter: (q) => q.in('generation_status', RECHECK_STATUSES) });
  if (error) {
    console.error(`${LOG} ${entry.id} is live at ${url} but saving that failed:`, error);
    return { live: false, detail: 'The page is live, but saving its status failed. Try again.' };
  }
  console.log(`${LOG} ${entry.id} now LIVE at ${url}`);
  return { live: true, liveUrl: url };
}

// Still not live: if the page was committed to a site that deploys itself,
// update its message with what that deploy is doing now (building, failed
// with the reason, or done). Returns the new message, or null.
export async function refreshSiteDeployNote(entry, deps = {}) {
  const ref = parseDeployRef(entry.generation_error);
  if (!ref) return null;
  const target = await (deps.getSourceTarget || getVerifiedSourceTarget)(entry.project_id);
  if (!target || target.method !== 'github') return null;
  const scoped = { ...target, config: { ...target.config, owner: ref.owner, repo: ref.repo, branch: ref.branch } };
  const note = await (deps.describeSiteDeploy || describeSiteDeploy)({ target: scoped, sha: ref.sha });
  if (!note || note === entry.generation_error) return note;
  const update = deps.updateEntryFields || updateEntryFields;
  const { error } = await update(entry.id, { generation_error: note }, { filter: (q) => q.in('generation_status', RECHECK_STATUSES) });
  if (error) console.error(`${LOG} ${entry.id}: saving the site deploy note failed:`, error);
  return note;
}

export const RECHECK_COLUMNS = 'id, project_id, keyword, generation_status, generation_error, expected_url, generated_content, project:pseo_projects(source_url)';

async function loadRecheckCandidates(sinceIso) {
  const { data, error } = await supabase
    .from('pseo_entries')
    .select(RECHECK_COLUMNS)
    .in('generation_status', RECHECK_STATUSES)
    // Older pages have no publish_attempted_at: their created_at stands in.
    .or(`publish_attempted_at.gte.${sinceIso},and(publish_attempted_at.is.null,created_at.gte.${sinceIso})`)
    .order('created_at', { ascending: false })
    .limit(MAX_PER_SWEEP);
  if (error) throw new Error(error.message);
  return data || [];
}

// One background sweep: pages published in the last 48 hours that are not
// confirmed live, checked one at a time.
let sweeping = false;
export async function runLiveRechecks(deps = {}) {
  if (sweeping) return { skipped: true };
  sweeping = true;
  try {
    const now = deps.now ? deps.now() : new Date();
    const since = new Date(now.getTime() - RECHECK_WINDOW_MS).toISOString();
    const entries = await (deps.loadCandidates || loadRecheckCandidates)(since);
    let live = 0;
    for (const entry of entries) {
      const r = await recheckEntryLive(entry, deps).catch((err) => ({ live: false, detail: err.message }));
      if (r.live) live++;
    }
    if (entries.length) console.log(`${LOG} sweep: ${entries.length} page(s) checked, ${live} now live`);
    return { checked: entries.length, live };
  } finally {
    sweeping = false;
  }
}
