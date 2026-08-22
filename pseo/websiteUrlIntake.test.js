import test from 'node:test';
import assert from 'node:assert/strict';
import { intakeWebsiteUrl } from './websiteUrlIntake.js';

test('returns a normalized URL for a valid website url', async () => {
  const result = await intakeWebsiteUrl({ websiteUrl: 'https://Example.com/path/' });

  assert.equal(result.status, 'success');
  assert.equal(result.data.normalizedUrl, 'https://example.com/path');
  assert.deepEqual(result.errors, []);
});

test('returns an error when websiteUrl is missing', async () => {
  const result = await intakeWebsiteUrl({});

  assert.equal(result.status, 'failed');
  assert.equal(result.data, null);
  assert.equal(result.errors[0], 'websiteUrl is required');
});

test('returns an error for an invalid URL', async () => {
  const result = await intakeWebsiteUrl({ websiteUrl: 'not a url at all' });

  assert.equal(result.status, 'failed');
  assert.equal(result.data, null);
  assert.equal(result.errors[0], 'websiteUrl is invalid');
});

test('normalizes a bare root URL and a path URL — root path always keeps exactly one trailing slash, a deeper path never does', async () => {
  const root = await intakeWebsiteUrl({ websiteUrl: 'https://example.com/' });
  const rootNoSlash = await intakeWebsiteUrl({ websiteUrl: 'https://example.com' });
  const path = await intakeWebsiteUrl({ websiteUrl: 'https://example.com/about' });
  const pathWithSlash = await intakeWebsiteUrl({ websiteUrl: 'https://example.com/about/' });

  // The root path is '' after trailing slashes are stripped, and '' falls
  // back to '/' — so both root forms converge on the same one normalized
  // value, same as a deeper path's own trailing slash being trimmed away.
  assert.equal(root.data.normalizedUrl, 'https://example.com/');
  assert.equal(rootNoSlash.data.normalizedUrl, 'https://example.com/');
  assert.equal(path.data.normalizedUrl, 'https://example.com/about');
  assert.equal(pathWithSlash.data.normalizedUrl, 'https://example.com/about');
});

test('normalizes away tracking query parameters (e.g. ?utm_source=test) — only origin+pathname are kept', async () => {
  const result = await intakeWebsiteUrl({ websiteUrl: 'https://example.com/?utm_source=test' });

  assert.equal(result.status, 'success');
  assert.equal(result.data.normalizedUrl, 'https://example.com/');
  assert.ok(!result.data.normalizedUrl.includes('utm_source'));

  const withPath = await intakeWebsiteUrl({ websiteUrl: 'https://example.com/about?utm_source=test&ref=x' });
  assert.equal(withPath.data.normalizedUrl, 'https://example.com/about');
});
