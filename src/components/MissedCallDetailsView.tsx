import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Download } from 'lucide-react';
import type { FilterParams, MissedCallCase } from '../../shared/constants.ts';
import { apiGetMissedCalls, triggerExport, type MissedCallsResponse } from '../lib/api.ts';

interface MissedCallDetailsViewProps {
  filters: FilterParams;
  refreshToken: number;
  onInspectCase: (item: MissedCallCase) => void;
}

export default function MissedCallDetailsView({
  filters,
  refreshToken,
  onInspectCase,
}: MissedCallDetailsViewProps) {
  const [data, setData] = useState<MissedCallsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState('missedCallIso');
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
    filters.classification,
    filters.bucket,
    filters.department,
    filters.phone,
  ]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    apiGetMissedCalls({ ...filters, page, pageSize: 25, sortBy, sortDir })
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load missed calls.');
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
          <h2 className="text-base font-semibold text-slate-900">Missed Call Details</h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {data
              ? `${data.total.toLocaleString()} cases (${data.summary.recovered} recovered · ${data.summary.lost} lost · ${data.summary.pending} pending)`
              : 'Click any row to inspect the complete chronological call timeline.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => triggerExport('missed-calls', 'csv', filters)}
            className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => triggerExport('missed-calls', 'xlsx', filters)}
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

      <div className="overflow-x-auto max-h-[600px]">
        <table className="w-full text-xs border-collapse">
          <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-200 text-slate-700">
            <tr>
              <th
                onClick={() => handleSort('missedCallIso')}
                className="text-left px-3 py-3 font-semibold whitespace-nowrap cursor-pointer"
              >
                Missed Date{sortIcon('missedCallIso')}
              </th>
              <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Missed Time</th>
              <th
                onClick={() => handleSort('phoneDisplay')}
                className="text-left px-2.5 py-3 font-semibold whitespace-nowrap cursor-pointer"
              >
                Phone Number{sortIcon('phoneDisplay')}
              </th>
              <th
                onClick={() => handleSort('leadOwner')}
                className="text-left px-2.5 py-3 font-semibold whitespace-nowrap cursor-pointer"
              >
                Lead Owner{sortIcon('leadOwner')}
              </th>
              <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Missed By</th>
              <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">First CB Date</th>
              <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">First CB Time</th>
              <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Connected</th>
              <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Connected By</th>
              <th
                onClick={() => handleSort('recoveryMinutes')}
                className="text-right px-2.5 py-3 font-semibold whitespace-nowrap cursor-pointer"
              >
                Recovery Time{sortIcon('recoveryMinutes')}
              </th>
              <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Bucket</th>
              <th
                onClick={() => handleSort('callbackAttempts')}
                className="text-right px-2.5 py-3 font-semibold whitespace-nowrap cursor-pointer"
              >
                Attempts{sortIcon('callbackAttempts')}
              </th>
              <th
                onClick={() => handleSort('repeatMissedCalls')}
                className="text-right px-2.5 py-3 font-semibold whitespace-nowrap cursor-pointer"
              >
                Repeats{sortIcon('repeatMissedCalls')}
              </th>
              <th
                onClick={() => handleSort('slaStatus')}
                className="text-left px-2.5 py-3 font-semibold whitespace-nowrap cursor-pointer"
              >
                SLA Status{sortIcon('slaStatus')}
              </th>
              <th
                onClick={() => handleSort('classification')}
                className="text-left px-3 py-3 font-semibold whitespace-nowrap cursor-pointer"
              >
                Classification{sortIcon('classification')}
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100">
            {loading && !data ? (
              <tr>
                <td colSpan={15} className="py-12 text-center text-slate-400">
                  Loading missed-call cases...
                </td>
              </tr>
            ) : (data?.items.length ?? 0) === 0 ? (
              <tr>
                <td colSpan={15} className="py-12 text-center text-slate-400">
                  No missed-call cases match the selected filters.
                </td>
              </tr>
            ) : (
              data?.items.map((item) => (
                <tr
                  key={item.caseKey}
                  onClick={() => onInspectCase(item)}
                  className="hover:bg-blue-50/40 cursor-pointer transition-colors"
                >
                  <td className="px-3 py-2.5 font-mono tabular-nums whitespace-nowrap text-slate-700">
                    {item.missedCallDate}
                  </td>
                  <td className="px-2.5 py-2.5 font-mono tabular-nums whitespace-nowrap text-slate-600">
                    {item.missedCallTime}
                  </td>
                  <td className="px-2.5 py-2.5 font-mono tabular-nums whitespace-nowrap font-medium text-blue-700">
                    {item.phoneDisplay}
                  </td>
                  <td className="px-2.5 py-2.5 whitespace-nowrap text-slate-900">
                    {item.leadOwner}
                    {item.isUnmappedOwner && (
                      <span className="ml-1 text-[10px] text-orange-700 font-medium">(Unmapped)</span>
                    )}
                  </td>
                  <td className="px-2.5 py-2.5 whitespace-nowrap text-slate-600">{item.missedBy}</td>
                  <td className="px-2.5 py-2.5 font-mono tabular-nums whitespace-nowrap text-slate-600">
                    {item.firstCallbackDate ?? '—'}
                  </td>
                  <td className="px-2.5 py-2.5 font-mono tabular-nums whitespace-nowrap text-slate-600">
                    {item.firstCallbackTime ?? '—'}
                  </td>
                  <td
                    className={`px-2.5 py-2.5 whitespace-nowrap font-medium ${
                      item.connectedStatus === 'Connected' ? 'text-emerald-700' : 'text-slate-500'
                    }`}
                  >
                    {item.connectedStatus}
                  </td>
                  <td className="px-2.5 py-2.5 whitespace-nowrap text-slate-700">
                    {item.connectedBy ?? '—'}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-900">
                    {item.recoveryMinutes !== null ? `${item.recoveryMinutes.toFixed(1)} min` : '—'}
                  </td>
                  <td className="px-2.5 py-2.5 whitespace-nowrap text-slate-700">
                    {item.exclusiveBucket}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {item.callbackAttempts}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {item.repeatMissedCalls}
                  </td>
                  <td
                    className={`px-2.5 py-2.5 whitespace-nowrap font-medium ${
                      item.slaStatus === 'Within SLA'
                        ? 'text-emerald-700'
                        : item.slaStatus === 'SLA Breached'
                        ? 'text-orange-700'
                        : item.slaStatus === 'Lost Lead'
                        ? 'text-red-700'
                        : 'text-slate-600'
                    }`}
                  >
                    {item.slaStatus}
                  </td>
                  <td
                    className={`px-3 py-2.5 whitespace-nowrap font-semibold ${
                      item.classification === 'Recovered'
                        ? 'text-emerald-700'
                        : item.classification === 'Lost'
                        ? 'text-red-700'
                        : 'text-orange-700'
                    }`}
                  >
                    {item.classification}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {data && data.totalPages > 1 && (
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
          <span className="tabular-nums">
            Page {data.page} of {data.totalPages} ({data.total.toLocaleString()} total)
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-200 bg-white rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev
            </button>
            <button
              type="button"
              disabled={page >= data.totalPages}
              onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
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
