import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  PhoneCall,
  Search,
} from 'lucide-react';
import type {
  CentralDashboardPayload,
  FilterParams,
  FrtAcdAgentRow,
  FrtAcdPeriodRow,
} from '../../shared/constants.ts';
import { useReportImage } from '../context/ReportImageContext.tsx';
import { triggerOverviewTableExport } from '../lib/api.ts';
import {
  formatAvgRecoverySeconds,
  formatTotalDuration,
  type OverallViewMode,
} from '../lib/overviewReportImage.ts';
import type { FrtAcdDrilldownTarget } from './FrtAcdDrilldownDrawer.tsx';
import TableImageActions, { TableSelectCheckbox } from './TableImageActions.tsx';

interface FrtAcdKpiCardsProps {
  report: CentralDashboardPayload;
  selectedAgent: string;
  onOpenDrilldown: (target: FrtAcdDrilldownTarget) => void;
}

export function FrtAcdKpiCards({
  report,
  selectedAgent,
  onOpenDrilldown,
}: FrtAcdKpiCardsProps) {
  const activeAgentRow: FrtAcdAgentRow | null =
    selectedAgent && selectedAgent !== 'ALL'
      ? report.frtAcd.agentRows.find((r) => r.agentName === selectedAgent) ?? null
      : null;

  const s = report.frtAcd.summary;

  const frtAvgSec = activeAgentRow ? activeAgentRow.avgFrtSeconds : s.avgFrtSeconds;
  const frtResponded = activeAgentRow ? activeAgentRow.enquiriesHandled : s.eligibleRespondedEnquiries;
  const frtUnanswered = activeAgentRow ? activeAgentRow.unansweredEnquiries : s.unansweredEnquiries;
  const frtTotalEnq = activeAgentRow ? activeAgentRow.totalEnquiriesForAgent : s.totalEnquiries;
  const frtAvailable = frtResponded > 0 && frtAvgSec !== null;

  const acdAvgSec = activeAgentRow ? activeAgentRow.avgAcdSeconds : s.avgAcdSeconds;
  const acdConnected = activeAgentRow ? activeAgentRow.connectedCalls : s.totalConnectedCalls;
  const acdDuration = activeAgentRow
    ? activeAgentRow.totalConnectedDurationSeconds
    : s.totalConnectedDurationSeconds;
  const acdIn = activeAgentRow ? activeAgentRow.incomingConnectedCalls : s.incomingConnectedCalls;
  const acdOut = activeAgentRow ? activeAgentRow.outgoingConnectedCalls : s.outgoingConnectedCalls;
  const acdAvailable = acdConnected > 0 && acdAvgSec !== null;

  const targetAgent = selectedAgent && selectedAgent !== 'ALL' ? selectedAgent : undefined;

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
      {/* FRT – FIRST RESPONSE TIME KPI CARD */}
      <div className="border border-slate-300 rounded-lg bg-white overflow-hidden flex flex-col">
        <div className="bg-[#0f2744] px-4 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Clock className="w-4 h-4 text-blue-300 shrink-0" />
            <h3 className="text-xs font-bold uppercase tracking-wide text-white truncate">
              FRT – First Response Time
            </h3>
          </div>
          {targetAgent && (
            <span className="text-[10px] font-semibold text-blue-200 bg-slate-800/80 border border-slate-600 px-2 py-0.5 rounded shrink-0">
              {targetAgent}
            </span>
          )}
        </div>

        <div className="p-4 flex-1 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                Average First Response Time
              </div>
              <button
                type="button"
                onClick={() =>
                  onOpenDrilldown({ metric: 'frt', agent: targetAgent, responseStatus: 'responded' })
                }
                className={`mt-1 text-left font-mono tabular-nums font-extrabold tracking-tight hover:underline cursor-pointer ${
                  frtAvailable ? 'text-2xl sm:text-3xl text-[#0f2744]' : 'text-lg sm:text-xl text-slate-500'
                }`}
              >
                {frtAvailable ? formatAvgRecoverySeconds(frtAvgSec) : 'Data Not Available'}
              </button>
              {!frtAvailable && (
                <p className="mt-1 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                  {activeAgentRow
                    ? `No qualifying first responses recorded for ${targetAgent} in this period.`
                    : s.frtUnavailableReason || 'No valid enquiry-to-response timestamp pairs available.'}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() =>
                onOpenDrilldown({ metric: 'frt', agent: targetAgent, responseStatus: 'all' })
              }
              className="min-h-[38px] sm:min-h-[30px] px-3 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md cursor-pointer whitespace-nowrap"
            >
              View Enquiries →
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5 pt-2.5 border-t border-slate-200">
            <button
              type="button"
              onClick={() =>
                onOpenDrilldown({ metric: 'frt', agent: targetAgent, responseStatus: 'responded' })
              }
              className="text-left p-2.5 rounded-md bg-slate-50 hover:bg-blue-50 border border-slate-200 transition-colors cursor-pointer"
            >
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Eligible Enquiries
              </div>
              <div className="font-mono tabular-nums text-sm sm:text-base font-extrabold text-blue-700 mt-0.5">
                {frtResponded.toLocaleString()}
                <span className="text-[11px] font-normal text-slate-500"> / {frtTotalEnq.toLocaleString()}</span>
              </div>
            </button>

            <button
              type="button"
              onClick={() =>
                onOpenDrilldown({ metric: 'frt', agent: targetAgent, responseStatus: 'unanswered' })
              }
              className="text-left p-2.5 rounded-md bg-slate-50 hover:bg-red-50 border border-slate-200 transition-colors cursor-pointer"
            >
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Unanswered (Excluded)
              </div>
              <div className="font-mono tabular-nums text-sm sm:text-base font-extrabold text-red-700 mt-0.5">
                {frtUnanswered.toLocaleString()}
              </div>
            </button>
          </div>

          <p className="text-[10.5px] text-slate-500 leading-snug">
            Missed incoming enquiry → first subsequent connected call (inbound received or outbound callback). Unanswered enquiries are excluded from the average.
          </p>
        </div>
      </div>

      {/* ACD – AVERAGE CALL DURATION KPI CARD */}
      <div className="border border-slate-300 rounded-lg bg-white overflow-hidden flex flex-col">
        <div className="bg-[#0f2744] px-4 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <PhoneCall className="w-4 h-4 text-emerald-300 shrink-0" />
            <h3 className="text-xs font-bold uppercase tracking-wide text-white truncate">
              ACD – Average Call Duration
            </h3>
          </div>
          {targetAgent && (
            <span className="text-[10px] font-semibold text-emerald-200 bg-slate-800/80 border border-slate-600 px-2 py-0.5 rounded shrink-0">
              {targetAgent}
            </span>
          )}
        </div>

        <div className="p-4 flex-1 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                Average Connected Call Duration
              </div>
              <button
                type="button"
                onClick={() => onOpenDrilldown({ metric: 'acd', agent: targetAgent })}
                className={`mt-1 text-left font-mono tabular-nums font-extrabold tracking-tight hover:underline cursor-pointer ${
                  acdAvailable ? 'text-2xl sm:text-3xl text-[#0f2744]' : 'text-lg sm:text-xl text-slate-500'
                }`}
              >
                {acdAvailable ? formatAvgRecoverySeconds(acdAvgSec) : 'Data Not Available'}
              </button>
              {!acdAvailable && (
                <p className="mt-1 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                  {activeAgentRow
                    ? `No connected calls with duration_seconds > 0 recorded for ${targetAgent} in this period.`
                    : s.acdUnavailableReason || 'No connected calls with valid duration_seconds available.'}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => onOpenDrilldown({ metric: 'acd', agent: targetAgent })}
              className="min-h-[38px] sm:min-h-[30px] px-3 text-[11px] font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md cursor-pointer whitespace-nowrap"
            >
              View Calls →
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5 pt-2.5 border-t border-slate-200">
            <button
              type="button"
              onClick={() => onOpenDrilldown({ metric: 'acd', agent: targetAgent })}
              className="text-left p-2.5 rounded-md bg-slate-50 hover:bg-emerald-50 border border-slate-200 transition-colors cursor-pointer"
            >
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Total Connected Calls
              </div>
              <div className="font-mono tabular-nums text-sm sm:text-base font-extrabold text-emerald-700 mt-0.5">
                {acdConnected.toLocaleString()}
                <span className="text-[10px] font-normal text-slate-500 ml-1">
                  ({acdIn} in / {acdOut} out)
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onOpenDrilldown({ metric: 'acd', agent: targetAgent })}
              className="text-left p-2.5 rounded-md bg-slate-50 hover:bg-blue-50 border border-slate-200 transition-colors cursor-pointer"
            >
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Total Connected Duration
              </div>
              <div className="font-mono tabular-nums text-sm sm:text-base font-extrabold text-[#0f2744] mt-0.5">
                {acdConnected > 0 ? formatTotalDuration(acdDuration) : '—'}
              </div>
            </button>
          </div>

          <p className="text-[10.5px] text-slate-500 leading-snug">
            Includes only connected calls with duration_seconds &gt; 0. Excludes {s.excludedNonConnectedCalls.toLocaleString()} missed, unanswered, and voicemail calls
            {s.connectedCallsMissingDuration > 0
              ? ` plus ${s.connectedCallsMissingDuration} connected call(s) missing duration.`
              : '.'}
          </p>
        </div>
      </div>
    </div>
  );
}

interface FrtAcdAgentTableProps {
  report: CentralDashboardPayload;
  filters: FilterParams;
  selectedAgent: string;
  overallMode: OverallViewMode;
  onChangeOverallMode: (mode: OverallViewMode) => void;
  onOpenDrilldown: (target: FrtAcdDrilldownTarget) => void;
}

export function FrtAcdAgentTable({
  report,
  filters,
  selectedAgent,
  overallMode,
  onChangeOverallMode,
  onOpenDrilldown,
}: FrtAcdAgentTableProps) {
  const { registerLiveTable } = useReportImage();
  const tableRef = useRef<HTMLTableElement>(null);

  const [search, setSearch] = useState('');
  const [sortCol, setSortCol] = useState<string>('default');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [showReconcile, setShowReconcile] = useState(false);
  const [showPeriodBreakdown, setShowPeriodBreakdown] = useState(false);

  const toggleSort = (col: string) => {
    if (sortCol === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortCol(col);
      setSortDir(col === 'agentName' ? 'asc' : 'desc');
    }
  };

  const renderSortIcon = (col: string) => {
    if (sortCol !== col) return <ArrowUpDown className="w-3 h-3 text-slate-400 inline ml-1 shrink-0" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-blue-600 inline ml-1 shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-blue-600 inline ml-1 shrink-0" />
    );
  };

  const sortedRows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const mult = sortDir === 'asc' ? 1 : -1;
    let base = report.frtAcd.agentRows;
    if (selectedAgent && selectedAgent !== 'ALL') {
      base = base.filter((a) => a.agentName === selectedAgent);
    }
    if (needle) {
      base = base.filter(
        (a) =>
          a.agentName.toLowerCase().includes(needle) ||
          a.extension.toLowerCase().includes(needle)
      );
    }
    if (sortCol === 'default') return base;
    return [...base].sort((a, b) => {
      if (a.isUnassignedRow !== b.isUnassignedRow) return a.isUnassignedRow ? 1 : -1;
      if (sortCol === 'agentName') return a.agentName.localeCompare(b.agentName) * mult;
      const key = sortCol as keyof Pick<
        FrtAcdAgentRow,
        | 'enquiriesHandled'
        | 'unansweredEnquiries'
        | 'avgFrtSeconds'
        | 'connectedCalls'
        | 'totalConnectedDurationSeconds'
        | 'avgAcdSeconds'
      >;
      return ((a[key] ?? -1) - (b[key] ?? -1)) * mult;
    });
  }, [report.frtAcd.agentRows, selectedAgent, search, sortCol, sortDir]);

  useEffect(() => {
    return registerLiveTable('frt-acd-agents', () =>
      tableRef.current
        ? {
            id: 'frt-acd-agents',
            title: 'Agent-Wise FRT & ACD Performance',
            subtitle: `${sortedRows.length} row(s) shown${search.trim() ? ` · Filtered by "${search.trim()}"` : ' · 21 Approved Agents + Unassigned'}`,
            badgeText: report.frtAcd.reconciliationAllPassed ? 'RECONCILED' : 'CHECK DELTAS',
            tableEl: tableRef.current,
            minWidth: 980,
          }
        : null
    );
  }, [registerLiveTable, sortedRows.length, search, report.frtAcd.reconciliationAllPassed]);

  const tt = report.frtAcd.teamTotal;
  const periodRows: FrtAcdPeriodRow[] =
    overallMode === 'hour' ? report.frtAcd.hourlyRows : report.frtAcd.dailyRows;

  return (
    <section className="border border-slate-300 rounded-lg bg-white overflow-hidden w-full max-w-full">
      <div className="bg-[#0f2744] px-3.5 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        <div className="flex items-center gap-1.5 min-w-0">
          <TableSelectCheckbox
            tableId="frt-acd-agents"
            label="Agent-Wise FRT & ACD Performance"
          />
          <h3 className="text-xs sm:text-sm font-bold tracking-wide text-white uppercase">
            Agent-Wise FRT & ACD Performance
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <TableImageActions
            tableId="frt-acd-agents"
            label="Agent-Wise FRT & ACD Performance"
          />
          <button
            type="button"
            onClick={() => setShowReconcile((v) => !v)}
            className={`inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-0 text-[11px] font-bold uppercase tracking-wider cursor-pointer text-left ${
              report.frtAcd.reconciliationAllPassed ? 'text-emerald-300' : 'text-red-300'
            }`}
          >
            {report.frtAcd.reconciliationAllPassed ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            )}
            {report.frtAcd.reconciliationAllPassed
              ? `${report.frtAcd.reconciliationChecks.length} Checks Passed`
              : 'Mismatch Detected'}
          </button>
        </div>
      </div>

      {showReconcile && (
        <div className="px-3.5 sm:px-4 py-3 bg-slate-50 border-b border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-2">
          {report.frtAcd.reconciliationChecks.map((chk) => (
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
      )}

      <div className="px-3.5 sm:px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2">
        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search agent name…"
            className="w-full h-11 sm:h-8 pl-8 pr-3 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPeriodBreakdown((v) => !v)}
            className={`inline-flex items-center justify-center min-h-[44px] sm:min-h-[32px] sm:h-8 px-3 text-xs font-semibold rounded-md border cursor-pointer ${
              showPeriodBreakdown
                ? 'bg-[#0f2744] text-white border-[#0f2744]'
                : 'bg-white text-[#0f2744] border-slate-300 hover:bg-slate-100'
            }`}
          >
            {showPeriodBreakdown ? 'Hide Day/Hour FRT & ACD' : 'Show Day/Hour FRT & ACD'}
          </button>
          <button
            type="button"
            onClick={() => triggerOverviewTableExport('frt-acd-agents', 'csv', filters)}
            className="inline-flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[32px] sm:h-8 px-3 sm:px-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            type="button"
            onClick={() => triggerOverviewTableExport('frt-acd-agents', 'xlsx', filters)}
            className="inline-flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[32px] sm:h-8 px-3 sm:px-2.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Excel
          </button>
        </div>
      </div>

      {/* Optional Day / Hour FRT & ACD breakdown synced with overallMode */}
      {showPeriodBreakdown && (
        <div className="border-b border-slate-300 bg-slate-50/70">
          <div className="px-3.5 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
              FRT & ACD by {overallMode === 'hour' ? 'Hour (IST)' : 'Day (IST)'}
            </span>
            <div className="inline-flex items-center p-0.5 bg-white border border-slate-300 rounded">
              <button
                type="button"
                onClick={() => onChangeOverallMode('day')}
                className={`px-2.5 py-1 text-[10px] font-bold rounded cursor-pointer ${
                  overallMode === 'day' ? 'bg-[#0f2744] text-white' : 'text-slate-600'
                }`}
              >
                DAY
              </button>
              <button
                type="button"
                onClick={() => onChangeOverallMode('hour')}
                className={`px-2.5 py-1 text-[10px] font-bold rounded cursor-pointer ${
                  overallMode === 'hour' ? 'bg-[#0f2744] text-white' : 'text-slate-600'
                }`}
              >
                HOUR
              </button>
            </div>
          </div>
          <div className="w-full overflow-x-auto max-h-[300px] overflow-y-auto">
            <table className="w-full text-xs border-collapse min-w-[680px]">
              <thead className="bg-slate-100 sticky top-0 border-b border-slate-200 text-[10.5px] font-bold uppercase text-slate-600">
                <tr>
                  <th className="px-3.5 py-2 text-left border-r border-slate-200">
                    {overallMode === 'hour' ? 'Hour' : 'Date'}
                  </th>
                  <th className="px-3 py-2 text-right border-r border-slate-200">Enquiries Responded</th>
                  <th className="px-3 py-2 text-right border-r border-slate-200">Unanswered</th>
                  <th className="px-3 py-2 text-right border-r border-slate-200 text-blue-800">Avg FRT</th>
                  <th className="px-3 py-2 text-right border-r border-slate-200">Connected Calls</th>
                  <th className="px-3 py-2 text-right border-r border-slate-200">Total Duration</th>
                  <th className="px-3 py-2 text-right text-emerald-800">Avg ACD</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {periodRows.map((row) => (
                  <tr key={row.key} className="hover:bg-blue-50/60">
                    <td className="px-3.5 py-2 border-r border-slate-100 font-semibold text-slate-900 whitespace-nowrap">
                      {row.label}
                    </td>
                    <td className="px-3 py-2 text-right border-r border-slate-100 font-mono tabular-nums">
                      {row.respondedEnquiries > 0 ? (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenDrilldown({
                              metric: 'frt',
                              mode: overallMode,
                              dateKey: overallMode === 'day' ? row.key : undefined,
                              hour: overallMode === 'hour' ? row.hourIndex : undefined,
                              responseStatus: 'responded',
                            })
                          }
                          className="text-blue-700 font-semibold hover:underline cursor-pointer"
                        >
                          {row.respondedEnquiries}
                        </button>
                      ) : (
                        <span className="text-slate-300">0</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right border-r border-slate-100 font-mono tabular-nums">
                      {row.unansweredEnquiries > 0 ? (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenDrilldown({
                              metric: 'frt',
                              mode: overallMode,
                              dateKey: overallMode === 'day' ? row.key : undefined,
                              hour: overallMode === 'hour' ? row.hourIndex : undefined,
                              responseStatus: 'unanswered',
                            })
                          }
                          className="text-red-700 font-semibold hover:underline cursor-pointer"
                        >
                          {row.unansweredEnquiries}
                        </button>
                      ) : (
                        <span className="text-slate-300">0</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right border-r border-slate-100 font-mono tabular-nums font-semibold text-blue-700">
                      {row.avgFrtSeconds !== null ? formatAvgRecoverySeconds(row.avgFrtSeconds) : '—'}
                    </td>
                    <td className="px-3 py-2 text-right border-r border-slate-100 font-mono tabular-nums">
                      {row.connectedCalls > 0 ? (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenDrilldown({
                              metric: 'acd',
                              mode: overallMode,
                              dateKey: overallMode === 'day' ? row.key : undefined,
                              hour: overallMode === 'hour' ? row.hourIndex : undefined,
                            })
                          }
                          className="text-emerald-700 font-semibold hover:underline cursor-pointer"
                        >
                          {row.connectedCalls}
                        </button>
                      ) : (
                        <span className="text-slate-300">0</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right border-r border-slate-100 font-mono tabular-nums text-slate-700">
                      {row.connectedCalls > 0 ? formatTotalDuration(row.totalConnectedDurationSeconds) : '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-emerald-700">
                      {row.avgAcdSeconds !== null ? formatAvgRecoverySeconds(row.avgAcdSeconds) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="md:hidden px-3.5 py-1.5 bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500">
        Swipe horizontally · Tap any agent or metric to view call-wise records →
      </div>

      <div className="w-full overflow-x-auto max-h-[600px] overflow-y-auto">
        <table ref={tableRef} className="w-full text-xs border-collapse min-w-[920px]">
          <thead className="bg-slate-100 sticky top-0 z-10 border-b border-slate-300">
            <tr className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
              <th
                onClick={() => toggleSort('agentName')}
                className="px-4 py-3 text-left border-r border-slate-200 cursor-pointer select-none whitespace-nowrap sticky left-0 bg-slate-100 z-20"
              >
                Agent Name {renderSortIcon('agentName')}
              </th>
              <th
                onClick={() => toggleSort('enquiriesHandled')}
                className="px-3 py-3 text-right border-r border-slate-200 cursor-pointer select-none whitespace-nowrap text-blue-800"
              >
                Enquiries Handled {renderSortIcon('enquiriesHandled')}
              </th>
              <th
                onClick={() => toggleSort('unansweredEnquiries')}
                className="px-3 py-3 text-right border-r border-slate-200 cursor-pointer select-none whitespace-nowrap text-red-800"
              >
                Unanswered {renderSortIcon('unansweredEnquiries')}
              </th>
              <th
                onClick={() => toggleSort('avgFrtSeconds')}
                className="px-3 py-3 text-right border-r border-slate-200 cursor-pointer select-none whitespace-nowrap text-blue-800"
              >
                Avg FRT {renderSortIcon('avgFrtSeconds')}
              </th>
              <th
                onClick={() => toggleSort('connectedCalls')}
                className="px-3 py-3 text-right border-r border-slate-200 cursor-pointer select-none whitespace-nowrap text-emerald-800"
              >
                Connected Calls {renderSortIcon('connectedCalls')}
              </th>
              <th
                onClick={() => toggleSort('totalConnectedDurationSeconds')}
                className="px-3 py-3 text-right border-r border-slate-200 cursor-pointer select-none whitespace-nowrap text-slate-700"
              >
                Total Connected Duration {renderSortIcon('totalConnectedDurationSeconds')}
              </th>
              <th
                onClick={() => toggleSort('avgAcdSeconds')}
                className="px-3 py-3 text-right cursor-pointer select-none whitespace-nowrap text-emerald-800"
              >
                Avg ACD {renderSortIcon('avgAcdSeconds')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {sortedRows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                  No agents match the current filter.
                </td>
              </tr>
            ) : (
              sortedRows.map((agent, idx) => (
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
                        onOpenDrilldown({ metric: 'acd', agent: agent.agentName })
                      }
                      className="text-left hover:text-blue-700 hover:underline cursor-pointer"
                    >
                      {agent.agentName}
                    </button>
                    {agent.extension && (
                      <span className="ml-1.5 text-[10px] font-normal text-slate-400">
                        ext. {agent.extension}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right border-r border-slate-100 font-mono tabular-nums font-bold">
                    {agent.enquiriesHandled > 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenDrilldown({
                            metric: 'frt',
                            agent: agent.agentName,
                            responseStatus: 'responded',
                          })
                        }
                        className="text-blue-700 hover:underline cursor-pointer"
                      >
                        {agent.enquiriesHandled.toLocaleString()}
                      </button>
                    ) : (
                      <span className="text-slate-300 font-normal">0</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right border-r border-slate-100 font-mono tabular-nums font-bold">
                    {agent.unansweredEnquiries > 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenDrilldown({
                            metric: 'frt',
                            agent: agent.agentName,
                            responseStatus: 'unanswered',
                          })
                        }
                        className="text-red-700 hover:underline cursor-pointer"
                      >
                        {agent.unansweredEnquiries.toLocaleString()}
                      </button>
                    ) : (
                      <span className="text-slate-300 font-normal">0</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right border-r border-slate-100 font-mono tabular-nums font-semibold">
                    {agent.avgFrtSeconds !== null ? (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenDrilldown({
                            metric: 'frt',
                            agent: agent.agentName,
                            responseStatus: 'responded',
                          })
                        }
                        className="text-blue-700 hover:underline cursor-pointer"
                      >
                        {formatAvgRecoverySeconds(agent.avgFrtSeconds)}
                      </button>
                    ) : (
                      <span className="text-slate-300 font-normal">N/A</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right border-r border-slate-100 font-mono tabular-nums font-bold">
                    {agent.connectedCalls > 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenDrilldown({ metric: 'acd', agent: agent.agentName })
                        }
                        className="text-emerald-700 hover:underline cursor-pointer"
                      >
                        {agent.connectedCalls.toLocaleString()}
                      </button>
                    ) : (
                      <span className="text-slate-300 font-normal">0</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right border-r border-slate-100 font-mono tabular-nums text-slate-700">
                    {agent.connectedCalls > 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenDrilldown({ metric: 'acd', agent: agent.agentName })
                        }
                        className="hover:text-blue-700 hover:underline cursor-pointer"
                      >
                        {formatTotalDuration(agent.totalConnectedDurationSeconds)}
                      </button>
                    ) : (
                      <span className="text-slate-300 font-normal">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold">
                    {agent.avgAcdSeconds !== null ? (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenDrilldown({ metric: 'acd', agent: agent.agentName })
                        }
                        className="text-emerald-700 hover:underline cursor-pointer"
                      >
                        {formatAvgRecoverySeconds(agent.avgAcdSeconds)}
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
                TEAM TOTAL
              </td>
              <td className="px-3 py-3 text-right font-mono tabular-nums text-blue-300 border-r border-slate-700">
                <button
                  type="button"
                  onClick={() => onOpenDrilldown({ metric: 'frt', responseStatus: 'responded' })}
                  className="hover:underline cursor-pointer"
                >
                  {tt.enquiriesHandled.toLocaleString()}
                </button>
              </td>
              <td className="px-3 py-3 text-right font-mono tabular-nums text-red-300 border-r border-slate-700">
                <button
                  type="button"
                  onClick={() => onOpenDrilldown({ metric: 'frt', responseStatus: 'unanswered' })}
                  className="hover:underline cursor-pointer"
                >
                  {tt.unansweredEnquiries.toLocaleString()}
                </button>
              </td>
              <td className="px-3 py-3 text-right font-mono tabular-nums text-blue-300 border-r border-slate-700">
                <button
                  type="button"
                  onClick={() => onOpenDrilldown({ metric: 'frt', responseStatus: 'responded' })}
                  className="hover:underline cursor-pointer"
                >
                  {tt.avgFrtSeconds !== null ? formatAvgRecoverySeconds(tt.avgFrtSeconds) : 'Data Not Available'}
                </button>
              </td>
              <td className="px-3 py-3 text-right font-mono tabular-nums text-emerald-300 border-r border-slate-700">
                <button
                  type="button"
                  onClick={() => onOpenDrilldown({ metric: 'acd' })}
                  className="hover:underline cursor-pointer"
                >
                  {tt.connectedCalls.toLocaleString()}
                </button>
              </td>
              <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-100 border-r border-slate-700">
                {tt.connectedCalls > 0 ? formatTotalDuration(tt.totalConnectedDurationSeconds) : '—'}
              </td>
              <td className="px-3 py-3 text-right font-mono tabular-nums text-emerald-300">
                <button
                  type="button"
                  onClick={() => onOpenDrilldown({ metric: 'acd' })}
                  className="hover:underline cursor-pointer"
                >
                  {tt.avgAcdSeconds !== null ? formatAvgRecoverySeconds(tt.avgAcdSeconds) : 'Data Not Available'}
                </button>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
