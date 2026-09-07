// Small uppercase/tracked eyebrow label used to head a grouped block of a
// form/card — gives each section a clear identity instead of every group
// looking like a plain paragraph under a border-top. Used by both
// PseoAgentSetup.jsx and PseoAgentAddPages.jsx, which is why it lives here
// rather than duplicated in one of them.
export default function SectionLabel({ icon: Icon, children }) {
  return (
    <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-subtle-foreground mb-3">
      {Icon && <Icon className="w-3.5 h-3.5" />}
      {children}
    </div>
  );
}
