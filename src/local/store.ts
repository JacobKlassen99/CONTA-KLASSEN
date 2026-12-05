import { useEffect, useState } from 'react';
import {
  SYNC_ENTITIES,
  type AccountItem,
  type BalanceSheetData,
  type ChurchObligationItem,
  type ChurchRecordItem,
  type ChurchSummaryData,
  type ConciliacionDetalleItem,
  type ConciliacionItem,
  type ExchangeRateInfo,
  type GestionItem,
  type IncomeStatementData,
  type JournalRow,
  type LedgerData,
  type PendingRecurrentItem,
  type PeriodSummaryData,
  type PlantillaItem,
  type SyncChangeItem,
  type SyncEntityName,
  type SyncRawRecord,
} from '../types/accounting';
import { isAllGestiones, parseIsoDateSafe } from '../utils/format';
import {
  createNewVaultKey,
  decryptJson,
  encryptJson,
  rewrapVaultKeyWithNewPin,
  unwrapVaultKey,
  type VaultKeyRecord,
} from './crypto';
import {
  db,
  type CachedReportType,
  type EncryptedAsientoRow,
  type EncryptedConciliacionDetalleRow,
  type EncryptedConciliacionRow,
  type EncryptedConfigRow,
  type EncryptedCuentaRow,
  type EncryptedGestionRow,
  type EncryptedIglesiaRow,
  type EncryptedMovimientoRow,
  type EncryptedPendienteRow,
  type EncryptedPlantillaRow,
  type EncryptedRecurrenteRow,
  type EncryptedReporteCacheRow,
  type EncryptedSyncRecordRow,
  type EncryptedTipoCambioRow,
} from './db';
import {
  extractSyncRecordIndexes,
  extractTcFromConfig,
  normalizeAccounts,
  normalizeChurchObligations,
  normalizeChurchRecords,
  normalizeConciliacionesList,
  normalizeGestiones,
  normalizePlantillas,
  normalizeRecurrentes,
  normalizeTcHistory,
} from './normalizers';

// Runtime-only non-extractable AES-GCM decryption key (cleared on explicit logout)
let activeDek: CryptoKey | null = null;

// Reactive store version so screens refresh immediately after atomic commits
let dataVersion = 0;
const listeners = new Set<() => void>();

function notifyChange(): void {
  dataVersion += 1;
  for (const fn of listeners) {
    fn();
  }
}

export function subscribeLocalStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLocalDataVersion(): number {
  const [version, setVersion] = useState(dataVersion);
  useEffect(() => {
    return subscribeLocalStore(() => setVersion(dataVersion));
  }, []);
  return version;
}

function requireDek(): CryptoKey {
  if (!activeDek) {
    throw new Error('VAULT_LOCKED');
  }
  return activeDek;
}

export function isVaultUnlocked(): boolean {
  return activeDek !== null;
}

export const GLOBAL_IGLESIA_GESTION = '__GLOBAL__';
export const CURRENT_LOCAL_NORM_VERSION = 4;

export interface LocalVaultStatus {
  hasVault: boolean;
  initialSyncCompleted: boolean;
  syncProtocolVersion: number;
  locked: boolean;
  generalRevision: string | null;
  configRevision: string | null;
  fechaServidor: string | null;
  entityRevisions: Partial<Record<SyncEntityName, string>>;
  entityCounts: Partial<Record<SyncEntityName, number>>;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  backendVersion: string | null;
  localNormVersion: number;
  pendingEntityRefresh: SyncEntityName[];
}

export async function getVaultStatus(): Promise<LocalVaultStatus> {
  const [vaultRow, syncRow] = await Promise.all([
    db.vaultMeta.get('vault'),
    db.vaultMeta.get('sync'),
  ]);
  return {
    hasVault: Boolean(vaultRow?.vaultKey),
    initialSyncCompleted: Boolean(syncRow?.initialSyncCompleted),
    syncProtocolVersion: syncRow?.syncProtocolVersion ?? 1,
    locked: Boolean(vaultRow?.locked),
    generalRevision: syncRow?.generalRevision ?? null,
    configRevision: syncRow?.configRevision ?? null,
    fechaServidor: syncRow?.fechaServidor ?? null,
    entityRevisions: syncRow?.entityRevisions ?? {},
    entityCounts: syncRow?.entityCounts ?? {},
    lastSyncAt: syncRow?.lastSyncAt ?? null,
    lastSyncError: syncRow?.lastSyncError ?? null,
    backendVersion: syncRow?.backendVersion ?? null,
    localNormVersion: syncRow?.localNormVersion ?? 1,
    pendingEntityRefresh: Array.isArray(syncRow?.pendingEntityRefresh)
      ? syncRow!.pendingEntityRefresh!
      : [],
  };
}

let normalizationPromise: Promise<boolean> | null = null;

/**
 * Re-normalizes already-synced local IndexedDB syncRecords indexes (prioritizing movement Fecha_Contable)
 * and invalidates stale cached reports when upgrading localNormVersion.
 */
export async function ensureLocalNormalizationUpToDate(): Promise<boolean> {
  if (!activeDek) return false;
  if (normalizationPromise) return normalizationPromise;

  normalizationPromise = (async () => {
    const dek = activeDek;
    if (!dek) return false;
    const syncRow = await db.vaultMeta.get('sync');
    if (!syncRow || syncRow.syncProtocolVersion !== 2) {
      return false;
    }
    if ((syncRow.localNormVersion ?? 1) >= CURRENT_LOCAL_NORM_VERSION) {
      return false;
    }

    const [existingRows, existingOblRows] = await Promise.all([
      db.syncRecords.toArray(),
      db.iglesia.where('tipo').equals('obligation').toArray(),
    ]);

    const updatedRows: EncryptedSyncRecordRow[] = [];
    for (const row of existingRows) {
      try {
        const rec = await decryptJson<SyncRawRecord>(dek, row.enc);
        const idx = extractSyncRecordIndexes(row.entidad, rec.id, rec.datos);
        if (
          idx.gestion !== row.gestion ||
          idx.fecha !== row.fecha ||
          idx.asientoId !== row.asientoId ||
          idx.cuentaId !== row.cuentaId
        ) {
          updatedRows.push({
            ...row,
            gestion: idx.gestion,
            fecha: idx.fecha,
            asientoId: idx.asientoId,
            cuentaId: idx.cuentaId,
          });
        }
      } catch {
        // Keep untouched if a record cannot be decrypted
      }
    }

    // Deduplicate any previously cached per-gestión obligation duplicates into a single global collection
    const sortedOblRows = [...existingOblRows].sort((a, b) => {
      if (a.gestion === GLOBAL_IGLESIA_GESTION && b.gestion !== GLOBAL_IGLESIA_GESTION) return -1;
      if (b.gestion === GLOBAL_IGLESIA_GESTION && a.gestion !== GLOBAL_IGLESIA_GESTION) return 1;
      return b.gestion.localeCompare(a.gestion, undefined, { numeric: true });
    });
    const decryptedObls: ChurchObligationItem[] = [];
    for (const row of sortedOblRows) {
      try {
        const obl = await decryptJson<ChurchObligationItem>(dek, row.enc);
        if (obl && typeof obl === 'object') {
          decryptedObls.push(obl);
        }
      } catch {
        // Ignore corrupted cache row
      }
    }
    const dedupedObls = normalizeChurchObligations(decryptedObls);
    const globalOblRows: EncryptedIglesiaRow[] = await Promise.all(
      dedupedObls.map(async (obl, i) => {
        const key = obl.gestionId || obl.id || String(i);
        return {
          id: `obligation:${GLOBAL_IGLESIA_GESTION}:${key}`,
          gestion: GLOBAL_IGLESIA_GESTION,
          tipo: 'obligation',
          enc: await encryptJson(dek, obl),
        };
      })
    );
    const oldOblKeys = existingOblRows.map((r) => r.id);

    const now = new Date().toISOString();
    await db.transaction('rw', [db.syncRecords, db.iglesia, db.reportesCache, db.vaultMeta], async () => {
      if (updatedRows.length > 0) {
        await db.syncRecords.bulkPut(updatedRows);
      }
      if (oldOblKeys.length > 0) {
        await db.iglesia.bulkDelete(oldOblKeys);
      }
      if (globalOblRows.length > 0) {
        await db.iglesia.bulkPut(globalOblRows);
      }
      // Clear cached server reports so stale cached dates/summaries never override fresh calculations
      await db.reportesCache.clear();
      const latestSync = await db.vaultMeta.get('sync');
      const mergedPending = Array.from(
        new Set<SyncEntityName>([...(latestSync?.pendingEntityRefresh || []), 'asientos', 'movimientos'])
      );
      await db.vaultMeta.put({
        ...latestSync,
        key: 'sync',
        initialSyncCompleted: Boolean(latestSync?.initialSyncCompleted),
        localNormVersion: CURRENT_LOCAL_NORM_VERSION,
        pendingEntityRefresh: mergedPending,
        updatedAt: now,
      });
    });

    notifyChange();
    return true;
  })().finally(() => {
    normalizationPromise = null;
  });

  return normalizationPromise;
}

export async function unlockLocalVault(pin: string): Promise<boolean> {
  const vaultRow = await db.vaultMeta.get('vault');
  if (!vaultRow?.vaultKey) return false;
  const dek = await unwrapVaultKey(pin, vaultRow.vaultKey);
  if (!dek) return false;
  activeDek = dek;
  if (vaultRow.locked) {
    await db.vaultMeta.put({
      ...vaultRow,
      locked: false,
      updatedAt: new Date().toISOString(),
    });
  }
  return true;
}

export async function initializeVaultForOnlineLogin(pin: string): Promise<{
  existingVaultUnlocked: boolean;
}> {
  const unlocked = await unlockLocalVault(pin);
  if (unlocked) {
    return { existingVaultUnlocked: true };
  }

  const { record, dek } = await createNewVaultKey(pin);
  await clearAllAccountingTables();
  await db.vaultMeta.put({
    key: 'vault',
    vaultKey: record as VaultKeyRecord,
    locked: false,
    updatedAt: new Date().toISOString(),
  });
  await db.vaultMeta.put({
    key: 'sync',
    initialSyncCompleted: false,
    syncProtocolVersion: 1,
    generalRevision: null,
    configRevision: null,
    fechaServidor: null,
    entityRevisions: {},
    entityCounts: {},
    lastSyncAt: null,
    lastSyncError: null,
    backendVersion: null,
    updatedAt: new Date().toISOString(),
  });
  activeDek = dek;
  notifyChange();
  return { existingVaultUnlocked: false };
}

export async function rewrapLocalVaultPin(currentPin: string, newPin: string): Promise<boolean> {
  const vaultRow = await db.vaultMeta.get('vault');
  if (!vaultRow?.vaultKey) return false;
  const rewrapped = await rewrapVaultKeyWithNewPin(currentPin, newPin, vaultRow.vaultKey);
  if (!rewrapped) return false;
  await db.vaultMeta.put({
    ...vaultRow,
    vaultKey: rewrapped.record,
    updatedAt: new Date().toISOString(),
  });
  activeDek = rewrapped.dek;
  return true;
}

export async function lockLocalVault(): Promise<void> {
  activeDek = null;
  const vaultRow = await db.vaultMeta.get('vault');
  if (vaultRow) {
    await db.vaultMeta.put({
      ...vaultRow,
      locked: true,
      updatedAt: new Date().toISOString(),
    });
  }
  notifyChange();
}

async function clearAllAccountingTables(): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.syncRecords,
      db.config,
      db.gestiones,
      db.cuentas,
      db.asientos,
      db.movimientos,
      db.tiposCambio,
      db.iglesia,
      db.plantillas,
      db.recurrentes,
      db.pendientes,
      db.conciliaciones,
      db.conciliacionDetalles,
      db.reportesCache,
    ],
    async () => {
      await Promise.all([
        db.syncRecords.clear(),
        db.config.clear(),
        db.gestiones.clear(),
        db.cuentas.clear(),
        db.asientos.clear(),
        db.movimientos.clear(),
        db.tiposCambio.clear(),
        db.iglesia.clear(),
        db.plantillas.clear(),
        db.recurrentes.clear(),
        db.pendientes.clear(),
        db.conciliaciones.clear(),
        db.conciliacionDetalles.clear(),
        db.reportesCache.clear(),
      ]);
    }
  );
}

export async function recordSyncError(message: string): Promise<void> {
  const existing = await db.vaultMeta.get('sync');
  await db.vaultMeta.put({
    ...existing,
    key: 'sync',
    initialSyncCompleted: Boolean(existing?.initialSyncCompleted),
    lastSyncAt: existing?.lastSyncAt ?? null,
    lastSyncError: message,
    backendVersion: existing?.backendVersion ?? null,
    updatedAt: new Date().toISOString(),
  });
}

export async function recordSyncNoChanges(params: {
  fechaServidor?: string | null;
  backendVersion?: string | null;
}): Promise<void> {
  const existing = await db.vaultMeta.get('sync');
  const now = new Date().toISOString();
  await db.vaultMeta.put({
    ...existing,
    key: 'sync',
    initialSyncCompleted: Boolean(existing?.initialSyncCompleted),
    fechaServidor: params.fechaServidor ?? existing?.fechaServidor ?? null,
    backendVersion: params.backendVersion ?? existing?.backendVersion ?? null,
    lastSyncAt: now,
    lastSyncError: null,
    updatedAt: now,
  });
}

// ============================================================================
// Sync V2 Versioned Records Helpers (conocidas, atomic snapshot & incremental)
// ============================================================================

export async function listKnownVersionsForEntity(
  entidad: SyncEntityName
): Promise<Array<{ id: string; version: string }>> {
  const rows = await db.syncRecords.where('entidad').equals(entidad).toArray();
  return rows.map((r) => ({ id: r.id, version: r.version }));
}

export async function countLocalSyncEntities(): Promise<Partial<Record<SyncEntityName, number>>> {
  const counts: Partial<Record<SyncEntityName, number>> = {};
  await Promise.all(
    SYNC_ENTITIES.map(async (ent) => {
      counts[ent] = await db.syncRecords.where('entidad').equals(ent).count();
    })
  );
  return counts;
}

export async function readSyncEntityRecords(entidad: SyncEntityName): Promise<SyncRawRecord[]> {
  if (!activeDek) return [];
  const rows = await db.syncRecords.where('entidad').equals(entidad).toArray();
  return Promise.all(rows.map((r) => decryptJson<SyncRawRecord>(activeDek!, r.enc)));
}

async function buildEncryptedSyncRow(
  dek: CryptoKey,
  entidad: SyncEntityName,
  rec: SyncRawRecord
): Promise<EncryptedSyncRecordRow> {
  const idx = extractSyncRecordIndexes(entidad, rec.id, rec.datos);
  return {
    key: `${entidad}::${rec.id}`,
    entidad,
    id: rec.id,
    version: rec.version,
    gestion: idx.gestion,
    fecha: idx.fecha,
    asientoId: idx.asientoId,
    cuentaId: idx.cuentaId,
    enc: await encryptJson(dek, rec),
  };
}

export interface V2FullSyncCommitInput {
  backendVersion: string | null;
  fechaServidor: string | null;
  generalRevision: string;
  configRevision: string | null;
  configData: Record<string, unknown> | null;
  entityRevisions: Partial<Record<SyncEntityName, string>>;
  entities: Record<SyncEntityName, SyncRawRecord[]>;
}

/**
 * Atomic commit for a complete v2 sync.snapshot download of all 11 entities.
 * All AES-GCM encryption runs BEFORE opening the Dexie transaction.
 */
export async function commitV2FullSnapshotAtomically(input: V2FullSyncCommitInput): Promise<void> {
  const dek = requireDek();
  const now = new Date().toISOString();

  const encryptedRows: EncryptedSyncRecordRow[] = [];
  const entityCounts: Partial<Record<SyncEntityName, number>> = {};

  for (const entidad of SYNC_ENTITIES) {
    const list = input.entities[entidad] || [];
    entityCounts[entidad] = list.length;
    const rows = await Promise.all(list.map((rec) => buildEncryptedSyncRow(dek, entidad, rec)));
    encryptedRows.push(...rows);
  }

  // Extract active gestión from config or gestiones entity
  let activeGestion = '';
  if (input.configData) {
    const raw =
      input.configData.gestionActual ??
      input.configData.gestionActiva ??
      input.configData.gestion_activa ??
      input.configData.gestion;
    if (typeof raw === 'string' && raw.trim()) activeGestion = raw.trim();
    else if (typeof raw === 'number') activeGestion = String(raw);
  }
  if (!activeGestion) {
    const gestionesList = normalizeGestiones(input.entities.gestiones.map((r) => ({ id: r.id, ...r.datos })));
    const active = gestionesList.find((g) => g.activa) || gestionesList[0];
    if (active) activeGestion = active.id;
  }

  const configRows: EncryptedConfigRow[] = [];
  if (input.configData) {
    configRows.push({
      key: 'backend_config',
      enc: await encryptJson(dek, input.configData),
      updatedAt: now,
    });
  }
  if (activeGestion) {
    configRows.push({
      key: 'active_gestion',
      enc: await encryptJson(dek, { gestion: activeGestion }),
      updatedAt: now,
    });
  }

  await db.transaction(
    'rw',
    [db.vaultMeta, db.syncRecords, db.config],
    async () => {
      await db.syncRecords.clear();
      if (encryptedRows.length > 0) {
        await db.syncRecords.bulkPut(encryptedRows);
      }

      if (configRows.length > 0) {
        await db.config.bulkPut(configRows);
      }

      const existingSync = await db.vaultMeta.get('sync');
      await db.vaultMeta.put({
        ...existingSync,
        key: 'sync',
        initialSyncCompleted: true,
        syncProtocolVersion: 2,
        generalRevision: input.generalRevision,
        configRevision: input.configRevision,
        fechaServidor: input.fechaServidor,
        entityRevisions: input.entityRevisions,
        entityCounts,
        lastSyncAt: now,
        lastSyncError: null,
        backendVersion: input.backendVersion,
        localNormVersion: CURRENT_LOCAL_NORM_VERSION,
        pendingEntityRefresh: [],
        updatedAt: now,
      });
    }
  );

  notifyChange();
}

export interface V2EntityPatch {
  entidad: SyncEntityName;
  revision: string;
  mode: 'changes' | 'snapshot';
  changes?: SyncChangeItem[];
  snapshotRecords?: SyncRawRecord[];
  expectedTotal: number;
}

export interface V2IncrementalCommitInput {
  backendVersion: string | null;
  fechaServidor: string | null;
  generalRevision: string;
  configRevision?: string | null;
  configData?: Record<string, unknown> | null;
  patches: V2EntityPatch[];
}

/**
 * Atomic commit for incremental sync.changes (UPSERT/DELETE) and any oversized-entity snapshot fallbacks.
 */
export async function commitV2IncrementalAtomically(input: V2IncrementalCommitInput): Promise<void> {
  const dek = requireDek();
  const now = new Date().toISOString();

  // Pre-encrypt all rows BEFORE starting the IndexedDB transaction
  const preparedPatches: Array<{
    entidad: SyncEntityName;
    revision: string;
    mode: 'changes' | 'snapshot';
    upserts: EncryptedSyncRecordRow[];
    deleteKeys: string[];
    expectedTotal: number;
  }> = [];

  for (const patch of input.patches) {
    if (patch.mode === 'snapshot') {
      const upserts = await Promise.all(
        (patch.snapshotRecords || []).map((rec) => buildEncryptedSyncRow(dek, patch.entidad, rec))
      );
      preparedPatches.push({
        entidad: patch.entidad,
        revision: patch.revision,
        mode: 'snapshot',
        upserts,
        deleteKeys: [],
        expectedTotal: patch.expectedTotal,
      });
    } else {
      const upsertMap = new Map<string, SyncRawRecord>();
      const deleteIds = new Set<string>();
      for (const ch of patch.changes || []) {
        if (ch.tipo === 'UPSERT') {
          deleteIds.delete(ch.id);
          upsertMap.set(ch.id, { id: ch.id, version: ch.version, datos: ch.datos });
        } else if (ch.tipo === 'DELETE') {
          upsertMap.delete(ch.id);
          deleteIds.add(ch.id);
        }
      }
      const upserts = await Promise.all(
        Array.from(upsertMap.values()).map((rec) => buildEncryptedSyncRow(dek, patch.entidad, rec))
      );
      const deleteKeys = Array.from(deleteIds).map((id) => `${patch.entidad}::${id}`);
      preparedPatches.push({
        entidad: patch.entidad,
        revision: patch.revision,
        mode: 'changes',
        upserts,
        deleteKeys,
        expectedTotal: patch.expectedTotal,
      });
    }
  }

  const configRows: EncryptedConfigRow[] = [];
  if (input.configData) {
    configRows.push({
      key: 'backend_config',
      enc: await encryptJson(dek, input.configData),
      updatedAt: now,
    });
  }

  await db.transaction('rw', [db.vaultMeta, db.syncRecords, db.config], async () => {
    const existingSync = await db.vaultMeta.get('sync');
    const nextEntityRevisions: Partial<Record<SyncEntityName, string>> = {
      ...(existingSync?.entityRevisions || {}),
    };
    const nextEntityCounts: Partial<Record<SyncEntityName, number>> = {
      ...(existingSync?.entityCounts || {}),
    };

    for (const p of preparedPatches) {
      if (p.mode === 'snapshot') {
        await db.syncRecords.where('entidad').equals(p.entidad).delete();
        if (p.upserts.length > 0) {
          await db.syncRecords.bulkPut(p.upserts);
        }
      } else {
        if (p.deleteKeys.length > 0) {
          await db.syncRecords.bulkDelete(p.deleteKeys);
        }
        if (p.upserts.length > 0) {
          await db.syncRecords.bulkPut(p.upserts);
        }
      }
      nextEntityRevisions[p.entidad] = p.revision;
      nextEntityCounts[p.entidad] = await db.syncRecords.where('entidad').equals(p.entidad).count();
    }

    if (configRows.length > 0) {
      await db.config.bulkPut(configRows);
    }

    const refreshedSet = new Set(preparedPatches.map((p) => p.entidad));
    const remainingPending = (existingSync?.pendingEntityRefresh || []).filter(
      (ent) => !refreshedSet.has(ent)
    );

    await db.vaultMeta.put({
      ...existingSync,
      key: 'sync',
      initialSyncCompleted: true,
      syncProtocolVersion: 2,
      generalRevision: input.generalRevision,
      configRevision: input.configRevision !== undefined ? input.configRevision : existingSync?.configRevision ?? null,
      fechaServidor: input.fechaServidor ?? existingSync?.fechaServidor ?? null,
      entityRevisions: nextEntityRevisions,
      entityCounts: nextEntityCounts,
      lastSyncAt: now,
      lastSyncError: null,
      backendVersion: input.backendVersion ?? existingSync?.backendVersion ?? null,
      localNormVersion: CURRENT_LOCAL_NORM_VERSION,
      pendingEntityRefresh: remainingPending,
      updatedAt: now,
    });
  });

  notifyChange();
}

// ============================================================================
// Official Report & Church Summary/Obligation Cache Writes
// ============================================================================

export async function saveCachedReport(
  tipo: CachedReportType,
  gestion: string,
  data: unknown,
  cuentaCodigo = ''
): Promise<void> {
  const dek = requireDek();
  const now = new Date().toISOString();
  const key = cuentaCodigo ? `${tipo}:${gestion}:${cuentaCodigo}` : `${tipo}:${gestion}`;
  const enc = await encryptJson(dek, data);
  await db.reportesCache.put({
    key,
    tipo,
    gestion,
    cuentaCodigo,
    updatedAt: now,
    enc,
  });
  notifyChange();
}

export async function invalidateCachedReportsLocal(): Promise<void> {
  await db.reportesCache.clear();
  notifyChange();
}

export async function saveOfficialReportsBatch(params: {
  gestion: string;
  resultados?: IncomeStatementData | null;
  balance?: BalanceSheetData | null;
  resumen?: PeriodSummaryData | null;
  comprobacion?: unknown;
  mensuales?: unknown;
  iglesiaSummary?: ChurchSummaryData | null;
  iglesiaObligations?: ChurchObligationItem[] | null;
}): Promise<void> {
  const dek = requireDek();
  const now = new Date().toISOString();
  const reportRows: EncryptedReporteCacheRow[] = [];
  const iglesiaRows: EncryptedIglesiaRow[] = [];

  if (params.resultados) {
    reportRows.push({
      key: `resultados:${params.gestion}`,
      tipo: 'resultados',
      gestion: params.gestion,
      cuentaCodigo: '',
      updatedAt: now,
      enc: await encryptJson(dek, params.resultados),
    });
  }
  if (params.balance) {
    reportRows.push({
      key: `balance:${params.gestion}`,
      tipo: 'balance',
      gestion: params.gestion,
      cuentaCodigo: '',
      updatedAt: now,
      enc: await encryptJson(dek, params.balance),
    });
  }
  if (params.resumen) {
    reportRows.push({
      key: `resumen:${params.gestion}`,
      tipo: 'resumen',
      gestion: params.gestion,
      cuentaCodigo: '',
      updatedAt: now,
      enc: await encryptJson(dek, params.resumen),
    });
  }
  if (params.comprobacion) {
    reportRows.push({
      key: `comprobacion:${params.gestion}`,
      tipo: 'comprobacion',
      gestion: params.gestion,
      cuentaCodigo: '',
      updatedAt: now,
      enc: await encryptJson(dek, params.comprobacion),
    });
  }
  if (params.mensuales) {
    reportRows.push({
      key: `mensuales:${params.gestion}`,
      tipo: 'mensuales',
      gestion: params.gestion,
      cuentaCodigo: '',
      updatedAt: now,
      enc: await encryptJson(dek, params.mensuales),
    });
  }
  if (params.iglesiaSummary && params.gestion && params.gestion !== GLOBAL_IGLESIA_GESTION) {
    iglesiaRows.push({
      id: `summary:${params.gestion}`,
      gestion: params.gestion,
      tipo: 'summary',
      enc: await encryptJson(dek, params.iglesiaSummary),
    });
  }
  if (params.iglesiaObligations !== undefined && params.iglesiaObligations !== null) {
    const dedupedObls = normalizeChurchObligations(params.iglesiaObligations);
    for (let i = 0; i < dedupedObls.length; i++) {
      const obl = dedupedObls[i];
      const oblKey = obl.gestionId || obl.id || String(i);
      iglesiaRows.push({
        id: `obligation:${GLOBAL_IGLESIA_GESTION}:${oblKey}`,
        gestion: GLOBAL_IGLESIA_GESTION,
        tipo: 'obligation',
        enc: await encryptJson(dek, obl),
      });
    }
  }

  await db.transaction('rw', [db.reportesCache, db.iglesia], async () => {
    if (reportRows.length > 0) {
      await db.reportesCache.bulkPut(reportRows);
    }
    if (params.iglesiaObligations !== undefined) {
      // Obligations are global: replace all cached obligation rows atomically to prevent cross-gestión duplication
      const existingObl = await db.iglesia.where('tipo').equals('obligation').primaryKeys();
      if (existingObl.length > 0) {
        await db.iglesia.bulkDelete(existingObl);
      }
    }
    if (iglesiaRows.length > 0) {
      await db.iglesia.bulkPut(iglesiaRows);
    }
  });

  notifyChange();
}

export async function saveActiveGestionLocal(gestion: string): Promise<void> {
  const dek = requireDek();
  const now = new Date().toISOString();
  const enc = await encryptJson(dek, { gestion });
  await db.config.put({ key: 'active_gestion', enc, updatedAt: now });
  notifyChange();
}

// ============================================================================
// Unified Local Readers (automatically read v2 syncRecords, fallback to v1)
// ============================================================================

async function isV2Ready(): Promise<boolean> {
  const syncRow = await db.vaultMeta.get('sync');
  return syncRow?.syncProtocolVersion === 2;
}

export async function readConfigLocal(): Promise<Record<string, unknown> | null> {
  if (!activeDek) return null;
  const row = await db.config.get('backend_config');
  if (!row) return null;
  return decryptJson<Record<string, unknown>>(activeDek, row.enc);
}

export async function readActiveGestionLocal(): Promise<string> {
  if (!activeDek) return '';
  const row = await db.config.get('active_gestion');
  if (!row) return '';
  const parsed = await decryptJson<{ gestion?: string }>(activeDek, row.enc);
  return parsed.gestion || '';
}

export async function readGestionesLocal(): Promise<GestionItem[]> {
  if (!activeDek) return [];
  if (await isV2Ready()) {
    const raw = await readSyncEntityRecords('gestiones');
    const items = normalizeGestiones(raw.map((r) => ({ id: r.id, ...r.datos })));
    return items.sort((a, b) => String(b.id).localeCompare(String(a.id)));
  }
  const rows = await db.gestiones.toArray();
  const items = await Promise.all(rows.map((r) => decryptJson<GestionItem>(activeDek!, r.enc)));
  return items.sort((a, b) => String(b.id).localeCompare(String(a.id)));
}

export async function readCuentasLocal(): Promise<AccountItem[]> {
  if (!activeDek) return [];
  if (await isV2Ready()) {
    const raw = await readSyncEntityRecords('cuentas');
    const items = normalizeAccounts(raw.map((r) => ({ id: r.id, version: r.version, ...r.datos })));
    return items.sort((a, b) => {
      const ordDiff = (a.orden ?? 0) - (b.orden ?? 0);
      if (ordDiff !== 0) return ordDiff;
      return a.codigo.localeCompare(b.codigo, undefined, { numeric: true });
    });
  }
  const rows = await db.cuentas.toArray();
  const items = await Promise.all(rows.map((r) => decryptJson<AccountItem>(activeDek!, r.enc)));
  return items.sort((a, b) => a.codigo.localeCompare(b.codigo, undefined, { numeric: true }));
}

export async function readTcHistoryLocal(): Promise<ExchangeRateInfo[]> {
  if (!activeDek) return [];
  if (await isV2Ready()) {
    const raw = await readSyncEntityRecords('tiposCambio');
    const items = normalizeTcHistory(raw.map((r) => ({ id: r.id, ...r.datos })));
    return items
      .sort((a, b) => {
        const cmp = b.fecha.localeCompare(a.fecha);
        if (cmp !== 0) return cmp;
        return b.id.localeCompare(a.id, undefined, { numeric: true });
      })
      .map((x) => x.info);
  }
  const rows = await db.tiposCambio.orderBy('fecha').reverse().toArray();
  return Promise.all(rows.map((r) => decryptJson<ExchangeRateInfo>(activeDek!, r.enc)));
}

export async function readLatestTcLocal(): Promise<ExchangeRateInfo | null> {
  const [history, config] = await Promise.all([readTcHistoryLocal(), readConfigLocal()]);
  const configTc = extractTcFromConfig(config);
  const validHistory = history.filter((h) => h.valor !== null && h.valor > 0);

  // Prefer an explicitly flagged active/vigente entry in tiposCambio if present
  const flaggedVigente = validHistory.find((h) => {
    const rec = h as Record<string, unknown>;
    return rec.Vigente === true || rec.vigente === true || String(rec.Estado || rec.estado || '').toUpperCase() === 'VIGENTE';
  });
  if (flaggedVigente) return flaggedVigente;

  const latestHist = validHistory[0] ?? null;

  if (latestHist && configTc) {
    // If history has a dated entry newer or equal to config date, use latest history; otherwise prefer config TC vigente
    const histDate = (latestHist.fecha || '').slice(0, 10);
    const cfgDate = (configTc.fecha || '').slice(0, 10);
    if (histDate && (!cfgDate || histDate >= cfgDate)) {
      return latestHist;
    }
    return configTc;
  }

  return configTc ?? latestHist ?? null;
}

export async function readLegacyMovimientosLocal(filters: {
  gestion?: string;
  desde?: string;
  hasta?: string;
  cuenta?: string;
}): Promise<JournalRow[]> {
  if (!activeDek) return [];

  let rows: EncryptedMovimientoRow[];
  if (filters.gestion && filters.cuenta) {
    rows = await db.movimientos
      .where('[gestion+cuentaCodigo]')
      .equals([filters.gestion, filters.cuenta])
      .toArray();
  } else if (filters.gestion) {
    rows = await db.movimientos.where('gestion').equals(filters.gestion).toArray();
  } else if (filters.cuenta) {
    rows = await db.movimientos.where('cuentaCodigo').equals(filters.cuenta).toArray();
  } else {
    rows = await db.movimientos.toArray();
  }

  if (filters.desde) {
    rows = rows.filter((r) => !r.fecha || r.fecha >= filters.desde!);
  }
  if (filters.hasta) {
    rows = rows.filter((r) => !r.fecha || r.fecha <= filters.hasta!);
  }

  rows.sort((a, b) => {
    const cmp = a.fecha.localeCompare(b.fecha);
    if (cmp !== 0) return cmp;
    return a.orden - b.orden;
  });

  return Promise.all(rows.map((r) => decryptJson<JournalRow>(activeDek!, r.enc)));
}

export async function readCachedReportLocal<T>(
  tipo: CachedReportType,
  gestion: string,
  cuentaCodigo = ''
): Promise<T | null> {
  if (!activeDek) return null;
  const key = cuentaCodigo ? `${tipo}:${gestion}:${cuentaCodigo}` : `${tipo}:${gestion}`;
  const row = await db.reportesCache.get(key);
  if (!row) return null;
  return decryptJson<T>(activeDek, row.enc);
}

export async function readAllIglesiaSummariesMapLocal(): Promise<Map<string, ChurchSummaryData>> {
  const out = new Map<string, ChurchSummaryData>();
  if (!activeDek) return out;
  const rows = await db.iglesia.where('tipo').equals('summary').toArray();
  for (const r of rows) {
    const parsed = await decryptJson<ChurchSummaryData>(activeDek, r.enc);
    if (parsed) {
      out.set(r.gestion, parsed);
    }
  }
  return out;
}

function isHistoricalSummaryEntry(gestionKey: string, s: ChurchSummaryData): boolean {
  if (s.esHistorica === true) return true;
  if (s.esHistorica === false) return false;
  if (typeof s.anio === 'number' && Number.isFinite(s.anio)) {
    return s.anio <= 2025;
  }
  const m = gestionKey.match(/\b(20\d{2}|19\d{2})\b/);
  return m ? Number(m[1]) <= 2025 : false;
}

export async function readIglesiaSummaryLocal(
  gestion: string,
  activeGestionOverride?: string
): Promise<ChurchSummaryData | null> {
  if (!activeDek) return null;
  if (isAllGestiones(gestion)) {
    const candidateActive =
      (activeGestionOverride && !isAllGestiones(activeGestionOverride) ? activeGestionOverride : '') ||
      (await readActiveGestionLocal());
    if (candidateActive && !isAllGestiones(candidateActive)) {
      const activeRow = await db.iglesia.get(`summary:${candidateActive}`);
      if (activeRow) {
        return decryptJson<ChurchSummaryData>(activeDek, activeRow.enc);
      }
      return null;
    }
    const byGestion = await readAllIglesiaSummariesMapLocal();
    if (byGestion.size === 0) return null;
    const currentEntries = Array.from(byGestion.entries())
      .filter(([gKey, s]) => !isHistoricalSummaryEntry(gKey, s))
      .sort(([a], [b]) => b.localeCompare(a, undefined, { numeric: true }));
    return currentEntries[0]?.[1] ?? null;
  }
  const row = await db.iglesia.get(`summary:${gestion}`);
  if (!row) return null;
  return decryptJson<ChurchSummaryData>(activeDek, row.enc);
}

export async function readIglesiaObligationsLocal(_gestion?: string): Promise<ChurchObligationItem[]> {
  if (!activeDek) return [];
  const allRows = await db.iglesia.where('tipo').equals('obligation').toArray();
  if (allRows.length === 0) return [];

  // Prefer global canonical rows first, then newest gestion fallback if legacy rows still exist
  const sortedRows = [...allRows].sort((a, b) => {
    if (a.gestion === GLOBAL_IGLESIA_GESTION && b.gestion !== GLOBAL_IGLESIA_GESTION) return -1;
    if (b.gestion === GLOBAL_IGLESIA_GESTION && a.gestion !== GLOBAL_IGLESIA_GESTION) return 1;
    return b.gestion.localeCompare(a.gestion, undefined, { numeric: true });
  });

  const rawItems = await Promise.all(
    sortedRows.map((r) => decryptJson<ChurchObligationItem>(activeDek!, r.enc))
  );
  const deduped = normalizeChurchObligations(rawItems);

  return deduped.sort((a, b) => {
    const aKey = String(a.gestionId || a.id || '').toUpperCase();
    const bKey = String(b.gestionId || b.id || '').toUpperCase();
    const aHist = aKey === 'IGLESIA_HISTORICA' || a.anio === null ? 1 : 0;
    const bHist = bKey === 'IGLESIA_HISTORICA' || b.anio === null ? 1 : 0;
    if (aHist !== bHist) return aHist - bHist;
    const aYr = a.anio ?? 0;
    const bYr = b.anio ?? 0;
    if (aYr !== bYr) return bYr - aYr;
    return String(b.gestion || b.periodo || bKey).localeCompare(
      String(a.gestion || a.periodo || aKey),
      undefined,
      { numeric: true }
    );
  });
}

export async function readIglesiaRecordsLocal(gestion?: string): Promise<ChurchRecordItem[]> {
  if (!activeDek) return [];
  if (await isV2Ready()) {
    const raw = await readSyncEntityRecords('iglesia');
    const normalized = normalizeChurchRecords(raw.map((r) => ({ id: r.id, ...r.datos })));
    const filtered =
      gestion && !isAllGestiones(gestion)
        ? normalized.filter((item) => !item.gestion || item.gestion === gestion)
        : normalized;
    return filtered.sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
  }
  return [];
}

export async function readPlantillasLocal(): Promise<PlantillaItem[]> {
  if (!activeDek) return [];
  if (await isV2Ready()) {
    const raw = await readSyncEntityRecords('plantillas');
    return normalizePlantillas(raw.map((r) => ({ id: r.id, ...r.datos })));
  }
  const rows = await db.plantillas.toArray();
  return Promise.all(rows.map((r) => decryptJson<PlantillaItem>(activeDek!, r.enc)));
}

export async function readRecurrentesLocal(gestion?: string): Promise<PendingRecurrentItem[]> {
  if (!activeDek) return [];
  if (await isV2Ready()) {
    const raw = await readSyncEntityRecords('recurrentes');
    const items = normalizeRecurrentes(raw.map((r) => ({ id: r.id, ...r.datos })));
    if (!gestion) return items;
    const matched = items.filter((r) => !r.gestion || String(r.gestion) === gestion);
    return matched.length > 0 ? matched : items;
  }
  const allRows = await db.recurrentes.toArray();
  const filtered = gestion ? allRows.filter((r) => !r.gestion || r.gestion === gestion) : allRows;
  const effective = filtered.length > 0 ? filtered : allRows;
  return Promise.all(effective.map((r) => decryptJson<PendingRecurrentItem>(activeDek!, r.enc)));
}

export async function readPendientesLocal(gestion?: string): Promise<PendingRecurrentItem[]> {
  if (!activeDek) return [];
  if (await isV2Ready()) {
    const raw = await readSyncEntityRecords('pendientes');
    const items: PendingRecurrentItem[] = normalizeRecurrentes(
      raw.map((r) => ({ id: r.id, ...r.datos }))
    ).map((p) => ({
      ...p,
      pendiente: true,
    }));
    const activeOnly = items.filter((p) => {
      const st = String(p.estado || '').toLowerCase();
      return st !== 'confirmado' && st !== 'omitido' && st !== 'eliminado' && st !== 'skipped';
    });
    if (!gestion) return activeOnly;
    const matched = activeOnly.filter((p) => !p.gestion || String(p.gestion) === gestion);
    return matched.length > 0 ? matched : activeOnly;
  }
  const allRows = await db.pendientes.toArray();
  const filtered = gestion ? allRows.filter((r) => !r.gestion || r.gestion === gestion) : allRows;
  const effective = filtered.length > 0 ? filtered : allRows;
  return Promise.all(effective.map((r) => decryptJson<PendingRecurrentItem>(activeDek!, r.enc)));
}

export async function readConciliacionesLocal(gestion?: string): Promise<ConciliacionItem[]> {
  if (!activeDek) return [];
  if (await isV2Ready()) {
    const raw = await readSyncEntityRecords('conciliaciones');
    const items = normalizeConciliacionesList(raw.map((r) => ({ id: r.id, ...r.datos })));
    const filtered = gestion ? items.filter((c) => !c.gestion || c.gestion === gestion) : items;
    return filtered.sort((a, b) =>
      String(b.fechaCorte || b.fecha || '').localeCompare(String(a.fechaCorte || a.fecha || ''))
    );
  }
  const allRows = await db.conciliaciones.toArray();
  const filtered = gestion ? allRows.filter((r) => !r.gestion || r.gestion === gestion) : allRows;
  const items = await Promise.all(filtered.map((r) => decryptJson<ConciliacionItem>(activeDek!, r.enc)));
  return items.sort((a, b) =>
    String(b.fechaCorte || b.fecha || '').localeCompare(String(a.fechaCorte || a.fecha || ''))
  );
}

export async function readConciliacionDetallesLocal(conciliacionId: string): Promise<ConciliacionDetalleItem[]> {
  if (!activeDek || !conciliacionId) return [];
  if (await isV2Ready()) {
    const raw = await readSyncEntityRecords('conciliacionDetalle');
    const matched = raw.filter((rec) => {
      const cid = String(
        rec.datos.conciliacionId ?? rec.datos.ID_Conciliacion ?? rec.datos.idConciliacion ?? ''
      );
      return cid === conciliacionId;
    });
    return matched
      .map((rec) => {
        const d = rec.datos;
        return {
          ...d,
          id: rec.id,
          conciliacionId,
          fecha: parseIsoDateSafe(d.Fecha_Contable ?? d.fechaContable ?? d.fecha ?? d.Fecha) || undefined,
          glosa:
            typeof (d.glosa ?? d.Glosa ?? d.glosa1 ?? d.detalle ?? d.descripcion) === 'string'
              ? String(d.glosa ?? d.Glosa ?? d.glosa1 ?? d.detalle ?? d.descripcion)
              : undefined,
          monto: typeof (d.monto ?? d.Monto ?? d.importe) === 'number' ? Number(d.monto ?? d.Monto ?? d.importe) : null,
          debe: typeof (d.debe ?? d.Debe) === 'number' ? Number(d.debe ?? d.Debe) : null,
          haber: typeof (d.haber ?? d.Haber) === 'number' ? Number(d.haber ?? d.Haber) : null,
          moneda: typeof (d.moneda ?? d.Moneda) === 'string' ? String(d.moneda ?? d.Moneda) : undefined,
          verificado: Boolean(d.verificado ?? d.Verificado ?? d.conciliado),
          estado: typeof (d.estado ?? d.Estado) === 'string' ? String(d.estado ?? d.Estado) : undefined,
        } as ConciliacionDetalleItem;
      })
      .sort((a, b) => String(a.fecha || '').localeCompare(String(b.fecha || '')));
  }
  const rows = await db.conciliacionDetalles.where('conciliacionId').equals(conciliacionId).toArray();
  rows.sort((a, b) => a.fecha.localeCompare(b.fecha));
  return Promise.all(rows.map((r) => decryptJson<ConciliacionDetalleItem>(activeDek!, r.enc)));
}

export async function readPreferenceLocal<T>(key: string): Promise<T | null> {
  if (!activeDek) return null;
  const row = await db.preferencias.get(key);
  if (!row) return null;
  return decryptJson<T>(activeDek, row.enc);
}

export async function writePreferenceLocal(key: string, value: unknown): Promise<void> {
  if (!activeDek) return;
  const enc = await encryptJson(activeDek, value);
  await db.preferencias.put({
    key,
    enc,
    updatedAt: new Date().toISOString(),
  });
}

// Re-export legacy types for compatibility
export type {
  EncryptedAsientoRow,
  EncryptedConciliacionDetalleRow,
  EncryptedConciliacionRow,
  EncryptedCuentaRow,
  EncryptedGestionRow,
  EncryptedMovimientoRow,
  EncryptedPendienteRow,
  EncryptedPlantillaRow,
  EncryptedRecurrenteRow,
  EncryptedTipoCambioRow,
};
