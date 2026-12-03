import type {
  AccountItem,
  AsientoDetailRecord,
  AsientoPreviewLine,
  AsientoPreviewResult,
  BalanceSheetData,
  ChurchObligationItem,
  ChurchRecordItem,
  ChurchSummaryData,
  ConciliacionDetalleItem,
  ConciliacionItem,
  CurrencyCode,
  ExchangeRateInfo,
  GestionItem,
  HierarchyNode,
  IncomeStatementData,
  JournalRow,
  LedgerData,
  LedgerRow,
  MonthlyResultRow,
  MonthlyResultsData,
  PendingRecurrentItem,
  PeriodSummaryData,
  PlantillaItem,
  RecurrentesBundleData,
  SyncEntityName,
  TrialBalanceData,
  TrialBalanceRow,
} from '../types/accounting';
import { parseIsoDateSafe, toNullableNumber } from '../utils/format';

function toBoolFlag(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const low = value.trim().toLowerCase();
    if (low === 'true' || low === 'si' || low === 'sí' || low === '1' || low === 'yes' || low === 'activo' || low === 'activa') {
      return true;
    }
    if (low === 'false' || low === 'no' || low === '0' || low === 'inactivo' || low === 'inactiva') {
      return false;
    }
  }
  return undefined;
}

function getFieldCI(obj: Record<string, unknown>, ...candidates: string[]): unknown {
  for (const key of candidates) {
    if (obj[key] !== undefined && obj[key] !== null && obj[key] !== '') {
      return obj[key];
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
  for (const key of candidates) {
    const found = lowerMap.get(key.trim().toLowerCase());
    if (found !== undefined) return found;
  }
  for (const key of candidates) {
    const canon = key.trim().toLowerCase().replace(/[\s_-]+/g, '');
    const found = canonicalMap.get(canon);
    if (found !== undefined) return found;
  }
  return undefined;
}

function getDateIsoCI(obj: Record<string, unknown>, ...candidates: string[]): string {
  for (const key of candidates) {
    const raw = getFieldCI(obj, key);
    const iso = parseIsoDateSafe(raw);
    if (iso) return iso;
  }
  return '';
}

function cleanGestionDisplayName(rawNombre: string, rawId: string): string {
  const candidate = rawNombre.trim();
  if (candidate && !/^(?:GES|GESTION)[_-]?\d{4}$/i.test(candidate)) {
    return candidate;
  }
  const m = (candidate || rawId).trim().match(/^(?:GES|GESTION)[_-]?(\d{4})$/i);
  if (m) return m[1];
  const yr = (candidate || rawId).match(/\b(20\d{2}|19\d{2})\b/);
  if (yr) return yr[1];
  return candidate || rawId;
}

export function normalizeGestiones(raw: unknown): GestionItem[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? ((raw as Record<string, unknown>).gestiones ||
          (raw as Record<string, unknown>).periodos ||
          (raw as Record<string, unknown>).items ||
          [])
      : [];
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => {
      if (typeof item === 'string' || typeof item === 'number') {
        const s = String(item).trim();
        return { id: s, nombre: cleanGestionDisplayName(s, s) };
      }
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const rawId = getFieldCI(obj, 'ID_Gestion', 'idGestion', 'id', 'gestion', 'codigo', 'nombre');
        const id = rawId !== undefined ? String(rawId).trim() : '';
        const rawDisplay = getFieldCI(obj, 'Anio', 'Año', 'anio', 'year', 'Nombre', 'nombre', 'Gestion', 'gestion', 'id');
        const rawDisplayStr = rawDisplay !== undefined ? String(rawDisplay).trim() : '';
        if (!id && !rawDisplayStr) return null;
        const estado = String(getFieldCI(obj, 'Estado', 'estado') ?? '').trim().toUpperCase();
        const activaFlag = toBoolFlag(getFieldCI(obj, 'Activa', 'activa', 'Actual', 'actual', 'Es_Actual', 'Vigente'));
        const cerradaFlag = toBoolFlag(getFieldCI(obj, 'Cerrada', 'cerrada')) ?? (estado === 'CERRADA' || estado === 'CLOSED');
        const fechaInicioRaw = getFieldCI(obj, 'Fecha_Inicio', 'fechaInicio', 'fecha_inicio');
        const fechaFinRaw = getFieldCI(obj, 'Fecha_Fin', 'fechaFin', 'fecha_fin');
        const finalId = id || rawDisplayStr;
        return {
          ...obj,
          id: finalId,
          nombre: cleanGestionDisplayName(rawDisplayStr, finalId),
          activa: activaFlag ?? estado === 'ACTIVA',
          cerrada: Boolean(cerradaFlag),
          fechaInicio: parseIsoDateSafe(fechaInicioRaw) || undefined,
          fechaFin: parseIsoDateSafe(fechaFinRaw) || undefined,
        } as GestionItem;
      }
      return null;
    })
    .filter((x): x is GestionItem => x !== null);
}

export function normalizeAccounts(raw: unknown): AccountItem[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? ((raw as Record<string, unknown>).cuentas ||
          (raw as Record<string, unknown>).planCuentas ||
          (raw as Record<string, unknown>).items ||
          [])
      : [];
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      const rawId = getFieldCI(obj, 'ID_Cuenta', 'idCuenta', 'id', 'Codigo', 'codigo');
      const rawCodigo = getFieldCI(obj, 'Codigo', 'codigo', 'ID_Cuenta', 'id');
      const rawNombreEs = getFieldCI(obj, 'Nombre_ES', 'nombreEs', 'nombre_es', 'Nombre', 'nombre', 'Cuenta', 'cuenta');
      const rawNombreDe = getFieldCI(obj, 'Nombre_DE', 'nombreDe', 'nombre_de');

      const id = rawId !== undefined ? String(rawId).trim() : '';
      const codigo = rawCodigo !== undefined ? String(rawCodigo).trim() : id;
      const nombreEs = rawNombreEs !== undefined ? String(rawNombreEs).trim() : '';
      const nombreDe = rawNombreDe !== undefined ? String(rawNombreDe).trim() : '';
      const nombre = nombreEs || nombreDe || codigo;
      if (!codigo && !nombre) return null;

      const rawTipo = getFieldCI(obj, 'Tipo', 'tipo', 'Grupo', 'grupo');
      const rawMoneda = getFieldCI(obj, 'Moneda_Original', 'monedaOriginal', 'Moneda', 'moneda');
      const rawPadre = getFieldCI(obj, 'ID_Cuenta_Padre', 'idCuentaPadre', 'padreId', 'padre', 'Padre');
      const esGrupoFlag = toBoolFlag(getFieldCI(obj, 'Es_Grupo', 'esGrupo', 'es_grupo'));
      const permiteFlag = toBoolFlag(getFieldCI(obj, 'Permite_Movimientos', 'permiteMovimientos', 'imputable'));
      const actualizarTcFlag = toBoolFlag(getFieldCI(obj, 'Actualizar_TC', 'actualizarTc', 'Actualiza_TC', 'actualizaTc'));
      const sujetoIglesiaFlag = toBoolFlag(getFieldCI(obj, 'Sujeto_Iglesia', 'sujetoIglesia', 'sujeto_iglesia'));
      const esDispFlag = toBoolFlag(getFieldCI(obj, 'Es_Disponibilidad', 'esDisponibilidad', 'es_disponibilidad'));
      const favoritoFlag = toBoolFlag(getFieldCI(obj, 'Favorito', 'favorito'));
      const activoFlag = toBoolFlag(getFieldCI(obj, 'Activo', 'activo', 'Activa', 'activa'));
      const ordenNum = toNullableNumber(getFieldCI(obj, 'Orden', 'orden'));
      const nivelNum = toNullableNumber(getFieldCI(obj, 'Nivel', 'nivel'));

      const esGrupo = esGrupoFlag !== undefined ? esGrupoFlag : permiteFlag !== undefined ? !permiteFlag : false;
      const permiteMovimientos = esGrupo ? false : (permiteFlag ?? true);

      const monedaStr = rawMoneda !== undefined ? String(rawMoneda).trim() : undefined;
      const monedaNorm =
        monedaStr && monedaStr.toUpperCase() === 'USD'
          ? 'USD'
          : monedaStr && monedaStr.toUpperCase() === 'BS'
            ? 'Bs'
            : monedaStr;

      return {
        ...obj,
        id: id || codigo,
        codigo: codigo || id,
        nombre,
        nombreEs: nombreEs || nombre,
        nombreDe: nombreDe || undefined,
        tipo: rawTipo !== undefined ? String(rawTipo).trim().toUpperCase() : undefined,
        moneda: monedaNorm,
        nivel: nivelNum !== null ? nivelNum : undefined,
        padre: rawPadre !== undefined ? String(rawPadre).trim() : undefined,
        padreId: rawPadre !== undefined ? String(rawPadre).trim() : '',
        esGrupo,
        actualizarTc: actualizarTcFlag ?? false,
        sujetoIglesia: sujetoIglesiaFlag ?? false,
        esDisponibilidad: esDispFlag ?? false,
        permiteMovimientos,
        favorito: favoritoFlag ?? false,
        orden: ordenNum !== null ? ordenNum : 0,
        imputable: permiteMovimientos,
        activa: activoFlag ?? true,
      } as AccountItem;
    })
    .filter((x): x is AccountItem => x !== null);
}

export function normalizeTc(raw: unknown): ExchangeRateInfo | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return { valor: raw };
  }
  if (typeof raw === 'string') {
    const parsed = toNullableNumber(raw);
    if (parsed !== null && parsed > 0) return { valor: parsed };
    return null;
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const rawVal = getFieldCI(
      obj,
      'valor',
      'Valor',
      'tc',
      'TC',
      'TC_Vigente',
      'tcVigente',
      'tc_vigente',
      'TC_Actual',
      'tcActual',
      'Tipo_Cambio',
      'tipoCambio',
      'tipo_cambio',
      'TC_Bs_USD',
      'tcBsUsd',
      'Bs_Por_USD',
      'bsPorUsd',
      'TC_Oficial',
      'TC_Paralelo',
      'Tasa',
      'tasa',
      'rate',
      'actual',
      'cotizacion',
      'precio',
      'monto',
      'Venta',
      'Compra'
    );
    const val = toNullableNumber(rawVal);
    const rawFecha = getFieldCI(
      obj,
      'Fecha',
      'fecha',
      'Fecha_Vigencia',
      'fechaVigencia',
      'Fecha_TC',
      'fechaTc',
      'date',
      'Updated_At',
      'updatedAt',
      'Created_At',
      'createdAt'
    );
    const rawFuente = getFieldCI(obj, 'Fuente', 'fuente', 'Origen', 'origen', 'Observacion', 'observacion');
    const fechaStr =
      parseIsoDateSafe(rawFecha) ||
      (rawFecha !== undefined ? String(rawFecha).trim() : undefined);
    if ((val === null || val <= 0) && !fechaStr) return null;
    return {
      ...obj,
      valor: val !== null && val > 0 ? val : null,
      fecha: fechaStr,
      fuente: rawFuente !== undefined ? String(rawFuente).trim() : undefined,
    };
  }
  return null;
}

export function extractTcFromConfig(config: Record<string, unknown> | unknown[] | null): ExchangeRateInfo | null {
  if (!config || typeof config !== 'object') return null;

  const isTcKey = (k: string): boolean => {
    const lk = k.toLowerCase().trim();
    return (
      lk === 'tc' ||
      lk.includes('tc_') ||
      lk.includes('_tc') ||
      lk.includes('tcvigente') ||
      lk.includes('tcactual') ||
      lk.includes('tipocambio') ||
      lk.includes('tipo_cambio') ||
      lk.includes('tipo de cambio') ||
      lk.includes('exchange')
    );
  };

  // Case 0: array of { Clave/Key/Parametro/Nombre, Valor/Value }
  if (Array.isArray(config)) {
    for (const item of config) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const k = String(getFieldCI(r, 'Clave', 'clave', 'Key', 'key', 'Parametro', 'parametro', 'Nombre', 'nombre') ?? '');
      if (k && isTcKey(k)) {
        const v = getFieldCI(r, 'Valor', 'valor', 'Value', 'value', 'TC', 'tc');
        const num = toNullableNumber(v);
        if (num !== null && num > 0) {
          return { valor: num, fuente: k };
        }
      }
    }
    return null;
  }

  // Case 1: direct properties on config object
  const direct = normalizeTc(config);
  if (direct && direct.valor !== null && direct.valor > 0) {
    return direct;
  }

  // Case 2: nested tc / tipoCambio object
  const nested = getFieldCI(config, 'tc', 'tipoCambio', 'Tipo_Cambio', 'tcVigente', 'TC_Vigente');
  if (nested && typeof nested === 'object') {
    const fromNested = normalizeTc(nested);
    if (fromNested && fromNested.valor !== null && fromNested.valor > 0) {
      return fromNested;
    }
  }

  // Case 3: scan any key whose name references TC / tipo_cambio / tasa
  for (const [k, v] of Object.entries(config)) {
    if (isTcKey(k)) {
      if (typeof v === 'object' && v !== null) {
        const sub = normalizeTc(v);
        if (sub && sub.valor !== null && sub.valor > 0) return sub;
      } else {
        const num = toNullableNumber(v);
        if (num !== null && num > 0) {
          return { valor: num, fuente: k };
        }
      }
    }
  }

  return null;
}

export function normalizeSummary(raw: unknown): PeriodSummaryData | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;

  const nestedBsUsd = (key: string) => {
    const sub = d[key];
    if (sub && typeof sub === 'object') {
      const o = sub as Record<string, unknown>;
      return { bs: toNullableNumber(o.bs ?? o.Bs), usd: toNullableNumber(o.usd ?? o.USD) };
    }
    return { bs: null, usd: null };
  };

  const ing = nestedBsUsd('ingresos');
  const gas = nestedBsUsd('gastos');
  const res = nestedBsUsd('resultado');
  const pat = nestedBsUsd('patrimonioNeto');

  const ingresosBs = toNullableNumber(d.ingresosBs ?? d.ingresos_bs) ?? ing.bs;
  const ingresosUsd = toNullableNumber(d.ingresosUsd ?? d.ingresos_usd) ?? ing.usd;
  const gastosBs = toNullableNumber(d.gastosBs ?? d.gastos_bs) ?? gas.bs;
  const gastosUsd = toNullableNumber(d.gastosUsd ?? d.gastos_usd) ?? gas.usd;
  const resultadoBs = toNullableNumber(d.resultadoBs ?? d.resultado_bs) ?? res.bs;
  const resultadoUsd = toNullableNumber(d.resultadoUsd ?? d.resultado_usd) ?? res.usd;
  const patrimonioNetoBs =
    toNullableNumber(d.patrimonioNetoBs ?? d.patrimonio_neto_bs ?? d.patrimonioBs) ?? pat.bs;
  const patrimonioNetoUsd =
    toNullableNumber(d.patrimonioNetoUsd ?? d.patrimonio_neto_usd ?? d.patrimonioUsd) ?? pat.usd;

  const hasAny = [
    ingresosBs,
    ingresosUsd,
    gastosBs,
    gastosUsd,
    resultadoBs,
    resultadoUsd,
    patrimonioNetoBs,
    patrimonioNetoUsd,
  ].some((v) => v !== null);

  if (!hasAny) return null;

  return {
    ingresosBs,
    ingresosUsd,
    gastosBs,
    gastosUsd,
    resultadoBs,
    resultadoUsd,
    patrimonioNetoBs,
    patrimonioNetoUsd,
  };
}

export function normalizeJournalRows(data: unknown): JournalRow[] {
  if (!data) return [];
  const list = Array.isArray(data)
    ? data
    : typeof data === 'object'
      ? ((data as Record<string, unknown>).filas ||
          (data as Record<string, unknown>).movimientos ||
          (data as Record<string, unknown>).items ||
          (data as Record<string, unknown>).rows ||
          [])
      : [];
  if (!Array.isArray(list)) return [];

  return list.map((raw) => {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const cuentaCodigo =
      typeof r.cuentaCodigo === 'string'
        ? r.cuentaCodigo
        : typeof r.codigoCuenta === 'string'
          ? r.codigoCuenta
          : typeof r.cuenta_codigo === 'string'
            ? r.cuenta_codigo
            : undefined;
    const movFecha = getDateIsoCI(
      r,
      'Fecha_Contable',
      'fechaContable',
      'fecha_contable',
      'Fecha Contable',
      'Fecha_Movimiento',
      'fechaMovimiento',
      'fecha_movimiento',
      'Fecha Movimiento',
      'Fecha_Mov',
      'fechaMov',
      'Fecha',
      'fecha',
      'Fecha_Asiento',
      'fechaAsiento'
    );
    const asientoIdRaw = getFieldCI(r, 'asientoId', 'ID_Asiento', 'idAsiento', 'asiento_id');
    const idRaw = getFieldCI(r, 'ID_Movimiento', 'idMovimiento', 'id');
    const detalleRaw = getFieldCI(r, 'detalle', 'Detalle', 'cuentaNombre', 'Nombre_Cuenta', 'Nombre_ES', 'cuenta', 'Cuenta');
    const cuentaRaw = getFieldCI(r, 'cuenta', 'Cuenta', 'cuentaNombre', 'Nombre_Cuenta');
    const cuentaNombreRaw = getFieldCI(r, 'cuentaNombre', 'Nombre_Cuenta', 'Nombre_ES', 'nombreEs');
    const glosa1Raw = getFieldCI(r, 'glosa1', 'Glosa_1', 'glosa_1', 'Glosa', 'glosa');
    const glosa2Raw = getFieldCI(r, 'glosa2', 'Glosa_2', 'glosa_2');
    return {
      ...r,
      id: idRaw !== undefined ? String(idRaw) : undefined,
      asientoId: asientoIdRaw !== undefined ? String(asientoIdRaw) : undefined,
      fecha: movFecha || (typeof r.fecha === 'string' ? r.fecha : undefined),
      detalle: detalleRaw !== undefined ? String(detalleRaw) : undefined,
      cuentaCodigo,
      cuenta: cuentaRaw !== undefined ? String(cuentaRaw) : undefined,
      cuentaNombre: cuentaNombreRaw !== undefined ? String(cuentaNombreRaw) : undefined,
      glosa1: glosa1Raw !== undefined ? String(glosa1Raw) : undefined,
      glosa2: glosa2Raw !== undefined ? String(glosa2Raw) : undefined,
      debeBs: toNullableNumber(getFieldCI(r, 'debeBs', 'Debe_Bs', 'debe_bs')),
      haberBs: toNullableNumber(getFieldCI(r, 'haberBs', 'Haber_Bs', 'haber_bs')),
      debeUsd: toNullableNumber(getFieldCI(r, 'debeUsd', 'Debe_USD', 'debe_usd', 'Debe_Usd')),
      haberUsd: toNullableNumber(getFieldCI(r, 'haberUsd', 'Haber_USD', 'haber_usd', 'Haber_Usd')),
      tc: toNullableNumber(getFieldCI(r, 'tc', 'TC_Aplicado', 'tcAplicado', 'tc_aplicado', 'tipoCambio', 'Tipo_Cambio')),
      debeHoyBs: toNullableNumber(getFieldCI(r, 'debeHoyBs', 'Debe_Hoy_Bs', 'debe_hoy_bs')),
      haberHoyBs: toNullableNumber(getFieldCI(r, 'haberHoyBs', 'Haber_Hoy_Bs', 'haber_hoy_bs')),
    };
  });
}

export function normalizeHierarchyNodes(list: unknown): HierarchyNode[] {
  if (!Array.isArray(list)) return [];
  return list.map((raw) => {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    return {
      codigo: typeof r.codigo === 'string' ? r.codigo : undefined,
      nombre: typeof r.nombre === 'string' ? r.nombre : typeof r.cuenta === 'string' ? r.cuenta : '—',
      moneda: typeof r.moneda === 'string' ? r.moneda.toUpperCase() : undefined,
      montoBs: toNullableNumber(r.montoBs ?? r.bs ?? r.saldoBs),
      montoUsd: toNullableNumber(r.montoUsd ?? r.usd ?? r.saldoUsd),
      esTotal: Boolean(r.esTotal),
      esCuentaImputable:
        r.esCuentaImputable !== undefined
          ? Boolean(r.esCuentaImputable)
          : !Array.isArray(r.hijos) || (r.hijos as unknown[]).length === 0,
      hijos: normalizeHierarchyNodes(r.hijos ?? r.children),
    };
  });
}

export function normalizeIncomeStatement(raw: unknown): IncomeStatementData | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  return {
    ingresos: normalizeHierarchyNodes(d.ingresos),
    gastos: normalizeHierarchyNodes(d.gastos),
    totalIngresosBs: toNullableNumber(d.totalIngresosBs),
    totalIngresosUsd: toNullableNumber(d.totalIngresosUsd),
    totalGastosBs: toNullableNumber(d.totalGastosBs),
    totalGastosUsd: toNullableNumber(d.totalGastosUsd),
    resultadoBs: toNullableNumber(d.resultadoBs),
    resultadoUsd: toNullableNumber(d.resultadoUsd),
  };
}

export function normalizeBalanceSheet(raw: unknown): BalanceSheetData | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  const rawResultados = Array.isArray(d.resultadosPorGestion) ? d.resultadosPorGestion : [];
  return {
    activosCorrientes: normalizeHierarchyNodes(d.activosCorrientes),
    activosNoCorrientes: normalizeHierarchyNodes(d.activosNoCorrientes),
    pasivosCorrientes: normalizeHierarchyNodes(d.pasivosCorrientes),
    pasivosNoCorrientes: normalizeHierarchyNodes(d.pasivosNoCorrientes),
    patrimonio: normalizeHierarchyNodes(d.patrimonio),
    resultadosPorGestion: rawResultados.map((item) => {
      const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      return {
        gestion: typeof r.gestion === 'string' ? r.gestion : String(r.gestion ?? '—'),
        montoBs: toNullableNumber(r.montoBs ?? r.bs),
        montoUsd: toNullableNumber(r.montoUsd ?? r.usd),
      };
    }),
    totalActivosBs: toNullableNumber(d.totalActivosBs),
    totalActivosUsd: toNullableNumber(d.totalActivosUsd),
    totalPasivosBs: toNullableNumber(d.totalPasivosBs),
    totalPasivosUsd: toNullableNumber(d.totalPasivosUsd),
    totalPatrimonioBs: toNullableNumber(d.totalPatrimonioBs),
    totalPatrimonioUsd: toNullableNumber(d.totalPatrimonioUsd),
  };
}

export function normalizeLedgerData(raw: unknown): LedgerData | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  const rawRows = d.movimientos ?? d.filas ?? d.items;
  const movimientos: LedgerRow[] = Array.isArray(rawRows)
    ? rawRows.map((item) => {
        const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        const movFecha = getDateIsoCI(
          r,
          'Fecha_Contable',
          'fechaContable',
          'fecha_contable',
          'Fecha Contable',
          'Fecha_Movimiento',
          'fechaMovimiento',
          'fecha_movimiento',
          'Fecha Movimiento',
          'Fecha_Mov',
          'fechaMov',
          'Fecha',
          'fecha',
          'Fecha_Asiento',
          'fechaAsiento'
        );
        const asientoIdRaw = getFieldCI(r, 'asientoId', 'ID_Asiento', 'idAsiento', 'asiento_id');
        const idRaw = getFieldCI(r, 'ID_Movimiento', 'idMovimiento', 'id');
        const glosa1Raw = getFieldCI(r, 'glosa1', 'Glosa_1', 'glosa_1', 'Glosa', 'glosa');
        const glosa2Raw = getFieldCI(r, 'glosa2', 'Glosa_2', 'glosa_2');
        return {
          id: idRaw !== undefined ? String(idRaw) : undefined,
          asientoId: asientoIdRaw !== undefined ? String(asientoIdRaw) : undefined,
          fecha: movFecha || (typeof r.fecha === 'string' ? r.fecha : undefined),
          glosa1: glosa1Raw !== undefined ? String(glosa1Raw) : undefined,
          glosa2: glosa2Raw !== undefined ? String(glosa2Raw) : undefined,
          debeUsd: toNullableNumber(getFieldCI(r, 'debeUsd', 'Debe_USD', 'debe_usd', 'Debe_Usd')),
          haberUsd: toNullableNumber(getFieldCI(r, 'haberUsd', 'Haber_USD', 'haber_usd', 'Haber_Usd')),
          tc: toNullableNumber(getFieldCI(r, 'tc', 'TC_Aplicado', 'tcAplicado', 'tc_aplicado', 'tipoCambio', 'Tipo_Cambio')),
          debeBs: toNullableNumber(getFieldCI(r, 'debeBs', 'Debe_Bs', 'debe_bs')),
          haberBs: toNullableNumber(getFieldCI(r, 'haberBs', 'Haber_Bs', 'haber_bs')),
          saldoUsd: toNullableNumber(getFieldCI(r, 'saldoUsd', 'saldo_usd')),
          saldoHoyBs: toNullableNumber(getFieldCI(r, 'saldoHoyBs', 'saldo_hoy_bs')),
        };
      })
    : [];

  return {
    saldoInicialBs: toNullableNumber(d.saldoInicialBs ?? d.saldo_inicial_bs),
    saldoInicialUsd: toNullableNumber(d.saldoInicialUsd ?? d.saldo_inicial_usd),
    saldoFinalBs: toNullableNumber(d.saldoFinalBs ?? d.saldo_final_bs),
    saldoFinalUsd: toNullableNumber(d.saldoFinalUsd ?? d.saldo_final_usd),
    saldoHistoricoBs: toNullableNumber(d.saldoHistoricoBs ?? d.saldo_historico_bs),
    diferenciaCambioBs: toNullableNumber(d.diferenciaCambioBs ?? d.diferencia_cambio_bs),
    movimientos,
  };
}

export function normalizeChurchSummary(raw: unknown): ChurchSummaryData | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  return {
    baseCalculoBs: toNullableNumber(d.baseCalculoBs ?? d.baseBs ?? d.ingresosSujetosBs),
    baseCalculoUsd: toNullableNumber(d.baseCalculoUsd ?? d.baseUsd ?? d.ingresosSujetosUsd),
    diezmoCalculadoBs: toNullableNumber(d.diezmoCalculadoBs ?? d.calculadoBs ?? d.correspondienteBs),
    diezmoCalculadoUsd: toNullableNumber(d.diezmoCalculadoUsd ?? d.calculadoUsd ?? d.correspondienteUsd),
    aportadoBs: toNullableNumber(d.aportadoBs ?? d.entregadoBs ?? d.pagadoBs),
    aportadoUsd: toNullableNumber(d.aportadoUsd ?? d.entregadoUsd ?? d.pagadoUsd),
    pendienteBs: toNullableNumber(d.pendienteBs ?? d.saldoBs),
    pendienteUsd: toNullableNumber(d.pendienteUsd ?? d.saldoUsd),
    transferidoPasivoBs: toNullableNumber(d.transferidoPasivoBs ?? d.pasivoBs ?? d.transferidoBs),
    transferidoPasivoUsd: toNullableNumber(d.transferidoPasivoUsd ?? d.pasivoUsd ?? d.transferidoUsd),
    pagosAnterioresBs: toNullableNumber(d.pagosAnterioresBs ?? d.pagoObligacionesAnterioresBs ?? d.anterioresPagadoBs),
    pagosAnterioresUsd: toNullableNumber(d.pagosAnterioresUsd ?? d.pagoObligacionesAnterioresUsd ?? d.anterioresPagadoUsd),
    detalle: Array.isArray(d.detalle) ? (d.detalle as Array<Record<string, unknown>>) : undefined,
  };
}

export function classifyChurchRecord(r: Record<string, unknown>): ChurchRecordItem['categoria'] {
  const rawType = String(r.tipo ?? r.Tipo ?? r.categoria ?? r.Categoria ?? r.clase ?? '').toLowerCase();
  const glosa = String(r.concepto ?? r.Concepto ?? r.glosa ?? r.Glosa ?? r.descripcion ?? '').toLowerCase();
  const isPriorPayment =
    r.esPagoAnterior === true ||
    rawType.includes('anterior') ||
    rawType.includes('obligacion') ||
    rawType.includes('pasivo_pago') ||
    rawType.includes('pago_anterior') ||
    (rawType.includes('pago') && Boolean(r.gestionOrigen || r.Gestion_Origen));
  if (isPriorPayment) return 'pago_anterior';

  const isTransfer =
    r.esTransferenciaPasivo === true ||
    rawType.includes('pasivo') ||
    rawType.includes('transfer') ||
    rawType.includes('cierre') ||
    glosa.includes('transferencia al pasivo');
  if (isTransfer) return 'transferencia_pasivo';

  if (rawType.includes('ingreso') || rawType.includes('base') || rawType.includes('sujeto')) {
    return 'ingreso_sujeto';
  }
  if (rawType.includes('aporte') || rawType.includes('entrega') || rawType.includes('pago') || rawType.includes('diezmo')) {
    return 'aporte';
  }
  return 'otro';
}

export function normalizeChurchRecords(raw: unknown, gestionFallback = ''): ChurchRecordItem[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? ((raw as Record<string, unknown>).registros ||
          (raw as Record<string, unknown>).iglesia ||
          (raw as Record<string, unknown>).items ||
          (raw as Record<string, unknown>).rows ||
          [])
      : [];
  if (!Array.isArray(list)) return [];

  return list
    .map((item, idx) => {
      if (!item || typeof item !== 'object') return null;
      const r = item as Record<string, unknown>;
      const id = String(r.id ?? r.ID ?? r.ID_Iglesia ?? r.idIglesia ?? `${gestionFallback || 'g'}_igl_${idx}`);
      const gestion = String(r.gestion ?? r.Gestion ?? r.ID_Gestion ?? r.idGestion ?? gestionFallback ?? '').trim();
      const categoria = classifyChurchRecord(r);
      const fecha =
        getDateIsoCI(r, 'Fecha_Contable', 'fechaContable', 'fecha_contable', 'Fecha', 'fecha') || undefined;
      return {
        ...r,
        id,
        gestion: gestion || undefined,
        fecha,
        tipo: typeof (r.tipo ?? r.Tipo) === 'string' ? String(r.tipo ?? r.Tipo) : undefined,
        categoria,
        concepto:
          typeof (r.concepto ?? r.Concepto ?? r.descripcion ?? r.Descripcion ?? r.glosa ?? r.Glosa) === 'string'
            ? String(r.concepto ?? r.Concepto ?? r.descripcion ?? r.Descripcion ?? r.glosa ?? r.Glosa)
            : undefined,
        glosa: typeof (r.glosa ?? r.Glosa ?? r.glosa1 ?? r.Glosa1) === 'string'
          ? String(r.glosa ?? r.Glosa ?? r.glosa1 ?? r.Glosa1)
          : undefined,
        montoBs: toNullableNumber(r.montoBs ?? r.Monto_Bs ?? r.importeBs ?? r.Importe_Bs ?? r.bs ?? r.Bs),
        montoUsd: toNullableNumber(r.montoUsd ?? r.Monto_USD ?? r.importeUsd ?? r.Importe_USD ?? r.usd ?? r.USD),
        baseBs: toNullableNumber(r.baseBs ?? r.Base_Bs ?? r.baseCalculoBs),
        baseUsd: toNullableNumber(r.baseUsd ?? r.Base_USD ?? r.baseCalculoUsd),
        estado: typeof (r.estado ?? r.Estado) === 'string' ? String(r.estado ?? r.Estado) : undefined,
        gestionOrigen:
          r.gestionOrigen !== undefined || r.Gestion_Origen !== undefined
            ? String(r.gestionOrigen ?? r.Gestion_Origen)
            : undefined,
        esPagoAnterior: categoria === 'pago_anterior',
        esTransferenciaPasivo: categoria === 'transferencia_pasivo',
      } as ChurchRecordItem;
    })
    .filter((x): x is ChurchRecordItem => x !== null);
}

export function normalizeTrialBalance(raw: unknown): TrialBalanceData | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  const rawRows = Array.isArray(raw)
    ? raw
    : d.filas ?? d.cuentas ?? d.items ?? d.rows ?? [];
  if (!Array.isArray(rawRows)) return null;

  const filas: TrialBalanceRow[] = rawRows
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const r = item as Record<string, unknown>;
      return {
        cuentaId: r.id !== undefined || r.ID_Cuenta !== undefined ? String(r.id ?? r.ID_Cuenta) : undefined,
        codigo: String(r.codigo ?? r.Codigo ?? r.cuentaCodigo ?? ''),
        nombre: String(r.nombre ?? r.Nombre ?? r.cuenta ?? '—'),
        tipo: typeof r.tipo === 'string' ? r.tipo : undefined,
        moneda: typeof r.moneda === 'string' ? r.moneda : undefined,
        debeBs: toNullableNumber(r.debeBs ?? r.debe_bs) ?? 0,
        haberBs: toNullableNumber(r.haberBs ?? r.haber_bs) ?? 0,
        saldoDeudorBs: toNullableNumber(r.saldoDeudorBs ?? r.deudorBs) ?? 0,
        saldoAcreedorBs: toNullableNumber(r.saldoAcreedorBs ?? r.acreedorBs) ?? 0,
        debeUsd: toNullableNumber(r.debeUsd ?? r.debe_usd) ?? 0,
        haberUsd: toNullableNumber(r.haberUsd ?? r.haber_usd) ?? 0,
        saldoDeudorUsd: toNullableNumber(r.saldoDeudorUsd ?? r.deudorUsd) ?? 0,
        saldoAcreedorUsd: toNullableNumber(r.saldoAcreedorUsd ?? r.acreedorUsd) ?? 0,
      } as TrialBalanceRow;
    })
    .filter((x): x is TrialBalanceRow => x !== null);

  return {
    filas,
    totalDebeBs: toNullableNumber(d.totalDebeBs) ?? filas.reduce((s, r) => s + r.debeBs, 0),
    totalHaberBs: toNullableNumber(d.totalHaberBs) ?? filas.reduce((s, r) => s + r.haberBs, 0),
    totalSaldoDeudorBs: toNullableNumber(d.totalSaldoDeudorBs) ?? filas.reduce((s, r) => s + r.saldoDeudorBs, 0),
    totalSaldoAcreedorBs: toNullableNumber(d.totalSaldoAcreedorBs) ?? filas.reduce((s, r) => s + r.saldoAcreedorBs, 0),
    totalDebeUsd: toNullableNumber(d.totalDebeUsd) ?? filas.reduce((s, r) => s + r.debeUsd, 0),
    totalHaberUsd: toNullableNumber(d.totalHaberUsd) ?? filas.reduce((s, r) => s + r.haberUsd, 0),
    totalSaldoDeudorUsd: toNullableNumber(d.totalSaldoDeudorUsd) ?? filas.reduce((s, r) => s + r.saldoDeudorUsd, 0),
    totalSaldoAcreedorUsd: toNullableNumber(d.totalSaldoAcreedorUsd) ?? filas.reduce((s, r) => s + r.saldoAcreedorUsd, 0),
  };
}

export function normalizeMonthlyResults(raw: unknown): MonthlyResultsData | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  const rawRows = Array.isArray(raw)
    ? raw
    : d.meses ?? d.filas ?? d.items ?? d.rows ?? [];
  if (!Array.isArray(rawRows)) return null;

  const meses: MonthlyResultRow[] = rawRows
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const r = item as Record<string, unknown>;
      const ingresosBs = toNullableNumber(r.ingresosBs ?? r.ingresos_bs) ?? 0;
      const gastosBs = toNullableNumber(r.gastosBs ?? r.gastos_bs) ?? 0;
      const ingresosUsd = toNullableNumber(r.ingresosUsd ?? r.ingresos_usd) ?? 0;
      const gastosUsd = toNullableNumber(r.gastosUsd ?? r.gastos_usd) ?? 0;
      return {
        mes: String(r.mes ?? r.periodo ?? r.label ?? r.nombre ?? '—'),
        ingresosBs,
        gastosBs,
        resultadoBs: toNullableNumber(r.resultadoBs ?? r.resultado_bs) ?? ingresosBs - gastosBs,
        ingresosUsd,
        gastosUsd,
        resultadoUsd: toNullableNumber(r.resultadoUsd ?? r.resultado_usd) ?? ingresosUsd - gastosUsd,
      };
    })
    .filter((x): x is MonthlyResultRow => x !== null);

  return {
    meses,
    totalIngresosBs: toNullableNumber(d.totalIngresosBs) ?? meses.reduce((s, r) => s + r.ingresosBs, 0),
    totalGastosBs: toNullableNumber(d.totalGastosBs) ?? meses.reduce((s, r) => s + r.gastosBs, 0),
    totalResultadoBs: toNullableNumber(d.totalResultadoBs) ?? meses.reduce((s, r) => s + r.resultadoBs, 0),
    totalIngresosUsd: toNullableNumber(d.totalIngresosUsd) ?? meses.reduce((s, r) => s + r.ingresosUsd, 0),
    totalGastosUsd: toNullableNumber(d.totalGastosUsd) ?? meses.reduce((s, r) => s + r.gastosUsd, 0),
    totalResultadoUsd: toNullableNumber(d.totalResultadoUsd) ?? meses.reduce((s, r) => s + r.resultadoUsd, 0),
  };
}

export function extractSyncRecordIndexes(
  entidad: SyncEntityName,
  id: string,
  datos: Record<string, unknown>
): { gestion: string; fecha: string; asientoId: string; cuentaId: string } {
  const str = (...keys: string[]): string => {
    for (const k of keys) {
      const v = datos[k];
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    }
    return '';
  };

  const fecha = getDateIsoCI(
    datos,
    'Fecha_Contable',
    'fechaContable',
    'fecha_contable',
    'Fecha Contable',
    'Fecha_Movimiento',
    'fechaMovimiento',
    'fecha_movimiento',
    'Fecha Movimiento',
    'Fecha_Mov',
    'fechaMov',
    'fecha',
    'Fecha',
    'fechaCorte',
    'Fecha_Corte',
    'proximaFecha',
    'date'
  );
  const gestion = str('gestion', 'Gestion', 'ID_Gestion', 'idGestion', 'periodo', 'Periodo');

  let asientoId = str('ID_Asiento', 'idAsiento', 'asientoId', 'asiento_id', 'nroAsiento');
  if (entidad === 'asientos' && !asientoId) {
    asientoId = id;
  }

  let cuentaId = str('ID_Cuenta', 'idCuenta', 'cuentaId', 'cuenta_id', 'cuentaCodigo', 'codigoCuenta', 'Codigo', 'codigo');
  if (entidad === 'cuentas' && !cuentaId) {
    cuentaId = id;
  }

  return { gestion, fecha, asientoId, cuentaId };
}

export function normalizeTcHistory(
  raw: unknown
): Array<{ id: string; fecha: string; info: ExchangeRateInfo }> {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? ((raw as Record<string, unknown>).history ||
          (raw as Record<string, unknown>).historial ||
          (raw as Record<string, unknown>).tiposCambio ||
          (raw as Record<string, unknown>).items ||
          (raw as Record<string, unknown>).rows ||
          [])
      : [];
  if (!Array.isArray(list)) return [];

  const seen = new Map<string, { id: string; fecha: string; info: ExchangeRateInfo }>();
  list.forEach((entry, idx) => {
    if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>;
      const activo = toBoolFlag(getFieldCI(obj, 'Activo', 'activo'));
      const eliminado = toBoolFlag(getFieldCI(obj, 'Eliminado', 'eliminado'));
      if (activo === false || eliminado === true) return;
    }
    const info = normalizeTc(entry);
    if (!info || info.valor === null || info.valor <= 0) return;
    const rawObj = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
    const fecha =
      parseIsoDateSafe(info.fecha) ||
      getDateIsoCI(rawObj, 'Fecha', 'fecha', 'Fecha_Vigencia', 'fechaVigencia', 'date');
    const rawId = getFieldCI(rawObj, 'ID_TC', 'idTc', 'id');
    const id =
      rawId !== undefined
        ? `tc:${String(rawId)}`
        : fecha
          ? `tc:${fecha}`
          : `tc:idx_${idx}`;
    seen.set(id, { id, fecha: fecha || '', info: { ...info, fecha: fecha || info.fecha } });
  });

  return Array.from(seen.values());
}

export function normalizeChurchObligations(
  raw: unknown,
  gestionFallback = ''
): ChurchObligationItem[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? ((raw as Record<string, unknown>).obligations ||
          (raw as Record<string, unknown>).obligaciones ||
          (raw as Record<string, unknown>).pendientes ||
          (raw as Record<string, unknown>).items ||
          (raw as Record<string, unknown>).rows ||
          [])
      : [];
  if (!Array.isArray(list)) return [];

  return list
    .map((item, idx) => {
      if (!item || typeof item !== 'object') return null;
      const r = item as Record<string, unknown>;
      const id =
        typeof r.id === 'string' || typeof r.id === 'number'
          ? String(r.id)
          : `${gestionFallback || 'g'}_obl_${idx}`;
      const gestion =
        typeof r.gestion === 'string' || typeof r.gestion === 'number'
          ? String(r.gestion)
          : gestionFallback || undefined;
      return {
        ...r,
        id,
        gestion,
        concepto:
          typeof r.concepto === 'string'
            ? r.concepto
            : typeof r.descripcion === 'string'
              ? r.descripcion
              : typeof r.nombre === 'string'
                ? r.nombre
                : undefined,
        periodo: typeof r.periodo === 'string' ? r.periodo : gestion,
        fecha: typeof r.fecha === 'string' ? r.fecha : undefined,
        montoBs: toNullableNumber(r.montoBs ?? r.obligacionBs ?? r.calculadoBs ?? r.bs),
        montoUsd: toNullableNumber(r.montoUsd ?? r.obligacionUsd ?? r.calculadoUsd ?? r.usd),
        pagadoBs: toNullableNumber(r.pagadoBs ?? r.aportadoBs),
        pagadoUsd: toNullableNumber(r.pagadoUsd ?? r.aportadoUsd),
        pendienteBs: toNullableNumber(r.pendienteBs ?? r.saldoBs),
        pendienteUsd: toNullableNumber(r.pendienteUsd ?? r.saldoUsd),
        estado: typeof r.estado === 'string' ? r.estado : undefined,
      } as ChurchObligationItem;
    })
    .filter((x): x is ChurchObligationItem => x !== null);
}

export function normalizePlantillas(raw: unknown): PlantillaItem[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? ((raw as Record<string, unknown>).plantillas ||
          (raw as Record<string, unknown>).templates ||
          (raw as Record<string, unknown>).items ||
          [])
      : [];
  if (!Array.isArray(list)) return [];
  return list
    .map((item, idx) => {
      if (!item || typeof item !== 'object') return null;
      const r = item as Record<string, unknown>;
      const id =
        typeof r.id === 'string' || typeof r.id === 'number'
          ? String(r.id)
          : `tpl_${idx}`;
      const nombre =
        typeof r.nombre === 'string'
          ? r.nombre
          : typeof r.titulo === 'string'
            ? r.titulo
            : typeof r.descripcion === 'string'
              ? r.descripcion
              : id;
      return {
        ...r,
        id,
        nombre,
        descripcion: typeof r.descripcion === 'string' ? r.descripcion : undefined,
        tipo: typeof r.tipo === 'string' ? r.tipo : undefined,
        moneda: typeof r.moneda === 'string' ? r.moneda : undefined,
        monto: toNullableNumber(r.monto ?? r.importe),
        lineas: Array.isArray(r.lineas) ? (r.lineas as Array<Record<string, unknown>>) : undefined,
      } as PlantillaItem;
    })
    .filter((x): x is PlantillaItem => x !== null);
}

export function normalizeRecurrentes(data: unknown): PendingRecurrentItem[] {
  const list = Array.isArray(data)
    ? data
    : data && typeof data === 'object'
      ? ((data as Record<string, unknown>).recurrentes ||
          (data as Record<string, unknown>).pendientes ||
          (data as Record<string, unknown>).items ||
          [])
      : [];
  if (!Array.isArray(list)) return [];
  return list
    .map((raw) => {
      if (!raw || typeof raw !== 'object') return null;
      const r = raw as Record<string, unknown>;
      return {
        ...r,
        id: typeof r.id === 'string' || typeof r.id === 'number' ? String(r.id) : undefined,
        nombre:
          typeof r.nombre === 'string'
            ? r.nombre
            : typeof r.descripcion === 'string'
              ? r.descripcion
              : typeof r.glosa === 'string'
                ? r.glosa
                : undefined,
        descripcion: typeof r.descripcion === 'string' ? r.descripcion : undefined,
        fecha:
          typeof r.fecha === 'string'
            ? r.fecha
            : typeof r.proximaFecha === 'string'
              ? r.proximaFecha
              : typeof r.fechaProgramada === 'string'
                ? r.fechaProgramada
                : undefined,
        frecuencia: typeof r.frecuencia === 'string' ? r.frecuencia : undefined,
        monto: toNullableNumber(r.monto ?? r.importe),
        moneda: typeof r.moneda === 'string' ? r.moneda : undefined,
        estado: typeof r.estado === 'string' ? r.estado : undefined,
        pendiente: r.pendiente !== undefined ? Boolean(r.pendiente) : undefined,
      } as PendingRecurrentItem;
    })
    .filter((x): x is PendingRecurrentItem => x !== null);
}

/**
 * recurrentes.list returns { plantillas, recurrentes, pendientes } (or legacy flat array)
 */
export function normalizeRecurrentesBundle(data: unknown): RecurrentesBundleData {
  if (!data) {
    return { plantillas: [], recurrentes: [], pendientes: [] };
  }
  if (Array.isArray(data)) {
    const all = normalizeRecurrentes(data);
    return {
      plantillas: [],
      recurrentes: all,
      pendientes: all.filter((r) => r.pendiente === true || (r.estado || '').toLowerCase() === 'pendiente'),
    };
  }
  if (typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    const plantillas = normalizePlantillas(obj.plantillas ?? obj.templates ?? []);
    const recurrentes = normalizeRecurrentes(obj.recurrentes ?? obj.items ?? []);
    const hasExplicitPendientes = Array.isArray(obj.pendientes);
    const pendientes = hasExplicitPendientes
      ? normalizeRecurrentes(obj.pendientes).map((p) => ({ ...p, pendiente: true }))
      : recurrentes.filter((r) => r.pendiente === true || (r.estado || '').toLowerCase() === 'pendiente');
    return { plantillas, recurrentes, pendientes };
  }
  return { plantillas: [], recurrentes: [], pendientes: [] };
}

export function normalizeConciliacionesList(raw: unknown, gestionFallback = ''): ConciliacionItem[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? ((raw as Record<string, unknown>).conciliaciones ||
          (raw as Record<string, unknown>).items ||
          (raw as Record<string, unknown>).rows ||
          [])
      : [];
  if (!Array.isArray(list)) return [];
  return list
    .map((item, idx) => {
      if (!item || typeof item !== 'object') return null;
      const r = item as Record<string, unknown>;
      const id =
        typeof r.id === 'string' || typeof r.id === 'number'
          ? String(r.id)
          : typeof r.conciliacionId === 'string' || typeof r.conciliacionId === 'number'
            ? String(r.conciliacionId)
            : `${gestionFallback || 'g'}_conc_${idx}`;
      const gestion =
        typeof r.gestion === 'string' || typeof r.gestion === 'number'
          ? String(r.gestion)
          : gestionFallback || undefined;
      return {
        ...r,
        id,
        gestion,
        cuentaCodigo:
          typeof r.cuentaCodigo === 'string'
            ? r.cuentaCodigo
            : typeof r.codigoCuenta === 'string'
              ? r.codigoCuenta
              : typeof r.cuenta === 'string'
                ? r.cuenta
                : undefined,
        cuentaNombre:
          typeof r.cuentaNombre === 'string'
            ? r.cuentaNombre
            : typeof r.nombreCuenta === 'string'
              ? r.nombreCuenta
              : undefined,
        fecha: typeof r.fecha === 'string' ? r.fecha : undefined,
        fechaCorte: typeof r.fechaCorte === 'string' ? r.fechaCorte : typeof r.hasta === 'string' ? r.hasta : undefined,
        moneda: typeof r.moneda === 'string' ? r.moneda : undefined,
        saldoLibros: toNullableNumber(r.saldoLibros ?? r.saldoContable),
        saldoBanco: toNullableNumber(r.saldoBanco ?? r.saldoExtracto),
        diferencia: toNullableNumber(r.diferencia),
        estado: typeof r.estado === 'string' ? r.estado : undefined,
      } as ConciliacionItem;
    })
    .filter((x): x is ConciliacionItem => x !== null);
}

export function normalizeConciliacionDetalle(
  raw: unknown,
  conciliacionId: string
): { conciliacion: ConciliacionItem | null; detalles: ConciliacionDetalleItem[] } {
  if (!raw) return { conciliacion: null, detalles: [] };

  let conciliacion: ConciliacionItem | null = null;
  let detailList: unknown = [];

  if (Array.isArray(raw)) {
    detailList = raw;
  } else if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (obj.conciliacion && typeof obj.conciliacion === 'object') {
      const normalized = normalizeConciliacionesList([obj.conciliacion]);
      conciliacion = normalized[0] ?? null;
    } else if (obj.id || obj.conciliacionId || obj.saldoBanco !== undefined || obj.saldoLibros !== undefined) {
      const normalized = normalizeConciliacionesList([obj]);
      conciliacion = normalized[0] ?? null;
    }
    detailList =
      obj.detalles ||
      obj.movimientos ||
      obj.lineas ||
      obj.items ||
      obj.rows ||
      [];
  }

  if (!Array.isArray(detailList)) {
    return { conciliacion, detalles: [] };
  }

  const detalles: ConciliacionDetalleItem[] = detailList
    .map((item, idx) => {
      if (!item || typeof item !== 'object') return null;
      const r = item as Record<string, unknown>;
      const rawId =
        typeof r.id === 'string' || typeof r.id === 'number'
          ? String(r.id)
          : typeof r.movimientoId === 'string' || typeof r.movimientoId === 'number'
            ? String(r.movimientoId)
            : `det_${idx}`;
      return {
        ...r,
        id: `${conciliacionId}::${rawId}`,
        conciliacionId,
        fecha: typeof r.fecha === 'string' ? r.fecha : undefined,
        glosa:
          typeof r.glosa === 'string'
            ? r.glosa
            : typeof r.glosa1 === 'string'
              ? r.glosa1
              : typeof r.detalle === 'string'
                ? r.detalle
                : typeof r.descripcion === 'string'
                  ? r.descripcion
                  : undefined,
        monto: toNullableNumber(r.monto ?? r.importe),
        debe: toNullableNumber(r.debe ?? r.debeBs ?? r.debeUsd),
        haber: toNullableNumber(r.haber ?? r.haberBs ?? r.haberUsd),
        moneda: typeof r.moneda === 'string' ? r.moneda : undefined,
        verificado:
          r.verificado !== undefined
            ? Boolean(r.verificado)
            : r.conciliado !== undefined
              ? Boolean(r.conciliado)
              : undefined,
        estado: typeof r.estado === 'string' ? r.estado : undefined,
      } as ConciliacionDetalleItem;
    })
    .filter((x): x is ConciliacionDetalleItem => x !== null);

  return { conciliacion, detalles };
}

export function normalizePreviewResponse(raw: unknown): AsientoPreviewResult {
  const empty: AsientoPreviewResult = {
    advertencias: [],
    lineas: [],
  };
  if (!raw || typeof raw !== 'object') return empty;
  const d = raw as Record<string, unknown>;

  const rawWarnings =
    d.advertencias ??
    d.warnings ??
    d.alertas ??
    (d.validacion && typeof d.validacion === 'object'
      ? (d.validacion as Record<string, unknown>).advertencias ?? (d.validacion as Record<string, unknown>).warnings
      : undefined) ??
    [];

  const advertencias: string[] = [];
  if (Array.isArray(rawWarnings)) {
    for (const w of rawWarnings) {
      if (typeof w === 'string' && w.trim()) {
        advertencias.push(w.trim());
      } else if (w && typeof w === 'object') {
        const wObj = w as Record<string, unknown>;
        const msg = wObj.mensaje ?? wObj.message ?? wObj.texto ?? wObj.detalle ?? wObj.descripcion;
        if (typeof msg === 'string' && msg.trim()) {
          advertencias.push(msg.trim());
        }
      }
    }
  } else if (typeof rawWarnings === 'string' && rawWarnings.trim()) {
    advertencias.push(rawWarnings.trim());
  }

  const rawLines = d.lineas ?? d.movimientos ?? d.asiento ?? d.preview ?? [];
  const lineArray = Array.isArray(rawLines)
    ? rawLines
    : rawLines && typeof rawLines === 'object' && Array.isArray((rawLines as Record<string, unknown>).lineas)
      ? ((rawLines as Record<string, unknown>).lineas as unknown[])
      : [];

  const lineas: AsientoPreviewLine[] = lineArray
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((r) => ({
      ID_Cuenta: getFieldCI(r, 'ID_Cuenta', 'idCuenta', 'cuentaId') !== undefined
        ? String(getFieldCI(r, 'ID_Cuenta', 'idCuenta', 'cuentaId'))
        : undefined,
      codigo: getFieldCI(r, 'Codigo', 'codigo', 'cuentaCodigo') !== undefined
        ? String(getFieldCI(r, 'Codigo', 'codigo', 'cuentaCodigo'))
        : undefined,
      nombre: getFieldCI(r, 'Nombre', 'nombre', 'cuentaNombre', 'cuenta') !== undefined
        ? String(getFieldCI(r, 'Nombre', 'nombre', 'cuentaNombre', 'cuenta'))
        : undefined,
      Moneda_Original: getFieldCI(r, 'Moneda_Original', 'monedaOriginal', 'moneda') !== undefined
        ? String(getFieldCI(r, 'Moneda_Original', 'monedaOriginal', 'moneda'))
        : undefined,
      Debe_Original: toNullableNumber(getFieldCI(r, 'Debe_Original', 'debeOriginal')) ?? undefined,
      Haber_Original: toNullableNumber(getFieldCI(r, 'Haber_Original', 'haberOriginal')) ?? undefined,
      debeBs: toNullableNumber(getFieldCI(r, 'Debe_Bs', 'debeBs', 'debe_bs')) ?? 0,
      haberBs: toNullableNumber(getFieldCI(r, 'Haber_Bs', 'haberBs', 'haber_bs')) ?? 0,
      debeUsd: toNullableNumber(getFieldCI(r, 'Debe_USD', 'debeUsd', 'debe_usd')) ?? 0,
      haberUsd: toNullableNumber(getFieldCI(r, 'Haber_USD', 'haberUsd', 'haber_usd')) ?? 0,
      Glosa_1: String(getFieldCI(r, 'Glosa_1', 'glosa1', 'glosa') ?? ''),
      Glosa_2: String(getFieldCI(r, 'Glosa_2', 'glosa2') ?? ''),
    }));

  const totalsObj =
    d.totales && typeof d.totales === 'object' ? (d.totales as Record<string, unknown>) : d;

  return {
    valido: toBoolFlag(d.valido ?? d.valid),
    equilibrado: toBoolFlag(d.equilibrado ?? d.balanced),
    totalDebeBs: toNullableNumber(getFieldCI(totalsObj, 'totalDebeBs', 'debeBs', 'Total_Debe_Bs')) ?? undefined,
    totalHaberBs: toNullableNumber(getFieldCI(totalsObj, 'totalHaberBs', 'haberBs', 'Total_Haber_Bs')) ?? undefined,
    totalDebeUsd: toNullableNumber(getFieldCI(totalsObj, 'totalDebeUsd', 'debeUsd', 'Total_Debe_USD')) ?? undefined,
    totalHaberUsd: toNullableNumber(getFieldCI(totalsObj, 'totalHaberUsd', 'haberUsd', 'Total_Haber_USD')) ?? undefined,
    diferenciaBs: toNullableNumber(getFieldCI(totalsObj, 'diferenciaBs', 'Diferencia_Bs', 'diferencia')) ?? undefined,
    advertencias,
    lineas,
    iglesia: d.iglesia && typeof d.iglesia === 'object' ? (d.iglesia as Record<string, unknown>) : null,
    raw: d,
  };
}

export function normalizeAsientoDetail(
  raw: unknown,
  accountsById?: Map<string, AccountItem>
): AsientoDetailRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const root = raw as Record<string, unknown>;
  const header =
    root.asiento && typeof root.asiento === 'object'
      ? (root.asiento as Record<string, unknown>)
      : root;

  const rawId = getFieldCI(header, 'ID_Asiento', 'idAsiento', 'asientoId', 'id');
  const id = rawId !== undefined ? String(rawId).trim() : '';
  if (!id) return null;

  const rawLines =
    root.lineas ??
    root.movimientos ??
    header.lineas ??
    header.movimientos ??
    [];
  const lineList = Array.isArray(rawLines) ? rawLines : [];

  const tcVal = toNullableNumber(getFieldCI(header, 'TC', 'tc', 'Tipo_Cambio', 'tipoCambio'));

  const lineas = lineList
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((r) => {
      const accountId = String(getFieldCI(r, 'ID_Cuenta', 'idCuenta', 'cuentaId', 'Codigo', 'codigo') ?? '').trim();
      const acc = accountsById?.get(accountId);
      const rawMon = String(getFieldCI(r, 'Moneda_Original', 'monedaOriginal', 'Moneda', 'moneda') ?? acc?.moneda ?? 'Bs')
        .trim()
        .toUpperCase();
      const Moneda_Original: CurrencyCode = rawMon === 'USD' ? 'USD' : 'Bs';

      const debeBs = toNullableNumber(getFieldCI(r, 'Debe_Bs', 'debeBs', 'debe_bs')) ?? 0;
      const haberBs = toNullableNumber(getFieldCI(r, 'Haber_Bs', 'haberBs', 'haber_bs')) ?? 0;
      const debeUsd = toNullableNumber(getFieldCI(r, 'Debe_USD', 'debeUsd', 'debe_usd')) ?? 0;
      const haberUsd = toNullableNumber(getFieldCI(r, 'Haber_USD', 'haberUsd', 'haber_usd')) ?? 0;

      const debeOrig =
        toNullableNumber(getFieldCI(r, 'Debe_Original', 'debeOriginal')) ??
        (Moneda_Original === 'USD' ? debeUsd : debeBs);
      const haberOrig =
        toNullableNumber(getFieldCI(r, 'Haber_Original', 'haberOriginal')) ??
        (Moneda_Original === 'USD' ? haberUsd : haberBs);

      const lineFecha = getDateIsoCI(
        r,
        'Fecha_Contable',
        'fechaContable',
        'fecha_contable',
        'Fecha Contable',
        'Fecha_Movimiento',
        'fechaMovimiento',
        'fecha_movimiento',
        'Fecha_Mov',
        'fechaMov',
        'Fecha',
        'fecha'
      );

      return {
        id: getFieldCI(r, 'ID_Movimiento', 'id') !== undefined ? String(getFieldCI(r, 'ID_Movimiento', 'id')) : undefined,
        fecha: lineFecha || undefined,
        ID_Cuenta: acc?.id || accountId,
        codigo: acc?.codigo || (getFieldCI(r, 'Codigo', 'codigo', 'cuentaCodigo') ? String(getFieldCI(r, 'Codigo', 'codigo', 'cuentaCodigo')) : undefined),
        nombre: acc?.nombre || (getFieldCI(r, 'Nombre', 'nombre', 'cuentaNombre', 'cuenta') ? String(getFieldCI(r, 'Nombre', 'nombre', 'cuentaNombre', 'cuenta')) : undefined),
        Moneda_Original,
        Debe_Original: debeOrig,
        Haber_Original: haberOrig,
        debeBs,
        haberBs,
        debeUsd,
        haberUsd,
        Glosa_1: String(getFieldCI(r, 'Glosa_1', 'glosa1', 'Glosa', 'glosa') ?? ''),
        Glosa_2: String(getFieldCI(r, 'Glosa_2', 'glosa2') ?? ''),
      };
    });

  const versionRaw = getFieldCI(header, 'Version', 'version', 'Updated_At', 'updatedAt') ?? root.version ?? 1;
  const fecha =
    getDateIsoCI(header, 'Fecha', 'fecha', 'Fecha_Contable', 'fechaContable') ||
    lineas.find((l) => Boolean(l.fecha))?.fecha ||
    '';
  const tipo = String(getFieldCI(header, 'Tipo', 'tipo', 'Tipo_Asiento') ?? 'MANUAL').trim().toUpperCase();
  const gestion = String(getFieldCI(header, 'ID_Gestion', 'idGestion', 'Gestion', 'gestion') ?? '').trim() || undefined;
  const estado = String(getFieldCI(header, 'Estado', 'estado') ?? '').trim() || undefined;

  const conciliado = toBoolFlag(getFieldCI(root, 'conciliado', 'Conciliado') ?? getFieldCI(header, 'conciliado', 'Conciliado')) ?? false;
  const gestionCerrada =
    toBoolFlag(getFieldCI(root, 'gestionCerrada', 'Gestion_Cerrada') ?? getFieldCI(header, 'gestionCerrada', 'Gestion_Cerrada')) ??
    false;
  const origen = String(getFieldCI(header, 'Origen', 'origen', 'Subtipo', 'subtipo') ?? '').toLowerCase();
  const automatico =
    toBoolFlag(getFieldCI(root, 'automatico', 'Automatico', 'esAutomatico') ?? getFieldCI(header, 'automatico', 'Automatico', 'esAutomatico')) ??
    (origen.includes('auto') || origen.includes('cierre') || origen.includes('apertura') || origen.includes('ajuste') || tipo === 'APERTURA' || tipo === 'CIERRE');

  const editable = toBoolFlag(getFieldCI(root, 'editable') ?? getFieldCI(header, 'editable'));
  const eliminable = toBoolFlag(getFieldCI(root, 'eliminable') ?? getFieldCI(header, 'eliminable'));
  const duplicable = toBoolFlag(getFieldCI(root, 'duplicable') ?? getFieldCI(header, 'duplicable'));
  const motivoBloqueo = String(getFieldCI(root, 'motivoBloqueo', 'motivo') ?? getFieldCI(header, 'motivoBloqueo') ?? '').trim() || undefined;

  return {
    id,
    version: typeof versionRaw === 'number' ? versionRaw : String(versionRaw),
    fecha,
    tc: tcVal,
    tipo,
    gestion,
    estado,
    glosa1: String(getFieldCI(header, 'Glosa_1', 'glosa1', 'Glosa', 'glosa') ?? '') || undefined,
    glosa2: String(getFieldCI(header, 'Glosa_2', 'glosa2') ?? '') || undefined,
    conciliado,
    gestionCerrada,
    automatico,
    editable: editable ?? (!conciliado && !gestionCerrada && !automatico),
    eliminable: eliminable ?? (!conciliado && !gestionCerrada && !automatico),
    duplicable: duplicable ?? true,
    motivoBloqueo,
    lineas,
  };
}
