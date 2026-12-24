import { useState } from 'react';

// A drill-down section: collapsed by default, header toggles the body.
export default function CollapsibleSection({ title, subtitle, defaultOpen = false, children }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border border-gray-200 rounded-lg overflow-hidden">
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between px-4 py-2.5 bg-gray-50 hover:bg-gray-100 transition-colors text-left"
      >
        <span className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-semibold text-gray-700">{title}</span>
          {subtitle && <span className="text-xs text-gray-400 truncate">{subtitle}</span>}
        </span>
        <span className="text-gray-400 text-xs ml-3">{open ? '▾' : '▸'}</span>
      </button>
      {open && <div className="px-4 py-4">{children}</div>}
    </div>
  );
}
