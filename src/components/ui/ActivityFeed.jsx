const DOT_TONE = {
  success: 'bg-success',
  primary: 'bg-primary',
  warning: 'bg-warning',
  danger: 'bg-danger',
  neutral: 'bg-slate-400',
};

// A vertical timeline of real events — every `items` entry must be derived
// from actual stored data (Dashboard.jsx builds these from each project's
// already-fetched page entries: real generation_status + real timestamp).
// Presentation only; this component never fetches or invents anything
// itself. `items`: [{ id, text, project, time, tone }].
export default function ActivityFeed({ items }) {
  if (!items.length) {
    return <p className="text-sm text-slate-400 py-2">No activity yet.</p>;
  }

  return (
    <ol className="relative space-y-4 pl-5">
      <span className="absolute left-[5px] top-1.5 bottom-1.5 w-px bg-slate-200" />
      {items.map((item) => (
        <li key={item.id} className="relative">
          <span className={`absolute -left-5 top-1.5 w-2.5 h-2.5 rounded-full ring-4 ring-white ${DOT_TONE[item.tone] || DOT_TONE.neutral}`} />
          <p className="text-sm text-slate-800 leading-snug">{item.text}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">{item.project}</span>
            <span className="text-[11px] text-slate-400">{item.time}</span>
          </div>
        </li>
      ))}
    </ol>
  );
}
