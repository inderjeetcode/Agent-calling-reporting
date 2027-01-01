import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Edit3 } from 'lucide-react';
import {
  AGEING_CATEGORIES,
  type CallbackCategory,
  type DashboardPayload,
  type FilterParams,
  type MissedCallCase,
} from '../../shared/constants.ts';
import { apiGetCallbacks, triggerExport, type CallbacksResponse } from '../lib/api.ts';

interface CallbackManagementViewProps {
  dashboard: DashboardPayload;
  filters: FilterParams;
  refreshToken: number;
  onInspectCase: (item: MissedCallCase) => void;
}

const CATEGORIES: { id: CallbackCategory; label: string; countKey: keyof DashboardPayload['callbackSummary'] }[] = [
  { id: 'awaiting_callback', label: 'Awaiting Callback', countKey: 'awaitingCallback' },
  { id: 'attempted_not_connected', label: 'Attempted – Not Connected', countKey: 'attemptedNotConnected' },
  { id: 'sla_breached', label: 'SLA Breached', countKey: 'slaBreached' },
  { id: 'recovered', label: 'Successfully Recovered', countKey: 'recovered' },
  { id: 'lost', label: 'Lost Leads', countKey: 'lost' },
  { id: 'repeat_customer', label: 'Repeat Customers', countKey: 'repeatCustomer' },
];

export default function CallbackManagementView({
  dashboard,
  filters,
  refreshToken,
  onInspectCase,
}: CallbackManagementViewProps) {
  const [category, setCategory] = useState<CallbackCategory>('awaiting_callback');
  const [ageing, setAgeing] = useState<string>('ALL');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<CallbacksResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setPage(1);
  }, [category, ageing, filters]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiGetCallbacks({ ...filters, page, pageSize: 25 }, category, ageing)
      .then((res) => {
        if (active) setData(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filters, category, ageing, page, refreshToken]);

  return (
    <div className="space-y-5">
      {/* Actionable Category Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {CATEGORIES.map((c) => {
          const active = category === c.id;
          const count = dashboard.callbackSummary[c.countKey] as number;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`text-left p-3.5 rounded-lg border transition-colors cursor-pointer ${
                active
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-white border-slate-200 text-slate-900 hover:border-blue-400'
              }`}
            >
              <div className={`text-[11px] font-medium truncate ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                {c.label}
              </div>
              <div className="text-2xl font-bold font-mono tabular-nums mt-1">{count}</div>
            </button>
          );
        })}
      </div>

      {/* Operational Ageing Strip */}
      <div className="bg-white border border-slate-200 rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-xs font-semibold text-slate-900">
              Operational Ageing Categories (Time Since First Missed Call)
            </h3>
            <p className="text-[11px] text-slate-500">
              Operational ageing buckets are separate from exclusive recovery time buckets.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAgeing('ALL')}
            className={`text-xs font-medium cursor-pointer ${
              ageing === 'ALL' ? 'text-blue-700 font-semibold' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Show All Ages
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
          {AGEING_CATEGORIES.map((cat) => {
            const count =
              dashboard.callbackSummary.ageingBreakdown.find((b) => b.category === cat)?.count ?? 0;
            const active = ageing === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setAgeing(active ? 'ALL' : cat)}
                className={`px-3 py-2 rounded-md border text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-50 border-blue-500 text-blue-900'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="text-[11px] truncate">{cat}</div>
                <div className="text-sm font-bold font-mono tabular-nums mt-0.5">{count}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Policy Notice */}
      <p className="text-xs text-slate-600 bg-white border border-slate-200 rounded-md px-4 py-2.5">
        Integrity rule: Manual follow-up notes and status changes are audited separately and never
        mark a lead as Recovered. Only verified successful connection call records qualify as
        recovered.
      </p>

      {/* Actionable Queue Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              {CATEGORIES.find((c) => c.id === category)?.label} ({data?.total ?? 0})
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => triggerExport('callback-management', 'csv', filters)}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-slate-700 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
            <button
              type="button"
              onClick={() => triggerExport('callback-management', 'xlsx', filters)}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-white bg-blue-600 rounded hover:bg-blue-700 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Excel
            </button>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[540px]">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
              <tr>
                <th className="text-left px-3 py-3 font-semibold whitespace-nowrap">Phone Number</th>
                <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Lead Owner</th>
                <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">First Missed</th>
                <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Last Missed</th>
                <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Last Callback</th>
                <th className="text-right px-2.5 py-3 font-semibold whitespace-nowrap">Attempts</th>
                <th className="text-right px-2.5 py-3 font-semibold whitespace-nowrap">Elapsed</th>
                <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Ageing</th>
                <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Status</th>
                <th className="text-right px-3 py-3 font-semibold whitespace-nowrap">Follow-Up</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && !data ? (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-slate-400">
                    Loading callback queue...
                  </td>
                </tr>
              ) : (data?.items.length ?? 0) === 0 ? (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-slate-400">
                    No calls in this category match the current filters.
                  </td>
                </tr>
              ) : (
                data?.items.map((item) => (
                  <tr key={item.caseKey} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 font-mono tabular-nums font-medium text-blue-700 whitespace-nowrap">
                      {item.phoneDisplay}
                    </td>
                    <td className="px-2.5 py-2.5 text-slate-900 whitespace-nowrap">{item.leadOwner}</td>
                    <td className="px-2.5 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {item.missedCallDate} · {item.missedCallTime}
                    </td>
                    <td className="px-2.5 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {item.lastMissedCallDate} · {item.lastMissedCallTime}
                    </td>
                    <td className="px-2.5 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {item.lastCallbackDate ? `${item.lastCallbackDate} · ${item.lastCallbackTime}` : 'None'}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">{item.callbackAttempts}</td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      {item.elapsedMinutes < 60
                        ? `${item.elapsedMinutes}m`
                        : `${(item.elapsedMinutes / 60).toFixed(1)}h`}
                    </td>
                    <td className="px-2.5 py-2.5 text-slate-600 whitespace-nowrap">{item.ageingCategory}</td>
                    <td
                      className={`px-2.5 py-2.5 font-semibold whitespace-nowrap ${
                        item.classification === 'Recovered'
                          ? 'text-emerald-700'
                          : item.classification === 'Lost'
                          ? 'text-red-700'
                          : 'text-orange-700'
                      }`}
                    >
                      {item.classification}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onInspectCase(item)}
                        className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700 font-medium cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        {item.followUpStatus}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {data && data.totalPages > 1 && (
          <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
            <span className="tabular-nums">
              Page {data.page} of {data.totalPages} ({data.total} total)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-200 bg-white rounded disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </button>
              <button
                type="button"
                disabled={page >= data.totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-200 bg-white rounded disabled:opacity-40 cursor-pointer"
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
