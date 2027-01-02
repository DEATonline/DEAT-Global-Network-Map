import {
  AirportStandCounts,
  AirportStandsSummary,
  DeatStand,
  FleetAircraft,
  FleetAircraftLiveState,
  StandSize,
} from '../types/network';
import { sanitizeFleetLivePayload, sanitizeFleetPayload } from '../utils/fleetUtils';

export const DEAT_MAP_ORIGIN = 'https://deatonline.github.io';

export interface DeatLoaderCapabilities {
  fleet?: boolean;
  connect?: boolean;
  stands?: boolean;
  [key: string]: unknown;
}

export interface DeatLoaderFleetResult {
  installed: boolean;
  connected: boolean;
  inDeatAirline: boolean;
  fetchedAt: number | null;
  aircrafts: FleetAircraft[];
  liveStates: FleetAircraftLiveState[];
  error: string | null;
  wrongOrigin?: boolean;
}

export interface DeatLoaderStandsResult {
  installed: boolean;
  supported: boolean;
  connected: boolean;
  inDeatAirline: boolean;
  edition?: string;
  fetchedAt: number | null;
  companyId?: string;
  companyName?: string;
  companyIcao?: string;
  stands: DeatStand[];
  byAirport: Record<string, AirportStandsSummary>;
  error: string | null;
  wrongOrigin?: boolean;
}

export interface DeatLoaderStateEvent {
  connected: boolean;
  version?: string;
  edition?: string;
  capabilities?: DeatLoaderCapabilities;
}

export interface DeatLoaderPingResult {
  installed: boolean;
  connected: boolean;
  edition?: string;
  version?: string;
  capabilities?: DeatLoaderCapabilities;
  supportsStands: boolean;
  supportsConnect: boolean;
}

export interface DeatLoaderConnectResult {
  ok: boolean;
  edition?: string;
  connected: boolean;
  alreadyConnected: boolean;
  closed: boolean;
  timedOut: boolean;
  error: string | null;
  wrongOrigin?: boolean;
}

let cachedEdition: string | undefined;
let cachedCapabilities: DeatLoaderCapabilities | undefined;
let passiveListenerAttached = false;

function readDatasetEdition(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const raw = document.documentElement?.dataset?.deatLoaderEdition;
  return typeof raw === 'string' && raw.trim() ? raw.trim().toLowerCase() : undefined;
}

function updateCachedLoaderMeta(msg: Record<string, unknown>): void {
  if (typeof msg.edition === 'string' && msg.edition.trim()) {
    cachedEdition = msg.edition.trim().toLowerCase();
  }
  if (msg.capabilities && typeof msg.capabilities === 'object') {
    cachedCapabilities = {
      ...(cachedCapabilities ?? {}),
      ...(msg.capabilities as DeatLoaderCapabilities),
    };
  }
}

function ensurePassiveMetaListener(): void {
  if (passiveListenerAttached || typeof window === 'undefined' || !isOnDeatLoaderOrigin()) {
    return;
  }
  passiveListenerAttached = true;
  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window || event.origin !== DEAT_MAP_ORIGIN) return;
    const msg = event.data as Record<string, unknown> | null;
    if (!msg || msg.source !== 'deat-loader-extension') return;
    if (
      msg.type === 'DEAT_LOADER_READY' ||
      msg.type === 'DEAT_LOADER_CONNECTION_CHANGED' ||
      msg.type === 'DEAT_MAP_PONG'
    ) {
      updateCachedLoaderMeta(msg);
    }
  });
}

export function isOnDeatLoaderOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.origin === DEAT_MAP_ORIGIN;
}

export function hasDeatLoaderStandsCapability(): boolean {
  const datasetEdition = readDatasetEdition();
  if (datasetEdition === 'admin') return true;
  if (cachedEdition === 'admin') return true;
  if (cachedCapabilities?.stands === true) return true;
  return false;
}

export function hasDeatLoaderConnectCapability(): boolean {
  return cachedCapabilities?.connect === true;
}

export function parseStandExpiryMs(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n <= 0) return null;
      return n < 1e12 ? n * 1000 : n;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizeStandSize(raw: unknown): StandSize | null {
  if (typeof raw !== 'string') return null;
  const upper = raw.trim().toUpperCase();
  if (upper === 'SMALL' || upper === 'MEDIUM' || upper === 'LARGE') {
    return upper;
  }
  return null;
}

function normalizeExpiresAt(raw: unknown): string | number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  return null;
}

function normalizeCompanyId(raw: unknown): string | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  if (typeof raw === 'string' && raw.trim()) return raw.trim().slice(0, 80);
  return undefined;
}

function normalizeCompanyText(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw.trim().slice(0, maxLen);
  return clean || undefined;
}

function normalizeCompanyIcao(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return clean || undefined;
}

function sanitizeStand(raw: unknown, fallbackIcao = '', fallbackIdx = 0): DeatStand | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const size = normalizeStandSize(obj.size);
  if (!size) return null;

  const rawIcao =
    typeof obj.locationIcao === 'string' && obj.locationIcao.trim()
      ? obj.locationIcao
      : fallbackIcao;
  const locationIcao = rawIcao.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  if (!locationIcao) return null;

  const name =
    typeof obj.name === 'string' && obj.name.trim()
      ? obj.name.trim().slice(0, 80)
      : `${size} Stand ${fallbackIdx + 1}`;

  const rawId = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 80) : '';
  const id = rawId || `${locationIcao}-${size}-${name}-${fallbackIdx}`;

  const status =
    typeof obj.status === 'string' && obj.status.trim()
      ? obj.status.trim().toUpperCase().slice(0, 40)
      : '';

  const expiresAt = normalizeExpiresAt(obj.expiresAt);
  const companyId = normalizeCompanyId(obj.companyId);
  const companyName = normalizeCompanyText(obj.companyName, 80);
  const companyIcao = normalizeCompanyIcao(obj.companyIcao);

  return {
    id,
    name,
    locationIcao,
    size,
    status,
    isOwner: Boolean(obj.isOwner),
    isRented: Boolean(obj.isRented),
    expiresAt,
    ...(companyId ? { companyId } : {}),
    ...(companyName ? { companyName } : {}),
    ...(companyIcao ? { companyIcao } : {}),
    ...(obj.capacities !== undefined ? { capacities: obj.capacities } : {}),
    ...(obj.coordinates !== undefined ? { coordinates: obj.coordinates } : {}),
  };
}

function toCount(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.round(n);
}

function computeEarliestExpiry(stands: DeatStand[]): string | number | null {
  let bestVal: string | number | null = null;
  let bestMs = Number.POSITIVE_INFINITY;
  for (const stand of stands) {
    const ms = parseStandExpiryMs(stand.expiresAt);
    if (ms !== null && ms < bestMs) {
      bestMs = ms;
      bestVal = stand.expiresAt;
    }
  }
  return bestVal;
}

function computeCountsFromStands(stands: DeatStand[]): AirportStandCounts {
  let SMALL = 0;
  let MEDIUM = 0;
  let LARGE = 0;
  for (const s of stands) {
    if (s.size === 'SMALL') SMALL += 1;
    else if (s.size === 'MEDIUM') MEDIUM += 1;
    else if (s.size === 'LARGE') LARGE += 1;
  }
  return { SMALL, MEDIUM, LARGE, total: SMALL + MEDIUM + LARGE };
}

function sanitizeStandsPayload(msg: Record<string, unknown>): {
  stands: DeatStand[];
  byAirport: Record<string, AirportStandsSummary>;
} {
  const rawFlat = Array.isArray(msg.stands) ? msg.stands : [];
  const flatStands: DeatStand[] = [];
  for (let i = 0; i < rawFlat.length; i += 1) {
    const s = sanitizeStand(rawFlat[i], '', i);
    if (s) flatStands.push(s);
  }

  const byAirport: Record<string, AirportStandsSummary> = {};
  if (msg.byAirport && typeof msg.byAirport === 'object' && !Array.isArray(msg.byAirport)) {
    const rawMap = msg.byAirport as Record<string, unknown>;
    for (const [rawKey, rawEntry] of Object.entries(rawMap)) {
      const icao = rawKey.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      if (!icao || !rawEntry || typeof rawEntry !== 'object') continue;
      const entry = rawEntry as Record<string, unknown>;
      const rawEntryStands = Array.isArray(entry.stands) ? entry.stands : [];
      const entryStands: DeatStand[] = [];
      for (let i = 0; i < rawEntryStands.length; i += 1) {
        const s = sanitizeStand(rawEntryStands[i], icao, i);
        if (s) entryStands.push(s);
      }
      const derivedCounts = computeCountsFromStands(entryStands);
      const rawCounts =
        entry.counts && typeof entry.counts === 'object'
          ? (entry.counts as Record<string, unknown>)
          : null;
      const SMALL = rawCounts ? toCount(rawCounts.SMALL, derivedCounts.SMALL) : derivedCounts.SMALL;
      const MEDIUM = rawCounts
        ? toCount(rawCounts.MEDIUM, derivedCounts.MEDIUM)
        : derivedCounts.MEDIUM;
      const LARGE = rawCounts ? toCount(rawCounts.LARGE, derivedCounts.LARGE) : derivedCounts.LARGE;
      const total = rawCounts
        ? toCount(rawCounts.total, SMALL + MEDIUM + LARGE)
        : SMALL + MEDIUM + LARGE;

      const nextExpiresAt =
        normalizeExpiresAt(entry.nextExpiresAt) ?? computeEarliestExpiry(entryStands);

      byAirport[icao] = {
        icao,
        counts: { SMALL, MEDIUM, LARGE, total },
        nextExpiresAt,
        stands: entryStands,
      };
    }
  }

  // Group any flat stands not already represented in byAirport
  const groupedMissing = new Map<string, DeatStand[]>();
  for (const s of flatStands) {
    const existing = byAirport[s.locationIcao];
    if (!existing) {
      const list = groupedMissing.get(s.locationIcao);
      if (list) list.push(s);
      else groupedMissing.set(s.locationIcao, [s]);
    } else if (existing.stands.length === 0) {
      const list = groupedMissing.get(s.locationIcao);
      if (list) list.push(s);
      else groupedMissing.set(s.locationIcao, [s]);
    }
  }
  groupedMissing.forEach((standsList, icao) => {
    const existing = byAirport[icao];
    const derived = computeCountsFromStands(standsList);
    byAirport[icao] = {
      icao,
      counts: existing ? existing.counts : derived,
      nextExpiresAt: existing?.nextExpiresAt ?? computeEarliestExpiry(standsList),
      stands: standsList,
    };
  });

  // Ensure flat stands array is populated even if only byAirport was supplied
  const finalFlatStands =
    flatStands.length > 0
      ? flatStands
      : Object.values(byAirport).flatMap((summary) => summary.stands);

  return { stands: finalFlatStands, byAirport };
}

export function pingDeatLoader(timeoutMs = 1500): Promise<DeatLoaderPingResult> {
  ensurePassiveMetaListener();

  if (typeof window === 'undefined' || !isOnDeatLoaderOrigin()) {
    return Promise.resolve({
      installed: false,
      connected: false,
      supportsStands: false,
      supportsConnect: false,
    });
  }

  return new Promise((resolve) => {
    const requestId = `ping_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      const edition = readDatasetEdition() ?? cachedEdition;
      const supportsStands = hasDeatLoaderStandsCapability();
      resolve({
        installed: Boolean(edition),
        connected: false,
        edition,
        capabilities: cachedCapabilities,
        supportsStands,
        supportsConnect: hasDeatLoaderConnectCapability(),
      });
    }, timeoutMs);

    function onMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== DEAT_MAP_ORIGIN) return;
      const msg = event.data as Record<string, unknown> | null;
      if (!msg || msg.source !== 'deat-loader-extension') return;
      if (msg.type !== 'DEAT_MAP_PONG' && msg.type !== 'DEAT_LOADER_READY') return;
      if (msg.type === 'DEAT_MAP_PONG' && msg.requestId && msg.requestId !== requestId) return;

      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      updateCachedLoaderMeta(msg);

      const edition =
        (typeof msg.edition === 'string' && msg.edition.trim()
          ? msg.edition.trim().toLowerCase()
          : undefined) ??
        readDatasetEdition() ??
        cachedEdition;
      const capabilities =
        msg.capabilities && typeof msg.capabilities === 'object'
          ? (msg.capabilities as DeatLoaderCapabilities)
          : cachedCapabilities;
      const supportsStands =
        edition === 'admin' || capabilities?.stands === true || hasDeatLoaderStandsCapability();
      const supportsConnect =
        capabilities?.connect === true || hasDeatLoaderConnectCapability();

      resolve({
        installed: true,
        connected: Boolean(msg.connected),
        edition,
        version: typeof msg.version === 'string' ? msg.version : undefined,
        capabilities,
        supportsStands,
        supportsConnect,
      });
    }

    window.addEventListener('message', onMessage);
    window.postMessage(
      { source: 'deat-map-app', type: 'DEAT_MAP_PING', requestId },
      DEAT_MAP_ORIGIN,
    );
  });
}

export function fetchDeatFleetFromLoader({
  force = false,
  timeoutMs = 4000,
}: {
  force?: boolean;
  timeoutMs?: number;
} = {}): Promise<DeatLoaderFleetResult> {
  ensurePassiveMetaListener();

  if (typeof window === 'undefined') {
    return Promise.resolve({
      installed: false,
      connected: false,
      inDeatAirline: false,
      fetchedAt: null,
      aircrafts: [],
      liveStates: [],
      error: 'Browser window unavailable.',
    });
  }

  if (!isOnDeatLoaderOrigin()) {
    return Promise.resolve({
      installed: false,
      connected: false,
      inDeatAirline: false,
      fetchedAt: null,
      aircrafts: [],
      liveStates: [],
      wrongOrigin: true,
      error: `DEAT Loader only bridges Pilops on ${DEAT_MAP_ORIGIN}. You can still import a JSON file here.`,
    });
  }

  return new Promise((resolve) => {
    const requestId = `fleet_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      resolve({
        installed: false,
        connected: false,
        inDeatAirline: false,
        fetchedAt: null,
        aircrafts: [],
        liveStates: [],
        error: null,
      });
    }, timeoutMs);

    function onMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== DEAT_MAP_ORIGIN) return;
      const msg = event.data as Record<string, unknown> | null;
      if (
        !msg ||
        msg.source !== 'deat-loader-extension' ||
        msg.type !== 'DEAT_MAP_FLEET_RESULT'
      ) {
        return;
      }
      if (msg.requestId !== requestId) return;

      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      updateCachedLoaderMeta(msg);

      const rawList = Array.isArray(msg.aircrafts) ? msg.aircrafts : [];
      const sanitizedRoster = sanitizeFleetPayload({ aircrafts: rawList });
      const sanitizedLive = sanitizeFleetLivePayload({ aircrafts: rawList });

      resolve({
        installed: true,
        connected: Boolean(msg.connected),
        inDeatAirline: Boolean(msg.inDeatAirline),
        fetchedAt: typeof msg.fetchedAt === 'number' ? msg.fetchedAt : null,
        aircrafts: sanitizedRoster.aircrafts,
        liveStates: sanitizedLive,
        error: typeof msg.error === 'string' && msg.error.trim() ? msg.error.trim() : null,
      });
    }

    window.addEventListener('message', onMessage);
    window.postMessage(
      { source: 'deat-map-app', type: 'DEAT_MAP_GET_FLEET', requestId, force },
      DEAT_MAP_ORIGIN,
    );
  });
}

export async function fetchDeatStandsFromLoader({
  force = false,
  companyId,
  timeoutMs = 4500,
}: {
  force?: boolean;
  companyId?: string;
  timeoutMs?: number;
} = {}): Promise<DeatLoaderStandsResult> {
  ensurePassiveMetaListener();

  const normalizedCompanyId =
    typeof companyId === 'string' && companyId.trim() ? companyId.trim() : undefined;

  if (typeof window === 'undefined') {
    return {
      installed: false,
      supported: false,
      connected: false,
      inDeatAirline: false,
      fetchedAt: null,
      companyId: normalizedCompanyId,
      stands: [],
      byAirport: {},
      error: 'Browser window unavailable.',
    };
  }

  if (!isOnDeatLoaderOrigin()) {
    return {
      installed: false,
      supported: false,
      connected: false,
      inDeatAirline: false,
      fetchedAt: null,
      companyId: normalizedCompanyId,
      stands: [],
      byAirport: {},
      wrongOrigin: true,
      error: null,
    };
  }

  let supportsStands = hasDeatLoaderStandsCapability();
  let edition = readDatasetEdition() ?? cachedEdition;

  if (!supportsStands) {
    const ping = await pingDeatLoader(1500);
    supportsStands = ping.supportsStands;
    edition = ping.edition ?? edition;
    if (!supportsStands) {
      return {
        installed: ping.installed,
        supported: false,
        connected: ping.connected,
        inDeatAirline: false,
        edition,
        fetchedAt: null,
        companyId: normalizedCompanyId,
        stands: [],
        byAirport: {},
        error: null,
      };
    }
  }

  return new Promise((resolve) => {
    const requestId = `stands_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      resolve({
        installed: true,
        supported: true,
        connected: false,
        inDeatAirline: false,
        edition,
        fetchedAt: null,
        companyId: normalizedCompanyId,
        stands: [],
        byAirport: {},
        error: 'DEAT Loader timed out while fetching stands.',
      });
    }, timeoutMs);

    function onMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== DEAT_MAP_ORIGIN) return;
      const msg = event.data as Record<string, unknown> | null;
      if (
        !msg ||
        msg.source !== 'deat-loader-extension' ||
        msg.type !== 'DEAT_MAP_STANDS_RESULT'
      ) {
        return;
      }
      if (msg.requestId !== requestId) return;

      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      updateCachedLoaderMeta(msg);

      const { stands, byAirport } = sanitizeStandsPayload(msg);
      const errMsg = typeof msg.error === 'string' && msg.error.trim() ? msg.error.trim() : null;
      const connected = msg.connected !== undefined ? Boolean(msg.connected) : !errMsg;
      const inDeatAirline =
        msg.inDeatAirline !== undefined ? Boolean(msg.inDeatAirline) : connected;
      const resCompanyId =
        normalizeCompanyId(msg.companyId) ?? stands[0]?.companyId ?? normalizedCompanyId;
      const resCompanyName =
        normalizeCompanyText(msg.companyName, 80) ?? stands[0]?.companyName;
      const resCompanyIcao =
        normalizeCompanyIcao(msg.companyIcao) ?? stands[0]?.companyIcao;

      resolve({
        installed: true,
        supported: true,
        connected,
        inDeatAirline,
        edition: readDatasetEdition() ?? cachedEdition ?? edition,
        fetchedAt: typeof msg.fetchedAt === 'number' ? msg.fetchedAt : Date.now(),
        ...(resCompanyId ? { companyId: resCompanyId } : {}),
        ...(resCompanyName ? { companyName: resCompanyName } : {}),
        ...(resCompanyIcao ? { companyIcao: resCompanyIcao } : {}),
        stands,
        byAirport,
        error: errMsg,
      });
    }

    window.addEventListener('message', onMessage);
    const payload: Record<string, unknown> = {
      source: 'deat-map-app',
      type: 'DEAT_MAP_GET_STANDS',
      requestId,
      force,
    };
    if (normalizedCompanyId) {
      payload.companyId = normalizedCompanyId;
    }
    window.postMessage(payload, DEAT_MAP_ORIGIN);
  });
}

export function connectPilopsViaLoader({
  force = false,
  focus = false,
  timeoutMs = 130_000,
}: {
  force?: boolean;
  focus?: boolean;
  timeoutMs?: number;
} = {}): Promise<DeatLoaderConnectResult> {
  ensurePassiveMetaListener();

  if (typeof window === 'undefined') {
    return Promise.resolve({
      ok: false,
      connected: false,
      alreadyConnected: false,
      closed: false,
      timedOut: false,
      error: 'Browser window unavailable.',
    });
  }

  if (!isOnDeatLoaderOrigin()) {
    return Promise.resolve({
      ok: false,
      connected: false,
      alreadyConnected: false,
      closed: false,
      timedOut: false,
      wrongOrigin: true,
      error: `DEAT Loader only bridges Pilops on ${DEAT_MAP_ORIGIN}.`,
    });
  }

  return new Promise((resolve) => {
    const requestId = `connect-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      resolve({
        ok: false,
        edition: readDatasetEdition() ?? cachedEdition,
        connected: false,
        alreadyConnected: false,
        closed: false,
        timedOut: true,
        error: 'Timed out waiting for Pilops sign-in. Finish signing in on the open tab.',
      });
    }, timeoutMs);

    function onMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== DEAT_MAP_ORIGIN) return;
      const msg = event.data as Record<string, unknown> | null;
      if (
        !msg ||
        msg.source !== 'deat-loader-extension' ||
        msg.type !== 'DEAT_MAP_CONNECT_RESULT'
      ) {
        return;
      }
      if (msg.requestId !== requestId) return;

      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      updateCachedLoaderMeta(msg);

      resolve({
        ok: Boolean(msg.ok),
        edition:
          typeof msg.edition === 'string' && msg.edition.trim()
            ? msg.edition.trim().toLowerCase()
            : readDatasetEdition() ?? cachedEdition,
        connected: Boolean(msg.connected),
        alreadyConnected: Boolean(msg.alreadyConnected),
        closed: Boolean(msg.closed),
        timedOut: Boolean(msg.timedOut),
        error: typeof msg.error === 'string' && msg.error.trim() ? msg.error.trim() : null,
      });
    }

    window.addEventListener('message', onMessage);
    window.postMessage(
      { source: 'deat-map-app', type: 'DEAT_MAP_CONNECT', requestId, force, focus },
      DEAT_MAP_ORIGIN,
    );
  });
}

export function onDeatLoaderStateChange(
  callback: (state: DeatLoaderStateEvent) => void,
): () => void {
  ensurePassiveMetaListener();

  if (typeof window === 'undefined' || !isOnDeatLoaderOrigin()) {
    return () => {};
  }

  function onMessage(event: MessageEvent) {
    if (event.source !== window || event.origin !== DEAT_MAP_ORIGIN) return;
    const msg = event.data as Record<string, unknown> | null;
    if (
      msg &&
      msg.source === 'deat-loader-extension' &&
      (msg.type === 'DEAT_LOADER_READY' ||
        msg.type === 'DEAT_LOADER_CONNECTION_CHANGED' ||
        msg.type === 'DEAT_MAP_PONG')
    ) {
      updateCachedLoaderMeta(msg);
      callback({
        connected: Boolean(msg.connected),
        version: typeof msg.version === 'string' ? msg.version : undefined,
        edition: typeof msg.edition === 'string' ? msg.edition.trim().toLowerCase() : cachedEdition,
        capabilities:
          msg.capabilities && typeof msg.capabilities === 'object'
            ? (msg.capabilities as DeatLoaderCapabilities)
            : cachedCapabilities,
      });
    }
  }

  window.addEventListener('message', onMessage);
  return () => window.removeEventListener('message', onMessage);
}
