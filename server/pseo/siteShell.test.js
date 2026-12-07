import test from 'node:test';
import assert from 'node:assert/strict';
import * as cheerio from 'cheerio';
import {
  pickInnerPageUrl,
  extractShell,
  extractAnalytics,
  absolutizeCssUrls,
  storeHeadCss,
  captureSiteShell,
  saveSiteShell,
  loadSiteShell,
  shellCssFiles,
  shellHash,
  measuredTokens,
  isStaticPage,
  staticPagesToRerender,
  rerenderStaticPages,
} from './siteShell.js';
import { renderStaticHtmlPage } from './staticPageRenderer.js';

const SITE = 'https://site.example';

const HOME = `<html><body>
  <header class="hero-header"><a href="/">Home</a><a href="/blog/post-1">Blog</a><a href="/about-us">About</a><a href="/brochure.pdf">PDF</a><a href="https://other.example/x">x</a></header>
</body></html>`;

const INNER = `<!doctype html><html lang="en-IN" class="js theme-light" onclick="x()"><head>
  <link rel="icon" href="/favicon.png">
  <link rel="stylesheet" href="/assets/index-abc123.css">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">
  <link rel="preload" as="style" href="/assets/late.css">
  <link rel="stylesheet" href="/assets/print-trick.css" media="print" onload="this.media='all'">
  <style>:root{--brand:#cd3e2d}</style>
  <script src="/assets/app-abc.js"></script>
  <script async src="https://www.googletagmanager.com/gtag/js?id=G-TEST1"></script>
  <script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-TEST1');</script>
  <script>window.__APP_STATE__={big:true}</script>
</head><body class="page-about" style="overflow:hidden" data-theme="light">
  <div id="root"><div class="min-h-screen flex flex-col">
    <header class="site-header"><nav><a href="/services">Services</a></nav><style>.site-header{color:red}</style></header>
    <main><article><header class="card-header">Card</header><p>About us</p><footer class="card-footer">card footer</footer></article></main>
    <footer class="site-footer"><img src="logo.png"><a href="/contact" onclick="track()">Contact</a><script>evil()</script></footer>
  </div></div>
</body></html>`;

test('inner page: about/contact/services first, never the homepage, files or other sites', () => {
  assert.equal(pickInnerPageUrl(cheerio.load(HOME), `${SITE}/`), `${SITE}/about-us`);
  assert.equal(pickInnerPageUrl(cheerio.load('<a href="/blog/x">b</a><a href="/">h</a>'), `${SITE}/`), `${SITE}/blog/x`, 'any inner page if none of the preferred ones');
  assert.equal(pickInnerPageUrl(cheerio.load('<a href="/">h</a><a href="/x.pdf">p</a>'), `${SITE}/`), null);
  assert.equal(pickInnerPageUrl(cheerio.load('<a href="/pseo-pages/x.html">ours</a>'), `${SITE}/`), null, 'never one of our own generated pages');
});

test('page-specific classes are dropped (they switch on CSS written for that one page)', () => {
  const shell = extractShell(cheerio.load('<html class="page-about js dark" lang="en"><body class="page-id-12 single postid-3 home theme-x"><header>h</header><footer>f</footer></body></html>'), `${SITE}/about`);
  assert.deepEqual(shell.htmlAttrs, { class: 'js dark', lang: 'en' });
  assert.deepEqual(shell.bodyAttrs, { class: 'theme-x' });
  assert.deepEqual(extractShell(cheerio.load('<html class="page-about"><body><header>h</header></body></html>'), SITE).htmlAttrs, {}, 'an emptied class attribute is left out');
});

test('measured page colours and fonts win over :root tokens', () => {
  const tokens = { backgroundColor: '#ffffff', bodyTextColor: '#111', bodyFontFamily: 'Arial', headingFontFamily: 'Arial', borderRadiusHint: 'sharp' };
  assert.deepEqual(measuredTokens(tokens, { background: 'oklch(0.16 0 0)', text: 'oklch(0.95 0 0)', bodyFont: 'Inter', headingFont: 'Manrope' }), {
    backgroundColor: 'oklch(0.16 0 0)',
    bodyTextColor: 'oklch(0.95 0 0)',
    bodyFontFamily: 'Inter',
    headingFontFamily: 'Manrope',
    borderRadiusHint: 'sharp',
  });
  assert.deepEqual(measuredTokens(tokens, null), tokens, 'nothing measured (e.g. fake browser) -> tokens as they were');
});

test('shell extraction: site header/footer (not card ones), wrappers, attributes, CSS in order, favicon', () => {
  const shell = extractShell(cheerio.load(INNER), `${SITE}/about-us`);
  assert.match(shell.headerHtml, /^<header class="site-header">/);
  assert.match(shell.footerHtml, /^<footer class="site-footer">/);
  assert.doesNotMatch(shell.footerHtml, /onclick|evil\(\)/, 'scripts and handlers stripped from captured markup');
  assert.deepEqual(shell.wrappers, [
    { tag: 'div', attrs: { id: 'root' } },
    { tag: 'div', attrs: { class: 'min-h-screen flex flex-col' } },
  ]);
  assert.deepEqual(shell.htmlAttrs, { lang: 'en-IN', class: 'js theme-light' }, 'event handlers dropped');
  assert.deepEqual(shell.bodyAttrs, { 'data-theme': 'light' }, 'body style dropped (cookie banners set overflow:hidden); page-about class dropped');
  assert.equal(shell.faviconUrl, `${SITE}/favicon.png`);
  assert.deepEqual(shell.head, [
    { type: 'link', href: `${SITE}/assets/index-abc123.css`, media: null },
    { type: 'link', href: 'https://fonts.googleapis.com/css2?family=Inter', media: null },
    { type: 'link', href: `${SITE}/assets/late.css`, media: null },
    { type: 'link', href: `${SITE}/assets/print-trick.css`, media: null },
    { type: 'style', css: ':root{--brand:#cd3e2d}', media: null },
  ], 'header-internal <style> travels with the header, not the head list');
});

test('analytics: the Google tag is kept from the raw HTML; app scripts are dropped', () => {
  const tags = extractAnalytics(INNER, `${SITE}/about-us`);
  assert.equal(tags.length, 2);
  assert.deepEqual(tags[0], { src: 'https://www.googletagmanager.com/gtag/js?id=G-TEST1' });
  assert.match(tags[1].inline, /gtag\('config','G-TEST1'\)/);
  assert.equal(extractAnalytics(null, SITE).length, 0);
});

test('CSS: relative url() and @import become absolute (the copy lives somewhere else)', () => {
  const css = `@import "base.css"; @font-face{src:url(../fonts/a.woff2)} .a{background:url('/img/b.png')} .c{background:url(data:image/png;base64,xx)} .d{background:url(https://cdn.example/x.png)}`;
  const out = absolutizeCssUrls(css, `${SITE}/assets/index-abc123.css`);
  assert.match(out, /@import "https:\/\/site\.example\/assets\/base\.css"/);
  assert.match(out, /url\(https:\/\/site\.example\/fonts\/a\.woff2\)/);
  assert.match(out, /url\('https:\/\/site\.example\/img\/b\.png'\)/);
  assert.match(out, /url\(data:image\/png;base64,xx\)/);
  assert.match(out, /url\(https:\/\/cdn\.example\/x\.png\)/);
});

function fakeFetch(map) {
  const calls = [];
  const impl = async (url) => {
    calls.push(String(url));
    const body = map[String(url)];
    if (body === undefined) return { ok: false, status: 404, text: async () => '' };
    return { ok: true, status: 200, text: async () => body };
  };
  return { impl, calls };
}

test('CSS download: files stored by content hash; fonts stay links; a failed download stays a live link', async () => {
  const { impl } = fakeFetch({ [`${SITE}/a.css`]: '.a{color:red}' });
  const warnings = [];
  const { head, css } = await storeHeadCss(
    [
      { type: 'link', href: `${SITE}/a.css`, media: null },
      { type: 'link', href: 'https://fonts.googleapis.com/css2?family=Inter', media: null },
      { type: 'link', href: `${SITE}/missing.css`, media: 'screen' },
      { type: 'style', css: '.b{}', media: null },
    ],
    { fetchImpl: impl, warn: (w) => warnings.push(w) }
  );
  assert.equal(head[0].type, 'css');
  assert.match(head[0].name, /^[a-f0-9]{16}\.css$/);
  assert.equal(css[head[0].name], '.a{color:red}');
  assert.equal(head[0].inline, false);
  assert.deepEqual(head[1], { type: 'link', href: 'https://fonts.googleapis.com/css2?family=Inter', media: null });
  assert.deepEqual(head[2], { type: 'link', href: `${SITE}/missing.css`, media: 'screen' });
  assert.equal(head[3].inline, true);
  assert.equal(warnings.length, 1);
});

test('capture end to end (fake browser + fetch): inner page, CSS downloaded, analytics, hash', async () => {
  const rendered = [];
  const renderPage = async (url) => (rendered.push(url), { html: url.endsWith('/about-us') ? INNER : HOME, finalUrl: url, colors: url.endsWith('/about-us') ? { accent: 'rgb(41, 129, 251)', background: 'rgb(10, 10, 20)', text: 'rgb(240, 240, 240)', bodyFont: 'Inter', headingFont: 'Manrope' } : null });
  const { impl } = fakeFetch({
    [`${SITE}/about-us`]: INNER,
    [`${SITE}/assets/index-abc123.css`]: '.site-header{background:url(img/h.png)}',
    [`${SITE}/assets/late.css`]: '.late{}',
    [`${SITE}/assets/print-trick.css`]: '.p{}',
  });
  const { shell, css } = await captureSiteShell({ sourceUrl: `${SITE}/`, deps: { renderPage, fetchImpl: impl, now: () => new Date('2026-11-26T10:00:00Z') } });
  assert.deepEqual(rendered, [`${SITE}/`, `${SITE}/about-us`]);
  assert.equal(shell.pageUrl, `${SITE}/about-us`);
  assert.equal(shell.capturedAt, '2026-11-26T10:00:00.000Z');
  assert.equal(shell.approvedAt, null);
  assert.equal(shell.analytics.length, 2);
  assert.equal(Object.keys(css).length, 4, '3 downloaded files + 1 inline block');
  assert.ok(Object.values(css).includes(`.site-header{background:url(${SITE}/assets/img/h.png)}`));
  assert.equal(shell.hash, shellHash(shell));
  assert.equal(shell.accentColor, 'rgb(41, 129, 251)', 'the measured header button colour wins');
  assert.equal(shell.designTokens.backgroundColor, 'rgb(10, 10, 20)');
  assert.equal(shell.designTokens.headingFontFamily, 'Manrope');
  const again = await captureSiteShell({ sourceUrl: `${SITE}/`, deps: { renderPage, fetchImpl: impl, now: () => new Date('2026-12-01T00:00:00Z') } });
  assert.equal(again.shell.hash, shell.hash, 'same site -> same hash, whatever the capture time');
});

test('capture: no header or footer at all -> clear error (nothing saved)', async () => {
  const renderPage = async (url) => ({ html: '<html><body><a href="/about">a</a><p>x</p></body></html>', finalUrl: url });
  await assert.rejects(captureSiteShell({ sourceUrl: `${SITE}/`, deps: { renderPage, fetchImpl: fakeFetch({}).impl } }), /No header or footer found on https:\/\/site\.example\/about/);
});

// Minimal Supabase fake: records calls, returns { error: null } / data.
function fakeDb(rows = []) {
  const calls = [];
  const chain = (table, op, payload) => {
    const q = { table, op, payload, filters: [] };
    calls.push(q);
    const self = {
      eq: (...a) => (q.filters.push(['eq', ...a]), self),
      in: (...a) => (q.filters.push(['in', ...a]), self),
      not: (...a) => (q.filters.push(['not', ...a]), self),
      then: (resolve) => resolve(op === 'select' ? { data: rows, error: null } : { error: null }),
    };
    return self;
  };
  return {
    calls,
    from: (table) => ({
      upsert: (payload, opts) => chain(table, 'upsert', { payload, opts }),
      update: (payload) => chain(table, 'update', payload),
      delete: () => chain(table, 'delete'),
      select: (cols) => chain(table, 'select', cols),
    }),
  };
}

test('save: CSS rows upserted, shell saved on the project, CSS no longer used pruned', async () => {
  const db = fakeDb();
  await saveSiteShell({ projectId: 'p1', shell: { hash: 'h' }, css: { 'aaaaaaaaaaaaaaaa.css': '.a{}' }, db });
  assert.deepEqual(db.calls.map((c) => `${c.table}:${c.op}`), ['pseo_site_shell_css:upsert', 'pseo_projects:update', 'pseo_site_shell_css:delete']);
  assert.deepEqual(db.calls[0].payload.payload, [{ project_id: 'p1', name: 'aaaaaaaaaaaaaaaa.css', css: '.a{}' }]);
  assert.deepEqual(db.calls[1].payload, { site_shell: { hash: 'h' } });
  assert.deepEqual(db.calls[2].filters.at(-1), ['not', 'name', 'in', '("aaaaaaaaaaaaaaaa.css")']);
});

test('load: no shell -> null without a database call; missing CSS -> null (fall back to scraping)', async () => {
  const db = fakeDb([]);
  assert.equal(await loadSiteShell({ id: 'p1', site_shell: null }, { db }), null);
  assert.equal(db.calls.length, 0);
  const shell = { headerHtml: '<header/>', head: [{ type: 'css', name: 'aaaaaaaaaaaaaaaa.css', inline: false }] };
  assert.equal(await loadSiteShell({ id: 'p1', site_shell: shell }, { db }), null);
  const ok = await loadSiteShell({ id: 'p1', site_shell: shell }, { db: fakeDb([{ name: 'aaaaaaaaaaaaaaaa.css', css: '.a{}' }]) });
  assert.deepEqual(ok.css, { 'aaaaaaaaaaaaaaaa.css': '.a{}' });
});

// ---- rendering ----

const SHELL = {
  origin: SITE,
  pageUrl: `${SITE}/about-us`,
  htmlAttrs: { lang: 'en-IN', class: 'js' },
  bodyAttrs: { class: 'page-about' },
  wrappers: [{ tag: 'div', attrs: { id: 'root' } }],
  headerHtml: '<header class="site-header">Real menu</header>',
  footerHtml: '<footer class="site-footer">Real footer</footer>',
  faviconUrl: `${SITE}/favicon.png`,
  head: [
    { type: 'css', name: '1111111111111111.css', inline: false, media: null },
    { type: 'link', href: 'https://fonts.googleapis.com/css2?family=Inter', media: null },
    { type: 'css', name: '2222222222222222.css', inline: true, media: 'screen' },
  ],
  css: { '1111111111111111.css': '.site-header{color:red}', '2222222222222222.css': '.x{content:"</style><script>bad()</script>"}' },
  analytics: [{ src: 'https://www.googletagmanager.com/gtag/js?id=G-TEST1' }, { inline: "gtag('config','G-TEST1')" }],
  accentColor: '#cd3e2d',
  designTokens: null,
};
const CONTENT = { meta: { title: 'T', description: 'D' }, sections: [{ heading: 'H', level: 'h2', bodyHtml: '<p>Body</p>' }], faq: [] };
const ENTRY = { keyword: 'export guide' };

test('render: the stored shell wraps the page (attributes, wrappers, header, footer, favicon, analytics)', () => {
  const scraped = { headerHtml: '<header>SCRAPED</header>', stylesheetUrls: ['https://site.example/old.css'] };
  const { html } = renderStaticHtmlPage({ content: CONTENT, entry: ENTRY, siteProfile: { siteShell: SHELL, externalChrome: scraped }, shellCssHref: (n) => `/pseo-pages/_shell/${n}` });
  assert.match(html, /<html lang="en-IN" class="js">/);
  assert.match(html, /<body class="page-about"><div id="root">\n<header class="site-header">Real menu<\/header>/);
  assert.match(html, /<footer class="site-footer">Real footer<\/footer><\/div>/);
  assert.doesNotMatch(html, /SCRAPED|old\.css/, 'the per-page scrape is not used when a shell exists');
  assert.match(html, /<link rel="icon" href="https:\/\/site\.example\/favicon\.png" \/>/);
  assert.match(html, /<link rel="stylesheet" href="\/pseo-pages\/_shell\/1111111111111111\.css" \/>/, 'downloaded CSS linked next to the pages');
  assert.match(html, /<style media="screen">\.x\{content:"<\\\/style><script>bad\(\)<\/script>"\}<\/style>/, 'inline block cannot close its <style> early');
  assert.match(html, /<script async src="https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-TEST1"><\/script>/);
  assert.match(html, /border-left: 3px solid #cd3e2d/, 'content accent from the shell');
  assert.ok(html.indexOf('1111111111111111') < html.indexOf('fonts.googleapis') && html.indexOf('fonts.googleapis') < html.indexOf('.x{'), 'CSS keeps the site order');
});

test('render: without a CSS URL the downloaded CSS is inlined; previews leave the analytics tag out', () => {
  const { html } = renderStaticHtmlPage({ content: CONTENT, entry: ENTRY, siteProfile: { siteShell: SHELL }, analytics: false });
  assert.match(html, /<style>\.site-header\{color:red\}<\/style>/);
  assert.doesNotMatch(html, /googletagmanager|gtag\(/);
});

test('render: no shell -> today\'s scraped header/footer, unchanged', () => {
  const scraped = { headerHtml: '<header>SCRAPED</header>', footerHtml: '<footer>F</footer>', stylesheetUrls: ['https://site.example/old.css'], assetBaseUrl: SITE };
  const { html } = renderStaticHtmlPage({ content: CONTENT, entry: ENTRY, siteProfile: { externalChrome: scraped, siteShell: null } });
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<body>\n<header>SCRAPED<\/header>/);
  assert.match(html, /<link rel="stylesheet" href="https:\/\/site\.example\/old\.css" \/>/);
});

test('shellCssFiles: only downloaded (non-inline) CSS, under <dir>/_shell/', () => {
  assert.deepEqual(shellCssFiles(SHELL, 'pseo-pages'), [{ path: 'pseo-pages/_shell/1111111111111111.css', name: '1111111111111111.css', content: '.site-header{color:red}' }]);
  assert.deepEqual(shellCssFiles(SHELL, '').map((f) => f.path), ['_shell/1111111111111111.css']);
  assert.deepEqual(shellCssFiles(null, 'x'), []);
});

// ---- re-render after a refresh ----

test('static pages: VPS SFTP, a GitHub output folder, or the GitHub .html fallback; not WordPress/routes', () => {
  const page = (p) => ({ page_path: p });
  assert.equal(isStaticPage(page(null), { deploymentTarget: { method: 'vps', config: { sshHost: 'h' } } }), true);
  assert.equal(isStaticPage(page(null), { deploymentTarget: { method: 'vps', config: { webhookUrl: 'x' } } }), false);
  assert.equal(isStaticPage(page(null), { deploymentTarget: { method: 'wordpress', config: {} } }), false);
  assert.equal(isStaticPage(page(null), { sourceTarget: { method: 'github', config: { pseoOutputFolder: 'pseo-pages' } } }), true);
  assert.equal(isStaticPage(page('/pseo-pages/x.html'), { sourceTarget: { method: 'github', config: {} } }), true);
  assert.equal(isStaticPage({ expected_url: 'https://s/pseo-pages/x.html' }, { sourceTarget: { method: 'github', config: {} } }), true);
  assert.equal(isStaticPage(page('/insights/x'), { sourceTarget: { method: 'github', config: {} } }), false, 'a React route');
});

test('re-render: published static pages, one at a time; a failure does not stop the rest; no saved content -> skipped with a reason', async () => {
  const saved = { sections: [{ heading: 'H', bodyHtml: '<p>x</p>' }] };
  const entries = [
    { id: 'a', keyword: 'kw a', generation_status: 'live', generated_content: saved, page_path: '/pseo-pages/a.html' },
    { id: 'b', keyword: 'kw b', generation_status: 'committed', generated_content: saved, expected_url: 'https://s/pseo-pages/b.html' },
    { id: 'c', keyword: 'kw c', generation_status: 'verification_failed', generated_content: saved, page_path: '/pseo-pages/c.html' },
    { id: 'd', keyword: 'kw d', generation_status: 'idle', generated_content: saved, page_path: '/pseo-pages/d.html' },
    { id: 'e', keyword: 'kw e', generation_status: 'live', generated_content: null, page_path: '/pseo-pages/e.html' },
  ];
  const pages = staticPagesToRerender({ entries, sourceTarget: { method: 'github', config: {} } });
  assert.deepEqual(pages.map((p) => p.id), ['a', 'b', 'c', 'e'], 'a page with no saved content is listed, so it can be reported');
  const order = [];
  const result = await rerenderStaticPages({
    pages,
    publish: async (entry) => {
      order.push(entry.id);
      if (entry.id === 'b') throw new Error('boom');
    },
  });
  assert.deepEqual(order, ['a', 'b', 'c'], 'e is never published (it would crash or publish a blank page)');
  assert.deepEqual(result, {
    total: 4,
    done: 2,
    failed: 1,
    skipped: 1,
    failedIds: ['b'],
    problems: [
      { entryId: 'b', keyword: 'kw b', reason: 'boom' },
      { entryId: 'e', keyword: 'kw e', reason: 'no saved content, re-publish needed' },
    ],
  });
});

// ---- automatic capture + admin "capture all" ----
import { ensureSiteShell, projectUsesShell, captureAllShells } from './siteShell.js';

test('projectUsesShell: a VPS SFTP upload or a GitHub repo (each page publishes through its own connection)', () => {
  assert.equal(projectUsesShell({ deploymentTarget: { method: 'vps', config: { sshHost: 'h' } } }), true);
  assert.equal(projectUsesShell({ deploymentTarget: { method: 'wordpress', config: {} }, sourceTarget: { method: 'github' } }), true, 'its GitHub static pages use the shell');
  assert.equal(projectUsesShell({ deploymentTarget: { method: 'wordpress', config: {} } }), false);
  assert.equal(projectUsesShell({ sourceTarget: { method: 'github', config: {} } }), true);
  assert.equal(projectUsesShell({ sourceTarget: { method: 'nextjs', config: {} } }), false);
  assert.equal(projectUsesShell({}), false);
});

function ensureDeps(over = {}) {
  const calls = { capture: 0, save: 0, read: 0, load: 0 };
  return {
    calls,
    deps: {
      readStoredShell: async () => (calls.read++, null),
      loadSiteShell: async (p) => (calls.load++, { ...p.site_shell, css: {} }),
      captureSiteShell: async () => (calls.capture++, { shell: { hash: 'h1', headerHtml: '<header/>' }, css: { 'a.css': '.a{}' } }),
      saveSiteShell: async () => {
        calls.save++;
      },
      ...over,
    },
  };
}

test('ensureSiteShell: no stored shell -> captured and saved once, even with concurrent callers', async () => {
  const { calls, deps } = ensureDeps();
  const project = { id: 'ens-1', source_url: SITE };
  const [a, b] = await Promise.all([ensureSiteShell(project, deps), ensureSiteShell(project, deps)]);
  assert.equal(calls.capture, 1);
  assert.equal(calls.save, 1);
  assert.deepEqual(a, { hash: 'h1', headerHtml: '<header/>', css: { 'a.css': '.a{}' } });
  assert.equal(a, b, 'the second caller shares the first capture');
});

test('ensureSiteShell: a shell already stored (even if the in-memory project is stale) is loaded, not captured', async () => {
  const { calls, deps } = ensureDeps({ readStoredShell: async () => ({ hash: 'stored', headerHtml: '<header/>' }) });
  const shell = await ensureSiteShell({ id: 'ens-2', source_url: SITE, site_shell: null }, deps);
  assert.equal(shell.hash, 'stored');
  assert.equal(calls.capture, 0);
});

test('ensureSiteShell: a failed capture returns null (pages fall back to scraping) and is not retried for an hour', async () => {
  let t = 1_000_000;
  const { calls, deps } = ensureDeps({ captureSiteShell: async () => (calls.capture++, Promise.reject(new Error('No header or footer found'))), now: () => t });
  const project = { id: 'ens-3', source_url: SITE };
  assert.equal(await ensureSiteShell(project, deps), null);
  assert.equal(await ensureSiteShell(project, deps), null);
  assert.equal(calls.capture, 1, 'cooldown: not retried for every page');
  t += 61 * 60 * 1000;
  await ensureSiteShell(project, deps);
  assert.equal(calls.capture, 2, 'retried after the cooldown');
  assert.equal(await ensureSiteShell({ id: 'x', source_url: null }, deps), null, 'builder projects (no website URL) never capture');
});

test('capture all: one site at a time, active runs skipped, failures reported, only static pages re-rendered', async () => {
  const order = [];
  const github = { method: 'github', config: {} };
  const projects = [
    { project: { id: 'p1', source_url: 'https://a.example' }, sourceTarget: github },
    { project: { id: 'p2', source_url: 'https://b.example' }, sourceTarget: github },
    { project: { id: 'p3', source_url: 'https://c.example' }, deploymentTarget: { method: 'vps', config: { sshHost: 'h' } } },
  ];
  const entries = {
    p1: [{ id: 'e1', generation_status: 'live', generated_content: {}, page_path: '/pseo-pages/e1.html' }, { id: 'e2', generation_status: 'live', generated_content: {}, page_path: '/insights/e2' }],
    p3: [{ id: 'e3', generation_status: 'committed', generated_content: {} }],
  };
  const report = await captureAllShells({
    projects,
    deps: {
      isRunActive: (id) => id === 'p2',
      capture: async ({ sourceUrl }) => {
        order.push(`capture ${sourceUrl}`);
        if (sourceUrl === 'https://c.example') return { shell: { hash: 'c', warnings: [] }, css: {} };
        return { shell: { hash: 'a', warnings: ['no footer found'] }, css: {} };
      },
      save: async ({ projectId }) => order.push(`save ${projectId}`),
      loadEntries: async (project) => entries[project.id] || [],
      rerender: async (project, pages) => {
        order.push(`rerender ${project.id} ${pages.map((p) => p.id).join(',')} shell=${project.site_shell.hash}`);
        return { done: pages.length, failed: 0 };
      },
    },
  });
  assert.deepEqual(order, ['capture https://a.example', 'save p1', 'rerender p1 e1 shell=a', 'capture https://c.example', 'save p3', 'rerender p3 e3 shell=c']);
  assert.deepEqual(
    report.map((r) => [r.projectId, r.status, r.pages ?? null, r.rerendered ?? null]),
    [['p1', 'done', 1, 1], ['p2', 'skipped', null, null], ['p3', 'done', 1, 1]]
  );
  assert.deepEqual(report[0].warnings, ['no footer found']);

  const failed = await captureAllShells({
    projects: [projects[0], projects[2]],
    deps: { isRunActive: () => false, capture: async ({ sourceUrl }) => (sourceUrl.includes('a.') ? Promise.reject(new Error('timeout')) : { shell: { warnings: [] }, css: {} }), save: async () => {}, loadEntries: async () => [], rerender: async () => ({}) },
  });
  assert.deepEqual(failed.map((r) => [r.status, r.detail || null]), [['failed', 'timeout'], ['done', null]], 'one failed site does not stop the rest');
});

// ---- which shell each page carries: "Retry failed pages" from the database ----
import { rerenderSummary, shellStampFor, pagesNotOnCurrentShell, retryPagesNotOnShell, hasRenderableContent, splitRenderable, NO_CONTENT_REASON } from './siteShell.js';

test('re-render summary keeps failed ids and each page\'s reason (first 50)', async () => {
  const fail = (i) => ({ entryId: `f${i}`, keyword: null, reason: 'x'.repeat(400) });
  const summary = rerenderSummary(60, Array.from({ length: 55 }, (_, i) => fail(i)), [{ entryId: 's', keyword: 'k', reason: NO_CONTENT_REASON }]);
  assert.deepEqual([summary.done, summary.failed, summary.skipped, summary.failedIds.length], [4, 55, 1, 55]);
  assert.equal(summary.problems.length, 50);
  assert.equal(summary.problems[0].reason.length, 300, 'long reasons are trimmed');
});

test('saved content check: null, {}, and no sections all count as "no saved content"', () => {
  assert.equal(hasRenderableContent({ generated_content: { sections: [{ heading: 'h' }] } }), true);
  for (const c of [null, undefined, {}, { sections: [] }, { sections: null }, 'text']) assert.equal(hasRenderableContent({ generated_content: c }), false, JSON.stringify(c));
  assert.deepEqual(splitRenderable([{ id: 'x', keyword: 'k', generated_content: null }]).skipped, [{ entryId: 'x', keyword: 'k', reason: 'no saved content, re-publish needed' }]);
});

test('shellStampFor: only a static .html file written with a stored shell is stamped', () => {
  const withShell = { siteShell: { hash: 'h2' } };
  assert.equal(shellStampFor(withShell, { filePath: '/pseo-pages/a.html' }), 'h2');
  assert.equal(shellStampFor(withShell, { filePath: '/var/www/site/a.html' }), 'h2', 'VPS upload');
  assert.equal(shellStampFor(withShell, { filePath: '/insights/a' }), null, 'a React route does not use the shell');
  assert.equal(shellStampFor(withShell, { filePath: 'app/pseo/a/page.tsx' }), null, 'Next.js');
  assert.equal(shellStampFor({ siteShell: null }, { filePath: '/pseo-pages/a.html' }), null, 'no shell yet');
});

test('pages not on the current shell: never stamped or an older stamp; static published pages only', () => {
  const github = { method: 'github', config: {} };
  const entries = [
    { id: 'current', generation_status: 'live', generated_content: {}, page_path: '/pseo-pages/a.html', site_shell_hash: 'h2' },
    { id: 'old', generation_status: 'live', generated_content: {}, page_path: '/pseo-pages/b.html', site_shell_hash: 'h1' },
    { id: 'never', generation_status: 'committed', generated_content: {}, expected_url: 'https://s/pseo-pages/c.html', site_shell_hash: null },
    { id: 'route', generation_status: 'live', generated_content: {}, page_path: '/insights/d', site_shell_hash: null },
    { id: 'draft', generation_status: 'generated', generated_content: {}, page_path: null, site_shell_hash: null },
  ];
  assert.deepEqual(pagesNotOnCurrentShell({ entries, shellHash: 'h2', sourceTarget: github }).map((e) => e.id), ['old', 'never']);
  assert.deepEqual(pagesNotOnCurrentShell({ entries, shellHash: null, sourceTarget: github }), [], 'no shell -> nothing to retry');
});

test('retry failed pages (from the database): per site, only pages not on its shell, active runs skipped, failures reported', async () => {
  const github = { method: 'github', config: {} };
  const stale = (id, hash) => ({ id, generation_status: 'live', generated_content: {}, page_path: `/pseo-pages/${id}.html`, site_shell_hash: hash });
  const entries = { p1: [stale('a', 'h1'), stale('b', 'new1')], p2: [stale('x', null)], p3: [stale('y', null)] };
  const rerendered = [];
  const report = await retryPagesNotOnShell({
    projects: [
      { project: { id: 'p1', source_url: 'https://a.example', site_shell: { hash: 'new1' } }, sourceTarget: github },
      { project: { id: 'p2', source_url: 'https://b.example', site_shell: { hash: 'new2' } }, sourceTarget: github },
      { project: { id: 'p3', source_url: 'https://c.example', site_shell: { hash: 'new3' } }, sourceTarget: github },
    ],
    deps: {
      isRunActive: (id) => id === 'p2',
      loadEntries: async (project) => entries[project.id],
      rerender: async (project, pages) => {
        rerendered.push(`${project.id}:${pages.map((p) => p.id).join(',')}`);
        if (project.id === 'p3') throw new Error('GitHub down');
        return { done: pages.length, failed: 0 };
      },
    },
  });
  assert.deepEqual(rerendered, ['p1:a', 'p3:y']);
  assert.deepEqual(report.map((r) => [r.projectId, r.status, r.pages ?? null, r.rerendered ?? null]), [['p1', 'done', 1, 1], ['p2', 'skipped', null, null], ['p3', 'failed', 1, null]]);
  assert.equal(report[2].detail, 'GitHub down');
});

test('capture all records each site\'s failed and skipped pages with their reasons', async () => {
  const report = await captureAllShells({
    projects: [{ project: { id: 'p1', source_url: 'https://a.example' }, sourceTarget: { method: 'github', config: {} } }],
    deps: {
      isRunActive: () => false,
      capture: async () => ({ shell: { warnings: [] }, css: {} }),
      save: async () => {},
      loadEntries: async () => [{ id: 'e1', generation_status: 'live', generated_content: {}, page_path: '/pseo-pages/e1.html' }],
      rerender: async () => rerenderSummary(2, [{ entryId: 'e1', keyword: 'k1', reason: 'GitHub token expired, reconnect in Publishing settings (Failed to fetch branch ref: HTTP 401)' }], [{ entryId: 'e2', keyword: 'k2', reason: NO_CONTENT_REASON }]),
    },
  });
  assert.deepEqual(report[0].failedIds, ['e1']);
  assert.equal(report[0].skipped, 1);
  assert.deepEqual(report[0].problems.map((p) => p.reason), ['GitHub token expired, reconnect in Publishing settings (Failed to fetch branch ref: HTTP 401)', NO_CONTENT_REASON]);
});
