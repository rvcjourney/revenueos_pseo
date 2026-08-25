import test from 'node:test';
import assert from 'node:assert/strict';
import { filterOutlineSections } from './contentWriter.js';

// filterOutlineSections() is the actual fix for a real production bug: a
// live WordPress page shipped with TWO "Frequently Asked Questions"
// headings, because pagePlanner.js's blueprint occasionally put an
// FAQ-shaped entry into `outline` (written as a normal body section) IN
// ADDITION to the dedicated `faq` array (written separately, see
// writePageContent()). This is the generation-time fix: the FAQ-shaped (or
// stray H1-level) entry is dropped BEFORE any AI call writes it, so neither
// renderer (renderPage.js, staticPageRenderer.js) ever sees it, regardless
// of whether either renderer remembers its own defensive filter.

test('drops an outline entry whose heading matches "Frequently Asked Questions"', () => {
  const outline = [
    { heading: 'Overview', level: 'h2' },
    { heading: 'Frequently Asked Questions', level: 'h2' },
    { heading: 'Pricing', level: 'h2' },
  ];
  const result = filterOutlineSections(outline);
  assert.equal(result.length, 2);
  assert.ok(!result.some((s) => /frequently asked questions/i.test(s.heading)));
});

test('drops a variant FAQ heading — "Frequently Asked Questions About X"', () => {
  const outline = [
    { heading: 'Overview', level: 'h2' },
    { heading: 'Frequently Asked Questions About Manufacturing Sales Gaps', level: 'h2' },
  ];
  const result = filterOutlineSections(outline);
  assert.equal(result.length, 1);
  assert.equal(result[0].heading, 'Overview');
});

test('drops bare "FAQ" / "FAQs" headings', () => {
  const outline = [
    { heading: 'FAQ', level: 'h2' },
    { heading: 'FAQs', level: 'h2' },
    { heading: 'Real Section', level: 'h2' },
  ];
  const result = filterOutlineSections(outline);
  assert.equal(result.length, 1);
  assert.equal(result[0].heading, 'Real Section');
});

test('drops an h1-level outline entry — the page H1 is metaTitle, never a body section', () => {
  const outline = [
    { heading: 'How to Identify Growth Gaps', level: 'h1' },
    { heading: 'The Five-Gap Framework', level: 'h2' },
  ];
  const result = filterOutlineSections(outline);
  assert.equal(result.length, 1);
  assert.equal(result[0].level, 'h2');
});

test('never drops a normal, unrelated H2/H3 section', () => {
  const outline = [
    { heading: 'What Is the Five-Gap Framework?', level: 'h2' },
    { heading: 'How to Measure Each Gap', level: 'h2' },
    { heading: 'A Sub-Point', level: 'h3' },
  ];
  const result = filterOutlineSections(outline);
  assert.equal(result.length, 3);
});

test('a heading that merely mentions FAQs in passing (not the section itself) is not dropped', () => {
  // The regex is anchored to the WHOLE heading for the bare "faqs?" form
  // (^faqs?$) — a heading that only CONTAINS the word "faq" as part of a
  // longer, real heading must survive. "Frequently asked questions" as a
  // substring anywhere is still treated as an FAQ section on purpose (that
  // phrase essentially never appears in a real section heading for any
  // other reason).
  const outline = [{ heading: 'FAQ-Driven Product Design Process', level: 'h2' }];
  const result = filterOutlineSections(outline);
  assert.equal(result.length, 1);
});

test('handles a missing/empty/malformed outline gracefully — never throws', () => {
  assert.deepEqual(filterOutlineSections(undefined), []);
  assert.deepEqual(filterOutlineSections(null), []);
  assert.deepEqual(filterOutlineSections([]), []);
  assert.doesNotThrow(() => filterOutlineSections('not an array'));
});
