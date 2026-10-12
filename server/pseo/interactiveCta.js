import { generateText } from '../lib/aiProvider.js';

// Interactive AI CTA (link-based, first version). One AI call produces 1–3
// short questions with answer choices; every choice links to a page that
// really exists on the site (siteProfile.existingPages) or to the CTA's own
// already-validated destination. No chatbot, no form, no lead capture here.
//
// Safety rules (never trust the model's output):
//  - needs real company context (the knowledge base text the pipeline
//    already loaded) — otherwise no questions;
//  - a choice whose path is not in the allowed set is dropped;
//  - a question with fewer than 2 valid choices is dropped;
//  - no valid question → null, and the renderer keeps the standard CTA.
// Returns { questions, generatedAt } or null; never throws.

const LOG = '[pseo:interactive-cta]';
const MIN_COMPANY_CONTEXT_CHARS = 200;
const MAX_QUESTIONS = 3;
const MAX_CHOICES = 4;

// Destinations the CTA may link to: the site's own discovered pages (not the
// homepage) plus the CTA's validated primary action path.
export function allowedCtaDestinations(siteProfile, content) {
  const out = new Map();
  for (const p of Array.isArray(siteProfile?.existingPages) ? siteProfile.existingPages : []) {
    if (typeof p?.path === 'string' && p.path.startsWith('/') && !p.path.startsWith('//') && p.path !== '/') out.set(p.path, p.title || p.path);
  }
  const ctaPath = content?.cta?.primaryActionPath;
  if (typeof ctaPath === 'string' && ctaPath.startsWith('/') && !ctaPath.startsWith('//') && ctaPath !== '/' && !out.has(ctaPath)) out.set(ctaPath, 'Primary call to action');
  return out;
}

export function buildInteractiveCtaPrompt({ entry, content, companyContext, destinations }) {
  const headings = (content?.sections || []).map((s) => `- ${s.heading}`).join('\n');
  const pages = [...destinations.entries()].map(([path, title]) => `- ${path} — "${title}"`).join('\n');
  return `You write the interactive call-to-action for a B2B article. Readers answer a question by clicking a choice; each choice links to a page on the company's website.

Article keyword: "${entry?.keyword || ''}"
Article title: "${content?.meta?.title || ''}"
Article sections:
${headings}

What the company actually does (verified company context — use ONLY this; never add services, claims, numbers or contact details that are not stated here):
${companyContext}

Pages a choice may link to (use these paths EXACTLY; no other URLs):
${pages}

Write 1 to ${MAX_QUESTIONS} short questions a qualified reader of THIS article would want to answer (their situation, goal or challenge), each with 2 to ${MAX_CHOICES} short answer choices (max 6 words each). Link every choice to the most relevant page above.
Return ONLY JSON: {"questions":[{"question":"...","choices":[{"label":"...","path":"/..."}]}]}`;
}

export function validateInteractiveCta(raw, destinations) {
  const questions = (Array.isArray(raw?.questions) ? raw.questions : [])
    .slice(0, MAX_QUESTIONS)
    .map((q) => ({
      question: String(q?.question || '').replace(/\s+/g, ' ').trim().slice(0, 160),
      choices: (Array.isArray(q?.choices) ? q.choices : [])
        .map((c) => ({ label: String(c?.label || '').replace(/\s+/g, ' ').trim().slice(0, 60), path: String(c?.path || '').trim() }))
        .filter((c) => c.label && destinations.has(c.path))
        .slice(0, MAX_CHOICES),
    }))
    .filter((q) => q.question && q.choices.length >= 2);
  return questions.length ? questions : null;
}

export async function generateInteractiveCta({ entry, content, siteProfile, companyContext, aiConfig, logTag = LOG, deps = {} }) {
  const context = String(companyContext || '').replace(/\s+/g, ' ').trim();
  if (context.length < MIN_COMPANY_CONTEXT_CHARS) {
    console.warn(`${logTag} interactive CTA skipped — not enough verified company context (${context.length} chars); standard CTA will be used`);
    return null;
  }
  const destinations = allowedCtaDestinations(siteProfile, content);
  if (!destinations.size) {
    console.warn(`${logTag} interactive CTA skipped — no verified destination page on the site; standard CTA will be used`);
    return null;
  }
  try {
    const text = await (deps.generateText || generateText)({
      prompt: buildInteractiveCtaPrompt({ entry, content, companyContext: context.slice(0, 3000), destinations }),
      maxTokens: 800,
      provider: aiConfig?.provider,
      model: aiConfig?.model,
      stage: 'interactive-cta',
    });
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start === -1 || end <= start) throw new Error('response had no JSON object');
    const questions = validateInteractiveCta(JSON.parse(text.slice(start, end + 1)), destinations);
    if (!questions) {
      console.warn(`${logTag} interactive CTA skipped — no question had at least 2 choices linking to real site pages; standard CTA will be used`);
      return null;
    }
    console.log(`${logTag} interactive CTA generated — ${questions.length} question(s)`);
    return { questions, generatedAt: new Date().toISOString() };
  } catch (err) {
    console.warn(`${logTag} interactive CTA failed — standard CTA will be used: ${err.message}`);
    return null;
  }
}
