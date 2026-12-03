import test from 'node:test';
import assert from 'node:assert/strict';
import { renderFaqHtml, renderContentBodyHtml, renderStaticHtmlPage, slugifyForFile, toTitleCase } from './staticPageRenderer.js';
import { resolveFontsFromCss } from './websiteSnapshot.js';

// No test file existed for this module before — a real gap: a live bug
// (renderFaqHtml() calling an undefined function, a ReferenceError on every
// FAQ-bearing page) went undetected until live testing surfaced it. These
// tests exist specifically so a broken reference in this file can never
// silently ship again, and so the Issue 1 (body-copy font size) fix is
// pinned down directly rather than only visually spot-checked.

const SAMPLE_CONTENT = {
  meta: { title: 'Best CNC Machining Services', description: 'A guide.' },
  answerFirst: '<p>Lead paragraph text here.</p>',
  sections: [
    { heading: 'Overview', level: 'h2', bodyHtml: '<p>Section body text.</p><ul><li>A list item.</li></ul>' },
  ],
  faq: [{ question: 'How fast is delivery?', answerHtml: '<p>Usually within a week.</p>' }],
  cta: { headline: 'Get a quote', bodyHtml: '<p>Contact us today.</p>', primaryActionPath: '/contact' },
};

test('renderFaqHtml never throws and includes the question/answer text', () => {
  let html;
  assert.doesNotThrow(() => {
    html = renderFaqHtml(SAMPLE_CONTENT.faq);
  });
  assert.ok(html.includes('How fast is delivery?'));
  assert.ok(html.includes('Usually within a week'));
});

test('renderFaqHtml returns an empty string for no FAQ items, never throws', () => {
  assert.equal(renderFaqHtml([]), '');
  assert.equal(renderFaqHtml(undefined), '');
});

test('renderContentBodyHtml (the WordPress post-content path) never throws and includes all content', () => {
  let html;
  assert.doesNotThrow(() => {
    html = renderContentBodyHtml(SAMPLE_CONTENT);
  });
  assert.ok(html.includes('Section body text'));
  assert.ok(html.includes('How fast is delivery?'));
  assert.ok(html.includes('Get a quote'));
});

test('renderContentBodyHtml applies a real, scoped font-size to body paragraphs (Issue 1 fix)', () => {
  const html = renderContentBodyHtml(SAMPLE_CONTENT);
  // At least one styled <p> per real content area (section body, FAQ
  // answer, CTA body) — this is what actually overrides a destination
  // WordPress theme's own paragraph styling, confirmed necessary via live
  // testing (staticPageRenderer.js's own module comment). content.answerFirst
  // is never rendered at all anymore (per explicit client direction), so
  // there's no lead paragraph to account for here.
  const styledPTags = html.match(/<p[^>]*font-size\s*:\s*1\.125rem[^>]*>/g) || [];
  assert.ok(styledPTags.length >= 3, `expected at least 3 styled <p> tags (section/FAQ/CTA), found ${styledPTags.length}`);

  const liTags = html.match(/<li\b[^>]*>/g) || [];
  assert.ok(liTags.length >= 1);
  assert.ok(liTags.every((tag) => /font-size\s*:\s*1\.125rem/.test(tag)), 'every <li> tag must also carry the scoped font-size');
});

test('renderContentBodyHtml never resizes heading tags — h2/h3/h4 carry no font-size override', () => {
  const html = renderContentBodyHtml(SAMPLE_CONTENT);
  const headingTags = html.match(/<h[234]\b[^>]*>/g) || [];
  assert.ok(headingTags.length >= 1);
  assert.ok(headingTags.every((tag) => !/font-size/.test(tag)), 'heading tags must be left completely unstyled by this fix');
});

test('renderContentBodyHtml degrades gracefully for missing/empty content fields', () => {
  assert.doesNotThrow(() => renderContentBodyHtml({}));
  assert.doesNotThrow(() => renderContentBodyHtml());
  const html = renderContentBodyHtml({ sections: [], faq: [], cta: null });
  assert.equal(typeof html, 'string');
});

test('renderStaticHtmlPage never throws and produces a complete standalone document', () => {
  let result;
  assert.doesNotThrow(() => {
    result = renderStaticHtmlPage({ content: SAMPLE_CONTENT, entry: { keyword: 'best cnc machining' }, companyName: 'Acme Corp' });
  });
  assert.ok(result.html.startsWith('<!doctype html>'));
  assert.ok(result.html.includes('<h1>'));
  assert.equal(result.fileSlug, 'best-cnc-machining');
});

test('renderStaticHtmlPage sets an explicit body font-size without touching heading sizes', () => {
  const { html } = renderStaticHtmlPage({ content: SAMPLE_CONTENT, entry: { keyword: 'x' } });
  assert.match(html, /body\s*\{[^}]*font-size:\s*1\.125rem/);
  // Heading sizes (h1 via clamp(), h2/h3 fixed rem values) must be
  // untouched — still present with their own distinct, larger values.
  assert.match(html, /\.pseo-hero h1\s*\{[^}]*font-size:\s*clamp/);
  assert.match(html, /\.pseo-section h2\s*\{[^}]*font-size:\s*1\.5rem/);
});

test('slugifyForFile produces a URL-safe, keyword-based slug', () => {
  assert.equal(slugifyForFile('Best CNC Machining Services!'), 'best-cnc-machining-services');
  assert.equal(slugifyForFile(''), 'page');
  assert.equal(slugifyForFile(undefined), 'page');
});

// ---- toTitleCase() — SEO manager's exact requirement: H1 = primary
// keyword/topic, title-cased, never an AI-invented question ----

test('toTitleCase: the SEO manager\'s own exact example', () => {
  assert.equal(toTitleCase('how to identify growth gaps in a manufacturing business'), 'How to Identify Growth Gaps in a Manufacturing Business');
});

test('toTitleCase: minor words (a, in, to, the, for, ...) stay lowercase except first/last word', () => {
  assert.equal(toTitleCase('what is the best crm software for real estate companies'), 'What Is the Best Crm Software for Real Estate Companies');
  // A minor word ("a") as the FIRST word is still capitalized; a mid-sentence
  // "the"/"to" stay lowercase. A word that's an acronym in disguise but was
  // typed in LOWERCASE in the original text ("cnc") is not specially
  // preserved — see isAllCapsAcronym()'s own comment: only a token that was
  // ALREADY fully uppercase in the original input is treated as a
  // deliberate acronym, since there's no reliable way to detect a
  // lowercase-typed acronym without a hardcoded list (which this
  // deliberately avoids).
  assert.equal(toTitleCase('a guide to the cnc machining process'), 'A Guide to the Cnc Machining Process');
});

test('toTitleCase: a minor word as the FIRST or LAST word is still capitalized', () => {
  assert.equal(toTitleCase('to be or not to be'), 'To Be or Not to Be');
});

test('toTitleCase: handles empty/missing input gracefully', () => {
  assert.equal(toTitleCase(''), '');
  assert.equal(toTitleCase(undefined), '');
  assert.equal(toTitleCase(null), '');
});

// ---- Acronym preservation (Bug #2 fix) — a real production bug: keyword
// "AI company search" rendered H1 "Ai Company Search" (lowercased then
// re-capitalized to just its first letter), while the H2 right below it
// ("What Is AI Company Search?", written directly by the content writer,
// never passed through toTitleCase()) correctly kept "AI" uppercase — a
// visible, confirmed inconsistency on the same page. Fix: a word that is
// ALREADY fully uppercase in the ORIGINAL text is preserved exactly as-is,
// generically, with no hardcoded acronym list. ----

test('toTitleCase: the exact confirmed production regression — "AI" stays uppercase', () => {
  assert.equal(toTitleCase('AI company search'), 'AI Company Search');
});

test('toTitleCase: preserves multiple all-caps acronyms in one keyword, wherever they appear (first/mid/last word)', () => {
  assert.equal(toTitleCase('best CRM software for B2B companies'), 'Best CRM Software for B2B Companies');
  assert.equal(toTitleCase('API integration guide for SEO teams'), 'API Integration Guide for SEO Teams');
  // "with" is not in this file's own minor-word list (TITLE_CASE_MINOR_WORDS),
  // so it's correctly capitalized like any other normal word — unrelated to
  // the acronym fix, "AI" (the last word) is what this test actually pins down.
  assert.equal(toTitleCase('lead generation with AI'), 'Lead Generation With AI');
});

test('toTitleCase: normal (non-acronym) words are completely unaffected by the acronym fix', () => {
  assert.equal(toTitleCase('company search'), 'Company Search');
  assert.equal(toTitleCase('best manufacturing companies in India'), 'Best Manufacturing Companies in India');
});

test('toTitleCase: an all-caps acronym as a MINOR word (e.g. "OR") is still preserved uppercase, not lowercased', () => {
  // Deliberate, generic behavior: acronym-preservation is checked before the
  // minor-word rule, so a genuinely all-caps token in the original text is
  // never silently lowercased just because it collides with a minor word.
  assert.equal(toTitleCase('AI OR human review'), 'AI OR Human Review');
});

test('toTitleCase: a lone lowercase "a" (a real minor word) is never mistaken for an acronym', () => {
  assert.equal(toTitleCase('a company search tool'), 'A Company Search Tool');
});

test('renderStaticHtmlPage: H1 preserves "AI" from entry.keyword (production regression, end to end through the renderer)', () => {
  const { html } = renderStaticHtmlPage({ content: SAMPLE_CONTENT, entry: { keyword: 'AI company search' } });
  assert.match(html, /<h1>AI Company Search<\/h1>/);
  assert.ok(!/<h1>Ai Company Search<\/h1>/.test(html));
});

test('renderStaticHtmlPage: H1 is the title-cased entry.keyword, never the AI-generated meta.title', () => {
  const content = { ...SAMPLE_CONTENT, meta: { title: 'An Unrelated AI-Generated Title', description: 'A guide.' } };
  const { html } = renderStaticHtmlPage({ content, entry: { keyword: 'how to identify growth gaps in a manufacturing business' } });
  assert.match(html, /<h1>How to Identify Growth Gaps in a Manufacturing Business<\/h1>/);
  // content.meta.title legitimately still reaches the <title> tag/JSON-LD
  // headline (a separate, still-AI-written SEO concern) — the requirement
  // is only that it's never the <h1> content itself.
  assert.ok(!/<h1>An Unrelated AI-Generated Title<\/h1>/.test(html), 'the H1 must never come from the AI-generated meta.title');
});

// ---- SEO-manager-driven pipeline fix ----
// The real production bug (a live WordPress page at motm.tech with an
// unwanted separately-styled opening block and TWO "Frequently Asked
// Questions" headings) was traced specifically to THIS file: it's what
// wordpressAdapter.js actually calls (via renderContentBodyHtml()) — and,
// unlike renderPage.js, it had NO FAQ-heading dedup filter at all, and it
// wrapped the answer-first paragraph in a class="pseo-lead" hook a
// destination theme's own CSS could target. These tests pin both fixes down
// directly against the exact function WordPress publishing uses.

test('renderContentBodyHtml: the answer-first paragraph carries no pseo-lead (or any other) distinguishing class', () => {
  const html = renderContentBodyHtml(SAMPLE_CONTENT);
  assert.ok(!html.includes('pseo-lead'), 'no theme CSS hook should be able to single out the opening paragraph');
  assert.ok(!/class="lead"/.test(html));
});

test('renderContentBodyHtml: FAQ questions are wrapped in <strong>', () => {
  const html = renderContentBodyHtml(SAMPLE_CONTENT);
  assert.match(html, /<summary><strong>How fast is delivery\?<\/strong><\/summary>/);
});

// ---- Conclusion (contentWriter.js's shared content-generation layer) ----

const CONTENT_WITH_CONCLUSION = {
  ...SAMPLE_CONTENT,
  conclusion: { headline: 'Conclusion', bodyHtml: '<p>CNC machining accuracy depends on tolerancing and QA. Acme Corp can help you spec the right process.</p>' },
};

test('renderContentBodyHtml: renders the conclusion as its own bold-headed section, after FAQ and before CTA', () => {
  const html = renderContentBodyHtml(CONTENT_WITH_CONCLUSION);
  const faqIdx = html.indexOf('Frequently Asked Questions');
  const conclusionIdx = html.indexOf('>Conclusion<');
  const ctaIdx = html.indexOf('Get a quote');
  assert.ok(faqIdx > -1 && conclusionIdx > -1 && ctaIdx > -1, 'expected FAQ, Conclusion, and CTA all present');
  assert.ok(faqIdx < conclusionIdx && conclusionIdx < ctaIdx, 'expected order: FAQ, then Conclusion, then CTA');
  assert.match(html, /class="pseo-section">\s*<h2>Conclusion<\/h2>/);
  assert.match(html, /CNC machining accuracy depends on tolerancing/);
});

test('renderContentBodyHtml: omits the conclusion section entirely when content.conclusion is absent (backward compatible with older saved entries)', () => {
  const html = renderContentBodyHtml(SAMPLE_CONTENT);
  assert.ok(!html.includes('>Conclusion<'));
});

test('renderContentBodyHtml: conclusion paragraph gets the same scoped font-size as every other body paragraph', () => {
  const html = renderContentBodyHtml(CONTENT_WITH_CONCLUSION);
  assert.match(html, /<p[^>]*font-size\s*:\s*1\.125rem[^>]*>CNC machining accuracy/);
});

test('renderContentBodyHtml: an FAQ-shaped section (the real production bug) is filtered out, leaving exactly one FAQ heading', () => {
  const contentWithDuplicateFaq = {
    ...SAMPLE_CONTENT,
    sections: [
      ...SAMPLE_CONTENT.sections,
      { heading: 'Frequently Asked Questions About Manufacturing Sales Gaps', level: 'h2', bodyHtml: '<p>This must not render.</p>' },
    ],
  };
  const html = renderContentBodyHtml(contentWithDuplicateFaq);
  const faqHeadingCount = (html.match(/Frequently Asked Questions/g) || []).length;
  assert.equal(faqHeadingCount, 1, `expected exactly one "Frequently Asked Questions" occurrence, found ${faqHeadingCount}`);
  assert.ok(!html.includes('This must not render'));
});

test('renderStaticHtmlPage: content.answerFirst is never rendered at all (no starting paragraph before the first section)', () => {
  const { html } = renderStaticHtmlPage({ content: SAMPLE_CONTENT, entry: { keyword: 'best cnc machining' } });
  assert.ok(!/class="lead"/.test(html));
  assert.ok(!html.includes('pseo-lead'));
  assert.ok(!html.includes('Lead paragraph text here'), 'per explicit client direction, no starting paragraph at all');
});

test('renderStaticHtmlPage: an FAQ-shaped section is filtered out, leaving exactly one FAQ heading', () => {
  const contentWithDuplicateFaq = {
    ...SAMPLE_CONTENT,
    sections: [
      ...SAMPLE_CONTENT.sections,
      { heading: 'FAQ', level: 'h2', bodyHtml: '<p>This must not render.</p>' },
    ],
  };
  const { html } = renderStaticHtmlPage({ content: contentWithDuplicateFaq, entry: { keyword: 'x' } });
  const faqHeadingCount = (html.match(/Frequently Asked Questions/g) || []).length;
  assert.equal(faqHeadingCount, 1, `expected exactly one "Frequently Asked Questions" occurrence, found ${faqHeadingCount}`);
  assert.ok(!html.includes('This must not render'));
});

test('renderStaticHtmlPage: FAQ questions are wrapped in <strong>', () => {
  const { html } = renderStaticHtmlPage({ content: SAMPLE_CONTENT, entry: { keyword: 'x' } });
  assert.match(html, /<summary><strong>How fast is delivery\?<\/strong><\/summary>/);
});

test('renderStaticHtmlPage: fallback (no siteProfile) mode renders the conclusion after FAQ and before CTA', () => {
  const { html } = renderStaticHtmlPage({ content: CONTENT_WITH_CONCLUSION, entry: { keyword: 'best cnc machining' } });
  const faqIdx = html.indexOf('Frequently Asked Questions');
  const conclusionIdx = html.indexOf('>Conclusion<');
  const ctaIdx = html.indexOf('Get a quote');
  assert.ok(faqIdx > -1 && conclusionIdx > -1 && ctaIdx > -1);
  assert.ok(faqIdx < conclusionIdx && conclusionIdx < ctaIdx);
  assert.match(html, /CNC machining accuracy depends on tolerancing/);
});

test('renderStaticHtmlPage: fallback mode omits the conclusion section entirely when content.conclusion is absent', () => {
  const { html } = renderStaticHtmlPage({ content: SAMPLE_CONTENT, entry: { keyword: 'x' } });
  assert.ok(!html.includes('>Conclusion<'));
});

test('renderStaticHtmlPage: chrome-wrapped mode also renders the conclusion after FAQ and before CTA', () => {
  const { html, usedExternalChrome } = renderStaticHtmlPage({
    content: CONTENT_WITH_CONCLUSION,
    entry: { keyword: 'AI company search' },
    siteProfile: { externalChrome: EXTERNAL_CHROME },
  });
  assert.equal(usedExternalChrome, true);
  const faqIdx = html.indexOf('Frequently Asked Questions');
  const conclusionIdx = html.indexOf('>Conclusion<');
  const ctaIdx = html.indexOf('Get a quote');
  assert.ok(faqIdx > -1 && conclusionIdx > -1 && ctaIdx > -1);
  assert.ok(faqIdx < conclusionIdx && conclusionIdx < ctaIdx);
});

// ---- Site-aware PSEO rendering pass — externalChrome-consuming mode ----

const EXTERNAL_CHROME = {
  headerHtml: '<header><a href="/">Home</a><a href="/pricing">Pricing</a></header>',
  navHtml: null,
  footerHtml: '<footer>Copyright QuickICP</footer>',
  stylesheetUrls: ['https://www.quickicp.com/assets/styles-abc123.css'],
  fontUrls: ['https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans'],
  logoUrl: 'https://www.quickicp.com/assets/logo.png',
  assetBaseUrl: 'https://www.quickicp.com',
  designTokens: null,
};

test('renderStaticHtmlPage: with no siteProfile at all, output is byte-identical to the original (no siteProfile parameter) behavior', () => {
  const { html: withoutParam } = renderStaticHtmlPage({ content: SAMPLE_CONTENT, entry: { keyword: 'best cnc machining' }, companyName: 'Acme' });
  const { html: withNullSiteProfile } = renderStaticHtmlPage({ content: SAMPLE_CONTENT, entry: { keyword: 'best cnc machining' }, companyName: 'Acme', siteProfile: null });
  const { html: withEmptyExternalChrome } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'best cnc machining' },
    companyName: 'Acme',
    siteProfile: { externalChrome: null },
  });
  // Byte-identical except for the one field that's expected to vary between
  // calls made microseconds apart: articleJsonLd.datePublished (new
  // Date().toISOString(), computed fresh every render). Every other
  // character — the entire <style> block, the .pseo-page structure, every
  // tag — must match exactly.
  const normalize = (h) => h.replace(/"datePublished":"[^"]*"/, '"datePublished":"X"');
  assert.equal(normalize(withoutParam), normalize(withNullSiteProfile));
  assert.equal(normalize(withoutParam), normalize(withEmptyExternalChrome));
  assert.ok(!withoutParam.includes('usedExternalChrome'));
});

test('renderStaticHtmlPage: chrome with only stylesheetUrls/logoUrl (no header/footer) is not usable — still falls back to the generic template', () => {
  const { html, usedExternalChrome } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    siteProfile: { externalChrome: { headerHtml: null, footerHtml: null, navHtml: null, stylesheetUrls: ['https://x.com/a.css'], fontUrls: [], logoUrl: 'https://x.com/logo.png', assetBaseUrl: 'https://x.com', designTokens: null } },
  });
  assert.equal(usedExternalChrome, undefined);
  assert.match(html, /class="pseo-page"/); // the original fallback structure
  assert.ok(!html.includes('pseo-generated-content'));
});

test('renderStaticHtmlPage: with a usable externalChrome, wraps content in the captured header/footer and links its stylesheet/font URLs', () => {
  const { html, usedExternalChrome } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'AI company search' },
    siteProfile: { externalChrome: EXTERNAL_CHROME },
  });

  assert.equal(usedExternalChrome, true);
  assert.match(html, /<header><a href="\/">Home<\/a><a href="\/pricing">Pricing<\/a><\/header>/);
  assert.match(html, /<footer>Copyright QuickICP<\/footer>/);
  assert.match(html, /<link rel="stylesheet" href="https:\/\/www\.quickicp\.com\/assets\/styles-abc123\.css" \/>/);
  assert.match(html, /<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/css2\?family=Plus\+Jakarta\+Sans" \/>/);
  assert.match(html, /<base href="https:\/\/www\.quickicp\.com\/" \/>/);
  // Generated content still appears, scoped under the new content wrapper,
  // never the old .pseo-page class (that's the fallback-only structure).
  // Also carries "prose" (Tailwind Typography) alongside the existing
  // class — a no-op on a site without that plugin, real extra polish on a
  // site that has it (confirmed present on both motsb2b.com/quickicp.com's
  // real stylesheets).
  assert.match(html, /class="pseo-generated-content prose"/);
  assert.ok(!html.includes('class="pseo-page"'));
  // H1 is still the deterministic title-cased keyword, unaffected by chrome mode.
  assert.match(html, /<h1>AI Company Search<\/h1>/);
  // The site's own header/footer styling is never overridden — no
  // :root/body-level color/background rules in chrome mode.
  assert.ok(!html.includes(':root { color-scheme: light; }'));
  assert.ok(!html.includes('background: #ffffff'));
});

test('renderStaticHtmlPage: chrome mode uses the site\'s own detected accentColor for the hero border and CTA button/background, instead of the generic indigo default (real bug found via a live screenshot — a hardcoded indigo button visibly clashed with the destination site\'s real red/orange brand color)', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'AI company search' },
    siteProfile: { externalChrome: { ...EXTERNAL_CHROME, accentColor: 'rgb(226, 108, 73)' } },
  });
  assert.match(html, /\.pseo-generated-content \.pseo-hero \{[^}]*border-left:\s*3px solid rgb\(226, 108, 73\)/);
  assert.match(html, /\.pseo-generated-content \.pseo-cta-button \{[^}]*background:\s*rgb\(226, 108, 73\)/);
  assert.match(html, /\.pseo-generated-content \.pseo-cta \{[^}]*background:\s*rgba\(226, 108, 73, 0\.08\)/);
  // The old hardcoded indigo values must be gone entirely once a real
  // accent color was detected — not just present alongside the new ones.
  assert.ok(!html.includes('#6366f1'));
  assert.ok(!html.includes('#4f46e5'));
  assert.ok(!html.includes('rgba(99, 102, 241'));
});
test('renderStaticHtmlPage: chrome mode uses a neutral accent when no accentColor was detected', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'AI company search' },
    siteProfile: { externalChrome: { ...EXTERNAL_CHROME, accentColor: null } },
  });
 assert.match(html, /\.pseo-generated-content \.pseo-hero \{[^}]*border-left:\s*3px solid #27272a/);
assert.match(html, /\.pseo-generated-content \.pseo-cta-button \{[^}]*background:\s*#27272a/);
assert.match(html, /\.pseo-generated-content \.pseo-cta \{[^}]*background:\s*rgba\(39, 39, 42, 0\.08\)/);
});

test('renderStaticHtmlPage: the non-chrome fallback template keeps its own original hardcoded indigo accent regardless of accentColor (no real site data available in that branch)', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'best cnc machining' },
  });
  assert.match(html, /\.pseo-hero \{ border-left: 3px solid #27272a/);
});

test('renderStaticHtmlPage: chrome mode gives h1/h2/h3 an explicit bold font-weight (Preflight-inherit fix)', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'AI company search' },
    siteProfile: { externalChrome: EXTERNAL_CHROME },
  });
  assert.match(html, /\.pseo-generated-content \.pseo-hero h1 \{[^}]*font-weight:\s*700/);
  assert.match(html, /\.pseo-generated-content \.pseo-section h2 \{[^}]*font-weight:\s*700/);
  assert.match(html, /\.pseo-generated-content \.pseo-section h3 \{[^}]*font-weight:\s*700/);
});

test('renderStaticHtmlPage: chrome mode also gives the FAQ heading and CTA heading an explicit bold font-weight (real gap found on a live page — the first heading fix only covered .pseo-section h2/h3, not these two)', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'AI company search' },
    siteProfile: { externalChrome: EXTERNAL_CHROME },
  });
  assert.match(html, /\.pseo-generated-content \.pseo-faq h2 \{[^}]*font-weight:\s*700/);
  assert.match(html, /\.pseo-generated-content \.pseo-cta h2 \{[^}]*font-weight:\s*700/);
});

test('renderStaticHtmlPage: chrome mode gives paragraphs real bottom margin (real bug found on a live page — the destination site\'s own stylesheet zeroes <p> margin entirely, so generated paragraphs had no visible gap between them at all)', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'AI company search' },
    siteProfile: { externalChrome: EXTERNAL_CHROME },
  });
  // Value reduced from the original 1.25rem to 0.85rem (compact-paragraph-
  // spacing fix) — this test now just proves a real, non-zero bottom margin
  // exists at all (the actual bug it was written against), not the specific
  // number, which PSEO_PARAGRAPH_SPACING owns as a single source of truth.
  assert.match(html, /\.pseo-generated-content p \{[^}]*margin:\s*0 0 0\.85rem/);
});

test('renderStaticHtmlPage: chrome mode includes real table/th/td CSS (previously entirely missing)', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'AI company search' },
    siteProfile: { externalChrome: EXTERNAL_CHROME },
  });
  assert.match(html, /\.pseo-generated-content table \{[^}]*border-collapse:\s*collapse/);
  assert.match(html, /\.pseo-generated-content th,\s*\n\s*\.pseo-generated-content td \{[^}]*border:/);
  assert.match(html, /\.pseo-generated-content thead th \{[^}]*font-weight:\s*700/);
});

test('renderStaticHtmlPage: a raw <table> in section bodyHtml renders unchanged (contentWriter.js output needs no change) and is now covered by the new CSS selectors', () => {
  const contentWithTable = {
    ...SAMPLE_CONTENT,
    sections: [
      {
        heading: 'Comparison',
        level: 'h2',
        bodyHtml: '<table><thead><tr><th>Metric</th><th>Value</th></tr></thead><tbody><tr><td>Speed</td><td>Fast</td></tr></tbody></table>',
      },
    ],
  };
  const { html } = renderStaticHtmlPage({
    content: contentWithTable,
    entry: { keyword: 'AI company search' },
    siteProfile: { externalChrome: EXTERNAL_CHROME },
  });
  // The table markup itself is untouched — the fix is CSS-only.
  assert.match(html, /<table><thead><tr><th>Metric<\/th><th>Value<\/th><\/tr><\/thead><tbody><tr><td>Speed<\/td><td>Fast<\/td><\/tr><\/tbody><\/table>/);
});

test('renderStaticHtmlPage: chrome mode falls back to a minimal generated header (with a home link) when headerHtml is missing but footerHtml is present', () => {
  const footerOnlyChrome = { ...EXTERNAL_CHROME, headerHtml: null };
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'AI company search' },
    siteProfile: { externalChrome: footerOnlyChrome },
  });
  // Real footer still renders as before.
  assert.match(html, /<footer>Copyright QuickICP<\/footer>/);
  // A generated fallback header now exists instead of no header at all —
  // confirmed root cause of "no header/navigation bar" on real live pages
  // (motsb2b.com, quickicp.com) where footer capture succeeded but header
  // capture did not.
  assert.match(html, /<header class="pseo-fallback-header"[^>]*>/);
  assert.match(html, /href="https:\/\/www\.quickicp\.com\/"/);
  assert.match(html, /<img src="https:\/\/www\.quickicp\.com\/assets\/logo\.png"/);
});

test('renderStaticHtmlPage: fallback header omits the logo <img> entirely when no logoUrl was captured', () => {
  const noLogoChrome = { ...EXTERNAL_CHROME, headerHtml: null, logoUrl: null };
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    siteProfile: { externalChrome: noLogoChrome },
  });
  assert.match(html, /<header class="pseo-fallback-header"/);
  assert.ok(!html.includes('<img'));
});

test('renderStaticHtmlPage: fallback header shows visible companyName text when no logo was captured (real bug fix — a bare <a> with nothing inside it is invisible to an actual visitor)', () => {
  const noLogoChrome = { ...EXTERNAL_CHROME, headerHtml: null, logoUrl: null };
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    companyName: 'MOTSB2B',
    siteProfile: { externalChrome: noLogoChrome },
  });
  assert.match(html, /<header class="pseo-fallback-header"[^>]*><a[^>]*><span[^>]*>MOTSB2B<\/span><\/a><\/header>/);
});

test('renderStaticHtmlPage: fallback header falls back to a plain "Home" label when neither a logo nor a companyName is available', () => {
  const noLogoChrome = { ...EXTERNAL_CHROME, headerHtml: null, logoUrl: null };
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    siteProfile: { externalChrome: noLogoChrome },
  });
  assert.match(html, /<span[^>]*>Home<\/span>/);
});

test('renderStaticHtmlPage: fallback header shows the logo <img> only (no text label) when a logo WAS captured, even if companyName is also given', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'AI company search' },
    companyName: 'QuickICP',
    siteProfile: { externalChrome: { ...EXTERNAL_CHROME, headerHtml: null } },
  });
  assert.match(html, /<header class="pseo-fallback-header"[^>]*><a[^>]*><img src="https:\/\/www\.quickicp\.com\/assets\/logo\.png"[^>]*><\/a><\/header>/);
  assert.ok(!html.includes('QuickICP</span>'));
});

test('renderStaticHtmlPage: a real captured headerHtml is still used as-is, never replaced by the fallback', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'AI company search' },
    siteProfile: { externalChrome: EXTERNAL_CHROME },
  });
  assert.match(html, /<header><a href="\/">Home<\/a><a href="\/pricing">Pricing<\/a><\/header>/);
  assert.ok(!html.includes('pseo-fallback-header'));
});

test('renderStaticHtmlPage: a real captured navHtml is used as the header when headerHtml is missing (real bug fix — motsb2b.com\'s real nav was being captured and then discarded, generic across any site whose top nav is a bare <nav> not wrapped in <header>)', () => {
  const navOnlyChrome = {
    ...EXTERNAL_CHROME,
    headerHtml: null,
    navHtml: '<nav class="fixed top-4"><a href="/">Real Site Logo</a><a href="/services">Services</a></nav>',
  };
  const { html, usedExternalChrome } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'AI company search' },
    siteProfile: { externalChrome: navOnlyChrome },
  });
  assert.equal(usedExternalChrome, true);
  assert.match(html, /<nav class="fixed top-4"><a href="\/">Real Site Logo<\/a><a href="\/services">Services<\/a><\/nav>/);
  assert.ok(!html.includes('pseo-fallback-header'), 'the generated placeholder header must not be used when a real navHtml is available');
});

test('renderStaticHtmlPage: a real headerHtml still wins over navHtml when both were captured', () => {
  const bothChrome = { ...EXTERNAL_CHROME, navHtml: '<nav>Should not appear</nav>' };
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'AI company search' },
    siteProfile: { externalChrome: bothChrome },
  });
  assert.match(html, /<header><a href="\/">Home<\/a><a href="\/pricing">Pricing<\/a><\/header>/);
  assert.ok(!html.includes('Should not appear'));
});

test('renderStaticHtmlPage: navHtml alone (no headerHtml, no footerHtml) is enough to make externalChrome usable', () => {
  const navOnlyChrome = {
    headerHtml: null,
    footerHtml: null,
    navHtml: '<nav>Real nav only</nav>',
    stylesheetUrls: ['https://x.com/a.css'],
    fontUrls: [],
    logoUrl: null,
    assetBaseUrl: 'https://x.com',
    designTokens: null,
  };
  const { html, usedExternalChrome } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    siteProfile: { externalChrome: navOnlyChrome },
  });
  assert.equal(usedExternalChrome, true);
  assert.match(html, /Real nav only/);
  assert.match(html, /<link rel="stylesheet" href="https:\/\/x\.com\/a\.css" \/>/);
});

test('renderStaticHtmlPage: navHtml used as the header is also re-sanitized, same as headerHtml/footerHtml', () => {
  const dirtyNavChrome = {
    ...EXTERNAL_CHROME,
    headerHtml: null,
    navHtml: '<nav><script>alert(1)</script><a href="/" onclick="steal()">Home</a></nav>',
  };
  const { html } = renderStaticHtmlPage({ content: SAMPLE_CONTENT, entry: { keyword: 'x' }, siteProfile: { externalChrome: dirtyNavChrome } });
  assert.ok(!html.includes('<script>alert'));
  assert.ok(!html.includes('onclick'));
  assert.match(html, /Home/);
});

test('renderStaticHtmlPage: header/footer HTML is re-sanitized at render time even if it somehow still contains a script tag', () => {
  const dirtyChrome = {
    ...EXTERNAL_CHROME,
    headerHtml: '<header><script>alert(1)</script><a href="/">Home</a></header>',
    footerHtml: '<footer onclick="steal()">Copyright</footer>',
  };
  const { html } = renderStaticHtmlPage({ content: SAMPLE_CONTENT, entry: { keyword: 'x' }, siteProfile: { externalChrome: dirtyChrome } });
  assert.ok(!html.includes('<script>alert'));
  assert.ok(!html.includes('onclick'));
  assert.match(html, /Home/);
  assert.match(html, /Copyright/);
});

test('renderStaticHtmlPage: with a usable externalChrome but no assetBaseUrl, omits the <base> tag rather than emitting a broken one', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    siteProfile: { externalChrome: { ...EXTERNAL_CHROME, assetBaseUrl: null } },
  });
  assert.ok(!html.includes('<base'));
});

// ---- canonical tag (siteProfile/design-matching follow-up) ----

test('renderStaticHtmlPage: emits <link rel="canonical"> with the given URL when canonicalUrl is provided (chrome-wrapped mode)', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'AI company search' },
    siteProfile: { externalChrome: EXTERNAL_CHROME },
    canonicalUrl: 'https://example.com/pseo-pages/ai-company-search.html',
  });
  assert.match(html, /<link rel="canonical" href="https:\/\/example\.com\/pseo-pages\/ai-company-search\.html" \/>/);
});

test('renderStaticHtmlPage: emits <link rel="canonical"> with the given URL when canonicalUrl is provided (generic fallback mode)', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'AI company search' },
    canonicalUrl: 'https://example.com/pseo-pages/ai-company-search.html',
  });
  assert.match(html, /<link rel="canonical" href="https:\/\/example\.com\/pseo-pages\/ai-company-search\.html" \/>/);
});

test('renderStaticHtmlPage: omits the canonical tag entirely when no canonicalUrl is given (never invents one)', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'AI company search' },
  });
  assert.ok(!html.includes('rel="canonical"'));
});

test('renderStaticHtmlPage: canonicalUrl is HTML-escaped (defense in depth, even though callers only ever pass a real derived URL)', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    canonicalUrl: 'https://example.com/"><script>alert(1)</script>',
  });
  assert.ok(!html.includes('<script>alert'));
});

// ---- meta description length safety net ----

test('renderStaticHtmlPage: a meta description already under 160 chars is emitted unchanged', () => {
  const { html } = renderStaticHtmlPage({
    content: { ...SAMPLE_CONTENT, meta: { title: 'x', description: 'A short, real description under the limit.' } },
    entry: { keyword: 'x' },
  });
  assert.match(html, /<meta name="description" content="A short, real description under the limit\." \/>/);
});

test('renderStaticHtmlPage: a meta description over 160 chars is truncated at a word boundary with an ellipsis, never mid-word', () => {
  const longDescription =
    'This is a deliberately long meta description written to exceed the one hundred and sixty character limit that search engines actually respect for a page snippet, well past it in fact.';
  assert.ok(longDescription.length > 160, 'fixture must actually exceed 160 chars to test truncation');
  const { html } = renderStaticHtmlPage({
    content: { ...SAMPLE_CONTENT, meta: { title: 'x', description: longDescription } },
    entry: { keyword: 'x' },
  });
  const match = html.match(/<meta name="description" content="([^"]*)" \/>/);
  assert.ok(match, 'expected a meta description tag');
  const emitted = match[1];
  assert.ok(emitted.length <= 160, `emitted description must be <= 160 chars, got ${emitted.length}`);
  assert.ok(emitted.endsWith('...'), 'truncated description must end with an ellipsis');
  const beforeEllipsis = emitted.slice(0, -3);
  assert.ok(longDescription.startsWith(beforeEllipsis), 'truncated text must be a real prefix of the original, cut at a word boundary');
  assert.ok(!beforeEllipsis.endsWith(' '), 'must not leave a trailing space before the ellipsis');
});

// ---- designTokens consumption in the chrome-wrapped template (background/
// text color — the revxforge.com CTA-color investigation) ----

test('renderStaticHtmlPage: chrome mode applies designTokens.backgroundColor/bodyTextColor to .pseo-generated-content when both are present', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    siteProfile: {
      externalChrome: {
        ...EXTERNAL_CHROME,
        accentColor: '#cd3e2d',
        designTokens: { bodyTextColor: '#111111', backgroundColor: '#ffffff', headingFontFamily: null, bodyFontFamily: null, borderRadiusHint: null },
      },
    },
  });
  assert.match(html, /\.pseo-generated-content \{[^}]*background-color:\s*#ffffff/);
  assert.match(html, /\.pseo-generated-content \{[^}]*color:\s*#111111/);
});

test('renderStaticHtmlPage: chrome mode omits background-color/color entirely when designTokens has neither (never invents a value)', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    siteProfile: { externalChrome: { ...EXTERNAL_CHROME, designTokens: null } },
  });
  const rule = html.match(/\.pseo-generated-content \{[^}]*\}/)[0];
  assert.ok(!rule.includes('background-color:'), 'must not emit a background-color rule with nothing real to put in it');
  // NOTE: `color:` as a bare CSS property name would also match inside
  // unrelated declarations like `background-color:` itself, so this checks
  // specifically for a standalone `color:` declaration, not a substring hit.
  assert.ok(!/(?:^|;)\s*color:/.test(rule), 'must not emit a color rule with nothing real to put in it');
});

test('renderStaticHtmlPage: chrome mode applies designTokens.bodyFontFamily to .pseo-generated-content and headingFontFamily to the H1', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    siteProfile: {
      externalChrome: {
        ...EXTERNAL_CHROME,
        designTokens: { bodyTextColor: null, backgroundColor: null, headingFontFamily: "'Space Grotesk', sans-serif", bodyFontFamily: "'Inter', sans-serif", borderRadiusHint: null },
      },
    },
  });
  assert.match(html, /\.pseo-generated-content \{[^}]*font-family:\s*'Inter', sans-serif/);
  assert.match(html, /\.pseo-generated-content \.pseo-hero h1 \{[^}]*font-family:\s*'Space Grotesk', sans-serif/);
});

test('renderStaticHtmlPage: chrome mode buckets designTokens.borderRadiusHint onto the CTA buttons ("rounded" -> 0.75rem, "sharp" -> 4px, "pill"/null keep the existing 999px default)', () => {
  const rendered = (borderRadiusHint) =>
    renderStaticHtmlPage({
      content: SAMPLE_CONTENT,
      entry: { keyword: 'x' },
      siteProfile: { externalChrome: { ...EXTERNAL_CHROME, designTokens: { bodyTextColor: null, backgroundColor: null, headingFontFamily: null, bodyFontFamily: null, borderRadiusHint } } },
    }).html;

  assert.match(rendered('rounded'), /\.pseo-generated-content \.pseo-cta-button \{[^}]*border-radius:\s*0\.75rem/);
  assert.match(rendered('sharp'), /\.pseo-generated-content \.pseo-cta-button \{[^}]*border-radius:\s*4px/);
  assert.match(rendered('pill'), /\.pseo-generated-content \.pseo-cta-button \{[^}]*border-radius:\s*999px/);
  assert.match(rendered(null), /\.pseo-generated-content \.pseo-cta-button \{[^}]*border-radius:\s*999px/);
});

test('renderStaticHtmlPage: a detected accentColor drives both the CTA background tint and the CTA button background (the actual revxforge.com bug this closes)', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    siteProfile: { externalChrome: { ...EXTERNAL_CHROME, accentColor: '#cd3e2d', designTokens: null } },
  });
  // The CTA section background must be a real tint OF the detected accent
  // (8% alpha, toRgbaTint()'s own existing behavior) — not the neutral
  // #27272a-derived tint this exact page shipped with before this fix.
  assert.match(html, /\.pseo-generated-content \.pseo-cta \{[^}]*background:\s*rgba\(205, 62, 45, 0\.08\)/);
  assert.match(html, /\.pseo-generated-content \.pseo-cta-button \{[^}]*background:\s*#cd3e2d/);
  assert.doesNotMatch(html, /rgba\(39, 39, 42, 0\.08\)/, 'must not fall back to the neutral gray tint when a real accent color was detected');
});

// ---- end-to-end: real CSS text -> resolveFontsFromCss() (websiteSnapshot.js)
// -> renderStaticHtmlPage() — proves the font-family fix works as a full
// pipeline, not just as two independently-tested halves. Modeled on
// revxforge.com's real, confirmed stylesheet declarations
// (--font-body/--font-display), not invented. ----

const REVXFORGE_MODELED_STYLESHEET_CSS = `
:root {
  --brand-accent: #cd3e2d;
  --font-body: 'Inter', system-ui, sans-serif;
  --font-display: 'Space Grotesk', system-ui, sans-serif;
}
`;

test('end-to-end: font families extracted by resolveFontsFromCss() from a real stylesheet are correctly applied by renderStaticHtmlPage() (body font on the content region, heading font on the H1)', () => {
  const extractedFonts = resolveFontsFromCss(REVXFORGE_MODELED_STYLESHEET_CSS);
  assert.equal(extractedFonts.bodyFontFamily, "'Inter', system-ui, sans-serif");
  assert.equal(extractedFonts.headingFontFamily, "'Space Grotesk', system-ui, sans-serif");

  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    siteProfile: {
      externalChrome: {
        ...EXTERNAL_CHROME,
        designTokens: { bodyTextColor: null, backgroundColor: null, ...extractedFonts, borderRadiusHint: null },
      },
    },
  });

  assert.match(html, /\.pseo-generated-content \{[^}]*font-family:\s*'Inter', system-ui, sans-serif/);
  assert.match(html, /\.pseo-generated-content \.pseo-hero h1 \{[^}]*font-family:\s*'Space Grotesk', system-ui, sans-serif/);
});

test('end-to-end: when the source stylesheet has no font tokens at all, no font-family is emitted — the renderer\'s existing neutral fallback (inherit the browser/theme default) is preserved, never a new hardcoded font', () => {
  const extractedFonts = resolveFontsFromCss(`:root { --brand-accent: #cd3e2d; }`); // no font tokens declared
  assert.deepEqual(extractedFonts, { bodyFontFamily: null, headingFontFamily: null });

  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    siteProfile: {
      externalChrome: { ...EXTERNAL_CHROME, designTokens: { bodyTextColor: null, backgroundColor: null, ...extractedFonts, borderRadiusHint: null } },
    },
  });

  const contentRule = html.match(/\.pseo-generated-content \{[^}]*\}/)[0];
  assert.ok(!contentRule.includes('font-family:'), 'must not emit any font-family declaration when nothing was extracted — no hardcoded font introduced');
});

// ---- Form-control browser-default reset (fieldset/legend/input/select/
// textarea/button) — confirmed via real computed styles on a live page
// (revxforge.com's sales-pipeline-coverage-calculator.html): a
// contentWriter.js-generated illustrative <form>/<fieldset>/<legend>/<input>
// calculator has no class of its own, so neither this renderer's own CSS
// nor the destination site's CSS ever targeted it — it rendered with the
// raw browser default, measured as `border: 2px groove rgb(240, 240, 240)`
// on <fieldset> (not a background-color — the "gray panel" is that default
// border's own two-tone bevel). These are source-level assertions (this
// test environment has no real browser/CSS engine to compute styles against
// — the same convention every other test in this file already follows);
// the actual visual fix was independently confirmed via a real headless-
// browser computed-style check during investigation, not just inferred
// from the stylesheet text. ----

test('renderStaticHtmlPage: chrome mode resets fieldset/legend browser defaults and normalizes form-control font under .pseo-generated-content', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'best cnc machining' },
    companyName: 'Acme Corp',
    siteProfile: { externalChrome: EXTERNAL_CHROME },
  });
  assert.match(html, /\.pseo-generated-content fieldset \{[^}]*border:\s*0[^}]*margin:\s*0[^}]*padding:\s*0[^}]*min-width:\s*0[^}]*\}/);
  assert.match(html, /\.pseo-generated-content legend \{[^}]*padding:\s*0[^}]*\}/);
  assert.match(html, /\.pseo-generated-content input,\s*\.pseo-generated-content select,\s*\.pseo-generated-content textarea,\s*\.pseo-generated-content button \{[^}]*font:\s*inherit[^}]*\}/);
});

test('renderStaticHtmlPage: fallback mode (no siteProfile) resets fieldset/legend browser defaults and normalizes form-control font under .pseo-page', () => {
  const { html } = renderStaticHtmlPage({ content: SAMPLE_CONTENT, entry: { keyword: 'best cnc machining' }, companyName: 'Acme Corp' });
  assert.match(html, /\.pseo-page fieldset \{[^}]*border:\s*0[^}]*margin:\s*0[^}]*padding:\s*0[^}]*min-width:\s*0[^}]*\}/);
  assert.match(html, /\.pseo-page legend \{[^}]*padding:\s*0[^}]*\}/);
  assert.match(html, /\.pseo-page input,\s*\.pseo-page select,\s*\.pseo-page textarea,\s*\.pseo-page button \{[^}]*font:\s*inherit[^}]*\}/);
});

test('renderStaticHtmlPage: the fieldset/legend/form-control reset adds no color, border-radius, box-shadow, or background — no new visual language, only removing browser defaults', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'best cnc machining' },
    companyName: 'Acme Corp',
    siteProfile: { externalChrome: EXTERNAL_CHROME },
  });
  const fieldsetRule = html.match(/\.pseo-generated-content fieldset \{[^}]*\}/)[0];
  const legendRule = html.match(/\.pseo-generated-content legend \{[^}]*\}/)[0];
  for (const rule of [fieldsetRule, legendRule]) {
    assert.ok(!/color:|background|box-shadow|border-radius/.test(rule), `expected no decorative properties, got: ${rule}`);
  }
});

test('renderStaticHtmlPage: existing table/CTA/heading rules are undisturbed by the fieldset/form reset addition (regression spot-check, both templates)', () => {
  const chromeResult = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'best cnc machining' },
    companyName: 'Acme Corp',
    siteProfile: { externalChrome: EXTERNAL_CHROME },
  });
  const fallbackResult = renderStaticHtmlPage({ content: SAMPLE_CONTENT, entry: { keyword: 'best cnc machining' }, companyName: 'Acme Corp' });
  for (const { html } of [chromeResult, fallbackResult]) {
    assert.match(html, /table \{ width: 100%; border-collapse: collapse; margin: 1\.75rem 0; font-size: 0\.95rem; \}/);
  }
  // The site-wrapped page follows the host theme; the fallback template keeps its own light palette.
  assert.match(chromeResult.html, /thead th \{ background: color-mix\(in srgb, currentColor 5%, transparent\); font-weight: 700; \}/);
  assert.match(fallbackResult.html, /thead th \{ background: #f8fafc; font-weight: 700; \}/);
});

// ---- toRgbaTint() generic function-style color support — root cause of a
// real bug confirmed on two live sites (revxforge.com, quickhowl.com,
// quickicp.com): toRgbaTint() only ever recognized hex/plain-rgb() and
// returned anything else (oklch(), hsl(), etc.) COMPLETELY UNCHANGED — so
// the CTA card ended up the exact same full-strength color as the button
// sitting on top of it, instead of a light tint, leaving the two visually
// indistinguishable. toRgbaTint() itself isn't exported, so every test here
// goes through renderStaticHtmlPage()'s actual emitted CSS, same convention
// as the existing accentColor/CTA test above. ----

function ctaCardBackground(html) {
  return html.match(/\.pseo-generated-content \.pseo-cta \{[^}]*background:\s*([^;]+);/)?.[1]?.trim();
}
function ctaButtonBackground(html) {
  return html.match(/\.pseo-generated-content \.pseo-cta-button \{[^}]*background:\s*([^;]+);/)?.[1]?.trim();
}

test('toRgbaTint() via renderStaticHtmlPage: oklch() accentColor produces a genuinely DISTINCT tinted card background, not the same full-strength value as the button', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    siteProfile: { externalChrome: { ...EXTERNAL_CHROME, accentColor: 'oklch(54.8% .223 262.9)', designTokens: null } },
  });
  const cardBg = ctaCardBackground(html);
  const buttonBg = ctaButtonBackground(html);
  assert.equal(cardBg, 'oklch(54.8% .223 262.9 / 0.08)');
  assert.equal(buttonBg, 'oklch(54.8% .223 262.9)');
  assert.notEqual(cardBg, buttonBg, 'card and button must be visually distinct — the whole point of this fix');
});

test('toRgbaTint() via renderStaticHtmlPage: hsl()/hsla() both produce a valid light tint', () => {
  const hslResult = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    siteProfile: { externalChrome: { ...EXTERNAL_CHROME, accentColor: 'hsl(220, 80%, 50%)', designTokens: null } },
  });
  assert.equal(ctaCardBackground(hslResult.html), 'hsl(220, 80%, 50%, 0.08)');

  const hslaResult = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    siteProfile: { externalChrome: { ...EXTERNAL_CHROME, accentColor: 'hsla(220, 80%, 50%, 0.9)', designTokens: null } },
  });
  // The color's own pre-existing alpha (0.9) must be REPLACED by the tint
  // alpha (0.08), never left in place — otherwise the card would render as
  // nearly opaque, defeating the entire point of a "light tint."
  assert.equal(ctaCardBackground(hslaResult.html), 'hsla(220, 80%, 50%, 0.08)');
});

test('toRgbaTint() via renderStaticHtmlPage: legacy rgb()/rgba() behavior is completely unchanged by this fix', () => {
  const rgbResult = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    siteProfile: { externalChrome: { ...EXTERNAL_CHROME, accentColor: 'rgb(205, 62, 45)', designTokens: null } },
  });
  assert.equal(ctaCardBackground(rgbResult.html), 'rgba(205, 62, 45, 0.08)');
  assert.equal(ctaButtonBackground(rgbResult.html), 'rgb(205, 62, 45)');

  const rgbaResult = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    siteProfile: { externalChrome: { ...EXTERNAL_CHROME, accentColor: 'rgba(205, 62, 45, 0.9)', designTokens: null } },
  });
  assert.equal(ctaCardBackground(rgbaResult.html), 'rgba(205, 62, 45, 0.08)');
});

test('toRgbaTint() via renderStaticHtmlPage: existing hex behavior is completely unchanged by this fix (regression, matches the pre-existing revxforge.com test above)', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    siteProfile: { externalChrome: { ...EXTERNAL_CHROME, accentColor: '#cd3e2d', designTokens: null } },
  });
  assert.equal(ctaCardBackground(html), 'rgba(205, 62, 45, 0.08)');
  assert.equal(ctaButtonBackground(html), '#cd3e2d');
});

test('toRgbaTint() via renderStaticHtmlPage: an oklch() color that already carries its own alpha is never malformed (no double slash, no duplicate alpha) — the existing alpha is cleanly replaced', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    siteProfile: { externalChrome: { ...EXTERNAL_CHROME, accentColor: 'oklch(50% .19 258 / 0.6)', designTokens: null } },
  });
  const cardBg = ctaCardBackground(html);
  assert.equal(cardBg, 'oklch(50% .19 258 / 0.08)');
  assert.equal((cardBg.match(/\//g) || []).length, 1, 'must contain exactly one slash — never two alpha components');
});

test('toRgbaTint() via renderStaticHtmlPage: quickhowl.com/quickicp.com-modeled real --primary value produces a light CTA card while the button stays fully solid — the exact visual combination requested (light card, solid distinct button, white button text)', () => {
  const { html } = renderStaticHtmlPage({
    content: SAMPLE_CONTENT,
    entry: { keyword: 'x' },
    siteProfile: { externalChrome: { ...EXTERNAL_CHROME, accentColor: 'oklch(54.8% .223 262.9)', designTokens: null } },
  });
  assert.match(html, /\.pseo-generated-content \.pseo-cta \{[^}]*background:\s*oklch\(54\.8% \.223 262\.9 \/ 0\.08\)/, 'card must be a light 8% tint');
  assert.match(html, /\.pseo-generated-content \.pseo-cta-button \{[^}]*background:\s*oklch\(54\.8% \.223 262\.9\);\s*color:\s*#fff/, 'button must stay the full-strength solid color, with white text, unchanged');
});

// quickhowl.com (a dark site) showed the sidebar TOC as a white #fff box with
// the site's light inherited text on it, unreadable. Site-wrapped pages must
// not paint fixed light-theme fills or greys; panels and lines are mixed from
// the inherited text colour so they follow dark, light and toggled themes.
test('renderStaticHtmlPage: site-wrapped page has no fixed light-theme fills (dark-site TOC regression)', () => {
  const { html } = renderStaticHtmlPage({
    content: { ...SAMPLE_CONTENT, presentation: { toc: 'left', cta: 'below-toc' } },
    entry: { keyword: 'best cnc machining' },
    companyName: 'Acme Corp',
    siteProfile: { externalChrome: EXTERNAL_CHROME },
  });
  assert.match(html, /pseo-toc-nav/);
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  for (const fixed of ['#fff;', '#fff}', '#fff ', '#f9fafb', '#f8fafc', '#e5e7eb', '#e2e8f0', '#6b7280']) {
    const at = css.indexOf(fixed);
    const ok = at === -1 || /color:\s*$/.test(css.slice(Math.max(0, at - 12), at));
    assert.ok(ok, `found fixed colour ${fixed} in site-wrapped CSS: ${css.slice(Math.max(0, at - 80), at + 20)}`);
  }
  assert.match(css, /\.pseo-toc-nav\{[^}]*background:transparent;[^}]*color:inherit\}/);
});
