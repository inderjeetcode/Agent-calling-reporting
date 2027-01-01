import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, ClipboardList, Edit3, History } from 'lucide-react';
import type {
  FilterParams,
  LeadAuditEntry,
  MissedCallCase,
} from '../../shared/constants.ts';
import { apiGetLeadAudit, apiGetMissedCalls, type MissedCallsResponse } from '../lib/api.ts';

interface LeadTrackingViewProps {
  filters: FilterParams;
  repeatCallerCount: number;
  refreshToken: number;
  onInspectCase: (item: MissedCallCase) => void;
}

export default function LeadTrackingView({
  filters,
  repeatCallerCount,
  refreshToken,
  onInspectCase,
}: LeadTrackingViewProps) {
  const [data, setData] = useState<MissedCallsResponse | null>(null);
  const [audit, setAudit] = useState<LeadAuditEntry[]>([]);
  const [tab, setTab] = useState<'leads' | 'audit'>('leads');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setPage(1);
  }, [filters]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      apiGetMissedCalls({ ...filters, page, pageSize: 25 }),
      apiGetLeadAudit(),
    ])
      .then(([leadsRes, auditRes]) => {
        if (active) {
          setData(leadsRes);
          setAudit(auditRes.items);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filters, page, refreshToken]);

  const s = data?.summary;

  return (
    <div className="space-y-5">
      {/* Lead Summary KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500 font-medium">Total Missed Leads</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {s?.filteredTotal ?? 0}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500 font-medium">Recovered Leads</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {s?.recovered ?? 0}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500 font-medium">Lost Leads</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-red-700 mt-1">
            {s?.lost ?? 0}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500 font-medium">Pending Leads</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-orange-700 mt-1">
            {s?.pending ?? 0}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500 font-medium">Repeat Callers</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-blue-700 mt-1">
            {repeatCallerCount}
          </div>
        </div>
      </div>

      {/* Main Leads / Audit Panel */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 lg:p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Lead Tracking &amp; Follow-Up</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Update follow-up status and notes without altering original call logs.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('leads')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                tab === 'leads' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              Leads
            </button>
            <button
              type="button"
              onClick={() => setTab('audit')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                tab === 'audit' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Audit Trail ({audit.length})
            </button>
          </div>
        </div>

        {tab === 'leads' ? (
          <>
            <div className="overflow-x-auto max-h-[560px]">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="text-left px-3 py-3 font-semibold whitespace-nowrap">Phone Number</th>
                    <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Last Missed</th>
                    <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Last Callback</th>
                    <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">First Connected</th>
                    <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Assigned Agent</th>
                    <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Recovery Agent</th>
                    <th className="text-right px-2.5 py-3 font-semibold whitespace-nowrap">Attempts</th>
                    <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Classification</th>
                    <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Follow-Up</th>
                    <th className="text-left px-2.5 py-3 font-semibold whitespace-nowrap">Notes</th>
                    <th className="text-right px-3 py-3 font-semibold whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading && !data ? (
                    <tr>
                      <td colSpan={11} className="py-10 text-center text-slate-400">
                        Loading leads...
                      </td>
                    </tr>
                  ) : (data?.items.length ?? 0) === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-10 text-center text-slate-400">
                        No leads found for current filters.
                      </td>
                    </tr>
                  ) : (
                    data?.items.map((lead) => (
                      <tr key={lead.caseKey} className="hover:bg-slate-50">
                        <td className="px-3 py-2.5 font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                          {lead.phoneDisplay}
                        </td>
                        <td className="px-2.5 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {lead.lastMissedCallDate} · {lead.lastMissedCallTime}
                        </td>
                        <td className="px-2.5 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {lead.lastCallbackDate
                            ? `${lead.lastCallbackDate} · ${lead.lastCallbackTime}`
                            : '—'}
                        </td>
                        <td className="px-2.5 py-2.5 font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                          {lead.connectedDate
                            ? `${lead.connectedDate} · ${lead.connectedTime}`
                            : '—'}
                        </td>
                        <td className="px-2.5 py-2.5 text-slate-800 whitespace-nowrap">
                          {lead.leadOwner}
                        </td>
                        <td className="px-2.5 py-2.5 text-slate-700 whitespace-nowrap">
                          {lead.connectedBy ?? '—'}
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {lead.callbackAttempts}
                        </td>
                        <td
                          className={`px-2.5 py-2.5 font-semibold whitespace-nowrap ${
                            lead.classification === 'Recovered'
                              ? 'text-emerald-700'
                              : lead.classification === 'Lost'
                              ? 'text-red-700'
                              : 'text-orange-700'
                          }`}
                        >
                          {lead.classification}
                        </td>
                        <td className="px-2.5 py-2.5 text-slate-800 whitespace-nowrap font-medium">
                          {lead.followUpStatus}
                        </td>
                        <td className="px-2.5 py-2.5 text-slate-500 max-w-[180px] truncate">
                          {lead.notes || '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onInspectCase(lead)}
                            className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700 font-medium cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Manage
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
          </>
        ) : (
          <div className="overflow-x-auto max-h-[520px]">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Timestamp</th>
                  <th className="text-left px-3 py-3 font-semibold">Phone</th>
                  <th className="text-left px-3 py-3 font-semibold">Action</th>
                  <th className="text-left px-3 py-3 font-semibold">Status Change</th>
                  <th className="text-left px-3 py-3 font-semibold">Notes</th>
                  <th className="text-left px-4 py-3 font-semibold">Updated By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {audit.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      No manual lead follow-up updates have been recorded yet.
                    </td>
                  </tr>
                ) : (
                  audit.map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {new Date(a.createdAt).toLocaleString('en-IN', {
                          timeZone: 'Asia/Kolkata',
                        })}
                      </td>
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-900">
                        {a.phoneNormalized}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-slate-800">{a.action}</td>
                      <td className="px-3 py-2.5 text-slate-700">
                        {a.previousStatus ?? '—'} → <span className="font-semibold">{a.newStatus}</span>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 max-w-[260px] truncate">
                        {a.newNotes || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">{a.updatedBy}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
