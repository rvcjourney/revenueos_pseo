import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.js';

// Avatar-initial + dropdown, replacing the old plain "Sign out" text link —
// the account-identity piece the sidebar/top-bar reference calls for.
// Reuses the existing useAuth()/signOut() exactly as before; this is
// presentation only, no new auth logic.
function initialFor(user) {
  const name = user?.user_metadata?.full_name?.trim();
  if (name) return name[0].toUpperCase();
  return (user?.email || '?')[0].toUpperCase();
}

export default function UserProfileMenu() {
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(e) {
      if (containerRef.current && !containerRef.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  async function handleSignOut() {
    await signOut();
    navigate('/login', { replace: true });
  }

  if (!user) return null;

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-8 h-8 rounded-full bg-gradient-to-br from-indigo-500 to-fuchsia-500 flex items-center justify-center text-white text-sm font-semibold hover:opacity-90 transition-opacity shrink-0"
        aria-label="Account menu"
      >
        {initialFor(user)}
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-1.5 w-56 bg-white rounded-xl shadow-lg border border-slate-200 z-50 overflow-hidden">
          <div className="px-3.5 py-3 border-b border-slate-100">
            <p className="text-sm font-medium text-slate-900 truncate">{user.user_metadata?.full_name || 'Your account'}</p>
            <p className="text-xs text-slate-400 truncate">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full flex items-center gap-2 px-3.5 py-2.5 text-sm text-slate-600 hover:bg-slate-50 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}
