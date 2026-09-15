import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveColorExpr,
  resolveFontFamilyExpr,
  resolveDimensionExpr,
  isValidCssColorValue,
  isRawHslTriplet,
  isPlausibleFontFamilyValue,
  isPlausibleDimensionValue,
  buildDesignProfile,
} from './themeResolution.js';

// ---- color ----

test('isRawHslTriplet: detects a bare "H S% L%" component triplet', () => {
  assert.ok(isRawHslTriplet('6 64% 49%'));
  assert.ok(isRawHslTriplet('180, 4%, 17%')); // comma-separated variant
  assert.ok(!isRawHslTriplet('hsl(6 64% 49%)')); // already wrapped — not a bare triplet
  assert.ok(!isRawHslTriplet('#cd3e2d'));
});

test('isValidCssColorValue: accepts hex, rgb(), hsl(), and plain keywords; rejects a raw HSL triplet', () => {
  assert.ok(isValidCssColorValue('#cd3e2d'));
  assert.ok(isValidCssColorValue('#fff'));
  assert.ok(isValidCssColorValue('rgb(205, 62, 45)'));
  assert.ok(isValidCssColorValue('rgba(205, 62, 45, 0.5)'));
  assert.ok(isValidCssColorValue('hsl(6, 64%, 49%)'));
  assert.ok(isValidCssColorValue('transparent'));
  assert.ok(isValidCssColorValue('currentColor'));
  assert.ok(!isValidCssColorValue('6 64% 49%'));
  assert.ok(!isValidCssColorValue(''));
});

test('resolveColorExpr: raw HSL triplet token, no wrapped alias present -> wrapped in hsl(var(...))', () => {
  assert.equal(resolveColorExpr({ foreground: '40 13% 93%' }, ['color-foreground', 'foreground'], 'inherit'), 'hsl(var(--foreground))');
});

test('resolveColorExpr: wrapped semantic alias present alongside the raw triplet -> the alias wins', () => {
  const props = { 'color-primary': 'hsl(var(--primary))', primary: '6 64% 49%' };
  assert.equal(resolveColorExpr(props, ['color-primary', 'primary'], '#27272a'), 'var(--color-primary)');
});

test('resolveColorExpr: a normal hex color is referenced as-is', () => {
  assert.equal(resolveColorExpr({ primary: '#cd3e2d' }, ['color-primary', 'primary'], '#27272a'), 'var(--primary)');
});

test('resolveColorExpr: an rgb() color is referenced as-is', () => {
  assert.equal(resolveColorExpr({ primary: 'rgb(205, 62, 45)' }, ['color-primary', 'primary'], '#27272a'), 'var(--primary)');
});

test('resolveColorExpr: an hsl() color is referenced as-is, never double-wrapped', () => {
  assert.equal(resolveColorExpr({ primary: 'hsl(6, 64%, 49%)' }, ['color-primary', 'primary'], '#27272a'), 'var(--primary)');
});

test('resolveColorExpr: an invalid/unrecognized value is skipped, never emitted', () => {
  assert.equal(resolveColorExpr({ primary: 'not-a-color-at-all!!' }, ['primary'], '#27272a'), '#27272a');
});

test('resolveColorExpr: missing token -> the caller-supplied literal fallback, never a guessed var()', () => {
  assert.equal(resolveColorExpr({}, ['color-primary', 'primary'], '#27272a'), '#27272a');
  assert.equal(resolveColorExpr({}, ['color-primary', 'primary']), null); // default fallback is null
});

// ---- font-family ----

test('isPlausibleFontFamilyValue: accepts real font stacks, rejects a value shaped like a color', () => {
  assert.ok(isPlausibleFontFamilyValue("'Space Grotesk', sans-serif"));
  assert.ok(isPlausibleFontFamilyValue('Inter, system-ui, sans-serif'));
  assert.ok(isPlausibleFontFamilyValue('var(--app-font-sans)'));
  assert.ok(!isPlausibleFontFamilyValue('6 64% 49%'));
  assert.ok(!isPlausibleFontFamilyValue('#cd3e2d'));
  assert.ok(!isPlausibleFontFamilyValue(''));
});

test('resolveFontFamilyExpr: a real font token resolves to a var() reference, never the inlined literal', () => {
  const props = { 'font-body': "'Inter', sans-serif" };
  assert.equal(resolveFontFamilyExpr(props, ['font-body', 'font-sans'], null), 'var(--font-body)');
});

test('resolveFontFamilyExpr: missing token -> fallback, never a guess', () => {
  assert.equal(resolveFontFamilyExpr({}, ['font-body', 'font-sans'], null), null);
});

// ---- dimensions (border-radius) ----

test('isPlausibleDimensionValue: accepts 0 and common CSS length units; rejects colors and garbage', () => {
  assert.ok(isPlausibleDimensionValue('0'));
  assert.ok(isPlausibleDimensionValue('0.25rem'));
  assert.ok(isPlausibleDimensionValue('0.5rem'));
  assert.ok(isPlausibleDimensionValue('0.75rem'));
  assert.ok(isPlausibleDimensionValue('1rem'));
  assert.ok(isPlausibleDimensionValue('14px'));
  assert.ok(isPlausibleDimensionValue('calc(var(--radius) - 4px)'));
  assert.ok(isPlausibleDimensionValue('var(--radius)'));
  assert.ok(!isPlausibleDimensionValue('#cd3e2d'));
  assert.ok(!isPlausibleDimensionValue('6 64% 49%'));
  assert.ok(!isPlausibleDimensionValue(''));
});

test('resolveDimensionExpr: a real radius token resolves to a var() reference', () => {
  assert.equal(resolveDimensionExpr({ 'radius-md': 'calc(var(--radius) - 2px)' }, ['radius-md'], '9999px'), 'var(--radius-md)');
});

test('resolveDimensionExpr: color-validation logic is never applied to a radius candidate — a color-shaped value under a radius name is rejected, not "helpfully" reinterpreted', () => {
  assert.equal(resolveDimensionExpr({ 'radius-md': '#cd3e2d' }, ['radius-md'], '9999px'), '9999px');
});

test('resolveDimensionExpr: missing token -> fallback', () => {
  assert.equal(resolveDimensionExpr({}, ['radius-md'], '9999px'), '9999px');
});

// ---- buildDesignProfile() — the normalized profile ----

test('buildDesignProfile: token-poor repository (no themeTokens at all) degrades to an all-null, non-crashing profile', () => {
  const profile = buildDesignProfile(null);
  assert.deepEqual(profile.colors, {
    primary: null,
    primaryForeground: null,
    foreground: null,
    background: null,
    mutedForeground: null,
    card: null,
    border: null,
  });
  assert.equal(profile.font.family, null);
  assert.deepEqual(profile.radius, { sm: null, md: null, lg: null, xl: null, base: null });
  assert.equal(profile.container.maxWidth, null);
  assert.equal(profile.spacing, null);
  assert.equal(profile.background, null);
  assert.equal(profile.raw, null);
});

test('buildDesignProfile: the real client-motsb2b token shape resolves colors/font/radius correctly and preserves the original themeTokens unchanged', () => {
  const themeTokens = {
    source: 'css-custom-properties',
    customProperties: {
      'color-background': 'hsl(var(--background))',
      'color-foreground': 'hsl(var(--foreground))',
      'color-border': 'hsl(var(--border))',
      'color-card': 'hsl(var(--card))',
      'color-primary': 'hsl(var(--primary))',
      'color-primary-foreground': 'hsl(var(--primary-foreground))',
      'color-muted-foreground': 'hsl(var(--muted-foreground))',
      'font-sans': 'var(--app-font-sans)',
      'font-body': "'Inter', sans-serif",
      'app-font-sans': "'Space Grotesk', sans-serif",
      'radius-sm': 'calc(var(--radius) - 4px)',
      'radius-md': 'calc(var(--radius) - 2px)',
      'radius-lg': 'var(--radius)',
      'radius-xl': 'calc(var(--radius) + 4px)',
      background: '180 4% 6%',
      foreground: '40 13% 93%',
      border: '180 4% 17%',
      card: '180 5% 9%',
      primary: '6 64% 49%',
      'primary-foreground': '0 0% 100%',
      'muted-foreground': '180 4% 55%',
      radius: '14px',
    },
  };

  const profile = buildDesignProfile(themeTokens);

  assert.equal(profile.colors.primary, 'var(--color-primary)');
  assert.equal(profile.colors.primaryForeground, 'var(--color-primary-foreground)');
  assert.equal(profile.colors.foreground, 'var(--color-foreground)');
  assert.equal(profile.colors.background, 'var(--color-background)');
  assert.equal(profile.colors.mutedForeground, 'var(--color-muted-foreground)');
  assert.equal(profile.colors.card, 'var(--color-card)');
  assert.equal(profile.colors.border, 'var(--color-border)');

  assert.equal(profile.font.family, 'var(--font-body)');

  assert.equal(profile.radius.sm, 'var(--radius-sm)');
  assert.equal(profile.radius.md, 'var(--radius-md)');
  assert.equal(profile.radius.lg, 'var(--radius-lg)');
  assert.equal(profile.radius.xl, 'var(--radius-xl)');
  assert.equal(profile.radius.base, 'var(--radius)');

  // Deliberate, documented hooks — no reliable generic signal for these via
  // custom-property scanning, so they stay null rather than a guess.
  assert.equal(profile.container.maxWidth, null);
  assert.equal(profile.spacing, null);
  assert.equal(profile.background, null);

  // Backward compatibility — the original object is preserved, not mutated
  // or replaced.
  assert.equal(profile.raw, themeTokens);
});

test('buildDesignProfile: a repo with only bare HSL-triplet tokens (no wrapped color-* aliases at all) still resolves every color, via hsl() wrapping', () => {
  const themeTokens = {
    customProperties: {
      primary: '6 64% 49%',
      foreground: '40 13% 93%',
      card: '180 5% 9%',
      border: '180 4% 17%',
      'muted-foreground': '180 4% 55%',
    },
  };
  const profile = buildDesignProfile(themeTokens);
  assert.equal(profile.colors.primary, 'hsl(var(--primary))');
  assert.equal(profile.colors.foreground, 'hsl(var(--foreground))');
  assert.equal(profile.colors.card, 'hsl(var(--card))');
  assert.equal(profile.colors.border, 'hsl(var(--border))');
  assert.equal(profile.colors.mutedForeground, 'hsl(var(--muted-foreground))');
});

test('buildDesignProfile: a plain hex-based site (no HSL tokens, no radius, no font tokens) resolves what it has and leaves the rest null', () => {
  const themeTokens = { customProperties: { primary: '#4f46e5', foreground: '#111827' } };
  const profile = buildDesignProfile(themeTokens);
  assert.equal(profile.colors.primary, 'var(--primary)');
  assert.equal(profile.colors.foreground, 'var(--foreground)');
  assert.equal(profile.colors.card, null);
  assert.equal(profile.colors.border, null);
  assert.equal(profile.font.family, null);
  assert.deepEqual(profile.radius, { sm: null, md: null, lg: null, xl: null, base: null });
});
