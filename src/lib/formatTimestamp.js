// Exact date+time formatting for "Last edited"/"Live since" displays
// (pages/PseoAgentRun.jsx) — a fresh, small, shared file rather than folded
// into an existing one, since this is genuinely new, standalone formatting
// logic (see lib/pseoStatus.js for this codebase's own "own file only if
// shared" precedent).
//
// Uses the browser's own locale (`undefined` locale argument) rather than a
// hardcoded one, so the displayed format matches whatever the viewer's
// browser is already configured for.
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

const RELATIVE_UNITS = [
  ['year', 31536000],
  ['month', 2592000],
  ['week', 604800],
  ['day', 86400],
  ['hour', 3600],
  ['minute', 60],
];

// "3 hours ago" / "2 days ago" — for compact activity-feed rows, where the
// exact-timestamp format above reads too long. Same null-for-missing
// convention as formatExactTimestamp(). Uses Intl.RelativeTimeFormat (no
// new dependency) rather than a hand-rolled "time ago" implementation.
export function formatRelativeTime(isoString) {
  if (!isoString) return null;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;
  const seconds = Math.round((date.getTime() - Date.now()) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 45) return 'just now';
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  for (const [unit, secondsInUnit] of RELATIVE_UNITS) {
    if (abs >= secondsInUnit) {
      return rtf.format(Math.round(seconds / secondsInUnit), unit);
    }
  }
  return rtf.format(Math.round(seconds / 60), 'minute');
}
