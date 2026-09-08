// Generic icon + heading + description + optional CTA — reused for the
// dashboard's first-time state and ProjectDetail's "no live preview yet"
// placeholder, so both read as one deliberate design instead of two
// one-off blocks.
export default function EmptyState({ icon: Icon, title, description, action, accent = false, bordered = true, className = '' }) {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center px-6 py-12 ${bordered ? 'rounded-[8px]' : ''} ${
        accent
          ? 'bg-blue-50 border border-blue-100'
          : bordered
            ? 'border-2 border-dashed border-gray-200'
            : ''
      } ${className}`}
    >
      {Icon && (
        <div
          className={`w-12 h-12 rounded-full flex items-center justify-center mb-4 ${
            accent ? 'bg-blue-600' : 'bg-gray-100'
          }`}
        >
          <Icon className={`w-6 h-6 ${accent ? 'text-white' : 'text-gray-400'}`} />
        </div>
      )}
      <h3 className="text-base font-semibold text-gray-900 mb-1">{title}</h3>
      {description && <p className="text-sm text-gray-500 max-w-sm mb-5">{description}</p>}
      {action}
    </div>
  );
}
