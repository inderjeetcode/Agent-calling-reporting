import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, RefreshCw, Upload } from 'lucide-react';
import type { ImportBatch } from '../../shared/constants.ts';
import {
  apiConfirmImport,
  apiGetImports,
  apiPreviewImport,
  apiReprocessImports,
  type ImportConfirmResponse,
  type ImportPreviewResponse,
} from '../lib/api.ts';

interface ImportHistoryViewProps {
  refreshToken: number;
  onImportComplete: () => void;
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

export default function ImportHistoryView({
  refreshToken,
  onImportComplete,
}: ImportHistoryViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [batches, setBatches] = useState<ImportBatch[]>([]);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreviewResponse | null>(null);
  const [fileType, setFileType] = useState<'call_records' | 'missed_call_details'>('call_records');
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [reprocessing, setReprocessing] = useState(false);
  const [reprocessMsg, setReprocessMsg] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<ImportConfirmResponse | null>(null);

  useEffect(() => {
    apiGetImports()
      .then((res) => setBatches(res.items))
      .catch(() => {});
  }, [refreshToken]);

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

  const handleConfirmImport = async () => {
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
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleReprocess = async () => {
    setReprocessing(true);
    setReprocessMsg('');
    setError('');
    try {
      const res = await apiReprocessImports();
      setReprocessMsg(
        `Reprocessed ${res.totalRecords.toLocaleString()} raw call records into ${res.reprocessedCases.toLocaleString()} missed-call cases.`
      );
      onImportComplete();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reprocess records.');
    } finally {
      setReprocessing(false);
    }
  };

  const activeFields = fileType === 'missed_call_details' ? MISSED_FIELDS : CALL_FIELDS;

  return (
    <div className="space-y-6">
      {/* Upload & Import Wizard */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Import MyOperator Calling Data (CSV / Excel XLSX)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Imports are idempotent using UID deduplication — re-uploading the same file will not
              create duplicates.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/api/export/template?type=call_records"
              className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium text-slate-700 border border-slate-200 rounded hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5" />
              Call Records Template
            </a>
            <a
              href="/api/export/template?type=missed_call_details"
              className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium text-slate-700 border border-slate-200 rounded hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5" />
              Missed Call Template
            </a>
          </div>
        </div>

        {/* File Picker Zone */}
        <div className="border-2 border-dashed border-slate-300 rounded-lg p-6 text-center bg-slate-50 hover:border-blue-400 transition-colors">
          <FileSpreadsheet className="w-8 h-8 text-slate-400 mx-auto mb-2" />
          <p className="text-xs font-medium text-slate-700">
            Select a MyOperator Call Records or Missed Call Details file (.csv, .xlsx, .xls)
          </p>
          <p className="text-[11px] text-slate-500 mt-1">Maximum file size: 15 MB</p>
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
            className="mt-3 inline-flex items-center gap-1.5 h-9 px-4 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            {busy && !preview ? 'Analyzing file...' : 'Choose CSV / Excel File'}
          </label>
        </div>

        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
            {error}
          </div>
        )}

        {/* Import Success Summary */}
        {result && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-md space-y-3">
            <div className="flex items-center gap-2 text-emerald-900 font-semibold text-sm">
              <CheckCircle2 className="w-4 h-4" />
              Import Completed &amp; Analytics Recalculated
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
              <div>
                <div className="text-slate-500">Total Rows</div>
                <div className="font-mono font-bold text-slate-900">{result.summary.totalRows}</div>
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
                <div className="text-slate-500">Invalid</div>
                <div className="font-mono font-bold text-orange-700">
                  {result.summary.invalidRows}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Failed</div>
                <div className="font-mono font-bold text-red-700">{result.summary.failedRows}</div>
              </div>
              <div>
                <div className="text-slate-500">Unmapped Agents</div>
                <div className="font-mono font-bold text-orange-700">
                  {result.summary.unmappedAgents.length}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Preview + Manual Column Mapping */}
        {preview && (
          <div className="space-y-4 pt-3 border-t border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-700">
                <span className="font-semibold text-slate-900">{preview.fileName}</span> · Format:{' '}
                <span className="font-mono uppercase">{preview.format}</span> ·{' '}
                <span className="font-mono tabular-nums">{preview.totalRows}</span> rows detected
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-500">Import Schema:</span>
                <select
                  value={fileType}
                  onChange={(e) =>
                    setFileType(e.target.value as 'call_records' | 'missed_call_details')
                  }
                  className="h-8 px-2 border border-slate-200 rounded bg-white text-xs"
                >
                  <option value="call_records">MyOperator Call Records</option>
                  <option value="missed_call_details">Missed Call Details</option>
                </select>
              </div>
            </div>

            {/* Validation Preview Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 p-3 bg-slate-50 border border-slate-200 rounded-md text-xs">
              <div>
                <div className="text-slate-500">Ready to Import</div>
                <div className="font-mono font-bold text-emerald-700">
                  {preview.validationPreview.validRows}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Duplicates Skipped</div>
                <div className="font-mono font-bold text-slate-700">
                  {preview.validationPreview.duplicateRows}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Invalid Rows</div>
                <div className="font-mono font-bold text-orange-700">
                  {preview.validationPreview.invalidRows}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Failed Rows</div>
                <div className="font-mono font-bold text-red-700">
                  {preview.validationPreview.failedRows}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Unmapped Agents</div>
                <div className="font-mono font-bold text-orange-700">
                  {preview.validationPreview.unmappedAgents.length}
                </div>
              </div>
            </div>

            {/* Column Mapping Grid */}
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
                      className="w-full h-8 px-2 text-xs border border-slate-200 rounded bg-white"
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

            {/* Sample Preview Rows */}
            <div className="overflow-x-auto border border-slate-200 rounded-md max-h-56">
              <table className="w-full text-[11px]">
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

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPreview(null);
                  setSelectedFile(null);
                  if (fileInputRef.current) fileInputRef.current.value = '';
                }}
                className="h-9 px-3 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmImport}
                className="h-9 px-4 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                {busy ? 'Importing & Recalculating...' : `Confirm Import (${preview.totalRows} rows)`}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Import History Log */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 lg:p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Import History</h3>
            {reprocessMsg && (
              <p className="text-xs text-emerald-700 font-medium mt-0.5">{reprocessMsg}</p>
            )}
          </div>
          <button
            type="button"
            disabled={reprocessing}
            onClick={handleReprocess}
            className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-slate-700 border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${reprocessing ? 'animate-spin' : ''}`} />
            {reprocessing ? 'Reprocessing...' : 'Reprocess Historical Records'}
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-100 border-b border-slate-200 text-slate-700">
              <tr>
                <th className="text-left px-4 py-3 font-semibold">Date (IST)</th>
                <th className="text-left px-3 py-3 font-semibold">File Name</th>
                <th className="text-left px-3 py-3 font-semibold">Type</th>
                <th className="text-right px-3 py-3 font-semibold">Total</th>
                <th className="text-right px-3 py-3 font-semibold">Imported</th>
                <th className="text-right px-3 py-3 font-semibold">Duplicates</th>
                <th className="text-right px-3 py-3 font-semibold">Invalid</th>
                <th className="text-right px-3 py-3 font-semibold">Failed</th>
                <th className="text-left px-4 py-3 font-semibold">Unmapped Agents</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {batches.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-400">
                    No files have been imported yet.
                  </td>
                </tr>
              ) : (
                batches.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {new Date(b.createdAt).toLocaleString('en-IN', {
                        timeZone: 'Asia/Kolkata',
                      })}
                    </td>
                    <td className="px-3 py-2.5 font-medium text-slate-900">{b.fileName}</td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                      {b.fileType === 'sample_seed'
                        ? 'Sample Dataset'
                        : b.fileType === 'missed_call_details'
                        ? 'Missed Call Details'
                        : 'Call Records'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{b.totalRows}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700">
                      {b.importedRows}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                      {b.duplicateRows}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-orange-700">
                      {b.invalidRows}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-red-700">
                      {b.failedRows}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 max-w-[200px] truncate">
                      {b.unmappedAgents.length > 0 ? b.unmappedAgents.join(', ') : 'None'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
