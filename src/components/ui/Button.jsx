import { Loader2 } from 'lucide-react';

// Premium redesign pass: primary went from a gradient wash
// (bg-gradient-to-r from-indigo-600 to-violet-600) to one solid brand color
// — a restrained, confident SaaS surface uses a single accent, not a
// gradient on every button. Same variant/size/prop contract as before, so
// every existing call site needed zero changes.
const VARIANTS = {
  primary: 'bg-primary text-primary-foreground shadow-sm hover:bg-primary-hover active:bg-primary-active',
  secondary: 'bg-white text-slate-700 border border-slate-300 shadow-sm hover:bg-slate-50 hover:border-slate-400',
  ghost: 'text-slate-500 hover:text-slate-900 hover:bg-slate-100',
  danger: 'bg-white text-danger border border-red-200 shadow-sm hover:bg-danger-soft hover:border-red-300',
};

const SIZES = {
  sm: 'px-3 py-1.5 text-xs',
  md: 'px-4 py-2 text-sm',
  lg: 'px-5 py-3 text-sm',
};

// Shared primary/secondary/ghost/danger button — collapses the
// loading-spinner + disabled boilerplate that would otherwise be
// hand-repeated in every form.
export default function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  fullWidth = false,
  className = '',
  children,
  ...props
}) {
  return (
    <button
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${VARIANTS[variant]} ${SIZES[size]} ${fullWidth ? 'w-full' : ''} ${className}`}
      {...props}
    >
      {loading && <Loader2 className="w-4 h-4 animate-spin" />}
      {children}
    </button>
  );
}
