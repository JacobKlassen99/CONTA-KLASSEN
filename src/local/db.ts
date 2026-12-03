import Dexie, { type Table } from 'dexie';
import type { SyncEntityName } from '../types/accounting';
import type { EncryptedPayload, VaultKeyRecord } from './crypto';

export interface VaultMetaRow {
  key: 'vault' | 'sync';
  vaultKey?: VaultKeyRecord;
  locked?: boolean;
  initialSyncCompleted?: boolean;
  syncProtocolVersion?: number;
  generalRevision?: string | null;
  configRevision?: string | null;
  fechaServidor?: string | null;
  entityRevisions?: Partial<Record<SyncEntityName, string>>;
  entityCounts?: Partial<Record<SyncEntityName, number>>;
  lastSyncAt?: string | null;
  lastSyncError?: string | null;
  backendVersion?: string | null;
  localNormVersion?: number;
  pendingEntityRefresh?: SyncEntityName[];
  updatedAt?: string;
}

export interface EncryptedSyncRecordRow {
  key: string; // `${entidad}::${id}`
  entidad: SyncEntityName;
  id: string;
  version: string;
  gestion: string;
  fecha: string;
  asientoId: string;
  cuentaId: string;
  enc: EncryptedPayload; // Encrypted SyncRawRecord ({ id, version, datos })
}

export interface EncryptedConfigRow {
  key: string;
  enc: EncryptedPayload;
  updatedAt: string;
}

export interface EncryptedGestionRow {
  id: string;
  activa: number;
  enc: EncryptedPayload;
}

export interface EncryptedCuentaRow {
  codigo: string;
  tipo: string;
  moneda: string;
  activa: number;
  enc: EncryptedPayload;
}

export interface EncryptedAsientoRow {
  id: string;
  gestion: string;
  fecha: string;
  enc: EncryptedPayload;
}

export interface EncryptedMovimientoRow {
  id: string;
  gestion: string;
  fecha: string;
  cuentaCodigo: string;
  asientoId: string;
  orden: number;
  enc: EncryptedPayload;
}

export interface EncryptedTipoCambioRow {
  id: string;
  fecha: string;
  enc: EncryptedPayload;
}

export interface EncryptedIglesiaRow {
  id: string;
  gestion: string;
  tipo: string;
  enc: EncryptedPayload;
}

export interface EncryptedPlantillaRow {
  id: string;
  enc: EncryptedPayload;
}

export interface EncryptedRecurrenteRow {
  id: string;
  gestion: string;
  pendiente: number;
  enc: EncryptedPayload;
}

export interface EncryptedPendienteRow {
  id: string;
  gestion: string;
  fecha: string;
  enc: EncryptedPayload;
}

export interface EncryptedConciliacionRow {
  id: string;
  gestion: string;
  cuentaCodigo: string;
  enc: EncryptedPayload;
}

export interface EncryptedConciliacionDetalleRow {
  id: string;
  conciliacionId: string;
  fecha: string;
  enc: EncryptedPayload;
}

export type CachedReportType =
  | 'resultados'
  | 'balance'
  | 'mayor'
  | 'resumen'
  | 'comprobacion'
  | 'mensuales';

export interface EncryptedReporteCacheRow {
  key: string;
  tipo: CachedReportType;
  gestion: string;
  cuentaCodigo: string;
  updatedAt: string;
  enc: EncryptedPayload;
}

export interface EncryptedPreferenciaRow {
  key: string;
  enc: EncryptedPayload;
  updatedAt: string;
}

export class ContaKlassenDB extends Dexie {
  vaultMeta!: Table<VaultMetaRow, string>;
  syncRecords!: Table<EncryptedSyncRecordRow, string>;
  config!: Table<EncryptedConfigRow, string>;
  gestiones!: Table<EncryptedGestionRow, string>;
  cuentas!: Table<EncryptedCuentaRow, string>;
  asientos!: Table<EncryptedAsientoRow, string>;
  movimientos!: Table<EncryptedMovimientoRow, string>;
  tiposCambio!: Table<EncryptedTipoCambioRow, string>;
  iglesia!: Table<EncryptedIglesiaRow, string>;
  plantillas!: Table<EncryptedPlantillaRow, string>;
  recurrentes!: Table<EncryptedRecurrenteRow, string>;
  pendientes!: Table<EncryptedPendienteRow, string>;
  conciliaciones!: Table<EncryptedConciliacionRow, string>;
  conciliacionDetalles!: Table<EncryptedConciliacionDetalleRow, string>;
  reportesCache!: Table<EncryptedReporteCacheRow, string>;
  preferencias!: Table<EncryptedPreferenciaRow, string>;

  constructor() {
    super('ContaKlassenLocalDB');

    this.version(1).stores({
      vaultMeta: 'key',
      config: 'key',
      gestiones: 'id, activa',
      cuentas: 'codigo, tipo, moneda, activa',
      asientos: 'id, gestion, fecha, [gestion+fecha]',
      movimientos:
        'id, gestion, fecha, cuentaCodigo, asientoId, orden, [gestion+fecha], [gestion+cuentaCodigo]',
      tiposCambio: 'id, fecha',
      iglesia: 'id, gestion, tipo, [gestion+tipo]',
      plantillas: 'id',
      recurrentes: 'id, gestion, pendiente',
      pendientes: 'id, gestion, fecha',
      conciliaciones: 'id, gestion, cuentaCodigo',
      conciliacionDetalles: 'id, conciliacionId, fecha',
      reportesCache: 'key, tipo, gestion, cuentaCodigo, [tipo+gestion]',
      preferencias: 'key',
    });

    this.version(2).stores({
      vaultMeta: 'key',
      syncRecords:
        'key, entidad, [entidad+id], [entidad+gestion], [entidad+fecha], [entidad+asientoId], [entidad+cuentaId]',
      config: 'key',
      gestiones: 'id, activa',
      cuentas: 'codigo, tipo, moneda, activa',
      asientos: 'id, gestion, fecha, [gestion+fecha]',
      movimientos:
        'id, gestion, fecha, cuentaCodigo, asientoId, orden, [gestion+fecha], [gestion+cuentaCodigo]',
      tiposCambio: 'id, fecha',
      iglesia: 'id, gestion, tipo, [gestion+tipo]',
      plantillas: 'id',
      recurrentes: 'id, gestion, pendiente',
      pendientes: 'id, gestion, fecha',
      conciliaciones: 'id, gestion, cuentaCodigo',
      conciliacionDetalles: 'id, conciliacionId, fecha',
      reportesCache: 'key, tipo, gestion, cuentaCodigo, [tipo+gestion]',
      preferencias: 'key',
    });
  }
}

export const db = new ContaKlassenDB();
