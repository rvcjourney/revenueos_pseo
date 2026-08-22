// Turns a GET /auto-run-status/:projectId response into a short
// { label, tone } summary — shared by Dashboard.jsx's project cards and
// ProjectSwitcher.jsx's dropdown rows, both of which need the exact same
// "what's happening with this project right now" read on a project's
// entries. Extracted to its own file specifically because it's now used in
// 2+ places (matches this codebase's own "own file only if shared" rule).
// Never throws — a missing/failed status fetch degrades to "Unknown", same
// "always the same shape, problems recorded" convention the backend uses.

const TERMINAL_STATUSES = new Set(['live', 'committed', 'failed']);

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

  if (running || doneCount < entries.length) {
    return { label: `Generating ${doneCount}/${entries.length}`, tone: 'running' };
  }
  if (failedCount > 0) {
    return { label: `${liveCount} live, ${failedCount} failed`, tone: 'failed' };
  }
  if (liveCount === 0) {
    return { label: 'Needs attention', tone: 'failed' };
  }
  return { label: `${liveCount} page${liveCount === 1 ? '' : 's'} live`, tone: 'live' };
}
