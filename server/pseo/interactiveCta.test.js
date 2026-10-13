import test from 'node:test';
import assert from 'node:assert/strict';
import { validateInteractiveCta, generateInteractiveCta, buildInteractiveCtaPrompt } from './interactiveCta.js';

const CONTENT = { meta: { title: 'Lead generation for manufacturers' }, sections: [{ heading: 'Why outreach fails' }], cta: { headline: 'Talk to us' } };
const COMPANY = 'MOTM Technologies helps engineering and manufacturing companies with target customer identification, account-based marketing, omnichannel outreach, follow-ups and sales process improvement across India. '.repeat(2);
const GOOD = JSON.stringify({
  questions: [
    { question: 'What is your biggest challenge?', choices: [{ label: 'More leads', path: '/services/x' }, { label: 'Better conversion' }] },
    { question: 'Only one choice', choices: [{ label: 'Contact' }, { label: '' }] },
  ],
});

test('validation: questions need 2+ answer labels; any model-supplied path is discarded (destination is set at publish)', () => {
  const q = validateInteractiveCta(JSON.parse(GOOD));
  assert.equal(q.length, 1);
  assert.deepEqual(q[0].choices, [{ label: 'More leads' }, { label: 'Better conversion' }]);
  assert.equal(validateInteractiveCta({ questions: [] }), null);
});

test('generateInteractiveCta: grounded in verified company context only; answers open the contact form', async () => {
  let prompt;
  const out = await generateInteractiveCta({ entry: { keyword: 'k' }, content: CONTENT, companyContext: COMPANY, deps: { generateText: async (a) => ((prompt = a.prompt), GOOD) } });
  assert.equal(out.questions.length, 1);
  assert.ok(out.generatedAt);
  assert.match(prompt, /use ONLY this; never add services/);
  assert.match(prompt, /every choice opens the company's contact form/);
  assert.doesNotMatch(prompt, /path/);
});

test('fallback to the standard CTA (null): missing company context (no AI call), bad output, AI error', async () => {
  let calls = 0;
  assert.equal(await generateInteractiveCta({ content: CONTENT, companyContext: 'short', deps: { generateText: async () => (calls++, GOOD) } }), null);
  assert.equal(calls, 0);
  assert.equal(await generateInteractiveCta({ content: CONTENT, companyContext: COMPANY, deps: { generateText: async () => 'not json' } }), null);
  assert.equal(await generateInteractiveCta({ content: CONTENT, companyContext: COMPANY, deps: { generateText: async () => { throw new Error('quota'); } } }), null);
});

test('prompt includes the article structure', () => {
  assert.match(buildInteractiveCtaPrompt({ entry: { keyword: 'k' }, content: CONTENT, companyContext: COMPANY }), /- Why outreach fails/);
});
