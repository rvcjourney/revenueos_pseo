// Cooperative cancellation for the PSEO Agent pipeline — a user-requested
// Stop, distinct from resumeInterruptedAutoRuns()'s crash-recovery handling
// (autoRunner.js) and from a genuine failure. In-memory Map<projectId, true>,
// same "in-memory, single-server-instance, good enough for a fire-and-forget
// background job" convention as autoRunner.js's own `activeRuns` Set and
// githubSync.js's `projectSyncQueues` Map — a server restart clears every
// pending stop request, but resumeInterruptedAutoRuns() already treats
// anything stranded mid-run after a restart as needing attention regardless.
//
// This cannot preempt an in-flight network/AI call — only functions that
// loop (retry loops, per-section/per-question generation loops) can check
// this BETWEEN iterations. Every checkpoint call site reads this via its own
// project id, never via a callback threaded down from the route layer, so a
// lone ad-hoc publish click is just as stoppable as a tracked batch run.

const stopRequests = new Map(); // projectId -> true

export function requestStop(projectId) {
  stopRequests.set(projectId, true);
}

export function clearStopRequest(projectId) {
  stopRequests.delete(projectId);
}

export function isStopRequested(projectId) {
  return stopRequests.has(projectId);
}
