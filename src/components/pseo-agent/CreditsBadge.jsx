import { useEffect, useRef, useState } from 'react';
import { Coins } from 'lucide-react';

// Account-level credits — a UI slot for a real credits/usage API that does
// not exist in this backend yet (confirmed: no route, no table, no billing
// logic anywhere in server/pseo/ or server/lib/ as of this pass). Per this
// feature's own explicit instruction — "do not invent the calculation,"
// "do not pretend fake credits are real user balances" — this deliberately
// shows no number at all rather than a plausible-looking placeholder like
// "1,240" that a user could mistake for their real balance. Swap the
// disabled state below for a real fetch the moment a backend endpoint
// exists; nothing else about this component needs to change.
export default function CreditsBadge() {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(e) {
      if (containerRef.current && !containerRef.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 border border-slate-200 hover:border-slate-300 rounded-full px-2.5 py-1 transition-colors"
      >
        <Coins className="w-3.5 h-3.5" /> Credits
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-1.5 w-64 bg-white rounded-xl shadow-popover border border-slate-200 z-50 p-4">
          <p className="text-sm font-semibold text-slate-900 mb-1">Credits</p>
          <p className="text-xs text-slate-500 leading-relaxed">
            Usage-based billing isn't live yet — this account isn't metered, and nothing here is charging or limiting
            your generations right now.
          </p>
        </div>
      )}
    </div>
  );
}
