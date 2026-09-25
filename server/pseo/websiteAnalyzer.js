import { readSiteProfile, detectWebsiteTechnology } from './readSite.js';
import { detectHostingProvider } from './hostingDetection.js';

// Phase 1 of the universal Website Analyzer + Adapter architecture — a pure
// MERGE layer over three detectors that already exist and already work:
//   - readSite.js:readSiteProfile()               (repo/URL structural profile)
//   - readSite.js:detectWebsiteTechnology()        ("Stage 1" tech fingerprint)
//   - hostingDetection.js:detectHostingProvider()  ("Stage 2" hosting signals)
//
// This file adds NO new detection logic — it only calls the above exactly as
// they already exist and normalizes their combined output into one
// WebsiteProfile. It has ZERO production callers today, deliberately: it is
// not wired into publishEntry.js, publishTargets.js, any publisher, or any
// route in this phase. Same "never throw, always the same shape, describe
// what happened in errors/warnings" convention every detector above already
// follows.

const CONFIDENCE_RANK = { low: 0, medium: 1, high: 2 };

// Exported on its own (same convention as deploymentAdapterSelection.js's
// selectDeploymentAdapter() / wordCountTarget.js's computeCeiling() — a small
// pure decision function kept directly testable) so the confidence rollup can
// be unit-tested against every technology/hosting combination without having
// to coax the real detectors into every confidence tier via fetch mocking.
//
// Rules (as specified): if either confidence is 'low', the rollup is 'low';
// otherwise the rollup is the LOWER of the two; if hosting is unavailable
// (null/undefined), the rollup is technology's own confidence, unmodified —
// never a fabricated "combined" score computed from a single input.
export function rollupConfidence(technologyConfidence, hostingConfidence) {
  if (!technologyConfidence) return null;
  if (!hostingConfidence) return technologyConfidence;
  if (technologyConfidence === 'low' || hostingConfidence === 'low') return 'low';
  const techRank = CONFIDENCE_RANK[technologyConfidence] ?? 0;
  const hostRank = CONFIDENCE_RANK[hostingConfidence] ?? 0;
  return techRank <= hostRank ? technologyConfidence : hostingConfidence;
}

// detectWebsiteTechnology()/detectHostingProvider() both need `owner`/
// `repoName` as separate arguments, but the only place that combination is
// actually stored is `project.github_repo` ("<org>/repo"). readSiteProfile()
// parses this exact same string the exact same way internally — this is that
// same trivial parsing, duplicated here only because those two functions
// don't accept a `project` object directly, and readSiteProfile() itself
// isn't set up to hand its own already-parsed org/repoName back out.
export function deriveRepoCoordinates(project) {
  if (!project?.github_repo || typeof project.github_repo !== 'string') return null;
  const slashIdx = project.github_repo.indexOf('/');
  if (slashIdx <= 0) return null;
  return {
    owner: project.github_repo.slice(0, slashIdx),
    repoName: project.github_repo.slice(slashIdx + 1),
    ref: project.last_pushed_commit || 'HEAD',
  };
}

// Same shape readSite.js's own techResult() already produces for its own
// "couldn't check" cases — used here only when there's no repo to call the
// real detector against at all, so a caller reading `technology` off the
// returned profile can't tell (and doesn't need to tell) the difference
// between "the real detector ran and found nothing" and "there was nothing
// to run the real detector against."
function unavailableTechnologyResult(reason) {
  return { technology: 'unknown', confidence: 'low', matchedPath: null, reason };
}

export async function analyzeWebsite({ project, headers } = {}) {
  const errors = [];
  const warnings = [];

  // 1. Structural profile. readSiteProfile() already dispatches internally
  // on project.source_url vs project.github_repo vs neither, and is already
  // documented + tested as never throwing — this try/catch exists purely as
  // this analyzer's own required defensive layer (per its error-handling
  // spec), not because readSiteProfile() is expected to need it.
  //
  // `headers` is deliberately NOT forwarded to readSiteProfile(): its
  // GitHub-repo branch ignores its own second `options` argument entirely
  // and always uses this app's own central githubHeaders() (confirmed by
  // reading it) — forwarding a caller-supplied `headers` there would
  // silently do nothing, so this calls it exactly the way every existing
  // caller in this codebase already does.
  let siteProfile;
  try {
    siteProfile = await readSiteProfile(project);
  } catch (err) {
    errors.push(`readSiteProfile() failed: ${err.message}`);
    siteProfile = null;
  }
  const profile = siteProfile && typeof siteProfile === 'object' ? siteProfile : {};
  if (Array.isArray(profile.errors)) errors.push(...profile.errors);

  // 2. Technology + hosting. Both need owner/repoName, which only exists
  // once this project has a synced GitHub repo.
  const repoCoords = deriveRepoCoordinates(project);
  const liveUrl = project?.source_url || project?.live_url || null;
  const logId = project?.github_repo || (project?.id ? `project:${project.id}` : undefined);

  let technology;
  if (repoCoords) {
    try {
      technology = await detectWebsiteTechnology({
        owner: repoCoords.owner,
        repoName: repoCoords.repoName,
        ref: repoCoords.ref,
        headers,
        logId,
      });
    } catch (err) {
      errors.push(`detectWebsiteTechnology() failed: ${err.message}`);
      technology = unavailableTechnologyResult(`Detection threw: ${err.message}`);
    }
  } else {
    warnings.push('No github_repo stored for this project — website technology could not be checked.');
    technology = unavailableTechnologyResult('No github_repo stored for this project.');
  }

  // Hosting can still be meaningfully checked from a live URL alone (its own
  // live-header/DNS signals need no repo access at all) — reusing
  // detectHostingProvider()'s own already-designed graceful degradation
  // ("could not fetch the repo tree — continuing with live-URL/DNS signals
  // only") rather than this file re-deciding which signal sources to try.
  // Only skipped entirely when there is neither a repo nor a live URL to
  // look at, in which case there is nothing for the real detector to do —
  // per the spec, hosting stays `null` here rather than a fabricated result.
  let hosting = null;
  if (repoCoords || liveUrl) {
    try {
      hosting = await detectHostingProvider({
        owner: repoCoords?.owner,
        repoName: repoCoords?.repoName,
        ref: repoCoords?.ref || 'HEAD',
        headers,
        liveUrl,
        logId,
      });
    } catch (err) {
      errors.push(`detectHostingProvider() failed: ${err.message}`);
      hosting = null;
    }
  } else {
    warnings.push('No repository or live URL available for this project — hosting could not be checked.');
  }

  // 3. Merge into the normalized WebsiteProfile. Every field below is a
  // direct pass-through — or, for `technology`/`chrome`, a field rename/
  // regroup only — of what the three detectors above already returned;
  // nothing here is invented or independently re-derived.
  return {
    technology: {
      value: technology.technology,
      confidence: technology.confidence,
      matchedPath: technology.matchedPath,
      reason: technology.reason,
    },
    hosting: hosting
      ? {
          provider: hosting.provider,
          confidence: hosting.confidence,
          signals: hosting.signals,
          reason: hosting.reason,
        }
      : null,

    framework: profile.framework ?? null,
    appDir: profile.appDir ?? null,
    routingFile: profile.routingFile ?? null,
    existingPages: profile.existingPages ?? [],
    componentConventions: profile.componentConventions ?? null,

    contentStructure: profile.blogStructure ?? null,

    // Repo-based chrome (headerComponentPath/etc.) and URL-based chrome
    // (externalChrome's captured markup) are mutually exclusive today — only
    // one is ever populated per project — so both are folded into the same
    // three slots below without inventing a value neither source provided.
    chrome: {
      header: {
        componentPath: profile.headerComponentPath ?? null,
        export: profile.headerExport ?? null,
        html: profile.externalChrome?.headerHtml ?? null,
      },
      footer: {
        componentPath: profile.footerComponentPath ?? null,
        export: profile.footerExport ?? null,
        html: profile.externalChrome?.footerHtml ?? null,
      },
      layout: {
        componentPath: profile.layoutComponentPath ?? null,
        export: profile.layoutExport ?? null,
        composition: profile.chromeComposition ?? null,
      },
      designTokens: profile.themeTokens ?? profile.externalChrome?.designTokens ?? null,
    },

    confidence: rollupConfidence(technology.confidence, hosting?.confidence ?? null),

    errors,
    warnings,
  };
}
