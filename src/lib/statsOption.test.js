import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_FORM, formFromPreferences, buildContentPreferences, statsOptions, optionsWithCredits, statsChargeNote, showStatsOption, STATS_OPTIONS } from './contentPreferences.js';

const AVAILABLE = { stats: { available: true, hidden: false, reason: null } };
const CLAUDE = { stats: { available: false, hidden: false, reason: 'Available with OpenAI only.' } };
const SWITCH_OFF = { stats: { available: false, hidden: true, reason: 'Not enabled on this server.' } };

test('stats option is hidden entirely when the server switch is off; shown (greyed) for Claude', () => {
  assert.equal(showStatsOption(SWITCH_OFF), false);
  assert.equal(showStatsOption(undefined), false, 'no capability info -> hidden');
  assert.equal(showStatsOption(CLAUDE), true);
  assert.equal(showStatsOption(AVAILABLE), true);
});

test('stats option: off by default, restored from saved preferences', () => {
  assert.equal(DEFAULT_FORM.stats, 'off');
  assert.equal(formFromPreferences({ stats: true }).stats, 'on');
  assert.equal(formFromPreferences(null).stats, 'off');
});

test('stats option: "on" saves stats: true; "off" saves nothing (keeps the default)', () => {
  assert.deepEqual(buildContentPreferences({ ...DEFAULT_FORM, stats: 'on' }, AVAILABLE), { value: { stats: true }, error: null });
  assert.deepEqual(buildContentPreferences({ ...DEFAULT_FORM, stats: 'off' }, AVAILABLE), { value: null, error: null });
});

test('stats option: disabled for a Claude project, with the reason; saving "on" there is an error', () => {
  const on = statsOptions(CLAUDE).find((o) => o.value === 'on');
  assert.deepEqual(on, { value: 'on', label: 'On', disabled: true, title: 'Available with OpenAI only.' });
  assert.equal(statsOptions(AVAILABLE), STATS_OPTIONS);
  assert.deepEqual(buildContentPreferences({ ...DEFAULT_FORM, stats: 'on' }, CLAUDE), { value: null, error: 'Available with OpenAI only.', field: 'stats' });
});

test('stats option: cost shown next to "On", and the "only when used" note', () => {
  assert.deepEqual(optionsWithCredits(STATS_OPTIONS, 'stats', { stats: 3 }).map((o) => o.label), ['Off', 'On · +3 credits']);
  assert.equal(statsChargeNote({ breakdown: [{ component: 'content' }] }), null);
  assert.equal(statsChargeNote({ breakdown: [{ component: 'stats' }], minBilledStats: 2 }), 'Data-backed stats are only charged on pages that cite at least 2 verified statistics.');
});
