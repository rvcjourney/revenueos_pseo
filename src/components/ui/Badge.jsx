const TONES = {
  live: 'bg-emerald-100 text-emerald-700',
  failed: 'bg-red-100 text-red-700',
  running: 'bg-amber-100 text-amber-700',
  neutral: 'bg-slate-100 text-slate-600',
  approved: 'bg-indigo-100 text-indigo-700',
};

// Generalized status pill — callers derive `tone` from whatever shape their
// own status data happens to be in.
export default function Badge({ tone = 'neutral', children, className = '' }) {
  return (
    <span className={`inline-flex items-center text-xs font-medium px-2 py-0.5 rounded-full ${TONES[tone]} ${className}`}>
      {children}
    </span>
  );
}
