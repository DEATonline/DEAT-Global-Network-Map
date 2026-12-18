import { FleetAircraft, FleetData } from '../types/network';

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

export function sanitizeFleetAircraft(raw: unknown): FleetAircraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const registration =
    typeof obj.registration === 'string' ? normalizeRegistration(obj.registration) : '';
  if (!registration) return null;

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
    aircraftType,
    simbriefAirframe,
    category,
    seats,
    fuel,
    fuelCapacity,
    fuelPercent,
    isInsideOperatingArea,
  };
}

export function sanitizeFleetPayload(raw: unknown): FleetData {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.aircrafts)) {
      list = obj.aircrafts;
    } else if (
      obj.payload &&
      typeof obj.payload === 'object' &&
      Array.isArray((obj.payload as Record<string, unknown>).aircrafts)
    ) {
      list = (obj.payload as Record<string, unknown>).aircrafts as unknown[];
    }
  }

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

export function cloneFleetData(data: FleetData): FleetData {
  return {
    aircrafts: data.aircrafts.map((a) => ({ ...a })),
  };
}

export function areFleetAircraftEqual(a: FleetAircraft, b: FleetAircraft): boolean {
  return (
    a.id === b.id &&
    a.registration === b.registration &&
    a.currentLocation === b.currentLocation &&
    a.defaultLocation === b.defaultLocation &&
    a.status === b.status &&
    a.parked === b.parked &&
    a.aircraftType === b.aircraftType &&
    a.simbriefAirframe === b.simbriefAirframe &&
    a.category === b.category &&
    a.seats === b.seats &&
    a.fuel === b.fuel &&
    a.fuelCapacity === b.fuelCapacity &&
    a.fuelPercent === b.fuelPercent &&
    a.isInsideOperatingArea === b.isInsideOperatingArea
  );
}

export function areFleetsEqual(a: FleetData, b: FleetData): boolean {
  if (a.aircrafts.length !== b.aircrafts.length) return false;
  for (let i = 0; i < a.aircrafts.length; i += 1) {
    if (!areFleetAircraftEqual(a.aircrafts[i], b.aircrafts[i])) return false;
  }
  return true;
}

export interface FleetMergePreview {
  merged: FleetData;
  addedCount: number;
  updatedCount: number;
  unchangedCount: number;
  keptExistingCount: number;
}

export function mergeFleetImport(
  current: FleetAircraft[],
  incoming: FleetAircraft[],
): FleetMergePreview {
  const next = current.map((a) => ({ ...a }));
  const matchedExistingIndices = new Set<number>();

  let addedCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;

  for (const item of incoming) {
    const idx = next.findIndex(
      (existing) =>
        (item.id && existing.id && existing.id === item.id) ||
        existing.registration.toUpperCase() === item.registration.toUpperCase(),
    );

    if (idx >= 0) {
      matchedExistingIndices.add(idx);
      if (areFleetAircraftEqual(next[idx], item)) {
        unchangedCount += 1;
      } else {
        next[idx] = { ...item };
        updatedCount += 1;
      }
    } else if (next.length < MAX_FLEET_AIRCRAFT) {
      next.push({ ...item });
      addedCount += 1;
    }
  }

  const keptExistingCount = Math.max(0, current.length - matchedExistingIndices.size);

  return {
    merged: { aircrafts: next },
    addedCount,
    updatedCount,
    unchangedCount,
    keptExistingCount,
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
