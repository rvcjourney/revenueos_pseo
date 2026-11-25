import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePage, DEFAULT_VALIDATION_THRESHOLD } from './seoValidation.js';
import { writePageContent } from './contentWriter.js';

// The writer's real placeholder, exactly as contentWriter.js writes it.
const failed = (what) => `<p><em>[Content generation failed for ${what}: OpenAI request failed: Connection error. — please regenerate.]</em></p>`;
const good = (topic) =>
  `<p>${topic} matters for Indian B2B teams because buyers compare several suppliers before they ever speak to sales. A clear offer, a focused audience and fast follow-up decide which inquiries turn into real conversations.</p><ul><li>Define the buyer and the problem.</li><li>Match each channel to buyer intent.</li><li>Measure qualified meetings, not just form fills.</li></ul><p>Teams that review these steps every month spend less on channels that do not convert.</p>`;

const ENTRY = { id: 'e1', keyword: 'b2b lead generation india', page_type: 'guide' };
const BLUEPRINT = { pageType: 'guide', primaryKeyword: 'b2b lead generation india', metaTitle: 'B2B Lead Generation in India: A Practical Guide', secondaryKeywords: [] };
const HEADINGS = ['Build a lead-generation system', 'Choose channels by buyer intent', 'Capture existing demand', 'Create demand with outreach', 'Qualify and route leads', 'Measure what matters', 'Plan the first 90 days'];

// Reproduces the real test page: 7 sections, 5 of them failed placeholders.
function pageWithFailures(failedIdx) {
  return {
    meta: { title: 'B2B Lead Generation in India: A Practical Guide', description: 'How Indian B2B firms generate qualified leads: channels, qualification and measurement.', primaryKeyword: 'b2b lead generation india' },
    answerFirst: null,
    sections: HEADINGS.map((heading, i) => ({ heading, level: 'h2', bodyHtml: failedIdx.includes(i) ? failed('this section') : good(heading) })),
    faq: [{ question: 'Which channel is best for B2B lead generation in India?', answerHtml: '<p>It depends on buyer intent and deal size.</p>' }],
    conclusion: { headline: 'Conclusion', bodyHtml: '<p>Focus on buyer intent and fast follow-up.</p>' },
    cta: { headline: 'Plan your lead generation', bodyHtml: '<p>Talk to us.</p>', primaryActionPath: '/contact' },
  };
}

function validate(content) {
  return validatePage({ content, blueprint: BLUEPRINT, siteProfile: {}, entry: ENTRY, companyDataText: 'Acme Leads helps Indian B2B firms.', existingPublishedPages: [] });
}
const placeholderErrors = (v) => v.errors.filter((e) => /failed-generation placeholder/.test(e));

test('regression: 5 of 7 sections failed but the score is still high — the page must now FAIL', () => {
  const v = validate(pageWithFailures([1, 2, 3, 4, 5]));
  assert.ok(v.score >= DEFAULT_VALIDATION_THRESHOLD, `score ${v.score} alone would have passed (the original bug)`);
  assert.equal(v.valid, false);
  assert.deepEqual(placeholderErrors(v), ['5 section(s)/piece(s) contain a failed-generation placeholder ("[Content generation failed ...]") instead of content']);
});

test('a single failed section, or a failed conclusion, also fails the page; a clean page does not', () => {
  assert.equal(placeholderErrors(validate(pageWithFailures([3]))).length, 1);
  const badConclusion = { ...pageWithFailures([]), conclusion: { headline: 'Conclusion', bodyHtml: failed('the conclusion') } };
  assert.equal(validate(badConclusion).valid, false);
  assert.deepEqual(placeholderErrors(validate(pageWithFailures([]))), []);
});

test('the legacy "[...failed...]" marker is still caught', () => {
  const legacy = pageWithFailures([]);
  legacy.sections[0].bodyHtml = '<p>[...failed...]</p>';
  assert.equal(placeholderErrors(validate(legacy)).length, 1);
});

// ---- writer: fail fast when the AI provider is down ----

const WRITER_BLUEPRINT = {
  ...BLUEPRINT,
  outline: HEADINGS.map((heading) => ({ heading, level: 'h2', purpose: 'p', keyPoints: ['k'] })),
  faq: [{ question: 'Q1?' }, { question: 'Q2?' }],
};

test('writer: two pieces failing in a row stops the page early (no grinding through every call)', async () => {
  let calls = 0;
  const generateTextImpl = async () => {
    calls++;
    throw new Error('OpenAI request failed: Connection error.');
  };
  await assert.rejects(
    writePageContent({ blueprint: WRITER_BLUEPRINT, companyData: 'Acme', siteProfile: {}, aiConfig: { generateTextImpl } }),
    /Content generation stopped: 2 pieces in a row failed \(last: section "Choose channels by buyer intent" — OpenAI request failed: Connection error\.\)/
  );
  assert.equal(calls, 4, '2 sections x (1 try + 1 retry), then stop — not 7 sections + 2 FAQs + conclusion');
});

test('writer: one isolated failure still degrades to a placeholder and the page continues', async () => {
  let calls = 0;
  const generateTextImpl = async () => {
    calls++;
    if (calls <= 2) throw new Error('OpenAI request failed: Connection error.'); // section 1 + its retry
    return '<p>ok</p>';
  };
  const content = await writePageContent({ blueprint: WRITER_BLUEPRINT, companyData: 'Acme', siteProfile: {}, aiConfig: { generateTextImpl } });
  assert.match(content.sections[0].bodyHtml, /\[Content generation failed for this section/);
  assert.equal(content.sections.length, 7);
  assert.equal(validate(content).valid, false, 'and validation then refuses to publish it');
});
