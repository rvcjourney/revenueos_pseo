import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveAdapter } from './adapterResolver.js';
import { selectDeploymentAdapter } from './deploymentAdapterSelection.js';
import { STANDARD_ADAPTERS, vercelAdapter, vpsAdapter, wordpressAdapter } from './adapterContract.js';
import { analyzeWebsite } from './websiteAnalyzer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Builds a Phase-1-shaped WebsiteProfile with sensible defaults for every
// field resolveAdapter() doesn't look at, so each test only has to specify
// the technology/hosting signals it's actually exercising.
function fakeProfile({ technology, hosting }) {
  return {
    technology: technology ?? { value: 'unknown', confidence: 'low', matchedPath: null, reason: 'not checked' },
    hosting: hosting === undefined ? null : hosting,
    framework: null,
    appDir: null,
    routingFile: null,
    existingPages: [],
    componentConventions: null,
    contentStructure: null,
    chrome: { header: {}, footer: {}, layout: {}, designTokens: null },
    confidence: 'low',
    errors: [],
    warnings: [],
  };
}

function tech(value, confidence = 'high') {
  return { value, confidence, matchedPath: value === 'unknown' ? null : `${value}.config`, reason: `test fixture: ${value}` };
}

function hosting(provider, confidence = 'high') {
  return { provider, confidence, signals: [{ provider, strength: confidence === 'high' ? 'strong' : 'weak', type: 'test', description: 'test fixture' }], reason: `test fixture: ${provider}` };
}

// ---- 1-3: high-confidence hosting resolves to the matching real adapter ----

test('1: high-confidence Vercel hosting resolves to the real vercelAdapter', () => {
  const result = resolveAdapter(fakeProfile({ technology: tech('react-vite'), hosting: hosting('vercel', 'high') }));
  assert.equal(result.method, 'vercel');
  assert.equal(result.adapter, vercelAdapter);
  assert.equal(result.confidence, 'high');
});

test('2: VPS hosting resolves to the real vpsAdapter', () => {
  const result = resolveAdapter(fakeProfile({ technology: tech('react-vite'), hosting: hosting('vps', 'high') }));
  assert.equal(result.method, 'vps');
  assert.equal(result.adapter, vpsAdapter);
});

test('3: WordPress hosting (provider "wordpress-hosting") resolves to the real wordpressAdapter', () => {
  const result = resolveAdapter(fakeProfile({ technology: tech('wordpress'), hosting: hosting('wordpress-hosting', 'high') }));
  assert.equal(result.method, 'wordpress');
  assert.equal(result.adapter, wordpressAdapter);
});

// ---- 4: GitHub/source semantics — never resolved from technology/hosting ----

test('4: a confidently-detected React/Vite technology (proving a real repo was read) with no hosting signal never resolves to "github" — GitHub is a source connection, not a hosting-derived method, matching real production dispatch', () => {
  const result = resolveAdapter(fakeProfile({ technology: tech('react-vite', 'high'), hosting: null }));
  assert.notEqual(result.method, 'github');
  assert.equal(result.method, null);
  assert.equal(result.adapter, null);
  assert.equal('github' in STANDARD_ADAPTERS, true, 'github IS a real registered adapter — just never reachable through this resolver');
});

test('4b: even a WordPress-technology repo (which also implies a real GitHub read) never resolves to "github" when hosting cannot confirm it', () => {
  const result = resolveAdapter(fakeProfile({ technology: tech('wordpress', 'high'), hosting: null }));
  assert.notEqual(result.method, 'github');
});

// ---- 5-7: never guess ----

test('5: unknown hosting provider does not guess an adapter', () => {
  const result = resolveAdapter(fakeProfile({ technology: tech('react-vite'), hosting: hosting('unknown', 'low') }));
  assert.equal(result.method, null);
  assert.equal(result.adapter, null);
});

test('6: a named but low-confidence hosting provider does not guess an adapter', () => {
  const result = resolveAdapter(fakeProfile({ technology: tech('react-vite'), hosting: hosting('vercel', 'low') }));
  assert.equal(result.method, null);
  assert.equal(result.adapter, null);
});

test('7: missing hosting (null) does not guess an adapter', () => {
  const result = resolveAdapter(fakeProfile({ technology: tech('react-vite'), hosting: null }));
  assert.equal(result.method, null);
  assert.equal(result.adapter, null);
});

// ---- 8-9: technology never overrides hosting-driven selection ----

test('8: unsupported/unknown technology does not block a confident hosting-driven resolution (technology never gates selection)', () => {
  const result = resolveAdapter(fakeProfile({ technology: tech('unknown', 'low'), hosting: hosting('vercel', 'high') }));
  assert.equal(result.method, 'vercel');
  assert.equal(result.adapter, vercelAdapter);
});

test('9: WordPress TECHNOLOGY without qualifying WordPress HOSTING does not force the wordpress adapter — hosting alone decides, even when it points somewhere else entirely', () => {
  const noHosting = resolveAdapter(fakeProfile({ technology: tech('wordpress'), hosting: null }));
  assert.equal(noHosting.method, null);

  // Sharper case: a WordPress-technology repo that is confidently hosted on
  // a VPS must resolve to VPS, never wordpress — proving technology is read
  // only as a note, never as an override, exactly as
  // deploymentAdapterSelection.js's own tests already establish.
  const wrongHosting = resolveAdapter(fakeProfile({ technology: tech('wordpress'), hosting: hosting('vps', 'high') }));
  assert.equal(wrongHosting.method, 'vps');
  assert.notEqual(wrongHosting.method, 'wordpress');
});

// ---- 10: explainable result ----

test('10: every result (resolved or not) carries a non-empty, human-readable reason', () => {
  const resolved = resolveAdapter(fakeProfile({ technology: tech('react-vite'), hosting: hosting('vercel', 'high') }));
  assert.equal(typeof resolved.reason, 'string');
  assert.ok(resolved.reason.length > 0);

  const unresolved = resolveAdapter(fakeProfile({ technology: tech('react-vite'), hosting: null }));
  assert.equal(typeof unresolved.reason, 'string');
  assert.ok(unresolved.reason.length > 0);
});

// ---- 11: every resolved adapter is a real STANDARD_ADAPTERS entry ----

test('11: every adapter this resolver can return is the exact object registered under that method in STANDARD_ADAPTERS', () => {
  const cases = [
    { hosting: hosting('vercel', 'high'), expectedMethod: 'vercel' },
    { hosting: hosting('vps', 'high'), expectedMethod: 'vps' },
    { hosting: hosting('wordpress-hosting', 'high'), expectedMethod: 'wordpress' },
  ];
  for (const { hosting: h, expectedMethod } of cases) {
    const result = resolveAdapter(fakeProfile({ technology: tech('unknown', 'low'), hosting: h }));
    assert.equal(result.method, expectedMethod);
    assert.equal(result.adapter, STANDARD_ADAPTERS[expectedMethod]);
  }
});

// ---- 13: no network requests ----

test('13: resolveAdapter() performs zero network requests — a mocked fetch that throws on any call is never invoked', (t) => {
  t.mock.method(globalThis, 'fetch', () => {
    throw new Error('resolveAdapter() must never call fetch');
  });
  assert.doesNotThrow(() => resolveAdapter(fakeProfile({ technology: tech('react-vite'), hosting: hosting('vercel', 'high') })));
  assert.doesNotThrow(() => resolveAdapter(fakeProfile({ technology: tech('wordpress'), hosting: null })));
  assert.doesNotThrow(() => resolveAdapter(null));
  assert.equal(globalThis.fetch.mock.calls.length, 0);
});

// ---- 14: accepts a REAL Phase 1 WebsiteProfile end to end ----

test('14: resolveAdapter() accepts a real, unmocked analyzeWebsite() output directly (Phase 1 -> Phase 3 compatibility)', async () => {
  // Same fully-deterministic, zero-network project shape Phase 1's own test
  // suite already uses for this — no repo, no source_url.
  const profile = await analyzeWebsite({ project: { id: 'phase3-integration-check' } });
  const result = resolveAdapter(profile);
  assert.equal(result.method, null);
  assert.equal(result.adapter, null);
  assert.equal(typeof result.reason, 'string');
});

// ---- 15 (partial, as a unit test): the resolver never changes the
// underlying decision — same technology/hosting always produces the same
// method/confidence/reason selectDeploymentAdapter() itself would produce,
// modulo the field-name bridge. Full "existing deploymentAdapterSelection
// behavior is unchanged" is additionally verified by re-running its own
// test file untouched in Phase 3's validation pass. ----

test("15: resolveAdapter()'s decision matches selectDeploymentAdapter()'s own decision exactly for the same inputs — this file never alters that logic", () => {
  const rawTechnology = { technology: 'wordpress', confidence: 'high', matchedPath: 'wp-config.php', reason: 'x' };
  const rawHosting = { provider: 'vps', confidence: 'high', signals: [], reason: 'y' };
  const direct = selectDeploymentAdapter({ technology: rawTechnology, hosting: rawHosting });

  const profile = fakeProfile({
    technology: { value: rawTechnology.technology, confidence: rawTechnology.confidence, matchedPath: rawTechnology.matchedPath, reason: rawTechnology.reason },
    hosting: rawHosting,
  });
  const viaResolver = resolveAdapter(profile);

  assert.equal(viaResolver.method, direct.method);
  assert.equal(viaResolver.confidence, direct.confidence);
  assert.equal(viaResolver.reason, direct.reason);
});

// ---- malformed input never throws ----

test('resolveAdapter() never throws on malformed/missing input', () => {
  assert.doesNotThrow(() => resolveAdapter(undefined));
  assert.doesNotThrow(() => resolveAdapter(null));
  assert.doesNotThrow(() => resolveAdapter({}));
  assert.doesNotThrow(() => resolveAdapter({ technology: null, hosting: null }));
  const result = resolveAdapter({});
  assert.equal(result.method, null);
});

// ---- architectural boundary tests ----

test('architecture: adapterResolver.js imports no publishing/database/frontend code', () => {
  const source = fs.readFileSync(path.join(__dirname, 'adapterResolver.js'), 'utf8');
  const forbidden = [
    /from ['"].*publishEntry\.js['"]/,
    /from ['"].*publishPage\.js['"]/,
    /from ['"].*publishTargets\.js['"]/,
    /from ['"].*\/publishers\//,
    /from ['"].*pseoRoutes\.js['"]/,
    /from ['"].*renderPage\.js['"]/,
    /from ['"].*staticPageRenderer\.js['"]/,
    /from ['"].*lib\/supabase\.js['"]/,
    /from ['"]@supabase/,
    /from ['"]\.\.\/\.\.\/client\//,
    /nextjs|next\.config/i,
    /rollback|revert/i,
  ];
  for (const pattern of forbidden) {
    assert.ok(!pattern.test(source), `adapterResolver.js must not match ${pattern}`);
  }
});

test('architecture: no production file references adapterResolver.js yet (zero wiring in this phase)', () => {
  const pseoDir = __dirname;
  const filesToCheck = ['publishEntry.js', 'publishTargets.js', 'pseoRoutes.js', 'publishPage.js', 'autoRunner.js', 'scheduler.js', 'websiteAnalyzer.js', 'adapterContract.js'];
  for (const file of filesToCheck) {
    const fullPath = path.join(pseoDir, file);
    if (!fs.existsSync(fullPath)) continue;
    const source = fs.readFileSync(fullPath, 'utf8');
    assert.ok(!source.includes('adapterResolver'), `${file} must not reference adapterResolver.js in Phase 3`);
  }
  const serverIndex = path.join(__dirname, '..', 'index.js');
  if (fs.existsSync(serverIndex)) {
    assert.ok(!fs.readFileSync(serverIndex, 'utf8').includes('adapterResolver'), 'server/index.js must not reference adapterResolver.js in Phase 3');
  }
});
