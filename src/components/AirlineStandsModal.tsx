import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Clock,
  Link2,
  Loader2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import {
  Airport,
  AirportStandsSummary,
  DeatStand,
  SavedAirlineEntry,
  StandSize,
} from '../types/network';
import { formatCityName } from '../utils/networkUtils';
import {
  connectPilopsViaLoader,
  fetchDeatStandsFromLoader,
  hasDeatLoaderConnectCapability,
  isOnDeatLoaderOrigin,
  onDeatLoaderStateChange,
  parseStandExpiryMs,
  pingDeatLoader,
} from '../services/deatLoaderService';
import {
  ExternalAirportInfo,
  formatExternalAirportLabel,
  formatExternalAirportTooltip,
  getCachedAirportInfos,
  resolveExternalAirportInfos,
} from '../services/airportDirectoryService';
import {
  formatStandExpiryDisplay,
  formatStandExpiryValue,
  getExpiringStands,
  sortStandsBySizeAndExpiry,
  STAND_SIZE_META,
} from '../utils/standUtils';

interface LoadedAirlineStands {
  companyId?: string;
  companyName?: string;
  companyIcao?: string;
  fetchedAt: number;
  stands: DeatStand[];
  byAirport: Record<string, AirportStandsSummary>;
}

type AirportSortKey = 'icao' | 'city' | 'small' | 'medium' | 'large' | 'total' | 'nextExpiry';
type StandSortKey = 'name' | 'icao' | 'size' | 'status' | 'ownership' | 'expiresAt';

interface AirlineStandsModalProps {
  open: boolean;
  firebaseReady: boolean;
  airports: Airport[];
  savedAirlines: SavedAirlineEntry[];
  savedAirlinesPermissionError: boolean;
  onRetrySavedAirlinesSync?: () => void;
  onSaveAirline: (entry: Omit<SavedAirlineEntry, 'addedByEmail'>) => Promise<void>;
  onRemoveSavedAirline: (companyId: string) => Promise<void>;
  onClose: () => void;
  onNotify: (tone: 'info' | 'success' | 'warning' | 'error', text: string) => void;
}

export function AirlineStandsModal({
  open,
  firebaseReady,
  airports,
  savedAirlines,
  savedAirlinesPermissionError,
  onRetrySavedAirlinesSync,
  onSaveAirline,
  onRemoveSavedAirline,
  onClose,
  onNotify,
}: AirlineStandsModalProps) {
  const [companyIdInput, setCompanyIdInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [loaderError, setLoaderError] = useState<string | null>(null);
  const [loaderSupported, setLoaderSupported] = useState<boolean | null>(null);
  const [loaderCanConnect, setLoaderCanConnect] = useState(false);
  const [loaderConnected, setLoaderConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [loaded, setLoaded] = useState<LoadedAirlineStands | null>(null);
  const [externalAirports, setExternalAirports] = useState<Record<string, ExternalAirportInfo>>({});
  const [resolvingAirports, setResolvingAirports] = useState(false);

  // View & filter controls
  const [viewMode, setViewMode] = useState<'airports' | 'stands'>('airports');
  const [searchQuery, setSearchQuery] = useState('');
  const [sizeFilter, setSizeFilter] = useState<'ALL' | StandSize>('ALL');
  const [airportSortKey, setAirportSortKey] = useState<AirportSortKey>('nextExpiry');
  const [airportSortDir, setAirportSortDir] = useState<'asc' | 'desc'>('asc');
  const [standSortKey, setStandSortKey] = useState<StandSortKey>('expiresAt');
  const [standSortDir, setStandSortDir] = useState<'asc' | 'desc'>('asc');

  // Floating expiry hover window for By Airport view
  const [standsPopover, setStandsPopover] = useState<{
    icao: string;
    label: string;
    highlightSize: StandSize | null;
    anchorRect: { top: number; bottom: number; left: number; right: number };
  } | null>(null);
  const popoverCloseTimerRef = useRef<number | null>(null);
  const activeRequestSeqRef = useRef(0);

  const airportByIcao = useMemo(
    () => new Map(airports.map((a) => [a.icao.toUpperCase(), a])),
    [airports],
  );

  // Lazily resolve airport names for any ICAOs not present in the DEAT network database
  useEffect(() => {
    if (!loaded) return;
    const unknownIcaos = Object.keys(loaded.byAirport).filter(
      (icao) => !airportByIcao.has(icao.toUpperCase()),
    );
    if (unknownIcaos.length === 0) return;

    const cached = getCachedAirportInfos(unknownIcaos);
    if (Object.keys(cached).length > 0) {
      setExternalAirports((prev) => ({ ...prev, ...cached }));
    }

    const stillMissing = unknownIcaos.filter((icao) => !cached[icao.toUpperCase()]);
    if (stillMissing.length === 0) return;

    let cancelled = false;
    setResolvingAirports(true);
    resolveExternalAirportInfos(stillMissing)
      .then((resolved) => {
        if (cancelled || Object.keys(resolved).length === 0) return;
        setExternalAirports((prev) => ({ ...prev, ...resolved }));
      })
      .finally(() => {
        if (!cancelled) setResolvingAirports(false);
      });

    return () => {
      cancelled = true;
    };
  }, [loaded, airportByIcao]);

  const getAirportDisplay = (icao: string): {
    label: string;
    tooltip: string;
    inNetwork: boolean;
  } => {
    const upper = icao.toUpperCase();
    const netAp = airportByIcao.get(upper);
    if (netAp) {
      const city = formatCityName(netAp.city);
      return {
        label: city,
        tooltip: `${city} (${upper}) · In DEAT network`,
        inNetwork: true,
      };
    }
    const ext = externalAirports[upper];
    if (ext) {
      return {
        label: formatExternalAirportLabel(ext),
        tooltip: formatExternalAirportTooltip(ext),
        inNetwork: false,
      };
    }
    return {
      label: '',
      tooltip: resolvingAirports ? 'Looking up airport name...' : upper,
      inNetwork: false,
    };
  };

  const runFetch = async (opts: {
    companyId?: string;
    force?: boolean;
    silentIfMissing?: boolean;
  }) => {
    const seq = ++activeRequestSeqRef.current;
    const requestedId = opts.companyId?.trim() || undefined;
    setLoading(true);
    setLoaderError(null);
    setStandsPopover(null);

    try {
      const res = await fetchDeatStandsFromLoader({
        companyId: requestedId,
        force: Boolean(opts.force),
        timeoutMs: 6000,
      });
      if (seq !== activeRequestSeqRef.current) return;

      if (res.wrongOrigin) {
        setLoaderSupported(false);
        setLoaderError(
          'Admin DEAT Loader only bridges Pilops on https://deatonline.github.io.',
        );
        return;
      }

      setLoaderSupported(res.supported);
      setLoaderCanConnect(hasDeatLoaderConnectCapability());
      if (res.installed) {
        setLoaderConnected(res.connected);
      }

      if (!res.supported) {
        if (!opts.silentIfMissing) {
          setLoaderError(
            'Admin edition of DEAT Loader is required to fetch airline stand data.',
          );
        }
        return;
      }

      if (res.error) {
        setLoaderError(res.error);
        if (!opts.silentIfMissing) {
          onNotify('warning', res.error);
        }
        return;
      }

      if (!res.connected) {
        const msg = hasDeatLoaderConnectCapability()
          ? 'DEAT Loader is installed, but not connected to Pilops. Click "Connect Pilops" to sign in.'
          : 'DEAT Loader is installed, but not connected to Pilops. Sign in via the extension and try again.';
        setLoaderError(msg);
        return;
      }

      const nextLoaded: LoadedAirlineStands = {
        companyId: res.companyId ?? requestedId,
        companyName: res.companyName,
        companyIcao: res.companyIcao,
        fetchedAt: res.fetchedAt ?? Date.now(),
        stands: res.stands,
        byAirport: res.byAirport,
      };
      setLoaded(nextLoaded);

      if (nextLoaded.companyId) {
        await onSaveAirline({
          companyId: nextLoaded.companyId,
          companyName: nextLoaded.companyName,
          companyIcao: nextLoaded.companyIcao,
          lastFetchedAt: nextLoaded.fetchedAt,
        });
      }
    } catch {
      if (seq !== activeRequestSeqRef.current) return;
      const msg = 'Failed to fetch stand data from DEAT Loader.';
      setLoaderError(msg);
      if (!opts.silentIfMissing) onNotify('error', msg);
    } finally {
      if (seq === activeRequestSeqRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (!open) {
      setStandsPopover(null);
      if (popoverCloseTimerRef.current !== null) {
        window.clearTimeout(popoverCloseTimerRef.current);
        popoverCloseTimerRef.current = null;
      }
      return;
    }

    if (!isOnDeatLoaderOrigin()) {
      setLoaderSupported(false);
      setLoaderError(
        'Admin DEAT Loader only bridges Pilops on https://deatonline.github.io.',
      );
      return;
    }

    const probeConnect = async () => {
      const ping = await pingDeatLoader(1500);
      if (ping.installed) {
        setLoaderSupported(ping.supportsStands);
        setLoaderCanConnect(ping.supportsConnect);
        setLoaderConnected(ping.connected);
      }
    };
    probeConnect();

    if (!loaded) {
      runFetch({ silentIfMissing: true });
    }

    const unsubscribe = onDeatLoaderStateChange((state) => {
      const canStands = state.edition === 'admin' || state.capabilities?.stands === true;
      setLoaderSupported(canStands);
      if (state.capabilities && typeof state.capabilities.connect === 'boolean') {
        setLoaderCanConnect(state.capabilities.connect);
      }
      setLoaderConnected(state.connected);
    });

    return () => {
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleConnectPilops = async () => {
    if (connecting) return;
    setConnecting(true);
    setLoaderError(null);
    try {
      const res = await connectPilopsViaLoader({ force: false, focus: false });
      if (res.ok && res.connected) {
        setLoaderConnected(true);
        onNotify(
          'success',
          res.alreadyConnected ? 'Already connected to Pilops.' : 'Connected to Pilops.',
        );
        await runFetch({
          companyId: companyIdInput.trim() || loaded?.companyId || undefined,
          force: true,
        });
      } else if (res.closed) {
        setLoaderError('Pilops tab was closed before signing in.');
      } else if (res.timedOut) {
        setLoaderError(
          'Timed out waiting for Pilops sign-in. You can finish signing in on the open tab.',
        );
      } else if (res.error) {
        setLoaderError(res.error);
      }
    } finally {
      setConnecting(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  useEffect(() => {
    return () => {
      if (popoverCloseTimerRef.current !== null) {
        window.clearTimeout(popoverCloseTimerRef.current);
      }
    };
  }, []);

  const totals = useMemo(() => {
    if (!loaded) return { airports: 0, SMALL: 0, MEDIUM: 0, LARGE: 0, total: 0 };
    const entries = Object.values(loaded.byAirport);
    let SMALL = 0;
    let MEDIUM = 0;
    let LARGE = 0;
    for (const entry of entries) {
      SMALL += entry.counts.SMALL;
      MEDIUM += entry.counts.MEDIUM;
      LARGE += entry.counts.LARGE;
    }
    return {
      airports: entries.length,
      SMALL,
      MEDIUM,
      LARGE,
      total: SMALL + MEDIUM + LARGE,
    };
  }, [loaded]);

  const airportRows = useMemo(() => {
    if (!loaded) return [];
    const q = searchQuery.trim().toLowerCase();
    const list = Object.values(loaded.byAirport)
      .map((summary) => {
        const display = getAirportDisplay(summary.icao);
        const ext = externalAirports[summary.icao.toUpperCase()];
        return {
          ...summary,
          displayLabel: display.label,
          displayTooltip: display.tooltip,
          inNetwork: display.inNetwork,
          country: ext?.country ?? '',
        };
      })
      .filter((row) => {
        if (sizeFilter !== 'ALL' && row.counts[sizeFilter] <= 0) return false;
        if (!q) return true;
        return (
          row.icao.toLowerCase().includes(q) ||
          row.displayLabel.toLowerCase().includes(q) ||
          row.displayTooltip.toLowerCase().includes(q) ||
          row.stands.some((s) => s.name.toLowerCase().includes(q))
        );
      });

    const dir = airportSortDir === 'desc' ? -1 : 1;
    list.sort((a, b) => {
      if (airportSortKey === 'icao') return a.icao.localeCompare(b.icao) * dir;
      if (airportSortKey === 'city') {
        const ac = a.displayLabel || 'zzz';
        const bc = b.displayLabel || 'zzz';
        return ac.localeCompare(bc) * dir || a.icao.localeCompare(b.icao);
      }
      if (airportSortKey === 'small') {
        return (a.counts.SMALL - b.counts.SMALL) * dir || a.icao.localeCompare(b.icao);
      }
      if (airportSortKey === 'medium') {
        return (a.counts.MEDIUM - b.counts.MEDIUM) * dir || a.icao.localeCompare(b.icao);
      }
      if (airportSortKey === 'large') {
        return (a.counts.LARGE - b.counts.LARGE) * dir || a.icao.localeCompare(b.icao);
      }
      if (airportSortKey === 'nextExpiry') {
        const ams = parseStandExpiryMs(a.nextExpiresAt) ?? Number.POSITIVE_INFINITY;
        const bms = parseStandExpiryMs(b.nextExpiresAt) ?? Number.POSITIVE_INFINITY;
        if (ams === bms) return a.icao.localeCompare(b.icao);
        return (ams < bms ? -1 : 1) * dir;
      }
      return (a.counts.total - b.counts.total) * dir || a.icao.localeCompare(b.icao);
    });

    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, airportByIcao, externalAirports, searchQuery, sizeFilter, airportSortKey, airportSortDir]);

  const standRows = useMemo(() => {
    if (!loaded) return [];
    const q = searchQuery.trim().toLowerCase();
    const list = loaded.stands
      .map((stand) => {
        const display = getAirportDisplay(stand.locationIcao);
        return {
          stand,
          displayLabel: display.label,
          displayTooltip: display.tooltip,
          inNetwork: display.inNetwork,
        };
      })
      .filter(({ stand, displayLabel, displayTooltip }) => {
        if (sizeFilter !== 'ALL' && stand.size !== sizeFilter) return false;
        if (!q) return true;
        return (
          stand.name.toLowerCase().includes(q) ||
          stand.locationIcao.toLowerCase().includes(q) ||
          displayLabel.toLowerCase().includes(q) ||
          displayTooltip.toLowerCase().includes(q) ||
          stand.status.toLowerCase().includes(q)
        );
      });

    const dir = standSortDir === 'desc' ? -1 : 1;
    const sizeRank: Record<StandSize, number> = { SMALL: 0, MEDIUM: 1, LARGE: 2 };
    list.sort((a, b) => {
      if (standSortKey === 'name') {
        return a.stand.name.localeCompare(b.stand.name) * dir;
      }
      if (standSortKey === 'icao') {
        return (
          a.stand.locationIcao.localeCompare(b.stand.locationIcao) * dir ||
          a.stand.name.localeCompare(b.stand.name)
        );
      }
      if (standSortKey === 'size') {
        return (
          (sizeRank[a.stand.size] - sizeRank[b.stand.size]) * dir ||
          a.stand.locationIcao.localeCompare(b.stand.locationIcao)
        );
      }
      if (standSortKey === 'status') {
        return a.stand.status.localeCompare(b.stand.status) * dir;
      }
      if (standSortKey === 'ownership') {
        const ao = a.stand.isOwner ? (a.stand.isRented ? 'rented' : 'owner') : a.stand.isRented ? 'rented' : '';
        const bo = b.stand.isOwner ? (b.stand.isRented ? 'rented' : 'owner') : b.stand.isRented ? 'rented' : '';
        return ao.localeCompare(bo) * dir;
      }
      const ams = parseStandExpiryMs(a.stand.expiresAt) ?? Number.POSITIVE_INFINITY;
      const bms = parseStandExpiryMs(b.stand.expiresAt) ?? Number.POSITIVE_INFINITY;
      if (ams === bms) return a.stand.locationIcao.localeCompare(b.stand.locationIcao);
      return (ams < bms ? -1 : 1) * dir;
    });

    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, airportByIcao, externalAirports, searchQuery, sizeFilter, standSortKey, standSortDir]);

  if (!open) return null;

  const cancelClosePopover = () => {
    if (popoverCloseTimerRef.current !== null) {
      window.clearTimeout(popoverCloseTimerRef.current);
      popoverCloseTimerRef.current = null;
    }
  };

  const scheduleClosePopover = () => {
    cancelClosePopover();
    popoverCloseTimerRef.current = window.setTimeout(() => {
      setStandsPopover(null);
      popoverCloseTimerRef.current = null;
    }, 120);
  };

  const openPopover = (
    icao: string,
    label: string,
    highlightSize: StandSize | null,
    el: HTMLElement,
  ) => {
    cancelClosePopover();
    const rect = el.getBoundingClientRect();
    setStandsPopover({
      icao,
      label,
      highlightSize,
      anchorRect: {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
      },
    });
  };

  const toggleAirportSort = (key: AirportSortKey) => {
    if (airportSortKey === key) {
      setAirportSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setAirportSortKey(key);
      setAirportSortDir(key === 'icao' || key === 'city' || key === 'nextExpiry' ? 'asc' : 'desc');
    }
  };

  const toggleStandSort = (key: StandSortKey) => {
    if (standSortKey === key) {
      setStandSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setStandSortKey(key);
      setStandSortDir('asc');
    }
  };

  const handleSubmitFetch = (e: React.FormEvent) => {
    e.preventDefault();
    runFetch({ companyId: companyIdInput.trim() || undefined, force: false });
  };

  const fetchedTimeLabel = loaded
    ? new Date(loaded.fetchedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : null;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/55 backdrop-blur-sm p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="airline-stands-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="modal-card-in flex h-[92vh] max-h-[860px] w-full max-w-[1140px] flex-col overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] shadow-2xl"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface-alt)] px-4 sm:px-5 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#EE1C25] text-white">
              <Building2 className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2
                id="airline-stands-modal-title"
                className="text-sm font-bold tracking-tight text-[var(--ink)] truncate"
              >
                Airline Stands
              </h2>
              <p className="font-mono text-[10.5px] text-[var(--ink-muted)] truncate">
                Admin DEAT Loader · Searched airlines are saved for all admins (60s per-company cache)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Airline Stands"
            className="inline-flex h-8 items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 font-mono text-[11px] font-medium text-[var(--ink)] hover:bg-[var(--surface-alt)]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Close</span>
          </button>
        </div>

        {/* Firestore Rules Permission Banner */}
        {savedAirlinesPermissionError && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/50 bg-amber-500/10 px-4 sm:px-5 py-2 text-xs text-amber-900 dark:text-amber-200 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>
                Firestore Rules need access for{' '}
                <code className="font-mono">savedAirlines/default</code> to share searched airlines
                across all admins. Falling back to local browser storage for now.
              </span>
            </div>
            {onRetrySavedAirlinesSync && (
              <button
                type="button"
                onClick={onRetrySavedAirlinesSync}
                className="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-amber-600/40 bg-amber-500/15 px-2 font-mono text-[10.5px] font-semibold hover:bg-amber-500/25"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                <span>Retry</span>
              </button>
            )}
          </div>
        )}

        {/* Lookup Bar */}
        <div className="border-b border-[var(--border)] bg-[var(--surface)] px-4 sm:px-5 py-3 space-y-2.5 shrink-0">
          <form onSubmit={handleSubmitFetch} className="flex flex-wrap items-end gap-2">
            <div className="flex-1 min-w-[210px] max-w-xs space-y-1">
              <label
                htmlFor="stands-company-id-input"
                className="block font-mono text-[10px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]"
              >
                Company ID (leave empty for DEAT Airlines)
              </label>
              <input
                id="stands-company-id-input"
                type="text"
                value={companyIdInput}
                onChange={(e) => setCompanyIdInput(e.target.value)}
                placeholder="e.g. airline company ID..."
                className="h-9 w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 font-mono text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:border-[#EE1C25]"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="inline-flex h-9 items-center gap-1.5 rounded bg-[#EE1C25] px-3.5 font-mono text-[11px] font-semibold text-white hover:bg-[#cc121a] disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{loading ? 'Fetching...' : 'Fetch Stands'}</span>
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={() => {
                setCompanyIdInput('');
                runFetch({ companyId: undefined, force: false });
              }}
              className="inline-flex h-9 items-center rounded border border-[var(--border-strong)] bg-[var(--surface-alt)] px-3 font-mono text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--border)]/40 disabled:opacity-50 whitespace-nowrap"
            >
              DEAT Airlines
            </button>

            {loaderCanConnect && !loaderConnected && (
              <button
                type="button"
                disabled={connecting}
                onClick={handleConnectPilops}
                className="inline-flex h-9 items-center gap-1.5 rounded border border-emerald-600/45 bg-emerald-500/10 px-3 font-mono text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-55 whitespace-nowrap"
              >
                {connecting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{connecting ? 'Connecting...' : 'Connect Pilops'}</span>
              </button>
            )}

            {loaded && (
              <button
                type="button"
                disabled={loading}
                onClick={() =>
                  runFetch({
                    companyId: companyIdInput.trim() || loaded.companyId,
                    force: true,
                  })
                }
                title="Bypass the 60-second loader cache and re-fetch live data"
                className="inline-flex h-9 items-center gap-1.5 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-3 font-mono text-[11px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--surface-alt)] disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                <span>Force Refresh</span>
              </button>
            )}
          </form>

          {/* Shared Saved Airlines */}
          {savedAirlines.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[10px] font-semibold uppercase text-[var(--ink-muted)] mr-0.5">
                Saved ({savedAirlines.length}):
              </span>
              {savedAirlines.map((entry) => {
                const isActive = loaded?.companyId === entry.companyId;
                const label = entry.companyIcao
                  ? `${entry.companyIcao}${entry.companyName ? ` · ${entry.companyName}` : ''}`
                  : entry.companyName || entry.companyId;
                return (
                  <div
                    key={entry.companyId}
                    className={`inline-flex items-center rounded border text-[10.5px] font-mono transition-colors ${
                      isActive
                        ? 'border-[#EE1C25]/60 bg-red-500/10 text-[var(--ink)]'
                        : 'border-[var(--border)] bg-[var(--surface-alt)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        setCompanyIdInput(entry.companyId);
                        runFetch({ companyId: entry.companyId, force: false });
                      }}
                      title={`Company ID: ${entry.companyId}${entry.addedByEmail ? ` · Added by ${entry.addedByEmail}` : ''}`}
                      className="px-2 py-0.5 hover:text-[var(--ink)] disabled:opacity-50 truncate max-w-[200px]"
                    >
                      {label}
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveSavedAirline(entry.companyId)}
                      aria-label={`Remove ${label} from saved airlines`}
                      title="Remove from shared saved airlines"
                      className="pr-1.5 pl-0.5 py-0.5 text-[var(--ink-muted)] hover:text-[var(--err)]"
                    >
                      <X className="h-2.5 w-2.5" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {loaderError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded border border-amber-500/45 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>{loaderError}</span>
            </div>
          )}
        </div>

        {/* Summary & Controls Strip */}
        {loaded && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface-alt)]/60 px-4 sm:px-5 py-2.5 shrink-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
              <div className="flex items-baseline gap-2 min-w-0">
                <span className="text-xs font-bold text-[var(--ink)] truncate">
                  {loaded.companyName || (loaded.companyId ? `Company ${loaded.companyId}` : 'DEAT Airlines')}
                </span>
                {loaded.companyIcao && (
                  <span className="rounded border border-[var(--border-strong)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--ink-secondary)]">
                    {loaded.companyIcao}
                  </span>
                )}
                {loaded.companyId && (
                  <span className="font-mono text-[10px] text-[var(--ink-muted)] tabular-nums">
                    ID: {loaded.companyId}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2.5 border-l border-[var(--border)] pl-3 font-mono text-[11px] font-bold tabular-nums">
                <span className="text-[var(--ink-secondary)] font-medium">
                  {totals.airports} AP · {totals.total} total
                </span>
                <span className={STAND_SIZE_META.SMALL.countClass} title="Small stands">
                  S: {totals.SMALL}
                </span>
                <span className={STAND_SIZE_META.MEDIUM.countClass} title="Medium stands">
                  M: {totals.MEDIUM}
                </span>
                <span className={STAND_SIZE_META.LARGE.countClass} title="Large stands">
                  L: {totals.LARGE}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3 font-mono text-[10px] text-[var(--ink-muted)] tabular-nums">
              {resolvingAirports && <span>Resolving airport names…</span>}
              {fetchedTimeLabel && (
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  <span>Updated {fetchedTimeLabel}</span>
                </span>
              )}
            </div>
          </div>
        )}

        {/* Filter & View Toggle Toolbar */}
        {loaded && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-4 sm:px-5 py-2 shrink-0">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">
              <div className="relative flex-1 min-w-[180px] max-w-sm">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--ink-muted)]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter by ICAO, airport name, city, or stand..."
                  className="h-8 w-full rounded border border-[var(--border)] bg-[var(--surface-alt)] pl-8 pr-7 text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:border-[#EE1C25] focus:bg-[var(--surface)]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear filter"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <div
                role="group"
                aria-label="Filter by stand size"
                className="inline-flex h-8 items-center rounded border border-[var(--border)] bg-[var(--surface-alt)] p-0.5 font-mono text-[10.5px] font-semibold"
              >
                {(['ALL', 'SMALL', 'MEDIUM', 'LARGE'] as const).map((sz) => {
                  const active = sizeFilter === sz;
                  const label = sz === 'ALL' ? 'All' : STAND_SIZE_META[sz].label;
                  const activeColor =
                    sz === 'SMALL'
                      ? 'text-slate-700 dark:text-slate-200'
                      : sz === 'MEDIUM'
                        ? 'text-orange-600 dark:text-orange-400'
                        : sz === 'LARGE'
                          ? 'text-purple-600 dark:text-purple-400'
                          : 'text-[var(--ink)]';
                  return (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setSizeFilter(sz)}
                      className={`h-7 rounded px-2.5 transition-colors ${
                        active
                          ? `bg-[var(--surface)] shadow-sm ${activeColor}`
                          : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              role="group"
              aria-label="Stands view mode"
              className="inline-flex h-8 items-center rounded border border-[var(--border)] bg-[var(--surface-alt)] p-0.5 font-mono text-[10.5px] font-semibold"
            >
              <button
                type="button"
                onClick={() => {
                  setViewMode('airports');
                  setStandsPopover(null);
                }}
                className={`h-7 rounded px-2.5 transition-colors ${
                  viewMode === 'airports'
                    ? 'bg-[var(--surface)] text-[var(--ink)] shadow-sm'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                }`}
              >
                By Airport ({airportRows.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewMode('stands');
                  setStandsPopover(null);
                }}
                className={`h-7 rounded px-2.5 transition-colors ${
                  viewMode === 'stands'
                    ? 'bg-[var(--surface)] text-[var(--ink)] shadow-sm'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                }`}
              >
                All Stands ({standRows.length})
              </button>
            </div>
          </div>
        )}

        {/* Main Content */}
        <div
          onScroll={() => {
            if (standsPopover) setStandsPopover(null);
          }}
          className="flex-1 min-h-0 overflow-auto p-3 sm:p-4"
        >
          {!loaded ? (
            <div className="flex h-full min-h-[220px] flex-col items-center justify-center gap-2 text-center px-4">
              <Building2 className="h-8 w-8 text-[var(--ink-muted)] opacity-50" aria-hidden="true" />
              <p className="text-sm font-semibold text-[var(--ink)]">
                {loading
                  ? 'Fetching stand data from DEAT Loader...'
                  : loaderSupported === false
                    ? 'Admin DEAT Loader unavailable'
                    : 'No stand data loaded yet'}
              </p>
              <p className="max-w-md text-xs text-[var(--ink-muted)]">
                {loaderSupported === false
                  ? 'Open the live map on https://deatonline.github.io with the Admin edition of DEAT Loader signed in to Pilops to inspect airline stands.'
                  : 'Leave Company ID empty to load DEAT Airlines, or enter another airline’s Company ID and click Fetch Stands.'}
              </p>
            </div>
          ) : viewMode === 'airports' ? (
            <div className="overflow-x-auto rounded border border-[var(--border)]">
              <table className="w-full min-w-[700px] border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-[var(--surface-alt)]">
                  <tr className="border-b border-[var(--border)] font-mono text-[10px] font-bold uppercase tracking-wide text-[var(--ink-muted)]">
                    {(
                      [
                        ['icao', 'ICAO', 'text-left w-[72px]'],
                        ['city', 'Airport', 'text-left'],
                        ['small', 'Small', 'text-right w-[68px]'],
                        ['medium', 'Medium', 'text-right w-[74px]'],
                        ['large', 'Large', 'text-right w-[68px]'],
                        ['total', 'Total', 'text-right w-[64px]'],
                        ['nextExpiry', 'Next Expiry', 'text-left w-[190px]'],
                      ] as Array<[AirportSortKey, string, string]>
                    ).map(([key, label, cls]) => (
                      <th key={key} className={`px-3 py-2 whitespace-nowrap ${cls}`}>
                        <button
                          type="button"
                          onClick={() => toggleAirportSort(key)}
                          className={`inline-flex items-center gap-0.5 hover:text-[var(--ink)] ${
                            airportSortKey === key ? 'text-[var(--ink)]' : ''
                          }`}
                        >
                          <span>{label}</span>
                          {airportSortKey === key && (
                            <span className="text-[#EE1C25]">
                              {airportSortDir === 'desc' ? '▼' : '▲'}
                            </span>
                          )}
                        </button>
                      </th>
                    ))}
                    <th className="px-3 py-2 text-left whitespace-nowrap w-[104px]">
                      DEAT Map
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {airportRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={8}
                        className="px-3 py-8 text-center text-xs text-[var(--ink-muted)]"
                      >
                        No airports match the current filters.
                      </td>
                    </tr>
                  ) : (
                    airportRows.map((row) => {
                      const nextExpiry = formatStandExpiryValue(row.nextExpiresAt);
                      const expiringStands = getExpiringStands(row.stands, row.nextExpiresAt);
                      const expiryClass =
                        nextExpiry.tone === 'expired'
                          ? 'text-[var(--err)] font-semibold'
                          : nextExpiry.tone === 'soon'
                            ? 'text-amber-600 dark:text-amber-400 font-semibold'
                            : 'text-[var(--ink-secondary)]';
                      return (
                        <tr
                          key={row.icao}
                          className="hover:bg-[var(--surface-alt)] transition-colors"
                        >
                          <td className="px-3 py-2 font-mono text-[11px] font-bold text-[var(--ink)] tabular-nums">
                            {row.icao}
                          </td>
                          <td
                            className="px-3 py-2 text-[var(--ink-secondary)] truncate max-w-[300px]"
                            title={row.displayTooltip}
                          >
                            {row.displayLabel ? (
                              <span>
                                {row.displayLabel}
                                {!row.inNetwork && row.country && (
                                  <span className="ml-1.5 font-mono text-[9.5px] text-[var(--ink-muted)]">
                                    {row.country}
                                  </span>
                                )}
                              </span>
                            ) : (
                              <span className="text-[var(--ink-muted)]">
                                {resolvingAirports ? '…' : '—'}
                              </span>
                            )}
                          </td>
                          {(['SMALL', 'MEDIUM', 'LARGE'] as StandSize[]).map((sz) => {
                            const count = row.counts[sz];
                            const meta = STAND_SIZE_META[sz];
                            return (
                              <td
                                key={sz}
                                className="px-3 py-2 text-right font-mono text-[11.5px] font-bold tabular-nums"
                              >
                                <span
                                  onMouseEnter={(e) =>
                                    openPopover(row.icao, row.displayLabel, sz, e.currentTarget)
                                  }
                                  onMouseLeave={scheduleClosePopover}
                                  className={`inline-block min-w-[22px] rounded px-1 py-0.5 text-center cursor-default ${
                                    count > 0
                                      ? `${meta.countClass} hover:bg-black/[0.05] dark:hover:bg-white/[0.08]`
                                      : meta.zeroClass
                                  }`}
                                >
                                  {count}
                                </span>
                              </td>
                            );
                          })}
                          <td className="px-3 py-2 text-right font-mono text-[11.5px] font-bold tabular-nums text-[var(--ink)]">
                            <span
                              onMouseEnter={(e) =>
                                openPopover(row.icao, row.displayLabel, null, e.currentTarget)
                              }
                              onMouseLeave={scheduleClosePopover}
                              className="inline-block rounded px-1 py-0.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-default"
                            >
                              {row.counts.total}
                            </span>
                          </td>
                          <td
                            className={`px-3 py-2 font-mono text-[10.5px] tabular-nums whitespace-nowrap ${expiryClass}`}
                          >
                            <div className="inline-flex items-center gap-1.5">
                              {expiringStands.length > 0 && (
                                <span className="inline-flex items-center gap-0.5">
                                  {expiringStands.map((stand) => {
                                    const meta = STAND_SIZE_META[stand.size];
                                    const title = `${meta.label} stand: ${stand.name}`;
                                    return (
                                      <span
                                        key={stand.id}
                                        title={title}
                                        aria-label={title}
                                        className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border font-mono text-[9.5px] font-bold leading-none ${meta.badgeClass}`}
                                      >
                                        {meta.short}
                                      </span>
                                    );
                                  })}
                                </span>
                              )}
                              <span>{nextExpiry.text}</span>
                            </div>
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap font-mono text-[10px] font-semibold">
                            {row.inNetwork ? (
                              <span className="text-[var(--ok)]">In Network</span>
                            ) : (
                              <span className="text-[var(--ink-muted)]">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="overflow-x-auto rounded border border-[var(--border)]">
              <table className="w-full min-w-[720px] border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-[var(--surface-alt)]">
                  <tr className="border-b border-[var(--border)] font-mono text-[10px] font-bold uppercase tracking-wide text-[var(--ink-muted)]">
                    {(
                      [
                        ['name', 'Stand', 'text-left'],
                        ['icao', 'Airport', 'text-left w-[240px]'],
                        ['size', 'Size', 'text-left w-[92px]'],
                        ['status', 'Status', 'text-left w-[108px]'],
                        ['ownership', 'Type', 'text-left w-[92px]'],
                        ['expiresAt', 'Expires At', 'text-left w-[190px]'],
                      ] as Array<[StandSortKey, string, string]>
                    ).map(([key, label, cls]) => (
                      <th key={key} className={`px-3 py-2 whitespace-nowrap ${cls}`}>
                        <button
                          type="button"
                          onClick={() => toggleStandSort(key)}
                          className={`inline-flex items-center gap-0.5 hover:text-[var(--ink)] ${
                            standSortKey === key ? 'text-[var(--ink)]' : ''
                          }`}
                        >
                          <span>{label}</span>
                          {standSortKey === key && (
                            <span className="text-[#EE1C25]">
                              {standSortDir === 'desc' ? '▼' : '▲'}
                            </span>
                          )}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {standRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-3 py-8 text-center text-xs text-[var(--ink-muted)]"
                      >
                        No stands match the current filters.
                      </td>
                    </tr>
                  ) : (
                    standRows.map(({ stand, displayLabel, displayTooltip }) => {
                      const meta = STAND_SIZE_META[stand.size];
                      const expiry = formatStandExpiryDisplay(stand);
                      const expiryClass =
                        expiry.tone === 'expired'
                          ? 'text-[var(--err)] font-semibold'
                          : expiry.tone === 'soon'
                            ? 'text-amber-600 dark:text-amber-400 font-semibold'
                            : expiry.tone === 'owned'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-[var(--ink-secondary)]';
                      const ownershipLabel = stand.isRented
                        ? 'Rented'
                        : stand.isOwner
                          ? 'Owned'
                          : '—';
                      return (
                        <tr
                          key={stand.id}
                          className="hover:bg-[var(--surface-alt)] transition-colors"
                        >
                          <td className="px-3 py-2 font-medium text-[var(--ink)] truncate max-w-[260px]">
                            {stand.name}
                          </td>
                          <td
                            className="px-3 py-2 whitespace-nowrap truncate max-w-[260px]"
                            title={displayTooltip}
                          >
                            <span className="font-mono text-[11px] font-bold text-[var(--ink)] tabular-nums">
                              {stand.locationIcao}
                            </span>
                            {displayLabel && (
                              <span className="ml-1.5 text-[11px] text-[var(--ink-muted)]">
                                {displayLabel}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${meta.badgeClass}`}
                            >
                              {meta.label}
                            </span>
                          </td>
                          <td className="px-3 py-2 font-mono text-[10.5px] text-[var(--ink-secondary)] whitespace-nowrap">
                            {stand.status || '—'}
                          </td>
                          <td className="px-3 py-2 font-mono text-[10.5px] text-[var(--ink-secondary)] whitespace-nowrap">
                            {ownershipLabel}
                          </td>
                          <td
                            className={`px-3 py-2 font-mono text-[10.5px] tabular-nums whitespace-nowrap ${expiryClass}`}
                          >
                            {expiry.text}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--surface-alt)] px-4 sm:px-5 py-2.5 text-xs shrink-0">
          <div className="flex flex-wrap items-center gap-3 font-mono text-[10.5px] text-[var(--ink-muted)]">
            <span className={STAND_SIZE_META.SMALL.countClass}>● Small</span>
            <span className={STAND_SIZE_META.MEDIUM.countClass}>● Medium</span>
            <span className={STAND_SIZE_META.LARGE.countClass}>● Large</span>
            {!firebaseReady && (
              <span className="border-l border-[var(--border)] pl-3">
                Local preview · saved airlines sync across admins with Firebase
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 font-mono text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-alt)]"
          >
            Close
          </button>
        </div>
      </div>

      {/* Floating Stands Expiry Hover Window */}
      {standsPopover && loaded && (() => {
        const summary = loaded.byAirport[standsPopover.icao];
        const counts = summary?.counts ?? { SMALL: 0, MEDIUM: 0, LARGE: 0, total: 0 };
        const sortedStands = sortStandsBySizeAndExpiry(summary?.stands ?? []);

        const popoverWidth = 310;
        const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280;
        const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
        const left = Math.min(
          Math.max(12, standsPopover.anchorRect.left - 80),
          Math.max(12, viewportW - popoverWidth - 12),
        );
        const spaceBelow = viewportH - standsPopover.anchorRect.bottom - 14;
        const openAbove = spaceBelow < 220 && standsPopover.anchorRect.top > 220;
        const posStyle: React.CSSProperties = openAbove
          ? {
              left,
              bottom: viewportH - standsPopover.anchorRect.top + 6,
              width: popoverWidth,
            }
          : {
              left,
              top: standsPopover.anchorRect.bottom + 6,
              width: popoverWidth,
            };

        return (
          <div
            role="tooltip"
            style={posStyle}
            onMouseEnter={cancelClosePopover}
            onMouseLeave={scheduleClosePopover}
            className="fixed z-[140] overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] shadow-xl text-xs"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2">
              <div className="min-w-0 truncate">
                <span className="font-mono text-[11px] font-bold text-[var(--ink)]">
                  {standsPopover.icao}
                </span>
                {standsPopover.label && (
                  <span className="ml-1.5 text-[11px] text-[var(--ink-secondary)]">
                    {standsPopover.label}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 font-mono text-[10.5px] font-bold tabular-nums shrink-0">
                <span
                  className={
                    counts.SMALL > 0
                      ? STAND_SIZE_META.SMALL.countClass
                      : STAND_SIZE_META.SMALL.zeroClass
                  }
                >
                  {counts.SMALL}S
                </span>
                <span
                  className={
                    counts.MEDIUM > 0
                      ? STAND_SIZE_META.MEDIUM.countClass
                      : STAND_SIZE_META.MEDIUM.zeroClass
                  }
                >
                  {counts.MEDIUM}M
                </span>
                <span
                  className={
                    counts.LARGE > 0
                      ? STAND_SIZE_META.LARGE.countClass
                      : STAND_SIZE_META.LARGE.zeroClass
                  }
                >
                  {counts.LARGE}L
                </span>
              </div>
            </div>

            {sortedStands.length === 0 ? (
              <div className="px-3 py-3 text-[11px] text-[var(--ink-muted)]">
                No stands at this airport.
              </div>
            ) : (
              <div className="max-h-[260px] overflow-y-auto divide-y divide-[var(--border)]">
                {sortedStands.map((stand) => {
                  const meta = STAND_SIZE_META[stand.size];
                  const expiry = formatStandExpiryDisplay(stand);
                  const isHighlighted = standsPopover.highlightSize === stand.size;
                  const expiryToneClass =
                    expiry.tone === 'expired'
                      ? 'text-[var(--err)] font-semibold'
                      : expiry.tone === 'soon'
                        ? 'text-amber-600 dark:text-amber-400 font-semibold'
                        : expiry.tone === 'owned'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-[var(--ink-secondary)]';
                  return (
                    <div
                      key={stand.id}
                      className={`flex items-center justify-between gap-2 px-3 py-1.5 ${
                        isHighlighted ? meta.highlightRowClass : ''
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border font-mono text-[9.5px] font-bold ${meta.badgeClass}`}
                          title={meta.label}
                        >
                          {meta.short}
                        </span>
                        <span
                          className="truncate text-[11px] font-medium text-[var(--ink)]"
                          title={stand.name}
                        >
                          {stand.name}
                        </span>
                      </div>
                      <span
                        className={`shrink-0 font-mono text-[10px] tabular-nums whitespace-nowrap ${expiryToneClass}`}
                      >
                        {expiry.text}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}
