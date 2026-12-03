import { readContentPreferences, presentationCapabilities } from './contentPreferences.js';

// TOC / CTA presentation for every renderer (static HTML, WordPress body,
// React/Vite TSX, Next.js). Pure — no I/O.
//
// resolvePresentation() turns the project's saved content preferences plus
// the AUTHORITATIVE publishing method into the effective layout for one
// render; unsupported or incompatible choices degrade to existing behavior
// with a note (logged by the caller). When isDefaultPresentation() is true
// every renderer keeps its existing code path byte-for-byte.
//
// The HTML builders below are used directly by the static and WordPress
// renderers and via dangerouslySetInnerHTML by the React/Next.js ones, so
// the markup and CSS are identical everywhere.

export function resolvePresentation(project, method, content) {
  const prefs = readContentPreferences(project) || {};
  const caps = presentationCapabilities(method);
  const notes = [];
  let toc = prefs.toc?.placement || 'default';
  if (!caps.toc[toc]) {
    notes.push(`TOC "${toc}" not supported for ${method} — using default`);
    toc = 'default';
  }
  let cta = prefs.cta?.placement || 'default';
  if (!caps.ctaPlacement[cta]) {
    notes.push(`CTA "${cta}" not supported for ${method} — placed at end of article`);
    cta = 'end';
  }
  // A floating button or interactive answers need somewhere real to go:
  // content.cta.primaryActionPath is the verified contact destination
  // (contentWriter.js resolveContactDestination, applied per publish) or
  // null when none could be verified.
  const hasDestination = Boolean(safeHref(content?.cta?.primaryActionPath));
  if (cta === 'below-toc' && !(toc === 'left' || toc === 'right')) {
    notes.push('CTA below the TOC needs a left or right sidebar TOC — using the end-of-article CTA');
    cta = 'end';
  }
  if (cta === 'below-toc' && !hasDestination) {
    notes.push('CTA below the TOC needs a verified contact destination — none found, showing the end-of-article CTA without a link');
    cta = 'end';
  }
  if (cta === 'floating' && !hasDestination) {
    notes.push('floating CTA needs a verified contact destination — none found, showing the end-of-article CTA without a link');
    cta = 'end';
  }
  let ctaMode = 'standard';
  if (prefs.cta?.mode === 'interactive') {
    if (!hasDestination) notes.push('interactive CTA needs a verified contact destination — none found, using standard CTA');
    else if (validInteractive(content?.cta?.interactive)) ctaMode = 'interactive';
    else notes.push('interactive CTA requested but no verified questions are saved for this page — using standard CTA');
  }
  return { toc, cta, ctaMode, notes };
}

export function isDefaultPresentation(p) {
  return !p || (p.toc === 'default' && (p.cta === 'default' || p.cta === 'end') && p.ctaMode !== 'interactive');
}

export function hasSidebar(p) {
  return Boolean(p) && (p.toc === 'left' || p.toc === 'right');
}

function validInteractive(interactive) {
  return Array.isArray(interactive?.questions) && interactive.questions.some((q) => q?.question && Array.isArray(q.choices) && q.choices.length);
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Anchor ids for headings that the sidebar TOC links to.
export function makeHeadingIdFactory() {
  const used = new Set();
  return (text) => {
    const base =
      String(text || '')
        .toLowerCase()
        .replace(/&[a-z]+;/g, ' ')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80) || 'section';
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return id;
  };
}

// Same-site relative paths or https URLs only.
function safeHref(href) {
  const h = String(href || '').trim();
  if (h.startsWith('/') && !h.startsWith('//')) return h;
  try {
    return new URL(h).protocol === 'https:' ? h : null;
  } catch {
    return null;
  }
}

// `pageHref`: prefix for each fragment link. Empty (plain "#id") unless the
// page has a <base href> pointing elsewhere (static site-wrapped pages),
// where "#id" would resolve against the base (the site homepage) — then the
// page's own public path keeps every link on this article.
export function buildTocNavHtml(entries, { pageHref = '' } = {}) {
  if (!Array.isArray(entries) || !entries.length) return '';
  const items = entries.map((e) => `<li><a href="${escapeHtml(pageHref)}#${escapeHtml(e.id)}">${escapeHtml(e.text)}</a></li>`).join('');
  return `<nav class="pseo-toc-nav" aria-label="On this page"><p class="pseo-toc-title">On this page</p><ol>${items}</ol></nav>`;
}

export function buildInteractiveHtml(interactive) {
  if (!validInteractive(interactive)) return '';
  const blocks = interactive.questions
    .filter((q) => q?.question && Array.isArray(q.choices))
    .map((q) => {
      const choices = q.choices
        .map((c) => {
          const href = safeHref(c?.path);
          return href && c?.label ? `<li><a href="${escapeHtml(href)}">${escapeHtml(c.label)}</a></li>` : '';
        })
        .join('');
      return choices ? `<div class="pseo-cta-question"><p class="pseo-cta-q">${escapeHtml(q.question)}</p><ul class="pseo-cta-choices">${choices}</ul></div>` : '';
    })
    .join('');
  return blocks ? `<div class="pseo-cta-questions">${blocks}</div>` : '';
}

// The CTA as a compact card (sidebar) or a full end-of-article card when
// interactive. `bodyHtml` is the already-generated CTA body from the
// pipeline's own content (contentWriter.js), never LLM HTML from this step.
export function buildCtaCardHtml(cta, { interactive = false, buttonLabel = 'Learn more', className = 'pseo-cta-card', includeBody = true, includeButton = true } = {}) {
  if (!cta) return '';
  const href = includeButton ? safeHref(cta.primaryActionPath) : null;
  return `<div class="${className}">${cta.headline ? `<p class="pseo-cta-card-title">${escapeHtml(cta.headline)}</p>` : ''}${includeBody && cta.bodyHtml ? `<div class="pseo-cta-card-body">${cta.bodyHtml}</div>` : ''}${interactive ? buildInteractiveHtml(cta.interactive) : ''}${href ? `<a class="pseo-cta-card-button" href="${escapeHtml(href)}">${escapeHtml(buttonLabel)}</a>` : ''}</div>`;
}

// `side`: the floating button sits on the side away from a left TOC so the
// two sticky elements never overlap (default bottom-left).
export function buildFloatingCtaHtml(cta, buttonLabel = 'Learn more', { side = 'left' } = {}) {
  const href = safeHref(cta?.primaryActionPath);
  if (!href) return '';
  const headline = String(cta?.headline || '').trim();
  const label = headline && headline.length <= 40 ? headline : buttonLabel;
  return `<a class="pseo-floating-cta${side === 'right' ? ' pseo-floating-cta--right' : ''}" href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
}

// The sidebar column: the TOC box, plus — for the 'below-toc' placement — a
// separate compact CTA card underneath it (a sibling, never inside the TOC
// box). The column is sticky, so both stay on screen while scrolling; the
// end-of-article CTA is kept as well. Button text: the planner's short
// reader question (cta.prompt, e.g. "Looking to generate more qualified B2B
// leads?"), else the CTA headline. Hidden where there is no side column.
export function buildAsideCtaHtml(cta) {
  const href = safeHref(cta?.primaryActionPath);
  if (!href) return '';
  const label = String(cta?.prompt || '').trim() || String(cta?.headline || '').trim() || 'Talk to our team';
  return `<div class="pseo-aside-cta"><a class="pseo-aside-cta-button" href="${escapeHtml(href)}">${escapeHtml(label)}</a></div>`;
}

export function buildSidebarHtml(presentation, tocNavHtml, cta) {
  return presentation?.cta === 'below-toc' ? `${tocNavHtml}${buildAsideCtaHtml(cta)}` : tocNavHtml;
}

// Wraps the article in the sidebar layout. `asideHtml` = buildSidebarHtml().
export function wrapWithSidebar(side, asideHtml, mainHtml) {
  return `<div class="pseo-layout-shell"><div class="pseo-layout pseo-layout--${side === 'right' ? 'right' : 'left'}"><aside class="pseo-aside">${asideHtml}</aside><div class="pseo-main">${mainHtml}</div></div></div>`;
}

// Theme-relative colours for borders and subtle panel fills. They are mixed
// from the element's own text colour (currentColor) instead of fixed light-
// theme greys, so a TOC/CTA card reads correctly on a dark site, a light
// site, and a site with a light/dark toggle (the TOC was a white #fff box
// with the dark site's light inherited text on quickhowl.com). A browser
// without color-mix() drops the declaration: the border falls back to its
// default (currentColor) and the background to transparent, both readable.
export const THEME_LINE = 'color-mix(in srgb, currentColor 18%, transparent)';
export const THEME_WASH = 'color-mix(in srgb, currentColor 5%, transparent)';

// Scoped CSS for the layout pieces. Link rules use a repeated class so they
// outrank each renderer's own article link styling (e.g. the static
// template's `scope a:not(...)` underline rule) without !important. `hardened` (WordPress) uses !important
// and neutralises theme wrappers that break position:sticky — only on pages
// that contain this layout (body:has(...)), never site-wide.
export function buildLayoutCss(scope, { accent = '#27272a', hardened = false } = {}) {
  const i = hardened ? ' !important' : '';
  const s = (sel) => sel.split(',').map((x) => `${scope} ${x.trim()}`).join(',');
  const ancestorReset = hardened
    ? `body:has(${scope} .pseo-layout) :is(.site,.site-content,.content-area,.site-main,main,article,.entry,.entry-content,.post-content,.page-content,.elementor,.elementor-widget-container,.elementor-element,.e-con,.e-con-inner,.wp-block-post-content,.is-layout-constrained,.is-layout-flow){overflow:visible !important;contain:none !important;transform:none !important}
body:has(${scope} .pseo-layout) :is(.entry-content,.post-content,.elementor-widget-container){max-width:none !important}
`
    : '';
  return `${ancestorReset}${s('.pseo-layout-shell')}{container-type:inline-size${i};width:100%${i}}
${s('.pseo-layout')}{display:grid${i};gap:2.5rem${i};align-items:start${i};max-width:1180px${i};margin:0 auto${i}}
${s('.pseo-layout--left')}{grid-template-columns:240px minmax(0,1fr)${i}}
${s('.pseo-layout--right')}{grid-template-columns:minmax(0,1fr) 240px${i}}
${s('.pseo-layout--right > .pseo-aside')}{order:2${i}}
${s('.pseo-main')}{min-width:0${i}}
${s('.pseo-aside')}{position:sticky${i};top:6rem${i};display:flex${i};flex-direction:column${i};gap:1rem${i};max-height:calc(100vh - 7.5rem)${i};overflow:auto${i}}
${s('.pseo-toc-nav')}{flex:0 1 auto${i};min-height:0${i};overflow:auto${i};border:1px solid ${THEME_LINE}${i};border-radius:10px${i};padding:1rem 1.1rem${i};background:transparent${i};color:inherit${i}}
${s('.pseo-toc-title')}{margin:0 0 .6rem${i};font-size:.75rem${i};font-weight:700${i};letter-spacing:.06em${i};text-transform:uppercase${i};color:inherit${i};opacity:.7${i}}
${s('.pseo-toc-nav ol')}{margin:0${i};padding-left:1.1rem${i};list-style:decimal${i}}
${s('.pseo-toc-nav li')}{margin:.35rem 0${i};font-size:.9rem${i};line-height:1.4${i}}
${s('.pseo-toc-nav.pseo-toc-nav a')}{color:inherit${i};text-decoration:none${i}}
${s('.pseo-toc-nav.pseo-toc-nav a:hover')}{color:${accent}${i};text-decoration:underline${i}}
${s('.pseo-aside-cta')}{flex:none${i}}
${s('a.pseo-aside-cta-button.pseo-aside-cta-button')}{display:block${i};padding:.85rem 1rem${i};border-radius:10px${i};background:${accent}${i};color:#fff${i};font-weight:700${i};font-size:.95rem${i};line-height:1.35${i};text-align:center${i};text-decoration:none${i};box-shadow:0 6px 18px rgba(0,0,0,.12)${i}}
${s('a.pseo-aside-cta-button.pseo-aside-cta-button:hover')}{filter:brightness(1.08)${i};text-decoration:none${i}}
${s('.pseo-cta-card, .pseo-cta-interactive')}{border:1px solid ${THEME_LINE}${i};border-radius:10px${i};padding:1.1rem 1.2rem${i};background:${THEME_WASH}${i};color:inherit${i}}
${s('.pseo-cta-interactive')}{margin-top:3rem${i};padding:2rem${i}}
${s('.pseo-cta-card-title')}{margin:0 0 .5rem${i};font-weight:700${i};font-size:1.05rem${i};line-height:1.35${i}}
${s('.pseo-cta-card-body p')}{margin:0 0 .6rem${i};font-size:.92rem${i};line-height:1.55${i}}
${s('a.pseo-cta-card-button.pseo-cta-card-button')}{display:inline-block${i};margin-top:.75rem${i};padding:.65rem 1.25rem${i};border-radius:9999px${i};background:${accent}${i};color:#fff${i};font-weight:700${i};font-size:.9rem${i};text-decoration:none${i}}
${s('.pseo-cta-question')}{margin:.9rem 0${i}}
${s('.pseo-cta-q')}{margin:0 0 .45rem${i};font-weight:600${i};font-size:.95rem${i}}
${s('.pseo-cta-choices')}{display:flex${i};flex-wrap:wrap${i};gap:.4rem${i};margin:0${i};padding:0${i};list-style:none${i}}
${s('.pseo-cta-choices.pseo-cta-choices a')}{display:inline-block${i};padding:.35rem .8rem${i};border:1.5px solid ${accent}${i};border-radius:9999px${i};color:${accent}${i};font-size:.85rem${i};font-weight:600${i};text-decoration:none${i}}
${s('h2[id], h3[id], h4[id]')}{scroll-margin-top:6rem${i}}
@container (max-width: 860px){${s('.pseo-layout, .pseo-layout--left, .pseo-layout--right')}{grid-template-columns:minmax(0,1fr)${i}}${s('.pseo-layout--right > .pseo-aside')}{order:0${i}}${s('.pseo-aside')}{position:static${i};max-height:none${i}}${s('.pseo-aside-cta')}{display:none${i}}${s('.pseo-toc-nav')}{overflow:visible${i}}}
${buildFloatingCtaCss(accent)}`;
}

// The floating CTA is placed OUTSIDE the article container (a fixed element
// must not depend on, or be clipped by, the article's wrappers), so its rules
// are not scoped to the article — the class is unique to this pipeline, and
// the positioning declarations are !important so host-site link styles
// cannot turn it back into an inline link.
export function buildFloatingCtaCss(accent = '#27272a') {
  return `a.pseo-floating-cta.pseo-floating-cta{position:fixed !important;left:1.25rem !important;right:auto !important;bottom:1.25rem !important;top:auto !important;z-index:2147483000 !important;display:inline-block !important;max-width:calc(100vw - 2.5rem);padding:.85rem 1.4rem;border-radius:9999px;background:${accent};color:#fff;font-weight:700;font-size:.95rem;line-height:1.3;text-decoration:none;box-shadow:0 8px 24px rgba(0,0,0,.18)}
a.pseo-floating-cta.pseo-floating-cta--right{left:auto !important;right:1.25rem !important}
@media (max-width: 640px){a.pseo-floating-cta.pseo-floating-cta,a.pseo-floating-cta.pseo-floating-cta--right{left:1rem !important;right:1rem !important;text-align:center}}
`;
}
