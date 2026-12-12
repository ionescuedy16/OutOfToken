import { useEffect, useRef, useState } from 'react';
import { MoreHorizontal, AlertTriangle, X } from 'lucide-react';

export interface DependencyReport {
  resourceType: string;
  title: string;
  warning: string;
  links: Array<{ id: string; type: string; label: string }>;
}

export interface ContextMenuItem {
  label: string;
  onClick: () => void;
  danger?: boolean;
  dividerBefore?: boolean;
  disabled?: boolean;
}

export function OverflowMenu({
  items,
  label = 'More actions',
}: {
  items: ContextMenuItem[];
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (items.length === 0) return null;

  return (
    <div ref={ref} className="relative inline-block" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="rounded-md p-1 text-[#73726D] transition hover:bg-[#EFECE4] hover:text-[#141414]"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 z-40 mt-1 w-44 rounded-lg border border-[#E2E1DA] bg-white py-1 shadow-lg"
        >
          {items.map((item, idx) => (
            <div key={idx}>
              {item.dividerBefore && <div className="my-1 border-t border-[#ECEBE4]" />}
              <button
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false);
                  item.onClick();
                }}
                className={`block w-full px-3 py-1.5 text-left text-xs transition disabled:opacity-40 ${
                  item.danger
                    ? 'text-[#B91C1C] hover:bg-[#FEF2F2]'
                    : 'text-[#141414] hover:bg-[#F6F5EF]'
                }`}
              >
                {item.label}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ContextualDeleteDialog({
  report,
  onCancel,
  onConfirm,
}: {
  report: DependencyReport;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const heading =
    report.resourceType === 'bundle'
      ? 'Delete this bundle?'
      : report.resourceType === 'deep_research'
        ? 'Delete this Deep Research report?'
        : 'Delete this idea?';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onCancel}>
      <div
        className="w-full max-w-md space-y-3 rounded-2xl border border-[#E2E1DA] bg-white p-5 text-[#141414] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <AlertTriangle className="h-4 w-4 text-[#B91C1C]" />
            {heading}
          </h3>
          <button type="button" onClick={onCancel} className="text-[#73726D] hover:text-[#141414]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-xs font-medium text-[#141414]">{report.title}</p>
        <p className="rounded-lg border border-[#ECEBE4] bg-[#FAFAF7] p-2.5 text-xs leading-relaxed text-[#52524E]">
          {report.warning}
        </p>

        {report.links.length > 0 && (
          <div className="text-xs">
            <div className="mb-1 text-[11px] font-medium text-[#73726D]">
              Affected relationships ({report.links.length})
            </div>
            <ul className="max-h-28 space-y-1 overflow-auto rounded-lg border border-[#ECEBE4] bg-[#FAFAF7] p-2 text-[11px] text-[#52524E]">
              {report.links.slice(0, 8).map((l) => (
                <li key={l.id}>
                  <span className="font-medium text-[#141414]">[{l.type}]</span> {l.label}
                </li>
              ))}
              {report.links.length > 8 && <li>…and {report.links.length - 8} more</li>}
            </ul>
          </div>
        )}

        <label className="block text-[11px] text-[#62625E]">
          Reason (optional)
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Duplicate or out of scope"
            className="mt-1 w-full rounded-lg border border-[#DFDED7] bg-white px-2.5 py-1.5 text-xs text-[#141414]"
          />
        </label>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-[#DFDED7] bg-white px-3 py-1.5 text-xs font-medium text-[#141414] hover:bg-[#F6F5EF]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirm(reason.trim())}
            className="rounded-lg bg-[#B91C1C] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#991B1B]"
          >
            {report.resourceType === 'bundle' ? 'Delete Bundle' : 'Delete'}
          </button>
        </div>
      </div>
    </div>
  );
}
