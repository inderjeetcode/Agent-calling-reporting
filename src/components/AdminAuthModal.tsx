import { useEffect, useState, type FormEvent } from 'react';
import { Lock, ShieldCheck, X } from 'lucide-react';
import type { AdminStatusResponse } from '../../shared/constants.ts';
import { apiGetAdminStatus, apiSetupAdmin, apiVerifyAdmin } from '../lib/api.ts';

interface AdminAuthModalProps {
  open: boolean;
  actionLabel?: string;
  onAuthenticated: (token: string) => void;
  onClose: () => void;
}

export default function AdminAuthModal({
  open,
  actionLabel = 'continue with this admin action',
  onAuthenticated,
  onClose,
}: AdminAuthModalProps) {
  const [status, setStatus] = useState<AdminStatusResponse | null>(null);
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setPasscode('');
    setConfirmPasscode('');
    apiGetAdminStatus()
      .then((res) => setStatus(res))
      .catch(() => setError('Unable to check admin status.'));
  }, [open]);

  if (!open) return null;

  const isSetup = status && !status.configured;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    const trimmed = passcode.trim();
    if (trimmed.length < 6) {
      setError('Passcode must be at least 6 characters.');
      return;
    }
    if (isSetup && trimmed !== confirmPasscode.trim()) {
      setError('Passcodes do not match.');
      return;
    }
    setBusy(true);
    try {
      if (isSetup) {
        await apiSetupAdmin(trimmed);
      } else {
        await apiVerifyAdmin(trimmed);
      }
      onAuthenticated(trimmed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authorization failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden">
        <div className="bg-[#0f2744] px-5 py-3.5 flex items-center justify-between text-white">
          <div className="flex items-center gap-2 text-sm font-bold">
            {isSetup ? <ShieldCheck className="w-4 h-4 text-blue-300" /> : <Lock className="w-4 h-4 text-blue-300" />}
            {isSetup ? 'Set Up Admin Passcode' : 'Admin Authorization Required'}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <p className="text-xs text-slate-600 leading-relaxed">
            {isSetup
              ? 'Viewing dashboards is public. Create a server-hashed admin passcode (minimum 6 characters) to protect imports, batch deletions, and settings.'
              : `Enter the admin passcode to ${actionLabel}. The passcode stays in memory for this tab only.`}
          </p>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              {isSetup ? 'New Admin Passcode' : 'Admin Passcode'}
            </label>
            <input
              type="password"
              autoFocus
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Enter passcode…"
              className="w-full h-9 px-3 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {isSetup && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Confirm Admin Passcode
              </label>
              <input
                type="password"
                value={confirmPasscode}
                onChange={(e) => setConfirmPasscode(e.target.value)}
                placeholder="Re-enter passcode…"
                className="w-full h-9 px-3 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          )}

          {error && (
            <div className="p-2.5 bg-red-50 border border-red-200 rounded text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !status}
              className="h-9 px-4 text-xs font-semibold text-white bg-[#0f2744] hover:bg-slate-800 disabled:opacity-50 rounded-md cursor-pointer"
            >
              {busy ? 'Verifying…' : isSetup ? 'Save & Unlock' : 'Unlock'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
