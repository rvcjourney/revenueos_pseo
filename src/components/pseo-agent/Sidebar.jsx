import { Link, useLocation } from 'react-router-dom';
import { LayoutDashboard, Activity, Rocket, ChevronsLeft, ChevronsRight } from 'lucide-react';

// The persistent left navigation. Two sections:
// - Global (always shown): Dashboard — the project list. "Dashboard" and
//   "Websites" collapse into this one link deliberately, not two — both
//   would show the exact same list today (there's no separate aggregate-
//   stats overview vs. website-list distinction in this product yet), and a
//   second link pointing at the identical page would just be a confusing
//   duplicate.
// - Project-scoped (only when `project` is given): the "PSEO" section,
//   Agent Activity + Publishing — the same two destinations the old header
//   tabs pointed at, just relocated. Setup/Review are deliberately NOT here
//   — they're a one-time wizard flow for adding a new website (Setup ->
//   Review -> Run), never something you revisit for a website that already
//   exists, so a permanent sidebar link for them would either do nothing
//   useful or need to mean something different depending on when you
//   clicked it.
function SidebarLink({ to, icon: Icon, label, active, collapsed, onClick }) {
  return (
    <Link
      to={to}
      onClick={onClick}
      title={collapsed ? label : undefined}
      className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-medium transition-colors ${
        active ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-white hover:bg-white/5'
      }`}
    >
      <Icon className="w-4 h-4 shrink-0" />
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
        className={`fixed sm:static inset-y-0 left-0 z-40 bg-slate-950 border-r border-white/10 flex flex-col shrink-0 transition-[width,transform] duration-200 ${
          collapsed ? 'sm:w-16' : 'sm:w-56'
        } w-56 ${mobileOpen ? 'translate-x-0' : '-translate-x-full'} sm:translate-x-0`}
      >
        <div className="flex items-center justify-end px-2 py-2.5 border-b border-white/5">
          <button
            type="button"
            onClick={onToggleCollapse}
            className="hidden sm:flex text-slate-400 hover:text-white p-1.5 rounded-md hover:bg-white/5 transition-colors"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <ChevronsRight className="w-4 h-4" /> : <ChevronsLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 px-2 py-3 space-y-0.5 overflow-y-auto">
          <SidebarLink to="/" icon={LayoutDashboard} label="Dashboard" active={dashboardActive} collapsed={collapsed} onClick={onCloseMobile} />

          {project && (
            <>
              <div className={`px-2.5 pt-4 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500 ${collapsed ? 'text-center' : ''}`}>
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
      </aside>
    </>
  );
}
