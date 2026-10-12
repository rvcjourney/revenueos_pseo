import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { validateContentPreferences, resolveImageCount } from './contentPreferences.js';
import { safeInsertionPoints, placementCandidates, resolveSlots, placeImagesInSections, buildFigureHtml } from './imagePlacement.js';
import { generatePageImages, buildPlannerPrompt } from './pageImages.js';
import { renderContentBodyHtml, renderStaticHtmlPage } from './staticPageRenderer.js';
import { renderPageTsx } from './renderPage.js';
import { generateNextjsPage } from './nextjsComponentGenerator.js';

const CONTENT = {
  meta: { title: 'B2B Lead Generation', description: 'd' },
  sections: [
    { heading: 'What is it', level: 'h2', bodyHtml: '<p>ANSWER FIRST.</p><p>More context.</p>' },
    { heading: 'Why it fails', level: 'h2', bodyHtml: '<p>Fails opening.</p><ul><li><p>in list</p></li></ul><p>Fails closing.</p>' },
    { heading: 'Table only', level: 'h2', bodyHtml: '<table><tr><td><p>cell</p></td></tr></table>' },
    { heading: 'How it works', level: 'h2', bodyHtml: '<p>Works opening.</p><p>Works more.</p>' },
    { heading: 'Measuring', level: 'h3', bodyHtml: '<p>Measure.</p>' },
    { heading: 'Frequently Asked Questions', level: 'h2', bodyHtml: '<p>faq-like</p>' },
  ],
  faq: [{ question: 'Q?', answerHtml: '<p>A.</p>' }],
  conclusion: { headline: 'Conclusion', bodyHtml: '<p>End.</p>' },
};
const img = (sectionIndex, afterParagraph, extra = {}) => ({
  sectionIndex,
  sectionHeading: CONTENT.sections[sectionIndex].heading,
  afterParagraph,
  url: `https://sb.example/pseo/p/e/img-${sectionIndex}.webp?v=1`,
  alt: `Alt ${sectionIndex} "quoted" <b>`,
  width: 1600,
  height: 900,
  ...extra,
});
// Also matches the escaped form inside generated TSX/JS string literals.
const figures = (html) => (html.match(/<figure class=\\?"pseo-figure/g) || []).length;

// ---- configuration ----

test('contentPreferences: null/absent = default; none/custom 1-4 valid; everything else rejected', () => {
  assert.deepEqual(validateContentPreferences(undefined), { valid: true, value: null });
  assert.deepEqual(validateContentPreferences({}), { valid: true, value: null });
  assert.deepEqual(validateContentPreferences({ images: { mode: 'none', count: 0 } }).value, { images: { mode: 'none', count: 0 } });
  for (const n of [1, 2, 3, 4]) assert.deepEqual(validateContentPreferences({ images: { mode: 'custom', count: n } }).value, { images: { mode: 'custom', count: n } });
  for (const bad of [
    { images: { mode: 'custom', count: 5 } },
    { images: { mode: 'custom', count: 0 } },
    { images: { mode: 'custom', count: 1.5 } },
    { images: { mode: 'custom', count: '1' } },
    { images: { mode: 'none', count: 1 } },
    { images: { mode: 'auto', count: 1 } },
    { images: { mode: 'custom', count: 1, placement: 'top' } },
    { toc: 'left' },
    [],
    'images',
  ]) {
    assert.equal(validateContentPreferences(bad).valid, false, JSON.stringify(bad));
  }
});

test('resolveImageCount: existing project without the setting → null (default); stored junk → null', () => {
  assert.equal(resolveImageCount({}), null);
  assert.equal(resolveImageCount({ content_preferences: null }), null);
  assert.equal(resolveImageCount({ content_preferences: { images: { mode: 'none', count: 0 } } }), 0);
  assert.equal(resolveImageCount({ content_preferences: { images: { mode: 'custom', count: 2 } } }), 2);
  assert.equal(resolveImageCount({ content_preferences: { images: { mode: 'custom', count: 9 } } }), null);
});

// ---- placement ----

test('safe points: only complete top-level paragraphs (never inside lists/tables)', () => {
  assert.equal(safeInsertionPoints(CONTENT.sections[1].bodyHtml).length, 2);
  assert.equal(safeInsertionPoints(CONTENT.sections[2].bodyHtml).length, 0);
  const c = placementCandidates(CONTENT.sections).map((x) => [x.sectionIndex, x.minParagraph]);
  assert.deepEqual(c, [[0, 2], [1, 1], [3, 1], [4, 1]], 'answer-first section needs paragraph >= 2; table-only and FAQ sections excluded');
});

test('resolveSlots: keeps valid planner choices; replaces invalid/adjacent ones deterministically; exact count', () => {
  const good = resolveSlots(CONTENT.sections, [{ sectionIndex: 3, afterParagraph: 2 }, { sectionIndex: 1, afterParagraph: 2 }], 2);
  assert.deepEqual(good.map((s) => [s.sectionIndex, s.afterParagraph, s.fromPlanner]), [[1, 2, true], [3, 2, true]]);
  const bad = resolveSlots(CONTENT.sections, [{ sectionIndex: 0, afterParagraph: 1 }, { sectionIndex: 2, afterParagraph: 1 }, { sectionIndex: 5, afterParagraph: 1 }, { sectionIndex: 99, afterParagraph: 1 }], 2);
  assert.equal(bad.length, 2);
  assert.ok(bad.every((s) => !s.fromPlanner && s.sectionIndex !== 2 && s.sectionIndex !== 5));
  assert.notEqual(bad[0].sectionIndex, bad[1].sectionIndex);
  assert.deepEqual(resolveSlots(CONTENT.sections, null, 1).length, 1);
});

test('placeImagesInSections: inserts after the chosen paragraph, escapes alt, skips unsafe/stale images', () => {
  const placed = placeImagesInSections(CONTENT.sections, [img(1, 1), img(3, 2), { ...img(4, 1), url: 'javascript:alert(1)' }, { ...img(0, 1) }, { ...img(3, 1), sectionHeading: 'Gone', sectionIndex: 40 }]);
  assert.match(placed[1].bodyHtml, /^<p>Fails opening\.<\/p><figure class="pseo-figure"/);
  assert.match(placed[3].bodyHtml, /<p>Works more\.<\/p><figure class="pseo-figure"/);
  assert.equal(figures(placed[4].bodyHtml), 0, 'non-https URL never rendered');
  assert.equal(figures(placed[0].bodyHtml), 0, 'never before/at the answer-first paragraph');
  assert.match(buildFigureHtml(img(1, 1)), /alt="Alt 1 &quot;quoted&quot; &lt;b&gt;"/);
  assert.equal(CONTENT.sections[1].bodyHtml.includes('figure'), false, 'input not mutated');
});

// ---- renderers ----

test('renderers: no images (absent or empty) → output identical to before', () => {
  assert.equal(renderContentBodyHtml({ ...CONTENT, images: [] }), renderContentBodyHtml(CONTENT));
  assert.equal(renderStaticHtmlPage({ content: { ...CONTENT, images: [] }, entry: { keyword: 'k' } }).html.replace(/"datePublished":"[^"]*"/, ''), renderStaticHtmlPage({ content: CONTENT, entry: { keyword: 'k' } }).html.replace(/"datePublished":"[^"]*"/, ''));
  assert.equal(figures(renderContentBodyHtml(CONTENT)), 0);
});

test('renderers: exactly one / two figures, after the answer-first content, in WordPress, static, React and Next.js', () => {
  for (const images of [[img(1, 1)], [img(1, 1), img(3, 1)]]) {
    const content = { ...CONTENT, images };
    const wp = renderContentBodyHtml(content);
    const st = renderStaticHtmlPage({ content, entry: { keyword: 'k' } }).html;
    const tsx = renderPageTsx({ content, blueprint: {}, siteProfile: {}, entry: { keyword: 'k' }, slug: 'k' }).tsxSource;
    const nextCode = generateNextjsPage({ layout: {}, slug: 'k', content, entry: { keyword: 'k' } }).code;
    for (const [name, out] of [['wp', wp], ['static', st], ['react', tsx], ['next', nextCode]]) {
      assert.equal(figures(out), images.length, `${name} figure count`);
      assert.ok(out.indexOf('ANSWER FIRST') < out.indexOf('pseo-figure'), `${name}: answer-first before image`);
    }
  }
});

// ---- generation ----

async function fakeImageBuffer() {
  return sharp({ create: { width: 1344, height: 768, channels: 3, background: '#335577' } }).png().toBuffer();
}
const PLANNER_OUTPUT = JSON.stringify({
  industry: 'industrial B2B services',
  images: [
    { role: 'concept', sectionIndex: 3, afterParagraph: 1, purpose: 'Explain the process', concept: 'how the lead process works', scene: 'Operators mapping each outreach step across a plant floor', alt: 'Team mapping outreach steps on a plant floor' },
    { role: 'anchor', sectionIndex: 1, afterParagraph: 2, purpose: 'Set the industry context', scene: 'A plant team reviewing qualified accounts beside a production line', alt: 'Plant team reviewing qualified accounts' },
  ],
});
function fakeDeps({ plannerText, failOn = [] } = {}) {
  const calls = { planner: 0, images: [], uploads: [] };
  const png = fakeImageBuffer();
  return {
    calls,
    deps: {
      generateText: async () => {
        calls.planner++;
        return plannerText ?? PLANNER_OUTPUT;
      },
      generateImage: async ({ prompt }) => {
        calls.images.push(prompt);
        if (failOn.some((f) => prompt.includes(f))) throw new Error('quota exceeded');
        return png;
      },
      supabase: {
        storage: {
          from: () => ({
            upload: async (path, buf, opts) => (calls.uploads.push({ path, buf, opts }), { error: null }),
            getPublicUrl: (path) => ({ data: { publicUrl: `https://sb.example/${path}` } }),
          }),
        },
      },
    },
  };
}
const RUN = { project: { id: 'p1', company_name: 'Acme' }, entry: { id: 'e1', keyword: 'B2B Lead Generation' }, content: CONTENT };
const positions = (images) => images.map((i) => `${i.sectionIndex}:${i.afterParagraph}`);

test('generatePageImages: 1 image → one planner call, exactly one anchor image generated + uploaded, full metadata', async () => {
  const { calls, deps } = fakeDeps();
  const { images, imageGeneration } = await generatePageImages({ ...RUN, count: 1, deps });
  assert.equal(calls.planner, 1);
  assert.equal(calls.images.length, 1);
  assert.equal(calls.uploads.length, 1);
  assert.equal(images.length, 1);
  assert.equal(imageGeneration.status, 'complete');
  const meta = await sharp(calls.uploads[0].buf).metadata();
  // Smaller than 1600x900 → not enlarged; the real size is what gets recorded.
  assert.equal(`${meta.format} ${meta.width}x${meta.height}`, 'webp 1344x768');
  for (const k of ['id', 'sectionIndex', 'sectionHeading', 'afterParagraph', 'role', 'purpose', 'prompt', 'alt', 'url', 'storagePath', 'fileName', 'width', 'height', 'model', 'createdAt']) assert.ok(images[0][k] !== undefined && images[0][k] !== '', k);
  assert.equal(images[0].role, 'anchor');
  assert.equal(images[0].sectionIndex, 1);
  assert.match(images[0].storagePath, /^pseo\/p1\/e1\/b2b-lead-generation-why-it-fails\.webp$/);
});

test('roles: the first image is the keyword/industry anchor, the rest are concept images, built from the approved prompt templates', async () => {
  const { calls, deps } = fakeDeps();
  const { images } = await generatePageImages({ ...RUN, count: 2, deps });
  assert.deepEqual(images.map((i) => i.role), ['anchor', 'concept']);
  const [anchorPrompt, conceptPrompt] = calls.images;
  assert.match(anchorPrompt, /^Create a premium editorial B2B marketing image for an article about\n"B2B Lead Generation"/);
  assert.match(anchorPrompt, /A plant team reviewing qualified accounts/);
  assert.match(anchorPrompt, /The industrial B2B services must be immediately recognizable/);
  assert.match(conceptPrompt, /explains this idea from the section "How it works": how the lead process works/);
  assert.match(conceptPrompt, /text-heavy flowcharts/);
  for (const p of calls.images) {
    assert.match(p, /free of text, numbers and brand emblems/);
    assert.match(p, /wide horizontal 16:9 composition/);
  }
});

for (const n of [3, 4]) {
  test(`generatePageImages: ${n} images requested → exactly ${n} generated at distinct positions`, async () => {
    const { calls, deps } = fakeDeps();
    const { images, imageGeneration } = await generatePageImages({ ...RUN, count: n, deps });
    assert.equal(calls.images.length, n);
    assert.equal(images.length, n);
    assert.equal(new Set(positions(images)).size, n);
    assert.equal(imageGeneration.status, 'complete');
    assert.deepEqual(imageGeneration.errors, []);
    assert.equal(images.filter((i) => i.role === 'anchor').length, 1);
    assert.equal(figures(renderContentBodyHtml({ ...CONTENT, images })), n);
  });
}

test('not enough places for the requested count → shortfall reported accurately (never claims all succeeded)', async () => {
  const { calls, deps } = fakeDeps({ plannerText: '{"images":[]}' });
  const content = { meta: { title: 't' }, sections: [{ heading: 'A', bodyHtml: '<p>answer</p><p>more</p>' }, { heading: 'B', bodyHtml: '<p>b</p>' }] };
  const { images, imageGeneration } = await generatePageImages({ ...RUN, content, count: 4, deps });
  assert.equal(images.length, 2);
  assert.equal(calls.images.length, 2);
  assert.equal(imageGeneration.status, 'partial');
  assert.equal(imageGeneration.requested, 4);
  assert.equal(imageGeneration.generated, 2);
  assert.match(imageGeneration.errors.join(' '), /only 2 suitable place\(s\) in this article for 4 requested image\(s\)/);
});

test('generatePageImages: invalid planner output → deterministic fallback, still exactly the requested count, anchor first', async () => {
  const { calls, deps } = fakeDeps({ plannerText: 'not json at all' });
  const { images } = await generatePageImages({ ...RUN, count: 2, deps });
  assert.equal(calls.images.length, 2);
  assert.equal(images.length, 2);
  assert.ok(images.every((i) => i.placementSource === 'fallback'));
  assert.notEqual(images[0].sectionIndex, images[1].sectionIndex);
  assert.deepEqual(images.map((i) => i.role), ['anchor', 'concept']);
});

test('generatePageImages: one of two images fails → the successful one is kept, status partial, error recorded', async () => {
  const { calls, deps } = fakeDeps({ failOn: ['qualified accounts'] });
  const { images, imageGeneration } = await generatePageImages({ ...RUN, count: 2, deps });
  assert.equal(calls.images.length, 3, 'one retry for the failing image');
  assert.equal(images.length, 1);
  assert.equal(imageGeneration.status, 'partial');
  assert.match(imageGeneration.errors[0], /quota exceeded/);
  assert.equal(figures(renderContentBodyHtml({ ...CONTENT, images })), 1, 'no broken <img> for the failed one');
});

test('generatePageImages: every image fails → article untouched, no images, status failed', async () => {
  const { deps } = fakeDeps({ failOn: ['Create a premium'] });
  const { images, imageGeneration } = await generatePageImages({ ...RUN, count: 1, deps });
  assert.deepEqual(images, []);
  assert.equal(imageGeneration.status, 'failed');
  assert.equal(figures(renderContentBodyHtml({ ...CONTENT, images })), 0);
});

test('generatePageImages: saved images are reused; only the missing one is generated (retry path)', async () => {
  const { calls, deps } = fakeDeps();
  const existing = [img(1, 1)];
  const { images } = await generatePageImages({ ...RUN, count: 2, existing, deps });
  assert.equal(calls.images.length, 1);
  assert.equal(images.length, 2);
  assert.equal(images[0].url, existing[0].url);
  assert.equal(images[1].role, 'concept', 'an existing image already fills the anchor slot');
  const again = fakeDeps();
  const done = await generatePageImages({ ...RUN, count: 2, existing: images, deps: again.deps });
  assert.equal(again.calls.planner + again.calls.images.length, 0, 'complete → no planner or Gemini call');
  assert.equal(done.images.length, 2);
});

test('generatePageImages: no section can take an image → no planner/Gemini call', async () => {
  const { calls, deps } = fakeDeps();
  const content = { meta: {}, sections: [{ heading: 'Only', bodyHtml: '<p>answer</p>' }] };
  const { images, imageGeneration } = await generatePageImages({ ...RUN, content, count: 1, deps });
  assert.equal(calls.planner + calls.images.length, 0);
  assert.equal(images.length, 0);
  assert.equal(imageGeneration.status, 'failed');
});

test('planner prompt: built from the real article structure, asks for roles and structured placement only', () => {
  const prompt = buildPlannerPrompt({ entry: RUN.entry, content: CONTENT, companyName: 'Acme', count: 2 });
  assert.match(prompt, /\[3\] H2 "How it works" — image allowed after paragraph 1\.\.2/);
  assert.match(prompt, /\[0\] H2 "What is it" — image allowed after paragraph 2\.\.2/);
  assert.match(prompt, /answer-first lead/);
  assert.match(prompt, /role "anchor": the keyword\/industry image/);
  assert.match(prompt, /role "concept": each visualizes a key process, framework or takeaway/);
  assert.doesNotMatch(prompt, /Table only|Frequently Asked/);
  assert.match(prompt, /"role":"anchor\|concept","sectionIndex":<number>,"afterParagraph":<number>/);
});
