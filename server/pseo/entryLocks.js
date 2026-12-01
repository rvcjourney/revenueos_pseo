// One "this page is being published right now" lock per entry, shared by
// every path that publishes a page: the manual routes (pseoRoutes.js), the
// publish queue (publishQueue.js) and the auto-run (autoRunner.js). Before,
// it lived only in pseoRoutes.js, so an auto-run and a manual Publish could
// publish the same page twice at once. In-memory, like autoRunner.js's
// `activeRuns`: a restart clears it (and resumeInterruptedAutoRuns() marks
// any page that was mid-publish as failed).
const activeEntryPublishes = new Set();

// Takes the lock now or returns false (the manual routes answer 409).
export function beginEntryPublish(entryId) {
  if (activeEntryPublishes.has(entryId)) return false;
  activeEntryPublishes.add(entryId);
  return true;
}

export function endEntryPublish(entryId) {
  activeEntryPublishes.delete(entryId);
}

export function isEntryPublishing(entryId) {
  return activeEntryPublishes.has(entryId);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Waits until the page is free, then takes the lock. Used where waiting is
// the right answer (the queue and the auto-run), never by an HTTP route.
// Returns how long it waited, so callers can re-read the page if someone
// else published it in the meantime.
export async function acquireEntryPublish(entryId, { pollMs = 2000, wait = sleep } = {}) {
  let waitedMs = 0;
  while (!beginEntryPublish(entryId)) {
    await wait(pollMs);
    waitedMs += pollMs;
  }
  return waitedMs;
}
