import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, Sparkles, GitBranch, Rocket, CheckCircle2, Plus, ArrowRight, Trash2 } from 'lucide-react';
import { fetchProjects, fetchAutoRunStatus, deleteProject } from '../api.js';
import { summarizeRunStatus } from '../lib/pseoStatus.js';
import PseoAgentLayout from '../components/pseo-agent/PseoAgentLayout.jsx';
import Card from '../components/ui/Card.jsx';
import Button from '../components/ui/Button.jsx';
import Badge from '../components/ui/Badge.jsx';
import Skeleton from '../components/ui/Skeleton.jsx';

// How often the dashboard refreshes each project's status while at least
// one is still running — cheap (one GET per project, already-established
// polling cadence elsewhere in this app is 4s for a single active run; this
// is a coarser, N-project view, so a longer interval is the right trade).
const REFRESH_MS = 8000;

const STEPS = [
  { icon: Search, title: 'Analyze your website', description: 'We read your site and figure out what it does, who it serves, and where it already ranks.' },
  { icon: Sparkles, title: 'Build a PSEO strategy', description: 'A keyword-targeted content calendar — SEO, GEO (AI answer engines), and AEO angles for every page.' },
  { icon: GitBranch, title: 'Review, then generate', description: 'You finalize which keywords become pages before anything is written.' },
  { icon: Rocket, title: 'Publish, one at a time', description: 'Each page is generated, published, and confirmed live before the next one starts.' },
];

// Front door for a returning user — the multi-project home. Empty state
// (zero PSEO Agent projects yet) reuses PseoAgentHome.jsx's own pitch
// content inline, so a brand-new user still gets the same explanation
// before ever being asked for a website; a non-empty account instead shows
// the project grid, which is the actual multi-tenant "manage several
// websites" surface this app didn't have before.
export default function Dashboard() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState(null); // null = loading
  const [statuses, setStatuses] = useState({});
  const [loadError, setLoadError] = useState('');
  const [confirmingId, setConfirmingId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [deleteErrors, setDeleteErrors] = useState({});

  useEffect(() => {
    let cancelled = false;
    fetchProjects()
      .then((all) => {
        if (cancelled) return;
        // This Supabase project is shared with the separate Landing Page
        // Builder app — source_url is only ever set by THIS app's own
        // project-creation routes (POST /external-projects,
        // POST /analyze-and-run), never by the main pipeline, so filtering
        // on it is what keeps that product's projects out of this
        // dashboard entirely.
        setProjects((all || []).filter((p) => p.source_url));
      })
      .catch((err) => !cancelled && setLoadError(err.message));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!projects || !projects.length) return;
    let cancelled = false;
    let timer = null;

    async function refresh() {
      const results = await Promise.all(
        projects.map((p) =>
          fetchAutoRunStatus(p.id)
            .then((s) => [p.id, s])
            .catch(() => [p.id, null])
        )
      );
      if (cancelled) return;
      const next = Object.fromEntries(results);
      setStatuses(next);
      // Keep refreshing only while at least one project is actively
      // running — an idle account shouldn't poll forever in the
      // background.
      const anyRunning = Object.values(next).some((s) => s?.running);
      if (anyRunning) timer = setTimeout(refresh, REFRESH_MS);
    }
    refresh();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [projects]);

  async function handleDelete(projectId) {
    setDeletingId(projectId);
    setDeleteErrors((prev) => {
      const next = { ...prev };
      delete next[projectId];
      return next;
    });
    try {
      await deleteProject(projectId);
      setProjects((prev) => (prev || []).filter((p) => p.id !== projectId));
      setConfirmingId(null);
    } catch (err) {
      setDeleteErrors((prev) => ({ ...prev, [projectId]: err.message }));
    } finally {
      setDeletingId(null);
    }
  }

  if (projects === null) {
    return (
      <PseoAgentLayout showNewLink={false}>
        <main className="max-w-5xl mx-auto px-4 sm:px-6 py-10">
          {loadError ? (
            <p className="text-sm text-red-600">{loadError}</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Skeleton className="h-32 rounded-2xl" />
              <Skeleton className="h-32 rounded-2xl" />
            </div>
          )}
        </main>
      </PseoAgentLayout>
    );
  }

  if (!projects.length) {
    return (
      <PseoAgentLayout showNewLink={false}>
        <main>
          <div className="bg-gradient-to-b from-slate-950 to-slate-900 text-white">
            <div className="max-w-3xl mx-auto px-4 sm:px-6 py-20 sm:py-28 text-center">
              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-300 bg-indigo-500/10 border border-indigo-400/20 rounded-full px-3 py-1 mb-6">
                <Sparkles className="w-3 h-3" /> Programmatic SEO, on autopilot
              </div>
              <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight mb-5">PSEO Agent</h1>
              <p className="text-lg text-slate-300 max-w-xl mx-auto mb-10">
                Analyze your website, build a programmatic SEO strategy, and publish keyword-targeted pages
                automatically — one at a time, each one verified live before the next begins.
              </p>
              <Button size="lg" onClick={() => navigate('/setup')}>
                <Search className="w-4 h-4" /> Help Me Generate PSEO Pages
              </Button>
            </div>
          </div>

          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-14">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {STEPS.map((step, i) => (
                <Card key={step.title} className="relative">
                  <span className="absolute top-4 right-4 text-xs font-medium text-slate-300">{i + 1}</span>
                  <div className="w-9 h-9 rounded-lg bg-indigo-50 flex items-center justify-center mb-3">
                    <step.icon className="w-4.5 h-4.5 text-indigo-600" />
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900 mb-1">{step.title}</h3>
                  <p className="text-xs text-slate-500 leading-relaxed">{step.description}</p>
                </Card>
              ))}
            </div>
            <Card className="mt-6 flex items-start gap-3">
              <CheckCircle2 className="w-4.5 h-4.5 text-emerald-600 shrink-0 mt-0.5" />
              <p className="text-sm text-slate-600">
                <span className="font-medium text-slate-900">No page goes live without proof.</span> Every publish is
                independently checked at its real public URL before we ever call it live.
              </p>
            </Card>
          </div>
        </main>
      </PseoAgentLayout>
    );
  }

  return (
    <PseoAgentLayout showNewLink={false}>
      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-10">
        <div className="flex items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">Your websites</h1>
            <p className="text-sm text-slate-500 mt-0.5">
              {projects.length} website{projects.length === 1 ? '' : 's'} under management
            </p>
          </div>
          <Button onClick={() => navigate('/setup')}>
            <Plus className="w-4 h-4" /> Add website
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {projects.map((project) => {
            const { label, tone } = summarizeRunStatus(statuses[project.id]);
            return (
              <Card
                key={project.id}
                className="cursor-pointer hover:border-indigo-200 hover:shadow-md transition-all"
                onClick={() => navigate(`/projects/${project.id}`)}
              >
                <div className="flex items-start justify-between gap-3 mb-2">
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-slate-900 truncate">{project.company_name}</h2>
                    {project.source_url && (
                      <p className="text-xs text-slate-400 truncate">{project.source_url.replace(/^https?:\/\//, '')}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge tone={tone}>{label}</Badge>
                    {confirmingId === project.id ? (
                      <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          disabled={deletingId === project.id}
                          onClick={() => handleDelete(project.id)}
                          className="text-xs font-medium text-red-600 hover:text-red-700 disabled:opacity-50"
                        >
                          {deletingId === project.id ? 'Deleting…' : 'Delete?'}
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === project.id}
                          onClick={() => setConfirmingId(null)}
                          className="text-xs font-medium text-slate-400 hover:text-slate-600 disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmingId(project.id);
                        }}
                        className="text-slate-300 hover:text-red-600"
                        aria-label="Delete website"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                {deleteErrors[project.id] && (
                  <p className="text-xs text-red-600 mb-2" onClick={(e) => e.stopPropagation()}>
                    {deleteErrors[project.id]}
                  </p>
                )}
                <div className="flex items-center justify-between mt-4">
                  {project.live_url ? (
                    <a
                      href={project.live_url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="text-xs text-slate-500 hover:text-slate-700"
                    >
                      {project.live_url.replace(/^https?:\/\//, '')}
                    </a>
                  ) : (
                    <span />
                  )}
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600">
                    Open project <ArrowRight className="w-3 h-3" />
                  </span>
                </div>
              </Card>
            );
          })}
        </div>
      </main>
    </PseoAgentLayout>
  );
}
