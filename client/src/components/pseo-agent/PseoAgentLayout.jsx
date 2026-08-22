import { Link } from 'react-router-dom';
import { Bot, ArrowLeft, Plus } from 'lucide-react';

// The PSEO Agent's own chrome — deliberately distinct from the main app's
// white header + indigo "Landing Page Builder" wordmark (Dashboard.jsx) so
// this reads immediately as its own product surface, not another section of
// the Content Plan page. A dark bar (vs. the main app's light one) is enough
// to make that unmistakable without a second design system: every page
// under /pseo-agent still uses the same ui/ primitives (Card/Button/Field/
// Badge) as the rest of the app — see CLAUDE.md's "reuse the existing
// backend + component primitives, only the surface/placement is new."
export default function PseoAgentLayout({ children, showNewLink = true }) {
  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-slate-950">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4">
          <Link to="/pseo-agent" className="flex items-center gap-2 shrink-0">
            <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-indigo-500 to-fuchsia-500 flex items-center justify-center">
              <Bot className="w-4 h-4 text-white" />
            </div>
            <span className="font-semibold text-white tracking-tight">PSEO Agent</span>
          </Link>
          <div className="flex items-center gap-4 text-sm">
            {showNewLink && (
              <Link to="/pseo-agent/new" className="hidden sm:inline-flex items-center gap-1.5 text-slate-300 hover:text-white font-medium">
                <Plus className="w-3.5 h-3.5" /> New strategy
              </Link>
            )}
            <Link to="/" className="inline-flex items-center gap-1.5 text-slate-400 hover:text-white">
              <ArrowLeft className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Landing Page Builder</span>
            </Link>
          </div>
        </div>
      </header>
      {children}
    </div>
  );
}
