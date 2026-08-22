import { researchCompetitors as defaultResearchCompetitors } from './competitorResearch.js';

// ============================================================================
// Content Gap Analysis stage (CLAUDE.md §14).
//
// Sits BEFORE the Strategy/Planner (plannerAgent.js's generatePlan()), inside
// POST /api/pseo/plans — the monthly-calendar request, not the per-entry
// getContentForEntry() chain. It does NOT plan a calendar itself and does NOT
// replace plannerAgent.js — it only produces evidence (real gaps/opportunities)
// that the planner's prompt can use, the same way pagePlanner.js already
// folds researchCompetitors() output into its own prompt as evidence, not a
// decision.
//
// Deliberately ZERO new Claude calls: candidate topics to research come only
// from data already on hand — the site's own real pages
// (siteProfile.existingPages, from readSite.js, no Claude) and previously
// planned keywords/topics (lpb_pseo_entries, already fetched by the caller
// today) — never invented, never guessed by an LLM. Matching, priority,
// search-intent, and page-type are all deterministic heuristics (word-overlap
// similarity, same style as contentMergeDedupe.js's Jaccard comparison; a
// small local copy, not imported, per CLAUDE.md §10's small-per-file-helper
// convention). The only paid/networked call this stage makes is
// researchCompetitors() — REUSED, not duplicated — bounded to a small,
// capped number of candidate topics.
//
// Never throws — same "always the same shape, problems recorded in errors"
// convention as readSite.js's readSiteProfile() / competitorResearch.js's
// researchCompetitors(). A caller can always trust the return shape.
// ============================================================================

const LOG = '[pseo:gap-analysis]';

// Bounds how many real SerpAPI searches one gap-analysis run can spend — the
// one real cost this stage adds. Deliberately small and local (not
// env-configurable) to keep this a minimal, easily-reasoned-about constant;
// revisit if a project's real usage shows this is too tight.
const MAX_CANDIDATE_TOPICS = 6;

// A short fixed delay between sequential researchCompetitors() calls — same
// "sequential, not parallel, to respect rate limits" discipline as
// imagePipeline.js's Gemini loop / contentWriter.js's section loop.
const RESEARCH_DELAY_MS = 500;

// How similar a competitor finding has to be to an existing site topic/
// planned keyword before it's considered "already covered" (dropped, not a
// gap). Deliberately more permissive than contentMergeDedupe.js's 0.85
// "clearly the exact same question" bar — here we're matching a competitor's
// page TITLE against our own page title/keyword, which is rarely a near-exact
// restatement even when it's genuinely the same topic (e.g. "CNC Machining
// Services" vs. "Custom CNC Machining"), so a lower bar avoids under-covering
// (missing real overlaps) and over-reporting the same topic as a "gap."
const SITE_MATCH_THRESHOLD = 0.5;

// How similar two competitor findings (from different candidate queries) have
// to be before they're merged into one grouped Finding instead of reported
// twice.
const GROUP_MATCH_THRESHOLD = 0.6;

// Caps the keywordOpportunities list injected into the planner's prompt —
// keeps prompt size bounded regardless of how many raw findings a run turns up.
const MAX_KEYWORD_OPPORTUNITIES = 20;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^\w\s]/g, '')
    .replace(/\s+/g, ' ');
}

// Jaccard similarity over word sets — deterministic, cheap, symmetric. Same
// approach as contentMergeDedupe.js's wordOverlapSimilarity, duplicated
// locally rather than imported (small per-file helper, CLAUDE.md §10).
function wordOverlapSimilarity(a, b) {
  const wordsA = new Set(a.split(' ').filter(Boolean));
  const wordsB = new Set(b.split(' ').filter(Boolean));
  if (!wordsA.size || !wordsB.size) return 0;
  let intersection = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) intersection++;
  }
  const union = wordsA.size + wordsB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

// True if `text` is already represented in `siteTopics` — an exact match, or
// word-overlap at or above a threshold. The threshold is raised (0.9, near-
// exact only) when the site topic itself is a short (<=2 word) bare keyword:
// a plain keyword like "cnc machining" being planned/targeted does NOT prove
// a specific longer finding like "CNC machining cost guide" is actually
// covered — that's exactly the kind of narrower angle this stage exists to
// surface, so a short keyword must not swallow every related finding via
// loose word overlap. A longer, more descriptive site topic (a real page
// title, or an entry's fuller `topic` field) keeps the more permissive
// SITE_MATCH_THRESHOLD, since a genuine paraphrase there really is coverage
// (e.g. "CNC Machining Services" vs. "Custom CNC Machining").
// Empty text is treated as "covered" (nothing to report), not as a gap.
function isCoveredBySite(text, siteTopics) {
  const norm = normalizeText(text);
  if (!norm) return true;
  for (const t of siteTopics) {
    const tn = normalizeText(t.topic);
    if (!tn) continue;
    if (tn === norm) return true;
    const tnWordCount = tn.split(' ').filter(Boolean).length;
    const threshold = tnWordCount <= 2 ? 0.9 : SITE_MATCH_THRESHOLD;
    if (wordOverlapSimilarity(norm, tn) >= threshold) return true;
  }
  return false;
}

const TRANSACTIONAL_RE = /\b(buy|price|pricing|cost|quote|hire|near me|for sale|order now|book(?:ing)?|get a quote)\b/i;
const COMMERCIAL_RE = /\b(vs\.?|versus|compare|comparison|best|top\s*\d*|review|alternative)\b/i;

// Deterministic keyword-heuristic classification — no Claude call. Good
// enough for "informational vs. commercial-investigation vs. transactional"
// at the level this stage needs it (evidence for the planner, not a final
// decision), same "good enough, not a real NLP model" discipline as this
// codebase's other regex-based extractors (readSite.js's extractBalancedBlock
// etc.).
function classifyIntent(text) {
  const t = text || '';
  if (TRANSACTIONAL_RE.test(t)) return 'transactional';
  if (COMMERCIAL_RE.test(t)) return 'commercial';
  return 'informational';
}

// Mirrors plannerAgent.js's own page_type vocabulary (blog/article/landing/
// comparison/guide) so a downstream reader never sees an unfamiliar value.
function suggestPageType(intent, sourceType) {
  if (intent === 'transactional') return 'landing';
  if (intent === 'commercial') return 'comparison';
  return sourceType === 'subtopic' ? 'article' : 'guide';
}

function priorityFor({ occurrenceCount, bestPosition, isPaa, isFeatured }) {
  if (isFeatured) return 'high';
  if (occurrenceCount >= 2) return 'high';
  if (typeof bestPosition === 'number' && bestPosition <= 3) return 'high';
  if (isPaa) return 'medium'; // Google already surfaces this as a real, explicit user question
  if (typeof bestPosition === 'number' && bestPosition <= 6) return 'medium';
  return 'low';
}

function priorityRank(p) {
  return p === 'high' ? 2 : p === 'medium' ? 1 : 0;
}

// The "already covered" baseline gap-analysis diffs against — every real
// site page title plus every previously planned keyword/topic, UNCAPPED
// (this is a comparison set, not something that costs anything to grow).
function buildSiteTopics({ siteProfile, existingEntries }) {
  const seen = new Set();
  const topics = [];
  const add = (topic, source) => {
    const norm = normalizeText(topic);
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    topics.push({ topic: String(topic).trim(), source });
  };
  for (const p of siteProfile?.existingPages || []) {
    if (p?.title) add(p.title, 'existing-page');
  }
  for (const e of existingEntries || []) {
    if (e?.keyword) add(e.keyword, 'planned-keyword');
    if (e?.topic) add(e.topic, 'planned-keyword');
  }
  return topics;
}

// The SEED list actually researched via SerpAPI — capped, and deliberately
// prioritizes previously-planned keywords/topics (today's real strategic
// focus) before falling back to the site's own page titles. Never invents a
// topic: every candidate is something this project's own data already
// contains.
function buildCandidateTopics({ siteProfile, existingEntries }) {
  const seen = new Set();
  const candidates = [];
  const add = (topic, source) => {
    if (candidates.length >= MAX_CANDIDATE_TOPICS) return;
    const norm = normalizeText(topic);
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    candidates.push({ topic: String(topic).trim(), source });
  };
  for (const e of existingEntries || []) {
    if (e?.keyword) add(e.keyword, 'planned-keyword');
  }
  for (const e of existingEntries || []) {
    if (e?.topic) add(e.topic, 'planned-keyword');
  }
  for (const p of siteProfile?.existingPages || []) {
    if (p?.title) add(p.title, 'existing-page');
  }
  return candidates;
}

// Groups near-duplicate raw findings (across different candidate queries)
// into one Finding per underlying topic/question, merging evidence and
// boosting priority by occurrence count. `textField` is 'title' for
// organic/featured-snippet findings or 'question' for PAA findings — both
// raw shapes carry a `candidateKeyword` and optional `position`.
function groupFindings(rawList, textField) {
  const groups = [];
  for (const raw of rawList) {
    const text = raw[textField];
    if (!text) continue;
    const normText = normalizeText(text);
    let group = groups.find((g) => {
      const normTopic = normalizeText(g.topic);
      return normTopic === normText || wordOverlapSimilarity(normTopic, normText) >= GROUP_MATCH_THRESHOLD;
    });
    if (!group) {
      group = { topic: text, items: [] };
      groups.push(group);
    }
    group.items.push(raw);
  }

  const isPaa = textField === 'question';
  return groups.map((g, idx) => {
    const relatedCandidateKeywords = [...new Set(g.items.map((i) => i.candidateKeyword))];
    const occurrenceCount = relatedCandidateKeywords.length;
    const bestPosition = g.items.reduce(
      (min, i) => (typeof i.position === 'number' && (min === null || i.position < min) ? i.position : min),
      null
    );
    const isFeatured = g.items.some((i) => i.__featured);
    const intent = classifyIntent(g.topic);
    return {
      id: `${textField}-${idx}`,
      topic: g.topic,
      relatedCandidateKeywords,
      priority: priorityFor({ occurrenceCount, bestPosition, isPaa, isFeatured }),
      suggestedSearchIntent: intent,
      suggestedPageType: suggestPageType(intent, isPaa ? 'subtopic' : 'topic'),
      evidence: g.items.map((i) => ({
        type: i.__featured ? 'featured_snippet' : isPaa ? 'paa' : 'organic',
        title: i.title || null,
        question: i.question || null,
        snippet: i.snippet || null,
        link: i.link || null,
        position: typeof i.position === 'number' ? i.position : null,
        candidateKeyword: i.candidateKeyword,
      })),
      occurrenceCount,
    };
  });
}

// Same shape every time, whatever the reason — a downstream caller never has
// to guard against a missing key, only against empty arrays within it.
function emptyResult({ projectId, siteTopics, candidateTopics, errors, siteProfileHadErrors }) {
  return {
    projectId,
    generatedAt: new Date().toISOString(),
    candidateTopics: candidateTopics || [],
    siteExistingTopics: siteTopics || [],
    competitorCoveredNotOnSite: [],
    missingTopics: [],
    missingSubtopics: [],
    keywordOpportunities: [],
    contentGaps: [],
    errors: errors || [],
    sourceMeta: {
      candidateCount: (candidateTopics || []).length,
      queriesRun: 0,
      siteTopicsCount: (siteTopics || []).length,
      competitorErrors: [],
      siteProfileHadErrors: Boolean(siteProfileHadErrors),
    },
  };
}

// Compares a project's existing site content + previously planned PSEO
// keywords against what's currently ranking (via researchCompetitors(), REUSED
// not duplicated) for a small, capped set of candidate topics drawn only from
// that same existing data — never invents a topic, a fact, or a keyword.
// Returns a structured, reusable result the caller can fold into
// plannerAgent.js's prompt as evidence (see CLAUDE.md §14) — this function
// itself makes no planning decision and never writes to Supabase.
//
// `researchCompetitorsImpl` is injectable (defaults to the real
// researchCompetitors()) purely so tests can stub it out without a real
// network/SerpAPI call — same dependency-injection convention as
// websiteSnapshot.js's `fetchImpl`.
export async function analyzeContentGaps({ project, siteProfile, existingEntries = [], researchCompetitorsImpl = defaultResearchCompetitors }) {
  const projectId = project?.id || null;
  console.log(`${LOG} starting — projectId=${projectId}`);

  const siteProfileHadErrors = Boolean(siteProfile?.errors?.length);
  const baseErrors = siteProfileHadErrors
    ? [`Site profile had ${siteProfile.errors.length} issue(s) — gap analysis may be based on incomplete site data`]
    : [];

  const siteTopics = buildSiteTopics({ siteProfile, existingEntries });
  const candidateTopics = buildCandidateTopics({ siteProfile, existingEntries });

  if (!candidateTopics.length) {
    console.log(`${LOG} no candidate topics available (no site pages or planned keywords yet) — skipping competitor research`);
    return emptyResult({
      projectId,
      siteTopics,
      candidateTopics,
      siteProfileHadErrors,
      errors: [
        ...baseErrors,
        'No candidate topics available yet — expected for a brand-new project with no deployed site pages or prior PSEO plans',
      ],
    });
  }

  const competitorErrors = [];
  const rawOrganicFindings = [];
  const rawPaaFindings = [];

  for (let i = 0; i < candidateTopics.length; i++) {
    const candidate = candidateTopics[i];
    if (i > 0) await delay(RESEARCH_DELAY_MS);
    console.log(`${LOG} researching candidate ${i + 1}/${candidateTopics.length} — "${candidate.topic}"`);

    let research;
    try {
      research = await researchCompetitorsImpl(candidate.topic);
    } catch (err) {
      console.error(`${LOG} researchCompetitors threw unexpectedly for "${candidate.topic}":`, err);
      competitorErrors.push({ candidate: candidate.topic, error: err.message });
      continue;
    }

    if (research?.errors?.length) {
      competitorErrors.push({ candidate: candidate.topic, error: research.errors.join('; ') });
    }

    for (const r of research?.topOrganic || []) {
      if (!r?.title) continue;
      rawOrganicFindings.push({
        title: r.title,
        snippet: r.snippet,
        link: r.link,
        position: r.position,
        candidateKeyword: candidate.topic,
      });
    }
    for (const q of research?.peopleAlsoAsk || []) {
      if (!q?.question) continue;
      rawPaaFindings.push({ question: q.question, snippet: q.snippet, candidateKeyword: candidate.topic });
    }
    if (research?.featuredSnippet?.title || research?.featuredSnippet?.answer) {
      rawOrganicFindings.push({
        title: research.featuredSnippet.title || research.featuredSnippet.answer,
        snippet: research.featuredSnippet.answer,
        link: research.featuredSnippet.link,
        position: null,
        candidateKeyword: candidate.topic,
        __featured: true,
      });
    }
  }

  const uncoveredOrganic = rawOrganicFindings.filter((f) => !isCoveredBySite(f.title, siteTopics));
  const uncoveredPaa = rawPaaFindings.filter((f) => !isCoveredBySite(f.question, siteTopics));

  const competitorCoveredNotOnSite = uncoveredOrganic
    .filter((f) => !f.__featured)
    .map((f, idx) => ({
      id: `raw-organic-${idx}`,
      topic: f.title,
      relatedCandidateKeywords: [f.candidateKeyword],
      priority: priorityFor({ occurrenceCount: 1, bestPosition: f.position, isPaa: false, isFeatured: false }),
      suggestedSearchIntent: classifyIntent(f.title),
      suggestedPageType: suggestPageType(classifyIntent(f.title), 'topic'),
      evidence: [
        { type: 'organic', title: f.title, question: null, snippet: f.snippet, link: f.link, position: f.position ?? null, candidateKeyword: f.candidateKeyword },
      ],
      occurrenceCount: 1,
    }));

  const missingTopics = groupFindings(uncoveredOrganic, 'title');
  const missingSubtopics = groupFindings(uncoveredPaa, 'question');

  const keywordOpportunities = [...missingTopics, ...missingSubtopics]
    .map((f) => ({ ...f, keyword: f.topic }))
    .sort((a, b) => priorityRank(b.priority) - priorityRank(a.priority) || b.occurrenceCount - a.occurrenceCount)
    .slice(0, MAX_KEYWORD_OPPORTUNITIES);

  const contentGaps = [...missingTopics, ...missingSubtopics];

  const result = {
    projectId,
    generatedAt: new Date().toISOString(),
    candidateTopics,
    siteExistingTopics: siteTopics,
    competitorCoveredNotOnSite,
    missingTopics,
    missingSubtopics,
    keywordOpportunities,
    contentGaps,
    errors: [...baseErrors, ...competitorErrors.map((e) => `SerpAPI research failed for "${e.candidate}": ${e.error}`)],
    sourceMeta: {
      candidateCount: candidateTopics.length,
      queriesRun: candidateTopics.length,
      siteTopicsCount: siteTopics.length,
      competitorErrors,
      siteProfileHadErrors,
    },
  };

  console.log(
    `${LOG} done — candidates=${candidateTopics.length} missingTopics=${missingTopics.length} ` +
      `missingSubtopics=${missingSubtopics.length} keywordOpportunities=${keywordOpportunities.length} errors=${result.errors.length}`
  );
  return result;
}
