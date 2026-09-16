// Intelligent-regenerate support — turns an entry's CURRENT (about-to-be-
// replaced) generated_content into automatic revision notes and a compact
// structural summary, so a user-triggered "Regenerate" can meaningfully
// improve the previous page even when the user leaves feedback blank.
//
// Deliberately reuses seoValidation.js's validatePage() as the actual
// "what's wrong with this page" engine — no second, hand-rolled quality
// heuristic. That module already checks everything this feature's own spec
// asks for (SEO/meta requirements, GEO/AEO structure, heading hierarchy,
// FAQ quality/coverage, duplicate content/FAQ across the project's other
// pages, internal linking, word count against the entry's own selected
// target) — this file's only job is running it against the OLD content
// before regeneration starts, and shaping the result into revisionNotes the
// existing content-generation prompts (contentWriter.js/pagePlanner.js's
// formatRevisionNotesBlock()) already know how to consume.
import { validatePage } from './seoValidation.js';

// `entry`/`project` are the full rows already in scope wherever this is
// called (publishEntry.js). `siteProfile`/`companyDataText` are cheap,
// no-Claude reads the caller already has to make anyway for the real
// regeneration that follows — passed in rather than re-fetched here, so
// this analysis pass costs nothing beyond the validation logic itself.
// `knowledgeBase` is deliberately NOT threaded through — extracting it
// calls Claude, and this analysis pass exists specifically to avoid extra
// AI cost before the real regeneration (which extracts its own fresh
// Knowledge Base anyway); validatePage()'s entity-level factual checks
// simply don't run here, same degrade-gracefully convention documented on
// validatePage() itself.
export function analyzePreviousPage({ entry, project, siteProfile, companyDataText, existingPublishedPages, wordCountTarget }) {
  const content = entry?.generated_content;
  const blueprint = entry?.page_blueprint;

  if (!content) {
    // Nothing to analyze — the entry has never been generated before (a
    // "Regenerate" click on an entry with no prior content is really just a
    // first generation). No automatic notes, no structural summary; the
    // caller's own feedback (if any) is still used on its own.
    return { structuralSummary: null, automaticNotes: [] };
  }

  let automaticNotes = [];
  try {
    const validation = validatePage({
      content,
      blueprint,
      siteProfile,
      entry,
      companyDataText,
      knowledgeBase: null,
      existingPublishedPages,
      resourceMap: project?.resource_map,
      wordCountTarget,
    });
    automaticNotes = validation.issues || [];
    console.log(
      `[pseo:regenerate-analysis] analyzed previous content for entryId=${entry.id} — score=${validation.score} issues=${automaticNotes.length}`
    );
  } catch (err) {
    // A broken analyzer must never block a regenerate request — same
    // "advisory-on-crash" convention publishEntry.js already uses around
    // its own validatePage() call.
    console.error('[pseo:regenerate-analysis] validatePage() failed while analyzing the previous page — continuing with structural notes only:', err);
  }

  // Compact structural summary — headings/questions/CTA/word count only,
  // NEVER full section bodies. Deliberately small: dumping the entire old
  // page into every regeneration prompt would be real, unnecessary token
  // cost for marginal benefit over just naming what existed and asking the
  // model not to repeat it.
  const sections = Array.isArray(content.sections) ? content.sections : [];
  const faq = Array.isArray(content.faq) ? content.faq : [];
  const structuralSummary = {
    previousTitle: content.meta?.title || null,
    // Both renderers (renderPage.js/staticPageRenderer.js) derive the
    // page's actual rendered H1 from entry.keyword directly, never
    // content.meta.title — this is genuinely what a reader saw as the H1.
    previousH1: entry?.keyword || null,
    sectionHeadings: sections.map((s) => s?.heading).filter(Boolean),
    faqQuestions: faq.map((f) => f?.question).filter(Boolean),
    ctaHeadline: content.cta?.headline || null,
    wordCountEstimate: content.wordCountEstimate || null,
  };

  // A standing instruction, always included whenever there IS a previous
  // page — distinct from automaticNotes (specific, checkable defects the
  // validator actually found): the model must know this is a genuine
  // regeneration, not a first write, and must actively avoid reproducing
  // the previous structure verbatim (this feature's own explicit
  // requirement) even on a page that otherwise scored well.
  const regenerationContextNote =
    `This page is being REGENERATED because the previous version was not satisfactory to the user. Do not simply reproduce its structure or wording — genuinely improve it.` +
    (structuralSummary.sectionHeadings.length
      ? ` Previous section headings were: ${structuralSummary.sectionHeadings.join(' | ')}. A different structure/angle is welcome where it serves the page better, not just reworded versions of the same headings.`
      : '');

  return { structuralSummary, automaticNotes: [regenerationContextNote, ...automaticNotes] };
}

// Combines the automatic analysis above with OPTIONAL free-text user
// feedback into the final revisionNotes array threaded into
// getContentForEntry() -> planPage()/writePageContent(). The user's own
// words are always ADDITIONAL input, appended after the automatic notes —
// never a replacement for them, and never the sole driver when present.
// This is what makes both halves of this feature's core requirement true:
// blank feedback still carries real, specific improvement notes (the
// automatic ones), and provided feedback is combined with, not instead of,
// them.
export function buildRegenerationRevisionNotes({ automaticNotes, feedback }) {
  const notes = [...(automaticNotes || [])];
  const trimmedFeedback = typeof feedback === 'string' ? feedback.trim() : '';
  if (trimmedFeedback) {
    notes.push(`User-requested change for this regeneration: ${trimmedFeedback}`);
  }
  return notes;
}
