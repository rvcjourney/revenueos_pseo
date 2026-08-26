import test from 'node:test';
import assert from 'node:assert/strict';
import { renderPageTsx } from './renderPage.js';

// No test file existed for this module before this pass. These tests pin
// down the SEO-manager-driven pipeline fixes: no separately-styled
// answer-first lead block, exactly one <h1> which is ALWAYS the primary
// keyword/topic (never an AI-invented question), and bold (<strong>) FAQ
// question markup — plus that the pre-existing FAQ-heading dedup filter
// still works. entry.keyword is natural language with spaces (the real
// shape planning produces — the URL slug is derived FROM this, not the other
// way around), matching the SEO manager's own example exactly.

const ENTRY = { keyword: 'how to identify growth gaps in a manufacturing business', page_type: 'blog' };

function buildContent(overrides = {}) {
  return {
    // Deliberately DIFFERENT from entry.keyword — proves the H1 comes from
    // entry.keyword, not this AI-generated field, which real generations
    // have been confirmed to drift into an unrelated H2-style question.
    meta: { title: 'What does a manufacturing growth gap look like?', description: 'A guide.' },
    answerFirst: '<p>Manufacturers should identify sales growth gaps by measuring where performance first falls below target.</p>',
    sections: [
      { heading: 'What Is the Five-Gap Framework?', level: 'h2', bodyHtml: '<p>Body text.</p>' },
      { heading: 'How to Measure Each Gap', level: 'h2', bodyHtml: '<p>More body text.</p>' },
    ],
    faq: [
      { question: 'What is the fastest way to find a sales gap?', answerHtml: '<p>Start with conversion data.</p>' },
      { question: 'How often should this be reviewed?', answerHtml: '<p>Quarterly, at minimum.</p>' },
    ],
    cta: { headline: 'Ready to grow?', bodyHtml: '<p>Talk to us.</p>', primaryActionPath: '/contact' },
    wordCountEstimate: 500,
    ...overrides,
  };
}

test('never renders content.answerFirst, even if an older saved entry still has one — no starting paragraph between H1 and the first H2', () => {
  const { tsxSource } = renderPageTsx({ content: buildContent(), blueprint: {}, siteProfile: {}, entry: ENTRY, slug: ENTRY.keyword });
  assert.ok(!tsxSource.includes('pseo-lead'), 'the generated page must not contain any pseo-lead class or styling hook');
  assert.ok(!tsxSource.includes('Manufacturers should identify sales growth gaps'), 'answerFirst text must never render, per explicit client direction');
});

test('renders exactly one <h1> even if a stray h1-level entry survives into content.sections', () => {
  const content = buildContent({
    sections: [
      { heading: 'A Stray H1-Level Entry', level: 'h1', bodyHtml: '<p>Should never become a second h1.</p>' },
      { heading: 'What Is the Five-Gap Framework?', level: 'h2', bodyHtml: '<p>Body text.</p>' },
    ],
  });
  const { tsxSource } = renderPageTsx({ content, blueprint: {}, siteProfile: {}, entry: ENTRY, slug: ENTRY.keyword });
  const h1Count = (tsxSource.match(/<h1[\s>]/g) || []).length;
  assert.equal(h1Count, 1, `expected exactly one <h1>, found ${h1Count}`);
});

test('H1 is the title-cased primary keyword/topic, never the AI-generated meta title — SEO manager\'s exact example', () => {
  const { tsxSource } = renderPageTsx({ content: buildContent(), blueprint: {}, siteProfile: {}, entry: ENTRY, slug: ENTRY.keyword });
  assert.match(tsxSource, /<h1>\{"How to Identify Growth Gaps in a Manufacturing Business"\}<\/h1>/);
  // content.meta.title legitimately still reaches the <title>/Helmet tag
  // (that's a separate, still-AI-written SEO concern) — the requirement is
  // only that it's never the <h1> content.
  assert.ok(!/<h1>\{"What does a manufacturing growth gap look like\?"\}/.test(tsxSource), 'the AI-generated meta.title must never become the H1');
});

test('changing the keyword changes the H1 accordingly (generic, not hardcoded to one example)', () => {
  const otherEntry = { keyword: 'what is the best crm software for real estate companies', page_type: 'blog' };
  const { tsxSource } = renderPageTsx({ content: buildContent(), blueprint: {}, siteProfile: {}, entry: otherEntry, slug: otherEntry.keyword });
  assert.match(tsxSource, /<h1>\{"What Is the Best Crm Software for Real Estate Companies"\}<\/h1>/);
});

test('H1 preserves an all-caps acronym from entry.keyword (Bug #2 fix — confirmed production regression: "AI company search" rendered H1 "Ai Company Search")', () => {
  const acronymEntry = { keyword: 'AI company search', page_type: 'blog' };
  const { tsxSource } = renderPageTsx({ content: buildContent(), blueprint: {}, siteProfile: {}, entry: acronymEntry, slug: acronymEntry.keyword });
  assert.match(tsxSource, /<h1>\{"AI Company Search"\}<\/h1>/);
  assert.ok(!/<h1>\{"Ai Company Search"\}<\/h1>/.test(tsxSource));
});

test('FAQ questions are wrapped in semantic <strong> markup', () => {
  const { tsxSource } = renderPageTsx({ content: buildContent(), blueprint: {}, siteProfile: {}, entry: ENTRY, slug: ENTRY.keyword });
  assert.match(tsxSource, /<summary><strong>\{"What is the fastest way to find a sales gap\?"\}<\/strong><\/summary>/);
});

test('renders exactly one FAQ section even if a duplicate FAQ heading survives into content.sections', () => {
  const content = buildContent({
    sections: [
      { heading: 'What Is the Five-Gap Framework?', level: 'h2', bodyHtml: '<p>Body text.</p>' },
      { heading: 'Frequently Asked Questions About Growth Gaps', level: 'h2', bodyHtml: '<p>This should be dropped.</p>' },
    ],
  });
  const { tsxSource } = renderPageTsx({ content, blueprint: {}, siteProfile: {}, entry: ENTRY, slug: ENTRY.keyword });
  // The real content.faq section's own heading legitimately appears twice
  // (an aria-label mirroring the visible <h2> text — normal accessibility
  // practice, not the bug) — so the actual assertion is that the DUPLICATE
  // section's own distinguishing text never appears at all, and only one
  // real <h2>"Frequently Asked Questions"</h2> heading exists.
  const h2FaqHeadingCount = (tsxSource.match(/<h2>\{"Frequently Asked Questions"\}<\/h2>/g) || []).length;
  assert.equal(h2FaqHeadingCount, 1, `expected exactly one FAQ <h2>, found ${h2FaqHeadingCount}`);
  assert.ok(!tsxSource.includes('Frequently Asked Questions About Growth Gaps'), 'the duplicate section heading must be dropped');
  assert.ok(!tsxSource.includes('This should be dropped'));
});

test('page structure order: H1, straight into H2 sections (no paragraph in between), then FAQ, then CTA', () => {
  const { tsxSource } = renderPageTsx({ content: buildContent(), blueprint: {}, siteProfile: {}, entry: ENTRY, slug: ENTRY.keyword });
  const h1Idx = tsxSource.indexOf('<h1');
  const sectionIdx = tsxSource.indexOf('What Is the Five-Gap Framework?');
  const faqIdx = tsxSource.indexOf('Frequently Asked Questions');
  const ctaIdx = tsxSource.indexOf('Ready to grow?');
  assert.ok(h1Idx < sectionIdx, 'H1 must come before the H2 sections');
  assert.ok(sectionIdx < faqIdx, 'H2 sections must come before the FAQ section');
  assert.ok(faqIdx < ctaIdx, 'FAQ section must come before the CTA');
});
