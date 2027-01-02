import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Filter,
  Info,
  RotateCcw,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { CentralDashboardPayload, FilterParams } from '../../shared/constants.ts';
import { triggerExport } from '../lib/api.ts';
import { formatAvgRecoverySeconds } from '../lib/overviewReportImage.ts';

interface RecoveryAnalyticsViewProps {
  report: CentralDashboardPayload | null;
  loading: boolean;
  filters: FilterParams;
  recoveryWindowHours: number;
  onChangeRecoveryWindow: (hours: number) => void;
  onApplyFilters: (next: FilterParams) => void;
  onResetFilters: () => void;
}

const WINDOW_OPTIONS = [
  { value: 6, label: '6 Hours' },
  { value: 12, label: '12 Hours' },
  { value: 24, label: '24 Hours (Default)' },
  { value: 48, label: '48 Hours' },
  { value: 72, label: '72 Hours' },
  { value: 168, label: '7 Days (168h)' },
];

export default function RecoveryAnalyticsView({
  report,
  loading,
  filters,
  recoveryWindowHours,
  onChangeRecoveryWindow,
  onApplyFilters,
  onResetFilters,
}: RecoveryAnalyticsViewProps) {
  const [draftStartDate, setDraftStartDate] = useState(filters.startDate ?? '');
  const [draftEndDate, setDraftEndDate] = useState(filters.endDate ?? '');
  const [subTab, setSubTab] = useState<'agents' | 'trends' | 'quality'>('agents');

  const handleApply = () => {
    onApplyFilters({
      ...filters,
      startDate: draftStartDate || undefined,
      endDate: draftEndDate || undefined,
    });
  };

  if (loading && !report) {
    return (
      <div className="space-y-4">
        <div className="h-28 bg-slate-100 border border-slate-200 rounded-lg animate-pulse" />
        <div className="h-72 bg-slate-100 border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  if (!report) return null;

  const rs = report.recoverySummary;

  return (
    <div className="space-y-5">
      {/* Header & Configurable Recovery Window */}
      <section className="border border-slate-300 rounded-lg bg-white overflow-hidden">
        <div className="bg-[#0f2744] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold tracking-wide text-white uppercase">
              Recovery Analysis &amp; Data Quality Diagnostics
            </h2>
            <p className="text-[11px] text-blue-200 mt-0.5">
              Post-period connected events are included · Unsuccessful callbacks never count as recovery · {report.activePeriodLabel}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => triggerExport('recovery-analysis', 'xlsx', filters)}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-emerald-200 bg-emerald-950/60 border border-emerald-700 rounded hover:bg-emerald-900/60 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export Recovery (Excel)
            </button>
            <button
              type="button"
              onClick={() => triggerExport('data-quality', 'csv', filters)}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-white bg-slate-800 border border-slate-600 rounded hover:bg-slate-700 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export Diagnostics (CSV)
            </button>
          </div>
        </div>

        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Start Date</label>
            <input
              type="date"
              value={draftStartDate}
              onChange={(e) => setDraftStartDate(e.target.value)}
              className="h-8 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">End Date</label>
            <input
              type="date"
              value={draftEndDate}
              onChange={(e) => setDraftEndDate(e.target.value)}
              className="h-8 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Recovery Window
            </label>
            <select
              value={recoveryWindowHours}
              onChange={(e) => onChangeRecoveryWindow(Number(e.target.value))}
              className="h-8 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
            >
              {WINDOW_OPTIONS.map((w) => (
                <option key={w.value} value={w.value}>
                  {w.label}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={handleApply}
            className="inline-flex items-center gap-1.5 h-8 px-3.5 text-xs font-semibold text-white bg-[#0f2744] hover:bg-slate-800 rounded-md cursor-pointer"
          >
            <Filter className="w-3.5 h-3.5" />
            Apply
          </button>
          <button
            type="button"
            onClick={onResetFilters}
            className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
        </div>
      </section>

      {/* Recovery KPI Row */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-300 rounded-lg p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Actual Unique Missed</div>
          <div className="text-xl font-bold font-mono tabular-nums text-red-700 mt-1">
            {rs.actualUniqueMissed.toLocaleString()}
          </div>
        </div>
        <div className="bg-white border border-slate-300 rounded-lg p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Recovered Unique</div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {rs.recoveredUnique.toLocaleString()}
          </div>
          {rs.postPeriodRecoveredCount > 0 && (
            <div className="text-[10px] text-slate-500 mt-0.5">
              +{rs.postPeriodRecoveredCount} after period end
            </div>
          )}
        </div>
        <div className="bg-white border border-slate-300 rounded-lg p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Lost Unique</div>
          <div className="text-xl font-bold font-mono tabular-nums text-red-700 mt-1">
            {rs.lostUnique.toLocaleString()}
          </div>
          {rs.pendingWithinWindow > 0 && (
            <div className="text-[10px] text-slate-500 mt-0.5">
              {rs.pendingWithinWindow} within {report.recoveryWindowHours}h window
            </div>
          )}
        </div>
        <div className="bg-white border border-slate-300 rounded-lg p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Recovery %</div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {rs.recoveryPct === null ? 'N/A' : `${rs.recoveryPct.toFixed(1)}%`}
          </div>
        </div>
        <div className="bg-white border border-slate-300 rounded-lg p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Lost %</div>
          <div className="text-xl font-bold font-mono tabular-nums text-red-700 mt-1">
            {rs.lostPct === null ? 'N/A' : `${rs.lostPct.toFixed(1)}%`}
          </div>
        </div>
        <div className="bg-white border border-slate-300 rounded-lg p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Avg Recovery Time</div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {formatAvgRecoverySeconds(rs.avgRecoverySeconds)}
          </div>
        </div>
      </div>

      {/* Cumulative Recovery Buckets */}
      <section className="bg-white border border-slate-300 rounded-lg overflow-hidden">
        <div className="bg-[#0f2744] px-5 py-2.5 flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wide text-white">
            Cumulative Recovery Buckets (First Connected − First Missed)
          </h3>
          <span className="text-[11px] text-blue-200 font-mono">
            Recovered ({rs.recoveredUnique}) + Lost ({rs.lostUnique}) = {rs.actualUniqueMissed}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse min-w-[720px]">
            <thead className="bg-slate-100 border-b border-slate-300">
              <tr className="text-[11px] font-bold uppercase text-slate-700">
                {rs.cumulativeBuckets.map((b) => (
                  <th key={b.minutes} className="px-3 py-2.5 text-right border-r border-slate-200">
                    {b.label}
                  </th>
                ))}
                <th className="px-3 py-2.5 text-right">Above 60 Min</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                {rs.cumulativeBuckets.map((b) => (
                  <td key={b.minutes} className="px-3 py-3 text-right border-r border-slate-100 font-mono tabular-nums">
                    <div className="text-sm font-bold text-emerald-700">{b.count}</div>
                    <div className="text-[10px] text-slate-500">
                      {b.pct === null ? 'N/A' : `${b.pct.toFixed(1)}%`}
                    </div>
                  </td>
                ))}
                <td className="px-3 py-3 text-right font-mono tabular-nums">
                  <div className="text-sm font-bold text-slate-700">{rs.above60Count}</div>
                  <div className="text-[10px] text-slate-500">
                    {rs.above60Pct === null ? 'N/A' : `${rs.above60Pct.toFixed(1)}%`}
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Sub-navigation tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/80 rounded-lg">
        {[
          { id: 'agents', label: 'Missed Agent vs Recovery Agent' },
          { id: 'trends', label: 'Daily & Hourly Trends' },
          { id: 'quality', label: 'Data Quality Diagnostics (9 Checks)' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id as typeof subTab)}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
              subTab === t.id ? 'bg-[#0f2744] text-white' : 'text-slate-700 hover:bg-white/60'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab === 'agents' && (
        <div className="space-y-5">
          <section className="bg-white border border-slate-300 rounded-lg overflow-hidden">
            <div className="bg-[#0f2744] px-5 py-2.5 flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wide text-white">
                Agent Recovery Performance (Cumulative Buckets by Recovery Agent)
              </h3>
              <span className="text-[11px] text-blue-200">
                Missed Call Owner vs Connecting Recovery Agent
              </span>
            </div>
            <div className="overflow-x-auto max-h-[600px]">
              <table className="w-full text-xs border-collapse min-w-[1060px]">
                <thead className="bg-slate-100 sticky top-0 z-10 border-b border-slate-300 text-[10px] font-bold uppercase text-slate-700">
                  <tr>
                    <th className="px-4 py-3 text-left border-r border-slate-200 sticky left-0 bg-slate-100">
                      Agent Name
                    </th>
                    <th className="px-2.5 py-3 text-right border-r border-slate-200">Missed Owner</th>
                    <th className="px-2.5 py-3 text-right border-r border-slate-200">Owner Recovered</th>
                    <th className="px-2.5 py-3 text-right border-r border-slate-200 text-emerald-800">
                      As Recovery Agent
                    </th>
                    <th className="px-2.5 py-3 text-right border-r border-slate-200 text-emerald-800">
                      Avg Time
                    </th>
                    <th className="px-2 py-3 text-right border-r border-slate-200">5m</th>
                    <th className="px-2 py-3 text-right border-r border-slate-200">10m</th>
                    <th className="px-2 py-3 text-right border-r border-slate-200">15m</th>
                    <th className="px-2 py-3 text-right border-r border-slate-200">20m</th>
                    <th className="px-2 py-3 text-right border-r border-slate-200">25m</th>
                    <th className="px-2 py-3 text-right border-r border-slate-200">30m</th>
                    <th className="px-2 py-3 text-right border-r border-slate-200">60m</th>
                    <th className="px-2 py-3 text-right">&gt;60m</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {report.recoveryAgentRows.map((r, idx) => (
                    <tr
                      key={r.agentName}
                      className={r.isUnassignedRow ? 'bg-orange-50/70' : idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}
                    >
                      <td className="px-4 py-2 border-r border-slate-200 font-semibold whitespace-nowrap sticky left-0 bg-inherit">
                        {r.agentName}
                      </td>
                      <td className="px-2.5 py-2 text-right border-r border-slate-100 font-mono tabular-nums text-red-700">
                        {r.missedCustomersOwned}
                      </td>
                      <td className="px-2.5 py-2 text-right border-r border-slate-100 font-mono tabular-nums text-slate-700">
                        {r.recoveredAsMissedOwner}
                      </td>
                      <td className="px-2.5 py-2 text-right border-r border-slate-100 font-mono tabular-nums font-bold text-emerald-700">
                        {r.recoveredAsRecoveryAgent}
                      </td>
                      <td className="px-2.5 py-2 text-right border-r border-slate-100 font-mono tabular-nums text-emerald-700">
                        {formatAvgRecoverySeconds(r.avgRecoverySecondsAsRecoveryAgent)}
                      </td>
                      <td className="px-2 py-2 text-right border-r border-slate-100 font-mono tabular-nums">{r.rec5}</td>
                      <td className="px-2 py-2 text-right border-r border-slate-100 font-mono tabular-nums">{r.rec10}</td>
                      <td className="px-2 py-2 text-right border-r border-slate-100 font-mono tabular-nums">{r.rec15}</td>
                      <td className="px-2 py-2 text-right border-r border-slate-100 font-mono tabular-nums">{r.rec20}</td>
                      <td className="px-2 py-2 text-right border-r border-slate-100 font-mono tabular-nums">{r.rec25}</td>
                      <td className="px-2 py-2 text-right border-r border-slate-100 font-mono tabular-nums">{r.rec30}</td>
                      <td className="px-2 py-2 text-right border-r border-slate-100 font-mono tabular-nums">{r.rec60}</td>
                      <td className="px-2 py-2 text-right font-mono tabular-nums text-slate-600">{r.recAbove60}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-[#0f2744] text-white font-extrabold border-t-2 border-slate-400">
                  <tr>
                    <td className="px-4 py-2.5 border-r border-slate-700 sticky left-0 bg-[#0f2744]">TEAM TOTAL</td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-700 font-mono text-red-300">
                      {report.recoveryAgentTotal.missedCustomersOwned}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-700 font-mono">
                      {report.recoveryAgentTotal.recoveredAsMissedOwner}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-700 font-mono text-emerald-300">
                      {report.recoveryAgentTotal.recoveredAsRecoveryAgent}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-700 font-mono text-emerald-300">
                      {formatAvgRecoverySeconds(report.recoveryAgentTotal.avgRecoverySecondsAsRecoveryAgent)}
                    </td>
                    <td className="px-2 py-2.5 text-right border-r border-slate-700 font-mono">{report.recoveryAgentTotal.rec5}</td>
                    <td className="px-2 py-2.5 text-right border-r border-slate-700 font-mono">{report.recoveryAgentTotal.rec10}</td>
                    <td className="px-2 py-2.5 text-right border-r border-slate-700 font-mono">{report.recoveryAgentTotal.rec15}</td>
                    <td className="px-2 py-2.5 text-right border-r border-slate-700 font-mono">{report.recoveryAgentTotal.rec20}</td>
                    <td className="px-2 py-2.5 text-right border-r border-slate-700 font-mono">{report.recoveryAgentTotal.rec25}</td>
                    <td className="px-2 py-2.5 text-right border-r border-slate-700 font-mono">{report.recoveryAgentTotal.rec30}</td>
                    <td className="px-2 py-2.5 text-right border-r border-slate-700 font-mono">{report.recoveryAgentTotal.rec60}</td>
                    <td className="px-2 py-2.5 text-right font-mono">{report.recoveryAgentTotal.recAbove60}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          {report.crossAgentPairs.length > 0 && (
            <section className="bg-white border border-slate-300 rounded-lg overflow-hidden">
              <div className="bg-slate-100 px-5 py-2.5 border-b border-slate-300 text-xs font-bold uppercase text-slate-800">
                Missed Call Agent → Recovery Agent Pairs (Top {report.crossAgentPairs.length})
              </div>
              <div className="overflow-x-auto max-h-72">
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-4 py-2 text-left font-semibold">Missed Call Agent</th>
                      <th className="px-4 py-2 text-left font-semibold">Recovery Agent</th>
                      <th className="px-4 py-2 text-right font-semibold">Customers Recovered</th>
                      <th className="px-4 py-2 text-right font-semibold">Avg Recovery Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.crossAgentPairs.map((pair) => (
                      <tr key={`${pair.missedCallAgent}-${pair.recoveryAgent}`}>
                        <td className="px-4 py-2 font-medium text-slate-800">{pair.missedCallAgent}</td>
                        <td className="px-4 py-2 font-semibold text-emerald-700">{pair.recoveryAgent}</td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums font-bold">{pair.count}</td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-600">
                          {formatAvgRecoverySeconds(pair.avgRecoverySeconds)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}

      {subTab === 'trends' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-300 rounded-lg p-5">
            <h3 className="text-sm font-bold text-[#0f2744] mb-3">Daily Missed &amp; Recovered Trend</h3>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={report.overallDay} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="dateLabel" tick={{ fontSize: 10, fill: '#475569' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line type="monotone" dataKey="totalMissedCalls" name="Missed Events" stroke="#dc2626" strokeWidth={2} />
                  <Line type="monotone" dataKey="recoveredCount" name="Recovered Unique" stroke="#16a34a" strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white border border-slate-300 rounded-lg p-5">
            <h3 className="text-sm font-bold text-[#0f2744] mb-3">Hourly Incoming vs Missed Calls (IST)</h3>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={report.overallHour} margin={{ top: 8, right: 12, left: -12, bottom: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="hourRangeLabel" tick={{ fontSize: 9, fill: '#475569' }} angle={-35} textAnchor="end" interval={1} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="totalIncomingCalls" name="Incoming Calls" fill="#64748b" />
                  <Bar dataKey="totalMissedCalls" name="Missed Events" fill="#dc2626" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {subTab === 'quality' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {report.dataQualityDiagnostics.map((diag) => (
              <div
                key={diag.id}
                className={`bg-white border rounded-lg p-4 space-y-2 ${
                  diag.severity === 'error'
                    ? 'border-red-300 bg-red-50/40'
                    : diag.severity === 'warning'
                    ? 'border-amber-300 bg-amber-50/40'
                    : 'border-emerald-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                    {diag.severity === 'ok' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : diag.severity === 'error' ? (
                      <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                    ) : (
                      <Info className="w-4 h-4 text-amber-600 shrink-0" />
                    )}
                    {diag.label}
                  </div>
                  <span
                    className={`font-mono tabular-nums text-sm font-extrabold ${
                      diag.severity === 'error'
                        ? 'text-red-700'
                        : diag.severity === 'warning'
                        ? 'text-amber-800'
                        : 'text-emerald-700'
                    }`}
                  >
                    {diag.count.toLocaleString()}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">{diag.detail}</p>
                {diag.samples.length > 0 && (
                  <div className="pt-1 border-t border-slate-200/70 text-[10px] font-mono text-slate-700 break-all">
                    Samples: {diag.samples.join(', ')}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
