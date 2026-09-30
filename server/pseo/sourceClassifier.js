// "References & industry sources" — deterministic source classification,
// ranking and rendering helpers. Ported from MOTM_GEO (research_agent.py
// CITABLE_DOMAINS/CITABLE_SUFFIXES/classify_source, config/linking_policy.py
// COMPETITOR_BLOCKLIST/MAX_REFERENCES, article_shared.py select_top_references
// and _render_references_section). No AI calls: only allowlisted neutral
// domains (government, research, industry bodies/press, standards) can ever
// become a reference, so an AI-invented or competitor URL can never appear.

const LOG = '[pseo:references]';

export const MAX_REFERENCES = 4;

export const CITABLE_DOMAINS = {
  // Standards / certification bodies
  'iso.org': 'standards',
  'astm.org': 'standards',
  'asme.org': 'standards',
  'nist.gov': 'standards',
  'bis.gov.in': 'gov',
  // Government / government-backed trade bodies
  'rbi.org.in': 'gov',
  'ibef.org': 'gov',
  'india.gov.in': 'gov',
  'msme.gov.in': 'gov',
  'dpiit.gov.in': 'gov',
  'commerce.gov.in': 'gov',
  // Research / analyst / multilateral bodies
  'worldbank.org': 'research',
  'who.int': 'research',
  'ilo.org': 'research',
  'un.org': 'research',
  'wto.org': 'research',
  'imf.org': 'research',
  'oecd.org': 'research',
  'mckinsey.com': 'research',
  'gartner.com': 'research',
  'statista.com': 'research',
  // Industry associations
  'cii.in': 'industry',
  'ficci.in': 'industry',
  'assocham.org': 'industry',
  'siam.in': 'industry',
  // Neutral business press
  'reuters.com': 'industry',
  'bloomberg.com': 'industry',
  'economictimes.indiatimes.com': 'industry',
  'livemint.com': 'industry',
  'business-standard.com': 'industry',
  'forbes.com': 'industry',
  'ft.com': 'industry',
  'thehindubusinessline.com': 'industry',
  'hindustantimes.com': 'industry',
};

// Checked in order; the first matching suffix wins.
export const CITABLE_SUFFIXES = [
  ['.gov.in', 'gov'],
  ['.nic.in', 'gov'],
  ['.gov', 'gov'],
  ['.ac.in', 'research'],
  ['.edu', 'research'],
  ['.int', 'research'],
];

// Never cited, even if a future allowlist change would otherwise match.
export const COMPETITOR_BLOCKLIST = ['salesroads.com', 'weidert.com', 'thomasnet.com', 'martal.ca', 'belkins.io', 'leadforensics.com'];

export const REFERENCE_TYPE_LABELS = { gov: 'Gov', research: 'Research', industry: 'Industry', standards: 'Standards' };

// Authority tie-breaker (lower = kept first): gov/IBEF > analyst research >
// industry bodies/press > standards bodies.
const REFERENCE_TYPE_PRIORITY = { gov: 0, research: 1, industry: 2, standards: 3 };

// Fixed neutral-evidence search templates (MOTM_GEO derived these with an AI
// call; fixed templates keep this free and repeatable). Aimed at government,
// analyst and industry-body sources, never at vendor listings.
export function referenceSearchQueries(keyword) {
  const k = String(keyword || '').trim();
  if (!k) return [];
  return [`${k} India statistics report`, `${k} India government industry report`];
}

// Normalized https URL + bare lowercase host (no "www."), or null for anything
// that isn't a safe, absolute https URL.
export function parseReferenceUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return null;
  let parsed;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  if (!host.includes('.') || /^[\d.]+$/.test(host) || host.startsWith('[')) return null;
  parsed.hash = '';
  for (const key of [...parsed.searchParams.keys()]) {
    if (/^(utm_|gclid$|fbclid$|srsltid$)/i.test(key)) parsed.searchParams.delete(key);
  }
  return { url: parsed.toString(), domain: host.startsWith('www.') ? host.slice(4) : host };
}

export function extractDomain(url) {
  return parseReferenceUrl(url)?.domain || null;
}

function matchesDomain(domain, listed) {
  return domain === listed || domain.endsWith(`.${listed}`);
}

// { classification: 'CITABLE' | 'COMPETITOR' | 'OTHER' | 'INVALID', type }
export function classifySource(url) {
  const domain = extractDomain(url);
  if (!domain) return { classification: 'INVALID', type: null, domain: null };
  if (COMPETITOR_BLOCKLIST.some((b) => matchesDomain(domain, b))) return { classification: 'COMPETITOR', type: null, domain };
  const exact = Object.entries(CITABLE_DOMAINS).find(([d]) => matchesDomain(domain, d));
  if (exact) return { classification: 'CITABLE', type: exact[1], domain };
  const suffix = CITABLE_SUFFIXES.find(([s]) => domain.endsWith(s));
  if (suffix) return { classification: 'CITABLE', type: suffix[1], domain };
  return { classification: 'OTHER', type: null, domain };
}

function dedupeKey(url) {
  const u = new URL(url);
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  return `${host}${u.pathname.replace(/\/+$/, '') || '/'}${u.search}`;
}

// Turns raw search results ({ title, link|url }) into unique, citable
// { title, url, type } references. Invalid and non-citable entries are dropped
// and logged — never thrown.
export function buildCitableSources(results, { logTag = LOG } = {}) {
  const seen = new Set();
  const out = [];
  for (const r of Array.isArray(results) ? results : []) {
    const rawUrl = r?.link ?? r?.url;
    const title = typeof r?.title === 'string' ? r.title.replace(/\s+/g, ' ').trim() : '';
    const parsed = parseReferenceUrl(rawUrl);
    if (!parsed) {
      if (rawUrl) console.warn(`${logTag} dropped invalid reference URL: ${String(rawUrl).slice(0, 200)}`);
      continue;
    }
    const { classification, type } = classifySource(parsed.url);
    if (classification !== 'CITABLE') continue;
    if (!title) {
      console.warn(`${logTag} dropped reference with no title: ${parsed.url}`);
      continue;
    }
    const key = dedupeKey(parsed.url);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ title, url: parsed.url, type });
  }
  return out;
}

const STOPWORDS = new Set([
  'a', 'an', 'the', 'of', 'for', 'in', 'on', 'and', 'or', 'to', 'is', 'are', 'was', 'were', 'how', 'does', 'do', 'what', 'why',
  'who', 'which', 'with', 'at', 'by', 'from', 'as', 'it', 'this', 'that', 'your', 'you', 'i', 'be', 'can', 'will',
]);

function meaningfulWords(text) {
  return new Set((String(text || '').toLowerCase().match(/[a-z0-9]+/g) || []).filter((w) => w.length > 2 && !STOPWORDS.has(w)));
}

function relevanceScore(title, keyword) {
  const k = meaningfulWords(keyword);
  let n = 0;
  for (const w of meaningfulWords(title)) if (k.has(w)) n++;
  return n;
}

// Topical relevance to the keyword first, source authority second, original
// order last (stable) — then capped.
export function selectTopReferences(sources, max = MAX_REFERENCES, keyword = '') {
  return (Array.isArray(sources) ? sources : [])
    .map((s, i) => ({ s, i, rel: relevanceScore(s.title, keyword), pri: REFERENCE_TYPE_PRIORITY[s.type] ?? 99 }))
    .sort((a, b) => b.rel - a.rel || a.pri - b.pri || a.i - b.i)
    .slice(0, Math.max(0, max))
    .map(({ s }) => s);
}

// Re-validates saved references at render time (generated_content is
// editable), so only citable, unique, https sources — at most 4 — ever render,
// in their saved order.
export function sanitizeReferences(references) {
  return buildCitableSources(references).slice(0, MAX_REFERENCES);
}

export function referenceLabel(type) {
  return REFERENCE_TYPE_LABELS[type] || '';
}

// The renderer owns the References section, so an AI-written section with
// one of these headings is never rendered.
const REFERENCES_HEADING_RE = /^(references?|sources?|citations?|references\s*(&|&amp;|and)\s*(industry\s+)?sources?|industry\s+sources?|sources\s*(&|&amp;|and)\s*references?)\s*:?$/i;

export function isReferencesHeading(heading) {
  return REFERENCES_HEADING_RE.test(String(heading || '').replace(/\s+/g, ' ').trim());
}

export const REFERENCES_HEADING = 'References & industry sources';
