// A pulsing placeholder block — composed into shape-matched loading states.
export default function Skeleton({ className = '' }) {
  return <div className={`animate-pulse rounded-lg bg-slate-200 ${className}`} />;
}
