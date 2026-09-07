// Shared determinate progress bar — extracted from pages/PseoAgentRun.jsx's
// hand-rolled "h-2 rounded-full bg-slate-100" + inner fill div, which is the
// only place in the app that renders real (non-fake) progress. `value`/`max`
// derive the fill percentage; `label` is optional text rendered above the
// bar (the caller already had "N of M pages done" text — this just gives it
// a consistent home instead of ad-hoc flex/justify-between markup).
export default function ProgressBar({ value, max, label, sublabel }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div>
      {(label || sublabel) && (
        <div className="flex items-center justify-between text-xs text-muted-foreground mb-1.5">
          {label && <span>{label}</span>}
          {sublabel && <span>{sublabel}</span>}
        </div>
      )}
      <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
        <div className="h-full rounded-full bg-accent transition-[width] duration-500 ease-out" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
