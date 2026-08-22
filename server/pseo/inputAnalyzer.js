import Anthropic from '@anthropic-ai/sdk';

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const LOG = '[pseo:input-analyzer]';

// ============================================================================
// Input Analyzer — classifies an OPTIONAL user-provided keyword/topic input
// before any keyword generation happens (PSEO Agent setup screen's optional
// field). Two categories only, matching the two genuinely different
// generation strategies plannerAgent.js needs to apply:
//
// - 'service_industry_location': the input names a combination of
//   service/industry/location/product/audience (e.g. "lead generation for
//   manufacturing in Pune") — this shape can represent MULTIPLE distinct
//   keyword/page opportunities.
// - 'problem_solution_question': the input is a specific
//   problem/question/intent (e.g. "how to grow a business") — one meaningful
//   input represents ONE page by default.
//
// Deliberately a single, cheap, structured Claude call — not a full research
// pass. Never throws: a malformed/unparseable response degrades to the
// SAFER of the two types (problem_solution_question, i.e. "treat as one
// page") rather than blocking setup or guessing at a decomposition that
// might not exist. Same "always the same shape, problems recorded" pattern
// as this codebase's other PSEO stages (readSiteProfile(),
// researchCompetitors()).
// ============================================================================

function stripCodeFence(text) {
  return String(text || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();
}

function fallbackResult(rawInput, reason) {
  return {
    type: 'problem_solution_question',
    normalizedInput: String(rawInput || '').trim(),
    components: null,
    reasoning: reason,
  };
}

function buildAnalyzerPrompt(rawInput) {
  return `You are classifying a short user-provided input for a programmatic SEO (PSEO) keyword-planning tool. The input is meant to seed a batch of website pages.

User input: "${rawInput}"

Classify this input into exactly ONE of two types:

1. "service_industry_location" — the input names (or clearly implies) a combination of a service, industry/audience, location, or product/category. This kind of input can represent MULTIPLE distinct, genuinely useful search/page opportunities once you consider realistic variations a real searcher would use (different services within the same ask, adjacent industries, nearby/related locations, different buyer intents). Examples: "lead generation for manufacturing in Pune", "sales and marketing for automation in Mumbai".

2. "problem_solution_question" — the input is a specific problem, question, or solution-seeking intent. One meaningful input like this represents ONE page by default. Examples: "how to become a better marketing researcher", "how to grow a business".

If the input is ambiguous or doesn't clearly fit type 1, default to type 2 — it is always safe to treat an input as a single, specific intent.

For type "service_industry_location" ONLY, extract the components you can identify (use null for any that don't apply — do not invent one):
- service: the service/offering named
- industry: the industry, audience, or use-case named
- location: the geography named
- productOrCategory: a product/category named, if any (separate from "service")

Output STRICT JSON only — no prose, no markdown code fences. Exact shape:
{
  "type": "service_industry_location" | "problem_solution_question",
  "components": { "service": string|null, "industry": string|null, "location": string|null, "productOrCategory": string|null } | null,
  "reasoning": "one short sentence explaining the classification"
}
components must be null for type "problem_solution_question".`;
}

// Pulls the project's stored context, asks Claude to classify a raw
// user-provided input, and returns the parsed classification. Does NOT
// write to Supabase — same separation-of-concerns convention as
// plannerAgent.js's generatePlan().
export async function analyzeUserInput(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return fallbackResult(trimmed, 'No input provided.');

  console.log(`${LOG} classifying — input="${trimmed}"`);

  let fullText = '';
  try {
    const stream = await anthropic.messages.stream({
      model: 'claude-sonnet-4-6',
      max_tokens: 500,
      messages: [{ role: 'user', content: buildAnalyzerPrompt(trimmed) }],
    });
    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
        fullText += event.delta.text;
      }
    }
  } catch (err) {
    console.error(`${LOG} Claude call failed — falling back to treating input as a single problem/solution keyword:`, err);
    return fallbackResult(trimmed, `Classification call failed (${err.message}) — treated as a single keyword.`);
  }

  let parsed;
  try {
    parsed = JSON.parse(stripCodeFence(fullText));
  } catch (err) {
    console.error(`${LOG} could not parse classification response — falling back:`, err);
    return fallbackResult(trimmed, `Could not parse classification response — treated as a single keyword.`);
  }

  if (parsed?.type !== 'service_industry_location' && parsed?.type !== 'problem_solution_question') {
    console.warn(`${LOG} unrecognized type "${parsed?.type}" — falling back`);
    return fallbackResult(trimmed, 'Unrecognized classification — treated as a single keyword.');
  }

  const result = {
    type: parsed.type,
    normalizedInput: trimmed,
    components:
      parsed.type === 'service_industry_location'
        ? {
            service: parsed.components?.service || null,
            industry: parsed.components?.industry || null,
            location: parsed.components?.location || null,
            productOrCategory: parsed.components?.productOrCategory || null,
          }
        : null,
    reasoning: parsed.reasoning || null,
  };
  console.log(`${LOG} classified as "${result.type}"${result.components ? ` — components=${JSON.stringify(result.components)}` : ''}`);
  return result;
}
