import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileSpreadsheet,
  PhoneCall,
  Search,
  X,
} from 'lucide-react';
import type {
  AcdCallRow,
  FilterParams,
  FrtAcdDrilldownResponse,
  FrtEnquiryRow,
} from '../../shared/constants.ts';
import { useReportImage } from '../context/ReportImageContext.tsx';
import {
  apiGetFrtAcdDrilldown,
  triggerFrtAcdDrilldownExport,
} from '../lib/api.ts';
import { createStyledTable } from '../lib/offscreenTableBuilders.ts';
import {
  formatAvgRecoverySeconds,
  formatTotalDuration,
} from '../lib/overviewReportImage.ts';
import TableImageActions from './TableImageActions.tsx';

export interface FrtAcdDrilldownTarget {
  metric: 'frt' | 'acd';
  agent?: string;
  mode?: 'day' | 'hour';
  dateKey?: string;
  hour?: number;
  responseStatus?: 'all' | 'responded' | 'unanswered';
  callDirection?: 'all' | 'incoming' | 'outgoing';
}

interface FrtAcdDrilldownDrawerProps {
  target: FrtAcdDrilldownTarget | null;
  filters: FilterParams;
  activePeriodLabel: string;
  onClose: () => void;
}

export default function FrtAcdDrilldownDrawer({
  target,
  filters,
  activePeriodLabel,
  onClose,
}: FrtAcdDrilldownDrawerProps) {
  const { captureCustomSections } = useReportImage();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<FrtAcdDrilldownResponse | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [searchApplied, setSearchApplied] = useState('');
  const [filterDate, setFilterDate] = useState('');
  const [responseStatus, setResponseStatus] = useState<'all' | 'responded' | 'unanswered'>('all');
  const [callDirection, setCallDirection] = useState<'all' | 'incoming' | 'outgoing'>('all');
  const [sortBy, setSortBy] = useState('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (!target) return;
    setSearchInput('');
    setSearchApplied('');
    setFilterDate(target.dateKey ?? '');
    setResponseStatus(target.responseStatus ?? 'all');
    setCallDirection(target.callDirection ?? 'all');
    setSortBy(target.metric === 'frt' ? 'enquiryReceivedTime' : 'callTimestamp');
    setSortDir('desc');
    setPage(1);
    setError(null);
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const t = setTimeout(() => {
      setSearchApplied(searchInput);
      setPage(1);
    }, 220);
    return () => clearTimeout(t);
  }, [searchInput, target]);

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    apiGetFrtAcdDrilldown(filters, {
      metric: target.metric,
      agent: target.agent,
      mode: target.mode,
      dateKey: filterDate || undefined,
      hour: target.hour,
      responseStatus: target.metric === 'frt' ? responseStatus : undefined,
      callDirection: target.metric === 'acd' ? callDirection : undefined,
      search: searchApplied,
      sortBy,
      sortDir,
      page,
      pageSize: 25,
    })
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load records.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [target, filters, filterDate, responseStatus, callDirection, searchApplied, sortBy, sortDir, page]);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, onClose]);

  if (!target) return null;

  const isFrt = target.metric === 'frt';

  const toggleSort = (col: string) => {
    if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortDir('desc');
    }
    setPage(1);
  };

  const renderSortIcon = (col: string) => {
    if (sortBy !== col) return <ArrowUpDown className="w-3 h-3 text-slate-400 inline ml-1 shrink-0" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-blue-600 inline ml-1 shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-blue-600 inline ml-1 shrink-0" />
    );
  };

  const buildQueryForExport = () => ({
    metric: target.metric,
    agent: target.agent,
    mode: target.mode,
    dateKey: filterDate || undefined,
    hour: target.hour,
    responseStatus: isFrt ? responseStatus : undefined,
    callDirection: !isFrt ? callDirection : undefined,
    search: searchApplied,
    sortBy,
    sortDir,
  });

  const handleCaptureImage = async (action: 'copy' | 'download') => {
    if (!data) return;
    const baseQuery = buildQueryForExport();
    let allFrtRows: FrtEnquiryRow[] = [];
    let allAcdRows: AcdCallRow[] = [];
    let p = 1;
    let totalPages = 1;
    do {
      const res = await apiGetFrtAcdDrilldown(filters, {
        ...baseQuery,
        page: p,
        pageSize: 200,
      });
      if (isFrt) allFrtRows = allFrtRows.concat(res.frtRows);
      else allAcdRows = allAcdRows.concat(res.acdRows);
      totalPages = res.totalPages;
      p += 1;
    } while (p <= totalPages && p <= 50);

    const tableEl = isFrt
      ? createStyledTable(
          [
            { label: 'Customer Number' },
            { label: 'Enquiry Received (IST)' },
            { label: 'First Response (IST)' },
            { label: 'First Response Agent' },
            { label: 'FRT (Min)', align: 'right' },
            { label: 'FRT (Min & Sec)', align: 'right' },
            { label: 'Response Status' },
          ],
          allFrtRows.map((r) => ({
            cells: [
              { text: r.phoneDisplay, bold: true, mono: true },
              { text: r.enquiryReceivedLabel, mono: true, color: '#334155' },
              { text: r.firstResponseLabel ?? '—', mono: true, color: r.firstResponseLabel ? '#334155' : '#94a3b8' },
              { text: r.firstResponseAgent ?? '—', bold: Boolean(r.firstResponseAgent), color: r.firstResponseAgent ? '#1d4ed8' : '#94a3b8' },
              { text: r.frtMinutes !== null ? `${r.frtMinutes.toFixed(2)}` : '—', align: 'right', mono: true, color: r.frtMinutes !== null ? '#0f172a' : '#94a3b8' },
              { text: r.frtSeconds !== null ? formatAvgRecoverySeconds(r.frtSeconds) : 'N/A', align: 'right', bold: r.frtSeconds !== null, mono: true, color: r.frtSeconds !== null ? '#1d4ed8' : '#94a3b8' },
              {
                text:
                  r.responseStatus === 'Unanswered'
                    ? 'UNANSWERED'
                    : r.responseChannel === 'inbound_received'
                    ? 'RESPONDED (INBOUND)'
                    : 'RESPONDED (CALLBACK)',
                bold: true,
                color: r.responseStatus === 'Unanswered' ? '#b91c1c' : '#047857',
              },
            ],
          })),
          undefined,
          1040
        )
      : createStyledTable(
          [
            { label: 'Customer Number' },
            { label: 'Call Date/Time (IST)' },
            { label: 'Agent Name' },
            { label: 'Call Status' },
            { label: 'Actual Duration', align: 'right' },
            { label: 'Seconds', align: 'right' },
          ],
          allAcdRows.map((c) => ({
            cells: [
              { text: c.phoneDisplay, bold: true, mono: true },
              { text: c.callLabel, mono: true, color: '#334155' },
              { text: c.agentName, bold: true, color: '#0f172a' },
              { text: c.callStatus, bold: true, color: c.direction === 'incoming' ? '#1d4ed8' : '#047857' },
              { text: formatAvgRecoverySeconds(c.durationSeconds), align: 'right', bold: true, mono: true, color: '#047857' },
              { text: `${c.durationSeconds}s`, align: 'right', mono: true, color: '#475569' },
            ],
          })),
          undefined,
          900
        );

    const title = data.title;
    await captureCustomSections(
      [
        {
          id: isFrt ? 'frt-drilldown' : 'acd-drilldown',
          title,
          subtitle: `${data.subtitle} · ${isFrt ? allFrtRows.length : allAcdRows.length} row(s)`,
          badgeText: isFrt ? 'FRT DETAILS' : 'ACD DETAILS',
          tableEl,
          minWidth: isFrt ? 1040 : 900,
        },
      ],
      {
        reportTitle: title,
        subtitle: data.subtitle,
        activePeriodLabel: data.activePeriodLabel || activePeriodLabel,
        activeFiltersText:
          target.agent && target.agent !== 'ALL' ? `Agent: ${target.agent} · IST` : 'Asia/Kolkata (IST)',
      },
      action,
      `${target.metric}-${target.agent || 'all'}-details`
    );
  };

  const s = data?.summary;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/55"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={isFrt ? 'FRT First Response Time Details' : 'ACD Average Call Duration Details'}
    >
      <div
        className="w-full max-w-6xl h-[100dvh] bg-white shadow-2xl flex flex-col overflow-hidden border-l border-slate-300"
        onClick={(e) => e.stopPropagation()}
      >
        {/* HEADER */}
        <div className="bg-[#0f2744] px-4 sm:px-5 py-3.5 text-white flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              {isFrt ? (
                <Clock className="w-4 h-4 text-blue-300 shrink-0" />
              ) : (
                <PhoneCall className="w-4 h-4 text-emerald-300 shrink-0" />
              )}
              <h3 className="text-sm sm:text-base font-extrabold tracking-tight truncate">
                {data?.title ?? (isFrt ? 'FRT – First Response Time Details' : 'ACD – Connected Call Duration Details')}
              </h3>
            </div>
            <p className="text-[11px] text-blue-200 mt-0.5 break-words">
              {data?.subtitle ?? `Agent: ${target.agent || 'All Agents'}`}
              {' · '}
              {data?.activePeriodLabel || activePeriodLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center rounded-md text-slate-300 hover:text-white hover:bg-slate-800/80 cursor-pointer shrink-0"
            aria-label="Close drill-down drawer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* SUMMARY STRIP */}
        {s && (
          <div className="px-4 sm:px-5 py-3 bg-slate-50 border-b border-slate-200 grid grid-cols-2 lg:grid-cols-4 gap-2.5 shrink-0">
            {isFrt ? (
              <>
                <div className="bg-white border border-slate-200 rounded-md px-3 py-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Average FRT</div>
                  <div className="text-sm sm:text-base font-mono font-extrabold text-blue-700 mt-0.5">
                    {s.frtAvailable ? formatAvgRecoverySeconds(s.avgFrtSeconds) : 'Data Not Available'}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-md px-3 py-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Eligible Responded</div>
                  <div className="text-sm sm:text-base font-mono font-extrabold text-emerald-700 mt-0.5">
                    {s.eligibleRespondedEnquiries.toLocaleString()}
                    <span className="text-[10px] font-normal text-slate-500 ml-1">
                      ({s.inboundRespondedEnquiries} in / {s.callbackRespondedEnquiries} cb)
                    </span>
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-md px-3 py-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Unanswered (Excluded)</div>
                  <div className="text-sm sm:text-base font-mono font-extrabold text-red-700 mt-0.5">
                    {s.unansweredEnquiries.toLocaleString()}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-md px-3 py-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Total Enquiries</div>
                  <div className="text-sm sm:text-base font-mono font-extrabold text-slate-900 mt-0.5">
                    {s.totalEnquiries.toLocaleString()}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="bg-white border border-slate-200 rounded-md px-3 py-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Average ACD</div>
                  <div className="text-sm sm:text-base font-mono font-extrabold text-emerald-700 mt-0.5">
                    {s.acdAvailable ? formatAvgRecoverySeconds(s.avgAcdSeconds) : 'Data Not Available'}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-md px-3 py-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Connected Calls</div>
                  <div className="text-sm sm:text-base font-mono font-extrabold text-slate-900 mt-0.5">
                    {s.totalConnectedCalls.toLocaleString()}
                    <span className="text-[10px] font-normal text-slate-500 ml-1">
                      ({s.incomingConnectedCalls} in / {s.outgoingConnectedCalls} out)
                    </span>
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-md px-3 py-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Total Connected Duration</div>
                  <div className="text-sm sm:text-base font-mono font-extrabold text-blue-700 mt-0.5">
                    {s.totalConnectedCalls > 0 ? formatTotalDuration(s.totalConnectedDurationSeconds) : 'Data Not Available'}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-md px-3 py-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Non-Connected Excluded</div>
                  <div className="text-sm sm:text-base font-mono font-extrabold text-slate-600 mt-0.5">
                    {s.excludedNonConnectedCalls.toLocaleString()}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* TOOLBAR */}
        <div className="px-4 sm:px-5 py-2.5 bg-white border-b border-slate-200 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search phone or agent…"
                className="w-full h-11 sm:h-8 pl-8 pr-3 text-xs bg-slate-50 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {data && data.availableDates.length > 1 && (
              <select
                value={filterDate}
                onChange={(e) => {
                  setFilterDate(e.target.value);
                  setPage(1);
                }}
                className="h-11 sm:h-8 px-2.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                aria-label="Filter by date"
              >
                <option value="">All Dates</option>
                {data.availableDates.map((d) => (
                  <option key={d.dateKey} value={d.dateKey}>
                    {d.label}
                  </option>
                ))}
              </select>
            )}

            {isFrt ? (
              <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md">
                {(['all', 'responded', 'unanswered'] as const).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => {
                      setResponseStatus(opt);
                      setPage(1);
                    }}
                    className={`min-h-[38px] sm:min-h-[26px] px-2.5 text-[11px] font-semibold rounded cursor-pointer capitalize ${
                      responseStatus === opt
                        ? 'bg-[#0f2744] text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            ) : (
              <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md">
                {(['all', 'incoming', 'outgoing'] as const).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => {
                      setCallDirection(opt);
                      setPage(1);
                    }}
                    className={`min-h-[38px] sm:min-h-[26px] px-2.5 text-[11px] font-semibold rounded cursor-pointer capitalize ${
                      callDirection === opt
                        ? 'bg-[#0f2744] text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <TableImageActions
              label={data?.title ?? (isFrt ? 'FRT Details' : 'ACD Details')}
              variant="light"
              onCustomCapture={handleCaptureImage}
            />
            <button
              type="button"
              onClick={() => triggerFrtAcdDrilldownExport('csv', filters, buildQueryForExport())}
              className="inline-flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[28px] sm:h-7 px-2.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
            >
              <Download className="w-3 h-3" />
              CSV
            </button>
            <button
              type="button"
              onClick={() => triggerFrtAcdDrilldownExport('xlsx', filters, buildQueryForExport())}
              className="inline-flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[28px] sm:h-7 px-2.5 text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100 cursor-pointer"
            >
              <FileSpreadsheet className="w-3 h-3" />
              Excel
            </button>
          </div>
        </div>

        {/* BODY */}
        <div className="flex-1 overflow-auto bg-white">
          {error ? (
            <div className="p-6 text-sm text-red-700 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              {error}
            </div>
          ) : loading && !data ? (
            <div className="p-6 space-y-3">
              <div className="h-10 bg-slate-100 rounded animate-pulse" />
              <div className="h-10 bg-slate-100 rounded animate-pulse" />
              <div className="h-10 bg-slate-100 rounded animate-pulse" />
            </div>
          ) : isFrt ? (
            <>
              <div className="md:hidden px-4 py-1.5 bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500">
                Swipe horizontally to view all FRT details →
              </div>
              <div className="w-full overflow-x-auto">
                <table className="w-full text-xs border-collapse min-w-[920px]">
                  <thead className="bg-slate-100 sticky top-0 z-10 border-b border-slate-300">
                    <tr className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                      <th
                        onClick={() => toggleSort('phone')}
                        className="px-3.5 py-3 text-left border-r border-slate-200 cursor-pointer select-none whitespace-nowrap sticky left-0 bg-slate-100 z-20"
                      >
                        Customer Number {renderSortIcon('phone')}
                      </th>
                      <th
                        onClick={() => toggleSort('enquiryReceivedTime')}
                        className="px-3.5 py-3 text-left border-r border-slate-200 cursor-pointer select-none whitespace-nowrap"
                      >
                        Enquiry Received (IST) {renderSortIcon('enquiryReceivedTime')}
                      </th>
                      <th
                        onClick={() => toggleSort('firstResponseTime')}
                        className="px-3.5 py-3 text-left border-r border-slate-200 cursor-pointer select-none whitespace-nowrap"
                      >
                        First Response (IST) {renderSortIcon('firstResponseTime')}
                      </th>
                      <th
                        onClick={() => toggleSort('agent')}
                        className="px-3.5 py-3 text-left border-r border-slate-200 cursor-pointer select-none whitespace-nowrap"
                      >
                        First Response Agent {renderSortIcon('agent')}
                      </th>
                      <th
                        onClick={() => toggleSort('frtSeconds')}
                        className="px-3.5 py-3 text-right border-r border-slate-200 cursor-pointer select-none whitespace-nowrap"
                      >
                        FRT {renderSortIcon('frtSeconds')}
                      </th>
                      <th
                        onClick={() => toggleSort('status')}
                        className="px-3.5 py-3 text-left cursor-pointer select-none whitespace-nowrap"
                      >
                        Response Status {renderSortIcon('status')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {!data || data.frtRows.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                          {data?.summary.frtUnavailableReason || 'No matching FRT enquiries found.'}
                        </td>
                      </tr>
                    ) : (
                      data.frtRows.map((row, idx) => (
                        <tr key={row.id} className={idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}>
                          <td className="px-3.5 py-2.5 border-r border-slate-100 font-mono font-bold text-slate-900 whitespace-nowrap sticky left-0 bg-inherit z-10">
                            {row.phoneDisplay}
                            {row.missedEventsCount > 1 && (
                              <span className="ml-1.5 text-[10px] font-normal text-slate-400">
                                ({row.missedEventsCount} missed)
                              </span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 border-r border-slate-100 font-mono text-slate-700 whitespace-nowrap">
                            {row.enquiryReceivedLabel}
                            <span className="block text-[10px] font-sans text-slate-500">
                              Missed by: {row.enquiryReceivedAgent}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5 border-r border-slate-100 font-mono text-slate-700 whitespace-nowrap">
                            {row.firstResponseLabel ?? <span className="text-slate-400">—</span>}
                          </td>
                          <td className="px-3.5 py-2.5 border-r border-slate-100 whitespace-nowrap">
                            {row.firstResponseAgent ? (
                              <span className="font-semibold text-blue-700">{row.firstResponseAgent}</span>
                            ) : (
                              <span className="text-slate-400">No response yet</span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 border-r border-slate-100 text-right font-mono tabular-nums whitespace-nowrap">
                            {row.frtSeconds !== null ? (
                              <div>
                                <div className="font-bold text-blue-700">
                                  {formatAvgRecoverySeconds(row.frtSeconds)}
                                </div>
                                <div className="text-[10px] text-slate-500">
                                  {row.frtMinutes?.toFixed(2)} min
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-400">N/A</span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap font-semibold">
                            {row.responseStatus === 'Unanswered' ? (
                              <span className="text-red-700">Unanswered</span>
                            ) : row.responseChannel === 'inbound_received' ? (
                              <span className="text-blue-700">Responded (Inbound)</span>
                            ) : (
                              <span className="text-emerald-700">Responded (Callback)</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <>
              <div className="md:hidden px-4 py-1.5 bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500">
                Swipe horizontally to view all connected call durations →
              </div>
              <div className="w-full overflow-x-auto">
                <table className="w-full text-xs border-collapse min-w-[780px]">
                  <thead className="bg-slate-100 sticky top-0 z-10 border-b border-slate-300">
                    <tr className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                      <th
                        onClick={() => toggleSort('phone')}
                        className="px-3.5 py-3 text-left border-r border-slate-200 cursor-pointer select-none whitespace-nowrap sticky left-0 bg-slate-100 z-20"
                      >
                        Customer Number {renderSortIcon('phone')}
                      </th>
                      <th
                        onClick={() => toggleSort('callTimestamp')}
                        className="px-3.5 py-3 text-left border-r border-slate-200 cursor-pointer select-none whitespace-nowrap"
                      >
                        Call Date/Time (IST) {renderSortIcon('callTimestamp')}
                      </th>
                      <th
                        onClick={() => toggleSort('agent')}
                        className="px-3.5 py-3 text-left border-r border-slate-200 cursor-pointer select-none whitespace-nowrap"
                      >
                        Agent Name {renderSortIcon('agent')}
                      </th>
                      <th
                        onClick={() => toggleSort('status')}
                        className="px-3.5 py-3 text-left border-r border-slate-200 cursor-pointer select-none whitespace-nowrap"
                      >
                        Call Status {renderSortIcon('status')}
                      </th>
                      <th
                        onClick={() => toggleSort('durationSeconds')}
                        className="px-3.5 py-3 text-right cursor-pointer select-none whitespace-nowrap"
                      >
                        Actual Call Duration {renderSortIcon('durationSeconds')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {!data || data.acdRows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                          {data?.summary.acdUnavailableReason || 'No matching connected calls found.'}
                        </td>
                      </tr>
                    ) : (
                      data.acdRows.map((c, idx) => (
                        <tr key={c.id} className={idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}>
                          <td className="px-3.5 py-2.5 border-r border-slate-100 font-mono font-bold text-slate-900 whitespace-nowrap sticky left-0 bg-inherit z-10">
                            {c.phoneDisplay}
                          </td>
                          <td className="px-3.5 py-2.5 border-r border-slate-100 font-mono text-slate-700 whitespace-nowrap">
                            {c.callLabel}
                          </td>
                          <td className="px-3.5 py-2.5 border-r border-slate-100 font-semibold text-slate-900 whitespace-nowrap">
                            {c.agentName}
                            {c.extension && (
                              <span className="ml-1 text-[10px] font-normal text-slate-400">
                                ext. {c.extension}
                              </span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 border-r border-slate-100 whitespace-nowrap font-semibold">
                            <span className={c.direction === 'incoming' ? 'text-blue-700' : 'text-emerald-700'}>
                              {c.callStatus}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                            <span className="font-bold text-emerald-700">
                              {formatAvgRecoverySeconds(c.durationSeconds)}
                            </span>
                            <span className="ml-1.5 text-[10px] text-slate-500">
                              ({c.durationSeconds}s)
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        {/* FOOTER / PAGINATION */}
        <div className="px-4 sm:px-5 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2 text-slate-600">
            {data?.reconciliation.passed && (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            )}
            <span>
              Showing{' '}
              <span className="font-mono font-bold text-slate-900">
                {data ? (isFrt ? data.frtRows.length : data.acdRows.length) : 0}
              </span>{' '}
              of <span className="font-mono font-bold text-slate-900">{data?.total ?? 0}</span>{' '}
              matching records
              {data && data.total !== data.metricTotalCount
                ? ` (unfiltered metric total: ${data.metricTotalCount})`
                : ''}
            </span>
          </div>

          {data && data.totalPages > 1 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 min-h-[38px] sm:min-h-[30px] px-2.5 bg-white border border-slate-300 rounded text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </button>
              <span className="font-mono text-slate-700 px-1.5">
                {page} / {data.totalPages}
              </span>
              <button
                type="button"
                disabled={page >= data.totalPages}
                onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
                className="inline-flex items-center gap-1 min-h-[38px] sm:min-h-[30px] px-2.5 bg-white border border-slate-300 rounded text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
