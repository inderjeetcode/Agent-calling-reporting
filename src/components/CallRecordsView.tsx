import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Download } from 'lucide-react';
import type { FilterParams } from '../../shared/constants.ts';
import { apiGetCallRecords, triggerExport, type CallRecordsResponse } from '../lib/api.ts';

interface CallRecordsViewProps {
  filters: FilterParams;
  refreshToken: number;
}

export default function CallRecordsView({ filters, refreshToken }: CallRecordsViewProps) {
  const [data, setData] = useState<CallRecordsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState('timestampIso');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  useEffect(() => {
    setPage(1);
  }, [
    filters.startDate,
    filters.endDate,
    filters.startTime,
    filters.endTime,
    filters.agent,
    filters.status,
    filters.department,
    filters.phone,
  ]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    apiGetCallRecords({ ...filters, page, pageSize: 30, sortBy, sortDir })
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load call records.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filters, page, sortBy, sortDir, refreshToken]);

  const handleSort = (key: string) => {
    if (sortBy === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(key);
      setSortDir('desc');
    }
  };

  const sortIcon = (key: string) => {
    if (sortBy !== key) return <ArrowUpDown className="w-3 h-3 text-slate-400 inline ml-1" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-blue-600 inline ml-1" />
    ) : (
      <ArrowDown className="w-3 h-3 text-blue-600 inline ml-1" />
    );
  };

  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="p-4 lg:p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Raw Call Records</h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {data
              ? `${data.total.toLocaleString()} call events preserved (never deleted during deduplication)`
              : 'Complete MyOperator calling history'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => triggerExport('call-records', 'csv', filters)}
            className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => triggerExport('call-records', 'xlsx', filters)}
            className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border-b border-red-200 text-xs text-red-700">{error}</div>
      )}

      <div className="overflow-x-auto max-h-[620px]">
        <table className="w-full text-xs border-collapse">
          <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
            <tr>
              <th className="text-left px-3 py-3 font-semibold whitespace-nowrap">UID</th>
              <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Event</th>
              <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Type</th>
              <th
                onClick={() => handleSort('status')}
                className="text-left px-2.5 py-3 font-semibold whitespace-nowrap cursor-pointer"
              >
                Status{sortIcon('status')}
              </th>
              <th
                onClick={() => handleSort('phone')}
                className="text-left px-2.5 py-3 font-semibold whitespace-nowrap cursor-pointer"
              >
                Phone Number{sortIcon('phone')}
              </th>
              <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">User Detail</th>
              <th
                onClick={() => handleSort('agent')}
                className="text-left px-2.5 py-3 font-semibold whitespace-nowrap cursor-pointer"
              >
                Agent{sortIcon('agent')}
              </th>
              <th
                onClick={() => handleSort('department')}
                className="text-left px-2.5 py-3 font-semibold whitespace-nowrap cursor-pointer"
              >
                Department{sortIcon('department')}
              </th>
              <th
                onClick={() => handleSort('durationSeconds')}
                className="text-right px-2.5 py-3 font-semibold whitespace-nowrap cursor-pointer"
              >
                Duration{sortIcon('durationSeconds')}
              </th>
              <th className="text-right px-2.5 py-3 font-semibold whitespace-nowrap">Billable</th>
              <th className="text-right px-2.5 py-3 font-semibold whitespace-nowrap">Pulse</th>
              <th
                onClick={() => handleSort('timestampIso')}
                className="text-left px-2.5 py-3 font-semibold whitespace-nowrap cursor-pointer"
              >
                Timestamp (IST){sortIcon('timestampIso')}
              </th>
              <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Log Source</th>
              <th className="text-left px-3 py-3 font-semibold whitespace-nowrap">Note</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100">
            {loading && !data ? (
              <tr>
                <td colSpan={14} className="py-12 text-center text-slate-400">
                  Loading call records...
                </td>
              </tr>
            ) : (data?.items.length ?? 0) === 0 ? (
              <tr>
                <td colSpan={14} className="py-12 text-center text-slate-400">
                  No call records match the current filters.
                </td>
              </tr>
            ) : (
              data?.items.map((rec) => {
                const st = rec.status.toLowerCase();
                const statusColor = st.includes('connect') || st.includes('answer')
                  ? 'text-emerald-700'
                  : st.includes('miss') || st.includes('abandon')
                  ? 'text-red-700'
                  : 'text-orange-700';

                return (
                  <tr key={rec.uid} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {rec.uid}
                    </td>
                    <td className="px-2.5 py-2 text-slate-800 whitespace-nowrap">{rec.event}</td>
                    <td className="px-2.5 py-2 text-slate-600 whitespace-nowrap capitalize">
                      {rec.callType}
                    </td>
                    <td className={`px-2.5 py-2 font-medium whitespace-nowrap capitalize ${statusColor}`}>
                      {rec.status}
                    </td>
                    <td className="px-2.5 py-2 font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {rec.phoneRaw}
                    </td>
                    <td className="px-2.5 py-2 text-slate-600 whitespace-nowrap">
                      {rec.userDetail || '—'}
                    </td>
                    <td className="px-2.5 py-2 text-slate-900 whitespace-nowrap">
                      {rec.agentCanonical ?? (
                        <span className="text-orange-700">{rec.agentRaw || 'Unassigned'}</span>
                      )}
                    </td>
                    <td className="px-2.5 py-2 text-slate-700 whitespace-nowrap">
                      {rec.department}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {rec.durationSeconds}s
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {rec.billableSeconds ?? rec.durationSeconds}s
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {rec.pulseCount ?? (rec.durationSeconds > 0 ? Math.ceil(rec.durationSeconds / 60) : 0)}
                    </td>
                    <td className="px-2.5 py-2 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {rec.dateIst} · {rec.timeIst}
                    </td>
                    <td className="px-2.5 py-2 text-slate-500 whitespace-nowrap">
                      {rec.logSource}
                    </td>
                    <td className="px-3 py-2 text-slate-500 max-w-[200px] truncate">
                      {rec.note || '—'}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {data && data.totalPages > 1 && (
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
          <span className="tabular-nums">
            Page {data.page} of {data.totalPages} ({data.total.toLocaleString()} total records)
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-200 bg-white rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev
            </button>
            <button
              type="button"
              disabled={page >= data.totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-200 bg-white rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
