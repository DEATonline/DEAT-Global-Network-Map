import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudDownload,
  Download,
  GitMerge,
  Loader2,
  LogOut,
  Plane,
  Redo2,
  Replace,
  RotateCcw,
  Search,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { FleetAircraft, FleetData } from '../types/network';
import {
  formatFuelValue,
  formatPilopsStatusLabel,
  mergeFleetImport,
  normalizeIcaoField,
  normalizeRegistration,
  sanitizeFleetPayload,
} from '../utils/fleetUtils';
import {
  fetchDeatFleetFromLoader,
  onDeatLoaderStateChange,
} from '../services/deatLoaderService';

type FleetSortField =
  | 'registration'
  | 'aircraftType'
  | 'category'
  | 'currentLocation'
  | 'defaultLocation'
  | 'status'
  | 'parked'
  | 'isInsideOperatingArea'
  | 'seats'
  | 'fuelPercent';

interface PendingFleetImport {
  sourceLabel: string;
  aircrafts: FleetAircraft[];
  fetchedAt: number | null;
}

interface AircraftEditorModalProps {
  open: boolean;
  firebaseReady: boolean;
  adminEmail: string | null;
  draft: FleetData;
  isDirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  remoteConflict: boolean;
  fleetPermissionError: boolean;
  publishing: boolean;
  lastUpdatedAt: string | null;
  lastUpdatedByEmail: string | null;
  pilopsFetchedAt: number | null;
  onUpdateDraft: (updater: (prev: FleetData) => FleetData, fetchedAt?: number | null) => void;
  onUndo: () => void;
  onRedo: () => void;
  onDiscardDraft: () => void;
  onReloadRemote: () => void;
  onDismissConflict: () => void;
  onPublish: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onClose: () => void;
  onNotify: (tone: 'info' | 'success' | 'warning' | 'error', text: string) => void;
}

function formatTimestamp(value: string | number | null): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getStatusBadgeClasses(status: string): string {
  const upper = status.toUpperCase();
  if (upper === 'AVAILABLE') {
    return 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  }
  if (upper === 'IN_USE' || upper === 'IN_FLIGHT' || upper === 'BOOKED') {
    return 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35';
  }
  if (upper === 'MAINTENANCE' || upper === 'DISABLED') {
    return 'bg-red-500/12 text-[#EE1C25] border-red-500/30';
  }
  return 'bg-[var(--surface-alt)] text-[var(--ink-secondary)] border-[var(--border)]';
}

export function AircraftEditorModal({
  open,
  firebaseReady,
  adminEmail,
  draft,
  isDirty,
  canUndo,
  canRedo,
  remoteConflict,
  fleetPermissionError,
  publishing,
  lastUpdatedAt,
  lastUpdatedByEmail,
  pilopsFetchedAt,
  onUpdateDraft,
  onUndo,
  onRedo,
  onDiscardDraft,
  onReloadRemote,
  onDismissConflict,
  onPublish,
  onSignOut,
  onClose,
  onNotify,
}: AircraftEditorModalProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [sortField, setSortField] = useState<FleetSortField>('registration');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  // Form state (strictly Pilops fields)
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [acId, setAcId] = useState('');
  const [acRegistration, setAcRegistration] = useState('');
  const [acType, setAcType] = useState('');
  const [acAirframe, setAcAirframe] = useState('');
  const [acCategory, setAcCategory] = useState('AIRLINERS');
  const [acStatus, setAcStatus] = useState('AVAILABLE');
  const [acCurrentLocation, setAcCurrentLocation] = useState('');
  const [acDefaultLocation, setAcDefaultLocation] = useState('');
  const [acSeats, setAcSeats] = useState('0');
  const [acFuel, setAcFuel] = useState('0');
  const [acFuelCapacity, setAcFuelCapacity] = useState('0');
  const [acFuelPercent, setAcFuelPercent] = useState('0');
  const [acParked, setAcParked] = useState(true);
  const [acInsideOpArea, setAcInsideOpArea] = useState(true);
  const [formError, setFormError] = useState('');

  // Pilops loader state & Merge/Replace prompt
  const [loaderFetching, setLoaderFetching] = useState(false);
  const [loaderState, setLoaderState] = useState<{
    detected: boolean;
    connected: boolean;
    version?: string;
  }>({ detected: false, connected: false });
  const [loaderNotice, setLoaderNotice] = useState<{
    tone: 'info' | 'warning' | 'error';
    text: string;
  } | null>(null);
  const [pendingImport, setPendingImport] = useState<PendingFleetImport | null>(null);
  const [confirmDiscardOnClose, setConfirmDiscardOnClose] = useState(false);

  const importInputRef = useRef<HTMLInputElement | null>(null);

  // Listen for DEAT Loader extension ready / connection updates while modal is open
  useEffect(() => {
    if (!open) return;
    return onDeatLoaderStateChange((state) => {
      setLoaderState({
        detected: true,
        connected: state.connected,
        version: state.version,
      });
    });
  }, [open]);

  // Reset transient modal flags when opened
  useEffect(() => {
    if (!open) return;
    setFormError('');
    setLoaderNotice(null);
    setPendingImport(null);
    setConfirmDiscardOnClose(false);
  }, [open]);

  // Keyboard shortcuts (Escape / Undo / Redo)
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pendingImport) {
          setPendingImport(null);
          return;
        }
        if (confirmDiscardOnClose) {
          setConfirmDiscardOnClose(false);
          return;
        }
        if (isDirty) {
          setConfirmDiscardOnClose(true);
        } else {
          onClose();
        }
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT');
      if (!mod || isInput) return;

      if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        if (canUndo) onUndo();
      } else if (
        (e.key.toLowerCase() === 'z' && e.shiftKey) ||
        e.key.toLowerCase() === 'y'
      ) {
        e.preventDefault();
        if (canRedo) onRedo();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, pendingImport, confirmDiscardOnClose, isDirty, canUndo, canRedo, onUndo, onRedo, onClose]);

  const statusOptions = useMemo(() => {
    const set = new Set<string>(['AVAILABLE', 'IN_USE']);
    draft.aircrafts.forEach((a) => {
      if (a.status) set.add(a.status);
    });
    return [...set].sort();
  }, [draft.aircrafts]);

  const categoryOptions = useMemo(() => {
    const set = new Set<string>();
    draft.aircrafts.forEach((a) => {
      if (a.category) set.add(a.category);
    });
    return [...set].sort();
  }, [draft.aircrafts]);

  const fleetStats = useMemo(() => {
    let available = 0;
    let inUse = 0;
    let parked = 0;
    let totalSeats = 0;
    draft.aircrafts.forEach((a) => {
      if (a.status === 'AVAILABLE') available += 1;
      if (a.status === 'IN_USE') inUse += 1;
      if (a.parked) parked += 1;
      totalSeats += a.seats || 0;
    });
    return {
      total: draft.aircrafts.length,
      available,
      inUse,
      parked,
      totalSeats,
    };
  }, [draft.aircrafts]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const indexed = draft.aircrafts.map((aircraft, origIdx) => ({ aircraft, origIdx }));

    const filtered = indexed.filter(({ aircraft }) => {
      if (statusFilter !== 'ALL' && aircraft.status !== statusFilter) return false;
      if (categoryFilter !== 'ALL' && aircraft.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        aircraft.registration.toLowerCase().includes(q) ||
        aircraft.aircraftType.toLowerCase().includes(q) ||
        aircraft.simbriefAirframe.toLowerCase().includes(q) ||
        aircraft.category.toLowerCase().includes(q) ||
        aircraft.currentLocation.toLowerCase().includes(q) ||
        aircraft.defaultLocation.toLowerCase().includes(q) ||
        aircraft.status.toLowerCase().includes(q) ||
        aircraft.id.toLowerCase().includes(q)
      );
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    filtered.sort((a, b) => {
      const aa = a.aircraft;
      const bb = b.aircraft;
      switch (sortField) {
        case 'registration':
          return aa.registration.localeCompare(bb.registration) * dir;
        case 'aircraftType':
          return aa.aircraftType.localeCompare(bb.aircraftType) * dir;
        case 'category':
          return aa.category.localeCompare(bb.category) * dir;
        case 'currentLocation':
          return aa.currentLocation.localeCompare(bb.currentLocation) * dir;
        case 'defaultLocation':
          return aa.defaultLocation.localeCompare(bb.defaultLocation) * dir;
        case 'status':
          return aa.status.localeCompare(bb.status) * dir;
        case 'parked':
          return (Number(aa.parked) - Number(bb.parked)) * dir;
        case 'isInsideOperatingArea':
          return (Number(aa.isInsideOperatingArea) - Number(bb.isInsideOperatingArea)) * dir;
        case 'seats':
          return (aa.seats - bb.seats) * dir;
        case 'fuelPercent':
          return (aa.fuelPercent - bb.fuelPercent) * dir;
        default:
          return 0;
      }
    });

    return filtered;
  }, [draft.aircrafts, search, statusFilter, categoryFilter, sortField, sortDir]);

  const mergePreview = useMemo(() => {
    if (!pendingImport) return null;
    return mergeFleetImport(draft.aircrafts, pendingImport.aircrafts);
  }, [draft.aircrafts, pendingImport]);

  if (!open) return null;

  const requestClose = () => {
    if (isDirty) {
      setConfirmDiscardOnClose(true);
    } else {
      onClose();
    }
  };

  const resetForm = () => {
    setEditingIndex(null);
    setAcId('');
    setAcRegistration('');
    setAcType('');
    setAcAirframe('');
    setAcCategory('AIRLINERS');
    setAcStatus('AVAILABLE');
    setAcCurrentLocation('');
    setAcDefaultLocation('');
    setAcSeats('0');
    setAcFuel('0');
    setAcFuelCapacity('0');
    setAcFuelPercent('0');
    setAcParked(true);
    setAcInsideOpArea(true);
    setFormError('');
  };

  const handleSelectRow = (aircraft: FleetAircraft, origIdx: number) => {
    setEditingIndex(origIdx);
    setAcId(aircraft.id);
    setAcRegistration(aircraft.registration);
    setAcType(aircraft.aircraftType);
    setAcAirframe(aircraft.simbriefAirframe);
    setAcCategory(aircraft.category || 'AIRLINERS');
    setAcStatus(aircraft.status || 'AVAILABLE');
    setAcCurrentLocation(aircraft.currentLocation);
    setAcDefaultLocation(aircraft.defaultLocation);
    setAcSeats(String(aircraft.seats));
    setAcFuel(String(aircraft.fuel));
    setAcFuelCapacity(String(aircraft.fuelCapacity));
    setAcFuelPercent(String(aircraft.fuelPercent));
    setAcParked(aircraft.parked);
    setAcInsideOpArea(aircraft.isInsideOperatingArea);
    setFormError('');
  };

  const handleFuelOrCapacityChange = (nextFuelStr: string, nextCapStr: string) => {
    setAcFuel(nextFuelStr);
    setAcFuelCapacity(nextCapStr);
    const f = Number(nextFuelStr);
    const cap = Number(nextCapStr);
    if (Number.isFinite(f) && Number.isFinite(cap) && cap > 0) {
      const pct = Math.min(100, Math.max(0, Math.round((f / cap) * 100)));
      setAcFuelPercent(String(pct));
    }
  };

  const handleSubmitAircraft = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const reg = normalizeRegistration(acRegistration);
    if (!reg) {
      setFormError('Registration is required (e.g. NFUHZD).');
      return;
    }

    const typeClean = acType.trim().slice(0, 80);
    if (!typeClean) {
      setFormError('Aircraft type is required (e.g. Airbus A320neo).');
      return;
    }

    const seatsNum = Math.max(0, Math.round(Number(acSeats) || 0));
    const fuelNum = Math.max(0, Math.round((Number(acFuel) || 0) * 100) / 100);
    const fuelCapNum = Math.max(0, Math.round((Number(acFuelCapacity) || 0) * 100) / 100);
    const fuelPctNum = Math.min(100, Math.max(0, Math.round(Number(acFuelPercent) || 0)));

    const duplicateIdx = draft.aircrafts.findIndex(
      (a, idx) => idx !== editingIndex && a.registration.toUpperCase() === reg,
    );
    if (duplicateIdx >= 0) {
      setFormError(`An aircraft with registration ${reg} already exists in the fleet.`);
      return;
    }

    const entry: FleetAircraft = {
      id: acId.trim().slice(0, 80) || `manual-${reg.toLowerCase()}`,
      registration: reg,
      currentLocation: normalizeIcaoField(acCurrentLocation),
      defaultLocation: normalizeIcaoField(acDefaultLocation),
      status: acStatus.trim().toUpperCase().slice(0, 40) || 'AVAILABLE',
      parked: acParked,
      aircraftType: typeClean,
      simbriefAirframe: acAirframe.trim().toUpperCase().slice(0, 24),
      category: acCategory.trim().toUpperCase().slice(0, 40) || 'AIRLINERS',
      seats: seatsNum,
      fuel: fuelNum,
      fuelCapacity: fuelCapNum,
      fuelPercent: fuelPctNum,
      isInsideOperatingArea: acInsideOpArea,
    };

    onUpdateDraft((prev) => {
      const next = [...prev.aircrafts];
      if (editingIndex !== null && editingIndex >= 0 && editingIndex < next.length) {
        next[editingIndex] = entry;
      } else {
        next.push(entry);
      }
      return { aircrafts: next };
    });

    onNotify(
      'success',
      editingIndex !== null
        ? `Updated ${entry.registration} (${entry.aircraftType}) in draft.`
        : `Added ${entry.registration} (${entry.aircraftType}) to draft.`,
    );
    resetForm();
  };

  const handleDeleteAircraft = (origIdx: number) => {
    const target = draft.aircrafts[origIdx];
    onUpdateDraft((prev) => ({
      aircrafts: prev.aircrafts.filter((_, i) => i !== origIdx),
    }));
    if (editingIndex === origIdx) {
      resetForm();
    } else if (editingIndex !== null && editingIndex > origIdx) {
      setEditingIndex(editingIndex - 1);
    }
    if (target) {
      onNotify('info', `Removed ${target.registration} from draft.`);
    }
  };

  const handleFetchFromPilops = async () => {
    setLoaderFetching(true);
    setLoaderNotice(null);
    setFormError('');
    try {
      const res = await fetchDeatFleetFromLoader({ force: true, timeoutMs: 5000 });

      if (res.wrongOrigin) {
        setLoaderNotice({
          tone: 'warning',
          text:
            res.error ||
            'DEAT Loader only connects on https://deatonline.github.io. You can still use Import JSON here.',
        });
        return;
      }

      if (!res.installed) {
        setLoaderState((prev) => ({ ...prev, detected: false, connected: false }));
        setLoaderNotice({
          tone: 'warning',
          text: 'DEAT Loader browser extension did not respond. Make sure it is installed, enabled, and updated on this browser.',
        });
        return;
      }

      setLoaderState((prev) => ({ ...prev, detected: true, connected: res.connected }));

      if (!res.connected) {
        setLoaderNotice({
          tone: 'warning',
          text:
            res.error ||
            'DEAT Loader is installed, but you are not signed in to Pilops. Open the extension, log in to Pilops, and try again.',
        });
        return;
      }

      if (!res.inDeatAirline) {
        setLoaderNotice({
          tone: 'error',
          text:
            res.error ||
            'Your signed-in Pilops account is not currently in the DEAT airline.',
        });
        return;
      }

      if (res.error) {
        setLoaderNotice({ tone: 'error', text: res.error });
        return;
      }

      if (res.aircrafts.length === 0) {
        setLoaderNotice({
          tone: 'info',
          text: 'Pilops returned 0 owned DEAT aircraft.',
        });
        return;
      }

      setPendingImport({
        sourceLabel: 'Pilops (DEAT Loader)',
        aircrafts: res.aircrafts,
        fetchedAt: res.fetchedAt ?? Date.now(),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch fleet from DEAT Loader.';
      setLoaderNotice({ tone: 'error', text: msg });
    } finally {
      setLoaderFetching(false);
    }
  };

  const handleImportJsonFile = async (file: File) => {
    setFormError('');
    setLoaderNotice(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const sanitized = sanitizeFleetPayload(parsed);
      if (sanitized.aircrafts.length === 0) {
        throw new Error("JSON must contain an 'aircrafts' array with valid aircraft entries.");
      }
      const fetchedAt =
        parsed && typeof parsed === 'object' && typeof parsed.fetchedAt === 'number'
          ? parsed.fetchedAt
          : null;
      setPendingImport({
        sourceLabel: file.name,
        aircrafts: sanitized.aircrafts,
        fetchedAt,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to parse fleet JSON file.';
      setFormError(msg);
      onNotify('error', msg);
    }
  };

  const handleConfirmPendingImport = (strategy: 'merge' | 'replace') => {
    if (!pendingImport) return;
    if (strategy === 'merge') {
      const preview = mergeFleetImport(draft.aircrafts, pendingImport.aircrafts);
      onUpdateDraft(() => preview.merged, pendingImport.fetchedAt);
      onNotify(
        'success',
        `Merged fleet from ${pendingImport.sourceLabel}: +${preview.addedCount} added, ${preview.updatedCount} updated${
          preview.keptExistingCount ? `, ${preview.keptExistingCount} existing kept` : ''
        }.`,
      );
    } else {
      onUpdateDraft(
        () => ({ aircrafts: pendingImport.aircrafts.map((a) => ({ ...a })) }),
        pendingImport.fetchedAt,
      );
      onNotify(
        'success',
        `Replaced fleet draft with ${pendingImport.aircrafts.length} aircraft from ${pendingImport.sourceLabel}.`,
      );
    }
    resetForm();
    setPendingImport(null);
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      pilopsFetchedAt,
      aircrafts: draft.aircrafts,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'deat-fleet-backup.json';
    a.click();
    URL.revokeObjectURL(url);
    onNotify('info', 'Exported fleet JSON backup.');
  };

  const toggleSort = (field: FleetSortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'seats' || field === 'fuelPercent' ? 'desc' : 'asc');
    }
  };

  const sortIndicator = (field: FleetSortField) =>
    sortField === field ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '';

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/60 backdrop-blur-[1px] p-1.5 sm:p-2.5"
      onClick={requestClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="aircraft-editor-title"
        onClick={(e) => e.stopPropagation()}
        className="relative flex h-[95vh] w-full max-w-[1960px] flex-col overflow-hidden rounded border border-[var(--border-strong)] bg-[var(--surface)] shadow-xl"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface-alt)] px-4 sm:px-5 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm bg-[#EE1C25] text-white">
              <Plane className="h-3.5 w-3.5" />
            </span>
            <h2
              id="aircraft-editor-title"
              className="font-mono text-xs sm:text-sm font-bold uppercase tracking-wider text-[var(--ink)] whitespace-nowrap"
            >
              Aircraft Editor
            </h2>
            {isDirty ? (
              <span className="font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                · Unsaved draft changes
              </span>
            ) : (
              <span className="font-mono text-[11px] text-[var(--ink-muted)] whitespace-nowrap">
                · Up to date
              </span>
            )}
            {loaderState.detected && (
              <span
                className={`hidden sm:inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                  loaderState.connected
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                }`}
              >
                <CheckCircle2 className="h-3 w-3" />
                <span>
                  {loaderState.connected ? 'DEAT Loader Connected' : 'DEAT Loader Ready'}
                  {loaderState.version ? ` v${loaderState.version}` : ''}
                </span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Undo / Redo */}
            <div className="flex items-center rounded border border-[var(--border)] bg-[var(--surface)]">
              <button
                type="button"
                onClick={onUndo}
                disabled={!canUndo}
                title="Undo (Ctrl+Z)"
                aria-label="Undo"
                className="inline-flex h-8 w-8 items-center justify-center border-r border-[var(--border)] text-[var(--ink)] hover:bg-[var(--surface-alt)] disabled:opacity-35"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onRedo}
                disabled={!canRedo}
                title="Redo (Ctrl+Shift+Z)"
                aria-label="Redo"
                className="inline-flex h-8 w-8 items-center justify-center text-[var(--ink)] hover:bg-[var(--surface-alt)] disabled:opacity-35"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            </div>

            {adminEmail && (
              <span className="hidden md:inline font-mono text-[11px] text-[var(--ink-muted)] truncate max-w-[200px]">
                {adminEmail}
              </span>
            )}

            {firebaseReady && adminEmail && (
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex h-8 items-center gap-1.5 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 font-mono text-[11px] font-medium text-[var(--ink)] hover:bg-[var(--surface-alt)] whitespace-nowrap"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Sign Out</span>
              </button>
            )}

            <button
              type="button"
              onClick={requestClose}
              aria-label="Close Aircraft Editor"
              className="inline-flex h-8 items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 font-mono text-[11px] font-medium text-[var(--ink)] hover:bg-[var(--surface-alt)]"
            >
              <X className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Close</span>
            </button>
          </div>
        </div>

        {/* Firestore Rules Permission Banner */}
        {fleetPermissionError && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/50 bg-amber-500/10 px-4 sm:px-5 py-2 text-xs text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2 font-medium">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                Firestore Rules need access for <code className="font-mono">fleetState/default</code>{' '}
                before fleet data can sync or publish to Firebase.
              </span>
            </div>
          </div>
        )}

        {/* Remote Conflict Banner */}
        {remoteConflict && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-500/60 bg-amber-500/10 px-4 sm:px-5 py-2.5 text-xs">
            <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 font-medium">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                Another admin published fleet changes in Firebase while you were editing.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onReloadRemote}
                className="rounded bg-amber-600 px-3 py-1 font-mono text-[11px] font-semibold text-white hover:bg-amber-700"
              >
                Reload Latest
              </button>
              <button
                type="button"
                onClick={onDismissConflict}
                className="rounded border border-amber-600/40 px-2.5 py-1 font-mono text-[11px] font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-500/15"
              >
                Keep My Draft
              </button>
            </div>
          </div>
        )}

        {/* Unsaved Changes Close Guard Banner */}
        {confirmDiscardOnClose && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-red-500/45 bg-red-500/10 px-4 sm:px-5 py-2.5 text-xs">
            <span className="font-medium text-[var(--ink)]">
              You have unpublished fleet changes. Close anyway? (Your draft stays unsaved until
              published.)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmDiscardOnClose(false)}
                className="rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--ink)]"
              >
                Stay
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmDiscardOnClose(false);
                  onClose();
                }}
                className="rounded bg-[#EE1C25] px-3 py-1 font-mono text-[11px] font-semibold text-white hover:bg-[#cc121a]"
              >
                Close Editor
              </button>
            </div>
          </div>
        )}

        {/* Top Pilops Sync & Fleet Summary Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-4 sm:px-5 py-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono text-[11px]">
            <span className="text-[var(--ink)] font-semibold tabular-nums">
              {fleetStats.total} {fleetStats.total === 1 ? 'Aircraft' : 'Aircraft'}
            </span>
            <span className="text-emerald-700 dark:text-emerald-400 tabular-nums">
              {fleetStats.available} Available
            </span>
            <span className="text-amber-700 dark:text-amber-400 tabular-nums">
              {fleetStats.inUse} In Use
            </span>
            <span className="text-[var(--ink-secondary)] tabular-nums">
              {fleetStats.parked} Parked
            </span>
            <span className="text-[var(--ink-secondary)] tabular-nums">
              {fleetStats.totalSeats.toLocaleString()} Total Seats
            </span>
            {(pilopsFetchedAt || lastUpdatedAt) && (
              <span className="text-[var(--ink-muted)] hidden md:inline">
                ·{' '}
                {pilopsFetchedAt
                  ? `Pilops sync ${formatTimestamp(pilopsFetchedAt)}`
                  : `Updated ${formatTimestamp(lastUpdatedAt)}${
                      lastUpdatedByEmail ? ` by ${lastUpdatedByEmail}` : ''
                    }`}
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={loaderFetching}
            onClick={handleFetchFromPilops}
            className="inline-flex h-9 items-center gap-2 rounded bg-[#EE1C25] px-3.5 font-mono text-xs font-semibold text-white shadow-sm hover:bg-[#cc121a] disabled:opacity-55 transition-colors whitespace-nowrap"
          >
            {loaderFetching ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CloudDownload className="h-3.5 w-3.5" />
            )}
            <span>{loaderFetching ? 'Fetching from Pilops...' : 'Import from Pilops'}</span>
          </button>
        </div>

        {/* Loader Status Notice */}
        {loaderNotice && (
          <div
            role="status"
            className={`flex items-center justify-between gap-3 border-b px-4 sm:px-5 py-2 text-xs ${
              loaderNotice.tone === 'error'
                ? 'border-red-500/35 bg-red-500/10 text-[var(--err)]'
                : loaderNotice.tone === 'warning'
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200'
                  : 'border-[var(--border)] bg-[var(--surface-alt)] text-[var(--ink-secondary)]'
            }`}
          >
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{loaderNotice.text}</span>
            </span>
            <button
              type="button"
              onClick={() => setLoaderNotice(null)}
              aria-label="Dismiss notice"
              className="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Main Workspace Body */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3">
          <div className="grid grid-cols-1 xl:grid-cols-[360px_minmax(0,1fr)] gap-3 sm:gap-4 h-full min-h-0">
            {/* Left Form Panel: Add / Edit Aircraft */}
            <section className="flex flex-col rounded border border-[var(--border)] bg-[var(--surface-alt)]/50 p-3.5 space-y-3 self-start">
              <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-2">
                <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-[var(--ink)]">
                  {editingIndex !== null ? `Edit ${acRegistration || 'Aircraft'}` : 'Add Aircraft'}
                </h3>
                {editingIndex !== null && (
                  <button
                    type="button"
                    onClick={resetForm}
                    className="font-mono text-[10.5px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  >
                    + New
                  </button>
                )}
              </div>

              <form onSubmit={handleSubmitAircraft} className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="ac-reg"
                      className="block font-mono text-[10px] font-semibold uppercase tracking-wide text-[var(--ink-muted)] mb-1"
                    >
                      Registration *
                    </label>
                    <input
                      id="ac-reg"
                      type="text"
                      value={acRegistration}
                      onChange={(e) => setAcRegistration(e.target.value.toUpperCase())}
                      placeholder="NFUHZD"
                      maxLength={24}
                      className="h-8 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 font-mono text-xs font-semibold uppercase text-[var(--ink)] focus:border-[#EE1C25] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="ac-airframe"
                      className="block font-mono text-[10px] font-semibold uppercase tracking-wide text-[var(--ink-muted)] mb-1"
                    >
                      SimBrief Airframe
                    </label>
                    <input
                      id="ac-airframe"
                      type="text"
                      value={acAirframe}
                      onChange={(e) => setAcAirframe(e.target.value.toUpperCase())}
                      placeholder="A20N / MD11"
                      maxLength={24}
                      className="h-8 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 font-mono text-xs uppercase text-[var(--ink)] focus:border-[#EE1C25] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="ac-type"
                    className="block font-mono text-[10px] font-semibold uppercase tracking-wide text-[var(--ink-muted)] mb-1"
                  >
                    Aircraft Type *
                  </label>
                  <input
                    id="ac-type"
                    type="text"
                    value={acType}
                    onChange={(e) => setAcType(e.target.value)}
                    placeholder="Airbus A320neo"
                    maxLength={80}
                    className="h-8 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 text-xs text-[var(--ink)] focus:border-[#EE1C25] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="ac-category"
                      className="block font-mono text-[10px] font-semibold uppercase tracking-wide text-[var(--ink-muted)] mb-1"
                    >
                      Category
                    </label>
                    <input
                      id="ac-category"
                      type="text"
                      list="fleet-category-suggestions"
                      value={acCategory}
                      onChange={(e) => setAcCategory(e.target.value.toUpperCase())}
                      placeholder="AIRLINERS"
                      maxLength={40}
                      className="h-8 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 font-mono text-xs uppercase text-[var(--ink)] focus:border-[#EE1C25] focus:outline-none"
                    />
                    <datalist id="fleet-category-suggestions">
                      <option value="AIRLINERS" />
                      <option value="CARGO" />
                      <option value="BIZJET" />
                      <option value="REGIONAL" />
                      <option value="GA" />
                    </datalist>
                  </div>
                  <div>
                    <label
                      htmlFor="ac-status"
                      className="block font-mono text-[10px] font-semibold uppercase tracking-wide text-[var(--ink-muted)] mb-1"
                    >
                      Status
                    </label>
                    <input
                      id="ac-status"
                      type="text"
                      list="fleet-status-suggestions"
                      value={acStatus}
                      onChange={(e) => setAcStatus(e.target.value.toUpperCase())}
                      placeholder="AVAILABLE"
                      maxLength={40}
                      className="h-8 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 font-mono text-xs uppercase text-[var(--ink)] focus:border-[#EE1C25] focus:outline-none"
                    />
                    <datalist id="fleet-status-suggestions">
                      <option value="AVAILABLE" />
                      <option value="IN_USE" />
                      <option value="MAINTENANCE" />
                    </datalist>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="ac-cur-loc"
                      className="block font-mono text-[10px] font-semibold uppercase tracking-wide text-[var(--ink-muted)] mb-1"
                    >
                      Current Location
                    </label>
                    <input
                      id="ac-cur-loc"
                      type="text"
                      value={acCurrentLocation}
                      onChange={(e) => setAcCurrentLocation(e.target.value.toUpperCase())}
                      placeholder="EDDV"
                      maxLength={8}
                      className="h-8 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 font-mono text-xs uppercase text-[var(--ink)] focus:border-[#EE1C25] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="ac-def-loc"
                      className="block font-mono text-[10px] font-semibold uppercase tracking-wide text-[var(--ink-muted)] mb-1"
                    >
                      Default Location
                    </label>
                    <input
                      id="ac-def-loc"
                      type="text"
                      value={acDefaultLocation}
                      onChange={(e) => setAcDefaultLocation(e.target.value.toUpperCase())}
                      placeholder="LMML"
                      maxLength={8}
                      className="h-8 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 font-mono text-xs uppercase text-[var(--ink)] focus:border-[#EE1C25] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="ac-seats"
                      className="block font-mono text-[10px] font-semibold uppercase tracking-wide text-[var(--ink-muted)] mb-1"
                    >
                      Seats
                    </label>
                    <input
                      id="ac-seats"
                      type="number"
                      min={0}
                      step={1}
                      value={acSeats}
                      onChange={(e) => setAcSeats(e.target.value)}
                      className="h-8 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 font-mono text-xs tabular-nums text-[var(--ink)] focus:border-[#EE1C25] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="ac-fuel-pct"
                      className="block font-mono text-[10px] font-semibold uppercase tracking-wide text-[var(--ink-muted)] mb-1"
                    >
                      Fuel %
                    </label>
                    <input
                      id="ac-fuel-pct"
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      value={acFuelPercent}
                      onChange={(e) => setAcFuelPercent(e.target.value)}
                      className="h-8 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 font-mono text-xs tabular-nums text-[var(--ink)] focus:border-[#EE1C25] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="ac-fuel"
                      className="block font-mono text-[10px] font-semibold uppercase tracking-wide text-[var(--ink-muted)] mb-1"
                    >
                      Fuel
                    </label>
                    <input
                      id="ac-fuel"
                      type="number"
                      min={0}
                      step="any"
                      value={acFuel}
                      onChange={(e) => handleFuelOrCapacityChange(e.target.value, acFuelCapacity)}
                      className="h-8 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 font-mono text-xs tabular-nums text-[var(--ink)] focus:border-[#EE1C25] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="ac-fuel-cap"
                      className="block font-mono text-[10px] font-semibold uppercase tracking-wide text-[var(--ink-muted)] mb-1"
                    >
                      Fuel Capacity
                    </label>
                    <input
                      id="ac-fuel-cap"
                      type="number"
                      min={0}
                      step="any"
                      value={acFuelCapacity}
                      onChange={(e) => handleFuelOrCapacityChange(acFuel, e.target.value)}
                      className="h-8 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 font-mono text-xs tabular-nums text-[var(--ink)] focus:border-[#EE1C25] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs text-[var(--ink)] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={acParked}
                      onChange={(e) => setAcParked(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#EE1C25]"
                    />
                    <span>Parked</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs text-[var(--ink)] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={acInsideOpArea}
                      onChange={(e) => setAcInsideOpArea(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#EE1C25]"
                    />
                    <span>Inside Operating Area</span>
                  </label>
                </div>

                {acId && (
                  <div className="pt-0.5 font-mono text-[10px] text-[var(--ink-muted)] truncate">
                    Pilops ID: {acId}
                  </div>
                )}

                {formError && (
                  <div role="alert" className="font-mono text-[11px] text-[var(--err)]">
                    {formError}
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="submit"
                    className="flex-1 h-8 rounded bg-[#EE1C25] px-3 font-mono text-xs font-semibold text-white hover:bg-[#cc121a] transition-colors"
                  >
                    {editingIndex !== null ? 'Update Aircraft' : 'Add Aircraft'}
                  </button>
                  <button
                    type="button"
                    onClick={resetForm}
                    className="h-8 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-3 font-mono text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                  >
                    {editingIndex !== null ? 'Cancel' : 'Clear'}
                  </button>
                </div>
              </form>
            </section>

            {/* Right Table Panel: Fleet Directory */}
            <section className="flex flex-col min-w-0 rounded border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
              {/* Filter Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-alt)]/60 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                  <div className="relative flex-1 min-w-[180px] max-w-xs">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search reg, type, ICAO, airframe..."
                      aria-label="Search fleet aircraft"
                      className="h-8 w-full rounded border border-[var(--border)] bg-[var(--surface)] pl-8 pr-2.5 text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:border-[#EE1C25] focus:outline-none"
                    />
                  </div>

                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    aria-label="Filter by status"
                    className="h-8 rounded border border-[var(--border)] bg-[var(--surface)] px-2 font-mono text-[11px] text-[var(--ink)] focus:border-[#EE1C25] focus:outline-none"
                  >
                    <option value="ALL">All Statuses</option>
                    {statusOptions.map((st) => (
                      <option key={st} value={st}>
                        {formatPilopsStatusLabel(st)}
                      </option>
                    ))}
                  </select>

                  {categoryOptions.length > 0 && (
                    <select
                      value={categoryFilter}
                      onChange={(e) => setCategoryFilter(e.target.value)}
                      aria-label="Filter by category"
                      className="h-8 rounded border border-[var(--border)] bg-[var(--surface)] px-2 font-mono text-[11px] text-[var(--ink)] focus:border-[#EE1C25] focus:outline-none"
                    >
                      <option value="ALL">All Categories</option>
                      {categoryOptions.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <span className="font-mono text-[11px] tabular-nums text-[var(--ink-muted)] whitespace-nowrap">
                  Showing {filteredRows.length} of {draft.aircrafts.length}
                </span>
              </div>

              {/* Scrollable Fleet Table */}
              <div className="flex-1 overflow-auto min-h-[340px]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 bg-[var(--surface-alt)] border-b border-[var(--border)] font-mono text-[10.5px] uppercase tracking-wide text-[var(--ink-muted)]">
                    <tr>
                      <th className="px-2.5 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('registration')}
                          className="hover:text-[var(--ink)]"
                        >
                          Reg{sortIndicator('registration')}
                        </button>
                      </th>
                      <th className="px-2 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('aircraftType')}
                          className="hover:text-[var(--ink)]"
                        >
                          Aircraft{sortIndicator('aircraftType')}
                        </button>
                      </th>
                      <th className="px-2 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('category')}
                          className="hover:text-[var(--ink)]"
                        >
                          Category{sortIndicator('category')}
                        </button>
                      </th>
                      <th className="px-2 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('currentLocation')}
                          className="hover:text-[var(--ink)]"
                        >
                          Current{sortIndicator('currentLocation')}
                        </button>
                      </th>
                      <th className="px-2 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('defaultLocation')}
                          className="hover:text-[var(--ink)]"
                        >
                          Default{sortIndicator('defaultLocation')}
                        </button>
                      </th>
                      <th className="px-2 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('status')}
                          className="hover:text-[var(--ink)]"
                        >
                          Status{sortIndicator('status')}
                        </button>
                      </th>
                      <th className="px-2 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('parked')}
                          className="hover:text-[var(--ink)]"
                        >
                          Parked{sortIndicator('parked')}
                        </button>
                      </th>
                      <th className="px-2 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('isInsideOperatingArea')}
                          className="hover:text-[var(--ink)]"
                        >
                          Op Area{sortIndicator('isInsideOperatingArea')}
                        </button>
                      </th>
                      <th className="px-2 py-2 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('seats')}
                          className="hover:text-[var(--ink)]"
                        >
                          Seats{sortIndicator('seats')}
                        </button>
                      </th>
                      <th className="px-2 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('fuelPercent')}
                          className="hover:text-[var(--ink)]"
                        >
                          Fuel{sortIndicator('fuelPercent')}
                        </button>
                      </th>
                      <th className="px-2.5 py-2 text-right whitespace-nowrap">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {filteredRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={11}
                          className="px-4 py-12 text-center text-xs text-[var(--ink-muted)]"
                        >
                          {draft.aircrafts.length === 0 ? (
                            <div className="space-y-1.5">
                              <p className="font-semibold text-[var(--ink-secondary)]">
                                No aircraft in the fleet yet.
                              </p>
                              <p>
                                Click <strong>Import from Pilops</strong> above to fetch all DEAT
                                aircraft via DEAT Loader, or add one manually on the left.
                              </p>
                            </div>
                          ) : (
                            'No aircraft match your current search or filters.'
                          )}
                        </td>
                      </tr>
                    ) : (
                      filteredRows.map(({ aircraft, origIdx }) => {
                        const isSelected = editingIndex === origIdx;
                        const fuelColor =
                          aircraft.fuelPercent <= 15
                            ? 'bg-red-500'
                            : aircraft.fuelPercent <= 35
                              ? 'bg-amber-500'
                              : 'bg-emerald-500';
                        return (
                          <tr
                            key={`${aircraft.id}-${aircraft.registration}-${origIdx}`}
                            onClick={() => handleSelectRow(aircraft, origIdx)}
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-[#EE1C25]/[0.08]'
                                : 'hover:bg-[var(--surface-alt)]/80'
                            }`}
                          >
                            <td className="px-2.5 py-2 font-mono font-bold text-[var(--ink)] whitespace-nowrap">
                              {aircraft.registration}
                            </td>
                            <td className="px-2 py-2 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <span className="font-medium text-[var(--ink)]">
                                  {aircraft.aircraftType || '—'}
                                </span>
                                {aircraft.simbriefAirframe && (
                                  <span className="rounded bg-[var(--surface-alt)] border border-[var(--border)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--ink-secondary)]">
                                    {aircraft.simbriefAirframe}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-2 py-2 font-mono text-[11px] text-[var(--ink-secondary)] whitespace-nowrap">
                              {aircraft.category || '—'}
                            </td>
                            <td className="px-2 py-2 font-mono font-semibold text-[var(--ink)] whitespace-nowrap">
                              {aircraft.currentLocation || '—'}
                            </td>
                            <td className="px-2 py-2 font-mono text-[var(--ink-secondary)] whitespace-nowrap">
                              {aircraft.defaultLocation || '—'}
                            </td>
                            <td className="px-2 py-2 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${getStatusBadgeClasses(
                                  aircraft.status,
                                )}`}
                              >
                                {formatPilopsStatusLabel(aircraft.status)}
                              </span>
                            </td>
                            <td className="px-2 py-2 font-mono text-[11px] text-[var(--ink-secondary)] whitespace-nowrap">
                              {aircraft.parked ? 'Yes' : 'No'}
                            </td>
                            <td className="px-2 py-2 font-mono text-[11px] whitespace-nowrap">
                              <span
                                className={
                                  aircraft.isInsideOperatingArea
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-amber-700 dark:text-amber-400'
                                }
                              >
                                {aircraft.isInsideOperatingArea ? 'Inside' : 'Outside'}
                              </span>
                            </td>
                            <td className="px-2 py-2 text-right font-mono tabular-nums text-[var(--ink)] whitespace-nowrap">
                              {aircraft.seats}
                            </td>
                            <td className="px-2 py-2 whitespace-nowrap">
                              <div
                                className="flex items-center gap-2"
                                title={`${formatFuelValue(aircraft.fuel)} / ${formatFuelValue(
                                  aircraft.fuelCapacity,
                                )} (${aircraft.fuelPercent}%)`}
                              >
                                <div className="h-1.5 w-12 overflow-hidden rounded-full bg-[var(--border)]">
                                  <div
                                    className={`h-full ${fuelColor}`}
                                    style={{ width: `${aircraft.fuelPercent}%` }}
                                  />
                                </div>
                                <span className="font-mono text-[11px] tabular-nums text-[var(--ink)] w-8">
                                  {aircraft.fuelPercent}%
                                </span>
                                <span className="hidden 2xl:inline font-mono text-[10px] tabular-nums text-[var(--ink-muted)]">
                                  {formatFuelValue(aircraft.fuel)} /{' '}
                                  {formatFuelValue(aircraft.fuelCapacity)}
                                </span>
                              </div>
                            </td>
                            <td className="px-2.5 py-2 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteAircraft(origIdx);
                                }}
                                className="rounded border border-red-500/35 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--err)] hover:bg-red-500/10"
                              >
                                Delete
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] bg-[var(--surface-alt)] px-4 sm:px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleImportJsonFile(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex h-9 items-center gap-1.5 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-3 font-mono text-[11px] font-medium text-[var(--ink)] hover:bg-[var(--surface-alt)]"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Import JSON</span>
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex h-9 items-center gap-1.5 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-3 font-mono text-[11px] font-medium text-[var(--ink)] hover:bg-[var(--surface-alt)]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export JSON</span>
            </button>
            {isDirty && (
              <button
                type="button"
                onClick={() => {
                  onDiscardDraft();
                  resetForm();
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-3 font-mono text-[11px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Discard Draft</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {!firebaseReady && (
              <span className="hidden md:inline font-mono text-[11px] text-[var(--ink-muted)]">
                Local preview · replace firebase-config.js for live sync
              </span>
            )}
            <button
              type="button"
              onClick={requestClose}
              className="h-9 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 font-mono text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-alt)] transition-colors whitespace-nowrap"
            >
              Close
            </button>
            <button
              type="button"
              disabled={publishing || !isDirty}
              onClick={onPublish}
              className="h-9 rounded bg-[#EE1C25] px-4 font-mono text-xs font-semibold text-white hover:bg-[#cc121a] disabled:opacity-45 transition-colors whitespace-nowrap"
            >
              {publishing
                ? 'Publishing...'
                : firebaseReady
                  ? 'Publish to Firebase'
                  : 'Apply Changes'}
            </button>
          </div>
        </div>

        {/* Merge vs. Replace Choice Overlay */}
        {pendingImport && mergePreview && (
          <div
            className="absolute inset-0 z-20 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
            onClick={() => setPendingImport(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="fleet-import-strategy-title"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] shadow-2xl overflow-hidden"
            >
              <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface-alt)] px-5 py-3.5">
                <div className="min-w-0">
                  <h3
                    id="fleet-import-strategy-title"
                    className="text-sm font-bold text-[var(--ink)]"
                  >
                    Import {pendingImport.aircrafts.length} Aircraft
                  </h3>
                  <p className="font-mono text-[11px] text-[var(--ink-muted)] mt-0.5 truncate">
                    Source: {pendingImport.sourceLabel}
                    {pendingImport.fetchedAt
                      ? ` · ${formatTimestamp(pendingImport.fetchedAt)}`
                      : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingImport(null)}
                  aria-label="Cancel import"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-black/10 dark:hover:bg-white/10 text-[var(--ink-secondary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="p-5 space-y-3">
                <p className="text-xs text-[var(--ink-secondary)]">
                  How should these {pendingImport.aircrafts.length} aircraft be imported into your
                  draft (currently {draft.aircrafts.length} aircraft)?
                </p>

                <button
                  type="button"
                  onClick={() => handleConfirmPendingImport('merge')}
                  className="flex w-full items-start gap-3 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-alt)]/60 p-3.5 text-left hover:border-[#EE1C25]/60 hover:bg-[var(--surface-alt)] transition-colors"
                >
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                    <GitMerge className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-[var(--ink)]">
                      Merge with current fleet
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-[var(--ink-secondary)] leading-snug">
                      Adds new aircraft, updates matching registrations/IDs with fresh Pilops data,
                      and keeps any existing aircraft not in this import.
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2 font-mono text-[10.5px]">
                      <span className="rounded bg-emerald-500/12 px-1.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                        +{mergePreview.addedCount} new
                      </span>
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-semibold text-amber-800 dark:text-amber-300">
                        ~{mergePreview.updatedCount} updated
                      </span>
                      {mergePreview.keptExistingCount > 0 && (
                        <span className="rounded bg-[var(--surface)] border border-[var(--border)] px-1.5 py-0.5 text-[var(--ink-secondary)]">
                          {mergePreview.keptExistingCount} existing kept
                        </span>
                      )}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleConfirmPendingImport('replace')}
                  className="flex w-full items-start gap-3 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-alt)]/60 p-3.5 text-left hover:border-[#EE1C25]/60 hover:bg-[var(--surface-alt)] transition-colors"
                >
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-red-500/12 text-[#EE1C25]">
                    <Replace className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-[var(--ink)]">
                      Replace entire fleet
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-[var(--ink-secondary)] leading-snug">
                      Replaces all {draft.aircrafts.length} current aircraft in the draft with the{' '}
                      {pendingImport.aircrafts.length} currently owned aircraft from{' '}
                      {pendingImport.sourceLabel}.
                    </p>
                  </div>
                </button>
              </div>

              <div className="flex justify-end border-t border-[var(--border)] bg-[var(--surface-alt)] px-5 py-3">
                <button
                  type="button"
                  onClick={() => setPendingImport(null)}
                  className="h-8 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-3 font-mono text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-alt)]"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
