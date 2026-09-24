import test from 'node:test';
import assert from 'node:assert/strict';
import { readSiteProfile, detectWebsiteTechnology, detectRepoChrome } from './readSite.js';
import { renderPageTsx } from './renderPage.js';

// Mocks the tree-fetch call detectWebsiteTechnology() makes (GET .../git/
// trees/<ref>?recursive=1) — the only network call it performs. Uses node:
// test's built-in mock.method (auto-restored at the end of the test that
// calls this, via `t`) rather than a fetchImpl injection point, since
// fetchTree() (readSite.js) has no such option today — same "don't touch a
// shared internal helper's signature just for one new test" restraint as
// everywhere else in this codebase.
function mockTreeFetch(t, paths) {
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => ({ tree: paths.map((path) => ({ path })) }),
  }));
}

function mockFailedFetch(t) {
  t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 404 }));
}

test('external website project — builds a compatible site profile from a live snapshot', async () => {
  const html = `<html><head><title>Acme Manufacturing</title><meta name="description" content="Precision parts for industrial clients." /></head>
  <body>
    <nav><a href="/services">Our Services</a><a href="/about">About Us</a></nav>
    <h1>Acme Manufacturing</h1>
    <h2>Our Services</h2>
    <p>Acme Manufacturing delivers precision CNC machined parts for aerospace and industrial clients nationwide.</p>
  </body></html>`;

  const project = { id: 'acme-mfg', source_url: 'https://acmemfg.example/' };
  const options = { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }) };

  const profile = await readSiteProfile(project, options);

  // Structural, LPB-specific fields are left at emptyProfile()'s own
  // "nothing detected" defaults — there is no repo to have detected them
  // from, and every downstream consumer already tolerates this shape.
  assert.equal(profile.appDir, null);
  assert.equal(profile.headerComponentPath, null);
  assert.equal(profile.layoutComponentPath, null);

  // Real, non-invented data from the live snapshot.
  assert.deepEqual(
    profile.existingPages.map((p) => p.path),
    ['/services', '/about']
  );
  assert.match(profile.externalContentText, /Acme Manufacturing/);
  assert.match(profile.externalContentText, /precision CNC machined parts/i);

  // Notes shouldn't claim "extraction failed" when nothing actually failed.
  assert.match(profile.metaHandling.notes, /external website/i);
  assert.match(profile.blogStructure.notes, /external website/i);
});

test('external website project — empty/partial site still returns a valid, non-crashing profile', async () => {
  const html = '<html><head></head><body></body></html>';
  const project = { id: 'empty-site', source_url: 'https://empty.example/' };
  // This HTML has no header/nav/footer at all, so buildExternalSiteProfile()
  // would otherwise fall through to its REAL default Playwright fallback
  // (renderExternalChromeViaPlaywright) — overridden here with a no-op so
  // this test never launches a real browser, same convention
  // websiteSnapshot.test.js already established for its own tests.
  const options = {
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }),
    renderExternalChromeImpl: async () => ({ chrome: null }),
  };

  const profile = await readSiteProfile(project, options);

  assert.deepEqual(profile.existingPages, []);
  assert.equal(profile.externalContentText, '');
  assert.equal(profile.externalChrome, null);
  assert.ok(profile.errors.length > 0);
  assert.ok(profile.errors.some((e) => e.includes('No same-origin links')));
  assert.ok(profile.errors.some((e) => e.includes('No visible text')));
});

test('external website project — unreachable site degrades to a valid, non-crashing profile', async () => {
  const project = { id: 'down-site', source_url: 'https://down.example/' };
  const options = {
    fetchImpl: async () => {
      throw new Error('ECONNREFUSED');
    },
  };

  const profile = await readSiteProfile(project, options);

  assert.deepEqual(profile.existingPages, []);
  assert.equal(profile.externalContentText, '');
  assert.ok(profile.errors.some((e) => e.includes('ECONNREFUSED') || e.includes('could not read website content')));
});

test('normal LPB project (no source_url) — regression: original github_repo-based behavior is unchanged', async () => {
  // No source_url at all — must fall straight through to the ORIGINAL
  // early-return this codebase already had, not the new external branch.
  // Zero network mocking needed: that early return fires before any fetch.
  const profile = await readSiteProfile({ id: 'normal-project' });

  assert.equal(profile.appDir, null);
  assert.deepEqual(profile.existingPages, []);
  assert.equal('externalContentText' in profile, false);
  assert.ok(profile.errors.includes('No github_repo stored for this project yet'));
});

test('external website project — the resulting site profile renders successfully via the UNMODIFIED renderPageTsx()', async () => {
  const html = `<html><head><title>Acme Manufacturing</title></head>
  <body><nav><a href="/services">Services</a></nav><h1>Acme</h1><p>Precision manufacturing.</p></body></html>`;
  const project = { id: 'acme-mfg', source_url: 'https://acmemfg.example/' };
  const options = { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }) };
  const siteProfile = await readSiteProfile(project, options);

  const content = {
    meta: { title: 'CNC Machining Services for Aerospace Clients', description: 'Precision CNC machining for aerospace and industrial clients.' },
    answerFirst: '<p>Acme Manufacturing delivers precision CNC machined parts for aerospace and industrial clients nationwide.</p>',
    sections: [
      { heading: 'Why Choose Acme', level: 'h2', bodyHtml: '<p>Decades of precision manufacturing experience.</p>' },
      { heading: 'Materials', level: 'h2', bodyHtml: '<p>Aluminum, titanium, and engineering plastics.</p>' },
    ],
    faq: [{ question: 'What materials can you machine?', answerHtml: '<p>Aluminum, titanium, and engineering plastics.</p>' }],
    cta: { headline: 'Get a Quote', body: 'Talk to our team.', primaryActionPath: '/contact' },
    internalLinks: [{ toPath: '/services', anchorText: 'Our Services', rationale: 'services page' }],
    statMarkers: [],
    wordCountEstimate: 120,
  };
  const entry = { id: 'entry-1', keyword: 'cnc machining services', page_type: 'guide' };

  let rendered;
  assert.doesNotThrow(() => {
    rendered = renderPageTsx({ content, blueprint: { primaryKeyword: 'cnc machining services' }, siteProfile, entry, slug: entry.keyword, companyName: 'Acme Manufacturing' });
  });

  assert.equal(typeof rendered.tsxSource, 'string');
  assert.ok(rendered.tsxSource.length > 0);
  assert.equal(rendered.routePath, '/cnc-machining-services');
  assert.match(rendered.tsxSource, /CNC Machining Services for Aerospace Clients/);
});

// ---- detectWebsiteTechnology() — Stage 1, website technology detection ----

test('detectWebsiteTechnology — detects WordPress via wp-config.php', async (t) => {
  mockTreeFetch(t, ['wp-config.php', 'wp-content/themes/twentytwentyfour/style.css', 'wp-includes/version.php']);
  const result = await detectWebsiteTechnology({ owner: 'acme', repoName: 'site', ref: 'main', headers: {}, logId: 'test' });
  assert.equal(result.technology, 'wordpress');
  assert.equal(result.confidence, 'high');
  assert.equal(result.matchedPath, 'wp-config.php');
});

test('detectWebsiteTechnology — detects WordPress via wp-content/ alone (wp-config.php commonly gitignored)', async (t) => {
  mockTreeFetch(t, ['wp-content/plugins/akismet/akismet.php', 'wp-content/themes/hello-elementor/style.css']);
  const result = await detectWebsiteTechnology({ owner: 'acme', repoName: 'site', ref: 'main', headers: {}, logId: 'test' });
  assert.equal(result.technology, 'wordpress');
  assert.equal(result.confidence, 'high');
  assert.match(result.matchedPath, /wp-content\//);
});

test('detectWebsiteTechnology — detects Next.js via next.config.js', async (t) => {
  mockTreeFetch(t, ['package.json', 'next.config.js', 'pages/index.tsx', 'pages/about.tsx']);
  const result = await detectWebsiteTechnology({ owner: 'acme', repoName: 'site', ref: 'main', headers: {}, logId: 'test' });
  assert.equal(result.technology, 'nextjs');
  assert.equal(result.confidence, 'high');
  assert.equal(result.matchedPath, 'next.config.js');
});

// Regression check (Next.js static-fallback safety check follow-up, CLAUDE.md)
// — proves NEXTJS_CONFIG_RE's existing extension support (.js/.ts/.mjs/.cjs)
// is completely untouched by that change, which only reads this same
// detectWebsiteTechnology() result inside githubTargetPublisher.js and never
// modifies detection itself. .ts specifically matters: exportgtm.com (the
// real site that surfaced the original bug) uses next.config.ts, not .js.
test('detectWebsiteTechnology — detects Next.js via next.config.ts/.mjs/.cjs, same as next.config.js (unchanged by the static-fallback safety check)', async (t) => {
  for (const configFile of ['next.config.ts', 'next.config.mjs', 'next.config.cjs']) {
    mockTreeFetch(t, ['package.json', configFile, 'src/app/page.tsx']);
    const result = await detectWebsiteTechnology({ owner: 'acme', repoName: 'site', ref: 'main', headers: {}, logId: 'test' });
    assert.equal(result.technology, 'nextjs', `expected ${configFile} to be detected as nextjs`);
    assert.equal(result.confidence, 'high');
    assert.equal(result.matchedPath, configFile);
  }
});

test('detectWebsiteTechnology — detects React/Vite via a nested vite.config.ts (real monorepo shape)', async (t) => {
  // Mirrors a real confirmed repo shape (CLAUDE.md §16/§7's mockup-sandbox
  // note): the app's own vite.config.ts sits several directories deep, not
  // at the repo root — must still be found regardless of depth.
  mockTreeFetch(t, [
    'package.json',
    'pnpm-workspace.yaml',
    'artifacts/mockup-sandbox/vite.config.ts',
    'artifacts/mycompany/vite.config.ts',
    'artifacts/mycompany/src/App.tsx',
  ]);
  const result = await detectWebsiteTechnology({ owner: 'acme', repoName: 'site', ref: 'main', headers: {}, logId: 'test' });
  assert.equal(result.technology, 'react-vite');
  assert.equal(result.confidence, 'high');
  assert.match(result.matchedPath, /vite\.config\.ts$/);
});

test('detectWebsiteTechnology — WordPress fingerprint wins even if a vite.config.js also exists (exclusivity)', async (t) => {
  // A WordPress theme bundling its own Vite-based asset pipeline must never
  // cause the whole site to be misclassified as "react-vite" — WordPress is
  // checked first and is exclusive of the others.
  mockTreeFetch(t, ['wp-config.php', 'wp-content/themes/custom/vite.config.js', 'wp-content/themes/custom/src/main.js']);
  const result = await detectWebsiteTechnology({ owner: 'acme', repoName: 'site', ref: 'main', headers: {}, logId: 'test' });
  assert.equal(result.technology, 'wordpress');
});

test('detectWebsiteTechnology — no recognized fingerprint returns unknown/low, never a guess', async (t) => {
  mockTreeFetch(t, ['package.json', 'index.html', 'src/main.js', 'webpack.config.js']);
  const result = await detectWebsiteTechnology({ owner: 'acme', repoName: 'site', ref: 'main', headers: {}, logId: 'test' });
  assert.equal(result.technology, 'unknown');
  assert.equal(result.confidence, 'low');
  assert.equal(result.matchedPath, null);
});

test('detectWebsiteTechnology — a failed tree fetch degrades to unknown/low rather than throwing', async (t) => {
  mockFailedFetch(t);
  await assert.doesNotReject(async () => {
    const result = await detectWebsiteTechnology({ owner: 'acme', repoName: 'site', ref: 'main', headers: {}, logId: 'test' });
    assert.equal(result.technology, 'unknown');
    assert.equal(result.confidence, 'low');
    assert.match(result.reason, /Failed to fetch the repo tree/);
  });
});

// ---- detectRepoChrome() — pulled out of readSiteProfile()'s own internal
// branch specifically so publishers/githubTargetPublisher.js can reuse the
// exact same header/footer/layout/theme-token detection for an externally
// connected repo, not a second implementation ("site-aware PSEO rendering"
// pass). No prior automated test exercised this detection against real file
// content at all (the existing "normal LPB project" test above only covers
// the no-github_repo early exit) — these are the first, and also serve as
// the regression pin for the extraction itself.

// Mocks the GitHub Contents API (.../contents/{path}?ref=...) that
// fetchFileText() calls — keyed by path so different files can return
// different content, matching a real repo. Returns 404 for anything not in
// `filesByPath`.
function mockContentsFetch(t, filesByPath) {
  t.mock.method(globalThis, 'fetch', async (url) => {
    const match = String(url).match(/\/contents\/(.+?)\?ref=/);
    const path = match ? decodeURIComponent(match[1]) : null;
    const content = path ? filesByPath[path] : undefined;
    if (content === undefined) return { ok: false, status: 404 };
    return { ok: true, json: async () => ({ type: 'file', content: Buffer.from(content, 'utf8').toString('base64') }) };
  });
}

test('detectRepoChrome — detects header/footer/layout components, their export shapes, theme tokens, and chromeComposition from real file content', async (t) => {
  const relPaths = [
    'package.json',
    'tailwind.config.js',
    'src/App.tsx',
    'src/components/Header.tsx',
    'src/components/Footer.tsx',
    'src/components/Layout.tsx',
  ];
  mockContentsFetch(t, {
    'tailwind.config.js': `module.exports = { theme: { extend: { colors: { primary: '#4f46e5', accent: "#22c55e" } } } };`,
    'src/components/Header.tsx': `export default function Header() { return null; }`,
    'src/components/Footer.tsx': `export function Footer() { return null; }`,
    'src/components/Layout.tsx': `export default function Layout() { return null; }`,
  });

  const chrome = await detectRepoChrome({ org: 'acme', repoName: 'site', ref: 'main', headers: {}, appDir: '', relPaths, deps: {} });

  assert.equal(chrome.stylingApproach, 'tailwind');
  assert.equal(chrome.themeTokens.source, 'tailwind.config');
  assert.ok(chrome.themeTokens.hexColors.includes('#4f46e5'));
  assert.equal(chrome.headerComponentPath, 'src/components/Header.tsx');
  assert.deepEqual(chrome.headerExport, { style: 'default', name: null });
  assert.equal(chrome.footerComponentPath, 'src/components/Footer.tsx');
  assert.deepEqual(chrome.footerExport, { style: 'named', name: 'Footer' });
  assert.equal(chrome.layoutComponentPath, 'src/components/Layout.tsx');
  assert.deepEqual(chrome.layoutExport, { style: 'default', name: null });
  // A detected Layout wrapper always wins chromeComposition, regardless of
  // routerText — mirrors readSiteProfile()'s own original precedence.
  assert.equal(chrome.chromeComposition, 'layout-wrapper');
  assert.equal(chrome.errors.length, 0);
});

test('detectRepoChrome — falls back to CSS custom properties when no tailwind config exists', async (t) => {
  const relPaths = ['package.json', 'src/index.css'];
  mockContentsFetch(t, {
    'src/index.css': `:root { --primary: #111827; --background: #ffffff; }`,
  });

  const chrome = await detectRepoChrome({ org: 'acme', repoName: 'site', ref: 'main', headers: {}, appDir: '', relPaths, deps: {} });

  assert.equal(chrome.stylingApproach, 'plain-css');
  assert.equal(chrome.themeTokens.source, 'css-custom-properties');
  assert.equal(chrome.themeTokens.customProperties.primary, '#111827');
  assert.equal(chrome.headerComponentPath, null);
  assert.equal(chrome.footerComponentPath, null);
  assert.equal(chrome.layoutComponentPath, null);
  assert.equal(chrome.chromeComposition, 'per-page');
});

test('detectRepoChrome — detects routing-level chromeComposition when Header/Footer are rendered in the routing file, not a Layout wrapper', async (t) => {
  const relPaths = ['package.json', 'src/App.tsx', 'src/components/Navbar.tsx', 'src/components/Footer.tsx'];
  mockContentsFetch(t, {
    'src/components/Navbar.tsx': `export default function Navbar() { return null; }`,
    'src/components/Footer.tsx': `export default function Footer() { return null; }`,
  });
  const routerText = `
    import Navbar from './components/Navbar';
    import Footer from './components/Footer';
    export default function App() {
      return (<><Navbar /><Switch>{/* routes */}</Switch><Footer /></>);
    }
  `;

  const chrome = await detectRepoChrome({
    org: 'acme',
    repoName: 'site',
    ref: 'main',
    headers: {},
    appDir: '',
    relPaths,
    deps: {},
    routerText,
    routingFileRel: 'src/App.tsx',
  });

  assert.equal(chrome.layoutComponentPath, null);
  assert.equal(chrome.chromeComposition, 'routing-level');
});

test('detectRepoChrome — no header/footer/layout/theme found anywhere degrades to a valid, non-crashing result (never throws)', async (t) => {
  mockContentsFetch(t, {});
  const chrome = await detectRepoChrome({ org: 'acme', repoName: 'site', ref: 'main', headers: {}, appDir: '', relPaths: ['package.json'], deps: {} });

  assert.equal(chrome.themeTokens, null);
  assert.equal(chrome.headerComponentPath, null);
  assert.equal(chrome.footerComponentPath, null);
  assert.equal(chrome.layoutComponentPath, null);
  assert.equal(chrome.chromeComposition, 'per-page');
  assert.ok(chrome.errors.length > 0);
  // designProfile (UI/design extraction pass) is ALWAYS present, same shape
  // every time — a caller never needs to null-check the whole object, only
  // individual leaves.
  assert.deepEqual(chrome.designProfile.colors, {
    primary: null,
    primaryForeground: null,
    foreground: null,
    background: null,
    mutedForeground: null,
    card: null,
    border: null,
  });
  assert.equal(chrome.designProfile.font.family, null);
  assert.equal(chrome.buttonComponentPath, null);
  assert.equal(chrome.cardComponentPath, null);
});

test('detectRepoChrome — real client-motsb2b-shaped repo: resolves designProfile colors/font/radius from real customProperties, and detects button/card component paths without over-matching unrelated files', async (t) => {
  const relPaths = [
    'package.json',
    'src/App.tsx',
    'src/index.css',
    'src/components/layout/Navbar.tsx',
    'src/components/layout/Footer.tsx',
    'src/components/layout/Layout.tsx',
    'src/components/ui/button.tsx',
    'src/components/ui/card.tsx',
    // Deliberately NOT matched by BUTTON_NAME_RE/CARD_NAME_RE's exact-basename
    // check — confirms the narrower matching doesn't over-match common-word
    // filenames the way a loose substring test would.
    'src/components/PricingCard.tsx',
    'src/components/SubmitButtonGroup.tsx',
  ];
  mockContentsFetch(t, {
    'src/index.css': `:root {
  --color-primary: hsl(var(--primary));
  --color-foreground: hsl(var(--foreground));
  --font-body: 'Inter', sans-serif;
  --radius-md: calc(var(--radius) - 2px);
  --primary: 6 64% 49%;
  --foreground: 40 13% 93%;
  --radius: 14px;
}`,
    'src/components/layout/Navbar.tsx': `export function Navbar() { return null; }`,
    'src/components/layout/Footer.tsx': `export function Footer() { return null; }`,
    'src/components/layout/Layout.tsx': `export function Layout() { return null; }`,
  });

  const chrome = await detectRepoChrome({ org: 'acme', repoName: 'site', ref: 'main', headers: {}, appDir: '', relPaths, deps: {} });

  assert.equal(chrome.designProfile.colors.primary, 'var(--color-primary)');
  assert.equal(chrome.designProfile.colors.foreground, 'var(--color-foreground)');
  assert.equal(chrome.designProfile.font.family, 'var(--font-body)');
  assert.equal(chrome.designProfile.radius.md, 'var(--radius-md)');
  assert.equal(chrome.designProfile.radius.base, 'var(--radius)');
  // The original, unmodified extraction is still there too — nothing removed.
  assert.equal(chrome.themeTokens.customProperties.primary, '6 64% 49%');

  assert.equal(chrome.buttonComponentPath, 'src/components/ui/button.tsx');
  assert.equal(chrome.cardComponentPath, 'src/components/ui/card.tsx');
});

test('readSiteProfile (internal LPB branch) — regression: still surfaces header/footer/layout/themeTokens on its returned profile after the detectRepoChrome() extraction', async (t) => {
  const paths = [
    'package.json',
    'vite.config.ts',
    'tailwind.config.js',
    'src/App.tsx',
    'src/components/Header.tsx',
    'src/components/Footer.tsx',
  ];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const u = String(url);
    if (u.includes('/git/trees/')) return { ok: true, json: async () => ({ tree: paths.map((path) => ({ path })) }) };
    const match = u.match(/\/contents\/(.+?)\?ref=/);
    const path = match ? decodeURIComponent(match[1]) : null;
    const files = {
      'package.json': JSON.stringify({ dependencies: { react: '^18.0.0', vite: '^5.0.0' } }),
      'tailwind.config.js': `module.exports = { theme: { colors: { primary: '#000000' } } };`,
      'src/App.tsx': `export default function App() { return null; }`,
      'src/components/Header.tsx': `export default function Header() { return null; }`,
      'src/components/Footer.tsx': `export default function Footer() { return null; }`,
    };
    const content = path ? files[path] : undefined;
    if (content === undefined) return { ok: false, status: 404 };
    return { ok: true, json: async () => ({ type: 'file', content: Buffer.from(content, 'utf8').toString('base64') }) };
  });

  const project = { id: 'proj-1', github_repo: 'acme/site', last_pushed_commit: 'main', app_dir: '' };
  const profile = await readSiteProfile(project);

  assert.equal(profile.headerComponentPath, 'src/components/Header.tsx');
  assert.equal(profile.footerComponentPath, 'src/components/Footer.tsx');
  assert.equal(profile.themeTokens.source, 'tailwind.config');
  assert.equal(profile.stylingApproach, 'tailwind');
});
