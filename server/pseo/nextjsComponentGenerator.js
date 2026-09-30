// Renders a PSEO entry's saved content into a native Next.js page file.
// Pure and deterministic (no Claude call, no I/O) — same "must always
// compile" contract as renderPage.js: every dynamic value is embedded via
// JSON.stringify, never raw template interpolation, so quotes/backticks/`${`
// inside generated content can never break the file.
//
// Chrome (header/footer) comes for free: App Router wraps every page in the
// repo's own root app/layout.tsx, and Pages Router in its own _app — so the
// generated page never imports the site's components itself.

import { sanitizeReferences, referenceLabel, isReferencesHeading, REFERENCES_HEADING } from './sourceClassifier.js';

const ROUTE_PREFIX = 'pseo';

export function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'page';
}

export function slugToComponentName(slug) {
  const pascal = slug
    .split('-')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('');
  return /^[0-9]/.test(pascal) ? `Page${pascal}Page` : `${pascal}Page`;
}

// Next.js resolves app/ and src/app/ (or pages/ and src/pages/) — src/ is
// only used when the root-level directory doesn't exist. App Router wins
// when both exist, matching Next.js's own precedence for a given route.
// Returns null when this isn't recognizably a Next.js repo layout.
export function detectNextjsLayout(paths) {
  const list = paths || [];
  const hasDir = (dir) => list.some((p) => p.startsWith(`${dir}/`));
  const has = (re) => list.some((p) => re.test(p));
  const typescript = list.some((p) => /(^|\/)tsconfig\.json$/.test(p));

  const appDir = ['app', 'src/app'].find((d) => has(new RegExp(`^${d.replace('/', '\\/')}/(layout|page)\\.(tsx|ts|jsx|js)$`)));
  if (appDir) return { routerType: 'app', baseDir: appDir, typescript };

  const pagesDir = ['pages', 'src/pages'].find(hasDir);
  if (pagesDir) return { routerType: 'pages', baseDir: pagesDir, typescript };

  return null;
}

export function getNextjsPagePaths(layout, slug) {
  const ext = layout.typescript ? 'tsx' : 'jsx';
  const filePath =
    layout.routerType === 'app'
      ? `${layout.baseDir}/${ROUTE_PREFIX}/${slug}/page.${ext}`
      : `${layout.baseDir}/${ROUTE_PREFIX}/${slug}.${ext}`;
  return { filePath, routePath: `/${ROUTE_PREFIX}/${slug}` };
}

function stripStatMarkers(html) {
  return String(html || '').replace(/\s*\[STAT:[^\]]*\]/gi, '');
}

const j = (v) => JSON.stringify(v ?? '');

function html(tag, value, className) {
  const cls = className ? ` className=${j(className)}` : '';
  return `<${tag}${cls} dangerouslySetInnerHTML={{ __html: ${j(stripStatMarkers(value))} }} />`;
}

function isFaqHeading(heading) {
  return /frequently asked questions|^faqs?$/i.test(String(heading || '').trim());
}

const PAGE_CSS = `
.pseo-page{max-width:48rem;margin:0 auto;padding:7rem 1rem 3rem;line-height:1.7}
.pseo-page h1{font-size:clamp(1.9rem,4vw,2.6rem);line-height:1.2;margin:0 0 1.25rem}
.pseo-page h2{font-size:clamp(1.4rem,3vw,1.8rem);margin:2.5rem 0 .75rem}
.pseo-page h3{font-size:1.2rem;margin:1.75rem 0 .5rem}
.pseo-page p{margin:0 0 1rem}
.pseo-page ul,.pseo-page ol{margin:0 0 1rem 1.25rem}
.pseo-page a{text-decoration:underline}
.pseo-lead{font-size:1.1rem;font-style:italic;border-left:3px solid currentColor;padding-left:1rem;margin-bottom:2rem;opacity:.9}
.pseo-faq details{border:1px solid rgba(127,127,127,.3);border-radius:.75rem;padding:.9rem 1.1rem;margin-bottom:.75rem}
.pseo-faq summary{cursor:pointer;font-weight:600}
.pseo-references{margin-top:2.5rem}
.pseo-ref-list{list-style:none;padding:0;margin:0}
.pseo-ref-list li{margin:0 0 .5rem;line-height:1.5}
.pseo-ref-type{opacity:.65;font-size:.85em}
.pseo-cta{margin-top:3rem;padding:2rem;border-radius:1.25rem;border:1px solid rgba(127,127,127,.3)}
.pseo-cta-button{display:inline-block;margin-top:1rem;padding:.75rem 1.5rem;border-radius:999px;font-weight:700;text-decoration:none!important;border:2px solid currentColor}
`.trim();

function buildJsonLd({ content, companyName }) {
  const meta = content?.meta || {};
  const blocks = [];
  const article = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: meta.title || '',
    description: meta.description || '',
    datePublished: new Date().toISOString(),
  };
  if (companyName) {
    article.author = { '@type': 'Organization', name: companyName };
    article.publisher = { '@type': 'Organization', name: companyName };
  }
  blocks.push(article);
  const faq = (content?.faq || []).filter((f) => f?.question && f?.answerHtml);
  if (faq.length) {
    blocks.push({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faq.map((f) => ({
        '@type': 'Question',
        name: f.question,
        acceptedAnswer: { '@type': 'Answer', text: stripStatMarkers(f.answerHtml).replace(/<[^>]+>/g, '').trim() },
      })),
    });
  }
  // `<` escaped so a literal closing script tag in content can't end the block early.
  return blocks.map((b) => JSON.stringify(b).replace(/</g, '\\u003c'));
}

function buildBody({ content, entry }) {
  const meta = content?.meta || {};
  const title = meta.title || entry?.keyword || '';
  const sections = (content?.sections || []).filter((s) => !isFaqHeading(s?.heading) && !isReferencesHeading(s?.heading));
  const references = sanitizeReferences(content?.references);
  const faq = (content?.faq || []).filter((f) => f?.question && f?.answerHtml);
  const cta = content?.cta || {};

  const lines = [];
  lines.push(`<h1>{${j(title)}}</h1>`);
  if (content?.answerFirst) lines.push(html('div', content.answerFirst, 'pseo-lead'));
  for (const s of sections) {
    const level = ['h2', 'h3'].includes(s.level) ? s.level : 'h2';
    lines.push(`<section>`);
    if (s.heading) lines.push(`  <${level}>{${j(s.heading)}}</${level}>`);
    lines.push(`  ${html('div', s.bodyHtml)}`);
    lines.push(`</section>`);
  }
  if (faq.length) {
    lines.push(`<section className="pseo-faq">`);
    lines.push(`  <h2>Frequently Asked Questions</h2>`);
    for (const f of faq) {
      lines.push(`  <details>`);
      lines.push(`    <summary>{${j(f.question)}}</summary>`);
      lines.push(`    ${html('div', f.answerHtml)}`);
      lines.push(`  </details>`);
    }
    lines.push(`</section>`);
  }
  if (references.length) {
    lines.push(`<section className="pseo-references">`);
    lines.push(`  <h2>{${j(REFERENCES_HEADING)}}</h2>`);
    lines.push(`  <ul className="pseo-ref-list">`);
    for (const r of references) {
      lines.push(
        `    <li><a href={${j(r.url)}} target="_blank" rel="noopener noreferrer nofollow">{${j(r.title)}}</a>{" "}<span className="pseo-ref-type">{${j(`(${referenceLabel(r.type)})`)}}</span></li>`
      );
    }
    lines.push(`  </ul>`);
    lines.push(`</section>`);
  }
  if (cta.headline || cta.body) {
    const href = typeof cta.primaryActionPath === 'string' && cta.primaryActionPath.startsWith('/') ? cta.primaryActionPath : '/contact';
    lines.push(`<section className="pseo-cta">`);
    if (cta.headline) lines.push(`  <h2>{${j(cta.headline)}}</h2>`);
    if (cta.body) lines.push(`  ${html('div', cta.body)}`);
    lines.push(`  <a className="pseo-cta-button" href={${j(href)}}>{${j(cta.primaryActionLabel || 'Get in touch')}}</a>`);
    lines.push(`</section>`);
  }
  return lines.map((l) => `      ${l}`).join('\n');
}

// Returns { componentName, filePath, routePath, code }.
export function generateNextjsPage({ layout, slug, content, entry, companyName, canonicalUrl }) {
  const componentName = slugToComponentName(slug);
  const { filePath, routePath } = getNextjsPagePaths(layout, slug);
  const meta = content?.meta || {};
  const title = meta.title || entry?.keyword || '';
  const description = meta.description || '';
  const jsonLd = buildJsonLd({ content, companyName });
  const scripts = jsonLd
    .map((ld) => `      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ${j(ld)} }} />`)
    .join('\n');
  const style = `      <style dangerouslySetInnerHTML={{ __html: ${j(PAGE_CSS)} }} />`;
  const body = buildBody({ content, entry });

  let code;
  if (layout.routerType === 'app') {
    const metadata = { title, description, ...(canonicalUrl ? { alternates: { canonical: canonicalUrl } } : {}) };
    code = `// Generated by PSEO Agent — edits will be overwritten on re-publish.
export const metadata = ${JSON.stringify(metadata, null, 2)};

export default function ${componentName}() {
  return (
    <main className="pseo-page">
${style}
${scripts}
${body}
    </main>
  );
}
`;
  } else {
    code = `// Generated by PSEO Agent — edits will be overwritten on re-publish.
import Head from 'next/head';

export default function ${componentName}() {
  return (
    <>
      <Head>
        <title>{${j(title)}}</title>
        <meta name="description" content={${j(description)}} />
${canonicalUrl ? `        <link rel="canonical" href={${j(canonicalUrl)}} />\n` : ''}      </Head>
      <main className="pseo-page">
${style}
${scripts}
${body}
      </main>
    </>
  );
}
`;
  }

  return { componentName, filePath, routePath, code };
}
