import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Coins } from 'lucide-react';
import { fetchCredits } from '../../api.js';

// Header credit balance (available = balance − credits held for pages in
// progress), linking to the Credits page. Shows nothing while loading or if
// credits are unavailable, so the header never shows a made-up number.
export default function CreditsBadge() {
  const [available, setAvailable] = useState(null);
  const [off, setOff] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetchCredits()
      .then((a) => {
        if (cancelled) return;
        setOff(a.mode === 'off');
        setAvailable(a.available);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Credits switched off (or not loaded yet): show nothing.
  if (off) return null;

  return (
    <Link
      to="/credits"
      className="flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-gray-900 border border-gray-200 hover:border-gray-300 rounded-full px-2.5 py-1 transition-colors"
      title="Credits"
    >
      <Coins className="w-3.5 h-3.5" />
      {available === null ? 'Credits' : <span className="tabular-nums">{available} credits</span>}
    </Link>
  );
}
