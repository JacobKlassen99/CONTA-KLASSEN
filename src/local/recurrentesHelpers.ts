import type { Language } from '../i18n/translations';
import type {
  AccountItem,
  AsientoDetailRecord,
  AsientoLinePayload,
  AsientoTipo,
  CurrencyCode,
  GestionItem,
  MovementDraftType,
  PlantillaItem,
  RecurrentDatosPayload,
  RecurrentFrequency,
} from '../types/accounting';
import {
  getAccountDisplayName,
  parseIsoDateSafe,
  todayIsoDate,
  toNullableNumber,
} from '../utils/format';

export const RECURRENT_CONFIRM_MAX_BATCH = 20;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function normalizeAsientoTipo(raw: unknown, fallback: AsientoTipo = 'MANUAL'): AsientoTipo {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'INGRESO' || s === 'GASTO' || s === 'TRASPASO' || s === 'MANUAL') {
    return s;
  }
  return fallback;
}

export function normalizeRecurrentFrequency(raw: unknown): RecurrentFrequency | undefined {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'SEMANAL' || s === 'WEEKLY' || s === 'WÖCHENTLICH') return 'SEMANAL';
  if (s === 'MENSUAL' || s === 'MONTHLY' || s === 'MONATLICH') return 'MENSUAL';
  if (s === 'TRIMESTRAL' || s === 'QUARTERLY' || s === 'VIERTELJÄHRLICH') return 'TRIMESTRAL';
  if (s === 'SEMESTRAL' || s === 'HALBJÄHRLICH') return 'SEMESTRAL';
  if (s === 'ANUAL' || s === 'YEARLY' || s === 'ANNUAL' || s === 'JÄHRLICH') return 'ANUAL';
  return undefined;
}

export function normalizeCurrencyCode(raw: unknown, fallback: CurrencyCode = 'Bs'): CurrencyCode {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'USD' || s === 'US$') return 'USD';
  if (s === 'BS' || s === 'BOB') return 'Bs';
  return fallback;
}

function normalizeDatosLine(raw: unknown): AsientoLinePayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const accountId = String(
    r.ID_Cuenta ?? r.idCuenta ?? r.cuentaId ?? r.cuenta ?? r.Codigo ?? r.codigo ?? ''
  ).trim();
  if (!accountId) return null;

  const moneda = normalizeCurrencyCode(
    r.Moneda_Original ?? r.monedaOriginal ?? r.Moneda ?? r.moneda,
    'Bs'
  );
  const debeOrig =
    toNullableNumber(r.Debe_Original ?? r.debeOriginal ?? (moneda === 'USD' ? r.debeUsd : r.debeBs)) ?? 0;
  const haberOrig =
    toNullableNumber(r.Haber_Original ?? r.haberOriginal ?? (moneda === 'USD' ? r.haberUsd : r.haberBs)) ?? 0;

  return {
    ID_Cuenta: accountId,
    Moneda_Original: moneda,
    Debe_Original: round2(Math.max(0, debeOrig)),
    Haber_Original: round2(Math.max(0, haberOrig)),
    Glosa_1: String(r.Glosa_1 ?? r.glosa1 ?? r.Glosa ?? r.glosa ?? '').trim(),
    Glosa_2: String(r.Glosa_2 ?? r.glosa2 ?? '').trim(),
  };
}

export function parseRecurrentDatos(
  rawDatos: unknown,
  fallbackTipo: unknown = 'MANUAL'
): RecurrentDatosPayload | null {
  let obj: Record<string, unknown> | null = null;
  if (typeof rawDatos === 'string') {
    const trimmed = rawDatos.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  } else if (rawDatos && typeof rawDatos === 'object' && !Array.isArray(rawDatos)) {
    obj = rawDatos as Record<string, unknown>;
  }

  if (!obj) return null;

  const rawLines = Array.isArray(obj.lineas)
    ? obj.lineas
    : Array.isArray(obj.movimientos)
      ? obj.movimientos
      : [];
  const lineas = rawLines
    .map(normalizeDatosLine)
    .filter((l): l is AsientoLinePayload => l !== null);

  const tipo = normalizeAsientoTipo(obj.tipo ?? obj.Tipo ?? fallbackTipo, 'MANUAL');
  const fecha = parseIsoDateSafe(obj.fecha ?? obj.Fecha ?? obj.fechaContable ?? obj.Fecha_Contable) || undefined;
  const tc = toNullableNumber(obj.tc ?? obj.TC ?? obj.tipoCambio);

  return {
    tipo,
    ...(fecha ? { fecha } : {}),
    ...(tc !== null && tc > 0 ? { tc } : {}),
    lineas,
  };
}

export function summarizeDatosLineas(
  datos: RecurrentDatosPayload | null | undefined,
  fallbackMoneda?: unknown,
  fallbackMonto?: unknown
): {
  moneda: CurrencyCode;
  monto: number | null;
  glosa1: string;
  glosa2: string;
} {
  const fallbackCur = normalizeCurrencyCode(fallbackMoneda, 'Bs');
  const fallbackNum = toNullableNumber(fallbackMonto);
  const lineas = datos?.lineas || [];

  const glosa1 = lineas.find((l) => l.Glosa_1.trim())?.Glosa_1.trim() || '';
  const glosa2 = lineas.find((l) => l.Glosa_2.trim())?.Glosa_2.trim() || '';

  if (lineas.length === 0) {
    return {
      moneda: fallbackCur,
      monto: fallbackNum,
      glosa1,
      glosa2,
    };
  }

  if (fallbackNum !== null && fallbackNum > 0 && fallbackMoneda) {
    return {
      moneda: fallbackCur,
      monto: round2(fallbackNum),
      glosa1,
      glosa2,
    };
  }

  const debitLines = lineas.filter((l) => l.Debe_Original > 0);
  if (debitLines.length > 0) {
    const firstCur = debitLines[0].Moneda_Original;
    const sameCurSum = debitLines
      .filter((l) => l.Moneda_Original === firstCur)
      .reduce((acc, l) => acc + l.Debe_Original, 0);
    if (debitLines.every((l) => l.Moneda_Original === firstCur)) {
      return {
        moneda: firstCur,
        monto: round2(sameCurSum),
        glosa1,
        glosa2,
      };
    }
    return {
      moneda: firstCur,
      monto: round2(debitLines[0].Debe_Original),
      glosa1,
      glosa2,
    };
  }

  const creditLines = lineas.filter((l) => l.Haber_Original > 0);
  if (creditLines.length > 0) {
    const firstCur = creditLines[0].Moneda_Original;
    const sum = creditLines
      .filter((l) => l.Moneda_Original === firstCur)
      .reduce((acc, l) => acc + l.Haber_Original, 0);
    return {
      moneda: firstCur,
      monto: round2(sum),
      glosa1,
      glosa2,
    };
  }

  return {
    moneda: fallbackCur,
    monto: fallbackNum,
    glosa1,
    glosa2,
  };
}

function daysInMonth(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

function addMonthsClamped(year: number, month1To12: number, day: number, addMonths: number, targetDay: number): string {
  const zeroBasedMonth = month1To12 - 1 + addMonths;
  const nextYear = year + Math.floor(zeroBasedMonth / 12);
  const nextMonth = ((zeroBasedMonth % 12) + 12) % 12 + 1;
  const maxDay = daysInMonth(nextYear, nextMonth);
  const effectiveDay = Math.min(Math.max(1, targetDay || day), maxDay);
  return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-${String(effectiveDay).padStart(2, '0')}`;
}

/**
 * Computes the next scheduled ISO date preserving anchor Dia_Programado across 29/30/31 months and leap years.
 */
export function computeNextOccurrenceDate(
  prevIso: string,
  frecuencia: RecurrentFrequency | string,
  intervalo = 1,
  diaProgramado?: number | null
): string {
  const iso = parseIsoDateSafe(prevIso);
  if (!iso) return '';
  const [yStr, mStr, dStr] = iso.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const step = Math.max(1, Math.floor(intervalo || 1));
  const freq = normalizeRecurrentFrequency(frecuencia) || 'MENSUAL';
  const anchorDay = diaProgramado && diaProgramado >= 1 && diaProgramado <= 31 ? diaProgramado : day;

  if (freq === 'SEMANAL') {
    const dt = new Date(Date.UTC(year, month - 1, day + 7 * step));
    const yy = dt.getUTCFullYear();
    const mm = dt.getUTCMonth() + 1;
    const dd = dt.getUTCDate();
    return `${String(yy).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  }

  const monthsDelta =
    freq === 'MENSUAL'
      ? 1 * step
      : freq === 'TRIMESTRAL'
        ? 3 * step
        : freq === 'SEMESTRAL'
          ? 6 * step
          : 12 * step;

  return addMonthsClamped(year, month, day, monthsDelta, anchorDay);
}

export function previewScheduleDates(
  fechaInicio: string,
  frecuencia: RecurrentFrequency | string,
  intervalo = 1,
  fechaFin?: string,
  count = 3
): string[] {
  const startIso = parseIsoDateSafe(fechaInicio);
  if (!startIso) return [];
  const endIso = fechaFin ? parseIsoDateSafe(fechaFin) : '';
  const anchorDay = Number(startIso.split('-')[2]) || 1;
  const out: string[] = [];

  if (!endIso || startIso <= endIso) {
    out.push(startIso);
  }
  let cursor = startIso;
  while (out.length < count) {
    const next = computeNextOccurrenceDate(cursor, frecuencia, intervalo, anchorDay);
    if (!next || next === cursor) break;
    if (endIso && next > endIso) break;
    out.push(next);
    cursor = next;
  }
  return out;
}

export function previewUpcomingScheduleDates(params: {
  fechaInicio: string;
  frecuencia: RecurrentFrequency | string;
  intervalo?: number;
  fechaFin?: string;
  ultimaGeneracion?: string;
  count?: number;
}): string[] {
  const count = Math.max(1, params.count ?? 3);
  const startIso = parseIsoDateSafe(params.fechaInicio);
  if (!startIso) return [];
  const endIso = params.fechaFin ? parseIsoDateSafe(params.fechaFin) : '';
  const lastGenIso = params.ultimaGeneracion ? parseIsoDateSafe(params.ultimaGeneracion) : '';

  if (!lastGenIso || startIso > lastGenIso) {
    return previewScheduleDates(startIso, params.frecuencia, params.intervalo ?? 1, endIso, count);
  }

  const anchorDay = Number(startIso.split('-')[2]) || 1;
  let cursor = startIso;
  let guard = 0;
  while (cursor <= lastGenIso && guard < 600) {
    guard += 1;
    const next = computeNextOccurrenceDate(cursor, params.frecuencia, params.intervalo ?? 1, anchorDay);
    if (!next || next === cursor) break;
    cursor = next;
  }

  const out: string[] = [];
  if (cursor > lastGenIso && (!endIso || cursor <= endIso)) {
    out.push(cursor);
  }
  while (out.length < count) {
    const next = computeNextOccurrenceDate(cursor, params.frecuencia, params.intervalo ?? 1, anchorDay);
    if (!next || next === cursor) break;
    if (endIso && next > endIso) break;
    out.push(next);
    cursor = next;
  }
  return out;
}

export type ScheduleFrequencyMode = RecurrentFrequency | 'PERSONALIZADA';
export type CustomFrequencyUnit = 'SEMANAL' | 'MENSUAL' | 'ANUAL';

export function deriveFrequencyUiState(
  frecuencia?: string,
  intervalo?: number | null
): {
  mode: ScheduleFrequencyMode;
  unit: CustomFrequencyUnit;
  intervalo: number;
} {
  const norm = normalizeRecurrentFrequency(frecuencia) || 'MENSUAL';
  const step = Math.max(1, Math.floor(intervalo ?? 1));
  if (step <= 1) {
    return {
      mode: norm,
      unit: norm === 'SEMANAL' ? 'SEMANAL' : norm === 'ANUAL' ? 'ANUAL' : 'MENSUAL',
      intervalo: 1,
    };
  }
  if (norm === 'SEMANAL') {
    return { mode: 'PERSONALIZADA', unit: 'SEMANAL', intervalo: step };
  }
  if (norm === 'ANUAL') {
    return { mode: 'PERSONALIZADA', unit: 'ANUAL', intervalo: step };
  }
  if (norm === 'TRIMESTRAL') {
    return { mode: 'PERSONALIZADA', unit: 'MENSUAL', intervalo: step * 3 };
  }
  if (norm === 'SEMESTRAL') {
    return { mode: 'PERSONALIZADA', unit: 'MENSUAL', intervalo: step * 6 };
  }
  return { mode: 'PERSONALIZADA', unit: 'MENSUAL', intervalo: step };
}

export function resolveFrequencyPayload(
  mode: ScheduleFrequencyMode,
  unit: CustomFrequencyUnit,
  rawIntervalo: number
): { frecuencia: RecurrentFrequency; intervalo: number } {
  if (mode !== 'PERSONALIZADA') {
    return { frecuencia: mode, intervalo: 1 };
  }
  return {
    frecuencia: unit,
    intervalo: Math.max(1, Math.floor(rawIntervalo || 1)),
  };
}

export interface FrequencyFormatLabels {
  frecuencias: Record<RecurrentFrequency, string>;
  cadaLabel: string;
  diaLabel: string;
  unidadesPlural: {
    SEMANAL: string;
    MENSUAL: string;
    ANUAL: string;
  };
  noData: string;
}

export function formatScheduleFrequencyLabel(
  item: {
    frecuencia?: string;
    intervalo?: number | null;
    diaProgramado?: number | null;
    fechaInicio?: string;
    proximaFecha?: string;
  },
  labels: FrequencyFormatLabels
): string {
  const freq = normalizeRecurrentFrequency(item.frecuencia);
  if (!freq) {
    return item.frecuencia || labels.noData;
  }
  const step = Math.max(1, Math.floor(item.intervalo ?? 1));

  if (step <= 1) {
    const base = labels.frecuencias[freq] || freq;
    if (freq === 'MENSUAL') {
      const explicitDay =
        item.diaProgramado && item.diaProgramado >= 1 && item.diaProgramado <= 31
          ? Math.floor(item.diaProgramado)
          : null;
      const isoRef = parseIsoDateSafe(item.fechaInicio || item.proximaFecha);
      const isoDay = isoRef ? Number(isoRef.split('-')[2]) : null;
      const day = explicitDay || (isoDay && isoDay >= 1 && isoDay <= 31 ? isoDay : null);
      if (day !== null) {
        return `${base} · ${labels.diaLabel} ${day}`;
      }
    }
    return base;
  }

  if (freq === 'SEMANAL') {
    return `${labels.cadaLabel} ${step} ${labels.unidadesPlural.SEMANAL}`;
  }
  if (freq === 'ANUAL') {
    return `${labels.cadaLabel} ${step} ${labels.unidadesPlural.ANUAL}`;
  }
  if (freq === 'TRIMESTRAL') {
    return `${labels.cadaLabel} ${step * 3} ${labels.unidadesPlural.MENSUAL}`;
  }
  if (freq === 'SEMESTRAL') {
    return `${labels.cadaLabel} ${step * 6} ${labels.unidadesPlural.MENSUAL}`;
  }
  return `${labels.cadaLabel} ${step} ${labels.unidadesPlural.MENSUAL}`;
}

export function findGestionForDate(fechaIso: string, gestiones: GestionItem[]): GestionItem | null {
  const iso = parseIsoDateSafe(fechaIso);
  if (!iso || gestiones.length === 0) return null;

  const exactRange = gestiones.find((g) => {
    const start = parseIsoDateSafe(g.fechaInicio);
    const end = parseIsoDateSafe(g.fechaFin);
    return Boolean(start && end && iso >= start && iso <= end);
  });
  if (exactRange) return exactRange;

  const year = iso.slice(0, 4);
  return (
    gestiones.find((g) => {
      const idYear = String(g.id || '').match(/\b(19\d{2}|20\d{2})\b/)?.[1];
      const nameYear = String(g.nombre || '').match(/\b(19\d{2}|20\d{2})\b/)?.[1];
      return idYear === year || nameYear === year;
    }) || null
  );
}

export function isDateInClosedGestion(
  fechaIso: string,
  gestiones: GestionItem[]
): { closed: boolean; gestion: GestionItem | null } {
  const matched = findGestionForDate(fechaIso, gestiones);
  if (!matched) return { closed: false, gestion: null };
  return { closed: matched.cerrada === true, gestion: matched };
}

export function validateRecurrentDatosDoubleEntry(
  datos: RecurrentDatosPayload,
  tcInput: number | null | undefined,
  accountsById?: Map<string, AccountItem>
): { ok: boolean; error?: string; diffBs: number; totalDebeBs: number; totalHaberBs: number } {
  const tc = tcInput && tcInput > 0 ? tcInput : datos.tc ?? null;
  if (!tc || tc <= 0) {
    return {
      ok: false,
      error: 'Tipo de cambio inválido para validar partida doble.',
      diffBs: 0,
      totalDebeBs: 0,
      totalHaberBs: 0,
    };
  }

  const validLines = datos.lineas.filter(
    (l) => l.ID_Cuenta && (l.Debe_Original > 0 || l.Haber_Original > 0)
  );
  if (validLines.length < 2) {
    return {
      ok: false,
      error: 'El movimiento debe tener al menos 2 líneas válidas.',
      diffBs: 0,
      totalDebeBs: 0,
      totalHaberBs: 0,
    };
  }

  if (accountsById) {
    for (const line of validLines) {
      const acc = accountsById.get(line.ID_Cuenta);
      if (!acc || acc.esGrupo || acc.permiteMovimientos === false) {
        return {
          ok: false,
          error: `Cuenta inválida o no imputable: ${line.ID_Cuenta}`,
          diffBs: 0,
          totalDebeBs: 0,
          totalHaberBs: 0,
        };
      }
    }
  }

  let totalDebeBs = 0;
  let totalHaberBs = 0;
  for (const l of validLines) {
    totalDebeBs += l.Moneda_Original === 'USD' ? round2(l.Debe_Original * tc) : round2(l.Debe_Original);
    totalHaberBs += l.Moneda_Original === 'USD' ? round2(l.Haber_Original * tc) : round2(l.Haber_Original);
  }
  totalDebeBs = round2(totalDebeBs);
  totalHaberBs = round2(totalHaberBs);
  const diffBs = round2(totalDebeBs - totalHaberBs);

  if (totalDebeBs <= 0 || Math.abs(diffBs) > 0.01) {
    return {
      ok: false,
      error: `El asiento no está equilibrado en Bs (diferencia: ${Math.abs(diffBs).toFixed(2)} Bs).`,
      diffBs,
      totalDebeBs,
      totalHaberBs,
    };
  }

  return { ok: true, diffBs, totalDebeBs, totalHaberBs };
}

export function splitBatchIds<T>(ids: T[], maxBatchSize = RECURRENT_CONFIRM_MAX_BATCH): T[][] {
  const size = Math.max(1, Math.floor(maxBatchSize));
  const out: T[][] = [];
  for (let i = 0; i < ids.length; i += size) {
    out.push(ids.slice(i, i + size));
  }
  return out;
}

export function mapTipoToDraftMode(tipo: unknown): MovementDraftType {
  const t = String(tipo ?? '').trim().toUpperCase();
  if (t === 'INGRESO') return 'ingreso';
  if (t === 'GASTO') return 'gasto';
  if (t === 'TRASPASO') return 'traspaso';
  return 'asiento';
}

export interface TemplateLaunchDraft {
  mode: MovementDraftType;
  draftAsiento: {
    tipo: AsientoTipo;
    fecha: string;
    tc: number | null;
    glosa1?: string;
    glosa2?: string;
    draftHint?: string;
    useCurrentDateAndTc: boolean;
    lineas: AsientoDetailRecord['lineas'];
  };
}

export function buildDraftFromPlantilla(
  plantilla: PlantillaItem,
  defaultTc: number | null,
  draftHint?: string
): TemplateLaunchDraft {
  const tipo = normalizeAsientoTipo(plantilla.datos?.tipo ?? plantilla.tipo, 'MANUAL');
  const rawLines =
    plantilla.datos?.lineas && plantilla.datos.lineas.length > 0
      ? plantilla.datos.lineas
      : plantilla.lineas || [];
  const rate = defaultTc && defaultTc > 0 ? defaultTc : plantilla.datos?.tc ?? 6.96;

  const lineas: AsientoDetailRecord['lineas'] = rawLines.map((l) => {
    const mon = normalizeCurrencyCode(l.Moneda_Original, 'Bs');
    const debeOrig = round2(Math.max(0, l.Debe_Original || 0));
    const haberOrig = round2(Math.max(0, l.Haber_Original || 0));
    return {
      ID_Cuenta: l.ID_Cuenta,
      Moneda_Original: mon,
      Debe_Original: debeOrig,
      Haber_Original: haberOrig,
      debeBs: mon === 'Bs' ? debeOrig : round2(debeOrig * rate),
      haberBs: mon === 'Bs' ? haberOrig : round2(haberOrig * rate),
      debeUsd: mon === 'USD' ? debeOrig : round2(debeOrig / rate),
      haberUsd: mon === 'USD' ? haberOrig : round2(haberOrig / rate),
      Glosa_1: l.Glosa_1 || '',
      Glosa_2: l.Glosa_2 || '',
    };
  });

  const mode = lineas.length === 2 ? mapTipoToDraftMode(tipo) : 'asiento';

  return {
    mode,
    draftAsiento: {
      tipo,
      fecha: todayIsoDate(),
      tc: defaultTc,
      glosa1: plantilla.glosa1 || lineas.find((l) => l.Glosa_1)?.Glosa_1 || '',
      glosa2: plantilla.glosa2 || lineas.find((l) => l.Glosa_2)?.Glosa_2 || '',
      draftHint,
      useCurrentDateAndTc: true,
      lineas,
    },
  };
}

export function getAccountNamesSummary(
  lineas: AsientoLinePayload[] | undefined,
  accountsById: Map<string, AccountItem>,
  lang: Language
): string {
  if (!lineas || lineas.length === 0) return '';
  const seen = new Set<string>();
  const names: string[] = [];
  for (const l of lineas) {
    const acc = accountsById.get(l.ID_Cuenta);
    const label = acc ? getAccountDisplayName(acc, lang) : '';
    if (label && !seen.has(label)) {
      seen.add(label);
      names.push(label);
    }
  }
  return names.join(' · ');
}
