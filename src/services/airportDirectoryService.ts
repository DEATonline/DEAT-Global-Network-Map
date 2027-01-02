export interface ExternalAirportInfo {
  icao: string;
  name: string;
  city: string;
  country: string;
}

const DIRECTORY_CACHE_KEY = 'deat_airport_directory_cache_v1';
const MAX_CACHE_ENTRIES = 600;
const DIRECTORY_URLS = [
  'https://cdn.jsdelivr.net/gh/mwgg/Airports@master/airports.json',
  'https://raw.githubusercontent.com/mwgg/Airports/master/airports.json',
] as const;

let memoryCache: Map<string, ExternalAirportInfo> | null = null;
let fullDirectory: Record<string, Record<string, unknown>> | null = null;
let directoryPromise: Promise<Record<string, Record<string, unknown>> | null> | null = null;

function normalizeIcao(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

function getMemoryCache(): Map<string, ExternalAirportInfo> {
  if (memoryCache) return memoryCache;
  const map = new Map<string, ExternalAirportInfo>();
  try {
    const raw = localStorage.getItem(DIRECTORY_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        for (const [key, val] of Object.entries(parsed)) {
          if (!val || typeof val !== 'object') continue;
          const obj = val as Record<string, unknown>;
          const icao = normalizeIcao(key);
          const name = typeof obj.name === 'string' ? obj.name.trim() : '';
          const city = typeof obj.city === 'string' ? obj.city.trim() : '';
          const country = typeof obj.country === 'string' ? obj.country.trim().toUpperCase() : '';
          if (icao && (name || city)) {
            map.set(icao, { icao, name, city, country });
          }
        }
      }
    }
  } catch {
    // Ignore storage read errors
  }
  memoryCache = map;
  return map;
}

function persistMemoryCache(map: Map<string, ExternalAirportInfo>): void {
  try {
    const entries = [...map.entries()].slice(-MAX_CACHE_ENTRIES);
    const obj: Record<string, ExternalAirportInfo> = {};
    for (const [k, v] of entries) {
      obj[k] = v;
    }
    localStorage.setItem(DIRECTORY_CACHE_KEY, JSON.stringify(obj));
  } catch {
    // Ignore storage write errors
  }
}

async function loadFullDirectory(): Promise<Record<string, Record<string, unknown>> | null> {
  if (fullDirectory) return fullDirectory;
  if (directoryPromise) return directoryPromise;

  directoryPromise = (async () => {
    for (const url of DIRECTORY_URLS) {
      try {
        const res = await fetch(url, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(12_000),
        });
        if (!res.ok) continue;
        const json = (await res.json()) as unknown;
        if (json && typeof json === 'object' && !Array.isArray(json)) {
          fullDirectory = json as Record<string, Record<string, unknown>>;
          return fullDirectory;
        }
      } catch {
        // Try next mirror URL
      }
    }
    return null;
  })().finally(() => {
    directoryPromise = null;
  });

  return directoryPromise;
}

export function getCachedAirportInfos(icaos: string[]): Record<string, ExternalAirportInfo> {
  const cache = getMemoryCache();
  const out: Record<string, ExternalAirportInfo> = {};
  for (const raw of icaos) {
    const icao = normalizeIcao(raw);
    const hit = cache.get(icao);
    if (hit) out[icao] = hit;
  }
  return out;
}

export async function resolveExternalAirportInfos(
  icaos: string[],
): Promise<Record<string, ExternalAirportInfo>> {
  const cache = getMemoryCache();
  const unique = [...new Set(icaos.map(normalizeIcao).filter((c) => c.length >= 3))];
  const result: Record<string, ExternalAirportInfo> = {};
  const missing: string[] = [];

  for (const icao of unique) {
    const hit = cache.get(icao);
    if (hit) {
      result[icao] = hit;
    } else {
      missing.push(icao);
    }
  }

  if (missing.length === 0) return result;

  const dir = await loadFullDirectory();
  if (!dir) return result;

  let added = false;
  for (const icao of missing) {
    const raw = dir[icao];
    if (!raw || typeof raw !== 'object') continue;
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    const city = typeof raw.city === 'string' ? raw.city.trim() : '';
    const country = typeof raw.country === 'string' ? raw.country.trim().toUpperCase() : '';
    if (!name && !city) continue;
    const info: ExternalAirportInfo = { icao, name, city, country };
    cache.set(icao, info);
    result[icao] = info;
    added = true;
  }

  if (added) {
    persistMemoryCache(cache);
  }

  return result;
}

export function formatExternalAirportLabel(info: ExternalAirportInfo): string {
  if (info.city && info.name) {
    if (info.name.toLowerCase().includes(info.city.toLowerCase())) {
      return info.name;
    }
    return `${info.city} · ${info.name}`;
  }
  return info.name || info.city || info.icao;
}

export function formatExternalAirportTooltip(info: ExternalAirportInfo): string {
  const parts: string[] = [];
  if (info.name) parts.push(info.name);
  const loc = [info.city, info.country].filter(Boolean).join(', ');
  if (loc && !info.name.toLowerCase().includes(info.city.toLowerCase())) {
    parts.push(loc);
  } else if (info.country) {
    parts.push(info.country);
  }
  return parts.join(' · ') || info.icao;
}
