import { X } from 'lucide-react';

// Shared modal shell — backdrop + centered panel + header (title, optional
// subtitle, close button) + scrollable body + optional footer. Extracted
// from pages/PseoAgentRun.jsx's two previously hand-rolled modals
// (PreviewModal, EditModal), which had nearly identical fixed/inset-0
// backdrop + rounded-2xl panel markup duplicated between them — this is now
// the one place that shell lives. `size` controls max-width only; both
// existing use cases (a live-page iframe preview, a content editor form)
// need a tall, scrollable body, so height behavior isn't parameterized
// further than that.
const SIZES = {
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-3xl',
};

export default function Modal({ title, subtitle, onClose, size = 'lg', footer, children }) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4" onClick={onClose}>
      <div
        className={`bg-white rounded-2xl shadow-popover w-full ${SIZES[size]} h-[85vh] flex flex-col overflow-hidden`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900 truncate">{title}</p>
            {subtitle && <p className="text-xs text-slate-400 truncate mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg p-1.5 shrink-0 transition-colors"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto">{children}</div>
        {footer && <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-slate-100 shrink-0">{footer}</div>}
      </div>
    </div>
  );
}
