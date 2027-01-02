import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Search,
  X,
} from 'lucide-react';
import type {
  FilterParams,
  MissedCallCase,
  OverviewDrilldownResponse,
} from '../../shared/constants.ts';
import { useReportImage } from '../context/ReportImageContext.tsx';
import {
  apiGetOverviewDrilldown,
  triggerOverviewDrilldownExport,
  type OverviewDrilldownParams,
} from '../lib/api.ts';
import { createStyledTable } from '../lib/offscreenTableBuilders.ts';
import { formatAvgRecoverySeconds } from '../lib/overviewReportImage.ts';
import TableImageActions from './TableImageActions.tsx';

interface OverviewDrilldownDrawerProps {
  query: OverviewDrilldownParams | null;
  filters: FilterParams;
  activePeriodLabel: string;
  onClose: () => void;
  onInspectCase: (item: MissedCallCase) => void;
}

const PAGE_SIZE = 25;

export default function OverviewDrilldownDrawer({
  query,
  filters,
  activePeriodLabel,
  onClose,
  onInspectCase,
}: OverviewDrilldownDrawerProps) {
  const { captureCustomSections } = useReportImage();
  const [payload, setPayload] = useState<OverviewDrilldownResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [sortCol, setSortCol] = useState('timestamp');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (!query) {
      setPayload(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    setSearch('');
    setSortCol('timestamp');
    setSortDir('desc');
    setPage(1);

    apiGetOverviewDrilldown(filters, query)
      .then((res) => {
        if (!cancelled) setPayload(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load detailed records.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [query, filters]);

  const toggleSort = (col: string) => {
    if (sortCol === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortCol(col);
      setSortDir(col === 'agent' || col === 'phone' ? 'asc' : 'desc');
    }
    setPage(1);
  };

  const renderSortIcon = (col: string) => {
    if (sortCol !== col) return <ArrowUpDown className="w-3 h-3 text-slate-400 inline ml-1" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-blue-600 inline ml-1" />
    ) : (
      <ArrowDown className="w-3 h-3 text-blue-600 inline ml-1" />
    );
  };

  const needle = search.trim().toLowerCase();
  const mult = sortDir === 'asc' ? 1 : -1;

  const filteredLegs = useMemo(() => {
    if (!payload || payload.rowType !== 'call_legs') return [];
    const base = !needle
      ? payload.callLegs
      : payload.callLegs.filter(
          (m) =>
            m.phoneDisplay.toLowerCase().includes(needle) ||
            m.phoneNormalized.includes(needle) ||
            m.agentName.toLowerCase().includes(needle) ||
            m.department.toLowerCase().includes(needle) ||
            m.contactName.toLowerCase().includes(needle) ||
            m.legStatus.toLowerCase().includes(needle)
        );
    return [...base].sort((a, b) => {
      switch (sortCol) {
        case 'phone':
          return a.phoneNormalized.localeCompare(b.phoneNormalized) * mult;
        case 'agent':
          return a.agentName.localeCompare(b.agentName) * mult;
        case 'status':
          return a.legStatus.localeCompare(b.legStatus) * mult;
        case 'department':
          return a.department.localeCompare(b.department) * mult;
        default:
          return (Date.parse(a.timestampIso) - Date.parse(b.timestampIso)) * mult;
      }
    });
  }, [payload, needle, sortCol, mult]);

  const filteredCases = useMemo(() => {
    if (!payload || payload.rowType !== 'cases') return [];
    const base = !needle
      ? payload.cases
      : payload.cases.filter(
          (c) =>
            c.phoneDisplay.toLowerCase().includes(needle) ||
            c.phoneNormalized.includes(needle) ||
            c.leadOwner.toLowerCase().includes(needle) ||
            (c.connectedBy ?? '').toLowerCase().includes(needle) ||
            c.exclusiveBucket.toLowerCase().includes(needle)
        );
    return [...base].sort((a, b) => {
      switch (sortCol) {
        case 'phone':
          return a.phoneNormalized.localeCompare(b.phoneNormalized) * mult;
        case 'missedEvents':
          return ((1 + a.repeatMissedCalls) - (1 + b.repeatMissedCalls)) * mult;
        case 'recoverySeconds':
          return ((a.recoverySeconds ?? 999999) - (b.recoverySeconds ?? 999999)) * mult;
        case 'agent':
          return (a.connectedBy ?? '').localeCompare(b.connectedBy ?? '') * mult;
        default:
          return (Date.parse(a.missedCallIso) - Date.parse(b.missedCallIso)) * mult;
      }
    });
  }, [payload, needle, sortCol, mult]);

  if (!query) return null;

  const handleCaptureImage = async (action: 'copy' | 'download') => {
    if (!payload) return;
    let tableEl: HTMLTableElement;
    let minWidth = 900;
    let count = 0;

    if (payload.rowType === 'call_legs') {
      count = filteredLegs.length;
      minWidth = 940;
      tableEl = createStyledTable(
        [
          { label: 'Date & Time' },
          { label: 'Hour' },
          { label: 'Phone Number' },
          { label: 'Agent' },
          { label: 'Department' },
          { label: 'Status' },
          { label: 'Note' },
        ],
        filteredLegs.map((m) => ({
          cells: [
            { text: `${m.dateIst} · ${m.timeIst}`, mono: true, color: '#334155' },
            { text: m.hourRangeLabel, mono: true, color: '#64748b' },
            { text: m.contactName ? `${m.phoneDisplay} (${m.contactName})` : m.phoneDisplay, bold: true, mono: true, color: '#0f172a' },
            { text: m.extension ? `${m.agentName} (ext. ${m.extension})` : m.agentName, color: '#1e293b' },
            { text: m.department, color: '#475569' },
            { text: m.legStatus, bold: true, color: m.legStatus === 'Missed' ? '#b91c1c' : '#047857' },
            { text: m.note || '—', color: '#475569' },
          ],
        })),
        undefined,
        minWidth
      );
    } else {
      count = filteredCases.length;
      minWidth = 980;
      tableEl = createStyledTable(
        [
          { label: 'Phone Number' },
          { label: 'Missed Events', align: 'right' },
          { label: 'First Missed' },
          { label: 'Connected Time' },
          { label: 'Recovery Duration', align: 'right' },
          { label: 'Lead Owner' },
          { label: 'Connected By' },
          { label: 'Bucket' },
        ],
        filteredCases.map((c) => ({
          cells: [
            { text: c.phoneDisplay, bold: true, mono: true, color: '#0f172a' },
            { text: String(1 + c.repeatMissedCalls), align: 'right', bold: true, mono: true, color: '#b91c1c' },
            { text: `${c.missedCallDate} · ${c.missedCallTime}`, mono: true, color: '#334155' },
            { text: c.connectedDate ? `${c.connectedDate} · ${c.connectedTime}` : '—', mono: true, color: '#334155' },
            { text: formatAvgRecoverySeconds(c.recoverySeconds), align: 'right', bold: true, mono: true, color: '#047857' },
            { text: c.leadOwner, color: '#334155' },
            { text: c.connectedBy ?? '—', bold: Boolean(c.connectedBy), color: c.connectedBy ? '#065f46' : '#94a3b8' },
            { text: c.exclusiveBucket, color: '#475569' },
          ],
        })),
        undefined,
        minWidth
      );
    }

    await captureCustomSections(
      [
        {
          id: 'overview-drilldown',
          title: payload.title,
          subtitle: `${count.toLocaleString()} filtered row(s)${needle ? ` · Search: "${search.trim()}"` : ''}`,
          badgeText: payload.rowType === 'call_legs' ? 'CALL LEGS' : 'CASES',
          tableEl,
          minWidth,
        },
      ],
      {
        reportTitle: payload.title,
        subtitle: payload.subtitle,
        activePeriodLabel,
        activeFiltersText: needle ? `Search: "${search.trim()}"` : 'Asia/Kolkata (IST)',
      },
      action,
      payload.title
    );
  };

  const totalRows = payload?.rowType === 'cases' ? filteredCases.length : filteredLegs.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * PAGE_SIZE;
  const pageLegs = filteredLegs.slice(startIdx, startIdx + PAGE_SIZE);
  const pageCases = filteredCases.slice(startIdx, startIdx + PAGE_SIZE);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/50" onClick={onClose}>
      <div
        className="w-full md:max-w-5xl bg-white h-[100dvh] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-3.5 sm:px-5 py-3 sm:py-4 bg-[#0f2744] text-white flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 sm:gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm font-bold tracking-tight break-words">
              {payload?.title ?? 'Loading Records…'}
            </h3>
            <p className="text-xs text-slate-300 mt-0.5 break-words">
              {payload?.subtitle ?? 'Fetching filtered records…'}
            </p>
            <p className="text-[11px] text-blue-200 mt-1 tabular-nums">
              Reporting Period: {activePeriodLabel}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
            {payload && (
              <TableImageActions
                label={payload.title}
                variant="dark"
                onCustomCapture={handleCaptureImage}
              />
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-[28px] sm:h-7 px-2.5 flex items-center justify-center gap-1 rounded-md text-xs font-semibold text-slate-200 bg-slate-800 border border-slate-600 hover:text-white hover:bg-slate-700 cursor-pointer shrink-0"
              aria-label="Close detail view"
            >
              <X className="w-4 h-4" />
              <span className="sm:hidden">Close</span>
            </button>
          </div>
        </div>

        <div className="px-3.5 sm:px-5 py-3 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5 sm:gap-3 shrink-0">
          <div className="relative w-full sm:flex-1 sm:min-w-[220px] sm:max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search phone, agent, or department…"
              className="w-full h-11 sm:h-8 pl-8 pr-3 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-600 font-mono tabular-nums mr-auto sm:mr-0">
              {totalRows.toLocaleString()} row{totalRows === 1 ? '' : 's'}
            </span>
            <button
              type="button"
              onClick={() => triggerOverviewDrilldownExport('csv', filters, query)}
              className="inline-flex items-center justify-center gap-1 h-11 sm:h-8 px-3 sm:px-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
            <button
              type="button"
              onClick={() => triggerOverviewDrilldownExport('xlsx', filters, query)}
              className="inline-flex items-center justify-center gap-1 h-11 sm:h-8 px-3 sm:px-2.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto">
          {loading ? (
            <div className="p-10 text-center text-xs text-slate-500">Loading call records…</div>
          ) : error ? (
            <div className="m-5 p-4 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {error}
            </div>
          ) : totalRows === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              No matching records found for the selected filter.
            </div>
          ) : payload?.rowType === 'call_legs' ? (
            <table className="w-full text-xs border-collapse min-w-[780px]">
              <thead className="bg-slate-100 sticky top-0 z-10 border-b border-slate-300">
                <tr className="text-left text-[11px] font-bold uppercase tracking-wider text-slate-700">
                  <th
                    className="px-3 py-2.5 cursor-pointer select-none whitespace-nowrap"
                    onClick={() => toggleSort('timestamp')}
                  >
                    Date & Time {renderSortIcon('timestamp')}
                  </th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Hour</th>
                  <th
                    className="px-3 py-2.5 cursor-pointer select-none whitespace-nowrap"
                    onClick={() => toggleSort('phone')}
                  >
                    Phone Number {renderSortIcon('phone')}
                  </th>
                  <th
                    className="px-3 py-2.5 cursor-pointer select-none whitespace-nowrap"
                    onClick={() => toggleSort('agent')}
                  >
                    Agent {renderSortIcon('agent')}
                  </th>
                  <th
                    className="px-3 py-2.5 cursor-pointer select-none whitespace-nowrap"
                    onClick={() => toggleSort('department')}
                  >
                    Department {renderSortIcon('department')}
                  </th>
                  <th
                    className="px-3 py-2.5 cursor-pointer select-none whitespace-nowrap"
                    onClick={() => toggleSort('status')}
                  >
                    Status {renderSortIcon('status')}
                  </th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {pageLegs.map((m) => (
                  <tr key={m.uid} className="hover:bg-slate-50">
                    <td className="px-3 py-2 whitespace-nowrap font-mono tabular-nums text-slate-700">
                      {m.dateIst} · {m.timeIst}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono tabular-nums text-slate-500">
                      {m.hourRangeLabel}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono font-medium text-slate-900">
                      {m.phoneDisplay}
                      {m.contactName ? (
                        <div className="text-[10px] font-sans font-normal text-slate-500">
                          {m.contactName}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-slate-800">
                      {m.agentName}
                      {m.extension ? (
                        <span className="ml-1 text-[10px] text-slate-400">ext. {m.extension}</span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-slate-600">{m.department}</td>
                    <td
                      className={`px-3 py-2 whitespace-nowrap font-semibold ${
                        m.legStatus === 'Missed' ? 'text-red-700' : 'text-emerald-700'
                      }`}
                    >
                      {m.legStatus}
                    </td>
                    <td className="px-3 py-2 text-slate-500 max-w-[180px] truncate">{m.note || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-xs border-collapse min-w-[820px]">
              <thead className="bg-slate-100 sticky top-0 z-10 border-b border-slate-300">
                <tr className="text-left text-[11px] font-bold uppercase tracking-wider text-slate-700">
                  <th
                    className="px-3 py-2.5 cursor-pointer select-none whitespace-nowrap"
                    onClick={() => toggleSort('phone')}
                  >
                    Phone Number {renderSortIcon('phone')}
                  </th>
                  <th
                    className="px-3 py-2.5 text-right cursor-pointer select-none whitespace-nowrap"
                    onClick={() => toggleSort('missedEvents')}
                  >
                    Missed Events {renderSortIcon('missedEvents')}
                  </th>
                  <th
                    className="px-3 py-2.5 cursor-pointer select-none whitespace-nowrap"
                    onClick={() => toggleSort('timestamp')}
                  >
                    First Missed {renderSortIcon('timestamp')}
                  </th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Connected Time</th>
                  <th
                    className="px-3 py-2.5 text-right cursor-pointer select-none whitespace-nowrap"
                    onClick={() => toggleSort('recoverySeconds')}
                  >
                    Recovery Duration {renderSortIcon('recoverySeconds')}
                  </th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Lead Owner</th>
                  <th
                    className="px-3 py-2.5 cursor-pointer select-none whitespace-nowrap"
                    onClick={() => toggleSort('agent')}
                  >
                    Connected By {renderSortIcon('agent')}
                  </th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Bucket</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {pageCases.map((c) => (
                  <tr
                    key={c.caseKey}
                    onClick={() => onInspectCase(c)}
                    className="hover:bg-blue-50/50 cursor-pointer"
                  >
                    <td className="px-3 py-2 whitespace-nowrap font-mono font-medium text-blue-700 hover:underline">
                      {c.phoneDisplay}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-right font-mono font-semibold text-red-700 tabular-nums">
                      {1 + c.repeatMissedCalls}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono tabular-nums text-slate-700">
                      {c.missedCallDate} · {c.missedCallTime}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono tabular-nums text-slate-700">
                      {c.connectedDate ? `${c.connectedDate} · ${c.connectedTime}` : '—'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-right font-mono font-semibold text-emerald-700 tabular-nums">
                      {formatAvgRecoverySeconds(c.recoverySeconds)}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-slate-700">{c.leadOwner}</td>
                    <td className="px-3 py-2 whitespace-nowrap font-semibold text-emerald-800">
                      {c.connectedBy ?? '—'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-slate-600">{c.exclusiveBucket}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {totalRows > PAGE_SIZE && (
          <div className="px-3.5 sm:px-5 py-2.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 shrink-0">
            <span className="tabular-nums">
              Showing {startIdx + 1}–{Math.min(startIdx + PAGE_SIZE, totalRows)} of{' '}
              {totalRows.toLocaleString()}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-[28px] sm:h-7 px-3 sm:px-2 border border-slate-300 rounded bg-white disabled:opacity-40 hover:bg-slate-100 cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </button>
              <span className="px-2 font-mono tabular-nums whitespace-nowrap">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-[28px] sm:h-7 px-3 sm:px-2 border border-slate-300 rounded bg-white disabled:opacity-40 hover:bg-slate-100 cursor-pointer disabled:cursor-not-allowed"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
