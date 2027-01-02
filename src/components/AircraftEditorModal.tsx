import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  CloudDownload,
  Download,
  GitBranch,
  GitMerge,
  Link2,
  Loader2,
  LogOut,
  Plane,
  Plus,
  Radio,
  Redo2,
  RefreshCw,
  Replace,
  RotateCcw,
  Search,
  Tag,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import {
  AdminWorkspace,
  FleetAircraft,
  FleetAircraftLiveState,
  FleetData,
  RouteSector,
} from '../types/network';
import {
  applyFleetAssignmentsToNetwork,
  buildLiveStateLookup,
  collectKnownRouteGroups,
  collectKnownRouteTypes,
  countRoutesCoveredByAircraft,
  diffFleetRosterImport,
  findLiveStateForAircraft,
  formatFuelValue,
  formatPilopsStatusLabel,
  normalizeRegistration,
  sanitizeAssignmentList,
  sanitizeFleetLivePayload,
  sanitizeFleetPayload,
} from '../utils/fleetUtils';
import {
  connectPilopsViaLoader,
  fetchDeatFleetFromLoader,
  hasDeatLoaderConnectCapability,
  isOnDeatLoaderOrigin,
  onDeatLoaderStateChange,
  pingDeatLoader,
} from '../services/deatLoaderService';

type FleetSortField =
  | 'registration'
  | 'aircraftType'
  | 'category'
  | 'coverage'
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
  workspace: AdminWorkspace;
  workspaceRoutes: RouteSector[];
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
  sharedLiveStates?: FleetAircraftLiveState[];
  sharedLiveRefreshedAt?: number | null;
  onLiveStatesChange?: (
    states: FleetAircraftLiveState[],
    fetchedAt: number,
    roster?: FleetAircraft[],
  ) => void;
  onUpdateDraft: (updater: (prev: FleetData) => FleetData, fetchedAt?: number | null) => void;
  onUndo: () => void;
  onRedo: () => void;
  onDiscardDraft: () => void;
  onReloadRemote: () => void;
  onDismissConflict: () => void;
  onPublish: (syncRoutes: boolean) => Promise<void>;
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

function formatTimeOnly(value: number | null): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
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

function toggleInList(list: string[], value: string): string[] {
  const norm = value.trim().toLowerCase();
  const exists = list.some((item) => item.trim().toLowerCase() === norm);
  if (exists) {
    return list.filter((item) => item.trim().toLowerCase() !== norm);
  }
  return sanitizeAssignmentList([...list, value], 48);
}

export function AircraftEditorModal({
  open,
  workspace,
  workspaceRoutes,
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
  sharedLiveStates,
  sharedLiveRefreshedAt,
  onLiveStatesChange,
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
  const [assignmentFilter, setAssignmentFilter] = useState('ALL');
  const [sortField, setSortField] = useState<FleetSortField>('registration');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  // Fixed Roster Form State (only fixed fields saved in Firebase)
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [acId, setAcId] = useState('');
  const [acRegistration, setAcRegistration] = useState('');
  const [acType, setAcType] = useState('');
  const [acAirframe, setAcAirframe] = useState('');
  const [acCategory, setAcCategory] = useState('AIRLINERS');
  const [acAssignedTypes, setAcAssignedTypes] = useState<string[]>([]);
  const [acAssignedGroups, setAcAssignedGroups] = useState<string[]>([]);
  const [newGroupInput, setNewGroupInput] = useState('');
  const [formError, setFormError] = useState('');

  // Multi-select Bulk Assignment & Bulk Delete state
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [bulkGroupValue, setBulkGroupValue] = useState('');
  const [bulkTypeValue, setBulkTypeValue] = useState('');
  const [syncRoutesOnPublish, setSyncRoutesOnPublish] = useState(true);

  // Dynamic Live Pilops Telemetry (kept strictly in memory — never saved to Firebase)
  const [liveStates, setLiveStates] = useState<FleetAircraftLiveState[]>(
    () => sharedLiveStates ?? [],
  );
  const [liveRefreshedAt, setLiveRefreshedAt] = useState<number | null>(
    () => sharedLiveRefreshedAt ?? null,
  );
  const [liveRefreshing, setLiveRefreshing] = useState(false);
  const [rosterImporting, setRosterImporting] = useState(false);
  const [untrackedPilopsCount, setUntrackedPilopsCount] = useState(0);

  // DEAT Loader state & Roster Import Strategy Dialog
  const [loaderState, setLoaderState] = useState<{
    detected: boolean;
    connected: boolean;
    canConnect: boolean;
    version?: string;
  }>({ detected: false, connected: false, canConnect: false });
  const [connectingPilops, setConnectingPilops] = useState(false);
  const [loaderNotice, setLoaderNotice] = useState<{
    tone: 'info' | 'warning' | 'error';
    text: string;
  } | null>(null);
  const [pendingImport, setPendingImport] = useState<PendingFleetImport | null>(null);
  const [confirmDiscardOnClose, setConfirmDiscardOnClose] = useState(false);

  const importInputRef = useRef<HTMLInputElement | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const isStaging = workspace === 'staging';

  useEffect(() => {
    if (sharedLiveStates && sharedLiveStates.length > 0) {
      setLiveStates(sharedLiveStates);
      if (sharedLiveRefreshedAt) setLiveRefreshedAt(sharedLiveRefreshedAt);
    }
  }, [sharedLiveStates, sharedLiveRefreshedAt]);

  const knownRouteGroups = useMemo(
    () => collectKnownRouteGroups(workspaceRoutes, draft.aircrafts),
    [workspaceRoutes, draft.aircrafts],
  );

  const knownRouteTypes = useMemo(
    () => collectKnownRouteTypes(workspaceRoutes, draft.aircrafts),
    [workspaceRoutes, draft.aircrafts],
  );

  const syncPreview = useMemo(
    () =>
      applyFleetAssignmentsToNetwork(
        { airports: [], routes: workspaceRoutes },
        draft.aircrafts,
      ),
    [workspaceRoutes, draft.aircrafts],
  );

  const liveLookup = useMemo(() => buildLiveStateLookup(liveStates), [liveStates]);

  const applyLiveStates = useCallback(
    (
      incomingLive: FleetAircraftLiveState[],
      fetchedAt: number | null,
      incomingAircrafts?: FleetAircraft[],
    ) => {
      const ts = fetchedAt ?? Date.now();
      setLiveStates(incomingLive);
      setLiveRefreshedAt(ts);
      onLiveStatesChange?.(incomingLive, ts, incomingAircrafts);
      const incomingRoster: FleetAircraft[] = incomingLive.map((item) => ({
        id: item.id,
        registration: item.registration,
        aircraftType: '',
        simbriefAirframe: '',
        category: '',
        assignedRouteTypes: [],
        assignedRouteGroups: [],
      }));
      const diff = diffFleetRosterImport(draftRef.current.aircrafts, incomingRoster);
      setUntrackedPilopsCount(diff.newAircraft.length);
    },
    [onLiveStatesChange],
  );

  useEffect(() => {
    if (liveStates.length === 0) {
      setUntrackedPilopsCount(0);
      return;
    }
    const incomingRoster: FleetAircraft[] = liveStates.map((item) => ({
      id: item.id,
      registration: item.registration,
      aircraftType: '',
      simbriefAirframe: '',
      category: '',
      assignedRouteTypes: [],
      assignedRouteGroups: [],
    }));
    const diff = diffFleetRosterImport(draft.aircrafts, incomingRoster);
    setUntrackedPilopsCount(diff.newAircraft.length);
  }, [draft.aircrafts, liveStates]);

  // Clear invalid selection indices whenever aircraft list shrinks
  useEffect(() => {
    setSelectedIndices((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set<number>();
      prev.forEach((idx) => {
        if (idx >= 0 && idx < draft.aircrafts.length) next.add(idx);
      });
      return next.size === prev.size ? prev : next;
    });
  }, [draft.aircrafts.length]);

  const runLiveRefresh = useCallback(
    async ({ force, silent }: { force: boolean; silent: boolean }) => {
      setLiveRefreshing(true);
      if (!silent) setLoaderNotice(null);
      try {
        const res = await fetchDeatFleetFromLoader({
          force,
          timeoutMs: silent ? 3000 : 5000,
        });

        if (res.wrongOrigin) {
          if (!silent) {
            setLoaderNotice({
              tone: 'warning',
              text:
                res.error ||
                'DEAT Loader only connects on https://deatonline.github.io. Live refresh works on the live map site.',
            });
          }
          return;
        }

        if (!res.installed) {
          setLoaderState((prev) => ({ ...prev, detected: false, connected: false }));
          if (!silent) {
            setLoaderNotice({
              tone: 'warning',
              text: 'DEAT Loader browser extension did not respond. Make sure it is installed and enabled.',
            });
          }
          return;
        }

        setLoaderState((prev) => ({
          ...prev,
          detected: true,
          connected: res.connected,
          canConnect: prev.canConnect || hasDeatLoaderConnectCapability(),
        }));

        if (!res.connected) {
          if (!silent) {
            setLoaderNotice({
              tone: 'warning',
              text:
                res.error ||
                (hasDeatLoaderConnectCapability()
                  ? 'DEAT Loader is installed, but you are not signed in to Pilops. Click "Connect Pilops" to sign in.'
                  : 'DEAT Loader is installed, but you are not signed in to Pilops. Log in via the extension and click Refresh.'),
            });
          }
          return;
        }

        if (!res.inDeatAirline) {
          if (!silent) {
            setLoaderNotice({
              tone: 'error',
              text: res.error || 'Your signed-in Pilops account is not in the DEAT airline.',
            });
          }
          return;
        }

        if (res.error) {
          if (!silent) setLoaderNotice({ tone: 'error', text: res.error });
          return;
        }

        applyLiveStates(res.liveStates, res.fetchedAt, res.aircrafts);

        if (!silent) {
          const lookup = buildLiveStateLookup(res.liveStates);
          const matchedCount = draftRef.current.aircrafts.filter((a) =>
            Boolean(findLiveStateForAircraft(a, lookup)),
          ).length;
          const diff = diffFleetRosterImport(draftRef.current.aircrafts, res.aircrafts);
          const extraNew =
            diff.newAircraft.length > 0
              ? ` · ${diff.newAircraft.length} new in Pilops (click Import to add)`
              : '';
          onNotify(
            'success',
            `Refreshed live Pilops data for ${matchedCount} aircraft${extraNew}.`,
          );
        }
      } catch (err: unknown) {
        if (!silent) {
          const msg = err instanceof Error ? err.message : 'Failed to refresh live Pilops data.';
          setLoaderNotice({ tone: 'error', text: msg });
        }
      } finally {
        setLiveRefreshing(false);
      }
    },
    [applyLiveStates, onNotify],
  );

  // Listen for DEAT Loader extension ready / live connection updates while modal is open
  useEffect(() => {
    if (!open) return;
    return onDeatLoaderStateChange((state) => {
      setLoaderState((prev) => ({
        detected: true,
        connected: state.connected,
        canConnect:
          state.capabilities && typeof state.capabilities.connect === 'boolean'
            ? state.capabilities.connect
            : prev.canConnect,
        version: state.version,
      }));
      if (state.connected) {
        runLiveRefresh({ force: false, silent: true });
      }
    });
  }, [open, runLiveRefresh]);

  const handleConnectPilops = useCallback(async () => {
    if (connectingPilops) return;
    setConnectingPilops(true);
    setLoaderNotice(null);
    try {
      const res = await connectPilopsViaLoader({ force: false, focus: false });
      if (res.ok && res.connected) {
        setLoaderState((prev) => ({ ...prev, detected: true, connected: true }));
        onNotify(
          'success',
          res.alreadyConnected ? 'Already connected to Pilops.' : 'Connected to Pilops.',
        );
        await runLiveRefresh({ force: true, silent: false });
      } else if (res.closed) {
        setLoaderNotice({
          tone: 'warning',
          text: 'Pilops tab was closed before signing in.',
        });
      } else if (res.timedOut) {
        setLoaderNotice({
          tone: 'warning',
          text: 'Timed out waiting for Pilops sign-in. You can finish signing in on the open tab.',
        });
      } else if (res.error) {
        setLoaderNotice({ tone: 'warning', text: res.error });
      }
    } finally {
      setConnectingPilops(false);
    }
  }, [connectingPilops, onNotify, runLiveRefresh]);

  // Reset transient modal flags & auto-fetch cached live data (force: false) when opened
  useEffect(() => {
    if (!open) return;
    setFormError('');
    setLoaderNotice(null);
    setPendingImport(null);
    setConfirmDiscardOnClose(false);
    setSelectedIndices(new Set());
    setConfirmBulkDelete(false);
    setSyncRoutesOnPublish(true);
    if (isOnDeatLoaderOrigin()) {
      pingDeatLoader(1500).then((ping) => {
        if (ping.installed) {
          setLoaderState((prev) => ({
            detected: true,
            connected: ping.connected,
            canConnect: ping.supportsConnect,
            version: ping.version ?? prev.version,
          }));
        }
      });
      runLiveRefresh({ force: false, silent: true });
    }
  }, [open, runLiveRefresh]);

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
    const set = new Set<string>();
    draft.aircrafts.forEach((a) => {
      const live = findLiveStateForAircraft(a, liveLookup);
      if (live?.status) set.add(live.status);
    });
    return [...set].sort();
  }, [draft.aircrafts, liveLookup]);

  const categoryOptions = useMemo(() => {
    const set = new Set<string>();
    draft.aircrafts.forEach((a) => {
      if (a.category) set.add(a.category);
    });
    return [...set].sort();
  }, [draft.aircrafts]);

  const fleetStats = useMemo(() => {
    let assignedCount = 0;
    let liveMatched = 0;
    let available = 0;
    let inUse = 0;
    let parked = 0;
    let totalSeats = 0;

    draft.aircrafts.forEach((a) => {
      if (
        (a.assignedRouteGroups?.length ?? 0) > 0 ||
        (a.assignedRouteTypes?.length ?? 0) > 0
      ) {
        assignedCount += 1;
      }
      const live = findLiveStateForAircraft(a, liveLookup);
      if (!live) return;
      liveMatched += 1;
      if (live.status === 'AVAILABLE') available += 1;
      if (live.status === 'IN_USE') inUse += 1;
      if (live.parked) parked += 1;
      totalSeats += live.seats || 0;
    });

    return {
      total: draft.aircrafts.length,
      assignedCount,
      liveMatched,
      available,
      inUse,
      parked,
      totalSeats,
    };
  }, [draft.aircrafts, liveLookup]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const indexed = draft.aircrafts.map((aircraft, origIdx) => ({
      aircraft,
      origIdx,
      coverage: countRoutesCoveredByAircraft(aircraft, workspaceRoutes),
      live: findLiveStateForAircraft(aircraft, liveLookup),
    }));

    const filtered = indexed.filter(({ aircraft, live }) => {
      if (statusFilter !== 'ALL' && (live?.status ?? '') !== statusFilter) return false;
      if (categoryFilter !== 'ALL' && aircraft.category !== categoryFilter) return false;

      if (assignmentFilter === 'UNASSIGNED') {
        if (
          (aircraft.assignedRouteGroups?.length ?? 0) > 0 ||
          (aircraft.assignedRouteTypes?.length ?? 0) > 0
        ) {
          return false;
        }
      } else if (assignmentFilter.startsWith('group:')) {
        const target = assignmentFilter.slice(6).toLowerCase();
        if (
          !(aircraft.assignedRouteGroups ?? []).some((g) => g.trim().toLowerCase() === target)
        ) {
          return false;
        }
      } else if (assignmentFilter.startsWith('type:')) {
        const target = assignmentFilter.slice(5).toLowerCase();
        if (
          !(aircraft.assignedRouteTypes ?? []).some((t) => t.trim().toLowerCase() === target)
        ) {
          return false;
        }
      }

      if (!q) return true;
      return (
        aircraft.registration.toLowerCase().includes(q) ||
        aircraft.aircraftType.toLowerCase().includes(q) ||
        aircraft.simbriefAirframe.toLowerCase().includes(q) ||
        aircraft.category.toLowerCase().includes(q) ||
        aircraft.id.toLowerCase().includes(q) ||
        (aircraft.assignedRouteGroups ?? []).some((g) => g.toLowerCase().includes(q)) ||
        (aircraft.assignedRouteTypes ?? []).some((t) => t.toLowerCase().includes(q)) ||
        (live?.currentLocation.toLowerCase().includes(q) ?? false) ||
        (live?.defaultLocation.toLowerCase().includes(q) ?? false) ||
        (live?.status.toLowerCase().includes(q) ?? false)
      );
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    const compareOptional = <T,>(
      aVal: T | null | undefined,
      bVal: T | null | undefined,
      cmp: (x: T, y: T) => number,
    ): number => {
      const aEmpty = aVal === null || aVal === undefined || aVal === '';
      const bEmpty = bVal === null || bVal === undefined || bVal === '';
      if (aEmpty && bEmpty) return 0;
      if (aEmpty) return 1;
      if (bEmpty) return -1;
      return cmp(aVal as T, bVal as T) * dir;
    };

    filtered.sort((a, b) => {
      const aa = a.aircraft;
      const bb = b.aircraft;
      const la = a.live;
      const lb = b.live;
      switch (sortField) {
        case 'registration':
          return aa.registration.localeCompare(bb.registration) * dir;
        case 'aircraftType':
          return aa.aircraftType.localeCompare(bb.aircraftType) * dir;
        case 'category':
          return aa.category.localeCompare(bb.category) * dir;
        case 'coverage':
          return (a.coverage - b.coverage) * dir;
        case 'currentLocation':
          return compareOptional(la?.currentLocation, lb?.currentLocation, (x, y) =>
            x.localeCompare(y),
          );
        case 'defaultLocation':
          return compareOptional(la?.defaultLocation, lb?.defaultLocation, (x, y) =>
            x.localeCompare(y),
          );
        case 'status':
          return compareOptional(la?.status, lb?.status, (x, y) => x.localeCompare(y));
        case 'parked':
          return compareOptional(
            la ? Number(la.parked) : null,
            lb ? Number(lb.parked) : null,
            (x, y) => x - y,
          );
        case 'isInsideOperatingArea':
          return compareOptional(
            la ? Number(la.isInsideOperatingArea) : null,
            lb ? Number(lb.isInsideOperatingArea) : null,
            (x, y) => x - y,
          );
        case 'seats':
          return compareOptional(la?.seats, lb?.seats, (x, y) => x - y);
        case 'fuelPercent':
          return compareOptional(la?.fuelPercent, lb?.fuelPercent, (x, y) => x - y);
        default:
          return 0;
      }
    });

    return filtered;
  }, [
    draft.aircrafts,
    workspaceRoutes,
    liveLookup,
    search,
    statusFilter,
    categoryFilter,
    assignmentFilter,
    sortField,
    sortDir,
  ]);

  const rosterImportDiff = useMemo(() => {
    if (!pendingImport) return null;
    return diffFleetRosterImport(draft.aircrafts, pendingImport.aircrafts);
  }, [draft.aircrafts, pendingImport]);

  const selectedLiveState = useMemo(() => {
    if (editingIndex === null) return null;
    const item = draft.aircrafts[editingIndex];
    if (!item) return null;
    return findLiveStateForAircraft(item, liveLookup);
  }, [editingIndex, draft.aircrafts, liveLookup]);

  const allFilteredSelected =
    filteredRows.length > 0 && filteredRows.every(({ origIdx }) => selectedIndices.has(origIdx));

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
    setAcAssignedTypes([]);
    setAcAssignedGroups([]);
    setNewGroupInput('');
    setFormError('');
  };

  const handleSelectRow = (aircraft: FleetAircraft, origIdx: number) => {
    setEditingIndex(origIdx);
    setAcId(aircraft.id);
    setAcRegistration(aircraft.registration);
    setAcType(aircraft.aircraftType);
    setAcAirframe(aircraft.simbriefAirframe);
    setAcCategory(aircraft.category || 'AIRLINERS');
    setAcAssignedTypes([...(aircraft.assignedRouteTypes ?? [])]);
    setAcAssignedGroups([...(aircraft.assignedRouteGroups ?? [])]);
    setNewGroupInput('');
    setFormError('');
  };

  const handleAddCustomGroupToForm = () => {
    const clean = newGroupInput.trim().slice(0, 48);
    if (!clean) return;
    setAcAssignedGroups((prev) => sanitizeAssignmentList([...prev, clean], 48));
    setNewGroupInput('');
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
      aircraftType: typeClean,
      simbriefAirframe: acAirframe.trim().toUpperCase().slice(0, 24),
      category: acCategory.trim().toUpperCase().slice(0, 40) || 'AIRLINERS',
      assignedRouteTypes: sanitizeAssignmentList(acAssignedTypes, 40),
      assignedRouteGroups: sanitizeAssignmentList(acAssignedGroups, 48),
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
        ? `Updated ${entry.registration} (${entry.aircraftType}) in roster draft.`
        : `Added ${entry.registration} (${entry.aircraftType}) to roster draft.`,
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
      onNotify('info', `Removed ${target.registration} from roster draft.`);
    }
  };

  // Multi-select, Bulk Assignment & Bulk Delete handlers
  const handleToggleSelectAllFiltered = () => {
    setConfirmBulkDelete(false);
    if (allFilteredSelected) {
      setSelectedIndices((prev) => {
        const next = new Set(prev);
        filteredRows.forEach(({ origIdx }) => next.delete(origIdx));
        return next;
      });
    } else {
      setSelectedIndices((prev) => {
        const next = new Set(prev);
        filteredRows.forEach(({ origIdx }) => next.add(origIdx));
        return next;
      });
    }
  };

  const handleToggleRowCheckbox = (origIdx: number) => {
    setConfirmBulkDelete(false);
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(origIdx)) next.delete(origIdx);
      else next.add(origIdx);
      return next;
    });
  };

  const handleBulkDeleteAircraft = () => {
    if (selectedIndices.size === 0) return;
    const toDelete = new Set(selectedIndices);
    const count = toDelete.size;

    onUpdateDraft((prev) => ({
      aircrafts: prev.aircrafts.filter((_, idx) => !toDelete.has(idx)),
    }));

    if (editingIndex !== null) {
      if (toDelete.has(editingIndex)) {
        resetForm();
      } else {
        let removedBefore = 0;
        toDelete.forEach((idx) => {
          if (idx < editingIndex) removedBefore += 1;
        });
        if (removedBefore > 0) {
          setEditingIndex(editingIndex - removedBefore);
        }
      }
    }

    setSelectedIndices(new Set());
    setConfirmBulkDelete(false);
    onNotify('info', `Removed ${count} aircraft from roster draft.`);
  };

  const handleBulkModifyAssignment = (
    kind: 'group' | 'type',
    action: 'add' | 'remove',
    rawValue: string,
  ) => {
    const clean = rawValue.trim().slice(0, kind === 'group' ? 48 : 40);
    if (!clean || selectedIndices.size === 0) return;

    const norm = clean.toLowerCase();
    onUpdateDraft((prev) => ({
      aircrafts: prev.aircrafts.map((ac, idx) => {
        if (!selectedIndices.has(idx)) return ac;
        if (kind === 'group') {
          const cur = ac.assignedRouteGroups ?? [];
          const nextGroups =
            action === 'add'
              ? sanitizeAssignmentList([...cur, clean], 48)
              : cur.filter((g) => g.trim().toLowerCase() !== norm);
          return { ...ac, assignedRouteGroups: nextGroups };
        }
        const cur = ac.assignedRouteTypes ?? [];
        const nextTypes =
          action === 'add'
            ? sanitizeAssignmentList([...cur, clean], 40)
            : cur.filter((t) => t.trim().toLowerCase() !== norm);
        return { ...ac, assignedRouteTypes: nextTypes };
      }),
    }));

    // Keep form in sync if editing one of the selected aircraft
    if (editingIndex !== null && selectedIndices.has(editingIndex)) {
      if (kind === 'group') {
        setAcAssignedGroups((prev) =>
          action === 'add'
            ? sanitizeAssignmentList([...prev, clean], 48)
            : prev.filter((g) => g.trim().toLowerCase() !== norm),
        );
      } else {
        setAcAssignedTypes((prev) =>
          action === 'add'
            ? sanitizeAssignmentList([...prev, clean], 40)
            : prev.filter((t) => t.trim().toLowerCase() !== norm),
        );
      }
    }

    onNotify(
      'success',
      `${action === 'add' ? 'Assigned' : 'Removed'} ${kind === 'group' ? 'Route Group' : 'Route Type'} "${clean}" ${
        action === 'add' ? 'to' : 'from'
      } ${selectedIndices.size} aircraft.`,
    );
  };

  const handleImportRosterFromPilops = async () => {
    setRosterImporting(true);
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

      applyLiveStates(res.liveStates, res.fetchedAt, res.aircrafts);

      if (res.aircrafts.length === 0) {
        setLoaderNotice({
          tone: 'info',
          text: 'Pilops returned 0 owned DEAT aircraft.',
        });
        return;
      }

      const diff = diffFleetRosterImport(draft.aircrafts, res.aircrafts);
      if (
        diff.newAircraft.length === 0 &&
        diff.updatedFixedCount === 0 &&
        diff.missingFromIncoming.length === 0
      ) {
        onNotify(
          'info',
          `Roster is already up to date with Pilops (${res.aircrafts.length} aircraft). Live values refreshed.`,
        );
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
      setRosterImporting(false);
    }
  };

  const handleImportJsonFile = async (file: File) => {
    setFormError('');
    setLoaderNotice(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const sanitizedRoster = sanitizeFleetPayload(parsed);
      if (sanitizedRoster.aircrafts.length === 0) {
        throw new Error("JSON must contain an 'aircrafts' array with valid aircraft entries.");
      }

      const fetchedAt =
        parsed && typeof parsed === 'object' && typeof parsed.fetchedAt === 'number'
          ? parsed.fetchedAt
          : null;

      const liveFromFile = sanitizeFleetLivePayload(parsed);
      if (liveFromFile.length > 0) {
        applyLiveStates(liveFromFile, fetchedAt, sanitizedRoster.aircrafts);
      }

      setPendingImport({
        sourceLabel: file.name,
        aircrafts: sanitizedRoster.aircrafts,
        fetchedAt,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to parse fleet JSON file.';
      setFormError(msg);
      onNotify('error', msg);
    }
  };

  const handleConfirmPendingImport = (strategy: 'add-new' | 'merge' | 'replace') => {
    if (!pendingImport || !rosterImportDiff) return;
    if (strategy === 'add-new') {
      onUpdateDraft(() => rosterImportDiff.addNewOnlyMerged, pendingImport.fetchedAt);
      onNotify(
        'success',
        `Added ${rosterImportDiff.newAircraft.length} new aircraft from ${pendingImport.sourceLabel} to roster draft.`,
      );
    } else if (strategy === 'merge') {
      onUpdateDraft(() => rosterImportDiff.mergeAllMerged, pendingImport.fetchedAt);
      onNotify(
        'success',
        `Merged roster from ${pendingImport.sourceLabel}: +${rosterImportDiff.newAircraft.length} new${
          rosterImportDiff.updatedFixedCount
            ? `, ${rosterImportDiff.updatedFixedCount} updated`
            : ''
        } (existing route assignments preserved).`,
      );
    } else {
      onUpdateDraft(() => rosterImportDiff.replaceMerged, pendingImport.fetchedAt);
      onNotify(
        'success',
        `Replaced fleet roster with ${pendingImport.aircrafts.length} aircraft from ${pendingImport.sourceLabel} (matched route assignments preserved).`,
      );
    }
    resetForm();
    setPendingImport(null);
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      aircrafts: draft.aircrafts,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'deat-fleet-roster.json';
    a.click();
    URL.revokeObjectURL(url);
    onNotify('info', 'Exported fixed fleet roster JSON.');
  };

  const toggleSort = (field: FleetSortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'seats' || field === 'fuelPercent' || field === 'coverage' ? 'desc' : 'asc');
    }
  };

  const sortIndicator = (field: FleetSortField) =>
    sortField === field ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '';

  const hasLiveData = liveRefreshedAt !== null;
  const canPublish = isDirty || (syncRoutesOnPublish && syncPreview.changedRoutesCount > 0);
  const workspaceLabel = isStaging ? 'Staging' : 'Live';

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
            {isStaging && (
              <span className="inline-flex items-center gap-1 rounded bg-violet-600/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-violet-700 dark:text-violet-300 whitespace-nowrap">
                <GitBranch className="h-3 w-3" />
                <span>Sync Target: Staging</span>
              </span>
            )}
            {isDirty ? (
              <span className="font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                · Unsaved roster changes
              </span>
            ) : (
              <span className="font-mono text-[11px] text-[var(--ink-muted)] whitespace-nowrap">
                · Roster synced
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
                before roster data can sync or publish to Firebase.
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
                Another admin published fleet roster changes in Firebase while you were editing.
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
              You have unpublished roster changes. Close anyway? (Your draft stays unsaved until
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

        {/* Top Pilops Live Refresh & Roster Import Action Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-4 sm:px-5 py-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono text-[11px]">
            <span className="text-[var(--ink)] font-semibold tabular-nums">
              {fleetStats.total} Roster ({fleetStats.assignedCount} Assigned)
            </span>
            <span className="text-violet-700 dark:text-violet-300 tabular-nums">
              {syncPreview.fleetManagedCount}/{workspaceRoutes.length} {workspaceLabel} Routes
              Covered
            </span>
            {hasLiveData ? (
              <>
                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 tabular-nums">
                  <Radio className="h-3 w-3" />
                  <span>{fleetStats.available} Avail</span>
                </span>
                <span className="text-amber-700 dark:text-amber-400 tabular-nums">
                  {fleetStats.inUse} In Use
                </span>
                <span className="text-[var(--ink-muted)] hidden xl:inline">
                  · Live {formatTimeOnly(liveRefreshedAt)}
                </span>
              </>
            ) : (
              <span className="text-[var(--ink-muted)] hidden md:inline">
                Live values not loaded
              </span>
            )}
            {lastUpdatedAt && (
              <span className="text-[var(--ink-muted)] hidden 2xl:inline">
                · Saved {formatTimestamp(lastUpdatedAt)}
                {lastUpdatedByEmail ? ` by ${lastUpdatedByEmail}` : ''}
              </span>
            )}
            {!lastUpdatedAt && pilopsFetchedAt && (
              <span className="text-[var(--ink-muted)] hidden 2xl:inline">
                · Imported {formatTimestamp(pilopsFetchedAt)}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {loaderState.canConnect && !loaderState.connected && (
              <button
                type="button"
                disabled={connectingPilops || liveRefreshing || rosterImporting}
                onClick={handleConnectPilops}
                className="inline-flex h-9 items-center gap-2 rounded border border-emerald-600/45 bg-emerald-500/10 px-3.5 font-mono text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-55 transition-colors whitespace-nowrap"
              >
                {connectingPilops ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{connectingPilops ? 'Connecting...' : 'Connect Pilops'}</span>
              </button>
            )}

            <button
              type="button"
              disabled={liveRefreshing || rosterImporting}
              onClick={() => runLiveRefresh({ force: true, silent: false })}
              title="Reload live Current, Default, Status, Parked, Op Area, Seats & Fuel from Pilops (does not modify Firebase)"
              className="inline-flex h-9 items-center gap-2 rounded border border-[var(--border-strong)] bg-[var(--surface-alt)] px-3.5 font-mono text-xs font-semibold text-[var(--ink)] hover:bg-[var(--border)]/45 disabled:opacity-55 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${liveRefreshing ? 'animate-spin' : ''}`} />
              <span>{liveRefreshing ? 'Refreshing Live...' : 'Refresh Live Data'}</span>
            </button>

            <button
              type="button"
              disabled={rosterImporting || liveRefreshing}
              onClick={handleImportRosterFromPilops}
              title="Check Pilops for newly bought or removed DEAT aircraft to add/sync into your Firebase roster"
              className="inline-flex h-9 items-center gap-2 rounded bg-[#EE1C25] px-3.5 font-mono text-xs font-semibold text-white shadow-sm hover:bg-[#cc121a] disabled:opacity-55 transition-colors whitespace-nowrap"
            >
              {rosterImporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CloudDownload className="h-3.5 w-3.5" />
              )}
              <span>
                {rosterImporting
                  ? 'Checking Pilops...'
                  : untrackedPilopsCount > 0
                    ? `Import New (+${untrackedPilopsCount})`
                    : 'Import Aircraft'}
              </span>
            </button>
          </div>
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
          <div className="grid grid-cols-1 xl:grid-cols-[350px_minmax(0,1fr)] gap-3 sm:gap-4 h-full min-h-0">
            {/* Left Panel: Fixed Roster & Route Assignment Form */}
            <div className="space-y-3 self-start">
              <section className="flex flex-col rounded border border-[var(--border)] bg-[var(--surface-alt)]/50 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-2">
                  <div className="min-w-0">
                    <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-[var(--ink)] truncate">
                      {editingIndex !== null
                        ? `Edit ${acRegistration || 'Aircraft'}`
                        : 'Add Roster Aircraft'}
                    </h3>
                    <p className="font-mono text-[10px] text-[var(--ink-muted)] mt-0.5">
                      Fixed fields &amp; route assignments (Firebase)
                    </p>
                  </div>
                  {editingIndex !== null && (
                    <button
                      type="button"
                      onClick={resetForm}
                      className="font-mono text-[10.5px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] shrink-0"
                    >
                      + New
                    </button>
                  )}
                </div>

                <form onSubmit={handleSubmitAircraft} className="space-y-3">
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
                      Aircraft Type (Pilops type.name) *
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

                  {/* Assigned Route Groups (Priority 1) */}
                  <div className="space-y-1.5 border-t border-[var(--border)] pt-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[10px] font-bold uppercase tracking-wide text-violet-700 dark:text-violet-300">
                        Assigned Route Groups (Priority)
                      </span>
                      <span className="font-mono text-[9.5px] text-[var(--ink-muted)]">
                        Overrides Type
                      </span>
                    </div>

                    {knownRouteGroups.length > 0 || acAssignedGroups.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {sanitizeAssignmentList([...knownRouteGroups, ...acAssignedGroups], 48).map(
                          (group) => {
                            const active = acAssignedGroups.some(
                              (g) => g.toLowerCase() === group.toLowerCase(),
                            );
                            return (
                              <button
                                key={group}
                                type="button"
                                onClick={() =>
                                  setAcAssignedGroups((prev) => toggleInList(prev, group))
                                }
                                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[10.5px] font-medium transition-colors ${
                                  active
                                    ? 'border-violet-600 bg-violet-600 text-white'
                                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--ink-secondary)] hover:border-violet-500/50 hover:text-[var(--ink)]'
                                }`}
                              >
                                {active && <Check className="h-2.5 w-2.5" />}
                                <span>{group}</span>
                              </button>
                            );
                          },
                        )}
                      </div>
                    ) : (
                      <p className="text-[11px] text-[var(--ink-muted)]">
                        No route groups yet — type a group name below or tag routes in Network
                        Editor.
                      </p>
                    )}

                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={newGroupInput}
                        onChange={(e) => setNewGroupInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddCustomGroupToForm();
                          }
                        }}
                        placeholder="Add new route group (e.g. EU Narrowbody)"
                        maxLength={48}
                        className="h-7 flex-1 rounded border border-[var(--border)] bg-[var(--surface)] px-2 text-[11px] text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:border-violet-600 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={!newGroupInput.trim()}
                        onClick={handleAddCustomGroupToForm}
                        className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 font-mono text-[10.5px] font-semibold text-[var(--ink)] hover:bg-[var(--surface-alt)] disabled:opacity-40"
                      >
                        <Plus className="h-3 w-3" />
                        <span>Add</span>
                      </button>
                    </div>
                  </div>

                  {/* Assigned Route Types (Priority 2 — Fallback when route has no Route Group) */}
                  <div className="space-y-1.5 border-t border-[var(--border)] pt-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[10px] font-bold uppercase tracking-wide text-[var(--ink-secondary)]">
                        Assigned Route Types
                      </span>
                      <span className="font-mono text-[9.5px] text-[var(--ink-muted)]">
                        Routes without Group
                      </span>
                    </div>

                    {knownRouteTypes.length > 0 || acAssignedTypes.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {sanitizeAssignmentList([...knownRouteTypes, ...acAssignedTypes], 40).map(
                          (rt) => {
                            const active = acAssignedTypes.some(
                              (t) => t.toLowerCase() === rt.toLowerCase(),
                            );
                            return (
                              <button
                                key={rt}
                                type="button"
                                onClick={() =>
                                  setAcAssignedTypes((prev) => toggleInList(prev, rt))
                                }
                                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[10.5px] font-medium transition-colors ${
                                  active
                                    ? 'border-[#EE1C25] bg-[#EE1C25] text-white'
                                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--ink-secondary)] hover:border-[#EE1C25]/50 hover:text-[var(--ink)]'
                                }`}
                              >
                                {active && <Check className="h-2.5 w-2.5" />}
                                <span>{rt}</span>
                              </button>
                            );
                          },
                        )}
                      </div>
                    ) : (
                      <p className="text-[11px] text-[var(--ink-muted)]">
                        No route types found in current workspace.
                      </p>
                    )}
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

              {/* Read-Only Live Snapshot Card for Selected Aircraft */}
              {editingIndex !== null && selectedLiveState && (
                <section className="rounded border border-[var(--border)] bg-[var(--surface)] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                      <Radio className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                      <span>Live Pilops State</span>
                    </span>
                    <span
                      className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${getStatusBadgeClasses(
                        selectedLiveState.status,
                      )}`}
                    >
                      {formatPilopsStatusLabel(selectedLiveState.status)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                    <div className="rounded bg-[var(--surface-alt)] px-2 py-1.5">
                      <div className="text-[9.5px] uppercase text-[var(--ink-muted)]">Current</div>
                      <div className="font-bold text-[var(--ink)]">
                        {selectedLiveState.currentLocation || '—'}
                      </div>
                    </div>
                    <div className="rounded bg-[var(--surface-alt)] px-2 py-1.5">
                      <div className="text-[9.5px] uppercase text-[var(--ink-muted)]">Default</div>
                      <div className="font-semibold text-[var(--ink)]">
                        {selectedLiveState.defaultLocation || '—'}
                      </div>
                    </div>
                    <div className="rounded bg-[var(--surface-alt)] px-2 py-1.5">
                      <div className="text-[9.5px] uppercase text-[var(--ink-muted)]">Parked</div>
                      <div className="text-[var(--ink)]">
                        {selectedLiveState.parked ? 'Yes' : 'No'}
                      </div>
                    </div>
                    <div className="rounded bg-[var(--surface-alt)] px-2 py-1.5">
                      <div className="text-[9.5px] uppercase text-[var(--ink-muted)]">Op Area</div>
                      <div
                        className={
                          selectedLiveState.isInsideOperatingArea
                            ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                            : 'text-amber-700 dark:text-amber-400 font-semibold'
                        }
                      >
                        {selectedLiveState.isInsideOperatingArea ? 'Inside' : 'Outside'}
                      </div>
                    </div>
                    <div className="rounded bg-[var(--surface-alt)] px-2 py-1.5">
                      <div className="text-[9.5px] uppercase text-[var(--ink-muted)]">Seats</div>
                      <div className="tabular-nums text-[var(--ink)]">
                        {selectedLiveState.seats}
                      </div>
                    </div>
                    <div className="rounded bg-[var(--surface-alt)] px-2 py-1.5">
                      <div className="text-[9.5px] uppercase text-[var(--ink-muted)]">Fuel</div>
                      <div className="tabular-nums text-[var(--ink)]">
                        {selectedLiveState.fuelPercent}%{' '}
                        <span className="text-[10px] text-[var(--ink-muted)]">
                          ({formatFuelValue(selectedLiveState.fuel)} /{' '}
                          {formatFuelValue(selectedLiveState.fuelCapacity)})
                        </span>
                      </div>
                    </div>
                  </div>
                </section>
              )}
            </div>

            {/* Right Table Panel: Bulk Assign + Split Fixed Roster | Live Pilops Telemetry */}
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
                      placeholder="Search reg, type, group, ICAO..."
                      aria-label="Search fleet aircraft"
                      className="h-8 w-full rounded border border-[var(--border)] bg-[var(--surface)] pl-8 pr-2.5 text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:border-[#EE1C25] focus:outline-none"
                    />
                  </div>

                  <select
                    value={assignmentFilter}
                    onChange={(e) => setAssignmentFilter(e.target.value)}
                    aria-label="Filter by assignment"
                    className="h-8 rounded border border-[var(--border)] bg-[var(--surface)] px-2 font-mono text-[11px] text-[var(--ink)] focus:border-[#EE1C25] focus:outline-none"
                  >
                    <option value="ALL">All Assignments</option>
                    <option value="UNASSIGNED">Unassigned Only</option>
                    {knownRouteGroups.length > 0 && (
                      <optgroup label="Route Groups">
                        {knownRouteGroups.map((g) => (
                          <option key={`g-${g}`} value={`group:${g}`}>
                            Group: {g}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {knownRouteTypes.length > 0 && (
                      <optgroup label="Route Types">
                        {knownRouteTypes.map((t) => (
                          <option key={`t-${t}`} value={`type:${t}`}>
                            Type: {t}
                          </option>
                        ))}
                      </optgroup>
                    )}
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

                  {statusOptions.length > 0 && (
                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value)}
                      aria-label="Filter by live status"
                      className="h-8 rounded border border-[var(--border)] bg-[var(--surface)] px-2 font-mono text-[11px] text-[var(--ink)] focus:border-[#EE1C25] focus:outline-none"
                    >
                      <option value="ALL">All Live Statuses</option>
                      {statusOptions.map((st) => (
                        <option key={st} value={st}>
                          {formatPilopsStatusLabel(st)}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <span className="font-mono text-[11px] tabular-nums text-[var(--ink-muted)] whitespace-nowrap">
                  Showing {filteredRows.length} of {draft.aircrafts.length}
                </span>
              </div>

              {/* Bulk Assign Bar (visible when 1+ rows checked) */}
              {selectedIndices.size > 0 && (
                <div className="flex flex-wrap items-center gap-2 border-b border-violet-500/35 bg-violet-500/[0.08] px-3 py-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold text-violet-700 dark:text-violet-300 whitespace-nowrap">
                    <Tag className="h-3.5 w-3.5" />
                    <span>{selectedIndices.size} selected</span>
                  </span>

                  {/* Bulk Route Group */}
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      list="bulk-fleet-group-list"
                      value={bulkGroupValue}
                      onChange={(e) => setBulkGroupValue(e.target.value)}
                      placeholder="Route Group..."
                      maxLength={48}
                      className="h-7 w-40 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 text-[11px] text-[var(--ink)] focus:border-violet-600 focus:outline-none"
                    />
                    <datalist id="bulk-fleet-group-list">
                      {knownRouteGroups.map((g) => (
                        <option key={g} value={g} />
                      ))}
                    </datalist>
                    <button
                      type="button"
                      disabled={!bulkGroupValue.trim()}
                      onClick={() => handleBulkModifyAssignment('group', 'add', bulkGroupValue)}
                      className="h-7 rounded bg-violet-600 px-2 font-mono text-[10.5px] font-semibold text-white hover:bg-violet-700 disabled:opacity-40 whitespace-nowrap"
                    >
                      + Group
                    </button>
                    <button
                      type="button"
                      disabled={!bulkGroupValue.trim()}
                      onClick={() => handleBulkModifyAssignment('group', 'remove', bulkGroupValue)}
                      className="h-7 rounded border border-violet-600/40 bg-[var(--surface)] px-2 font-mono text-[10.5px] font-semibold text-violet-700 dark:text-violet-300 hover:bg-violet-500/10 disabled:opacity-40 whitespace-nowrap"
                    >
                      − Group
                    </button>
                  </div>

                  {/* Bulk Route Type */}
                  {knownRouteTypes.length > 0 && (
                    <div className="flex items-center gap-1">
                      <select
                        value={bulkTypeValue}
                        onChange={(e) => setBulkTypeValue(e.target.value)}
                        aria-label="Select route type for bulk assign"
                        className="h-7 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 font-mono text-[10.5px] text-[var(--ink)] focus:border-[#EE1C25] focus:outline-none"
                      >
                        <option value="">Route Type...</option>
                        {knownRouteTypes.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!bulkTypeValue}
                        onClick={() => handleBulkModifyAssignment('type', 'add', bulkTypeValue)}
                        className="h-7 rounded bg-[#EE1C25] px-2 font-mono text-[10.5px] font-semibold text-white hover:bg-[#cc121a] disabled:opacity-40 whitespace-nowrap"
                      >
                        + Type
                      </button>
                      <button
                        type="button"
                        disabled={!bulkTypeValue}
                        onClick={() => handleBulkModifyAssignment('type', 'remove', bulkTypeValue)}
                        className="h-7 rounded border border-red-500/40 bg-[var(--surface)] px-2 font-mono text-[10.5px] font-semibold text-[#EE1C25] hover:bg-red-500/10 disabled:opacity-40 whitespace-nowrap"
                      >
                        − Type
                      </button>
                    </div>
                  )}

                  <div className="ml-auto flex items-center gap-2">
                    {confirmBulkDelete ? (
                      <>
                        <button
                          type="button"
                          onClick={handleBulkDeleteAircraft}
                          className="inline-flex h-7 items-center gap-1 rounded bg-[#EE1C25] px-2.5 font-mono text-[10.5px] font-semibold text-white hover:bg-[#cc121a] whitespace-nowrap"
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>Confirm Delete ({selectedIndices.size})</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmBulkDelete(false)}
                          className="h-7 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 font-mono text-[10.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)] whitespace-nowrap"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmBulkDelete(true)}
                        className="inline-flex h-7 items-center gap-1 rounded border border-red-500/45 bg-[var(--surface)] px-2 font-mono text-[10.5px] font-semibold text-[var(--err)] hover:bg-red-500/10 whitespace-nowrap"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Delete Selected</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedIndices(new Set());
                        setConfirmBulkDelete(false);
                      }}
                      className="font-mono text-[10.5px] text-[var(--ink-muted)] hover:text-[var(--ink)] whitespace-nowrap"
                    >
                      Clear selection
                    </button>
                  </div>
                </div>
              )}

              {/* Scrollable Split Fleet Table */}
              <div className="flex-1 overflow-auto min-h-[360px]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 bg-[var(--surface-alt)] font-mono text-[10px] uppercase tracking-wide text-[var(--ink-muted)]">
                    {/* Group Header Row: Fixed vs. Live */}
                    <tr className="border-b border-[var(--border)]">
                      <th
                        colSpan={5}
                        className="px-2.5 py-1.5 text-[9.5px] font-bold tracking-wider text-[var(--ink-secondary)] bg-[var(--surface-alt)]"
                      >
                        Fixed Roster &amp; Route Assignments (Saved in Firebase)
                      </th>
                      <th
                        colSpan={7}
                        className="border-l-2 border-[var(--border-strong)] px-2.5 py-1.5 text-[9.5px] font-bold tracking-wider text-emerald-700 dark:text-emerald-400 bg-emerald-500/[0.05] dark:bg-emerald-500/[0.08]"
                      >
                        Live Pilops Telemetry (Refresh Only)
                      </th>
                      <th className="border-l border-[var(--border)] px-2.5 py-1.5 bg-[var(--surface-alt)]" />
                    </tr>
                    {/* Column Header Row */}
                    <tr className="border-b border-[var(--border)] text-[10.5px]">
                      <th className="w-8 px-2 py-2 text-center">
                        <input
                          type="checkbox"
                          checked={allFilteredSelected}
                          onChange={handleToggleSelectAllFiltered}
                          aria-label="Select all visible aircraft"
                          className="h-3.5 w-3.5 accent-violet-600 cursor-pointer"
                        />
                      </th>
                      <th className="px-2 py-2 whitespace-nowrap">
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
                          onClick={() => toggleSort('coverage')}
                          className="hover:text-[var(--ink)]"
                        >
                          Assignments / Coverage{sortIndicator('coverage')}
                        </button>
                      </th>
                      <th className="border-l-2 border-[var(--border-strong)] px-2.5 py-2 whitespace-nowrap">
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
                      <th className="border-l border-[var(--border)] px-2.5 py-2 text-right whitespace-nowrap">
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {filteredRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={13}
                          className="px-4 py-12 text-center text-xs text-[var(--ink-muted)]"
                        >
                          {draft.aircrafts.length === 0 ? (
                            <div className="space-y-1.5">
                              <p className="font-semibold text-[var(--ink-secondary)]">
                                No aircraft in your fleet roster yet.
                              </p>
                              <p>
                                Click <strong>Import Aircraft</strong> above to import DEAT&apos;s
                                fleet from Pilops, or add an aircraft manually on the left.
                              </p>
                            </div>
                          ) : (
                            'No aircraft match your current search or filters.'
                          )}
                        </td>
                      </tr>
                    ) : (
                      filteredRows.map(({ aircraft, origIdx, coverage, live }) => {
                        const isSelected = editingIndex === origIdx;
                        const isChecked = selectedIndices.has(origIdx);
                        const fuelColor = live
                          ? live.fuelPercent <= 15
                            ? 'bg-red-500'
                            : live.fuelPercent <= 35
                              ? 'bg-amber-500'
                              : 'bg-emerald-500'
                          : '';
                        const groups = aircraft.assignedRouteGroups ?? [];
                        const types = aircraft.assignedRouteTypes ?? [];
                        const hasAnyAssignment = groups.length > 0 || types.length > 0;

                        return (
                          <tr
                            key={`${aircraft.id}-${aircraft.registration}-${origIdx}`}
                            onClick={() => handleSelectRow(aircraft, origIdx)}
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-[#EE1C25]/[0.08]'
                                : isChecked
                                  ? 'bg-violet-500/[0.06]'
                                  : 'hover:bg-[var(--surface-alt)]/80'
                            }`}
                          >
                            {/* Checkbox */}
                            <td
                              className="px-2 py-2 text-center"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => handleToggleRowCheckbox(origIdx)}
                                aria-label={`Select ${aircraft.registration}`}
                                className="h-3.5 w-3.5 accent-violet-600 cursor-pointer"
                              />
                            </td>

                            {/* Fixed Roster Cells */}
                            <td className="px-2 py-2 font-mono font-bold text-[var(--ink)] whitespace-nowrap">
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
                            <td className="px-2 py-2 max-w-[260px]">
                              {hasAnyAssignment ? (
                                <div className="flex flex-wrap items-center gap-1">
                                  {groups.map((g) => (
                                    <span
                                      key={`g-${g}`}
                                      className="rounded border border-violet-500/35 bg-violet-500/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-violet-700 dark:text-violet-300"
                                    >
                                      {g}
                                    </span>
                                  ))}
                                  {types.map((t) => (
                                    <span
                                      key={`t-${t}`}
                                      className="rounded border border-red-500/30 bg-red-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#EE1C25]"
                                    >
                                      {t}
                                    </span>
                                  ))}
                                  <span className="font-mono text-[10px] tabular-nums text-[var(--ink-muted)] pl-0.5">
                                    · {coverage} rt
                                  </span>
                                </div>
                              ) : (
                                <span className="font-mono text-[10.5px] text-[var(--ink-muted)]">
                                  Unassigned
                                </span>
                              )}
                            </td>

                            {/* Dynamic Live Pilops Cells */}
                            <td className="border-l-2 border-[var(--border-strong)] px-2.5 py-2 font-mono font-semibold text-[var(--ink)] whitespace-nowrap">
                              {live ? (
                                live.currentLocation || '—'
                              ) : (
                                <span className="font-normal text-[var(--ink-muted)]">—</span>
                              )}
                            </td>
                            <td className="px-2 py-2 font-mono text-[var(--ink-secondary)] whitespace-nowrap">
                              {live ? (
                                live.defaultLocation || '—'
                              ) : (
                                <span className="text-[var(--ink-muted)]">—</span>
                              )}
                            </td>
                            <td className="px-2 py-2 whitespace-nowrap">
                              {live ? (
                                <span
                                  className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${getStatusBadgeClasses(
                                    live.status,
                                  )}`}
                                >
                                  {formatPilopsStatusLabel(live.status)}
                                </span>
                              ) : (
                                <span className="font-mono text-[var(--ink-muted)]">—</span>
                              )}
                            </td>
                            <td className="px-2 py-2 font-mono text-[11px] text-[var(--ink-secondary)] whitespace-nowrap">
                              {live ? (
                                live.parked ? (
                                  'Yes'
                                ) : (
                                  'No'
                                )
                              ) : (
                                <span className="text-[var(--ink-muted)]">—</span>
                              )}
                            </td>
                            <td className="px-2 py-2 font-mono text-[11px] whitespace-nowrap">
                              {live ? (
                                <span
                                  className={
                                    live.isInsideOperatingArea
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-amber-700 dark:text-amber-400'
                                  }
                                >
                                  {live.isInsideOperatingArea ? 'Inside' : 'Outside'}
                                </span>
                              ) : (
                                <span className="text-[var(--ink-muted)]">—</span>
                              )}
                            </td>
                            <td className="px-2 py-2 text-right font-mono tabular-nums text-[var(--ink)] whitespace-nowrap">
                              {live ? (
                                live.seats
                              ) : (
                                <span className="text-[var(--ink-muted)]">—</span>
                              )}
                            </td>
                            <td className="px-2 py-2 whitespace-nowrap">
                              {live ? (
                                <div
                                  className="flex items-center gap-2"
                                  title={`${formatFuelValue(live.fuel)} / ${formatFuelValue(
                                    live.fuelCapacity,
                                  )} (${live.fuelPercent}%)`}
                                >
                                  <div className="h-1.5 w-12 overflow-hidden rounded-full bg-[var(--border)]">
                                    <div
                                      className={`h-full ${fuelColor}`}
                                      style={{ width: `${live.fuelPercent}%` }}
                                    />
                                  </div>
                                  <span className="font-mono text-[11px] tabular-nums text-[var(--ink)] w-8">
                                    {live.fuelPercent}%
                                  </span>
                                  <span className="hidden 2xl:inline font-mono text-[10px] tabular-nums text-[var(--ink-muted)]">
                                    {formatFuelValue(live.fuel)} /{' '}
                                    {formatFuelValue(live.fuelCapacity)}
                                  </span>
                                </div>
                              ) : (
                                <span className="font-mono text-[var(--ink-muted)]">—</span>
                              )}
                            </td>

                            {/* Delete Action */}
                            <td className="border-l border-[var(--border)] px-2.5 py-2 text-right whitespace-nowrap">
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

          <div className="flex flex-wrap items-center gap-3">
            {/* Progressive Loader-Safe Route Sync Toggle */}
            {syncPreview.fleetManagedCount > 0 && (
              <label
                className="inline-flex items-center gap-2 rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--ink)] cursor-pointer select-none"
                title="Automatically writes Pilops aircraftType names & registrations onto matched routes for DEAT Loader. Unmatched legacy routes stay untouched."
              >
                <input
                  type="checkbox"
                  checked={syncRoutesOnPublish}
                  onChange={(e) => setSyncRoutesOnPublish(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#EE1C25]"
                />
                <span>
                  Sync {syncPreview.changedRoutesCount > 0 ? `${syncPreview.changedRoutesCount} updated` : `${syncPreview.fleetManagedCount} matched`}{' '}
                  {workspaceLabel} routes
                  {syncPreview.legacyCount > 0 ? ` (${syncPreview.legacyCount} legacy untouched)` : ''}
                </span>
              </label>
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
              disabled={publishing || !canPublish}
              onClick={() => onPublish(syncRoutesOnPublish)}
              className={`h-9 rounded px-4 font-mono text-xs font-semibold text-white disabled:opacity-45 transition-colors whitespace-nowrap ${
                isStaging && syncRoutesOnPublish && syncPreview.changedRoutesCount > 0
                  ? 'bg-violet-600 hover:bg-violet-700'
                  : 'bg-[#EE1C25] hover:bg-[#cc121a]'
              }`}
            >
              {publishing
                ? 'Publishing...'
                : syncRoutesOnPublish && syncPreview.changedRoutesCount > 0
                  ? `Publish & Sync ${workspaceLabel}`
                  : firebaseReady
                    ? 'Publish Roster to Firebase'
                    : 'Apply Roster Changes'}
            </button>
          </div>
        </div>

        {/* Roster Import Choice Overlay (New / Merge / Replace) */}
        {pendingImport && rosterImportDiff && (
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
                    Import Roster ({pendingImport.aircrafts.length} Aircraft)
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
                <div className="flex flex-wrap gap-2 font-mono text-[10.5px]">
                  <span className="rounded bg-emerald-500/12 px-2 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                    +{rosterImportDiff.newAircraft.length} new aircraft
                  </span>
                  {rosterImportDiff.updatedFixedCount > 0 && (
                    <span className="rounded bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-800 dark:text-amber-300">
                      ~{rosterImportDiff.updatedFixedCount} fixed-field updates
                    </span>
                  )}
                  {rosterImportDiff.missingFromIncoming.length > 0 && (
                    <span className="rounded bg-red-500/12 px-2 py-0.5 font-semibold text-[#EE1C25]">
                      {rosterImportDiff.missingFromIncoming.length} not in Pilops (sold?)
                    </span>
                  )}
                </div>

                {rosterImportDiff.newAircraft.length > 0 && (
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)]/50 px-3 py-2 text-[11px]">
                    <div className="font-mono text-[10px] font-semibold uppercase text-[var(--ink-muted)] mb-1">
                      New aircraft found
                    </div>
                    <div className="flex flex-wrap gap-1.5 font-mono">
                      {rosterImportDiff.newAircraft.slice(0, 8).map((a) => (
                        <span
                          key={a.id}
                          className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--ink)]"
                        >
                          <strong>{a.registration}</strong>
                          {a.simbriefAirframe ? ` · ${a.simbriefAirframe}` : ''}
                        </span>
                      ))}
                      {rosterImportDiff.newAircraft.length > 8 && (
                        <span className="px-1 py-0.5 text-[10.5px] text-[var(--ink-muted)]">
                          +{rosterImportDiff.newAircraft.length - 8} more
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={
                    rosterImportDiff.newAircraft.length === 0 &&
                    rosterImportDiff.updatedFixedCount === 0
                  }
                  onClick={() =>
                    handleConfirmPendingImport(
                      rosterImportDiff.updatedFixedCount > 0 ? 'merge' : 'add-new',
                    )
                  }
                  className="flex w-full items-start gap-3 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-alt)]/60 p-3.5 text-left hover:border-[#EE1C25]/60 hover:bg-[var(--surface-alt)] disabled:opacity-45 transition-colors"
                >
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                    <GitMerge className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-[var(--ink)]">
                      {rosterImportDiff.updatedFixedCount > 0
                        ? 'Merge roster (add new & update fixed fields)'
                        : `Add ${rosterImportDiff.newAircraft.length} new aircraft only`}
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-[var(--ink-secondary)] leading-snug">
                      Keeps your existing {draft.aircrafts.length} roster entries and all their
                      Route Type / Route Group assignments intact.
                    </p>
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
                      Replace entire roster
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-[var(--ink-secondary)] leading-snug">
                      Replaces your roster with the {pendingImport.aircrafts.length} aircraft
                      currently owned in Pilops (preserves existing Route Type &amp; Group
                      assignments on matched aircraft
                      {rosterImportDiff.missingFromIncoming.length > 0
                        ? `, removes ${rosterImportDiff.missingFromIncoming.length} sold`
                        : ''}
                      ).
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
