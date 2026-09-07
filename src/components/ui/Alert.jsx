import { Info, AlertTriangle, XCircle, CheckCircle2, X } from 'lucide-react';

// Shared inline banner/alert — replaces the ad-hoc "border-amber-200
// bg-amber-50" / bare "text-red-600" blocks that were hand-repeated across
// nearly every form and status view in this app (Setup's server error,
// Review's finalize error, Run's warnings banner and per-entry error lines,
// Connections' row errors). One consistent shape for "here is something the
// user needs to notice," instead of every page inventing its own.
const TONE = {
  info: { wrap: 'bg-info-soft border-blue-200 text-blue-800', icon: Info, iconClass: 'text-info' },
  warning: { wrap: 'bg-warning-soft border-amber-200 text-amber-800', icon: AlertTriangle, iconClass: 'text-warning' },
  danger: { wrap: 'bg-danger-soft border-red-200 text-red-800', icon: XCircle, iconClass: 'text-danger' },
  success: { wrap: 'bg-success-soft border-emerald-200 text-emerald-800', icon: CheckCircle2, iconClass: 'text-success' },
};

export default function Alert({ tone = 'info', title, children, onDismiss, className = '' }) {
  const t = TONE[tone];
  const Icon = t.icon;
  return (
    <div className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm ${t.wrap} ${className}`}>
      <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${t.iconClass}`} />
      <div className="min-w-0 flex-1 space-y-1 leading-relaxed">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className="text-[13px] opacity-90">{children}</div>}
      </div>
      {onDismiss && (
        <button type="button" onClick={onDismiss} className="shrink-0 opacity-60 hover:opacity-100 transition-opacity" aria-label="Dismiss">
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}

// A bare inline message with no card/border chrome — for compact per-field
// error text under a Field, where a full banner would be too heavy. Kept in
// this same file since it's the same "one shared way to show a problem"
// concern, just a smaller visual weight.
export function InlineError({ children }) {
  if (!children) return null;
  return <p className="text-xs text-danger mt-1.5">{children}</p>;
}
