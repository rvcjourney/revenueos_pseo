import test from 'node:test';
import assert from 'node:assert/strict';
import { validateContentPreferences, checkPreferencesSupported, presentationCapabilities, readContentPreferences } from './contentPreferences.js';
import { resolvePresentation, isDefaultPresentation, buildInteractiveHtml } from './pageLayout.js';
import { renderContentBodyHtml, renderStaticHtmlPage } from './staticPageRenderer.js';
import { renderPageTsx } from './renderPage.js';
import { generateNextjsPage } from './nextjsComponentGenerator.js';
import { effectiveWordCountTarget } from './publishEntry.js';

const CONTENT = {
  meta: { title: 'Lead Generation Guide', description: 'd' },
  sections: [
    { heading: 'What it is', level: 'h2', bodyHtml: '<p>ANSWER FIRST.</p>' },
    { heading: 'How it works', level: 'h2', bodyHtml: '<p>Works.</p>' },
    { heading: 'Detail', level: 'h3', bodyHtml: '<p>Detail.</p>' },
    { heading: 'Measuring results', level: 'h2', bodyHtml: '<p>Measure.</p>' },
  ],
  faq: [{ question: 'Q?', answerHtml: '<p>A.</p>' }],
  conclusion: { headline: 'Conclusion', bodyHtml: '<p>End.</p>' },
  cta: {
    headline: 'Book a growth diagnosis',
    bodyHtml: '<p>Talk to our team.</p>',
    primaryActionPath: '/contact',
    interactive: { questions: [{ question: 'What is your biggest challenge?', choices: [{ label: 'More leads', path: '/services/lead-generation' }, { label: 'Better conversion', path: '/contact' }, { label: 'Evil', path: 'javascript:alert(1)' }] }] },
  },
};
const ENTRY = { keyword: 'Lead Generation Guide' };
const project = (prefs) => ({ content_preferences: prefs });
const withPresentation = (prefs, method) => {
  const presentation = resolvePresentation(project(prefs), method, CONTENT);
  return isDefaultPresentation(presentation) ? CONTENT : { ...CONTENT, presentation };
};
const TS = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z|Published \d{4}-\d{2}-\d{2}/g;
const strip = (s) => s.replace(TS, '<ts>');
const RENDERERS = {
  wordpress: (c) => renderContentBodyHtml(c),
  static: (c) => strip(renderStaticHtmlPage({ content: c, entry: ENTRY }).html),
  react: (c) => strip(renderPageTsx({ content: c, blueprint: {}, siteProfile: {}, entry: ENTRY, slug: 'k' }).tsxSource),
  next: (c) => strip(generateNextjsPage({ layout: {}, slug: 'k', content: c, entry: ENTRY }).code),
};
const count = (s, re) => (s.match(re) || []).length;

// ---- preferences schema ----

test('contentPreferences: TOC / CTA / word count validate; defaults are dropped; legacy image values stay valid', () => {
  assert.deepEqual(validateContentPreferences({ toc: { placement: 'default' }, cta: { placement: 'default', mode: 'default' }, images: { mode: 'default' } }).value, null);
  assert.deepEqual(validateContentPreferences({ toc: { placement: 'left' }, cta: { placement: 'sidebar', mode: 'interactive' }, wordCountTarget: { min: 800, max: 1200 } }).value, {
    toc: { placement: 'left' },
    cta: { placement: 'sidebar', mode: 'interactive' },
    wordCountTarget: { min: 800, max: 1200 },
  });
  assert.deepEqual(readContentPreferences(project({ images: { mode: 'custom', count: 2 } })), { images: { mode: 'custom', count: 2 } });
  for (const bad of [
    { toc: { placement: 'top' } },
    { toc: { placement: 'left', sticky: true } },
    { cta: { placement: 'popup' } },
    { cta: { mode: 'chatbot' } },
    { wordCountTarget: { min: 50, max: 100 } },
    { wordCountTarget: { min: 1000, max: 1000 } },
    { layout: 'x' },
  ]) {
    assert.equal(validateContentPreferences(bad).valid, false, JSON.stringify(bad));
  }
});

test('capabilities: WordPress blocks only the floating CTA; every other method supports every option', () => {
  assert.equal(presentationCapabilities('wordpress').ctaPlacement.floating, false);
  assert.equal(presentationCapabilities('wordpress').toc.left, true);
  assert.equal(presentationCapabilities('wordpress').ctaPlacement.sidebar, true);
  for (const m of ['github', 'vercel', 'vps']) assert.equal(presentationCapabilities(m).ctaPlacement.floating, true, m);
  assert.match(checkPreferencesSupported({ cta: { placement: 'floating' } }, 'wordpress'), /WordPress/);
  assert.equal(checkPreferencesSupported({ cta: { placement: 'floating' } }, 'github'), null);
  assert.equal(checkPreferencesSupported({ toc: { placement: 'right' }, cta: { placement: 'sidebar' } }, 'wordpress'), null);
});

test('word count: the page value wins, else the project preference, else default (null)', () => {
  assert.deepEqual(effectiveWordCountTarget({ word_count_target: { min: 1800, max: 2500 } }, project({ wordCountTarget: { min: 800, max: 1200 } })), { min: 1800, max: 2500 });
  assert.deepEqual(effectiveWordCountTarget({ word_count_target: null }, project({ wordCountTarget: { min: 800, max: 1200 } })), { min: 800, max: 1200 });
  assert.equal(effectiveWordCountTarget({}, project(null)), null);
});

// ---- resolution ----

test('resolvePresentation: default/null → default; sidebar CTA without sidebar TOC → end; WordPress floating → end; interactive without questions → standard', () => {
  assert.ok(isDefaultPresentation(resolvePresentation(project(null), 'github', CONTENT)));
  assert.ok(isDefaultPresentation(resolvePresentation(project({ cta: { placement: 'end' } }), 'github', CONTENT)), 'end of article = existing position');
  const noToc = resolvePresentation(project({ toc: { placement: 'none' }, cta: { placement: 'sidebar' } }), 'github', CONTENT);
  assert.equal(noToc.cta, 'end');
  assert.match(noToc.notes.join(), /needs a left\/right sidebar TOC/);
  const wpFloat = resolvePresentation(project({ cta: { placement: 'floating' } }), 'wordpress', CONTENT);
  assert.equal(wpFloat.cta, 'end');
  const noQuestions = resolvePresentation(project({ cta: { mode: 'interactive' } }), 'github', { ...CONTENT, cta: { ...CONTENT.cta, interactive: null } });
  assert.equal(noQuestions.ctaMode, 'standard');
  assert.ok(isDefaultPresentation(noQuestions));
});

// ---- rendering ----

test('default preferences → every renderer output is byte-identical to no preferences at all', () => {
  for (const [name, render] of Object.entries(RENDERERS)) {
    assert.equal(render(withPresentation(null, 'github')), render(CONTENT), name);
    assert.equal(render(withPresentation({ toc: { placement: 'default' }, cta: { placement: 'end', mode: 'standard' } }, 'github')), render(CONTENT), `${name} explicit defaults`);
  }
});

for (const side of ['left', 'right']) {
  test(`TOC ${side} sidebar + sidebar CTA: same side, TOC links every H2, one CTA only, in all renderers`, () => {
    const method = 'github';
    for (const [name, render] of Object.entries(RENDERERS)) {
      const out = render(withPresentation({ toc: { placement: side }, cta: { placement: 'sidebar' } }, method));
      assert.equal(count(out, new RegExp(`pseo-layout pseo-layout--${side}`, 'g')), 1, `${name} layout side`);
      assert.equal(count(out, /pseo-layout pseo-layout--/g), 1, `${name} exactly one layout`);
      assert.match(out, /<nav class=\\?"pseo-toc-nav/, `${name} toc`);
      for (const h of ['What it is', 'How it works', 'Measuring results']) assert.ok(out.includes(h), `${name} heading ${h}`);
      assert.match(out, /href=\\?"#how-it-works\\?"/, `${name} anchor link`);
      assert.equal(count(out, /class=\\?"pseo-cta-card-title/g), 1, `${name} CTA card in sidebar`);
      assert.equal(count(out, /class(Name)?=\\?"pseo-cta\\?"/g), 0, `${name} no duplicate end CTA`);
      assert.doesNotMatch(out, /pseo-floating-cta"/, `${name} no floating`);
    }
  });
}

test('TOC none: React/Next drop their inline TOC; static/WordPress have none', () => {
  for (const [name, render] of Object.entries(RENDERERS)) {
    const out = render(withPresentation({ toc: { placement: 'none' } }, 'github'));
    assert.doesNotMatch(out, /class(Name)?=\\?"pseo-toc/, name);
  }
  assert.match(RENDERERS.react(CONTENT), /className="pseo-toc"/, 'default React keeps its inline TOC');
  assert.equal(RENDERERS.wordpress(withPresentation({ toc: { placement: 'none' } }, 'wordpress')), RENDERERS.wordpress(CONTENT), 'WordPress no-TOC = existing output');
});

test('floating CTA: one floating link replaces the end CTA (static/React/Next); WordPress never renders it', () => {
  for (const name of ['static', 'react', 'next']) {
    const out = RENDERERS[name](withPresentation({ cta: { placement: 'floating' } }, 'github'));
    assert.equal(count(out, /pseo-floating-cta\\?"/g), 1, name);
    assert.equal(count(out, /class(Name)?=\\?"pseo-cta\\?"/g), 0, `${name} end CTA replaced`);
  }
  const wp = RENDERERS.wordpress(withPresentation({ cta: { placement: 'floating' } }, 'wordpress'));
  assert.doesNotMatch(wp, /pseo-floating-cta/);
  assert.equal(wp, RENDERERS.wordpress(CONTENT), 'WordPress floating request degrades to the existing end CTA');
});

test('WordPress sidebar: self-contained root with hardened, scoped CSS (no site-wide rules)', () => {
  const out = RENDERERS.wordpress(withPresentation({ toc: { placement: 'right' }, cta: { placement: 'sidebar' } }, 'wordpress'));
  assert.match(out, /^<div id="pseo-wp-root"/);
  assert.match(out, /<style>body:has\(#pseo-wp-root \.pseo-layout\)/);
  assert.match(out, /#pseo-wp-root \.pseo-aside\{position:sticky !important/);
  const css = out.match(/<style>([\s\S]*?)<\/style>/)[1];
  for (const rule of css.split('\n').filter(Boolean)) {
    assert.ok(/^(body:has\(#pseo-wp-root|#pseo-wp-root|@container|@media)/.test(rule), `unscoped rule: ${rule.slice(0, 60)}`);
  }
});

test('interactive CTA: questions render with only safe links; standard CTA when not requested', () => {
  const html = buildInteractiveHtml(CONTENT.cta.interactive);
  assert.match(html, /What is your biggest challenge\?/);
  assert.match(html, /href="\/services\/lead-generation">More leads/);
  assert.doesNotMatch(html, /javascript:/);
  for (const [name, render] of Object.entries(RENDERERS)) {
    const out = render(withPresentation({ cta: { mode: 'interactive' } }, 'github'));
    assert.match(out, /pseo-cta-questions/, name);
    assert.doesNotMatch(out, /javascript:/, name);
    assert.doesNotMatch(render(CONTENT), /pseo-cta-questions/, `${name} standard by default`);
  }
});
