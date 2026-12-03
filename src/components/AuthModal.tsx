import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onSignIn: (email: string, password: string) => Promise<void>;
}

export function AuthModal({ open, onClose, onSignIn }: AuthModalProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const emailRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setError('');
    setPassword('');
    const timer = window.setTimeout(() => emailRef.current?.focus(), 40);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await onSignIn(email.trim(), password);
      setPassword('');
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Authentication failed. Check email and password.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="modal-backdrop-in fixed inset-0 z-[1000] flex items-center justify-center bg-black/45 backdrop-blur-[6px] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="modal-card-in relative w-full max-w-[400px] overflow-hidden rounded-[22px] border border-black/[0.08] dark:border-white/[0.12] bg-[var(--surface)] shadow-[0_32px_84px_-22px_rgba(0,0,0,0.42)]"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sign-in dialog"
          className="absolute top-4 right-4 inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface-alt)] text-[var(--ink-muted)] hover:text-[var(--ink)] transition-colors"
        >
          <X className="h-4 w-4" />
        </button>

        <form onSubmit={handleSubmit} className="px-6 pt-8 pb-6 sm:px-7">
          <div className="flex flex-col items-center text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-[14px] bg-[#EE1C25] shadow-[0_12px_26px_-8px_rgba(238,28,37,0.55)] ring-1 ring-inset ring-white/25">
              <img
                src="./assets/aistudio/deatlogo_5deb94bb.svg"
                alt="DEAT"
                className="h-7 w-7 object-contain brightness-0 invert"
              />
            </div>
            <h2
              id="auth-modal-title"
              className="mt-3.5 text-[20px] font-bold tracking-[-0.02em] text-[var(--ink)]"
            >
              Admin Sign In
            </h2>
            <p className="mt-1 text-[13px] leading-relaxed text-[var(--ink-secondary)]">
              Sign in to unlock Edit Mode and the Network Editor.
            </p>
          </div>

          <div className="mt-6 space-y-3.5">
            <div className="space-y-1.5">
              <label
                htmlFor="auth-email"
                className="block text-xs font-medium text-[var(--ink-secondary)]"
              >
                Admin Email
              </label>
              <input
                ref={emailRef}
                id="auth-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@deat.aero"
                className="h-10.5 w-full rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.03] dark:bg-white/[0.05] px-3.5 text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:border-[#EE1C25] focus:bg-[var(--surface)] transition-colors"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="auth-password"
                className="block text-xs font-medium text-[var(--ink-secondary)]"
              >
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="h-10.5 w-full rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.03] dark:bg-white/[0.05] px-3.5 text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:border-[#EE1C25] focus:bg-[var(--surface)] transition-colors"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium text-[var(--err)]"
              >
                {error}
              </div>
            )}
          </div>

          <div className="mt-6">
            <button
              type="submit"
              disabled={submitting}
              className="flex h-11 w-full items-center justify-center rounded-xl bg-[#EE1C25] px-4 text-[14px] font-semibold text-white hover:bg-[#d8161f] disabled:opacity-50 active:scale-[0.99] transition-all"
            >
              {submitting ? 'Signing in...' : 'Sign In'}
            </button>
            <p className="mt-2.5 text-center text-[11.5px] text-[var(--ink-muted)]">
              Authorized admins only
            </p>
          </div>
        </form>
      </div>
    </div>
  );
}
