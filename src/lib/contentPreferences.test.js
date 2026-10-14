// Run: node --test src/lib/contentPreferences.test.js (from the project root)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FORM,
  buildContentPreferences,
  formFromPreferences,
  unsupportedReason,
  resolveWordCountSelection,
  wordCountStateFromTarget,
  readSavedSelection,
  writeSavedSelection,
  selectionStorageKey,
} from './contentPreferences.js';

const ALL = { toc: { default: true, left: true, right: true }, ctaPlacement: { default: true, end: true, floating: true }, reasons: {} };
const WORDPRESS = { ...ALL, ctaPlacement: { ...ALL.ctaPlacement, floating: false }, reasons: { floating: 'WordPress themes control fixed positioning.' } };

test('all defaults → no preferences sent (existing behavior)', () => {
  assert.deepEqual(buildContentPreferences(DEFAULT_FORM, ALL), { value: null, error: null });
});

test('explicit choices map to the backend schema; image counts 1–4 pass through exactly', () => {
  for (const n of [1, 2, 3, 4]) {
    assert.deepEqual(buildContentPreferences({ ...DEFAULT_FORM, imageMode: 'custom', imageCount: n }, ALL).value, { images: { mode: 'custom', count: n } });
  }
  assert.deepEqual(buildContentPreferences({ ...DEFAULT_FORM, imageMode: 'none' }, ALL).value, { images: { mode: 'none', count: 0 } });
  assert.deepEqual(
    buildContentPreferences({ ...DEFAULT_FORM, toc: 'right', ctaPlacement: 'end', ctaMode: 'interactive', wordCountOption: '1200-1800' }, ALL).value,
    { toc: { placement: 'right' }, cta: { placement: 'end', mode: 'interactive' }, wordCountTarget: { min: 1200, max: 1800 } }
  );
});

test('WordPress: floating CTA disabled with a reason and blocked on submit; TOC sidebars stay available', () => {
  assert.match(unsupportedReason(WORDPRESS, 'ctaPlacement', 'floating'), /WordPress/);
  assert.equal(unsupportedReason(WORDPRESS, 'toc', 'left'), null);
  assert.equal(unsupportedReason(WORDPRESS, 'toc', 'right'), null);
  assert.equal(unsupportedReason(ALL, 'ctaPlacement', 'floating'), null, 'other methods keep floating');
  const r = buildContentPreferences({ ...DEFAULT_FORM, ctaPlacement: 'floating' }, WORDPRESS);
  assert.equal(r.value, null);
  assert.equal(r.field, 'ctaPlacement');
});

test('retired options saved by older versions load as their replacements: No TOC → Default, sidebar CTA → End of article', () => {
  const form = formFromPreferences({ toc: { placement: 'none' }, cta: { placement: 'sidebar', mode: 'interactive' } });
  assert.equal(form.toc, 'default');
  assert.equal(form.ctaPlacement, 'end');
  assert.deepEqual(buildContentPreferences(form, ALL).value, { cta: { placement: 'end', mode: 'interactive' } });
});

test('CTA below the TOC: needs a left/right sidebar TOC; saved and restored with it', () => {
  const r = buildContentPreferences({ ...DEFAULT_FORM, ctaPlacement: 'below-toc' }, ALL);
  assert.equal(r.value, null);
  assert.equal(r.field, 'ctaPlacement');
  const saved = { toc: { placement: 'right' }, cta: { placement: 'below-toc' } };
  assert.deepEqual(buildContentPreferences({ ...DEFAULT_FORM, toc: 'right', ctaPlacement: 'below-toc' }, ALL).value, saved);
  assert.equal(formFromPreferences(saved).ctaPlacement, 'below-toc');
});

test('word count: moved logic unchanged (presets, custom validation, limits) and restores from a saved value', () => {
  assert.deepEqual(resolveWordCountSelection(null, '', ''), { value: null, error: null });
  assert.deepEqual(resolveWordCountSelection('800-1200', '', ''), { value: { min: 800, max: 1200 }, error: null });
  assert.match(resolveWordCountSelection('custom', '50', '900').error, /at least 100/);
  assert.match(resolveWordCountSelection('custom', '900', '5000').error, /cannot exceed 4,000/);
  assert.equal(buildContentPreferences({ ...DEFAULT_FORM, wordCountOption: 'custom', customMinWords: '10', customMaxWords: '20' }, ALL).field, 'wordCount');
  assert.deepEqual(wordCountStateFromTarget({ min: 1800, max: 2500 }), { option: '1800-2500', customMin: '', customMax: '' });
  assert.deepEqual(wordCountStateFromTarget({ min: 900, max: 1300 }), { option: 'custom', customMin: '900', customMax: '1300' });
});

test('saved preferences round-trip into the form (back/forward shows what was saved)', () => {
  const saved = { images: { mode: 'custom', count: 3 }, toc: { placement: 'left' }, cta: { placement: 'floating', mode: 'interactive' }, wordCountTarget: { min: 800, max: 1200 } };
  const form = formFromPreferences(saved);
  assert.deepEqual(buildContentPreferences(form, ALL).value, saved);
  assert.deepEqual(formFromPreferences(null), DEFAULT_FORM);
});

test('keyword selection survives navigation (sessionStorage per plan); unknown ids dropped; storage errors ignored', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  writeSavedSelection(storage, 'plan-1', new Set(['a', 'c']));
  assert.equal(store.has(selectionStorageKey('plan-1')), true);
  assert.deepEqual(readSavedSelection(storage, 'plan-1', ['a', 'b']), ['a']);
  assert.equal(readSavedSelection(storage, 'plan-2', ['a']), null);
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  assert.equal(readSavedSelection(broken, 'plan-1', ['a']), null);
  assert.doesNotThrow(() => writeSavedSelection(broken, 'plan-1', ['a']));
});
