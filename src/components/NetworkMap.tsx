import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as d3 from 'd3';
import { AlertTriangle } from 'lucide-react';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import type { FeatureCollection, Geometry, Position } from 'geojson';
import worldAtlas from 'world-atlas/countries-110m.json';
import {
  Airport,
  DEFAULT_ROUTE_COLOR,
  ParkedAircraftBadge,
  RouteSector,
  SandboxTool,
} from '../types/network';
import {
  buildProjectedFlightPaths,
  calculateGreatCircleNm,
  estimateFlightTime,
  findCargoHoppingSiblingItems,
  formatCityName,
  getUnorderedPairKey,
  inferContinentFromCoords,
} from '../utils/networkUtils';

export interface NetworkMapHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
  flyToAirport: (airport: Airport) => void;
  fitAirports: (airports: Airport[], options?: { leftInset?: number }) => void;
}

export interface PickedCoordinates {
  lat: number;
  lon: number;
  continent: string;
}

export interface IndexedRouteItem {
  route: RouteSector;
  sourceIndex: number;
}

interface NetworkMapProps {
  visibleAirports: Airport[];
  airportByIcao: Map<string, Airport>;
  filteredRoutes: IndexedRouteItem[];
  liveOverlayRoutes: RouteSector[];
  liveAirportByIcao: Map<string, Airport>;
  showLiveRoutesOverlay: boolean;
  showSandboxRoutes: boolean;
  showAirportCounts: boolean;
  airportCounts: Map<string, number>;
  liveAirportCounts: Map<string, number>;
  parkedAircraftByAirport?: Map<string, ParkedAircraftBadge[]>;
  sandboxMode: boolean;
  sandboxTool: SandboxTool;
  sandboxPendingOrigin: string | null;
  sandboxDrawColor: string;
  addedAirportIcaos: Set<string>;
  modifiedAirportIcaos: Set<string>;
  selectedAirportIcao: string | null;
  selectedRouteKey: string | null;
  darkMode: boolean;
  pinPickerActive: boolean;
  onSelectAirport: (airport: Airport) => void;
  onSelectRoute: (route: RouteSector, sourceIndex: number, routeKey: string) => void;
  onBackgroundClick: () => void;
  onPickCoordinates: (coords: PickedCoordinates) => void;
  onCancelPinPicker: () => void;
}

interface LandPathItem {
  id: string | number;
  d: string;
}

interface ProjectedRouteItem {
  key: string;
  route: RouteSector;
  sourceIndex: number;
  paths: string[];
  color: string;
  originCity: string;
  destCity: string;
  distanceNm: number;
  estFlightTime: string;
}

interface HighlightedRouteRenderItem {
  item: ProjectedRouteItem;
  kind: 'primary' | 'cargo-hop-sibling';
}

type LabelPosition = 'bottom' | 'top' | 'right' | 'left';

interface ProjectedLiveOverlayItem {
  key: string;
  paths: string[];
  color: string;
}

interface ProjectedAirportItem {
  airport: Airport;
  x: number;
  y: number;
  count: number;
  liveCount: number;
}

function clampRing(ring: Position[]): Position[] | null {
  if (!Array.isArray(ring) || ring.length < 4) return null;
  return ring.map(([lon, lat]) => [
    Math.max(-179.95, Math.min(179.95, lon)),
    Math.max(-84, Math.min(84, lat)),
  ]);
}

function buildWorldFeatures(): FeatureCollection<Geometry> {
  const topology = worldAtlas as unknown as Topology<{ countries: GeometryCollection }>;
  const raw = feature(topology, topology.objects.countries) as FeatureCollection<Geometry>;

  return {
    ...raw,
    features: raw.features.map((feat) => {
      const geom = feat.geometry;
      if (!geom) return feat;
      if (geom.type === 'Polygon') {
        return {
          ...feat,
          geometry: {
            ...geom,
            coordinates: geom.coordinates.map(clampRing).filter((r): r is Position[] => Boolean(r)),
          },
        };
      }
      if (geom.type === 'MultiPolygon') {
        return {
          ...feat,
          geometry: {
            ...geom,
            coordinates: geom.coordinates
              .map((poly) => poly.map(clampRing).filter((r): r is Position[] => Boolean(r)))
              .filter((poly) => poly.length > 0),
          },
        };
      }
      return feat;
    }),
  };
}

const WORLD_GEOJSON = buildWorldFeatures();

function boxesOverlap(
  a: { left: number; right: number; top: number; bottom: number },
  b: { left: number; right: number; top: number; bottom: number },
  pad: number,
): boolean {
  return !(
    a.right + pad < b.left ||
    a.left - pad > b.right ||
    a.bottom + pad < b.top ||
    a.top - pad > b.bottom
  );
}

function estimateTextWidth(text: string, fontSize: number): number {
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ("iltfrjI1.,;:'\"|! ".includes(ch)) units += 0.34;
    else if ('WMmw@%'.includes(ch)) units += 0.86;
    else if (ch >= 'A' && ch <= 'Z') units += 0.66;
    else units += 0.54;
  }
  return Math.max(24, Math.min(138, units * fontSize));
}

function estimateShortLabelWidth(text: string, fontSize: number): number {
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ('I1'.includes(ch)) units += 0.48;
    else if ('WM'.includes(ch)) units += 0.82;
    else units += 0.64;
  }
  return Math.max(12, units * fontSize);
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/* ============================================================================
 * Memoized SVG sub-layers: isolate static landmasses, live overlay, base routes,
 * and hit-areas so hovering or moving the mouse NEVER re-reconciles hundreds of
 * SVG polygons/paths (prevents Chromium SVG tile drops & background flicker).
 * ============================================================================ */

const LandLayer = React.memo(function LandLayer({
  landPaths,
  landFill,
  landStroke,
  strokeWidth,
}: {
  landPaths: LandPathItem[];
  landFill: string;
  landStroke: string;
  strokeWidth: string;
}) {
  return (
    <g className="land-group">
      {landPaths.map((land) => (
        <path
          key={land.id}
          className="land-path"
          d={land.d}
          fill={landFill}
          stroke={landStroke}
          strokeWidth={strokeWidth}
        />
      ))}
    </g>
  );
});

const LiveOverlayLayer = React.memo(function LiveOverlayLayer({
  items,
  stroke,
  strokeWidth,
  dashArray,
  opacity,
}: {
  items: ProjectedLiveOverlayItem[];
  stroke: string;
  strokeWidth: string;
  dashArray: string;
  opacity: number;
}) {
  if (!items.length) return null;
  return (
    <g className="live-overlay-group pointer-events-none" opacity={opacity}>
      {items.map((item) =>
        item.paths.map((dStr, segIdx) => (
          <path
            key={`${item.key}-${segIdx}`}
            d={dStr}
            fill="none"
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeDasharray={dashArray}
          />
        )),
      )}
    </g>
  );
});

const BaseRoutesLayer = React.memo(function BaseRoutesLayer({
  projectedRoutes,
  baseStrokeWidth,
  inactiveDash,
}: {
  projectedRoutes: ProjectedRouteItem[];
  baseStrokeWidth: string;
  inactiveDash: string;
}) {
  return (
    <>
      {projectedRoutes.map((item) => {
        const isInactive = item.route.active === false;
        return item.paths.map((dStr, segIdx) => (
          <path
            key={`${item.key}-${segIdx}`}
            className="route-visible-path"
            d={dStr}
            stroke={item.color}
            strokeWidth={baseStrokeWidth}
            strokeDasharray={isInactive ? inactiveDash : undefined}
            opacity={isInactive ? 0.52 : undefined}
          />
        ));
      })}
    </>
  );
});

const RouteHitAreasLayer = React.memo(function RouteHitAreasLayer({
  projectedRoutes,
  hitWidth,
  disabled,
  onHoverEnter,
  onHoverMove,
  onHoverLeave,
  onSelect,
}: {
  projectedRoutes: ProjectedRouteItem[];
  hitWidth: string;
  disabled: boolean;
  onHoverEnter: (item: ProjectedRouteItem, e: React.MouseEvent<SVGPathElement>) => void;
  onHoverMove: (e: React.MouseEvent<SVGPathElement>) => void;
  onHoverLeave: () => void;
  onSelect: (item: ProjectedRouteItem, e: React.MouseEvent<SVGPathElement>) => void;
}) {
  if (disabled) return null;
  return (
    <g className="route-hit-group">
      {projectedRoutes.map((item) =>
        item.paths.map((dStr, segIdx) => (
          <path
            key={`hit-${item.key}-${segIdx}`}
            className="route-hit-area"
            d={dStr}
            strokeWidth={hitWidth}
            onMouseEnter={(e) => onHoverEnter(item, e)}
            onMouseMove={onHoverMove}
            onMouseLeave={onHoverLeave}
            onClick={(e) => onSelect(item, e)}
          />
        )),
      )}
    </g>
  );
});

export const NetworkMap = forwardRef<NetworkMapHandle, NetworkMapProps>(function NetworkMap(
  {
    visibleAirports,
    airportByIcao,
    filteredRoutes,
    liveOverlayRoutes,
    liveAirportByIcao,
    showLiveRoutesOverlay,
    showSandboxRoutes,
    showAirportCounts,
    airportCounts,
    liveAirportCounts,
    parkedAircraftByAirport,
    sandboxMode,
    sandboxTool,
    sandboxPendingOrigin,
    sandboxDrawColor,
    addedAirportIcaos,
    modifiedAirportIcaos,
    selectedAirportIcao,
    selectedRouteKey,
    darkMode,
    pinPickerActive,
    onSelectAirport,
    onSelectRoute,
    onBackgroundClick,
    onPickCoordinates,
    onCancelPinPicker,
  },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const zoomBehaviorRef = useRef<d3.ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const tooltipElRef = useRef<HTMLDivElement | null>(null);
  const drawPreviewLineRef = useRef<SVGLineElement | null>(null);
  const tooltipPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const hoverLeaveRafRef = useRef<number | null>(null);
  const pickerRafRef = useRef<number | null>(null);

  const [dimensions, setDimensions] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));

  const [zoomTransform, setZoomTransform] = useState<d3.ZoomTransform>(() => d3.zoomIdentity);
  const [hoveredAirportIcao, setHoveredAirportIcao] = useState<string | null>(null);
  const [hoveredRouteItem, setHoveredRouteItem] = useState<ProjectedRouteItem | null>(null);
  const [displayedRouteItem, setDisplayedRouteItem] = useState<ProjectedRouteItem | null>(null);
  const [isRouteTooltipShown, setIsRouteTooltipShown] = useState(false);
  const [pickerCursorCoords, setPickerCursorCoords] = useState<PickedCoordinates | null>(null);
  const [displayedCursorCoords, setDisplayedCursorCoords] = useState<PickedCoordinates | null>(null);
  const [isCursorCoordsShown, setIsCursorCoordsShown] = useState(false);

  const isCoordinatePickMode = pinPickerActive || (sandboxMode && sandboxTool === 'add-airport');
  const isRouteHoverActive = Boolean(hoveredRouteItem && !isCoordinatePickMode);

  // Stage route tooltip visibility after a guaranteed paint at opacity 0 so first hover always fades in,
  // and retain last hovered route content while fading out cleanly on mouse leave.
  useEffect(() => {
    if (hoveredRouteItem && !isCoordinatePickMode) {
      setDisplayedRouteItem(hoveredRouteItem);
      let raf2: number | null = null;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setIsRouteTooltipShown(true);
        });
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        if (raf2 !== null) window.cancelAnimationFrame(raf2);
      };
    }

    setIsRouteTooltipShown(false);
    const timer = window.setTimeout(() => {
      setDisplayedRouteItem(null);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [hoveredRouteItem, isCoordinatePickMode]);

  useEffect(() => {
    if (pickerCursorCoords) {
      setDisplayedCursorCoords(pickerCursorCoords);
      let raf2: number | null = null;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setIsCursorCoordsShown(true);
        });
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        if (raf2 !== null) window.cancelAnimationFrame(raf2);
      };
    }

    setIsCursorCoordsShown(false);
    const timer = window.setTimeout(() => {
      setDisplayedCursorCoords(null);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [pickerCursorCoords]);

  const computeTooltipTransform = useCallback(
    (clientX: number, clientY: number) => {
      const pad = 16;
      const estW = 280;
      const estH = 128;
      const left = Math.min(
        Math.max(pad, clientX + 14),
        Math.max(pad, dimensions.width - estW - pad),
      );
      const top = Math.min(
        Math.max(72, clientY - estH - 12),
        Math.max(72, dimensions.height - estH - pad),
      );
      return `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
    },
    [dimensions.width, dimensions.height],
  );

  // Position floating route tooltip directly on the DOM without triggering React re-renders
  const updateTooltipDomPosition = useCallback(
    (clientX: number, clientY: number) => {
      tooltipPosRef.current = { x: clientX, y: clientY };
      const el = tooltipElRef.current;
      if (!el) return;
      el.style.transform = computeTooltipTransform(clientX, clientY);
    },
    [computeTooltipTransform],
  );

  // Cleanup any pending animation frames on unmount
  useEffect(() => {
    return () => {
      if (hoverLeaveRafRef.current !== null) {
        window.cancelAnimationFrame(hoverLeaveRafRef.current);
      }
      if (pickerRafRef.current !== null) {
        window.cancelAnimationFrame(pickerRafRef.current);
      }
    };
  }, []);

  // Debounced resize observer
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let timer: number | undefined;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setDimensions({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };

    updateSize();
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(updateSize, 80);
    });
    observer.observe(el);

    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  // Memoized Natural Earth projection
  const projection = useMemo(() => {
    const { width, height } = dimensions;
    return d3
      .geoNaturalEarth1()
      .scale(Math.min(width / 5.2, height / 2.6))
      .translate([width / 2, height / 1.88]);
  }, [dimensions]);

  // Memoized land paths
  const landPaths = useMemo<LandPathItem[]>(() => {
    const pathGen = d3.geoPath().projection(projection);
    return WORLD_GEOJSON.features
      .map((feat, idx) => ({
        id: feat.id ?? idx,
        d: pathGen(feat) || '',
      }))
      .filter((item) => item.d.length > 0);
  }, [projection]);

  // Memoized live baseline ghost overlay (Edit Mode overlay for current live routes)
  const projectedLiveOverlay = useMemo<ProjectedLiveOverlayItem[]>(() => {
    if (!sandboxMode || !showLiveRoutesOverlay) return [];

    const pairGroups = new Map<string, number[]>();
    liveOverlayRoutes.forEach((r, idx) => {
      const pairKey = getUnorderedPairKey(r.origin, r.dest);
      const list = pairGroups.get(pairKey) || [];
      list.push(idx);
      pairGroups.set(pairKey, list);
    });

    const items: ProjectedLiveOverlayItem[] = [];
    liveOverlayRoutes.forEach((r, idx) => {
      const src = liveAirportByIcao.get(r.origin);
      const dst = liveAirportByIcao.get(r.dest);
      if (!src || !dst) return;

      const pairKey = getUnorderedPairKey(r.origin, r.dest);
      const group = pairGroups.get(pairKey) || [idx];
      const slot = group.indexOf(idx);
      const total = group.length;
      const paths = buildProjectedFlightPaths(src, dst, projection, slot, total, 56);
      if (!paths.length) return;

      items.push({
        key: `live-ghost:${r.origin}->${r.dest}#${idx}`,
        paths,
        color: r.color || DEFAULT_ROUTE_COLOR,
      });
    });

    return items;
  }, [sandboxMode, showLiveRoutesOverlay, liveOverlayRoutes, liveAirportByIcao, projection]);

  // Memoized active route geometries (live or Edit Mode) with parallel separation
  const projectedRoutes = useMemo<ProjectedRouteItem[]>(() => {
    if (sandboxMode && !showSandboxRoutes) return [];

    const pairGroups = new Map<string, number[]>();
    filteredRoutes.forEach(({ route }, idx) => {
      const pairKey = getUnorderedPairKey(route.origin, route.dest);
      const list = pairGroups.get(pairKey) || [];
      list.push(idx);
      pairGroups.set(pairKey, list);
    });

    const items: ProjectedRouteItem[] = [];
    filteredRoutes.forEach(({ route, sourceIndex }, idx) => {
      const src = airportByIcao.get(route.origin);
      const dst = airportByIcao.get(route.dest);
      if (!src || !dst) return;

      const pairKey = getUnorderedPairKey(route.origin, route.dest);
      const group = pairGroups.get(pairKey) || [idx];
      const slot = group.indexOf(idx);
      const total = group.length;

      const paths = buildProjectedFlightPaths(src, dst, projection, slot, total, 64);
      if (!paths.length) return;

      const key = `${route.origin}->${route.dest}#${sourceIndex}`;

      const distanceNm = calculateGreatCircleNm(src, dst);

      items.push({
        key,
        route,
        sourceIndex,
        paths,
        color: route.color || DEFAULT_ROUTE_COLOR,
        originCity: formatCityName(src.city),
        destCity: formatCityName(dst.city),
        distanceNm,
        estFlightTime: estimateFlightTime(distanceNm),
      });
    });

    return items;
  }, [filteredRoutes, airportByIcao, projection, sandboxMode, showSandboxRoutes]);

  // Memoized projected airports
  const projectedAirports = useMemo<ProjectedAirportItem[]>(() => {
    const list: ProjectedAirportItem[] = [];
    for (const airport of visibleAirports) {
      const pt = projection([airport.lon, airport.lat]);
      if (!pt || Number.isNaN(pt[0]) || Number.isNaN(pt[1])) continue;
      list.push({
        airport,
        x: pt[0],
        y: pt[1],
        count: airportCounts.get(airport.icao) || 0,
        liveCount: liveAirportCounts.get(airport.icao) || 0,
      });
    }
    return list;
  }, [visibleAirports, projection, airportCounts, liveAirportCounts]);

  const pendingOriginProjected = useMemo(() => {
    if (!sandboxMode || !sandboxPendingOrigin) return null;
    const ap = airportByIcao.get(sandboxPendingOrigin);
    if (!ap) return null;
    const pt = projection([ap.lon, ap.lat]);
    return pt && !Number.isNaN(pt[0]) && !Number.isNaN(pt[1]) ? pt : null;
  }, [sandboxMode, sandboxPendingOrigin, airportByIcao, projection]);

  // Set up D3 zoom behavior once on SVG mount
  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    let rafId: number | null = null;
    let latestTransform = d3.zoomIdentity;

    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([1, 12])
      .on('zoom', (event: d3.D3ZoomEvent<SVGSVGElement, unknown>) => {
        latestTransform = event.transform;
        if (rafId === null) {
          rafId = window.requestAnimationFrame(() => {
            rafId = null;
            setZoomTransform(latestTransform);
          });
        }
      });

    zoomBehaviorRef.current = zoom;
    const selection = d3.select(svgEl);
    selection.call(zoom);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      selection.on('.zoom', null);
    };
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => {
        const svgEl = svgRef.current;
        const zoom = zoomBehaviorRef.current;
        if (!svgEl || !zoom) return;
        const dur = prefersReducedMotion() ? 0 : 220;
        d3.select(svgEl).transition().duration(dur).call(zoom.scaleBy, 1.5);
      },
      zoomOut: () => {
        const svgEl = svgRef.current;
        const zoom = zoomBehaviorRef.current;
        if (!svgEl || !zoom) return;
        const dur = prefersReducedMotion() ? 0 : 220;
        d3.select(svgEl).transition().duration(dur).call(zoom.scaleBy, 1 / 1.5);
      },
      resetZoom: () => {
        const svgEl = svgRef.current;
        const zoom = zoomBehaviorRef.current;
        if (!svgEl || !zoom) return;
        const dur = prefersReducedMotion() ? 0 : 280;
        d3.select(svgEl).transition().duration(dur).call(zoom.transform, d3.zoomIdentity);
      },
      flyToAirport: (airport: Airport) => {
        const svgEl = svgRef.current;
        const zoom = zoomBehaviorRef.current;
        if (!svgEl || !zoom) return;
        const pt = projection([airport.lon, airport.lat]);
        if (!pt) return;
        const targetScale = Math.max(3.2, Math.min(5.2, zoomTransform.k < 3 ? 3.8 : zoomTransform.k));
        const tx = dimensions.width / 2 - pt[0] * targetScale;
        const ty = dimensions.height / 2 - pt[1] * targetScale;
        const target = d3.zoomIdentity.translate(tx, ty).scale(targetScale);
        const dur = prefersReducedMotion() ? 0 : 520;
        d3.select(svgEl).transition().duration(dur).call(zoom.transform, target);
      },
      fitAirports: (airports: Airport[], options?: { leftInset?: number }) => {
        const svgEl = svgRef.current;
        const zoom = zoomBehaviorRef.current;
        if (!svgEl || !zoom || airports.length === 0) return;

        const pts: Array<[number, number]> = [];
        for (const ap of airports) {
          const pt = projection([ap.lon, ap.lat]);
          if (pt && !Number.isNaN(pt[0]) && !Number.isNaN(pt[1])) {
            pts.push(pt);
          }
        }
        if (pts.length === 0) return;

        const dur = prefersReducedMotion() ? 0 : 520;
        const leftInset = options?.leftInset ?? 0;
        const padLeft = Math.max(64, leftInset + 36);
        const padRight = 64;
        const padTop = 88;
        const padBottom = 72;
        const availW = Math.max(160, dimensions.width - padLeft - padRight);
        const availH = Math.max(160, dimensions.height - padTop - padBottom);
        const centerX = padLeft + availW / 2;
        const centerY = padTop + availH / 2;

        if (pts.length === 1) {
          const targetScale = 3.2;
          const tx = centerX - pts[0][0] * targetScale;
          const ty = centerY - pts[0][1] * targetScale;
          const target = d3.zoomIdentity.translate(tx, ty).scale(targetScale);
          d3.select(svgEl).transition().duration(dur).call(zoom.transform, target);
          return;
        }

        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const [px, py] of pts) {
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
        }

        const bw = maxX - minX;
        const bh = maxY - minY;
        const scaleX = bw > 1 ? (availW * 0.8) / bw : 4.2;
        const scaleY = bh > 1 ? (availH * 0.8) / bh : 4.2;
        const targetScale = Math.max(1, Math.min(4.5, Math.min(scaleX, scaleY)));

        // If results span nearly the entire globe, smoothly return to the clean global view
        if (targetScale <= 1.08) {
          d3.select(svgEl).transition().duration(dur).call(zoom.transform, d3.zoomIdentity);
          return;
        }

        const cx = (minX + maxX) / 2;
        const cy = (minY + maxY) / 2;
        const tx = centerX - cx * targetScale;
        const ty = centerY - cy * targetScale;
        const target = d3.zoomIdentity.translate(tx, ty).scale(targetScale);
        d3.select(svgEl).transition().duration(dur).call(zoom.transform, target);
      },
    }),
    [dimensions, projection, zoomTransform.k],
  );

  // Connected destinations of the explicitly selected airport or route (stable across hover so labels never jump)
  const selectedConnectedIcaos = useMemo(() => {
    const set = new Set<string>();
    if (selectedAirportIcao) {
      const directRoutes: ProjectedRouteItem[] = [];
      for (const item of projectedRoutes) {
        if (item.route.origin === selectedAirportIcao) {
          set.add(item.route.dest);
          directRoutes.push(item);
        } else if (item.route.dest === selectedAirportIcao) {
          set.add(item.route.origin);
          directRoutes.push(item);
        }
      }
      const cargoSiblings = findCargoHoppingSiblingItems(directRoutes, projectedRoutes);
      for (const sib of cargoSiblings) {
        if (sib.route.origin !== selectedAirportIcao) set.add(sib.route.origin);
        if (sib.route.dest !== selectedAirportIcao) set.add(sib.route.dest);
      }
      return set;
    }

    if (selectedRouteKey) {
      const matched = projectedRoutes.find((item) => item.key === selectedRouteKey);
      if (matched) {
        set.add(matched.route.origin);
        set.add(matched.route.dest);
        const cargoSiblings = findCargoHoppingSiblingItems([matched], projectedRoutes);
        for (const sib of cargoSiblings) {
          set.add(sib.route.origin);
          set.add(sib.route.dest);
        }
      }
    }
    return set;
  }, [selectedAirportIcao, selectedRouteKey, projectedRoutes]);

  // Sticky placement history for hysteresis (prevents label chatter during zoom) & smooth fade-out in place
  const prevPlacementsRef = useRef<Map<string, LabelPosition>>(new Map());
  const lastKnownPosRef = useRef<Map<string, LabelPosition>>(new Map());

  // Quantize zoom scale only (panning never alters relative distances between airports)
  const zoomKQuantized = Math.round(Math.max(1, zoomTransform.k || 1) * 20) / 20;

  // Multi-position (bottom/top/right/left) label collision solver dynamically prioritized by connection count
  const labelPlacements = useMemo(() => {
    const k = zoomKQuantized;
    const prevPlacements = prevPlacementsRef.current;
    const placed: Array<{ left: number; right: number; top: number; bottom: number }> = [];
    const placements = new Map<string, LabelPosition>();

    const rankScore = (item: ProjectedAirportItem) => {
      const ap = item.airport;
      let score = 0;
      if (ap.icao === selectedAirportIcao || ap.icao === sandboxPendingOrigin) score += 2000;
      if (selectedConnectedIcaos.has(ap.icao)) score += 950;
      if (sandboxMode && (addedAirportIcaos.has(ap.icao) || modifiedAirportIcaos.has(ap.icao))) {
        score += 700;
      }
      if (ap.isHub) score += 400;
      // Dynamically prioritize airports with more active connections
      score += item.count * 26;
      if (k >= 2.2) score += 60;
      if (k >= 4.0) score += 100;
      // Small deterministic tie-breaker
      score -= (ap.icao.charCodeAt(3) || 0) * 0.05;
      return score;
    };

    const sorted = [...projectedAirports].sort((a, b) => rankScore(b) - rankScore(a));

    // Precompute scale-space pin footprints (translation-invariant so panning never recomputes)
    const pinBoxes = projectedAirports.map((item) => {
      const sx = item.x * k;
      const sy = item.y * k;
      const r = item.airport.isHub ? 6.5 : 5;
      return {
        icao: item.airport.icao,
        sx,
        sy,
        box: { left: sx - r, right: sx + r, top: sy - r, bottom: sy + r },
      };
    });
    const screenByIcao = new Map(pinBoxes.map((p) => [p.icao, p]));

    const pad = k >= 5 ? 1 : k >= 2.8 ? 2 : 4;
    const homeHysteresisPad = pad + 8;

    for (const item of sorted) {
      const { airport } = item;
      const screenInfo = screenByIcao.get(airport.icao);
      if (!screenInfo) continue;
      const { sx, sy } = screenInfo;

      const isFocus = airport.icao === selectedAirportIcao || airport.icao === sandboxPendingOrigin;
      const isHub = airport.isHub;
      const showIcao = isHub || isFocus || k >= 2.1;
      const cityDisplay = formatCityName(airport.city);
      const fontSize = isHub || isFocus ? 13 : 11.5;
      const parkedList = parkedAircraftByAirport?.get(airport.icao) ?? [];
      const hasParkedAircraft = parkedList.length > 0;
      const leftColW = Math.max(
        estimateTextWidth(cityDisplay, fontSize),
        showIcao ? airport.icao.length * 6.4 : 0,
      );
      let textW = leftColW + 8;
      let boxH = showIcao ? 24 : 15;
      if (hasParkedAircraft) {
        const iconSize = fontSize;
        const iconToTextGap = 2.5;
        const colGap = 4.5;
        const shortFontSize = Math.max(9.5, fontSize - 1);
        const rowStep = Math.round(fontSize * 1.12);
        const maxShortW = parkedList.reduce(
          (max, ac) => Math.max(max, estimateShortLabelWidth(ac.shortName, shortFontSize)),
          0,
        );
        const rightColW = iconSize + iconToTextGap + maxShortW;
        textW = leftColW + colGap + rightColW + 8;
        boxH = Math.max(boxH, parkedList.length * rowStep + 2);
      }
      const pinClear = isFocus ? 10 : isHub ? 9 : 7;

      const candidates: Array<{
        pos: LabelPosition;
        box: { left: number; right: number; top: number; bottom: number };
      }> = [
        {
          pos: 'bottom',
          box: {
            left: sx - textW / 2,
            right: sx + textW / 2,
            top: sy + pinClear,
            bottom: sy + pinClear + boxH,
          },
        },
        ...(!showAirportCounts
          ? [
              {
                pos: 'top' as const,
                box: {
                  left: sx - textW / 2,
                  right: sx + textW / 2,
                  top: sy - pinClear - boxH,
                  bottom: sy - pinClear,
                },
              },
            ]
          : []),
        {
          pos: 'right',
          box: {
            left: sx + pinClear + 2,
            right: sx + pinClear + 2 + textW,
            top: sy - boxH / 2,
            bottom: sy + boxH / 2,
          },
        },
        {
          pos: 'left',
          box: {
            left: sx - pinClear - 2 - textW,
            right: sx - pinClear - 2,
            top: sy - boxH / 2,
            bottom: sy + boxH / 2,
          },
        },
      ];

      const isLabelClear = (
        box: { left: number; right: number; top: number; bottom: number },
        margin: number,
      ) => !placed.some((b) => boxesOverlap(box, b, margin));

      const isFullyClear = (
        box: { left: number; right: number; top: number; bottom: number },
        margin: number,
      ) =>
        isLabelClear(box, margin) &&
        !pinBoxes.some((p) => p.icao !== airport.icao && boxesOverlap(box, p.box, Math.max(1, margin - 2)));

      const prevPos = prevPlacements.get(airport.icao);
      const prevCand = prevPos ? candidates.find((c) => c.pos === prevPos) : undefined;
      const bottomCand = candidates[0];

      let chosen: {
        pos: LabelPosition;
        box: { left: number; right: number; top: number; bottom: number };
      } | null = null;

      // Hysteresis: keep current non-bottom slot if still clean, unless bottom has generous room
      if (prevCand && prevCand.pos !== 'bottom') {
        if (isFullyClear(bottomCand.box, homeHysteresisPad)) {
          chosen = bottomCand;
        } else if (isFullyClear(prevCand.box, pad)) {
          chosen = prevCand;
        }
      }

      if (!chosen) {
        let best: {
          pos: LabelPosition;
          box: { left: number; right: number; top: number; bottom: number };
        } | null = null;
        let fallbackCleanLabel: {
          pos: LabelPosition;
          box: { left: number; right: number; top: number; bottom: number };
        } | null = null;

        for (const cand of candidates) {
          if (!isLabelClear(cand.box, pad)) continue;
          if (!fallbackCleanLabel) fallbackCleanLabel = cand;

          const hitsForeignPin = pinBoxes.some(
            (p) => p.icao !== airport.icao && boxesOverlap(cand.box, p.box, 1),
          );
          if (!hitsForeignPin) {
            best = cand;
            break;
          }
        }
        chosen = best || fallbackCleanLabel;
      }

      const mustShow =
        isFocus ||
        isHub ||
        (sandboxMode && (addedAirportIcaos.has(airport.icao) || modifiedAirportIcaos.has(airport.icao)));

      if (chosen) {
        placements.set(airport.icao, chosen.pos);
        placed.push(chosen.box);
      } else if (mustShow) {
        // Pick the candidate with fewest overlaps, breaking ties in favor of previous position
        let minHits = Infinity;
        let leastCrowded = prevCand || candidates[0];
        for (const cand of candidates) {
          const hits = placed.filter((b) => boxesOverlap(cand.box, b, pad)).length;
          if (hits < minHits || (hits === minHits && cand.pos === prevPos)) {
            minHits = hits;
            leastCrowded = cand;
          }
        }
        placements.set(airport.icao, leastCrowded.pos);
        placed.push(leastCrowded.box);
      }
    }

    return placements;
  }, [
    projectedAirports,
    zoomKQuantized,
    selectedAirportIcao,
    selectedConnectedIcaos,
    sandboxPendingOrigin,
    sandboxMode,
    showAirportCounts,
    addedAirportIcaos,
    modifiedAirportIcaos,
    parkedAircraftByAirport,
  ]);

  useEffect(() => {
    prevPlacementsRef.current = labelPlacements;
    labelPlacements.forEach((pos, icao) => {
      lastKnownPosRef.current.set(icao, pos);
    });
  }, [labelPlacements]);

  const computeGeoFromPointer = useCallback(
    (clientX: number, clientY: number): PickedCoordinates | null => {
      const svgEl = svgRef.current;
      if (!svgEl || !projection.invert) return null;
      const rect = svgEl.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const [mx, my] = zoomTransform.invert([sx, sy]);
      const geo = projection.invert([mx, my]);
      if (!geo || Number.isNaN(geo[0]) || Number.isNaN(geo[1])) return null;
      const lon = Math.max(-180, Math.min(180, Number(geo[0].toFixed(4))));
      const lat = Math.max(-85, Math.min(85, Number(geo[1].toFixed(4))));
      return {
        lat,
        lon,
        continent: inferContinentFromCoords(lat, lon),
      };
    },
    [projection, zoomTransform],
  );

  // Zero-rerender pointer tracking for Draw preview line + RAF-throttled coordinate picker
  const handleSvgMouseMove = useCallback(
    (event: React.MouseEvent<SVGSVGElement>) => {
      if (isCoordinatePickMode) {
        const cx = event.clientX;
        const cy = event.clientY;
        if (pickerRafRef.current === null) {
          pickerRafRef.current = window.requestAnimationFrame(() => {
            pickerRafRef.current = null;
            setPickerCursorCoords(computeGeoFromPointer(cx, cy));
          });
        }
      }

      if (
        sandboxMode &&
        sandboxTool === 'draw' &&
        pendingOriginProjected &&
        svgRef.current &&
        drawPreviewLineRef.current
      ) {
        const rect = svgRef.current.getBoundingClientRect();
        const [mx, my] = zoomTransform.invert([
          event.clientX - rect.left,
          event.clientY - rect.top,
        ]);
        const line = drawPreviewLineRef.current;
        line.setAttribute('x2', String(mx));
        line.setAttribute('y2', String(my));
        line.style.display = '';
      }
    },
    [isCoordinatePickMode, computeGeoFromPointer, sandboxMode, sandboxTool, pendingOriginProjected, zoomTransform],
  );

  useEffect(() => {
    if (!isCoordinatePickMode) {
      setPickerCursorCoords(null);
    }
  }, [isCoordinatePickMode]);

  // Stable route hover callbacks so RouteHitAreasLayer never re-renders on hover
  const handleRouteHoverEnter = useCallback(
    (item: ProjectedRouteItem, e: React.MouseEvent<SVGPathElement>) => {
      if (hoverLeaveRafRef.current !== null) {
        window.cancelAnimationFrame(hoverLeaveRafRef.current);
        hoverLeaveRafRef.current = null;
      }
      updateTooltipDomPosition(e.clientX, e.clientY);
      setHoveredRouteItem((prev) => (prev?.key === item.key ? prev : item));
    },
    [updateTooltipDomPosition],
  );

  const handleRouteHoverMove = useCallback(
    (e: React.MouseEvent<SVGPathElement>) => {
      updateTooltipDomPosition(e.clientX, e.clientY);
    },
    [updateTooltipDomPosition],
  );

  const handleRouteHoverLeave = useCallback(() => {
    if (hoverLeaveRafRef.current !== null) {
      window.cancelAnimationFrame(hoverLeaveRafRef.current);
    }
    // Defer clearing by 1 frame so sweeping seamlessly across adjacent routes never flashes unhovered
    hoverLeaveRafRef.current = window.requestAnimationFrame(() => {
      hoverLeaveRafRef.current = null;
      setHoveredRouteItem(null);
    });
  }, []);

  const handleRouteHitClick = useCallback(
    (item: ProjectedRouteItem, e: React.MouseEvent<SVGPathElement>) => {
      e.stopPropagation();
      if (hoverLeaveRafRef.current !== null) {
        window.cancelAnimationFrame(hoverLeaveRafRef.current);
        hoverLeaveRafRef.current = null;
      }
      setHoveredRouteItem(null);
      onSelectRoute(item.route, item.sourceIndex, item.key);
    },
    [onSelectRoute],
  );

  const handleSvgClick = (event: React.MouseEvent<SVGSVGElement>) => {
    if (isCoordinatePickMode) {
      const coords = computeGeoFromPointer(event.clientX, event.clientY);
      if (coords) {
        onPickCoordinates(coords);
      }
      return;
    }

    const target = event.target as Element;
    if (target === svgRef.current || target.classList.contains('land-path')) {
      onBackgroundClick();
    }
  };

  const k = Math.max(1, zoomTransform.k || 1);
  const invK = 1 / k;
  const zoomT = Math.min(1, Math.max(0, (k - 1) / 3.5));
  const activeFocusAirport = hoveredAirportIcao || selectedAirportIcao || sandboxPendingOrigin;
  const activeRouteKey = selectedRouteKey;
  const hasActiveFocus = Boolean(activeRouteKey || activeFocusAirport);

  // Don't dim unconnected stations while actively drawing a new route from a pending origin
  const isDrawingFromOrigin = Boolean(sandboxMode && sandboxTool === 'draw' && sandboxPendingOrigin);

  // Compute primary focused routes and any sibling legs of the same cargo-hopping setup (+ same color)
  const { primaryHighlightedRoutes, cargoHoppingSiblingRoutes } = useMemo(() => {
    if (!hasActiveFocus) {
      return {
        primaryHighlightedRoutes: [] as ProjectedRouteItem[],
        cargoHoppingSiblingRoutes: [] as ProjectedRouteItem[],
      };
    }
    const primary = projectedRoutes.filter(
      (item) =>
        activeRouteKey === item.key ||
        Boolean(
          activeFocusAirport &&
            (item.route.origin === activeFocusAirport ||
              item.route.dest === activeFocusAirport),
        ),
    );
    const siblings = findCargoHoppingSiblingItems(primary, projectedRoutes);
    return {
      primaryHighlightedRoutes: primary,
      cargoHoppingSiblingRoutes: siblings,
    };
  }, [hasActiveFocus, projectedRoutes, activeRouteKey, activeFocusAirport]);

  // Softly highlight connected destination pins (including cargo-hopping chain stops) when an airport or route is focused
  const { focusedAirportId, connectedReachSet, isReachFocusActive } = useMemo(() => {
    if (isCoordinatePickMode || isDrawingFromOrigin) {
      return { focusedAirportId: null, connectedReachSet: null, isReachFocusActive: false };
    }
    if (activeFocusAirport) {
      const reach = new Set<string>();
      for (const item of primaryHighlightedRoutes) {
        if (item.route.origin === activeFocusAirport) reach.add(item.route.dest);
        else if (item.route.dest === activeFocusAirport) reach.add(item.route.origin);
      }
      for (const sib of cargoHoppingSiblingRoutes) {
        if (sib.route.origin !== activeFocusAirport) reach.add(sib.route.origin);
        if (sib.route.dest !== activeFocusAirport) reach.add(sib.route.dest);
      }
      return { focusedAirportId: activeFocusAirport, connectedReachSet: reach, isReachFocusActive: true };
    }
    if (activeRouteKey) {
      const matched = projectedRoutes.find((item) => item.key === activeRouteKey);
      if (matched) {
        const endpoints = new Set<string>([matched.route.origin, matched.route.dest]);
        for (const sib of cargoHoppingSiblingRoutes) {
          endpoints.add(sib.route.origin);
          endpoints.add(sib.route.dest);
        }
        return { focusedAirportId: null, connectedReachSet: endpoints, isReachFocusActive: true };
      }
    }
    return { focusedAirportId: null, connectedReachSet: null, isReachFocusActive: false };
  }, [
    isCoordinatePickMode,
    isDrawingFromOrigin,
    activeFocusAirport,
    activeRouteKey,
    projectedRoutes,
    primaryHighlightedRoutes,
    cargoHoppingSiblingRoutes,
  ]);

  // Render dotted cargo-hopping sibling legs underneath solid primary routes so primary selection stays crisp on top
  const highlightedRoutes = useMemo<HighlightedRouteRenderItem[]>(() => {
    if (!hasActiveFocus) return [];
    return [
      ...cargoHoppingSiblingRoutes.map((item) => ({
        item,
        kind: 'cargo-hop-sibling' as const,
      })),
      ...primaryHighlightedRoutes.map((item) => ({
        item,
        kind: 'primary' as const,
      })),
    ];
  }, [hasActiveFocus, cargoHoppingSiblingRoutes, primaryHighlightedRoutes]);

  // Retain highlighted route paths while fading out on hover leave, and stage fade-in after paint
  const [displayedHighlightedRoutes, setDisplayedHighlightedRoutes] = useState<
    HighlightedRouteRenderItem[]
  >([]);
  const [isHighlightShown, setIsHighlightShown] = useState(false);
  useEffect(() => {
    if (highlightedRoutes.length > 0) {
      setDisplayedHighlightedRoutes(highlightedRoutes);
      let raf2: number | null = null;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setIsHighlightShown(true);
        });
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        if (raf2 !== null) window.cancelAnimationFrame(raf2);
      };
    }
    setIsHighlightShown(false);
    const timer = window.setTimeout(() => {
      setDisplayedHighlightedRoutes([]);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [highlightedRoutes]);

  const renderedHighlightedRoutes =
    highlightedRoutes.length > 0 ? highlightedRoutes : displayedHighlightedRoutes;
  const activeTooltipItem = isRouteHoverActive ? hoveredRouteItem : displayedRouteItem;
  const activeCursorCoords = pickerCursorCoords || displayedCursorCoords;

  const landFill = darkMode ? '#1c2433' : '#e1e6ed';
  const landStroke = darkMode ? '#0b0f17' : '#f3f5f8';
  const markerFill = darkMode ? '#0b0f17' : '#ffffff';
  const labelHalo = darkMode ? '#0b0f17' : '#f3f5f8';

  // Zoom-adaptive route thickness with 80% default idle opacity for cleaner global readability
  const landStrokeW = (0.65 * invK).toFixed(4);
  const liveStrokeW = ((1.25 + 0.45 * zoomT) * invK).toFixed(4);
  const liveDash = `${(5 * invK).toFixed(2)},${(4 * invK).toFixed(2)}`;
  const inactiveDash = `${(4 * invK).toFixed(2)},${(3 * invK).toFixed(2)}`;
  const baseRouteStrokeW = ((1.25 + 0.8 * zoomT) * invK).toFixed(4);
  const baseRoutesOpacity = hasActiveFocus ? 0.12 : 0.8;
  const highlightRouteStrokeW = ((2.6 + 1.0 * zoomT) * invK).toFixed(4);
  const cargoSiblingStrokeW = ((2.35 + 0.9 * zoomT) * invK).toFixed(4);
  const cargoSiblingDash = `${(0.8 * invK).toFixed(2)},${((6.2 + 1.4 * zoomT) * invK).toFixed(2)}`;
  const hitRouteStrokeW = (14 * invK).toFixed(4);

  return (
    <div
      ref={containerRef}
      className={`fixed inset-0 w-screen h-screen overflow-hidden bg-[var(--bg)] z-0 ${
        sandboxMode ? 'ring-2 ring-inset ring-amber-500/75' : ''
      }`}
    >
      <svg
        ref={svgRef}
        width={dimensions.width}
        height={dimensions.height}
        viewBox={`0 0 ${dimensions.width} ${dimensions.height}`}
        role="img"
        aria-label="DEAT Global Route Network Map"
        onMouseMove={handleSvgMouseMove}
        onMouseLeave={() => {
          if (hoverLeaveRafRef.current !== null) {
            window.cancelAnimationFrame(hoverLeaveRafRef.current);
            hoverLeaveRafRef.current = null;
          }
          setHoveredRouteItem(null);
          setPickerCursorCoords(null);
          if (drawPreviewLineRef.current) {
            drawPreviewLineRef.current.style.display = 'none';
          }
        }}
        onClick={handleSvgClick}
        className={`block w-full h-full select-none ${
          isCoordinatePickMode
            ? 'cursor-crosshair'
            : 'cursor-grab active:cursor-grabbing'
        }`}
      >
        <g
          className="map-layer"
          transform={`translate(${zoomTransform.x}, ${zoomTransform.y}) scale(${zoomTransform.k})`}
        >
          {/* Isolated Memoized Land Polygons */}
          <LandLayer
            landPaths={landPaths}
            landFill={landFill}
            landStroke={landStroke}
            strokeWidth={landStrokeW}
          />

          {/* Isolated Memoized Live Baseline Ghost Overlay */}
          <LiveOverlayLayer
            items={projectedLiveOverlay}
            stroke={darkMode ? '#94a3b8' : '#475569'}
            strokeWidth={liveStrokeW}
            dashArray={liveDash}
            opacity={showSandboxRoutes ? 0.45 : 0.85}
          />

          {/* Base Flight Route Curves: dims smoothly as a single group opacity (no per-path DOM churn) */}
          <g className="routes-base-group" style={{ opacity: baseRoutesOpacity }}>
            <BaseRoutesLayer
              projectedRoutes={projectedRoutes}
              baseStrokeWidth={baseRouteStrokeW}
              inactiveDash={inactiveDash}
            />
          </g>

          {/* Highlighted Flight Route Curves (fades in/out smoothly on top) */}
          <g
            className="routes-highlight-group pointer-events-none"
            style={{ opacity: isHighlightShown ? 1 : 0 }}
          >
            {renderedHighlightedRoutes.map(({ item, kind }) => {
              const isInactive = item.route.active === false;
              const isCargoSibling = kind === 'cargo-hop-sibling';
              return item.paths.map((dStr, segIdx) => (
                <path
                  key={`hl-${kind}-${item.key}-${segIdx}`}
                  className="route-visible-path"
                  d={dStr}
                  stroke={item.color}
                  strokeWidth={isCargoSibling ? cargoSiblingStrokeW : highlightRouteStrokeW}
                  strokeDasharray={
                    isCargoSibling
                      ? cargoSiblingDash
                      : isInactive
                        ? inactiveDash
                        : undefined
                  }
                  opacity={
                    isCargoSibling
                      ? isInactive
                        ? 0.65
                        : 0.92
                      : isInactive
                        ? 0.85
                        : 1
                  }
                />
              ));
            })}
          </g>

          {/* Isolated Memoized Invisible Route Hit Areas */}
          <RouteHitAreasLayer
            projectedRoutes={projectedRoutes}
            hitWidth={hitRouteStrokeW}
            disabled={isCoordinatePickMode}
            onHoverEnter={handleRouteHoverEnter}
            onHoverMove={handleRouteHoverMove}
            onHoverLeave={handleRouteHoverLeave}
            onSelect={handleRouteHitClick}
          />

          {/* Live Edit Mode Draw Preview Line (updated directly via ref, zero re-renders) */}
          {sandboxMode && sandboxTool === 'draw' && pendingOriginProjected && (
            <line
              ref={drawPreviewLineRef}
              x1={pendingOriginProjected[0]}
              y1={pendingOriginProjected[1]}
              x2={pendingOriginProjected[0]}
              y2={pendingOriginProjected[1]}
              stroke={sandboxDrawColor}
              strokeWidth={(2.2 * invK).toFixed(4)}
              strokeDasharray={`${(6 * invK).toFixed(2)},${(4 * invK).toFixed(2)}`}
              opacity={0.85}
              pointerEvents="none"
              style={{ display: 'none' }}
            />
          )}

          {/* Airport Markers, Count Overlays & Smart-Placed Labels */}
          <g className="nodes-group">
            {projectedAirports.map(({ airport, x, y, count, liveCount }) => {
              const isPendingOrigin = airport.icao === sandboxPendingOrigin;
              const isSelected = airport.icao === selectedAirportIcao;
              const isHovered = airport.icao === hoveredAirportIcao;
              const isFocus = isSelected || isPendingOrigin || isHovered;
              const isConnectedPeer = Boolean(
                isReachFocusActive &&
                  connectedReachSet &&
                  connectedReachSet.has(airport.icao) &&
                  airport.icao !== focusedAirportId,
              );
              const isUnconnectedDimmed = Boolean(
                isReachFocusActive &&
                  airport.icao !== focusedAirportId &&
                  !isConnectedPeer &&
                  !isFocus,
              );
              const isSandboxAdded = sandboxMode && addedAirportIcaos.has(airport.icao);
              const isSandboxModified = sandboxMode && modifiedAirportIcaos.has(airport.icao);

              const solvedLabelPos = labelPlacements.get(airport.icao);
              const showLabel = Boolean(solvedLabelPos || isHovered);
              const effectiveLabelPos: LabelPosition =
                solvedLabelPos || lastKnownPosRef.current.get(airport.icao) || 'bottom';
              const showIcao = showLabel && (airport.isHub || isFocus || isConnectedPeer || k >= 2.1);
              const cityDisplay = formatCityName(airport.city);
              const labelFontSize = airport.isHub || isFocus ? 13 : 11.5;
              const parkedList = parkedAircraftByAirport?.get(airport.icao) ?? [];
              const hasParkedAircraft = parkedList.length > 0;
              const iconSize = labelFontSize;
              const colGap = 4.5;
              const iconToTextGap = 2.5;
              const shortFontSize = Math.max(9.5, labelFontSize - 1);
              const rowStep = Math.round(labelFontSize * 1.12);
              const estCityW = estimateTextWidth(cityDisplay, labelFontSize);
              const icaoW = showIcao ? airport.icao.length * 6.2 : 0;
              const leftColW = Math.max(estCityW, icaoW);
              const maxShortW = hasParkedAircraft
                ? parkedList.reduce(
                    (max, ac) =>
                      Math.max(max, estimateShortLabelWidth(ac.shortName, shortFontSize)),
                    0,
                  )
                : 0;
              const rightColW = hasParkedAircraft ? iconSize + iconToTextGap + maxShortW : 0;
              const totalLabelW = hasParkedAircraft ? leftColW + colGap + rightColW : leftColW;

              const outerR = isFocus
                ? 7.4
                : isConnectedPeer
                  ? airport.isHub
                    ? 6.4
                    : 5.0
                  : airport.isHub
                    ? 6.0
                    : 4.2;
              const outerStrokeW = isFocus ? 2.6 : airport.isHub || isConnectedPeer ? 2.3 : 1.8;
              const innerR = airport.isHub || isFocus ? 2.2 : isConnectedPeer ? 1.5 : 0;

              const pinClear = isFocus ? 10 : airport.isHub ? 9 : 7;
              const stackBottom = hasParkedAircraft
                ? Math.max(showIcao ? 12 : 1, (parkedList.length - 1) * rowStep + 1)
                : showIcao
                  ? 12
                  : 1;

              // Center-anchored label block translated smoothly via CSS transform (zero anchor-flip jump)
              const labelHalfW = totalLabelW / 2;
              const sideOffset = outerR + 6 + labelHalfW;
              const labelTx =
                effectiveLabelPos === 'right'
                  ? sideOffset
                  : effectiveLabelPos === 'left'
                    ? -sideOffset
                    : 0;
              const labelTy = hasParkedAircraft
                ? effectiveLabelPos === 'top'
                  ? -pinClear - stackBottom
                  : effectiveLabelPos === 'right' || effectiveLabelPos === 'left'
                    ? (labelFontSize - stackBottom) / 2
                    : airport.isHub || isFocus
                      ? 17
                      : 15
                : effectiveLabelPos === 'top'
                  ? showIcao
                    ? -21
                    : -10
                  : effectiveLabelPos === 'right' || effectiveLabelPos === 'left'
                    ? showIcao
                      ? -1
                      : 4
                    : airport.isHub || isFocus
                      ? 17
                      : 15;

              const countDelta = count - liveCount;
              const countLabel =
                sandboxMode && countDelta !== 0
                  ? `${count} (${countDelta > 0 ? `+${countDelta}` : countDelta})`
                  : String(count);

              const countColor =
                sandboxMode && countDelta > 0
                  ? '#15803d'
                  : sandboxMode && countDelta < 0
                    ? '#dc2626'
                    : count > 0
                      ? darkMode
                        ? '#f59e0b'
                        : '#b45309'
                      : darkMode
                        ? '#94a3b8'
                        : '#47505e';

              return (
                <g
                  key={airport.icao}
                  className="airport-node"
                  transform={`translate(${x}, ${y}) scale(${invK.toFixed(4)})`}
                  style={{ opacity: isUnconnectedDimmed ? 0.22 : 1 }}
                  tabIndex={isCoordinatePickMode ? -1 : 0}
                  role="button"
                  aria-label={`${cityDisplay} (${airport.icao})${airport.isHub ? ', Hub' : ''}${
                    hasParkedAircraft
                      ? `, parked aircraft: ${parkedList
                          .map((ac) => `${ac.shortName}${ac.registration ? ` (${ac.registration})` : ''}`)
                          .join(', ')}`
                      : ''
                  }`}
                  onMouseEnter={() => {
                    if (!isCoordinatePickMode) setHoveredAirportIcao(airport.icao);
                  }}
                  onMouseLeave={() => {
                    if (hoveredAirportIcao === airport.icao) setHoveredAirportIcao(null);
                  }}
                  onFocus={() => {
                    if (!isCoordinatePickMode) setHoveredAirportIcao(airport.icao);
                  }}
                  onBlur={() => {
                    if (hoveredAirportIcao === airport.icao) setHoveredAirportIcao(null);
                  }}
                  onKeyDown={(e) => {
                    if (isCoordinatePickMode) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectAirport(airport);
                    }
                  }}
                  onClick={(e) => {
                    if (isCoordinatePickMode) return;
                    e.stopPropagation();
                    onSelectAirport(airport);
                  }}
                >
                  <circle r={12} fill="transparent" />

                  {/* Admin Route-Count Overlay above airport */}
                  {showAirportCounts && (
                    <text
                      className="map-route-count"
                      textAnchor="middle"
                      y={-11}
                      fontSize="11.5px"
                      stroke={labelHalo}
                      strokeWidth="3.2px"
                      fill={countColor}
                    >
                      {countLabel}
                    </text>
                  )}

                  {/* Soft reach halo for destinations connected to the focused airport */}
                  <circle
                    className="airport-reach-halo"
                    r={outerR + 3.4}
                    fill="#EE1C25"
                    fillOpacity={darkMode ? 0.2 : 0.12}
                    stroke="#EE1C25"
                    strokeWidth={1.3}
                    strokeOpacity={0.45}
                    style={{ opacity: isConnectedPeer ? 1 : 0 }}
                  />

                  {/* Subtle halo ring for newly added / modified Edit Mode stations */}
                  {(isSandboxAdded || isSandboxModified) && (
                    <circle
                      r={outerR + 3.2}
                      fill="none"
                      stroke={isSandboxAdded ? '#15803d' : '#d97706'}
                      strokeWidth={1.4}
                      strokeDasharray="2.5,2"
                      opacity={0.9}
                    />
                  )}

                  <circle
                    className="outer-ring"
                    r={outerR}
                    fill={isPendingOrigin ? '#d97706' : markerFill}
                    stroke={
                      isPendingOrigin
                        ? '#d97706'
                        : airport.active === false
                          ? '#94a3b8'
                          : isSandboxAdded
                            ? '#15803d'
                            : '#EE1C25'
                    }
                    strokeWidth={outerStrokeW}
                    strokeDasharray={airport.active === false ? '2.5,2' : undefined}
                    opacity={airport.active === false ? 0.72 : 1}
                  />

                  {innerR > 0 && (
                    <circle
                      className="inner-dot"
                      r={innerR}
                      fill={
                        isPendingOrigin
                          ? '#ffffff'
                          : isSandboxAdded
                            ? '#15803d'
                            : '#EE1C25'
                      }
                    />
                  )}

                  <g
                    className="map-label-group"
                    aria-hidden="true"
                    style={{
                      transform: `translate(${labelTx.toFixed(1)}px, ${labelTy.toFixed(1)}px)`,
                      opacity: showLabel ? 1 : 0,
                    }}
                  >
                    {(() => {
                      const cityFillColor = isPendingOrigin
                        ? '#d97706'
                        : isSelected
                          ? darkMode
                            ? '#f8fafc'
                            : '#12161f'
                          : airport.active === false
                            ? '#94a3b8'
                            : isSandboxAdded
                              ? '#15803d'
                              : '#EE1C25';

                      if (!hasParkedAircraft) {
                        return (
                          <>
                            <text
                              className="map-label-city"
                              textAnchor="middle"
                              x={0}
                              y={0}
                              fontSize={`${labelFontSize}px`}
                              stroke={labelHalo}
                              strokeWidth="3.2px"
                              fill={cityFillColor}
                            >
                              {cityDisplay}
                            </text>

                            <text
                              className="map-label-icao"
                              textAnchor="middle"
                              x={0}
                              y={11}
                              fontSize="10px"
                              stroke={labelHalo}
                              strokeWidth="2.8px"
                              fill={darkMode ? '#cbd5e1' : '#5b6472'}
                              style={{ opacity: showIcao ? 1 : 0 }}
                            >
                              {airport.icao}
                            </text>
                          </>
                        );
                      }

                      const leftColCenterX = -totalLabelW / 2 + leftColW / 2;
                      const rightColStartX = -totalLabelW / 2 + leftColW + colGap;
                      const iconScale = iconSize / 24;
                      const iconStrokeW = 2.8 / iconScale;

                      return (
                        <>
                          <text
                            className="map-label-city"
                            textAnchor="middle"
                            x={leftColCenterX}
                            y={0}
                            fontSize={`${labelFontSize}px`}
                            stroke={labelHalo}
                            strokeWidth="3.2px"
                            fill={cityFillColor}
                          >
                            {cityDisplay}
                          </text>

                          <text
                            className="map-label-icao"
                            textAnchor="middle"
                            x={leftColCenterX}
                            y={11}
                            fontSize="10px"
                            stroke={labelHalo}
                            strokeWidth="2.8px"
                            fill={darkMode ? '#cbd5e1' : '#5b6472'}
                            style={{ opacity: showIcao ? 1 : 0 }}
                          >
                            {airport.icao}
                          </text>

                          {parkedList.map((ac, idx) => {
                            const rowY = idx * rowStep;
                            const iconTopY = rowY - labelFontSize * 0.84;
                            const shortX = rightColStartX + iconSize + iconToTextGap;
                            const icaoColor = darkMode ? '#cbd5e1' : '#5b6472';
                            return (
                              <g key={`${ac.id}-${idx}`}>
                                <g
                                  transform={`translate(${rightColStartX.toFixed(2)}, ${iconTopY.toFixed(2)}) scale(${iconScale.toFixed(4)})`}
                                >
                                  <path
                                    d="M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z"
                                    transform="rotate(45 12 12)"
                                    fill={ac.color || DEFAULT_ROUTE_COLOR}
                                    stroke={labelHalo}
                                    strokeWidth={iconStrokeW}
                                    strokeLinejoin="round"
                                    style={{ paintOrder: 'stroke' }}
                                  />
                                </g>
                                <text
                                  className="map-label-icao"
                                  textAnchor="start"
                                  x={shortX.toFixed(2)}
                                  y={rowY}
                                  fontSize={`${shortFontSize}px`}
                                  stroke={labelHalo}
                                  strokeWidth="2.8px"
                                  fill={icaoColor}
                                  style={{ fontWeight: 700 }}
                                >
                                  {ac.shortName}
                                </text>
                              </g>
                            );
                          })}
                        </>
                      );
                    })()}
                  </g>
                </g>
              );
            })}
          </g>
        </g>
      </svg>

      {/* Route Hover Tooltip: outer shell tracks cursor 1:1 instantly; inner card fades in/out smoothly */}
      <div
        ref={tooltipElRef}
        aria-hidden={!isRouteTooltipShown}
        style={{
          left: 0,
          top: 0,
          transform: computeTooltipTransform(tooltipPosRef.current.x, tooltipPosRef.current.y),
        }}
        className="fixed z-40 pointer-events-none"
      >
        <div
          data-visible={isRouteTooltipShown && Boolean(activeTooltipItem) ? 'true' : 'false'}
          className={`map-hover-tooltip-card max-w-[290px] rounded-2xl px-3.5 py-2.5 text-xs ${
            activeTooltipItem
              ? 'apple-glass'
              : 'border-transparent bg-transparent shadow-none'
          }`}
        >
          {activeTooltipItem && (
            <>
              <div className="flex items-center gap-2 font-semibold tracking-tight text-[var(--ink)]">
                <span
                  className="inline-block h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: activeTooltipItem.color }}
                />
                <span className="truncate">
                  {activeTooltipItem.originCity} → {activeTooltipItem.destCity}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[11px] tabular-nums text-[var(--ink-secondary)]">
                <span>
                  {activeTooltipItem.route.origin}–{activeTooltipItem.route.dest}
                </span>
                <span aria-hidden="true">·</span>
                <span>{activeTooltipItem.distanceNm.toLocaleString()} NM</span>
                <span aria-hidden="true">·</span>
                <span>{activeTooltipItem.estFlightTime}</span>
                <span aria-hidden="true">·</span>
                <span>{activeTooltipItem.route.type}</span>
                {activeTooltipItem.route.active === false && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[var(--ink-muted)]">Inactive</span>
                  </>
                )}
              </div>
              <div className="mt-1 font-mono text-[10.5px] text-[var(--ink-muted)] truncate">
                {activeTooltipItem.route.aircraftTypes.join(', ')}
              </div>
              {activeTooltipItem.route.cargoHopping && (
                <div className="mt-2 flex items-start gap-1.5 rounded-xl border border-amber-500/35 bg-[var(--sandbox-bg)] px-2.5 py-1.5 text-[11px] leading-snug font-normal text-amber-900 dark:text-amber-200">
                  <AlertTriangle
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400"
                    aria-hidden="true"
                  />
                  <span>
                    <strong className="font-bold">Warning:</strong> This route must be flown exactly
                    as depicted &amp; using the{' '}
                    <strong className="font-bold underline underline-offset-2 decoration-amber-700/60 dark:decoration-amber-300/60">
                      DEAT Loader Browser Extension
                    </strong>{' '}
                    is mandatory!
                  </span>
                </div>
              )}
              {sandboxMode && (
                <div className="mt-1.5 font-mono text-[10px] text-amber-700 dark:text-amber-400">
                  {sandboxTool === 'erase' ? 'Click to erase route' : 'Click to edit or delete route'}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Coordinate Picker Readout (Network Editor Pin Picker OR Edit Mode Add-Airport tool) */}
      {pinPickerActive && (
        <div className="apple-glass fixed top-[74px] left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 rounded-full !border-[#EE1C25]/70 px-4 py-2">
          <div className="text-xs font-medium text-[var(--ink)]">
            Click anywhere on the map to set airport coordinates
          </div>
          {activeCursorCoords && (
            <div
              style={{ opacity: isCursorCoordsShown ? 1 : 0 }}
              className="map-hover-tooltip hidden sm:flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-[var(--ink-secondary)] border-l border-black/[0.1] dark:border-white/[0.12] pl-3"
            >
              <span>{activeCursorCoords.lat.toFixed(4)}°</span>
              <span>,</span>
              <span>{activeCursorCoords.lon.toFixed(4)}°</span>
              <span aria-hidden="true">·</span>
              <span>{activeCursorCoords.continent}</span>
            </div>
          )}
          <button
            type="button"
            onClick={onCancelPinPicker}
            className="ml-1 rounded-full border border-black/[0.1] dark:border-white/[0.14] bg-black/[0.04] dark:bg-white/[0.08] px-3 py-1 font-mono text-[11px] font-medium text-[var(--ink)] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] transition-colors whitespace-nowrap"
          >
            Cancel
          </button>
        </div>
      )}

      {sandboxMode && sandboxTool === 'add-airport' && (
        <div
          aria-hidden={!isCursorCoordsShown}
          data-visible={isCursorCoordsShown && Boolean(activeCursorCoords) ? 'true' : 'false'}
          className={`map-hover-tooltip-card fixed top-[74px] right-4 z-30 pointer-events-none rounded-full px-3.5 py-1.5 font-mono text-[11px] tabular-nums text-[var(--ink)] ${
            activeCursorCoords
              ? 'apple-glass !border-amber-500/70'
              : 'border-transparent bg-transparent shadow-none'
          }`}
        >
          {activeCursorCoords && (
            <>
              {activeCursorCoords.lat.toFixed(4)}°, {activeCursorCoords.lon.toFixed(4)}° ·{' '}
              {activeCursorCoords.continent}
            </>
          )}
        </div>
      )}
    </div>
  );
});
