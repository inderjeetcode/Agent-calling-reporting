import { useEffect, useState } from 'react';
import { PhoneCall, PhoneIncoming, PhoneMissed, PhoneOutgoing, Save, X } from 'lucide-react';
import { FOLLOW_UP_STATUSES, type FollowUpStatus, type MissedCallCase } from '../../shared/constants.ts';
import { apiUpdateLead } from '../lib/api.ts';

interface CaseDetailDrawerProps {
  item: MissedCallCase | null;
  onClose: () => void;
  onSaved: () => void;
}

export default function CaseDetailDrawer({ item, onClose, onSaved }: CaseDetailDrawerProps) {
  const [followUpStatus, setFollowUpStatus] = useState<FollowUpStatus>('Open');
  const [notes, setNotes] = useState('');
  const [updatedBy, setUpdatedBy] = useState('MIS Operator');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');

  useEffect(() => {
    if (item) {
      setFollowUpStatus(item.followUpStatus);
      setNotes(item.notes);
      setSaveMessage('');
    }
  }, [item]);

  if (!item) return null;

  const handleSave = async () => {
    setSaving(true);
    setSaveMessage('');
    try {
      await apiUpdateLead(item.caseKey, {
        followUpStatus,
        notes,
        updatedBy: updatedBy.trim() || 'MIS Operator',
        phoneNormalized: item.phoneNormalized,
      });
      setSaveMessage('Follow-up saved and recorded in audit trail.');
      onSaved();
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : 'Unable to save follow-up.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40"
      role="dialog"
      aria-modal="true"
      aria-label="Missed Call Detail History"
    >
      <div className="w-full md:max-w-xl bg-white h-[100dvh] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="text-[11px] font-medium text-slate-500 break-words">
              {item.classification} · {item.exclusiveBucket} · {item.department}
            </div>
            <h3 className="text-base sm:text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5 break-all">
              {item.phoneDisplay}
            </h3>
            {item.contactName && (
              <div className="text-xs text-slate-600 break-words">{item.contactName}</div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer shrink-0"
            aria-label="Close detail panel"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-6">
          {/* Case Summary */}
          <div className="grid grid-cols-1 min-[360px]:grid-cols-2 sm:grid-cols-3 gap-3 pb-5 border-b border-slate-200 text-xs">
            <div>
              <div className="text-slate-500">Lead Owner</div>
              <div className="font-semibold text-slate-900 mt-0.5">{item.leadOwner}</div>
            </div>
            <div>
              <div className="text-slate-500">Connected By</div>
              <div className="font-semibold text-slate-900 mt-0.5">{item.connectedBy ?? '—'}</div>
            </div>
            <div>
              <div className="text-slate-500">Recovery Duration</div>
              <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                {item.recoveryMinutes !== null ? `${item.recoveryMinutes.toFixed(1)} min` : 'Not recovered'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">First Missed (IST)</div>
              <div className="font-mono tabular-nums text-slate-800 mt-0.5">
                {item.missedCallDate} · {item.missedCallTime}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Callback Attempts</div>
              <div className="font-mono tabular-nums text-slate-800 mt-0.5">
                {item.callbackAttempts}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Repeat Missed Calls</div>
              <div className="font-mono tabular-nums text-slate-800 mt-0.5">
                {item.repeatMissedCalls}
              </div>
            </div>
            <div>
              <div className="text-slate-500">SLA Status</div>
              <div
                className={`font-semibold mt-0.5 ${
                  item.slaStatus === 'Within SLA'
                    ? 'text-emerald-700'
                    : item.slaStatus === 'SLA Breached'
                    ? 'text-orange-700'
                    : item.slaStatus === 'Lost Lead'
                    ? 'text-red-700'
                    : 'text-slate-700'
                }`}
              >
                {item.slaStatus}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Ageing Category</div>
              <div className="text-slate-800 mt-0.5">{item.ageingCategory}</div>
            </div>
            <div>
              <div className="text-slate-500">Cross-Agent Recovery</div>
              <div className="text-slate-800 mt-0.5">
                {item.recoveredByDifferentAgent ? 'Yes (Different agent)' : 'No'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Recovery Source</div>
              <div className="text-slate-800 mt-0.5">
                {item.recoverySource === 'outgoing_callback'
                  ? 'Outgoing Callback'
                  : item.recoverySource === 'incoming_received'
                  ? 'Incoming Received'
                  : item.recoverySource === 'import_metadata'
                  ? 'Import Metadata'
                  : 'Not recovered'}
              </div>
            </div>
          </div>

          {/* Chronological Timeline */}
          <div>
            <h4 className="text-xs font-semibold text-slate-900 mb-3">
              Chronological Call History ({item.timeline.length} events preserved)
            </h4>
            <ol className="space-y-2.5">
              {item.timeline.map((ev) => {
                const isConn = ev.kind === 'connected';
                const isMissed = ev.kind === 'first_missed' || ev.kind === 'repeat_missed';
                const Icon = isConn
                  ? PhoneCall
                  : isMissed
                  ? PhoneMissed
                  : ev.callType.toLowerCase().includes('out')
                  ? PhoneOutgoing
                  : PhoneIncoming;

                const iconColor = isConn
                  ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                  : isMissed
                  ? 'text-red-700 bg-red-50 border-red-200'
                  : 'text-orange-700 bg-orange-50 border-orange-200';

                const label =
                  ev.kind === 'first_missed'
                    ? 'First Missed Call'
                    : ev.kind === 'repeat_missed'
                    ? 'Subsequent Missed Call'
                    : ev.kind === 'connected'
                    ? 'Successful Connection'
                    : 'Callback Attempt';

                return (
                  <li
                    key={ev.uid}
                    className="flex items-start gap-3 p-3 border border-slate-200 rounded-md bg-white"
                  >
                    <div className={`p-1.5 rounded border shrink-0 ${iconColor}`}>
                      <Icon className="w-3.5 h-3.5" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                        <span className="text-xs font-semibold text-slate-900">{label}</span>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                          {ev.dateIst} · {ev.timeIst}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        Agent: <span className="font-medium text-slate-800">{ev.agent}</span> ·{' '}
                        Status: {ev.status}
                        {ev.durationSeconds > 0 ? ` · ${ev.durationSeconds}s talk time` : ''}
                      </div>
                      {ev.note && (
                        <div className="text-[11px] text-slate-500 mt-1 italic">{ev.note}</div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>

          {/* Follow-up notes & status (audited, never mutates raw call events) */}
          <div className="pt-5 border-t border-slate-200 space-y-3">
            <h4 className="text-xs font-semibold text-slate-900">
              Follow-Up Management (Audited)
            </h4>
            <p className="text-[11px] text-slate-500">
              Updates are saved separately with an audit entry; original calling records are never
              modified.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Follow-Up Status
                </label>
                <select
                  value={followUpStatus}
                  onChange={(e) => setFollowUpStatus(e.target.value as FollowUpStatus)}
                  className="w-full h-11 sm:h-9 px-2.5 text-xs border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  {FOLLOW_UP_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Updated By
                </label>
                <input
                  type="text"
                  value={updatedBy}
                  onChange={(e) => setUpdatedBy(e.target.value)}
                  className="w-full h-11 sm:h-9 px-2.5 text-xs border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Notes</label>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Add callback outcome, appointment details, or escalation context..."
                className="w-full p-2.5 text-xs border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {saveMessage && (
              <div className="text-xs text-emerald-700 font-medium">{saveMessage}</div>
            )}

            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 h-11 sm:h-9 px-4 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save Follow-Up'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
