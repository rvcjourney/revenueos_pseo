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
} from 'lucide-react';
import { fetchAutoRunStatus, fetchPseoPreview, fetchPublishTargets, publishPseoEntry } from '../../api.js';
import PseoAgentLayout from '../../components/pseo-agent/PseoAgentLayout.jsx';
import Card from '../../components/ui/Card.jsx';
import Badge from '../../components/ui/Badge.jsx';
import Button from '../../components/ui/Button.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import EmptyState from '../../components/EmptyState.jsx';

const POLL_MS = 4000;

// generation_status -> { label, tone, Icon } — CLAUDE.md §16's
// lpb_pseo_entries.generation_status enum: idle/queued/generating/
// generated/publishing/committed/live/failed.
const STATUS_META = {
  idle: { label: 'Queued', tone: 'neutral', Icon: Circle },
  queued: { label: 'Queued', tone: 'neutral', Icon: Circle },
  generating: { label: 'Generating…', tone: 'running', Icon: Loader2, spin: true },
  generated: { label: 'Generated', tone: 'approved', Icon: CheckCircle2 },
  publishing: { label: 'Publishing…', tone: 'running', Icon: Loader2, spin: true },
  committed: { label: 'Committed', tone: 'approved', Icon: CheckCircle2 },
  live: { label: 'Live', tone: 'live', Icon: CheckCircle2 },
  failed: { label: 'Failed', tone: 'failed', Icon: XCircle },
};

const GENERATION_PENDING = new Set(['idle', 'queued', 'generating']);
const PREVIEWABLE_STATUSES = new Set(['generated', 'publishing', 'committed', 'live', 'failed']);
const TERMINAL_STATUSES = new Set(['committed', 'live', 'failed']);

function StageRow({ label, state }) {
  // state: 'done' | 'active' | 'pending'
  const Icon = state === 'done' ? CheckCircle2 : state === 'active' ? Loader2 : Circle;
  const color = state === 'done' ? 'text-emerald-600' : state === 'active' ? 'text-amber-600' : 'text-slate-300';
  return (
    <div className="flex items-center gap-2.5 py-1">
      <Icon className={`w-4 h-4 shrink-0 ${color} ${state === 'active' ? 'animate-spin' : ''}`} />
      <span className={`text-sm ${state === 'pending' ? 'text-slate-400' : 'text-slate-800'}`}>{label}</span>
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

function EntryRow({ entry, index, onRetry, retrying, retryError, expanded, onToggleExpand }) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const meta = STATUS_META[entry.generation_status] || STATUS_META.idle;
  const Icon = meta.Icon;
  const canPreview = PREVIEWABLE_STATUSES.has(entry.generation_status);
  const hasNotes = entry.seo_notes || entry.geo_notes || entry.aeo_notes;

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
      {entry.generation_status === 'committed' && entry.generation_error && (
        <p className="text-xs text-amber-600 mt-2 break-words">{entry.generation_error}</p>
      )}
      {retryError && <p className="text-xs text-red-600 mt-2 break-words">Retry failed: {retryError}</p>}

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
        {entry.generation_status === 'failed' && (
          <button
            type="button"
            disabled={retrying}
            onClick={onRetry}
            className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:text-amber-800 disabled:opacity-50"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} /> {retrying ? 'Retrying…' : 'Retry Page'}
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
          <div className="max-w-2xl mx-auto">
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
          <div className="max-w-2xl mx-auto space-y-4">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-40 w-full" />
          </div>
        </main>
      </PseoAgentLayout>
    );
  }

  const { project, publishTarget: sourceTarget, entries, running } = data;
  const deploymentTarget = (publishTargets || []).find((t) => t.method !== 'github') || null;

  const liveCount = entries.filter((e) => e.generation_status === 'live').length;
  const committedCount = entries.filter((e) => e.generation_status === 'committed').length;
  const failedCount = entries.filter((e) => e.generation_status === 'failed').length;

  const generationDoneCount = entries.filter((e) => !GENERATION_PENDING.has(e.generation_status)).length;
  const generationPhaseDone = entries.length > 0 && generationDoneCount === entries.length;
  const publishDoneCount = entries.filter((e) => TERMINAL_STATUSES.has(e.generation_status)).length;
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
    <PseoAgentLayout>
      <main className="px-4 py-8">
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
              <h1 className="text-xl font-semibold text-slate-900">{project.companyName}</h1>
              <Badge tone={running ? 'running' : isComplete ? 'live' : 'neutral'}>
                {running ? 'Running' : isComplete ? 'Complete' : 'Idle'}
              </Badge>
            </div>
            {project.sourceUrl && <p className="text-sm text-slate-500 mb-3">{project.sourceUrl}</p>}

            <div className="flex flex-col gap-1 text-xs text-slate-500">
              {sourceTarget && (
                <div className="flex items-center gap-1.5">
                  <GitBranch className="w-3.5 h-3.5" />
                  Source: <span className="font-medium text-slate-700">{sourceTarget.config?.owner}/{sourceTarget.config?.repo}</span>
                </div>
              )}
              {deploymentTarget && (
                <div className="flex items-center gap-1.5">
                  <Server className="w-3.5 h-3.5" />
                  Deployment: <span className="font-medium text-slate-700 capitalize">{deploymentTarget.method}</span>
                </div>
              )}
            </div>

            {entries.length > 0 && (
              <div className="mt-4">
                <div className="flex items-center justify-between text-xs text-slate-500 mb-1.5">
                  <span>{publishDoneCount} of {entries.length} pages done</span>
                  <span>
                    {liveCount} live · {committedCount} committed{failedCount ? ` · ${failedCount} failed` : ''}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-indigo-600 to-violet-600 transition-all"
                    style={{ width: `${entries.length ? (publishDoneCount / entries.length) * 100 : 0}%` }}
                  />
                </div>
              </div>
            )}
          </Card>

          <Card>
            <h2 className="text-sm font-semibold text-slate-900 mb-2">Workflow progress</h2>
            {stages.map((s) => (
              <StageRow key={s.label} label={s.label} state={s.state} />
            ))}
          </Card>

          {entries.length > 0 && (
            <Card>
              <div className="grid grid-cols-2 gap-3 mb-1">
                <div>
                  <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                    <span>Generating</span>
                    <span>{generationDoneCount}/{entries.length}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-indigo-500 transition-all"
                      style={{ width: `${(generationDoneCount / entries.length) * 100}%` }}
                    />
                  </div>
                </div>
                <div>
                  <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                    <span>Publishing</span>
                    <span>{publishDoneCount}/{entries.length}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-violet-500 transition-all"
                      style={{ width: `${generationPhaseDone ? (publishDoneCount / entries.length) * 100 : 0}%` }}
                    />
                  </div>
                  {!generationPhaseDone && <p className="text-[11px] text-slate-400 mt-1">Waiting for generation to finish…</p>}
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
                    index={i}
                    onRetry={() => handleRetry(entry)}
                    retrying={retryingId === entry.id}
                    retryError={retryErrors[entry.id]}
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
              <Link
                to={`/projects/${projectId}/pseo`}
                className="inline-block mt-3 text-sm text-indigo-600 hover:text-indigo-700 font-medium"
              >
                View full content plan →
              </Link>
            </Card>
          )}
        </div>
      </main>
    </PseoAgentLayout>
  );
}
