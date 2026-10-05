import { useEffect, useRef, useState, useCallback } from 'react';
import { useParams, useLocation, Link } from 'react-router-dom';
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
  Square,
  PenLine,
  PauseCircle,
  Trash2,
  Sparkles,
} from 'lucide-react';
import {
  fetchAutoRunStatus,
  fetchPseoPreview,
  fetchPublishTargets,
  publishPseoEntry,
  regeneratePseoEntry,
  deletePseoEntryPermanent,
  stopPseoRun,
  resumeAutoRunPseo,
} from '../../api.js';
import { formatExactTimestamp } from '../../lib/formatTimestamp.js';
import { AppLayout } from '../../components/layout/AppLayout.jsx';
import { TopNav } from '../../components/layout/TopNav.jsx';
import Card from '../../components/ui/Card.jsx';
import Badge from '../../components/ui/Badge.jsx';
import Button from '../../components/ui/Button.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import EmptyState from '../../components/EmptyState.jsx';

const POLL_MS = 4000;

// generation_status -> { label, tone, Icon } — CLAUDE.md §16's
// lpb_pseo_entries.generation_status enum: idle/queued/generating/generated/
// publishing/verifying/committed/verification_failed/live/stopped/failed.
// 'verifying' reuses the 'running' tone (same spinning-amber treatment as
// 'generating'/'publishing' — it's still in-flight, just a distinct label).
// 'stopped' and 'verification_failed' reuse existing tones (neutral/failed)
// rather than adding new Badge tones — distinguished by label text only, per
// this page's existing "adapt to existing style" convention.
const STATUS_META = {
  idle: { label: 'Queued', tone: 'neutral', Icon: Circle },
  queued: { label: 'Queued', tone: 'neutral', Icon: Circle },
  generating: { label: 'Generating…', tone: 'running', Icon: Loader2, spin: true },
  generated: { label: 'Generated', tone: 'approved', Icon: CheckCircle2 },
  publishing: { label: 'Publishing…', tone: 'running', Icon: Loader2, spin: true },
  verifying: { label: 'Verifying…', tone: 'running', Icon: Loader2, spin: true },
  committed: { label: 'Committed', tone: 'approved', Icon: CheckCircle2 },
  verification_failed: { label: 'Verification failed', tone: 'failed', Icon: XCircle },
  live: { label: 'Live', tone: 'live', Icon: CheckCircle2 },
  stopped: { label: 'Stopped', tone: 'neutral', Icon: PauseCircle },
  failed: { label: 'Failed', tone: 'failed', Icon: XCircle },
};

const GENERATION_PENDING = new Set(['idle', 'queued', 'generating']);
const PREVIEWABLE_STATUSES = new Set(['generated', 'publishing', 'verifying', 'committed', 'verification_failed', 'live', 'stopped', 'failed']);
// "No automatic work is happening for this entry right now" — used only to
// decide when the poller can stop (it must still stop while an entry is
// 'stopped', or the UI would poll forever waiting for a status change that
// will never come without the user acting). Deliberately NOT the same thing
// as "this entry is done" — see DONE_STATUSES below, which excludes
// 'stopped' on purpose so the completion summary/progress bar never counts a
// paused page as finished.
const TERMINAL_STATUSES = new Set(['committed', 'verification_failed', 'live', 'stopped', 'failed']);
const DONE_STATUSES = new Set(['committed', 'verification_failed', 'live', 'failed']);
// A process is actively running for an entry in any of these states — the
// per-entry Stop button (and the "actively running" check the frontend uses
// generally) is keyed off this set.
const ACTIVE_STATUSES = new Set(['generating', 'publishing', 'verifying']);

function StageRow({ label, state }) {
  // state: 'done' | 'active' | 'pending'
  const Icon = state === 'done' ? CheckCircle2 : state === 'active' ? Loader2 : Circle;
  const color = state === 'done' ? 'text-emerald-600' : state === 'active' ? 'text-amber-600' : 'text-gray-300';
  return (
    <div className="flex items-center gap-2.5 py-1">
      <Icon className={`w-4 h-4 shrink-0 ${color} ${state === 'active' ? 'animate-spin' : ''}`} />
      <span className={`text-sm ${state === 'pending' ? 'text-gray-400' : 'text-gray-800'}`}>{label}</span>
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
    <div className="fixed inset-0 z-50 bg-gray-900/60 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-white rounded-[8px] shadow-xl w-full max-w-3xl h-[85vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
          <span className="text-sm font-medium text-gray-700 truncate pr-4">Preview — {keyword}</span>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700" aria-label="Close preview">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="flex-1 bg-gray-50">
          {error && <p className="p-4 text-sm text-red-600">{error}</p>}
          {!error && !html && (
            <div className="flex items-center justify-center h-full">
              <Loader2 className="w-5 h-5 text-gray-400 animate-spin" />
            </div>
          )}
          {html && <iframe title="Page preview" srcDoc={html} className="w-full h-full border-0" sandbox="" />}
        </div>
      </div>
    </div>
  );
}

// Given an entry's current state, what should its resume/continue/re-publish
// button say? Distinguishing these labels (rather than one generic "Retry")
// is an explicit requirement — the user should be able to tell at a glance
// whether clicking will skip straight to publishing (nothing left to
// generate) or pick up from generation.
function resumeActionLabel(entry) {
  if (entry.generation_status === 'failed') return 'Retry Page';
  if (entry.generation_status === 'generated') return 'Continue';
  if (entry.generation_status === 'stopped') {
    return entry.stopped_at_stage === 'generating' ? 'Continue' : 'Re-publish';
  }
  // 'committed' / 'verification_failed' — content + commit already exist,
  // only publishing/verification is left to redo.
  return 'Re-publish';
}

// A resume/continue/re-publish action is offered once an entry has SOME
// completed work to build on (content generated, or a previous publish
// attempt) and isn't currently mid-flight itself.
const RESUMABLE_STATUSES = new Set(['generated', 'committed', 'verification_failed', 'stopped', 'failed']);

function EntryRow({
  entry,
  projectId,
  index,
  onRetry,
  retrying,
  retryError,
  onStop,
  stopping,
  expanded,
  onToggleExpand,
  onRegenerate,
  regenerating,
  regenerateError,
  onDelete,
  deleting,
  deleteError,
}) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [deleteConfirming, setDeleteConfirming] = useState(false);
  const [regenerateOpen, setRegenerateOpen] = useState(false);
  const [feedback, setFeedback] = useState('');
  const meta = STATUS_META[entry.generation_status] || STATUS_META.idle;
  const Icon = meta.Icon;
  const canPreview = PREVIEWABLE_STATUSES.has(entry.generation_status);
  const hasNotes = entry.seo_notes || entry.geo_notes || entry.aeo_notes;
  const isActive = ACTIVE_STATUSES.has(entry.generation_status);
  const isResumable = RESUMABLE_STATUSES.has(entry.generation_status);
  const liveSince = entry.generation_status === 'live' ? formatExactTimestamp(entry.published_at) : null;
  const lastEdited = formatExactTimestamp(entry.last_edited_at);

  return (
    <div className="py-4 border-b border-gray-100 last:border-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <p className="text-xs font-medium text-gray-400">Page {index + 1}</p>
            {entry.page_type && <span className="text-[10px] uppercase tracking-wide text-gray-300">{entry.page_type}</span>}
          </div>
          <p className="text-sm font-semibold text-gray-900 truncate">{entry.keyword}</p>
          {entry.topic && <p className="text-xs text-gray-500 truncate">{entry.topic}</p>}
        </div>
        <Badge tone={meta.tone} className="shrink-0">
          <Icon className={`w-3 h-3 mr-1 inline ${meta.spin ? 'animate-spin' : ''}`} />
          {meta.label}
        </Badge>
      </div>

      {entry.generation_status === 'failed' && entry.generation_error && (
        <p className="text-xs text-red-600 mt-2 break-words">{entry.generation_error}</p>
      )}
      {/* Live, with a non-blocking publish warning (e.g. SEO metadata not saved). */}
      {entry.generation_status === 'live' && entry.generation_error && (
        <p className="text-xs text-amber-600 mt-2 break-words">{entry.generation_error}</p>
      )}
      {/* 'committed' (ambiguous — timed out, inconclusive) and
          'verification_failed' (definitive — a reproduced 404/routing
          error) are worded distinctly so the user isn't left guessing which
          kind of "not confirmed live" this is, or whether waiting longer
          would help (it won't, for the definitive case). */}
      {entry.generation_status === 'committed' && (
        <div className="mt-2">
          <p className="text-xs text-amber-700 font-medium">Published, but we could not confirm the page is publicly live yet.</p>
          {entry.generation_error && <p className="text-xs text-amber-600 mt-0.5 break-words">{entry.generation_error}</p>}
        </div>
      )}
      {entry.generation_status === 'verification_failed' && (
        <div className="mt-2">
          <p className="text-xs text-red-700 font-medium">Published — verification failed.</p>
          {entry.generation_error && <p className="text-xs text-red-600 mt-0.5 break-words">{entry.generation_error}</p>}
        </div>
      )}
      {entry.generation_status === 'stopped' && (
        <p className="text-xs text-gray-500 mt-2">
          Stopped at: <span className="font-medium text-gray-700">{entry.stopped_at_stage === 'generating' ? 'Generating' : entry.stopped_at_stage === 'verifying' ? 'Verifying' : 'Publishing'}</span>
        </p>
      )}
      {retryError && <p className="text-xs text-red-600 mt-2 break-words">{retryError}</p>}

      {(liveSince || lastEdited) && (
        <p className="text-[11px] text-gray-400 mt-1.5">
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
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
          >
            <Eye className="w-3.5 h-3.5" /> Preview
          </button>
        )}
        {entry.live_url && (
          <a
            href={entry.live_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-gray-700"
          >
            <ExternalLink className="w-3.5 h-3.5" /> View live page
          </a>
        )}
        {entry.generated_content && (
          <Link
            to={`/projects/${projectId}/pseo/edit/${entry.id}`}
            className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-blue-600"
          >
            <PenLine className="w-3.5 h-3.5" /> Edit
          </Link>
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
        {entry.generated_content && !isActive && !regenerateOpen && (
          <button
            type="button"
            disabled={regenerating}
            onClick={() => setRegenerateOpen(true)}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" /> Regenerate
          </button>
        )}
        {!isActive && !deleteConfirming && (
          <button
            type="button"
            onClick={() => setDeleteConfirming(true)}
            className="inline-flex items-center gap-1 text-xs font-medium text-gray-400 hover:text-red-600"
          >
            <Trash2 className="w-3.5 h-3.5" /> Delete
          </button>
        )}
        {deleteConfirming && (
          <span className="inline-flex items-center gap-2 text-xs">
            <span className="text-gray-500">Delete permanently?</span>
            <button type="button" disabled={deleting} onClick={onDelete} className="font-medium text-red-600 hover:underline disabled:opacity-50">
              {deleting ? 'Deleting…' : 'Yes, delete'}
            </button>
            <button type="button" onClick={() => setDeleteConfirming(false)} className="text-gray-500 hover:underline">
              Cancel
            </button>
          </span>
        )}
        {hasNotes && (
          <button
            type="button"
            onClick={onToggleExpand}
            className="inline-flex items-center gap-1 text-xs font-medium text-gray-400 hover:text-gray-600 ml-auto"
          >
            {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />} Strategy notes
          </button>
        )}
      </div>

      {expanded && hasNotes && (
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs bg-gray-50 rounded-[6px] p-3">
          {entry.seo_notes && (
            <div>
              <p className="font-medium text-gray-600 mb-0.5">SEO</p>
              <p className="text-gray-500">{entry.seo_notes}</p>
            </div>
          )}
          {entry.geo_notes && (
            <div>
              <p className="font-medium text-gray-600 mb-0.5">GEO (AI answers)</p>
              <p className="text-gray-500">{entry.geo_notes}</p>
            </div>
          )}
          {entry.aeo_notes && (
            <div>
              <p className="font-medium text-gray-600 mb-0.5">AEO (featured snippets)</p>
              <p className="text-gray-500">{entry.aeo_notes}</p>
            </div>
          )}
        </div>
      )}

      {regenerateOpen && (
        <div className="mt-3 p-3 rounded-lg border border-gray-200 bg-gray-50 space-y-2">
          <label className="block text-xs font-medium text-gray-700">What should be different this time?</label>
          <textarea
            rows={2}
            disabled={regenerating}
            placeholder="Optional — leave blank and PSEO Agent will identify weaknesses from the previous page automatically."
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            className="w-full rounded-[6px] border-gray-200 text-sm text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:ring-blue-500 disabled:bg-gray-50 disabled:text-gray-400"
          />
          <div className="flex items-center gap-3">
            <Button
              size="sm"
              loading={regenerating}
              onClick={() => {
                onRegenerate(feedback);
                setFeedback('');
              }}
            >
              Regenerate page
            </Button>
            <Button variant="secondary" size="sm" disabled={regenerating} onClick={() => { setRegenerateOpen(false); setFeedback(''); }}>
              Cancel
            </Button>
            {regenerating && (
              <span className="text-xs text-gray-500">Regenerating… this can take a few minutes. The current live page stays up until it succeeds.</span>
            )}
          </div>
        </div>
      )}
      {regenerateError && <p className="text-xs text-red-600 mt-2 break-words">{regenerateError}</p>}
      {deleteError && <p className="text-xs text-red-600 mt-2 break-words">{deleteError}</p>}

      {previewOpen && <PreviewModal entryId={entry.id} keyword={entry.keyword} onClose={() => setPreviewOpen(false)} />}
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
  const [regeneratingId, setRegeneratingId] = useState(null);
  const [regenerateErrors, setRegenerateErrors] = useState({});
  const [deletingId, setDeletingId] = useState(null);
  const [deleteErrors, setDeleteErrors] = useState({});
  const [stoppingId, setStoppingId] = useState(null); // a specific entry's own Stop button
  const [stoppingRun, setStoppingRun] = useState(false); // the page-level Stop button
  const [resuming, setResuming] = useState(false);
  const [resumeError, setResumeError] = useState('');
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

  useEffect(() => {
    fetchPublishTargets(projectId)
      .then(setPublishTargets)
      .catch(() => setPublishTargets([]));
  }, [projectId]);

  // Polls while the run is active (or hasn't reported in yet at all), stops
  // once the server confirms it's no longer running AND every page has
  // reached a terminal state. Handles a page refresh/reload gracefully:
  // state is entirely server-side (lpb_pseo_entries.generation_status), so
  // re-mounting this component just resumes polling from whatever the DB
  // currently shows — including which of the two phases (generate/publish)
  // is currently running.
  useEffect(() => {
    let cancelled = false;

    async function tick() {
      const result = await load();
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
  }, [load]);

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

  // Regenerate feature — same entry id/keyword throughout, never a second
  // entry. The server always analyzes the previous page automatically and
  // combines that with `feedback` when it's a non-blank string (never a
  // replacement for the automatic analysis). A thrown error here means the
  // previous, already-live page was left completely untouched — this page's
  // own polling (`load()`) will keep reflecting whatever's actually true
  // server-side either way.
  async function handleRegenerate(entry, feedback) {
    setRegeneratingId(entry.id);
    setRegenerateErrors((prev) => {
      const next = { ...prev };
      delete next[entry.id];
      return next;
    });
    try {
      await regeneratePseoEntry(projectId, entry.id, feedback);
    } catch (err) {
      setRegenerateErrors((prev) => ({ ...prev, [entry.id]: err.message }));
    } finally {
      setRegeneratingId(null);
      load();
    }
  }

  // Delete feature — permanently removes the entry from every system PSEO
  // Agent controls. No local list-splicing needed here: GET
  // /auto-run-status/:projectId already excludes a soft-deleted entry
  // (generation_status='deleted') server-side, so the next load() simply
  // stops including it.
  async function handleDelete(entry) {
    setDeletingId(entry.id);
    setDeleteErrors((prev) => {
      const next = { ...prev };
      delete next[entry.id];
      return next;
    });
    try {
      await deletePseoEntryPermanent(entry.id);
      await load();
    } catch (err) {
      setDeleteErrors((prev) => ({ ...prev, [entry.id]: err.message }));
    } finally {
      setDeletingId(null);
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
    try {
      await stopPseoRun(projectId);
    } catch (err) {
      setLoadError(err.message);
    } finally {
      if (entryId) setStoppingId(null);
      else setStoppingRun(false);
      load();
    }
  }

  async function handleResumeRun() {
    setResuming(true);
    setResumeError('');
    try {
      await resumeAutoRunPseo(projectId);
    } catch (err) {
      setResumeError(err.message);
    } finally {
      setResuming(false);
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
      <AppLayout>
        <TopNav title="PSEO run" />
        <main className="flex-1 overflow-y-auto px-4 py-8">
          <div className="max-w-2xl mx-auto">
            <Card padding="lg">
              <p className="text-sm text-red-600">{loadError}</p>
            </Card>
          </div>
        </main>
      </AppLayout>
    );
  }

  if (!data) {
    return (
      <AppLayout>
        <TopNav title="PSEO run" />
        <main className="flex-1 overflow-y-auto px-4 py-8">
          <div className="max-w-2xl mx-auto space-y-4">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-40 w-full" />
          </div>
        </main>
      </AppLayout>
    );
  }

  const { project, publishTarget: sourceTarget, entries, running } = data;
  const deploymentTarget = (publishTargets || []).find((t) => t.method !== 'github') || null;

  const liveCount = entries.filter((e) => e.generation_status === 'live').length;
  const committedCount = entries.filter((e) => e.generation_status === 'committed').length;
  const failedCount = entries.filter((e) => e.generation_status === 'failed').length;
  const stoppedCount = entries.filter((e) => e.generation_status === 'stopped').length;
  const hasResumableWork = !running && stoppedCount > 0;

  // A 'stopped' entry that was interrupted DURING generation (before
  // generated_content ever existed) has not actually finished generating,
  // even though it's no longer in one of the GENERATION_PENDING statuses —
  // excluded here so the "Generating (N/M)" count stays accurate.
  const generationDoneCount = entries.filter(
    (e) => !GENERATION_PENDING.has(e.generation_status) && !(e.generation_status === 'stopped' && e.stopped_at_stage === 'generating')
  ).length;
  const generationPhaseDone = entries.length > 0 && generationDoneCount === entries.length;
  const publishDoneCount = entries.filter((e) => DONE_STATUSES.has(e.generation_status)).length;
  const isComplete = !running && entries.length > 0 && publishDoneCount === entries.length;
  const websiteAnalyzed = entries.length > 0 || Boolean(data.plan);

  const stages = [
    { label: 'Website analyzed', state: websiteAnalyzed ? 'done' : running ? 'active' : 'pending' },
    { label: 'GitHub source connected', state: sourceTarget?.connected ? 'done' : sourceTarget ? 'active' : 'pending' },
    ...(deploymentTarget
      ? [{ label: `Hosting connected (${deploymentTarget.method})`, state: deploymentTarget.connected ? 'done' : 'active' }]
      : []),
    { label: 'PSEO strategy + content plan', state: entries.length > 0 ? 'done' : running ? 'active' : 'pending' },
    {
      label: `Generating pages (${generationDoneCount}/${entries.length || 0})`,
      state: !entries.length ? 'pending' : generationPhaseDone ? 'done' : 'active',
    },
    {
      label: `Publishing pages (${publishDoneCount}/${entries.length || 0})`,
      state: !generationPhaseDone ? 'pending' : isComplete ? 'done' : 'active',
    },
  ];

  return (
    <AppLayout>
      <TopNav title="PSEO run" />
      <main className="flex-1 overflow-y-auto px-4 py-8">
        <div className="max-w-2xl mx-auto space-y-5">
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
              <h1 className="text-xl font-semibold text-gray-900">{project.companyName}</h1>
              <div className="flex items-center gap-2 shrink-0">
                <Badge tone={running ? 'running' : isComplete ? 'live' : 'neutral'}>
                  {running ? 'Running' : isComplete ? 'Complete' : 'Idle'}
                </Badge>
                {running && (
                  <Button variant="danger" size="md" loading={stoppingRun} onClick={() => handleStop(null)}>
                    <Square className="w-3.5 h-3.5" /> Stop
                  </Button>
                )}
                {hasResumableWork && (
                  <Button variant="secondary" size="md" loading={resuming} onClick={handleResumeRun}>
                    Resume run
                  </Button>
                )}
              </div>
            </div>
            {resumeError && <p className="text-xs text-red-600 mb-2">{resumeError}</p>}
            {project.sourceUrl && <p className="text-sm text-gray-500 mb-3">{project.sourceUrl}</p>}

            <div className="flex flex-col gap-1 text-xs text-gray-500">
              {sourceTarget && (
                <div className="flex items-center gap-1.5">
                  <GitBranch className="w-3.5 h-3.5" />
                  Source: <span className="font-medium text-gray-700">{sourceTarget.config?.owner}/{sourceTarget.config?.repo}</span>
                </div>
              )}
              {deploymentTarget && (
                <div className="flex items-center gap-1.5">
                  <Server className="w-3.5 h-3.5" />
                  Deployment: <span className="font-medium text-gray-700 capitalize">{deploymentTarget.method}</span>
                </div>
              )}
            </div>

            {entries.length > 0 && (
              <div className="mt-4">
                <div className="flex items-center justify-between text-xs text-gray-500 mb-1.5">
                  <span>{publishDoneCount} of {entries.length} pages done</span>
                  <span>
                    {liveCount} live · {committedCount} committed{failedCount ? ` · ${failedCount} failed` : ''}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-gray-100 overflow-hidden">
                  <div
                    className="h-full bg-blue-600 transition-all"
                    style={{ width: `${entries.length ? (publishDoneCount / entries.length) * 100 : 0}%` }}
                  />
                </div>
              </div>
            )}
          </Card>

          <Card>
            <h2 className="text-sm font-semibold text-gray-900 mb-2">Workflow progress</h2>
            {stages.map((s) => (
              <StageRow key={s.label} label={s.label} state={s.state} />
            ))}
          </Card>

          {entries.length > 0 && (
            <Card>
              <div className="grid grid-cols-2 gap-3 mb-1">
                <div>
                  <div className="flex items-center justify-between text-xs text-gray-500 mb-1">
                    <span>Generating</span>
                    <span>{generationDoneCount}/{entries.length}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden">
                    <div
                      className="h-full bg-blue-500 transition-all"
                      style={{ width: `${(generationDoneCount / entries.length) * 100}%` }}
                    />
                  </div>
                </div>
                <div>
                  <div className="flex items-center justify-between text-xs text-gray-500 mb-1">
                    <span>Publishing</span>
                    <span>{publishDoneCount}/{entries.length}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden">
                    <div
                      className="h-full bg-sky-500 transition-all"
                      style={{ width: `${generationPhaseDone ? (publishDoneCount / entries.length) * 100 : 0}%` }}
                    />
                  </div>
                  {!generationPhaseDone && <p className="text-[11px] text-gray-400 mt-1">Waiting for generation to finish…</p>}
                </div>
              </div>
            </Card>
          )}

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
                    projectId={projectId}
                    index={i}
                    onRetry={() => handleRetry(entry)}
                    retrying={retryingId === entry.id}
                    retryError={retryErrors[entry.id]}
                    onStop={() => handleStop(entry.id)}
                    stopping={stoppingId === entry.id}
                    expanded={expandedIds.has(entry.id)}
                    onToggleExpand={() => toggleExpanded(entry.id)}
                    onRegenerate={(feedback) => handleRegenerate(entry, feedback)}
                    regenerating={regeneratingId === entry.id}
                    regenerateError={regenerateErrors[entry.id]}
                    onDelete={() => handleDelete(entry)}
                    deleting={deletingId === entry.id}
                    deleteError={deleteErrors[entry.id]}
                  />
                ))}
              </div>
            )}
          </Card>

          {isComplete && (
            <Card className="text-center">
              <p className="text-sm font-medium text-gray-900 mb-1">Publishing complete</p>
              <p className="text-sm text-gray-500">
                {entries.length} requested · {liveCount} live · {committedCount} committed
                {failedCount ? ` · ${failedCount} failed` : ''}
              </p>
              <Link
                to={`/projects/${projectId}/pseo`}
                className="inline-block mt-3 text-sm text-blue-600 hover:text-blue-700 font-medium"
              >
                View full content plan →
              </Link>
            </Card>
          )}
        </div>
      </main>
    </AppLayout>
  );
}
