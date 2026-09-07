import { generateText } from '../lib/aiProvider.js';

// ============================================================================
// Resource extraction stage — Phase 1 of the Resource-Based CTA feature.
//
// Turns a resource-listing page's snapshot (readWebsiteSnapshot(), reused
// as-is — NOT a second crawler) into a clean, structured list of the actual
// resources found on it: { title, url, topic, description }. This is a NEW,
// setup-time-only stage — it does not run per page, does not touch
// pagePlanner.js/contentWriter.js/renderers/publishers, and does not
// generate any CTA. Phase 2 (not built here) is what would actually match a
// resource to a blog topic and render a Resource CTA from this list.
//
// Modeled directly on knowledgeExtraction.js's own pattern: never throws,
// degrades to an empty result on any failure, strict-JSON-only prompt,
// field-by-field coercion so a malformed/missing field from the AI provider
// never propagates a wrong shape downstream.
// ============================================================================

const LOG = '[pseo:resource-extraction]';
const MAX_TOKENS = 4000; // headroom for a real resource-listing page's worth of entries
// A resource-listing page reasonably has dozens of entries at most; caps
// runaway output the same way plannerAgent.js's MAX_ENTRIES caps its own
// list, rather than trusting the prompt instruction alone.
const MAX_RESOURCES = 60;

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function asStringOrNull(v) {
  return isNonEmptyString(v) ? v.trim() : null;
}

// Same shape every time, whatever went wrong — matches
// knowledgeExtraction.js's emptyKnowledgeBase()/readSite.js's emptyProfile()
// convention, so a caller never has to guard against a missing key.
function emptyResourceMap({ sourceUrl, errors }) {
  return {
    resources: [],
    meta: { sourceUrl: sourceUrl || null, extractedAt: new Date().toISOString(), errors },
  };
}

// A resource is only kept if it has a real title AND a real, absolute URL —
// no partial/half-formed entries. `url` is validated as an actual URL here
// (not just "is a string") so a malformed value from the AI provider can
// never end up looking like a real link later.
function isValidAbsoluteUrl(v) {
  if (!isNonEmptyString(v)) return false;
  try {
    const parsed = new URL(v.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

// Normalizes one raw candidate into the final shape, or null if it doesn't
// meet the minimum bar (real title + real absolute URL) — filtered out by
// the caller, never coerced into a fake entry.
function normalizeResource(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const title = asStringOrNull(item.title);
  const url = asStringOrNull(item.url);
  if (!title || !isValidAbsoluteUrl(url)) return null;
  return {
    title,
    url: url.trim(),
    topic: asStringOrNull(item.topic),
    description: asStringOrNull(item.description),
  };
}

// Dedupes by normalized URL (trailing slash/query-string-insensitive would
// be over-engineering for this phase — exact-string-after-trim is enough
// for "the same crawl returning the same href twice", the realistic case),
// keeping the first (richest-so-far) occurrence.
function dedupeByUrl(resources) {
  const seen = new Set();
  const out = [];
  for (const r of resources) {
    const key = r.url.replace(/\/+$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

// Formats the snapshot's same-origin links (readWebsiteSnapshot()'s own
// `links` field, already { path, title } pairs relative to the crawled
// page) into a plain list the prompt can point at — this is the raw
// candidate pool the AI provider is asked to filter/classify, not asked to
// invent from nothing.
function formatCandidateLinks(links, baseUrl) {
  if (!Array.isArray(links) || !links.length) return 'None found on the page.';
  return links
    .map((l) => {
      let absolute = l.path;
      try {
        absolute = new URL(l.path, baseUrl).toString();
      } catch {
        // keep the raw path if it somehow doesn't resolve — the prompt is
        // told below to only use URLs that look real anyway, and
        // normalizeResource() above is the real backstop regardless.
      }
      return `- ${absolute} — anchor text: "${l.title || '(none)'}"`;
    })
    .join('\n');
}

function buildExtractionPrompt({ sourceUrl, title, description, bodyText, candidateLinksBlock }) {
  return `You are extracting a clean, structured list of RESOURCES (guides, tools, templates, checklists, articles, downloads, etc.) from one company's resource-listing page, so a later content pipeline can reference the right resource for the right topic.

Resource page URL: ${sourceUrl}
Page title: ${title || 'None'}
Page description: ${description || 'None'}

Visible page text (for context — use this to understand each resource's real topic, not to invent new ones):
${bodyText || 'None extracted'}

Links found on this exact page (the ONLY urls you may use — never invent, guess, or modify a URL, never use a URL that isn't in this list):
${candidateLinksBlock}

Your task: identify which of the links above are genuine, individual RESOURCES (a specific guide/tool/template/checklist/article/download a reader would click through to) — not navigation, not social media, not footer/legal links (privacy policy, terms, contact, about, home), not the resource-listing page itself, not pagination.

For each real resource you identify:
- "title": the resource's actual name/title (from its anchor text or the surrounding page text — never invented)
- "url": copied EXACTLY from the links list above — never altered, never a URL not present in that list
- "topic": a short phrase describing what the resource is about (e.g. "LinkedIn lead generation", "email deliverability"), inferred from its title/context — null if genuinely unclear
- "description": a one-sentence description if the page text gives you enough to write one — null if not

If a link's anchor text alone isn't enough to tell whether it's a real resource, use the surrounding page text as context. If you cannot confidently identify ANY real resources on this page, return an empty array — do not force entries that don't fit.

Deduplicate — if the same resource is linked more than once, include it only once.

Output STRICT JSON only — no prose before or after, no markdown code fences. The output must be a single JSON object with exactly this shape:
{
  "resources": [
    { "title": "string", "url": "string", "topic": "string or null", "description": "string or null" }
  ]
}`;
}

// Same defensive fence-strip every PSEO Claude-calling module duplicates
// (plannerAgent.js, pagePlanner.js, contentWriter.js, readSite.js,
// knowledgeExtraction.js) rather than sharing — this codebase's own
// small-per-file-helper convention.
function stripCodeFence(text) {
  return text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();
}

// Extracts a structured resource list from a resource-listing page's
// snapshot (readWebsiteSnapshot()'s own return shape — { title, description,
// bodyText, links, normalizedUrl }, the SAME shape used elsewhere in this
// pipeline; no second crawler here). Does NOT crawl anything itself and does
// NOT write to Supabase — same separation-of-concerns convention as
// extractKnowledgeBase()/readSiteProfile() (the caller owns both the crawl
// and persistence).
//
// Deliberately NEVER THROWS — a failed or malformed extraction must never
// block project creation (Phase 1's own explicit requirement: an
// invalid/unreachable resource URL must degrade to an empty resource map,
// not crash setup). Every failure mode (no snapshot data, a failed AI
// provider call, unparseable/malformed JSON) degrades to the same
// emptyResourceMap() shape with `meta.errors` populated — same "never
// throw, always the same shape" convention as knowledgeExtraction.js/
// readSite.js/competitorResearch.js.
//
// `aiConfig` (optional — { provider, model, generateTextImpl }) — a
// project's persisted ai_provider/ai_model, same convention as every other
// PSEO AI stage. Omitting it falls back to aiProvider.js's own
// env-based default.
export async function extractResourcesFromSnapshot({ snapshot, sourceUrl, aiConfig }) {
  const data = snapshot?.data || null;
  console.log(`${LOG} starting — sourceUrl=${sourceUrl || 'none'} hasSnapshotData=${Boolean(data)}`);

  if (!data) {
    console.log(`${LOG} no snapshot data available — returning empty resource map`);
    return emptyResourceMap({ sourceUrl, errors: ['No snapshot data available for this URL'] });
  }

  const links = Array.isArray(data.links) ? data.links : [];
  if (!links.length && !data.bodyText) {
    console.log(`${LOG} snapshot has no links or body text — returning empty resource map`);
    return emptyResourceMap({ sourceUrl, errors: ['No links or visible text found on the resource page'] });
  }

  const candidateLinksBlock = formatCandidateLinks(links, data.normalizedUrl || sourceUrl);
  const prompt = buildExtractionPrompt({
    sourceUrl: data.normalizedUrl || sourceUrl,
    title: data.title,
    description: data.description,
    bodyText: data.bodyText,
    candidateLinksBlock,
  });

  // Streaming, not a non-streaming call — same confirmed-necessary reason as
  // every other PSEO AI call (plannerAgent.js/pagePlanner.js/
  // contentWriter.js/knowledgeExtraction.js): a non-streaming call hangs
  // once the response is long enough.
  const callAi = aiConfig?.generateTextImpl || generateText;
  let fullText = '';
  try {
    console.log(`${LOG} calling AI provider (streaming) — promptLength=${prompt.length}`);
    fullText = await callAi({ prompt, maxTokens: MAX_TOKENS, provider: aiConfig?.provider, model: aiConfig?.model, stage: 'resource-extraction' });
    console.log(`${LOG} AI provider stream completed — fullText.length=${fullText.length}`);
  } catch (err) {
    // Never log the raw error object's full stack alongside anything that
    // could contain a credential — this call only ever carries a public
    // page's own text/links, never a token/key, so err.message alone is
    // already safe, same as every other PSEO stage's error logging.
    console.error(`${LOG} AI provider call failed: ${err.message}`);
    return emptyResourceMap({ sourceUrl, errors: [`AI provider call failed: ${err.message}`] });
  }

  let parsed;
  try {
    parsed = JSON.parse(stripCodeFence(fullText));
  } catch (err) {
    console.error(`${LOG} failed to parse AI provider response as JSON: ${err.message}`);
    return emptyResourceMap({ sourceUrl, errors: [`Failed to parse extraction response: ${err.message}`] });
  }

  const rawResources = Array.isArray(parsed?.resources) ? parsed.resources : [];
  const resources = dedupeByUrl(rawResources.map(normalizeResource).filter(Boolean)).slice(0, MAX_RESOURCES);

  console.log(`${LOG} done — sourceUrl=${data.normalizedUrl || sourceUrl} rawCount=${rawResources.length} keptCount=${resources.length}`);
  return {
    resources,
    meta: { sourceUrl: data.normalizedUrl || sourceUrl || null, extractedAt: new Date().toISOString(), errors: [] },
  };
}
