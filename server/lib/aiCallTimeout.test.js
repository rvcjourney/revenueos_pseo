import test from 'node:test';
import assert from 'node:assert/strict';
import { generateText, AI_CALL_TIMEOUT_MS } from './aiProvider.js';

// A request that never answers until it is aborted — like a dead connection
// the SDK keeps retrying. Records the signal it was given.
function hangingRequest(seen) {
  return async (_params, options) => {
    seen.signal = options?.signal;
    return new Promise((_, reject) => {
      options?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('Request was aborted.'), { name: 'AbortError' })));
    });
  };
}

test('the default per-call ceiling is 3 minutes', () => {
  assert.equal(AI_CALL_TIMEOUT_MS, 180_000);
});

test('OpenAI: a call that never answers fails at the deadline with a clear message', async () => {
  const seen = {};
  const openaiClient = { chat: { completions: { create: hangingRequest(seen) } } };
  const started = Date.now();
  await assert.rejects(
    generateText({ prompt: 'hi', maxTokens: 10, provider: 'openai', model: 'gpt-5.6-terra', openaiClient, timeoutMs: 50 }),
    /^Error: OpenAI request failed: timed out after 0s \(including retries\)$/
  );
  assert.ok(Date.now() - started < 2000);
  assert.ok(seen.signal instanceof AbortSignal, 'the SDK request receives the deadline signal');
});

test('Claude: same deadline on the streaming request', async () => {
  const seen = {};
  const anthropicClient = { messages: { stream: hangingRequest(seen) } };
  await assert.rejects(
    generateText({ prompt: 'hi', maxTokens: 10, provider: 'claude', model: 'claude-sonnet-4-6', anthropicClient, timeoutMs: 50 }),
    /Claude request failed: timed out after 0s/
  );
  assert.ok(seen.signal instanceof AbortSignal);
});

test('a normal error before the deadline keeps its own message', async () => {
  const openaiClient = { chat: { completions: { create: async () => { throw new Error('Connection error.'); } } } };
  await assert.rejects(generateText({ prompt: 'hi', maxTokens: 10, provider: 'openai', model: 'gpt-5.6-terra', openaiClient }), /OpenAI request failed: Connection error\.$/);
});

test('a call that answers in time is unaffected', async () => {
  const openaiClient = {
    chat: {
      completions: {
        create: async () => ({
          async *[Symbol.asyncIterator]() {
            yield { choices: [{ delta: { content: 'fine' } }] };
          },
        }),
      },
    },
  };
  assert.equal(await generateText({ prompt: 'hi', maxTokens: 10, provider: 'openai', model: 'gpt-5.6-terra', openaiClient, timeoutMs: 5000 }), 'fine');
});
