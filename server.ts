import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ICAO_REGEX, parseRawMetar, type MetarReport } from './src/utils/metarParser.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const DIST_DIR = path.resolve(__dirname, 'dist');

const METAR_CACHE_TTL_MS = 5 * 60_000;
const METAR_STALE_TTL_MS = 30 * 60_000;
const METAR_CACHE_MAX_ENTRIES = 500;
const AWC_TIMEOUT_MS = 5_000;
const VATSIM_TIMEOUT_MS = 10_000;
const VATSIM_BULK_TTL_MS = 10 * 60_000;
const VATSIM_BULK_STALE_TTL_MS = 60 * 60_000;

interface MetarResult {
  metar: MetarReport | null;
  source: 'aviationweather.gov' | 'metar.vatsim.net';
}

interface CachedMetarEntry {
  expiresAt: number;
  staleUntil: number;
  result: MetarResult;
}

interface ServerVatsimBulkCache {
  expiresAt: number;
  staleUntil: number;
  rawByIcao: Map<string, string>;
}

const metarCache = new Map<string, CachedMetarEntry>();
const inFlightMetarRequests = new Map<string, Promise<MetarResult>>();
let vatsimBulkCache: ServerVatsimBulkCache | null = null;
let vatsimBulkInFlight: Promise<ServerVatsimBulkCache> | null = null;

function pruneMetarCache(now: number): void {
  for (const [key, entry] of metarCache.entries()) {
    if (entry.staleUntil <= now) {
      metarCache.delete(key);
    }
  }
  while (metarCache.size >= METAR_CACHE_MAX_ENTRIES) {
    const oldestKey = metarCache.keys().next().value;
    if (!oldestKey) break;
    metarCache.delete(oldestKey);
  }
}

function sanitizeMetarRecord(raw: unknown): MetarReport | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const rawOb = typeof record.rawOb === 'string' ? record.rawOb.trim() : '';
  const icaoId = typeof record.icaoId === 'string' ? record.icaoId.trim().toUpperCase() : '';
  if (!rawOb || !icaoId) return null;

  const clouds = Array.isArray(record.clouds)
    ? record.clouds
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c) => ({
          cover: typeof c.cover === 'string' ? c.cover : '',
          base: typeof c.base === 'number' && Number.isFinite(c.base) ? c.base : null,
        }))
        .filter((c) => c.cover.length > 0)
    : [];

  return {
    icaoId,
    rawOb,
    obsTime:
      typeof record.obsTime === 'number' && Number.isFinite(record.obsTime)
        ? record.obsTime
        : null,
    reportTime: typeof record.reportTime === 'string' ? record.reportTime : null,
    temp: typeof record.temp === 'number' && Number.isFinite(record.temp) ? record.temp : null,
    dewp: typeof record.dewp === 'number' && Number.isFinite(record.dewp) ? record.dewp : null,
    wdir:
      typeof record.wdir === 'number' || typeof record.wdir === 'string'
        ? record.wdir
        : null,
    wspd: typeof record.wspd === 'number' && Number.isFinite(record.wspd) ? record.wspd : null,
    wgst: typeof record.wgst === 'number' && Number.isFinite(record.wgst) ? record.wgst : null,
    visib:
      typeof record.visib === 'number' || typeof record.visib === 'string'
        ? record.visib
        : null,
    altim: typeof record.altim === 'number' && Number.isFinite(record.altim) ? record.altim : null,
    fltCat:
      record.fltCat === 'VFR' ||
      record.fltCat === 'MVFR' ||
      record.fltCat === 'IFR' ||
      record.fltCat === 'LIFR'
        ? record.fltCat
        : null,
    wxString: typeof record.wxString === 'string' ? record.wxString : null,
    cover: typeof record.cover === 'string' ? record.cover : null,
    clouds,
  };
}

async function fetchFromAviationWeather(icao: string): Promise<MetarResult> {
  const upstreamUrl = new URL('https://aviationweather.gov/api/data/metar');
  upstreamUrl.searchParams.set('ids', icao);
  upstreamUrl.searchParams.set('format', 'json');

  const upstreamRes = await fetch(upstreamUrl.toString(), {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'DEAT-Global-Route-Network/1.0',
    },
    signal: AbortSignal.timeout(AWC_TIMEOUT_MS),
  });

  if (upstreamRes.status === 204) {
    return { metar: null, source: 'aviationweather.gov' };
  }

  if (!upstreamRes.ok) {
    throw new Error(`AviationWeather HTTP ${upstreamRes.status}`);
  }

  const text = await upstreamRes.text();
  let parsed: unknown = [];
  if (text.trim().length > 0) {
    parsed = JSON.parse(text);
  }

  const firstMatch = Array.isArray(parsed)
    ? parsed.find(
        (item) =>
          item &&
          typeof item === 'object' &&
          typeof (item as Record<string, unknown>).icaoId === 'string' &&
          ((item as Record<string, unknown>).icaoId as string).toUpperCase() === icao,
      ) ?? parsed[0]
    : null;

  return {
    metar: sanitizeMetarRecord(firstMatch),
    source: 'aviationweather.gov',
  };
}

function parseVatsimBulkLines(rawText: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    const first = parts[0]?.toUpperCase() ?? '';
    let code = '';
    if (first === 'METAR' || first === 'SPECI') {
      const second = parts[1]?.toUpperCase() ?? '';
      if (ICAO_REGEX.test(second)) code = second;
    } else if (ICAO_REGEX.test(first)) {
      code = first;
    }
    if (code) {
      map.set(code, line);
    }
  }
  return map;
}

async function getVatsimBulkSnapshot(): Promise<ServerVatsimBulkCache> {
  const now = Date.now();
  if (vatsimBulkCache && vatsimBulkCache.expiresAt > now) {
    return vatsimBulkCache;
  }
  if (vatsimBulkInFlight) {
    return vatsimBulkInFlight;
  }

  const req = (async () => {
    try {
      const res = await fetch('https://metar.vatsim.net/all', {
        headers: {
          Accept: 'text/plain',
          'User-Agent': 'DEAT-Global-Route-Network/1.0',
        },
        signal: AbortSignal.timeout(VATSIM_TIMEOUT_MS),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!res.ok || contentType.includes('text/html')) {
        throw new Error(`VATSIM bulk METAR HTTP ${res.status}`);
      }
      const rawText = await res.text();
      const rawByIcao = parseVatsimBulkLines(rawText);
      if (rawByIcao.size === 0) {
        throw new Error('VATSIM bulk METAR feed returned no stations');
      }
      const finishedAt = Date.now();
      const snapshot: ServerVatsimBulkCache = {
        expiresAt: finishedAt + VATSIM_BULK_TTL_MS,
        staleUntil: finishedAt + VATSIM_BULK_STALE_TTL_MS,
        rawByIcao,
      };
      vatsimBulkCache = snapshot;
      return snapshot;
    } catch (err) {
      if (vatsimBulkCache && vatsimBulkCache.staleUntil > Date.now()) {
        return vatsimBulkCache;
      }
      throw err;
    }
  })().finally(() => {
    vatsimBulkInFlight = null;
  });

  vatsimBulkInFlight = req;
  return req;
}

async function fetchFromVatsim(icao: string): Promise<MetarResult> {
  const snapshot = await getVatsimBulkSnapshot();
  const rawLine = snapshot.rawByIcao.get(icao);
  const metar = rawLine ? parseRawMetar(rawLine, icao) : null;
  return { metar, source: 'metar.vatsim.net' };
}

async function resolveMetarWithFallback(icao: string): Promise<MetarResult> {
  try {
    return await fetchFromAviationWeather(icao);
  } catch {
    // AviationWeather.gov occasionally stalls or times out; transparently fall back to VATSIM NOAA feed.
    return await fetchFromVatsim(icao);
  }
}

async function handleMetarRequest(req: Request, res: Response): Promise<void> {
  const rawIcao =
    typeof req.query.icao === 'string'
      ? req.query.icao
      : typeof req.params.icao === 'string'
        ? req.params.icao
        : '';
  const icao = rawIcao.trim().toUpperCase();

  if (!ICAO_REGEX.test(icao)) {
    res.status(400).json({ error: 'Invalid airport ICAO code.' });
    return;
  }

  const bypassCache = req.query.refresh === '1';
  const now = Date.now();
  const cached = metarCache.get(icao);
  if (!bypassCache && cached && cached.expiresAt > now) {
    res.setHeader('Cache-Control', 'public, max-age=180');
    res.json(cached.result);
    return;
  }

  try {
    let pending = inFlightMetarRequests.get(icao);
    if (!pending) {
      pending = resolveMetarWithFallback(icao).finally(() => {
        inFlightMetarRequests.delete(icao);
      });
      inFlightMetarRequests.set(icao, pending);
    }

    const result = await pending;
    const finishedAt = Date.now();
    pruneMetarCache(finishedAt);
    metarCache.set(icao, {
      expiresAt: finishedAt + METAR_CACHE_TTL_MS,
      staleUntil: finishedAt + METAR_STALE_TTL_MS,
      result,
    });

    res.setHeader('Cache-Control', 'public, max-age=180');
    res.json(result);
  } catch {
    if (cached && cached.staleUntil > now) {
      res.setHeader('Cache-Control', 'public, max-age=30');
      res.json(cached.result);
      return;
    }
    res.status(502).json({ error: 'Unable to reach METAR weather services.' });
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/metar', handleMetarRequest);
  app.get('/api/metar/:icao', handleMetarRequest);

  if (IS_PRODUCTION) {
    app.use(express.static(DIST_DIR));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      const indexFile = path.join(DIST_DIR, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
