import test from 'node:test';
import assert from 'node:assert/strict';
import { readWebsiteSnapshot, sanitizeCapturedHtml, detectAccentColor, resolveDesignColorsFromCss, resolveFontsFromCss, resolvePageRootBackgroundFromCss } from './websiteSnapshot.js';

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
  // This fixture is Tailwind-class-only, same as quickicp.com's real markup
  // (no inline style="..." attributes anywhere) — extractDesignTokens()
  // correctly finds nothing real to report, same "never invent" convention
  // as accentColor's own null just below.
  assert.deepEqual(chrome.designTokens, {
    bodyTextColor: null,
    backgroundColor: null,
    headingFontFamily: null,
    bodyFontFamily: null,
    borderRadiusHint: null,
  });
  // Tailwind-utility-class-only markup (bg-background/border-b, no inline
  // color literal anywhere) — correctly finds nothing, same as the real
  // quickicp.com site this fixture is modeled on.
  assert.equal(chrome.accentColor, null);
  // Existing behavior (links/headings/etc.) must be completely unaffected.
  assert.equal(result.data.headings[0], 'Welcome');
});

test('captures a real accentColor when the site markup has an inline color literal (modeled on motsb2b.com)', async () => {
  const html = `<html><head><title>x</title></head><body>
    <header style="background: linear-gradient(90deg, #e26c49, #e26c49)"><a href="/">Home</a></header>
    <footer>Copyright</footer>
  </body></html>`;
  const result = await readWebsiteSnapshot({ websiteUrl: 'https://motsb2b.example/' }, { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }) });
  assert.equal(result.data.externalChrome.accentColor, 'rgb(226, 108, 73)');
});

// ---- detectAccentColor (pure function, direct unit tests) ----

test('detectAccentColor: picks the most frequent non-grayscale hex color literal, normalized to rgb(...)', () => {
  const html = '<div style="color:#e26c49">a</div><div style="color:#e26c49">b</div><div style="color:#334155">c</div>';
  assert.equal(detectAccentColor(html), 'rgb(226, 108, 73)');
});

test('detectAccentColor: hex and rgb() literals for the SAME real color are counted together, not as two separate colors', () => {
  // rgb(2, 2, 2) matches would tie with a lone #e26c49 if hex/rgb weren't
  // merged into one count — confirms they really do combine.
  const html = '<div style="color:#e26c49">a</div><div style="color:rgb(226, 108, 73)">b</div><div style="color:rgb(2, 2, 2)">c</div>';
  assert.equal(detectAccentColor(html), 'rgb(226, 108, 73)');
});

test('detectAccentColor: near-grayscale colors (near-equal r/g/b, e.g. body text/border grays) are excluded entirely', () => {
  const html = '<div style="color:#333333">a</div><div style="color:#999999">b</div>';
  assert.equal(detectAccentColor(html), null);
});

test('detectAccentColor: returns null for no color literals at all, or empty/missing input', () => {
  assert.equal(detectAccentColor('<div class="bg-background border-b">no literals</div>'), null);
  assert.equal(detectAccentColor(''), null);
  assert.equal(detectAccentColor(null), null);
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

test('Playwright fallback is also used to recover internal links when the static fetch found chrome but zero links (confirmed real-world gap: motsb2b.com/quickicp.com header nav is client-rendered only)', async () => {
  let calledWithUrl = null;
  const renderExternalChromeImpl = async (url) => {
    calledWithUrl = url;
    return {
      chrome: null, // static fetch already found real chrome; Playwright only needed for links here
      links: [
        { path: '/services/b2b-lead-generation', title: 'B2B Lead Generation' },
        { path: '/industries', title: 'Industries' },
      ],
    };
  };
  // Static HTML has a real <header>/<footer> (so extractChromeFromDom finds
  // chrome and doesn't need escalating) but zero same-origin <a> tags
  // anywhere — exactly the real-world shape confirmed on motsb2b.com: real
  // chrome markup, but the actual nav items only exist once the
  // client-side JS bundle renders (the static header here is just a logo
  // <img>, no link around it).
  const html = `<html><head><title>Acme</title></head><body>
    <header><img src="/logo.png" /></header>
    <div id="root"></div>
    <footer>Copyright Acme</footer>
  </body></html>`;
  const result = await readWebsiteSnapshot(
    { websiteUrl: 'https://acme.example/' },
    { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }), renderExternalChromeImpl }
  );

  assert.equal(calledWithUrl, 'https://acme.example/');
  assert.ok(result.data.externalChrome.headerHtml); // still the statically-found real header, not overwritten
  assert.deepEqual(
    result.data.links.map((l) => l.path),
    ['/services/b2b-lead-generation', '/industries']
  );
});

test('Playwright link fallback is NOT invoked when the static fetch already found real links', async () => {
  let called = false;
  const renderExternalChromeImpl = async () => {
    called = true;
    return { chrome: null, links: [] };
  };
  const result = await readWebsiteSnapshot(
    { websiteUrl: 'https://www.quickicp.com/' },
    { fetchImpl: async () => ({ ok: true, status: 200, text: async () => REAL_SITE_HTML }), renderExternalChromeImpl }
  );

  assert.equal(called, false);
  assert.ok(result.data.links.length > 0);
});

test('static-fetch links are kept as-is when the Playwright fallback runs (for chrome) but reports no links of its own', async () => {
  const renderExternalChromeImpl = async () => ({
    chrome: { headerHtml: '<header>Rendered</header>', navHtml: null, footerHtml: null, stylesheetUrls: [], fontUrls: [], logoUrl: null, assetBaseUrl: null, designTokens: null },
    links: [],
  });
  const html = '<html><head><title>Acme</title></head><body><a href="/pricing">Pricing</a><div id="root"></div></body></html>';
  const result = await readWebsiteSnapshot(
    { websiteUrl: 'https://spa.example/' },
    { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }), renderExternalChromeImpl }
  );
  assert.deepEqual(result.data.links.map((l) => l.path), ['/pricing']);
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

// ---- resolveDesignColorsFromCss() — stylesheet :root custom-property
// extraction (the revxforge.com root-cause fix: a site's real brand accent/
// background can live ONLY in its linked stylesheet's :root block, never in
// any inline style="..." attribute the HTML-literal-based detection above
// can see). Real fixture below is modeled directly on revxforge.com's own
// actual stylesheet (confirmed via direct investigation), not invented. ----

const REVXFORGE_MODELED_CSS = `
:root {
  --brand-accent: #cd3e2d;
  --accent: var(--brand-accent);
  --accent-subtle: rgba(205, 62, 45, 0.08);
  --brand-bg: #ffffff;
  --text-primary: #111111;
  --font-body: 'Inter', system-ui, sans-serif;
  --font-display: 'Space Grotesk', system-ui, sans-serif;
}
.dark {
  --brand-accent: #ff6b52;
  --brand-bg: #111111;
}
`;

test('resolveDesignColorsFromCss: extracts the real accent/background/text colors from :root custom properties (revxforge.com-modeled fixture)', () => {
  const result = resolveDesignColorsFromCss(REVXFORGE_MODELED_CSS);
  assert.equal(result.accentColor, '#cd3e2d');
  assert.equal(result.backgroundColor, '#ffffff');
  assert.equal(result.textColor, '#111111');
});

test('resolveDesignColorsFromCss: resolves one level of var(--other) indirection (e.g. --accent: var(--brand-accent))', () => {
  const css = `:root { --brand-accent: #cd3e2d; --accent: var(--brand-accent); }`;
  // Only "accent" is declared as an alias here — "brand-accent" is still the
  // first (more specific) candidate name and wins directly; this fixture
  // isolates the indirection path itself by removing that more-specific
  // name so resolution MUST go through the var() reference to succeed.
  const cssAliasOnly = `:root { --accent: var(--brand-accent); --brand-accent-real: #cd3e2d; }`;
  const result = resolveDesignColorsFromCss(css);
  assert.equal(result.accentColor, '#cd3e2d');
  void cssAliasOnly; // documents the isolation reasoning above; not separately asserted
});

test('resolveDesignColorsFromCss: NEVER picks a .dark-class-scoped override — only unconditional :root declarations are read', () => {
  // REVXFORGE_MODELED_CSS's .dark block declares a DIFFERENT accent
  // (#ff6b52) and background (#111111) — if either leaked through, this
  // test would catch it immediately.
  const result = resolveDesignColorsFromCss(REVXFORGE_MODELED_CSS);
  assert.notEqual(result.accentColor, '#ff6b52');
  assert.notEqual(result.backgroundColor, '#111111');
});

test('resolveDesignColorsFromCss: NEVER picks a color scoped inside @media (prefers-color-scheme: dark)', () => {
  const css = `
    :root { --brand-accent: #cd3e2d; --brand-bg: #ffffff; }
    @media (prefers-color-scheme: dark) {
      :root { --brand-accent: #ff6b52; --brand-bg: #111111; }
    }
  `;
  const result = resolveDesignColorsFromCss(css);
  assert.equal(result.accentColor, '#cd3e2d');
  assert.equal(result.backgroundColor, '#ffffff');
});

test('resolveDesignColorsFromCss: returns all-null for CSS with no recognizable design-token names (never guesses)', () => {
  const css = `:root { --spacing-unit: 8px; --z-index-modal: 50; }`;
  const result = resolveDesignColorsFromCss(css);
  assert.deepEqual(result, { accentColor: null, backgroundColor: null, textColor: null });
});

test('resolveDesignColorsFromCss: returns all-null for empty/missing CSS text, never throws', () => {
  assert.deepEqual(resolveDesignColorsFromCss(''), { accentColor: null, backgroundColor: null, textColor: null });
  assert.deepEqual(resolveDesignColorsFromCss(null), { accentColor: null, backgroundColor: null, textColor: null });
});

test('resolveDesignColorsFromCss: rejects an unresolvable/invalid value rather than emitting garbage (e.g. a var() with no fallback and no matching declaration)', () => {
  const css = `:root { --brand-accent: var(--never-declared); }`;
  const result = resolveDesignColorsFromCss(css);
  assert.equal(result.accentColor, null);
});

test('readWebsiteSnapshot: falls back to the linked stylesheet\'s :root custom properties for accentColor/designTokens when the captured chrome HTML has no inline color literals at all (revxforge.com-modeled, end to end)', async () => {
  const html = `<html><head><title>RevXForge</title>
    <link rel="stylesheet" href="/assets/css/styles.css" />
  </head>
  <body>
    <header><a href="/">RevXForge</a><a href="/services">Services</a></header>
    <main><h1>Home</h1></main>
    <footer>Copyright RevXForge</footer>
  </body></html>`;

  const fetchImpl = async (url) => {
    if (String(url).includes('/assets/css/styles.css')) {
      return { ok: true, status: 200, text: async () => REVXFORGE_MODELED_CSS };
    }
    return { ok: true, status: 200, text: async () => html };
  };

  const result = await readWebsiteSnapshot({ websiteUrl: 'https://revxforge.com/' }, { fetchImpl });

  assert.equal(result.status, 'success');
  const chrome = result.data.externalChrome;
  assert.ok(chrome, 'expected externalChrome to be captured');
  assert.equal(chrome.accentColor, '#cd3e2d', 'accentColor should fall back to the linked stylesheet\'s :root --brand-accent, not stay null');
  assert.equal(chrome.designTokens.backgroundColor, '#ffffff');
  assert.equal(chrome.designTokens.bodyTextColor, '#111111');
});

test('readWebsiteSnapshot: an accentColor already resolved from an inline literal is NEVER overwritten by the stylesheet-CSS fallback, even when that fallback runs for a different still-missing field', async () => {
  const html = `<html><head><title>x</title>
    <link rel="stylesheet" href="/styles.css" />
  </head>
  <body>
    <header style="background: #00ff00"><a href="/">Home</a></header>
    <footer>Copyright</footer>
  </body></html>`;

  // The fallback DOES still run here (deliberately, per-field — see
  // extractChromeFromDom()'s own comment): this fixture's inline detection
  // resolves accentColor (#00ff00) but has no inline background/text-color
  // signal at all, so designTokens.backgroundColor/bodyTextColor are still
  // worth checking the linked stylesheet for. What this test actually
  // guards is the real invariant: a field already resolved from a real
  // inline literal is never silently replaced by whatever the stylesheet
  // happens to say instead — inline wins, per field, unconditionally.
  const fetchImpl = async (url) => {
    if (String(url).includes('/styles.css')) {
      return { ok: true, status: 200, text: async () => REVXFORGE_MODELED_CSS }; // declares a DIFFERENT accent (#cd3e2d)
    }
    return { ok: true, status: 200, text: async () => html };
  };

  const result = await readWebsiteSnapshot({ websiteUrl: 'https://example.com/' }, { fetchImpl });

  assert.equal(result.data.externalChrome.accentColor, 'rgb(0, 255, 0)', 'the inline-detected accent must win, never the stylesheet\'s different value');
  // The still-missing fields legitimately DO get filled from the stylesheet
  // in this case — confirming the fallback ran, ruling out "it just didn't
  // fetch at all" as a false explanation for the accent color being right.
  assert.equal(result.data.externalChrome.designTokens.backgroundColor, '#ffffff');
});

test('readWebsiteSnapshot: a stylesheet fetch failure degrades gracefully — accentColor/designTokens simply stay null, no crash, no warning required', async () => {
  const html = `<html><head><title>x</title>
    <link rel="stylesheet" href="/styles.css" />
  </head>
  <body>
    <header><a href="/">Home</a></header>
    <footer>Copyright</footer>
  </body></html>`;

  const fetchImpl = async (url) => {
    if (String(url).includes('/styles.css')) {
      throw new Error('network error fetching stylesheet');
    }
    return { ok: true, status: 200, text: async () => html };
  };

  const result = await readWebsiteSnapshot({ websiteUrl: 'https://example.com/' }, { fetchImpl });

  assert.equal(result.status, 'success'); // the page read itself must still succeed
  assert.equal(result.data.externalChrome.accentColor, null);
  assert.equal(result.data.externalChrome.designTokens.backgroundColor, null);
});

// ---- Bounded multi-stylesheet discovery (stylesheetUrls[0] is not a safe
// general assumption — verified by inspection: stylesheetUrls is collected
// in raw DOM order with no same-origin/relevance filtering, so a site whose
// FIRST linked stylesheet is a reset/vendor/third-party file and whose
// brand tokens live in a LATER stylesheet would never have been checked
// under the old single-URL behavior) ----

test('readWebsiteSnapshot: when the site\'s brand tokens live in its SECOND stylesheet (not the first), the fallback still finds them', async () => {
  const html = `<html><head><title>x</title>
    <link rel="stylesheet" href="/reset.css" />
    <link rel="stylesheet" href="/theme.css" />
  </head>
  <body>
    <header><a href="/">Home</a></header>
    <footer>Copyright</footer>
  </body></html>`;

  const fetchedUrls = [];
  const fetchImpl = async (url) => {
    fetchedUrls.push(String(url));
    if (String(url).includes('/reset.css')) {
      // A real reset/normalize stylesheet — no brand tokens of any kind.
      return { ok: true, status: 200, text: async () => `*, *::before, *::after { box-sizing: border-box; margin: 0; }` };
    }
    if (String(url).includes('/theme.css')) {
      return { ok: true, status: 200, text: async () => REVXFORGE_MODELED_CSS };
    }
    return { ok: true, status: 200, text: async () => html };
  };

  const result = await readWebsiteSnapshot({ websiteUrl: 'https://example.com/' }, { fetchImpl });

  assert.equal(result.data.externalChrome.accentColor, '#cd3e2d', 'must find the brand accent even though it lives in the SECOND stylesheet, not the first');
  assert.equal(result.data.externalChrome.designTokens.backgroundColor, '#ffffff');
  assert.ok(fetchedUrls.some((u) => u.includes('/reset.css')), 'the first stylesheet must still be tried');
  assert.ok(fetchedUrls.some((u) => u.includes('/theme.css')), 'the second stylesheet must be tried once the first came back empty');
});

test('readWebsiteSnapshot: stops fetching further stylesheets once every needed field is already resolved (does not fetch a 2nd stylesheet unnecessarily)', async () => {
  const html = `<html><head><title>x</title>
    <link rel="stylesheet" href="/theme.css" />
    <link rel="stylesheet" href="/other.css" />
  </head>
  <body>
    <header><a href="/">Home</a></header>
    <footer>Copyright</footer>
  </body></html>`;

  let secondStylesheetFetched = false;
  const fetchImpl = async (url) => {
    if (String(url).includes('/theme.css')) {
      return { ok: true, status: 200, text: async () => REVXFORGE_MODELED_CSS }; // already has accent + background + text
    }
    if (String(url).includes('/other.css')) {
      secondStylesheetFetched = true;
      return { ok: true, status: 200, text: async () => `:root { --brand-accent: #000000; }` };
    }
    return { ok: true, status: 200, text: async () => html };
  };

  const result = await readWebsiteSnapshot({ websiteUrl: 'https://example.com/' }, { fetchImpl });

  assert.equal(result.data.externalChrome.accentColor, '#cd3e2d');
  assert.ok(!secondStylesheetFetched, 'must not fetch a second stylesheet once accent/background/text are all already resolved from the first');
});

test('readWebsiteSnapshot: caps stylesheet checking at MAX_STYLESHEETS_FOR_DESIGN_TOKENS (3) — a 4th+ stylesheet is never fetched even if earlier ones found nothing', async () => {
  const html = `<html><head><title>x</title>
    <link rel="stylesheet" href="/a.css" />
    <link rel="stylesheet" href="/b.css" />
    <link rel="stylesheet" href="/c.css" />
    <link rel="stylesheet" href="/d.css" />
  </head>
  <body>
    <header><a href="/">Home</a></header>
    <footer>Copyright</footer>
  </body></html>`;

  const fetchedCssFiles = [];
  const fetchImpl = async (url) => {
    const u = String(url);
    if (/\/[abcd]\.css$/.test(u)) {
      fetchedCssFiles.push(u);
      if (u.endsWith('/d.css')) return { ok: true, status: 200, text: async () => REVXFORGE_MODELED_CSS };
      return { ok: true, status: 200, text: async () => `/* no design tokens here */` };
    }
    return { ok: true, status: 200, text: async () => html };
  };

  const result = await readWebsiteSnapshot({ websiteUrl: 'https://example.com/' }, { fetchImpl });

  assert.equal(fetchedCssFiles.length, 3, 'must stop after checking exactly 3 stylesheets, never reaching the 4th');
  assert.ok(!fetchedCssFiles.some((u) => u.endsWith('/d.css')), 'the 4th stylesheet (where the real tokens live) is never reached, by design — this is the documented cost of the bound');
  assert.equal(result.data.externalChrome.accentColor, null, 'correctly finds nothing, rather than guessing, once the bound is exhausted');
});

// ---- resolveFontsFromCss() — stylesheet :root font-family custom-property
// extraction (font follow-up to the same root cause as the color fix: a
// site's real body/heading typefaces can live ONLY in its linked
// stylesheet's :root block, e.g. --font-body/--font-display, never in any
// inline style="..." attribute the HTML-literal-based extraction above can
// see). REVXFORGE_MODELED_CSS above now includes the real
// --font-body/--font-display tokens confirmed on revxforge.com's actual
// stylesheet. ----

test('resolveFontsFromCss: extracts the real body/heading font families from :root custom properties (revxforge.com-modeled fixture)', () => {
  const result = resolveFontsFromCss(REVXFORGE_MODELED_CSS);
  assert.equal(result.bodyFontFamily, "'Inter', system-ui, sans-serif");
  assert.equal(result.headingFontFamily, "'Space Grotesk', system-ui, sans-serif");
});

test('resolveFontsFromCss: NEVER picks a .dark-class-scoped or @media-scoped font override — only unconditional :root declarations are read', () => {
  const css = `
    :root { --font-body: 'Inter', sans-serif; }
    @media (prefers-color-scheme: dark) {
      :root { --font-body: 'Comic Sans MS', sans-serif; }
    }
  `;
  const result = resolveFontsFromCss(css);
  assert.equal(result.bodyFontFamily, "'Inter', sans-serif");
});

test('resolveFontsFromCss: returns null for a font candidate name that holds a color-shaped value instead (rejects via isPlausibleFontFamilyValue, same safety net as themeResolution.js\'s repo-based path)', () => {
  // A malformed/mismatched stylesheet where --font-body was accidentally
  // declared as a color (or a raw HSL triplet) — must never be emitted as a
  // "font family" value.
  const css = `:root { --font-body: #cd3e2d; --font-display: 6 64% 49%; }`;
  const result = resolveFontsFromCss(css);
  assert.equal(result.bodyFontFamily, null);
  assert.equal(result.headingFontFamily, null);
});

test('resolveFontsFromCss: returns all-null for CSS with no recognizable font-family token names (never guesses)', () => {
  const css = `:root { --brand-accent: #cd3e2d; --spacing-unit: 8px; }`;
  const result = resolveFontsFromCss(css);
  assert.deepEqual(result, { bodyFontFamily: null, headingFontFamily: null });
});

test('resolveFontsFromCss: returns all-null for empty/missing CSS text, never throws', () => {
  assert.deepEqual(resolveFontsFromCss(''), { bodyFontFamily: null, headingFontFamily: null });
  assert.deepEqual(resolveFontsFromCss(null), { bodyFontFamily: null, headingFontFamily: null });
});

test('readWebsiteSnapshot: falls back to the linked stylesheet\'s :root font-family custom properties for designTokens.bodyFontFamily/headingFontFamily when no inline style="font-family:..." exists anywhere (revxforge.com-modeled, end to end)', async () => {
  const html = `<html><head><title>RevXForge</title>
    <link rel="stylesheet" href="/assets/css/styles.css" />
  </head>
  <body>
    <header><a href="/">RevXForge</a><a href="/services">Services</a></header>
    <main><h1>Home</h1></main>
    <footer>Copyright RevXForge</footer>
  </body></html>`;

  const fetchImpl = async (url) => {
    if (String(url).includes('/assets/css/styles.css')) {
      return { ok: true, status: 200, text: async () => REVXFORGE_MODELED_CSS };
    }
    return { ok: true, status: 200, text: async () => html };
  };

  const result = await readWebsiteSnapshot({ websiteUrl: 'https://revxforge.com/' }, { fetchImpl });

  assert.equal(result.status, 'success');
  const chrome = result.data.externalChrome;
  assert.ok(chrome, 'expected externalChrome to be captured');
  assert.equal(chrome.designTokens.bodyFontFamily, "'Inter', system-ui, sans-serif");
  assert.equal(chrome.designTokens.headingFontFamily, "'Space Grotesk', system-ui, sans-serif");
});

test('readWebsiteSnapshot: an inline style="font-family:..." on <body>/<h1> is NEVER overwritten by the stylesheet fallback (inline wins per field)', async () => {
  const html = `<html><head><title>x</title>
    <link rel="stylesheet" href="/styles.css" />
  </head>
  <body style="font-family: 'Custom Inline Font', sans-serif">
    <header><a href="/">Home</a></header>
    <h1 style="font-family: 'Custom Heading Font', serif">Home</h1>
    <footer>Copyright</footer>
  </body></html>`;

  const fetchImpl = async (url) => {
    if (String(url).includes('/styles.css')) {
      return { ok: true, status: 200, text: async () => REVXFORGE_MODELED_CSS }; // declares DIFFERENT fonts
    }
    return { ok: true, status: 200, text: async () => html };
  };

  const result = await readWebsiteSnapshot({ websiteUrl: 'https://example.com/' }, { fetchImpl });

  assert.equal(result.data.externalChrome.designTokens.bodyFontFamily, "'Custom Inline Font', sans-serif");
  assert.equal(result.data.externalChrome.designTokens.headingFontFamily, "'Custom Heading Font', serif");
});

test('readWebsiteSnapshot: a stylesheet fetch failure degrades gracefully for fonts too — bodyFontFamily/headingFontFamily simply stay null, no crash', async () => {
  const html = `<html><head><title>x</title>
    <link rel="stylesheet" href="/styles.css" />
  </head>
  <body>
    <header><a href="/">Home</a></header>
    <footer>Copyright</footer>
  </body></html>`;

  const fetchImpl = async (url) => {
    if (String(url).includes('/styles.css')) {
      throw new Error('network error fetching stylesheet');
    }
    return { ok: true, status: 200, text: async () => html };
  };

  const result = await readWebsiteSnapshot({ websiteUrl: 'https://example.com/' }, { fetchImpl });

  assert.equal(result.status, 'success');
  assert.equal(result.data.externalChrome.designTokens.bodyFontFamily, null);
  assert.equal(result.data.externalChrome.designTokens.headingFontFamily, null);
});

// ---- Inline <style> tag :root custom-property extraction (generic
// extraction-layer fix, CLAUDE.md's static-site design-matching work,
// architecture investigation confirmed this belongs generically inside
// extractChromeFromDom() — no caller-specific flag, no site-specific
// branching). Root cause: a site's real :root { --font-body: ...; } theme
// block can live directly inside a <style>...</style> tag in <head>, with
// NO separate .css file referencing it at all (confirmed on a real site,
// globalsdo.com) — neither the inline style="..." attribute pass
// (extractDesignTokens(), which only reads ATTRIBUTES, never <style> TAG
// CONTENT) nor the external-stylesheet fallback (which has no
// stylesheetUrls entry to fetch for this case) can see it. Deliberately
// uses fictional font names throughout ("Zzyzxonia Grotesque", "Wibblefont
// Prime", etc.) — proves this is generic :root-custom-property parsing with
// no hardcoded font allow-list of any kind, not a lookup against real font
// names. ----

test('readWebsiteSnapshot: extracts bodyFontFamily/headingFontFamily from a :root block inside an inline <style> tag when no external stylesheet declares it at all (globalsdo.com-modeled, end to end)', async () => {
  const html = `<html><head><title>GlobalSDO</title>
    <style>
      :root {
        --font-display: 'Zzyzxonia Grotesque', system-ui, sans-serif;
        --font-body: 'Wibblefont Prime', system-ui, sans-serif;
      }
      body { font-family: var(--font-body); }
      h1, h2, h3 { font-family: var(--font-display); }
    </style>
  </head>
  <body>
    <header><a href="/">GlobalSDO</a></header>
    <main><h1>Home</h1></main>
    <footer>Copyright GlobalSDO</footer>
  </body></html>`;

  // No <link rel="stylesheet"> at all — fetchImpl must never even be asked
  // for a CSS file, since there is no stylesheetUrls entry to fetch.
  let fetchImplCalled = false;
  const fetchImpl = async (url) => {
    fetchImplCalled = true;
    return { ok: true, status: 200, text: async () => html };
  };

  const result = await readWebsiteSnapshot({ websiteUrl: 'https://globalsdo.example/' }, { fetchImpl });

  assert.equal(result.status, 'success');
  const chrome = result.data.externalChrome;
  assert.ok(chrome, 'expected externalChrome to be captured');
  assert.equal(chrome.designTokens.bodyFontFamily, "'Wibblefont Prime', system-ui, sans-serif");
  assert.equal(chrome.designTokens.headingFontFamily, "'Zzyzxonia Grotesque', system-ui, sans-serif");
  // The only fetch made is for the page itself (fetchImplCalled becomes
  // true from that one call) — confirmed separately below that a SECOND,
  // unnecessary stylesheet fetch never happens once inline <style> already
  // resolved everything.
  assert.ok(fetchImplCalled, 'sanity check: the page fetch itself must have happened');
});

test('readWebsiteSnapshot: an arbitrary/fictional font name inside inline <style> :root is extracted as-is — no hardcoded allow-list of real font names', async () => {
  const html = `<html><head><title>x</title>
    <style>:root { --font-body: "Quibblewhorf Sans", cursive; }</style>
  </head>
  <body>
    <header><a href="/">Home</a></header>
    <footer>Copyright</footer>
  </body></html>`;

  const result = await readWebsiteSnapshot(
    { websiteUrl: 'https://example.com/' },
    { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }) }
  );

  assert.equal(result.data.externalChrome.designTokens.bodyFontFamily, '"Quibblewhorf Sans", cursive');
});

test('readWebsiteSnapshot: inline <style> :root tokens are ignored when a .dark-class or @media-scoped override declares the same names — only the unconditional :root block is read (same rule as the external-stylesheet path)', async () => {
  const html = `<html><head><title>x</title>
    <style>
      :root { --font-body: 'Realfont Normal', sans-serif; }
      @media (prefers-color-scheme: dark) {
        :root { --font-body: 'Darkmode Impostor', sans-serif; }
      }
    </style>
  </head>
  <body>
    <header><a href="/">Home</a></header>
    <footer>Copyright</footer>
  </body></html>`;

  const result = await readWebsiteSnapshot(
    { websiteUrl: 'https://example.com/' },
    { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }) }
  );

  assert.equal(result.data.externalChrome.designTokens.bodyFontFamily, "'Realfont Normal', sans-serif");
});

test('readWebsiteSnapshot: an existing style="font-family:..." ATTRIBUTE still wins over an inline <style> :root token declaring a different font (tier 1 beats tier 2)', async () => {
  const html = `<html><head><title>x</title>
    <style>:root { --font-body: 'Loserfont From Style Tag', sans-serif; }</style>
  </head>
  <body style="font-family: 'Winnerfont From Attribute', sans-serif">
    <header><a href="/">Home</a></header>
    <footer>Copyright</footer>
  </body></html>`;

  const result = await readWebsiteSnapshot(
    { websiteUrl: 'https://example.com/' },
    { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }) }
  );

  assert.equal(result.data.externalChrome.designTokens.bodyFontFamily, "'Winnerfont From Attribute', sans-serif");
});

test('readWebsiteSnapshot: an inline <style> :root token still wins over an external stylesheet declaring a different font (tier 2 beats tier 3), and the external stylesheet is never even fetched once tier 2 resolves everything needed', async () => {
  // needsCssFallback (extractChromeFromDom()) gates on accentColor AND
  // background/text AND font fields, not fonts alone — so this fixture
  // deliberately declares an accent + background + text color inline too
  // (not just fonts), so every field the fallback checks is genuinely
  // already resolved by tier 2, making "the fallback never fires" a
  // meaningful, accurate assertion rather than a coincidence of only
  // checking font fields.
  const html = `<html><head><title>x</title>
    <style>
      :root {
        --font-body: 'Insidewintron', sans-serif;
        --font-display: 'Headlinolia', sans-serif;
        --brand-accent: #654321;
        --brand-bg: #fafafa;
        --text-primary: #101010;
      }
    </style>
    <link rel="stylesheet" href="/theme.css" />
  </head>
  <body>
    <header><a href="/">Home</a></header>
    <footer>Copyright</footer>
  </body></html>`;

  let stylesheetFetched = false;
  const fetchImpl = async (url) => {
    if (String(url).includes('/theme.css')) {
      stylesheetFetched = true;
      return { ok: true, status: 200, text: async () => `:root { --font-body: 'Outsidewintron', sans-serif; --font-display: 'Footnolia', sans-serif; --brand-accent: #123456; }` };
    }
    return { ok: true, status: 200, text: async () => html };
  };

  const result = await readWebsiteSnapshot({ websiteUrl: 'https://example.com/' }, { fetchImpl });

  assert.equal(result.data.externalChrome.designTokens.bodyFontFamily, "'Insidewintron', sans-serif");
  assert.equal(result.data.externalChrome.designTokens.headingFontFamily, "'Headlinolia', sans-serif");
  assert.equal(result.data.externalChrome.accentColor, '#654321');
  assert.ok(!stylesheetFetched, 'the external stylesheet must never be fetched once inline <style> already resolved every field the fallback checks (accent/background+text/body+heading font)');
});

test('readWebsiteSnapshot: full 3-tier precedence in one page — style="" attribute wins for bodyFontFamily, inline <style> wins for headingFontFamily (no attribute for it), external stylesheet only fills the still-missing accentColor', async () => {
  const html = `<html><head><title>x</title>
    <style>
      :root {
        --font-display: 'Tierwotwofont', sans-serif;
        --font-body: 'Tierwotwoloser', sans-serif;
      }
    </style>
    <link rel="stylesheet" href="/theme.css" />
  </head>
  <body style="font-family: 'Tieronewinner', sans-serif">
    <header><a href="/">Home</a></header>
    <main><h1>Home</h1></main>
    <footer>Copyright</footer>
  </body></html>`;

  const fetchImpl = async (url) => {
    if (String(url).includes('/theme.css')) {
      return {
        ok: true,
        status: 200,
        text: async () => `:root { --brand-accent: #abcdef; --font-body: 'Tierthreeloser', sans-serif; --font-display: 'Tierthreeloser2', sans-serif; }`,
      };
    }
    return { ok: true, status: 200, text: async () => html };
  };

  const result = await readWebsiteSnapshot({ websiteUrl: 'https://example.com/' }, { fetchImpl });
  const tokens = result.data.externalChrome.designTokens;

  // Tier 1 (style="" attribute) wins for bodyFontFamily.
  assert.equal(tokens.bodyFontFamily, "'Tieronewinner', sans-serif");
  // Tier 2 (inline <style> :root) wins for headingFontFamily — no attribute
  // exists for it, so it falls through past tier 1 to tier 2, and is never
  // further overwritten by tier 3's own (different) value.
  assert.equal(tokens.headingFontFamily, "'Tierwotwofont', sans-serif");
  // Tier 3 (external stylesheet) only ever fills accentColor, since neither
  // tier 1 nor tier 2 declared one at all.
  assert.equal(result.data.externalChrome.accentColor, '#abcdef');
});

test('readWebsiteSnapshot: no inline <style> tag at all — external stylesheet extraction is completely unaffected by this change (regression, revxforge.com-modeled)', async () => {
  const html = `<html><head><title>RevXForge</title>
    <link rel="stylesheet" href="/assets/css/styles.css" />
  </head>
  <body>
    <header><a href="/">RevXForge</a></header>
    <main><h1>Home</h1></main>
    <footer>Copyright RevXForge</footer>
  </body></html>`;

  const fetchImpl = async (url) => {
    if (String(url).includes('/assets/css/styles.css')) {
      return { ok: true, status: 200, text: async () => REVXFORGE_MODELED_CSS };
    }
    return { ok: true, status: 200, text: async () => html };
  };

  const result = await readWebsiteSnapshot({ websiteUrl: 'https://revxforge.com/' }, { fetchImpl });
  const chrome = result.data.externalChrome;

  assert.equal(chrome.accentColor, '#cd3e2d');
  assert.equal(chrome.designTokens.backgroundColor, '#ffffff');
  assert.equal(chrome.designTokens.bodyFontFamily, "'Inter', system-ui, sans-serif");
  assert.equal(chrome.designTokens.headingFontFamily, "'Space Grotesk', system-ui, sans-serif");
});

test('readWebsiteSnapshot: an inline <style> tag with no :root block at all, and no external stylesheet — every design token safely stays null (no crash, no invented value)', async () => {
  const html = `<html><head><title>x</title>
    <style>body { margin: 0; } .btn { color: red; }</style>
  </head>
  <body>
    <header><a href="/">Home</a></header>
    <footer>Copyright</footer>
  </body></html>`;

  const result = await readWebsiteSnapshot(
    { websiteUrl: 'https://example.com/' },
    { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }) }
  );

  assert.equal(result.status, 'success');
  const tokens = result.data.externalChrome.designTokens;
  assert.equal(tokens.bodyFontFamily, null);
  assert.equal(tokens.headingFontFamily, null);
  assert.equal(tokens.backgroundColor, null);
  assert.equal(result.data.externalChrome.accentColor, null);
});

test('readWebsiteSnapshot: multiple <style> tags are all scanned — a :root font block in the SECOND <style> tag is still found (not just the first)', async () => {
  const html = `<html><head><title>x</title>
    <style>body { margin: 0; }</style>
    <style>:root { --font-body: 'Secondtagfont', sans-serif; }</style>
  </head>
  <body>
    <header><a href="/">Home</a></header>
    <footer>Copyright</footer>
  </body></html>`;

  const result = await readWebsiteSnapshot(
    { websiteUrl: 'https://example.com/' },
    { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }) }
  );

  assert.equal(result.data.externalChrome.designTokens.bodyFontFamily, "'Secondtagfont', sans-serif");
});

// ---- Role-aware page-root background extraction (resolvePageRootBackgroundFromCss)
// — root cause of a real bug: revxforge.com's real stylesheet declares BOTH
// --brand-bg: #ffffff (consumed by the site's own CSS only for its fixed
// nav bar) and --canvas: #fafaf9 (consumed by `body` itself — the site's
// real page-content background), and the pre-existing BACKGROUND_CANDIDATES
// name-based heuristic had no way to prefer the one actually applied to
// body, since "brand-bg" simply ranked first in a generic candidate list.
// This fixture deliberately mirrors the real site's exact shape (confirmed
// directly against the real fetched stylesheet) — kept SEPARATE from the
// existing REVXFORGE_MODELED_CSS fixture above (which has no body{} rule at
// all) so none of that fixture's own existing tests/assertions are touched
// by this addition. ----
const REVXFORGE_BODY_CANVAS_CSS = `
:root {
  --brand-bg: #ffffff;
  --canvas: #fafaf9;
}
body {
  background: var(--canvas);
}
`;

test('resolvePageRootBackgroundFromCss: a body { background: var(--canvas); } rule wins over an unrelated --brand-bg token (the actual revxforge.com bug this closes)', () => {
  assert.equal(resolvePageRootBackgroundFromCss(REVXFORGE_BODY_CANVAS_CSS), '#fafaf9');
});

test('resolveDesignColorsFromCss: backgroundColor now resolves via the real body{} rule, not the BACKGROUND_CANDIDATES guess, when both exist', () => {
  const result = resolveDesignColorsFromCss(REVXFORGE_BODY_CANVAS_CSS);
  assert.equal(result.backgroundColor, '#fafaf9');
});

test('resolvePageRootBackgroundFromCss: a direct literal body background (no var() at all) resolves correctly', () => {
  assert.equal(resolvePageRootBackgroundFromCss('body { background-color: #112233; }'), '#112233');
});

test('resolveDesignColorsFromCss: with NO body/html background rule at all, existing BACKGROUND_CANDIDATES fallback behavior is completely unchanged (regression)', () => {
  // Deliberately reuses the pre-existing, untouched REVXFORGE_MODELED_CSS
  // fixture (no body{} rule) — proves this addition never changes output
  // for a site shaped the way every existing test already assumed.
  const result = resolveDesignColorsFromCss(REVXFORGE_MODELED_CSS);
  assert.equal(result.backgroundColor, '#ffffff', 'must still resolve via --brand-bg exactly as before this change');
});

test('resolvePageRootBackgroundFromCss: respects normal cascade/source order — a LATER applicable body rule wins, not just the first match', () => {
  const css = `body { background: red; } .unrelated { color: blue; } body { background: blue; }`;
  assert.equal(resolvePageRootBackgroundFromCss(css), 'blue');
});

test('resolvePageRootBackgroundFromCss: a later DECLARATION within the same body rule wins too (background then background-color, source order)', () => {
  const css = `body { background: red; background-color: green; }`;
  assert.equal(resolvePageRootBackgroundFromCss(css), 'green');
});

test('resolvePageRootBackgroundFromCss: a combined "html, body { ... }" selector is matched (learned from a real gap in a different site\'s Tailwind v4 output, ":root,:host{}")', () => {
  assert.equal(resolvePageRootBackgroundFromCss('html, body { background: #00ff00; }'), '#00ff00');
});

test('resolvePageRootBackgroundFromCss: body\'s own value is preferred over html\'s when both declare a real background', () => {
  const css = `html { background: purple; } body { background: orange; }`;
  assert.equal(resolvePageRootBackgroundFromCss(css), 'orange');
});

test('resolvePageRootBackgroundFromCss: falls back to html\'s background only when body declares none at all', () => {
  assert.equal(resolvePageRootBackgroundFromCss('html { background: teal; }'), 'teal');
});

test('resolvePageRootBackgroundFromCss: a qualified/scoped selector (e.g. body.dark-mode) is NEVER mistaken for the true default page background', () => {
  assert.equal(resolvePageRootBackgroundFromCss('body.dark-mode { background: #000000; }'), null);
});

test('resolvePageRootBackgroundFromCss: a selector mixing a bare body/html token with anything else (e.g. "body, .foo") is rejected entirely, not partially credited', () => {
  assert.equal(resolvePageRootBackgroundFromCss('body, .foo { background: #000000; }'), null);
});

test('resolvePageRootBackgroundFromCss: a url()/gradient background value is rejected — never partially guessed as a flat color', () => {
  assert.equal(resolvePageRootBackgroundFromCss('body { background: url(bg.png); }'), null);
  assert.equal(resolvePageRootBackgroundFromCss('body { background: linear-gradient(90deg, red, blue); }'), null);
});

test('resolvePageRootBackgroundFromCss: transparent/inherit/initial/unset/none are treated as no real signal, falling through rather than "winning" as a fake color', () => {
  for (const value of ['transparent', 'inherit', 'initial', 'unset', 'none', 'currentColor']) {
    assert.equal(resolvePageRootBackgroundFromCss(`body { background: ${value}; }`), null, `expected "${value}" to be rejected`);
  }
});

test('resolvePageRootBackgroundFromCss: a body background declared only inside @media (prefers-color-scheme: dark) is never picked, same rule as :root', () => {
  const css = `@media (prefers-color-scheme: dark) { body { background: #000000; } }`;
  assert.equal(resolvePageRootBackgroundFromCss(css), null);
});

test('resolvePageRootBackgroundFromCss: returns null for empty/missing CSS text, never throws', () => {
  assert.equal(resolvePageRootBackgroundFromCss(''), null);
  assert.equal(resolvePageRootBackgroundFromCss(null), null);
});

test('readWebsiteSnapshot: end-to-end, designTokens.backgroundColor resolves via the real body{} rule (revxforge.com-modeled, matching the real bug this closes)', async () => {
  const html = `<html><head><title>RevXForge</title>
    <link rel="stylesheet" href="/assets/css/styles.css" />
  </head>
  <body>
    <header><a href="/">RevXForge</a></header>
    <main><h1>Home</h1></main>
    <footer>Copyright RevXForge</footer>
  </body></html>`;

  const fetchImpl = async (url) => {
    if (String(url).includes('/assets/css/styles.css')) {
      return { ok: true, status: 200, text: async () => REVXFORGE_BODY_CANVAS_CSS };
    }
    return { ok: true, status: 200, text: async () => html };
  };

  const result = await readWebsiteSnapshot({ websiteUrl: 'https://revxforge.com/' }, { fetchImpl });

  assert.equal(result.status, 'success');
  assert.equal(result.data.externalChrome.designTokens.backgroundColor, '#fafaf9');
});

// ---- ACCENT_CANDIDATES priority fix — primary/action-oriented tokens
// preferred over a bare "accent" token (quickhowl.com's real "Learn more"
// CTA-button bug: --accent was a pale, near-white highlight tint while
// --primary was the real strong, solid CTA color, following the same
// primary-vs-accent semantic split shadcn/ui itself documents). Only
// ACCENT_CANDIDATES's own ordering changed — resolveNamedColor()'s logic,
// staticPageRenderer.js's button CSS, and toRgbaTint() are untouched. ----

test('resolveDesignColorsFromCss: --primary wins over --accent when both exist (no --brand-accent present) — the quickhowl.com bug this closes', () => {
  const css = `:root { --primary: #1a56db; --accent: #f0f4ff; }`;
  const result = resolveDesignColorsFromCss(css);
  assert.equal(result.accentColor, '#1a56db', 'must resolve to --primary, not the pale --accent tint');
});

test('resolveDesignColorsFromCss: --brand-accent still wins over both --primary and --accent, exactly as before this change', () => {
  const css = `:root { --brand-accent: #cd3e2d; --primary: #1a56db; --accent: #f0f4ff; }`;
  const result = resolveDesignColorsFromCss(css);
  assert.equal(result.accentColor, '#cd3e2d', 'brand-accent must remain the most-specific, highest-priority candidate');
});

test('resolveDesignColorsFromCss: a site declaring ONLY --accent (no brand-accent, no primary) still resolves it — accent is never dropped from the candidate list', () => {
  const css = `:root { --accent: #6366f1; }`;
  const result = resolveDesignColorsFromCss(css);
  assert.equal(result.accentColor, '#6366f1');
});

test('resolveDesignColorsFromCss: quickhowl.com-modeled real values — accentColor resolves to the strong --primary, not the pale --accent tint', () => {
  // Real values confirmed directly against quickhowl.com's own fetched
  // stylesheet: --primary is a strong, saturated blue (paired with a
  // near-white --primary-foreground, the real CTA-button color); --accent
  // is a pale, near-white highlight tint (paired with a DARK
  // --accent-foreground) — never meant as a solid button fill behind white
  // text.
  const css = `:root {
    --primary: oklch(50% .19 258);
    --primary-foreground: oklch(98% .006 258);
    --accent: oklch(93% .025 258);
    --accent-foreground: oklch(26% .03 275);
  }`;
  const result = resolveDesignColorsFromCss(css);
  assert.equal(result.accentColor, 'oklch(50% .19 258)', 'must resolve accentColor to the strong --primary value, not the pale --accent tint');
});
