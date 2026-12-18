import { FleetAircraft, FleetAircraftLiveState, FleetData } from '../types/network';

const MAX_FLEET_AIRCRAFT = 500;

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

  return {
    id,
    registration,
    aircraftType,
    simbriefAirframe,
    category,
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
    aircrafts: data.aircrafts.map((a) => ({ ...a })),
  };
}

export function areFleetAircraftEqual(a: FleetAircraft, b: FleetAircraft): boolean {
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

export function diffFleetRosterImport(
  current: FleetAircraft[],
  incoming: FleetAircraft[],
): FleetRosterImportDiff {
  const newAircraft: FleetAircraft[] = [];
  const matchedCurrentIndices = new Set<number>();
  const mergeAllNext = current.map((a) => ({ ...a }));
  const addNewOnlyNext = current.map((a) => ({ ...a }));

  let updatedFixedCount = 0;
  let unchangedCount = 0;

  for (const item of incoming) {
    const idx = current.findIndex((existing) => matchesAircraftIdentity(existing, item));
    if (idx >= 0) {
      matchedCurrentIndices.add(idx);
      if (areFleetAircraftEqual(current[idx], item)) {
        unchangedCount += 1;
      } else {
        mergeAllNext[idx] = { ...item };
        updatedFixedCount += 1;
      }
    } else {
      newAircraft.push({ ...item });
      if (addNewOnlyNext.length < MAX_FLEET_AIRCRAFT) {
        addNewOnlyNext.push({ ...item });
      }
      if (mergeAllNext.length < MAX_FLEET_AIRCRAFT) {
        mergeAllNext.push({ ...item });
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
    replaceMerged: { aircrafts: incoming.map((a) => ({ ...a })) },
  };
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
