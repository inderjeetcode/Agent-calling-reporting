import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Clock,
  History,
  Layers,
  LayoutDashboard,
  Lock,
  Menu,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import type {
  CentralDashboardPayload,
  FilterParams,
  MissedCallCase,
} from '../shared/constants.ts';
import {
  apiGetCentralDashboard,
  getPresetRange,
  setInMemoryAdminToken,
} from './lib/api.ts';
import type { OverallViewMode } from './lib/overviewReportImage.ts';
import { ReportImageProvider, useReportImage } from './context/ReportImageContext.tsx';
import AdminAuthModal from './components/AdminAuthModal.tsx';
import CaseDetailDrawer from './components/CaseDetailDrawer.tsx';
import ImportHistoryView from './components/ImportHistoryView.tsx';
import OverviewView from './components/OverviewView.tsx';
import RecoveryAnalyticsView from './components/RecoveryAnalyticsView.tsx';

function HeaderSelectTablesButton() {
  const { selectedCount, setSelectorOpen } = useReportImage();
  return (
    <button
      type="button"
      onClick={() => setSelectorOpen(true)}
      className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] lg:min-h-[32px] lg:h-8 px-3 text-xs font-semibold border rounded-md whitespace-nowrap cursor-pointer transition-colors ${
        selectedCount > 0
          ? 'text-[#0f2744] bg-blue-50 border-blue-400 hover:bg-blue-100'
          : 'text-slate-700 bg-white border-slate-300 hover:bg-slate-50'
      }`}
      title="Select one or multiple tables to copy or download as a combined PNG"
    >
      <Layers className="w-3.5 h-3.5 shrink-0" />
      <span>Select Tables{selectedCount > 0 ? ` (${selectedCount})` : ''}</span>
    </button>
  );
}

type NavId = 'dashboard' | 'import' | 'history' | 'recovery';

const NAV_ITEMS: { id: NavId; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Main Dashboard', icon: LayoutDashboard },
  { id: 'import', label: 'Data Import', icon: Upload },
  { id: 'history', label: 'Import History', icon: History },
  { id: 'recovery', label: 'Recovery Analysis', icon: Clock },
];

function createDefaultFilters(): FilterParams {
  const range = getPresetRange('last30');
  return {
    ...range,
    startTime: '',
    endTime: '',
  };
}

export default function App() {
  const [activeNav, setActiveNav] = useState<NavId>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [filters, setFilters] = useState<FilterParams>(() => createDefaultFilters());
  const [overallMode, setOverallMode] = useState<OverallViewMode>('day');
  const [recoveryWindowHours, setRecoveryWindowHours] = useState(24);
  const [report, setReport] = useState<CentralDashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshToken, setRefreshToken] = useState(0);
  const [inspectedCase, setInspectedCase] = useState<MissedCallCase | null>(null);

  // Admin token stored strictly in React memory (never localStorage/sessionStorage)
  const [adminToken, setAdminToken] = useState('');
  const [adminModal, setAdminModal] = useState<{
    open: boolean;
    actionLabel: string;
    pendingAction: (() => void | Promise<void>) | null;
  }>({ open: false, actionLabel: '', pendingAction: null });

  const loadCentralDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await apiGetCentralDashboard(filters, recoveryWindowHours);
      setReport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }, [filters, recoveryWindowHours]);

  useEffect(() => {
    loadCentralDashboard();
  }, [loadCentralDashboard, refreshToken]);

  const triggerRefresh = () => setRefreshToken((n) => n + 1);

  const handleResetFilters = () => {
    setFilters(createDefaultFilters());
  };

  const requireAdminAuth = (actionLabel: string, onReady: () => void | Promise<void>) => {
    if (adminToken) {
      void onReady();
      return;
    }
    setAdminModal({ open: true, actionLabel, pendingAction: onReady });
  };

  const handleAuthenticated = (token: string) => {
    setInMemoryAdminToken(token);
    setAdminToken(token);
    const pending = adminModal.pendingAction;
    setAdminModal({ open: false, actionLabel: '', pendingAction: null });
    if (pending) {
      void pending();
    }
  };

  const handleLockAdmin = () => {
    setInMemoryAdminToken('');
    setAdminToken('');
  };

  const activeNavMeta = NAV_ITEMS.find((n) => n.id === activeNav) ?? NAV_ITEMS[0];

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0f2744] text-slate-200">
      <div className="px-4 sm:px-5 py-4 sm:py-5 border-b border-slate-700/70 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-white font-bold text-base tracking-tight">
            <Activity className="w-4 h-4 text-blue-400 shrink-0" />
            <span className="truncate">PulseLine MIS</span>
          </div>
          <div className="text-[11px] text-blue-200/80 mt-0.5 truncate">MaxPetZ Hospitals Pvt. Ltd.</div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center rounded-md text-slate-300 hover:text-white hover:bg-slate-800/70 cursor-pointer shrink-0"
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
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 min-h-[44px] lg:min-h-0 rounded-md text-sm lg:text-xs font-semibold text-left transition-colors cursor-pointer ${
                active
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-200 hover:bg-slate-800/80 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="px-4 sm:px-5 py-4 border-t border-slate-700/70 text-[11px] text-slate-300">
        <div>Missed Call Recovery MIS</div>
        <div className="mt-0.5 text-slate-400">21 Approved Agents · IST</div>
      </div>
    </div>
  );

  return (
    <ReportImageProvider
      report={report}
      filters={filters}
      overallMode={overallMode}
      recoveryWindowHours={recoveryWindowHours}
    >
    <div className="min-h-screen w-full max-w-full overflow-x-clip flex bg-slate-50 text-slate-900">
      <aside className="hidden lg:block w-60 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex" role="dialog" aria-modal="true" aria-label="Navigation drawer">
          <div className="w-64 max-w-[85vw] h-[100dvh] shadow-2xl shrink-0">{sidebarContent}</div>
          <button
            type="button"
            className="flex-1 bg-slate-900/50 cursor-pointer"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation drawer backdrop"
          />
        </div>
      )}

      <div className="flex-1 min-w-0 w-full flex flex-col">
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-3 sm:px-4 lg:px-6 py-2 lg:py-0 lg:h-14 flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 lg:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer shrink-0"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-[#0f2744] leading-tight truncate">
                {activeNavMeta.label}
              </h1>
              {report && (
                <div className="md:hidden text-[11px] text-slate-500 tabular-nums leading-tight mt-0.5 truncate">
                  {report.activePeriodLabel}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full sm:w-auto lg:shrink-0">
            {report && (
              <span className="hidden xl:inline text-xs text-slate-500 tabular-nums whitespace-nowrap mr-1">
                {report.activePeriodLabel}
              </span>
            )}
            <HeaderSelectTablesButton />
            {adminToken ? (
              <button
                type="button"
                onClick={handleLockAdmin}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] lg:min-h-[32px] lg:h-8 px-3 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 whitespace-nowrap cursor-pointer"
                title="Click to lock admin session"
              >
                <Unlock className="w-3.5 h-3.5 shrink-0" />
                Admin Unlocked
              </button>
            ) : (
              <button
                type="button"
                onClick={() =>
                  setAdminModal({ open: true, actionLabel: 'unlock imports and batch edits', pendingAction: null })
                }
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] lg:min-h-[32px] lg:h-8 px-3 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5 shrink-0" />
                Admin Unlock
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveNav('import')}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] lg:min-h-[32px] lg:h-8 px-3.5 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              Import Data
            </button>
          </div>
        </header>

        <main className="flex-1 min-w-0 w-full p-3 sm:p-4 lg:p-6">
          {error && (
            <div className="mb-4 p-3.5 sm:p-4 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 break-words">
              {error}
            </div>
          )}

          {report && report.totalStoredRecords === 0 && activeNav !== 'import' && activeNav !== 'history' ? (
            <div className="bg-white border border-slate-300 rounded-lg p-6 sm:p-10 text-center max-w-xl mx-auto mt-6 sm:mt-8">
              <BarChart3 className="w-10 h-10 text-slate-400 mx-auto mb-3" />
              <h2 className="text-base font-bold text-[#0f2744]">No Calling Data Imported Yet</h2>
              <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                Upload your MyOperator Call Records or Missed Call Details export (CSV or Excel XLSX) in Data Import to populate all dashboards.
              </p>
              <button
                type="button"
                onClick={() => setActiveNav('import')}
                className="mt-5 inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] h-9 px-4 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Go to Data Import
              </button>
            </div>
          ) : (
            <>
              {activeNav === 'dashboard' && (
                <OverviewView
                  report={report}
                  loading={loading}
                  filters={filters}
                  overallMode={overallMode}
                  onChangeOverallMode={setOverallMode}
                  onApplyFilters={setFilters}
                  onResetFilters={handleResetFilters}
                  onInspectCase={setInspectedCase}
                />
              )}
              {activeNav === 'import' && (
                <ImportHistoryView
                  mode="import"
                  refreshToken={refreshToken}
                  onImportComplete={triggerRefresh}
                  requireAdminAuth={requireAdminAuth}
                />
              )}
              {activeNav === 'history' && (
                <ImportHistoryView
                  mode="history"
                  refreshToken={refreshToken}
                  onImportComplete={triggerRefresh}
                  requireAdminAuth={requireAdminAuth}
                />
              )}
              {activeNav === 'recovery' && (
                <RecoveryAnalyticsView
                  report={report}
                  loading={loading}
                  filters={filters}
                  recoveryWindowHours={recoveryWindowHours}
                  onChangeRecoveryWindow={setRecoveryWindowHours}
                  onApplyFilters={setFilters}
                  onResetFilters={handleResetFilters}
                />
              )}
            </>
          )}
        </main>
      </div>

      <AdminAuthModal
        open={adminModal.open}
        actionLabel={adminModal.actionLabel}
        onAuthenticated={handleAuthenticated}
        onClose={() => setAdminModal({ open: false, actionLabel: '', pendingAction: null })}
      />

      <CaseDetailDrawer
        item={inspectedCase}
        onClose={() => setInspectedCase(null)}
        onSaved={() => triggerRefresh()}
      />
    </div>
    </ReportImageProvider>
  );
}
