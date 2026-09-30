import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifySource,
  extractDomain,
  parseReferenceUrl,
  buildCitableSources,
  selectTopReferences,
  sanitizeReferences,
  referenceLabel,
  isReferencesHeading,
  referenceSearchQueries,
  MAX_REFERENCES,
} from './sourceClassifier.js';
import { renderContentBodyHtml, renderStaticHtmlPage, renderReferencesHtml } from './staticPageRenderer.js';
import { renderPageTsx } from './renderPage.js';
import { generateNextjsPage } from './nextjsComponentGenerator.js';

const REFS = [
  { title: 'Indian IT & BPM Industry Analysis', url: 'https://www.ibef.org/industry/information-technology-india', type: 'gov' },
  { title: 'Future of B2B sales: The big reframe', url: 'https://www.mckinsey.com/capabilities/growth/b2b-sales', type: 'research' },
];

// ---- classification ----

test('allowlisted domains are CITABLE with their type (www. and subdomains included)', () => {
  assert.deepEqual(classifySource('https://www.ibef.org/industry/it'), { classification: 'CITABLE', type: 'gov', domain: 'ibef.org' });
  assert.equal(classifySource('https://www.mckinsey.com/x').type, 'research');
  assert.equal(classifySource('https://economictimes.indiatimes.com/news/x').type, 'industry');
  assert.equal(classifySource('https://www.iso.org/standard/1.html').type, 'standards');
  assert.equal(classifySource('https://data.worldbank.org/indicator').type, 'research');
});

test('allowed suffixes are CITABLE with their type', () => {
  assert.equal(classifySource('https://www.meity.gov.in/report').type, 'gov');
  assert.equal(classifySource('https://dgft.nic.in/x').type, 'gov');
  assert.equal(classifySource('https://www.census.gov/x').type, 'gov');
  assert.equal(classifySource('https://www.iitb.ac.in/x').type, 'research');
  assert.equal(classifySource('https://www.mit.edu/x').type, 'research');
  assert.equal(classifySource('https://www.itu.int/x').type, 'research');
});

test('blocklisted competitors, unknown domains and look-alikes are never CITABLE', () => {
  assert.equal(classifySource('https://www.belkins.io/blog/x').classification, 'COMPETITOR');
  assert.equal(classifySource('https://blog.salesroads.com/x').classification, 'COMPETITOR');
  assert.equal(classifySource('https://some-lead-gen-agency.com/x').classification, 'OTHER');
  assert.equal(classifySource('https://notibef.org/x').classification, 'OTHER', 'suffix match must be on a dot boundary');
  assert.equal(classifySource('https://ibef.org.evil.com/x').classification, 'OTHER');
  assert.equal(classifySource('https://mygov.fake/x').classification, 'OTHER');
});

test('invalid or unsafe URLs are INVALID', () => {
  for (const bad of ['http://www.ibef.org/x', 'javascript:alert(1)', 'ftp://ibef.org/x', 'not a url', '', null, 42, 'https://192.168.1.1/x', 'https://user:pw@ibef.org/x', 'https://localhost/x']) {
    assert.equal(classifySource(bad).classification, 'INVALID', String(bad));
  }
  assert.equal(extractDomain('https://WWW.IBEF.ORG/x'), 'ibef.org');
});

test('parseReferenceUrl strips tracking params and fragments', () => {
  assert.equal(parseReferenceUrl('https://www.ibef.org/x?utm_source=g&id=5#top').url, 'https://www.ibef.org/x?id=5');
});

test('labels are capitalised: (Gov) (Research) (Industry) (Standards)', () => {
  assert.deepEqual(['gov', 'research', 'industry', 'standards'].map(referenceLabel), ['Gov', 'Research', 'Industry', 'Standards']);
  assert.equal(referenceLabel('unknown'), '');
});

// ---- building / ranking ----

test('buildCitableSources keeps only citable, drops invalid/unknown/competitor/untitled, and removes duplicate URLs', () => {
  const out = buildCitableSources([
    { title: 'IBEF IT report', link: 'https://www.ibef.org/industry/it' },
    { title: 'IBEF IT report (dup, no www, trailing slash, tracking)', link: 'https://ibef.org/industry/it/?utm_campaign=x' },
    { title: 'Agency blog', link: 'https://www.belkins.io/blog' },
    { title: 'Random vendor', link: 'https://random-vendor.com/page' },
    { title: 'Insecure', link: 'http://www.ibef.org/other' },
    { title: '', link: 'https://www.oecd.org/x' },
    { title: 'Bad', link: 'not-a-url' },
    { title: 'OECD outlook', url: 'https://www.oecd.org/outlook' },
  ]);
  assert.deepEqual(out, [
    { title: 'IBEF IT report', url: 'https://www.ibef.org/industry/it', type: 'gov' },
    { title: 'OECD outlook', url: 'https://www.oecd.org/outlook', type: 'research' },
  ]);
});

test('selectTopReferences: relevance first, then gov > research > industry > standards, capped at 4, deterministic', () => {
  const sources = [
    { title: 'Standards body page', url: 'https://www.iso.org/a', type: 'standards' },
    { title: 'Industry press overview', url: 'https://www.reuters.com/a', type: 'industry' },
    { title: 'Research overview', url: 'https://www.oecd.org/a', type: 'research' },
    { title: 'Government overview', url: 'https://www.ibef.org/a', type: 'gov' },
    { title: 'Export market selection India statistics', url: 'https://www.statista.com/a', type: 'research' },
    { title: 'Another government page', url: 'https://msme.gov.in/a', type: 'gov' },
  ];
  const top = selectTopReferences(sources, MAX_REFERENCES, 'export market selection for indian manufacturers');
  assert.equal(top.length, 4);
  assert.equal(top[0].url, 'https://www.statista.com/a', 'most relevant title wins over authority');
  assert.deepEqual(top.slice(1).map((s) => s.type), ['gov', 'gov', 'research']);
  assert.deepEqual(selectTopReferences(sources, 4, 'export market selection for indian manufacturers'), top, 'same input → same output');
  assert.equal(selectTopReferences(sources, 4, '').length, 4);
});

test('sanitizeReferences re-validates saved references and caps at 4', () => {
  const many = Array.from({ length: 6 }, (_, i) => ({ title: `Report ${i}`, url: `https://www.ibef.org/r${i}`, type: 'gov' }));
  assert.equal(sanitizeReferences([...many, { title: 'Evil', url: 'https://evil.com/x' }]).length, 4);
  assert.deepEqual(sanitizeReferences(null), []);
  assert.deepEqual(sanitizeReferences([{ title: 'Tampered', url: 'javascript:alert(1)', type: 'gov' }]), []);
  assert.equal(sanitizeReferences([{ title: 'Type re-derived', url: 'https://www.ibef.org/x', type: 'standards' }])[0].type, 'gov');
});

test('reference headings are recognised, normal headings are not', () => {
  for (const h of ['References', 'Sources', 'References & industry sources', 'References &amp; Industry Sources', 'Industry sources', 'References and sources', 'Citations:']) {
    assert.equal(isReferencesHeading(h), true, h);
  }
  for (const h of ['Best sources for CEO contacts', 'How we source leads', 'Introduction', '']) {
    assert.equal(isReferencesHeading(h), false, h);
  }
});

test('referenceSearchQueries are fixed templates', () => {
  assert.deepEqual(referenceSearchQueries(' lead generation '), ['lead generation India statistics report', 'lead generation India government industry report']);
  assert.deepEqual(referenceSearchQueries(''), []);
});

// ---- rendering ----

const count = (s, needle) => s.split(needle).length - 1;

function contentWith(extra = {}) {
  return {
    meta: { title: 'Export Market Selection', description: 'A guide.' },
    sections: [
      { heading: 'Why it matters', level: 'h2', bodyHtml: '<p>Body.</p>' },
      { heading: 'References', level: 'h2', bodyHtml: '<p>AI-written list https://fake.example</p>' },
    ],
    faq: [{ question: 'Which market first?', answerHtml: '<p>The US.</p>' }],
    cta: { headline: 'Talk to us', bodyHtml: '<p>Book a call</p>', body: 'Book a call', primaryActionPath: '/contact' },
    references: REFS,
    ...extra,
  };
}

test('renderReferencesHtml: heading, links, labels, escaping; empty → nothing', () => {
  const html = renderReferencesHtml([{ title: 'Tariffs <script>alert(1)</script> & "duties"', url: 'https://www.ibef.org/a?x=1&y=2', type: 'gov' }]);
  assert.ok(html.includes('References &amp; industry sources'));
  assert.ok(html.includes('Tariffs &lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;duties&quot;'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('href="https://www.ibef.org/a?x=1&amp;y=2"'));
  assert.ok(html.includes('(Gov)'));
  assert.ok(html.includes('rel="noopener noreferrer nofollow"'));
  assert.equal(renderReferencesHtml([]), '');
  assert.equal(renderReferencesHtml(undefined), '');
  assert.equal(renderReferencesHtml([{ title: 'Unknown', url: 'https://random.com/x', type: 'gov' }]), '', 'only citable sources render');
});

function assertOnceAfterFaqBeforeCta(output, { faqMarker, refMarker, ctaMarker }) {
  assert.equal(count(output, refMarker), 1, 'References section rendered exactly once');
  const faq = output.indexOf(faqMarker);
  const ref = output.indexOf(refMarker);
  const cta = output.indexOf(ctaMarker);
  assert.ok(faq !== -1 && ref > faq, 'after FAQ');
  assert.ok(cta !== -1 && ref < cta, 'before CTA');
  assert.ok(!output.includes('AI-written list'), 'AI-written References section dropped');
  assert.ok(output.includes('(Gov)') && output.includes('(Research)'));
}

test('static body (WordPress / static HTML): once, after FAQ, before CTA; nothing when empty', () => {
  const html = renderContentBodyHtml(contentWith());
  assertOnceAfterFaqBeforeCta(html, { faqMarker: 'class="pseo-faq"', refMarker: 'class="pseo-references"', ctaMarker: 'class="pseo-cta"' });
  const none = renderContentBodyHtml(contentWith({ references: [] }));
  assert.ok(!none.includes('pseo-references') && !none.includes('industry sources'));
});

test('static full page (both templates): once, after FAQ, before CTA', () => {
  const { html } = renderStaticHtmlPage({ content: contentWith(), entry: { keyword: 'export market selection' } });
  assertOnceAfterFaqBeforeCta(html, { faqMarker: '<section class="pseo-faq"', refMarker: '<section class="pseo-references"', ctaMarker: '<section class="pseo-cta"' });
  const chrome = {
    externalChrome: { headerHtml: '<header>Site</header>', navHtml: '', footerHtml: '<footer>F</footer>', stylesheetUrls: [], fontUrls: [], logoUrl: null, assetBaseUrl: 'https://site.example', designTokens: null },
  };
  const { html: wrapped } = renderStaticHtmlPage({ content: contentWith(), entry: { keyword: 'x' }, siteProfile: chrome });
  assert.equal(count(wrapped, '<section class="pseo-references"'), 1);
});

test('React/Vite page (renderPageTsx): once, after FAQ, before CTA, in the TOC; nothing when empty', () => {
  const { tsxSource } = renderPageTsx({ content: contentWith(), blueprint: {}, siteProfile: {}, entry: { keyword: 'export market selection' }, slug: 'export market selection' });
  assertOnceAfterFaqBeforeCta(tsxSource, { faqMarker: 'className="pseo-faq"', refMarker: 'className="pseo-references"', ctaMarker: 'className="pseo-cta"' });
  assert.ok(tsxSource.includes('"(Gov)"') && tsxSource.includes('"https://www.ibef.org/industry/information-technology-india"'));
  const { tsxSource: none } = renderPageTsx({ content: contentWith({ references: [] }), blueprint: {}, siteProfile: {}, entry: { keyword: 'x' }, slug: 'x' });
  assert.ok(!none.includes('className="pseo-references"'));
});

test('Next.js page: once, after FAQ, before CTA; nothing when empty', () => {
  const layout = { routerType: 'app', baseDir: 'src/app', typescript: true };
  const { code } = generateNextjsPage({ layout, slug: 'x', content: contentWith(), entry: {} });
  assertOnceAfterFaqBeforeCta(code, { faqMarker: 'className="pseo-faq"', refMarker: 'className="pseo-references"', ctaMarker: 'className="pseo-cta"' });
  const { code: none } = generateNextjsPage({ layout, slug: 'x', content: contentWith({ references: [] }), entry: {} });
  assert.ok(!none.includes('className="pseo-references"'));
});

test('a tampered/non-citable saved reference never renders in any output', () => {
  const content = contentWith({ references: [{ title: 'Competitor', url: 'https://www.belkins.io/x', type: 'gov' }, { title: 'Bad', url: 'javascript:alert(1)', type: 'gov' }] });
  assert.ok(!renderContentBodyHtml(content).includes('pseo-references'));
  assert.ok(!renderPageTsx({ content, blueprint: {}, siteProfile: {}, entry: { keyword: 'x' }, slug: 'x' }).tsxSource.includes('className="pseo-references"'));
  assert.ok(!generateNextjsPage({ layout: { routerType: 'app', baseDir: 'app', typescript: true }, slug: 'x', content, entry: {} }).code.includes('className="pseo-references"'));
});
