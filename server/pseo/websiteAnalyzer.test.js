import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeWebsite, rollupConfidence, deriveRepoCoordinates } from './websiteAnalyzer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Same mocking convention as readSite.test.js/hostingDetection.test.js —
// `t.mock.method(globalThis, 'fetch', ...)` is auto-restored at the end of
// whichever test installs it. `mock.module()` (which would let a test
// replace readSiteProfile()/detectWebsiteTechnology()/detectHostingProvider()
// directly) is NOT used here: confirmed by direct probe that it requires
// `--experimental-test-module-mocks`, a flag this repo's test invocation
// does not pass, so relying on it would make these tests silently fail to
// even run under "the repository's normal test command." Mocking at the
// fetch layer is the same technique already proven to work for every other
// test file in this suite.
function jsonResponse(body) {
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
}

function notFoundResponse() {
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
}

// Dispatches by URL shape so one mock can stand in for every fetch this
// analyzer's three underlying detectors between them might issue (a GitHub
// tree fetch from readSiteProfile()/detectWebsiteTechnology()/
// detectHostingProvider(), each independently, plus detectHostingProvider's
// own separate live-URL header check) without needing per-call sequencing.
function mockGithubTreeOnly(t, paths) {
  t.mock.method(globalThis, 'fetch', async (url) => {
    const href = typeof url === 'string' ? url : url?.toString?.() || '';
    if (href.includes('/git/trees/')) return jsonResponse({ tree: paths.map((p) => ({ path: p })) });
    return notFoundResponse();
  });
}

function mockTreeAndLiveUrl(t, { paths = [], html = '<html><body></body></html>' } = {}) {
  t.mock.method(globalThis, 'fetch', async (url) => {
    const href = typeof url === 'string' ? url : url?.toString?.() || '';
    if (href.includes('api.github.com')) {
      return href.includes('/git/trees/') ? jsonResponse({ tree: paths.map((p) => ({ path: p })) }) : notFoundResponse();
    }
    // The external-site scrape (readWebsiteSnapshot) and
    // detectHostingProvider's own live-header check both just need a plain
    // 200 with a `.text()`/`.headers.get()`/`.url` — served identically here.
    return {
      ok: true,
      status: 200,
      url: href,
      text: async () => html,
      headers: { get: () => null },
    };
  });
}

// ---- rollupConfidence() — the 9 required technology×hosting combinations ----

test('rollupConfidence: high/high -> high', () => {
  assert.equal(rollupConfidence('high', 'high'), 'high');
});
test('rollupConfidence: high/medium -> medium (lower of the two)', () => {
  assert.equal(rollupConfidence('high', 'medium'), 'medium');
});
test('rollupConfidence: medium/high -> medium (lower of the two)', () => {
  assert.equal(rollupConfidence('medium', 'high'), 'medium');
});
test('rollupConfidence: medium/medium -> medium', () => {
  assert.equal(rollupConfidence('medium', 'medium'), 'medium');
});
test('rollupConfidence: low/high -> low', () => {
  assert.equal(rollupConfidence('low', 'high'), 'low');
});
test('rollupConfidence: high/low -> low', () => {
  assert.equal(rollupConfidence('high', 'low'), 'low');
});
test('rollupConfidence: low/medium -> low', () => {
  assert.equal(rollupConfidence('low', 'medium'), 'low');
});
test('rollupConfidence: medium/low -> low', () => {
  assert.equal(rollupConfidence('medium', 'low'), 'low');
});
test('rollupConfidence: low/low -> low', () => {
  assert.equal(rollupConfidence('low', 'low'), 'low');
});
test('rollupConfidence: hosting unavailable (null) -> technology confidence, unmodified (never fabricated)', () => {
  assert.equal(rollupConfidence('high', null), 'high');
  assert.equal(rollupConfidence('medium', null), 'medium');
  assert.equal(rollupConfidence('low', null), 'low');
});

// ---- deriveRepoCoordinates() ----

test('deriveRepoCoordinates: splits "org/repo" and falls back ref to HEAD', () => {
  assert.deepEqual(deriveRepoCoordinates({ github_repo: 'acme/site' }), { owner: 'acme', repoName: 'site', ref: 'HEAD' });
});
test('deriveRepoCoordinates: uses last_pushed_commit as ref when present', () => {
  assert.deepEqual(deriveRepoCoordinates({ github_repo: 'acme/site', last_pushed_commit: 'sha123' }), {
    owner: 'acme',
    repoName: 'site',
    ref: 'sha123',
  });
});
test('deriveRepoCoordinates: no github_repo -> null', () => {
  assert.equal(deriveRepoCoordinates({}), null);
  assert.equal(deriveRepoCoordinates({ github_repo: 123 }), null);
});

// ---- analyzeWebsite() — shape + successful merge ----

test('analyzeWebsite: project with neither github_repo nor source_url — fully deterministic, zero network calls', async () => {
  const profile = await analyzeWebsite({ project: { id: 'no-repo-project' } });

  // Exact normalized shape, per the Phase 1 spec.
  assert.deepEqual(
    Object.keys(profile).sort(),
    [
      'appDir',
      'chrome',
      'componentConventions',
      'confidence',
      'contentStructure',
      'errors',
      'existingPages',
      'framework',
      'hosting',
      'routingFile',
      'technology',
      'warnings',
    ].sort()
  );

  assert.deepEqual(profile.technology, {
    value: 'unknown',
    confidence: 'low',
    matchedPath: null,
    reason: 'No github_repo stored for this project.',
  });
  assert.equal(profile.hosting, null);
  assert.equal(profile.confidence, 'low');
  assert.equal(profile.framework, null);
  assert.equal(profile.appDir, null);
  assert.deepEqual(profile.existingPages, []);
  assert.equal(profile.contentStructure.detected, false);
  assert.deepEqual(profile.chrome, {
    header: { componentPath: null, export: { style: 'unknown', name: null }, html: null },
    footer: { componentPath: null, export: { style: 'unknown', name: null }, html: null },
    layout: { componentPath: null, export: { style: 'unknown', name: null }, composition: 'per-page' },
    designTokens: null,
  });
  assert.ok(profile.errors.includes('No github_repo stored for this project yet'));
  assert.ok(profile.warnings.some((w) => w.includes('website technology could not be checked')));
  assert.ok(profile.warnings.some((w) => w.includes('hosting could not be checked')));
});

test('analyzeWebsite: WordPress repo with no React/Vite structure — merges a real technology detection with a degraded structural profile', async (t) => {
  mockGithubTreeOnly(t, ['wp-config.php', 'wp-content/themes/acme/style.css']);

  const profile = await analyzeWebsite({
    project: { id: 'wp-project', github_repo: 'acme/wp-site', last_pushed_commit: 'sha1' },
  });

  assert.equal(profile.technology.value, 'wordpress');
  assert.equal(profile.technology.confidence, 'high');
  assert.equal(profile.technology.matchedPath, 'wp-config.php');

  // readSiteProfile() itself finds no vite.config.* anywhere in a pure
  // WordPress repo and degrades to its own empty-profile shape — the
  // analyzer must pass that through unmodified, not paper over it.
  assert.equal(profile.appDir, null);
  assert.equal(profile.framework, null);
  assert.ok(profile.errors.some((e) => e.includes('Could not locate the app directory')));

  // hosting: only weak/medium repo-config signals exist here (no live URL,
  // no DNS) — never enough on their own to clear the "never guess" margin,
  // so this must degrade to unknown/low rather than a confident guess.
  assert.ok(profile.hosting === null || profile.hosting.confidence !== 'high');
});

test('analyzeWebsite: external (URL-only) project — technology unavailable, hosting still attempted from the live URL', async (t) => {
  mockTreeAndLiveUrl(t, { html: '<html><body><nav><a href="/about">About</a></nav></body></html>' });

  const profile = await analyzeWebsite({ project: { id: 'ext-project', source_url: 'https://acme.example/' } });

  assert.deepEqual(profile.technology, {
    value: 'unknown',
    confidence: 'low',
    matchedPath: null,
    reason: 'No github_repo stored for this project.',
  });
  assert.ok(profile.warnings.some((w) => w.includes('website technology could not be checked')));
  // No "hosting could not be checked" warning here — a live URL WAS
  // available, so the real detector was actually consulted.
  assert.ok(!profile.warnings.some((w) => w.includes('hosting could not be checked')));
  assert.notEqual(profile.hosting, undefined);

  assert.deepEqual(
    profile.existingPages.map((p) => p.path),
    ['/about']
  );
});

test('analyzeWebsite: readSiteProfile() throwing unexpectedly is caught, not propagated', async () => {
  // project.github_repo truthy but not a string — readSiteProfile()'s own
  // `project.github_repo.indexOf('/')` throws a real, uncaught TypeError at
  // that point (verified: no try/catch wraps that line inside readSite.js
  // itself). This is the one place a genuine, unforced exception can be
  // produced from a real detector without module-mocking, and it also
  // doubles as a "malformed project input" case.
  const malformedProject = { id: 'malformed', github_repo: 12345 };

  const profile = await analyzeWebsite({ project: malformedProject });

  assert.ok(profile.errors.some((e) => e.includes('readSiteProfile() failed')));
  // deriveRepoCoordinates() (this file's own, separate parsing) also safely
  // returns null for the same malformed value, so technology correctly
  // falls back to "no repo" rather than also throwing.
  assert.equal(profile.technology.value, 'unknown');
  assert.equal(profile.hosting, null);
});

test('analyzeWebsite: does not throw on completely empty/undefined input', async () => {
  await assert.doesNotReject(analyzeWebsite());
  await assert.doesNotReject(analyzeWebsite({}));
  await assert.doesNotReject(analyzeWebsite({ project: null }));
  await assert.doesNotReject(analyzeWebsite({ project: undefined }));

  const profile = await analyzeWebsite();
  assert.equal(profile.technology.value, 'unknown');
  assert.equal(profile.hosting, null);
  assert.deepEqual(profile.existingPages, []);
});

test('analyzeWebsite: never calls any publishing/adapter/route function — this module imports none of them', () => {
  const source = fs.readFileSync(path.join(__dirname, 'websiteAnalyzer.js'), 'utf8');
  const forbiddenImportPatterns = [
    /from ['"].*publishPage\.js['"]/,
    /from ['"].*publishEntry\.js['"]/,
    /from ['"].*publishTargets\.js['"]/,
    /from ['"].*\/publishers\//,
    /from ['"].*pseoRoutes\.js['"]/,
    /from ['"].*deploymentAdapterSelection\.js['"]/,
    /from ['"].*renderPage\.js['"]/,
    /from ['"].*staticPageRenderer\.js['"]/,
  ];
  for (const pattern of forbiddenImportPatterns) {
    assert.ok(!pattern.test(source), `websiteAnalyzer.js must not import from ${pattern} — Phase 1 has zero publishing callers/dependencies`);
  }
});
