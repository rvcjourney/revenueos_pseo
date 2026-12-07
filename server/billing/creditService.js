import { supabase as defaultClient } from '../lib/supabase.js';
import { DEFAULT_COMPONENT_CREDITS, DEFAULT_SECTION_REWRITE_CREDITS } from './creditRules.js';

// Credit accounting — every call goes through the locked database functions
// in supabase/migrations (pseo_credit_reserve / pseo_credit_use / pseo_credit_return /
// pseo_credit_grant / pseo_credit_sweep_expired), so two jobs can never spend the
// same credits and a retried call never charges twice.
//
// Safety: credits must never break page generation by accident.
//  - mode 'off', or the credit tables not created yet → everything is a
//    no-op ({ ok: true, skipped: true }).
//  - mode 'shadow' → usage is recorded, nothing is ever refused, and a
//    database error is logged and ignored.
//  - mode 'enforce' → customers without enough credits are refused;
//    internal (company) accounts never are.
// `client` is injectable for tests; production uses the shared service-role
// Supabase client.

const LOG = '[credits]';
const SETTINGS_TTL_MS = 60 * 1000;
let settingsCache = null;

const FALLBACK_SETTINGS = {
  componentCredits: DEFAULT_COMPONENT_CREDITS,
  sectionRewriteCredits: DEFAULT_SECTION_REWRITE_CREDITS,
  rupeesPerCredit: 10,
  mode: 'off',
  holdMinutes: 90,
};

export function clearSettingsCache() {
  settingsCache = null;
}

// Master switch in server/.env: CREDITS_ENABLED=true turns the credit system
// on; anything else (false, or not set) keeps it off whatever the database
// says. When on, pseo_credit_settings.mode picks 'shadow' or 'enforce'.
export function creditsEnabledByEnv() {
  return String(process.env.CREDITS_ENABLED || '').trim().toLowerCase() === 'true';
}

export async function getSettings({ client = defaultClient, fresh = false } = {}) {
  if (!creditsEnabledByEnv()) return FALLBACK_SETTINGS; // mode 'off'
  if (!fresh && settingsCache && Date.now() - settingsCache.at < SETTINGS_TTL_MS) return settingsCache.value;
  const { data, error } = await client.from('pseo_credit_settings').select('*').eq('id', 1).maybeSingle();
  if (error || !data) {
    // Credit tables not created yet (supabase/migrations not run) — credits off.
    if (error) console.warn(`${LOG} settings unavailable — credits are off: ${error.message}`);
    settingsCache = { at: Date.now(), value: FALLBACK_SETTINGS };
    return FALLBACK_SETTINGS;
  }
  const value = {
    componentCredits: { ...DEFAULT_COMPONENT_CREDITS, ...(data.component_credits || {}) },
    sectionRewriteCredits: data.section_rewrite_credits ?? DEFAULT_SECTION_REWRITE_CREDITS,
    rupeesPerCredit: Number(data.rupees_per_credit) || 10,
    mode: data.mode || 'off',
    holdMinutes: data.hold_minutes || 90,
  };
  settingsCache = { at: Date.now(), value };
  return value;
}

// Admins manage credit rules, packs and give credits. Server-side list only.
export function adminEmails() {
  return String(process.env.CREDIT_ADMIN_EMAILS || 'govinda@motm.tech')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isCreditAdmin(user) {
  const email = String(user?.email || '').toLowerCase();
  return Boolean(email) && adminEmails().includes(email);
}

export async function getAccount(userId, { client = defaultClient } = {}) {
  const { data, error } = await client.from('pseo_credit_accounts').select('balance, reserved, is_internal').eq('user_id', userId).maybeSingle();
  if (error) throw new Error(`could not load credit account: ${error.message}`);
  const balance = data?.balance ?? 0;
  const reserved = data?.reserved ?? 0;
  return { balance, reserved, available: balance - reserved, isInternal: Boolean(data?.is_internal) };
}

// Hold credits for one operation. `key` must be unique per attempt (e.g.
// `page:<entryId>:<runId>`) so a retried request reuses the same hold.
// Returns { ok, reservationId?, wouldBlock?, skipped?, reason?, available?, needed? }.
export async function reserveCredits({ userId, credits, key, operation, entryId = null, projectId = null, breakdown = null }, { client = defaultClient } = {}) {
  const settings = await getSettings({ client });
  if (settings.mode === 'off' || !userId) return { ok: true, skipped: true };
  const { data, error } = await client.rpc('pseo_credit_reserve', {
    p_user: userId,
    p_credits: credits,
    p_key: key,
    p_operation: operation,
    p_entry: entryId,
    p_project: projectId,
    p_breakdown: breakdown,
  });
  if (error) {
    console.error(`${LOG} reserve failed (${settings.mode}) — key=${key}: ${error.message}`);
    if (settings.mode === 'enforce') return { ok: false, reason: 'credit_service_unavailable' };
    return { ok: true, skipped: true, error: error.message };
  }
  if (!data?.ok) return { ok: false, reason: data?.reason || 'refused', available: data?.available, needed: data?.needed ?? credits };
  if (data.would_block) console.log(`${LOG} shadow — would have blocked: user=${userId} needed=${credits} available=${data.available} key=${key}`);
  return { ok: true, reservationId: data.reservation_id, wouldBlock: Boolean(data.would_block), duplicate: Boolean(data.duplicate) };
}

// Charge a hold. `finalCredits` may be lower than what was held (e.g. an
// image that failed is not charged). Never throws: an unsettled hold is
// released by the sweeper.
export async function useCredits(hold, { finalCredits = null, breakdown = null } = {}, { client = defaultClient } = {}) {
  if (!hold?.reservationId) return { ok: true, skipped: true };
  const { data, error } = await client.rpc('pseo_credit_use', { p_reservation: hold.reservationId, p_final_credits: finalCredits, p_breakdown: breakdown });
  if (error) {
    console.error(`${LOG} use failed — reservation=${hold.reservationId}: ${error.message}`);
    return { ok: false, error: error.message };
  }
  return { ok: Boolean(data?.ok), credits: data?.credits, balance: data?.balance };
}

// Release a hold without charging. Never throws.
export async function returnCredits(hold, reason, { client = defaultClient } = {}) {
  if (!hold?.reservationId) return { ok: true, skipped: true };
  const { data, error } = await client.rpc('pseo_credit_return', { p_reservation: hold.reservationId, p_reason: reason || null });
  if (error) {
    console.error(`${LOG} return failed — reservation=${hold.reservationId}: ${error.message}`);
    return { ok: false, error: error.message };
  }
  return { ok: Boolean(data?.ok), credits: data?.credits };
}

// Purchases and admin "give credits" (negative credits remove).
export async function grantCredits({ userId, credits, kind = 'grant', reason, key = null, actorId = null, packId = null }, { client = defaultClient } = {}) {
  if (!userId) return { ok: false, reason: 'missing_user' };
  if (!Number.isInteger(credits) || credits === 0) return { ok: false, reason: 'invalid_credits' };
  if (!String(reason || '').trim()) return { ok: false, reason: 'missing_reason' };
  const { data, error } = await client.rpc('pseo_credit_grant', {
    p_user: userId,
    p_credits: credits,
    p_kind: kind,
    p_reason: String(reason).trim(),
    p_key: key,
    p_actor: actorId,
    p_pack: packId,
  });
  if (error) return { ok: false, reason: 'credit_service_unavailable', error: error.message };
  return { ok: Boolean(data?.ok), reason: data?.reason, balance: data?.balance, duplicate: Boolean(data?.duplicate), available: data?.available };
}

// Credit history for one user: every balance change (ledger) plus returned
// holds ("credits returned — page failed"), newest first.
export async function getHistory(userId, { limit = 100, client = defaultClient } = {}) {
  const [ledger, returned] = await Promise.all([
    client.from('pseo_credit_ledger').select('id, kind, credits, balance_after, entry_id, project_id, reason, breakdown, created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(limit),
    client.from('pseo_credit_reservations').select('id, credits, entry_id, project_id, return_reason, settled_at').eq('user_id', userId).eq('status', 'returned').order('settled_at', { ascending: false }).limit(limit),
  ]);
  if (ledger.error) throw new Error(`could not load credit history: ${ledger.error.message}`);
  const rows = (ledger.data || []).map((l) => ({ type: l.kind === 'debit' ? 'used' : l.credits > 0 ? (l.kind === 'purchase' ? 'bought' : 'added') : 'removed', credits: l.credits, balanceAfter: l.balance_after, entryId: l.entry_id, projectId: l.project_id, reason: l.reason, breakdown: l.breakdown, at: l.created_at }));
  for (const r of returned.data || []) rows.push({ type: 'returned', credits: r.credits, balanceAfter: null, entryId: r.entry_id, projectId: r.project_id, reason: r.return_reason, breakdown: null, at: r.settled_at });
  return rows.sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, limit);
}

// Releases holds left open by a crash/restart. Returns how many.
export async function sweepExpiredHolds({ client = defaultClient } = {}) {
  const settings = await getSettings({ client });
  if (settings.mode === 'off') return 0;
  const { data, error } = await client.rpc('pseo_credit_sweep_expired');
  if (error) {
    console.error(`${LOG} sweep failed: ${error.message}`);
    return 0;
  }
  if (data) console.log(`${LOG} released ${data} expired hold(s)`);
  return data || 0;
}
