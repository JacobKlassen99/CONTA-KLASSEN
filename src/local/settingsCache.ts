import { useEffect, useState } from 'react';
import { backendService } from '../services/backend';
import type { ExchangeRateInfo, SyncEntityName } from '../types/accounting';
import {
  countLocalSyncEntities,
  patchBackendConfigLocal,
  readConfigLocal,
  readLastBackupAtLocal,
  readTcHistoryLocal,
} from './store';
import { fetchTcStatus } from './syncEngine';

export interface SettingsCacheSnapshot {
  hydrated: boolean;
  config: Record<string, unknown> | null;
  tcHistory: ExchangeRateInfo[];
  lastBackupAt: string | null;
  entityCounts: Partial<Record<SyncEntityName, number>>;
  lastConfigRefreshAt: number;
  lastTcStatusRefreshAt: number;
}

const SETTINGS_STALE_TTL_MS = 60_000;

let snapshot: SettingsCacheSnapshot = {
  hydrated: false,
  config: null,
  tcHistory: [],
  lastBackupAt: null,
  entityCounts: {},
  lastConfigRefreshAt: 0,
  lastTcStatusRefreshAt: 0,
};

const listeners = new Set<() => void>();
let preloadInFlight: Promise<SettingsCacheSnapshot> | null = null;
let bgConfigInFlight: Promise<void> | null = null;
let bgTcInFlight: Promise<void> | null = null;

function emit(): void {
  for (const fn of listeners) {
    fn();
  }
}

export function getSettingsCacheSnapshot(): SettingsCacheSnapshot {
  return snapshot;
}

export function subscribeSettingsCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSettingsCache(): SettingsCacheSnapshot {
  const [state, setState] = useState<SettingsCacheSnapshot>(snapshot);
  useEffect(() => {
    setState(snapshot);
    return subscribeSettingsCache(() => setState(snapshot));
  }, []);
  return state;
}

/**
 * Hydrates Settings immediately from encrypted IndexedDB (zero network calls).
 * Safe to call during startup and after every local sync commit.
 * Never caches plaintext PINs, backup passwords, or full backup files.
 */
export async function preloadSettingsFromLocalDb(): Promise<SettingsCacheSnapshot> {
  if (preloadInFlight) return preloadInFlight;

  preloadInFlight = (async () => {
    try {
      const [localConfig, localTcHistory, localLastBackup, localCounts] = await Promise.all([
        readConfigLocal().catch(() => null),
        readTcHistoryLocal().catch(() => [] as ExchangeRateInfo[]),
        readLastBackupAtLocal().catch(() => null),
        countLocalSyncEntities().catch(() => ({} as Partial<Record<SyncEntityName, number>>)),
      ]);

      snapshot = {
        ...snapshot,
        hydrated: true,
        config: localConfig ?? snapshot.config,
        tcHistory: localTcHistory,
        lastBackupAt: localLastBackup ?? snapshot.lastBackupAt,
        entityCounts: localCounts,
      };
      emit();
    } catch {
      snapshot = { ...snapshot, hydrated: true };
      emit();
    }
    return snapshot;
  })().finally(() => {
    preloadInFlight = null;
  });

  return preloadInFlight;
}

export function markTcStatusRefreshed(): void {
  snapshot = { ...snapshot, lastTcStatusRefreshAt: Date.now() };
}

export function markConfigRefreshed(config?: Record<string, unknown> | null): void {
  snapshot = {
    ...snapshot,
    ...(config ? { config } : {}),
    lastConfigRefreshAt: Date.now(),
  };
  emit();
}

export function updateCachedLastBackupAt(isoAt: string): void {
  snapshot = { ...snapshot, lastBackupAt: isoAt };
  emit();
}

export function invalidateSettingsCache(scope?: { config?: boolean; tc?: boolean }): void {
  const all = !scope;
  snapshot = {
    ...snapshot,
    lastConfigRefreshAt: all || scope?.config ? 0 : snapshot.lastConfigRefreshAt,
    lastTcStatusRefreshAt: all || scope?.tc ? 0 : snapshot.lastTcStatusRefreshAt,
  };
}

export function clearSettingsCache(): void {
  snapshot = {
    hydrated: false,
    config: null,
    tcHistory: [],
    lastBackupAt: null,
    entityCounts: {},
    lastConfigRefreshAt: 0,
    lastTcStatusRefreshAt: 0,
  };
  emit();
}

/**
 * Silently refreshes stale settings metadata in the background without ever
 * blocking the UI or clearing previously valid local data on failure/offline.
 */
export function refreshSettingsSilentlyIfStale(options?: {
  includeConfig?: boolean;
  includeTc?: boolean;
  force?: boolean;
}): void {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;

  const now = Date.now();
  const force = Boolean(options?.force);

  if (options?.includeConfig) {
    const configStale =
      force ||
      !snapshot.config ||
      Object.keys(snapshot.config).length === 0 ||
      now - snapshot.lastConfigRefreshAt > SETTINGS_STALE_TTL_MS;

    if (configStale && !bgConfigInFlight) {
      bgConfigInFlight = backendService
        .configGet()
        .then(async (res) => {
          if (res.ok && res.data && typeof res.data === 'object') {
            const cfg = res.data as Record<string, unknown>;
            await patchBackendConfigLocal(cfg).catch(() => {});
            snapshot = {
              ...snapshot,
              hydrated: true,
              config: cfg,
              lastConfigRefreshAt: Date.now(),
            };
            emit();
          }
        })
        .catch(() => {
          // Keep last valid local data intact
        })
        .finally(() => {
          bgConfigInFlight = null;
        });
    }
  }

  if (options?.includeTc) {
    const tcStale = force || now - snapshot.lastTcStatusRefreshAt > SETTINGS_STALE_TTL_MS;
    if (tcStale && !bgTcInFlight) {
      bgTcInFlight = fetchTcStatus()
        .then((res) => {
          if (res.ok) {
            snapshot = {
              ...snapshot,
              lastTcStatusRefreshAt: Date.now(),
            };
            emit();
          }
        })
        .catch(() => {
          // Keep last valid local data intact
        })
        .finally(() => {
          bgTcInFlight = null;
        });
    }
  }
}
