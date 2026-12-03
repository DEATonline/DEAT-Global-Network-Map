import React from 'react';
import { X } from 'lucide-react';
import { ToastMessage } from '../types/network';

interface ToastContainerProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  if (!toasts.length) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-16 right-4 z-[1100] flex flex-col gap-2 max-w-sm pointer-events-none"
    >
      {toasts.map((toast) => {
        const toneClasses =
          toast.tone === 'error'
            ? 'text-[var(--err)]'
            : toast.tone === 'success'
              ? 'text-[var(--ok)]'
              : toast.tone === 'warning'
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-[var(--ink)]';

        return (
          <div
            key={toast.id}
            role="status"
            className={`apple-glass modal-card-in pointer-events-auto flex items-center justify-between gap-3 rounded-2xl px-4 py-2.5 text-xs font-medium ${toneClasses}`}
          >
            <span className="leading-snug">{toast.text}</span>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
              className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[var(--ink-muted)] hover:bg-black/[0.06] dark:hover:bg-white/[0.1] hover:text-[var(--ink)] shrink-0 transition-colors"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
