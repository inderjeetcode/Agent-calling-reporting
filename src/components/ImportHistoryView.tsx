import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ImportBatch, PaginatedImportsResponse } from '../../shared/constants.ts';
import { useReportImage } from '../context/ReportImageContext.tsx';
import {
  ApiError,
  apiConfirmImport,
  apiDeleteImportBatch,
  apiGetImports,
  apiPreviewImport,
  apiReprocessImports,
  type ImportConfirmResponse,
  type ImportPreviewResponse,
} from '../lib/api.ts';
import { buildImportHistorySection } from '../lib/offscreenTableBuilders.ts';
import TableImageActions, { TableSelectCheckbox } from './TableImageActions.tsx';

interface ImportHistoryViewProps {
  mode: 'import' | 'history';
  refreshToken: number;
  onImportComplete: () => void;
  requireAdminAuth: (actionLabel: string, onReady: () => void | Promise<void>) => void;
}

const CALL_FIELDS: { key: string; label: string; required?: boolean }[] = [
  { key: 'uid', label: 'UID' },
  { key: 'event', label: 'Event' },
  { key: 'type', label: 'Type' },
  { key: 'status', label: 'Status' },
  { key: 'from', label: 'From / Phone Number', required: true },
  { key: 'name', label: 'Name' },
  { key: 'country', label: 'Country' },
  { key: 'state', label: 'State' },
  { key: 'duration', label: 'Duration (in seconds)' },
  { key: 'timestamp', label: 'Timestamp', required: true },
  { key: 'userDetail', label: 'User detail / Agent' },
  { key: 'department', label: 'Department' },
  { key: 'logSource', label: 'Log source' },
  { key: 'note', label: 'Any note' },
];

const MISSED_FIELDS: { key: string; label: string; required?: boolean }[] = [
  { key: 'missedCallDate', label: 'Missed Call Date', required: true },
  { key: 'phoneNumber', label: 'Phone Number', required: true },
  { key: 'leadOwner', label: 'Lead Owner' },
  { key: 'missedBy', label: 'Missed By' },
  { key: 'connectedDate', label: 'Connected Date' },
  { key: 'connectedStatus', label: 'Connected Status' },
  { key: 'connectedBy', label: 'Connected By' },
];

function formatIst(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export default function ImportHistoryView({
  mode,
  refreshToken,
  onImportComplete,
  requireAdminAuth,
}: ImportHistoryViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreviewResponse | null>(null);
  const [fileType, setFileType] = useState<'call_records' | 'missed_call_details'>('call_records');
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ImportConfirmResponse | null>(null);

  // History state (paginated)
  const [page, setPage] = useState(1);
  const [historyData, setHistoryData] = useState<PaginatedImportsResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [reprocessing, setReprocessing] = useState(false);
  const [reprocessMsg, setReprocessMsg] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ImportBatch | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteMsg, setDeleteMsg] = useState('');

  const { registerLiveTable, captureCustomSections } = useReportImage();
  const previewTableRef = useRef<HTMLTableElement>(null);

  const loadAllBatches = useCallback(async (): Promise<ImportBatch[]> => {
    const byId = new Map<string, ImportBatch>();
    let currentPage = 1;
    let totalPages = 1;
    do {
      const res = await apiGetImports(currentPage, 100);
      for (const item of res.items) {
        byId.set(item.id, item);
      }
      totalPages = Math.max(1, res.totalPages);
      currentPage += 1;
    } while (currentPage <= totalPages && currentPage <= 50);
    return Array.from(byId.values());
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError('');
    try {
      const res = await apiGetImports(page, 25);
      setHistoryData(res);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Unable to load import history.');
    } finally {
      setHistoryLoading(false);
    }
  }, [page]);

  useEffect(() => {
    if (mode === 'history') {
      loadHistory();
    }
  }, [mode, loadHistory, refreshToken]);

  useEffect(() => {
    return registerLiveTable('import-history', async () => {
      const allBatches = await loadAllBatches();
      return buildImportHistorySection(allBatches);
    });
  }, [registerLiveTable, loadAllBatches]);

  const handleCapturePreview = useCallback(
    async (action: 'copy' | 'download') => {
      if (!preview || !previewTableRef.current) return;
      const title = `Import File Preview — ${preview.fileName}`;
      await captureCustomSections(
        [
          {
            id: 'import-preview',
            title,
            subtitle: `Format: ${preview.format.toUpperCase()} · Showing ${preview.previewRows.length} preview rows of ${preview.totalRows.toLocaleString()} detected`,
            badgeText: fileType === 'missed_call_details' ? 'MISSED CALL DETAILS' : 'CALL RECORDS',
            tableEl: previewTableRef.current,
            minWidth: 780,
          },
        ],
        {
          reportTitle: title,
          subtitle: `Pre-import column preview · ${preview.validationPreview.validRows} valid ready`,
        },
        action,
        title
      );
    },
    [preview, fileType, captureCustomSections]
  );

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    setSelectedFile(file);
    setResult(null);
    setError('');
    setBusy(true);
    try {
      const res = await apiPreviewImport(file);
      setPreview(res);
      setFileType(res.detectedType);
      setMapping(res.suggestedMapping);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse uploaded file.');
      setPreview(null);
    } finally {
      setBusy(false);
    }
  };

  const executeConfirmImport = async () => {
    if (!selectedFile) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiConfirmImport(selectedFile, fileType, mapping);
      setResult(res);
      setPreview(null);
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      onImportComplete();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        requireAdminAuth(`import "${selectedFile.name}"`, executeConfirmImport);
        return;
      }
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmImport = () => {
    if (!selectedFile) return;
    if (preview?.duplicateFileBatch) {
      setError(
        `This file matches existing Batch ${preview.duplicateFileBatch.id} (${preview.duplicateFileBatch.fileName}). Duplicate uploads are blocked to protect data integrity.`
      );
      return;
    }
    requireAdminAuth(`import "${selectedFile.name}"`, executeConfirmImport);
  };

  const executeReprocess = async () => {
    setReprocessing(true);
    setReprocessMsg('');
    setHistoryError('');
    try {
      const res = await apiReprocessImports();
      setReprocessMsg(
        `Reprocessed ${res.totalRecords.toLocaleString()} raw call records into ${res.reprocessedCases.toLocaleString()} missed-call cases.`
      );
      onImportComplete();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        requireAdminAuth('reprocess historical call records', executeReprocess);
        return;
      }
      setHistoryError(err instanceof Error ? err.message : 'Unable to reprocess records.');
    } finally {
      setReprocessing(false);
    }
  };

  const executeDeleteBatch = async (batch: ImportBatch) => {
    setDeleting(true);
    setHistoryError('');
    setDeleteMsg('');
    try {
      const res = await apiDeleteImportBatch(batch.id);
      setDeleteTarget(null);
      setDeleteMsg(
        `Deleted batch ${res.batchId} (${res.fileName ?? batch.fileName}) and removed ${res.deletedRecords.toLocaleString()} linked call record(s).`
      );
      await loadHistory();
      onImportComplete();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setDeleteTarget(null);
        requireAdminAuth(`delete batch ${batch.id}`, () => executeDeleteBatch(batch));
        return;
      }
      setHistoryError(err instanceof Error ? err.message : 'Failed to delete batch.');
    } finally {
      setDeleting(false);
    }
  };

  const activeFields = fileType === 'missed_call_details' ? MISSED_FIELDS : CALL_FIELDS;

  if (mode === 'import') {
    return (
      <div className="space-y-4 sm:space-y-5 min-w-0 w-full">
        <section className="bg-white border border-slate-300 rounded-lg overflow-hidden">
          <div className="bg-[#0f2744] px-3.5 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-xs sm:text-sm font-bold tracking-wide text-white uppercase">
                Data Import — MyOperator CSV / Excel XLSX
              </h2>
              <p className="text-[11px] text-blue-200 mt-0.5 break-words">
                SHA-256 file fingerprint + record UID deduplication protect against duplicate uploads.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full sm:w-auto">
              <a
                href="/api/export/template?type=call_records"
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[32px] sm:h-8 px-2.5 text-xs font-medium text-white bg-slate-800 border border-slate-600 rounded hover:bg-slate-700 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                Call Records Template
              </a>
              <a
                href="/api/export/template?type=missed_call_details"
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[32px] sm:h-8 px-2.5 text-xs font-medium text-white bg-slate-800 border border-slate-600 rounded hover:bg-slate-700 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                Missed Call Template
              </a>
            </div>
          </div>

          <div className="p-3.5 sm:p-5 space-y-4 sm:space-y-5">
            <div className="border-2 border-dashed border-slate-300 rounded-lg p-4 sm:p-7 text-center bg-slate-50 hover:border-blue-400 transition-colors">
              <FileSpreadsheet className="w-9 h-9 text-slate-400 mx-auto mb-2" />
              <p className="text-xs font-semibold text-slate-800 break-words">
                Select a MyOperator Call Records or Missed Call Details file (.csv, .xlsx, .xls)
              </p>
              <p className="text-[11px] text-slate-500 mt-1">Maximum file size: 15 MB · Transactional insert</p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx,.xls"
                onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
                className="hidden"
                id="pulseline-import-file"
              />
              <label
                htmlFor="pulseline-import-file"
                className="mt-3 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] sm:h-9 px-4 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 shrink-0" />
                {busy && !preview ? 'Analyzing file…' : 'Choose CSV / Excel File'}
              </label>
            </div>

            {error && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700 break-words">
                {error}
              </div>
            )}

            {result && (
              <div className="p-3.5 sm:p-4 bg-emerald-50 border border-emerald-200 rounded-md space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-emerald-900 font-semibold text-sm">
                  <span className="inline-flex items-start gap-2 min-w-0 break-all">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      Import Completed — Batch ID: <span className="font-mono break-all">{result.batch.id}</span>
                    </span>
                  </span>
                  <span className="text-xs font-medium break-all">{result.batch.fileName}</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5 text-xs">
                  <div>
                    <div className="text-slate-500">Total Rows</div>
                    <div className="font-mono font-bold text-slate-900">{result.summary.totalRows}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Valid</div>
                    <div className="font-mono font-bold text-slate-900">
                      {result.summary.validRows ?? result.summary.importedRows}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Imported</div>
                    <div className="font-mono font-bold text-emerald-700">
                      {result.summary.importedRows}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Duplicates</div>
                    <div className="font-mono font-bold text-slate-700">
                      {result.summary.duplicateRows}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Rejected</div>
                    <div className="font-mono font-bold text-orange-700">
                      {result.summary.rejectedRows ?? result.summary.invalidRows}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Failed</div>
                    <div className="font-mono font-bold text-red-700">{result.summary.failedRows}</div>
                  </div>
                </div>
              </div>
            )}

            {preview && (
              <div className="space-y-4 pt-3 border-t border-slate-200">
                {preview.duplicateFileBatch && (
                  <div className="p-3.5 bg-red-50 border border-red-200 rounded-md flex items-start gap-2.5 text-xs text-red-800">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    <div>
                      <div className="font-bold">Duplicate File Detected (SHA-256 Fingerprint Match)</div>
                      <p className="mt-0.5">
                        This exact file was already uploaded as{' '}
                        <strong>{preview.duplicateFileBatch.fileName}</strong> (Batch ID:{' '}
                        <span className="font-mono">{preview.duplicateFileBatch.id}</span>) on{' '}
                        {formatIst(preview.duplicateFileBatch.createdAt)} IST (
                        {preview.duplicateFileBatch.importedRows.toLocaleString()} imported rows).
                      </p>
                    </div>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5 sm:gap-3">
                  <div className="text-xs text-slate-700 break-words">
                    <span className="font-semibold text-slate-900 break-all">{preview.fileName}</span> · Format:{' '}
                    <span className="font-mono uppercase">{preview.format}</span> ·{' '}
                    <span className="font-mono tabular-nums">{preview.totalRows}</span> rows detected
                  </div>
                  <div className="flex items-center gap-2 text-xs w-full sm:w-auto">
                    <span className="text-slate-500 whitespace-nowrap">Import Schema:</span>
                    <select
                      value={fileType}
                      onChange={(e) =>
                        setFileType(e.target.value as 'call_records' | 'missed_call_details')
                      }
                      className="flex-1 sm:flex-initial h-11 sm:h-8 px-2 border border-slate-300 rounded bg-white text-xs"
                    >
                      <option value="call_records">MyOperator Call Records</option>
                      <option value="missed_call_details">Missed Call Details</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-md text-xs">
                  <div>
                    <div className="text-slate-500">Total</div>
                    <div className="font-mono font-bold text-slate-900">{preview.totalRows}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Valid Ready</div>
                    <div className="font-mono font-bold text-emerald-700">
                      {preview.validationPreview.validRows}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Duplicates</div>
                    <div className="font-mono font-bold text-slate-700">
                      {preview.validationPreview.duplicateRows}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Rejected</div>
                    <div className="font-mono font-bold text-orange-700">
                      {preview.validationPreview.rejectedRows ?? preview.validationPreview.invalidRows}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Failed</div>
                    <div className="font-mono font-bold text-red-700">
                      {preview.validationPreview.failedRows}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Unknown Agents</div>
                    <div className="font-mono font-bold text-orange-700">
                      {preview.validationPreview.unmappedAgents.length}
                    </div>
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-900 mb-2">
                    Column Mapping (Auto-detected — adjust if needed)
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    {activeFields.map((field) => (
                      <div key={field.key}>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          {field.label}
                          {field.required && <span className="text-red-600 ml-0.5">*</span>}
                        </label>
                        <select
                          value={mapping[field.key] ?? ''}
                          onChange={(e) =>
                            setMapping((prev) => ({ ...prev, [field.key]: e.target.value }))
                          }
                          className="w-full h-11 sm:h-8 px-2 text-xs border border-slate-300 rounded bg-white"
                        >
                          <option value="">— Skip column —</option>
                          {preview.headers.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="border border-slate-200 rounded-md overflow-hidden">
                  <div className="bg-slate-100 px-3 py-2 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-slate-700">
                      File Preview ({preview.previewRows.length} of {preview.totalRows.toLocaleString()} rows)
                    </span>
                    <TableImageActions
                      label="Import File Preview"
                      variant="light"
                      onCustomCapture={handleCapturePreview}
                    />
                  </div>
                  <div className="overflow-x-auto max-h-56">
                    <table ref={previewTableRef} className="w-full text-[11px]">
                    <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
                      <tr>
                        {preview.headers.map((h) => (
                          <th key={h} className="text-left px-2.5 py-2 font-semibold whitespace-nowrap">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {preview.previewRows.map((row, idx) => (
                        <tr key={idx}>
                          {preview.headers.map((h) => (
                            <td
                              key={h}
                              className="px-2.5 py-1.5 text-slate-700 whitespace-nowrap max-w-[180px] truncate"
                            >
                              {row[h] || '—'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                    </table>
                  </div>
                </div>

                <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPreview(null);
                      setSelectedFile(null);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                    className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] sm:h-9 px-3 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy || Boolean(preview.duplicateFileBatch)}
                    onClick={handleConfirmImport}
                    className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] sm:h-9 px-4 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                  >
                    {busy ? 'Importing…' : `Confirm Import (${preview.validationPreview.validRows} valid rows)`}
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // MODE: IMPORT HISTORY (Paginated + Transactional Batch-Specific Deletion)
  // -------------------------------------------------------------------------
  const batches = historyData?.items ?? [];

  return (
    <div className="space-y-4 sm:space-y-5 min-w-0 w-full">
      <section className="bg-white border border-slate-300 rounded-lg overflow-hidden w-full max-w-full">
        <div className="bg-[#0f2744] px-3.5 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3">
          <div className="flex items-start gap-1.5 min-w-0">
            <TableSelectCheckbox
              tableId="import-history"
              label="Import History & Batch Management"
              variant="dark"
            />
            <div className="min-w-0">
              <h2 className="text-xs sm:text-sm font-bold tracking-wide text-white uppercase">
                Import History &amp; Batch Management
              </h2>
              <p className="text-[11px] text-blue-200 mt-0.5 break-words">
                Deleting a batch permanently removes only records imported under that Batch ID (filtered by Upload Date, not Call Date).
              </p>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full sm:w-auto">
            <TableImageActions
              tableId="import-history"
              label="Import History & Batch Management"
              variant="dark"
            />
            <button
              type="button"
              disabled={reprocessing}
              onClick={() => requireAdminAuth('reprocess historical call records', executeReprocess)}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[28px] sm:h-7 px-3 text-[11px] font-medium text-white bg-slate-800 border border-slate-600 rounded hover:bg-slate-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${reprocessing ? 'animate-spin' : ''}`} />
              {reprocessing ? 'Reprocessing…' : 'Reprocess Records'}
            </button>
          </div>
        </div>

        {(reprocessMsg || deleteMsg) && (
          <div className="px-3.5 sm:px-5 py-2.5 bg-emerald-50 border-b border-emerald-200 text-xs text-emerald-800 font-medium break-words">
            {deleteMsg || reprocessMsg}
          </div>
        )}
        {historyError && (
          <div className="px-3.5 sm:px-5 py-2.5 bg-red-50 border-b border-red-200 text-xs text-red-700 break-words">
            {historyError}
          </div>
        )}

        <div className="md:hidden px-3.5 py-1.5 bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500">
          Swipe horizontally to view all columns and delete actions →
        </div>

        <div className="w-full overflow-x-auto">
          <table className="w-full text-xs border-collapse min-w-[960px]">
            <thead className="bg-slate-100 border-b border-slate-300 text-slate-700">
              <tr className="text-[11px] font-bold uppercase tracking-wider">
                <th className="text-left px-4 py-3 border-r border-slate-200 whitespace-nowrap">
                  Upload Date (IST)
                </th>
                <th className="text-left px-3 py-3 border-r border-slate-200">File Name</th>
                <th className="text-left px-3 py-3 border-r border-slate-200 whitespace-nowrap">
                  Batch ID
                </th>
                <th className="text-right px-3 py-3 border-r border-slate-200 whitespace-nowrap">
                  Total Rows
                </th>
                <th className="text-right px-3 py-3 border-r border-slate-200 whitespace-nowrap">
                  Imported Rows
                </th>
                <th className="text-right px-3 py-3 border-r border-slate-200 whitespace-nowrap">
                  Duplicate Rows
                </th>
                <th className="text-right px-3 py-3 border-r border-slate-200 whitespace-nowrap">
                  Failed Rows
                </th>
                <th className="text-left px-3 py-3 border-r border-slate-200 whitespace-nowrap">
                  Status
                </th>
                <th className="text-center px-4 py-3 whitespace-nowrap">Delete</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {historyLoading && batches.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-400">
                    Loading import batches…
                  </td>
                </tr>
              ) : batches.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-400">
                    No files have been imported yet.
                  </td>
                </tr>
              ) : (
                batches.map((b, idx) => (
                  <tr
                    key={b.id}
                    className={`${idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'} hover:bg-blue-50/30`}
                  >
                    <td className="px-4 py-2.5 border-r border-slate-100 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {formatIst(b.createdAt)}
                    </td>
                    <td className="px-3 py-2.5 border-r border-slate-100 font-semibold text-slate-900">
                      {b.fileName}
                    </td>
                    <td className="px-3 py-2.5 border-r border-slate-100 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                      {b.id}
                    </td>
                    <td className="px-3 py-2.5 border-r border-slate-100 text-right font-mono tabular-nums">
                      {b.totalRows.toLocaleString()}
                    </td>
                    <td className="px-3 py-2.5 border-r border-slate-100 text-right font-mono tabular-nums font-bold text-emerald-700">
                      {b.importedRows.toLocaleString()}
                    </td>
                    <td className="px-3 py-2.5 border-r border-slate-100 text-right font-mono tabular-nums text-slate-600">
                      {b.duplicateRows.toLocaleString()}
                    </td>
                    <td className="px-3 py-2.5 border-r border-slate-100 text-right font-mono tabular-nums text-red-700">
                      {b.failedRows.toLocaleString()}
                    </td>
                    <td className="px-3 py-2.5 border-r border-slate-100 whitespace-nowrap">
                      <span
                        className={`text-[11px] font-bold uppercase ${
                          b.status === 'failed'
                            ? 'text-red-700'
                            : b.status === 'processing'
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {b.status ?? 'completed'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(b)}
                        className="inline-flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[28px] sm:h-7 min-w-[44px] px-3 sm:px-2.5 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded hover:bg-red-100 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        Delete
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {historyData && historyData.total > 0 && (
          <div className="px-3.5 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5 text-xs text-slate-600">
            <span>
              Page <strong className="font-mono">{historyData.page}</strong> of{' '}
              <strong className="font-mono">{historyData.totalPages}</strong> (
              <strong className="font-mono">{historyData.total}</strong> batch(es))
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={historyData.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-[32px] sm:h-8 px-3 sm:px-2.5 border border-slate-300 bg-white rounded hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </button>
              <button
                type="button"
                disabled={historyData.page >= historyData.totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-[32px] sm:h-8 px-3 sm:px-2.5 border border-slate-300 bg-white rounded hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Delete Batch Confirmation Dialog */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4">
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white border border-slate-300 rounded-lg shadow-xl">
            <div className="bg-red-700 px-4 sm:px-5 py-3 text-white font-bold text-sm flex items-center gap-2 sticky top-0">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              Confirm Individual Batch Deletion
            </div>
            <div className="p-4 sm:p-5 space-y-3 text-xs text-slate-700">
              <p>
                You are about to permanently delete this uploaded batch and{' '}
                <strong>only the call records linked to its Batch ID</strong>. Other batches will remain untouched.
              </p>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-1.5 break-words">
                <div>
                  <span className="text-slate-500">File Name:</span>{' '}
                  <strong className="text-slate-900 break-all">{deleteTarget.fileName}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Batch ID:</span>{' '}
                  <span className="font-mono font-semibold text-slate-900 break-all">{deleteTarget.id}</span>
                </div>
                <div>
                  <span className="text-slate-500">Upload Date (NOT Call Date):</span>{' '}
                  <span className="font-mono text-slate-900">{formatIst(deleteTarget.createdAt)} IST</span>
                </div>
                <div>
                  <span className="text-slate-500">Linked Call Records to Delete:</span>{' '}
                  <strong className="font-mono text-red-700">
                    {(deleteTarget.linkedRecordCount ?? deleteTarget.importedRows).toLocaleString()}
                  </strong>
                </div>
              </div>
              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setDeleteTarget(null)}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] sm:h-9 px-3.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() =>
                    requireAdminAuth(`delete batch ${deleteTarget.id}`, () =>
                      executeDeleteBatch(deleteTarget)
                    )
                  }
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] sm:h-9 px-4 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-md cursor-pointer"
                >
                  {deleting ? 'Deleting…' : 'Delete Only This Batch'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
