import { FleetAircraft, FleetAircraftLiveState } from '../types/network';
import { sanitizeFleetLivePayload, sanitizeFleetPayload } from '../utils/fleetUtils';

export const DEAT_MAP_ORIGIN = 'https://deatonline.github.io';

export interface DeatLoaderFleetResult {
  installed: boolean;
  connected: boolean;
  inDeatAirline: boolean;
  fetchedAt: number | null;
  aircrafts: FleetAircraft[];
  liveStates: FleetAircraftLiveState[];
  error: string | null;
  wrongOrigin?: boolean;
}

export interface DeatLoaderStateEvent {
  connected: boolean;
  version?: string;
}

export function isOnDeatLoaderOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.origin === DEAT_MAP_ORIGIN;
}

export function fetchDeatFleetFromLoader({
  force = false,
  timeoutMs = 4000,
}: {
  force?: boolean;
  timeoutMs?: number;
} = {}): Promise<DeatLoaderFleetResult> {
  if (typeof window === 'undefined') {
    return Promise.resolve({
      installed: false,
      connected: false,
      inDeatAirline: false,
      fetchedAt: null,
      aircrafts: [],
      liveStates: [],
      error: 'Browser window unavailable.',
    });
  }

  if (!isOnDeatLoaderOrigin()) {
    return Promise.resolve({
      installed: false,
      connected: false,
      inDeatAirline: false,
      fetchedAt: null,
      aircrafts: [],
      liveStates: [],
      wrongOrigin: true,
      error: `DEAT Loader only bridges Pilops on ${DEAT_MAP_ORIGIN}. You can still import a JSON file here.`,
    });
  }

  return new Promise((resolve) => {
    const requestId = `fleet_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      resolve({
        installed: false,
        connected: false,
        inDeatAirline: false,
        fetchedAt: null,
        aircrafts: [],
        liveStates: [],
        error: null,
      });
    }, timeoutMs);

    function onMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== DEAT_MAP_ORIGIN) return;
      const msg = event.data as Record<string, unknown> | null;
      if (
        !msg ||
        msg.source !== 'deat-loader-extension' ||
        msg.type !== 'DEAT_MAP_FLEET_RESULT'
      ) {
        return;
      }
      if (msg.requestId !== requestId) return;

      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);

      const rawList = Array.isArray(msg.aircrafts) ? msg.aircrafts : [];
      const sanitizedRoster = sanitizeFleetPayload({ aircrafts: rawList });
      const sanitizedLive = sanitizeFleetLivePayload({ aircrafts: rawList });

      resolve({
        installed: true,
        connected: Boolean(msg.connected),
        inDeatAirline: Boolean(msg.inDeatAirline),
        fetchedAt: typeof msg.fetchedAt === 'number' ? msg.fetchedAt : null,
        aircrafts: sanitizedRoster.aircrafts,
        liveStates: sanitizedLive,
        error: typeof msg.error === 'string' && msg.error.trim() ? msg.error.trim() : null,
      });
    }

    window.addEventListener('message', onMessage);
    window.postMessage(
      { source: 'deat-map-app', type: 'DEAT_MAP_GET_FLEET', requestId, force },
      DEAT_MAP_ORIGIN,
    );
  });
}

export function onDeatLoaderStateChange(
  callback: (state: DeatLoaderStateEvent) => void,
): () => void {
  if (typeof window === 'undefined' || !isOnDeatLoaderOrigin()) {
    return () => {};
  }

  function onMessage(event: MessageEvent) {
    if (event.source !== window || event.origin !== DEAT_MAP_ORIGIN) return;
    const msg = event.data as Record<string, unknown> | null;
    if (
      msg &&
      msg.source === 'deat-loader-extension' &&
      (msg.type === 'DEAT_LOADER_READY' || msg.type === 'DEAT_LOADER_CONNECTION_CHANGED')
    ) {
      callback({
        connected: Boolean(msg.connected),
        version: typeof msg.version === 'string' ? msg.version : undefined,
      });
    }
  }

  window.addEventListener('message', onMessage);
  return () => window.removeEventListener('message', onMessage);
}
