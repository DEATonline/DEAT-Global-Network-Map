import React, { useState } from 'react';
import { ArrowRight, ChevronDown, ChevronUp, Link2, Loader2 } from 'lucide-react';
import { Airport, DEFAULT_ROUTE_COLOR, LiveFleetListItem } from '../types/network';

interface FleetLivePanelProps {
  items: LiveFleetListItem[];
  airportByIcao: Map<string, Airport>;
  panelWidth: number | null;
  hidden?: boolean;
  showConnectButton?: boolean;
  connecting?: boolean;
  onConnectPilops?: () => void;
  onFocusAirport: (airport: Airport) => void;
}

function SmallPlaneGlyph({ color }: { color: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-3.5 w-3.5 shrink-0"
      aria-hidden="true"
    >
      <path
        d="M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z"
        transform="rotate(45 12 12)"
        fill={color || DEFAULT_ROUTE_COLOR}
      />
    </svg>
  );
}

export function FleetLivePanel({
  items,
  airportByIcao,
  panelWidth,
  hidden = false,
  showConnectButton = false,
  connecting = false,
  onConnectPilops,
  onFocusAirport,
}: FleetLivePanelProps) {
  const [collapsed, setCollapsed] = useState(false);

  if (hidden || (items.length === 0 && !showConnectButton)) return null;

  const computedWidth =
    panelWidth && panelWidth >= 190
      ? `min(${Math.round(panelWidth)}px, calc(100vw - 24px))`
      : '240px';

  if (items.length === 0 && showConnectButton && onConnectPilops) {
    return (
      <div
        className="fixed left-4 top-[74px] sm:left-7 sm:top-[84px] z-20"
        style={{ width: computedWidth }}
      >
        <button
          type="button"
          onClick={onConnectPilops}
          disabled={connecting}
          title="Connect your Pilops account via DEAT Loader to load live fleet positions"
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)]/95 px-3 py-2 font-mono text-[11px] font-bold text-[var(--ink)] shadow-[0_8px_20px_-6px_rgba(0,0,0,0.18)] backdrop-blur-md hover:border-[#EE1C25]/55 hover:bg-[var(--surface)] disabled:opacity-65 transition-colors cursor-pointer"
        >
          {connecting ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#EE1C25]" aria-hidden="true" />
          ) : (
            <Link2 className="h-3.5 w-3.5 shrink-0 text-[#EE1C25]" aria-hidden="true" />
          )}
          <span className="truncate">
            {connecting ? 'Connecting Pilops...' : 'Connect Pilops'}
          </span>
        </button>
      </div>
    );
  }

  const inUseItems = items.filter((item) => item.isInUse);
  const groundItems = items.filter((item) => !item.isInUse);

  const renderAircraftRow = (item: LiveFleetListItem) => {
    const locAirport = item.currentLocation ? airportByIcao.get(item.currentLocation) : undefined;
    const hasRoute = Boolean(item.activeRouteOrigin && item.activeRouteDest);

    const rowBody = (
      <>
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <SmallPlaneGlyph color={item.color} />
            <span className="font-mono text-[11px] font-bold tracking-[0.02em] text-[var(--ink)] shrink-0">
              {item.shortName}
            </span>
            <span className="font-mono text-[10px] text-[var(--ink-muted)] truncate">
              {item.registration}
            </span>
          </div>
          <span
            className={`font-mono text-[10.5px] font-semibold tabular-nums shrink-0 ${
              item.currentLocation ? 'text-[var(--ink-secondary)]' : 'text-[var(--ink-muted)]'
            }`}
          >
            {item.currentLocation || '—'}
          </span>
        </div>

        {item.isInUse && (
          <div className="mt-0.5 space-y-0.5 pl-5 font-mono text-[10px]">
            <div className="flex items-center justify-between gap-2">
              {hasRoute ? (
                <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-400 tabular-nums truncate">
                  <span>{item.activeRouteOrigin}</span>
                  <ArrowRight className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                  <span>{item.activeRouteDest}</span>
                </span>
              ) : (
                <span className="font-medium text-amber-700 dark:text-amber-400">
                  In use
                </span>
              )}
              {item.activeCallsign && (
                <span className="text-[var(--ink-muted)] shrink-0 tabular-nums">
                  {item.activeCallsign}
                </span>
              )}
            </div>
            {item.activePilot && (
              <div className="font-sans text-[10.5px] font-medium text-[var(--ink-secondary)] truncate">
                {item.activePilot}
              </div>
            )}
          </div>
        )}
      </>
    );

    const baseClass = `block w-full px-3 py-1.5 text-left transition-colors ${
      item.isInUse
        ? 'bg-amber-500/[0.06] dark:bg-amber-500/[0.08]'
        : ''
    } ${
      locAirport
        ? 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer'
        : 'cursor-default'
    }`;

    if (locAirport) {
      return (
        <button
          key={item.id}
          type="button"
          onClick={() => onFocusAirport(locAirport)}
          title={`Focus ${locAirport.city} (${locAirport.icao})`}
          className={baseClass}
        >
          {rowBody}
        </button>
      );
    }

    return (
      <div key={item.id} className={baseClass}>
        {rowBody}
      </div>
    );
  };

  return (
    <aside
      aria-label="Live fleet overview"
      style={{ width: computedWidth }}
      className="apple-glass modal-card-in fixed top-[68px] left-3 sm:left-4 max-h-[calc(100vh-128px)] z-20 flex flex-col overflow-hidden rounded-[20px]"
    >
      {/* Header */}
      <button
        type="button"
        onClick={() => setCollapsed((prev) => !prev)}
        aria-expanded={!collapsed}
        className="flex w-full shrink-0 items-center justify-between gap-2 border-b border-black/[0.07] dark:border-white/[0.09] px-3 py-2 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.04] cursor-pointer"
      >
        <div className="flex items-baseline gap-1.5 min-w-0">
          <span className="text-[11.5px] font-bold italic tracking-tight text-[var(--ink)] whitespace-nowrap">
            Fleet
          </span>
          <span className="font-mono text-[10px] tabular-nums text-[var(--ink-muted)] truncate">
            {inUseItems.length > 0
              ? `${inUseItems.length} in use · ${items.length}`
              : `${items.length}`}
          </span>
        </div>
        {collapsed ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />
        ) : (
          <ChevronUp className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />
        )}
      </button>

      {/* Scrollable Fleet List */}
      {!collapsed && (
        <div className="flex-1 overflow-y-auto overscroll-contain divide-y divide-black/[0.05] dark:divide-white/[0.07]">
          {inUseItems.length > 0 && (
            <section aria-label="In-use aircraft">
              <div className="sticky top-0 z-10 bg-[var(--glass-bg)]/95 px-3 py-1 font-mono text-[9.5px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 border-b border-black/[0.05] dark:border-white/[0.07]">
                In Use ({inUseItems.length})
              </div>
              <div className="divide-y divide-black/[0.05] dark:divide-white/[0.07]">
                {inUseItems.map(renderAircraftRow)}
              </div>
            </section>
          )}

          {groundItems.length > 0 && (
            <section aria-label="Available aircraft">
              {inUseItems.length > 0 && (
                <div className="sticky top-0 z-10 bg-[var(--glass-bg)]/95 px-3 py-1 font-mono text-[9.5px] font-bold uppercase tracking-wider text-[var(--ink-muted)] border-b border-black/[0.05] dark:border-white/[0.07]">
                  On Ground ({groundItems.length})
                </div>
              )}
              <div className="divide-y divide-black/[0.05] dark:divide-white/[0.07]">
                {groundItems.map(renderAircraftRow)}
              </div>
            </section>
          )}
        </div>
      )}
    </aside>
  );
}
