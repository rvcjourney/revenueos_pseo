// Shared "pick exactly one option" control — replaces the pill-button-group
// pattern that was independently hand-copied in three places (Setup's
// publishing-method picker, Setup's AI-provider picker,
// DeploymentMethodFields' method picker), each with its own near-identical
// `px-3 py-1.5 rounded-lg ... bg-indigo-600 border-indigo-600` string. One
// shared component so all three read and behave identically, and so a
// future visual tweak only has to happen once. `options`: [{ value, label,
// dot? }] — `dot` (optional, a Tailwind bg-* class) renders a small status
// dot after the label, used by the AI-provider picker's "key configured"
// indicator.
export default function SegmentedControl({ options, value, onChange, disabled }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            disabled={disabled || opt.disabled}
            title={opt.title}
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
              active ? 'bg-accent border-accent text-white shadow-sm' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50 hover:border-gray-400'
            }`}
          >
            {opt.label}
            {opt.dot && <span className={`inline-block w-1.5 h-1.5 rounded-full ${opt.dot}`} />}
          </button>
        );
      })}
    </div>
  );
}
