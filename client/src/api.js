import { supabase } from './supabaseClient.js';

// Every request needs the current Supabase session's access token —
// req.user on the backend is derived entirely from this header (see
// server/lib/auth.js). Re-read on every call rather than cached, since
// Supabase's client refreshes the token in the background and a stale one
// would just 401.
async function authHeaders() {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function fetchProjects() {
  const res = await fetch('/api/projects', { headers: await authHeaders() });
  if (!res.ok) throw new Error('Failed to load projects');
  return res.json();
}

// { id, email, isAdmin } — isAdmin gates the full technical pipeline view
// (server/lib/admin.js); the backend enforces this independently in
// GET /api/generations/:id, not just via what the frontend renders.
export async function fetchMe() {
  const res = await fetch('/api/me', { headers: await authHeaders() });
  if (!res.ok) throw new Error('Failed to load account info');
  return res.json();
}

// mode: 'new' | 'update'. fields: { prompt, companyData, companyName?,
// leadEmail? (new-project mode only, required — where the generated site's
// contact-form/CTA leads get emailed, saved to lpb_projects.lead_email),
// websiteUrl?, theme?, projectId?, files?, logo? }. No media links — images
// are fully automated via Gemini now. `files` (optional, new-project mode
// only) is an array of File objects (PDF/DOCX/TXT) whose extracted text gets
// folded into COMPANY_DATA server-side (see generate.js). `logo` (optional,
// new-project mode only) is a single File object (PNG/SVG) uploaded to
// Storage and saved as lpb_projects.logo_url — no logo is a valid, common
// case (falls back to a text wordmark).
export async function generate({ mode, prompt, companyData, companyName, leadEmail, websiteUrl, theme, projectId, files, logo }) {
  const formData = new FormData();
  formData.append('prompt', prompt);
  formData.append('companyData', companyData || '');
  formData.append('mode', mode);
  if (mode === 'update') {
    formData.append('projectId', projectId);
  } else {
    formData.append('companyName', companyName || '');
    formData.append('leadEmail', leadEmail || '');
    formData.append('websiteUrl', websiteUrl || '');
    formData.append('theme', theme || 'default');
    (files || []).forEach((file) => formData.append('files', file));
    if (logo) formData.append('logo', logo);
  }

  const res = await fetch('/api/generate', { method: 'POST', body: formData, headers: await authHeaders() });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Generation failed');
  return data;
}

export async function fetchGenerationProgress(id) {
  const res = await fetch(`/api/generations/${id}`, { headers: await authHeaders() });
  return res.json();
}

export async function markGenerationComplete(id) {
  await fetch(`/api/generations/${id}/complete`, { method: 'POST', headers: await authHeaders() });
}

// PSEO (see CLAUDE.md §14) — URL-first entry point (server/pseo/pseoRoutes.js's
// POST /api/pseo/external-projects). Creates the minimum lpb_projects row
// needed to run the existing PSEO pipeline against an arbitrary external
// website (source_url set, no repl_id/github_repo — this project will never
// go through the main generation pipeline). Runs one lightweight website
// snapshot server-side (no Claude call) to derive a default project name and
// warm the first "read the site" step's cache; the actual planning Claude
// call only happens once the caller then hits POST /api/pseo/plans (see
// generatePseoPlan below) on the returned project id. Returns
// { project, warnings }.
export async function createExternalPseoProject(websiteUrl, companyName) {
  const res = await fetch('/api/pseo/external-projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ websiteUrl, companyName: companyName || undefined }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to analyze website');
  return data;
}

// PSEO (see CLAUDE.md §14) — phase 2 plan/entry viewing+editing. Returns []
// if no plan has ever been generated for this project yet.
export async function fetchPseoPlans(projectId) {
  const res = await fetch(`/api/pseo/plans/${projectId}`, { headers: await authHeaders() });
  if (!res.ok) throw new Error('Failed to load content plan');
  return res.json();
}

// Takes 2-4 minutes (a single large Claude call) — the caller is expected to
// show its own waiting state for the duration, there's no polling here.
export async function generatePseoPlan(projectId) {
  const res = await fetch('/api/pseo/plans', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ projectId }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to generate content plan');
  return data;
}

export async function updatePseoEntry(id, fields) {
  const res = await fetch(`/api/pseo/entries/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify(fields),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to update entry');
  return data;
}

export async function bulkUpdatePseoEntries(ids, status) {
  const res = await fetch('/api/pseo/entries/bulk', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ ids, status }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to bulk-update entries');
  return data;
}

// The full "keyword -> live page" pipeline (CLAUDE.md §14, POST
// /api/pseo/publish) — reuses this entry's saved generated_content when
// present (fast) or generates it fresh (2-4 minutes, same Claude-heavy chain
// as generatePseoPlan() above); the caller can't tell which in advance, so it
// should show the same kind of patient loading state either way. Returns
// { ok, liveUrl, commitSha, routePath, usedSavedContent } — not the updated
// entry row itself, so the caller merges liveUrl/routePath into its own
// local entry state after a successful call.
export async function publishPseoEntry(projectId, entryId) {
  const res = await fetch('/api/pseo/publish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ projectId, entryId }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to publish page');
  return data;
}

// Read-only listing of every published (+ scheduled) page for a project,
// across all its plans (server/pseo/pseoRoutes.js's GET /published-pages/
// :projectId, CLAUDE.md §14). No Claude calls — a plain DB read. Returns
// { pages: [...], total }.
export async function fetchPublishedPages(projectId) {
  const res = await fetch(`/api/pseo/published-pages/${projectId}`, { headers: await authHeaders() });
  if (!res.ok) throw new Error('Failed to load published pages');
  return res.json();
}

// Current auto-publish schedule for a project (server/pseo/pseoRoutes.js's
// GET /schedule/:projectId, CLAUDE.md §14) — always returns a full settings
// object, defaulting to auto-publish off if nothing's been saved yet.
export async function fetchPseoSchedule(projectId) {
  const res = await fetch(`/api/pseo/schedule/${projectId}`, { headers: await authHeaders() });
  if (!res.ok) throw new Error('Failed to load auto-publish schedule');
  return res.json();
}

// Saves (upserts) a project's auto-publish schedule (POST /api/pseo/schedule).
export async function savePseoSchedule(projectId, { autoPublishEnabled, pagesPerDay, publishHour }) {
  const res = await fetch('/api/pseo/schedule', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ projectId, autoPublishEnabled, pagesPerDay, publishHour }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to save auto-publish schedule');
  return data;
}

// Loads an entry's saved content for the page editor (server/pseo/
// pseoRoutes.js's GET /entry-content/:entryId, CLAUDE.md §14). Throws a clear
// message if the entry has no saved content yet (never been published).
export async function fetchEntryContent(entryId) {
  const res = await fetch(`/api/pseo/entry-content/${entryId}`, { headers: await authHeaders() });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load page content');
  return data;
}

// Saves an edited content object as a draft — does NOT publish (see
// rerenderPseoEntry below for that). Returns { ok, content }.
export async function savePseoEntryContent(entryId, content) {
  const res = await fetch(`/api/pseo/entry-content/${entryId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ content }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to save changes');
  return data;
}

// Regenerates ONE piece of an entry's content via AI — the only paid
// operation in the page editor (one section/lead/CTA/FAQ-answer per call,
// not a full-page regeneration). sectionId is one of "answerFirst", "cta",
// "section:<index>", or "faq:<index>". Saves the result server-side
// immediately; returns the updated piece plus the full merged content.
export async function regeneratePseoSection(entryId, sectionId, instruction) {
  const res = await fetch('/api/pseo/regenerate-section', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ entryId, sectionId, instruction }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to regenerate section');
  return data;
}

// Re-renders + re-publishes an entry from its already-saved content — never
// regenerates, never spends a Claude/SerpAPI call (POST /api/pseo/rerender).
// This is what the editor's "Publish changes" button calls.
export async function rerenderPseoEntry(projectId, entryId) {
  const res = await fetch('/api/pseo/rerender', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ projectId, entryId }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to publish changes');
  return data;
}

// Regenerate feature — regenerates the SAME entry/keyword with a genuinely
// new attempt (server/pseo/pseoRoutes.js's POST /regenerate), analyzing the
// previous page automatically and combining that with `feedback` if given.
// `feedback` is always optional — omit it (or pass an empty/blank string)
// to let the server's own automatic analysis drive the regeneration alone.
export async function regeneratePseoEntry(projectId, entryId, feedback) {
  const res = await fetch('/api/pseo/regenerate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ projectId, entryId, feedback: feedback || undefined }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to regenerate this page');
  return data;
}

// Permanent-delete feature — removes a PSEO page from every system PSEO
// Agent actually controls (server/pseo/pseoRoutes.js's DELETE
// /entries/:id/permanent). Distinct from the plain DELETE /entries/:id
// (idle-only candidate removal) used elsewhere in this file's own review-
// stage flow. Returns { ok, entry, cleanup: { github, deployment,
// verification } } — `cleanup` is worth surfacing to the user so they can
// see exactly what was removed vs. still pending external deployment.
export async function deletePseoEntryPermanent(entryId) {
  const res = await fetch(`/api/pseo/entries/${entryId}/permanent`, {
    method: 'DELETE',
    headers: await authHeaders(),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to delete this page');
  return data;
}

// Bulk-adds keywords to a project's plan from an uploaded CSV file — no
// Claude calls, just parsing + row inserts (server/pseo/pseoRoutes.js's
// POST /entries/upload, CLAUDE.md §14). Returns
// { added, skipped, duplicates, warnings, planId? }.
export async function uploadPseoKeywords(projectId, file) {
  const formData = new FormData();
  formData.append('projectId', projectId);
  formData.append('file', file);
  const res = await fetch('/api/pseo/entries/upload', {
    method: 'POST',
    body: formData,
    headers: await authHeaders(),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to upload keywords');
  return data;
}

// External publishing targets + sequential auto-run (server/pseo/
// pseoRoutes.js, CLAUDE.md §16) — the URL-first "Analyze" flow that
// connects a GitHub repo BEFORE creating the project, then runs generation
// + publishing automatically, one page at a time, with no further clicks.

// Read-only check of a GitHub connection (owner/repo/token) — confirms
// access and write permission WITHOUT saving anything or committing
// anything. Returns { connected: true, repository, private } or throws with
// the server's reason ("invalid token", "repository not found", "token
// lacks write access", ...).
export async function verifyPublishTarget({ method, config, token }) {
  const res = await fetch('/api/pseo/publish-targets/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ method, config, token }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Could not verify this connection');
  return data;
}

// Safe (never-secret) connection status for EVERY publishing target
// connected to a project — an array, since a project can now hold both a
// 'github' SOURCE connection and a separate 'vercel'/'vps'/'wordpress'
// DEPLOYMENT connection at once ("Final Stage: Deployment Integration"
// multi-connection support). Empty array if none are connected yet.
export async function fetchPublishTargets(projectId) {
  const res = await fetch(`/api/pseo/publish-targets/${projectId}`, { headers: await authHeaders() });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load publishing connections');
  return data;
}

// Connects (or replaces) an EXISTING project's publishing target for ANY
// supported method (github/vercel/vps/wordpress) — the counterpart to
// analyzeAndRunPseo() below, which only ever connects 'github' as part of
// creating a brand-new external project. Verifies before saving, same as
// every other connection flow — see server/pseo/publishTargets.js's
// saveAndVerifyPublishTarget().
export async function savePublishTarget({ projectId, method, config, token }) {
  const res = await fetch('/api/pseo/publish-targets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ projectId, method, config, token }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to connect');
  return data;
}

export async function deletePublishTarget(id) {
  const res = await fetch(`/api/pseo/publish-targets/${id}`, { method: 'DELETE', headers: await authHeaders() });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to disconnect');
  return data;
}

// THE single "Analyze" action (CLAUDE.md §16/PSEO Agent): verifies the
// GitHub connection, creates the external project, saves the encrypted
// publishing (source) target, optionally connects a SEPARATE hosting/
// deployment target (deploymentMethod: 'vercel'|'vps'|'wordpress' — the PSEO
// Agent's combined setup form collects this up front, alongside the website
// URL and GitHub connection, not as a later step) and starts the sequential
// generate+publish workflow in the background — all in one call. Returns
// immediately (the actual multi-page workflow keeps running server-side);
// the caller should navigate to the auto-run progress view and start polling
// fetchAutoRunStatus() below.
export async function analyzeAndRunPseo({
  websiteUrl,
  companyName,
  method,
  config,
  token,
  pagesToGenerate,
  deploymentMethod,
  deploymentConfig,
  deploymentToken,
  wordCountTarget,
  contentPreferences,
}) {
  const res = await fetch('/api/pseo/analyze-and-run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({
      websiteUrl,
      companyName: companyName || undefined,
      method,
      config,
      token,
      pagesToGenerate,
      deploymentMethod: deploymentMethod || undefined,
      deploymentConfig: deploymentMethod ? deploymentConfig : undefined,
      deploymentToken: deploymentMethod ? deploymentToken : undefined,
      // Word-count-selector feature — omitted entirely (not just null) when
      // no target was chosen, so the server's own "undefined means use the
      // default behavior" convention applies exactly as it does for every
      // other optional field here.
      wordCountTarget: wordCountTarget || undefined,
      // Page images — omitted when nothing was chosen (default behavior).
      contentPreferences: contentPreferences || undefined,
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to start');
  return data;
}

// Polled by pages/pseo-agent/PseoAgentRun.jsx to drive the sequential-
// progress UI. Returns
// { project, publishTarget, plan, entries, running }.
export async function fetchAutoRunStatus(projectId) {
  const res = await fetch(`/api/pseo/auto-run-status/${projectId}`, { headers: await authHeaders() });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load progress');
  return data;
}

// Requests a cooperative stop of whatever's currently running for this
// project (a tracked sequential run, or a single ad-hoc publish/rerender
// call) — server/pseo/pseoRoutes.js's POST /stop-run. Returns immediately;
// the actual 'stopped' status lands on the next poll (fetchAutoRunStatus)
// once the in-flight work reaches its next cooperative checkpoint.
export async function stopPseoRun(projectId) {
  const res = await fetch('/api/pseo/stop-run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ projectId }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to stop');
  return data;
}

// Continues a sequential run from the earliest non-terminal entry (the
// route already exists server-side, pseoRoutes.js's POST /resume-run — this
// was the missing client wrapper). Fire-and-forget on the server side too;
// poll fetchAutoRunStatus() for progress.
export async function resumeAutoRunPseo(projectId) {
  const res = await fetch('/api/pseo/resume-run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ projectId }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to resume');
  return data;
}

// The OPTIONAL preview action — renders an entry's already-generated content
// as a self-contained HTML document. Never generates or publishes anything;
// 400s with a clear message if the page hasn't been generated yet.
export async function fetchPseoPreview(entryId) {
  const res = await fetch(`/api/pseo/preview/${entryId}`, { headers: await authHeaders() });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Preview is not available yet');
  return data;
}

// Custom domains (server/routes/domains.js, CLAUDE.md §15) — connecting a
// user's own domain (mycompany.com) to a generated site. All four are
// project/user-scoped server-side same as everything else in this file.

// Adds a domain to a project. Returns { domain: <row>, instructions: { type,
// name, value } } — the DNS record the user needs to set at their
// registrar. `instructions` is also re-derivable client-side from any
// domain row (is_apex/dns_target), so the UI doesn't need to hang on to
// this response specifically — see CustomDomainsSection.jsx.
export async function addCustomDomain(projectId, domain) {
  const res = await fetch('/api/domains', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ projectId, domain }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to add domain');
  return data;
}

// Every custom domain connected to a project.
export async function fetchCustomDomains(projectId) {
  const res = await fetch(`/api/domains/${projectId}`, { headers: await authHeaders() });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load custom domains');
  return data;
}

// Disconnects a domain entirely.
export async function deleteCustomDomain(id) {
  const res = await fetch(`/api/domains/${id}`, { method: 'DELETE', headers: await authHeaders() });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to remove domain');
  return data;
}

// Triggers an immediate DNS check for one domain. Returns { domain: <updated
// row>, dnsCheck: { verified, checkedRecords, detail } }.
export async function verifyCustomDomain(id) {
  const res = await fetch(`/api/domains/${id}/verify`, { method: 'POST', headers: await authHeaders() });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to check domain');
  return data;
}
