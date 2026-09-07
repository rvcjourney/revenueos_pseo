const PADDING = {
  none: '',
  sm: 'p-4',
  md: 'p-6',
  lg: 'p-8',
};

// The bg-white/rounded-2xl/shadow/border wrapper used by every card in the
// app — one place to adjust card depth/radius everywhere at once. `shadow-card`
// (tailwind.config.js) is a deliberately quiet 1-2px shadow, not a heavy drop
// shadow — cards should read as "a subtly raised surface," not "a floating
// panel."
export default function Card({ padding = 'md', className = '', children, ...props }) {
  return (
    <div
      className={`bg-white rounded-2xl shadow-card border border-slate-200/80 ${PADDING[padding]} ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}
