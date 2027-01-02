import { useEffect, useMemo, useState } from 'react';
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
  RotateCcw,
  Search,
} from 'lucide-react';
import type {
  AgentReconciliationRow,
  CentralDashboardPayload,
  FilterParams,
  MissedCallCase,
} from '../../shared/constants.ts';
import {
  triggerOverviewTableExport,
  type OverviewDrilldownParams,
} from '../lib/api.ts';
import {
  formatAvgRecoverySeconds,
  renderOverviewReportPngBlob,
  triggerOverviewReportDownload,
  type OverallViewMode,
} from '../lib/overviewReportImage.ts';
import AgentDrilldownDrawer, { type DrilldownNavTarget } from './AgentDrilldownDrawer.tsx';
import OverviewDrilldownDrawer from './OverviewDrilldownDrawer.tsx';

interface OverviewViewProps {
  report: CentralDashboardPayload | null;
  loading: boolean;
  filters: FilterParams;
  onApplyFilters: (next: FilterParams) => void;
  onResetFilters: () => void;
  onInspectCase: (item: MissedCallCase) => void;
}

export default function OverviewView({
  report,
  loading,
  filters,
  onApplyFilters,
  onResetFilters,
  onInspectCase,
}: OverviewViewProps) {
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

  const [overallMode, setOverallMode] = useState<OverallViewMode>('day');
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
    onResetFilters();
  };

  const handleSwitchMode = (mode: OverallViewMode) => {
    setOverallMode(mode);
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

  const handleCopyReportImage = async () => {
    if (!report || copyState === 'working') return;
    setCopyState('working');
    setCopyMessage('');
    setFallbackPng(null);

    const stamp =
      filters.startDate && filters.endDate
        ? `${filters.startDate}_to_${filters.endDate}`
        : new Date().toISOString().slice(0, 10);
    const fileName = `pulseline-call-performance_${overallMode}_${stamp}.png`;

    try {
      const blob = await renderOverviewReportPngBlob(report, filters, overallMode);
      const canClipboard =
        typeof navigator !== 'undefined' &&
        Boolean(navigator.clipboard?.write) &&
        typeof ClipboardItem !== 'undefined';

      if (canClipboard) {
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          setCopyState('copied');
          setCopyMessage('Report copied to clipboard — ready to paste into WhatsApp or Teams.');
          setTimeout(() => setCopyState('idle'), 3500);
          return;
        } catch {
          // fall through to download fallback
        }
      }

      triggerOverviewReportDownload(blob, fileName);
      setFallbackPng({ blob, fileName });
      setCopyState('fallback');
      setCopyMessage(
        'Clipboard image copy is unavailable in this browser. High-resolution PNG downloaded instead.'
      );
    } catch (err) {
      setCopyState('error');
      setCopyMessage(err instanceof Error ? err.message : 'Unable to generate report image.');
    }
  };

  return (
    <div className="space-y-5 bg-white">
      {/* 1. HEADER & FILTERS */}
      <div className="border border-slate-200 rounded-lg bg-white overflow-hidden">
        <div className="bg-[#0f2744] px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-extrabold tracking-tight text-white">
              PULSELINE MIS – CALL PERFORMANCE DASHBOARD
            </h2>
            <p className="text-xs font-medium text-blue-200 mt-0.5">
              MaxPetZ Hospitals Pvt. Ltd.
              {report ? ` · ${report.activePeriodLabel}` : ''}
              {filters.startTime || filters.endTime
                ? ` · ${filters.startTime || '00:00'}–${filters.endTime || '23:59'} IST`
                : ' · Asia/Kolkata (IST)'}
            </p>
          </div>

          <button
            type="button"
            disabled={!report || copyState === 'working'}
            onClick={handleCopyReportImage}
            className="inline-flex items-center gap-2 h-9 px-4 text-xs font-bold uppercase tracking-wide text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md shadow-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {copyState === 'copied' ? <Check className="w-4 h-4" /> : <Camera className="w-4 h-4" />}
            {copyState === 'working'
              ? 'Generating PNG…'
              : copyState === 'copied'
              ? 'Copied to Clipboard'
              : 'Copy Report as Image'}
          </button>
        </div>

        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Start Date</label>
            <input
              type="date"
              value={draftStartDate}
              onChange={(e) => setDraftStartDate(e.target.value)}
              className="h-9 px-2.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">End Date</label>
            <input
              type="date"
              value={draftEndDate}
              onChange={(e) => setDraftEndDate(e.target.value)}
              className="h-9 px-2.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Start Time</label>
            <input
              type="time"
              value={draftStartTime}
              onChange={(e) => setDraftStartTime(e.target.value)}
              className="h-9 px-2.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">End Time</label>
            <input
              type="time"
              value={draftEndTime}
              onChange={(e) => setDraftEndTime(e.target.value)}
              className="h-9 px-2.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <button
            type="button"
            onClick={handleApplyFilter}
            className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold text-white bg-[#0f2744] hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
          >
            <Filter className="w-3.5 h-3.5" />
            Apply Filter
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>

          <span className="ml-auto text-[11px] font-medium text-slate-500">
            Timezone: Asia/Kolkata (IST)
          </span>
        </div>

        {copyMessage && (
          <div
            className={`px-5 py-2 border-t text-xs flex flex-wrap items-center justify-between gap-2 ${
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
                onClick={() => triggerOverviewReportDownload(fallbackPng.blob, fallbackPng.fileName)}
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
            {/* 2. EVENT-WISE VS ACTUAL UNIQUE COMPARISON TABLE */}
            <section className="border border-slate-300 rounded-lg bg-white overflow-hidden">
              <div className="bg-[#0f2744] px-5 py-3 flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-bold tracking-wide text-white uppercase">
                  Event-Wise vs Actual Unique Comparison
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => triggerOverviewTableExport('comparison', 'csv', filters)}
                    className="inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-medium text-white bg-slate-800 border border-slate-600 rounded hover:bg-slate-700 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerOverviewTableExport('comparison', 'xlsx', filters)}
                    className="inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-medium text-emerald-200 bg-emerald-950/60 border border-emerald-700 rounded hover:bg-emerald-900/60 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3 h-3" />
                    Excel
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse min-w-[680px]">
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
            <section className="border border-slate-300 rounded-lg bg-white overflow-hidden">
              <div className="bg-[#0f2744] px-5 py-3 flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-bold tracking-wide text-white uppercase">
                  Overall Call Performance
                </h3>
                <div className="inline-flex items-center p-0.5 bg-slate-800 rounded-md border border-slate-700">
                  <button
                    type="button"
                    onClick={() => handleSwitchMode('day')}
                    className={`px-3.5 py-1.5 text-xs font-bold rounded transition-colors cursor-pointer ${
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
                    className={`px-3.5 py-1.5 text-xs font-bold rounded transition-colors cursor-pointer ${
                      overallMode === 'hour'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    OVERALL HOUR
                  </button>
                </div>
              </div>

              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={t1Search}
                    onChange={(e) => setT1Search(e.target.value)}
                    placeholder={overallMode === 'day' ? 'Search date…' : 'Search hour (e.g. 12:00)…'}
                    className="w-full h-8 pl-8 pr-3 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <span className={`text-[11px] font-medium mr-1 ${report.dailyTotalsMatchHourly ? 'text-emerald-700' : 'text-red-700'}`}>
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
                    className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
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
                    className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    Excel
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto max-h-[480px] overflow-y-auto">
                <table className="w-full text-xs border-collapse min-w-[700px]">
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
            <section className="border border-slate-300 rounded-lg bg-white overflow-hidden">
              <div className="bg-[#0f2744] px-5 py-3 flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-bold tracking-wide text-white uppercase">
                  Agent-Wise Reconciliation
                </h3>
                <button
                  type="button"
                  onClick={() => setShowReconciliation((v) => !v)}
                  className={`inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider cursor-pointer ${
                    report.reconciliationAllPassed ? 'text-emerald-300' : 'text-red-300'
                  }`}
                >
                  {report.reconciliationAllPassed ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5" />
                  )}
                  {report.reconciliationAllPassed
                    ? `All ${report.reconciliationChecks.length} Reconciliation Checks Passed`
                    : 'Reconciliation Mismatch Detected — Click to Inspect'}
                </button>
              </div>

              {showReconciliation && (
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 space-y-2">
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
                        <div>
                          <div className="font-semibold">{chk.label}</div>
                          <div className="text-[10px] opacity-80 mt-0.5">{chk.detail}</div>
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
                    <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                      <strong>Non-roster labels grouped under Unassigned:</strong>{' '}
                      {report.nonRosterAgentNames.map((n) => `${n.name} (${n.count})`).join(', ')}
                    </div>
                  )}
                </div>
              )}

              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={t2Search}
                    onChange={(e) => setT2Search(e.target.value)}
                    placeholder="Search agent name…"
                    className="w-full h-8 pl-8 pr-3 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => triggerOverviewTableExport('agents', 'csv', filters)}
                    className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerOverviewTableExport('agents', 'xlsx', filters)}
                    className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    Excel
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto max-h-[680px] overflow-y-auto">
                <table className="w-full text-xs border-collapse min-w-[1040px]">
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
                          className={`${
                            agent.isUnassignedRow
                              ? 'bg-orange-50/70'
                              : idx % 2 === 1
                              ? 'bg-slate-50/70'
                              : 'bg-white'
                          } hover:bg-blue-50/40 transition-colors`}
                        >
                          <td
                            className={`px-4 py-2.5 border-r border-slate-200 whitespace-nowrap font-semibold sticky left-0 bg-inherit ${
                              agent.isUnassignedRow ? 'text-orange-900 font-bold' : 'text-slate-900'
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
                      <td className="px-4 py-3 text-left border-r border-slate-700 whitespace-nowrap sticky left-0 bg-[#0f2744]">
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
