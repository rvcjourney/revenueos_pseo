import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import Skeleton from './Skeleton.jsx';

// The "back link + icon + title + subtitle" header repeated identically
// across the per-project sub-pages (PseoAgentConnections.jsx,
// PseoAgentPublishedPages.jsx) — extracted once a second real call site
// needed the exact same markup, per this app's own established "own
// component only once it's shared" convention. `subtitleLoading` renders
// the same Skeleton placeholder both call sites already used while the
// project name is still being fetched.
export default function PageHeader({ backTo, backLabel = 'Back to workflow', icon: Icon, title, subtitle, subtitleLoading, actions }) {
  return (
    <div className="space-y-3">
      {backTo && (
        <Link to={backTo} className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700">
          <ArrowLeft className="w-4 h-4" /> {backLabel}
        </Link>
      )}
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2 min-w-0">
          {Icon && <Icon className="w-5 h-5 text-indigo-600 shrink-0" />}
          <div className="min-w-0">
            <h1 className="text-xl font-semibold text-slate-900 truncate">{title}</h1>
            {subtitleLoading ? (
              <Skeleton className="h-4 w-32 mt-1" />
            ) : (
              subtitle && <p className="text-sm text-slate-500 mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
        </div>
        {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
      </div>
    </div>
  );
}
