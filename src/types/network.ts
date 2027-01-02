export const CONTINENTS = [
  'Europe',
  'North America',
  'South America',
  'Asia',
  'Middle East',
  'Africa',
  'Oceania',
] as const;

export type Continent = (typeof CONTINENTS)[number];

export interface Airport {
  icao: string;
  city: string;
  lat: number;
  lon: number;
  continent: string;
  isHub: boolean;
  active: boolean;
  remarks: string;
}

export interface RouteSector {
  origin: string;
  dest: string;
  aircraftTypes: string[];
  registrations?: string[];
  type: string;
  routeGroup?: string;
  remarks: string;
  color: string;
  active?: boolean;
  cargoHopping?: boolean;
}

export interface NetworkData {
  airports: Airport[];
  routes: RouteSector[];
}

export interface SandboxRoute {
  origin: string;
  dest: string;
  color: string;
}

export type SandboxTool = 'draw' | 'select' | 'add-airport' | 'erase';

export interface AdminOverlayState {
  showLiveRoutes: boolean;
  showSandboxRoutes: boolean;
  showAirportCounts: boolean;
  showAllAirports: boolean;
  hideUnusedAirports: boolean;
}

export interface NetworkDiffSummary {
  airportsAdded: Airport[];
  airportsModified: Airport[];
  airportsRemoved: Airport[];
  routesAdded: RouteSector[];
  routesModified: RouteSector[];
  routesRemoved: RouteSector[];
  totalChanges: number;
  addedAirportIcaos: Set<string>;
  modifiedAirportIcaos: Set<string>;
  addedRouteSignatures: Set<string>;
  modifiedRouteSignatures: Set<string>;
}

export interface FilterState {
  hub: string;
  continent: string;
  type: string;
  aircraftTypes: Set<string>;
}

export type SyncState = 'synced' | 'saving' | 'local' | 'preview' | 'error';

export type AdminWorkspace = 'live' | 'staging';

export type StagingInitMode = 'clone-live' | 'airports-only' | 'empty';

export interface StagingHistoryEntry {
  revision: number;
  savedAt: string;
  savedByEmail: string;
  note: string;
  airportCount: number;
  routeCount: number;
}

export interface StagingDocument {
  data: NetworkData;
  revision: number;
  updatedAt: string;
  updatedBy: string;
  updatedByEmail: string;
  note: string;
  history: StagingHistoryEntry[];
}

export interface StagingLock {
  holderUid: string;
  holderEmail: string;
  sessionId: string;
  lockedAt: string;
  heartbeatAt: number;
}

export interface BackupDocument {
  data: NetworkData;
  updatedAt: string;
  updatedBy: string;
  updatedByEmail: string;
  reason: string;
}

export interface NetworkSaveSlot {
  id: string;
  name: string;
  note: string;
  source: 'staging' | 'live';
  data: NetworkData;
  updatedAt: string;
  updatedBy: string;
  updatedByEmail: string;
}

export interface FleetAircraft {
  id: string;
  registration: string;
  aircraftType: string;
  simbriefAirframe: string;
  category: string;
  assignedRouteTypes: string[];
  assignedRouteGroups: string[];
}

export interface FleetAircraftLiveState {
  id: string;
  registration: string;
  currentLocation: string;
  defaultLocation: string;
  status: string;
  parked: boolean;
  isInsideOperatingArea: boolean;
  seats: number;
  fuel: number;
  fuelCapacity: number;
  fuelPercent: number;
  activeRouteOrigin?: string;
  activeRouteDest?: string;
  activeCallsign?: string;
  activePilot?: string;
}

export interface ParkedAircraftBadge {
  id: string;
  registration: string;
  shortName: string;
  aircraftType: string;
  color: string;
}

export interface LiveFleetListItem {
  id: string;
  registration: string;
  shortName: string;
  aircraftType: string;
  color: string;
  status: string;
  isInUse: boolean;
  currentLocation: string;
  parked: boolean;
  activeRouteOrigin?: string;
  activeRouteDest?: string;
  activeCallsign?: string;
  activePilot?: string;
}

export interface FleetData {
  aircrafts: FleetAircraft[];
}

export interface FleetDocument {
  data: FleetData;
  updatedAt: string;
  updatedBy: string;
  updatedByEmail: string;
  pilopsFetchedAt: number | null;
}

export type StandSize = 'SMALL' | 'MEDIUM' | 'LARGE';

export interface DeatStand {
  id: string;
  name: string;
  locationIcao: string;
  size: StandSize;
  status: string;
  isOwner: boolean;
  isRented: boolean;
  expiresAt: string | number | null;
  companyId?: string;
  companyName?: string;
  companyIcao?: string;
  capacities?: unknown;
  coordinates?: unknown;
}

export interface AirportStandCounts {
  SMALL: number;
  MEDIUM: number;
  LARGE: number;
  total: number;
}

export interface AirportStandsSummary {
  icao: string;
  counts: AirportStandCounts;
  nextExpiresAt: string | number | null;
  stands: DeatStand[];
}

export interface SavedAirlineEntry {
  companyId: string;
  companyName?: string;
  companyIcao?: string;
  lastFetchedAt: number;
  addedByEmail?: string;
}

export interface ToastMessage {
  id: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  text: string;
}

export interface FirebaseWebConfig {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
}

export const DEFAULT_ROUTE_COLOR = '#EE1C25';
export const HIGHLIGHT_ROUTE_COLOR = '#FF131B';

export const SANDBOX_COLOR_PRESETS = [
  { hex: '#EE1C25', label: 'DEAT Red' },
  { hex: '#0284c7', label: 'Ocean Blue' },
  { hex: '#15803d', label: 'Emerald Green' },
  { hex: '#d97706', label: 'Signal Amber' },
  { hex: '#7c3aed', label: 'Violet' },
] as const;

declare global {
  interface Window {
    FIREBASE_CONFIG?: FirebaseWebConfig;
  }
}
