import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Link2 } from 'lucide-react';
import { APPROVED_AGENTS, type DashboardPayload, type FilterParams } from '../../shared/constants.ts';
import { apiMapAgent, triggerExport } from '../lib/api.ts';

interface DataQualityViewProps {
  data: DashboardPayload;
  filters: FilterParams;
  onDataUpdated: () => void;
}

export default function DataQualityView({ data, filters, onDataUpdated }: DataQualityViewProps) {
  const { dataQuality } = data;
  const [selectedMap, setSelectedMap] = useState<Record<string, string>>({});
  const [savingName, setSavingName] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  const handleMapAgent = async (rawName: string) => {
    const target = selectedMap[rawName];
    if (!target) return;
    setSavingName(rawName);
    setMessage('');
    try {
      await apiMapAgent(rawName, target);
      setMessage(`Mapped "${rawName}" to approved agent "${target}". Analytics recalculated.`);
      onDataUpdated();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Failed to map agent.');
    } finally {
      setSavingName(null);
    }
  };

  const er = dataQuality.eventReconciliation;
  const rr = dataQuality.recoveryReconciliation;
  const allOk = er.passed && rr.passed && dataQuality.exclusiveSumPassed;

  return (
    <div className="space-y-5">
      {/* Dual Reconciliation Verification Banner */}
      <div
        className={`rounded-lg border p-5 flex flex-wrap items-center justify-between gap-4 ${
          allOk ? 'bg-emerald-50 border-emerald-200' : 'bg-red-50 border-red-200'
        }`}
      >
        <div className="flex items-start gap-3">
          {allOk ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
          )}
          <div>
            <h2 className={`text-sm font-semibold ${allOk ? 'text-emerald-900' : 'text-red-900'}`}>
              {allOk
                ? 'Both Reconciliations Passed — Event Activity & Unique Recovery Cases Reconciled Independently'
                : 'Reconciliation Discrepancy Detected — Review Below'}
            </h2>
            <p className="text-xs text-slate-700 mt-0.5 tabular-nums">
              Event Reconciliation: Missed Events ({er.totalMissedEvents}) = Sum Across Agents ({er.sumAgentMissedEvents}) ·
              Recovery Reconciliation: Unique Cases ({rr.uniqueMissedCases}) = Recovered ({rr.uniqueRecoveredCases}) + Lost ({rr.uniqueLostCases}) + Pending ({rr.pendingVerificationCases})
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => triggerExport('data-quality', 'xlsx', filters)}
          className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          Export Quality Report
        </button>
      </div>

      {/* Explicit Side-by-Side Reconciliation Breakdown */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900">1. Event Reconciliation (Call Activity)</h3>
            <span className={`text-[11px] font-semibold ${er.passed ? 'text-emerald-700' : 'text-red-700'}`}>
              {er.passed ? 'PASS' : 'CHECK'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs tabular-nums">
            <div className="p-2.5 bg-slate-50 rounded">
              <div className="text-slate-500">Total Call Events</div>
              <div className="font-mono font-bold text-slate-900">{er.totalCallEvents}</div>
            </div>
            <div className="p-2.5 bg-slate-50 rounded">
              <div className="text-slate-500">Sum of Agent Call Events</div>
              <div className="font-mono font-bold text-slate-900">{er.sumAgentCallEvents}</div>
            </div>
            <div className="p-2.5 bg-slate-50 rounded">
              <div className="text-slate-500">Total Missed Events</div>
              <div className="font-mono font-bold text-red-700">{er.totalMissedEvents}</div>
            </div>
            <div className="p-2.5 bg-slate-50 rounded">
              <div className="text-slate-500">Sum Across Agents</div>
              <div className="font-mono font-bold text-red-700">{er.sumAgentMissedEvents}</div>
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900">2. Recovery Reconciliation (Unique Cases)</h3>
            <span className={`text-[11px] font-semibold ${rr.passed ? 'text-emerald-700' : 'text-red-700'}`}>
              {rr.passed ? 'PASS' : 'CHECK'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs tabular-nums">
            <div className="p-2.5 bg-slate-50 rounded">
              <div className="text-slate-500">Unique Missed Cases</div>
              <div className="font-mono font-bold text-blue-700">{rr.uniqueMissedCases}</div>
            </div>
            <div className="p-2.5 bg-slate-50 rounded">
              <div className="text-slate-500">Recovered + Lost + Pending</div>
              <div className="font-mono font-bold text-emerald-700">
                {rr.uniqueRecoveredCases} + {rr.uniqueLostCases} + {rr.pendingVerificationCases} = {rr.sumOutcomeCases}
              </div>
            </div>
            <div className="p-2.5 bg-slate-50 rounded">
              <div className="text-slate-500">Assigned Cases Sum</div>
              <div className="font-mono font-bold text-slate-900">{rr.sumAgentAssignedCases}</div>
            </div>
            <div className="p-2.5 bg-slate-50 rounded">
              <div className="text-slate-500">Credited Recoveries Sum</div>
              <div className="font-mono font-bold text-emerald-700">{rr.sumAgentCreditedRecoveries}</div>
            </div>
          </div>
        </div>
      </div>

      {/* All 12 Reconciliation & Data Quality Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
        {[
          { label: 'Total Raw Call Records', value: dataQuality.totalCallRecords, tone: 'text-slate-900' },
          { label: 'Unique Missed Call Cases', value: dataQuality.totalMissedCases, tone: 'text-blue-700' },
          { label: 'Total Missed Call Events', value: dataQuality.totalMissedEvents, tone: 'text-slate-900' },
          { label: 'Duplicate Records Prevented', value: dataQuality.duplicatePreventedTotal, tone: 'text-emerald-700' },
          { label: 'Total Callback Attempts', value: dataQuality.totalCallbackAttempts, tone: 'text-slate-900' },
          { label: 'Successful Recoveries', value: dataQuality.totalSuccessfulRecoveries, tone: 'text-emerald-700' },
          { label: 'Unmatched Callbacks', value: dataQuality.unmatchedCallbacks, tone: 'text-orange-700' },
          { label: 'Unmapped Agent Names', value: dataQuality.unmappedAgents.length, tone: 'text-orange-700' },
          { label: 'Unassigned Missed Cases', value: dataQuality.unassignedMissedCount, tone: 'text-orange-700' },
          { label: 'Invalid Phone Numbers', value: dataQuality.invalidPhoneCount, tone: 'text-red-700' },
          { label: 'Missing Timestamps', value: dataQuality.missingTimestampCount, tone: 'text-red-700' },
          { label: 'Pending Verification', value: Math.round(data.kpis.pendingRecovery.value), tone: 'text-orange-700' },
        ].map((m) => (
          <div key={m.label} className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-xs text-slate-500 font-medium">{m.label}</div>
            <div className={`text-2xl font-bold font-mono tabular-nums mt-1 ${m.tone}`}>
              {m.value.toLocaleString()}
            </div>
          </div>
        ))}
      </div>

      <p className="text-xs text-slate-600 bg-white border border-slate-200 rounded-md px-4 py-2.5">
        Metric separation: Call Events ({dataQuality.totalCallRecords}), Missed Call Events ({dataQuality.totalMissedEvents}), Unique Missed Cases ({dataQuality.totalMissedCases}), Callback Attempts ({dataQuality.totalCallbackAttempts}), and Successful Recoveries ({dataQuality.totalSuccessfulRecoveries}) are tracked independently and never conflated.
      </p>

      {message && (
        <div className="px-4 py-2.5 bg-blue-50 border border-blue-200 rounded-md text-xs text-blue-800 font-medium">
          {message}
        </div>
      )}

      {/* Unmapped Agents Resolution Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 lg:p-5 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">Non-Roster Agent Aliases</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Every call event is attributed directly to the agent extracted from MyOperator User Detail (including non-roster names and extensions). Optionally map aliases below to merge them into one of the 21 approved roster names.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-100 border-b border-slate-200 text-slate-700">
              <tr>
                <th className="text-left px-4 py-3 font-semibold">Unrecognized Raw Name</th>
                <th className="text-right px-3 py-3 font-semibold">Call Events</th>
                <th className="text-left px-3 py-3 font-semibold">Last Seen (IST)</th>
                <th className="text-left px-3 py-3 font-semibold">Map to Approved Agent</th>
                <th className="text-right px-4 py-3 font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {dataQuality.unmappedAgents.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-emerald-700 font-medium">
                    All agent names match the 21 approved agents.
                  </td>
                </tr>
              ) : (
                dataQuality.unmappedAgents.map((ua) => (
                  <tr key={ua.rawName} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-medium text-orange-800">{ua.rawName}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">{ua.count}</td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600">
                      {new Date(ua.lastSeenIso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </td>
                    <td className="px-3 py-2.5">
                      <select
                        value={selectedMap[ua.rawName] ?? ''}
                        onChange={(e) => setSelectedMap((prev) => ({ ...prev, [ua.rawName]: e.target.value }))}
                        className="h-8 px-2 text-xs border border-slate-200 rounded bg-white"
                      >
                        <option value="">Select approved agent...</option>
                        {APPROVED_AGENTS.map((a) => (
                          <option key={a} value={a}>{a}</option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        disabled={!selectedMap[ua.rawName] || savingName === ua.rawName}
                        onClick={() => handleMapAgent(ua.rawName)}
                        className="inline-flex items-center gap-1 h-8 px-3 text-xs font-medium text-white bg-blue-600 rounded hover:bg-blue-700 disabled:opacity-40 cursor-pointer"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        {savingName === ua.rawName ? 'Mapping...' : 'Map Agent'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {dataQuality.activeMappings.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">Saved Agent Alias Mappings</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="text-left px-4 py-2.5 font-semibold">Raw Name</th>
                  <th className="text-left px-3 py-2.5 font-semibold">Mapped Approved Agent</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dataQuality.activeMappings.map((m) => (
                  <tr key={m.rawName}>
                    <td className="px-4 py-2 text-slate-700">{m.rawName}</td>
                    <td className="px-3 py-2 font-medium text-emerald-700">{m.canonicalAgent}</td>
                    <td className="px-4 py-2 font-mono tabular-nums text-slate-500">
                      {new Date(m.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
