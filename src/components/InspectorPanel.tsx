import React from 'react';
import { AlertTriangle, ArrowLeftRight, Crosshair, ExternalLink, X } from 'lucide-react';
import { Airport, DEFAULT_ROUTE_COLOR, RouteSector } from '../types/network';
import {
  calculateGreatCircleNm,
  estimateFlightTime,
  findCargoHoppingSiblingItems,
  formatCityName,
  isLightHexColor,
  isValidHexColor,
} from '../utils/networkUtils';
import { MetarCard } from './MetarCard';

interface InspectorPanelProps {
  selectedAirport: Airport | null;
  selectedRoute: RouteSector | null;
  selectedRouteKey?: string | null;
  routeReversed?: boolean;
  allAirports: Airport[];
  allRoutes: RouteSector[];
  onSelectAirport: (airport: Airport) => void;
  onSelectRoute: (route: RouteSector, routeKey: string) => void;
  onToggleReverseRoute?: () => void;
  onFocusAirport: (airport: Airport) => void;
  onOpenLoaderGuide?: () => void;
  onClose: () => void;
}

export function InspectorPanel({
  selectedAirport,
  selectedRoute,
  selectedRouteKey,
  routeReversed = false,
  allAirports,
  allRoutes,
  onSelectAirport,
  onSelectRoute,
  onToggleReverseRoute,
  onFocusAirport,
  onOpenLoaderGuide,
  onClose,
}: InspectorPanelProps) {
  if (!selectedAirport && !selectedRoute) return null;

  const airportMap = new Map(allAirports.map((a) => [a.icao, a]));

  if (selectedAirport) {
    const connected = allRoutes
      .map((route, idx) => ({ route, idx }))
      .filter(
        ({ route }) =>
          route.active !== false &&
          (route.origin === selectedAirport.icao || route.dest === selectedAirport.icao),
      );

    return (
      <aside
        aria-live="polite"
        aria-label="Airport profile"
        className="apple-glass modal-card-in fixed bottom-14 left-3 right-3 sm:right-auto sm:bottom-auto sm:top-[76px] sm:left-4 sm:w-[340px] max-h-[50vh] sm:max-h-[calc(100vh-140px)] z-30 flex flex-col overflow-hidden rounded-[22px]"
      >
        {/* DEAT Red Airport Banner */}
        <div className="relative shrink-0 overflow-hidden bg-[#EE1C25] px-4.5 py-3.5 text-white">
          <svg
            aria-hidden="true"
            viewBox="0 0 340 72"
            className="pointer-events-none absolute inset-0 h-full w-full opacity-20"
            preserveAspectRatio="none"
          >
            <path
              d="M 116 62 Q 212 -4 326 44"
              fill="none"
              stroke="#ffffff"
              strokeWidth="1.25"
              strokeDasharray="4 4"
            />
            <circle cx="116" cy="62" r="2.2" fill="#ffffff" />
            <circle cx="326" cy="44" r="2.2" fill="#ffffff" />
          </svg>

          <div className="relative flex items-start justify-between gap-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 font-mono text-[11px] font-medium text-white/85">
                {selectedAirport.isHub && (
                  <img
                    src="./assets/aistudio/deatlogo_5deb94bb.svg"
                    alt=""
                    aria-hidden="true"
                    className="h-3.5 w-3.5 shrink-0 object-contain brightness-0 invert"
                  />
                )}
                <span className={selectedAirport.isHub ? 'text-white font-semibold' : ''}>
                  {selectedAirport.isHub ? 'DEAT Hub Airport' : 'Network Airport'}
                </span>
                <span aria-hidden="true">·</span>
                <span>{selectedAirport.active === false ? 'Inactive' : 'Active'}</span>
              </div>
              <h2 className="mt-1 text-[17px] font-bold tracking-[-0.015em] text-white truncate">
                {formatCityName(selectedAirport.city)}{' '}
                <span className="font-mono text-xs font-semibold text-white/80">
                  ({selectedAirport.icao})
                </span>
              </h2>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onFocusAirport(selectedAirport)}
                title="Center map on airport"
                aria-label="Center map on airport"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/18 text-white/95 hover:bg-white/28 transition-colors"
              >
                <Crosshair className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close inspector"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/18 text-white/95 hover:bg-white/28 transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4.5 flex flex-col gap-4">
          <MetarCard icao={selectedAirport.icao} />

          <div className="space-y-2 border-t border-black/[0.06] dark:border-white/[0.08] pt-3.5">
            <p className="text-[12.5px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
              {connected.length > 0
                ? `Connected Routes (${connected.length})`
                : 'No routes connected to this airport.'}
            </p>
            <div className="flex flex-col gap-1.5">
              {connected.map(({ route, idx }) => {
                const peerCode =
                  route.origin === selectedAirport.icao ? route.dest : route.origin;
                const peer = airportMap.get(peerCode);
                return (
                  <button
                    key={`${route.origin}-${route.dest}-${idx}`}
                    type="button"
                    onClick={() => onSelectRoute(route, `${route.origin}->${route.dest}#${idx}`)}
                    className="flex w-full items-center justify-between gap-2 rounded-xl bg-black/[0.03] dark:bg-white/[0.045] px-3 py-2.5 text-left text-xs hover:bg-black/[0.065] dark:hover:bg-white/[0.09] transition-colors"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0 ring-2 ring-white/50 dark:ring-black/30"
                        style={{ backgroundColor: route.color || DEFAULT_ROUTE_COLOR }}
                      />
                      <span className="truncate font-semibold text-[var(--ink)]">
                        {peer ? formatCityName(peer.city) : peerCode}
                      </span>
                      <span className="font-mono text-[10.5px] text-[var(--ink-muted)] shrink-0">
                        {peerCode}
                      </span>
                    </span>
                    <span className="font-mono text-[10.5px] text-[var(--ink-muted)] truncate max-w-[110px] shrink-0">
                      {route.aircraftTypes.join(', ')}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </aside>
    );
  }

  // Flight Route Inspector
  if (selectedRoute) {
    const effectiveOrigin = routeReversed ? selectedRoute.dest : selectedRoute.origin;
    const effectiveDest = routeReversed ? selectedRoute.origin : selectedRoute.dest;
    const src = airportMap.get(effectiveOrigin);
    const dst = airportMap.get(effectiveDest);
    const distNm = src && dst ? calculateGreatCircleNm(src, dst) : 0;
    const estTime = estimateFlightTime(distNm);
    const routeBannerColor = isValidHexColor(selectedRoute.color)
      ? selectedRoute.color
      : DEFAULT_ROUTE_COLOR;
    const isLightBanner = isLightHexColor(routeBannerColor);
    const bannerArcStroke = isLightBanner ? '#12161f' : '#ffffff';
    const simbriefUrl = `https://dispatch.simbrief.com/options/custom?orig=${encodeURIComponent(
      effectiveOrigin,
    )}&dest=${encodeURIComponent(effectiveDest)}`;

    const indexedActiveRoutes = allRoutes
      .map((route, idx) => ({
        key: `${route.origin}->${route.dest}#${idx}`,
        route,
        color: route.color || DEFAULT_ROUTE_COLOR,
      }))
      .filter(({ route }) => route.active !== false);

    const matchedSeed =
      (selectedRouteKey &&
        indexedActiveRoutes.find((item) => item.key === selectedRouteKey)) ||
      indexedActiveRoutes.find((item) => item.route === selectedRoute) ||
      {
        key: selectedRouteKey || `${selectedRoute.origin}->${selectedRoute.dest}#selected`,
        route: selectedRoute,
        color: routeBannerColor,
      };

    const cargoHoppingSiblings = selectedRoute.cargoHopping
      ? findCargoHoppingSiblingItems([matchedSeed], indexedActiveRoutes)
      : [];

    return (
      <aside
        aria-live="polite"
        aria-label="Flight route details"
        className="apple-glass modal-card-in fixed bottom-14 left-3 right-3 sm:right-auto sm:bottom-auto sm:top-[76px] sm:left-4 sm:w-[340px] max-h-[50vh] sm:max-h-[calc(100vh-140px)] z-30 flex flex-col overflow-hidden rounded-[22px]"
      >
        {/* Route-Colored Banner */}
        <div
          style={{ backgroundColor: routeBannerColor }}
          className={`relative shrink-0 overflow-hidden px-4.5 py-3.5 transition-colors duration-200 ${
            isLightBanner ? 'text-[#12161f]' : 'text-white'
          }`}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 340 72"
            className="pointer-events-none absolute inset-0 h-full w-full opacity-20"
            preserveAspectRatio="none"
          >
            <path
              d="M 116 62 Q 212 -4 326 44"
              fill="none"
              stroke={bannerArcStroke}
              strokeWidth="1.25"
              strokeDasharray="4 4"
            />
            <circle cx="116" cy="62" r="2.2" fill={bannerArcStroke} />
            <circle cx="326" cy="44" r="2.2" fill={bannerArcStroke} />
          </svg>

          <div className="relative flex items-start justify-between gap-2.5">
            <div className="min-w-0">
              <div
                className={`flex items-center gap-1.5 font-mono text-[11px] font-medium ${
                  isLightBanner ? 'text-[#12161f]/75' : 'text-white/85'
                }`}
              >
                <span className={`font-semibold ${isLightBanner ? 'text-[#12161f]' : 'text-white'}`}>
                  Flight Route
                </span>
                <span aria-hidden="true">·</span>
                <span>{selectedRoute.active === false ? 'Inactive' : 'Active'}</span>
              </div>
              <h2
                className={`mt-1 text-[17px] font-bold tracking-[-0.015em] leading-snug ${
                  isLightBanner ? 'text-[#12161f]' : 'text-white'
                }`}
              >
                {src ? formatCityName(src.city) : effectiveOrigin} →{' '}
                {dst ? formatCityName(dst.city) : effectiveDest}
              </h2>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {onToggleReverseRoute && (
                <button
                  type="button"
                  onClick={onToggleReverseRoute}
                  aria-pressed={routeReversed}
                  title="Reverse route direction"
                  aria-label="Reverse route direction"
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
                    isLightBanner
                      ? 'bg-black/10 text-[#12161f]/85 hover:bg-black/18 hover:text-[#12161f]'
                      : 'bg-white/18 text-white/95 hover:bg-white/28 hover:text-white'
                  }`}
                >
                  <ArrowLeftRight
                    className={`h-3.5 w-3.5 transition-transform duration-200 ${
                      routeReversed ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close inspector"
                className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
                  isLightBanner
                    ? 'bg-black/10 text-[#12161f]/85 hover:bg-black/18 hover:text-[#12161f]'
                    : 'bg-white/18 text-white/95 hover:bg-white/28 hover:text-white'
                }`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4.5 flex flex-col gap-3.5">
          {selectedRoute.cargoHopping && (
            <div
              role="note"
              className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/12 px-3.5 py-2.5 text-xs text-amber-950 dark:text-amber-200"
            >
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                aria-hidden="true"
              />
              <p className="leading-snug font-normal">
                <strong className="font-bold">Warning:</strong> This route must be flown exactly as
                depicted &amp; using the{' '}
                {onOpenLoaderGuide ? (
                  <button
                    type="button"
                    onClick={onOpenLoaderGuide}
                    className="inline font-bold underline decoration-amber-700/70 dark:decoration-amber-300/70 underline-offset-2 transition-colors hover:text-[#EE1C25] dark:hover:text-[#ff6b72] hover:decoration-current cursor-pointer"
                  >
                    DEAT Loader Browser Extension
                  </button>
                ) : (
                  <strong className="font-bold">DEAT Loader Browser Extension</strong>
                )}{' '}
                is mandatory!
              </p>
            </div>
          )}

          <div className="grid grid-cols-2 overflow-hidden rounded-2xl border border-black/[0.05] dark:border-white/[0.07] bg-black/[0.03] dark:bg-white/[0.045]">
            <div className="border-r border-b border-black/[0.05] dark:border-white/[0.07] px-3 py-2.5">
              <div className="text-[10.5px] font-medium text-[var(--ink-muted)]">City Pair</div>
              <div className="mt-0.5 font-mono text-[13px] font-semibold tabular-nums text-[var(--ink)]">
                {effectiveOrigin}–{effectiveDest}
              </div>
            </div>
            <div className="border-b border-black/[0.05] dark:border-white/[0.07] px-3 py-2.5">
              <div className="text-[10.5px] font-medium text-[var(--ink-muted)]">Type</div>
              <div className="mt-0.5 font-mono text-[13px] font-semibold text-[var(--ink)]">
                {selectedRoute.type}
              </div>
            </div>
            <div className="col-span-2 border-b border-black/[0.05] dark:border-white/[0.07] px-3 py-2.5">
              <div className="text-[10.5px] font-medium text-[var(--ink-muted)]">Aircraft Fleet</div>
              <div className="mt-0.5 font-mono text-[13px] font-semibold text-[var(--ink)]">
                {selectedRoute.aircraftTypes.join(' · ')}
              </div>
            </div>
            <div className="border-r border-black/[0.05] dark:border-white/[0.07] px-3 py-2.5">
              <div className="text-[10.5px] font-medium text-[var(--ink-muted)]">Distance</div>
              <div className="mt-0.5 font-mono text-[13px] font-semibold tabular-nums text-[var(--ink)]">
                {distNm.toLocaleString()} NM
              </div>
            </div>
            <div className="px-3 py-2.5">
              <div className="text-[10.5px] font-medium text-[var(--ink-muted)]">Est. Flight Time</div>
              <div className="mt-0.5 font-mono text-[13px] font-semibold tabular-nums text-[var(--ink)]">
                {estTime}
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            {[src, dst].filter((ap): ap is Airport => Boolean(ap)).map((ap, i) => (
              <button
                key={`${ap.icao}-${i}`}
                type="button"
                onClick={() => onSelectAirport(ap)}
                className="flex w-full items-center justify-between gap-2 rounded-xl bg-black/[0.03] dark:bg-white/[0.045] px-3 py-2.5 text-left text-xs hover:bg-black/[0.065] dark:hover:bg-white/[0.09] transition-colors"
              >
                <span className="truncate text-[var(--ink)]">
                  <span className="text-[var(--ink-muted)] mr-1.5">
                    {i === 0 ? 'Origin:' : 'Destination:'}
                  </span>
                  <strong>{formatCityName(ap.city)}</strong>{' '}
                  <span className="font-mono text-[10.5px] text-[var(--ink-muted)]">
                    ({ap.icao})
                  </span>
                </span>
                <span className="font-mono text-[10.5px] text-[var(--ink-muted)] shrink-0">
                  {ap.continent}
                </span>
              </button>
            ))}
          </div>

          {cargoHoppingSiblings.length > 0 && (
            <div className="space-y-2 border-t border-black/[0.06] dark:border-white/[0.08] pt-3">
              <p className="text-[12px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
                Other Cargo Hopping Legs ({cargoHoppingSiblings.length})
              </p>
              <div className="flex flex-col gap-1.5">
                {cargoHoppingSiblings.map((leg) => {
                  const legSrc = airportMap.get(leg.route.origin);
                  const legDst = airportMap.get(leg.route.dest);
                  return (
                    <button
                      key={leg.key}
                      type="button"
                      onClick={() => onSelectRoute(leg.route, leg.key)}
                      className="flex w-full items-center justify-between gap-2 rounded-xl bg-black/[0.03] dark:bg-white/[0.045] px-3 py-2 text-left text-xs hover:bg-black/[0.065] dark:hover:bg-white/[0.09] transition-colors"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-4 shrink-0 border-t-2 border-dotted"
                          style={{ borderColor: leg.color }}
                          aria-hidden="true"
                        />
                        <span className="truncate font-medium text-[var(--ink)]">
                          {legSrc ? formatCityName(legSrc.city) : leg.route.origin} →{' '}
                          {legDst ? formatCityName(legDst.city) : leg.route.dest}
                        </span>
                      </span>
                      <span className="font-mono text-[10.5px] tabular-nums text-[var(--ink-muted)] shrink-0">
                        {leg.route.origin}–{leg.route.dest}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <a
              href={simbriefUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[var(--ink)] px-3 text-xs font-semibold text-[var(--surface)] transition-all hover:opacity-90 active:scale-[0.98]"
            >
              <span className="truncate">Open Simbrief</span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </a>
            <a
              href="https://pilops.com/en/app/newflight"
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[var(--ink)] px-3 text-xs font-semibold text-[var(--surface)] transition-all hover:opacity-90 active:scale-[0.98]"
            >
              <span className="truncate">Open Pilops</span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </a>
          </div>
        </div>
      </aside>
    );
  }

  return null;
}
