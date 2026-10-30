import { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { FilePlus2, ArrowRight, Globe, Search } from 'lucide-react';
import { fetchProjects, fetchAutoRunStatus } from '../api.js';
import { summarizeRunStatus } from '../lib/pseoStatus.js';
import PseoAgentLayout from '../components/pseo-agent/PseoAgentLayout.jsx';
import Card from '../components/ui/Card.jsx';
import Badge from '../components/ui/Badge.jsx';
import Skeleton from '../components/ui/Skeleton.jsx';
import EmptyState from '../components/EmptyState.jsx';
import Button from '../components/ui/Button.jsx';
import PageHeader from '../components/ui/PageHeader.jsx';

function initialsFor(name) {
  return (
    (name || '?')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || '?'
  );
}

// "Add New Page" step 1/2 — a dedicated, clearly-distinct entry point from
// "Add website": this picks WHICH already-connected website to add pages
// to, then hands off entirely to the existing, unmodified
// PseoAgentAddPages.jsx flow (step 3) for that project. No new
// project/website data, no new generation logic, no new publishing logic —
// this page only lists and selects among `fetchProjects()`'s existing
// results (the same call/filter Dashboard.jsx and ProjectSwitcher.jsx
// already use to scope to this app's own websites) and reuses
// fetchAutoRunStatus()/summarizeRunStatus() for the same "what's happening
// with this website" badge those two already show, so a user has the same
// useful context here they'd have anywhere else in the app.
export default function PseoAgentSelectWebsite() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState(null); // null = loading
  const [statuses, setStatuses] = useState({});
  const [loadError, setLoadError] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchProjects()
      .then((all) => {
        if (cancelled) return;
        // An LPB-built project is just as PSEO-ready as one added through
        // this app's own /external-projects flow (source_url) — it has
        // live_url (once deployed) or github_repo instead, which
        // readSite.js already knows how to read from directly.
        const pseoProjects = (all || []).filter((p) => p.source_url || p.live_url || p.github_repo);
        setProjects(pseoProjects);
        Promise.all(
          pseoProjects.map((p) =>
            fetchAutoRunStatus(p.id)
              .then((s) => [p.id, s])
              .catch(() => [p.id, null])
          )
        ).then((pairs) => {
          if (!cancelled) setStatuses(Object.fromEntries(pairs));
        });
      })
      .catch((err) => !cancelled && setLoadError(err.message));
    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = (projects || []).filter((p) => {
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return (p.company_name || '').toLowerCase().includes(q) || (p.source_url || '').toLowerCase().includes(q);
  });

  return (
    <PseoAgentLayout showNewLink={false}>
      <main className="px-4 py-10">
        <div className="max-w-2xl mx-auto space-y-5">
          <PageHeader backTo="/" backLabel="Back to dashboard" icon={FilePlus2} title="Add New Page" subtitle="Choose which website to create a page for" />

          {loadError && <p className="text-sm text-danger">{loadError}</p>}

          {projects === null && !loadError && (
            <Card>
              <div className="space-y-3">
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
              </div>
            </Card>
          )}

          {projects !== null && projects.length === 0 && (
            <Card>
              <EmptyState
                icon={Globe}
                title="No websites connected yet"
                description="Add New Page needs an existing website to add a page to. Connect your first website to get started."
                action={
                  <Button onClick={() => navigate('/setup')}>
                    <FilePlus2 className="w-4 h-4" /> Add New Website
                  </Button>
                }
              />
            </Card>
          )}

          {projects !== null && projects.length > 0 && (
            <>
              {projects.length > 4 && (
                <div className="relative">
                  <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search your websites…"
                    className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border-gray-300 shadow-sm focus:border-accent focus:ring-accent"
                  />
                </div>
              )}

              <div className="space-y-2.5">
                {filtered.map((project) => {
                  const { label, tone } = summarizeRunStatus(statuses[project.id]);
                  return (
                    <Card
                      key={project.id}
                      padding="none"
                      className="cursor-pointer hover:border-accent/30 hover:shadow-popover transition-all"
                      onClick={() => navigate(`/projects/${project.id}/add-pages`)}
                    >
                      <div className="flex items-center gap-3 px-4 py-3.5">
                        <span className="flex w-10 h-10 shrink-0 items-center justify-center rounded-lg bg-accent text-xs font-semibold text-white">
                          {initialsFor(project.company_name)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-gray-900 truncate">{project.company_name}</p>
                          {project.source_url && (
                            <p className="text-xs font-mono text-gray-400 truncate">{project.source_url.replace(/^https?:\/\//, '')}</p>
                          )}
                        </div>
                        <Badge tone={tone} className="shrink-0 hidden sm:inline-flex">
                          {label}
                        </Badge>
                        <ArrowRight className="w-4 h-4 text-gray-300 shrink-0" />
                      </div>
                    </Card>
                  );
                })}
                {filtered.length === 0 && <p className="text-sm text-gray-400 text-center py-6">No websites match your search.</p>}
              </div>

              <p className="text-xs text-gray-400 text-center">
                Looking to connect a brand-new website instead?{' '}
                <Link to="/setup" className="text-accent font-medium hover:underline">
                  Add New Website
                </Link>
              </p>
            </>
          )}
        </div>
      </main>
    </PseoAgentLayout>
  );
}
