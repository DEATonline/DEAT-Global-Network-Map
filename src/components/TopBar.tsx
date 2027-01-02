import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  ChevronDown,
  Filter,
  GitBranch,
  Lock,
  LogOut,
  PenTool,
  Plane,
  Search,
  Table2,
  X,
} from 'lucide-react';
import { AdminWorkspace, Airport, FilterState, SyncState } from '../types/network';
import { formatCityName } from '../utils/networkUtils';

interface TopBarProps {
  airports: Airport[];
  hubs: Airport[];
  routeTypes: string[];
  aircraftTypes: string[];
  activeAirportCount: number;
  totalAirportCount: number;
  routeCount: number;
  sandboxMode: boolean;
  sandboxRouteCount: number;
  workspace: AdminWorkspace;
  stagingExists: boolean;
  stagingRevision: number | null;
  isAdminUnlocked: boolean;
  firebaseReady: boolean;
  adminEmail: string | null;
  syncState: SyncState;
  syncText: string;
  filters: FilterState;
  onChangeFilter: (patch: Partial<FilterState>) => void;
  onResetFilters: () => void;
  onJumpToAirport: (airport: Airport) => void;
  onChangeWorkspace: (ws: AdminWorkspace) => void;
  onToggleSandbox: () => void;
  onOpenNetworkEditor: () => void;
  onOpenAircraftEditor: () => void;
  onOpenAirlineStands: () => void;
  onOpenAdminLogin: () => void;
  onSignOutAdmin: () => void;
  onBrandWidthChange?: (width: number) => void;
}

export function TopBar({
  airports,
  hubs,
  routeTypes,
  aircraftTypes,
  activeAirportCount,
  totalAirportCount,
  routeCount,
  sandboxMode,
  sandboxRouteCount,
  workspace,
  stagingExists,
  stagingRevision,
  isAdminUnlocked,
  firebaseReady,
  adminEmail,
  syncState,
  syncText,
  filters,
  onChangeFilter,
  onResetFilters,
  onJumpToAirport,
  onChangeWorkspace,
  onToggleSandbox,
  onOpenNetworkEditor,
  onOpenAircraftEditor,
  onOpenAirlineStands,
  onOpenAdminLogin,
  onSignOutAdmin,
  onBrandWidthChange,
}: TopBarProps) {
  const [fleetOpen, setFleetOpen] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchHighlightIdx, setSearchHighlightIdx] = useState(0);

  const brandIslandRef = useRef<HTMLDivElement | null>(null);
  const fleetWrapRef = useRef<HTMLDivElement | null>(null);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!onBrandWidthChange) return;
    const el = brandIslandRef.current;
    if (!el) return;

    const report = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0) onBrandWidthChange(Math.round(rect.width));
    };
    report();

    const observer = new ResizeObserver(report);
    observer.observe(el);
    window.addEventListener('resize', report);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', report);
    };
  }, [onBrandWidthChange]);

  // Close popovers on outside click
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (fleetWrapRef.current && !fleetWrapRef.current.contains(target)) {
        setFleetOpen(false);
      }
      if (searchWrapRef.current && !searchWrapRef.current.contains(target)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return airports
      .filter((a) => a.active !== false)
      .filter(
        (a) =>
          a.icao.toLowerCase().includes(q) ||
          formatCityName(a.city).toLowerCase().includes(q) ||
          a.continent.toLowerCase().includes(q),
      )
      .sort((a, b) => {
        const aExact = a.icao.toLowerCase().startsWith(q) ? 0 : 1;
        const bExact = b.icao.toLowerCase().startsWith(q) ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;
        return formatCityName(a.city).localeCompare(formatCityName(b.city));
      })
      .slice(0, 8);
  }, [airports, searchQuery]);

  const activeFilterCount =
    (filters.type !== 'ALL' ? 1 : 0) +
    (filters.aircraftTypes.size > 0 ? 1 : 0);

  const fleetLabel =
    filters.aircraftTypes.size === 0
      ? 'Fleet: All'
      : filters.aircraftTypes.size === 1
        ? `Fleet: ${[...filters.aircraftTypes][0]}`
        : `Fleet (${filters.aircraftTypes.size})`;

  const toggleAircraft = (ac: string) => {
    const next = new Set(filters.aircraftTypes);
    if (next.has(ac)) next.delete(ac);
    else next.add(ac);
    onChangeFilter({ aircraftTypes: next });
  };

  const handleSelectSearchResult = (airport: Airport) => {
    onJumpToAirport(airport);
    setSearchQuery('');
    setSearchOpen(false);
    setMobileDrawerOpen(false);
  };

  const syncColorClass =
    syncState === 'synced'
      ? 'text-[var(--ok)]'
      : syncState === 'saving'
        ? 'text-[var(--warn)]'
        : syncState === 'local'
          ? 'text-amber-600 dark:text-amber-400'
          : syncState === 'preview'
            ? 'text-[var(--ink-muted)]'
            : 'text-[var(--err)]';

  const syncDotClass =
    syncState === 'synced'
      ? 'bg-[var(--ok)]'
      : syncState === 'saving'
        ? 'bg-[var(--warn)]'
        : syncState === 'local'
          ? 'bg-amber-500'
          : syncState === 'preview'
            ? 'bg-[var(--ink-muted)]'
            : 'bg-[var(--err)]';

  const isStaging = isAdminUnlocked && workspace === 'staging';

  return (
    <>
      <header className="fixed top-3 inset-x-3 sm:inset-x-4 z-30 pointer-events-none flex items-center justify-between gap-2.5">
        {/* Left Floating Brand & Network Summary Island */}
        <div
          ref={brandIslandRef}
          className={`apple-glass pointer-events-auto flex h-11 items-center overflow-hidden rounded-2xl transition-colors min-w-0 shrink-0 ${
            isStaging
              ? '!border-violet-600/85'
              : sandboxMode
                ? '!border-amber-500/90'
                : ''
          }`}
        >
          <div
            className={`flex h-full items-center gap-1.5 pl-3 pr-3.5 text-white shrink-0 transition-colors ${
              isStaging ? 'bg-violet-600' : 'bg-[#EE1C25]'
            }`}
          >
            <img
              src="./assets/aistudio/deatlogo_5deb94bb.svg"
              alt="DEAT logo"
              className="h-6 w-6 shrink-0 object-contain brightness-0 invert"
            />
            <span className="font-extrabold italic tracking-[0.01em] text-[17px] leading-none text-white whitespace-nowrap pr-0.5">
              DEAT
            </span>
          </div>

          <div className="hidden md:flex flex-col min-w-0 px-3.5">
            <span className="text-[11.5px] font-bold italic tracking-tight text-[var(--ink)] leading-tight whitespace-nowrap">
              {isStaging
                ? sandboxMode
                  ? 'Staging · Edit Mode'
                  : `Staging Overhaul${stagingRevision ? ` · rev #${stagingRevision}` : ''}`
                : sandboxMode
                  ? 'Edit Mode · Local Only'
                  : 'Global Network'}
            </span>
            <span className="font-mono text-[10px] tabular-nums text-[var(--ink-muted)] leading-tight mt-0.5 whitespace-nowrap">
              {sandboxMode
                ? `${activeAirportCount} ${activeAirportCount === 1 ? 'airport' : 'airports'} · ${sandboxRouteCount} ${isStaging ? 'staging' : 'local'} routes`
                : `${activeAirportCount} ${activeAirportCount === 1 ? 'airport' : 'airports'} · ${routeCount} ${routeCount === 1 ? 'route' : 'routes'}`}
            </span>
          </div>

          {(isAdminUnlocked || syncState === 'saving' || syncState === 'error' || syncState === 'preview') && (
            <div
              className="hidden sm:flex items-center gap-1.5 md:border-l md:border-black/[0.08] dark:md:border-white/[0.1] px-2.5 md:pr-3.5 font-mono text-[10px] font-medium whitespace-nowrap"
              title="Database connection status"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                  isStaging ? 'bg-violet-500' : syncDotClass
                }`}
              />
              <span className={isStaging ? 'text-violet-700 dark:text-violet-400 font-semibold' : syncColorClass}>
                {syncText}
              </span>
            </div>
          )}
        </div>

        {/* Right Floating Search, Filter & Controls Bar */}
        <div
          className={`apple-glass pointer-events-auto flex h-11 items-center gap-1.5 rounded-2xl px-1.5 transition-colors min-w-0 ${
            isStaging
              ? '!border-violet-600/75'
              : sandboxMode
                ? '!border-amber-500/75'
                : ''
          }`}
        >
          {/* Quick Airport Search */}
          <div ref={searchWrapRef} className="relative w-32 sm:w-44 xl:w-52">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--ink-muted)]"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchOpen(true);
                setSearchHighlightIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearchOpen(false);
                  searchInputRef.current?.blur();
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSearchHighlightIdx((prev) =>
                    searchResults.length ? (prev + 1) % searchResults.length : 0,
                  );
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSearchHighlightIdx((prev) =>
                    searchResults.length
                      ? (prev - 1 + searchResults.length) % searchResults.length
                      : 0,
                  );
                } else if (e.key === 'Enter' && searchResults[searchHighlightIdx]) {
                  e.preventDefault();
                  handleSelectSearchResult(searchResults[searchHighlightIdx]);
                }
              }}
              placeholder="Search airport..."
              aria-label="Search airport by city or ICAO code"
              className="h-8 w-full rounded-xl border border-transparent bg-black/[0.045] dark:bg-white/[0.07] pl-8 pr-7 text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)] transition-all focus:border-[#EE1C25]/55 focus:bg-[var(--surface)] focus:outline-none focus:shadow-[0_0_0_3px_rgba(238,28,37,0.12)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  searchInputRef.current?.focus();
                }}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-[var(--ink-muted)] hover:bg-black/[0.06] dark:hover:bg-white/[0.1] hover:text-[var(--ink)] transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}

            {searchOpen && searchQuery.trim().length > 0 && (
              <div
                role="listbox"
                className="apple-glass modal-card-in absolute right-0 top-full mt-2.5 w-64 max-h-72 overflow-y-auto rounded-2xl p-1.5 z-50"
              >
                {searchResults.length === 0 ? (
                  <div className="px-3 py-2 text-xs text-[var(--ink-muted)]">
                    No matching active airport
                  </div>
                ) : (
                  searchResults.map((ap, idx) => (
                    <button
                      key={ap.icao}
                      type="button"
                      role="option"
                      aria-selected={idx === searchHighlightIdx}
                      onMouseEnter={() => setSearchHighlightIdx(idx)}
                      onClick={() => handleSelectSearchResult(ap)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs transition-colors ${
                        idx === searchHighlightIdx
                          ? 'bg-black/[0.055] dark:bg-white/[0.09] text-[var(--ink)]'
                          : 'text-[var(--ink-secondary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      <span className="truncate font-medium">
                        {formatCityName(ap.city)}
                        {ap.isHub && (
                          <span className="ml-1.5 font-mono text-[10px] font-semibold text-[#EE1C25]">
                            Hub
                          </span>
                        )}
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-[var(--ink-muted)] shrink-0">
                        {ap.icao}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Desktop Inline Filters (>= lg) */}
          <div className="hidden lg:flex items-center rounded-xl border border-black/[0.07] dark:border-white/[0.09] bg-black/[0.035] dark:bg-white/[0.06] h-8">
            <select
              value={filters.type}
              onChange={(e) => onChangeFilter({ type: e.target.value })}
              aria-label="Filter by route type"
              className="h-full rounded-l-xl border-r border-black/[0.07] dark:border-white/[0.09] bg-transparent px-2.5 font-mono text-[11px] font-medium text-[var(--ink)] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors cursor-pointer outline-none"
            >
              <option value="ALL" className="bg-[var(--surface)] text-[var(--ink)]">
                Type: All
              </option>
              {routeTypes.map((t) => (
                <option
                  key={t}
                  value={t}
                  className="bg-[var(--surface)] text-[var(--ink)]"
                >
                  {t}
                </option>
              ))}
            </select>

            <div ref={fleetWrapRef} className="relative h-full">
              <button
                type="button"
                onClick={() => setFleetOpen((o) => !o)}
                aria-expanded={fleetOpen}
                className="flex h-full items-center gap-1.5 rounded-r-xl px-2.5 font-mono text-[11px] font-medium text-[var(--ink)] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap"
              >
                <span>{fleetLabel}</span>
                <ChevronDown
                  className={`h-3 w-3 text-[var(--ink-muted)] transition-transform duration-150 ${
                    fleetOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {fleetOpen && (
                <div
                  role="group"
                  aria-label="Toggle aircraft types"
                  className="apple-glass modal-card-in absolute right-0 top-full mt-2.5 min-w-[224px] max-h-64 overflow-y-auto rounded-2xl p-2 z-50"
                >
                  <div className="flex items-center justify-between border-b border-black/[0.07] dark:border-white/[0.09] pb-1.5 mb-1.5 px-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onChangeFilter({ aircraftTypes: new Set(aircraftTypes) })
                      }
                      className="font-mono text-[10.5px] font-semibold text-[#EE1C25] hover:underline"
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeFilter({ aircraftTypes: new Set() })}
                      className="font-mono text-[10.5px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]"
                    >
                      Clear
                    </button>
                  </div>
                  {aircraftTypes.length === 0 ? (
                    <div className="px-2 py-1.5 text-xs text-[var(--ink-muted)]">
                      No aircraft defined
                    </div>
                  ) : (
                    aircraftTypes.map((ac) => (
                      <label
                        key={ac}
                        className="flex items-center gap-2 rounded-lg px-2 py-1.5 font-mono text-[11px] text-[var(--ink)] hover:bg-black/[0.045] dark:hover:bg-white/[0.07] transition-colors cursor-pointer select-none"
                      >
                        <input
                          type="checkbox"
                          checked={filters.aircraftTypes.has(ac)}
                          onChange={() => toggleAircraft(ac)}
                          className="accent-[#EE1C25] cursor-pointer"
                        />
                        <span>{ac}</span>
                      </label>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>

          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={onResetFilters}
              className="hidden lg:inline-flex h-8 items-center rounded-xl px-2 font-mono text-[11px] font-medium text-[var(--ink-muted)] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] hover:text-[#EE1C25] transition-colors whitespace-nowrap"
              title="Clear all active map filters"
            >
              Reset ({activeFilterCount})
            </button>
          )}

          {/* Mobile/Tablet Filter Drawer Button (< lg) */}
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(true)}
            aria-label="Open map filters"
            className="lg:hidden inline-flex h-8 items-center gap-1.5 rounded-xl border border-black/[0.07] dark:border-white/[0.09] bg-black/[0.035] dark:bg-white/[0.06] px-2.5 font-mono text-[11px] font-medium text-[var(--ink)] hover:bg-black/[0.06] dark:hover:bg-white/[0.1] transition-colors whitespace-nowrap shrink-0"
          >
            <Filter className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Filters</span>
            {activeFilterCount > 0 && (
              <span className="font-mono text-[10.5px] font-bold text-[#EE1C25]">
                ({activeFilterCount})
              </span>
            )}
          </button>

          {/* Admin-Only Workspace Switcher, Edit Mode & Network Editor */}
          {isAdminUnlocked && (
            <>
              <div
                role="group"
                aria-label="Admin workspace switcher"
                className="hidden sm:flex h-8 items-center rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.04] dark:bg-white/[0.06] p-0.5 shrink-0"
              >
                <button
                  type="button"
                  onClick={() => onChangeWorkspace('live')}
                  aria-pressed={workspace === 'live'}
                  title="View and manage the public Live network"
                  className={`inline-flex h-7 items-center rounded-[9px] px-2.5 font-mono text-[10.5px] font-semibold transition-all whitespace-nowrap ${
                    workspace === 'live'
                      ? 'bg-[var(--surface)] text-[var(--ink)] shadow-sm'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  Live
                </button>
                <button
                  type="button"
                  onClick={() => onChangeWorkspace('staging')}
                  aria-pressed={workspace === 'staging'}
                  title="Switch to the shared Staging Overhaul workspace (never affects live pilots)"
                  className={`inline-flex h-7 items-center gap-1.5 rounded-[9px] px-2.5 font-mono text-[10.5px] font-semibold transition-all whitespace-nowrap ${
                    workspace === 'staging'
                      ? 'bg-violet-600 text-white shadow-[0_3px_10px_-3px_rgba(124,58,237,0.55)]'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  <GitBranch className="h-3 w-3 shrink-0" />
                  <span>Staging</span>
                  {stagingExists && workspace !== 'staging' && (
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-violet-500 shrink-0"
                      title="Active staging overhaul in progress"
                    />
                  )}
                </button>
              </div>

              <button
                type="button"
                onClick={onToggleSandbox}
                aria-pressed={sandboxMode}
                title={
                  isStaging
                    ? 'Open Staging Edit Mode (saves to shared Staging)'
                    : 'Open Edit Mode workspace (Admin only)'
                }
                className={`inline-flex h-8 items-center gap-1.5 rounded-xl px-3 font-mono text-[11px] font-semibold transition-all active:scale-[0.98] whitespace-nowrap shrink-0 ${
                  isStaging
                    ? sandboxMode
                      ? 'bg-violet-700 text-white shadow-[0_4px_12px_-3px_rgba(109,40,217,0.55)] hover:bg-violet-800'
                      : 'bg-violet-600 text-white shadow-[0_4px_12px_-3px_rgba(124,58,237,0.45)] hover:bg-violet-700'
                    : sandboxMode
                      ? 'bg-amber-600 text-white shadow-[0_4px_12px_-3px_rgba(217,119,6,0.45)] hover:bg-amber-700'
                      : 'bg-[#EE1C25] text-white shadow-[0_4px_12px_-3px_rgba(238,28,37,0.45)] hover:bg-[#d8161f]'
                }`}
              >
                <PenTool className="h-3.5 w-3.5" />
                <span>Edit Mode</span>
              </button>
              <button
                type="button"
                onClick={onOpenNetworkEditor}
                title={
                  isStaging
                    ? 'Open Network Editor for Staging Overhaul'
                    : 'Open Network Editor (Admin only)'
                }
                className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.04] dark:bg-white/[0.07] px-2.5 font-mono text-[11px] font-semibold text-[var(--ink)] hover:bg-black/[0.07] dark:hover:bg-white/[0.11] transition-colors whitespace-nowrap shrink-0"
              >
                <Table2 className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Network Editor</span>
              </button>
              <button
                type="button"
                onClick={onOpenAircraftEditor}
                title="Open Aircraft Editor (Admin only)"
                className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.04] dark:bg-white/[0.07] px-2.5 font-mono text-[11px] font-semibold text-[var(--ink)] hover:bg-black/[0.07] dark:hover:bg-white/[0.11] transition-colors whitespace-nowrap shrink-0"
              >
                <Plane className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Aircraft Editor</span>
              </button>
              <button
                type="button"
                onClick={onOpenAirlineStands}
                title="Open Airline Stands lookup (Admin only)"
                className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.04] dark:bg-white/[0.07] px-2.5 font-mono text-[11px] font-semibold text-[var(--ink)] hover:bg-black/[0.07] dark:hover:bg-white/[0.11] transition-colors whitespace-nowrap shrink-0"
              >
                <Building2 className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Airline Stands</span>
              </button>
            </>
          )}

          {/* Admin Login / Sign Out */}
          {!isAdminUnlocked ? (
            <button
              type="button"
              onClick={onOpenAdminLogin}
              title="Admin Login"
              aria-label="Admin Login"
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-[var(--ink-muted)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] hover:text-[var(--ink)] transition-colors shrink-0"
            >
              <Lock className="h-3.5 w-3.5 opacity-80" />
            </button>
          ) : (
            firebaseReady &&
            adminEmail && (
              <button
                type="button"
                onClick={onSignOutAdmin}
                title={`Signed in as ${adminEmail} — Click to sign out`}
                className="hidden sm:inline-flex h-8 items-center gap-1.5 rounded-xl border border-black/[0.07] dark:border-white/[0.09] bg-black/[0.03] dark:bg-white/[0.05] px-2.5 font-mono text-[11px] font-medium text-[var(--ink-secondary)] hover:bg-black/[0.06] dark:hover:bg-white/[0.1] hover:text-[var(--ink)] transition-colors whitespace-nowrap shrink-0"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Sign Out</span>
              </button>
            )
          )}
        </div>
      </header>

      {/* Mobile / Tablet Slide-Over Filter Drawer */}
      {mobileDrawerOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex justify-end bg-black/45 backdrop-blur-[6px]"
          onClick={() => setMobileDrawerOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Map filters"
            onClick={(e) => e.stopPropagation()}
            className="apple-glass flex h-full w-full max-w-xs flex-col rounded-l-[22px] overflow-hidden"
          >
            <div className="flex items-center justify-between border-b border-black/[0.07] dark:border-white/[0.09] px-5 py-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#EE1C25] p-1.5 shadow-[0_6px_14px_-4px_rgba(238,28,37,0.45)]">
                  <img
                    src="./assets/aistudio/deatlogo_5deb94bb.svg"
                    alt="DEAT logo"
                    className="h-full w-full object-contain brightness-0 invert"
                  />
                </span>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold tracking-tight text-[var(--ink)]">Network Filters</h2>
                  <p className="font-mono text-[10.5px] tabular-nums text-[var(--ink-muted)] mt-0.5">
                    {activeAirportCount} {activeAirportCount === 1 ? 'airport' : 'airports'} ·{' '}
                    {routeCount} {routeCount === 1 ? 'route' : 'routes'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                aria-label="Close filters"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/[0.06] dark:bg-white/[0.1] text-[var(--ink)] hover:bg-black/[0.1] dark:hover:bg-white/[0.16] transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="mobile-filter-type"
                  className="block font-mono text-[10.5px] font-semibold text-[var(--ink-muted)]"
                >
                  Route Type
                </label>
                <select
                  id="mobile-filter-type"
                  value={filters.type}
                  onChange={(e) => onChangeFilter({ type: e.target.value })}
                  className="h-10 w-full rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.04] dark:bg-white/[0.06] px-3 font-mono text-xs text-[var(--ink)] outline-none focus:border-[#EE1C25]/55"
                >
                  <option value="ALL" className="bg-[var(--surface)] text-[var(--ink)]">
                    All Route Types
                  </option>
                  {routeTypes.map((t) => (
                    <option key={t} value={t} className="bg-[var(--surface)] text-[var(--ink)]">
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10.5px] font-semibold text-[var(--ink-muted)]">
                    Aircraft Fleet
                  </span>
                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        onChangeFilter({ aircraftTypes: new Set(aircraftTypes) })
                      }
                      className="font-mono text-[10.5px] font-semibold text-[#EE1C25]"
                    >
                      All
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeFilter({ aircraftTypes: new Set() })}
                      className="font-mono text-[10.5px] text-[var(--ink-muted)] hover:text-[var(--ink)]"
                    >
                      Clear
                    </button>
                  </div>
                </div>
                <div className="max-h-48 overflow-y-auto rounded-2xl border border-black/[0.07] dark:border-white/[0.09] bg-black/[0.025] dark:bg-white/[0.04] divide-y divide-black/[0.06] dark:divide-white/[0.08]">
                  {aircraftTypes.length === 0 ? (
                    <div className="p-3 text-xs text-[var(--ink-muted)]">
                      No aircraft defined
                    </div>
                  ) : (
                    aircraftTypes.map((ac) => (
                      <label
                        key={ac}
                        className="flex items-center gap-2.5 px-3 py-2.5 font-mono text-xs text-[var(--ink)] hover:bg-black/[0.03] dark:hover:bg-white/[0.05] cursor-pointer transition-colors"
                      >
                        <input
                          type="checkbox"
                          checked={filters.aircraftTypes.has(ac)}
                          onChange={() => toggleAircraft(ac)}
                          className="accent-[#EE1C25]"
                        />
                        <span>{ac}</span>
                      </label>
                    ))
                  )}
                </div>
              </div>

              <div className="pt-3 border-t border-black/[0.07] dark:border-white/[0.09] space-y-2">
                {isAdminUnlocked ? (
                  <>
                    <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.03] dark:bg-white/[0.05] p-1">
                      <button
                        type="button"
                        onClick={() => {
                          onChangeWorkspace('live');
                          setMobileDrawerOpen(false);
                        }}
                        className={`h-8 rounded-lg font-mono text-xs font-semibold transition-colors ${
                          workspace === 'live'
                            ? 'bg-[var(--surface)] text-[var(--ink)] shadow-sm'
                            : 'text-[var(--ink-muted)]'
                        }`}
                      >
                        Live Network
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onChangeWorkspace('staging');
                          setMobileDrawerOpen(false);
                        }}
                        className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg font-mono text-xs font-semibold transition-colors ${
                          workspace === 'staging'
                            ? 'bg-violet-600 text-white'
                            : 'text-[var(--ink-muted)]'
                        }`}
                      >
                        <GitBranch className="h-3.5 w-3.5" />
                        <span>Staging</span>
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onToggleSandbox();
                        setMobileDrawerOpen(false);
                      }}
                      className={`flex h-10 w-full items-center justify-center gap-2 rounded-xl font-mono text-xs font-semibold transition-colors ${
                        isStaging
                          ? 'bg-violet-600 text-white hover:bg-violet-700'
                          : sandboxMode
                            ? 'bg-amber-600 text-white hover:bg-amber-700'
                            : 'bg-[#EE1C25] text-white hover:bg-[#d8161f]'
                      }`}
                    >
                      <PenTool className="h-4 w-4" />
                      <span>{sandboxMode ? 'Exit Edit Mode' : 'Enter Edit Mode'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onOpenNetworkEditor();
                        setMobileDrawerOpen(false);
                      }}
                      className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.04] dark:bg-white/[0.06] font-mono text-xs font-semibold text-[var(--ink)] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] transition-colors"
                    >
                      <Table2 className="h-4 w-4" />
                      <span>Network Editor</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onOpenAircraftEditor();
                        setMobileDrawerOpen(false);
                      }}
                      className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.04] dark:bg-white/[0.06] font-mono text-xs font-semibold text-[var(--ink)] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] transition-colors"
                    >
                      <Plane className="h-4 w-4" />
                      <span>Aircraft Editor</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onOpenAirlineStands();
                        setMobileDrawerOpen(false);
                      }}
                      className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.04] dark:bg-white/[0.06] font-mono text-xs font-semibold text-[var(--ink)] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] transition-colors"
                    >
                      <Building2 className="h-4 w-4" />
                      <span>Airline Stands</span>
                    </button>
                    {firebaseReady && adminEmail && (
                      <button
                        type="button"
                        onClick={() => {
                          onSignOutAdmin();
                          setMobileDrawerOpen(false);
                        }}
                        className="flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-black/[0.07] dark:border-white/[0.09] bg-transparent font-mono text-xs text-[var(--ink-secondary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Sign Out ({adminEmail})</span>
                      </button>
                    )}
                  </>
                ) : (
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={() => {
                        setMobileDrawerOpen(false);
                        onOpenAdminLogin();
                      }}
                      title="Admin Login"
                      aria-label="Admin Login"
                      className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.03] dark:bg-white/[0.05] text-[var(--ink-muted)] hover:bg-black/[0.06] dark:hover:bg-white/[0.1] hover:text-[var(--ink)] transition-colors"
                    >
                      <Lock className="h-3.5 w-3.5 opacity-80" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-black/[0.07] dark:border-white/[0.09] bg-black/[0.025] dark:bg-white/[0.04] px-5 py-3.5">
              <button
                type="button"
                onClick={onResetFilters}
                disabled={activeFilterCount === 0}
                className="font-mono text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] disabled:opacity-40 transition-colors"
              >
                Reset filters
              </button>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                className="rounded-xl bg-[#EE1C25] px-4 py-2 font-mono text-xs font-semibold text-white shadow-[0_6px_14px_-4px_rgba(238,28,37,0.45)] hover:bg-[#d8161f] transition-colors"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
