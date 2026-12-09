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
  type RecurrenteScheduleItem,
  type SyncChangeItem,
  type SyncEntityName,
  type SyncRawRecord,
  type TcMode,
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
  extractTcModeFromConfig,
  normalizeAccounts,
  normalizeChurchObligations,
  normalizeChurchRecords,
  normalizeConciliacionDetalle,
  normalizeConciliacionesList,
  normalizeGestiones,
  normalizePendientes,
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

const pendingBackgroundGestions = new Set<string>();

function extractGestionYearTag(value?: string | null): number | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const match = raw.match(/\b(20\d{2}|19\d{2})\b/);
  return match ? Number(match[1]) : null;
}

function gestionsMatchTag(a?: string | null, b?: string | null): boolean {
  const sa = String(a ?? '').trim();
  const sb = String(b ?? '').trim();
  if (!sa || !sb) return false;
  if (sa === sb) return true;
  const ya = extractGestionYearTag(sa);
  const yb = extractGestionYearTag(sb);
  return ya !== null && yb !== null && ya === yb;
}

export function markReportsPendingBackgroundSync(gestions: string[]): void {
  let changed = false;
  for (const g of gestions) {
    const trimmed = String(g ?? '').trim();
    if (!trimmed) continue;
    const key = isAllGestiones(trimmed) ? 'ALL' : trimmed;
    if (!pendingBackgroundGestions.has(key)) {
      pendingBackgroundGestions.add(key);
      changed = true;
    }
    const yr = extractGestionYearTag(trimmed);
    if (yr !== null && !pendingBackgroundGestions.has(String(yr))) {
      pendingBackgroundGestions.add(String(yr));
      changed = true;
    }
  }
  if (changed) notifyChange();
}

export function clearReportsPendingBackgroundSync(gestions?: string[]): void {
  if (pendingBackgroundGestions.size === 0) return;
  if (!gestions || gestions.length === 0) {
    pendingBackgroundGestions.clear();
    notifyChange();
    return;
  }
  let changed = false;
  for (const g of gestions) {
    const trimmed = String(g ?? '').trim();
    if (!trimmed) continue;
    const key = isAllGestiones(trimmed) ? 'ALL' : trimmed;
    if (pendingBackgroundGestions.delete(key)) changed = true;
    const yr = extractGestionYearTag(trimmed);
    if (yr !== null && pendingBackgroundGestions.delete(String(yr))) changed = true;
    for (const existing of Array.from(pendingBackgroundGestions)) {
      if (gestionsMatchTag(existing, trimmed)) {
        pendingBackgroundGestions.delete(existing);
        changed = true;
      }
    }
  }
  if (changed) notifyChange();
}

export function isReportPendingBackgroundSync(gestion?: string): boolean {
  if (pendingBackgroundGestions.size === 0) return false;
  if (!gestion || isAllGestiones(gestion)) {
    return pendingBackgroundGestions.size > 0;
  }
  if (pendingBackgroundGestions.has('*') || pendingBackgroundGestions.has(gestion)) {
    return true;
  }
  for (const pending of pendingBackgroundGestions) {
    if (pending !== 'ALL' && gestionsMatchTag(pending, gestion)) {
      return true;
    }
  }
  return false;
}

export function getLocalDataVersion(): number {
  return dataVersion;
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
export const CURRENT_LOCAL_NORM_VERSION = 6;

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
      const prevNormVer = latestSync?.localNormVersion ?? 1;
      const mergedPending =
        prevNormVer < 3
          ? Array.from(
              new Set<SyncEntityName>([
                ...(latestSync?.pendingEntityRefresh || []),
                'asientos',
                'movimientos',
              ])
            )
          : Array.isArray(latestSync?.pendingEntityRefresh)
            ? latestSync!.pendingEntityRefresh!
            : [];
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

/**
 * Atomically invalidates all local accounting tables, cached reports, revisions,
 * and active gestion cache after a backup restore, while preserving the local
 * vault encryption key (`vaultMeta.vault`) and user preferences.
 */
export async function invalidateLocalAccountingForRestore(): Promise<void> {
  await clearAllAccountingTables();
  await db.preferencias.delete('active_gestion').catch(() => {});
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
    localNormVersion: CURRENT_LOCAL_NORM_VERSION,
    pendingEntityRefresh: [],
    updatedAt: new Date().toISOString(),
  });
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
  manifestEntityRevisions?: Partial<Record<SyncEntityName, string>>;
  expectedConfigRevision?: string | null;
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
    const rawActiveFromCfg =
      input.configData.gestionActual ??
      input.configData.gestionActiva ??
      input.configData.gestion_activa ??
      input.configData.gestion;
    const cfgActiveId =
      typeof rawActiveFromCfg === 'string' && rawActiveFromCfg.trim()
        ? rawActiveFromCfg.trim()
        : typeof rawActiveFromCfg === 'number' && Number.isFinite(rawActiveFromCfg)
          ? String(Math.trunc(rawActiveFromCfg))
          : '';
    if (cfgActiveId) {
      configRows.push({
        key: 'active_gestion',
        enc: await encryptJson(dek, { gestion: cfgActiveId }),
        updatedAt: now,
      });
    }
  }

  const deletedGestionIds = new Set<string>();
  const gestionesSnapshotIds = new Set<string>();
  let hasGestionesSnapshot = false;
  for (const p of preparedPatches) {
    if (p.entidad !== 'gestiones') continue;
    if (p.mode === 'snapshot') {
      hasGestionesSnapshot = true;
      for (const row of p.upserts) {
        gestionesSnapshotIds.add(row.id);
      }
    } else {
      for (const dk of p.deleteKeys) {
        const idPart = dk.startsWith('gestiones::') ? dk.slice('gestiones::'.length) : dk;
        if (idPart) deletedGestionIds.add(idPart);
      }
    }
  }

  const touchedAccountingGestions = new Set<string>();
  const touchedChurchGestions = new Set<string>();
  const touchedTcYears = new Set<number>();
  let hasCuentasPatch = false;
  let hasTiposCambioPatch = false;
  let hasAccountingSnapshot = false;
  let hasChurchSnapshot = false;

  for (const p of preparedPatches) {
    const hasPayload = p.mode === 'snapshot' ? p.upserts.length > 0 : p.upserts.length > 0 || p.deleteKeys.length > 0;
    if (!hasPayload) continue;
    if (p.entidad === 'cuentas') {
      hasCuentasPatch = true;
    } else if (p.entidad === 'tiposCambio') {
      hasTiposCambioPatch = true;
      for (const row of p.upserts) {
        const yr = extractGestionYearTag(row.gestion) ?? extractGestionYearTag(row.fecha);
        if (yr !== null) touchedTcYears.add(yr);
      }
    } else if (p.entidad === 'movimientos' || p.entidad === 'asientos') {
      if (p.mode === 'snapshot') hasAccountingSnapshot = true;
      for (const row of p.upserts) {
        const tag = row.gestion || (row.fecha ? row.fecha.slice(0, 4) : '');
        if (tag) {
          touchedAccountingGestions.add(tag);
          touchedChurchGestions.add(tag);
        }
      }
    } else if (p.entidad === 'iglesia') {
      if (p.mode === 'snapshot') hasChurchSnapshot = true;
      for (const row of p.upserts) {
        const tag = row.gestion || (row.fecha ? row.fecha.slice(0, 4) : '');
        if (tag) {
          touchedAccountingGestions.add(tag);
          touchedChurchGestions.add(tag);
        }
      }
    } else if (p.entidad === 'gestiones' && p.mode === 'changes') {
      for (const row of p.upserts) {
        if (row.id) {
          touchedAccountingGestions.add(row.id);
          touchedChurchGestions.add(row.id);
        }
      }
    }
  }

  await db.transaction('rw', [db.vaultMeta, db.syncRecords, db.config, db.reportesCache, db.iglesia], async () => {
    const existingSync = await db.vaultMeta.get('sync');
    const nextEntityRevisions: Partial<Record<SyncEntityName, string>> = {
      ...(existingSync?.entityRevisions || {}),
    };
    const nextEntityCounts: Partial<Record<SyncEntityName, number>> = {
      ...(existingSync?.entityCounts || {}),
    };

    // Inspect records about to be deleted BEFORE bulkDelete so we know which gestiones changed
    for (const p of preparedPatches) {
      if (p.mode === 'changes' && p.deleteKeys.length > 0) {
        if (
          p.entidad === 'movimientos' ||
          p.entidad === 'asientos' ||
          p.entidad === 'iglesia' ||
          p.entidad === 'tiposCambio'
        ) {
          const preDeleted = await db.syncRecords.bulkGet(p.deleteKeys);
          for (const row of preDeleted) {
            if (!row) continue;
            const tag = row.gestion || (row.fecha ? row.fecha.slice(0, 4) : '');
            if (p.entidad === 'tiposCambio') {
              const yr = extractGestionYearTag(tag);
              if (yr !== null) touchedTcYears.add(yr);
            } else if (tag) {
              touchedAccountingGestions.add(tag);
              touchedChurchGestions.add(tag);
            }
          }
        }
      }
    }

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

    // Read closed historical gestiones so unrelated syncs (e.g., tiposCambio or another year)
    // preserve closed historical db.iglesia summaries (2017, 2018, 2019, etc.)
    const allGestionRows = await db.syncRecords.where('entidad').equals('gestiones').toArray();
    const closedHistoricalTags = new Set<string>();
    const openModernTags = new Set<string>();
    for (const grow of allGestionRows) {
      try {
        const parsed = await decryptJson<SyncRawRecord>(dek, grow.enc);
        const norm = normalizeGestiones([{ id: parsed.id, ...parsed.datos }])[0];
        if (norm) {
          if (norm.cerrada) {
            closedHistoricalTags.add(norm.id);
            if (norm.anio) closedHistoricalTags.add(String(norm.anio));
          } else {
            openModernTags.add(norm.id);
            if (norm.anio) openModernTags.add(String(norm.anio));
          }
        }
      } catch {
        // Ignore single malformed row
      }
    }

    const isClosedTag = (g: string): boolean => {
      if (closedHistoricalTags.has(g)) return true;
      const yr = extractGestionYearTag(g);
      return yr !== null && closedHistoricalTags.has(String(yr));
    };

    if (hasCuentasPatch || hasAccountingSnapshot) {
      await db.reportesCache.clear();
    } else if (hasTiposCambioPatch || touchedAccountingGestions.size > 0 || deletedGestionIds.size > 0) {
      const targetYears = Array.from(touchedAccountingGestions)
        .map((g) => extractGestionYearTag(g))
        .filter((y): y is number => y !== null);
      for (const y of touchedTcYears) targetYears.push(y);
      const minTouchedYear = targetYears.length > 0 ? Math.min(...targetYears) : null;

      const reportRows = await db.reportesCache.toArray();
      const keysToDelete: string[] = [];
      for (const r of reportRows) {
        if (!r.gestion || r.gestion === 'ALL') {
          keysToDelete.push(r.key);
          continue;
        }
        if (deletedGestionIds.has(r.gestion)) {
          keysToDelete.push(r.key);
          continue;
        }
        if (hasTiposCambioPatch && !isClosedTag(r.gestion)) {
          keysToDelete.push(r.key);
          continue;
        }
        const matchedDirect = Array.from(touchedAccountingGestions).some((tg) =>
          gestionsMatchTag(tg, r.gestion)
        );
        if (matchedDirect) {
          keysToDelete.push(r.key);
          continue;
        }
        if (
          minTouchedYear !== null &&
          (r.tipo === 'balance' || r.tipo === 'comprobacion' || r.tipo === 'resumen')
        ) {
          const rowYr = extractGestionYearTag(r.gestion);
          if (rowYr !== null && rowYr >= minTouchedYear) {
            keysToDelete.push(r.key);
          }
        }
      }
      if (keysToDelete.length > 0) {
        await db.reportesCache.bulkDelete(keysToDelete);
      }
    } else if (hasGestionesSnapshot) {
      const cachedReportRows = await db.reportesCache.toArray();
      const staleReportKeys = cachedReportRows
        .filter((r) => r.gestion && r.gestion !== 'ALL' && !gestionesSnapshotIds.has(r.gestion))
        .map((r) => r.key);
      if (staleReportKeys.length > 0) {
        await db.reportesCache.bulkDelete(staleReportKeys);
      }
    }

    // Targeted invalidation for db.iglesia summaries (never wipe closed historical summaries
    // unless their own church/accounting/gestion data actually changed or a full church snapshot arrived)
    const summaryRows = await db.iglesia.where('tipo').equals('summary').toArray();
    if (summaryRows.length > 0) {
      const iglesiaIdsToDelete: string[] = [];
      for (const sr of summaryRows) {
        const g = sr.gestion;
        if (deletedGestionIds.has(g)) {
          iglesiaIdsToDelete.push(sr.id);
          continue;
        }
        if (hasGestionesSnapshot && g && g !== GLOBAL_IGLESIA_GESTION && !gestionesSnapshotIds.has(g)) {
          iglesiaIdsToDelete.push(sr.id);
          continue;
        }
        if (hasChurchSnapshot) {
          iglesiaIdsToDelete.push(sr.id);
          continue;
        }
        const matchedDirectChurch = Array.from(touchedChurchGestions).some((tg) =>
          gestionsMatchTag(tg, g)
        );
        if (matchedDirectChurch) {
          iglesiaIdsToDelete.push(sr.id);
          continue;
        }
        // Account config changes or FX changes may affect OPEN gestiones, never unrelated closed historical ones
        if ((hasCuentasPatch || hasTiposCambioPatch || hasAccountingSnapshot) && !isClosedTag(g)) {
          iglesiaIdsToDelete.push(sr.id);
        }
      }
      if (iglesiaIdsToDelete.length > 0) {
        await db.iglesia.bulkDelete(iglesiaIdsToDelete);
      }
    }
    if (deletedGestionIds.size > 0) {
      for (const gid of deletedGestionIds) {
        await db.iglesia.where('gestion').equals(gid).delete();
      }
    }

    if (configRows.length > 0) {
      await db.config.bulkPut(configRows);
    }

    const refreshedSet = new Set(preparedPatches.map((p) => p.entidad));
    const remainingPending = (existingSync?.pendingEntityRefresh || []).filter(
      (ent) => !refreshedSet.has(ent)
    );

    const nextConfigRevision =
      input.configRevision !== undefined ? input.configRevision : existingSync?.configRevision ?? null;
    let nextGeneralRevision: string | null = existingSync?.generalRevision ?? null;
    if (remainingPending.length === 0) {
      if (!input.manifestEntityRevisions) {
        nextGeneralRevision = input.generalRevision;
      } else {
        const allEntitiesMatch = SYNC_ENTITIES.every((ent) => {
          const expected = (input.manifestEntityRevisions?.[ent] ?? '').trim();
          const actual = (nextEntityRevisions[ent] ?? '').trim();
          return expected === actual;
        });
        const expectedCfg = input.expectedConfigRevision;
        const configMatches =
          expectedCfg === undefined ||
          expectedCfg === null ||
          expectedCfg.trim() === (nextConfigRevision ?? '').trim();
        if (allEntitiesMatch && configMatches) {
          nextGeneralRevision = input.generalRevision;
        }
      }
    }

    await db.vaultMeta.put({
      ...existingSync,
      key: 'sync',
      initialSyncCompleted: true,
      syncProtocolVersion: 2,
      generalRevision: nextGeneralRevision,
      configRevision: nextConfigRevision,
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

export async function invalidateAffectedReportsLocal(options: {
  gestiones?: string[];
  churchGestions?: string[];
  includeSubsequentBalance?: boolean;
  includeAll?: boolean;
  preserveClosedHistoricalChurchSummaries?: boolean;
  clearAllReports?: boolean;
}): Promise<void> {
  const targetGestions = (options.gestiones || []).filter(Boolean);
  const churchTargets = (options.churchGestions || targetGestions).filter(Boolean);
  const targetYears = targetGestions
    .map((g) => extractGestionYearTag(g))
    .filter((y): y is number => y !== null);
  const minYear = targetYears.length > 0 ? Math.min(...targetYears) : null;

  const closedSet = new Set<string>();
  if (options.preserveClosedHistoricalChurchSummaries && activeDek) {
    const gestiones = await readGestionesLocal();
    for (const g of gestiones) {
      if (g.cerrada) {
        closedSet.add(g.id);
        if (g.anio) closedSet.add(String(g.anio));
      }
    }
  }

  await db.transaction('rw', [db.reportesCache, db.iglesia], async () => {
    if (options.clearAllReports) {
      await db.reportesCache.clear();
    } else if (targetGestions.length > 0 || options.includeAll) {
      const reportRows = await db.reportesCache.toArray();
      const keysToDelete: string[] = [];
      for (const r of reportRows) {
        if (r.gestion === 'ALL') {
          if (options.includeAll !== false) keysToDelete.push(r.key);
          continue;
        }
        if (targetGestions.some((tg) => gestionsMatchTag(tg, r.gestion))) {
          keysToDelete.push(r.key);
          continue;
        }
        if (
          options.includeSubsequentBalance &&
          minYear !== null &&
          (r.tipo === 'balance' || r.tipo === 'comprobacion' || r.tipo === 'resumen')
        ) {
          const yr = extractGestionYearTag(r.gestion);
          if (yr !== null && yr >= minYear) {
            keysToDelete.push(r.key);
          }
        }
      }
      if (keysToDelete.length > 0) {
        await db.reportesCache.bulkDelete(keysToDelete);
      }
    }

    if (churchTargets.length > 0) {
      const summaryRows = await db.iglesia.where('tipo').equals('summary').toArray();
      const idsToDelete: string[] = [];
      for (const sr of summaryRows) {
        const matched = churchTargets.some((tg) => gestionsMatchTag(tg, sr.gestion));
        if (!matched) continue;
        if (options.preserveClosedHistoricalChurchSummaries) {
          const yr = extractGestionYearTag(sr.gestion);
          const isExplicit = (options.churchGestions || []).some((tg) => gestionsMatchTag(tg, sr.gestion));
          if (!isExplicit && (closedSet.has(sr.gestion) || (yr !== null && closedSet.has(String(yr))))) {
            continue;
          }
        }
        idsToDelete.push(sr.id);
      }
      if (idsToDelete.length > 0) {
        await db.iglesia.bulkDelete(idsToDelete);
      }
    }
  });

  notifyChange();
}

export async function purgeGestionCacheLocal(gestionId: string): Promise<void> {
  if (!gestionId) return;
  await db.transaction('rw', [db.reportesCache, db.iglesia], async () => {
    await db.reportesCache.where('gestion').equals(gestionId).delete();
    await db.iglesia.where('gestion').equals(gestionId).delete();
  });
  notifyChange();
}

export async function applyGestionLifecycleLocal(params: {
  action: 'close' | 'reopen';
  gestionId: string;
  tcCierre?: number | null;
  resultadoAnualBs?: number | null;
  nextGestionId?: string | null;
  nextGestionYear?: number | null;
  createNextGestion?: boolean;
  setActiveGestionId?: string | null;
}): Promise<void> {
  if (!activeDek || !params.gestionId) return;
  const dek = activeDek;
  const now = new Date().toISOString();

  if (await isV2Ready()) {
    const rawGestiones = await readSyncEntityRecords('gestiones');
    const upserts: EncryptedSyncRecordRow[] = [];
    let foundTarget = false;
    let foundNext = false;

    for (const rec of rawGestiones) {
      const id = rec.id;
      const isTarget = id === params.gestionId || gestionsMatchTag(id, params.gestionId);
      const isNext = params.nextGestionId ? id === params.nextGestionId : false;

      if (isTarget) {
        foundTarget = true;
        const nextDatos: Record<string, unknown> = {
          ...rec.datos,
          id,
          Estado: params.action === 'close' ? 'CERRADA' : 'ABIERTA',
          estado: params.action === 'close' ? 'CERRADA' : 'ABIERTA',
          Cerrada: params.action === 'close',
          cerrada: params.action === 'close',
          ...(params.action === 'close' && params.tcCierre !== undefined && params.tcCierre !== null
            ? { TC_Cierre: params.tcCierre, tcCierre: params.tcCierre }
            : {}),
          ...(params.action === 'close' &&
          params.resultadoAnualBs !== undefined &&
          params.resultadoAnualBs !== null
            ? { Resultado_Anual_Bs: params.resultadoAnualBs, resultadoAnualBs: params.resultadoAnualBs }
            : {}),
          ...(params.setActiveGestionId
            ? {
                Activa: id === params.setActiveGestionId,
                activa: id === params.setActiveGestionId,
              }
            : params.action === 'close'
              ? { Activa: false, activa: false }
              : {}),
        };
        upserts.push(
          await buildEncryptedSyncRow(dek, 'gestiones', {
            id,
            version: rec.version || '1',
            datos: nextDatos,
          })
        );
      } else if (isNext || params.setActiveGestionId) {
        if (isNext) foundNext = true;
        const shouldBeActive = params.setActiveGestionId ? id === params.setActiveGestionId : undefined;
        if (shouldBeActive !== undefined) {
          const nextDatos: Record<string, unknown> = {
            ...rec.datos,
            id,
            Activa: shouldBeActive,
            activa: shouldBeActive,
          };
          upserts.push(
            await buildEncryptedSyncRow(dek, 'gestiones', {
              id,
              version: rec.version || '1',
              datos: nextDatos,
            })
          );
        }
      }
    }

    if (!foundTarget) {
      const yr = extractGestionYearTag(params.gestionId);
      upserts.push(
        await buildEncryptedSyncRow(dek, 'gestiones', {
          id: params.gestionId,
          version: '1',
          datos: {
            id: params.gestionId,
            ID_Gestion: params.gestionId,
            ...(yr !== null ? { Anio: yr, anio: yr } : {}),
            Estado: params.action === 'close' ? 'CERRADA' : 'ABIERTA',
            estado: params.action === 'close' ? 'CERRADA' : 'ABIERTA',
            Cerrada: params.action === 'close',
            cerrada: params.action === 'close',
            ...(params.tcCierre !== undefined && params.tcCierre !== null ? { TC_Cierre: params.tcCierre } : {}),
            ...(params.resultadoAnualBs !== undefined && params.resultadoAnualBs !== null
              ? { Resultado_Anual_Bs: params.resultadoAnualBs }
              : {}),
            Activa: params.setActiveGestionId === params.gestionId,
          },
        })
      );
    }

    if (params.createNextGestion && params.nextGestionId && !foundNext) {
      const nextYr = params.nextGestionYear ?? extractGestionYearTag(params.nextGestionId);
      upserts.push(
        await buildEncryptedSyncRow(dek, 'gestiones', {
          id: params.nextGestionId,
          version: '1',
          datos: {
            id: params.nextGestionId,
            ID_Gestion: params.nextGestionId,
            ...(nextYr !== null ? { Anio: nextYr, anio: nextYr, nombre: `Gestión ${nextYr}` } : {}),
            Estado: 'ABIERTA',
            estado: 'ABIERTA',
            Cerrada: false,
            cerrada: false,
            Activa: params.setActiveGestionId === params.nextGestionId,
            activa: params.setActiveGestionId === params.nextGestionId,
          },
        })
      );
    }

    const configRowsToPut: EncryptedConfigRow[] = [];
    if (params.setActiveGestionId) {
      configRowsToPut.push({
        key: 'active_gestion',
        enc: await encryptJson(dek, { gestion: params.setActiveGestionId }),
        updatedAt: now,
      });
      const existingCfg = (await readConfigLocal()) || {};
      configRowsToPut.push({
        key: 'backend_config',
        enc: await encryptJson(dek, {
          ...existingCfg,
          gestionActual: params.setActiveGestionId,
          gestionActiva: params.setActiveGestionId,
        }),
        updatedAt: now,
      });
    }

    await db.transaction('rw', [db.syncRecords, db.config], async () => {
      if (upserts.length > 0) {
        await db.syncRecords.bulkPut(upserts);
      }
      if (configRowsToPut.length > 0) {
        await db.config.bulkPut(configRowsToPut);
      }
    });
  } else if (params.setActiveGestionId) {
    await saveActiveGestionLocal(params.setActiveGestionId);
  }

  const affected = [
    params.gestionId,
    ...(params.nextGestionId ? [params.nextGestionId] : []),
    ...(params.setActiveGestionId ? [params.setActiveGestionId] : []),
  ];
  await invalidateAffectedReportsLocal({
    gestiones: affected,
    churchGestions: affected,
    includeSubsequentBalance: true,
    includeAll: true,
    preserveClosedHistoricalChurchSummaries: true,
  });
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

export async function readTcModeLocal(): Promise<TcMode> {
  const config = await readConfigLocal();
  return extractTcModeFromConfig(config);
}

export async function patchBackendConfigLocal(patch: Record<string, unknown>): Promise<void> {
  const dek = requireDek();
  const existing = (await readConfigLocal()) || {};
  const merged = { ...existing, ...patch };
  const now = new Date().toISOString();
  const enc = await encryptJson(dek, merged);
  await db.config.put({ key: 'backend_config', enc, updatedAt: now });
  notifyChange();
}

export async function readLatestTcLocal(): Promise<ExchangeRateInfo | null> {
  const [history, config] = await Promise.all([readTcHistoryLocal(), readConfigLocal()]);
  const configTc = extractTcFromConfig(config);
  const tcModo = extractTcModeFromConfig(config);
  const validHistory = history.filter((h) => h.valor !== null && h.valor > 0);

  // Prefer an explicitly flagged active/vigente entry in tiposCambio if present
  const flaggedVigente = validHistory.find((h) => {
    const rec = h as Record<string, unknown>;
    return rec.Vigente === true || rec.vigente === true || String(rec.Estado || rec.estado || '').toUpperCase() === 'VIGENTE';
  });
  if (flaggedVigente) return { ...flaggedVigente, modo: flaggedVigente.modo ?? tcModo };

  const latestHist = validHistory[0] ?? null;

  if (latestHist && configTc) {
    // If history has a dated entry newer or equal to config date, use latest history; otherwise prefer config TC vigente
    const histDate = (latestHist.fecha || '').slice(0, 10);
    const cfgDate = (configTc.fecha || '').slice(0, 10);
    if (histDate && (!cfgDate || histDate >= cfgDate)) {
      return { ...latestHist, modo: latestHist.modo ?? tcModo };
    }
    return { ...configTc, modo: configTc.modo ?? tcModo };
  }

  const resolved = configTc ?? latestHist ?? null;
  return resolved ? { ...resolved, modo: resolved.modo ?? tcModo } : null;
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

function buildGestionLookupCandidates(gestion: string): string[] {
  const trimmed = (gestion || '').trim();
  if (!trimmed) return [];
  const out = new Set<string>([trimmed]);
  const yrMatch = trimmed.match(/\b(20\d{2}|19\d{2})\b/);
  if (yrMatch) {
    const yr = yrMatch[1];
    out.add(yr);
    out.add(`GES_${yr}`);
    out.add(`G_${yr}`);
    out.add(`GESTION_${yr}`);
  }
  return Array.from(out);
}

export async function readCachedReportLocal<T>(
  tipo: CachedReportType,
  gestion: string,
  cuentaCodigo = ''
): Promise<T | null> {
  if (!activeDek) return null;
  const candidates = buildGestionLookupCandidates(gestion);
  if (candidates.length === 0) {
    const key = cuentaCodigo ? `${tipo}:${gestion}:${cuentaCodigo}` : `${tipo}:${gestion}`;
    const row = await db.reportesCache.get(key);
    return row ? decryptJson<T>(activeDek, row.enc) : null;
  }
  for (const g of candidates) {
    const key = cuentaCodigo ? `${tipo}:${g}:${cuentaCodigo}` : `${tipo}:${g}`;
    const row = await db.reportesCache.get(key);
    if (row) return decryptJson<T>(activeDek, row.enc);
  }
  return null;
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

async function lookupIglesiaSummaryByGestion(target: string): Promise<ChurchSummaryData | null> {
  if (!activeDek || !target) return null;
  for (const cand of buildGestionLookupCandidates(target)) {
    const row = await db.iglesia.get(`summary:${cand}`);
    if (row) {
      return decryptJson<ChurchSummaryData>(activeDek, row.enc);
    }
  }
  const yrMatch = target.match(/\b(20\d{2}|19\d{2})\b/);
  const targetYear = yrMatch ? Number(yrMatch[1]) : null;
  if (targetYear !== null) {
    const byGestion = await readAllIglesiaSummariesMapLocal();
    for (const [gKey, summary] of byGestion.entries()) {
      if (summary.anio === targetYear) return summary;
      const gYr = (summary.gestion || gKey).match(/\b(20\d{2}|19\d{2})\b/);
      if (gYr && Number(gYr[1]) === targetYear) return summary;
    }
  }
  return null;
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
      const matched = await lookupIglesiaSummaryByGestion(candidateActive);
      if (matched) return matched;
    }
    const byGestion = await readAllIglesiaSummariesMapLocal();
    if (byGestion.size === 0) return null;
    const currentEntries = Array.from(byGestion.entries())
      .filter(([gKey, s]) => !isHistoricalSummaryEntry(gKey, s))
      .sort(([a], [b]) => b.localeCompare(a, undefined, { numeric: true }));
    return currentEntries[0]?.[1] ?? null;
  }
  return lookupIglesiaSummaryByGestion(gestion);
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
  let items: PlantillaItem[];
  if (await isV2Ready()) {
    const raw = await readSyncEntityRecords('plantillas');
    items = normalizePlantillas(raw.map((r) => ({ id: r.id, ...r.datos })));
  } else {
    const rows = await db.plantillas.toArray();
    const rawItems = await Promise.all(rows.map((r) => decryptJson<PlantillaItem>(activeDek!, r.enc)));
    items = normalizePlantillas(rawItems);
  }
  return items
    .filter((p) => p.activo !== false)
    .sort((a, b) => {
      const favDiff = (b.favorito ? 1 : 0) - (a.favorito ? 1 : 0);
      if (favDiff !== 0) return favDiff;
      const ordDiff = (a.orden ?? 0) - (b.orden ?? 0);
      if (ordDiff !== 0) return ordDiff;
      return String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es');
    });
}

export async function readRecurrentesLocal(_gestion?: string): Promise<RecurrenteScheduleItem[]> {
  if (!activeDek) return [];
  let items: RecurrenteScheduleItem[];
  if (await isV2Ready()) {
    const raw = await readSyncEntityRecords('recurrentes');
    items = normalizeRecurrentes(raw.map((r) => ({ id: r.id, ...r.datos })));
  } else {
    const allRows = await db.recurrentes.toArray();
    const rawItems = await Promise.all(
      allRows.map((r) => decryptJson<RecurrenteScheduleItem>(activeDek!, r.enc))
    );
    items = normalizeRecurrentes(rawItems);
  }
  const statusRank = (st?: string) => {
    const u = String(st || '').toUpperCase();
    if (u === 'ACTIVO') return 0;
    if (u === 'PAUSADO') return 1;
    if (u === 'FINALIZADO') return 2;
    return 3;
  };
  return items
    .filter((r) => String(r.estado || '').toUpperCase() !== 'ELIMINADO')
    .sort((a, b) => {
      const sDiff = statusRank(a.estado) - statusRank(b.estado);
      if (sDiff !== 0) return sDiff;
      return String(a.proximaFecha || a.fechaInicio || '').localeCompare(
        String(b.proximaFecha || b.fechaInicio || '')
      );
    });
}

export async function readPendientesLocal(_gestion?: string): Promise<PendingRecurrentItem[]> {
  if (!activeDek) return [];
  let items: PendingRecurrentItem[];
  let schedules: RecurrenteScheduleItem[] = [];

  if (await isV2Ready()) {
    const [rawPend, rawRec] = await Promise.all([
      readSyncEntityRecords('pendientes'),
      readSyncEntityRecords('recurrentes'),
    ]);
    items = normalizePendientes(rawPend.map((r) => ({ id: r.id, ...r.datos })));
    schedules = normalizeRecurrentes(rawRec.map((r) => ({ id: r.id, ...r.datos })));
  } else {
    const [allRows, recRows] = await Promise.all([db.pendientes.toArray(), db.recurrentes.toArray()]);
    const rawPend = await Promise.all(
      allRows.map((r) => decryptJson<PendingRecurrentItem>(activeDek!, r.enc))
    );
    const rawRec = await Promise.all(
      recRows.map((r) => decryptJson<RecurrenteScheduleItem>(activeDek!, r.enc))
    );
    items = normalizePendientes(rawPend);
    schedules = normalizeRecurrentes(rawRec);
  }

  const recById = new Map<string, RecurrenteScheduleItem>();
  for (const r of schedules) {
    recById.set(r.id, r);
  }

  return items
    .filter((p) => {
      const st = String(p.estado || '').toUpperCase();
      return st !== 'CONFIRMADO' && st !== 'OMITIDO' && st !== 'ELIMINADO' && st !== 'SKIPPED';
    })
    .map((p) => {
      const parent = p.recurrenteId ? recById.get(p.recurrenteId) : undefined;
      return {
        ...p,
        nombre: p.nombre || parent?.nombre || p.glosa1 || p.id,
        frecuencia: p.frecuencia || parent?.frecuencia,
        tipo: p.tipo || parent?.tipo || p.datos?.tipo,
        pendiente: true,
      };
    })
    .sort((a, b) => {
      const d = String(a.fechaProgramada || a.fechaContable || a.fecha || '').localeCompare(
        String(b.fechaProgramada || b.fechaContable || b.fecha || '')
      );
      if (d !== 0) return d;
      return String(a.id || '').localeCompare(String(b.id || ''), undefined, { numeric: true });
    });
}

function matchesConciliacionGestion(c: ConciliacionItem, gestion?: string): boolean {
  if (!gestion || isAllGestiones(gestion)) return true;
  if (!c.gestion) return true;
  if (c.gestion === gestion) return true;
  const targetYr = gestion.match(/\b(20\d{2}|19\d{2})\b/)?.[1];
  const itemYr = c.gestion.match(/\b(20\d{2}|19\d{2})\b/)?.[1];
  return Boolean(targetYr && itemYr && targetYr === itemYr);
}

export async function readConciliacionesLocal(gestion?: string): Promise<ConciliacionItem[]> {
  if (!activeDek) return [];
  if (await isV2Ready()) {
    const raw = await readSyncEntityRecords('conciliaciones');
    const items = normalizeConciliacionesList(raw.map((r) => ({ id: r.id, ...r.datos })));
    const filtered = items.filter((c) => matchesConciliacionGestion(c, gestion));
    return filtered.sort((a, b) =>
      String(b.fechaHasta || b.fechaCorte || b.fecha || '').localeCompare(
        String(a.fechaHasta || a.fechaCorte || a.fecha || '')
      )
    );
  }
  const allRows = await db.conciliaciones.toArray();
  const items = await Promise.all(allRows.map((r) => decryptJson<ConciliacionItem>(activeDek!, r.enc)));
  const normalized = normalizeConciliacionesList(items);
  const filtered = normalized.filter((c) => matchesConciliacionGestion(c, gestion));
  return filtered.sort((a, b) =>
    String(b.fechaHasta || b.fechaCorte || b.fecha || '').localeCompare(
      String(a.fechaHasta || a.fechaCorte || a.fecha || '')
    )
  );
}

export async function readConciliacionDetallesLocal(conciliacionId: string): Promise<ConciliacionDetalleItem[]> {
  if (!activeDek || !conciliacionId) return [];
  if (await isV2Ready()) {
    const raw = await readSyncEntityRecords('conciliacionDetalle');
    const matched = raw.filter((rec) => {
      const cid = String(
        rec.datos.conciliacionId ?? rec.datos.ID_Conciliacion ?? rec.datos.idConciliacion ?? ''
      ).trim();
      return cid === conciliacionId || rec.id.startsWith(`${conciliacionId}::`);
    });
    const { detalles } = normalizeConciliacionDetalle(
      matched.map((rec) => ({ ...rec.datos, id: rec.datos.ID_Detalle ?? rec.id })),
      conciliacionId
    );
    const dedup = new Map<string, ConciliacionDetalleItem>();
    for (const d of detalles) {
      const k = d.detalleId || d.movimientoId || d.rawId || d.id;
      const prev = dedup.get(k);
      if (!prev || (!prev.movimiento && d.movimiento) || (!prev.detalleId && d.detalleId)) {
        dedup.set(k, d);
      }
    }
    return Array.from(dedup.values()).sort((a, b) => {
      const f = String(a.fecha || '').localeCompare(String(b.fecha || ''));
      if (f !== 0) return f;
      return String(a.asientoId || a.movimientoId || a.rawId || a.id).localeCompare(
        String(b.asientoId || b.movimientoId || b.rawId || b.id),
        undefined,
        { numeric: true }
      );
    });
  }
  const rows = await db.conciliacionDetalles.where('conciliacionId').equals(conciliacionId).toArray();
  const decrypted = await Promise.all(
    rows.map((r) => decryptJson<ConciliacionDetalleItem>(activeDek!, r.enc))
  );
  const { detalles } = normalizeConciliacionDetalle(decrypted, conciliacionId);
  return detalles.sort((a, b) => String(a.fecha || '').localeCompare(String(b.fecha || '')));
}

function buildConciliacionHeaderDatos(
  c: ConciliacionItem,
  prevDatos?: Record<string, unknown>
): Record<string, unknown> {
  return {
    ...(prevDatos || {}),
    ...c,
    ID_Conciliacion: c.id,
    ...(c.cuentaId !== undefined ? { ID_Cuenta: c.cuentaId } : {}),
    ...(c.gestion !== undefined ? { ID_Gestion: c.gestion } : {}),
    ...(c.fechaDesde !== undefined ? { Fecha_Desde: c.fechaDesde } : {}),
    ...(c.fechaHasta !== undefined ? { Fecha_Hasta: c.fechaHasta } : {}),
    ...(c.moneda !== undefined ? { Moneda: c.moneda } : {}),
    ...(c.saldoLibros !== undefined ? { Saldo_Contable: c.saldoLibros } : {}),
    ...(c.saldoBanco !== undefined ? { Saldo_Real: c.saldoBanco } : {}),
    ...(c.diferencia !== undefined ? { Diferencia: c.diferencia } : {}),
    ...(c.estado !== undefined ? { Estado: c.estado } : {}),
    ...(c.observacion !== undefined ? { Observacion: c.observacion } : {}),
    ...(c.fechaCreacion !== undefined ? { Fecha_Creacion: c.fechaCreacion } : {}),
  };
}

export async function upsertConciliacionesListCacheLocal(list: ConciliacionItem[]): Promise<void> {
  if (!activeDek || !Array.isArray(list) || list.length === 0) return;
  const dek = activeDek;
  if (await isV2Ready()) {
    const existing = await db.syncRecords.where('entidad').equals('conciliaciones').toArray();
    const existingById = new Map<string, SyncRawRecord>();
    for (const row of existing) {
      const parsed = await decryptJson<SyncRawRecord>(dek, row.enc);
      existingById.set(parsed.id, parsed);
    }
    const upserts = await Promise.all(
      list.map((c) => {
        const prev = existingById.get(c.id);
        const rec: SyncRawRecord = {
          id: c.id,
          version: String(c.version ?? prev?.version ?? '1'),
          datos: buildConciliacionHeaderDatos(c, prev?.datos),
        };
        return buildEncryptedSyncRow(dek, 'conciliaciones', rec);
      })
    );
    await db.syncRecords.bulkPut(upserts);
    notifyChange();
    return;
  }
  const rows: EncryptedConciliacionRow[] = await Promise.all(
    list.map(async (c) => ({
      id: c.id,
      gestion: c.gestion || '',
      cuentaCodigo: c.cuentaCodigo || '',
      enc: await encryptJson(dek, c),
    }))
  );
  await db.conciliaciones.bulkPut(rows);
  notifyChange();
}

export async function upsertConciliacionCacheLocal(
  conciliacion: ConciliacionItem | null,
  detalles?: ConciliacionDetalleItem[],
  options?: { replaceDetails?: boolean }
): Promise<void> {
  if (!activeDek) return;
  const dek = activeDek;
  const concId = conciliacion?.id || detalles?.[0]?.conciliacionId || '';
  if (!concId) return;

  if (await isV2Ready()) {
    let headerRow: EncryptedSyncRecordRow | null = null;
    if (conciliacion) {
      const existingHeader = await db.syncRecords.get(`conciliaciones::${concId}`);
      const prevParsed = existingHeader ? await decryptJson<SyncRawRecord>(dek, existingHeader.enc) : null;
      headerRow = await buildEncryptedSyncRow(dek, 'conciliaciones', {
        id: concId,
        version: String(conciliacion.version ?? prevParsed?.version ?? '1'),
        datos: buildConciliacionHeaderDatos(conciliacion, prevParsed?.datos),
      });
    }

    let detailUpserts: EncryptedSyncRecordRow[] = [];
    let detailDeleteKeys: string[] = [];

    if (Array.isArray(detalles)) {
      const existingDetails = await readSyncEntityRecords('conciliacionDetalle');
      const existingById = new Map<string, SyncRawRecord>();
      for (const rec of existingDetails) {
        existingById.set(rec.id, rec);
      }

      if (options?.replaceDetails) {
        detailDeleteKeys = existingDetails
          .filter((rec) => {
            const cid = String(
              rec.datos.conciliacionId ?? rec.datos.ID_Conciliacion ?? rec.datos.idConciliacion ?? ''
            ).trim();
            return cid === concId || rec.id.startsWith(`${concId}::`);
          })
          .map((rec) => `conciliacionDetalle::${rec.id}`);
      }

      detailUpserts = await Promise.all(
        detalles.map((d) => {
          const recId = d.detalleId || (d.id.includes('::') ? d.id : d.rawId || d.id);
          const prevRec = existingById.get(recId);
          const mergedMov = d.movimiento ?? (prevRec?.datos.movimiento as Record<string, unknown> | undefined);
          return buildEncryptedSyncRow(dek, 'conciliacionDetalle', {
            id: recId,
            version: prevRec?.version || '1',
            datos: {
              ...(prevRec?.datos || {}),
              ...d,
              id: recId,
              ID_Detalle: d.detalleId || recId,
              conciliacionId: concId,
              ID_Conciliacion: concId,
              ...(d.movimientoId !== undefined ? { ID_Movimiento: d.movimientoId } : {}),
              Verificado: Boolean(d.verificado),
              ...(d.fechaVerificacion !== undefined ? { Fecha_Verificacion: d.fechaVerificacion } : {}),
              ...(d.observacion !== undefined ? { Observacion: d.observacion } : {}),
              ...(d.fecha !== undefined ? { fecha: d.fecha } : {}),
              ...(mergedMov ? { movimiento: mergedMov } : {}),
            },
          });
        })
      );
    }

    await db.transaction('rw', [db.syncRecords], async () => {
      if (headerRow) {
        await db.syncRecords.put(headerRow);
      }
      if (detailDeleteKeys.length > 0) {
        await db.syncRecords.bulkDelete(detailDeleteKeys);
      }
      if (detailUpserts.length > 0) {
        await db.syncRecords.bulkPut(detailUpserts);
      }
    });

    notifyChange();
    return;
  }

  // Legacy fallback
  if (conciliacion) {
    await db.conciliaciones.put({
      id: conciliacion.id,
      gestion: conciliacion.gestion || '',
      cuentaCodigo: conciliacion.cuentaCodigo || '',
      enc: await encryptJson(dek, conciliacion),
    });
  }
  if (Array.isArray(detalles)) {
    if (options?.replaceDetails) {
      const existing = await db.conciliacionDetalles.where('conciliacionId').equals(concId).primaryKeys();
      if (existing.length > 0) {
        await db.conciliacionDetalles.bulkDelete(existing);
      }
    }
    const encRows: EncryptedConciliacionDetalleRow[] = await Promise.all(
      detalles.map(async (d) => ({
        id: d.detalleId || d.id,
        conciliacionId: concId,
        fecha: d.fecha || '',
        enc: await encryptJson(dek, d),
      }))
    );
    if (encRows.length > 0) {
      await db.conciliacionDetalles.bulkPut(encRows);
    }
  }
  notifyChange();
}

export async function deleteConciliacionCacheLocal(conciliacionId: string): Promise<void> {
  if (!activeDek || !conciliacionId) return;
  if (await isV2Ready()) {
    const existingDetails = await readSyncEntityRecords('conciliacionDetalle');
    const detailKeysToDelete = existingDetails
      .filter((rec) => {
        const cid = String(
          rec.datos.conciliacionId ?? rec.datos.ID_Conciliacion ?? rec.datos.idConciliacion ?? ''
        ).trim();
        return cid === conciliacionId || rec.id.startsWith(`${conciliacionId}::`);
      })
      .map((rec) => `conciliacionDetalle::${rec.id}`);

    await db.transaction('rw', [db.syncRecords], async () => {
      await db.syncRecords.delete(`conciliaciones::${conciliacionId}`);
      if (detailKeysToDelete.length > 0) {
        await db.syncRecords.bulkDelete(detailKeysToDelete);
      }
    });
    notifyChange();
    return;
  }

  const existingLegacy = await db.conciliacionDetalles
    .where('conciliacionId')
    .equals(conciliacionId)
    .primaryKeys();
  await db.transaction('rw', [db.conciliaciones, db.conciliacionDetalles], async () => {
    await db.conciliaciones.delete(conciliacionId);
    if (existingLegacy.length > 0) {
      await db.conciliacionDetalles.bulkDelete(existingLegacy);
    }
  });
  notifyChange();
}

export async function readSyncEntityRecordById(
  entidad: SyncEntityName,
  id: string
): Promise<SyncRawRecord | null> {
  if (!activeDek || !id) return null;
  const row = await db.syncRecords.get(`${entidad}::${id}`);
  if (!row) return null;
  return decryptJson<SyncRawRecord>(activeDek, row.enc);
}

export async function upsertSyncEntityRecordLocal(
  entidad: SyncEntityName,
  record: { id: string; version?: string; datos: Record<string, unknown> },
  options?: { merge?: boolean }
): Promise<void> {
  if (!activeDek || !record.id) return;
  const dek = activeDek;

  if (await isV2Ready()) {
    const key = `${entidad}::${record.id}`;
    const existingRow = options?.merge ? await db.syncRecords.get(key) : undefined;
    const prevRec = existingRow ? await decryptJson<SyncRawRecord>(dek, existingRow.enc).catch(() => null) : null;
    const mergedDatos =
      options?.merge && prevRec ? { ...prevRec.datos, ...record.datos } : record.datos;
    const rawRec: SyncRawRecord = {
      id: record.id,
      version: String(record.version ?? prevRec?.version ?? '1'),
      datos: mergedDatos,
    };
    const encRow = await buildEncryptedSyncRow(dek, entidad, rawRec);
    await db.syncRecords.put(encRow);
    notifyChange();
    return;
  }

  // Legacy V1 fallback for recurrentes/plantillas/pendientes
  if (entidad === 'plantillas') {
    const existing = options?.merge ? await db.plantillas.get(record.id) : undefined;
    const prev = existing ? await decryptJson<Record<string, unknown>>(dek, existing.enc).catch(() => null) : null;
    const merged: Record<string, unknown> = { ...(prev || {}), ...record.datos, id: record.id };
    await db.plantillas.put({
      id: record.id,
      enc: await encryptJson(dek, merged),
    });
    notifyChange();
  } else if (entidad === 'recurrentes') {
    const existing = options?.merge ? await db.recurrentes.get(record.id) : undefined;
    const prev = existing ? await decryptJson<Record<string, unknown>>(dek, existing.enc).catch(() => null) : null;
    const merged: Record<string, unknown> = { ...(prev || {}), ...record.datos, id: record.id };
    await db.recurrentes.put({
      id: record.id,
      gestion: String(merged.gestion || merged.ID_Gestion || ''),
      pendiente: existing?.pendiente ?? 0,
      enc: await encryptJson(dek, merged),
    });
    notifyChange();
  } else if (entidad === 'pendientes') {
    const existing = options?.merge ? await db.pendientes.get(record.id) : undefined;
    const prev = existing ? await decryptJson<Record<string, unknown>>(dek, existing.enc).catch(() => null) : null;
    const merged: Record<string, unknown> = { ...(prev || {}), ...record.datos, id: record.id };
    await db.pendientes.put({
      id: record.id,
      gestion: String(merged.gestion || merged.ID_Gestion || ''),
      fecha: String(merged.fechaContable || merged.Fecha_Contable || merged.fechaProgramada || merged.Fecha_Programada || ''),
      enc: await encryptJson(dek, merged),
    });
    notifyChange();
  }
}

export async function deleteSyncEntityRecordLocal(
  entidad: SyncEntityName,
  id: string
): Promise<void> {
  if (!activeDek || !id) return;
  if (await isV2Ready()) {
    await db.syncRecords.delete(`${entidad}::${id}`);
    notifyChange();
    return;
  }
  if (entidad === 'gestiones') {
    await db.gestiones.delete(id);
    notifyChange();
  } else if (entidad === 'plantillas') {
    await db.plantillas.delete(id);
    notifyChange();
  } else if (entidad === 'recurrentes') {
    await db.recurrentes.delete(id);
    notifyChange();
  } else if (entidad === 'pendientes') {
    await db.pendientes.delete(id);
    notifyChange();
  }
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

export async function readLastBackupAtLocal(): Promise<string | null> {
  return readPreferenceLocal<string>('last_backup_at');
}

export async function saveLastBackupAtLocal(isoAt: string): Promise<void> {
  await writePreferenceLocal('last_backup_at', isoAt);
  notifyChange();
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
