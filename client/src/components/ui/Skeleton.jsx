// A pulsing placeholder block — composed into shape-matched loading states
// (ProjectCardSkeleton, page skeletons) instead of a bare centered spinner.
export default function Skeleton({ className = '' }) {
  return <div className={`animate-pulse rounded-[6px] bg-gray-200 ${className}`} />;
}
