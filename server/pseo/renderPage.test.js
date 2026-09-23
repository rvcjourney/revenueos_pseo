import test from 'node:test';
import assert from 'node:assert/strict';
import { renderPageTsx, resolveColorExpr } from './renderPage.js';
import { buildDesignProfile } from './themeResolution.js';

// No test file existed for this module before this pass. These tests pin
// down the SEO-manager-driven pipeline fixes: no separately-styled
// answer-first lead block, exactly one <h1> which is ALWAYS the primary
// keyword/topic (never an AI-invented question), and bold (<strong>) FAQ
// question markup — plus that the pre-existing FAQ-heading dedup filter
// still works. entry.keyword is natural language with spaces (the real
// shape planning produces — the URL slug is derived FROM this, not the other
// way around), matching the SEO manager's own example exactly.

const ENTRY = { keyword: 'how to identify growth gaps in a manufacturing business', page_type: 'blog' };

function buildContent(overrides = {}) {
  return {
    // Deliberately DIFFERENT from entry.keyword — proves the H1 comes from
    // entry.keyword, not this AI-generated field, which real generations
    // have been confirmed to drift into an unrelated H2-style question.
    meta: { title: 'What does a manufacturing growth gap look like?', description: 'A guide.' },
    answerFirst: '<p>Manufacturers should identify sales growth gaps by measuring where performance first falls below target.</p>',
    sections: [
      { heading: 'What Is the Five-Gap Framework?', level: 'h2', bodyHtml: '<p>Body text.</p>' },
      { heading: 'How to Measure Each Gap', level: 'h2', bodyHtml: '<p>More body text.</p>' },
    ],
    faq: [
      { question: 'What is the fastest way to find a sales gap?', answerHtml: '<p>Start with conversion data.</p>' },
      { question: 'How often should this be reviewed?', answerHtml: '<p>Quarterly, at minimum.</p>' },
    ],
    cta: { headline: 'Ready to grow?', bodyHtml: '<p>Talk to us.</p>', primaryActionPath: '/contact' },
    wordCountEstimate: 500,
    ...overrides,
  };
}

test('never renders content.answerFirst, even if an older saved entry still has one — no starting paragraph between H1 and the first H2', () => {
  const { tsxSource } = renderPageTsx({ content: buildContent(), blueprint: {}, siteProfile: {}, entry: ENTRY, slug: ENTRY.keyword });
  assert.ok(!tsxSource.includes('pseo-lead'), 'the generated page must not contain any pseo-lead class or styling hook');
  assert.ok(!tsxSource.includes('Manufacturers should identify sales growth gaps'), 'answerFirst text must never render, per explicit client direction');
});

test('renders exactly one <h1> even if a stray h1-level entry survives into content.sections', () => {
  const content = buildContent({
    sections: [
      { heading: 'A Stray H1-Level Entry', level: 'h1', bodyHtml: '<p>Should never become a second h1.</p>' },
      { heading: 'What Is the Five-Gap Framework?', level: 'h2', bodyHtml: '<p>Body text.</p>' },
    ],
  });
  const { tsxSource } = renderPageTsx({ content, blueprint: {}, siteProfile: {}, entry: ENTRY, slug: ENTRY.keyword });
  const h1Count = (tsxSource.match(/<h1[\s>]/g) || []).length;
  assert.equal(h1Count, 1, `expected exactly one <h1>, found ${h1Count}`);
});

test('H1 is the title-cased primary keyword/topic, never the AI-generated meta title — SEO manager\'s exact example', () => {
  const { tsxSource } = renderPageTsx({ content: buildContent(), blueprint: {}, siteProfile: {}, entry: ENTRY, slug: ENTRY.keyword });
  assert.match(tsxSource, /<h1>\{"How to Identify Growth Gaps in a Manufacturing Business"\}<\/h1>/);
  // content.meta.title legitimately still reaches the <title>/Helmet tag
  // (that's a separate, still-AI-written SEO concern) — the requirement is
  // only that it's never the <h1> content.
  assert.ok(!/<h1>\{"What does a manufacturing growth gap look like\?"\}/.test(tsxSource), 'the AI-generated meta.title must never become the H1');
});

test('changing the keyword changes the H1 accordingly (generic, not hardcoded to one example)', () => {
  const otherEntry = { keyword: 'what is the best crm software for real estate companies', page_type: 'blog' };
  const { tsxSource } = renderPageTsx({ content: buildContent(), blueprint: {}, siteProfile: {}, entry: otherEntry, slug: otherEntry.keyword });
  assert.match(tsxSource, /<h1>\{"What Is the Best Crm Software for Real Estate Companies"\}<\/h1>/);
});

test('H1 preserves an all-caps acronym from entry.keyword (Bug #2 fix — confirmed production regression: "AI company search" rendered H1 "Ai Company Search")', () => {
  const acronymEntry = { keyword: 'AI company search', page_type: 'blog' };
  const { tsxSource } = renderPageTsx({ content: buildContent(), blueprint: {}, siteProfile: {}, entry: acronymEntry, slug: acronymEntry.keyword });
  assert.match(tsxSource, /<h1>\{"AI Company Search"\}<\/h1>/);
  assert.ok(!/<h1>\{"Ai Company Search"\}<\/h1>/.test(tsxSource));
});

test('FAQ questions are wrapped in semantic <strong> markup', () => {
  const { tsxSource } = renderPageTsx({ content: buildContent(), blueprint: {}, siteProfile: {}, entry: ENTRY, slug: ENTRY.keyword });
  assert.match(tsxSource, /<summary><strong>\{"What is the fastest way to find a sales gap\?"\}<\/strong><\/summary>/);
});

test('renders exactly one FAQ section even if a duplicate FAQ heading survives into content.sections', () => {
  const content = buildContent({
    sections: [
      { heading: 'What Is the Five-Gap Framework?', level: 'h2', bodyHtml: '<p>Body text.</p>' },
      { heading: 'Frequently Asked Questions About Growth Gaps', level: 'h2', bodyHtml: '<p>This should be dropped.</p>' },
    ],
  });
  const { tsxSource } = renderPageTsx({ content, blueprint: {}, siteProfile: {}, entry: ENTRY, slug: ENTRY.keyword });
  // The real content.faq section's own heading legitimately appears twice
  // (an aria-label mirroring the visible <h2> text — normal accessibility
  // practice, not the bug) — so the actual assertion is that the DUPLICATE
  // section's own distinguishing text never appears at all, and only one
  // real <h2>"Frequently Asked Questions"</h2> heading exists.
  const h2FaqHeadingCount = (tsxSource.match(/<h2>\{"Frequently Asked Questions"\}<\/h2>/g) || []).length;
  assert.equal(h2FaqHeadingCount, 1, `expected exactly one FAQ <h2>, found ${h2FaqHeadingCount}`);
  assert.ok(!tsxSource.includes('Frequently Asked Questions About Growth Gaps'), 'the duplicate section heading must be dropped');
  assert.ok(!tsxSource.includes('This should be dropped'));
});

test('page structure order: H1, straight into H2 sections (no paragraph in between), then FAQ, then CTA', () => {
  const { tsxSource } = renderPageTsx({ content: buildContent(), blueprint: {}, siteProfile: {}, entry: ENTRY, slug: ENTRY.keyword });
  const h1Idx = tsxSource.indexOf('<h1');
  const sectionIdx = tsxSource.indexOf('What Is the Five-Gap Framework?');
  const faqIdx = tsxSource.indexOf('Frequently Asked Questions');
  const ctaIdx = tsxSource.indexOf('Ready to grow?');
  assert.ok(h1Idx < sectionIdx, 'H1 must come before the H2 sections');
  assert.ok(sectionIdx < faqIdx, 'H2 sections must come before the FAQ section');
  assert.ok(faqIdx < ctaIdx, 'FAQ section must come before the CTA');
});

// resolveColorExpr() — the token-selection fix. A modern shadcn/
// Tailwind-v4 site (e.g. client-motsb2b) commonly defines a color role
// TWICE: a bare "H S% L%" component triplet (not a valid CSS color on its
// own) and a wrapped semantic alias (hsl(var(--bare))) for the same role.
// The renderer must always emit valid CSS regardless of which form(s) a
// given site actually has.
test('resolveColorExpr: prefers the already-wrapped color-* alias over a co-existing raw HSL triplet', () => {
  const props = {
    'color-primary': 'hsl(var(--primary))',
    primary: '6 64% 49%', // raw components — NOT usable as a bare var() reference
  };
  assert.equal(resolveColorExpr(props, ['color-primary', 'primary', 'accent'], '#27272a'), 'var(--color-primary)');
});

test('resolveColorExpr: wraps a raw HSL component triplet in hsl(...) when no wrapped alias exists at all', () => {
  const props = { foreground: '40 13% 93%' };
  assert.equal(resolveColorExpr(props, ['color-foreground', 'foreground', 'text'], 'inherit'), 'hsl(var(--foreground))');
});

test('resolveColorExpr: a comma-separated HSL triplet is detected and wrapped the same way', () => {
  const props = { border: '180, 4%, 17%' };
  assert.equal(resolveColorExpr(props, ['color-border', 'border'], 'rgba(0,0,0,0.1)'), 'hsl(var(--border))');
});

test('resolveColorExpr: an already-valid color value (hex, rgb(), keyword) is referenced as-is, never re-wrapped', () => {
  const props = { primary: '#CD3E2D', foreground: 'rgb(20, 20, 20)', border: 'transparent' };
  assert.equal(resolveColorExpr(props, ['color-primary', 'primary'], '#27272a'), 'var(--primary)');
  assert.equal(resolveColorExpr(props, ['color-foreground', 'foreground'], 'inherit'), 'var(--foreground)');
  assert.equal(resolveColorExpr(props, ['color-border', 'border'], 'rgba(0,0,0,0.1)'), 'var(--border)');
});

test('resolveColorExpr: falls through to the next candidate name when the first is missing', () => {
  const props = { accent: '6 64% 49%' };
  assert.equal(resolveColorExpr(props, ['color-primary', 'primary', 'accent'], '#27272a'), 'hsl(var(--accent))');
});

test('resolveColorExpr: returns the literal fallback, never a var() reference, when nothing usable is found', () => {
  assert.equal(resolveColorExpr({}, ['color-primary', 'primary'], '#27272a'), '#27272a');
  assert.equal(resolveColorExpr({ primary: '' }, ['color-primary', 'primary'], '#27272a'), '#27272a');
});

test('renderPageTsx: a real shadcn/Tailwind-v4 token set (client-motsb2b shape) never emits an unwrapped raw HSL triplet as a CSS value', () => {
  const themeTokens = {
    customProperties: {
      'color-primary': 'hsl(var(--primary))',
      'color-foreground': 'hsl(var(--foreground))',
      'color-card': 'hsl(var(--card))',
      'color-border': 'hsl(var(--border))',
      'color-muted-foreground': 'hsl(var(--muted-foreground))',
      primary: '6 64% 49%',
      foreground: '40 13% 93%',
      card: '180 5% 9%',
      border: '180 4% 17%',
      'muted-foreground': '180 4% 55%',
    },
  };
  // Matches how a real caller builds siteProfile today (readSite.js's
  // detectRepoChrome() computes designProfile once via buildDesignProfile()
  // and threads it through) — renderPageTsx() itself no longer re-derives
  // anything from raw themeTokens.customProperties.
  const siteProfile = { themeTokens, designProfile: buildDesignProfile(themeTokens) };
  const { tsxSource } = renderPageTsx({ content: buildContent(), blueprint: {}, siteProfile, entry: ENTRY, slug: ENTRY.keyword });
  // The bug this fixes: `var(--primary)` etc. substituting a bare "H S% L%"
  // triplet is invalid CSS and gets silently dropped by the browser.
  assert.ok(!tsxSource.includes('var(--primary)'), 'must not reference the raw, unwrapped --primary token directly');
  assert.ok(!tsxSource.includes('var(--foreground)'), 'must not reference the raw, unwrapped --foreground token directly');
  assert.ok(!tsxSource.includes('var(--card)'), 'must not reference the raw, unwrapped --card token directly');
  assert.ok(!tsxSource.includes('var(--border)'), 'must not reference the raw, unwrapped --border token directly');
  assert.ok(!tsxSource.includes('var(--muted-foreground)'), 'must not reference the raw, unwrapped --muted-foreground token directly');
  // The wrapped semantic aliases should be used instead.
  assert.ok(tsxSource.includes('var(--color-primary)'));
  assert.ok(tsxSource.includes('var(--color-foreground)'));
});

// Table border CSS (smart-routing renderer) — buildScopedStyleBlock() had no
// table/th/td/thead rule at all: an AI-written <table> (contentWriter.js
// already emits correct, semantic <thead>/<tbody>/<th>/<td> markup — this
// fix never touches that) rendered with correct content but no visible
// grid lines, since the destination site's own base stylesheet strips
// default browser table borders. Confirmed on a real published page
// (motsb2b.com) before this fix. staticPageRenderer.js already had this
// exact rule set for its own two templates; this ports the same fix to the
// separate smart-routing/renderPageTsx() pipeline, using this file's own
// design-token variables (borderVar/cardBgVar) rather than hardcoded hex
// literals, consistent with every other rule in buildScopedStyleBlock().
test('renderPageTsx: emits scoped table/th/td/thead border CSS under .pseo-content, with sensible fallback values when no site colors are detected', () => {
  const { tsxSource } = renderPageTsx({ content: buildContent(), blueprint: {}, siteProfile: {}, entry: ENTRY, slug: ENTRY.keyword });
  assert.match(tsxSource, /\.pseo-content table \{[^}]*width: 100%;[^}]*border-collapse: collapse;[^}]*margin: 1\.75rem 0;[^}]*font-size: 0\.95rem;[^}]*\}/);
  assert.match(tsxSource, /\.pseo-content th,\\n\.pseo-content td \{[^}]*border: 1px solid rgba\(255,255,255,0\.12\);[^}]*padding: 0\.65rem 0\.9rem;[^}]*text-align: left;[^}]*vertical-align: top;[^}]*\}/);
  assert.match(tsxSource, /\.pseo-content thead th \{[^}]*background: rgba\(255,255,255,0\.04\);[^}]*font-weight: 700;[^}]*\}/);
});

test('renderPageTsx: table border/header-background CSS reuses the SAME detected site color tokens as the rest of the page, never hardcoded hex literals', () => {
  const themeTokens = {
    customProperties: {
      'color-card': 'hsl(var(--card))',
      'color-border': 'hsl(var(--border))',
      card: '180 5% 9%',
      border: '180 4% 17%',
    },
  };
  const siteProfile = { themeTokens, designProfile: buildDesignProfile(themeTokens) };
  const { tsxSource } = renderPageTsx({ content: buildContent(), blueprint: {}, siteProfile, entry: ENTRY, slug: ENTRY.keyword });
  assert.ok(tsxSource.includes('border: 1px solid var(--color-border);'), 'th/td border must reuse the site\'s own detected border token');
  assert.ok(tsxSource.includes('background: var(--color-card);'), 'thead th background must reuse the site\'s own detected card token');
  // Never the raw, unwrapped HSL triplet directly (the same invalid-CSS bug
  // the tests above already guard against for every other rule).
  assert.ok(!tsxSource.includes('border: 1px solid var(--border);'));
  assert.ok(!tsxSource.includes('background: var(--card);'));
});
