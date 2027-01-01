import { useState } from 'react';
import { Calendar, ChevronDown, ChevronUp, RotateCcw, Search } from 'lucide-react';
import { APPROVED_AGENTS, EXCLUSIVE_BUCKETS, type FilterParams } from '../../shared/constants.ts';
import { getPresetRange } from '../lib/api.ts';

interface GlobalFiltersBarProps {
  filters: FilterParams;
  departments: string[];
  activePeriodLabel: string;
  activePreset: string;
  onChange: (next: FilterParams, preset?: string) => void;
  onReset: () => void;
}

const DATE_PRESETS = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'last7', label: 'Last 7 Days' },
  { id: 'last30', label: 'Last 30 Days' },
  { id: 'thisMonth', label: 'This Month' },
  { id: 'prevMonth', label: 'Previous Month' },
];

const TIME_PRESETS = [
  { id: 'all', label: 'All Day', start: '', end: '' },
  { id: 'day', label: '9 AM – 6 PM', start: '09:00', end: '18:00' },
  { id: 'eve', label: '6 PM – 12 AM', start: '18:00', end: '23:59' },
  { id: 'night', label: '12 AM – 5 AM', start: '00:00', end: '05:00' },
];

export default function GlobalFiltersBar({
  filters,
  departments,
  activePeriodLabel,
  activePreset,
  onChange,
  onReset,
}: GlobalFiltersBarProps) {
  const [expanded, setExpanded] = useState(true);

  const activeFilterCount = [
    filters.startTime || filters.endTime,
    filters.agent && filters.agent !== 'ALL',
    filters.status && filters.status !== 'ALL',
    filters.classification && filters.classification !== 'ALL',
    filters.bucket && filters.bucket !== 'ALL',
    filters.department && filters.department !== 'ALL',
    filters.phone && filters.phone.trim(),
  ].filter(Boolean).length;

  return (
    <section className="bg-white border-b border-slate-200 px-4 lg:px-6 py-3">
      {/* Top compact row: Quick Date Presets + Active Reporting Period + Collapse */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {DATE_PRESETS.map((p) => {
            const active = activePreset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  const range = getPresetRange(p.id);
                  onChange({ ...filters, ...range, page: 1 }, p.id);
                }}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {p.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => onChange({ ...filters }, 'custom')}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activePreset === 'custom'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Custom
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-600">
          <div className="hidden sm:flex items-center gap-1.5 font-medium text-slate-700 whitespace-nowrap">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <span className="tabular-nums">{activePeriodLabel || 'Asia/Kolkata (IST)'}</span>
          </div>
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
          >
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Expandable 10-filter grid */}
      {expanded && (
        <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 xl:grid-cols-10 gap-2.5 items-end">
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Start Date</label>
            <input
              type="date"
              value={filters.startDate ?? ''}
              onChange={(e) => onChange({ ...filters, startDate: e.target.value, page: 1 }, 'custom')}
              className="w-full h-9 px-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">End Date</label>
            <input
              type="date"
              value={filters.endDate ?? ''}
              onChange={(e) => onChange({ ...filters, endDate: e.target.value, page: 1 }, 'custom')}
              className="w-full h-9 px-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Start Time</label>
            <input
              type="time"
              value={filters.startTime ?? ''}
              onChange={(e) => onChange({ ...filters, startTime: e.target.value, page: 1 })}
              className="w-full h-9 px-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">End Time</label>
            <input
              type="time"
              value={filters.endTime ?? ''}
              onChange={(e) => onChange({ ...filters, endTime: e.target.value, page: 1 })}
              className="w-full h-9 px-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Agent Name</label>
            <select
              value={filters.agent ?? 'ALL'}
              onChange={(e) => onChange({ ...filters, agent: e.target.value, page: 1 })}
              className="w-full h-9 px-2 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
            >
              <option value="ALL">All 21 Agents</option>
              {APPROVED_AGENTS.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Call Status</label>
            <select
              value={filters.status ?? 'ALL'}
              onChange={(e) => onChange({ ...filters, status: e.target.value, page: 1 })}
              className="w-full h-9 px-2 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
            >
              <option value="ALL">All Statuses</option>
              <option value="incoming">Incoming</option>
              <option value="outgoing">Outgoing</option>
              <option value="connected">Connected</option>
              <option value="missed">Missed</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Classification</label>
            <select
              value={filters.classification ?? 'ALL'}
              onChange={(e) => onChange({ ...filters, classification: e.target.value, page: 1 })}
              className="w-full h-9 px-2 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
            >
              <option value="ALL">All Leads</option>
              <option value="Recovered">Recovered</option>
              <option value="Lost">Lost</option>
              <option value="Pending">Pending</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Recovery Time</label>
            <select
              value={filters.bucket ?? 'ALL'}
              onChange={(e) => onChange({ ...filters, bucket: e.target.value, page: 1 })}
              className="w-full h-9 px-2 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
            >
              <option value="ALL">All Buckets</option>
              {EXCLUSIVE_BUCKETS.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Department</label>
            <select
              value={filters.department ?? 'ALL'}
              onChange={(e) => onChange({ ...filters, department: e.target.value, page: 1 })}
              className="w-full h-9 px-2 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
            >
              <option value="ALL">All Depts</option>
              {departments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Phone Search</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder="98765..."
                value={filters.phone ?? ''}
                onChange={(e) => onChange({ ...filters, phone: e.target.value, page: 1 })}
                className="w-full h-9 pl-7 pr-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
              />
            </div>
          </div>

          {/* Shift Time quick selector row */}
          <div className="col-span-2 sm:col-span-3 md:col-span-5 xl:col-span-10 flex flex-wrap items-center gap-2 pt-1 text-xs">
            <span className="text-slate-500 font-medium">Shift window:</span>
            {TIME_PRESETS.map((tp) => {
              const active = (filters.startTime ?? '') === tp.start && (filters.endTime ?? '') === tp.end;
              return (
                <button
                  key={tp.id}
                  type="button"
                  onClick={() =>
                    onChange({ ...filters, startTime: tp.start, endTime: tp.end, page: 1 })
                  }
                  className={`px-2 py-1 rounded text-xs transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-slate-900 text-white font-medium'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {tp.label}
                </button>
              );
            })}
            <span className="ml-auto text-[11px] text-slate-400">Timezone: Asia/Kolkata (IST)</span>
          </div>
        </div>
      )}
    </section>
  );
}
