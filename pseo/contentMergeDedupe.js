import { mergeKnowledgeBaseIntoCompanyData } from './knowledgeExtraction.js';

// ============================================================================
// Content Merge & Dedupe stage (additive, CLAUDE.md §14).
//
// Sits between Knowledge Extraction (knowledgeExtraction.js) and the
// Blueprint stage (pagePlanner.js's planPage()) in the per-entry generation
// chain — see publishEntry.js's getContentForEntry(), the one call site this
// stage is wired into. Its only job: remove a competitor "People Also Ask"
// question when it's a CLEAR duplicate of a question the Knowledge Base's
// own FAQs already answer, so the planner prompt isn't told the same
// question twice.
//
// Deliberately narrow and fully deterministic — no Claude call:
// - Knowledge Base data is NEVER modified or filtered here — it is only
//   read for comparison, never written to, so nothing in this stage can
//   drop Knowledge Base information. The Knowledge Base is authoritative.
// - Only `competitorInsights.peopleAlsoAsk` is a dedup candidate, compared
//   ONLY against `knowledgeBase.faqs[].question` — the one apples-to-apples
//   comparison (question vs. question) that can be judged "clearly
//   duplicate" without fuzzy prose-vs-prose matching, which is exactly
//   where a false positive would silently drop something distinct.
// - `topOrganic`, `featuredSnippet`, and every non-duplicate PAA question
//   pass through completely unchanged, verbatim — including anything that
//   contradicts the Knowledge Base, since this stage never evaluates
//   contradiction, only redundancy.
// ============================================================================

const LOG = '[pseo:merge-dedupe]';

// "Clearly the same question" bar, not "related topic" — a high Jaccard
// (word-overlap) threshold so this only catches near-exact restatements,
// never merely-similar questions. An exact match after normalization always
// counts as a duplicate regardless of this threshold.
const DUPLICATE_SIMILARITY_THRESHOLD = 0.85;

function normalizeQuestion(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^\w\s]/g, '')
    .replace(/\s+/g, ' ');
}

// Jaccard similarity over word sets (intersection size / union size) —
// deterministic, cheap, symmetric. Good enough for "is this clearly the same
// question," not a real semantic-similarity measure.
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

function isDuplicateQuestion(paaQuestion, kbQuestion) {
  const a = normalizeQuestion(paaQuestion);
  const b = normalizeQuestion(kbQuestion);
  if (!a || !b) return false;
  if (a === b) return true;
  return wordOverlapSimilarity(a, b) >= DUPLICATE_SIMILARITY_THRESHOLD;
}

// Filters competitorInsights.peopleAlsoAsk down to only the questions that
// aren't a clear duplicate of a Knowledge Base FAQ question. Never mutates
// either input array; returns a NEW array (or the original peopleAlsoAsk
// array, unchanged, when there's nothing to dedupe against).
function dedupePeopleAlsoAsk(peopleAlsoAsk, kbFaqs) {
  if (!Array.isArray(peopleAlsoAsk) || !peopleAlsoAsk.length) return peopleAlsoAsk || [];
  if (!Array.isArray(kbFaqs) || !kbFaqs.length) return peopleAlsoAsk;

  const kept = [];
  let droppedCount = 0;
  for (const paa of peopleAlsoAsk) {
    const matchedFaq = kbFaqs.find((faq) => isDuplicateQuestion(paa?.question, faq?.question));
    if (matchedFaq) {
      droppedCount++;
      console.log(`${LOG} dropping duplicate PAA question "${paa?.question}" — matches KB FAQ "${matchedFaq.question}"`);
    } else {
      kept.push(paa);
    }
  }
  if (droppedCount) {
    console.log(`${LOG} dropped ${droppedCount} of ${peopleAlsoAsk.length} People-Also-Ask question(s) as duplicates of existing KB FAQs`);
  }
  return kept;
}

// Combines Knowledge Base output + Competitor Research output into the
// exact shapes planPage()/writePageContent() already accept — a companyData
// STRING (via the existing mergeKnowledgeBaseIntoCompanyData(), reused, not
// reimplemented) and a competitorInsights OBJECT with the same field names
// researchCompetitors() already produces, just with peopleAlsoAsk deduped.
// No shape change reaches pagePlanner.js/contentWriter.js.
//
// Deliberately NEVER THROWS — same convention as extractKnowledgeBase()/
// researchCompetitors(): a bug in this stage must never break an existing,
// working publish. On any internal error, degrades to passing
// competitorInsights through completely unmodified (no dedup happened),
// which is always a safe fallback since it's exactly what the pipeline did
// before this stage existed.
export function mergeAndDedupeResearch({ companyData, knowledgeBase, competitorInsights }) {
  const companyDataText = mergeKnowledgeBaseIntoCompanyData(companyData, knowledgeBase);
  try {
    const dedupedPeopleAlsoAsk = dedupePeopleAlsoAsk(competitorInsights?.peopleAlsoAsk, knowledgeBase?.faqs);
    return { companyDataText, competitorInsights: { ...competitorInsights, peopleAlsoAsk: dedupedPeopleAlsoAsk } };
  } catch (err) {
    console.error(`${LOG} dedupe failed unexpectedly — passing competitor insights through unmodified:`, err);
    return { companyDataText, competitorInsights };
  }
}
