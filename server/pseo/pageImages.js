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
//                         website builder) → WebP → Supabase 'pseo-images'
// Returns content.images[] + content.imageGeneration (status/errors) for the
// caller to save with generated_content; renderers place the images
// (imagePlacement.js), so re-render/re-publish never call Gemini again.
// Never throws: any failure leaves the article intact with fewer/no images.

const LOG = '[pseo:images]';
const BUCKET = 'pseo-images';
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

// Approved image strategy (manager requirement + the approved prompt):
//  - image 1 = the keyword / industry ANCHOR: a premium editorial image that
//    immediately communicates the primary keyword, industry and business
//    context;
//  - images 2-4 = CONCEPT images: a key process, framework or takeaway from
//    the section they sit in, told through engaging visual storytelling
//    (never a text-heavy flowchart or stock-style picture).
// The planner only chooses placements and describes each scene; the final
// Gemini prompt is assembled here from these fixed templates, so every image
// carries the same quality and safety rules.
const SHARED_STYLE = `Style:
premium B2B editorial photography mixed with sophisticated commercial
illustration, realistic materials, cinematic but professional lighting,
modern industrial environment, high-end corporate design, intelligent and
credible rather than flashy.

Composition:
wide horizontal 16:9 composition, strong visual focal point, clean
negative space, suitable for placement inside a professional B2B blog.`;

const NO_TEXT_OR_BRANDS =
  'All screens, panels and surfaces must be free of text, numbers and brand emblems; vehicles, machines and products must be generic designs without real brand grilles, logos or badges.';

export function buildAnchorImagePrompt({ keyword, industry, scene }) {
  const sector = industry || 'the relevant industry';
  return `Create a premium editorial B2B marketing image for an article about
"${keyword}".

Show ${scene || `a modern, real ${sector} environment that immediately communicates "${keyword}"`}.
Include a small group of professional B2B decision-makers or specialists
engaged with the work in that environment where it fits naturally.

Subtly communicate the business context of the article through elegant data
points, connection lines or interface-style visual elements integrated
naturally into the scene.

The ${sector} must be immediately recognizable.

${SHARED_STYLE}

Avoid:
generic office scenes, handshake imagery, generic businessmen,
generic laptops, stock-photo aesthetics, excessive holograms,
futuristic sci-fi interfaces, cartoon characters, fake logos,
watermarks, readable text and unnecessary decorative elements.

${NO_TEXT_OR_BRANDS}`;
}

export function buildConceptImagePrompt({ title, heading, industry, concept, scene }) {
  const sector = industry || 'the relevant industry';
  return `Create a premium editorial B2B visual for the article "${title}" that
explains this idea from the section "${heading}": ${concept || heading}.

Show ${scene || `a realistic ${sector} business scene that makes this idea tangible`}.
Tell the idea through engaging visual storytelling in a realistic ${sector}
business context: real environments, relevant people, objects and subtle
data or interface elements, rather than a diagram.

${SHARED_STYLE}

Avoid:
text-heavy flowcharts, boxes-and-arrows diagrams, generic stock imagery,
plain factory photos, handshake imagery, generic businessmen, generic laptops,
cartoon characters, excessive holograms, fake statistics, fake logos,
watermarks, readable text and unnecessary decorative elements.

${NO_TEXT_OR_BRANDS}`;
}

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
  return `You are the art director for a B2B article. Plan exactly ${count} image(s) for it.

Article keyword: "${entry?.keyword || ''}"
H1: "${content?.meta?.title || entry?.keyword || ''}"
Company: ${companyName || 'not specified'}${companyContext ? ` — ${companyContext}` : ''}

Sections you may use (index, heading, paragraphs; an image is inserted AFTER the chosen complete paragraph):
${outline}

Roles:
- Image 1 has role "anchor": the keyword/industry image. Place it early in the article (in the first third, after the answer-first lead). Its scene must immediately communicate the primary keyword, the industry and the business context.
${count > 1 ? `- Images 2-${count} have role "concept": each visualizes a key process, framework or takeaway from the section it sits in, through engaging visual storytelling (real environments, relevant people, subtle data/interface elements). Never a text-heavy flowchart, a plain factory photo or generic stock imagery.
- Use different sections, spread across the article; avoid adjacent sections where possible.
` : ''}Only use the indexes and paragraph ranges listed above.

For every image give:
- "scene": 30-70 words describing what the image shows (people, setting, objects, mood), with no text, numbers, logos or brand names in it;
- "concept": for concept images, the idea from the section it explains (one sentence);
- "alt": under 125 characters, describing what the image shows and how it relates to the article; no keyword stuffing, no numbers or claims.
Also give "industry": the industry/sector of this article in 1-4 words.

Return ONLY JSON:
{"industry":"...","images":[{"role":"anchor|concept","sectionIndex":<number>,"afterParagraph":<number>,"purpose":"<why this image belongs here>","concept":"...","scene":"...","alt":"..."}]}`;
}

export function parsePlannerJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('planner response had no JSON object');
  const parsed = JSON.parse(text.slice(start, end + 1));
  if (!Array.isArray(parsed?.images)) throw new Error('planner response has no images array');
  const industry = String(parsed.industry || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const items = parsed.images.map((i) => ({
    role: i?.role === 'anchor' ? 'anchor' : 'concept',
    sectionIndex: Number(i?.sectionIndex),
    afterParagraph: Number(i?.afterParagraph),
    purpose: String(i?.purpose || '').trim().slice(0, 300),
    concept: String(i?.concept || '').replace(/\s+/g, ' ').trim().slice(0, 300),
    scene: String(i?.scene || '').replace(/\s+/g, ' ').trim().slice(0, 700),
    alt: String(i?.alt || '').replace(/\s+/g, ' ').trim().slice(0, 140),
  }));
  return { industry, items };
}

// Final prompt/alt/purpose for one slot. The earliest image is always the
// anchor; the planner's scene is used when it planned that slot.
function finalizeSlot({ slot, role, content, entry, industry, sections }) {
  const keyword = entry?.keyword || content?.meta?.title || 'the article topic';
  const title = content?.meta?.title || keyword;
  const section = sections[slot.sectionIndex];
  const heading = section?.heading || title;
  const plan = slot.plan && slot.plan.role === role ? slot.plan : null;
  if (role === 'anchor') {
    return {
      role,
      purpose: plan?.purpose || `Establish the topic and industry of "${keyword}"`,
      prompt: buildAnchorImagePrompt({ keyword, industry, scene: plan?.scene }),
      alt: (plan?.alt || `${industry ? `${industry} ` : ''}business setting illustrating ${keyword}`).slice(0, 125),
    };
  }
  const concept = plan?.concept || htmlToText(section?.bodyHtml).slice(0, 220) || heading;
  return {
    role,
    purpose: plan?.purpose || `Visualize the key idea of "${heading}"`,
    prompt: buildConceptImagePrompt({ title, heading, industry, concept, scene: plan?.scene }),
    alt: (plan?.alt || `Visual explaining ${heading}`).slice(0, 125),
  };
}

// Returns resolved slots (exactly `count` when the article has room), each
// with role/purpose/prompt/alt. Planner failure → deterministic placement
// and template prompts, never a failed article.
export async function planImages({ entry, content, aiConfig, companyName, companyContext, count, logTag = LOG, deps = {}, hasAnchor = false }) {
  const sections = Array.isArray(content?.sections) ? content.sections : [];
  let plannerItems = [];
  let industry = '';
  try {
    const text = await (deps.generateText || generateText)({
      prompt: buildPlannerPrompt({ entry, content, companyName, companyContext, count }),
      maxTokens: 1800,
      provider: aiConfig?.provider,
      model: aiConfig?.model,
      stage: 'image-planning',
    });
    ({ industry, items: plannerItems } = parsePlannerJson(text));
    plannerItems = plannerItems.filter((i) => i.scene && i.alt);
    // Anchor first so it gets the earliest valid placement.
    plannerItems.sort((a, b) => (a.role === 'anchor' ? -1 : 0) - (b.role === 'anchor' ? -1 : 0));
  } catch (err) {
    console.warn(`${logTag} image planner failed — using deterministic placement and template prompts: ${err.message}`);
  }
  const resolved = resolveSlots(sections, plannerItems, count);
  const slots = resolved.map((slot, index) => ({
    sectionIndex: slot.sectionIndex,
    sectionHeading: slot.sectionHeading,
    afterParagraph: slot.afterParagraph,
    placementSource: slot.fromPlanner ? 'planner' : 'fallback',
    ...finalizeSlot({ slot, role: index === 0 && !hasAnchor ? 'anchor' : 'concept', content, entry, industry, sections }),
  }));
  console.log(`${logTag} image planner result — requested=${count} planned=${slots.length} industry="${industry || 'n/a'}" ${slots.map((s) => `[${s.role} #${s.sectionIndex} "${s.sectionHeading}" after p${s.afterParagraph} ${s.placementSource}]`).join(' ')}`);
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
  const slots = await planImages({ entry, content: planningContent, aiConfig, companyName: project?.company_name, companyContext, count: needed, logTag, deps, hasAnchor: kept.length > 0 });

  const ai = deps.generateImage ? null : createGeminiClient();
  const makeImage = deps.generateImage || ((req) => generateOneImage(ai, req));
  const storage = deps.supabase || supabase;
  const slug = slugifyForFile(entry?.keyword || content?.meta?.title || 'page');
  const images = [...kept];
  const errors = [];
  if (slots.length < needed) {
    const msg = `only ${slots.length} suitable place(s) in this article for ${needed} requested image(s)`;
    errors.push(msg);
    console.warn(`${logTag} ${msg}`);
  }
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
        role: slot.role,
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
