/**
 * API for RevenueOS: /api/v1/integrations/revenueos
 *
 * Protected by the X-RevenueOS-Key header, not a login. client_reference (the RevenueOS project)
 * decides which account's pSEO data is used. Mounted ahead of the normal requireAuth gate
 * (server/index.js) because the caller is the RevenueOS platform, not a signed-in user.
 *
 * Accounts are handled the same way the Landing Page tool's integration does it: the platform
 * sends the project's OWN email + password, we ensure a Supabase auth user for it (create on
 * first use, or link an existing one — auth.users is shared across this project's tools, so this
 * is usually the SAME user the Landing Page account already uses), and record the
 * client_reference -> user_id link in pseo_accounts. Everything the pSEO tool stores is keyed by
 * that user_id, so once linked, reads and writes are naturally scoped.
 *
 * Writes reuse the tool's OWN /api/pseo + /api/pseo/external-projects pipeline unchanged: we mint
 * a real user token (sign in with the project's email+password) and call it over localhost. No
 * duplication of the planner / generation / publish pipeline, and no change to its code.
 */
import crypto from 'crypto';
import express from 'express';
import { createClient } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase.js';

const router = express.Router();

const MIN_KEY_LENGTH = 32;
const PROJECT_KEY = /^[a-zA-Z0-9_-]{1,120}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SELF_URL = `http://127.0.0.1:${process.env.PORT || 3001}`;

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const sha = (v) => crypto.createHash('sha256').update(String(v)).digest();

const text = (v, max, label) => {
  if (v === undefined || v === null) return '';
  if (!['string', 'number'].includes(typeof v)) throw new ApiError(400, `${label} must be text`);
  const s = String(v).replace(/\0/g, '').trim();
  if (s.length > max) throw new ApiError(400, `${label} is too long (max ${max})`);
  return s;
};

const reqRef = (v) => {
  const ref = text(v, 120, 'client_reference');
  if (!PROJECT_KEY.test(ref)) throw new ApiError(400, 'client_reference is required (letters, numbers, _ and - only)');
  return ref;
};

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  if (!(e instanceof ApiError)) console.error('[RevenueOS/pseo]', e);
  res.status(e instanceof ApiError ? e.status : 500).json({ error: e instanceof ApiError ? e.message : 'Internal error' });
});

// --- key auth -------------------------------------------------------------
router.use((req, res, next) => {
  const key = process.env.REVENUEOS_KEY || '';
  if (key.length < MIN_KEY_LENGTH) return res.status(503).json({ error: 'The RevenueOS API is not set up on this server' });
  if (!crypto.timingSafeEqual(sha(req.get('X-RevenueOS-Key') || ''), sha(key))) {
    return res.status(401).json({ error: 'Wrong or missing X-RevenueOS-Key' });
  }
  next();
});

// --- accounts -------------------------------------------------------------

// A throwaway client so signInWithPassword never pollutes the shared service client's state.
async function signIn(email, password) {
  const c = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await c.auth.signInWithPassword({ email, password });
  if (error || !data?.session) return null;
  return { userId: data.user.id, accessToken: data.session.access_token };
}

// Find an existing auth user by email (service_role admin). Paginates, matches case-insensitively.
async function findUserByEmail(email) {
  for (let page = 1; page <= 25; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new ApiError(500, `auth listUsers: ${error.message}`);
    const users = data?.users || [];
    const hit = users.find((u) => (u.email || '').toLowerCase() === email);
    if (hit) return hit;
    if (users.length < 200) break;
  }
  return null;
}

// Ensure the project's account exists and is linked to this client_reference.
async function ensureAccount(ref, email, password) {
  const { data: map } = await supabase
    .from('pseo_accounts')
    .select('user_id, email')
    .eq('client_reference', ref)
    .maybeSingle();
  if (map) return { userId: map.user_id, email: map.email };

  if (!email) throw new ApiError(400, 'No account yet: send email and password to create it');
  if (!EMAIL_RE.test(email)) throw new ApiError(400, 'Enter a valid email');
  if (!password || password.length < 8 || password.length > 200) {
    throw new ApiError(400, 'password must be 8–200 characters');
  }

  let userId = null;
  const signed = await signIn(email, password);
  if (signed) {
    userId = signed.userId;
  } else {
    const existing = await findUserByEmail(email);
    if (existing) throw new ApiError(403, 'An account with this email already exists, and this password does not open it');
    const { data: created, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
    if (error || !created?.user) throw new ApiError(500, `could not create account: ${error?.message || 'unknown error'}`);
    userId = created.user.id;
  }

  const { data: other } = await supabase
    .from('pseo_accounts')
    .select('client_reference')
    .eq('user_id', userId)
    .maybeSingle();
  if (other && other.client_reference !== ref) throw new ApiError(409, 'This account is already linked to another project');

  const { error: upErr } = await supabase
    .from('pseo_accounts')
    .upsert({ client_reference: ref, user_id: userId, email }, { onConflict: 'client_reference' });
  if (upErr) throw new ApiError(500, `link account: ${upErr.message}`);
  return { userId, email };
}

async function resolveAccount(ref) {
  const { data } = await supabase
    .from('pseo_accounts')
    .select('user_id, email')
    .eq('client_reference', ref)
    .maybeSingle();
  if (!data) throw new ApiError(404, 'No account is linked to this client_reference');
  return { userId: data.user_id, email: data.email };
}

// Sign in as the account linked to this ref and return the user token — used by every write below.
async function authForWrite(ref, email, password) {
  const acct = await resolveAccount(ref);
  if (!password) throw new ApiError(400, 'email and password are required');
  const signed = await signIn(email, password);
  if (!signed || signed.userId !== acct.userId) throw new ApiError(403, 'email/password did not authenticate for this account');
  return { acct, signed };
}

async function pseoProjects(userId) {
  const { data, error } = await supabase
    .from('pseo_projects')
    .select('id, company_name, source_url, live_url, github_repo, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw new ApiError(500, `projects: ${error.message}`);
  return data || [];
}

// POST /account — create or link the project's account (idempotent).
router.post('/account', wrap(async (req, res) => {
  const ref = reqRef(req.body?.client_reference);
  const email = text(req.body?.email, 254, 'email').toLowerCase();
  const password = String(req.body?.password || '');
  const acct = await ensureAccount(ref, email, password);
  res.json({ exists: true, email: acct.email, projects: await pseoProjects(acct.userId) });
}));

// GET /account — does this project have a pSEO account / any projects yet?
router.get('/account', wrap(async (req, res) => {
  const ref = reqRef(req.query.client_reference);
  const acct = await resolveAccount(ref);
  res.json({ exists: true, email: acct.email, projects: await pseoProjects(acct.userId) });
}));

// POST /project — create a pSEO project from an existing website URL. Ensures the account on
// first use. Body: client_reference, email, password, websiteUrl, optional companyName,
// optional aiProvider ('openai' | 'claude') + aiModel. The provider decides which API key the
// generation pipeline needs; omitted = the tool's own env default (currently Claude), so the
// platform sends one explicitly to match which key this server actually has set.
router.post('/project', wrap(async (req, res) => {
  const ref = reqRef(req.body?.client_reference);
  const email = text(req.body?.email, 254, 'email').toLowerCase();
  const password = String(req.body?.password || '');
  const websiteUrl = text(req.body?.websiteUrl, 500, 'websiteUrl');
  const companyName = text(req.body?.companyName, 200, 'companyName');
  const aiProvider = text(req.body?.aiProvider, 32, 'aiProvider');
  const aiModel = text(req.body?.aiModel, 100, 'aiModel');
  if (!websiteUrl) throw new ApiError(400, 'websiteUrl is required');
  await ensureAccount(ref, email, password); // first project also provisions the account
  const signed = await signIn(email, password);
  if (!signed) throw new ApiError(403, 'email/password did not authenticate');

  const r = await fetch(`${SELF_URL}/api/pseo/external-projects`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${signed.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      websiteUrl,
      companyName: companyName || undefined,
      aiProvider: aiProvider || undefined,
      aiModel: aiModel || undefined,
    }),
  });
  const payload = await r.json().catch(() => ({ error: 'external-projects did not return JSON' }));
  res.status(r.status).json(payload);
}));

// POST /plan — generate a content plan (keyword entries) for one pSEO project.
// Body: client_reference, email, password, projectId.
router.post('/plan', wrap(async (req, res) => {
  const ref = reqRef(req.body?.client_reference);
  const email = text(req.body?.email, 254, 'email').toLowerCase();
  const password = String(req.body?.password || '');
  const projectId = text(req.body?.projectId, 200, 'projectId');
  if (!projectId) throw new ApiError(400, 'projectId is required');
  const { signed } = await authForWrite(ref, email, password);

  const r = await fetch(`${SELF_URL}/api/pseo/plans`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${signed.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId }),
  });
  const payload = await r.json().catch(() => ({ error: 'plan did not return JSON' }));
  res.status(r.status).json(payload);
}));

// POST /publish — generate + publish one planned entry. The tool enqueues it (202) and the
// entry's generation_status tracks progress. Body: client_reference, email, password, projectId,
// entryId, optional regenerate.
router.post('/publish', wrap(async (req, res) => {
  const ref = reqRef(req.body?.client_reference);
  const email = text(req.body?.email, 254, 'email').toLowerCase();
  const password = String(req.body?.password || '');
  const projectId = text(req.body?.projectId, 200, 'projectId');
  const entryId = text(req.body?.entryId, 200, 'entryId');
  if (!projectId || !entryId) throw new ApiError(400, 'projectId and entryId are required');
  if (!UUID_RE.test(entryId)) throw new ApiError(404, 'No such entry');
  const { signed } = await authForWrite(ref, email, password);

  const r = await fetch(`${SELF_URL}/api/pseo/publish`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${signed.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId, entryId, regenerate: req.body?.regenerate === true }),
  });
  const payload = await r.json().catch(() => ({ error: 'publish did not return JSON' }));
  res.status(r.status).json(payload);
}));

// POST /publish-target/verify — read-only credential check for a publishing
// target, WITHOUT creating or saving anything (proxies /api/pseo/publish-
// targets/verify). Body: client_reference, email, password, method, config,
// token. Lets the platform's "Test connection" button validate before saving.
router.post('/publish-target/verify', wrap(async (req, res) => {
  const ref = reqRef(req.body?.client_reference);
  const email = text(req.body?.email, 254, 'email').toLowerCase();
  const password = String(req.body?.password || '');
  const method = text(req.body?.method, 32, 'method');
  if (!method) throw new ApiError(400, 'method is required');
  const { signed } = await authForWrite(ref, email, password);

  const r = await fetch(`${SELF_URL}/api/pseo/publish-targets/verify`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${signed.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ method, config: req.body?.config || {}, token: req.body?.token }),
  });
  const payload = await r.json().catch(() => ({ error: 'verify did not return JSON' }));
  res.status(r.status).json(payload);
}));

// POST /publish-target — connect (verify + save) a publishing target to an
// existing pSEO project (proxies /api/pseo/publish-targets). Body:
// client_reference, email, password, projectId, method, config, token. Once a
// target verifies, /publish deploys through it instead of returning the
// generated source only.
router.post('/publish-target', wrap(async (req, res) => {
  const ref = reqRef(req.body?.client_reference);
  const email = text(req.body?.email, 254, 'email').toLowerCase();
  const password = String(req.body?.password || '');
  const projectId = text(req.body?.projectId, 200, 'projectId');
  const method = text(req.body?.method, 32, 'method');
  if (!projectId) throw new ApiError(400, 'projectId is required');
  if (!method) throw new ApiError(400, 'method is required');
  const { signed } = await authForWrite(ref, email, password);

  const r = await fetch(`${SELF_URL}/api/pseo/publish-targets`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${signed.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId, method, config: req.body?.config || {}, token: req.body?.token }),
  });
  const payload = await r.json().catch(() => ({ error: 'connect did not return JSON' }));
  res.status(r.status).json(payload);
}));

router.use((req, res) => res.status(404).json({ error: 'Not found' }));

export default router;
