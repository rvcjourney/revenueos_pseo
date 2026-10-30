import { randomUUID } from 'node:crypto';
import { getSettings, reserveCredits, useCredits, returnCredits } from './creditService.js';
import { pageComponents, creditsForComponents, deliveredComponents } from './creditRules.js';
import { isLpbEmbedRequest } from '../lib/requestContext.js';

// LPB's own credit system doesn't exist yet (TODO: once it does, route LPB
// usage through IT here instead of a blanket skip) — until then, LPB users
// never touch this product's credits at all, decided two independent ways
// so it covers both a live request AND background work with no request at
// all (autoRunner.js, scheduler.js):
//  - project.is_lpb_project: a plain column only LPB's own backend ever
//    sets (never reachable from this app's own UI/API) — the one signal
//    background jobs can see, since they only ever have `project`.
//  - isLpbEmbedRequest(): true for the lifetime of a request that carried
//    the valid X-LPB-Embed-Secret header (server/lib/requestContext.js,
//    set by middleware in server/index.js) — covers a request for a
//    project that isn't flagged yet.
function isLpbProject(project) {
  return Boolean(project?.is_lpb_project) || isLpbEmbedRequest();
}

// The one place the page pipeline talks to credits. Wraps a unit of AI work
// (a page generation, extra parts added to a saved page, a section rewrite)
// in hold → use / return:
//
//   - hold before the work starts (refused only in enforce mode, never for
//     internal accounts);
//   - use when the work succeeds, charging only what was actually delivered
//     (an image or interactive CTA that was not produced is not charged);
//   - return when the work throws (generation failed, run stopped).
//
// `creditKey` makes the hold idempotent: the same key always maps to the
// same hold, so a retried call (e.g. the quality-check rewrite inside one
// publish, or the auto-runner's generate-then-publish of one page) is
// charged once. The project owner is charged — scheduled and auto-run work
// has no logged-in user.
//
// Credits must never break generation by accident: in 'off'/'shadow' mode
// every credit error is logged and the work runs anyway.

export class InsufficientCreditsError extends Error {
  constructor({ needed, available }) {
    super(`Not enough credits: this needs ${needed} credit(s) and ${available} are available.`);
    this.name = 'InsufficientCreditsError';
    this.code = 'insufficient_credits';
    this.status = 402;
    this.needed = needed;
    this.available = available;
  }
}

export function newCreditKey(prefix) {
  return `${prefix}:${randomUUID()}`;
}

async function runWithHold({ userId, credits, breakdown, key, operation, entryId, projectId, logTag, work, finalCharge, deps }) {
  const reserve = deps.reserveCredits || reserveCredits;
  const use = deps.useCredits || useCredits;
  const giveBack = deps.returnCredits || returnCredits;

  let hold = { ok: true, skipped: true };
  try {
    hold = await reserve({ userId, credits, key, operation, entryId, projectId, breakdown });
  } catch (err) {
    console.error(`${logTag} credits: hold failed — continuing without credits: ${err.message}`);
  }
  if (!hold.ok) {
    if (hold.reason === 'insufficient_credits') throw new InsufficientCreditsError({ needed: hold.needed ?? credits, available: hold.available ?? 0 });
    throw Object.assign(new Error('Credits are temporarily unavailable. Please try again shortly.'), { status: 503, code: hold.reason });
  }
  if (hold.reservationId) console.log(`${logTag} credits: held ${credits} (${operation})${hold.wouldBlock ? ' — shadow: balance too low, would have been blocked' : ''}`);

  let result;
  try {
    result = await work();
  } catch (err) {
    if (hold.reservationId) {
      await giveBack(hold, err?.stoppedByUser ? 'stopped' : 'failed');
      console.log(`${logTag} credits: returned ${credits} — ${err.message?.slice(0, 120)}`);
    }
    throw err;
  }

  if (hold.reservationId) {
    const { credits: finalCredits, breakdown: finalBreakdown } = finalCharge(result);
    const used = await use(hold, { finalCredits, breakdown: finalBreakdown });
    if (used.ok) console.log(`${logTag} credits: used ${used.credits ?? finalCredits}${finalCredits < credits ? ` of ${credits} held (undelivered parts not charged)` : ''}`);
  }
  return result;
}

// Fresh page generation (new page or regenerate). `generate` returns the
// generated content object.
export async function chargePageGeneration({ project, entry, creditKey, operation = 'page', logTag, generate, contentOf = (r) => r, deps = {} }) {
  const settings = await (deps.getSettings || getSettings)();
  if (isLpbProject(project) || settings.mode === 'off' || !project?.user_id) return generate();
  const requested = pageComponents(project);
  const { total, breakdown } = creditsForComponents(requested, settings.componentCredits);
  return runWithHold({
    userId: project.user_id,
    credits: total,
    breakdown,
    key: creditKey || newCreditKey(`page:${entry.id}`),
    operation,
    entryId: entry.id,
    projectId: project.id,
    logTag,
    work: generate,
    finalCharge: (result) => {
      const { total, breakdown: delivered } = creditsForComponents(deliveredComponents(requested, contentOf(result)), settings.componentCredits);
      return { credits: total, breakdown: delivered };
    },
    deps,
  });
}

// Extra parts generated onto an already-saved page because the project's
// settings changed (e.g. Image 2 or the interactive CTA added later). Only
// the added parts are charged; re-publishing saved content is free.
// `added` = { images: n, interactive_cta: bool }; `generate` returns content.
export async function chargeAddedParts({ project, entry, added, creditKey, logTag, generate, deps = {} }) {
  const settings = await (deps.getSettings || getSettings)();
  const parts = { toc: false, sticky_cta: false, interactive_cta: Boolean(added?.interactive_cta), images: Number(added?.images) || 0 };
  if (isLpbProject(project) || settings.mode === 'off' || !project?.user_id || (!parts.interactive_cta && !parts.images)) return generate();
  const extra = (components) => {
    const { breakdown } = creditsForComponents(components, settings.componentCredits);
    const onlyAdded = breakdown.filter((b) => b.component !== 'content');
    return { credits: onlyAdded.reduce((t, b) => t + b.credits, 0), breakdown: onlyAdded };
  };
  const { credits, breakdown } = extra(parts);
  return runWithHold({
    userId: project.user_id,
    credits,
    breakdown,
    key: creditKey || newCreditKey(`extras:${entry.id}`),
    operation: 'page',
    entryId: entry.id,
    projectId: project.id,
    logTag,
    work: generate,
    finalCharge: (content) => {
      const madeImages = Math.max(0, (content?.images?.length || 0) - (added?.existingImages || 0));
      return extra({ ...parts, images: Math.min(parts.images, madeImages), interactive_cta: parts.interactive_cta && Boolean(content?.cta?.interactive?.questions?.length) });
    },
    deps,
  });
}

// Single-section rewrite (flat credits from settings).
export async function chargeSectionRewrite({ project, entry, creditKey, logTag, rewrite, deps = {} }) {
  const settings = await (deps.getSettings || getSettings)();
  if (isLpbProject(project) || settings.mode === 'off' || !project?.user_id) return rewrite();
  const credits = settings.sectionRewriteCredits;
  const breakdown = [{ component: 'section_rewrite', label: 'Section rewrite', credits }];
  return runWithHold({
    userId: project.user_id,
    credits,
    breakdown,
    key: creditKey || newCreditKey(`section:${entry.id}`),
    operation: 'section_rewrite',
    entryId: entry.id,
    projectId: project.id,
    logTag,
    work: rewrite,
    finalCharge: () => ({ credits, breakdown }),
    deps,
  });
}

// Batch pre-check: would `pages` new pages fit? Never throws; in shadow mode
// it only reports. Returns { ok, needed, available, perPage, mode }.
export async function checkBatchCredits({ project, pages, deps = {} }) {
  try {
    const settings = await (deps.getSettings || getSettings)();
    if (isLpbProject(project) || settings.mode === 'off' || !project?.user_id || !pages) return { ok: true, mode: settings.mode };
    const perPage = creditsForComponents(pageComponents(project), settings.componentCredits).total;
    const account = await (deps.getAccount || (await import('./creditService.js')).getAccount)(project.user_id);
    const needed = perPage * pages;
    const fits = account.isInternal || account.available >= needed;
    return { ok: fits || settings.mode !== 'enforce', fits, needed, available: account.available, perPage, mode: settings.mode, internal: account.isInternal };
  } catch (err) {
    console.error(`[credits] batch check failed — not blocking: ${err.message}`);
    return { ok: true, error: err.message };
  }
}
