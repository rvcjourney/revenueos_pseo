import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DEPLOY_SERVICE_URL = 'http://deploy.test';
process.env.DEPLOY_SERVICE_TOKEN = 'x';
const { deployViaVpsService, landingPageSiteOptions } = await import('./deploy.js');

// Minimal stand-in for supabase.from(table).select().eq().in()/maybeSingle().
function fakeDb({ site = null, domains = [], siteError = null, domainsError = null }) {
  return {
    from(table) {
      const q = {
        select: () => q,
        eq: () => q,
        in: async () => ({ data: table === 'landingpage_custom_domains' ? domains : [], error: domainsError }),
        maybeSingle: async () => ({ data: site, error: siteError }),
      };
      return q;
    },
  };
}

test('not a Landing Page site: no extra deploy fields', async () => {
  assert.deepEqual(await landingPageSiteOptions('own-site', { supabase: fakeDb({}) }), {});
});

test('Landing Page site with an active apex domain: redirect + custom domains (+ www that points here)', async () => {
  const opts = await landingPageSiteOptions('quickhowl', {
    supabase: fakeDb({ site: { id: 'quickhowl' }, domains: [{ domain: 'motmtechnologies.com', is_apex: true, status: 'active' }] }),
    pointsAtVps: async (h) => h === 'www.motmtechnologies.com',
  });
  assert.deepEqual(opts, { redirectTo: 'motmtechnologies.com', customDomains: ['motmtechnologies.com', 'www.motmtechnologies.com'] });
});

test('Landing Page site with no domain: noindex, nothing else', async () => {
  const opts = await landingPageSiteOptions('acme', { supabase: fakeDb({ site: { id: 'acme' } }), pointsAtVps: async () => false });
  assert.deepEqual(opts, { noindex: true });
});

test('dns_verified (not yet active) domain is served but not redirected to; platform hosts are skipped', async () => {
  const opts = await landingPageSiteOptions('acme', {
    supabase: fakeDb({ site: { id: 'acme' }, domains: [
      { domain: 'acme.com', is_apex: true, status: 'dns_verified' },
      { domain: 'acme.sites.forgegrowth.agency', is_apex: false, status: 'active' },
    ] }),
    pointsAtVps: async () => false,
  });
  assert.deepEqual(opts, { noindex: true, customDomains: ['acme.com'] });
});

test('deploy sends the custom-domain fields to the deploy service', async () => {
  const bodies = [];
  const fetchImpl = async (url, o) => { bodies.push(JSON.parse(o.body)); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
  const r = await deployViaVpsService({ repoFullName: 'revenueos-sites/client-quickhowl', slug: 'quickhowl', static: true }, {
    fetchImpl,
    landingPageSiteOptions: async () => ({ redirectTo: 'motmtechnologies.com', customDomains: ['motmtechnologies.com'] }),
  });
  assert.equal(r.ok, true);
  assert.equal(bodies[0].redirectTo, 'motmtechnologies.com');
  assert.deepEqual(bodies[0].customDomains, ['motmtechnologies.com']);
  assert.equal(bodies[0].static, true);
});

test('cannot read the domains: no rebuild at all (it would drop the domain)', async () => {
  let called = false;
  const r = await deployViaVpsService({ repoFullName: 'o/r', slug: 'quickhowl', static: true }, {
    fetchImpl: async () => { called = true; },
    landingPageSiteOptions: async () => { throw new Error('db down'); },
  });
  assert.equal(r.ok, false);
  assert.equal(called, false);
  assert.match(r.detail, /db down/);
});
