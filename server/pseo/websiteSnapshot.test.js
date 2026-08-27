import test from 'node:test';
import assert from 'node:assert/strict';
import { readWebsiteSnapshot, sanitizeCapturedHtml } from './websiteSnapshot.js';

test('builds a website snapshot from a valid url', async () => {
  const result = await readWebsiteSnapshot(
    { websiteUrl: 'https://example.com/about/' },
    {
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        text: async () => '<html><head><title>Example</title><meta name="description" content="Hello world" /></head><body><h1>Welcome</h1><p>Some body text</p></body></html>',
      }),
    }
  );

  assert.equal(result.status, 'success');
  assert.equal(result.data.title, 'Example');
  assert.equal(result.data.description, 'Hello world');
  assert.equal(result.data.headings[0], 'Welcome');
});

test('captures fuller body text, safely capped, alongside the existing textPreview', async () => {
  const paragraph = 'Precision manufacturing services for industrial clients. '.repeat(200); // well over the 6000-char cap
  const html = `<html><head><title>Acme Mfg</title></head><body><h1>Acme</h1><p>${paragraph}</p></body></html>`;
  const result = await readWebsiteSnapshot(
    { websiteUrl: 'https://acme.example/' },
    { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }) }
  );

  assert.equal(result.status, 'success');
  // Existing field, untouched — still capped at 400 chars.
  assert.ok(result.data.textPreview.length <= 401);
  // New field — much fuller, but still bounded so one huge page can't blow
  // up a downstream prompt.
  assert.ok(result.data.bodyText.length > result.data.textPreview.length);
  assert.ok(result.data.bodyText.length <= 6001);
});

test('extracts same-origin links with title/path, excluding cross-origin/anchor/mailto links', async () => {
  const html = `<html><head><title>Acme Mfg</title></head><body>
    <nav>
      <a href="/services">Our Services</a>
      <a href="/about">About Us</a>
      <a href="/services">Our Services</a>
    </nav>
    <a href="https://otherdomain.example/partner">Partner site</a>
    <a href="#top">Back to top</a>
    <a href="mailto:hello@acme.example">Email us</a>
    <p>Some body text.</p>
  </body></html>`;
  const result = await readWebsiteSnapshot(
    { websiteUrl: 'https://acme.example/' },
    { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }) }
  );

  assert.equal(result.status, 'success');
  const paths = result.data.links.map((l) => l.path);
  assert.deepEqual(paths, ['/services', '/about']); // deduped, cross-origin/anchor/mailto excluded
  assert.equal(result.data.links[0].title, 'Our Services');
});

test('falls back to a humanized path segment when a link has no visible text', async () => {
  const html = '<html><head><title>Acme</title></head><body><nav><a href="/contact-us"></a></nav></body></html>';
  const result = await readWebsiteSnapshot(
    { websiteUrl: 'https://acme.example/' },
    { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }) }
  );

  assert.equal(result.data.links[0].path, '/contact-us');
  assert.equal(result.data.links[0].title, 'Contact Us');
});

test('empty/partial website content degrades gracefully with a warning, not a crash', async () => {
  const html = '<html><head></head><body></body></html>'; // no title, no headings, no text — e.g. a JS-only shell
  const result = await readWebsiteSnapshot(
    { websiteUrl: 'https://spa.example/' },
    { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }) }
  );

  assert.equal(result.status, 'success');
  assert.equal(result.data.title, '');
  assert.deepEqual(result.data.headings, []);
  assert.equal(result.data.bodyText, '');
  assert.deepEqual(result.data.links, []);
  assert.ok(result.warnings.some((w) => w.includes('JavaScript-rendered')));
});

test('unreachable url (network failure) fails gracefully with structured errors', async () => {
  const result = await readWebsiteSnapshot(
    { websiteUrl: 'https://unreachable.example/' },
    {
      fetchImpl: async () => {
        throw new Error('getaddrinfo ENOTFOUND unreachable.example');
      },
    }
  );

  assert.equal(result.status, 'failed');
  assert.equal(result.data.bodyText, '');
  assert.deepEqual(result.data.links, []);
  assert.ok(result.errors.length > 0);
});

test('unreachable url (non-2xx response, e.g. a timeout-driven gateway error) fails gracefully', async () => {
  const result = await readWebsiteSnapshot(
    { websiteUrl: 'https://slow.example/' },
    { fetchImpl: async () => ({ ok: false, status: 504, text: async () => '' }) }
  );

  assert.equal(result.status, 'failed');
  assert.ok(result.errors.some((e) => e.includes('504')));
});

// ---- externalChrome capture (site-aware PSEO rendering pass) ----
// Mirrors QuickICP's own real, confirmed-via-curl markup shape: <nav>
// nested inside <header>, a logo <img> inside that header, a real
// <link rel="stylesheet"> plus a Google Fonts link, and a <footer> with its
// own logo + inline <svg> social icons.
const REAL_SITE_HTML = `<!doctype html><html><head>
  <title>QuickICP</title>
  <link rel="stylesheet" href="/assets/styles-abc123.css" />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans" />
</head><body>
  <header class="sticky top-0 border-b bg-background">
    <nav aria-label="Main">
      <a href="/"><img src="/assets/logo.png" alt="QuickICP logo" /></a>
      <a href="/pricing">Pricing</a>
    </nav>
  </header>
  <main><h1>Welcome</h1><p>Some body text.</p></main>
  <footer class="border-t bg-surface">
    <img src="/assets/logo.png" alt="QuickICP logo" />
    <a href="https://linkedin.com/company/quickicp"><svg><path d="M0 0"></path></svg></a>
  </footer>
</body></html>`;

test('captures header/footer/stylesheet/font/logo chrome from a real (SSR) page, header-nested nav not duplicated', async () => {
  const result = await readWebsiteSnapshot(
    { websiteUrl: 'https://www.quickicp.com/' },
    { fetchImpl: async () => ({ ok: true, status: 200, text: async () => REAL_SITE_HTML }) }
  );

  assert.equal(result.status, 'success');
  const chrome = result.data.externalChrome;
  assert.ok(chrome, 'expected externalChrome to be captured');
  assert.match(chrome.headerHtml, /<header/);
  assert.match(chrome.headerHtml, /Pricing/);
  // nav is nested inside header on this page — must NOT also be reported
  // separately (would duplicate the same markup for a consumer rendering both).
  assert.equal(chrome.navHtml, null);
  assert.match(chrome.footerHtml, /<footer/);
  assert.deepEqual(chrome.stylesheetUrls, ['https://www.quickicp.com/assets/styles-abc123.css']);
  assert.deepEqual(chrome.fontUrls, ['https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans']);
  assert.equal(chrome.logoUrl, 'https://www.quickicp.com/assets/logo.png');
  assert.equal(chrome.assetBaseUrl, 'https://www.quickicp.com');
  assert.equal(chrome.designTokens, null); // deliberately not attempted in this pass
  // Existing behavior (links/headings/etc.) must be completely unaffected.
  assert.equal(result.data.headings[0], 'Welcome');
});

test('captures a genuinely separate top-level <nav> (not nested in <header>) as its own navHtml', async () => {
  const html = `<html><head><title>x</title></head><body>
    <header><a href="/">Home</a></header>
    <nav aria-label="Secondary"><a href="/docs">Docs</a></nav>
    <footer>Copyright</footer>
  </body></html>`;
  const result = await readWebsiteSnapshot({ websiteUrl: 'https://acme.example/' }, { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }) });
  assert.match(result.data.externalChrome.navHtml, /Docs/);
});

test('no header/nav/footer at all — externalChrome is null, no Playwright fallback attempted when none is provided', async () => {
  const html = '<html><head><title>Acme</title></head><body><div id="root"></div></body></html>';
  const result = await readWebsiteSnapshot({ websiteUrl: 'https://spa.example/' }, { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }) });
  assert.equal(result.data.externalChrome, null);
});

test('sanitizeCapturedHtml strips <script> tags, inline event handlers, and javascript:/data: hrefs', () => {
  const dirty = `<header><script>alert(1)</script><a href="javascript:alert(2)" onclick="alert(3)">Home</a><img src="data:text/html,evil" onerror="alert(4)" /></header>`;
  const clean = sanitizeCapturedHtml(dirty);
  assert.ok(!clean.includes('<script'));
  assert.ok(!clean.includes('onclick'));
  assert.ok(!clean.includes('onerror'));
  assert.ok(!clean.includes('javascript:'));
  assert.ok(!clean.includes('data:text/html'));
  assert.match(clean, /Home/); // the safe content itself survives
});

test('sanitizeCapturedHtml strips <iframe> entirely', () => {
  const dirty = `<footer><iframe src="https://evil.example"></iframe><p>Copyright</p></footer>`;
  const clean = sanitizeCapturedHtml(dirty);
  assert.ok(!clean.includes('<iframe'));
  assert.match(clean, /Copyright/);
});

test('sanitizeCapturedHtml never wraps a fragment in a duplicate <html>/<head>/<body>', () => {
  const clean = sanitizeCapturedHtml('<header><a href="/">Home</a></header>');
  assert.ok(!clean.includes('<html'));
  assert.ok(!clean.includes('<body'));
});

test('a captured header containing a malicious script is sanitized end-to-end through readWebsiteSnapshot itself', async () => {
  const html = `<html><head><title>x</title></head><body>
    <header><script>document.location='https://evil.example'</script><a href="/">Home</a></header>
    <footer onclick="steal()">Copyright</footer>
  </body></html>`;
  const result = await readWebsiteSnapshot({ websiteUrl: 'https://acme.example/' }, { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }) });
  assert.ok(!result.data.externalChrome.headerHtml.includes('<script'));
  assert.ok(!result.data.externalChrome.footerHtml.includes('onclick'));
});

test('Playwright fallback (injected, no real browser launched) is used only when the static fetch found no chrome', async () => {
  let calledWithUrl = null;
  const renderExternalChromeImpl = async (url) => {
    calledWithUrl = url;
    return { chrome: { headerHtml: '<header>Rendered by headless browser</header>', navHtml: null, footerHtml: null, stylesheetUrls: [], fontUrls: [], logoUrl: null, assetBaseUrl: 'https://spa.example', designTokens: null } };
  };
  const html = '<html><head><title>Acme</title></head><body><div id="root"></div></body></html>'; // client-rendered shell, no chrome
  const result = await readWebsiteSnapshot(
    { websiteUrl: 'https://spa.example/' },
    { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }), renderExternalChromeImpl }
  );

  assert.equal(calledWithUrl, 'https://spa.example/');
  assert.match(result.data.externalChrome.headerHtml, /Rendered by headless browser/);
});

test('Playwright fallback is NOT invoked when the static fetch already found real chrome', async () => {
  let called = false;
  const renderExternalChromeImpl = async () => {
    called = true;
    return { chrome: null };
  };
  const result = await readWebsiteSnapshot(
    { websiteUrl: 'https://www.quickicp.com/' },
    { fetchImpl: async () => ({ ok: true, status: 200, text: async () => REAL_SITE_HTML }), renderExternalChromeImpl }
  );

  assert.equal(called, false);
  assert.ok(result.data.externalChrome.headerHtml);
});

test('Playwright fallback failure degrades gracefully — externalChrome stays null, a warning is recorded, no crash', async () => {
  const renderExternalChromeImpl = async () => ({ chrome: null, error: 'headless browser unavailable: playwright not installed' });
  const html = '<html><head><title>Acme</title></head><body><div id="root"></div></body></html>';
  const result = await readWebsiteSnapshot(
    { websiteUrl: 'https://spa.example/' },
    { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }), renderExternalChromeImpl }
  );

  assert.equal(result.status, 'success'); // the page read itself still succeeds
  assert.equal(result.data.externalChrome, null);
  assert.ok(result.warnings.some((w) => w.includes('headless render')));
});
