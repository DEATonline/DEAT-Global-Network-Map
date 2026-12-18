import * as d3 from 'd3';
import {
  Airport,
  CONTINENTS,
  Continent,
  DEFAULT_ROUTE_COLOR,
  NetworkData,
  RouteSector,
} from '../types/network';

const SMALL_CONNECTORS = new Set([
  'am',
  'an',
  'de',
  'da',
  'do',
  'dos',
  'das',
  'del',
  'der',
  'des',
  'du',
  'la',
  'le',
  'les',
  'of',
  'on',
  'und',
  'sur',
  'im',
]);

/**
 * Preserves natural mixed-case city names (e.g. "Frankfurt am Main", "New York JFK",
 * "Rio de Janeiro", "St. John's"). If a legacy database record is stored entirely in
 * lowercase, smartly formats it for clean cartographic display.
 */
export function formatCityName(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (trimmed !== trimmed.toLowerCase()) {
    return trimmed;
  }

  return trimmed
    .split(/(\s+|-)/)
    .map((part, idx) => {
      if (!part || /^\s+$/.test(part) || part === '-') return part;
      const lower = part.toLowerCase();
      if (idx > 0 && SMALL_CONNECTORS.has(lower)) {
        return lower;
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join('');
}

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value);
}

/**
 * Returns true if a 6-digit hex color is perceptually bright enough that dark ink
 * provides better legibility than white text (WCAG relative luminance).
 */
export function isLightHexColor(hex: string): boolean {
  if (!isValidHexColor(hex)) return false;
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.5;
}

export function normalizeRouteColor(color?: string): string {
  const raw = typeof color === 'string' ? color.trim() : '';
  return (isValidHexColor(raw) ? raw : DEFAULT_ROUTE_COLOR).toLowerCase();
}

/**
 * Given one or more focused routes, returns the other legs belonging to the same
 * cargo hopping setup(s): routes with `cargoHopping === true` and matching color.
 * Prefers legs connected via shared airports so separate setups reusing a color stay
 * isolated; for custom (non-default) colors with no touching legs, falls back to all
 * same-color cargo-hopping legs.
 */
export function findCargoHoppingSiblingItems<
  T extends { key: string; route: RouteSector; color?: string },
>(seedItems: T[], allItems: T[]): T[] {
  const cargoSeeds = seedItems.filter((item) => Boolean(item.route.cargoHopping));
  if (cargoSeeds.length === 0) return [];

  const seedKeys = new Set(seedItems.map((item) => item.key));
  const defaultColor = DEFAULT_ROUTE_COLOR.toLowerCase();
  const resultMap = new Map<string, T>();

  const seedsByColor = new Map<string, T[]>();
  for (const seed of cargoSeeds) {
    const col = normalizeRouteColor(seed.color ?? seed.route.color);
    const list = seedsByColor.get(col) || [];
    list.push(seed);
    seedsByColor.set(col, list);
  }

  for (const [color, groupSeeds] of seedsByColor.entries()) {
    const sameColorCandidates = allItems.filter(
      (item) =>
        !seedKeys.has(item.key) &&
        Boolean(item.route.cargoHopping) &&
        normalizeRouteColor(item.color ?? item.route.color) === color,
    );
    if (sameColorCandidates.length === 0) continue;

    const visitedAirports = new Set<string>();
    for (const s of groupSeeds) {
      visitedAirports.add(s.route.origin);
      visitedAirports.add(s.route.dest);
    }

    const connected: T[] = [];
    const remaining = new Set<T>(sameColorCandidates);
    let grew = true;
    while (grew) {
      grew = false;
      for (const cand of remaining) {
        if (visitedAirports.has(cand.route.origin) || visitedAirports.has(cand.route.dest)) {
          connected.push(cand);
          visitedAirports.add(cand.route.origin);
          visitedAirports.add(cand.route.dest);
          remaining.delete(cand);
          grew = true;
        }
      }
    }

    const matched =
      connected.length > 0
        ? connected
        : color !== defaultColor
          ? sameColorCandidates
          : [];

    for (const item of matched) {
      resultMap.set(item.key, item);
    }
  }

  return [...resultMap.values()];
}

export function isValidIcao(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z0-9]{3,4}$/.test(value.trim().toUpperCase());
}

export function parseAircraftList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return [
      ...new Set(
        raw
          .map((item) => String(item ?? '').trim())
          .filter(Boolean)
          .slice(0, 20),
      ),
    ];
  }
  if (typeof raw === 'string') {
    return [
      ...new Set(
        raw
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
          .slice(0, 20),
      ),
    ];
  }
  return ['A320neo'];
}

export function parseRegistrationList(raw: unknown): string[] {
  const items = Array.isArray(raw)
    ? raw.map((item) => String(item ?? ''))
    : typeof raw === 'string'
      ? raw.split(',')
      : [];

  return [
    ...new Set(
      items
        .map((item) => item.trim().toUpperCase().slice(0, 20))
        .filter(Boolean)
        .slice(0, 50),
    ),
  ];
}

export function sanitizeNetworkPayload(payload: unknown): NetworkData {
  if (!payload || typeof payload !== 'object') {
    return { airports: [], routes: [] };
  }
  const obj = payload as Record<string, unknown>;
  const rawAirports = Array.isArray(obj.airports) ? obj.airports : [];
  const rawRoutes = Array.isArray(obj.routes) ? obj.routes : [];
  const legacyColor = isValidHexColor(obj.routeColor) ? obj.routeColor : DEFAULT_ROUTE_COLOR;

  const seenIcao = new Set<string>();
  const airports: Airport[] = [];

  for (const item of rawAirports) {
    if (!item || typeof item !== 'object') continue;
    const a = item as Record<string, unknown>;
    if (typeof a.icao !== 'string' || typeof a.city !== 'string') continue;

    const icao = a.icao.trim().toUpperCase().slice(0, 4);
    if (!/^[A-Z0-9]{3,4}$/.test(icao) || seenIcao.has(icao)) continue;
    seenIcao.add(icao);

    const latNum = Number(a.lat);
    const lonNum = Number(a.lon);
    if (Number.isNaN(latNum) || Number.isNaN(lonNum)) continue;

    const continentRaw = String(a.continent || 'Europe').trim();
    const continent = CONTINENTS.includes(continentRaw as Continent) ? continentRaw : continentRaw || 'Europe';

    airports.push({
      icao,
      city: formatCityName(a.city).slice(0, 80),
      lat: Math.max(-85, Math.min(85, latNum)),
      lon: Math.max(-180, Math.min(180, lonNum)),
      continent,
      isHub: Boolean(a.isHub),
      active: a.active === undefined ? true : Boolean(a.active),
      remarks: String(a.remarks ?? '').trim().slice(0, 300),
    });
  }

  const validCodes = new Set(airports.map((a) => a.icao));
  const routes: RouteSector[] = [];

  for (const item of rawRoutes) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const origin = typeof r.origin === 'string' ? r.origin.trim().toUpperCase() : '';
    const dest = typeof r.dest === 'string' ? r.dest.trim().toUpperCase() : '';
    if (!validCodes.has(origin) || !validCodes.has(dest) || origin === dest) continue;

    const list = parseAircraftList(r.aircraftTypes ?? r.aircraft);
    const registrations = parseRegistrationList(r.registrations ?? r.registration);
    const color = isValidHexColor(r.color) ? r.color : legacyColor;
    const routeType = String(r.type ?? r.frequency ?? 'Scheduled').trim().slice(0, 40) || 'Scheduled';
    const routeGroup = typeof r.routeGroup === 'string' ? r.routeGroup.trim().slice(0, 48) : '';

    routes.push({
      origin,
      dest,
      aircraftTypes: list.length ? list : ['A320neo'],
      registrations,
      type: routeType,
      ...(routeGroup ? { routeGroup } : {}),
      remarks: String(r.remarks ?? '').trim().slice(0, 300),
      color,
      active: r.active === undefined ? true : Boolean(r.active),
      cargoHopping: Boolean(r.cargoHopping),
    });
  }

  return { airports, routes };
}

export function calculateGreatCircleNm(src: Pick<Airport, 'lon' | 'lat'>, dst: Pick<Airport, 'lon' | 'lat'>): number {
  const rad = d3.geoDistance([src.lon, src.lat], [dst.lon, dst.lat]);
  return Math.round((rad * 6371) / 1.852);
}

/**
 * Estimates typical airline block flight time automatically from great-circle
 * nautical miles (cruise speed scaled by stage length + climb/descent/taxi buffer),
 * rounded to the nearest 5 minutes.
 */
export function estimateFlightTime(distanceNm: number): string {
  if (!Number.isFinite(distanceNm) || distanceNm <= 0) return '—';
  const cruiseKts = distanceNm < 400 ? 380 : distanceNm < 2000 ? 440 : 475;
  const bufferMin = distanceNm < 400 ? 25 : distanceNm < 2000 ? 28 : 30;
  const rawMinutes = (distanceNm / cruiseKts) * 60 + bufferMin;
  const rounded = Math.max(30, Math.round(rawMinutes / 5) * 5);
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hours === 0) return `~${mins}m`;
  return `~${hours}h ${String(mins).padStart(2, '0')}m`;
}

export function getRouteKey(route: { origin: string; dest: string; type?: string }, index?: number): string {
  return index !== undefined ? `${route.origin}->${route.dest}#${index}` : `${route.origin}->${route.dest}`;
}

export function getUnorderedPairKey(a: string, b: string): string {
  return a < b ? `${a}<->${b}` : `${b}<->${a}`;
}

function getCanonicalUpNormal(
  startPt: [number, number],
  endPt: [number, number],
): { nx: number; ny: number; tx: number; ty: number; chordLen: number } {
  const canonicalForward =
    startPt[0] < endPt[0] || (startPt[0] === endPt[0] && startPt[1] <= endPt[1]);
  const a = canonicalForward ? startPt : endPt;
  const b = canonicalForward ? endPt : startPt;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const chordLen = Math.hypot(dx, dy) || 1;
  const tx = dx / chordLen;
  const ty = dy / chordLen;
  // Canonical normal pointing generally northward (-y in SVG when tx > 0)
  return { nx: ty, ny: -tx, tx, ty, chordLen };
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-6) {
    const dx = px - ax;
    const dy = py - ay;
    return dx * dx + dy * dy;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  const cx = ax + t * abx;
  const cy = ay + t * aby;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

function crossesAntimeridian(
  src: Pick<Airport, 'lon' | 'lat'>,
  dst: Pick<Airport, 'lon' | 'lat'>,
): boolean {
  const interp = d3.geoInterpolate([src.lon, src.lat], [dst.lon, dst.lat]);
  let prevLon: number | null = null;
  for (let i = 0; i <= 16; i++) {
    const [lon] = interp(i / 16);
    if (prevLon !== null && Math.abs(lon - prevLon) > 170) {
      return true;
    }
    prevLon = lon;
  }
  return false;
}

const SOLVER_SAMPLE_TS = [0.2, 0.35, 0.5, 0.65, 0.8] as const;
const CANDIDATE_MULTIPLIERS = [-1.0, -0.78, -0.56, -0.35, -0.18, 0, 0.18, 0.35, 0.56, 0.78, 1.0] as const;

/**
 * Computes smart perpendicular curve offsets (in base projected SVG pixels) for every
 * unordered airport pair in a route list by combining:
 * 1. Airline-style gentle poleward arcs (stronger on short/medium haul, tapered on long haul)
 * 2. Hub angular fanning so spokes leaving busy airports at tight bearings spread cleanly
 * 3. Intermediate airport pin avoidance so arcs bow cleanly around stations they would slice through
 * 4. Corridor de-overlapping so nearby roughly parallel routes fan into distinct visual lanes
 *
 * Returns a Map keyed by unordered airport pair (`getUnorderedPairKey(origin, dest)`).
 */
export function computeDeclutteredRouteOffsets(
  routes: ReadonlyArray<Pick<RouteSector, 'origin' | 'dest'>>,
  airportByIcao: Map<string, Airport>,
  visibleAirports: ReadonlyArray<Airport>,
  projection: d3.GeoProjection,
): Map<string, number> {
  const result = new Map<string, number>();

  interface PairWorkItem {
    pairKey: string;
    aIcao: string;
    bIcao: string;
    srcPt: [number, number];
    dstPt: [number, number];
    nx: number;
    ny: number;
    tx: number;
    ty: number;
    chordLen: number;
    midLat: number;
    arcScale: number;
    maxBend: number;
    baseSamplePts: Array<[number, number]>;
    fullStart: [number, number];
    fullEnd: [number, number];
    bbox: { minX: number; maxX: number; minY: number; maxY: number };
    hubFanBias: number;
  }

  // Deduplicate by unordered airport pair
  const pairSeen = new Set<string>();
  const workItems: PairWorkItem[] = [];

  for (const r of routes) {
    const pairKey = getUnorderedPairKey(r.origin, r.dest);
    if (pairSeen.has(pairKey)) continue;
    pairSeen.add(pairKey);

    const aIcao = r.origin < r.dest ? r.origin : r.dest;
    const bIcao = r.origin < r.dest ? r.dest : r.origin;
    const src = airportByIcao.get(aIcao);
    const dst = airportByIcao.get(bIcao);
    if (!src || !dst) continue;

    // Antimeridian-crossing trans-Pacific routes keep pure great-circle arcs
    if (crossesAntimeridian(src, dst)) {
      result.set(pairKey, 0);
      continue;
    }

    const pA = projection([src.lon, src.lat]);
    const pB = projection([dst.lon, dst.lat]);
    if (!pA || !pB || Number.isNaN(pA[0]) || Number.isNaN(pB[0])) {
      result.set(pairKey, 0);
      continue;
    }

    const { nx, ny, tx, ty, chordLen } = getCanonicalUpNormal(pA, pB);
    if (chordLen < 4) {
      result.set(pairKey, 0);
      continue;
    }

    const interp = d3.geoInterpolate([src.lon, src.lat], [dst.lon, dst.lat]);
    const baseSamplePts: Array<[number, number]> = [];
    let minX = Math.min(pA[0], pB[0]);
    let maxX = Math.max(pA[0], pB[0]);
    let minY = Math.min(pA[1], pB[1]);
    let maxY = Math.max(pA[1], pB[1]);

    for (const t of SOLVER_SAMPLE_TS) {
      const pt = projection(interp(t));
      if (pt && !Number.isNaN(pt[0]) && !Number.isNaN(pt[1])) {
        baseSamplePts.push(pt);
        if (pt[0] < minX) minX = pt[0];
        if (pt[0] > maxX) maxX = pt[0];
        if (pt[1] < minY) minY = pt[1];
        if (pt[1] > maxY) maxY = pt[1];
      }
    }
    if (baseSamplePts.length !== SOLVER_SAMPLE_TS.length) {
      result.set(pairKey, 0);
      continue;
    }

    // Taper artificial curvature on long-haul routes whose great-circle already sweeps gracefully
    const arcScale =
      chordLen <= 180
        ? 1
        : chordLen >= 420
          ? 0.25
          : 1 - ((chordLen - 180) / 240) * 0.75;

    const maxBend = Math.min(34, chordLen * 0.26) * Math.max(0.38, arcScale);
    const midLat = (src.lat + dst.lat) * 0.5;

    workItems.push({
      pairKey,
      aIcao,
      bIcao,
      srcPt: pA,
      dstPt: pB,
      nx,
      ny,
      tx,
      ty,
      chordLen,
      midLat,
      arcScale,
      maxBend,
      baseSamplePts,
      fullStart: pA,
      fullEnd: pB,
      bbox: { minX, maxX, minY, maxY },
      hubFanBias: 0,
    });
  }

  // Stage 1: Hub Angular Fanning — detect spokes leaving any airport in tight angular cones
  interface SpokeEntry {
    itemIdx: number;
    angle: number;
    chordLen: number;
    uPerpX: number;
    uPerpY: number;
  }
  const spokesByAirport = new Map<string, SpokeEntry[]>();
  const addSpoke = (
    icao: string,
    itemIdx: number,
    fromPt: [number, number],
    toPt: [number, number],
    chordLen: number,
  ) => {
    const angle = Math.atan2(toPt[1] - fromPt[1], toPt[0] - fromPt[0]);
    const list = spokesByAirport.get(icao) || [];
    list.push({
      itemIdx,
      angle,
      chordLen,
      uPerpX: -Math.sin(angle),
      uPerpY: Math.cos(angle),
    });
    spokesByAirport.set(icao, list);
  };

  workItems.forEach((item, idx) => {
    addSpoke(item.aIcao, idx, item.srcPt, item.dstPt, item.chordLen);
    addSpoke(item.bIcao, idx, item.dstPt, item.srcPt, item.chordLen);
  });

  const CONE_RAD = 0.42; // ~24 degrees
  for (const spokes of spokesByAirport.values()) {
    if (spokes.length < 2) continue;
    spokes.sort((a, b) => a.angle - b.angle);

    // Group contiguous spokes within CONE_RAD
    const clusters: SpokeEntry[][] = [[spokes[0]]];
    for (let i = 1; i < spokes.length; i++) {
      const prev = spokes[i - 1];
      const cur = spokes[i];
      if (cur.angle - prev.angle <= CONE_RAD) {
        clusters[clusters.length - 1].push(cur);
      } else {
        clusters.push([cur]);
      }
    }
    // Merge wrap-around cluster across -PI / +PI boundary if applicable
    if (clusters.length > 1) {
      const first = clusters[0][0];
      const lastCluster = clusters[clusters.length - 1];
      const last = lastCluster[lastCluster.length - 1];
      if (first.angle + Math.PI * 2 - last.angle <= CONE_RAD) {
        clusters[0] = [...lastCluster, ...clusters[0]];
        clusters.pop();
      }
    }

    for (const cluster of clusters) {
      if (cluster.length < 2) continue;
      const m = cluster.length;
      cluster.forEach((sp, rank) => {
        const item = workItems[sp.itemIdx];
        const normRank = m > 1 ? (rank / (m - 1)) * 2 - 1 : 0; // -1 .. +1
        const alignSign = sp.uPerpX * item.nx + sp.uPerpY * item.ny >= 0 ? 1 : -1;
        // Spread outer spokes outward in opposite directions; gently cap magnitude
        const nudge = normRank * alignSign * Math.min(11, item.maxBend * 0.48);
        item.hubFanBias += nudge * 0.5;
      });
    }
  }

  // Project visible airports once for fast pin-avoidance checks
  const projectedPins: Array<{ icao: string; x: number; y: number; isHub: boolean }> = [];
  for (const ap of visibleAirports) {
    const pt = projection([ap.lon, ap.lat]);
    if (!pt || Number.isNaN(pt[0]) || Number.isNaN(pt[1])) continue;
    projectedPins.push({ icao: ap.icao, x: pt[0], y: pt[1], isHub: Boolean(ap.isHub) });
  }

  // Stage 2: Process longer routes first so major corridors claim their natural path
  // and shorter regional routes smoothly bow around them and around intermediate pins.
  const processingOrder = workItems
    .map((_, idx) => idx)
    .sort((ia, ib) => {
      const diff = workItems[ib].chordLen - workItems[ia].chordLen;
      if (Math.abs(diff) > 0.5) return diff;
      return workItems[ia].pairKey.localeCompare(workItems[ib].pairKey);
    });

  interface PlacedCurve {
    tx: number;
    ty: number;
    bbox: { minX: number; maxX: number; minY: number; maxY: number };
    pts: Array<[number, number]>;
  }
  const placedCurves: PlacedCurve[] = [];

  for (const itemIdx of processingOrder) {
    const item = workItems[itemIdx];
    const { maxBend, chordLen, nx, ny, tx, ty, arcScale, midLat, baseSamplePts } = item;

    if (maxBend < 1) {
      result.set(item.pairKey, 0);
      continue;
    }

    // Airline-style default arch preference (poleward gentle arc + hub fanning bias)
    const hemiSign = midLat >= 0 ? 1 : -1;
    const baseMag = Math.min(13, Math.max(3.5, chordLen * 0.085)) * arcScale;
    const rawPreferred = hemiSign * baseMag + item.hubFanBias;
    const preferredBend = Math.max(-maxBend * 0.85, Math.min(maxBend * 0.85, rawPreferred));

    // Pre-filter nearby intermediate pins inside expanded AABB
    const pinMargin = maxBend + 22;
    const nearbyPins = projectedPins.filter(
      (pin) =>
        pin.icao !== item.aIcao &&
        pin.icao !== item.bIcao &&
        pin.x >= item.bbox.minX - pinMargin &&
        pin.x <= item.bbox.maxX + pinMargin &&
        pin.y >= item.bbox.minY - pinMargin &&
        pin.y <= item.bbox.maxY + pinMargin,
    );

    // Pre-filter already-placed roughly parallel corridor routes inside expanded AABB
    const corrMargin = maxBend + 16;
    const nearbyCorridors = placedCurves.filter(
      (pc) =>
        Math.abs(pc.tx * tx + pc.ty * ty) > 0.7 &&
        pc.bbox.maxX >= item.bbox.minX - corrMargin &&
        pc.bbox.minX <= item.bbox.maxX + corrMargin &&
        pc.bbox.maxY >= item.bbox.minY - corrMargin &&
        pc.bbox.minY <= item.bbox.maxY + corrMargin,
    );

    // Build candidate bend values
    const candidates: number[] = CANDIDATE_MULTIPLIERS.map((m) => m * maxBend);
    candidates.push(preferredBend);

    const corridorRadius = Math.min(13.5, Math.max(5.5, chordLen * 0.24));
    const corridorRadiusSq = corridorRadius * corridorRadius;

    let bestBend = preferredBend;
    let bestCost = Number.POSITIVE_INFINITY;
    let bestPts: Array<[number, number]> = baseSamplePts;

    for (const bend of candidates) {
      const shiftedPts: Array<[number, number]> = baseSamplePts.map((pt, sIdx) => {
        const w = Math.sin(Math.PI * SOLVER_SAMPLE_TS[sIdx]) * bend;
        return [pt[0] + nx * w, pt[1] + ny * w];
      });

      let cost = 0;

      // 1. Intermediate Airport Pin Avoidance
      if (nearbyPins.length > 0) {
        const polyPts: Array<[number, number]> = [item.fullStart, ...shiftedPts, item.fullEnd];
        for (const pin of nearbyPins) {
          const clearR = Math.min(pin.isHub ? 19 : 13.5, Math.max(7, chordLen * 0.42));
          const clearRSq = clearR * clearR;
          let minDistSq = Number.POSITIVE_INFINITY;
          for (let seg = 0; seg < polyPts.length - 1; seg++) {
            const dSq = pointToSegmentDistSq(
              pin.x,
              pin.y,
              polyPts[seg][0],
              polyPts[seg][1],
              polyPts[seg + 1][0],
              polyPts[seg + 1][1],
            );
            if (dSq < minDistSq) minDistSq = dSq;
          }
          if (minDistSq < clearRSq) {
            const ratio = 1 - Math.sqrt(minDistSq) / clearR;
            cost += (pin.isHub ? 15 : 8.5) * ratio * ratio;
          }
        }
      }

      // 2. Corridor De-Overlap against already-placed roughly parallel routes
      if (nearbyCorridors.length > 0) {
        for (const corr of nearbyCorridors) {
          let pairOverlap = 0;
          for (let i = 0; i < shiftedPts.length; i++) {
            const px = shiftedPts[i][0];
            const py = shiftedPts[i][1];
            let minDSq = Number.POSITIVE_INFINITY;
            for (let j = 0; j < corr.pts.length - 1; j++) {
              const dSq = pointToSegmentDistSq(
                px,
                py,
                corr.pts[j][0],
                corr.pts[j][1],
                corr.pts[j + 1][0],
                corr.pts[j + 1][1],
              );
              if (dSq < minDSq) minDSq = dSq;
            }
            if (minDSq < corridorRadiusSq) {
              const ratio = 1 - Math.sqrt(minDSq) / corridorRadius;
              pairOverlap += ratio * ratio;
            }
          }
          if (pairOverlap > 0) {
            cost += 6.2 * pairOverlap;
          }
        }
      }

      // 3. Airline aesthetic & Hub Fanning preference
      const normDiff = (bend - preferredBend) / Math.max(8, maxBend);
      cost += 1.65 * normDiff * normDiff;

      // Mild restraint against extreme bows unless needed to clear clutter
      const normMag = bend / Math.max(8, maxBend);
      cost += 0.4 * normMag * normMag;

      // Keep unobstructed short/medium hops gracefully curved rather than ruler-flat
      if (Math.abs(bend) < 1.5 && arcScale > 0.45) {
        cost += 0.45 * arcScale;
      }

      if (cost < bestCost) {
        bestCost = cost;
        bestBend = bend;
        bestPts = shiftedPts;
      }
    }

    result.set(item.pairKey, bestBend);

    // Record placed polyline for subsequent corridor checks
    let pMinX = Math.min(item.fullStart[0], item.fullEnd[0]);
    let pMaxX = Math.max(item.fullStart[0], item.fullEnd[0]);
    let pMinY = Math.min(item.fullStart[1], item.fullEnd[1]);
    let pMaxY = Math.max(item.fullStart[1], item.fullEnd[1]);
    for (const pt of bestPts) {
      if (pt[0] < pMinX) pMinX = pt[0];
      if (pt[0] > pMaxX) pMaxX = pt[0];
      if (pt[1] < pMinY) pMinY = pt[1];
      if (pt[1] > pMaxY) pMaxY = pt[1];
    }
    placedCurves.push({
      tx,
      ty,
      bbox: { minX: pMinX, maxX: pMaxX, minY: pMinY, maxY: pMaxY },
      pts: [item.fullStart, ...bestPts, item.fullEnd],
    });
  }

  return result;
}

/**
 * Computes projected SVG path strings for a great-circle arc between two airports,
 * splitting cleanly across the antimeridian and applying a smooth perpendicular
 * curvature offset (combining automatic corridor/pin-avoidance curving with
 * parallel-pair separation when multiple sectors share the same airport pair).
 */
export function buildProjectedFlightPaths(
  src: Pick<Airport, 'lon' | 'lat'>,
  dst: Pick<Airport, 'lon' | 'lat'>,
  projection: d3.GeoProjection,
  parallelSlot = 0,
  parallelTotal = 1,
  steps = 64,
  baseCurveOffset = 0,
): string[] {
  const interp = d3.geoInterpolate([src.lon, src.lat], [dst.lon, dst.lat]);
  const geoSegments: Array<Array<[number, number]>> = [[]];
  let prevLon: number | null = null;

  for (let i = 0; i <= steps; i++) {
    const [lon, lat] = interp(i / steps);
    if (prevLon !== null && Math.abs(lon - prevLon) > 170) {
      geoSegments.push([]);
    }
    geoSegments[geoSegments.length - 1].push([lon, lat]);
    prevLon = lon;
  }

  const isAntimeridianSplit = geoSegments.length > 1;
  const parallelOffset =
    parallelTotal > 1 ? (parallelSlot - (parallelTotal - 1) / 2) * 12 : 0;
  const totalOffset = (isAntimeridianSplit ? 0 : baseCurveOffset) + parallelOffset;

  const lineGen = d3.line<[number, number]>().x((p) => p[0]).y((p) => p[1]);
  const paths: string[] = [];

  for (const seg of geoSegments) {
    if (seg.length < 2) continue;
    const projected: Array<[number, number]> = [];
    for (const coord of seg) {
      const pt = projection(coord);
      if (pt && !Number.isNaN(pt[0]) && !Number.isNaN(pt[1])) {
        projected.push(pt);
      }
    }
    if (projected.length < 2) continue;

    if (Math.abs(totalOffset) < 0.25) {
      const dStr = lineGen(projected);
      if (dStr) paths.push(dStr);
      continue;
    }

    const startPt = projected[0];
    const endPt = projected[projected.length - 1];
    const { nx, ny, chordLen } = getCanonicalUpNormal(startPt, endPt);
    const maxCap = Math.min(44, chordLen * 0.32);
    const clampedOffset = Math.sign(totalOffset) * Math.min(Math.abs(totalOffset), maxCap);

    const offsetPts: Array<[number, number]> = projected.map((pt, i) => {
      const t = i / (projected.length - 1);
      const bend = Math.sin(Math.PI * t) * clampedOffset;
      return [pt[0] + nx * bend, pt[1] + ny * bend];
    });

    const dStr = lineGen(offsetPts);
    if (dStr) paths.push(dStr);
  }

  return paths;
}

/**
 * Geographic heuristic to auto-select a Region when picking coordinates on the map.
 */
export function inferContinentFromCoords(lat: number, lon: number): Continent {
  if (lon < -30) {
    return lat >= 12 ? 'North America' : 'South America';
  }
  if (lon >= 110 && lat < -5) {
    return 'Oceania';
  }
  if (lon >= 34 && lon <= 62 && lat >= 12 && lat <= 40) {
    return 'Middle East';
  }
  if (lon >= -20 && lon <= 52 && lat < 35) {
    return 'Africa';
  }
  if (lon >= -25 && lon <= 45 && lat >= 35) {
    return 'Europe';
  }
  if (lon > 45 && lat >= -10) {
    return 'Asia';
  }
  return 'Europe';
}

export function cloneNetworkData(data: NetworkData): NetworkData {
  return {
    airports: data.airports.map((a) => ({ ...a })),
    routes: data.routes.map((r) => ({
      ...r,
      aircraftTypes: [...r.aircraftTypes],
      registrations: r.registrations ? [...r.registrations] : [],
    })),
  };
}

export function areNetworksEqual(a: NetworkData, b: NetworkData): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function computeRouteCountMap(routes: Array<{ origin: string; dest: string }>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const r of routes) {
    counts.set(r.origin, (counts.get(r.origin) || 0) + 1);
    counts.set(r.dest, (counts.get(r.dest) || 0) + 1);
  }
  return counts;
}

export function getRouteIdentityKey(r: RouteSector): string {
  return `${r.origin}->${r.dest}|${r.type.trim().toLowerCase()}`;
}

export function getRouteContentSignature(r: RouteSector): string {
  return JSON.stringify({
    origin: r.origin,
    dest: r.dest,
    aircraftTypes: [...r.aircraftTypes].sort(),
    registrations: [...(r.registrations ?? [])].sort(),
    type: r.type,
    routeGroup: (r.routeGroup ?? '').trim(),
    remarks: r.remarks,
    color: r.color.toLowerCase(),
    active: r.active !== false,
    cargoHopping: Boolean(r.cargoHopping),
  });
}

function getAirportContentSignature(a: Airport): string {
  return JSON.stringify({
    icao: a.icao,
    city: formatCityName(a.city),
    lat: Number(a.lat.toFixed(4)),
    lon: Number(a.lon.toFixed(4)),
    continent: a.continent,
    isHub: a.isHub,
    active: a.active !== false,
    remarks: a.remarks,
  });
}

export function computeNetworkDiff(
  live: NetworkData,
  sandbox: NetworkData,
): import('../types/network').NetworkDiffSummary {
  const liveAirportMap = new Map(live.airports.map((a) => [a.icao, a]));
  const sandboxAirportMap = new Map(sandbox.airports.map((a) => [a.icao, a]));

  const airportsAdded: Airport[] = [];
  const airportsModified: Airport[] = [];
  const airportsRemoved: Airport[] = [];
  const addedAirportIcaos = new Set<string>();
  const modifiedAirportIcaos = new Set<string>();

  for (const ap of sandbox.airports) {
    const existing = liveAirportMap.get(ap.icao);
    if (!existing) {
      airportsAdded.push(ap);
      addedAirportIcaos.add(ap.icao);
    } else if (getAirportContentSignature(existing) !== getAirportContentSignature(ap)) {
      airportsModified.push(ap);
      modifiedAirportIcaos.add(ap.icao);
    }
  }

  for (const ap of live.airports) {
    if (!sandboxAirportMap.has(ap.icao)) {
      airportsRemoved.push(ap);
    }
  }

  // Group routes by origin->dest|type identity so edits to aircraft/color/remarks show as Modified
  const liveRouteById = new Map<string, RouteSector[]>();
  for (const r of live.routes) {
    const key = getRouteIdentityKey(r);
    const list = liveRouteById.get(key) || [];
    list.push(r);
    liveRouteById.set(key, list);
  }

  const sandboxRouteById = new Map<string, RouteSector[]>();
  for (const r of sandbox.routes) {
    const key = getRouteIdentityKey(r);
    const list = sandboxRouteById.get(key) || [];
    list.push(r);
    sandboxRouteById.set(key, list);
  }

  const routesAdded: RouteSector[] = [];
  const routesModified: RouteSector[] = [];
  const routesRemoved: RouteSector[] = [];
  const addedRouteSignatures = new Set<string>();
  const modifiedRouteSignatures = new Set<string>();

  for (const [idKey, sbList] of sandboxRouteById.entries()) {
    const lvList = liveRouteById.get(idKey) || [];
    const remainingLive = [...lvList];

    for (const sr of sbList) {
      const exactIdx = remainingLive.findIndex(
        (lr) => getRouteContentSignature(lr) === getRouteContentSignature(sr),
      );
      if (exactIdx >= 0) {
        remainingLive.splice(exactIdx, 1);
      } else if (remainingLive.length > 0) {
        remainingLive.shift();
        routesModified.push(sr);
        modifiedRouteSignatures.add(getRouteContentSignature(sr));
      } else {
        routesAdded.push(sr);
        addedRouteSignatures.add(getRouteContentSignature(sr));
      }
    }

    for (const leftover of remainingLive) {
      routesRemoved.push(leftover);
    }
  }

  for (const [idKey, lvList] of liveRouteById.entries()) {
    if (!sandboxRouteById.has(idKey)) {
      routesRemoved.push(...lvList);
    }
  }

  const totalChanges =
    airportsAdded.length +
    airportsModified.length +
    airportsRemoved.length +
    routesAdded.length +
    routesModified.length +
    routesRemoved.length;

  return {
    airportsAdded,
    airportsModified,
    airportsRemoved,
    routesAdded,
    routesModified,
    routesRemoved,
    totalChanges,
    addedAirportIcaos,
    modifiedAirportIcaos,
    addedRouteSignatures,
    modifiedRouteSignatures,
  };
}

/**
 * Option A (Import & Keep): Merges imported airports and routes into the current
 * Edit Mode workspace without deleting existing stations or routes.
 */
export function mergeImportedIntoWorkspace(
  current: NetworkData,
  importedAirports: Airport[] | null,
  importedRoutes: RouteSector[],
): { merged: NetworkData; addedAirports: number; addedRoutes: number } {
  const nextAirports = current.airports.map((a) => ({ ...a }));
  const existingIcaos = new Set(nextAirports.map((a) => a.icao));
  let addedAirports = 0;

  if (importedAirports) {
    for (const ap of importedAirports) {
      if (!existingIcaos.has(ap.icao)) {
        nextAirports.push({ ...ap });
        existingIcaos.add(ap.icao);
        addedAirports += 1;
      }
    }
  }

  const nextRoutes = current.routes.map((r) => ({
    ...r,
    aircraftTypes: [...r.aircraftTypes],
    registrations: r.registrations ? [...r.registrations] : [],
  }));
  const existingSigs = new Set(nextRoutes.map(getRouteContentSignature));
  let addedRoutes = 0;

  for (const r of importedRoutes) {
    if (!existingIcaos.has(r.origin) || !existingIcaos.has(r.dest) || r.origin === r.dest) {
      continue;
    }
    const sig = getRouteContentSignature(r);
    if (!existingSigs.has(sig)) {
      nextRoutes.push({
        ...r,
        aircraftTypes: [...r.aircraftTypes],
        registrations: r.registrations ? [...r.registrations] : [],
      });
      existingSigs.add(sig);
      addedRoutes += 1;
    }
  }

  return {
    merged: { airports: nextAirports, routes: nextRoutes },
    addedAirports,
    addedRoutes,
  };
}

/**
 * Option B (Publish Add-Only): Keeps all existing live airports and routes untouched,
 * appending only brand-new airports and routes created in Edit Mode.
 */
export function mergeNewItemsIntoLive(
  live: NetworkData,
  edited: NetworkData,
): { merged: NetworkData; addedAirports: Airport[]; addedRoutes: RouteSector[] } {
  const nextAirports = live.airports.map((a) => ({ ...a }));
  const liveIcaos = new Set(nextAirports.map((a) => a.icao));
  const addedAirports: Airport[] = [];

  for (const ap of edited.airports) {
    if (!liveIcaos.has(ap.icao)) {
      const copy = { ...ap };
      nextAirports.push(copy);
      liveIcaos.add(copy.icao);
      addedAirports.push(copy);
    }
  }

  const nextRoutes = live.routes.map((r) => ({
    ...r,
    aircraftTypes: [...r.aircraftTypes],
    registrations: r.registrations ? [...r.registrations] : [],
  }));
  const liveRouteIdSet = new Set(live.routes.map(getRouteIdentityKey));
  const liveRouteSigSet = new Set(live.routes.map(getRouteContentSignature));
  const addedRoutes: RouteSector[] = [];

  for (const r of edited.routes) {
    if (!liveIcaos.has(r.origin) || !liveIcaos.has(r.dest) || r.origin === r.dest) {
      continue;
    }
    const idKey = getRouteIdentityKey(r);
    const sig = getRouteContentSignature(r);
    // Only add routes that are genuinely new (not already an existing live sector)
    if (!liveRouteIdSet.has(idKey) && !liveRouteSigSet.has(sig)) {
      const copy = {
        ...r,
        aircraftTypes: [...r.aircraftTypes],
        registrations: r.registrations ? [...r.registrations] : [],
      };
      nextRoutes.push(copy);
      liveRouteIdSet.add(idKey);
      liveRouteSigSet.add(sig);
      addedRoutes.push(copy);
    }
  }

  return {
    merged: { airports: nextAirports, routes: nextRoutes },
    addedAirports,
    addedRoutes,
  };
}

/**
 * Sample DEAT network used strictly when firebase-config.js is not configured yet
 * so users can test every map, search, inspector, sandbox, and editor improvement locally.
 */
export const SAMPLE_NETWORK_DATA: NetworkData = {
  airports: [
    {
      icao: 'LOWW',
      city: 'Vienna',
      lat: 48.1103,
      lon: 16.5697,
      continent: 'Europe',
      isHub: true,
      active: true,
      remarks: 'Primary Central European hub · Terminal 3',
    },
    {
      icao: 'EDDF',
      city: 'Frankfurt am Main',
      lat: 50.0379,
      lon: 8.5622,
      continent: 'Europe',
      isHub: true,
      active: true,
      remarks: 'Long-haul intercontinental hub',
    },
    {
      icao: 'LSZH',
      city: 'Zurich',
      lat: 47.4582,
      lon: 8.5555,
      continent: 'Europe',
      isHub: true,
      active: true,
      remarks: 'Alpine premium hub',
    },
    {
      icao: 'EGLL',
      city: 'London',
      lat: 51.47,
      lon: -0.4543,
      continent: 'Europe',
      isHub: false,
      active: true,
      remarks: 'Slot-restricted high-frequency shuttle',
    },
    {
      icao: 'LFPG',
      city: 'Paris',
      lat: 49.0097,
      lon: 2.5479,
      continent: 'Europe',
      isHub: false,
      active: true,
      remarks: '',
    },
    {
      icao: 'LEMD',
      city: 'Madrid',
      lat: 40.4983,
      lon: -3.5676,
      continent: 'Europe',
      isHub: false,
      active: true,
      remarks: '',
    },
    {
      icao: 'LIRF',
      city: 'Rome',
      lat: 41.8003,
      lon: 12.2389,
      continent: 'Europe',
      isHub: false,
      active: true,
      remarks: '',
    },
    {
      icao: 'LGAV',
      city: 'Athens',
      lat: 37.9364,
      lon: 23.9445,
      continent: 'Europe',
      isHub: false,
      active: true,
      remarks: 'Peak summer leisure capacity',
    },
    {
      icao: 'ESSA',
      city: 'Stockholm',
      lat: 59.6519,
      lon: 17.9186,
      continent: 'Europe',
      isHub: false,
      active: true,
      remarks: '',
    },
    {
      icao: 'KJFK',
      city: 'New York',
      lat: 40.6413,
      lon: -73.7781,
      continent: 'North America',
      isHub: false,
      active: true,
      remarks: 'Flagship transatlantic corridor',
    },
    {
      icao: 'KORD',
      city: 'Chicago',
      lat: 41.9742,
      lon: -87.9073,
      continent: 'North America',
      isHub: false,
      active: true,
      remarks: '',
    },
    {
      icao: 'KLAX',
      city: 'Los Angeles',
      lat: 33.9416,
      lon: -118.4085,
      continent: 'North America',
      isHub: false,
      active: true,
      remarks: 'Polar routing permitted',
    },
    {
      icao: 'CYYZ',
      city: 'Toronto',
      lat: 43.6777,
      lon: -79.6248,
      continent: 'North America',
      isHub: false,
      active: true,
      remarks: '',
    },
    {
      icao: 'SBGR',
      city: 'São Paulo',
      lat: -23.4356,
      lon: -46.4731,
      continent: 'South America',
      isHub: false,
      active: true,
      remarks: 'Night departure south Atlantic route',
    },
    {
      icao: 'SAEZ',
      city: 'Buenos Aires',
      lat: -34.8222,
      lon: -58.5358,
      continent: 'South America',
      isHub: false,
      active: true,
      remarks: '',
    },
    {
      icao: 'OMDB',
      city: 'Dubai',
      lat: 25.2532,
      lon: 55.3657,
      continent: 'Middle East',
      isHub: false,
      active: true,
      remarks: '',
    },
    {
      icao: 'OTHH',
      city: 'Doha',
      lat: 25.2731,
      lon: 51.6081,
      continent: 'Middle East',
      isHub: false,
      active: true,
      remarks: '',
    },
    {
      icao: 'HECA',
      city: 'Cairo',
      lat: 30.1219,
      lon: 31.4056,
      continent: 'Africa',
      isHub: false,
      active: true,
      remarks: '',
    },
    {
      icao: 'FAOR',
      city: 'Johannesburg',
      lat: -26.1392,
      lon: 28.246,
      continent: 'Africa',
      isHub: false,
      active: true,
      remarks: 'High-altitude hot-and-high performance charts',
    },
    {
      icao: 'RJTT',
      city: 'Tokyo',
      lat: 35.5494,
      lon: 139.7798,
      continent: 'Asia',
      isHub: false,
      active: true,
      remarks: 'Haneda daytime slot pair',
    },
    {
      icao: 'WSSS',
      city: 'Singapore',
      lat: 1.3644,
      lon: 103.9915,
      continent: 'Asia',
      isHub: false,
      active: true,
      remarks: '',
    },
    {
      icao: 'VTBS',
      city: 'Bangkok',
      lat: 13.69,
      lon: 100.7501,
      continent: 'Asia',
      isHub: false,
      active: true,
      remarks: 'Winter high-yield leisure route',
    },
    {
      icao: 'RKSI',
      city: 'Seoul',
      lat: 37.4602,
      lon: 126.4407,
      continent: 'Asia',
      isHub: false,
      active: true,
      remarks: '',
    },
    {
      icao: 'YSSY',
      city: 'Sydney',
      lat: -33.9399,
      lon: 151.1753,
      continent: 'Oceania',
      isHub: false,
      active: true,
      remarks: 'Ultra-long-haul tag via Singapore',
    },
    {
      icao: 'BIKF',
      city: 'Reykjavík',
      lat: 63.985,
      lon: -22.6056,
      continent: 'Europe',
      isHub: false,
      active: false,
      remarks: 'Seasonal airport — currently inactive',
    },
  ],
  routes: [
    { origin: 'LOWW', dest: 'EDDF', aircraftTypes: ['A320neo', 'A321neo'], type: 'Scheduled', remarks: 'Hub shuttle', color: '#EE1C25' },
    { origin: 'LOWW', dest: 'LSZH', aircraftTypes: ['A220-300', 'A320neo'], type: 'Scheduled', remarks: 'Hub shuttle', color: '#EE1C25' },
    { origin: 'EDDF', dest: 'LSZH', aircraftTypes: ['A220-300'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'LOWW', dest: 'EGLL', aircraftTypes: ['A320neo', 'A321neo'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'LOWW', dest: 'LFPG', aircraftTypes: ['A320neo'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'LOWW', dest: 'LIRF', aircraftTypes: ['A220-300'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'LOWW', dest: 'LGAV', aircraftTypes: ['A321neo'], type: 'Seasonal', remarks: 'Summer daily', color: '#d97706' },
    { origin: 'LOWW', dest: 'ESSA', aircraftTypes: ['A220-300'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'LOWW', dest: 'KJFK', aircraftTypes: ['B787-9'], type: 'Scheduled', remarks: 'Daily flagship', color: '#EE1C25' },
    { origin: 'LOWW', dest: 'KORD', aircraftTypes: ['B787-9'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'LOWW', dest: 'CYYZ', aircraftTypes: ['B787-9'], type: 'Seasonal', remarks: '', color: '#d97706' },
    { origin: 'LOWW', dest: 'OMDB', aircraftTypes: ['A321XLR', 'B787-9'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'LOWW', dest: 'HECA', aircraftTypes: ['A320neo'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'LOWW', dest: 'VTBS', aircraftTypes: ['B787-9'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'LOWW', dest: 'RJTT', aircraftTypes: ['A350-900'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'EDDF', dest: 'EGLL', aircraftTypes: ['A321neo'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'EDDF', dest: 'LEMD', aircraftTypes: ['A320neo'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'EDDF', dest: 'KJFK', aircraftTypes: ['A350-900', 'B787-9'], type: 'Scheduled', remarks: '2x daily', color: '#EE1C25' },
    { origin: 'KJFK', dest: 'EDDF', aircraftTypes: ['B777F'], type: 'Cargo', remarks: 'Dedicated overnight freighter', color: '#0284c7' },
    { origin: 'EDDF', dest: 'KLAX', aircraftTypes: ['A350-900'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'EDDF', dest: 'SBGR', aircraftTypes: ['A350-900'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'EDDF', dest: 'SAEZ', aircraftTypes: ['B787-9'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'EDDF', dest: 'FAOR', aircraftTypes: ['A350-900'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'EDDF', dest: 'WSSS', aircraftTypes: ['A350-900'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'EDDF', dest: 'RKSI', aircraftTypes: ['B787-9'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'LSZH', dest: 'LFPG', aircraftTypes: ['A220-300'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'LSZH', dest: 'LEMD', aircraftTypes: ['A220-300'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'LSZH', dest: 'KJFK', aircraftTypes: ['A350-900'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'LSZH', dest: 'OTHH', aircraftTypes: ['A321XLR'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'LSZH', dest: 'WSSS', aircraftTypes: ['A350-900'], type: 'Scheduled', remarks: '', color: '#EE1C25' },
    { origin: 'WSSS', dest: 'YSSY', aircraftTypes: ['A350-900'], type: 'Scheduled', remarks: 'Fifth-freedom continuation', color: '#EE1C25' },
    { origin: 'LOWW', dest: 'BIKF', aircraftTypes: ['A320neo'], type: 'Charter', remarks: 'Inactive airport charter', color: '#7c3aed' },
  ],
};
