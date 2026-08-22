import test from 'node:test';
import assert from 'node:assert/strict';
import { detectHostingProvider } from './hostingDetection.js';

// Mocks the tree-fetch call fetchTree() (readSite.js) makes internally — same
// approach as readSite.test.js's mockTreeFetch, since detectHostingProvider()
// reuses that same function rather than a second copy.
function mockTreeFetch(t, paths) {
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => ({ tree: paths.map((path) => ({ path })) }),
  }));
}

function mockFailedTreeFetch(t) {
  t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 404 }));
}

// A minimal fetch Response stand-in for the live-URL check — deliberately
// NOT the same object mockTreeFetch above installs on globalThis.fetch;
// passed explicitly as `fetchImpl` so the tree-fetch mock and the live-URL
// mock can never collide with each other in a single test.
function fakeLiveResponse({ headers = {}, url = 'https://example.test/' } = {}) {
  const lower = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok: true,
    url,
    headers: { get: (name) => lower.get(name.toLowerCase()) ?? null },
  };
}

function noSignalFetchImpl() {
  return async () => fakeLiveResponse();
}

function throwingFetchImpl(message = 'network error') {
  return async () => {
    throw new Error(message);
  };
}

const NO_DNS = {
  resolveCname: async () => {
    throw new Error('ENODATA');
  },
  resolve4: async () => {
    throw new Error('ENODATA');
  },
};

function throwingDnsImpl(message = 'DNS lookup failed') {
  return {
    resolveCname: async () => {
      throw new Error(message);
    },
    resolve4: async () => {
      throw new Error(message);
    },
  };
}

test('detects Vercel via a strong live-header signal plus a corroborating repo-config signal (high confidence)', async (t) => {
  mockTreeFetch(t, ['package.json', 'vercel.json', 'src/index.tsx']);
  const fetchImpl = async () => fakeLiveResponse({ headers: { 'x-vercel-id': 'iad1::abcde-123' }, url: 'https://mysite.example/' });

  const result = await detectHostingProvider({
    owner: 'acme',
    repoName: 'site',
    ref: 'main',
    headers: {},
    liveUrl: 'https://mysite.example/',
    logId: 'test',
    fetchImpl,
    dnsImpl: NO_DNS,
  });

  assert.equal(result.provider, 'vercel');
  assert.equal(result.confidence, 'high');
  assert.match(result.reason, /vercel/i);
  assert.ok(result.signals.some((s) => s.provider === 'vercel' && s.strength === 'strong'));
});

test('detects Vercel via DNS CNAME alone (no live headers needed)', async (t) => {
  mockTreeFetch(t, ['package.json']);
  const dnsImpl = {
    resolveCname: async () => ['cname.vercel-dns.com'],
    resolve4: async () => {
      throw new Error('ENODATA');
    },
  };

  const result = await detectHostingProvider({
    owner: 'acme',
    repoName: 'site',
    ref: 'main',
    headers: {},
    liveUrl: 'https://mysite.example/',
    logId: 'test',
    fetchImpl: noSignalFetchImpl(),
    dnsImpl,
  });

  assert.equal(result.provider, 'vercel');
  assert.equal(result.confidence, 'high');
});

test('detects VPS/self-hosted via this app\'s own b2botix.ai domain (hostname signal alone is decisive)', async (t) => {
  mockTreeFetch(t, ['package.json']);

  const result = await detectHostingProvider({
    owner: 'acme',
    repoName: 'site',
    ref: 'main',
    headers: {},
    liveUrl: 'https://mycompany.b2botix.ai/',
    logId: 'test',
    fetchImpl: noSignalFetchImpl(),
    dnsImpl: NO_DNS,
  });

  assert.equal(result.provider, 'vps');
  assert.equal(result.confidence, 'high');
  assert.ok(result.signals.some((s) => s.provider === 'vps' && s.type === 'hostname'));
});

test('detects VPS/self-hosted from repo-config alone (Dockerfile + Caddyfile, no live URL available)', async (t) => {
  mockTreeFetch(t, ['Dockerfile', 'Caddyfile', 'package.json', 'src/index.tsx']);

  const result = await detectHostingProvider({
    owner: 'acme',
    repoName: 'site',
    ref: 'main',
    headers: {},
    liveUrl: null,
    logId: 'test',
  });

  assert.equal(result.provider, 'vps');
  assert.equal(result.confidence, 'medium'); // two weak repo signals, no strong corroboration
});

test('WordPress technology + no managed-host live signals — never assumes a specific hosting provider (ambiguous, degrades to unknown)', async (t) => {
  // wp-content/ in the repo confirms WordPress TECHNOLOGY (Stage 1's own
  // question) but this detector must not leap from "it's WordPress" to any
  // particular WordPress host — a plain response with no distinguishing
  // headers at all must not be enough to name a hosting provider.
  mockTreeFetch(t, ['wp-content/themes/hello/style.css', 'wp-config.php']);

  const result = await detectHostingProvider({
    owner: 'acme',
    repoName: 'site',
    ref: 'main',
    headers: {},
    liveUrl: 'https://mysite.example/',
    logId: 'test',
    fetchImpl: noSignalFetchImpl(),
    dnsImpl: NO_DNS,
  });

  assert.equal(result.provider, 'unknown');
  assert.equal(result.confidence, 'low');
  assert.match(result.reason, /insufficient evidence/i);
});

test('WordPress live signals (X-Pingback + wp-json Link header) with no repo access still identify wordpress-hosting at medium confidence', async (t) => {
  mockFailedTreeFetch(t); // simulate no repo-config evidence at all
  const fetchImpl = async () =>
    fakeLiveResponse({
      headers: {
        'x-pingback': 'https://mysite.example/xmlrpc.php',
        link: '<https://mysite.example/wp-json/>; rel="https://api.w.org/"',
      },
    });

  const result = await detectHostingProvider({
    owner: 'acme',
    repoName: 'site',
    ref: 'main',
    headers: {},
    liveUrl: 'https://mysite.example/',
    logId: 'test',
    fetchImpl,
    dnsImpl: NO_DNS,
  });

  assert.equal(result.provider, 'wordpress-hosting');
  assert.equal(result.confidence, 'medium'); // two medium signals, no strong managed-host header
});

test('a known managed WordPress host header (WP Engine) is high confidence, never a guessed vendor name beyond what matched', async (t) => {
  mockTreeFetch(t, ['wp-content/plugins/akismet/akismet.php']);
  const fetchImpl = async () => fakeLiveResponse({ headers: { 'x-ac': '2.cloud.example_1.dfw1' } });

  const result = await detectHostingProvider({
    owner: 'acme',
    repoName: 'site',
    ref: 'main',
    headers: {},
    liveUrl: 'https://mysite.example/',
    logId: 'test',
    fetchImpl,
    dnsImpl: NO_DNS,
  });

  assert.equal(result.provider, 'wordpress-hosting');
  assert.equal(result.confidence, 'high');
});

test('conflicting signals (a leftover vercel.json alongside live WordPress headers) resolve to unknown/low, never picking a side', async (t) => {
  mockTreeFetch(t, ['vercel.json']); // medium vercel signal
  const fetchImpl = async () => fakeLiveResponse({ headers: { 'x-pingback': 'https://mysite.example/xmlrpc.php' } }); // medium wordpress-hosting signal

  const result = await detectHostingProvider({
    owner: 'acme',
    repoName: 'site',
    ref: 'main',
    headers: {},
    liveUrl: 'https://mysite.example/',
    logId: 'test',
    fetchImpl,
    dnsImpl: NO_DNS,
  });

  assert.equal(result.provider, 'unknown');
  assert.equal(result.confidence, 'low');
  assert.match(result.reason, /conflicting signals/i);
});

test('no evidence anywhere (no live URL, no repo signals) returns unknown/low, not a default guess', async (t) => {
  mockTreeFetch(t, ['package.json', 'src/index.tsx', 'README.md']);

  const result = await detectHostingProvider({
    owner: 'acme',
    repoName: 'site',
    ref: 'main',
    headers: {},
    liveUrl: null,
    logId: 'test',
  });

  assert.equal(result.provider, 'unknown');
  assert.equal(result.confidence, 'low');
  assert.deepEqual(result.signals, []);
});

test('total failure (repo tree fetch, live URL fetch, and DNS all fail) degrades gracefully to unknown/low instead of throwing', async (t) => {
  mockFailedTreeFetch(t);

  await assert.doesNotReject(async () => {
    const result = await detectHostingProvider({
      owner: 'acme',
      repoName: 'site',
      ref: 'main',
      headers: {},
      liveUrl: 'https://mysite.example/',
      logId: 'test',
      fetchImpl: throwingFetchImpl(),
      dnsImpl: throwingDnsImpl(),
    });
    assert.equal(result.provider, 'unknown');
    assert.equal(result.confidence, 'low');
    assert.deepEqual(result.signals, []);
  });
});
