import test from 'node:test';
import assert from 'node:assert/strict';
import { removeClaimSentences, fixMetaTitle, autoFixContent } from './contentAutoFix.js';
import { validatePage } from './seoValidation.js';
import { allowedNumbers, numbersRule, writePageContent } from './contentWriter.js';

// ---- the writer is told which figures it may use ----

test('allowed numbers: verified stats (as shown on the page) + figures in the company data', () => {
  const company = 'Acme has served 500 clients since 2012 and grew 30% last year. <b>Over 10 years</b> of experience.';
  const stats = [{ value: '6.5 crore', displayValue: '65 million', label: 'MSMEs' }];
  assert.deepEqual(allowedNumbers(company, stats), ['65 million', '30%', 'since 2012', '10 years', '500 clients']);
  assert.match(numbersRule(company, stats), /^The only figures you may use are these, exactly as written: 65 million; 30%; since 2012; 10 years; 500 clients\. Do not invent, estimate or round any other amount, price, percentage, count or number of years \(no made-up examples like "₹50 million" or "\$18"\)/);
  assert.match(numbersRule('No figures here.', []), /^There are no figures you may use\. Do not invent/);
});

test('every writer prompt carries the figures rule', async () => {
  const prompts = [];
  const blueprint = { pageType: 'guide', primaryKeyword: 'b2b leads', metaTitle: 'B2B Leads', outline: [{ heading: 'A', level: 'h2', purpose: 'p', keyPoints: ['k'] }], faq: [{ question: 'Q?', answerOutline: 'a' }] };
  await writePageContent({ blueprint, companyData: 'Acme grew 30% last year.', siteProfile: {}, aiConfig: { generateTextImpl: async ({ prompt }) => (prompts.push(prompt), '<p>ok</p>') } });
  assert.ok(prompts.length >= 3, 'section, FAQ answer, conclusion');
  for (const p of prompts) assert.match(p, /The only figures you may use are these, exactly as written: 30%\. Do not invent/);
});

// ---- unsupported figures: only those sentences are removed ----

test('removes just the sentences / list items / table rows with the unsupported figure, keeping markup', () => {
  const html =
    '<p>Indian MSMEs grow fast. A typical campaign costs <strong>₹50 million</strong> per year. Plan carefully.</p>' +
    '<ul><li>Costs start at $18 per lead.</li><li>Keep it simple.</li></ul>' +
    '<table><thead><tr><th>Tier</th><th>Price</th></tr></thead><tbody><tr><td>Basic</td><td>$18</td></tr><tr><td>Pro</td><td>Custom</td></tr></tbody></table>';
  const { html: out, removed } = removeClaimSentences(html, ['₹50 million', '$18']);
  assert.equal(out, '<p>Indian MSMEs grow fast. Plan carefully.</p><ul><li>Keep it simple.</li></ul><table><thead><tr><th>Tier</th><th>Price</th></tr></thead><tbody><tr><td>Pro</td><td>Custom</td></tr></tbody></table>');
  assert.equal(removed.length, 3);
});

test('an element left empty is removed; a table left with only its header row is removed; [Sn]-cited sentences elsewhere untouched', () => {
  const { html } = removeClaimSentences('<p>It costs $18.</p><table><tr><th>Price</th></tr><tr><td>$18</td></tr></table><p>Firms grew 30% [S1].</p>', ['$18']);
  assert.equal(html, '<p>Firms grew 30% [S1].</p>');
});

// ---- meta title ----

test('meta title: keyword added when missing, long titles trimmed at a natural break, short ones get the company name', () => {
  const kw = 'international business leads';
  const fix = (title, companyName) => fixMetaTitle({ title, keyword: kw, companyName });
  assert.equal(fix('Find Buyers Abroad Faster'), 'International Business Leads: Find Buyers Abroad Faster');
  const long = fix('International Business Leads: A Complete Guide for Indian Exporters Who Want to Grow Fast');
  assert.ok(long.length <= 70 && long.startsWith('International Business Leads'), long);
  assert.equal(fixMetaTitle({ title: 'Leads', keyword: 'b2b leads', companyName: 'QuickICP' }), 'B2b Leads | QuickICP', 'the old title adds nothing: keyword (+ company when too short)');
  assert.equal(fixMetaTitle({ title: '', keyword: 'dairy cip chemicals supplier' }), 'Dairy Cip Chemicals Supplier');
  const fine = 'International Business Leads for Exporters';
  assert.equal(fix(fine), fine, 'a good title is left alone');
});

// ---- end to end with the real validator ----

const BLUEPRINT = { pageType: 'guide', primaryKeyword: 'b2b lead generation india', outline: [] };
const ENTRY = { id: 'e1', keyword: 'b2b lead generation india' };
const para = (n) => Array.from({ length: n }, (_, i) => `Sentence ${i + 1} explains how Indian B2B teams plan outreach, qualify accounts and follow up with buyers over time.`).join(' ');
const page = (extra) => ({
  meta: { title: 'Plan Outreach That Works for Indian Teams', description: 'How Indian B2B teams plan lead generation: targeting, outreach, qualification and follow-up, step by step.' },
  sections: [
    { heading: 'Targeting', level: 'h2', bodyHtml: `<p>${para(25)} A typical campaign costs ₹50 million per year. Agencies charge $18 per lead.</p>` },
    { heading: 'Outreach', level: 'h2', bodyHtml: `<p>${para(25)} Firms grew 30% in a year [S1].</p>` },
    { heading: 'Qualification', level: 'h2', bodyHtml: `<p>${para(25)}</p>` },
    { heading: 'Follow-up', level: 'h2', bodyHtml: `<p>${para(25)}</p>` },
    ...extra,
  ],
  faq: [{ question: 'How long does it take?', answerHtml: '<p>It depends on the market and the offer.</p>' }],
  conclusion: { headline: 'Conclusion', bodyHtml: '<p>Start small and measure.</p>' },
  cta: { headline: 'Talk to us', bodyHtml: '<p>Get help.</p>' },
  stats: [{ id: 's1', value: '30%', label: 'growth' }],
});

test('a page failing only on unsupported figures and the meta title is fixed without AI and passes', () => {
  const content = page([]);
  const args = { blueprint: BLUEPRINT, siteProfile: {}, entry: ENTRY, companyDataText: 'Acme helps B2B teams in India.' };
  const before = validatePage({ content, ...args });
  assert.equal(before.valid, false);
  assert.ok(before.errors.some((e) => /unsupported number "₹50 million"/.test(e)));
  assert.ok(before.seo.issues.some((i) => /primary keyword does not appear in the meta title/.test(i)));

  const { content: fixed, changes } = autoFixContent({ content, validation: before, blueprint: BLUEPRINT, entry: ENTRY, companyName: 'Acme' });
  assert.equal(changes.length, 2);
  assert.match(changes[0], /^removed 2 sentence\(s\) with unsupported .*"₹50 million".* from sections\[0\]/);
  assert.match(changes[0], /"\$18"/);
  assert.match(fixed.sections[0].bodyHtml, /Sentence 25 explains/);
  assert.doesNotMatch(fixed.sections[0].bodyHtml, /₹50 million|\$18/);
  assert.match(fixed.sections[1].bodyHtml, /Firms grew 30% in a year \[S1\]/, 'a verified stat stays');
  assert.equal(fixed.meta.title, 'B2b Lead Generation India: Plan Outreach That Works for Indian Teams', 'keyword added; 68 chars, within the limit');
  assert.equal(content.sections[0].bodyHtml.includes('₹50 million'), true, 'the original content object is not mutated');

  const after = validatePage({ content: fixed, ...args });
  assert.deepEqual(after.errors, []);
  assert.equal(after.factual.unsupportedClaims.length, 0);
});
