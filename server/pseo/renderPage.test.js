import test from 'node:test';
import assert from 'node:assert/strict';
import { renderPageTsx } from './renderPage.js';

// No test file existed for this module before this pass. These tests pin
// down the SEO-manager-driven pipeline fix: no separately-styled
// answer-first lead block, exactly one <h1>, and bold (<strong>) FAQ
// question markup — plus that the pre-existing FAQ-heading dedup filter
// still works.

const ENTRY = { keyword: 'how-should-manufacturers-identify-growth-gaps', page_type: 'blog' };

function buildContent(overrides = {}) {
  return {
    meta: { title: 'How Should Manufacturers Identify Growth Gaps in Sales?', description: 'A guide.' },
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

test('renders the answer-first paragraph with no separate lead styling class', () => {
  const { tsxSource } = renderPageTsx({ content: buildContent(), blueprint: {}, siteProfile: {}, entry: ENTRY, slug: ENTRY.keyword });
  assert.ok(!tsxSource.includes('pseo-lead'), 'the generated page must not contain any pseo-lead class or styling hook');
  assert.ok(tsxSource.includes('Manufacturers should identify sales growth gaps'), 'the answer-first text itself must still render');
});

test('renders exactly one <h1> even if a stray h1-level entry survives into content.sections', () => {
  const content = buildContent({
    sections: [
      { heading: 'How Should Manufacturers Identify Growth Gaps in Sales?', level: 'h1', bodyHtml: '<p>Should never become a second h1.</p>' },
      { heading: 'What Is the Five-Gap Framework?', level: 'h2', bodyHtml: '<p>Body text.</p>' },
    ],
  });
  const { tsxSource } = renderPageTsx({ content, blueprint: {}, siteProfile: {}, entry: ENTRY, slug: ENTRY.keyword });
  const h1Count = (tsxSource.match(/<h1[\s>]/g) || []).length;
  assert.equal(h1Count, 1, `expected exactly one <h1>, found ${h1Count}`);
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

test('page structure order: H1, then answer-first, then H2 sections, then FAQ, then CTA', () => {
  const { tsxSource } = renderPageTsx({ content: buildContent(), blueprint: {}, siteProfile: {}, entry: ENTRY, slug: ENTRY.keyword });
  const h1Idx = tsxSource.indexOf('<h1');
  const answerIdx = tsxSource.indexOf('Manufacturers should identify sales growth gaps');
  const sectionIdx = tsxSource.indexOf('What Is the Five-Gap Framework?');
  const faqIdx = tsxSource.indexOf('Frequently Asked Questions');
  const ctaIdx = tsxSource.indexOf('Ready to grow?');
  assert.ok(h1Idx < answerIdx, 'H1 must come before the answer-first paragraph');
  assert.ok(answerIdx < sectionIdx, 'answer-first paragraph must come before the H2 sections');
  assert.ok(sectionIdx < faqIdx, 'H2 sections must come before the FAQ section');
  assert.ok(faqIdx < ctaIdx, 'FAQ section must come before the CTA');
});
