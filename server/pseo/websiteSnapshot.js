import * as cheerio from 'cheerio';
import { intakeWebsiteUrl } from './websiteUrlIntake.js';
import { isValidCssColorValue, isRawHslTriplet, isPlausibleFontFamilyValue } from './themeResolution.js';

// Caps how much of the page's visible text feeds downstream stages (e.g. as
// Knowledge Extraction's `scrapedText`, CLAUDE.md §14) — generous enough for
// real extraction, bounded so one unusually large page can't blow up a
// prompt. `textPreview` (400 chars) is unrelated and untouched — this is a
// new, separate field, not a resize of the existing one.
const MAX_BODY_TEXT_LENGTH = 6000;

// Caps how many same-origin links are reported — a handful of real nav/
// footer links is enough to seed `existingPages`-shaped data (readSite.js);
// this is not a site crawl, just what's discoverable on the one fetched page.
const MAX_LINKS = 20;

// Caps how many discovered <link rel="stylesheet"> URLs the design-token
// fallback (resolveDesignColorsFromCss(), below) will actually fetch and
// parse for a single page read. stylesheetUrls is collected in raw DOM
// order with no same-origin/relevance filtering (confirmed by inspection —
// a reset/vendor/third-party stylesheet loaded before a site's own theme
// stylesheet lands at index 0 just as easily as the real one does), so
// trying ONLY index 0 is not a safe general assumption for an arbitrary
// site — it only happened to be correct for the one real site
// (revxforge.com) that had exactly one stylesheet total. Bounded (not
// unbounded) for the same reason MAX_LINKS above is: this stays a single
// best-effort page read, never a site crawl, and each extra fetch adds real
// latency/failure surface to a request path several PSEO stages already
// wait on.
const MAX_STYLESHEETS_FOR_DESIGN_TOKENS = 3;

// Caps how much combined inline <style> tag text extractChromeFromDom()
// will hand to the :root-custom-property parsers below (see
// collectInlineStyleCssText()) — same bounding discipline as every other
// input this file reads (MAX_BODY_TEXT_LENGTH, MAX_LINKS,
// MAX_STYLESHEETS_FOR_DESIGN_TOKENS). A real site's :root token block is
// always near the very top of its CSS; a large inlined utility-CSS bundle
// (e.g. a full compiled Tailwind build) offers no benefit past this length
// for THIS extraction, only added regex-scan cost.
const MAX_INLINE_STYLE_CSS_LENGTH = 300000;

function toPlainText(text = '') {
  return text.replace(/\s+/g, ' ').trim();
}

// "about-us" -> "About Us" — same-spirit fallback as readSite.js's
// humanizeComponentName(), used only when a discovered link has no visible
// anchor text to use as its title.
function humanizePathSegment(pathname) {
  const segment = pathname.replace(/\/+$/, '').split('/').filter(Boolean).pop();
  if (!segment) return 'Home';
  return segment
    .replace(/[-_]+/g, ' ')
    .replace(/\.[a-z0-9]+$/i, '')
    .split(' ')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

// Extracts same-origin links from the loaded page — deliberately just the
// one already-fetched page, not a crawl. Never throws: a malformed href is
// simply skipped (`new URL()` failing is the only realistic failure mode
// here, already guarded).
function extractSameOriginLinks($, normalizedUrl) {
  let origin;
  try {
    origin = new URL(normalizedUrl).origin;
  } catch {
    return [];
  }

  const seen = new Set();
  const links = [];
  $('a[href]').each((_, el) => {
    if (links.length >= MAX_LINKS) return;
    const href = $(el).attr('href');
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
    let resolved;
    try {
      resolved = new URL(href, normalizedUrl);
    } catch {
      return;
    }
    if (resolved.origin !== origin) return;
    const path = resolved.pathname || '/';
    if (seen.has(path)) return;
    seen.add(path);
    const anchorText = toPlainText($(el).text() || '');
    links.push({ path, title: anchorText || humanizePathSegment(path) });
  });
  return links;
}

function absolutize(url, base) {
  if (!url) return null;
  try {
    return new URL(url, base).toString();
  } catch {
    return null;
  }
}

// ---- externalChrome capture (site-aware PSEO rendering, CLAUDE.md's VPS/
// SFTP + GitHub-fallback rendering pass) ----
//
// Captures the site's real header/nav/footer markup, stylesheet/font links,
// and a best-effort logo — the "no buildable repo" counterpart to
// readSite.js's detectRepoChrome() (which reuses actual component files for
// a real repo). `designTokens` (extractDesignTokens(), below) starts from a
// narrow, conservative basis — real INLINE style="..." values already
// present on elements this function already loaded — then falls back, per
// field only when nothing real was found inline, to :root custom properties
// parsed from the document's own inline <style> tag content and/or its
// linked stylesheets (see the precedence comment further down, at the
// accentColor/designTokens assembly). Every field still stays null when
// none of these sources have anything real — same "never invent" discipline
// as detectAccentColor().

// Third-party HTML must never be trusted blindly (an explicit safety
// requirement for this feature) — strips every <script>/<iframe>, every
// inline event-handler attribute (onclick, onload, ...), and neutralizes
// javascript:/data: hrefs and src attributes, so nothing captured here can
// ever execute in a generated page. Uses cheerio (already a dependency)
// rather than a dedicated HTML-sanitizer library — an allow-everything-
// except-a-short-deny-list is enough for markup/CSS-class cloning, which is
// all this feature needs; this is deliberately NOT a general-purpose
// untrusted-HTML sanitizer for a wider security boundary. Loaded with
// `isDocument: false` so serializing back never introduces a duplicate
// <html>/<head>/<body> wrapper around the fragment.
const EVENT_HANDLER_ATTR_RE = /^on/i;
const DANGEROUS_URL_RE = /^\s*(javascript|data):/i;

export function sanitizeCapturedHtml(html) {
  if (!html) return html;
  const $$ = cheerio.load(html, null, false);
  $$('script, iframe').remove();
  $$('*').each((_, el) => {
    const attribs = el.attribs || {};
    for (const name of Object.keys(attribs)) {
      if (EVENT_HANDLER_ATTR_RE.test(name)) $$(el).removeAttr(name);
    }
    if (attribs.href && DANGEROUS_URL_RE.test(attribs.href)) $$(el).removeAttr('href');
    if (attribs.src && DANGEROUS_URL_RE.test(attribs.src)) $$(el).removeAttr('src');
  });
  return $$.root().html() || '';
}

// Hostnames that serve web fonts, not general stylesheets — classified
// separately per the requested externalChrome schema (stylesheetUrls vs.
// fontUrls), even though both are plain <link rel="stylesheet"> tags in the
// wild (confirmed on a real site: Google Fonts is linked exactly this way).
const FONT_HOST_RE = /fonts\.(googleapis|gstatic)\.com|use\.typekit\.net|fonts\.adobe\.com/i;

// Best-effort brand-accent-color detection — confirmed necessary on a real
// live page (motsb2b.com): the generated content region's hardcoded indigo
// accent (hero border, CTA button/background) visibly clashed against the
// site's OWN real red/orange brand color, sitting right next to the site's
// own correctly-colored header button. Deliberately scans only the
// ALREADY-CAPTURED header/nav/footer markup below — no new network fetch,
// no CSS file parsing — since real brand colors routinely show up as
// literal inline rgb()/hex values right in that markup (confirmed on a
// real captured footer: `background: linear-gradient(135deg, rgb(205, 62,
// 45)...)` on the site's own logo wordmark). Filters out near-grayscale
// values first (black/white/gray borders and dark-mode backgrounds are
// extremely common in real markup and are never a brand accent), then
// returns whichever genuinely saturated color occurs most often — generic
// across any site's captured chrome, never hardcoded to one destination's
// specific palette.
const COLOR_LITERAL_RE = /#[0-9a-fA-F]{6}\b|rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)/g;

function hexToRgbTriple(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// A "grayscale" color (black, white, or any gray in between) has its
// red/green/blue channels all close together — a real brand accent almost
// never does. 24 is a generous-enough gap to also exclude near-black/
// near-white brand-adjacent tones (e.g. rgb(13,13,13)) without excluding a
// genuinely muted but still real brand color.
function isNearGrayscale(r, g, b) {
  return Math.max(r, g, b) - Math.min(r, g, b) < 24;
}

export function detectAccentColor(html) {
  if (!html) return null;
  // Always normalized to a plain "r, g, b" key internally (hex and rgb()
  // matches for the SAME real color must be counted as one color, not two
  // separate entries) — the final return value is a real rgb(...) CSS
  // string either way, which callers can also alpha-blend for a tinted
  // background (a bare hex string can't do that without re-parsing it).
  const counts = new Map();
  for (const match of html.matchAll(COLOR_LITERAL_RE)) {
    let r, g, b;
    if (match[0][0] === '#') {
      [r, g, b] = hexToRgbTriple(match[0]);
    } else {
      r = Number(match[1]);
      g = Number(match[2]);
      b = Number(match[3]);
    }
    if (isNearGrayscale(r, g, b)) continue;
    const key = `${r}, ${g}, ${b}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  if (!counts.size) return null;
  const [winningKey] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return `rgb(${winningKey})`;
}

// Best-effort design-token extraction — the externalChrome.designTokens
// extension point this field has always reserved (see its own comment,
// below), populated for the first time here. Same "never invent, real
// captured literal values only" discipline as detectAccentColor() above:
// every field is read from an actual INLINE style="..." attribute on a real
// element already in the loaded DOM — never a parsed <style>/external
// stylesheet rule (that would mean a real CSS parser and a "which rule wins"
// cascade/specificity resolver, meaningfully more scope than a conservative,
// best-effort signal warrants) and never a guessed/default value. Any field
// this can't find stays null — callers (staticPageRenderer.js) already have
// a safe, neutral fallback for a null value, same convention as accentColor.
// Every value this returns is later interpolated directly into a
// staticPageRenderer.js <style> block with NO further HTML-escaping (a real
// CSS value inside a <style> tag is never HTML-escaped the way a text node
// or attribute value would be) — so unlike sanitizeCapturedHtml() (which
// strips <script>/event handlers from HTML MARKUP this codebase renders as
// markup), a captured value here must be validated as a PLAUSIBLE CSS value
// with no way to break out of the <style> tag at all, not merely "not a
// script tag." A third-party site's own raw style="..." attribute is
// untrusted input; something containing "<", ">", "{", or "}" could
// otherwise close the <style> tag early (e.g. a crafted "</style><script>...")
// or inject a second, attacker-controlled CSS rule. Rejecting anything
// outside a conservative allow-list of characters real CSS property values
// use (letters, digits, spaces, commas, quotes, #, ., %, -, /) is stricter
// than any real font-family/color value needs to be, which is exactly the
// point — reject first, never try to selectively strip just the dangerous
// part of an untrusted string.
const SAFE_CSS_VALUE_RE = /^[a-zA-Z0-9\s,'".#%\-/]+$/;

function readInlineStyleProp(styleAttr, prop) {
  if (!styleAttr) return null;
  const re = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+?)\\s*(?:;|$)`, 'i');
  const match = re.exec(styleAttr);
  if (!match) return null;
  const value = match[1].trim();
  return SAFE_CSS_VALUE_RE.test(value) ? value : null;
}

// Buckets an inline border-radius value into a coarse, renderer-usable hint
// rather than passing through an arbitrary raw CSS value (e.g. "6px" vs.
// "0.375rem" vs. "6.5px" are all "rounded" for styling purposes — the
// renderer needs a decision, not a precise measurement it would have to
// re-interpret itself). A bare "0"/"0px" is deliberately NOT reported as
// "sharp" — real markup often has a stray border-radius:0 on an unrelated
// element (e.g. clearing a browser default), which is a much weaker signal
// than an ACTUAL rounded/pill value genuinely chosen by the site's design;
// staying null (matching the "never invent" rule) is safer than asserting a
// brand choice from a single zero value.
function bucketBorderRadius(rawValue) {
  if (!rawValue) return null;
  const trimmed = rawValue.trim();
  if (/^(9999px|50%)$/i.test(trimmed)) return 'pill';
  const pxMatch = /^([\d.]+)px$/.exec(trimmed);
  if (pxMatch) {
    const px = parseFloat(pxMatch[1]);
    if (px <= 0) return null;
    if (px >= 20) return 'pill';
    if (px >= 4) return 'rounded';
    return 'sharp';
  }
  const remMatch = /^([\d.]+)rem$/.exec(trimmed);
  if (remMatch) {
    const px = parseFloat(remMatch[1]) * 16; // same 16px-base assumption this codebase's own CSS already uses elsewhere (e.g. staticPageRenderer.js's own rem-based sizing)
    if (px <= 0) return null;
    if (px >= 20) return 'pill';
    if (px >= 4) return 'rounded';
    return 'sharp';
  }
  return null; // an unrecognized unit/expression — never guess
}

// `$` is the full loaded page DOM (cheerio.load() on the whole fetched
// page), not just the captured header/footer/nav fragment — so `<body>`'s
// own inline style and the page's first real heading are both in scope here,
// same access level detectAccentColor()'s own caller already has. A
// button/link-shaped element's border-radius is read from the ALREADY-
// CAPTURED header/footer/nav markup only (never the whole page — a random
// unrelated element's border-radius is not a real design signal), scanning
// real interactive elements in priority order (a real <button>, then an
// anchor styled to look like one via a common class-name convention).
function extractDesignTokens($, chromeHtmlForRadius) {
  const bodyStyle = $('body').attr('style') || null;
  const bodyTextColor = readInlineStyleProp(bodyStyle, 'color');
  const backgroundColor = readInlineStyleProp(bodyStyle, 'background-color') || readInlineStyleProp(bodyStyle, 'background');
  const bodyFontFamily = readInlineStyleProp(bodyStyle, 'font-family');

  const firstHeading = $('h1').first();
  const headingFontFamily = readInlineStyleProp(firstHeading.attr('style'), 'font-family');

  let borderRadiusHint = null;
  if (chromeHtmlForRadius) {
    const $$ = cheerio.load(chromeHtmlForRadius, null, false);
    const buttonish = $$('button, a[class*="btn"], a[class*="button"]').first();
    borderRadiusHint = bucketBorderRadius(readInlineStyleProp(buttonish.attr('style'), 'border-radius'));
  }

  return { bodyTextColor, backgroundColor, headingFontFamily, bodyFontFamily, borderRadiusHint };
}

// ---- CSS-custom-property-based color extraction (site's OWN linked
// stylesheet, not just inline style="..." attributes on captured chrome) ----
//
// Root-cause fix: a real site (revxforge.com) defines its actual brand
// accent/background exclusively as `:root` CSS custom properties in its
// linked stylesheet (`--brand-accent: #cd3e2d`, consumed elsewhere as
// `var(--brand-accent, #cd3e2d)`) — never as an inline style="..." literal
// anywhere in the captured header/footer/nav fragment itself, which is the
// ONLY thing detectAccentColor()/extractDesignTokens() (above) ever scan.
// Confirmed directly: this site's captured chrome has zero inline color
// literals, so both of those functions correctly (per their own "never
// invent" contract) returned null — the gap was upstream of them, not a bug
// IN them. This section closes that gap generically (no site-specific
// branching) by additionally reading the site's own ALREADY-CAPTURED
// stylesheetUrls (extractChromeFromDom() already discovers these for the
// <link> tags it emits — no new discovery, one new fetch of a URL already
// known).
//
// Deliberately regex-based, no CSS parser dependency — same "best-effort,
// not a full parser" philosophy this codebase already applies everywhere
// else (readSite.js's extractBalancedBlock()/detectMetaHandling(),
// themeResolution.js's own header comment). Only ever reads `:root`-level
// declarations — a dark-mode variant living under a class selector (`.dark
// { --background: ... }`, confirmed present on real sites this session
// already investigated) or inside an `@media (prefers-color-scheme: dark)`
// block is never picked up, by construction (regex only matches `:root`,
// and @media blocks are stripped before matching, below) — this is what
// keeps the "never pick the dark override" guarantee generic rather than
// re-deriving it per site.
const MEDIA_BLOCK_RE = /@media[^{]*\{(?:[^{}]|\{[^{}]*\})*\}/gi;
const ROOT_BLOCK_RE = /:root\s*\{([^{}]*)\}/g;
const CSS_VAR_DECL_RE = /--([\w-]+)\s*:\s*([^;]+);/g;

// ---- Role-aware page-background extraction (body/html, not a candidate-
// name guess) — see resolvePageRootBackgroundFromCss() below for the full
// rationale. Generic top-level rule matcher (one level of nesting, same
// "best-effort, not a full CSS parser" scope as ROOT_BLOCK_RE above) —
// captures the SELECTOR text too, unlike ROOT_BLOCK_RE which is anchored
// to the literal `:root` selector and discards it.
const GENERIC_RULE_BLOCK_RE = /([^{}]+)\{([^{}]*)\}/g;
// Matches every background/background-color declaration inside one rule's
// body, in source order — used to find the LAST one within a single block
// (a rule can legally declare both, or the same property twice; whichever
// is textually last wins, exactly as a browser applies them). The trailing
// boundary is a LOOKAHEAD (`(?=;|$)`), not a consumed match — a consumed
// trailing `;` would leave nothing for the NEXT iteration's own leading
// `(?:^|;)` anchor to match against (confirmed as a real bug during
// testing: with a consumed `;`, a second declaration like
// `background-color: green` immediately after `background: red;` was never
// found at all, since the delimiting `;` had already been eaten by the
// first match).
const BACKGROUND_DECL_RE = /(?:^|;)\s*(background(?:-color)?)\s*:\s*([^;]+?)\s*(?=;|$)/gi;
// Real CSS color keywords isValidCssColorValue() (themeResolution.js)
// correctly accepts as "a valid color value" but which carry no useful page-
// background SIGNAL — "transparent"/"currentcolor" defer to whatever's
// behind the element, "inherit"/"initial"/"unset" declare no color of their
// own at all. Without this exclusion a real `body { background: transparent; }`
// rule would "win" as if it were a real, informative color and block the
// existing BACKGROUND_CANDIDATES fallback from ever running.
const NON_INFORMATIVE_BACKGROUND_VALUES = new Set(['transparent', 'currentcolor', 'inherit', 'initial', 'unset', 'none']);

// Strips every top-level @media block (one level of nested braces tolerated
// — enough for a real stylesheet's `@media (...) { selector { decl } }`
// shape, not a general-purpose CSS tokenizer) before the :root regex runs,
// so a :root block nested inside @media (prefers-color-scheme: dark) (or
// any other conditional block) is never mistaken for the page's real
// default. Best-effort: an unusually deep/malformed nesting could leave a
// stray fragment behind, but never fabricates a color it doesn't find —
// worst case is simply detecting nothing, the same safe outcome as today.
function stripMediaBlocks(cssText) {
  return cssText.replace(MEDIA_BLOCK_RE, '');
}

// Every `--name: value;` declaration found across every top-level (non-
// @media-nested) `:root { ... }` block, later declarations winning over
// earlier ones for the same name — same cascade-order convention a real
// browser would apply for unconditional :root rules.
function extractRootCssVariables(cssText) {
  const vars = {};
  const withoutMedia = stripMediaBlocks(cssText);
  let rootMatch;
  ROOT_BLOCK_RE.lastIndex = 0;
  while ((rootMatch = ROOT_BLOCK_RE.exec(withoutMedia))) {
    const body = rootMatch[1];
    let declMatch;
    CSS_VAR_DECL_RE.lastIndex = 0;
    while ((declMatch = CSS_VAR_DECL_RE.exec(body))) {
      vars[declMatch[1]] = declMatch[2].trim();
    }
  }
  return vars;
}

// Resolves a declared custom-property value down to a real, literal CSS
// value — following `var(--other-name, fallback)` references into the SAME
// extracted vars map (bounded depth, so a malformed circular reference can
// never hang) and preferring an inline fallback when the referenced name
// isn't itself declared at :root. Returns the value UNRESOLVED (as-is) when
// it isn't a var() reference at all (the common case — most real brand
// tokens, e.g. `--brand-accent: #cd3e2d`, are already a plain literal).
// Never guesses past what's actually declared — an unresolvable var() with
// no fallback and no matching declaration returns null.
function resolveCssVarValue(rawValue, varsMap, depth = 0) {
  if (!rawValue || depth > 4) return null;
  const trimmed = rawValue.trim();
  const varMatch = /^var\(\s*--([\w-]+)\s*(?:,\s*([\s\S]+))?\)$/.exec(trimmed);
  if (!varMatch) return trimmed;
  const [, refName, fallback] = varMatch;
  if (Object.prototype.hasOwnProperty.call(varsMap, refName)) {
    return resolveCssVarValue(varsMap[refName], varsMap, depth + 1);
  }
  if (fallback) return resolveCssVarValue(fallback.trim(), varsMap, depth + 1);
  return null;
}

// Tries each candidate custom-property name IN ORDER (most-specific first —
// same "ordered candidate list, first usable match wins" convention
// themeResolution.js's own resolveColorExpr() already established for the
// repo-based/React path), resolves it, and validates the RESULT is a real,
// safe-to-emit CSS color (isValidCssColorValue()/isRawHslTriplet(), reused
// — never a second color-validation implementation). Returns a literal
// value (never a live `var()` reference) specifically because callers
// (staticPageRenderer.js's toRgbaTint()) need to alpha-blend it, which is
// only possible against a real resolved color, not an unresolved variable
// reference.
function resolveNamedColor(varsMap, candidateNames) {
  for (const name of candidateNames) {
    if (!Object.prototype.hasOwnProperty.call(varsMap, name)) continue;
    const resolved = resolveCssVarValue(varsMap[name], varsMap);
    if (!resolved) continue;
    if (isRawHslTriplet(resolved)) return `hsl(${resolved})`;
    if (isValidCssColorValue(resolved)) return resolved;
  }
  return null;
}

// ---- Role-aware page-background extraction (body/html's own ACTUAL
// declared background — never a candidate-name guess) ----
//
// Root-cause fix for a real site (revxforge.com): its :root declares BOTH
// --brand-bg: #ffffff (consumed by the site's OWN CSS only for its fixed
// nav bar — a chrome element) AND --canvas: #fafaf9 (consumed by `body`
// itself — the site's real page-content background). resolveNamedColor()
// above, given BACKGROUND_CANDIDATES, has no way to know which of two
// same-tier :root tokens is the one actually applied to body — it just
// picks whichever candidate NAME ranks first in an inherently generic list,
// and "brand-bg" happening to sound page-background-ish is what made it win
// here, producing a pure-white .pseo-generated-content box that visibly
// seams against the site's real (slightly warm) #fafaf9 page canvas.
// Confirmed directly: resolveDesignColorsFromCss() against the real fetched
// stylesheet returned backgroundColor: "#ffffff", not "#fafaf9".
//
// This function looks at what CSS ACTUALLY assigns to body/html — the one
// unambiguous source of "what does this page's background really render
// as" — before ever falling back to the generic name-based guess above.
// Deliberately narrow: only a selector list made up ENTIRELY of bare
// `html`/`body` tokens qualifies (a scoped/qualified selector like
// `body.dark-mode` or `.theme body` is rejected outright, not partially
// credited) — the same "obvious page-root declaration only" restraint
// BACKGROUND_CANDIDATES itself already exercises by only trusting a
// handful of common, unambiguous token names.
function isBarePageRootSelector(selectorText) {
  const tokens = selectorText
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  if (!tokens.length) return null;
  if (!tokens.every((t) => t === 'html' || t === 'body')) return null;
  return { hasBody: tokens.includes('body'), hasHtml: tokens.includes('html') };
}

// The LAST background/background-color declaration within one rule's own
// body, in source order — a single rule can legally declare the same (or
// the other) property more than once, and whichever is textually last is
// what a browser actually applies. Returns the raw (possibly var()-wrapped)
// value, or null if this rule declares no background at all.
function lastBackgroundDeclarationValue(declBody) {
  let value = null;
  let match;
  BACKGROUND_DECL_RE.lastIndex = 0;
  while ((match = BACKGROUND_DECL_RE.exec(declBody))) {
    value = match[2].trim();
  }
  return value;
}

// Exported for the same reason every sibling resolver here is — direct unit
// testing against a real captured stylesheet fixture, no network needed.
//
// Cascade/source-order correctness: real stylesheets can (and confirmed
// real sites do) declare body's/html's background more than once — a
// separate later rule, not just a later declaration inside one rule. This
// walks every qualifying rule in DOCUMENT ORDER exactly once and keeps
// overwriting `bodyRaw`/`htmlRaw` as later qualifying rules are found, so
// the LAST applicable declaration always wins for each target — never just
// the first matching rule — matching how a real browser resolves multiple
// rules of equal (bare element-selector) specificity. A combined
// `html, body { ... }` rule contributes to BOTH `bodyRaw` and `htmlRaw`
// simultaneously, same as it would in a real cascade. `body`'s own resolved
// value is preferred over `html`'s when both exist (body is what's actually
// visually behind the page content; html is used only as a fallback proxy
// when body itself declares nothing real).
export function resolvePageRootBackgroundFromCss(cssText) {
  if (!cssText) return null;
  const withoutMedia = stripMediaBlocks(cssText);
  const vars = extractRootCssVariables(cssText);

  let bodyRaw = null;
  let htmlRaw = null;
  let match;
  GENERIC_RULE_BLOCK_RE.lastIndex = 0;
  while ((match = GENERIC_RULE_BLOCK_RE.exec(withoutMedia))) {
    const [, selectorText, declBody] = match;
    const targets = isBarePageRootSelector(selectorText);
    if (!targets) continue;
    const value = lastBackgroundDeclarationValue(declBody);
    if (value === null) continue;
    if (targets.hasBody) bodyRaw = value;
    if (targets.hasHtml) htmlRaw = value;
  }

  for (const raw of [bodyRaw, htmlRaw]) {
    if (raw === null) continue;
    const resolved = resolveCssVarValue(raw, vars);
    if (!resolved) continue;
    if (NON_INFORMATIVE_BACKGROUND_VALUES.has(resolved.toLowerCase())) continue;
    if (isRawHslTriplet(resolved)) return `hsl(${resolved})`;
    if (isValidCssColorValue(resolved)) return resolved;
  }
  return null;
}

// Deliberately generic candidate-name lists — common real-world brand-token
// naming conventions (confirmed against a real site's own tokens:
// brand-accent/accent/brand-bg/text-primary), never one specific site's
// literal names.
//
// ACCENT_CANDIDATES order, specifically: "brand-accent" stays first — it's
// unambiguous (the name itself declares "this is the intentional brand
// color"), so it always wins when present. Below that, primary/action-
// oriented tokens ("color-primary"/"primary") are checked BEFORE the bare
// "accent"/"color-accent" names. This is a deliberate correction, not the
// original ordering: a real site (quickhowl.com) declares both, following
// the same convention shadcn/ui itself documents — --primary (paired with a
// near-white --primary-foreground) is the strong, solid color meant for a
// filled CTA button, while --accent (paired with a DARK --accent-foreground)
// is a deliberately pale/subtle highlight tint, never meant as a solid fill
// behind white button text. Confirmed directly: quickhowl.com's real
// --accent (oklch(93% .025 258), near-white) was being resolved ahead of its
// real --primary (oklch(50% .19 258), a strong saturated blue), producing a
// near-invisible white-on-near-white "Learn more" CTA button
// (staticPageRenderer.js's .pseo-cta-button applies accentColor directly as
// a solid background behind white text — see that file's own comment). This
// reordering only changes which candidate NAME is preferred when more than
// one is present — resolveNamedColor()'s own logic, staticPageRenderer.js's
// button CSS, and toRgbaTint() are all untouched.
const ACCENT_CANDIDATES = ['brand-accent', 'color-primary', 'primary', 'accent', 'color-accent', 'brand'];
const BACKGROUND_CANDIDATES = ['brand-bg', 'background', 'color-background', 'bg', 'surface'];
const TEXT_CANDIDATES = ['text-primary', 'brand-fg', 'foreground', 'color-foreground', 'text'];

// The one exported entry point for this section — given a stylesheet's raw
// CSS text, returns { accentColor, backgroundColor, textColor }, each null
// when nothing safely resolves. Exported specifically so this can be unit
// tested directly against a real captured stylesheet fixture, without
// needing a network fetch.
export function resolveDesignColorsFromCss(cssText) {
  if (!cssText) return { accentColor: null, backgroundColor: null, textColor: null };
  const vars = extractRootCssVariables(cssText);
  return {
    accentColor: resolveNamedColor(vars, ACCENT_CANDIDATES),
    // Role-aware page-root background (resolvePageRootBackgroundFromCss(),
    // above) is tried FIRST — it reflects what CSS actually assigns to
    // body/html, not a same-tier candidate-name guess. Only when no real
    // bare body/html background rule exists at all does this fall back to
    // the original BACKGROUND_CANDIDATES heuristic, unchanged — so a site
    // with no such rule sees byte-identical behavior to before this change.
    backgroundColor: resolvePageRootBackgroundFromCss(cssText) ?? resolveNamedColor(vars, BACKGROUND_CANDIDATES),
    textColor: resolveNamedColor(vars, TEXT_CANDIDATES),
  };
}

// ---- Font-family extraction from :root custom properties — same root
// cause and same fix shape as the color extraction directly above, applied
// to typography (CLAUDE.md's static-site design-matching work, font-family
// follow-up). Confirmed on a real site (revxforge.com): --font-body: 'Inter',
// system-ui, sans-serif and --font-display: 'Space Grotesk', system-ui,
// sans-serif are real, declared :root tokens, consumed elsewhere in that
// site's own CSS as font-family: var(--font-body, ...)/var(--font-display,
// ...) on specific elements — never on a bare <body>/<h1> inline
// style="..." attribute, which is the ONLY thing extractDesignTokens()
// (the inline-attribute pass, above in this file) can see. Deliberately a
// SEPARATE function from resolveDesignColorsFromCss() — that function's own
// behavior/signature/tests are completely unchanged by this addition; this
// only adds a sibling capability that reuses the same extractRootCssVariables()
// parsing, never touching how colors are resolved.
function resolveNamedFontFamily(varsMap, candidateNames) {
  for (const name of candidateNames) {
    if (!Object.prototype.hasOwnProperty.call(varsMap, name)) continue;
    const resolved = resolveCssVarValue(varsMap[name], varsMap);
    if (resolved && isPlausibleFontFamilyValue(resolved)) return resolved;
  }
  return null;
}

// Same "generic naming convention, never one site's literal names"
// discipline as ACCENT_CANDIDATES/BACKGROUND_CANDIDATES/TEXT_CANDIDATES
// above. BODY_FONT_CANDIDATES intentionally mirrors themeResolution.js's
// own resolveFontFamilyExpr(props, ['font-body', 'font-sans',
// 'app-font-sans']) candidate list (the repo-based/React path's equivalent)
// so the two extraction paths look for the same real-world naming
// conventions, without importing/sharing the list itself (this file's own
// candidate lists are already string arrays local to this module, matching
// the existing ACCENT_CANDIDATES/etc. pattern — not worth a cross-module
// shared constant for a handful of strings). HEADING_FONT_CANDIDATES has no
// existing counterpart in themeResolution.js (that path only resolves one
// combined font.family, not separate body/heading fonts) — 'font-display'
// is a common real-world naming convention for a distinct display/heading
// typeface (confirmed: revxforge.com uses exactly this name).
const BODY_FONT_CANDIDATES = ['font-body', 'font-sans', 'body-font', 'font-family-body'];
const HEADING_FONT_CANDIDATES = ['font-display', 'font-heading', 'heading-font', 'font-family-heading'];

// Exported for the same reason resolveDesignColorsFromCss() is — direct
// unit testing against a real captured stylesheet fixture, no network
// needed. Returns { bodyFontFamily, headingFontFamily }, each null when
// nothing safely resolves — never invents a font family the site doesn't
// actually declare.
export function resolveFontsFromCss(cssText) {
  if (!cssText) return { bodyFontFamily: null, headingFontFamily: null };
  const vars = extractRootCssVariables(cssText);
  return {
    bodyFontFamily: resolveNamedFontFamily(vars, BODY_FONT_CANDIDATES),
    headingFontFamily: resolveNamedFontFamily(vars, HEADING_FONT_CANDIDATES),
  };
}

const STYLESHEET_FETCH_TIMEOUT_MS = 8000; // bounded, same order of magnitude as this file's other best-effort external fetches

// Best-effort: fetches the site's own already-discovered stylesheet URL ONCE
// and extracts BOTH colors (resolveDesignColorsFromCss(), completely
// unchanged) and fonts (resolveFontsFromCss(), new) from that SAME fetched
// text — never a second, duplicate fetch of the same URL just to look for
// fonts separately from colors. Never throws — a fetch failure/timeout/parse
// issue degrades to the same all-null shape both of those functions already
// return for empty input, so a caller never needs a second code path for
// "couldn't fetch" versus "fetched but found nothing." (Renamed from
// fetchAndResolveDesignColors() — this function is internal/unexported, with
// exactly one caller below, so the rename has zero external impact; kept
// because a name that only mentioned "Colors" would now be misleading about
// what it actually returns.)
async function fetchAndResolveDesignTokens(stylesheetUrl, fetchImpl) {
  const EMPTY = { accentColor: null, backgroundColor: null, textColor: null, bodyFontFamily: null, headingFontFamily: null };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STYLESHEET_FETCH_TIMEOUT_MS);
  try {
    const res = await fetchImpl(stylesheetUrl, { signal: controller.signal });
    if (!res.ok) return EMPTY;
    const cssText = await res.text();
    return { ...resolveDesignColorsFromCss(cssText), ...resolveFontsFromCss(cssText) };
  } catch {
    return EMPTY;
  } finally {
    clearTimeout(timer);
  }
}

// Tries up to MAX_STYLESHEETS_FOR_DESIGN_TOKENS discovered stylesheets, IN
// THE SAME ORDER they were found in the page (never reordered — no
// same-origin/filename heuristic is applied, since none is reliable across
// arbitrary sites; see MAX_STYLESHEETS_FOR_DESIGN_TOKENS's own comment).
// Stops as soon as every field this caller still needs has been resolved —
// most real sites need only the first stylesheet checked (confirmed:
// revxforge.com resolves colors AND fonts on stylesheet #1 of 1), so this
// rarely costs more than the single-fetch case did before; the bound only
// matters for a site whose brand tokens live in a LATER stylesheet than its
// first. A field already resolved by an earlier stylesheet in the loop is
// never overwritten by a later one — first-found-in-document-order wins per
// field, mirroring the same "first usable match wins" principle this
// codebase already applies to named-candidate resolution elsewhere
// (themeResolution.js's own resolveColorExpr()). (Renamed from
// resolveDesignColorsFromStylesheets() for the same reason as
// fetchAndResolveDesignTokens() above — same single internal caller, zero
// external impact.)
async function resolveDesignTokensFromStylesheets(stylesheetUrls, fetchImpl) {
  const result = { accentColor: null, backgroundColor: null, textColor: null, bodyFontFamily: null, headingFontFamily: null };
  for (const url of stylesheetUrls.slice(0, MAX_STYLESHEETS_FOR_DESIGN_TOKENS)) {
    // Already fully resolved — no need to fetch another stylesheet.
    if (result.accentColor && result.backgroundColor && result.textColor && result.bodyFontFamily && result.headingFontFamily) break;
    const found = await fetchAndResolveDesignTokens(url, fetchImpl);
    result.accentColor = result.accentColor || found.accentColor;
    result.backgroundColor = result.backgroundColor || found.backgroundColor;
    result.textColor = result.textColor || found.textColor;
    result.bodyFontFamily = result.bodyFontFamily || found.bodyFontFamily;
    result.headingFontFamily = result.headingFontFamily || found.headingFontFamily;
  }
  return result;
}

// ---- Inline <style> tag :root custom-property extraction — the same root
// cause and same fix shape as resolveDesignColorsFromCss()/
// resolveFontsFromCss() above (a site's real brand/font tokens declared
// only as :root custom properties), applied to a THIRD real-world CSS
// delivery mechanism: a <style>...</style> block sitting directly in the
// document (confirmed on a real site, globalsdo.com — its entire
// :root { --font-body: ...; --font-display: ...; } theme block lives
// inline in <head>, with no separate .css file referencing it at all, so
// neither the inline style="..." pass (extractDesignTokens(), which only
// reads element ATTRIBUTES, never <style> TAG CONTENT) nor the external-
// stylesheet fallback (which has no stylesheetUrls entry to fetch in the
// first place) can ever see it). A <style> tag's own declared CSS is
// exactly as real/author-authoritative as an external stylesheet's — same
// :root syntax, same cascade semantics — so this reuses the identical
// regex-based parsers already built for that case
// (resolveDesignColorsFromCss()/resolveFontsFromCss(), themselves built on
// extractRootCssVariables()) rather than a second implementation.
//
// Deliberately generic: no per-site branching, no caller-specific flag —
// this lives inside extractChromeFromDom() itself, so both of this file's
// callers (the plain-fetch path and the Playwright-rendered path) get it
// automatically, with no change needed at either call site.
function collectInlineStyleCssText($) {
  const parts = [];
  $('style').each((_, el) => {
    const text = $(el).html();
    if (text) parts.push(text);
  });
  const combined = parts.join('\n');
  return combined.length > MAX_INLINE_STYLE_CSS_LENGTH ? combined.slice(0, MAX_INLINE_STYLE_CSS_LENGTH) : combined;
}

// Shared by both the plain-fetch DOM and the Playwright-rendered DOM below
// — one place that knows how to turn a loaded DOM into externalChrome,
// regardless of which mechanism produced it. Returns null when no chrome at
// all is found (the caller treats that as "nothing to capture," same
// null-means-absent convention as readSite.js's themeTokens).
//
// `fetchImpl` (optional, defaults to the real global fetch) — only ever used
// for the stylesheet-CSS-variable fallback below, and only when the
// inline-literal-based detection (detectAccentColor()/extractDesignTokens())
// found nothing; threaded through explicitly (not read from a module-level
// default) so callers/tests can inject a fake implementation, same
// convention readWebsiteSnapshot()'s own options.fetchImpl already
// established. Now async (previously synchronous) — both call sites below
// already run inside an async function, so this is a pure signature change,
// not a new async boundary for either caller.
export async function extractChromeFromDom($, normalizedUrl, fetchImpl = globalThis.fetch) {
  const header = $('header').first();
  const footer = $('footer').first();
  // Only a genuinely separate top-level <nav> is reported here — one
  // already nested inside the captured <header> (the common case, confirmed
  // on a real site) is already part of headerHtml, and reporting it again
  // would just duplicate markup for anything that renders both.
  const nav = $('nav')
    .filter((_, el) => !header.length || !$(el).closest('header').length)
    .first();

  const headerHtml = header.length ? sanitizeCapturedHtml($.html(header)) : null;
  const footerHtml = footer.length ? sanitizeCapturedHtml($.html(footer)) : null;
  const navHtml = nav.length ? sanitizeCapturedHtml($.html(nav)) : null;

  if (!headerHtml && !footerHtml && !navHtml) return null;

  const stylesheetUrls = [];
  const fontUrls = [];
  $('link[rel="stylesheet"]').each((_, el) => {
    const abs = absolutize($(el).attr('href'), normalizedUrl);
    if (!abs) return;
    (FONT_HOST_RE.test(abs) ? fontUrls : stylesheetUrls).push(abs);
  });

  let logoUrl = null;
  if (header.length) {
    logoUrl = absolutize(header.find('img').first().attr('src'), normalizedUrl);
  }
  if (!logoUrl && footer.length) {
    logoUrl = absolutize(footer.find('img').first().attr('src'), normalizedUrl);
  }

  let assetBaseUrl = null;
  try {
    assetBaseUrl = new URL(normalizedUrl).origin;
  } catch {
    // leave null — normalizedUrl was already validated by intakeWebsiteUrl()
    // upstream, so this branch is not expected to actually fire.
  }

  const uniqueStylesheetUrls = [...new Set(stylesheetUrls)];
  let accentColor = detectAccentColor([headerHtml, footerHtml, navHtml].filter(Boolean).join(' '));
  const inlineDesignTokens = extractDesignTokens($, [headerHtml, footerHtml, navHtml].filter(Boolean).join(' '));

  // Final deterministic precedence, per field, independently (documented
  // here once — every tier below implements exactly this, never an
  // arbitrary override):
  //   1. inline style="..." ATTRIBUTE on a real element (inlineDesignTokens/
  //      accentColor, above) — highest. Real CSS cascade semantics: an
  //      inline style="" attribute always wins over any selector-based rule,
  //      :root custom properties included.
  //   2. inline <style> TAG content's own :root custom properties (new,
  //      below) — checked next because it's already fully available from
  //      the SAME already-loaded document the pass above just read (zero
  //      additional network cost), and empirically a site's own inlined
  //      <head> <style> block is at least as likely to hold its real design
  //      system as a linked stylesheet is (confirmed on a real site,
  //      globalsdo.com, where it's the ONLY place the tokens exist at all).
  //   3. external <link rel="stylesheet"> CSS's own :root custom properties
  //      (existing, unchanged logic/bound/timeout) — checked last, and only
  //      for whichever fields tiers 1-2 left null; this preserves the exact
  //      existing behavior for every site with no inline <style> :root block
  //      (tier 2 contributes nothing, so tier 3 runs exactly as it always
  //      has — byte-identical to pre-this-change behavior).
  //   4. null — the renderer's own neutral fallback; never invented.
  // A field already resolved by an earlier tier is NEVER overwritten by a
  // later one (first-found-wins per field), so a more-authoritative existing
  // source can never be silently replaced by a weaker new one.
  const inlineStyleCssText = collectInlineStyleCssText($);
  const inlineStyleTokens = inlineStyleCssText
    ? { ...resolveDesignColorsFromCss(inlineStyleCssText), ...resolveFontsFromCss(inlineStyleCssText) }
    : { accentColor: null, backgroundColor: null, textColor: null, bodyFontFamily: null, headingFontFamily: null };

  accentColor = accentColor || inlineStyleTokens.accentColor;
  const afterInlineStyleTag = {
    ...inlineDesignTokens,
    backgroundColor: inlineDesignTokens.backgroundColor || inlineStyleTokens.backgroundColor,
    bodyTextColor: inlineDesignTokens.bodyTextColor || inlineStyleTokens.textColor,
    bodyFontFamily: inlineDesignTokens.bodyFontFamily || inlineStyleTokens.bodyFontFamily,
    headingFontFamily: inlineDesignTokens.headingFontFamily || inlineStyleTokens.headingFontFamily,
  };

  // Stylesheet-CSS-variable fallback — only attempted when tiers 1-2 above
  // found NOTHING at all for a given field (never a second opinion that
  // could override a real, already-resolved finding), and only when there's
  // actually a stylesheet URL already discovered above to fetch (no new
  // discovery step). Root-cause fix for a real site (revxforge.com) whose
  // brand accent/background/font-family all exist ONLY as :root custom
  // properties in its linked stylesheet — see
  // resolveDesignColorsFromCss()'s/resolveFontsFromCss()'s own comments for
  // the full investigation (colors and fonts respectively). Best-effort and
  // bounded (fetchAndResolveDesignTokens() never throws, 8s timeout per
  // stylesheet) — a failure here silently leaves accentColor/designTokens
  // exactly as they already were, the same safe degrade this file uses
  // throughout.
  const needsCssFallback =
    !accentColor ||
    (!afterInlineStyleTag.backgroundColor && !afterInlineStyleTag.bodyTextColor) ||
    (!afterInlineStyleTag.bodyFontFamily && !afterInlineStyleTag.headingFontFamily);
  let cssTokens = { accentColor: null, backgroundColor: null, textColor: null, bodyFontFamily: null, headingFontFamily: null };
  if (needsCssFallback && uniqueStylesheetUrls.length) {
    cssTokens = await resolveDesignTokensFromStylesheets(uniqueStylesheetUrls, fetchImpl);
  }
  accentColor = accentColor || cssTokens.accentColor;
  const designTokens = {
    ...afterInlineStyleTag,
    backgroundColor: afterInlineStyleTag.backgroundColor || cssTokens.backgroundColor,
    bodyTextColor: afterInlineStyleTag.bodyTextColor || cssTokens.textColor,
    bodyFontFamily: afterInlineStyleTag.bodyFontFamily || cssTokens.bodyFontFamily,
    headingFontFamily: afterInlineStyleTag.headingFontFamily || cssTokens.headingFontFamily,
  };

  return {
    headerHtml,
    navHtml,
    footerHtml,
    stylesheetUrls: uniqueStylesheetUrls,
    fontUrls: [...new Set(fontUrls)],
    logoUrl,
    assetBaseUrl,
    // Real, if best-effort — prefers a literal color found in the captured
    // chrome markup itself (detectAccentColor()); falls back to the site's
    // own linked stylesheet's :root custom properties (resolveDesignColorsFromCss())
    // only when the former found nothing. null when NEITHER source has a
    // genuinely resolvable color — never invents one, same "never invent a
    // color the site doesn't have" convention used elsewhere in this
    // codebase (renderPage.js's own theme-token handling).
    accentColor,
    // Inline-style extraction (extractDesignTokens() above) stays the
    // preferred source per-field; the stylesheet fallback only fills a
    // field that inline extraction left null. Still real-or-null throughout
    // — never a parsed-but-invented value.
    designTokens,
  };
}

// Lazily launches (and reuses, for this process's lifetime) a headless
// Chromium instance — same lazy-singleton shape as liveCheck.js's own
// getBrowser(), but a genuinely separate instance/module-level variable
// (not imported from liveCheck.js) so this file's browser lifecycle stays
// independent of live-check's, matching this codebase's small-per-file-
// helper convention rather than cross-file coupling for a shared instance.
let browserPromise = null;
async function getBrowser() {
  if (!browserPromise) {
    browserPromise = import('playwright')
      .then(({ chromium }) => chromium.launch())
      .catch((err) => {
        browserPromise = null; // don't cache a permanent failure — let the next call retry
        throw err;
      });
  }
  return browserPromise;
}

// The REAL Playwright-backed fallback — used only when a plain fetch's
// static HTML has no usable header/nav/footer at all (a genuinely
// client-rendered site with no SSR; confirmed necessary elsewhere in this
// codebase for exactly this class of site, liveCheck.js's own
// renderAndCheckContent()). Exported so readSite.js's buildExternalSiteProfile()
// can pass it explicitly as readWebsiteSnapshot()'s renderExternalChromeImpl
// option for a real project read — deliberately NOT wired as this file's
// own default (see readWebsiteSnapshot()'s own comment on that option) so
// this module never launches a real browser on its own, keeping every test
// in this file hermetic regardless of whether it exercises the fallback
// path. Never throws — a launch/navigation failure degrades to
// { chrome: null, links: [] }, same "describe what happened, don't crash
// the caller" convention as every other best-effort PSEO extraction step.
//
// Also returns `links` (same shape as extractSameOriginLinks()'s own
// return value) from the SAME rendered DOM — confirmed on real live pages
// (motsb2b.com, quickicp.com) that a client-rendered site's static HTML has
// no real navigation at all, so internal-link discovery needs the exact
// same headless-render escalation chrome capture already gets, not a
// second browser pass to get it.
export async function renderExternalChromeViaPlaywright(normalizedUrl) {
  let browser;
  try {
    browser = await getBrowser();
  } catch (err) {
    return { chrome: null, links: [], error: `headless browser unavailable: ${err.message}` };
  }

  let page;
  try {
    page = await browser.newPage();
    await page.goto(normalizedUrl, { waitUntil: 'networkidle', timeout: 20000 });
    await page.waitForTimeout(500); // let client-side rendering settle after navigation resolves
    const html = await page.content();
    const $ = cheerio.load(html);
    return { chrome: await extractChromeFromDom($, normalizedUrl), links: extractSameOriginLinks($, normalizedUrl), error: null };
  } catch (err) {
    return { chrome: null, links: [], error: `headless render failed: ${err.message}` };
  } finally {
    if (page) await page.close().catch(() => {});
  }
}

export async function readWebsiteSnapshot(input = {}, options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  // Optional — see renderExternalChromeViaPlaywright()'s own comment above
  // for why this has no default here. Only ever called when the static
  // fetch below finds no chrome at all.
  const renderExternalChromeImpl = options.renderExternalChromeImpl || null;
  const intakeResult = await intakeWebsiteUrl(input);

  if (intakeResult.status !== 'success') {
    return {
      status: 'failed',
      data: null,
      warnings: intakeResult.warnings,
      errors: intakeResult.errors,
      intake: intakeResult,
    };
  }

  const { normalizedUrl } = intakeResult.data;
  const warnings = [...intakeResult.warnings];
  const errors = [...intakeResult.errors];

  try {
    const response = await fetchImpl(normalizedUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0',
      },
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const html = await response.text();
    const $ = cheerio.load(html);

    const title = toPlainText($('title').first().text() || '');
    const description = toPlainText(
      $('meta[name="description"]').attr('content') ||
        $('meta[property="og:description"]').attr('content') ||
        ''
    );

    // Extracted BEFORE nav is stripped below — the primary site navigation
    // (usually a <nav>) is exactly where a real site's main pages are
    // linked from, so this has to run first or it'd see none of them.
    let links = extractSameOriginLinks($, normalizedUrl);

    // externalChrome is ALSO captured before the strip below (nav/svg would
    // otherwise already be gone from a captured header/footer that contains
    // them — confirmed on a real site, whose footer uses inline <svg> social
    // icons). Static HTML first; only escalate to the (real, only-if-
    // provided) Playwright fallback when EITHER signal came back empty from
    // the static fetch — not just chrome. Confirmed on real live pages that
    // a client-rendered site's static HTML has no real navigation at all
    // (the same gap that leaves externalChrome null also leaves `links`
    // empty), so this reuses the SAME rendered page/DOM for both rather
    // than a second Playwright pass.
    let externalChrome = await extractChromeFromDom($, normalizedUrl, fetchImpl);
    if ((!externalChrome || !links.length) && renderExternalChromeImpl) {
      const rendered = await renderExternalChromeImpl(normalizedUrl);
      if (rendered?.chrome && !externalChrome) {
        externalChrome = rendered.chrome;
      }
      if (Array.isArray(rendered?.links) && rendered.links.length && !links.length) {
        links = rendered.links;
      }
      if (!rendered?.chrome && !rendered?.links?.length && rendered?.error) {
        warnings.push(`could not capture site chrome/links via headless render: ${rendered.error}`);
      }
    }

    $('script, style, noscript, nav, svg, iframe').remove();

    const headings = $('h1, h2, h3')
      .map((_, el) => toPlainText($(el).text() || ''))
      .get()
      .filter(Boolean)
      .slice(0, 8);

    const fullBodyText = toPlainText($('body').text() || '');
    const textPreview = fullBodyText.length > 400 ? `${fullBodyText.slice(0, 400)}…` : fullBodyText;
    const bodyText = fullBodyText.length > MAX_BODY_TEXT_LENGTH ? `${fullBodyText.slice(0, MAX_BODY_TEXT_LENGTH)}…` : fullBodyText;

    if (!fullBodyText && !headings.length) {
      warnings.push('page loaded but no visible text or headings were found — likely a JavaScript-rendered page (only static HTML is read)');
    }

    return {
      status: 'success',
      data: {
        intake: intakeResult.data,
        title,
        description,
        headings,
        textPreview,
        bodyText,
        links,
        normalizedUrl,
        externalChrome,
      },
      warnings,
      errors,
    };
  } catch (error) {
    return {
      status: 'failed',
      data: {
        intake: intakeResult.data,
        title: '',
        description: '',
        headings: [],
        textPreview: '',
        bodyText: '',
        links: [],
        normalizedUrl,
        externalChrome: null,
      },
      warnings: [...warnings, 'could not read website content'],
      errors: [...errors, error.message || 'Failed to read website content'],
    };
  }
}
