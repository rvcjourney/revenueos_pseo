import rateLimit from 'express-rate-limit';
import { supabase } from '../lib/supabase.js';
import { logger } from '../lib/logger.js';

// QuickSEO's own public marketing-homepage "Contact us" form
// (src/pages/Contact.jsx) — a visitor who hasn't signed up yet leaving
// their details so the team can follow up, since there's no real self-serve
// billing/signup flow yet (the Pricing section's own honesty note). Public
// — no requireAuth, mounted ahead of that gate in index.js, same convention
// as GET /api/domains/ask. Unlike routes/leads.js (a DIFFERENT, existing
// mechanism: a generated site's own contact form, emailed via Resend to
// that project's lead_email), this has no project to key off — it's a lead
// about QuickSEO itself, stored in its own table (lpb_pseo_contact_requests,
// supabase/schema.sql) for the team to review directly, not emailed.
export const contactRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many submissions from this address — please try again later' },
});

export async function handleContactRequest(req, res) {
  const { name, email, company, message } = req.body || {};

  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Name is required' });
  }
  if (!email || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return res.status(400).json({ error: 'A valid email is required' });
  }

  const { error } = await supabase.from('lpb_pseo_contact_requests').insert({
    name: name.trim().slice(0, 200),
    email: email.trim().slice(0, 200),
    company: typeof company === 'string' && company.trim() ? company.trim().slice(0, 200) : null,
    message: typeof message === 'string' && message.trim() ? message.trim().slice(0, 2000) : null,
  });

  if (error) {
    logger.error(`[contact] insert failed: ${error.message}`);
    return res.status(500).json({ error: 'Could not submit this request — please try again' });
  }

  res.json({ ok: true });
}
