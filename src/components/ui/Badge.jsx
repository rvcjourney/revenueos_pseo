// Solid-tint status pills — same tone names/prop contract as before
// (callers derive `tone` from whatever shape their own status data happens
// to be in), refined with a hairline ring so a pill reads as a distinct
// object against a white card rather than a flat color patch.
const TONES = {
  live: 'bg-success-soft text-success ring-1 ring-inset ring-emerald-600/15',
  failed: 'bg-danger-soft text-danger ring-1 ring-inset ring-red-600/15',
  running: 'bg-warning-soft text-warning ring-1 ring-inset ring-amber-600/15',
  neutral: 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-500/10',
  approved: 'bg-accent-soft text-accent ring-1 ring-inset ring-accent/15',
};

export default function Badge({ tone = 'neutral', children, className = '' }) {
  return (
    <span className={`inline-flex items-center text-xs font-medium px-2 py-0.5 rounded-full whitespace-nowrap ${TONES[tone]} ${className}`}>
      {children}
    </span>
  );
}
