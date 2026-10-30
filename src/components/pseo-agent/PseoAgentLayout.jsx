import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Menu } from 'lucide-react';
import Sidebar from './Sidebar.jsx';
import ProjectSwitcher from './ProjectSwitcher.jsx';
import CreditsBadge from './CreditsBadge.jsx';
import UserProfileMenu from './UserProfileMenu.jsx';

// The PSEO Agent's own — and only — chrome: a persistent left Sidebar
// (brand + Dashboard, and when a project is active, its Agent Activity/
// Published Pages/Publishing links) plus a light sticky Topbar (project
// switcher, credits, account menu). Same external prop API as before
// (children/showNewLink/project/activeTab), so every page that already
// renders <PseoAgentLayout> needed zero changes for this visual pass.
//
// `project` (optional — {id, company_name, source_url}) is what turns this
// into "workspace" chrome — see Sidebar.jsx's own comment for exactly which
// links that adds. Pages with no project yet (Setup, the review gate,
// Dashboard) omit this prop and get the plain global sidebar only.

// Same build-time flag Sidebar.jsx checks (see its own comment) — kept as
// its own local copy rather than a shared import since it's one line, read
// directly from Vite's own env, in both files.
const IS_LPB_EMBED = import.meta.env.VITE_EMBED_MODE === 'lpb';

export default function PseoAgentLayout({ children, showNewLink = true, project = null, activeTab = null }) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="min-h-screen flex bg-gray-50">
      <Sidebar
        project={project}
        activeTab={activeTab}
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((v) => !v)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 bg-white/85 backdrop-blur border-b border-gray-200">
          <div className="px-4 sm:px-6 h-14 flex items-center gap-4">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="sm:hidden text-gray-500 hover:text-gray-900 shrink-0"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="min-w-0 flex-1">{project && <ProjectSwitcher currentProject={project} />}</div>

            <div className="flex items-center gap-3 text-sm shrink-0">
              {showNewLink && (
                <Link
                  to="/setup"
                  className="hidden lg:inline-flex items-center gap-1.5 text-gray-500 hover:text-gray-900 font-medium transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" /> New strategy
                </Link>
              )}
              {!IS_LPB_EMBED && <CreditsBadge />}
              <span className="h-5 w-px bg-gray-200 hidden sm:block" />
              <UserProfileMenu />
            </div>
          </div>
        </header>

        <div className="flex-1">{children}</div>
      </div>
    </div>
  );
}
