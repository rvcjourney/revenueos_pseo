import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeUserInput } from './inputAnalyzer.js';

// analyzeUserInput() makes a real streaming Anthropic call for any non-empty
// input — not mocked here, same "the Anthropic SDK call itself isn't
// exercised in this test suite" convention already true for
// plannerAgent.js/pagePlanner.js/contentWriter.js. What IS safe and worth
// pinning down without any network call: the empty-input fallback, which
// must degrade to the SAFER of the two classifications (one page) rather
// than ever blocking or guessing at a decomposition.

test('empty input never calls Claude and falls back to a single problem/solution classification', async () => {
  const result = await analyzeUserInput('');
  assert.equal(result.type, 'problem_solution_question');
  assert.equal(result.components, null);
  assert.equal(result.normalizedInput, '');
});

test('whitespace-only input is treated the same as empty', async () => {
  const result = await analyzeUserInput('   ');
  assert.equal(result.type, 'problem_solution_question');
  assert.equal(result.normalizedInput, '');
});

test('undefined/null input never throws', async () => {
  await assert.doesNotReject(() => analyzeUserInput(undefined));
  await assert.doesNotReject(() => analyzeUserInput(null));
});
