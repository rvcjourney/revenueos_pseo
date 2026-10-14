import test from 'node:test';
import assert from 'node:assert/strict';
import { validateContentPreferences, checkPreferencesSupported, presentationCapabilities, readContentPreferences } from './contentPreferences.js';
import { resolvePresentation, isDefaultPresentation, buildInteractiveHtml, buildTocNavHtml, makeHeadingIdFactory } from './pageLayout.js';
import { renderContentBodyHtml, renderStaticHtmlPage } from './staticPageRenderer.js';
import { renderPageTsx } from './renderPage.js';
import { generateNextjsPage } from './nextjsComponentGenerator.js';
import { effectiveWordCountTarget, withContactDestination } from './publishEntry.js';
import { resolveContactDestination, contactCandidates, findHomepageFormAnchor, ctaPrompt } from './contentWriter.js';

const VERIFIED = { verified: true, path: '/contact.html', source: 'site link' };
const BASE_CONTENT = {
  meta: { title: 'Lead Generation Guide', description: 'd' },
  sections: [
    { heading: 'What it is', level: 'h2', bodyHtml: '<p>ANSWER FIRST.</p>' },
    { heading: 'How it works', level: 'h2', bodyHtml: '<p>Works.</p>' },
    { heading: 'Detail', level: 'h3', bodyHtml: '<p>Detail.</p>' },
    { heading: 'How it works', level: 'h2', bodyHtml: '<p>Duplicate heading.</p>' },
    { heading: 'Costs & ROI: what "good" looks like?', level: 'h2', bodyHtml: '<p>Special chars.</p>' },
  ],
  faq: [{ question: 'Q?', answerHtml: '<p>A.</p>' }],
  conclusion: { headline: 'Conclusion', bodyHtml: '<p>End.</p>' },
  cta: {
    headline: 'Book a growth diagnosis',
    bodyHtml: '<p>Talk to our team.</p>',
    primaryActionPath: '/',
    interactive: { questions: [{ question: 'What is your biggest challenge?', choices: [{ label: 'More leads' }, { label: 'Better conversion' }] }] },
  },
};
// What publishEntry hands the renderers: the verified destination applied.
const CONTENT = withContactDestination(BASE_CONTENT, VERIFIED);
const ENTRY = { keyword: 'Lead Generation Guide' };
const project = (prefs) => ({ content_preferences: prefs });
const withPresentation = (prefs, method, content = CONTENT) => {
  const presentation = resolvePresentation(project(prefs), method, content);
  return isDefaultPresentation(presentation) ? content : { ...content, presentation };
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
// Site-wrapped static page (has <base href>), as published for external sites.
const CHROME_SITE = { externalChrome: { headerHtml: '<header id="h">Site</header>', footerHtml: '<footer>f</footer>', navHtml: null, stylesheetUrls: [], fontUrls: [], assetBaseUrl: 'https://site.example', accentColor: '#cd3e2d', designTokens: {} } };

// ---- preferences: supported options + legacy values ----

test('preferences: only Default/Left/Right TOC and Default/End/Floating CTA can be saved; retired options are rejected on save', () => {
  assert.deepEqual(validateContentPreferences({ toc: { placement: 'left' }, cta: { placement: 'floating', mode: 'interactive' }, wordCountTarget: { min: 800, max: 1200 } }).value, {
    toc: { placement: 'left' },
    cta: { placement: 'floating', mode: 'interactive' },
    wordCountTarget: { min: 800, max: 1200 },
  });
  assert.deepEqual(validateContentPreferences({ toc: { placement: 'default' }, cta: { placement: 'default', mode: 'default' }, images: { mode: 'default' } }).value, null);
  for (const bad of [{ toc: { placement: 'none' } }, { cta: { placement: 'sidebar' } }, { toc: { placement: 'top' } }, { cta: { mode: 'chatbot' } }, { wordCountTarget: { min: 50, max: 100 } }]) {
    assert.equal(validateContentPreferences(bad).valid, false, JSON.stringify(bad));
  }
});

test('legacy stored values: No TOC → default, sidebar CTA → end; null/missing → default (existing behavior)', () => {
  assert.deepEqual(readContentPreferences(project({ toc: { placement: 'none' }, cta: { placement: 'sidebar', mode: 'interactive' } })), { cta: { placement: 'end', mode: 'interactive' } });
  assert.deepEqual(readContentPreferences(project({ toc: { placement: 'left' }, cta: { placement: 'sidebar' } })), { toc: { placement: 'left' }, cta: { placement: 'end' } });
  assert.equal(readContentPreferences(project(null)), null);
  assert.ok(isDefaultPresentation(resolvePresentation(project({ toc: { placement: 'none' }, cta: { placement: 'sidebar' } }), 'github', CONTENT)));
});

test('capabilities: WordPress blocks the floating CTA (with a reason); everything else is supported everywhere', () => {
  assert.equal(presentationCapabilities('wordpress').ctaPlacement.floating, false);
  assert.match(presentationCapabilities('wordpress').reasons.floating, /WordPress/);
  for (const m of ['github', 'vercel', 'vps']) assert.equal(presentationCapabilities(m).ctaPlacement.floating, true, m);
  assert.match(checkPreferencesSupported({ cta: { placement: 'floating' } }, 'wordpress'), /WordPress/);
  assert.equal(checkPreferencesSupported({ toc: { placement: 'right' } }, 'wordpress'), null);
});

test('word count: the page value wins, else the project preference, else default (null)', () => {
  assert.deepEqual(effectiveWordCountTarget({ word_count_target: { min: 1800, max: 2500 } }, project({ wordCountTarget: { min: 800, max: 1200 } })), { min: 1800, max: 2500 });
  assert.deepEqual(effectiveWordCountTarget({ word_count_target: null }, project({ wordCountTarget: { min: 800, max: 1200 } })), { min: 800, max: 1200 });
  assert.equal(effectiveWordCountTarget({}, project(null)), null);
});

// ---- default behaviour ----

test('Default/Default (and legacy values) → every renderer byte-identical to no preferences; static/WordPress keep no TOC', () => {
  for (const [name, render] of Object.entries(RENDERERS)) {
    for (const prefs of [null, { toc: { placement: 'default' }, cta: { placement: 'end', mode: 'standard' } }, { toc: { placement: 'none' }, cta: { placement: 'sidebar' } }]) {
      assert.equal(render(withPresentation(prefs, 'github')), render(CONTENT), `${name} ${JSON.stringify(prefs)}`);
    }
  }
  assert.doesNotMatch(RENDERERS.static(CONTENT), /pseo-toc/);
  assert.doesNotMatch(RENDERERS.wordpress(CONTENT), /pseo-toc/);
  assert.match(RENDERERS.react(CONTENT), /className="pseo-toc"/, 'React keeps its existing inline TOC');
  assert.match(RENDERERS.next(CONTENT), /className="pseo-toc"/, 'Next.js keeps its existing inline TOC');
});

// ---- Fix 1: sidebar is TOC-only + fragment navigation ----

for (const side of ['left', 'right']) {
  test(`TOC ${side} sidebar: TOC only in the sidebar, CTA stays at the end, unique matching ids, every renderer`, () => {
    for (const [name, render] of Object.entries(RENDERERS)) {
      const out = render(withPresentation({ toc: { placement: side } }, 'github'));
      assert.equal(count(out, new RegExp(`pseo-layout pseo-layout--${side}`, 'g')), 1, `${name} side`);
      const aside = (out.match(/<aside class(?:Name)?=\\?"pseo-aside\\?"[\s\S]*?<\/aside>|<aside className="pseo-aside" dangerouslySetInnerHTML=\{\{ __html: "([\s\S]*?)" \}\} \/>/) || [''])[0];
      assert.match(aside, /pseo-toc-nav/, `${name} toc in aside`);
      assert.doesNotMatch(aside, /pseo-cta/, `${name} no CTA in the sidebar`);
      assert.equal(count(out, /class(Name)?=\\?"pseo-cta\\?"/g), 1, `${name} end CTA present once`);
    }
  });
}

test('TOC ids: unique (duplicate headings get -2), special characters slugged, and every TOC link has a matching heading id', () => {
  const html = RENDERERS.wordpress(withPresentation({ toc: { placement: 'left' } }, 'github'));
  const ids = [...html.matchAll(/<h[234] id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'unique ids');
  assert.ok(ids.includes('how-it-works') && ids.includes('how-it-works-2'));
  assert.ok(ids.includes('costs-roi-what-good-looks-like'));
  const links = [...html.matchAll(/<a href="#([^"]+)">/g)].map((m) => m[1]);
  assert.equal(links.length, 4, 'one link per H2');
  for (const l of links) assert.ok(ids.includes(l), `link #${l} has a target`);
  assert.equal(makeHeadingIdFactory()(''), 'section', 'missing heading text still yields an id');
});

test('base href pages: TOC links carry the page path (never resolve to the homepage) + query-preserving script; no-base pages use plain #id', () => {
  const canonicalUrl = 'https://site.example/pseo-pages/lead-generation-guide.html';
  const { html } = renderStaticHtmlPage({ content: withPresentation({ toc: { placement: 'right' } }, 'github'), entry: ENTRY, siteProfile: CHROME_SITE, canonicalUrl });
  assert.match(html, /<base href="https:\/\/site\.example\/" \/>/);
  const hrefs = [...html.matchAll(/<nav class="pseo-toc-nav"[\s\S]*?<\/nav>/g)][0][0].match(/href="([^"]+)"/g);
  for (const h of hrefs) assert.match(h, /^href="\/pseo-pages\/lead-generation-guide\.html#[a-z0-9-]+"$/);
  for (const h of hrefs) assert.equal(new URL(h.slice(6, -1), 'https://site.example/').pathname, '/pseo-pages/lead-generation-guide.html', 'resolves to this article, not the homepage');
  assert.match(html, /location\.pathname\+location\.search/, 'keeps the visitor URL incl. query string');
  assert.match(html, /h2\[id\],[^{]*\{scroll-margin-top:6rem/, 'sticky-header offset');
  const plain = renderStaticHtmlPage({ content: withPresentation({ toc: { placement: 'right' } }, 'github'), entry: ENTRY }).html;
  assert.match(plain, /<a href="#what-it-is">/);
  assert.doesNotMatch(plain, /location\.pathname/);
  assert.equal(buildTocNavHtml([{ id: 'a', text: 'A' }], { pageHref: '/p.html' }).includes('href="/p.html#a"'), true);
});

// ---- Fix 2: floating CTA ----

test('floating CTA: one fixed button OUTSIDE the article container, unscoped CSS, no duplicate end CTA (static/React/Next)', () => {
  for (const name of ['static', 'react', 'next']) {
    const out = RENDERERS[name](withPresentation({ cta: { placement: 'floating' } }, 'github'));
    assert.equal(count(out, /class(Name)?=\\?"pseo-floating-cta\\?"/g), 1, `${name} one floating`);
    assert.equal(count(out, /class(Name)?=\\?"pseo-cta\\?"/g), 0, `${name} end CTA replaced`);
    assert.ok(out.lastIndexOf('</main>') < out.indexOf('pseo-floating-cta\\"') || out.lastIndexOf('</main>') < out.indexOf('pseo-floating-cta"'), `${name} floating after </main>`);
    assert.match(out, /a\.pseo-floating-cta\.pseo-floating-cta\{position:fixed !important/, `${name} unscoped fixed rule`);
  }
});

test('sticky TOC + floating CTA: TOC sticks below a site header (6rem); floating goes bottom-right when the TOC is on the left, bottom-left otherwise', () => {
  for (const name of ['static', 'react', 'next']) {
    const left = RENDERERS[name](withPresentation({ toc: { placement: 'left' }, cta: { placement: 'floating' } }, 'github'));
    assert.match(left, /pseo-floating-cta pseo-floating-cta--right/, `${name} left TOC → CTA right`);
    assert.match(left, /pseo-aside\{position:sticky;top:6rem/, `${name} sticky offset`);
    const right = RENDERERS[name](withPresentation({ toc: { placement: 'right' }, cta: { placement: 'floating' } }, 'github'));
    assert.doesNotMatch(right, /class(Name)?=\\?"pseo-floating-cta pseo-floating-cta--right/, `${name} right TOC → CTA left`);
    assert.equal(count(right, /class(Name)?=\\?"pseo-floating-cta\\?"/g), 1, `${name} right TOC → plain (left) floating`);
  }
});

test('floating + interactive: questions stay at the end WITHOUT a second button; floating is the only CTA button', () => {
  const out = RENDERERS.static(withPresentation({ cta: { placement: 'floating', mode: 'interactive' } }, 'github'));
  assert.match(out, /pseo-cta-questions/);
  assert.equal(count(out, /class="pseo-cta-card-button"/g), 0);
  assert.equal(count(out, /class="pseo-floating-cta"/g), 1);
});

test('floating on WordPress → degrades to the existing end CTA (blocked in UI + backend too)', () => {
  const wp = RENDERERS.wordpress(withPresentation({ cta: { placement: 'floating' } }, 'wordpress'));
  assert.equal(wp, RENDERERS.wordpress(CONTENT));
  assert.doesNotMatch(wp, /pseo-floating-cta/);
});

// ---- Fix 3/4: verified contact destination ----

function fakeSite(pages) {
  return async (url) => {
    const u = new URL(url);
    const page = pages[u.pathname];
    if (!page) return { ok: false, status: 404, url, text: async () => '' };
    const finalUrl = page.redirect ? new URL(page.redirect, u).toString() : url;
    const final = pages[new URL(finalUrl).pathname] || page;
    return { ok: true, status: 200, url: finalUrl, text: async () => final.html || '' };
  };
}

test('contact destination: a contact page the site links to is verified and used', async () => {
  const fetchImpl = fakeSite({ '/': { html: '<h1>Home</h1>' }, '/contact.html': { html: '<form>Contact us</form>' } });
  const siteProfile = { existingPages: [{ path: '/services.html', title: 'Services' }, { path: '/contact.html', title: 'Contact' }] };
  const d = await resolveContactDestination({ siteUrl: 'https://a.example/', siteProfile, fetchImpl, useCache: false });
  assert.deepEqual([d.verified, d.path, d.source], [true, '/contact.html', 'site link']);
  const c = contactCandidates({ existingPages: [{ path: '/get-in-touch', title: 'Talk' }, { path: '/about', title: 'Contact the team' }, { path: '/services-research.html', title: 'B2B Account & Contact Research' }] });
  assert.deepEqual(c.linked, ['/get-in-touch']);
  assert.deepEqual(c.titled, ['/about'], 'link text must be a contact phrase, not merely contain "contact"');
});

test('contact destination: a common contact path beats a page whose link text merely says "Contact …" (globalsdo regression)', async () => {
  const fetchImpl = fakeSite({ '/': { html: 'home' }, '/contact.html': { html: '<title>Contact GlobalSDO</title><form></form>' }, '/services-research.html': { html: 'Contact research services' } });
  const siteProfile = { existingPages: [{ path: '/services-research.html', title: 'B2B Account & Contact Research' }] };
  const d = await resolveContactDestination({ siteUrl: 'https://g.example/', siteProfile, fetchImpl, useCache: false });
  assert.deepEqual([d.verified, d.path, d.source], [true, '/contact.html', 'common path']);
});

test('contact destination: guessed paths must differ from the homepage (SPA shell) and never be the homepage; nothing verified → null', async () => {
  const shell = '<div id="root"></div>';
  const spa = async (url) => ({ ok: true, status: 200, url, text: async () => shell });
  const d1 = await resolveContactDestination({ siteUrl: 'https://spa.example/', siteProfile: { existingPages: [] }, fetchImpl: spa, useCache: false });
  assert.equal(d1.verified, false);
  assert.equal(d1.path, null);
  const toHome = fakeSite({ '/': { html: 'home' }, '/contact': { redirect: '/' } });
  const d2 = await resolveContactDestination({ siteUrl: 'https://b.example/', siteProfile: { existingPages: [{ path: '/contact', title: 'Contact' }] }, fetchImpl: toHome, useCache: false });
  assert.equal(d2.verified, false, 'a contact link that redirects to the homepage is not verified');
  const offsite = async (url) => ({ ok: true, status: 200, url: 'https://other.example/contact', text: async () => 'contact' });
  const d3 = await resolveContactDestination({ siteUrl: 'https://c.example/', siteProfile: { existingPages: [{ path: '/contact', title: 'Contact' }] }, fetchImpl: offsite, useCache: false });
  assert.equal(d3.verified, false, 'a redirect to another site is not verified');
  const guessed = fakeSite({ '/': { html: 'home' }, '/contact-us': { html: '<h1>Contact us</h1><form></form>' } });
  const d4 = await resolveContactDestination({ siteUrl: 'https://d.example/', siteProfile: { existingPages: [] }, fetchImpl: guessed, useCache: false });
  assert.deepEqual([d4.verified, d4.path, d4.source], [true, '/contact-us', 'common path']);
});

test('one destination for every CTA: button, floating and every interactive answer → the verified contact page', () => {
  assert.equal(CONTENT.cta.primaryActionPath, '/contact.html');
  assert.ok(CONTENT.cta.interactive.questions.every((q) => q.choices.every((c) => c.path === '/contact.html')));
  for (const [name, render] of Object.entries(RENDERERS)) {
    const out = render(withPresentation({ cta: { mode: 'interactive' } }, 'github'));
    const hrefs = [...out.matchAll(/href=(?:\{"|\\?")([^"\\]+)/g)].map((m) => m[1]).filter((h) => !h.startsWith('#') && !h.startsWith('http') && h !== '/' && !h.startsWith('/pseo'));
    assert.ok(hrefs.length >= 2, `${name} has CTA links`);
    for (const h of hrefs) assert.equal(h, '/contact.html', `${name} link ${h}`);
    assert.match(out, /pseo-cta-questions/, `${name} interactive rendered`);
  }
  const html = buildInteractiveHtml(CONTENT.cta.interactive);
  assert.equal(count(html, /href="\/contact\.html"/g), 2);
  assert.doesNotMatch(html, /href="[^"]*\?/,'no invented query parameters');
});

test('no verified contact page → CTA text stays but no link (never the homepage); floating/interactive fall back to the standard CTA', () => {
  const unverified = withContactDestination(BASE_CONTENT, { verified: false, path: null, reason: 'none' });
  for (const [name, render] of Object.entries(RENDERERS)) {
    const out = render(unverified);
    assert.match(out, /Book a growth diagnosis/, `${name} CTA text kept`);
    assert.equal(count(out, /class(Name)?=\\?"pseo-cta-button\\?"/g), 0, `${name} no button`);
  }
  const p = resolvePresentation(project({ cta: { placement: 'floating', mode: 'interactive' } }), 'github', unverified);
  assert.equal(p.cta, 'end');
  assert.equal(p.ctaMode, 'standard');
  assert.match(p.notes.join(' '), /needs a verified contact destination/);
});

// ---- CTA below the sidebar TOC (sticky) + end-of-article CTA ----

const WITH_PROMPT = { ...CONTENT, cta: { ...CONTENT.cta, prompt: 'Looking to generate more qualified B2B leads?' } };
const asideOf = (out) => (out.match(/<aside class(?:Name)?=\\?"pseo-aside\\?"[\s\S]*?<\/aside>|<aside className="pseo-aside" dangerouslySetInnerHTML=\{\{ __html: "([\s\S]*?)" \}\} \/>/) || [''])[0];

test('below-toc: saved only with a left/right TOC; supported on every method incl. WordPress', () => {
  assert.equal(validateContentPreferences({ cta: { placement: 'below-toc' } }).valid, false);
  assert.equal(validateContentPreferences({ toc: { placement: 'default' }, cta: { placement: 'below-toc' } }).valid, false);
  assert.deepEqual(validateContentPreferences({ toc: { placement: 'left' }, cta: { placement: 'below-toc' } }).value, { toc: { placement: 'left' }, cta: { placement: 'below-toc' } });
  for (const m of ['github', 'vercel', 'vps', 'wordpress']) assert.equal(presentationCapabilities(m).ctaPlacement['below-toc'], true, m);
});

test('below-toc: a separate CTA card under the TOC (sibling, not inside the TOC box) + the end CTA kept — every renderer', () => {
  for (const [name, render] of Object.entries(RENDERERS)) {
    const out = render(withPresentation({ toc: { placement: 'left' }, cta: { placement: 'below-toc' } }, name === 'wordpress' ? 'wordpress' : 'github', WITH_PROMPT));
    const aside = asideOf(out);
    assert.match(aside, /pseo-toc-nav[\s\S]*<\\?\/nav>\s*<div class=\\?"pseo-aside-cta\\?"/, `${name} card after the TOC box`);
    assert.doesNotMatch((aside.match(/<nav[\s\S]*?<\\?\/nav>/) || [''])[0], /pseo-aside-cta/, `${name} not inside the TOC box`);
    assert.match(aside, /href=\\?"\/contact\.html\\?">Looking to generate more qualified B2B leads\?</, `${name} question label → contact page`);
    assert.equal(count(out, /class(Name)?=\\?"pseo-cta\\?"|class(Name)?=\\?"pseo-cta-button\\?"/g) >= 1, true, `${name} end CTA kept`);
    assert.doesNotMatch(out, /class(Name)?=\\?"pseo-floating-cta/, `${name} no floating button`);
  }
});

test('below-toc: button falls back to the CTA headline; hidden on narrow layouts; TOC box scrolls so the card stays visible', () => {
  const out = RENDERERS.static(withPresentation({ toc: { placement: 'right' }, cta: { placement: 'below-toc' } }, 'github'));
  assert.match(asideOf(out), />Book a growth diagnosis<\/a><\/div>/);
  assert.match(out, /@container \(max-width: 860px\)\{[^\n]*\.pseo-aside-cta\{display:none/);
  assert.match(out, /\.pseo-toc-nav\{flex:0 1 auto;min-height:0;overflow:auto/);
});

test('below-toc falls back to the end CTA: no sidebar TOC, or no verified destination', () => {
  const noToc = resolvePresentation(project({ cta: { placement: 'below-toc' } }), 'github', CONTENT);
  assert.equal(noToc.cta, 'end');
  const unverified = withContactDestination(BASE_CONTENT, { verified: false, path: null });
  const p = resolvePresentation(project({ toc: { placement: 'left' }, cta: { placement: 'below-toc' } }), 'github', unverified);
  assert.equal(p.cta, 'end');
  assert.match(p.notes.join(' '), /below the TOC needs a verified contact destination/);
});

test('ctaPrompt: one short question only', () => {
  assert.equal(ctaPrompt('"Looking to generate more qualified B2B leads?"'), 'Looking to generate more qualified B2B leads?');
  for (const bad of [null, 'Contact us', 'Short?', 'x'.repeat(95) + '?', '<b>Hi there friend?</b>']) assert.equal(ctaPrompt(bad), null, String(bad));
});

// ---- homepage contact form (sites without a contact page) ----

const FORM = '<form name="Enquiry Form"><input name="n"><input type="email" name="e"><textarea></textarea></form>';
test('homepage form anchor: a real enquiry form section, preferring an id the page links to; never search/newsletter/popup forms', () => {
  assert.equal(findHomepageFormAnchor(`<a href="#contact-cta">Contact</a><section id="contact-cta"><div id="wrap">${FORM}</div></section>`), 'contact-cta');
  assert.equal(findHomepageFormAnchor(`<section id="contact">${FORM}</section>`), 'contact');
  assert.equal(findHomepageFormAnchor(`<section id="hero"><form role="search"><input type="search"><input></form></section>`), null);
  assert.equal(findHomepageFormAnchor(`<section id="newsletter-form"><form name="Newsletter"><input type="email"><input></form></section>`), null);
  assert.equal(findHomepageFormAnchor(`<div data-elementor-type="popup" id="popup-form">${FORM}</div>`), null);
  assert.equal(findHomepageFormAnchor(`<section id="about"><p>No form</p></section>`), null);
});

test('contact destination: no contact page → the homepage form section "/#id" (never the bare homepage)', async () => {
  const fetchImpl = fakeSite({ '/': { html: `<a href="#form">Enquire</a><section id="form">${FORM}</section>` } });
  const d = await resolveContactDestination({ siteUrl: 'https://h.example/', siteProfile: { existingPages: [] }, fetchImpl, useCache: false });
  assert.deepEqual([d.verified, d.path, d.source], [true, '/#form', 'homepage form']);
  const none = await resolveContactDestination({ siteUrl: 'https://n.example/', siteProfile: { existingPages: [] }, fetchImpl: fakeSite({ '/': { html: '<h1>home</h1>' } }), useCache: false });
  assert.equal(none.path, null);
});
