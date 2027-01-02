import { DeatStand, StandSize } from '../types/network';
import { parseStandExpiryMs } from '../services/deatLoaderService';

export const STAND_SIZE_ORDER: Record<StandSize, number> = {
  SMALL: 0,
  MEDIUM: 1,
  LARGE: 2,
};

export const STAND_SIZE_META: Record<
  StandSize,
  {
    label: string;
    short: string;
    countClass: string;
    zeroClass: string;
    badgeClass: string;
    highlightRowClass: string;
  }
> = {
  SMALL: {
    label: 'Small',
    short: 'S',
    countClass: 'text-slate-600 dark:text-slate-300',
    zeroClass: 'text-slate-400/55 dark:text-slate-500/45',
    badgeClass: 'border-slate-400/40 bg-slate-500/15 text-slate-700 dark:text-slate-300',
    highlightRowClass: 'bg-slate-500/[0.08] dark:bg-slate-400/[0.10]',
  },
  MEDIUM: {
    label: 'Medium',
    short: 'M',
    countClass: 'text-orange-600 dark:text-orange-400',
    zeroClass: 'text-orange-500/35 dark:text-orange-400/30',
    badgeClass: 'border-orange-500/40 bg-orange-500/15 text-orange-700 dark:text-orange-300',
    highlightRowClass: 'bg-orange-500/[0.08] dark:bg-orange-400/[0.11]',
  },
  LARGE: {
    label: 'Large',
    short: 'L',
    countClass: 'text-purple-600 dark:text-purple-400',
    zeroClass: 'text-purple-500/35 dark:text-purple-400/30',
    badgeClass: 'border-purple-500/40 bg-purple-500/15 text-purple-700 dark:text-purple-300',
    highlightRowClass: 'bg-purple-500/[0.08] dark:bg-purple-400/[0.11]',
  },
};

export function formatStandExpiryValue(
  expiresAt: string | number | null | undefined,
  { isOwner = false, isRented = false }: { isOwner?: boolean; isRented?: boolean } = {},
): {
  text: string;
  tone: 'expired' | 'soon' | 'normal' | 'owned' | 'none';
} {
  const ms = parseStandExpiryMs(expiresAt);
  if (ms === null) {
    if (isOwner && !isRented) {
      return { text: 'Owned (No expiry)', tone: 'owned' };
    }
    return { text: 'No expiry', tone: 'none' };
  }

  let dateStr: string;
  try {
    dateStr = new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    dateStr = new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
  }

  const diffMs = ms - Date.now();
  if (diffMs <= 0) {
    return { text: `${dateStr} · Expired`, tone: 'expired' };
  }
  if (diffMs < 48 * 3600 * 1000) {
    const hrs = Math.max(1, Math.ceil(diffMs / 3_600_000));
    return { text: `${dateStr} (${hrs}h)`, tone: 'soon' };
  }
  const days = Math.ceil(diffMs / 86_400_000);
  return { text: `${dateStr} (${days}d)`, tone: 'normal' };
}

export function formatStandExpiryDisplay(stand: DeatStand) {
  return formatStandExpiryValue(stand.expiresAt, {
    isOwner: stand.isOwner,
    isRented: stand.isRented,
  });
}

export function sortStandsBySizeAndExpiry(stands: DeatStand[]): DeatStand[] {
  return [...stands].sort((a, b) => {
    const sizeDiff = STAND_SIZE_ORDER[a.size] - STAND_SIZE_ORDER[b.size];
    if (sizeDiff !== 0) return sizeDiff;
    const ams = parseStandExpiryMs(a.expiresAt) ?? Number.POSITIVE_INFINITY;
    const bms = parseStandExpiryMs(b.expiresAt) ?? Number.POSITIVE_INFINITY;
    if (ams !== bms) return ams - bms;
    return a.name.localeCompare(b.name);
  });
}

export function getExpiringStands(
  stands: DeatStand[],
  targetExpiresAt: string | number | null | undefined,
): DeatStand[] {
  const targetMs = parseStandExpiryMs(targetExpiresAt);
  if (targetMs === null) return [];

  return stands
    .filter((stand) => {
      const ms = parseStandExpiryMs(stand.expiresAt);
      return ms !== null && Math.abs(ms - targetMs) < 1000;
    })
    .sort((a, b) => {
      const sizeDiff = STAND_SIZE_ORDER[a.size] - STAND_SIZE_ORDER[b.size];
      if (sizeDiff !== 0) return sizeDiff;
      return a.name.localeCompare(b.name);
    });
}

