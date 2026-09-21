import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePage, DEFAULT_VALIDATION_THRESHOLD } from './seoValidation.js';

const ENTRY = { id: 'entry-1', keyword: 'cnc machining services' };
const SITE_PROFILE = { existingPages: [{ path: '/', title: 'Home' }, { path: '/services', title: 'Services' }] };
const BLUEPRINT = { primaryKeyword: 'cnc machining services' };

const FILLER =
  'Our team brings decades of hands-on manufacturing expertise to every project, combining tight tolerances with dependable lead times and clear communication throughout the build process. Clients rely on us for consistent quality across prototype runs and full production volumes alike, and we work closely with engineering teams from initial design review through final inspection.';

function buildValidContent(overrides = {}) {
  return {
    meta: {
      title: 'CNC Machining Services for Aerospace and Industrial Parts',
      description:
        'Precision CNC machining services for aerospace, medical, and industrial clients, with tight tolerances, fast quoting, and reliable lead times.',
    },
    answerFirst: `<p>Our CNC machining services deliver precision-milled and turned parts for aerospace, medical, and industrial clients who need tight tolerances and dependable lead times. ${FILLER}</p>`,
    sections: [
      { heading: 'Why Choose Our CNC Machining Services', level: 'h2', bodyHtml: `<p>${FILLER} ${FILLER}</p>` },
      { heading: 'Materials and Capabilities', level: 'h2', bodyHtml: `<p>${FILLER} ${FILLER}</p>` },
      { heading: 'Quality Assurance', level: 'h3', bodyHtml: `<p>${FILLER}</p>` },
    ],
    faq: [
      { question: 'How fast can you turn around a CNC machining order?', answerHtml: `<p>${FILLER}</p>` },
      { question: 'What materials can you machine?', answerHtml: `<p>${FILLER}</p>` },
    ],
    cta: { headline: 'Get a Free Quote', body: 'Talk to our team about your next project.', primaryActionPath: '/contact', downloadOffer: 'Capabilities Guide' },
    internalLinks: [
      { toPath: '/', anchorText: 'Home', rationale: 'homepage' },
      { toPath: '/services', anchorText: 'Our Services', rationale: 'services page' },
    ],
    statMarkers: [],
    wordCountEstimate: 500,
    ...overrides,
  };
}

const COMPANY_DATA_TEXT = 'We are a family-owned CNC machining shop serving aerospace and industrial clients nationwide.';

test('valid content passes', () => {
  const result = validatePage({
    content: buildValidContent(),
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: COMPANY_DATA_TEXT,
    existingPublishedPages: [],
  });

  assert.equal(result.valid, true);
  assert.equal(result.quality.passed, true);
  assert.equal(result.factual.passed, true);
  assert.equal(result.seo.passed, true);
  assert.equal(result.duplicate.passed, true);
  assert.ok(result.score >= DEFAULT_VALIDATION_THRESHOLD);
  assert.equal(typeof result.validatedAt, 'string');
});

test('empty/incomplete content fails', () => {
  const nullResult = validatePage({ content: null, blueprint: BLUEPRINT, siteProfile: SITE_PROFILE, entry: ENTRY });
  assert.equal(nullResult.valid, false);
  assert.equal(nullResult.score, 0);
  assert.equal(nullResult.quality.passed, false);

  const incompleteResult = validatePage({
    content: { sections: [], faq: [], cta: null },
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
  });
  assert.equal(incompleteResult.valid, false);
  assert.equal(incompleteResult.quality.passed, false);
  assert.ok(incompleteResult.quality.issues.some((i) => i.includes('no content sections found')));
  assert.ok(incompleteResult.quality.issues.some((i) => i.includes('FAQ section is missing')));
});

test('missing SEO elements are detected', () => {
  const content = buildValidContent({
    meta: {},
    internalLinks: [],
  });
  const result = validatePage({ content, blueprint: BLUEPRINT, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });

  assert.equal(result.seo.passed, false);
  assert.ok(result.seo.issues.some((i) => i.includes('meta title is missing')));
  assert.ok(result.seo.issues.some((i) => i.includes('meta description is missing')));
  assert.ok(result.seo.issues.some((i) => i.includes('no internal links found')));
});

test('unsupported factual claims are flagged', () => {
  const content = buildValidContent({
    sections: [
      {
        heading: 'Our Track Record',
        level: 'h2',
        bodyHtml: '<p>We have completed 5000 projects since 1998, with a 99% on-time delivery rate. ' + FILLER + '</p>',
      },
      { heading: 'Materials and Capabilities', level: 'h2', bodyHtml: `<p>${FILLER} ${FILLER}</p>` },
    ],
  });
  // COMPANY_DATA_TEXT contains none of "5000", "1998", or "99%".
  const result = validatePage({ content, blueprint: BLUEPRINT, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });

  assert.equal(result.factual.passed, false);
  assert.ok(result.factual.unsupportedClaims.length >= 3);
  assert.ok(result.factual.unsupportedClaims.some((c) => c.claim.includes('5000')));
  assert.ok(result.factual.unsupportedClaims.some((c) => c.claim.includes('1998')));
  assert.ok(result.factual.unsupportedClaims.some((c) => c.claim.includes('99%')));
  // Never rewrites — the claim text itself is only ever reported, not altered.
  assert.ok(result.factual.unsupportedClaims.every((c) => typeof c.claim === 'string' && typeof c.context === 'string'));
});

test('duplicate content is detected', () => {
  const existingPublishedPages = [
    { id: 'other-1', keyword: 'cnc machining services', title: 'CNC Machining Services (older page)', leadText: 'Older lead text', headings: [] },
  ];
  const result = validatePage({
    content: buildValidContent(),
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: COMPANY_DATA_TEXT,
    existingPublishedPages,
  });

  assert.equal(result.duplicate.passed, false);
  assert.equal(result.duplicate.matches.length, 1);
  assert.equal(result.duplicate.matches[0].matchType, 'exact-keyword');
  assert.equal(result.duplicate.matches[0].entryId, 'other-1');
});

test('similar-but-distinct content is not falsely marked duplicate (shared industry terminology only)', () => {
  const existingPublishedPages = [
    {
      id: 'other-2',
      keyword: 'sheet metal fabrication',
      title: 'Sheet Metal Fabrication for Aerospace Clients',
      leadText: '<p>Custom sheet metal fabrication and welding for aerospace program suppliers nationwide.</p>',
      headings: ['Fabrication Process', 'Welding Certifications'],
    },
  ];
  const result = validatePage({
    content: buildValidContent(),
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: COMPANY_DATA_TEXT,
    existingPublishedPages,
  });

  assert.equal(result.duplicate.matches.length, 0);
  assert.equal(result.duplicate.passed, true);
});

test('missing Knowledge Base does not crash validation', () => {
  const content = buildValidContent({
    sections: [
      { heading: 'Our Track Record', level: 'h2', bodyHtml: `<p>We have completed 5000 projects since 1998. ${FILLER}</p>` },
      { heading: 'Materials and Capabilities', level: 'h2', bodyHtml: `<p>${FILLER} ${FILLER}</p>` },
    ],
  });

  const result = validatePage({ content, blueprint: BLUEPRINT, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: null });

  assert.equal(result.factual.score, 100);
  assert.equal(result.factual.passed, true);
  assert.deepEqual(result.factual.unsupportedClaims, []);
  assert.ok(result.warnings.some((w) => w.includes('No company data available')));
});

test('keyword stuffing is detected', () => {
  const stuffed = 'cnc machining services '.repeat(15); // way over 3% density
  const content = buildValidContent({
    answerFirst: `<p>${stuffed}${FILLER}</p>`,
  });
  const result = validatePage({ content, blueprint: BLUEPRINT, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });

  assert.ok(result.seo.issues.some((i) => i.includes('possible keyword stuffing')));
});

test('canonical/slug consistency — a blueprint primaryKeyword that has drifted from the entry keyword is flagged', () => {
  const content = buildValidContent();
  const driftedBlueprint = { primaryKeyword: 'commercial roofing repair' }; // unrelated to ENTRY.keyword
  const result = validatePage({ content, blueprint: driftedBlueprint, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });

  assert.ok(result.seo.issues.some((i) => i.includes('differs substantially from the entry')));
});

test('FAQ/AEO — very short FAQ answers are flagged as weak for AI-answer/featured-snippet retrieval', () => {
  const content = buildValidContent({
    faq: [
      { question: 'How fast is delivery?', answerHtml: '<p>Fast.</p>' },
      { question: 'What materials?', answerHtml: '<p>Metal.</p>' },
    ],
  });
  const result = validatePage({ content, blueprint: BLUEPRINT, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });

  assert.ok(result.seo.issues.some((i) => i.includes('FAQ answer') && i.includes('AI-answer')));
});

test('image alt coverage — a content <img> with no alt text is flagged; zero images is never penalized', () => {
  const withMissingAlt = buildValidContent({
    sections: [
      { heading: 'Why Choose Our CNC Machining Services', level: 'h2', bodyHtml: `<p>${FILLER}</p><img src="/shop-floor.jpg">` },
      { heading: 'Materials and Capabilities', level: 'h2', bodyHtml: `<p>${FILLER} ${FILLER}</p>` },
    ],
  });
  const resultMissingAlt = validatePage({
    content: withMissingAlt,
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: COMPANY_DATA_TEXT,
  });
  assert.ok(resultMissingAlt.seo.issues.some((i) => i.includes('<img> tag') && i.includes('no (or empty) alt')));

  // The normal case — no <img> tags at all — must never be penalized.
  const resultNoImages = validatePage({
    content: buildValidContent(),
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: COMPANY_DATA_TEXT,
  });
  assert.ok(!resultNoImages.seo.issues.some((i) => i.includes('alt')));
});

test('duplicate check also compares against the site\'s own existing pages, not just other PSEO entries', () => {
  const content = buildValidContent({ meta: { title: 'Home', description: buildValidContent().meta.description } });
  const siteProfileWithMatchingPage = { existingPages: [{ path: '/', title: 'Home' }, { path: '/services', title: 'Services' }] };
  const result = validatePage({
    content,
    blueprint: BLUEPRINT,
    siteProfile: siteProfileWithMatchingPage,
    entry: ENTRY,
    companyDataText: COMPANY_DATA_TEXT,
    existingPublishedPages: [],
  });

  assert.ok(result.duplicate.matches.some((m) => m.matchType === 'existing-site-page' && m.title === 'Home'));
});

test('short/generic site page titles (e.g. "Services") never falsely trigger a site-page duplicate match', () => {
  const result = validatePage({
    content: buildValidContent(), // title: "CNC Machining Services for Aerospace and Industrial Parts"
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE, // existingPages: Home, Services
    entry: ENTRY,
    companyDataText: COMPANY_DATA_TEXT,
    existingPublishedPages: [],
  });

  assert.ok(!result.duplicate.matches.some((m) => m.matchType === 'existing-site-page'));
});

test('entity grounding — an unsupported phone number/email/certification is flagged when a Knowledge Base is provided', () => {
  const content = buildValidContent({
    sections: [
      {
        heading: 'Contact Us',
        level: 'h2',
        bodyHtml: `<p>Call us at (555) 987-6543 or email sales@fabricated-domain.example. We are ISO 14001 certified. ${FILLER}</p>`,
      },
      { heading: 'Materials and Capabilities', level: 'h2', bodyHtml: `<p>${FILLER} ${FILLER}</p>` },
    ],
  });
  const knowledgeBase = {
    contactInformation: { phone: '(555) 123-0000', email: 'hello@realcompany.example' },
    certifications: ['ISO 9001'],
  };
  const result = validatePage({
    content,
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: COMPANY_DATA_TEXT,
    knowledgeBase,
  });

  const types = result.factual.unsupportedClaims.map((c) => c.type);
  assert.ok(types.includes('phone'));
  assert.ok(types.includes('email'));
  assert.ok(types.includes('certification'));
});

test('entity grounding is skipped (not falsely flagged) when no Knowledge Base is provided', () => {
  const content = buildValidContent({
    sections: [
      { heading: 'Contact Us', level: 'h2', bodyHtml: `<p>Call us at (555) 987-6543. ${FILLER}</p>` },
      { heading: 'Materials and Capabilities', level: 'h2', bodyHtml: `<p>${FILLER} ${FILLER}</p>` },
    ],
  });
  const result = validatePage({ content, blueprint: BLUEPRINT, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });

  assert.ok(!result.factual.unsupportedClaims.some((c) => c.type === 'phone'));
});

test('recommendations are populated with actionable, deduped suggestions', () => {
  const content = buildValidContent({ meta: {}, internalLinks: [] });
  const result = validatePage({ content, blueprint: BLUEPRINT, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });

  assert.ok(Array.isArray(result.recommendations));
  assert.ok(result.recommendations.length > 0);
  assert.equal(result.recommendations.length, new Set(result.recommendations).size);
});

test('top-level errors array is empty for valid content and populated when content is missing entirely', () => {
  const validResult = validatePage({
    content: buildValidContent(),
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: COMPANY_DATA_TEXT,
  });
  assert.deepEqual(validResult.errors, []);

  const missingResult = validatePage({ content: null, blueprint: BLUEPRINT, siteProfile: SITE_PROFILE, entry: ENTRY });
  assert.ok(missingResult.errors.length > 0);
});

test('validation failure does not crash the application', () => {
  const evilContent = {
    sections: [{ heading: 'x', level: 'h2', bodyHtml: '<p>fine</p>' }],
    faq: [],
    cta: {},
    get answerFirst() {
      throw new Error('boom from a misbehaving content object');
    },
  };

  let result;
  assert.doesNotThrow(() => {
    result = validatePage({ content: evilContent, blueprint: BLUEPRINT, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });
  });

  assert.equal(result.valid, false);
  assert.equal(result.score, 0);
  assert.ok(result.issues.some((i) => i.includes('failed unexpectedly')));
});

// ---- New checks: word-count target, heading hierarchy, FAQ uniqueness ----

test('content well over the 1,000-1,200 word target is flagged (previously only "too short" was checked)', () => {
  const longFiller = FILLER.repeat(15); // ~15 x ~55 words per section x 3 sections, comfortably past the 1,400 total
  const content = buildValidContent({
    sections: [
      { heading: 'Why Choose Our CNC Machining Services', level: 'h2', bodyHtml: `<p>${longFiller}</p>` },
      { heading: 'Materials and Capabilities', level: 'h2', bodyHtml: `<p>${longFiller}</p>` },
      { heading: 'Quality Assurance', level: 'h3', bodyHtml: `<p>${longFiller}</p>` },
    ],
  });
  const result = validatePage({ content, blueprint: BLUEPRINT, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });

  assert.ok(result.quality.issues.some((i) => i.includes('too long') && i.includes('1,000-1,200')));
});

test('content within the 1,000-1,200 word target is never flagged as too long', () => {
  const result = validatePage({
    content: buildValidContent(), // well under 1,400 words
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: COMPANY_DATA_TEXT,
  });
  assert.ok(!result.quality.issues.some((i) => i.includes('too long')));
});

test('heading hierarchy — an H3 appearing before any H2 is flagged as an orphan', () => {
  const content = buildValidContent({
    sections: [
      { heading: 'A Sub-Point With No Parent H2', level: 'h3', bodyHtml: `<p>${FILLER}</p>` },
      { heading: 'Materials and Capabilities', level: 'h2', bodyHtml: `<p>${FILLER} ${FILLER}</p>` },
    ],
  });
  const result = validatePage({ content, blueprint: BLUEPRINT, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });

  assert.ok(result.quality.issues.some((i) => i.includes('H3-level section') && i.includes('before any H2')));
});

test('heading hierarchy — an H3 nested after its own H2 is never flagged', () => {
  const result = validatePage({
    content: buildValidContent(), // H2, H2, then H3 — correctly nested
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: COMPANY_DATA_TEXT,
  });
  assert.ok(!result.quality.issues.some((i) => i.includes('orphan') || i.includes('before any H2')));
});

test('FAQ uniqueness — a near-duplicate question against another published page is flagged and penalized', () => {
  const existingPublishedPages = [
    {
      id: 'other-3',
      keyword: 'sheet metal fabrication',
      title: 'Sheet Metal Fabrication',
      leadText: 'Custom sheet metal fabrication services.',
      headings: ['Process', 'Certifications'],
      faq: [{ question: 'How fast can you turn around a CNC machining order?' }],
    },
  ];
  const result = validatePage({
    content: buildValidContent(), // has the exact same FAQ question
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: COMPANY_DATA_TEXT,
    existingPublishedPages,
  });

  // A single FAQ-duplicate penalty (15 points) doesn't necessarily fail the
  // whole `duplicate` category on its own (threshold 70) — what matters here
  // is that the match is actually detected and scored, not that this one
  // issue alone flips the category's pass/fail.
  assert.ok(result.duplicate.matches.some((m) => m.matchType === 'faq-duplicate'));
  assert.ok(result.duplicate.issues.some((i) => i.includes('FAQ question') && i.includes('near-duplicate')));
  assert.ok(result.duplicate.score < 100);
});

test('FAQ uniqueness — genuinely different FAQ questions across pages are never flagged', () => {
  const existingPublishedPages = [
    {
      id: 'other-4',
      keyword: 'sheet metal fabrication',
      title: 'Sheet Metal Fabrication',
      leadText: 'Custom sheet metal fabrication services.',
      headings: [],
      faq: [{ question: 'What welding certifications do you hold?' }, { question: 'Do you offer powder coating?' }],
    },
  ];
  const result = validatePage({
    content: buildValidContent(),
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: COMPANY_DATA_TEXT,
    existingPublishedPages,
  });

  assert.ok(!result.duplicate.matches.some((m) => m.matchType === 'faq-duplicate'));
});

// ---- SEO-manager-driven pipeline fix: generic openers, duplicate FAQ
// headings, and H1-as-question ----

test('content.answerFirst is never scored — no penalty for a "generic opener," missing, or otherwise, since it is never rendered', () => {
  const content = buildValidContent({
    answerFirst: `<p>Learning how to choose CNC machining services starts with understanding your tolerances. ${FILLER}</p>`,
  });
  const result = validatePage({ content, blueprint: BLUEPRINT, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });

  assert.ok(!result.quality.issues.some((i) => i.includes('generic introductory language')));
});

test('a direct-answer opening (no generic opener) is never flagged', () => {
  const result = validatePage({
    content: buildValidContent(), // starts with "Our CNC machining services deliver..."
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: COMPANY_DATA_TEXT,
  });
  assert.ok(!result.quality.issues.some((i) => i.includes('generic introductory language')));
});

test('an FAQ-shaped body section (duplicating the dedicated FAQ array) is flagged', () => {
  const content = buildValidContent({
    sections: [
      { heading: 'Why Choose Our CNC Machining Services', level: 'h2', bodyHtml: `<p>${FILLER}</p>` },
      { heading: 'Frequently Asked Questions About CNC Machining', level: 'h2', bodyHtml: `<p>${FILLER}</p>` },
    ],
  });
  const result = validatePage({ content, blueprint: BLUEPRINT, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });

  assert.ok(result.quality.issues.some((i) => i.includes('duplicate the FAQ heading')));
});

test('normal body sections with no FAQ-shaped heading are never flagged for FAQ duplication', () => {
  const result = validatePage({
    content: buildValidContent(),
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: COMPANY_DATA_TEXT,
  });
  assert.ok(!result.seo.issues.some((i) => i.includes('duplicate the FAQ heading')));
  assert.ok(!result.quality.issues.some((i) => i.includes('duplicate the FAQ heading')));
});

// H1-as-a-question is deliberately NOT validated at all anymore (reverted):
// the H1 is no longer content.meta.title — both renderers now derive it
// deterministically from entry.keyword (see staticPageRenderer.js's
// toTitleCase()), so there's nothing left for an AI-output validator to
// catch. These tests confirm a non-question meta.title never gets flagged
// or fails validation, for any page type.
test('a non-question meta.title is never flagged or hard-failed, on any page type (H1 is derived from entry.keyword, not meta.title, so this is not a validation concern anymore)', () => {
  const content = buildValidContent({ meta: { title: 'CNC Machining Services Overview', description: buildValidContent().meta.description } });
  for (const pageType of ['blog', 'article', 'guide', 'comparison', 'landing', undefined]) {
    const result = validatePage({
      content,
      blueprint: { primaryKeyword: 'cnc machining services', pageType },
      siteProfile: SITE_PROFILE,
      entry: ENTRY,
      companyDataText: COMPANY_DATA_TEXT,
    });
    assert.equal(result.valid, true, `pageType=${pageType} should not affect validity`);
    assert.equal(result.errors.length, 0);
    assert.ok(!result.seo.issues.some((i) => i.includes('not phrased as a question')));
  }
});

// ---- Editorial-instruction leak (SEO-manager-driven fix) ----

test('an internal editorial/production instruction leaking into a section is flagged', () => {
  const content = buildValidContent({
    sections: [
      { heading: 'Why Choose Our CNC Machining Services', level: 'h2', bodyHtml: `<p>${FILLER}</p>` },
      { heading: 'Materials and Capabilities', level: 'h2', bodyHtml: `<p>${FILLER} Before publication, require review by a named engineering specialist.</p>` },
    ],
  });
  const result = validatePage({ content, blueprint: BLUEPRINT, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });

  assert.ok(result.quality.issues.some((i) => i.includes('editorial/production instruction')));
});

test('normal body content with no editorial-instruction phrasing is never flagged', () => {
  const result = validatePage({
    content: buildValidContent(),
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: COMPANY_DATA_TEXT,
  });
  assert.ok(!result.quality.issues.some((i) => i.includes('editorial/production instruction')));
});

test('FAQ uniqueness — a page is never compared against its own FAQ (self-match excluded)', () => {
  const existingPublishedPages = [
    {
      id: ENTRY.id, // the SAME entry as the one being validated
      keyword: ENTRY.keyword,
      title: 'CNC Machining Services',
      leadText: '',
      headings: [],
      faq: [{ question: 'How fast can you turn around a CNC machining order?' }],
    },
  ];
  const result = validatePage({
    content: buildValidContent(),
    blueprint: BLUEPRINT,
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: COMPANY_DATA_TEXT,
    existingPublishedPages,
  });

  assert.ok(!result.duplicate.matches.some((m) => m.matchType === 'faq-duplicate'));
});

// ---- internal linking: 4-6 target + repeated anchor text (siteProfile/design-matching follow-up) ----

// A site with plenty of real pages available — unlike SITE_PROFILE above
// (only 2 pages), so the "fewer than 4-6" penalty is actually reachable in
// these tests without being masked by "the site doesn't have enough real
// pages to link to anyway."
const RICH_SITE_PROFILE = {
  existingPages: [
    { path: '/', title: 'Home' },
    { path: '/services', title: 'Services' },
    { path: '/about', title: 'About' },
    { path: '/contact', title: 'Contact' },
    { path: '/pricing', title: 'Pricing' },
    { path: '/case-studies', title: 'Case Studies' },
  ],
};

test('internal links: fewer than 4 links is penalized (soft, scored) when the site has enough real pages to have reached 4', () => {
  const content = buildValidContent({
    internalLinks: [
      { toPath: '/', anchorText: 'Home', rationale: 'homepage' },
      { toPath: '/services', anchorText: 'Our Services', rationale: 'services page' },
    ],
  });
  const result = validatePage({ content, blueprint: BLUEPRINT, siteProfile: RICH_SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });
  assert.ok(result.seo.issues.some((i) => i.includes('only 2 internal link(s) — target is at least 4')));
});

test('internal links: fewer than 4 links is NOT penalized when the site genuinely does not have 4 real pages to link to (never faults a thin site)', () => {
  const content = buildValidContent({
    internalLinks: [{ toPath: '/', anchorText: 'Home', rationale: 'homepage' }],
  });
  // SITE_PROFILE (module-level, above) has only 2 real pages total ('/' and '/services')
  const result = validatePage({ content, blueprint: BLUEPRINT, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });
  assert.ok(!result.seo.issues.some((i) => i.includes('target is at least 4')));
});

test('internal links: 4 or more links against a rich site is never penalized for count', () => {
  const content = buildValidContent({
    internalLinks: [
      { toPath: '/', anchorText: 'Home', rationale: 'homepage' },
      { toPath: '/services', anchorText: 'Our Services', rationale: 'services page' },
      { toPath: '/about', anchorText: 'About Our Team', rationale: 'about page' },
      { toPath: '/pricing', anchorText: 'View Pricing', rationale: 'pricing page' },
    ],
  });
  const result = validatePage({ content, blueprint: BLUEPRINT, siteProfile: RICH_SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });
  assert.ok(!result.seo.issues.some((i) => i.includes('target is at least 4')));
});

test('internal links: the exact same anchor text reused across two links is flagged, distinct anchor text is not', () => {
  const contentWithRepeat = buildValidContent({
    internalLinks: [
      { toPath: '/', anchorText: 'Click here', rationale: 'homepage' },
      { toPath: '/services', anchorText: 'Click here', rationale: 'services page' },
      { toPath: '/about', anchorText: 'About Our Team', rationale: 'about page' },
      { toPath: '/pricing', anchorText: 'View Pricing', rationale: 'pricing page' },
    ],
  });
  const repeatResult = validatePage({ content: contentWithRepeat, blueprint: BLUEPRINT, siteProfile: RICH_SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });
  assert.ok(repeatResult.seo.issues.some((i) => i.includes('anchor text value(s) reused') && i.includes('"click here" (2x)')));

  const contentAllDistinct = buildValidContent({
    internalLinks: [
      { toPath: '/', anchorText: 'Home', rationale: 'homepage' },
      { toPath: '/services', anchorText: 'Our Services', rationale: 'services page' },
      { toPath: '/about', anchorText: 'About Our Team', rationale: 'about page' },
      { toPath: '/pricing', anchorText: 'View Pricing', rationale: 'pricing page' },
    ],
  });
  const distinctResult = validatePage({ content: contentAllDistinct, blueprint: BLUEPRINT, siteProfile: RICH_SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });
  assert.ok(!distinctResult.seo.issues.some((i) => i.includes('anchor text value(s) reused')));
});
