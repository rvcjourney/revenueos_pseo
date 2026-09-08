import { LogOut } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.js';
import Button from '../ui/Button.jsx';

// Every page's own action row (back-links, status badges, "Content
// plan"/"All pages" buttons, live-URL links, etc.) passes through
// `actions` — this bar itself only owns the page title/subtitle and the
// one truly global action (sign out), matching Figma's TopNav shape while
// keeping every page's real content exactly where it already was.
export function TopNav({ title, subtitle, actions }) {
  const { user, signOut } = useAuth();

  return (
    <header className="h-14 bg-white border-b border-gray-200 flex items-center px-6 gap-4 shrink-0">
      <div className="flex-1 min-w-0">
        <h1 className="text-base font-semibold text-gray-900 truncate">{title}</h1>
        {subtitle && <p className="text-xs text-gray-500 truncate">{subtitle}</p>}
      </div>

      {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}

      <div className="flex items-center gap-3 shrink-0">
        <span className="text-sm text-gray-500 hidden sm:inline">{user?.email}</span>
        <Button variant="ghost" size="sm" onClick={signOut}>
          <LogOut className="w-4 h-4" /> <span className="hidden sm:inline">Sign out</span>
        </Button>
      </div>
    </header>
  );
}

export default TopNav;
