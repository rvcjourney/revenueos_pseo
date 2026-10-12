// Content Preferences page — pure helpers (no React), shared by
// pages/PseoAgentPreferences.jsx and pages/PseoAgentReview.jsx, and tested
// directly (contentPreferences.test.js). The backend
// (server/pseo/contentPreferences.js) re-validates everything and enforces
// publishing-method support independently; this only shapes the UI.

// ---- Word count (moved here unchanged from PseoAgentSetup.jsx) ----
// Mirrors server/pseo/wordCountTarget.js's ABSOLUTE_MAX_WORDS.
export const WORD_COUNT_ABSOLUTE_MAX = 4000;
export const WORD_COUNT_OPTIONS = [
  { value: '800-1200', label: '800–1,200' },
  { value: '1200-1800', label: '1,200–1,800' },
  { value: '1800-2500', label: '1,800–2,500' },
  { value: 'custom', label: 'Custom range' },
];
const WORD_COUNT_PRESET_RANGES = {
  '800-1200': { min: 800, max: 1200 },
  '1200-1800': { min: 1200, max: 1800 },
  '1800-2500': { min: 1800, max: 2500 },
};

// No selection = PSEO Agent's default behavior (never an error).
export function resolveWordCountSelection(option, customMin, customMax) {
  if (!option) return { value: null, error: null };
  const preset = WORD_COUNT_PRESET_RANGES[option];
  if (preset) return { value: preset, error: null };

  if (customMin === '' || customMax === '') {
    return { value: null, error: 'Enter both a minimum and a maximum word count.' };
  }
  const min = Number(customMin);
  const max = Number(customMax);
  if (!Number.isInteger(min) || !Number.isInteger(max)) {
    return { value: null, error: 'Minimum and maximum must be whole numbers (no decimals).' };
  }
  if (min <= 0 || max <= 0) return { value: null, error: 'Minimum and maximum must be positive.' };
  if (min < 100) return { value: null, error: 'Minimum word count must be at least 100.' };
  if (min > max) return { value: null, error: 'Minimum cannot be greater than maximum.' };
  if (min === max) return { value: null, error: 'Minimum and maximum must differ — choose a real range, not an exact word count.' };
  if (max > WORD_COUNT_ABSOLUTE_MAX) {
    return { value: null, error: `Maximum cannot exceed ${WORD_COUNT_ABSOLUTE_MAX.toLocaleString()} words.` };
  }
  return { value: { min, max }, error: null };
}

// Saved { min, max } → the selector's state (to restore the page).
export function wordCountStateFromTarget(target) {
  if (!target || !Number.isInteger(target.min) || !Number.isInteger(target.max)) return { option: null, customMin: '', customMax: '' };
  const preset = Object.entries(WORD_COUNT_PRESET_RANGES).find(([, r]) => r.min === target.min && r.max === target.max);
  if (preset) return { option: preset[0], customMin: '', customMax: '' };
  return { option: 'custom', customMin: String(target.min), customMax: String(target.max) };
}

// ---- Options ----
export const IMAGE_MODE_OPTIONS = [
  { value: 'default', label: 'Default' },
  { value: 'none', label: 'No images' },
  { value: 'custom', label: 'Add images' },
];
export const IMAGE_COUNT_OPTIONS = [1, 2, 3, 4].map((n) => ({ value: n, label: String(n) }));
export const TOC_OPTIONS = [
  { value: 'default', label: 'Default' },
  { value: 'left', label: 'Left sidebar' },
  { value: 'right', label: 'Right sidebar' },
  { value: 'none', label: 'No TOC' },
];
export const CTA_PLACEMENT_OPTIONS = [
  { value: 'default', label: 'Default' },
  { value: 'end', label: 'End of article' },
  { value: 'sidebar', label: 'Sticky sidebar — follows TOC' },
  { value: 'floating', label: 'Sticky floating CTA' },
];
export const CTA_MODE_OPTIONS = [
  { value: 'standard', label: 'Standard CTA' },
  { value: 'interactive', label: 'Interactive AI CTA' },
];
export const TOC_WARNING =
  "TOC placement depends on your website's existing CSS, responsive layout and configuration. If the selected placement doesn't match your expectations, we recommend using Default or adjusting your site's layout configuration.";

export const DEFAULT_FORM = {
  imageMode: 'default',
  imageCount: 1,
  toc: 'default',
  ctaPlacement: 'default',
  ctaMode: 'standard',
  wordCountOption: null,
  customMinWords: '',
  customMaxWords: '',
};

// Saved preferences (GET /content-preferences) → form state.
export function formFromPreferences(prefs) {
  const wc = wordCountStateFromTarget(prefs?.wordCountTarget);
  return {
    ...DEFAULT_FORM,
    imageMode: prefs?.images?.mode === 'none' ? 'none' : prefs?.images?.mode === 'custom' ? 'custom' : 'default',
    imageCount: prefs?.images?.mode === 'custom' && Number.isInteger(prefs.images.count) ? prefs.images.count : 1,
    toc: prefs?.toc?.placement || 'default',
    ctaPlacement: prefs?.cta?.placement || 'default',
    ctaMode: prefs?.cta?.mode === 'interactive' ? 'interactive' : 'standard',
    wordCountOption: wc.option,
    customMinWords: wc.customMin,
    customMaxWords: wc.customMax,
  };
}

// Disabled reason for an option under the project's capabilities, or null.
export function unsupportedReason(capabilities, group, value) {
  const table = group === 'toc' ? capabilities?.toc : group === 'ctaPlacement' ? capabilities?.ctaPlacement : null;
  if (!table || table[value] !== false) return null;
  return capabilities?.reasons?.[value] || 'Not supported for this publishing method.';
}

// Form state → { value, error } where value is the PUT body's
// contentPreferences (defaults omitted so they keep existing behavior).
export function buildContentPreferences(form, capabilities) {
  const wc = resolveWordCountSelection(form.wordCountOption, form.customMinWords, form.customMaxWords);
  if (form.wordCountOption && wc.error) return { value: null, error: wc.error, field: 'wordCount' };
  for (const [group, value] of [['toc', form.toc], ['ctaPlacement', form.ctaPlacement]]) {
    const reason = unsupportedReason(capabilities, group, value);
    if (reason) return { value: null, error: reason, field: group };
  }
  const out = {};
  if (form.imageMode === 'none') out.images = { mode: 'none', count: 0 };
  if (form.imageMode === 'custom') {
    if (![1, 2, 3, 4].includes(form.imageCount)) return { value: null, error: 'Choose 1, 2, 3 or 4 images.', field: 'images' };
    out.images = { mode: 'custom', count: form.imageCount };
  }
  if (form.toc !== 'default') out.toc = { placement: form.toc };
  const cta = {};
  if (form.ctaPlacement !== 'default') cta.placement = form.ctaPlacement;
  if (form.ctaMode === 'interactive') cta.mode = 'interactive';
  if (Object.keys(cta).length) out.cta = cta;
  if (wc.value) out.wordCountTarget = wc.value;
  return { value: Object.keys(out).length ? out : null, error: null };
}

// Sidebar CTA without a sidebar TOC is accepted (the backend places it at
// the end of the article); this is the hint shown under the CTA options.
export function ctaPlacementHint(form) {
  if (form.ctaPlacement === 'sidebar' && form.toc !== 'left' && form.toc !== 'right') {
    return 'The sidebar CTA follows a left or right TOC. With this TOC choice it will appear at the end of the article.';
  }
  if (form.ctaPlacement === 'sidebar') return `The CTA will sit in the ${form.toc} sidebar, under the table of contents.`;
  return '';
}

// ---- Keyword selection kept across back/forward navigation ----
export function selectionStorageKey(planId) {
  return `pseo:review-selection:${planId}`;
}

export function readSavedSelection(storage, planId, entryIds) {
  try {
    const raw = storage?.getItem(selectionStorageKey(planId));
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (!Array.isArray(saved)) return null;
    const known = new Set(entryIds);
    return saved.filter((id) => known.has(id));
  } catch {
    return null;
  }
}

export function writeSavedSelection(storage, planId, ids) {
  try {
    storage?.setItem(selectionStorageKey(planId), JSON.stringify([...ids]));
  } catch {
    // storage unavailable — selection simply isn't remembered
  }
}
