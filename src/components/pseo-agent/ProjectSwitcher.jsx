import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, Plus, Search, Loader2 } from 'lucide-react';
import { fetchProjects, fetchAutoRunStatus } from '../../api.js';
import { summarizeRunStatus } from '../../lib/pseoStatus.js';
import Badge from '../ui/Badge.jsx';

// The multi-project switcher — the piece of navigation that makes "manage
// several websites without losing context" actually usable, per the
// product's multi-tenant requirement. `currentProject` (optional —
// {id, company_name, source_url}) is whatever the calling page already has
// in hand; the dropdown's own project list + per-project status is fetched
// fresh only when opened, not on every render, so this stays cheap to mount
// on every workspace page.
export default function ProjectSwitcher({ currentProject }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState(null); // null = not yet loaded
  const [statuses, setStatuses] = useState({});
  const [query, setQuery] = useState('');
  const [loadError, setLoadError] = useState('');
  const containerRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(e) {
      if (containerRef.current && !containerRef.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (!open || projects !== null) return;
    let cancelled = false;
    fetchProjects()
      .then((all) => {
        if (cancelled) return;
        // Same Supabase project is shared with the separate Landing Page
        // Builder app — source_url is only ever set by THIS app's own
        // project-creation routes, so it's the correct filter to keep that
        // product's projects out of this switcher entirely.
        const pseoProjects = (all || []).filter((p) => p.source_url);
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
  }, [open, projects]);

  const filtered = (projects || []).filter((p) => {
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return (p.company_name || '').toLowerCase().includes(q) || (p.source_url || '').toLowerCase().includes(q);
  });

  function goToProject(id) {
    setOpen(false);
    navigate(`/projects/${id}`);
  }

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-100 transition-colors max-w-[16rem]"
      >
        <div className="min-w-0">
          <p className="text-sm font-medium text-slate-900 truncate">{currentProject?.company_name || 'Select a website'}</p>
          {currentProject?.source_url && (
            <p className="text-[11px] font-mono text-slate-400 truncate">{currentProject.source_url.replace(/^https?:\/\//, '')}</p>
          )}
        </div>
        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-1.5 w-72 bg-white rounded-xl shadow-popover border border-slate-200 z-50 overflow-hidden">
          <div className="p-2 border-b border-slate-100">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search websites…"
                className="w-full pl-8 pr-2 py-1.5 text-sm rounded-lg border border-slate-200 focus:border-accent focus:ring-accent"
              />
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto">
            {projects === null && (
              <div className="flex items-center justify-center py-6">
                <Loader2 className="w-4 h-4 text-slate-300 animate-spin" />
              </div>
            )}
            {loadError && <p className="text-xs text-red-600 px-3 py-3">{loadError}</p>}
            {projects !== null && !filtered.length && (
              <p className="text-xs text-slate-400 px-3 py-4 text-center">
                {projects.length ? 'No websites match your search.' : 'No websites yet.'}
              </p>
            )}
            {filtered.map((p) => {
              const { label, tone } = summarizeRunStatus(statuses[p.id]);
              const active = p.id === currentProject?.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => goToProject(p.id)}
                  className={`w-full text-left px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50 transition-colors ${active ? 'bg-accent-soft/60' : ''}`}
                >
                  <div className="min-w-0">
                    <p className={`text-sm font-medium truncate ${active ? 'text-accent' : 'text-slate-800'}`}>{p.company_name}</p>
                    {p.source_url && <p className="text-[11px] font-mono text-slate-400 truncate">{p.source_url.replace(/^https?:\/\//, '')}</p>}
                  </div>
                  <Badge tone={tone} className="shrink-0">
                    {label}
                  </Badge>
                </button>
              );
            })}
          </div>

          <div className="border-t border-slate-100">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate('/setup');
              }}
              className="w-full flex items-center gap-2 px-3 py-2.5 text-sm font-medium text-accent hover:bg-accent-soft/60 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" /> Add website
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate('/');
              }}
              className="w-full text-left px-3 py-2 text-xs text-slate-400 hover:text-slate-600"
            >
              Manage websites →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
