import type {
  AccountItem,
  AsientoDetailRecord,
  AsientoPreviewLine,
  AsientoPreviewResult,
  BalanceSheetData,
  BcbQuoteInfo,
  ChurchObligationItem,
  ChurchRecordItem,
  ChurchSummaryData,
  ConciliacionDetalleItem,
  ConciliacionItem,
  CurrencyCode,
  ExchangeRateInfo,
  GestionCloseImpediment,
  GestionClosePreviewData,
  GestionCloseResultData,
  GestionDeleteResultData,
  GestionItem,
  GestionReopenResultData,
  HierarchyNode,
  HistoricoPreviewResult,
  HistoricoPreviewSnapshot,
  IncomeStatementData,
  JournalRow,
  LedgerData,
  LedgerRow,
  MonthlyResultRow,
  MonthlyResultsData,
  PendingRecurrentItem,
  PeriodSummaryData,
  PlantillaItem,
  RecurrenteScheduleItem,
  RecurrentesBundleData,
  SyncEntityName,
  TcApplyResult,
  TcMode,
  TcSimulationAccountItem,
  TcSimulationResult,
  TrialBalanceData,
  TrialBalanceRow,
} from '../types/accounting';
import { parseIsoDateSafe, toNullableNumber } from '../utils/format';
import {
  normalizeAsientoTipo,
  normalizeRecurrentFrequency,
  parseRecurrentDatos,
  summarizeDatosLineas,
} from './recurrentesHelpers';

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
        const estadoRaw = String(getFieldCI(obj, 'Estado', 'estado') ?? '').trim().toUpperCase();
        const activaFlag = toBoolFlag(getFieldCI(obj, 'Activa', 'activa', 'Actual', 'actual', 'Es_Actual', 'Vigente'));
        const cerradaFlag =
          toBoolFlag(getFieldCI(obj, 'Cerrada', 'cerrada')) ?? (estadoRaw === 'CERRADA' || estadoRaw === 'CLOSED');
        const estado = estadoRaw || (cerradaFlag ? 'CERRADA' : 'ABIERTA');
        const fechaInicioRaw = getFieldCI(obj, 'Fecha_Inicio', 'fechaInicio', 'fecha_inicio');
        const fechaFinRaw = getFieldCI(obj, 'Fecha_Fin', 'fechaFin', 'fecha_fin');
        const fechaCierreRaw = getFieldCI(obj, 'Fecha_Cierre', 'fechaCierre', 'fecha_cierre');
        const tcCierreVal = toNullableNumber(
          getFieldCI(
            obj,
            'TC_Cierre',
            'tcCierre',
            'tc_cierre',
            'TC_Cierre_Aplicado',
            'tcCierreAplicado',
            'Tipo_Cambio_Cierre',
            'tipoCambioCierre',
            'TC_Fin',
            'tcFin'
          )
        );
        const resultadoAnualBs = toNullableNumber(
          getFieldCI(
            obj,
            'Resultado_Anual_Bs',
            'resultadoAnualBs',
            'resultado_anual_bs',
            'Resultado_Cierre_Bs',
            'resultadoCierreBs',
            'Resultado_Bs',
            'resultadoBs'
          )
        );
        const resultadoAnualUsd = toNullableNumber(
          getFieldCI(
            obj,
            'Resultado_Anual_USD',
            'Resultado_Anual_Usd',
            'resultadoAnualUsd',
            'resultado_anual_usd',
            'Resultado_Cierre_USD',
            'resultadoCierreUsd',
            'Resultado_USD',
            'resultadoUsd'
          )
        );
        const asientoCierreRaw = getFieldCI(
          obj,
          'ID_Asiento_Cierre',
          'asientoCierreId',
          'Asiento_Cierre',
          'asientoCierre'
        );
        const finalId = id || rawDisplayStr;
        const cleanName = cleanGestionDisplayName(rawDisplayStr, finalId);
        const rawAnio = toNullableNumber(getFieldCI(obj, 'Anio', 'Año', 'anio', 'year'));
        const anioMatch = cleanName.match(/\b(20\d{2}|19\d{2})\b/) || finalId.match(/\b(20\d{2}|19\d{2})\b/);
        const anio = rawAnio !== null ? Math.trunc(rawAnio) : anioMatch ? Number(anioMatch[1]) : null;
        return {
          ...obj,
          id: finalId,
          nombre: cleanName,
          anio,
          estado,
          activa: activaFlag ?? estadoRaw === 'ACTIVA',
          cerrada: Boolean(cerradaFlag),
          fechaInicio: parseIsoDateSafe(fechaInicioRaw) || undefined,
          fechaFin: parseIsoDateSafe(fechaFinRaw) || undefined,
          tcCierre: tcCierreVal !== null && tcCierreVal > 0 ? tcCierreVal : null,
          resultadoAnualBs,
          resultadoAnualUsd,
          fechaCierre: parseIsoDateSafe(fechaCierreRaw) || undefined,
          asientoCierreId: asientoCierreRaw !== undefined ? String(asientoCierreRaw).trim() : undefined,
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
      const descontarBaseIglesiaFlag = toBoolFlag(
        getFieldCI(
          obj,
          'Descontar_Base_Iglesia',
          'descontarBaseIglesia',
          'descontar_base_iglesia',
          'Descuenta_Base_Iglesia',
          'descuentaBaseIglesia'
        )
      );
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
        descontarBaseIglesia: descontarBaseIglesiaFlag ?? false,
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

export function normalizeTcMode(raw: unknown): TcMode | undefined {
  if (typeof raw !== 'string') return undefined;
  const norm = raw
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (!norm) return undefined;
  if (norm === 'AUTOMATICO' || norm === 'AUTO' || norm === 'AUTOMATIC') return 'AUTOMATICO';
  if (norm === 'MANUAL' || norm === 'CONFIRMACION' || norm === 'CONFIRMATION') return 'MANUAL';
  return undefined;
}

export function extractTcModeFromConfig(config: Record<string, unknown> | unknown[] | null): TcMode {
  if (!config || typeof config !== 'object') return 'MANUAL';
  if (Array.isArray(config)) {
    for (const item of config) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const k = String(getFieldCI(r, 'Clave', 'clave', 'Key', 'key', 'Parametro', 'parametro', 'Nombre', 'nombre') ?? '').toLowerCase();
      if (k && (k.includes('modo') || k.includes('mode')) && (k.includes('tc') || k.includes('cambio') || k.includes('bcb'))) {
        const v = getFieldCI(r, 'Valor', 'valor', 'Value', 'value');
        const mode = normalizeTcMode(v);
        if (mode) return mode;
      }
    }
    return 'MANUAL';
  }
  const direct = normalizeTcMode(
    getFieldCI(
      config,
      'modoTc',
      'Modo_TC',
      'modo_tc',
      'tcModo',
      'TC_Modo',
      'tc_modo',
      'modalidadTc',
      'Modalidad_TC',
      'modoActualizacionTc',
      'Modo_Actualizacion_TC',
      'modo',
      'Modo',
      'modalidad',
      'Modalidad'
    )
  );
  return direct ?? 'MANUAL';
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
    let obj = raw as Record<string, unknown>;
    if (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)) {
      obj = obj.data as Record<string, unknown>;
    }
    const rawVal = getFieldCI(
      obj,
      'valor',
      'Valor',
      'tc',
      'TC',
      'TC_Aplicado',
      'tcAplicado',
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
      'fecha_tc',
      'Fecha_Aplicado',
      'fechaAplicado',
      'date',
      'Updated_At',
      'updatedAt',
      'Created_At',
      'createdAt'
    );
    const rawFuente = getFieldCI(obj, 'Fuente', 'fuente', 'Origen', 'origen', 'Observacion', 'observacion');
    const modo = normalizeTcMode(
      getFieldCI(
        obj,
        'modo',
        'Modo',
        'modalidad',
        'Modalidad',
        'modoTc',
        'Modo_TC',
        'tcModo',
        'TC_Modo',
        'modoActualizacion'
      )
    );
    const fechaStr =
      parseIsoDateSafe(rawFecha) ||
      (rawFecha !== undefined ? String(rawFecha).trim() : undefined);
    if ((val === null || val <= 0) && !fechaStr && !modo) return null;
    return {
      ...obj,
      valor: val !== null && val > 0 ? val : null,
      fecha: fechaStr,
      fuente: rawFuente !== undefined ? String(rawFuente).trim() : undefined,
      ...(modo ? { modo } : {}),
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
      nombreEs: typeof r.nombreEs === 'string' ? r.nombreEs : undefined,
      nombreDe: typeof r.nombreDe === 'string' ? r.nombreDe : undefined,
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
    regularizacionHistoricaBs: toNullableNumber(
      getFieldCI(d, 'regularizacionHistoricaBs', 'ajusteRedondeoHistoricoBs')
    ),
    regularizacionHistoricaUsd: toNullableNumber(
      getFieldCI(d, 'regularizacionHistoricaUsd', 'ajusteRedondeoHistoricoUsd')
    ),
    tcUtilizado: toNullableNumber(
      getFieldCI(d, 'tcUtilizado', 'tcCierre', 'TC_Cierre', 'tcValoracion', 'tc', 'tipoCambio')
    ),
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
    totalPasivosPatrimonioBs: toNullableNumber(d.totalPasivosPatrimonioBs),
    totalPasivosPatrimonioUsd: toNullableNumber(d.totalPasivosPatrimonioUsd),
    diferenciaCuadreBs: toNullableNumber(d.diferenciaCuadreBs),
    diferenciaCuadreUsd: toNullableNumber(d.diferenciaCuadreUsd),
    diferenciaContableRealBs: toNullableNumber(
      getFieldCI(d, 'diferenciaContableRealBs', 'diferenciaRealBs', 'diferenciaContableBs')
    ),
    diferenciaContableRealUsd: toNullableNumber(
      getFieldCI(d, 'diferenciaContableRealUsd', 'diferenciaRealUsd', 'diferenciaContableUsd')
    ),
    redondeoPresentacionBs: toNullableNumber(
      getFieldCI(d, 'redondeoPresentacionBs', 'diferenciaRedondeoPresentacionBs', 'redondeoBs')
    ),
    redondeoPresentacionUsd: toNullableNumber(
      getFieldCI(d, 'redondeoPresentacionUsd', 'diferenciaRedondeoPresentacionUsd', 'redondeoUsd')
    ),
    redondeoActivosBs: toNullableNumber(getFieldCI(d, 'redondeoActivosBs')),
    redondeoPasivosBs: toNullableNumber(getFieldCI(d, 'redondeoPasivosBs')),
    redondeoPatrimonioBs: toNullableNumber(getFieldCI(d, 'redondeoPatrimonioBs')),
    redondeoResultadosBs: toNullableNumber(getFieldCI(d, 'redondeoResultadosBs')),
    regularizacionHistoricaBs: toNullableNumber(
      getFieldCI(d, 'regularizacionHistoricaBs', 'ajusteRedondeoHistoricoBs')
    ),
    regularizacionHistoricaUsd: toNullableNumber(
      getFieldCI(d, 'regularizacionHistoricaUsd', 'ajusteRedondeoHistoricoUsd')
    ),
    tcUtilizado: toNullableNumber(d.tcUtilizado ?? d.tcValoracion ?? d.tc ?? d.tipoCambio),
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
        const origenRaw = getFieldCI(r, 'Origen', 'origen', 'Subtipo', 'subtipo');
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
          saldoBs: toNullableNumber(
            getFieldCI(r, 'saldoBs', 'saldo_bs', 'saldoContableBs', 'saldoHistoricoBs')
          ),
          saldoHoyBs: toNullableNumber(getFieldCI(r, 'saldoHoyBs', 'saldo_hoy_bs')),
          origen: origenRaw !== undefined ? String(origenRaw).trim().toUpperCase() : undefined,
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
    tcUtilizado: toNullableNumber(
      getFieldCI(d, 'tcUtilizado', 'tcCierre', 'TC_Cierre', 'tcValoracion', 'tc', 'tipoCambio')
    ),
    movimientos,
  };
}

function unwrapChurchObject(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  let obj = raw as Record<string, unknown>;
  if (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)) {
    obj = obj.data as Record<string, unknown>;
  }
  const nestedSummary = getFieldCI(obj, 'summary', 'resumen', 'detalleResumen');
  if (nestedSummary && typeof nestedSummary === 'object' && !Array.isArray(nestedSummary)) {
    return {
      ...obj,
      ...(nestedSummary as Record<string, unknown>),
    };
  }
  return obj;
}

function pickNestedBsUsd(
  obj: Record<string, unknown>,
  bsKeys: string[],
  usdKeys: string[],
  objectKeys: string[] = []
): { bs: number | null; usd: number | null } {
  let bs = toNullableNumber(getFieldCI(obj, ...bsKeys));
  let usd = toNullableNumber(getFieldCI(obj, ...usdKeys));
  if ((bs === null || usd === null) && objectKeys.length > 0) {
    for (const ok of objectKeys) {
      const sub = getFieldCI(obj, ok);
      if (sub && typeof sub === 'object' && !Array.isArray(sub)) {
        const sObj = sub as Record<string, unknown>;
        if (bs === null) bs = toNullableNumber(getFieldCI(sObj, 'bs', 'Bs', 'montoBs', 'importeBs', 'valorBs'));
        if (usd === null) usd = toNullableNumber(getFieldCI(sObj, 'usd', 'USD', 'Usd', 'montoUsd', 'importeUsd', 'valorUsd'));
      }
    }
  }
  return { bs, usd };
}

export function normalizeChurchSummary(raw: unknown, gestionFallback = ''): ChurchSummaryData | null {
  const d = unwrapChurchObject(raw);
  if (!d) return null;

  const rawGestion = getFieldCI(d, 'gestion', 'ID_Gestion', 'idGestion', 'periodo', 'gestionId');
  const gestionStr =
    rawGestion !== undefined && rawGestion !== null && String(rawGestion).trim()
      ? String(rawGestion).trim()
      : gestionFallback || undefined;

  const rawAnioField = getFieldCI(d, 'anio', 'Año', 'Anio', 'year');
  const hasExplicitNullAnio = d.anio === null || d.year === null;
  let anio = hasExplicitNullAnio ? null : toNullableNumber(rawAnioField);
  if (anio === null && !hasExplicitNullAnio && gestionStr) {
    const ym = gestionStr.match(/\b(20\d{2}|19\d{2})\b/);
    if (ym) anio = Number(ym[1]);
  }

  const tipoCalc = String(getFieldCI(d, 'tipoCalculo', 'modo', 'tipo', 'modalidad') ?? '').toUpperCase();
  const explicitHist = toBoolFlag(getFieldCI(d, 'esHistorica', 'esGestionHistorica', 'historica'));
  const esHistorica =
    explicitHist !== undefined
      ? explicitHist
      : tipoCalc.includes('HIST')
        ? true
        : anio !== null
          ? anio <= 2025
          : undefined;

  const ingresos = pickNestedBsUsd(
    d,
    ['ingresosSujetosBs', 'ingresos_sujetos_bs', 'ingresosSujetos10Bs', 'ingresosConDiezmoBs', 'ingresosBs'],
    ['ingresosSujetosUsd', 'ingresos_sujetos_usd', 'ingresosSujetos10Usd', 'ingresosConDiezmoUsd', 'ingresosUsd'],
    ['ingresosSujetos', 'ingresos_sujetos', 'ingresos']
  );
  const descuentos = pickNestedBsUsd(
    d,
    [
      'descuentosBaseBs',
      'descuentos_base_bs',
      'deduccionesBs',
      'deducciones_bs',
      'deduccionesBaseBs',
      'descuentosBs',
      'descuentoBaseBs',
      'gastosDeduciblesBs',
    ],
    [
      'descuentosBaseUsd',
      'descuentos_base_usd',
      'deduccionesUsd',
      'deducciones_usd',
      'deduccionesBaseUsd',
      'descuentosUsd',
      'descuentoBaseUsd',
      'gastosDeduciblesUsd',
    ],
    ['descuentosBase', 'descuentos_base', 'deducciones', 'descuentos']
  );
  const base = pickNestedBsUsd(
    d,
    ['baseCalculoBs', 'base_calculo_bs', 'base10Bs', 'baseDiezmoBs', 'baseBs'],
    ['baseCalculoUsd', 'base_calculo_usd', 'base10Usd', 'baseDiezmoUsd', 'baseUsd'],
    ['baseCalculo', 'base_calculo', 'base10', 'base']
  );
  const baseCalculoBs = base.bs ?? (ingresos.bs !== null ? Math.round(Math.max(0, ingresos.bs - (descuentos.bs ?? 0)) * 100) / 100 : null);
  const baseCalculoUsd = base.usd ?? (ingresos.usd !== null ? Math.round(Math.max(0, ingresos.usd - (descuentos.usd ?? 0)) * 100) / 100 : null);

  const calcHist = pickNestedBsUsd(
    d,
    ['calculadoHistoricoBs', 'importeCalculadoBs', 'diezmoCalculadoBs', 'iglesia10Bs', 'calculadoBs', 'correspondienteBs'],
    ['calculadoHistoricoUsd', 'importeCalculadoUsd', 'diezmoCalculadoUsd', 'iglesia10Usd', 'calculadoUsd', 'correspondienteUsd'],
    ['calculadoHistorico', 'calculado']
  );
  const recHist = pickNestedBsUsd(
    d,
    [
      'reconocidoHistoricoBs',
      'reconocido_historico_bs',
      'reconocimientoHistoricoBs',
      'reconocimiento_historico_bs',
      'importeReconocidoBs',
      'reconocidoContableBs',
      'reconocimientoBs',
      'reconocidoBs',
      'saldoReconocidoBs',
    ],
    [
      'reconocidoHistoricoUsd',
      'reconocido_historico_usd',
      'reconocimientoHistoricoUsd',
      'reconocimiento_historico_usd',
      'importeReconocidoUsd',
      'reconocidoContableUsd',
      'reconocimientoUsd',
      'reconocidoUsd',
      'saldoReconocidoUsd',
    ],
    ['reconocidoHistorico', 'reconocimientoHistorico', 'reconocimiento', 'reconocido']
  );

  const rawDiffBs = toNullableNumber(
    getFieldCI(d, 'diferenciaRedondeoBs', 'diferenciaHistoricaBs', 'diferenciaBs', 'redondeoBs')
  );
  const rawDiffUsd = toNullableNumber(
    getFieldCI(d, 'diferenciaRedondeoUsd', 'diferenciaHistoricaUsd', 'diferenciaUsd', 'redondeoUsd')
  );
  const diferenciaRedondeoBs =
    rawDiffBs !== null
      ? rawDiffBs
      : calcHist.bs !== null && recHist.bs !== null
        ? Math.round((calcHist.bs - recHist.bs) * 100) / 100
        : null;
  const diferenciaRedondeoUsd =
    rawDiffUsd !== null
      ? rawDiffUsd
      : calcHist.usd !== null && recHist.usd !== null
        ? Math.round((calcHist.usd - recHist.usd) * 100) / 100
        : null;

  const debo = pickNestedBsUsd(
    d,
    [
      'deboEntregarBs',
      'debo_entregar_bs',
      'diezmoCalculadoBs',
      'iglesia10Bs',
      'diezmo10Bs',
      'diezmoBs',
      'obligacionBs',
      'obligacionGeneradaBs',
      'calculadoBs',
      'correspondienteBs',
    ],
    [
      'deboEntregarUsd',
      'debo_entregar_usd',
      'diezmoCalculadoUsd',
      'iglesia10Usd',
      'diezmo10Usd',
      'diezmoUsd',
      'obligacionUsd',
      'obligacionGeneradaUsd',
      'calculadoUsd',
      'correspondienteUsd',
    ],
    ['deboEntregar', 'debo_entregar', 'diezmoCalculado', 'iglesia10']
  );

  // Never conflate reconocidoHistorico with money actually paid/delivered
  const pagadoEfectivo = pickNestedBsUsd(
    d,
    ['pagadoEfectivoBs', 'efectivamentePagadoBs', 'entregadoBs', 'entregado_bs', 'aportadoBs', 'pagadoBs'],
    ['pagadoEfectivoUsd', 'efectivamentePagadoUsd', 'entregadoUsd', 'entregado_usd', 'aportadoUsd', 'pagadoUsd'],
    ['entregado', 'pagadoEfectivo', 'aportado']
  );

  const transferido = pickNestedBsUsd(
    d,
    ['transferidoPasivoBs', 'transferido_pasivo_bs', 'pasivoBs', 'transferidoBs'],
    ['transferidoPasivoUsd', 'transferido_pasivo_usd', 'pasivoUsd', 'transferidoUsd'],
    ['transferidoPasivo', 'transferido_pasivo']
  );

  const ajusteAnterior = pickNestedBsUsd(
    d,
    [
      'ajusteGestionesAnterioresBs',
      'ajuste_gestiones_anteriores_bs',
      'ajustesGestionesAnterioresBs',
      'diferenciaAnteriorBs',
      'diferencia_anterior_bs',
      'ajusteAnteriorBs',
      'ajusteReaperturaBs',
      'ajusteDiferenciaAnteriorBs',
    ],
    [
      'ajusteGestionesAnterioresUsd',
      'ajuste_gestiones_anteriores_usd',
      'ajustesGestionesAnterioresUsd',
      'diferenciaAnteriorUsd',
      'diferencia_anterior_usd',
      'ajusteAnteriorUsd',
      'ajusteReaperturaUsd',
      'ajusteDiferenciaAnteriorUsd',
    ],
    ['ajusteGestionesAnteriores', 'ajustesGestionesAnteriores', 'diferenciaAnterior', 'ajusteAnterior']
  );

  const saldoFavor = pickNestedBsUsd(
    d,
    ['saldoFavorBs', 'saldo_favor_bs', 'saldoAFavorBs', 'saldo_a_favor_bs', 'creditoFavorBs'],
    ['saldoFavorUsd', 'saldo_favor_usd', 'saldoAFavorUsd', 'saldo_a_favor_usd', 'creditoFavorUsd'],
    ['saldoFavor', 'saldoAFavor']
  );

  const saldoFirmado = pickNestedBsUsd(
    d,
    ['saldoFirmadoBs', 'saldo_firmado_bs', 'saldoConSignoBs', 'saldoNetoBs'],
    ['saldoFirmadoUsd', 'saldo_firmado_usd', 'saldoConSignoUsd', 'saldoNetoUsd'],
    ['saldoFirmado']
  );

  // Strictly respect pendienteBs / quedaPorEntregarBs returned by backend
  const queda = pickNestedBsUsd(
    d,
    [
      'quedaPorEntregarBs',
      'queda_por_entregar_bs',
      'pendienteGestionBs',
      'pendienteGestionActualBs',
      'pendienteActualBs',
      'pendienteBs',
      'saldoBs',
    ],
    [
      'quedaPorEntregarUsd',
      'queda_por_entregar_usd',
      'pendienteGestionUsd',
      'pendienteGestionActualUsd',
      'pendienteActualUsd',
      'pendienteUsd',
      'saldoUsd',
    ],
    ['quedaPorEntregar', 'queda_por_entregar', 'pendienteGestion', 'pendiente']
  );
  const pendienteDirect = pickNestedBsUsd(
    d,
    ['pendienteBs', 'quedaPorEntregarBs', 'pendienteGestionBs', 'pendienteGestionActualBs', 'pendienteActualBs', 'saldoBs'],
    ['pendienteUsd', 'quedaPorEntregarUsd', 'pendienteGestionUsd', 'pendienteGestionActualUsd', 'pendienteActualUsd', 'saldoUsd'],
    ['pendiente', 'quedaPorEntregar']
  );

  const effectiveSaldoFavorBs =
    saldoFavor.bs !== null
      ? Math.max(0, saldoFavor.bs)
      : saldoFirmado.bs !== null && saldoFirmado.bs < -0.004
        ? Math.round(Math.abs(saldoFirmado.bs) * 100) / 100
        : null;
  const effectiveSaldoFavorUsd =
    saldoFavor.usd !== null
      ? Math.max(0, saldoFavor.usd)
      : saldoFirmado.usd !== null && saldoFirmado.usd < -0.004
        ? Math.round(Math.abs(saldoFirmado.usd) * 100) / 100
        : null;

  const pagosAnt = pickNestedBsUsd(
    d,
    ['pagosAnterioresBs', 'pagoObligacionesAnterioresBs', 'anterioresPagadoBs'],
    ['pagosAnterioresUsd', 'pagoObligacionesAnterioresUsd', 'anterioresPagadoUsd'],
    ['pagosAnteriores']
  );
  const saldoHist = pickNestedBsUsd(
    d,
    [
      'saldoHistoricoBs',
      'pendienteHistoricoBs',
      'pendienteGestionesAnterioresBs',
      'pendienteAnteriorBs',
      'saldoHistoricoHasta2025Bs',
    ],
    [
      'saldoHistoricoUsd',
      'pendienteHistoricoUsd',
      'pendienteGestionesAnterioresUsd',
      'pendienteAnteriorUsd',
      'saldoHistoricoHasta2025Usd',
    ],
    ['saldoHistorico', 'pendienteGestionesAnteriores']
  );
  const pendTotal = pickNestedBsUsd(
    d,
    ['pendienteTotalBs', 'totalPendienteBs', 'totalPorPagarBs', 'totalPagarBs'],
    ['pendienteTotalUsd', 'totalPendienteUsd', 'totalPorPagarUsd', 'totalPagarUsd'],
    ['pendienteTotal', 'totalPendiente', 'totalPorPagar']
  );
  const rawVerifiedAt = getFieldCI(d, 'verifiedAt', 'verificadoEn', 'fechaVerificacion', 'fechaServidor');
  const verifiedAt =
    typeof rawVerifiedAt === 'string' && rawVerifiedAt.trim() ? rawVerifiedAt.trim() : null;

  const hasAnyNumeric = [
    ingresos.bs,
    descuentos.bs,
    baseCalculoBs,
    debo.bs,
    pagadoEfectivo.bs,
    transferido.bs,
    ajusteAnterior.bs,
    effectiveSaldoFavorBs,
    saldoFirmado.bs,
    queda.bs,
    pendienteDirect.bs,
    calcHist.bs,
    recHist.bs,
  ].some((v) => v !== null);
  if (!hasAnyNumeric && !gestionStr) return null;

  return {
    gestion: gestionStr,
    anio,
    esHistorica,
    ingresosSujetosBs: ingresos.bs,
    ingresosSujetosUsd: ingresos.usd,
    descuentosBaseBs: descuentos.bs,
    descuentosBaseUsd: descuentos.usd,
    baseCalculoBs,
    baseCalculoUsd,
    deboEntregarBs: debo.bs,
    deboEntregarUsd: debo.usd,
    diezmoCalculadoBs: debo.bs,
    diezmoCalculadoUsd: debo.usd,
    entregadoBs: pagadoEfectivo.bs,
    entregadoUsd: pagadoEfectivo.usd,
    aportadoBs: pagadoEfectivo.bs,
    aportadoUsd: pagadoEfectivo.usd,
    transferidoPasivoBs: transferido.bs,
    transferidoPasivoUsd: transferido.usd,
    ajusteGestionesAnterioresBs: ajusteAnterior.bs,
    ajusteGestionesAnterioresUsd: ajusteAnterior.usd,
    saldoFavorBs: effectiveSaldoFavorBs,
    saldoFavorUsd: effectiveSaldoFavorUsd,
    saldoFirmadoBs: saldoFirmado.bs,
    saldoFirmadoUsd: saldoFirmado.usd,
    quedaPorEntregarBs: queda.bs,
    quedaPorEntregarUsd: queda.usd,
    pendienteBs: pendienteDirect.bs,
    pendienteUsd: pendienteDirect.usd,
    calculadoHistoricoBs: calcHist.bs,
    calculadoHistoricoUsd: calcHist.usd,
    reconocidoHistoricoBs: recHist.bs,
    reconocidoHistoricoUsd: recHist.usd,
    diferenciaRedondeoBs,
    diferenciaRedondeoUsd,
    pagadoEfectivoBs: pagadoEfectivo.bs,
    pagadoEfectivoUsd: pagadoEfectivo.usd,
    pagosAnterioresBs: pagosAnt.bs,
    pagosAnterioresUsd: pagosAnt.usd,
    saldoHistoricoBs: saldoHist.bs,
    saldoHistoricoUsd: saldoHist.usd,
    pendienteTotalBs: pendTotal.bs,
    pendienteTotalUsd: pendTotal.usd,
    verifiedAt,
    detalle: Array.isArray(d.detalle) ? (d.detalle as Array<Record<string, unknown>>) : undefined,
  };
}

export function classifyChurchRecord(r: Record<string, unknown>): ChurchRecordItem['categoria'] {
  const rawType = String(r.tipo ?? r.Tipo ?? r.categoria ?? r.Categoria ?? r.clase ?? '').toLowerCase();
  const glosa = String(r.concepto ?? r.Concepto ?? r.glosa ?? r.Glosa ?? r.descripcion ?? '').toLowerCase();
  const oblRef = String(r.obligacionId ?? r.ID_Obligacion ?? r.idObligacion ?? '').trim().toUpperCase();

  if (
    rawType.includes('reconoc') ||
    rawType.includes('redondeo') ||
    rawType.includes('saldo_historico')
  ) {
    return 'reconocimiento_historico';
  }

  if (
    rawType.includes('ajuste') ||
    rawType.includes('reapertura') ||
    rawType.includes('diferencia_anterior') ||
    glosa.includes('ajuste de gestiones anteriores') ||
    glosa.includes('ajuste gestion anterior')
  ) {
    return 'ajuste_anterior';
  }

  const isPriorPayment =
    r.esPagoAnterior === true ||
    oblRef === 'IGLESIA_HISTORICA' ||
    rawType.includes('anterior') ||
    rawType.includes('obligacion') ||
    rawType.includes('pasivo_pago') ||
    rawType.includes('pago_anterior') ||
    (rawType.includes('pago') && Boolean(r.gestionOrigen || r.Gestion_Origen || oblRef));
  if (isPriorPayment) return 'pago_anterior';

  const isTransfer =
    r.esTransferenciaPasivo === true ||
    rawType.includes('pasivo') ||
    rawType.includes('transfer') ||
    rawType.includes('cierre') ||
    glosa.includes('transferencia al pasivo');
  if (isTransfer) return 'transferencia_pasivo';

  if (rawType.includes('descuento') || rawType.includes('deduc') || rawType.includes('rebaja')) {
    return 'descuento_base';
  }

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
      const categoria = classifyChurchRecord(r);
      const rawGestionRegistro = getFieldCI(
        r,
        'ID_Gestion_Registro',
        'idGestionRegistro',
        'gestionRegistro',
        'Gestion_Registro'
      );
      const gestionRegistro =
        rawGestionRegistro !== undefined && rawGestionRegistro !== null
          ? String(rawGestionRegistro).trim()
          : '';
      const rawBaseGestion = String(r.gestion ?? r.Gestion ?? r.ID_Gestion ?? r.idGestion ?? '').trim();
      const rawGestionOrigen = getFieldCI(
        r,
        'ID_Gestion_Origen',
        'idGestionOrigen',
        'gestionOrigen',
        'Gestion_Origen'
      );
      const gestionOrigenExplicit =
        rawGestionOrigen !== undefined && rawGestionOrigen !== null
          ? String(rawGestionOrigen).trim()
          : '';
      // For AJUSTE_GESTION_ANTERIOR, associate the record with its destination fiscal year
      // (ID_Gestion_Registro) while preserving the origin fiscal year in gestionOrigen.
      // For RECONOCIMIENTO_HISTORICO, preserve the fiscal year of recognition (ID_Gestion /
      // ID_Gestion_Origen) even if recorded later in another gestion (ID_Gestion_Registro).
      const gestion =
        categoria === 'reconocimiento_historico'
          ? rawBaseGestion || gestionOrigenExplicit || gestionRegistro || String(gestionFallback ?? '').trim()
          : gestionRegistro || rawBaseGestion || String(gestionFallback ?? '').trim();
      const gestionOrigen =
        gestionOrigenExplicit ||
        (categoria !== 'reconocimiento_historico' &&
        gestionRegistro &&
        rawBaseGestion &&
        rawBaseGestion !== gestionRegistro
          ? rawBaseGestion
          : '');
      const fecha =
        getDateIsoCI(r, 'Fecha_Contable', 'fechaContable', 'fecha_contable', 'Fecha', 'fecha') || undefined;
      const oblRaw = r.obligacionId ?? r.ID_Obligacion ?? r.idObligacion;
      return {
        ...r,
        id,
        gestion: gestion || undefined,
        gestionRegistro: gestionRegistro || undefined,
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
        montoBs: toNullableNumber(
          r.montoBs ??
            r.Monto_Bs ??
            r.importeBs ??
            r.Importe_Bs ??
            r.diferenciaAnteriorBs ??
            r.Diferencia_Anterior_Bs ??
            r.ajusteBs ??
            r.Ajuste_Bs ??
            r.bs ??
            r.Bs
        ),
        montoUsd: toNullableNumber(
          r.montoUsd ??
            r.Monto_USD ??
            r.importeUsd ??
            r.Importe_USD ??
            r.diferenciaAnteriorUsd ??
            r.Diferencia_Anterior_USD ??
            r.ajusteUsd ??
            r.Ajuste_USD ??
            r.usd ??
            r.USD
        ),
        baseBs: toNullableNumber(r.baseBs ?? r.Base_Bs ?? r.baseCalculoBs),
        baseUsd: toNullableNumber(r.baseUsd ?? r.Base_USD ?? r.baseCalculoUsd),
        estado: typeof (r.estado ?? r.Estado) === 'string' ? String(r.estado ?? r.Estado) : undefined,
        gestionOrigen: gestionOrigen || undefined,
        obligacionId: typeof oblRaw === 'string' && oblRaw.trim() ? oblRaw.trim() : undefined,
        esPagoAnterior: categoria === 'pago_anterior',
        esTransferenciaPasivo: categoria === 'transferencia_pasivo',
      } as ChurchRecordItem;
    })
    .filter((x): x is ChurchRecordItem => x !== null);
}

export function stripAccountCodePrefix(
  rawName: string,
  codigo?: string,
  cuentaId?: string
): string {
  let clean = (rawName || '').trim();
  if (!clean) return clean;
  const prefixes = [codigo, cuentaId]
    .map((p) => (p || '').trim())
    .filter((p, idx, arr) => Boolean(p) && arr.indexOf(p) === idx)
    .sort((a, b) => b.length - a.length);

  let stripped = false;
  for (const prefix of prefixes) {
    if (clean.length <= prefix.length) continue;
    if (clean.slice(0, prefix.length).toUpperCase() === prefix.toUpperCase()) {
      const rest = clean.slice(prefix.length).replace(/^[\s\-–—:·|]+/, '').trim();
      if (rest) {
        clean = rest;
        stripped = true;
        break;
      }
    }
  }
  if (!stripped) {
    const codeMatch = clean.match(/^(?:\d+(?:\.\d+)+|\d{3,}|[A-Z]\d{2,4})\s*[—–\-·|:]\s+(.+)$/);
    if (codeMatch && codeMatch[1].trim()) {
      clean = codeMatch[1].trim();
    }
  }
  return clean;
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
      const cuentaId =
        r.id !== undefined || r.ID_Cuenta !== undefined || r.cuentaId !== undefined
          ? String(r.cuentaId ?? r.ID_Cuenta ?? r.id)
          : undefined;
      const codigo = String(r.codigo ?? r.Codigo ?? r.cuentaCodigo ?? '').trim();
      const rawNombreEs =
        typeof (r.nombreEs ?? r.Nombre_ES) === 'string'
          ? String(r.nombreEs ?? r.Nombre_ES).trim()
          : '';
      const rawNombreDe =
        typeof (r.nombreDe ?? r.Nombre_DE) === 'string'
          ? String(r.nombreDe ?? r.Nombre_DE).trim()
          : '';
      const rawNombre = String(
        rawNombreEs || r.nombre || r.Nombre || r.cuenta || rawNombreDe || '—'
      );
      const cleanNombre = stripAccountCodePrefix(rawNombre, codigo, cuentaId) || rawNombre;
      const cleanEs = rawNombreEs
        ? stripAccountCodePrefix(rawNombreEs, codigo, cuentaId) || rawNombreEs
        : undefined;
      const cleanDe = rawNombreDe
        ? stripAccountCodePrefix(rawNombreDe, codigo, cuentaId) || rawNombreDe
        : undefined;

      return {
        cuentaId,
        codigo,
        nombre: cleanNombre,
        nombreEs: cleanEs,
        nombreDe: cleanDe,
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
    'fechaHasta',
    'Fecha_Hasta',
    'proximaFecha',
    'date'
  );
  const churchCategoria = entidad === 'iglesia' ? classifyChurchRecord(datos) : null;
  const gestion =
    entidad === 'iglesia'
      ? churchCategoria === 'reconocimiento_historico'
        ? str(
            'gestion',
            'Gestion',
            'ID_Gestion',
            'idGestion',
            'ID_Gestion_Origen',
            'idGestionOrigen',
            'gestionOrigen',
            'Gestion_Origen',
            'ID_Gestion_Registro',
            'idGestionRegistro',
            'gestionRegistro',
            'Gestion_Registro',
            'periodo',
            'Periodo'
          )
        : str(
            'ID_Gestion_Registro',
            'idGestionRegistro',
            'gestionRegistro',
            'Gestion_Registro',
            'gestion',
            'Gestion',
            'ID_Gestion',
            'idGestion',
            'periodo',
            'Periodo'
          )
      : str('gestion', 'Gestion', 'ID_Gestion', 'idGestion', 'periodo', 'Periodo');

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
  const unwrapped =
    raw && typeof raw === 'object' && !Array.isArray(raw) && (raw as Record<string, unknown>).data && typeof (raw as Record<string, unknown>).data === 'object'
      ? (raw as Record<string, unknown>).data
      : raw;
  const list = Array.isArray(unwrapped)
    ? unwrapped
    : unwrapped && typeof unwrapped === 'object'
      ? ((unwrapped as Record<string, unknown>).obligations ||
          (unwrapped as Record<string, unknown>).obligaciones ||
          (unwrapped as Record<string, unknown>).pendientes ||
          (unwrapped as Record<string, unknown>).items ||
          (unwrapped as Record<string, unknown>).rows ||
          [])
      : [];
  if (!Array.isArray(list)) return [];

  const seen = new Set<string>();
  const out: ChurchObligationItem[] = [];

  list.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const r = item as Record<string, unknown>;

    const hasExplicitNullAnio = r.anio === null || r.year === null;
    const anio = hasExplicitNullAnio ? null : toNullableNumber(getFieldCI(r, 'anio', 'Año', 'Anio', 'year'));

    const rawNombreVal = getFieldCI(r, 'nombre', 'Nombre', 'concepto', 'Concepto', 'descripcion', 'Descripcion');
    const rawNombreStr = rawNombreVal !== undefined ? String(rawNombreVal).trim() : '';

    const rawGestionIdVal = getFieldCI(
      r,
      'gestionId',
      'gestion_id',
      'ID_Obligacion',
      'idObligacion',
      'id',
      'codigo',
      'ID_Gestion',
      'idGestion',
      'gestion'
    );
    const rawIdStr = rawGestionIdVal !== undefined ? String(rawGestionIdVal).trim() : '';

    const isHistoricaId =
      rawIdStr.toUpperCase() === 'IGLESIA_HISTORICA' ||
      (anio === null &&
        (rawNombreStr.toLowerCase().includes('saldo histórico') ||
          rawNombreStr.toLowerCase().includes('saldo historico') ||
          rawNombreStr.toLowerCase().includes('hasta 2025')));

    const canonicalId = isHistoricaId
      ? 'IGLESIA_HISTORICA'
      : rawIdStr ||
        (anio !== null ? `GES_${anio}` : `${gestionFallback || 'obl'}_${idx}`);

    const dedupeKey = isHistoricaId
      ? 'IGLESIA_HISTORICA'
      : canonicalId.toUpperCase();
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    const rawGestion = r.gestion ?? r.ID_Gestion ?? r.idGestion;
    const gestion =
      rawGestion === null || isHistoricaId || anio === null
        ? rawGestion === null
          ? null
          : typeof rawGestion === 'string' && rawGestion.trim()
            ? rawGestion.trim()
            : null
        : typeof rawGestion === 'string' || typeof rawGestion === 'number'
          ? String(rawGestion).trim()
          : canonicalId || gestionFallback || undefined;

    const rawNombre =
      rawNombreStr || (isHistoricaId ? 'Saldo histórico hasta 2025' : undefined);

    const esHistorica =
      toBoolFlag(getFieldCI(r, 'esHistorica', 'esGestionHistorica', 'historica')) ??
      (isHistoricaId || anio === null || (anio !== null && anio <= 2025));

    const calculado = pickNestedBsUsd(
      r,
      ['calculadoBs', 'calculadoHistoricoBs', 'importeCalculadoBs', 'diezmoCalculadoBs', 'obligacionBs', 'montoBs'],
      ['calculadoUsd', 'calculadoHistoricoUsd', 'importeCalculadoUsd', 'diezmoCalculadoUsd', 'obligacionUsd', 'montoUsd'],
      ['calculado', 'calculadoHistorico']
    );
    const reconocidoExplicit = pickNestedBsUsd(
      r,
      [
        'reconocidoBs',
        'reconocidoHistoricoBs',
        'importeReconocidoBs',
        'importeReconocidoHistoricoBs',
        'saldoReconocidoBs',
        'totalReconocidoBs',
        'saldoInicialBs',
        'importeInicialBs',
        'montoInicialBs',
        'montoOriginalBs',
        'saldoOriginalBs',
        'obligacionOriginalBs',
        'importeObligacionBs',
        'obligacionBs',
        'montoBs',
        'importeBs',
        'totalBs',
        'saldoHistoricoBs',
        'deudaInicialBs',
      ],
      [
        'reconocidoUsd',
        'reconocidoHistoricoUsd',
        'importeReconocidoUsd',
        'importeReconocidoHistoricoUsd',
        'saldoReconocidoUsd',
        'totalReconocidoUsd',
        'saldoInicialUsd',
        'importeInicialUsd',
        'montoInicialUsd',
        'montoOriginalUsd',
        'saldoOriginalUsd',
        'obligacionOriginalUsd',
        'importeObligacionUsd',
        'obligacionUsd',
        'montoUsd',
        'importeUsd',
        'totalUsd',
        'saldoHistoricoUsd',
        'deudaInicialUsd',
      ],
      ['reconocido', 'reconocidoHistorico', 'saldoInicial', 'montoOriginal', 'obligacion']
    );

    const pagado = pickNestedBsUsd(
      r,
      ['pagadoBs', 'entregadoBs', 'aportadoBs', 'pagadoEfectivoBs'],
      ['pagadoUsd', 'entregadoUsd', 'aportadoUsd', 'pagadoEfectivoUsd'],
      ['pagado']
    );
    const pendiente = pickNestedBsUsd(
      r,
      ['pendienteBs', 'saldoPendienteBs', 'saldoBs'],
      ['pendienteUsd', 'saldoPendienteUsd', 'saldoUsd'],
      ['pendiente']
    );

    // Dynamic recognized amount fallback: if backend only sends pagadoBs + pendienteBs, Reconocido = Pagado + Pendiente
    const resolvedReconocidoBs =
      reconocidoExplicit.bs !== null
        ? reconocidoExplicit.bs
        : pendiente.bs !== null
          ? Math.round(((pagado.bs ?? 0) + pendiente.bs) * 100) / 100
          : calculado.bs;
    const resolvedReconocidoUsd =
      reconocidoExplicit.usd !== null
        ? reconocidoExplicit.usd
        : pendiente.usd !== null
          ? Math.round(((pagado.usd ?? 0) + pendiente.usd) * 100) / 100
          : calculado.usd;

    const rawDiffBs = toNullableNumber(
      getFieldCI(r, 'diferenciaRedondeoBs', 'diferenciaHistoricaBs', 'diferenciaBs')
    );
    const rawDiffUsd = toNullableNumber(
      getFieldCI(r, 'diferenciaRedondeoUsd', 'diferenciaHistoricaUsd', 'diferenciaUsd')
    );
    const diferenciaRedondeoBs =
      rawDiffBs !== null
        ? rawDiffBs
        : calculado.bs !== null && resolvedReconocidoBs !== null
          ? Math.round((calculado.bs - resolvedReconocidoBs) * 100) / 100
          : null;
    const diferenciaRedondeoUsd =
      rawDiffUsd !== null
        ? rawDiffUsd
        : calculado.usd !== null && resolvedReconocidoUsd !== null
          ? Math.round((calculado.usd - resolvedReconocidoUsd) * 100) / 100
          : null;

    out.push({
      ...r,
      id: canonicalId,
      gestionId: canonicalId,
      anio,
      nombre: rawNombre,
      gestion,
      concepto: rawNombre,
      periodo:
        typeof r.periodo === 'string' && r.periodo.trim()
          ? r.periodo
          : isHistoricaId
            ? rawNombre
            : typeof gestion === 'string'
              ? gestion
              : anio !== null
                ? String(anio)
                : rawNombre,
      fecha: typeof r.fecha === 'string' ? r.fecha : undefined,
      esHistorica,
      calculadoBs: calculado.bs,
      calculadoUsd: calculado.usd,
      reconocidoBs: resolvedReconocidoBs,
      reconocidoUsd: resolvedReconocidoUsd,
      diferenciaRedondeoBs,
      diferenciaRedondeoUsd,
      montoBs:
        toNullableNumber(getFieldCI(r, 'montoBs', 'obligacionBs', 'importeBs', 'bs')) ??
        resolvedReconocidoBs ??
        calculado.bs,
      montoUsd:
        toNullableNumber(getFieldCI(r, 'montoUsd', 'obligacionUsd', 'importeUsd', 'usd')) ??
        resolvedReconocidoUsd ??
        calculado.usd,
      pagadoBs: pagado.bs,
      pagadoUsd: pagado.usd,
      pendienteBs: pendiente.bs,
      pendienteUsd: pendiente.usd,
      estado: typeof (r.estado ?? r.Estado) === 'string' ? String(r.estado ?? r.Estado) : undefined,
    } as ChurchObligationItem);
  });

  return out;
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
      const activo = toBoolFlag(getFieldCI(r, 'Activo', 'activo'));
      if (activo === false) return null;

      const rawId = getFieldCI(r, 'ID_Plantilla', 'idPlantilla', 'plantillaId', 'id');
      const id = rawId !== undefined ? String(rawId).trim() : `tpl_${idx}`;
      if (!id) return null;

      const rawTipo = getFieldCI(r, 'Tipo', 'tipo');
      const rawDatos =
        getFieldCI(r, 'Datos_JSON', 'datosJson', 'datos_json', 'datos', 'Datos') ??
        (Array.isArray(r.lineas) ? { tipo: rawTipo, lineas: r.lineas } : null);
      const datos = parseRecurrentDatos(rawDatos, rawTipo);
      const summary = summarizeDatosLineas(
        datos,
        getFieldCI(r, 'Moneda', 'moneda'),
        getFieldCI(r, 'Importe', 'importe', 'Monto', 'monto')
      );

      const nombreRaw = getFieldCI(r, 'Nombre', 'nombre', 'titulo', 'Titulo', 'descripcion');
      const nombre = nombreRaw !== undefined ? String(nombreRaw).trim() : id;
      const favorito = toBoolFlag(getFieldCI(r, 'Favorito', 'favorito')) ?? false;
      const orden = toNullableNumber(getFieldCI(r, 'Orden', 'orden')) ?? idx;
      const fechaCreacion = getDateIsoCI(r, 'Fecha_Creacion', 'fechaCreacion') || undefined;

      return {
        ...r,
        id,
        nombre: nombre || id,
        descripcion: typeof r.descripcion === 'string' ? r.descripcion : undefined,
        tipo: datos?.tipo ?? (rawTipo !== undefined ? normalizeAsientoTipo(rawTipo) : 'MANUAL'),
        moneda: summary.moneda,
        monto: summary.monto,
        glosa1: summary.glosa1 || undefined,
        glosa2: summary.glosa2 || undefined,
        favorito,
        orden,
        activo: true,
        fechaCreacion,
        datos,
        lineas: datos?.lineas ?? [],
      } as PlantillaItem;
    })
    .filter((x): x is PlantillaItem => x !== null);
}

export function normalizeRecurrentes(data: unknown): RecurrenteScheduleItem[] {
  const list = Array.isArray(data)
    ? data
    : data && typeof data === 'object'
      ? ((data as Record<string, unknown>).recurrentes ||
          (data as Record<string, unknown>).items ||
          [])
      : [];
  if (!Array.isArray(list)) return [];
  return list
    .map((raw, idx) => {
      if (!raw || typeof raw !== 'object') return null;
      const r = raw as Record<string, unknown>;
      const rawId = getFieldCI(r, 'ID_Recurrente', 'idRecurrente', 'recurrenteId', 'id');
      const id = rawId !== undefined ? String(rawId).trim() : `rec_${idx}`;
      if (!id) return null;

      const rawTipo = getFieldCI(r, 'Tipo', 'tipo');
      const rawDatos =
        getFieldCI(r, 'Datos_JSON', 'datosJson', 'datos_json', 'datos', 'Datos') ??
        (Array.isArray(r.lineas) ? { tipo: rawTipo, lineas: r.lineas } : null);
      const datos = parseRecurrentDatos(rawDatos, rawTipo);
      const summary = summarizeDatosLineas(
        datos,
        getFieldCI(r, 'Moneda', 'moneda'),
        getFieldCI(r, 'Importe', 'importe', 'Monto', 'monto')
      );

      const nombreRaw = getFieldCI(r, 'Nombre', 'nombre', 'descripcion', 'glosa');
      const frecuenciaRaw = getFieldCI(r, 'Frecuencia', 'frecuencia');
      const frecuencia = normalizeRecurrentFrequency(frecuenciaRaw) ?? (frecuenciaRaw ? String(frecuenciaRaw).trim().toUpperCase() : undefined);
      const intervalo = Math.max(1, Math.floor(toNullableNumber(getFieldCI(r, 'Intervalo', 'intervalo')) ?? 1));
      const diaProgramado = toNullableNumber(getFieldCI(r, 'Dia_Programado', 'diaProgramado', 'dia_programado'));
      const fechaInicio = getDateIsoCI(r, 'Fecha_Inicio', 'fechaInicio') || undefined;
      const fechaFin = getDateIsoCI(r, 'Fecha_Fin', 'fechaFin') || undefined;
      const proximaFecha = getDateIsoCI(r, 'Proxima_Fecha', 'proximaFecha', 'fecha') || undefined;
      const ultimaGeneracion = getDateIsoCI(r, 'Ultima_Generacion', 'ultimaGeneracion') || undefined;
      const estadoRaw = getFieldCI(r, 'Estado', 'estado');
      const estado = estadoRaw ? String(estadoRaw).trim().toUpperCase() : 'ACTIVO';
      const fechaCreacion = getDateIsoCI(r, 'Fecha_Creacion', 'fechaCreacion') || undefined;
      const gestionRaw = getFieldCI(r, 'ID_Gestion', 'idGestion', 'gestion');

      return {
        ...r,
        id,
        nombre: nombreRaw !== undefined ? String(nombreRaw).trim() : summary.glosa1 || id,
        tipo: datos?.tipo ?? (rawTipo !== undefined ? normalizeAsientoTipo(rawTipo) : 'MANUAL'),
        frecuencia,
        intervalo,
        diaProgramado,
        fechaInicio,
        fechaFin,
        proximaFecha,
        ultimaGeneracion,
        moneda: summary.moneda,
        monto: summary.monto,
        importe: summary.monto,
        glosa1: summary.glosa1 || undefined,
        glosa2: summary.glosa2 || undefined,
        datos,
        estado,
        fechaCreacion,
        gestion: gestionRaw !== undefined ? String(gestionRaw).trim() : undefined,
      } as RecurrenteScheduleItem;
    })
    .filter((x): x is RecurrenteScheduleItem => x !== null);
}

export function normalizePendientes(data: unknown): PendingRecurrentItem[] {
  const list = Array.isArray(data)
    ? data
    : data && typeof data === 'object'
      ? ((data as Record<string, unknown>).pendientes ||
          (data as Record<string, unknown>).recurrentes ||
          (data as Record<string, unknown>).items ||
          [])
      : [];
  if (!Array.isArray(list)) return [];
  return list
    .map((raw, idx) => {
      if (!raw || typeof raw !== 'object') return null;
      const r = raw as Record<string, unknown>;
      const rawId = getFieldCI(r, 'ID_Pendiente', 'idPendiente', 'pendienteId', 'id');
      const id = rawId !== undefined ? String(rawId).trim() : `pend_${idx}`;
      if (!id) return null;

      const rawRecId = getFieldCI(r, 'ID_Recurrente', 'idRecurrente', 'recurrenteId');
      const recurrenteId = rawRecId !== undefined ? String(rawRecId).trim() : undefined;
      const rawGestion = getFieldCI(r, 'ID_Gestion', 'idGestion', 'gestion');
      const gestion = rawGestion !== undefined ? String(rawGestion).trim() : undefined;

      const rawTipo = getFieldCI(r, 'Tipo', 'tipo');
      const rawDatos =
        getFieldCI(r, 'Datos_JSON', 'datosJson', 'datos_json', 'datos', 'Datos') ??
        (Array.isArray(r.lineas) ? { tipo: rawTipo, lineas: r.lineas } : null);
      const datos = parseRecurrentDatos(rawDatos, rawTipo);
      const summary = summarizeDatosLineas(
        datos,
        getFieldCI(r, 'Moneda', 'moneda'),
        getFieldCI(r, 'Importe', 'importe', 'Monto', 'monto')
      );

      const fechaProgramada =
        getDateIsoCI(r, 'Fecha_Programada', 'fechaProgramada', 'proximaFecha', 'fecha') || undefined;
      const fechaContable =
        getDateIsoCI(r, 'Fecha_Contable', 'fechaContable') ||
        datos?.fecha ||
        fechaProgramada ||
        undefined;
      const fecha = fechaContable || fechaProgramada;

      const estadoRaw = getFieldCI(r, 'Estado', 'estado');
      const estado = estadoRaw ? String(estadoRaw).trim().toUpperCase() : 'PENDIENTE';
      const nombreRaw = getFieldCI(r, 'Nombre', 'nombre');
      const frecuenciaRaw = getFieldCI(r, 'Frecuencia', 'frecuencia');
      const asientoIdRaw = getFieldCI(r, 'ID_Asiento', 'idAsiento');
      const claveIdempRaw = getFieldCI(r, 'Clave_Idempotencia', 'claveIdempotencia');

      return {
        ...r,
        id,
        recurrenteId,
        gestion,
        nombre:
          nombreRaw !== undefined && String(nombreRaw).trim()
            ? String(nombreRaw).trim()
            : undefined,
        descripcion: typeof r.descripcion === 'string' ? r.descripcion : undefined,
        tipo: datos?.tipo ?? (rawTipo !== undefined ? normalizeAsientoTipo(rawTipo) : undefined),
        fecha,
        fechaProgramada,
        fechaContable,
        frecuencia: frecuenciaRaw ? String(frecuenciaRaw).trim().toUpperCase() : undefined,
        monto: summary.monto,
        moneda: summary.moneda,
        glosa1: summary.glosa1 || undefined,
        glosa2: summary.glosa2 || undefined,
        datos,
        estado,
        asientoId: asientoIdRaw !== undefined ? String(asientoIdRaw).trim() : undefined,
        claveIdempotencia: claveIdempRaw !== undefined ? String(claveIdempRaw).trim() : undefined,
        fechaCreacion: getDateIsoCI(r, 'Fecha_Creacion', 'fechaCreacion') || undefined,
        fechaConfirmacion: getDateIsoCI(r, 'Fecha_Confirmacion', 'fechaConfirmacion') || undefined,
        pendiente: estado === 'PENDIENTE' || estado === 'CONFIRMANDO',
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
    const allRec = normalizeRecurrentes(data);
    const allPend = normalizePendientes(data);
    return {
      plantillas: [],
      recurrentes: allRec,
      pendientes: allPend.filter((r) => {
        const st = String(r.estado || '').toUpperCase();
        return r.pendiente === true || st === 'PENDIENTE' || st === 'CONFIRMANDO';
      }),
    };
  }
  if (typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    const plantillas = normalizePlantillas(obj.plantillas ?? obj.templates ?? []);
    const recurrentes = normalizeRecurrentes(obj.recurrentes ?? obj.items ?? []);
    const recMap = new Map<string, RecurrenteScheduleItem>();
    for (const r of recurrentes) {
      recMap.set(r.id, r);
    }
    const rawPendientes = Array.isArray(obj.pendientes) ? obj.pendientes : [];
    const pendientes = normalizePendientes(rawPendientes).map((p) => {
      const parent = p.recurrenteId ? recMap.get(p.recurrenteId) : undefined;
      return {
        ...p,
        nombre: p.nombre || parent?.nombre || p.glosa1 || p.id,
        frecuencia: p.frecuencia || parent?.frecuencia,
        tipo: p.tipo || parent?.tipo,
      };
    });
    return { plantillas, recurrentes, pendientes };
  }
  return { plantillas: [], recurrentes: [], pendientes: [] };
}

function normalizeConciliacionCurrency(raw: unknown): CurrencyCode | undefined {
  if (typeof raw !== 'string') return undefined;
  const u = raw.trim().toUpperCase();
  if (!u) return undefined;
  if (u === 'USD' || u === 'US$' || u === 'DOLARES' || u === 'DÓLARES') return 'USD';
  if (u === 'BS' || u === 'BOB') return 'Bs';
  return undefined;
}

function normalizeConciliacionHeader(item: unknown, idx: number, gestionFallback = ''): ConciliacionItem | null {
  if (!item || typeof item !== 'object') return null;
  const r = item as Record<string, unknown>;

  const rawId = getFieldCI(r, 'ID_Conciliacion', 'idConciliacion', 'conciliacionId', 'id');
  const id = rawId !== undefined ? String(rawId).trim() : `${gestionFallback || 'g'}_conc_${idx}`;

  const rawGestion = getFieldCI(r, 'ID_Gestion', 'idGestion', 'gestion', 'Gestion');
  const gestion = rawGestion !== undefined ? String(rawGestion).trim() : gestionFallback || undefined;

  const rawCuentaId = getFieldCI(r, 'ID_Cuenta', 'idCuenta', 'cuentaId', 'cuenta_id');
  const rawCuentaCodigo = getFieldCI(r, 'cuentaCodigo', 'codigoCuenta', 'Codigo_Cuenta', 'Codigo', 'codigo');
  const rawCuentaNombre = getFieldCI(
    r,
    'cuentaNombre',
    'nombreCuenta',
    'Nombre_Cuenta',
    'Nombre_ES',
    'nombreEs',
    'cuenta',
    'Cuenta'
  );
  const cuentaCodigo = rawCuentaCodigo !== undefined ? String(rawCuentaCodigo).trim() : undefined;
  const cuentaId = rawCuentaId !== undefined ? String(rawCuentaId).trim() : undefined;
  const rawNombreStr = rawCuentaNombre !== undefined ? String(rawCuentaNombre).trim() : '';
  const cuentaNombre = rawNombreStr
    ? stripAccountCodePrefix(rawNombreStr, cuentaCodigo, cuentaId)
    : undefined;

  const fechaDesde =
    getDateIsoCI(r, 'Fecha_Desde', 'fechaDesde', 'fecha_desde', 'desde', 'Desde') || undefined;
  const fechaHasta =
    getDateIsoCI(
      r,
      'Fecha_Hasta',
      'fechaHasta',
      'fecha_hasta',
      'hasta',
      'Hasta',
      'Fecha_Corte',
      'fechaCorte',
      'fecha_corte'
    ) || undefined;
  const fechaCorte =
    getDateIsoCI(r, 'Fecha_Corte', 'fechaCorte', 'fecha_corte', 'Fecha_Hasta', 'fechaHasta', 'hasta') ||
    fechaHasta ||
    undefined;
  const fechaCreacion =
    getDateIsoCI(r, 'Fecha_Creacion', 'fechaCreacion', 'fecha_creacion') || undefined;
  const fecha =
    getDateIsoCI(r, 'Fecha', 'fecha', 'Fecha_Creacion', 'fechaCreacion', 'fecha_creacion') ||
    fechaCreacion ||
    fechaCorte ||
    fechaHasta ||
    undefined;
  const fechaCierre = getDateIsoCI(r, 'Fecha_Cierre', 'fechaCierre', 'fecha_cierre') || undefined;

  const moneda =
    normalizeConciliacionCurrency(
      getFieldCI(r, 'Moneda', 'moneda', 'Moneda_Original', 'monedaOriginal')
    ) || undefined;

  const saldoInicial = toNullableNumber(
    getFieldCI(r, 'Saldo_Inicial', 'saldoInicial', 'saldo_inicial', 'Saldo_Apertura', 'saldoApertura')
  );
  const saldoLibros = toNullableNumber(
    getFieldCI(
      r,
      'Saldo_Contable',
      'saldoContable',
      'saldo_contable',
      'Saldo_Libros',
      'saldoLibros',
      'saldo_libros',
      'saldoContableFinal'
    )
  );
  const saldoBanco = toNullableNumber(
    getFieldCI(
      r,
      'Saldo_Real',
      'saldoReal',
      'saldo_real',
      'Saldo_Bancario',
      'saldoBancario',
      'saldo_bancario',
      'Saldo_Banco',
      'saldoBanco',
      'saldo_banco',
      'Saldo_Extracto',
      'saldoExtracto'
    )
  );
  const explicitDiff = toNullableNumber(getFieldCI(r, 'Diferencia', 'diferencia', 'diff'));
  const diferencia =
    explicitDiff !== null
      ? explicitDiff
      : saldoBanco !== null && saldoLibros !== null
        ? Math.round((saldoBanco - saldoLibros) * 100) / 100
        : null;

  const rawObs = getFieldCI(r, 'Observacion', 'observacion', 'Observaciones', 'observaciones', 'notas', 'Notas');
  const observacion = rawObs !== undefined ? String(rawObs).trim() : undefined;

  const rawEstado = getFieldCI(r, 'Estado', 'estado', 'status', 'Status');
  const estadoStr = rawEstado !== undefined ? String(rawEstado).trim() : undefined;
  const estadoUpper = (estadoStr || '').toUpperCase();
  const cerradaFlag = toBoolFlag(getFieldCI(r, 'Cerrada', 'cerrada', 'closed'));
  const cerrada =
    cerradaFlag !== undefined
      ? cerradaFlag
      : estadoUpper === 'CERRADA' || estadoUpper === 'CERRADO' || estadoUpper === 'CLOSED';

  const rawVersion = getFieldCI(r, 'Version', 'version');
  const version =
    typeof rawVersion === 'number' || typeof rawVersion === 'string' ? rawVersion : undefined;

  const movimientosTotal = toNullableNumber(
    getFieldCI(r, 'Movimientos_Total', 'movimientosTotal', 'totalMovimientos', 'totalPartidas')
  );
  const movimientosVerificados = toNullableNumber(
    getFieldCI(r, 'Movimientos_Verificados', 'movimientosVerificados', 'verificadosCount')
  );

  return {
    ...r,
    id,
    gestion: gestion || (fechaHasta ? fechaHasta.slice(0, 4) : undefined),
    cuentaId,
    cuentaCodigo,
    cuentaNombre,
    fecha,
    fechaCreacion,
    fechaDesde,
    fechaHasta,
    fechaCorte,
    fechaCierre,
    moneda,
    saldoInicial,
    saldoLibros,
    saldoBanco,
    diferencia,
    observacion,
    estado: estadoStr || (cerrada ? 'CERRADA' : 'ABIERTA'),
    cerrada,
    version,
    movimientosTotal,
    movimientosVerificados,
  };
}

export function normalizeConciliacionesList(raw: unknown, gestionFallback = ''): ConciliacionItem[] {
  const unwrapped =
    raw && typeof raw === 'object' && !Array.isArray(raw) && (raw as Record<string, unknown>).data && typeof (raw as Record<string, unknown>).data === 'object'
      ? (raw as Record<string, unknown>).data
      : raw;
  const list = Array.isArray(unwrapped)
    ? unwrapped
    : unwrapped && typeof unwrapped === 'object'
      ? ((unwrapped as Record<string, unknown>).conciliaciones ||
          (unwrapped as Record<string, unknown>).items ||
          (unwrapped as Record<string, unknown>).rows ||
          [])
      : [];
  if (!Array.isArray(list)) return [];
  return list
    .map((item, idx) => normalizeConciliacionHeader(item, idx, gestionFallback))
    .filter((x): x is ConciliacionItem => x !== null);
}

export function normalizeConciliacionDetalle(
  raw: unknown,
  conciliacionIdFallback = ''
): { conciliacion: ConciliacionItem | null; detalles: ConciliacionDetalleItem[] } {
  if (!raw) return { conciliacion: null, detalles: [] };

  let conciliacion: ConciliacionItem | null = null;
  let detailList: unknown = [];
  let payloadConcId = '';

  const unwrapped =
    typeof raw === 'object' && !Array.isArray(raw) && (raw as Record<string, unknown>).data && typeof (raw as Record<string, unknown>).data === 'object'
      ? (raw as Record<string, unknown>).data
      : raw;

  if (Array.isArray(unwrapped)) {
    detailList = unwrapped;
  } else if (typeof unwrapped === 'object' && unwrapped !== null) {
    const obj = unwrapped as Record<string, unknown>;
    const looksLikeSingleDetail =
      obj.ID_Detalle !== undefined ||
      obj.idDetalle !== undefined ||
      obj.ID_Movimiento !== undefined ||
      obj.idMovimiento !== undefined ||
      obj.movimiento !== undefined;
    const looksLikeHeader =
      obj.ID_Cuenta !== undefined ||
      obj.cuentaId !== undefined ||
      obj.Saldo_Contable !== undefined ||
      obj.Saldo_Real !== undefined ||
      obj.Saldo_Bancario !== undefined ||
      obj.Fecha_Desde !== undefined ||
      obj.Fecha_Hasta !== undefined;

    if (obj.ID_Conciliacion !== undefined || obj.conciliacionId !== undefined) {
      payloadConcId = String(obj.ID_Conciliacion ?? obj.conciliacionId ?? '').trim();
    }

    if (obj.conciliacion && typeof obj.conciliacion === 'object') {
      conciliacion = normalizeConciliacionHeader(obj.conciliacion, 0);
    } else if (
      looksLikeHeader ||
      (!looksLikeSingleDetail &&
        (obj.id ||
          obj.ID_Conciliacion ||
          obj.conciliacionId ||
          obj.saldoBanco !== undefined ||
          obj.saldoLibros !== undefined))
    ) {
      conciliacion = normalizeConciliacionHeader(obj, 0);
    }

    if (Array.isArray(obj.detalles)) {
      detailList = obj.detalles;
    } else if (Array.isArray(obj.detalle)) {
      detailList = obj.detalle;
    } else if (obj.detalle && typeof obj.detalle === 'object') {
      detailList = [obj.detalle];
    } else if (Array.isArray(obj.movimientos)) {
      detailList = obj.movimientos;
    } else if (Array.isArray(obj.lineas)) {
      detailList = obj.lineas;
    } else if (Array.isArray(obj.items)) {
      detailList = obj.items;
    } else if (Array.isArray(obj.rows)) {
      detailList = obj.rows;
    } else if (looksLikeSingleDetail) {
      detailList = [obj];
    }
  }

  const effectiveConcId = conciliacion?.id || conciliacionIdFallback || payloadConcId;
  const headerMoneda = conciliacion?.moneda;

  if (!Array.isArray(detailList)) {
    return { conciliacion, detalles: [] };
  }

  const detalles: ConciliacionDetalleItem[] = detailList
    .map((item, idx) => {
      if (!item || typeof item !== 'object') return null;
      const r = item as Record<string, unknown>;
      const movObj =
        r.movimiento && typeof r.movimiento === 'object' && !Array.isArray(r.movimiento)
          ? (r.movimiento as Record<string, unknown>)
          : undefined;

      const pickMovFirstCI = (...keys: string[]) => {
        if (movObj) {
          const mv = getFieldCI(movObj, ...keys);
          if (mv !== undefined) return mv;
        }
        return getFieldCI(r, ...keys);
      };

      const itemConcIdRaw = getFieldCI(r, 'ID_Conciliacion', 'idConciliacion', 'conciliacionId');
      const itemConcId = itemConcIdRaw !== undefined ? String(itemConcIdRaw).trim() : effectiveConcId;

      const detIdField = getFieldCI(r, 'ID_Detalle', 'idDetalle', 'id_detalle', 'detalleId');
      const topIdField = getFieldCI(r, 'id', 'ID');
      const strippedTopId =
        topIdField !== undefined
          ? String(topIdField).includes('::')
            ? String(topIdField).split('::').pop()!.trim()
            : String(topIdField).trim()
          : undefined;
      const detalleId =
        detIdField !== undefined
          ? String(detIdField).trim()
          : strippedTopId && !strippedTopId.startsWith('MOV_')
            ? strippedTopId
            : undefined;

      const movIdRaw =
        getFieldCI(r, 'ID_Movimiento', 'idMovimiento', 'movimientoId', 'id_movimiento') ??
        (movObj ? getFieldCI(movObj, 'ID_Movimiento', 'idMovimiento', 'movimientoId', 'id') : undefined);
      const rawId =
        detalleId ||
        strippedTopId ||
        (movIdRaw !== undefined ? String(movIdRaw).trim() : `det_${idx}`);
      const movimientoId =
        movIdRaw !== undefined
          ? String(movIdRaw).trim()
          : rawId.startsWith('MOV_')
            ? rawId
            : undefined;

      const asientoIdRaw = pickMovFirstCI('ID_Asiento', 'idAsiento', 'asientoId', 'asiento_id');
      const asientoId = asientoIdRaw !== undefined ? String(asientoIdRaw).trim() : undefined;
      const origenRaw = pickMovFirstCI('Origen', 'origen', 'Subtipo', 'subtipo');
      const origen = origenRaw !== undefined ? String(origenRaw).trim() : undefined;

      const fecha =
        (movObj
          ? getDateIsoCI(movObj, 'Fecha_Contable', 'fechaContable', 'fecha_contable', 'Fecha Contable')
          : '') ||
        getDateIsoCI(r, 'Fecha_Contable', 'fechaContable', 'fecha_contable', 'Fecha Contable') ||
        getDateIsoCI(r, 'fecha', 'Fecha', 'Fecha_Movimiento', 'fechaMovimiento', 'Fecha_Asiento', 'fechaAsiento') ||
        (movObj
          ? getDateIsoCI(movObj, 'fecha', 'Fecha', 'Fecha_Movimiento', 'fechaMovimiento', 'Fecha_Asiento', 'fechaAsiento')
          : '') ||
        undefined;

      const glosa1Raw = pickMovFirstCI(
        'Glosa_1',
        'glosa1',
        'glosa_1',
        'Glosa',
        'glosa',
        'detalle',
        'Detalle',
        'descripcion',
        'Descripcion'
      );
      const glosa2Raw = pickMovFirstCI('Glosa_2', 'glosa2', 'glosa_2', 'Referencia', 'referencia');
      const glosa1 = glosa1Raw !== undefined ? String(glosa1Raw).trim() : undefined;
      const glosa2 = glosa2Raw !== undefined ? String(glosa2Raw).trim() : undefined;
      const glosa = glosa1 || glosa2 || undefined;

      const moneda =
        normalizeConciliacionCurrency(
          pickMovFirstCI('Moneda', 'moneda', 'Moneda_Original', 'monedaOriginal')
        ) ||
        headerMoneda ||
        undefined;
      const isUsd = moneda === 'USD';

      const debe = toNullableNumber(
        isUsd
          ? pickMovFirstCI('Debe_USD', 'debeUsd', 'debe_usd', 'Debe_Original', 'debeOriginal', 'debe', 'Debe')
          : pickMovFirstCI('Debe_Bs', 'debeBs', 'debe_bs', 'Debe_Original', 'debeOriginal', 'debe', 'Debe')
      );
      const haber = toNullableNumber(
        isUsd
          ? pickMovFirstCI('Haber_USD', 'haberUsd', 'haber_usd', 'Haber_Original', 'haberOriginal', 'haber', 'Haber')
          : pickMovFirstCI('Haber_Bs', 'haberBs', 'haber_bs', 'Haber_Original', 'haberOriginal', 'haber', 'Haber')
      );
      const monto = toNullableNumber(pickMovFirstCI('monto', 'Monto', 'importe', 'Importe'));
      const saldoAcumulado = toNullableNumber(
        getFieldCI(r, 'Saldo_Acumulado', 'saldoAcumulado', 'saldo_acumulado', 'saldo', 'Saldo')
      );

      const verificado =
        toBoolFlag(getFieldCI(r, 'Verificado', 'verificado', 'Conciliado', 'conciliado')) ?? false;
      const requerido =
        toBoolFlag(getFieldCI(r, 'Requerido', 'requerido', 'Obligatorio', 'obligatorio')) ?? true;

      const fechaVerificacionRaw = getFieldCI(r, 'Fecha_Verificacion', 'fechaVerificacion', 'fecha_verificacion');
      const fechaVerificacion =
        fechaVerificacionRaw !== undefined && String(fechaVerificacionRaw).trim() !== ''
          ? String(fechaVerificacionRaw).trim()
          : undefined;
      const detObsRaw = getFieldCI(r, 'Observacion', 'observacion', 'Obs', 'obs');
      const observacion =
        detObsRaw !== undefined && String(detObsRaw).trim() !== ''
          ? String(detObsRaw).trim()
          : undefined;

      const tipoRaw = String(pickMovFirstCI('Tipo', 'tipo', 'Tipo_Asiento', 'Origen', 'origen') ?? '').toLowerCase();
      const esAjusteTc =
        toBoolFlag(pickMovFirstCI('Es_Ajuste_TC', 'esAjusteTc', 'es_ajuste_tc', 'Ajuste_TC', 'ajusteTc')) ??
        (tipoRaw.includes('ajuste_tc') ||
          tipoRaw.includes('ajuste tc') ||
          tipoRaw.includes('ajuste_cambiario') ||
          tipoRaw.includes('diferencia_cambio') ||
          tipoRaw.includes('diferencia de cambio') ||
          tipoRaw.includes('actualizacion_tc'));

      const rowId = detalleId
        ? detalleId
        : topIdField !== undefined && String(topIdField).includes('::')
          ? String(topIdField).trim()
          : itemConcId
            ? `${itemConcId}::${rawId}`
            : rawId;

      return {
        ...r,
        id: rowId,
        detalleId: detalleId || (rawId.startsWith('DET_') ? rawId : undefined),
        rawId,
        conciliacionId: itemConcId,
        movimientoId,
        asientoId,
        origen,
        fecha,
        fechaVerificacion,
        observacion,
        movimiento: movObj,
        glosa,
        glosa1,
        glosa2,
        monto,
        debe,
        haber,
        saldoAcumulado,
        moneda,
        verificado,
        requerido,
        esAjusteTc,
        estado: typeof r.estado === 'string' ? r.estado : typeof r.Estado === 'string' ? String(r.Estado) : undefined,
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

function normalizeHistoricoSnapshot(raw: unknown): HistoricoPreviewSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const fecha = getDateIsoCI(r, 'Fecha_Contable', 'fechaContable', 'fecha_contable', 'Fecha', 'fecha') || undefined;
  const cuentaIdRaw = getFieldCI(r, 'ID_Cuenta', 'idCuenta', 'cuentaId');
  const cuentaRaw = getFieldCI(r, 'Cuenta', 'cuenta', 'cuentaNombre', 'Nombre_ES', 'nombreEs', 'Nombre', 'nombre');
  const glosa1Raw = getFieldCI(r, 'Glosa_1', 'glosa1', 'glosa_1', 'Glosa', 'glosa');
  const glosa2Raw = getFieldCI(r, 'Glosa_2', 'glosa2', 'glosa_2');
  const monedaRaw = getFieldCI(r, 'Moneda_Original', 'monedaOriginal', 'moneda_original', 'Moneda', 'moneda');

  return {
    fecha,
    cuentaId: cuentaIdRaw !== undefined ? String(cuentaIdRaw).trim() : undefined,
    cuenta: cuentaRaw !== undefined ? String(cuentaRaw).trim() : undefined,
    glosa1: glosa1Raw !== undefined ? String(glosa1Raw) : undefined,
    glosa2: glosa2Raw !== undefined ? String(glosa2Raw) : undefined,
    monedaOriginal: monedaRaw !== undefined ? String(monedaRaw).trim() : undefined,
    debeOriginal: toNullableNumber(getFieldCI(r, 'Debe_Original', 'debeOriginal', 'debe_original')),
    haberOriginal: toNullableNumber(getFieldCI(r, 'Haber_Original', 'haberOriginal', 'haber_original')),
    debeBs: toNullableNumber(getFieldCI(r, 'Debe_Bs', 'debeBs', 'debe_bs')),
    haberBs: toNullableNumber(getFieldCI(r, 'Haber_Bs', 'haberBs', 'haber_bs')),
    debeUsd: toNullableNumber(getFieldCI(r, 'Debe_USD', 'debeUsd', 'debe_usd')),
    haberUsd: toNullableNumber(getFieldCI(r, 'Haber_USD', 'haberUsd', 'haber_usd')),
    tc: toNullableNumber(getFieldCI(r, 'TC_Aplicado', 'tcAplicado', 'tc_aplicado', 'TC', 'tc')),
  };
}

export function normalizeHistoricoPreview(raw: unknown): HistoricoPreviewResult {
  const d = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const diferenciaAntesBs =
    toNullableNumber(
      getFieldCI(d, 'diferenciaAntesBs', 'Diferencia_Antes_Bs', 'descuadreAntesBs', 'descuadreAnteriorBs')
    ) ?? 0;
  const diferenciaDespuesBs =
    toNullableNumber(
      getFieldCI(d, 'diferenciaDespuesBs', 'Diferencia_Despues_Bs', 'descuadreDespuesBs', 'nuevoDescuadreBs')
    ) ?? 0;
  const variacionBs =
    toNullableNumber(getFieldCI(d, 'variacionBs', 'Variacion_Bs', 'variacion')) ??
    Math.round((diferenciaDespuesBs - diferenciaAntesBs) * 100) / 100;
  const requiereConfirmacion =
    toBoolFlag(getFieldCI(d, 'requiereConfirmacion', 'Requiere_Confirmacion')) ??
    (Math.abs(variacionBs) > 0.005 || Math.abs(diferenciaDespuesBs) > 0.005);

  const rawWarnings = d.advertencias ?? d.warnings ?? [];
  const advertencias = Array.isArray(rawWarnings)
    ? rawWarnings
        .map((w) => (typeof w === 'string' ? w : typeof w === 'object' && w ? String((w as Record<string, unknown>).message ?? '') : ''))
        .filter(Boolean)
    : [];

  return {
    anterior: normalizeHistoricoSnapshot(getFieldCI(d, 'anterior', 'Anterior', 'before')),
    nuevo: normalizeHistoricoSnapshot(getFieldCI(d, 'nuevo', 'Nuevo', 'after')),
    diferenciaAntesBs,
    diferenciaDespuesBs,
    variacionBs,
    requiereConfirmacion,
    advertencias,
  };
}

export function normalizeBcbQuote(raw: unknown): BcbQuoteInfo {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return { tc: raw, disponible: true, fuente: 'BCB' };
  }
  if (!raw || typeof raw !== 'object') {
    return { tc: null, disponible: false };
  }
  let obj = raw as Record<string, unknown>;
  if (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)) {
    obj = obj.data as Record<string, unknown>;
  }
  const tc = toNullableNumber(
    getFieldCI(
      obj,
      'tc',
      'TC',
      'valor',
      'Valor',
      'cotizacion',
      'Cotizacion',
      'oficial',
      'tcOficial',
      'TC_Oficial',
      'bcb',
      'venta',
      'Venta',
      'compra',
      'Compra',
      'rate'
    )
  );
  const fecha =
    getDateIsoCI(obj, 'fecha', 'Fecha', 'fechaCotizacion', 'Fecha_Cotizacion', 'date') || undefined;
  const fechaConsulta =
    getDateIsoCI(obj, 'fechaConsulta', 'Fecha_Consulta', 'consultadoEn') || undefined;
  const fuenteRaw = getFieldCI(obj, 'fuente', 'Fuente', 'origen', 'Origen');
  const msgRaw = getFieldCI(obj, 'mensaje', 'Mensaje', 'message', 'error', 'observacion');
  const explicitDisp = toBoolFlag(getFieldCI(obj, 'disponible', 'Disponible', 'ok', 'valid', 'valido'));
  const validTc = tc !== null && tc > 0 ? tc : null;
  const disponible = explicitDisp !== undefined ? explicitDisp && validTc !== null : validTc !== null;

  return {
    ...obj,
    tc: validTc,
    fecha,
    fechaConsulta,
    fuente: fuenteRaw !== undefined ? String(fuenteRaw).trim() : 'BCB',
    disponible,
    mensaje: msgRaw !== undefined ? String(msgRaw).trim() : undefined,
  };
}

export function normalizeTcSimulation(
  raw: unknown,
  fallback?: { tcActual?: number | null; fechaActual?: string; tcNuevo?: number | null; fechaNueva?: string }
): TcSimulationResult {
  const root = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const obj =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root.simulacion && typeof root.simulacion === 'object' && !Array.isArray(root.simulacion)
        ? (root.simulacion as Record<string, unknown>)
        : root;

  const tcActual =
    toNullableNumber(
      getFieldCI(obj, 'tcActual', 'TC_Actual', 'tc_actual', 'tcAnterior', 'TC_Anterior', 'tcVigente', 'TC_Vigente')
    ) ??
    fallback?.tcActual ??
    null;
  const tcNuevo =
    toNullableNumber(
      getFieldCI(obj, 'tcNuevo', 'TC_Nuevo', 'tc_nuevo', 'tc', 'TC', 'tcSimulado', 'TC_Simulado', 'nuevoTc')
    ) ??
    fallback?.tcNuevo ??
    null;
  const fechaActual =
    getDateIsoCI(obj, 'fechaActual', 'Fecha_Actual', 'fechaAnterior', 'Fecha_Anterior') ||
    fallback?.fechaActual ||
    undefined;
  const fechaNueva =
    getDateIsoCI(obj, 'fechaNueva', 'Fecha_Nueva', 'fecha', 'Fecha') ||
    fallback?.fechaNueva ||
    undefined;

  const explicitVariacion = toNullableNumber(
    getFieldCI(obj, 'variacion', 'Variacion', 'diferenciaTc', 'Diferencia_TC', 'deltaTc', 'cambio')
  );
  const variacion =
    explicitVariacion !== null
      ? explicitVariacion
      : tcNuevo !== null && tcActual !== null
        ? Math.round((tcNuevo - tcActual) * 10000) / 10000
        : 0;

  const gananciaBs =
    toNullableNumber(
      getFieldCI(
        obj,
        'gananciaBs',
        'Ganancia_Bs',
        'ganancia_bs',
        'ganancia',
        'Ganancia',
        'gananciaCambiaria',
        'gananciaCambioBs',
        'totalGananciaBs'
      )
    ) ?? 0;

  const perdidaBs =
    toNullableNumber(
      getFieldCI(
        obj,
        'perdidaBs',
        'Perdida_Bs',
        'perdida_bs',
        'perdida',
        'Perdida',
        'perdidaCambiaria',
        'perdidaCambioBs',
        'totalPerdidaBs'
      )
    ) ?? 0;

  const explicitNeto = toNullableNumber(
    getFieldCI(
      obj,
      'resultadoNetoBs',
      'Resultado_Neto_Bs',
      'resultado_neto_bs',
      'netoBs',
      'Neto_Bs',
      'resultadoNeto',
      'neto',
      'diferenciaNetaBs'
    )
  );
  const resultadoNetoBs =
    explicitNeto !== null ? explicitNeto : Math.round((gananciaBs - Math.abs(perdidaBs)) * 100) / 100;

  const rawDetails =
    getFieldCI(obj, 'detalles', 'detalle', 'cuentas', 'cuentasDetalle', 'afectadas', 'items', 'rows') ?? [];
  const detalles: TcSimulationAccountItem[] = Array.isArray(rawDetails)
    ? rawDetails
        .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
        .map((d) => ({
          cuentaId:
            getFieldCI(d, 'cuentaId', 'ID_Cuenta', 'idCuenta', 'id') !== undefined
              ? String(getFieldCI(d, 'cuentaId', 'ID_Cuenta', 'idCuenta', 'id'))
              : undefined,
          codigo:
            getFieldCI(d, 'codigo', 'Codigo', 'cuentaCodigo') !== undefined
              ? String(getFieldCI(d, 'codigo', 'Codigo', 'cuentaCodigo'))
              : undefined,
          nombre:
            getFieldCI(d, 'nombre', 'Nombre', 'Nombre_ES', 'cuentaNombre', 'cuenta') !== undefined
              ? String(getFieldCI(d, 'nombre', 'Nombre', 'Nombre_ES', 'cuentaNombre', 'cuenta'))
              : undefined,
          moneda:
            getFieldCI(d, 'moneda', 'Moneda', 'Moneda_Original') !== undefined
              ? String(getFieldCI(d, 'moneda', 'Moneda', 'Moneda_Original'))
              : undefined,
          saldoUsd: toNullableNumber(getFieldCI(d, 'saldoUsd', 'Saldo_USD', 'usd')),
          saldoAnteriorBs: toNullableNumber(
            getFieldCI(d, 'saldoAnteriorBs', 'Saldo_Anterior_Bs', 'saldoActualBs', 'saldoBs')
          ),
          saldoNuevoBs: toNullableNumber(
            getFieldCI(d, 'saldoNuevoBs', 'Saldo_Nuevo_Bs', 'saldoRevaluadoBs', 'nuevoSaldoBs')
          ),
          diferenciaBs: toNullableNumber(
            getFieldCI(d, 'diferenciaBs', 'Diferencia_Bs', 'ajusteBs', 'impactoBs')
          ),
          tipoImpacto:
            getFieldCI(d, 'tipoImpacto', 'Tipo_Impacto', 'tipo') !== undefined
              ? String(getFieldCI(d, 'tipoImpacto', 'Tipo_Impacto', 'tipo'))
              : undefined,
        }))
    : [];

  const explicitCount = toNullableNumber(
    getFieldCI(obj, 'cuentasAfectadas', 'Cuentas_Afectadas', 'cuentas_afectadas', 'cantidadCuentas', 'affectedAccounts')
  );
  const cuentasAfectadas = explicitCount !== null ? explicitCount : detalles.length;

  const diferenciasPendientes =
    toBoolFlag(
      getFieldCI(obj, 'diferenciasPendientes', 'Diferencias_Pendientes', 'requiereRegularizacion', 'hayDiferencias')
    ) ?? (Math.abs(gananciaBs) >= 0.005 || Math.abs(perdidaBs) >= 0.005 || cuentasAfectadas > 0);

  const msgRaw = getFieldCI(obj, 'mensaje', 'Mensaje', 'message', 'observacion');

  return {
    ...obj,
    tcActual,
    fechaActual,
    tcNuevo,
    fechaNueva,
    variacion,
    gananciaBs,
    perdidaBs: Math.abs(perdidaBs),
    resultadoNetoBs,
    cuentasAfectadas,
    diferenciasPendientes,
    requiereRegularizacion: diferenciasPendientes,
    detalles,
    mensaje: msgRaw !== undefined ? String(msgRaw).trim() : undefined,
  };
}

export function normalizeTcApplyResult(raw: unknown): TcApplyResult {
  if (!raw || typeof raw !== 'object') return {};
  const root = raw as Record<string, unknown>;
  const obj =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root;

  const tc = toNullableNumber(
    getFieldCI(obj, 'tc', 'TC', 'tcAplicado', 'TC_Aplicado', 'tcVigente', 'TC_Vigente', 'valor', 'Valor')
  );
  const fecha =
    getDateIsoCI(obj, 'fecha', 'Fecha', 'fechaVigencia', 'Fecha_Vigencia', 'fechaAplicado') || undefined;
  const modo = normalizeTcMode(getFieldCI(obj, 'modo', 'Modo', 'modalidad', 'Modalidad'));
  const asientoIdRaw = getFieldCI(obj, 'asientoId', 'ID_Asiento', 'idAsiento');
  const asientosRaw = getFieldCI(obj, 'asientos', 'asientoIds', 'idsAsientos');
  const asientos = Array.isArray(asientosRaw) ? asientosRaw.map(String).filter(Boolean) : undefined;
  const msgRaw = getFieldCI(obj, 'mensaje', 'Mensaje', 'message');

  return {
    ...obj,
    tc,
    fecha,
    ...(modo ? { modo } : {}),
    asientoId: asientoIdRaw !== undefined ? String(asientoIdRaw).trim() : undefined,
    asientos,
    gananciaBs: toNullableNumber(getFieldCI(obj, 'gananciaBs', 'Ganancia_Bs', 'ganancia')),
    perdidaBs: toNullableNumber(getFieldCI(obj, 'perdidaBs', 'Perdida_Bs', 'perdida')),
    resultadoNetoBs: toNullableNumber(getFieldCI(obj, 'resultadoNetoBs', 'Resultado_Neto_Bs', 'netoBs')),
    cuentasAfectadas: toNullableNumber(getFieldCI(obj, 'cuentasAfectadas', 'Cuentas_Afectadas')),
    actualizado: toBoolFlag(getFieldCI(obj, 'actualizado', 'Actualizado', 'updated', 'applied')),
    mensaje: msgRaw !== undefined ? String(msgRaw).trim() : undefined,
  };
}

function normalizeImpedimentList(raw: unknown): GestionCloseImpediment[] {
  if (!Array.isArray(raw)) return [];
  const out: GestionCloseImpediment[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      out.push({ mensaje: item.trim() });
    } else if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>;
      const mensaje = String(
        getFieldCI(o, 'mensaje', 'Mensaje', 'message', 'descripcion', 'Descripcion', 'texto', 'motivo', 'error') ?? ''
      ).trim();
      if (!mensaje) continue;
      const codigoRaw = getFieldCI(o, 'codigo', 'Codigo', 'code', 'tipo', 'Tipo');
      const detalleRaw = getFieldCI(o, 'detalle', 'Detalle', 'detail');
      out.push({
        codigo: codigoRaw !== undefined ? String(codigoRaw).trim() : undefined,
        mensaje,
        detalle: detalleRaw !== undefined ? String(detalleRaw).trim() : undefined,
      });
    }
  }
  return out;
}

export function normalizeGestionClosePreview(
  raw: unknown,
  fallback?: {
    gestionId?: string;
    gestionNombre?: string;
    tcSolicitado?: number | null;
    contabilizarDiferenciasSolicitado?: boolean;
  }
): GestionClosePreviewData {
  const root = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const obj =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root;

  const gestionObj =
    obj.gestion && typeof obj.gestion === 'object' && !Array.isArray(obj.gestion)
      ? (obj.gestion as Record<string, unknown>)
      : null;
  const difObj =
    (obj.diferenciasCambio ?? obj.diferenciasCambiarias ?? obj.revaluacion ?? obj.tcResumen) &&
    typeof (obj.diferenciasCambio ?? obj.diferenciasCambiarias ?? obj.revaluacion ?? obj.tcResumen) === 'object'
      ? ((obj.diferenciasCambio ?? obj.diferenciasCambiarias ?? obj.revaluacion ?? obj.tcResumen) as Record<string, unknown>)
      : null;
  const iglesiaObj =
    obj.iglesia && typeof obj.iglesia === 'object' && !Array.isArray(obj.iglesia)
      ? (obj.iglesia as Record<string, unknown>)
      : null;
  const resumenObj =
    (obj.resumen ?? obj.resultados ?? obj.cierre) &&
    typeof (obj.resumen ?? obj.resultados ?? obj.cierre) === 'object'
      ? ((obj.resumen ?? obj.resultados ?? obj.cierre) as Record<string, unknown>)
      : null;

  const gestionIdRaw =
    getFieldCI(obj, 'gestionId', 'ID_Gestion', 'idGestion') ??
    (gestionObj ? getFieldCI(gestionObj, 'ID_Gestion', 'idGestion', 'id') : undefined) ??
    (typeof obj.gestion === 'string' ? obj.gestion : undefined) ??
    fallback?.gestionId ??
    '';
  const gestionId = String(gestionIdRaw).trim();

  const gestionNombreRaw =
    getFieldCI(obj, 'gestionNombre', 'nombreGestion', 'Anio', 'anio') ??
    (gestionObj ? getFieldCI(gestionObj, 'Anio', 'anio', 'Nombre', 'nombre', 'id') : undefined) ??
    fallback?.gestionNombre ??
    gestionId;
  const gestionNombre = cleanGestionDisplayName(String(gestionNombreRaw || '').trim(), gestionId);
  const anioNum = toNullableNumber(
    getFieldCI(obj, 'anio', 'Anio', 'year') ?? (gestionObj ? getFieldCI(gestionObj, 'Anio', 'anio', 'year') : undefined)
  );
  const anioMatch = gestionNombre.match(/\b(20\d{2}|19\d{2})\b/);
  const anio = anioNum !== null ? Math.trunc(anioNum) : anioMatch ? Number(anioMatch[1]) : null;

  const tcSugerido = toNullableNumber(
    getFieldCI(
      obj,
      'tcSugerido',
      'TC_Sugerido',
      'tcCierreSugerido',
      'TC_Cierre_Sugerido',
      'tcCierre',
      'TC_Cierre',
      'tcAplicado',
      'TC_Aplicado',
      'tc'
    ) ??
      (difObj ? getFieldCI(difObj, 'tcSugerido', 'tcCierre', 'tcNuevo', 'tc') : undefined)
  );

  const tcAplicado =
    toNullableNumber(
      getFieldCI(obj, 'tcAplicado', 'TC_Aplicado', 'tcCierre', 'TC_Cierre', 'tcSimulado', 'tc') ??
        (difObj ? getFieldCI(difObj, 'tcAplicado', 'tcCierre', 'tcNuevo', 'tc') : undefined)
    ) ??
    fallback?.tcSolicitado ??
    tcSugerido;

  const tcVigenteActual = toNullableNumber(
    getFieldCI(obj, 'tcVigente', 'TC_Vigente', 'tcVigenteActual', 'tcActual', 'TC_Actual') ??
      (difObj ? getFieldCI(difObj, 'tcVigente', 'tcActual') : undefined)
  );

  const explicitContabilizar = toBoolFlag(
    getFieldCI(
      obj,
      'contabilizarDiferencias',
      'contabilizarDiferenciasCambiarias',
      'incluirDiferenciasCambio',
      'aplicarDiferenciasCambio'
    ) ??
      (difObj
        ? getFieldCI(difObj, 'contabilizar', 'contabilizarDiferencias', 'aplicar', 'habilitado')
        : undefined)
  );
  const contabilizarDiferencias =
    explicitContabilizar !== undefined ? explicitContabilizar : fallback?.contabilizarDiferenciasSolicitado;

  const totalIngresosBs = toNullableNumber(
    getFieldCI(obj, 'totalIngresosBs', 'ingresosBs', 'ingresosTotalesBs', 'totalIngresos') ??
      (resumenObj
        ? getFieldCI(resumenObj, 'totalIngresosBs', 'ingresosBs', 'ingresosTotalesBs', 'totalIngresos')
        : undefined)
  );
  const totalIngresosUsd = toNullableNumber(
    getFieldCI(obj, 'totalIngresosUsd', 'ingresosUsd', 'ingresosTotalesUsd') ??
      (resumenObj
        ? getFieldCI(resumenObj, 'totalIngresosUsd', 'ingresosUsd', 'ingresosTotalesUsd')
        : undefined)
  );
  const totalGastosBs = toNullableNumber(
    getFieldCI(obj, 'totalGastosBs', 'gastosBs', 'gastosTotalesBs', 'egresosBs', 'totalGastos') ??
      (resumenObj
        ? getFieldCI(resumenObj, 'totalGastosBs', 'gastosBs', 'gastosTotalesBs', 'egresosBs', 'totalGastos')
        : undefined)
  );
  const totalGastosUsd = toNullableNumber(
    getFieldCI(obj, 'totalGastosUsd', 'gastosUsd', 'gastosTotalesUsd', 'egresosUsd') ??
      (resumenObj
        ? getFieldCI(resumenObj, 'totalGastosUsd', 'gastosUsd', 'gastosTotalesUsd', 'egresosUsd')
        : undefined)
  );

  const rawGananciaCambioBs =
    toNullableNumber(
      getFieldCI(
        obj,
        'gananciaCambioBs',
        'gananciasCambioBs',
        'gananciaDiferenciaCambioBs',
        'gananciasDiferenciaCambioBs',
        'gananciaDiferenciaCambiariaBs',
        'gananciasDiferenciaCambiariaBs',
        'gananciasDiferenciasCambiariasBs',
        'gananciaTcBs',
        'gananciaBs'
      ) ??
        (difObj
          ? getFieldCI(difObj, 'gananciaBs', 'gananciaCambioBs', 'gananciasBs', 'ganancia')
          : undefined) ??
        (resumenObj
          ? getFieldCI(resumenObj, 'gananciaCambioBs', 'gananciasCambioBs', 'gananciaBs')
          : undefined)
    ) ?? 0;

  const perdidaCambioRaw =
    toNullableNumber(
      getFieldCI(
        obj,
        'perdidaCambioBs',
        'perdidasCambioBs',
        'perdidaDiferenciaCambioBs',
        'perdidasDiferenciaCambioBs',
        'perdidaDiferenciaCambiariaBs',
        'perdidasDiferenciaCambiariaBs',
        'perdidasDiferenciasCambiariasBs',
        'perdidaTcBs',
        'perdidaBs'
      ) ??
        (difObj
          ? getFieldCI(difObj, 'perdidaBs', 'perdidaCambioBs', 'perdidasBs', 'perdida')
          : undefined) ??
        (resumenObj
          ? getFieldCI(resumenObj, 'perdidaCambioBs', 'perdidasCambioBs', 'perdidaBs')
          : undefined)
    ) ?? 0;
  const rawPerdidaCambioBs = Math.abs(perdidaCambioRaw);

  const rawGananciaCambioUsd = toNullableNumber(
    getFieldCI(
      obj,
      'gananciaCambioUsd',
      'gananciasCambioUsd',
      'gananciaDiferenciaCambioUsd',
      'gananciasDiferenciaCambioUsd',
      'gananciaDiferenciaCambiariaUsd',
      'gananciasDiferenciaCambiariaUsd',
      'gananciasDiferenciasCambiariasUsd'
    ) ??
      (difObj ? getFieldCI(difObj, 'gananciaUsd', 'gananciaCambioUsd') : undefined)
  );
  const perdidaCambioUsdRaw = toNullableNumber(
    getFieldCI(
      obj,
      'perdidaCambioUsd',
      'perdidasCambioUsd',
      'perdidaDiferenciaCambioUsd',
      'perdidasDiferenciaCambioUsd',
      'perdidaDiferenciaCambiariaUsd',
      'perdidasDiferenciaCambiariaUsd',
      'perdidasDiferenciasCambiariasUsd'
    ) ??
      (difObj ? getFieldCI(difObj, 'perdidaUsd', 'perdidaCambioUsd') : undefined)
  );
  const rawPerdidaCambioUsd = perdidaCambioUsdRaw !== null ? Math.abs(perdidaCambioUsdRaw) : null;

  const fxBooked = contabilizarDiferencias !== false;
  const gananciaCambioBs = fxBooked ? rawGananciaCambioBs : 0;
  const perdidaCambioBs = fxBooked ? rawPerdidaCambioBs : 0;
  const gananciaCambioUsd = fxBooked ? rawGananciaCambioUsd : rawGananciaCambioUsd !== null ? 0 : null;
  const perdidaCambioUsd = fxBooked ? rawPerdidaCambioUsd : rawPerdidaCambioUsd !== null ? 0 : null;

  const resultadoCambioNetoBs = fxBooked
    ? (toNullableNumber(
        getFieldCI(
          obj,
          'resultadoCambioNetoBs',
          'diferenciaCambioNetaBs',
          'netoCambioBs',
          'diferenciaCambiariaNetaBs',
          'ajusteCambiarioNetoBs'
        ) ??
          (difObj ? getFieldCI(difObj, 'resultadoNetoBs', 'netoBs', 'diferenciaNetaBs', 'ajusteNetoBs') : undefined)
      ) ?? Math.round((gananciaCambioBs - perdidaCambioBs) * 100) / 100)
    : 0;

  const rawResultadoCambioNetoUsd = toNullableNumber(
    getFieldCI(obj, 'resultadoCambioNetoUsd', 'diferenciaCambioNetaUsd', 'netoCambioUsd') ??
      (difObj ? getFieldCI(difObj, 'resultadoNetoUsd', 'netoUsd', 'diferenciaNetaUsd') : undefined)
  );
  const resultadoCambioNetoUsd = fxBooked
    ? rawResultadoCambioNetoUsd
    : rawResultadoCambioNetoUsd !== null
      ? 0
      : null;

  const resultadoAntesCierreBs =
    toNullableNumber(
      getFieldCI(
        obj,
        'resultadoAntesCierreBs',
        'resultadoPrevioCierreBs',
        'resultadoAntesBs',
        'resultadoOperativoBs',
        'resultadoSinCierreBs',
        'resultadoAntesDiferenciasBs'
      ) ??
        (resumenObj
          ? getFieldCI(
              resumenObj,
              'resultadoAntesCierreBs',
              'resultadoPrevioCierreBs',
              'resultadoAntesBs'
            )
          : undefined)
    ) ?? 0;

  const resultadoAntesCierreUsd = toNullableNumber(
    getFieldCI(
      obj,
      'resultadoAntesCierreUsd',
      'resultadoPrevioCierreUsd',
      'resultadoAntesUsd',
      'resultadoOperativoUsd',
      'resultadoSinCierreUsd'
    ) ??
      (resumenObj
        ? getFieldCI(
            resumenObj,
            'resultadoAntesCierreUsd',
            'resultadoPrevioCierreUsd',
            'resultadoAntesUsd'
          )
        : undefined)
  );

  const resultadoConCambioBs = toNullableNumber(
    getFieldCI(obj, 'resultadoConCambioBs', 'resultadoDespuesCambioBs', 'resultadoPostCambioBs') ??
      (resumenObj
        ? getFieldCI(resumenObj, 'resultadoConCambioBs', 'resultadoDespuesCambioBs')
        : undefined)
  );
  const resultadoConCambioUsd = toNullableNumber(
    getFieldCI(obj, 'resultadoConCambioUsd', 'resultadoDespuesCambioUsd', 'resultadoPostCambioUsd') ??
      (resumenObj
        ? getFieldCI(resumenObj, 'resultadoConCambioUsd', 'resultadoDespuesCambioUsd')
        : undefined)
  );

  const deboIglesiaBs = toNullableNumber(
    getFieldCI(obj, 'deboIglesiaBs', 'diezmoCalculadoBs', 'obligacionIglesiaBs') ??
      (iglesiaObj ? getFieldCI(iglesiaObj, 'deboBs', 'calculadoBs', 'obligacionBs') : undefined)
  );
  const deboIglesiaUsd = toNullableNumber(
    getFieldCI(obj, 'deboIglesiaUsd', 'diezmoCalculadoUsd', 'obligacionIglesiaUsd') ??
      (iglesiaObj ? getFieldCI(iglesiaObj, 'deboUsd', 'calculadoUsd', 'obligacionUsd') : undefined)
  );
  const entregadoIglesiaBs = toNullableNumber(
    getFieldCI(obj, 'entregadoIglesiaBs', 'pagadoIglesiaBs', 'aportadoIglesiaBs') ??
      (iglesiaObj ? getFieldCI(iglesiaObj, 'entregadoBs', 'pagadoBs', 'aportadoBs') : undefined)
  );
  const entregadoIglesiaUsd = toNullableNumber(
    getFieldCI(obj, 'entregadoIglesiaUsd', 'pagadoIglesiaUsd', 'aportadoIglesiaUsd') ??
      (iglesiaObj ? getFieldCI(iglesiaObj, 'entregadoUsd', 'pagadoUsd', 'aportadoUsd') : undefined)
  );

  const pendienteIglesiaBs =
    toNullableNumber(
      getFieldCI(
        obj,
        'pendienteIglesiaBs',
        'iglesiaPendienteBs',
        'pendienteDiezmoBs',
        'transferenciaIglesiaBs',
        'transferidoPasivoIglesiaBs'
      ) ??
        (iglesiaObj
          ? getFieldCI(
              iglesiaObj,
              'pendienteBs',
              'quedaPorEntregarBs',
              'pendienteGestionBs',
              'transferirPasivoBs',
              'montoBs'
            )
          : undefined) ??
        (resumenObj ? getFieldCI(resumenObj, 'pendienteIglesiaBs', 'iglesiaPendienteBs') : undefined)
    ) ?? 0;

  const pendienteIglesiaUsd = toNullableNumber(
    getFieldCI(obj, 'pendienteIglesiaUsd', 'iglesiaPendienteUsd', 'pendienteDiezmoUsd') ??
      (iglesiaObj
        ? getFieldCI(iglesiaObj, 'pendienteUsd', 'quedaPorEntregarUsd', 'montoUsd')
        : undefined)
  );

  const ajusteIglesiaAnteriorBs = toNullableNumber(
    getFieldCI(obj, 'ajusteIglesiaAnteriorBs', 'ajusteGestionesAnterioresBs', 'diferenciaAnteriorBs') ??
      (iglesiaObj
        ? getFieldCI(iglesiaObj, 'ajusteGestionesAnterioresBs', 'diferenciaAnteriorBs', 'ajusteAnteriorBs')
        : undefined)
  );
  const ajusteIglesiaAnteriorUsd = toNullableNumber(
    getFieldCI(obj, 'ajusteIglesiaAnteriorUsd', 'ajusteGestionesAnterioresUsd', 'diferenciaAnteriorUsd') ??
      (iglesiaObj
        ? getFieldCI(iglesiaObj, 'ajusteGestionesAnterioresUsd', 'diferenciaAnteriorUsd', 'ajusteAnteriorUsd')
        : undefined)
  );

  const saldoFavorIglesiaBs = toNullableNumber(
    getFieldCI(obj, 'saldoFavorIglesiaBs', 'saldoFavorBs') ??
      (iglesiaObj ? getFieldCI(iglesiaObj, 'saldoFavorBs', 'saldoAFavorBs') : undefined)
  );
  const saldoFavorIglesiaUsd = toNullableNumber(
    getFieldCI(obj, 'saldoFavorIglesiaUsd', 'saldoFavorUsd') ??
      (iglesiaObj ? getFieldCI(iglesiaObj, 'saldoFavorUsd', 'saldoAFavorUsd') : undefined)
  );

  const explicitResultadoAnualBs = toNullableNumber(
    getFieldCI(
      obj,
      'resultadoAnualDefinitivoBs',
      'resultadoAnualBs',
      'resultadoDefinitivoBs',
      'resultadoFinalBs',
      'resultadoCierreBs',
      'resultadoBs'
    ) ??
      (resumenObj
        ? getFieldCI(
            resumenObj,
            'resultadoAnualDefinitivoBs',
            'resultadoAnualBs',
            'resultadoDefinitivoBs',
            'resultadoFinalBs',
            'resultadoBs'
          )
        : undefined)
  );
  const resultadoAnualBs =
    explicitResultadoAnualBs !== null
      ? explicitResultadoAnualBs
      : fxBooked
        ? Math.round((resultadoAntesCierreBs + gananciaCambioBs - perdidaCambioBs) * 100) / 100
        : resultadoAntesCierreBs;

  const resultadoAnualUsd = toNullableNumber(
    getFieldCI(
      obj,
      'resultadoAnualDefinitivoUsd',
      'resultadoAnualUsd',
      'resultadoDefinitivoUsd',
      'resultadoFinalUsd',
      'resultadoCierreUsd',
      'resultadoUsd'
    ) ??
      (resumenObj
        ? getFieldCI(
            resumenObj,
            'resultadoAnualDefinitivoUsd',
            'resultadoAnualUsd',
            'resultadoDefinitivoUsd',
            'resultadoFinalUsd',
            'resultadoUsd'
          )
        : undefined)
  );

  const cuentasRevaluadas = toNullableNumber(
    getFieldCI(obj, 'cuentasRevaluadas', 'cuentasAfectadas', 'cantidadCuentas') ??
      (difObj ? getFieldCI(difObj, 'cuentasAfectadas', 'cuentasRevaluadas') : undefined)
  );

  // Collect any additional numeric monetary amounts returned by the backend that are not in the standard mapped keys
  const KNOWN_PREVIEW_KEYS = new Set([
    'anio',
    'year',
    'tcsugerido',
    'tc_sugerido',
    'tccierresugerido',
    'tc_cierre_sugerido',
    'tccierre',
    'tc_cierre',
    'tcaplicado',
    'tc_aplicado',
    'tcsimulado',
    'tc',
    'tcvigente',
    'tc_vigente',
    'tcvigenteactual',
    'tcactual',
    'tc_actual',
    'totalingresosbs',
    'ingresosbs',
    'ingresostotalesbs',
    'totalingresos',
    'totalingresosusd',
    'ingresosusd',
    'ingresostotalesusd',
    'totalgastosbs',
    'gastosbs',
    'gastostotalesbs',
    'egresosbs',
    'totalgastos',
    'totalgastosusd',
    'gastosusd',
    'gastostotalesusd',
    'egresosusd',
    'gananciacambiobs',
    'gananciascambiobs',
    'gananciadiferenciacambiobs',
    'gananciasdiferenciacambiobs',
    'gananciasdiferenciascambiariasbs',
    'gananciatcbs',
    'gananciabs',
    'gananciacambiousd',
    'gananciascambiousd',
    'gananciadiferenciacambiousd',
    'gananciasdiferenciacambiousd',
    'gananciasdiferenciascambiariasusd',
    'perdidacambiobs',
    'perdidascambiobs',
    'perdidadiferenciacambiobs',
    'perdidasdiferenciacambiobs',
    'perdidasdiferenciascambiariasbs',
    'perdidatcbs',
    'perdidabs',
    'perdidacambiousd',
    'perdidascambiousd',
    'perdidadiferenciacambiousd',
    'perdidasdiferenciacambiousd',
    'perdidasdiferenciascambiariasusd',
    'resultadocambionetobs',
    'diferenciacambionetabs',
    'netocambiobs',
    'diferenciacambiarianetabs',
    'resultadocambionetousd',
    'diferenciacambionetausd',
    'netocambiousd',
    'resultadoantescierrebs',
    'resultadopreviocierrebs',
    'resultadoantesbs',
    'resultadooperativobs',
    'resultadosincierrebs',
    'resultadoantesdiferenciasbs',
    'resultadoantescierreusd',
    'resultadopreviocierreusd',
    'resultadoantesusd',
    'resultadooperativousd',
    'resultadosincierreusd',
    'resultadoconcambiobs',
    'resultadodespuescambiobs',
    'resultadopostcambiobs',
    'resultadoconcambiousd',
    'resultadodespuescambiousd',
    'resultadopostcambiousd',
    'deboiglesiabs',
    'diezmocalculadobs',
    'obligacioniglesiabs',
    'deboiglesiausd',
    'diezmocalculadousd',
    'obligacioniglesiausd',
    'entregadoiglesiabs',
    'pagadoiglesiabs',
    'aportadoiglesiabs',
    'entregadoiglesiausd',
    'pagadoiglesiausd',
    'aportadoiglesiausd',
    'pendienteiglesiabs',
    'iglesiapendientebs',
    'pendientediezmobs',
    'transferenciaiglesiabs',
    'transferidopasivoiglesiabs',
    'pendienteiglesiausd',
    'iglesiapendienteusd',
    'pendientediezmousd',
    'ajusteiglesiaanteriorbs',
    'ajustegestionesanterioresbs',
    'ajusteiglesiaanteriorusd',
    'ajustegestionesanterioresusd',
    'saldofavoriglesiabs',
    'saldofavorbs',
    'saldofavoriglesiausd',
    'saldofavorusd',
    'resultadoanualdefinitivobs',
    'resultadoanualbs',
    'resultadodefinitivobs',
    'resultadofinalbs',
    'resultadocierrebs',
    'resultadobs',
    'resultadoanualdefinitivousd',
    'resultadoanualusd',
    'resultadodefinitivousd',
    'resultadofinalusd',
    'resultadocierreusd',
    'resultadousd',
    'cuentasrevaluadas',
    'cuentasafectadas',
    'cantidadcuentas',
    'revision',
    'version',
  ]);

  const extraMap = new Map<string, { clave: string; etiqueta: string; valorBs: number | null; valorUsd: number | null }>();
  const scanExtraSource = (src: Record<string, unknown> | null) => {
    if (!src) return;
    for (const [k, v] of Object.entries(src)) {
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      const lower = k.toLowerCase();
      if (KNOWN_PREVIEW_KEYS.has(lower)) continue;
      if (lower.startsWith('id_') || lower.endsWith('id') || lower.includes('cantidad') || lower.includes('count')) {
        continue;
      }
      const isBs = lower.endsWith('bs') || lower.endsWith('_bs');
      const isUsd = lower.endsWith('usd') || lower.endsWith('_usd');
      if (!isBs && !isUsd) continue;
      const baseKey = k.replace(/(_?bs|_?usd)$/i, '');
      const baseNorm = baseKey.toLowerCase();
      const label = baseKey
        .replace(/_/g, ' ')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .trim()
        .replace(/^\w/, (c) => c.toUpperCase());
      const existing = extraMap.get(baseNorm) ?? {
        clave: baseNorm,
        etiqueta: label || k,
        valorBs: null,
        valorUsd: null,
      };
      if (isBs) existing.valorBs = v;
      if (isUsd) existing.valorUsd = v;
      extraMap.set(baseNorm, existing);
    }
  };
  scanExtraSource(obj);
  scanExtraSource(resumenObj);
  const extraImportes = Array.from(extraMap.values());

  const impedimentos = normalizeImpedimentList(
    getFieldCI(obj, 'impedimentos', 'bloqueos', 'errores', 'impedimentosCierre')
  );

  const rawWarn = getFieldCI(obj, 'advertencias', 'warnings', 'avisos');
  const advertencias = Array.isArray(rawWarn)
    ? rawWarn
        .map((w) =>
          typeof w === 'string'
            ? w.trim()
            : w && typeof w === 'object'
              ? String(getFieldCI(w as Record<string, unknown>, 'mensaje', 'message', 'descripcion') ?? '').trim()
              : ''
        )
        .filter(Boolean)
    : [];

  const explicitPuede = toBoolFlag(
    getFieldCI(obj, 'puedeCerrar', 'puede_cerrar', 'permitido', 'habilitado', 'valido', 'okParaCerrar')
  );
  // Strict gating: enable close ONLY when backend explicitly indicates puedeCerrar=true and returns zero impediments
  const puedeCerrar = explicitPuede === true && impedimentos.length === 0;

  return {
    gestionId,
    gestionNombre,
    anio,
    puedeCerrar,
    contabilizarDiferencias,
    tcSugerido: tcSugerido !== null && tcSugerido > 0 ? tcSugerido : null,
    tcAplicado: tcAplicado !== null && tcAplicado > 0 ? tcAplicado : null,
    tcVigenteActual: tcVigenteActual !== null && tcVigenteActual > 0 ? tcVigenteActual : null,
    totalIngresosBs,
    totalIngresosUsd,
    totalGastosBs,
    totalGastosUsd,
    gananciaCambioBs,
    gananciaCambioUsd,
    perdidaCambioBs,
    perdidaCambioUsd,
    resultadoCambioNetoBs,
    resultadoCambioNetoUsd,
    resultadoAntesCierreBs,
    resultadoAntesCierreUsd,
    resultadoConCambioBs,
    resultadoConCambioUsd,
    deboIglesiaBs,
    deboIglesiaUsd,
    entregadoIglesiaBs,
    entregadoIglesiaUsd,
    pendienteIglesiaBs,
    pendienteIglesiaUsd,
    ajusteIglesiaAnteriorBs,
    ajusteIglesiaAnteriorUsd,
    saldoFavorIglesiaBs,
    saldoFavorIglesiaUsd,
    resultadoAnualBs,
    resultadoAnualUsd,
    cuentasRevaluadas,
    ...(extraImportes.length > 0 ? { extraImportes } : {}),
    impedimentos,
    advertencias,
    raw: obj,
  };
}

export function normalizeGestionCloseResult(
  raw: unknown,
  fallbackGestionId = ''
): GestionCloseResultData {
  const root = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const obj =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root;

  const cerradaObj =
    (obj.gestionCerrada ?? obj.gestion) &&
    typeof (obj.gestionCerrada ?? obj.gestion) === 'object' &&
    !Array.isArray(obj.gestionCerrada ?? obj.gestion)
      ? ((obj.gestionCerrada ?? obj.gestion) as Record<string, unknown>)
      : null;

  const rawNextCandidate =
    obj.siguienteGestion ?? obj.gestionSiguiente ?? obj.nuevaGestion ?? obj.gestionActiva;
  const siguienteObj =
    rawNextCandidate && typeof rawNextCandidate === 'object' && !Array.isArray(rawNextCandidate)
      ? (rawNextCandidate as Record<string, unknown>)
      : null;

  const extractPrimitiveId = (val: unknown): string | undefined => {
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return String(Math.trunc(val));
    return undefined;
  };

  const gestionCerradaId = String(
    extractPrimitiveId(obj.gestionCerrada) ??
      getFieldCI(obj, 'gestionCerradaId', 'idGestionCerrada', 'gestionId', 'ID_Gestion') ??
      (cerradaObj ? getFieldCI(cerradaObj, 'ID_Gestion', 'idGestion', 'id') : undefined) ??
      fallbackGestionId
  ).trim();

  const siguienteIdRaw =
    extractPrimitiveId(obj.siguienteGestion) ??
    getFieldCI(
      obj,
      'siguienteGestionId',
      'gestionSiguienteId',
      'nuevaGestionId',
      'gestionActivaId',
      'nextGestionId'
    ) ??
    (siguienteObj ? getFieldCI(siguienteObj, 'ID_Gestion', 'idGestion', 'id', 'gestion', 'anio', 'Anio') : undefined) ??
    extractPrimitiveId(obj.gestionSiguiente) ??
    extractPrimitiveId(obj.nuevaGestion) ??
    extractPrimitiveId(obj.gestionActiva);

  const gestionSiguienteId =
    siguienteIdRaw !== undefined && siguienteIdRaw !== null
      ? String(siguienteIdRaw).trim() || undefined
      : undefined;
  const siguienteNombreRaw =
    (siguienteObj ? getFieldCI(siguienteObj, 'Anio', 'anio', 'Nombre', 'nombre', 'id') : undefined) ??
    gestionSiguienteId;
  const gestionSiguienteNombre =
    siguienteNombreRaw !== undefined && gestionSiguienteId
      ? cleanGestionDisplayName(String(siguienteNombreRaw), gestionSiguienteId)
      : undefined;

  const creoNuevaGestion = toBoolFlag(
    getFieldCI(obj, 'creoNuevaGestion', 'nuevaGestionCreada', 'createdNextGestion')
  );
  const contabilizarDiferencias = toBoolFlag(
    getFieldCI(obj, 'contabilizarDiferencias', 'contabilizarDiferenciasCambiarias')
  );

  const tcCierre = toNullableNumber(
    getFieldCI(obj, 'tcCierre', 'TC_Cierre', 'tcAplicado', 'TC_Aplicado') ??
      (cerradaObj ? getFieldCI(cerradaObj, 'TC_Cierre', 'tcCierre') : undefined)
  );
  const tcVigente = toNullableNumber(
    getFieldCI(obj, 'tcVigente', 'TC_Vigente', 'tcActual')
  );
  const resultadoAnualBs = toNullableNumber(
    getFieldCI(obj, 'resultadoAnualBs', 'resultadoDefinitivoBs', 'resultadoCierreBs', 'resultadoBs') ??
      (cerradaObj ? getFieldCI(cerradaObj, 'Resultado_Anual_Bs', 'resultadoAnualBs') : undefined)
  );
  const resultadoAnualUsd = toNullableNumber(
    getFieldCI(obj, 'resultadoAnualUsd', 'resultadoDefinitivoUsd', 'resultadoCierreUsd', 'resultadoUsd') ??
      (cerradaObj ? getFieldCI(cerradaObj, 'Resultado_Anual_USD', 'resultadoAnualUsd') : undefined)
  );
  const asientoCierreRaw = getFieldCI(obj, 'asientoCierreId', 'ID_Asiento_Cierre', 'asientoId');
  const msgRaw = getFieldCI(obj, 'mensaje', 'Mensaje', 'message');

  return {
    gestionCerradaId,
    siguienteGestion: gestionSiguienteId,
    gestionSiguienteId,
    gestionSiguienteNombre,
    creoNuevaGestion,
    contabilizarDiferencias,
    tcCierre: tcCierre !== null && tcCierre > 0 ? tcCierre : null,
    tcVigente: tcVigente !== null && tcVigente > 0 ? tcVigente : null,
    resultadoAnualBs,
    resultadoAnualUsd,
    asientoCierreId: asientoCierreRaw !== undefined ? String(asientoCierreRaw).trim() : undefined,
    mensaje: msgRaw !== undefined ? String(msgRaw).trim() : undefined,
    raw: obj,
  };
}

export function normalizeGestionReopenResult(
  raw: unknown,
  fallbackGestionId = ''
): GestionReopenResultData {
  const root = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const obj =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root;

  const gestionObj =
    obj.gestion && typeof obj.gestion === 'object' && !Array.isArray(obj.gestion)
      ? (obj.gestion as Record<string, unknown>)
      : null;

  const gestionId = String(
    getFieldCI(obj, 'gestionId', 'ID_Gestion', 'idGestion') ??
      (gestionObj ? getFieldCI(gestionObj, 'ID_Gestion', 'idGestion', 'id') : undefined) ??
      fallbackGestionId
  ).trim();

  const impedimentos = normalizeImpedimentList(
    getFieldCI(obj, 'impedimentos', 'bloqueos', 'errores')
  );
  const explicitReabierta = toBoolFlag(getFieldCI(obj, 'reabierta', 'Reabierta', 'abierta', 'ok'));
  const msgRaw = getFieldCI(obj, 'mensaje', 'Mensaje', 'message');

  return {
    gestionId,
    reabierta: explicitReabierta !== undefined ? explicitReabierta : impedimentos.length === 0,
    impedimentos,
    mensaje: msgRaw !== undefined ? String(msgRaw).trim() : undefined,
    raw: obj,
  };
}

export function normalizeGestionDeleteResult(
  raw: unknown,
  fallbackGestionId = ''
): GestionDeleteResultData {
  const root = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const obj =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root;

  const gestionId = String(
    getFieldCI(obj, 'gestionId', 'ID_Gestion', 'idGestion', 'gestionEliminada', 'id') ??
      fallbackGestionId
  ).trim();

  const explicitEliminada = toBoolFlag(
    getFieldCI(obj, 'eliminada', 'Eliminada', 'deleted', 'ok')
  );
  const activeObj =
    obj.gestionActiva && typeof obj.gestionActiva === 'object' && !Array.isArray(obj.gestionActiva)
      ? (obj.gestionActiva as Record<string, unknown>)
      : null;
  const activeIdRaw =
    getFieldCI(obj, 'gestionActivaId', 'siguienteGestion', 'gestionSiguienteId') ??
    (activeObj ? getFieldCI(activeObj, 'ID_Gestion', 'idGestion', 'id') : undefined) ??
    (typeof obj.gestionActiva === 'string' && obj.gestionActiva.trim() ? obj.gestionActiva.trim() : undefined);
  const msgRaw = getFieldCI(obj, 'mensaje', 'Mensaje', 'message');

  return {
    gestionId,
    eliminada: explicitEliminada !== undefined ? explicitEliminada : true,
    gestionActivaId:
      activeIdRaw !== undefined && activeIdRaw !== null
        ? String(activeIdRaw).trim() || undefined
        : undefined,
    mensaje: msgRaw !== undefined ? String(msgRaw).trim() : undefined,
    raw: obj,
  };
}

export function normalizeGestionCreateResult(
  raw: unknown,
  fallbackAnio?: number
): import('../types/accounting').GestionCreateResultData {
  const root = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const obj =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root;
  const gObj =
    obj.gestion && typeof obj.gestion === 'object' && !Array.isArray(obj.gestion)
      ? (obj.gestion as Record<string, unknown>)
      : null;

  const anioNum =
    toNullableNumber(
      getFieldCI(obj, 'anio', 'Anio', 'year') ??
        (gObj ? getFieldCI(gObj, 'anio', 'Anio', 'year') : undefined)
    ) ?? (typeof fallbackAnio === 'number' && Number.isFinite(fallbackAnio) ? fallbackAnio : null);

  const rawId =
    getFieldCI(obj, 'gestionId', 'ID_Gestion', 'idGestion', 'id') ??
    (gObj ? getFieldCI(gObj, 'ID_Gestion', 'idGestion', 'id') : undefined) ??
    (typeof obj.gestion === 'string' && obj.gestion.trim() ? obj.gestion.trim() : undefined) ??
    (anioNum !== null ? String(Math.trunc(anioNum)) : '');
  const gestionId = String(rawId || '').trim();

  const rawNombre =
    getFieldCI(obj, 'nombre', 'Nombre') ??
    (gObj ? getFieldCI(gObj, 'nombre', 'Nombre', 'Anio', 'anio') : undefined) ??
    (anioNum !== null ? String(Math.trunc(anioNum)) : gestionId);
  const rawEstado =
    getFieldCI(obj, 'estado', 'Estado') ??
    (gObj ? getFieldCI(gObj, 'estado', 'Estado') : undefined);
  const msgRaw = getFieldCI(obj, 'mensaje', 'Mensaje', 'message');

  return {
    gestionId,
    anio: anioNum !== null ? Math.trunc(anioNum) : null,
    nombre: rawNombre !== undefined ? cleanGestionDisplayName(String(rawNombre), gestionId) : undefined,
    estado: rawEstado !== undefined ? String(rawEstado).trim() : 'ABIERTA',
    mensaje: msgRaw !== undefined ? String(msgRaw).trim() : undefined,
    raw: obj,
  };
}
