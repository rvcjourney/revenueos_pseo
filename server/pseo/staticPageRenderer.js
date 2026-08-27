// A deterministic, framework-agnostic HTML renderer for PSEO page content
// (CLAUDE.md §16) — the counterpart to renderPage.js's renderPageTsx(), used
// in exactly two places: (1) an external GitHub publishing target
// (publishers/githubTargetPublisher.js), where the destination repo's own
// framework (Next.js, Jekyll, Hugo, a plain static site, anything) is
// unknown and can't safely be assumed the way renderPageTsx() assumes an
// LPB-generated React app's own conventions; and (2) the "optional preview"
// action (GET /api/pseo/preview/:entryId), so a preview never depends on a
// framework-specific render either. Deliberately NO Claude call — same
// "content is already written, this step is pure assembly" principle as
// renderPageTsx() itself.
//
// Output is one COMPLETE, self-contained HTML document — safe to write
// directly into any repo and safe to render directly in a sandboxed
// <iframe> for preview. Two modes (site-aware PSEO rendering pass):
// - No usable siteProfile.externalChrome (the original, still-default
//   behavior): one inline <style> block, fully self-contained, no external
//   assets, no build step — byte-identical to this file's original output.
// - A usable siteProfile.externalChrome (readSite.js's
//   buildExternalSiteProfile(), for a project with no buildable repo):
//   generated content is wrapped in the site's OWN captured header/footer
//   markup and linked to its OWN stylesheet(s), so the page visually
//   belongs to that site — the VPS/SFTP + GitHub-fallback counterpart to
//   renderPage.js's real component-import mechanism for repo-based targets.
//   Captured HTML is re-sanitized here too (sanitizeCapturedHtml(),
//   websiteSnapshot.js) as a second, defense-in-depth layer on top of
//   capture-time sanitization — never trust captured third-party HTML
//   blindly, even from this codebase's own earlier stage.

import { sanitizeCapturedHtml } from './websiteSnapshot.js';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Every [STAT: ...] marker (left in place by contentWriter.js, step 4) is a
// literal "[STAT: ...]" bracket in the writer's text — confirmed on a real
// live WordPress page, it renders as raw, visibly-broken placeholder text.
// renderPage.js already strips this before rendering; this renderer (the one
// wordpressAdapter.js and the GitHub-fallback path actually use) never did —
// a real, confirmed gap, fixed here. Same regex/behavior as renderPage.js's
// own stripStatMarkers(), duplicated rather than shared per this codebase's
// small-per-file-helper convention (CLAUDE.md §10).
function stripStatMarkers(html) {
  if (!html) return html;
  return html
    .replace(/\s*\[STAT:[^\]]*\]\s*/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([.,;:!?)])/g, '$1')
    .replace(/\(\s*\)/g, '')
    .trim();
}

// Title-cases a raw keyword/topic string into an H1-ready heading — e.g.
// "how to identify growth gaps in a manufacturing business" ->
// "How to Identify Growth Gaps in a Manufacturing Business". Standard
// AP-style title case: the first and last word are always capitalized;
// short "minor" words (articles, coordinating conjunctions, short
// prepositions) stay lowercase everywhere else. Deterministic and pure — no
// AI call, no risk of drifting from the actual primary keyword the URL slug
// is also derived from (slugifyForFile() below already uses entry.keyword
// directly; this is the same source of truth, just formatted for display).
const TITLE_CASE_MINOR_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'in', 'nor', 'of', 'on', 'or', 'so', 'the', 'to', 'up', 'yet']);

// A token that's already fully uppercase in the ORIGINAL text (e.g. "AI",
// "API", "CRM", "B2B", "SEO") is preserved exactly as written, instead of
// being lowercased then re-capitalized down to just its first letter (the
// old behavior turned "AI" into "Ai" — confirmed on a real generated page:
// keyword "AI company search" rendered as H1 "Ai Company Search"). Generic
// on purpose, no hardcoded acronym list: any word that is its own uppercase
// form AND differs from its own lowercase form (i.e. contains at least one
// letter) is treated as a deliberate acronym. A word with no letters at all
// (e.g. "2024") has toUpperCase()===toLowerCase()===itself and is correctly
// excluded, falling through to the normal path below unaffected.
function isAllCapsAcronym(word) {
  return word === word.toUpperCase() && word !== word.toLowerCase();
}

export function toTitleCase(text) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  return words
    .map((word, i) => {
      if (isAllCapsAcronym(word)) return word;
      const lower = word.toLowerCase();
      if (i !== 0 && i !== words.length - 1 && TITLE_CASE_MINOR_WORDS.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

// A URL-safe slug for the committed filename — independent of
// renderPageTsx()'s own componentName/routePath scheme, since this render
// path never touches an existing app's routing conventions at all.
export function slugifyForFile(input) {
  const base = String(input || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'page';
}

export function renderFaqHtml(faq) {
  if (!Array.isArray(faq) || !faq.length) return '';
  const items = faq
    .map(
      (f) => `
      <details class="faq-item">
        <summary><strong>${escapeHtml(f.question)}</strong></summary>
        <div class="faq-answer">${applyBodyFontSize(stripStatMarkers(f.answerHtml || ''))}</div>
      </details>`
    )
    .join('\n');
  return `
    <section class="pseo-faq">
      <h2>Frequently Asked Questions</h2>
      ${items}
    </section>`;
}

// The single authoritative FAQ source is content.faq (rendered by
// renderFaqHtml() above) — never content.sections. Confirmed root cause of a
// real production bug (a live WordPress page with TWO "Frequently Asked
// Questions" headings): contentWriter.js's own blueprint occasionally
// included an FAQ-shaped outline entry (e.g. "Frequently Asked Questions
// About X"), which got written as a normal body section and rendered here
// alongside the real content.faq array. contentWriter.js's
// filterOutlineSections() now drops this at generation time so it should
// never reach this renderer for new content — this filter is the second,
// defense-in-depth layer (this renderer previously had NO such filter at
// all, unlike renderPage.js's own equivalent, which is the reason this
// exact bug reached WordPress specifically) so an older/malformed blueprint
// still renders correctly.
const FAQ_HEADING_RE = /frequently asked questions|^faqs?$/i;

function filterFaqLikeSections(sections) {
  const all = Array.isArray(sections) ? sections : [];
  return all.filter((s) => !FAQ_HEADING_RE.test((s?.heading || '').trim()));
}

function renderFaqJsonLd(faq) {
  if (!Array.isArray(faq) || !faq.length) return '';
  const stripTags = (html) => String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faq.map((f) => ({
      '@type': 'Question',
      name: f.question,
      acceptedAnswer: { '@type': 'Answer', text: stripTags(f.answerHtml) },
    })),
  };
  // Escape "<" the same way renderPage.js's safeJsonLd() does, so a literal
  // "</script>" inside the JSON can never close the tag early.
  return `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`;
}

function buildCtaHtml(cta) {
  if (!cta) return '';
  return `
    <section class="pseo-cta">
      ${cta.headline ? `<h2>${escapeHtml(cta.headline)}</h2>` : ''}
      ${applyBodyFontSize(stripStatMarkers(cta.bodyHtml || ''))}
      ${cta.primaryActionPath ? `<a class="pseo-cta-button" href="${escapeHtml(cta.primaryActionPath)}">Learn more</a>` : ''}
    </section>`;
}

// Body/content font size — WordPress live-testing found generated article
// text reads too small. renderContentBodyHtml() (below) is what actually
// becomes a WordPress post's `content` field, and it previously emitted
// PLAIN semantic HTML with no styling at all: the `pseo-*` class names on
// each element have no matching CSS anywhere (WordPress never sees this
// module's own <style> block, only renderStaticHtmlPage()'s standalone pages
// do), so body text rendered at whatever size the destination site's OWN
// theme happens to default paragraphs to — genuinely unstyled, not merely
// "small". Since we can't and shouldn't touch a destination site's theme
// CSS globally, this wraps the generated body in one inline-styled
// container instead — scoped to exactly this generated content, nothing
// else on the page. Font-size only; headings are deliberately NOT resized
// here (kept at whatever size the destination theme already renders them),
// matching the explicit "increase body copy, leave heading hierarchy alone"
// requirement. `!important` is used ONLY on the two rules that would
// otherwise silently lose to many themes' own more-specific
// `.entry-content p` (or similar) selectors — inline styles alone are not
// always specific enough to win that fight, and a scoped font-size bump
// that a theme's own CSS quietly overrides would ship as no fix at all.
const PSEO_BODY_FONT_SIZE = '1.125rem'; // ~18px — a real, noticeable step up from the ~16px browser/theme default
const PSEO_BODY_LINE_HEIGHT = '1.75';
const PSEO_CONTENT_INLINE_STYLE = `font-size:${PSEO_BODY_FONT_SIZE};line-height:${PSEO_BODY_LINE_HEIGHT};`;
const PSEO_PARAGRAPH_INLINE_STYLE = `font-size:${PSEO_BODY_FONT_SIZE} !important;line-height:${PSEO_BODY_LINE_HEIGHT} !important;`;

// Applies the scoped body-copy sizing directly to every <p>/<li> in a chunk
// of already-generated HTML (contentWriter.js's own output — lead/section
// bodies/FAQ answers), rather than relying only on the wrapping container's
// inline style to cascade — a theme with its own `.entry-content p{font-size:...}`
// rule can otherwise still win over an ancestor's plain (non-!important)
// inline style. Deliberately untouched: headings (h2/h3/h4), <a>, <strong>,
// <em> — sizing/hierarchy for those stays exactly as the destination theme
// already renders them.
function applyBodyFontSize(html) {
  if (!html) return html;
  return html
    .replace(/<p(\s[^>]*)?>/gi, (match, attrs) => `<p${attrs || ''} style="${PSEO_PARAGRAPH_INLINE_STYLE}">`)
    .replace(/<li(\s[^>]*)?>/gi, (match, attrs) => `<li${attrs || ''} style="${PSEO_PARAGRAPH_INLINE_STYLE}">`);
}

// Body-only HTML — no <html>/<head>/<style> wrapper, and deliberately NO
// repeated <h1> for the title (unlike renderStaticHtmlPage() below) — for a
// destination that already renders its own page chrome and title from
// separate fields, e.g. a WordPress post: post.title carries the title,
// post.content carries only this (server/pseo/publishers/wordpressAdapter.js,
// the "Final Stage: Deployment Integration" work). Reuses renderFaqHtml()
// above and the same CTA assembly renderStaticHtmlPage() itself uses, so
// there's still only one place that knows how to turn contentWriter.js's
// output shape into FAQ/CTA HTML — never a third, hand-copied version.
//
// Deliberately does NOT accept a `siteProfile` parameter (site-aware PSEO
// rendering pass) — WordPress's own active theme already supplies the
// site's header/nav/footer/branding for every post regardless of what
// content this function produces, so injecting siteProfile.externalChrome's
// captured header/footer HTML here would duplicate WordPress's own chrome,
// not preserve it. externalChrome.designTokens is also always null today
// (websiteSnapshot.js deliberately doesn't fetch/parse third-party CSS
// content in this pass, see its own comment), so there's nothing real yet
// for even an optional content-area color-coordination mode to consume —
// adding an unused parameter for that now would be speculative. If
// designTokens is ever populated in a future pass, this signature is the
// place to extend, not before.
export function renderContentBodyHtml(content = {}) {
  // Never rendered — removed per explicit client direction: no free-standing
  // paragraph between the H1 (the WordPress post title) and the first H2
  // section, regardless of content. contentWriter.js no longer generates
  // content.answerFirst either (always null going forward), but this stays
  // unconditional so an OLDER already-saved entry that still has a real
  // value here also stops showing it the next time this page is
  // re-rendered/republished.
  const leadHtml = '';
  const sectionsHtml = filterFaqLikeSections(content.sections)
    .map((s) => {
      const level = ['h2', 'h3', 'h4'].includes(s.level) ? s.level : 'h2';
      return `<section class="pseo-section">\n<${level}>${escapeHtml(s.heading)}</${level}>\n${applyBodyFontSize(stripStatMarkers(s.bodyHtml || ''))}\n</section>`;
    })
    .join('\n');
  const body = [leadHtml, sectionsHtml, renderFaqHtml(content.faq), buildCtaHtml(content.cta)].filter(Boolean).join('\n');
  // The wrapping div's own inline font-size/line-height is a second,
  // belt-and-suspenders layer (covers anything applyBodyFontSize() didn't
  // touch, e.g. FAQ answer <p>s not routed through it) — never the sole
  // mechanism, since it alone can lose to a more specific theme selector.
  return `<div style="${PSEO_CONTENT_INLINE_STYLE}">\n${body}\n</div>`;
}

// siteProfile.externalChrome is only usable when there's at least a header
// or footer to wrap content with — a stylesheet/logo alone isn't reason
// enough to abandon the safe, fully self-contained fallback template.
function usableExternalChrome(siteProfile) {
  const chrome = siteProfile?.externalChrome;
  if (!chrome) return null;
  return chrome.headerHtml || chrome.footerHtml ? chrome : null;
}

function buildChromeStylesheetLinks(chrome) {
  const urls = [...(chrome.stylesheetUrls || []), ...(chrome.fontUrls || [])];
  return urls.map((url) => `<link rel="stylesheet" href="${escapeHtml(url)}" />`).join('\n');
}

// Renders one entry's already-written content (contentWriter.js's output
// shape — see CLAUDE.md §14: meta/answerFirst/sections/faq/cta) into a
// complete HTML page. Never throws — a missing/malformed piece degrades to
// an empty section rather than failing the whole render, same "content is
// what it is, render what's there" convention as renderPageTsx().
//
// `siteProfile` is optional (site-aware PSEO rendering pass) — see this
// file's own header comment for the two modes this produces.
export function renderStaticHtmlPage({ content = {}, entry = {}, companyName, siteProfile = null }) {
  // `title` (the <title> tag / meta title / JSON-LD headline) can stay
  // AI-written/SEO-optimized — that's a legitimate separate concern. The H1
  // is a DIFFERENT value: it must reliably be the primary keyword/topic
  // (entry.keyword), never an AI-generated field that could drift from it —
  // the same source of truth slugifyForFile() below already uses for the
  // URL. See toTitleCase()'s own comment above.
  const title = content?.meta?.title || entry?.keyword || 'Untitled Page';
  const h1Title = toTitleCase(entry?.keyword) || title;
  const description = content?.meta?.description || '';
  const fileSlug = slugifyForFile(entry?.keyword || title);

  const sectionsHtml = filterFaqLikeSections(content.sections)
    .map((s) => {
      const level = ['h2', 'h3', 'h4'].includes(s.level) ? s.level : 'h2';
      return `<section class="pseo-section">\n<${level}>${escapeHtml(s.heading)}</${level}>\n${stripStatMarkers(s.bodyHtml || '')}\n</section>`;
    })
    .join('\n');

  const ctaHtml = content.cta
    ? `
    <section class="pseo-cta">
      ${content.cta.headline ? `<h2>${escapeHtml(content.cta.headline)}</h2>` : ''}
      ${stripStatMarkers(content.cta.bodyHtml || '')}
      ${content.cta.primaryActionPath ? `<a class="pseo-cta-button" href="${escapeHtml(content.cta.primaryActionPath)}">Learn more</a>` : ''}
    </section>`
    : '';

  const publishedAt = new Date().toISOString();
  const articleJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: title,
    description,
    datePublished: publishedAt,
    ...(companyName ? { author: { '@type': 'Organization', name: companyName }, publisher: { '@type': 'Organization', name: companyName } } : {}),
  };

  const chrome = usableExternalChrome(siteProfile);

  if (chrome) {
    // Site-aware mode: wrap generated content in the site's OWN captured
    // header/footer, link its OWN stylesheet(s)/font(s) instead of the
    // generic inline template, and resolve any remaining relative URLs
    // left in the captured markup (and the generated content's own
    // internal-link paths, correctly — both belong to the same destination
    // site) via a single <base> tag rather than rewriting every href/src by
    // hand. Captured HTML is re-sanitized here too (sanitizeCapturedHtml(),
    // websiteSnapshot.js) as a second, defense-in-depth layer — never trust
    // captured third-party HTML blindly, even from this codebase's own
    // earlier stage.
    const headerHtml = sanitizeCapturedHtml(chrome.headerHtml || '');
    const footerHtml = sanitizeCapturedHtml(chrome.footerHtml || '');
    const stylesheetLinks = buildChromeStylesheetLinks(chrome);
    const baseTag = chrome.assetBaseUrl ? `<base href="${escapeHtml(chrome.assetBaseUrl)}/" />` : '';

    const html = `<!doctype html>
<html lang="en">
<head>
${baseTag}
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}" />
<script type="application/ld+json">${JSON.stringify(articleJsonLd).replace(/</g, '\\u003c')}</script>
${renderFaqJsonLd(content.faq)}
${stylesheetLinks}
<style>
  /* Only the generated-content region is styled here — the site's own
     linked stylesheet(s) above already style the captured header/footer,
     and this must never override that (no :root/body-level rules here,
     unlike the fallback template below). */
  .pseo-generated-content { max-width: 760px; margin: 0 auto; padding: 3rem 1.5rem 4rem; font-size: 1.125rem; line-height: 1.75; }
  .pseo-generated-content .pseo-hero { border-left: 3px solid #6366f1; padding-left: 1rem; margin-bottom: 2.5rem; }
  .pseo-generated-content .pseo-hero h1 { font-size: clamp(1.75rem, 4vw, 2.5rem); margin: 0 0 1rem; }
  .pseo-generated-content .pseo-section { margin: 2.5rem 0; }
  .pseo-generated-content .pseo-section h2 { font-size: 1.5rem; border-bottom: 2px solid #e2e8f0; padding-bottom: 0.4rem; }
  .pseo-generated-content .pseo-section h3 { font-size: 1.2rem; }
  .pseo-generated-content .pseo-faq { margin-top: 3rem; }
  .pseo-generated-content .faq-item { border: 1px solid #e2e8f0; border-radius: 0.75rem; padding: 0.9rem 1.1rem; margin-bottom: 0.75rem; }
  .pseo-generated-content .faq-item summary { cursor: pointer; font-weight: 600; }
  .pseo-generated-content .faq-answer { margin-top: 0.6rem; }
  .pseo-generated-content .pseo-cta { margin-top: 3rem; padding: 2rem; border-radius: 1rem; background: rgba(99, 102, 241, 0.08); text-align: center; }
  .pseo-generated-content .pseo-cta-button { display: inline-block; margin-top: 1rem; padding: 0.7rem 1.6rem; border-radius: 999px; background: #4f46e5; color: #fff; text-decoration: none; font-weight: 600; }
</style>
</head>
<body>
${headerHtml}
<main class="pseo-generated-content">
  <div class="pseo-hero">
    <h1>${escapeHtml(h1Title)}</h1>
  </div>
  ${sectionsHtml}
  ${renderFaqHtml(content.faq)}
  ${ctaHtml}
</main>
${footerHtml}
</body>
</html>`;

    return { html, fileSlug, title, usedExternalChrome: true };
  }

  // Fallback — fully self-contained, byte-identical to this function's
  // original (pre-site-aware-rendering) output. Every existing caller with
  // no siteProfile, or a siteProfile with no usable externalChrome (e.g.
  // githubTargetPublisher.js's own fallback path when repo structure can't
  // be detected, or an external site whose chrome couldn't be captured at
  // all), keeps getting exactly this.
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}" />
<script type="application/ld+json">${JSON.stringify(articleJsonLd).replace(/</g, '\\u003c')}</script>
${renderFaqJsonLd(content.faq)}
<style>
  :root { color-scheme: light; }
  /* Body copy size — previously unset, inheriting the ~16px browser
     default, which read small next to the deliberately large heading sizes
     below. Headings all already set their own explicit font-size (h1/h2/h3
     rules further down), so raising the shared body base size here only
     affects paragraphs/lists/FAQ answers/CTA copy — heading sizes are
     completely unaffected by this cascade. */
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #1e293b; background: #ffffff; font-size: 1.125rem; line-height: 1.75; }
  .pseo-page { max-width: 760px; margin: 0 auto; padding: 3rem 1.5rem 4rem; }
  .pseo-hero { border-left: 3px solid #6366f1; padding-left: 1rem; margin-bottom: 2.5rem; }
  .pseo-hero h1 { font-size: clamp(1.75rem, 4vw, 2.5rem); margin: 0 0 1rem; }
  .pseo-section { margin: 2.5rem 0; }
  .pseo-section h2 { font-size: 1.5rem; border-bottom: 2px solid #e2e8f0; padding-bottom: 0.4rem; }
  .pseo-section h3 { font-size: 1.2rem; }
  .pseo-faq { margin-top: 3rem; }
  .faq-item { border: 1px solid #e2e8f0; border-radius: 0.75rem; padding: 0.9rem 1.1rem; margin-bottom: 0.75rem; }
  .faq-item summary { cursor: pointer; font-weight: 600; }
  .faq-answer { margin-top: 0.6rem; color: #334155; }
  .pseo-cta { margin-top: 3rem; padding: 2rem; border-radius: 1rem; background: #eef2ff; text-align: center; }
  .pseo-cta-button { display: inline-block; margin-top: 1rem; padding: 0.7rem 1.6rem; border-radius: 999px; background: #4f46e5; color: #fff; text-decoration: none; font-weight: 600; }
  .pseo-meta { color: #64748b; font-size: 0.85rem; margin-bottom: 0.5rem; }
</style>
</head>
<body>
<main class="pseo-page">
  <div class="pseo-meta">Published ${escapeHtml(publishedAt.slice(0, 10))}${companyName ? ` &middot; ${escapeHtml(companyName)}` : ''}</div>
  <div class="pseo-hero">
    <h1>${escapeHtml(h1Title)}</h1>
  </div>
  ${sectionsHtml}
  ${renderFaqHtml(content.faq)}
  ${ctaHtml}
</main>
</body>
</html>`;

  return { html, fileSlug, title };
}
