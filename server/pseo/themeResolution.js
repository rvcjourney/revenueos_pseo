// Renderer-agnostic design-token value resolution — shared by every PSEO
// renderer that needs to turn a site's raw extracted CSS custom properties
// into CSS actually safe to emit. This module owns exactly two concerns:
// (1) deciding whether a given raw token VALUE is safely usable for a given
// CSS purpose (color / font-family / a dimension like border-radius), and
// (2) building the single normalized "site design profile" both renderers
// can read from. It never touches GitHub/repo-fetching logic (that's
// readSite.js's job) and never generates TSX/JSX (that's renderPage.js's
// job) — see this module's own introduction in CLAUDE.md's architecture
// notes for the three-layer split this maintains.
//
// Nothing here is specific to any one repository's token names or values —
// every function is driven entirely by the `names`/`props` arguments a
// caller passes in, so the same logic works for client-motsb2b's shadcn/
// Tailwind-v4 tokens, a plain hex-based site, or a repo with no tokens at
// all (every resolver degrades to its caller-supplied fallback, never
// invents a value the source repo didn't provide).

// ---- color ----

// A real CSS color value — #hex, an rgb()/hsl()/etc. function call, or a
// bare keyword (named colors, "transparent", "currentColor", "inherit", ...).
// Anything matching this is safe to reference directly via var(--name).
const CSS_COLOR_FUNCTION_RE = /^(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\(/i;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
const CSS_COLOR_KEYWORD_RE = /^[a-zA-Z]+$/;

export function isValidCssColorValue(value) {
  const v = (value || '').trim();
  if (!v) return false;
  return HEX_COLOR_RE.test(v) || CSS_COLOR_FUNCTION_RE.test(v) || CSS_COLOR_KEYWORD_RE.test(v);
}

// The modern shadcn/Tailwind-v4 convention: a color role is defined TWICE —
// once as a bare "H S% L%" component triplet (e.g. "--primary: 6 64% 49%",
// meant only to be composed inside hsl(...) elsewhere) and again as a
// wrapped semantic alias (e.g. "--color-primary: hsl(var(--primary))").
// Confirmed on a real site (client-motsb2b): the bare form is NOT a valid
// CSS color on its own — `color: var(--primary)` substitutes the literal
// text "6 64% 49%", which the browser rejects as an invalid color value for
// that property, silently dropping the whole declaration. This detects
// exactly that shape (optionally comma-separated, with an optional trailing
// alpha component) so it can be wrapped in hsl(...) instead of assumed
// usable as-is.
const HSL_TRIPLET_RE = /^-?\d+(?:\.\d+)?\s*,?\s+\d+(?:\.\d+)?%\s*,?\s+\d+(?:\.\d+)?%(?:\s*\/\s*[\d.]+%?)?$/;

export function isRawHslTriplet(value) {
  return HSL_TRIPLET_RE.test((value || '').trim());
}

// Resolves the first USABLE color expression among `names` (checked in
// order) against a site's real detected custom properties. Never assumes a
// candidate's raw value is safe to reference directly: only ever emits CSS
// guaranteed to be valid —
//  - a value already shaped like a real CSS color -> var(--name)
//  - a bare "H S% L%" triplet -> hsl(var(--name)), so it becomes valid
//    without ever baking in the site's own literal value
//  - anything else unrecognized -> skipped, tries the next candidate name
// A candidate list should list a role's wrapped/semantic name (e.g.
// "color-primary") before its bare name (e.g. "primary") so the already-safe
// alias wins when both exist — the hsl()-wrapping above is what still makes
// this generic and correct even for a site that ONLY defines the bare form.
// Returns `fallback` (used as-is — never nested inside a var() chain
// referencing a token already confirmed unusable) when nothing in `names`
// resolves to anything usable at all.
export function resolveColorExpr(props, names, fallback = null) {
  for (const name of names) {
    const raw = props?.[name];
    if (!raw) continue;
    if (isRawHslTriplet(raw)) return `hsl(var(--${name}))`;
    if (isValidCssColorValue(raw)) return `var(--${name})`;
  }
  return fallback;
}

// ---- font-family ----

// Deliberately permissive (font-family syntax legitimately varies a lot:
// quoted names, commas, generic keywords, CSS var() references) — the only
// thing checked FOR is the same shape a mismatched token could produce: a
// raw HSL triplet or a hex code, i.e. a color value that ended up under a
// font-ish name by mistake. Never applies color-validation logic wholesale
// to font values (a plausible font-family string like "Inter, sans-serif"
// would fail isValidCssColorValue's keyword check for the wrong reason —
// only a single bare word passes that one, not a comma list).
export function isPlausibleFontFamilyValue(value) {
  const v = (value || '').trim();
  if (!v) return false;
  if (isRawHslTriplet(v)) return false;
  if (HEX_COLOR_RE.test(v)) return false;
  return true;
}

// Same "reference the token, never inline its resolved literal" principle
// as resolveColorExpr() — a caller-supplied fallback (a real, hardcoded
// generic stack, e.g. system-ui) is used as-is only when nothing in `names`
// is plausible.
export function resolveFontFamilyExpr(props, names, fallback = null) {
  for (const name of names) {
    const raw = props?.[name];
    if (!raw) continue;
    if (isPlausibleFontFamilyValue(raw)) return `var(--${name})`;
  }
  return fallback;
}

// ---- dimensions (border-radius today; the same logic is valid for any
// single-value CSS length, e.g. a future container max-width or spacing
// token) ----

// A plain length (0, 14px, 0.75rem, 1rem, 4%, ...) or an expression this
// resolver trusts without evaluating (calc(...)/var(...) — exactly the shape
// a real radius scale takes, e.g. "--radius-sm: calc(var(--radius) - 4px)").
// Deliberately NOT color-validation logic (CLAUDE.md: "Do NOT apply color
// validation logic to radius values") — a dimension has its own, unrelated
// shape entirely.
const DIMENSION_RE = /^-?\d*\.?\d+(px|rem|em|%|vw|vh|ch|ex|q|mm|cm|in|pt|pc)$/;

export function isPlausibleDimensionValue(value) {
  const v = (value || '').trim();
  if (!v) return false;
  if (v === '0') return true;
  if (DIMENSION_RE.test(v)) return true;
  if (/^calc\(/i.test(v) || /^var\(/i.test(v)) return true;
  return false;
}

export function resolveDimensionExpr(props, names, fallback = null) {
  for (const name of names) {
    const raw = props?.[name];
    if (!raw) continue;
    if (isPlausibleDimensionValue(raw)) return `var(--${name})`;
  }
  return fallback;
}

// ---- the normalized site design profile ----

// Always the same shape, present or not (mirrors readSite.js's own
// emptyProfile() convention) — a caller never needs to null-check the whole
// object, only individual leaves. `raw` preserves the ORIGINAL,
// UNMODIFIED themeTokens exactly as detectRepoChrome() extracted it — every
// existing consumer of themeTokens.customProperties keeps working
// unchanged; nothing here removes or replaces that field anywhere it's
// already used.
//
// Deliberately narrow: only classifies a token into a semantic field when
// its meaning can be determined reliably from its NAME (an explicit,
// reviewed candidate list per field, not a blind "map every CSS variable
// into every category" pass) AND its VALUE actually resolves to something
// safe to emit (via the resolvers above). container/spacing/background stay
// permanently-null hooks today — confirmed against a real repo
// (client-motsb2b) that none of these have a reliable, generic,
// deterministic signal available via CSS custom-property scanning alone
// (container width and background/gradient values live as literal Tailwind
// utility classes or component-scoped CSS rules, never as a reusable
// --custom-property token) — populating them with a guess would invent a
// value the source repo doesn't actually provide.
export function buildDesignProfile(themeTokens) {
  const props = themeTokens?.customProperties || {};
  return {
    colors: {
      primary: resolveColorExpr(props, ['color-primary', 'primary', 'accent']),
      primaryForeground: resolveColorExpr(props, ['color-primary-foreground', 'primary-foreground', 'accent-foreground']),
      foreground: resolveColorExpr(props, ['color-foreground', 'foreground', 'text', 'color-text']),
      background: resolveColorExpr(props, ['color-background', 'background', 'bg']),
      mutedForeground: resolveColorExpr(props, ['color-muted-foreground', 'muted-foreground', 'secondary-foreground', 'color-muted', 'muted']),
      card: resolveColorExpr(props, ['color-card', 'card', 'muted']),
      border: resolveColorExpr(props, ['color-border', 'border']),
    },
    font: {
      family: resolveFontFamilyExpr(props, ['font-body', 'font-sans', 'app-font-sans']),
    },
    radius: {
      sm: resolveDimensionExpr(props, ['radius-sm']),
      md: resolveDimensionExpr(props, ['radius-md']),
      lg: resolveDimensionExpr(props, ['radius-lg']),
      xl: resolveDimensionExpr(props, ['radius-xl']),
      base: resolveDimensionExpr(props, ['radius']),
    },
    container: { maxWidth: null },
    spacing: null,
    background: null,
    raw: themeTokens,
  };
}
