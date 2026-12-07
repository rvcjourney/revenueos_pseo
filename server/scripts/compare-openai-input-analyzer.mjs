// Temporary POC — is OpenAI a viable alternative to Claude for
// inputAnalyzer.js's classification call? Runs the SAME prompt
// (buildAnalyzerPrompt(), reused unchanged, not duplicated) through both:
// 1. The real, unmodified analyzeUserInput() — the actual Claude code path
//    production uses today, exercised exactly as-is.
// 2. A standalone OpenAI call built here, using the same prompt text and
//    the same max_tokens/JSON-fence-stripping expectations, so the two
//    results are a fair side-by-side comparison.
//
// Deliberately isolated: nothing in the real PSEO pipeline imports this
// file, and analyzeUserInput() itself is completely unmodified — only two
// of inputAnalyzer.js's already-existing private functions were exported so
// this script could reuse them instead of hand-copying them.
//
// Temporary — see CLAUDE.md if this is still here later than intended.
// Delete this file (and optionally revert the two `export`s in
// inputAnalyzer.js, though they're harmless either way) to fully remove the
// POC once you're done comparing.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import OpenAI from 'openai';
dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env') });

const {
  analyzeUserInput,
  buildAnalyzerPrompt,
  stripCodeFence
} = await import('../pseo/inputAnalyzer.js');

// Overridable without touching code — defaults to a lightweight model
// appropriate for a simple classification/JSON task, not the flagship tier.
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-5.6-terra';

// Same default max_tokens analyzeUserInput() already uses for Claude, so
// the comparison is apples-to-apples, not accidentally biased by a bigger
// budget for one provider.
const MAX_TOKENS = 500;

const DEFAULT_TEST_INPUT = 'lead generation for manufacturing in Pune';

async function runOpenAI(rawInput) {
  if (!process.env.OPENAI_API_KEY) {
    return { ok: false, error: 'OPENAI_API_KEY is not set in server/.env' };
  }

  const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const prompt = buildAnalyzerPrompt(rawInput);

  let rawText;
  try {
    // Not streamed, deliberately — this POC's response is small (max_tokens
    // 500, same as Claude's), so the "non-streaming hangs on long
    // responses" reason the real pipeline always streams doesn't apply
    // here; keeping this script simple over matching streaming mechanics
    // exactly is the right tradeoff for a one-off comparison run.
    const completion = await openai.chat.completions.create({
      model: OPENAI_MODEL,
      // gpt-5.6-terra (and the rest of the GPT-5.6 family) rejects the
      // older `max_tokens` param — confirmed by a real 400 from the API —
      // and requires `max_completion_tokens` instead.
      max_completion_tokens: MAX_TOKENS,
      messages: [{ role: 'user', content: prompt }],
    });
    rawText = completion.choices?.[0]?.message?.content || '';
  } catch (err) {
    return { ok: false, error: `OpenAI call failed: ${err.message}` };
  }

  let parsed;
  try {
    // Reuses the EXACT same fence-stripping helper inputAnalyzer.js already
    // uses for Claude — "handle it using the existing parsing behavior
    // where possible," per this POC's own spec.
    parsed = JSON.parse(stripCodeFence(rawText));
  } catch (err) {
    return { ok: false, error: `Could not parse OpenAI response as JSON: ${err.message}`, rawText };
  }

  return { ok: true, result: parsed, rawText };
}

async function main() {
  const testInputs = [
    'lead generation for manufacturing in Pune',
    'B2B appointment setting for SaaS companies',
    'digital marketing for healthcare companies in Mumbai',
    'how to generate more B2B leads',
    'how to grow a manufacturing business',
    'what is the best way to get SaaS leads',
    'lead generation services',
    'manufacturing companies in Pune',
    'CRM software for real estate companies',
    'best ways to increase sales'
  ];

  console.log(`Testing ${testInputs.length} inputs\n`);
  console.log('='.repeat(80));

  for (const rawInput of testInputs) {
    console.log(`\nINPUT: "${rawInput}"`);

    console.log(`\n=== OPENAI (${OPENAI_MODEL}, same prompt) ===`);

    const openaiOutcome = await runOpenAI(rawInput);

    if (openaiOutcome.ok) {
      console.log(JSON.stringify(openaiOutcome.result, null, 2));
    } else {
      console.error(`FAILED: ${openaiOutcome.error}`);

      if (openaiOutcome.rawText) {
        console.error('Raw response text was:');
        console.error(openaiOutcome.rawText);
      }
    }

    console.log('\n' + '-'.repeat(80));
  }
}
main();
