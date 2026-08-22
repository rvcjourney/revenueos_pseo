import test from 'node:test';
import assert from 'node:assert/strict';
import { selectDeploymentAdapter } from './deploymentAdapterSelection.js';

test('selects the vercel adapter when hosting is vercel with high confidence', () => {
  const result = selectDeploymentAdapter({
    technology: { technology: 'react-vite', confidence: 'high' },
    hosting: { provider: 'vercel', confidence: 'high', reason: 'x-vercel-id header present' },
  });
  assert.equal(result.method, 'vercel');
  assert.equal(result.confidence, 'high');
});

test('selects the vps adapter when hosting is vps with medium confidence', () => {
  const result = selectDeploymentAdapter({
    technology: { technology: 'react-vite', confidence: 'high' },
    hosting: { provider: 'vps', confidence: 'medium', reason: 'Dockerfile + Caddyfile in repo' },
  });
  assert.equal(result.method, 'vps');
  assert.equal(result.confidence, 'medium');
});

test('selects the wordpress adapter when hosting is wordpress-hosting, driven by hosting alone', () => {
  const result = selectDeploymentAdapter({
    technology: { technology: 'wordpress', confidence: 'high' },
    hosting: { provider: 'wordpress-hosting', confidence: 'high', reason: 'WP Engine header' },
  });
  assert.equal(result.method, 'wordpress');
  assert.equal(result.confidence, 'high');
});

test('unknown hosting never selects an adapter — refuses to guess', () => {
  const result = selectDeploymentAdapter({
    technology: { technology: 'react-vite', confidence: 'high' },
    hosting: { provider: 'unknown', confidence: 'low', reason: 'no signals' },
  });
  assert.equal(result.method, null);
  assert.match(result.reason, /unknown/i);
});

test('low-confidence hosting never selects an adapter, even with a named provider', () => {
  const result = selectDeploymentAdapter({
    technology: { technology: 'react-vite', confidence: 'high' },
    // A caller could in principle pass in a low-confidence provider guess —
    // this must still be refused, mirroring "never deploy based on a
    // low-confidence hosting guess."
    hosting: { provider: 'vercel', confidence: 'low', reason: 'a single weak signal' },
  });
  assert.equal(result.method, null);
  assert.match(result.reason, /low-confidence guess/i);
});

test('missing hosting result entirely never selects an adapter', () => {
  const result = selectDeploymentAdapter({ technology: { technology: 'react-vite', confidence: 'high' }, hosting: null });
  assert.equal(result.method, null);
});

test('unsupported/unknown technology does not block selection — hosting alone still decides (preserves the existing graceful fallback for technology)', () => {
  const result = selectDeploymentAdapter({
    technology: { technology: 'unknown', confidence: 'low' },
    hosting: { provider: 'vercel', confidence: 'high', reason: 'x-vercel-id header present' },
  });
  assert.equal(result.method, 'vercel');
  assert.equal(result.confidence, 'high');
});

test('WordPress technology does not automatically select the wordpress adapter — hosting must independently say wordpress-hosting', () => {
  const result = selectDeploymentAdapter({
    technology: { technology: 'wordpress', confidence: 'high' },
    hosting: { provider: 'vps', confidence: 'high', reason: 'CNAME to this VPS' },
  });
  assert.equal(result.method, 'vps');
  assert.match(result.reason, /does not directly imply/i);
});

test('a hosting provider with no adapter implemented yet returns null rather than a guessed match', () => {
  const result = selectDeploymentAdapter({
    technology: { technology: 'unknown', confidence: 'low' },
    hosting: { provider: 'some-future-provider', confidence: 'high', reason: 'hypothetical' },
  });
  assert.equal(result.method, null);
  assert.match(result.reason, /no deployment adapter/i);
});
