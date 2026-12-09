import type {
  AccountItem,
  AsientoDetailRecord,
  BalanceSheetData,
  ChurchConsolidatedRow,
  ChurchObligationItem,
  ChurchRecordItem,
  ChurchSummaryData,
  ConciliacionDetalleItem,
  ConciliacionItem,
  CurrencyCode,
  GestionItem,
  HierarchyNode,
  HistoricalMovementRecord,
  IncomeStatementData,
  JournalRow,
  LedgerData,
  LedgerRow,
  MonthlyResultRow,
  MonthlyResultsData,
  PeriodSummaryData,
  SyncRawRecord,
  TrialBalanceData,
  TrialBalanceRow,
} from '../types/accounting';
import { isAllGestiones, parseIsoDateSafe, toNullableNumber } from '../utils/format';
import {
  extractTcFromConfig,
  normalizeAccounts,
  normalizeGestiones,
  normalizeTcHistory,
  stripAccountCodePrefix,
} from './normalizers';
import {
  getLocalDataVersion,
  getVaultStatus,
  isVaultUnlocked,
  readActiveGestionLocal,
  readAllIglesiaSummariesMapLocal,
  readCachedReportLocal,
  readConciliacionDetallesLocal,
  readConciliacionesLocal,
  readConfigLocal,
  readIglesiaObligationsLocal,
  readIglesiaRecordsLocal,
  readIglesiaSummaryLocal,
  readLegacyMovimientosLocal,
  readSyncEntityRecords,
  subscribeLocalStore,
} from './store';

export type ReportValidationState = 'verified' | 'official_fallback' | 'pending_validation';

export interface ResolvedReportResult<T> {
  data: T | null;
  validation: ReportValidationState;
  hasOfficialReference: boolean;
}

const EPSILON = 0.015;

function approxEqual(a: number | null | undefined, b: number | null | undefined): boolean {
  const va = typeof a === 'number' && Number.isFinite(a) ? a : 0;
  const vb = typeof b === 'number' && Number.isFinite(b) ? b : 0;
  return Math.abs(va - vb) <= EPSILON;
}

function round2(n: number): number {
  const r = Math.round(n * 100) / 100;
  return Math.abs(r) < 0.0005 ? 0 : r;
}

function normalizeZero(n: number): number {
  return Math.abs(n) < 0.005 ? 0 : n;
}

function pickStr(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return '';
}

function pickNum(obj: Record<string, unknown>, ...keys: string[]): number | null {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') {
      const n = toNullableNumber(obj[k]);
      if (n !== null) return n;
    }
  }
  return null;
}

function getFieldCaseInsensitive(obj: Record<string, unknown>, ...keys: string[]): unknown {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') {
      return obj[k];
    }
  }
  const lowerMap = new Map<string, unknown>();
  const canonicalMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null && v !== '') {
      const trimmedLower = k.trim().toLowerCase();
      lowerMap.set(trimmedLower, v);
      const canon = trimmedLower.replace(/[\s_-]+/g, '');
      if (canon && !canonicalMap.has(canon)) {
        canonicalMap.set(canon, v);
      }
    }
  }
  for (const k of keys) {
    const v = lowerMap.get(k.trim().toLowerCase());
    if (v !== undefined) return v;
  }
  for (const k of keys) {
    const canon = k.trim().toLowerCase().replace(/[\s_-]+/g, '');
    const v = canonicalMap.get(canon);
    if (v !== undefined) return v;
  }
  return undefined;
}

function pickStrCI(obj: Record<string, unknown>, ...keys: string[]): string {
  const v = getFieldCaseInsensitive(obj, ...keys);
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return '';
}

function pickNumCI(obj: Record<string, unknown>, ...keys: string[]): number | null {
  const v = getFieldCaseInsensitive(obj, ...keys);
  if (v === undefined || v === null || v === '') return null;
  return toNullableNumber(v);
}

function pickDateIsoCI(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) {
    const v = getFieldCaseInsensitive(obj, k);
    const iso = parseIsoDateSafe(v);
    if (iso) return iso;
  }
  return '';
}

function pickBoolCI(obj: Record<string, unknown>, ...keys: string[]): boolean | undefined {
  const v = getFieldCaseInsensitive(obj, ...keys);
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') {
    const low = v.trim().toLowerCase();
    if (low === 'true' || low === 'si' || low === 'sí' || low === '1' || low === 'yes') return true;
    if (low === 'false' || low === 'no' || low === '0') return false;
  }
  return undefined;
}

function pickBool(obj: Record<string, unknown>, ...keys: string[]): boolean | undefined {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0;
    if (typeof v === 'string') {
      const low = v.trim().toLowerCase();
      if (low === 'true' || low === 'si' || low === 'sí' || low === '1' || low === 'yes') return true;
      if (low === 'false' || low === 'no' || low === '0') return false;
    }
  }
  return undefined;
}

const EXCLUDED_ASIENTO_STATES = new Set([
  'eliminado',
  'anulado',
  'borrado',
  'deleted',
  'void',
  'voided',
  'en_proceso',
  'en proceso',
  'en_procesamiento',
  'en procesamiento',
  'procesando',
  'processing',
  'borrador',
  'draft',
  'cancelado',
  'inactivo',
]);

function isExcludedStatus(obj: Record<string, unknown>): boolean {
  if (pickBool(obj, 'eliminado', 'Eliminado', 'anulado', 'Anulado', 'enProceso', 'en_proceso') === true) {
    return true;
  }
  if (pickBool(obj, 'activo', 'Activo') === false) {
    return true;
  }
  const st = pickStr(obj, 'estado', 'Estado', 'status', 'Status').toLowerCase();
  if (st && EXCLUDED_ASIENTO_STATES.has(st)) {
    return true;
  }
  return false;
}

type AccountCategory = 'activo' | 'pasivo' | 'patrimonio' | 'ingreso' | 'gasto' | 'otro';

interface NormalizedAccount extends AccountItem {
  recordId: string;
  category: AccountCategory;
  nature: 'deudora' | 'acreedora';
  isUsd: boolean;
  actualizaTc: boolean;
  esCorriente: boolean;
}

interface NormalizedAsiento {
  id: string;
  gestion: string;
  fecha: string;
  glosa1: string;
  glosa2: string;
  tc: number | null;
  excluded: boolean;
  esAjusteTc: boolean;
  esApertura: boolean;
  esCierre: boolean;
  esRedondeoHistorico: boolean;
  orden: number;
  raw: Record<string, unknown>;
}

interface JoinedMovement {
  id: string;
  asientoId: string;
  cuentaKey: string;
  cuenta: NormalizedAccount | null;
  gestion: string;
  fecha: string;
  glosa1: string;
  glosa2: string;
  debeBs: number;
  haberBs: number;
  debeUsd: number;
  haberUsd: number;
  tc: number | null;
  esAjusteTc: boolean;
  esApertura: boolean;
  esCierre: boolean;
  esRedondeoHistorico: boolean;
  orden: number;
  raw: Record<string, unknown>;
  asientoRaw?: Record<string, unknown>;
}

export interface AccountingDataset {
  isV2: boolean;
  gestiones: GestionItem[];
  gestionesById: Map<string, GestionItem>;
  gestionRankById: Map<string, number>;
  earliestMovementGestionRank: number | null;
  accounts: NormalizedAccount[];
  accountsByKey: Map<string, NormalizedAccount>;
  tcHistory: Array<{ fecha: string; valor: number }>;
  latestTc: number | null;
  movements: JoinedMovement[];
}

function detectAccountCategory(acc: AccountItem, raw: Record<string, unknown>): AccountCategory {
  const tipo = `${acc.tipo || ''} ${acc.grupo || ''} ${pickStr(raw, 'clase', 'Clase', 'tipoCuenta', 'Tipo_Cuenta')}`.toLowerCase();
  if (tipo.includes('activo')) return 'activo';
  if (tipo.includes('pasivo')) return 'pasivo';
  if (tipo.includes('patrimonio') || tipo.includes('capital')) return 'patrimonio';
  if (tipo.includes('ingreso') || tipo.includes('venta') || tipo.includes('renta')) return 'ingreso';
  if (tipo.includes('gasto') || tipo.includes('egreso') || tipo.includes('costo')) return 'gasto';

  const firstChar = (acc.codigo || '').trim()[0];
  if (firstChar === '1') return 'activo';
  if (firstChar === '2') return 'pasivo';
  if (firstChar === '3') return 'patrimonio';
  if (firstChar === '4') return 'ingreso';
  if (firstChar === '5' || firstChar === '6') return 'gasto';
  return 'otro';
}

function detectAccountNature(cat: AccountCategory, raw: Record<string, unknown>): 'deudora' | 'acreedora' {
  const nat = pickStr(raw, 'naturaleza', 'Naturaleza').toLowerCase();
  if (nat.startsWith('deud') || nat === 'debe' || nat === 'd') return 'deudora';
  if (nat.startsWith('acre') || nat === 'haber' || nat === 'c') return 'acreedora';
  return cat === 'activo' || cat === 'gasto' ? 'deudora' : 'acreedora';
}

function normalizeAccountRecord(rec: SyncRawRecord): NormalizedAccount {
  const raw = { id: rec.id, ...rec.datos };
  const base = normalizeAccounts([raw])[0] || {
    codigo: pickStrCI(raw, 'Codigo', 'codigo', 'ID_Cuenta', 'id') || rec.id,
    nombre: pickStrCI(raw, 'Nombre_ES', 'nombreEs', 'Nombre', 'nombre', 'Cuenta', 'cuenta') || rec.id,
  };
  const category = detectAccountCategory(base, raw);
  const nature = detectAccountNature(category, raw);
  const monedaRaw =
    pickStrCI(raw, 'Moneda_Original', 'monedaOriginal', 'moneda_original', 'Moneda', 'moneda') ||
    base.moneda ||
    '';
  const moneda = monedaRaw.toUpperCase();
  const isUsd = moneda === 'USD' || moneda === 'US$' || moneda === 'DOLARES' || moneda === 'DÓLARES';
  const explicitUpdate = pickBoolCI(
    raw,
    'Actualizar_TC',
    'actualizar_tc',
    'actualizarTc',
    'Actualiza_TC',
    'actualiza_tc',
    'actualizaTc',
    'actualizacionAutomatica',
    'revaluacion',
    'ajustaTc'
  );
  const actualizaTc =
    explicitUpdate !== undefined
      ? explicitUpdate
      : base.actualizarTc !== undefined
        ? Boolean(base.actualizarTc)
        : isUsd && (category === 'activo' || category === 'pasivo' || category === 'patrimonio');

  const sub = `${base.subgrupo || ''} ${base.grupo || ''} ${pickStrCI(raw, 'clasificacion', 'Clasificacion', 'subtipo', 'Subtipo')}`.toLowerCase();
  const isGroup = Boolean(base.esGrupo || base.permiteMovimientos === false || base.imputable === false);
  const groupNameCheck = isGroup ? `${base.nombre || ''} ${base.nombreEs || ''}`.toLowerCase() : '';
  const esCorriente =
    !sub.includes('no corriente') &&
    !sub.includes('largo plazo') &&
    !sub.includes('fijo') &&
    !groupNameCheck.includes('no corriente') &&
    !groupNameCheck.includes('largo plazo');

  return {
    ...base,
    moneda: moneda === 'BS' ? 'Bs' : moneda || base.moneda,
    recordId: rec.id,
    category,
    nature,
    isUsd,
    actualizaTc,
    esCorriente,
  };
}

export function resolveEffectiveTc(
  dataset: AccountingDataset,
  gestionId: string,
  tcVigenteOverride?: number | null
): number | null {
  const openTc =
    tcVigenteOverride !== undefined && tcVigenteOverride !== null && tcVigenteOverride > 0
      ? tcVigenteOverride
      : dataset.latestTc;
  if (!gestionId || isAllGestiones(gestionId)) {
    return openTc;
  }
  const g = dataset.gestionesById.get(gestionId);
  if (g && g.cerrada) {
    const explicitCloseTc = pickNumCI(
      g as Record<string, unknown>,
      'tcCierre',
      'TC_Cierre',
      'tc_cierre',
      'tcCierreAplicado',
      'TC_Cierre_Aplicado',
      'tipoCambioCierre',
      'Tipo_Cambio_Cierre',
      'tcFin',
      'TC_Fin',
      'TC_Valoracion',
      'tcValoracion',
      'TC',
      'tc'
    );
    if (explicitCloseTc !== null && explicitCloseTc > 0) {
      return explicitCloseTc;
    }
    const yrMatch = (g.nombre || g.id).match(/\b(20\d{2}|19\d{2})\b/);
    const endDate = g.fechaFin ? g.fechaFin.slice(0, 10) : yrMatch ? `${yrMatch[1]}-12-31` : '';
    if (endDate && dataset.tcHistory.length > 0) {
      const match = dataset.tcHistory.find((entry) => entry.fecha && entry.fecha <= endDate);
      if (match) return match.valor;
    }
    let lastMovTc: number | null = null;
    for (const m of dataset.movements) {
      if (matchesGestion(m.gestion, m.fecha, gestionId, dataset.gestionesById) && m.tc && m.tc > 0) {
        lastMovTc = m.tc;
      }
    }
    if (lastMovTc !== null && lastMovTc > 0) {
      return lastMovTc;
    }
  }
  return openTc;
}

let cachedAccountingDataset: { version: number; dataset: AccountingDataset } | null = null;
let pendingAccountingDataset: { version: number; promise: Promise<AccountingDataset> } | null = null;

subscribeLocalStore(() => {
  if (!isVaultUnlocked()) {
    cachedAccountingDataset = null;
    pendingAccountingDataset = null;
  }
});

export function invalidateAccountingDatasetCache(): void {
  cachedAccountingDataset = null;
  pendingAccountingDataset = null;
}

async function loadAccountingDatasetLocal(): Promise<AccountingDataset> {
  if (!isVaultUnlocked()) {
    cachedAccountingDataset = null;
    pendingAccountingDataset = null;
    return {
      isV2: false,
      gestiones: [],
      gestionesById: new Map(),
      gestionRankById: new Map(),
      earliestMovementGestionRank: null,
      accounts: [],
      accountsByKey: new Map(),
      tcHistory: [],
      latestTc: null,
      movements: [],
    };
  }

  const startVersion = getLocalDataVersion();
  if (cachedAccountingDataset && cachedAccountingDataset.version === startVersion) {
    return cachedAccountingDataset.dataset;
  }
  if (pendingAccountingDataset && pendingAccountingDataset.version === startVersion) {
    return pendingAccountingDataset.promise;
  }

  const loadPromise = buildAccountingDatasetLocal().then((dataset) => {
    if (isVaultUnlocked() && getLocalDataVersion() === startVersion && dataset.isV2) {
      cachedAccountingDataset = { version: startVersion, dataset };
    }
    if (pendingAccountingDataset?.promise === loadPromise) {
      pendingAccountingDataset = null;
    }
    return dataset;
  }).catch((err) => {
    if (pendingAccountingDataset?.promise === loadPromise) {
      pendingAccountingDataset = null;
    }
    throw err;
  });

  pendingAccountingDataset = { version: startVersion, promise: loadPromise };
  return loadPromise;
}

async function buildAccountingDatasetLocal(): Promise<AccountingDataset> {
  const status = await getVaultStatus();
  if (status.syncProtocolVersion !== 2) {
    return {
      isV2: false,
      gestiones: [],
      gestionesById: new Map(),
      gestionRankById: new Map(),
      earliestMovementGestionRank: null,
      accounts: [],
      accountsByKey: new Map(),
      tcHistory: [],
      latestTc: null,
      movements: [],
    };
  }

  const [rawGestiones, rawCuentas, rawAsientos, rawMovimientos, rawTc, rawConfig] = await Promise.all([
    readSyncEntityRecords('gestiones'),
    readSyncEntityRecords('cuentas'),
    readSyncEntityRecords('asientos'),
    readSyncEntityRecords('movimientos'),
    readSyncEntityRecords('tiposCambio'),
    readConfigLocal(),
  ]);

  const gestiones = normalizeGestiones(rawGestiones.map((r) => ({ id: r.id, ...r.datos }))).sort((a, b) =>
    String(a.fechaInicio || a.id).localeCompare(String(b.fechaInicio || b.id))
  );
  const gestionesById = new Map<string, GestionItem>();
  for (const g of gestiones) {
    gestionesById.set(g.id, g);
    if (g.nombre) gestionesById.set(g.nombre, g);
  }

  const accounts = rawCuentas
    .map(normalizeAccountRecord)
    .sort((a, b) => {
      const ordDiff = (a.orden ?? 0) - (b.orden ?? 0);
      if (ordDiff !== 0) return ordDiff;
      return a.codigo.localeCompare(b.codigo, undefined, { numeric: true });
    });
  const accountsByKey = new Map<string, NormalizedAccount>();
  for (const acc of accounts) {
    accountsByKey.set(acc.recordId, acc);
    if (acc.id) accountsByKey.set(acc.id, acc);
    if (acc.codigo) accountsByKey.set(acc.codigo, acc);
    if (acc.nombre) accountsByKey.set(acc.nombre.toLowerCase(), acc);
    if (acc.nombreEs) accountsByKey.set(acc.nombreEs.toLowerCase(), acc);
    if (acc.nombreDe) accountsByKey.set(acc.nombreDe.toLowerCase(), acc);
  }

  // Inherit category/nature and non-current classification from parent group
  for (const acc of accounts) {
    let parentKey = (acc.padreId || '').trim();
    const visited = new Set<string>([acc.recordId]);
    while (parentKey && !visited.has(parentKey)) {
      visited.add(parentKey);
      const parent = accountsByKey.get(parentKey);
      if (!parent) break;
      if (acc.category === 'otro' && parent.category !== 'otro') {
        acc.category = parent.category;
        acc.nature = parent.nature;
      }
      if (!parent.esCorriente) {
        acc.esCorriente = false;
      }
      parentKey = (parent.padreId || '').trim();
    }
  }

  const tcNorm = normalizeTcHistory(rawTc.map((r) => ({ id: r.id, ...r.datos })))
    .filter((t) => t.info.valor !== null && t.info.valor > 0)
    .sort((a, b) => {
      const cmp = b.fecha.localeCompare(a.fecha);
      if (cmp !== 0) return cmp;
      return b.id.localeCompare(a.id, undefined, { numeric: true });
    });
  const flaggedVigente = tcNorm.find((t) => {
    const rec = t.info as Record<string, unknown>;
    return (
      rec.Vigente === true ||
      rec.vigente === true ||
      String(rec.Estado || rec.estado || '').toUpperCase() === 'VIGENTE'
    );
  });
  const configTc = extractTcFromConfig(rawConfig);
  const latestHistEntry = tcNorm[0] ?? null;
  let latestTc: number | null = null;
  if (flaggedVigente?.info.valor) {
    latestTc = flaggedVigente.info.valor;
  } else if (latestHistEntry?.info.valor && configTc?.valor) {
    const histDate = (latestHistEntry.fecha || '').slice(0, 10);
    const cfgDate = (configTc.fecha || '').slice(0, 10);
    latestTc = histDate && (!cfgDate || histDate >= cfgDate) ? latestHistEntry.info.valor : configTc.valor;
  } else {
    latestTc = configTc?.valor ?? latestHistEntry?.info.valor ?? null;
  }

  const asientosById = new Map<string, NormalizedAsiento>();
  rawAsientos.forEach((rec, idx) => {
    const d = rec.datos;
    const rawId = pickStrCI(d, 'ID_Asiento', 'idAsiento', 'asientoId', 'id') || rec.id;
    const fecha =
      pickDateIsoCI(d, 'Fecha', 'fecha', 'Fecha_Asiento', 'fechaAsiento', 'Fecha_Contable', 'fechaContable') || '';
    const gestion =
      pickStrCI(d, 'ID_Gestion', 'idGestion', 'Gestion', 'gestion') ||
      (fecha ? fecha.slice(0, 4) : '');
    const tipoField = pickStrCI(d, 'Tipo', 'tipo', 'Tipo_Asiento', 'tipoAsiento').toLowerCase();
    const origenField = pickStrCI(d, 'Origen', 'origen', 'Subtipo', 'subtipo').toLowerCase();
    const tipoAsiento = `${tipoField} ${origenField}`.trim();
    const glosa1 = pickStrCI(d, 'Glosa_1', 'glosa_1', 'glosa1', 'Glosa', 'glosa', 'Descripcion', 'descripcion');
    const glosa2 = pickStrCI(d, 'Glosa_2', 'glosa_2', 'glosa2', 'Referencia', 'referencia');
    const esAjusteTc =
      pickBoolCI(d, 'Es_Ajuste_TC', 'es_ajuste_tc', 'esAjusteTc', 'ajusteTc', 'esDiferenciaCambio') === true ||
      tipoAsiento.includes('ajuste_tc') ||
      tipoAsiento.includes('ajuste tc') ||
      tipoAsiento.includes('cierre_tc') ||
      tipoAsiento.includes('cierre tc') ||
      tipoAsiento.includes('ajuste_cambiario') ||
      tipoAsiento.includes('ajuste cambiario') ||
      tipoAsiento.includes('diferencia_cambio') ||
      tipoAsiento.includes('diferencia de cambio') ||
      tipoAsiento.includes('diferencia_tc') ||
      tipoAsiento.includes('diferencia tc') ||
      tipoAsiento.includes('actualizacion_tc') ||
      tipoAsiento.includes('actualizacion tc') ||
      tipoAsiento.includes('revalua');

    const esApertura =
      pickBoolCI(d, 'Es_Apertura', 'es_apertura', 'esApertura') === true ||
      tipoField === 'apertura' ||
      origenField === 'apertura' ||
      tipoField.includes('asiento_apertura') ||
      origenField.includes('asiento_apertura') ||
      origenField.includes('saldo_inicial');

    const isIglesiaClosingTransfer =
      tipoAsiento.includes('iglesia') || tipoAsiento.includes('diezmo');

    const esCierre =
      !esAjusteTc &&
      !isIglesiaClosingTransfer &&
      (pickBoolCI(d, 'Es_Cierre', 'es_cierre', 'esCierre') === true ||
        tipoField === 'cierre' ||
        origenField === 'cierre' ||
        tipoField.includes('asiento_cierre') ||
        origenField.includes('asiento_cierre') ||
        tipoField.includes('cierre_gestion') ||
        origenField.includes('cierre_gestion') ||
        tipoField.includes('cierre_resultados') ||
        origenField.includes('cierre_resultados') ||
        tipoField.includes('cierre_anual') ||
        origenField.includes('cierre_anual'));

    const esRedondeoHistorico =
      origenField === 'redondeo_historico' || tipoField === 'redondeo_historico';

    const asientoObj: NormalizedAsiento = {
      id: rawId,
      gestion,
      fecha,
      glosa1,
      glosa2,
      tc: pickNumCI(d, 'TC_Aplicado', 'tcAplicado', 'tc_aplicado', 'TC', 'tc', 'Tipo_Cambio', 'tipoCambio'),
      excluded: isExcludedStatus(d),
      esAjusteTc,
      esApertura,
      esCierre,
      esRedondeoHistorico,
      orden: pickNumCI(d, 'Orden', 'orden', 'nroAsiento', 'numero') ?? idx,
      raw: d,
    };
    asientosById.set(rec.id, asientoObj);
    asientosById.set(rawId, asientoObj);
  });

  const movements: JoinedMovement[] = [];
  rawMovimientos.forEach((rec, idx) => {
    const d = rec.datos;
    if (isExcludedStatus(d)) return;

    const asientoRef = pickStrCI(d, 'ID_Asiento', 'idAsiento', 'asientoId', 'asiento_id');
    const parentAsiento = asientoRef ? asientosById.get(asientoRef) : undefined;
    if (parentAsiento?.excluded) return;

    const cuentaRef = pickStrCI(
      d,
      'ID_Cuenta',
      'idCuenta',
      'cuentaId',
      'cuenta_id',
      'cuentaCodigo',
      'codigoCuenta',
      'Codigo',
      'codigo'
    );
    const cuentaNameRef = pickStrCI(
      d,
      'Nombre_ES',
      'nombreEs',
      'Nombre_Cuenta',
      'nombreCuenta',
      'cuentaNombre',
      'Cuenta',
      'cuenta',
      'Detalle',
      'detalle'
    );
    const cuenta =
      (cuentaRef ? accountsByKey.get(cuentaRef) : undefined) ||
      (cuentaNameRef ? accountsByKey.get(cuentaNameRef.toLowerCase()) : undefined) ||
      null;

    // Mandatory date rule: always prioritize individual movement Fecha_Contable;
    // fall back to Asiento date ONLY when the movement has no Fecha_Contable/date.
    const movFechaContable = pickDateIsoCI(
      d,
      'Fecha_Contable',
      'fechaContable',
      'fecha_contable',
      'Fecha Contable'
    );
    const movFechaFallback = pickDateIsoCI(
      d,
      'Fecha_Movimiento',
      'fechaMovimiento',
      'fecha_movimiento',
      'Fecha Movimiento',
      'Fecha_Mov',
      'fechaMov',
      'Fecha',
      'fecha'
    );
    const fecha = movFechaContable || movFechaFallback || parentAsiento?.fecha || '';
    const rawGestion =
      pickStrCI(d, 'ID_Gestion', 'idGestion', 'Gestion', 'gestion') ||
      parentAsiento?.gestion ||
      (fecha ? fecha.slice(0, 4) : '');
    const canonicalGestionObj = rawGestion ? gestionesById.get(rawGestion) : undefined;
    const gestion = canonicalGestionObj?.id || rawGestion;

    // Preserve EXACT historical amounts — never rewrite historical Bs/USD amounts when TC changes
    const debeBs = pickNumCI(d, 'Debe_Bs', 'debeBs', 'debe_bs') ?? 0;
    const haberBs = pickNumCI(d, 'Haber_Bs', 'haberBs', 'haber_bs') ?? 0;
    const debeUsd = pickNumCI(d, 'Debe_USD', 'debeUsd', 'debe_usd', 'Debe_Usd') ?? 0;
    const haberUsd = pickNumCI(d, 'Haber_USD', 'haberUsd', 'haber_usd', 'Haber_Usd') ?? 0;
    const tc =
      pickNumCI(d, 'TC_Aplicado', 'tcAplicado', 'tc_aplicado', 'TC_Historico', 'tcHistorico', 'TC', 'tc', 'Tipo_Cambio', 'tipoCambio') ??
      parentAsiento?.tc ??
      null;

    const movTipoField = pickStrCI(d, 'Tipo', 'tipo', 'Tipo_Asiento', 'tipoAsiento').toLowerCase();
    const movOrigenField = pickStrCI(d, 'Origen', 'origen', 'Subtipo', 'subtipo').toLowerCase();
    const tipoMov = `${movTipoField} ${movOrigenField}`.trim();
    const esAjusteTc =
      Boolean(parentAsiento?.esAjusteTc) ||
      pickBoolCI(d, 'Es_Ajuste_TC', 'es_ajuste_tc', 'esAjusteTc', 'ajusteTc', 'esDiferenciaCambio') === true ||
      tipoMov.includes('ajuste_tc') ||
      tipoMov.includes('ajuste tc') ||
      tipoMov.includes('cierre_tc') ||
      tipoMov.includes('cierre tc') ||
      tipoMov.includes('ajuste_cambiario') ||
      tipoMov.includes('ajuste cambiario') ||
      tipoMov.includes('diferencia_cambio') ||
      tipoMov.includes('diferencia de cambio') ||
      tipoMov.includes('diferencia_tc') ||
      tipoMov.includes('diferencia tc') ||
      tipoMov.includes('actualizacion_tc') ||
      tipoMov.includes('actualizacion tc') ||
      tipoMov.includes('revalua');

    const esApertura =
      Boolean(parentAsiento?.esApertura) ||
      pickBoolCI(d, 'Es_Apertura', 'es_apertura', 'esApertura') === true ||
      movTipoField === 'apertura' ||
      movOrigenField === 'apertura' ||
      movTipoField.includes('asiento_apertura') ||
      movOrigenField.includes('asiento_apertura') ||
      movOrigenField.includes('saldo_inicial');

    const movIsIglesiaTransfer =
      tipoMov.includes('iglesia') || tipoMov.includes('diezmo');

    const esCierre =
      !esAjusteTc &&
      !movIsIglesiaTransfer &&
      (Boolean(parentAsiento?.esCierre) ||
        pickBoolCI(d, 'Es_Cierre', 'es_cierre', 'esCierre') === true ||
        movTipoField === 'cierre' ||
        movOrigenField === 'cierre' ||
        movTipoField.includes('asiento_cierre') ||
        movOrigenField.includes('asiento_cierre') ||
        movTipoField.includes('cierre_gestion') ||
        movOrigenField.includes('cierre_gestion') ||
        movTipoField.includes('cierre_resultados') ||
        movOrigenField.includes('cierre_resultados') ||
        movTipoField.includes('cierre_anual') ||
        movOrigenField.includes('cierre_anual'));

    const esRedondeoHistorico =
      Boolean(parentAsiento?.esRedondeoHistorico) ||
      movOrigenField === 'redondeo_historico' ||
      movTipoField === 'redondeo_historico' ||
      isHistoricalRoundingAccount(cuenta) ||
      cuentaRef.trim().toUpperCase() === 'CK_REDONDEO_HISTORICO';

    movements.push({
      id: rec.id,
      asientoId: asientoRef || parentAsiento?.id || rec.id,
      cuentaKey: cuenta?.codigo || cuentaRef || cuentaNameRef,
      cuenta,
      gestion,
      fecha,
      glosa1: pickStrCI(d, 'Glosa_1', 'glosa_1', 'glosa1', 'Glosa', 'glosa') || parentAsiento?.glosa1 || '',
      glosa2: pickStrCI(d, 'Glosa_2', 'glosa_2', 'glosa2') || parentAsiento?.glosa2 || '',
      debeBs,
      haberBs,
      debeUsd,
      haberUsd,
      tc,
      esAjusteTc,
      esApertura,
      esCierre,
      esRedondeoHistorico,
      orden: pickNumCI(d, 'Orden', 'orden', 'Linea', 'linea') ?? idx,
      raw: d,
      asientoRaw: parentAsiento?.raw,
    });
  });

  movements.sort((a, b) => {
    const f = a.fecha.localeCompare(b.fecha);
    if (f !== 0) return f;
    const aCmp = a.asientoId.localeCompare(b.asientoId, undefined, { numeric: true });
    if (aCmp !== 0) return aCmp;
    return a.orden - b.orden;
  });

  const gestionRankById = new Map<string, number>();
  gestiones.forEach((g, idx) => {
    const yrMatch = (g.nombre || g.id).match(/\b(20\d{2}|19\d{2})\b/);
    const rank = yrMatch ? Number(yrMatch[1]) : 1000 + idx;
    gestionRankById.set(g.id, rank);
    if (g.nombre) gestionRankById.set(g.nombre, rank);
  });

  let earliestMovementGestionRank: number | null = null;
  for (const m of movements) {
    const r = resolveGestionRank(m.gestion, m.fecha, gestionRankById);
    if (r !== null && (earliestMovementGestionRank === null || r < earliestMovementGestionRank)) {
      earliestMovementGestionRank = r;
    }
  }

  return {
    isV2: true,
    gestiones,
    gestionesById,
    gestionRankById,
    earliestMovementGestionRank,
    accounts,
    accountsByKey,
    tcHistory: tcNorm
      .filter((t) => t.info.valor !== null && t.info.valor > 0)
      .map((t) => ({ fecha: t.fecha || '', valor: t.info.valor as number })),
    latestTc,
    movements,
  };
}

function resolveGestionRank(
  gestionStr: string,
  fecha: string,
  gestionRankById: Map<string, number>
): number | null {
  if (gestionStr) {
    const known = gestionRankById.get(gestionStr);
    if (known !== undefined) return known;
    const yr = gestionStr.match(/\b(20\d{2}|19\d{2})\b/)?.[1];
    if (yr) return Number(yr);
  }
  if (fecha && fecha.length >= 4) {
    const yr = Number(fecha.slice(0, 4));
    if (Number.isFinite(yr) && yr >= 1900) return yr;
  }
  return null;
}

function isHistoricalRoundingAccount(acc: NormalizedAccount | null | undefined): boolean {
  if (!acc) return false;
  const code = (acc.codigo || '').trim().toUpperCase();
  const id = (acc.id || '').trim().toUpperCase();
  const recordId = (acc.recordId || '').trim().toUpperCase();
  return (
    code === 'CK_REDONDEO_HISTORICO' ||
    id === 'CK_REDONDEO_HISTORICO' ||
    recordId === 'CK_REDONDEO_HISTORICO'
  );
}

function isHistoricalRoundingMovement(m: JoinedMovement): boolean {
  return (
    m.esRedondeoHistorico ||
    isHistoricalRoundingAccount(m.cuenta) ||
    (m.cuentaKey || '').trim().toUpperCase() === 'CK_REDONDEO_HISTORICO'
  );
}

function isRedundantApertura(m: JoinedMovement, ds: AccountingDataset): boolean {
  if (!m.esApertura) return false;
  if (ds.earliestMovementGestionRank === null) return false;
  const mRank = resolveGestionRank(m.gestion, m.fecha, ds.gestionRankById);
  return mRank !== null && mRank > ds.earliestMovementGestionRank;
}

function matchesGestion(
  mGestion: string,
  mFecha: string,
  targetGestion: string,
  gestionesById: Map<string, GestionItem>
): boolean {
  if (!targetGestion || isAllGestiones(targetGestion)) return true;
  const targetObj = gestionesById.get(targetGestion);
  const targetCanonical = targetObj?.id || targetGestion;
  const targetName = targetObj?.nombre || '';

  if (mGestion) {
    if (
      mGestion === targetGestion ||
      mGestion === targetCanonical ||
      (targetName && mGestion === targetName)
    ) {
      return true;
    }
    const mObj = gestionesById.get(mGestion);
    if (mObj && mObj.id === targetCanonical) {
      return true;
    }
    const targetYr = targetCanonical.match(/\b(20\d{2}|19\d{2})\b/)?.[1];
    const movYr = mGestion.match(/\b(20\d{2}|19\d{2})\b/)?.[1];
    if (targetYr && movYr && targetYr === movYr) {
      return true;
    }
    return false;
  }

  if (mFecha) {
    if (targetObj?.fechaInicio && targetObj?.fechaFin) {
      return (
        mFecha >= targetObj.fechaInicio.slice(0, 10) &&
        mFecha <= targetObj.fechaFin.slice(0, 10)
      );
    }
    const yr =
      targetName.match(/\b(20\d{2}|19\d{2})\b/)?.[1] ||
      targetCanonical.match(/\b(20\d{2}|19\d{2})\b/)?.[1];
    if (yr && mFecha.startsWith(yr)) {
      return true;
    }
  }

  return false;
}

// ============================================================================
// 1. LIBRO DIARIO (100% Local)
// ============================================================================

export async function computeLibroDiarioLocal(filters: {
  gestion?: string;
  desde?: string;
  hasta?: string;
  cuenta?: string;
  query?: string;
  tcVigente?: number | null;
}): Promise<JournalRow[]> {
  const ds = await loadAccountingDatasetLocal();
  if (!ds.isV2) {
    const legacy = await readLegacyMovimientosLocal({
      gestion: isAllGestiones(filters.gestion) ? undefined : filters.gestion,
      desde: filters.desde,
      hasta: filters.hasta,
      cuenta: filters.cuenta,
    });
    if (!filters.query?.trim()) return legacy;
    const q = filters.query.trim().toLowerCase();
    return legacy.filter((r) =>
      `${r.detalle || ''} ${r.cuentaCodigo || ''} ${r.glosa1 || ''} ${r.glosa2 || ''}`
        .toLowerCase()
        .includes(q)
    );
  }

  const tcVigente =
    typeof filters.tcVigente === 'number' && Number.isFinite(filters.tcVigente) && filters.tcVigente > 0
      ? filters.tcVigente
      : ds.latestTc;
  const targetAccount = filters.cuenta ? ds.accountsByKey.get(filters.cuenta) : undefined;
  const q = (filters.query || '').trim().toLowerCase();

  const diarioItems = ds.movements
    .map((m) => {
      const movFechaContable = pickDateIsoCI(
        m.raw,
        'Fecha_Contable',
        'fechaContable',
        'fecha_contable',
        'Fecha Contable'
      );
      const fecha = movFechaContable || m.fecha || '';

      const glosa1 =
        pickStrCI(m.raw, 'Glosa_1', 'glosa_1', 'glosa1', 'Glosa', 'glosa') ||
        (m.asientoRaw
          ? pickStrCI(m.asientoRaw, 'Glosa_1', 'glosa_1', 'glosa1', 'Glosa', 'glosa', 'Descripcion', 'descripcion')
          : '') ||
        m.glosa1;

      const glosa2 =
        pickStrCI(m.raw, 'Glosa_2', 'glosa_2', 'glosa2') ||
        (m.asientoRaw
          ? pickStrCI(m.asientoRaw, 'Glosa_2', 'glosa_2', 'glosa2', 'Referencia', 'referencia')
          : '') ||
        m.glosa2;

      const tcAplicado =
        pickNumCI(
          m.raw,
          'TC_Aplicado',
          'tcAplicado',
          'tc_aplicado',
          'TC_Historico',
          'tcHistorico',
          'TC',
          'tc',
          'Tipo_Cambio',
          'tipoCambio'
        ) ??
        (m.asientoRaw
          ? pickNumCI(m.asientoRaw, 'TC_Aplicado', 'tcAplicado', 'tc_aplicado', 'TC', 'tc', 'Tipo_Cambio', 'tipoCambio')
          : null) ??
        m.tc;

      const rawAccountName = pickStrCI(
        m.raw,
        'Nombre_ES',
        'nombreEs',
        'Nombre_Cuenta',
        'nombreCuenta',
        'cuentaNombre',
        'Nombre',
        'nombre',
        'Cuenta',
        'cuenta',
        'Detalle',
        'detalle'
      );
      const cuentaNombre = m.cuenta?.nombre || rawAccountName || m.cuentaKey || '—';

      return {
        m,
        fecha,
        glosa1,
        glosa2,
        tcAplicado,
        cuentaNombre,
      };
    })
    .filter(({ m, fecha, glosa1, glosa2, cuentaNombre }) => {
      if (filters.gestion && !matchesGestion(m.gestion, fecha, filters.gestion, ds.gestionesById)) {
        return false;
      }
      if (filters.desde && fecha && fecha < filters.desde) return false;
      if (filters.hasta && fecha && fecha > filters.hasta) return false;
      if (filters.cuenta) {
        const matchesCode = m.cuenta?.codigo === filters.cuenta || m.cuentaKey === filters.cuenta;
        const matchesId =
          m.cuenta?.recordId === filters.cuenta ||
          (targetAccount && m.cuenta?.recordId === targetAccount.recordId);
        if (!matchesCode && !matchesId) return false;
      }
      if (q) {
        const hay = `${m.cuenta?.codigo || ''} ${cuentaNombre} ${m.cuenta?.nombreEs || ''} ${m.cuenta?.nombreDe || ''} ${glosa1} ${glosa2}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

  diarioItems.sort((a, b) => {
    const f = a.fecha.localeCompare(b.fecha);
    if (f !== 0) return f;
    const aCmp = a.m.asientoId.localeCompare(b.m.asientoId, undefined, { numeric: true });
    if (aCmp !== 0) return aCmp;
    return a.m.orden - b.m.orden;
  });

  return diarioItems.map(({ m, fecha, glosa1, glosa2, tcAplicado, cuentaNombre }) => {
    const hasTcVigente = typeof tcVigente === 'number' && Number.isFinite(tcVigente) && tcVigente > 0;
    const debeHoyBs = hasTcVigente && m.debeUsd !== 0 ? round2(m.debeUsd * tcVigente) : 0;
    const haberHoyBs = hasTcVigente && m.haberUsd !== 0 ? round2(m.haberUsd * tcVigente) : 0;
    const origen = resolveMovementOrigen(m);

    return {
      id: m.id,
      asientoId: m.asientoId,
      fecha,
      detalle: cuentaNombre,
      cuentaId: m.cuenta?.recordId,
      cuentaCodigo: m.cuenta?.codigo || m.cuentaKey,
      cuentaNombre,
      glosa1,
      glosa2,
      debeBs: m.debeBs || null,
      haberBs: m.haberBs || null,
      debeUsd: m.debeUsd || null,
      haberUsd: m.haberUsd || null,
      tc: tcAplicado,
      debeHoyBs: debeHoyBs || null,
      haberHoyBs: haberHoyBs || null,
      origen: origen || undefined,
    };
  });
}

// ============================================================================
// 2. LIBRO MAYOR (100% Local for ALL accounts + official comparison)
// ============================================================================

export function computeLedgerFromDataset(
  ds: AccountingDataset,
  gestion: string,
  accountKey: string,
  filters?: { desde?: string; hasta?: string; tcVigente?: number | null }
): LedgerData {
  const allMode = !gestion || isAllGestiones(gestion);
  const account = ds.accountsByKey.get(accountKey);
  const signFor = (debe: number, haber: number) =>
    account?.nature === 'acreedora' ? haber - debe : debe - haber;

  const isBalanceAccount =
    !account || account.category === 'activo' || account.category === 'pasivo' || account.category === 'patrimonio';

  const targetGestionObj = !allMode ? ds.gestionesById.get(gestion) : undefined;
  const targetRank = !allMode
    ? resolveGestionRank(gestion, targetGestionObj?.fechaInicio || '', ds.gestionRankById)
    : null;
  const effectiveTc = resolveEffectiveTc(ds, allMode ? '' : gestion, filters?.tcVigente);

  let openingHistOnlyBs = 0;
  let openingPostedFxBs = 0;
  let saldoInicialUsd = 0;
  const periodMovs: JoinedMovement[] = [];

  for (const m of ds.movements) {
    const matches =
      (account && (m.cuenta?.recordId === account.recordId || m.cuenta?.codigo === account.codigo)) ||
      m.cuentaKey === accountKey;
    if (!matches) continue;
    if (isRedundantApertura(m, ds)) continue;

    if (!allMode) {
      if (matchesGestion(m.gestion, m.fecha, gestion, ds.gestionesById)) {
        if (filters?.desde && m.fecha && m.fecha < filters.desde) {
          const deltaBs = signFor(m.debeBs, m.haberBs);
          if (m.esAjusteTc) {
            openingPostedFxBs += deltaBs;
          } else {
            openingHistOnlyBs += deltaBs;
            saldoInicialUsd += signFor(m.debeUsd, m.haberUsd);
          }
        } else if (!filters?.hasta || !m.fecha || m.fecha <= filters.hasta) {
          periodMovs.push(m);
        }
      } else if (isBalanceAccount) {
        const mRank = resolveGestionRank(m.gestion, m.fecha, ds.gestionRankById);
        const isPrior =
          (targetRank !== null && mRank !== null && mRank < targetRank) ||
          (targetGestionObj?.fechaInicio && m.fecha && m.fecha < targetGestionObj.fechaInicio.slice(0, 10)) ||
          (targetRank === null && m.gestion && m.gestion < gestion);
        if (isPrior) {
          const deltaBs = signFor(m.debeBs, m.haberBs);
          if (m.esAjusteTc) {
            openingPostedFxBs += deltaBs;
          } else {
            openingHistOnlyBs += deltaBs;
            saldoInicialUsd += signFor(m.debeUsd, m.haberUsd);
          }
        }
      }
    } else {
      if (filters?.desde && m.fecha && m.fecha < filters.desde) {
        const deltaBs = signFor(m.debeBs, m.haberBs);
        if (m.esAjusteTc) {
          openingPostedFxBs += deltaBs;
        } else {
          openingHistOnlyBs += deltaBs;
          saldoInicialUsd += signFor(m.debeUsd, m.haberUsd);
        }
      } else if (!filters?.hasta || !m.fecha || m.fecha <= filters.hasta) {
        periodMovs.push(m);
      }
    }
  }

  periodMovs.sort((a, b) => {
    const f = a.fecha.localeCompare(b.fecha);
    if (f !== 0) return f;
    const aCmp = a.asientoId.localeCompare(b.asientoId, undefined, { numeric: true });
    if (aCmp !== 0) return aCmp;
    return a.orden - b.orden;
  });

  const saldoInicialBsExact = openingHistOnlyBs + openingPostedFxBs;
  let runningBookBs = saldoInicialBsExact;
  let runningHistOnlyBs = openingHistOnlyBs;
  let runningPostedFxBs = openingPostedFxBs;
  let runningUsd = saldoInicialUsd;

  const ledgerRows: LedgerRow[] = periodMovs.map((m) => {
    const deltaBs = signFor(m.debeBs, m.haberBs);
    const deltaUsd = m.esAjusteTc ? 0 : signFor(m.debeUsd, m.haberUsd);
    runningBookBs += deltaBs;
    if (m.esAjusteTc) {
      runningPostedFxBs += deltaBs;
    } else {
      runningHistOnlyBs += deltaBs;
    }
    runningUsd += deltaUsd;

    const rowSaldoBs = round2(runningBookBs);
    const rowUsesAutoFx = Boolean(account?.isUsd && account.actualizaTc && effectiveTc);
    const rowRevaluedBs = rowUsesAutoFx ? runningUsd * (effectiveTc as number) : runningBookBs;
    const rowHasMaterialUsd =
      Math.abs(runningUsd) >= 0.005 || (rowUsesAutoFx && Math.abs(rowRevaluedBs) >= 0.005);
    const rowSaldoHoyBs = rowUsesAutoFx
      ? round2(rowHasMaterialUsd ? rowRevaluedBs : runningBookBs)
      : rowSaldoBs;

    const origen = resolveMovementOrigen(m);

    return {
      id: m.id,
      asientoId: m.asientoId,
      fecha: m.fecha,
      glosa1: m.glosa1,
      glosa2: m.glosa2,
      debeUsd: m.debeUsd || null,
      haberUsd: m.haberUsd || null,
      tc: m.tc,
      debeBs: m.debeBs || null,
      haberBs: m.haberBs || null,
      saldoUsd: round2(runningUsd),
      saldoBs: rowSaldoBs,
      saldoHoyBs: rowSaldoHoyBs,
      origen: origen || undefined,
    };
  });

  const saldoContableBs = round2(runningBookBs);
  const saldoHistoricoSinAjustesBs = round2(runningHistOnlyBs);
  const diferenciaCambioContabilizadaBs = round2(runningPostedFxBs);
  const saldoFinalUsd = round2(runningUsd);
  const usesAutoFx = Boolean(account?.isUsd && account.actualizaTc && effectiveTc);
  const finalRevaluedBs = usesAutoFx ? runningUsd * (effectiveTc as number) : runningBookBs;
  const finalHasMaterialUsd =
    Math.abs(runningUsd) >= 0.005 || (usesAutoFx && Math.abs(finalRevaluedBs) >= 0.005);
  const saldoActualizadoBs = usesAutoFx
    ? round2(finalHasMaterialUsd ? finalRevaluedBs : runningBookBs)
    : saldoContableBs;
  const rawPendingDiff = usesAutoFx ? round2(saldoActualizadoBs - saldoContableBs) : 0;
  const diferenciaValoracionPendienteBs = Math.abs(rawPendingDiff) >= 0.005 ? rawPendingDiff : 0;
  const diferenciaCambioBs = usesAutoFx ? rawPendingDiff : diferenciaCambioContabilizadaBs;

  return {
    cuenta: account || accountKey,
    saldoInicialBs: round2(saldoInicialBsExact),
    saldoInicialUsd: round2(saldoInicialUsd),
    saldoFinalBs: saldoActualizadoBs,
    saldoFinalUsd,
    saldoHistoricoBs: saldoContableBs,
    diferenciaCambioBs,
    isUsdAccount: Boolean(account?.isUsd),
    isUsdActualizaTc: Boolean(account?.isUsd && account.actualizaTc),
    saldoHistoricoSinAjustesBs,
    diferenciaCambioContabilizadaBs,
    diferenciaValoracionPendienteBs,
    saldoContableBs,
    saldoActualizadoBs,
    tcUtilizado: effectiveTc,
    movimientos: ledgerRows,
  };
}

export async function computeLibroMayorLocal(
  gestion: string,
  accountKey: string,
  filters?: { desde?: string; hasta?: string; tcVigente?: number | null }
): Promise<ResolvedReportResult<LedgerData>> {
  if (!accountKey) {
    return { data: null, validation: 'verified', hasOfficialReference: false };
  }

  const allMode = !gestion || isAllGestiones(gestion);
  const official = allMode
    ? null
    : await readCachedReportLocal<LedgerData>('mayor', gestion, accountKey);
  const ds = await loadAccountingDatasetLocal();

  if (!ds.isV2) {
    return {
      data: official,
      validation: official ? 'official_fallback' : 'pending_validation',
      hasOfficialReference: Boolean(official),
    };
  }

  const localLedger = computeLedgerFromDataset(ds, gestion, accountKey, filters);
  const ledgerRows = localLedger.movimientos || [];

  if (official && !filters?.desde && !filters?.hasta) {
    const matchesOfficial =
      approxEqual(localLedger.saldoFinalBs, official.saldoFinalBs) &&
      approxEqual(localLedger.saldoFinalUsd, official.saldoFinalUsd) &&
      approxEqual(localLedger.saldoInicialBs, official.saldoInicialBs) &&
      (official.movimientos?.length ?? 0) === ledgerRows.length;

    return {
      data: localLedger,
      validation: matchesOfficial ? 'verified' : 'pending_validation',
      hasOfficialReference: true,
    };
  }

  return {
    data: localLedger,
    validation: allMode ? 'verified' : 'pending_validation',
    hasOfficialReference: Boolean(official),
  };
}

// ============================================================================
// Hierarchy Tree Builder Helper
// ============================================================================

function sumTreeNodes(nodes: HierarchyNode[]): { bs: number; usd: number } {
  let bs = 0;
  let usd = 0;
  for (const n of nodes) {
    bs += n.montoBs ?? 0;
    usd += n.montoUsd ?? 0;
  }
  return { bs: round2(bs), usd: round2(usd) };
}

function normalizeHeadingKey(value?: string): string {
  return (value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function nodeMatchesHeading(node: HierarchyNode, candidates: Set<string>): boolean {
  const names = [node.nombre, node.nombreEs, node.nombreDe];
  return names.some((n) => {
    const k = normalizeHeadingKey(n);
    return Boolean(k && candidates.has(k));
  });
}

function isNodeZeroTree(node: HierarchyNode): boolean {
  if (Math.abs(node.montoBs ?? 0) >= 0.005 || Math.abs(node.montoUsd ?? 0) >= 0.005) {
    return false;
  }
  if (!node.hijos || node.hijos.length === 0) return true;
  return node.hijos.every(isNodeZeroTree);
}

export function unwrapCategoryContainer(nodes: HierarchyNode[], aliases: string[]): HierarchyNode[] {
  const set = new Set(aliases.map(normalizeHeadingKey));
  const out: HierarchyNode[] = [];
  for (const node of nodes) {
    const isGroup = node.esCuentaImputable === false || Boolean(node.hijos && node.hijos.length > 0);
    if (isGroup && nodeMatchesHeading(node, set)) {
      if (node.hijos && node.hijos.length > 0) {
        out.push(...unwrapCategoryContainer(node.hijos, aliases));
      } else if (Math.abs(node.montoBs ?? 0) >= 0.005 || Math.abs(node.montoUsd ?? 0) >= 0.005) {
        out.push(node);
      }
      continue;
    }
    out.push(node);
  }
  return out;
}

function stripZeroResultsPlaceholder(nodes: HierarchyNode[], hasComputedResults: boolean): HierarchyNode[] {
  if (!hasComputedResults) return nodes;
  const resultAliases = new Set([
    'resultados por gestion',
    'resultado por gestion',
    'resultados de la gestion',
    'resultado de la gestion',
    'ergebnisse nach geschaftsjahr',
  ]);
  const out: HierarchyNode[] = [];
  for (const node of nodes) {
    if (nodeMatchesHeading(node, resultAliases) && isNodeZeroTree(node)) {
      continue;
    }
    if (node.hijos && node.hijos.length > 0) {
      out.push({
        ...node,
        hijos: stripZeroResultsPlaceholder(node.hijos, hasComputedResults),
      });
    } else {
      out.push(node);
    }
  }
  return out;
}

function partitionCurrentNonCurrent(
  nodes: HierarchyNode[],
  accountsByKey: Map<string, NormalizedAccount>,
  corrienteAliases: string[],
  noCorrienteAliases: string[]
): { corriente: HierarchyNode[]; noCorriente: HierarchyNode[] } {
  const cSet = new Set(corrienteAliases.map(normalizeHeadingKey));
  const ncSet = new Set(noCorrienteAliases.map(normalizeHeadingKey));
  const corriente: HierarchyNode[] = [];
  const noCorriente: HierarchyNode[] = [];

  for (const node of nodes) {
    const isGroup = node.esCuentaImputable === false || Boolean(node.hijos && node.hijos.length > 0);
    if (isGroup && nodeMatchesHeading(node, cSet)) {
      if (node.hijos && node.hijos.length > 0) {
        corriente.push(...node.hijos);
      } else if (Math.abs(node.montoBs ?? 0) >= 0.005 || Math.abs(node.montoUsd ?? 0) >= 0.005) {
        corriente.push(node);
      }
      continue;
    }
    if (isGroup && nodeMatchesHeading(node, ncSet)) {
      if (node.hijos && node.hijos.length > 0) {
        noCorriente.push(...node.hijos);
      } else if (Math.abs(node.montoBs ?? 0) >= 0.005 || Math.abs(node.montoUsd ?? 0) >= 0.005) {
        noCorriente.push(node);
      }
      continue;
    }

    const acc = node.codigo ? accountsByKey.get(node.codigo) : undefined;
    const text = normalizeHeadingKey(`${node.nombre} ${node.nombreEs || ''} ${node.nombreDe || ''}`);
    const looksNonCurrent =
      (acc && !acc.esCorriente) ||
      text.includes('no corriente') ||
      text.includes('largo plazo') ||
      text.includes('activo fijo') ||
      text.includes('anlagevermogen') ||
      text.includes('langfristig');

    if (looksNonCurrent) {
      noCorriente.push(node);
    } else {
      corriente.push(node);
    }
  }

  return { corriente, noCorriente };
}

// ============================================================================
// 3. ESTADO DE RESULTADOS (Real Plan de Cuentas hierarchy + movements)
// ============================================================================

function buildCategoryAccountTree(
  categoryAccounts: NormalizedAccount[],
  balancesByKey: Map<string, { bs: number; usd: number }>
): HierarchyNode[] {
  const sorted = [...categoryAccounts].sort((a, b) => {
    const ordDiff = (a.orden ?? 0) - (b.orden ?? 0);
    if (ordDiff !== 0) return ordDiff;
    return (a.codigo || '').localeCompare(b.codigo || '', undefined, { numeric: true });
  });

  const getBal = (acc: NormalizedAccount) =>
    balancesByKey.get(acc.recordId) ||
    (acc.id ? balancesByKey.get(acc.id) : undefined) ||
    balancesByKey.get(acc.codigo) || { bs: 0, usd: 0 };

  const byKey = new Map<string, NormalizedAccount>();
  for (const acc of sorted) {
    byKey.set(acc.recordId, acc);
    if (acc.id) byKey.set(acc.id, acc);
    if (acc.codigo) byKey.set(acc.codigo, acc);
  }

  const hasParentLinks = sorted.some((acc) => {
    const pKey = (acc.padreId || '').trim();
    const p = pKey ? byKey.get(pKey) : undefined;
    return Boolean(p && p.recordId !== acc.recordId);
  });

  // Fallback for legacy datasets without ID_Cuenta_Padre links (keep zero-balance accounts visible)
  if (!hasParentLinks) {
    const byGroup = new Map<string, HierarchyNode>();
    const flatRoots: HierarchyNode[] = [];
    for (const acc of sorted) {
      const bal = getBal(acc);
      const leafBs = round2(bal.bs);
      const leafUsd = round2(bal.usd);
      const hasBal = Math.abs(leafBs) > 0.004 || Math.abs(leafUsd) > 0.004;
      if (acc.activa === false && !hasBal) continue;
      const isGroup = Boolean(acc.esGrupo || acc.permiteMovimientos === false || acc.imputable === false);
      const leaf: HierarchyNode = {
        codigo: acc.codigo,
        nombre: acc.nombre,
        nombreEs: acc.nombreEs,
        nombreDe: acc.nombreDe,
        moneda: acc.moneda,
        montoBs: leafBs,
        montoUsd: leafUsd,
        esCuentaImputable: !isGroup,
        hijos: [],
      };
      const grpName = acc.subgrupo || acc.grupo || '';
      if (grpName) {
        let grp = byGroup.get(grpName);
        if (!grp) {
          grp = {
            nombre: grpName,
            montoBs: 0,
            montoUsd: 0,
            esCuentaImputable: false,
            hijos: [],
          };
          byGroup.set(grpName, grp);
        }
        grp.hijos!.push(leaf);
        grp.montoBs = round2((grp.montoBs || 0) + leafBs);
        grp.montoUsd = round2((grp.montoUsd || 0) + leafUsd);
      } else {
        flatRoots.push(leaf);
      }
    }
    return [...Array.from(byGroup.values()), ...flatRoots];
  }

  const childrenMap = new Map<string, NormalizedAccount[]>();
  const roots: NormalizedAccount[] = [];

  for (const acc of sorted) {
    const pKey = (acc.padreId || '').trim();
    const parent = pKey ? byKey.get(pKey) : undefined;
    if (parent && parent.recordId !== acc.recordId) {
      const arr = childrenMap.get(parent.recordId) || [];
      arr.push(acc);
      childrenMap.set(parent.recordId, arr);
    } else {
      roots.push(acc);
    }
  }

  const visited = new Set<string>();
  const buildNodes = (items: NormalizedAccount[]): HierarchyNode[] => {
    const out: HierarchyNode[] = [];
    for (const acc of items) {
      if (visited.has(acc.recordId)) continue;
      visited.add(acc.recordId);

      const childAccounts = childrenMap.get(acc.recordId) || [];
      const childNodes = buildNodes(childAccounts);
      const directBal = getBal(acc);
      const directBs = round2(directBal.bs);
      const directUsd = round2(directBal.usd);
      const hasDirectBal = Math.abs(directBs) > 0.004 || Math.abs(directUsd) > 0.004;
      const isGroup = Boolean(
        acc.esGrupo || acc.permiteMovimientos === false || acc.imputable === false || childNodes.length > 0
      );

      // Sum strictly from already-rounded child values so group totals and subtotals match to the cent
      let sumBs = directBs;
      let sumUsd = directUsd;
      for (const child of childNodes) {
        sumBs += child.montoBs ?? 0;
        sumUsd += child.montoUsd ?? 0;
      }

      if (acc.activa === false && !hasDirectBal && childNodes.length === 0) {
        continue;
      }

      out.push({
        codigo: acc.codigo,
        nombre: acc.nombre,
        nombreEs: acc.nombreEs,
        nombreDe: acc.nombreDe,
        moneda: acc.moneda,
        montoBs: round2(sumBs),
        montoUsd: round2(sumUsd),
        esCuentaImputable: !isGroup,
        hijos: childNodes,
      });
    }
    return out;
  };

  return buildNodes(roots);
}

export function computeIncomeStatementFromDataset(
  ds: AccountingDataset,
  gestion: string,
  tcVigenteOverride?: number | null
): {
  data: IncomeStatementData;
  regDebeBs: number;
  regHaberBs: number;
  regDebeUsd: number;
  regHaberUsd: number;
  hasHistoricalReg: boolean;
} {
  const allMode = !gestion || isAllGestiones(gestion);
  const effectiveTc = resolveEffectiveTc(ds, allMode ? '' : gestion, tcVigenteOverride);
  const ingBalances = new Map<string, { bs: number; usd: number }>();
  const gasBalances = new Map<string, { bs: number; usd: number }>();
  // In consolidated ALL mode, group by (gestion, account) so per-gestion rounding matches
  // the exact sum of individual annual results while exposing any raw rounding delta transparently.
  const ingByGestionAcc = new Map<string, Map<string, { bs: number; usd: number }>>();
  const gasByGestionAcc = new Map<string, Map<string, { bs: number; usd: number }>>();
  let rawExactIngBs = 0;
  let rawExactIngUsd = 0;
  let rawExactGasBs = 0;
  let rawExactGasUsd = 0;
  let regDebeBs = 0;
  let regHaberBs = 0;
  let regDebeUsd = 0;
  let regHaberUsd = 0;

  for (const m of ds.movements) {
    if (!allMode && !matchesGestion(m.gestion, m.fecha, gestion, ds.gestionesById)) continue;
    // Exclude P&L-to-Patrimonio closing entries so closed fiscal years keep their real revenue & expense totals
    if (m.esCierre) continue;

    // Separate historical Excel regularization (REDONDEO_HISTORICO / CK_REDONDEO_HISTORICO)
    // from ordinary revenues & expenses while keeping it reconciled outside ordinary totals.
    if (isHistoricalRoundingMovement(m)) {
      const regAcc = m.cuenta;
      if (
        !regAcc ||
        regAcc.category === 'ingreso' ||
        regAcc.category === 'gasto' ||
        isHistoricalRoundingAccount(regAcc)
      ) {
        regDebeBs += m.debeBs;
        regHaberBs += m.haberBs;
        regDebeUsd += m.debeUsd;
        regHaberUsd += m.haberUsd;
      }
      continue;
    }

    const acc = m.cuenta;
    if (!acc) continue;
    const key = acc.recordId || acc.codigo;
    const gKey = allMode
      ? (m.gestion && ds.gestionesById.get(m.gestion)?.id) ||
        m.gestion ||
        (m.fecha && m.fecha.length >= 4 ? m.fecha.slice(0, 4) : '__NO_GESTION__')
      : '';

    if (acc.category === 'ingreso') {
      const deltaBs = m.haberBs - m.debeBs;
      const deltaUsd = m.haberUsd - m.debeUsd;
      rawExactIngBs += deltaBs;
      rawExactIngUsd += deltaUsd;
      if (allMode) {
        let gMap = ingByGestionAcc.get(gKey);
        if (!gMap) {
          gMap = new Map();
          ingByGestionAcc.set(gKey, gMap);
        }
        const cur = gMap.get(key) || { bs: 0, usd: 0 };
        cur.bs += deltaBs;
        cur.usd += deltaUsd;
        gMap.set(key, cur);
      } else {
        const cur = ingBalances.get(key) || { bs: 0, usd: 0 };
        cur.bs += deltaBs;
        cur.usd += deltaUsd;
        ingBalances.set(key, cur);
      }
    } else if (acc.category === 'gasto') {
      const deltaBs = m.debeBs - m.haberBs;
      const deltaUsd = m.debeUsd - m.haberUsd;
      rawExactGasBs += deltaBs;
      rawExactGasUsd += deltaUsd;
      if (allMode) {
        let gMap = gasByGestionAcc.get(gKey);
        if (!gMap) {
          gMap = new Map();
          gasByGestionAcc.set(gKey, gMap);
        }
        const cur = gMap.get(key) || { bs: 0, usd: 0 };
        cur.bs += deltaBs;
        cur.usd += deltaUsd;
        gMap.set(key, cur);
      } else {
        const cur = gasBalances.get(key) || { bs: 0, usd: 0 };
        cur.bs += deltaBs;
        cur.usd += deltaUsd;
        gasBalances.set(key, cur);
      }
    }
  }

  if (allMode) {
    for (const gMap of ingByGestionAcc.values()) {
      for (const [accKey, val] of gMap.entries()) {
        const cur = ingBalances.get(accKey) || { bs: 0, usd: 0 };
        cur.bs = round2(cur.bs + round2(val.bs));
        cur.usd = round2(cur.usd + round2(val.usd));
        ingBalances.set(accKey, cur);
      }
    }
    for (const gMap of gasByGestionAcc.values()) {
      for (const [accKey, val] of gMap.entries()) {
        const cur = gasBalances.get(accKey) || { bs: 0, usd: 0 };
        cur.bs = round2(cur.bs + round2(val.bs));
        cur.usd = round2(cur.usd + round2(val.usd));
        gasBalances.set(accKey, cur);
      }
    }
  }

  const ingresosAccounts = ds.accounts.filter(
    (a) => a.category === 'ingreso' && !isHistoricalRoundingAccount(a)
  );
  const gastosAccounts = ds.accounts.filter(
    (a) => a.category === 'gasto' && !isHistoricalRoundingAccount(a)
  );
  const ingresosNodes = unwrapCategoryContainer(buildCategoryAccountTree(ingresosAccounts, ingBalances), [
    'ingreso',
    'ingresos',
    'ertrag',
    'ertrage',
  ]);
  const gastosNodes = unwrapCategoryContainer(buildCategoryAccountTree(gastosAccounts, gasBalances), [
    'gasto',
    'gastos',
    'egreso',
    'egresos',
    'aufwand',
    'aufwendungen',
  ]);

  // Sum strictly from rendered tree roots so group totals, subtotals, and net result match to the cent
  const ingTotals = sumTreeNodes(ingresosNodes);
  const gasTotals = sumTreeNodes(gastosNodes);
  const resultadoBs = normalizeZero(round2(ingTotals.bs - gasTotals.bs));
  const resultadoUsd = normalizeZero(round2(ingTotals.usd - gasTotals.usd));
  const rawNetBs = round2(rawExactIngBs - rawExactGasBs);
  const rawNetUsd = round2(rawExactIngUsd - rawExactGasUsd);
  const redondeoConsolidadoBs = allMode ? normalizeZero(round2(rawNetBs - resultadoBs)) : 0;
  const redondeoConsolidadoUsd = allMode ? normalizeZero(round2(rawNetUsd - resultadoUsd)) : 0;
  const resultadoUsdEquivalenteTc =
    effectiveTc !== null && effectiveTc > 0
      ? normalizeZero(round2(resultadoBs / effectiveTc))
      : null;

  const regNetImpactBs = normalizeZero(round2(regHaberBs - regDebeBs));
  const regNetImpactUsd = normalizeZero(round2(regHaberUsd - regDebeUsd));
  const hasHistoricalReg =
    Math.abs(regDebeBs) >= 0.005 ||
    Math.abs(regHaberBs) >= 0.005 ||
    Math.abs(regDebeUsd) >= 0.005 ||
    Math.abs(regHaberUsd) >= 0.005;

  const data: IncomeStatementData = {
    ingresos: ingresosNodes,
    gastos: gastosNodes,
    totalIngresosBs: ingTotals.bs,
    totalIngresosUsd: ingTotals.usd,
    totalGastosBs: gasTotals.bs,
    totalGastosUsd: gasTotals.usd,
    resultadoBs,
    resultadoUsd,
    resultadoUsdEquivalenteTc,
    redondeoConsolidadoBs: Math.abs(redondeoConsolidadoBs) >= 0.005 ? redondeoConsolidadoBs : 0,
    redondeoConsolidadoUsd: Math.abs(redondeoConsolidadoUsd) >= 0.005 ? redondeoConsolidadoUsd : 0,
    regularizacionHistoricaBs: hasHistoricalReg ? regNetImpactBs : 0,
    regularizacionHistoricaUsd: hasHistoricalReg ? regNetImpactUsd : 0,
    regularizacionHistoricaDebeBs: round2(regDebeBs),
    regularizacionHistoricaHaberBs: round2(regHaberBs),
    tcUtilizado: effectiveTc,
  };

  return { data, regDebeBs, regHaberBs, regDebeUsd, regHaberUsd, hasHistoricalReg };
}

export function computeAnnualResultsByGestionFromDataset(
  ds: AccountingDataset,
  tcVigenteOverride?: number | null
): Record<string, { resultadoBs: number; resultadoUsd: number; tcUtilizado: number | null }> {
  const out: Record<string, { resultadoBs: number; resultadoUsd: number; tcUtilizado: number | null }> = {};
  for (const g of ds.gestiones) {
    // Closed gestiones preserve their official frozen annual result when recorded on the gestion
    if (
      g.cerrada === true &&
      typeof g.resultadoAnualBs === 'number' &&
      Number.isFinite(g.resultadoAnualBs)
    ) {
      const effectiveTc = resolveEffectiveTc(ds, g.id, tcVigenteOverride);
      const frozenBs = normalizeZero(round2(g.resultadoAnualBs));
      const frozenUsd =
        typeof g.resultadoAnualUsd === 'number' && Number.isFinite(g.resultadoAnualUsd)
          ? normalizeZero(round2(g.resultadoAnualUsd))
          : effectiveTc !== null && effectiveTc > 0
            ? normalizeZero(round2(frozenBs / effectiveTc))
            : (computeIncomeStatementFromDataset(ds, g.id, tcVigenteOverride).data.resultadoUsd ?? 0);
      out[g.id] = {
        resultadoBs: frozenBs,
        resultadoUsd: frozenUsd,
        tcUtilizado: effectiveTc,
      };
      continue;
    }

    const res = computeIncomeStatementFromDataset(ds, g.id, tcVigenteOverride);
    out[g.id] = {
      resultadoBs: res.data.resultadoBs ?? 0,
      resultadoUsd: res.data.resultadoUsd ?? 0,
      tcUtilizado: res.data.tcUtilizado ?? null,
    };
  }
  return out;
}

export async function computeAnnualResultsByGestionLocal(
  tcVigenteOverride?: number | null
): Promise<Record<string, { resultadoBs: number; resultadoUsd: number; tcUtilizado: number | null }>> {
  const ds = await loadAccountingDatasetLocal();
  if (!ds.isV2) return {};
  return computeAnnualResultsByGestionFromDataset(ds, tcVigenteOverride);
}

export interface HistoricalGestionTcLookup {
  tc: number | null;
  fecha?: string;
  fuente: 'gestion_tc_cierre' | 'tc_history' | 'movimiento' | 'none';
}

export function getLastHistoricalTcForGestionFromDataset(
  ds: AccountingDataset,
  gestionId: string
): HistoricalGestionTcLookup {
  const targetId = String(gestionId || '').trim();
  if (!targetId) {
    return { tc: null, fuente: 'none' };
  }

  const g = ds.gestionesById.get(targetId);

  // 1. Explicit closing TC already stored on this fiscal year
  if (g) {
    const explicitCloseTc = pickNumCI(
      g as Record<string, unknown>,
      'tcCierre',
      'TC_Cierre',
      'tc_cierre',
      'tcCierreAplicado',
      'TC_Cierre_Aplicado',
      'tipoCambioCierre',
      'Tipo_Cambio_Cierre'
    );
    if (explicitCloseTc !== null && explicitCloseTc > 0) {
      return {
        tc: explicitCloseTc,
        fecha: g.fechaCierre || g.fechaFin,
        fuente: 'gestion_tc_cierre',
      };
    }
  }

  // Determine strict fiscal-year date range [startDate, endDate] so global current TC from later years is NEVER selected
  const labelForYear = `${g?.anio ?? ''} ${g?.nombre ?? ''} ${g?.id ?? ''} ${targetId}`;
  const yrMatch = labelForYear.match(/\b(19\d{2}|20\d{2})\b/);
  const startDate =
    g?.fechaInicio && g.fechaInicio.length >= 10
      ? g.fechaInicio.slice(0, 10)
      : yrMatch
        ? `${yrMatch[1]}-01-01`
        : '';
  const endDate =
    g?.fechaFin && g.fechaFin.length >= 10
      ? g.fechaFin.slice(0, 10)
      : yrMatch
        ? `${yrMatch[1]}-12-31`
        : '';

  // 2. Last TC history entry strictly inside the selected fiscal year
  let bestHistory: { tc: number; fecha: string } | null = null;
  if (startDate && endDate && ds.tcHistory.length > 0) {
    for (const entry of ds.tcHistory) {
      const f = (entry.fecha || '').slice(0, 10);
      if (!f || entry.valor <= 0) continue;
      if (f >= startDate && f <= endDate) {
        if (!bestHistory || f > bestHistory.fecha) {
          bestHistory = { tc: entry.valor, fecha: f };
        }
      }
    }
  }

  // 3. Last movement belonging to the selected fiscal year with a valid historical TC > 0
  let bestMovement: { tc: number; fecha: string; orden: number } | null = null;
  for (const m of ds.movements) {
    if (!m.tc || m.tc <= 0) continue;
    if (!matchesGestion(m.gestion, m.fecha, targetId, ds.gestionesById)) continue;
    const f = (m.fecha || '').slice(0, 10);
    if (
      !bestMovement ||
      f > bestMovement.fecha ||
      (f === bestMovement.fecha && m.orden >= bestMovement.orden)
    ) {
      bestMovement = { tc: m.tc, fecha: f, orden: m.orden };
    }
  }

  if (bestHistory && bestMovement) {
    if (bestMovement.fecha > bestHistory.fecha) {
      return { tc: bestMovement.tc, fecha: bestMovement.fecha, fuente: 'movimiento' };
    }
    return { tc: bestHistory.tc, fecha: bestHistory.fecha, fuente: 'tc_history' };
  }
  if (bestHistory) {
    return { tc: bestHistory.tc, fecha: bestHistory.fecha, fuente: 'tc_history' };
  }
  if (bestMovement) {
    return { tc: bestMovement.tc, fecha: bestMovement.fecha, fuente: 'movimiento' };
  }

  // Never fall back to global TC vigente
  return { tc: null, fuente: 'none' };
}

export async function getLastHistoricalTcForGestionLocal(
  gestionId: string
): Promise<HistoricalGestionTcLookup> {
  const ds = await loadAccountingDatasetLocal();
  if (!ds.isV2) return { tc: null, fuente: 'none' };
  return getLastHistoricalTcForGestionFromDataset(ds, gestionId);
}

export async function computeEstadoResultadosLocal(
  gestion: string,
  tcVigenteOverride?: number | null
): Promise<ResolvedReportResult<IncomeStatementData>> {
  const allMode = !gestion || isAllGestiones(gestion);
  const official = allMode ? null : await readCachedReportLocal<IncomeStatementData>('resultados', gestion);
  const ds = await loadAccountingDatasetLocal();

  if (!ds.isV2) {
    return {
      data: official,
      validation: official ? 'official_fallback' : 'pending_validation',
      hasOfficialReference: Boolean(official),
    };
  }

  const { data: localData, regDebeBs, regHaberBs, regDebeUsd, regHaberUsd, hasHistoricalReg } =
    computeIncomeStatementFromDataset(ds, gestion, tcVigenteOverride);
  const ingBs = localData.totalIngresosBs ?? 0;
  const ingUsd = localData.totalIngresosUsd ?? 0;
  const gasBs = localData.totalGastosBs ?? 0;
  const gasUsd = localData.totalGastosUsd ?? 0;

  if (official) {
    const exactMatch =
      approxEqual(localData.totalIngresosBs, official.totalIngresosBs) &&
      approxEqual(localData.totalIngresosUsd, official.totalIngresosUsd) &&
      approxEqual(localData.totalGastosBs, official.totalGastosBs) &&
      approxEqual(localData.totalGastosUsd, official.totalGastosUsd) &&
      approxEqual(localData.resultadoBs, official.resultadoBs) &&
      approxEqual(localData.resultadoUsd, official.resultadoUsd);

    const officialNotYetSeparated =
      hasHistoricalReg &&
      (official.regularizacionHistoricaBs === undefined ||
        official.regularizacionHistoricaBs === null);
    const reconciledMatch =
      officialNotYetSeparated &&
      approxEqual(localData.totalIngresosBs, official.totalIngresosBs) &&
      approxEqual(localData.totalIngresosUsd, official.totalIngresosUsd) &&
      approxEqual(round2(gasBs + (regDebeBs - regHaberBs)), official.totalGastosBs) &&
      approxEqual(round2(gasUsd + (regDebeUsd - regHaberUsd)), official.totalGastosUsd) &&
      approxEqual(round2(round2(ingBs - gasBs) + (regHaberBs - regDebeBs)), official.resultadoBs) &&
      approxEqual(round2(round2(ingUsd - gasUsd) + (regHaberUsd - regDebeUsd)), official.resultadoUsd);

    return {
      data: localData,
      validation: exactMatch || reconciledMatch ? 'verified' : 'pending_validation',
      hasOfficialReference: true,
    };
  }

  return {
    data: localData,
    validation: 'verified',
    hasOfficialReference: false,
  };
}

// ============================================================================
// 4. BALANCE GENERAL (Real Plan de Cuentas hierarchy + valuation rules)
// ============================================================================

export function computeBalanceSheetFromDataset(
  ds: AccountingDataset,
  gestion: string,
  tcVigenteOverride?: number | null
): BalanceSheetData {
  const allMode = !gestion || isAllGestiones(gestion);
  const targetObj = !allMode ? ds.gestionesById.get(gestion) : undefined;
  const targetRank = !allMode
    ? resolveGestionRank(gestion, targetObj?.fechaFin || targetObj?.fechaInicio || '', ds.gestionRankById)
    : null;
  const effectiveTc = resolveEffectiveTc(ds, allMode ? '' : gestion, tcVigenteOverride);

  const bsBalances = new Map<string, { bsHist: number; usd: number }>();
  // Track P&L per gestion and account INCLUDING esCierre so closed years (already in Patrimonio) net to 0
  const annualAccountNets = new Map<
    string,
    Map<string, { cat: 'ingreso' | 'gasto'; bs: number; usd: number }>
  >();
  const gestionesWithCierre = new Set<string>();

  // Full-precision global double-entry ledger balance check across ALL included movements
  // (including REDONDEO_HISTORICO), applying round2 ONLY at the end.
  let rawLedgerDiffBs = 0;
  let rawLedgerDiffUsd = 0;
  let regNetDebeBs = 0;
  let regNetDebeUsd = 0;

  for (const m of ds.movements) {
    const acc = m.cuenta;
    if (!acc) continue;
    if (isRedundantApertura(m, ds)) continue;

    if (!allMode) {
      const mRank = resolveGestionRank(m.gestion, m.fecha, ds.gestionRankById);
      if (targetRank !== null && mRank !== null) {
        if (mRank > targetRank) continue;
      } else if (targetObj?.fechaFin && m.fecha && m.fecha > targetObj.fechaFin.slice(0, 10)) {
        continue;
      }
    }

    rawLedgerDiffBs += m.debeBs - m.haberBs;
    if (!m.esAjusteTc) {
      rawLedgerDiffUsd += m.debeUsd - m.haberUsd;
    }

    // Separate historical Excel regularization (CK_REDONDEO_HISTORICO / REDONDEO_HISTORICO)
    // from presented ordinary results & Patrimonio while keeping it in the global ledger balance check.
    if (isHistoricalRoundingMovement(m)) {
      regNetDebeBs += m.debeBs - m.haberBs;
      regNetDebeUsd += m.debeUsd - m.haberUsd;
      continue;
    }

    if (acc.category === 'activo' || acc.category === 'pasivo' || acc.category === 'patrimonio') {
      const key = acc.recordId || acc.codigo;
      const cur = bsBalances.get(key) || { bsHist: 0, usd: 0 };
      const sign = acc.nature === 'acreedora' ? -1 : 1;
      cur.bsHist += sign * (m.debeBs - m.haberBs);
      if (!m.esAjusteTc) {
        cur.usd += sign * (m.debeUsd - m.haberUsd);
      }
      bsBalances.set(key, cur);
    } else if (acc.category === 'ingreso' || acc.category === 'gasto') {
      const gKey = m.gestion || (!allMode ? gestion : '') || (m.fecha ? m.fecha.slice(0, 4) : '—');
      if (m.esCierre) {
        gestionesWithCierre.add(gKey);
      }
      let perAcc = annualAccountNets.get(gKey);
      if (!perAcc) {
        perAcc = new Map();
        annualAccountNets.set(gKey, perAcc);
      }
      const accKey = acc.recordId || acc.codigo;
      const cur = perAcc.get(accKey) || { cat: acc.category, bs: 0, usd: 0 };
      if (acc.category === 'ingreso') {
        cur.bs += m.haberBs - m.debeBs;
        cur.usd += m.haberUsd - m.debeUsd;
      } else {
        cur.bs += m.debeBs - m.haberBs;
        cur.usd += m.debeUsd - m.haberUsd;
      }
      perAcc.set(accKey, cur);
    }
  }

  // Apply currency valuation rules BEFORE grouping & calculating subtotals.
  // Also preserve unrounded exact sums and detect any real unposted FX revaluation delta.
  const evaluatedBalances = new Map<string, { bs: number; usd: number }>();
  const countedAccounts = new Set<string>();
  let exactActivosBs = 0;
  let exactActivosUsd = 0;
  let exactPasivosBs = 0;
  let exactPasivosUsd = 0;
  let exactPatrimonioCuentasBs = 0;
  let exactPatrimonioCuentasUsd = 0;
  let unpostedFxDiffBs = 0;

  for (const acc of ds.accounts) {
    if (countedAccounts.has(acc.recordId)) continue;
    if (isHistoricalRoundingAccount(acc)) continue;
    const raw =
      bsBalances.get(acc.recordId) ||
      (acc.id ? bsBalances.get(acc.id) : undefined) ||
      bsBalances.get(acc.codigo);
    if (!raw) continue;
    countedAccounts.add(acc.recordId);

    let exactBs: number;
    let exactUsd: number;

    if (!acc.isUsd) {
      // Accounts with original currency Bs: preserve accumulated Bs (including negative balances);
      // compute USD = Bs / valuation TC from unrounded total (0 if Bs === 0).
      exactBs = raw.bsHist;
      exactUsd =
        Math.abs(exactBs) < 0.005
          ? 0
          : effectiveTc !== null && effectiveTc > 0
            ? exactBs / effectiveTc
            : raw.usd;
    } else if (acc.actualizaTc) {
      // USD accounts with FX valuation enabled: preserve USD (including negative balances);
      // compute Bs = USD * valuation TC when USD (or its revalued Bs) is material.
      // When USD is 0 (e.g., closed USD account with residual accounting Bs like H007 = -0,06 Bs),
      // preserve raw.bsHist to match official backend valuation and double-entry balance.
      exactUsd = raw.usd;
      const revaluedExactBs =
        effectiveTc !== null && effectiveTc > 0 ? raw.usd * effectiveTc : raw.bsHist;
      const hasMaterialUsd =
        Math.abs(raw.usd) >= 0.005 ||
        (effectiveTc !== null && effectiveTc > 0 && Math.abs(revaluedExactBs) >= 0.005);
      exactBs = hasMaterialUsd ? revaluedExactBs : raw.bsHist;

      // Only treat as real unposted FX discrepancy when the account's rounded revalued Bs
      // genuinely diverges from its recorded accounting Bs (>= 0.01 Bs), ignoring sub-cent
      // rounding noise across already-revalued USD accounts.
      if (hasMaterialUsd && Math.abs(round2(exactBs) - round2(raw.bsHist)) >= 0.01) {
        const sign = acc.nature === 'acreedora' ? -1 : 1;
        unpostedFxDiffBs += sign * (exactBs - raw.bsHist);
      }
    } else {
      // USD accounts with automatic FX valuation disabled: keep historical Bs and USD as recorded.
      exactBs = raw.bsHist;
      exactUsd = raw.usd;
    }

    const bsVal = normalizeZero(round2(exactBs));
    const usdVal = normalizeZero(round2(exactUsd));

    if (acc.category === 'activo') {
      exactActivosBs += exactBs;
      exactActivosUsd += exactUsd;
    } else if (acc.category === 'pasivo') {
      exactPasivosBs += exactBs;
      exactPasivosUsd += exactUsd;
    } else if (acc.category === 'patrimonio') {
      exactPatrimonioCuentasBs += exactBs;
      exactPatrimonioCuentasUsd += exactUsd;
    }

    const entry = { bs: bsVal, usd: usdVal };
    evaluatedBalances.set(acc.recordId, entry);
    if (acc.id) evaluatedBalances.set(acc.id, entry);
    if (acc.codigo) evaluatedBalances.set(acc.codigo, entry);
  }

  const allActivoTree = unwrapCategoryContainer(
    buildCategoryAccountTree(
      ds.accounts.filter((a) => a.category === 'activo' && !isHistoricalRoundingAccount(a)),
      evaluatedBalances
    ),
    ['activo', 'activos', 'aktiva']
  );
  const { corriente: activosCorrientes, noCorriente: activosNoCorrientes } = partitionCurrentNonCurrent(
    allActivoTree,
    ds.accountsByKey,
    ['activo corriente', 'activos corrientes', 'umlaufvermogen'],
    ['activo no corriente', 'activos no corrientes', 'anlagevermogen']
  );

  const allPasivoTree = unwrapCategoryContainer(
    buildCategoryAccountTree(
      ds.accounts.filter((a) => a.category === 'pasivo' && !isHistoricalRoundingAccount(a)),
      evaluatedBalances
    ),
    ['pasivo', 'pasivos', 'passiva', 'fremdkapital']
  );
  const { corriente: pasivosCorrientes, noCorriente: pasivosNoCorrientes } = partitionCurrentNonCurrent(
    allPasivoTree,
    ds.accountsByKey,
    ['pasivo corriente', 'pasivos corrientes', 'kurzfristige verbindlichkeiten'],
    ['pasivo no corriente', 'pasivos no corrientes', 'langfristige verbindlichkeiten']
  );

  let exactResultadosBs = 0;
  let exactResultadosUsd = 0;

  const rawResultadosPorGestion = Array.from(annualAccountNets.entries())
    .sort(([a], [b]) => {
      const ra = resolveGestionRank(a, '', ds.gestionRankById) ?? 0;
      const rb = resolveGestionRank(b, '', ds.gestionRankById) ?? 0;
      return ra !== rb ? ra - rb : a.localeCompare(b);
    })
    .map(([gKey, perAcc]) => {
      // Round each account balance before summing annual results — exact 0.00 parity
      // with Estado de Resultados and Gestiones, while keeping unrounded exactRowBs
      // for transparent presentation-rounding reconciliation.
      let ingBsExact = 0;
      let ingUsdExact = 0;
      let gasBsExact = 0;
      let gasUsdExact = 0;
      let ingBsRounded = 0;
      let gasBsRounded = 0;
      for (const item of perAcc.values()) {
        if (item.cat === 'ingreso') {
          ingBsExact += item.bs;
          ingUsdExact += item.usd;
          ingBsRounded += round2(item.bs);
        } else {
          gasBsExact += item.bs;
          gasUsdExact += item.usd;
          gasBsRounded += round2(item.bs);
        }
      }
      const exactRowBs = ingBsExact - gasBsExact;
      const exactHistUsd = ingUsdExact - gasUsdExact;
      const gRowObj = ds.gestionesById.get(gKey);
      const hasCierreMov = gestionesWithCierre.has(gKey);
      const computedMontoBs = normalizeZero(round2(round2(ingBsRounded) - round2(gasBsRounded)));
      const montoBs =
        !hasCierreMov &&
        gRowObj?.cerrada === true &&
        typeof gRowObj.resultadoAnualBs === 'number' &&
        Number.isFinite(gRowObj.resultadoAnualBs)
          ? normalizeZero(round2(gRowObj.resultadoAnualBs))
          : computedMontoBs;
      const histUsd = normalizeZero(round2(exactHistUsd));
      const rowTc = gRowObj?.cerrada ? resolveEffectiveTc(ds, gKey, tcVigenteOverride) : effectiveTc;
      const exactRowUsd =
        Math.abs(exactRowBs) < 0.005
          ? 0
          : rowTc !== null && rowTc > 0
            ? exactRowBs / rowTc
            : exactHistUsd;
      const montoUsd =
        Math.abs(montoBs) < 0.005
          ? 0
          : rowTc !== null && rowTc > 0
            ? normalizeZero(round2(montoBs / rowTc))
            : histUsd;

      exactResultadosBs += exactRowBs;
      exactResultadosUsd += exactRowUsd;

      return {
        gestion: gKey,
        montoBs,
        montoUsd,
        histUsd,
      };
    })
    .filter(
      (item) =>
        !(
          gestionesWithCierre.has(item.gestion) &&
          Math.abs(item.montoBs) <= 0.004 &&
          Math.abs(item.montoUsd) <= 0.004
        )
    )
    .map(({ gestion: gName, montoBs, montoUsd }) => ({
      gestion: gName,
      montoBs,
      montoUsd,
    }));

  const patrimonioUnwrapped = unwrapCategoryContainer(
    buildCategoryAccountTree(
      ds.accounts.filter((a) => a.category === 'patrimonio' && !isHistoricalRoundingAccount(a)),
      evaluatedBalances
    ),
    ['patrimonio', 'patrimonio neto', 'eigenkapital']
  );
  const patrimonio = stripZeroResultsPlaceholder(patrimonioUnwrapped, rawResultadosPorGestion.length > 0);

  const acSum = sumTreeNodes(activosCorrientes);
  const ancSum = sumTreeNodes(activosNoCorrientes);
  const pcSum = sumTreeNodes(pasivosCorrientes);
  const pncSum = sumTreeNodes(pasivosNoCorrientes);
  const patSum = sumTreeNodes(patrimonio);
  const resSumBs = round2(rawResultadosPorGestion.reduce((s, r) => s + (r.montoBs ?? 0), 0));
  const resSumUsd = round2(rawResultadosPorGestion.reduce((s, r) => s + (r.montoUsd ?? 0), 0));

  const totalActivosBs = round2(acSum.bs + ancSum.bs);
  const totalActivosUsd = round2(acSum.usd + ancSum.usd);
  const totalPasivosBs = round2(pcSum.bs + pncSum.bs);
  const totalPasivosUsd = round2(pcSum.usd + pncSum.usd);
  const totalPatrimonioBs = round2(patSum.bs + resSumBs);
  const totalPatrimonioUsd = round2(patSum.usd + resSumUsd);
  const totalPasivosPatrimonioBs = round2(totalPasivosBs + totalPatrimonioBs);
  const totalPasivosPatrimonioUsd = round2(totalPasivosUsd + totalPatrimonioUsd);

  // Pure visible equation difference: Activos - (Pasivos + Patrimonio), never artificially compensated.
  const diferenciaCuadreBs = normalizeZero(round2(totalActivosBs - totalPasivosPatrimonioBs));
  const diferenciaCuadreUsd = normalizeZero(round2(totalActivosUsd - totalPasivosPatrimonioUsd));

  // Internal full-precision accounting balance check (rounded ONLY at the end)
  const diferenciaContableRealBs = normalizeZero(round2(rawLedgerDiffBs + unpostedFxDiffBs));
  const diferenciaContableRealUsd =
    effectiveTc !== null && effectiveTc > 0
      ? normalizeZero(round2((rawLedgerDiffBs + unpostedFxDiffBs) / effectiveTc))
      : normalizeZero(round2(rawLedgerDiffUsd));
  const regularizacionHistoricaBs = normalizeZero(round2(regNetDebeBs));
  const regularizacionHistoricaUsd =
    effectiveTc !== null && effectiveTc > 0 && Math.abs(regNetDebeBs) >= 0.005
      ? normalizeZero(round2(regNetDebeBs / effectiveTc))
      : normalizeZero(round2(regNetDebeUsd));
  // Visible diferenciaCuadre excludes regNetDebeBs while rawLedgerDiffBs includes it,
  // so presentation rounding = diferenciaCuadre - diferenciaContableReal + regularizacionHistorica.
  const redondeoPresentacionBs = normalizeZero(
    round2(diferenciaCuadreBs - diferenciaContableRealBs + regularizacionHistoricaBs)
  );
  const redondeoPresentacionUsd = normalizeZero(
    round2(diferenciaCuadreUsd - diferenciaContableRealUsd + regularizacionHistoricaUsd)
  );
  const redondeoActivosBs = normalizeZero(round2(totalActivosBs - exactActivosBs));
  const redondeoPasivosBs = normalizeZero(round2(totalPasivosBs - exactPasivosBs));
  const redondeoPatrimonioBs = normalizeZero(round2(patSum.bs - exactPatrimonioCuentasBs));
  const redondeoResultadosBs = normalizeZero(round2(resSumBs - exactResultadosBs));

  const localBalance: BalanceSheetData = {
    activosCorrientes,
    activosNoCorrientes,
    pasivosCorrientes,
    pasivosNoCorrientes,
    patrimonio,
    resultadosPorGestion: rawResultadosPorGestion,
    totalActivosBs,
    totalActivosUsd,
    totalPasivosBs,
    totalPasivosUsd,
    totalPatrimonioBs,
    totalPatrimonioUsd,
    totalPasivosPatrimonioBs,
    totalPasivosPatrimonioUsd,
    diferenciaCuadreBs,
    diferenciaCuadreUsd,
    diferenciaContableRealBs,
    diferenciaContableRealUsd,
    redondeoPresentacionBs,
    redondeoPresentacionUsd,
    redondeoActivosBs,
    redondeoPasivosBs,
    redondeoPatrimonioBs,
    redondeoResultadosBs,
    regularizacionHistoricaBs,
    regularizacionHistoricaUsd,
    tcUtilizado: effectiveTc,
  };

  return localBalance;
}

export async function computeBalanceGeneralLocal(
  gestion: string,
  tcVigenteOverride?: number | null
): Promise<ResolvedReportResult<BalanceSheetData>> {
  const allMode = !gestion || isAllGestiones(gestion);
  const official = allMode ? null : await readCachedReportLocal<BalanceSheetData>('balance', gestion);
  const ds = await loadAccountingDatasetLocal();

  if (!ds.isV2) {
    return {
      data: official,
      validation: official ? 'official_fallback' : 'pending_validation',
      hasOfficialReference: Boolean(official),
    };
  }

  const localBalance = computeBalanceSheetFromDataset(ds, gestion, tcVigenteOverride);
  const regularizacionHistoricaBs = localBalance.regularizacionHistoricaBs ?? 0;
  const totalPatrimonioBs = localBalance.totalPatrimonioBs ?? 0;
  const totalPatrimonioUsd = localBalance.totalPatrimonioUsd ?? 0;
  const regularizacionHistoricaUsd = localBalance.regularizacionHistoricaUsd ?? 0;

  if (official) {
    const exactMatch =
      approxEqual(localBalance.totalActivosBs, official.totalActivosBs) &&
      approxEqual(localBalance.totalActivosUsd, official.totalActivosUsd) &&
      approxEqual(localBalance.totalPasivosBs, official.totalPasivosBs) &&
      approxEqual(localBalance.totalPasivosUsd, official.totalPasivosUsd) &&
      approxEqual(localBalance.totalPatrimonioBs, official.totalPatrimonioBs) &&
      approxEqual(localBalance.totalPatrimonioUsd, official.totalPatrimonioUsd);

    const hasHistoricalReg = Math.abs(regularizacionHistoricaBs) >= 0.005;
    const officialNotYetSeparated =
      hasHistoricalReg &&
      (official.regularizacionHistoricaBs === undefined ||
        official.regularizacionHistoricaBs === null);
    const reconciledMatch =
      officialNotYetSeparated &&
      approxEqual(localBalance.totalActivosBs, official.totalActivosBs) &&
      approxEqual(localBalance.totalActivosUsd, official.totalActivosUsd) &&
      approxEqual(localBalance.totalPasivosBs, official.totalPasivosBs) &&
      approxEqual(localBalance.totalPasivosUsd, official.totalPasivosUsd) &&
      approxEqual(
        round2(totalPatrimonioBs - regularizacionHistoricaBs),
        official.totalPatrimonioBs
      ) &&
      approxEqual(
        round2(totalPatrimonioUsd - regularizacionHistoricaUsd),
        official.totalPatrimonioUsd
      );

    return {
      data: localBalance,
      validation: exactMatch || reconciledMatch ? 'verified' : 'pending_validation',
      hasOfficialReference: true,
    };
  }

  return {
    data: localBalance,
    validation: 'verified',
    hasOfficialReference: false,
  };
}

// ============================================================================
// 5. BALANCE DE COMPROBACIÓN (Local calculation + official parity check)
// ============================================================================

export async function computeBalanceComprobacionLocal(
  gestion: string
): Promise<ResolvedReportResult<TrialBalanceData>> {
  const allMode = !gestion || isAllGestiones(gestion);
  const official = allMode
    ? null
    : await readCachedReportLocal<TrialBalanceData>('comprobacion', gestion);
  const ds = await loadAccountingDatasetLocal();

  if (!ds.isV2) {
    return {
      data: official,
      validation: official ? 'official_fallback' : 'pending_validation',
      hasOfficialReference: Boolean(official),
    };
  }

  const accTotals = new Map<
    string,
    { acc: NormalizedAccount; debeBs: number; haberBs: number; debeUsd: number; haberUsd: number }
  >();

  for (const m of ds.movements) {
    if (!allMode && !matchesGestion(m.gestion, m.fecha, gestion, ds.gestionesById)) continue;
    if (allMode && isRedundantApertura(m, ds)) continue;
    const acc = m.cuenta;
    if (!acc) continue;
    const key = acc.recordId || acc.codigo;
    const cur = accTotals.get(key) || { acc, debeBs: 0, haberBs: 0, debeUsd: 0, haberUsd: 0 };
    cur.debeBs += m.debeBs;
    cur.haberBs += m.haberBs;
    cur.debeUsd += m.debeUsd;
    cur.haberUsd += m.haberUsd;
    accTotals.set(key, cur);
  }

  const filas: TrialBalanceRow[] = Array.from(accTotals.values())
    .sort((a, b) => a.acc.codigo.localeCompare(b.acc.codigo, undefined, { numeric: true }))
    .map(({ acc, debeBs, haberBs, debeUsd, haberUsd }) => {
      const rDebeBs = round2(debeBs);
      const rHaberBs = round2(haberBs);
      const rDebeUsd = round2(debeUsd);
      const rHaberUsd = round2(haberUsd);
      const netBs = round2(rDebeBs - rHaberBs);
      const netUsd = round2(rDebeUsd - rHaberUsd);
      const cleanNombre = stripAccountCodePrefix(acc.nombre, acc.codigo, acc.recordId) || acc.nombre;
      const cleanEs = acc.nombreEs
        ? stripAccountCodePrefix(acc.nombreEs, acc.codigo, acc.recordId) || acc.nombreEs
        : undefined;
      const cleanDe = acc.nombreDe
        ? stripAccountCodePrefix(acc.nombreDe, acc.codigo, acc.recordId) || acc.nombreDe
        : undefined;
      return {
        cuentaId: acc.recordId,
        codigo: acc.codigo,
        nombre: cleanNombre,
        nombreEs: cleanEs,
        nombreDe: cleanDe,
        tipo: acc.tipo,
        moneda: acc.moneda,
        debeBs: rDebeBs,
        haberBs: rHaberBs,
        saldoDeudorBs: netBs > 0 ? netBs : 0,
        saldoAcreedorBs: netBs < 0 ? Math.abs(netBs) : 0,
        debeUsd: rDebeUsd,
        haberUsd: rHaberUsd,
        saldoDeudorUsd: netUsd > 0 ? netUsd : 0,
        saldoAcreedorUsd: netUsd < 0 ? Math.abs(netUsd) : 0,
      };
    });

  const localData: TrialBalanceData = {
    filas,
    totalDebeBs: round2(filas.reduce((s, r) => s + r.debeBs, 0)),
    totalHaberBs: round2(filas.reduce((s, r) => s + r.haberBs, 0)),
    totalSaldoDeudorBs: round2(filas.reduce((s, r) => s + r.saldoDeudorBs, 0)),
    totalSaldoAcreedorBs: round2(filas.reduce((s, r) => s + r.saldoAcreedorBs, 0)),
    totalDebeUsd: round2(filas.reduce((s, r) => s + r.debeUsd, 0)),
    totalHaberUsd: round2(filas.reduce((s, r) => s + r.haberUsd, 0)),
    totalSaldoDeudorUsd: round2(filas.reduce((s, r) => s + r.saldoDeudorUsd, 0)),
    totalSaldoAcreedorUsd: round2(filas.reduce((s, r) => s + r.saldoAcreedorUsd, 0)),
  };

  if (official) {
    const exactMatch =
      approxEqual(localData.totalDebeBs, official.totalDebeBs) &&
      approxEqual(localData.totalHaberBs, official.totalHaberBs) &&
      approxEqual(localData.totalDebeUsd, official.totalDebeUsd) &&
      approxEqual(localData.totalHaberUsd, official.totalHaberUsd);

    return {
      data: localData,
      validation: exactMatch ? 'verified' : 'pending_validation',
      hasOfficialReference: true,
    };
  }

  return {
    data: localData,
    validation: 'verified',
    hasOfficialReference: false,
  };
}

// ============================================================================
// 6. RESULTADOS MENSUALES (Local calculation + official parity check)
// ============================================================================

export async function computeResultadosMensualesLocal(
  gestion: string
): Promise<ResolvedReportResult<MonthlyResultsData>> {
  const allMode = !gestion || isAllGestiones(gestion);
  const official = allMode
    ? null
    : await readCachedReportLocal<MonthlyResultsData>('mensuales', gestion);
  const ds = await loadAccountingDatasetLocal();

  if (!ds.isV2) {
    return {
      data: official,
      validation: official ? 'official_fallback' : 'pending_validation',
      hasOfficialReference: Boolean(official),
    };
  }

  const byMonth = new Map<
    string,
    { ingresosBs: number; gastosBs: number; ingresosUsd: number; gastosUsd: number }
  >();
  let regNetDebeBs = 0;
  let regNetDebeUsd = 0;

  for (const m of ds.movements) {
    if (!allMode && !matchesGestion(m.gestion, m.fecha, gestion, ds.gestionesById)) continue;
    if (m.esCierre) continue;
    if (isHistoricalRoundingMovement(m)) {
      regNetDebeBs += m.debeBs - m.haberBs;
      regNetDebeUsd += m.debeUsd - m.haberUsd;
      continue;
    }
    const acc = m.cuenta;
    if (!acc || (acc.category !== 'ingreso' && acc.category !== 'gasto')) continue;
    const mes = m.fecha && m.fecha.length >= 7 ? m.fecha.slice(0, 7) : 'Sin fecha';
    const cur = byMonth.get(mes) || { ingresosBs: 0, gastosBs: 0, ingresosUsd: 0, gastosUsd: 0 };
    if (acc.category === 'ingreso') {
      cur.ingresosBs += m.haberBs - m.debeBs;
      cur.ingresosUsd += m.haberUsd - m.debeUsd;
    } else {
      cur.gastosBs += m.debeBs - m.haberBs;
      cur.gastosUsd += m.debeUsd - m.haberUsd;
    }
    byMonth.set(mes, cur);
  }

  const meses: MonthlyResultRow[] = Array.from(byMonth.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([mes, v]) => {
      const ingBs = round2(v.ingresosBs);
      const gasBs = round2(v.gastosBs);
      const ingUsd = round2(v.ingresosUsd);
      const gasUsd = round2(v.gastosUsd);
      return {
        mes,
        ingresosBs: ingBs,
        gastosBs: gasBs,
        resultadoBs: round2(ingBs - gasBs),
        ingresosUsd: ingUsd,
        gastosUsd: gasUsd,
        resultadoUsd: round2(ingUsd - gasUsd),
      };
    });

  const hasHistoricalReg = Math.abs(regNetDebeBs) >= 0.005 || Math.abs(regNetDebeUsd) >= 0.005;

  const localData: MonthlyResultsData = {
    meses,
    totalIngresosBs: round2(meses.reduce((s, r) => s + r.ingresosBs, 0)),
    totalGastosBs: round2(meses.reduce((s, r) => s + r.gastosBs, 0)),
    totalResultadoBs: round2(meses.reduce((s, r) => s + r.resultadoBs, 0)),
    totalIngresosUsd: round2(meses.reduce((s, r) => s + r.ingresosUsd, 0)),
    totalGastosUsd: round2(meses.reduce((s, r) => s + r.gastosUsd, 0)),
    totalResultadoUsd: round2(meses.reduce((s, r) => s + r.resultadoUsd, 0)),
    regularizacionHistoricaBs: hasHistoricalReg ? normalizeZero(round2(-regNetDebeBs)) : 0,
    regularizacionHistoricaUsd: hasHistoricalReg ? normalizeZero(round2(-regNetDebeUsd)) : 0,
  };

  if (official) {
    const exactMatch =
      approxEqual(localData.totalIngresosBs, official.totalIngresosBs) &&
      approxEqual(localData.totalGastosBs, official.totalGastosBs) &&
      approxEqual(localData.totalResultadoBs, official.totalResultadoBs);

    const reconciledMatch =
      Math.abs(regNetDebeBs) >= 0.005 &&
      approxEqual(localData.totalIngresosBs, official.totalIngresosBs) &&
      approxEqual(round2(localData.totalGastosBs + regNetDebeBs), official.totalGastosBs) &&
      approxEqual(round2(localData.totalResultadoBs - regNetDebeBs), official.totalResultadoBs);

    return {
      data: localData,
      validation: exactMatch || reconciledMatch ? 'verified' : 'pending_validation',
      hasOfficialReference: true,
    };
  }

  return {
    data: localData,
    validation: 'verified',
    hasOfficialReference: false,
  };
}

// ============================================================================
// 7. RESUMEN DE INICIO (Validated against official reports)
// ============================================================================

export async function computeResumenInicioLocal(
  gestion: string
): Promise<ResolvedReportResult<PeriodSummaryData>> {
  const cachedResumen = await readCachedReportLocal<PeriodSummaryData>('resumen', gestion);
  const [resReport, balReport] = await Promise.all([
    computeEstadoResultadosLocal(gestion),
    computeBalanceGeneralLocal(gestion),
  ]);

  if (resReport.data || balReport.data) {
    const combined: PeriodSummaryData = {
      ingresosBs: resReport.data?.totalIngresosBs ?? cachedResumen?.ingresosBs ?? null,
      ingresosUsd: resReport.data?.totalIngresosUsd ?? cachedResumen?.ingresosUsd ?? null,
      gastosBs: resReport.data?.totalGastosBs ?? cachedResumen?.gastosBs ?? null,
      gastosUsd: resReport.data?.totalGastosUsd ?? cachedResumen?.gastosUsd ?? null,
      resultadoBs: resReport.data?.resultadoBs ?? cachedResumen?.resultadoBs ?? null,
      resultadoUsd: resReport.data?.resultadoUsd ?? cachedResumen?.resultadoUsd ?? null,
      patrimonioNetoBs: balReport.data?.totalPatrimonioBs ?? cachedResumen?.patrimonioNetoBs ?? null,
      patrimonioNetoUsd: balReport.data?.totalPatrimonioUsd ?? cachedResumen?.patrimonioNetoUsd ?? null,
    };
    const bothVerified = resReport.validation === 'verified' && balReport.validation === 'verified';
    return {
      data: combined,
      validation: bothVerified ? 'verified' : 'official_fallback',
      hasOfficialReference: resReport.hasOfficialReference || balReport.hasOfficialReference,
    };
  }

  return {
    data: cachedResumen,
    validation: cachedResumen ? 'official_fallback' : 'pending_validation',
    hasOfficialReference: Boolean(cachedResumen),
  };
}

// ============================================================================
// 8. MÓDULO 10% A IGLESIA (Local records + official summary & obligations)
// ============================================================================

export interface ChurchViewData {
  summary: ChurchSummaryData | null;
  obligations: ChurchObligationItem[];
  records: ChurchRecordItem[];
  priorPaymentsBs: number;
  priorPaymentsUsd: number;
  transferredToLiabilityBs: number;
  transferredToLiabilityUsd: number;
  saldoHistoricoBs: number | null;
  saldoHistoricoUsd: number | null;
  pendienteGestionBs: number | null;
  pendienteGestionUsd: number | null;
  saldoFavorGestionBs: number | null;
  saldoFavorGestionUsd: number | null;
  totalPendienteBs: number | null;
  totalPendienteUsd: number | null;
  selectedGestionPendingBs?: number | null;
  selectedGestionPendingUsd?: number | null;
  historicalCutoffYear?: number;
  valuationTcUsed?: number | null;
  valuationTcSource?: 'cierre' | 'vigente';
  currentTcUsed?: number | null;
  isAllGestionesMode?: boolean;
  consolidatedRows?: ChurchConsolidatedRow[];
  effectiveSummaryGestion: string;
  activeGestionId: string;
  currentOperationalGestionId?: string;
  isHistoricalGestion: boolean;
  validation: ReportValidationState;
  lastVerifiedAt?: string | null;
}

export function findIglesiaExpenseAccount(
  accounts: AccountItem[],
  config?: Record<string, unknown> | null
): AccountItem | null {
  const activeImputable = accounts.filter(
    (a) => a.activo !== false && a.esGrupo !== true && a.permiteMovimientos !== false && a.imputable !== false
  );
  if (activeImputable.length === 0) return null;

  if (config && typeof config === 'object') {
    const cfgKeys = [
      'ID_Cuenta_Iglesia',
      'idCuentaIglesia',
      'cuentaIglesiaId',
      'cuentaGastoIglesia',
      'ID_Cuenta_Iglesia_Gasto',
      'idCuentaIglesiaGasto',
      'cuentaDiezmo',
      'ID_Cuenta_Diezmo',
      'cuentaIglesia',
    ];
    for (const k of cfgKeys) {
      const val = config[k];
      if (typeof val === 'string' && val.trim()) {
        const needle = val.trim().toLowerCase();
        const exact = activeImputable.find(
          (a) => a.id.toLowerCase() === needle || a.codigo.toLowerCase() === needle
        );
        if (exact) return exact;
      }
    }
  }

  const isExpense = (a: AccountItem): boolean => {
    const tipo = (a.tipo || '').toUpperCase();
    if (tipo.includes('GASTO') || tipo.includes('EGRESO')) return true;
    const c = (a.codigo || '').trim()[0];
    return c === '5' || c === '6';
  };

  const expenseCandidates = activeImputable.filter((a) => {
    if (!isExpense(a)) return false;
    const text = `${a.nombreEs || ''} ${a.nombre || ''} ${a.nombreDe || ''}`.toLowerCase();
    return !text.includes('por pagar') && !text.includes('pasivo');
  });

  const exactChurch10 = expenseCandidates.find((a) => {
    const text = `${a.nombreEs || ''} ${a.nombre || ''} ${a.nombreDe || ''}`.toLowerCase();
    const hasChurchWord =
      text.includes('iglesia') || text.includes('kirche') || text.includes('diezmo') || text.includes('zehnt');
    const has10 = text.includes('10%') || text.includes('10 %') || text.includes('diezmo') || text.includes('zehnt');
    return hasChurchWord && has10;
  });
  if (exactChurch10) return exactChurch10;

  return (
    expenseCandidates.find((a) => {
      const text = `${a.nombreEs || ''} ${a.nombre || ''} ${a.nombreDe || ''}`.toLowerCase();
      return (
        text.includes('iglesia') ||
        text.includes('kirche') ||
        text.includes('diezmo') ||
        text.includes('zehnt')
      );
    }) || null
  );
}

export function resolveUsdWithTc(
  bs: number | null | undefined,
  usd: number | null | undefined,
  tc: number | null
): number | null {
  if (bs === null || bs === undefined) return usd ?? null;
  if (Math.abs(bs) < 0.005) return 0;
  if (typeof tc === 'number' && Number.isFinite(tc) && tc > 0) {
    return round2(bs / tc);
  }
  return usd !== null && usd !== undefined && Number.isFinite(usd) ? round2(usd) : null;
}

function resolveCardUsdByTc(
  bs: number | null | undefined,
  fallbackUsd: number | null | undefined,
  tc: number | null
): number | null {
  return resolveUsdWithTc(bs, fallbackUsd, tc);
}

function extractConsolidatedCutoffYear(obligations: ChurchObligationItem[]): number | null {
  const hist = obligations.find((o) => {
    const key = String(o.gestionId || o.id || '').toUpperCase();
    return key === 'IGLESIA_HISTORICA' || (o.anio === null && o.esHistorica);
  });
  if (!hist) return null;
  const labelText = `${hist.nombre || ''} ${hist.concepto || ''} ${hist.periodo || ''}`;
  const match = labelText.match(/hasta\s+(20\d{2}|19\d{2})/i) || labelText.match(/(20\d{2}|19\d{2})/);
  return match ? Number(match[1]) : 2025;
}

function isActiveChurchRecord(rec: ChurchRecordItem): boolean {
  const st = String(rec.estado ?? '').trim().toUpperCase();
  if (!st) return true;
  return (
    st !== 'ANULADO' &&
    st !== 'ANULADA' &&
    st !== 'ELIMINADO' &&
    st !== 'ELIMINADA' &&
    st !== 'REVERTIDO' &&
    st !== 'REVERTIDA' &&
    st !== 'INACTIVO' &&
    st !== 'INACTIVA'
  );
}

function deduplicateActiveChurchRecords(records: ChurchRecordItem[]): ChurchRecordItem[] {
  const seen = new Set<string>();
  const out: ChurchRecordItem[] = [];
  for (const rec of records) {
    if (!isActiveChurchRecord(rec)) continue;
    const key = String(rec.id || '').trim();
    if (key) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    out.push(rec);
  }
  return out;
}

export function extractChurchPercentage(config?: Record<string, unknown> | null): number {
  if (config && typeof config === 'object') {
    const raw = pickNumCI(
      config,
      'Porcentaje_Iglesia',
      'porcentajeIglesia',
      'porcentaje_iglesia',
      'Iglesia_Porcentaje',
      'iglesiaPorcentaje',
      'Diezmo_Porcentaje',
      'diezmoPorcentaje'
    );
    if (raw !== null && raw > 0) {
      return raw > 1 ? raw / 100 : raw;
    }
  }
  return 0.1;
}

export const HISTORICAL_IGLESIA_ROUNDING_TOLERANCE_BS = 0.1;

export function extractAutoFxIncomeAccountId(config?: Record<string, unknown> | null): string | null {
  if (!config || typeof config !== 'object') return null;

  const targetKeys = new Set([
    'cuenta_dif_cambio_ingreso',
    'cuentadifcambioingreso',
    'id_cuenta_dif_cambio_ingreso',
    'idcuentadifcambioingreso',
  ]);

  // Direct key/value object form (standard sync.manifest / Configuracion map)
  for (const [k, v] of Object.entries(config)) {
    if (targetKeys.has(k.trim().toLowerCase())) {
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    }
  }

  // Optional array-of-rows form ([{ Clave, Valor }])
  const rowsCandidate = (config as Record<string, unknown>).rows ?? (config as Record<string, unknown>).items;
  if (Array.isArray(rowsCandidate)) {
    for (const row of rowsCandidate) {
      if (!row || typeof row !== 'object') continue;
      const r = row as Record<string, unknown>;
      const k = String(r.Clave ?? r.clave ?? r.key ?? '').trim().toLowerCase();
      if (targetKeys.has(k)) {
        const val = r.Valor ?? r.valor ?? r.value;
        if (typeof val === 'string' && val.trim()) return val.trim();
        if (typeof val === 'number' && Number.isFinite(val)) return String(val);
      }
    }
  }

  return null;
}

/**
 * Matches ONLY the automatic FX gain account configured via CUENTA_DIF_CAMBIO_INGRESO.
 * NEVER excludes accounts by name matching — manual FX income accounts with Sujeto_Iglesia=true
 * (such as "Ingreso Diferencia de Cambio") MUST be included in the 10 % Church base.
 */
export function isConfiguredAutoFxIncomeAccount(
  acc: Pick<AccountItem, 'id' | 'codigo'> & { recordId?: string },
  autoFxAccountId: string | null
): boolean {
  if (!autoFxAccountId) return false;
  const needle = autoFxAccountId.trim().toLowerCase();
  if (!needle) return false;
  const candidates = [acc.recordId, acc.id, acc.codigo];
  return candidates.some((c) => typeof c === 'string' && c.trim().toLowerCase() === needle);
}

export function summarizeLocalChurchRecords(records: ChurchRecordItem[]) {
  const activeRecords = deduplicateActiveChurchRecords(records);
  let priorPaymentsBs = 0;
  let priorPaymentsUsd = 0;
  let transferredBs = 0;
  let transferredUsd = 0;
  let aportesBs = 0;
  let aportesUsd = 0;
  let descuentosBs = 0;
  let descuentosUsd = 0;
  let ingresosRecBs = 0;
  let ingresosRecUsd = 0;
  let ajustesAnterioresBs = 0;
  let ajustesAnterioresUsd = 0;
  let reconocidoHistoricoBs = 0;
  let reconocidoHistoricoUsd = 0;

  for (const rec of activeRecords) {
    const bs = rec.montoBs ?? 0;
    const usd = rec.montoUsd ?? 0;
    if (rec.categoria === 'pago_anterior') {
      priorPaymentsBs += bs;
      priorPaymentsUsd += usd;
    } else if (rec.categoria === 'transferencia_pasivo') {
      transferredBs += bs;
      transferredUsd += usd;
    } else if (rec.categoria === 'ajuste_anterior') {
      ajustesAnterioresBs += bs;
      ajustesAnterioresUsd += usd;
    } else if (rec.categoria === 'reconocimiento_historico') {
      reconocidoHistoricoBs += bs;
      reconocidoHistoricoUsd += usd;
    } else if (rec.categoria === 'aporte') {
      aportesBs += bs;
      aportesUsd += usd;
    } else if (rec.categoria === 'descuento_base') {
      descuentosBs += rec.baseBs ?? bs;
      descuentosUsd += rec.baseUsd ?? usd;
    } else if (rec.categoria === 'ingreso_sujeto') {
      ingresosRecBs += rec.baseBs ?? bs;
      ingresosRecUsd += rec.baseUsd ?? usd;
    }
  }

  return {
    priorPaymentsBs,
    priorPaymentsUsd,
    transferredBs,
    transferredUsd,
    ajustesAnterioresBs,
    ajustesAnterioresUsd,
    reconocidoHistoricoBs,
    reconocidoHistoricoUsd,
    aportesBs,
    aportesUsd,
    descuentosBs,
    descuentosUsd,
    ingresosRecBs,
    ingresosRecUsd,
  };
}

function recordMatchesTargetGestion(
  rec: ChurchRecordItem,
  targetGestion: string,
  gestionesById: Map<string, GestionItem>
): boolean {
  const destGestion = rec.gestionRegistro || rec.gestion || '';
  if (!destGestion && !rec.fecha) return false;
  return matchesGestion(destGestion, rec.fecha || '', targetGestion, gestionesById);
}

export function computeLocalModernChurchSummary(
  ds: AccountingDataset,
  targetGestion: string,
  targetYear: number | null,
  targetRecords: ChurchRecordItem[],
  configData: Record<string, unknown> | null,
  effectiveTc: number | null,
  options?: { isHistorical?: boolean; recognizedOverrideBs?: number | null }
): { summary: ChurchSummaryData; movAportesBs: number; localAportesBs: number } {
  const recTotals = summarizeLocalChurchRecords(targetRecords);
  const iglesiaExpenseAcc = findIglesiaExpenseAccount(ds.accounts, configData);
  const autoFxIncomeAccountId = extractAutoFxIncomeAccountId(configData);
  const churchPct = extractChurchPercentage(configData);
  const isHistorical = Boolean(options?.isHistorical);

  // Preserve original movement precision and round at summary level (matching backend Iglesia.gs)
  let movIngresosRawBs = 0;
  let movIngresosRawUsd = 0;
  let movDescuentosRawBs = 0;
  let movDescuentosRawUsd = 0;
  let movAportesBs = 0;

  for (const m of ds.movements) {
    // Exclude closing, opening, automatic FX adjustment, and historical rounding movements
    if (m.esCierre || m.esApertura || m.esAjusteTc || isHistoricalRoundingMovement(m)) continue;
    if (!matchesGestion(m.gestion, m.fecha, targetGestion, ds.gestionesById)) continue;
    const acc = m.cuenta;
    if (!acc) continue;

    // Use each account's individual Sujeto_Iglesia flag; exclude ONLY the automatic FX gain
    // account configured in CUENTA_DIF_CAMBIO_INGRESO (never exclude by account name).
    if (
      acc.sujetoIglesia &&
      acc.category === 'ingreso' &&
      !isConfiguredAutoFxIncomeAccount(acc, autoFxIncomeAccountId)
    ) {
      movIngresosRawBs += m.haberBs - m.debeBs;
      movIngresosRawUsd += m.haberUsd - m.debeUsd;
    }

    if (acc.descontarBaseIglesia === true) {
      if (acc.category === 'gasto' || acc.nature === 'deudora') {
        movDescuentosRawBs += m.debeBs - m.haberBs;
        movDescuentosRawUsd += m.debeUsd - m.haberUsd;
      } else {
        movDescuentosRawBs += m.haberBs - m.debeBs;
        movDescuentosRawUsd += m.haberUsd - m.debeUsd;
      }
    }

    if (
      iglesiaExpenseAcc &&
      (acc.recordId === iglesiaExpenseAcc.id || acc.codigo === iglesiaExpenseAcc.codigo)
    ) {
      movAportesBs += m.debeBs - m.haberBs;
    }
  }

  const movIngresosBs = round2(movIngresosRawBs);
  const movIngresosUsd = round2(movIngresosRawUsd);
  const movDescuentosBs = round2(movDescuentosRawBs);
  const movDescuentosUsd = round2(movDescuentosRawUsd);

  const ingBs = round2(Math.abs(movIngresosBs) >= 0.005 ? movIngresosBs : recTotals.ingresosRecBs);
  const ingUsd = resolveUsdWithTc(
    ingBs,
    Math.abs(movIngresosUsd) >= 0.005 ? movIngresosUsd : recTotals.ingresosRecUsd,
    effectiveTc
  );
  const descBs = round2(Math.abs(movDescuentosBs) >= 0.005 ? movDescuentosBs : recTotals.descuentosBs);
  const descUsd = resolveUsdWithTc(
    descBs,
    Math.abs(movDescuentosUsd) >= 0.005 ? movDescuentosUsd : recTotals.descuentosUsd,
    effectiveTc
  );
  const baseBs = round2(Math.max(0, ingBs - descBs));
  const baseUsd = resolveUsdWithTc(
    baseBs,
    ingUsd !== null ? round2(Math.max(0, ingUsd - (descUsd ?? 0))) : null,
    effectiveTc
  );
  const deboBs = round2(baseBs * churchPct);
  const deboUsd = resolveUsdWithTc(
    deboBs,
    baseUsd !== null ? round2(baseUsd * churchPct) : null,
    effectiveTc
  );
  const ajusteBs = normalizeZero(round2(recTotals.ajustesAnterioresBs));
  const ajusteUsd = resolveUsdWithTc(ajusteBs, recTotals.ajustesAnterioresUsd, effectiveTc);

  // Never conflate historical accounting recognitions with real cash delivered (Entregado).
  // In historical years, expense-account entries represent accounting recognition (pasivo histórico),
  // NOT cash paid; real cash payments come exclusively from explicit aporte records.
  const localRecHistBs =
    Math.abs(recTotals.reconocidoHistoricoBs) >= 0.005
      ? recTotals.reconocidoHistoricoBs
      : isHistorical &&
          typeof options?.recognizedOverrideBs === 'number' &&
          Number.isFinite(options.recognizedOverrideBs)
        ? options.recognizedOverrideBs
        : isHistorical && movAportesBs > 0.004
          ? movAportesBs
          : 0;
  const reconocidoHistBs = normalizeZero(round2(localRecHistBs));
  const reconocidoHistUsd = resolveUsdWithTc(
    reconocidoHistBs,
    Math.abs(recTotals.reconocidoHistoricoUsd) >= 0.005 ? recTotals.reconocidoHistoricoUsd : null,
    effectiveTc
  );
  const entBs = isHistorical
    ? round2(recTotals.aportesBs)
    : round2(Math.abs(recTotals.aportesBs) >= 0.005 ? recTotals.aportesBs : movAportesBs);
  const entUsd = resolveUsdWithTc(entBs, recTotals.aportesUsd, effectiveTc);
  const transBs = round2(recTotals.transferredBs);
  const transUsd = resolveUsdWithTc(transBs, recTotals.transferredUsd, effectiveTc);

  const hasHistoricalRec = isHistorical && Math.abs(reconocidoHistBs) >= 0.005;
  const difRedondeoBs = hasHistoricalRec
    ? normalizeZero(round2(deboBs - reconocidoHistBs))
    : 0;
  const difRedondeoUsd = resolveUsdWithTc(difRedondeoBs, null, effectiveTc);

  // Respect backend's exact historical rounding tolerance of up to 0,10 Bs (<= 0.10).
  // Never generate false "saldo a favor" on historical years due to accounting recognitions
  // or tiny rounding differences.
  let saldoFirmadoBs: number;
  if (isHistorical) {
    if (
      hasHistoricalRec &&
      Math.abs(deboBs - reconocidoHistBs) <= HISTORICAL_IGLESIA_ROUNDING_TOLERANCE_BS + 1e-9
    ) {
      saldoFirmadoBs = normalizeZero(round2(ajusteBs - entBs - transBs));
    } else if (hasHistoricalRec) {
      const rawSigned = normalizeZero(
        round2(deboBs + ajusteBs - reconocidoHistBs - entBs - transBs)
      );
      saldoFirmadoBs = rawSigned < -0.004 && entBs < 0.005 ? 0 : rawSigned;
    } else {
      saldoFirmadoBs = normalizeZero(round2(deboBs + ajusteBs - entBs - transBs));
    }
  } else {
    saldoFirmadoBs = normalizeZero(round2(deboBs + ajusteBs - entBs - transBs));
  }

  const saldoFirmadoUsd = resolveUsdWithTc(saldoFirmadoBs, null, effectiveTc);
  const quedaBs = round2(Math.max(0, saldoFirmadoBs));
  const quedaUsd = resolveUsdWithTc(quedaBs, null, effectiveTc);
  const saldoFavorBs = saldoFirmadoBs < -0.004 ? round2(Math.abs(saldoFirmadoBs)) : 0;
  const saldoFavorUsd = resolveUsdWithTc(saldoFavorBs, null, effectiveTc);

  return {
    movAportesBs,
    localAportesBs: recTotals.aportesBs,
    summary: {
      gestion: targetGestion,
      anio: targetYear,
      esHistorica: isHistorical,
      ingresosSujetosBs: ingBs,
      ingresosSujetosUsd: ingUsd,
      descuentosBaseBs: descBs,
      descuentosBaseUsd: descUsd,
      baseCalculoBs: baseBs,
      baseCalculoUsd: baseUsd,
      deboEntregarBs: deboBs,
      deboEntregarUsd: deboUsd,
      diezmoCalculadoBs: deboBs,
      diezmoCalculadoUsd: deboUsd,
      calculadoHistoricoBs: isHistorical ? deboBs : null,
      calculadoHistoricoUsd: isHistorical ? deboUsd : null,
      reconocidoHistoricoBs: isHistorical || Math.abs(reconocidoHistBs) >= 0.005 ? reconocidoHistBs : 0,
      reconocidoHistoricoUsd:
        isHistorical || Math.abs(reconocidoHistBs) >= 0.005 ? reconocidoHistUsd : 0,
      diferenciaRedondeoBs: hasHistoricalRec ? difRedondeoBs : null,
      diferenciaRedondeoUsd: hasHistoricalRec ? difRedondeoUsd : null,
      ajusteGestionesAnterioresBs: ajusteBs,
      ajusteGestionesAnterioresUsd: ajusteUsd,
      entregadoBs: entBs,
      entregadoUsd: entUsd,
      aportadoBs: entBs,
      aportadoUsd: entUsd,
      transferidoPasivoBs: transBs,
      transferidoPasivoUsd: transUsd,
      saldoFirmadoBs,
      saldoFirmadoUsd,
      saldoFavorBs,
      saldoFavorUsd,
      quedaPorEntregarBs: quedaBs,
      quedaPorEntregarUsd: quedaUsd,
      pendienteBs: quedaBs,
      pendienteUsd: quedaUsd,
      pagadoEfectivoBs: entBs,
      pagadoEfectivoUsd: entUsd,
      pagosAnterioresBs: round2(recTotals.priorPaymentsBs),
      pagosAnterioresUsd: resolveUsdWithTc(
        recTotals.priorPaymentsBs,
        recTotals.priorPaymentsUsd,
        effectiveTc
      ),
    },
  };
}

function mergeOfficialWithLocalChurchSummary(
  official: ChurchSummaryData | null,
  local: ChurchSummaryData | null,
  targetRecTotals: ReturnType<typeof summarizeLocalChurchRecords>,
  valuationTc: number | null
): ChurchSummaryData | null {
  const base = official ?? local;
  if (!base) return null;

  const ingBs = base.ingresosSujetosBs ?? local?.ingresosSujetosBs ?? null;
  const descBs = base.descuentosBaseBs ?? local?.descuentosBaseBs ?? 0;
  const baseCalcBs =
    base.baseCalculoBs ??
    local?.baseCalculoBs ??
    (ingBs !== null ? round2(Math.max(0, ingBs - descBs)) : null);
  const deboBs =
    base.deboEntregarBs ??
    base.diezmoCalculadoBs ??
    base.calculadoHistoricoBs ??
    local?.deboEntregarBs ??
    null;
  const recHistBs =
    base.reconocidoHistoricoBs !== undefined && base.reconocidoHistoricoBs !== null
      ? base.reconocidoHistoricoBs
      : (local?.reconocidoHistoricoBs ?? null);
  const difRedBs =
    base.diferenciaRedondeoBs !== undefined && base.diferenciaRedondeoBs !== null
      ? base.diferenciaRedondeoBs
      : local?.diferenciaRedondeoBs ??
        (deboBs !== null && recHistBs !== null && Math.abs(recHistBs) >= 0.005
          ? normalizeZero(round2(deboBs - recHistBs))
          : null);
  const ajusteBs =
    base.ajusteGestionesAnterioresBs !== undefined && base.ajusteGestionesAnterioresBs !== null
      ? normalizeZero(round2(base.ajusteGestionesAnterioresBs))
      : normalizeZero(round2(targetRecTotals.ajustesAnterioresBs));
  const entBs =
    base.pagadoEfectivoBs ??
    base.entregadoBs ??
    base.aportadoBs ??
    local?.entregadoBs ??
    0;
  const transBs = base.transferidoPasivoBs ?? round2(targetRecTotals.transferredBs);
  const saldoFirmadoBs =
    base.saldoFirmadoBs !== undefined && base.saldoFirmadoBs !== null
      ? normalizeZero(round2(base.saldoFirmadoBs))
      : (local?.saldoFirmadoBs ?? null);
  const saldoFavorBs =
    base.saldoFavorBs !== undefined && base.saldoFavorBs !== null
      ? round2(Math.max(0, base.saldoFavorBs))
      : base.esHistorica && entBs < 0.005
        ? 0
        : saldoFirmadoBs !== null && saldoFirmadoBs < -0.004
          ? round2(Math.abs(saldoFirmadoBs))
          : 0;
  const quedaBs = base.quedaPorEntregarBs ?? base.pendienteBs ?? local?.quedaPorEntregarBs ?? 0;
  const pagosAntBs = base.pagosAnterioresBs ?? round2(targetRecTotals.priorPaymentsBs);

  return {
    ...base,
    ingresosSujetosBs: ingBs,
    ingresosSujetosUsd: resolveUsdWithTc(ingBs, base.ingresosSujetosUsd, valuationTc),
    descuentosBaseBs: descBs,
    descuentosBaseUsd: resolveUsdWithTc(descBs, base.descuentosBaseUsd, valuationTc),
    baseCalculoBs: baseCalcBs,
    baseCalculoUsd: resolveUsdWithTc(baseCalcBs, base.baseCalculoUsd, valuationTc),
    deboEntregarBs: deboBs,
    deboEntregarUsd: resolveUsdWithTc(
      deboBs,
      base.deboEntregarUsd ?? base.diezmoCalculadoUsd,
      valuationTc
    ),
    diezmoCalculadoBs: deboBs,
    diezmoCalculadoUsd: resolveUsdWithTc(
      deboBs,
      base.diezmoCalculadoUsd ?? base.deboEntregarUsd,
      valuationTc
    ),
    calculadoHistoricoBs: base.calculadoHistoricoBs ?? (base.esHistorica ? deboBs : null),
    calculadoHistoricoUsd: resolveUsdWithTc(
      base.calculadoHistoricoBs ?? (base.esHistorica ? deboBs : null),
      base.calculadoHistoricoUsd,
      valuationTc
    ),
    reconocidoHistoricoBs: recHistBs,
    reconocidoHistoricoUsd: resolveUsdWithTc(recHistBs, base.reconocidoHistoricoUsd, valuationTc),
    diferenciaRedondeoBs: difRedBs,
    diferenciaRedondeoUsd: resolveUsdWithTc(difRedBs, base.diferenciaRedondeoUsd, valuationTc),
    ajusteGestionesAnterioresBs: ajusteBs,
    ajusteGestionesAnterioresUsd: resolveUsdWithTc(
      ajusteBs,
      base.ajusteGestionesAnterioresUsd ?? round2(targetRecTotals.ajustesAnterioresUsd),
      valuationTc
    ),
    entregadoBs: entBs,
    entregadoUsd: resolveUsdWithTc(
      entBs,
      base.entregadoUsd ?? base.aportadoUsd ?? base.pagadoEfectivoUsd,
      valuationTc
    ),
    aportadoBs: entBs,
    aportadoUsd: resolveUsdWithTc(entBs, base.aportadoUsd ?? base.entregadoUsd, valuationTc),
    pagadoEfectivoBs: entBs,
    pagadoEfectivoUsd: resolveUsdWithTc(
      entBs,
      base.pagadoEfectivoUsd ?? base.entregadoUsd,
      valuationTc
    ),
    transferidoPasivoBs: transBs,
    transferidoPasivoUsd: resolveUsdWithTc(
      transBs,
      base.transferidoPasivoUsd ?? round2(targetRecTotals.transferredUsd),
      valuationTc
    ),
    saldoFirmadoBs,
    saldoFirmadoUsd: resolveUsdWithTc(saldoFirmadoBs, base.saldoFirmadoUsd, valuationTc),
    saldoFavorBs,
    saldoFavorUsd: resolveUsdWithTc(saldoFavorBs, base.saldoFavorUsd, valuationTc),
    quedaPorEntregarBs: quedaBs,
    quedaPorEntregarUsd: resolveUsdWithTc(
      quedaBs,
      base.quedaPorEntregarUsd ?? base.pendienteUsd,
      valuationTc
    ),
    pendienteBs: quedaBs,
    pendienteUsd: resolveUsdWithTc(
      quedaBs,
      base.pendienteUsd ?? base.quedaPorEntregarUsd,
      valuationTc
    ),
    pagosAnterioresBs: pagosAntBs,
    pagosAnterioresUsd: resolveUsdWithTc(
      pagosAntBs,
      base.pagosAnterioresUsd ?? round2(targetRecTotals.priorPaymentsUsd),
      valuationTc
    ),
    verifiedAt: official?.verifiedAt ?? base.verifiedAt ?? null,
  };
}

export interface ChurchModuleFromDatasetOptions {
  gestion: string;
  activeGestionOverride?: string;
  storedActiveGestion?: string;
  tcVigenteOverride?: number | null;
  rawGlobalObligations?: ChurchObligationItem[];
  allLocalRecords?: ChurchRecordItem[];
  officialSummariesByGestion?: Map<string, ChurchSummaryData>;
  configData?: Record<string, unknown> | null;
}

export function computeChurchModuleFromDataset(
  ds: AccountingDataset,
  opts: ChurchModuleFromDatasetOptions
): ChurchViewData {
  const gestion = opts.gestion || '';
  const allMode = isAllGestiones(gestion);
  const rawGlobalObligations = opts.rawGlobalObligations ?? [];
  const allLocalRecords = opts.allLocalRecords ?? [];
  const officialMap = opts.officialSummariesByGestion ?? new Map<string, ChurchSummaryData>();
  const configData = opts.configData ?? null;
  const churchPct = extractChurchPercentage(configData);

  const currentTc =
    typeof opts.tcVigenteOverride === 'number' &&
    Number.isFinite(opts.tcVigenteOverride) &&
    opts.tcVigenteOverride > 0
      ? opts.tcVigenteOverride
      : ds.latestTc;

  const fallbackDatasetActive =
    ds.gestiones.find((g) => g.activa)?.id ||
    [...ds.gestiones].sort((a, b) => String(b.id).localeCompare(String(a.id)))[0]?.id ||
    '';

  const resolvedActiveGestion =
    (opts.activeGestionOverride && !isAllGestiones(opts.activeGestionOverride)
      ? opts.activeGestionOverride
      : '') ||
    (opts.storedActiveGestion && !isAllGestiones(opts.storedActiveGestion)
      ? opts.storedActiveGestion
      : '') ||
    fallbackDatasetActive;

  const resolveGestionYear = (gId: string): number | null => {
    if (!gId) return null;
    const gObj = ds.gestionesById.get(gId);
    if (gObj && typeof gObj.anio === 'number' && Number.isFinite(gObj.anio)) {
      return gObj.anio;
    }
    const text = `${gObj?.nombre || ''} ${gId}`;
    const m = text.match(/(20\d{2}|19\d{2})/);
    return m ? Number(m[1]) : null;
  };

  const activeYear = resolveGestionYear(resolvedActiveGestion);

  const cleanAllLocalRecords = deduplicateActiveChurchRecords(allLocalRecords);

  // Deduplicate global obligations by canonical gestionId and avoid double-counting
  // individual historical years already consolidated inside IGLESIA_HISTORICA.
  const consolidatedCutoffYear = extractConsolidatedCutoffYear(rawGlobalObligations);
  const historicalThreshold = consolidatedCutoffYear ?? 2025;
  const seenOblKeys = new Set<string>();
  const globalObligationsClean: ChurchObligationItem[] = [];
  for (const o of rawGlobalObligations) {
    const key = String(o.gestionId || o.id || '').trim().toUpperCase();
    if (!key || seenOblKeys.has(key)) continue;
    const isConsolidatedHist = key === 'IGLESIA_HISTORICA' || (o.anio === null && o.esHistorica);
    if (
      !isConsolidatedHist &&
      consolidatedCutoffYear !== null &&
      typeof o.anio === 'number' &&
      o.anio <= consolidatedCutoffYear
    ) {
      continue;
    }
    seenOblKeys.add(key);
    globalObligationsClean.push(o);
  }

  const obligations: ChurchObligationItem[] = globalObligationsClean.map((o) => {
    const pendBs = o.pendienteBs ?? o.montoBs ?? null;
    const pendUsd = resolveCardUsdByTc(pendBs, o.pendienteUsd ?? o.montoUsd, currentTc);
    const recognizedBs =
      o.reconocidoBs ??
      o.montoBs ??
      (pendBs !== null ? round2((o.pagadoBs ?? 0) + pendBs) : o.calculadoBs ?? null);
    const recognizedUsd = resolveUsdWithTc(
      recognizedBs,
      o.reconocidoUsd ?? o.montoUsd,
      currentTc
    );
    return {
      ...o,
      reconocidoBs: recognizedBs,
      reconocidoUsd: recognizedUsd,
      pendienteUsd: pendUsd,
      montoUsd: resolveCardUsdByTc(o.montoBs ?? recognizedBs, o.montoUsd, currentTc),
      calculadoUsd: resolveUsdWithTc(o.calculadoBs, o.calculadoUsd, currentTc),
      diferenciaRedondeoUsd: resolveUsdWithTc(
        o.diferenciaRedondeoBs,
        o.diferenciaRedondeoUsd,
        currentTc
      ),
      pagadoUsd: resolveUsdWithTc(o.pagadoBs, o.pagadoUsd, currentTc),
    };
  });

  const lookupOfficialSummary = (gId: string): ChurchSummaryData | null => {
    if (!gId) return null;
    const direct = officialMap.get(gId);
    if (direct) return direct;
    const gObj = ds.gestionesById.get(gId);
    if (gObj?.nombre && officialMap.has(gObj.nombre)) {
      return officialMap.get(gObj.nombre) || null;
    }
    if (gObj?.anio && officialMap.has(String(gObj.anio))) {
      return officialMap.get(String(gObj.anio)) || null;
    }
    const targetYr = resolveGestionYear(gId);
    if (targetYr !== null) {
      for (const [k, s] of officialMap.entries()) {
        if (s.anio === targetYr) return s;
        const m = String(s.gestion || k).match(/(20\d{2}|19\d{2})/);
        if (m && Number(m[1]) === targetYr) return s;
      }
    }
    return null;
  };

  const resolveGestionValuationTc = (
    gId: string,
    isHist: boolean
  ): { tc: number | null; source: 'cierre' | 'vigente' } => {
    if (!gId || isAllGestiones(gId)) {
      return { tc: currentTc, source: 'vigente' };
    }
    const gObj = ds.gestionesById.get(gId);
    const isClosedOrHist = Boolean(gObj?.cerrada) || isHist;
    if (isClosedOrHist) {
      const explicitClose =
        gObj && typeof gObj.tcCierre === 'number' && Number.isFinite(gObj.tcCierre) && gObj.tcCierre > 0
          ? gObj.tcCierre
          : null;
      if (explicitClose !== null) {
        return { tc: explicitClose, source: 'cierre' };
      }
      const eff = resolveEffectiveTc(ds, gId, currentTc);
      if (eff !== null && eff > 0 && eff !== currentTc) {
        return { tc: eff, source: 'cierre' };
      }
      // Also check last historical TC recorded specifically inside this gestion
      const histLookup = getLastHistoricalTcForGestionFromDataset(ds, gId);
      if (histLookup.tc !== null && histLookup.tc > 0) {
        return { tc: histLookup.tc, source: 'cierre' };
      }
    }
    return { tc: currentTc, source: 'vigente' };
  };

  // Pre-compute chronological historical catch-up allocation for offline cold-start parity
  // when a multi-year historical recognition was posted as a lump sum in a single later year
  // and per-year official iglesia summaries are not yet cached.
  const historicalRecognizedFallbackMap = new Map<string, number>();
  if (ds.isV2) {
    const histGestiones = [...ds.gestiones]
      .filter((g) => {
        const yr = resolveGestionYear(g.id);
        return yr !== null && yr <= historicalThreshold;
      })
      .sort((a, b) => {
        const ya = resolveGestionYear(a.id) ?? 0;
        const yb = resolveGestionYear(b.id) ?? 0;
        return ya !== yb ? ya - yb : a.id.localeCompare(b.id);
      });

    const histCalc = histGestiones.map((g) => {
      const gYear = resolveGestionYear(g.id);
      const gTcInfo = resolveGestionValuationTc(g.id, true);
      const gRecords = cleanAllLocalRecords.filter((rec) =>
        recordMatchesTargetGestion(rec, g.id, ds.gestionesById)
      );
      const gRecTotals = summarizeLocalChurchRecords(gRecords);
      const res = computeLocalModernChurchSummary(ds, g.id, gYear, gRecords, configData, gTcInfo.tc, {
        isHistorical: true,
      });
      return {
        id: g.id,
        deboBs: res.summary.deboEntregarBs ?? 0,
        movAportesBs: round2(res.movAportesBs),
        hasExplicitRec: Math.abs(gRecTotals.reconocidoHistoricoBs) >= 0.005,
      };
    });

    for (let k = 0; k < histCalc.length; k++) {
      const cur = histCalc[k];
      if (cur.hasExplicitRec || cur.movAportesBs <= 0.004 || cur.deboBs <= 0.004) continue;
      // Single-year match already works directly
      if (Math.abs(cur.movAportesBs - cur.deboBs) <= 0.15) continue;

      let runningDebo = cur.deboBs;
      for (let j = k - 1; j >= 0; j--) {
        const prev = histCalc[j];
        if (prev.hasExplicitRec || prev.movAportesBs > 0.004 || historicalRecognizedFallbackMap.has(prev.id)) {
          break;
        }
        runningDebo = round2(runningDebo + prev.deboBs);
        const spanCount = k - j + 1;
        if (Math.abs(cur.movAportesBs - runningDebo) <= spanCount * 0.15) {
          let priorAllocated = 0;
          for (let i = j; i < k; i++) {
            const alloc = round2(histCalc[i].deboBs);
            historicalRecognizedFallbackMap.set(histCalc[i].id, alloc);
            priorAllocated = round2(priorAllocated + alloc);
          }
          historicalRecognizedFallbackMap.set(cur.id, round2(cur.movAportesBs - priorAllocated));
          break;
        }
        if (runningDebo > cur.movAportesBs + spanCount * 0.15) {
          break;
        }
      }
    }
  }

  // Resolve the CURRENT OPERATIONAL modern gestion independently of any historical gestion
  // being viewed in the header filter or temporarily reopened (e.g. 2014).
  const openModernGestiones = [...ds.gestiones]
    .filter((g) => {
      if (g.cerrada) return false;
      const yr = resolveGestionYear(g.id);
      return yr === null || yr > historicalThreshold;
    })
    .sort((a, b) => {
      const ya = resolveGestionYear(a.id) ?? 0;
      const yb = resolveGestionYear(b.id) ?? 0;
      return ya !== yb ? ya - yb : a.id.localeCompare(b.id);
    });
  const resolvedActiveObj = resolvedActiveGestion ? ds.gestionesById.get(resolvedActiveGestion) : undefined;
  const resolvedActiveIsOpenModern = Boolean(
    resolvedActiveGestion &&
      !resolvedActiveObj?.cerrada &&
      (activeYear === null || activeYear > historicalThreshold)
  );
  const currentOperationalGestion = resolvedActiveIsOpenModern
    ? resolvedActiveGestion
    : openModernGestiones.find((g) => g.activa)?.id ||
      openModernGestiones[0]?.id ||
      resolvedActiveGestion;
  const currentOperationalYear = resolveGestionYear(currentOperationalGestion);

  const officialOperationalSummary = lookupOfficialSummary(currentOperationalGestion);
  const isOperationalHistorical =
    officialOperationalSummary?.esHistorica !== undefined
      ? Boolean(officialOperationalSummary.esHistorica)
      : currentOperationalYear !== null && currentOperationalYear <= historicalThreshold;
  const operationalRecords = currentOperationalGestion
    ? cleanAllLocalRecords.filter((rec) =>
        recordMatchesTargetGestion(rec, currentOperationalGestion, ds.gestionesById)
      )
    : [];
  const operationalRecTotals = summarizeLocalChurchRecords(operationalRecords);
  const localOperationalSummary =
    currentOperationalGestion && ds.isV2
      ? computeLocalModernChurchSummary(
          ds,
          currentOperationalGestion,
          currentOperationalYear,
          operationalRecords,
          configData,
          currentTc,
          {
            isHistorical: isOperationalHistorical,
            recognizedOverrideBs: historicalRecognizedFallbackMap.get(currentOperationalGestion) ?? null,
          }
        ).summary
      : null;
  const effectiveOperationalSummary = mergeOfficialWithLocalChurchSummary(
    officialOperationalSummary,
    localOperationalSummary,
    operationalRecTotals,
    currentTc
  );

  // Real unpaid obligations prior to the current operational gestion
  const priorObligations = obligations.filter((o) => {
    const key = String(o.gestionId || o.id || '').toUpperCase();
    return (
      key === 'IGLESIA_HISTORICA' ||
      o.anio === null ||
      o.esHistorica === true ||
      (typeof o.anio === 'number' &&
        currentOperationalYear !== null &&
        o.anio < currentOperationalYear)
    );
  });

  const saldoHistoricoBs =
    effectiveOperationalSummary?.saldoHistoricoBs !== undefined &&
    effectiveOperationalSummary?.saldoHistoricoBs !== null
      ? effectiveOperationalSummary.saldoHistoricoBs
      : priorObligations.length > 0
        ? round2(priorObligations.reduce((s, o) => s + (o.pendienteBs ?? o.montoBs ?? 0), 0))
        : null;

  const saldoHistoricoUsd = resolveCardUsdByTc(
    saldoHistoricoBs,
    effectiveOperationalSummary?.saldoHistoricoUsd ??
      (priorObligations.length > 0
        ? round2(priorObligations.reduce((s, o) => s + (o.pendienteUsd ?? o.montoUsd ?? 0), 0))
        : null),
    currentTc
  );

  const pendienteGestionBs = effectiveOperationalSummary
    ? (effectiveOperationalSummary.quedaPorEntregarBs ?? effectiveOperationalSummary.pendienteBs ?? null)
    : null;
  const pendienteGestionUsd = resolveCardUsdByTc(
    pendienteGestionBs,
    effectiveOperationalSummary
      ? (effectiveOperationalSummary.quedaPorEntregarUsd ?? effectiveOperationalSummary.pendienteUsd ?? null)
      : null,
    currentTc
  );

  const rawOpSaldoFavorBs =
    effectiveOperationalSummary?.saldoFavorBs !== undefined &&
    effectiveOperationalSummary?.saldoFavorBs !== null
      ? round2(Math.max(0, effectiveOperationalSummary.saldoFavorBs))
      : effectiveOperationalSummary?.saldoFirmadoBs !== undefined &&
          effectiveOperationalSummary?.saldoFirmadoBs !== null &&
          effectiveOperationalSummary.saldoFirmadoBs < -0.004
        ? round2(Math.abs(effectiveOperationalSummary.saldoFirmadoBs))
        : null;
  const saldoFavorGestionBs =
    rawOpSaldoFavorBs !== null && rawOpSaldoFavorBs >= 0.005 ? rawOpSaldoFavorBs : null;
  const saldoFavorGestionUsd = resolveCardUsdByTc(
    saldoFavorGestionBs,
    effectiveOperationalSummary?.saldoFavorUsd ?? null,
    currentTc
  );

  const totalPendienteBs =
    effectiveOperationalSummary?.pendienteTotalBs !== undefined &&
    effectiveOperationalSummary?.pendienteTotalBs !== null
      ? effectiveOperationalSummary.pendienteTotalBs
      : saldoHistoricoBs !== null || pendienteGestionBs !== null
        ? round2((saldoHistoricoBs ?? 0) + (pendienteGestionBs ?? 0))
        : null;

  const totalPendienteUsd = resolveCardUsdByTc(
    totalPendienteBs,
    effectiveOperationalSummary?.pendienteTotalUsd ??
      (saldoHistoricoUsd !== null || pendienteGestionUsd !== null
        ? round2((saldoHistoricoUsd ?? 0) + (pendienteGestionUsd ?? 0))
        : null),
    currentTc
  );

  // ========================================================================
  // BRANCH A: CONSOLIDATED "TODAS LAS GESTIONES" MODE
  // ========================================================================
  if (allMode) {
    const sortedGestiones = [...ds.gestiones].sort((a, b) => {
      const ya = resolveGestionYear(a.id) ?? 0;
      const yb = resolveGestionYear(b.id) ?? 0;
      return ya !== yb ? ya - yb : a.id.localeCompare(b.id);
    });

    const consolidatedRows: ChurchConsolidatedRow[] = [];
    let sumIngBs = 0;
    let sumDescBs = 0;
    let sumBaseBs = 0;
    let sumDeboBs = 0;
    let sumRecHistBs = 0;
    let sumEntregadoCorrienteBs = 0;
    let sumAjustesBs = 0;
    let sumTransPasivoBs = 0;
    let sumSaldoFavorBs = 0;
    let officialCount = 0;
    let latestVerifiedAt: string | null = null;

    for (const g of sortedGestiones) {
      const gYear = resolveGestionYear(g.id);
      const gOfficial = lookupOfficialSummary(g.id);
      if (gOfficial) {
        officialCount += 1;
        if (gOfficial.verifiedAt && (!latestVerifiedAt || gOfficial.verifiedAt > latestVerifiedAt)) {
          latestVerifiedAt = gOfficial.verifiedAt;
        }
      }
      const gIsHist =
        gOfficial?.esHistorica !== undefined
          ? Boolean(gOfficial.esHistorica)
          : gYear !== null && gYear <= historicalThreshold;
      const gTcInfo = resolveGestionValuationTc(g.id, gIsHist);
      const gRecords = cleanAllLocalRecords.filter((rec) =>
        recordMatchesTargetGestion(rec, g.id, ds.gestionesById)
      );
      const gRecTotals = summarizeLocalChurchRecords(gRecords);
      const gLocal = ds.isV2
        ? computeLocalModernChurchSummary(ds, g.id, gYear, gRecords, configData, gTcInfo.tc, {
            isHistorical: gIsHist,
            recognizedOverrideBs: historicalRecognizedFallbackMap.get(g.id) ?? null,
          }).summary
        : null;
      const gMerged = mergeOfficialWithLocalChurchSummary(
        gOfficial,
        gLocal,
        gRecTotals,
        gTcInfo.tc
      );
      if (!gMerged) continue;

      const rowIng = round2(gMerged.ingresosSujetosBs ?? 0);
      const rowDesc = round2(gMerged.descuentosBaseBs ?? 0);
      const rowBase = round2(gMerged.baseCalculoBs ?? Math.max(0, rowIng - rowDesc));
      const rowDebo = round2(
        gMerged.deboEntregarBs ?? gMerged.diezmoCalculadoBs ?? gMerged.calculadoHistoricoBs ?? 0
      );
      const rowRecHist = normalizeZero(round2(gMerged.reconocidoHistoricoBs ?? 0));
      const rowEnt = round2(gMerged.pagadoEfectivoBs ?? gMerged.entregadoBs ?? gMerged.aportadoBs ?? 0);
      const rowAjuste = normalizeZero(round2(gMerged.ajusteGestionesAnterioresBs ?? 0));
      const rowTrans = round2(gMerged.transferidoPasivoBs ?? 0);
      const rowPend = round2(gMerged.quedaPorEntregarBs ?? gMerged.pendienteBs ?? 0);
      const rowSaldoFavor = round2(Math.max(0, gMerged.saldoFavorBs ?? 0));

      consolidatedRows.push({
        gestionId: g.id,
        anio: gYear,
        esHistorica: gIsHist,
        ingresosSujetosBs: rowIng,
        descuentosBaseBs: rowDesc,
        baseCalculoBs: rowBase,
        deboEntregarBs: rowDebo,
        reconocidoHistoricoBs: rowRecHist,
        entregadoBs: rowEnt,
        ajusteGestionesAnterioresBs: rowAjuste,
        transferidoPasivoBs: rowTrans,
        pendienteBs: rowPend,
        saldoFavorBs: rowSaldoFavor,
        tcAplicado: gTcInfo.tc,
        tcFuente: gTcInfo.source,
      });

      sumIngBs += rowIng;
      sumDescBs += rowDesc;
      sumBaseBs += rowBase;
      sumDeboBs += rowDebo;
      sumRecHistBs += rowRecHist;
      sumEntregadoCorrienteBs += rowEnt;
      sumAjustesBs += rowAjuste;
      sumTransPasivoBs += rowTrans;
      sumSaldoFavorBs += rowSaldoFavor;
    }

    // Deduplicated cash payments against historical obligations (never double-counted with current-year aportes)
    const allRecTotals = summarizeLocalChurchRecords(cleanAllLocalRecords);
    const totalPriorPaymentsBs = round2(allRecTotals.priorPaymentsBs);
    const totalPagosEfectuadosBs = round2(sumEntregadoCorrienteBs + totalPriorPaymentsBs);
    const totalSaldoFavorBs = round2(sumSaldoFavorBs);
    const allOfficial = sortedGestiones.length > 0 && officialCount === sortedGestiones.length;

    const consolidatedSummary: ChurchSummaryData = {
      gestion: 'ALL',
      anio: null,
      esHistorica: false,
      ingresosSujetosBs: round2(sumIngBs),
      ingresosSujetosUsd: resolveUsdWithTc(round2(sumIngBs), null, currentTc),
      descuentosBaseBs: round2(sumDescBs),
      descuentosBaseUsd: resolveUsdWithTc(round2(sumDescBs), null, currentTc),
      baseCalculoBs: round2(sumBaseBs),
      baseCalculoUsd: resolveUsdWithTc(round2(sumBaseBs), null, currentTc),
      deboEntregarBs: round2(sumDeboBs),
      deboEntregarUsd: resolveUsdWithTc(round2(sumDeboBs), null, currentTc),
      diezmoCalculadoBs: round2(sumDeboBs),
      diezmoCalculadoUsd: resolveUsdWithTc(round2(sumDeboBs), null, currentTc),
      reconocidoHistoricoBs: normalizeZero(round2(sumRecHistBs)),
      reconocidoHistoricoUsd: resolveUsdWithTc(normalizeZero(round2(sumRecHistBs)), null, currentTc),
      entregadoBs: totalPagosEfectuadosBs,
      entregadoUsd: resolveUsdWithTc(totalPagosEfectuadosBs, null, currentTc),
      pagadoEfectivoBs: totalPagosEfectuadosBs,
      pagadoEfectivoUsd: resolveUsdWithTc(totalPagosEfectuadosBs, null, currentTc),
      ajusteGestionesAnterioresBs: normalizeZero(round2(sumAjustesBs)),
      ajusteGestionesAnterioresUsd: resolveUsdWithTc(normalizeZero(round2(sumAjustesBs)), null, currentTc),
      transferidoPasivoBs: round2(sumTransPasivoBs),
      transferidoPasivoUsd: resolveUsdWithTc(round2(sumTransPasivoBs), null, currentTc),
      saldoFavorBs: totalSaldoFavorBs,
      saldoFavorUsd: resolveUsdWithTc(totalSaldoFavorBs, null, currentTc),
      pagosAnterioresBs: totalPriorPaymentsBs,
      pagosAnterioresUsd: resolveUsdWithTc(totalPriorPaymentsBs, null, currentTc),
      saldoHistoricoBs,
      saldoHistoricoUsd,
      quedaPorEntregarBs: totalPendienteBs,
      quedaPorEntregarUsd: totalPendienteUsd,
      pendienteBs: totalPendienteBs,
      pendienteUsd: totalPendienteUsd,
      pendienteTotalBs: totalPendienteBs,
      pendienteTotalUsd: totalPendienteUsd,
      verifiedAt: latestVerifiedAt,
    };

    const records = cleanAllLocalRecords.map((rec) => ({
      ...rec,
      montoUsd: resolveUsdWithTc(rec.montoBs, rec.montoUsd, currentTc),
      baseUsd: resolveUsdWithTc(rec.baseBs, rec.baseUsd, currentTc),
    }));

    return {
      summary: consolidatedRows.length > 0 ? consolidatedSummary : null,
      obligations,
      records,
      priorPaymentsBs: totalPriorPaymentsBs,
      priorPaymentsUsd: resolveUsdWithTc(totalPriorPaymentsBs, allRecTotals.priorPaymentsUsd, currentTc) ?? 0,
      transferredToLiabilityBs: round2(sumTransPasivoBs),
      transferredToLiabilityUsd: resolveUsdWithTc(round2(sumTransPasivoBs), null, currentTc) ?? 0,
      saldoHistoricoBs,
      saldoHistoricoUsd,
      pendienteGestionBs,
      pendienteGestionUsd,
      saldoFavorGestionBs,
      saldoFavorGestionUsd,
      totalPendienteBs,
      totalPendienteUsd,
      selectedGestionPendingBs: totalPendienteBs,
      selectedGestionPendingUsd: totalPendienteUsd,
      historicalCutoffYear: historicalThreshold,
      valuationTcUsed: currentTc,
      valuationTcSource: 'vigente',
      currentTcUsed: currentTc,
      isAllGestionesMode: true,
      consolidatedRows,
      effectiveSummaryGestion: 'ALL',
      activeGestionId: resolvedActiveGestion,
      currentOperationalGestionId: currentOperationalGestion,
      isHistoricalGestion: false,
      validation: allOfficial ? 'verified' : consolidatedRows.length > 0 ? 'pending_validation' : 'verified',
      lastVerifiedAt: latestVerifiedAt,
    };
  }

  // ========================================================================
  // BRANCH B: SINGLE GESTION MODE (HISTORICAL OR MODERN)
  // ========================================================================
  const summaryTargetGestion = gestion || resolvedActiveGestion;
  const targetYear = resolveGestionYear(summaryTargetGestion);
  const officialSummary = lookupOfficialSummary(summaryTargetGestion);

  const isExplicitHistoricalTarget =
    officialSummary?.esHistorica !== undefined
      ? Boolean(officialSummary.esHistorica)
      : targetYear !== null && targetYear <= historicalThreshold;

  const tcInfo = resolveGestionValuationTc(summaryTargetGestion, isExplicitHistoricalTarget);
  const valuationTc = tcInfo.tc;

  const targetRecords = summaryTargetGestion
    ? cleanAllLocalRecords.filter((rec) =>
        recordMatchesTargetGestion(rec, summaryTargetGestion, ds.gestionesById)
      )
    : cleanAllLocalRecords;

  const records = targetRecords.map((rec) => ({
    ...rec,
    montoUsd: resolveUsdWithTc(rec.montoBs, rec.montoUsd, valuationTc),
    baseUsd: resolveUsdWithTc(rec.baseBs, rec.baseUsd, valuationTc),
  }));

  const targetRecTotals = summarizeLocalChurchRecords(targetRecords);

  // Compute local metrics for ALL single gestiones (historical AND modern) as offline/fallback & parity check
  let localComputedSummary: ChurchSummaryData | null = null;
  let movAportesBs = 0;
  if (summaryTargetGestion && ds.isV2) {
    const computed = computeLocalModernChurchSummary(
      ds,
      summaryTargetGestion,
      targetYear,
      targetRecords,
      configData,
      valuationTc,
      {
        isHistorical: isExplicitHistoricalTarget,
        recognizedOverrideBs: historicalRecognizedFallbackMap.get(summaryTargetGestion) ?? null,
      }
    );
    localComputedSummary = computed.summary;
    movAportesBs = computed.movAportesBs;
  }

  const summary = mergeOfficialWithLocalChurchSummary(
    officialSummary,
    localComputedSummary,
    targetRecTotals,
    valuationTc
  );

  const isHistoricalGestion =
    summary?.esHistorica !== undefined
      ? Boolean(summary.esHistorica)
      : isExplicitHistoricalTarget;

  const priorPaymentsBs = round2(summary?.pagosAnterioresBs ?? targetRecTotals.priorPaymentsBs);
  const priorPaymentsUsd =
    resolveUsdWithTc(
      priorPaymentsBs,
      summary?.pagosAnterioresUsd ?? targetRecTotals.priorPaymentsUsd,
      valuationTc
    ) ?? 0;
  const transferredToLiabilityBs = round2(
    summary?.transferidoPasivoBs ?? targetRecTotals.transferredBs
  );
  const transferredToLiabilityUsd =
    resolveUsdWithTc(
      transferredToLiabilityBs,
      summary?.transferidoPasivoUsd ?? targetRecTotals.transferredUsd,
      valuationTc
    ) ?? 0;

  const selectedGestionPendingBs = summary
    ? (summary.quedaPorEntregarBs ?? summary.pendienteBs ?? 0)
    : null;
  const selectedGestionPendingUsd = resolveUsdWithTc(
    selectedGestionPendingBs,
    summary ? (summary.quedaPorEntregarUsd ?? summary.pendienteUsd ?? null) : null,
    valuationTc
  );

  // Real local-vs-official parity check for Módulo 10% a Iglesia
  let validation: ReportValidationState = 'pending_validation';
  if (officialSummary) {
    if (!isExplicitHistoricalTarget && localComputedSummary) {
      const offIng = officialSummary.ingresosSujetosBs;
      const offDesc = officialSummary.descuentosBaseBs ?? 0;
      const offBase = officialSummary.baseCalculoBs;
      const offDebo = officialSummary.deboEntregarBs ?? officialSummary.diezmoCalculadoBs;
      const offAjuste = officialSummary.ajusteGestionesAnterioresBs ?? 0;
      const offEnt =
        officialSummary.entregadoBs ??
        officialSummary.aportadoBs ??
        officialSummary.pagadoEfectivoBs;
      const offTrans = officialSummary.transferidoPasivoBs ?? 0;
      const offQueda = officialSummary.quedaPorEntregarBs ?? officialSummary.pendienteBs;
      const offFavor = officialSummary.saldoFavorBs ?? 0;

      const ingresosMatch =
        offIng === null ||
        offIng === undefined ||
        approxEqual(offIng, localComputedSummary.ingresosSujetosBs);
      const expectedBase =
        offIng !== null && offIng !== undefined
          ? round2(Math.max(0, offIng - offDesc))
          : localComputedSummary.baseCalculoBs ?? 0;
      const baseMatch =
        offBase === null || offBase === undefined || approxEqual(offBase, expectedBase);
      const expectedDebo = round2(expectedBase * churchPct);
      const deboMatch =
        offDebo === null || offDebo === undefined || approxEqual(offDebo, expectedDebo);
      const entregadoMatch =
        offEnt === null ||
        offEnt === undefined ||
        approxEqual(offEnt, localComputedSummary.entregadoBs) ||
        approxEqual(offEnt, round2(movAportesBs)) ||
        approxEqual(offEnt, round2(targetRecTotals.aportesBs));
      const expectedFirmado = round2((offDebo ?? expectedDebo) + offAjuste - (offEnt ?? 0) - offTrans);
      const expectedQueda = round2(Math.max(0, expectedFirmado));
      const expectedFavor = expectedFirmado < -0.004 ? round2(Math.abs(expectedFirmado)) : 0;
      const quedaMatch =
        offQueda === null || offQueda === undefined || approxEqual(offQueda, expectedQueda);
      const favorMatch = approxEqual(offFavor, expectedFavor);

      validation =
        ingresosMatch && baseMatch && deboMatch && entregadoMatch && quedaMatch && favorMatch
          ? 'verified'
          : 'official_fallback';
    } else if (isExplicitHistoricalTarget) {
      const calcHist = officialSummary.calculadoHistoricoBs ?? officialSummary.deboEntregarBs;
      const recHist = officialSummary.reconocidoHistoricoBs;
      const diffHist = officialSummary.diferenciaRedondeoBs;
      const roundingConsistent =
        calcHist === null ||
        calcHist === undefined ||
        recHist === null ||
        recHist === undefined ||
        diffHist === null ||
        diffHist === undefined ||
        approxEqual(diffHist, round2(calcHist - recHist));
      validation = roundingConsistent ? 'verified' : 'official_fallback';
    } else {
      validation = 'verified';
    }
  } else if (summary) {
    validation = 'pending_validation';
  }

  return {
    summary,
    obligations,
    records,
    priorPaymentsBs,
    priorPaymentsUsd,
    transferredToLiabilityBs,
    transferredToLiabilityUsd,
    saldoHistoricoBs,
    saldoHistoricoUsd,
    pendienteGestionBs,
    pendienteGestionUsd,
    saldoFavorGestionBs,
    saldoFavorGestionUsd,
    totalPendienteBs,
    totalPendienteUsd,
    selectedGestionPendingBs,
    selectedGestionPendingUsd,
    historicalCutoffYear: historicalThreshold,
    valuationTcUsed: valuationTc,
    valuationTcSource: tcInfo.source,
    currentTcUsed: currentTc,
    isAllGestionesMode: false,
    consolidatedRows: [],
    effectiveSummaryGestion: summaryTargetGestion,
    activeGestionId: resolvedActiveGestion,
    currentOperationalGestionId: currentOperationalGestion,
    isHistoricalGestion,
    validation,
    lastVerifiedAt: officialSummary?.verifiedAt ?? null,
  };
}

export async function computeChurchModuleLocal(
  gestion: string,
  activeGestionOverride?: string,
  tcVigenteOverride?: number | null
): Promise<ChurchViewData> {
  const [
    ds,
    storedActiveGestion,
    rawGlobalObligations,
    allLocalRecords,
    officialSummariesByGestion,
    configData,
  ] = await Promise.all([
    loadAccountingDatasetLocal(),
    readActiveGestionLocal(),
    readIglesiaObligationsLocal(),
    readIglesiaRecordsLocal(),
    readAllIglesiaSummariesMapLocal(),
    readConfigLocal(),
  ]);

  // Also ensure direct summary lookup for the queried gestion & active gestion if keyed differently
  if (!isAllGestiones(gestion) && gestion && !officialSummariesByGestion.has(gestion)) {
    const direct = await readIglesiaSummaryLocal(gestion, activeGestionOverride || storedActiveGestion);
    if (direct) officialSummariesByGestion.set(gestion, direct);
  }
  const activeId =
    (activeGestionOverride && !isAllGestiones(activeGestionOverride) ? activeGestionOverride : '') ||
    (storedActiveGestion && !isAllGestiones(storedActiveGestion) ? storedActiveGestion : '');
  if (activeId && !officialSummariesByGestion.has(activeId)) {
    const directActive = await readIglesiaSummaryLocal(activeId, activeId);
    if (directActive) officialSummariesByGestion.set(activeId, directActive);
  }

  return computeChurchModuleFromDataset(ds, {
    gestion,
    activeGestionOverride,
    storedActiveGestion,
    tcVigenteOverride,
    rawGlobalObligations,
    allLocalRecords,
    officialSummariesByGestion,
    configData,
  });
}

// ============================================================================
// 9. LOCAL ASIENTO DETAIL READER (Instant open from Libro Diario / Libro Mayor)
// ============================================================================

export async function readAsientoDetailLocal(asientoId: string): Promise<AsientoDetailRecord | null> {
  if (!asientoId) return null;
  const ds = await loadAccountingDatasetLocal();
  if (!ds.isV2) return null;

  const [rawAsientos, rawConcDetalles] = await Promise.all([
    readSyncEntityRecords('asientos'),
    readSyncEntityRecords('conciliacionDetalle'),
  ]);

  const asientoRec = rawAsientos.find((rec) => {
    const d = rec.datos;
    const ref = pickStr(d, 'ID_Asiento', 'idAsiento', 'asientoId', 'id');
    return rec.id === asientoId || ref === asientoId;
  });

  const matchingMovs = ds.movements.filter((m) => m.asientoId === asientoId || m.id === asientoId);
  if (!asientoRec && matchingMovs.length === 0) return null;

  const d = asientoRec?.datos || {};
  const id = pickStr(d, 'ID_Asiento', 'idAsiento', 'asientoId', 'id') || asientoRec?.id || asientoId;
  const fecha =
    pickDateIsoCI(d, 'Fecha', 'fecha', 'Fecha_Asiento', 'fechaAsiento', 'Fecha_Contable', 'fechaContable') ||
    matchingMovs[0]?.fecha ||
    '';
  const gestion = pickStr(d, 'ID_Gestion', 'idGestion', 'Gestion', 'gestion') || matchingMovs[0]?.gestion || '';
  const tipo = pickStr(d, 'Tipo', 'tipo', 'Tipo_Asiento').toUpperCase() || 'MANUAL';
  const estado = pickStr(d, 'Estado', 'estado') || undefined;
  const tc = pickNum(d, 'TC', 'tc', 'Tipo_Cambio', 'tipoCambio') ?? matchingMovs[0]?.tc ?? ds.latestTc;
  const version = pickStr(d, 'Version', 'version') || asientoRec?.version || '1';

  const gestionObj = gestion ? ds.gestionesById.get(gestion) : undefined;
  const gestionCerrada = Boolean(gestionObj?.cerrada);

  const movIds = new Set(matchingMovs.map((m) => m.id));
  const conciliadoFromDetails = rawConcDetalles.some((cd) => {
    const cDatos = cd.datos;
    const ver = pickBool(cDatos, 'verificado', 'Verificado', 'conciliado', 'Conciliado');
    if (ver === false) return false;
    const mRef = pickStr(cDatos, 'ID_Movimiento', 'idMovimiento', 'movimientoId');
    const aRef = pickStr(cDatos, 'ID_Asiento', 'idAsiento', 'asientoId');
    return (mRef && movIds.has(mRef)) || aRef === id;
  });

  const conciliado =
    pickBool(d, 'conciliado', 'Conciliado') === true || conciliadoFromDetails;
  const origen = pickStr(d, 'Origen', 'origen', 'Subtipo', 'subtipo').toLowerCase();
  const automatico =
    pickBool(d, 'automatico', 'Automatico', 'esAutomatico') === true ||
    origen.includes('auto') ||
    origen.includes('cierre') ||
    origen.includes('apertura') ||
    origen.includes('ajuste') ||
    tipo === 'APERTURA' ||
    tipo === 'CIERRE';

  const lineas = matchingMovs.map((m) => {
    const rawMon = pickStr(m.raw, 'Moneda_Original', 'monedaOriginal', 'Moneda', 'moneda').toUpperCase();
    const Moneda_Original: CurrencyCode =
      rawMon === 'USD' ? 'USD' : rawMon === 'BS' ? 'Bs' : m.cuenta?.isUsd ? 'USD' : 'Bs';
    const debeOrig =
      pickNum(m.raw, 'Debe_Original', 'debeOriginal') ??
      (Moneda_Original === 'USD' ? m.debeUsd : m.debeBs);
    const haberOrig =
      pickNum(m.raw, 'Haber_Original', 'haberOriginal') ??
      (Moneda_Original === 'USD' ? m.haberUsd : m.haberBs);

    return {
      id: m.id,
      fecha: m.fecha || undefined,
      ID_Cuenta: m.cuenta?.recordId || m.cuentaKey,
      codigo: m.cuenta?.codigo || m.cuentaKey,
      nombre: m.cuenta?.nombre,
      Moneda_Original,
      Debe_Original: debeOrig,
      Haber_Original: haberOrig,
      debeBs: m.debeBs,
      haberBs: m.haberBs,
      debeUsd: m.debeUsd,
      haberUsd: m.haberUsd,
      Glosa_1: m.glosa1,
      Glosa_2: m.glosa2,
    };
  });

  return {
    id,
    version,
    fecha,
    tc,
    tipo,
    gestion: gestion || undefined,
    estado,
    glosa1: pickStr(d, 'Glosa_1', 'glosa1', 'Glosa', 'glosa') || undefined,
    glosa2: pickStr(d, 'Glosa_2', 'glosa2') || undefined,
    conciliado,
    gestionCerrada,
    automatico,
    editable: !conciliado && !gestionCerrada && !automatico,
    eliminable: !conciliado && !gestionCerrada && !automatico,
    duplicable: true,
    lineas,
  };
}

function resolveMovementOrigen(m: JoinedMovement): string {
  const fromAsiento = m.asientoRaw
    ? pickStrCI(m.asientoRaw, 'Origen', 'origen', 'Subtipo', 'subtipo')
    : '';
  const fromMov = pickStrCI(m.raw, 'Origen', 'origen', 'Subtipo', 'subtipo');
  return (fromAsiento || fromMov).trim().toUpperCase();
}

function stripLeadingAccountCode(name: string, codigo?: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '';
  if (codigo && trimmed.startsWith(`${codigo} — `)) {
    return trimmed.slice(codigo.length + 3).trim() || trimmed;
  }
  const match = trimmed.match(/^\d+(?:\.\d+)*\s*[—–-]\s*(.+)$/);
  return match ? match[1].trim() : trimmed;
}

export async function readHistoricalMovementLocal(
  movimientoId: string,
  tcVigenteInput?: number | null
): Promise<HistoricalMovementRecord | null> {
  if (!movimientoId) return null;
  const ds = await loadAccountingDatasetLocal();
  if (!ds.isV2) return null;

  const m = ds.movements.find(
    (item) =>
      item.id === movimientoId ||
      pickStrCI(item.raw, 'ID_Movimiento', 'idMovimiento', 'movimientoId', 'id') === movimientoId
  );
  if (!m) return null;

  if (resolveMovementOrigen(m) !== 'IMPORTACION') {
    return null;
  }

  const [rawAsientos, rawConcDetalles, rawIglesia] = await Promise.all([
    readSyncEntityRecords('asientos'),
    readSyncEntityRecords('conciliacionDetalle'),
    readSyncEntityRecords('iglesia'),
  ]);

  const asientoRec = rawAsientos.find((rec) => {
    const ref = pickStrCI(rec.datos, 'ID_Asiento', 'idAsiento', 'asientoId', 'id');
    return rec.id === m.asientoId || (ref && ref === m.asientoId);
  });
  const asientoDatos = asientoRec?.datos || m.asientoRaw || {};
  const rawVersion =
    pickNumCI(asientoDatos, 'Version', 'version') ??
    pickStrCI(asientoDatos, 'Version', 'version') ??
    asientoRec?.version ??
    1;
  const asientoVersion: string | number =
    typeof rawVersion === 'number'
      ? rawVersion
      : /^\d+$/.test(String(rawVersion).trim())
        ? Number(String(rawVersion).trim())
        : String(rawVersion).trim() || 1;

  const movFechaContable = pickDateIsoCI(
    m.raw,
    'Fecha_Contable',
    'fechaContable',
    'fecha_contable',
    'Fecha Contable'
  );
  const fecha = movFechaContable || m.fecha || '';

  const rawAccountName = pickStrCI(
    m.raw,
    'Nombre_ES',
    'nombreEs',
    'Nombre_Cuenta',
    'nombreCuenta',
    'cuentaNombre',
    'Nombre',
    'nombre',
    'Cuenta',
    'cuenta',
    'Detalle',
    'detalle'
  );
  const cuentaNombre =
    m.cuenta?.nombre || stripLeadingAccountCode(rawAccountName, m.cuenta?.codigo) || '—';

  const rawMon = pickStrCI(
    m.raw,
    'Moneda_Original',
    'monedaOriginal',
    'moneda_original',
    'Moneda',
    'moneda'
  ).toUpperCase();
  const monedaOriginal: CurrencyCode =
    rawMon === 'USD' || rawMon === 'US$'
      ? 'USD'
      : rawMon === 'BS'
        ? 'Bs'
        : m.cuenta?.isUsd
          ? 'USD'
          : 'Bs';

  const debeOriginal =
    pickNumCI(m.raw, 'Debe_Original', 'debeOriginal', 'debe_original') ??
    (monedaOriginal === 'USD' ? m.debeUsd : m.debeBs);
  const haberOriginal =
    pickNumCI(m.raw, 'Haber_Original', 'haberOriginal', 'haber_original') ??
    (monedaOriginal === 'USD' ? m.haberUsd : m.haberBs);

  const tcHistorico =
    pickNumCI(
      m.raw,
      'TC_Aplicado',
      'tcAplicado',
      'tc_aplicado',
      'TC_Historico',
      'tcHistorico',
      'TC',
      'tc',
      'Tipo_Cambio',
      'tipoCambio'
    ) ??
    (m.asientoRaw
      ? pickNumCI(m.asientoRaw, 'TC_Aplicado', 'tcAplicado', 'tc_aplicado', 'TC', 'tc', 'Tipo_Cambio', 'tipoCambio')
      : null) ??
    m.tc;

  const glosa1 =
    pickStrCI(m.raw, 'Glosa_1', 'glosa_1', 'glosa1', 'Glosa', 'glosa') ||
    (m.asientoRaw
      ? pickStrCI(m.asientoRaw, 'Glosa_1', 'glosa_1', 'glosa1', 'Glosa', 'glosa', 'Descripcion', 'descripcion')
      : '') ||
    m.glosa1;
  const glosa2 =
    pickStrCI(m.raw, 'Glosa_2', 'glosa_2', 'glosa2') ||
    (m.asientoRaw ? pickStrCI(m.asientoRaw, 'Glosa_2', 'glosa_2', 'glosa2', 'Referencia', 'referencia') : '') ||
    m.glosa2;

  const tcVigente =
    typeof tcVigenteInput === 'number' && Number.isFinite(tcVigenteInput) && tcVigenteInput > 0
      ? tcVigenteInput
      : ds.latestTc;
  const hasTcVigente = typeof tcVigente === 'number' && Number.isFinite(tcVigente) && tcVigente > 0;

  const gestionObj = m.gestion ? ds.gestionesById.get(m.gestion) : undefined;
  const gestionCerrada = Boolean(gestionObj?.cerrada);
  const yearFallback = (m.gestion || gestionObj?.nombre || fecha).match(/\b(20\d{2}|19\d{2})\b/)?.[1];
  const gestionFechaInicio =
    (gestionObj?.fechaInicio ? gestionObj.fechaInicio.slice(0, 10) : '') ||
    (yearFallback ? `${yearFallback}-01-01` : '');
  const gestionFechaFin =
    (gestionObj?.fechaFin ? gestionObj.fechaFin.slice(0, 10) : '') ||
    (yearFallback ? `${yearFallback}-12-31` : '');

  const conciliadoFromDetails = rawConcDetalles.some((cd) => {
    const cDatos = cd.datos;
    const ver = pickBoolCI(cDatos, 'verificado', 'Verificado', 'conciliado', 'Conciliado');
    if (ver === false) return false;
    const mRef = pickStrCI(cDatos, 'ID_Movimiento', 'idMovimiento', 'movimientoId', 'movimiento_id');
    const aRef = pickStrCI(cDatos, 'ID_Asiento', 'idAsiento', 'asientoId', 'asiento_id');
    return (mRef && mRef === m.id) || (!mRef && aRef && aRef === m.asientoId);
  });
  const conciliado =
    pickBoolCI(m.raw, 'Conciliado', 'conciliado') === true || conciliadoFromDetails;

  const vinculadoIglesiaFromRecords = rawIglesia.some((ig) => {
    const iDatos = ig.datos;
    const st = pickStrCI(iDatos, 'Estado', 'estado').toLowerCase();
    if (st === 'anulado' || st === 'eliminado' || st === 'inactivo') return false;
    const mRef = pickStrCI(iDatos, 'ID_Movimiento', 'idMovimiento', 'movimientoId', 'movimiento_id');
    const aRef = pickStrCI(iDatos, 'ID_Asiento', 'idAsiento', 'asientoId', 'asiento_id');
    return (mRef && mRef === m.id) || (!mRef && aRef && aRef === m.asientoId);
  });
  const vinculadoIglesia =
    pickBoolCI(
      m.raw,
      'Vinculado_Iglesia',
      'vinculadoIglesia',
      'Bloqueado_Iglesia',
      'bloqueadoIglesia'
    ) === true ||
    Boolean(pickStrCI(m.raw, 'ID_Iglesia', 'idIglesia', 'iglesiaId', 'Registro_Iglesia')) ||
    vinculadoIglesiaFromRecords;

  return {
    id: m.id,
    asientoId: m.asientoId,
    asientoVersion,
    origen: 'IMPORTACION',
    fecha,
    cuentaId: m.cuenta?.recordId || m.cuenta?.id || pickStrCI(m.raw, 'ID_Cuenta', 'idCuenta', 'cuentaId') || '',
    cuentaNombre,
    monedaOriginal,
    debeOriginal,
    haberOriginal,
    tc: tcHistorico,
    glosa1,
    glosa2,
    debeBs: m.debeBs,
    haberBs: m.haberBs,
    debeUsd: m.debeUsd,
    haberUsd: m.haberUsd,
    debeHoyBs: hasTcVigente ? round2(m.debeUsd * (tcVigente as number)) : null,
    haberHoyBs: hasTcVigente ? round2(m.haberUsd * (tcVigente as number)) : null,
    gestion: m.gestion || undefined,
    gestionFechaInicio: gestionFechaInicio || undefined,
    gestionFechaFin: gestionFechaFin || undefined,
    gestionCerrada,
    conciliado,
    vinculadoIglesia,
  };
}

// ============================================================================
// 10. CONCILIACIÓN BANCARIA (Local Preview, Running Balance & Detail Enrichment)
// ============================================================================

export interface LocalReconciliationRow {
  id: string;
  movimientoId: string;
  asientoId: string;
  origen?: string;
  fecha: string;
  glosa1: string;
  glosa2: string;
  debe: number;
  haber: number;
  saldoAcumulado: number;
  moneda: CurrencyCode;
  esAjusteTc: boolean;
}

export interface LocalReconciliationPreview {
  cuenta: AccountItem | null;
  moneda: CurrencyCode;
  saldoInicial: number;
  saldoFinal: number;
  rows: LocalReconciliationRow[];
}

function movementMatchesAccount(
  m: JoinedMovement,
  account: NormalizedAccount | null,
  rawCuentaKeys: string[]
): boolean {
  const keySet = new Set(
    rawCuentaKeys.map((k) => k.trim().toLowerCase()).filter(Boolean)
  );
  if (account) {
    if (account.recordId) keySet.add(account.recordId.trim().toLowerCase());
    if (account.id) keySet.add(account.id.trim().toLowerCase());
    if (account.codigo) keySet.add(account.codigo.trim().toLowerCase());
  }
  if (keySet.size === 0) return false;

  const movKeys = [
    m.cuenta?.recordId,
    m.cuenta?.id,
    m.cuenta?.codigo,
    m.cuentaKey,
    pickStrCI(m.raw, 'ID_Cuenta', 'idCuenta', 'cuentaId', 'Codigo', 'codigo', 'cuentaCodigo'),
  ]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim().toLowerCase());

  return movKeys.some((k) => keySet.has(k));
}

function resolveMovementAmountsForReconciliation(
  m: JoinedMovement,
  moneda: CurrencyCode
): { debe: number; haber: number; skipForCurrency: boolean } {
  const rawMon = pickStrCI(
    m.raw,
    'Moneda_Original',
    'monedaOriginal',
    'moneda_original',
    'Moneda',
    'moneda'
  ).toUpperCase();

  if (moneda === 'USD') {
    let debe = m.debeUsd;
    let haber = m.haberUsd;
    if (debe === 0 && haber === 0 && (rawMon === 'USD' || rawMon === 'US$')) {
      debe = pickNumCI(m.raw, 'Debe_Original', 'debeOriginal', 'debe_original') ?? 0;
      haber = pickNumCI(m.raw, 'Haber_Original', 'haberOriginal', 'haber_original') ?? 0;
    }
    // For USD accounts, strictly exclude Ajuste_TC / FX valuation movements that only adjust Bs
    const isZeroUsdFx = Math.abs(debe) < 0.0001 && Math.abs(haber) < 0.0001;
    return {
      debe,
      haber,
      skipForCurrency: m.esAjusteTc || isZeroUsdFx,
    };
  }

  let debe = m.debeBs;
  let haber = m.haberBs;
  if (debe === 0 && haber === 0 && rawMon === 'BS') {
    debe = pickNumCI(m.raw, 'Debe_Original', 'debeOriginal', 'debe_original') ?? 0;
    haber = pickNumCI(m.raw, 'Haber_Original', 'haberOriginal', 'haber_original') ?? 0;
  }
  const isZeroBs = Math.abs(debe) < 0.0001 && Math.abs(haber) < 0.0001;
  return {
    debe,
    haber,
    skipForCurrency: isZeroBs,
  };
}

function computePreviewFromDataset(
  ds: AccountingDataset,
  cuentaKeys: string[],
  fechaDesde?: string,
  fechaHasta?: string,
  monedaOverride?: CurrencyCode
): LocalReconciliationPreview {
  let account: NormalizedAccount | null = null;
  for (const key of cuentaKeys) {
    const trimmed = key.trim();
    if (!trimmed) continue;
    account = ds.accountsByKey.get(trimmed) || ds.accountsByKey.get(trimmed.toLowerCase()) || null;
    if (account) break;
  }

  const moneda: CurrencyCode = monedaOverride || (account?.isUsd ? 'USD' : 'Bs');
  const sign = account?.nature === 'acreedora' ? -1 : 1;
  const desdeIso = parseIsoDateSafe(fechaDesde) || '';
  const hastaIso = parseIsoDateSafe(fechaHasta) || '';

  let saldoInicialRaw = 0;
  const periodMovs: Array<{ m: JoinedMovement; debe: number; haber: number }> = [];

  for (const m of ds.movements) {
    if (isRedundantApertura(m, ds)) continue;
    if (!movementMatchesAccount(m, account, cuentaKeys)) continue;

    const { debe, haber, skipForCurrency } = resolveMovementAmountsForReconciliation(m, moneda);
    if (skipForCurrency) continue;

    if (desdeIso && m.fecha && m.fecha < desdeIso) {
      saldoInicialRaw += sign * (debe - haber);
    } else if (!hastaIso || !m.fecha || m.fecha <= hastaIso) {
      periodMovs.push({ m, debe, haber });
    }
  }

  periodMovs.sort((a, b) => {
    const f = a.m.fecha.localeCompare(b.m.fecha);
    if (f !== 0) return f;
    const aCmp = a.m.asientoId.localeCompare(b.m.asientoId, undefined, { numeric: true });
    if (aCmp !== 0) return aCmp;
    return a.m.orden - b.m.orden;
  });

  let running = saldoInicialRaw;
  const rows: LocalReconciliationRow[] = periodMovs.map(({ m, debe, haber }) => {
    running += sign * (debe - haber);
    const origen = resolveMovementOrigen(m);
    return {
      id: m.id,
      movimientoId: m.id,
      asientoId: m.asientoId,
      origen: origen || undefined,
      fecha: m.fecha,
      glosa1: m.glosa1,
      glosa2: m.glosa2,
      debe: round2(debe),
      haber: round2(haber),
      saldoAcumulado: round2(running),
      moneda,
      esAjusteTc: m.esAjusteTc,
    };
  });

  return {
    cuenta: account,
    moneda,
    saldoInicial: round2(saldoInicialRaw),
    saldoFinal: round2(running),
    rows,
  };
}

export async function computeLocalReconciliationPreview(params: {
  cuentaIdOrCode: string;
  fechaDesde?: string;
  fechaHasta?: string;
}): Promise<LocalReconciliationPreview> {
  const ds = await loadAccountingDatasetLocal();
  if (!ds.isV2 || !params.cuentaIdOrCode) {
    return {
      cuenta: null,
      moneda: 'Bs',
      saldoInicial: 0,
      saldoFinal: 0,
      rows: [],
    };
  }
  return computePreviewFromDataset(
    ds,
    [params.cuentaIdOrCode],
    params.fechaDesde,
    params.fechaHasta
  );
}

export interface EnrichedConciliacionResult {
  moneda: CurrencyCode;
  account: AccountItem | null;
  saldoInicial: number;
  saldoLibros: number;
  saldoFinal: number;
  detalles: ConciliacionDetalleItem[];
  fromLocalFallback: boolean;
  localDriftDetected: boolean;
  localSaldoLibros: number | null;
}

export async function enrichConciliacionViewData(params: {
  conciliacion: ConciliacionItem;
  detalles: ConciliacionDetalleItem[];
}): Promise<EnrichedConciliacionResult> {
  const { conciliacion, detalles } = params;
  const ds = await loadAccountingDatasetLocal();

  const keys = [
    conciliacion.cuentaId || '',
    conciliacion.cuentaCodigo || '',
    conciliacion.cuentaNombre || '',
  ].filter(Boolean);

  let account: NormalizedAccount | null = null;
  if (ds.isV2) {
    for (const k of keys) {
      account = ds.accountsByKey.get(k) || ds.accountsByKey.get(k.toLowerCase()) || null;
      if (account) break;
    }
  }

  const headerMoneda: CurrencyCode =
    conciliacion.moneda === 'USD'
      ? 'USD'
      : conciliacion.moneda === 'Bs'
        ? 'Bs'
        : account?.isUsd
          ? 'USD'
          : 'Bs';

  const fechaDesde = conciliacion.fechaDesde || '';
  const fechaHasta = conciliacion.fechaHasta || conciliacion.fechaCorte || conciliacion.fecha || '';

  const localPreview =
    ds.isV2 && keys.length > 0 && fechaHasta
      ? computePreviewFromDataset(ds, keys, fechaDesde, fechaHasta, headerMoneda)
      : null;

  const saldoInicial =
    conciliacion.saldoInicial !== null && conciliacion.saldoInicial !== undefined
      ? round2(conciliacion.saldoInicial)
      : localPreview
        ? localPreview.saldoInicial
        : 0;

  const movById = new Map<string, JoinedMovement>();
  if (ds.isV2) {
    for (const m of ds.movements) {
      movById.set(m.id, m);
    }
  }

  // Fallback to local movements if detail list has not yet been fetched/cached from server
  if (detalles.length === 0 && localPreview && localPreview.rows.length > 0) {
    const fallbackDetails: ConciliacionDetalleItem[] = localPreview.rows.map((r) => ({
      id: `${conciliacion.id}::${r.movimientoId}`,
      rawId: r.movimientoId,
      conciliacionId: conciliacion.id,
      movimientoId: r.movimientoId,
      asientoId: r.asientoId,
      origen: r.origen,
      fecha: r.fecha,
      glosa: r.glosa1 || r.glosa2 || undefined,
      glosa1: r.glosa1,
      glosa2: r.glosa2,
      debe: r.debe,
      haber: r.haber,
      saldoAcumulado: r.saldoAcumulado,
      moneda: r.moneda,
      verificado: false,
      requerido: true,
      esAjusteTc: false,
    }));
    const saldoLibros =
      conciliacion.saldoLibros !== null && conciliacion.saldoLibros !== undefined
        ? round2(conciliacion.saldoLibros)
        : localPreview.saldoFinal;
    return {
      moneda: headerMoneda,
      account,
      saldoInicial,
      saldoLibros,
      saldoFinal: localPreview.saldoFinal,
      detalles: fallbackDetails,
      fromLocalFallback: true,
      localDriftDetected: false,
      localSaldoLibros: localPreview.saldoFinal,
    };
  }

  const sign = account?.nature === 'acreedora' ? -1 : 1;

  const filtered = detalles.filter((d) => {
    const mov =
      (d.movimientoId ? movById.get(d.movimientoId) : undefined) ||
      (d.rawId ? movById.get(d.rawId) : undefined);
    const isFx = Boolean(d.esAjusteTc || mov?.esAjusteTc);
    if (headerMoneda === 'USD' && isFx) {
      return false;
    }
    if (headerMoneda === 'USD' && mov) {
      const { skipForCurrency } = resolveMovementAmountsForReconciliation(mov, 'USD');
      if (skipForCurrency) return false;
    }
    return true;
  });

  const enriched = filtered.map((d) => {
    const mov =
      (d.movimientoId ? movById.get(d.movimientoId) : undefined) ||
      (d.rawId ? movById.get(d.rawId) : undefined);

    const movFechaContable = mov
      ? pickDateIsoCI(mov.raw, 'Fecha_Contable', 'fechaContable', 'fecha_contable', 'Fecha Contable')
      : '';
    const nestedFechaContable = d.movimiento
      ? pickDateIsoCI(d.movimiento, 'Fecha_Contable', 'fechaContable', 'fecha_contable', 'Fecha Contable')
      : '';
    const resolvedFecha = movFechaContable || nestedFechaContable || d.fecha || mov?.fecha || undefined;

    const resolvedDebe =
      d.debe !== null && d.debe !== undefined
        ? round2(d.debe)
        : mov
          ? round2(resolveMovementAmountsForReconciliation(mov, headerMoneda).debe)
          : d.monto !== null && d.monto !== undefined && d.monto > 0
            ? round2(d.monto)
            : 0;
    const resolvedHaber =
      d.haber !== null && d.haber !== undefined
        ? round2(d.haber)
        : mov
          ? round2(resolveMovementAmountsForReconciliation(mov, headerMoneda).haber)
          : d.monto !== null && d.monto !== undefined && d.monto < 0
            ? round2(Math.abs(d.monto))
            : 0;

    const glosa1 = d.glosa1 || mov?.glosa1 || d.glosa || undefined;
    const glosa2 = d.glosa2 || mov?.glosa2 || undefined;

    return {
      ...d,
      movimientoId: d.movimientoId || mov?.id || d.rawId,
      asientoId: d.asientoId || mov?.asientoId,
      origen: d.origen || (mov ? resolveMovementOrigen(mov) || undefined : undefined),
      fecha: resolvedFecha,
      glosa1,
      glosa2,
      glosa: glosa1 || glosa2 || d.glosa,
      debe: resolvedDebe,
      haber: resolvedHaber,
      moneda: d.moneda || headerMoneda,
      requerido: d.requerido !== false,
      esAjusteTc: Boolean(d.esAjusteTc || mov?.esAjusteTc),
    } as ConciliacionDetalleItem;
  });

  enriched.sort((a, b) => {
    const f = String(a.fecha || '').localeCompare(String(b.fecha || ''));
    if (f !== 0) return f;
    return String(a.asientoId || a.movimientoId || a.id).localeCompare(
      String(b.asientoId || b.movimientoId || b.id),
      undefined,
      { numeric: true }
    );
  });

  let running = saldoInicial;
  const withRunning = enriched.map((d) => {
    const debe = d.debe ?? 0;
    const haber = d.haber ?? 0;
    running += sign * (debe - haber);
    const computedRunning = round2(running);
    return {
      ...d,
      saldoAcumulado:
        d.saldoAcumulado !== null && d.saldoAcumulado !== undefined
          ? round2(d.saldoAcumulado)
          : computedRunning,
    };
  });

  const computedSaldoFinal = round2(running);
  const saldoLibros =
    conciliacion.saldoLibros !== null && conciliacion.saldoLibros !== undefined
      ? round2(conciliacion.saldoLibros)
      : computedSaldoFinal;

  let localDriftDetected = false;
  if (localPreview && !conciliacion.cerrada) {
    if (Math.abs(localPreview.saldoFinal - saldoLibros) > 0.015) {
      localDriftDetected = true;
    } else if (localPreview.rows.length !== withRunning.length) {
      localDriftDetected = true;
    }
  }

  return {
    moneda: headerMoneda,
    account,
    saldoInicial,
    saldoLibros,
    saldoFinal: withRunning.length > 0 ? (withRunning[withRunning.length - 1].saldoAcumulado ?? computedSaldoFinal) : saldoInicial,
    detalles: withRunning,
    fromLocalFallback: false,
    localDriftDetected,
    localSaldoLibros: localPreview ? localPreview.saldoFinal : null,
  };
}

// ============================================================================
// 11. EXPORTACIÓN EXCEL (Consistencia Local, Libro Mayor múltiple y Resumen)
// ============================================================================

export interface LocalExportConsistencyStatus {
  consistent: boolean;
  isV2: boolean;
  initialSyncCompleted: boolean;
  lastSyncAt: string | null;
  generalRevision: string | null;
  latestTc: number | null;
  pendingEntityRefresh: string[];
  reason: string | null;
}

export async function getLocalExportConsistencyStatus(): Promise<LocalExportConsistencyStatus> {
  const status = await getVaultStatus();
  if (!status.hasVault || status.locked) {
    return {
      consistent: false,
      isV2: false,
      initialSyncCompleted: false,
      lastSyncAt: status.lastSyncAt,
      generalRevision: status.generalRevision,
      latestTc: null,
      pendingEntityRefresh: status.pendingEntityRefresh,
      reason: 'LOCKED',
    };
  }
  const ds = await loadAccountingDatasetLocal();
  const hasAnyData =
    ds.accounts.length > 0 || ds.movements.length > 0 || status.initialSyncCompleted;
  const consistent =
    hasAnyData &&
    ds.isV2 &&
    status.pendingEntityRefresh.length === 0;

  let reason: string | null = null;
  if (!hasAnyData || !ds.isV2) {
    reason = 'NO_SYNCED_DATA';
  } else if (status.pendingEntityRefresh.length > 0) {
    reason = 'INCOMPLETE_SYNC';
  }

  return {
    consistent,
    isV2: ds.isV2,
    initialSyncCompleted: status.initialSyncCompleted,
    lastSyncAt: status.lastSyncAt,
    generalRevision: status.generalRevision,
    latestTc: ds.latestTc,
    pendingEntityRefresh: status.pendingEntityRefresh,
    reason,
  };
}

export function expandMonthlyResultsRows(
  data: MonthlyResultsData | null,
  gestion: string,
  gestiones: GestionItem[] = []
): MonthlyResultRow[] {
  const rawRows = data?.meses || [];
  const byMes = new Map<string, MonthlyResultRow>();
  for (const row of rawRows) {
    if (row.mes) {
      byMes.set(row.mes, row);
    }
  }

  const allMode = !gestion || isAllGestiones(gestion);
  const yearsSet = new Set<string>();

  if (!allMode) {
    const gObj = gestiones.find((g) => g.id === gestion || g.nombre === gestion);
    const yr =
      gestion.match(/\b(20\d{2}|19\d{2})\b/)?.[1] ||
      gObj?.fechaInicio?.match(/\b(20\d{2}|19\d{2})\b/)?.[1] ||
      gObj?.nombre?.match(/\b(20\d{2}|19\d{2})\b/)?.[1];
    if (yr) {
      yearsSet.add(yr);
    }
  } else {
    for (const g of gestiones) {
      const yr =
        g.id.match(/\b(20\d{2}|19\d{2})\b/)?.[1] ||
        g.fechaInicio?.match(/\b(20\d{2}|19\d{2})\b/)?.[1] ||
        g.nombre?.match(/\b(20\d{2}|19\d{2})\b/)?.[1];
      if (yr) yearsSet.add(yr);
    }
    for (const row of rawRows) {
      const yr = row.mes.match(/^(\d{4})-\d{2}$/)?.[1];
      if (yr) yearsSet.add(yr);
    }
  }

  if (yearsSet.size === 0) {
    return [...rawRows].sort((a, b) => a.mes.localeCompare(b.mes));
  }

  const years = Array.from(yearsSet).sort();
  const expanded: MonthlyResultRow[] = [];
  for (const yr of years) {
    for (let m = 1; m <= 12; m++) {
      const key = `${yr}-${String(m).padStart(2, '0')}`;
      const found = byMes.get(key);
      if (found) {
        expanded.push(found);
      } else {
        expanded.push({
          mes: key,
          ingresosBs: 0,
          gastosBs: 0,
          resultadoBs: 0,
          ingresosUsd: 0,
          gastosUsd: 0,
          resultadoUsd: 0,
        });
      }
    }
  }

  for (const row of rawRows) {
    if (!/^\d{4}-\d{2}$/.test(row.mes)) {
      expanded.push(row);
    }
  }

  return expanded;
}

export interface MultiAccountLedgerItem {
  account: AccountItem;
  ledger: LedgerData;
}

export async function computeAllLedgersForExportLocal(
  gestion: string,
  tcVigenteOverride?: number | null
): Promise<MultiAccountLedgerItem[]> {
  const ds = await loadAccountingDatasetLocal();
  if (!ds.isV2) return [];

  const imputable = ds.accounts
    .filter((a) => !a.esGrupo && a.permiteMovimientos !== false && a.imputable !== false)
    .sort((a, b) => (a.codigo || '').localeCompare(b.codigo || '', undefined, { numeric: true }));

  const out: MultiAccountLedgerItem[] = [];
  for (const acc of imputable) {
    const ledger = computeLedgerFromDataset(ds, gestion, acc.codigo || acc.recordId, {
      tcVigente: tcVigenteOverride,
    });
    const hasMovs = (ledger.movimientos?.length ?? 0) > 0;
    const hasOpening =
      Math.abs(ledger.saldoInicialBs ?? 0) >= 0.005 ||
      Math.abs(ledger.saldoInicialUsd ?? 0) >= 0.005;
    const hasClosing =
      Math.abs(ledger.saldoFinalBs ?? 0) >= 0.005 ||
      Math.abs(ledger.saldoFinalUsd ?? 0) >= 0.005;
    if (hasMovs || hasOpening || hasClosing) {
      out.push({ account: acc, ledger });
    }
  }

  return out;
}

export interface ConciliacionExportEntry {
  conciliacion: ConciliacionItem;
  enriched: EnrichedConciliacionResult;
}

export async function computeAllConciliacionesForExportLocal(
  gestion: string
): Promise<ConciliacionExportEntry[]> {
  const list = await readConciliacionesLocal(gestion);
  const out: ConciliacionExportEntry[] = [];
  for (const c of list) {
    const detalles = await readConciliacionDetallesLocal(c.id);
    const enriched = await enrichConciliacionViewData({ conciliacion: c, detalles });
    out.push({ conciliacion: c, enriched });
  }
  return out;
}

export interface CompleteAccountingExportBundle {
  consistency: LocalExportConsistencyStatus;
  gestion: string;
  tcVigente: number | null;
  gestiones: GestionItem[];
  accounts: AccountItem[];
  diario: JournalRow[];
  mayores: MultiAccountLedgerItem[];
  resultados: IncomeStatementData | null;
  balance: BalanceSheetData | null;
  comprobacion: TrialBalanceData | null;
  mensuales: MonthlyResultsData | null;
  mensualesRows: MonthlyResultRow[];
  iglesia: ChurchViewData;
  conciliaciones: ConciliacionExportEntry[];
}

export async function collectCompleteExportDataLocal(
  gestion: string,
  activeGestionOverride?: string,
  tcVigenteOverride?: number | null
): Promise<CompleteAccountingExportBundle> {
  const [consistency, ds] = await Promise.all([
    getLocalExportConsistencyStatus(),
    loadAccountingDatasetLocal(),
  ]);

  const effectiveTc =
    typeof tcVigenteOverride === 'number' && Number.isFinite(tcVigenteOverride) && tcVigenteOverride > 0
      ? tcVigenteOverride
      : consistency.latestTc ?? ds.latestTc;

  const [
    diario,
    mayores,
    resRes,
    balRes,
    compRes,
    menRes,
    iglesia,
    conciliaciones,
  ] = await Promise.all([
    computeLibroDiarioLocal({
      gestion: gestion || undefined,
      tcVigente: effectiveTc,
    }),
    computeAllLedgersForExportLocal(gestion || '', effectiveTc),
    computeEstadoResultadosLocal(gestion || ''),
    computeBalanceGeneralLocal(gestion || '', effectiveTc),
    computeBalanceComprobacionLocal(gestion || ''),
    computeResultadosMensualesLocal(gestion || ''),
    computeChurchModuleLocal(gestion || '', activeGestionOverride, effectiveTc),
    computeAllConciliacionesForExportLocal(gestion || ''),
  ]);

  const mensualesRows = expandMonthlyResultsRows(menRes.data, gestion || '', ds.gestiones);

  return {
    consistency,
    gestion,
    tcVigente: effectiveTc,
    gestiones: ds.gestiones,
    accounts: ds.accounts,
    diario,
    mayores,
    resultados: resRes.data,
    balance: balRes.data,
    comprobacion: compRes.data,
    mensuales: menRes.data,
    mensualesRows,
    iglesia,
    conciliaciones,
  };
}



