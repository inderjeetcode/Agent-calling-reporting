import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DashboardPayload, FilterParams, MissedCallCase } from '../../shared/constants.ts';
import { triggerExport, type DrilldownQueryOptions } from '../lib/api.ts';

interface RecoveryAnalyticsViewProps {
  data: DashboardPayload;
  filters: FilterParams;
  onInspectCase: (item: MissedCallCase) => void;
  onOpenSettings: () => void;
  onOpenDrilldown: (opts: DrilldownQueryOptions) => void;
}

type RepeatFilter = 'all' | '2plus' | '3plus' | '5plus' | 'never' | 'recovered';

export default function RecoveryAnalyticsView({
  data,
  filters,
  onInspectCase,
  onOpenSettings,
  onOpenDrilldown,
}: RecoveryAnalyticsViewProps) {
  const [subTab, setSubTab] = useState<'charts' | 'sla' | 'repeat' | 'historical'>('charts');
  const [repeatFilter, setRepeatFilter] = useState<RepeatFilter>('2plus');
  const [histMode, setHistMode] = useState<'daily' | 'weekly' | 'monthly'>('daily');

  const { charts, sla, repeatCallers, historical } = data;

  const filteredRepeatCallers = useMemo(() => {
    return repeatCallers.filter((r) => {
      if (repeatFilter === '2plus') return r.totalMissedCalls >= 2;
      if (repeatFilter === '3plus') return r.totalMissedCalls >= 3;
      if (repeatFilter === '5plus') return r.totalMissedCalls >= 5;
      if (repeatFilter === 'never') return !r.successfullyConnected;
      if (repeatFilter === 'recovered') return r.successfullyConnected;
      return true;
    });
  }, [repeatCallers, repeatFilter]);

  const histRows = historical[histMode];

  return (
    <div className="space-y-5">
      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          {[
            { id: 'charts', label: '9 Analytics Graphs' },
            { id: 'sla', label: `SLA Monitoring (${sla.thresholdMinutes}m)` },
            { id: 'repeat', label: `Repeat Callers (${charts.repeatSummary.repeatCallers})` },
            { id: 'historical', label: 'Daily & Historical Reports' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id as typeof subTab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                subTab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() =>
            triggerExport(
              subTab === 'sla'
                ? 'sla-performance'
                : subTab === 'repeat'
                ? 'repeat-callers'
                : subTab === 'historical'
                ? 'daily-historical'
                : 'recovery-analysis',
              'xlsx',
              filters
            )
          }
          className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-white bg-blue-600 rounded hover:bg-blue-700 cursor-pointer whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          Export Report (Excel)
        </button>
      </div>

      {subTab === 'charts' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Graph 1 */}
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-slate-900">1. Missed vs Recovered vs Lost</h3>
            <p className="text-xs text-slate-500 mb-3">Selected period vs previous equivalent period</p>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.overallRecovery} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="connected" name="Recovered" stackId="a" fill="#16a34a" />
                  <Bar dataKey="lost" name="Lost" stackId="a" fill="#dc2626" />
                  <Bar dataKey="pending" name="Pending" stackId="a" fill="#ea580c" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Graph 2 */}
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-slate-900">2. Recovery Time Distribution</h3>
            <p className="text-xs text-slate-500 mb-3">Exclusive time buckets for connected calls</p>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.recoveryDistribution} margin={{ top: 8, right: 12, left: -12, bottom: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="bucket" tick={{ fontSize: 10, fill: '#475569' }} angle={-20} textAnchor="end" interval={0} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip />
                  <Bar dataKey="count" name="Calls" radius={[3, 3, 0, 0]}>
                    {charts.recoveryDistribution.map((entry, idx) => (
                      <Cell key={entry.bucket} fill={idx === 0 ? '#16a34a' : idx <= 2 ? '#22c55e' : idx <= 5 ? '#2563eb' : '#64748b'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Graph 3 */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 lg:col-span-2">
            <h3 className="text-sm font-semibold text-slate-900">3. Agent-wise Missed Calls (21 Approved Agents)</h3>
            <p className="text-xs text-slate-500 mb-3">Unique missed-call cases by assigned lead owner</p>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.agentMissedCalls} margin={{ top: 8, right: 16, left: -12, bottom: 32 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="agent" tick={{ fontSize: 10, fill: '#475569' }} angle={-35} textAnchor="end" interval={0} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip labelFormatter={(_l, p) => p?.[0]?.payload?.fullName ?? _l} />
                  <Bar dataKey="missed" name="Missed Calls" fill="#2563eb" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Graph 4 */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 lg:col-span-2">
            <h3 className="text-sm font-semibold text-slate-900">4. Agent Recovery Performance</h3>
            <p className="text-xs text-slate-500 mb-3">Total Missed vs Recovered vs Lost across all 21 agents</p>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.agentRecoveryComparison} margin={{ top: 8, right: 16, left: -12, bottom: 32 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="agent" tick={{ fontSize: 10, fill: '#475569' }} angle={-35} textAnchor="end" interval={0} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip labelFormatter={(_l, p) => p?.[0]?.payload?.fullName ?? _l} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="recovered" name="Recovered" stackId="a" fill="#16a34a" />
                  <Bar dataKey="lost" name="Lost" stackId="a" fill="#dc2626" />
                  <Bar dataKey="pending" name="Pending" stackId="a" fill="#ea580c" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Graph 5 */}
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-slate-900">5. Hourly Missed Call Analysis (00:00–01:00 to 23:00–00:00)</h3>
            <p className="text-xs text-slate-500 mb-3">Actual incoming missed events per hour (never deduplicated) — click any bar to inspect</p>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.hourlyTrend} margin={{ top: 8, right: 12, left: -12, bottom: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="hour" tick={{ fontSize: 9, fill: '#475569' }} angle={-35} textAnchor="end" interval={1} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip
                    labelFormatter={(_l, p) =>
                      p?.[0]?.payload?.rangeLabel ? `${p[0].payload.rangeLabel} IST` : String(_l)
                    }
                  />
                  <Bar
                    dataKey="missed"
                    name="Incoming Missed Events"
                    fill="#dc2626"
                    radius={[3, 3, 0, 0]}
                    className="cursor-pointer"
                    onClick={(_barData, index) => {
                      const row = charts.hourlyTrend[index];
                      if (row) onOpenDrilldown({ kind: 'hourly_missed', hour: row.hourIndex });
                    }}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Graph 6 */}
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-slate-900">6. Daily Recovery Trend</h3>
            <p className="text-xs text-slate-500 mb-3">Daily missed calls and successful recoveries</p>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={charts.dailyTrend} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line type="monotone" dataKey="missed" name="Missed" stroke="#2563eb" strokeWidth={2} />
                  <Line type="monotone" dataKey="recovered" name="Recovered" stroke="#16a34a" strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Graph 7 */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 lg:col-span-2">
            <h3 className="text-sm font-semibold text-slate-900">7. Agent Recovery Rate Ranking (%)</h3>
            <p className="text-xs text-slate-500 mb-3">Recovery rate vs SLA achievement across agents</p>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={[...charts.recoveryRateByAgent].sort((a, b) => b.rate - a.rate)} margin={{ top: 8, right: 16, left: -12, bottom: 32 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="agent" tick={{ fontSize: 10, fill: '#475569' }} angle={-35} textAnchor="end" interval={0} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748b' }} unit="%" />
                  <Tooltip formatter={(v) => `${v}%`} labelFormatter={(_l, p) => p?.[0]?.payload?.fullName ?? _l} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="rate" name="Recovery %" fill="#16a34a" radius={[2, 2, 0, 0]} />
                  <Bar dataKey="slaRate" name="SLA %" fill="#2563eb" radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Graph 8 */}
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-slate-900">8. SLA Performance (Within vs Breached)</h3>
            <p className="text-xs text-slate-500 mb-3">SLA target: {sla.thresholdMinutes} minutes from first missed call</p>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.slaSplit} margin={{ top: 8, right: 12, left: -12, bottom: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip />
                  <Bar dataKey="value" name="Cases" radius={[3, 3, 0, 0]}>
                    {charts.slaSplit.map((entry) => (
                      <Cell key={entry.name} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Graph 9 */}
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-slate-900">9. Repeat Caller Frequency</h3>
            <p className="text-xs text-slate-500 mb-3">
              {charts.repeatSummary.repeatCallers} repeat callers · {charts.repeatSummary.totalRepeatEvents} repeat missed events
            </p>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.repeatSummary.categories} margin={{ top: 8, right: 12, left: -12, bottom: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip />
                  <Bar dataKey="count" name="Unique Phone Numbers" fill="#ea580c" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {subTab === 'sla' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between bg-white border border-slate-200 rounded-lg px-4 py-3 text-xs text-slate-600">
            <span>
              An SLA breach does <strong className="text-slate-900">not</strong> mark a lead as lost — breached cases can still recover later.
            </span>
            <button onClick={onOpenSettings} className="text-blue-600 font-medium hover:text-blue-700 cursor-pointer">
              Edit Threshold ({sla.thresholdMinutes} min)
            </button>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Within SLA</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">{sla.recoveredWithinSla}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Recovered After SLA</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-orange-700 mt-1">{sla.recoveredAfterSla}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Currently Breaching</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-red-700 mt-1">{sla.currentlyBreaching}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Pending (In SLA)</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-700 mt-1">{sla.stillPendingWithinSla}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">SLA Compliance</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-blue-700 mt-1">{sla.slaAchievementPct.toFixed(1)}%</div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-3">Daily SLA Compliance Trend (%)</h3>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={charts.dailyTrend} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#475569' }} />
                  <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip formatter={(v) => [`${v}%`, 'SLA Compliance']} />
                  <Line type="monotone" dataKey="slaPct" stroke="#2563eb" strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="p-4 border-b border-slate-200 font-semibold text-sm text-slate-900">
              SLA Breach Log ({sla.breaches.length})
            </div>
            <div className="overflow-x-auto max-h-[420px]">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-semibold">Phone Number</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Missed Time</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Lead Owner</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Elapsed / Recovery</th>
                    <th className="text-left px-3 py-2.5 font-semibold">SLA Status</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Classification</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sla.breaches.map((b) => (
                    <tr key={b.caseKey} onClick={() => onInspectCase(b)} className="hover:bg-orange-50/40 cursor-pointer">
                      <td className="px-4 py-2 font-mono text-blue-700 font-medium">{b.phoneDisplay}</td>
                      <td className="px-3 py-2 font-mono tabular-nums text-slate-600">{b.missedCallDate} · {b.missedCallTime}</td>
                      <td className="px-3 py-2">{b.leadOwner}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-orange-700 font-semibold">
                        {b.recoveryMinutes !== null ? `${b.recoveryMinutes.toFixed(1)}m` : `${b.elapsedMinutes}m`}
                      </td>
                      <td className={`px-3 py-2 font-medium ${b.slaStatus === 'Lost Lead' ? 'text-red-700' : 'text-orange-700'}`}>{b.slaStatus}</td>
                      <td className={`px-4 py-2 font-semibold ${b.classification === 'Recovered' ? 'text-emerald-700' : b.classification === 'Lost' ? 'text-red-700' : 'text-slate-600'}`}>{b.classification}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {subTab === 'repeat' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
            {[
              { id: '2plus', label: '2+ Missed Calls' },
              { id: '3plus', label: '3+ Missed Calls' },
              { id: '5plus', label: '5+ Missed Calls' },
              { id: 'never', label: 'Never Connected' },
              { id: 'recovered', label: 'Successfully Recovered' },
              { id: 'all', label: 'All Callers' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setRepeatFilter(f.id as RepeatFilter)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                  repeatFilter === f.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto max-h-[540px]">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">Phone Number</th>
                    <th className="text-right px-3 py-3 font-semibold">Raw Missed Events</th>
                    <th className="text-left px-3 py-3 font-semibold">First Missed</th>
                    <th className="text-left px-3 py-3 font-semibold">Latest Missed</th>
                    <th className="text-right px-3 py-3 font-semibold">Callbacks</th>
                    <th className="text-right px-3 py-3 font-semibold">Connections</th>
                    <th className="text-left px-3 py-3 font-semibold">Assigned Agent</th>
                    <th className="text-left px-4 py-3 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRepeatCallers.map((r) => (
                    <tr key={r.phoneNormalized} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono tabular-nums font-medium text-slate-900">{r.phoneDisplay}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-orange-700">{r.totalMissedCalls}</td>
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">{r.firstMissedLabel}</td>
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">{r.lastMissedLabel}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">{r.totalCallbackAttempts}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700">{r.successfulConnections}</td>
                      <td className="px-3 py-2.5">{r.assignedAgent}</td>
                      <td className={`px-4 py-2.5 font-semibold ${r.currentStatus === 'Recovered' ? 'text-emerald-700' : r.currentStatus === 'Lost' ? 'text-red-700' : 'text-orange-700'}`}>{r.currentStatus}</td>
                    </tr>
                  ))}
                  {filteredRepeatCallers.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-400">
                        No callers match this repeat filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {subTab === 'historical' && (
        <div className="space-y-4">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
            {(['daily', 'weekly', 'monthly'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setHistMode(m)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize cursor-pointer ${
                  histMode === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto max-h-[560px]">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">Period</th>
                    <th className="text-right px-3 py-3 font-semibold">Total Calls</th>
                    <th className="text-right px-3 py-3 font-semibold">Missed Calls</th>
                    <th className="text-right px-3 py-3 font-semibold">Connected</th>
                    <th className="text-right px-3 py-3 font-semibold">Lost</th>
                    <th className="text-right px-3 py-3 font-semibold">Pending</th>
                    <th className="text-right px-3 py-3 font-semibold">Recovery %</th>
                    <th className="text-right px-3 py-3 font-semibold">Avg Time</th>
                    <th className="text-right px-4 py-3 font-semibold">SLA %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {histRows.map((row) => (
                    <tr key={row.key} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">{row.label}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">{row.totalCalls}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold">{row.totalMissedCalls}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700">{row.successfullyConnected}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-red-700">{row.lostLeads}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-orange-700">{row.pendingVerification}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700">{row.recoveryRate.toFixed(1)}%</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {row.avgRecoveryMinutes !== null ? `${row.avgRecoveryMinutes.toFixed(1)}m` : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-blue-700">{row.slaCompliancePct.toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
