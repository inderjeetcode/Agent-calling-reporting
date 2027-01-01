import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Clock,
  ClipboardList,
  Database,
  LayoutDashboard,
  Menu,
  PhoneCall,
  PhoneForwarded,
  PhoneMissed,
  Settings,
  ShieldCheck,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type {
  DashboardPayload,
  ExclusiveBucket,
  FilterParams,
  MissedCallCase,
} from '../shared/constants.ts';
import {
  apiGetDashboard,
  apiLoadSampleData,
  getPresetRange,
  type DrilldownQueryOptions,
} from './lib/api.ts';
import AgentPerformanceView from './components/AgentPerformanceView.tsx';
import CallbackManagementView from './components/CallbackManagementView.tsx';
import CallRecordsView from './components/CallRecordsView.tsx';
import CaseDetailDrawer from './components/CaseDetailDrawer.tsx';
import DataQualityView from './components/DataQualityView.tsx';
import GlobalFiltersBar from './components/GlobalFiltersBar.tsx';
import ImportHistoryView from './components/ImportHistoryView.tsx';
import KpiDrilldownDrawer from './components/KpiDrilldownDrawer.tsx';
import LeadTrackingView from './components/LeadTrackingView.tsx';
import MissedCallDetailsView from './components/MissedCallDetailsView.tsx';
import OverviewView from './components/OverviewView.tsx';
import RecoveryAnalyticsView from './components/RecoveryAnalyticsView.tsx';
import SettingsView from './components/SettingsView.tsx';

type NavId =
  | 'overview'
  | 'agents'
  | 'missed'
  | 'leads'
  | 'callbacks'
  | 'analytics'
  | 'records'
  | 'quality'
  | 'imports'
  | 'settings';

const NAV_ITEMS: { id: NavId; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Overview Dashboard', icon: LayoutDashboard },
  { id: 'agents', label: 'Agent Wise Performance', icon: Users },
  { id: 'missed', label: 'Missed Call Details', icon: PhoneMissed },
  { id: 'leads', label: 'Lead Tracking', icon: ClipboardList },
  { id: 'callbacks', label: 'Callback Management', icon: PhoneForwarded },
  { id: 'analytics', label: 'Recovery Analytics', icon: Clock },
  { id: 'records', label: 'Call Records', icon: PhoneCall },
  { id: 'quality', label: 'Data Quality & Reconciliation', icon: ShieldCheck },
  { id: 'imports', label: 'Import History', icon: Upload },
  { id: 'settings', label: 'Settings', icon: Settings },
];

function createDefaultFilters(): FilterParams {
  const range = getPresetRange('last30');
  return {
    ...range,
    startTime: '',
    endTime: '',
    agent: 'ALL',
    status: 'ALL',
    classification: 'ALL',
    bucket: 'ALL',
    department: 'ALL',
    phone: '',
  };
}

export default function App() {
  const [activeNav, setActiveNav] = useState<NavId>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [filters, setFilters] = useState<FilterParams>(() => createDefaultFilters());
  const [activePreset, setActivePreset] = useState('last30');
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshToken, setRefreshToken] = useState(0);
  const [inspectedCase, setInspectedCase] = useState<MissedCallCase | null>(null);
  const [drilldownQuery, setDrilldownQuery] = useState<DrilldownQueryOptions | null>(null);
  const [showSampleNotice, setShowSampleNotice] = useState(true);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiGetDashboard(filters);
      setDashboard(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard, refreshToken]);

  const triggerRefresh = () => setRefreshToken((n) => n + 1);

  const handleFilterChange = (next: FilterParams, preset?: string) => {
    setFilters(next);
    if (preset) setActivePreset(preset);
  };

  const handleResetFilters = () => {
    setFilters(createDefaultFilters());
    setActivePreset('last30');
  };

  const handleSelectBucket = (bucket: ExclusiveBucket) => {
    setFilters((prev) => ({ ...prev, bucket, classification: 'ALL', page: 1 }));
    setActiveNav('missed');
  };

  const activeNavMeta = NAV_ITEMS.find((n) => n.id === activeNav) ?? NAV_ITEMS[0];

  const sidebarContent = (
    <div className="flex flex-col h-full bg-slate-900 text-slate-200">
      <div className="px-5 py-5 border-b border-slate-800 flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2 text-white font-bold text-base tracking-tight">
            <Activity className="w-4 h-4 text-blue-400" />
            PulseLine MIS
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">MaxPetZ Hospitals Pvt. Ltd.</div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1 text-slate-400 hover:text-white"
          aria-label="Close navigation menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Primary Navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeNav === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveNav(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md text-xs font-medium text-left transition-colors cursor-pointer ${
                active
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
              {item.id === 'quality' &&
                dashboard &&
                dashboard.dataQuality.unmappedAgents.length > 0 && (
                  <span className="ml-auto text-[10px] font-mono tabular-nums text-orange-300">
                    {dashboard.dataQuality.unmappedAgents.length}
                  </span>
                )}
            </button>
          );
        })}
      </nav>

      <div className="px-5 py-4 border-t border-slate-800 text-[11px] text-slate-400">
        <div>Missed Call Recovery MIS</div>
        <div className="mt-0.5 text-slate-500">21 Approved Agents · IST</div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full shadow-2xl">{sidebarContent}</div>
          <div className="flex-1 bg-slate-900/50" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 lg:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 -ml-1.5 text-slate-600 hover:text-slate-900"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base font-bold text-slate-900 truncate whitespace-nowrap">
              {activeNavMeta.label}
            </h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {dashboard && (
              <span className="hidden md:inline text-xs text-slate-500 tabular-nums whitespace-nowrap">
                {dashboard.activePeriodLabel}
              </span>
            )}
            <button
              type="button"
              onClick={() => setActiveNav('imports')}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Import Data
            </button>
          </div>
        </header>

        {dashboard?.hasSampleData && showSampleNotice && (
          <div className="bg-blue-50 border-b border-blue-200 px-4 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-blue-900">
            <span>
              Viewing MaxPetZ 28-day sample dataset for exploration. Upload your real MyOperator CSV/XLSX exports in Import History or clear sample data in Settings.
            </span>
            <button
              type="button"
              onClick={() => setShowSampleNotice(false)}
              className="text-blue-700 hover:text-blue-900 font-medium cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeNav !== 'overview' && activeNav !== 'imports' && activeNav !== 'settings' && (
          <GlobalFiltersBar
            filters={filters}
            departments={dashboard?.settings.departments ?? ['OPD', 'Emergency', 'IPD', 'Reception', 'Hyderabad', 'Night Shift', 'General']}
            activePeriodLabel={dashboard?.activePeriodLabel ?? ''}
            activePreset={activePreset}
            onChange={handleFilterChange}
            onReset={handleResetFilters}
          />
        )}

        <main className="flex-1 p-4 lg:p-6">
          {error && (
            <div className="mb-4 p-4 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {error}
            </div>
          )}

          {loading && !dashboard ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="h-[124px] bg-white border border-slate-200 rounded-lg animate-pulse" />
                ))}
              </div>
              <div className="h-64 bg-white border border-slate-200 rounded-lg animate-pulse" />
            </div>
          ) : dashboard && dashboard.totalStoredRecords === 0 && activeNav !== 'imports' && activeNav !== 'settings' ? (
            <div className="bg-white border border-slate-200 rounded-lg p-10 text-center max-w-xl mx-auto mt-8">
              <BarChart3 className="w-10 h-10 text-slate-400 mx-auto mb-3" />
              <h2 className="text-base font-semibold text-slate-900">No Calling Data Imported Yet</h2>
              <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                Upload your MyOperator Call Records or Missed Call Details export (CSV or Excel XLSX), or load the 28-day MaxPetZ sample dataset to inspect all dashboards immediately.
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setActiveNav('imports')}
                  className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import CSV / Excel
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await apiLoadSampleData();
                    setShowSampleNotice(true);
                    triggerRefresh();
                  }}
                  className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  <Database className="w-3.5 h-3.5" />
                  Load Sample Dataset
                </button>
              </div>
            </div>
          ) : (
            dashboard && (
              <>
                {activeNav === 'overview' && (
                  <OverviewView
                    filters={filters}
                    onApplyFilters={(next) => handleFilterChange(next, 'custom')}
                    onResetFilters={handleResetFilters}
                    onInspectCase={setInspectedCase}
                    refreshToken={refreshToken}
                  />
                )}
                {activeNav === 'agents' && (
                  <AgentPerformanceView
                    data={dashboard}
                    filters={filters}
                    onInspectCase={setInspectedCase}
                  />
                )}
                {activeNav === 'missed' && (
                  <MissedCallDetailsView
                    filters={filters}
                    refreshToken={refreshToken}
                    onInspectCase={setInspectedCase}
                  />
                )}
                {activeNav === 'leads' && (
                  <LeadTrackingView
                    filters={filters}
                    repeatCallerCount={dashboard.charts.repeatSummary.repeatCallers}
                    refreshToken={refreshToken}
                    onInspectCase={setInspectedCase}
                  />
                )}
                {activeNav === 'callbacks' && (
                  <CallbackManagementView
                    dashboard={dashboard}
                    filters={filters}
                    refreshToken={refreshToken}
                    onInspectCase={setInspectedCase}
                  />
                )}
                {activeNav === 'analytics' && (
                  <RecoveryAnalyticsView
                    data={dashboard}
                    filters={filters}
                    onInspectCase={setInspectedCase}
                    onOpenSettings={() => setActiveNav('settings')}
                    onOpenDrilldown={setDrilldownQuery}
                  />
                )}
                {activeNav === 'records' && (
                  <CallRecordsView filters={filters} refreshToken={refreshToken} />
                )}
                {activeNav === 'quality' && (
                  <DataQualityView
                    data={dashboard}
                    filters={filters}
                    onDataUpdated={triggerRefresh}
                  />
                )}
                {activeNav === 'imports' && (
                  <ImportHistoryView
                    refreshToken={refreshToken}
                    onImportComplete={triggerRefresh}
                  />
                )}
                {activeNav === 'settings' && (
                  <SettingsView settings={dashboard.settings} onUpdated={triggerRefresh} />
                )}
              </>
            )
          )}
        </main>
      </div>

      <KpiDrilldownDrawer
        query={drilldownQuery}
        filters={filters}
        activePeriodLabel={dashboard?.activePeriodLabel ?? ''}
        onClose={() => setDrilldownQuery(null)}
        onInspectCase={setInspectedCase}
      />

      <CaseDetailDrawer
        item={inspectedCase}
        onClose={() => setInspectedCase(null)}
        onSaved={() => triggerRefresh()}
      />
    </div>
  );
}
