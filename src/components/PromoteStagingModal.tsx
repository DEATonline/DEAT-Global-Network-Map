import React, { useEffect, useState } from 'react';
import { AlertTriangle, Rocket, ShieldCheck, X } from 'lucide-react';
import { NetworkDiffSummary } from '../types/network';
import { formatCityName } from '../utils/networkUtils';

interface PromoteStagingModalProps {
  open: boolean;
  diff: NetworkDiffSummary;
  liveAirportCount: number;
  liveRouteCount: number;
  stagingAirportCount: number;
  stagingRouteCount: number;
  stagingRevision: number;
  hasUnsavedLocalEdits: boolean;
  promoting: boolean;
  onConfirmPromote: () => Promise<void>;
  onClose: () => void;
}

export function PromoteStagingModal({
  open,
  diff,
  liveAirportCount,
  liveRouteCount,
  stagingAirportCount,
  stagingRouteCount,
  stagingRevision,
  hasUnsavedLocalEdits,
  promoting,
  onConfirmPromote,
  onClose,
}: PromoteStagingModalProps) {
  const [confirmText, setConfirmText] = useState('');

  useEffect(() => {
    if (!open) return;
    setConfirmText('');
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !promoting) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, promoting, onClose]);

  if (!open) return null;

  const isConfirmed = confirmText.trim().toUpperCase() === 'PUBLISH';
  const canSubmit = !promoting && isConfirmed && !hasUnsavedLocalEdits;

  return (
    <div
      className="fixed inset-0 z-[1070] flex items-center justify-center bg-black/60 backdrop-blur-[4px] p-4"
      onClick={() => {
        if (!promoting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="promote-staging-title"
        onClick={(e) => e.stopPropagation()}
        className="apple-glass modal-card-in w-full max-w-2xl overflow-hidden rounded-[22px] flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-black/[0.07] dark:border-white/[0.09] px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EE1C25] text-white shadow-[0_6px_14px_-4px_rgba(238,28,37,0.45)]">
              <Rocket className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0">
              <h2
                id="promote-staging-title"
                className="text-sm font-bold tracking-tight text-[var(--ink)]"
              >
                Promote Staging Overhaul to Live Map
              </h2>
              <p className="font-mono text-[11px] text-[var(--ink-muted)]">
                Staging rev #{stagingRevision} ({stagingAirportCount} airports · {stagingRouteCount}{' '}
                routes) → Live
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={promoting}
            onClick={onClose}
            aria-label="Close promote dialog"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/[0.05] dark:bg-white/[0.08] text-[var(--ink)] hover:bg-black/[0.09] dark:hover:bg-white/[0.14] transition-colors shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {hasUnsavedLocalEdits && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/50 bg-amber-500/10 p-3.5 text-xs text-amber-900 dark:text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                You have unsaved local edits in Edit Mode. Please click{' '}
                <strong>Save to Staging</strong> first so your latest edits are included before
                promoting to Live.
              </span>
            </div>
          )}

          {/* Safety & Automatic Backup Notice */}
          <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-600/30 bg-emerald-500/[0.07] p-3.5 text-xs text-[var(--ink-secondary)]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--ok)] mt-0.5" />
            <div>
              <strong className="text-[var(--ink)]">Automatic backup enabled:</strong> Your current
              Live network ({liveAirportCount} airports, {liveRouteCount} routes) will be saved to{' '}
              <span className="font-mono text-[11px]">backup</span> automatically right before
              cutover so you can roll back in one click. Both the public map and DEAT Loader will
              switch to the new network immediately.
            </div>
          </div>

          {/* Diff Summary Grid */}
          <div className="grid grid-cols-2 overflow-hidden rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.02] dark:bg-white/[0.03]">
            <div className="border-r border-black/[0.08] dark:border-white/[0.1] px-4 py-3">
              <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
                Airports &amp; Hubs
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2.5 font-mono text-xs font-semibold tabular-nums">
                <span className="text-[var(--ok)]">+{diff.airportsAdded.length} added</span>
                <span className="text-amber-600 dark:text-amber-400">
                  ~{diff.airportsModified.length} edited
                </span>
                <span className="text-[var(--err)]">−{diff.airportsRemoved.length} removed</span>
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
                Flight Routes
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2.5 font-mono text-xs font-semibold tabular-nums">
                <span className="text-[var(--ok)]">+{diff.routesAdded.length} added</span>
                <span className="text-amber-600 dark:text-amber-400">
                  ~{diff.routesModified.length} edited
                </span>
                <span className="text-[var(--err)]">−{diff.routesRemoved.length} removed</span>
              </div>
            </div>
          </div>

          {/* Scrollable Change Preview */}
          {diff.totalChanges === 0 ? (
            <div className="rounded-2xl border border-black/[0.07] dark:border-white/[0.09] px-4 py-4 text-center text-xs text-[var(--ink-muted)]">
              Staging currently matches the Live network (0 differences).
            </div>
          ) : (
            <div className="rounded-2xl border border-black/[0.08] dark:border-white/[0.1] divide-y divide-black/[0.06] dark:divide-white/[0.08] max-h-44 overflow-y-auto font-mono text-xs">
              {diff.airportsAdded.slice(0, 40).map((a) => (
                <div key={`p-aa-${a.icao}`} className="flex items-center justify-between px-3 py-1.5">
                  <span className="text-[var(--ok)] font-semibold truncate">
                    + Airport · {formatCityName(a.city)} ({a.icao})
                  </span>
                  <span className="text-[10.5px] text-[var(--ink-muted)] shrink-0">
                    {a.continent}
                  </span>
                </div>
              ))}
              {diff.airportsModified.slice(0, 40).map((a) => (
                <div key={`p-am-${a.icao}`} className="flex items-center justify-between px-3 py-1.5">
                  <span className="text-amber-600 dark:text-amber-400 font-semibold truncate">
                    ~ Airport · {formatCityName(a.city)} ({a.icao})
                  </span>
                  <span className="text-[10.5px] text-[var(--ink-muted)] shrink-0">Edited</span>
                </div>
              ))}
              {diff.airportsRemoved.slice(0, 40).map((a) => (
                <div key={`p-ar-${a.icao}`} className="flex items-center justify-between px-3 py-1.5">
                  <span className="text-[var(--err)] font-semibold truncate">
                    − Airport · {formatCityName(a.city)} ({a.icao})
                  </span>
                  <span className="text-[10.5px] text-[var(--ink-muted)] shrink-0">Removed</span>
                </div>
              ))}
              {diff.routesAdded.slice(0, 50).map((r, i) => (
                <div
                  key={`p-ra-${r.origin}-${r.dest}-${i}`}
                  className="flex items-center justify-between px-3 py-1.5"
                >
                  <span className="text-[var(--ok)] font-semibold truncate">
                    + Route · {r.origin} → {r.dest}
                  </span>
                  <span className="text-[10.5px] text-[var(--ink-muted)] truncate max-w-[170px]">
                    {r.type}
                  </span>
                </div>
              ))}
              {diff.routesModified.slice(0, 50).map((r, i) => (
                <div
                  key={`p-rm-${r.origin}-${r.dest}-${i}`}
                  className="flex items-center justify-between px-3 py-1.5"
                >
                  <span className="text-amber-600 dark:text-amber-400 font-semibold truncate">
                    ~ Route · {r.origin} → {r.dest}
                  </span>
                  <span className="text-[10.5px] text-[var(--ink-muted)] truncate max-w-[170px]">
                    {r.type}
                  </span>
                </div>
              ))}
              {diff.routesRemoved.slice(0, 50).map((r, i) => (
                <div
                  key={`p-rr-${r.origin}-${r.dest}-${i}`}
                  className="flex items-center justify-between px-3 py-1.5"
                >
                  <span className="text-[var(--err)] font-semibold truncate">
                    − Route · {r.origin} → {r.dest}
                  </span>
                  <span className="text-[10.5px] text-[var(--ink-muted)] shrink-0">Removed</span>
                </div>
              ))}
            </div>
          )}

          {/* Typed Confirmation */}
          <div className="space-y-1.5 pt-1">
            <label
              htmlFor="promote-confirm-input"
              className="block text-xs font-semibold text-[var(--ink)]"
            >
              Type <span className="font-mono text-[#EE1C25]">PUBLISH</span> to replace the live
              network
            </label>
            <input
              id="promote-confirm-input"
              type="text"
              autoComplete="off"
              disabled={promoting || hasUnsavedLocalEdits}
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="Type PUBLISH"
              className="h-10 w-full rounded-xl border border-black/[0.12] dark:border-white/[0.15] bg-black/[0.03] dark:bg-white/[0.05] px-3.5 font-mono text-xs font-semibold tracking-wider text-[var(--ink)] placeholder:font-normal placeholder:tracking-normal placeholder:text-[var(--ink-muted)] focus:border-[#EE1C25] focus:outline-none disabled:opacity-50"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-black/[0.07] dark:border-white/[0.09] bg-black/[0.02] dark:bg-white/[0.03] px-5 py-3.5">
          <button
            type="button"
            disabled={promoting}
            onClick={onClose}
            className="h-9 rounded-xl border border-black/[0.1] dark:border-white/[0.12] px-4 font-mono text-xs font-medium text-[var(--ink)] hover:bg-black/[0.04] dark:hover:bg-white/[0.07] transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={onConfirmPromote}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#EE1C25] px-4 font-mono text-xs font-semibold text-white shadow-[0_6px_14px_-4px_rgba(238,28,37,0.45)] hover:bg-[#d8161f] disabled:opacity-40 transition-colors"
          >
            <Rocket className="h-3.5 w-3.5" />
            <span>{promoting ? 'Promoting to Live...' : 'Promote Staging to Live'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
