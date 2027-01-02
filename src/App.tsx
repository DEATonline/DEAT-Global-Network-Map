import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Eye,
  GitBranch,
  HelpCircle,
  History,
  Lock,
  Minus,
  Moon,
  Plus,
  Rocket,
  RotateCcw,
  Sun,
} from 'lucide-react';
import {
  AdminOverlayState,
  AdminWorkspace,
  Airport,
  BackupDocument,
  DEFAULT_ROUTE_COLOR,
  FilterState,
  FleetAircraft,
  FleetAircraftLiveState,
  FleetData,
  FleetDocument,
  LiveFleetListItem,
  NetworkData,
  NetworkSaveSlot,
  ParkedAircraftBadge,
  RouteSector,
  SandboxTool,
  SavedAirlineEntry,
  StagingDocument,
  StagingInitMode,
  StagingLock,
  SyncState,
  ToastMessage,
} from './types/network';
import {
  areNetworksEqual,
  cloneNetworkData,
  computeNetworkDiff,
  computeRouteCountMap,
  findCargoHoppingSiblingItems,
  formatCityName,
  getRouteContentSignature,
  isValidHexColor,
  mergeImportedIntoWorkspace,
  mergeNewItemsIntoLive,
  parseAircraftList,
  SAMPLE_NETWORK_DATA,
  sanitizeNetworkPayload,
} from './utils/networkUtils';
import {
  applyFleetAssignmentsToNetwork,
  areFleetsEqual,
  cloneFleetData,
  getAircraftShortName,
  resolveFleetForRoute,
  resolveRouteColorForAircraft,
  sanitizeFleetPayload,
} from './utils/fleetUtils';
import {
  acquireStagingLock,
  deleteNetworkSlot,
  deleteStagingState,
  fetchInitialNetworkState,
  heartbeatStagingLock,
  initFirebaseClient,
  initializeStagingState,
  isStagingLockActive,
  promoteStagingToLive,
  publishFleetState,
  publishNetworkState,
  releaseStagingLock,
  removeSavedAirline,
  renameNetworkSlot,
  restoreLiveFromBackup,
  sanitizeSavedAirlinesList,
  saveNetworkSlot,
  saveStagingState,
  signInAdmin,
  signOutAdmin,
  StagingRevisionConflictError,
  subscribeAuth,
  subscribeBackupState,
  subscribeFleetState,
  subscribeNetworkSlots,
  subscribeNetworkState,
  subscribeSavedAirlines,
  subscribeStagingLock,
  subscribeStagingState,
  upsertSavedAirline,
} from './services/firebaseService';
import {
  connectPilopsViaLoader,
  fetchDeatFleetFromLoader,
  isOnDeatLoaderOrigin,
  onDeatLoaderStateChange,
  pingDeatLoader,
} from './services/deatLoaderService';
import {
  IndexedRouteItem,
  NetworkMap,
  NetworkMapHandle,
  PickedCoordinates,
} from './components/NetworkMap';
import { TopBar } from './components/TopBar';
import { InspectorPanel } from './components/InspectorPanel';
import { DeatLoaderPopup } from './components/DeatLoaderPopup';
import { FleetLivePanel } from './components/FleetLivePanel';
import { SandboxBar } from './components/SandboxBar';
import { SandboxItemPanel, SandboxSelection } from './components/SandboxItemPanel';
import { PublishSandboxModal, PublishStrategy } from './components/PublishSandboxModal';
import { StagingWorkspaceModal } from './components/StagingWorkspaceModal';
import { PromoteStagingModal } from './components/PromoteStagingModal';
import {
  ImportEditModeModal,
  ImportStrategy,
  PendingImportPayload,
} from './components/ImportEditModeModal';
import { AuthModal } from './components/AuthModal';
import { ChangelogModal, EDIT_MODE_VERSION } from './components/ChangelogModal';
import { DiscordWelcomeModal } from './components/DiscordWelcomeModal';
import { DeatLoaderInstallModal } from './components/DeatLoaderInstallModal';
import { NetworkEditorModal } from './components/NetworkEditorModal';
import { AircraftEditorModal } from './components/AircraftEditorModal';
import { AirlineStandsModal } from './components/AirlineStandsModal';
import { ToastContainer } from './components/ToastContainer';

const PREVIEW_STORAGE_KEY = 'deat_preview_network_v1';
const PREVIEW_STAGING_STORAGE_KEY = 'deat_preview_staging_v1';
const PREVIEW_BACKUP_STORAGE_KEY = 'deat_preview_backup_v1';
const PREVIEW_SLOTS_STORAGE_KEY = 'deat_preview_slots_v1';
const PREVIEW_FLEET_STORAGE_KEY = 'deat_preview_fleet_v1';
const SAVED_AIRLINES_STORAGE_KEY = 'deat_admin_recent_stand_companies_v1';
const DARK_MODE_STORAGE_KEY = 'deat_dark_mode';
const DISCORD_WELCOME_SEEN_KEY = 'deat_welcome_guide_seen_v2';

const DEFAULT_ADMIN_OVERLAYS: AdminOverlayState = {
  showLiveRoutes: false,
  showSandboxRoutes: true,
  showAirportCounts: false,
  showAllAirports: false,
  hideUnusedAirports: false,
};

function loadPreviewNetwork(): NetworkData {
  try {
    const raw = localStorage.getItem(PREVIEW_STORAGE_KEY);
    if (raw) {
      const parsed = sanitizeNetworkPayload(JSON.parse(raw));
      if (parsed.airports.length > 0) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return cloneNetworkData(SAMPLE_NETWORK_DATA);
}

interface RouteDeepLinkTarget {
  origin: string;
  dest: string;
  type?: string;
  aircraft?: string;
  registration?: string;
}

function parseRouteDeepLinkFromUrl(): RouteDeepLinkTarget | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    let origin = '';
    let dest = '';

    const routeParam = params.get('route')?.trim();
    if (routeParam) {
      const parts = routeParam
        .toUpperCase()
        .split(/[-_>,/: ]+/)
        .filter(Boolean);
      if (parts.length >= 2) {
        [origin, dest] = parts;
      }
    }

    if (!origin || !dest) {
      const rawOrig =
        params.get('orig') ?? params.get('origin') ?? params.get('from') ?? '';
      const rawDest = params.get('dest') ?? params.get('to') ?? '';
      origin = rawOrig.trim().toUpperCase();
      dest = rawDest.trim().toUpperCase();
    }

    if (!/^[A-Z0-9]{3,4}$/.test(origin) || !/^[A-Z0-9]{3,4}$/.test(dest) || origin === dest) {
      return null;
    }

    const type = params.get('type')?.trim() || undefined;
    const aircraft = params.get('aircraft')?.trim() || undefined;
    const registration = (params.get('reg') ?? params.get('registration'))?.trim() || undefined;

    return { origin, dest, type, aircraft, registration };
  } catch {
    return null;
  }
}

export default function App() {
  const mapRef = useRef<NetworkMapHandle | null>(null);

  // Firebase & Auth state
  const [firebaseReady, setFirebaseReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [syncState, setSyncState] = useState<SyncState>('saving');
  const [syncText, setSyncText] = useState('Connecting');

  // Core live network state (never mutated by Sandbox until explicitly published)
  const [networkData, setNetworkData] = useState<NetworkData>({ airports: [], routes: [] });

  // Network Editor modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [draft, setDraft] = useState<NetworkData>({ airports: [], routes: [] });
  const [undoStack, setUndoStack] = useState<NetworkData[]>([]);
  const [redoStack, setRedoStack] = useState<NetworkData[]>([]);
  const [remoteConflict, setRemoteConflict] = useState(false);
  const [latestRemoteData, setLatestRemoteData] = useState<NetworkData | null>(null);
  const [publishing, setPublishing] = useState(false);

  // Network Editor pin picker state
  const [pinPickerActive, setPinPickerActive] = useState(false);
  const [pickedCoords, setPickedCoords] = useState<PickedCoordinates | null>(null);

  // Filter state
  const [filters, setFilters] = useState<FilterState>({
    hub: 'ALL',
    continent: 'ALL',
    type: 'ALL',
    aircraftTypes: new Set<string>(),
  });

  // Admin-only map overlays
  const [adminOverlays, setAdminOverlays] = useState<AdminOverlayState>(() => ({
    ...DEFAULT_ADMIN_OVERLAYS,
  }));

  // Public inspector selection state
  const [selectedAirportIcao, setSelectedAirportIcao] = useState<string | null>(null);
  const [selectedRouteKey, setSelectedRouteKey] = useState<string | null>(null);
  const [selectedRouteObj, setSelectedRouteObj] = useState<RouteSector | null>(null);
  const [selectedRouteReversed, setSelectedRouteReversed] = useState(false);

  // Redesigned Sandbox Workspace state (strictly local & admin-only)
  const [sandboxMode, setSandboxMode] = useState(false);
  const [sandboxInitialized, setSandboxInitialized] = useState(false);
  const [sandboxNetwork, setSandboxNetwork] = useState<NetworkData>({ airports: [], routes: [] });
  const [sandboxUndoStack, setSandboxUndoStack] = useState<NetworkData[]>([]);
  const [sandboxRedoStack, setSandboxRedoStack] = useState<NetworkData[]>([]);
  const [sandboxTool, setSandboxTool] = useState<SandboxTool>('draw');
  const [sandboxPendingOrigin, setSandboxPendingOrigin] = useState<string | null>(null);
  const [sandboxColor, setSandboxColor] = useState(DEFAULT_ROUTE_COLOR);
  const [sandboxDefaultAircraft, setSandboxDefaultAircraft] = useState('A320neo');
  const [sandboxDefaultRouteType, setSandboxDefaultRouteType] = useState('Proposed');
  const [sandboxDefaultRouteGroup, setSandboxDefaultRouteGroup] = useState('');
  const [sandboxDefaultCargoHopping, setSandboxDefaultCargoHopping] = useState(false);
  const [sandboxPinOrigin, setSandboxPinOrigin] = useState(false);
  const [sandboxChainLegs, setSandboxChainLegs] = useState(false);
  const [editMenuCollapsed, setEditMenuCollapsed] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [sandboxSelection, setSandboxSelection] = useState<SandboxSelection | null>(null);
  const [publishSandboxOpen, setPublishSandboxOpen] = useState(false);
  const [pendingImport, setPendingImport] = useState<PendingImportPayload | null>(null);

  // Shared Multi-Admin Staging Overhaul Workspace state
  const tabSessionIdRef = useRef<string>(
    `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
  );
  const [adminWorkspace, setAdminWorkspace] = useState<AdminWorkspace>('live');
  const [stagingDoc, setStagingDoc] = useState<StagingDocument | null>(null);
  const [stagingLock, setStagingLock] = useState<StagingLock | null>(null);
  const [backupDoc, setBackupDoc] = useState<BackupDocument | null>(null);
  const [stagingBaseRevision, setStagingBaseRevision] = useState<number | null>(null);
  const [stagingSaveNote, setStagingSaveNote] = useState('');
  const [stagingSaving, setStagingSaving] = useState(false);
  const [stagingConflict, setStagingConflict] = useState(false);
  const [stagingManagerOpen, setStagingManagerOpen] = useState(false);
  const [promoteStagingOpen, setPromoteStagingOpen] = useState(false);
  const [saveSlots, setSaveSlots] = useState<NetworkSaveSlot[]>([]);
  const [slotsPermissionError, setSlotsPermissionError] = useState(false);
  const [lockClockNow, setLockClockNow] = useState(() => Date.now());

  // Admin-only Aircraft Fleet Editor state (stored in fleetState/default)
  const [fleetDoc, setFleetDoc] = useState<FleetDocument | null>(null);
  const [fleetEditorOpen, setFleetEditorOpen] = useState(false);
  const [standsModalOpen, setStandsModalOpen] = useState(false);
  const [savedAirlines, setSavedAirlines] = useState<SavedAirlineEntry[]>(() => {
    try {
      const raw = localStorage.getItem(SAVED_AIRLINES_STORAGE_KEY);
      if (!raw) return [];
      return sanitizeSavedAirlinesList(JSON.parse(raw));
    } catch {
      return [];
    }
  });
  const [savedAirlinesPermissionError, setSavedAirlinesPermissionError] = useState(false);
  const [savedAirlinesRetryTick, setSavedAirlinesRetryTick] = useState(0);
  const [fleetDraft, setFleetDraft] = useState<FleetData>({ aircrafts: [] });
  const [fleetDraftFetchedAt, setFleetDraftFetchedAt] = useState<number | null>(null);
  const [fleetUndoStack, setFleetUndoStack] = useState<FleetData[]>([]);
  const [fleetRedoStack, setFleetRedoStack] = useState<FleetData[]>([]);
  const [fleetRemoteConflict, setFleetRemoteConflict] = useState(false);
  const [latestRemoteFleet, setLatestRemoteFleet] = useState<FleetDocument | null>(null);
  const [fleetPermissionError, setFleetPermissionError] = useState(false);
  const [fleetPublishing, setFleetPublishing] = useState(false);

  // Live Pilops fleet telemetry (strictly in-memory via DEAT Loader; powers parked aircraft map indicators & live fleet panel)
  const [fleetLiveStates, setFleetLiveStates] = useState<FleetAircraftLiveState[]>([]);
  const [fleetLoaderAircrafts, setFleetLoaderAircrafts] = useState<FleetAircraft[]>([]);
  const [fleetLiveRefreshedAt, setFleetLiveRefreshedAt] = useState<number | null>(null);
  const [loaderCanConnect, setLoaderCanConnect] = useState(false);
  const [loaderConnected, setLoaderConnected] = useState(false);
  const [loaderConnecting, setLoaderConnecting] = useState(false);
  const [brandIslandWidth, setBrandIslandWidth] = useState<number | null>(null);
  const lastAutoLiveFetchRef = useRef<number>(0);

  // Theme state
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(DARK_MODE_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  // First-time visitor Discord welcome modal state
  const [discordModalOpen, setDiscordModalOpen] = useState(false);

  // DEAT Loader install guide modal state
  const [loaderModalOpen, setLoaderModalOpen] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const pushToast = useCallback((tone: ToastMessage['tone'], text: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem(DARK_MODE_STORAGE_KEY, darkMode ? '1' : '0');
    } catch {
      // ignore
    }
  }, [darkMode]);

  // Show the "Join us on Discord" pop-up once for first-time visitors (skip on direct route links)
  useEffect(() => {
    if (parseRouteDeepLinkFromUrl()) return;
    let alreadySeen = false;
    try {
      alreadySeen = localStorage.getItem(DISCORD_WELCOME_SEEN_KEY) === '1';
    } catch {
      alreadySeen = false;
    }
    if (alreadySeen) return;

    const timer = window.setTimeout(() => {
      setDiscordModalOpen(true);
    }, 650);
    return () => window.clearTimeout(timer);
  }, []);

  // Silently fetch live Pilops aircraft positions from DEAT Loader (on deatonline.github.io)
  useEffect(() => {
    let cancelled = false;

    const pullLiveFleet = async (force: boolean) => {
      if (!isOnDeatLoaderOrigin()) return;
      lastAutoLiveFetchRef.current = Date.now();
      try {
        const res = await fetchDeatFleetFromLoader({ force, timeoutMs: 3500 });
        if (cancelled) return;
        if (res.installed) {
          setLoaderConnected(res.connected);
        }
        if (res.connected && res.inDeatAirline && !res.error) {
          setFleetLiveStates(res.liveStates);
          setFleetLoaderAircrafts(res.aircrafts);
          setFleetLiveRefreshedAt(res.fetchedAt ?? Date.now());
        }
      } catch {
        // Silent background fetch; ignore when extension is absent or offline
      }
    };

    const probeLoader = async () => {
      if (!isOnDeatLoaderOrigin()) return;
      const ping = await pingDeatLoader(1500);
      if (cancelled) return;
      if (ping.installed) {
        setLoaderCanConnect(ping.supportsConnect);
        setLoaderConnected(ping.connected);
      }
    };

    probeLoader();
    pullLiveFleet(false);

    const unsubscribe = onDeatLoaderStateChange((state) => {
      if (state.capabilities && typeof state.capabilities.connect === 'boolean') {
        setLoaderCanConnect(state.capabilities.connect);
      }
      setLoaderConnected(state.connected);
      if (state.connected) {
        pullLiveFleet(false);
      } else {
        setFleetLiveStates([]);
        setFleetLoaderAircrafts([]);
        setFleetLiveRefreshedAt(null);
      }
    });

    const handleWindowFocus = () => {
      if (Date.now() - lastAutoLiveFetchRef.current >= 60_000) {
        pullLiveFleet(false);
      }
    };
    window.addEventListener('focus', handleWindowFocus);

    return () => {
      cancelled = true;
      unsubscribe();
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, []);

  const handleConnectPilops = useCallback(async () => {
    if (loaderConnecting) return;
    setLoaderConnecting(true);
    try {
      const res = await connectPilopsViaLoader({ force: false, focus: false });
      if (res.ok && res.connected) {
        setLoaderConnected(true);
        pushToast(
          'success',
          res.alreadyConnected ? 'Already connected to Pilops.' : 'Connected to Pilops.',
        );
        const fleetRes = await fetchDeatFleetFromLoader({ force: true, timeoutMs: 4500 });
        if (fleetRes.connected && fleetRes.inDeatAirline && !fleetRes.error) {
          setFleetLiveStates(fleetRes.liveStates);
          setFleetLoaderAircrafts(fleetRes.aircrafts);
          setFleetLiveRefreshedAt(fleetRes.fetchedAt ?? Date.now());
          lastAutoLiveFetchRef.current = Date.now();
        }
      } else if (res.closed) {
        pushToast('info', 'Pilops tab was closed before signing in.');
      } else if (res.timedOut) {
        pushToast(
          'warning',
          'Timed out waiting for Pilops sign-in. You can finish signing in on the open tab.',
        );
      } else if (res.error) {
        pushToast('warning', res.error);
      }
    } finally {
      setLoaderConnecting(false);
    }
  }, [loaderConnecting, pushToast]);

  const handleFleetLiveStatesChange = useCallback(
    (states: FleetAircraftLiveState[], fetchedAt: number, roster?: FleetAircraft[]) => {
      setFleetLiveStates(states);
      if (roster && roster.length > 0) {
        setFleetLoaderAircrafts(roster);
      }
      setFleetLiveRefreshedAt(fetchedAt);
      lastAutoLiveFetchRef.current = Date.now();
    },
    [],
  );

  const handleCloseDiscordModal = useCallback(() => {
    setDiscordModalOpen(false);
    try {
      localStorage.setItem(DISCORD_WELCOME_SEEN_KEY, '1');
    } catch {
      // ignore storage errors
    }
  }, []);

  // Strict admin-only gate (requires Firebase admin login when Firebase is configured)
  const isAdminUnlocked = firebaseReady ? Boolean(currentUser) : true;
  const isStagingWorkspace = isAdminUnlocked && adminWorkspace === 'staging';

  // Active baseline dataset for the selected workspace (shared Staging when in Staging, else Live)
  const workspaceBaselineData = useMemo(
    () => (isStagingWorkspace && stagingDoc ? stagingDoc.data : networkData),
    [isStagingWorkspace, stagingDoc, networkData],
  );

  const isDirty = useMemo(
    () => !areNetworksEqual(draft, workspaceBaselineData),
    [draft, workspaceBaselineData],
  );

  const hasModalChanges = useMemo(
    () => !areNetworksEqual(draft, sandboxInitialized ? sandboxNetwork : workspaceBaselineData),
    [draft, sandboxInitialized, sandboxNetwork, workspaceBaselineData],
  );

  const fleetData = useMemo<FleetData>(
    () => fleetDoc?.data ?? { aircrafts: [] },
    [fleetDoc],
  );

  const fleetIsDirty = useMemo(
    () => !areFleetsEqual(fleetDraft, fleetData),
    [fleetDraft, fleetData],
  );

  const editorStateRef = useRef({
    editorOpen: false,
    isDirty: false,
    isStaging: false,
    sandboxMode: false,
    sandboxDirty: false,
    fleetEditorOpen: false,
    fleetIsDirty: false,
  });

  // Boot Firebase (preserving existing window.FIREBASE_CONFIG & networkState/default)
  useEffect(() => {
    const ready = initFirebaseClient();
    setFirebaseReady(ready);

    if (!ready) {
      const sample = loadPreviewNetwork();
      setNetworkData(sample);
      setDraft(cloneNetworkData(sample));
      try {
        const rawStaging = localStorage.getItem(PREVIEW_STAGING_STORAGE_KEY);
        if (rawStaging) {
          const parsed = JSON.parse(rawStaging) as StagingDocument;
          if (parsed && parsed.data) {
            setStagingDoc({
              ...parsed,
              data: sanitizeNetworkPayload(parsed.data),
            });
          }
        }
        const rawBackup = localStorage.getItem(PREVIEW_BACKUP_STORAGE_KEY);
        if (rawBackup) {
          const parsed = JSON.parse(rawBackup) as BackupDocument;
          if (parsed && parsed.data) {
            setBackupDoc({
              ...parsed,
              data: sanitizeNetworkPayload(parsed.data),
            });
          }
        }
        const rawSlots = localStorage.getItem(PREVIEW_SLOTS_STORAGE_KEY);
        if (rawSlots) {
          const parsed = JSON.parse(rawSlots);
          if (Array.isArray(parsed)) {
            setSaveSlots(
              parsed
                .filter((item): item is NetworkSaveSlot => Boolean(item && item.id && item.data))
                .map((item) => ({
                  ...item,
                  data: sanitizeNetworkPayload(item.data),
                })),
            );
          }
        }
        const rawFleet = localStorage.getItem(PREVIEW_FLEET_STORAGE_KEY);
        if (rawFleet) {
          const parsed = JSON.parse(rawFleet) as FleetDocument;
          if (parsed && parsed.data) {
            const sanitizedFleet = sanitizeFleetPayload(parsed.data);
            setFleetDoc({
              ...parsed,
              data: sanitizedFleet,
            });
            setFleetDraft(cloneFleetData(sanitizedFleet));
            setFleetDraftFetchedAt(parsed.pilopsFetchedAt ?? null);
          }
        }
      } catch {
        // ignore preview storage errors
      }
      setSyncState('preview');
      setSyncText('Local Preview');
      return;
    }

    setSyncState('saving');
    setSyncText('Connecting');

    const unsubAuth = subscribeAuth((user) => {
      setCurrentUser(user);
      if (!user) {
        setAdminWorkspace('live');
        setStagingDoc(null);
        setStagingLock(null);
        setBackupDoc(null);
        setSaveSlots([]);
        setSlotsPermissionError(false);
        setFleetDoc(null);
        setFleetDraft({ aircrafts: [] });
        setFleetDraftFetchedAt(null);
        setFleetUndoStack([]);
        setFleetRedoStack([]);
        setFleetEditorOpen(false);
        setFleetRemoteConflict(false);
        setLatestRemoteFleet(null);
        setFleetPermissionError(false);
        setStagingManagerOpen(false);
        setPromoteStagingOpen(false);
        setStagingConflict(false);
        setSandboxMode(false);
        setSandboxPendingOrigin(null);
        setSandboxSelection(null);
        setPublishSandboxOpen(false);
        setAdminOverlays({ ...DEFAULT_ADMIN_OVERLAYS });
      }
    });

    let active = true;
    fetchInitialNetworkState()
      .then((initial) => {
        if (!active) return;
        if (initial) {
          setNetworkData(initial);
          setDraft(cloneNetworkData(initial));
        }
        setSyncState('synced');
        setSyncText('Live');
      })
      .catch((err) => {
        if (!active) return;
        console.error('Initial Firestore load error:', err);
        setSyncState('error');
        setSyncText('Read Error');
      });

    const unsubData = subscribeNetworkState(
      (incoming) => {
        if (!active) return;
        setNetworkData(incoming);
        if (!editorStateRef.current.isStaging) {
          if (editorStateRef.current.editorOpen && editorStateRef.current.isDirty) {
            setLatestRemoteData(incoming);
            setRemoteConflict(true);
          } else {
            setDraft(cloneNetworkData(incoming));
            setUndoStack([]);
            setRedoStack([]);
            setRemoteConflict(false);
          }
        }
        setSyncState('synced');
        setSyncText('Live');
      },
      (code) => {
        if (!active) return;
        setSyncState('error');
        setSyncText(`Err ${code}`);
      },
    );

    return () => {
      active = false;
      unsubAuth();
      unsubData();
    };
  }, []);

  // Admin-only subscriptions to shared Staging, Soft Edit Lock, and Automatic Backup
  useEffect(() => {
    if (!firebaseReady || !currentUser) return;

    const unsubStaging = subscribeStagingState(
      (incoming) => {
        setStagingDoc(incoming);
        if (editorStateRef.current.isStaging) {
          if (!incoming) {
            setStagingBaseRevision(null);
            setStagingConflict(false);
            return;
          }
          const hasLocalWork =
            editorStateRef.current.sandboxDirty ||
            (editorStateRef.current.editorOpen && editorStateRef.current.isDirty);
          if (hasLocalWork) {
            setLatestRemoteData(incoming.data);
            setStagingConflict(true);
            if (editorStateRef.current.editorOpen) {
              setRemoteConflict(true);
            }
          } else {
            setSandboxNetwork(cloneNetworkData(incoming.data));
            setSandboxInitialized(true);
            setDraft(cloneNetworkData(incoming.data));
            setStagingBaseRevision(incoming.revision);
            setStagingConflict(false);
            setRemoteConflict(false);
          }
        }
      },
      (code) => {
        console.warn('Staging subscription warning:', code);
      },
    );

    const unsubLock = subscribeStagingLock((lock) => {
      setStagingLock(lock);
    });

    const unsubBackup = subscribeBackupState((backup) => {
      setBackupDoc(backup);
    });

    const unsubSlots = subscribeNetworkSlots(
      (items) => {
        setSaveSlots(items);
        setSlotsPermissionError(false);
      },
      (code) => {
        if (code.includes('PERMISSION')) {
          setSlotsPermissionError(true);
        }
      },
    );

    const unsubFleet = subscribeFleetState(
      (incoming) => {
        setFleetDoc(incoming);
        setFleetPermissionError(false);
        const incomingData = incoming?.data ?? { aircrafts: [] };
        if (editorStateRef.current.fleetEditorOpen && editorStateRef.current.fleetIsDirty) {
          setLatestRemoteFleet(incoming);
          setFleetRemoteConflict(true);
        } else {
          setFleetDraft(cloneFleetData(incomingData));
          setFleetDraftFetchedAt(incoming?.pilopsFetchedAt ?? null);
          setFleetUndoStack([]);
          setFleetRedoStack([]);
          setFleetRemoteConflict(false);
        }
      },
      (code) => {
        if (code.includes('PERMISSION')) {
          setFleetPermissionError(true);
        }
      },
    );

    return () => {
      unsubStaging();
      unsubLock();
      unsubBackup();
      unsubSlots();
      unsubFleet();
    };
  }, [firebaseReady, currentUser]);

  // Separate listener so retrying after a Firestore Rules update doesn't reset other subscriptions.
  useEffect(() => {
    if (!firebaseReady || !currentUser) {
      setSavedAirlinesPermissionError(false);
      return;
    }

    const unsubSavedAirlines = subscribeSavedAirlines(
      (items) => {
        setSavedAirlinesPermissionError(false);
        setSavedAirlines(items);
        try {
          localStorage.setItem(SAVED_AIRLINES_STORAGE_KEY, JSON.stringify(items));
        } catch {
          // ignore storage errors
        }
      },
      (code) => {
        if (code.includes('PERMISSION')) {
          setSavedAirlinesPermissionError(true);
        }
      },
    );

    return () => {
      unsubSavedAirlines();
    };
  }, [firebaseReady, currentUser, savedAirlinesRetryTick]);

  // Automatically re-check savedAirlines access when reopening the modal after a permission error.
  useEffect(() => {
    if (standsModalOpen && savedAirlinesPermissionError && firebaseReady && currentUser) {
      setSavedAirlinesRetryTick((prev) => prev + 1);
    }
    // Only trigger when opening the modal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [standsModalOpen]);

  // Soft edit lock expiration clock (updates every 15s while in Staging)
  useEffect(() => {
    if (!isStagingWorkspace) return;
    setLockClockNow(Date.now());
    const id = window.setInterval(() => setLockClockNow(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, [isStagingWorkspace]);

  const isStagingLockCurrentlyActive = isStagingLockActive(stagingLock, lockClockNow);
  const isStagingLockMine = Boolean(
    stagingLock && stagingLock.sessionId === tabSessionIdRef.current,
  );
  const stagingLockedByOtherEmail =
    isStagingWorkspace && isStagingLockCurrentlyActive && !isStagingLockMine
      ? stagingLock!.holderEmail
      : null;

  // Acquire & heartbeat soft edit lock while actively editing Staging
  const isActivelyEditingStaging =
    firebaseReady &&
    Boolean(currentUser) &&
    isStagingWorkspace &&
    Boolean(stagingDoc) &&
    (sandboxMode || editorOpen || pinPickerActive);

  useEffect(() => {
    if (!isActivelyEditingStaging || !currentUser) return;
    if (stagingLockedByOtherEmail) return;

    const sessionId = tabSessionIdRef.current;
    acquireStagingLock(currentUser, sessionId).catch(() => {
      // Ignore transient lock acquisition failures
    });

    const hbId = window.setInterval(() => {
      heartbeatStagingLock(currentUser, sessionId);
    }, 45_000);

    const handleUnload = () => {
      releaseStagingLock(sessionId);
    };
    window.addEventListener('pagehide', handleUnload);

    return () => {
      window.clearInterval(hbId);
      window.removeEventListener('pagehide', handleUnload);
      releaseStagingLock(sessionId);
    };
  }, [isActivelyEditingStaging, currentUser, stagingLockedByOtherEmail]);

  // Active working dataset for map & search (sandboxNetwork when in Edit Mode, else workspace baseline)
  const activeDataset = sandboxMode ? sandboxNetwork : workspaceBaselineData;

  // Merge live Pilops telemetry with roster assignments & type names for both map badges and left-side fleet panel
  const { liveFleetItems, parkedAircraftByAirport } = useMemo(() => {
    const rosterById = new Map<string, FleetAircraft>();
    const rosterByReg = new Map<string, FleetAircraft>();
    const loaderById = new Map<string, FleetAircraft>();
    const loaderByReg = new Map<string, FleetAircraft>();

    const registerInto = (
      list: FleetAircraft[] | undefined,
      idMap: Map<string, FleetAircraft>,
      regMap: Map<string, FleetAircraft>,
    ) => {
      if (!list) return;
      for (const ac of list) {
        if (ac.id && !ac.id.startsWith('manual-')) idMap.set(ac.id, ac);
        if (ac.registration) regMap.set(ac.registration.trim().toUpperCase(), ac);
      }
    };

    // Route group/type assignments come from Firebase roster / admin draft
    registerInto(fleetDoc?.data.aircrafts, rosterById, rosterByReg);
    registerInto(fleetDraft.aircrafts, rosterById, rosterByReg);
    // Fresh aircraftType & simbriefAirframe come from live Pilops loader data
    registerInto(fleetLoaderAircrafts, loaderById, loaderByReg);

    const allItems: LiveFleetListItem[] = [];
    const parkedMap = new Map<string, ParkedAircraftBadge[]>();

    for (const live of fleetLiveStates) {
      const loc = live.currentLocation?.trim().toUpperCase() || '';
      const status = (live.status || '').trim().toUpperCase();
      const isInUse = status === 'IN_USE' || status === 'IN_FLIGHT' || status === 'BOOKED';

      const regUpper = live.registration?.trim().toUpperCase() || '';
      const rosterMeta =
        (live.id ? rosterById.get(live.id) : undefined) ??
        (regUpper ? rosterByReg.get(regUpper) : undefined);
      const loaderMeta =
        (live.id ? loaderById.get(live.id) : undefined) ??
        (regUpper ? loaderByReg.get(regUpper) : undefined);

      const aircraftType = loaderMeta?.aircraftType || rosterMeta?.aircraftType || '';
      const simbriefAirframe = loaderMeta?.simbriefAirframe || rosterMeta?.simbriefAirframe || '';
      const shortName = getAircraftShortName(aircraftType, simbriefAirframe, live.registration);
      const color = resolveRouteColorForAircraft(
        {
          registration: live.registration,
          assignedRouteGroups: rosterMeta?.assignedRouteGroups ?? [],
          assignedRouteTypes: rosterMeta?.assignedRouteTypes ?? [],
        },
        activeDataset.routes,
        DEFAULT_ROUTE_COLOR,
      );

      const item: LiveFleetListItem = {
        id: live.id || live.registration,
        registration: live.registration,
        shortName,
        aircraftType,
        color,
        status,
        isInUse,
        currentLocation: loc,
        parked: live.parked,
        ...(live.activeRouteOrigin ? { activeRouteOrigin: live.activeRouteOrigin } : {}),
        ...(live.activeRouteDest ? { activeRouteDest: live.activeRouteDest } : {}),
        ...(live.activeCallsign ? { activeCallsign: live.activeCallsign } : {}),
        ...(live.activePilot ? { activePilot: live.activePilot } : {}),
      };
      allItems.push(item);

      if (loc && !isInUse) {
        const badge: ParkedAircraftBadge = {
          id: item.id,
          registration: item.registration,
          shortName: item.shortName,
          aircraftType: item.aircraftType,
          color: item.color,
        };
        const existing = parkedMap.get(loc);
        if (existing) existing.push(badge);
        else parkedMap.set(loc, [badge]);
      }
    }

    allItems.sort(
      (a, b) =>
        Number(b.isInUse) - Number(a.isInUse) ||
        a.shortName.localeCompare(b.shortName) ||
        a.registration.localeCompare(b.registration),
    );

    parkedMap.forEach((list) => {
      list.sort(
        (a, b) =>
          a.shortName.localeCompare(b.shortName) ||
          a.registration.localeCompare(b.registration),
      );
    });

    return { liveFleetItems: allItems, parkedAircraftByAirport: parkedMap };
  }, [
    fleetLiveStates,
    fleetLoaderAircrafts,
    fleetDoc?.data.aircrafts,
    fleetDraft.aircrafts,
    activeDataset.routes,
  ]);

  // Workspace Baseline vs. Edit Mode Diff & Add-Only Preview
  const sandboxDiff = useMemo(
    () =>
      sandboxInitialized
        ? computeNetworkDiff(workspaceBaselineData, sandboxNetwork)
        : computeNetworkDiff(workspaceBaselineData, workspaceBaselineData),
    [sandboxInitialized, workspaceBaselineData, sandboxNetwork],
  );

  // Live vs. Staging Overhaul Diff (used for Promote Staging -> Live modal)
  const stagingVsLiveDiff = useMemo(
    () =>
      stagingDoc
        ? computeNetworkDiff(networkData, stagingDoc.data)
        : computeNetworkDiff(networkData, networkData),
    [networkData, stagingDoc],
  );

  const addOnlyPreview = useMemo(
    () =>
      sandboxInitialized
        ? mergeNewItemsIntoLive(workspaceBaselineData, sandboxNetwork)
        : { merged: workspaceBaselineData, addedAirports: [], addedRoutes: [] },
    [sandboxInitialized, workspaceBaselineData, sandboxNetwork],
  );

  useEffect(() => {
    editorStateRef.current = {
      editorOpen: editorOpen || pinPickerActive,
      isDirty,
      isStaging: isStagingWorkspace,
      sandboxMode,
      sandboxDirty: sandboxMode && sandboxDiff.totalChanges > 0,
      fleetEditorOpen,
      fleetIsDirty,
    };
  }, [
    editorOpen,
    pinPickerActive,
    isDirty,
    isStagingWorkspace,
    sandboxMode,
    sandboxDiff.totalChanges,
    fleetEditorOpen,
    fleetIsDirty,
  ]);

  // Sandbox mutation helper with undo/redo stack
  const updateSandboxNetwork = useCallback(
    (updater: (prev: NetworkData) => NetworkData) => {
      setSandboxNetwork((prev) => {
        const next = updater(prev);
        setSandboxUndoStack((stack) => [...stack.slice(-29), cloneNetworkData(prev)]);
        setSandboxRedoStack([]);
        return next;
      });
    },
    [],
  );

  const handleSandboxUndo = useCallback(() => {
    setSandboxUndoStack((stack) => {
      if (!stack.length) return stack;
      const previous = stack[stack.length - 1];
      setSandboxNetwork((curr) => {
        setSandboxRedoStack((r) => [...r, cloneNetworkData(curr)]);
        return previous;
      });
      setSandboxSelection(null);
      return stack.slice(0, -1);
    });
  }, []);

  const handleSandboxRedo = useCallback(() => {
    setSandboxRedoStack((stack) => {
      if (!stack.length) return stack;
      const next = stack[stack.length - 1];
      setSandboxNetwork((curr) => {
        setSandboxUndoStack((u) => [...u, cloneNetworkData(curr)]);
        return next;
      });
      setSandboxSelection(null);
      return stack.slice(0, -1);
    });
  }, []);

  // Global keyboard shortcuts (Escape + Sandbox Undo/Redo)
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT');

      if (e.key === 'Escape') {
        if (
          editorOpen ||
          fleetEditorOpen ||
          standsModalOpen ||
          authOpen ||
          publishSandboxOpen ||
          stagingManagerOpen ||
          promoteStagingOpen ||
          pendingImport ||
          changelogOpen ||
          loaderModalOpen
        ) {
          return;
        }
        if (pinPickerActive) {
          setPinPickerActive(false);
          setEditorOpen(true);
          return;
        }
        if (sandboxPendingOrigin) {
          setSandboxPendingOrigin(null);
          return;
        }
        if (sandboxSelection) {
          setSandboxSelection(null);
          return;
        }
        if (selectedAirportIcao || selectedRouteKey) {
          setSelectedAirportIcao(null);
          setSelectedRouteKey(null);
          setSelectedRouteObj(null);
          setSelectedRouteReversed(false);
        }
        return;
      }

      if (
        sandboxMode &&
        !editorOpen &&
        !fleetEditorOpen &&
        !standsModalOpen &&
        !authOpen &&
        !publishSandboxOpen &&
        !stagingManagerOpen &&
        !promoteStagingOpen &&
        !pendingImport &&
        !changelogOpen &&
        !loaderModalOpen &&
        !inInput
      ) {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault();
          if (e.shiftKey) handleSandboxRedo();
          else handleSandboxUndo();
        } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
          e.preventDefault();
          handleSandboxRedo();
        } else if (!e.metaKey && !e.ctrlKey && !e.altKey) {
          const lower = e.key.toLowerCase();
          if (lower === 'd') {
            setSandboxTool('draw');
            setSandboxPendingOrigin(null);
          } else if (lower === 'e') {
            setSandboxTool('select');
            setSandboxPendingOrigin(null);
          } else if (lower === 'a') {
            setSandboxTool('add-airport');
            setSandboxPendingOrigin(null);
            setSandboxSelection(null);
          } else if (lower === 'x') {
            setSandboxTool('erase');
            setSandboxPendingOrigin(null);
            setSandboxSelection(null);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [
    editorOpen,
    fleetEditorOpen,
    standsModalOpen,
    authOpen,
    publishSandboxOpen,
    stagingManagerOpen,
    promoteStagingOpen,
    pendingImport,
    changelogOpen,
    loaderModalOpen,
    pinPickerActive,
    sandboxMode,
    sandboxPendingOrigin,
    sandboxSelection,
    selectedAirportIcao,
    selectedRouteKey,
    handleSandboxUndo,
    handleSandboxRedo,
  ]);

  // Derived lists from activeDataset
  const activeAirportsAll = useMemo(
    () => activeDataset.airports.filter((a) => a.active !== false),
    [activeDataset.airports],
  );

  const hubs = useMemo(
    () => activeAirportsAll.filter((a) => a.isHub),
    [activeAirportsAll],
  );

  const allRouteTypes = useMemo(
    () =>
      [...new Set(activeDataset.routes.map((r) => r.type.trim()).filter(Boolean))].sort(),
    [activeDataset.routes],
  );

  const allAircraftTypes = useMemo(
    () =>
      [...new Set(activeDataset.routes.flatMap((r) => r.aircraftTypes).filter(Boolean))].sort(),
    [activeDataset.routes],
  );

  useEffect(() => {
    const available = new Set(allAircraftTypes);
    let changed = false;
    const next = new Set<string>();
    filters.aircraftTypes.forEach((ac) => {
      if (available.has(ac)) next.add(ac);
      else changed = true;
    });
    if (changed) {
      setFilters((prev) => ({ ...prev, aircraftTypes: next }));
    }
  }, [allAircraftTypes, filters.aircraftTypes]);

  // Filter helper applied cleanly to activeDataset (and matching filters on Live Overlay)
  const { filteredRoutes, visibleAirports, airportByIcao } = useMemo(() => {
    const includeAll = Boolean(isAdminUnlocked && adminOverlays.showAllAirports);
    const hideUnused = Boolean(isAdminUnlocked && adminOverlays.hideUnusedAirports);
    const baseAirports = includeAll ? activeDataset.airports : activeAirportsAll;
    const map = new Map(baseAirports.map((a) => [a.icao, a]));
    const hasAcFilter = filters.aircraftTypes.size > 0;

    const matchedRoutes: IndexedRouteItem[] = [];
    activeDataset.routes.forEach((r, sourceIndex) => {
      if (!includeAll && r.active === false) return;
      const o = map.get(r.origin);
      const d = map.get(r.dest);
      if (!o || !d) return;
      if (filters.hub !== 'ALL' && r.origin !== filters.hub && r.dest !== filters.hub) return;
      if (
        filters.continent !== 'ALL' &&
        o.continent !== filters.continent &&
        d.continent !== filters.continent
      ) {
        return;
      }
      if (filters.type !== 'ALL' && r.type !== filters.type) return;
      if (hasAcFilter && !r.aircraftTypes.some((ac) => filters.aircraftTypes.has(ac))) return;
      matchedRoutes.push({ route: r, sourceIndex });
    });

    const visIcaos = new Set<string>();
    const noFiltersActive =
      filters.hub === 'ALL' &&
      filters.continent === 'ALL' &&
      filters.type === 'ALL' &&
      !hasAcFilter;

    if (hideUnused) {
      matchedRoutes.forEach(({ route }) => {
        visIcaos.add(route.origin);
        visIcaos.add(route.dest);
      });
      if (sandboxMode && sandboxPendingOrigin && map.has(sandboxPendingOrigin)) {
        visIcaos.add(sandboxPendingOrigin);
      }
    } else if (includeAll || noFiltersActive) {
      baseAirports.forEach((a) => {
        if (filters.continent === 'ALL' || a.continent === filters.continent) {
          visIcaos.add(a.icao);
        }
      });
      matchedRoutes.forEach(({ route }) => {
        visIcaos.add(route.origin);
        visIcaos.add(route.dest);
      });
    } else {
      if (filters.hub !== 'ALL' && map.has(filters.hub)) visIcaos.add(filters.hub);
      matchedRoutes.forEach(({ route }) => {
        visIcaos.add(route.origin);
        visIcaos.add(route.dest);
      });
      if (filters.continent !== 'ALL' && matchedRoutes.length === 0) {
        baseAirports
          .filter((a) => a.continent === filters.continent)
          .forEach((a) => visIcaos.add(a.icao));
      }
    }

    return {
      filteredRoutes: matchedRoutes,
      visibleAirports: baseAirports.filter((a) => visIcaos.has(a.icao)),
      airportByIcao: map,
    };
  }, [
    isAdminUnlocked,
    adminOverlays.showAllAirports,
    adminOverlays.hideUnusedAirports,
    sandboxMode,
    sandboxPendingOrigin,
    activeDataset,
    activeAirportsAll,
    filters,
  ]);

  // Smoothly center & frame the map whenever the user applies or clears filters
  const filterSignature = useMemo(() => {
    const sortedAc = [...filters.aircraftTypes].sort().join(',');
    return `${filters.hub}|${filters.continent}|${filters.type}|${sortedAc}`;
  }, [filters]);

  const prevFilterSignatureRef = useRef<string | null>(null);

  useEffect(() => {
    if (prevFilterSignatureRef.current === null) {
      prevFilterSignatureRef.current = filterSignature;
      return;
    }
    if (prevFilterSignatureRef.current === filterSignature) {
      return;
    }
    prevFilterSignatureRef.current = filterSignature;

    const hasActiveFilter =
      filters.hub !== 'ALL' ||
      filters.continent !== 'ALL' ||
      filters.type !== 'ALL' ||
      filters.aircraftTypes.size > 0;

    if (!hasActiveFilter) {
      mapRef.current?.resetZoom();
      return;
    }

    const matchedIcaos = new Set<string>();
    if (filters.hub !== 'ALL' && airportByIcao.has(filters.hub)) {
      matchedIcaos.add(filters.hub);
    }
    filteredRoutes.forEach(({ route }) => {
      matchedIcaos.add(route.origin);
      matchedIcaos.add(route.dest);
    });

    let targetAirports: Airport[] = [];
    if (matchedIcaos.size > 0) {
      targetAirports = [...matchedIcaos]
        .map((code) => airportByIcao.get(code))
        .filter((ap): ap is Airport => Boolean(ap));
    } else if (filters.continent !== 'ALL') {
      targetAirports = visibleAirports.filter((a) => a.continent === filters.continent);
    } else {
      targetAirports = visibleAirports;
    }

    if (targetAirports.length > 0) {
      const leftInset =
        isAdminUnlocked && sandboxMode ? (editMenuCollapsed ? 68 : 288) : 0;
      mapRef.current?.fitAirports(targetAirports, { leftInset });
    }
  }, [
    filterSignature,
    filters,
    filteredRoutes,
    airportByIcao,
    visibleAirports,
    isAdminUnlocked,
    sandboxMode,
    editMenuCollapsed,
  ]);

  // Apply URL route deep-link once network data has loaded (?route=EDDF-KJFK or ?orig=EDDF&dest=KJFK)
  const deepLinkAppliedRef = useRef(false);
  const deepLinkRafRef = useRef<{ r1: number | null; r2: number | null }>({
    r1: null,
    r2: null,
  });
  useEffect(() => {
    if (deepLinkAppliedRef.current) return;
    const target = parseRouteDeepLinkFromUrl();
    if (!target) {
      deepLinkAppliedRef.current = true;
      return;
    }
    if (networkData.airports.length === 0 || networkData.routes.length === 0) return;

    const activeApMap = new Map(
      networkData.airports
        .filter((a) => a.active !== false)
        .map((a) => [a.icao.toUpperCase(), a]),
    );

    const indexedActiveRoutes = networkData.routes
      .map((route, sourceIndex) => ({ route, sourceIndex }))
      .filter(
        ({ route }) =>
          route.active !== false &&
          activeApMap.has(route.origin.toUpperCase()) &&
          activeApMap.has(route.dest.toUpperCase()),
      );

    const matchesExtras = (r: RouteSector) => {
      if (target.type && r.type.trim().toLowerCase() !== target.type.toLowerCase()) {
        return false;
      }
      if (
        target.aircraft &&
        !r.aircraftTypes.some((ac) => ac.trim().toLowerCase() === target.aircraft!.toLowerCase())
      ) {
        return false;
      }
      if (
        target.registration &&
        !(r.registrations ?? []).some(
          (reg) => reg.trim().toUpperCase() === target.registration!.toUpperCase(),
        )
      ) {
        return false;
      }
      return true;
    };

    const exactCandidates = indexedActiveRoutes.filter(
      ({ route }) =>
        route.origin.toUpperCase() === target.origin &&
        route.dest.toUpperCase() === target.dest,
    );
    const reverseCandidates = indexedActiveRoutes.filter(
      ({ route }) =>
        route.origin.toUpperCase() === target.dest &&
        route.dest.toUpperCase() === target.origin,
    );

    const match =
      exactCandidates.find(({ route }) => matchesExtras(route)) ??
      reverseCandidates.find(({ route }) => matchesExtras(route)) ??
      exactCandidates[0] ??
      reverseCandidates[0];

    deepLinkAppliedRef.current = true;
    if (!match) return;

    const src = activeApMap.get(match.route.origin.toUpperCase());
    const dst = activeApMap.get(match.route.dest.toUpperCase());
    if (!src || !dst) return;

    const shouldReverse =
      match.route.origin.toUpperCase() !== target.origin ||
      match.route.dest.toUpperCase() !== target.dest;

    setSelectedAirportIcao(null);
    setSelectedRouteKey(`${match.route.origin}->${match.route.dest}#${match.sourceIndex}`);
    setSelectedRouteObj(match.route);
    setSelectedRouteReversed(shouldReverse);

    deepLinkRafRef.current.r1 = window.requestAnimationFrame(() => {
      deepLinkRafRef.current.r2 = window.requestAnimationFrame(() => {
        const leftInset = window.innerWidth >= 640 ? 344 : 0;
        mapRef.current?.fitAirports([src, dst], { leftInset });
      });
    });
  }, [networkData]);

  useEffect(() => {
    return () => {
      if (deepLinkRafRef.current.r1 !== null) {
        window.cancelAnimationFrame(deepLinkRafRef.current.r1);
      }
      if (deepLinkRafRef.current.r2 !== null) {
        window.cancelAnimationFrame(deepLinkRafRef.current.r2);
      }
    };
  }, []);

  // Live baseline overlay routes (respects Hub/Continent filters so comparison stays focused)
  const { liveOverlayRoutes, liveAirportByIcao } = useMemo(() => {
    const liveActive = adminOverlays.showAllAirports
      ? networkData.airports
      : networkData.airports.filter((a) => a.active !== false);
    const map = new Map(liveActive.map((a) => [a.icao, a]));
    const filtered = networkData.routes.filter((r) => {
      if (!adminOverlays.showAllAirports && r.active === false) return false;
      const o = map.get(r.origin);
      const d = map.get(r.dest);
      if (!o || !d) return false;
      if (filters.hub !== 'ALL' && r.origin !== filters.hub && r.dest !== filters.hub) return false;
      if (
        filters.continent !== 'ALL' &&
        o.continent !== filters.continent &&
        d.continent !== filters.continent
      ) {
        return false;
      }
      return true;
    });
    return { liveOverlayRoutes: filtered, liveAirportByIcao: map };
  }, [networkData, adminOverlays.showAllAirports, filters.hub, filters.continent]);

  // Route count overlays (per airport, active routes only so toggling status updates live deltas)
  const liveAirportCounts = useMemo(
    () => computeRouteCountMap(networkData.routes.filter((r) => r.active !== false)),
    [networkData.routes],
  );
  const activeAirportCounts = useMemo(
    () =>
      computeRouteCountMap(
        filteredRoutes.filter((item) => item.route.active !== false).map((item) => item.route),
      ),
    [filteredRoutes],
  );
  const fullSandboxCounts = useMemo(
    () => computeRouteCountMap(sandboxNetwork.routes.filter((r) => r.active !== false)),
    [sandboxNetwork.routes],
  );

  const selectedAirport = useMemo(
    () =>
      selectedAirportIcao
        ? workspaceBaselineData.airports.find((a) => a.icao === selectedAirportIcao) || null
        : null,
    [workspaceBaselineData.airports, selectedAirportIcao],
  );

  const pendingOriginAirport = useMemo(
    () =>
      sandboxPendingOrigin
        ? sandboxNetwork.airports.find((a) => a.icao === sandboxPendingOrigin) || null
        : null,
    [sandboxNetwork.airports, sandboxPendingOrigin],
  );

  // Handlers
  const clearInspector = useCallback(() => {
    setSelectedAirportIcao(null);
    setSelectedRouteKey(null);
    setSelectedRouteObj(null);
    setSelectedRouteReversed(false);
  }, []);

  const handleToggleOverlay = useCallback((key: keyof AdminOverlayState) => {
    setAdminOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const handleExitEditMode = useCallback(() => {
    setSandboxMode(false);
    setSandboxPendingOrigin(null);
    setSandboxSelection(null);
    setEditMenuCollapsed(false);
    setChangelogOpen(false);
    setSandboxTool('draw');
    setSandboxColor(DEFAULT_ROUTE_COLOR);
    setSandboxDefaultAircraft('A320neo');
    setSandboxDefaultRouteType('Proposed');
    setSandboxDefaultRouteGroup('');
    setSandboxDefaultCargoHopping(false);
    setSandboxPinOrigin(false);
    setSandboxChainLegs(false);
    setAdminOverlays({ ...DEFAULT_ADMIN_OVERLAYS });
    setFilters({
      hub: 'ALL',
      continent: 'ALL',
      type: 'ALL',
      aircraftTypes: new Set(),
    });
  }, []);

  const handleChangeWorkspace = useCallback(
    (nextWorkspace: AdminWorkspace) => {
      if (!isAdminUnlocked) return;
      if (nextWorkspace === adminWorkspace) {
        if (nextWorkspace === 'staging' && !stagingDoc) {
          setStagingManagerOpen(true);
        }
        return;
      }

      clearInspector();
      setSandboxPendingOrigin(null);
      setSandboxSelection(null);
      setPublishSandboxOpen(false);
      setStagingConflict(false);
      setRemoteConflict(false);
      setSandboxMode(false);
      setSandboxUndoStack([]);
      setSandboxRedoStack([]);
      setUndoStack([]);
      setRedoStack([]);

      if (nextWorkspace === 'staging') {
        setAdminWorkspace('staging');
        if (stagingDoc) {
          setSandboxNetwork(cloneNetworkData(stagingDoc.data));
          setSandboxInitialized(true);
          setDraft(cloneNetworkData(stagingDoc.data));
          setStagingBaseRevision(stagingDoc.revision);
          pushToast('info', `Switched to shared Staging Overhaul (rev #${stagingDoc.revision}).`);
        } else {
          setSandboxNetwork(cloneNetworkData(networkData));
          setSandboxInitialized(false);
          setDraft(cloneNetworkData(networkData));
          setStagingBaseRevision(null);
          setStagingManagerOpen(true);
        }
      } else {
        if (firebaseReady) {
          releaseStagingLock(tabSessionIdRef.current);
        }
        setAdminWorkspace('live');
        setSandboxNetwork(cloneNetworkData(networkData));
        setSandboxInitialized(false);
        setDraft(cloneNetworkData(networkData));
        setStagingBaseRevision(null);
        pushToast('info', 'Switched back to Live Network.');
      }
    },
    [isAdminUnlocked, adminWorkspace, stagingDoc, networkData, firebaseReady, clearInspector, pushToast],
  );

  const handleToggleSandbox = () => {
    if (!isAdminUnlocked) return;
    if (!sandboxMode) {
      if (isStagingWorkspace && !stagingDoc) {
        setStagingManagerOpen(true);
        return;
      }
      if (!sandboxInitialized) {
        setSandboxNetwork(cloneNetworkData(workspaceBaselineData));
        setSandboxInitialized(true);
        setSandboxUndoStack([]);
        setSandboxRedoStack([]);
      }
      if (isStagingWorkspace && stagingDoc) {
        setStagingBaseRevision(stagingDoc.revision);
      }
      setAdminOverlays({ ...DEFAULT_ADMIN_OVERLAYS });
      setSandboxTool('draw');
      setSandboxPendingOrigin(null);
      setSandboxSelection(null);
      clearInspector();
      setSandboxMode(true);
    } else {
      handleExitEditMode();
    }
  };

  const handleSelectAirportOnMap = useCallback(
    (airport: Airport) => {
      if (sandboxMode) {
        if (sandboxTool === 'erase') {
          const connectedCount = sandboxNetwork.routes.filter(
            (r) => r.origin === airport.icao || r.dest === airport.icao,
          ).length;
          updateSandboxNetwork((prev) => ({
            airports: prev.airports.filter((a) => a.icao !== airport.icao),
            routes: prev.routes.filter((r) => r.origin !== airport.icao && r.dest !== airport.icao),
          }));
          setSandboxSelection(null);
          setSandboxPendingOrigin(null);
          pushToast(
            'info',
            `Removed ${formatCityName(airport.city)} (${airport.icao})${
              connectedCount ? ` and ${connectedCount} route(s)` : ''
            } locally. Press Ctrl+Z to undo.`,
          );
          return;
        }

        if (sandboxTool === 'select') {
          setSandboxSelection({ kind: 'airport', icao: airport.icao });
          return;
        }

        if (sandboxTool === 'draw') {
          if (!sandboxPendingOrigin) {
            setSandboxPendingOrigin(airport.icao);
            return;
          }
          if (sandboxPendingOrigin === airport.icao) {
            setSandboxPendingOrigin(null);
            return;
          }

          const origin = sandboxPendingOrigin;
          const dest = airport.icao;
          const color = isValidHexColor(sandboxColor) ? sandboxColor : DEFAULT_ROUTE_COLOR;
          const aircraftList = parseAircraftList(sandboxDefaultAircraft);
          const cleanType = sandboxDefaultRouteType.trim() || 'Proposed';
          const cleanGroup = sandboxDefaultRouteGroup.trim().slice(0, 48);

          const candidate: RouteSector = {
            origin,
            dest,
            aircraftTypes: aircraftList.length ? aircraftList : ['A320neo'],
            registrations: [],
            type: cleanType,
            ...(cleanGroup ? { routeGroup: cleanGroup } : {}),
            remarks: '',
            color,
            active: true,
            cargoHopping: sandboxDefaultCargoHopping,
          };
          const resolved = resolveFleetForRoute(candidate, fleetData.aircrafts);
          const outbound: RouteSector =
            resolved.source !== 'legacy'
              ? {
                  ...candidate,
                  aircraftTypes: resolved.aircraftTypes,
                  registrations: resolved.registrations,
                }
              : candidate;

          updateSandboxNetwork((prev) => ({
            ...prev,
            routes: [...prev.routes, outbound],
          }));

          if (sandboxChainLegs) {
            setSandboxPendingOrigin(dest);
          } else if (!sandboxPinOrigin) {
            setSandboxPendingOrigin(null);
          }

          pushToast(
            'success',
            resolved.source !== 'legacy'
              ? `Added local route ${origin} → ${dest} (Fleet Auto: ${resolved.matchedAircraft.length} aircraft).`
              : `Added local route ${origin} → ${dest}.`,
          );
          return;
        }
        return;
      }

      setSelectedAirportIcao(airport.icao);
      setSelectedRouteKey(null);
      setSelectedRouteObj(null);
      setSelectedRouteReversed(false);
    },
    [
      sandboxMode,
      sandboxTool,
      sandboxNetwork.routes,
      sandboxPendingOrigin,
      sandboxColor,
      sandboxDefaultAircraft,
      sandboxDefaultRouteType,
      sandboxDefaultRouteGroup,
      sandboxDefaultCargoHopping,
      sandboxPinOrigin,
      sandboxChainLegs,
      fleetData.aircrafts,
      updateSandboxNetwork,
      pushToast,
    ],
  );

  const handleSelectRouteOnMap = useCallback(
    (route: RouteSector, sourceIndex: number, routeKey: string) => {
      if (sandboxMode) {
        if (sandboxTool === 'erase') {
          updateSandboxNetwork((prev) => ({
            ...prev,
            routes: prev.routes.filter((_, idx) => idx !== sourceIndex),
          }));
          setSandboxSelection(null);
          pushToast('info', `Removed ${route.origin} → ${route.dest} locally. Ctrl+Z to undo.`);
          return;
        }

        setSandboxPendingOrigin(null);
        setSandboxSelection({ kind: 'route', routeIndex: sourceIndex });
        return;
      }

      setSelectedAirportIcao(null);
      setSelectedRouteKey(routeKey);
      setSelectedRouteObj(route);
      setSelectedRouteReversed(false);
    },
    [sandboxMode, sandboxTool, updateSandboxNetwork, pushToast],
  );

  const handleBackgroundClick = useCallback(() => {
    if (sandboxMode) {
      if (sandboxPendingOrigin) setSandboxPendingOrigin(null);
      if (sandboxSelection) setSandboxSelection(null);
      return;
    }
    clearInspector();
  }, [sandboxMode, sandboxPendingOrigin, sandboxSelection, clearInspector]);

  const handleJumpToAirport = useCallback(
    (airport: Airport) => {
      mapRef.current?.flyToAirport(airport);
      if (sandboxMode) {
        setSandboxSelection({ kind: 'airport', icao: airport.icao });
      } else {
        setSelectedAirportIcao(airport.icao);
        setSelectedRouteKey(null);
        setSelectedRouteObj(null);
        setSelectedRouteReversed(false);
      }
    },
    [sandboxMode],
  );

  // Sandbox Item Panel Save/Delete handlers
  const handleSaveSandboxAirport = (airport: Airport, previousIcao?: string) => {
    updateSandboxNetwork((prev) => {
      const nextAirports = [...prev.airports];
      let nextRoutes = [...prev.routes];

      if (previousIcao && previousIcao !== airport.icao) {
        const oldIdx = nextAirports.findIndex((a) => a.icao === previousIcao);
        if (oldIdx >= 0) nextAirports.splice(oldIdx, 1);
        nextRoutes = nextRoutes.map((r) => ({
          ...r,
          origin: r.origin === previousIcao ? airport.icao : r.origin,
          dest: r.dest === previousIcao ? airport.icao : r.dest,
        }));
      }

      const existingIdx = nextAirports.findIndex((a) => a.icao === airport.icao);
      if (existingIdx >= 0) {
        nextAirports[existingIdx] = airport;
      } else {
        nextAirports.push(airport);
      }
      return { airports: nextAirports, routes: nextRoutes };
    });

    setSandboxSelection({ kind: 'airport', icao: airport.icao });
    if (sandboxTool === 'add-airport') {
      setSandboxTool('draw');
    }
    pushToast(
      'success',
      previousIcao
        ? `Updated ${formatCityName(airport.city)} (${airport.icao}) in Edit Mode.`
        : `Added ${formatCityName(airport.city)} (${airport.icao}) to Edit Mode.`,
    );
  };

  const handleDeleteSandboxAirport = (icao: string) => {
    updateSandboxNetwork((prev) => ({
      airports: prev.airports.filter((a) => a.icao !== icao),
      routes: prev.routes.filter((r) => r.origin !== icao && r.dest !== icao),
    }));
    setSandboxSelection(null);
    pushToast('info', `Removed ${icao} from Edit Mode. Press Ctrl+Z to undo.`);
  };

  const handleSaveSandboxRoute = (route: RouteSector, routeIndex: number) => {
    updateSandboxNetwork((prev) => {
      const nextRoutes = [...prev.routes];
      if (routeIndex >= 0 && routeIndex < nextRoutes.length) {
        nextRoutes[routeIndex] = route;
      }
      return { ...prev, routes: nextRoutes };
    });
    pushToast('success', `Updated local route ${route.origin} → ${route.dest}.`);
  };

  const handleDeleteSandboxRoute = (routeIndex: number) => {
    const target = sandboxNetwork.routes[routeIndex];
    updateSandboxNetwork((prev) => ({
      ...prev,
      routes: prev.routes.filter((_, idx) => idx !== routeIndex),
    }));
    setSandboxSelection(null);
    if (target) {
      pushToast('info', `Deleted ${target.origin} → ${target.dest} locally.`);
    }
  };

  const handleResetSandboxToLive = () => {
    updateSandboxNetwork(() => cloneNetworkData(workspaceBaselineData));
    setSandboxSelection(null);
    setSandboxPendingOrigin(null);
    setStagingConflict(false);
    if (isStagingWorkspace && stagingDoc) {
      setStagingBaseRevision(stagingDoc.revision);
      pushToast('info', `Reverted unsaved edits to shared Staging (rev #${stagingDoc.revision}).`);
    } else {
      pushToast('info', 'Reset Edit Mode workspace to live database.');
    }
  };

  const handleClearSandboxRoutes = () => {
    updateSandboxNetwork((prev) => ({ ...prev, routes: [] }));
    setSandboxSelection(null);
    setSandboxPendingOrigin(null);
    pushToast('info', 'Cleared all routes in Edit Mode. Press Ctrl+Z to undo.');
  };

  const handleSandboxExport = () => {
    const payload = {
      editMode: true,
      exportedAt: new Date().toISOString(),
      defaultColor: sandboxColor,
      airports: sandboxNetwork.airports,
      routes: sandboxNetwork.routes,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'deat-edit-mode-network.json';
    a.click();
    URL.revokeObjectURL(url);
    pushToast('info', 'Exported Edit Mode JSON.');
  };

  const handleSandboxImport = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);

      // Support both full network JSON ({ airports, routes } or { payload: ... }) and legacy routes-only JSON
      const sourceObj =
        parsed && typeof parsed === 'object' && 'payload' in parsed && parsed.payload
          ? parsed.payload
          : parsed;

      const hasAirports = sourceObj && Array.isArray(sourceObj.airports);
      const rawRoutes = Array.isArray(sourceObj)
        ? sourceObj
        : sourceObj && Array.isArray(sourceObj.routes)
          ? sourceObj.routes
          : null;

      if (!hasAirports && !rawRoutes) {
        throw new Error("Imported JSON must contain 'routes' and/or 'airports' arrays.");
      }

      // Sanitize against combined airport list (file airports + current Edit Mode airports) so routes resolve cleanly
      const combinedAirports = hasAirports
        ? [...sandboxNetwork.airports, ...sourceObj.airports]
        : sandboxNetwork.airports;
      const sanitizedCombined = sanitizeNetworkPayload({
        airports: combinedAirports,
        routes: rawRoutes || [],
      });
      const sanitizedFileAirports = hasAirports
        ? sanitizeNetworkPayload({ airports: sourceObj.airports, routes: [] }).airports
        : null;

      setPendingImport({
        fileName: file.name,
        airports: sanitizedFileAirports,
        routes: sanitizedCombined.routes,
        defaultColor:
          sourceObj && isValidHexColor(sourceObj.defaultColor)
            ? sourceObj.defaultColor
            : undefined,
      });
    } catch (err: unknown) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to parse imported JSON file.',
      );
    }
  };

  const handleConfirmImport = (strategy: ImportStrategy) => {
    if (!pendingImport) return;
    if (pendingImport.defaultColor) {
      setSandboxColor(pendingImport.defaultColor);
    }

    if (strategy === 'keep-and-merge') {
      const { merged, addedAirports, addedRoutes } = mergeImportedIntoWorkspace(
        sandboxNetwork,
        pendingImport.airports,
        pendingImport.routes,
      );
      updateSandboxNetwork(() => merged);
      pushToast(
        'success',
        `Imported +${addedRoutes} route(s)${
          addedAirports ? ` and +${addedAirports} airport(s)` : ''
        } while keeping existing routes.`,
      );
    } else {
      // Option B: Replace old routes (and airports if included in file)
      const replacementAirports = pendingImport.airports
        ? pendingImport.airports
        : sandboxNetwork.airports;
      const sanitized = sanitizeNetworkPayload({
        airports: replacementAirports,
        routes: pendingImport.routes,
      });
      updateSandboxNetwork(() => sanitized);
      pushToast(
        'success',
        `Replaced old routes with ${sanitized.routes.length} imported route(s).`,
      );
    }

    setPendingImport(null);
    setSandboxPendingOrigin(null);
    setSandboxSelection(null);
  };

  const handlePublishSandbox = async (strategy: PublishStrategy) => {
    setPublishing(true);
    try {
      const rawTarget =
        strategy === 'add-new-only'
          ? mergeNewItemsIntoLive(networkData, sandboxNetwork).merged
          : cloneNetworkData(sandboxNetwork);
      const targetPayload = applyFleetAssignmentsToNetwork(rawTarget, fleetData.aircrafts).network;

      if (firebaseReady) {
        setSyncState('saving');
        setSyncText('Publishing');
        await publishNetworkState(targetPayload, currentUser);
        const published = cloneNetworkData(targetPayload);
        setNetworkData(published);
        setDraft(cloneNetworkData(published));
        setSandboxNetwork(cloneNetworkData(published));
        setUndoStack([]);
        setRedoStack([]);
        setSandboxUndoStack([]);
        setSandboxRedoStack([]);
        setRemoteConflict(false);
        setSyncState('synced');
        setSyncText('Live');
        setPublishSandboxOpen(false);
        pushToast(
          'success',
          strategy === 'add-new-only'
            ? 'Added new Edit Mode routes/airports to live map (existing routes kept).'
            : 'Published Edit Mode state and updated live map.',
        );
      } else {
        const cleaned = cloneNetworkData(targetPayload);
        setNetworkData(cleaned);
        setDraft(cloneNetworkData(cleaned));
        setSandboxNetwork(cloneNetworkData(cleaned));
        setSandboxUndoStack([]);
        setSandboxRedoStack([]);
        try {
          localStorage.setItem(PREVIEW_STORAGE_KEY, JSON.stringify(cleaned));
        } catch {
          // ignore
        }
        setPublishSandboxOpen(false);
        pushToast(
          'success',
          strategy === 'add-new-only'
            ? 'Added new routes/airports to local preview (existing routes kept).'
            : 'Applied Edit Mode state to local preview.',
        );
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to publish Edit Mode changes.';
      if (firebaseReady) {
        setSyncState('error');
        setSyncText('Publish Err');
      }
      pushToast('error', msg);
    } finally {
      setPublishing(false);
    }
  };

  const handleInitializeStaging = async (mode: StagingInitMode, note: string) => {
    setStagingSaving(true);
    try {
      const seedData: NetworkData =
        mode === 'clone-live'
          ? cloneNetworkData(networkData)
          : mode === 'airports-only'
            ? { airports: cloneNetworkData(networkData).airports, routes: [] }
            : { airports: [], routes: [] };

      const defaultNote =
        mode === 'clone-live'
          ? 'Cloned Live network into Staging'
          : mode === 'airports-only'
            ? 'Copied Live airports (cleared routes for overhaul)'
            : 'Started blank Staging workspace';

      let created: StagingDocument;
      if (firebaseReady) {
        created = await initializeStagingState(seedData, currentUser, note.trim() || defaultNote);
      } else {
        const nowIso = new Date().toISOString();
        const email = currentUser?.email || 'Local Admin';
        const cleanNote = note.trim() || defaultNote;
        created = {
          data: seedData,
          revision: 1,
          updatedAt: nowIso,
          updatedBy: 'local',
          updatedByEmail: email,
          note: cleanNote,
          history: [
            {
              revision: 1,
              savedAt: nowIso,
              savedByEmail: email,
              note: cleanNote,
              airportCount: seedData.airports.length,
              routeCount: seedData.routes.length,
            },
          ],
        };
        try {
          localStorage.setItem(PREVIEW_STAGING_STORAGE_KEY, JSON.stringify(created));
        } catch {
          // ignore
        }
      }

      setStagingDoc(created);
      setAdminWorkspace('staging');
      setSandboxNetwork(cloneNetworkData(created.data));
      setSandboxInitialized(true);
      setDraft(cloneNetworkData(created.data));
      setStagingBaseRevision(created.revision);
      setSandboxUndoStack([]);
      setSandboxRedoStack([]);
      setUndoStack([]);
      setRedoStack([]);
      setStagingConflict(false);
      setRemoteConflict(false);
      setStagingManagerOpen(false);
      pushToast(
        'success',
        `Staging workspace ready (${created.data.airports.length} airports, ${created.data.routes.length} routes). Live map is untouched.`,
      );
    } catch (err: unknown) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to initialize Staging workspace.',
      );
    } finally {
      setStagingSaving(false);
    }
  };

  const handleSaveToStaging = async (
    targetData: NetworkData,
    options?: { forceOverwrite?: boolean; closeEditor?: boolean },
  ) => {
    setStagingSaving(true);
    setPublishing(true);
    try {
      const cleaned = applyFleetAssignmentsToNetwork(
        sanitizeNetworkPayload(targetData),
        fleetData.aircrafts,
      ).network;
      let saved: StagingDocument;

      if (firebaseReady) {
        saved = await saveStagingState(cleaned, currentUser, {
          expectedRevision: stagingBaseRevision ?? stagingDoc?.revision ?? null,
          note: stagingSaveNote,
          forceOverwrite: options?.forceOverwrite,
        });
      } else {
        const nowIso = new Date().toISOString();
        const email = currentUser?.email || 'Local Admin';
        const nextRev = (stagingDoc?.revision ?? 0) + 1;
        const cleanNote = stagingSaveNote.trim() || 'Saved staging changes';
        const entry = {
          revision: nextRev,
          savedAt: nowIso,
          savedByEmail: email,
          note: cleanNote,
          airportCount: cleaned.airports.length,
          routeCount: cleaned.routes.length,
        };
        saved = {
          data: cleaned,
          revision: nextRev,
          updatedAt: nowIso,
          updatedBy: 'local',
          updatedByEmail: email,
          note: cleanNote,
          history: [entry, ...(stagingDoc?.history ?? [])].slice(0, 15),
        };
        try {
          localStorage.setItem(PREVIEW_STAGING_STORAGE_KEY, JSON.stringify(saved));
        } catch {
          // ignore
        }
      }

      setStagingDoc(saved);
      setStagingBaseRevision(saved.revision);
      setSandboxNetwork(cloneNetworkData(saved.data));
      setSandboxInitialized(true);
      setDraft(cloneNetworkData(saved.data));
      setSandboxUndoStack([]);
      setSandboxRedoStack([]);
      setUndoStack([]);
      setRedoStack([]);
      setStagingSaveNote('');
      setStagingConflict(false);
      setRemoteConflict(false);
      if (options?.closeEditor) {
        setEditorOpen(false);
      }
      pushToast('success', `Saved to shared Staging (rev #${saved.revision}). Live map untouched.`);
    } catch (err: unknown) {
      if (err instanceof StagingRevisionConflictError) {
        setStagingConflict(true);
        if (editorOpen) setRemoteConflict(true);
        pushToast('warning', err.message);
      } else {
        pushToast(
          'error',
          err instanceof Error ? err.message : 'Failed to save changes to Staging.',
        );
      }
    } finally {
      setStagingSaving(false);
      setPublishing(false);
    }
  };

  const handleReloadLatestStaging = useCallback(() => {
    if (!stagingDoc) return;
    setSandboxNetwork(cloneNetworkData(stagingDoc.data));
    setDraft(cloneNetworkData(stagingDoc.data));
    setStagingBaseRevision(stagingDoc.revision);
    setSandboxUndoStack([]);
    setSandboxRedoStack([]);
    setUndoStack([]);
    setRedoStack([]);
    setStagingConflict(false);
    setRemoteConflict(false);
    pushToast('info', `Reloaded latest shared Staging (rev #${stagingDoc.revision}).`);
  }, [stagingDoc, pushToast]);

  const handleTakeOverStagingLock = useCallback(async () => {
    if (!firebaseReady || !currentUser) return;
    try {
      const acquired = await acquireStagingLock(currentUser, tabSessionIdRef.current);
      if (acquired) {
        setStagingLock(acquired);
        pushToast('info', 'Edit lock transferred to your session.');
      }
    } catch (err: unknown) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Unable to acquire Staging edit lock.',
      );
    }
  }, [firebaseReady, currentUser, pushToast]);

  const handleDeleteStaging = async () => {
    setStagingSaving(true);
    try {
      if (firebaseReady) {
        await deleteStagingState(currentUser);
        await releaseStagingLock(tabSessionIdRef.current);
      } else {
        try {
          localStorage.removeItem(PREVIEW_STAGING_STORAGE_KEY);
        } catch {
          // ignore
        }
      }
      setStagingDoc(null);
      setAdminWorkspace('live');
      setSandboxMode(false);
      setSandboxInitialized(false);
      setSandboxNetwork(cloneNetworkData(networkData));
      setDraft(cloneNetworkData(networkData));
      setStagingBaseRevision(null);
      setStagingConflict(false);
      setStagingManagerOpen(false);
      pushToast('info', 'Deleted Staging workspace. Returned to Live Network.');
    } catch (err: unknown) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to delete Staging.');
    } finally {
      setStagingSaving(false);
    }
  };

  const handlePromoteStagingToLive = async () => {
    if (!stagingDoc) return;
    setPublishing(true);
    try {
      const targetPayload = applyFleetAssignmentsToNetwork(
        cloneNetworkData(stagingDoc.data),
        fleetData.aircrafts,
      ).network;
      if (firebaseReady) {
        setSyncState('saving');
        setSyncText('Promoting');
        await promoteStagingToLive(targetPayload, networkData, currentUser);
        await releaseStagingLock(tabSessionIdRef.current);
        setSyncState('synced');
        setSyncText('Live');
      } else {
        const nowIso = new Date().toISOString();
        const backup: BackupDocument = {
          data: cloneNetworkData(networkData),
          updatedAt: nowIso,
          updatedBy: 'local',
          updatedByEmail: 'Local Admin',
          reason: 'Automatic backup before Staging Overhaul cutover',
        };
        setBackupDoc(backup);
        try {
          localStorage.setItem(PREVIEW_BACKUP_STORAGE_KEY, JSON.stringify(backup));
          localStorage.setItem(PREVIEW_STORAGE_KEY, JSON.stringify(targetPayload));
        } catch {
          // ignore
        }
      }

      setNetworkData(targetPayload);
      setAdminWorkspace('live');
      setSandboxMode(false);
      setSandboxNetwork(cloneNetworkData(targetPayload));
      setDraft(cloneNetworkData(targetPayload));
      setSandboxUndoStack([]);
      setSandboxRedoStack([]);
      setUndoStack([]);
      setRedoStack([]);
      setPromoteStagingOpen(false);
      setStagingManagerOpen(false);
      pushToast(
        'success',
        'Staging Overhaul promoted to Live! Previous Live network was automatically backed up.',
      );
    } catch (err: unknown) {
      if (firebaseReady) {
        setSyncState('error');
        setSyncText('Publish Err');
      }
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to promote Staging to Live.',
      );
    } finally {
      setPublishing(false);
    }
  };

  const handleRestoreLiveFromBackup = async () => {
    if (!backupDoc) return;
    setStagingSaving(true);
    try {
      const restored = cloneNetworkData(backupDoc.data);
      if (firebaseReady) {
        setSyncState('saving');
        setSyncText('Restoring');
        await restoreLiveFromBackup(restored, currentUser);
        setSyncState('synced');
        setSyncText('Live');
      } else {
        try {
          localStorage.setItem(PREVIEW_STORAGE_KEY, JSON.stringify(restored));
        } catch {
          // ignore
        }
      }
      setNetworkData(restored);
      if (!isStagingWorkspace) {
        setSandboxNetwork(cloneNetworkData(restored));
        setDraft(cloneNetworkData(restored));
      }
      setStagingManagerOpen(false);
      pushToast(
        'success',
        `Restored Live network from backup (${restored.airports.length} airports, ${restored.routes.length} routes).`,
      );
    } catch (err: unknown) {
      if (firebaseReady) {
        setSyncState('error');
        setSyncText('Restore Err');
      }
      pushToast('error', err instanceof Error ? err.message : 'Failed to restore Live backup.');
    } finally {
      setStagingSaving(false);
    }
  };

  const persistPreviewSlots = (nextSlots: NetworkSaveSlot[]) => {
    try {
      localStorage.setItem(PREVIEW_SLOTS_STORAGE_KEY, JSON.stringify(nextSlots));
    } catch {
      // ignore storage errors
    }
  };

  const handleSaveSlot = async (params: {
    name: string;
    note: string;
    source: 'staging' | 'live';
  }) => {
    const cleanName = params.name.trim();
    if (!cleanName) return;

    const effectiveSource = params.source === 'staging' && stagingDoc ? 'staging' : 'live';
    const sourceData =
      effectiveSource === 'staging' && stagingDoc
        ? cloneNetworkData(stagingDoc.data)
        : cloneNetworkData(networkData);

    setStagingSaving(true);
    try {
      if (firebaseReady) {
        await saveNetworkSlot(
          {
            name: cleanName,
            note: params.note.trim(),
            source: effectiveSource,
            data: sourceData,
          },
          currentUser,
        );
        setSlotsPermissionError(false);
      } else {
        const nowIso = new Date().toISOString();
        const created: NetworkSaveSlot = {
          id: `slot-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
          name: cleanName,
          note: params.note.trim(),
          source: effectiveSource,
          data: sourceData,
          updatedAt: nowIso,
          updatedBy: 'local',
          updatedByEmail: currentUser?.email || 'Local Admin',
        };
        setSaveSlots((prev) => {
          const next = [created, ...prev];
          persistPreviewSlots(next);
          return next;
        });
      }
      pushToast(
        'success',
        `Saved slot "${cleanName}" (${sourceData.airports.length} airports, ${sourceData.routes.length} routes).`,
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save network slot.';
      if (msg.toLowerCase().includes('permission')) {
        setSlotsPermissionError(true);
      }
      pushToast('error', msg);
    } finally {
      setStagingSaving(false);
    }
  };

  const handleOverwriteSlot = async (slot: NetworkSaveSlot) => {
    if (!stagingDoc) return;
    setStagingSaving(true);
    try {
      const updatedData = cloneNetworkData(stagingDoc.data);
      if (firebaseReady) {
        await saveNetworkSlot(
          {
            id: slot.id,
            name: slot.name,
            note: slot.note,
            source: 'staging',
            data: updatedData,
          },
          currentUser,
        );
        setSlotsPermissionError(false);
      } else {
        const nowIso = new Date().toISOString();
        const email = currentUser?.email || 'Local Admin';
        setSaveSlots((prev) => {
          const next = prev
            .map((item) =>
              item.id === slot.id
                ? {
                    ...item,
                    source: 'staging' as const,
                    data: updatedData,
                    updatedAt: nowIso,
                    updatedBy: 'local',
                    updatedByEmail: email,
                  }
                : item,
            )
            .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
          persistPreviewSlots(next);
          return next;
        });
      }
      pushToast(
        'success',
        `Updated slot "${slot.name}" with current Staging (${updatedData.airports.length} airports, ${updatedData.routes.length} routes).`,
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update save slot.';
      if (msg.toLowerCase().includes('permission')) {
        setSlotsPermissionError(true);
      }
      pushToast('error', msg);
    } finally {
      setStagingSaving(false);
    }
  };

  const handleRenameSlot = async (slot: NetworkSaveSlot, nextName: string) => {
    const clean = nextName.trim();
    if (!clean) return;
    setStagingSaving(true);
    try {
      if (firebaseReady) {
        await renameNetworkSlot(slot, clean, currentUser);
        setSlotsPermissionError(false);
      } else {
        const nowIso = new Date().toISOString();
        setSaveSlots((prev) => {
          const next = prev.map((item) =>
            item.id === slot.id ? { ...item, name: clean, updatedAt: nowIso } : item,
          );
          persistPreviewSlots(next);
          return next;
        });
      }
      pushToast('success', `Renamed save slot to "${clean}".`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to rename save slot.';
      if (msg.toLowerCase().includes('permission')) {
        setSlotsPermissionError(true);
      }
      pushToast('error', msg);
    } finally {
      setStagingSaving(false);
    }
  };

  const handleDeleteSlot = async (slot: NetworkSaveSlot) => {
    setStagingSaving(true);
    try {
      if (firebaseReady) {
        await deleteNetworkSlot(slot.id, currentUser);
      } else {
        setSaveSlots((prev) => {
          const next = prev.filter((item) => item.id !== slot.id);
          persistPreviewSlots(next);
          return next;
        });
      }
      pushToast('info', `Deleted save slot "${slot.name}".`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to delete save slot.';
      if (msg.toLowerCase().includes('permission')) {
        setSlotsPermissionError(true);
      }
      pushToast('error', msg);
    } finally {
      setStagingSaving(false);
    }
  };

  const handleLoadSlotIntoStaging = async (slot: NetworkSaveSlot) => {
    setStagingSaving(true);
    try {
      const cleaned = sanitizeNetworkPayload(slot.data);
      const loadNote = `Loaded save slot "${slot.name}"`;
      let nextDoc: StagingDocument;

      if (firebaseReady) {
        if (stagingDoc) {
          nextDoc = await saveStagingState(cleaned, currentUser, {
            expectedRevision: null,
            forceOverwrite: true,
            note: loadNote,
          });
        } else {
          nextDoc = await initializeStagingState(cleaned, currentUser, loadNote);
        }
      } else {
        const nowIso = new Date().toISOString();
        const email = currentUser?.email || 'Local Admin';
        const nextRev = (stagingDoc?.revision ?? 0) + 1;
        const entry = {
          revision: nextRev,
          savedAt: nowIso,
          savedByEmail: email,
          note: loadNote,
          airportCount: cleaned.airports.length,
          routeCount: cleaned.routes.length,
        };
        nextDoc = {
          data: cleaned,
          revision: nextRev,
          updatedAt: nowIso,
          updatedBy: 'local',
          updatedByEmail: email,
          note: loadNote,
          history: [entry, ...(stagingDoc?.history ?? [])].slice(0, 15),
        };
        try {
          localStorage.setItem(PREVIEW_STAGING_STORAGE_KEY, JSON.stringify(nextDoc));
        } catch {
          // ignore
        }
      }

      setStagingDoc(nextDoc);
      setAdminWorkspace('staging');
      setSandboxNetwork(cloneNetworkData(nextDoc.data));
      setSandboxInitialized(true);
      setDraft(cloneNetworkData(nextDoc.data));
      setStagingBaseRevision(nextDoc.revision);
      setSandboxUndoStack([]);
      setSandboxRedoStack([]);
      setUndoStack([]);
      setRedoStack([]);
      setStagingConflict(false);
      setRemoteConflict(false);
      setStagingManagerOpen(false);
      pushToast(
        'success',
        `Loaded "${slot.name}" into Staging (rev #${nextDoc.revision}). Live map is untouched.`,
      );
    } catch (err: unknown) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to load save slot into Staging.',
      );
    } finally {
      setStagingSaving(false);
    }
  };

  const handleOpenSandboxInEditor = () => {
    setDraft(cloneNetworkData(sandboxNetwork));
    setUndoStack([]);
    setRedoStack([]);
    setPublishSandboxOpen(false);
    setSandboxPendingOrigin(null);
    setEditorOpen(true);
  };

  const handleOpenNetworkEditor = () => {
    if (!isAdminUnlocked) {
      setAuthOpen(true);
      return;
    }
    if (isStagingWorkspace && !stagingDoc) {
      setStagingManagerOpen(true);
      return;
    }
    const source = sandboxInitialized ? sandboxNetwork : workspaceBaselineData;
    setDraft(cloneNetworkData(source));
    setUndoStack([]);
    setRedoStack([]);
    setPublishSandboxOpen(false);
    setSandboxPendingOrigin(null);
    setEditorOpen(true);
  };

  const handleOpenAircraftEditor = () => {
    if (!isAdminUnlocked) {
      setAuthOpen(true);
      return;
    }
    if (!fleetIsDirty) {
      setFleetDraft(cloneFleetData(fleetData));
      setFleetDraftFetchedAt(fleetDoc?.pilopsFetchedAt ?? null);
      setFleetUndoStack([]);
      setFleetRedoStack([]);
      setFleetRemoteConflict(false);
    }
    setFleetEditorOpen(true);
  };

  const handleOpenAirlineStands = () => {
    if (!isAdminUnlocked) {
      setAuthOpen(true);
      return;
    }
    setStandsModalOpen(true);
  };

  const persistLocalSavedAirlines = useCallback((items: SavedAirlineEntry[]) => {
    try {
      localStorage.setItem(SAVED_AIRLINES_STORAGE_KEY, JSON.stringify(items));
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleSaveAirline = useCallback(
    async (entry: Omit<SavedAirlineEntry, 'addedByEmail'>) => {
      const companyId = entry.companyId.trim();
      if (!companyId) return;

      // Optimistically update local state & fallback storage immediately
      setSavedAirlines((prev) => {
        const prevItem = prev.find((item) => item.companyId === companyId);
        const merged = sanitizeSavedAirlinesList([
          {
            ...entry,
            companyId,
            companyName: entry.companyName ?? prevItem?.companyName,
            companyIcao: entry.companyIcao ?? prevItem?.companyIcao,
            addedByEmail: currentUser?.email ?? prevItem?.addedByEmail,
          },
          ...prev.filter((item) => item.companyId !== companyId),
        ]);
        persistLocalSavedAirlines(merged);
        return merged;
      });

      if (!firebaseReady || !currentUser) return;
      try {
        const updated = await upsertSavedAirline(entry, currentUser);
        setSavedAirlinesPermissionError(false);
        setSavedAirlines(updated);
        persistLocalSavedAirlines(updated);
      } catch (err: unknown) {
        console.error('Firestore savedAirlines write error:', err);
        const code =
          typeof err === 'object' && err && 'code' in err
            ? String((err as { code: unknown }).code).toUpperCase()
            : '';
        if (code.includes('PERMISSION')) {
          setSavedAirlinesPermissionError(true);
        }
      }
    },
    [firebaseReady, currentUser, persistLocalSavedAirlines],
  );

  const handleRemoveSavedAirline = useCallback(
    async (companyId: string) => {
      setSavedAirlines((prev) => {
        const next = prev.filter((item) => item.companyId !== companyId);
        persistLocalSavedAirlines(next);
        return next;
      });

      if (!firebaseReady || !currentUser) return;
      try {
        const updated = await removeSavedAirline(companyId, currentUser);
        setSavedAirlinesPermissionError(false);
        setSavedAirlines(updated);
        persistLocalSavedAirlines(updated);
      } catch (err: unknown) {
        console.error('Firestore savedAirlines remove error:', err);
        const code =
          typeof err === 'object' && err && 'code' in err
            ? String((err as { code: unknown }).code).toUpperCase()
            : '';
        if (code.includes('PERMISSION')) {
          setSavedAirlinesPermissionError(true);
        } else {
          pushToast('warning', 'Could not remove saved airline from Firebase.');
        }
      }
    },
    [firebaseReady, currentUser, persistLocalSavedAirlines, pushToast],
  );

  const handleUpdateFleetDraft = useCallback(
    (updater: (prev: FleetData) => FleetData, fetchedAt?: number | null) => {
      setFleetDraft((prev) => {
        const next = updater(prev);
        setFleetUndoStack((stack) => [...stack.slice(-29), cloneFleetData(prev)]);
        setFleetRedoStack([]);
        return next;
      });
      if (fetchedAt !== undefined) {
        setFleetDraftFetchedAt(fetchedAt);
      }
    },
    [],
  );

  const handleFleetUndo = useCallback(() => {
    setFleetUndoStack((stack) => {
      if (!stack.length) return stack;
      const previous = stack[stack.length - 1];
      setFleetDraft((curr) => {
        setFleetRedoStack((r) => [...r, cloneFleetData(curr)]);
        return previous;
      });
      return stack.slice(0, -1);
    });
  }, []);

  const handleFleetRedo = useCallback(() => {
    setFleetRedoStack((stack) => {
      if (!stack.length) return stack;
      const next = stack[stack.length - 1];
      setFleetDraft((curr) => {
        setFleetUndoStack((u) => [...u, cloneFleetData(curr)]);
        return next;
      });
      return stack.slice(0, -1);
    });
  }, []);

  const handleDiscardFleetDraft = useCallback(() => {
    setFleetDraft(cloneFleetData(fleetData));
    setFleetDraftFetchedAt(fleetDoc?.pilopsFetchedAt ?? null);
    setFleetUndoStack([]);
    setFleetRedoStack([]);
    setFleetRemoteConflict(false);
    pushToast('info', 'Reverted fleet draft to published aircraft list.');
  }, [fleetData, fleetDoc, pushToast]);

  const handleReloadRemoteFleet = useCallback(() => {
    const src = latestRemoteFleet ?? fleetDoc;
    setFleetDraft(cloneFleetData(src?.data ?? { aircrafts: [] }));
    setFleetDraftFetchedAt(src?.pilopsFetchedAt ?? null);
    setFleetUndoStack([]);
    setFleetRedoStack([]);
    setFleetRemoteConflict(false);
    pushToast('info', 'Loaded latest fleet from Firebase.');
  }, [latestRemoteFleet, fleetDoc, pushToast]);

  const handlePublishFleet = async (syncRoutes: boolean) => {
    setFleetPublishing(true);
    try {
      const cleaned = sanitizeFleetPayload(fleetDraft);
      let savedFleetData = cleaned;

      if (firebaseReady) {
        const saved = await publishFleetState(cleaned, currentUser, fleetDraftFetchedAt);
        savedFleetData = saved.data;
        setFleetDoc(saved);
        setFleetDraft(cloneFleetData(saved.data));
        setFleetDraftFetchedAt(saved.pilopsFetchedAt);
        setFleetUndoStack([]);
        setFleetRedoStack([]);
        setFleetRemoteConflict(false);
        setFleetPermissionError(false);
      } else {
        const saved: FleetDocument = {
          data: cleaned,
          updatedAt: new Date().toISOString(),
          updatedBy: 'local',
          updatedByEmail: currentUser?.email || 'Local Admin',
          pilopsFetchedAt: fleetDraftFetchedAt,
        };
        setFleetDoc(saved);
        setFleetDraft(cloneFleetData(cleaned));
        setFleetUndoStack([]);
        setFleetRedoStack([]);
        setFleetRemoteConflict(false);
        try {
          localStorage.setItem(PREVIEW_FLEET_STORAGE_KEY, JSON.stringify(saved));
        } catch {
          // ignore
        }
      }

      if (syncRoutes) {
        const syncPreview = applyFleetAssignmentsToNetwork(
          workspaceBaselineData,
          savedFleetData.aircrafts,
        );

        if (syncPreview.changedRoutesCount > 0) {
          if (isStagingWorkspace && stagingDoc) {
            const syncNote = 'Synced fleet assignments from Aircraft Editor';
            if (firebaseReady) {
              const savedStaging = await saveStagingState(syncPreview.network, currentUser, {
                expectedRevision: stagingDoc.revision,
                note: syncNote,
                forceOverwrite: true,
              });
              setStagingDoc(savedStaging);
              setStagingBaseRevision(savedStaging.revision);
              setSandboxNetwork(cloneNetworkData(savedStaging.data));
              setDraft(cloneNetworkData(savedStaging.data));
            } else {
              const nowIso = new Date().toISOString();
              const email = currentUser?.email || 'Local Admin';
              const nextRev = stagingDoc.revision + 1;
              const nextStaging: StagingDocument = {
                data: syncPreview.network,
                revision: nextRev,
                updatedAt: nowIso,
                updatedBy: 'local',
                updatedByEmail: email,
                note: syncNote,
                history: [
                  {
                    revision: nextRev,
                    savedAt: nowIso,
                    savedByEmail: email,
                    note: syncNote,
                    airportCount: syncPreview.network.airports.length,
                    routeCount: syncPreview.network.routes.length,
                  },
                  ...(stagingDoc.history ?? []),
                ].slice(0, 15),
              };
              setStagingDoc(nextStaging);
              setStagingBaseRevision(nextStaging.revision);
              setSandboxNetwork(cloneNetworkData(nextStaging.data));
              setDraft(cloneNetworkData(nextStaging.data));
              try {
                localStorage.setItem(PREVIEW_STAGING_STORAGE_KEY, JSON.stringify(nextStaging));
              } catch {
                // ignore
              }
            }
            pushToast(
              'success',
              `Published ${savedFleetData.aircrafts.length} aircraft and synced ${syncPreview.changedRoutesCount} Staging route(s) (${syncPreview.legacyCount} legacy untouched).`,
            );
          } else {
            if (firebaseReady) {
              setSyncState('saving');
              setSyncText('Syncing');
              await publishNetworkState(syncPreview.network, currentUser);
              setSyncState('synced');
              setSyncText('Live');
            } else {
              try {
                localStorage.setItem(PREVIEW_STORAGE_KEY, JSON.stringify(syncPreview.network));
              } catch {
                // ignore
              }
            }
            const published = cloneNetworkData(syncPreview.network);
            setNetworkData(published);
            setDraft(cloneNetworkData(published));
            setSandboxNetwork(cloneNetworkData(published));
            pushToast(
              'success',
              `Published ${savedFleetData.aircrafts.length} aircraft and synced ${syncPreview.changedRoutesCount} Live route(s) for DEAT Loader (${syncPreview.legacyCount} legacy untouched).`,
            );
          }
        } else {
          pushToast(
            'success',
            `Published ${savedFleetData.aircrafts.length} aircraft (${syncPreview.fleetManagedCount} matched route(s) already up to date).`,
          );
        }
      } else {
        pushToast(
          'success',
          firebaseReady
            ? `Published ${savedFleetData.aircrafts.length} aircraft to Firebase (fleetState/default).`
            : `Saved ${savedFleetData.aircrafts.length} aircraft to local preview.`,
        );
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to publish fleet changes.';
      if (msg.toLowerCase().includes('permission')) {
        setFleetPermissionError(true);
      }
      pushToast('error', msg);
    } finally {
      setFleetPublishing(false);
    }
  };

  // Admin Login handler (opens Auth modal directly from TopBar)
  const handleOpenAdminLogin = () => {
    setAuthOpen(true);
  };

  const handleAdminSignIn = async (email: string, password: string) => {
    await signInAdmin(email, password);
    setAuthOpen(false);
    setDraft(cloneNetworkData(networkData));
    setUndoStack([]);
    setRedoStack([]);
    pushToast('success', 'Signed in to DEAT Admin. Edit Mode & Staging are now unlocked.');
  };

  const handleAdminSignOut = async () => {
    if (firebaseReady) {
      await releaseStagingLock(tabSessionIdRef.current);
    }
    await signOutAdmin();
    setAdminWorkspace('live');
    setStagingDoc(null);
    setStagingLock(null);
    setBackupDoc(null);
    setSaveSlots([]);
    setSlotsPermissionError(false);
    setFleetDoc(null);
    setFleetDraft({ aircrafts: [] });
    setFleetDraftFetchedAt(null);
    setFleetUndoStack([]);
    setFleetRedoStack([]);
    setFleetEditorOpen(false);
    setStandsModalOpen(false);
    setSavedAirlinesPermissionError(false);
    setFleetRemoteConflict(false);
    setLatestRemoteFleet(null);
    setFleetPermissionError(false);
    setStagingManagerOpen(false);
    setPromoteStagingOpen(false);
    setEditorOpen(false);
    setSandboxMode(false);
    setSandboxSelection(null);
    setPublishSandboxOpen(false);
    setAdminOverlays({ ...DEFAULT_ADMIN_OVERLAYS });
    pushToast('info', 'Signed out of admin session.');
  };

  const handleUpdateDraft = useCallback(
    (updater: (prev: NetworkData) => NetworkData) => {
      setDraft((prev) => {
        const next = updater(prev);
        setUndoStack((stack) => [...stack.slice(-29), cloneNetworkData(prev)]);
        setRedoStack([]);
        return next;
      });
    },
    [],
  );

  const handleUndo = useCallback(() => {
    setUndoStack((stack) => {
      if (!stack.length) return stack;
      const previous = stack[stack.length - 1];
      setDraft((curr) => {
        setRedoStack((r) => [...r, cloneNetworkData(curr)]);
        return previous;
      });
      return stack.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((stack) => {
      if (!stack.length) return stack;
      const next = stack[stack.length - 1];
      setDraft((curr) => {
        setUndoStack((u) => [...u, cloneNetworkData(curr)]);
        return next;
      });
      return stack.slice(0, -1);
    });
  }, []);

  const handleDiscardDraft = useCallback(() => {
    setDraft(cloneNetworkData(workspaceBaselineData));
    setUndoStack([]);
    setRedoStack([]);
    setRemoteConflict(false);
    pushToast(
      'info',
      isStagingWorkspace ? 'Reverted draft to shared Staging.' : 'Reverted draft to published network.',
    );
  }, [workspaceBaselineData, isStagingWorkspace, pushToast]);

  const handleReloadRemote = useCallback(() => {
    if (isStagingWorkspace && stagingDoc) {
      handleReloadLatestStaging();
      return;
    }
    const src = latestRemoteData || networkData;
    setDraft(cloneNetworkData(src));
    setUndoStack([]);
    setRedoStack([]);
    setRemoteConflict(false);
    pushToast('info', 'Loaded latest remote network from Firebase.');
  }, [isStagingWorkspace, stagingDoc, handleReloadLatestStaging, latestRemoteData, networkData, pushToast]);

  const handleCloseEditor = useCallback(() => {
    if (hasModalChanges) {
      const cleaned = cloneNetworkData(draft);
      updateSandboxNetwork(() => cleaned);
      pushToast(
        'info',
        isStagingWorkspace
          ? 'Kept Network Editor changes on the Staging Edit map (not saved yet).'
          : 'Kept Network Editor changes on the Edit Mode map.',
      );
    }
    setEditorOpen(false);
  }, [hasModalChanges, draft, updateSandboxNetwork, isStagingWorkspace, pushToast]);

  const handlePublishEditor = async () => {
    if (isStagingWorkspace) {
      await handleSaveToStaging(draft, { closeEditor: true });
      return;
    }

    setPublishing(true);
    try {
      const targetPayload = applyFleetAssignmentsToNetwork(draft, fleetData.aircrafts).network;
      if (firebaseReady) {
        setSyncState('saving');
        setSyncText('Publishing');
        await publishNetworkState(targetPayload, currentUser);
        const published = cloneNetworkData(targetPayload);
        setNetworkData(published);
        setDraft(cloneNetworkData(published));
        setSandboxNetwork(cloneNetworkData(published));
        setUndoStack([]);
        setRedoStack([]);
        setSandboxUndoStack([]);
        setSandboxRedoStack([]);
        setRemoteConflict(false);
        setSyncState('synced');
        setSyncText('Live');
        setEditorOpen(false);
        pushToast('success', 'Network changes published to Firebase.');
      } else {
        const cleaned = cloneNetworkData(targetPayload);
        setNetworkData(cleaned);
        setDraft(cloneNetworkData(cleaned));
        setSandboxNetwork(cloneNetworkData(cleaned));
        setUndoStack([]);
        setRedoStack([]);
        setSandboxUndoStack([]);
        setSandboxRedoStack([]);
        try {
          localStorage.setItem(PREVIEW_STORAGE_KEY, JSON.stringify(cleaned));
        } catch {
          // ignore
        }
        setEditorOpen(false);
        pushToast('success', 'Changes applied to local preview network.');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to publish network changes.';
      if (firebaseReady) {
        setSyncState('error');
        setSyncText('Publish Err');
      }
      pushToast('error', msg);
    } finally {
      setPublishing(false);
    }
  };

  const effectiveSyncState: SyncState = isStagingWorkspace
    ? stagingSaving
      ? 'saving'
      : 'synced'
    : sandboxMode
      ? 'local'
      : syncState;
  const effectiveSyncText = isStagingWorkspace
    ? stagingSaving
      ? 'Saving Staging'
      : sandboxMode
        ? 'Staging Edit'
        : 'Staging Preview'
    : sandboxMode
      ? 'Edit Mode (Local)'
      : syncText;

  const activeSelectedAirportIcao = sandboxMode
    ? sandboxSelection?.kind === 'airport'
      ? sandboxSelection.icao
      : null
    : selectedAirportIcao;

  const activeSelectedRouteKey = sandboxMode
    ? sandboxSelection?.kind === 'route' && sandboxNetwork.routes[sandboxSelection.routeIndex]
      ? `${sandboxNetwork.routes[sandboxSelection.routeIndex].origin}->${sandboxNetwork.routes[sandboxSelection.routeIndex].dest}#${sandboxSelection.routeIndex}`
      : null
    : selectedRouteKey;

  const activeCargoSiblingColor = useMemo(() => {
    if (!activeSelectedRouteKey && !activeSelectedAirportIcao) return null;
    const indexed = filteredRoutes.map(({ route, sourceIndex }) => ({
      key: `${route.origin}->${route.dest}#${sourceIndex}`,
      route,
      color: route.color || DEFAULT_ROUTE_COLOR,
    }));
    const seeds = indexed.filter(
      (item) =>
        activeSelectedRouteKey === item.key ||
        Boolean(
          activeSelectedAirportIcao &&
            (item.route.origin === activeSelectedAirportIcao ||
              item.route.dest === activeSelectedAirportIcao),
        ),
    );
    const siblings = findCargoHoppingSiblingItems(seeds, indexed);
    return siblings.length > 0 ? siblings[0].color : null;
  }, [activeSelectedRouteKey, activeSelectedAirportIcao, filteredRoutes]);

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[var(--bg)] text-[var(--ink)]">
      {/* Full-Bleed Memoized D3 Cartographic Canvas */}
      <NetworkMap
        ref={mapRef}
        visibleAirports={visibleAirports}
        airportByIcao={airportByIcao}
        filteredRoutes={filteredRoutes}
        liveOverlayRoutes={liveOverlayRoutes}
        liveAirportByIcao={liveAirportByIcao}
        showLiveRoutesOverlay={Boolean(isAdminUnlocked && sandboxMode && adminOverlays.showLiveRoutes)}
        showSandboxRoutes={adminOverlays.showSandboxRoutes}
        showAirportCounts={Boolean(isAdminUnlocked && adminOverlays.showAirportCounts)}
        airportCounts={activeAirportCounts}
        liveAirportCounts={liveAirportCounts}
        parkedAircraftByAirport={parkedAircraftByAirport}
        sandboxMode={sandboxMode}
        sandboxTool={sandboxTool}
        sandboxPendingOrigin={sandboxPendingOrigin}
        sandboxDrawColor={sandboxColor}
        addedAirportIcaos={sandboxDiff.addedAirportIcaos}
        modifiedAirportIcaos={sandboxDiff.modifiedAirportIcaos}
        selectedAirportIcao={activeSelectedAirportIcao}
        selectedRouteKey={activeSelectedRouteKey}
        darkMode={darkMode}
        pinPickerActive={pinPickerActive}
        onSelectAirport={handleSelectAirportOnMap}
        onSelectRoute={handleSelectRouteOnMap}
        onBackgroundClick={handleBackgroundClick}
        onPickCoordinates={(coords) => {
          if (pinPickerActive) {
            setPickedCoords(coords);
            setPinPickerActive(false);
            setEditorOpen(true);
            pushToast(
              'info',
              `Picked ${coords.lat.toFixed(4)}°, ${coords.lon.toFixed(4)}° (${coords.continent})`,
            );
          } else if (sandboxMode && sandboxTool === 'add-airport') {
            setSandboxSelection({
              kind: 'new-airport',
              lat: coords.lat,
              lon: coords.lon,
              continent: coords.continent,
            });
          }
        }}
        onCancelPinPicker={() => {
          setPinPickerActive(false);
          setEditorOpen(true);
        }}
      />

      {/* Unified Responsive Top Bar */}
      <TopBar
        airports={activeDataset.airports}
        hubs={hubs}
        routeTypes={allRouteTypes}
        aircraftTypes={allAircraftTypes}
        activeAirportCount={activeAirportsAll.length}
        totalAirportCount={activeDataset.airports.length}
        routeCount={activeDataset.routes.filter((r) => r.active !== false).length}
        sandboxMode={sandboxMode}
        sandboxRouteCount={sandboxNetwork.routes.length}
        workspace={adminWorkspace}
        stagingExists={Boolean(stagingDoc)}
        stagingRevision={stagingDoc?.revision ?? null}
        isAdminUnlocked={isAdminUnlocked}
        firebaseReady={firebaseReady}
        adminEmail={currentUser?.email || null}
        syncState={effectiveSyncState}
        syncText={effectiveSyncText}
        filters={filters}
        onChangeFilter={(patch) => setFilters((prev) => ({ ...prev, ...patch }))}
        onResetFilters={() =>
          setFilters({
            hub: 'ALL',
            continent: 'ALL',
            type: 'ALL',
            aircraftTypes: new Set(),
          })
        }
        onJumpToAirport={handleJumpToAirport}
        onChangeWorkspace={handleChangeWorkspace}
        onToggleSandbox={handleToggleSandbox}
        onOpenNetworkEditor={handleOpenNetworkEditor}
        onOpenAircraftEditor={handleOpenAircraftEditor}
        onOpenAirlineStands={handleOpenAirlineStands}
        onOpenAdminLogin={handleOpenAdminLogin}
        onSignOutAdmin={handleAdminSignOut}
        onBrandWidthChange={setBrandIslandWidth}
      />

      {/* Shared Staging Overhaul Status Bar (Pilot Preview Mode) */}
      {isStagingWorkspace && !sandboxMode && !pinPickerActive && (
        <div className="pointer-events-none fixed top-[66px] inset-x-3 z-20 flex justify-center">
          <div className="apple-glass pointer-events-auto flex flex-wrap items-center justify-center gap-2 rounded-2xl !border-violet-600/55 px-3 py-1.5 text-xs">
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold text-violet-700 dark:text-violet-300">
              <GitBranch className="h-3.5 w-3.5 shrink-0" />
              <span>
                {stagingDoc ? `Staging Overhaul · rev #${stagingDoc.revision}` : 'No Staging Draft'}
              </span>
            </span>

            {stagingDoc && (
              <>
                <span className="hidden md:inline text-[var(--ink-muted)]" aria-hidden="true">
                  ·
                </span>
                <span className="hidden md:inline font-mono text-[10.5px] text-[var(--ink-secondary)] max-w-[260px] truncate">
                  {stagingDoc.updatedByEmail}
                  {stagingDoc.note ? ` · "${stagingDoc.note}"` : ''}
                </span>
              </>
            )}

            {stagingLockedByOtherEmail && (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/15 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-amber-800 dark:text-amber-300">
                <Lock className="h-3 w-3 shrink-0" />
                <span>Editing: {stagingLockedByOtherEmail}</span>
                <button
                  type="button"
                  onClick={handleTakeOverStagingLock}
                  className="underline hover:opacity-80 ml-0.5"
                >
                  Take over
                </button>
              </span>
            )}

            <div className="flex items-center gap-1.5 pl-1">
              <button
                type="button"
                onClick={() => setStagingManagerOpen(true)}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.035] dark:bg-white/[0.06] px-2.5 font-mono text-[10.5px] font-semibold text-[var(--ink)] hover:bg-black/[0.07] dark:hover:bg-white/[0.11] transition-colors whitespace-nowrap"
              >
                <History className="h-3 w-3 text-violet-600 dark:text-violet-400" />
                <span>{stagingDoc ? 'Slots & Activity' : 'Start / Save Slots'}</span>
              </button>
              {stagingDoc && (
                <button
                  type="button"
                  onClick={() => setPromoteStagingOpen(true)}
                  className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#EE1C25] px-2.5 font-mono text-[10.5px] font-semibold text-white hover:bg-[#d8161f] transition-colors whitespace-nowrap"
                >
                  <Rocket className="h-3 w-3" />
                  <span>Promote to Live</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Left Vertical Edit Mode Menu (Admin-only) */}
      {isAdminUnlocked && (
        <SandboxBar
          active={sandboxMode}
          collapsed={editMenuCollapsed}
          workspace={adminWorkspace}
          stagingRevision={stagingDoc?.revision ?? null}
          stagingSaving={stagingSaving}
          stagingSaveNote={stagingSaveNote}
          stagingConflict={stagingConflict}
          lockedByOtherEmail={stagingLockedByOtherEmail}
          tool={sandboxTool}
          pendingOrigin={pendingOriginAirport}
          routeColor={sandboxColor}
          defaultAircraft={sandboxDefaultAircraft}
          defaultRouteType={sandboxDefaultRouteType}
          defaultRouteGroup={sandboxDefaultRouteGroup}
          defaultCargoHopping={sandboxDefaultCargoHopping}
          fleetAircraft={fleetData.aircrafts}
          pinOriginDraw={sandboxPinOrigin}
          chainLegsDraw={sandboxChainLegs}
          version={EDIT_MODE_VERSION}
          airports={sandboxNetwork.airports}
          routes={sandboxNetwork.routes}
          diff={sandboxDiff}
          overlays={adminOverlays}
          canUndo={sandboxUndoStack.length > 0}
          canRedo={sandboxRedoStack.length > 0}
          undoCount={sandboxUndoStack.length}
          redoCount={sandboxRedoStack.length}
          firebaseReady={firebaseReady}
          onToggleCollapse={() => setEditMenuCollapsed((c) => !c)}
          onChangeTool={(nextTool) => {
            setSandboxTool(nextTool);
            setSandboxPendingOrigin(null);
            if (nextTool === 'erase' || nextTool === 'add-airport') {
              setSandboxSelection(null);
            }
          }}
          onCancelPendingOrigin={() => setSandboxPendingOrigin(null)}
          onChangeColor={(col) => setSandboxColor(col)}
          onChangeDefaultAircraft={(ac) => setSandboxDefaultAircraft(ac)}
          onChangeDefaultRouteType={(rt) => setSandboxDefaultRouteType(rt)}
          onChangeDefaultRouteGroup={(rg) => setSandboxDefaultRouteGroup(rg)}
          onToggleDefaultCargoHopping={() => setSandboxDefaultCargoHopping((v) => !v)}
          onTogglePinOriginDraw={() => {
            setSandboxPinOrigin((p) => {
              const next = !p;
              if (next) setSandboxChainLegs(false);
              return next;
            });
          }}
          onToggleChainLegsDraw={() => {
            setSandboxChainLegs((c) => {
              const next = !c;
              if (next) setSandboxPinOrigin(false);
              return next;
            });
          }}
          onToggleOverlay={handleToggleOverlay}
          onUndo={handleSandboxUndo}
          onRedo={handleSandboxRedo}
          onImportFile={handleSandboxImport}
          onExport={handleSandboxExport}
          onOpenInEditor={handleOpenSandboxInEditor}
          onClearRoutes={handleClearSandboxRoutes}
          onResetToLive={handleResetSandboxToLive}
          onFocusAirport={(airport) => {
            mapRef.current?.flyToAirport(airport);
            setSandboxSelection({ kind: 'airport', icao: airport.icao });
          }}
          onInspectRoute={(targetRoute) => {
            const sig = getRouteContentSignature(targetRoute);
            const idx = sandboxNetwork.routes.findIndex(
              (r) => getRouteContentSignature(r) === sig,
            );
            if (idx >= 0) {
              setSandboxSelection({ kind: 'route', routeIndex: idx });
              const originAp = sandboxNetwork.airports.find((a) => a.icao === targetRoute.origin);
              if (originAp) mapRef.current?.flyToAirport(originAp);
            }
          }}
          onOpenChangelog={() => setChangelogOpen(true)}
          onOpenPublish={() => setPublishSandboxOpen(true)}
          onChangeStagingSaveNote={setStagingSaveNote}
          onSaveStaging={(forceOverwrite) =>
            handleSaveToStaging(sandboxNetwork, { forceOverwrite })
          }
          onReloadStaging={handleReloadLatestStaging}
          onTakeOverStagingLock={handleTakeOverStagingLock}
          onOpenStagingManager={() => setStagingManagerOpen(true)}
          onOpenPromoteStaging={() => setPromoteStagingOpen(true)}
          onExit={handleExitEditMode}
        />
      )}

      {/* Inline Sandbox Station & Route Editor Panel (Admin-only) */}
      {isAdminUnlocked && sandboxMode && !pinPickerActive && (
        <SandboxItemPanel
          selection={sandboxSelection}
          sandboxAirports={sandboxNetwork.airports}
          sandboxRoutes={sandboxNetwork.routes}
          fleetAircraft={fleetData.aircrafts}
          liveCounts={liveAirportCounts}
          sandboxCounts={fullSandboxCounts}
          addedAirportIcaos={sandboxDiff.addedAirportIcaos}
          modifiedAirportIcaos={sandboxDiff.modifiedAirportIcaos}
          addedRouteSignatures={sandboxDiff.addedRouteSignatures}
          modifiedRouteSignatures={sandboxDiff.modifiedRouteSignatures}
          routeSignatureFn={getRouteContentSignature}
          onSaveAirport={handleSaveSandboxAirport}
          onDeleteAirport={handleDeleteSandboxAirport}
          onSaveRoute={handleSaveSandboxRoute}
          onDeleteRoute={handleDeleteSandboxRoute}
          onSelectRouteIndex={(idx) => setSandboxSelection({ kind: 'route', routeIndex: idx })}
          onSelectAirportIcao={(icao) => setSandboxSelection({ kind: 'airport', icao })}
          onClose={() => setSandboxSelection(null)}
        />
      )}

      {/* Live Fleet List (Top-Left, matched to DEAT Global Network pill width; hidden when loader/token unavailable) */}
      <FleetLivePanel
        items={liveFleetItems}
        airportByIcao={airportByIcao}
        panelWidth={brandIslandWidth}
        showConnectButton={loaderCanConnect && !loaderConnected}
        connecting={loaderConnecting}
        onConnectPilops={handleConnectPilops}
        hidden={
          sandboxMode ||
          isStagingWorkspace ||
          pinPickerActive ||
          Boolean(selectedAirport || selectedRouteObj)
        }
        onFocusAirport={(ap) => mapRef.current?.flyToAirport(ap)}
      />

      {/* DEAT LOADER Attention Pop-Up (Top-Right Inset) */}
      <DeatLoaderPopup
        hidden={
          sandboxMode ||
          isStagingWorkspace ||
          pinPickerActive ||
          Boolean(selectedAirport || selectedRouteObj)
        }
        onOpenLoaderGuide={() => setLoaderModalOpen(true)}
      />

      {/* Public Station & Flight Sector Inspector Panel */}
      {!sandboxMode && !pinPickerActive && (
        <InspectorPanel
          selectedAirport={selectedAirport}
          selectedRoute={selectedRouteObj}
          selectedRouteKey={selectedRouteKey}
          routeReversed={selectedRouteReversed}
          allAirports={workspaceBaselineData.airports}
          allRoutes={workspaceBaselineData.routes}
          onSelectAirport={(ap) => {
            setSelectedAirportIcao(ap.icao);
            setSelectedRouteKey(null);
            setSelectedRouteObj(null);
            setSelectedRouteReversed(false);
          }}
          onSelectRoute={(route, key) => {
            setSelectedAirportIcao(null);
            setSelectedRouteKey(key);
            setSelectedRouteObj(route);
            setSelectedRouteReversed(false);
          }}
          onToggleReverseRoute={() => setSelectedRouteReversed((r) => !r)}
          onFocusAirport={(ap) => mapRef.current?.flyToAirport(ap)}
          onOpenLoaderGuide={() => setLoaderModalOpen(true)}
          onClose={clearInspector}
        />
      )}

      {/* Bottom-Left Adaptive Cartographic Legend */}
      <div
        className={`apple-glass fixed bottom-3.5 z-20 hidden sm:flex min-h-9 flex-wrap items-center gap-x-3.5 gap-y-1 rounded-full px-4 py-1.5 font-mono text-[10.5px] font-medium text-[var(--ink-secondary)] ${
          isAdminUnlocked && sandboxMode
            ? editMenuCollapsed
              ? 'left-[76px]'
              : 'left-[296px]'
            : 'left-3 sm:left-4'
        }`}
      >
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className="inline-flex h-3 w-3 items-center justify-center rounded-full border-2 border-[#EE1C25] bg-[var(--marker-fill)]">
            <span className="h-1 w-1 rounded-full bg-[#EE1C25]" />
          </span>
          Hub
        </span>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className="h-2 w-2 rounded-full border-[1.5px] border-[#EE1C25] bg-[var(--marker-fill)]" />
          Airport
        </span>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className="h-0.5 w-4 rounded-full bg-[#EE1C25]" />
          Route
        </span>
        {Boolean(activeSelectedAirportIcao) && (
          <span className="inline-flex items-center gap-1.5 border-l border-black/[0.08] dark:border-white/[0.1] pl-3 whitespace-nowrap">
            <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#EE1C25]/15 border border-[#EE1C25]/50">
              <span className="h-1.5 w-1.5 rounded-full bg-[#EE1C25]" />
            </span>
            Connected
          </span>
        )}
        {activeCargoSiblingColor && (
          <span className="inline-flex items-center gap-1.5 border-l border-black/[0.08] dark:border-white/[0.1] pl-3 whitespace-nowrap">
            <span
              className="w-4 border-t-[2px] border-dotted"
              style={{ borderColor: activeCargoSiblingColor }}
            />
            Cargo Hop Leg
          </span>
        )}
        {isAdminUnlocked && adminOverlays.showAllAirports && (
          <span className="inline-flex items-center gap-1.5 border-l border-black/[0.08] dark:border-white/[0.1] pl-3 whitespace-nowrap">
            <span className="w-4 border-t-[1.5px] border-dashed border-slate-400" />
            Inactive
          </span>
        )}
        {isAdminUnlocked && sandboxMode && adminOverlays.showLiveRoutes && (
          <span className="inline-flex items-center gap-1.5 border-l border-black/[0.08] dark:border-white/[0.1] pl-3 whitespace-nowrap">
            <span className="w-4 border-t-[1.5px] border-dashed border-slate-500 dark:border-slate-400" />
            Live Ref
          </span>
        )}
        {isAdminUnlocked && sandboxMode && sandboxDiff.addedAirportIcaos.size > 0 && (
          <span className="inline-flex items-center gap-1.5 border-l border-black/[0.08] dark:border-white/[0.1] pl-3 whitespace-nowrap">
            <span className="h-2.5 w-2.5 rounded-full border-[1.5px] border-dashed border-[#15803d] bg-[var(--marker-fill)]" />
            Draft Added
          </span>
        )}
      </div>

      {/* Bottom-Right Admin Overlays, Zoom & Theme Strip */}
      <div className="apple-glass fixed bottom-3.5 right-3 sm:right-4 z-20 flex h-9 items-center overflow-hidden rounded-full">
        {isAdminUnlocked && (
          <button
            type="button"
            onClick={() => handleToggleOverlay('showAllAirports')}
            aria-pressed={adminOverlays.showAllAirports}
            title="Show inactive airports and routes on the map (Admin only)"
            className={`inline-flex h-full items-center gap-1.5 border-r border-black/[0.08] dark:border-white/[0.1] pl-3.5 pr-3 font-mono text-[10.5px] font-semibold transition-colors whitespace-nowrap ${
              adminOverlays.showAllAirports
                ? 'bg-[#EE1C25]/10 text-[#EE1C25]'
                : 'text-[var(--ink)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Show Inactive</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => mapRef.current?.zoomIn()}
          title="Zoom in"
          aria-label="Zoom in"
          className={`inline-flex h-full items-center justify-center border-r border-black/[0.08] dark:border-white/[0.1] text-[var(--ink)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors ${
            isAdminUnlocked ? 'w-9' : 'w-10 pl-1'
          }`}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => mapRef.current?.zoomOut()}
          title="Zoom out"
          aria-label="Zoom out"
          className="inline-flex h-full w-9 items-center justify-center border-r border-black/[0.08] dark:border-white/[0.1] text-[var(--ink)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => mapRef.current?.resetZoom()}
          title="Reset global view"
          aria-label="Reset global view"
          className="inline-flex h-full w-9 items-center justify-center border-r border-black/[0.08] dark:border-white/[0.1] text-[var(--ink)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setDarkMode((d) => !d)}
          title={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          className="inline-flex h-full w-9 items-center justify-center border-r border-black/[0.08] dark:border-white/[0.1] text-[var(--ink)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
        >
          {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
        </button>

        <button
          type="button"
          onClick={() => setDiscordModalOpen(true)}
          title="How to use the map"
          aria-label="Open map guide"
          className="inline-flex h-full w-10 pr-1 items-center justify-center text-[var(--ink)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
        >
          <HelpCircle className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* First-Time Visitor Discord Community Pop-Up */}
      <DiscordWelcomeModal
        open={discordModalOpen}
        onClose={handleCloseDiscordModal}
      />

      {/* DEAT Loader Install Guide Pop-Up */}
      <DeatLoaderInstallModal
        open={loaderModalOpen}
        onClose={() => setLoaderModalOpen(false)}
      />

      {/* Admin Email/Password Sign-In Modal */}
      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onSignIn={handleAdminSignIn}
      />

      {/* Edit Mode Changelog Modal */}
      <ChangelogModal
        open={changelogOpen}
        onClose={() => setChangelogOpen(false)}
      />

      {/* Import Mode Choice Modal (Admin-only) */}
      {isAdminUnlocked && (
        <ImportEditModeModal
          pending={pendingImport}
          currentAirportCount={sandboxNetwork.airports.length}
          currentRouteCount={sandboxNetwork.routes.length}
          onConfirm={handleConfirmImport}
          onCancel={() => setPendingImport(null)}
        />
      )}

      {/* Publish Edit Mode Strategy & Diff Modal (Admin-only) */}
      {isAdminUnlocked && (
        <PublishSandboxModal
          open={publishSandboxOpen}
          firebaseReady={firebaseReady}
          diff={sandboxDiff}
          liveAirportCount={networkData.airports.length}
          liveRouteCount={networkData.routes.length}
          addOnlyAirports={addOnlyPreview.addedAirports}
          addOnlyRoutes={addOnlyPreview.addedRoutes}
          publishing={publishing}
          onConfirmPublish={handlePublishSandbox}
          onOpenInEditor={handleOpenSandboxInEditor}
          onClose={() => setPublishSandboxOpen(false)}
        />
      )}

      {/* Shared Staging Manager Modal (Init / Save Slots / Handoff History / Backup Rollback) */}
      {isAdminUnlocked && (
        <StagingWorkspaceModal
          open={stagingManagerOpen}
          stagingDoc={stagingDoc}
          backupDoc={backupDoc}
          saveSlots={saveSlots}
          slotsPermissionError={slotsPermissionError}
          liveAirportCount={networkData.airports.length}
          liveRouteCount={networkData.routes.length}
          busy={stagingSaving || publishing}
          onInitializeStaging={handleInitializeStaging}
          onDeleteStaging={handleDeleteStaging}
          onOpenPromote={() => {
            setStagingManagerOpen(false);
            setPromoteStagingOpen(true);
          }}
          onRestoreBackup={handleRestoreLiveFromBackup}
          onSaveSlot={handleSaveSlot}
          onOverwriteSlot={handleOverwriteSlot}
          onRenameSlot={handleRenameSlot}
          onDeleteSlot={handleDeleteSlot}
          onLoadSlotIntoStaging={handleLoadSlotIntoStaging}
          onClose={() => setStagingManagerOpen(false)}
        />
      )}

      {/* Safe Staging -> Live Cutover Modal */}
      {isAdminUnlocked && stagingDoc && (
        <PromoteStagingModal
          open={promoteStagingOpen}
          diff={stagingVsLiveDiff}
          liveAirportCount={networkData.airports.length}
          liveRouteCount={networkData.routes.length}
          stagingAirportCount={stagingDoc.data.airports.length}
          stagingRouteCount={stagingDoc.data.routes.length}
          stagingRevision={stagingDoc.revision}
          hasUnsavedLocalEdits={isStagingWorkspace && sandboxMode && sandboxDiff.totalChanges > 0}
          promoting={publishing}
          onConfirmPromote={handlePromoteStagingToLive}
          onClose={() => setPromoteStagingOpen(false)}
        />
      )}

      {/* Network Editor Modal */}
      <NetworkEditorModal
        open={editorOpen}
        workspace={adminWorkspace}
        fleetAircraft={fleetData.aircrafts}
        stagingRevision={stagingDoc?.revision ?? null}
        stagingSaveNote={stagingSaveNote}
        lockedByOtherEmail={stagingLockedByOtherEmail}
        firebaseReady={firebaseReady}
        adminEmail={currentUser?.email || null}
        draft={draft}
        isDirty={isDirty}
        hasModalChanges={hasModalChanges}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        remoteConflict={remoteConflict}
        publishing={publishing || stagingSaving}
        pickedCoords={pickedCoords}
        onClearPickedCoords={() => setPickedCoords(null)}
        onStartPinPicker={() => {
          setEditorOpen(false);
          setPinPickerActive(true);
        }}
        onUpdateDraft={handleUpdateDraft}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onDiscardDraft={handleDiscardDraft}
        onReloadRemote={handleReloadRemote}
        onDismissConflict={() => setRemoteConflict(false)}
        onChangeStagingSaveNote={setStagingSaveNote}
        onTakeOverStagingLock={handleTakeOverStagingLock}
        onApplyLocalAndClose={handleCloseEditor}
        onPublish={handlePublishEditor}
        onSignOut={handleAdminSignOut}
        onClose={handleCloseEditor}
        onNotify={pushToast}
      />

      {/* Admin-Only Aircraft Editor Modal (fleetState/default + Pilops DEAT Loader Import) */}
      {isAdminUnlocked && (
        <AircraftEditorModal
          open={fleetEditorOpen}
          workspace={adminWorkspace}
          workspaceRoutes={workspaceBaselineData.routes}
          firebaseReady={firebaseReady}
          adminEmail={currentUser?.email || null}
          draft={fleetDraft}
          isDirty={fleetIsDirty}
          canUndo={fleetUndoStack.length > 0}
          canRedo={fleetRedoStack.length > 0}
          remoteConflict={fleetRemoteConflict}
          fleetPermissionError={fleetPermissionError}
          publishing={fleetPublishing}
          lastUpdatedAt={fleetDoc?.updatedAt ?? null}
          lastUpdatedByEmail={fleetDoc?.updatedByEmail ?? null}
          pilopsFetchedAt={fleetDraftFetchedAt}
          sharedLiveStates={fleetLiveStates}
          sharedLiveRefreshedAt={fleetLiveRefreshedAt}
          onLiveStatesChange={handleFleetLiveStatesChange}
          onUpdateDraft={handleUpdateFleetDraft}
          onUndo={handleFleetUndo}
          onRedo={handleFleetRedo}
          onDiscardDraft={handleDiscardFleetDraft}
          onReloadRemote={handleReloadRemoteFleet}
          onDismissConflict={() => setFleetRemoteConflict(false)}
          onPublish={handlePublishFleet}
          onSignOut={handleAdminSignOut}
          onClose={() => setFleetEditorOpen(false)}
          onNotify={pushToast}
        />
      )}

      {/* Admin-Only Airline Stands Lookup Modal (DEAT & Other Airlines via Admin DEAT Loader) */}
      {isAdminUnlocked && (
        <AirlineStandsModal
          open={standsModalOpen}
          firebaseReady={firebaseReady}
          airports={workspaceBaselineData.airports}
          savedAirlines={savedAirlines}
          savedAirlinesPermissionError={savedAirlinesPermissionError}
          onRetrySavedAirlinesSync={() => setSavedAirlinesRetryTick((prev) => prev + 1)}
          onSaveAirline={handleSaveAirline}
          onRemoveSavedAirline={handleRemoveSavedAirline}
          onClose={() => setStandsModalOpen(false)}
          onNotify={pushToast}
        />
      )}

      {/* Accessible Non-Blocking Toasts */}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
