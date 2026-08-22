import { createClient } from '@supabase/supabase-js';

// Anon-key client, used only for auth (sign up/in/out, session, Google
// OAuth redirect) — never for direct table access. All data access goes
// through the backend API (api.js), which enforces per-user ownership.
// Reuses the SAME Supabase project as the rest of this repo (same
// VITE_SUPABASE_URL/VITE_SUPABASE_ANON_KEY values as client/.env) — no
// second project, no second auth system.
export const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY);
