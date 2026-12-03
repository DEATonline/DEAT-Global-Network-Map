import React, { useEffect, useState } from 'react';
import { ArrowUpRight, Check, Copy, Download, X } from 'lucide-react';

export const DEAT_LOADER_DOWNLOAD_URL =
  'https://github.com/DEATonline/DEAT-Loader/releases/download/v2.0/DEAT-Loader-v2.0.zip';
export const DEAT_LOADER_GITHUB_URL = 'https://github.com/DEATonline/DEAT-Loader';

interface DeatLoaderInstallModalProps {
  open: boolean;
  onClose: () => void;
}

function GitHubIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

function ZipExtractIcon() {
  return (
    <svg viewBox="0 0 28 28" fill="none" aria-hidden="true" className="h-5 w-5">
      <rect
        x="4.5"
        y="4.5"
        width="19"
        height="19"
        rx="4.5"
        stroke="currentColor"
        strokeWidth="1.8"
        opacity="0.3"
      />
      <path
        d="M14 8.5V16.5M14 16.5L10.75 13.25M14 16.5L17.25 13.25"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M9.5 19.75H18.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function ChromeExtensionsIcon() {
  return (
    <svg viewBox="0 0 28 28" fill="none" aria-hidden="true" className="h-5 w-5">
      <rect
        x="3.75"
        y="5.5"
        width="20.5"
        height="17"
        rx="3.75"
        stroke="currentColor"
        strokeWidth="1.8"
        opacity="0.32"
      />
      <path d="M4.25 10.25H23.75" stroke="currentColor" strokeWidth="1.6" opacity="0.32" />
      <circle cx="7.2" cy="7.9" r="0.9" fill="currentColor" />
      <circle cx="10" cy="7.9" r="0.9" fill="currentColor" opacity="0.55" />
      <path
        d="M12.25 14H15.75C16.3 14 16.75 14.45 16.75 15V15.3C17.6 15.3 18.25 15.9 18.25 16.75C18.25 17.6 17.6 18.2 16.75 18.2V18.5C16.75 19.05 16.3 19.5 15.75 19.5H12.25C11.7 19.5 11.25 19.05 11.25 18.5V15C11.25 14.45 11.7 14 12.25 14Z"
        fill="currentColor"
      />
    </svg>
  );
}

function DevToggleIcon() {
  return (
    <svg viewBox="0 0 28 28" fill="none" aria-hidden="true" className="h-5 w-5">
      <rect
        x="3.5"
        y="8.5"
        width="21"
        height="11"
        rx="5.5"
        fill="currentColor"
        opacity="0.22"
      />
      <rect
        x="3.5"
        y="8.5"
        width="21"
        height="11"
        rx="5.5"
        stroke="currentColor"
        strokeWidth="1.75"
      />
      <circle cx="18.75" cy="14" r="3.4" fill="currentColor" />
    </svg>
  );
}

function FolderUnpackedIcon() {
  return (
    <svg viewBox="0 0 28 28" fill="none" aria-hidden="true" className="h-5 w-5">
      <path
        d="M4.5 9.25C4.5 7.87 5.62 6.75 7 6.75H10.6C11.28 6.75 11.92 7.06 12.34 7.6L13.45 9H21C22.38 9 23.5 10.12 23.5 11.5V19C23.5 20.38 22.38 21.5 21 21.5H7C5.62 21.5 4.5 20.38 4.5 19V9.25Z"
        stroke="currentColor"
        strokeWidth="1.8"
        opacity="0.35"
      />
      <path
        d="M14 18.25V12.25M14 12.25L11.5 14.75M14 12.25L16.5 14.75"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ConnectToolbarIcon() {
  return (
    <svg viewBox="0 0 28 28" fill="none" aria-hidden="true" className="h-5 w-5">
      <circle
        cx="14"
        cy="14"
        r="8.75"
        stroke="currentColor"
        strokeWidth="1.75"
        opacity="0.26"
      />
      <path
        d="M9.5 14.5C10.5 12 12.1 10.75 14 10.75C15.9 10.75 17.5 12 18.5 14.5"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <circle cx="14" cy="16.25" r="2.35" fill="currentColor" />
    </svg>
  );
}

function ApproveLoadIcon() {
  return (
    <svg viewBox="0 0 28 28" fill="none" aria-hidden="true" className="h-5 w-5">
      <rect
        x="4.75"
        y="4.75"
        width="18.5"
        height="18.5"
        rx="5"
        fill="currentColor"
        opacity="0.16"
      />
      <path
        d="M9.5 14.4L12.6 17.5L18.75 11"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const CODE_CHIP_CLASS =
  'inline-block rounded-md bg-black/[0.06] dark:bg-white/[0.09] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ink)]';

export function DeatLoaderInstallModal({ open, onClose }: DeatLoaderInstallModalProps) {
  const [copiedExtensionsUrl, setCopiedExtensionsUrl] = useState(false);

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

  useEffect(() => {
    if (!open) {
      setCopiedExtensionsUrl(false);
    }
  }, [open]);

  if (!open) return null;

  const handleCopyExtensionsUrl = async () => {
    try {
      await navigator.clipboard.writeText('chrome://extensions');
      setCopiedExtensionsUrl(true);
      window.setTimeout(() => setCopiedExtensionsUrl(false), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  const steps: Array<{
    num: number;
    title: string;
    icon: React.ReactNode;
    tintClass: string;
    content: React.ReactNode;
  }> = [
    {
      num: 1,
      title: 'Download & Extract',
      icon: <ZipExtractIcon />,
      tintClass: 'bg-[#EE1C25]/[0.10] dark:bg-[#EE1C25]/[0.18] text-[#EE1C25]',
      content: (
        <>
          Download the latest release archive using the button below and extract it to a folder on
          your computer.
        </>
      ),
    },
    {
      num: 2,
      title: 'Open Extensions',
      icon: <ChromeExtensionsIcon />,
      tintClass: 'bg-sky-500/[0.11] dark:bg-sky-400/[0.16] text-sky-600 dark:text-sky-400',
      content: (
        <>
          Open Chrome and navigate to{' '}
          <span className="inline-flex items-center gap-1 align-baseline">
            <span className={CODE_CHIP_CLASS}>chrome://extensions</span>
            <button
              type="button"
              onClick={handleCopyExtensionsUrl}
              title="Copy chrome://extensions"
              aria-label="Copy chrome://extensions"
              className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-black/[0.05] dark:bg-white/[0.08] text-[var(--ink-muted)] hover:bg-black/[0.1] dark:hover:bg-white/[0.14] hover:text-[var(--ink)] transition-colors align-middle"
            >
              {copiedExtensionsUrl ? (
                <Check className="h-3 w-3 text-[var(--ok)]" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </button>
          </span>
          .
        </>
      ),
    },
    {
      num: 3,
      title: 'Developer Mode',
      icon: <DevToggleIcon />,
      tintClass: 'bg-amber-500/[0.12] dark:bg-amber-400/[0.16] text-amber-700 dark:text-amber-400',
      content: (
        <>
          Enable <strong className="font-semibold text-[var(--ink)]">Developer mode</strong> in the
          top-right corner.
        </>
      ),
    },
    {
      num: 4,
      title: 'Load Extension',
      icon: <FolderUnpackedIcon />,
      tintClass:
        'bg-violet-500/[0.11] dark:bg-violet-400/[0.16] text-violet-700 dark:text-violet-400',
      content: (
        <>
          Click <strong className="font-semibold text-[var(--ink)]">Load unpacked</strong> and
          select the extracted folder containing{' '}
          <span className={CODE_CHIP_CLASS}>manifest.json</span>.
        </>
      ),
    },
    {
      num: 5,
      title: 'Connect to Pilops',
      icon: <ConnectToolbarIcon />,
      tintClass:
        'bg-emerald-600/[0.11] dark:bg-emerald-400/[0.16] text-emerald-700 dark:text-emerald-400',
      content: (
        <>
          Click the <strong className="font-semibold text-[var(--ink)]">DEAT Loader</strong> icon in
          Chrome, enable{' '}
          <strong className="font-semibold text-[var(--ink)]">Automatic connection</strong> (or
          paste your Pilops Bearer token), and refresh{' '}
          <span className={CODE_CHIP_CLASS}>pilops.com</span>.
        </>
      ),
    },
    {
      num: 6,
      title: 'Approve Your Load',
      icon: <ApproveLoadIcon />,
      tintClass: 'bg-[#EE1C25]/[0.10] dark:bg-[#EE1C25]/[0.18] text-[#EE1C25]',
      content: (
        <>
          Open your active flight in Pilops and click{' '}
          <strong className="font-semibold text-[var(--ink)]">DEAT Loader</strong> to preview and
          approve your load.
        </>
      ),
    },
  ];

  return (
    <div
      className="modal-backdrop-in fixed inset-0 z-[1040] flex items-center justify-center bg-black/45 backdrop-blur-[6px] p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="deat-loader-install-title"
        onClick={(e) => e.stopPropagation()}
        className="modal-card-in relative flex w-full max-w-[880px] max-h-[92vh] flex-col overflow-hidden rounded-[22px] border border-black/[0.08] dark:border-white/[0.12] bg-[var(--surface)] shadow-[0_32px_84px_-22px_rgba(0,0,0,0.42)]"
      >
        {/* Compact Header */}
        <div className="flex items-center justify-between gap-4 border-b border-black/[0.06] dark:border-white/[0.08] px-5 py-4 sm:px-7 sm:py-5 shrink-0">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] bg-[#EE1C25] shadow-[0_10px_22px_-8px_rgba(238,28,37,0.6)] ring-1 ring-inset ring-white/25">
              <img
                src="./assets/aistudio/deatlogo_5deb94bb.svg"
                alt="DEAT"
                className="h-6.5 w-6.5 object-contain brightness-0 invert"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2
                  id="deat-loader-install-title"
                  className="text-[19px] sm:text-[21px] font-bold tracking-[-0.02em] leading-tight text-[var(--ink)] truncate"
                >
                  Install DEAT Loader
                </h2>
                <span className="hidden sm:inline-flex items-center rounded-full bg-black/[0.05] dark:bg-white/[0.08] px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--ink-secondary)] shrink-0">
                  Chrome Extension
                </span>
              </div>
              <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)] truncate">
                Follow these steps to install the extension and connect it with Pilops.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close DEAT Loader install guide"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--surface-alt)] text-[var(--ink-muted)] hover:text-[var(--ink)] transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Wide 3×2 Step Grid — Fits cleanly without scrolling on desktop & lower-res laptops */}
        <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-7 sm:py-5">
          <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {steps.map((step) => (
              <li
                key={step.num}
                className="flex flex-col gap-2.5 rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-black/[0.025] dark:bg-white/[0.035] p-3.5 sm:p-4"
              >
                <div className="flex items-center gap-2.5">
                  <div className="relative shrink-0">
                    <div
                      className={`flex h-9 w-9 items-center justify-center rounded-xl ${step.tintClass}`}
                    >
                      {step.icon}
                    </div>
                    <span className="absolute -top-1.5 -left-1.5 inline-flex h-4.5 w-4.5 items-center justify-center rounded-full border border-[var(--surface)] bg-[var(--ink)] font-mono text-[9.5px] font-bold tabular-nums text-[var(--surface)]">
                      {step.num}
                    </span>
                  </div>
                  <h3 className="text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
                    {step.title}
                  </h3>
                </div>
                <p className="text-[12.5px] leading-relaxed text-[var(--ink-secondary)]">
                  {step.content}
                </p>
              </li>
            ))}
          </ol>
        </div>

        {/* Anchored Action Footer */}
        <div className="shrink-0 border-t border-black/[0.06] dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.025] px-5 py-3.5 sm:px-7 sm:py-4">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
            <a
              href={DEAT_LOADER_GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[var(--ink)] px-5 text-[13px] font-semibold text-[var(--surface)] hover:opacity-90 active:scale-[0.98] transition-all whitespace-nowrap"
            >
              <GitHubIcon className="h-4 w-4 shrink-0" />
              <span>View on GitHub</span>
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-80" aria-hidden="true" />
            </a>

            <a
              href={DEAT_LOADER_DOWNLOAD_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#EE1C25] px-5 text-[13px] font-semibold text-white shadow-[0_8px_20px_-6px_rgba(238,28,37,0.55)] hover:bg-[#d8161f] active:scale-[0.98] transition-all whitespace-nowrap"
            >
              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Download DEAT Loader</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
