import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import {
  getAuth,
  Auth,
  User,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import {
  getFirestore,
  Firestore,
  collection,
  CollectionReference,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  onSnapshot,
  runTransaction,
  DocumentReference,
  Unsubscribe,
} from 'firebase/firestore';
import {
  BackupDocument,
  FirebaseWebConfig,
  FleetData,
  FleetDocument,
  NetworkData,
  NetworkSaveSlot,
  SavedAirlineEntry,
  StagingDocument,
  StagingHistoryEntry,
  StagingLock,
} from '../types/network';
import { sanitizeNetworkPayload } from '../utils/networkUtils';
import { sanitizeFleetPayload } from '../utils/fleetUtils';

const FIRESTORE_COLLECTION = 'networkState';
const FIRESTORE_SLOTS_COLLECTION = 'networkSlots';
const FIRESTORE_FLEET_COLLECTION = 'fleetState';
const FIRESTORE_SAVED_AIRLINES_COLLECTION = 'savedAirlines';
const FIRESTORE_LIVE_DOC_ID = 'default';
const FIRESTORE_STAGING_DOC_ID = 'staging';
const FIRESTORE_BACKUP_DOC_ID = 'backup';
const FIRESTORE_LOCK_DOC_ID = 'stagingLock';
const FIRESTORE_FLEET_DOC_ID = 'default';
const FIRESTORE_SAVED_AIRLINES_DOC_ID = 'default';
const MAX_SAVED_AIRLINES = 100;

export const STAGING_LOCK_TTL_MS = 3 * 60_000;
const MAX_HISTORY_ENTRIES = 15;

export class StagingRevisionConflictError extends Error {
  readonly remoteRevision: number;
  readonly remoteUpdatedByEmail: string;

  constructor(remoteRevision: number, remoteUpdatedByEmail: string) {
    super(
      `Staging was updated to rev #${remoteRevision} by ${remoteUpdatedByEmail || 'another admin'}. Reload or force save to continue.`,
    );
    this.name = 'StagingRevisionConflictError';
    this.remoteRevision = remoteRevision;
    this.remoteUpdatedByEmail = remoteUpdatedByEmail;
  }
}

let appInstance: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let dbInstance: Firestore | null = null;
let liveDocRef: DocumentReference | null = null;
let stagingDocRef: DocumentReference | null = null;
let backupDocRef: DocumentReference | null = null;
let lockDocRef: DocumentReference | null = null;
let slotsColRef: CollectionReference | null = null;
let fleetDocRef: DocumentReference | null = null;
let savedAirlinesDocRef: DocumentReference | null = null;

function resolveFirebaseConfig(): FirebaseWebConfig | null {
  const fromWindow = typeof window !== 'undefined' ? window.FIREBASE_CONFIG : undefined;
  const fromEnv: FirebaseWebConfig = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
  };

  const cfg =
    fromWindow && fromWindow.apiKey && !String(fromWindow.apiKey).includes('YOUR_')
      ? fromWindow
      : fromEnv.apiKey
        ? fromEnv
        : fromWindow || null;

  return cfg;
}

export function isFirebaseConfigured(): boolean {
  const cfg = resolveFirebaseConfig();
  if (!cfg || typeof cfg !== 'object') return false;
  if (!cfg.apiKey || !cfg.projectId || !cfg.authDomain) return false;
  if (
    String(cfg.apiKey).includes('YOUR_') ||
    String(cfg.projectId).includes('YOUR_') ||
    String(cfg.authDomain).includes('YOUR_')
  ) {
    return false;
  }
  return true;
}

export function initFirebaseClient(): boolean {
  if (!isFirebaseConfigured()) return false;
  const cfg = resolveFirebaseConfig();
  if (!cfg) return false;

  try {
    appInstance = getApps().length ? getApps()[0] : initializeApp(cfg);
    authInstance = getAuth(appInstance);
    dbInstance = getFirestore(appInstance);
    liveDocRef = doc(dbInstance, FIRESTORE_COLLECTION, FIRESTORE_LIVE_DOC_ID);
    stagingDocRef = doc(dbInstance, FIRESTORE_COLLECTION, FIRESTORE_STAGING_DOC_ID);
    backupDocRef = doc(dbInstance, FIRESTORE_COLLECTION, FIRESTORE_BACKUP_DOC_ID);
    lockDocRef = doc(dbInstance, FIRESTORE_COLLECTION, FIRESTORE_LOCK_DOC_ID);
    slotsColRef = collection(dbInstance, FIRESTORE_SLOTS_COLLECTION);
    fleetDocRef = doc(dbInstance, FIRESTORE_FLEET_COLLECTION, FIRESTORE_FLEET_DOC_ID);
    savedAirlinesDocRef = doc(
      dbInstance,
      FIRESTORE_SAVED_AIRLINES_COLLECTION,
      FIRESTORE_SAVED_AIRLINES_DOC_ID,
    );
    return true;
  } catch (err) {
    console.error('Firebase init error:', err);
    return false;
  }
}

export function subscribeAuth(callback: (user: User | null) => void): Unsubscribe {
  if (!authInstance) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(authInstance, callback);
}

export async function signInAdmin(email: string, password: string): Promise<User> {
  if (!authInstance) {
    throw new Error('Firebase authentication is not initialized.');
  }
  try {
    const cred = await signInWithEmailAndPassword(authInstance, email, password);
    return cred.user;
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
    if (code === 'auth/too-many-requests') {
      throw new Error('Too many failed attempts. Please wait a moment and try again.');
    }
    if (code === 'auth/network-request-failed') {
      throw new Error('Network error while contacting Firebase Authentication.');
    }
    throw new Error('Authentication failed. Check your admin email and password.');
  }
}

export async function signOutAdmin(): Promise<void> {
  if (authInstance) {
    await signOut(authInstance);
  }
}

export async function fetchInitialNetworkState(): Promise<NetworkData | null> {
  if (!liveDocRef) return null;
  const snap = await getDoc(liveDocRef);
  if (snap.exists() && snap.data()?.payload) {
    return sanitizeNetworkPayload(snap.data().payload);
  }
  return { airports: [], routes: [] };
}

export function subscribeNetworkState(
  onUpdate: (data: NetworkData, meta: { updatedAt?: string; updatedBy?: string }) => void,
  onError: (code: string) => void,
): Unsubscribe {
  if (!liveDocRef) {
    return () => {};
  }
  return onSnapshot(
    liveDocRef,
    (docSnap) => {
      if (docSnap.exists() && docSnap.data()?.payload) {
        const raw = docSnap.data();
        onUpdate(sanitizeNetworkPayload(raw.payload), {
          updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
          updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : undefined,
        });
      }
    },
    (err) => {
      console.error('Firestore read error:', err);
      onError(err.code ? err.code.toUpperCase() : 'READ_ERR');
    },
  );
}

export async function publishNetworkState(data: NetworkData, user: User | null): Promise<void> {
  if (!liveDocRef) {
    throw new Error('Firebase is not configured in firebase-config.js.');
  }
  if (!user) {
    throw new Error('Please sign in with your admin account before publishing.');
  }

  await setDoc(liveDocRef, {
    payload: {
      airports: data.airports,
      routes: data.routes,
    },
    updatedAt: new Date().toISOString(),
    updatedBy: user.uid,
  });
}

function parseHistoryEntries(raw: unknown): StagingHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
    .map((entry) => ({
      revision: typeof entry.revision === 'number' ? entry.revision : 1,
      savedAt: typeof entry.savedAt === 'string' ? entry.savedAt : '',
      savedByEmail: typeof entry.savedByEmail === 'string' ? entry.savedByEmail : 'Admin',
      note: typeof entry.note === 'string' ? entry.note : '',
      airportCount: typeof entry.airportCount === 'number' ? entry.airportCount : 0,
      routeCount: typeof entry.routeCount === 'number' ? entry.routeCount : 0,
    }))
    .slice(0, MAX_HISTORY_ENTRIES);
}

function parseStagingDoc(raw: Record<string, unknown>): StagingDocument | null {
  if (!raw.payload) return null;
  const data = sanitizeNetworkPayload(raw.payload);
  return {
    data,
    revision: typeof raw.revision === 'number' && Number.isFinite(raw.revision) ? raw.revision : 1,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : '',
    updatedByEmail:
      typeof raw.updatedByEmail === 'string' && raw.updatedByEmail.trim()
        ? raw.updatedByEmail
        : 'Admin',
    note: typeof raw.note === 'string' ? raw.note : '',
    history: parseHistoryEntries(raw.history),
  };
}

export function subscribeStagingState(
  onUpdate: (docData: StagingDocument | null) => void,
  onError: (message: string) => void,
): Unsubscribe {
  if (!stagingDocRef) {
    onUpdate(null);
    return () => {};
  }
  return onSnapshot(
    stagingDocRef,
    (docSnap) => {
      if (!docSnap.exists()) {
        onUpdate(null);
        return;
      }
      onUpdate(parseStagingDoc(docSnap.data() as Record<string, unknown>));
    },
    (err) => {
      console.error('Firestore staging read error:', err);
      onError(err.code ? err.code.toUpperCase() : 'STAGING_READ_ERR');
    },
  );
}

export async function initializeStagingState(
  data: NetworkData,
  user: User | null,
  note: string,
): Promise<StagingDocument> {
  if (!stagingDocRef) {
    throw new Error('Firebase is not configured.');
  }
  if (!user) {
    throw new Error('Please sign in with your admin account first.');
  }

  const nowIso = new Date().toISOString();
  const email = user.email || user.uid;
  const cleanNote = note.trim() || 'Initialized staging overhaul workspace';
  const historyEntry: StagingHistoryEntry = {
    revision: 1,
    savedAt: nowIso,
    savedByEmail: email,
    note: cleanNote,
    airportCount: data.airports.length,
    routeCount: data.routes.length,
  };

  await setDoc(stagingDocRef, {
    payload: {
      airports: data.airports,
      routes: data.routes,
    },
    revision: 1,
    updatedAt: nowIso,
    updatedBy: user.uid,
    updatedByEmail: email,
    note: cleanNote,
    history: [historyEntry],
  });

  return {
    data,
    revision: 1,
    updatedAt: nowIso,
    updatedBy: user.uid,
    updatedByEmail: email,
    note: cleanNote,
    history: [historyEntry],
  };
}

export async function saveStagingState(
  data: NetworkData,
  user: User | null,
  options: {
    expectedRevision: number | null;
    note?: string;
    forceOverwrite?: boolean;
  },
): Promise<StagingDocument> {
  if (!dbInstance || !stagingDocRef) {
    throw new Error('Firebase is not configured.');
  }
  if (!user) {
    throw new Error('Please sign in with your admin account before saving.');
  }

  const email = user.email || user.uid;
  const cleanNote = (options.note || '').trim();
  const nowIso = new Date().toISOString();

  return runTransaction(dbInstance, async (tx) => {
    const snap = await tx.get(stagingDocRef!);
    const existing = snap.exists() ? parseStagingDoc(snap.data() as Record<string, unknown>) : null;
    const currentRevision = existing?.revision ?? 0;

    if (
      !options.forceOverwrite &&
      options.expectedRevision !== null &&
      existing &&
      currentRevision !== options.expectedRevision
    ) {
      throw new StagingRevisionConflictError(currentRevision, existing.updatedByEmail);
    }

    const nextRevision = currentRevision + 1;
    const historyEntry: StagingHistoryEntry = {
      revision: nextRevision,
      savedAt: nowIso,
      savedByEmail: email,
      note: cleanNote || 'Saved staging changes',
      airportCount: data.airports.length,
      routeCount: data.routes.length,
    };
    const nextHistory = [historyEntry, ...(existing?.history ?? [])].slice(0, MAX_HISTORY_ENTRIES);

    tx.set(stagingDocRef!, {
      payload: {
        airports: data.airports,
        routes: data.routes,
      },
      revision: nextRevision,
      updatedAt: nowIso,
      updatedBy: user.uid,
      updatedByEmail: email,
      note: historyEntry.note,
      history: nextHistory,
    });

    return {
      data,
      revision: nextRevision,
      updatedAt: nowIso,
      updatedBy: user.uid,
      updatedByEmail: email,
      note: historyEntry.note,
      history: nextHistory,
    };
  });
}

export async function deleteStagingState(user: User | null): Promise<void> {
  if (!stagingDocRef) {
    throw new Error('Firebase is not configured.');
  }
  if (!user) {
    throw new Error('Please sign in with your admin account first.');
  }
  await deleteDoc(stagingDocRef);
}

export function subscribeStagingLock(
  onUpdate: (lock: StagingLock | null) => void,
): Unsubscribe {
  if (!lockDocRef) {
    onUpdate(null);
    return () => {};
  }
  return onSnapshot(
    lockDocRef,
    (docSnap) => {
      if (!docSnap.exists()) {
        onUpdate(null);
        return;
      }
      const raw = docSnap.data() as Record<string, unknown>;
      if (typeof raw.holderUid !== 'string' || typeof raw.sessionId !== 'string') {
        onUpdate(null);
        return;
      }
      onUpdate({
        holderUid: raw.holderUid,
        holderEmail: typeof raw.holderEmail === 'string' ? raw.holderEmail : 'Admin',
        sessionId: raw.sessionId,
        lockedAt: typeof raw.lockedAt === 'string' ? raw.lockedAt : '',
        heartbeatAt: typeof raw.heartbeatAt === 'number' ? raw.heartbeatAt : 0,
      });
    },
    () => {
      // Lock presence errors should never block the app
    },
  );
}

export function isStagingLockActive(lock: StagingLock | null, now = Date.now()): boolean {
  if (!lock) return false;
  return now - lock.heartbeatAt < STAGING_LOCK_TTL_MS;
}

export async function acquireStagingLock(
  user: User | null,
  sessionId: string,
): Promise<StagingLock | null> {
  if (!lockDocRef || !user) return null;
  const now = Date.now();
  const lock: StagingLock = {
    holderUid: user.uid,
    holderEmail: user.email || user.uid,
    sessionId,
    lockedAt: new Date(now).toISOString(),
    heartbeatAt: now,
  };
  await setDoc(lockDocRef, lock);
  return lock;
}

export async function heartbeatStagingLock(
  user: User | null,
  sessionId: string,
): Promise<void> {
  if (!dbInstance || !lockDocRef || !user) return;
  try {
    await runTransaction(dbInstance, async (tx) => {
      const snap = await tx.get(lockDocRef!);
      if (!snap.exists()) return;
      const raw = snap.data() as Record<string, unknown>;
      if (raw.sessionId !== sessionId) return;
      tx.set(lockDocRef!, {
        ...raw,
        heartbeatAt: Date.now(),
      });
    });
  } catch {
    // Ignore transient heartbeat failures
  }
}

export async function releaseStagingLock(sessionId: string): Promise<void> {
  if (!dbInstance || !lockDocRef) return;
  try {
    await runTransaction(dbInstance, async (tx) => {
      const snap = await tx.get(lockDocRef!);
      if (!snap.exists()) return;
      const raw = snap.data() as Record<string, unknown>;
      if (raw.sessionId === sessionId) {
        tx.delete(lockDocRef!);
      }
    });
  } catch {
    // Ignore release failures on sign-out or unload
  }
}

export function subscribeBackupState(
  onUpdate: (backup: BackupDocument | null) => void,
): Unsubscribe {
  if (!backupDocRef) {
    onUpdate(null);
    return () => {};
  }
  return onSnapshot(
    backupDocRef,
    (docSnap) => {
      if (!docSnap.exists()) {
        onUpdate(null);
        return;
      }
      const raw = docSnap.data() as Record<string, unknown>;
      if (!raw.payload) {
        onUpdate(null);
        return;
      }
      onUpdate({
        data: sanitizeNetworkPayload(raw.payload),
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
        updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : '',
        updatedByEmail:
          typeof raw.updatedByEmail === 'string' && raw.updatedByEmail.trim()
            ? raw.updatedByEmail
            : 'Admin',
        reason: typeof raw.reason === 'string' ? raw.reason : 'Automatic pre-overhaul backup',
      });
    },
    () => {
      // Ignore backup read errors
    },
  );
}

export async function promoteStagingToLive(
  stagingData: NetworkData,
  currentLiveData: NetworkData,
  user: User | null,
): Promise<void> {
  if (!dbInstance || !liveDocRef || !backupDocRef) {
    throw new Error('Firebase is not configured.');
  }
  if (!user) {
    throw new Error('Please sign in with your admin account before promoting to live.');
  }

  const nowIso = new Date().toISOString();
  const email = user.email || user.uid;

  // Atomically back up current live data and promote staging to live in one transaction
  await runTransaction(dbInstance, async (tx) => {
    const liveSnap = await tx.get(liveDocRef!);
    const latestLive =
      liveSnap.exists() && liveSnap.data()?.payload
        ? sanitizeNetworkPayload(liveSnap.data()!.payload)
        : currentLiveData;

    tx.set(backupDocRef!, {
      payload: {
        airports: latestLive.airports,
        routes: latestLive.routes,
      },
      updatedAt: nowIso,
      updatedBy: user.uid,
      updatedByEmail: email,
      reason: 'Automatic backup before Staging Overhaul cutover',
    });

    tx.set(liveDocRef!, {
      payload: {
        airports: stagingData.airports,
        routes: stagingData.routes,
      },
      updatedAt: nowIso,
      updatedBy: user.uid,
    });
  });
}

export async function restoreLiveFromBackup(
  backupData: NetworkData,
  user: User | null,
): Promise<void> {
  if (!liveDocRef) {
    throw new Error('Firebase is not configured.');
  }
  if (!user) {
    throw new Error('Please sign in with your admin account first.');
  }

  await setDoc(liveDocRef, {
    payload: {
      airports: backupData.airports,
      routes: backupData.routes,
    },
    updatedAt: new Date().toISOString(),
    updatedBy: user.uid,
  });
}

function parseSlotDoc(id: string, raw: Record<string, unknown>): NetworkSaveSlot | null {
  if (!raw.payload) return null;
  return {
    id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id,
    note: typeof raw.note === 'string' ? raw.note : '',
    source: raw.source === 'live' ? 'live' : 'staging',
    data: sanitizeNetworkPayload(raw.payload),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : '',
    updatedByEmail:
      typeof raw.updatedByEmail === 'string' && raw.updatedByEmail.trim()
        ? raw.updatedByEmail
        : 'Admin',
  };
}

export function subscribeNetworkSlots(
  onUpdate: (slots: NetworkSaveSlot[]) => void,
  onError: (code: string) => void,
): Unsubscribe {
  if (!slotsColRef) {
    onUpdate([]);
    return () => {};
  }
  return onSnapshot(
    slotsColRef,
    (snap) => {
      const items: NetworkSaveSlot[] = [];
      snap.forEach((docSnap) => {
        const parsed = parseSlotDoc(docSnap.id, docSnap.data() as Record<string, unknown>);
        if (parsed) items.push(parsed);
      });
      items.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
      onUpdate(items);
    },
    (err) => {
      console.error('Firestore slots read error:', err);
      onError(err.code ? err.code.toUpperCase() : 'SLOTS_READ_ERR');
    },
  );
}

export async function saveNetworkSlot(
  params: {
    id?: string;
    name: string;
    note?: string;
    source: 'staging' | 'live';
    data: NetworkData;
  },
  user: User | null,
): Promise<NetworkSaveSlot> {
  if (!dbInstance) {
    throw new Error('Firebase is not configured.');
  }
  if (!user) {
    throw new Error('Please sign in with your admin account first.');
  }

  const cleanName = params.name.trim();
  if (!cleanName) {
    throw new Error('Please enter a name for the save slot.');
  }

  const slotId =
    params.id ||
    `slot-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const nowIso = new Date().toISOString();
  const email = user.email || user.uid;
  const cleanNote = (params.note || '').trim();
  const cleaned = sanitizeNetworkPayload(params.data);

  const slotRef = doc(dbInstance, FIRESTORE_SLOTS_COLLECTION, slotId);
  await setDoc(slotRef, {
    name: cleanName,
    note: cleanNote,
    source: params.source,
    payload: {
      airports: cleaned.airports,
      routes: cleaned.routes,
    },
    updatedAt: nowIso,
    updatedBy: user.uid,
    updatedByEmail: email,
  });

  return {
    id: slotId,
    name: cleanName,
    note: cleanNote,
    source: params.source,
    data: cleaned,
    updatedAt: nowIso,
    updatedBy: user.uid,
    updatedByEmail: email,
  };
}

export async function renameNetworkSlot(
  slot: NetworkSaveSlot,
  nextName: string,
  user: User | null,
): Promise<NetworkSaveSlot> {
  return saveNetworkSlot(
    {
      id: slot.id,
      name: nextName,
      note: slot.note,
      source: slot.source,
      data: slot.data,
    },
    user,
  );
}

export async function deleteNetworkSlot(slotId: string, user: User | null): Promise<void> {
  if (!dbInstance) {
    throw new Error('Firebase is not configured.');
  }
  if (!user) {
    throw new Error('Please sign in with your admin account first.');
  }
  await deleteDoc(doc(dbInstance, FIRESTORE_SLOTS_COLLECTION, slotId));
}

function parseFleetDoc(raw: Record<string, unknown>): FleetDocument | null {
  if (!raw.payload && !Array.isArray(raw.aircrafts)) return null;
  const data = sanitizeFleetPayload(raw.payload ?? raw);
  return {
    data,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : '',
    updatedByEmail:
      typeof raw.updatedByEmail === 'string' && raw.updatedByEmail.trim()
        ? raw.updatedByEmail
        : 'Admin',
    pilopsFetchedAt: typeof raw.pilopsFetchedAt === 'number' ? raw.pilopsFetchedAt : null,
  };
}

export async function fetchInitialFleetState(): Promise<FleetDocument | null> {
  if (!fleetDocRef) return null;
  const snap = await getDoc(fleetDocRef);
  if (!snap.exists()) return null;
  return parseFleetDoc(snap.data() as Record<string, unknown>);
}

export function subscribeFleetState(
  onUpdate: (doc: FleetDocument | null) => void,
  onError?: (code: string) => void,
): Unsubscribe {
  if (!fleetDocRef) {
    onUpdate(null);
    return () => {};
  }
  return onSnapshot(
    fleetDocRef,
    (docSnap) => {
      if (!docSnap.exists()) {
        onUpdate(null);
        return;
      }
      onUpdate(parseFleetDoc(docSnap.data() as Record<string, unknown>));
    },
    (err) => {
      console.error('Firestore fleet read error:', err);
      if (onError) onError(err.code ? err.code.toUpperCase() : 'FLEET_READ_ERR');
    },
  );
}

export async function publishFleetState(
  data: FleetData,
  user: User | null,
  pilopsFetchedAt: number | null = null,
): Promise<FleetDocument> {
  if (!fleetDocRef) {
    throw new Error('Firebase is not configured.');
  }
  if (!user) {
    throw new Error('Please sign in with your admin account first.');
  }

  const cleaned = sanitizeFleetPayload(data);
  const nowIso = new Date().toISOString();
  const email = user.email || user.uid;

  await setDoc(fleetDocRef, {
    payload: {
      aircrafts: cleaned.aircrafts,
    },
    updatedAt: nowIso,
    updatedBy: user.uid,
    updatedByEmail: email,
    pilopsFetchedAt,
  });

  return {
    data: cleaned,
    updatedAt: nowIso,
    updatedBy: user.uid,
    updatedByEmail: email,
    pilopsFetchedAt,
  };
}

export function sanitizeSavedAirlinesList(raw: unknown): SavedAirlineEntry[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, SavedAirlineEntry>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const companyId =
      typeof obj.companyId === 'number' && Number.isFinite(obj.companyId)
        ? String(obj.companyId)
        : typeof obj.companyId === 'string'
          ? obj.companyId.trim().slice(0, 80)
          : '';
    if (!companyId) continue;

    const companyName =
      typeof obj.companyName === 'string' && obj.companyName.trim()
        ? obj.companyName.trim().slice(0, 80)
        : undefined;
    const companyIcao =
      typeof obj.companyIcao === 'string' && obj.companyIcao.trim()
        ? obj.companyIcao.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
        : undefined;
    const lastFetchedAt =
      typeof obj.lastFetchedAt === 'number' && Number.isFinite(obj.lastFetchedAt)
        ? obj.lastFetchedAt
        : 0;
    const addedByEmail =
      typeof obj.addedByEmail === 'string' && obj.addedByEmail.trim()
        ? obj.addedByEmail.trim().slice(0, 120)
        : undefined;

    const prev = byId.get(companyId);
    if (!prev || lastFetchedAt >= prev.lastFetchedAt) {
      byId.set(companyId, {
        companyId,
        ...(companyName ? { companyName } : prev?.companyName ? { companyName: prev.companyName } : {}),
        ...(companyIcao ? { companyIcao } : prev?.companyIcao ? { companyIcao: prev.companyIcao } : {}),
        lastFetchedAt,
        ...(addedByEmail ? { addedByEmail } : {}),
      });
    }
  }
  return [...byId.values()]
    .sort((a, b) => b.lastFetchedAt - a.lastFetchedAt)
    .slice(0, MAX_SAVED_AIRLINES);
}

export function subscribeSavedAirlines(
  onUpdate: (airlines: SavedAirlineEntry[]) => void,
  onError?: (code: string) => void,
): Unsubscribe {
  if (!savedAirlinesDocRef) {
    onUpdate([]);
    return () => {};
  }
  return onSnapshot(
    savedAirlinesDocRef,
    (docSnap) => {
      if (!docSnap.exists()) {
        onUpdate([]);
        return;
      }
      const data = docSnap.data() as Record<string, unknown>;
      onUpdate(sanitizeSavedAirlinesList(data.airlines));
    },
    (err) => {
      console.error('Firestore savedAirlines read error:', err);
      if (onError) onError(err.code ? err.code.toUpperCase() : 'SAVED_AIRLINES_READ_ERR');
    },
  );
}

export async function upsertSavedAirline(
  entry: Omit<SavedAirlineEntry, 'addedByEmail'>,
  user: User | null,
): Promise<SavedAirlineEntry[]> {
  if (!dbInstance || !savedAirlinesDocRef) {
    throw new Error('Firebase is not configured.');
  }
  if (!user) {
    throw new Error('Please sign in with your admin account first.');
  }

  const companyId = entry.companyId.trim().slice(0, 80);
  if (!companyId) return [];

  const nowIso = new Date().toISOString();
  const email = user.email || user.uid;

  return runTransaction(dbInstance, async (tx) => {
    const snap = await tx.get(savedAirlinesDocRef!);
    const existing = snap.exists()
      ? sanitizeSavedAirlinesList((snap.data() as Record<string, unknown>).airlines)
      : [];

    const prev = existing.find((item) => item.companyId === companyId);
    const mergedEntry: SavedAirlineEntry = {
      companyId,
      ...(entry.companyName
        ? { companyName: entry.companyName.trim().slice(0, 80) }
        : prev?.companyName
          ? { companyName: prev.companyName }
          : {}),
      ...(entry.companyIcao
        ? {
            companyIcao: entry.companyIcao
              .trim()
              .toUpperCase()
              .replace(/[^A-Z0-9]/g, '')
              .slice(0, 8),
          }
        : prev?.companyIcao
          ? { companyIcao: prev.companyIcao }
          : {}),
      lastFetchedAt: entry.lastFetchedAt || Date.now(),
      addedByEmail: email.slice(0, 120),
    };

    const next = sanitizeSavedAirlinesList([
      mergedEntry,
      ...existing.filter((item) => item.companyId !== companyId),
    ]);

    tx.set(savedAirlinesDocRef!, {
      airlines: next,
      updatedAt: nowIso,
      updatedBy: user.uid,
      updatedByEmail: email,
    });

    return next;
  });
}

export async function removeSavedAirline(
  companyId: string,
  user: User | null,
): Promise<SavedAirlineEntry[]> {
  if (!dbInstance || !savedAirlinesDocRef) {
    throw new Error('Firebase is not configured.');
  }
  if (!user) {
    throw new Error('Please sign in with your admin account first.');
  }

  const targetId = companyId.trim();
  const nowIso = new Date().toISOString();
  const email = user.email || user.uid;

  return runTransaction(dbInstance, async (tx) => {
    const snap = await tx.get(savedAirlinesDocRef!);
    const existing = snap.exists()
      ? sanitizeSavedAirlinesList((snap.data() as Record<string, unknown>).airlines)
      : [];
    const next = existing.filter((item) => item.companyId !== targetId);

    tx.set(savedAirlinesDocRef!, {
      airlines: next,
      updatedAt: nowIso,
      updatedBy: user.uid,
      updatedByEmail: email,
    });

    return next;
  });
}


