// Pure decision function — "Adapter Selection" (Final Stage: Deployment
// Integration). Takes Stage 1 (readSite.js's detectWebsiteTechnology) and
// Stage 2 (hostingDetection.js's detectHostingProvider) results and decides
// which deployment adapter, if any, is safe to use. Deliberately a pure
// function with no I/O of its own — every side effect (the actual detection
// calls, the actual deploy) happens elsewhere — so it can be unit-tested in
// total isolation and reused anywhere a selection decision is needed.
//
// NEVER GUESSES: hosting must be a real, non-"unknown", non-"low"-confidence
// result before any adapter is selected — "never deploy based on a
// low-confidence hosting guess" is enforced here exactly the same way
// hostingDetection.js's own detector already enforces "never guess" for
// DETECTION, since a caller could in principle pass in a stale/synthetic
// Stage 2 result. Selection is driven ENTIRELY by `hosting.provider`, never
// by `technology.technology` — WordPress TECHNOLOGY must never be read as
// implying WordPress HOSTING (this module's one hard rule, mirroring the
// rule hostingDetection.js's own detector already follows for itself).
//
// This function only ever governs the "no verified connection exists yet,
// what should we suggest/request credentials for" case (CLAUDE.md's pipeline
// diagram, step 3-4) — an ALREADY-VERIFIED, explicitly-connected publish
// target (lpb_pseo_publish_targets, status='verified') is authoritative on
// its own and is used directly by publishTargets.js's dispatch without
// re-running this check; a user's own deliberate, verified choice is not a
// "guess" this function needs to re-approve.

const PROVIDER_TO_METHOD = {
  vercel: 'vercel',
  vps: 'vps',
  'wordpress-hosting': 'wordpress',
};

export function selectDeploymentAdapter({ technology, hosting }) {
  if (!hosting || hosting.provider === 'unknown') {
    return { method: null, confidence: null, reason: 'Hosting provider is unknown — refusing to guess a deployment target.' };
  }
  if (hosting.confidence === 'low') {
    return {
      method: null,
      confidence: null,
      reason: `Hosting confidence is low (${hosting.reason || 'insufficient evidence'}) — never deploying based on a low-confidence guess.`,
    };
  }

  const method = PROVIDER_TO_METHOD[hosting.provider];
  if (!method) {
    return { method: null, confidence: null, reason: `No deployment adapter exists yet for hosting provider "${hosting.provider}".` };
  }

  let reason = `Hosting detected as "${hosting.provider}" (${hosting.confidence} confidence) — selecting the "${method}" adapter.`;

  // Technology is never a selection input — only ever a note, and only when
  // it disagrees with the hosting-driven choice in a way worth flagging.
  // An "unsupported"/unknown technology never blocks selection at all: the
  // existing graceful fallback for unsupported technology lives elsewhere
  // (publishEntry.js's own no-integration message) and is unaffected by
  // this function returning a method regardless of technology.
  if (technology?.technology && technology.technology !== 'unknown') {
    const mismatch =
      (hosting.provider === 'wordpress-hosting' && technology.technology !== 'wordpress') ||
      (technology.technology === 'wordpress' && hosting.provider !== 'wordpress-hosting');
    if (mismatch) {
      reason += ` Note: detected technology ("${technology.technology}") does not directly imply this hosting provider — selection is based on hosting evidence alone, never on technology.`;
    }
  }

  return { method, confidence: hosting.confidence, reason };
}
