import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Download, Search, X } from 'lucide-react';
import type { DrilldownResponse, FilterParams, MissedCallCase } from '../../shared/constants.ts';
import {
  apiGetDrilldown,
  triggerDrilldownExport,
  type DrilldownQueryOptions,
} from '../lib/api.ts';

interface KpiDrilldownDrawerProps {
  query: DrilldownQueryOptions | null;
  filters: FilterParams;
  activePeriodLabel: string;
  onClose: () => void;
  onInspectCase: (item: MissedCallCase) => void;
}

const PAGE_SIZE = 25;

function SortHeader({
  label,
  colKey,
  sortKey,
  sortDir,
  onSort,
  align = 'left',
}: {
  label: string;
  colKey: string;
  sortKey: string;
  sortDir: 'asc' | 'desc';
  onSort: (key: string) => void;
  align?: 'left' | 'right';
}) {
  const active = sortKey === colKey;
  return (
    <th className={`px-3 py-2.5 font-semibold whitespace-nowrap ${align === 'right' ? 'text-right' : 'text-left'}`}>
      <button
        type="button"
        onClick={() => onSort(colKey)}
        className={`inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer ${
          align === 'right' ? 'flex-row-reverse' : ''
        }`}
      >
        <span>{label}</span>
        {active ? (
          sortDir === 'asc' ? (
            <ArrowUp className="w-3 h-3 text-blue-600" />
          ) : (
            <ArrowDown className="w-3 h-3 text-blue-600" />
          )
        ) : (
          <ArrowUpDown className="w-3 h-3 text-slate-400" />
        )}
      </button>
    </th>
  );
}

export default function KpiDrilldownDrawer({
  query,
  filters,
  activePeriodLabel,
  onClose,
  onInspectCase,
}: KpiDrilldownDrawerProps) {
  const [data, setData] = useState<DrilldownResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (!query) {
      setData(null);
      setSearch('');
      setError('');
      setPage(1);
      setSortKey('');
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    setSearch('');
    setPage(1);
    setSortKey('');
    setSortDir('desc');
    apiGetDrilldown(filters, query)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load details.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [query, filters]);

  const handleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
    setPage(1);
  };

  const needle = search.trim().toLowerCase();
  const dir = sortDir === 'asc' ? 1 : -1;

  const filteredMissedEvents = useMemo(() => {
    if (!data) return [];
    const base = !needle
      ? data.missedEvents
      : data.missedEvents.filter((m) =>
          `${m.phoneDisplay} ${m.phoneNormalized} ${m.contactName} ${m.agentName} ${m.extension} ${m.department} ${m.note} ${m.hourRangeLabel}`
            .toLowerCase()
            .includes(needle)
        );
    if (!sortKey) return base;
    return [...base].sort((a, b) => {
      switch (sortKey) {
        case 'phone':
          return a.phoneNormalized.localeCompare(b.phoneNormalized) * dir;
        case 'agent':
          return a.agentName.localeCompare(b.agentName) * dir;
        case 'dept':
          return a.department.localeCompare(b.department) * dir;
        case 'hour':
          return (a.hourIndex - b.hourIndex) * dir;
        default:
          return (Date.parse(a.timestampIso) - Date.parse(b.timestampIso)) * dir;
      }
    });
  }, [data, needle, sortKey, dir]);

  const filteredCustomers = useMemo(() => {
    if (!data) return [];
    const base = !needle
      ? data.customers
      : data.customers.filter((c) =>
          `${c.phoneDisplay} ${c.phoneNormalized} ${c.contactName} ${c.assignedAgent} ${c.connectedBy ?? ''} ${c.status}`
            .toLowerCase()
            .includes(needle)
        );
    if (!sortKey) return base;
    return [...base].sort((a, b) => {
      switch (sortKey) {
        case 'phone':
          return a.phoneNormalized.localeCompare(b.phoneNormalized) * dir;
        case 'missed':
          return (a.totalMissedEvents - b.totalMissedEvents) * dir;
        case 'connected':
          return ((a.totalConnectedEvents ?? 0) - (b.totalConnectedEvents ?? 0)) * dir;
        case 'first':
          return (Date.parse(a.firstMissedIso) - Date.parse(b.firstMissedIso)) * dir;
        case 'last':
          return (Date.parse(a.lastMissedIso) - Date.parse(b.lastMissedIso)) * dir;
        case 'owner':
          return a.assignedAgent.localeCompare(b.assignedAgent) * dir;
        case 'connectedBy':
          return (a.connectedBy ?? '').localeCompare(b.connectedBy ?? '') * dir;
        case 'status':
          return a.status.localeCompare(b.status) * dir;
        default:
          return 0;
      }
    });
  }, [data, needle, sortKey, dir]);

  const filteredCases = useMemo(() => {
    if (!data) return [];
    const base = !needle
      ? data.cases
      : data.cases.filter((c) =>
          `${c.phoneDisplay} ${c.phoneNormalized} ${c.contactName} ${c.leadOwner} ${c.connectedBy ?? ''} ${c.exclusiveBucket} ${c.classification}`
            .toLowerCase()
            .includes(needle)
        );
    if (!sortKey) return base;
    return [...base].sort((a, b) => {
      switch (sortKey) {
        case 'phone':
          return a.phoneNormalized.localeCompare(b.phoneNormalized) * dir;
        case 'missed':
          return (1 + a.repeatMissedCalls - (1 + b.repeatMissedCalls)) * dir;
        case 'first':
          return (Date.parse(a.missedCallIso) - Date.parse(b.missedCallIso)) * dir;
        case 'connectedAt':
          return ((a.connectedIso ? Date.parse(a.connectedIso) : 0) - (b.connectedIso ? Date.parse(b.connectedIso) : 0)) * dir;
        case 'duration':
          return ((a.recoveryMinutes ?? 999999) - (b.recoveryMinutes ?? 999999)) * dir;
        case 'owner':
          return a.leadOwner.localeCompare(b.leadOwner) * dir;
        case 'connectedBy':
          return (a.connectedBy ?? '').localeCompare(b.connectedBy ?? '') * dir;
        case 'status':
          return a.classification.localeCompare(b.classification) * dir;
        default:
          return 0;
      }
    });
  }, [data, needle, sortKey, dir]);

  const filteredOutgoing = useMemo(() => {
    if (!data) return [];
    const base = !needle
      ? data.outgoingAttempts
      : data.outgoingAttempts.filter((o) =>
          `${o.phoneDisplay} ${o.phoneNormalized} ${o.contactName} ${o.agentName} ${o.extension} ${o.department} ${o.status} ${o.note}`
            .toLowerCase()
            .includes(needle)
        );
    if (!sortKey) return base;
    return [...base].sort((a, b) => {
      switch (sortKey) {
        case 'phone':
          return a.phoneNormalized.localeCompare(b.phoneNormalized) * dir;
        case 'agent':
          return a.agentName.localeCompare(b.agentName) * dir;
        case 'dept':
          return a.department.localeCompare(b.department) * dir;
        case 'duration':
          return (a.durationSeconds - b.durationSeconds) * dir;
        default:
          return (Date.parse(a.timestampIso) - Date.parse(b.timestampIso)) * dir;
      }
    });
  }, [data, needle, sortKey, dir]);

  if (!query) return null;

  const activeTotal =
    data?.rowType === 'missed_events'
      ? filteredMissedEvents.length
      : data?.rowType === 'customers'
      ? filteredCustomers.length
      : data?.rowType === 'cases'
      ? filteredCases.length
      : filteredOutgoing.length;

  const totalPages = Math.max(1, Math.ceil(activeTotal / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * PAGE_SIZE;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/45"
      role="dialog"
      aria-modal="true"
      aria-label={data?.title ?? 'KPI Details'}
      onClick={onClose}
    >
      <div
        className="w-full max-w-6xl bg-white h-full shadow-2xl flex flex-col border-l border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4 bg-slate-50/80">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 truncate">
              {data?.title ?? 'Loading details...'}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              {data?.subtitle ?? `Respecting active filters · ${activePeriodLabel}`}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 font-mono tabular-nums">
              <span>Period: {activePeriodLabel}</span>
              {data && <span>Showing: {activeTotal.toLocaleString()}</span>}
              {data?.totalAssociatedMissedEvents !== undefined && (
                <span>Associated Missed Events: {data.totalAssociatedMissedEvents.toLocaleString()}</span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-500 hover:bg-slate-200 hover:text-slate-900 cursor-pointer shrink-0"
            aria-label="Close detail panel"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Controls */}
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search phone number, agent, dept..."
              className="w-full h-8 pl-8 pr-3 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => triggerDrilldownExport('csv', filters, query)}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => triggerDrilldownExport('xlsx', filters, query)}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export Excel
            </button>
          </div>
        </div>

        {/* Table Body */}
        <div className="flex-1 overflow-auto">
          {loading && (
            <div className="p-10 text-center text-xs text-slate-500">
              Loading filtered records...
            </div>
          )}
          {error && (
            <div className="m-5 p-4 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {error}
            </div>
          )}

          {!loading && !error && data?.rowType === 'missed_events' && (
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
                <tr>
                  <SortHeader label="Date & Time (IST)" colKey="ts" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Hour Bucket" colKey="hour" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Phone Number" colKey="phone" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Missed Agent" colKey="agent" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Department" colKey="dept" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <th className="text-left px-3 py-2.5 font-semibold whitespace-nowrap">Call Type / Row</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredMissedEvents.slice(startIdx, startIdx + PAGE_SIZE).map((m) => (
                  <tr key={m.uid} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {m.dateIst} · {m.timeIst}
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {m.hourRangeLabel}
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                      {m.phoneDisplay}
                      {m.contactName && (
                        <div className="text-[11px] font-sans font-normal text-slate-500">
                          {m.contactName}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className="font-medium text-slate-900">{m.agentName}</span>
                      {m.extension && (
                        <span className="ml-1.5 text-[11px] font-mono text-slate-500">
                          ext. {m.extension}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{m.department}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className="font-semibold text-red-700">Missed</span>
                      <span className="ml-1.5 text-[11px] text-slate-500">
                        {m.isMultiLegRollover ? 'Rollover leg' : m.rowStatus}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-slate-500 max-w-[240px] truncate" title={m.note}>
                      {m.note || '—'}
                    </td>
                  </tr>
                ))}
                {filteredMissedEvents.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-400">
                      No incoming missed events match the active filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}

          {!loading && !error && data?.rowType === 'customers' && (
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
                <tr>
                  <SortHeader label="Phone Number" colKey="phone" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Total Missed Events" colKey="missed" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} align="right" />
                  <SortHeader label="Total Connected Events" colKey="connected" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} align="right" />
                  <SortHeader label="First Call Date" colKey="first" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Last Call Date" colKey="last" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Lead Owner" colKey="owner" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Connected By" colKey="connectedBy" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Recovery Status" colKey="status" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCustomers.slice(startIdx, startIdx + PAGE_SIZE).map((c) => (
                  <tr key={c.phoneNormalized} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                      {c.phoneDisplay}
                      {c.contactName && (
                        <div className="text-[11px] font-sans font-normal text-slate-500">
                          {c.contactName}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-red-700">
                      {c.totalMissedEvents}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700">
                      {c.totalConnectedEvents ?? 0}
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {c.firstMissedLabel}
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {c.lastMissedLabel}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                      {c.assignedAgent}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                      {c.connectedBy ?? '—'}
                    </td>
                    <td
                      className={`px-3 py-2.5 font-semibold whitespace-nowrap ${
                        c.status === 'Recovered'
                          ? 'text-emerald-700'
                          : c.status === 'Lost'
                          ? 'text-red-700'
                          : 'text-orange-700'
                      }`}
                    >
                      {c.status}
                    </td>
                  </tr>
                ))}
                {filteredCustomers.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-400">
                      No unique customers match the active filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}

          {!loading && !error && data?.rowType === 'cases' && (
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
                <tr>
                  <SortHeader label="Phone Number" colKey="phone" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Total Missed Events" colKey="missed" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} align="right" />
                  <SortHeader label="First Missed Call" colKey="first" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Successful Connection Time" colKey="connectedAt" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Recovery Duration" colKey="duration" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} align="right" />
                  <SortHeader label="Lead Owner" colKey="owner" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Connected By" colKey="connectedBy" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Status" colKey="status" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCases.slice(startIdx, startIdx + PAGE_SIZE).map((c) => (
                  <tr
                    key={c.caseKey}
                    onClick={() => onInspectCase(c)}
                    className="hover:bg-blue-50/40 cursor-pointer"
                  >
                    <td className="px-3 py-2.5 font-mono tabular-nums font-medium text-blue-700 whitespace-nowrap">
                      {c.phoneDisplay}
                      {c.contactName && (
                        <div className="text-[11px] font-sans font-normal text-slate-500">
                          {c.contactName}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900">
                      {1 + c.repeatMissedCalls}
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {c.missedCallDate} · {c.missedCallTime}
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {c.connectedDate ? `${c.connectedDate} · ${c.connectedTime}` : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700 font-semibold whitespace-nowrap">
                      {c.recoveryMinutes !== null ? `${c.recoveryMinutes.toFixed(1)} min` : '—'}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{c.leadOwner}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">
                      {c.connectedBy ?? '—'}
                    </td>
                    <td
                      className={`px-3 py-2.5 font-semibold whitespace-nowrap ${
                        c.classification === 'Recovered'
                          ? 'text-emerald-700'
                          : c.classification === 'Lost'
                          ? 'text-red-700'
                          : 'text-orange-700'
                      }`}
                    >
                      {c.classification}
                    </td>
                  </tr>
                ))}
                {filteredCases.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-400">
                      No customer recovery cases match the active filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}

          {!loading && !error && data?.rowType === 'outgoing_attempts' && (
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
                <tr>
                  <SortHeader label="Date & Time (IST)" colKey="ts" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Phone Number" colKey="phone" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Agent" colKey="agent" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Department" colKey="dept" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <th className="text-left px-3 py-2.5 font-semibold whitespace-nowrap">Event / Status</th>
                  <SortHeader label="Duration" colKey="duration" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} align="right" />
                  <th className="text-left px-4 py-2.5 font-semibold">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredOutgoing.slice(startIdx, startIdx + PAGE_SIZE).map((o) => (
                  <tr key={o.uid} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {o.dateIst} · {o.timeIst}
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                      {o.phoneDisplay}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className="font-medium text-slate-900">{o.agentName}</span>
                      {o.extension && (
                        <span className="ml-1.5 text-[11px] font-mono text-slate-500">
                          ext. {o.extension}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{o.department}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          o.status.toLowerCase().includes('connect')
                            ? 'text-emerald-700'
                            : 'text-orange-700'
                        }`}
                      >
                        {o.status}
                      </span>
                      <span className="ml-1.5 text-[11px] text-slate-500">{o.event}</span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                      {o.durationSeconds}s
                    </td>
                    <td className="px-4 py-2.5 text-slate-500 max-w-[240px] truncate" title={o.note}>
                      {o.note || '—'}
                    </td>
                  </tr>
                ))}
                {filteredOutgoing.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-400">
                      No outgoing attempts match the active filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>

        {/* Pagination Footer */}
        {!loading && !error && activeTotal > 0 && (
          <div className="px-5 py-2.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
            <span className="font-mono tabular-nums">
              {startIdx + 1}–{Math.min(startIdx + PAGE_SIZE, activeTotal)} of {activeTotal.toLocaleString()}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </button>
              <span className="font-mono tabular-nums">
                Page {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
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
