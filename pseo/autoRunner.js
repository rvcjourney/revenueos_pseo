import { supabase } from '../lib/supabase.js';
import { generatePlan } from './plannerAgent.js';
import { readSiteProfile } from './readSite.js';
import { analyzeContentGaps } from './contentGapAnalysis.js';
import { getContentForEntry, publishEntry } from './publishEntry.js';

// The PSEO Agent workflow (CLAUDE.md §16/§17): "Analyze -> plan -> generate
// EVERY requested page (batch) -> THEN publish page 1 -> publish page 2 ->
// ...". Generation and publishing are two DISTINCT, sequential phases inside
// runAutoRun() below — every page is generated (and its optional preview
// becomes available) before the first page is ever published, and once
// publishing starts it proceeds strictly one page at a time, each page's
// full publish -> deploy -> live-verification cycle completing before the
// next one begins. Deliberately NOT a new stage-tracked table like the main
// pipeline's STAGES (CLAUDE.md §7) — this reuses lpb_pseo_entries.
// generation_status (schema.sql) as the single source of per-page progress,
// and an in-memory `activeRuns` Set (same "in-memory Map of in-flight work"
// pattern as buildPoller.js's activePolls) as the single source of "is a run
// currently in progress for this project" — good enough for a
// fire-and-forget, single-server-instance background job, same convention as
// every other async pipeline stage in this codebase (CLAUDE.md §7's build
// poller, §14's PSEO scheduler).

const activeRuns = new Set(); // project ids with a run currently in progress

export function isAutoRunActive(projectId) {
  return activeRuns.has(projectId);
}

async function setEntryStatus(entryId, generation_status, generation_error = null) {
  const { error } = await supabase.from('lpb_pseo_entries').update({ generation_status, generation_error }).eq('id', entryId);
  if (error) console.error(`[pseo:auto-run] failed to update entry ${entryId} status to "${generation_status}":`, error);
}

// Restart recovery — the counterpart to buildPoller.js's
// resumeInterruptedPolls() (CLAUDE.md §7), for the exact same reason: the
// `activeRuns` Set above is in-memory only, so a server crash or restart
// (including a plain `node --watch` reload during development) mid-run
// silently abandons whatever page was mid-flight, stranding its row at
// 'queued'/'generating'/'publishing' forever — no code path ever revisits it
// once the process that owned it is gone. Called once at boot (server/
// index.js, right alongside resumeInterruptedPolls()), before `activeRuns`
// has ever had anything added to it: on a freshly-started process, ANY entry
// still sitting in one of these non-terminal statuses necessarily belongs to
// a run this process was never tracking, so there's no ambiguity to resolve
// (unlike buildPoller.js's version, which has to check whether a poll's
// original deadline has actually passed — there's no equivalent "maybe still
// legitimately in progress" case here). Marks each one `failed` with a clear,
// specific reason so it surfaces in the UI exactly like any other failure —
// retriable via the existing "Retry Page" button (PseoAgentRun.jsx), which
// already handles both "failed at generation" (regenerates from scratch) and
// "failed at publish" (reuses saved content) correctly.
export async function resumeInterruptedAutoRuns() {
  const STUCK_STATUSES = ['queued', 'generating', 'publishing'];
  const { data: stuckEntries, error } = await supabase
    .from('lpb_pseo_entries')
    .select('id, project_id, keyword, generation_status')
    .in('generation_status', STUCK_STATUSES);
  if (error) {
    console.error('[pseo:auto-run] resumeInterruptedAutoRuns() lookup failed:', error);
    return;
  }
  if (!stuckEntries?.length) return;

  console.log(
    `[pseo:auto-run] found ${stuckEntries.length} page(s) stranded by a server restart mid-run — marking failed so they're retriable`
  );
  for (const entry of stuckEntries) {
    console.log(`[pseo:auto-run] resuming — entryId=${entry.id} projectId=${entry.project_id} keyword="${entry.keyword}" wasAt="${entry.generation_status}"`);
    await setEntryStatus(
      entry.id,
      'failed',
      `Interrupted by a server restart while this page was "${entry.generation_status}" — click Retry Page to try again.`
    );
  }
}

// Starts the full sequential workflow for a project, fire-and-forget — NOT
// awaited by its caller (the POST /api/pseo/analyze-and-run route), same
// "register work and return immediately" pattern as startBuildPoll()
// (CLAUDE.md §7): the HTTP response goes back to the user right after this
// is called, and the actual generation/publish loop (which can take many
// minutes across several pages) runs independently afterward. Progress is
// polled via GET /api/pseo/auto-run-status/:projectId.
//
// Idempotency: if a run is already active for this project, this is a
// silent no-op — guards against a duplicate trigger (e.g. a double-submit)
// ever running two overlapping sequential publishes against the same
// project/repo at once.
export function startAutoRun({ project, userId, pagesToGenerate }) {
  if (activeRuns.has(project.id)) {
    console.log(`[pseo:auto-run] projectId=${project.id} — a run is already active, ignoring duplicate start`);
    return;
  }
  activeRuns.add(project.id);
  runAutoRun({ project, userId, pagesToGenerate })
    .catch((err) => {
      console.error(`[pseo:auto-run] projectId=${project.id} — unhandled error in run:`, err);
    })
    .finally(() => {
      activeRuns.delete(project.id);
    });
}

async function runAutoRun({ project, userId, pagesToGenerate }) {
  const LOG = `[pseo:auto-run:${project.id}]`;
  console.log(`${LOG} starting — pagesToGenerate=${pagesToGenerate}`);

  // --- Determine PSEO strategy/pages: generate ONE plan, capped to the
  // requested page count, reusing the exact same planning pipeline
  // (readSiteProfile -> Content Gap Analysis -> generatePlan) that
  // POST /api/pseo/plans already uses (CLAUDE.md §14) — no duplicated logic.
  const { data: latestPlan } = await supabase
    .from('lpb_pseo_plans')
    .select('month_index')
    .eq('project_id', project.id)
    .order('month_index', { ascending: false })
    .limit(1)
    .maybeSingle();
  const monthIndex = (latestPlan?.month_index || 0) + 1;

  const { data: priorEntries } = await supabase.from('lpb_pseo_entries').select('keyword, topic').eq('project_id', project.id);
  const existingKeywords = (priorEntries || []).map((e) => e.keyword).filter(Boolean);

  let siteProfile = null;
  let gapAnalysis = null;
  try {
    siteProfile = await readSiteProfile(project);
    gapAnalysis = await analyzeContentGaps({ project, siteProfile, existingEntries: priorEntries || [] });
  } catch (err) {
    console.error(`${LOG} site read / gap analysis failed unexpectedly — continuing without it:`, err);
  }

  let planEntries;
  try {
    console.log(`${LOG} generating plan — monthIndex=${monthIndex}`);
    planEntries = await generatePlan(
      {
        company_name: project.company_name,
        live_url: project.live_url,
        company_data: null,
        scraped_text: siteProfile?.externalContentText || null,
      },
      monthIndex,
      existingKeywords,
      gapAnalysis
    );
  } catch (err) {
    console.error(`${LOG} generatePlan failed — aborting run:`, err);
    return;
  }

  planEntries = (planEntries || []).slice(0, Math.max(1, pagesToGenerate));
  if (!planEntries.length) {
    console.error(`${LOG} planner returned zero entries — nothing to generate, aborting run`);
    return;
  }

  const { data: plan, error: planError } = await supabase
    .from('lpb_pseo_plans')
    .insert({ project_id: project.id, user_id: userId, month_index: monthIndex, status: 'active' })
    .select()
    .single();
  if (planError) {
    console.error(`${LOG} failed to insert plan — aborting run:`, planError);
    return;
  }

  const { data: insertedEntries, error: entriesError } = await supabase
    .from('lpb_pseo_entries')
    .insert(
      planEntries.map((entry) => ({
        plan_id: plan.id,
        project_id: project.id,
        user_id: userId,
        keyword: entry.keyword,
        topic: entry.topic,
        page_type: entry.page_type,
        seo_notes: entry.seo_notes,
        geo_notes: entry.geo_notes,
        aeo_notes: entry.aeo_notes,
        status: 'approved',
        generation_status: 'queued',
      }))
    )
    .select();
  if (entriesError) {
    console.error(`${LOG} failed to insert entries — aborting run:`, entriesError);
    return;
  }
  console.log(`${LOG} plan+entries created — planId=${plan.id} pages=${insertedEntries.length}`);

  // --- Phase 1/2 — GENERATE. Every requested page is generated as one batch
  // BEFORE any page is published (PSEO Agent's critical rule: "Generation is
  // batch. Publishing is sequential."). This intentionally replaces the
  // earlier per-page generate-then-immediately-publish interleaving — a page
  // is never published here, only its content is written and saved. One
  // page's generation failure never aborts the batch — it's marked failed
  // and the loop moves on; that page is simply skipped in the publishing
  // phase below (never silently retried as if it had succeeded).
  console.log(`${LOG} generation phase starting — ${insertedEntries.length} page(s)`);
  for (let i = 0; i < insertedEntries.length; i++) {
    const entry = insertedEntries[i];
    const progress = `${i + 1}/${insertedEntries.length}`;

    console.log(`${LOG} [generate ${progress}] generating — keyword="${entry.keyword}"`);
    await setEntryStatus(entry.id, 'generating');
    try {
      // Writes generated_content/page_blueprint onto the entry row — this is
      // exactly the checkpoint the "optional Preview" action reads from
      // (GET /api/pseo/preview/:entryId), so preview becomes available the
      // moment this resolves, well before publishing starts.
      await getContentForEntry({ project, entry, regenerate: false, logTag: LOG });
      await setEntryStatus(entry.id, 'generated');
    } catch (err) {
      console.error(`${LOG} [generate ${progress}] generation failed:`, err);
      await setEntryStatus(entry.id, 'failed', String(err.message || err));
    }
  }
  console.log(`${LOG} generation phase complete — ${insertedEntries.length} page(s) processed`);

  // --- Phase 2/2 — PUBLISH. Strictly sequential: page N's full publish ->
  // deploy -> live-verification cycle (publishEntry() below) completes
  // before page N+1 even starts, so exactly one page is ever mid-publish at
  // a time. A page that failed generation above (generation_status !==
  // 'generated') is skipped here, never attempted — its "failed" status
  // already reflects why.
  console.log(`${LOG} publishing phase starting`);
  for (let i = 0; i < insertedEntries.length; i++) {
    const entry = insertedEntries[i];
    const progress = `${i + 1}/${insertedEntries.length}`;

    // Re-fetch so publishEntry() sees the generated_content/page_blueprint
    // the generation phase just saved (the in-memory `entry` object predates
    // that write) and this page's current, up-to-date status.
    const { data: freshEntry, error: fetchError } = await supabase.from('lpb_pseo_entries').select('*').eq('id', entry.id).single();
    if (fetchError || !freshEntry) {
      console.error(`${LOG} [publish ${progress}] could not re-fetch entry, skipping:`, fetchError);
      continue;
    }
    if (freshEntry.generation_status !== 'generated') {
      console.log(`${LOG} [publish ${progress}] skipping — generation_status="${freshEntry.generation_status}" (not "generated")`);
      continue;
    }

    console.log(`${LOG} [publish ${progress}] publishing — keyword="${freshEntry.keyword}"`);
    await setEntryStatus(entry.id, 'publishing');
    try {
      const result = await publishEntry({ project, entry: freshEntry, regenerate: false, logTag: LOG });
      // result.live/result.committed are genuinely verified (see
      // publishEntry.js's publishToVerifiedTarget(), which independently
      // polls the real public URL before ever reporting `live: true`) — no
      // guess made here. A GitHub commit landing is NOT deployment success
      // (CLAUDE.md §16): `committed` (not `live`) is the correct, honest
      // terminal state whenever the commit succeeded but the page never
      // became reachable within the live-check's bounded timeout.
      let finalStatus;
      let finalError = null;
      if (result.published === false) {
        // publishEntry()'s own "no connected integration at all" branch —
        // content was generated but there was truly nowhere to publish it.
        finalStatus = 'failed';
        finalError = result.message || 'No publishing integration connected';
      } else if (result.live) {
        finalStatus = 'live';
      } else if (result.committed) {
        finalStatus = 'committed';
        finalError = result.verify?.detail || result.message || 'Committed to GitHub, but live verification did not succeed within the timeout.';
      } else {
        // The internal publishPage.js path (normal LPB-generated projects) —
        // that function already independently verifies liveness itself
        // before ever returning ok, so a successful, non-target result here
        // is already fully live, matching its existing guarantee.
        finalStatus = 'live';
      }
      await setEntryStatus(entry.id, finalStatus, finalError);
      console.log(`${LOG} [publish ${progress}] result — status=${finalStatus} liveUrl=${result.liveUrl || '(none)'}`);
    } catch (err) {
      console.error(`${LOG} [publish ${progress}] publish failed:`, err);
      await setEntryStatus(entry.id, 'failed', String(err.message || err));
    }
  }

  console.log(`${LOG} complete — ${insertedEntries.length} page(s) processed`);
}
