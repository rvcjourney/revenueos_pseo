import { selectDeploymentAdapter } from './deploymentAdapterSelection.js';
import { STANDARD_ADAPTERS } from './adapterContract.js';

// Phase 3 of the universal Website Analyzer + Adapter architecture — the
// DYNAMIC ADAPTER RESOLVER only. This file SELECTS an adapter; it never
// publishes, deploys, writes, commits, or verifies anything itself — zero
// network/filesystem/Supabase access anywhere in this file (confirmed by
// its own architectural-boundary tests). It has ZERO production callers
// today, deliberately: not wired into publishEntry.js, publishPage.js,
// publishTargets.js, server/index.js, or any route in this phase.
//
// Reuses deploymentAdapterSelection.js:selectDeploymentAdapter() UNCHANGED
// rather than re-deriving its decision rules. That function is already the
// correct, already-tested answer to "given technology+hosting, which
// deployment method is safe to use" — it never guesses on unknown/low-
// confidence hosting, decides from hosting evidence alone, and treats
// technology only as an explanatory note, never a selection input.
// Duplicating that logic here would risk it silently drifting out of sync
// with its own test suite; this file is only the bridge between Phase 1's
// WebsiteProfile shape and that existing function, plus a lookup into
// Phase 2's STANDARD_ADAPTERS registry.
//
// GitHub is deliberately NEVER resolved here. selectDeploymentAdapter()'s
// own PROVIDER_TO_METHOD map has no 'github' entry (confirmed by reading
// it) — GitHub is not a hosting provider this codebase's hosting detector
// can ever report; it is a source connection a user explicitly makes
// (publishTargets.js's SOURCE_METHODS), orthogonal to where a site is
// actually served from. Inventing a "high technology confidence implies a
// GitHub repo" heuristic here would be exactly the guessed mapping this
// phase is told not to add, so a WebsiteProfile alone — however confidently
// it identifies a React/Vite or WordPress technology — can never resolve to
// the github adapter through this function. This matches real production
// dispatch: GitHub is only ever selected by an explicit, user-verified
// connection, never inferred from a site's detected technology.
//
// `profile.confidence` (Phase 1's own technology+hosting rollup) is
// deliberately NOT used as an extra gate here. Using it would reintroduce
// exactly the technology/hosting conflation selectDeploymentAdapter()'s own
// tests already guard against — e.g. a confidently-detected Vercel hosting
// signal must still resolve to vercel even when the site's OWN technology
// is unknown/low-confidence, since deployment-target selection is hosting-
// driven only. The resolver's own `confidence` field below always reflects
// hosting's confidence specifically (what selectDeploymentAdapter() itself
// based the decision on), not the blended rollup.

// Phase 1's WebsiteProfile renames the raw detector's own `technology` field
// to `value` (`profile.technology = {value, confidence, matchedPath,
// reason}`) so the outer/inner key isn't the same word twice.
// selectDeploymentAdapter() predates that rename and still reads
// `technology.technology` internally (readSite.js's own techResult() shape)
// — this bridges the two shapes back for it, at this boundary only;
// deploymentAdapterSelection.js itself is untouched.
function toRawTechnologyShape(profileTechnology) {
  if (!profileTechnology || typeof profileTechnology !== 'object') return null;
  return {
    technology: profileTechnology.value,
    confidence: profileTechnology.confidence,
    matchedPath: profileTechnology.matchedPath,
    reason: profileTechnology.reason,
  };
}

// Result shape is deliberately minimal: `adapter`/`method` (what a caller
// actually needs to act on), `confidence`/`reason` (what makes the decision
// explainable). No `candidates` field — the underlying decision this reuses
// has no ranked-candidate concept of its own (detectHostingProvider() already
// resolved hosting to one winner before this ever runs), so adding one here
// would be structure invented on top of a single-path decision, not
// something this resolver actually derives.
export function resolveAdapter(profile) {
  const decision = selectDeploymentAdapter({
    technology: toRawTechnologyShape(profile?.technology),
    hosting: profile?.hosting ?? null,
  });

  if (!decision.method) {
    return { adapter: null, method: null, confidence: null, reason: decision.reason };
  }

  const adapter = STANDARD_ADAPTERS[decision.method];
  if (!adapter) {
    // Genuinely defensive only — every method selectDeploymentAdapter() can
    // return today (vercel/vps/wordpress) already has a STANDARD_ADAPTERS
    // entry (Phase 2). This exists so a future hosting provider added to
    // one file without also being registered in the other fails loudly and
    // safely here, rather than silently resolving to an adapter that
    // doesn't exist.
    return {
      adapter: null,
      method: null,
      confidence: null,
      reason: `selectDeploymentAdapter() chose "${decision.method}", but no STANDARD_ADAPTERS entry exists for it.`,
    };
  }

  return { adapter, method: decision.method, confidence: decision.confidence, reason: decision.reason };
}
