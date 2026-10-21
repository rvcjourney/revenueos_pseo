import test from 'node:test';
import assert from 'node:assert/strict';
import { findSignupLinks, resolveContactDestination } from './contentWriter.js';
import { withContactDestination } from './publishEntry.js';
import { buildCtaHtml } from './staticPageRenderer.js';

const ORIGIN = new URL('https://quickicp.com/');
const HEADER = `<header>
  <a href="https://app.quickicp.com/login">Sign in</a>
  <a href="https://www.facebook.com/quickicp">Get started on Facebook</a>
  <a href="https://other-company.com/signup">Get started</a>
  <a href="http://app.quickicp.com/signup">Get started</a>
  <a href="https://app.quickicp.com/signup" class="btn"><span>Get started</span></a>
  <a href="/pricing">Pricing</a>
</header>`;

// Fake site: no contact page, homepage without a form, sign-up page live.
function fakeSite({ signupOk = true } = {}) {
  return async (url) => {
    const u = new URL(url);
    if (u.hostname === 'app.quickicp.com') return { ok: signupOk, status: signupOk ? 200 : 404, url, text: async () => '<h1>Sign up</h1>' };
    if (u.pathname === '/') return { ok: true, status: 200, url, text: async () => '<h1>QuickICP</h1>' };
    return { ok: false, status: 404, url, text: async () => '' };
  };
}

test('findSignupLinks: only https sign-up/demo buttons on the site\'s own domain; never login, other domains or http', () => {
  const links = findSignupLinks({ externalChrome: { headerHtml: HEADER } }, ORIGIN);
  assert.deepEqual(links, [{ url: 'https://app.quickicp.com/signup', label: 'Get started' }]);
  assert.deepEqual(findSignupLinks({ externalChrome: { headerHtml: '<a href="/contact.html">Contact</a><a href="https://app.quickicp.com/login">Log in</a>' } }, ORIGIN), []);
  assert.deepEqual(findSignupLinks(null, ORIGIN), []);
});

test('resolveContactDestination: no contact page or form → the site\'s verified sign-up button', async () => {
  const d = await resolveContactDestination({ siteUrl: 'https://quickicp.com/', siteProfile: { existingPages: [], externalChrome: { headerHtml: HEADER } }, fetchImpl: fakeSite(), useCache: false });
  assert.deepEqual([d.verified, d.path, d.source, d.label], [true, 'https://app.quickicp.com/signup', 'site sign-up button', 'Get started']);
});

test('resolveContactDestination: a sign-up page that does not load is not used (no button, never the homepage)', async () => {
  const d = await resolveContactDestination({ siteUrl: 'https://quickicp.com/', siteProfile: { existingPages: [], externalChrome: { headerHtml: HEADER } }, fetchImpl: fakeSite({ signupOk: false }), useCache: false });
  assert.equal(d.verified, false);
  assert.equal(d.path, null);
});

test('resolveContactDestination: a real contact page still wins over a sign-up button', async () => {
  const fetchImpl = async (url) => (new URL(url).pathname === '/contact.html' ? { ok: true, status: 200, url, text: async () => '<h1>Contact us</h1>' } : { ok: true, status: 200, url, text: async () => '<h1>home</h1>' });
  const d = await resolveContactDestination({ siteUrl: 'https://r.example/', siteProfile: { existingPages: [{ path: '/contact.html', title: 'Contact' }], externalChrome: { headerHtml: '<a href="https://app.r.example/signup">Get started</a>' } }, fetchImpl, useCache: false });
  assert.equal(d.path, '/contact.html');
  assert.equal(d.label, undefined);
});

test('CTA button text: the site\'s sign-up wording for a sign-up destination; "Learn more" everywhere else (unchanged)', () => {
  const cta = { headline: 'Build your list', bodyHtml: '<p>x</p>', primaryActionPath: '/' };
  const signup = withContactDestination({ cta }, { verified: true, path: 'https://app.quickicp.com/signup', label: 'Get started' });
  assert.match(buildCtaHtml(signup.cta), /href="https:\/\/app\.quickicp\.com\/signup">Get started<\/a>/);
  const contact = withContactDestination({ cta }, { verified: true, path: '/contact.html', source: 'site link' });
  assert.equal(contact.cta.actionLabel, null);
  assert.match(buildCtaHtml(contact.cta), />Learn more<\/a>/);
  const none = withContactDestination({ cta }, { verified: false, path: null });
  assert.doesNotMatch(buildCtaHtml(none.cta), /<a /);
});

test('full static page (site-wrapped template) uses the sign-up wording too', async () => {
  const { renderStaticHtmlPage } = await import('./staticPageRenderer.js');
  const content = withContactDestination({ meta: { title: 'T' }, sections: [{ heading: 'A', level: 'h2', bodyHtml: '<p>x</p>' }], cta: { headline: 'H', primaryActionPath: '/' } }, { verified: true, path: 'https://app.quickicp.com/signup', label: 'Get started' });
  const { html } = renderStaticHtmlPage({ content, entry: { keyword: 'T' } });
  assert.match(html, /class="pseo-cta-button"[^>]*href="https:\/\/app\.quickicp\.com\/signup">Get started<\/a>/);
  assert.doesNotMatch(html, />Learn more<\/a>/);
});
