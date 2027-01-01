import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Camera,
  Check,
  Download,
  Eye,
  Search,
  Trophy,
  X,
} from 'lucide-react';
import type {
  AgentPerformanceRow,
  DashboardPayload,
  FilterParams,
  MissedCallCase,
} from '../../shared/constants.ts';
import { apiGetMissedCalls, triggerExport } from '../lib/api.ts';
import {
  copyAgentMatrixAsImage,
  triggerPngDownload,
  type MatrixViewMode,
} from '../lib/agentMatrixImage.ts';

interface AgentPerformanceViewProps {
  data: DashboardPayload;
  filters: FilterParams;
  onInspectCase: (item: MissedCallCase) => void;
}

type SortKey =
  | 'agentName'
  | 'totalCalls'
  | 'incomingMissedEvents'
  | 'incomingReceivedEvents'
  | 'outgoingConnectedEvents'
  | 'outgoingUnsuccessfulEvents'
  | 'totalMissedCalls'
  | 'uniqueCasesRecovered'
  | 'recoveryRate'
  | 'lostLeads'
  | 'slaBreachedCount';

type RankingMetric =
  | 'recoveryRate'
  | 'within5'
  | 'avgRecoveryMinutes'
  | 'lostLeadRate'
  | 'slaAchievementRate'
  | 'overallScore';

const RANKING_OPTIONS: { id: RankingMetric; label: string }[] = [
  { id: 'recoveryRate', label: 'Recovery Rate' },
  { id: 'within5', label: 'Calls Within 5 Min' },
  { id: 'avgRecoveryMinutes', label: 'Avg Recovery Time' },
  { id: 'lostLeadRate', label: 'Lost Lead %' },
  { id: 'slaAchievementRate', label: 'SLA Compliance' },
  { id: 'overallScore', label: 'Overall Score (Weighted)' },
];

export default function AgentPerformanceView({
  data,
  filters,
  onInspectCase,
}: AgentPerformanceViewProps) {
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<MatrixViewMode>('activity');
  const [sortBy, setSortBy] = useState<SortKey>('incomingMissedEvents');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [rankingMetric, setRankingMetric] = useState<RankingMetric>('recoveryRate');

  const [selectedAgent, setSelectedAgent] = useState<AgentPerformanceRow | null>(null);
  const [agentHistory, setAgentHistory] = useState<MissedCallCase[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const [copyingImage, setCopyingImage] = useState(false);
  const [copyNotice, setCopyNotice] = useState<{
    status: 'copied' | 'downloaded' | 'error';
    message: string;
    fileName?: string;
    blob?: Blob;
  } | null>(null);

  const handleSort = (key: SortKey) => {
    if (sortBy === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(key);
      setSortDir(key === 'agentName' ? 'asc' : 'desc');
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortBy !== key) return <ArrowUpDown className="w-3 h-3 text-slate-400 inline ml-1" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-blue-600 inline ml-1" />
    ) : (
      <ArrowDown className="w-3 h-3 text-blue-600 inline ml-1" />
    );
  };

  const sortedAllAgents = useMemo(() => {
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...data.agentPerformance].sort((a, b) => {
      if (sortBy === 'agentName') return a.agentName.localeCompare(b.agentName) * dir;
      return (a[sortBy] - b[sortBy]) * dir;
    });
  }, [data.agentPerformance, sortBy, sortDir]);

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortedAllAgents.filter((r) =>
      q
        ? r.agentName.toLowerCase().includes(q) || (r.extension && r.extension.includes(q))
        : true
    );
  }, [sortedAllAgents, search]);

  const handleCopyAsImage = async () => {
    setCopyingImage(true);
    setCopyNotice(null);
    try {
      const result = await copyAgentMatrixAsImage(data, sortedAllAgents, filters, viewMode);
      setCopyNotice({
        status: result.status,
        message: result.message,
        fileName: result.fileName,
        blob: result.blob,
      });
    } catch (err) {
      setCopyNotice({
        status: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to generate the performance matrix image.',
      });
    } finally {
      setCopyingImage(false);
    }
  };

  const rankedAgents = useMemo(() => {
    const qualified = data.agentPerformance.filter((a) => {
      if (!a.sufficientData) return false;
      if (rankingMetric === 'avgRecoveryMinutes') return a.avgRecoveryMinutes !== null;
      if (rankingMetric === 'overallScore') return a.overallScore !== null;
      return true;
    });
    const insufficient = data.agentPerformance.filter((a) => !qualified.includes(a));

    const sortedQualified = [...qualified].sort((a, b) => {
      switch (rankingMetric) {
        case 'recoveryRate':
          return b.recoveryRate - a.recoveryRate || b.totalMissedCalls - a.totalMissedCalls;
        case 'within5':
          return b.within5 - a.within5 || b.recoveryRate - a.recoveryRate;
        case 'avgRecoveryMinutes':
          return (a.avgRecoveryMinutes ?? 9999) - (b.avgRecoveryMinutes ?? 9999);
        case 'lostLeadRate':
          return a.lostLeadRate - b.lostLeadRate || b.totalMissedCalls - a.totalMissedCalls;
        case 'slaAchievementRate':
          return b.slaAchievementRate - a.slaAchievementRate;
        case 'overallScore':
          return (b.overallScore ?? 0) - (a.overallScore ?? 0);
      }
    });
    return { sortedQualified, insufficient };
  }, [data.agentPerformance, rankingMetric]);

  const openAgentHistory = async (row: AgentPerformanceRow) => {
    setSelectedAgent(row);
    setHistoryLoading(true);
    try {
      const res = await apiGetMissedCalls({ ...filters, agent: row.agentName, page: 1, pageSize: 50 });
      setAgentHistory(res.items);
    } catch {
      setAgentHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  };

  const t = data.teamTotal;
  const er = data.dataQuality.eventReconciliation;
  const rr = data.dataQuality.recoveryReconciliation;
  const w = data.settings.scoreWeights;

  return (
    <div className="space-y-6">
      {/* Main Agent-Wise Performance Matrix */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 lg:p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Agent-Wise Performance Matrix ({data.agentPerformance.length} Attributed Agents)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Every call event is attributed to the agent extracted from MyOperator User Detail (including extensions and non-roster agents).{' '}
              <strong className="text-slate-700">Unique Recovered</strong> credits the actual connecting agent.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center p-0.5 bg-slate-100 rounded-md">
              <button
                type="button"
                onClick={() => setViewMode('activity')}
                className={`px-2.5 py-1.5 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                  viewMode === 'activity' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Activity &amp; Recovery
              </button>
              <button
                type="button"
                onClick={() => setViewMode('buckets')}
                className={`px-2.5 py-1.5 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                  viewMode === 'buckets' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Recovery Time Buckets
              </button>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search agent or ext..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-9 pl-8 pr-3 text-xs border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 w-44"
              />
            </div>

            <button
              type="button"
              onClick={() => triggerExport('agent-performance', 'csv', filters)}
              className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>

            <button
              type="button"
              onClick={() => triggerExport('agent-performance', 'xlsx', filters)}
              className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export Excel
            </button>

            <button
              type="button"
              disabled={copyingImage}
              onClick={handleCopyAsImage}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap shadow-sm cursor-pointer"
            >
              {copyNotice?.status === 'copied' && !copyingImage ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Camera className="w-3.5 h-3.5" />
              )}
              {copyingImage ? 'Capturing...' : 'Copy as Image'}
            </button>
          </div>
        </div>

        {copyNotice && (
          <div
            role="status"
            className={`px-4 lg:px-5 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs ${
              copyNotice.status === 'copied'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : copyNotice.status === 'downloaded'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            <span className="font-medium">{copyNotice.message}</span>
            <div className="flex items-center gap-3 shrink-0">
              {copyNotice.blob && copyNotice.fileName && (
                <button
                  type="button"
                  onClick={() => triggerPngDownload(copyNotice.blob!, copyNotice.fileName!)}
                  className="underline font-semibold hover:opacity-80 cursor-pointer"
                >
                  Download PNG
                </button>
              )}
              <button
                type="button"
                onClick={() => setCopyNotice(null)}
                className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
                aria-label="Dismiss notification"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        <div className="overflow-x-auto max-h-[640px]">
          {viewMode === 'activity' ? (
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-200 text-slate-700">
                <tr>
                  <th
                    onClick={() => handleSort('agentName')}
                    className="sticky left-0 z-20 bg-slate-100 text-left px-3 py-3 font-semibold whitespace-nowrap cursor-pointer border-r border-slate-200 min-w-[195px]"
                  >
                    Agent Name{renderSortIcon('agentName')}
                  </th>
                  <th onClick={() => handleSort('totalCalls')} className="text-right px-2.5 py-2 font-semibold whitespace-nowrap cursor-pointer">
                    <div>Total Call</div>
                    <div className="text-[10px] font-normal text-slate-500">Events{renderSortIcon('totalCalls')}</div>
                  </th>
                  <th onClick={() => handleSort('incomingMissedEvents')} className="text-right px-2.5 py-2 font-semibold whitespace-nowrap cursor-pointer">
                    <div>Incoming</div>
                    <div className="text-[10px] font-normal text-slate-500">Missed Ev.{renderSortIcon('incomingMissedEvents')}</div>
                  </th>
                  <th onClick={() => handleSort('incomingReceivedEvents')} className="text-right px-2.5 py-2 font-semibold whitespace-nowrap cursor-pointer">
                    <div>Incoming</div>
                    <div className="text-[10px] font-normal text-slate-500">Received Ev.{renderSortIcon('incomingReceivedEvents')}</div>
                  </th>
                  <th onClick={() => handleSort('outgoingConnectedEvents')} className="text-right px-2.5 py-2 font-semibold whitespace-nowrap cursor-pointer">
                    <div>Outgoing</div>
                    <div className="text-[10px] font-normal text-slate-500">Connected Ev.{renderSortIcon('outgoingConnectedEvents')}</div>
                  </th>
                  <th onClick={() => handleSort('outgoingUnsuccessfulEvents')} className="text-right px-2.5 py-2 font-semibold whitespace-nowrap cursor-pointer border-r border-slate-200">
                    <div>Outgoing</div>
                    <div className="text-[10px] font-normal text-slate-500">Unsucc. Ev.{renderSortIcon('outgoingUnsuccessfulEvents')}</div>
                  </th>
                  <th onClick={() => handleSort('totalMissedCalls')} className="text-right px-2.5 py-2 font-semibold whitespace-nowrap cursor-pointer">
                    <div>Unique Missed</div>
                    <div className="text-[10px] font-normal text-slate-500">Assigned{renderSortIcon('totalMissedCalls')}</div>
                  </th>
                  <th
                    onClick={() => handleSort('uniqueCasesRecovered')}
                    title="Credited to the actual connecting agent"
                    className="text-right px-2.5 py-2 font-semibold whitespace-nowrap cursor-pointer"
                  >
                    <div>Unique Rec.</div>
                    <div className="text-[10px] font-normal text-slate-500">By Agent{renderSortIcon('uniqueCasesRecovered')}</div>
                  </th>
                  <th
                    onClick={() => handleSort('recoveryRate')}
                    title="Assigned cases recovered (by owner or peer) ÷ Unique Missed Cases Assigned"
                    className="text-right px-2.5 py-2 font-semibold whitespace-nowrap cursor-pointer"
                  >
                    <div>Recovery</div>
                    <div className="text-[10px] font-normal text-slate-500">Rate{renderSortIcon('recoveryRate')}</div>
                  </th>
                  <th onClick={() => handleSort('lostLeads')} className="text-right px-2.5 py-2 font-semibold whitespace-nowrap cursor-pointer">
                    <div>Lost</div>
                    <div className="text-[10px] font-normal text-slate-500">Leads{renderSortIcon('lostLeads')}</div>
                  </th>
                  <th className="text-right px-2.5 py-2 font-semibold whitespace-nowrap">
                    <div>Pending</div>
                    <div className="text-[10px] font-normal text-slate-500">Verif.</div>
                  </th>
                  <th onClick={() => handleSort('slaBreachedCount')} className="text-right px-3 py-2 font-semibold whitespace-nowrap cursor-pointer">
                    <div>SLA</div>
                    <div className="text-[10px] font-normal text-slate-500">Breached{renderSortIcon('slaBreachedCount')}</div>
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {filteredAndSorted.map((row) => (
                  <tr key={row.agentName} className="hover:bg-blue-50/40 transition-colors group">
                    <td className="sticky left-0 z-10 bg-white group-hover:bg-blue-50/40 px-3 py-2.5 font-medium text-slate-900 whitespace-nowrap border-r border-slate-100">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div>{row.agentName}</div>
                          {(row.extension || !row.isApprovedRoster) && (
                            <div className="text-[10px] font-normal flex items-center gap-1.5 mt-0.5">
                              {row.extension && (
                                <span className="font-mono text-slate-500">ext. {row.extension}</span>
                              )}
                              {!row.isApprovedRoster && (
                                <span className="text-orange-700 font-medium">Non-roster</span>
                              )}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => openAgentHistory(row)}
                          title={`Inspect ${row.agentName}`}
                          className="p-1 text-slate-400 hover:text-blue-600 rounded cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-slate-700">
                      {row.totalCalls}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums font-semibold text-red-700">
                      {row.incomingMissedEvents}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums font-medium text-emerald-700">
                      {row.incomingReceivedEvents}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums font-medium text-emerald-700">
                      {row.outgoingConnectedEvents}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-orange-700 border-r border-slate-100">
                      {row.outgoingUnsuccessfulEvents}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {row.totalMissedCalls}
                    </td>
                    <td
                      title={`Assigned recovered (self or peer): ${row.assignedCasesRecovered} · Assisted peers: ${row.recoveredForOthersCount}`}
                      className="px-2.5 py-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700"
                    >
                      {row.uniqueCasesRecovered}
                    </td>
                    <td
                      className={`px-2.5 py-2.5 text-right font-mono tabular-nums font-semibold ${
                        row.totalMissedCalls === 0
                          ? 'text-slate-400'
                          : row.recoveryRate >= 75
                          ? 'text-emerald-700'
                          : row.recoveryRate >= 50
                          ? 'text-orange-700'
                          : 'text-red-700'
                      }`}
                    >
                      {row.totalMissedCalls > 0 ? `${row.recoveryRate.toFixed(1)}%` : '—'}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums font-medium text-red-700">
                      {row.lostLeads}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-orange-700">
                      {row.pendingRecovery}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums font-medium text-orange-700">
                      {row.slaBreachedCount}
                    </td>
                  </tr>
                ))}
              </tbody>

              <tfoot className="bg-slate-900 text-white font-semibold">
                <tr>
                  <td className="sticky left-0 z-20 bg-slate-900 px-3 py-3 border-r border-slate-700 whitespace-nowrap">
                    TEAM TOTAL ({data.agentPerformance.length} Agents)
                  </td>
                  <td className="px-2.5 py-3 text-right font-mono tabular-nums">{t.totalCalls}</td>
                  <td className="px-2.5 py-3 text-right font-mono tabular-nums text-red-300">{t.incomingMissedEvents}</td>
                  <td className="px-2.5 py-3 text-right font-mono tabular-nums text-emerald-300">{t.incomingReceivedEvents}</td>
                  <td className="px-2.5 py-3 text-right font-mono tabular-nums text-emerald-300">{t.outgoingConnectedEvents}</td>
                  <td className="px-2.5 py-3 text-right font-mono tabular-nums text-orange-300 border-r border-slate-700">{t.outgoingUnsuccessfulEvents}</td>
                  <td className="px-2.5 py-3 text-right font-mono tabular-nums">{t.totalMissedCalls}</td>
                  <td className="px-2.5 py-3 text-right font-mono tabular-nums text-emerald-300">{t.uniqueCasesRecovered}</td>
                  <td className="px-2.5 py-3 text-right font-mono tabular-nums text-emerald-300">{t.recoveryRate.toFixed(1)}%</td>
                  <td className="px-2.5 py-3 text-right font-mono tabular-nums text-red-300">{t.lostLeads}</td>
                  <td className="px-2.5 py-3 text-right font-mono tabular-nums text-orange-300">{t.pendingRecovery}</td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-orange-300">{t.slaBreachedCount}</td>
                </tr>
              </tfoot>
            </table>
          ) : (
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-200 text-slate-700">
                <tr>
                  <th onClick={() => handleSort('agentName')} className="sticky left-0 z-20 bg-slate-100 text-left px-3 py-3 font-semibold whitespace-nowrap cursor-pointer border-r border-slate-200 min-w-[185px]">
                    Agent Name{renderSortIcon('agentName')}
                  </th>
                  <th onClick={() => handleSort('totalCalls')} className="text-right px-2 py-3 font-semibold whitespace-nowrap cursor-pointer">Total Events</th>
                  <th onClick={() => handleSort('totalMissedCalls')} className="text-right px-2 py-3 font-semibold whitespace-nowrap cursor-pointer">Assigned Cases</th>
                  <th className="text-right px-2 py-2 font-semibold whitespace-nowrap"><div>5 Min</div><div className="text-[10px] font-normal text-slate-500">0–5m</div></th>
                  <th className="text-right px-2 py-2 font-semibold whitespace-nowrap"><div>10 Min</div><div className="text-[10px] font-normal text-slate-500">&gt;5–10m</div></th>
                  <th className="text-right px-2 py-2 font-semibold whitespace-nowrap"><div>15 Min</div><div className="text-[10px] font-normal text-slate-500">&gt;10–15m</div></th>
                  <th className="text-right px-2 py-2 font-semibold whitespace-nowrap"><div>20 Min</div><div className="text-[10px] font-normal text-slate-500">&gt;15–20m</div></th>
                  <th className="text-right px-2 py-2 font-semibold whitespace-nowrap"><div>25 Min</div><div className="text-[10px] font-normal text-slate-500">&gt;20–25m</div></th>
                  <th className="text-right px-2 py-2 font-semibold whitespace-nowrap"><div>30 Min</div><div className="text-[10px] font-normal text-slate-500">&gt;25–30m</div></th>
                  <th className="text-right px-2 py-2 font-semibold whitespace-nowrap"><div>60 Min</div><div className="text-[10px] font-normal text-slate-500">&gt;30–60m</div></th>
                  <th className="text-right px-2 py-2 font-semibold whitespace-nowrap"><div>&gt;60 Min</div><div className="text-[10px] font-normal text-slate-500">After 1h</div></th>
                  <th onClick={() => handleSort('lostLeads')} className="text-right px-2 py-3 font-semibold whitespace-nowrap cursor-pointer">Lost Leads</th>
                  <th onClick={() => handleSort('uniqueCasesRecovered')} className="text-right px-2 py-3 font-semibold whitespace-nowrap cursor-pointer">Credited Rec.</th>
                  <th onClick={() => handleSort('recoveryRate')} className="text-right px-2 py-3 font-semibold whitespace-nowrap cursor-pointer">Recovery %</th>
                  <th onClick={() => handleSort('slaBreachedCount')} className="text-right px-3 py-3 font-semibold whitespace-nowrap cursor-pointer">SLA Breached</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAndSorted.map((row) => (
                  <tr key={row.agentName} className="hover:bg-blue-50/40 transition-colors">
                    <td className="sticky left-0 z-10 bg-white px-3 py-2.5 font-medium text-slate-900 whitespace-nowrap border-r border-slate-100">
                      <span>{row.agentName}</span>
                      {row.extension && <span className="ml-1.5 text-[10px] font-mono text-slate-500">ext. {row.extension}</span>}
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums text-slate-700">{row.totalCalls}</td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">{row.totalMissedCalls}</td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums text-emerald-700">{row.ex5}</td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums text-slate-700">{row.ex10}</td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums text-slate-700">{row.ex15}</td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums text-slate-700">{row.ex20}</td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums text-slate-700">{row.ex25}</td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums text-slate-700">{row.ex30}</td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums text-slate-700">{row.ex60}</td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums text-slate-600">{row.exAfter60}</td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums font-medium text-red-700">{row.lostLeads}</td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700">{row.uniqueCasesRecovered}</td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-800">
                      {row.totalMissedCalls > 0 ? `${row.recoveryRate.toFixed(1)}%` : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums font-medium text-orange-700">{row.slaBreachedCount}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-900 text-white font-semibold">
                <tr>
                  <td className="sticky left-0 z-20 bg-slate-900 px-3 py-3 border-r border-slate-700 whitespace-nowrap">
                    TEAM TOTAL ({data.agentPerformance.length} Agents)
                  </td>
                  <td className="px-2 py-3 text-right font-mono tabular-nums">{t.totalCalls}</td>
                  <td className="px-2 py-3 text-right font-mono tabular-nums">{t.totalMissedCalls}</td>
                  <td className="px-2 py-3 text-right font-mono tabular-nums text-emerald-300">{t.ex5}</td>
                  <td className="px-2 py-3 text-right font-mono tabular-nums">{t.ex10}</td>
                  <td className="px-2 py-3 text-right font-mono tabular-nums">{t.ex15}</td>
                  <td className="px-2 py-3 text-right font-mono tabular-nums">{t.ex20}</td>
                  <td className="px-2 py-3 text-right font-mono tabular-nums">{t.ex25}</td>
                  <td className="px-2 py-3 text-right font-mono tabular-nums">{t.ex30}</td>
                  <td className="px-2 py-3 text-right font-mono tabular-nums">{t.ex60}</td>
                  <td className="px-2 py-3 text-right font-mono tabular-nums">{t.exAfter60}</td>
                  <td className="px-2 py-3 text-right font-mono tabular-nums text-red-300">{t.lostLeads}</td>
                  <td className="px-2 py-3 text-right font-mono tabular-nums text-emerald-300">{t.uniqueCasesRecovered}</td>
                  <td className="px-2 py-3 text-right font-mono tabular-nums text-emerald-300">{t.recoveryRate.toFixed(1)}%</td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-orange-300">{t.slaBreachedCount}</td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>

        {/* Dual Reconciliation Footer */}
        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 grid grid-cols-1 lg:grid-cols-2 gap-2 text-[11px] text-slate-700 tabular-nums">
          <div>
            <strong className={er.passed ? 'text-emerald-700' : 'text-red-700'}>
              EVENT RECONCILIATION ({er.passed ? 'PASS' : 'CHECK'}):
            </strong>{' '}
            Total Missed Events ({er.totalMissedEvents}) = Sum Across Agents ({er.sumAgentMissedEvents})
          </div>
          <div className="lg:text-right">
            <strong className={rr.passed ? 'text-emerald-700' : 'text-red-700'}>
              RECOVERY RECONCILIATION ({rr.passed ? 'PASS' : 'CHECK'}):
            </strong>{' '}
            Unique Cases ({rr.uniqueMissedCases}) = Recovered ({rr.uniqueRecoveredCases}) + Lost ({rr.uniqueLostCases}) + Pending ({rr.pendingVerificationCases})
          </div>
        </div>
      </section>

      {/* Agent Performance Ranking */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 lg:p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Trophy className="w-4 h-4 text-blue-600" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">Agent Performance Ranking</h2>
              <p className="text-xs text-slate-500">
                Overall Score weights: Recovery {w.recoveryRate}% · SLA {w.slaCompliance}% · Fast Recovery {w.fastRecovery}% · Low Lost Lead {w.lowLostRate}% (min {data.settings.minSampleForRanking} assigned cases)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {RANKING_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRankingMetric(opt.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                  rankingMetric === opt.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold w-14">Rank</th>
                <th className="text-left px-3 py-2.5 font-semibold">Agent Name</th>
                <th className="text-right px-3 py-2.5 font-semibold">Assigned</th>
                <th className="text-right px-3 py-2.5 font-semibold">Credited Rec.</th>
                <th className="text-right px-3 py-2.5 font-semibold">≤5m</th>
                <th className="text-right px-3 py-2.5 font-semibold">Recovery %</th>
                <th className="text-right px-3 py-2.5 font-semibold">SLA %</th>
                <th className="text-right px-3 py-2.5 font-semibold">Lost %</th>
                <th className="text-right px-3 py-2.5 font-semibold">Avg Time</th>
                <th className="text-right px-4 py-2.5 font-semibold">Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rankedAgents.sortedQualified.map((row, idx) => (
                <tr key={row.agentName} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono tabular-nums font-bold text-slate-900">#{idx + 1}</td>
                  <td className="px-3 py-2.5 font-medium text-slate-900">{row.agentName}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">{row.totalMissedCalls}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700">{row.uniqueCasesRecovered}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700">{row.within5}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700">{row.recoveryRate.toFixed(1)}%</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-blue-700">{row.slaAchievementRate.toFixed(1)}%</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-red-700">{row.lostLeadRate.toFixed(1)}%</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">{row.avgRecoveryMinutes !== null ? `${row.avgRecoveryMinutes.toFixed(1)}m` : '—'}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900">{row.overallScore !== null ? row.overallScore.toFixed(1) : '—'}</td>
                </tr>
              ))}
              {rankedAgents.insufficient.length > 0 && (
                <>
                  <tr className="bg-slate-50">
                    <td colSpan={10} className="px-4 py-2 text-[11px] text-slate-500 font-medium">
                      Insufficient volume for ranked standing (&lt; {data.settings.minSampleForRanking} assigned cases)
                    </td>
                  </tr>
                  {rankedAgents.insufficient.map((row) => (
                    <tr key={row.agentName} className="text-slate-400">
                      <td className="px-4 py-2 font-mono">—</td>
                      <td className="px-3 py-2">{row.agentName}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{row.totalMissedCalls}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{row.uniqueCasesRecovered}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{row.within5}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{row.totalMissedCalls > 0 ? `${row.recoveryRate.toFixed(1)}%` : '—'}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{row.totalMissedCalls > 0 ? `${row.slaAchievementRate.toFixed(1)}%` : '—'}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{row.totalMissedCalls > 0 ? `${row.lostLeadRate.toFixed(1)}%` : '—'}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{row.avgRecoveryMinutes !== null ? `${row.avgRecoveryMinutes.toFixed(1)}m` : '—'}</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums">—</td>
                    </tr>
                  ))}
                </>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Agent Detail Drawer */}
      {selectedAgent && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40" role="dialog" aria-modal="true">
          <div className="w-full max-w-xl bg-white h-full shadow-2xl flex flex-col">
            <div className="p-5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {selectedAgent.agentName}
                  {selectedAgent.extension ? ` (ext. ${selectedAgent.extension})` : ''} — Missed Call History
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  {selectedAgent.incomingMissedEvents} missed events · {selectedAgent.incomingReceivedEvents} received events · {selectedAgent.totalMissedCalls} assigned cases · {selectedAgent.uniqueCasesRecovered} credited recoveries
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAgent(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
                aria-label="Close drawer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 divide-y divide-slate-100">
              {historyLoading ? (
                <div className="py-12 text-center text-xs text-slate-500">Loading history...</div>
              ) : agentHistory.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">No missed-call cases assigned in this period.</div>
              ) : (
                agentHistory.map((item) => (
                  <button
                    key={item.caseKey}
                    type="button"
                    onClick={() => onInspectCase(item)}
                    className="w-full text-left py-3 px-2 hover:bg-slate-50 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono font-semibold text-slate-900 tabular-nums">{item.phoneDisplay}</span>
                      <span
                        className={`text-[11px] font-semibold ${
                          item.classification === 'Recovered'
                            ? 'text-emerald-700'
                            : item.classification === 'Lost'
                            ? 'text-red-700'
                            : 'text-orange-700'
                        }`}
                      >
                        {item.classification} · {item.exclusiveBucket}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                      <span>{item.missedCallDate} {item.missedCallTime} · {item.repeatMissedCalls + 1} missed ev.</span>
                      <span>
                        {item.connectedBy
                          ? `Connected by ${item.connectedBy}${item.recoverySource === 'incoming_received' ? ' (In)' : item.recoverySource === 'outgoing_callback' ? ' (Out)' : ''}`
                          : `${item.callbackAttempts} attempt(s)`}
                      </span>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
