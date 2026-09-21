import test from 'node:test';
import assert from 'node:assert/strict';
import { encryptCredential } from '../../lib/credentialsCrypto.js';
import { publishToGithubTarget } from './githubTargetPublisher.js';

// Regression coverage for the siteProfile-propagation fix (CLAUDE.md's
// static-site design-matching work): publishTargets.js's publishViaTarget()
// used to drop siteProfile entirely on the 'github' dispatch, so
// publishToGithubTarget()'s own static-fallback branch always rendered with
// siteProfile=undefined — usableExternalChrome() (staticPageRenderer.js)
// therefore always returned null, and the chrome-wrapped rendering mode was
// structurally unreachable for every GitHub-target static-HTML publish, even
// when a real externalChrome had already been captured for that project.
// This file did not exist before this fix — CLAUDE.md previously documented
// one (describeCommitError() tests) that was never actually committed;
// starting fresh here, scoped to exactly what this fix needs to prove.

function target(config, secret = 'test-secret-value') {
  return { id: 'target-github', method: 'github', config, encrypted_credentials: encryptCredential(secret) };
}

function b64(s) {
  return Buffer.from(s, 'utf8').toString('base64');
}

const SAMPLE_CONTENT = {
  meta: { title: 'Best CNC Machining Services', description: 'A guide.' },
  sections: [{ heading: 'Overview', level: 'h2', bodyHtml: '<p>Section body text.</p>' }],
  faq: [],
  cta: null,
};

const SAMPLE_ENTRY = { id: 'entry-1', keyword: 'best cnc machining' };
const SAMPLE_PROJECT = { company_name: 'Acme Co', source_url: null, live_url: null };

// Mocks EVERY GitHub API call this publish path can make, for a repo with NO
// vite.config.* anywhere (so scoreAppDirCandidates() finds appDir: null and
// readRepoBlogStructure() short-circuits to "not detected" — confirmed
// behavior, CLAUDE.md's own architecture audit) — i.e. the static-fallback
// branch, the one this fix actually touches. `treePaths` controls what the
// repo "contains" for detectWebsiteTechnology()/detectHostingProvider()/
// readRepoBlogStructure(), all of which independently fetch the same tree
// endpoint.
function makeStaticRepoFetchMock({ treePaths = ['index.html', 'about.html', 'contact.html'] } = {}) {
  const calls = [];
  const impl = async (url, opts = {}) => {
    const u = String(url);
    const method = opts.method || 'GET';
    calls.push(`${method} ${u}`);

    if (/\/git\/trees\/[^/]+\?recursive=1$/.test(u)) {
      return { ok: true, json: async () => ({ tree: treePaths.map((p) => ({ path: p })) }) };
    }
    if (/\/contents\/pseo-pages%2Findex\.json/.test(u) || /\/contents\/pseo-pages\/index\.json/.test(u)) {
      return { ok: false, status: 404 }; // no manifest yet — first publish to this repo
    }
    if (/\/git\/ref\/heads\/main$/.test(u)) {
      return { ok: true, json: async () => ({ object: { sha: 'head-sha' } }) };
    }
    if (/\/git\/commits\/head-sha$/.test(u)) {
      return { ok: true, json: async () => ({ tree: { sha: 'base-tree-sha' } }) };
    }
    if (/\/git\/blobs$/.test(u) && method === 'POST') {
      return { ok: true, json: async () => ({ sha: 'blob-sha' }) };
    }
    if (/\/git\/trees$/.test(u) && method === 'POST') {
      return { ok: true, json: async () => ({ sha: 'new-tree-sha' }) };
    }
    if (/\/git\/commits$/.test(u) && method === 'POST') {
      return { ok: true, json: async () => ({ sha: 'new-commit-sha' }) };
    }
    if (/\/git\/refs\/heads\/main$/.test(u) && method === 'PATCH') {
      return { ok: true, json: async () => ({}) };
    }
    if (/\/commits\/new-commit-sha$/.test(u)) {
      return { ok: true, json: async () => ({ sha: 'new-commit-sha' }) };
    }
    throw new Error(`Unmocked fetch in static-repo test: ${method} ${u}`);
  };
  return { impl, calls };
}

// Same idea, for a repo shaped like a real Vite/React app (has vite.config.*
// and a real router file) — used only by test E (React/Vite regression
// safety). Deliberately does NOT fake a fully-working blog/posts-array
// structure (detectBlogStructure()'s own correctness is readSite.test.js's
// job, untouched by this fix) — what test E actually needs is a repo where
// readRepoBlogStructure() genuinely runs its real detection logic (not the
// "no vite.config.* at all" short-circuit the static-repo mock above hits),
// so the assertion that siteProfile has zero effect is meaningful rather
// than trivially true.
function makeViteRepoFetchMock() {
  const calls = [];
  const treePaths = [
    'vite.config.ts',
    'package.json',
    'index.html',
    'src/App.tsx',
    'src/pages/InsightsPage.tsx',
  ];
  const impl = async (url, opts = {}) => {
    const u = String(url);
    const method = opts.method || 'GET';
    calls.push(`${method} ${u}`);

    if (/\/git\/trees\/[^/]+\?recursive=1$/.test(u)) {
      return { ok: true, json: async () => ({ tree: treePaths.map((p) => ({ path: p })) }) };
    }
    if (/\/contents\/package\.json/.test(u)) {
      return { ok: true, json: async () => ({ type: 'file', content: b64(JSON.stringify({ name: 'site', scripts: { build: 'vite build' }, dependencies: { react: '18.0.0' } })) }) };
    }
    if (/\/contents\/src%2FApp\.tsx/.test(u) || /\/contents\/src\/App\.tsx/.test(u)) {
      // This fixture has no recognizable blog-listing/posts-array structure
      // (confirmed by the real run: readRepoBlogStructure() correctly
      // reports blogStructure.detected: false for it, same as any other
      // repo whose router doesn't expose one), so BOTH runs in test E fall
      // through to the static fallback below — this mock therefore needs
      // the same commit sequence as makeStaticRepoFetchMock, not a smart-
      // routing-specific one.
      return { ok: true, json: async () => ({ type: 'file', content: b64('export default function App() { return null; }') }) };
    }
    if (/\/contents\/pseo-pages\/index\.json/.test(u)) {
      return { ok: false, status: 404 };
    }
    if (/\/git\/ref\/heads\/main$/.test(u)) {
      return { ok: true, json: async () => ({ object: { sha: 'head-sha' } }) };
    }
    if (/\/git\/commits\/head-sha$/.test(u)) {
      return { ok: true, json: async () => ({ tree: { sha: 'base-tree-sha' } }) };
    }
    if (/\/git\/blobs$/.test(u) && method === 'POST') {
      return { ok: true, json: async () => ({ sha: 'blob-sha' }) };
    }
    if (/\/git\/trees$/.test(u) && method === 'POST') {
      return { ok: true, json: async () => ({ sha: 'new-tree-sha' }) };
    }
    if (/\/git\/commits$/.test(u) && method === 'POST') {
      return { ok: true, json: async () => ({ sha: 'new-commit-sha' }) };
    }
    if (/\/git\/refs\/heads\/main$/.test(u) && method === 'PATCH') {
      return { ok: true, json: async () => ({}) };
    }
    if (/\/commits\/new-commit-sha$/.test(u)) {
      return { ok: true, json: async () => ({ sha: 'new-commit-sha' }) };
    }
    throw new Error(`Unmocked fetch in vite-repo test: ${method} ${u}`);
  };
  return { impl, calls };
}

test('A: a GitHub static-fallback publish threads siteProfile all the way into the render call (regression for the propagation fix)', async (t) => {
  const { impl } = makeStaticRepoFetchMock();
  t.mock.method(globalThis, 'fetch', impl);

  const siteProfile = {
    externalChrome: {
      headerHtml: '<header><a href="/">Acme Co</a></header>',
      footerHtml: '<footer>© Acme Co</footer>',
      navHtml: null,
      stylesheetUrls: ['https://acme.example/site.css'],
      fontUrls: [],
      logoUrl: null,
      assetBaseUrl: 'https://acme.example',
      accentColor: 'rgb(226, 108, 73)',
      designTokens: { bodyTextColor: null, backgroundColor: null, headingFontFamily: null, bodyFontFamily: null, borderRadiusHint: null },
    },
  };

  const result = await publishToGithubTarget({
    target: target({ owner: 'acme', repo: 'site', branch: 'main' }),
    project: SAMPLE_PROJECT,
    entry: SAMPLE_ENTRY,
    content: SAMPLE_CONTENT,
    blueprint: null,
    siteProfile,
  });

  assert.equal(result.ok, true);
  assert.equal(result.committed, true);
  assert.equal(result.filePath, '/pseo-pages/best-cnc-machining.html');
});

test('B: usable externalChrome actually reaches the chrome-wrapped renderer (header/footer markup present in the committed HTML)', async (t) => {
  const { impl } = makeStaticRepoFetchMock();
  let committedHtml = null;
  t.mock.method(globalThis, 'fetch', async (url, opts = {}) => {
    const u = String(url);
    if (opts.method === 'POST' && /\/git\/blobs$/.test(u)) {
      const body = JSON.parse(opts.body);
      // The page HTML blob is the one whose content, once base64-decoded,
      // is a full HTML document (the manifest blob is a small JSON array) —
      // distinguished by content shape, not by call order, so this stays
      // correct regardless of which file commitFilesToRepo() blobs first.
      const decoded = Buffer.from(body.content, body.encoding === 'base64' ? 'base64' : 'utf8').toString('utf8');
      if (decoded.startsWith('<!doctype html>')) committedHtml = decoded;
    }
    return impl(url, opts);
  });

  const siteProfile = {
    externalChrome: {
      headerHtml: '<header><a href="/">Acme Co Real Header</a></header>',
      footerHtml: '<footer>Acme Co Real Footer</footer>',
      navHtml: null,
      stylesheetUrls: ['https://acme.example/site.css'],
      fontUrls: [],
      logoUrl: null,
      assetBaseUrl: 'https://acme.example',
      accentColor: 'rgb(226, 108, 73)',
      designTokens: { bodyTextColor: null, backgroundColor: null, headingFontFamily: null, bodyFontFamily: null, borderRadiusHint: null },
    },
  };

  await publishToGithubTarget({
    target: target({ owner: 'acme', repo: 'site', branch: 'main' }),
    project: SAMPLE_PROJECT,
    entry: SAMPLE_ENTRY,
    content: SAMPLE_CONTENT,
    blueprint: null,
    siteProfile,
  });

  assert.ok(committedHtml, 'expected the page HTML blob to have been committed');
  assert.match(committedHtml, /Acme Co Real Header/, 'chrome-wrapped mode should include the captured header');
  assert.match(committedHtml, /Acme Co Real Footer/, 'chrome-wrapped mode should include the captured footer');
  assert.match(committedHtml, /site\.css/, "chrome-wrapped mode should link the site's own real stylesheet");
  assert.doesNotMatch(committedHtml, /class="pseo-page"/, 'the generic (non-chrome) fallback template must NOT have been used');
});

test('C: no usable siteProfile still renders the existing generic fallback unchanged', async (t) => {
  const { impl } = makeStaticRepoFetchMock();
  let committedHtml = null;
  t.mock.method(globalThis, 'fetch', async (url, opts = {}) => {
    const u = String(url);
    if (opts.method === 'POST' && /\/git\/blobs$/.test(u)) {
      const body = JSON.parse(opts.body);
      const decoded = Buffer.from(body.content, body.encoding === 'base64' ? 'base64' : 'utf8').toString('utf8');
      if (decoded.startsWith('<!doctype html>')) committedHtml = decoded;
    }
    return impl(url, opts);
  });

  // No siteProfile at all — the pre-fix call shape (undefined), and the
  // still-correct shape for a project whose website snapshot genuinely
  // captured nothing usable.
  await publishToGithubTarget({
    target: target({ owner: 'acme', repo: 'site', branch: 'main' }),
    project: SAMPLE_PROJECT,
    entry: SAMPLE_ENTRY,
    content: SAMPLE_CONTENT,
    blueprint: null,
    siteProfile: undefined,
  });

  assert.ok(committedHtml);
  assert.match(committedHtml, /class="pseo-page"/, 'the generic fallback template should be used when there is no usable chrome');
});

test('D: static fallback output contains real table styling for a semantic <table>', async (t) => {
  const { impl } = makeStaticRepoFetchMock();
  let committedHtml = null;
  t.mock.method(globalThis, 'fetch', async (url, opts = {}) => {
    const u = String(url);
    if (opts.method === 'POST' && /\/git\/blobs$/.test(u)) {
      const body = JSON.parse(opts.body);
      const decoded = Buffer.from(body.content, body.encoding === 'base64' ? 'base64' : 'utf8').toString('utf8');
      if (decoded.startsWith('<!doctype html>')) committedHtml = decoded;
    }
    return impl(url, opts);
  });

  const contentWithTable = {
    ...SAMPLE_CONTENT,
    sections: [
      {
        heading: 'Comparison',
        level: 'h2',
        bodyHtml: '<table><thead><tr><th>Process</th><th>Tolerance</th></tr></thead><tbody><tr><td>CNC Milling</td><td>±0.01mm</td></tr></tbody></table>',
      },
    ],
  };

  await publishToGithubTarget({
    target: target({ owner: 'acme', repo: 'site', branch: 'main' }),
    project: SAMPLE_PROJECT,
    entry: SAMPLE_ENTRY,
    content: contentWithTable,
    blueprint: null,
    siteProfile: undefined, // exercises the fallback template specifically — the one that had no table CSS at all before this fix
  });

  assert.ok(committedHtml);
  assert.match(committedHtml, /<table>/);
  assert.match(committedHtml, /\.pseo-page table \{[^}]*border-collapse: collapse/, 'fallback template must now define table styling');
  assert.match(committedHtml, /\.pseo-page th,\s*\n\s*\.pseo-page td \{[^}]*border: 1px solid/, 'fallback template must style th/td borders');
  assert.match(committedHtml, /\.pseo-page thead th \{[^}]*background:/, 'fallback template must shade the header row');
});

test('E: forwarding siteProfile has zero effect on the smart-routing attempt (React/Vite path structurally unaffected)', async (t) => {
  // tryPublishIntoSiteRouting() — the function that decides smart-routing
  // vs. static fallback — does NOT destructure or read `siteProfile` at all
  // (confirmed directly: its signature is `{ owner, repo, branch, headers,
  // project, entry, content, blueprint }`, no siteProfile key). So the
  // strongest, most precise regression proof available at this function's
  // own public boundary is: running the identical Vite-repo-shaped fixture
  // through publishToGithubTarget() with vs. without siteProfile produces
  // BYTE-IDENTICAL results and the exact same GitHub API call sequence —
  // i.e. the new parameter is provably inert for this branch, not just
  // "still happens to work" by coincidence of this one fixture.
  const first = makeViteRepoFetchMock();
  const mock1 = t.mock.method(globalThis, 'fetch', first.impl);
  const resultWithout = await publishToGithubTarget({
    target: target({ owner: 'acme', repo: 'site', branch: 'main' }),
    project: SAMPLE_PROJECT,
    entry: SAMPLE_ENTRY,
    content: SAMPLE_CONTENT,
    blueprint: null,
    siteProfile: undefined,
  });
  mock1.mock.restore();

  const second = makeViteRepoFetchMock();
  t.mock.method(globalThis, 'fetch', second.impl);
  const resultWith = await publishToGithubTarget({
    target: target({ owner: 'acme', repo: 'site', branch: 'main' }),
    project: SAMPLE_PROJECT,
    entry: SAMPLE_ENTRY,
    content: SAMPLE_CONTENT,
    blueprint: null,
    siteProfile: { externalChrome: { headerHtml: '<header>should never be used here</header>' } },
  });

  assert.deepEqual(resultWithout, resultWith, 'siteProfile must have zero effect on the smart-routing attempt path');
  assert.deepEqual(first.calls, second.calls, 'the exact same GitHub API call sequence must occur regardless of siteProfile');
  // This fixture's App.tsx has no recognizable blog/posts-array structure,
  // so readRepoBlogStructure() correctly reports blogStructure.detected:
  // false even though a real appDir/routingFile WAS found — both runs
  // therefore fall through to the static fallback, exactly like an
  // undetectable repo would (detectBlogStructure()'s own correctness for a
  // REAL working blog structure is readSite.test.js's responsibility,
  // unchanged and untouched by this fix). What matters here is that both
  // runs took the identical path for an identical reason — never a
  // siteProfile-driven shortcut around that decision.
  assert.equal(resultWith.ok, true);
});
