import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Camera,
  Check,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Filter,
  Layers,
  RotateCcw,
  Search,
} from 'lucide-react';
import {
  APPROVED_AGENTS,
  type AgentReconciliationRow,
  type CentralDashboardPayload,
  type FilterParams,
  type MissedCallCase,
} from '../../shared/constants.ts';
import {
  triggerOverviewTableExport,
  type OverviewDrilldownParams,
} from '../lib/api.ts';
import {
  formatAvgRecoverySeconds,
  type OverallViewMode,
} from '../lib/overviewReportImage.ts';
import { useReportImage } from '../context/ReportImageContext.tsx';
import AgentDrilldownDrawer, { type DrilldownNavTarget } from './AgentDrilldownDrawer.tsx';
import FrtAcdDrilldownDrawer, { type FrtAcdDrilldownTarget } from './FrtAcdDrilldownDrawer.tsx';
import { FrtAcdAgentTable, FrtAcdKpiCards } from './FrtAcdSection.tsx';
import OverviewDrilldownDrawer from './OverviewDrilldownDrawer.tsx';
import TableImageActions, { TableSelectCheckbox } from './TableImageActions.tsx';

interface OverviewViewProps {
  report: CentralDashboardPayload | null;
  loading: boolean;
  filters: FilterParams;
  overallMode: OverallViewMode;
  onChangeOverallMode: (mode: OverallViewMode) => void;
  onApplyFilters: (next: FilterParams) => void;
  onResetFilters: () => void;
  onInspectCase: (item: MissedCallCase) => void;
}

export default function OverviewView({
  report,
  loading,
  filters,
  overallMode,
  onChangeOverallMode,
  onApplyFilters,
  onResetFilters,
  onInspectCase,
}: OverviewViewProps) {
  const { registerLiveTable, captureCustomSections, setSelectorOpen, selectedCount } = useReportImage();
  const comparisonTableRef = useRef<HTMLTableElement>(null);
  const overallTableRef = useRef<HTMLTableElement>(null);
  const agentTableRef = useRef<HTMLTableElement>(null);

  const [draftStartDate, setDraftStartDate] = useState(filters.startDate ?? '');
  const [draftEndDate, setDraftEndDate] = useState(filters.endDate ?? '');
  const [draftStartTime, setDraftStartTime] = useState(filters.startTime ?? '');
  const [draftEndTime, setDraftEndTime] = useState(filters.endTime ?? '');

  useEffect(() => {
    setDraftStartDate(filters.startDate ?? '');
    setDraftEndDate(filters.endDate ?? '');
    setDraftStartTime(filters.startTime ?? '');
    setDraftEndTime(filters.endTime ?? '');
  }, [filters.startDate, filters.endDate, filters.startTime, filters.endTime]);

  const [t1Search, setT1Search] = useState('');
  const [t1SortCol, setT1SortCol] = useState<string>('key');
  const [t1SortDir, setT1SortDir] = useState<'asc' | 'desc'>('asc');

  const [t2Search, setT2Search] = useState('');
  const [t2SortCol, setT2SortCol] = useState<string>('default');
  const [t2SortDir, setT2SortDir] = useState<'asc' | 'desc'>('asc');

  const [showReconciliation, setShowReconciliation] = useState(false);

  const [copyState, setCopyState] = useState<'idle' | 'working' | 'copied' | 'fallback' | 'error'>('idle');
  const [copyMessage, setCopyMessage] = useState('');
  const [fallbackPng, setFallbackPng] = useState<{ blob: Blob; fileName: string } | null>(null);

  const [drilldown, setDrilldown] = useState<OverviewDrilldownParams | null>(null);
  const [agentDrillStack, setAgentDrillStack] = useState<DrilldownNavTarget[]>([]);
  const [selectedAgent, setSelectedAgent] = useState<string>(filters.agent ?? 'ALL');
  const [frtAcdTarget, setFrtAcdTarget] = useState<FrtAcdDrilldownTarget | null>(null);

  useEffect(() => {
    setSelectedAgent(filters.agent ?? 'ALL');
  }, [filters.agent]);

  const openDrilldown = (target: DrilldownNavTarget) => {
    setAgentDrillStack([{ ...target, mode: target.mode ?? overallMode }]);
  };

  const navigateDrilldown = (next: DrilldownNavTarget) => {
    setAgentDrillStack((prev) => [...prev, { ...next, mode: next.mode ?? overallMode }]);
  };

  const backDrilldown = () => {
    setAgentDrillStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : []));
  };

  const closeDrilldown = () => {
    setAgentDrillStack([]);
  };

  const handleApplyFilter = () => {
    onApplyFilters({
      ...filters,
      startDate: draftStartDate || undefined,
      endDate: draftEndDate || undefined,
      startTime: draftStartTime || '',
      endTime: draftEndTime || '',
      page: 1,
    });
  };

  const handleReset = () => {
    setT1Search('');
    setT2Search('');
    setSelectedAgent('ALL');
    onResetFilters();
  };

  const handleSwitchMode = (mode: OverallViewMode) => {
    onChangeOverallMode(mode);
    setT1Search('');
    setT1SortCol('key');
    setT1SortDir('asc');
  };

  const toggleT1Sort = (col: string) => {
    if (t1SortCol === col) setT1SortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setT1SortCol(col);
      setT1SortDir(col === 'key' ? 'asc' : 'desc');
    }
  };

  const toggleT2Sort = (col: string) => {
    if (t2SortCol === col) setT2SortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setT2SortCol(col);
      setT2SortDir(col === 'agentName' ? 'asc' : 'desc');
    }
  };

  const renderSortIcon = (activeCol: string, col: string, dir: 'asc' | 'desc') => {
    if (activeCol !== col) return <ArrowUpDown className="w-3 h-3 text-slate-400 inline ml-1 shrink-0" />;
    return dir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-blue-600 inline ml-1 shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-blue-600 inline ml-1 shrink-0" />
    );
  };

  const sortedTable1Rows = useMemo(() => {
    if (!report) return [];
    const needle = t1Search.trim().toLowerCase();
    const mult = t1SortDir === 'asc' ? 1 : -1;

    if (overallMode === 'day') {
      const list = !needle
        ? report.overallDay
        : report.overallDay.filter((d) => d.dateLabel.toLowerCase().includes(needle) || d.dateKey.includes(needle));
      return [...list]
        .sort((a, b) => {
          switch (t1SortCol) {
            case 'incoming':
              return (a.totalIncomingCalls - b.totalIncomingCalls) * mult;
            case 'missed':
              return (a.totalMissedCalls - b.totalMissedCalls) * mult;
            case 'pct':
              return ((a.missedPercentage ?? -1) - (b.missedPercentage ?? -1)) * mult;
            case 'avg':
              return ((a.avgRecoverySeconds ?? -1) - (b.avgRecoverySeconds ?? -1)) * mult;
            default:
              return a.dateKey.localeCompare(b.dateKey) * mult;
          }
        })
        .map((d) => ({
          kind: 'day' as const,
          id: d.dateKey,
          label: d.dateLabel,
          incoming: d.totalIncomingCalls,
          missed: d.totalMissedCalls,
          pct: d.missedPercentage,
          avgSeconds: d.avgRecoverySeconds,
          recoveredCount: d.recoveredCount,
        }));
    }

    const list = !needle
      ? report.overallHour
      : report.overallHour.filter((h) => h.hourRangeLabel.toLowerCase().includes(needle));
    return [...list]
      .sort((a, b) => {
        switch (t1SortCol) {
          case 'incoming':
            return (a.totalIncomingCalls - b.totalIncomingCalls) * mult;
          case 'missed':
            return (a.totalMissedCalls - b.totalMissedCalls) * mult;
          case 'pct':
            return ((a.missedPercentage ?? -1) - (b.missedPercentage ?? -1)) * mult;
          case 'avg':
            return ((a.avgRecoverySeconds ?? -1) - (b.avgRecoverySeconds ?? -1)) * mult;
          default:
            return (a.hourIndex - b.hourIndex) * mult;
        }
      })
      .map((h) => ({
        kind: 'hour' as const,
        id: String(h.hourIndex),
        hourIndex: h.hourIndex,
        label: h.hourRangeLabel,
        incoming: h.totalIncomingCalls,
        missed: h.totalMissedCalls,
        pct: h.missedPercentage,
        avgSeconds: h.avgRecoverySeconds,
        recoveredCount: h.recoveredCount,
      }));
  }, [report, overallMode, t1Search, t1SortCol, t1SortDir]);

  const sortedAgents = useMemo(() => {
    if (!report) return [];
    const needle = t2Search.trim().toLowerCase();
    const mult = t2SortDir === 'asc' ? 1 : -1;
    const base = !needle
      ? report.agentReconciliationRows
      : report.agentReconciliationRows.filter(
          (a) =>
            a.agentName.toLowerCase().includes(needle) ||
            a.extension.toLowerCase().includes(needle)
        );
    if (t2SortCol === 'default') return base;
    return [...base].sort((a, b) => {
      // Keep Unassigned row pinned to bottom when sorting
      if (a.isUnassignedRow !== b.isUnassignedRow) return a.isUnassignedRow ? 1 : -1;
      if (t2SortCol === 'agentName') return a.agentName.localeCompare(b.agentName) * mult;
      const key = t2SortCol as keyof Pick<
        AgentReconciliationRow,
        | 'totalCallEvents'
        | 'totalUniqueCustomers'
        | 'eventWiseMissedCalls'
        | 'actualUniqueMissedCustomers'
        | 'recoveredUniqueCustomers'
        | 'lostUniqueCustomers'
        | 'avgRecoverySeconds'
      >;
      return ((a[key] ?? -1) - (b[key] ?? -1)) * mult;
    });
  }, [report, t2Search, t2SortCol, t2SortDir]);

  useEffect(() => {
    const unregComp = registerLiveTable('comparison', () =>
      comparisonTableRef.current && report
        ? {
            id: 'comparison',
            title: 'Event-Wise vs Actual Unique Comparison',
            subtitle: `${report.comparisonRows.length} summary metrics`,
            badgeText: 'DUAL-COUNTING ENGINE',
            tableEl: comparisonTableRef.current,
            minWidth: 680,
          }
        : null
    );
    const unregOverall = registerLiveTable('overall-performance', () =>
      overallTableRef.current && report
        ? {
            id: 'overall-performance',
            title: 'Overall Call Performance',
            subtitle: `${sortedTable1Rows.length} ${overallMode === 'hour' ? 'hourly intervals' : 'days'}${t1Search.trim() ? ` · Filtered by "${t1Search.trim()}"` : ''}`,
            badgeText: overallMode === 'hour' ? 'OVERALL HOUR' : 'OVERALL DAY',
            tableEl: overallTableRef.current,
            minWidth: 700,
          }
        : null
    );
    const unregAgents = registerLiveTable('agent-reconciliation', () =>
      agentTableRef.current && report
        ? {
            id: 'agent-reconciliation',
            title: 'Agent-Wise Reconciliation',
            subtitle: `${sortedAgents.length} row(s) shown${t2Search.trim() ? ` · Filtered by "${t2Search.trim()}"` : ' · 21 Approved Agents + Unassigned'}`,
            badgeText: report.reconciliationAllPassed ? 'RECONCILED' : 'CHECK DELTAS',
            tableEl: agentTableRef.current,
            minWidth: 1040,
          }
        : null
    );
    return () => {
      unregComp();
      unregOverall();
      unregAgents();
    };
  }, [registerLiveTable, report, overallMode, sortedTable1Rows.length, sortedAgents.length, t1Search, t2Search]);

  const handleCaptureFullOverview = async (action: 'copy' | 'download') => {
    if (!report || copyState === 'working') return;
    setCopyState('working');
    setCopyMessage('');
    setFallbackPng(null);

    try {
      const sections = [
        comparisonTableRef.current
          ? {
              id: 'comparison',
              title: 'Event-Wise vs Actual Unique Comparison',
              subtitle: `${report.comparisonRows.length} summary metrics`,
              badgeText: 'DUAL-COUNTING ENGINE',
              tableEl: comparisonTableRef.current,
              minWidth: 680,
            }
          : null,
        overallTableRef.current
          ? {
              id: 'overall-performance',
              title: 'Overall Call Performance',
              subtitle: `${sortedTable1Rows.length} ${overallMode === 'hour' ? 'hourly intervals' : 'days'}${t1Search.trim() ? ` · Filtered by "${t1Search.trim()}"` : ''}`,
              badgeText: overallMode === 'hour' ? 'OVERALL HOUR' : 'OVERALL DAY',
              tableEl: overallTableRef.current,
              minWidth: 700,
            }
          : null,
        agentTableRef.current
          ? {
              id: 'agent-reconciliation',
              title: 'Agent-Wise Reconciliation',
              subtitle: `${sortedAgents.length} row(s) shown${t2Search.trim() ? ` · Filtered by "${t2Search.trim()}"` : ' · 21 Approved Agents + Unassigned'}`,
              badgeText: report.reconciliationAllPassed ? 'RECONCILED' : 'CHECK DELTAS',
              tableEl: agentTableRef.current,
              minWidth: 1040,
            }
          : null,
      ].filter((s): s is NonNullable<typeof s> => s !== null);

      const res = await captureCustomSections(
        sections,
        {
          reportTitle: 'PULSELINE MIS – CALL PERFORMANCE DASHBOARD',
          subtitle: `Overall View: ${overallMode === 'day' ? 'OVERALL DAY' : 'OVERALL HOUR'} · 21 Fixed Approved Agents + Unassigned`,
          activePeriodLabel: report.activePeriodLabel,
          activeFiltersText:
            filters.startTime || filters.endTime
              ? `${filters.startTime || '00:00'}–${filters.endTime || '23:59'} IST`
              : 'Asia/Kolkata (IST)',
          tableCount: sections.length,
        },
        action,
        `call-performance-${overallMode}`
      );

      if (res.status === 'copied') {
        setCopyState('copied');
        setCopyMessage(res.message);
        setTimeout(() => setCopyState('idle'), 3500);
      } else if (res.status === 'downloaded') {
        setCopyState('idle');
        setCopyMessage(res.message);
      } else if (res.status === 'fallback') {
        if (res.blob && res.fileName) setFallbackPng({ blob: res.blob, fileName: res.fileName });
        setCopyState('fallback');
        setCopyMessage(res.message);
      } else {
        setCopyState('error');
        setCopyMessage(res.message);
      }
    } catch (err) {
      setCopyState('error');
      setCopyMessage(err instanceof Error ? err.message : 'Unable to generate report image.');
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5 bg-white min-w-0 w-full">
      {/* 1. HEADER & FILTERS */}
      <div className="border border-slate-200 rounded-lg bg-white overflow-hidden">
        <div className="bg-[#0f2744] px-3.5 sm:px-5 py-3.5 sm:py-4 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 sm:gap-4">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-white leading-snug">
              PULSELINE MIS – CALL PERFORMANCE DASHBOARD
            </h2>
            <p className="text-xs font-medium text-blue-200 mt-0.5 break-words">
              MaxPetZ Hospitals Pvt. Ltd.
              {report ? ` · ${report.activePeriodLabel}` : ''}
              {filters.startTime || filters.endTime
                ? ` · ${filters.startTime || '00:00'}–${filters.endTime || '23:59'} IST`
                : ' · Asia/Kolkata (IST)'}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setSelectorOpen(true)}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] sm:h-9 px-3 text-xs font-semibold text-blue-100 bg-slate-800/90 hover:bg-slate-700 border border-slate-600 rounded-md cursor-pointer whitespace-nowrap"
            >
              <Layers className="w-3.5 h-3.5 shrink-0" />
              Select Tables{selectedCount > 0 ? ` (${selectedCount})` : ''}
            </button>
            <button
              type="button"
              disabled={!report || copyState === 'working'}
              onClick={() => void handleCaptureFullOverview('copy')}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[44px] sm:min-h-[36px] sm:h-9 px-4 text-xs font-bold uppercase tracking-wide text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md shadow-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {copyState === 'copied' ? <Check className="w-4 h-4" /> : <Camera className="w-4 h-4" />}
              {copyState === 'working'
                ? 'Generating PNG…'
                : copyState === 'copied'
                ? 'Copied to Clipboard'
                : 'Copy Report as Image'}
            </button>
            <button
              type="button"
              disabled={!report || copyState === 'working'}
              onClick={() => void handleCaptureFullOverview('download')}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] sm:h-9 px-3 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-600 rounded-md cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              Download PNG
            </button>
          </div>
        </div>

        <div className="px-3.5 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 grid grid-cols-1 min-[360px]:grid-cols-2 sm:flex sm:flex-wrap sm:items-end gap-2.5 sm:gap-3">
          <div className="min-w-0">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Start Date</label>
            <input
              type="date"
              value={draftStartDate}
              onChange={(e) => setDraftStartDate(e.target.value)}
              className="w-full sm:w-auto h-11 sm:h-9 px-2.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div className="min-w-0">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">End Date</label>
            <input
              type="date"
              value={draftEndDate}
              onChange={(e) => setDraftEndDate(e.target.value)}
              className="w-full sm:w-auto h-11 sm:h-9 px-2.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div className="min-w-0">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Start Time</label>
            <input
              type="time"
              value={draftStartTime}
              onChange={(e) => setDraftStartTime(e.target.value)}
              className="w-full sm:w-auto h-11 sm:h-9 px-2.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div className="min-w-0">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">End Time</label>
            <input
              type="time"
              value={draftEndTime}
              onChange={(e) => setDraftEndTime(e.target.value)}
              className="w-full sm:w-auto h-11 sm:h-9 px-2.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div className="min-w-0">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Agent (FRT & ACD)</label>
            <select
              value={selectedAgent}
              onChange={(e) => setSelectedAgent(e.target.value)}
              className="w-full sm:w-auto h-11 sm:h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              aria-label="Filter FRT and ACD metrics by agent"
            >
              <option value="ALL">All Agents</option>
              {APPROVED_AGENTS.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
              <option value="Unassigned">Unassigned</option>
            </select>
          </div>

          <button
            type="button"
            onClick={handleApplyFilter}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 h-11 sm:h-9 px-4 text-xs font-semibold text-white bg-[#0f2744] hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
          >
            <Filter className="w-3.5 h-3.5" />
            Apply Filter
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 h-11 sm:h-9 px-3.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>

          <span className="col-span-full sm:ml-auto text-[11px] font-medium text-slate-500">
            Timezone: Asia/Kolkata (IST)
          </span>
        </div>

        {copyMessage && (
          <div
            className={`px-3.5 sm:px-5 py-2 border-t text-xs flex flex-wrap items-center justify-between gap-2 ${
              copyState === 'error'
                ? 'bg-red-50 border-red-200 text-red-700'
                : copyState === 'fallback'
                ? 'bg-amber-50 border-amber-200 text-amber-800'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
          >
            <span>{copyMessage}</span>
            {fallbackPng && (
              <button
                type="button"
                onClick={() => {
                  const url = URL.createObjectURL(fallbackPng.blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = fallbackPng.fileName;
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                  setTimeout(() => URL.revokeObjectURL(url), 5000);
                }}
                className="inline-flex items-center gap-1 font-semibold underline cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download PNG Again
              </button>
            )}
          </div>
        )}
      </div>

      {loading && !report ? (
        <div className="space-y-4">
          <div className="h-44 bg-slate-100 border border-slate-200 rounded-lg animate-pulse" />
          <div className="h-56 bg-slate-100 border border-slate-200 rounded-lg animate-pulse" />
          <div className="h-96 bg-slate-100 border border-slate-200 rounded-lg animate-pulse" />
        </div>
      ) : (
        report && (
          <>
            {/* 1B. FRT & ACD KPI CARDS */}
            <FrtAcdKpiCards
              report={report}
              selectedAgent={selectedAgent}
              onOpenDrilldown={setFrtAcdTarget}
            />

            {/* 2. EVENT-WISE VS ACTUAL UNIQUE COMPARISON TABLE */}
            <section className="border border-slate-300 rounded-lg bg-white overflow-hidden w-full max-w-full">
              <div className="bg-[#0f2744] px-3.5 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
                <div className="flex items-center gap-1.5 min-w-0">
                  <TableSelectCheckbox
                    tableId="comparison"
                    label="Event-Wise vs Actual Unique Comparison"
                  />
                  <h3 className="text-xs sm:text-sm font-bold tracking-wide text-white uppercase">
                    Event-Wise vs Actual Unique Comparison
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <TableImageActions
                    tableId="comparison"
                    label="Event-Wise vs Actual Unique Comparison"
                  />
                  <button
                    type="button"
                    onClick={() => triggerOverviewTableExport('comparison', 'csv', filters)}
                    className="inline-flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[28px] sm:h-7 px-3 sm:px-2.5 text-[11px] font-medium text-white bg-slate-800 border border-slate-600 rounded hover:bg-slate-700 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerOverviewTableExport('comparison', 'xlsx', filters)}
                    className="inline-flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[28px] sm:h-7 px-3 sm:px-2.5 text-[11px] font-medium text-emerald-200 bg-emerald-950/60 border border-emerald-700 rounded hover:bg-emerald-900/60 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3 h-3" />
                    Excel
                  </button>
                </div>
              </div>

              <div className="md:hidden px-3.5 py-1.5 bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500">
                Swipe table horizontally to view all columns →
              </div>

              <div className="w-full overflow-x-auto">
                <table ref={comparisonTableRef} className="w-full text-xs border-collapse min-w-[680px]">
                  <thead className="bg-slate-100 border-b border-slate-300">
                    <tr className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                      <th className="px-4 py-3 text-left border-r border-slate-200">Metric</th>
                      <th className="px-4 py-3 text-right border-r border-slate-200">Event-Wise</th>
                      <th className="px-4 py-3 text-right border-r border-slate-200">Actual Unique</th>
                      <th className="px-4 py-3 text-left">Calculation Rule</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {report.comparisonRows.map((row, idx) => {
                      const valColor =
                        row.metric === 'Missed Calls' || row.metric === 'Lost'
                          ? 'text-red-700'
                          : row.metric === 'Recovered'
                          ? 'text-emerald-700'
                          : 'text-slate-800';
                      return (
                        <tr key={row.metric} className={idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}>
                          <td className="px-4 py-2.5 border-r border-slate-100 font-bold text-slate-900 whitespace-nowrap">
                            {row.metric}
                          </td>
                          <td className={`px-4 py-2.5 border-r border-slate-100 text-right font-mono tabular-nums font-bold ${valColor}`}>
                            {row.eventWise.toLocaleString()}
                          </td>
                          <td className={`px-4 py-2.5 border-r border-slate-100 text-right font-mono tabular-nums font-bold ${valColor}`}>
                            {row.actualUnique.toLocaleString()}
                          </td>
                          <td className="px-4 py-2.5 text-slate-600 text-[11px]">{row.note}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {report.recoverySummary.pendingWithinWindow > 0 && (
                <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-600">
                  Lost Unique ({report.recoverySummary.lostUnique.toLocaleString()}) includes{' '}
                  <span className="font-mono font-semibold text-slate-800">
                    {report.recoverySummary.pendingWithinWindow.toLocaleString()}
                  </span>{' '}
                  customer(s) still within the {report.recoveryWindowHours}h recovery window.{' '}
                  <span className="font-semibold text-slate-800">
                    Recovered Unique ({report.recoverySummary.recoveredUnique}) + Lost Unique ({report.recoverySummary.lostUnique}) = Actual Unique Missed ({report.recoverySummary.actualUniqueMissed}).
                  </span>
                </div>
              )}
            </section>

            {/* 3. OVERALL CALL PERFORMANCE (DAY / HOUR SWITCH) */}
            <section className="border border-slate-300 rounded-lg bg-white overflow-hidden w-full max-w-full">
              <div className="bg-[#0f2744] px-3.5 sm:px-5 py-3 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5 sm:gap-3">
                <div className="flex items-center gap-1.5 min-w-0">
                  <TableSelectCheckbox
                    tableId="overall-performance"
                    label="Overall Call Performance"
                  />
                  <h3 className="text-xs sm:text-sm font-bold tracking-wide text-white uppercase">
                    Overall Call Performance
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  <TableImageActions
                    tableId="overall-performance"
                    label="Overall Call Performance"
                  />
                  <div className="grid grid-cols-2 sm:inline-flex w-full sm:w-auto items-center p-0.5 bg-slate-800 rounded-md border border-slate-700">
                  <button
                    type="button"
                    onClick={() => handleSwitchMode('day')}
                    className={`min-h-[44px] sm:min-h-0 px-3 sm:px-3.5 py-1.5 text-xs font-bold rounded transition-colors cursor-pointer whitespace-nowrap ${
                      overallMode === 'day'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    OVERALL DAY
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchMode('hour')}
                    className={`min-h-[44px] sm:min-h-0 px-3 sm:px-3.5 py-1.5 text-xs font-bold rounded transition-colors cursor-pointer whitespace-nowrap ${
                      overallMode === 'hour'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    OVERALL HOUR
                  </button>
                  </div>
                </div>
              </div>

              <div className="px-3.5 sm:px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5 sm:gap-2">
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={t1Search}
                    onChange={(e) => setT1Search(e.target.value)}
                    placeholder={overallMode === 'day' ? 'Search date…' : 'Search hour (e.g. 12:00)…'}
                    className="w-full h-11 sm:h-8 pl-8 pr-3 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`text-[11px] font-medium mr-auto sm:mr-1 ${report.dailyTotalsMatchHourly ? 'text-emerald-700' : 'text-red-700'}`}>
                    {report.dailyTotalsMatchHourly
                      ? 'Daily = Hourly Reconciled'
                      : 'Daily ≠ Hourly Mismatch'}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      triggerOverviewTableExport(
                        overallMode === 'day' ? 'overall-day' : 'overall-hour',
                        'csv',
                        filters
                      )
                    }
                    className="inline-flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[32px] sm:h-8 px-3 sm:px-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      triggerOverviewTableExport(
                        overallMode === 'day' ? 'overall-day' : 'overall-hour',
                        'xlsx',
                        filters
                      )
                    }
                    className="inline-flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[32px] sm:h-8 px-3 sm:px-2.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    Excel
                  </button>
                </div>
              </div>

              <div className="md:hidden px-3.5 py-1.5 bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500">
                Swipe table horizontally to view all columns →
              </div>

              <div className="w-full overflow-x-auto max-h-[480px] overflow-y-auto">
                <table ref={overallTableRef} className="w-full text-xs border-collapse min-w-[700px]">
                  <thead className="bg-slate-100 sticky top-0 z-10 border-b border-slate-300">
                    <tr className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                      <th
                        onClick={() => toggleT1Sort('key')}
                        className="px-4 py-3 text-left border-r border-slate-200 cursor-pointer select-none whitespace-nowrap"
                      >
                        {overallMode === 'day' ? 'Date' : 'Hour'}
                        {renderSortIcon(t1SortCol, 'key', t1SortDir)}
                      </th>
                      <th className="px-4 py-3 text-right border-r border-slate-200 select-none whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'overall_incoming', mode: overallMode })}
                          className="uppercase tracking-wider font-bold text-slate-700 hover:text-blue-700 hover:underline cursor-pointer"
                          title="View all incoming call records"
                        >
                          Total Incoming Calls
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleT1Sort('incoming')}
                          className="inline-flex align-middle cursor-pointer"
                          aria-label="Sort by Total Incoming Calls"
                        >
                          {renderSortIcon(t1SortCol, 'incoming', t1SortDir)}
                        </button>
                      </th>
                      <th className="px-4 py-3 text-right border-r border-slate-200 select-none whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'overall_missed', mode: overallMode })}
                          className="uppercase tracking-wider font-bold text-slate-700 hover:text-red-700 hover:underline cursor-pointer"
                          title="View all missed call events"
                        >
                          Total Missed Calls
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleT1Sort('missed')}
                          className="inline-flex align-middle cursor-pointer"
                          aria-label="Sort by Total Missed Calls"
                        >
                          {renderSortIcon(t1SortCol, 'missed', t1SortDir)}
                        </button>
                      </th>
                      <th
                        onClick={() => toggleT1Sort('pct')}
                        className="px-4 py-3 text-right border-r border-slate-200 cursor-pointer select-none whitespace-nowrap"
                      >
                        Missed Percentage
                        {renderSortIcon(t1SortCol, 'pct', t1SortDir)}
                      </th>
                      <th className="px-4 py-3 text-right select-none whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'overall_recovery_time', mode: overallMode })}
                          className="uppercase tracking-wider font-bold text-slate-700 hover:text-emerald-700 hover:underline cursor-pointer"
                          title="View customer-wise recovery time records"
                        >
                          Average Recovery Time
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleT1Sort('avg')}
                          className="inline-flex align-middle cursor-pointer"
                          aria-label="Sort by Average Recovery Time"
                        >
                          {renderSortIcon(t1SortCol, 'avg', t1SortDir)}
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {sortedTable1Rows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                          No incoming call records found in the selected date and time range.
                        </td>
                      </tr>
                    ) : (
                      sortedTable1Rows.map((row) => (
                        <tr key={row.id} className="hover:bg-slate-50 transition-colors">
                          <td className="px-4 py-2.5 border-r border-slate-100 whitespace-nowrap font-semibold text-slate-900">
                            {row.kind === 'hour' ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openDrilldown({
                                    metric: 'overall_incoming',
                                    mode: 'hour',
                                    hour: row.hourIndex,
                                  })
                                }
                                className="font-mono text-blue-700 hover:underline cursor-pointer"
                              >
                                {row.label}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  openDrilldown({
                                    metric: 'overall_incoming',
                                    mode: 'day',
                                    dateKey: row.id,
                                  })
                                }
                                className="text-slate-900 hover:text-blue-700 hover:underline cursor-pointer"
                              >
                                {row.label}
                              </button>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right border-r border-slate-100 font-mono tabular-nums text-slate-700 font-medium">
                            {row.incoming > 0 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  row.kind === 'hour'
                                    ? openDrilldown({ metric: 'overall_incoming', mode: 'hour', hour: row.hourIndex })
                                    : openDrilldown({ metric: 'overall_incoming', mode: 'day', dateKey: row.id })
                                }
                                className="text-slate-700 hover:text-blue-700 hover:underline cursor-pointer"
                              >
                                {row.incoming.toLocaleString()}
                              </button>
                            ) : (
                              <span className="text-slate-400 font-normal">0</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right border-r border-slate-100 font-mono tabular-nums font-bold">
                            {row.missed > 0 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  row.kind === 'hour'
                                    ? openDrilldown({ metric: 'overall_missed', mode: 'hour', hour: row.hourIndex })
                                    : openDrilldown({ metric: 'overall_missed', mode: 'day', dateKey: row.id })
                                }
                                className="text-red-700 hover:underline cursor-pointer"
                              >
                                {row.missed.toLocaleString()}
                              </button>
                            ) : (
                              <span className="text-slate-400 font-normal">0</span>
                            )}
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right border-r border-slate-100 font-mono tabular-nums font-semibold ${
                              row.pct === null
                                ? 'text-slate-400'
                                : row.pct > 0
                                ? 'text-red-700'
                                : 'text-emerald-700'
                            }`}
                          >
                            {row.pct === null ? 'N/A' : `${row.pct.toFixed(1)}%`}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                            {row.avgSeconds !== null ? (
                              <button
                                type="button"
                                onClick={() =>
                                  row.kind === 'hour'
                                    ? openDrilldown({
                                        metric: 'overall_recovery_time',
                                        mode: 'hour',
                                        hour: row.hourIndex,
                                      })
                                    : openDrilldown({
                                        metric: 'overall_recovery_time',
                                        mode: 'day',
                                        dateKey: row.id,
                                      })
                                }
                                className="text-emerald-700 hover:underline cursor-pointer"
                              >
                                {formatAvgRecoverySeconds(row.avgSeconds)}
                              </button>
                            ) : (
                              <span className="text-slate-400 font-normal">N/A</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  <tfoot className="border-t-2 border-slate-400 bg-slate-200/80 font-extrabold">
                    <tr>
                      <td className="px-4 py-3 text-left text-[#0f2744] border-r border-slate-300 whitespace-nowrap">
                        OVERALL TOTAL
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900 border-r border-slate-300">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'overall_incoming', mode: overallMode })}
                          className="hover:text-blue-700 hover:underline cursor-pointer"
                        >
                          {report.overallTotal.totalIncomingCalls.toLocaleString()}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-red-800 border-r border-slate-300">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'overall_missed', mode: overallMode })}
                          className="hover:underline cursor-pointer"
                        >
                          {report.overallTotal.totalMissedCalls.toLocaleString()}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-red-800 border-r border-slate-300">
                        {report.overallTotal.missedPercentage === null
                          ? 'N/A'
                          : `${report.overallTotal.missedPercentage.toFixed(1)}%`}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-800">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'overall_recovery_time', mode: overallMode })}
                          className="hover:underline cursor-pointer"
                        >
                          {formatAvgRecoverySeconds(report.overallTotal.avgRecoverySeconds)}
                        </button>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>

            {/* 4. AGENT-WISE EXACT RECONCILIATION (21 Fixed Agents + Unassigned + TEAM TOTAL) */}
            <section className="border border-slate-300 rounded-lg bg-white overflow-hidden w-full max-w-full">
              <div className="bg-[#0f2744] px-3.5 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
                <div className="flex items-center gap-1.5 min-w-0">
                  <TableSelectCheckbox
                    tableId="agent-reconciliation"
                    label="Agent-Wise Reconciliation"
                  />
                  <h3 className="text-xs sm:text-sm font-bold tracking-wide text-white uppercase">
                    Agent-Wise Reconciliation
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <TableImageActions
                    tableId="agent-reconciliation"
                    label="Agent-Wise Reconciliation"
                  />
                  <button
                    type="button"
                    onClick={() => setShowReconciliation((v) => !v)}
                    className={`inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-0 text-[11px] font-bold uppercase tracking-wider cursor-pointer text-left ${
                      report.reconciliationAllPassed ? 'text-emerald-300' : 'text-red-300'
                    }`}
                  >
                    {report.reconciliationAllPassed ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    )}
                    {report.reconciliationAllPassed
                      ? `All ${report.reconciliationChecks.length} Reconciliation Checks Passed`
                      : 'Reconciliation Mismatch Detected — Click to Inspect'}
                  </button>
                </div>
              </div>

              {showReconciliation && (
                <div className="px-3.5 sm:px-4 py-3 bg-slate-50 border-b border-slate-200 space-y-2">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {report.reconciliationChecks.map((chk) => (
                      <div
                        key={chk.id}
                        className={`p-2.5 rounded border text-[11px] flex items-start justify-between gap-3 ${
                          chk.passed
                            ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                            : 'bg-red-50 border-red-200 text-red-900'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold">{chk.label}</div>
                          <div className="text-[10px] opacity-80 mt-0.5 break-words">{chk.detail}</div>
                        </div>
                        <div className="font-mono tabular-nums text-right shrink-0">
                          <div className="font-bold">
                            {chk.actual} / {chk.expected}
                          </div>
                          <div className="text-[10px]">
                            {chk.passed ? 'Δ 0' : `Δ ${chk.delta > 0 ? `+${chk.delta}` : chk.delta}`}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                  {report.nonRosterAgentNames.length > 0 && (
                    <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded px-3 py-2 break-words">
                      <strong>Non-roster labels grouped under Unassigned:</strong>{' '}
                      {report.nonRosterAgentNames.map((n) => `${n.name} (${n.count})`).join(', ')}
                    </div>
                  )}
                </div>
              )}

              <div className="px-3.5 sm:px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2">
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={t2Search}
                    onChange={(e) => setT2Search(e.target.value)}
                    placeholder="Search agent name…"
                    className="w-full h-11 sm:h-8 pl-8 pr-3 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => triggerOverviewTableExport('agents', 'csv', filters)}
                    className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[32px] sm:h-8 px-3 sm:px-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerOverviewTableExport('agents', 'xlsx', filters)}
                    className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[32px] sm:h-8 px-3 sm:px-2.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    Excel
                  </button>
                </div>
              </div>

              <div className="md:hidden px-3.5 py-1.5 bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500">
                Swipe horizontally to view metrics · Tap any agent or value for details →
              </div>

              <div className="w-full overflow-x-auto max-h-[680px] overflow-y-auto">
                <table ref={agentTableRef} className="w-full text-xs border-collapse min-w-[1040px]">
                  <thead className="bg-slate-100 sticky top-0 z-10 border-b border-slate-300">
                    <tr className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                      <th className="px-4 py-3 text-left border-r border-slate-200 select-none whitespace-nowrap sticky left-0 bg-slate-100 z-20">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'agent_directory' })}
                          className="uppercase tracking-wider font-bold text-slate-700 hover:text-blue-700 hover:underline cursor-pointer"
                          title="Show agent list and agent details"
                        >
                          Agent Name
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleT2Sort('agentName')}
                          className="inline-flex align-middle cursor-pointer"
                          aria-label="Sort by Agent Name"
                        >
                          {renderSortIcon(t2SortCol, 'agentName', t2SortDir)}
                        </button>
                      </th>
                      <th className="px-3 py-3 text-right border-r border-slate-200 select-none whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'all_call_events' })}
                          className="uppercase tracking-wider font-bold text-slate-700 hover:text-blue-700 hover:underline cursor-pointer"
                          title="Show all call events across all agents"
                        >
                          Total Call Events
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleT2Sort('totalCallEvents')}
                          className="inline-flex align-middle cursor-pointer"
                          aria-label="Sort by Total Call Events"
                        >
                          {renderSortIcon(t2SortCol, 'totalCallEvents', t2SortDir)}
                        </button>
                      </th>
                      <th className="px-3 py-3 text-right border-r border-slate-200 select-none whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'unique_customers' })}
                          className="uppercase tracking-wider font-bold text-slate-700 hover:text-blue-700 hover:underline cursor-pointer"
                          title="Show unique customer details"
                        >
                          Total Unique Customers
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleT2Sort('totalUniqueCustomers')}
                          className="inline-flex align-middle cursor-pointer"
                          aria-label="Sort by Total Unique Customers"
                        >
                          {renderSortIcon(t2SortCol, 'totalUniqueCustomers', t2SortDir)}
                        </button>
                      </th>
                      <th className="px-3 py-3 text-right border-r border-slate-200 select-none whitespace-nowrap text-red-800">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'missed_events' })}
                          className="uppercase tracking-wider font-bold text-red-800 hover:underline cursor-pointer"
                          title="Show all missed call events grouped by agent"
                        >
                          Event-wise Missed Calls
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleT2Sort('eventWiseMissedCalls')}
                          className="inline-flex align-middle cursor-pointer"
                          aria-label="Sort by Event-wise Missed Calls"
                        >
                          {renderSortIcon(t2SortCol, 'eventWiseMissedCalls', t2SortDir)}
                        </button>
                      </th>
                      <th className="px-3 py-3 text-right border-r border-slate-200 select-none whitespace-nowrap text-red-800">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'unique_missed_customers' })}
                          className="uppercase tracking-wider font-bold text-red-800 hover:underline cursor-pointer"
                          title="Show all unique missed customers"
                        >
                          Actual Unique Missed Customers
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleT2Sort('actualUniqueMissedCustomers')}
                          className="inline-flex align-middle cursor-pointer"
                          aria-label="Sort by Actual Unique Missed Customers"
                        >
                          {renderSortIcon(t2SortCol, 'actualUniqueMissedCustomers', t2SortDir)}
                        </button>
                      </th>
                      <th className="px-3 py-3 text-right border-r border-slate-200 select-none whitespace-nowrap text-emerald-800">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'recovered_customers' })}
                          className="uppercase tracking-wider font-bold text-emerald-800 hover:underline cursor-pointer"
                          title="Show recovered customer details"
                        >
                          Recovered Unique Customers
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleT2Sort('recoveredUniqueCustomers')}
                          className="inline-flex align-middle cursor-pointer"
                          aria-label="Sort by Recovered Unique Customers"
                        >
                          {renderSortIcon(t2SortCol, 'recoveredUniqueCustomers', t2SortDir)}
                        </button>
                      </th>
                      <th className="px-3 py-3 text-right border-r border-slate-200 select-none whitespace-nowrap text-red-800">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'lost_customers' })}
                          className="uppercase tracking-wider font-bold text-red-800 hover:underline cursor-pointer"
                          title="Show lost customer details"
                        >
                          Lost Unique Customers
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleT2Sort('lostUniqueCustomers')}
                          className="inline-flex align-middle cursor-pointer"
                          aria-label="Sort by Lost Unique Customers"
                        >
                          {renderSortIcon(t2SortCol, 'lostUniqueCustomers', t2SortDir)}
                        </button>
                      </th>
                      <th className="px-3 py-3 text-right select-none whitespace-nowrap text-emerald-800">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'recovery_time' })}
                          className="uppercase tracking-wider font-bold text-emerald-800 hover:underline cursor-pointer"
                          title="Show customer-wise recovery time details"
                        >
                          Recovery Time
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleT2Sort('avgRecoverySeconds')}
                          className="inline-flex align-middle cursor-pointer"
                          aria-label="Sort by Recovery Time"
                        >
                          {renderSortIcon(t2SortCol, 'avgRecoverySeconds', t2SortDir)}
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {sortedAgents.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                          No agents match your search filter.
                        </td>
                      </tr>
                    ) : (
                      sortedAgents.map((agent, idx) => (
                        <tr
                          key={agent.agentName}
                          className={`group ${
                            agent.isUnassignedRow
                              ? 'bg-orange-50'
                              : idx % 2 === 1
                              ? 'bg-slate-50'
                              : 'bg-white'
                          } hover:bg-blue-50 transition-colors`}
                        >
                          <td
                            className={`px-3.5 sm:px-4 py-3 lg:py-2.5 border-r border-slate-200 whitespace-nowrap font-semibold sticky left-0 z-10 ${
                              agent.isUnassignedRow
                                ? 'bg-orange-50 group-hover:bg-blue-50 text-orange-900 font-bold'
                                : idx % 2 === 1
                                ? 'bg-slate-50 group-hover:bg-blue-50 text-slate-900'
                                : 'bg-white group-hover:bg-blue-50 text-slate-900'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openDrilldown({
                                  metric: agent.isUnassignedRow
                                    ? 'unassigned_records'
                                    : 'all_call_events',
                                  agent: agent.agentName,
                                })
                              }
                              className={`text-left hover:underline cursor-pointer ${
                                agent.isUnassignedRow
                                  ? 'text-orange-900 font-bold'
                                  : 'text-slate-900 hover:text-blue-700'
                              }`}
                            >
                              {agent.agentName}
                            </button>
                            {agent.extension ? (
                              <span className="ml-1.5 text-[10px] font-normal text-slate-400">
                                ext. {agent.extension}
                              </span>
                            ) : null}
                          </td>
                          <td className="px-3 py-2.5 text-right border-r border-slate-100 font-mono tabular-nums text-slate-700 font-medium">
                            {agent.totalCallEvents > 0 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openDrilldown({
                                    metric: agent.isUnassignedRow
                                      ? 'unassigned_records'
                                      : 'all_call_events',
                                    agent: agent.agentName,
                                  })
                                }
                                className="text-slate-700 hover:text-blue-700 hover:underline cursor-pointer"
                              >
                                {agent.totalCallEvents.toLocaleString()}
                              </button>
                            ) : (
                              <span className="text-slate-300 font-normal">0</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right border-r border-slate-100 font-mono tabular-nums text-slate-700 font-medium">
                            {agent.totalUniqueCustomers > 0 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openDrilldown({
                                    metric: 'unique_customers',
                                    agent: agent.agentName,
                                  })
                                }
                                className="text-slate-700 hover:text-blue-700 hover:underline cursor-pointer"
                              >
                                {agent.totalUniqueCustomers.toLocaleString()}
                              </button>
                            ) : (
                              <span className="text-slate-300 font-normal">0</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right border-r border-slate-100 font-mono tabular-nums font-bold">
                            {agent.eventWiseMissedCalls > 0 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openDrilldown({
                                    metric: 'missed_events',
                                    agent: agent.agentName,
                                  })
                                }
                                className="text-red-700 hover:underline cursor-pointer"
                              >
                                {agent.eventWiseMissedCalls.toLocaleString()}
                              </button>
                            ) : (
                              <span className="text-slate-300 font-normal">0</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right border-r border-slate-100 font-mono tabular-nums font-bold">
                            {agent.actualUniqueMissedCustomers > 0 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openDrilldown({
                                    metric: 'unique_missed_customers',
                                    agent: agent.agentName,
                                  })
                                }
                                className="text-red-700 hover:underline cursor-pointer"
                              >
                                {agent.actualUniqueMissedCustomers.toLocaleString()}
                              </button>
                            ) : (
                              <span className="text-slate-300 font-normal">0</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right border-r border-slate-100 font-mono tabular-nums font-bold">
                            {agent.recoveredUniqueCustomers > 0 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openDrilldown({
                                    metric: 'recovered_customers',
                                    agent: agent.agentName,
                                  })
                                }
                                className="text-emerald-700 hover:underline cursor-pointer"
                              >
                                {agent.recoveredUniqueCustomers.toLocaleString()}
                              </button>
                            ) : (
                              <span className="text-slate-300 font-normal">0</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right border-r border-slate-100 font-mono tabular-nums font-bold">
                            {agent.lostUniqueCustomers > 0 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openDrilldown({
                                    metric: 'lost_customers',
                                    agent: agent.agentName,
                                  })
                                }
                                className="text-red-700 hover:underline cursor-pointer"
                              >
                                {agent.lostUniqueCustomers.toLocaleString()}
                              </button>
                            ) : (
                              <span className="text-slate-300 font-normal">0</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold">
                            {agent.avgRecoverySeconds !== null ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openDrilldown({
                                    metric: 'recovery_time',
                                    agent: agent.agentName,
                                  })
                                }
                                className="text-emerald-700 hover:underline cursor-pointer"
                              >
                                {formatAvgRecoverySeconds(agent.avgRecoverySeconds)}
                              </button>
                            ) : (
                              <span className="text-slate-300 font-normal">N/A</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  <tfoot className="border-t-2 border-slate-400 bg-[#0f2744] text-white font-extrabold">
                    <tr>
                      <td className="px-3.5 sm:px-4 py-3 text-left border-r border-slate-700 whitespace-nowrap sticky left-0 z-10 bg-[#0f2744]">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'agent_directory' })}
                          className="hover:underline cursor-pointer"
                        >
                          TEAM TOTAL
                        </button>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums border-r border-slate-700">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'all_call_events' })}
                          className="hover:underline cursor-pointer"
                        >
                          {report.agentReconciliationTotal.totalCallEvents.toLocaleString()}
                        </button>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums border-r border-slate-700">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'unique_customers' })}
                          className="hover:underline cursor-pointer"
                        >
                          {report.agentReconciliationTotal.totalUniqueCustomers.toLocaleString()}
                        </button>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-red-300 border-r border-slate-700">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'missed_events' })}
                          className="hover:underline cursor-pointer"
                        >
                          {report.agentReconciliationTotal.eventWiseMissedCalls.toLocaleString()}
                        </button>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-red-300 border-r border-slate-700">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'unique_missed_customers' })}
                          className="hover:underline cursor-pointer"
                        >
                          {report.agentReconciliationTotal.actualUniqueMissedCustomers.toLocaleString()}
                        </button>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-emerald-300 border-r border-slate-700">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'recovered_customers' })}
                          className="hover:underline cursor-pointer"
                        >
                          {report.agentReconciliationTotal.recoveredUniqueCustomers.toLocaleString()}
                        </button>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-red-300 border-r border-slate-700">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'lost_customers' })}
                          className="hover:underline cursor-pointer"
                        >
                          {report.agentReconciliationTotal.lostUniqueCustomers.toLocaleString()}
                        </button>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-emerald-300">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ metric: 'recovery_time' })}
                          className="hover:underline cursor-pointer"
                        >
                          {formatAvgRecoverySeconds(report.agentReconciliationTotal.avgRecoverySeconds)}
                        </button>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>

            {/* 5. AGENT-WISE FRT & ACD PERFORMANCE */}
            <FrtAcdAgentTable
              report={report}
              filters={filters}
              selectedAgent={selectedAgent}
              overallMode={overallMode}
              onChangeOverallMode={onChangeOverallMode}
              onOpenDrilldown={setFrtAcdTarget}
            />
          </>
        )
      )}

      <AgentDrilldownDrawer
        stack={agentDrillStack}
        filters={filters}
        activePeriodLabel={report?.activePeriodLabel ?? ''}
        onNavigate={navigateDrilldown}
        onBack={backDrilldown}
        onClose={closeDrilldown}
      />

      <FrtAcdDrilldownDrawer
        target={frtAcdTarget}
        filters={filters}
        activePeriodLabel={report?.activePeriodLabel ?? ''}
        onClose={() => setFrtAcdTarget(null)}
      />

      <OverviewDrilldownDrawer
        query={drilldown}
        filters={filters}
        activePeriodLabel={report?.activePeriodLabel ?? ''}
        onClose={() => setDrilldown(null)}
        onInspectCase={onInspectCase}
      />
    </div>
  );
}
