import { AsyncLocalStorage } from 'node:async_hooks';

// Carries "this request proved it's the LPB embed" (a valid
// X-LPB-Embed-Secret header, set by Caddy on studio.b2botix.ai's /seo-api/*
// route, stripped on the standalone pseo.b2botix.ai route) through the
// whole call chain — route handler -> publishEntry.js -> getContentForEntry()
// -> creditCharge.js -> runs several layers deep, and those same functions
// are also called identically from autoRunner.js/scheduler.js with no
// request at all. Threading a new parameter through every one of those
// signatures just for this would touch far more than the credit check
// itself; AsyncLocalStorage carries it implicitly instead, the same way
// Node's own diagnostics_channel/request-tracing tools do.
const als = new AsyncLocalStorage();

export function runWithLpbEmbedFlag(isLpbEmbed, fn) {
  return als.run({ isLpbEmbed }, fn);
}

// False outside any request (background jobs) or when the header wasn't
// present/valid — never throws.
export function isLpbEmbedRequest() {
  return Boolean(als.getStore()?.isLpbEmbed);
}
