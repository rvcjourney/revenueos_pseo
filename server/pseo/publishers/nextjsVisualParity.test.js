import test from 'node:test';
import assert from 'node:assert/strict';
import { generateNextjsPage, buildPageCss, resolveNextjsDesign } from '../nextjsComponentGenerator.js';

const LAYOUT = { routerType: 'app', baseDir: 'src/app', typescript: true };

const FULL_CONTENT = {
  meta: { title: 'How Do You Appoint Dealers in Italy?', description: 'Dealer appointment in Italy.' },
  answerFirst: '<p>Unwanted italic lead.</p>',
  wordCountEstimate: 1600,
  sections: [
    {
      heading: 'Why Italy',
      level: 'h2',
      bodyHtml: '<p>Intro.</p><table><thead><tr><th>Region</th><th>Dealers</th></tr></thead><tbody><tr><td>North</td><td>40</td></tr></tbody></table><ul><li>One</li></ul><ol><li>First</li></ol>',
    },
    { heading: 'Regional detail', level: 'h3', bodyHtml: '<p>Detail.</p>' },
    { heading: 'Lombardy specifics', level: 'h4', bodyHtml: '<p>Deep detail.</p>' },
    { heading: 'How to start', level: 'h2', bodyHtml: '<p>Steps.</p>' },
    { heading: 'Odd level', level: 'h5', bodyHtml: '<p>x</p>' },
    { heading: 'Frequently Asked Questions', level: 'h2', bodyHtml: '<p>AI duplicate FAQ</p>' },
    { heading: 'References', level: 'h2', bodyHtml: '<p>AI duplicate references</p>' },
  ],
  faq: [
    { question: 'How long does it take?', answerHtml: '<p>Six to ten weeks.</p>' },
    { question: 'Do I need a local entity?', answerHtml: '<p>Not always.</p>' },
  ],
  conclusion: { headline: 'Conclusion', bodyHtml: '<p>Final thoughts.</p>' },
  references: [
    { title: 'Italy Industry Report', url: 'https://www.ibef.org/italy', type: 'gov' },
    { title: 'Competitor page', url: 'https://belkins.io/x', type: 'research' },
  ],
  resourceCta: { title: 'Dealer Appointment Checklist', url: '/resources/dealer-checklist' },
  cta: { headline: 'Ready to expand into Italy?', bodyHtml: '<p>Book a strategy call.</p>', primaryActionPath: '/contact', downloadOffer: 'Ask us for our Italy dealer checklist.' },
};
const ENTRY = { keyword: 'dealer appointment services in Italy', page_type: 'landing' };
const SITE_PROFILE = {
  externalChrome: {
    accentColor: '#c0392b',
    designTokens: { bodyTextColor: '#1f2937', backgroundColor: '#fffaf5', bodyFontFamily: '"Inter", sans-serif', headingFontFamily: '"Playfair Display", serif', borderRadiusHint: 'rounded' },
  },
  designProfile: { colors: { mutedForeground: '#6b7280', card: '#fff1e6', border: '#e5d5c5', primaryForeground: '#ffffff' } },
};

function page(overrides = {}) {
  return generateNextjsPage({ layout: LAYOUT, slug: 'dealer-appointment-services-in-italy', content: FULL_CONTENT, entry: ENTRY, companyName: 'DealerGTM', siteProfile: SITE_PROFILE, ...overrides });
}
// Page markup only — the embedded stylesheet also mentions every class name.
const markup = (code) => code.split('\n').filter((l) => !l.includes('<style dangerouslySetInnerHTML')).join('\n');
const count = (s, re) => (s.match(re) || []).length;
const index = (s, needle) => {
  const i = s.indexOf(needle);
  assert.ok(i >= 0, `missing: ${needle}`);
  return i;
};

test('design colours are applied: accent, text, muted, background, card, border', () => {
  const css = buildPageCss(resolveNextjsDesign(SITE_PROFILE));
  assert.match(css, /\.pseo-page a\{color:#c0392b/);
  assert.match(css, /li::marker\{color:#c0392b\}/);
  assert.match(css, /\.pseo-cta-button\{[^}]*background-color:#c0392b;color:#ffffff/);
  assert.match(css, /\.pseo-page\{[^}]*color:#1f2937;background-color:#fffaf5;/);
  assert.match(css, /\.pseo-page p\{margin:0 0 1\.25rem;color:#1f2937\}/);
  assert.match(css, /\.pseo-faq-answer\{[^}]*color:#6b7280\}/);
  assert.match(css, /\.pseo-toc\{[^}]*border:1px solid #e5d5c5;[^}]*background-color:#fff1e6\}/);
});

test('fonts: body font on the page, heading font on H1–H4', () => {
  const css = buildPageCss(resolveNextjsDesign(SITE_PROFILE));
  assert.match(css, /\.pseo-page\{[^}]*font-family:"Inter", sans-serif;/);
  assert.match(css, /\.pseo-page h1,\.pseo-page h2,\.pseo-page h3,\.pseo-page h4\{font-family:"Playfair Display", serif;/);
});

test('no design data → neutral fallbacks, never "null"/"undefined" in the CSS', () => {
  const css = buildPageCss(resolveNextjsDesign(undefined));
  assert.doesNotMatch(css, /null|undefined/);
  assert.doesNotMatch(css, /font-family:/);
  assert.match(css, /\.pseo-page a\{color:#27272a/);
  assert.match(css, /border:1px solid rgba\(127,127,127,0\.25\)/);
});

test('tables: full width, borders, cell padding, header styling, scroll on small screens', () => {
  const css = buildPageCss(resolveNextjsDesign(SITE_PROFILE));
  assert.match(css, /\.pseo-page table\{width:100%;border-collapse:collapse;/);
  assert.match(css, /\.pseo-page th,\.pseo-page td\{border:1px solid #e5d5c5;padding:\.65rem \.9rem;text-align:left/);
  assert.match(css, /\.pseo-page thead th,\.pseo-page tr:first-child th\{background:#fff1e6;font-weight:700\}/);
  assert.match(css, /@media \(max-width:640px\)\{\.pseo-page table\{display:block;overflow-x:auto\}\}/);
  assert.match(page().code, /<table><thead><tr><th>Region<\/th>/);
});

test('lists: bullet and number markers restored (scoped above a Tailwind reset), with spacing', () => {
  const css = buildPageCss(resolveNextjsDesign(SITE_PROFILE));
  assert.match(css, /\.pseo-page ul\{list-style:disc\}/);
  assert.match(css, /\.pseo-page ol\{list-style:decimal\}/);
  assert.match(css, /\.pseo-page ul,\.pseo-page ol\{margin:0 0 1\.25rem;padding-left:1\.5rem\}/);
  assert.match(css, /\.pseo-page li\{margin-bottom:\.5rem/);
});

test('headings: H2, H3 and H4 preserved; an unknown level falls back to H2', () => {
  const { code } = page();
  assert.match(code, /<h2 id=\{"why-italy"\}>\{"Why Italy"\}<\/h2>/);
  assert.match(code, /<h3 id=\{"regional-detail"\}>\{"Regional detail"\}<\/h3>/);
  assert.match(code, /<h4 id=\{"lombardy-specifics"\}>\{"Lombardy specifics"\}<\/h4>/);
  assert.match(code, /<h2 id=\{"odd-level"\}>\{"Odd level"\}<\/h2>/);
  assert.match(buildPageCss({}), /\.pseo-page h4\{/);
});

test('links use the accent colour with a readable hover', () => {
  const css = buildPageCss(resolveNextjsDesign(SITE_PROFILE));
  assert.match(css, /\.pseo-page a\{color:#c0392b;text-decoration:underline;text-underline-offset:2px\}/);
  assert.match(css, /\.pseo-page a:hover\{opacity:\.85\}/);
});

test('cards and buttons use the site corner style', () => {
  const rounded = buildPageCss(resolveNextjsDesign(SITE_PROFILE));
  assert.match(rounded, /\.pseo-faq-item\{[^}]*border-radius:0\.75rem/);
  assert.match(rounded, /\.pseo-cta-button\{[^}]*border-radius:0\.75rem/);
  const sharp = buildPageCss({ radiusHint: 'sharp' });
  assert.match(sharp, /\.pseo-cta\{[^}]*border-radius:4px/);
  const repo = buildPageCss({ radius: '0.5rem' });
  assert.match(repo, /\.pseo-toc\{[^}]*border-radius:0\.5rem/);
  assert.match(repo, /\.pseo-cta-button\{[^}]*border-radius:9999px/);
});

test('CTA: body text, offer line and button render from the real field names', () => {
  const { code } = page();
  assert.match(code, /<h2>\{"Ready to expand into Italy\?"\}<\/h2>/);
  assert.match(code, /"<p>Book a strategy call\.<\/p>"/);
  assert.match(code, /<a className="pseo-cta-button" href=\{"\/contact"\}>\{"Get Started"\}<\/a>/);
  assert.match(code, /<p className="pseo-cta-download">\{"Ask us for our Italy dealer checklist\."\}<\/p>/);
});

test('CTA: an unusable action path falls back to /contact; missing CTA still renders a default card', () => {
  for (const primaryActionPath of ['/', 'Book a call', '//evil.example', 'javascript:alert(1)']) {
    const { code } = page({ content: { ...FULL_CONTENT, cta: { headline: 'Go', primaryActionPath } } });
    assert.match(code, /className="pseo-cta-button" href=\{"\/contact"\}/, primaryActionPath);
  }
  const { code } = page({ content: { ...FULL_CONTENT, cta: undefined } });
  assert.match(code, /\{"Ready to get started\?"\}/);
});

test('conclusion and resource CTA render; an unsafe resource link is dropped', () => {
  const { code } = page();
  assert.match(code, /aria-label="Conclusion"/);
  assert.match(code, /"<p>Final thoughts\.<\/p>"/);
  assert.match(code, /href=\{"\/resources\/dealer-checklist"\} className="pseo-resource-cta-button">\{"Dealer Appointment Checklist"\}/);
  const bad = page({ content: { ...FULL_CONTENT, resourceCta: { title: 'X', url: 'javascript:alert(1)' } } }).code;
  assert.doesNotMatch(markup(bad), /pseo-resource-cta-button/);
});

test('header block: category, read time, date and keyword-based H1; no lead paragraph', () => {
  const { code } = page();
  assert.match(code, /<span className="pseo-category-pill">\{"Landing"\}<\/span>/);
  assert.match(code, /\{"8 min read"\}/);
  assert.match(code, /<h1>\{"Dealer Appointment Services in Italy"\}<\/h1>/);
  assert.doesNotMatch(markup(code), /Unwanted italic lead|pseo-lead/);
  const withListing = page({ siteProfile: { ...SITE_PROFILE, blogStructure: { listingRoute: '/insights' } } }).code;
  assert.match(withListing, /className="pseo-back-link">\{"← All Insights"\}/);
  assert.doesNotMatch(markup(code), /pseo-back-link/);
});

test('"On this page" lists the H2 sections, and only appears with more than one', () => {
  const { code } = page();
  assert.match(code, /<nav className="pseo-toc"/);
  assert.match(code, /<a href=\{"#why-italy"\}>\{"Why Italy"\}<\/a>/);
  assert.match(code, /<a href=\{"#how-to-start"\}>/);
  assert.doesNotMatch(code, /href=\{"#regional-detail"\}/);
  const single = page({ content: { ...FULL_CONTENT, sections: [FULL_CONTENT.sections[0]] } }).code;
  assert.doesNotMatch(markup(single), /pseo-toc/);
});

test('FAQ: styled accordion items, one FAQ section, AI duplicate dropped', () => {
  const { code } = page();
  assert.equal(count(code, /className="pseo-faq"/g), 1);
  assert.equal(count(code, /<details className="pseo-faq-item">/g), 2);
  assert.match(code, /className="pseo-faq-answer"/);
  assert.doesNotMatch(code, /AI duplicate FAQ/);
});

test('References: rendered once, only citable sources, AI duplicate dropped', () => {
  const { code } = page();
  assert.equal(count(code, /className="pseo-references"/g), 1);
  assert.match(code, /\{"Italy Industry Report"\}/);
  assert.match(code, /\{"\(Gov\)"\}/);
  assert.doesNotMatch(code, /belkins|Competitor page/);
  assert.doesNotMatch(code, /AI duplicate references/);
});

test('section order matches React/static: header → contents → sections → FAQ → conclusion → references → resource CTA → CTA', () => {
  const { code } = page();
  const order = [
    'className="pseo-hero"',
    'className="pseo-toc"',
    '{"Why Italy"}',
    'className="pseo-faq"',
    'aria-label="Conclusion"',
    'className="pseo-references"',
    'className="pseo-resource-cta"',
    'className="pseo-cta"',
  ].map((n) => index(code, n));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test('existing features kept: metadata, canonical, Article + FAQ structured data, no client directive', () => {
  const { code } = page({ canonicalUrl: 'https://dealergtm.com/pseo/dealer-appointment-services-in-italy' });
  assert.match(code, /export const metadata = /);
  assert.match(code, /"title": "How Do You Appoint Dealers in Italy\?"/);
  assert.match(code, /"canonical": "https:\/\/dealergtm\.com\/pseo\/dealer-appointment-services-in-italy"/);
  assert.match(code, /application\/ld\+json[\s\S]*Article/);
  assert.match(code, /FAQPage/);
  assert.doesNotMatch(code, /use client/);
});

test('heading ids stay unique when headings repeat', () => {
  const content = { ...FULL_CONTENT, sections: [{ heading: 'Overview', level: 'h2', bodyHtml: '' }, { heading: 'Overview', level: 'h2', bodyHtml: '' }] };
  const { code } = page({ content });
  assert.match(code, /id=\{"overview"\}/);
  assert.match(code, /id=\{"overview-2"\}/);
});
