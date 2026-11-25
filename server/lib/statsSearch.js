import OpenAI from 'openai';
import { defaultModelFor, validateProviderModel } from './aiProvider.js';
import { parseReferenceUrl } from '../pseo/sourceClassifier.js';

// Stats research, step 1: one OpenAI Responses API call with the web_search
// tool that returns 3-6 real statistics, each tied to a page the search
// actually returned or cited. Not wired into the pipeline yet. OpenAI only
// (team decision) — the web_search tool has an allow-list filter but no
// block-list, so competitor blocking is done here in code.
//
// Code-side guarantees (never trusted to the model):
//   - a stat whose sourceUrl is not a search source or cited URL is dropped
//   - a stat whose domain is in blockedDomains is dropped
//   - a failed web_search_call is an empty result, never an exception
// API errors (network, 4xx/5xx) still throw — the caller decides.

const LOG = '[pseo:stats]';
const MAX_STATS = 6;

let openai;
function getClient() {
  if (!openai) openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  return openai;
}

// One Responses API request -> the Response. Tests inject a fake instead.
function defaultGenerate(params) {
  return getClient().responses.create(params);
}

function buildInstructions(blocked) {
  const blockRule = blocked.length
    ? `\n\nHARD RULE: never use, open or cite any page on these domains or their subdomains: ${blocked.join(', ')}. A statistic from one of them is invalid.`
    : '';
  return `You are a research assistant finding real, citable statistics for a web page.

Allowed sources ONLY:
- government and official statistics (ministries, statistics offices, regulators, central banks)
- public data bodies (e.g. World Bank, IMF, OECD, UN agencies, Google public data)
- newspapers and general news or business publications
- general informational articles from publishers that do not sell in this industry

Never use companies, agencies, vendors or consultancies that sell products or services in the same industry as the keyword — not their blogs, reports, landing pages or press releases.${blockRule}

Rules:
- Prefer the most recent data (the last 3 years where possible).
- Every statistic must be a specific number (percentage, amount, count, growth rate) that appears on a page your search actually returned.
- "sentence" must be the exact sentence from that page that contains the number, copied word for word. Never paraphrase it.
- "sourceUrl" must be the exact URL of the page the sentence came from.
- Never invent or estimate a number. If fewer than 3 statistics meet these rules, return only those (an empty list is acceptable).

Reply with ONLY this JSON — no prose, no code fences, no citation markers or links inside the JSON:
{"stats":[{"value":"...","label":"...","sentence":"...","sourceUrl":"...","sourceTitle":"...","publishedDate":"YYYY-MM-DD or null"}]}
- "value": the number exactly as written in the sentence (e.g. "38%", "4.5 million", "Rs 1.2 lakh crore")
- "label": what the number measures, in plain English (at most 12 words)`;
}

function buildInput({ keyword, topic, country }) {
  return `Find 3-6 recent, relevant statistics about "${keyword}"${country ? ` in ${country}` : ''}.
Topic: ${topic || keyword}
Country/market: ${country || 'not specified'}`;
}

// Bare lowercase hostnames: "https://www.Foo.com/x" -> "foo.com".
export function normalizeDomains(domains) {
  const out = new Set();
  for (const d of Array.isArray(domains) ? domains : []) {
    const host = String(d || '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0].replace(/^www\./, '');
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) out.add(host);
  }
  return [...out];
}

function isBlocked(domain, blocked) {
  return blocked.some((b) => domain === b || domain.endsWith(`.${b}`));
}

// Same page regardless of www, trailing slash, #hash or utm_* params
// (OpenAI appends utm_source=openai to the URLs it cites).
function urlKey(url) {
  const parsed = parseReferenceUrl(url);
  if (!parsed) return null;
  const u = new URL(parsed.url);
  return `${parsed.domain}${u.pathname.replace(/\/+$/, '') || '/'}${u.search}`;
}

// Tolerates code fences or stray prose around the JSON object.
function parseStatsJson(text) {
  const cleaned = String(text || '').replace(/```(?:json)?/gi, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return Array.isArray(parsed?.stats) ? parsed.stats : null;
  } catch {
    return null;
  }
}

const str = (v) => (typeof v === 'string' ? v.trim() : '');

export async function searchStats({ keyword, topic, country, provider, model, blockedDomains, maxUses = 3, generateImpl } = {}) {
  if (provider && provider !== 'openai') {
    console.log(`${LOG} skipped — provider=${provider} is not supported (OpenAI only)`);
    return { stats: [], sources: [], skipped: 'only-openai-supported' };
  }
  if (!str(keyword)) throw new Error('searchStats: keyword is required');
  if (model) {
    const { valid, error } = validateProviderModel('openai', model);
    if (!valid) throw new Error(error);
  }

  const resolvedModel = model || defaultModelFor('openai');
  const blocked = normalizeDomains(blockedDomains);
  const generate = generateImpl || defaultGenerate;

  const response = await generate({
    model: resolvedModel,
    instructions: buildInstructions(blocked),
    input: buildInput({ keyword: str(keyword), topic: str(topic), country: str(country) }),
    tools: [{ type: 'web_search' }],
    max_tool_calls: maxUses,
    include: ['web_search_call.action.sources'],
  });

  const searchSources = [];
  const searchErrors = [];
  const citations = [];
  let searches = 0;
  let text = '';
  for (const item of response.output || []) {
    if (item.type === 'web_search_call') {
      if (item.status === 'failed') searchErrors.push(item.action?.type || 'search');
      if (item.action?.type === 'search') {
        searches++;
        for (const s of item.action.sources || []) if (s?.url) searchSources.push(s.url);
      } else if (item.action?.type === 'open_page' && item.action.url) {
        searchSources.push(item.action.url);
      }
    } else if (item.type === 'message') {
      for (const part of item.content || []) {
        if (part.type !== 'output_text') continue;
        text += part.text;
        for (const a of part.annotations || []) {
          if (a.type === 'url_citation' && a.url) citations.push({ url: a.url, title: a.title || null });
        }
      }
    }
  }

  // Every URL the search returned or the answer cited, keyed for matching.
  const sourcesByKey = new Map();
  for (const url of [...searchSources, ...citations.map((c) => c.url)]) {
    const key = urlKey(url);
    if (key && !sourcesByKey.has(key)) sourcesByKey.set(key, { url: parseReferenceUrl(url).url, title: null });
  }
  for (const c of citations) {
    const s = sourcesByKey.get(urlKey(c.url));
    if (s && !s.title) s.title = c.title;
  }
  const sources = [...sourcesByKey.values()];

  const proposed = parseStatsJson(text);
  const stats = [];
  const dropped = [];
  for (const s of proposed || []) {
    const candidate = { value: str(s?.value), label: str(s?.label), sentence: str(s?.sentence), sourceUrl: str(s?.sourceUrl) };
    const parsed = parseReferenceUrl(candidate.sourceUrl);
    const source = sourcesByKey.get(urlKey(candidate.sourceUrl));
    let reason = null;
    if (!candidate.value || !candidate.label || !candidate.sentence) reason = 'missing-fields';
    else if (!parsed) reason = 'invalid-url';
    else if (isBlocked(parsed.domain, blocked)) reason = 'blocked-domain';
    else if (!source) reason = 'url-not-in-search-results';
    if (reason) {
      dropped.push({ sourceUrl: candidate.sourceUrl, value: candidate.value, reason });
      continue;
    }
    if (stats.length >= MAX_STATS) break;
    const date = str(s?.publishedDate);
    stats.push({
      id: `s${stats.length + 1}`,
      value: candidate.value,
      label: candidate.label,
      sentence: candidate.sentence,
      sourceUrl: source.url,
      sourceTitle: str(s?.sourceTitle) || source.title || null,
      publishedDate: date && date !== 'null' ? date : null,
    });
  }

  const usage = { inputTokens: response.usage?.input_tokens || 0, outputTokens: response.usage?.output_tokens || 0, searches };
  console.log(
    `${LOG} keyword="${str(keyword)}" model=${resolvedModel} searches=${searches}/${maxUses} sources=${sources.length} citations=${citations.length} ` +
      `searchErrors=${searchErrors.length} proposed=${proposed ? proposed.length : 'unparseable'} kept=${stats.length} dropped=${dropped.length} ` +
      `status=${response.status || 'n/a'} inputTokens=${usage.inputTokens} outputTokens=${usage.outputTokens}`
  );
  for (const d of dropped) console.log(`${LOG} dropped (${d.reason}): ${d.value || '?'} — ${d.sourceUrl || 'no url'}`);

  return { stats, sources, raw: { text, citations, searchErrors, dropped, status: response.status || null, usage, blockedDomains: blocked } };
}
