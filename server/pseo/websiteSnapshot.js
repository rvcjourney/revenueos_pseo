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

export async function readWebsiteSnapshot(input = {}, options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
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
      },
      warnings: [...warnings, 'could not read website content'],
      errors: [...errors, error.message || 'Failed to read website content'],
    };
  }
}
