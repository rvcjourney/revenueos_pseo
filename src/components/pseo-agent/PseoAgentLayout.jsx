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
// renders <PseoAgentLayout> needed zero changes for this visual pass. This
// is a standalone product: no "back to Landing Page Builder" link, no LPB
// branding, no LPB routes reachable from here.
//
// Visual redesign (Lovable reference): the brand lockup that used to live
// in this file's own dark header moved into Sidebar.jsx (which now owns it
// at the top of the nav), so this Topbar is now a separate, light,
// content-area bar — the same two-tier shell shape the reference uses
// (dark sidebar + light top bar), not a second dark bar stacked under the
// first. ProjectSwitcher/CreditsBadge are unchanged components, only
// restyled for a light background (their dropdown panels were already
// light).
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
        <header className="sticky top-0 z-20 bg-white/85 backdrop-blur border-b border-slate-200">
          <div className="px-4 sm:px-6 h-16 flex items-center gap-4">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="sm:hidden text-slate-500 hover:text-slate-900 shrink-0"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="min-w-0 flex-1">{project && <ProjectSwitcher currentProject={project} />}</div>

            <div className="flex items-center gap-3 text-sm shrink-0">
              {showNewLink && (
                <Link
                  to="/setup"
                  className="hidden lg:inline-flex items-center gap-1.5 text-slate-500 hover:text-slate-900 font-medium"
                >
                  <Plus className="w-3.5 h-3.5" /> New strategy
                </Link>
              )}
              <CreditsBadge />
              <UserProfileMenu />
            </div>
          </div>
        </header>

        <div className="flex-1">{children}</div>
      </div>
    </div>
  );
}
