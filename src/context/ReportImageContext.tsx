import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  CheckSquare,
  Download,
  Layers,
  Loader2,
  Square,
  X,
} from 'lucide-react';
import type { CentralDashboardPayload, FilterParams, ImportBatch } from '../../shared/constants.ts';
import { apiGetImports } from '../lib/api.ts';
import {
  buildAgentReconciliationSection,
  buildComparisonSection,
  buildCrossAgentPairsSection,
  buildCustomerAttributionSection,
  buildFrtAcdAgentsSection,
  buildImportHistorySection,
  buildOverallPerformanceSection,
  buildRecoveryAgentsSection,
  buildRecoveryBucketsSection,
} from '../lib/offscreenTableBuilders.ts';
import type { OverallViewMode } from '../lib/overviewReportImage.ts';
import {
  buildReportFileName,
  copyPngBlobWithFallback,
  downloadPngBlob,
  renderTablesToPngBlob,
  type ReportImageHeaderMeta,
  type ReportImageResult,
  type TableCaptureSection,
} from '../lib/tableImageExport.ts';

export interface CatalogTableItem {
  id: string;
  label: string;
  group: 'Main Dashboard' | 'Recovery Analysis' | 'Import History';
}

export const TABLE_CATALOG: CatalogTableItem[] = [
  { id: 'comparison', label: 'Event-Wise vs Actual Unique Comparison', group: 'Main Dashboard' },
  { id: 'overall-performance', label: 'Overall Call Performance', group: 'Main Dashboard' },
  { id: 'agent-reconciliation', label: 'Agent-Wise Reconciliation', group: 'Main Dashboard' },
  { id: 'frt-acd-agents', label: 'Agent-Wise FRT & ACD Performance', group: 'Main Dashboard' },
  { id: 'recovery-buckets', label: 'Cumulative Recovery Buckets', group: 'Recovery Analysis' },
  { id: 'recovery-agents', label: 'Agent Recovery Performance', group: 'Recovery Analysis' },
  { id: 'customer-attribution', label: 'Customer-Level Attribution', group: 'Recovery Analysis' },
  { id: 'cross-agent-pairs', label: 'Missed Call Agent → Recovery Agent Pairs', group: 'Recovery Analysis' },
  { id: 'import-history', label: 'Import History & Batch Management', group: 'Import History' },
];

type LiveSectionGetter = () => Promise<TableCaptureSection | null> | TableCaptureSection | null;

interface StatusToast {
  id: number;
  tone: 'success' | 'warning' | 'error';
  message: string;
  blob?: Blob;
  fileName?: string;
}

interface ReportImageContextValue {
  selectedIds: string[];
  selectedCount: number;
  isSelected: (id: string) => boolean;
  toggleTable: (id: string) => void;
  selectAll: () => void;
  deselectAll: () => void;
  selectorOpen: boolean;
  setSelectorOpen: (open: boolean) => void;
  registerLiveTable: (id: string, getter: LiveSectionGetter) => () => void;
  captureSingle: (
    id: string,
    action: 'copy' | 'download',
    fallbackTitle?: string,
    customGetter?: LiveSectionGetter
  ) => Promise<ReportImageResult>;
  captureCustomSections: (
    sections: TableCaptureSection[],
    meta: ReportImageHeaderMeta,
    action: 'copy' | 'download',
    fileTitle: string
  ) => Promise<ReportImageResult>;
  captureSelected: (action: 'copy' | 'download') => Promise<ReportImageResult>;
  busyMultiAction: 'copy' | 'download' | null;
  notifyResult: (result: ReportImageResult) => void;
}

const ReportImageContext = createContext<ReportImageContextValue | null>(null);

export function useReportImage(): ReportImageContextValue {
  const ctx = useContext(ReportImageContext);
  if (!ctx) throw new Error('useReportImage must be used within ReportImageProvider.');
  return ctx;
}

async function fetchAllImportBatches(): Promise<ImportBatch[]> {
  const byId = new Map<string, ImportBatch>();
  let page = 1;
  let totalPages = 1;
  do {
    const res = await apiGetImports(page, 100);
    for (const item of res.items) {
      byId.set(item.id, item);
    }
    totalPages = Math.max(1, res.totalPages);
    page += 1;
  } while (page <= totalPages && page <= 50);
  return Array.from(byId.values());
}

interface ReportImageProviderProps {
  children: ReactNode;
  report: CentralDashboardPayload | null;
  filters: FilterParams;
  overallMode: OverallViewMode;
  recoveryWindowHours: number;
}

export function ReportImageProvider({
  children,
  report,
  filters,
  overallMode,
}: ReportImageProviderProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectorOpen, setSelectorOpen] = useState(false);
  const [busyMultiAction, setBusyMultiAction] = useState<'copy' | 'download' | null>(null);
  const [toast, setToast] = useState<StatusToast | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const liveGettersRef = useRef<Map<string, LiveSectionGetter>>(new Map());

  const showToast = useCallback((next: Omit<StatusToast, 'id'>) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    const id = Date.now();
    setToast({ ...next, id });
    if (next.tone === 'success') {
      toastTimerRef.current = window.setTimeout(() => {
        setToast((cur) => (cur?.id === id ? null : cur));
      }, 4500);
    }
  }, []);

  const notifyResult = useCallback(
    (result: ReportImageResult) => {
      if (result.status === 'copied' || result.status === 'downloaded') {
        showToast({ tone: 'success', message: result.message });
      } else if (result.status === 'fallback') {
        showToast({
          tone: 'warning',
          message: result.message,
          blob: result.blob,
          fileName: result.fileName,
        });
      } else {
        showToast({ tone: 'error', message: result.message });
      }
    },
    [showToast]
  );

  const registerLiveTable = useCallback((id: string, getter: LiveSectionGetter) => {
    liveGettersRef.current.set(id, getter);
    return () => {
      if (liveGettersRef.current.get(id) === getter) {
        liveGettersRef.current.delete(id);
      }
    };
  }, []);

  const resolveSectionById = useCallback(
    async (id: string): Promise<TableCaptureSection | null> => {
      // Prefer the live mounted table getter (preserves user search, sort, filters, mode)
      const liveGetter = liveGettersRef.current.get(id);
      if (liveGetter) {
        const liveSection = await liveGetter();
        if (liveSection) return liveSection;
      }

      // Fallback builders for tables located on inactive tabs
      if (id === 'import-history') {
        const batches = await fetchAllImportBatches();
        return buildImportHistorySection(batches);
      }

      if (!report) return null;

      switch (id) {
        case 'comparison':
          return buildComparisonSection(report);
        case 'overall-performance':
          return buildOverallPerformanceSection(report, overallMode);
        case 'agent-reconciliation':
          return buildAgentReconciliationSection(report);
        case 'frt-acd-agents':
          return buildFrtAcdAgentsSection(report);
        case 'recovery-buckets':
          return buildRecoveryBucketsSection(report);
        case 'recovery-agents':
          return buildRecoveryAgentsSection(report);
        case 'customer-attribution':
          return buildCustomerAttributionSection(report);
        case 'cross-agent-pairs':
          return report.crossAgentPairs.length > 0 ? buildCrossAgentPairsSection(report) : null;
        default:
          return null;
      }
    },
    [report, overallMode]
  );

  const buildActiveFilterSummary = useCallback(() => {
    const parts: string[] = [];
    if (filters.startTime || filters.endTime) {
      parts.push(`${filters.startTime || '00:00'}–${filters.endTime || '23:59'} IST`);
    }
    if (filters.agent) parts.push(`Agent: ${filters.agent}`);
    if (filters.status) parts.push(`Status: ${filters.status}`);
    if (filters.department) parts.push(`Dept: ${filters.department}`);
    if (filters.phone) parts.push(`Phone: "${filters.phone}"`);
    return parts.length > 0 ? parts.join(' · ') : 'Asia/Kolkata (IST)';
  }, [filters.startTime, filters.endTime, filters.agent, filters.status, filters.department, filters.phone]);

  const captureCustomSections = useCallback(
    async (
      sections: TableCaptureSection[],
      meta: ReportImageHeaderMeta,
      action: 'copy' | 'download',
      fileTitle: string
    ): Promise<ReportImageResult> => {
      try {
        if (sections.length === 0) {
          const emptyRes: ReportImageResult = {
            status: 'error',
            message: 'No table rows available to capture.',
          };
          notifyResult(emptyRes);
          return emptyRes;
        }
        const blob = await renderTablesToPngBlob(sections, meta);
        const fileName = buildReportFileName(fileTitle, filters.startDate, filters.endDate);
        if (action === 'download') {
          downloadPngBlob(blob, fileName);
          const dlRes: ReportImageResult = {
            status: 'downloaded',
            message: `Downloaded "${fileName}".`,
            blob,
            fileName,
          };
          notifyResult(dlRes);
          return dlRes;
        }
        const copyRes = await copyPngBlobWithFallback(blob, fileName, meta.reportTitle);
        notifyResult(copyRes);
        return copyRes;
      } catch (err) {
        const errRes: ReportImageResult = {
          status: 'error',
          message: err instanceof Error ? err.message : 'Unable to generate report image.',
        };
        notifyResult(errRes);
        return errRes;
      }
    },
    [filters.startDate, filters.endDate, notifyResult]
  );

  const captureSingle = useCallback(
    async (
      id: string,
      action: 'copy' | 'download',
      fallbackTitle?: string,
      customGetter?: LiveSectionGetter
    ): Promise<ReportImageResult> => {
      try {
        const section = customGetter ? await customGetter() : await resolveSectionById(id);
        if (!section) {
          const errRes: ReportImageResult = {
            status: 'error',
            message: `Could not capture "${fallbackTitle ?? id}". Ensure the table has finished loading.`,
          };
          notifyResult(errRes);
          return errRes;
        }
        const meta: ReportImageHeaderMeta = {
          reportTitle: section.title,
          subtitle: section.subtitle,
          activePeriodLabel: report?.activePeriodLabel,
          activeFiltersText: buildActiveFilterSummary(),
        };
        return await captureCustomSections([section], meta, action, section.title);
      } catch (err) {
        const errRes: ReportImageResult = {
          status: 'error',
          message: err instanceof Error ? err.message : 'Unable to capture table image.',
        };
        notifyResult(errRes);
        return errRes;
      }
    },
    [resolveSectionById, report?.activePeriodLabel, buildActiveFilterSummary, captureCustomSections, notifyResult]
  );

  const captureSelected = useCallback(
    async (action: 'copy' | 'download'): Promise<ReportImageResult> => {
      if (selectedIds.length === 0) {
        const errRes: ReportImageResult = {
          status: 'error',
          message: 'Select at least one table checkbox before copying or downloading.',
        };
        notifyResult(errRes);
        return errRes;
      }

      setBusyMultiAction(action);
      try {
        // Maintain consistent catalog order in the combined image
        const orderedIds = TABLE_CATALOG.map((t) => t.id).filter((id) => selectedIds.includes(id));
        const sections: TableCaptureSection[] = [];
        for (const id of orderedIds) {
          const sec = await resolveSectionById(id);
          if (sec) sections.push(sec);
        }

        if (sections.length === 0) {
          const errRes: ReportImageResult = {
            status: 'error',
            message: 'None of the selected tables currently have data to export.',
          };
          notifyResult(errRes);
          return errRes;
        }

        const isSingle = sections.length === 1;
        const reportTitle = isSingle
          ? sections[0].title
          : `PULSELINE MIS – COMBINED REPORT (${sections.length} TABLES)`;
        const subtitle = isSingle
          ? sections[0].subtitle
          : sections.map((s) => s.title).join('  ·  ');

        const meta: ReportImageHeaderMeta = {
          reportTitle,
          subtitle,
          activePeriodLabel: report?.activePeriodLabel,
          activeFiltersText: buildActiveFilterSummary(),
          tableCount: sections.length,
        };
        const fileTitle = isSingle
          ? sections[0].title
          : `combined-${sections.length}-tables`;

        return await captureCustomSections(sections, meta, action, fileTitle);
      } catch (err) {
        const errRes: ReportImageResult = {
          status: 'error',
          message: err instanceof Error ? err.message : 'Unable to generate combined report image.',
        };
        notifyResult(errRes);
        return errRes;
      } finally {
        setBusyMultiAction(null);
      }
    },
    [selectedIds, resolveSectionById, report?.activePeriodLabel, buildActiveFilterSummary, captureCustomSections, notifyResult]
  );

  const isSelected = useCallback((id: string) => selectedIds.includes(id), [selectedIds]);

  const toggleTable = useCallback((id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }, []);

  const selectAll = useCallback(() => {
    setSelectedIds(TABLE_CATALOG.map((t) => t.id));
  }, []);

  const deselectAll = useCallback(() => {
    setSelectedIds([]);
  }, []);

  const value = useMemo<ReportImageContextValue>(
    () => ({
      selectedIds,
      selectedCount: selectedIds.length,
      isSelected,
      toggleTable,
      selectAll,
      deselectAll,
      selectorOpen,
      setSelectorOpen,
      registerLiveTable,
      captureSingle,
      captureCustomSections,
      captureSelected,
      busyMultiAction,
      notifyResult,
    }),
    [
      selectedIds,
      isSelected,
      toggleTable,
      selectAll,
      deselectAll,
      selectorOpen,
      registerLiveTable,
      captureSingle,
      captureCustomSections,
      captureSelected,
      busyMultiAction,
      notifyResult,
    ]
  );

  const groups: CatalogTableItem['group'][] = [
    'Main Dashboard',
    'Recovery Analysis',
    'Import History',
  ];

  return (
    <ReportImageContext.Provider value={value}>
      {children}

      {/* GLOBAL FEEDBACK TOAST */}
      {toast && (
        <div
          data-export-ignore="true"
          className="fixed top-4 right-3 left-3 sm:left-auto sm:right-5 sm:max-w-md z-[70] pointer-events-auto"
          role="status"
          aria-live="polite"
        >
          <div
            className={`rounded-lg shadow-xl border p-3.5 text-xs flex items-start gap-2.5 ${
              toast.tone === 'error'
                ? 'bg-red-50 border-red-300 text-red-800'
                : toast.tone === 'warning'
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : 'bg-emerald-50 border-emerald-300 text-emerald-900'
            }`}
          >
            {toast.tone === 'error' ? (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
            ) : toast.tone === 'warning' ? (
              <Download className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            )}
            <div className="flex-1 min-w-0 break-words">
              <div className="font-semibold leading-snug">{toast.message}</div>
              {toast.blob && toast.fileName && (
                <button
                  type="button"
                  onClick={() => downloadPngBlob(toast.blob!, toast.fileName!)}
                  className="mt-1.5 inline-flex items-center gap-1 font-bold underline cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download PNG Again
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="p-1 -m-1 opacity-70 hover:opacity-100 cursor-pointer shrink-0"
              aria-label="Dismiss notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* STICKY BOTTOM MULTI-TABLE ACTION BAR (appears when >= 1 table selected) */}
      {selectedIds.length > 0 && !selectorOpen && (
        <div
          data-export-ignore="true"
          className="fixed bottom-3 left-3 right-3 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 z-40 bg-[#0f2744] text-white border border-slate-700 rounded-xl shadow-2xl px-3.5 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Layers className="w-4 h-4 text-blue-300 shrink-0" />
            <span className="text-xs font-bold whitespace-nowrap">
              {selectedIds.length} table{selectedIds.length === 1 ? '' : 's'} selected
            </span>
            <button
              type="button"
              onClick={() => setSelectorOpen(true)}
              className="text-[11px] font-semibold text-blue-300 hover:text-white underline cursor-pointer whitespace-nowrap"
            >
              Manage
            </button>
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              disabled={busyMultiAction !== null}
              onClick={() => void captureSelected('copy')}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[34px] px-3 text-xs font-bold bg-blue-600 hover:bg-blue-500 rounded-md cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              {busyMultiAction === 'copy' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Camera className="w-3.5 h-3.5 shrink-0" />
              )}
              {busyMultiAction === 'copy' ? 'Copying…' : 'Copy Selected'}
            </button>
            <button
              type="button"
              disabled={busyMultiAction !== null}
              onClick={() => void captureSelected('download')}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[34px] px-3 text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-md cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              {busyMultiAction === 'download' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Download className="w-3.5 h-3.5 shrink-0" />
              )}
              {busyMultiAction === 'download' ? 'Saving…' : 'Download PNG'}
            </button>
            <button
              type="button"
              onClick={deselectAll}
              className="min-h-[44px] sm:min-h-[34px] px-2.5 text-xs text-slate-300 hover:text-white cursor-pointer"
              aria-label="Deselect all tables"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* "SELECT TABLES TO COPY" MODAL */}
      {selectorOpen && (
        <div
          data-export-ignore="true"
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/55 p-3 sm:p-4"
          onClick={() => setSelectorOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Select Tables to Copy as Image"
        >
          <div
            className="w-full max-w-xl max-h-[90dvh] bg-white border border-slate-300 rounded-lg shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#0f2744] px-4 sm:px-5 py-3.5 text-white flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <Layers className="w-4 h-4 text-blue-300 shrink-0" />
                  Select Tables to Copy
                </h3>
                <p className="text-[11px] text-blue-200 mt-0.5">
                  Choose one, two, or all tables to combine into ONE high-resolution PNG image.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectorOpen(false)}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center rounded-md text-slate-300 hover:text-white hover:bg-slate-800/70 cursor-pointer shrink-0"
                aria-label="Close table selector"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-4 sm:px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <span className="text-xs font-semibold text-slate-700">
                <span className="font-mono font-bold text-[#0f2744]">{selectedIds.length}</span> of{' '}
                <span className="font-mono">{TABLE_CATALOG.length}</span> tables selected
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={selectAll}
                  className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-[30px] px-2.5 text-xs font-semibold text-[#0f2744] bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  Select All
                </button>
                <button
                  type="button"
                  onClick={deselectAll}
                  className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-[30px] px-2.5 text-xs font-semibold text-slate-600 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  Deselect All
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {groups.map((group) => {
                const items = TABLE_CATALOG.filter((t) => t.group === group);
                return (
                  <div key={group} className="space-y-1.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1">
                      {group}
                    </div>
                    <div className="space-y-1">
                      {items.map((item) => {
                        const checked = selectedIds.includes(item.id);
                        return (
                          <label
                            key={item.id}
                            className={`flex items-center gap-3 px-3 py-2.5 min-h-[44px] rounded-md border text-xs cursor-pointer transition-colors ${
                              checked
                                ? 'bg-blue-50 border-blue-400 text-[#0f2744] font-semibold'
                                : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleTable(item.id)}
                              className="w-4 h-4 accent-blue-600 rounded shrink-0 cursor-pointer"
                            />
                            <span className="flex-1 min-w-0 leading-snug">{item.label}</span>
                            {checked && <Check className="w-4 h-4 text-blue-600 shrink-0" />}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={selectedIds.length === 0 || busyMultiAction !== null}
                onClick={() => void captureSelected('copy')}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-4 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md cursor-pointer"
              >
                {busyMultiAction === 'copy' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Camera className="w-3.5 h-3.5 shrink-0" />
                )}
                {busyMultiAction === 'copy'
                  ? 'Generating Image…'
                  : `Copy Selected Tables as Image${selectedIds.length > 0 ? ` (${selectedIds.length})` : ''}`}
              </button>
              <button
                type="button"
                disabled={selectedIds.length === 0 || busyMultiAction !== null}
                onClick={() => void captureSelected('download')}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-4 text-xs font-semibold text-[#0f2744] bg-white hover:bg-slate-100 border border-slate-300 disabled:opacity-50 rounded-md cursor-pointer"
              >
                {busyMultiAction === 'download' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Download className="w-3.5 h-3.5 shrink-0" />
                )}
                {busyMultiAction === 'download'
                  ? 'Downloading…'
                  : 'Download Selected Tables as PNG'}
              </button>
            </div>
          </div>
        </div>
      )}
    </ReportImageContext.Provider>
  );
}
