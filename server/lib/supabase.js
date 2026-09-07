import { createClient } from '@supabase/supabase-js';

// A bare createClient() has no timeout of its own — every call (Auth AND
// data/PostgREST) inherits undici's own default headersTimeout (~300s).
// Confirmed as a real production incident: requireAuth()'s getUser() call
// hung for ~5 minutes waiting on Supabase's Auth API before finally
// resolving to a misleading "invalid or expired token" 401 — the token was
// fine, the outbound fetch itself just never got a response in time.
// AbortController genuinely cancels the in-flight request when it fires
// (not just "stop waiting for it") — the resulting abort error flows into
// @supabase/auth-js's own existing error handling (which already treats any
// fetch failure as a retryable auth error), so nothing downstream needs to
// change to benefit from this; it only bounds how long that path can hang.
// 8s is generous headroom over real Supabase latency (normally well under
// 1s) without still reading as a hang to a user.
const SUPABASE_FETCH_TIMEOUT_MS = 8000;

function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SUPABASE_FETCH_TIMEOUT_MS);
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

export const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY, {
  global: { fetch: fetchWithTimeout },
});
