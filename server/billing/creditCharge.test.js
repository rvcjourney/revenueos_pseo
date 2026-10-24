import test from 'node:test';
import assert from 'node:assert/strict';
import { chargePageGeneration, chargeAddedParts, chargeSectionRewrite, checkBatchCredits, InsufficientCreditsError } from './creditCharge.js';

// In-memory stand-in for the database functions (same rules as
// supabase/credits.sql): idempotent holds, use once, return once.
function fakeLedger({ mode = 'shadow', balance = 100, internal = false } = {}) {
  const state = { balance, reserved: 0, holds: new Map(), log: [] };
  const settings = { mode, componentCredits: { content: 10, toc: 2, sticky_cta: 2, interactive_cta: 5, image: 5 }, sectionRewriteCredits: 5 };
  return {
    state,
    deps: {
      getSettings: async () => settings,
      getAccount: async () => ({ balance: state.balance, reserved: state.reserved, available: state.balance - state.reserved, isInternal: internal }),
      reserveCredits: async ({ credits, key }) => {
        if (state.holds.has(key)) return { ok: true, reservationId: key, duplicate: true };
        const short = state.balance - state.reserved < credits && !internal;
        if (short && mode === 'enforce') return { ok: false, reason: 'insufficient_credits', available: state.balance - state.reserved, needed: credits };
        state.holds.set(key, { credits, status: 'held' });
        state.reserved += credits;
        return { ok: true, reservationId: key, wouldBlock: short };
      },
      useCredits: async (hold, { finalCredits }) => {
        const h = state.holds.get(hold.reservationId);
        if (h.status !== 'held') return { ok: true, duplicate: true };
        const used = Math.min(finalCredits ?? h.credits, h.credits);
        state.reserved -= h.credits;
        state.balance -= used;
        h.status = 'used';
        state.log.push({ type: 'used', credits: used });
        return { ok: true, credits: used };
      },
      returnCredits: async (hold, reason) => {
        const h = state.holds.get(hold.reservationId);
        if (h.status !== 'held') return { ok: true, duplicate: true };
        state.reserved -= h.credits;
        h.status = 'returned';
        state.log.push({ type: 'returned', credits: h.credits, reason });
        return { ok: true };
      },
    },
  };
}

const PROJECT = (prefs) => ({ id: 'p1', user_id: 'u1', content_preferences: prefs });
const ENTRY = { id: 'e1' };
const TOC_STICKY = { toc: { placement: 'left' }, cta: { placement: 'floating' } };
const quiet = { log: console.log };

test('new page: TOC + sticky CTA holds 14, uses 14 when content is created', async () => {
  console.log = () => {};
  const { state, deps } = fakeLedger();
  const content = await chargePageGeneration({ project: PROJECT(TOC_STICKY), entry: ENTRY, logTag: 't', generate: async () => ({ sections: [] }), deps });
  console.log = quiet.log;
  assert.deepEqual(content, { sections: [] });
  assert.equal(state.balance, 86);
  assert.equal(state.reserved, 0);
});

test('generation fails → credits returned, balance unchanged, error still thrown', async () => {
  console.log = () => {};
  const { state, deps } = fakeLedger();
  await assert.rejects(chargePageGeneration({ project: PROJECT(TOC_STICKY), entry: ENTRY, logTag: 't', generate: async () => { throw new Error('AI timeout'); }, deps }), /AI timeout/);
  console.log = quiet.log;
  assert.equal(state.balance, 100);
  assert.equal(state.reserved, 0);
  assert.equal(state.log[0].type, 'returned');
});

test('user stops the run → returned with reason "stopped"', async () => {
  console.log = () => {};
  const { state, deps } = fakeLedger();
  await assert.rejects(chargePageGeneration({ project: PROJECT(TOC_STICKY), entry: ENTRY, logTag: 't', generate: async () => { throw Object.assign(new Error('stopped'), { stoppedByUser: true }); }, deps }));
  console.log = quiet.log;
  assert.equal(state.log[0].reason, 'stopped');
});

test('undelivered parts are not charged: 2 images + interactive requested, 1 image and no questions made', async () => {
  console.log = () => {};
  const { state, deps } = fakeLedger();
  const prefs = { images: { mode: 'custom', count: 2 }, cta: { mode: 'interactive' } };
  await chargePageGeneration({ project: PROJECT(prefs), entry: ENTRY, logTag: 't', generate: async () => ({ images: [{}], cta: { interactive: null } }), deps });
  console.log = quiet.log;
  assert.equal(state.balance, 100 - 15, 'content 10 + 1 image 5 (held 25)');
});

test('contentOf: the charge reads the content inside a wrapper result', async () => {
  console.log = () => {};
  const { state, deps } = fakeLedger();
  await chargePageGeneration({ project: PROJECT({ images: { mode: 'custom', count: 1 } }), entry: ENTRY, logTag: 't', contentOf: (r) => r.content, generate: async () => ({ content: { images: [{}] }, usedSavedContent: false }), deps });
  console.log = quiet.log;
  assert.equal(state.balance, 85);
});

test('same credit key twice (retry) charges once', async () => {
  console.log = () => {};
  const { state, deps } = fakeLedger();
  for (let i = 0; i < 2; i++) await chargePageGeneration({ project: PROJECT(TOC_STICKY), entry: ENTRY, creditKey: 'k1', logTag: 't', generate: async () => ({}), deps });
  console.log = quiet.log;
  assert.equal(state.balance, 86);
});

test('shadow mode: low balance never blocks, work still runs', async () => {
  console.log = () => {};
  const { state, deps } = fakeLedger({ balance: 0 });
  let ran = false;
  await chargePageGeneration({ project: PROJECT(TOC_STICKY), entry: ENTRY, logTag: 't', generate: async () => ((ran = true), {}), deps });
  console.log = quiet.log;
  assert.equal(ran, true);
  assert.equal(state.balance, -14, 'usage recorded');
});

test('enforce mode: not enough credits → InsufficientCreditsError (402), nothing generated', async () => {
  const { deps } = fakeLedger({ mode: 'enforce', balance: 5 });
  let ran = false;
  const err = await chargePageGeneration({ project: PROJECT(TOC_STICKY), entry: ENTRY, logTag: 't', generate: async () => ((ran = true), {}), deps }).catch((e) => e);
  assert.ok(err instanceof InsufficientCreditsError);
  assert.equal(err.status, 402);
  assert.equal(err.needed, 14);
  assert.equal(ran, false);
});

test('enforce mode: internal account is never blocked', async () => {
  console.log = () => {};
  const { deps } = fakeLedger({ mode: 'enforce', balance: 0, internal: true });
  let ran = false;
  await chargePageGeneration({ project: PROJECT(TOC_STICKY), entry: ENTRY, logTag: 't', generate: async () => ((ran = true), {}), deps });
  console.log = quiet.log;
  assert.equal(ran, true);
});

test('mode off or no project owner → no credit calls at all', async () => {
  const { state, deps } = fakeLedger({ mode: 'off' });
  await chargePageGeneration({ project: PROJECT(TOC_STICKY), entry: ENTRY, logTag: 't', generate: async () => ({}), deps });
  const { state: s2, deps: d2 } = fakeLedger();
  await chargePageGeneration({ project: { id: 'p', content_preferences: TOC_STICKY }, entry: ENTRY, logTag: 't', generate: async () => ({}), deps: d2 });
  assert.equal(state.holds.size + s2.holds.size, 0);
});

test('added parts on a saved page: Image 2 added later → only +5', async () => {
  console.log = () => {};
  const { state, deps } = fakeLedger();
  await chargeAddedParts({ project: PROJECT({ images: { mode: 'custom', count: 2 } }), entry: ENTRY, added: { images: 1, existingImages: 1 }, logTag: 't', generate: async () => ({ images: [{}, {}] }), deps });
  console.log = quiet.log;
  assert.equal(state.balance, 95);
});

test('added interactive CTA that produced no questions → not charged', async () => {
  console.log = () => {};
  const { state, deps } = fakeLedger();
  await chargeAddedParts({ project: PROJECT({ cta: { mode: 'interactive' } }), entry: ENTRY, added: { interactive_cta: true }, logTag: 't', generate: async () => ({ cta: { interactive: null } }), deps });
  console.log = quiet.log;
  assert.equal(state.balance, 100);
});

test('section rewrite: 5 credits; failed rewrite returned', async () => {
  console.log = () => {};
  const { state, deps } = fakeLedger();
  await chargeSectionRewrite({ project: PROJECT(null), entry: ENTRY, logTag: 't', rewrite: async () => ({ html: 'x' }), deps });
  await assert.rejects(chargeSectionRewrite({ project: PROJECT(null), entry: ENTRY, logTag: 't', rewrite: async () => { throw new Error('bad'); }, deps }));
  console.log = quiet.log;
  assert.equal(state.balance, 95);
  assert.equal(state.reserved, 0);
});

test('batch check: 5 pages × 14 against the balance; shadow reports but allows', async () => {
  const enforce = fakeLedger({ mode: 'enforce', balance: 30 });
  const r1 = await checkBatchCredits({ project: PROJECT(TOC_STICKY), pages: 5, deps: enforce.deps });
  assert.deepEqual([r1.ok, r1.needed, r1.perPage, r1.available], [false, 70, 14, 30]);
  const shadow = fakeLedger({ balance: 30 });
  const r2 = await checkBatchCredits({ project: PROJECT(TOC_STICKY), pages: 5, deps: shadow.deps });
  assert.deepEqual([r2.ok, r2.fits], [true, false]);
});

test('a credit-service crash in shadow mode never stops generation', async () => {
  console.error = () => {};
  const { deps } = fakeLedger();
  deps.reserveCredits = async () => { throw new Error('db down'); };
  let ran = false;
  await chargePageGeneration({ project: PROJECT(TOC_STICKY), entry: ENTRY, logTag: 't', generate: async () => ((ran = true), {}), deps });
  assert.equal(ran, true);
});
