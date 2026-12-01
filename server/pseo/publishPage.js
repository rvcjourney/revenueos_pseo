import path from 'node:path';
import { supabase } from '../lib/supabase.js';
import { GITHUB_API, githubHeaders, runExclusiveForProject } from '../lib/githubSync.js';
import { deployViaVpsService, checkLive } from '../lib/deploy.js';
import { extractBalancedArrayFrom } from './readSite.js';
import { isStopRequested } from './runCancellation.js';
import { computeSlugPaths } from './renderPage.js';

const LOG = '[pseo:publish]';
const BRANCH = 'main';
const DOMAIN_SUFFIX = 'b2botix.ai';

// Pushes files directly via the GitHub API — deliberately NOT the Replit
// Agent (githubSync.js's `agent` export provider). We're adding our own
// already-rendered files to an existing repo; there's no build/edit work
// for an Agent to do, so routing this through Replit would only spend
// Agent credits for no benefit.

// Every function below now takes an optional trailing `headers` param,
// defaulting to `githubHeaders()` (this app's own central GITHUB_TOKEN) —
// existing call sites are byte-for-byte unchanged, but server/pseo/
// publishers/githubTargetPublisher.js (CLAUDE.md §16) can now pass a
// per-project, user-supplied token's headers instead, reusing this exact
// Git Data API sequence for an EXTERNAL repo rather than hand-rolling a
// second copy of it (a real correctness risk to duplicate — see the comment
// on commitFilesToRepo below).

// Every GitHub call made while holding the repo's commit lock gets a time
// limit: a hung request used to block every later publish to that repo (and
// keep the page "publishing") until the server restarted.
export const GITHUB_REQUEST_TIMEOUT_MS = Number(process.env.GITHUB_REQUEST_TIMEOUT_MS) || 60 * 1000;
export function githubFetch(url, init = {}) {
  return fetch(url, { signal: AbortSignal.timeout(GITHUB_REQUEST_TIMEOUT_MS), ...init });
}

// Exported for the (temporary) Insights-hub demo endpoint in pseoRoutes.js —
// same "fetch a file's text out of the repo" need, no reason to duplicate it.
export async function fetchFileText(org, repoName, ref, filePath, headers = githubHeaders()) {
  const res = await githubFetch(`${GITHUB_API}/repos/${org}/${repoName}/contents/${filePath}?ref=${ref}`, { headers });
  if (!res.ok) throw new Error(`Failed to fetch ${filePath}: HTTP ${res.status}`);
  const data = await res.json();
  if (data.type !== 'file' || typeof data.content !== 'string') throw new Error(`${filePath} is not a file`);
  return Buffer.from(data.content, 'base64').toString('utf8');
}

// The error keeps the HTTP status (commitFilesToRepo() retries 409/422) and
// GitHub's own message ("Update is not a fast forward", ...).
export const GITHUB_TOKEN_EXPIRED = 'GitHub token expired, reconnect in Publishing settings';
async function githubWriteError(what, res) {
  if (res.status === 401) return Object.assign(new Error(`${GITHUB_TOKEN_EXPIRED} (${what}: HTTP 401)`), { status: 401 });
  const text = await res.text().catch(() => '');
  const err = new Error(`${what}: HTTP ${res.status}${text ? ` ${text.slice(0, 300)}` : ''}`);
  err.status = res.status;
  return err;
}

async function getBranchHeadSha(org, repoName, branch, headers) {
  const res = await githubFetch(`${GITHUB_API}/repos/${org}/${repoName}/git/ref/heads/${branch}`, { headers });
  if (!res.ok) throw await githubWriteError('Failed to fetch branch ref', res);
  const data = await res.json();
  return data.object.sha;
}

async function getCommitTreeSha(org, repoName, commitSha, headers) {
  const res = await githubFetch(`${GITHUB_API}/repos/${org}/${repoName}/git/commits/${commitSha}`, { headers });
  if (!res.ok) throw await githubWriteError(`Failed to fetch commit ${commitSha}`, res);
  const data = await res.json();
  return data.tree.sha;
}

async function createBlob(org, repoName, content, headers) {
  const res = await githubFetch(`${GITHUB_API}/repos/${org}/${repoName}/git/blobs`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ content, encoding: 'utf-8' }),
  });
  if (!res.ok) throw await githubWriteError('Failed to create blob', res);
  const data = await res.json();
  return data.sha;
}

async function createTree(org, repoName, baseTreeSha, entries, headers) {
  const res = await githubFetch(`${GITHUB_API}/repos/${org}/${repoName}/git/trees`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ base_tree: baseTreeSha, tree: entries }),
  });
  if (!res.ok) throw await githubWriteError('Failed to create tree', res);
  const data = await res.json();
  return data.sha;
}

async function createCommit(org, repoName, message, treeSha, parentSha, headers) {
  const res = await githubFetch(`${GITHUB_API}/repos/${org}/${repoName}/git/commits`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ message, tree: treeSha, parents: [parentSha] }),
  });
  if (!res.ok) throw await githubWriteError('Failed to create commit', res);
  const data = await res.json();
  return data.sha;
}

// Deliberately no `force` — this should always be a clean fast-forward from
// the head sha read moments earlier in the same call. A non-fast-forward
// failure here (something else pushed to this repo in between) surfaces as
// a clear error rather than silently forcing/overwriting; retrying past a
// real conflict is out of scope for this single-page, manually-triggered
// step (see CLAUDE.md §14 — no scheduler/batch handling here yet).
async function updateBranchRef(org, repoName, branch, commitSha, headers) {
  const res = await githubFetch(`${GITHUB_API}/repos/${org}/${repoName}/git/refs/heads/${branch}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ sha: commitSha }),
  });
  if (!res.ok) throw await githubWriteError('Failed to update branch ref (possibly a non-fast-forward conflict)', res);
}

// Generic "write N files to a repo in one commit" primitive — head sha ->
// base tree -> one blob per file -> tree -> commit -> ref update. Pulled out
// of publishPage() below (which now just calls this with its own two files)
// specifically so the (temporary) Insights-hub demo endpoint in
// pseoRoutes.js can commit ITS two files (Insights.tsx + the same routing
// file) through the exact same GitHub Git Data API sequence, rather than a
// second hand-copied version of it — this sequence is the highest-risk part
// to get subtly wrong twice (get the tree/commit/ref order wrong and a repo
// can end up corrupted or with a lost push). Caller is responsible for
// serializing this via runExclusiveForProject if the repo could be mutated
// concurrently by something else — this function itself has no locking.
//
// Each entry in `files` is either `{ path, content }` (create/update — every
// existing call site's exact original shape, unchanged) or `{ path, delete:
// true }` (delete feature) — a tree entry with `sha: null` for an existing
// path is the GitHub Git Data API's own documented way to remove that path
// from the resulting tree when building against a `base_tree` (confirmed
// against GitHub's API docs, not guessed); no blob is created for a delete
// entry at all, since there's nothing to upload. Mixing create/update and
// delete entries in the same call is exactly what the delete feature needs
// (e.g. update the posts array AND delete the page's own .tsx file in one
// commit) — both go into the same tree/commit, so a page's removal is one
// atomic operation, never a partial state visible between two commits.
// Commits `files` to `branch` as ONE commit on top of the branch's latest
// head. `files` is an array, or a function ({ headSha }) => array for files
// built from the repo's current content (e.g. a manifest) — re-run on every
// attempt so a retry never overwrites a change made since.
//
// Every GitHub publish path goes through here, so:
//  - commits to the same repo+branch are serialized in this process (the
//    auto-run, re-render and manual publish never race each other), and
//  - a 409/422 from the tree/commit/ref step ("Update is not a fast
//    forward", "Reference cannot be updated", "Failed to create tree": another
//    commit landed, or GitHub served a stale head just after our previous
//    commit) is retried on a freshly read head, up to MAX_COMMIT_RETRIES
//    times with exponential backoff + jitter.
export const MAX_COMMIT_RETRIES = 5;
const COMMIT_RETRY_BASE_MS = 500;
const RETRYABLE_COMMIT_STATUSES = new Set([409, 422]);

export function commitLockKey(org, repoName, branch) {
  return `github-commit:${org}/${repoName}@${branch}`.toLowerCase();
}

export async function commitFilesToRepo(org, repoName, branch, files, message, headers = githubHeaders(), opts = {}) {
  return runExclusiveForProject(commitLockKey(org, repoName, branch), () => commitWithRetry(org, repoName, branch, files, message, headers, opts));
}

async function commitWithRetry(org, repoName, branch, files, message, headers, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), random = Math.random } = {}) {
  const blobCache = new Map(); // content -> blob sha; blobs don't depend on the head
  for (let attempt = 0; ; attempt++) {
    try {
      const headSha = await getBranchHeadSha(org, repoName, branch, headers);
      const baseTreeSha = await getCommitTreeSha(org, repoName, headSha, headers);
      const list = typeof files === 'function' ? await files({ headSha }) : files;
      const treeEntries = [];
      for (const file of list) {
        if (file.delete) {
          treeEntries.push({ path: file.path, mode: '100644', type: 'blob', sha: null });
          continue;
        }
        if (!blobCache.has(file.content)) blobCache.set(file.content, await createBlob(org, repoName, file.content, headers));
        treeEntries.push({ path: file.path, mode: '100644', type: 'blob', sha: blobCache.get(file.content) });
      }
      const newTreeSha = await createTree(org, repoName, baseTreeSha, treeEntries, headers);
      const newCommitSha = await createCommit(org, repoName, message, newTreeSha, headSha, headers);
      await updateBranchRef(org, repoName, branch, newCommitSha, headers);
      if (attempt) console.log(`${LOG} [commit] ${org}/${repoName}@${branch} committed on retry ${attempt}`);
      return newCommitSha;
    } catch (err) {
      if (!RETRYABLE_COMMIT_STATUSES.has(err.status) || attempt >= MAX_COMMIT_RETRIES) throw err;
      const delay = COMMIT_RETRY_BASE_MS * 2 ** attempt + Math.floor(random() * COMMIT_RETRY_BASE_MS);
      console.warn(`${LOG} [commit] ${org}/${repoName}@${branch}: ${err.message.slice(0, 160)} — retry ${attempt + 1}/${MAX_COMMIT_RETRIES} on the latest head in ${delay}ms`);
      await sleep(delay);
    }
  }
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ==== Posts-array injection ====
// Appends (or idempotently replaces) a PSEO page's METADATA into a site's
// ALREADY-DETECTED posts/articles listing array (readSite.js's
// blogStructure — CLAUDE.md §14). Every site-specific value (which file,
// which array name, which fields) comes from that detection, never a
// literal — this must work identically whether the site's section is
// called "Insights", "Blog", or "Resources". Body/content injection is a
// separate, not-yet-built concern (see the note on publishPage() below) —
// this only ever touches the metadata array on the LISTING page.

// Splits the raw text between an array's "[" and "]" into its top-level
// items — depth-aware across {}/[]/() so a comma inside an object field
// (at depth 1+) is never mistaken for an item separator, but NOT
// string-aware (a literal "}"/"]"/")" inside a string value would confuse
// it) — same "not a real parser, good enough for a rough extraction"
// caveat as every other bracket-matcher in this codebase (see
// extractBalancedArrayFrom/extractBalancedBlock in readSite.js). Returns
// each item trimmed, with no trailing comma.
function splitTopLevelArrayItems(innerText) {
  const items = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < innerText.length; i++) {
    const ch = innerText[i];
    if (ch === '{' || ch === '[' || ch === '(') depth++;
    else if (ch === '}' || ch === ']' || ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      items.push(innerText.slice(start, i));
      start = i + 1;
    }
  }
  const tail = innerText.slice(start);
  if (tail.trim()) items.push(tail);
  return items.map((s) => s.trim()).filter(Boolean);
}

// Detects the array's own indentation/quote conventions from its raw text
// (including the surrounding "[ ]") so a newly-built entry matches the
// existing formatting instead of introducing a visibly different style.
// Falls back to sane defaults (2-space item indent, 4-space field indent,
// single quotes) if the array is empty or unusually formatted.
function detectArrayFormatting(arrayText) {
  const afterBracket = arrayText.slice(1);
  const itemIndent = (afterBracket.match(/\n([ \t]*)\{/) || [])[1] ?? '  ';
  const fieldIndent = (afterBracket.match(/\{\s*\n([ \t]*)\S/) || [])[1] ?? `${itemIndent}  `;
  const quote = (afterBracket.match(/:\s*(['"`])/) || [])[1] ?? "'";
  const closingIndent = (arrayText.match(/\n([ \t]*)\]$/) || [])[1] ?? '';
  return { itemIndent, fieldIndent, quote, closingIndent };
}

// Wraps text in the detected quote style, escaping backslashes and that
// quote character — the one place a new string VALUE gets built; bare
// identifiers (component references) never go through this.
function quoteString(text, quoteChar) {
  const escaped = String(text ?? '').replace(/\\/g, '\\\\').split(quoteChar).join(`\\${quoteChar}`);
  return `${quoteChar}${escaped}${quoteChar}`;
}

function unquoteString(raw) {
  if (!raw) return '';
  const q = raw[0];
  if (q === "'" || q === '"' || q === '`') {
    return raw
      .slice(1, -1)
      .split(`\\${q}`)
      .join(q)
      .replace(/\\\\/g, '\\');
  }
  return raw;
}

// Extracts the RAW token (quotes included, for a string) that a given
// field's value is written as, from one item's text — a quoted string
// (single/double/backtick), a bare identifier OR dotted member-access chain
// (a component or data reference, e.g. an imported Lucide icon `Factory`,
// or a registry lookup like `images.insightLeadGen`), or a bare number. `s`
// flag so a value that wraps onto its own line (prettier commonly does this
// for a long string, confirmed on a real site) is still matched across the
// newline.
//
// The bare-identifier alternative previously stopped at the FIRST
// identifier only (`[A-Za-z_$][A-Za-z0-9_$]*`, no trailing `.member`) —
// confirmed as a real bug via a live dry run: copying an `image:
// images.insightLeadGen` field verbatim (the fallback path for any field
// this function doesn't specifically map, buildFieldValues() below)
// produced `image: images` — silently dropping `.insightLeadGen` and
// leaving a bare object reference where a real image URL was expected.
// Extended to capture a full dotted chain (`images.insightLeadGen`,
// `images.foo.bar`, ...) so a member-access value is never truncated.
function extractFieldRaw(itemText, fieldName) {
  if (!itemText) return null;
  const re = new RegExp(
    `\\b${escapeRegExp(fieldName)}\\s*:\\s*(` +
      `'(?:[^'\\\\]|\\\\.)*'` +
      `|"(?:[^"\\\\]|\\\\.)*"` +
      '|`(?:[^`\\\\]|\\\\.)*`' +
      `|[A-Za-z_$][A-Za-z0-9_$]*(?:\\.[A-Za-z_$][A-Za-z0-9_$]*)*` +
      `|[0-9.]+` +
      `)`,
    's'
  );
  const m = re.exec(itemText);
  return m ? m[1] : null;
}

// A bare identifier value (no quotes) — never a string literal, a number,
// or one of the JS literal keywords — is a React component reference (e.g.
// a Lucide icon assigned to an `Icon` field). This is the generic version
// of the task's own "Icon" example: it applies to whatever field actually
// holds a component reference, not just one literally named "Icon".
function isComponentReference(raw) {
  return Boolean(raw) && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(raw) && !['true', 'false', 'null', 'undefined'].includes(raw);
}

function humanizeWords(str) {
  return String(str || '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

// Builds one new array-item object literal's text — starting directly at
// "{" with NO leading indentation, matching the shape splitTopLevelArrayItems
// produces for EXISTING items (its outer trim() strips their leading
// indentation too, but never their internal lines, so an existing item's own
// closing "}" is already correctly indented — only the opening "{" isn't).
// The caller prefixes itemIndent uniformly for every item, new or existing,
// at reassembly time, so the two shapes line up. Uses the SAME field order/
// indentation/quote style already detected from the site's own array.
function buildEntryText({ postFields, values, itemIndent, fieldIndent }) {
  const lines = postFields.map((field) => `${fieldIndent}${field}: ${values[field]},`);
  return `{\n${lines.join('\n')}\n${itemIndent}}`;
}

// The actual metadata mapping: our content -> the site's own detected
// field set, populating ONLY fields that exist in postFields (never adding
// fields the site's own array doesn't have). Every recognized field name is
// matched case-insensitively / by substring where that's the natural
// convention (e.g. "readTime" vs "read_time"); anything this function
// doesn't specifically recognize — including any component-typed field like
// "Icon" — falls back to copying the FIRST existing entry's value for that
// same field VERBATIM, exactly as instructed: "if unsure, copy verbatim."
// That fallback is also what guarantees a component reference is never
// replaced with a string (its import already exists in the file, since the
// reference entry using it already compiled).
function buildFieldValues({ postFields, referenceItemText, slugValue, entry, content, quote }) {
  const values = {};
  const fallbackFields = [];
  const wordCount = content?.wordCountEstimate || 0;
  const estimatedMinutes = Math.max(1, Math.round(wordCount / 200));

  for (const field of postFields) {
    const lower = field.toLowerCase();
    const refRaw = extractFieldRaw(referenceItemText, field);

    if (lower === 'slug') {
      values[field] = quoteString(slugValue, quote);
    } else if (lower === 'title') {
      values[field] = quoteString(entry?.keyword || content?.meta?.title || slugValue, quote);
    } else if (lower.includes('excerpt') || lower.includes('summary')) {
      const desc = content?.meta?.description || '';
      const truncated = desc.length > 200 ? `${desc.slice(0, 197).replace(/\s+\S*$/, '')}…` : desc;
      values[field] = quoteString(truncated, quote);
    } else if (lower === 'date' || lower.endsWith('date')) {
      // ISO (yyyy-mm-dd) is what every site confirmed so far actually uses
      // — matched here, and used as the fallback even when the reference
      // value doesn't look like it, logged so that mismatch is visible
      // rather than silently guessed at.
      const refInner = unquoteString(refRaw);
      if (refRaw && !/^\d{4}-\d{2}-\d{2}$/.test(refInner)) {
        console.log(`${LOG} posts-array — "${field}" reference value "${refInner}" isn't ISO (yyyy-mm-dd); using ISO for the new entry anyway`);
      }
      values[field] = quoteString(new Date().toISOString().slice(0, 10), quote);
    } else if (lower.includes('categ')) {
      values[field] = quoteString(humanizeWords(entry?.page_type) || 'Insights', quote);
    } else if (lower.replace(/[^a-z]/g, '').includes('readtime')) {
      const refInner = unquoteString(refRaw);
      const suffixMatch = refInner.match(/^\d+\s*(.*)$/);
      const suffix = suffixMatch && suffixMatch[1] ? suffixMatch[1] : 'min read';
      values[field] = quoteString(`${estimatedMinutes} ${suffix}`.trim(), quote);
    } else if (isComponentReference(refRaw)) {
      values[field] = refRaw; // never quoted — a component reference, not a string
      fallbackFields.push(field);
    } else if (refRaw != null) {
      values[field] = refRaw; // copied verbatim, quotes and all
      fallbackFields.push(field);
    } else {
      values[field] = quoteString('', quote);
      fallbackFields.push(field);
    }
  }

  if (fallbackFields.length) {
    console.log(`${LOG} posts-array — no specific mapping (or no reference value) for: ${fallbackFields.join(', ')} — copied verbatim from the first existing entry`);
  }
  return values;
}

// The single source of truth for this page's "slug" — used both as the
// posts-array entry's `slug` field (injectPostIntoPostsArray below) and as
// the dynamic segment substituted into blogStructure.postRoutePattern to
// decide where OUR rendered page actually gets registered (publishPage()
// below). These two must always agree — computing it in one place rather
// than twice is what guarantees that; a mismatch would silently break the
// whole point of this (the listing card's link landing on our page).
function computeEntrySlug(rendered, entry) {
  return (rendered?.routePath || '').replace(/^\//, '') || entry?.keyword || '';
}

// Fetches the file that ACTUALLY holds blogStructure.postsArrayName's array
// literal — postsArrayFilePath if readSite.js resolved the array to a
// separate imported file (e.g. `import { posts } from "@/data/posts"`,
// confirmed as a real pattern on motsb2b), falling back to listingPagePath
// for the inline-declaration case (the array lives in the listing page
// itself, e.g. motm-demo2) or for an older/partial blogStructure that never
// set postsArrayFilePath. Locates the array by NAME (not a fuzzy post/
// article guess — readSite.js already confirmed the exact name), and
// returns the file's FULL updated text with this page's entry appended (or,
// if an entry with this slug already exists, replaced in place) —
// idempotent re-publishing, same convention as insertOrReplaceRoute above.
// Does no I/O beyond the one fetch; the caller commits the result to
// whichever file this actually read from — see publishPage()'s own
// arrayFilePath below, computed the same way. `slugValue` is passed in (not
// recomputed here) so it's always identical to whatever route publishPage()
// actually registers this page's component at — see computeEntrySlug()
// above.
// `headers` (optional, default this app's own githubHeaders()) — added so
// server/pseo/publishers/githubTargetPublisher.js (CLAUDE.md §16) can reuse
// this exact posts-array injection logic against an EXTERNAL connected
// repo using that target's own token, instead of a second hand-copied
// implementation. Exported for that reuse; every existing call site inside
// this file (publishPage() below) omits it and keeps the original
// app-token-only behavior exactly.
export async function injectPostIntoPostsArray({ org, repoName, ref, blogStructure, entry, content, slugValue, headers = githubHeaders() }) {
  const { listingPagePath, postsArrayFilePath, postsArrayName, postFields } = blogStructure;
  const arrayFilePath = postsArrayFilePath || listingPagePath;
  console.log(`${LOG} posts-array — fetching posts-array file ${arrayFilePath}`);
  const arrayFileText = await fetchFileText(org, repoName, ref, arrayFilePath, headers);

  const declRe = new RegExp(`\\b(?:const|let|var)\\s+${escapeRegExp(postsArrayName)}\\s*(?::[^=]+)?=\\s*\\[`);
  const declMatch = declRe.exec(arrayFileText);
  if (!declMatch) throw new Error(`could not find a "${postsArrayName}" array declaration in ${arrayFilePath}`);

  const arrayStartIdx = declMatch.index + declMatch[0].length - 1; // index of the "["
  const arrayText = extractBalancedArrayFrom(arrayFileText, arrayStartIdx);
  if (!arrayText) throw new Error(`could not bracket-match the "${postsArrayName}" array in ${arrayFilePath}`);
  const arrayEndIdx = arrayStartIdx + arrayText.length;

  const items = splitTopLevelArrayItems(arrayText.slice(1, -1));
  const { itemIndent, fieldIndent, quote, closingIndent } = detectArrayFormatting(arrayText);

  const slugField = postFields.find((f) => f.toLowerCase() === 'slug') || 'slug';

  const referenceItemText = items[0] || null;
  const values = buildFieldValues({ postFields, referenceItemText, slugValue, entry, content, quote });
  const newEntryText = buildEntryText({ postFields, values, itemIndent, fieldIndent });

  const existingIdx = items.findIndex((itemText) => unquoteString(extractFieldRaw(itemText, slugField)) === slugValue);
  let newItems;
  if (existingIdx !== -1) {
    newItems = [...items];
    newItems[existingIdx] = newEntryText;
    console.log(`${LOG} posts-array — replacing existing entry for slug "${slugValue}" (was item ${existingIdx})`);
  } else {
    // New entries go in first — matches the real detected site's own
    // newest-first ordering (dates descending top to bottom); harmless even
    // for a site that doesn't sort by date, since nothing else in this
    // codebase depends on array order.
    newItems = [newEntryText, ...items];
    console.log(`${LOG} posts-array — inserting new entry for slug "${slugValue}"`);
  }

  const rebuiltArrayText = `[\n${newItems.map((t) => `${itemIndent}${t},`).join('\n')}\n${closingIndent}]`;
  return arrayFileText.slice(0, arrayStartIdx) + rebuiltArrayText + arrayFileText.slice(arrayEndIdx);
}

// The inverse of injectPostIntoPostsArray() above — removes exactly the
// item whose slug field matches `slugValue`, by the same exact-name lookup
// (never a fuzzy/text-similarity match, per the delete feature's own "scoped
// to the exact entry/slug" requirement). Reuses the exact same array-
// locating/splitting/formatting primitives as the insert path, so removal
// can never drift out of sync with how insertion actually shapes this
// array. Returns `{ fileText, filePath, removed: false }` — file text
// UNCHANGED — when no item with this slug is found, which is a normal,
// idempotent "already removed" outcome (delete feature's own idempotency
// requirement), not an error; the caller decides whether "nothing to
// remove" should still count as success.
export async function removePostFromPostsArray({ org, repoName, ref, blogStructure, slugValue, headers = githubHeaders() }) {
  const { listingPagePath, postsArrayFilePath, postsArrayName, postFields } = blogStructure;
  const arrayFilePath = postsArrayFilePath || listingPagePath;
  const arrayFileText = await fetchFileText(org, repoName, ref, arrayFilePath, headers);

  const declRe = new RegExp(`\\b(?:const|let|var)\\s+${escapeRegExp(postsArrayName)}\\s*(?::[^=]+)?=\\s*\\[`);
  const declMatch = declRe.exec(arrayFileText);
  if (!declMatch) throw new Error(`could not find a "${postsArrayName}" array declaration in ${arrayFilePath}`);

  const arrayStartIdx = declMatch.index + declMatch[0].length - 1;
  const arrayText = extractBalancedArrayFrom(arrayFileText, arrayStartIdx);
  if (!arrayText) throw new Error(`could not bracket-match the "${postsArrayName}" array in ${arrayFilePath}`);
  const arrayEndIdx = arrayStartIdx + arrayText.length;

  const items = splitTopLevelArrayItems(arrayText.slice(1, -1));
  const { itemIndent, closingIndent } = detectArrayFormatting(arrayText);
  const slugField = postFields.find((f) => f.toLowerCase() === 'slug') || 'slug';

  const existingIdx = items.findIndex((itemText) => unquoteString(extractFieldRaw(itemText, slugField)) === slugValue);
  if (existingIdx === -1) {
    console.log(`${LOG} posts-array removal — no entry for slug "${slugValue}" in ${arrayFilePath} (already removed, or never had one)`);
    return { fileText: arrayFileText, filePath: arrayFilePath, removed: false };
  }

  const newItems = items.filter((_, i) => i !== existingIdx);
  const rebuiltArrayText = newItems.length ? `[\n${newItems.map((t) => `${itemIndent}${t},`).join('\n')}\n${closingIndent}]` : '[]';
  const fileText = arrayFileText.slice(0, arrayStartIdx) + rebuiltArrayText + arrayFileText.slice(arrayEndIdx);
  console.log(`${LOG} posts-array removal — removed entry for slug "${slugValue}" (was item ${existingIdx}) from ${arrayFilePath}`);
  return { fileText, filePath: arrayFilePath, removed: true };
}

// Anchored to the last existing page import — inserts right after it.
// Convention-agnostic on purpose: confirmed directly that different real
// sites use different import prefixes for the exact same "./pages/" folder —
// motm-demo2 (built under the older prompt) uses relative `./pages/Foo`,
// motsb2b (built under the design-freedom prompt) uses the alias `@/pages/Foo`
// throughout, and neither CREATE_PROMPT version has ever prescribed either
// convention. A hardcoded './pages/' anchor threw outright against the
// second site (zero matches), turning a working publish into a hard
// failure. [ \t]* (not \s*) in both regexes below is deliberate — \s matches
// newlines too, which would let a match greedily swallow a trailing blank
// line, pushing the insertion point past it unpredictably depending on the
// file's own formatting; restricting to same-line whitespace keeps the
// insertion point exactly at the end of the anchor line, every time.
// Idempotent: if this exact import (prefix included) already exists
// (re-publishing the same entry), the file is returned unchanged rather than
// duplicating the line. Exported for the (temporary) Insights-hub demo
// endpoint in pseoRoutes.js — same route-file-editing need, reused rather
// than duplicated.
export function insertPageImport(appTsxText, componentName) {
  // Group 1: the quote character, re-used via \1 so the closing quote must
  // match (never matching a line that opens with ' and closes with "').
  // Group 2: the exact prefix up to and including "pages/" — './pages/',
  // '@/pages/', '../../shared/pages/', whatever the site actually uses —
  // captured so the new line can reuse it verbatim instead of guessing.
  const pagesImportRe = /^import .+ from (['"])((?:[^'"]*?\/)?pages\/)[^'"]+\1;?[ \t]*$/gm;
  let lastPagesMatch = null;
  let match;
  while ((match = pagesImportRe.exec(appTsxText))) {
    lastPagesMatch = match;
  }

  let importPrefix;
  let anchorEnd;
  if (lastPagesMatch) {
    importPrefix = lastPagesMatch[2];
    anchorEnd = lastPagesMatch.index + lastPagesMatch[0].length;
  } else {
    // Safety net: no "pages/" import found in ANY convention (an unusual
    // site, or one with no other page imports yet) — rather than hard-fail
    // the whole publish, anchor after the LAST import statement in the file
    // at all, and default to the relative './pages/' convention for the new
    // line's own prefix since there's no existing pages/-folder import to
    // mirror. Landing after every other import instead of neatly grouped
    // among the other page imports is a cosmetic ordering difference, not a
    // functional one — a successful, slightly less tidy publish beats a
    // hard throw.
    importPrefix = './pages/';
    const anyImportRe = /^import .+ from ['"][^'"]+['"];?[ \t]*$/gm;
    let lastAnyMatch = null;
    let anyMatch;
    while ((anyMatch = anyImportRe.exec(appTsxText))) {
      lastAnyMatch = anyMatch;
    }
    if (!lastAnyMatch) {
      throw new Error('could not find any import statement in App.tsx to anchor the new import after');
    }
    anchorEnd = lastAnyMatch.index + lastAnyMatch[0].length;
  }

  const importLine = `import ${componentName} from '${importPrefix}${componentName}';`;
  if (appTsxText.includes(importLine)) return appTsxText;

  return `${appTsxText.slice(0, anchorEnd)}\n${importLine}${appTsxText.slice(anchorEnd)}`;
}

// Inserted immediately before the <Route component={NotFound} /> catch-all
// by default — routes must precede it in a wouter <Switch> or they never
// match. If a route for this exact path already exists (re-publishing the
// same entry, or replacing the /insights <ComingSoon /> stub with the real
// Insights hub page), it's replaced in place rather than duplicated. If the
// catch-all anchor isn't found at all, this throws rather than blindly
// appending — a route added after the catch-all would silently never match.
// Exported for the (temporary) Insights-hub demo endpoint in pseoRoutes.js —
// same route-file-editing need, reused rather than duplicated.
//
// `beforePath` (optional): anchor on another route's own `path` instead of
// the NotFound catch-all — needed when this new route must win over an
// EXISTING dynamic route rather than just any-old-route-before-NotFound.
// Wouter/react-router `<Switch>` matches whichever `<Route>` appears FIRST
// in the JSX; a site's own generic per-post route (e.g.
// blogStructure.postRoutePattern, "/insights/:slug") would otherwise shadow
// a more specific literal path inserted after it. If `beforePath` is given
// but that route can't be found, this throws rather than silently falling
// back to the NotFound anchor — a silent fallback here would put the new
// route in the wrong position without any visible sign of it.
// Finds a CHILDREN-style catch-all — `<Route>...<NotFound .../>...</Route>`
// with no `path=` attribute at all — as a fallback anchor for the
// self-closing `<Route component={NotFound} />` pattern insertOrReplaceRoute
// tries first. A confirmed real bug (found via a real second publish to the
// same repo, not just reasoned about): the original version of this used one
// combined regex, `/<Route(\s[^>]*)?>([\s\S]*?)<\/Route>/g` — but `[^>]*` is
// greedy and happily matches a literal "/", so it can't tell a self-closing
// `<Route path="x" component={Y} />` from a real opening `<Route path="x">`
// tag; both "look like" `<Route(\s[^>]*)?>` to it. The FIRST publish to a
// repo (before this function had ever inserted anything) had no self-closing
// `<Route>` anywhere, so this never mattered — but every publish inserts one
// (`insertOrReplaceRoute`'s own `newRouteLine` is always self-closing), so
// the SECOND publish to the same repo hit its own previously-inserted route,
// had the combined regex swallow everything from there through the real
// NotFound block's closing `</Route>` as one bogus "match" (correctly
// rejected via `hasPath`, since `path=` was inside the swallowed text — but
// by then the regex's cursor had already moved past the real block), and
// found nothing — throwing and falling back to the standalone pseo-pages/
// file every time, silently undoing the whole point of the smart path after
// its first use.
//
// Fixed by scanning OPENING TAGS ONLY (`/<Route(\s[^>]*)?>/g`, no greedy
// tail into a closing tag) and explicitly checking whether the captured
// attribute text ends in "/" — the one reliable signal `[^>]*`'s greediness
// leaves behind for a self-closing tag matched this way — before ever
// treating it as a paired block needing its own `</Route>`. Self-closing
// tags (including every route this function itself has ever inserted) are
// skipped outright; only a genuine opening tag is paired with the next
// `</Route>` and checked for a NotFound reference inside it.
function findChildrenStyleCatchAllRoute(appTsxText) {
  const openTagRe = /<Route(\s[^>]*)?>/g;
  let match;
  let lastCatchAll = null;
  while ((match = openTagRe.exec(appTsxText))) {
    const attrs = match[1] || '';
    if (/\/\s*$/.test(attrs)) continue; // self-closing <Route ... /> — not a paired block
    const hasPath = /\bpath\s*=/.test(attrs);
    if (hasPath) continue; // a real, path-specific route — not a catch-all

    const openTagEnd = match.index + match[0].length;
    const closeIdx = appTsxText.indexOf('</Route>', openTagEnd);
    if (closeIdx === -1) continue; // no matching close found — malformed, skip rather than guess

    const inner = appTsxText.slice(openTagEnd, closeIdx);
    if (/<NotFound\b|\{NotFound\}/.test(inner)) {
      lastCatchAll = { index: match.index }; // the LAST no-path route wins — a catch-all is conventionally the final one in a <Switch>
    }
    openTagRe.lastIndex = closeIdx + '</Route>'.length; // skip past this whole paired block, not just its opening tag
  }
  return lastCatchAll;
}

export function insertOrReplaceRoute(appTsxText, { routePath, componentName, beforePath }) {
  const newRouteLine = `<Route path="${routePath}" component={${componentName}} />`;
  const existingRouteRe = new RegExp(`<Route\\s+path=["']${escapeRegExp(routePath)}["'][^>]*\\/>`);
  if (existingRouteRe.test(appTsxText)) {
    return appTsxText.replace(existingRouteRe, newRouteLine);
  }

  if (beforePath) {
    const anchorRe = new RegExp(`<Route\\s+path=["']${escapeRegExp(beforePath)}["'][^>]*\\/>`);
    const anchorMatch = anchorRe.exec(appTsxText);
    if (!anchorMatch) {
      throw new Error(`could not find the anchor route path="${beforePath}" in App.tsx to insert the new route before it`);
    }
    const lineStart = appTsxText.lastIndexOf('\n', anchorMatch.index) + 1;
    const indent = appTsxText.slice(lineStart, anchorMatch.index);
    return `${appTsxText.slice(0, lineStart)}${indent}${newRouteLine}\n${appTsxText.slice(lineStart)}`;
  }

  const notFoundRe = /<Route\s+component=\{NotFound\}\s*\/>/;
  let match = notFoundRe.exec(appTsxText);
  // Fallback anchor: a CHILDREN-style catch-all — `<Route>...<NotFound
  // .../>...</Route>` with no `path=` attribute at all, rather than the
  // self-closing `component={NotFound}` attribute form above. Confirmed as
  // a real, different site convention (motsb2b's own App.tsx renders every
  // route's page as JSX children wrapped in its own <PageTransition>, never
  // via `component=`/`element=` attributes) — the original regex-only anchor
  // simply never matches this style, which used to mean this function threw
  // for every site built this way. Deliberately only tried SECOND, after the
  // original pattern — this must never change behavior for a site the
  // original regex already matches correctly.
  if (!match) {
    match = findChildrenStyleCatchAllRoute(appTsxText);
  }
  if (!match) {
    throw new Error('could not find the <Route component={NotFound} /> catch-all in App.tsx — refusing to blindly append a route that might never match');
  }
  const lineStart = appTsxText.lastIndexOf('\n', match.index) + 1;
  const indent = appTsxText.slice(lineStart, match.index); // match the anchor's own indentation
  return `${appTsxText.slice(0, lineStart)}${indent}${newRouteLine}\n${appTsxText.slice(lineStart)}`;
}

// The inverse of insertPageImport()/insertOrReplaceRoute() above — removes
// exactly the `<Route path="X" component={Y} />` line PSEO-generated pages
// are always registered as (both insertOrReplaceRoute() call shapes in this
// file only ever produce this self-closing form, regardless of what shape
// the SITE's own pre-existing routes use — see that function's own
// `newRouteLine`), plus the matching `import Y from '...'` line, but ONLY
// when Y is not referenced anywhere else in the file afterward (a
// PSEO-generated component is only ever imported/used once, so this should
// always be true in practice — checked anyway as a defensive, costs-nothing
// safety net against ever leaving a broken import behind).
//
// Matches on BOTH routePath AND componentName TOGETHER — never routePath
// alone — this is the concrete "verify the artifact belongs to the exact
// entry before deleting" requirement: a route can only be removed if its
// path AND its component both match what this specific entry actually
// published, never a fuzzy/path-only match that could accidentally target
// an unrelated route that happens to share a path (should never occur in
// practice — paths are unique — but costs nothing to also check).
//
// Idempotent: returns the text UNCHANGED (routeRemoved: false) if no
// matching route is found at all — a normal "already removed" outcome, not
// an error; the caller (removePageFromRepo() below) treats this the same
// way removePostFromPostsArray()'s own "not found" case is treated.
export function removeRouteAndImport(appTsxText, { routePath, componentName }) {
  const routeRe = new RegExp(`[ \\t]*<Route\\s+path=["']${escapeRegExp(routePath)}["']\\s+component=\\{${escapeRegExp(componentName)}\\}\\s*/>\\n?`);
  const routeMatch = routeRe.exec(appTsxText);
  if (!routeMatch) {
    return { text: appTsxText, routeRemoved: false, importRemoved: false };
  }
  let updated = appTsxText.slice(0, routeMatch.index) + appTsxText.slice(routeMatch.index + routeMatch[0].length);

  // The "still referenced elsewhere" check MUST run against the text with
  // the import line ITSELF already excluded — confirmed a real bug via a
  // real test fixture: this codebase's own `@/pages/<ComponentName>` import
  // convention means the import line's own module-path STRING contains the
  // component name as a \b-bounded word (e.g. 'BestCncMachiningPage' inside
  // "@/pages/BestCncMachiningPage"), which a naive "is this word anywhere
  // in the text" check matches against ITSELF every time — meaning the
  // import would never be considered safe to remove, for virtually every
  // real page. Locate the import line first, then check for a reference in
  // everything BUT that line.
  const importRe = new RegExp(`^import\\s+${escapeRegExp(componentName)}\\s+from\\s+['"][^'"]+['"];?[ \\t]*\\n?`, 'm');
  const importMatch = importRe.exec(updated);

  let importRemoved = false;
  if (importMatch) {
    const textWithoutImportLine = updated.slice(0, importMatch.index) + updated.slice(importMatch.index + importMatch[0].length);
    const stillReferenced = new RegExp(`\\b${escapeRegExp(componentName)}\\b`).test(textWithoutImportLine);
    if (!stillReferenced) {
      updated = textWithoutImportLine;
      importRemoved = true;
    } else {
      console.warn(`${LOG} removeRouteAndImport — "${componentName}" is still referenced elsewhere in the routing file after removing its route; leaving its import statement in place`);
    }
  }

  return { text: updated, routeRemoved: true, importRemoved };
}

// ==== Permanent delete (Feature 1) ====
// The inverse of publishPage()'s own two branches below — removes exactly
// the artifacts THIS entry actually has, scoped strictly to its recorded
// entry.page_path (the DB's own record of the exact route it was published
// at — NEVER re-derived from entry.keyword, which could have drifted since
// publish, and never a fuzzy/text match). Both artifact classes an entry
// might have — a smart-routed page+route+posts-array entry, AND/OR a stale
// standalone pseo-pages/<slug>.html file + manifest entry left over from an
// earlier publish attempt before smart-routing worked for this repo — are
// checked and removed independently; an entry missing one of the two is a
// normal, common outcome (most entries only ever had one shape), not an
// error. Every removal step degrades to "nothing found here" rather than
// throwing, so retrying an already-completed (or partially-completed)
// delete is always safe.
//
// Shared by removePageFromRepo() below (internal LPB projects, this app's
// own central token) and publishers/githubTargetPublisher.js's
// removePageFromGithubTarget() (external connected-target projects, that
// target's own token) — same "one implementation, parameterized by
// org/repo/headers" reuse pattern publishPage()/tryPublishIntoSiteRouting()
// already established for the INSERT side of this same logic, so removal
// can never drift out of sync between the two publish paths.
//
// `lockKey` is passed in BY THE CALLER, never computed here — it MUST be
// the exact same runExclusiveForProject() key that path's own PUBLISH
// function already uses for this repo (project.id for the internal path,
// `external-target:${owner}/${repo}` for the external one), or a delete and
// a concurrent publish to the same repo could race each other under two
// different lock namespaces and both proceed at once — exactly what this
// locking exists to prevent.
// The static HTML file + manifest a page_path points at. A page_path ending
// in ".html" IS the repo file (static-publish page_paths are recorded that
// way, e.g. "/pseo-pages/x.html" or "/content/pseo-pages/x.html"), so it is
// used as-is — never re-prefixed with pseo-pages/ or re-suffixed with .html.
// Any other page_path is a route slug, whose possible stale fallback lives
// at the default pseo-pages/<slug>.html.
export function staticArtifactForPagePath(pagePath) {
  const rel = String(pagePath || '').replace(/^\/+/, '');
  if (/\.html$/i.test(rel)) {
    const dir = path.posix.dirname(rel);
    return { filePath: rel, manifestPath: dir === '.' ? 'index.json' : `${dir}/index.json`, slug: path.posix.basename(rel, '.html') };
  }
  return { filePath: `pseo-pages/${rel}.html`, manifestPath: 'pseo-pages/index.json', slug: rel };
}

// `staticFile` ({ filePath, manifestPath, slug }) lets a caller name the
// static artifact directly when the entry has no recorded page_path (e.g. a
// page that was committed but never confirmed live).
export async function removePageArtifacts({ org, repoName, branch, headers, entry, siteProfile, lockKey, staticFile }) {
  const slugValue = (entry?.page_path || '').replace(/^\//, '');
  if (!slugValue && !staticFile) {
    // Never published (or page_path was never recorded) — nothing external
    // to remove. Not an error: a candidate that never published has nothing
    // outside this app's own database to clean up.
    return { attempted: false, removed: [], notFound: [], reason: 'entry has no recorded page_path — never published' };
  }

  const removed = [];
  const notFound = [];
  const filesToCommit = [];

  // --- Smart-routed artifacts (page component + route/import + posts-array
  // entry) — only attempted if this site's routing file is known; otherwise
  // there is nothing of this shape to look for. ---
  // A static page_path ("/<folder>/<slug>.html") or no page_path at all
  // (staticFile given) never had a route, so the smart-routed check is skipped.
  const isRoutePagePath = Boolean(slugValue) && !/\.html$/i.test(slugValue);
  const routingFilePath = siteProfile?.routingFile;
  if (!isRoutePagePath) {
    // nothing smart-routed to look for
  } else if (routingFilePath) {
    const currentAppTsx = await fetchFileText(org, repoName, branch, routingFilePath, headers);
    const { componentName, filePath: pageFilePath } = computeSlugPaths(siteProfile, slugValue);

    const { text: updatedAppTsx, routeRemoved } = removeRouteAndImport(currentAppTsx, {
      routePath: entry.page_path,
      componentName,
    });

    if (routeRemoved) {
      filesToCommit.push({ path: routingFilePath, content: updatedAppTsx });
      filesToCommit.push({ path: pageFilePath, delete: true });
      removed.push(`route "${entry.page_path}" + import + page component (${pageFilePath})`);
    } else {
      notFound.push(`route "${entry.page_path}" in ${routingFilePath}`);
    }

    // Posts-array entry — only if this site actually has a detected blog
    // section at all (a site with none never has one to remove from).
    if (siteProfile?.blogStructure?.detected) {
      const {
        fileText: updatedListing,
        filePath: arrayFilePath,
        removed: postRemoved,
      } = await removePostFromPostsArray({ org, repoName, ref: branch, blogStructure: siteProfile.blogStructure, slugValue, headers });
      if (postRemoved) {
        filesToCommit.push({ path: arrayFilePath, content: updatedListing });
        removed.push(`posts-array entry (${arrayFilePath})`);
      } else {
        notFound.push(`posts-array entry for slug "${slugValue}"`);
      }
    }
  } else {
    notFound.push('routing file location unknown for this site — could not check for a smart-routed page');
  }

  // --- Fallback static artifact (pseo-pages/<slug>.html + manifest entry)
  // — checked independently and UNCONDITIONALLY (never gated on whether the
  // smart-routed artifacts above were found), since an entry can have BOTH
  // a stale fallback from an earlier publish attempt AND a newer
  // smart-routed page for the same slug — both must be removed for the
  // delete to be complete, exactly the "account for the situation where
  // both old fallback and newer smart-routing artifacts exist" requirement.
  const staticArtifact = staticFile || staticArtifactForPagePath(entry.page_path);
  const fallbackPath = staticArtifact.filePath;
  let fallbackExists = true;
  try {
    await fetchFileText(org, repoName, branch, fallbackPath, headers);
  } catch {
    fallbackExists = false;
  }
  if (fallbackExists) {
    filesToCommit.push({ path: fallbackPath, delete: true });
    removed.push(`fallback file (${fallbackPath})`);

    const { manifestPath } = staticArtifact;
    try {
      const manifestText = await fetchFileText(org, repoName, branch, manifestPath, headers);
      const manifest = JSON.parse(manifestText);
      if (Array.isArray(manifest)) {
        const filtered = manifest.filter((m) => m?.slug !== staticArtifact.slug);
        if (filtered.length !== manifest.length) {
          filesToCommit.push({ path: manifestPath, content: JSON.stringify(filtered, null, 2) });
          removed.push(`manifest entry (${manifestPath})`);
        }
      }
    } catch (err) {
      // Non-fatal — the fallback FILE itself is still deleted above, which
      // is the artifact that actually matters for "is this page still
      // reachable." A manifest that lists one now-nonexistent page is a
      // cosmetic bookkeeping gap, not a broken/live page.
      console.warn(`${LOG} could not update ${manifestPath} while removing the fallback artifact for "${slugValue}" — the manifest may now list a page that no longer exists: ${err.message}`);
    }
  } else {
    notFound.push(`fallback file (${fallbackPath})`);
  }

  if (!filesToCommit.length) {
    // Nothing to remove anywhere — either already deleted (a safe,
    // idempotent retry) or this entry was never actually committed to this
    // repo at all.
    return { attempted: true, removed: [], notFound, reason: 'no matching artifacts found in the repo (already removed, or never published here)' };
  }

  const commitMessage = `pseo: delete "${entry?.keyword || slugValue || staticArtifact.slug}" (${entry.page_path || `/${fallbackPath}`})`;
  const commitSha = await runExclusiveForProject(lockKey, () => commitFilesToRepo(org, repoName, branch, filesToCommit, commitMessage, headers));

  console.log(`${LOG} delete commit pushed — sha=${commitSha} removed=[${removed.join('; ')}]`);
  return { attempted: true, removed, notFound, commitSha };
}

// Internal-LPB-project entry point for removePageArtifacts() above —
// resolves org/repoName from project.github_repo and this app's own
// central token, and uses the SAME runExclusiveForProject() lock key
// (project.id) publishPage() itself already uses for this repo.
export async function removePageFromRepo({ project, entry, siteProfile }) {
  if (!project?.github_repo) {
    throw new Error('[fetch repo files] project has no github_repo — nothing to remove from GitHub');
  }
  const slashIdx = project.github_repo.indexOf('/');
  const org = project.github_repo.slice(0, slashIdx);
  const repoName = project.github_repo.slice(slashIdx + 1);
  return removePageArtifacts({ org, repoName, branch: BRANCH, headers: githubHeaders(), entry, siteProfile, lockKey: project.id });
}

// Takes step 6's rendered .tsx output and gets it live. Two paths, chosen by
// siteProfile.blogStructure.detected (readSite.js, CLAUDE.md §14) — NEVER a
// hardcoded site name, only the detected values, so this behaves identically
// whether the site's section is called "Insights", "Blog", or "Resources":
//
//   - detected: appends this page's metadata to the site's OWN posts/
//     articles array on its existing listing page (injectPostIntoPostsArray
//     above) AND commits/registers OUR OWN rendered page (the full article
//     body renderPage.js produced) — no longer metadata-only. The listing
//     card's link is made to land on OUR page rather than the site's own
//     per-post template (which has no body for our slug and would
//     otherwise redirect back to the listing): our page is registered at
//     blogStructure.postRoutePattern with the dynamic segment substituted
//     for this page's slug (e.g. "/insights/:slug" -> "/insights/my-slug"),
//     inserted BEFORE that pattern's own <Route> in the JSX so wouter's
//     <Switch> matches our exact path first (see insertOrReplaceRoute's
//     `beforePath`) — this is Option 2 from the task that added this (link
//     the card to our own page) rather than Option 1 (write a real article
//     body into the site's separate per-post template/content map). This is
//     now a FULL publish: our page's own URL is live-checked and
//     lpb_pseo_entries is marked `published` with the real `live_url`.
//   - not detected: the original standalone-route path — writes rendered's
//     own page file, wires it into the routing file at its own root-level
//     route, live-checks that page's own URL, and marks the entry
//     published. This is the safety net for a site with no detected blog
//     section at all.
//
// Either way: one commit via the GitHub Git Data API, one redeploy, one
// live-check. Never degrades silently — every failure throws a clear,
// step-tagged error, since a partial publish (files committed but never
// deployed, or deployed but not live) must never look like quiet success.
//
// `siteProfile`/`content` are intentional additions beyond the task's exact
// signature — `siteProfile` is the only way to reach `routingFile`/
// `blogStructure`, and `content` (step 4's output) is what the posts-array
// path maps into the site's own metadata fields (meta description, an
// estimated read time from wordCountEstimate, ...).
// `shouldStop` (optional) defaults to reading the project-scoped
// cooperative-cancellation flag (runCancellation.js), same convention as
// getContentForEntry()/publishToVerifiedTarget() in publishEntry.js —
// threaded into checkLive() below so a Stop clicked during this path's own
// (up to ~60s) live-check window is honored, matching the connected-target
// publish path's behavior.
export async function publishPage({ project, rendered, entry, siteProfile, content, shouldStop = () => isStopRequested(project.id) }) {
  console.log(`${LOG} starting — project=${project?.id} keyword="${entry?.keyword}" routePath=${rendered?.routePath}`);

  if (!project?.github_repo) {
    throw new Error('[fetch repo files] project has no github_repo — has github_sync ever succeeded for it?');
  }

  const slashIdx = project.github_repo.indexOf('/');
  const org = project.github_repo.slice(0, slashIdx);
  const repoName = project.github_repo.slice(slashIdx + 1);

  const blogStructure = siteProfile?.blogStructure;
  const usesBlogSection = Boolean(blogStructure?.detected);

  let filesToCommit;
  let commitMessage;
  let targetRoutePath;

  if (usesBlogSection) {
    console.log(
      `${LOG} blogStructure detected (listing=${blogStructure.listingPagePath}, array=${blogStructure.postsArrayName}) — appending to the site's existing posts array AND publishing our own rendered page for the body`
    );

    const routingFilePath = siteProfile?.routingFile;
    if (!routingFilePath) {
      throw new Error('[fetch App.tsx] siteProfile.routingFile is not set — cannot locate the routing file to modify');
    }

    const slugValue = computeEntrySlug(rendered, entry);

    // OPTION 2 (chosen over rewriting the listing's own card-link JSX): the
    // listing's card links via the site's own per-post route pattern
    // (blogStructure.postRoutePattern, e.g. "/insights/:slug") — confirmed
    // directly on a real site (motm-demo2), whose <PostCard> builds its href
    // as exactly `${listingRoute}/${post.slug}`, i.e. that same pattern with
    // the dynamic segment filled in. Rather than regex-parse the listing
    // page's own <Link>/href JSX (fragile — that markup shape varies far
    // more across sites than a declared route does), this reuses
    // postRoutePattern itself: it comes from an ACTUAL <Route> declaration
    // readSite.js found, not a guess, so registering OUR page at that same
    // resolved path is guaranteed to be exactly where the card already
    // points — no listing-page JSX edits needed at all. Falls back to
    // listingRoute + slug if no per-post pattern was detected, then to
    // rendered's own root-level route as a last resort (logged — in that
    // last case the card's link likely won't reach this page).
    let overrideRoutePath;
    if (blogStructure.postRoutePattern) {
      overrideRoutePath = blogStructure.postRoutePattern.replace(/:[A-Za-z0-9_]+/, slugValue);
    } else if (blogStructure.listingRoute) {
      overrideRoutePath = `${blogStructure.listingRoute.replace(/\/$/, '')}/${slugValue}`;
      console.log(`${LOG} no postRoutePattern detected — deriving our page's route from listingRoute instead: ${overrideRoutePath}`);
    } else {
      overrideRoutePath = rendered.routePath;
      console.log(
        `${LOG} neither postRoutePattern nor listingRoute detected — using ${overrideRoutePath} as-is; the listing card's link may not actually reach this page`
      );
    }

    let updatedListingText;
    try {
      updatedListingText = await injectPostIntoPostsArray({ org, repoName, ref: BRANCH, blogStructure, entry, content, slugValue });
    } catch (err) {
      throw new Error(`[posts-array] ${err.message}`);
    }

    console.log(`${LOG} fetching current routing file — ${routingFilePath}`);
    let currentAppTsx;
    try {
      currentAppTsx = await fetchFileText(org, repoName, BRANCH, routingFilePath);
    } catch (err) {
      throw new Error(`[fetch App.tsx] ${err.message}`);
    }

    console.log(
      `${LOG} inserting import + route (${overrideRoutePath}) into routing file` +
        (blogStructure.postRoutePattern ? `, anchored before the site's own ${blogStructure.postRoutePattern} route so ours wins` : '')
    );
    let updatedAppTsx;
    try {
      updatedAppTsx = insertPageImport(currentAppTsx, rendered.componentName);
      updatedAppTsx = insertOrReplaceRoute(updatedAppTsx, {
        routePath: overrideRoutePath,
        componentName: rendered.componentName,
        beforePath: blogStructure.postRoutePattern || undefined,
      });
    } catch (err) {
      throw new Error(`[insert route] ${err.message}`);
    }

    filesToCommit = [
      // The array may live in a separate imported file (e.g. data/posts.ts,
      // confirmed on motsb2b) rather than the listing page itself — commit
      // to wherever injectPostIntoPostsArray() actually read the array
      // from, computed the exact same way it does.
      { path: blogStructure.postsArrayFilePath || blogStructure.listingPagePath, content: updatedListingText },
      { path: rendered.filePath, content: rendered.tsxSource },
      { path: routingFilePath, content: updatedAppTsx },
    ];
    commitMessage = `pseo: publish "${entry?.keyword}" — add to ${blogStructure.postsArrayName} and register its page (${overrideRoutePath})`;
    targetRoutePath = overrideRoutePath;
  } else {
    console.log(`${LOG} no detected blog section — falling back to the standalone-route publish path`);
    const routingFilePath = siteProfile?.routingFile;
    if (!routingFilePath) {
      throw new Error('[fetch App.tsx] siteProfile.routingFile is not set — cannot locate the routing file to modify');
    }

    console.log(`${LOG} fetching current routing file — ${routingFilePath}`);
    let currentAppTsx;
    try {
      currentAppTsx = await fetchFileText(org, repoName, BRANCH, routingFilePath);
    } catch (err) {
      throw new Error(`[fetch App.tsx] ${err.message}`);
    }
    console.log(`${LOG} fetched routing file — ${currentAppTsx.length} chars`);

    console.log(`${LOG} inserting import + route into routing file`);
    let updatedAppTsx;
    try {
      updatedAppTsx = insertPageImport(currentAppTsx, rendered.componentName);
      updatedAppTsx = insertOrReplaceRoute(updatedAppTsx, { routePath: rendered.routePath, componentName: rendered.componentName });
    } catch (err) {
      throw new Error(`[insert route] ${err.message}`);
    }
    console.log(`${LOG} routing file updated in memory — ${updatedAppTsx.length} chars`);

    filesToCommit = [
      { path: rendered.filePath, content: rendered.tsxSource },
      { path: routingFilePath, content: updatedAppTsx },
    ];
    commitMessage = `pseo: publish page for "${entry?.keyword}" (${rendered.routePath})`;
    targetRoutePath = rendered.routePath;
  }

  // The whole git-mutating sequence (read head -> build tree -> commit ->
  // update ref) is serialized per project_id, same as githubSync.js's own
  // git_sync stage and for the exact same reason: this could otherwise race
  // a concurrent "make changes" push to the same repo and land on a stale
  // base.
  console.log(`${LOG} writing files via GitHub Git Data API — single commit`);
  let commitSha;
  try {
    commitSha = await runExclusiveForProject(project.id, () => commitFilesToRepo(org, repoName, BRANCH, filesToCommit, commitMessage));
  } catch (err) {
    throw new Error(`[write files] ${err.message}`);
  }
  console.log(`${LOG} commit pushed — sha=${commitSha}`);

  // A full site redeploy (the VPS service clones+builds fresh), not an
  // incremental page-only update — the new page/entry comes along
  // automatically. Same call shape as the main pipeline's runDeployment()
  // (server/lib/deploy.js).
  const slug = project.id;
  const subdomain = project.subdomain || `${slug}.${DOMAIN_SUFFIX}`;
  const appDir = project.app_dir || '';

  console.log(`${LOG} triggering deploy — repo=${project.github_repo} slug=${slug}`);
  let deployResult;
  try {
    deployResult = await deployViaVpsService({ repoFullName: project.github_repo, slug, subdomain, appDir });
  } catch (err) {
    throw new Error(`[deploy] ${err.message}`);
  }
  if (!deployResult.ok) {
    throw new Error(`[deploy] ${deployResult.detail || 'deploy failed'}`);
  }
  console.log(`${LOG} deploy reported success`);

  // Live-checks the target URL specifically, not just the site root — a
  // provider/redeploy reporting success only proves the site itself came
  // back up, not that this particular route actually resolves (same "don't
  // trust a success report alone" principle as checkLive()'s own role in
  // the main pipeline, CLAUDE.md §7).
  const pageUrl = `https://${subdomain}${targetRoutePath}`;
  console.log(`${LOG} live-checking — ${pageUrl}`);
  // 'verifying' written eagerly here, before the (up to ~60s) checkLive()
  // retry loop, same reasoning as publishEntry.js's connected-target path:
  // gives the UI a distinct in-flight state instead of it being
  // indistinguishable from the (much faster) commit/deploy step above.
  const { error: verifyingError } = await supabase.from('lpb_pseo_entries').update({ generation_status: 'verifying' }).eq('id', entry.id);
  if (verifyingError) console.error(`${LOG} Supabase update of generation_status='verifying' failed:`, verifyingError);

  const { reachable, stopped } = await checkLive(pageUrl, undefined, shouldStop);

  if (stopped) {
    console.log(`${LOG} stopped by user request — entryId=${entry.id} — commit already landed (commitSha=${commitSha}), live-check interrupted`);
    const { error: updateError } = await supabase
      .from('lpb_pseo_entries')
      .update({ generation_status: 'stopped', generation_error: null, stopped_by_user: true, stopped_at_stage: 'verifying' })
      .eq('id', entry.id);
    if (updateError) console.error(`${LOG} Supabase update of generation_status='stopped' failed:`, updateError);
    // live/committed/stopped are always explicit booleans here (never left
    // undefined) — matches publishToVerifiedTarget()'s return shape exactly,
    // since callers (processEntriesSequentially in autoRunner.js, and the
    // frontend's `result.live !== false` check) rely on `live`/`committed`
    // being real, present booleans, not "absent means live" the way this
    // function's result used to work before this fix. `committed` is true
    // here because the git commit + deploy trigger already succeeded before
    // this live-check even started — only the live-CONFIRMATION step was
    // interrupted.
    return { ok: true, live: false, committed: true, stopped: true, commitSha, routePath: targetRoutePath };
  }

  if (!reachable) {
    // Soft, non-throwing outcome — matches the connected-target publish
    // path's own "committed" (ambiguous-timeout) convention: the commit
    // genuinely landed, only live-confirmation is inconclusive, which is not
    // the same failure class as the commit itself failing. checkLive()'s
    // signal here is boolean-only (no HTTP status/reason to classify), so
    // this path can only ever produce the ambiguous outcome, never the
    // definitive 'verification_failed' one — that classification is scoped
    // to liveCheck.js's richer signal (server/pseo/liveCheck.js), used by
    // the connected-target path instead.
    const errMsg = `Deployed, but ${pageUrl} did not respond OK within the retry window.`;
    console.warn(`${LOG} committed but NOT confirmed live — ${errMsg}`);
    const { error: updateError } = await supabase
      .from('lpb_pseo_entries')
      .update({ generation_status: 'committed', generation_error: errMsg })
      .eq('id', entry.id);
    if (updateError) console.error(`${LOG} Supabase update of generation_status='committed' failed:`, updateError);
    return { ok: true, live: false, committed: true, stopped: false, commitSha, routePath: targetRoutePath };
  }
  console.log(`${LOG} confirmed live — ${pageUrl}`);

  const nowIso = new Date().toISOString();
  const { error: updateError } = await supabase
    .from('lpb_pseo_entries')
    .update({
      status: 'published',
      live_url: pageUrl,
      page_path: targetRoutePath,
      published_at: nowIso,
      verified_at: nowIso,
      generation_status: 'live',
      generation_error: null,
    })
    .eq('id', entry.id);
  if (updateError) {
    // The page IS genuinely live at this point — a Supabase write failure
    // here is a bookkeeping problem, not a publish failure, so this doesn't
    // throw (that would misreport a successful publish as failed). Logged
    // clearly so it's not silently lost either.
    console.error(`${LOG} Supabase update to lpb_pseo_entries failed:`, updateError);
  }

  console.log(`${LOG} done — routePath=${targetRoutePath} liveUrl=${pageUrl} commitSha=${commitSha}`);
  return { ok: true, live: true, committed: true, stopped: false, liveUrl: pageUrl, commitSha, routePath: targetRoutePath };
}
