// Manual check, real API call (costs money): runs searchStats() once and
// prints what it kept and dropped. Not a test — the name and folder keep
// `node --test` from picking it up.
//
//   node scripts/try-stats.mjs "<keyword>" [country] [--block=a.com,b.com] [--max-uses=3]
//
// Reads OPENAI_API_KEY (and optional OPENAI_MODEL) from server/.env or the
// environment. Always blocks sourceClassifier's COMPETITOR_BLOCKLIST, plus
// any --block domains.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { searchStats } from '../lib/statsSearch.js';
import { COMPETITOR_BLOCKLIST } from '../pseo/sourceClassifier.js';

dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env') });

const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const [keyword, country] = args.filter((a) => !a.startsWith('--'));
if (!keyword) {
  console.error('Usage: node scripts/try-stats.mjs "<keyword>" [country] [--block=a.com,b.com] [--max-uses=3]');
  process.exit(1);
}

const blockedDomains = [...COMPETITOR_BLOCKLIST, ...(flag('block') ? flag('block').split(',') : [])];
const maxUses = Number(flag('max-uses')) || 3;

const started = Date.now();
const { stats, sources, raw } = await searchStats({ keyword, country, provider: 'openai', blockedDomains, maxUses });

console.log(`\n${stats.length} stat(s) kept, ${raw.dropped.length} dropped — ${raw.usage.searches} search(es), ${sources.length} sources, ${raw.citations.length} citations, ${((Date.now() - started) / 1000).toFixed(1)}s`);
for (const s of stats) {
  console.log(`\n[${s.id}] ${s.value} — ${s.label}`);
  console.log(`     "${s.sentence}"`);
  console.log(`     ${s.sourceTitle || '(no title)'} | ${s.publishedDate || 'no date'}`);
  console.log(`     ${s.sourceUrl}`);
}
if (raw.dropped.length) {
  console.log('\nDropped:');
  for (const d of raw.dropped) console.log(`  - ${d.reason}: ${d.value || '?'} — ${d.sourceUrl || 'no url'}`);
}
if (raw.searchErrors.length) console.log(`\nSearch errors: ${raw.searchErrors.join(', ')}`);
console.log(`\nBlocked domains sent: ${raw.blockedDomains.join(', ')}`);
