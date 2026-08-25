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

test('a generic introductory opener (instead of a direct answer) is flagged', () => {
  const content = buildValidContent({
    answerFirst: `<p>Learning how to choose CNC machining services starts with understanding your tolerances. ${FILLER}</p>`,
  });
  const result = validatePage({ content, blueprint: BLUEPRINT, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });

  assert.ok(result.quality.issues.some((i) => i.includes('generic introductory language')));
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

test('H1-as-question is a HARD requirement: an informational page with a non-question title FAILS validation outright, even though everything else is otherwise perfect', () => {
  const content = buildValidContent({ meta: { title: 'CNC Machining Services Overview', description: buildValidContent().meta.description } });
  const informationalBlueprint = { primaryKeyword: 'cnc machining services', pageType: 'blog' };
  const result = validatePage({ content, blueprint: informationalBlueprint, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });

  // The whole point of this test: a single, narrow scored penalty (15/100
  // inside just the `seo` category, itself only 30% of the overall weighted
  // score) mathematically cannot drop the overall score below the 70
  // threshold when every other category is otherwise perfect — confirmed by
  // direct calculation before this fix. `valid` must still be false, because
  // `errors` now gates it directly, independent of the score.
  assert.equal(result.valid, false, 'a non-question H1 on an informational page must fail validation, not just lose a few points');
  assert.ok(result.score >= DEFAULT_VALIDATION_THRESHOLD, 'sanity check: the weighted score alone would otherwise still pass, proving the hard gate is what actually catches this');
  assert.ok(result.errors.some((e) => e.includes('not phrased as a question')));
  assert.ok(result.seo.issues.some((i) => i.includes('not phrased as a question')));
});

test('H1-as-question: a question-form title on an informational page passes cleanly', () => {
  const content = buildValidContent({
    meta: { title: 'How Should Aerospace Buyers Choose a CNC Machining Partner?', description: buildValidContent().meta.description },
  });
  const informationalBlueprint = { primaryKeyword: 'cnc machining services', pageType: 'blog' };
  const result = validatePage({ content, blueprint: informationalBlueprint, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });

  assert.equal(result.valid, true);
  assert.equal(result.errors.length, 0);
  assert.ok(!result.seo.issues.some((i) => i.includes('not phrased as a question')));
});

test('H1-as-question: a question-form title WITHOUT a trailing "?" still passes (not a literal question-mark check)', () => {
  const content = buildValidContent({
    meta: { title: 'How Should Aerospace Buyers Choose a CNC Machining Partner', description: buildValidContent().meta.description },
  });
  const informationalBlueprint = { primaryKeyword: 'cnc machining services', pageType: 'blog' };
  const result = validatePage({ content, blueprint: informationalBlueprint, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });

  assert.equal(result.valid, true);
  assert.ok(!result.seo.issues.some((i) => i.includes('not phrased as a question')));
});

test('H1-as-question: a non-question title on a comparison/landing page type is never flagged (do not force a question mark)', () => {
  const content = buildValidContent(); // "CNC Machining Services for Aerospace and Industrial Parts" — not a question
  const comparisonBlueprint = { primaryKeyword: 'cnc machining services', pageType: 'comparison' };
  const result = validatePage({ content, blueprint: comparisonBlueprint, siteProfile: SITE_PROFILE, entry: ENTRY, companyDataText: COMPANY_DATA_TEXT });

  assert.equal(result.valid, true);
  assert.equal(result.errors.length, 0);
  assert.ok(!result.seo.issues.some((i) => i.includes('not phrased as a question')));
});

test('H1-as-question: no pageType at all (legacy blueprint) is never flagged', () => {
  const result = validatePage({
    content: buildValidContent(),
    blueprint: BLUEPRINT, // { primaryKeyword: ... } — no pageType
    siteProfile: SITE_PROFILE,
    entry: ENTRY,
    companyDataText: COMPANY_DATA_TEXT,
  });
  assert.equal(result.valid, true);
  assert.equal(result.errors.length, 0);
  assert.ok(!result.seo.issues.some((i) => i.includes('not phrased as a question')));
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
