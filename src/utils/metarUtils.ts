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

const CLIENT_CACHE_TTL_MS = 60_000;

interface CachedClientEntry {
  expiresAt: number;
  metar: MetarReport | null;
}

const clientMetarCache = new Map<string, CachedClientEntry>();

export async function fetchMetar(
  icaoInput: string,
  options?: { signal?: AbortSignal; bypassCache?: boolean },
): Promise<MetarReport | null> {
  const icao = icaoInput.trim().toUpperCase();
  if (!ICAO_REGEX.test(icao)) return null;

  const now = Date.now();
  if (!options?.bypassCache) {
    const cached = clientMetarCache.get(icao);
    if (cached && cached.expiresAt > now) {
      return cached.metar;
    }
  }

  // Primary path: our server-side /api/metar proxy (aviationweather.gov with automatic fallback)
  const apiUrl = `./api/metar?icao=${encodeURIComponent(icao)}${
    options?.bypassCache ? '&refresh=1' : ''
  }`;
  try {
    const res = await fetch(apiUrl, {
      headers: { Accept: 'application/json' },
      signal: options?.signal,
    });
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/json')) {
      const data = (await res.json()) as { metar?: MetarReport | null };
      const metar = data.metar ?? null;
      clientMetarCache.set(icao, { expiresAt: now + CLIENT_CACHE_TTL_MS, metar });
      return metar;
    }
  } catch (err) {
    if (options?.signal?.aborted) throw err;
    // Fall through to static-host CORS fallback below
  }

  // Fallback path for static deployments (e.g. GitHub Pages) where /api/metar is not mounted
  const fallbackRes = await fetch(
    `https://metar.vatsim.net/${encodeURIComponent(icao)}`,
    { signal: options?.signal },
  );
  if (!fallbackRes.ok) {
    throw new Error(`METAR request failed (${fallbackRes.status})`);
  }
  const rawText = (await fallbackRes.text()).trim();
  const metar = rawText ? parseRawMetar(rawText, icao) : null;
  clientMetarCache.set(icao, { expiresAt: now + CLIENT_CACHE_TTL_MS, metar });
  return metar;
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
