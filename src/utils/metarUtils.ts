import {
  extractRawVisibilityDisplay,
  ICAO_REGEX,
  parseRawMetar,
  type FlightCategory,
  type MetarCloudLayer,
  type MetarReport,
} from './metarParser';

export { parseRawMetar };
export type { FlightCategory, MetarCloudLayer, MetarReport };

const CLIENT_CACHE_TTL_MS = 5 * 60_000;
const CLIENT_STALE_TTL_MS = 60 * 60_000;
const BULK_CACHE_TTL_MS = 10 * 60_000;
const BULK_STALE_TTL_MS = 60 * 60_000;
const BULK_REFRESH_MIN_AGE_MS = 5 * 60_000;
const SINGLE_REFRESH_COOLDOWN_MS = 30_000;
const VATSIM_ERROR_COOLDOWN_MS = 60_000;
const FETCH_TIMEOUT_MS = 12_000;
const BULK_SESSION_STORAGE_KEY = 'deat_vatsim_metar_bulk_v1';
const MAX_STORAGE_BYTES = 1_500_000;

export class MetarRateLimitError extends Error {
  readonly retryAfterMs: number;

  constructor(retryAfterMs: number) {
    super('METAR weather service is temporarily rate-limited.');
    this.name = 'MetarRateLimitError';
    this.retryAfterMs = retryAfterMs;
  }
}

interface CachedClientEntry {
  fetchedAt: number;
  expiresAt: number;
  staleUntil: number;
  metar: MetarReport | null;
}

interface BulkVatsimSnapshot {
  fetchedAt: number;
  expiresAt: number;
  staleUntil: number;
  rawByIcao: Map<string, string>;
}

type ApiProxyStatus = 'unknown' | 'available' | 'unavailable';

let apiProxyStatus: ApiProxyStatus = 'unknown';
let bulkSnapshot: BulkVatsimSnapshot | null = null;
let bulkInFlight: Promise<BulkVatsimSnapshot> | null = null;
let vatsimCooldownUntil = 0;

const clientMetarCache = new Map<string, CachedClientEntry>();
const inFlightByIcao = new Map<string, Promise<MetarReport | null>>();

function createAbortError(): Error {
  return typeof DOMException !== 'undefined'
    ? new DOMException('Aborted', 'AbortError')
    : Object.assign(new Error('Aborted'), { name: 'AbortError' });
}

function waitWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(createAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  return fetch(url, { ...init, signal: controller.signal }).finally(() => {
    globalThis.clearTimeout(timeoutId);
  });
}

function parseBulkVatsimText(rawText: string): Map<string, string> {
  const map = new Map<string, string>();
  const lines = rawText.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    const first = parts[0]?.toUpperCase() ?? '';
    let icao = '';
    if (first === 'METAR' || first === 'SPECI') {
      const second = parts[1]?.toUpperCase() ?? '';
      if (ICAO_REGEX.test(second)) {
        icao = second;
      }
    } else if (ICAO_REGEX.test(first)) {
      icao = first;
    }
    if (icao) {
      map.set(icao, line);
    }
  }
  return map;
}

function loadBulkSnapshotFromStorage(now: number): BulkVatsimSnapshot | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(BULK_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { fetchedAt?: unknown; text?: unknown };
    if (typeof parsed.fetchedAt !== 'number' || typeof parsed.text !== 'string') return null;
    const staleUntil = parsed.fetchedAt + BULK_STALE_TTL_MS;
    if (staleUntil <= now) {
      window.sessionStorage.removeItem(BULK_SESSION_STORAGE_KEY);
      return null;
    }
    const rawByIcao = parseBulkVatsimText(parsed.text);
    if (rawByIcao.size === 0) return null;
    return {
      fetchedAt: parsed.fetchedAt,
      expiresAt: parsed.fetchedAt + BULK_CACHE_TTL_MS,
      staleUntil,
      rawByIcao,
    };
  } catch {
    return null;
  }
}

function saveBulkSnapshotToStorage(fetchedAt: number, rawText: string): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    if (rawText.length > MAX_STORAGE_BYTES) return;
    window.sessionStorage.setItem(
      BULK_SESSION_STORAGE_KEY,
      JSON.stringify({ fetchedAt, text: rawText }),
    );
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function parseRetryAfterMs(headerVal: string | null): number {
  if (!headerVal) return VATSIM_ERROR_COOLDOWN_MS;
  const seconds = Number(headerVal);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, 10 * 60_000);
  }
  return VATSIM_ERROR_COOLDOWN_MS;
}

async function fetchBulkVatsimSnapshot(forceRefresh: boolean): Promise<BulkVatsimSnapshot> {
  const now = Date.now();

  if (!bulkSnapshot) {
    bulkSnapshot = loadBulkSnapshotFromStorage(now);
  }

  if (!forceRefresh && bulkSnapshot && bulkSnapshot.expiresAt > now) {
    return bulkSnapshot;
  }

  if (bulkInFlight) {
    return bulkInFlight;
  }

  if (vatsimCooldownUntil > now) {
    if (bulkSnapshot && bulkSnapshot.staleUntil > now) {
      return bulkSnapshot;
    }
    throw new MetarRateLimitError(vatsimCooldownUntil - now);
  }

  const request = (async () => {
    try {
      const res = await fetchWithTimeout('https://metar.vatsim.net/all', {
        headers: { Accept: 'text/plain' },
      });

      if (res.status === 429) {
        const retryMs = parseRetryAfterMs(res.headers.get('retry-after'));
        vatsimCooldownUntil = Date.now() + retryMs;
        throw new MetarRateLimitError(retryMs);
      }

      const contentType = res.headers.get('content-type') || '';
      if (!res.ok || contentType.includes('text/html')) {
        throw new Error(`VATSIM bulk METAR failed (${res.status})`);
      }

      const rawText = await res.text();
      const rawByIcao = parseBulkVatsimText(rawText);
      if (rawByIcao.size === 0) {
        throw new Error('VATSIM bulk METAR response was empty');
      }

      const fetchedAt = Date.now();
      const snapshot: BulkVatsimSnapshot = {
        fetchedAt,
        expiresAt: fetchedAt + BULK_CACHE_TTL_MS,
        staleUntil: fetchedAt + BULK_STALE_TTL_MS,
        rawByIcao,
      };
      bulkSnapshot = snapshot;
      vatsimCooldownUntil = 0;
      saveBulkSnapshotToStorage(fetchedAt, rawText);
      return snapshot;
    } catch (err) {
      if (err instanceof TypeError) {
        // Cloudflare drops CORS headers on 429 responses, surfacing as a TypeError network error in browsers.
        vatsimCooldownUntil = Math.max(vatsimCooldownUntil, Date.now() + VATSIM_ERROR_COOLDOWN_MS);
      }
      if (bulkSnapshot && bulkSnapshot.staleUntil > Date.now()) {
        return bulkSnapshot;
      }
      throw err;
    }
  })().finally(() => {
    bulkInFlight = null;
  });

  bulkInFlight = request;
  return request;
}

async function fetchSingleVatsimMetar(icao: string): Promise<MetarReport | null> {
  const now = Date.now();
  if (vatsimCooldownUntil > now) {
    throw new MetarRateLimitError(vatsimCooldownUntil - now);
  }

  const res = await fetchWithTimeout(
    `https://metar.vatsim.net/${encodeURIComponent(icao)}`,
    { headers: { Accept: 'text/plain' } },
  );

  if (res.status === 429) {
    const retryMs = parseRetryAfterMs(res.headers.get('retry-after'));
    vatsimCooldownUntil = Date.now() + retryMs;
    throw new MetarRateLimitError(retryMs);
  }

  if (res.status === 204 || res.status === 404) {
    return null;
  }

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok || contentType.includes('text/html')) {
    throw new Error(`METAR request failed (${res.status})`);
  }

  const rawText = (await res.text()).trim();
  const metar = rawText ? parseRawMetar(rawText, icao) : null;
  if (bulkSnapshot && rawText) {
    bulkSnapshot.rawByIcao.set(icao, rawText);
  }
  return metar;
}

async function fetchViaBackendApi(
  icao: string,
  bypassCache: boolean,
): Promise<{ hit: true; metar: MetarReport | null } | { hit: false }> {
  if (apiProxyStatus === 'unavailable') {
    return { hit: false };
  }

  const apiUrl = `./api/metar?icao=${encodeURIComponent(icao)}${
    bypassCache ? '&refresh=1' : ''
  }`;
  try {
    const res = await fetchWithTimeout(apiUrl, {
      headers: { Accept: 'application/json' },
    });
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/json')) {
      apiProxyStatus = 'available';
      const data = (await res.json()) as { metar?: MetarReport | null };
      return { hit: true, metar: data.metar ?? null };
    }
    // Static hosts (e.g. GitHub Pages) return 404 HTML or SPA index.html for /api/metar.
    if (res.status === 404 || !contentType.includes('application/json')) {
      apiProxyStatus = 'unavailable';
    }
  } catch {
    // Fall through to static-host fallback below
  }
  return { hit: false };
}

function cacheClientEntry(icao: string, metar: MetarReport | null, expiresAt?: number): void {
  const now = Date.now();
  clientMetarCache.set(icao, {
    fetchedAt: now,
    expiresAt: expiresAt ?? now + CLIENT_CACHE_TTL_MS,
    staleUntil: now + CLIENT_STALE_TTL_MS,
    metar,
  });
}

async function resolveMetarUncached(
  icao: string,
  bypassCache: boolean,
): Promise<MetarReport | null> {
  const cached = clientMetarCache.get(icao);

  // 1. Primary path: server-side /api/metar proxy (aviationweather.gov with automatic fallback)
  const apiResult = await fetchViaBackendApi(icao, bypassCache);
  if (apiResult.hit) {
    cacheClientEntry(icao, apiResult.metar);
    return apiResult.metar;
  }

  // 2. Static-host path (e.g. GitHub Pages):
  // Fetch the global VATSIM feed ONCE so clicking unlimited airports never trips per-IP rate limits.
  const now = Date.now();
  const shouldRefreshSingle =
    bypassCache &&
    bulkSnapshot !== null &&
    now - bulkSnapshot.fetchedAt < BULK_REFRESH_MIN_AGE_MS;

  if (shouldRefreshSingle) {
    if (cached && now - cached.fetchedAt < SINGLE_REFRESH_COOLDOWN_MS) {
      return cached.metar;
    }
    try {
      const metar = await fetchSingleVatsimMetar(icao);
      cacheClientEntry(icao, metar);
      return metar;
    } catch (err) {
      if (cached && cached.staleUntil > Date.now()) {
        return cached.metar;
      }
      throw err;
    }
  }

  try {
    const snapshot = await fetchBulkVatsimSnapshot(bypassCache);
    const rawLine = snapshot.rawByIcao.get(icao);
    const metar = rawLine ? parseRawMetar(rawLine, icao) : null;
    cacheClientEntry(icao, metar, snapshot.expiresAt);
    return metar;
  } catch (bulkErr) {
    // If bulk failed with a non-rate-limit issue (e.g. /all endpoint changed), try single ICAO once.
    if (!(bulkErr instanceof MetarRateLimitError) && vatsimCooldownUntil <= Date.now()) {
      try {
        const metar = await fetchSingleVatsimMetar(icao);
        cacheClientEntry(icao, metar);
        return metar;
      } catch {
        // Fall through to stale cache or rethrow below
      }
    }
    if (cached && cached.staleUntil > Date.now()) {
      return cached.metar;
    }
    throw bulkErr;
  }
}

export async function fetchMetar(
  icaoInput: string,
  options?: { signal?: AbortSignal; bypassCache?: boolean },
): Promise<MetarReport | null> {
  const icao = icaoInput.trim().toUpperCase();
  if (!ICAO_REGEX.test(icao)) return null;

  const bypassCache = Boolean(options?.bypassCache);
  const now = Date.now();

  if (!bypassCache) {
    const cached = clientMetarCache.get(icao);
    if (cached && cached.expiresAt > now) {
      return cached.metar;
    }
    // Fast-path synchronous lookup from an already-fresh bulk VATSIM snapshot
    if (apiProxyStatus === 'unavailable' && bulkSnapshot && bulkSnapshot.expiresAt > now) {
      const rawLine = bulkSnapshot.rawByIcao.get(icao);
      const metar = rawLine ? parseRawMetar(rawLine, icao) : null;
      cacheClientEntry(icao, metar, bulkSnapshot.expiresAt);
      return metar;
    }
  }

  const dedupeKey = bypassCache ? `${icao}:refresh` : icao;
  let pending = inFlightByIcao.get(dedupeKey);
  if (!pending) {
    pending = resolveMetarUncached(icao, bypassCache).finally(() => {
      inFlightByIcao.delete(dedupeKey);
    });
    inFlightByIcao.set(dedupeKey, pending);
  }

  return waitWithAbort(pending, options?.signal);
}

export function formatMetarObsTime(metar: MetarReport): string | null {
  if (typeof metar.obsTime === 'number' && Number.isFinite(metar.obsTime)) {
    const d = new Date(metar.obsTime * 1000);
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mm = String(d.getUTCMinutes()).padStart(2, '0');
    return `${hh}:${mm}Z`;
  }
  const zuluMatch = metar.rawOb.match(/\b\d{2}(\d{2})(\d{2})Z\b/);
  if (zuluMatch) {
    return `${zuluMatch[1]}:${zuluMatch[2]}Z`;
  }
  return null;
}

export function formatMetarWind(metar: MetarReport): string {
  if (metar.wspd === null || metar.wspd === undefined) return '—';
  if (metar.wspd === 0 && (metar.wdir === 0 || metar.wdir === null || metar.wdir === undefined)) {
    return 'Calm';
  }
  const dir =
    metar.wdir === 'VRB'
      ? 'VRB'
      : typeof metar.wdir === 'number'
        ? `${String(metar.wdir).padStart(3, '0')}°`
        : typeof metar.wdir === 'string' && metar.wdir.trim().length > 0
          ? metar.wdir.trim()
          : '—';
  const gust =
    typeof metar.wgst === 'number' && metar.wgst > 0 ? `G${Math.round(metar.wgst)}` : '';
  return `${dir} · ${Math.round(metar.wspd)}${gust} kt`;
}

export function formatMetarVisibility(metar: MetarReport): string {
  if (metar.cover === 'CAVOK' || metar.visib === 'CAVOK') return 'CAVOK';
  if (metar.rawOb) {
    const rawVis = extractRawVisibilityDisplay(metar.rawOb);
    if (rawVis) return rawVis;
  }
  if (metar.visib === null || metar.visib === undefined || metar.visib === '') return '—';
  const str = String(metar.visib).trim();
  if (str.endsWith('m') || str.endsWith('SM') || str.endsWith('km')) return str;
  return `${str} SM`;
}

export function formatMetarTempDew(metar: MetarReport): string {
  const hasTemp = typeof metar.temp === 'number' && Number.isFinite(metar.temp);
  const hasDewp = typeof metar.dewp === 'number' && Number.isFinite(metar.dewp);
  if (!hasTemp && !hasDewp) return '—';
  const t = hasTemp ? `${Math.round(metar.temp!)}°C` : '—';
  const d = hasDewp ? `${Math.round(metar.dewp!)}°C` : '—';
  return `${t} / ${d}`;
}

export function formatMetarAltimeter(metar: MetarReport): string {
  if (typeof metar.altim !== 'number' || !Number.isFinite(metar.altim)) return '—';
  const hpa = Math.round(metar.altim);
  const inhg = (metar.altim / 33.8639).toFixed(2);
  return `${hpa} hPa · ${inhg}"`;
}
