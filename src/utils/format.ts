import type { Language } from '../i18n/translations';
import type { AccountItem, GestionItem } from '../types/accounting';

/**
 * Deterministic 1.234,56 numeric formatter (consistent across all browsers/OS and both ES/DE).
 * Shows 0,00 for real zero values and '—' ONLY when data is genuinely null/undefined/non-finite.
 */
export function formatAmount(
  value: number | null | undefined,
  _lang: Language = 'es',
  decimals = 2
): string {
  if (value === null || value === undefined || value === ('' as unknown)) {
    return '—';
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return '—';
  }
  const normalized = Math.abs(num) < Math.pow(10, -(decimals + 2)) ? 0 : num;
  const negative = normalized < 0;
  const fixed = Math.abs(normalized).toFixed(decimals);
  const [intPart, decPart] = fixed.split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const formatted = decimals > 0 ? `${grouped},${decPart}` : grouped;
  return negative ? `-${formatted}` : formatted;
}

export function formatRate(value: number | null | undefined, lang: Language = 'es'): string {
  if (value === null || value === undefined) {
    return '—';
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return '—';
  }
  const decimals = Math.abs(num * 100 - Math.round(num * 100)) > 0.0001 ? 4 : 2;
  return formatAmount(num, lang, decimals);
}

/**
 * Parses raw numbers and localized numeric strings ("1.234,56", "1,234.56", "6,96", "6.96").
 */
export function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  const raw = String(value).trim().replace(/\s+/g, '');
  if (!raw) return null;

  // Strip currency labels if any slipped into a text field
  const cleaned = raw.replace(/^(Bs\.?|USD|\$)/i, '').replace(/(Bs\.?|USD)$/i, '').trim();
  if (!cleaned) return null;

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  let normalized = cleaned;
  if (hasComma && hasDot) {
    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    if (lastComma > lastDot) {
      // 1.234,56 -> 1234.56
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // 1,234.56 -> 1234.56
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    // 1234,56 or 1,234 (if exactly 3 digits after comma and multiple commas)
    const parts = cleaned.split(',');
    if (parts.length > 2) {
      normalized = cleaned.replace(/,/g, '');
    } else {
      normalized = cleaned.replace(',', '.');
    }
  } else if (hasDot) {
    const parts = cleaned.split('.');
    if (parts.length > 2) {
      normalized = cleaned.replace(/\./g, '');
    }
  }

  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

export const ALL_GESTIONES_ID = '__ALL__';

export function isAllGestiones(gestion: string | null | undefined): boolean {
  if (!gestion) return false;
  const norm = gestion.trim().toUpperCase();
  return norm === ALL_GESTIONES_ID || norm === 'ALL';
}

export function formatGestionLabel(gestion: GestionItem | string | null | undefined): string {
  if (!gestion) return '';
  if (typeof gestion === 'string') {
    if (isAllGestiones(gestion)) return '';
    const m = gestion.trim().match(/^(?:GES|GESTION|G)[_-]?(\d{4})$/i);
    return m ? m[1] : gestion.trim();
  }
  const rawName = (gestion.nombre || '').trim();
  if (rawName && !/^(?:GES|GESTION|G)[_-]?\d{4}$/i.test(rawName)) {
    return rawName;
  }
  const rawId = (gestion.id || rawName).trim();
  const match = rawId.match(/^(?:GES|GESTION|G)[_-]?(\d{4})$/i);
  if (match) return match[1];
  const anyYear = rawId.match(/(20\d{2}|19\d{2})/);
  if (anyYear) return anyYear[1];
  return rawName || rawId;
}

export function getAccountDisplayName(acc: AccountItem, lang: Language): string {
  if (lang === 'de') {
    return (acc.nombreDe && acc.nombreDe.trim()) || (acc.nombreEs && acc.nombreEs.trim()) || acc.nombre;
  }
  return (acc.nombreEs && acc.nombreEs.trim()) || acc.nombre || (acc.nombreDe && acc.nombreDe.trim()) || acc.codigo;
}

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function createRequestId(prefix = 'ck'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

const MONTH_NAME_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  ene: '01',
  enero: '01',
  feb: '02',
  february: '02',
  febrero: '02',
  mar: '03',
  march: '03',
  marzo: '03',
  apr: '04',
  april: '04',
  abr: '04',
  abril: '04',
  may: '05',
  mayo: '05',
  jun: '06',
  june: '06',
  junio: '06',
  jul: '07',
  july: '07',
  julio: '07',
  aug: '08',
  august: '08',
  ago: '08',
  agosto: '08',
  sep: '09',
  sept: '09',
  september: '09',
  septiembre: '09',
  set: '09',
  setiembre: '09',
  oct: '10',
  october: '10',
  octubre: '10',
  okt: '10',
  nov: '11',
  november: '11',
  noviembre: '11',
  dec: '12',
  december: '12',
  dic: '12',
  diciembre: '12',
  dez: '12',
};

function buildValidIsoDate(yyyy: string, mm: string, dd: string): string {
  const y = Number(yyyy);
  const m = Number(mm);
  const d = Number(dd);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return '';
  if (y < 1900 || y > 2199 || m < 1 || m > 12 || d < 1 || d > 31) return '';
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Parses ISO YYYY-MM-DD (including timestamps), DD/MM/YYYY, JS Date strings, and Excel serials
 * into canonical 'YYYY-MM-DD' WITHOUT local timezone shifts.
 */
export function parseIsoDateSafe(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    return buildValidIsoDate(
      String(value.getFullYear()),
      String(value.getMonth() + 1),
      String(value.getDate())
    );
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    // Google Sheets / Excel serial date (roughly 1954 to 2119)
    if (value >= 20000 && value <= 80000) {
      const utcMs = Date.UTC(1899, 11, 30) + Math.floor(value) * 86_400_000;
      const dt = new Date(utcMs);
      return buildValidIsoDate(
        String(dt.getUTCFullYear()),
        String(dt.getUTCMonth() + 1),
        String(dt.getUTCDate())
      );
    }
    return '';
  }

  if (typeof value !== 'string') return '';
  const raw = value.trim();
  if (!raw) return '';

  // Pure YYYY-MM-DD or YYYY/MM/DD (optionally followed by T... or space...)
  const isoMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|[T\s])/);
  if (isoMatch) {
    return buildValidIsoDate(isoMatch[1], isoMatch[2], isoMatch[3]);
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const dmyMatch = raw.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:$|\s)/);
  if (dmyMatch) {
    return buildValidIsoDate(dmyMatch[3], dmyMatch[2], dmyMatch[1]);
  }

  // JS Date.toString() / English or Spanish month names (e.g. "Mon Nov 30 2026 00:00:00 GMT-0400")
  const mdyTextMatch = raw.match(/\b([A-Za-z]{3,10})\s+(\d{1,2})(?:,)?\s+(\d{4})\b/);
  if (mdyTextMatch) {
    const mon = MONTH_NAME_MAP[mdyTextMatch[1].toLowerCase()];
    if (mon) {
      return buildValidIsoDate(mdyTextMatch[3], mon, mdyTextMatch[2]);
    }
  }

  const dmyTextMatch = raw.match(/\b(\d{1,2})\s+(?:de\s+)?([A-Za-z]{3,10})\s+(?:de\s+)?(\d{4})\b/i);
  if (dmyTextMatch) {
    const mon = MONTH_NAME_MAP[dmyTextMatch[2].toLowerCase()];
    if (mon) {
      return buildValidIsoDate(dmyTextMatch[3], mon, dmyTextMatch[1]);
    }
  }

  // Fallback for numeric Excel serial passed as string
  if (/^\d{5}(?:\.\d+)?$/.test(raw)) {
    const serial = Number(raw);
    if (serial >= 20000 && serial <= 80000) {
      const utcMs = Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000;
      const dt = new Date(utcMs);
      return buildValidIsoDate(
        String(dt.getUTCFullYear()),
        String(dt.getUTCMonth() + 1),
        String(dt.getUTCDate())
      );
    }
  }

  return '';
}

export function formatDateDDMMYYYY(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  const iso = parseIsoDateSafe(value);
  if (iso) {
    const [yyyy, mm, dd] = iso.split('-');
    return `${dd}/${mm}/${yyyy}`;
  }
  const raw = String(value).trim();
  return raw || '—';
}

export function formatDateDisplay(value: unknown): string {
  return formatDateDDMMYYYY(value);
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export type MovementOriginFilter = 'movimientos' | 'ajustes_tc' | 'todos';

export function isFxAdjustmentOrigen(origen?: string | null): boolean {
  return (origen || '').trim().toUpperCase() === 'DIFERENCIA_CAMBIO';
}

export function matchesMovementOriginFilter(
  origen: string | null | undefined,
  filter: MovementOriginFilter
): boolean {
  if (filter === 'todos') return true;
  const isFx = isFxAdjustmentOrigen(origen);
  return filter === 'ajustes_tc' ? isFx : !isFx;
}

export function isFxGainLossAccount(
  account: AccountItem | undefined | null,
  config?: Record<string, unknown> | null
): boolean {
  if (!account) return false;

  if (config && typeof config === 'object') {
    const cfgKeys = [
      'cuentaGananciaCambio',
      'cuentaPerdidaCambio',
      'cuentaGananciaCambioId',
      'cuentaPerdidaCambioId',
      'cuentaGananciaTc',
      'cuentaPerdidaTc',
      'cuentaGananciaTcId',
      'cuentaPerdidaTcId',
      'ID_Cuenta_Ganancia_Cambio',
      'ID_Cuenta_Perdida_Cambio',
      'ID_Cuenta_Ganancia_TC',
      'ID_Cuenta_Perdida_TC',
      'cuentaDifCambioGanancia',
      'cuentaDifCambioPerdida',
    ];
    for (const k of cfgKeys) {
      const val = config[k];
      if (typeof val === 'string' && val.trim()) {
        const ref = val.trim().toLowerCase();
        if (
          (account.id && account.id.toLowerCase() === ref) ||
          (account.codigo && account.codigo.toLowerCase() === ref)
        ) {
          return true;
        }
      }
    }
  }

  const normText = `${account.nombre || ''} ${account.nombreEs || ''} ${account.nombreDe || ''}`
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const tipoNorm = `${account.tipo || ''} ${account.grupo || ''}`
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const code = (account.codigo || '').trim();
  const isResultAccount =
    tipoNorm.includes('ingreso') ||
    tipoNorm.includes('gasto') ||
    tipoNorm.includes('egreso') ||
    code.startsWith('4') ||
    code.startsWith('5') ||
    code.startsWith('6') ||
    !tipoNorm;

  if (!isResultAccount) return false;

  return (
    normText.includes('diferencia de cambio') ||
    normText.includes('diferencias de cambio') ||
    normText.includes('diferencia cambiaria') ||
    normText.includes('diferencias cambiarias') ||
    normText.includes('kursdifferenz') ||
    normText.includes('kursgewinn') ||
    normText.includes('kursverlust') ||
    normText.includes('wahrungsgewinn') ||
    normText.includes('wahrungsverlust') ||
    normText.includes('ajuste cambiario')
  );
}

void escapeXml;



