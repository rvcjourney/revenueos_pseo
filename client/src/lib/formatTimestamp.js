// Exact date+time formatting for "Last edited"/"Live since" displays
// (PseoAgentRun.jsx, PseoPageEditor.jsx) — a fresh, small, shared file
// rather than folding into hooks/useGenerationProgress.js, which is
// otherwise entirely scoped to the unrelated main site-builder pipeline
// (STAGES/FRIENDLY_PHASES) and only exports an ELAPSED-duration formatter,
// not an exact-timestamp one.
//
// Uses the browser's own locale (`undefined` locale argument) rather than a
// hardcoded one, so the displayed format matches whatever the viewer's
// browser is already configured for — this happens to render like the
// user-facing example ("Aug 31, 2026, 10:42:18 PM") in an en-US browser, but
// intentionally isn't hardcoded to that locale specifically.
const FORMAT_OPTIONS = {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
};

// Returns null (not a placeholder string) for a missing/invalid timestamp so
// callers can decide their own "not set yet" copy rather than this function
// guessing one.
export function formatExactTimestamp(isoString) {
  if (!isoString) return null;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, FORMAT_OPTIONS).format(date);
}
