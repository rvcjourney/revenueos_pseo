import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePreviousPage, buildRegenerationRevisionNotes } from './regenerateAnalysis.js';

const ENTRY = { id: 'entry-1', keyword: 'best cnc machining services', page_type: 'guide' };

function buildContent(overrides = {}) {
  return {
    meta: { title: 'Best CNC Machining Services', description: 'A guide to CNC machining.' },
    sections: [
      { heading: 'Why Choose Our CNC Machining Services', level: 'h2', bodyHtml: '<p>Real content about CNC machining and precision manufacturing capabilities.</p>' },
      { heading: 'Materials and Capabilities', level: 'h2', bodyHtml: '<p>We work with aluminum, steel, and titanium for precision parts.</p>' },
    ],
    faq: [{ question: 'How fast is delivery?', answerHtml: '<p>Usually within a week for standard orders.</p>' }],
    cta: { headline: 'Get a Quote', bodyHtml: '<p>Contact us today.</p>' },
    wordCountEstimate: 850,
    ...overrides,
  };
}

// ---- analyzePreviousPage() ----

test('analyzePreviousPage: an entry with no previous content has nothing to analyze', () => {
  const result = analyzePreviousPage({ entry: { ...ENTRY, generated_content: null }, project: {} });
  assert.equal(result.structuralSummary, null);
  assert.deepEqual(result.automaticNotes, []);
});

test('analyzePreviousPage: builds a compact structural summary — headings/FAQ/CTA only, never full section bodies', () => {
  const entry = { ...ENTRY, generated_content: buildContent(), page_blueprint: { primaryKeyword: 'cnc machining' } };
  const result = analyzePreviousPage({ entry, project: {}, siteProfile: {}, companyDataText: '', existingPublishedPages: [] });

  assert.ok(result.structuralSummary);
  assert.equal(result.structuralSummary.previousTitle, 'Best CNC Machining Services');
  assert.equal(result.structuralSummary.previousH1, ENTRY.keyword); // derived from entry.keyword, not content.meta.title
  assert.deepEqual(result.structuralSummary.sectionHeadings, ['Why Choose Our CNC Machining Services', 'Materials and Capabilities']);
  assert.deepEqual(result.structuralSummary.faqQuestions, ['How fast is delivery?']);
  assert.equal(result.structuralSummary.ctaHeadline, 'Get a Quote');
  // The structural summary itself never carries full bodyHtml text.
  assert.equal(Object.prototype.hasOwnProperty.call(result.structuralSummary, 'sectionBodies'), false);
});

test('analyzePreviousPage: blank feedback still produces real automatic notes (the feature\'s own critical requirement) — never an empty seed', () => {
  // Thin content (short FAQ answer, only 2 sections) should trigger real
  // seoValidation.js issues, reused here as automatic notes.
  const thinContent = buildContent({
    faq: [{ question: 'Fast?', answerHtml: '<p>Yes.</p>' }], // under 15 words -> validateSeo() flags this
  });
  const entry = { ...ENTRY, generated_content: thinContent, page_blueprint: { primaryKeyword: 'cnc machining' } };
  const result = analyzePreviousPage({ entry, project: {}, siteProfile: {}, companyDataText: '', existingPublishedPages: [] });

  assert.ok(result.automaticNotes.length > 0);
  // The standing "this is a regeneration, don't just reproduce it" note is
  // always first when there IS previous content.
  assert.match(result.automaticNotes[0], /REGENERATED/);
});

test('analyzePreviousPage: a broken validator never blocks the analysis (advisory-on-crash, matches publishEntry.js\'s own convention)', () => {
  // blueprint/content shaped to be maximally malformed shouldn't throw out
  // of analyzePreviousPage() even if validatePage() internally has trouble.
  const entry = { ...ENTRY, generated_content: { sections: 'not-an-array', faq: null }, page_blueprint: null };
  assert.doesNotThrow(() => {
    analyzePreviousPage({ entry, project: {}, siteProfile: {}, companyDataText: '', existingPublishedPages: [] });
  });
});

// ---- buildRegenerationRevisionNotes() ----

test('buildRegenerationRevisionNotes: blank feedback -> automatic notes only, unchanged', () => {
  const notes = buildRegenerationRevisionNotes({ automaticNotes: ['issue A', 'issue B'], feedback: '' });
  assert.deepEqual(notes, ['issue A', 'issue B']);
});

test('buildRegenerationRevisionNotes: whitespace-only feedback is treated as blank', () => {
  const notes = buildRegenerationRevisionNotes({ automaticNotes: ['issue A'], feedback: '   \n  ' });
  assert.deepEqual(notes, ['issue A']);
});

test('buildRegenerationRevisionNotes: provided feedback is ADDED to automatic notes, never replaces them', () => {
  const notes = buildRegenerationRevisionNotes({ automaticNotes: ['issue A', 'issue B'], feedback: 'Make the CTA more direct' });
  assert.equal(notes.length, 3);
  assert.deepEqual(notes.slice(0, 2), ['issue A', 'issue B']);
  assert.match(notes[2], /Make the CTA more direct/);
});

test('buildRegenerationRevisionNotes: feedback alone (no automatic notes) still comes through', () => {
  const notes = buildRegenerationRevisionNotes({ automaticNotes: [], feedback: 'Focus more on pricing' });
  assert.equal(notes.length, 1);
  assert.match(notes[0], /Focus more on pricing/);
});

test('buildRegenerationRevisionNotes: non-string feedback (null/undefined) is treated as blank, never throws', () => {
  assert.deepEqual(buildRegenerationRevisionNotes({ automaticNotes: ['a'], feedback: null }), ['a']);
  assert.deepEqual(buildRegenerationRevisionNotes({ automaticNotes: ['a'], feedback: undefined }), ['a']);
});
