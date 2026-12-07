// Preloaded before every test file (see the "test" script in package.json).
//
// Many modules read process.env at import time (env.js exits on missing vars,
// lib/supabase.js builds its client immediately), so tests need a complete
// environment before anything is imported.
//
// These values are deliberately fake and are set unconditionally, so a real
// server/.env on a developer's machine can never leak into a test run:
// dotenv never overrides a variable that is already set. Every URL points at
// 127.0.0.1:9 (the "discard" port), so an unmocked network call fails fast
// with a connection error instead of reaching a real service.
const FAKE_URL = 'http://127.0.0.1:9';

Object.assign(process.env, {
  NODE_ENV: 'test',
  SUPABASE_URL: FAKE_URL,
  SUPABASE_KEY: 'test-supabase-key',
  ANTHROPIC_API_KEY: 'test-anthropic-key',
  OPENAI_API_KEY: 'test-openai-key',
  GEMINI_API_KEY: 'test-gemini-key',
  SERPAPI_API_KEY: 'test-serpapi-key',
  RESEND_API_KEY: 'test-resend-key',
  GITHUB_TOKEN: 'test-github-token',
  GITHUB_ORG: 'test-org',
  DEPLOY_PROVIDER: 'vps_service',
  DEPLOY_SERVICE_URL: FAKE_URL,
  DEPLOY_SERVICE_TOKEN: 'test-deploy-token',
  // 32 bytes of hex; only ever used to encrypt fake credentials in tests.
  CREDENTIALS_ENCRYPTION_KEY: '0'.repeat(64),
  LPB_EMBED_SHARED_SECRET: 'test-embed-secret',
  // Credit tests exercise the real credit logic; creditService.test.js covers 'false'.
  CREDITS_ENABLED: 'true',
  // Background jobs must never start from a test.
  PSEO_SCHEDULER_ENABLED: 'false',
  DOMAIN_VERIFY_ENABLED: 'false',
});

// Optional settings that change behaviour: cleared so results don't depend on
// the shell the tests were launched from. Tests that need one set it locally.
for (const key of ['MCP_BRIDGE_URL', 'MCP_BRIDGE_TOKEN', 'AI_PROVIDER', 'OPENAI_MODEL', 'ANTHROPIC_MODEL', 'PSEO_STATS_ENABLED', 'PSEO_RESEARCH_FIXTURE']) {
  delete process.env[key];
}
