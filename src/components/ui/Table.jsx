// Shared table shell — consistent header/row/hover treatment for the one
// real data table in this app (PublishedPages.jsx). `Table` owns the
// scroll-container + <table> element; `Th`/`Td` are thin styled wrappers so
// call sites stay plain, readable JSX instead of repeating utility classes
// on every cell.
export function Table({ children }) {
  return (
    <div className="overflow-x-auto -mx-px">
      <table className="w-full text-sm border-collapse">{children}</table>
    </div>
  );
}

export function Th({ children, align = 'left', className = '' }) {
  return (
    <th
      className={`px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-subtle-foreground bg-slate-50/60 border-b border-slate-200 ${align === 'right' ? 'text-right' : 'text-left'} ${className}`}
    >
      {children}
    </th>
  );
}

export function Td({ children, align = 'left', className = '' }) {
  return (
    <td className={`px-4 py-3 border-b border-slate-100 ${align === 'right' ? 'text-right' : 'text-left'} ${className}`}>{children}</td>
  );
}

export function Tr({ children, className = '' }) {
  return <tr className={`hover:bg-slate-50/70 transition-colors ${className}`}>{children}</tr>;
}
