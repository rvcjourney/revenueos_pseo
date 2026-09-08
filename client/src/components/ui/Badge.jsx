const TONES = {
  live: 'bg-emerald-50 text-emerald-700 border border-emerald-100',
  failed: 'bg-red-50 text-red-700 border border-red-100',
  running: 'bg-amber-50 text-amber-700 border border-amber-100',
  neutral: 'bg-gray-100 text-gray-600 border border-gray-200',
  // Added for PSEO entry statuses (CLAUDE.md §14) — approved doesn't map
  // cleanly onto any existing tone's meaning, so it gets its own.
  approved: 'bg-indigo-50 text-indigo-700 border border-indigo-100',
};

// Generalizes the status-pill pattern that used to be inline in
// ProjectCard's own STATUS_STYLES map — reused there and on ProjectDetail's
// header. Callers derive `tone` from whatever shape their own status data
// happens to be in (the dashboard-list project object and the polled
// generation object use different field names for the same concept).
export default function Badge({ tone = 'neutral', children, className = '' }) {
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-medium font-mono px-2 py-0.5 rounded-full ${TONES[tone]} ${className}`}>
      {children}
    </span>
  );
}
