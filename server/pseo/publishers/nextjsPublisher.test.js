import test from 'node:test';
import assert from 'node:assert/strict';
import { detectNextjsLayout, generateNextjsPage, slugify } from '../nextjsComponentGenerator.js';
import { publishToNextjsTarget, verifyNextjsTarget } from './nextjsPublisher.js';
import { encryptCredential, hasEncryptionKey } from '../../lib/credentialsCrypto.js';

const CONTENT = {
  meta: { title: 'Export Market Selection', description: 'How to pick "the right" market' },
  answerFirst: '<p>Old lead paragraph that must not render.</p>',
  sections: [
    { heading: 'Why it matters', level: 'h2', bodyHtml: '<p>Start with `demand` and ${margins} [STAT: share of exporters].</p>' },
    { heading: 'Frequently Asked Questions', level: 'h2', bodyHtml: '<p>dup</p>' },
  ],
  faq: [{ question: 'Which market first?', answerHtml: '<p>The US.</p>' }],
  cta: { headline: 'Talk to us', bodyHtml: '<p>Book a call</p>', primaryActionPath: 'Book a call — /contact' },
};

test('detectNextjsLayout: app, src/app, pages, and non-Next repos', () => {
  assert.deepEqual(detectNextjsLayout(['app/layout.tsx', 'tsconfig.json']), { routerType: 'app', baseDir: 'app', typescript: true });
  assert.deepEqual(detectNextjsLayout(['src/app/page.jsx']), { routerType: 'app', baseDir: 'src/app', typescript: false });
  assert.deepEqual(detectNextjsLayout(['pages/index.tsx', 'tsconfig.json']), { routerType: 'pages', baseDir: 'pages', typescript: true });
  assert.equal(detectNextjsLayout(['src/App.tsx', 'vite.config.ts']), null);
});

test('generateNextjsPage (app router): server component with metadata, safely embedded content', () => {
  const layout = { routerType: 'app', baseDir: 'src/app', typescript: true };
  const page = generateNextjsPage({ layout, slug: slugify('Export Market Selection!'), content: CONTENT, entry: {}, canonicalUrl: 'https://x.com/pseo/export-market-selection' });
  assert.equal(page.filePath, 'src/app/pseo/export-market-selection/page.tsx');
  assert.equal(page.routePath, '/pseo/export-market-selection');
  assert.doesNotMatch(page.code, /use client/);
  assert.match(page.code, /export const metadata = /);
  assert.match(page.code, /"canonical": "https:\/\/x.com\/pseo\/export-market-selection"/);
  assert.doesNotMatch(page.code, /\[STAT:/);
  assert.equal((page.code.match(/className="pseo-faq"/g) || []).length, 1);
  assert.equal((page.code.match(/<h2>\{"Frequently Asked Questions"\}<\/h2>/g) || []).length, 1);
  assert.doesNotMatch(page.code, /Old lead paragraph/);
  assert.match(page.code, /href=\{"\/contact"\}/);
  // backticks / ${ survive only inside JSON string literals, never as raw template syntax
  assert.match(page.code, /"<p>Start with `demand` and \$\{margins\}\.<\/p>"/);
});

test('generateNextjsPage (pages router): uses next/head and a flat file', () => {
  const page = generateNextjsPage({ layout: { routerType: 'pages', baseDir: 'pages', typescript: false }, slug: 'a-b', content: CONTENT, entry: {} });
  assert.equal(page.filePath, 'pages/pseo/a-b.jsx');
  assert.match(page.code, /import Head from 'next\/head'/);
  assert.doesNotMatch(page.code, /export const metadata/);
});

test('verifyNextjsTarget: rejects a repo without next.config', async () => {
  const result = await verifyNextjsTarget({
    config: { owner: 'o', repo: 'r' },
    token: 't',
    deps: { verifyGithubTarget: async () => ({ ok: true, defaultBranch: 'main' }), fetchTree: async () => ['app/page.tsx'] },
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /does not look like a Next.js project/);
});

test('verifyNextjsTarget: accepts an App Router repo', async () => {
  const result = await verifyNextjsTarget({
    config: { owner: 'o', repo: 'r' },
    token: 't',
    deps: { verifyGithubTarget: async () => ({ ok: true, defaultBranch: 'main' }), fetchTree: async () => ['next.config.ts', 'src/app/layout.tsx'] },
  });
  assert.equal(result.ok, true);
  assert.equal(result.defaultBranch, 'main');
});

test('publishToNextjsTarget: commits one route file and reports the clean public URL', { skip: !hasEncryptionKey() && 'CREDENTIALS_ENCRYPTION_KEY not set' }, async () => {
  const commits = [];
  const result = await publishToNextjsTarget({
    target: { method: 'nextjs', config: { owner: 'o', repo: 'r', branch: 'main' }, encrypted_credentials: encryptCredential('tok') },
    project: { source_url: 'https://exportgtm.com/some/page', company_name: 'ExportGTM' },
    entry: { keyword: 'Export market selection for Indian manufacturers' },
    content: CONTENT,
    deps: {
      fetchTree: async () => ['next.config.ts', 'src/app/layout.tsx', 'tsconfig.json'],
      commitFilesToRepo: async (owner, repo, branch, files, message, headers) => {
        commits.push({ owner, repo, branch, files, headers });
        return 'abc1234def';
      },
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.url, 'https://exportgtm.com/pseo/export-market-selection-for-indian-manufacturers');
  assert.equal(result.filePath, 'src/app/pseo/export-market-selection-for-indian-manufacturers/page.tsx');
  assert.equal(commits.length, 1);
  assert.equal(commits[0].files.length, 1);
  assert.equal(commits[0].headers.Authorization, 'Bearer tok');
});

test('publishToNextjsTarget: a non-Next.js tree fails cleanly without committing', { skip: !hasEncryptionKey() && 'CREDENTIALS_ENCRYPTION_KEY not set' }, async () => {
  let committed = false;
  const result = await publishToNextjsTarget({
    target: { method: 'nextjs', config: { owner: 'o', repo: 'r' }, encrypted_credentials: encryptCredential('tok') },
    project: {},
    entry: { keyword: 'x' },
    content: CONTENT,
    deps: { fetchTree: async () => ['index.html'], commitFilesToRepo: async () => { committed = true; } },
  });
  assert.equal(result.ok, false);
  assert.equal(committed, false);
});
