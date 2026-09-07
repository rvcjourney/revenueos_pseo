// Turns a GET /auto-run-status/:projectId response into a short
// { label, tone } summary — shared by Dashboard.jsx's project cards and
// ProjectSwitcher.jsx's dropdown rows, both of which need the exact same
// "what's happening with this project right now" read on a project's
// entries. Extracted to its own file specifically because it's now used in
// 2+ places (matches this codebase's own "own file only if shared" rule).
// Never throws — a missing/failed status fetch degrades to "Unknown", same
// "always the same shape, problems recorded" convention the backend uses.

// 'stopped' (user-cancelled) and 'verification_failed' (a definitive,
// non-retryable live-verification failure — see liveCheck.js's
// classifyDefiniteFailure()) both belong here too: both are resolved,
// non-running outcomes exactly like 'live'/'committed'/'failed' — without
// them a stopped or verification-failed project would read as stuck
// "Generating…" here forever, since nothing else ever moves it off that
// entry's current status.
const TERMINAL_STATUSES = new Set(['live', 'committed', 'stopped', 'verification_failed', 'failed']);

export function summarizeRunStatus(statusResult) {
  if (!statusResult) return { label: 'Unknown', tone: 'neutral' };

  const entries = statusResult.entries || [];
  const running = Boolean(statusResult.running);

  if (!entries.length) {
    return running ? { label: 'Analyzing…', tone: 'running' } : { label: 'No pages yet', tone: 'neutral' };
  }

  const doneCount = entries.filter((e) => TERMINAL_STATUSES.has(e.generation_status)).length;
  const liveCount = entries.filter((e) => e.generation_status === 'live').length;
  const failedCount = entries.filter((e) => e.generation_status === 'failed').length;
  const stoppedCount = entries.filter((e) => e.generation_status === 'stopped').length;
  const idleCount = entries.filter((e) => e.generation_status === 'idle').length;

  // A batch sitting entirely at 'idle' hasn't been finalized at the keyword-
  // review gate yet — nothing has started, so calling it "Generating 0/N"
  // (the fallback below) is actively misleading; it reads as active work in
  // progress when really nothing can move until the user reviews it.
  if (!running && idleCount === entries.length) {
    return { label: `Awaiting review (${idleCount})`, tone: 'neutral' };
  }
  if (running || doneCount < entries.length) {
    return { label: `Generating ${doneCount}/${entries.length}`, tone: 'running' };
  }
  if (failedCount > 0) {
    return { label: `${liveCount} live, ${failedCount} failed`, tone: 'failed' };
  }
  // Distinct from "Needs attention" below — a deliberate pause the user
  // asked for, not a problem. Only reached once every entry is genuinely
  // terminal and none are outright failed, so stoppedCount > 0 here really
  // does mean "still paused," not "already resumed."
  if (stoppedCount > 0 && liveCount === 0) {
    return { label: `Stopped — ${stoppedCount} page${stoppedCount === 1 ? '' : 's'} paused`, tone: 'neutral' };
  }
  if (liveCount === 0) {
    return { label: 'Needs attention', tone: 'failed' };
  }
  return { label: `${liveCount} page${liveCount === 1 ? '' : 's'} live`, tone: 'live' };
}
