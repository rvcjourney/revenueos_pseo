const CONTROL_CLASSES =
  'w-full rounded-lg border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-indigo-500 disabled:bg-slate-50 disabled:text-slate-400';

// Labeled input/textarea/select with optional helper text — replaces
// repeated <label>+<input> blocks. `as="textarea"` renders a <textarea>,
// `as="select"` renders a <select> (pass <option> elements as children);
// everything else (value, onChange, placeholder, rows, required, disabled,
// ...) passes straight through to the underlying control.
export default function Field({ label, helperText, as = 'input', className = '', ...props }) {
  const Control = as === 'textarea' ? 'textarea' : as === 'select' ? 'select' : 'input';
  return (
    <label className="block">
      <span className="block text-sm font-medium text-slate-700 mb-1.5">{label}</span>
      <Control className={`${CONTROL_CLASSES} ${className}`} {...props} />
      {helperText && <span className="block text-xs text-slate-400 mt-1.5">{helperText}</span>}
    </label>
  );
}
