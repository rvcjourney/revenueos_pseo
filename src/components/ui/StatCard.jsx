import { ArrowUp } from 'lucide-react';
import Card from './Card.jsx';
import Skeleton from './Skeleton.jsx';

// A single dashboard overview tile — icon, big number, label, and an
// optional small trend pill underneath. Every value this renders must come
// from real, already-fetched data (Dashboard.jsx's own comment explains
// exactly which); `value={null}` renders a loading skeleton instead of a
// placeholder number, so a still-loading stat is never mistaken for a real
// zero. `trend` (optional, e.g. "3 this week") must likewise be a real,
// honestly-computed delta (a count of real rows within a real time window)
// — never a fabricated percentage; omit it entirely for a stat with no
// meaningful time-window comparison rather than inventing one.
export default function StatCard({ icon: Icon, label, value, trend, tone = 'primary' }) {
  const toneClass = {
    primary: 'bg-accent-soft text-accent',
    success: 'bg-success-soft text-success',
    warning: 'bg-warning-soft text-warning',
  }[tone];

  return (
    <Card className="flex items-center gap-4">
      <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${toneClass}`}>
        <Icon className="w-5 h-5" />
      </div>
      <div className="min-w-0">
        {value === null ? (
          <Skeleton className="h-7 w-12 mb-1" />
        ) : (
          <p className="text-2xl font-bold text-slate-900 leading-tight">{value}</p>
        )}
        <p className="text-xs text-slate-500 mt-0.5">{label}</p>
        {trend && value !== null && (
          <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-success mt-1">
            <ArrowUp className="w-3 h-3" /> {trend}
          </span>
        )}
      </div>
    </Card>
  );
}
