import { generateText } from '../lib/aiProvider.js';

// PSEO is slow-burn by design (pages are meant to be published gradually,
// not dumped all at once) — this remains an ABSOLUTE ceiling regardless of
// requested page count, so a planning call's Claude cost is always bounded.
// The actual TARGET the prompt asks for is the caller's requested page
// count (see buildPlannerPrompt()'s `pageCount` handling below) — this is
// only ever the backstop, never the number the prompt tells Claude to aim
// for.
const MAX_ENTRIES = 50;

// "Clearly the same opportunity" bar for keyword-level dedup, applied to
// every planner output (both the automatic and user-input-driven paths)
// before it's ever shown to the user for review. Sits between
// contentGapAnalysis.js's looser 0.5 "already covered by an existing page"
// bar (comparing a candidate against unrelated prose) and
// contentMergeDedupe.js's stricter 0.85 "same question" bar (comparing two
// PAA questions) — here we're comparing two short KEYWORD PHRASES against
// each other, where a mechanical reorder/synonym-swap ("keyword A" vs "best
// keyword A" vs "keyword A company") shares most of its words and must be
// caught, while two genuinely distinct angles on the same broad topic
// should not be.
const KEYWORD_DUPLICATE_THRESHOLD = 0.75;

function normalizeForDedupe(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^\w\s]/g, '')
    .replace(/\s+/g, ' ');
}

// Jaccard word-overlap similarity — same small local helper this codebase
// already duplicates per-file rather than importing (CLAUDE.md §10).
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

// Drops any entry whose keyword is a near-duplicate of one already kept —
// belt-and-suspenders on top of the prompt's own "no mechanical word-order
// variations" instruction, same "never trust the model alone" principle as
// this file's existing MAX_ENTRIES enforcement. Keeps the FIRST occurrence
// (Claude's own preferred ordering), drops later near-duplicates. Compares
// keyword-against-keyword AND keyword-against-topic, since a genuinely
// duplicate opportunity can restate itself across either field.
export function dedupeKeywordEntries(entries) {
  const kept = [];
  for (const entry of entries || []) {
    const candidateKeyword = normalizeForDedupe(entry?.keyword);
    const candidateTopic = normalizeForDedupe(entry?.topic);
    if (!candidateKeyword) continue;
    const isDuplicate = kept.some((k) => {
      const keptKeyword = normalizeForDedupe(k.keyword);
      const keptTopic = normalizeForDedupe(k.topic);
      if (candidateKeyword === keptKeyword) return true;
      if (wordOverlapSimilarity(candidateKeyword, keptKeyword) >= KEYWORD_DUPLICATE_THRESHOLD) return true;
      if (candidateTopic && keptTopic && wordOverlapSimilarity(candidateTopic, keptTopic) >= KEYWORD_DUPLICATE_THRESHOLD) return true;
      return false;
    });
    if (isDuplicate) {
      console.log(`[pseo:planner] dropping near-duplicate keyword opportunity: "${entry.keyword}"`);
      continue;
    }
    kept.push(entry);
  }
  return kept;
}

// Formats the Content Gap Analysis stage's output (contentGapAnalysis.js,
// run BEFORE this planner by pseoRoutes.js's POST /plans) into a prompt
// section — evidence for the planner to weigh, never a decision it has to
// follow. Falls back to a plain "nothing available" line when gap analysis
// found nothing (or wasn't run/failed) — same "leave the prompt working with
// reduced info" convention as pagePlanner.js's formatCompetitorInsights().
function formatGapAnalysisBlock(gapAnalysis) {
  if (!gapAnalysis || !Array.isArray(gapAnalysis.keywordOpportunities) || !gapAnalysis.keywordOpportunities.length) {
    return 'No gap analysis data available for this planning cycle — plan from the company data alone.';
  }
  const lines = gapAnalysis.keywordOpportunities
    .slice(0, 15)
    .map(
      (opp) =>
        `- "${opp.topic}" (priority: ${opp.priority}, intent: ${opp.suggestedSearchIntent}, suggested type: ${opp.suggestedPageType}) — seen in competitor research related to: ${opp.relatedCandidateKeywords.join(', ')}`
    )
    .join('\n');
  return `Content gap analysis findings — real opportunities identified by comparing this company's existing site content and previously planned keywords against what's currently ranking for related searches:\n${lines}`;
}

// The page-count target every prompt below asks Claude to aim for — never
// the old flat "up to 50" instruction (CLAUDE.md-era default). `pageCount`
// is the user's requested number of pages (the /setup screen's 1-20
// dropdown); MAX_ENTRIES stays as the absolute ceiling actually enforced in
// code (generatePlan()'s own .slice()), never the number Claude is told to
// target. Quality still comes before hitting the number exactly — every
// prompt below explicitly allows Claude to return fewer than requested
// rather than pad with near-duplicates.
function targetCountInstruction(pageCount) {
  const n = Number.isInteger(pageCount) && pageCount > 0 ? Math.min(pageCount, MAX_ENTRIES) : null;
  if (!n) {
    return `Produce a substantial but bounded calendar — AT MOST ${MAX_ENTRIES} entries. Do not exceed this under any circumstances.`;
  }
  return `Produce approximately ${n} entries — this is the user's requested page count, and the target you should design the calendar AROUND, not a number to hit afterward by padding or trimming a differently-sized list. If this company's niche genuinely cannot support ${n} distinct, high-quality opportunities without resorting to near-duplicates or mechanical keyword variations, produce fewer — quality and genuine distinctness always come before matching the exact number. Never exceed ${MAX_ENTRIES} entries under any circumstances.`;
}

function buildPlannerPrompt({ companyName, companyData, scrapedText, liveUrl, monthIndex, existingKeywords, gapAnalysis, pageCount }) {
  const priorKeywordsBlock =
    monthIndex > 1 && existingKeywords.length
      ? `Keywords already covered in prior months' plans for this company — do NOT repeat any of these:\n${existingKeywords.map((k) => `- ${k}`).join('\n')}`
      : 'This is the first month\'s plan for this company — no prior keywords to avoid yet.';

  const gapAnalysisBlock = formatGapAnalysisBlock(gapAnalysis);

  return `You are a programmatic SEO (PSEO) strategist planning a content calendar for a company's website.

Company name: ${companyName || 'Not provided'}
Live site: ${liveUrl || 'Not yet live'}

Company data:
${companyData || 'None provided'}

Additional scraped website context:
${scrapedText || 'None provided'}

This is month ${monthIndex} of an ongoing PSEO strategy for this company.

${priorKeywordsBlock}

${gapAnalysisBlock}

Your task: research this company's niche and produce a strategic content calendar of keyword-targeted pages optimized for three things at once:
1. SEO — traditional search-engine visibility (search intent, on-page targeting, internal linking opportunities).
2. GEO (Generative Engine Optimization) — being cited/quoted by generative AI answer tools (ChatGPT, Perplexity, Google AI Overviews) as a trustworthy source.
3. AEO (Answer Engine Optimization) — structured, directly-answerable content suited to featured snippets and voice/answer-engine results.

Rules:
- Produce a strategic mix of page types appropriate to the niche (e.g. blog, article, landing, comparison, guide) — you decide what best serves this company's niche and goals.
- Optimize for both immediate visibility (some quicker-win, lower-competition keywords) and long-term authority (some higher-value, more competitive keywords) — this is a long-term calendar, not just a quick-win list.
- Never invent facts about the company that aren't supported by the company data/scraped context above.
- Use the content gap analysis findings above as real, evidence-backed opportunities where they genuinely fit this company's strategy — you are not required to include every one, and they never override the "never invent facts" rule.
- ${targetCountInstruction(pageCount)}
- Every entry must represent a genuinely distinct search intent/opportunity — never a mechanical word-order variation, synonym swap, or near-restatement of another entry in this same list (e.g. do not produce both "keyword" and "best keyword" and "keyword company" as separate entries just to reach the target count).
- Keep each note field concise — 1 to 3 sentences, not a full paragraph.

Output STRICT JSON only — no prose before or after, no markdown code fences. The output must be a JSON array, where each element has exactly this shape:
{
  "keyword": "string — the target keyword/phrase",
  "topic": "string — the specific page topic/angle for this keyword",
  "page_type": "string — e.g. blog, article, landing, comparison, guide",
  "seo_notes": "string — traditional SEO reasoning for this entry",
  "geo_notes": "string — generative-engine-optimization reasoning for this entry",
  "aeo_notes": "string — answer-engine-optimization reasoning for this entry"
}`;
}

// ---- User-provided-input planning (PSEO Agent's optional keyword field) ----
//
// Two distinct prompt shapes, matching inputAnalyzer.js's classification —
// never the same prompt with a word swapped in, since the underlying task is
// genuinely different: type A decomposes a combination into several real
// opportunities, type B expands ONE intent into (at most) a few genuinely
// different related intents.

function buildServiceIndustryLocationPrompt({ companyName, companyData, rawInput, components, pageCount }) {
  const componentsBlock = components
    ? Object.entries(components)
        .filter(([, v]) => v)
        .map(([k, v]) => `- ${k}: ${v}`)
        .join('\n') || 'None extracted — infer structure from the raw input itself.'
    : 'None extracted — infer structure from the raw input itself.';

  return `You are a programmatic SEO (PSEO) strategist. A user has provided a specific input describing a service/industry/location opportunity they want website pages built around.

Company name: ${companyName || 'Not provided'}
Company data:
${companyData || 'None provided'}

User's raw input: "${rawInput}"

Extracted components:
${componentsBlock}

Your task: understand the real components behind this input (service, industry/audience, location, product/category) and determine which combinations of them represent genuinely useful, DISTINCT search/page opportunities — not a mechanical rearrangement of the same words. A real searcher must plausibly search each one, and each must warrant its own page with materially different content (a different audience, a different specific service angle, a different location, or a different buyer intent — not just reordered words).

Do NOT do this (mechanical padding, not real opportunities):
- "${rawInput}"
- "${rawInput} services"
- "best ${rawInput}"
- "top ${rawInput}"
- "${rawInput} company"

${targetCountInstruction(pageCount)}

Never invent facts about the company that aren't supported by the company data above. Produce entries optimized for SEO (traditional search visibility), GEO (being cited by AI answer tools like ChatGPT/Perplexity), and AEO (featured snippets/voice answers) at once — same three-part goal as this tool's normal automatic planning.

Output STRICT JSON only — no prose, no markdown code fences. A JSON array, each element exactly:
{
  "keyword": "string — the target keyword/phrase",
  "topic": "string — the specific page topic/angle for this keyword",
  "page_type": "string — e.g. blog, article, landing, comparison, guide",
  "seo_notes": "string — traditional SEO reasoning",
  "geo_notes": "string — generative-engine-optimization reasoning",
  "aeo_notes": "string — answer-engine-optimization reasoning"
}`;
}

function buildProblemSolutionPrompt({ companyName, companyData, rawInput, pageCount }) {
  const wantsMultiple = Number.isInteger(pageCount) && pageCount > 1;
  const countInstruction = wantsMultiple
    ? `The user requested ${Math.min(pageCount, MAX_ENTRIES)} page(s). One meaningful input normally represents ONE page — only produce more than one entry if you can identify genuinely DIFFERENT related questions/problems/intents (not simple rephrasings of the same question). If you cannot honestly identify that many distinct intents, produce fewer entries rather than padding with near-duplicate questions.`
    : 'This input represents ONE page. Produce exactly one entry for it (refined/clarified in wording if useful, but the same underlying intent) unless the input itself clearly bundles more than one distinct question — in that case, and only then, split it into its genuinely separate parts.';

  return `You are a programmatic SEO (PSEO) strategist. A user has provided a specific problem/question/intent they want a website page built around.

Company name: ${companyName || 'Not provided'}
Company data:
${companyData || 'None provided'}

User's input: "${rawInput}"

${countInstruction}

Never invent facts about the company that aren't supported by the company data above. Produce entries optimized for SEO (traditional search visibility), GEO (being cited by AI answer tools like ChatGPT/Perplexity), and AEO (featured snippets/voice answers) at once.

Output STRICT JSON only — no prose, no markdown code fences. A JSON array, each element exactly:
{
  "keyword": "string — the target keyword/phrase (may refine the user's raw wording for SEO clarity, but must preserve their intent)",
  "topic": "string — the specific page topic/angle",
  "page_type": "string — e.g. blog, article, landing, comparison, guide",
  "seo_notes": "string — traditional SEO reasoning",
  "geo_notes": "string — generative-engine-optimization reasoning",
  "aeo_notes": "string — answer-engine-optimization reasoning"
}`;
}

// Strips an accidental ``` or ```json fence Claude sometimes wraps JSON
// output in, despite being told not to — same defensive pattern already
// used for the Replit Agent's image-manifest responses (see
// server/lib/mcpBridge.js's fetchImageManifest()).
function stripCodeFence(text) {
  return text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();
}

// Narrow the text to just the JSON array — some models (notably gpt-4.1-mini)
// add a line of prose before or after the array despite being told not to.
// Only used as a fallback after a strict parse fails, so it never changes
// well-formed output.
function extractJsonArray(text) {
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  return start !== -1 && end > start ? text.slice(start, end + 1) : text;
}

// Drop trailing commas (a comma followed only by whitespace then } or ]) that
// some models leave despite the "strict JSON" instruction. String-aware: a
// comma inside a quoted value (e.g. in seo_notes) is never touched, so this
// can't corrupt the notes text. Fallback-only, same as extractJsonArray.
function stripTrailingCommas(text) {
  let out = '';
  let inStr = false;
  let esc = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      out += c;
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') {
      inStr = true;
      out += c;
      continue;
    }
    if (c === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (text[j] === '}' || text[j] === ']') continue; // skip this trailing comma
    }
    out += c;
  }
  return out;
}

function parsePlanJson(text) {
  const cleaned = stripCodeFence(text);
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    // Recover from the two JSON mistakes models make most often despite the
    // strict-JSON instruction: surrounding prose and trailing commas.
    try {
      parsed = JSON.parse(stripTrailingCommas(extractJsonArray(cleaned)));
    } catch (err) {
      throw new Error(`Planner agent returned invalid JSON: ${err.message}`);
    }
  }
  if (!Array.isArray(parsed)) {
    throw new Error('Planner agent did not return a JSON array');
  }
  return parsed;
}

async function streamPlannerPrompt(prompt, aiConfig) {
  // Streaming, not a plain messages.create()-equivalent — confirmed root
  // cause: a non-streaming call hangs and never returns once the response is
  // long enough (this planner's output routinely is, up to 50 JSON entries),
  // even in isolation with nothing else in the process involved. aiProvider.js
  // streams for both providers for exactly this reason.
  const callAi = aiConfig?.generateTextImpl || generateText;
  let fullText = '';
  try {
    console.log(`[pseo:planner] calling AI provider (streaming) — promptLength=${prompt.length}`);
    fullText = await callAi({ prompt, maxTokens: 16000, provider: aiConfig?.provider, model: aiConfig?.model, stage: 'keyword-planning' });
    console.log(`[pseo:planner] AI provider stream completed — fullText.length=${fullText.length}`);
  } catch (err) {
    console.error('[pseo:planner] AI provider call failed:', err);
    throw err;
  }
  return fullText;
}

// Pulls the project's stored context, asks Claude for a strategic PSEO
// content calendar, and returns the parsed entry array. Does NOT write
// anything to Supabase — the caller (pseoRoutes.js) owns persistence, same
// separation-of-concerns convention as buildCompanyDataPrompt()/callClaude()
// in server/routes/generate.js (prompt-building/Claude-calling stays
// separate from the route's own DB writes).
//
// `gapAnalysis` (optional, CLAUDE.md §14's Content Gap Analysis stage,
// contentGapAnalysis.js) is evidence only — this function's own reasoning is
// still what decides the calendar; omitting it (the default) behaves exactly
// as before that stage existed.
//
// `pageCount` (optional — the PSEO Agent /setup screen's requested page
// count) is the TARGET the prompt designs the calendar around, not a number
// applied after the fact by truncating a larger list — see
// targetCountInstruction() above. Omitting it preserves the exact prior
// behavior (an unbounded-up-to-MAX_ENTRIES calendar).
//
// `userInput` (optional — `{ rawInput, analyzed }`, `analyzed` being
// inputAnalyzer.js's analyzeUserInput() result) switches to one of the two
// user-input-driven prompts (buildServiceIndustryLocationPrompt()/
// buildProblemSolutionPrompt()) instead of the automatic site+gap-analysis
// prompt — existingKeywords/gapAnalysis are ignored on this path, since a
// user-provided input is a direct instruction, not something to derive from
// site content. Omitting it (the default) is the existing automatic flow,
// completely unchanged.
// `aiConfig` (optional — { provider, model, generateTextImpl }, trailing so
// every existing positional call site keeps working unchanged) is normally a
// project's persisted ai_provider/ai_model. Omitting it falls back to
// aiProvider.js's own env-based default, unchanged from before provider
// selection existed.
export async function generatePlan(project, monthIndex, existingKeywords = [], gapAnalysis = null, pageCount = null, userInput = null, aiConfig = null) {
  // DIAGNOSTIC: confirms the resolved provider/keys actually loaded into this
  // process — never logs a key itself, just whether it's present.
  console.log(
    `[pseo:planner] projectAiProvider=${aiConfig?.provider || '(none — using env/default)'} ` +
      `ANTHROPIC_API_KEY present: ${!!process.env.ANTHROPIC_API_KEY} OPENAI_API_KEY present: ${!!process.env.OPENAI_API_KEY}`
  );

  let prompt;
  if (userInput?.rawInput) {
    const type = userInput.analyzed?.type === 'service_industry_location' ? 'service_industry_location' : 'problem_solution_question';
    console.log(`[pseo:planner] planning from user-provided input — type=${type} pageCount=${pageCount ?? 'unspecified'}`);
    prompt =
      type === 'service_industry_location'
        ? buildServiceIndustryLocationPrompt({
            companyName: project.company_name,
            companyData: project.company_data,
            rawInput: userInput.rawInput,
            components: userInput.analyzed?.components || null,
            pageCount,
          })
        : buildProblemSolutionPrompt({
            companyName: project.company_name,
            companyData: project.company_data,
            rawInput: userInput.rawInput,
            pageCount,
          });
  } else {
    prompt = buildPlannerPrompt({
      companyName: project.company_name,
      companyData: project.company_data,
      scrapedText: project.scraped_text,
      liveUrl: project.live_url,
      monthIndex,
      existingKeywords,
      gapAnalysis,
      pageCount,
    });
  }

  const fullText = await streamPlannerPrompt(prompt, aiConfig);
  const entries = parsePlanJson(fullText);

  // Belt-and-suspenders on top of the prompt instruction — never trust the
  // model alone to honor a hard limit or to avoid near-duplicates, same
  // principle as this codebase's other provider-response gates (e.g.
  // github_sync's commit poll being the sole arbiter of success regardless
  // of what the export provider reports).
  const deduped = dedupeKeywordEntries(entries);
  if (deduped.length < entries.length) {
    console.log(`[pseo:planner] dropped ${entries.length - deduped.length} near-duplicate entr(y/ies) — ${deduped.length} remain`);
  }
  return deduped.slice(0, MAX_ENTRIES);
}
