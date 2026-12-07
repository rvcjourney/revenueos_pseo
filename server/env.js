import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Load server/.env explicitly (by absolute path) so it works regardless of
// the process's current working directory, not just when run via
// `npm run dev --prefix server`.
dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '.env') });

// Only the database is required to start. Every other key belongs to a
// feature the user chooses (AI provider and model, publishing method,
// research), so it is checked when that feature runs, which then fails with a
// clear message. Missing optional keys are listed once at startup.
const REQUIRED_ENV_VARS = ['SUPABASE_URL', 'SUPABASE_KEY'];

const missing = REQUIRED_ENV_VARS.filter((key) => !process.env[key]);
if (missing.length) {
  console.error(
    `Missing required environment variable(s): ${missing.join(', ')}\n` +
      'Copy server/.env.example to server/.env and fill them in.'
  );
  process.exit(1);
}

const OPTIONAL_FEATURES = [
  { keys: ['OPENAI_API_KEY'], feature: 'OpenAI models' },
  { keys: ['ANTHROPIC_API_KEY'], feature: 'Claude models' },
  { keys: ['SERPAPI_API_KEY'], feature: 'competitor research (SerpAPI)' },
  { keys: ['GEMINI_API_KEY'], feature: 'page images (Gemini)' },
  { keys: ['GITHUB_TOKEN', 'GITHUB_ORG'], feature: 'managed GitHub repos' },
  { keys: ['DEPLOY_SERVICE_URL', 'DEPLOY_SERVICE_TOKEN'], feature: 'VPS deploy service' },
  { keys: ['CREDENTIALS_ENCRYPTION_KEY'], feature: 'saving publish connections' },
  { keys: ['RESEND_API_KEY'], feature: 'lead and contact emails' },
];

const unavailable = OPTIONAL_FEATURES.filter(({ keys }) => keys.some((k) => !process.env[k]));
if (unavailable.length) {
  console.warn(
    'Optional features not configured (they fail with a clear error only when used):\n' +
      unavailable.map(({ keys, feature }) => `  - ${feature}: ${keys.filter((k) => !process.env[k]).join(', ')}`).join('\n')
  );
}
