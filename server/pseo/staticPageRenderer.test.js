import test from 'node:test';
import assert from 'node:assert/strict';
import { renderFaqHtml, renderContentBodyHtml, renderStaticHtmlPage, slugifyForFile, toTitleCase } from './staticPageRenderer.js';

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
  assert.match(html, /class="pseo-generated-content"/);
  assert.ok(!html.includes('class="pseo-page"'));
  // H1 is still the deterministic title-cased keyword, unaffected by chrome mode.
  assert.match(html, /<h1>AI Company Search<\/h1>/);
  // The site's own header/footer styling is never overridden — no
  // :root/body-level color/background rules in chrome mode.
  assert.ok(!html.includes(':root { color-scheme: light; }'));
  assert.ok(!html.includes('background: #ffffff'));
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
