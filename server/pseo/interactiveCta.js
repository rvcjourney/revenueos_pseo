import { generateText } from '../lib/aiProvider.js';

// Interactive AI CTA (link-based, first version). One AI call produces 1–3
// short questions with answer choices, grounded ONLY in the verified company
// context the pipeline already loaded. Choices carry no destination of their
// own: at publish time every answer links to the website's verified contact
// page (contentWriter.js resolveContactDestination via publishEntry.js
// withContactDestination) — the same destination as the standard CTA. No
// chatbot, no form, no lead capture, no invented query parameters.
//
// Safety rules (never trust the model's output):
//  - needs real company context — otherwise no questions;
//  - a question needs at least 2 non-empty answer labels;
//  - no valid question → null, and the renderer keeps the standard CTA.
// Returns { questions, generatedAt } or null; never throws.

const LOG = '[pseo:interactive-cta]';
const MIN_COMPANY_CONTEXT_CHARS = 200;
const MAX_QUESTIONS = 3;
const MAX_CHOICES = 4;

export function buildInteractiveCtaPrompt({ entry, content, companyContext }) {
  const headings = (content?.sections || []).map((s) => `- ${s.heading}`).join('\n');
  return `You write the interactive call-to-action for a B2B article. Readers answer a short question by clicking a choice; every choice opens the company's contact form.

Article keyword: "${entry?.keyword || ''}"
Article title: "${content?.meta?.title || ''}"
Article sections:
${headings}

What the company actually does (verified company context — use ONLY this; never add services, claims, numbers or contact details that are not stated here):
${companyContext}

Write 1 to ${MAX_QUESTIONS} short questions a qualified reader of THIS article would want to answer (their situation, goal or challenge), each with 2 to ${MAX_CHOICES} short answer choices (max 6 words each) that the company can genuinely help with according to the context above.
Return ONLY JSON: {"questions":[{"question":"...","choices":[{"label":"..."}]}]}`;
}

export function validateInteractiveCta(raw) {
  const questions = (Array.isArray(raw?.questions) ? raw.questions : [])
    .slice(0, MAX_QUESTIONS)
    .map((q) => ({
      question: String(q?.question || '').replace(/\s+/g, ' ').trim().slice(0, 160),
      choices: (Array.isArray(q?.choices) ? q.choices : [])
        .map((c) => ({ label: String(c?.label || '').replace(/\s+/g, ' ').trim().slice(0, 60) }))
        .filter((c) => c.label)
        .slice(0, MAX_CHOICES),
    }))
    .filter((q) => q.question && q.choices.length >= 2);
  return questions.length ? questions : null;
}

export async function generateInteractiveCta({ entry, content, companyContext, aiConfig, logTag = LOG, deps = {} }) {
  const context = String(companyContext || '').replace(/\s+/g, ' ').trim();
  if (context.length < MIN_COMPANY_CONTEXT_CHARS) {
    console.warn(`${logTag} interactive CTA skipped — not enough verified company context (${context.length} chars); standard CTA will be used`);
    return null;
  }
  try {
    const text = await (deps.generateText || generateText)({
      prompt: buildInteractiveCtaPrompt({ entry, content, companyContext: context.slice(0, 3000) }),
      maxTokens: 800,
      provider: aiConfig?.provider,
      model: aiConfig?.model,
      stage: 'interactive-cta',
    });
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start === -1 || end <= start) throw new Error('response had no JSON object');
    const questions = validateInteractiveCta(JSON.parse(text.slice(start, end + 1)));
    if (!questions) {
      console.warn(`${logTag} interactive CTA skipped — no question had at least 2 answer choices; standard CTA will be used`);
      return null;
    }
    console.log(`${logTag} interactive CTA generated — ${questions.length} question(s)`);
    return { questions, generatedAt: new Date().toISOString() };
  } catch (err) {
    console.warn(`${logTag} interactive CTA failed — standard CTA will be used: ${err.message}`);
    return null;
  }
}
