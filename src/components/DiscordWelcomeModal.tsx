import React, { useEffect } from 'react';
import { ArrowUpRight, X } from 'lucide-react';

export const DISCORD_INVITE_URL = 'https://discord.gg/PRfDqVh5m';

interface DiscordWelcomeModalProps {
  open: boolean;
  onClose: () => void;
}

export function DiscordIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
    </svg>
  );
}

function BrowseRoutesIcon() {
  return (
    <svg viewBox="0 0 28 28" fill="none" aria-hidden="true" className="h-6 w-6">
      <path
        d="M5.5 20.5C8.5 11.2 15.8 7.6 22.5 8.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray="3.2 3.2"
      />
      <path
        d="M19.2 5.8L23 8.6L19.4 11.6"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="5.5" cy="20.5" r="3" fill="currentColor" />
      <circle cx="22.5" cy="8.5" r="2.25" fill="currentColor" opacity="0.3" />
    </svg>
  );
}

function AirportMetarIcon() {
  return (
    <svg viewBox="0 0 28 28" fill="none" aria-hidden="true" className="h-6 w-6">
      <circle
        cx="12"
        cy="14"
        r="7.25"
        stroke="currentColor"
        strokeWidth="1.75"
        opacity="0.28"
      />
      <circle cx="12" cy="14" r="3.25" fill="currentColor" />
      <path
        d="M12 4.5V7M12 21V23.5M2.5 14H5M19 14H21.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        opacity="0.6"
      />
      <path
        d="M18.5 10.5C19.6 8.6 22.3 8.8 23.2 10.7C24.5 10.9 25.5 12 25.5 13.3C25.5 14.8 24.3 16 22.8 16H18.4C17.1 16 16 14.9 16 13.6C16 12.2 17.1 11 18.5 10.5Z"
        fill="currentColor"
      />
    </svg>
  );
}

function FilterMapIcon() {
  return (
    <svg viewBox="0 0 28 28" fill="none" aria-hidden="true" className="h-6 w-6">
      <path
        d="M5 9H23M5 19H23"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        opacity="0.32"
      />
      <path
        d="M5 9H11.5M16.5 19H23"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="11.5" cy="9" r="3" fill="currentColor" />
      <circle cx="16.5" cy="19" r="3" fill="currentColor" />
    </svg>
  );
}

export function DiscordWelcomeModal({ open, onClose }: DiscordWelcomeModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop-in fixed inset-0 z-[1040] flex items-center justify-center bg-black/45 backdrop-blur-[6px] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-guide-title"
        onClick={(e) => e.stopPropagation()}
        className="modal-card-in relative flex w-full max-w-[540px] max-h-[90vh] flex-col overflow-hidden rounded-[22px] border border-black/[0.08] dark:border-white/[0.12] bg-[var(--surface)] shadow-[0_32px_84px_-22px_rgba(0,0,0,0.42)]"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close map guide"
          className="absolute top-4 right-4 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface-alt)] text-[var(--ink-muted)] hover:text-[var(--ink)] transition-colors"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="overflow-y-auto px-6 pt-8 pb-6 sm:px-9 sm:pt-9 sm:pb-8">
          {/* Apple-style App Medallion & Title */}
          <div className="flex flex-col items-center text-center">
            <div className="flex h-13 w-13 items-center justify-center rounded-[15px] bg-[#EE1C25] shadow-[0_12px_26px_-8px_rgba(238,28,37,0.6)] ring-1 ring-inset ring-white/25">
              <img
                src="./assets/aistudio/deatlogo_5deb94bb.svg"
                alt="DEAT"
                className="h-7.5 w-7.5 object-contain brightness-0 invert"
              />
            </div>

            <h2
              id="welcome-guide-title"
              className="mt-4 text-[24px] sm:text-[26px] font-bold tracking-[-0.025em] leading-tight text-[var(--ink)]"
            >
              How to Use the Map
            </h2>
            <p className="mt-1.5 max-w-[380px] text-[13.5px] leading-relaxed text-[var(--ink-secondary)]">
              A quick guide to browsing available DEAT routes, checking airports, and filtering the network.
            </p>
          </div>

          {/* Guide Steps */}
          <div className="mt-7 space-y-5">
            <div className="flex items-start gap-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#EE1C25]/[0.10] dark:bg-[#EE1C25]/[0.18] text-[#EE1C25]">
                <BrowseRoutesIcon />
              </div>
              <div className="min-w-0">
                <h3 className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
                  Browse Available Routes
                </h3>
                <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--ink-secondary)]">
                  Hover over any route line for a quick preview, or click it to view its aircraft, route type, distance, and estimated flight time.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sky-500/[0.11] dark:bg-sky-400/[0.16] text-sky-600 dark:text-sky-400">
                <AirportMetarIcon />
              </div>
              <div className="min-w-0">
                <h3 className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
                  Inspect Airports & Weather
                </h3>
                <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--ink-secondary)]">
                  Click any airport—or search by city or ICAO code in the top bar—to see every route connected to it along with live METAR weather.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-600/[0.11] dark:bg-emerald-400/[0.16] text-emerald-700 dark:text-emerald-400">
                <FilterMapIcon />
              </div>
              <div className="min-w-0">
                <h3 className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
                  Filter & Navigate
                </h3>
                <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--ink-secondary)]">
                  Use the Type and Fleet filters in the top bar to see only matching routes. Drag to pan, scroll to zoom, or use Reset in the bottom right.
                </p>
              </div>
            </div>
          </div>

          {/* High-Visibility Discord Community Section */}
          <div className="relative mt-7 overflow-hidden rounded-2xl bg-[#5865F2] p-4 sm:p-5 text-white shadow-[0_16px_34px_-12px_rgba(88,101,242,0.65)] ring-1 ring-inset ring-white/20">
            <svg
              aria-hidden="true"
              viewBox="0 0 460 120"
              className="pointer-events-none absolute inset-0 h-full w-full opacity-20"
              preserveAspectRatio="none"
            >
              <path
                d="M -10 105 Q 150 10 340 42 T 475 28"
                fill="none"
                stroke="#ffffff"
                strokeWidth="1.35"
                strokeDasharray="4 4"
              />
              <circle cx="340" cy="42" r="2.5" fill="#ffffff" />
            </svg>

            <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5 min-w-0">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/18 ring-1 ring-inset ring-white/25">
                  <DiscordIcon className="h-6 w-6 text-white" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-[15px] font-bold tracking-[-0.01em] leading-snug text-white">
                    Join us on Discord
                  </h3>
                  <p className="mt-0.5 text-[12.5px] leading-snug text-white/90">
                    Connect with other DEAT pilots, ask questions, and keep up with route updates.
                  </p>
                </div>
              </div>

              <a
                href={DISCORD_INVITE_URL}
                target="_blank"
                rel="noopener noreferrer"
                onClick={onClose}
                className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-white px-4 text-[13px] font-bold text-[#5865F2] shadow-sm hover:bg-white/92 active:scale-[0.98] transition-all whitespace-nowrap"
              >
                <span>Join Discord</span>
                <ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </a>
            </div>
          </div>

          {/* Primary Dismiss Button */}
          <div className="mt-5">
            <button
              type="button"
              onClick={onClose}
              className="flex h-11 w-full items-center justify-center rounded-xl bg-[var(--ink)] px-5 text-[14px] font-semibold text-[var(--surface)] hover:opacity-90 active:scale-[0.99] transition-all"
            >
              Got it
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
