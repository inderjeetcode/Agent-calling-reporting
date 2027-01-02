import { useEffect, useState, type FormEvent } from 'react';
import { Lock, ShieldCheck, X } from 'lucide-react';
import type { AdminStatusResponse } from '../../shared/constants.ts';
import { apiGetAdminStatus, apiVerifyAdmin } from '../lib/api.ts';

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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setPasscode('');
    apiGetAdminStatus()
      .then((res) => setStatus(res))
      .catch(() => setError('Unable to check admin status.'));
  }, [open]);

  if (!open) return null;

  const isUnconfigured = status && !status.configured;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (isUnconfigured) {
      setError('ADMIN_API_SECRET is not configured on the server yet.');
      return;
    }
    const trimmed = passcode.trim();
    if (!trimmed) {
      setError('Please enter the admin secret.');
      return;
    }
    setBusy(true);
    try {
      await apiVerifyAdmin(trimmed);
      onAuthenticated(trimmed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authorization failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4">
      <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-xl">
        <div className="bg-[#0f2744] px-4 sm:px-5 py-3 flex items-center justify-between gap-2 text-white sticky top-0">
          <div className="flex items-center gap-2 text-sm font-bold min-w-0">
            {isUnconfigured ? (
              <ShieldCheck className="w-4 h-4 text-blue-300 shrink-0" />
            ) : (
              <Lock className="w-4 h-4 text-blue-300 shrink-0" />
            )}
            <span className="truncate">
              {isUnconfigured ? 'Admin Secret Not Configured' : 'Admin Authorization Required'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center rounded-md text-slate-300 hover:text-white hover:bg-slate-800/70 cursor-pointer shrink-0"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4">
          <p className="text-xs text-slate-600 leading-relaxed">
            {isUnconfigured
              ? 'Viewing dashboards is public. Set the ADMIN_API_SECRET environment variable in Netlify (or your server environment) to enable protected import and delete operations.'
              : `Enter the server ADMIN_API_SECRET to ${actionLabel}. It stays in memory for this tab only.`}
          </p>

          {!isUnconfigured && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Admin Secret
              </label>
              <input
                type="password"
                autoFocus
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Enter ADMIN_API_SECRET…"
                className="w-full h-11 sm:h-9 px-3 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          )}

          {error && (
            <div className="p-2.5 bg-red-50 border border-red-200 rounded text-xs text-red-700 break-words">
              {error}
            </div>
          )}

          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] sm:h-9 px-3.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              {isUnconfigured ? 'Close' : 'Cancel'}
            </button>
            {!isUnconfigured && (
              <button
                type="submit"
                disabled={busy || !status}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] sm:h-9 px-4 text-xs font-semibold text-white bg-[#0f2744] hover:bg-slate-800 disabled:opacity-50 rounded-md cursor-pointer"
              >
                {busy ? 'Verifying…' : 'Unlock'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
