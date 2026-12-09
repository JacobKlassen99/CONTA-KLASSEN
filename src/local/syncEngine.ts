import { backendService } from '../services/backend';
import {
  SYNC_ENTITIES,
  type BackendResponse,
  type BackupExportPayload,
  type BackupRestoreResult,
  type BcbQuoteInfo,
  type ChurchRecordItem,
  type ConciliacionDetalleItem,
  type ConciliacionItem,
  type ConfirmAllItemResult,
  type ConfirmAllResponseData,
  type ExchangeRateInfo,
  type GestionClosePreviewData,
  type GestionCloseResultData,
  type GestionCreateResultData,
  type GestionDeleteResultData,
  type GestionItem,
  type GestionReopenResultData,
  type LedgerData,
  type RecurrentesBundleData,
  type SyncChangeItem,
  type SyncEntityName,
  type SyncManifestData,
  type SyncRawRecord,
  type TcMode,
  type TcSimulationResult,
} from '../types/accounting';
import { isAllGestiones, todayIsoDate } from '../utils/format';
import { invalidateAccountingDatasetCache } from './accountingEngine';
import { RECURRENT_CONFIRM_MAX_BATCH, splitBatchIds } from './recurrentesHelpers';
import {
  normalizeBalanceSheet,
  normalizeBcbQuote,
  normalizeChurchObligations,
  normalizeChurchRecords,
  normalizeChurchSummary,
  normalizeConciliacionDetalle,
  normalizeConciliacionesList,
  normalizeGestionClosePreview,
  normalizeGestionCloseResult,
  normalizeGestionCreateResult,
  normalizeGestionDeleteResult,
  normalizeGestionReopenResult,
  normalizeGestiones,
  normalizeIncomeStatement,
  normalizeLedgerData,
  normalizeMonthlyResults,
  normalizeRecurrentesBundle,
  normalizeTc,
  normalizeTcApplyResult,
  normalizeTcHistory,
  normalizeTcMode,
  normalizeTcSimulation,
  normalizeTrialBalance,
} from './normalizers';
import {
  applyGestionLifecycleLocal,
  clearReportsPendingBackgroundSync,
  commitV2FullSnapshotAtomically,
  commitV2IncrementalAtomically,
  countLocalSyncEntities,
  deleteConciliacionCacheLocal,
  deleteSyncEntityRecordLocal,
  ensureLocalNormalizationUpToDate,
  getVaultStatus,
  GLOBAL_IGLESIA_GESTION,
  invalidateAffectedReportsLocal,
  invalidateCachedReportsLocal,
  invalidateLocalAccountingForRestore,
  isReportPendingBackgroundSync,
  isVaultUnlocked,
  listKnownVersionsForEntity,
  markReportsPendingBackgroundSync,
  patchBackendConfigLocal,
  purgeGestionCacheLocal,
  readActiveGestionLocal,
  readAllIglesiaSummariesMapLocal,
  readGestionesLocal,
  recordSyncError,
  recordSyncNoChanges,
  saveActiveGestionLocal,
  saveCachedReport,
  saveOfficialReportsBatch,
  subscribeLocalStore,
  upsertConciliacionCacheLocal,
  upsertConciliacionesListCacheLocal,
  upsertSyncEntityRecordLocal,
  type V2EntityPatch,
} from './store';

export type SyncStateKind = 'synced' | 'syncing' | 'offline' | 'error';

export interface SyncProgress {
  percent: number;
  stepKey: 'manifest' | 'snapshot' | 'verificando' | 'guardando';
  detail?: string;
}

export interface SyncStatusSnapshot {
  status: SyncStateKind;
  online: boolean;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  generalRevision: string | null;
  fechaServidor: string | null;
  entityCounts: Partial<Record<SyncEntityName, number>>;
  initialSyncInProgress: boolean;
  progress: SyncProgress | null;
}

export interface SyncRunResult {
  ok: boolean;
  noChanges?: boolean;
  error?: string;
}

const SNAPSHOT_PAGE_LIMIT = 500;
const CHANGES_PAGE_LIMIT = 500;
const MAX_RESTART_ATTEMPTS = 3;
// Keep conocidas JSON payload comfortably under proxy/function limits
const MAX_CONOCIDAS_BYTES = 450_000;
const BACKOFF_STEPS_MS = [15_000, 30_000, 60_000, 120_000, 300_000];

class RestartSyncError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RestartSyncError';
  }
}

let state: SyncStatusSnapshot = {
  status: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'synced',
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  lastSyncAt: null,
  lastSyncError: null,
  generalRevision: null,
  fechaServidor: null,
  entityCounts: {},
  initialSyncInProgress: false,
  progress: null,
};

export interface PerfTimingEntry {
  action: string;
  ok: boolean;
  backendMs: number;
  localApplyMs: number;
  uiUnblockMs: number;
  backgroundSyncMs?: number;
  totalWithBgMs?: number;
  selectiveEntities?: SyncEntityName[];
  timestamp: string;
}

const RECENT_TIMINGS_MAX = 30;
const recentMutationTimings: PerfTimingEntry[] = [];

export function getRecentMutationTimings(): PerfTimingEntry[] {
  return [...recentMutationTimings];
}

export function clearMutationTimings(): void {
  recentMutationTimings.length = 0;
}

function recordPerfTiming(entry: PerfTimingEntry): PerfTimingEntry {
  recentMutationTimings.push(entry);
  if (recentMutationTimings.length > RECENT_TIMINGS_MAX) {
    recentMutationTimings.shift();
  }
  return entry;
}

function nowPerfMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

const statusListeners = new Set<(next: SyncStatusSnapshot) => void>();
let activeSyncPromise: Promise<SyncRunResult> | null = null;
let queuedMutationSyncPromise: Promise<SyncRunResult> | null = null;
const queuedSelectiveEntities = new Set<SyncEntityName>();
let queuedSelectiveSyncConfig = false;
let queuedSelectivePromise: Promise<SyncRunResult> | null = null;

// Restore write-lock, sync epoch cancellation, and cross-tab invalidation
const RESTORE_BROADCAST_CHANNEL = 'conta-klassen-restore-sync';
const RESTORE_STORAGE_KEY = 'ck_restore_invalidated_at';
let restoreLockActive = false;
let syncEpoch = 0;
const restoreLockListeners = new Set<(locked: boolean) => void>();
const restoreCompletedListeners = new Set<
  (info: { source: 'local' | 'other_tab'; timestamp: string }) => void
>();
let crossTabBound = false;

export function isRestoreLockActive(): boolean {
  return restoreLockActive;
}

export function subscribeRestoreLock(listener: (locked: boolean) => void): () => void {
  restoreLockListeners.add(listener);
  listener(restoreLockActive);
  return () => {
    restoreLockListeners.delete(listener);
  };
}

export function subscribeRestoreCompleted(
  listener: (info: { source: 'local' | 'other_tab'; timestamp: string }) => void
): () => void {
  ensureCrossTabRestoreListener();
  restoreCompletedListeners.add(listener);
  return () => {
    restoreCompletedListeners.delete(listener);
  };
}

function setRestoreLock(active: boolean): void {
  if (active) {
    syncEpoch += 1;
    clearBackoffTimer();
  }
  restoreLockActive = active;
  for (const listener of restoreLockListeners) {
    listener(restoreLockActive);
  }
}

export function releaseRestoreLock(): void {
  setRestoreLock(false);
}

function notifyRestoreCompleted(source: 'local' | 'other_tab', timestamp: string): void {
  for (const listener of restoreCompletedListeners) {
    listener({ source, timestamp });
  }
}

function broadcastRestoreInvalidation(timestamp: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(RESTORE_BROADCAST_CHANNEL);
      ch.postMessage({ type: 'RESTORE_COMPLETED', timestamp });
      ch.close();
    }
  } catch {
    // Ignore BroadcastChannel errors in restricted browsers
  }
  try {
    window.localStorage.setItem(RESTORE_STORAGE_KEY, timestamp);
  } catch {
    // Ignore localStorage quota/private mode errors
  }
}

function ensureCrossTabRestoreListener(): void {
  if (crossTabBound || typeof window === 'undefined') return;
  crossTabBound = true;

  const handleRemoteRestore = (timestamp: string) => {
    if (!isVaultUnlocked()) return;
    syncEpoch += 1;
    void (async () => {
      await invalidateLocalAccountingForRestore().catch(() => {});
      await triggerSync({ isFirstDownload: true, reason: 'manual', bypassRestoreLock: true }).catch(
        () => {}
      );
      notifyRestoreCompleted('other_tab', timestamp || new Date().toISOString());
    })();
  };

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(RESTORE_BROADCAST_CHANNEL);
      ch.onmessage = (evt: MessageEvent) => {
        if (evt.data && evt.data.type === 'RESTORE_COMPLETED') {
          handleRemoteRestore(String(evt.data.timestamp || new Date().toISOString()));
        }
      };
    }
  } catch {
    // Ignore unsupported BroadcastChannel
  }

  window.addEventListener('storage', (evt: StorageEvent) => {
    if (evt.key === RESTORE_STORAGE_KEY && evt.newValue) {
      handleRemoteRestore(evt.newValue);
    }
  });
}

export type RecurrentGenerateTrigger =
  | 'session_start'
  | 'online_recovery'
  | 'day_rollover'
  | 'schedule_create'
  | 'schedule_edit'
  | 'manual';

let activeGeneratePromise: Promise<{ ok: boolean; generados: number; skipped?: boolean; error?: string }> | null = null;
let lastGenerateRunDate: string | null = null;
let pendingAuthPromise: Promise<unknown> | null = null;
let consecutiveErrors = 0;
let backoffTimerId: ReturnType<typeof setTimeout> | null = null;

subscribeLocalStore(() => {
  if (!isVaultUnlocked()) {
    lastGenerateRunDate = null;
    clearBackoffTimer();
  }
});

export function setPendingAuthPromise(promise: Promise<unknown> | null): void {
  pendingAuthPromise = promise;
}

function emitStatus(patch: Partial<SyncStatusSnapshot>): void {
  state = { ...state, ...patch };
  for (const fn of statusListeners) {
    fn(state);
  }
}

export function getSyncStatusSnapshot(): SyncStatusSnapshot {
  return state;
}

export function subscribeSyncStatus(listener: (next: SyncStatusSnapshot) => void): () => void {
  statusListeners.add(listener);
  listener(state);
  return () => {
    statusListeners.delete(listener);
  };
}

function clearBackoffTimer(): void {
  if (backoffTimerId !== null) {
    clearTimeout(backoffTimerId);
    backoffTimerId = null;
  }
}

function scheduleProgressiveRetry(): void {
  clearBackoffTimer();
  if (typeof window === 'undefined' || !isVaultUnlocked()) return;
  const delay = BACKOFF_STEPS_MS[Math.min(consecutiveErrors - 1, BACKOFF_STEPS_MS.length - 1)];
  backoffTimerId = setTimeout(() => {
    backoffTimerId = null;
    if (isVaultUnlocked() && navigator.onLine && document.visibilityState === 'visible') {
      void triggerSync({ reason: 'retry' });
    }
  }, delay);
}

export async function hydrateSyncStatusFromVault(): Promise<void> {
  await ensureLocalNormalizationUpToDate().catch(() => false);
  const [meta, liveCounts] = await Promise.all([getVaultStatus(), countLocalSyncEntities()]);
  const online = typeof navigator === 'undefined' ? true : navigator.onLine;
  const hasLiveCounts = Object.values(liveCounts).some((n) => (n ?? 0) > 0);
  emitStatus({
    status: !online ? 'offline' : meta.lastSyncError ? 'error' : 'synced',
    online,
    lastSyncAt: meta.lastSyncAt,
    lastSyncError: meta.lastSyncError,
    generalRevision: meta.generalRevision,
    fechaServidor: meta.fechaServidor,
    entityCounts: hasLiveCounts ? liveCounts : meta.entityCounts,
    initialSyncInProgress: false,
    progress: null,
  });
}

export function notifyNetworkConnectivity(online: boolean): void {
  if (!online) {
    clearBackoffTimer();
    emitStatus({ status: 'offline', online: false });
  } else {
    consecutiveErrors = 0;
    emitStatus({
      online: true,
      status: state.status === 'offline' ? (state.lastSyncError ? 'error' : 'synced') : state.status,
    });
  }
}

function normalizeRevision(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function normalizeManifest(raw: unknown): SyncManifestData {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Respuesta inválida de sync.manifest.');
  }
  const obj = raw as Record<string, unknown>;
  const revision = normalizeRevision(obj.revision);
  if (!revision) {
    throw new Error('El manifiesto no contiene una revisión general válida.');
  }
  const rawEntidades =
    obj.entidades && typeof obj.entidades === 'object'
      ? (obj.entidades as Record<string, unknown>)
      : {};

  const entidades: SyncManifestData['entidades'] = {};
  for (const name of SYNC_ENTITIES) {
    const entry = rawEntidades[name];
    if (entry && typeof entry === 'object') {
      const eObj = entry as Record<string, unknown>;
      entidades[name] = {
        revision: normalizeRevision(eObj.revision),
        total: typeof eObj.total === 'number' && Number.isFinite(eObj.total) ? eObj.total : 0,
      };
    } else {
      entidades[name] = { revision: '', total: 0 };
    }
  }

  let configuracion: SyncManifestData['configuracion'] = undefined;
  if (obj.configuracion && typeof obj.configuracion === 'object') {
    const cfg = obj.configuracion as Record<string, unknown>;
    configuracion = {
      revision: normalizeRevision(cfg.revision),
      datos:
        cfg.datos && typeof cfg.datos === 'object'
          ? (cfg.datos as Record<string, unknown>)
          : {},
    };
  }

  return {
    version: typeof obj.version === 'string' ? obj.version : undefined,
    fechaServidor: typeof obj.fechaServidor === 'string' ? obj.fechaServidor : undefined,
    revision,
    entidades,
    configuracion,
  };
}

async function downloadEntitySnapshot(
  entidad: SyncEntityName,
  expectedRevision: string,
  expectedTotal: number,
  onPage?: (downloaded: number, total: number) => void
): Promise<SyncRawRecord[]> {
  const byId = new Map<string, SyncRawRecord>();
  let offset = 0;
  let guardPages = 0;

  while (guardPages < 500) {
    guardPages += 1;
    const res = await backendService.syncSnapshot({
      entidad,
      revision: expectedRevision,
      offset,
      limit: SNAPSHOT_PAGE_LIMIT,
    });

    if (!res.ok) {
      throw new Error(res.error || `Error descargando snapshot de ${entidad}.`);
    }

    const data = res.data;
    if (!data || typeof data !== 'object') {
      throw new Error(`Respuesta inválida de sync.snapshot para ${entidad}.`);
    }

    if (data.reiniciar === true) {
      throw new RestartSyncError(`Revisión modificada durante sync.snapshot de ${entidad}.`);
    }

    const pageRecords = Array.isArray(data.registros) ? data.registros : [];
    for (const item of pageRecords) {
      if (!item || typeof item !== 'object') continue;
      const id = String(item.id ?? '').trim();
      if (!id) continue;
      byId.set(id, {
        id,
        version: normalizeRevision(item.version),
        datos: item.datos && typeof item.datos === 'object' ? item.datos : {},
      });
    }

    onPage?.(byId.size, typeof data.total === 'number' ? data.total : expectedTotal);

    if (data.hayMas !== true) {
      break;
    }

    const nextOffset =
      typeof data.nextOffset === 'number' && data.nextOffset > offset
        ? data.nextOffset
        : offset + pageRecords.length;

    if (nextOffset <= offset || pageRecords.length === 0) {
      break;
    }
    offset = nextOffset;
  }

  const finalList = Array.from(byId.values());
  if (expectedTotal >= 0 && finalList.length !== expectedTotal) {
    throw new RestartSyncError(
      `Cantidad de registros inconsistente en ${entidad} (${finalList.length} vs ${expectedTotal}).`
    );
  }
  return finalList;
}

async function downloadEntityChanges(
  entidad: SyncEntityName,
  expectedRevision: string,
  expectedTotal: number
): Promise<V2EntityPatch> {
  // Capture the EXACT original known versions array BEFORE pagination and never mutate it during paging
  const originalConocidas = await listKnownVersionsForEntity(entidad);
  const approxBytes = JSON.stringify(originalConocidas).length;

  // Fallback to paginated sync.snapshot if conocidas exceeds proxy limits
  if (approxBytes > MAX_CONOCIDAS_BYTES) {
    const snapshotRecords = await downloadEntitySnapshot(entidad, expectedRevision, expectedTotal);
    return {
      entidad,
      revision: expectedRevision,
      mode: 'snapshot',
      snapshotRecords,
      expectedTotal,
    };
  }

  const collectedChanges: SyncChangeItem[] = [];
  let offset = 0;
  let serverTotal = expectedTotal;
  let guardPages = 0;

  while (guardPages < 500) {
    guardPages += 1;
    const res = await backendService.syncChanges({
      entidad,
      revision: expectedRevision,
      conocidas: originalConocidas,
      offset,
      limit: CHANGES_PAGE_LIMIT,
    });

    if (!res.ok) {
      throw new Error(res.error || `Error en sync.changes de ${entidad}.`);
    }

    const data = res.data;
    if (!data || typeof data !== 'object') {
      throw new Error(`Respuesta inválida de sync.changes para ${entidad}.`);
    }

    if (data.reiniciar === true) {
      throw new RestartSyncError(`Revisión modificada durante sync.changes de ${entidad}.`);
    }

    if (typeof data.totalServidor === 'number' && Number.isFinite(data.totalServidor)) {
      serverTotal = data.totalServidor;
    }

    const pageChanges = Array.isArray(data.cambios) ? data.cambios : [];
    for (const ch of pageChanges) {
      if (!ch || typeof ch !== 'object') continue;
      const rawCh = ch as unknown as Record<string, unknown>;
      const tipo = String(rawCh.tipo || '').toUpperCase();
      const id = String(rawCh.id ?? '').trim();
      if (!id) continue;
      if (tipo === 'DELETE') {
        collectedChanges.push({ tipo: 'DELETE', id });
      } else if (tipo === 'UPSERT') {
        const up = rawCh;
        collectedChanges.push({
          tipo: 'UPSERT',
          id,
          version: normalizeRevision(up.version),
          datos: up.datos && typeof up.datos === 'object' ? (up.datos as Record<string, unknown>) : {},
        });
      }
    }

    if (data.hayMas !== true) {
      break;
    }

    const nextOffset =
      typeof data.nextOffset === 'number' && data.nextOffset > offset
        ? data.nextOffset
        : offset + pageChanges.length;
    if (nextOffset <= offset || pageChanges.length === 0) {
      break;
    }
    offset = nextOffset;
  }

  // Verify projected total count matches server total before committing
  const projectedIds = new Set(originalConocidas.map((c) => c.id));
  for (const ch of collectedChanges) {
    if (ch.tipo === 'UPSERT') projectedIds.add(ch.id);
    else if (ch.tipo === 'DELETE') projectedIds.delete(ch.id);
  }

  if (projectedIds.size !== serverTotal) {
    // Safety fallback: full paginated snapshot for this entity guarantees exact parity
    const snapshotRecords = await downloadEntitySnapshot(entidad, expectedRevision, serverTotal);
    return {
      entidad,
      revision: expectedRevision,
      mode: 'snapshot',
      snapshotRecords,
      expectedTotal: serverTotal,
    };
  }

  return {
    entidad,
    revision: expectedRevision,
    mode: 'changes',
    changes: collectedChanges,
    expectedTotal: serverTotal,
  };
}

export interface ChurchOfficialRefreshResult {
  ok: boolean;
  verifiedAt: string | null;
  error?: string;
  code?: string;
  refreshedGestiones: string[];
  failedGestiones: Array<{ gestionId: string; error: string; code?: string }>;
}

const inFlightOfficialReportRefreshes = new Map<string, Promise<void>>();
const inFlightSingleReportVerifies = new Map<string, Promise<boolean>>();
const inFlightChurchRefreshes = new Map<string, Promise<ChurchOfficialRefreshResult>>();

async function verifySingleReportOnDemand(
  tipo: 'resultados' | 'balance' | 'comprobacion' | 'mensuales',
  gestion: string
): Promise<boolean> {
  if (
    !gestion ||
    isAllGestiones(gestion) ||
    !isVaultUnlocked() ||
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    isReportPendingBackgroundSync(gestion)
  ) {
    return false;
  }

  const key = `${tipo}:${gestion}`;
  const existing = inFlightSingleReportVerifies.get(key);
  if (existing) return existing;

  const run = (async (): Promise<boolean> => {
    try {
      let normalized: unknown = null;
      if (tipo === 'resultados') {
        const res = await backendService.reportesResultados({ gestion });
        normalized = res.ok ? normalizeIncomeStatement(res.data) : null;
      } else if (tipo === 'balance') {
        const res = await backendService.reportesBalance({ gestion });
        normalized = res.ok ? normalizeBalanceSheet(res.data) : null;
      } else if (tipo === 'comprobacion') {
        const res = await backendService.reportesComprobacion({ gestion });
        normalized = res.ok ? normalizeTrialBalance(res.data) : null;
      } else {
        const res = await backendService.reportesMensuales({ gestion });
        normalized = res.ok ? normalizeMonthlyResults(res.data) : null;
      }
      if (!normalized) return false;
      await saveCachedReport(tipo, gestion, normalized);
      return true;
    } catch {
      return false;
    }
  })().finally(() => {
    inFlightSingleReportVerifies.delete(key);
  });

  inFlightSingleReportVerifies.set(key, run);
  return run;
}

export const verifyEstadoResultadosOnDemand = (gestion: string) =>
  verifySingleReportOnDemand('resultados', gestion);
export const verifyBalanceGeneralOnDemand = (gestion: string) =>
  verifySingleReportOnDemand('balance', gestion);
export const verifyComprobacionOnDemand = (gestion: string) =>
  verifySingleReportOnDemand('comprobacion', gestion);
export const verifyMensualesOnDemand = (gestion: string) =>
  verifySingleReportOnDemand('mensuales', gestion);

/**
 * Explicit batch report refresh (no longer called automatically during sync or close/reopen).
 */
export async function refreshOfficialReportsForGestion(gestion: string): Promise<void> {
  if (!gestion || isAllGestiones(gestion) || !isVaultUnlocked() || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return;
  }

  const existing = inFlightOfficialReportRefreshes.get(gestion);
  if (existing) {
    return existing;
  }

  const run = (async () => {
    const [resRes, balRes, compRes, mensRes, iglSumRes, iglOblRes] = await Promise.all([
      backendService.reportesResultados({ gestion }).catch(() => null),
      backendService.reportesBalance({ gestion }).catch(() => null),
      backendService.reportesComprobacion({ gestion }).catch(() => null),
      backendService.reportesMensuales({ gestion }).catch(() => null),
      backendService.iglesiaSummary({ gestionId: gestion }).catch(() => null),
      backendService.iglesiaObligations({}).catch(() => null),
    ]);

    const verifiedAt = new Date().toISOString();
    const normRes = resRes?.ok ? normalizeIncomeStatement(resRes.data) : null;
    const normBal = balRes?.ok ? normalizeBalanceSheet(balRes.data) : null;
    const normComp = compRes?.ok ? normalizeTrialBalance(compRes.data) : null;
    const normMens = mensRes?.ok ? normalizeMonthlyResults(mensRes.data) : null;
    const rawIglSum = iglSumRes?.ok ? normalizeChurchSummary(iglSumRes.data, gestion) : null;
    const normIglSum = rawIglSum ? { ...rawIglSum, verifiedAt } : null;
    const normIglObl = iglOblRes?.ok ? normalizeChurchObligations(iglOblRes.data) : undefined;

    const resumen =
      normRes || normBal
        ? {
            ingresosBs: normRes?.totalIngresosBs ?? null,
            ingresosUsd: normRes?.totalIngresosUsd ?? null,
            gastosBs: normRes?.totalGastosBs ?? null,
            gastosUsd: normRes?.totalGastosUsd ?? null,
            resultadoBs: normRes?.resultadoBs ?? null,
            resultadoUsd: normRes?.resultadoUsd ?? null,
            patrimonioNetoBs: normBal?.totalPatrimonioBs ?? null,
            patrimonioNetoUsd: normBal?.totalPatrimonioUsd ?? null,
          }
        : null;

    await saveOfficialReportsBatch({
      gestion,
      resultados: normRes,
      balance: normBal,
      resumen,
      comprobacion: normComp,
      mensuales: normMens,
      iglesiaSummary: normIglSum,
      iglesiaObligations: normIglObl,
    }).catch(() => {});
  })().finally(() => {
    inFlightOfficialReportRefreshes.delete(gestion);
  });

  inFlightOfficialReportRefreshes.set(gestion, run);
  return run;
}

/**
 * Fetches official church summary (for a single target gestion or uncached/forced gestiones in ALL mode)
 * and global church obligations. Persists valid results in encrypted IndexedDB with verifiedAt,
 * preserves last valid local cache on error, and NEVER simulates success.
 */
export async function refreshChurchModuleOfficial(
  gestion?: string,
  activeGestionOverride?: string,
  options?: { forceRefreshAllGestiones?: boolean }
): Promise<ChurchOfficialRefreshResult> {
  if (!isVaultUnlocked()) {
    return {
      ok: false,
      verifiedAt: null,
      error: 'Bóveda local bloqueada.',
      code: 'VAULT_LOCKED',
      refreshedGestiones: [],
      failedGestiones: [],
    };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      verifiedAt: null,
      error: 'Sin conexión a Internet.',
      code: 'OFFLINE',
      refreshedGestiones: [],
      failedGestiones: [],
    };
  }
  const storedActive = await readActiveGestionLocal();
  const activeGestion =
    (activeGestionOverride && !isAllGestiones(activeGestionOverride) ? activeGestionOverride : '') ||
    (storedActive && !isAllGestiones(storedActive) ? storedActive : '');
  const isAllTarget = isAllGestiones(gestion);
  const targetGestion = gestion && !isAllTarget ? gestion : activeGestion;
  const forceAll = Boolean(options?.forceRefreshAllGestiones);

  const dedupeKey = isAllTarget
    ? `ALL::${activeGestion || ''}::${forceAll ? 'force' : 'smart'}`
    : `${targetGestion || GLOBAL_IGLESIA_GESTION}::${activeGestion || ''}`;
  const existing = inFlightChurchRefreshes.get(dedupeKey);
  if (existing) {
    return existing;
  }

  const run = (async (): Promise<ChurchOfficialRefreshResult> => {
    const t0 = nowPerfMs();
    const refreshedGestiones: string[] = [];
    const failedGestiones: Array<{ gestionId: string; error: string; code?: string }> = [];

    if (isAllTarget) {
      // NEVER send "ALL" to iglesia.summary (backend only accepts individual gestion IDs).
      const [localGestiones, existingSummariesMap, iglOblRes] = await Promise.all([
        readGestionesLocal().catch(() => []),
        forceAll ? Promise.resolve(new Map()) : readAllIglesiaSummariesMapLocal().catch(() => new Map()),
        backendService.iglesiaObligations({}),
      ]);

      let primaryError: string | undefined;
      let primaryCode: string | undefined;
      if (iglOblRes.ok) {
        const normIglObl = normalizeChurchObligations(iglOblRes.data);
        await saveOfficialReportsBatch({
          gestion: activeGestion || GLOBAL_IGLESIA_GESTION,
          iglesiaObligations: normIglObl,
        }).catch(() => {});
      } else {
        primaryError = iglOblRes.error || 'No se pudieron consultar las obligaciones de Iglesia.';
        primaryCode = iglOblRes.code;
      }

      const hasCachedSummaryFor = (g: GestionItem): boolean => {
        if (existingSummariesMap.has(g.id)) return true;
        if (g.anio) {
          for (const [k, s] of existingSummariesMap.entries()) {
            if (s.anio === g.anio) return true;
            const m = String(s.gestion || k).match(/\b(20\d{2}|19\d{2})\b/);
            if (m && Number(m[1]) === g.anio) return true;
          }
        }
        return false;
      };

      const individualIds = localGestiones
        .filter((g) => Boolean(g.id) && !isAllGestiones(g.id))
        .filter((g) => forceAll || !g.cerrada || !hasCachedSummaryFor(g))
        .map((g) => g.id);
      const verifiedAt = new Date().toISOString();

      // Fetch in small parallel batches of 4 to avoid saturating Apps Script
      for (let i = 0; i < individualIds.length; i += 4) {
        const batch = individualIds.slice(i, i + 4);
        await Promise.all(
          batch.map(async (gid) => {
            const res = await backendService.iglesiaSummary({ gestionId: gid });
            if (!res.ok) {
              failedGestiones.push({
                gestionId: gid,
                error: res.error || 'No se pudo consultar el resumen oficial de Iglesia.',
                code: res.code,
              });
              return;
            }
            const rawNorm = normalizeChurchSummary(res.data, gid);
            if (!rawNorm) {
              failedGestiones.push({
                gestionId: gid,
                error: 'Respuesta vacía o inválida de iglesia.summary.',
                code: 'INVALID_RESPONSE',
              });
              return;
            }
            await saveOfficialReportsBatch({
              gestion: gid,
              iglesiaSummary: { ...rawNorm, verifiedAt },
            });
            refreshedGestiones.push(gid);
          })
        );
      }

      const elapsedMs = Math.round((nowPerfMs() - t0) * 100) / 100;
      const allOk = iglOblRes.ok && failedGestiones.length === 0;
      const errMsg =
        primaryError ||
        (failedGestiones.length > 0
          ? `${failedGestiones[0].gestionId}: ${failedGestiones[0].error}`
          : undefined);
      const errCode = primaryCode || failedGestiones[0]?.code;

      recordPerfTiming({
        action: 'iglesia.verify',
        ok: allOk,
        backendMs: elapsedMs,
        localApplyMs: 0,
        uiUnblockMs: elapsedMs,
        timestamp: verifiedAt,
      });

      return {
        ok: allOk,
        verifiedAt: allOk ? verifiedAt : null,
        error: errMsg,
        code: errCode,
        refreshedGestiones,
        failedGestiones,
      };
    }

    const needSeparateActiveSummary = Boolean(
      activeGestion && targetGestion && activeGestion !== targetGestion
    );

    const [iglSumRes, activeSumRes, iglOblRes] = await Promise.all([
      targetGestion
        ? backendService.iglesiaSummary({ gestionId: targetGestion })
        : Promise.resolve(null),
      needSeparateActiveSummary
        ? backendService.iglesiaSummary({ gestionId: activeGestion })
        : Promise.resolve(null),
      backendService.iglesiaObligations({}),
    ]);

    const verifiedAt = new Date().toISOString();
    let normIglSum = null;
    if (targetGestion) {
      if (!iglSumRes || !iglSumRes.ok) {
        failedGestiones.push({
          gestionId: targetGestion,
          error: iglSumRes?.error || 'No se pudo consultar el resumen oficial de Iglesia.',
          code: iglSumRes?.code,
        });
      } else {
        const parsed = normalizeChurchSummary(iglSumRes.data, targetGestion);
        if (parsed) {
          normIglSum = { ...parsed, verifiedAt };
          refreshedGestiones.push(targetGestion);
        } else {
          failedGestiones.push({
            gestionId: targetGestion,
            error: 'Respuesta vacía o inválida de iglesia.summary.',
            code: 'INVALID_RESPONSE',
          });
        }
      }
    }

    let normActiveSum = null;
    if (needSeparateActiveSummary && activeGestion) {
      if (!activeSumRes || !activeSumRes.ok) {
        failedGestiones.push({
          gestionId: activeGestion,
          error: activeSumRes?.error || 'No se pudo consultar el resumen de la gestión activa.',
          code: activeSumRes?.code,
        });
      } else {
        const parsed = normalizeChurchSummary(activeSumRes.data, activeGestion);
        if (parsed) {
          normActiveSum = { ...parsed, verifiedAt };
          refreshedGestiones.push(activeGestion);
        }
      }
    }

    const normIglObl = iglOblRes.ok ? normalizeChurchObligations(iglOblRes.data) : undefined;

    if (normIglSum || normIglObl !== undefined) {
      await saveOfficialReportsBatch({
        gestion: targetGestion || GLOBAL_IGLESIA_GESTION,
        iglesiaSummary: normIglSum,
        iglesiaObligations: normIglObl,
      });
    }
    if (normActiveSum && activeGestion) {
      await saveOfficialReportsBatch({
        gestion: activeGestion,
        iglesiaSummary: normActiveSum,
      });
    }

    const elapsedMs = Math.round((nowPerfMs() - t0) * 100) / 100;
    const targetOk = !targetGestion || Boolean(normIglSum);
    const allOk = targetOk && iglOblRes.ok && failedGestiones.length === 0;
    const errorMsg = !targetOk
      ? failedGestiones.find((f) => f.gestionId === targetGestion)?.error
      : !iglOblRes.ok
        ? iglOblRes.error || 'No se pudieron consultar las obligaciones de Iglesia.'
        : failedGestiones[0]?.error;
    const errorCode = !targetOk
      ? failedGestiones.find((f) => f.gestionId === targetGestion)?.code
      : !iglOblRes.ok
        ? iglOblRes.code
        : failedGestiones[0]?.code;

    recordPerfTiming({
      action: 'iglesia.verify',
      ok: allOk,
      backendMs: elapsedMs,
      localApplyMs: 0,
      uiUnblockMs: elapsedMs,
      timestamp: verifiedAt,
    });

    return {
      ok: allOk,
      verifiedAt: allOk ? verifiedAt : null,
      error: errorMsg,
      code: errorCode,
      refreshedGestiones,
      failedGestiones,
    };
  })().finally(() => {
    inFlightChurchRefreshes.delete(dedupeKey);
  });

  inFlightChurchRefreshes.set(dedupeKey, run);
  return run;
}

async function performSyncPass(
  isFirstDownloadUi: boolean,
  options?: { skipPostReportRefresh?: boolean }
): Promise<SyncRunResult> {
  const myEpoch = syncEpoch;
  if (!isVaultUnlocked()) {
    return { ok: false, error: 'Bóveda local bloqueada.' };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    emitStatus({ status: 'offline', online: false, initialSyncInProgress: false, progress: null });
    return { ok: false, error: 'Sin conexión a Internet.' };
  }

  emitStatus({
    status: 'syncing',
    online: true,
    initialSyncInProgress: isFirstDownloadUi,
    progress: isFirstDownloadUi ? { percent: 5, stepKey: 'manifest' } : null,
  });

  try {
    if (pendingAuthPromise) {
      await pendingAuthPromise.catch(() => {});
    }
    if (!isVaultUnlocked()) {
      return { ok: false, error: 'Bóveda local bloqueada.' };
    }
    await ensureLocalNormalizationUpToDate();
    const vaultStatus = await getVaultStatus();
    const needsFullV2Snapshot = vaultStatus.syncProtocolVersion !== 2;
    const pendingRefreshSet = new Set<SyncEntityName>(vaultStatus.pendingEntityRefresh || []);

    for (let attempt = 1; attempt <= MAX_RESTART_ATTEMPTS; attempt++) {
      try {
        // 1. Fetch manifest
        const manifestRes = await backendService.syncManifest();
        if (!manifestRes.ok) {
          throw new Error(manifestRes.error || 'No se pudo obtener sync.manifest.');
        }

        const manifest = normalizeManifest(manifestRes.data);
        const backendVersion = manifestRes.version ?? manifest.version ?? null;
        const serverGeneralRev = normalizeRevision(manifest.revision);

        // 2. Fast exit if general revision did not change on an already-migrated v2 store
        if (
          !needsFullV2Snapshot &&
          pendingRefreshSet.size === 0 &&
          vaultStatus.generalRevision === serverGeneralRev
        ) {
          if (myEpoch !== syncEpoch) {
            return { ok: false, error: 'SYNC_SUPERSEDED_BY_RESTORE' };
          }
          await recordSyncNoChanges({
            fechaServidor: manifest.fechaServidor ?? null,
            backendVersion,
          });
          const liveCounts = await countLocalSyncEntities();
          consecutiveErrors = 0;
          clearBackoffTimer();
          emitStatus({
            status: 'synced',
            online: true,
            lastSyncAt: new Date().toISOString(),
            lastSyncError: null,
            generalRevision: serverGeneralRev,
            fechaServidor: manifest.fechaServidor ?? null,
            entityCounts: liveCounts,
            initialSyncInProgress: false,
            progress: null,
          });
          return { ok: true, noChanges: true };
        }

        if (needsFullV2Snapshot) {
          // 3. FIRST FULL DOWNLOAD (or v1 -> v2 migration without erasing v1 before commit)
          const downloadedEntities = {} as Record<SyncEntityName, SyncRawRecord[]>;
          const downloadedRevisions: Partial<Record<SyncEntityName, string>> = {};

          for (let i = 0; i < SYNC_ENTITIES.length; i++) {
            const entidad = SYNC_ENTITIES[i];
            const entry = manifest.entidades[entidad] || { revision: '', total: 0 };
            const entRev = normalizeRevision(entry.revision);
            const entTotal = entry.total;
            const basePct = 10 + Math.round((i / SYNC_ENTITIES.length) * 76);

            if (isFirstDownloadUi) {
              emitStatus({
                progress: {
                  percent: basePct,
                  stepKey: 'snapshot',
                  detail: entidad,
                },
              });
            }

            downloadedEntities[entidad] = await downloadEntitySnapshot(
              entidad,
              entRev,
              entTotal,
              (count, total) => {
                if (isFirstDownloadUi && total > 0) {
                  emitStatus({
                    progress: {
                      percent: Math.min(86, basePct + Math.round((count / total) * 6)),
                      stepKey: 'snapshot',
                      detail: `${entidad} (${count}/${total})`,
                    },
                  });
                }
              }
            );
            downloadedRevisions[entidad] = entRev;
          }

          // Re-verify manifest BEFORE atomic commit so no cross-entity drift can occur
          if (isFirstDownloadUi) {
            emitStatus({ progress: { percent: 90, stepKey: 'verificando' } });
          }

          const verifyRes = await backendService.syncManifest();
          if (!verifyRes.ok) {
            throw new Error(verifyRes.error || 'Error verificando el manifiesto final.');
          }
          const verifyManifest = normalizeManifest(verifyRes.data);

          for (const entidad of SYNC_ENTITIES) {
            const verifyRev = normalizeRevision(verifyManifest.entidades[entidad]?.revision);
            if (verifyRev !== downloadedRevisions[entidad]) {
              throw new RestartSyncError(
                `La entidad ${entidad} cambió durante la descarga inicial. Reiniciando sincronización.`
              );
            }
          }

          if (myEpoch !== syncEpoch) {
            return { ok: false, error: 'SYNC_SUPERSEDED_BY_RESTORE' };
          }

          if (isFirstDownloadUi) {
            emitStatus({ progress: { percent: 95, stepKey: 'guardando' } });
          }

          await commitV2FullSnapshotAtomically({
            backendVersion,
            fechaServidor: verifyManifest.fechaServidor ?? manifest.fechaServidor ?? null,
            generalRevision: normalizeRevision(verifyManifest.revision),
            configRevision: verifyManifest.configuracion
              ? normalizeRevision(verifyManifest.configuracion.revision)
              : manifest.configuracion
                ? normalizeRevision(manifest.configuracion.revision)
                : null,
            configData: verifyManifest.configuracion?.datos ?? manifest.configuracion?.datos ?? null,
            entityRevisions: downloadedRevisions,
            entities: downloadedEntities,
          });

          const liveCounts = await countLocalSyncEntities();
          consecutiveErrors = 0;
          clearBackoffTimer();
          emitStatus({
            status: 'synced',
            online: true,
            lastSyncAt: new Date().toISOString(),
            lastSyncError: null,
            generalRevision: normalizeRevision(verifyManifest.revision),
            fechaServidor: verifyManifest.fechaServidor ?? manifest.fechaServidor ?? null,
            entityCounts: liveCounts,
            initialSyncInProgress: false,
            progress: null,
          });
          invalidateAccountingDatasetCache();

          return { ok: true };
        }

        // 4. INCREMENTAL SYNC (only modified entities via sync.changes, or snapshot if flagged for refresh)
        const modifiedEntities: SyncEntityName[] = [];
        for (const entidad of SYNC_ENTITIES) {
          const serverRev = normalizeRevision(manifest.entidades[entidad]?.revision);
          const localRev = normalizeRevision(vaultStatus.entityRevisions[entidad]);
          if (pendingRefreshSet.has(entidad) || serverRev !== localRev) {
            modifiedEntities.push(entidad);
          }
        }

        const serverConfigRev = manifest.configuracion
          ? normalizeRevision(manifest.configuracion.revision)
          : null;
        const configChanged =
          serverConfigRev !== null && serverConfigRev !== normalizeRevision(vaultStatus.configRevision);

        // Parallel incremental download across modified entities
        const patches: V2EntityPatch[] = await Promise.all(
          modifiedEntities.map(async (entidad): Promise<V2EntityPatch> => {
            const entry = manifest.entidades[entidad] || { revision: '', total: 0 };
            const serverRev = normalizeRevision(entry.revision);
            if (pendingRefreshSet.has(entidad)) {
              const snapshotRecords = await downloadEntitySnapshot(entidad, serverRev, entry.total);
              return {
                entidad,
                revision: serverRev,
                mode: 'snapshot',
                snapshotRecords,
                expectedTotal: entry.total,
              };
            }
            return downloadEntityChanges(entidad, serverRev, entry.total);
          })
        );

        // Skip redundant 2nd sync.manifest roundtrip unless multiple entities fell back to snapshot
        let finalManifest = manifest;
        const needsVerifyManifest =
          patches.length > 1 && patches.some((p) => p.mode === 'snapshot');
        if (needsVerifyManifest) {
          const verifyRes = await backendService.syncManifest();
          if (!verifyRes.ok) {
            throw new Error(verifyRes.error || 'Error verificando el manifiesto incremental.');
          }
          finalManifest = normalizeManifest(verifyRes.data);
          for (const patch of patches) {
            const verifyRev = normalizeRevision(finalManifest.entidades[patch.entidad]?.revision);
            if (verifyRev !== patch.revision) {
              throw new RestartSyncError(
                `La entidad ${patch.entidad} cambió durante la actualización incremental.`
              );
            }
          }
        }

        const manifestEntityRevisions: Partial<Record<SyncEntityName, string>> = {};
        for (const ent of SYNC_ENTITIES) {
          manifestEntityRevisions[ent] = normalizeRevision(finalManifest.entidades[ent]?.revision);
        }
        const finalConfigRev = finalManifest.configuracion
          ? normalizeRevision(finalManifest.configuracion.revision)
          : serverConfigRev;

        if (myEpoch !== syncEpoch) {
          return { ok: false, error: 'SYNC_SUPERSEDED_BY_RESTORE' };
        }

        await commitV2IncrementalAtomically({
          backendVersion,
          fechaServidor: finalManifest.fechaServidor ?? manifest.fechaServidor ?? null,
          generalRevision: normalizeRevision(finalManifest.revision),
          configRevision: configChanged ? serverConfigRev : undefined,
          configData: configChanged ? manifest.configuracion?.datos ?? null : undefined,
          manifestEntityRevisions,
          expectedConfigRevision: finalConfigRev,
          patches,
        });

        if (patches.length > 0 || configChanged) {
          invalidateAccountingDatasetCache();
        }

        const updatedStatus = await getVaultStatus();
        const liveCounts = await countLocalSyncEntities();
        consecutiveErrors = 0;
        clearBackoffTimer();
        emitStatus({
          status: 'synced',
          online: true,
          lastSyncAt: new Date().toISOString(),
          lastSyncError: null,
          generalRevision: updatedStatus.generalRevision,
          fechaServidor: finalManifest.fechaServidor ?? manifest.fechaServidor ?? null,
          entityCounts: liveCounts,
          initialSyncInProgress: false,
          progress: null,
        });

        return { ok: true };
      } catch (innerErr) {
        if (innerErr instanceof RestartSyncError && attempt < MAX_RESTART_ATTEMPTS) {
          continue;
        }
        throw innerErr;
      }
    }

    throw new Error('No se pudo completar una sincronización consistente tras varios intentos.');
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error durante la sincronización.';
    await recordSyncError(message).catch(() => {});
    const online = typeof navigator === 'undefined' ? true : navigator.onLine;
    consecutiveErrors += 1;
    emitStatus({
      status: online ? 'error' : 'offline',
      online,
      lastSyncError: message,
      initialSyncInProgress: false,
      progress: null,
    });
    if (online && !isFirstDownloadUi) {
      scheduleProgressiveRetry();
    }
    return { ok: false, error: message };
  }
}

async function performSelectiveSyncPass(
  targetEntities: SyncEntityName[],
  options?: { skipPostReportRefresh?: boolean; syncConfig?: boolean }
): Promise<SyncRunResult> {
  const myEpoch = syncEpoch;
  if (!isVaultUnlocked()) {
    return { ok: false, error: 'Bóveda local bloqueada.' };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    emitStatus({ status: 'offline', online: false, initialSyncInProgress: false, progress: null });
    return { ok: false, error: 'Sin conexión a Internet.' };
  }

  const targetSet = new Set<SyncEntityName>(targetEntities);
  if (targetSet.size === 0) {
    return { ok: true, noChanges: true };
  }

  emitStatus({
    status: 'syncing',
    online: true,
    initialSyncInProgress: false,
    progress: null,
  });

  try {
    if (pendingAuthPromise) {
      await pendingAuthPromise.catch(() => {});
    }
    if (!isVaultUnlocked()) {
      return { ok: false, error: 'Bóveda local bloqueada.' };
    }
    await ensureLocalNormalizationUpToDate();
    const vaultStatus = await getVaultStatus();
    if (vaultStatus.syncProtocolVersion !== 2) {
      return performSyncPass(false, { skipPostReportRefresh: options?.skipPostReportRefresh });
    }

    const pendingRefreshSet = new Set<SyncEntityName>(vaultStatus.pendingEntityRefresh || []);

    for (let attempt = 1; attempt <= MAX_RESTART_ATTEMPTS; attempt++) {
      try {
        const manifestRes = await backendService.syncManifest();
        if (!manifestRes.ok) {
          throw new Error(manifestRes.error || 'No se pudo obtener sync.manifest.');
        }

        const manifest = normalizeManifest(manifestRes.data);
        const backendVersion = manifestRes.version ?? manifest.version ?? null;

        const modifiedTargetEntities: SyncEntityName[] = [];
        for (const entidad of targetSet) {
          const serverRev = normalizeRevision(manifest.entidades[entidad]?.revision);
          const localRev = normalizeRevision(vaultStatus.entityRevisions[entidad]);
          if (pendingRefreshSet.has(entidad) || serverRev !== localRev) {
            modifiedTargetEntities.push(entidad);
          }
        }

        const serverConfigRev = manifest.configuracion
          ? normalizeRevision(manifest.configuracion.revision)
          : null;
        const shouldSyncConfig =
          options?.syncConfig !== false &&
          serverConfigRev !== null &&
          serverConfigRev !== normalizeRevision(vaultStatus.configRevision);

        if (modifiedTargetEntities.length === 0 && !shouldSyncConfig) {
          await recordSyncNoChanges({
            fechaServidor: manifest.fechaServidor ?? null,
            backendVersion,
          });
          const liveCounts = await countLocalSyncEntities();
          consecutiveErrors = 0;
          clearBackoffTimer();
          emitStatus({
            status: 'synced',
            online: true,
            lastSyncAt: new Date().toISOString(),
            lastSyncError: null,
            fechaServidor: manifest.fechaServidor ?? null,
            entityCounts: liveCounts,
            initialSyncInProgress: false,
            progress: null,
          });
          return { ok: true, noChanges: true };
        }

        const patches: V2EntityPatch[] = await Promise.all(
          modifiedTargetEntities.map(async (entidad): Promise<V2EntityPatch> => {
            const entry = manifest.entidades[entidad] || { revision: '', total: 0 };
            const serverRev = normalizeRevision(entry.revision);
            if (pendingRefreshSet.has(entidad)) {
              const snapshotRecords = await downloadEntitySnapshot(entidad, serverRev, entry.total);
              return {
                entidad,
                revision: serverRev,
                mode: 'snapshot',
                snapshotRecords,
                expectedTotal: entry.total,
              };
            }
            return downloadEntityChanges(entidad, serverRev, entry.total);
          })
        );

        // Skip redundant 2nd sync.manifest roundtrip unless multiple entities required full snapshot
        let finalManifest = manifest;
        const needsVerifyManifest =
          patches.length > 1 && patches.some((p) => p.mode === 'snapshot');
        if (needsVerifyManifest) {
          const verifyRes = await backendService.syncManifest();
          if (!verifyRes.ok) {
            throw new Error(verifyRes.error || 'Error verificando el manifiesto selectivo.');
          }
          finalManifest = normalizeManifest(verifyRes.data);
          for (const patch of patches) {
            const verifyRev = normalizeRevision(finalManifest.entidades[patch.entidad]?.revision);
            if (verifyRev !== patch.revision) {
              throw new RestartSyncError(
                `La entidad ${patch.entidad} cambió durante la sincronización selectiva.`
              );
            }
          }
        }

        const manifestEntityRevisions: Partial<Record<SyncEntityName, string>> = {};
        for (const ent of SYNC_ENTITIES) {
          manifestEntityRevisions[ent] = normalizeRevision(finalManifest.entidades[ent]?.revision);
        }
        const finalConfigRev = finalManifest.configuracion
          ? normalizeRevision(finalManifest.configuracion.revision)
          : serverConfigRev;

        if (myEpoch !== syncEpoch) {
          return { ok: false, error: 'SYNC_SUPERSEDED_BY_RESTORE' };
        }

        await commitV2IncrementalAtomically({
          backendVersion,
          fechaServidor: finalManifest.fechaServidor ?? manifest.fechaServidor ?? null,
          generalRevision: normalizeRevision(finalManifest.revision),
          configRevision: shouldSyncConfig ? (finalConfigRev ?? serverConfigRev) : undefined,
          configData: shouldSyncConfig
            ? (finalManifest.configuracion?.datos ?? manifest.configuracion?.datos ?? null)
            : undefined,
          manifestEntityRevisions,
          expectedConfigRevision: finalConfigRev,
          patches,
        });

        if (patches.length > 0 || shouldSyncConfig) {
          invalidateAccountingDatasetCache();
        }

        const updatedStatus = await getVaultStatus();
        const liveCounts = await countLocalSyncEntities();
        consecutiveErrors = 0;
        clearBackoffTimer();
        emitStatus({
          status: 'synced',
          online: true,
          lastSyncAt: new Date().toISOString(),
          lastSyncError: null,
          generalRevision: updatedStatus.generalRevision,
          fechaServidor: finalManifest.fechaServidor ?? manifest.fechaServidor ?? null,
          entityCounts: liveCounts,
          initialSyncInProgress: false,
          progress: null,
        });

        return { ok: true };
      } catch (innerErr) {
        if (innerErr instanceof RestartSyncError && attempt < MAX_RESTART_ATTEMPTS) {
          continue;
        }
        throw innerErr;
      }
    }

    throw new Error('No se pudo completar la sincronización selectiva.');
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error durante la sincronización selectiva.';
    await recordSyncError(message).catch(() => {});
    const online = typeof navigator === 'undefined' ? true : navigator.onLine;
    consecutiveErrors += 1;
    emitStatus({
      status: online ? 'error' : 'offline',
      online,
      lastSyncError: message,
      initialSyncInProgress: false,
      progress: null,
    });
    if (online) {
      scheduleProgressiveRetry();
    }
    return { ok: false, error: message };
  }
}

export async function syncSelectiveEntities(
  entidades: SyncEntityName[],
  reason: 'mutation' | 'manual' | 'background' = 'mutation',
  options?: { skipPostReportRefresh?: boolean; syncConfig?: boolean }
): Promise<SyncRunResult> {
  if (restoreLockActive) {
    return { ok: false, error: 'Restauración en curso.' };
  }

  if (!isVaultUnlocked()) {
    return { ok: false, error: 'Bóveda bloqueada.' };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    emitStatus({ status: 'offline', online: false });
    return { ok: false, error: 'Sin conexión a Internet.' };
  }

  if (reason === 'mutation' || reason === 'manual') {
    clearBackoffTimer();
  }

  if (activeSyncPromise) {
    for (const ent of entidades) {
      queuedSelectiveEntities.add(ent);
    }
    if (options?.syncConfig !== false) {
      queuedSelectiveSyncConfig = true;
    }
    if (!queuedSelectivePromise) {
      const inFlight = activeSyncPromise;
      queuedSelectivePromise = inFlight
        .catch(() => ({ ok: false }))
        .then(() => {
          const merged = Array.from(queuedSelectiveEntities);
          const mergedSyncConfig = queuedSelectiveSyncConfig;
          queuedSelectiveEntities.clear();
          queuedSelectiveSyncConfig = false;
          queuedSelectivePromise = null;
          if (restoreLockActive) {
            return { ok: false, error: 'Restauración en curso.' };
          }
          if (merged.length === 0) {
            return { ok: true, noChanges: true };
          }
          return syncSelectiveEntities(merged, reason, {
            skipPostReportRefresh: true,
            syncConfig: mergedSyncConfig,
          });
        });
    }
    return queuedSelectivePromise;
  }

  const run = performSelectiveSyncPass(entidades, options).finally(() => {
    activeSyncPromise = null;
  });

  activeSyncPromise = run;
  return run;
}

export async function triggerSync(options?: {
  isFirstDownload?: boolean;
  reason?: 'open' | 'visibility' | 'online' | 'interval' | 'manual' | 'mutation' | 'retry';
  bypassRestoreLock?: boolean;
  skipPostReportRefresh?: boolean;
}): Promise<SyncRunResult> {
  if (restoreLockActive && !options?.bypassRestoreLock) {
    return { ok: false, error: 'Restauración en curso.' };
  }

  if (!isVaultUnlocked()) {
    return { ok: false, error: 'Bóveda bloqueada.' };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    emitStatus({ status: 'offline', online: false });
    return { ok: false, error: 'Sin conexión a Internet.' };
  }

  if (options?.reason === 'manual' || options?.reason === 'online' || options?.reason === 'mutation') {
    clearBackoffTimer();
  }

  // Deduplicate simultaneous sync requests, but guarantee post-mutation callers await a fresh sync pass
  if (activeSyncPromise) {
    if (options?.bypassRestoreLock) {
      await activeSyncPromise.catch(() => ({ ok: false }));
    } else if (options?.reason === 'mutation') {
      if (!queuedMutationSyncPromise) {
        const inFlight = activeSyncPromise;
        queuedMutationSyncPromise = inFlight
          .catch(() => ({ ok: false }))
          .then(() => {
            queuedMutationSyncPromise = null;
            return triggerSync({
              reason: 'mutation',
              skipPostReportRefresh: options?.skipPostReportRefresh,
            });
          });
      }
      return queuedMutationSyncPromise;
    } else {
      return activeSyncPromise;
    }
  }

  const run = performSyncPass(Boolean(options?.isFirstDownload), {
    skipPostReportRefresh: options?.skipPostReportRefresh,
  }).finally(() => {
    activeSyncPromise = null;
  });

  activeSyncPromise = run;
  return run;
}

export interface BackupRestoreFlowResult {
  status: 'success' | 'revision_changed' | 'unknown' | 'error';
  data?: BackupRestoreResult;
  resyncOk?: boolean;
  resyncError?: string;
  error?: string;
}

function isRevisionConflictResponse(code?: string, error?: string): boolean {
  const c = (code || '').toUpperCase();
  const msg = (error || '').toLowerCase();
  return (
    c.includes('REVISION') ||
    c.includes('CONFLICT') ||
    c === 'STALE_DATA' ||
    msg.includes('revisión') ||
    msg.includes('revision') ||
    msg.includes('cambiado') ||
    msg.includes('modificad')
  );
}

function isUnknownNetworkOutcome(code?: string): boolean {
  const c = (code || '').toUpperCase();
  return c === 'NETWORK_ERROR' || c === 'UPSTREAM_TIMEOUT' || c === 'UPSTREAM_UNREACHABLE';
}

/**
 * Forces a clean full snapshot rebuild of the local encrypted vault after a backup restore
 * (or when verifying server state after an unknown restore outcome).
 */
export async function forceFullResyncAfterRestore(): Promise<SyncRunResult> {
  syncEpoch += 1;
  await invalidateLocalAccountingForRestore();
  const syncRes = await triggerSync({
    isFirstDownload: true,
    reason: 'manual',
    bypassRestoreLock: true,
  });
  if (syncRes.ok) {
    invalidateAccountingDatasetCache();
    const ts = new Date().toISOString();
    broadcastRestoreInvalidation(ts);
    notifyRestoreCompleted('local', ts);
  }
  return syncRes;
}

/**
 * Executes the server backup restore strictly once (ZERO automatic retry),
 * locking all client mutations and superseding any concurrent background syncs
 * until the post-restore full synchronization completes.
 */
export async function executeBackupRestoreFlow(params: {
  archivo: BackupExportPayload;
  revisionActual: string | number;
  onStageChange?: (stage: 'restoring' | 'resyncing') => void;
}): Promise<BackupRestoreFlowResult> {
  if (restoreLockActive) {
    return {
      status: 'error',
      error: 'Ya hay una restauración en curso.',
    };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      status: 'error',
      error: 'Esta operación requiere conexión a Internet.',
    };
  }

  setRestoreLock(true);
  params.onStageChange?.('restoring');

  // CRITICAL: Single non-retried call to backup.restore
  const res = await backendService.backupRestore({
    archivo: params.archivo,
    confirmacion: 'RESTAURAR',
    revisionActual: params.revisionActual,
  });

  if (!res.ok) {
    if (isUnknownNetworkOutcome(res.code)) {
      // Outcome is UNKNOWN: keep restore lock active until user verifies server status
      return {
        status: 'unknown',
        error: res.error,
      };
    }
    setRestoreLock(false);
    if (isRevisionConflictResponse(res.code, res.error)) {
      return {
        status: 'revision_changed',
        error: res.error,
      };
    }
    return {
      status: 'error',
      error: res.error,
    };
  }

  // Restore confirmed on server: invalidate local encrypted cache and run full snapshot sync
  params.onStageChange?.('resyncing');
  const syncRes = await forceFullResyncAfterRestore();
  setRestoreLock(false);

  return {
    status: 'success',
    data: res.data,
    resyncOk: syncRes.ok,
    resyncError: syncRes.error,
  };
}

export async function verifyServerStateAfterUnknownRestore(): Promise<SyncRunResult> {
  const syncRes = await forceFullResyncAfterRestore();
  setRestoreLock(false);
  return syncRes;
}

export async function fetchAndCacheMayorAccount(
  gestion: string,
  cuentaCodigo: string
): Promise<{ ok: boolean; data?: LedgerData | null; error?: string }> {
  if (!cuentaCodigo) return { ok: true, data: null };
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, error: 'Sin conexión a Internet.' };
  }
  const res = await backendService.reportesMayor({
    cuenta: cuentaCodigo,
    gestion: gestion || undefined,
  });
  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  const normalized = normalizeLedgerData(res.data);
  if (normalized && isVaultUnlocked()) {
    await saveCachedReport('mayor', gestion, normalized, cuentaCodigo);
  }
  return { ok: true, data: normalized };
}

export async function fetchServerIglesiaList(
  gestion?: string
): Promise<{ ok: boolean; data?: ChurchRecordItem[]; error?: string; code?: string }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, error: 'Sin conexión a Internet.', code: 'OFFLINE' };
  }
  const cleanGestion = gestion && !isAllGestiones(gestion) ? gestion : undefined;
  const res = await backendService.iglesiaList({
    gestionId: cleanGestion,
    gestion: cleanGestion,
    soloActivos: true,
  });
  if (!res.ok) {
    return { ok: false, error: res.error, code: res.code };
  }
  return { ok: true, data: normalizeChurchRecords(res.data, cleanGestion || '') };
}

export async function fetchAsientoDetail(id: string, gestion?: string) {
  return backendService.contabilidadGet({ id, asientoId: id, gestion });
}

export async function fetchCuentaDetail(id: string) {
  return backendService.cuentasGet({ id });
}

export async function previewAsiento(payload: Record<string, unknown>) {
  return backendService.contabilidadPreview(payload);
}

export async function fetchConciliacionList(
  filters: { cuentaId?: string; gestionId?: string } = {}
): Promise<{ ok: boolean; data?: ConciliacionItem[]; error?: string }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, error: 'Sin conexión a Internet.' };
  }
  const gestionId =
    filters.gestionId && !isAllGestiones(filters.gestionId) ? filters.gestionId : undefined;
  const res = await backendService.conciliacionList({
    ...(filters.cuentaId ? { cuentaId: filters.cuentaId } : {}),
    ...(gestionId ? { gestionId } : {}),
  });
  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  const list = normalizeConciliacionesList(res.data, gestionId || '');
  if (list.length > 0 && isVaultUnlocked()) {
    await upsertConciliacionesListCacheLocal(list).catch(() => {});
  }
  return { ok: true, data: list };
}

export async function fetchConciliacionDetail(
  id: string
): Promise<{
  ok: boolean;
  conciliacion?: ConciliacionItem | null;
  detalles?: ConciliacionDetalleItem[];
  error?: string;
}> {
  if (!id) return { ok: false, error: 'ID de conciliación requerido.' };
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, error: 'Sin conexión a Internet.' };
  }
  const res = await backendService.conciliacionGet({ id });
  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  const { conciliacion, detalles } = normalizeConciliacionDetalle(res.data, id);
  if (isVaultUnlocked() && (conciliacion || detalles.length > 0)) {
    await upsertConciliacionCacheLocal(conciliacion, detalles, { replaceDetails: true }).catch(() => {});
  }
  return { ok: true, conciliacion, detalles };
}

export async function previewHistorico(payload: {
  id: string;
  version: string | number;
  changes?: Record<string, unknown>;
  eliminar?: boolean;
}) {
  return backendService.historicoPreview(payload);
}

export async function fetchRecurrentesBundle(): Promise<{
  ok: boolean;
  data?: RecurrentesBundleData;
  error?: string;
}> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, error: 'Sin conexión a Internet.' };
  }
  const res = await backendService.recurrentesList({});
  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  return { ok: true, data: normalizeRecurrentesBundle(res.data) };
}

export async function fetchTcStatus(): Promise<{
  ok: boolean;
  data?: ExchangeRateInfo | null;
  error?: string;
}> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, error: 'Sin conexión a Internet.' };
  }
  const res = await backendService.tcGet({});
  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  const normalized = normalizeTc(res.data);
  if (normalized && isVaultUnlocked()) {
    const patch: Record<string, unknown> = {};
    if (normalized.valor !== null) {
      patch.tc = normalized.valor;
      patch.TC_Vigente = normalized.valor;
    }
    if (normalized.fecha) {
      patch.fechaTc = normalized.fecha;
      patch.Fecha_TC = normalized.fecha;
    }
    if (normalized.modo) {
      patch.modo = normalized.modo;
      patch.modoTc = normalized.modo;
      patch.Modo_TC = normalized.modo;
    }
    if (Object.keys(patch).length > 0) {
      await patchBackendConfigLocal(patch).catch(() => {});
    }
  }
  return { ok: true, data: normalized };
}

export async function fetchBcbQuote(): Promise<{
  ok: boolean;
  data?: BcbQuoteInfo;
  error?: string;
}> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, error: 'Sin conexión a Internet.' };
  }
  const res = await backendService.bcbGet({});
  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  const quote = normalizeBcbQuote(res.data);
  if (!quote.disponible || quote.tc === null || quote.tc <= 0) {
    return { ok: false, data: quote, error: quote.mensaje || 'Cotización BCB no disponible.' };
  }
  return { ok: true, data: quote };
}

export async function simulateTcImpact(payload: {
  tc: number;
  fecha: string;
  tcActual?: number | null;
  fechaActual?: string;
}): Promise<{
  ok: boolean;
  data?: TcSimulationResult;
  error?: string;
}> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, error: 'Sin conexión a Internet.' };
  }
  const res = await backendService.tcSimulate({ tc: payload.tc, fecha: payload.fecha });
  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  const sim = normalizeTcSimulation(res.data, {
    tcActual: payload.tcActual,
    fechaActual: payload.fechaActual,
    tcNuevo: payload.tc,
    fechaNueva: payload.fecha,
  });
  return { ok: true, data: sim };
}

export async function fetchTcHistory(): Promise<{
  ok: boolean;
  data?: ExchangeRateInfo[];
  error?: string;
}> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, error: 'Sin conexión a Internet.' };
  }
  const res = await backendService.tcHistory({});
  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  const items = normalizeTcHistory(res.data)
    .sort((a, b) => b.fecha.localeCompare(a.fecha))
    .map((x) => x.info);
  return { ok: true, data: items };
}

export async function fetchGestionClosePreview(payload: {
  gestionId: string;
  gestionNombre?: string;
  tcCierre?: number | null;
  contabilizarDiferencias?: boolean;
  signal?: AbortSignal;
}): Promise<{
  ok: boolean;
  data?: GestionClosePreviewData;
  error?: string;
  code?: string;
  details?: string;
}> {
  if (!payload.gestionId) {
    return { ok: false, error: 'Gestión requerida.' };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, error: 'Sin conexión a Internet.' };
  }
  const res = await backendService.gestionesPreviewClose(
    {
      gestionId: payload.gestionId,
      tcCierre: payload.tcCierre,
      contabilizarDiferencias: payload.contabilizarDiferencias,
    },
    payload.signal ? { signal: payload.signal } : undefined
  );
  if (!res.ok) {
    return {
      ok: false,
      error: res.error,
      code: res.code,
      details: res.details,
    };
  }
  const normalized = normalizeGestionClosePreview(res.data, {
    gestionId: payload.gestionId,
    gestionNombre: payload.gestionNombre,
    tcSolicitado: payload.tcCierre,
    contabilizarDiferenciasSolicitado: payload.contabilizarDiferencias,
  });
  return { ok: true, data: normalized };
}

export interface GestionTimeoutRecoveryResult {
  status: 'confirmed_applied' | 'not_applied' | 'pending_confirmation';
  gestiones?: GestionItem[];
  nextActiveGestionId?: string;
  nextActiveGestionNombre?: string;
  error?: string;
}

export function isGestionTimeoutOrUncertainError(code?: string, message?: string): boolean {
  const c = (code || '').toUpperCase();
  if (c === 'UPSTREAM_TIMEOUT' || c === 'TIMEOUT' || c === 'NETWORK_ERROR' || c === 'UPSTREAM_UNREACHABLE') {
    return true;
  }
  const m = (message || '').toLowerCase();
  return m.includes('tardó demasiado') || m.includes('timeout') || m.includes('tiempo de espera');
}

function resolveBestActiveGestionFromList(
  gestiones: GestionItem[],
  excludeId?: string
): GestionItem | null {
  const candidates = excludeId ? gestiones.filter((g) => g.id !== excludeId) : gestiones;
  if (candidates.length === 0) return null;
  return (
    candidates.find((g) => g.activa && !g.cerrada) ||
    candidates.find((g) => g.activa) ||
    [...candidates]
      .filter((g) => !g.cerrada)
      .sort((a, b) => (b.anio ?? 0) - (a.anio ?? 0) || b.id.localeCompare(a.id))[0] ||
    [...candidates].sort((a, b) => (b.anio ?? 0) - (a.anio ?? 0) || b.id.localeCompare(a.id))[0] ||
    null
  );
}

/**
 * Verifies the real state of a fiscal year on the server after a timeout or uncertain network error,
 * before allowing any retry. If the operation already completed on the server, reconciles local state.
 */
export async function verifyGestionLifecycleAfterTimeout(params: {
  gestionId: string;
  operation: 'create' | 'close' | 'reopen' | 'delete';
}): Promise<GestionTimeoutRecoveryResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      status: 'pending_confirmation',
      error: 'Sin conexión a Internet para verificar el estado real en el servidor.',
    };
  }

  const listRes = await backendService.gestionesList();
  if (!listRes.ok) {
    return {
      status: 'pending_confirmation',
      error: listRes.error || 'No se pudo consultar el estado real en el servidor.',
    };
  }

  const serverGestiones = normalizeGestiones(listRes.data);
  const target = serverGestiones.find(
    (g) =>
      g.id === params.gestionId ||
      g.nombre === params.gestionId ||
      (g.anio !== null && g.anio !== undefined && String(g.anio) === params.gestionId)
  );

  const applied =
    params.operation === 'create'
      ? Boolean(target)
      : params.operation === 'close'
        ? Boolean(target?.cerrada)
        : params.operation === 'reopen'
          ? Boolean(target && !target.cerrada)
          : !target;

  if (!applied) {
    return {
      status: 'not_applied',
      gestiones: serverGestiones,
    };
  }

  // Operation ALREADY succeeded on the server: reconcile local storage cleanly without repeating mutation
  invalidateAccountingDatasetCache();
  await invalidateCachedReportsLocal().catch(() => {});

  if (params.operation === 'create') {
    await syncSelectiveEntities(['gestiones'], 'mutation', {
      skipPostReportRefresh: true,
      syncConfig: false,
    }).catch(() => {});
    return {
      status: 'confirmed_applied',
      gestiones: serverGestiones,
    };
  }

  if (params.operation === 'delete') {
    await deleteSyncEntityRecordLocal('gestiones', params.gestionId).catch(() => {});
    await purgeGestionCacheLocal(params.gestionId).catch(() => {});
    await syncSelectiveEntities(['gestiones'], 'mutation', {
      skipPostReportRefresh: true,
      syncConfig: true,
    }).catch(() => {});
  } else {
    await syncSelectiveEntities(
      ['gestiones', 'asientos', 'movimientos', 'tiposCambio', 'iglesia'],
      'mutation',
      { skipPostReportRefresh: true, syncConfig: true }
    ).catch(() => {});
  }

  const bestActive = resolveBestActiveGestionFromList(
    serverGestiones,
    params.operation === 'delete' ? params.gestionId : undefined
  );

  if (bestActive && isVaultUnlocked() && params.operation !== 'reopen') {
    await saveActiveGestionLocal(bestActive.id).catch(() => {});
  }

  return {
    status: 'confirmed_applied',
    gestiones: serverGestiones,
    nextActiveGestionId: bestActive?.id,
    nextActiveGestionNombre: bestActive?.nombre,
  };
}

export async function runRecurrentesGenerate(options?: {
  trigger?: RecurrentGenerateTrigger;
  force?: boolean;
  forceSync?: boolean;
}): Promise<{ ok: boolean; generados: number; skipped?: boolean; error?: string }> {
  if (!isVaultUnlocked()) {
    return { ok: false, generados: 0, error: 'Bóveda bloqueada.' };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, generados: 0, error: 'Sin conexión a Internet.' };
  }

  const trigger = options?.trigger || 'manual';
  const today = todayIsoDate();
  const isPeriodicAuto =
    trigger === 'session_start' || trigger === 'online_recovery' || trigger === 'day_rollover';

  if (isPeriodicAuto && !options?.force && lastGenerateRunDate === today) {
    return { ok: true, generados: 0, skipped: true };
  }

  if (activeGeneratePromise) {
    if (isPeriodicAuto && !options?.force) {
      return activeGeneratePromise;
    }
    // Wait for any earlier auto-generate pass before running a schedule_create/schedule_edit/manual check
    await activeGeneratePromise.catch(() => {});
    if (!isVaultUnlocked()) {
      return { ok: false, generados: 0, error: 'Bóveda bloqueada.' };
    }
  }

  const task = (async () => {
    try {
      if (pendingAuthPromise) {
        await pendingAuthPromise.catch(() => {});
      }
      if (!isVaultUnlocked()) {
        return { ok: false, generados: 0, error: 'Bóveda bloqueada.' };
      }
      const res = await backendService.recurrentesGenerate({});
      if (!res.ok) {
        return { ok: false, generados: 0, error: res.error };
      }
      lastGenerateRunDate = todayIsoDate();
      const rawGen = res.data?.generados;
      const generados =
        typeof rawGen === 'number' && Number.isFinite(rawGen)
          ? rawGen
          : Array.isArray(res.data?.pendientes)
            ? res.data.pendientes.length
            : 0;
      if (generados > 0 || options?.forceSync) {
        await syncSelectiveEntities(['pendientes', 'recurrentes'], 'mutation').catch(() => {});
      }
      return { ok: true, generados };
    } catch (err) {
      return {
        ok: false,
        generados: 0,
        error: err instanceof Error ? err.message : 'Error generando movimientos recurrentes.',
      };
    }
  })().finally(() => {
    activeGeneratePromise = null;
  });

  activeGeneratePromise = task;
  return task;
}

export interface BatchConfirmProgress {
  batchIndex: number;
  totalBatches: number;
  processedIds: number;
  totalIds: number;
  confirmedCount: number;
  errorCount: number;
}

export interface BatchConfirmAggregateResult {
  ok: boolean;
  totalRequested: number;
  totalConfirmados: number;
  restantes: number;
  resultados: ConfirmAllItemResult[];
  errores: Array<{ id?: string; error: string }>;
  error?: string;
}

export async function confirmPendientesInBatches(params: {
  ids: string[];
  onProgress?: (progress: BatchConfirmProgress) => void;
}): Promise<BatchConfirmAggregateResult> {
  const uniqueIds = Array.from(new Set(params.ids.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    return {
      ok: true,
      totalRequested: 0,
      totalConfirmados: 0,
      restantes: 0,
      resultados: [],
      errores: [],
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      totalRequested: uniqueIds.length,
      totalConfirmados: 0,
      restantes: uniqueIds.length,
      resultados: [],
      errores: [],
      error: 'Esta operación requiere conexión a Internet para confirmarse en Google Sheets.',
    };
  }

  const batches = splitBatchIds(uniqueIds, RECURRENT_CONFIRM_MAX_BATCH);
  let totalConfirmados = 0;
  let processedIds = 0;
  let lastRestantes = uniqueIds.length;
  const allResultados: ConfirmAllItemResult[] = [];
  const allErrores: Array<{ id?: string; error: string }> = [];
  const seenErrorKeys = new Set<string>();
  const pushUniqueError = (entry: { id?: string; error: string }) => {
    const key = `${entry.id || ''}::${entry.error.trim()}`;
    if (!seenErrorKeys.has(key)) {
      seenErrorKeys.add(key);
      allErrores.push(entry);
    }
  };
  let fatalError: string | undefined;

  for (let i = 0; i < batches.length; i++) {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      fatalError = 'Se perdió la conexión a Internet durante el procesamiento por lotes.';
      break;
    }

    const chunk = batches[i];
    const res = await backendService.pendientesConfirmAll({ ids: chunk });
    processedIds += chunk.length;

    if (!res.ok) {
      fatalError = res.error || 'Error confirmando lote de pendientes.';
      for (const id of chunk) {
        pushUniqueError({ id, error: fatalError });
      }
      params.onProgress?.({
        batchIndex: i + 1,
        totalBatches: batches.length,
        processedIds,
        totalIds: uniqueIds.length,
        confirmedCount: totalConfirmados,
        errorCount: allErrores.length,
      });
      break;
    }

    const data: ConfirmAllResponseData = res.data || {};
    const chunkResults = Array.isArray(data.resultados) ? data.resultados : [];
    for (const r of chunkResults) {
      allResultados.push(r);
      if (r.ok === false && r.error) {
        pushUniqueError({ id: r.id, error: r.error });
      }
    }

    if (Array.isArray(data.errores)) {
      for (const errEntry of data.errores) {
        if (typeof errEntry === 'string' && errEntry.trim()) {
          pushUniqueError({ error: errEntry });
        } else if (errEntry && typeof errEntry === 'object') {
          const msg = String(errEntry.error ?? errEntry.mensaje ?? '').trim();
          if (msg) {
            pushUniqueError({
              id: typeof errEntry.id === 'string' ? errEntry.id : undefined,
              error: msg,
            });
          }
        }
      }
    }

    const chunkConfirmed =
      typeof data.confirmados === 'number' && Number.isFinite(data.confirmados)
        ? data.confirmados
        : chunkResults.filter((r) => r.ok !== false).length;
    totalConfirmados += chunkConfirmed;

    if (typeof data.restantes === 'number' && Number.isFinite(data.restantes)) {
      lastRestantes = data.restantes;
    } else {
      lastRestantes = Math.max(0, uniqueIds.length - totalConfirmados);
    }

    params.onProgress?.({
      batchIndex: i + 1,
      totalBatches: batches.length,
      processedIds,
      totalIds: uniqueIds.length,
      confirmedCount: totalConfirmados,
      errorCount: allErrores.length,
    });
  }

  if (totalConfirmados > 0 || allResultados.length > 0) {
    const confirmedSet = new Set<string>();
    for (const r of allResultados) {
      if (r.ok !== false && r.id) confirmedSet.add(r.id);
    }
    if (confirmedSet.size === 0 && totalConfirmados === uniqueIds.length) {
      for (const id of uniqueIds) confirmedSet.add(id);
    }
    await Promise.all(
      Array.from(confirmedSet).map((id) =>
        upsertSyncEntityRecordLocal(
          'pendientes',
          { id, datos: { Estado: 'CONFIRMADO', estado: 'CONFIRMADO' } },
          { merge: true }
        ).catch(() => {})
      )
    );
    await invalidateCachedReportsLocal().catch(() => {});
    invalidateAccountingDatasetCache();
    void syncSelectiveEntities(['asientos', 'movimientos', 'pendientes', 'iglesia'], 'mutation', {
      skipPostReportRefresh: true,
    }).catch(() => {});
  } else if (fatalError) {
    void syncSelectiveEntities(['pendientes'], 'mutation', { skipPostReportRefresh: true }).catch(() => {});
  }

  return {
    ok: !fatalError && allErrores.length === 0,
    totalRequested: uniqueIds.length,
    totalConfirmados,
    restantes: lastRestantes,
    resultados: allResultados,
    errores: allErrores,
    error: fatalError,
  };
}

/**
 * Standard Server-Confirmed Mutation Pipeline:
 * 1. Requires online connection.
 * 2. Sends mutation to backend and waits for explicit ok: true confirmation.
 * 3. Runs optional immediate local update (fast IndexedDB cache upsert/invalidation).
 * 4. Runs selective/full sync & secondary official report refresh either inline or in background.
 */
export async function executeConfirmedMutation<T>(params: {
  sendToBackend: () => Promise<BackendResponse<T>>;
  applyLocalUpdate?: (serverData: T) => Promise<void>;
  refreshReports?: () => Promise<void>;
  onBackgroundSyncDone?: (serverData: T) => void | Promise<void>;
  awaitSync?: boolean;
  backgroundSync?: boolean;
  selectiveEntities?: SyncEntityName[];
  skipPostReportRefresh?: boolean;
  syncConfig?: boolean;
  actionLabel?: string;
}): Promise<BackendResponse<T>> {
  if (restoreLockActive) {
    return {
      ok: false,
      error: 'Restauración en curso: las modificaciones contables están bloqueadas temporalmente.',
      code: 'RESTORE_LOCK_ACTIVE',
      version: null,
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      error: 'Esta operación requiere conexión a Internet para confirmarse en Google Sheets.',
      code: 'OFFLINE_WRITE_BLOCKED',
      version: null,
    };
  }

  const t0 = nowPerfMs();
  const response = await params.sendToBackend();
  const backendMs = Math.round((nowPerfMs() - t0) * 100) / 100;

  if (!response.ok) {
    recordPerfTiming({
      action: params.actionLabel || 'mutation',
      ok: false,
      backendMs,
      localApplyMs: 0,
      uiUnblockMs: backendMs,
      selectiveEntities: params.selectiveEntities,
      timestamp: new Date().toISOString(),
    });
    return response;
  }

  const tLocal0 = nowPerfMs();
  if (params.applyLocalUpdate) {
    await params.applyLocalUpdate(response.data);
  }
  const localApplyMs = Math.round((nowPerfMs() - tLocal0) * 100) / 100;

  const runSync = () =>
    params.selectiveEntities && params.selectiveEntities.length > 0
      ? syncSelectiveEntities(params.selectiveEntities, 'mutation', {
          skipPostReportRefresh: params.skipPostReportRefresh,
          syncConfig: params.syncConfig ?? true,
        }).catch(() => ({ ok: false }))
      : triggerSync({
          reason: 'mutation',
          skipPostReportRefresh: params.skipPostReportRefresh,
        }).catch(() => ({ ok: false }));

  if (params.backgroundSync) {
    const uiUnblockMs = Math.round((nowPerfMs() - t0) * 100) / 100;
    const timingEntry = recordPerfTiming({
      action: params.actionLabel || 'mutation',
      ok: true,
      backendMs,
      localApplyMs,
      uiUnblockMs,
      selectiveEntities: params.selectiveEntities,
      timestamp: new Date().toISOString(),
    });
    const bgStart = nowPerfMs();
    void Promise.all([
      runSync(),
      params.refreshReports ? params.refreshReports().catch(() => {}) : Promise.resolve(),
    ]).finally(() => {
      timingEntry.backgroundSyncMs = Math.round((nowPerfMs() - bgStart) * 100) / 100;
      timingEntry.totalWithBgMs = Math.round((nowPerfMs() - t0) * 100) / 100;
      if (params.onBackgroundSyncDone) {
        void Promise.resolve(params.onBackgroundSyncDone(response.data)).catch(() => {});
      }
    });
    return response;
  }

  if (params.refreshReports) {
    await params.refreshReports();
  }

  if (params.awaitSync !== false) {
    await runSync();
  } else {
    void runSync();
  }

  const totalMs = Math.round((nowPerfMs() - t0) * 100) / 100;
  recordPerfTiming({
    action: params.actionLabel || 'mutation',
    ok: true,
    backendMs,
    localApplyMs,
    uiUnblockMs: totalMs,
    backgroundSyncMs: 0,
    totalWithBgMs: totalMs,
    selectiveEntities: params.selectiveEntities,
    timestamp: new Date().toISOString(),
  });
  return response;
}

const invalidateReportsAfterWrite = async () => {
  invalidateAccountingDatasetCache();
  await invalidateCachedReportsLocal();
};

function extractServerRecordEnvelope(
  serverData: unknown,
  candidateKeys: string[],
  fallbackId?: string
): { id: string; datos: Record<string, unknown> } | null {
  if (!serverData || typeof serverData !== 'object') {
    return fallbackId ? { id: fallbackId, datos: {} } : null;
  }
  const root = serverData as Record<string, unknown>;
  let candidate: Record<string, unknown> = root;
  for (const key of candidateKeys) {
    if (root[key] && typeof root[key] === 'object' && !Array.isArray(root[key])) {
      candidate = root[key] as Record<string, unknown>;
      break;
    }
  }
  const resolvedId = String(
    candidate.ID_Recurrente ??
      candidate.idRecurrente ??
      candidate.ID_Plantilla ??
      candidate.idPlantilla ??
      candidate.ID_Pendiente ??
      candidate.idPendiente ??
      candidate.id ??
      root.id ??
      fallbackId ??
      ''
  ).trim();
  if (!resolvedId) return null;
  return { id: resolvedId, datos: candidate };
}

function buildLocalPlantillaDatos(
  payload: {
    id?: string;
    nombre: string;
    datos: Record<string, unknown>;
    favorito?: boolean;
    orden?: number;
  },
  id: string,
  serverRecord?: Record<string, unknown> | null
): Record<string, unknown> {
  const tipo = String(payload.datos.tipo || 'MANUAL').toUpperCase();
  const glosa1 = typeof payload.datos.glosa1 === 'string' ? payload.datos.glosa1 : '';
  const glosa2 = typeof payload.datos.glosa2 === 'string' ? payload.datos.glosa2 : '';
  const moneda = typeof payload.datos.moneda === 'string' ? payload.datos.moneda : undefined;
  const importe = typeof payload.datos.monto === 'number' ? payload.datos.monto : undefined;
  return {
    ...(serverRecord || {}),
    id,
    ID_Plantilla: id,
    nombre: payload.nombre,
    Nombre: payload.nombre,
    tipo,
    Tipo: tipo,
    datos: payload.datos,
    Datos_JSON: payload.datos,
    ...(moneda ? { moneda, Moneda: moneda } : {}),
    ...(importe !== undefined ? { importe, Importe: importe, monto: importe } : {}),
    ...(glosa1 ? { glosa1, Glosa_1: glosa1 } : {}),
    ...(glosa2 ? { glosa2, Glosa_2: glosa2 } : {}),
    favorito: Boolean(payload.favorito),
    Favorito: Boolean(payload.favorito),
    ...(payload.orden !== undefined ? { orden: payload.orden, Orden: payload.orden } : {}),
    activo: true,
    Activo: true,
  };
}

function buildLocalScheduleDatos(
  payload: {
    nombre?: string;
    frecuencia?: string;
    intervalo?: number;
    fechaInicio?: string;
    fechaFin?: string;
    moneda?: string;
    importe?: number;
    datos?: Record<string, unknown>;
  },
  id: string,
  serverRecord?: Record<string, unknown> | null
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    ...(serverRecord || {}),
    id,
    ID_Recurrente: id,
  };
  if (payload.nombre !== undefined) {
    out.nombre = payload.nombre;
    out.Nombre = payload.nombre;
  }
  if (payload.frecuencia !== undefined) {
    out.frecuencia = payload.frecuencia;
    out.Frecuencia = payload.frecuencia;
  }
  if (payload.intervalo !== undefined) {
    out.intervalo = payload.intervalo;
    out.Intervalo = payload.intervalo;
  }
  if (payload.fechaInicio !== undefined) {
    out.fechaInicio = payload.fechaInicio;
    out.Fecha_Inicio = payload.fechaInicio;
  }
  if (payload.fechaFin !== undefined) {
    out.fechaFin = payload.fechaFin;
    out.Fecha_Fin = payload.fechaFin;
  }
  if (payload.moneda !== undefined) {
    out.moneda = payload.moneda;
    out.Moneda = payload.moneda;
  }
  if (payload.importe !== undefined) {
    out.importe = payload.importe;
    out.Importe = payload.importe;
    out.monto = payload.importe;
  }
  if (payload.datos !== undefined) {
    out.datos = payload.datos;
    out.Datos_JSON = payload.datos;
    const tipo = String(payload.datos.tipo || 'MANUAL').toUpperCase();
    out.tipo = tipo;
    out.Tipo = tipo;
  }
  return out;
}

export const confirmedMutations = {
  contabilidadCreate: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({
      actionLabel: 'contabilidad.create',
      sendToBackend: () => backendService.contabilidadCreate(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
      skipPostReportRefresh: true,
      backgroundSync: true,
      selectiveEntities: ['asientos', 'movimientos', 'iglesia'],
    }),
  contabilidadUpdate: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({
      actionLabel: 'contabilidad.update',
      sendToBackend: () => backendService.contabilidadUpdate(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
      skipPostReportRefresh: true,
      backgroundSync: true,
      selectiveEntities: ['asientos', 'movimientos', 'iglesia'],
    }),
  contabilidadDelete: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({
      actionLabel: 'contabilidad.delete',
      sendToBackend: () => backendService.contabilidadDelete(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
      skipPostReportRefresh: true,
      backgroundSync: true,
      selectiveEntities: ['asientos', 'movimientos', 'iglesia'],
    }),
  contabilidadDuplicate: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({
      actionLabel: 'contabilidad.duplicate',
      sendToBackend: () => backendService.contabilidadDuplicate(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
      skipPostReportRefresh: true,
      backgroundSync: true,
      selectiveEntities: ['asientos', 'movimientos', 'iglesia'],
    }),
  historicoUpdate: (payload: {
    id: string;
    version: string | number;
    requestId: string;
    confirmarDescuadre: boolean;
    changes: Record<string, unknown>;
  }) =>
    executeConfirmedMutation({
      actionLabel: 'historico.update',
      sendToBackend: () => backendService.historicoUpdate(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
      skipPostReportRefresh: true,
      backgroundSync: true,
      selectiveEntities: ['asientos', 'movimientos', 'iglesia'],
    }),
  historicoDelete: (payload: {
    id: string;
    version: string | number;
    requestId: string;
    confirmarDescuadre: boolean;
  }) =>
    executeConfirmedMutation({
      actionLabel: 'historico.delete',
      sendToBackend: () => backendService.historicoDelete(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
      skipPostReportRefresh: true,
      backgroundSync: true,
      selectiveEntities: ['asientos', 'movimientos', 'iglesia'],
    }),
  cuentasCreate: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({
      actionLabel: 'cuentas.create',
      sendToBackend: () => backendService.cuentasCreate(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
      skipPostReportRefresh: true,
      backgroundSync: true,
      selectiveEntities: ['cuentas'],
    }),
  cuentasUpdate: (payload: { id: string; changes: Record<string, unknown> }) =>
    executeConfirmedMutation({
      actionLabel: 'cuentas.update',
      sendToBackend: () => backendService.cuentasUpdate(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
      skipPostReportRefresh: true,
      backgroundSync: true,
      selectiveEntities: ['cuentas'],
    }),
  cuentasDelete: (payload: { id: string }) =>
    executeConfirmedMutation({
      actionLabel: 'cuentas.delete',
      sendToBackend: () => backendService.cuentasDelete(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
      skipPostReportRefresh: true,
      backgroundSync: true,
      selectiveEntities: ['cuentas'],
    }),
  cuentasFavorite: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({
      actionLabel: 'cuentas.favorite',
      sendToBackend: () => backendService.cuentasFavorite(payload),
      backgroundSync: true,
      selectiveEntities: ['cuentas'],
    }),
  cuentasReorder: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({
      actionLabel: 'cuentas.reorder',
      sendToBackend: () => backendService.cuentasReorder(payload),
      backgroundSync: true,
      selectiveEntities: ['cuentas'],
    }),
  iglesiaPay: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({
      actionLabel: 'iglesia.pay',
      sendToBackend: () => backendService.iglesiaPay(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
      skipPostReportRefresh: true,
      backgroundSync: true,
      selectiveEntities: ['asientos', 'movimientos', 'iglesia'],
    }),
  conciliacionCreate: (payload: {
    cuentaId: string;
    gestionId: string;
    desde: string;
    hasta: string;
    saldoReal: number;
    observacion?: string;
  }) =>
    executeConfirmedMutation({
      actionLabel: 'conciliacion.create',
      sendToBackend: () =>
        backendService.conciliacionCreate({
          cuentaId: payload.cuentaId,
          gestionId: payload.gestionId,
          desde: payload.desde,
          hasta: payload.hasta,
          saldoReal: payload.saldoReal,
          ...(payload.observacion !== undefined ? { observacion: payload.observacion } : {}),
        }),
      applyLocalUpdate: async (serverData) => {
        if (!isVaultUnlocked()) return;
        const { conciliacion, detalles } = normalizeConciliacionDetalle(serverData);
        if (conciliacion) {
          await upsertConciliacionCacheLocal(
            conciliacion,
            detalles.length > 0 ? detalles : undefined,
            { replaceDetails: detalles.length > 0 }
          );
        }
      },
      backgroundSync: true,
      selectiveEntities: ['conciliaciones', 'conciliacionDetalle'],
    }),
  conciliacionUpdate: (payload: {
    id: string;
    desde?: string;
    hasta?: string;
    saldoReal?: number;
    observacion?: string;
  }) =>
    executeConfirmedMutation({
      actionLabel: 'conciliacion.update',
      sendToBackend: () =>
        backendService.conciliacionUpdate({
          id: payload.id,
          ...(payload.desde !== undefined ? { desde: payload.desde } : {}),
          ...(payload.hasta !== undefined ? { hasta: payload.hasta } : {}),
          ...(payload.saldoReal !== undefined ? { saldoReal: payload.saldoReal } : {}),
          ...(payload.observacion !== undefined ? { observacion: payload.observacion } : {}),
        }),
      applyLocalUpdate: async (serverData) => {
        if (!isVaultUnlocked()) return;
        const { conciliacion, detalles } = normalizeConciliacionDetalle(serverData, payload.id);
        if (conciliacion || detalles.length > 0) {
          await upsertConciliacionCacheLocal(conciliacion, detalles.length > 0 ? detalles : undefined, {
            replaceDetails: detalles.length > 0,
          });
        }
      },
      backgroundSync: true,
      selectiveEntities: ['conciliaciones', 'conciliacionDetalle'],
    }),
  conciliacionVerify: (payload: {
    id: string;
    verificado: boolean;
    observacion?: string;
    conciliacionId?: string;
  }) =>
    executeConfirmedMutation({
      actionLabel: 'conciliacion.verify',
      sendToBackend: () =>
        backendService.conciliacionVerify({
          id: payload.id,
          verificado: payload.verificado,
          ...(payload.observacion !== undefined ? { observacion: payload.observacion } : {}),
        }),
      applyLocalUpdate: async (serverData) => {
        if (!isVaultUnlocked()) return;
        const { conciliacion, detalles } = normalizeConciliacionDetalle(
          serverData,
          payload.conciliacionId || ''
        );
        if (conciliacion || detalles.length > 0) {
          const obj = serverData && typeof serverData === 'object' ? (serverData as Record<string, unknown>) : {};
          const hasFullList = Array.isArray(obj.detalles) || Array.isArray(obj.movimientos);
          await upsertConciliacionCacheLocal(conciliacion, detalles.length > 0 ? detalles : undefined, {
            replaceDetails: hasFullList && detalles.length > 0,
          });
        }
      },
      backgroundSync: true,
      selectiveEntities: ['conciliaciones', 'conciliacionDetalle'],
    }),
  conciliacionClose: (payload: { id: string }) =>
    executeConfirmedMutation({
      actionLabel: 'conciliacion.close',
      sendToBackend: () => backendService.conciliacionClose({ id: payload.id }),
      applyLocalUpdate: async (serverData) => {
        if (!isVaultUnlocked()) return;
        const { conciliacion, detalles } = normalizeConciliacionDetalle(serverData, payload.id);
        if (conciliacion) {
          await upsertConciliacionCacheLocal(
            { ...conciliacion, cerrada: true, estado: conciliacion.estado || 'CERRADA' },
            detalles.length > 0 ? detalles : undefined,
            { replaceDetails: detalles.length > 0 }
          );
        }
      },
      backgroundSync: true,
      selectiveEntities: ['conciliaciones', 'conciliacionDetalle'],
    }),
  conciliacionDelete: (payload: { id: string; confirmar: true }) =>
    executeConfirmedMutation({
      actionLabel: 'conciliacion.delete',
      sendToBackend: () =>
        backendService.conciliacionDelete({ id: payload.id, confirmar: payload.confirmar }),
      applyLocalUpdate: async () => {
        if (!isVaultUnlocked()) return;
        await deleteConciliacionCacheLocal(payload.id);
      },
      backgroundSync: true,
      selectiveEntities: ['conciliaciones', 'conciliacionDetalle'],
    }),
  conciliacionReopen: (payload: { id: string; confirmar: true }) =>
    executeConfirmedMutation({
      actionLabel: 'conciliacion.reopen',
      sendToBackend: () =>
        backendService.conciliacionReopen({ id: payload.id, confirmar: payload.confirmar }),
      applyLocalUpdate: async (serverData) => {
        if (!isVaultUnlocked()) return;
        const { conciliacion, detalles } = normalizeConciliacionDetalle(serverData, payload.id);
        if (conciliacion) {
          await upsertConciliacionCacheLocal(
            { ...conciliacion, cerrada: false, estado: conciliacion.estado || 'ABIERTA' },
            detalles,
            { replaceDetails: true }
          );
        }
      },
      backgroundSync: true,
      selectiveEntities: ['conciliaciones', 'conciliacionDetalle'],
    }),
  plantillasSave: (payload: {
    id?: string;
    nombre: string;
    datos: Record<string, unknown>;
    favorito?: boolean;
    orden?: number;
  }) =>
    executeConfirmedMutation({
      actionLabel: 'plantillas.save',
      sendToBackend: () => backendService.plantillasSave(payload),
      applyLocalUpdate: async (serverData) => {
        if (!isVaultUnlocked()) return;
        const env = extractServerRecordEnvelope(serverData, ['plantilla', 'item'], payload.id);
        const recId = env?.id || payload.id;
        if (!recId) return;
        const datos = buildLocalPlantillaDatos(payload, recId, env?.datos);
        await upsertSyncEntityRecordLocal('plantillas', { id: recId, datos }, { merge: Boolean(payload.id) });
      },
      backgroundSync: true,
      selectiveEntities: ['plantillas'],
    }),
  plantillasDelete: (payload: { id: string }) =>
    executeConfirmedMutation({
      actionLabel: 'plantillas.delete',
      sendToBackend: () => backendService.plantillasDelete(payload),
      applyLocalUpdate: async () => {
        if (!isVaultUnlocked()) return;
        await deleteSyncEntityRecordLocal('plantillas', payload.id);
      },
      backgroundSync: true,
      selectiveEntities: ['plantillas'],
    }),
  recurrentesCreate: (payload: {
    nombre: string;
    frecuencia: string;
    intervalo: number;
    fechaInicio: string;
    fechaFin?: string;
    moneda?: string;
    importe?: number;
    datos: Record<string, unknown>;
  }) =>
    executeConfirmedMutation({
      actionLabel: 'recurrentes.create',
      sendToBackend: () => backendService.recurrentesCreate(payload),
      applyLocalUpdate: async (serverData) => {
        if (!isVaultUnlocked()) return;
        const env = extractServerRecordEnvelope(serverData, ['recurrente', 'item']);
        if (!env) return;
        const datos: Record<string, unknown> = {
          Estado: 'ACTIVO',
          estado: 'ACTIVO',
          ...buildLocalScheduleDatos(payload, env.id, env.datos),
        };
        if (!datos.proximaFecha && !datos.Proxima_Fecha) {
          datos.proximaFecha = payload.fechaInicio;
          datos.Proxima_Fecha = payload.fechaInicio;
        }
        await upsertSyncEntityRecordLocal('recurrentes', { id: env.id, datos });
      },
      backgroundSync: true,
      selectiveEntities: ['recurrentes'],
    }),
  recurrentesUpdate: (payload: {
    id: string;
    nombre?: string;
    frecuencia?: string;
    intervalo?: number;
    fechaInicio?: string;
    fechaFin?: string;
    moneda?: string;
    importe?: number;
    datos?: Record<string, unknown>;
  }) =>
    executeConfirmedMutation({
      actionLabel: 'recurrentes.update',
      sendToBackend: () => backendService.recurrentesUpdate(payload),
      applyLocalUpdate: async (serverData) => {
        if (!isVaultUnlocked()) return;
        const env = extractServerRecordEnvelope(serverData, ['recurrente', 'item'], payload.id);
        const recId = env?.id || payload.id;
        const datos = buildLocalScheduleDatos(payload, recId, env?.datos);
        await upsertSyncEntityRecordLocal('recurrentes', { id: recId, datos }, { merge: true });
      },
      backgroundSync: true,
      selectiveEntities: ['recurrentes'],
    }),
  recurrentesGenerate: (payload: Record<string, unknown> = {}) =>
    executeConfirmedMutation({
      actionLabel: 'recurrentes.generate',
      sendToBackend: () => backendService.recurrentesGenerate(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
      backgroundSync: true,
      selectiveEntities: ['pendientes', 'recurrentes'],
    }),
  recurrentesStatus: (payload: { id: string; estado: 'ACTIVO' | 'PAUSADO' | 'ELIMINADO' }) =>
    executeConfirmedMutation({
      actionLabel: 'recurrentes.status',
      sendToBackend: () => backendService.recurrentesStatus(payload),
      applyLocalUpdate: async () => {
        if (!isVaultUnlocked()) return;
        if (payload.estado === 'ELIMINADO') {
          await deleteSyncEntityRecordLocal('recurrentes', payload.id);
        } else {
          await upsertSyncEntityRecordLocal(
            'recurrentes',
            { id: payload.id, datos: { Estado: payload.estado, estado: payload.estado } },
            { merge: true }
          );
        }
      },
      backgroundSync: true,
      selectiveEntities: ['recurrentes'],
    }),
  pendientesUpdate: (payload: { id: string; cambios: Record<string, unknown> }) =>
    executeConfirmedMutation({
      actionLabel: 'pendientes.update',
      sendToBackend: () => backendService.pendientesUpdate(payload),
      applyLocalUpdate: async (serverData) => {
        if (!isVaultUnlocked()) return;
        const env = extractServerRecordEnvelope(serverData, ['pendiente', 'item'], payload.id);
        const c = payload.cambios || {};
        const datosPatch: Record<string, unknown> = { ...(env?.datos || {}) };
        if (c.fecha !== undefined || c.fechaContable !== undefined) {
          const fc = String(c.fechaContable ?? c.fecha ?? '');
          datosPatch.fechaContable = fc;
          datosPatch.Fecha_Contable = fc;
          datosPatch.fecha = fc;
        }
        if (c.moneda !== undefined) {
          datosPatch.moneda = c.moneda;
          datosPatch.Moneda = c.moneda;
        }
        if (c.importe !== undefined) {
          datosPatch.importe = c.importe;
          datosPatch.Importe = c.importe;
          datosPatch.monto = c.importe;
        }
        if (c.glosa1 !== undefined) {
          datosPatch.glosa1 = c.glosa1;
          datosPatch.Glosa_1 = c.glosa1;
        }
        if (c.glosa2 !== undefined) {
          datosPatch.glosa2 = c.glosa2;
          datosPatch.Glosa_2 = c.glosa2;
        }
        if (c.datos !== undefined) {
          datosPatch.datos = c.datos;
          datosPatch.Datos_JSON = c.datos;
        }
        await upsertSyncEntityRecordLocal(
          'pendientes',
          { id: env?.id || payload.id, datos: datosPatch },
          { merge: true }
        );
      },
      backgroundSync: true,
      selectiveEntities: ['pendientes'],
    }),
  pendientesConfirm: (payload: { id: string; cambios?: Record<string, unknown> }) =>
    executeConfirmedMutation({
      actionLabel: 'pendientes.confirm',
      sendToBackend: () => backendService.pendientesConfirm(payload),
      applyLocalUpdate: async () => {
        if (isVaultUnlocked()) {
          await upsertSyncEntityRecordLocal(
            'pendientes',
            { id: payload.id, datos: { Estado: 'CONFIRMADO', estado: 'CONFIRMADO' } },
            { merge: true }
          );
        }
        await invalidateReportsAfterWrite();
      },
      skipPostReportRefresh: true,
      backgroundSync: true,
      selectiveEntities: ['asientos', 'movimientos', 'pendientes', 'iglesia'],
    }),
  pendientesConfirmAll: (payload: { ids: string[] } | Record<string, unknown> = {}) =>
    executeConfirmedMutation({
      actionLabel: 'pendientes.confirmAll',
      sendToBackend: () => backendService.pendientesConfirmAll(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
      skipPostReportRefresh: true,
      backgroundSync: true,
      selectiveEntities: ['asientos', 'movimientos', 'pendientes', 'iglesia'],
    }),
  pendientesSkip: (payload: { id: string }) =>
    executeConfirmedMutation({
      actionLabel: 'pendientes.skip',
      sendToBackend: () => backendService.pendientesSkip(payload),
      applyLocalUpdate: async () => {
        if (!isVaultUnlocked()) return;
        await upsertSyncEntityRecordLocal(
          'pendientes',
          { id: payload.id, datos: { Estado: 'OMITIDO', estado: 'OMITIDO' } },
          { merge: true }
        );
      },
      backgroundSync: true,
      selectiveEntities: ['pendientes'],
    }),
  tcMode: (payload: { modo: TcMode }) =>
    executeConfirmedMutation({
      actionLabel: 'tc.mode',
      sendToBackend: () => backendService.tcMode(payload),
      applyLocalUpdate: async (serverData) => {
        if (!isVaultUnlocked()) return;
        const parsed = normalizeTcApplyResult(serverData);
        const rawObj = serverData && typeof serverData === 'object' ? (serverData as Record<string, unknown>) : {};
        const confirmedModo =
          parsed.modo ??
          normalizeTcMode(rawObj.modo ?? rawObj.modalidad ?? rawObj.modoTc ?? rawObj.Modo_TC) ??
          payload.modo;
        await patchBackendConfigLocal({
          modo: confirmedModo,
          modalidad: confirmedModo,
          modoTc: confirmedModo,
          Modo_TC: confirmedModo,
        });
      },
      awaitSync: false,
    }),
  bcbApply: (payload: { tc: number; fecha: string; requestId: string }) =>
    executeConfirmedMutation({
      actionLabel: 'bcb.apply',
      sendToBackend: () => backendService.bcbApply(payload),
      applyLocalUpdate: async (serverData) => {
        const applied = normalizeTcApplyResult(serverData);
        const appliedTc = applied.tc ?? payload.tc;
        const appliedFecha = applied.fecha || payload.fecha;
        invalidateAccountingDatasetCache();
        if (isVaultUnlocked()) {
          await patchBackendConfigLocal({
            tc: appliedTc,
            TC_Vigente: appliedTc,
            fechaTc: appliedFecha,
            Fecha_TC: appliedFecha,
            ...(applied.modo
              ? { modo: applied.modo, modoTc: applied.modo, Modo_TC: applied.modo }
              : {}),
          });
          await upsertSyncEntityRecordLocal('tiposCambio', {
            id: `tc_${appliedFecha}`,
            datos: {
              Fecha: appliedFecha,
              fecha: appliedFecha,
              Valor: appliedTc,
              valor: appliedTc,
              TC: appliedTc,
              Fuente: 'BCB',
              Vigente: true,
              Estado: 'VIGENTE',
            },
          });
        }
        await invalidateAffectedReportsLocal({
          gestiones: appliedFecha ? [appliedFecha.slice(0, 4)] : [],
          includeAll: true,
          preserveClosedHistoricalChurchSummaries: true,
        });
      },
      skipPostReportRefresh: true,
      backgroundSync: true,
      selectiveEntities: ['tiposCambio', 'asientos', 'movimientos'],
    }),
  tcApply: (payload: { tc: number; fecha: string; requestId: string }) =>
    executeConfirmedMutation({
      actionLabel: 'tc.apply',
      sendToBackend: () => backendService.tcApply(payload),
      applyLocalUpdate: async (serverData) => {
        const applied = normalizeTcApplyResult(serverData);
        const appliedTc = applied.tc ?? payload.tc;
        const appliedFecha = applied.fecha || payload.fecha;
        invalidateAccountingDatasetCache();
        if (isVaultUnlocked()) {
          await patchBackendConfigLocal({
            tc: appliedTc,
            TC_Vigente: appliedTc,
            fechaTc: appliedFecha,
            Fecha_TC: appliedFecha,
            ...(applied.modo
              ? { modo: applied.modo, modoTc: applied.modo, Modo_TC: applied.modo }
              : {}),
          });
          await upsertSyncEntityRecordLocal('tiposCambio', {
            id: `tc_${appliedFecha}`,
            datos: {
              Fecha: appliedFecha,
              fecha: appliedFecha,
              Valor: appliedTc,
              valor: appliedTc,
              TC: appliedTc,
              Fuente: 'MANUAL',
              Vigente: true,
              Estado: 'VIGENTE',
            },
          });
        }
        await invalidateAffectedReportsLocal({
          gestiones: appliedFecha ? [appliedFecha.slice(0, 4)] : [],
          includeAll: true,
          preserveClosedHistoricalChurchSummaries: true,
        });
      },
      skipPostReportRefresh: true,
      backgroundSync: true,
      selectiveEntities: ['tiposCambio', 'asientos', 'movimientos'],
    }),
  gestionesCreate: async (payload: {
    anio: number;
    requestId?: string;
  }): Promise<BackendResponse<GestionCreateResultData>> => {
    // Preserve current active gestion so creating a new fiscal year never switches selection unexpectedly
    const prevActiveGestion = isVaultUnlocked()
      ? await readActiveGestionLocal().catch(() => '')
      : '';

    let parsedResult: GestionCreateResultData | null = null;
    const rawRes = await executeConfirmedMutation({
      actionLabel: 'gestiones.create',
      sendToBackend: () => backendService.gestionesCreate(payload),
      applyLocalUpdate: async (serverData) => {
        const parsed = normalizeGestionCreateResult(serverData, payload.anio);
        parsedResult = parsed;
        invalidateAccountingDatasetCache();
        if (isVaultUnlocked() && parsed.gestionId) {
          const yearNum = parsed.anio ?? payload.anio;
          const rawObj =
            parsed.raw && typeof parsed.raw === 'object'
              ? (parsed.raw as Record<string, unknown>)
              : {};
          await upsertSyncEntityRecordLocal('gestiones', {
            id: parsed.gestionId,
            version: String(Date.now()),
            datos: {
              ...rawObj,
              ID_Gestion: parsed.gestionId,
              id: parsed.gestionId,
              Anio: yearNum,
              anio: yearNum,
              Nombre: parsed.nombre || String(yearNum),
              nombre: parsed.nombre || String(yearNum),
              Estado: parsed.estado || 'ABIERTA',
              estado: parsed.estado || 'ABIERTA',
              Fecha_Inicio: `${yearNum}-01-01`,
              Fecha_Fin: `${yearNum}-12-31`,
              Activa: false,
              Cerrada: false,
            },
          }).catch(() => {});
        }
      },
      selectiveEntities: ['gestiones'],
      skipPostReportRefresh: true,
      syncConfig: false,
      backgroundSync: true,
    });

    if (!rawRes.ok) {
      return rawRes;
    }

    const parsed = parsedResult ?? normalizeGestionCreateResult(rawRes.data, payload.anio);

    // Ensure previous active gestion stays selected
    if (prevActiveGestion && isVaultUnlocked()) {
      const afterActive = await readActiveGestionLocal().catch(() => '');
      if (afterActive !== prevActiveGestion) {
        await saveActiveGestionLocal(prevActiveGestion).catch(() => {});
      }
    }

    return {
      ok: true,
      data: parsed,
      version: rawRes.version,
    };
  },
  gestionesClose: async (payload: {
    gestionId: string;
    tcCierre: number;
    contabilizarDiferencias: boolean;
    requestId: string;
  }): Promise<BackendResponse<GestionCloseResultData>> => {
    let parsedResult: GestionCloseResultData | null = null;
    let resolvedNextActiveId: string | undefined;
    const pendingTags = new Set<string>([payload.gestionId, 'ALL']);

    const rawRes = await executeConfirmedMutation({
      actionLabel: 'gestiones.close',
      sendToBackend: () => backendService.gestionesClose(payload),
      applyLocalUpdate: async (serverData) => {
        const parsed = normalizeGestionCloseResult(serverData, payload.gestionId);
        parsedResult = parsed;
        invalidateAccountingDatasetCache();

        let nextActiveId = parsed.siguienteGestion || parsed.gestionSiguienteId;
        if (isVaultUnlocked()) {
          const localGestiones = await readGestionesLocal().catch(() => []);
          if (nextActiveId) {
            const matched = localGestiones.find(
              (g) =>
                g.id === nextActiveId ||
                g.nombre === nextActiveId ||
                (g.anio !== null && g.anio !== undefined && String(g.anio) === nextActiveId)
            );
            if (matched) {
              nextActiveId = matched.id;
              parsed.siguienteGestion = matched.id;
              parsed.gestionSiguienteId = matched.id;
              parsed.gestionSiguienteNombre = parsed.gestionSiguienteNombre || matched.nombre;
            }
          } else {
            const serverActive = resolveBestActiveGestionFromList(localGestiones, payload.gestionId);
            if (serverActive) {
              nextActiveId = serverActive.id;
              parsed.siguienteGestion = serverActive.id;
              parsed.gestionSiguienteId = serverActive.id;
              parsed.gestionSiguienteNombre = parsed.gestionSiguienteNombre || serverActive.nombre;
            }
          }

          resolvedNextActiveId = nextActiveId || undefined;
          if (resolvedNextActiveId) {
            pendingTags.add(resolvedNextActiveId);
          }
          markReportsPendingBackgroundSync(Array.from(pendingTags));

          const nextYearMatch = String(
            parsed.gestionSiguienteNombre || resolvedNextActiveId || ''
          ).match(/\b(20\d{2}|19\d{2})\b/);
          await applyGestionLifecycleLocal({
            action: 'close',
            gestionId: payload.gestionId,
            tcCierre: parsed.tcCierre ?? payload.tcCierre,
            resultadoAnualBs: parsed.resultadoAnualBs,
            nextGestionId: resolvedNextActiveId ?? null,
            nextGestionYear: nextYearMatch ? Number(nextYearMatch[1]) : null,
            createNextGestion: Boolean(parsed.creoNuevaGestion),
            setActiveGestionId: resolvedNextActiveId ?? null,
          });
        }
      },
      onBackgroundSyncDone: () => {
        invalidateAccountingDatasetCache();
        clearReportsPendingBackgroundSync(Array.from(pendingTags));
      },
      // Fast UX: immediately unblock UI once GAS returns ok: true, then sync changes selectively in background
      selectiveEntities: ['gestiones', 'asientos', 'movimientos', 'tiposCambio', 'iglesia'],
      skipPostReportRefresh: true,
      syncConfig: true,
      backgroundSync: true,
    });

    if (!rawRes.ok) {
      return rawRes;
    }

    const parsed = parsedResult ?? normalizeGestionCloseResult(rawRes.data, payload.gestionId);
    return {
      ok: true,
      data: parsed,
      version: rawRes.version,
    };
  },
  gestionesReopen: async (payload: {
    gestionId: string;
    requestId: string;
  }): Promise<BackendResponse<GestionReopenResultData>> => {
    let parsedResult: GestionReopenResultData | null = null;
    const pendingTags = [payload.gestionId, 'ALL'];

    const rawRes = await executeConfirmedMutation({
      actionLabel: 'gestiones.reopen',
      sendToBackend: () => backendService.gestionesReopen(payload),
      applyLocalUpdate: async (serverData) => {
        const parsed = normalizeGestionReopenResult(serverData, payload.gestionId);
        parsedResult = parsed;
        invalidateAccountingDatasetCache();
        if (isVaultUnlocked()) {
          markReportsPendingBackgroundSync(pendingTags);
          // Reopening a gestion updates its status & invalidates affected reports without switching active modern gestion
          await applyGestionLifecycleLocal({
            action: 'reopen',
            gestionId: payload.gestionId,
          });
        }
      },
      onBackgroundSyncDone: () => {
        invalidateAccountingDatasetCache();
        clearReportsPendingBackgroundSync(pendingTags);
      },
      // Fast UX: unblock UI immediately once GAS confirms reopen, run selective sync in background
      selectiveEntities: ['gestiones', 'asientos', 'movimientos', 'tiposCambio', 'iglesia'],
      skipPostReportRefresh: true,
      syncConfig: false,
      backgroundSync: true,
    });

    if (!rawRes.ok) {
      return rawRes;
    }

    const parsed = parsedResult ?? normalizeGestionReopenResult(rawRes.data, payload.gestionId);
    return {
      ok: true,
      data: parsed,
      version: rawRes.version,
    };
  },
  gestionesDelete: async (payload: {
    gestionId: string;
    confirmado: boolean;
    requestId: string;
  }): Promise<BackendResponse<GestionDeleteResultData>> => {
    // Strictly NO optimistic delete: wait for explicit ok: true from Google Apps Script first,
    // then immediately apply the local IndexedDB delete and run incremental sync in background.
    const rawRes = await executeConfirmedMutation({
      actionLabel: 'gestiones.delete',
      sendToBackend: () => backendService.gestionesDelete(payload),
      applyLocalUpdate: async () => {
        invalidateAccountingDatasetCache();
        await deleteSyncEntityRecordLocal('gestiones', payload.gestionId).catch(() => {});
        await purgeGestionCacheLocal(payload.gestionId).catch(() => {});
      },
      selectiveEntities: ['gestiones'],
      skipPostReportRefresh: true,
      backgroundSync: true,
    });

    if (!rawRes.ok) {
      return rawRes;
    }

    const parsed = normalizeGestionDeleteResult(rawRes.data, payload.gestionId);

    // Ensure a valid remaining gestión is active locally if the deleted one was active or missing
    let resolvedActiveId = parsed.gestionActivaId;
    if (isVaultUnlocked()) {
      const [localGestiones, currentActive] = await Promise.all([
        readGestionesLocal().catch(() => []),
        readActiveGestionLocal().catch(() => ''),
      ]);
      const validIds = new Set(localGestiones.map((g) => g.id));
      if (!resolvedActiveId || !validIds.has(resolvedActiveId)) {
        if (currentActive && currentActive !== payload.gestionId && validIds.has(currentActive)) {
          resolvedActiveId = currentActive;
        } else {
          const fallback = resolveBestActiveGestionFromList(localGestiones, payload.gestionId);
          resolvedActiveId = fallback?.id;
        }
      }
      if (resolvedActiveId) {
        parsed.gestionActivaId = resolvedActiveId;
        if (resolvedActiveId !== currentActive) {
          await saveActiveGestionLocal(resolvedActiveId).catch(() => {});
        }
      }
    }

    return {
      ok: true,
      data: parsed,
      version: rawRes.version,
    };
  },
};


