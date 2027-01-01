import { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DashboardPayload, MissedCallCase } from '../../shared/constants.ts';

interface SlaAndRepeatViewProps {
  data: DashboardPayload;
  onInspectCase: (item: MissedCallCase) => void;
  onOpenSettings: () => void;
}

export default function SlaAndRepeatView({
  data,
  onInspectCase,
  onOpenSettings,
}: SlaAndRepeatViewProps) {
  const [section, setSection] = useState<'sla' | 'repeat'>('sla');
  const { sla, repeatCallers, charts } = data;

  return (
    <div className="space-y-5">
      {/* Mode switch */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setSection('sla')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              section === 'sla' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            SLA Monitoring ({sla.thresholdMinutes}-Min Target)
          </button>
          <button
            type="button"
            onClick={() => setSection('repeat')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              section === 'repeat' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Repeat Caller Analysis ({charts.repeatSummary.repeatCallers})
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          className="text-xs font-medium text-blue-600 hover:text-blue-700 cursor-pointer"
        >
          Configure SLA Threshold ({sla.thresholdMinutes} min)
        </button>
      </div>

      {section === 'sla' ? (
        <>
          {/* SLA Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500 font-medium">Recovered Within SLA</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                {sla.recoveredWithinSla}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">≤ {sla.thresholdMinutes} minutes</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500 font-medium">Recovered After SLA</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-blue-700 mt-1">
                {sla.recoveredAfterSla}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">&gt; {sla.thresholdMinutes} minutes</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500 font-medium">Currently Breaching</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-red-700 mt-1">
                {sla.currentlyBreaching}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Unconnected &amp; overdue</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500 font-medium">Still Pending (In SLA)</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-orange-700 mt-1">
                {sla.stillPendingWithinSla}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Within {sla.thresholdMinutes} min</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500 font-medium">SLA Achievement</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {sla.slaAchievementPct.toFixed(1)}%
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Connected calls only</div>
            </div>
          </div>

          <p className="text-xs text-slate-600 bg-white border border-slate-200 rounded-md px-4 py-2.5">
            Policy note: A callback attempt does not count as SLA achievement unless a successful
            connection occurs within {sla.thresholdMinutes} minutes.
          </p>

          {/* Agent-wise SLA Performance Chart */}
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-1">
              Agent-wise SLA Achievement (%)
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              Percentage of each agent&apos;s missed calls successfully connected within{' '}
              {sla.thresholdMinutes} minutes
            </p>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.recoveryRateByAgent} margin={{ top: 8, right: 12, left: -12, bottom: 32 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis
                    dataKey="agent"
                    tick={{ fontSize: 10, fill: '#475569' }}
                    angle={-35}
                    textAnchor="end"
                    interval={0}
                  />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748b' }} unit="%" />
                  <Tooltip
                    formatter={(v) => [`${v}%`, 'SLA Achievement']}
                    labelFormatter={(_label, payload) => payload?.[0]?.payload?.fullName ?? _label}
                  />
                  <Bar dataKey="slaRate" name="SLA %" fill="#2563eb" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* SLA Breach Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="p-4 lg:p-5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                SLA Breach Table ({sla.breaches.length} cases)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Calls that crossed the {sla.thresholdMinutes}-minute SLA without a successful
                connection inside the window.
              </p>
            </div>
            <div className="overflow-x-auto max-h-[480px]">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">Phone Number</th>
                    <th className="text-left px-3 py-3 font-semibold">Missed Time (IST)</th>
                    <th className="text-left px-3 py-3 font-semibold">Lead Owner</th>
                    <th className="text-right px-3 py-3 font-semibold">Time Elapsed / Recovery</th>
                    <th className="text-left px-3 py-3 font-semibold">Last Callback Attempt</th>
                    <th className="text-left px-4 py-3 font-semibold">Current Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sla.breaches.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">
                        No SLA breaches in the selected reporting period.
                      </td>
                    </tr>
                  ) : (
                    sla.breaches.map((b) => (
                      <tr
                        key={b.caseKey}
                        onClick={() => onInspectCase(b)}
                        className="hover:bg-orange-50/40 cursor-pointer"
                      >
                        <td className="px-4 py-2.5 font-mono tabular-nums font-medium text-blue-700">
                          {b.phoneDisplay}
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-slate-700">
                          {b.missedCallDate} · {b.missedCallTime}
                        </td>
                        <td className="px-3 py-2.5 text-slate-800">{b.leadOwner}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-orange-700 font-semibold">
                          {b.recoveryMinutes !== null
                            ? `${b.recoveryMinutes.toFixed(1)} min (late)`
                            : `${Math.round(b.elapsedMinutes)} min elapsed`}
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600">
                          {b.lastCallbackDate
                            ? `${b.lastCallbackDate} · ${b.lastCallbackTime}`
                            : 'No callback'}
                        </td>
                        <td
                          className={`px-4 py-2.5 font-semibold ${
                            b.classification === 'Recovered'
                              ? 'text-emerald-700'
                              : b.classification === 'Lost'
                              ? 'text-red-700'
                              : 'text-orange-700'
                          }`}
                        >
                          {b.classification}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <>
          {/* Repeat Caller Categories */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {charts.repeatSummary.categories.map((cat) => (
              <div key={cat.label} className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="text-xs text-slate-500 font-medium">{cat.label}</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                  {cat.count}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">Unique phone numbers</div>
              </div>
            ))}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="p-4 lg:p-5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                Repeat Caller Directory ({repeatCallers.length} unique callers)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Repeat missed-call events are tracked separately from unique lead counts.
              </p>
            </div>
            <div className="overflow-x-auto max-h-[540px]">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">Phone Number</th>
                    <th className="text-right px-3 py-3 font-semibold">Total Missed Calls</th>
                    <th className="text-left px-3 py-3 font-semibold">Category</th>
                    <th className="text-left px-3 py-3 font-semibold">First Missed (IST)</th>
                    <th className="text-left px-3 py-3 font-semibold">Last Missed (IST)</th>
                    <th className="text-right px-3 py-3 font-semibold">Callback Attempts</th>
                    <th className="text-left px-3 py-3 font-semibold">Connected</th>
                    <th className="text-left px-3 py-3 font-semibold">Assigned Agent</th>
                    <th className="text-left px-4 py-3 font-semibold">Current Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {repeatCallers.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-slate-400">
                        No callers found for the selected filters.
                      </td>
                    </tr>
                  ) : (
                    repeatCallers.map((rc) => (
                      <tr key={rc.phoneNormalized} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono tabular-nums font-medium text-slate-900">
                          {rc.phoneDisplay}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-orange-700">
                          {rc.totalMissedCalls}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">{rc.category}</td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {rc.firstMissedLabel}
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {rc.lastMissedLabel}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {rc.totalCallbackAttempts}
                        </td>
                        <td
                          className={`px-3 py-2.5 font-medium ${
                            rc.successfullyConnected ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {rc.successfullyConnected ? 'Yes' : 'No'}
                        </td>
                        <td className="px-3 py-2.5 text-slate-800">{rc.assignedAgent}</td>
                        <td
                          className={`px-4 py-2.5 font-semibold ${
                            rc.currentStatus === 'Recovered'
                              ? 'text-emerald-700'
                              : rc.currentStatus === 'Lost'
                              ? 'text-red-700'
                              : 'text-orange-700'
                          }`}
                        >
                          {rc.currentStatus}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
