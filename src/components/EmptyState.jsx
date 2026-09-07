// Generic icon + heading + description + optional CTA. Premium redesign
// pass: the `accent` variant's icon badge went from a gradient wash to a
// solid primary fill — same reasoning as Button.jsx.
export default function EmptyState({ icon: Icon, title, description, action, accent = false, bordered = true, className = '' }) {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center px-6 py-12 ${bordered ? 'rounded-2xl' : ''} ${
        accent ? 'bg-accent-soft border border-accent/15' : bordered ? 'border-2 border-dashed border-slate-200' : ''
      } ${className}`}
    >
      {Icon && (
        <div className={`w-12 h-12 rounded-full flex items-center justify-center mb-4 ${accent ? 'bg-accent' : 'bg-slate-100'}`}>
          <Icon className={`w-6 h-6 ${accent ? 'text-white' : 'text-slate-400'}`} />
        </div>
      )}
      <h3 className="text-base font-semibold text-slate-900 mb-1">{title}</h3>
      {description && <p className="text-sm text-slate-500 max-w-sm mb-5 leading-relaxed">{description}</p>}
      {action}
    </div>
  );
}
