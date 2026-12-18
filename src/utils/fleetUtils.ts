import {
  FleetAircraft,
  FleetAircraftLiveState,
  FleetData,
  NetworkData,
  RouteSector,
} from '../types/network';

const MAX_FLEET_AIRCRAFT = 500;
const MAX_ASSIGNMENTS_PER_AIRCRAFT = 50;

function toNonNegativeNumber(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

export function normalizeRegistration(raw: string): string {
  return raw.trim().toUpperCase().slice(0, 24);
}

export function normalizeIcaoField(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

export function sanitizeAssignmentList(raw: unknown, maxLen = 48): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (out.length >= MAX_ASSIGNMENTS_PER_AIRCRAFT) break;
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, maxLen);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function extractRawAircraftList(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.aircrafts)) return obj.aircrafts;
    if (
      obj.payload &&
      typeof obj.payload === 'object' &&
      Array.isArray((obj.payload as Record<string, unknown>).aircrafts)
    ) {
      return (obj.payload as Record<string, unknown>).aircrafts as unknown[];
    }
  }
  return [];
}

/**
 * Sanitizes the FIXED fleet roster fields stored in Firebase (fleetState/default).
 */
export function sanitizeFleetAircraft(raw: unknown): FleetAircraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const registration =
    typeof obj.registration === 'string' ? normalizeRegistration(obj.registration) : '';
  if (!registration) return null;

  const rawId = typeof obj.id === 'string' ? obj.id.trim().slice(0, 80) : '';
  const id = rawId || `manual-${registration.toLowerCase()}`;

  const aircraftType =
    typeof obj.aircraftType === 'string' ? obj.aircraftType.trim().slice(0, 80) : '';

  const simbriefAirframe =
    typeof obj.simbriefAirframe === 'string'
      ? obj.simbriefAirframe.trim().toUpperCase().slice(0, 24)
      : '';

  const category =
    typeof obj.category === 'string' && obj.category.trim()
      ? obj.category.trim().toUpperCase().slice(0, 40)
      : 'AIRLINERS';

  const assignedRouteTypes = sanitizeAssignmentList(obj.assignedRouteTypes, 40);
  const assignedRouteGroups = sanitizeAssignmentList(obj.assignedRouteGroups, 48);

  return {
    id,
    registration,
    aircraftType,
    simbriefAirframe,
    category,
    assignedRouteTypes,
    assignedRouteGroups,
  };
}

/**
 * Sanitizes the DYNAMIC live operational fields fetched from Pilops via DEAT Loader.
 * Returns null if the object does not look like a live Pilops record (no dynamic fields present).
 */
export function sanitizeFleetLiveState(raw: unknown): FleetAircraftLiveState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const registration =
    typeof obj.registration === 'string' ? normalizeRegistration(obj.registration) : '';
  if (!registration) return null;

  const hasDynamicSignal =
    'currentLocation' in obj ||
    'defaultLocation' in obj ||
    'status' in obj ||
    'parked' in obj ||
    'seats' in obj ||
    'fuel' in obj ||
    'fuelCapacity' in obj ||
    'fuelPercent' in obj ||
    'isInsideOperatingArea' in obj;

  if (!hasDynamicSignal) return null;

  const rawId = typeof obj.id === 'string' ? obj.id.trim().slice(0, 80) : '';
  const id = rawId || `manual-${registration.toLowerCase()}`;

  const currentLocation =
    typeof obj.currentLocation === 'string' ? normalizeIcaoField(obj.currentLocation) : '';
  const defaultLocation =
    typeof obj.defaultLocation === 'string' ? normalizeIcaoField(obj.defaultLocation) : '';

  const status =
    typeof obj.status === 'string' && obj.status.trim()
      ? obj.status.trim().toUpperCase().slice(0, 40)
      : 'AVAILABLE';

  const parked = Boolean(obj.parked);

  const seats = Math.round(toNonNegativeNumber(obj.seats, 0));
  const fuel = Math.round(toNonNegativeNumber(obj.fuel, 0) * 100) / 100;
  const fuelCapacity = Math.round(toNonNegativeNumber(obj.fuelCapacity, 0) * 100) / 100;

  let fuelPercent: number;
  if (obj.fuelPercent !== undefined && obj.fuelPercent !== null && obj.fuelPercent !== '') {
    fuelPercent = Math.min(100, Math.max(0, Math.round(toNonNegativeNumber(obj.fuelPercent, 0))));
  } else if (fuelCapacity > 0) {
    fuelPercent = Math.min(100, Math.max(0, Math.round((fuel / fuelCapacity) * 100)));
  } else {
    fuelPercent = 0;
  }

  const isInsideOperatingArea =
    typeof obj.isInsideOperatingArea === 'boolean' ? obj.isInsideOperatingArea : true;

  return {
    id,
    registration,
    currentLocation,
    defaultLocation,
    status,
    parked,
    isInsideOperatingArea,
    seats,
    fuel,
    fuelCapacity,
    fuelPercent,
  };
}

export function sanitizeFleetPayload(raw: unknown): FleetData {
  const list = extractRawAircraftList(raw);
  const seenById = new Set<string>();
  const seenByReg = new Set<string>();
  const aircrafts: FleetAircraft[] = [];

  for (const item of list) {
    if (aircrafts.length >= MAX_FLEET_AIRCRAFT) break;
    const cleaned = sanitizeFleetAircraft(item);
    if (!cleaned) continue;
    const idKey = cleaned.id.toLowerCase();
    const regKey = cleaned.registration.toUpperCase();
    if (seenById.has(idKey) || seenByReg.has(regKey)) continue;
    seenById.add(idKey);
    seenByReg.add(regKey);
    aircrafts.push(cleaned);
  }

  return { aircrafts };
}

export function sanitizeFleetLivePayload(raw: unknown): FleetAircraftLiveState[] {
  const list = extractRawAircraftList(raw);
  const seenById = new Set<string>();
  const seenByReg = new Set<string>();
  const states: FleetAircraftLiveState[] = [];

  for (const item of list) {
    if (states.length >= MAX_FLEET_AIRCRAFT) break;
    const cleaned = sanitizeFleetLiveState(item);
    if (!cleaned) continue;
    const idKey = cleaned.id.toLowerCase();
    const regKey = cleaned.registration.toUpperCase();
    if (seenById.has(idKey) || seenByReg.has(regKey)) continue;
    seenById.add(idKey);
    seenByReg.add(regKey);
    states.push(cleaned);
  }

  return states;
}

export function cloneFleetData(data: FleetData): FleetData {
  return {
    aircrafts: data.aircrafts.map((a) => ({
      ...a,
      assignedRouteTypes: [...(a.assignedRouteTypes ?? [])],
      assignedRouteGroups: [...(a.assignedRouteGroups ?? [])],
    })),
  };
}

function areStringListsEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  for (let i = 0; i < sa.length; i += 1) {
    if (sa[i] !== sb[i]) return false;
  }
  return true;
}

export function areFleetAircraftEqual(a: FleetAircraft, b: FleetAircraft): boolean {
  return (
    a.id === b.id &&
    a.registration === b.registration &&
    a.aircraftType === b.aircraftType &&
    a.simbriefAirframe === b.simbriefAirframe &&
    a.category === b.category &&
    areStringListsEqual(a.assignedRouteTypes ?? [], b.assignedRouteTypes ?? []) &&
    areStringListsEqual(a.assignedRouteGroups ?? [], b.assignedRouteGroups ?? [])
  );
}

function arePilopsFixedFieldsEqual(a: FleetAircraft, b: FleetAircraft): boolean {
  return (
    a.id === b.id &&
    a.registration === b.registration &&
    a.aircraftType === b.aircraftType &&
    a.simbriefAirframe === b.simbriefAirframe &&
    a.category === b.category
  );
}

export function areFleetsEqual(a: FleetData, b: FleetData): boolean {
  if (a.aircrafts.length !== b.aircrafts.length) return false;
  for (let i = 0; i < a.aircrafts.length; i += 1) {
    if (!areFleetAircraftEqual(a.aircrafts[i], b.aircrafts[i])) return false;
  }
  return true;
}

export function matchesAircraftIdentity(
  a: { id: string; registration: string },
  b: { id: string; registration: string },
): boolean {
  const aHasRealId = Boolean(a.id && !a.id.startsWith('manual-'));
  const bHasRealId = Boolean(b.id && !b.id.startsWith('manual-'));
  if (aHasRealId && bHasRealId && a.id === b.id) return true;
  return a.registration.toUpperCase() === b.registration.toUpperCase();
}

export interface FleetLiveLookup {
  byId: Map<string, FleetAircraftLiveState>;
  byReg: Map<string, FleetAircraftLiveState>;
}

export function buildLiveStateLookup(liveStates: FleetAircraftLiveState[]): FleetLiveLookup {
  const byId = new Map<string, FleetAircraftLiveState>();
  const byReg = new Map<string, FleetAircraftLiveState>();
  for (const state of liveStates) {
    if (state.id) byId.set(state.id, state);
    if (state.registration) byReg.set(state.registration.toUpperCase(), state);
  }
  return { byId, byReg };
}

export function findLiveStateForAircraft(
  aircraft: FleetAircraft,
  lookup: FleetLiveLookup,
): FleetAircraftLiveState | null {
  if (aircraft.id && !aircraft.id.startsWith('manual-')) {
    const byId = lookup.byId.get(aircraft.id);
    if (byId) return byId;
  }
  return lookup.byReg.get(aircraft.registration.toUpperCase()) ?? null;
}

export interface FleetRosterImportDiff {
  newAircraft: FleetAircraft[];
  updatedFixedCount: number;
  unchangedCount: number;
  missingFromIncoming: FleetAircraft[];
  addNewOnlyMerged: FleetData;
  mergeAllMerged: FleetData;
  replaceMerged: FleetData;
}

/**
 * Compares an incoming Pilops/JSON roster against the current Firebase roster.
 * Always preserves existing admin-assigned Route Types & Route Groups on matched aircraft!
 */
export function diffFleetRosterImport(
  current: FleetAircraft[],
  incoming: FleetAircraft[],
): FleetRosterImportDiff {
  const newAircraft: FleetAircraft[] = [];
  const matchedCurrentIndices = new Set<number>();
  const mergeAllNext = current.map((a) => ({
    ...a,
    assignedRouteTypes: [...(a.assignedRouteTypes ?? [])],
    assignedRouteGroups: [...(a.assignedRouteGroups ?? [])],
  }));
  const addNewOnlyNext = current.map((a) => ({
    ...a,
    assignedRouteTypes: [...(a.assignedRouteTypes ?? [])],
    assignedRouteGroups: [...(a.assignedRouteGroups ?? [])],
  }));
  const replaceNext: FleetAircraft[] = [];

  let updatedFixedCount = 0;
  let unchangedCount = 0;

  for (const item of incoming) {
    const idx = current.findIndex((existing) => matchesAircraftIdentity(existing, item));
    if (idx >= 0) {
      matchedCurrentIndices.add(idx);
      const existing = current[idx];
      // Preserve existing route assignments unless incoming explicitly supplies them
      const preservedTypes =
        item.assignedRouteTypes.length > 0
          ? [...item.assignedRouteTypes]
          : [...(existing.assignedRouteTypes ?? [])];
      const preservedGroups =
        item.assignedRouteGroups.length > 0
          ? [...item.assignedRouteGroups]
          : [...(existing.assignedRouteGroups ?? [])];

      const mergedItem: FleetAircraft = {
        ...item,
        assignedRouteTypes: preservedTypes,
        assignedRouteGroups: preservedGroups,
      };
      replaceNext.push(mergedItem);

      if (arePilopsFixedFieldsEqual(existing, item)) {
        unchangedCount += 1;
      } else {
        mergeAllNext[idx] = mergedItem;
        updatedFixedCount += 1;
      }
    } else {
      const freshItem: FleetAircraft = {
        ...item,
        assignedRouteTypes: [...(item.assignedRouteTypes ?? [])],
        assignedRouteGroups: [...(item.assignedRouteGroups ?? [])],
      };
      newAircraft.push(freshItem);
      replaceNext.push(freshItem);
      if (addNewOnlyNext.length < MAX_FLEET_AIRCRAFT) {
        addNewOnlyNext.push(freshItem);
      }
      if (mergeAllNext.length < MAX_FLEET_AIRCRAFT) {
        mergeAllNext.push(freshItem);
      }
    }
  }

  const missingFromIncoming = current.filter((_, idx) => !matchedCurrentIndices.has(idx));

  return {
    newAircraft,
    updatedFixedCount,
    unchangedCount,
    missingFromIncoming,
    addNewOnlyMerged: { aircrafts: addNewOnlyNext },
    mergeAllMerged: { aircrafts: mergeAllNext },
    replaceMerged: { aircrafts: replaceNext },
  };
}

// ---------------------------------------------------------------------------
// Fleet -> Route Resolution & Materialization Engine (DEAT Loader Compatible)
// ---------------------------------------------------------------------------

export interface RouteFleetResolution {
  /** 'group' = matched by routeGroup (highest priority), 'type' = matched by route.type, 'legacy' = untouched legacy manual data */
  source: 'group' | 'type' | 'legacy';
  matchedAircraft: FleetAircraft[];
  /** Pilops aircraftType names (type.name, e.g. "Airbus A320neo", "Douglas MD-11") */
  aircraftTypes: string[];
  /** Exact uppercase registration strings (e.g. "NFUHZD", "N9V4V1") */
  registrations: string[];
  /** Present when route has a routeGroup set, but 0 aircraft are assigned to that group yet */
  unmatchedGroup?: string;
}

function listIncludesIgnoreCase(list: string[] | undefined, target: string): boolean {
  if (!list || list.length === 0) return false;
  const norm = target.trim().toLowerCase();
  if (!norm) return false;
  return list.some((entry) => entry.trim().toLowerCase() === norm);
}

/**
 * Resolves the fleet aircraft for a single route.
 * Priority:
 *  1. If route.routeGroup is set -> match ONLY aircraft assigned to that Route Group.
 *     (If 0 aircraft are assigned to that group yet, preserve legacy manual fields so migration loses no data.)
 *  2. Otherwise -> match aircraft assigned to route.type.
 *     (If 0 aircraft are assigned to that type yet, preserve legacy manual fields.)
 */
export function resolveFleetForRoute(
  route: RouteSector,
  fleet: FleetAircraft[],
): RouteFleetResolution {
  const group = (route.routeGroup ?? '').trim();

  if (group) {
    const matched = fleet.filter((ac) => listIncludesIgnoreCase(ac.assignedRouteGroups, group));
    if (matched.length > 0) {
      return buildMatchedResolution('group', matched);
    }
    return {
      source: 'legacy',
      matchedAircraft: [],
      aircraftTypes: [...route.aircraftTypes],
      registrations: [...(route.registrations ?? [])],
      unmatchedGroup: group,
    };
  }

  const routeType = (route.type ?? '').trim();
  if (routeType) {
    const matched = fleet.filter((ac) => listIncludesIgnoreCase(ac.assignedRouteTypes, routeType));
    if (matched.length > 0) {
      return buildMatchedResolution('type', matched);
    }
  }

  return {
    source: 'legacy',
    matchedAircraft: [],
    aircraftTypes: [...route.aircraftTypes],
    registrations: [...(route.registrations ?? [])],
  };
}

function buildMatchedResolution(
  source: 'group' | 'type',
  matched: FleetAircraft[],
): RouteFleetResolution {
  const typeSet = new Set<string>();
  const regSet = new Set<string>();

  for (const ac of matched) {
    const typeName = ac.aircraftType.trim();
    if (typeName) typeSet.add(typeName);
    const reg = ac.registration.trim().toUpperCase();
    if (reg) regSet.add(reg);
  }

  const aircraftTypes = [...typeSet].sort((a, b) => a.localeCompare(b));
  const registrations = [...regSet].sort((a, b) => a.localeCompare(b));

  return {
    source,
    matchedAircraft: matched,
    aircraftTypes: aircraftTypes.length > 0 ? aircraftTypes : ['Unknown'],
    registrations,
  };
}

export interface FleetSyncPreview {
  network: NetworkData;
  fleetManagedCount: number;
  legacyCount: number;
  changedRoutesCount: number;
}

/**
 * Materializes resolved Pilops aircraftType names & registrations onto every fleet-managed route
 * in a NetworkData object so Firestore (and DEAT Loader) receives the exact arrays it expects,
 * while leaving all un-migrated (Legacy) routes 100% untouched.
 */
export function applyFleetAssignmentsToNetwork(
  network: NetworkData,
  fleet: FleetAircraft[],
): FleetSyncPreview {
  let fleetManagedCount = 0;
  let legacyCount = 0;
  let changedRoutesCount = 0;

  const nextRoutes: RouteSector[] = network.routes.map((route) => {
    const res = resolveFleetForRoute(route, fleet);
    if (res.source === 'legacy') {
      legacyCount += 1;
      return {
        ...route,
        aircraftTypes: [...route.aircraftTypes],
        registrations: route.registrations ? [...route.registrations] : [],
      };
    }

    fleetManagedCount += 1;
    const typesChanged = !areStringListsEqual(route.aircraftTypes, res.aircraftTypes);
    const regsChanged = !areStringListsEqual(route.registrations ?? [], res.registrations);
    if (typesChanged || regsChanged) {
      changedRoutesCount += 1;
    }

    return {
      ...route,
      aircraftTypes: res.aircraftTypes,
      registrations: res.registrations,
    };
  });

  return {
    network: {
      airports: network.airports.map((a) => ({ ...a })),
      routes: nextRoutes,
    },
    fleetManagedCount,
    legacyCount,
    changedRoutesCount,
  };
}

/**
 * Counts how many routes in a route list are actually covered by a specific aircraft,
 * respecting Route Group priority over Route Type.
 */
export function countRoutesCoveredByAircraft(
  aircraft: FleetAircraft,
  routes: RouteSector[],
): number {
  let count = 0;
  for (const route of routes) {
    const group = (route.routeGroup ?? '').trim();
    if (group) {
      if (listIncludesIgnoreCase(aircraft.assignedRouteGroups, group)) {
        count += 1;
      }
    } else if (listIncludesIgnoreCase(aircraft.assignedRouteTypes, route.type)) {
      count += 1;
    }
  }
  return count;
}

export function collectKnownRouteGroups(
  routes: RouteSector[],
  fleet: FleetAircraft[],
): string[] {
  const map = new Map<string, string>();
  for (const r of routes) {
    const g = (r.routeGroup ?? '').trim();
    if (g && !map.has(g.toLowerCase())) map.set(g.toLowerCase(), g);
  }
  for (const ac of fleet) {
    for (const g of ac.assignedRouteGroups ?? []) {
      const clean = g.trim();
      if (clean && !map.has(clean.toLowerCase())) map.set(clean.toLowerCase(), clean);
    }
  }
  return [...map.values()].sort((a, b) => a.localeCompare(b));
}

export function collectKnownRouteTypes(
  routes: RouteSector[],
  fleet: FleetAircraft[],
): string[] {
  const map = new Map<string, string>();
  for (const r of routes) {
    const t = (r.type ?? '').trim();
    if (t && !map.has(t.toLowerCase())) map.set(t.toLowerCase(), t);
  }
  for (const ac of fleet) {
    for (const t of ac.assignedRouteTypes ?? []) {
      const clean = t.trim();
      if (clean && !map.has(clean.toLowerCase())) map.set(clean.toLowerCase(), clean);
    }
  }
  return [...map.values()].sort((a, b) => a.localeCompare(b));
}

export function formatPilopsStatusLabel(status: string): string {
  return status
    .trim()
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function formatFuelValue(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Math.round(value).toLocaleString();
}
