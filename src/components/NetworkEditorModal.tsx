import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  GitBranch,
  Link2,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  Plane,
  Redo2,
  RefreshCw,
  RotateCcw,
  Search,
  Tags,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import {
  AdminWorkspace,
  Airport,
  AirportStandsSummary,
  CONTINENTS,
  DEFAULT_ROUTE_COLOR,
  FleetAircraft,
  NetworkData,
  RouteSector,
  SANDBOX_COLOR_PRESETS,
  StandSize,
} from '../types/network';
import {
  computeRouteCountMap,
  formatCityName,
  isValidHexColor,
  isValidIcao,
  parseAircraftList,
  parseRegistrationList,
  sanitizeNetworkPayload,
} from '../utils/networkUtils';
import {
  applyFleetAssignmentsToNetwork,
  collectKnownRouteGroups,
  collectKnownRouteTypes,
  resolveFleetForRoute,
} from '../utils/fleetUtils';
import {
  connectPilopsViaLoader,
  fetchDeatStandsFromLoader,
  hasDeatLoaderConnectCapability,
  onDeatLoaderStateChange,
  pingDeatLoader,
} from '../services/deatLoaderService';
import {
  formatStandExpiryDisplay,
  sortStandsBySizeAndExpiry,
  STAND_SIZE_META,
} from '../utils/standUtils';
import { PickedCoordinates } from './NetworkMap';

type AirportSortField = 'city' | 'code' | 'region' | 'stands' | 'connections' | 'status';
type RouteSortField =
  | 'color'
  | 'origin'
  | 'dest'
  | 'routeGroup'
  | 'aircraft'
  | 'registrations'
  | 'type'
  | 'cargoHopping'
  | 'status';

interface NetworkEditorModalProps {
  open: boolean;
  workspace?: AdminWorkspace;
  fleetAircraft?: FleetAircraft[];
  stagingRevision?: number | null;
  stagingSaveNote?: string;
  lockedByOtherEmail?: string | null;
  firebaseReady: boolean;
  adminEmail: string | null;
  draft: NetworkData;
  isDirty: boolean;
  hasModalChanges: boolean;
  canUndo: boolean;
  canRedo: boolean;
  remoteConflict: boolean;
  publishing: boolean;
  pickedCoords: PickedCoordinates | null;
  onClearPickedCoords: () => void;
  onStartPinPicker: () => void;
  onUpdateDraft: (updater: (prev: NetworkData) => NetworkData) => void;
  onUndo: () => void;
  onRedo: () => void;
  onDiscardDraft: () => void;
  onReloadRemote: () => void;
  onDismissConflict: () => void;
  onChangeStagingSaveNote?: (note: string) => void;
  onTakeOverStagingLock?: () => void;
  onApplyLocalAndClose: () => void;
  onPublish: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onClose: () => void;
  onNotify: (tone: 'info' | 'success' | 'warning' | 'error', text: string) => void;
}

export function NetworkEditorModal({
  open,
  workspace = 'live',
  fleetAircraft = [],
  stagingRevision = null,
  stagingSaveNote = '',
  lockedByOtherEmail = null,
  firebaseReady,
  adminEmail,
  draft,
  isDirty,
  hasModalChanges,
  canUndo,
  canRedo,
  remoteConflict,
  publishing,
  pickedCoords,
  onClearPickedCoords,
  onStartPinPicker,
  onUpdateDraft,
  onUndo,
  onRedo,
  onDiscardDraft,
  onReloadRemote,
  onDismissConflict,
  onChangeStagingSaveNote,
  onTakeOverStagingLock,
  onApplyLocalAndClose,
  onPublish,
  onSignOut,
  onClose,
  onNotify,
}: NetworkEditorModalProps) {
  const isStaging = workspace === 'staging';
  const isLockedOut = isStaging && Boolean(lockedByOtherEmail);
  const [activeTab, setActiveTab] = useState<'airports' | 'routes'>('airports');
  const [formError, setFormError] = useState('');

  // Airport form state
  const [editingAirportIcao, setEditingAirportIcao] = useState<string | null>(null);
  const [apCity, setApCity] = useState('');
  const [apIcao, setApIcao] = useState('');
  const [apLat, setApLat] = useState('');
  const [apLon, setApLon] = useState('');
  const [apContinent, setApContinent] = useState<string>('Europe');
  const [apRole, setApRole] = useState<'dest' | 'hub'>('dest');
  const [apActive, setApActive] = useState<'true' | 'false'>('true');
  const [apRemarks, setApRemarks] = useState('');

  // Airport table state
  const [apSearch, setApSearch] = useState('');
  const [apSortField, setApSortField] = useState<AirportSortField | null>('city');
  const [apSortDir, setApSortDir] = useState<'asc' | 'desc'>('asc');
  const [selectedAirportIcaos, setSelectedAirportIcaos] = useState<Set<string>>(new Set());
  const [confirmBulkDeleteAirports, setConfirmBulkDeleteAirports] = useState(false);

  // Route form state
  const [editingRouteIdx, setEditingRouteIdx] = useState<number | null>(null);
  const [rtOrigin, setRtOrigin] = useState('');
  const [rtDest, setRtDest] = useState('');
  const [rtAircraft, setRtAircraft] = useState('A320neo');
  const [rtRegistrations, setRtRegistrations] = useState('');
  const [rtType, setRtType] = useState('Scheduled');
  const [rtRouteGroup, setRtRouteGroup] = useState('');
  const [rtActive, setRtActive] = useState<'true' | 'false'>('true');
  const [rtCargoHopping, setRtCargoHopping] = useState(false);
  const [rtColor, setRtColor] = useState(DEFAULT_ROUTE_COLOR);
  const [rtRemarks, setRtRemarks] = useState('');

  // Route table state
  const [rtSearch, setRtSearch] = useState('');
  const [rtGroupFilter, setRtGroupFilter] = useState<string>('all');
  const [rtSortField, setRtSortField] = useState<RouteSortField | null>('origin');
  const [rtSortDir, setRtSortDir] = useState<'asc' | 'desc'>('asc');
  const [selectedRouteIndices, setSelectedRouteIndices] = useState<Set<number>>(new Set());
  const [confirmBulkDeleteRoutes, setConfirmBulkDeleteRoutes] = useState(false);
  const [bulkGroupInput, setBulkGroupInput] = useState('');
  const [bulkGroupClear, setBulkGroupClear] = useState(false);
  const [bulkTypeInput, setBulkTypeInput] = useState('');
  const [bulkColor, setBulkColor] = useState<string | null>(null);
  const [bulkCargoHop, setBulkCargoHop] = useState<'keep' | 'on' | 'off'>('keep');
  const [bulkStatus, setBulkStatus] = useState<'keep' | 'active' | 'inactive'>('keep');

  // Admin DEAT Loader Stands state (in-memory only)
  const [standsByAirport, setStandsByAirport] = useState<Record<string, AirportStandsSummary>>({});
  const [standsSupported, setStandsSupported] = useState(false);
  const [standsLoaded, setStandsLoaded] = useState(false);
  const [standsLoading, setStandsLoading] = useState(false);
  const [standsCanConnect, setStandsCanConnect] = useState(false);
  const [standsConnected, setStandsConnected] = useState(false);
  const [standsConnecting, setStandsConnecting] = useState(false);
  const [standsPopover, setStandsPopover] = useState<{
    icao: string;
    city: string;
    highlightSize: StandSize | null;
    anchorRect: { top: number; bottom: number; left: number; right: number };
  } | null>(null);
  const standsPopoverCloseTimerRef = useRef<number | null>(null);

  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSelectedRouteIndices((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set<number>();
      prev.forEach((idx) => {
        if (idx >= 0 && idx < draft.routes.length) next.add(idx);
      });
      return next.size === prev.size ? prev : next;
    });
  }, [draft.routes.length]);

  useEffect(() => {
    const validIcaos = new Set(draft.airports.map((a) => a.icao));
    setSelectedAirportIcaos((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set<string>();
      prev.forEach((icao) => {
        if (validIcaos.has(icao)) next.add(icao);
      });
      return next.size === prev.size ? prev : next;
    });
  }, [draft.airports]);

  useEffect(() => {
    if (!open) {
      setConfirmBulkDeleteAirports(false);
      setConfirmBulkDeleteRoutes(false);
      setStandsPopover(null);
      if (standsPopoverCloseTimerRef.current !== null) {
        window.clearTimeout(standsPopoverCloseTimerRef.current);
        standsPopoverCloseTimerRef.current = null;
      }
    }
  }, [open]);

  // Fetch Pilops stands via Admin DEAT Loader when Network Editor is open
  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const pullStands = async (force: boolean) => {
      setStandsLoading(true);
      try {
        const res = await fetchDeatStandsFromLoader({ force, timeoutMs: 4500 });
        if (cancelled) return;
        setStandsSupported(res.supported);
        setStandsCanConnect(hasDeatLoaderConnectCapability());
        if (res.installed) {
          setStandsConnected(res.connected);
        }
        if (res.supported && res.connected && !res.error) {
          setStandsByAirport(res.byAirport);
          setStandsLoaded(true);
        }
      } catch {
        // Silent failure if admin loader is unavailable
      } finally {
        if (!cancelled) setStandsLoading(false);
      }
    };

    pingDeatLoader(1500).then((ping) => {
      if (cancelled || !ping.installed) return;
      setStandsSupported(ping.supportsStands);
      setStandsCanConnect(ping.supportsConnect);
      setStandsConnected(ping.connected);
    });
    pullStands(false);

    const unsubscribe = onDeatLoaderStateChange((state) => {
      const canStands = state.edition === 'admin' || state.capabilities?.stands === true;
      setStandsSupported(canStands);
      if (state.capabilities && typeof state.capabilities.connect === 'boolean') {
        setStandsCanConnect(state.capabilities.connect);
      }
      setStandsConnected(state.connected);
      if (canStands && state.connected) {
        pullStands(false);
      } else if (!state.connected) {
        setStandsByAirport({});
        setStandsLoaded(false);
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [open]);

  useEffect(() => {
    return () => {
      if (standsPopoverCloseTimerRef.current !== null) {
        window.clearTimeout(standsPopoverCloseTimerRef.current);
      }
    };
  }, []);

  // Populate coordinates picked from the map
  useEffect(() => {
    if (!pickedCoords) return;
    setActiveTab('airports');
    setApLat(String(pickedCoords.lat));
    setApLon(String(pickedCoords.lon));
    setApContinent(pickedCoords.continent);
    onClearPickedCoords();
  }, [pickedCoords, onClearPickedCoords]);

  // Keep origin/dest selectors valid when airports list changes
  const dropdownAirports = useMemo(
    () => [...draft.airports].sort((a, b) => formatCityName(a.city).localeCompare(formatCityName(b.city))),
    [draft.airports],
  );

  useEffect(() => {
    if (!dropdownAirports.length) {
      setRtOrigin('');
      setRtDest('');
      return;
    }
    const codes = new Set(dropdownAirports.map((a) => a.icao));
    if (!rtOrigin || !codes.has(rtOrigin)) {
      setRtOrigin(dropdownAirports[0].icao);
    }
    if (!rtDest || !codes.has(rtDest)) {
      setRtDest(dropdownAirports[Math.min(1, dropdownAirports.length - 1)].icao);
    }
  }, [dropdownAirports, rtOrigin, rtDest]);

  const requestClose = () => {
    onClose();
  };

  // Keyboard shortcuts inside editor modal
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT');

      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }

      if (!inInput && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          if (canRedo) onRedo();
        } else {
          if (canUndo) onUndo();
        }
      } else if (!inInput && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        if (canRedo) onRedo();
      }
    };

    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, canUndo, canRedo, onUndo, onRedo, onClose]);

  const airportMap = useMemo(
    () => new Map(draft.airports.map((a) => [a.icao, a])),
    [draft.airports],
  );

  const activeConnectionCounts = useMemo(
    () => computeRouteCountMap(draft.routes.filter((r) => r.active !== false)),
    [draft.routes],
  );

  const filteredSortedAirports = useMemo(() => {
    const q = apSearch.trim().toLowerCase();
    const list = q
      ? draft.airports.filter(
          (a) =>
            a.icao.toLowerCase().includes(q) ||
            formatCityName(a.city).toLowerCase().includes(q) ||
            a.continent.toLowerCase().includes(q) ||
            a.remarks.toLowerCase().includes(q),
        )
      : [...draft.airports];

    if (apSortField) {
      const dir = apSortDir === 'desc' ? -1 : 1;
      list.sort((a, b) => {
        if (apSortField === 'stands') {
          const as = standsByAirport[a.icao]?.counts.total ?? 0;
          const bs = standsByAirport[b.icao]?.counts.total ?? 0;
          if (as !== bs) return (as - bs) * dir;
          return formatCityName(a.city).localeCompare(formatCityName(b.city));
        }
        if (apSortField === 'connections') {
          const ac = activeConnectionCounts.get(a.icao) || 0;
          const bc = activeConnectionCounts.get(b.icao) || 0;
          if (ac !== bc) return (ac - bc) * dir;
          return formatCityName(a.city).localeCompare(formatCityName(b.city));
        }
        let av = '';
        let bv = '';
        if (apSortField === 'city') {
          av = formatCityName(a.city).toLowerCase();
          bv = formatCityName(b.city).toLowerCase();
        } else if (apSortField === 'code') {
          av = a.icao.toLowerCase();
          bv = b.icao.toLowerCase();
        } else if (apSortField === 'region') {
          av = a.continent.toLowerCase();
          bv = b.continent.toLowerCase();
        } else if (apSortField === 'status') {
          av = a.active === false ? 'inactive' : 'active';
          bv = b.active === false ? 'inactive' : 'active';
        }
        return av.localeCompare(bv) * dir;
      });
    }
    return list;
  }, [draft.airports, activeConnectionCounts, standsByAirport, apSearch, apSortField, apSortDir]);

  const knownRouteGroups = useMemo(
    () => collectKnownRouteGroups(draft.routes, fleetAircraft),
    [draft.routes, fleetAircraft],
  );

  const knownRouteTypes = useMemo(
    () => collectKnownRouteTypes(draft.routes, fleetAircraft),
    [draft.routes, fleetAircraft],
  );

  const fleetSyncStats = useMemo(
    () => applyFleetAssignmentsToNetwork(draft, fleetAircraft),
    [draft, fleetAircraft],
  );

  const formFleetResolution = useMemo(() => {
    const previewRoute: RouteSector = {
      origin: rtOrigin || 'XXXX',
      dest: rtDest || 'YYYY',
      aircraftTypes: parseAircraftList(rtAircraft),
      registrations: parseRegistrationList(rtRegistrations),
      type: rtType.trim() || 'Scheduled',
      routeGroup: rtRouteGroup.trim() || undefined,
      remarks: rtRemarks,
      active: rtActive === 'true',
      cargoHopping: rtCargoHopping,
      color: rtColor,
    };
    return resolveFleetForRoute(previewRoute, fleetAircraft);
  }, [
    rtOrigin,
    rtDest,
    rtAircraft,
    rtRegistrations,
    rtType,
    rtRouteGroup,
    rtRemarks,
    rtActive,
    rtCargoHopping,
    rtColor,
    fleetAircraft,
  ]);

  const filteredSortedRoutes = useMemo(() => {
    const q = rtSearch.trim().toLowerCase();
    const indexed = draft.routes.map((r, origIdx) => ({
      r,
      origIdx,
      resolution: resolveFleetForRoute(r, fleetAircraft),
    }));

    const byGroup = indexed.filter(({ r, resolution }) => {
      if (rtGroupFilter === 'all') return true;
      if (rtGroupFilter === '__fleet__') return resolution.source !== 'legacy';
      if (rtGroupFilter === '__legacy__') return resolution.source === 'legacy';
      if (rtGroupFilter === '__nogroup__') return !r.routeGroup;
      return r.routeGroup === rtGroupFilter;
    });

    const filtered = q
      ? byGroup.filter(({ r, resolution }) => {
          const o = airportMap.get(r.origin);
          const d = airportMap.get(r.dest);
          const haystack = [
            r.origin,
            r.dest,
            o ? formatCityName(o.city) : '',
            d ? formatCityName(d.city) : '',
            r.routeGroup || '',
            resolution.aircraftTypes.join(' '),
            resolution.registrations.join(' '),
            r.type,
            resolution.source === 'legacy' ? 'legacy' : 'fleet auto',
            r.active === false ? 'inactive' : 'active',
            r.remarks,
          ]
            .join(' ')
            .toLowerCase();
          return haystack.includes(q);
        })
      : byGroup;

    if (rtSortField) {
      const dir = rtSortDir === 'desc' ? -1 : 1;
      filtered.sort((a, b) => {
        let av = '';
        let bv = '';
        if (rtSortField === 'color') {
          av = (a.r.color || DEFAULT_ROUTE_COLOR).toLowerCase();
          bv = (b.r.color || DEFAULT_ROUTE_COLOR).toLowerCase();
        } else if (rtSortField === 'origin') {
          const ao = airportMap.get(a.r.origin);
          const bo = airportMap.get(b.r.origin);
          av = `${ao ? formatCityName(ao.city) : ''} ${a.r.origin}`.toLowerCase();
          bv = `${bo ? formatCityName(bo.city) : ''} ${b.r.origin}`.toLowerCase();
        } else if (rtSortField === 'dest') {
          const ad = airportMap.get(a.r.dest);
          const bd = airportMap.get(b.r.dest);
          av = `${ad ? formatCityName(ad.city) : ''} ${a.r.dest}`.toLowerCase();
          bv = `${bd ? formatCityName(bd.city) : ''} ${b.r.dest}`.toLowerCase();
        } else if (rtSortField === 'routeGroup') {
          av = (a.r.routeGroup || '').toLowerCase();
          bv = (b.r.routeGroup || '').toLowerCase();
        } else if (rtSortField === 'aircraft') {
          av = a.resolution.aircraftTypes.join(', ').toLowerCase();
          bv = b.resolution.aircraftTypes.join(', ').toLowerCase();
        } else if (rtSortField === 'registrations') {
          av = a.resolution.registrations.join(', ').toLowerCase();
          bv = b.resolution.registrations.join(', ').toLowerCase();
        } else if (rtSortField === 'type') {
          av = a.r.type.toLowerCase();
          bv = b.r.type.toLowerCase();
        } else if (rtSortField === 'cargoHopping') {
          av = a.r.cargoHopping ? '1' : '0';
          bv = b.r.cargoHopping ? '1' : '0';
        } else if (rtSortField === 'status') {
          av = a.r.active === false ? 'inactive' : 'active';
          bv = b.r.active === false ? 'inactive' : 'active';
        }
        return av.localeCompare(bv) * dir;
      });
    }

    return filtered;
  }, [draft.routes, fleetAircraft, airportMap, rtSearch, rtGroupFilter, rtSortField, rtSortDir]);

  const selectedAirportLinkedRoutesCount = useMemo(() => {
    if (selectedAirportIcaos.size === 0) return 0;
    let count = 0;
    for (const r of draft.routes) {
      if (selectedAirportIcaos.has(r.origin) || selectedAirportIcaos.has(r.dest)) {
        count += 1;
      }
    }
    return count;
  }, [draft.routes, selectedAirportIcaos]);

  if (!open) return null;

  const cancelCloseStandsPopover = () => {
    if (standsPopoverCloseTimerRef.current !== null) {
      window.clearTimeout(standsPopoverCloseTimerRef.current);
      standsPopoverCloseTimerRef.current = null;
    }
  };

  const scheduleCloseStandsPopover = () => {
    cancelCloseStandsPopover();
    standsPopoverCloseTimerRef.current = window.setTimeout(() => {
      setStandsPopover(null);
      standsPopoverCloseTimerRef.current = null;
    }, 120);
  };

  const openStandsPopover = (
    icao: string,
    city: string,
    highlightSize: StandSize | null,
    el: HTMLElement,
  ) => {
    cancelCloseStandsPopover();
    const rect = el.getBoundingClientRect();
    setStandsPopover({
      icao,
      city,
      highlightSize,
      anchorRect: {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
      },
    });
  };

  const handleRefreshStands = async () => {
    if (standsLoading) return;
    setStandsLoading(true);
    try {
      const res = await fetchDeatStandsFromLoader({ force: true, timeoutMs: 5000 });
      setStandsSupported(res.supported);
      setStandsCanConnect(hasDeatLoaderConnectCapability());
      if (res.installed) {
        setStandsConnected(res.connected);
      }
      if (res.supported && res.connected && !res.error) {
        setStandsByAirport(res.byAirport);
        setStandsLoaded(true);
      } else if (res.error) {
        onNotify('warning', res.error);
      }
    } catch {
      onNotify('warning', 'Could not refresh stands from DEAT Loader.');
    } finally {
      setStandsLoading(false);
    }
  };

  const handleConnectPilopsForStands = async () => {
    if (standsConnecting) return;
    setStandsConnecting(true);
    try {
      const res = await connectPilopsViaLoader({ force: false, focus: false });
      if (res.ok && res.connected) {
        setStandsConnected(true);
        onNotify(
          'success',
          res.alreadyConnected ? 'Already connected to Pilops.' : 'Connected to Pilops.',
        );
        await handleRefreshStands();
      } else if (res.closed) {
        onNotify('info', 'Pilops tab was closed before signing in.');
      } else if (res.timedOut) {
        onNotify(
          'warning',
          'Timed out waiting for Pilops sign-in. You can finish signing in on the open tab.',
        );
      } else if (res.error) {
        onNotify('warning', res.error);
      }
    } finally {
      setStandsConnecting(false);
    }
  };

  const resetAirportForm = () => {
    setEditingAirportIcao(null);
    setApCity('');
    setApIcao('');
    setApLat('');
    setApLon('');
    setApContinent('Europe');
    setApRole('dest');
    setApActive('true');
    setApRemarks('');
    setFormError('');
  };

  const resetRouteForm = () => {
    setEditingRouteIdx(null);
    setRtAircraft('A320neo');
    setRtRegistrations('');
    setRtType('Scheduled');
    setRtRouteGroup('');
    setRtActive('true');
    setRtCargoHopping(false);
    setRtColor(DEFAULT_ROUTE_COLOR);
    setRtRemarks('');
    setFormError('');
  };

  const handleSaveAirport = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const city = apCity.trim();
    const icao = apIcao.trim().toUpperCase();
    const lat = parseFloat(apLat);
    const lon = parseFloat(apLon);

    if (!city) {
      setFormError('Enter a city name.');
      return;
    }
    if (!isValidIcao(icao)) {
      setFormError('ICAO/IATA code must be 3 to 4 alphanumeric characters.');
      return;
    }
    if (Number.isNaN(lat) || lat < -85 || lat > 85 || Number.isNaN(lon) || lon < -180 || lon > 180) {
      setFormError('Enter valid coordinates (Lat -85..85, Lon -180..180).');
      return;
    }

    const entry: Airport = {
      icao,
      city: city.slice(0, 80),
      lat: Number(lat.toFixed(4)),
      lon: Number(lon.toFixed(4)),
      continent: apContinent,
      isHub: apRole === 'hub',
      active: apActive === 'true',
      remarks: apRemarks.trim().slice(0, 300),
    };

    onUpdateDraft((prev) => {
      const nextAirports = [...prev.airports];
      let nextRoutes = [...prev.routes];

      if (editingAirportIcao && editingAirportIcao !== icao) {
        // Rename ICAO across existing routes if admin changed the code while editing
        const oldIdx = nextAirports.findIndex((a) => a.icao === editingAirportIcao);
        if (oldIdx >= 0) nextAirports.splice(oldIdx, 1);
        nextRoutes = nextRoutes.map((r) => ({
          ...r,
          origin: r.origin === editingAirportIcao ? icao : r.origin,
          dest: r.dest === editingAirportIcao ? icao : r.dest,
        }));
      }

      const existingIdx = nextAirports.findIndex((a) => a.icao === icao);
      if (existingIdx >= 0) {
        nextAirports[existingIdx] = entry;
      } else {
        nextAirports.push(entry);
      }

      return { airports: nextAirports, routes: nextRoutes };
    });

    resetAirportForm();
  };

  const handleToggleAirportActive = (icao: string) => {
    onUpdateDraft((prev) => ({
      ...prev,
      airports: prev.airports.map((a) =>
        a.icao === icao ? { ...a, active: a.active === false } : a,
      ),
    }));
  };

  const handleDeleteAirport = (icao: string) => {
    onUpdateDraft((prev) => ({
      airports: prev.airports.filter((a) => a.icao !== icao),
      routes: prev.routes.filter((r) => r.origin !== icao && r.dest !== icao),
    }));
    setSelectedAirportIcaos((prev) => {
      if (!prev.has(icao)) return prev;
      const next = new Set(prev);
      next.delete(icao);
      return next;
    });
    if (editingAirportIcao === icao) resetAirportForm();
  };

  const toggleSelectAirport = (icao: string) => {
    setConfirmBulkDeleteAirports(false);
    setSelectedAirportIcaos((prev) => {
      const next = new Set(prev);
      if (next.has(icao)) next.delete(icao);
      else next.add(icao);
      return next;
    });
  };

  const allVisibleAirportsSelected =
    filteredSortedAirports.length > 0 &&
    filteredSortedAirports.every((a) => selectedAirportIcaos.has(a.icao));

  const toggleSelectAllVisibleAirports = () => {
    setConfirmBulkDeleteAirports(false);
    setSelectedAirportIcaos((prev) => {
      const next = new Set(prev);
      if (allVisibleAirportsSelected) {
        filteredSortedAirports.forEach((a) => next.delete(a.icao));
      } else {
        filteredSortedAirports.forEach((a) => next.add(a.icao));
      }
      return next;
    });
  };

  const handleBulkDeleteAirports = () => {
    if (selectedAirportIcaos.size === 0) return;
    const toDelete = new Set(selectedAirportIcaos);
    const airportCount = toDelete.size;
    const linkedRoutes = selectedAirportLinkedRoutesCount;

    onUpdateDraft((prev) => ({
      airports: prev.airports.filter((a) => !toDelete.has(a.icao)),
      routes: prev.routes.filter((r) => !toDelete.has(r.origin) && !toDelete.has(r.dest)),
    }));

    if (editingAirportIcao && toDelete.has(editingAirportIcao)) {
      resetAirportForm();
    }
    if (linkedRoutes > 0) {
      setSelectedRouteIndices(new Set());
      setConfirmBulkDeleteRoutes(false);
      resetRouteForm();
    }

    setSelectedAirportIcaos(new Set());
    setConfirmBulkDeleteAirports(false);
    onNotify(
      'info',
      `Deleted ${airportCount} airport${airportCount === 1 ? '' : 's'}${
        linkedRoutes > 0
          ? ` and ${linkedRoutes} linked route${linkedRoutes === 1 ? '' : 's'}`
          : ''
      }.`,
    );
  };

  const handleSelectAirportRow = (ap: Airport) => {
    setEditingAirportIcao(ap.icao);
    setApCity(formatCityName(ap.city));
    setApIcao(ap.icao);
    setApLat(String(ap.lat));
    setApLon(String(ap.lon));
    setApContinent(ap.continent);
    setApRole(ap.isHub ? 'hub' : 'dest');
    setApActive(ap.active === false ? 'false' : 'true');
    setApRemarks(ap.remarks || '');
    setFormError('');
  };

  const handleSaveRoute = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (!rtOrigin || !rtDest) {
      setFormError('Add at least two airports before creating a flight route.');
      return;
    }
    if (rtOrigin === rtDest) {
      setFormError('Origin and destination airports must be different.');
      return;
    }

    const trimmedType = rtType.trim().slice(0, 40) || 'Scheduled';
    const trimmedGroup = rtRouteGroup.trim().slice(0, 48);
    const manualAircraft = parseAircraftList(rtAircraft);
    const manualRegistrations = parseRegistrationList(rtRegistrations);

    const candidate: RouteSector = {
      origin: rtOrigin,
      dest: rtDest,
      aircraftTypes: manualAircraft,
      registrations: manualRegistrations,
      type: trimmedType,
      ...(trimmedGroup ? { routeGroup: trimmedGroup } : {}),
      remarks: rtRemarks.trim().slice(0, 300),
      color: isValidHexColor(rtColor) ? rtColor : DEFAULT_ROUTE_COLOR,
      active: rtActive === 'true',
      cargoHopping: rtCargoHopping,
    };

    const resolved = resolveFleetForRoute(candidate, fleetAircraft);
    const fallbackAircraft = manualAircraft.length ? manualAircraft : ['A320neo'];

    const entry: RouteSector = {
      ...candidate,
      aircraftTypes: resolved.source === 'legacy' ? fallbackAircraft : resolved.aircraftTypes,
      registrations: resolved.source === 'legacy' ? manualRegistrations : resolved.registrations,
    };

    onUpdateDraft((prev) => {
      const nextRoutes = [...prev.routes];
      if (editingRouteIdx !== null && editingRouteIdx >= 0 && editingRouteIdx < nextRoutes.length) {
        nextRoutes[editingRouteIdx] = entry;
      } else {
        const dupIdx = nextRoutes.findIndex(
          (r) => r.origin === entry.origin && r.dest === entry.dest && r.type === entry.type,
        );
        if (dupIdx >= 0) {
          nextRoutes[dupIdx] = entry;
        } else {
          nextRoutes.push(entry);
        }
      }
      return { ...prev, routes: nextRoutes };
    });

    resetRouteForm();
  };

  const handleToggleRouteActive = (origIdx: number) => {
    onUpdateDraft((prev) => ({
      ...prev,
      routes: prev.routes.map((r, i) =>
        i === origIdx ? { ...r, active: r.active === false } : r,
      ),
    }));
    if (editingRouteIdx === origIdx) {
      setRtActive((prev) => (prev === 'true' ? 'false' : 'true'));
    }
  };

  const handleToggleRouteCargoHopping = (origIdx: number) => {
    onUpdateDraft((prev) => ({
      ...prev,
      routes: prev.routes.map((r, i) =>
        i === origIdx ? { ...r, cargoHopping: !r.cargoHopping } : r,
      ),
    }));
    if (editingRouteIdx === origIdx) {
      setRtCargoHopping((prev) => !prev);
    }
  };

  const handleSelectRouteRow = (r: RouteSector, origIdx: number) => {
    setEditingRouteIdx(origIdx);
    setRtOrigin(r.origin);
    setRtDest(r.dest);
    setRtAircraft(r.aircraftTypes.join(', '));
    setRtRegistrations((r.registrations ?? []).join(', '));
    setRtType(r.type || 'Scheduled');
    setRtRouteGroup(r.routeGroup || '');
    setRtActive(r.active === false ? 'false' : 'true');
    setRtCargoHopping(Boolean(r.cargoHopping));
    setRtColor(r.color || DEFAULT_ROUTE_COLOR);
    setRtRemarks(r.remarks || '');
    setFormError('');
  };

  const handleDeleteRoute = (origIdx: number) => {
    onUpdateDraft((prev) => ({
      ...prev,
      routes: prev.routes.filter((_, i) => i !== origIdx),
    }));
    setSelectedRouteIndices(new Set());
    if (editingRouteIdx === origIdx) resetRouteForm();
    else if (editingRouteIdx !== null && editingRouteIdx > origIdx) {
      setEditingRouteIdx(editingRouteIdx - 1);
    }
  };

  const toggleSelectRoute = (origIdx: number) => {
    setConfirmBulkDeleteRoutes(false);
    setSelectedRouteIndices((prev) => {
      const next = new Set(prev);
      if (next.has(origIdx)) next.delete(origIdx);
      else next.add(origIdx);
      return next;
    });
  };

  const allVisibleSelected =
    filteredSortedRoutes.length > 0 &&
    filteredSortedRoutes.every(({ origIdx }) => selectedRouteIndices.has(origIdx));

  const toggleSelectAllVisibleRoutes = () => {
    setConfirmBulkDeleteRoutes(false);
    setSelectedRouteIndices((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        filteredSortedRoutes.forEach(({ origIdx }) => next.delete(origIdx));
      } else {
        filteredSortedRoutes.forEach(({ origIdx }) => next.add(origIdx));
      }
      return next;
    });
  };

  const resetBulkEditControls = () => {
    setBulkGroupInput('');
    setBulkGroupClear(false);
    setBulkTypeInput('');
    setBulkColor(null);
    setBulkCargoHop('keep');
    setBulkStatus('keep');
    setConfirmBulkDeleteRoutes(false);
  };

  const handleBulkDeleteRoutes = () => {
    if (selectedRouteIndices.size === 0) return;
    const toDelete = new Set(selectedRouteIndices);
    const count = toDelete.size;

    onUpdateDraft((prev) => ({
      ...prev,
      routes: prev.routes.filter((_, idx) => !toDelete.has(idx)),
    }));

    if (editingRouteIdx !== null) {
      if (toDelete.has(editingRouteIdx)) {
        resetRouteForm();
      } else {
        let removedBefore = 0;
        toDelete.forEach((idx) => {
          if (idx < editingRouteIdx) removedBefore += 1;
        });
        if (removedBefore > 0) {
          setEditingRouteIdx(editingRouteIdx - removedBefore);
        }
      }
    }

    setSelectedRouteIndices(new Set());
    resetBulkEditControls();
    onNotify('info', `Deleted ${count} route${count === 1 ? '' : 's'} from draft.`);
  };

  const hasBulkEdits =
    bulkGroupClear ||
    Boolean(bulkGroupInput.trim()) ||
    Boolean(bulkTypeInput.trim()) ||
    bulkColor !== null ||
    bulkCargoHop !== 'keep' ||
    bulkStatus !== 'keep';

  const handleBulkApplyChanges = () => {
    if (selectedRouteIndices.size === 0 || !hasBulkEdits) return;

    const trimmedGroup = bulkGroupInput.trim().slice(0, 48);
    const trimmedType = bulkTypeInput.trim().slice(0, 40);
    const applyGroup = bulkGroupClear || Boolean(trimmedGroup);
    const applyType = Boolean(trimmedType);
    const applyColor = bulkColor !== null && isValidHexColor(bulkColor);
    const applyCargoHop = bulkCargoHop !== 'keep';
    const applyStatus = bulkStatus !== 'keep';
    const count = selectedRouteIndices.size;

    onUpdateDraft((prev) => ({
      ...prev,
      routes: prev.routes.map((r, idx) => {
        if (!selectedRouteIndices.has(idx)) return r;
        const updated: RouteSector = { ...r };

        if (applyGroup) {
          if (bulkGroupClear) delete updated.routeGroup;
          else updated.routeGroup = trimmedGroup;
        }
        if (applyType) {
          updated.type = trimmedType;
        }
        if (applyColor && bulkColor) {
          updated.color = bulkColor;
        }
        if (applyCargoHop) {
          updated.cargoHopping = bulkCargoHop === 'on';
        }
        if (applyStatus) {
          updated.active = bulkStatus === 'active';
        }

        if (applyGroup || applyType) {
          const resolved = resolveFleetForRoute(updated, fleetAircraft);
          if (resolved.source !== 'legacy') {
            return {
              ...updated,
              aircraftTypes: resolved.aircraftTypes,
              registrations: resolved.registrations,
            };
          }
        }
        return updated;
      }),
    }));

    if (editingRouteIdx !== null && selectedRouteIndices.has(editingRouteIdx)) {
      if (applyGroup) setRtRouteGroup(bulkGroupClear ? '' : trimmedGroup);
      if (applyType) setRtType(trimmedType);
      if (applyColor && bulkColor) setRtColor(bulkColor);
      if (applyCargoHop) setRtCargoHopping(bulkCargoHop === 'on');
      if (applyStatus) setRtActive(bulkStatus === 'active' ? 'true' : 'false');
    }

    const changedLabels: string[] = [];
    if (applyGroup) changedLabels.push(bulkGroupClear ? 'cleared Group' : `Group "${trimmedGroup}"`);
    if (applyType) changedLabels.push(`Type "${trimmedType}"`);
    if (applyColor) changedLabels.push('Colour');
    if (applyCargoHop) changedLabels.push(`Cargo Hop ${bulkCargoHop === 'on' ? 'On' : 'Off'}`);
    if (applyStatus) changedLabels.push(bulkStatus === 'active' ? 'Active' : 'Inactive');

    setSelectedRouteIndices(new Set());
    resetBulkEditControls();
    onNotify(
      'success',
      `Updated ${count} route${count === 1 ? '' : 's'}: ${changedLabels.join(', ')}.`,
    );
  };

  const toggleAirportSort = (field: AirportSortField) => {
    if (apSortField === field) {
      setApSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setApSortField(field);
      setApSortDir(field === 'connections' ? 'desc' : 'asc');
    }
  };

  const toggleRouteSort = (field: RouteSortField) => {
    if (rtSortField === field) {
      setRtSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setRtSortField(field);
      setRtSortDir('asc');
    }
  };

  const handleImportJson = async (file: File) => {
    setFormError('');
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      let candidate: unknown = parsed;
      if (parsed && typeof parsed === 'object' && 'payload' in parsed && parsed.payload) {
        candidate = (parsed as { payload: unknown }).payload;
      } else if (Array.isArray(parsed)) {
        candidate = { airports: parsed, routes: draft.routes };
      }

      if (
        !candidate ||
        typeof candidate !== 'object' ||
        (!Array.isArray((candidate as Record<string, unknown>).airports) &&
          !Array.isArray((candidate as Record<string, unknown>).routes))
      ) {
        throw new Error("JSON must contain 'airports' and/or 'routes' arrays.");
      }

      const sanitized = sanitizeNetworkPayload(candidate);
      const hasRoutes = Array.isArray((candidate as Record<string, unknown>).routes);
      onUpdateDraft((prev) => ({
        airports: sanitized.airports,
        routes: hasRoutes ? sanitized.routes : prev.routes,
      }));
      resetAirportForm();
      resetRouteForm();
      onNotify(
        'success',
        `Imported ${sanitized.airports.length} airports and ${
          hasRoutes ? sanitized.routes.length : draft.routes.length
        } routes into draft.`,
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to import JSON backup file.';
      setFormError(msg);
      onNotify('error', msg);
    }
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'deat-route-network-backup.json';
    a.click();
    URL.revokeObjectURL(url);
    onNotify('info', 'Exported network JSON backup.');
  };

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/60 backdrop-blur-[1px] p-1.5 sm:p-2.5"
      onClick={requestClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="editor-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="flex h-[95vh] w-full max-w-[1960px] flex-col overflow-hidden rounded border border-[var(--border-strong)] bg-[var(--surface)] shadow-xl"
      >
        {/* Header */}
        <div
          className={`flex flex-wrap items-center justify-between gap-3 border-b px-4 sm:px-5 py-3 ${
            isStaging
              ? 'border-violet-500/30 bg-violet-500/[0.07] dark:bg-violet-500/[0.12]'
              : 'border-[var(--border)] bg-[var(--surface-alt)]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm p-1 ${
                isStaging ? 'bg-violet-600' : 'bg-[#EE1C25]'
              }`}
            >
              {isStaging ? (
                <GitBranch className="h-3.5 w-3.5 text-white" />
              ) : (
                <img
                  src="./assets/aistudio/deatlogo_5deb94bb.svg"
                  alt="DEAT logo"
                  className="h-full w-full object-contain brightness-0 invert"
                />
              )}
            </span>
            <h2
              id="editor-modal-title"
              className="font-mono text-xs sm:text-sm font-bold uppercase tracking-wider text-[var(--ink)] whitespace-nowrap"
            >
              {isStaging ? 'Network Editor · Staging' : 'Network Editor'}
            </h2>
            {isStaging && stagingRevision && (
              <span className="rounded bg-violet-600/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-violet-700 dark:text-violet-300 whitespace-nowrap">
                rev #{stagingRevision}
              </span>
            )}
            {isDirty ? (
              <span className="font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                · Unsaved draft changes
              </span>
            ) : (
              <span className="font-mono text-[11px] text-[var(--ink-muted)] whitespace-nowrap">
                · Up to date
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
              aria-label="Close Network Editor"
              className="inline-flex h-8 items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 font-mono text-[11px] font-medium text-[var(--ink)] hover:bg-[var(--surface-alt)]"
            >
              <X className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Close</span>
            </button>
          </div>
        </div>

        {/* Staging Soft-Lock Banner */}
        {isLockedOut && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-500/60 bg-amber-500/10 px-4 sm:px-5 py-2.5 text-xs">
            <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 font-medium">
              <Lock className="h-4 w-4 shrink-0" />
              <span>
                Staging is currently being edited by <strong>{lockedByOtherEmail}</strong>. Take
                over the lock to save your changes.
              </span>
            </div>
            {onTakeOverStagingLock && (
              <button
                type="button"
                onClick={onTakeOverStagingLock}
                className="rounded bg-amber-600 px-3 py-1 font-mono text-[11px] font-semibold text-white hover:bg-amber-700"
              >
                Take Over Lock
              </button>
            )}
          </div>
        )}

        {/* Remote Conflict Protection Banner */}
        {remoteConflict && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-500/60 bg-[var(--sandbox-bg)] px-4 sm:px-5 py-2.5 text-xs">
            <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300 font-medium">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                {isStaging
                  ? 'Shared Staging was updated by another admin while you have unsaved edits.'
                  : 'Remote Firestore network was updated while you have unpublished local edits.'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onReloadRemote}
                className="rounded border border-amber-600/60 bg-[var(--surface)] px-2.5 py-1 font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/10"
              >
                Reload Latest
              </button>
              <button
                type="button"
                onClick={onDismissConflict}
                className="rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 font-mono text-[11px] text-[var(--ink)] hover:bg-[var(--surface-alt)]"
              >
                Keep Local Draft
              </button>
            </div>
          </div>
        )}

        {/* Mobile/Tablet Section Tabs (< xl) */}
        <div className="flex xl:hidden border-b border-[var(--border)] bg-[var(--surface-alt)] px-4 pt-2 gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('airports')}
            className={`px-3.5 py-2 font-mono text-xs font-semibold border-b-2 transition-colors ${
              activeTab === 'airports'
                ? 'border-[#EE1C25] text-[var(--ink)]'
                : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]'
            }`}
          >
            Airports &amp; Hubs ({draft.airports.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('routes')}
            className={`px-3.5 py-2 font-mono text-xs font-semibold border-b-2 transition-colors ${
              activeTab === 'routes'
                ? 'border-[#EE1C25] text-[var(--ink)]'
                : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]'
            }`}
          >
            Flight Routes ({draft.routes.length})
          </button>
        </div>

        {/* Main Workspace Split Grid */}
        <div className="flex-1 min-h-0 overflow-hidden p-2.5 sm:p-3 flex flex-col gap-2.5">
          <div className="grid flex-1 min-h-0 grid-cols-1 xl:grid-cols-[minmax(0,0.88fr)_minmax(0,1.12fr)] gap-3">
            {/* AIRPORTS & HUBS SECTION */}
            <section
              className={`${
                activeTab === 'airports' ? 'flex' : 'hidden xl:flex'
              } flex-col min-h-0 rounded border border-[var(--border)] bg-[var(--surface)] p-3 gap-2.5 overflow-hidden`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                    Airports &amp; Hubs{' '}
                    <span className="tabular-nums text-[var(--ink-muted)]">
                      ({draft.airports.length})
                    </span>
                  </h3>
                  {standsSupported && standsCanConnect && !standsConnected && (
                    <button
                      type="button"
                      onClick={handleConnectPilopsForStands}
                      disabled={standsConnecting}
                      title="Connect Pilops via DEAT Loader to load airport stands"
                      className="inline-flex h-5 items-center gap-1 rounded border border-emerald-600/45 bg-emerald-500/10 px-1.5 font-mono text-[9.5px] font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-55"
                    >
                      {standsConnecting ? (
                        <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Link2 className="h-2.5 w-2.5" aria-hidden="true" />
                      )}
                      <span>{standsConnecting ? 'Connecting...' : 'Connect Pilops'}</span>
                    </button>
                  )}
                  {standsSupported && (
                    <button
                      type="button"
                      onClick={handleRefreshStands}
                      disabled={standsLoading}
                      title="Refresh airport stands from DEAT Loader"
                      className="inline-flex h-5 items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface-alt)] px-1.5 font-mono text-[9.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:border-[var(--border-strong)] disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-2.5 w-2.5 ${standsLoading ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>Stands</span>
                    </button>
                  )}
                </div>
                {editingAirportIcao && (
                  <button
                    type="button"
                    onClick={resetAirportForm}
                    className="font-mono text-[11px] font-medium text-[#EE1C25] hover:underline"
                  >
                    Cancel edit ({editingAirportIcao})
                  </button>
                )}
              </div>

              <form
                onSubmit={handleSaveAirport}
                className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 shrink-0"
              >
                <div className="col-span-2 sm:col-span-2 space-y-1">
                  <label
                    htmlFor="ed-ap-city"
                    className="block font-mono text-[10px] font-semibold uppercase text-[var(--ink-muted)]"
                  >
                    City Name
                  </label>
                  <input
                    id="ed-ap-city"
                    type="text"
                    required
                    value={apCity}
                    onChange={(e) => setApCity(e.target.value)}
                    placeholder="e.g. Frankfurt am Main"
                    className="h-9 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-xs text-[var(--ink)] focus:border-[#EE1C25]"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="ed-ap-icao"
                    className="block font-mono text-[10px] font-semibold uppercase text-[var(--ink-muted)]"
                  >
                    ICAO / IATA
                  </label>
                  <input
                    id="ed-ap-icao"
                    type="text"
                    required
                    maxLength={4}
                    value={apIcao}
                    onChange={(e) => setApIcao(e.target.value.toUpperCase())}
                    placeholder="LOWW"
                    className="h-9 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 font-mono text-xs uppercase text-[var(--ink)] focus:border-[#EE1C25]"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="ed-ap-region"
                    className="block font-mono text-[10px] font-semibold uppercase text-[var(--ink-muted)]"
                  >
                    Region
                  </label>
                  <select
                    id="ed-ap-region"
                    value={apContinent}
                    onChange={(e) => setApContinent(e.target.value)}
                    className="h-9 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 text-xs text-[var(--ink)] focus:border-[#EE1C25]"
                  >
                    {CONTINENTS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="ed-ap-lat"
                    className="block font-mono text-[10px] font-semibold uppercase text-[var(--ink-muted)]"
                  >
                    Latitude
                  </label>
                  <input
                    id="ed-ap-lat"
                    type="number"
                    step="0.0001"
                    min={-85}
                    max={85}
                    required
                    value={apLat}
                    onChange={(e) => setApLat(e.target.value)}
                    placeholder="48.1103"
                    className="h-9 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 font-mono text-xs tabular-nums text-[var(--ink)] focus:border-[#EE1C25]"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="ed-ap-lon"
                    className="block font-mono text-[10px] font-semibold uppercase text-[var(--ink-muted)]"
                  >
                    Longitude
                  </label>
                  <input
                    id="ed-ap-lon"
                    type="number"
                    step="0.0001"
                    min={-180}
                    max={180}
                    required
                    value={apLon}
                    onChange={(e) => setApLon(e.target.value)}
                    placeholder="16.5697"
                    className="h-9 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 font-mono text-xs tabular-nums text-[var(--ink)] focus:border-[#EE1C25]"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="ed-ap-role"
                    className="block font-mono text-[10px] font-semibold uppercase text-[var(--ink-muted)]"
                  >
                    Role
                  </label>
                  <select
                    id="ed-ap-role"
                    value={apRole}
                    onChange={(e) => setApRole(e.target.value as 'dest' | 'hub')}
                    className="h-9 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 text-xs text-[var(--ink)] focus:border-[#EE1C25]"
                  >
                    <option value="dest">Airport</option>
                    <option value="hub">Hub</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="ed-ap-status"
                    className="block font-mono text-[10px] font-semibold uppercase text-[var(--ink-muted)]"
                  >
                    Status
                  </label>
                  <select
                    id="ed-ap-status"
                    value={apActive}
                    onChange={(e) => setApActive(e.target.value as 'true' | 'false')}
                    className="h-9 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 text-xs text-[var(--ink)] focus:border-[#EE1C25]"
                  >
                    <option value="true">Active</option>
                    <option value="false">Inactive</option>
                  </select>
                </div>

                <div className="col-span-2 space-y-1">
                  <label
                    htmlFor="ed-ap-remarks"
                    className="block font-mono text-[10px] font-semibold uppercase text-[var(--ink-muted)]"
                  >
                    Internal Remarks (Admin Only)
                  </label>
                  <input
                    id="ed-ap-remarks"
                    type="text"
                    value={apRemarks}
                    onChange={(e) => setApRemarks(e.target.value)}
                    placeholder="Slot constraints, terminal notes..."
                    className="h-9 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-xs text-[var(--ink)] focus:border-[#EE1C25]"
                  />
                </div>

                <div className="col-span-2 flex items-end gap-2">
                  <button
                    type="button"
                    onClick={onStartPinPicker}
                    title="Click on the map to automatically fill latitude, longitude, and region"
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded border border-[var(--border-strong)] bg-[var(--surface-alt)] px-3 font-mono text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--border)]/40 whitespace-nowrap"
                  >
                    <MapPin className="h-3.5 w-3.5 text-[#EE1C25]" />
                    <span>Pick on Map</span>
                  </button>
                  <button
                    type="submit"
                    className="h-9 flex-1 rounded bg-[#EE1C25] px-3 font-mono text-[11px] font-semibold text-white hover:bg-[#cc121a] whitespace-nowrap"
                  >
                    {editingAirportIcao ? 'Update Airport' : 'Add Airport'}
                  </button>
                </div>
              </form>

              {/* Airport Table Search */}
              <div className="relative shrink-0">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--ink-muted)]" />
                <input
                  type="text"
                  value={apSearch}
                  onChange={(e) => setApSearch(e.target.value)}
                  placeholder="Filter airports by city, code, region, or remarks..."
                  className="h-8 w-full rounded border border-[var(--border)] bg-[var(--surface-alt)] pl-8 pr-3 text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:border-[#EE1C25] focus:bg-[var(--surface)]"
                />
              </div>

              {/* Bulk Airport Delete Bar */}
              {selectedAirportIcaos.size > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-red-500/35 bg-red-500/[0.07] px-2.5 py-2 shrink-0">
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--ink)]">
                    <span>
                      {selectedAirportIcaos.size} airport
                      {selectedAirportIcaos.size === 1 ? '' : 's'} selected
                    </span>
                    {selectedAirportLinkedRoutesCount > 0 && (
                      <span className="font-normal text-[var(--err)]">
                        · {selectedAirportLinkedRoutesCount} linked route
                        {selectedAirportLinkedRoutesCount === 1 ? '' : 's'} will also be removed
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {confirmBulkDeleteAirports ? (
                      <>
                        <button
                          type="button"
                          onClick={handleBulkDeleteAirports}
                          className="inline-flex h-7 items-center gap-1 rounded bg-[#EE1C25] px-2.5 font-mono text-[10.5px] font-semibold text-white hover:bg-[#cc121a] whitespace-nowrap"
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>Confirm Delete ({selectedAirportIcaos.size})</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmBulkDeleteAirports(false)}
                          className="h-7 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 font-mono text-[10.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                        >
                          Keep
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmBulkDeleteAirports(true)}
                        className="inline-flex h-7 items-center gap-1 rounded border border-red-500/45 bg-[var(--surface)] px-2.5 font-mono text-[10.5px] font-semibold text-[var(--err)] hover:bg-red-500/10 whitespace-nowrap"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Delete Selected</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAirportIcaos(new Set());
                        setConfirmBulkDeleteAirports(false);
                      }}
                      className="h-7 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 font-mono text-[10.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                    >
                      Clear
                    </button>
                  </div>
                </div>
              )}

              {/* Airport Table */}
              <div
                onScroll={() => {
                  if (standsPopover) setStandsPopover(null);
                }}
                className="flex-1 min-h-[160px] overflow-y-auto overflow-x-auto rounded border border-[var(--border)]"
              >
                <table className="w-full min-w-[568px] sm:min-w-0 table-fixed border-collapse text-xs">
                  <colgroup>
                    <col className="w-[28px]" />
                    <col className="w-[22%]" />
                    <col className="w-[50px]" />
                    <col className="w-[14%]" />
                    <col className="w-[82px]" />
                    <col className="w-[46px]" />
                    <col className="w-[64px]" />
                    <col />
                    <col className="w-[34px]" />
                  </colgroup>
                  <thead className="sticky top-0 z-10 bg-[var(--surface-alt)]">
                    <tr className="border-b border-[var(--border)]">
                      <th className="px-1.5 py-2 text-center">
                        <input
                          type="checkbox"
                          checked={allVisibleAirportsSelected}
                          onChange={toggleSelectAllVisibleAirports}
                          aria-label="Select all visible airports"
                          className="h-3.5 w-3.5 accent-[#EE1C25] cursor-pointer"
                        />
                      </th>
                      {(
                        [
                          ['city', 'City'],
                          ['code', 'Code'],
                          ['region', 'Region'],
                          ['stands', 'Stands'],
                          ['connections', 'Conn.'],
                          ['status', 'Status'],
                        ] as Array<[AirportSortField, string]>
                      ).map(([field, label]) => (
                        <th
                          key={field}
                          className={`px-1.5 py-2 whitespace-nowrap ${
                            field === 'connections' ? 'text-right' : 'text-left'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => toggleAirportSort(field)}
                            title={
                              field === 'connections'
                                ? 'Sort by active connections'
                                : field === 'stands'
                                  ? 'Sort by total stands (Small: grey · Medium: orange · Large: purple)'
                                  : undefined
                            }
                            className={`inline-flex items-center gap-0.5 font-mono text-[10px] font-bold uppercase tracking-wide ${
                              apSortField === field
                                ? 'text-[var(--ink)]'
                                : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                            }`}
                          >
                            <span>{label}</span>
                            {apSortField === field && (
                              <span className="text-[#EE1C25]">
                                {apSortDir === 'desc' ? '▼' : '▲'}
                              </span>
                            )}
                          </button>
                        </th>
                      ))}
                      <th className="px-1.5 py-2 text-left font-mono text-[10px] font-bold uppercase text-[var(--ink-muted)] whitespace-nowrap">
                        Remarks
                      </th>
                      <th className="px-1 py-2 text-center font-mono text-[10px] font-bold uppercase text-[var(--ink-muted)] whitespace-nowrap">
                        <span className="sr-only">Delete</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {filteredSortedAirports.length === 0 ? (
                      <tr>
                        <td
                          colSpan={9}
                          className="px-3 py-6 text-center text-xs text-[var(--ink-muted)]"
                        >
                          {draft.airports.length === 0
                            ? 'No airports in network yet. Add one above or import JSON.'
                            : 'No airports match your filter.'}
                        </td>
                      </tr>
                    ) : (
                      filteredSortedAirports.map((a) => {
                        const isEditing = editingAirportIcao === a.icao;
                        const isChecked = selectedAirportIcaos.has(a.icao);
                        const cityName = formatCityName(a.city);
                        const connCount = activeConnectionCounts.get(a.icao) || 0;
                        const standSummary = standsByAirport[a.icao];
                        const standCounts = standSummary?.counts ?? {
                          SMALL: 0,
                          MEDIUM: 0,
                          LARGE: 0,
                          total: 0,
                        };
                        return (
                          <tr
                            key={a.icao}
                            onClick={() => handleSelectAirportRow(a)}
                            className={`cursor-pointer transition-colors ${
                              isEditing
                                ? 'bg-red-500/8 dark:bg-red-500/15'
                                : isChecked
                                  ? 'bg-red-500/[0.06]'
                                  : 'hover:bg-[var(--surface-alt)]'
                            }`}
                          >
                            <td
                              className="px-1.5 py-1.5 text-center"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleSelectAirport(a.icao)}
                                aria-label={`Select ${cityName} (${a.icao})`}
                                className="h-3.5 w-3.5 accent-[#EE1C25] cursor-pointer"
                              />
                            </td>
                            <td
                              className="px-1.5 py-1.5 font-semibold text-[var(--ink)] truncate"
                              title={cityName}
                            >
                              {cityName}
                            </td>
                            <td className="px-1.5 py-1.5 font-mono text-[11px] tabular-nums text-[var(--ink-secondary)] whitespace-nowrap">
                              {a.icao}
                            </td>
                            <td
                              className="px-1.5 py-1.5 text-[var(--ink-secondary)] truncate"
                              title={a.continent}
                            >
                              {a.continent}
                            </td>
                            <td className="px-1.5 py-1.5 whitespace-nowrap">
                              {standsLoaded ? (
                                <div
                                  onMouseEnter={(e) =>
                                    openStandsPopover(a.icao, cityName, null, e.currentTarget)
                                  }
                                  onMouseLeave={scheduleCloseStandsPopover}
                                  className="inline-flex items-center gap-1.5 rounded px-1 py-0.5 font-mono text-[11px] font-bold tabular-nums hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors"
                                >
                                  {(['SMALL', 'MEDIUM', 'LARGE'] as StandSize[]).map((sz) => {
                                    const val = standCounts[sz];
                                    const meta = STAND_SIZE_META[sz];
                                    return (
                                      <span
                                        key={sz}
                                        onMouseEnter={(e) => {
                                          const parent = e.currentTarget.parentElement ?? e.currentTarget;
                                          openStandsPopover(a.icao, cityName, sz, parent);
                                        }}
                                        className={`min-w-[14px] text-center ${
                                          val > 0 ? meta.countClass : meta.zeroClass
                                        }`}
                                      >
                                        {val}
                                      </span>
                                    );
                                  })}
                                </div>
                              ) : (
                                <span className="font-mono text-[11px] text-[var(--ink-muted)]">
                                  {standsLoading ? '…' : '—'}
                                </span>
                              )}
                            </td>
                            <td
                              className={`px-1.5 py-1.5 text-right font-mono text-[11px] tabular-nums whitespace-nowrap ${
                                connCount > 0
                                  ? 'font-semibold text-[var(--ink)]'
                                  : 'text-[var(--ink-muted)]'
                              }`}
                              title={`${connCount} active ${connCount === 1 ? 'connection' : 'connections'}`}
                            >
                              {connCount}
                            </td>
                            <td className="px-1.5 py-1.5 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleAirportActive(a.icao);
                                }}
                                className={`rounded border border-[var(--border)] px-1.5 py-0.5 font-mono text-[10px] font-semibold hover:bg-[var(--surface)] ${
                                  a.active === false
                                    ? 'text-[var(--ink-muted)]'
                                    : 'text-[var(--ok)]'
                                }`}
                              >
                                {a.active === false ? 'Inactive' : 'Active'}
                              </button>
                            </td>
                            <td
                              className="px-1.5 py-1.5 truncate text-[var(--ink-muted)]"
                              title={a.remarks}
                            >
                              {a.remarks || '—'}
                            </td>
                            <td className="px-1 py-1.5 text-center whitespace-nowrap">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteAirport(a.icao);
                                }}
                                title={`Delete ${cityName} (${a.icao})`}
                                aria-label={`Delete ${cityName} (${a.icao})`}
                                className="inline-flex h-6 w-6 items-center justify-center rounded border border-red-500/35 text-[var(--err)] hover:bg-red-500/10 transition-colors"
                              >
                                <X className="h-3.5 w-3.5" aria-hidden="true" />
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

            {/* FLIGHT ROUTES SECTION */}
            <section
              className={`${
                activeTab === 'routes' ? 'flex' : 'hidden xl:flex'
              } flex-col min-h-0 rounded border border-[var(--border)] bg-[var(--surface)] p-3 gap-2.5 overflow-hidden`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                    Flight Routes{' '}
                    <span className="tabular-nums text-[var(--ink-muted)]">
                      ({draft.routes.length})
                    </span>
                  </h3>
                  <span
                    className="rounded border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums"
                    title="Routes automatically populated from Aircraft Editor assignments"
                  >
                    Fleet Auto: {fleetSyncStats.fleetManagedCount}
                  </span>
                  {fleetSyncStats.legacyCount > 0 && (
                    <span
                      className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-700 dark:text-amber-400 tabular-nums"
                      title="Routes still using manual aircraft/registration values until matched by a Fleet assignment"
                    >
                      Legacy: {fleetSyncStats.legacyCount}
                    </span>
                  )}
                </div>
                {editingRouteIdx !== null && (
                  <button
                    type="button"
                    onClick={resetRouteForm}
                    className="font-mono text-[11px] font-medium text-[#EE1C25] hover:underline"
                  >
                    Cancel edit
                  </button>
                )}
              </div>

              <datalist id="ed-rt-groups-list">
                {knownRouteGroups.map((group) => (
                  <option key={group} value={group} />
                ))}
              </datalist>
              <datalist id="ed-rt-types-list">
                {knownRouteTypes.map((type) => (
                  <option key={type} value={type} />
                ))}
              </datalist>

              <form
                onSubmit={handleSaveRoute}
                className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 shrink-0"
              >
                <div className="col-span-1 sm:col-span-2 space-y-1">
                  <label
                    htmlFor="ed-rt-origin"
                    className="block font-mono text-[10px] font-semibold uppercase text-[var(--ink-muted)]"
                  >
                    Origin
                  </label>
                  <select
                    id="ed-rt-origin"
                    required
                    value={rtOrigin}
                    onChange={(e) => setRtOrigin(e.target.value)}
                    className="h-9 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 text-xs text-[var(--ink)] focus:border-[#EE1C25]"
                  >
                    {dropdownAirports.length === 0 ? (
                      <option value="">Add airports first</option>
                    ) : (
                      dropdownAirports.map((a) => (
                        <option key={a.icao} value={a.icao}>
                          {formatCityName(a.city)} ({a.icao})
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div className="col-span-1 sm:col-span-2 space-y-1">
                  <label
                    htmlFor="ed-rt-dest"
                    className="block font-mono text-[10px] font-semibold uppercase text-[var(--ink-muted)]"
                  >
                    Destination
                  </label>
                  <select
                    id="ed-rt-dest"
                    required
                    value={rtDest}
                    onChange={(e) => setRtDest(e.target.value)}
                    className="h-9 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 text-xs text-[var(--ink)] focus:border-[#EE1C25]"
                  >
                    {dropdownAirports.length === 0 ? (
                      <option value="">Add airports first</option>
                    ) : (
                      dropdownAirports.map((a) => (
                        <option key={a.icao} value={a.icao}>
                          {formatCityName(a.city)} ({a.icao})
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div className="col-span-1 sm:col-span-2 space-y-1">
                  <label
                    htmlFor="ed-rt-type"
                    className="block font-mono text-[10px] font-semibold uppercase text-[var(--ink-muted)]"
                  >
                    Type (Public)
                  </label>
                  <input
                    id="ed-rt-type"
                    type="text"
                    required
                    list="ed-rt-types-list"
                    value={rtType}
                    onChange={(e) => setRtType(e.target.value)}
                    placeholder="Scheduled, Cargo, Charter..."
                    className="h-9 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-xs text-[var(--ink)] focus:border-[#EE1C25]"
                  />
                </div>

                <div className="col-span-1 sm:col-span-2 space-y-1">
                  <label
                    htmlFor="ed-rt-group"
                    className="flex items-center justify-between font-mono text-[10px] font-semibold uppercase text-violet-700 dark:text-violet-400"
                  >
                    <span>Route Group (Internal)</span>
                    <span className="font-normal text-[9.5px] text-[var(--ink-muted)]">
                      Overrides Type
                    </span>
                  </label>
                  <div className="relative">
                    <input
                      id="ed-rt-group"
                      type="text"
                      list="ed-rt-groups-list"
                      value={rtRouteGroup}
                      onChange={(e) => setRtRouteGroup(e.target.value)}
                      placeholder="Optional, e.g. EU-Short-Haul, Cargo-Heavy"
                      className="h-9 w-full rounded border border-violet-500/45 bg-[var(--surface)] px-2.5 pr-7 text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:border-violet-600"
                    />
                    {rtRouteGroup && (
                      <button
                        type="button"
                        onClick={() => setRtRouteGroup('')}
                        aria-label="Clear Route Group"
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Live Fleet Assignment Resolution Preview */}
                {formFleetResolution.source !== 'legacy' && (
                  <div
                    className={`col-span-2 sm:col-span-4 rounded border px-2.5 py-2 space-y-1 ${
                      formFleetResolution.source === 'group'
                        ? 'border-violet-500/35 bg-violet-500/8'
                        : 'border-emerald-500/35 bg-emerald-500/8'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 font-mono text-[10.5px] font-bold uppercase ${
                          formFleetResolution.source === 'group'
                            ? 'text-violet-700 dark:text-violet-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        <Plane className="h-3 w-3" />
                        <span>
                          Fleet Auto ·{' '}
                          {formFleetResolution.source === 'group'
                            ? `Group "${rtRouteGroup.trim()}"`
                            : `Type "${rtType.trim() || 'Scheduled'}"`}
                        </span>
                      </span>
                      <span className="font-mono text-[10px] text-[var(--ink-muted)] tabular-nums">
                        {formFleetResolution.matchedAircraft.length} aircraft · synced for DEAT Loader
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                      <div className="truncate" title={formFleetResolution.aircraftTypes.join(', ')}>
                        <span className="font-mono text-[10px] uppercase text-[var(--ink-muted)] mr-1.5">
                          Types:
                        </span>
                        <span className="font-mono text-[var(--ink)]">
                          {formFleetResolution.aircraftTypes.join(', ')}
                        </span>
                      </div>
                      <div className="truncate" title={formFleetResolution.registrations.join(', ')}>
                        <span className="font-mono text-[10px] uppercase text-[var(--ink-muted)] mr-1.5">
                          Regs:
                        </span>
                        <span className="font-mono text-[var(--ink)]">
                          {formFleetResolution.registrations.join(', ')}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                <div className="space-y-1">
                  <label
                    htmlFor="ed-rt-status"
                    className="block font-mono text-[10px] font-semibold uppercase text-[var(--ink-muted)]"
                  >
                    Status
                  </label>
                  <select
                    id="ed-rt-status"
                    value={rtActive}
                    onChange={(e) => setRtActive(e.target.value as 'true' | 'false')}
                    className="h-9 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 text-xs text-[var(--ink)] focus:border-[#EE1C25]"
                  >
                    <option value="true">Active</option>
                    <option value="false">Inactive</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="ed-rt-color"
                    className="block font-mono text-[10px] font-semibold uppercase text-[var(--ink-muted)]"
                  >
                    Color
                  </label>
                  <div className="flex h-9 items-center gap-1.5">
                    <input
                      id="ed-rt-color"
                      type="color"
                      value={rtColor}
                      onChange={(e) => setRtColor(e.target.value)}
                      className="h-8 w-8 cursor-pointer rounded border border-[var(--border-strong)] bg-transparent p-0.5 shrink-0"
                    />
                    <div className="flex items-center gap-1">
                      {SANDBOX_COLOR_PRESETS.slice(0, 4).map((p) => (
                        <button
                          key={p.hex}
                          type="button"
                          onClick={() => setRtColor(p.hex)}
                          title={p.label}
                          aria-label={`Set route color ${p.label}`}
                          className="h-4 w-4 rounded-sm border border-black/20"
                          style={{ backgroundColor: p.hex }}
                        />
                      ))}
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="block font-mono text-[10px] font-semibold uppercase text-[var(--ink-muted)]">
                    Cargo Hopping
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={rtCargoHopping}
                    onClick={() => setRtCargoHopping((prev) => !prev)}
                    className="flex h-9 w-full items-center justify-between gap-2 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-xs text-[var(--ink)] hover:bg-[var(--surface-alt)] transition-colors"
                  >
                    <span className="font-mono text-[11px] font-medium">
                      {rtCargoHopping ? 'On' : 'Off'}
                    </span>
                    <span
                      className={`inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors shrink-0 ${
                        rtCargoHopping
                          ? 'bg-amber-600 justify-end'
                          : 'bg-[var(--border-strong)] justify-start'
                      }`}
                    >
                      <span className="h-3 w-3 rounded-full bg-white" />
                    </span>
                  </button>
                </div>

                <div className="flex items-end">
                  <button
                    type="submit"
                    className="h-9 w-full rounded bg-[#EE1C25] px-3 font-mono text-[11px] font-semibold text-white hover:bg-[#cc121a] whitespace-nowrap"
                  >
                    {editingRouteIdx !== null ? 'Update Route' : 'Add Route'}
                  </button>
                </div>

                <div className="col-span-2 sm:col-span-4 space-y-1">
                  <label
                    htmlFor="ed-rt-remarks"
                    className="block font-mono text-[10px] font-semibold uppercase text-[var(--ink-muted)]"
                  >
                    Internal Remarks (Admin Only)
                  </label>
                  <input
                    id="ed-rt-remarks"
                    type="text"
                    value={rtRemarks}
                    onChange={(e) => setRtRemarks(e.target.value)}
                    placeholder="Traffic rights, seasonality..."
                    className="h-9 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-xs text-[var(--ink)] focus:border-[#EE1C25]"
                  />
                </div>
              </form>

              {/* Route Table Search + Group Filter */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--ink-muted)]" />
                  <input
                    type="text"
                    value={rtSearch}
                    onChange={(e) => setRtSearch(e.target.value)}
                    placeholder="Filter routes by origin, dest, group, aircraft, reg, type..."
                    className="h-8 w-full rounded border border-[var(--border)] bg-[var(--surface-alt)] pl-8 pr-3 text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:border-[#EE1C25] focus:bg-[var(--surface)]"
                  />
                </div>
                <select
                  value={rtGroupFilter}
                  onChange={(e) => setRtGroupFilter(e.target.value)}
                  aria-label="Filter routes by group or fleet status"
                  className="h-8 rounded border border-[var(--border)] bg-[var(--surface-alt)] px-2 font-mono text-[11px] text-[var(--ink)] focus:border-violet-600 focus:bg-[var(--surface)]"
                >
                  <option value="all">All routes ({draft.routes.length})</option>
                  <option value="__fleet__">Fleet Auto ({fleetSyncStats.fleetManagedCount})</option>
                  <option value="__legacy__">Legacy Only ({fleetSyncStats.legacyCount})</option>
                  <option value="__nogroup__">No Route Group</option>
                  {knownRouteGroups.map((g) => (
                    <option key={g} value={g}>
                      Group: {g}
                    </option>
                  ))}
                </select>
              </div>

              {/* Bulk Route Editor Toolbar */}
              {selectedRouteIndices.size > 0 && (
                <div className="rounded border border-violet-500/40 bg-violet-500/10 p-2.5 space-y-2 shrink-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-violet-700 dark:text-violet-300">
                      <Tags className="h-3.5 w-3.5" />
                      <span>
                        Bulk edit {selectedRouteIndices.size} route
                        {selectedRouteIndices.size === 1 ? '' : 's'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!hasBulkEdits}
                        onClick={handleBulkApplyChanges}
                        className="h-7 rounded bg-violet-600 px-3 font-mono text-[10.5px] font-semibold text-white hover:bg-violet-700 disabled:opacity-45 transition-colors"
                      >
                        Apply Changes
                      </button>
                      {confirmBulkDeleteRoutes ? (
                        <>
                          <button
                            type="button"
                            onClick={handleBulkDeleteRoutes}
                            className="inline-flex h-7 items-center gap-1 rounded bg-[#EE1C25] px-2.5 font-mono text-[10.5px] font-semibold text-white hover:bg-[#cc121a] whitespace-nowrap"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Confirm Delete ({selectedRouteIndices.size})</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmBulkDeleteRoutes(false)}
                            className="h-7 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 font-mono text-[10.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                          >
                            Keep
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmBulkDeleteRoutes(true)}
                          className="inline-flex h-7 items-center gap-1 rounded border border-red-500/45 bg-[var(--surface)] px-2.5 font-mono text-[10.5px] font-semibold text-[var(--err)] hover:bg-red-500/10 whitespace-nowrap"
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>Delete ({selectedRouteIndices.size})</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedRouteIndices(new Set());
                          resetBulkEditControls();
                        }}
                        className="h-7 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 font-mono text-[10.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {/* Bulk Group */}
                    <div className="space-y-0.5">
                      <div className="flex items-center justify-between">
                        <label
                          htmlFor="bulk-rt-group"
                          className="font-mono text-[9.5px] font-semibold uppercase text-[var(--ink-muted)]"
                        >
                          Group
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setBulkGroupClear((prev) => {
                              const next = !prev;
                              if (next) setBulkGroupInput('');
                              return next;
                            });
                          }}
                          className={`font-mono text-[9.5px] font-semibold hover:underline ${
                            bulkGroupClear
                              ? 'text-[#EE1C25]'
                              : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                          }`}
                        >
                          {bulkGroupClear ? 'Will clear' : 'Clear'}
                        </button>
                      </div>
                      <input
                        id="bulk-rt-group"
                        type="text"
                        list="ed-rt-groups-list"
                        disabled={bulkGroupClear}
                        value={bulkGroupInput}
                        onChange={(e) => setBulkGroupInput(e.target.value)}
                        placeholder={bulkGroupClear ? 'Clearing group...' : 'Unchanged'}
                        className="h-7 w-full rounded border border-violet-500/40 bg-[var(--surface)] px-2 text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:border-violet-600 disabled:opacity-55"
                      />
                    </div>

                    {/* Bulk Type */}
                    <div className="space-y-0.5">
                      <label
                        htmlFor="bulk-rt-type"
                        className="block font-mono text-[9.5px] font-semibold uppercase text-[var(--ink-muted)]"
                      >
                        Type
                      </label>
                      <input
                        id="bulk-rt-type"
                        type="text"
                        list="ed-rt-types-list"
                        value={bulkTypeInput}
                        onChange={(e) => setBulkTypeInput(e.target.value)}
                        placeholder="Unchanged"
                        className="h-7 w-full rounded border border-violet-500/40 bg-[var(--surface)] px-2 text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:border-violet-600"
                      />
                    </div>

                    {/* Bulk Colour */}
                    <div className="space-y-0.5">
                      <div className="flex items-center justify-between">
                        <label
                          htmlFor="bulk-rt-color"
                          className="font-mono text-[9.5px] font-semibold uppercase text-[var(--ink-muted)]"
                        >
                          Colour
                        </label>
                        {bulkColor && (
                          <button
                            type="button"
                            onClick={() => setBulkColor(null)}
                            className="font-mono text-[9.5px] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:underline"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                      <div className="flex h-7 items-center gap-1 rounded border border-violet-500/40 bg-[var(--surface)] px-1.5">
                        <input
                          id="bulk-rt-color"
                          type="color"
                          value={bulkColor ?? DEFAULT_ROUTE_COLOR}
                          onChange={(e) => setBulkColor(e.target.value)}
                          title={bulkColor ? `Selected: ${bulkColor}` : 'Pick a colour to apply'}
                          className={`h-5 w-5 cursor-pointer rounded border border-[var(--border-strong)] bg-transparent p-0 shrink-0 ${
                            bulkColor ? 'opacity-100' : 'opacity-45'
                          }`}
                        />
                        <div className="flex items-center gap-1">
                          {SANDBOX_COLOR_PRESETS.slice(0, 4).map((p) => (
                            <button
                              key={p.hex}
                              type="button"
                              onClick={() => setBulkColor(p.hex)}
                              title={`Set colour: ${p.label}`}
                              aria-label={`Bulk set route colour ${p.label}`}
                              className={`h-3.5 w-3.5 rounded-sm border transition-transform ${
                                bulkColor?.toLowerCase() === p.hex.toLowerCase()
                                  ? 'scale-110 border-[var(--ink)] ring-1 ring-[var(--ink)]'
                                  : 'border-black/20 hover:scale-105'
                              }`}
                              style={{ backgroundColor: p.hex }}
                            />
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Bulk Cargo Hop */}
                    <div className="space-y-0.5">
                      <label
                        htmlFor="bulk-rt-cargo"
                        className="block font-mono text-[9.5px] font-semibold uppercase text-[var(--ink-muted)]"
                      >
                        Cargo Hop
                      </label>
                      <select
                        id="bulk-rt-cargo"
                        value={bulkCargoHop}
                        onChange={(e) => setBulkCargoHop(e.target.value as 'keep' | 'on' | 'off')}
                        className="h-7 w-full rounded border border-violet-500/40 bg-[var(--surface)] px-1.5 text-xs text-[var(--ink)] focus:border-violet-600"
                      >
                        <option value="keep">Unchanged</option>
                        <option value="on">On</option>
                        <option value="off">Off</option>
                      </select>
                    </div>

                    {/* Bulk Status */}
                    <div className="space-y-0.5">
                      <label
                        htmlFor="bulk-rt-status"
                        className="block font-mono text-[9.5px] font-semibold uppercase text-[var(--ink-muted)]"
                      >
                        Status
                      </label>
                      <select
                        id="bulk-rt-status"
                        value={bulkStatus}
                        onChange={(e) =>
                          setBulkStatus(e.target.value as 'keep' | 'active' | 'inactive')
                        }
                        className="h-7 w-full rounded border border-violet-500/40 bg-[var(--surface)] px-1.5 text-xs text-[var(--ink)] focus:border-violet-600"
                      >
                        <option value="keep">Unchanged</option>
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {/* Route Table */}
              <div className="flex-1 min-h-[160px] overflow-y-auto overflow-x-auto rounded border border-[var(--border)]">
                <table className="w-full min-w-[920px] table-fixed border-collapse text-xs">
                  <colgroup>
                    <col className="w-[28px]" />
                    <col className="w-[24px]" />
                    <col className="w-[14%]" />
                    <col className="w-[14%]" />
                    <col className="w-[11%]" />
                    <col className="w-[14%]" />
                    <col className="w-[11%]" />
                    <col className="w-[70px]" />
                    <col className="w-[74px]" />
                    <col className="w-[62px]" />
                    <col />
                    <col className="w-[34px]" />
                  </colgroup>
                  <thead className="sticky top-0 z-10 bg-[var(--surface-alt)]">
                    <tr className="border-b border-[var(--border)]">
                      <th className="px-1.5 py-2 text-center">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={toggleSelectAllVisibleRoutes}
                          aria-label="Select all visible routes"
                          className="h-3.5 w-3.5 cursor-pointer accent-violet-600"
                        />
                      </th>
                      {(
                        [
                          ['color', ''],
                          ['origin', 'Origin'],
                          ['dest', 'Destination'],
                          ['routeGroup', 'Group'],
                          ['aircraft', 'Aircraft'],
                          ['registrations', 'Regs'],
                          ['type', 'Type'],
                          ['cargoHopping', 'Cargo Hop'],
                          ['status', 'Status'],
                        ] as Array<[RouteSortField, string]>
                      ).map(([field, label]) => (
                        <th
                          key={field}
                          className={`${field === 'color' ? 'px-1 text-center' : 'px-1.5 text-left'} py-2 whitespace-nowrap`}
                        >
                          <button
                            type="button"
                            onClick={() => toggleRouteSort(field)}
                            title={
                              field === 'color'
                                ? 'Sort by route color'
                                : field === 'routeGroup'
                                  ? 'Sort by internal Route Group'
                                  : field === 'cargoHopping'
                                    ? 'Sort by Cargo Hopping'
                                    : undefined
                            }
                            className={`inline-flex items-center gap-0.5 font-mono text-[10px] font-bold uppercase tracking-wide ${
                              rtSortField === field
                                ? 'text-[var(--ink)]'
                                : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                            }`}
                          >
                            <span>{label || '●'}</span>
                            {rtSortField === field && (
                              <span className="text-[#EE1C25]">
                                {rtSortDir === 'desc' ? '▼' : '▲'}
                              </span>
                            )}
                          </button>
                        </th>
                      ))}
                      <th className="px-1.5 py-2 text-left font-mono text-[10px] font-bold uppercase text-[var(--ink-muted)] whitespace-nowrap">
                        Remarks
                      </th>
                      <th className="px-1 py-2 text-center font-mono text-[10px] font-bold uppercase text-[var(--ink-muted)] whitespace-nowrap">
                        <span className="sr-only">Delete</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {filteredSortedRoutes.length === 0 ? (
                      <tr>
                        <td
                          colSpan={12}
                          className="px-3 py-6 text-center text-xs text-[var(--ink-muted)]"
                        >
                          {draft.routes.length === 0
                            ? 'No flight routes defined yet.'
                            : 'No flight routes match your filter.'}
                        </td>
                      </tr>
                    ) : (
                      filteredSortedRoutes.map(({ r, origIdx, resolution }) => {
                        const o = airportMap.get(r.origin);
                        const d = airportMap.get(r.dest);
                        const isEditing = editingRouteIdx === origIdx;
                        const isSelected = selectedRouteIndices.has(origIdx);
                        const originCity = o ? formatCityName(o.city) : r.origin;
                        const destCity = d ? formatCityName(d.city) : r.dest;
                        const aircraftFull = resolution.aircraftTypes.join(', ');
                        const aircraftSummary =
                          resolution.aircraftTypes.length > 1
                            ? `${resolution.aircraftTypes[0]} +${resolution.aircraftTypes.length - 1}`
                            : aircraftFull;
                        const regList = resolution.registrations;
                        const regFull = regList.join(', ');
                        const regSummary =
                          regList.length > 2
                            ? `${regList.slice(0, 2).join(', ')} +${regList.length - 2}`
                            : regFull;
                        return (
                          <tr
                            key={`${r.origin}-${r.dest}-${origIdx}`}
                            onClick={() => handleSelectRouteRow(r, origIdx)}
                            className={`cursor-pointer transition-colors ${
                              isEditing
                                ? 'bg-red-500/8 dark:bg-red-500/15'
                                : isSelected
                                  ? 'bg-violet-500/8 dark:bg-violet-500/15'
                                  : 'hover:bg-[var(--surface-alt)]'
                            }`}
                          >
                            <td
                              className="px-1.5 py-1.5 text-center"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelectRoute(origIdx)}
                                aria-label={`Select route ${r.origin} to ${r.dest}`}
                                className="h-3.5 w-3.5 cursor-pointer accent-violet-600"
                              />
                            </td>
                            <td className="px-1 py-1.5 text-center whitespace-nowrap">
                              <span
                                className="inline-block h-2.5 w-2.5 rounded-full align-middle"
                                style={{
                                  backgroundColor: r.color || DEFAULT_ROUTE_COLOR,
                                  opacity: r.active === false ? 0.45 : 1,
                                }}
                                title={r.color || DEFAULT_ROUTE_COLOR}
                              />
                            </td>
                            <td
                              className="px-1.5 py-1.5 truncate whitespace-nowrap"
                              title={`${originCity} (${r.origin})`}
                            >
                              <span className="font-semibold text-[var(--ink)]">
                                {originCity}
                              </span>{' '}
                              <span className="font-mono text-[10px] text-[var(--ink-muted)]">
                                ({r.origin})
                              </span>
                            </td>
                            <td
                              className="px-1.5 py-1.5 truncate whitespace-nowrap"
                              title={`${destCity} (${r.dest})`}
                            >
                              <span className="font-semibold text-[var(--ink)]">
                                {destCity}
                              </span>{' '}
                              <span className="font-mono text-[10px] text-[var(--ink-muted)]">
                                ({r.dest})
                              </span>
                            </td>
                            <td
                              className="px-1.5 py-1.5 truncate whitespace-nowrap"
                              title={r.routeGroup || 'No Route Group (uses Type)'}
                            >
                              {r.routeGroup ? (
                                <span
                                  className={`inline-block max-w-full truncate rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                    resolution.source === 'group'
                                      ? 'border-violet-500/40 bg-violet-500/12 text-violet-700 dark:text-violet-300'
                                      : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                                  }`}
                                >
                                  {r.routeGroup}
                                </span>
                              ) : (
                                <span className="font-mono text-[10px] text-[var(--ink-muted)]">
                                  —
                                </span>
                              )}
                            </td>
                            <td
                              className="px-1.5 py-1.5 font-mono text-[10.5px] text-[var(--ink-secondary)] whitespace-nowrap truncate"
                              title={`${
                                resolution.source === 'group'
                                  ? `Fleet Auto (Group: ${r.routeGroup})`
                                  : resolution.source === 'type'
                                    ? `Fleet Auto (Type: ${r.type})`
                                    : 'Legacy Manual'
                              }: ${aircraftFull}`}
                            >
                              <span
                                className={`mr-1 inline-block rounded px-1 py-0.5 text-[9px] font-bold uppercase align-middle ${
                                  resolution.source === 'group'
                                    ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300'
                                    : resolution.source === 'type'
                                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                                }`}
                              >
                                {resolution.source === 'legacy' ? 'LEG' : 'AUTO'}
                              </span>
                              <span>{aircraftSummary}</span>
                            </td>
                            <td
                              className="px-1.5 py-1.5 font-mono text-[10.5px] text-[var(--ink-secondary)] whitespace-nowrap truncate"
                              title={regFull || undefined}
                            >
                              {regSummary || '—'}
                            </td>
                            <td
                              className="px-1.5 py-1.5 font-mono text-[10.5px] text-[var(--ink-secondary)] whitespace-nowrap truncate"
                              title={r.type}
                            >
                              {r.type}
                            </td>
                            <td className="px-1.5 py-1.5 whitespace-nowrap">
                              <button
                                type="button"
                                role="switch"
                                aria-checked={Boolean(r.cargoHopping)}
                                aria-label={`Toggle Cargo Hopping for ${r.origin} to ${r.dest}`}
                                title={r.cargoHopping ? 'Cargo Hopping: On' : 'Cargo Hopping: Off'}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleRouteCargoHopping(origIdx);
                                }}
                                className="inline-flex items-center gap-1.5 rounded border border-[var(--border)] px-1.5 py-0.5 hover:bg-[var(--surface)] transition-colors"
                              >
                                <span
                                  className={`inline-flex h-3.5 w-6 items-center rounded-full p-0.5 transition-colors shrink-0 ${
                                    r.cargoHopping
                                      ? 'bg-amber-600 justify-end'
                                      : 'bg-[var(--border-strong)] justify-start'
                                  }`}
                                >
                                  <span className="h-2.5 w-2.5 rounded-full bg-white" />
                                </span>
                                <span
                                  className={`font-mono text-[10px] font-semibold ${
                                    r.cargoHopping
                                      ? 'text-amber-700 dark:text-amber-400'
                                      : 'text-[var(--ink-muted)]'
                                  }`}
                                >
                                  {r.cargoHopping ? 'On' : 'Off'}
                                </span>
                              </button>
                            </td>
                            <td className="px-1.5 py-1.5 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleRouteActive(origIdx);
                                }}
                                className={`rounded border border-[var(--border)] px-1.5 py-0.5 font-mono text-[10px] font-semibold hover:bg-[var(--surface)] ${
                                  r.active === false
                                    ? 'text-[var(--ink-muted)]'
                                    : 'text-[var(--ok)]'
                                }`}
                              >
                                {r.active === false ? 'Inactive' : 'Active'}
                              </button>
                            </td>
                            <td
                              className="px-1.5 py-1.5 truncate whitespace-nowrap text-[var(--ink-muted)]"
                              title={r.remarks}
                            >
                              {r.remarks || '—'}
                            </td>
                            <td className="px-1 py-1.5 text-center whitespace-nowrap">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteRoute(origIdx);
                                }}
                                title={`Delete route ${r.origin} to ${r.dest}`}
                                aria-label={`Delete route ${r.origin} to ${r.dest}`}
                                className="inline-flex h-6 w-6 items-center justify-center rounded border border-red-500/35 text-[var(--err)] hover:bg-red-500/10 transition-colors"
                              >
                                <X className="h-3.5 w-3.5" aria-hidden="true" />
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

          {formError && (
            <div role="alert" className="font-mono text-xs text-[var(--err)] px-1">
              {formError}
            </div>
          )}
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
                if (file) handleImportJson(file);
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
                onClick={onDiscardDraft}
                className="inline-flex h-9 items-center gap-1.5 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-3 font-mono text-[11px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Discard Draft</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {isStaging && onChangeStagingSaveNote && (
              <input
                type="text"
                value={stagingSaveNote}
                onChange={(e) => onChangeStagingSaveNote(e.target.value)}
                placeholder="Handoff note (optional)..."
                aria-label="Staging handoff note"
                className="h-9 w-48 sm:w-56 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:border-violet-600 focus:outline-none"
              />
            )}
            {!firebaseReady && !isStaging && (
              <span className="hidden md:inline font-mono text-[11px] text-[var(--ink-muted)]">
                Local preview · replace firebase-config.js for live sync
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 font-mono text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-alt)] transition-colors whitespace-nowrap"
            >
              Close
            </button>
            <button
              type="button"
              disabled={publishing || !isDirty || isLockedOut}
              onClick={onPublish}
              className={`h-9 rounded px-4 font-mono text-xs font-semibold text-white disabled:opacity-45 transition-colors whitespace-nowrap ${
                isStaging
                  ? 'bg-violet-600 hover:bg-violet-700'
                  : 'bg-[#EE1C25] hover:bg-[#cc121a]'
              }`}
            >
              {publishing
                ? isStaging
                  ? 'Saving to Staging...'
                  : 'Publishing...'
                : isStaging
                  ? 'Save to Staging'
                  : firebaseReady
                    ? 'Publish to Firebase'
                    : 'Apply Changes'}
            </button>
          </div>
        </div>
      </div>

      {/* Floating Stands Expiry Hover Window */}
      {standsPopover && (() => {
        const summary = standsByAirport[standsPopover.icao];
        const counts = summary?.counts ?? { SMALL: 0, MEDIUM: 0, LARGE: 0, total: 0 };
        const sortedStands = sortStandsBySizeAndExpiry(summary?.stands ?? []);

        const popoverWidth = 310;
        const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280;
        const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
        const left = Math.min(
          Math.max(12, standsPopover.anchorRect.left - 24),
          Math.max(12, viewportW - popoverWidth - 12),
        );
        const spaceBelow = viewportH - standsPopover.anchorRect.bottom - 14;
        const openAbove = spaceBelow < 220 && standsPopover.anchorRect.top > 220;
        const posStyle: React.CSSProperties = openAbove
          ? {
              left,
              bottom: viewportH - standsPopover.anchorRect.top + 6,
              width: popoverWidth,
            }
          : {
              left,
              top: standsPopover.anchorRect.bottom + 6,
              width: popoverWidth,
            };

        return (
          <div
            role="tooltip"
            style={posStyle}
            onMouseEnter={cancelCloseStandsPopover}
            onMouseLeave={scheduleCloseStandsPopover}
            className="fixed z-[140] overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] shadow-xl text-xs"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2">
              <div className="min-w-0 truncate">
                <span className="font-mono text-[11px] font-bold text-[var(--ink)]">
                  {standsPopover.icao}
                </span>
                <span className="ml-1.5 text-[11px] text-[var(--ink-secondary)]">
                  {standsPopover.city}
                </span>
              </div>
              <div className="flex items-center gap-1.5 font-mono text-[10.5px] font-bold tabular-nums shrink-0">
                <span className={counts.SMALL > 0 ? STAND_SIZE_META.SMALL.countClass : STAND_SIZE_META.SMALL.zeroClass}>
                  {counts.SMALL}S
                </span>
                <span className={counts.MEDIUM > 0 ? STAND_SIZE_META.MEDIUM.countClass : STAND_SIZE_META.MEDIUM.zeroClass}>
                  {counts.MEDIUM}M
                </span>
                <span className={counts.LARGE > 0 ? STAND_SIZE_META.LARGE.countClass : STAND_SIZE_META.LARGE.zeroClass}>
                  {counts.LARGE}L
                </span>
              </div>
            </div>

            {sortedStands.length === 0 ? (
              <div className="px-3 py-3 text-[11px] text-[var(--ink-muted)]">
                No stands at this airport.
              </div>
            ) : (
              <div className="max-h-[260px] overflow-y-auto divide-y divide-[var(--border)]">
                {sortedStands.map((stand) => {
                  const meta = STAND_SIZE_META[stand.size];
                  const expiry = formatStandExpiryDisplay(stand);
                  const isHighlighted = standsPopover.highlightSize === stand.size;
                  const expiryToneClass =
                    expiry.tone === 'expired'
                      ? 'text-[var(--err)] font-semibold'
                      : expiry.tone === 'soon'
                        ? 'text-amber-600 dark:text-amber-400 font-semibold'
                        : expiry.tone === 'owned'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-[var(--ink-secondary)]';
                  return (
                    <div
                      key={stand.id}
                      className={`flex items-center justify-between gap-2 px-3 py-1.5 ${
                        isHighlighted ? meta.highlightRowClass : ''
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border font-mono text-[9.5px] font-bold ${meta.badgeClass}`}
                          title={meta.label}
                        >
                          {meta.short}
                        </span>
                        <span
                          className="truncate text-[11px] font-medium text-[var(--ink)]"
                          title={stand.name}
                        >
                          {stand.name}
                        </span>
                      </div>
                      <span
                        className={`shrink-0 font-mono text-[10px] tabular-nums whitespace-nowrap ${expiryToneClass}`}
                      >
                        {expiry.text}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}
