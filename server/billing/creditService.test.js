import test from 'node:test';
import assert from 'node:assert/strict';
import { getSettings, clearSettingsCache, reserveCredits, useCredits, returnCredits, grantCredits, isCreditAdmin, getHistory } from './creditService.js';

// Minimal fake of the Supabase client: table reads return `tables[name]`,
// rpc calls are recorded and answered by `rpc[name]`.
function fakeClient({ settings = { mode: 'shadow' }, settingsError = null, rpc = {}, tables = {} } = {}) {
  const calls = [];
  const builder = (name) => {
    const result = name === 'pseo_credit_settings' ? { data: settingsError ? null : { id: 1, ...settings }, error: settingsError } : { data: tables[name] ?? [], error: null };
    const b = { select: () => b, eq: () => b, order: () => b, limit: () => Promise.resolve(result), maybeSingle: () => Promise.resolve(result), then: (res, rej) => Promise.resolve(result).then(res, rej) };
    return b;
  };
  return {
    calls,
    from: builder,
    rpc: async (name, args) => {
      calls.push({ name, args });
      const fn = rpc[name];
      return fn ? fn(args) : { data: { ok: true }, error: null };
    },
  };
}

test.beforeEach(() => clearSettingsCache());

test('credit tables not created yet (or mode off) → every call is a no-op, generation unaffected', async () => {
  const missing = fakeClient({ settingsError: { message: 'relation "pseo_credit_settings" does not exist' } });
  assert.equal((await getSettings({ client: missing })).mode, 'off');
  const r = await reserveCredits({ userId: 'u1', credits: 14, key: 'k', operation: 'page' }, { client: missing });
  assert.deepEqual(r, { ok: true, skipped: true });
  assert.equal(missing.calls.length, 0);
  assert.deepEqual(await useCredits(r), { ok: true, skipped: true });
  assert.deepEqual(await returnCredits(r, 'x'), { ok: true, skipped: true });
});

test('reserve sends the right hold to the database and returns the hold id', async () => {
  const client = fakeClient({ rpc: { pseo_credit_reserve: () => ({ data: { ok: true, reservation_id: 'res-1', would_block: false }, error: null }) } });
  const r = await reserveCredits({ userId: 'u1', credits: 14, key: 'page:e1:run1', operation: 'page', entryId: 'e1', projectId: 'p1', breakdown: [{ component: 'content', credits: 10 }] }, { client });
  assert.deepEqual(r, { ok: true, reservationId: 'res-1', wouldBlock: false, duplicate: false });
  assert.deepEqual(client.calls[0], { name: 'pseo_credit_reserve', args: { p_user: 'u1', p_credits: 14, p_key: 'page:e1:run1', p_operation: 'page', p_entry: 'e1', p_project: 'p1', p_breakdown: [{ component: 'content', credits: 10 }] } });
});

test('shadow mode: a database error never blocks generation', async () => {
  const client = fakeClient({ settings: { mode: 'shadow' }, rpc: { pseo_credit_reserve: () => ({ data: null, error: { message: 'timeout' } }) } });
  const r = await reserveCredits({ userId: 'u1', credits: 14, key: 'k', operation: 'page' }, { client });
  assert.equal(r.ok, true);
  assert.equal(r.skipped, true);
});

test('enforce mode: not enough credits is refused with what is missing; a database error also refuses', async () => {
  const short = fakeClient({ settings: { mode: 'enforce' }, rpc: { pseo_credit_reserve: () => ({ data: { ok: false, reason: 'insufficient_credits', available: 7, needed: 14 }, error: null }) } });
  assert.deepEqual(await reserveCredits({ userId: 'u1', credits: 14, key: 'k', operation: 'page' }, { client: short }), { ok: false, reason: 'insufficient_credits', available: 7, needed: 14 });
  clearSettingsCache();
  const down = fakeClient({ settings: { mode: 'enforce' }, rpc: { pseo_credit_reserve: () => ({ data: null, error: { message: 'down' } }) } });
  assert.equal((await reserveCredits({ userId: 'u1', credits: 14, key: 'k', operation: 'page' }, { client: down })).ok, false);
});

test('use and return pass the hold id; use can charge less than held', async () => {
  const client = fakeClient({ rpc: { pseo_credit_use: (a) => ({ data: { ok: true, credits: a.p_final_credits, balance: 81 }, error: null }), pseo_credit_return: () => ({ data: { ok: true, credits: 14 }, error: null }) } });
  assert.deepEqual(await useCredits({ reservationId: 'res-1' }, { finalCredits: 19 }, { client }), { ok: true, credits: 19, balance: 81 });
  assert.deepEqual(await returnCredits({ reservationId: 'res-2' }, 'generation failed', { client }), { ok: true, credits: 14 });
  assert.deepEqual(client.calls.map((c) => c.name), ['pseo_credit_use', 'pseo_credit_return']);
});

test('give credits: needs a non-zero whole number and a reason', async () => {
  const client = fakeClient({ rpc: { pseo_credit_grant: () => ({ data: { ok: true, balance: 110 }, error: null }) } });
  assert.equal((await grantCredits({ userId: 'u1', credits: 0, reason: 'x' }, { client })).reason, 'invalid_credits');
  assert.equal((await grantCredits({ userId: 'u1', credits: 10, reason: ' ' }, { client })).reason, 'missing_reason');
  assert.deepEqual(await grantCredits({ userId: 'u1', credits: 10, reason: 'Pilot customer', actorId: 'admin' }, { client }), { ok: true, reason: undefined, balance: 110, duplicate: false, available: undefined });
  assert.equal(client.calls.length, 1);
});

test('only govinda@motm.tech is a credit admin by default (case-insensitive)', () => {
  assert.equal(isCreditAdmin({ email: 'govinda@motm.tech' }), true);
  assert.equal(isCreditAdmin({ email: 'Govinda@MOTM.tech' }), true);
  assert.equal(isCreditAdmin({ email: 'vishakha@motm.tech' }), false);
  assert.equal(isCreditAdmin(null), false);
});

test('history merges balance changes and returned holds, newest first', async () => {
  const client = fakeClient({
    tables: {
      pseo_credit_ledger: [
        { kind: 'debit', credits: -14, balance_after: 86, created_at: '2026-10-22T10:00:00Z' },
        { kind: 'purchase', credits: 100, balance_after: 100, created_at: '2026-10-21T10:00:00Z' },
      ],
      pseo_credit_reservations: [{ credits: 14, return_reason: 'generation failed', settled_at: '2026-10-22T11:00:00Z' }],
    },
  });
  const h = await getHistory('u1', { client });
  assert.deepEqual(h.map((r) => [r.type, r.credits]), [['returned', 14], ['used', -14], ['bought', 100]]);
});

test('CREDITS_ENABLED in server/.env is the master switch: not "true" means credits are off', async () => {
  const before = process.env.CREDITS_ENABLED;
  try {
    for (const value of ['false', '', undefined]) {
      if (value === undefined) delete process.env.CREDITS_ENABLED;
      else process.env.CREDITS_ENABLED = value;
      clearSettingsCache();
      const client = fakeClient({ settings: { mode: 'enforce' } });
      assert.equal((await getSettings({ client })).mode, 'off');
      assert.deepEqual(await reserveCredits({ userId: 'u1', credits: 5, key: 'k', operation: 'page' }, { client }), { ok: true, skipped: true });
      assert.equal(client.calls.length, 0, 'no database calls while credits are off');
    }
    process.env.CREDITS_ENABLED = 'true';
    clearSettingsCache();
    assert.equal((await getSettings({ client: fakeClient({ settings: { mode: 'enforce' } }), fresh: true })).mode, 'enforce');
  } finally {
    if (before === undefined) delete process.env.CREDITS_ENABLED;
    else process.env.CREDITS_ENABLED = before;
    clearSettingsCache();
  }
});
