import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  APPROVED_AGENTS,
  type AgentDrilldownMetric,
  type AgentDrilldownResponse,
  type FilterParams,
} from '../../shared/constants.ts';
import { useReportImage } from '../context/ReportImageContext.tsx';
import {
  apiGetAgentDrilldown,
  triggerAgentDrilldownExport,
  type AgentDrilldownQueryParams,
} from '../lib/api.ts';
import { createStyledTable } from '../lib/offscreenTableBuilders.ts';
import { formatAvgRecoverySeconds } from '../lib/overviewReportImage.ts';
import type { TableCaptureSection } from '../lib/tableImageExport.ts';
import TableImageActions from './TableImageActions.tsx';

export interface DrilldownNavTarget {
  metric: AgentDrilldownMetric;
  agent?: string;
  mode?: 'day' | 'hour';
  dateKey?: string;
  hour?: number;
}

interface AgentDrilldownDrawerProps {
  stack: DrilldownNavTarget[];
  filters: FilterParams;
  activePeriodLabel: string;
  onNavigate: (next: DrilldownNavTarget) => void;
  onBack: () => void;
  onClose: () => void;
}

export default function AgentDrilldownDrawer({
  stack,
  filters,
  activePeriodLabel,
  onNavigate,
  onBack,
  onClose,
}: AgentDrilldownDrawerProps) {
  const { captureCustomSections } = useReportImage();
  const current = stack.length > 0 ? stack[stack.length - 1] : null;

  const [payload, setPayload] = useState<AgentDrilldownResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Server-side refinement controls
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [filterDate, setFilterDate] = useState('');
  const [filterAgent, setFilterAgent] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('all');
  const [sortBy, setSortBy] = useState('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Reset refinement controls whenever the active drill-down target changes
  const currentKey = current
    ? `${current.metric}|${current.agent ?? ''}|${current.mode ?? 'day'}|${current.dateKey ?? ''}|${current.hour ?? ''}`
    : '';

  useEffect(() => {
    setSearchInput('');
    setDebouncedSearch('');
    setFilterDate('');
    setFilterAgent('ALL');
    setFilterStatus('all');
    setSortBy('');
    setSortDir('desc');
    setPage(1);
  }, [currentKey]);

  // Debounce search input so server requests remain snappy
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Close on Escape key
  useEffect(() => {
    if (!current) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [current, onClose]);

  const queryParams: AgentDrilldownQueryParams | null = current
    ? {
        metric: current.metric,
        agent: current.agent,
        mode: current.mode ?? 'day',
        dateKey: current.dateKey,
        hour: current.hour,
        search: debouncedSearch || undefined,
        filterDate: filterDate || undefined,
        filterAgent: filterAgent !== 'ALL' ? filterAgent : undefined,
        filterStatus: filterStatus !== 'all' ? filterStatus : undefined,
        sortBy: sortBy || undefined,
        sortDir,
        page,
        pageSize,
      }
    : null;

  useEffect(() => {
    if (!queryParams) {
      setPayload(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    apiGetAgentDrilldown(filters, queryParams)
      .then((res) => {
        if (!cancelled) setPayload(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load drill-down records.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    currentKey,
    filters.startDate,
    filters.endDate,
    filters.startTime,
    filters.endTime,
    debouncedSearch,
    filterDate,
    filterAgent,
    filterStatus,
    sortBy,
    sortDir,
    page,
    pageSize,
  ]);

  if (!current || !queryParams) return null;

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir(col === 'phone' || col === 'agent' || col === 'agentName' ? 'asc' : 'desc');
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

  const handleMetricSwitch = (metric: AgentDrilldownMetric, agentOverride?: string) => {
    onNavigate({
      metric,
      agent: agentOverride ?? current.agent,
      mode: current.mode,
      dateKey: current.dateKey,
      hour: current.hour,
    });
  };

  const handleResetDrawerFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setFilterDate('');
    setFilterAgent('ALL');
    setFilterStatus('all');
    setSortBy('');
    setSortDir('desc');
    setPage(1);
  };

  const isUnassignedView =
    current.metric === 'unassigned_records' || current.agent === 'Unassigned';

  const handleCaptureImage = async (action: 'copy' | 'download') => {
    if (!payload) return;
    const baseQuery: AgentDrilldownQueryParams = {
      ...queryParams,
      pageSize: 200,
    };

    const allAgents = new Map<string, AgentDrilldownResponse['agents'][number]>();
    const allCustomers = new Map<string, AgentDrilldownResponse['customers'][number]>();
    const allEvents = new Map<string, AgentDrilldownResponse['events'][number]>();

    let currentPage = 1;
    let totalPages = 1;
    let latest: AgentDrilldownResponse = payload;

    do {
      const res = await apiGetAgentDrilldown(filters, { ...baseQuery, page: currentPage });
      latest = res;
      if (res.rowType === 'agents') {
        for (const a of res.agents) allAgents.set(a.agentName, a);
      } else if (res.rowType === 'customers') {
        for (const c of res.customers) allCustomers.set(c.phoneNormalized, c);
      } else {
        for (const e of res.events) allEvents.set(e.id, e);
      }
      totalPages = Math.max(1, res.totalPages);
      currentPage += 1;
    } while (currentPage <= totalPages && currentPage <= 100);

    let tableEl: HTMLTableElement;
    let minWidth = 1040;
    let exportedCount = 0;

    if (latest.rowType === 'agents') {
      const rows = Array.from(allAgents.values());
      exportedCount = rows.length;
      minWidth = 1020;
      tableEl = createStyledTable(
        [
          { label: 'Agent Name' },
          { label: 'Call Events', align: 'right' },
          { label: 'Unique Customers', align: 'right' },
          { label: 'Missed Events', align: 'right', color: '#991b1b' },
          { label: 'Unique Missed', align: 'right', color: '#991b1b' },
          { label: 'Recovered', align: 'right', color: '#065f46' },
          { label: 'Lost', align: 'right', color: '#991b1b' },
          { label: 'Received', align: 'right', color: '#1e40af' },
          { label: 'Avg Time', align: 'right', color: '#065f46' },
        ],
        rows.map((a, idx) => ({
          bg: a.isUnassignedRow ? '#fff7ed' : idx % 2 === 1 ? '#f8fafc' : '#ffffff',
          cells: [
            { text: a.extension ? `${a.agentName} (ext. ${a.extension})` : a.agentName, bold: true, color: a.isUnassignedRow ? '#9a3412' : '#0f172a' },
            { text: a.totalCallEvents.toLocaleString(), align: 'right', mono: true },
            { text: a.totalUniqueCustomers.toLocaleString(), align: 'right', mono: true },
            { text: a.eventWiseMissedCalls.toLocaleString(), align: 'right', bold: true, mono: true, color: '#b91c1c' },
            { text: a.actualUniqueMissedCustomers.toLocaleString(), align: 'right', bold: true, mono: true, color: '#b91c1c' },
            { text: a.recoveredUniqueCustomers.toLocaleString(), align: 'right', bold: true, mono: true, color: '#047857' },
            { text: a.lostUniqueCustomers.toLocaleString(), align: 'right', bold: true, mono: true, color: '#b91c1c' },
            { text: a.receivedCalls.toLocaleString(), align: 'right', mono: true, color: '#1d4ed8' },
            { text: a.avgRecoverySeconds !== null ? formatAvgRecoverySeconds(a.avgRecoverySeconds) : 'N/A', align: 'right', bold: a.avgRecoverySeconds !== null, mono: true, color: a.avgRecoverySeconds !== null ? '#047857' : '#94a3b8' },
          ],
        })),
        undefined,
        minWidth
      );
    } else if (latest.rowType === 'customers') {
      const rows = Array.from(allCustomers.values());
      exportedCount = rows.length;
      minWidth = 1280;
      tableEl = createStyledTable(
        [
          { label: 'Customer Phone Number' },
          { label: 'Customer Name' },
          { label: 'Call Date' },
          { label: 'Call Time' },
          { label: 'Missed Call Events', align: 'right' },
          { label: 'Missed Call Agent' },
          { label: 'Receiving Agent', color: '#1e40af' },
          { label: 'Recovery Agent', color: '#065f46' },
          { label: 'Receiving Call Date/Time' },
          { label: 'Recovery Date/Time' },
          { label: 'Recovery Status' },
          { label: 'Recovery Time', align: 'right' },
        ],
        rows.map((c) => ({
          cells: [
            { text: c.phoneDisplay, bold: true, mono: true, color: '#0f172a' },
            { text: c.contactName || '—', color: '#334155' },
            { text: c.callDate, mono: true, color: '#334155' },
            { text: c.callTime, mono: true, color: '#334155' },
            { text: String(c.missedEventsCount), align: 'right', bold: true, mono: true, color: '#b91c1c' },
            { text: c.missedCallAgent, bold: true, color: '#0f172a' },
            { text: c.receivingAgent ?? '—', color: c.receivingAgent ? '#1e40af' : '#94a3b8' },
            { text: c.recoveryAgent ?? '—', color: c.recoveryAgent ? '#065f46' : '#94a3b8' },
            { text: c.receivingCallLabel ?? '—', mono: true, color: '#475569' },
            { text: c.recoveryCallLabel ?? '—', mono: true, color: '#475569' },
            {
              text: c.recoveryStatus,
              bold: true,
              color: c.recoveryStatus === 'Recovered' ? '#047857' : c.recoveryStatus === 'Lost' ? '#b91c1c' : '#64748b',
            },
            { text: formatAvgRecoverySeconds(c.recoverySeconds), align: 'right', bold: true, mono: true, color: '#047857' },
          ],
        })),
        undefined,
        minWidth
      );
    } else if (isUnassignedView) {
      const rows = Array.from(allEvents.values());
      exportedCount = rows.length;
      minWidth = 1120;
      tableEl = createStyledTable(
        [
          { label: 'Customer Number' },
          { label: 'Original Agent Name' },
          { label: 'Reason' },
          { label: 'Call Date & Time' },
          { label: 'Missed Call Agent' },
          { label: 'Receiving Agent', color: '#1e40af' },
          { label: 'Recovery Agent', color: '#065f46' },
          { label: 'Call Status' },
          { label: 'Import Batch ID' },
        ],
        rows.map((e) => ({
          cells: [
            { text: e.contactName ? `${e.phoneDisplay} (${e.contactName})` : e.phoneDisplay, bold: true, mono: true, color: '#0f172a' },
            { text: e.originalAgentName, color: '#1e293b' },
            { text: e.unassignedReason ?? 'Agent Name Missing', bold: true, color: e.unassignedReason === 'Unmapped Agent' ? '#9a3412' : '#92400e' },
            { text: `${e.callDate} · ${e.callTime}`, mono: true, color: '#334155' },
            { text: e.missedCallAgent, color: '#1e293b' },
            { text: e.receivingAgent ?? '—', color: e.receivingAgent ? '#1e40af' : '#94a3b8' },
            { text: e.recoveryAgent ?? '—', color: e.recoveryAgent ? '#065f46' : '#94a3b8' },
            {
              text: e.callStatus,
              bold: true,
              color: e.callStatus === 'Missed' ? '#b91c1c' : e.callStatus === 'Received' || e.callStatus === 'Connected' ? '#047857' : '#475569',
            },
            { text: e.importBatchId, mono: true, color: '#475569' },
          ],
        })),
        undefined,
        minWidth
      );
    } else {
      const rows = Array.from(allEvents.values());
      exportedCount = rows.length;
      minWidth = 1280;
      tableEl = createStyledTable(
        [
          { label: 'Customer Phone Number' },
          { label: 'Customer Name' },
          { label: 'Call Date' },
          { label: 'Call Time' },
          { label: 'Direction' },
          { label: 'Call Status' },
          { label: 'Agent' },
          { label: 'Missed Call Agent' },
          { label: 'Receiving Agent', color: '#1e40af' },
          { label: 'Recovery Agent', color: '#065f46' },
          { label: 'Recovery Status' },
          { label: 'Recovery Time', align: 'right' },
          { label: 'Batch ID' },
        ],
        rows.map((e) => ({
          cells: [
            { text: e.phoneDisplay, bold: true, mono: true, color: '#0f172a' },
            { text: e.contactName || '—', color: '#334155' },
            { text: e.callDate, mono: true, color: '#334155' },
            { text: e.callTime, mono: true, color: '#334155' },
            { text: e.direction, color: '#475569' },
            {
              text: e.callStatus,
              bold: true,
              color: e.callStatus === 'Missed' ? '#b91c1c' : e.callStatus === 'Received' || e.callStatus === 'Connected' ? '#047857' : '#475569',
            },
            { text: e.agentName, bold: true, color: '#0f172a' },
            { text: e.missedCallAgent, color: '#1e293b' },
            { text: e.receivingAgent ?? '—', color: e.receivingAgent ? '#1e40af' : '#94a3b8' },
            { text: e.recoveryAgent ?? '—', color: e.recoveryAgent ? '#065f46' : '#94a3b8' },
            {
              text: e.recoveryStatus,
              bold: true,
              color: e.recoveryStatus === 'Recovered' ? '#047857' : e.recoveryStatus === 'Lost' ? '#b91c1c' : '#94a3b8',
            },
            { text: formatAvgRecoverySeconds(e.recoverySeconds), align: 'right', bold: true, mono: true, color: '#047857' },
            { text: e.importBatchId, mono: true, color: '#64748b' },
          ],
        })),
        undefined,
        minWidth
      );
    }

    const s = latest.summary;
    const summaryText =
      s &&
      current.metric !== 'agent_directory' &&
      current.metric !== 'overall_incoming' &&
      current.metric !== 'overall_missed' &&
      current.metric !== 'overall_recovery_time'
        ? `Unique Cust: ${s.totalUniqueCustomers} · Events: ${s.totalCallEvents} · Missed Evt: ${s.eventWiseMissedCalls} · Unique Missed: ${s.actualUniqueMissedCustomers} · Recovered: ${s.recoveredUniqueCustomers} · Lost: ${s.lostUniqueCustomers} · Received: ${s.receivedCalls} · Rec %: ${s.recoveryPercentage === null ? 'N/A' : `${s.recoveryPercentage.toFixed(1)}%`} · Avg Time: ${formatAvgRecoverySeconds(s.avgRecoverySeconds)}`
        : latest.subtitle;

    const activeFilterBits: string[] = [];
    if (debouncedSearch) activeFilterBits.push(`Search: "${debouncedSearch}"`);
    if (filterDate) activeFilterBits.push(`Date: ${filterDate}`);
    if (filterAgent !== 'ALL') activeFilterBits.push(`Agent: ${filterAgent}`);
    if (filterStatus !== 'all') activeFilterBits.push(`Status: ${filterStatus}`);

    const section: TableCaptureSection = {
      id: 'agent-drilldown',
      title: latest.title,
      subtitle: `${exportedCount.toLocaleString()} row(s) · ${summaryText}`,
      badgeText: (current.mode ?? 'day') === 'hour' ? 'OVERALL HOUR' : 'OVERALL DAY',
      tableEl,
      minWidth,
    };

    await captureCustomSections(
      [section],
      {
        reportTitle: latest.title,
        subtitle: latest.subtitle,
        activePeriodLabel: latest.activePeriodLabel ?? activePeriodLabel,
        activeFiltersText: activeFilterBits.length > 0 ? activeFilterBits.join(' · ') : 'Asia/Kolkata (IST)',
      },
      action,
      latest.title
    );
  };

  const showSummaryCards =
    payload &&
    current.metric !== 'agent_directory' &&
    current.metric !== 'overall_incoming' &&
    current.metric !== 'overall_missed' &&
    current.metric !== 'overall_recovery_time';

  const summary = payload?.summary;

  const summaryCards: {
    label: string;
    value: string;
    metric: AgentDrilldownMetric;
    tone: string;
  }[] = summary
    ? [
        {
          label: 'Total Unique Customers',
          value: summary.totalUniqueCustomers.toLocaleString(),
          metric: 'unique_customers',
          tone: 'text-slate-900',
        },
        {
          label: 'Total Call Events',
          value: summary.totalCallEvents.toLocaleString(),
          metric: 'all_call_events',
          tone: 'text-slate-900',
        },
        {
          label: 'Event-wise Missed Calls',
          value: summary.eventWiseMissedCalls.toLocaleString(),
          metric: 'missed_events',
          tone: 'text-red-700',
        },
        {
          label: 'Actual Unique Missed',
          value: summary.actualUniqueMissedCustomers.toLocaleString(),
          metric: 'unique_missed_customers',
          tone: 'text-red-700',
        },
        {
          label: 'Recovered Unique',
          value: summary.recoveredUniqueCustomers.toLocaleString(),
          metric: 'recovered_customers',
          tone: 'text-emerald-700',
        },
        {
          label: 'Lost Unique Customers',
          value: summary.lostUniqueCustomers.toLocaleString(),
          metric: 'lost_customers',
          tone: 'text-red-700',
        },
        {
          label: 'Received Calls',
          value: summary.receivedCalls.toLocaleString(),
          metric: 'received_calls',
          tone: 'text-blue-700',
        },
        {
          label: 'Recovery Percentage',
          value: summary.recoveryPercentage === null ? 'N/A' : `${summary.recoveryPercentage.toFixed(1)}%`,
          metric: 'recovered_customers',
          tone: 'text-emerald-700',
        },
        {
          label: 'Avg Recovery Time',
          value: formatAvgRecoverySeconds(summary.avgRecoverySeconds),
          metric: 'recovery_time',
          tone: 'text-emerald-700',
        },
      ]
    : [];

  const hasActiveRefinements =
    Boolean(debouncedSearch) ||
    Boolean(filterDate) ||
    filterAgent !== 'ALL' ||
    filterStatus !== 'all';

  const startRow = payload && payload.total > 0 ? (payload.page - 1) * payload.pageSize + 1 : 0;
  const endRow = payload ? Math.min(payload.page * payload.pageSize, payload.total) : 0;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/55" onClick={onClose}>
      <div
        className="w-full md:max-w-[1260px] bg-white h-[100dvh] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* TOP HEADER */}
        <div className="px-3.5 sm:px-5 py-3 sm:py-4 bg-[#0f2744] text-white flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 sm:gap-4 shrink-0">
          <div className="min-w-0 flex items-start gap-2.5 sm:gap-3">
            {stack.length > 1 && (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[32px] sm:h-8 px-3 sm:px-2.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-md text-white cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
            )}
            <div className="min-w-0">
              <h3 className="text-sm font-bold tracking-tight break-words">
                {payload?.title ?? 'Loading Drill-Down…'}
              </h3>
              <p className="text-xs text-slate-300 mt-0.5 break-words">
                {payload?.subtitle ?? 'Fetching actual records from Neon PostgreSQL…'}
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-[11px] text-blue-200 tabular-nums">
                <span>Period: {payload?.activePeriodLabel ?? activePeriodLabel}</span>
                <span>Mode: {(current.mode ?? 'day') === 'hour' ? 'OVERALL HOUR' : 'OVERALL DAY'}</span>
                {payload && (
                  <span
                    className={`inline-flex items-center gap-1 font-semibold ${
                      payload.reconciliation.passed ? 'text-emerald-300' : 'text-red-300'
                    }`}
                  >
                    {payload.reconciliation.passed ? (
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                    )}
                    Count Reconciled: {payload.reconciliation.actualMetricCount.toLocaleString()} /{' '}
                    {payload.reconciliation.expectedMetricCount.toLocaleString()}
                  </span>
                )}
              </div>
            </div>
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
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[28px] sm:h-7 px-3 sm:px-2.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-md text-white cursor-pointer shrink-0"
              aria-label="Close drill-down view"
            >
              <X className="w-4 h-4" />
              Close
            </button>
          </div>
        </div>

        {/* AGENT SUMMARY CARDS (ALL 9 REQUIRED METRICS, EACH CLICKABLE) */}
        {showSummaryCards && summary && (
          <div className="px-3.5 sm:px-5 py-3 bg-slate-50 border-b border-slate-200 shrink-0 max-h-[36vh] sm:max-h-none overflow-y-auto">
            <div className="grid grid-cols-1 min-[360px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-9 gap-2">
              {summaryCards.map((card) => {
                const isActive =
                  current.metric === card.metric ||
                  (card.label === 'Total Call Events' && current.metric === 'unassigned_records');
                return (
                  <button
                    key={card.label}
                    type="button"
                    onClick={() => handleMetricSwitch(card.metric)}
                    className={`text-left px-2.5 py-2 min-h-[44px] rounded-md border transition-colors cursor-pointer min-w-0 ${
                      isActive
                        ? 'bg-blue-50 border-blue-500 ring-1 ring-blue-500'
                        : 'bg-white border-slate-200 hover:border-blue-400 hover:bg-blue-50/40'
                    }`}
                  >
                    <div className="text-[10px] font-semibold text-slate-500 leading-snug break-words">
                      {card.label}
                    </div>
                    <div className={`text-sm font-mono font-bold tabular-nums mt-0.5 ${card.tone}`}>
                      {card.value}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* UNASSIGNED BREAKDOWN: MISSING VS UNMAPPED */}
            {isUnassignedView && payload?.unassignedBreakdown && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setFilterStatus(filterStatus === 'missing' ? 'all' : 'missing');
                    setPage(1);
                  }}
                  className={`inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-0 px-3 sm:px-2.5 py-1 rounded border font-semibold cursor-pointer ${
                    filterStatus === 'missing'
                      ? 'bg-amber-600 text-white border-amber-700'
                      : 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
                  }`}
                >
                  Agent Name Missing:
                  <span className="font-mono tabular-nums">
                    {payload.unassignedBreakdown.missingAgentEvents.toLocaleString()}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFilterStatus(filterStatus === 'unmapped' ? 'all' : 'unmapped');
                    setPage(1);
                  }}
                  className={`inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-0 px-3 sm:px-2.5 py-1 rounded border font-semibold cursor-pointer ${
                    filterStatus === 'unmapped'
                      ? 'bg-orange-600 text-white border-orange-700'
                      : 'bg-orange-50 text-orange-900 border-orange-200 hover:bg-orange-100'
                  }`}
                >
                  Unmapped Agent:
                  <span className="font-mono tabular-nums">
                    {payload.unassignedBreakdown.unmappedAgentEvents.toLocaleString()}
                  </span>
                </button>
                {payload.unassignedBreakdown.unmappedNames.length > 0 && (
                  <span className="text-slate-600 truncate max-w-2xl">
                    Raw labels:{' '}
                    {payload.unassignedBreakdown.unmappedNames
                      .slice(0, 6)
                      .map((n) => `${n.name} (${n.count})`)
                      .join(', ')}
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {/* FILTER & EXPORT TOOLBAR */}
        <div className="px-3.5 sm:px-5 py-2.5 border-b border-slate-200 bg-white grid grid-cols-1 min-[400px]:grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
          <div className="relative col-span-full sm:flex-1 sm:min-w-[200px] sm:max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search phone number, name, agent…"
              className="w-full h-11 sm:h-8 pl-8 pr-3 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {current.metric !== 'agent_directory' && (
            <>
              <select
                value={filterDate}
                onChange={(e) => {
                  setFilterDate(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by date"
                className="w-full sm:w-auto h-11 sm:h-8 px-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">All Dates</option>
                {(payload?.availableDates ?? []).map((d) => (
                  <option key={d.dateKey} value={d.dateKey}>
                    {d.label}
                  </option>
                ))}
              </select>

              <select
                value={filterAgent}
                onChange={(e) => {
                  setFilterAgent(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by agent"
                className="w-full sm:w-auto h-11 sm:h-8 px-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="ALL">All Agents</option>
                {APPROVED_AGENTS.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
                <option value="Unassigned">Unassigned</option>
              </select>

              <select
                value={filterStatus}
                onChange={(e) => {
                  setFilterStatus(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by call status"
                className="w-full sm:w-auto h-11 sm:h-8 px-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="all">All Statuses</option>
                <option value="missed">Missed</option>
                <option value="received">Received</option>
                <option value="connected">Connected</option>
                <option value="unsuccessful">Unsuccessful</option>
                <option value="recovered">Recovered</option>
                <option value="lost">Lost</option>
                {isUnassignedView && (
                  <>
                    <option value="missing">Agent Name Missing</option>
                    <option value="unmapped">Unmapped Agent</option>
                  </>
                )}
              </select>
            </>
          )}

          {hasActiveRefinements && (
            <button
              type="button"
              onClick={handleResetDrawerFilters}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1 h-11 sm:h-8 px-2.5 text-xs font-medium text-slate-600 bg-slate-100 border border-slate-300 rounded-md hover:bg-slate-200 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Clear
            </button>
          )}

          <div className="col-span-full sm:ml-auto flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-600 font-mono tabular-nums whitespace-nowrap mr-auto sm:mr-0">
              {payload ? `${payload.total.toLocaleString()} row${payload.total === 1 ? '' : 's'}` : '—'}
            </span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              aria-label="Rows per page"
              className="h-11 sm:h-8 px-2 text-xs bg-white border border-slate-300 rounded-md font-mono"
            >
              <option value={25}>25 / pg</option>
              <option value={50}>50 / pg</option>
              <option value={100}>100 / pg</option>
            </select>
            <button
              type="button"
              onClick={() => triggerAgentDrilldownExport('csv', filters, queryParams)}
              className="inline-flex items-center justify-center gap-1 h-11 sm:h-8 px-3 sm:px-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
            <button
              type="button"
              onClick={() => triggerAgentDrilldownExport('xlsx', filters, queryParams)}
              className="inline-flex items-center justify-center gap-1 h-11 sm:h-8 px-3 sm:px-2.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel
            </button>
          </div>
        </div>

        {/* DATA TABLE AREA */}
        <div className="flex-1 overflow-auto min-w-0">
          {loading && !payload ? (
            <div className="p-10 text-center text-xs text-slate-500">Loading records from Neon PostgreSQL…</div>
          ) : error ? (
            <div className="m-5 p-4 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {error}
            </div>
          ) : payload && payload.total === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              No matching records found for the selected filter criteria.
            </div>
          ) : payload?.rowType === 'agents' ? (
            <table className="w-full text-xs border-collapse min-w-[1000px]">
              <thead className="bg-slate-100 sticky top-0 z-10 border-b border-slate-300">
                <tr className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                  <th
                    onClick={() => toggleSort('agentName')}
                    className="px-3 py-2.5 text-left cursor-pointer select-none whitespace-nowrap"
                  >
                    Agent Name {renderSortIcon('agentName')}
                  </th>
                  <th
                    onClick={() => toggleSort('totalCallEvents')}
                    className="px-3 py-2.5 text-right cursor-pointer select-none whitespace-nowrap"
                  >
                    Call Events {renderSortIcon('totalCallEvents')}
                  </th>
                  <th
                    onClick={() => toggleSort('totalUniqueCustomers')}
                    className="px-3 py-2.5 text-right cursor-pointer select-none whitespace-nowrap"
                  >
                    Unique Customers {renderSortIcon('totalUniqueCustomers')}
                  </th>
                  <th
                    onClick={() => toggleSort('eventWiseMissedCalls')}
                    className="px-3 py-2.5 text-right cursor-pointer select-none whitespace-nowrap text-red-800"
                  >
                    Missed Events {renderSortIcon('eventWiseMissedCalls')}
                  </th>
                  <th
                    onClick={() => toggleSort('actualUniqueMissedCustomers')}
                    className="px-3 py-2.5 text-right cursor-pointer select-none whitespace-nowrap text-red-800"
                  >
                    Unique Missed {renderSortIcon('actualUniqueMissedCustomers')}
                  </th>
                  <th
                    onClick={() => toggleSort('recoveredUniqueCustomers')}
                    className="px-3 py-2.5 text-right cursor-pointer select-none whitespace-nowrap text-emerald-800"
                  >
                    Recovered {renderSortIcon('recoveredUniqueCustomers')}
                  </th>
                  <th
                    onClick={() => toggleSort('lostUniqueCustomers')}
                    className="px-3 py-2.5 text-right cursor-pointer select-none whitespace-nowrap text-red-800"
                  >
                    Lost {renderSortIcon('lostUniqueCustomers')}
                  </th>
                  <th
                    onClick={() => toggleSort('receivedCalls')}
                    className="px-3 py-2.5 text-right cursor-pointer select-none whitespace-nowrap text-blue-800"
                  >
                    Received {renderSortIcon('receivedCalls')}
                  </th>
                  <th
                    onClick={() => toggleSort('avgRecoverySeconds')}
                    className="px-3 py-2.5 text-right cursor-pointer select-none whitespace-nowrap text-emerald-800"
                  >
                    Avg Time {renderSortIcon('avgRecoverySeconds')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {payload.agents.map((a) => (
                  <tr
                    key={a.agentName}
                    className={
                      a.isUnassignedRow
                        ? 'bg-orange-50/70 hover:bg-orange-100/60'
                        : 'hover:bg-blue-50/40'
                    }
                  >
                    <td className="px-3 py-2 whitespace-nowrap font-semibold">
                      <button
                        type="button"
                        onClick={() =>
                          handleMetricSwitch(
                            a.isUnassignedRow ? 'unassigned_records' : 'all_call_events',
                            a.agentName
                          )
                        }
                        className={`hover:underline cursor-pointer ${
                          a.isUnassignedRow ? 'text-orange-900 font-bold' : 'text-blue-700'
                        }`}
                      >
                        {a.agentName}
                      </button>
                      {a.extension && (
                        <span className="ml-1.5 text-[10px] font-normal text-slate-400">
                          ext. {a.extension}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      <button
                        type="button"
                        onClick={() =>
                          handleMetricSwitch(
                            a.isUnassignedRow ? 'unassigned_records' : 'all_call_events',
                            a.agentName
                          )
                        }
                        className="text-slate-800 hover:text-blue-700 hover:underline cursor-pointer"
                      >
                        {a.totalCallEvents.toLocaleString()}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      <button
                        type="button"
                        onClick={() => handleMetricSwitch('unique_customers', a.agentName)}
                        className="text-slate-800 hover:text-blue-700 hover:underline cursor-pointer"
                      >
                        {a.totalUniqueCustomers.toLocaleString()}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-bold">
                      <button
                        type="button"
                        onClick={() => handleMetricSwitch('missed_events', a.agentName)}
                        className="text-red-700 hover:underline cursor-pointer"
                      >
                        {a.eventWiseMissedCalls.toLocaleString()}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-bold">
                      <button
                        type="button"
                        onClick={() => handleMetricSwitch('unique_missed_customers', a.agentName)}
                        className="text-red-700 hover:underline cursor-pointer"
                      >
                        {a.actualUniqueMissedCustomers.toLocaleString()}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-bold">
                      <button
                        type="button"
                        onClick={() => handleMetricSwitch('recovered_customers', a.agentName)}
                        className="text-emerald-700 hover:underline cursor-pointer"
                      >
                        {a.recoveredUniqueCustomers.toLocaleString()}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-bold">
                      <button
                        type="button"
                        onClick={() => handleMetricSwitch('lost_customers', a.agentName)}
                        className="text-red-700 hover:underline cursor-pointer"
                      >
                        {a.lostUniqueCustomers.toLocaleString()}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      <button
                        type="button"
                        onClick={() => handleMetricSwitch('received_calls', a.agentName)}
                        className="text-blue-700 hover:underline cursor-pointer"
                      >
                        {a.receivedCalls.toLocaleString()}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                      {a.avgRecoverySeconds !== null ? (
                        <button
                          type="button"
                          onClick={() => handleMetricSwitch('recovery_time', a.agentName)}
                          className="text-emerald-700 hover:underline cursor-pointer"
                        >
                          {formatAvgRecoverySeconds(a.avgRecoverySeconds)}
                        </button>
                      ) : (
                        <span className="text-slate-300 font-normal">N/A</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : payload?.rowType === 'customers' ? (
            /* CUSTOMER-WISE DETAILS TABLE (ALL 12 REQUIRED COLUMNS) */
            <table className="w-full text-xs border-collapse min-w-[1160px]">
              <thead className="bg-slate-100 sticky top-0 z-10 border-b border-slate-300">
                <tr className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                  <th
                    onClick={() => toggleSort('phone')}
                    className="px-3 py-2.5 text-left cursor-pointer select-none whitespace-nowrap"
                  >
                    Customer Phone Number {renderSortIcon('phone')}
                  </th>
                  <th className="px-3 py-2.5 text-left whitespace-nowrap">Customer Name</th>
                  <th
                    onClick={() => toggleSort('timestamp')}
                    className="px-3 py-2.5 text-left cursor-pointer select-none whitespace-nowrap"
                  >
                    Call Date {renderSortIcon('timestamp')}
                  </th>
                  <th className="px-3 py-2.5 text-left whitespace-nowrap">Call Time</th>
                  <th
                    onClick={() => toggleSort('missedEvents')}
                    className="px-3 py-2.5 text-right cursor-pointer select-none whitespace-nowrap"
                  >
                    Missed Call Events {renderSortIcon('missedEvents')}
                  </th>
                  <th
                    onClick={() => toggleSort('agent')}
                    className="px-3 py-2.5 text-left cursor-pointer select-none whitespace-nowrap"
                  >
                    Missed Call Agent {renderSortIcon('agent')}
                  </th>
                  <th className="px-3 py-2.5 text-left whitespace-nowrap">Receiving Agent</th>
                  <th className="px-3 py-2.5 text-left whitespace-nowrap">Recovery Agent</th>
                  <th className="px-3 py-2.5 text-left whitespace-nowrap">Receiving Call Date/Time</th>
                  <th className="px-3 py-2.5 text-left whitespace-nowrap">Recovery Date/Time</th>
                  <th
                    onClick={() => toggleSort('status')}
                    className="px-3 py-2.5 text-left cursor-pointer select-none whitespace-nowrap"
                  >
                    Recovery Status {renderSortIcon('status')}
                  </th>
                  <th
                    onClick={() => toggleSort('recoverySeconds')}
                    className="px-3 py-2.5 text-right cursor-pointer select-none whitespace-nowrap"
                  >
                    Recovery Time {renderSortIcon('recoverySeconds')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {payload.customers.map((c) => (
                  <tr key={c.phoneNormalized} className="hover:bg-slate-50">
                    <td className="px-3 py-2 whitespace-nowrap font-mono font-semibold text-slate-900">
                      {c.phoneDisplay}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-slate-700">
                      {c.contactName || '—'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono tabular-nums text-slate-700">
                      {c.callDate}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono tabular-nums text-slate-700">
                      {c.callTime}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-red-700">
                      {c.missedEventsCount}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-900">
                      {c.missedCallAgent}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-blue-800 font-medium">
                      {c.receivingAgent ?? '—'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-emerald-800 font-medium">
                      {c.recoveryAgent ?? '—'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono tabular-nums text-slate-600">
                      {c.receivingCallLabel ?? '—'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono tabular-nums text-slate-600">
                      {c.recoveryCallLabel ?? '—'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-semibold">
                      <span
                        className={
                          c.recoveryStatus === 'Recovered'
                            ? 'text-emerald-700'
                            : c.recoveryStatus === 'Lost'
                            ? 'text-red-700'
                            : 'text-slate-500'
                        }
                      >
                        {c.recoveryStatus}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap">
                      {formatAvgRecoverySeconds(c.recoverySeconds)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : isUnassignedView ? (
            /* UNASSIGNED RECORDS TABLE (DISTINGUISHES MISSING VS UNMAPPED) */
            <table className="w-full text-xs border-collapse min-w-[1040px]">
              <thead className="bg-slate-100 sticky top-0 z-10 border-b border-slate-300">
                <tr className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                  <th
                    onClick={() => toggleSort('phone')}
                    className="px-3 py-2.5 text-left cursor-pointer select-none whitespace-nowrap"
                  >
                    Customer Number {renderSortIcon('phone')}
                  </th>
                  <th className="px-3 py-2.5 text-left whitespace-nowrap">Original Agent Name</th>
                  <th className="px-3 py-2.5 text-left whitespace-nowrap">Reason</th>
                  <th
                    onClick={() => toggleSort('timestamp')}
                    className="px-3 py-2.5 text-left cursor-pointer select-none whitespace-nowrap"
                  >
                    Call Date & Time {renderSortIcon('timestamp')}
                  </th>
                  <th className="px-3 py-2.5 text-left whitespace-nowrap">Missed Call Agent</th>
                  <th className="px-3 py-2.5 text-left whitespace-nowrap">Receiving Agent</th>
                  <th className="px-3 py-2.5 text-left whitespace-nowrap">Recovery Agent</th>
                  <th
                    onClick={() => toggleSort('status')}
                    className="px-3 py-2.5 text-left cursor-pointer select-none whitespace-nowrap"
                  >
                    Call Status {renderSortIcon('status')}
                  </th>
                  <th
                    onClick={() => toggleSort('batch')}
                    className="px-3 py-2.5 text-left cursor-pointer select-none whitespace-nowrap"
                  >
                    Import Batch ID {renderSortIcon('batch')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {payload?.events.map((e) => (
                  <tr key={e.id} className="hover:bg-orange-50/40">
                    <td className="px-3 py-2 whitespace-nowrap font-mono font-semibold text-slate-900">
                      {e.phoneDisplay}
                      {e.contactName && (
                        <div className="text-[10px] font-sans font-normal text-slate-500">
                          {e.contactName}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-800">
                      {e.originalAgentName}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold ${
                          e.unassignedReason === 'Unmapped Agent'
                            ? 'bg-orange-100 text-orange-900'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {e.unassignedReason ?? 'Agent Name Missing'}
                      </span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono tabular-nums text-slate-700">
                      {e.callDate} · {e.callTime}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-slate-800">{e.missedCallAgent}</td>
                    <td className="px-3 py-2 whitespace-nowrap text-blue-800">
                      {e.receivingAgent ?? '—'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-emerald-800">
                      {e.recoveryAgent ?? '—'}
                    </td>
                    <td
                      className={`px-3 py-2 whitespace-nowrap font-semibold ${
                        e.callStatus === 'Missed'
                          ? 'text-red-700'
                          : e.callStatus === 'Received' || e.callStatus === 'Connected'
                          ? 'text-emerald-700'
                          : 'text-slate-600'
                      }`}
                    >
                      {e.callStatus}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px] text-slate-600">
                      {e.importBatchId}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            /* EVENT-LEVEL CALL RECORDS TABLE */
            <table className="w-full text-xs border-collapse min-w-[1140px]">
              <thead className="bg-slate-100 sticky top-0 z-10 border-b border-slate-300">
                <tr className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                  <th
                    onClick={() => toggleSort('phone')}
                    className="px-3 py-2.5 text-left cursor-pointer select-none whitespace-nowrap"
                  >
                    Customer Phone Number {renderSortIcon('phone')}
                  </th>
                  <th className="px-3 py-2.5 text-left whitespace-nowrap">Customer Name</th>
                  <th
                    onClick={() => toggleSort('timestamp')}
                    className="px-3 py-2.5 text-left cursor-pointer select-none whitespace-nowrap"
                  >
                    Call Date {renderSortIcon('timestamp')}
                  </th>
                  <th className="px-3 py-2.5 text-left whitespace-nowrap">Call Time</th>
                  <th className="px-3 py-2.5 text-left whitespace-nowrap">Direction</th>
                  <th
                    onClick={() => toggleSort('status')}
                    className="px-3 py-2.5 text-left cursor-pointer select-none whitespace-nowrap"
                  >
                    Call Status {renderSortIcon('status')}
                  </th>
                  <th
                    onClick={() => toggleSort('agent')}
                    className="px-3 py-2.5 text-left cursor-pointer select-none whitespace-nowrap"
                  >
                    Agent {renderSortIcon('agent')}
                  </th>
                  <th className="px-3 py-2.5 text-left whitespace-nowrap">Missed Call Agent</th>
                  <th className="px-3 py-2.5 text-left whitespace-nowrap">Receiving Agent</th>
                  <th className="px-3 py-2.5 text-left whitespace-nowrap">Recovery Agent</th>
                  <th className="px-3 py-2.5 text-left whitespace-nowrap">Recovery Status</th>
                  <th
                    onClick={() => toggleSort('recoverySeconds')}
                    className="px-3 py-2.5 text-right cursor-pointer select-none whitespace-nowrap"
                  >
                    Recovery Time {renderSortIcon('recoverySeconds')}
                  </th>
                  <th
                    onClick={() => toggleSort('batch')}
                    className="px-3 py-2.5 text-left cursor-pointer select-none whitespace-nowrap"
                  >
                    Batch ID {renderSortIcon('batch')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {payload?.events.map((e) => (
                  <tr key={e.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 whitespace-nowrap font-mono font-semibold text-slate-900">
                      {e.phoneDisplay}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-slate-700">
                      {e.contactName || '—'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono tabular-nums text-slate-700">
                      {e.callDate}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono tabular-nums text-slate-700">
                      {e.callTime}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap capitalize text-slate-600">
                      {e.direction}
                    </td>
                    <td
                      className={`px-3 py-2 whitespace-nowrap font-semibold ${
                        e.callStatus === 'Missed'
                          ? 'text-red-700'
                          : e.callStatus === 'Received' || e.callStatus === 'Connected'
                          ? 'text-emerald-700'
                          : 'text-slate-600'
                      }`}
                    >
                      {e.callStatus}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-900">
                      {e.agentName}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-slate-800">{e.missedCallAgent}</td>
                    <td className="px-3 py-2 whitespace-nowrap text-blue-800">
                      {e.receivingAgent ?? '—'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-emerald-800">
                      {e.recoveryAgent ?? '—'}
                    </td>
                    <td
                      className={`px-3 py-2 whitespace-nowrap font-semibold ${
                        e.recoveryStatus === 'Recovered'
                          ? 'text-emerald-700'
                          : e.recoveryStatus === 'Lost'
                          ? 'text-red-700'
                          : 'text-slate-400'
                      }`}
                    >
                      {e.recoveryStatus}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap">
                      {formatAvgRecoverySeconds(e.recoverySeconds)}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px] text-slate-500">
                      {e.importBatchId}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* SERVER-SIDE PAGINATION FOOTER */}
        {payload && (
          <div className="px-3.5 sm:px-5 py-2.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 shrink-0">
            <span className="tabular-nums">
              {payload.total > 0
                ? `Showing ${startRow.toLocaleString()}–${endRow.toLocaleString()} of ${payload.total.toLocaleString()}`
                : 'Showing 0 records'}
              {loading ? ' · Updating…' : ''}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={payload.page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-[28px] sm:h-7 px-3 sm:px-2 border border-slate-300 rounded bg-white disabled:opacity-40 hover:bg-slate-100 cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </button>
              <span className="px-2 font-mono tabular-nums whitespace-nowrap">
                {payload.page} / {payload.totalPages}
              </span>
              <button
                type="button"
                disabled={payload.page >= payload.totalPages || loading}
                onClick={() => setPage((p) => Math.min(payload.totalPages, p + 1))}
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
