import type {
  AccountItem,
  AsientoDetailRecord,
  BalanceSheetData,
  ChurchObligationItem,
  ChurchRecordItem,
  ChurchSummaryData,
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
} from './normalizers';
import {
  getVaultStatus,
  readActiveGestionLocal,
  readCachedReportLocal,
  readConfigLocal,
  readIglesiaObligationsLocal,
  readIglesiaRecordsLocal,
  readIglesiaSummaryLocal,
  readLegacyMovimientosLocal,
  readSyncEntityRecords,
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
  orden: number;
  raw: Record<string, unknown>;
  asientoRaw?: Record<string, unknown>;
}

interface AccountingDataset {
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

function resolveEffectiveTc(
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

async function loadAccountingDatasetLocal(): Promise<AccountingDataset> {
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

    const esCierre =
      pickBoolCI(d, 'Es_Cierre', 'es_cierre', 'esCierre') === true ||
      tipoField === 'cierre' ||
      origenField === 'cierre' ||
      tipoField.includes('asiento_cierre') ||
      origenField.includes('asiento_cierre') ||
      tipoField.includes('cierre_gestion') ||
      origenField.includes('cierre_gestion');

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

    const esCierre =
      Boolean(parentAsiento?.esCierre) ||
      pickBoolCI(d, 'Es_Cierre', 'es_cierre', 'esCierre') === true ||
      movTipoField === 'cierre' ||
      movOrigenField === 'cierre' ||
      movTipoField.includes('asiento_cierre') ||
      movOrigenField.includes('asiento_cierre') ||
      movTipoField.includes('cierre_gestion') ||
      movOrigenField.includes('cierre_gestion');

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

  let saldoInicialBs = 0;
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
          saldoInicialBs += signFor(m.debeBs, m.haberBs);
          if (!m.esAjusteTc) {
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
          saldoInicialBs += signFor(m.debeBs, m.haberBs);
          if (!m.esAjusteTc) {
            saldoInicialUsd += signFor(m.debeUsd, m.haberUsd);
          }
        }
      }
    } else {
      if (filters?.desde && m.fecha && m.fecha < filters.desde) {
        saldoInicialBs += signFor(m.debeBs, m.haberBs);
        if (!m.esAjusteTc) {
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

  let runningHistBs = saldoInicialBs;
  let runningUsd = saldoInicialUsd;
  let explicitFxAdjustmentBs = 0;

  const ledgerRows: LedgerRow[] = periodMovs.map((m) => {
    const deltaBs = signFor(m.debeBs, m.haberBs);
    const deltaUsd = m.esAjusteTc ? 0 : signFor(m.debeUsd, m.haberUsd);
    runningHistBs += deltaBs;
    runningUsd += deltaUsd;
    if (m.esAjusteTc) {
      explicitFxAdjustmentBs += deltaBs;
    }

    const rowSaldoBs = round2(runningHistBs);
    const rowSaldoHoyBs =
      account?.isUsd && account.actualizaTc && effectiveTc
        ? round2(runningUsd * effectiveTc)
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

  const saldoHistoricoBs = round2(runningHistBs);
  const saldoFinalUsd = round2(runningUsd);
  const usesAutoFx = Boolean(account?.isUsd && account.actualizaTc && effectiveTc);
  const saldoFinalBs = usesAutoFx ? round2(runningUsd * (effectiveTc as number)) : saldoHistoricoBs;
  // Avoid double-counting FX adjustments already recorded in explicit FX movements
  const rawFxDiff = usesAutoFx ? round2(saldoFinalBs - saldoHistoricoBs) : 0;
  const diferenciaCambioBs = usesAutoFx ? round2(rawFxDiff) : round2(explicitFxAdjustmentBs);

  const localLedger: LedgerData = {
    cuenta: account || accountKey,
    saldoInicialBs: round2(saldoInicialBs),
    saldoInicialUsd: round2(saldoInicialUsd),
    saldoFinalBs,
    saldoFinalUsd,
    saldoHistoricoBs,
    diferenciaCambioBs,
    movimientos: ledgerRows,
  };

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

export async function computeEstadoResultadosLocal(
  gestion: string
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

  const ingBalances = new Map<string, { bs: number; usd: number }>();
  const gasBalances = new Map<string, { bs: number; usd: number }>();

  for (const m of ds.movements) {
    if (!allMode && !matchesGestion(m.gestion, m.fecha, gestion, ds.gestionesById)) continue;
    // Exclude closing entries so closed fiscal years keep their real revenue & expense totals
    if (m.esCierre) continue;
    const acc = m.cuenta;
    if (!acc) continue;
    const key = acc.recordId || acc.codigo;
    if (acc.category === 'ingreso') {
      const cur = ingBalances.get(key) || { bs: 0, usd: 0 };
      cur.bs += m.haberBs - m.debeBs;
      cur.usd += m.haberUsd - m.debeUsd;
      ingBalances.set(key, cur);
    } else if (acc.category === 'gasto') {
      const cur = gasBalances.get(key) || { bs: 0, usd: 0 };
      cur.bs += m.debeBs - m.haberBs;
      cur.usd += m.debeUsd - m.haberUsd;
      gasBalances.set(key, cur);
    }
  }

  const ingresosAccounts = ds.accounts.filter((a) => a.category === 'ingreso');
  const gastosAccounts = ds.accounts.filter((a) => a.category === 'gasto');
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

  const localData: IncomeStatementData = {
    ingresos: ingresosNodes,
    gastos: gastosNodes,
    totalIngresosBs: ingTotals.bs,
    totalIngresosUsd: ingTotals.usd,
    totalGastosBs: gasTotals.bs,
    totalGastosUsd: gasTotals.usd,
    resultadoBs: round2(ingTotals.bs - gasTotals.bs),
    resultadoUsd: round2(ingTotals.usd - gasTotals.usd),
  };

  if (official) {
    const exactMatch =
      approxEqual(localData.totalIngresosBs, official.totalIngresosBs) &&
      approxEqual(localData.totalIngresosUsd, official.totalIngresosUsd) &&
      approxEqual(localData.totalGastosBs, official.totalGastosBs) &&
      approxEqual(localData.totalGastosUsd, official.totalGastosUsd) &&
      approxEqual(localData.resultadoBs, official.resultadoBs) &&
      approxEqual(localData.resultadoUsd, official.resultadoUsd);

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
// 4. BALANCE GENERAL (Real Plan de Cuentas hierarchy + valuation rules)
// ============================================================================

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

  // Apply currency valuation rules BEFORE grouping & calculating subtotals
  const evaluatedBalances = new Map<string, { bs: number; usd: number }>();
  for (const acc of ds.accounts) {
    const raw =
      bsBalances.get(acc.recordId) ||
      (acc.id ? bsBalances.get(acc.id) : undefined) ||
      bsBalances.get(acc.codigo);
    if (!raw) continue;

    let bsVal: number;
    let usdVal: number;

    if (!acc.isUsd) {
      // Accounts with original currency Bs: preserve accumulated Bs; compute USD = Bs / valuation TC from unrounded total (0 if Bs === 0)
      bsVal = normalizeZero(round2(raw.bsHist));
      usdVal =
        Math.abs(bsVal) < 0.005
          ? 0
          : effectiveTc !== null && effectiveTc > 0
            ? normalizeZero(round2(raw.bsHist / effectiveTc))
            : normalizeZero(round2(raw.usd));
    } else if (acc.actualizaTc) {
      // USD accounts with FX valuation enabled: preserve USD; compute Bs = USD * valuation TC from unrounded USD total
      usdVal = normalizeZero(round2(raw.usd));
      bsVal =
        Math.abs(usdVal) < 0.005
          ? 0
          : effectiveTc !== null && effectiveTc > 0
            ? normalizeZero(round2(raw.usd * effectiveTc))
            : normalizeZero(round2(raw.bsHist));
    } else {
      // USD accounts with automatic FX valuation disabled: keep historical Bs and USD as recorded
      bsVal = normalizeZero(round2(raw.bsHist));
      usdVal = normalizeZero(round2(raw.usd));
    }

    const entry = { bs: bsVal, usd: usdVal };
    evaluatedBalances.set(acc.recordId, entry);
    if (acc.id) evaluatedBalances.set(acc.id, entry);
    if (acc.codigo) evaluatedBalances.set(acc.codigo, entry);
  }

  const allActivoTree = unwrapCategoryContainer(
    buildCategoryAccountTree(
      ds.accounts.filter((a) => a.category === 'activo'),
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
      ds.accounts.filter((a) => a.category === 'pasivo'),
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

  const rawResultadosPorGestion = Array.from(annualAccountNets.entries())
    .sort(([a], [b]) => {
      const ra = resolveGestionRank(a, '', ds.gestionRankById) ?? 0;
      const rb = resolveGestionRank(b, '', ds.gestionRankById) ?? 0;
      return ra !== rb ? ra - rb : a.localeCompare(b);
    })
    .map(([gKey, perAcc]) => {
      let ingBs = 0;
      let ingUsd = 0;
      let gasBs = 0;
      let gasUsd = 0;
      for (const item of perAcc.values()) {
        if (item.cat === 'ingreso') {
          ingBs += item.bs;
          ingUsd += item.usd;
        } else {
          gasBs += item.bs;
          gasUsd += item.usd;
        }
      }
      const montoBs = normalizeZero(round2(ingBs - gasBs));
      const histUsd = normalizeZero(round2(ingUsd - gasUsd));
      const gRowObj = ds.gestionesById.get(gKey);
      const rowTc = gRowObj?.cerrada ? resolveEffectiveTc(ds, gKey, tcVigenteOverride) : effectiveTc;
      const montoUsd =
        Math.abs(montoBs) < 0.005
          ? 0
          : rowTc !== null && rowTc > 0
            ? normalizeZero(round2(montoBs / rowTc))
            : histUsd;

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
          Math.abs(item.histUsd) <= 0.004
        )
    )
    .map(({ gestion: gName, montoBs, montoUsd }) => ({
      gestion: gName,
      montoBs,
      montoUsd,
    }));

  const patrimonioUnwrapped = unwrapCategoryContainer(
    buildCategoryAccountTree(
      ds.accounts.filter((a) => a.category === 'patrimonio'),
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
  const diferenciaCuadreBs = normalizeZero(round2(totalActivosBs - totalPasivosPatrimonioBs));
  const diferenciaCuadreUsd = normalizeZero(round2(totalActivosUsd - totalPasivosPatrimonioUsd));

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
    tcUtilizado: effectiveTc,
  };

  if (official) {
    const exactMatch =
      approxEqual(localBalance.totalActivosBs, official.totalActivosBs) &&
      approxEqual(localBalance.totalActivosUsd, official.totalActivosUsd) &&
      approxEqual(localBalance.totalPasivosBs, official.totalPasivosBs) &&
      approxEqual(localBalance.totalPasivosUsd, official.totalPasivosUsd) &&
      approxEqual(localBalance.totalPatrimonioBs, official.totalPatrimonioBs) &&
      approxEqual(localBalance.totalPatrimonioUsd, official.totalPatrimonioUsd);

    return {
      data: localBalance,
      validation: exactMatch ? 'verified' : 'pending_validation',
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
    const cur = accTotals.get(acc.codigo) || { acc, debeBs: 0, haberBs: 0, debeUsd: 0, haberUsd: 0 };
    cur.debeBs += m.debeBs;
    cur.haberBs += m.haberBs;
    cur.debeUsd += m.debeUsd;
    cur.haberUsd += m.haberUsd;
    accTotals.set(acc.codigo, cur);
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
      return {
        cuentaId: acc.recordId,
        codigo: acc.codigo,
        nombre: acc.nombre,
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

  for (const m of ds.movements) {
    if (!allMode && !matchesGestion(m.gestion, m.fecha, gestion, ds.gestionesById)) continue;
    if (m.esCierre) continue;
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

  const localData: MonthlyResultsData = {
    meses,
    totalIngresosBs: round2(meses.reduce((s, r) => s + r.ingresosBs, 0)),
    totalGastosBs: round2(meses.reduce((s, r) => s + r.gastosBs, 0)),
    totalResultadoBs: round2(meses.reduce((s, r) => s + r.resultadoBs, 0)),
    totalIngresosUsd: round2(meses.reduce((s, r) => s + r.ingresosUsd, 0)),
    totalGastosUsd: round2(meses.reduce((s, r) => s + r.gastosUsd, 0)),
    totalResultadoUsd: round2(meses.reduce((s, r) => s + r.resultadoUsd, 0)),
  };

  if (official) {
    const exactMatch =
      approxEqual(localData.totalIngresosBs, official.totalIngresosBs) &&
      approxEqual(localData.totalGastosBs, official.totalGastosBs) &&
      approxEqual(localData.totalResultadoBs, official.totalResultadoBs);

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
  totalPendienteBs: number | null;
  totalPendienteUsd: number | null;
  effectiveSummaryGestion: string;
  isHistoricalGestion: boolean;
  validation: ReportValidationState;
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

export async function computeChurchModuleLocal(
  gestion: string,
  activeGestionOverride?: string,
  tcVigenteOverride?: number | null
): Promise<ChurchViewData> {
  const allMode = isAllGestiones(gestion);

  const [ds, storedActiveGestion, rawGlobalObligations, allLocalRecords, configData] = await Promise.all([
    loadAccountingDatasetLocal(),
    readActiveGestionLocal(),
    readIglesiaObligationsLocal(),
    readIglesiaRecordsLocal(),
    readConfigLocal(),
  ]);

  const effectiveTc =
    typeof tcVigenteOverride === 'number' && Number.isFinite(tcVigenteOverride) && tcVigenteOverride > 0
      ? tcVigenteOverride
      : ds.latestTc;

  const fallbackDatasetActive =
    ds.gestiones.find((g) => g.activa)?.id ||
    [...ds.gestiones].sort((a, b) => String(b.id).localeCompare(String(a.id)))[0]?.id ||
    '';

  const resolvedActiveGestion =
    (activeGestionOverride && !isAllGestiones(activeGestionOverride) ? activeGestionOverride : '') ||
    (storedActiveGestion && !isAllGestiones(storedActiveGestion) ? storedActiveGestion : '') ||
    fallbackDatasetActive;

  const summaryTargetGestion = allMode ? resolvedActiveGestion : gestion;
  const yrMatch = summaryTargetGestion.match(/\b(20\d{2}|19\d{2})\b/);
  const targetYear = yrMatch ? Number(yrMatch[1]) : null;

  const officialSummary = summaryTargetGestion
    ? await readIglesiaSummaryLocal(summaryTargetGestion, resolvedActiveGestion)
    : await readIglesiaSummaryLocal(gestion, resolvedActiveGestion);

  const targetRecords = summaryTargetGestion
    ? allLocalRecords.filter((rec) => {
        if (!rec.gestion && !rec.fecha) return allMode;
        return matchesGestion(rec.gestion || '', rec.fecha || '', summaryTargetGestion, ds.gestionesById);
      })
    : allLocalRecords;

  const records = (allMode ? allLocalRecords : targetRecords).map((rec) => ({
    ...rec,
    montoUsd: resolveUsdWithTc(rec.montoBs, rec.montoUsd, effectiveTc),
    baseUsd: resolveUsdWithTc(rec.baseBs, rec.baseUsd, effectiveTc),
  }));

  // Separate prior-year obligation payments, liability transfers, discounts & aportes for target gestión
  let localPriorPaymentsBs = 0;
  let localPriorPaymentsUsd = 0;
  let localTransferredBs = 0;
  let localTransferredUsd = 0;
  let localAportesBs = 0;
  let localAportesUsd = 0;
  let localDescuentosBs = 0;
  let localDescuentosUsd = 0;
  let localIngresosRecBs = 0;
  let localIngresosRecUsd = 0;

  for (const rec of targetRecords) {
    const bs = rec.montoBs ?? 0;
    const usd = rec.montoUsd ?? 0;
    if (rec.categoria === 'pago_anterior') {
      localPriorPaymentsBs += bs;
      localPriorPaymentsUsd += usd;
    } else if (rec.categoria === 'transferencia_pasivo') {
      localTransferredBs += bs;
      localTransferredUsd += usd;
    } else if (rec.categoria === 'aporte') {
      localAportesBs += bs;
      localAportesUsd += usd;
    } else if (rec.categoria === 'descuento_base') {
      localDescuentosBs += rec.baseBs ?? bs;
      localDescuentosUsd += rec.baseUsd ?? usd;
    } else if (rec.categoria === 'ingreso_sujeto') {
      localIngresosRecBs += rec.baseBs ?? bs;
      localIngresosRecUsd += rec.baseUsd ?? usd;
    }
  }

  // Filter global obligations cleanly (never duplicate, keep IGLESIA_HISTORICA and prior years)
  const visibleObligations = rawGlobalObligations.filter((o) => {
    const key = String(o.gestionId || o.id || '').toUpperCase();
    if (key === 'IGLESIA_HISTORICA' || o.anio === null || o.esHistorica) return true;
    if (allMode || targetYear === null) return true;
    return typeof o.anio === 'number' ? o.anio <= targetYear : true;
  });

  const obligations: ChurchObligationItem[] = visibleObligations.map((o) => {
    const pendBs = o.pendienteBs ?? o.montoBs ?? null;
    const pendUsd = resolveCardUsdByTc(pendBs, o.pendienteUsd ?? o.montoUsd, effectiveTc);
    return {
      ...o,
      pendienteUsd: pendUsd,
      montoUsd: resolveCardUsdByTc(o.montoBs, o.montoUsd, effectiveTc),
      calculadoUsd: resolveUsdWithTc(o.calculadoBs, o.calculadoUsd, effectiveTc),
      reconocidoUsd: resolveUsdWithTc(o.reconocidoBs, o.reconocidoUsd, effectiveTc),
      diferenciaRedondeoUsd: resolveUsdWithTc(o.diferenciaRedondeoBs, o.diferenciaRedondeoUsd, effectiveTc),
      pagadoUsd: resolveUsdWithTc(o.pagadoBs, o.pagadoUsd, effectiveTc),
    };
  });

  let effectiveSummary: ChurchSummaryData | null = officialSummary;

  const isExplicitHistoricalTarget =
    officialSummary?.esHistorica !== undefined
      ? Boolean(officialSummary.esHistorica)
      : targetYear !== null && targetYear <= 2025;

  // Local 2026+ fallback computation from synced movements & church records when officialSummary is not yet cached (offline)
  if (!effectiveSummary && !isExplicitHistoricalTarget && summaryTargetGestion && ds.isV2) {
    const iglesiaExpenseAcc = findIglesiaExpenseAccount(ds.accounts, configData);
    let movIngresosBs = 0;
    let movIngresosUsd = 0;
    let movAportesBs = 0;
    for (const m of ds.movements) {
      if (m.esCierre) continue;
      if (!matchesGestion(m.gestion, m.fecha, summaryTargetGestion, ds.gestionesById)) continue;
      const acc = m.cuenta;
      if (!acc) continue;
      if (acc.sujetoIglesia && acc.category === 'ingreso') {
        movIngresosBs += m.haberBs - m.debeBs;
        movIngresosUsd += m.haberUsd - m.debeUsd;
      } else if (
        iglesiaExpenseAcc &&
        (acc.recordId === iglesiaExpenseAcc.id || acc.codigo === iglesiaExpenseAcc.codigo)
      ) {
        movAportesBs += m.debeBs - m.haberBs;
      }
    }

    const ingBs = round2(Math.abs(movIngresosBs) >= 0.005 ? movIngresosBs : localIngresosRecBs);
    const ingUsd = resolveUsdWithTc(
      ingBs,
      Math.abs(movIngresosUsd) >= 0.005 ? movIngresosUsd : localIngresosRecUsd,
      effectiveTc
    );
    const descBs = round2(localDescuentosBs);
    const descUsd = resolveUsdWithTc(descBs, localDescuentosUsd, effectiveTc);
    const baseBs = round2(ingBs - descBs);
    const baseUsd = resolveUsdWithTc(
      baseBs,
      ingUsd !== null ? round2(ingUsd - (descUsd ?? 0)) : null,
      effectiveTc
    );
    const deboBs = round2(baseBs * 0.1);
    const deboUsd = resolveUsdWithTc(deboBs, baseUsd !== null ? round2(baseUsd * 0.1) : null, effectiveTc);
    const entBs = round2(Math.abs(localAportesBs) >= 0.005 ? localAportesBs : movAportesBs);
    const entUsd = resolveUsdWithTc(entBs, localAportesUsd, effectiveTc);
    const transBs = round2(localTransferredBs);
    const transUsd = resolveUsdWithTc(transBs, localTransferredUsd, effectiveTc);
    const quedaBs = round2(Math.max(0, deboBs - entBs - transBs));
    const quedaUsd = resolveUsdWithTc(quedaBs, null, effectiveTc);

    effectiveSummary = {
      gestion: summaryTargetGestion,
      anio: targetYear,
      esHistorica: false,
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
      entregadoBs: entBs,
      entregadoUsd: entUsd,
      aportadoBs: entBs,
      aportadoUsd: entUsd,
      transferidoPasivoBs: transBs,
      transferidoPasivoUsd: transUsd,
      quedaPorEntregarBs: quedaBs,
      quedaPorEntregarUsd: quedaUsd,
      pendienteBs: quedaBs,
      pendienteUsd: quedaUsd,
      pagadoEfectivoBs: entBs,
      pagadoEfectivoUsd: entUsd,
      pagosAnterioresBs: round2(localPriorPaymentsBs),
      pagosAnterioresUsd: resolveUsdWithTc(localPriorPaymentsBs, localPriorPaymentsUsd, effectiveTc),
    };
  }

  const isHistoricalGestion = allMode
    ? false
    : effectiveSummary?.esHistorica !== undefined
      ? Boolean(effectiveSummary.esHistorica)
      : targetYear !== null && targetYear <= 2025;

  const priorPaymentsBs = round2(effectiveSummary?.pagosAnterioresBs ?? localPriorPaymentsBs);
  const priorPaymentsUsd =
    resolveUsdWithTc(
      priorPaymentsBs,
      effectiveSummary?.pagosAnterioresUsd ?? localPriorPaymentsUsd,
      effectiveTc
    ) ?? 0;
  const transferredToLiabilityBs = round2(effectiveSummary?.transferidoPasivoBs ?? localTransferredBs);
  const transferredToLiabilityUsd =
    resolveUsdWithTc(
      transferredToLiabilityBs,
      effectiveSummary?.transferidoPasivoUsd ?? localTransferredUsd,
      effectiveTc
    ) ?? 0;

  const summary: ChurchSummaryData | null = effectiveSummary
    ? {
        ...effectiveSummary,
        ingresosSujetosUsd: resolveUsdWithTc(
          effectiveSummary.ingresosSujetosBs,
          effectiveSummary.ingresosSujetosUsd,
          effectiveTc
        ),
        descuentosBaseUsd: resolveUsdWithTc(
          effectiveSummary.descuentosBaseBs,
          effectiveSummary.descuentosBaseUsd,
          effectiveTc
        ),
        baseCalculoUsd: resolveUsdWithTc(
          effectiveSummary.baseCalculoBs,
          effectiveSummary.baseCalculoUsd,
          effectiveTc
        ),
        deboEntregarUsd: resolveUsdWithTc(
          effectiveSummary.deboEntregarBs ?? effectiveSummary.diezmoCalculadoBs,
          effectiveSummary.deboEntregarUsd ?? effectiveSummary.diezmoCalculadoUsd,
          effectiveTc
        ),
        diezmoCalculadoUsd: resolveUsdWithTc(
          effectiveSummary.diezmoCalculadoBs ?? effectiveSummary.deboEntregarBs,
          effectiveSummary.diezmoCalculadoUsd ?? effectiveSummary.deboEntregarUsd,
          effectiveTc
        ),
        entregadoUsd: resolveUsdWithTc(
          effectiveSummary.entregadoBs ?? effectiveSummary.aportadoBs ?? effectiveSummary.pagadoEfectivoBs,
          effectiveSummary.entregadoUsd ?? effectiveSummary.aportadoUsd ?? effectiveSummary.pagadoEfectivoUsd,
          effectiveTc
        ),
        aportadoUsd: resolveUsdWithTc(
          effectiveSummary.aportadoBs ?? effectiveSummary.entregadoBs,
          effectiveSummary.aportadoUsd ?? effectiveSummary.entregadoUsd,
          effectiveTc
        ),
        transferidoPasivoBs: effectiveSummary.transferidoPasivoBs ?? round2(localTransferredBs),
        transferidoPasivoUsd: resolveUsdWithTc(
          effectiveSummary.transferidoPasivoBs ?? round2(localTransferredBs),
          effectiveSummary.transferidoPasivoUsd ?? round2(localTransferredUsd),
          effectiveTc
        ),
        quedaPorEntregarUsd: resolveUsdWithTc(
          effectiveSummary.quedaPorEntregarBs ?? effectiveSummary.pendienteBs,
          effectiveSummary.quedaPorEntregarUsd ?? effectiveSummary.pendienteUsd,
          effectiveTc
        ),
        pendienteUsd: resolveUsdWithTc(
          effectiveSummary.pendienteBs ?? effectiveSummary.quedaPorEntregarBs,
          effectiveSummary.pendienteUsd ?? effectiveSummary.quedaPorEntregarUsd,
          effectiveTc
        ),
        calculadoHistoricoUsd: resolveUsdWithTc(
          effectiveSummary.calculadoHistoricoBs,
          effectiveSummary.calculadoHistoricoUsd,
          effectiveTc
        ),
        reconocidoHistoricoUsd: resolveUsdWithTc(
          effectiveSummary.reconocidoHistoricoBs,
          effectiveSummary.reconocidoHistoricoUsd,
          effectiveTc
        ),
        diferenciaRedondeoUsd: resolveUsdWithTc(
          effectiveSummary.diferenciaRedondeoBs,
          effectiveSummary.diferenciaRedondeoUsd,
          effectiveTc
        ),
        pagadoEfectivoUsd: resolveUsdWithTc(
          effectiveSummary.pagadoEfectivoBs,
          effectiveSummary.pagadoEfectivoUsd,
          effectiveTc
        ),
        pagosAnterioresBs: effectiveSummary.pagosAnterioresBs ?? round2(localPriorPaymentsBs),
        pagosAnterioresUsd: resolveUsdWithTc(
          effectiveSummary.pagosAnterioresBs ?? round2(localPriorPaymentsBs),
          effectiveSummary.pagosAnterioresUsd ?? round2(localPriorPaymentsUsd),
          effectiveTc
        ),
      }
    : null;

  const priorObligations = obligations.filter((o) => {
    const key = String(o.gestionId || o.id || '').toUpperCase();
    return (
      key === 'IGLESIA_HISTORICA' ||
      o.anio === null ||
      o.esHistorica === true ||
      (typeof o.anio === 'number' && targetYear !== null && o.anio < targetYear)
    );
  });

  const saldoHistoricoBs =
    summary?.saldoHistoricoBs !== undefined && summary?.saldoHistoricoBs !== null
      ? summary.saldoHistoricoBs
      : priorObligations.length > 0
        ? round2(priorObligations.reduce((s, o) => s + (o.pendienteBs ?? o.montoBs ?? 0), 0))
        : null;

  const saldoHistoricoUsd = resolveCardUsdByTc(
    saldoHistoricoBs,
    summary?.saldoHistoricoUsd ??
      (priorObligations.length > 0
        ? round2(priorObligations.reduce((s, o) => s + (o.pendienteUsd ?? o.montoUsd ?? 0), 0))
        : null),
    effectiveTc
  );

  const pendienteGestionBs = summary ? (summary.quedaPorEntregarBs ?? summary.pendienteBs ?? null) : null;
  const pendienteGestionUsd = resolveCardUsdByTc(
    pendienteGestionBs,
    summary ? (summary.quedaPorEntregarUsd ?? summary.pendienteUsd ?? null) : null,
    effectiveTc
  );

  const totalPendienteBs =
    summary?.pendienteTotalBs !== undefined && summary?.pendienteTotalBs !== null
      ? summary.pendienteTotalBs
      : isHistoricalGestion
        ? pendienteGestionBs
        : saldoHistoricoBs !== null || pendienteGestionBs !== null
          ? round2((saldoHistoricoBs ?? 0) + (pendienteGestionBs ?? 0))
          : null;

  const totalPendienteUsd = resolveCardUsdByTc(
    totalPendienteBs,
    summary?.pendienteTotalUsd ??
      (isHistoricalGestion
        ? pendienteGestionUsd
        : saldoHistoricoUsd !== null || pendienteGestionUsd !== null
          ? round2((saldoHistoricoUsd ?? 0) + (pendienteGestionUsd ?? 0))
          : null),
    effectiveTc
  );

  const matchesAportes =
    effectiveSummary && targetRecords.length > 0
      ? approxEqual(localAportesBs, effectiveSummary.entregadoBs ?? effectiveSummary.aportadoBs)
      : false;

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
    totalPendienteBs,
    totalPendienteUsd,
    effectiveSummaryGestion: summaryTargetGestion,
    isHistoricalGestion,
    validation: effectiveSummary
      ? matchesAportes || Boolean(officialSummary)
        ? 'verified'
        : 'official_fallback'
      : 'pending_validation',
  };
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

