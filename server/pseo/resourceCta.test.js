import test from 'node:test';
import assert from 'node:assert/strict';
import { formatAvailableResources, planPage } from './pagePlanner.js';
import { buildValidResourceUrlSet, validateResourceCta } from './contentWriter.js';
import { buildCtaHtml, buildResourceCtaHtml } from './staticPageRenderer.js';
import { renderPageTsx } from './renderPage.js';
import { validatePage } from './seoValidation.js';

// Resource-Based CTA feature, Phase 2 — code-level verification only, per
// explicit cost/testing constraints for this pass: every AI provider call
// below is a locally-injected mock (aiConfig.generateTextImpl), never the
// real Claude/OpenAI client, and nothing here crawls a network URL or calls
// /api/pseo/analyze-and-run. Mirrors the 5 test scenarios from the task spec.

const MOCK_RESOURCE_MAP = [
  {
    title: 'LinkedIn Lead Generation Guide',
    url: 'https://example.com/guides/linkedin-lead-generation-guide',
    topic: 'LinkedIn lead generation',
    description: 'A framework for generating B2B leads through LinkedIn.',
  },
  {
    title: 'Cold Email Playbook',
    url: 'https://example.com/guides/cold-email-playbook',
    topic: 'cold email outreach',
    description: 'A playbook for B2B cold email.',
  },
];

// --- formatAvailableResources() — pagePlanner.js's prompt-context builder ---

test('formatAvailableResources() lists every resource (title/url/topic) for the planner prompt', () => {
  const text = formatAvailableResources(MOCK_RESOURCE_MAP);
  assert.match(text, /LinkedIn Lead Generation Guide/);
  assert.match(text, /https:\/\/example\.com\/guides\/linkedin-lead-generation-guide/);
  assert.match(text, /LinkedIn lead generation/);
  assert.match(text, /Cold Email Playbook/);
});

test('formatAvailableResources() degrades to "none available" for an empty/missing resource map (Test 3 — empty resource map)', () => {
  assert.match(formatAvailableResources([]), /None available/i);
  assert.match(formatAvailableResources(undefined), /None available/i);
  assert.match(formatAvailableResources(null), /None available/i);
});

// --- validateResourceCta() — the hard URL-validation gate in contentWriter.js ---

test('validateResourceCta() accepts a resourceCta whose url exactly matches resource_map (Test 1 shape — a genuine match)', () => {
  const validUrls = buildValidResourceUrlSet(MOCK_RESOURCE_MAP);
  const result = validateResourceCta(
    {
      title: 'LinkedIn Lead Generation Guide',
      url: 'https://example.com/guides/linkedin-lead-generation-guide',
      relevanceReason: 'The page is specifically about generating leads on LinkedIn.',
    },
    validUrls
  );
  assert.deepEqual(result, {
    title: 'LinkedIn Lead Generation Guide',
    url: 'https://example.com/guides/linkedin-lead-generation-guide',
    relevanceReason: 'The page is specifically about generating leads on LinkedIn.',
  });
});

test('validateResourceCta() returns null when the planner itself found no match (Test 2 — no relevant resource)', () => {
  const validUrls = buildValidResourceUrlSet(MOCK_RESOURCE_MAP);
  assert.equal(validateResourceCta(null, validUrls), null);
  assert.equal(validateResourceCta(undefined, validUrls), null);
});

test('validateResourceCta() returns null against an empty resource map even if resourceCta looks well-formed (Test 3 — empty resource map)', () => {
  const validUrls = buildValidResourceUrlSet([]);
  const result = validateResourceCta({ title: 'Anything', url: 'https://example.com/anything' }, validUrls);
  assert.equal(result, null);
});

test('validateResourceCta() REJECTS an invalid/hallucinated URL not present in resource_map (Test 4 — the critical safety gate)', () => {
  const validUrls = buildValidResourceUrlSet(MOCK_RESOURCE_MAP);
  const result = validateResourceCta(
    { title: 'Fake Resource', url: 'https://malicious-or-fake-url.example/test' },
    validUrls
  );
  assert.equal(result, null);
});

test('validateResourceCta() rejects a resourceCta with a real url but no title', () => {
  const validUrls = buildValidResourceUrlSet(MOCK_RESOURCE_MAP);
  const result = validateResourceCta({ url: 'https://example.com/guides/linkedin-lead-generation-guide' }, validUrls);
  assert.equal(result, null);
});

test('validateResourceCta() rejects a URL that is a near-miss of a real one (never trusts a "close enough" match)', () => {
  const validUrls = buildValidResourceUrlSet(MOCK_RESOURCE_MAP);
  const result = validateResourceCta(
    { title: 'LinkedIn Lead Generation Guide', url: 'https://example.com/guides/linkedin-lead-generation-guide/' }, // trailing slash added
    validUrls
  );
  assert.equal(result, null);
});

// --- buildResourceCtaHtml() — staticPageRenderer.js (WordPress/VPS/GitHub-fallback paths) ---

test('buildResourceCtaHtml() renders the EXACT approved copy, linking the title to the real resource URL (styling attributes on the <a> are allowed — text/href/title are not)', () => {
  const html = buildResourceCtaHtml({ title: 'LinkedIn Lead Generation Guide', url: 'https://example.com/guides/linkedin-lead-generation-guide' });
  assert.match(html, /Want a deeper framework\? Explore our <a [^>]*>LinkedIn Lead Generation Guide<\/a>\./);
  assert.match(html, /<a [^>]*href="https:\/\/example\.com\/guides\/linkedin-lead-generation-guide"[^>]*>/);
});

test('buildResourceCtaHtml() gives the link real button styling (class + inline style), not a plain unstyled link', () => {
  const html = buildResourceCtaHtml({ title: 'LinkedIn Lead Generation Guide', url: 'https://example.com/guides/linkedin-lead-generation-guide' });
  assert.match(html, /class="pseo-resource-cta-button"/);
  // Inline style is what makes this work even on a destination (WordPress)
  // that never sees this module's own <style> block — confirmed present so
  // the button never renders as a bare link there.
  assert.match(html, /style="[^"]*border-radius/);
  assert.match(html, /style="[^"]*cursor:pointer/);
});

test('buildCtaHtml() (the EXISTING Contact/Business CTA — WordPress path) is a real styled button, not a bare link — this is what fixes it on WordPress, which never receives this module\'s own <style> block', () => {
  const html = buildCtaHtml({ headline: 'Talk to us', bodyHtml: '<p>x</p>', primaryActionPath: '/contact' });
  assert.match(html, /href="\/contact"/, 'the existing redirect path must be unchanged');
  assert.match(html, /class="pseo-cta-button"/);
  assert.match(html, /style="[^"]*border-radius/);
  assert.match(html, /style="[^"]*cursor:pointer/);
  assert.match(html, />Learn more<\/a>/, 'existing button label must be unchanged');
});

test('buildResourceCtaHtml() renders nothing when resourceCta is null (Test 2/3 — no CTA renders)', () => {
  assert.equal(buildResourceCtaHtml(null), '');
  assert.equal(buildResourceCtaHtml(undefined), '');
});

test('buildResourceCtaHtml() escapes a title/url containing HTML-special characters (defense in depth, even though these already passed validateResourceCta())', () => {
  const html = buildResourceCtaHtml({ title: 'Guide <script>alert(1)</script>', url: 'https://example.com/x?a=1&b=2' });
  assert.ok(!html.includes('<script>'));
  assert.match(html, /&amp;/);
});

// --- renderPageTsx() — GitHub own-routing / internal fallback path ---

test('renderPageTsx(): Resource CTA appears AFTER the Conclusion and BEFORE the existing Contact CTA, with the exact required copy (Test 1)', () => {
  const entry = { keyword: 'linkedin lead generation for b2b companies', page_type: 'blog' };
  const content = {
    meta: { title: 'How to generate leads on LinkedIn?', description: 'x' },
    sections: [{ heading: 'Section', level: 'h2', bodyHtml: '<p>Body.</p>' }],
    faq: [],
    conclusion: { headline: 'Conclusion', bodyHtml: '<p>Wrap-up text goes here.</p>' },
    cta: { headline: 'Talk to us', bodyHtml: '<p>Contact us.</p>', primaryActionPath: '/contact' },
    resourceCta: {
      title: 'LinkedIn Lead Generation Guide',
      url: 'https://example.com/guides/linkedin-lead-generation-guide',
      relevanceReason: 'Direct topic match.',
    },
    wordCountEstimate: 300,
  };
  const { tsxSource } = renderPageTsx({ content, blueprint: {}, siteProfile: {}, entry, slug: entry.keyword });

  assert.match(tsxSource, /Want a deeper framework\? Explore our /);
  assert.match(tsxSource, /LinkedIn Lead Generation Guide/);
  assert.match(tsxSource, /https:\/\/example\.com\/guides\/linkedin-lead-generation-guide/);

  const conclusionIdx = tsxSource.indexOf('Wrap-up text goes here.');
  const resourceIdx = tsxSource.indexOf('Want a deeper framework');
  const ctaIdx = tsxSource.indexOf('className="pseo-cta"');
  assert.ok(conclusionIdx > -1 && resourceIdx > -1 && ctaIdx > -1, 'all three sections must be present in the output');
  assert.ok(conclusionIdx < resourceIdx, 'Resource CTA must come AFTER the Conclusion');
  assert.ok(resourceIdx < ctaIdx, 'Resource CTA must come BEFORE the existing Contact CTA');
});

test('renderPageTsx(): no Resource CTA section at all when resourceCta is null — existing pipeline byte-unaffected (Test 2)', () => {
  const entry = { keyword: 'an unrelated topic', page_type: 'blog' };
  const content = {
    meta: { title: 'x', description: 'x' },
    sections: [{ heading: 'Section', level: 'h2', bodyHtml: '<p>Body.</p>' }],
    faq: [],
    conclusion: { headline: 'Conclusion', bodyHtml: '<p>Wrap-up.</p>' },
    cta: { headline: 'Talk to us', bodyHtml: '<p>Contact us.</p>', primaryActionPath: '/contact' },
    resourceCta: null,
    wordCountEstimate: 300,
  };
  const { tsxSource } = renderPageTsx({ content, blueprint: {}, siteProfile: {}, entry, slug: entry.keyword });
  assert.ok(!tsxSource.includes('Want a deeper framework'));
  // The scoped stylesheet always DEFINES the .pseo-resource-cta CSS rule
  // (same as .pseo-cta always being defined) regardless of whether any page
  // uses it — that's expected and harmless. What must never appear is the
  // actual rendered <section> element for it.
  assert.ok(!tsxSource.includes('className="pseo-resource-cta"'), 'no <section> for the Resource CTA must be rendered when resourceCta is null');
});

test('renderPageTsx(): a page with no resourceCta field at all (older, pre-Phase-2 saved content) renders exactly as before — no crash, no stray section', () => {
  const entry = { keyword: 'an older page', page_type: 'blog' };
  const content = {
    meta: { title: 'x', description: 'x' },
    sections: [{ heading: 'Section', level: 'h2', bodyHtml: '<p>Body.</p>' }],
    faq: [],
    conclusion: { headline: 'Conclusion', bodyHtml: '<p>Wrap-up.</p>' },
    cta: { headline: 'Talk to us', bodyHtml: '<p>Contact us.</p>', primaryActionPath: '/contact' },
    wordCountEstimate: 300,
    // resourceCta key omitted entirely
  };
  const { tsxSource } = renderPageTsx({ content, blueprint: {}, siteProfile: {}, entry, slug: entry.keyword });
  assert.ok(!tsxSource.includes('Want a deeper framework'));
  assert.ok(tsxSource.includes('className="pseo-cta"'), 'the existing company CTA must still render normally');
});

// --- seoValidation.js's validatePage() — the new resourceCta check ---

const ENTRY = { id: 'entry-1', keyword: 'linkedin lead generation for b2b companies' };
const SITE_PROFILE = { existingPages: [{ path: '/', title: 'Home' }, { path: '/contact', title: 'Contact' }] };
const BLUEPRINT = { primaryKeyword: 'linkedin lead generation for b2b companies' };
const FILLER =
  'Our team brings decades of hands-on B2B growth expertise to every engagement, combining disciplined outreach with dependable follow-up and clear reporting throughout the process. Clients rely on us for consistent pipeline growth across industries, and we work closely with sales teams from initial strategy through ongoing optimization.';

function buildValidContent(overrides = {}) {
  return {
    meta: { title: 'How do B2B companies generate leads on LinkedIn?', description: 'A guide to LinkedIn lead generation for B2B companies with tight targeting and reliable follow-up.' },
    answerFirst: `<p>${FILLER}</p>`,
    sections: [
      { heading: 'Why LinkedIn Works for B2B Lead Generation', level: 'h2', bodyHtml: `<p>${FILLER} ${FILLER}</p>` },
      { heading: 'Building a Repeatable Outreach Process', level: 'h2', bodyHtml: `<p>${FILLER} ${FILLER}</p>` },
    ],
    faq: [
      { question: 'How long does LinkedIn lead generation take to show results?', answerHtml: `<p>${FILLER}</p>` },
      { question: 'What makes a LinkedIn outreach message effective?', answerHtml: `<p>${FILLER}</p>` },
    ],
    cta: { headline: 'Get a Free Consultation', body: 'Talk to our team.', primaryActionPath: '/contact', downloadOffer: null },
    internalLinks: [{ toPath: '/', anchorText: 'Home', rationale: 'homepage' }],
    statMarkers: [],
    wordCountEstimate: 500,
    ...overrides,
  };
}

test('validatePage(): a resourceCta with a url matching resource_map is never penalized', () => {
  const result = validatePage({
    content: buildValidContent({
      resourceCta: { title: 'LinkedIn Lead Generation Guide', url: 'https://example.com/guides/linkedin-lead-generation-guide', relevanceReason: 'match' },
    }),
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: 'We help B2B companies generate leads.',
    existingPublishedPages: [],
    resourceMap: MOCK_RESOURCE_MAP,
  });
  const resourceIssues = result.seo.issues.filter((i) => /resourceCta/.test(i));
  assert.equal(resourceIssues.length, 0, `expected no resourceCta issues, got: ${JSON.stringify(resourceIssues)}`);
});

test('validatePage(): resourceCta === null is explicitly NOT an error — missing resources are a normal, valid outcome', () => {
  const result = validatePage({
    content: buildValidContent({ resourceCta: null }),
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: 'We help B2B companies generate leads.',
    existingPublishedPages: [],
    resourceMap: MOCK_RESOURCE_MAP,
  });
  const resourceIssues = result.seo.issues.filter((i) => /resourceCta/.test(i));
  assert.equal(resourceIssues.length, 0);
});

test('validatePage(): flags a resourceCta whose url does NOT match resource_map — the second, independent safety net', () => {
  const result = validatePage({
    content: buildValidContent({
      resourceCta: { title: 'Fake Resource', url: 'https://malicious-or-fake-url.example/test' },
    }),
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: 'We help B2B companies generate leads.',
    existingPublishedPages: [],
    resourceMap: MOCK_RESOURCE_MAP,
  });
  const resourceIssues = result.seo.issues.filter((i) => /resourceCta/.test(i));
  assert.ok(resourceIssues.length > 0, 'expected a flagged issue for an out-of-map resourceCta url');
});

test('validatePage(): omitting resourceMap entirely (a project with no resource page) never crashes and never penalizes a null resourceCta', () => {
  const result = validatePage({
    content: buildValidContent({ resourceCta: null }),
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: 'We help B2B companies generate leads.',
    existingPublishedPages: [],
    // resourceMap intentionally omitted — matches every project created before Phase 1
  });
  const resourceIssues = result.seo.issues.filter((i) => /resourceCta/.test(i));
  assert.equal(resourceIssues.length, 0);
});

// --- pagePlanner.js's planPage() — Test 5: existing project reuse, no re-crawl ---
//
// Uses an INJECTED mock generateTextImpl (aiConfig.generateTextImpl) — no
// real network/AI call. Proves resourceMap (as it would arrive from
// project.resource_map, already stored by Phase 1) reaches the planner
// prompt purely by being passed as a plain argument — planPage() has no
// import of readWebsiteSnapshot()/extractResourcesFromSnapshot() at all
// (confirmed by direct inspection: server/pseo/pagePlanner.js's only import
// is generateText from ../lib/aiProvider.js), so there is structurally no
// way for this call to trigger a re-crawl.

test('planPage(): threads resourceMap (simulating project.resource_map from Phase 1) into the prompt with zero network calls (Test 5 — existing project reuse)', async () => {
  let capturedPrompt = '';
  const mockGenerateTextImpl = async ({ prompt }) => {
    capturedPrompt = prompt;
    return JSON.stringify({
      pageType: 'blog',
      metaTitle: 'How do B2B companies generate leads on LinkedIn?',
      metaDescription: 'x',
      primaryKeyword: 'linkedin lead generation',
      secondaryKeywords: [],
      answerFirst: '',
      outline: [{ heading: 'Section', level: 'h2', purpose: 'x', keyPoints: ['x'], dataOrExample: null }],
      faq: [{ question: 'Q?', answerGuidance: 'A' }],
      internalLinks: [],
      externalCitations: [],
      cta: { headline: 'x', body: 'x', primaryAction: '/contact', downloadOffer: null },
      resourceCta: {
        title: 'LinkedIn Lead Generation Guide',
        url: 'https://example.com/guides/linkedin-lead-generation-guide',
        relevanceReason: 'Direct topic match.',
      },
    });
  };

  const entry = { keyword: 'linkedin lead generation', page_type: 'blog' };
  const blueprint = await planPage({
    entry,
    companyData: 'Acme Corp helps B2B companies grow.',
    siteProfile: {},
    competitorInsights: null,
    aiConfig: { generateTextImpl: mockGenerateTextImpl },
    resourceMap: MOCK_RESOURCE_MAP, // as-if read from project.resource_map — never re-crawled
  });

  assert.match(capturedPrompt, /LinkedIn Lead Generation Guide/, 'the stored resource_map must reach the planner prompt');
  assert.match(capturedPrompt, /https:\/\/example\.com\/guides\/linkedin-lead-generation-guide/);
  assert.deepEqual(blueprint.resourceCta, {
    title: 'LinkedIn Lead Generation Guide',
    url: 'https://example.com/guides/linkedin-lead-generation-guide',
    relevanceReason: 'Direct topic match.',
  });
});

test('planPage(): an empty/omitted resourceMap produces the "none available" prompt line — identical to a project with no resource page (Test 3 / regression check)', async () => {
  let capturedPrompt = '';
  const mockGenerateTextImpl = async ({ prompt }) => {
    capturedPrompt = prompt;
    return JSON.stringify({
      pageType: 'blog', metaTitle: 'x', metaDescription: 'x', primaryKeyword: 'x', secondaryKeywords: [],
      answerFirst: '', outline: [], faq: [], internalLinks: [], externalCitations: [],
      cta: { headline: 'x', body: 'x', primaryAction: '/contact', downloadOffer: null },
      resourceCta: null,
    });
  };
  const entry = { keyword: 'unrelated keyword', page_type: 'blog' };
  const blueprint = await planPage({
    entry,
    companyData: 'Acme Corp.',
    siteProfile: {},
    competitorInsights: null,
    aiConfig: { generateTextImpl: mockGenerateTextImpl },
    // resourceMap intentionally omitted
  });
  assert.match(capturedPrompt, /None available/i);
  assert.equal(blueprint.resourceCta, null);
});
