const CONTROL_CLASSES =
  'w-full rounded-[6px] border-gray-200 text-sm text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:ring-blue-500 disabled:bg-gray-50 disabled:text-gray-400';

// Labeled input/textarea with optional helper text — replaces the repeated
// <label>+<input> blocks that used to be hand-written in every form.
// `as="textarea"` renders a <textarea> instead; everything else (value,
// onChange, placeholder, rows, required, disabled, ...) passes straight
// through to the underlying control. `error` is optional — most call sites
// still show their own inline error paragraph, this just gives the field
// itself a red border when the caller has one to show.
export default function Field({ label, helperText, error, as = 'input', className = '', ...props }) {
  const Control = as === 'textarea' ? 'textarea' : 'input';
  return (
    <label className="block">
      <span className="block text-sm font-medium text-gray-700 mb-1.5">{label}</span>
      <Control
        className={`${CONTROL_CLASSES} ${error ? 'border-red-400' : ''} ${className}`}
        {...props}
      />
      {error ? (
        <span className="block text-xs text-red-600 mt-1.5">{error}</span>
      ) : (
        helperText && <span className="block text-xs text-gray-400 mt-1.5">{helperText}</span>
      )}
    </label>
  );
}
