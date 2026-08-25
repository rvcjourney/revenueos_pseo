import test from 'node:test';
import assert from 'node:assert/strict';
import { renderFaqHtml, renderContentBodyHtml, renderStaticHtmlPage, slugifyForFile } from './staticPageRenderer.js';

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
  assert.ok(html.includes('Lead paragraph text here'));
  assert.ok(html.includes('Section body text'));
  assert.ok(html.includes('How fast is delivery?'));
  assert.ok(html.includes('Get a quote'));
});

test('renderContentBodyHtml applies a real, scoped font-size to body paragraphs (Issue 1 fix)', () => {
  const html = renderContentBodyHtml(SAMPLE_CONTENT);
  // At least one styled <p> per real content area (section body, FAQ
  // answer, CTA body) — this is what actually overrides a destination
  // WordPress theme's own paragraph styling, confirmed necessary via live
  // testing (staticPageRenderer.js's own module comment). The lead's own
  // outer <p class="pseo-lead"> wrapper is deliberately excluded from this
  // count: content.answerFirst already arrives as its own <p>...</p> string
  // (contentWriter.js's own contract), so wrapping it in another <p> nests
  // two <p> tags — a pre-existing, harmless quirk (browsers auto-close the
  // outer one) — and only the INNER, visible paragraph is what actually
  // needs (and gets) the font-size.
  const styledPTags = html.match(/<p[^>]*font-size\s*:\s*1\.125rem[^>]*>/g) || [];
  assert.ok(styledPTags.length >= 3, `expected at least 3 styled <p> tags (section/FAQ/CTA), found ${styledPTags.length}`);

  // The lead's own inner, visible paragraph (from content.answerFirst) must
  // still end up styled despite the nesting.
  assert.ok(/<p[^>]*font-size\s*:\s*1\.125rem[^>]*>Lead paragraph text here/.test(html), 'the lead\'s visible inner paragraph must be styled');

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
  assert.ok(result.html.includes('Lead paragraph text here'));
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

test('renderStaticHtmlPage: the answer-first paragraph carries no distinguishing "lead" class', () => {
  const { html } = renderStaticHtmlPage({ content: SAMPLE_CONTENT, entry: { keyword: 'best cnc machining' } });
  assert.ok(!/class="lead"/.test(html));
  assert.ok(!html.includes('pseo-lead'));
  assert.ok(html.includes('Lead paragraph text here'), 'the text itself must still render, just unstyled');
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
