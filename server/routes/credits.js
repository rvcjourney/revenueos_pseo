import { supabase } from '../lib/supabase.js';
import { createRouter } from '../lib/asyncHandler.js';
import { getSettings, clearSettingsCache, getAccount, getHistory, grantCredits, isCreditAdmin } from '../billing/creditService.js';
import { pageComponents, creditsForComponents, MAX_BILLED_IMAGES, DEFAULT_COMPONENT_CREDITS, MIN_BILLED_STATS } from '../billing/creditRules.js';
import { validateContentPreferences } from '../pseo/contentPreferences.js';

// Credit API for the PSEO Agent UI. Only what the credit engine supports:
//   GET  /api/credits/me                   balance + whether the user is a credit admin
//   GET  /api/credits/history              the user's own credit history
//   POST /api/credits/estimate             credits per page for given settings (or a project's saved ones)
//   GET  /api/credits/admin/settings       credit values (admin)
//   PUT  /api/credits/admin/settings       change credit values (admin)
//   GET  /api/credits/admin/accounts       every account with its balance (admin)
//   POST /api/credits/admin/grant          give or remove credits for a user (admin)
// Mounted behind requireAuth. Admin = server-side email list (creditService.js).

const router = createRouter();

function requireCreditAdmin(req, res, next) {
  if (!isCreditAdmin(req.user)) return res.status(403).json({ error: 'Only credit admins can do this.' });
  next();
}

router.get('/me', async (req, res) => {
  const [settings, account] = await Promise.all([getSettings(), getAccount(req.user.id)]);
  res.json({ ...account, mode: settings.mode, isCreditAdmin: isCreditAdmin(req.user) });
});

router.get('/history', async (req, res) => {
  const rows = await getHistory(req.user.id, { limit: 200 });
  const entryIds = [...new Set(rows.map((r) => r.entryId).filter(Boolean))];
  const keywords = new Map();
  if (entryIds.length) {
    const { data } = await supabase.from('lpb_pseo_entries').select('id, keyword').in('id', entryIds);
    for (const e of data || []) keywords.set(e.id, e.keyword);
  }
  res.json({ history: rows.map((r) => ({ ...r, keyword: r.entryId ? keywords.get(r.entryId) || null : null })) });
});

// Body: { projectId, contentPreferences?, pages? }. contentPreferences (the
// Preferences form's unsaved selection) wins over the project's saved ones.
router.post('/estimate', async (req, res) => {
  const { projectId, contentPreferences, pages } = req.body || {};
  if (!projectId) return res.status(400).json({ error: 'projectId is required' });
  // ai_provider: data-backed stats are only priced when they can run (OpenAI).
  const { data: project, error } = await supabase.from('lpb_projects').select('id, user_id, content_preferences, ai_provider').eq('id', projectId).maybeSingle();
  if (error || !project || project.user_id !== req.user.id) return res.status(404).json({ error: 'project not found' });
  let prefsProject = project;
  if (contentPreferences !== undefined) {
    const v = validateContentPreferences(contentPreferences);
    if (!v.valid) return res.status(400).json({ error: `contentPreferences: ${v.error}` });
    prefsProject = { ...project, content_preferences: v.value };
  }
  const settings = await getSettings();
  const { total, breakdown } = creditsForComponents(pageComponents(prefsProject), settings.componentCredits);
  const count = Number.isInteger(pages) && pages > 0 ? pages : 1;
  const account = await getAccount(req.user.id);
  res.json({
    perPage: total,
    breakdown,
    pages: count,
    total: total * count,
    available: account.available,
    isInternal: account.isInternal,
    mode: settings.mode,
    maxBilledImages: MAX_BILLED_IMAGES,
    minBilledStats: MIN_BILLED_STATS,
    componentCredits: settings.componentCredits,
  });
});

router.get('/admin/settings', requireCreditAdmin, async (req, res) => {
  const s = await getSettings({ fresh: true });
  res.json({ componentCredits: s.componentCredits, sectionRewriteCredits: s.sectionRewriteCredits, mode: s.mode });
});

// Every credit component the rules know about — taken from the defaults so a
// new component (e.g. 'stats') can't make saving admin settings fail.
const COMPONENT_KEYS = Object.keys(DEFAULT_COMPONENT_CREDITS);
router.put('/admin/settings', requireCreditAdmin, async (req, res) => {
  const { componentCredits, sectionRewriteCredits } = req.body || {};
  const next = {};
  for (const k of COMPONENT_KEYS) {
    const v = componentCredits?.[k];
    if (!Number.isInteger(v) || v < 0 || v > 1000) return res.status(400).json({ error: `${k} must be a whole number from 0 to 1000` });
    next[k] = v;
  }
  if (!Number.isInteger(sectionRewriteCredits) || sectionRewriteCredits < 0 || sectionRewriteCredits > 1000) {
    return res.status(400).json({ error: 'Section rewrite must be a whole number from 0 to 1000' });
  }
  const { error } = await supabase
    .from('lpb_credit_settings')
    .update({ component_credits: next, section_rewrite_credits: sectionRewriteCredits, updated_at: new Date().toISOString(), updated_by: req.user.id })
    .eq('id', 1);
  if (error) return res.status(500).json({ error: error.message });
  clearSettingsCache();
  console.log(`[credits] settings changed by ${req.user.email}: ${JSON.stringify(next)} sectionRewrite=${sectionRewriteCredits}`);
  res.json({ componentCredits: next, sectionRewriteCredits });
});

router.get('/admin/accounts', requireCreditAdmin, async (req, res) => {
  const { data: accounts, error } = await supabase.from('lpb_credit_accounts').select('user_id, balance, reserved, is_internal').order('updated_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  const emails = new Map();
  const { data: users } = await supabase.auth.admin.listUsers({ perPage: 1000 });
  for (const u of users?.users || []) emails.set(u.id, u.email);
  res.json({
    accounts: accounts.map((a) => ({ userId: a.user_id, email: emails.get(a.user_id) || null, balance: a.balance, reserved: a.reserved, available: a.balance - a.reserved, isInternal: a.is_internal })),
  });
});

// Body: { userId, credits (negative removes), reason }.
router.post('/admin/grant', requireCreditAdmin, async (req, res) => {
  const { userId, credits, reason } = req.body || {};
  const amount = Number(credits);
  const result = await grantCredits({ userId, credits: Number.isInteger(amount) ? amount : NaN, kind: 'grant', reason, actorId: req.user.id });
  if (!result.ok) {
    const messages = {
      missing_user: 'Choose a user.',
      invalid_credits: 'Enter a whole number of credits other than 0.',
      missing_reason: 'Add a reason. It is saved in the credit history.',
      would_go_negative: `This would take the balance below zero (available: ${result.available}).`,
    };
    return res.status(400).json({ error: messages[result.reason] || 'Could not change credits.' });
  }
  console.log(`[credits] ${amount > 0 ? 'gave' : 'removed'} ${Math.abs(amount)} credit(s) for ${userId} by ${req.user.email}: ${reason}`);
  res.json({ ok: true, balance: result.balance });
});

export default router;
