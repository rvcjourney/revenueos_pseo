import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bot, Plus, Menu } from 'lucide-react';
import Sidebar from './Sidebar.jsx';
import ProjectSwitcher from './ProjectSwitcher.jsx';
import CreditsBadge from './CreditsBadge.jsx';
import UserProfileMenu from './UserProfileMenu.jsx';

// The PSEO Agent's own — and only — chrome: a persistent left Sidebar
// (Dashboard +, when a project is active, its Agent Activity/Publishing
// links) plus a top bar (logo, project switcher, credits, account menu).
// Replaces the earlier header-only/horizontal-tabs version — same external
// prop API as before (children/showNewLink/project/activeTab), so every
// page that already renders <PseoAgentLayout> needed zero changes for this
// redesign. This is a standalone product: no "back to Landing Page
// Builder" link, no LPB branding, no LPB routes reachable from here.
//
// `project` (optional — {id, company_name, source_url}) is what turns this
// into "workspace" chrome — see Sidebar.jsx's own comment for exactly which
// links that adds and why Setup/Review deliberately aren't among them.
// Pages with no project yet (Setup, the review gate, Dashboard) omit this
// prop and get the plain global sidebar only.
export default function PseoAgentLayout({ children, showNewLink = true, project = null, activeTab = null }) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="min-h-screen flex bg-slate-50">
      <Sidebar
        project={project}
        activeTab={activeTab}
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((v) => !v)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-slate-950 border-b border-white/10">
          <div className="px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="sm:hidden text-slate-300 hover:text-white shrink-0"
                aria-label="Open menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <Link to="/" className="flex items-center gap-2 shrink-0">
                <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-indigo-500 to-fuchsia-500 flex items-center justify-center">
                  <Bot className="w-4 h-4 text-white" />
                </div>
                <span className="font-semibold text-white tracking-tight hidden sm:inline">PSEO Agent</span>
              </Link>
              {project && (
                <div className="hidden md:block border-l border-white/10 pl-3 ml-1 min-w-0">
                  <ProjectSwitcher currentProject={project} />
                </div>
              )}
            </div>

            <div className="flex items-center gap-3 text-sm shrink-0">
              {showNewLink && (
                <Link to="/setup" className="hidden lg:inline-flex items-center gap-1.5 text-slate-300 hover:text-white font-medium">
                  <Plus className="w-3.5 h-3.5" /> New strategy
                </Link>
              )}
              <CreditsBadge />
              <UserProfileMenu />
            </div>
          </div>

          {/* On narrower screens the switcher doesn't fit next to the logo —
              it drops to its own row instead of disappearing, so switching
              projects is always reachable, not just on desktop. */}
          {project && (
            <div className="md:hidden px-4 pb-3">
              <ProjectSwitcher currentProject={project} />
            </div>
          )}
        </header>

        <div className="flex-1">{children}</div>
      </div>
    </div>
  );
}
