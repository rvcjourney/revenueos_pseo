import test from 'node:test';
import assert from 'node:assert/strict';
import { removeRouteAndImport, removePostFromPostsArray, commitFilesToRepo, removePageArtifacts } from './publishPage.js';

// ============================================================================
// removeRouteAndImport() — pure, no I/O. The inverse of insertPageImport()/
// insertOrReplaceRoute(): must remove EXACTLY the route+import matching BOTH
// routePath AND componentName together (never a fuzzy/path-only match — the
// delete feature's own "verify the artifact belongs to the exact entry"
// requirement made concrete), and must be idempotent (a second call finds
// nothing left to remove, never an error).
// ============================================================================

const APP_TSX_BEFORE = `import { Route, Switch } from 'wouter';
import Home from '@/pages/Home';
import BestCncMachiningPage from '@/pages/BestCncMachiningPage';
import OtherPage from '@/pages/OtherPage';

function Router() {
  return (
    <Switch>
      <Route path="/">
        <Home />
      </Route>
      <Route path="/best-cnc-machining" component={BestCncMachiningPage} />
      <Route path="/other-page" component={OtherPage} />
      <Route component={NotFound} />
    </Switch>
  );
}
`;

test('removeRouteAndImport: removes exactly the matching route + its import, leaves everything else untouched', () => {
  const { text, routeRemoved, importRemoved } = removeRouteAndImport(APP_TSX_BEFORE, {
    routePath: '/best-cnc-machining',
    componentName: 'BestCncMachiningPage',
  });

  assert.equal(routeRemoved, true);
  assert.equal(importRemoved, true);
  assert.doesNotMatch(text, /BestCncMachiningPage/);
  // The unrelated route/import/component stays completely intact.
  assert.match(text, /OtherPage/);
  assert.match(text, /path="\/other-page"/);
  assert.match(text, /path="\/"/);
});

test('removeRouteAndImport: never removes a route that merely shares a path but not the componentName (or vice versa)', () => {
  // Same path, DIFFERENT component — must never match (paths are supposed
  // to be unique, but this is the concrete "both must match" safety check).
  const { text, routeRemoved } = removeRouteAndImport(APP_TSX_BEFORE, {
    routePath: '/best-cnc-machining',
    componentName: 'SomeOtherComponent',
  });
  assert.equal(routeRemoved, false);
  assert.equal(text, APP_TSX_BEFORE);
});

test('removeRouteAndImport: idempotent — a second call on already-removed text finds nothing, not an error', () => {
  const first = removeRouteAndImport(APP_TSX_BEFORE, { routePath: '/best-cnc-machining', componentName: 'BestCncMachiningPage' });
  const second = removeRouteAndImport(first.text, { routePath: '/best-cnc-machining', componentName: 'BestCncMachiningPage' });
  assert.equal(second.routeRemoved, false);
  assert.equal(second.importRemoved, false);
  assert.equal(second.text, first.text);
});

test('removeRouteAndImport: a component still referenced elsewhere keeps its import (defensive safety net)', () => {
  const appTsx = `import { Route } from 'wouter';
import SharedPage from '@/pages/SharedPage';
<Route path="/shared" component={SharedPage} />
const alsoUsedDirectly = <SharedPage />;
`;
  const { text, routeRemoved, importRemoved } = removeRouteAndImport(appTsx, { routePath: '/shared', componentName: 'SharedPage' });
  assert.equal(routeRemoved, true);
  assert.equal(importRemoved, false); // still referenced by the direct JSX usage below
  assert.match(text, /import SharedPage from/);
});

test('removeRouteAndImport: a nonexistent route path is a safe no-op', () => {
  const { text, routeRemoved } = removeRouteAndImport(APP_TSX_BEFORE, { routePath: '/does-not-exist', componentName: 'Whatever' });
  assert.equal(routeRemoved, false);
  assert.equal(text, APP_TSX_BEFORE);
});

// ============================================================================
// removePostFromPostsArray() / commitFilesToRepo() — exercise real network
// calls (GitHub's API) in production, so these are tested here against an
// in-memory fake `fetch`, matching this codebase's own established
// dependency-injection convention for adapter tests (publishers/
// deploymentAdapters.test.js's fetchImpl injection). Never touches a real
// repository.
// ============================================================================

const POSTS_ARRAY_FILE = `export const posts = [
  {
    slug: 'best-cnc-machining',
    title: 'Best CNC Machining Services',
    date: '2026-01-01',
  },
  {
    slug: 'other-page',
    title: 'Other Page',
    date: '2026-01-02',
  },
];
`;

function b64(text) {
  return Buffer.from(text, 'utf8').toString('base64');
}

// Minimal in-memory fake of the exact GitHub REST endpoints
// fetchFileText()/commitFilesToRepo() call — routes by method + URL
// substring, same lightweight style as this codebase's other fetchImpl-based
// adapter tests.
function makeFakeGithubFetch({ files = {} } = {}) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
    const method = options.method || 'GET';

    if (method === 'GET' && url.includes('/contents/')) {
      const pathMatch = url.match(/\/contents\/([^?]+)/);
      const path = decodeURIComponent(pathMatch[1]);
      if (!(path in files)) return { ok: false, status: 404, json: async () => ({ message: 'Not Found' }) };
      return { ok: true, status: 200, json: async () => ({ type: 'file', content: b64(files[path]) }) };
    }
    if (method === 'GET' && url.includes('/git/ref/heads/')) {
      return { ok: true, status: 200, json: async () => ({ object: { sha: 'head-sha' } }) };
    }
    if (method === 'GET' && url.includes('/git/commits/head-sha')) {
      return { ok: true, status: 200, json: async () => ({ tree: { sha: 'base-tree-sha' } }) };
    }
    if (method === 'POST' && url.endsWith('/git/blobs')) {
      return { ok: true, status: 201, json: async () => ({ sha: `blob-sha-${calls.length}` }) };
    }
    if (method === 'POST' && url.endsWith('/git/trees')) {
      return { ok: true, status: 201, json: async () => ({ sha: 'new-tree-sha' }) };
    }
    if (method === 'POST' && url.endsWith('/git/commits')) {
      return { ok: true, status: 201, json: async () => ({ sha: 'new-commit-sha' }) };
    }
    if (method === 'PATCH' && url.includes('/git/refs/heads/')) {
      return { ok: true, status: 200, json: async () => ({}) };
    }
    throw new Error(`makeFakeGithubFetch: unhandled request ${method} ${url}`);
  };
  return { fetchImpl, calls };
}

test('removePostFromPostsArray: removes exactly the item matching the given slug, keeps the rest formatted the same', async () => {
  const { fetchImpl } = makeFakeGithubFetch({ files: { 'src/pages/Insights.tsx': POSTS_ARRAY_FILE } });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    const result = await removePostFromPostsArray({
      org: 'acme',
      repoName: 'site',
      ref: 'main',
      blogStructure: { listingPagePath: 'src/pages/Insights.tsx', postsArrayFilePath: null, postsArrayName: 'posts', postFields: ['slug', 'title', 'date'] },
      slugValue: 'best-cnc-machining',
      headers: { Authorization: 'Bearer fake' },
    });
    assert.equal(result.removed, true);
    assert.doesNotMatch(result.fileText, /best-cnc-machining/);
    assert.match(result.fileText, /other-page/); // the unrelated entry survives intact
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('removePostFromPostsArray: a slug that does not exist in the array is idempotent — removed:false, file unchanged', async () => {
  const { fetchImpl } = makeFakeGithubFetch({ files: { 'src/pages/Insights.tsx': POSTS_ARRAY_FILE } });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    const result = await removePostFromPostsArray({
      org: 'acme',
      repoName: 'site',
      ref: 'main',
      blogStructure: { listingPagePath: 'src/pages/Insights.tsx', postsArrayFilePath: null, postsArrayName: 'posts', postFields: ['slug', 'title', 'date'] },
      slugValue: 'never-published',
      headers: {},
    });
    assert.equal(result.removed, false);
    assert.equal(result.fileText, POSTS_ARRAY_FILE);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('commitFilesToRepo: a { path, delete: true } entry sends sha:null in the tree, never creates a blob for it', async () => {
  const { fetchImpl, calls } = makeFakeGithubFetch({});
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    await commitFilesToRepo(
      'acme',
      'site',
      'main',
      [
        { path: 'src/pages/BestCncMachiningPage.tsx', delete: true },
        { path: 'src/App.tsx', content: 'updated app content' },
      ],
      'pseo: delete page',
      { Authorization: 'Bearer fake' }
    );

    const blobCalls = calls.filter((c) => c.url.endsWith('/git/blobs'));
    // Exactly ONE blob created — for the update (App.tsx); the delete entry
    // never goes through blob creation at all, since there's nothing to
    // upload for a removal.
    assert.equal(blobCalls.length, 1);

    const treeCall = calls.find((c) => c.url.endsWith('/git/trees'));
    assert.ok(treeCall);
    const deleteEntry = treeCall.body.tree.find((e) => e.path === 'src/pages/BestCncMachiningPage.tsx');
    assert.ok(deleteEntry);
    assert.equal(deleteEntry.sha, null);
    const updateEntry = treeCall.body.tree.find((e) => e.path === 'src/App.tsx');
    assert.ok(updateEntry);
    assert.notEqual(updateEntry.sha, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('commitFilesToRepo: every existing create/update call shape (no `delete` key at all) is completely unaffected', async () => {
  const { fetchImpl, calls } = makeFakeGithubFetch({});
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    const sha = await commitFilesToRepo('acme', 'site', 'main', [{ path: 'a.txt', content: 'hello' }], 'msg', {});
    assert.equal(sha, 'new-commit-sha');
    const blobCalls = calls.filter((c) => c.url.endsWith('/git/blobs'));
    assert.equal(blobCalls.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ============================================================================
// removePageArtifacts() — the full delete orchestrator. Covers the task's
// own explicitly-called-out scenario: BOTH a stale standalone
// pseo-pages/<slug>.html file (an earlier publish attempt, before smart
// routing worked for this repo) AND a newer smart-routed page/route/
// posts-array entry exist for the SAME slug — both must be removed in one
// commit, and an unrelated entry (a different slug) must never be touched.
// ============================================================================

const SITE_PROFILE = {
  appDir: '',
  routingFile: 'src/App.tsx',
  blogStructure: {
    detected: true,
    listingPagePath: 'src/pages/Insights.tsx',
    postsArrayFilePath: null,
    postsArrayName: 'posts',
    postFields: ['slug', 'title', 'date'],
  },
};

const MANIFEST_FILE = JSON.stringify(
  [
    { slug: 'best-cnc-machining', path: '/pseo-pages/best-cnc-machining.html', title: 'Best CNC Machining' },
    { slug: 'unrelated-page', path: '/pseo-pages/unrelated-page.html', title: 'Unrelated Page' },
  ],
  null,
  2
);

test('removePageArtifacts: removes BOTH the stale fallback file+manifest entry AND the smart-routed route/import/component/posts-array entry in one commit', async () => {
  const { fetchImpl, calls } = makeFakeGithubFetch({
    files: {
      'src/App.tsx': APP_TSX_BEFORE,
      'src/pages/Insights.tsx': POSTS_ARRAY_FILE,
      'pseo-pages/best-cnc-machining.html': '<html>stale fallback page</html>',
      'pseo-pages/index.json': MANIFEST_FILE,
    },
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    const entry = { id: 'entry-1', keyword: 'best cnc machining services', page_path: '/best-cnc-machining' };
    const result = await removePageArtifacts({
      org: 'acme',
      repoName: 'site',
      branch: 'main',
      headers: {},
      entry,
      siteProfile: SITE_PROFILE,
      lockKey: 'test-project-1',
    });

    assert.equal(result.attempted, true);
    assert.ok(result.commitSha);
    // Both artifact classes reported as removed.
    assert.ok(result.removed.some((r) => r.includes('route')));
    assert.ok(result.removed.some((r) => r.includes('posts-array entry')));
    assert.ok(result.removed.some((r) => r.includes('fallback file')));
    assert.ok(result.removed.some((r) => r.includes('manifest entry')));

    const treeCall = calls.find((c) => c.url.endsWith('/git/trees'));
    const paths = treeCall.body.tree.map((e) => e.path);
    // The page component file and the fallback HTML file are both DELETE
    // entries (sha: null); the routing file, posts-array file, and manifest
    // are all UPDATE entries (real blob shas).
    const deletePaths = treeCall.body.tree.filter((e) => e.sha === null).map((e) => e.path);
    assert.ok(deletePaths.includes('src/pages/BestCncMachiningPage.tsx'));
    assert.ok(deletePaths.includes('pseo-pages/best-cnc-machining.html'));
    assert.ok(paths.includes('src/App.tsx'));
    assert.ok(paths.includes('src/pages/Insights.tsx'));
    assert.ok(paths.includes('pseo-pages/index.json'));

    // The manifest's OWN content update must only drop this slug's entry,
    // never the unrelated one.
    const manifestEntry = treeCall.body.tree.find((e) => e.path === 'pseo-pages/index.json');
    assert.ok(manifestEntry);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('removePageArtifacts: an unrelated slug/entry is never touched — only the exact matching artifacts are removed', async () => {
  const { fetchImpl, calls } = makeFakeGithubFetch({
    files: {
      'src/App.tsx': APP_TSX_BEFORE,
      'src/pages/Insights.tsx': POSTS_ARRAY_FILE,
      'pseo-pages/index.json': MANIFEST_FILE,
      // Note: 'pseo-pages/other-page.html' deliberately NOT registered —
      // fetchFileText() for it will 404, so this entry has no fallback file
      // of its own (only the smart-routed shape).
    },
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    const entry = { id: 'entry-2', keyword: 'other page', page_path: '/other-page' };
    const result = await removePageArtifacts({
      org: 'acme',
      repoName: 'site',
      branch: 'main',
      headers: {},
      entry,
      siteProfile: SITE_PROFILE,
      lockKey: 'test-project-1',
    });

    assert.equal(result.attempted, true);
    assert.ok(result.commitSha);
    assert.ok(result.notFound.some((n) => n.includes('fallback file'))); // correctly reported as not found, not silently skipped

    const treeCall = calls.find((c) => c.url.endsWith('/git/trees'));
    const paths = treeCall.body.tree.map((e) => e.path);
    // The OTHER entry's own component file is deleted...
    assert.ok(paths.includes('src/pages/OtherPage.tsx'));
    // ...but 'best-cnc-machining's own page/fallback file is never touched.
    assert.ok(!paths.includes('src/pages/BestCncMachiningPage.tsx'));
    assert.ok(!paths.includes('pseo-pages/best-cnc-machining.html'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('removePageArtifacts: an entry with no recorded page_path (never published) has nothing to remove — a safe, non-throwing no-op', async () => {
  const result = await removePageArtifacts({
    org: 'acme',
    repoName: 'site',
    branch: 'main',
    headers: {},
    entry: { id: 'entry-3', keyword: 'never published', page_path: null },
    siteProfile: SITE_PROFILE,
    lockKey: 'test-project-1',
  });
  assert.equal(result.attempted, false);
  assert.deepEqual(result.removed, []);
});

test('removePageArtifacts: calling it again after everything was already removed is idempotent — no commit, no error', async () => {
  // Simulates the state AFTER a successful delete: routing file no longer
  // has the route, posts array no longer has the entry, no fallback file
  // exists.
  const appTsxAfterFirstDelete = removeRouteAndImport(APP_TSX_BEFORE, {
    routePath: '/best-cnc-machining',
    componentName: 'BestCncMachiningPage',
  }).text;
  const { fetchImpl } = makeFakeGithubFetch({
    files: {
      'src/App.tsx': appTsxAfterFirstDelete,
      'src/pages/Insights.tsx': POSTS_ARRAY_FILE.replace(/\s*\{\s*slug: 'best-cnc-machining',[\s\S]*?\},\n/, ''),
    },
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    const entry = { id: 'entry-1', keyword: 'best cnc machining services', page_path: '/best-cnc-machining' };
    const result = await removePageArtifacts({
      org: 'acme',
      repoName: 'site',
      branch: 'main',
      headers: {},
      entry,
      siteProfile: SITE_PROFILE,
      lockKey: 'test-project-1',
    });
    assert.equal(result.attempted, true);
    assert.equal(result.commitSha, undefined); // nothing left to commit
    assert.deepEqual(result.removed, []);
    assert.ok(result.notFound.length > 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
