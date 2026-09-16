import test from 'node:test';
import assert from 'node:assert/strict';
import { validateWordCountTarget, resolveWordCountTarget, computeCeiling, ABSOLUTE_MAX_WORDS } from './wordCountTarget.js';

// ---- validateWordCountTarget() — backend validation is mandatory
// regardless of what the UI already checked (the feature's own explicit
// requirement) ----

test('validateWordCountTarget: the three predefined ranges are all valid', () => {
  assert.equal(validateWordCountTarget({ min: 800, max: 1200 }).valid, true);
  assert.equal(validateWordCountTarget({ min: 1200, max: 1800 }).valid, true);
  assert.equal(validateWordCountTarget({ min: 1800, max: 2500 }).valid, true);
});

test('validateWordCountTarget: a custom range is valid', () => {
  const result = validateWordCountTarget({ min: 1500, max: 3000 });
  assert.equal(result.valid, true);
  assert.deepEqual(result.value, { min: 1500, max: 3000 });
});

test('validateWordCountTarget: custom max exactly 4,000 is valid (the absolute limit itself)', () => {
  assert.equal(validateWordCountTarget({ min: 800, max: 4000 }).valid, true);
  assert.equal(validateWordCountTarget({ min: 4000, max: 4000 }).valid, false); // rejected for min===max, not for the 4000 itself
  assert.equal(validateWordCountTarget({ min: 3999, max: 4000 }).valid, true);
});

test('validateWordCountTarget: custom max above 4,000 is rejected — the hard limit, no exceptions', () => {
  const result = validateWordCountTarget({ min: 1000, max: 4500 });
  assert.equal(result.valid, false);
  assert.match(result.error, /cannot exceed 4000/);
});

test('validateWordCountTarget: max above 4000 rejected even when min is also above (4000 -> 4500 from the task spec)', () => {
  assert.equal(validateWordCountTarget({ min: 4000, max: 4500 }).valid, false);
});

test('validateWordCountTarget: min greater than max is rejected', () => {
  const result = validateWordCountTarget({ min: 2000, max: 1000 });
  assert.equal(result.valid, false);
  assert.match(result.error, /minimum cannot be greater/);
});

test('validateWordCountTarget: min equal to max is rejected — a range, not an exact word-count promise', () => {
  const result = validateWordCountTarget({ min: 1500, max: 1500 });
  assert.equal(result.valid, false);
  assert.match(result.error, /must differ/);
});

test('validateWordCountTarget: decimals are rejected', () => {
  assert.equal(validateWordCountTarget({ min: 800.5, max: 1200 }).valid, false);
  assert.equal(validateWordCountTarget({ min: 800, max: 1200.5 }).valid, false);
});

test('validateWordCountTarget: negative or zero values are rejected', () => {
  assert.equal(validateWordCountTarget({ min: -100, max: 1200 }).valid, false);
  assert.equal(validateWordCountTarget({ min: 0, max: 1200 }).valid, false);
  assert.equal(validateWordCountTarget({ min: 800, max: 0 }).valid, false);
});

test('validateWordCountTarget: an unreasonably tiny minimum is rejected', () => {
  const result = validateWordCountTarget({ min: 10, max: 1200 });
  assert.equal(result.valid, false);
  assert.match(result.error, /at least 100/);
});

test('validateWordCountTarget: malformed input (not an object, missing fields, wrong types) is rejected, never crashes', () => {
  assert.equal(validateWordCountTarget(null).valid, false);
  assert.equal(validateWordCountTarget(undefined).valid, false);
  assert.equal(validateWordCountTarget('1000-1200').valid, false);
  assert.equal(validateWordCountTarget([800, 1200]).valid, false);
  assert.equal(validateWordCountTarget({ min: '800', max: 1200 }).valid, false);
  assert.equal(validateWordCountTarget({}).valid, false);
});

// ---- computeCeiling() ----

test('computeCeiling: reproduces the exact pre-feature default ceiling (1200 -> 1400)', () => {
  assert.equal(computeCeiling(1200), 1400);
});

test('computeCeiling: caps at the absolute 4,000-word limit even for a max near it', () => {
  assert.equal(computeCeiling(3900), 4000); // 3900 + 200 = 4100, capped
  assert.equal(computeCeiling(4000), 4000); // 4000 + 200 = 4200, capped
});

test('computeCeiling: a mid-range max gets the full +200 buffer, uncapped', () => {
  assert.equal(computeCeiling(1800), 2000);
  assert.equal(computeCeiling(2500), 2700);
});

// ---- resolveWordCountTarget() — backward compatibility is the whole point
// of this function: absent/invalid input must degrade to null, never a
// guessed or corrupted range ----

test('resolveWordCountTarget: null/undefined input resolves to null — callers fall back to their own existing default', () => {
  assert.equal(resolveWordCountTarget(null), null);
  assert.equal(resolveWordCountTarget(undefined), null);
});

test('resolveWordCountTarget: a valid stored target resolves to { min, max, ceiling }', () => {
  const resolved = resolveWordCountTarget({ min: 1800, max: 2500 });
  assert.deepEqual(resolved, { min: 1800, max: 2500, ceiling: 2700 });
});

test('resolveWordCountTarget: an invalid/corrupted stored value degrades to null rather than throwing', () => {
  assert.equal(resolveWordCountTarget({ min: 5000, max: 6000 }), null); // over the absolute limit
  assert.equal(resolveWordCountTarget({ min: 'not-a-number', max: 1200 }), null);
  assert.equal(resolveWordCountTarget('garbage'), null);
});

test('ABSOLUTE_MAX_WORDS is exactly 4000, matching the product requirement', () => {
  assert.equal(ABSOLUTE_MAX_WORDS, 4000);
});
