import * as cheerio from 'cheerio';
import { intakeWebsiteUrl } from './websiteUrlIntake.js';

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
// a real repo). Deliberately does NOT fetch/parse the linked stylesheets'
// own CSS content, and deliberately does NOT attempt a full color/typography
// token extraction (`designTokens` stays null in this pass) — the captured
// <link rel="stylesheet"> reference alone already carries the site's real
// colors/fonts through into a generated page without this codebase needing
// to re-derive them; parsing third-party CSS content is real added scope
// this feature doesn't need to work.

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

// Shared by both the plain-fetch DOM and the Playwright-rendered DOM below
// — one place that knows how to turn a loaded DOM into externalChrome,
// regardless of which mechanism produced it. Returns null when no chrome at
// all is found (the caller treats that as "nothing to capture," same
// null-means-absent convention as readSite.js's themeTokens).
function extractChromeFromDom($, normalizedUrl) {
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

  return {
    headerHtml,
    navHtml,
    footerHtml,
    stylesheetUrls: [...new Set(stylesheetUrls)],
    fontUrls: [...new Set(fontUrls)],
    logoUrl,
    assetBaseUrl,
    // Deliberately not fetched/parsed in this pass — see module comment.
    designTokens: null,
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
// { chrome: null }, same "describe what happened, don't crash the caller"
// convention as every other best-effort PSEO extraction step.
export async function renderExternalChromeViaPlaywright(normalizedUrl) {
  let browser;
  try {
    browser = await getBrowser();
  } catch (err) {
    return { chrome: null, error: `headless browser unavailable: ${err.message}` };
  }

  let page;
  try {
    page = await browser.newPage();
    await page.goto(normalizedUrl, { waitUntil: 'networkidle', timeout: 20000 });
    await page.waitForTimeout(500); // let client-side rendering settle after navigation resolves
    const html = await page.content();
    const $ = cheerio.load(html);
    return { chrome: extractChromeFromDom($, normalizedUrl), error: null };
  } catch (err) {
    return { chrome: null, error: `headless render failed: ${err.message}` };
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
    const links = extractSameOriginLinks($, normalizedUrl);

    // externalChrome is ALSO captured before the strip below (nav/svg would
    // otherwise already be gone from a captured header/footer that contains
    // them — confirmed on a real site, whose footer uses inline <svg> social
    // icons). Static HTML first; only escalate to the (real, only-if-
    // provided) Playwright fallback when nothing was found here at all.
    let externalChrome = extractChromeFromDom($, normalizedUrl);
    if (!externalChrome && renderExternalChromeImpl) {
      const rendered = await renderExternalChromeImpl(normalizedUrl);
      if (rendered?.chrome) {
        externalChrome = rendered.chrome;
      } else if (rendered?.error) {
        warnings.push(`could not capture site chrome via headless render: ${rendered.error}`);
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
