import { Link, useLocation } from 'react-router-dom';
import { LayoutDashboard, Activity, Rocket, Globe, ChevronsLeft, ChevronsRight, Bot } from 'lucide-react';

// The persistent left navigation. Two sections:
// - Global (always shown): Dashboard — the project list. "Dashboard" and
//   "Websites" collapse into this one link deliberately, not two — both
//   would show the exact same list today (there's no separate aggregate-
//   stats overview vs. website-list distinction in this product yet), and a
//   second link pointing at the identical page would just be a confusing
//   duplicate.
// - Project-scoped (only when `project` is given): the "PSEO" section,
//   Agent Activity + Published Pages + Publishing. Agent Activity/Publishing
//   are the same two destinations the old header tabs pointed at, just
//   relocated; Published Pages is a later addition — a read-only list of
//   every page a publish has actually completed for, independent of
//   whichever run/batch produced it. Setup/Review are deliberately NOT here
//   — they're a one-time wizard flow for adding a new website (Setup ->
//   Review -> Run), never something you revisit for a website that already
//   exists, so a permanent sidebar link for them would either do nothing
//   useful or need to mean something different depending on when you
//   clicked it.
//
// Visual redesign (Lovable reference, PSEO Agent shell pass): logo lockup
// moved here from the old single dark header (PseoAgentLayout.jsx now
// renders a separate light Topbar instead) so the sidebar is a
// self-contained brand+nav unit; active items get a left accent bar; the
// collapse toggle moved to a footer row with its own label, matching the
// reference's own composition. Every `to`/route/prop below is unchanged —
// this file's external contract (props, links) is identical to before.
function SidebarLink({ to, icon: Icon, label, active, collapsed, onClick }) {
  return (
    <Link
      to={to}
      onClick={onClick}
      title={collapsed ? label : undefined}
      className={`group relative flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors ${
        collapsed ? 'justify-center px-0' : ''
      } ${active ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'text-sidebar-foreground hover:bg-sidebar-border hover:text-sidebar-accent-foreground'}`}
    >
      {active && <span className="absolute left-0 top-1/2 h-6 w-[3px] -translate-y-1/2 rounded-r bg-sidebar-primary" />}
      <Icon className="w-[18px] h-[18px] shrink-0" />
      {!collapsed && <span className="truncate">{label}</span>}
    </Link>
  );
}

export default function Sidebar({ project, activeTab, collapsed, onToggleCollapse, mobileOpen, onCloseMobile }) {
  const location = useLocation();
  const dashboardActive = location.pathname === '/';

  return (
    <>
      {/* Mobile backdrop — clicking it closes the slide-over sidebar, same
          two-step-dismiss convention (click outside) used by every other
          dropdown in this app. */}
      {mobileOpen && <div className="fixed inset-0 bg-slate-950/50 z-30 sm:hidden" onClick={onCloseMobile} />}

      <aside
        className={`fixed sm:static inset-y-0 left-0 z-40 bg-sidebar flex flex-col shrink-0 transition-[width,transform] duration-200 ${
          collapsed ? 'sm:w-16' : 'sm:w-60'
        } w-60 ${mobileOpen ? 'translate-x-0' : '-translate-x-full'} sm:translate-x-0`}
      >
        <div className={`flex h-16 items-center border-b border-sidebar-border px-4 ${collapsed ? 'justify-center px-0' : ''}`}>
          <Link to="/" className="flex items-center gap-2.5 min-w-0">
            <span className="flex w-9 h-9 shrink-0 items-center justify-center rounded-[10px] bg-gradient-to-br from-indigo-500 to-fuchsia-500 text-white">
              <Bot className="w-[18px] h-[18px]" />
            </span>
            {!collapsed && (
              <span className="leading-tight min-w-0">
                <span className="block truncate text-sm font-semibold text-sidebar-accent-foreground">PSEO Agent</span>
                <span className="block truncate text-[11px] text-sidebar-foreground">AI page builder</span>
              </span>
            )}
          </Link>
        </div>

        <nav className="flex-1 px-2 py-4 space-y-1 overflow-y-auto">
          <SidebarLink to="/" icon={LayoutDashboard} label="Dashboard" active={dashboardActive} collapsed={collapsed} onClick={onCloseMobile} />

          {project && (
            <>
              <div className={`px-2.5 pt-4 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-sidebar-foreground/70 ${collapsed ? 'text-center' : ''}`}>
                {collapsed ? '·' : 'PSEO'}
              </div>
              <SidebarLink
                to={`/projects/${project.id}`}
                icon={Activity}
                label="Agent Activity"
                active={activeTab === 'activity'}
                collapsed={collapsed}
                onClick={onCloseMobile}
              />
              <SidebarLink
                to={`/projects/${project.id}/published-pages`}
                icon={Globe}
                label="Published Pages"
                active={activeTab === 'published'}
                collapsed={collapsed}
                onClick={onCloseMobile}
              />
              <SidebarLink
                to={`/projects/${project.id}/connections`}
                icon={Rocket}
                label="Publishing"
                active={activeTab === 'publishing'}
                collapsed={collapsed}
                onClick={onCloseMobile}
              />
            </>
          )}
        </nav>

        <div className="border-t border-sidebar-border p-3">
          <button
            type="button"
            onClick={onToggleCollapse}
            className={`hidden sm:flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-border hover:text-sidebar-accent-foreground ${
              collapsed ? 'justify-center' : ''
            }`}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? (
              <ChevronsRight className="w-4 h-4" />
            ) : (
              <>
                <ChevronsLeft className="w-4 h-4" /> Collapse
              </>
            )}
          </button>
        </div>
      </aside>
    </>
  );
}
