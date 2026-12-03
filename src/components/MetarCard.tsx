import React, { useCallback, useEffect, useState } from 'react';
import { Check, CloudSun, Copy, RefreshCw } from 'lucide-react';
import {
  fetchMetar,
  FlightCategory,
  formatMetarAltimeter,
  formatMetarObsTime,
  formatMetarTempDew,
  formatMetarVisibility,
  formatMetarWind,
  MetarReport,
} from '../utils/metarUtils';

interface MetarCardProps {
  icao: string;
}

const FLIGHT_CAT_STYLES: Record<FlightCategory, string> = {
  VFR: 'bg-emerald-500/14 text-emerald-700 dark:text-emerald-400',
  MVFR: 'bg-sky-500/14 text-sky-700 dark:text-sky-400',
  IFR: 'bg-red-500/14 text-red-700 dark:text-red-400',
  LIFR: 'bg-fuchsia-500/14 text-fuchsia-700 dark:text-fuchsia-400',
};

export function MetarCard({ icao }: MetarCardProps) {
  const [metar, setMetar] = useState<MetarReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadMetar = useCallback(
    async (bypassCache: boolean, signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const result = await fetchMetar(icao, { signal, bypassCache });
        if (signal?.aborted) return;
        setMetar(result);
      } catch (err) {
        if (signal?.aborted) return;
        setMetar(null);
        setError('Unable to load live METAR.');
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [icao],
  );

  useEffect(() => {
    const controller = new AbortController();
    setMetar(null);
    setCopied(false);
    loadMetar(false, controller.signal);
    return () => controller.abort();
  }, [loadMetar]);

  const handleCopyRaw = async () => {
    if (!metar?.rawOb) return;
    try {
      await navigator.clipboard.writeText(metar.rawOb);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  const obsTime = metar ? formatMetarObsTime(metar) : null;

  return (
    <section aria-label={`Live METAR for ${icao}`} className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <CloudSun className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />
          <span className="text-[12.5px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
            Live Weather
          </span>
          {obsTime && !loading && (
            <span className="font-mono text-[11px] tabular-nums text-[var(--ink-muted)]">
              · {obsTime}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {metar?.fltCat && !loading && (
            <span
              className={`inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[10px] font-bold tracking-wide ${FLIGHT_CAT_STYLES[metar.fltCat]}`}
            >
              {metar.fltCat}
            </span>
          )}
          <button
            type="button"
            onClick={() => loadMetar(true)}
            disabled={loading}
            title="Refresh METAR"
            aria-label="Refresh METAR"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-black/[0.04] dark:bg-white/[0.07] text-[var(--ink-muted)] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] hover:text-[var(--ink)] disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {loading && !metar ? (
        <div className="rounded-2xl bg-black/[0.035] dark:bg-white/[0.05] px-3.5 py-3.5">
          <div className="h-2.5 w-28 rounded-full bg-black/[0.08] dark:bg-white/[0.1] animate-pulse" />
          <div className="mt-2.5 h-2.5 w-full rounded-full bg-black/[0.08] dark:bg-white/[0.1] animate-pulse" />
        </div>
      ) : error ? (
        <div className="flex items-center justify-between gap-2 rounded-2xl bg-black/[0.035] dark:bg-white/[0.05] px-3.5 py-2.5 text-xs text-[var(--ink-muted)]">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => loadMetar(true)}
            className="shrink-0 font-semibold text-[var(--ink)] hover:opacity-80"
          >
            Retry
          </button>
        </div>
      ) : !metar ? (
        <div className="rounded-2xl bg-black/[0.035] dark:bg-white/[0.05] px-3.5 py-2.5 text-xs text-[var(--ink-muted)]">
          No live METAR available for {icao}.
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-2 overflow-hidden rounded-2xl border border-black/[0.05] dark:border-white/[0.07] bg-black/[0.03] dark:bg-white/[0.045]">
            <div className="border-r border-b border-black/[0.05] dark:border-white/[0.07] px-3 py-2">
              <div className="text-[10.5px] font-medium text-[var(--ink-muted)]">Wind</div>
              <div className="mt-0.5 font-mono text-[12.5px] font-semibold tabular-nums text-[var(--ink)] truncate">
                {formatMetarWind(metar)}
              </div>
            </div>
            <div className="border-b border-black/[0.05] dark:border-white/[0.07] px-3 py-2">
              <div className="text-[10.5px] font-medium text-[var(--ink-muted)]">Visibility</div>
              <div className="mt-0.5 font-mono text-[12.5px] font-semibold tabular-nums text-[var(--ink)] truncate">
                {formatMetarVisibility(metar)}
              </div>
            </div>
            <div className="border-r border-black/[0.05] dark:border-white/[0.07] px-3 py-2">
              <div className="text-[10.5px] font-medium text-[var(--ink-muted)]">Temp / Dew</div>
              <div className="mt-0.5 font-mono text-[12.5px] font-semibold tabular-nums text-[var(--ink)] truncate">
                {formatMetarTempDew(metar)}
              </div>
            </div>
            <div className="px-3 py-2">
              <div className="text-[10.5px] font-medium text-[var(--ink-muted)]">QNH / Altim</div>
              <div className="mt-0.5 font-mono text-[12.5px] font-semibold tabular-nums text-[var(--ink)] truncate">
                {formatMetarAltimeter(metar)}
              </div>
            </div>
          </div>

          <div className="relative rounded-xl bg-black/[0.03] dark:bg-white/[0.045] px-3 py-2.5 pr-9">
            <p className="font-mono text-[11px] leading-relaxed text-[var(--ink-secondary)] break-words select-all">
              {metar.rawOb}
            </p>
            <button
              type="button"
              onClick={handleCopyRaw}
              title={copied ? 'Copied METAR' : 'Copy raw METAR'}
              aria-label={copied ? 'Copied METAR' : 'Copy raw METAR'}
              className="absolute top-2 right-2 inline-flex h-6 w-6 items-center justify-center rounded-full text-[var(--ink-muted)] hover:bg-black/[0.06] dark:hover:bg-white/[0.1] hover:text-[var(--ink)] transition-colors"
            >
              {copied ? (
                <Check className="h-3 w-3 text-[var(--ok)]" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
