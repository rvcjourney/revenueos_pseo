import test from 'node:test';
import assert from 'node:assert/strict';
import { generateNextjsPage, resolveNextjsDesign } from '../nextjsComponentGenerator.js';
import { publishToNextjsTarget } from './nextjsPublisher.js';
import { publishToGithubTarget } from './githubTargetPublisher.js';
import { encryptCredential, hasEncryptionKey } from '../../lib/credentialsCrypto.js';

const NEEDS_KEY = { skip: !hasEncryptionKey() && 'CREDENTIALS_ENCRYPTION_KEY not set' };

const CONTENT = {
  meta: { title: 'Dealer Appointment Services in Italy', description: 'How to appoint dealers in Italy.' },
  sections: [{ heading: 'Why Italy', level: 'h2', bodyHtml: '<p>Body.</p>' }],
  faq: [{ question: 'How long?', answerHtml: '<p>Weeks.</p>' }],
  cta: { headline: 'Talk to us', bodyHtml: '<p>Book a call.</p>', primaryActionPath: '/contact' },
};
const LAYOUT = { routerType: 'app', baseDir: 'src/app', typescript: true };

// The two existing design sources, in the exact shapes readSite.js
// (designProfile via buildDesignProfile) and websiteSnapshot.js
// (externalChrome.accentColor/designTokens) produce.
const EXTERNAL_CHROME_PROFILE = {
  externalChrome: {
    headerHtml: '<header>x</header>',
    accentColor: '#c0392b',
    designTokens: {
      bodyTextColor: '#1f2937',
      backgroundColor: '#ffffff',
      bodyFontFamily: '"Inter", sans-serif',
      headingFontFamily: '"Playfair Display", serif',
      borderRadiusHint: 'rounded',
    },
  },
};
const REPO_PROFILE = {
  designProfile: {
    colors: {
      primary: '#2563eb',
      primaryForeground: '#ffffff',
      foreground: '#0f172a',
      background: '#f8fafc',
      mutedForeground: '#64748b',
      card: '#ffffff',
      border: '#e2e8f0',
    },
    font: { family: '"Geist", sans-serif' },
    radius: { lg: '0.75rem', md: '0.5rem', base: '0.5rem' },
  },
};

test('resolveNextjsDesign: maps the live-site tokens static uses', () => {
  assert.deepEqual(resolveNextjsDesign(EXTERNAL_CHROME_PROFILE), {
    accentColor: '#c0392b',
    accentForegroundColor: null,
    textColor: '#1f2937',
    mutedTextColor: null,
    backgroundColor: '#ffffff',
    cardColor: null,
    borderColor: null,
    bodyFontFamily: '"Inter", sans-serif',
    headingFontFamily: '"Playfair Display", serif',
    radius: null,
    radiusHint: 'rounded',
  });
});

test('resolveNextjsDesign: maps the repo design profile React uses', () => {
  const d = resolveNextjsDesign(REPO_PROFILE);
  assert.equal(d.accentColor, '#2563eb');
  assert.equal(d.accentForegroundColor, '#ffffff');
  assert.equal(d.textColor, '#0f172a');
  assert.equal(d.mutedTextColor, '#64748b');
  assert.equal(d.backgroundColor, '#f8fafc');
  assert.equal(d.cardColor, '#ffffff');
  assert.equal(d.borderColor, '#e2e8f0');
  assert.equal(d.bodyFontFamily, '"Geist", sans-serif');
  assert.equal(d.headingFontFamily, '"Geist", sans-serif');
  assert.equal(d.radius, '0.75rem');
});

test('resolveNextjsDesign: repo tokens win per field, live-site tokens fill the gaps', () => {
  const d = resolveNextjsDesign({ ...REPO_PROFILE, ...EXTERNAL_CHROME_PROFILE });
  assert.equal(d.accentColor, '#2563eb');
  assert.equal(d.headingFontFamily, '"Playfair Display", serif');
  assert.equal(d.radiusHint, 'rounded');
});

test('resolveNextjsDesign: missing profile → every field null, never throws', () => {
  for (const input of [undefined, null, {}, { externalChrome: null, designProfile: null }, { externalChrome: { designTokens: null } }]) {
    const d = resolveNextjsDesign(input);
    assert.ok(Object.values(d).every((v) => v === null), JSON.stringify(input));
  }
});

test('resolveNextjsDesign: values that could break out of a CSS declaration are dropped', () => {
  const d = resolveNextjsDesign({
    externalChrome: {
      accentColor: 'red;} body{display:none',
      designTokens: { bodyTextColor: 'url(javascript:x)', backgroundColor: '</style><script>', bodyFontFamily: 'Arial /* x */', borderRadiusHint: 'weird' },
    },
  });
  assert.ok(Object.values(d).every((v) => v === null), JSON.stringify(d));
});

test('generateNextjsPage: receives the design and applies it to the page styles', () => {
  const args = { layout: LAYOUT, slug: 'dealer-appointment-services-in-italy', content: CONTENT, entry: { keyword: 'x' }, companyName: 'DealerGTM' };
  const without = generateNextjsPage(args);
  const withDesign = generateNextjsPage({ ...args, siteProfile: EXTERNAL_CHROME_PROFILE });
  assert.equal(withDesign.design.accentColor, '#c0392b');
  assert.ok(Object.values(without.design).every((v) => v === null));
  assert.match(withDesign.code, /#c0392b/);
  assert.doesNotMatch(without.code, /#c0392b/);
});

test('publishToNextjsTarget: forwards siteProfile to the generator and reports the design', NEEDS_KEY, async () => {
  const seen = [];
  const result = await publishToNextjsTarget({
    target: { method: 'nextjs', config: { owner: 'o', repo: 'r', branch: 'main' }, encrypted_credentials: encryptCredential('tok') },
    project: { source_url: 'https://dealergtm.com/', company_name: 'DealerGTM' },
    entry: { keyword: 'dealer appointment services in Italy' },
    content: CONTENT,
    siteProfile: EXTERNAL_CHROME_PROFILE,
    deps: {
      fetchTree: async () => ['next.config.ts', 'src/app/layout.tsx', 'tsconfig.json'],
      commitFilesToRepo: async () => 'abc1234def',
      generateNextjsPage: (args) => {
        seen.push(args.siteProfile);
        return generateNextjsPage(args);
      },
    },
  });
  assert.equal(result.ok, true);
  assert.ok(seen.length >= 1 && seen.every((s) => s === EXTERNAL_CHROME_PROFILE));
  assert.equal(result.design.accentColor, '#c0392b');
  assert.equal(result.design.headingFontFamily, '"Playfair Display", serif');
});

test('publishToNextjsTarget: no siteProfile still publishes, with an all-null design', NEEDS_KEY, async () => {
  const result = await publishToNextjsTarget({
    target: { method: 'nextjs', config: { owner: 'o', repo: 'r' }, encrypted_credentials: encryptCredential('tok') },
    project: { source_url: 'https://dealergtm.com/' },
    entry: { keyword: 'x' },
    content: CONTENT,
    deps: { fetchTree: async () => ['next.config.ts', 'app/page.tsx'], commitFilesToRepo: async () => 'abc1234def' },
  });
  assert.equal(result.ok, true);
  assert.ok(Object.values(result.design).every((v) => v === null));
});

// GitHub connection → Next.js hand-off, end to end through the real publisher
// with only GitHub's HTTP API faked.
function makeNextjsRepoFetch() {
  const calls = [];
  const impl = async (url, opts = {}) => {
    const u = String(url);
    const method = opts.method || 'GET';
    calls.push(`${method} ${u}`);
    const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
    if (/\/git\/trees\/[^/]+\?recursive=1$/.test(u)) {
      return json(200, { tree: ['next.config.ts', 'package.json', 'src/app/layout.tsx', 'src/app/page.tsx', 'tsconfig.json'].map((path) => ({ path })) });
    }
    if (/\/contents\//.test(u)) return json(404, { message: 'Not Found' });
    if (/\/git\/ref\/heads\/main$/.test(u)) return json(200, { object: { sha: 'head-sha' } });
    if (/\/git\/commits\/head-sha$/.test(u)) return json(200, { tree: { sha: 'base-tree' } });
    if (/\/git\/blobs$/.test(u) && method === 'POST') return json(201, { sha: 'blob' });
    if (/\/git\/trees$/.test(u) && method === 'POST') return json(201, { sha: 'tree' });
    if (/\/git\/commits$/.test(u) && method === 'POST') return json(201, { sha: 'new-commit-sha' });
    if (/\/git\/refs\/heads\/main$/.test(u) && method === 'PATCH') return json(200, {});
    throw new Error(`Unmocked fetch: ${method} ${u}`);
  };
  return { impl, calls };
}

test('GitHub connection → Next.js hand-off now carries siteProfile through to the generator', NEEDS_KEY, async (t) => {
  const { impl, calls } = makeNextjsRepoFetch();
  t.mock.method(globalThis, 'fetch', impl);
  const result = await publishToGithubTarget({
    target: { id: 't', method: 'github', config: { owner: 'acme', repo: 'site', branch: 'main' }, encrypted_credentials: encryptCredential('tok') },
    project: { company_name: 'Acme', source_url: null },
    entry: { id: 'e1', keyword: 'dealer appointment services in Italy' },
    content: CONTENT,
    blueprint: null,
    siteProfile: EXTERNAL_CHROME_PROFILE,
  });
  assert.equal(result.ok, true);
  assert.equal(result.provider, 'nextjs');
  assert.equal(result.design.accentColor, '#c0392b');
  assert.equal(result.design.bodyFontFamily, '"Inter", sans-serif');
  assert.ok(calls.some((c) => /POST .*\/git\/commits$/.test(c)), 'expected the route file to be committed');
});
