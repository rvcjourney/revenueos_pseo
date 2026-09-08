import { Link, useLocation } from 'react-router-dom';
import {
  Sparkles,
  LayoutGrid,
  LayoutTemplate,
  Tag,
  BarChart3,
  Puzzle,
  Settings as SettingsIcon,
} from 'lucide-react';

const NAV_ITEMS = [
  { label: 'Dashboard', path: '/', icon: LayoutGrid },
  { label: 'Templates', path: '/templates', icon: LayoutTemplate },
  { label: 'Keywords', path: '/keywords', icon: Tag },
  { label: 'Analytics', path: '/analytics', icon: BarChart3 },
  { label: 'Integrations', path: '/integrations', icon: Puzzle },
  { label: 'Settings', path: '/settings', icon: SettingsIcon },
];

// The Figma design's persistent left sidebar, reproduced as the single
// shared shell for the whole authenticated app (replacing every page's own
// hand-rolled header, and PseoAgentLayout's separate dark top bar). Figma's
// own "Projects" and "Generated Pages" nav items are deliberately dropped —
// this app has no cross-project equivalent for either (Dashboard already
// *is* the project list; generated pages only ever exist per-project) — see
// the implementation plan for why.
export function Sidebar() {
  const location = useLocation();
  const isActive = (path) => (path === '/' ? location.pathname === '/' : location.pathname.startsWith(path));

  return (
    <aside className="flex flex-col w-56 shrink-0 h-full bg-white border-r border-gray-200">
      <div className="flex items-center h-14 px-4 border-b border-gray-100 gap-2.5">
        <div className="w-7 h-7 rounded-[6px] bg-blue-600 flex items-center justify-center shrink-0">
          <Sparkles className="w-4 h-4 text-white" />
        </div>
        <span className="font-semibold text-gray-900 text-sm tracking-tight">QuickSEO</span>
      </div>

      <nav className="flex-1 py-3 px-2 flex flex-col gap-0.5 overflow-y-auto">
        {NAV_ITEMS.map(({ label, path, icon: Icon }) => (
          <Link
            key={path}
            to={path}
            className={`flex items-center gap-3 px-2.5 py-2 rounded-[6px] text-sm font-medium transition-colors ${
              isActive(path) ? 'bg-blue-600 text-white' : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
            }`}
          >
            <Icon className={`w-4 h-4 shrink-0 ${isActive(path) ? 'text-white' : 'text-gray-400'}`} />
            <span>{label}</span>
          </Link>
        ))}
      </nav>
    </aside>
  );
}

export default Sidebar;
