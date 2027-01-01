import { useEffect, useState } from 'react';
import { Database, Plus, Save, Trash2, X } from 'lucide-react';
import { APPROVED_AGENTS, type AppSettings } from '../../shared/constants.ts';
import {
  apiClearAllData,
  apiGetDbHealth,
  apiLoadSampleData,
  apiUpdateSettings,
} from '../lib/api.ts';

interface SettingsViewProps {
  settings: AppSettings;
  onUpdated: () => void;
}

export default function SettingsView({ settings, onUpdated }: SettingsViewProps) {
  const [slaThreshold, setSlaThreshold] = useState(settings.slaThresholdMinutes);
  const [obsHours, setObsHours] = useState(settings.observationWindowHours);
  const [minSample, setMinSample] = useState(settings.minSampleForRanking);
  const [retentionDays, setRetentionDays] = useState(settings.retentionDays ?? 730);
  const [defaultRange, setDefaultRange] = useState(settings.defaultDateRange ?? 'last30');
  const [scoreWeights, setScoreWeights] = useState(
    settings.scoreWeights ?? { recoveryRate: 40, slaCompliance: 30, fastRecovery: 20, lowLostRate: 10 }
  );
  const [departments, setDepartments] = useState<string[]>(settings.departments);
  const [newDept, setNewDept] = useState('');
  const [health, setHealth] = useState<{ mode: string; ok: boolean; latencyMs: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setSlaThreshold(settings.slaThresholdMinutes);
    setObsHours(settings.observationWindowHours);
    setMinSample(settings.minSampleForRanking);
    setRetentionDays(settings.retentionDays ?? 730);
    setDefaultRange(settings.defaultDateRange ?? 'last30');
    setScoreWeights(settings.scoreWeights);
    setDepartments(settings.departments);
  }, [settings]);

  useEffect(() => {
    apiGetDbHealth().then(setHealth).catch(() => {});
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setMessage('');
    setError('');
    try {
      await apiUpdateSettings({
        slaThresholdMinutes: Math.max(1, Math.min(1440, Number(slaThreshold) || 5)),
        observationWindowHours: Math.max(1, Math.min(720, Number(obsHours) || 24)),
        minSampleForRanking: Math.max(1, Math.min(500, Number(minSample) || 5)),
        retentionDays: Math.max(30, Math.min(3650, Number(retentionDays) || 730)),
        defaultDateRange: defaultRange,
        departments,
        scoreWeights,
      });
      setMessage('Settings saved. All KPIs, buckets, SLA thresholds, and ranking scores recalculated.');
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddDept = () => {
    const clean = newDept.trim();
    if (!clean || departments.some((d) => d.toLowerCase() === clean.toLowerCase())) return;
    setDepartments((prev) => [...prev, clean]);
    setNewDept('');
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">SLA, Recovery &amp; Reporting Settings</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Changes immediately recalculate SLA compliance, Lost vs. Pending classification, and rankings.
            </p>
          </div>
          {health && (
            <span className="text-xs text-slate-500">
              Storage: {health.ok ? 'Healthy' : 'Degraded'} ({health.latencyMs}ms)
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">SLA Threshold (min)</label>
            <input
              type="number"
              min={1}
              max={1440}
              value={slaThreshold}
              onChange={(e) => setSlaThreshold(Number(e.target.value))}
              className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Observation (hours)</label>
            <input
              type="number"
              min={1}
              max={720}
              value={obsHours}
              onChange={(e) => setObsHours(Number(e.target.value))}
              className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Min Calls (Ranking)</label>
            <input
              type="number"
              min={1}
              max={500}
              value={minSample}
              onChange={(e) => setMinSample(Number(e.target.value))}
              className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Default Range</label>
            <select
              value={defaultRange}
              onChange={(e) => setDefaultRange(e.target.value)}
              className="w-full h-9 px-2 text-xs border border-slate-200 rounded-md bg-slate-50 focus:bg-white"
            >
              <option value="today">Today</option>
              <option value="last7">Last 7 Days</option>
              <option value="last30">Last 30 Days</option>
              <option value="thisMonth">This Month</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Retention (days)</label>
            <input
              type="number"
              min={30}
              max={3650}
              value={retentionDays}
              onChange={(e) => setRetentionDays(Number(e.target.value))}
              className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        {/* Ranking Score Weights */}
        <div className="pt-3 border-t border-slate-100">
          <h3 className="text-xs font-semibold text-slate-900 mb-2">
            Optional Overall Ranking Score Weights (%)
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { key: 'recoveryRate', label: 'Recovery Rate' },
              { key: 'slaCompliance', label: 'SLA Compliance' },
              { key: 'fastRecovery', label: 'Fast Recovery' },
              { key: 'lowLostRate', label: 'Low Lost Lead Rate' },
            ].map((f) => (
              <div key={f.key}>
                <label className="block text-[11px] text-slate-600 mb-1">{f.label}</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={scoreWeights[f.key as keyof typeof scoreWeights]}
                  onChange={(e) =>
                    setScoreWeights((prev) => ({
                      ...prev,
                      [f.key]: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                    }))
                  }
                  className="w-full h-8 px-2.5 text-xs font-mono tabular-nums border border-slate-200 rounded bg-slate-50"
                />
              </div>
            ))}
          </div>
        </div>

        {/* Departments */}
        <div className="pt-3 border-t border-slate-100">
          <label className="block text-xs font-medium text-slate-700 mb-2">Hospital Departments</label>
          <div className="flex flex-wrap gap-2 mb-3">
            {departments.map((d) => (
              <span key={d} className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs bg-slate-100 text-slate-800 rounded border border-slate-200">
                {d}
                {departments.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setDepartments((prev) => prev.filter((item) => item !== d))}
                    className="text-slate-400 hover:text-red-600 cursor-pointer"
                    aria-label={`Remove ${d}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </span>
            ))}
          </div>
          <div className="flex items-center gap-2 max-w-xs">
            <input
              type="text"
              placeholder="Add department..."
              value={newDept}
              onChange={(e) => setNewDept(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddDept();
              }}
              className="flex-1 h-9 px-3 text-xs border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <button
              type="button"
              onClick={handleAddDept}
              className="inline-flex items-center gap-1 h-9 px-3 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add
            </button>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
          <span className="text-xs text-slate-500">Reporting Timezone: Asia/Kolkata (IST)</span>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>

        {message && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-800">{message}</div>
        )}
        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">{error}</div>
        )}
      </section>

      {/* Fixed 21 Agent Roster */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <h2 className="text-sm font-semibold text-slate-900">Fixed 21 Approved Agents</h2>
        <p className="text-xs text-slate-500 mt-0.5 mb-3">
          Unknown agent names are never added automatically; map them under Data Quality &amp; Reconciliation.
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 text-xs text-slate-700">
          {APPROVED_AGENTS.map((a, idx) => (
            <div key={a} className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded">
              <span className="font-mono text-slate-400 mr-1.5">{String(idx + 1).padStart(2, '0')}</span>
              {a}
            </div>
          ))}
        </div>
      </section>

      {/* Dataset Management */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Dataset Management</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Load the 28-day MaxPetZ sample dataset for exploration, or clear all records before importing real MyOperator exports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              try {
                const res = await apiLoadSampleData();
                setMessage(`Loaded ${res.imported} sample records (${res.duplicates} already existed).`);
                onUpdated();
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Failed to load sample data.');
              } finally {
                setSaving(false);
              }
            }}
            className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-200 rounded-md hover:bg-slate-200 cursor-pointer"
          >
            <Database className="w-3.5 h-3.5" />
            Load Sample Dataset
          </button>

          {!confirmClear ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear All Data
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-xs text-red-700 font-medium">Permanently delete all stored records?</span>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await apiClearAllData();
                    setConfirmClear(false);
                    setMessage('All stored call records, imports, and notes cleared.');
                    onUpdated();
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Failed to clear data.');
                  } finally {
                    setSaving(false);
                  }
                }}
                className="h-8 px-3 text-xs font-medium text-white bg-red-600 rounded hover:bg-red-700 cursor-pointer"
              >
                Confirm Clear
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="h-8 px-3 text-xs font-medium text-slate-700 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
