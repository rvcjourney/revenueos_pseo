import test from 'node:test';
import assert from 'node:assert/strict';
import { dedupeKeywordEntries } from './plannerAgent.js';

// generatePlan() itself makes a real streaming Anthropic call and isn't
// mocked anywhere in this codebase's existing test suite — same "only the
// pure, extractable logic gets a direct test" convention already
// established here (pseoRoutes.test.js's deriveExternalProjectName()
// comment). dedupeKeywordEntries() is the one piece of generatePlan()'s own
// logic with real, worth-pinning-down edge-case behavior: never trust the
// model alone to avoid producing near-duplicate keyword opportunities.

test('keeps every entry when none are near-duplicates', () => {
  const entries = [
    { keyword: 'lead generation for manufacturing in Pune', topic: 'B2B lead gen for Pune manufacturers' },
    { keyword: 'CNC machining cost guide', topic: 'What CNC machining actually costs' },
    { keyword: 'how to grow a business', topic: 'Practical business growth steps' },
  ];
  assert.deepEqual(dedupeKeywordEntries(entries), entries);
});

test('drops a mechanical word-order/suffix variation of an already-kept keyword', () => {
  const entries = [
    { keyword: 'lead generation for manufacturing', topic: 'A' },
    { keyword: 'lead generation for manufacturing services', topic: 'B' },
    { keyword: 'best lead generation for manufacturing', topic: 'C' },
  ];
  const result = dedupeKeywordEntries(entries);
  assert.equal(result.length, 1);
  assert.equal(result[0].keyword, 'lead generation for manufacturing');
});

test('keeps genuinely distinct opportunities that happen to share some words', () => {
  const entries = [
    { keyword: 'lead generation for manufacturing in Pune', topic: 'A' },
    { keyword: 'lead generation for automation companies in Mumbai', topic: 'B' },
    { keyword: 'sales outsourcing for manufacturing in Pune', topic: 'C' },
  ];
  assert.equal(dedupeKeywordEntries(entries).length, 3);
});

test('an exact-keyword repeat is always dropped regardless of the topic field', () => {
  const entries = [
    { keyword: 'how to grow a business', topic: 'Growth tactics' },
    { keyword: 'how to grow a business', topic: 'A completely different topic string' },
  ];
  const result = dedupeKeywordEntries(entries);
  assert.equal(result.length, 1);
});

test('drops an entry whose topic (not keyword) is a near-duplicate of an already-kept topic', () => {
  const entries = [
    { keyword: 'business growth strategies', topic: 'how to grow a small business fast' },
    { keyword: 'scaling a small business', topic: 'how to grow a small business quickly' },
  ];
  const result = dedupeKeywordEntries(entries);
  assert.equal(result.length, 1);
});

test('skips an entry with no keyword rather than crashing', () => {
  const entries = [{ keyword: '', topic: 'x' }, { keyword: 'real keyword', topic: 'y' }];
  const result = dedupeKeywordEntries(entries);
  assert.equal(result.length, 1);
  assert.equal(result[0].keyword, 'real keyword');
});

test('handles an empty/undefined input without throwing', () => {
  assert.deepEqual(dedupeKeywordEntries([]), []);
  assert.deepEqual(dedupeKeywordEntries(undefined), []);
});
