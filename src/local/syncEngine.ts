import { backendService } from '../services/backend';
import {
  SYNC_ENTITIES,
  type BackendResponse,
  type ChurchRecordItem,
  type LedgerData,
  type SyncChangeItem,
  type SyncEntityName,
  type SyncManifestData,
  type SyncRawRecord,
} from '../types/accounting';
import { isAllGestiones } from '../utils/format';
import {
  normalizeBalanceSheet,
  normalizeChurchObligations,
  normalizeChurchRecords,
  normalizeChurchSummary,
  normalizeIncomeStatement,
  normalizeLedgerData,
  normalizeMonthlyResults,
  normalizeTrialBalance,
} from './normalizers';
import {
  commitV2FullSnapshotAtomically,
  commitV2IncrementalAtomically,
  countLocalSyncEntities,
  ensureLocalNormalizationUpToDate,
  getVaultStatus,
  GLOBAL_IGLESIA_GESTION,
  invalidateCachedReportsLocal,
  isVaultUnlocked,
  listKnownVersionsForEntity,
  readActiveGestionLocal,
  recordSyncError,
  recordSyncNoChanges,
  saveCachedReport,
  saveOfficialReportsBatch,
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

const statusListeners = new Set<(next: SyncStatusSnapshot) => void>();
let activeSyncPromise: Promise<SyncRunResult> | null = null;
let queuedMutationSyncPromise: Promise<SyncRunResult> | null = null;
let pendingAuthPromise: Promise<unknown> | null = null;
let consecutiveErrors = 0;
let backoffTimerId: ReturnType<typeof setTimeout> | null = null;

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

/**
 * Fetches official server reports for a gestión to keep official references cached for exactness checks.
 */
export async function refreshOfficialReportsForGestion(gestion: string): Promise<void> {
  if (!gestion || !isVaultUnlocked() || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return;
  }

  const [resRes, balRes, compRes, mensRes, iglSumRes, iglOblRes] = await Promise.all([
    backendService.reportesResultados({ gestion }).catch(() => null),
    backendService.reportesBalance({ gestion }).catch(() => null),
    backendService.reportesComprobacion({ gestion }).catch(() => null),
    backendService.reportesMensuales({ gestion }).catch(() => null),
    backendService.iglesiaSummary({ gestion }).catch(() => null),
    backendService.iglesiaObligations({}).catch(() => null),
  ]);

  const normRes = resRes?.ok ? normalizeIncomeStatement(resRes.data) : null;
  const normBal = balRes?.ok ? normalizeBalanceSheet(balRes.data) : null;
  const normComp = compRes?.ok ? normalizeTrialBalance(compRes.data) : null;
  const normMens = mensRes?.ok ? normalizeMonthlyResults(mensRes.data) : null;
  const normIglSum = iglSumRes?.ok ? normalizeChurchSummary(iglSumRes.data, gestion) : null;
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
}

/**
 * Fetches official church summary (for a single target gestion) and global church obligations.
 */
export async function refreshChurchModuleOfficial(gestion?: string): Promise<void> {
  if (!isVaultUnlocked() || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return;
  }
  const targetGestion =
    gestion && !isAllGestiones(gestion) ? gestion : await readActiveGestionLocal();

  const [iglSumRes, iglOblRes] = await Promise.all([
    targetGestion
      ? backendService.iglesiaSummary({ gestion: targetGestion }).catch(() => null)
      : Promise.resolve(null),
    backendService.iglesiaObligations({}).catch(() => null),
  ]);

  const normIglSum = iglSumRes?.ok ? normalizeChurchSummary(iglSumRes.data, targetGestion) : null;
  const normIglObl = iglOblRes?.ok ? normalizeChurchObligations(iglOblRes.data) : undefined;

  if (normIglSum || normIglObl !== undefined) {
    await saveOfficialReportsBatch({
      gestion: targetGestion || GLOBAL_IGLESIA_GESTION,
      iglesiaSummary: normIglSum,
      iglesiaObligations: normIglObl,
    }).catch(() => {});
  }
}

async function performSyncPass(isFirstDownloadUi: boolean): Promise<SyncRunResult> {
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

          // Cache official backend reports for the active gestión in background for accuracy verification
          const activeG = await readActiveGestionLocal();
          if (activeG) {
            void refreshOfficialReportsForGestion(activeG);
          }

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

        const patches: V2EntityPatch[] = [];
        for (const entidad of modifiedEntities) {
          const entry = manifest.entidades[entidad] || { revision: '', total: 0 };
          const serverRev = normalizeRevision(entry.revision);
          if (pendingRefreshSet.has(entidad)) {
            const snapshotRecords = await downloadEntitySnapshot(entidad, serverRev, entry.total);
            patches.push({
              entidad,
              revision: serverRev,
              mode: 'snapshot',
              snapshotRecords,
              expectedTotal: entry.total,
            });
          } else {
            const patch = await downloadEntityChanges(entidad, serverRev, entry.total);
            patches.push(patch);
          }
        }

        // Re-verify manifest before committing incremental patches if any entity was downloaded
        let finalManifest = manifest;
        if (patches.length > 0) {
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

        await commitV2IncrementalAtomically({
          backendVersion,
          fechaServidor: finalManifest.fechaServidor ?? manifest.fechaServidor ?? null,
          generalRevision: normalizeRevision(finalManifest.revision),
          configRevision: configChanged ? serverConfigRev : undefined,
          configData: configChanged ? manifest.configuracion?.datos ?? null : undefined,
          patches,
        });

        const liveCounts = await countLocalSyncEntities();
        consecutiveErrors = 0;
        clearBackoffTimer();
        emitStatus({
          status: 'synced',
          online: true,
          lastSyncAt: new Date().toISOString(),
          lastSyncError: null,
          generalRevision: normalizeRevision(finalManifest.revision),
          fechaServidor: finalManifest.fechaServidor ?? manifest.fechaServidor ?? null,
          entityCounts: liveCounts,
          initialSyncInProgress: false,
          progress: null,
        });

        // Refresh official reports if accounting/church entities changed
        const accountingTouched = patches.some((p) =>
          ['asientos', 'movimientos', 'cuentas', 'gestiones', 'tiposCambio', 'iglesia'].includes(p.entidad)
        );
        if (accountingTouched) {
          await invalidateCachedReportsLocal();
          const activeG = await readActiveGestionLocal();
          if (activeG) {
            void refreshOfficialReportsForGestion(activeG);
          }
        }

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

export async function triggerSync(options?: {
  isFirstDownload?: boolean;
  reason?: 'open' | 'visibility' | 'online' | 'interval' | 'manual' | 'mutation' | 'retry';
}): Promise<SyncRunResult> {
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
    if (options?.reason === 'mutation') {
      if (!queuedMutationSyncPromise) {
        const inFlight = activeSyncPromise;
        queuedMutationSyncPromise = inFlight
          .catch(() => ({ ok: false }))
          .then(() => {
            queuedMutationSyncPromise = null;
            return triggerSync({ reason: 'mutation' });
          });
      }
      return queuedMutationSyncPromise;
    }
    return activeSyncPromise;
  }

  const run = performSyncPass(Boolean(options?.isFirstDownload)).finally(() => {
    activeSyncPromise = null;
  });

  activeSyncPromise = run;
  return run;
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
): Promise<{ ok: boolean; data?: ChurchRecordItem[]; error?: string }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, error: 'Sin conexión a Internet.' };
  }
  const res = await backendService.iglesiaList({ gestion: gestion || undefined, soloActivos: true });
  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  return { ok: true, data: normalizeChurchRecords(res.data, gestion || '') };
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

export async function previewHistorico(payload: {
  id: string;
  version: string | number;
  changes?: Record<string, unknown>;
  eliminar?: boolean;
}) {
  return backendService.historicoPreview(payload);
}

/**
 * Standard Server-Confirmed Mutation Pipeline:
 * 1. Requires online connection.
 * 2. Sends mutation to backend and waits for explicit ok: true confirmation.
 * 3. Runs optional immediate local update.
 * 4. Triggers incremental sync (sync.manifest -> sync.changes) & report updates.
 */
export async function executeConfirmedMutation<T>(params: {
  sendToBackend: () => Promise<BackendResponse<T>>;
  applyLocalUpdate?: (serverData: T) => Promise<void>;
  refreshReports?: () => Promise<void>;
  awaitSync?: boolean;
}): Promise<BackendResponse<T>> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      error: 'Esta operación requiere conexión a Internet para confirmarse en Google Sheets.',
      code: 'OFFLINE_WRITE_BLOCKED',
      version: null,
    };
  }

  const response = await params.sendToBackend();
  if (!response.ok) {
    return response;
  }

  if (params.applyLocalUpdate) {
    await params.applyLocalUpdate(response.data);
  }
  if (params.refreshReports) {
    await params.refreshReports();
  }

  if (params.awaitSync !== false) {
    await triggerSync({ reason: 'mutation' }).catch(() => {});
  } else {
    void triggerSync({ reason: 'mutation' });
  }
  return response;
}

const invalidateReportsAfterWrite = async () => {
  await invalidateCachedReportsLocal();
};

export const confirmedMutations = {
  contabilidadCreate: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({
      sendToBackend: () => backendService.contabilidadCreate(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
    }),
  contabilidadUpdate: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({
      sendToBackend: () => backendService.contabilidadUpdate(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
    }),
  contabilidadDelete: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({
      sendToBackend: () => backendService.contabilidadDelete(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
    }),
  contabilidadDuplicate: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({
      sendToBackend: () => backendService.contabilidadDuplicate(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
    }),
  historicoUpdate: (payload: {
    id: string;
    version: string | number;
    requestId: string;
    confirmarDescuadre: boolean;
    changes: Record<string, unknown>;
  }) =>
    executeConfirmedMutation({
      sendToBackend: () => backendService.historicoUpdate(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
    }),
  historicoDelete: (payload: {
    id: string;
    version: string | number;
    requestId: string;
    confirmarDescuadre: boolean;
  }) =>
    executeConfirmedMutation({
      sendToBackend: () => backendService.historicoDelete(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
    }),
  cuentasCreate: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({
      sendToBackend: () => backendService.cuentasCreate(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
    }),
  cuentasUpdate: (payload: { id: string; changes: Record<string, unknown> }) =>
    executeConfirmedMutation({
      sendToBackend: () => backendService.cuentasUpdate(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
    }),
  cuentasDelete: (payload: { id: string }) =>
    executeConfirmedMutation({
      sendToBackend: () => backendService.cuentasDelete(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
    }),
  cuentasFavorite: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({ sendToBackend: () => backendService.cuentasFavorite(payload) }),
  cuentasReorder: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({ sendToBackend: () => backendService.cuentasReorder(payload) }),
  iglesiaPay: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({
      sendToBackend: () => backendService.iglesiaPay(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
      refreshReports: async () => {
        const activeG = await readActiveGestionLocal();
        await refreshChurchModuleOfficial(activeG || undefined);
      },
    }),
  conciliacionCreate: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({ sendToBackend: () => backendService.conciliacionCreate(payload) }),
  conciliacionVerify: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({ sendToBackend: () => backendService.conciliacionVerify(payload) }),
  conciliacionClose: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({ sendToBackend: () => backendService.conciliacionClose(payload) }),
  plantillasSave: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({ sendToBackend: () => backendService.plantillasSave(payload) }),
  plantillasDelete: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({ sendToBackend: () => backendService.plantillasDelete(payload) }),
  recurrentesCreate: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({ sendToBackend: () => backendService.recurrentesCreate(payload) }),
  recurrentesGenerate: (payload: Record<string, unknown> = {}) =>
    executeConfirmedMutation({
      sendToBackend: () => backendService.recurrentesGenerate(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
    }),
  recurrentesStatus: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({ sendToBackend: () => backendService.recurrentesStatus(payload) }),
  pendientesUpdate: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({ sendToBackend: () => backendService.pendientesUpdate(payload) }),
  pendientesConfirm: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({
      sendToBackend: () => backendService.pendientesConfirm(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
    }),
  pendientesConfirmAll: (payload: Record<string, unknown> = {}) =>
    executeConfirmedMutation({
      sendToBackend: () => backendService.pendientesConfirmAll(payload),
      applyLocalUpdate: invalidateReportsAfterWrite,
    }),
  pendientesSkip: (payload: Record<string, unknown>) =>
    executeConfirmedMutation({ sendToBackend: () => backendService.pendientesSkip(payload) }),
};
