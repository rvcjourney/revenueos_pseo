import Card from './Card.jsx';
import Skeleton from './Skeleton.jsx';

// A single dashboard overview tile — icon, big number, label. Every value
// this renders must come from real, already-fetched data (Dashboard.jsx's
// own comment explains exactly which); `value={null}` renders a loading
// skeleton instead of a placeholder number, so a still-loading stat is
// never mistaken for a real zero.
export default function StatCard({ icon: Icon, label, value, tone = 'primary' }) {
  const toneClass = {
    primary: 'bg-primary-soft text-primary',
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
          <p className="text-2xl font-semibold text-slate-900 leading-tight">{value}</p>
        )}
        <p className="text-xs text-slate-500 mt-0.5">{label}</p>
      </div>
    </Card>
  );
}
