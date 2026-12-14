import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DEPLOY_SERVICE_URL = 'http://deploy.test';
process.env.DEPLOY_SERVICE_TOKEN = 'x';
process.env.GITHUB_TOKEN = 'gh';
process.env.SUPABASE_URL ||= 'http://supabase.test';
process.env.SUPABASE_KEY ||= 'x';
const { deployViaVpsService, isMissingPackageJsonError } = await import('./deploy.js');

function fakeFetch({ hasPackageJson, deployReplies }) {
  const deployBodies = [];
  const fetchImpl = async (url, opts) => {
    if (url.startsWith('https://api.github.com/')) {
      if (hasPackageJson === 'error') throw new Error('offline');
      return { ok: hasPackageJson, status: hasPackageJson ? 200 : 404 };
    }
    deployBodies.push(JSON.parse(opts.body));
    const reply = deployReplies.shift();
    return { ok: reply.ok, status: reply.ok ? 200 : 500, json: async () => reply };
  };
  return { fetchImpl, deployBodies };
}

test('repo without package.json is deployed with static:true', async () => {
  const { fetchImpl, deployBodies } = fakeFetch({ hasPackageJson: false, deployReplies: [{ ok: true, liveUrl: 'https://a' }] });
  const r = await deployViaVpsService({ repoFullName: 'o/client-a', slug: 'a', appDir: '' }, { fetchImpl, landingPageSiteOptions: async () => ({}) });
  assert.equal(r.ok, true);
  assert.equal(deployBodies.length, 1);
  assert.equal(deployBodies[0].static, true);
});

test('repo with package.json is built as before (no static flag)', async () => {
  const { fetchImpl, deployBodies } = fakeFetch({ hasPackageJson: true, deployReplies: [{ ok: true, liveUrl: 'https://a' }] });
  await deployViaVpsService({ repoFullName: 'o/app', slug: 'a', appDir: 'artifacts/site' }, { fetchImpl, landingPageSiteOptions: async () => ({}) });
  assert.equal(deployBodies[0].static, undefined);
});

test('GitHub check fails + npm ENOENT package.json -> retried once as static', async () => {
  const { fetchImpl, deployBodies } = fakeFetch({
    hasPackageJson: 'error',
    deployReplies: [
      { ok: false, error: "npm error code ENOENT\nnpm error path /var/www/sites/a/package.json" },
      { ok: true, liveUrl: 'https://a' },
    ],
  });
  const r = await deployViaVpsService({ repoFullName: 'o/client-a', slug: 'a' }, { fetchImpl, landingPageSiteOptions: async () => ({}) });
  assert.equal(r.ok, true);
  assert.equal(deployBodies.length, 2);
  assert.equal(deployBodies[1].static, true);
});

test('other deploy errors are not retried', async () => {
  const { fetchImpl, deployBodies } = fakeFetch({ hasPackageJson: true, deployReplies: [{ ok: false, error: 'build failed: vite error' }] });
  const r = await deployViaVpsService({ repoFullName: 'o/app', slug: 'a' }, { fetchImpl, landingPageSiteOptions: async () => ({}) });
  assert.equal(r.ok, false);
  assert.equal(deployBodies.length, 1);
});

test('isMissingPackageJsonError', () => {
  assert.equal(isMissingPackageJsonError('npm error code ENOENT ... package.json'), true);
  assert.equal(isMissingPackageJsonError('npm error code ENOENT'), false);
});
