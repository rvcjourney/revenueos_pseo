import { useEffect, useRef, useState, useCallback } from 'react';
import { useParams, useLocation } from 'react-router-dom';
import {
  Loader2,
  CheckCircle2,
  XCircle,
  Circle,
  Eye,
  GitBranch,
  Server,
  ExternalLink,
  X,
  RotateCcw,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  Pencil,
  Sparkles,
  Square,
  PauseCircle,
} from 'lucide-react';
import {
  fetchAutoRunStatus,
  fetchPseoPreview,
  fetchPublishTargets,
  publishPseoEntry,
  resumeAutoRunPseo,
  stopPseoRun,
  fetchEntryContent,
  saveEntryContent,
  regenerateEntrySection,
} from '../api.js';
import { formatExactTimestamp } from '../lib/formatTimestamp.js';
import Field from '../components/ui/Field.jsx';
import PseoAgentLayout from '../components/pseo-agent/PseoAgentLayout.jsx';
import Card from '../components/ui/Card.jsx';
import Badge from '../components/ui/Badge.jsx';
import Button from '../components/ui/Button.jsx';
import Skeleton from '../components/ui/Skeleton.jsx';
import EmptyState from '../components/EmptyState.jsx';

const POLL_MS = 4000;

// generation_status -> { label, tone, Icon } — lpb_pseo_entries.
// generation_status enum: idle/queued/generating/generated/publishing/
// committed/live/failed.
//
// FIX (live-testing finding): 'committed' and 'live' previously shared the
// exact same CheckCircle2 icon, differing only by badge color (approved
// indigo vs. live green) — easy to misread as "basically the same, both
// done" at a glance. They are NOT the same: 'committed' means the publish
// call itself succeeded but independent live verification never confirmed
// the public URL within its timeout (publishEntry.js's
// decidePublishVerificationOutcome()) — the page may or may not actually be
// reachable. Now uses a distinct AlertTriangle icon and a label that says so
// directly, so the difference is visible without having to read the amber
// detail note underneath (EntryRow already shows entry.generation_error for
// a 'committed' row — that detail line is unchanged, this only fixes the
// badge itself misreading as an equivalent success).
// 'verifying', 'stopped', 'verification_failed' are newer additions to the
// generation_status enum (server/pseo/autoRunner.js/liveCheck.js) —
// 'verifying' is the up-to-8-minute live-confirmation window that used to be
// indistinguishable from the much faster 'publishing' commit step; 'stopped'
// is a deliberate user-requested pause (server/pseo/runCancellation.js),
// never a failure; 'verification_failed' is a DEFINITIVE, non-retryable
// verification failure (e.g. a reproduced 404/client-side-routing-not-found)
// as opposed to 'committed', which only ever means "timed out, inconclusive".
const STATUS_META = {
  idle: { label: 'Queued', tone: 'neutral', Icon: Circle },
  queued: { label: 'Queued', tone: 'neutral', Icon: Circle },
  generating: { label: 'Generating…', tone: 'running', Icon: Loader2, spin: true },
  generated: { label: 'Generated', tone: 'approved', Icon: CheckCircle2 },
  publishing: { label: 'Publishing…', tone: 'running', Icon: Loader2, spin: true },
  verifying: { label: 'Verifying…', tone: 'running', Icon: Loader2, spin: true },
  committed: { label: 'Committed, not confirmed live', tone: 'approved', Icon: AlertTriangle },
  verification_failed: { label: 'Verification failed', tone: 'failed', Icon: XCircle },
  live: { label: 'Live', tone: 'live', Icon: CheckCircle2 },
  stopped: { label: 'Stopped', tone: 'neutral', Icon: PauseCircle },
  failed: { label: 'Failed', tone: 'failed', Icon: XCircle },
};

const PREVIEWABLE_STATUSES = new Set([
  'generated',
  'publishing',
  'verifying',
  'committed',
  'verification_failed',
  'live',
  'stopped',
  'failed',
]);
// Used for the polling loop's "has every page stopped moving" check —
// includes 'stopped'/'verification_failed' since neither will ever change on
// its own without the user acting. Deliberately NOT the same set used for
// doneCount/isComplete below (see DONE_STATUSES) — 'stopped' must still make
// the existing "Resume run" affordance appear, which only happens when
// isComplete is false.
const TERMINAL_STATUSES = new Set(['committed', 'verification_failed', 'live', 'stopped', 'failed']);
// "This page won't move again without a resume/re-publish, AND it's not
// merely paused" — deliberately excludes 'stopped', so a project sitting at
// 'stopped' still reads as an incomplete run (stoppedEarly stays true below),
// which is what makes the existing "Resume run" button appear and correctly
// reuse resumeAutoRunPseo() for a user-initiated stop, not just a crash.
const DONE_STATUSES = new Set(['committed', 'verification_failed', 'live', 'failed']);
// A process is actively running for an entry in any of these states — drives
// the per-entry Stop button's visibility.
const ACTIVE_STATUSES = new Set(['generating', 'publishing', 'verifying']);
// An entry with SOME completed work to build on (content generated, or a
// previous publish attempt) that isn't currently mid-flight — offered a
// resume/continue/re-publish action.
const RESUMABLE_STATUSES = new Set(['generated', 'committed', 'verification_failed', 'stopped', 'failed']);

// Distinguishes what a resume/continue/re-publish click should say it will
// do, per CLAUDE.md's "clearly distinguish Regenerate vs Edit vs Re-publish
// vs Resume/Continue" requirement — a user stopped mid-generation has
// nothing to publish yet (Continue), while one stopped mid-publish/verify
// already has content and possibly a commit to build on (Re-publish).
function resumeActionLabel(entry) {
  if (entry.generation_status === 'failed') return 'Retry Page';
  if (entry.generation_status === 'generated') return 'Continue';
  if (entry.generation_status === 'stopped') {
    return entry.stopped_at_stage === 'generating' ? 'Continue' : 'Re-publish';
  }
  return 'Re-publish';
}

// Describes a connected target in a method-agnostic way — the 4 publishing
// methods have completely different config shapes (github: owner/repo,
// wordpress: siteUrl, vercel: projectId, vps: sshHost), so there's no single
// field name that fits all of them the way `.config.owner/.config.repo`
// used to assume back when GitHub was the only possible source method.
function describeTarget(target) {
  if (!target) return null;
  const c = target.config || {};
  if (target.method === 'github') return c.owner && c.repo ? `${c.owner}/${c.repo}` : null;
  if (target.method === 'wordpress') return c.siteUrl || null;
  if (target.method === 'vercel') return c.projectName || c.projectId || null;
  if (target.method === 'vps') return c.sshHost || c.host || null;
  return null;
}

// A publish-target connection (github source, or a vercel/vps/wordpress
// deployment) maps to exactly one Workflow Progress stage state:
//   - no row at all yet -> 'pending' (never attempted)
//   - lpb_pseo_publish_targets.status === 'verified' -> 'done'
//   - lpb_pseo_publish_targets.status === 'failed' -> 'failed'
//   - anything else (a row exists but isn't resolved yet) -> 'active'
//
// FIX (root cause of the "Additional deployment connected (wordpress)" step
// getting stuck): saveAndVerifyPublishTarget() (server/pseo/
// publishTargets.js) never actually leaves a row in a genuine "pending"
// state — it verifies synchronously, in the same request, and always writes
// either 'verified' or 'failed'. This page used to only ever distinguish
// target.connected (true/false) -> 'done'/'active', with no 'failed' case at
// all, so a target whose connection attempt had already permanently failed
// rendered identically to one that was still (supposedly) in progress -- an
// endless spinner with no way to ever reach a terminal state in the UI, even
// though the backend had already finished and recorded the real outcome.
function targetStageState(target) {
  if (!target) return 'pending';
  if (target.status === 'verified') return 'done';
  if (target.status === 'failed') return 'failed';
  return 'active';
}

// Visual-only pass (Lovable reference, PSEO Agent shell/redesign project,
// Phase 3): a connected vertical timeline — same grammar as
// components/ui/ActivityFeed.jsx's dot-on-a-line pattern — instead of a
// bare icon list, so a multi-step pipeline actually reads as one connected
// sequence. `state`/the state->icon/color mapping is unchanged logic, only
// restyled with the semantic tokens from tailwind.config.js.
function StageRow({ label, state, isLast }) {
  // state: 'done' | 'active' | 'pending' | 'failed'
  const Icon = state === 'done' ? CheckCircle2 : state === 'failed' ? XCircle : state === 'active' ? Loader2 : Circle;
  const color = state === 'done' ? 'text-success' : state === 'failed' ? 'text-danger' : state === 'active' ? 'text-warning' : 'text-slate-300';
  const ring = state === 'done' ? 'ring-success-soft' : state === 'failed' ? 'ring-danger-soft' : state === 'active' ? 'ring-warning-soft' : 'ring-slate-100';
  return (
    <div className="relative flex items-start gap-3 pb-5 last:pb-0">
      {!isLast && <span className="absolute left-[11px] top-6 bottom-0 w-px bg-slate-200" />}
      <span className={`relative z-10 shrink-0 rounded-full ring-4 ${ring} bg-white`}>
        <Icon className={`w-[22px] h-[22px] ${color} ${state === 'active' ? 'animate-spin' : ''}`} />
      </span>
      <span className={`text-sm pt-0.5 ${state === 'pending' ? 'text-slate-400' : 'text-slate-800'}`}>{label}</span>
    </div>
  );
}

function PreviewModal({ entryId, keyword, onClose }) {
  const [html, setHtml] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchPseoPreview(entryId)
      .then((data) => {
        if (!cancelled) setHtml(data.html);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [entryId]);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-white rounded-2xl shadow-xl w-full max-w-3xl h-[85vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
          <span className="text-sm font-medium text-slate-700 truncate pr-4">Preview — {keyword}</span>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700" aria-label="Close preview">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="flex-1 bg-slate-50">
          {error && <p className="p-4 text-sm text-red-600">{error}</p>}
          {!error && !html && (
            <div className="flex items-center justify-center h-full">
              <Loader2 className="w-5 h-5 text-slate-400 animate-spin" />
            </div>
          )}
          {html && <iframe title="Page preview" srcDoc={html} className="w-full h-full border-0" sandbox="" />}
        </div>
      </div>
    </div>
  );
}

// A single regenerate-able piece: an instruction box + "Regenerate with AI"
// button (server/pseo/pseoRoutes.js's POST /regenerate-section) sitting under
// a raw-HTML textarea for the piece's own body. Deliberately raw HTML, not a
// rich editor — matches this codebase's own established page-editor
// convention (a textarea, not a WYSIWYG). onRegenerated receives the FULL
// merged content object the backend returns; the caller replaces its whole
// local `content` state with it rather than splicing just this piece back in.
function RegeneratableField({ label, value, onChange, entryId, sectionId, onRegenerated, rows = 4 }) {
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleRegenerate() {
    if (!instruction.trim()) return;
    setBusy(true);
    setError('');
    try {
      const result = await regenerateEntrySection({ entryId, sectionId, instruction: instruction.trim() });
      onRegenerated(result.content);
      setInstruction('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1.5">
      <Field as="textarea" label={label} rows={rows} value={value || ''} onChange={onChange} className="font-mono text-xs" />
      <div className="flex items-center gap-2">
        <input
          type="text"
          placeholder="e.g. make this shorter, add a stat about..."
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          disabled={busy}
          className="flex-1 rounded-lg border-slate-300 text-xs placeholder:text-slate-400 focus:border-indigo-500 focus:ring-indigo-500 disabled:bg-slate-50"
        />
        <Button size="md" variant="secondary" loading={busy} disabled={!instruction.trim()} onClick={handleRegenerate} className="!px-3 !py-1.5 !text-xs">
          <Sparkles className="w-3 h-3" /> Regenerate
        </Button>
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}

function EditModal({ entryId, keyword, onClose, onSavedContent }) {
  const [content, setContent] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchEntryContent(entryId)
      .then((data) => {
        if (!cancelled) setContent(data.content);
      })
      .catch((err) => !cancelled && setLoadError(err.message));
    return () => {
      cancelled = true;
    };
  }, [entryId]);

  function updateField(path, value) {
    setSaved(false);
    setContent((prev) => {
      const next = { ...prev };
      if (path === 'metaTitle') next.meta = { ...next.meta, title: value };
      else if (path === 'metaDescription') next.meta = { ...next.meta, description: value };
      else if (path === 'answerFirst') next.answerFirst = value;
      else if (path === 'ctaHeadline') next.cta = { ...next.cta, headline: value };
      else if (path === 'ctaBody') next.cta = { ...next.cta, bodyHtml: value };
      return next;
    });
  }

  function updateSection(index, value) {
    setSaved(false);
    setContent((prev) => {
      const sections = [...(prev.sections || [])];
      sections[index] = { ...sections[index], bodyHtml: value };
      return { ...prev, sections };
    });
  }

  function updateFaq(index, value) {
    setSaved(false);
    setContent((prev) => {
      const faq = [...(prev.faq || [])];
      faq[index] = { ...faq[index], answerHtml: value };
      return { ...prev, faq };
    });
  }

  function handleRegenerated(mergedContent) {
    setSaved(false);
    setContent(mergedContent);
  }

  async function handleSave() {
    setSaving(true);
    setSaveError('');
    try {
      await saveEntryContent(entryId, content);
      setSaved(true);
      onSavedContent(content);
    } catch (err) {
      setSaveError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
          <span className="text-sm font-medium text-slate-700 truncate pr-4">Edit page — {keyword}</span>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700" aria-label="Close editor">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {loadError && <p className="text-sm text-red-600">{loadError}</p>}
          {!loadError && !content && (
            <div className="flex items-center justify-center h-32">
              <Loader2 className="w-5 h-5 text-slate-400 animate-spin" />
            </div>
          )}

          {content && (
            <>
              <Field label="Meta title" value={content.meta?.title || ''} onChange={(e) => updateField('metaTitle', e.target.value)} />
              <Field
                as="textarea"
                rows={2}
                label="Meta description"
                value={content.meta?.description || ''}
                onChange={(e) => updateField('metaDescription', e.target.value)}
              />

              <RegeneratableField
                label="Opening paragraph (answer-first)"
                value={content.answerFirst}
                onChange={(e) => updateField('answerFirst', e.target.value)}
                entryId={entryId}
                sectionId="answerFirst"
                onRegenerated={handleRegenerated}
              />

              {(content.sections || []).map((s, i) => (
                <RegeneratableField
                  key={i}
                  label={`Section: ${s.heading}`}
                  value={s.bodyHtml}
                  onChange={(e) => updateSection(i, e.target.value)}
                  entryId={entryId}
                  sectionId={`section:${i}`}
                  onRegenerated={handleRegenerated}
                  rows={6}
                />
              ))}

              {(content.faq || []).map((f, i) => (
                <RegeneratableField
                  key={i}
                  label={`FAQ: ${f.question}`}
                  value={f.answerHtml}
                  onChange={(e) => updateFaq(i, e.target.value)}
                  entryId={entryId}
                  sectionId={`faq:${i}`}
                  onRegenerated={handleRegenerated}
                  rows={3}
                />
              ))}

              <Field label="CTA headline" value={content.cta?.headline || ''} onChange={(e) => updateField('ctaHeadline', e.target.value)} />
              <Field
                as="textarea"
                rows={2}
                label="CTA body"
                value={content.cta?.bodyHtml || ''}
                onChange={(e) => updateField('ctaBody', e.target.value)}
                className="font-mono text-xs"
              />
            </>
          )}
        </div>

        {content && (
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-t border-slate-100">
            <div className="text-xs">
              {saveError && <span className="text-red-600">{saveError}</span>}
              {saved && !saveError && <span className="text-emerald-600">Saved.</span>}
            </div>
            <Button size="md" loading={saving} onClick={handleSave}>
              Save changes
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function EntryRow({ entry, index, onRetry, retrying, retryError, onStop, stopping, expanded, onToggleExpand }) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const meta = STATUS_META[entry.generation_status] || STATUS_META.idle;
  const Icon = meta.Icon;
  const canPreview = PREVIEWABLE_STATUSES.has(entry.generation_status);
  const hasNotes = entry.seo_notes || entry.geo_notes || entry.aeo_notes;
  const isActive = ACTIVE_STATUSES.has(entry.generation_status);
  const isResumable = RESUMABLE_STATUSES.has(entry.generation_status);
  const liveSince = entry.generation_status === 'live' ? formatExactTimestamp(entry.published_at) : null;
  const lastEdited = formatExactTimestamp(entry.last_edited_at);

  return (
    <div className="py-4 border-b border-slate-100 last:border-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <p className="text-xs font-medium text-slate-400">Page {index + 1}</p>
            {entry.page_type && <span className="text-[10px] uppercase tracking-wide text-slate-300">{entry.page_type}</span>}
          </div>
          <p className="text-sm font-semibold text-slate-900 truncate">{entry.keyword}</p>
          {entry.topic && <p className="text-xs text-slate-500 truncate">{entry.topic}</p>}
        </div>
        <Badge tone={meta.tone} className="shrink-0">
          <Icon className={`w-3 h-3 mr-1 inline ${meta.spin ? 'animate-spin' : ''}`} />
          {meta.label}
        </Badge>
      </div>

      {entry.generation_status === 'failed' && entry.generation_error && (
        <p className="text-xs text-red-600 mt-2 break-words">{entry.generation_error}</p>
      )}
      {entry.generation_status === 'committed' && (
        <div className="mt-2">
          {/* Live-testing finding: "Committed" alone read as success to a
              non-technical user. This plain-language line, always shown for
              a committed entry (not just when there's a technical error
              string), makes the distinction from "Live" explicit without
              changing the badge itself. The raw generation_error below it
              still carries the specific reason for anyone who wants it. */}
          <p className="text-xs text-amber-700 font-medium">Published, but we could not confirm the page is publicly live yet.</p>
          {entry.generation_error && <p className="text-xs text-amber-600 mt-0.5 break-words">{entry.generation_error}</p>}
        </div>
      )}
      {entry.generation_status === 'verification_failed' && (
        <div className="mt-2">
          {/* Distinct from 'committed' above — this is a DEFINITIVE failure
              (e.g. a reproduced 404), not an inconclusive timeout, so it
              never suggests "wait and check again." */}
          <p className="text-xs text-red-700 font-medium">Published — verification failed.</p>
          {entry.generation_error && <p className="text-xs text-red-600 mt-0.5 break-words">{entry.generation_error}</p>}
        </div>
      )}
      {entry.generation_status === 'stopped' && (
        <p className="text-xs text-slate-500 mt-2">
          Stopped at:{' '}
          <span className="font-medium text-slate-700">
            {entry.stopped_at_stage === 'generating' ? 'Generating' : entry.stopped_at_stage === 'verifying' ? 'Verifying' : 'Publishing'}
          </span>
        </p>
      )}
      {retryError && <p className="text-xs text-red-600 mt-2 break-words">{retryError}</p>}

      {(liveSince || lastEdited) && (
        <p className="text-[11px] text-slate-400 mt-1.5">
          {liveSince && <span>Live since: {liveSince}</span>}
          {liveSince && lastEdited && <span className="mx-1.5">·</span>}
          {lastEdited && <span>Last edited: {lastEdited}</span>}
        </p>
      )}

      <div className="flex items-center gap-3 mt-2 flex-wrap">
        {canPreview && (
          <button
            type="button"
            onClick={() => setPreviewOpen(true)}
            className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700"
          >
            <Eye className="w-3.5 h-3.5" /> Preview
          </button>
        )}
        {canPreview && (
          <button
            type="button"
            onClick={() => setEditOpen(true)}
            className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700"
          >
            <Pencil className="w-3.5 h-3.5" /> Edit
          </button>
        )}
        {entry.live_url && (
          <a
            href={entry.live_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-700"
          >
            <ExternalLink className="w-3.5 h-3.5" /> View live page
          </a>
        )}
        {isActive && (
          <button
            type="button"
            disabled={stopping}
            onClick={onStop}
            className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-700 disabled:opacity-50"
          >
            <Square className="w-3 h-3" /> {stopping ? 'Stopping…' : 'Stop'}
          </button>
        )}
        {isResumable && (
          <button
            type="button"
            disabled={retrying}
            onClick={onRetry}
            className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:text-amber-800 disabled:opacity-50"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} /> {retrying ? 'Working…' : resumeActionLabel(entry)}
          </button>
        )}
        {hasNotes && (
          <button
            type="button"
            onClick={onToggleExpand}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-slate-600 ml-auto"
          >
            {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />} Strategy notes
          </button>
        )}
      </div>

      {expanded && hasNotes && (
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs bg-slate-50 rounded-lg p-3">
          {entry.seo_notes && (
            <div>
              <p className="font-medium text-slate-600 mb-0.5">SEO</p>
              <p className="text-slate-500">{entry.seo_notes}</p>
            </div>
          )}
          {entry.geo_notes && (
            <div>
              <p className="font-medium text-slate-600 mb-0.5">GEO (AI answers)</p>
              <p className="text-slate-500">{entry.geo_notes}</p>
            </div>
          )}
          {entry.aeo_notes && (
            <div>
              <p className="font-medium text-slate-600 mb-0.5">AEO (featured snippets)</p>
              <p className="text-slate-500">{entry.aeo_notes}</p>
            </div>
          )}
        </div>
      )}

      {previewOpen && <PreviewModal entryId={entry.id} keyword={entry.keyword} onClose={() => setPreviewOpen(false)} />}
      {editOpen && (
        <EditModal entryId={entry.id} keyword={entry.keyword} onClose={() => setEditOpen(false)} onSavedContent={() => {}} />
      )}
    </div>
  );
}

export default function PseoAgentRun() {
  const { id: projectId } = useParams();
  const location = useLocation();
  const [data, setData] = useState(null);
  const [publishTargets, setPublishTargets] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [warnings] = useState(location.state?.warnings || []);
  const [warningsDismissed, setWarningsDismissed] = useState(false);
  const [expandedIds, setExpandedIds] = useState(new Set());
  const [retryingId, setRetryingId] = useState(null);
  const [retryErrors, setRetryErrors] = useState({});
  const [resuming, setResuming] = useState(false);
  const [resumeError, setResumeError] = useState('');
  const [stoppingId, setStoppingId] = useState(null); // a specific entry's own Stop button
  const [stoppingRun, setStoppingRun] = useState(false); // the page-level Stop button
  const [stopError, setStopError] = useState('');
  const timerRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const result = await fetchAutoRunStatus(projectId);
      setData(result);
      setLoadError('');
      return result;
    } catch (err) {
      setLoadError(err.message);
      return null;
    }
  }, [projectId]);

  const loadPublishTargets = useCallback(async () => {
    try {
      const targets = await fetchPublishTargets(projectId);
      setPublishTargets(targets);
      return targets;
    } catch {
      setPublishTargets((prev) => prev ?? []);
      return null;
    }
  }, [projectId]);

  // Polls while the run is active (or hasn't reported in yet at all), stops
  // once the server confirms it's no longer running AND every page has
  // reached a terminal state. Handles a page refresh/reload gracefully:
  // state is entirely server-side (lpb_pseo_entries.generation_status), so
  // re-mounting this component just resumes polling from whatever the DB
  // currently shows.
  //
  // FIX: publishTargets (which drives the "Publishing connected"/"Additional
  // deployment connected" Workflow Progress steps) used to be fetched exactly
  // ONCE, in a separate mount-only effect, and was never included in this
  // poll loop at all. saveAndVerifyPublishTarget() (server/pseo/
  // publishTargets.js) is fully synchronous — it always resolves a target row
  // to status 'verified' or 'failed' within the single connect request, never
  // leaving it 'pending' in the database — so a target row that still reads
  // as "not connected" here was never a real long-running backend process;
  // it was this page showing a stale snapshot from whenever it happened to
  // first mount (e.g. before a deployment connection made on a different
  // page/tab had completed), with nothing to ever refresh it short of a full
  // reload. Folding the fetch into this same tick() loop means it now
  // refreshes on the same 4s cadence as the rest of this page's state, so a
  // connection that completes (successfully or not) while this page is open
  // is reflected without requiring a reload.
  useEffect(() => {
    let cancelled = false;

    async function tick() {
      const [result] = await Promise.all([load(), loadPublishTargets()]);
      if (cancelled) return;
      const entries = result?.entries || [];
      const allTerminal = entries.length > 0 && entries.every((e) => TERMINAL_STATUSES.has(e.generation_status));
      const stillGoing = !result || result.running || !allTerminal;
      if (stillGoing) {
        timerRef.current = setTimeout(tick, POLL_MS);
      }
    }
    tick();

    return () => {
      cancelled = true;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [load, loadPublishTargets]);

  async function handleRetry(entry) {
    setRetryingId(entry.id);
    setRetryErrors((prev) => {
      const next = { ...prev };
      delete next[entry.id];
      return next;
    });
    try {
      await publishPseoEntry(projectId, entry.id);
    } catch (err) {
      setRetryErrors((prev) => ({ ...prev, [entry.id]: err.message }));
    } finally {
      setRetryingId(null);
      load();
    }
  }

  // Continues an interrupted run — either a server restart mid-run, OR a
  // project sitting at 'stopped' because the user clicked Stop (both leave
  // isComplete false / stoppedEarly true, see DONE_STATUSES above) — without
  // regenerating anything already done. server/pseo/autoRunner.js's
  // resumeAutoRun() skips every already-live page and reuses already-saved
  // content for one that only got as far as 'generated'/'committed'/
  // 'verification_failed'/'stopped'. Once started, the existing 4s poll
  // picks up the newly-active run on its own next tick.
  async function handleResume() {
    setResuming(true);
    setResumeError('');
    try {
      await resumeAutoRunPseo(projectId);
      load();
    } catch (err) {
      setResumeError(err.message);
    } finally {
      setResuming(false);
    }
  }

  // A single stop-run request handles both "stop this one entry" (a lone
  // ad-hoc publish, or the page currently mid-flight in a batch run) and
  // "stop the whole run" — the backend flag is project-scoped either way
  // (server/pseo/runCancellation.js), so there's only ever one real action
  // here; `entryId` is only used locally, to know which button shows its own
  // spinner while the request is in flight.
  async function handleStop(entryId) {
    if (entryId) setStoppingId(entryId);
    else setStoppingRun(true);
    setStopError('');
    try {
      await stopPseoRun(projectId);
    } catch (err) {
      setStopError(err.message);
    } finally {
      if (entryId) setStoppingId(null);
      else setStoppingRun(false);
      load();
    }
  }

  function toggleExpanded(entryId) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(entryId)) next.delete(entryId);
      else next.add(entryId);
      return next;
    });
  }

  if (loadError && !data) {
    return (
      <PseoAgentLayout>
        <main className="px-4 py-8">
          <div className="max-w-3xl mx-auto">
            <Card padding="lg">
              <p className="text-sm text-red-600">{loadError}</p>
            </Card>
          </div>
        </main>
      </PseoAgentLayout>
    );
  }

  if (!data) {
    return (
      <PseoAgentLayout>
        <main className="px-4 py-8">
          <div className="max-w-3xl mx-auto space-y-4">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-40 w-full" />
          </div>
        </main>
      </PseoAgentLayout>
    );
  }

  const { project, publishTarget: sourceTarget, entries, running } = data;
  // A second, SEPARATE deployment connection (the older "GitHub source +
  // additional deployment" combined-setup path) — excluded by id, not just
  // by "not github", since sourceTarget itself is now often wordpress/
  // vercel/vps on its own (GitHub is no longer mandatory), and without the
  // id check this would otherwise re-find and duplicate that exact same
  // single target as if it were a second connection.
  const deploymentTarget = (publishTargets || []).find((t) => t.id !== sourceTarget?.id && t.method !== 'github') || null;

  const liveCount = entries.filter((e) => e.generation_status === 'live').length;
  const committedCount = entries.filter((e) => e.generation_status === 'committed').length;
  const failedCount = entries.filter((e) => e.generation_status === 'failed').length;

  // DONE_STATUSES deliberately excludes 'stopped' (see its own comment above)
  // so a project sitting at 'stopped' still counts as incomplete here —
  // that's what makes stoppedEarly below (and the existing "Resume run"
  // button) correctly appear for a user-initiated stop, not just a crash.
  const doneCount = entries.filter((e) => DONE_STATUSES.has(e.generation_status)).length;
  const isComplete = !running && entries.length > 0 && doneCount === entries.length;
  // Every page is processed strictly one at a time and a single page's
  // failure never stops the run (autoRunner.js always continues to the next
  // page) — so a normal completed run always ends with every entry in a
  // terminal state. If the run isn't currently active AND some entries are
  // still not done, either the whole process was interrupted (e.g. a server
  // restart) partway through, or the user clicked Stop — either way, later
  // pages were left untouched and Resume run can continue from there without
  // regenerating anything already done.
  const stoppedEarly = !running && entries.length > 0 && !isComplete;
  const stoppedByUserCount = entries.filter((e) => e.generation_status === 'stopped').length;
  const websiteAnalyzed = entries.length > 0 || Boolean(data.plan);

  const sourceStageState = targetStageState(sourceTarget);
  const deploymentStageState = targetStageState(deploymentTarget);

  const stages = [
    { label: 'Website analyzed', state: websiteAnalyzed ? 'done' : running ? 'active' : 'pending' },
    {
      label:
        sourceStageState === 'failed'
          ? `Publishing connection failed (${sourceTarget.method})`
          : sourceStageState === 'active'
            ? `Connecting publishing (${sourceTarget.method})…`
            : sourceTarget
              ? `Publishing connected (${sourceTarget.method})`
              : 'Publishing connected',
      state: sourceStageState,
    },
    ...(deploymentTarget
      ? [
          {
            label:
              deploymentStageState === 'failed'
                ? `Additional deployment connection failed (${deploymentTarget.method})`
                : deploymentStageState === 'active'
                  ? 'Connecting additional deployment…'
                  : `Additional deployment connected (${deploymentTarget.method})`,
            state: deploymentStageState,
          },
        ]
      : []),
    { label: 'PSEO strategy + content plan', state: entries.length > 0 ? 'done' : running ? 'active' : 'pending' },
  ];

  // PseoAgentLayout's `project` prop expects { id, company_name, source_url }
  // (the shape fetchProjects()/Dashboard/ProjectSwitcher all already use) —
  // this route's own GET /auto-run-status response instead uses
  // { id, companyName, sourceUrl } (pseoRoutes.js's own field naming for
  // that endpoint), so it's mapped here rather than either endpoint being
  // changed to match the other.
  const layoutProject = { id: project.id, company_name: project.companyName, source_url: project.sourceUrl };

  return (
    <PseoAgentLayout project={layoutProject} activeTab="activity">
      <main className="px-4 py-8">
        <div className="max-w-3xl mx-auto space-y-5">
          {warnings.length > 0 && !warningsDismissed && (
            <Card className="border-amber-200 bg-amber-50">
              <div className="flex items-start justify-between gap-3">
                <div className="text-sm text-amber-800 space-y-1">
                  {warnings.map((w, i) => (
                    <p key={i}>{w}</p>
                  ))}
                </div>
                <button onClick={() => setWarningsDismissed(true)} className="text-amber-500 hover:text-amber-700 shrink-0">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </Card>
          )}

          <Card padding="lg">
            <div className="flex items-start justify-between gap-3 mb-1">
              <div className="flex items-start gap-3 min-w-0">
                <span className="flex w-10 h-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-fuchsia-500 text-sm font-semibold text-white">
                  {(project.companyName || '?').trim().charAt(0).toUpperCase()}
                </span>
                <h1 className="text-xl font-semibold text-slate-900 pt-1.5 truncate">{project.companyName}</h1>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Badge tone={running ? 'running' : isComplete ? 'live' : 'neutral'}>
                  {running ? 'Running' : isComplete ? 'Complete' : 'Idle'}
                </Badge>
                {running && (
                  <Button variant="danger" size="md" loading={stoppingRun} onClick={() => handleStop(null)}>
                    <Square className="w-3.5 h-3.5" /> Stop
                  </Button>
                )}
              </div>
            </div>
            {stopError && <p className="text-xs text-red-600 mb-2">{stopError}</p>}
            {project.sourceUrl && <p className="text-sm text-slate-500 mb-3 pl-[3.25rem]">{project.sourceUrl}</p>}

            <div className="flex flex-col gap-1 text-xs text-slate-500">
              {sourceTarget && (
                <div className="flex items-center gap-1.5">
                  <GitBranch className="w-3.5 h-3.5" />
                  Publishing via: <span className="font-medium text-slate-700 capitalize">{sourceTarget.method}</span>
                  {describeTarget(sourceTarget) && <span className="text-slate-400">— {describeTarget(sourceTarget)}</span>}
                </div>
              )}
              {deploymentTarget && (
                <div className="flex items-center gap-1.5">
                  <Server className="w-3.5 h-3.5" />
                  Deployment: <span className="font-medium text-slate-700 capitalize">{deploymentTarget.method}</span>
                  {describeTarget(deploymentTarget) && <span className="text-slate-400">— {describeTarget(deploymentTarget)}</span>}
                </div>
              )}
            </div>

            {entries.length > 0 && (
              <div className="mt-4">
                <div className="flex items-center justify-between text-xs text-slate-500 mb-1.5">
                  <span>{doneCount} of {entries.length} pages done</span>
                  <span>
                    {liveCount} live · {committedCount} committed{failedCount ? ` · ${failedCount} failed` : ''}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-indigo-600 to-violet-600 transition-all"
                    style={{ width: `${entries.length ? (doneCount / entries.length) * 100 : 0}%` }}
                  />
                </div>
              </div>
            )}

            {stoppedEarly && (
              <div className="mt-4 pt-4 border-t border-slate-100">
                <p className="text-xs text-slate-500 mb-2">
                  {stoppedByUserCount > 0
                    ? `Stopped before every page was processed (${stoppedByUserCount} page${stoppedByUserCount === 1 ? '' : 's'} paused). Already-live pages won't be regenerated.`
                    : "This run was interrupted before every page was processed (e.g. a server restart). Already-live pages won't be regenerated."}
                </p>
                <Button size="md" variant="secondary" loading={resuming} onClick={handleResume}>
                  Resume run
                </Button>
                {resumeError && <p className="text-xs text-red-600 mt-2">{resumeError}</p>}
              </div>
            )}
          </Card>

          <Card>
            <h2 className="text-sm font-semibold text-slate-900 mb-3">Workflow progress</h2>
            {stages.map((s, i) => (
              <StageRow key={s.label} label={s.label} state={s.state} isLast={i === stages.length - 1} />
            ))}
          </Card>

          <Card>
            {entries.length === 0 ? (
              <EmptyState
                icon={Loader2}
                title="Analyzing your website…"
                description="We're reading your site and planning your first batch of pages. This page will update automatically."
              />
            ) : (
              <div>
                {entries.map((entry, i) => (
                  <EntryRow
                    key={entry.id}
                    entry={entry}
                    index={i}
                    onRetry={() => handleRetry(entry)}
                    retrying={retryingId === entry.id}
                    retryError={retryErrors[entry.id]}
                    onStop={() => handleStop(entry.id)}
                    stopping={stoppingId === entry.id}
                    expanded={expandedIds.has(entry.id)}
                    onToggleExpand={() => toggleExpanded(entry.id)}
                  />
                ))}
              </div>
            )}
          </Card>

          {isComplete && (
            <Card className="text-center">
              <p className="text-sm font-medium text-slate-900 mb-1">Publishing complete</p>
              <p className="text-sm text-slate-500">
                {entries.length} requested · {liveCount} live · {committedCount} committed
                {failedCount ? ` · ${failedCount} failed` : ''}
              </p>
            </Card>
          )}
        </div>
      </main>
    </PseoAgentLayout>
  );
}
