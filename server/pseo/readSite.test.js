import test from 'node:test';
import assert from 'node:assert/strict';
import { readSiteProfile, detectWebsiteTechnology } from './readSite.js';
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
  const options = { fetchImpl: async () => ({ ok: true, status: 200, text: async () => html }) };

  const profile = await readSiteProfile(project, options);

  assert.deepEqual(profile.existingPages, []);
  assert.equal(profile.externalContentText, '');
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
