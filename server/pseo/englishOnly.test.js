import test from 'node:test';
import assert from 'node:assert/strict';
import { writePageContent, regeneratePiece } from './contentWriter.js';
import { validatePage } from './seoValidation.js';
import { verifyStats } from '../lib/statsVerify.js';

const BLUEPRINT = {
  pageType: 'guide',
  primaryKeyword: 'msme growth india',
  metaTitle: 'How Are Indian MSMEs Growing?',
  outline: [{ heading: 'Scale', level: 'h2', purpose: 'p', keyPoints: ['k'] }, { heading: 'Digital', level: 'h2', purpose: 'p', keyPoints: ['k'] }],
  faq: [],
};
const HINDI = '<p>भारत में MSME तेजी से बढ़ रहे हैं।</p>';

// Replies in order; records every prompt.
function scripted(replies) {
  const prompts = [];
  return { prompts, generateTextImpl: async ({ prompt }) => (prompts.push(prompt), replies[Math.min(prompts.length - 1, replies.length - 1)]) };
}

test('writer: every prompt requires English only and international numbers', async () => {
  const { prompts, generateTextImpl } = scripted(['<p>ok</p>']);
  await writePageContent({ blueprint: BLUEPRINT, companyData: 'Acme', siteProfile: {}, aiConfig: { generateTextImpl } });
  for (const p of prompts) assert.match(p, /Write everything in English only: no Hindi or any other language or script.*never lakh or crore\./);
});

test('writer: a section with non-Latin script is retried once; a clean retry is used', async () => {
  const { prompts, generateTextImpl } = scripted([HINDI, '<p>Indian MSMEs are growing fast.</p>', '<p>Second section.</p>', '<p>Conclusion.</p>']);
  const content = await writePageContent({ blueprint: BLUEPRINT, companyData: 'Acme', siteProfile: {}, aiConfig: { generateTextImpl } });
  assert.equal(content.sections[0].bodyHtml, '<p>Indian MSMEs are growing fast.</p>');
  assert.equal(prompts.length, 4, 'section 1 twice, section 2, conclusion');
});

test('writer: non-Latin script on the retry too -> the section fails (placeholder), so the page fails validation', async () => {
  const { generateTextImpl } = scripted([HINDI, HINDI, '<p>Second section.</p>', '<p>Conclusion.</p>']);
  const content = await writePageContent({ blueprint: BLUEPRINT, companyData: 'Acme', siteProfile: {}, aiConfig: { generateTextImpl } });
  assert.match(content.sections[0].bodyHtml, /\[Content generation failed for this section: response contains non-English \(non-Latin\) text/);
  const v = validatePage({ content: { ...content, meta: { title: 't', description: 'd' }, cta: { headline: 'h', bodyHtml: '<p>b</p>' } }, blueprint: BLUEPRINT, siteProfile: {}, entry: { id: 'e', keyword: 'msme growth india' }, companyDataText: 'Acme' });
  assert.equal(v.valid, false);
});

test('writer: a brand/scheme name written in another script is allowed when it appears exactly in the company data', async () => {
  const companyData = 'Acme helps MSMEs register on Udyam (उद्यम), the government portal.';
  const brandOk = '<p>Register your firm on उद्यम to access schemes.</p>';
  const { prompts, generateTextImpl } = scripted([brandOk, '<p>Second section.</p>', '<p>Conclusion.</p>']);
  const content = await writePageContent({ blueprint: BLUEPRINT, companyData, siteProfile: {}, aiConfig: { generateTextImpl } });
  assert.equal(content.sections[0].bodyHtml, brandOk, 'accepted on the first try');
  assert.equal(prompts.length, 3, 'no retry was needed');
  assert.match(prompts[0], /The only exception is a brand or scheme name copied exactly as it is written in the company data above\./);
});

test('writer: other non-Latin text still fails even when the company data has some non-Latin words', async () => {
  const companyData = 'Acme helps MSMEs register on Udyam (उद्यम).';
  const other = '<p>उद्यम पर पंजीकरण करें।</p>'; // the allowed brand plus a Hindi sentence
  const { generateTextImpl } = scripted([other, other, '<p>Second section.</p>', '<p>Conclusion.</p>']);
  const content = await writePageContent({ blueprint: BLUEPRINT, companyData, siteProfile: {}, aiConfig: { generateTextImpl } });
  assert.match(content.sections[0].bodyHtml, /\[Content generation failed for this section: response contains non-English \(non-Latin\) text/);
});

test('regeneratePiece: the company-data allowance also applies to AI rewrites', async () => {
  const companyData = 'Acme helps MSMEs register on Udyam (उद्यम).';
  const { generateTextImpl } = scripted(['<p>Use the उद्यम portal.</p>']);
  const out = await regeneratePiece({ pieceType: 'section', existing: { heading: 'H', bodyHtml: '<p>old</p>' }, instruction: 'mention the portal', blueprint: BLUEPRINT, companyData, siteProfile: {}, aiConfig: { generateTextImpl } });
  assert.equal(out.bodyHtml, '<p>Use the उद्यम portal.</p>');
});

test('writer: any lakh/crore the model still writes is converted to international format in the page text', async () => {
  const { generateTextImpl } = scripted(['<p>There are 6.5 crore MSMEs employing 28 crore people [S1].</p>', '<p>About 1.14 lakh firms joined.</p>', '<p>Done.</p>']);
  const content = await writePageContent({ blueprint: BLUEPRINT, companyData: 'Acme', siteProfile: {}, aiConfig: { generateTextImpl } });
  assert.equal(content.sections[0].bodyHtml, '<p>There are 65 million MSMEs employing 280 million people [S1].</p>');
  assert.equal(content.sections[1].bodyHtml, '<p>About 114,000 firms joined.</p>');
});

test('writer prompts show stats in international format (displayValue), with the source sentence unchanged', async () => {
  const stats = [{ id: 's1', value: '6.5 crore', displayValue: '65 million', label: '65 million MSME units', sentence: 'These 6.5 crore MSME units...', sourceUrl: 'https://www.pib.gov.in/x?lang=1' }];
  const { prompts, generateTextImpl } = scripted(['<p>ok</p>']);
  await writePageContent({ blueprint: BLUEPRINT, companyData: 'Acme', siteProfile: {}, aiConfig: { generateTextImpl }, stats });
  assert.match(prompts[0], /\[S1\] 65 million — 65 million MSME units/);
  assert.match(prompts[0], /exactly as given at the start of its line \(same figure, same unit, international format; not the lakh\/crore form a source sentence may use\)/);
});

test('regeneratePiece: a rewrite with non-Latin script is rejected after one retry (existing content left untouched)', async () => {
  const { generateTextImpl } = scripted([HINDI]);
  await assert.rejects(regeneratePiece({ pieceType: 'section', existing: { heading: 'H', bodyHtml: '<p>old</p>' }, instruction: 'shorter', blueprint: BLUEPRINT, companyData: 'Acme', siteProfile: {}, aiConfig: { generateTextImpl } }), /non-English/);
});

test('validation: "65 million" in the page is backed by a stat whose source value is "6.5 crore"', () => {
  const stats = [{ id: 's1', value: '6.5 crore', displayValue: '65 million', label: 'MSME units' }, { id: 's2', value: 'Rs. 6.14 lakh crore', label: 'turnover' }];
  const page = (html) => ({
    meta: { title: 't', description: 'd' },
    sections: [{ heading: 'Scale', level: 'h2', bodyHtml: html }],
    faq: [{ question: 'Q?', answerHtml: '<p>a</p>' }],
    conclusion: { headline: 'Conclusion', bodyHtml: '<p>c</p>' },
    cta: { headline: 'h', bodyHtml: '<p>b</p>' },
    stats,
  });
  const unsupported = (html) => validatePage({ content: page(html), blueprint: BLUEPRINT, siteProfile: {}, entry: { id: 'e', keyword: 'msme' }, companyDataText: 'Acme' }).errors.filter((e) => /unsupported number/.test(e));
  assert.deepEqual(unsupported('<p>India has 65 million MSME units [S1] with Rs 6.14 trillion turnover [S2].</p>'), [], 'both converted forms are backed (s2 has no displayValue: converted on the fly)');
  assert.equal(unsupported('<p>India has 70 million MSME units.</p>').length, 1, 'a different number is still caught');
});

test('verification still matches the ORIGINAL number on the source page (not the converted one)', async () => {
  const url = 'https://www.pib.gov.in/x?lang=1';
  const page = '<p>These 6.5 crore MSME units have together provided employment to 28 crore people.</p>';
  const fetchImpl = async () => new Response(`<html><body>${page}</body></html>`, { headers: { 'content-type': 'text/html' } });
  const stat = { id: 's1', value: '6.5 crore', displayValue: '65 million', label: '65 million MSME units', sentence: 'These 6.5 crore MSME units have together provided employment to 28 crore people.', sourceUrl: url };
  const { stats } = await verifyStats({ stats: [stat], keyword: 'msme', fetchImpl });
  assert.equal(stats.length, 1);
});
