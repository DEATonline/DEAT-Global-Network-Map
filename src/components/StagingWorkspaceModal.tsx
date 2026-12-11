import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArchiveRestore,
  Bookmark,
  Check,
  Clock,
  Copy,
  Download,
  FilePlus2,
  GitBranch,
  History,
  MapPin,
  Pencil,
  RefreshCw,
  Rocket,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  BackupDocument,
  NetworkSaveSlot,
  StagingDocument,
  StagingInitMode,
} from '../types/network';

interface StagingWorkspaceModalProps {
  open: boolean;
  stagingDoc: StagingDocument | null;
  backupDoc: BackupDocument | null;
  saveSlots: NetworkSaveSlot[];
  slotsPermissionError: boolean;
  liveAirportCount: number;
  liveRouteCount: number;
  busy: boolean;
  onInitializeStaging: (mode: StagingInitMode, note: string) => Promise<void>;
  onDeleteStaging: () => Promise<void>;
  onOpenPromote: () => void;
  onRestoreBackup: () => Promise<void>;
  onSaveSlot: (params: { name: string; note: string; source: 'staging' | 'live' }) => Promise<void>;
  onOverwriteSlot: (slot: NetworkSaveSlot) => Promise<void>;
  onRenameSlot: (slot: NetworkSaveSlot, nextName: string) => Promise<void>;
  onDeleteSlot: (slot: NetworkSaveSlot) => Promise<void>;
  onLoadSlotIntoStaging: (slot: NetworkSaveSlot) => Promise<void>;
  onClose: () => void;
}

function formatTimestamp(iso: string): string {
  if (!iso) return 'Unknown time';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function StagingWorkspaceModal({
  open,
  stagingDoc,
  backupDoc,
  saveSlots,
  slotsPermissionError,
  liveAirportCount,
  liveRouteCount,
  busy,
  onInitializeStaging,
  onDeleteStaging,
  onOpenPromote,
  onRestoreBackup,
  onSaveSlot,
  onOverwriteSlot,
  onRenameSlot,
  onDeleteSlot,
  onLoadSlotIntoStaging,
  onClose,
}: StagingWorkspaceModalProps) {
  const [tab, setTab] = useState<'overview' | 'slots' | 'setup' | 'backup'>('overview');
  const [initMode, setInitMode] = useState<StagingInitMode>('clone-live');
  const [initNote, setInitNote] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState(false);

  // Save Slots UI state
  const [slotName, setSlotName] = useState('');
  const [slotNote, setSlotNote] = useState('');
  const [slotSource, setSlotSource] = useState<'staging' | 'live'>('staging');
  const [renamingSlotId, setRenamingSlotId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmLoadSlotId, setConfirmLoadSlotId] = useState<string | null>(null);
  const [confirmOverwriteSlotId, setConfirmOverwriteSlotId] = useState<string | null>(null);
  const [confirmDeleteSlotId, setConfirmDeleteSlotId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTab(stagingDoc ? 'overview' : 'setup');
    setInitMode('clone-live');
    setInitNote('');
    setConfirmDelete(false);
    setConfirmRestore(false);
    setSlotName('');
    setSlotNote('');
    setSlotSource(stagingDoc ? 'staging' : 'live');
    setRenamingSlotId(null);
    setRenameDraft('');
    setConfirmLoadSlotId(null);
    setConfirmOverwriteSlotId(null);
    setConfirmDeleteSlotId(null);
    // Reset modal state only when opening
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, busy, onClose]);

  if (!open) return null;

  const initOptions: {
    id: StagingInitMode;
    title: string;
    subtitle: string;
    badge: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    {
      id: 'clone-live',
      title: 'Clone Live Network',
      subtitle: 'Start from a full copy of the current live airports and routes.',
      badge: `${liveAirportCount} airports · ${liveRouteCount} routes`,
      icon: Copy,
    },
    {
      id: 'airports-only',
      title: 'Copy Live Airports Only',
      subtitle: 'Keep every airport and its coordinates, but clear all routes for a fresh network.',
      badge: `${liveAirportCount} airports · 0 routes`,
      icon: MapPin,
    },
    {
      id: 'empty',
      title: 'Start Empty',
      subtitle: 'Begin with a completely blank staging map (0 airports, 0 routes).',
      badge: '0 airports · 0 routes',
      icon: FilePlus2,
    },
  ];

  const handleCreateSlotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slotName.trim() || busy) return;
    const effectiveSource = slotSource === 'staging' && !stagingDoc ? 'live' : slotSource;
    await onSaveSlot({
      name: slotName.trim(),
      note: slotNote.trim(),
      source: effectiveSource,
    });
    setSlotName('');
    setSlotNote('');
  };

  const handleRenameSubmit = async (slot: NetworkSaveSlot) => {
    const clean = renameDraft.trim();
    if (!clean || busy) return;
    await onRenameSlot(slot, clean);
    setRenamingSlotId(null);
    setRenameDraft('');
  };

  const tabs = [
    ...(stagingDoc
      ? [{ id: 'overview' as const, label: 'Handoff Activity', icon: History, count: null as number | null }]
      : []),
    {
      id: 'slots' as const,
      label: 'Save Slots',
      icon: Bookmark,
      count: saveSlots.length > 0 ? saveSlots.length : null,
    },
    {
      id: 'setup' as const,
      label: stagingDoc ? 'Reset / Re-Init' : 'Start Staging',
      icon: RotateCcw,
      count: null as number | null,
    },
    ...(stagingDoc || backupDoc
      ? [{ id: 'backup' as const, label: 'Live Backup', icon: ArchiveRestore, count: null as number | null }]
      : []),
  ];

  return (
    <div
      className="fixed inset-0 z-[1060] flex items-center justify-center bg-black/55 backdrop-blur-[4px] p-4"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="staging-workspace-title"
        onClick={(e) => e.stopPropagation()}
        className="apple-glass modal-card-in w-full max-w-2xl overflow-hidden rounded-[22px] flex flex-col max-h-[88vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-black/[0.07] dark:border-white/[0.09] px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-600 text-white shadow-[0_6px_14px_-4px_rgba(124,58,237,0.5)]">
              <GitBranch className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0">
              <h2
                id="staging-workspace-title"
                className="text-sm font-bold tracking-tight text-[var(--ink)] truncate"
              >
                {stagingDoc ? 'Staging Overhaul Workspace' : 'Start Staging Overhaul'}
              </h2>
              <p className="font-mono text-[11px] text-[var(--ink-muted)] truncate">
                {stagingDoc
                  ? `Shared admin draft · rev #${stagingDoc.revision} · ${stagingDoc.data.airports.length} airports · ${stagingDoc.data.routes.length} routes`
                  : 'Shared admin workspace · Live map & DEAT Loader remain untouched'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close staging workspace"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/[0.05] dark:bg-white/[0.08] text-[var(--ink)] hover:bg-black/[0.09] dark:hover:bg-white/[0.14] transition-colors shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Section Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto border-b border-black/[0.07] dark:border-white/[0.09] bg-black/[0.02] dark:bg-white/[0.025] px-5 pt-2">
          {tabs.map(({ id, label, icon: Icon, count }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setTab(id);
                setConfirmDelete(false);
                setConfirmRestore(false);
                setConfirmLoadSlotId(null);
                setConfirmOverwriteSlotId(null);
                setConfirmDeleteSlotId(null);
              }}
              className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 font-mono text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                tab === id
                  ? 'border-violet-600 text-violet-700 dark:text-violet-400'
                  : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
              {count !== null && (
                <span className="rounded-md bg-violet-600/15 px-1.5 py-0.2 font-mono text-[10px] font-bold text-violet-700 dark:text-violet-300">
                  {count}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {tab === 'overview' && stagingDoc && (
            <>
              <div className="rounded-2xl border border-violet-500/25 bg-violet-500/[0.06] dark:bg-violet-500/[0.11] p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[var(--ink)]">
                    Ready to go live with the overhaul?
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">
                    Review the full diff against the current Live network. A backup of Live is
                    saved automatically before cutover.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={onOpenPromote}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#EE1C25] px-3.5 font-mono text-xs font-semibold text-white shadow-[0_6px_14px_-4px_rgba(238,28,37,0.45)] hover:bg-[#d8161f] transition-colors shrink-0"
                >
                  <Rocket className="h-3.5 w-3.5" />
                  <span>Promote to Live</span>
                </button>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-[var(--ink-secondary)]">
                    Recent Staging Saves (Last {stagingDoc.history.length})
                  </h3>
                  <span className="font-mono text-[10.5px] text-[var(--ink-muted)]">
                    Synced via Firebase
                  </span>
                </div>

                {stagingDoc.history.length === 0 ? (
                  <div className="rounded-2xl border border-black/[0.07] dark:border-white/[0.09] px-4 py-5 text-center text-xs text-[var(--ink-muted)]">
                    No save history recorded yet.
                  </div>
                ) : (
                  <div className="rounded-2xl border border-black/[0.07] dark:border-white/[0.09] divide-y divide-black/[0.06] dark:divide-white/[0.08] overflow-hidden">
                    {stagingDoc.history.map((entry) => (
                      <div
                        key={`${entry.revision}-${entry.savedAt}`}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 px-3.5 py-2.5 bg-black/[0.015] dark:bg-white/[0.02]"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[10.5px] font-bold text-violet-700 dark:text-violet-400">
                              rev #{entry.revision}
                            </span>
                            <span className="text-xs font-medium text-[var(--ink)] truncate">
                              {entry.note || 'Saved staging changes'}
                            </span>
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 font-mono text-[10.5px] text-[var(--ink-muted)]">
                            <span className="truncate">{entry.savedByEmail}</span>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 shrink-0">
                              <Clock className="h-3 w-3" />
                              {formatTimestamp(entry.savedAt)}
                            </span>
                          </div>
                        </div>
                        <span className="font-mono text-[10.5px] tabular-nums text-[var(--ink-secondary)] shrink-0">
                          {entry.airportCount} ap · {entry.routeCount} rt
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'slots' && (
            <>
              {slotsPermissionError && (
                <div className="rounded-2xl border border-amber-500/50 bg-amber-500/10 p-3.5 space-y-2 text-xs text-amber-900 dark:text-amber-200">
                  <div className="flex items-start gap-2 font-semibold">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>
                      Firestore Rules need access for{' '}
                      <code className="font-mono">networkSlots</code> before slots can sync.
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed opacity-90">
                    Add <code className="font-mono">match /networkSlots/{'{slotId}'}</code> above
                    your catch-all rule in Firebase Console → Firestore → Rules, then refresh.
                  </p>
                </div>
              )}

              {/* Create New Named Save Slot */}
              <form
                onSubmit={handleCreateSlotSubmit}
                className="rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.02] dark:bg-white/[0.03] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-[var(--ink)]">Save New Named Slot</h3>
                  <div
                    role="group"
                    aria-label="Snapshot source"
                    className="inline-flex rounded-lg border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.03] dark:bg-white/[0.05] p-0.5"
                  >
                    <button
                      type="button"
                      disabled={!stagingDoc}
                      onClick={() => setSlotSource('staging')}
                      className={`rounded-md px-2.5 py-1 font-mono text-[10.5px] font-semibold transition-colors disabled:opacity-40 ${
                        slotSource === 'staging' && stagingDoc
                          ? 'bg-violet-600 text-white'
                          : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                      }`}
                    >
                      From Staging
                    </button>
                    <button
                      type="button"
                      onClick={() => setSlotSource('live')}
                      className={`rounded-md px-2.5 py-1 font-mono text-[10.5px] font-semibold transition-colors ${
                        slotSource === 'live' || !stagingDoc
                          ? 'bg-[var(--surface)] text-[var(--ink)] shadow-sm'
                          : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                      }`}
                    >
                      From Live
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={slotName}
                    onChange={(e) => setSlotName(e.target.value)}
                    placeholder="Slot name (e.g. EU Hub Proposal)"
                    aria-label="Save slot name"
                    maxLength={64}
                    className="h-9 rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[var(--surface)] px-3 text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:border-violet-600 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={slotNote}
                    onChange={(e) => setSlotNote(e.target.value)}
                    placeholder="Optional note..."
                    aria-label="Save slot note"
                    maxLength={140}
                    className="h-9 rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[var(--surface)] px-3 text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:border-violet-600 focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[10.5px] text-[var(--ink-muted)] tabular-nums">
                    {slotSource === 'staging' && stagingDoc
                      ? `Snapshot: Staging rev #${stagingDoc.revision} (${stagingDoc.data.airports.length} ap · ${stagingDoc.data.routes.length} rt)`
                      : `Snapshot: Live network (${liveAirportCount} ap · ${liveRouteCount} rt)`}
                  </span>
                  <button
                    type="submit"
                    disabled={busy || !slotName.trim() || slotsPermissionError}
                    className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-violet-600 px-3.5 font-mono text-[11px] font-semibold text-white hover:bg-violet-700 disabled:opacity-40 transition-colors"
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>{busy ? 'Saving...' : 'Save Slot'}</span>
                  </button>
                </div>
              </form>

              {/* Saved Slots List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-[var(--ink-secondary)]">
                    Saved Database Slots ({saveSlots.length})
                  </h3>
                  <span className="font-mono text-[10.5px] text-[var(--ink-muted)]">
                    Load any slot into Staging
                  </span>
                </div>

                {saveSlots.length === 0 ? (
                  <div className="rounded-2xl border border-black/[0.07] dark:border-white/[0.09] px-4 py-6 text-center space-y-1">
                    <div className="text-xs font-semibold text-[var(--ink)]">No save slots yet</div>
                    <p className="text-xs text-[var(--ink-muted)]">
                      Save different drafts or network proposals above so admins can switch between
                      them in Staging anytime.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {saveSlots.map((slot) => {
                      const isRenaming = renamingSlotId === slot.id;
                      const isConfirmLoad = confirmLoadSlotId === slot.id;
                      const isConfirmOverwrite = confirmOverwriteSlotId === slot.id;
                      const isConfirmDelete = confirmDeleteSlotId === slot.id;

                      return (
                        <div
                          key={slot.id}
                          className="rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.015] dark:bg-white/[0.025] p-3.5 space-y-2.5"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              {isRenaming ? (
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={renameDraft}
                                    onChange={(e) => setRenameDraft(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        handleRenameSubmit(slot);
                                      } else if (e.key === 'Escape') {
                                        setRenamingSlotId(null);
                                      }
                                    }}
                                    autoFocus
                                    maxLength={64}
                                    className="h-7 flex-1 min-w-0 rounded-lg border border-violet-600 bg-[var(--surface)] px-2 text-xs font-semibold text-[var(--ink)] focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    disabled={busy || !renameDraft.trim()}
                                    onClick={() => handleRenameSubmit(slot)}
                                    aria-label="Confirm rename"
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-40"
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => setRenamingSlotId(null)}
                                    aria-label="Cancel rename"
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-black/[0.1] dark:border-white/[0.12] text-[var(--ink-muted)] hover:text-[var(--ink)]"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-bold text-[var(--ink)] truncate">
                                    {slot.name}
                                  </span>
                                  <span
                                    className={`rounded-md px-1.5 py-0.5 font-mono text-[9.5px] font-semibold ${
                                      slot.source === 'live'
                                        ? 'bg-red-500/12 text-[#EE1C25]'
                                        : 'bg-violet-500/15 text-violet-700 dark:text-violet-300'
                                    }`}
                                  >
                                    {slot.source === 'live' ? 'Live snapshot' : 'Staging snapshot'}
                                  </span>
                                </div>
                              )}
                              {slot.note && (
                                <p className="mt-0.5 text-xs text-[var(--ink-secondary)] break-words">
                                  {slot.note}
                                </p>
                              )}
                              <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[10.5px] text-[var(--ink-muted)]">
                                <span className="truncate">{slot.updatedByEmail}</span>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="h-3 w-3" />
                                  {formatTimestamp(slot.updatedAt)}
                                </span>
                              </div>
                            </div>

                            <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--ink)] shrink-0">
                              {slot.data.airports.length} ap · {slot.data.routes.length} rt
                            </span>
                          </div>

                          {/* Slot Action Row */}
                          {isConfirmLoad ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-500/40 bg-violet-500/10 px-3 py-2 text-[11px]">
                              <span className="text-[var(--ink)] font-medium">
                                Replace shared Staging with <strong>{slot.name}</strong>? (Live
                                stays untouched.)
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setConfirmLoadSlotId(null)}
                                  className="rounded-lg border border-black/[0.1] dark:border-white/[0.14] px-2.5 py-1 font-mono text-[10.5px] text-[var(--ink)]"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={async () => {
                                    await onLoadSlotIntoStaging(slot);
                                    setConfirmLoadSlotId(null);
                                  }}
                                  className="rounded-lg bg-violet-600 px-2.5 py-1 font-mono text-[10.5px] font-semibold text-white hover:bg-violet-700"
                                >
                                  {busy ? 'Loading...' : 'Confirm Load'}
                                </button>
                              </div>
                            </div>
                          ) : isConfirmOverwrite ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/45 bg-amber-500/10 px-3 py-2 text-[11px]">
                              <span className="text-amber-900 dark:text-amber-200 font-medium">
                                Overwrite slot <strong>{slot.name}</strong> with current Staging?
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setConfirmOverwriteSlotId(null)}
                                  className="rounded-lg border border-black/[0.1] dark:border-white/[0.14] px-2.5 py-1 font-mono text-[10.5px] text-[var(--ink)]"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={async () => {
                                    await onOverwriteSlot(slot);
                                    setConfirmOverwriteSlotId(null);
                                  }}
                                  className="rounded-lg bg-amber-600 px-2.5 py-1 font-mono text-[10.5px] font-semibold text-white hover:bg-amber-700"
                                >
                                  {busy ? 'Updating...' : 'Overwrite Slot'}
                                </button>
                              </div>
                            </div>
                          ) : isConfirmDelete ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-[11px]">
                              <span className="text-[var(--err)] font-medium">
                                Delete save slot <strong>{slot.name}</strong>?
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setConfirmDeleteSlotId(null)}
                                  className="rounded-lg border border-black/[0.1] dark:border-white/[0.14] px-2.5 py-1 font-mono text-[10.5px] text-[var(--ink)]"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={async () => {
                                    await onDeleteSlot(slot);
                                    setConfirmDeleteSlotId(null);
                                  }}
                                  className="rounded-lg bg-[#EE1C25] px-2.5 py-1 font-mono text-[10.5px] font-semibold text-white hover:bg-[#d8161f]"
                                >
                                  {busy ? 'Deleting...' : 'Delete'}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    if (!stagingDoc) {
                                      onLoadSlotIntoStaging(slot);
                                    } else {
                                      setConfirmLoadSlotId(slot.id);
                                      setConfirmOverwriteSlotId(null);
                                      setConfirmDeleteSlotId(null);
                                    }
                                  }}
                                  className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-violet-600 px-2.5 font-mono text-[10.5px] font-semibold text-white hover:bg-violet-700 disabled:opacity-40 transition-colors"
                                >
                                  <Download className="h-3 w-3" />
                                  <span>Load into Staging</span>
                                </button>
                                {stagingDoc && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => {
                                      setConfirmOverwriteSlotId(slot.id);
                                      setConfirmLoadSlotId(null);
                                      setConfirmDeleteSlotId(null);
                                    }}
                                    title="Overwrite this slot with the current Staging network"
                                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-black/[0.09] dark:border-white/[0.12] bg-[var(--surface)] px-2.5 font-mono text-[10.5px] font-medium text-[var(--ink)] hover:bg-black/[0.04] dark:hover:bg-white/[0.07] disabled:opacity-40 transition-colors"
                                  >
                                    <RefreshCw className="h-3 w-3" />
                                    <span>Update</span>
                                  </button>
                                )}
                              </div>

                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setRenamingSlotId(slot.id);
                                    setRenameDraft(slot.name);
                                  }}
                                  title="Rename slot"
                                  aria-label={`Rename slot ${slot.name}`}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] hover:text-[var(--ink)] transition-colors"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setConfirmDeleteSlotId(slot.id);
                                    setConfirmLoadSlotId(null);
                                    setConfirmOverwriteSlotId(null);
                                  }}
                                  title="Delete slot"
                                  aria-label={`Delete slot ${slot.name}`}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-red-500/10 hover:text-[var(--err)] transition-colors"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'setup' && (
            <>
              <p className="text-xs leading-relaxed text-[var(--ink-secondary)]">
                {stagingDoc
                  ? 'Resetting Staging replaces the shared staging draft for all admins. Your Live map and DEAT Loader are never affected.'
                  : 'Create the shared Staging workspace so multiple admins can develop the new route network over multiple days without touching the live map.'}
              </p>

              <div className="space-y-2" role="radiogroup" aria-label="Staging initialization mode">
                {initOptions.map(({ id, title, subtitle, badge, icon: Icon }) => {
                  const selected = initMode === id;
                  return (
                    <label
                      key={id}
                      className={`flex items-start gap-3 rounded-2xl border p-3.5 cursor-pointer transition-colors ${
                        selected
                          ? 'border-violet-600 bg-violet-500/[0.07] dark:bg-violet-500/[0.14]'
                          : 'border-black/[0.08] dark:border-white/[0.1] hover:bg-black/[0.03] dark:hover:bg-white/[0.04]'
                      }`}
                    >
                      <input
                        type="radio"
                        name="staging-init-mode"
                        value={id}
                        checked={selected}
                        onChange={() => setInitMode(id)}
                        className="mt-1 accent-violet-600 cursor-pointer"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--ink)]">
                            <Icon className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                            {title}
                          </span>
                          <span className="font-mono text-[10.5px] tabular-nums text-[var(--ink-muted)]">
                            {badge}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-[var(--ink-muted)] leading-relaxed">
                          {subtitle}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="staging-init-note"
                  className="block text-xs font-semibold text-[var(--ink-secondary)]"
                >
                  Kickoff note (optional)
                </label>
                <input
                  id="staging-init-note"
                  type="text"
                  value={initNote}
                  onChange={(e) => setInitNote(e.target.value)}
                  placeholder="e.g. Starting Q4 network overhaul with fresh European routes"
                  className="h-9 w-full rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-black/[0.03] dark:bg-white/[0.05] px-3 text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:border-violet-600 focus:outline-none"
                />
              </div>

              {stagingDoc && (
                <div className="pt-2 border-t border-black/[0.07] dark:border-white/[0.09]">
                  {!confirmDelete ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmDelete(true)}
                      className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium text-[var(--err)] hover:underline"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Delete Staging workspace completely</span>
                    </button>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-500/40 bg-red-500/[0.07] px-3.5 py-2.5 text-xs">
                      <span className="text-[var(--err)] font-medium">
                        Permanently delete the shared Staging draft? (Live map stays untouched.)
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmDelete(false)}
                          className="rounded-lg border border-black/[0.1] dark:border-white/[0.14] px-2.5 py-1 font-mono text-[11px] text-[var(--ink)]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={onDeleteStaging}
                          className="rounded-lg bg-[#EE1C25] px-2.5 py-1 font-mono text-[11px] font-semibold text-white hover:bg-[#d8161f]"
                        >
                          {busy ? 'Deleting...' : 'Confirm Delete'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {tab === 'backup' && (
            <div className="space-y-3">
              {!backupDoc ? (
                <div className="rounded-2xl border border-black/[0.07] dark:border-white/[0.09] px-4 py-6 text-center space-y-1">
                  <div className="text-xs font-semibold text-[var(--ink)]">
                    No automatic backup saved yet
                  </div>
                  <p className="text-xs text-[var(--ink-muted)]">
                    The first time you promote Staging to Live, the previous Live network is
                    automatically backed up here for 1-click rollback.
                  </p>
                </div>
              ) : (
                <div className="rounded-2xl border border-black/[0.08] dark:border-white/[0.1] p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-[var(--ink)]">
                        Previous Live Network Snapshot
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--ink-muted)]">{backupDoc.reason}</p>
                      <p className="mt-1 font-mono text-[11px] text-[var(--ink-secondary)]">
                        Saved {formatTimestamp(backupDoc.updatedAt)} by {backupDoc.updatedByEmail}
                      </p>
                    </div>
                    <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--ink)] shrink-0">
                      {backupDoc.data.airports.length} ap · {backupDoc.data.routes.length} rt
                    </span>
                  </div>

                  {!confirmRestore ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmRestore(true)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-600/50 bg-amber-500/10 px-3.5 font-mono text-xs font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-500/18 transition-colors"
                    >
                      <ArchiveRestore className="h-3.5 w-3.5" />
                      <span>Restore Live from Backup</span>
                    </button>
                  ) : (
                    <div className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-3 space-y-2.5">
                      <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                        <span>
                          This immediately replaces the <strong>Live</strong> map and DEAT Loader
                          with the backed-up network ({backupDoc.data.airports.length} airports,{' '}
                          {backupDoc.data.routes.length} routes).
                        </span>
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmRestore(false)}
                          className="rounded-lg border border-black/[0.1] dark:border-white/[0.15] px-3 py-1.5 font-mono text-[11px] text-[var(--ink)]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={onRestoreBackup}
                          className="rounded-lg bg-amber-600 px-3 py-1.5 font-mono text-[11px] font-semibold text-white hover:bg-amber-700"
                        >
                          {busy ? 'Restoring...' : 'Confirm Live Rollback'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-black/[0.07] dark:border-white/[0.09] bg-black/[0.02] dark:bg-white/[0.03] px-5 py-3.5">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="h-9 rounded-xl border border-black/[0.1] dark:border-white/[0.12] px-4 font-mono text-xs font-medium text-[var(--ink)] hover:bg-black/[0.04] dark:hover:bg-white/[0.07] transition-colors"
          >
            Close
          </button>
          {tab === 'setup' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onInitializeStaging(initMode, initNote)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-violet-600 px-4 font-mono text-xs font-semibold text-white shadow-[0_6px_14px_-4px_rgba(124,58,237,0.45)] hover:bg-violet-700 disabled:opacity-45 transition-colors"
            >
              <GitBranch className="h-3.5 w-3.5" />
              <span>
                {busy
                  ? 'Creating...'
                  : stagingDoc
                    ? 'Reset Staging Workspace'
                    : 'Create Staging Workspace'}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
