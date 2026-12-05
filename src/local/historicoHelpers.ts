import type { CurrencyCode, HistoricalMovementRecord } from '../types/accounting';
import { toNullableNumber } from '../utils/format';

export interface HistoricalEditDraft {
  fecha: string;
  cuentaId: string;
  glosa1: string;
  glosa2: string;
  monedaOriginal: CurrencyCode;
  debeText: string;
  haberText: string;
  tcText: string;
}

export type HistoricalEditErrorKey =
  | 'errFecha'
  | 'errFechaGestion'
  | 'errCuentas'
  | 'errImportesInvalidos'
  | 'errDebeOHaber'
  | 'errTc';

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function formatMonetaryInput(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '';
  const rounded = round2(value);
  if (Math.abs(rounded) < 0.005) return '';
  return rounded.toFixed(2).replace('.', ',');
}

export function formatRateInput(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return '';
  const cleaned = Number(value.toFixed(6));
  const rawParts = String(cleaned).split('.');
  const fracLen = rawParts[1] ? rawParts[1].length : 0;
  const decimals = Math.min(Math.max(fracLen, 2), 6);
  return cleaned.toFixed(decimals).replace('.', ',');
}

export function formatExactNumberInput(value: number | null | undefined): string {
  return formatMonetaryInput(value);
}

export function buildInitialHistoricalEditDraft(hist: HistoricalMovementRecord): HistoricalEditDraft {
  return {
    fecha: hist.fecha || '',
    cuentaId: hist.cuentaId || '',
    glosa1: hist.glosa1 || '',
    glosa2: hist.glosa2 || '',
    monedaOriginal: hist.monedaOriginal === 'USD' ? 'USD' : 'Bs',
    debeText: formatMonetaryInput(hist.debeOriginal ?? 0),
    haberText: formatMonetaryInput(hist.haberOriginal ?? 0),
    tcText: hist.tc !== null && hist.tc !== undefined ? formatRateInput(hist.tc) : '',
  };
}

export function buildHistoricalChanges(
  hist: HistoricalMovementRecord,
  initial: HistoricalEditDraft,
  current: HistoricalEditDraft
): { changes: Record<string, unknown>; errorKey?: HistoricalEditErrorKey } {
  const fecha = current.fecha.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
    return { changes: {}, errorKey: 'errFecha' };
  }
  if (
    (hist.gestionFechaInicio && fecha < hist.gestionFechaInicio) ||
    (hist.gestionFechaFin && fecha > hist.gestionFechaFin)
  ) {
    return { changes: {}, errorKey: 'errFechaGestion' };
  }

  const cuentaId = current.cuentaId.trim();
  if (!cuentaId) {
    return { changes: {}, errorKey: 'errCuentas' };
  }

  const tcNum = toNullableNumber(current.tcText);
  if (tcNum === null || tcNum <= 0) {
    return { changes: {}, errorKey: 'errTc' };
  }

  const rawDebeText = current.debeText.trim();
  const rawHaberText = current.haberText.trim();
  const debeNum = rawDebeText === '' ? 0 : toNullableNumber(rawDebeText);
  const haberNum = rawHaberText === '' ? 0 : toNullableNumber(rawHaberText);

  if (debeNum === null || haberNum === null || debeNum < 0 || haberNum < 0) {
    return { changes: {}, errorKey: 'errImportesInvalidos' };
  }
  if (debeNum === 0 && haberNum === 0) {
    return { changes: {}, errorKey: 'errDebeOHaber' };
  }

  const changes: Record<string, unknown> = {};

  if (fecha !== initial.fecha.trim()) {
    changes.Fecha_Contable = fecha;
  }
  if (cuentaId !== initial.cuentaId.trim()) {
    changes.ID_Cuenta = cuentaId;
  }
  if (current.glosa1.trim() !== initial.glosa1.trim()) {
    changes.Glosa_1 = current.glosa1.trim();
  }
  if (current.glosa2.trim() !== initial.glosa2.trim()) {
    changes.Glosa_2 = current.glosa2.trim();
  }
  if (current.monedaOriginal !== initial.monedaOriginal) {
    changes.Moneda_Original = current.monedaOriginal;
  }

  // Send numeric fields ONLY when their parsed value actually changed so untouched
  // historical amounts and exchange rates are never recalculated or rounded.
  if (rawDebeText !== initial.debeText.trim() && debeNum !== hist.debeOriginal) {
    changes.Debe_Original = round2(debeNum);
  }
  if (rawHaberText !== initial.haberText.trim() && haberNum !== hist.haberOriginal) {
    changes.Haber_Original = round2(haberNum);
  }
  if (
    current.tcText.trim() !== initial.tcText.trim() &&
    (hist.tc === null || hist.tc === undefined || tcNum !== hist.tc)
  ) {
    changes.TC_Aplicado = tcNum;
  }

  return { changes };
}
