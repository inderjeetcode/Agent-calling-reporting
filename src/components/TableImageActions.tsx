import { Camera, Check, Download, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { useReportImage } from '../context/ReportImageContext.tsx';
import type { TableCaptureSection } from '../lib/tableImageExport.ts';

interface TableImageActionsProps {
  tableId?: string;
  label: string;
  variant?: 'dark' | 'light';
  showCheckbox?: boolean;
  /** Optional custom capture builder (used for drill-down/paginated/preview tables). */
  onCustomCapture?: (action: 'copy' | 'download') => Promise<void>;
  /** Optional custom section getter for registered tables when user clicks individual copy/download. */
  getCustomSection?: () => Promise<TableCaptureSection | null> | TableCaptureSection | null;
}

export function TableSelectCheckbox({
  tableId,
  label,
  variant = 'dark',
}: {
  tableId: string;
  label: string;
  variant?: 'dark' | 'light';
}) {
  const { isSelected, toggleTable } = useReportImage();
  const checked = isSelected(tableId);

  return (
    <label
      data-export-ignore="true"
      className={`inline-flex items-center justify-center min-w-[44px] min-h-[44px] sm:min-w-[28px] sm:min-h-[28px] -ml-2 sm:ml-0 rounded cursor-pointer shrink-0 select-none ${
        variant === 'dark' ? 'hover:bg-white/10' : 'hover:bg-slate-200/70'
      }`}
      title={`Select "${label}" for combined image copy`}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={() => toggleTable(tableId)}
        aria-label={`Select ${label} to copy as image`}
        className="w-4 h-4 accent-blue-500 rounded cursor-pointer"
      />
    </label>
  );
}

export default function TableImageActions({
  tableId,
  label,
  variant = 'dark',
  showCheckbox = false,
  onCustomCapture,
  getCustomSection,
}: TableImageActionsProps) {
  const { captureSingle } = useReportImage();
  const [busyAction, setBusyAction] = useState<'copy' | 'download' | null>(null);
  const [doneAction, setDoneAction] = useState<'copy' | 'download' | null>(null);

  const handleRun = async (action: 'copy' | 'download') => {
    if (busyAction) return;
    setBusyAction(action);
    try {
      if (onCustomCapture) {
        await onCustomCapture(action);
      } else if (tableId) {
        const res = await captureSingle(tableId, action, label, getCustomSection);
        if (res.status === 'copied' || res.status === 'downloaded' || res.status === 'fallback') {
          setDoneAction(action);
          setTimeout(() => setDoneAction(null), 2500);
        }
      }
    } finally {
      setBusyAction(null);
    }
  };

  const isDark = variant === 'dark';

  const copyClass = isDark
    ? 'text-white bg-blue-600/90 hover:bg-blue-500 border-blue-400/50'
    : 'text-white bg-[#0f2744] hover:bg-slate-800 border-[#0f2744]';

  const downloadClass = isDark
    ? 'text-blue-100 bg-slate-800/90 hover:bg-slate-700 border-slate-600'
    : 'text-slate-700 bg-white hover:bg-slate-100 border-slate-300';

  return (
    <div
      data-export-ignore="true"
      className="inline-flex flex-wrap items-center gap-1.5"
    >
      {showCheckbox && tableId && (
        <TableSelectCheckbox tableId={tableId} label={label} variant={variant} />
      )}
      <button
        type="button"
        disabled={busyAction !== null}
        onClick={() => void handleRun('copy')}
        className={`inline-flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[28px] sm:h-7 px-2.5 text-[11px] font-semibold border rounded transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap ${copyClass}`}
        title={`Copy "${label}" as image to clipboard`}
      >
        {busyAction === 'copy' ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
        ) : doneAction === 'copy' ? (
          <Check className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <Camera className="w-3.5 h-3.5 shrink-0" />
        )}
        <span className="hidden min-[420px]:inline">
          {busyAction === 'copy'
            ? 'Capturing…'
            : doneAction === 'copy'
            ? 'Copied'
            : 'Copy Image'}
        </span>
        <span className="min-[420px]:hidden">
          {busyAction === 'copy' ? '…' : doneAction === 'copy' ? 'Copied' : 'Copy'}
        </span>
      </button>

      <button
        type="button"
        disabled={busyAction !== null}
        onClick={() => void handleRun('download')}
        className={`inline-flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[28px] sm:h-7 px-2.5 text-[11px] font-semibold border rounded transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap ${downloadClass}`}
        title={`Download "${label}" as PNG image`}
      >
        {busyAction === 'download' ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
        ) : doneAction === 'download' ? (
          <Check className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <Download className="w-3.5 h-3.5 shrink-0" />
        )}
        <span className="hidden min-[420px]:inline">
          {busyAction === 'download'
            ? 'Saving…'
            : doneAction === 'download'
            ? 'Saved'
            : 'PNG'}
        </span>
        <span className="min-[420px]:hidden">PNG</span>
      </button>
    </div>
  );
}
