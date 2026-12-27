import { useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { AuthResponse } from '@backend/shared/schemas.ts';
import { api, ApiError } from '../api.ts';

interface AuthSheetProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (auth: AuthResponse) => void;
}

type AuthTab = 'login' | 'signup' | 'admin';

export function AuthSheet({ open, onClose, onAuthenticated }: AuthSheetProps) {
  const [tab, setTab] = useState<AuthTab>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canClaimAdmin, setCanClaimAdmin] = useState(false);

  useEffect(() => {
    if (!open) return;
    api
      .getAdminStatus()
      .then((s) => setCanClaimAdmin(!s.envConfigured && !s.claimed))
      .catch(() => setCanClaimAdmin(false));
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      let res: AuthResponse;
      if (tab === 'login') {
        res = await api.login({ email, password });
      } else if (tab === 'signup') {
        res = await api.signup({ email, password, name });
      } else {
        res = await api.claimAdmin({ email, password, name: name || 'Match Referee' });
      }
      onAuthenticated(res);
      setPassword('');
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 lg:items-center lg:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-sheet-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[420px] rounded-t-[8px] lg:rounded-[4px] border border-[var(--kb-rule)] bg-[var(--kb-surface)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--kb-rule)] px-4 py-3">
          <h2 id="auth-sheet-title" className="font-display text-xl font-bold text-[var(--kb-ink)] m-0">
            {tab === 'login' ? 'Sign in' : tab === 'signup' ? 'Create fan account' : 'Claim referee account'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close account sheet"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[4px] text-[var(--kb-muted)] hover:bg-[var(--kb-surface-alt)]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex border-b border-[var(--kb-rule)] px-4 gap-4" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'login'}
            onClick={() => { setTab('login'); setError(null); }}
            className={`min-h-[44px] border-b-2 text-xs font-semibold transition-colors ${
              tab === 'login'
                ? 'border-[var(--kb-pitch)] text-[var(--kb-pitch)]'
                : 'border-transparent text-[var(--kb-muted)]'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'signup'}
            onClick={() => { setTab('signup'); setError(null); }}
            className={`min-h-[44px] border-b-2 text-xs font-semibold transition-colors ${
              tab === 'signup'
                ? 'border-[var(--kb-pitch)] text-[var(--kb-pitch)]'
                : 'border-transparent text-[var(--kb-muted)]'
            }`}
          >
            Sign up
          </button>
          {canClaimAdmin && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'admin'}
              onClick={() => { setTab('admin'); setError(null); }}
              className={`min-h-[44px] border-b-2 text-xs font-semibold transition-colors ${
                tab === 'admin'
                  ? 'border-[var(--kb-pitch)] text-[var(--kb-pitch)]'
                  : 'border-transparent text-[var(--kb-muted)]'
              }`}
            >
              First-run admin
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3">
          {tab === 'admin' && (
            <p className="m-0 text-[12px] text-[var(--kb-muted)]">
              One-time setup to claim the referee account before setting ADMIN_PASSWORD in environment secrets.
            </p>
          )}

          {(tab === 'signup' || tab === 'admin') && (
            <div>
              <label htmlFor="auth-name" className="block text-[12px] font-medium text-[var(--kb-muted)] mb-1">
                Display name
              </label>
              <input
                id="auth-name"
                type="text"
                required={tab === 'signup'}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Rohan Sharma"
                className="min-h-[44px] w-full rounded-[4px] border border-[var(--kb-rule)] bg-[var(--kb-paper)] px-3 text-[14px] text-[var(--kb-ink)]"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-[12px] font-medium text-[var(--kb-muted)] mb-1">
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="fan@example.com"
              className="min-h-[44px] w-full rounded-[4px] border border-[var(--kb-rule)] bg-[var(--kb-paper)] px-3 text-[14px] text-[var(--kb-ink)]"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-[12px] font-medium text-[var(--kb-muted)] mb-1">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={tab === 'login' ? 1 : 8}
              autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={tab === 'login' ? 'Your password' : 'At least 8 characters'}
              className="min-h-[44px] w-full rounded-[4px] border border-[var(--kb-rule)] bg-[var(--kb-paper)] px-3 text-[14px] text-[var(--kb-ink)]"
            />
          </div>

          {error && (
            <p role="alert" className="m-0 text-[12.5px] font-medium text-[var(--kb-wicket)]">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="min-h-[44px] w-full rounded-[4px] bg-[var(--kb-pitch)] text-[14px] font-semibold text-[var(--kb-pitch-ink)] hover:bg-[var(--kb-pitch-hover)] disabled:opacity-50 transition-colors"
          >
            {submitting
              ? 'Please wait…'
              : tab === 'login'
                ? 'Sign in'
                : tab === 'signup'
                  ? 'Create account'
                  : 'Claim admin account'}
          </button>
        </form>
      </div>
    </div>
  );
}
