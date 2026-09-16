// Centralized word-count-target resolution/validation — shared by
// pagePlanner.js (outline sizing prompt), contentWriter.js (per-section
// budget math), seoValidation.js (the "too long" penalty), publishEntry.js
// (reads the entry's stored value once), and pseoRoutes.js (validates a
// user-submitted value before it's ever saved). One centralized place for
// "is this range safe to use, and what's the hard ceiling that implies" —
// never duplicated per-file, same reasoning as themeResolution.js's own
// header comment for the PSEO GitHub renderer's design-token resolution.
//
// Nothing here is specific to any one project/entry — every function is
// driven entirely by its arguments, so the same logic works for a brand-new
// custom range, a predefined UI option, or the total absence of a stored
// target (which every existing entry has, and must keep working exactly as
// it did before this feature existed).

// Hard product limit — the user can never configure a maximum above this,
// regardless of predefined option or custom range (PSEO Agent's own feature
// spec: "Absolute maximum: 4,000 words. This is a hard limit."). Also caps
// the CEILING computed below, so a custom range with max=4000 never lets
// content-writer/validation reach past 4000 either via the tolerance buffer.
export const ABSOLUTE_MAX_WORDS = 4000;

// The exact tolerance this codebase already used before this feature
// existed: MAX_TOTAL_WORDS (1400) minus the old DEFAULT_RANGE.max (1200) =
// 200. Expressing the ceiling as "max + this buffer" (rather than a second
// independent hardcoded number) is what makes the DEFAULT case below
// byte-for-byte backward compatible — a range with no explicit target still
// resolves to the exact same 1000-1200/1400 behavior every existing entry
// already has.
const CEILING_BUFFER = 200;

const MIN_ALLOWED_WORDS = 100; // a "range" below this isn't a meaningful page-length target

// The hard stop content-writer's budget math and seoValidation's "too long"
// penalty both use — always `max + buffer`, capped at the absolute limit, so
// a custom range near 4,000 can never push either stage past it.
export function computeCeiling(max) {
  return Math.min(max + CEILING_BUFFER, ABSOLUTE_MAX_WORDS);
}

// Validates a raw { min, max } candidate — used both for a predefined UI
// option (which always passes) and a user-typed custom range (which might
// not). Returns { valid: true, value: { min, max } } or { valid: false,
// error }. Deliberately strict about type (real integers, not "1000" or
// 1000.5) — a malformed value here would otherwise silently corrupt the
// prompt text/budget math several stages downstream, far from where the bad
// input actually came from.
export function validateWordCountTarget(raw) {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'wordCountTarget must be an object with min/max' };
  }
  const { min, max } = raw;
  if (!Number.isInteger(min) || !Number.isInteger(max)) {
    return { valid: false, error: 'min and max must be whole numbers (no decimals)' };
  }
  if (min <= 0 || max <= 0) {
    return { valid: false, error: 'min and max must be positive' };
  }
  if (min < MIN_ALLOWED_WORDS) {
    return { valid: false, error: `minimum word count must be at least ${MIN_ALLOWED_WORDS}` };
  }
  if (max > ABSOLUTE_MAX_WORDS) {
    return { valid: false, error: `maximum word count cannot exceed ${ABSOLUTE_MAX_WORDS}` };
  }
  if (min > max) {
    return { valid: false, error: 'minimum cannot be greater than maximum' };
  }
  // A single exact word count isn't a range, and this pipeline only ever
  // targets a range (content-writer's own per-section budgeting has real
  // variance, never an exact total) — rejecting min===max avoids implying a
  // precision this system doesn't provide. Documented product decision, not
  // an accident: see wordCountTarget.test.js for the exact boundary this
  // enforces.
  if (min === max) {
    return { valid: false, error: 'minimum and maximum must differ — PSEO Agent targets a range, not an exact word count' };
  }
  return { valid: true, value: { min, max } };
}

// Resolves an entry's stored word_count_target (or null/undefined/invalid)
// into the { min, max, ceiling } shape planPage()/writePageContent()/
// validatePage() actually consume. Returns null when there's no usable
// explicit target — callers must fall back to their own existing default
// logic (contentWriter.js's pageType-based pickTargetRange()) exactly as
// before this feature existed; this function is deliberately never the
// source of that default itself, so the default stays defined in exactly
// one place (contentWriter.js), not duplicated here.
//
// A stored-but-invalid value (should never happen via the validated write
// path, but a defensive read-time guard costs nothing) degrades to null
// rather than throwing — a corrupted field must never break generation for
// an otherwise-fine entry.
export function resolveWordCountTarget(rawTarget) {
  if (!rawTarget) return null;
  const { valid, value } = validateWordCountTarget(rawTarget);
  if (!valid) {
    console.warn(`[pseo:word-count-target] stored word_count_target is invalid (${JSON.stringify(rawTarget)}) — falling back to the default range`);
    return null;
  }
  return { ...value, ceiling: computeCeiling(value.max) };
}
