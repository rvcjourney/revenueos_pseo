const CONTROL_CLASSES =
  'w-full rounded-lg border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 shadow-sm transition-shadow focus:border-accent focus:ring-accent disabled:bg-slate-50 disabled:text-slate-400';

// Labeled input/textarea/select with optional helper text — replaces
// repeated <label>+<input> blocks. `as="textarea"` renders a <textarea>,
// `as="select"` renders a <select> (pass <option> elements as children);
// everything else (value, onChange, placeholder, rows, required, disabled,
// ...) passes straight through to the underlying control. `required` adds a
// small accent asterisk next to the label — presentation only, the actual
// `required` attribute still passes through to the control itself.
export default function Field({ label, required, helperText, as = 'input', className = '', ...props }) {
  const Control = as === 'textarea' ? 'textarea' : as === 'select' ? 'select' : 'input';
  return (
    <label className="block">
      {label && (
        <span className="flex items-baseline gap-1 text-sm font-medium text-slate-700 mb-1.5">
          {label}
          {required && <span className="text-accent">*</span>}
        </span>
      )}
      <Control required={required} className={`${CONTROL_CLASSES} ${className}`} {...props} />
      {helperText && <span className="block text-xs text-slate-400 mt-1.5 leading-relaxed">{helperText}</span>}
    </label>
  );
}
