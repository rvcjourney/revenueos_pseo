import test from 'node:test';
import assert from 'node:assert/strict';
import { allowedCtaDestinations, validateInteractiveCta, generateInteractiveCta, buildInteractiveCtaPrompt } from './interactiveCta.js';

const SITE = { existingPages: [{ path: '/', title: 'Home' }, { path: '/services/lead-generation', title: 'Lead generation' }, { path: '/contact', title: 'Contact' }, { path: '//evil.example', title: 'x' }] };
const CONTENT = { meta: { title: 'Lead generation for manufacturers' }, sections: [{ heading: 'Why outreach fails' }], cta: { headline: 'Talk to us', primaryActionPath: '/get-diagnosis' } };
const COMPANY = 'MOTM Technologies helps engineering and manufacturing companies with target customer identification, account-based marketing, omnichannel outreach, follow-ups and sales process improvement across India. '.repeat(2);
const GOOD = JSON.stringify({
  questions: [
    { question: 'What is your biggest challenge?', choices: [{ label: 'More leads', path: '/services/lead-generation' }, { label: 'Book a diagnosis', path: '/get-diagnosis' }, { label: 'Invented page', path: '/ai-chatbot-services' }] },
    { question: 'Only one valid choice', choices: [{ label: 'Contact', path: '/contact' }, { label: 'External', path: 'https://other.example' }] },
  ],
});

test('destinations: only real same-site pages (no homepage, no protocol-relative URLs) plus the CTA path', () => {
  const d = allowedCtaDestinations(SITE, CONTENT);
  assert.deepEqual([...d.keys()].sort(), ['/contact', '/get-diagnosis', '/services/lead-generation']);
});

test('validation: choices to unknown pages are dropped; questions left with < 2 choices are dropped', () => {
  const q = validateInteractiveCta(JSON.parse(GOOD), allowedCtaDestinations(SITE, CONTENT));
  assert.equal(q.length, 1);
  assert.deepEqual(q[0].choices.map((c) => c.path), ['/services/lead-generation', '/get-diagnosis']);
  assert.equal(validateInteractiveCta({ questions: [] }, allowedCtaDestinations(SITE, CONTENT)), null);
});

test('generateInteractiveCta: valid output → saved questions using only verified pages', async () => {
  let prompt;
  const out = await generateInteractiveCta({ entry: { keyword: 'k' }, content: CONTENT, siteProfile: SITE, companyContext: COMPANY, deps: { generateText: async (a) => ((prompt = a.prompt), GOOD) } });
  assert.equal(out.questions.length, 1);
  assert.ok(out.generatedAt);
  assert.match(prompt, /use ONLY this; never add services/);
  assert.match(prompt, /\/services\/lead-generation/);
});

test('fallback to the standard CTA (null): missing company context, no destination page, bad output, AI error', async () => {
  let calls = 0;
  const deps = { generateText: async () => (calls++, GOOD) };
  assert.equal(await generateInteractiveCta({ content: CONTENT, siteProfile: SITE, companyContext: 'short', deps }), null);
  assert.equal(await generateInteractiveCta({ content: { ...CONTENT, cta: { primaryActionPath: '/' } }, siteProfile: { existingPages: [] }, companyContext: COMPANY, deps }), null);
  assert.equal(calls, 0, 'no AI call when context or destinations are missing');
  assert.equal(await generateInteractiveCta({ content: CONTENT, siteProfile: SITE, companyContext: COMPANY, deps: { generateText: async () => 'not json' } }), null);
  assert.equal(await generateInteractiveCta({ content: CONTENT, siteProfile: SITE, companyContext: COMPANY, deps: { generateText: async () => { throw new Error('quota'); } } }), null);
});

test('prompt lists only the allowed pages', () => {
  const prompt = buildInteractiveCtaPrompt({ entry: { keyword: 'k' }, content: CONTENT, companyContext: COMPANY, destinations: allowedCtaDestinations(SITE, CONTENT) });
  assert.doesNotMatch(prompt, /evil\.example/);
  assert.match(prompt, /- \/contact — "Contact"/);
});
