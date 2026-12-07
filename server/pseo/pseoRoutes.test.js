import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveExternalProjectName, validatePublishMethod, resolveProjectAiConfig } from './pseoRoutes.js';

// POST /api/pseo/external-projects itself isn't unit-tested here — it needs
// a real (or mocked) Supabase-backed Express request, and this codebase has
// no existing HTTP-route test infrastructure to build on without adding a
// new pattern this file's sibling tests don't use. What IS pulled out and
// tested directly is the one piece of that route's logic with real,
// worth-pinning-down edge-case behavior: the project-name fallback chain
// (never fabricate a name — see CLAUDE.md §14).

test('prefers an explicitly given company name over anything derived from the site', () => {
  const name = deriveExternalProjectName({ companyName: '  Acme Manufacturing  ', snapshotTitle: 'Some Other Title', hostname: 'acme.example' });
  assert.equal(name, 'Acme Manufacturing');
});

test('falls back to the real <title> from the website snapshot when no companyName is given', () => {
  const name = deriveExternalProjectName({ companyName: undefined, snapshotTitle: 'FitScore — AI Resume Analyzer', hostname: 'quantum-lift-labs.lovable.app' });
  assert.equal(name, 'FitScore — AI Resume Analyzer');
});

test('falls back to the bare hostname — a real, verifiable fact — when there is no companyName and no snapshot title', () => {
  const name = deriveExternalProjectName({ companyName: null, snapshotTitle: '', hostname: 'example.com' });
  assert.equal(name, 'example.com');
});

test('never fabricates a name — returns an empty string when nothing real is available', () => {
  const name = deriveExternalProjectName({ companyName: null, snapshotTitle: null, hostname: null });
  assert.equal(name, '');
});

// POST /api/pseo/analyze-and-run used to hardcode a github-only
// SAFE_TARGET_METHODS list here, making it impossible to create a new PSEO
// Agent project with WordPress/Vercel/VPS as the sole publishing method —
// validatePublishMethod() is the fix, now validating against the same
// SUPPORTED_METHODS every other publish-target route already uses.

test('validatePublishMethod accepts every supported method — github is no longer the only option', () => {
  for (const method of ['github', 'wordpress', 'vercel', 'vps']) {
    assert.equal(validatePublishMethod(method), null, `expected "${method}" to be a valid primary publishing method`);
  }
});

test('validatePublishMethod rejects a missing method', () => {
  assert.match(validatePublishMethod(undefined), /publishing method is required/i);
  assert.match(validatePublishMethod(''), /publishing method is required/i);
});

test('validatePublishMethod rejects an unsupported method name', () => {
  assert.match(validatePublishMethod('ftp'), /publishing method is required/i);
});

// resolveProjectAiConfig() — validates+normalizes a request's optional
// aiProvider/aiModel into what gets persisted on a new pseo_projects row
// (POST /external-projects, POST /analyze-and-run). Extracted as a pure
// function, same "no Supabase/network I/O" testing convention as
// deriveExternalProjectName() above.

test('resolveProjectAiConfig: an omitted aiProvider is valid back-compat behavior — persists null/null', () => {
  assert.deepEqual(resolveProjectAiConfig({}), { ok: true, ai_provider: null, ai_model: null });
  assert.deepEqual(resolveProjectAiConfig({ aiProvider: '' }), { ok: true, ai_provider: null, ai_model: null });
  assert.deepEqual(resolveProjectAiConfig(undefined), { ok: true, ai_provider: null, ai_model: null });
});

test('resolveProjectAiConfig: a valid explicit provider+model is persisted as-is', () => {
  const result = resolveProjectAiConfig({ aiProvider: 'openai', aiModel: 'gpt-5.6-sol' });
  assert.deepEqual(result, { ok: true, ai_provider: 'openai', ai_model: 'gpt-5.6-sol' });
});

test('resolveProjectAiConfig: a valid provider with no model persists null for ai_model (falls back to that provider\'s default)', () => {
  const result = resolveProjectAiConfig({ aiProvider: 'claude' });
  assert.deepEqual(result, { ok: true, ai_provider: 'claude', ai_model: null });
});

test('resolveProjectAiConfig: an invalid provider is rejected with a clear error, ok:false', () => {
  const result = resolveProjectAiConfig({ aiProvider: 'gemini' });
  assert.equal(result.ok, false);
  assert.match(result.error, /Unknown AI provider "gemini"/);
});

test('resolveProjectAiConfig: an invalid model for a valid provider is rejected with a clear error, ok:false', () => {
  const result = resolveProjectAiConfig({ aiProvider: 'openai', aiModel: 'gpt-4o' });
  assert.equal(result.ok, false);
  assert.match(result.error, /Unknown model "gpt-4o" for provider "openai"/);
});
