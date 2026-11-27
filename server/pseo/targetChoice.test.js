import test from 'node:test';
import assert from 'node:assert/strict';
import { choosePublishTarget, publishedTargetFor, planRerender, NO_CREDENTIALS_REASON } from './targetChoice.js';
import { publishViaConnectedTargets } from './publishEntry.js';

// The real case: a project with a GitHub repo (credentials saved) AND a VPS
// upload connection with NO saved credentials.
const GITHUB = { id: 'gh', method: 'github', config: { owner: 'org', repo: 'quickicp_webpage' }, encrypted_credentials: 'enc-token', verified_at: '2026-01-01' };
const VPS_NO_CREDS = { id: 'vps', method: 'vps', config: { sshHost: 'h', remotePath: '/var/www/quickicp/', pageUrlTemplate: 'https://quickicp.com/{filename}' }, encrypted_credentials: null, verified_at: '2026-02-01' };
const VPS = { ...VPS_NO_CREDS, encrypted_credentials: 'enc-key' };
const saved = { sections: [{ heading: 'H', bodyHtml: '<p>x</p>' }] };

test('two connections: a page published through GitHub is re-published through GitHub, never the VPS', () => {
  const entry = { id: '324ab9aa', page_path: '/pseo-pages/ai-prompt-search.html', live_url: 'https://quickicp.com/pseo-pages/ai-prompt-search.html' };
  assert.deepEqual(choosePublishTarget({ entry, targets: [GITHUB, VPS_NO_CREDS] }), { target: GITHUB, how: 'inferred' });
  assert.deepEqual(choosePublishTarget({ entry, targets: [GITHUB, VPS] }), { target: GITHUB, how: 'inferred' }, 'even when the VPS has credentials and would win for a new page');
});

test('the saved connection id wins; a page on a connection with no credentials is reported, not moved elsewhere', () => {
  assert.deepEqual(choosePublishTarget({ entry: { publish_target_id: 'gh', page_path: '/var/www/quickicp/x.html' }, targets: [GITHUB, VPS] }), { target: GITHUB, how: 'saved' });
  const onVps = { publish_target_id: 'vps', page_path: '/var/www/quickicp/x.html' };
  assert.deepEqual(choosePublishTarget({ entry: onVps, targets: [GITHUB, VPS_NO_CREDS] }), { target: null, reason: NO_CREDENTIALS_REASON, method: 'vps' });
  assert.equal(NO_CREDENTIALS_REASON, 'connection has no saved credentials — reconnect in Publishing settings');
});

test('older pages: the connection is inferred from the saved VPS path or URL, or the GitHub path', () => {
  assert.equal(publishedTargetFor({ page_path: '/var/www/quickicp/slug.html' }, [GITHUB, VPS]), VPS);
  assert.equal(publishedTargetFor({ expected_url: 'https://quickicp.com/slug' }, [GITHUB, VPS]), VPS, 'pageUrlTemplate match');
  assert.equal(publishedTargetFor({ expected_url: 'https://quickicp.com/pseo-pages/slug.html' }, [GITHUB, VPS]), GITHUB);
  const folder = { ...GITHUB, config: { ...GITHUB.config, pseoOutputFolder: 'pseo-pages' } };
  assert.equal(publishedTargetFor({ expected_url: 'https://quickicp.com/slug' }, [folder, VPS]), VPS, 'a GitHub output folder is only recognised by its repo path');
  assert.equal(publishedTargetFor({ page_path: '/pseo-pages/slug.html', expected_url: 'https://quickicp.com/slug' }, [folder, VPS]), null, 'both match: ambiguous -> unknown');
  assert.equal(publishedTargetFor({ page_path: '/pseo-pages/slug.html' }, [folder, VPS]), folder);
});

test('a new or unknown page: deployment connection first as before, but only connections with credentials', () => {
  assert.deepEqual(choosePublishTarget({ entry: { id: 'new' }, targets: [GITHUB, VPS] }), { target: VPS, how: 'default' });
  assert.deepEqual(choosePublishTarget({ entry: { id: 'new' }, targets: [GITHUB, VPS_NO_CREDS] }), { target: GITHUB, how: 'default' });
  assert.deepEqual(choosePublishTarget({ entry: { id: 'new' }, targets: [VPS_NO_CREDS] }), { target: null, reason: NO_CREDENTIALS_REASON });
  assert.deepEqual(choosePublishTarget({ entry: { id: 'new' }, targets: [] }), { target: null, reason: null }, 'no connection at all');
});

test('re-render plan (two connections): GitHub pages batched, VPS pages one by one, skipped pages with reasons', () => {
  const pages = [
    { id: 'a', keyword: 'a', generated_content: saved, page_path: '/pseo-pages/a.html' },
    { id: 'b', keyword: 'b', generated_content: saved, page_path: '/var/www/quickicp/b.html' },
    { id: 'c', keyword: 'c', generated_content: null, page_path: '/pseo-pages/c.html' },
  ];
  const withCreds = planRerender({ pages, targets: [GITHUB, VPS] });
  assert.equal(withCreds.githubTarget, GITHUB);
  assert.deepEqual([withCreds.githubPages.map((p) => p.id), withCreds.otherPages.map((p) => p.id)], [['a'], ['b']]);
  assert.deepEqual(withCreds.skipped, [{ entryId: 'c', keyword: 'c', reason: 'no saved content, re-publish needed' }]);

  const vpsNoCreds = planRerender({ pages, targets: [GITHUB, VPS_NO_CREDS] });
  assert.deepEqual(vpsNoCreds.githubPages.map((p) => p.id), ['a']);
  assert.deepEqual(vpsNoCreds.otherPages, []);
  assert.deepEqual(vpsNoCreds.skipped.map((s) => [s.entryId, s.reason]), [['c', 'no saved content, re-publish needed'], ['b', NO_CREDENTIALS_REASON]]);
});

test('normal publish uses the same choice: a page on a connection with no credentials is not published, with the reason', async () => {
  const project = { id: 'p1', source_url: 'https://quickicp.com' };
  const entry = { id: 'e1', publish_target_id: 'vps', page_path: '/var/www/quickicp/x.html' };
  const result = await publishViaConnectedTargets({ project, entry, content: saved, blueprint: null, siteProfile: null, logTag: '[t]', deps: { getVerifiedPublishTargets: async () => [GITHUB, VPS_NO_CREDS] } });
  assert.deepEqual(result, { ok: false, success: false, published: false, committed: false, live: false, message: NO_CREDENTIALS_REASON });
  assert.equal(await publishViaConnectedTargets({ project, entry, content: saved, blueprint: null, siteProfile: null, logTag: '[t]', deps: { getVerifiedPublishTargets: async () => [] } }), null, 'no connection: unchanged (null)');
});
