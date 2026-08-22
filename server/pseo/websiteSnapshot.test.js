import test from 'node:test';
import assert from 'node:assert/strict';
import { readWebsiteSnapshot } from './websiteSnapshot.js';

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
