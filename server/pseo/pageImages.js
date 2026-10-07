import sharp from 'sharp';
import { supabase } from '../lib/supabase.js';
import { generateText } from '../lib/aiProvider.js';
import { GEMINI_MODEL, createGeminiClient, generateOneImage, extractErrorMessage, toWebp } from '../lib/geminiImage.js';
import { placementCandidates, resolveSlots, safeInsertionPoints } from './imagePlacement.js';
import { slugifyForFile } from './staticPageRenderer.js';

// PSEO page images. Runs AFTER the article exists:
//   planImages()        — one LLM call: which sections, why, prompt, alt
//                         (structured placement only, never HTML)
//   generatePageImages()— Gemini (lib/geminiImage.js, same model/key as the
//                         website builder) → WebP → Supabase 'lpb-images'
// Returns content.images[] + content.imageGeneration (status/errors) for the
// caller to save with generated_content; renderers place the images
// (imagePlacement.js), so re-render/re-publish never call Gemini again.
// Never throws: any failure leaves the article intact with fewer/no images.

const LOG = '[pseo:images]';
const BUCKET = 'lpb-images';
const WIDTH = 1600;
const HEIGHT = 900;
const RETRY_DELAY_MS = 3000;

function htmlToText(html) {
  return (html || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}

function paragraphTexts(html) {
  const points = safeInsertionPoints(html);
  const out = [];
  let start = 0;
  for (const end of points) {
    out.push(htmlToText(html.slice(start, end)).slice(0, 160));
    start = end;
  }
  return out;
}

// Rules shared by the planner prompt and the deterministic fallback prompt.
const VISUAL_RULES =
  'Clean, modern B2B editorial illustration or photograph-style scene; one clear focal point; restrained palette; 16:9 landscape. The image must contain no text, letters, numbers, labels, logos, watermarks, charts with values, dashboards or UI screenshots, and no identifiable real people or brands; avoid generic stock-photo office scenes and people posing.';

export function buildPlannerPrompt({ entry, content, companyName, companyContext, count }) {
  const sections = Array.isArray(content?.sections) ? content.sections : [];
  const candidates = placementCandidates(sections);
  const outline = candidates
    .map((c) => {
      const paras = paragraphTexts(sections[c.sectionIndex].bodyHtml)
        .map((t, i) => `     p${i + 1}${i + 1 < c.minParagraph ? ' (answer-first lead, no image before or after it)' : ''}: ${t}`)
        .join('\n');
      return `[${c.sectionIndex}] ${c.level.toUpperCase()} "${c.heading}" — image allowed after paragraph ${c.minParagraph}..${c.paragraphs}\n${paras}`;
    })
    .join('\n');
  return `You are the art director for a B2B article. Choose exactly ${count} place(s) in the article where an image genuinely helps the reader, and write each image's generation prompt and alt text.

Article keyword: "${entry?.keyword || ''}"
H1: "${content?.meta?.title || entry?.keyword || ''}"
Company: ${companyName || 'not specified'}${companyContext ? ` — ${companyContext}` : ''}

Sections you may use (index, heading, paragraphs; an image is inserted AFTER the chosen complete paragraph):
${outline}

Placement rules: pick the sections where a visual best explains the idea (a problem, a process, a comparison, the setting), not simply the first ones. Use ${count > 1 ? 'different sections that are not next to each other' : 'one section'}. Only use the indexes and paragraph ranges listed above.
Each prompt (60-110 words) must visually communicate that section's specific idea for this company's audience. ${VISUAL_RULES}
Alt text: under 125 characters, describes what the image shows and how it relates to the section; no keyword stuffing, no numbers or claims.

Return ONLY JSON:
{"images":[{"sectionIndex":<number>,"afterParagraph":<number>,"purpose":"<why this image belongs here>","prompt":"...","alt":"..."}]}`;
}

function parsePlannerJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('planner response had no JSON object');
  const parsed = JSON.parse(text.slice(start, end + 1));
  if (!Array.isArray(parsed?.images)) throw new Error('planner response has no images array');
  return parsed.images.map((i) => ({
    sectionIndex: Number(i?.sectionIndex),
    afterParagraph: Number(i?.afterParagraph),
    purpose: String(i?.purpose || '').trim().slice(0, 300),
    prompt: String(i?.prompt || '').trim().slice(0, 1500),
    alt: String(i?.alt || '').replace(/\s+/g, ' ').trim().slice(0, 140),
  }));
}

// Deterministic prompt/alt for a slot the planner did not cover.
function fallbackPlan(content, entry, section) {
  const topic = content?.meta?.title || entry?.keyword || 'the article topic';
  const heading = section?.heading || topic;
  const text = htmlToText(section?.bodyHtml).slice(0, 300);
  return {
    purpose: `Illustrate "${heading}"`,
    prompt: `Editorial illustration for an article about ${topic}, visualizing the section "${heading}": ${text} ${VISUAL_RULES}`,
    alt: `Illustration for ${heading}`.slice(0, 125),
  };
}

// Returns resolved slots (exactly `count` when the article has room), each
// with purpose/prompt/alt — from the planner where valid, else fallback.
export async function planImages({ entry, content, aiConfig, companyName, companyContext, count, logTag = LOG, deps = {} }) {
  const sections = Array.isArray(content?.sections) ? content.sections : [];
  let plannerItems = [];
  try {
    const text = await (deps.generateText || generateText)({
      prompt: buildPlannerPrompt({ entry, content, companyName, companyContext, count }),
      maxTokens: 1500,
      provider: aiConfig?.provider,
      model: aiConfig?.model,
      stage: 'image-planning',
    });
    plannerItems = parsePlannerJson(text).filter((i) => i.prompt && i.alt);
  } catch (err) {
    console.warn(`${logTag} image planner failed — using deterministic placement: ${err.message}`);
  }
  const slots = resolveSlots(sections, plannerItems, count).map((slot) => ({
    sectionIndex: slot.sectionIndex,
    sectionHeading: slot.sectionHeading,
    afterParagraph: slot.afterParagraph,
    placementSource: slot.fromPlanner ? 'planner' : 'fallback',
    ...(slot.plan ? { purpose: slot.plan.purpose, prompt: slot.plan.prompt, alt: slot.plan.alt } : fallbackPlan(content, entry, sections[slot.sectionIndex])),
  }));
  console.log(`${logTag} image planner result — requested=${count} planned=${slots.length} ${slots.map((s) => `[#${s.sectionIndex} "${s.sectionHeading}" after p${s.afterParagraph} ${s.placementSource}]`).join(' ')}`);
  return slots;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateWithRetry(makeImage, slot, logTag) {
  try {
    return await makeImage({ prompt: slot.prompt, width: WIDTH, height: HEIGHT });
  } catch (err) {
    console.warn(`${logTag} image generation attempt 1 failed for section #${slot.sectionIndex}: ${extractErrorMessage(err)}`);
    await delay(RETRY_DELAY_MS);
    return makeImage({ prompt: slot.prompt, width: WIDTH, height: HEIGHT });
  }
}

// `existing` = images already saved for this page (kept as-is; only the
// remaining count is planned/generated, avoiding sections already used).
// Returns { images, imageGeneration }.
export async function generatePageImages({ project, entry, content, aiConfig, count, companyContext = null, existing = [], logTag = LOG, deps = {} }) {
  const kept = (Array.isArray(existing) ? existing : []).slice(0, count);
  const needed = count - kept.length;
  const status = (images, errors) => ({
    requested: count,
    generated: images.length,
    status: images.length >= count ? 'complete' : images.length ? 'partial' : 'failed',
    errors,
    updatedAt: new Date().toISOString(),
  });
  if (needed <= 0) return { images: kept, imageGeneration: status(kept, []) };
  if (!deps.generateImage && !process.env.GEMINI_API_KEY) {
    console.warn(`${logTag} GEMINI_API_KEY not set — page will publish without images`);
    return { images: kept, imageGeneration: status(kept, ['GEMINI_API_KEY not set']) };
  }

  console.log(`${logTag} image planner started — entryId=${entry?.id} requested=${count} existing=${kept.length}`);
  // Hide sections that already have an image from the planner.
  const usedSections = new Set(kept.map((i) => i.sectionIndex));
  const planningContent = { ...content, sections: (content?.sections || []).map((s, i) => (usedSections.has(i) ? { ...s, bodyHtml: '' } : s)) };
  if (!placementCandidates(planningContent.sections).length) {
    console.warn(`${logTag} no section can take an image (needs a complete paragraph outside lists/tables) — skipping`);
    return { images: kept, imageGeneration: status(kept, ['no suitable section for an image']) };
  }
  const slots =await planImages({ entry, content: planningContent, aiConfig, companyName: project?.company_name, companyContext, count: needed, logTag, deps });

  const ai = deps.generateImage ? null : createGeminiClient();
  const makeImage = deps.generateImage || ((req) => generateOneImage(ai, req));
  const storage = deps.supabase || supabase;
  const slug = slugifyForFile(entry?.keyword || content?.meta?.title || 'page');
  const images = [...kept];
  const errors = [];
  for (const slot of slots) {
    const started = Date.now();
    console.log(`${logTag} image generation started — section #${slot.sectionIndex} "${slot.sectionHeading}" model=${GEMINI_MODEL}`);
    try {
      const raw = await generateWithRetry(makeImage, slot, logTag);
      const webp = await toWebp(raw, WIDTH, HEIGHT, 82);
      const { width, height } = await sharp(webp).metadata();
      const createdAt = new Date().toISOString();
      const fileName = `${slug}-${slugifyForFile(slot.sectionHeading).slice(0, 50) || `section-${slot.sectionIndex}`}.webp`;
      const storagePath = `pseo/${project?.id || 'project'}/${entry?.id || 'entry'}/${fileName}`;
      console.log(`${logTag} image generation completed — section #${slot.sectionIndex} ${Date.now() - started}ms ${width}x${height} ${webp.length}B`);
      const { error: uploadError } = await storage.storage.from(BUCKET).upload(storagePath, webp, { contentType: 'image/webp', upsert: true });
      if (uploadError) throw new Error(`Supabase upload failed: ${uploadError.message || uploadError}`);
      const { data: urlData } = storage.storage.from(BUCKET).getPublicUrl(storagePath);
      if (!urlData?.publicUrl) throw new Error('Supabase returned no public URL');
      console.log(`${logTag} Supabase upload completed — ${storagePath}`);
      images.push({
        id: `img-${slot.sectionIndex}-${Date.parse(createdAt)}`,
        sectionIndex: slot.sectionIndex,
        sectionHeading: slot.sectionHeading,
        afterParagraph: slot.afterParagraph,
        placementSource: slot.placementSource,
        purpose: slot.purpose,
        prompt: slot.prompt,
        alt: slot.alt,
        // Version query: a regenerated image at the same path is never served stale.
        url: `${urlData.publicUrl}?v=${Date.parse(createdAt)}`,
        storagePath,
        fileName,
        width,
        height,
        model: GEMINI_MODEL,
        createdAt,
      });
    } catch (err) {
      const message = extractErrorMessage(err);
      errors.push(`section #${slot.sectionIndex}: ${message}`);
      console.error(`${logTag} image-generation failure — section #${slot.sectionIndex} "${slot.sectionHeading}": ${message}`);
    }
  }
  images.sort((a, b) => a.sectionIndex - b.sectionIndex);
  const result = { images, imageGeneration: status(images, errors) };
  console.log(`${logTag} done — requested=${count} images=${images.length} status=${result.imageGeneration.status}`);
  return result;
}
