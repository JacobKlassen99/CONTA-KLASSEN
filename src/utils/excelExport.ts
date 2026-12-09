import type ExcelJS from 'exceljs';
import { translations, type Language } from '../i18n/translations';
import {
  collectCompleteExportDataLocal,
  expandMonthlyResultsRows,
  getLocalExportConsistencyStatus,
  unwrapCategoryContainer,
  type ChurchViewData,
  type CompleteAccountingExportBundle,
  type ConciliacionExportEntry,
  type MultiAccountLedgerItem,
} from '../local/accountingEngine';
import { stripAccountCodePrefix } from '../local/normalizers';
import { backendService } from '../services/backend';
import type {
  AccountItem,
  BalanceSheetData,
  ChurchObligationItem,
  ConciliacionDetalleItem,
  ConciliacionItem,
  CurrencyCode,
  GestionItem,
  HierarchyNode,
  IncomeStatementData,
  JournalRow,
  LedgerData,
  MonthlyResultRow,
  MonthlyResultsData,
  TrialBalanceData,
  TrialBalanceRow,
} from '../types/accounting';
import {
  formatDateDDMMYYYY,
  formatGestionLabel,
  getAccountDisplayName,
  isAllGestiones,
  parseIsoDateSafe,
} from './format';

const MONEY_FMT = '#,##0.00;[Red]-#,##0.00;0.00';
const RATE_FMT = '#,##0.00##';
const DATE_FMT = 'dd/mm/yyyy';

const EMERALD_DARK = 'FF065F46';
const EMERALD_SOFT = 'FFECFDF5';
const SLATE_TEXT = 'FF0F172A';
const SLATE_MUTED = 'FF475569';
const SLATE_SUBHEADER = 'FFF1F5F9';
const SLATE_SUBTOTAL = 'FFF8FAFC';
const BORDER_LIGHT = 'FFE2E8F0';
const BORDER_MID = 'FFCBD5E1';
const BORDER_ACCENT = 'FF059669';
const RED_TEXT = 'FFB91C1C';
const WHITE = 'FFFFFFFF';

type ExcelModule = typeof ExcelJS;

async function loadExcelJS(): Promise<ExcelModule> {
  const mod = await import('exceljs');
  return ((mod as unknown as { default?: ExcelModule }).default ?? mod) as ExcelModule;
}

export function sanitizeSheetName(raw: string): string {
  const cleaned = raw
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Datos';
  return cleaned.slice(0, 31).trim() || 'Datos';
}

function sanitizeFileSegment(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
}

export function buildExportFilename(
  lang: Language,
  reportKey: keyof (typeof translations)['es']['excel']['fileNames'],
  gestion: string,
  extraSegment?: string
): string {
  const t = translations[lang];
  const base = t.excel.fileNames[reportKey];
  const periodLabel = isAllGestiones(gestion)
    ? lang === 'de'
      ? 'Alle_Geschaeftsjahre'
      : 'Todas_las_gestiones'
    : formatGestionLabel(gestion) || gestion || 'Periodo';
  const parts = ['CONTA_KLASSEN', base];
  if (extraSegment) {
    const cleanExtra = sanitizeFileSegment(extraSegment);
    if (cleanExtra) parts.push(cleanExtra.slice(0, 40));
  }
  const cleanPeriod = sanitizeFileSegment(periodLabel);
  if (cleanPeriod) parts.push(cleanPeriod);
  return `${parts.join('_')}.xlsx`;
}

export function toExcelDate(value: unknown): Date | string | null {
  if (value === null || value === undefined || value === '') return null;
  const iso = parseIsoDateSafe(value);
  if (!iso) {
    const str = String(value).trim();
    return str || null;
  }
  const [yStr, mStr, dStr] = iso.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) {
    return iso;
  }
  return new Date(Date.UTC(y, m - 1, d));
}

function toNumOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function formatSyncTimestamp(iso: string | null | undefined, lang: Language): string {
  const t = translations[lang];
  if (!iso) return t.sync.never;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return String(iso);
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const yyyy = dt.getFullYear();
  const hh = String(dt.getHours()).padStart(2, '0');
  const min = String(dt.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

function formatGestionDisplay(gestion: string, lang: Language): string {
  const t = translations[lang];
  if (!gestion || isAllGestiones(gestion)) return t.header.todasGestiones;
  return formatGestionLabel(gestion) || gestion;
}

function resolveAccountCleanLabel(
  accOrKey: AccountItem | string | undefined,
  accountsByKey: Map<string, AccountItem>,
  lang: Language
): string {
  if (!accOrKey) return '—';
  if (typeof accOrKey === 'object') {
    const name = getAccountDisplayName(accOrKey, lang);
    return stripAccountCodePrefix(name, accOrKey.codigo, accOrKey.id) || name;
  }
  const found = accountsByKey.get(accOrKey);
  if (found) {
    const name = getAccountDisplayName(found, lang);
    return stripAccountCodePrefix(name, found.codigo, found.id) || name;
  }
  return stripAccountCodePrefix(accOrKey) || accOrKey;
}

function resolveCleanNodeLabel(node: HierarchyNode, lang: Language): string {
  const raw =
    lang === 'de'
      ? (node.nombreDe && node.nombreDe.trim()) ||
        (node.nombreEs && node.nombreEs.trim()) ||
        node.nombre
      : (node.nombreEs && node.nombreEs.trim()) ||
        node.nombre ||
        (node.nombreDe && node.nombreDe.trim()) ||
        '';
  return stripAccountCodePrefix(raw, node.codigo) || raw;
}

function buildAccountsLookup(accounts: AccountItem[]): Map<string, AccountItem> {
  const map = new Map<string, AccountItem>();
  for (const a of accounts) {
    if (a.id) map.set(a.id, a);
    if (a.codigo) map.set(a.codigo, a);
  }
  return map;
}

function thinBorder(color = BORDER_LIGHT): Partial<ExcelJS.Borders> {
  return {
    top: { style: 'thin', color: { argb: color } },
    left: { style: 'thin', color: { argb: color } },
    bottom: { style: 'thin', color: { argb: color } },
    right: { style: 'thin', color: { argb: color } },
  };
}

function applyMoneyStyle(
  cell: ExcelJS.Cell,
  value: number | null | undefined,
  options?: {
    bold?: boolean;
    fillColor?: string;
    textColor?: string;
    numFmt?: string;
    borderTop?: 'thin' | 'medium' | 'double';
    borderBottom?: 'thin' | 'medium' | 'double';
    borderColor?: string;
  }
): void {
  const num = toNumOrNull(value);
  cell.value = num;
  cell.numFmt = options?.numFmt || MONEY_FMT;
  cell.alignment = { horizontal: 'right', vertical: 'middle' };

  const isNegative = num !== null && num < -0.0005;
  cell.font = {
    name: 'Calibri',
    size: 10,
    bold: Boolean(options?.bold),
    color: {
      argb: isNegative ? RED_TEXT : options?.textColor || SLATE_TEXT,
    },
  };

  if (options?.fillColor) {
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: options.fillColor },
    };
  } else {
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: WHITE },
    };
  }

  cell.border = {
    top: {
      style: options?.borderTop || 'thin',
      color: { argb: options?.borderColor || BORDER_LIGHT },
    },
    bottom: {
      style: options?.borderBottom || 'thin',
      color: { argb: options?.borderColor || BORDER_LIGHT },
    },
    left: { style: 'thin', color: { argb: BORDER_LIGHT } },
    right: { style: 'thin', color: { argb: BORDER_LIGHT } },
  };
}

function applyTextStyle(
  cell: ExcelJS.Cell,
  value: string | Date | null | undefined,
  options?: {
    bold?: boolean;
    italic?: boolean;
    fillColor?: string;
    textColor?: string;
    align?: 'left' | 'center' | 'right';
    indent?: number;
    wrapText?: boolean;
    isDate?: boolean;
    borderTop?: 'thin' | 'medium' | 'double';
    borderBottom?: 'thin' | 'medium' | 'double';
    borderColor?: string;
  }
): void {
  if (options?.isDate && value instanceof Date) {
    cell.value = value;
    cell.numFmt = DATE_FMT;
  } else {
    cell.value = value ?? '';
  }

  cell.alignment = {
    horizontal: options?.align || (options?.isDate ? 'center' : 'left'),
    vertical: 'middle',
    wrapText: Boolean(options?.wrapText),
    ...(options?.indent ? { indent: options.indent } : {}),
  };

  cell.font = {
    name: 'Calibri',
    size: 10,
    bold: Boolean(options?.bold),
    italic: Boolean(options?.italic),
    color: { argb: options?.textColor || SLATE_TEXT },
  };

  cell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: options?.fillColor || WHITE },
  };

  cell.border = {
    top: {
      style: options?.borderTop || 'thin',
      color: { argb: options?.borderColor || BORDER_LIGHT },
    },
    bottom: {
      style: options?.borderBottom || 'thin',
      color: { argb: options?.borderColor || BORDER_LIGHT },
    },
    left: { style: 'thin', color: { argb: BORDER_LIGHT } },
    right: { style: 'thin', color: { argb: BORDER_LIGHT } },
  };
}

function setupSheetHeader(
  ws: ExcelJS.Worksheet,
  title: string,
  metaPairs: Array<[string, string]>,
  columnCount: number
): number {
  ws.views = [{ showGridLines: true }];

  const r1 = ws.getRow(1);
  r1.getCell(1).value = `CONTA KLASSEN · ${title}`;
  r1.getCell(1).font = {
    name: 'Calibri',
    size: 13,
    bold: true,
    color: { argb: EMERALD_DARK },
  };
  r1.height = 24;
  if (columnCount > 1) {
    ws.mergeCells(1, 1, 1, columnCount);
  }

  let rowIdx = 2;
  for (let i = 0; i < metaPairs.length; i += 2) {
    const left = metaPairs[i];
    const right = metaPairs[i + 1];
    const row = ws.getRow(rowIdx);
    const labelStr = right
      ? `${left[0]}: ${left[1]}    |    ${right[0]}: ${right[1]}`
      : `${left[0]}: ${left[1]}`;
    row.getCell(1).value = labelStr;
    row.getCell(1).font = {
      name: 'Calibri',
      size: 9.5,
      color: { argb: SLATE_MUTED },
    };
    row.height = 17;
    if (columnCount > 1) {
      ws.mergeCells(rowIdx, 1, rowIdx, columnCount);
    }
    rowIdx += 1;
  }

  // Blank spacer row before table
  ws.getRow(rowIdx).height = 8;
  return rowIdx + 1;
}

function styleTableHeaderRow(
  row: ExcelJS.Row,
  headers: string[],
  alignments: Array<'left' | 'right' | 'center'>
): void {
  row.height = 22;
  headers.forEach((h, i) => {
    const cell = row.getCell(i + 1);
    cell.value = h;
    cell.font = {
      name: 'Calibri',
      size: 10,
      bold: true,
      color: { argb: WHITE },
    };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: EMERALD_DARK },
    };
    cell.alignment = {
      horizontal: alignments[i] || 'left',
      vertical: 'middle',
      wrapText: true,
    };
    cell.border = thinBorder(EMERALD_DARK);
  });
}

function applyAutoColumnWidths(
  ws: ExcelJS.Worksheet,
  specs: Array<{ min: number; max: number; fixed?: number }>,
  startRow = 1
): void {
  specs.forEach((spec, idx) => {
    const col = ws.getColumn(idx + 1);
    if (spec.fixed) {
      col.width = spec.fixed;
      return;
    }
    let maxLen = spec.min;
    const totalRows = ws.rowCount;
    const step = totalRows > 600 ? Math.ceil(totalRows / 400) : 1;
    for (let r = startRow; r <= totalRows; r += step) {
      const val = ws.getRow(r).getCell(idx + 1).value;
      if (val === null || val === undefined) continue;
      let len = 0;
      if (val instanceof Date) {
        len = 12;
      } else if (typeof val === 'number') {
        len = Math.abs(val).toFixed(2).length + 4;
      } else {
        len = String(val).length + 2;
      }
      if (len > maxLen) maxLen = len;
    }
    col.width = Math.min(spec.max, Math.max(spec.min, maxLen + 2));
  });
}

function createWorkbookBase(ExcelLib: ExcelModule, lang: Language): ExcelJS.Workbook {
  const wb = new ExcelLib.Workbook();
  wb.creator = 'CONTA KLASSEN';
  wb.lastModifiedBy = 'CONTA KLASSEN';
  wb.created = new Date();
  wb.modified = new Date();
  wb.properties.date1904 = false;
  void lang;
  return wb;
}

// ============================================================================
// 1. LIBRO DIARIO SHEET & WORKBOOK (§2)
// ============================================================================

export interface LibroDiarioSheetInput {
  rows: JournalRow[];
  accounts: AccountItem[];
  gestion: string;
  tcVigente: number | null;
  lastSyncAt: string | null;
  filtersSummary?: string;
}

export function populateLibroDiarioSheet(
  wb: ExcelJS.Workbook,
  input: LibroDiarioSheetInput,
  lang: Language
): ExcelJS.Worksheet {
  const t = translations[lang];
  const ws = wb.addWorksheet(sanitizeSheetName(t.excel.sheets.diario));
  const accountsByKey = buildAccountsLookup(input.accounts);

  const meta: Array<[string, string]> = [
    [t.excel.periodo, formatGestionDisplay(input.gestion, lang)],
    [t.excel.tcValoracion, input.tcVigente ? String(input.tcVigente) : t.common.noData],
    [t.excel.ultimaSync, formatSyncTimestamp(input.lastSyncAt, lang)],
    [t.excel.totalRegistros, String(input.rows.length)],
  ];
  if (input.filtersSummary) {
    meta.push([t.diario.filtrar, input.filtersSummary]);
  }

  const headerRowIdx = setupSheetHeader(ws, t.diario.title, meta, 11);

  const headers = [
    t.diario.cols.fecha,
    t.diario.cols.detalle,
    t.diario.cols.glosa1,
    t.diario.cols.glosa2,
    t.diario.cols.debeBs,
    t.diario.cols.haberBs,
    t.diario.cols.debeUsd,
    t.diario.cols.haberUsd,
    t.diario.cols.tc,
    t.diario.cols.debeHoyBs,
    t.diario.cols.haberHoyBs,
  ];
  const aligns: Array<'left' | 'right' | 'center'> = [
    'center',
    'left',
    'left',
    'left',
    'right',
    'right',
    'right',
    'right',
    'right',
    'right',
    'right',
  ];

  styleTableHeaderRow(ws.getRow(headerRowIdx), headers, aligns);
  ws.views = [{ showGridLines: true, state: 'frozen', ySplit: headerRowIdx }];

  const getCleanRowAccount = (row: JournalRow): string => {
    const cid = typeof row.cuentaId === 'string' ? row.cuentaId : '';
    const acc =
      (cid ? accountsByKey.get(cid) : undefined) ||
      (row.cuentaCodigo ? accountsByKey.get(row.cuentaCodigo) : undefined);
    if (acc) {
      return stripAccountCodePrefix(getAccountDisplayName(acc, lang), acc.codigo, acc.id) || getAccountDisplayName(acc, lang);
    }
    const raw = (row.cuentaNombre || row.detalle || '').trim();
    return stripAccountCodePrefix(raw, row.cuentaCodigo) || raw || t.common.noData;
  };

  let totDebeBs = 0;
  let totHaberBs = 0;
  let totDebeUsd = 0;
  let totHaberUsd = 0;
  let totDebeHoyBs = 0;
  let totHaberHoyBs = 0;

  let curRowIdx = headerRowIdx + 1;
  if (input.rows.length === 0) {
    const r = ws.getRow(curRowIdx);
    applyTextStyle(r.getCell(1), t.excel.sinMovimientos, { italic: true, textColor: SLATE_MUTED });
    ws.mergeCells(curRowIdx, 1, curRowIdx, 11);
  } else {
    for (const item of input.rows) {
      const r = ws.getRow(curRowIdx);
      const dt = toExcelDate(item.fecha);
      applyTextStyle(r.getCell(1), dt, { isDate: dt instanceof Date, align: 'center' });
      applyTextStyle(r.getCell(2), getCleanRowAccount(item), { wrapText: true });
      applyTextStyle(r.getCell(3), item.glosa1 || '', { wrapText: true });
      applyTextStyle(r.getCell(4), item.glosa2 || '', { wrapText: true, textColor: SLATE_MUTED });

      applyMoneyStyle(r.getCell(5), item.debeBs);
      applyMoneyStyle(r.getCell(6), item.haberBs);
      applyMoneyStyle(r.getCell(7), item.debeUsd);
      applyMoneyStyle(r.getCell(8), item.haberUsd);
      applyMoneyStyle(r.getCell(9), item.tc, { numFmt: RATE_FMT, textColor: SLATE_MUTED });
      applyMoneyStyle(r.getCell(10), item.debeHoyBs);
      applyMoneyStyle(r.getCell(11), item.haberHoyBs);

      totDebeBs += toNumOrNull(item.debeBs) ?? 0;
      totHaberBs += toNumOrNull(item.haberBs) ?? 0;
      totDebeUsd += toNumOrNull(item.debeUsd) ?? 0;
      totHaberUsd += toNumOrNull(item.haberUsd) ?? 0;
      totDebeHoyBs += toNumOrNull(item.debeHoyBs) ?? 0;
      totHaberHoyBs += toNumOrNull(item.haberHoyBs) ?? 0;

      curRowIdx += 1;
    }

    ws.autoFilter = {
      from: { row: headerRowIdx, column: 1 },
      to: { row: curRowIdx - 1, column: 11 },
    };

    const totRow = ws.getRow(curRowIdx);
    totRow.height = 21;
    applyTextStyle(totRow.getCell(1), t.diario.totales, {
      bold: true,
      fillColor: EMERALD_SOFT,
      textColor: EMERALD_DARK,
      borderTop: 'medium',
      borderBottom: 'double',
      borderColor: BORDER_ACCENT,
    });
    for (let c = 2; c <= 4; c++) {
      applyTextStyle(totRow.getCell(c), '', {
        bold: true,
        fillColor: EMERALD_SOFT,
        borderTop: 'medium',
        borderBottom: 'double',
        borderColor: BORDER_ACCENT,
      });
    }
    const sumCols: Array<[number, number | null]> = [
      [5, Math.round(totDebeBs * 100) / 100],
      [6, Math.round(totHaberBs * 100) / 100],
      [7, Math.round(totDebeUsd * 100) / 100],
      [8, Math.round(totHaberUsd * 100) / 100],
      [9, null],
      [10, Math.round(totDebeHoyBs * 100) / 100],
      [11, Math.round(totHaberHoyBs * 100) / 100],
    ];
    for (const [colIdx, val] of sumCols) {
      applyMoneyStyle(totRow.getCell(colIdx), val, {
        bold: true,
        fillColor: EMERALD_SOFT,
        textColor: EMERALD_DARK,
        borderTop: 'medium',
        borderBottom: 'double',
        borderColor: BORDER_ACCENT,
      });
    }
  }

  applyAutoColumnWidths(
    ws,
    [
      { min: 12, max: 14, fixed: 13 },
      { min: 22, max: 36 },
      { min: 22, max: 38 },
      { min: 18, max: 32 },
      { min: 13, max: 18 },
      { min: 13, max: 18 },
      { min: 13, max: 18 },
      { min: 13, max: 18 },
      { min: 9, max: 12 },
      { min: 14, max: 18 },
      { min: 14, max: 18 },
    ],
    headerRowIdx
  );

  return ws;
}

export async function buildLibroDiarioWorkbook(
  input: LibroDiarioSheetInput,
  lang: Language
): Promise<ExcelJS.Workbook> {
  const ExcelLib = await loadExcelJS();
  const wb = createWorkbookBase(ExcelLib, lang);
  populateLibroDiarioSheet(wb, input, lang);
  return wb;
}

// ============================================================================
// 2. LIBRO MAYOR SHEET & WORKBOOK (§3 & §10)
// ============================================================================

export interface LibroMayorSheetInput {
  ledger: LedgerData;
  accounts: AccountItem[];
  gestion: string;
  tcVigente: number | null;
  lastSyncAt: string | null;
  filtersSummary?: string;
}

function writeLedgerBlock(
  ws: ExcelJS.Worksheet,
  startRowIdx: number,
  accountLabel: string,
  monedaLabel: string,
  ledger: LedgerData,
  tcVigente: number | null,
  lang: Language,
  includeSummaryBanner: boolean
): number {
  const t = translations[lang];
  let rIdx = startRowIdx;

  if (includeSummaryBanner) {
    const banner = ws.getRow(rIdx);
    banner.height = 22;
    applyTextStyle(banner.getCell(1), `${accountLabel} (${monedaLabel})`, {
      bold: true,
      fillColor: EMERALD_SOFT,
      textColor: EMERALD_DARK,
      borderTop: 'medium',
      borderBottom: 'thin',
      borderColor: BORDER_ACCENT,
    });
    for (let c = 2; c <= 11; c++) {
      applyTextStyle(banner.getCell(c), '', {
        fillColor: EMERALD_SOFT,
        borderTop: 'medium',
        borderBottom: 'thin',
        borderColor: BORDER_ACCENT,
      });
    }
    ws.mergeCells(rIdx, 1, rIdx, 11);
    rIdx += 1;
  }

  // Table header
  const headers = [
    t.mayor.cols.fecha,
    t.mayor.cols.glosa1,
    t.mayor.cols.glosa2,
    t.mayor.cols.debeUsd,
    t.mayor.cols.haberUsd,
    t.mayor.cols.tc,
    t.mayor.cols.debeBs,
    t.mayor.cols.haberBs,
    t.mayor.cols.saldoUsd,
    t.mayor.cols.saldoBs,
    t.mayor.cols.saldoHoyBs,
  ];
  const aligns: Array<'left' | 'right' | 'center'> = [
    'center',
    'left',
    'left',
    'right',
    'right',
    'right',
    'right',
    'right',
    'right',
    'right',
    'right',
  ];
  styleTableHeaderRow(ws.getRow(rIdx), headers, aligns);
  const tableHeaderRow = rIdx;
  rIdx += 1;

  const isUsdAutoFx =
    typeof ledger.cuenta === 'object' &&
    Boolean(ledger.cuenta.moneda?.toUpperCase() === 'USD' && ledger.cuenta.actualizaTc && tcVigente);
  const saldoIniHoyBs =
    isUsdAutoFx && tcVigente && Math.abs(ledger.saldoInicialUsd ?? 0) >= 0.005
      ? Math.round((ledger.saldoInicialUsd ?? 0) * tcVigente * 100) / 100
      : ledger.saldoInicialBs ?? 0;

  // Opening balance row
  const openRow = ws.getRow(rIdx);
  applyTextStyle(openRow.getCell(1), '', { fillColor: SLATE_SUBTOTAL });
  applyTextStyle(openRow.getCell(2), t.mayor.saldoInicial, {
    bold: true,
    fillColor: SLATE_SUBTOTAL,
  });
  applyTextStyle(openRow.getCell(3), '', { fillColor: SLATE_SUBTOTAL });
  for (let c = 4; c <= 8; c++) {
    applyMoneyStyle(openRow.getCell(c), null, { fillColor: SLATE_SUBTOTAL });
  }
  applyMoneyStyle(openRow.getCell(9), ledger.saldoInicialUsd ?? 0, {
    bold: true,
    fillColor: SLATE_SUBTOTAL,
    textColor: EMERALD_DARK,
  });
  applyMoneyStyle(openRow.getCell(10), ledger.saldoInicialBs ?? 0, {
    bold: true,
    fillColor: SLATE_SUBTOTAL,
  });
  applyMoneyStyle(openRow.getCell(11), saldoIniHoyBs, {
    bold: true,
    fillColor: SLATE_SUBTOTAL,
  });
  rIdx += 1;

  const movs = ledger.movimientos || [];
  let sumDebeUsd = 0;
  let sumHaberUsd = 0;
  let sumDebeBs = 0;
  let sumHaberBs = 0;

  for (const m of movs) {
    const r = ws.getRow(rIdx);
    const dt = toExcelDate(m.fecha);
    applyTextStyle(r.getCell(1), dt, { isDate: dt instanceof Date, align: 'center' });
    applyTextStyle(r.getCell(2), m.glosa1 || '', { wrapText: true });
    applyTextStyle(r.getCell(3), m.glosa2 || '', { wrapText: true, textColor: SLATE_MUTED });

    applyMoneyStyle(r.getCell(4), m.debeUsd);
    applyMoneyStyle(r.getCell(5), m.haberUsd);
    applyMoneyStyle(r.getCell(6), m.tc, { numFmt: RATE_FMT, textColor: SLATE_MUTED });
    applyMoneyStyle(r.getCell(7), m.debeBs);
    applyMoneyStyle(r.getCell(8), m.haberBs);
    applyMoneyStyle(r.getCell(9), m.saldoUsd, { textColor: EMERALD_DARK });
    applyMoneyStyle(r.getCell(10), m.saldoBs);
    applyMoneyStyle(r.getCell(11), m.saldoHoyBs, { bold: true });

    sumDebeUsd += toNumOrNull(m.debeUsd) ?? 0;
    sumHaberUsd += toNumOrNull(m.haberUsd) ?? 0;
    sumDebeBs += toNumOrNull(m.debeBs) ?? 0;
    sumHaberBs += toNumOrNull(m.haberBs) ?? 0;
    rIdx += 1;
  }

  // Movement Totals row
  const totRow = ws.getRow(rIdx);
  applyTextStyle(totRow.getCell(1), '', {
    fillColor: SLATE_SUBHEADER,
    borderTop: 'medium',
    borderColor: BORDER_MID,
  });
  applyTextStyle(totRow.getCell(2), t.diario.totales, {
    bold: true,
    fillColor: SLATE_SUBHEADER,
    borderTop: 'medium',
    borderColor: BORDER_MID,
  });
  applyTextStyle(totRow.getCell(3), '', {
    fillColor: SLATE_SUBHEADER,
    borderTop: 'medium',
    borderColor: BORDER_MID,
  });
  applyMoneyStyle(totRow.getCell(4), Math.round(sumDebeUsd * 100) / 100, {
    bold: true,
    fillColor: SLATE_SUBHEADER,
    borderTop: 'medium',
    borderColor: BORDER_MID,
  });
  applyMoneyStyle(totRow.getCell(5), Math.round(sumHaberUsd * 100) / 100, {
    bold: true,
    fillColor: SLATE_SUBHEADER,
    borderTop: 'medium',
    borderColor: BORDER_MID,
  });
  applyMoneyStyle(totRow.getCell(6), null, {
    fillColor: SLATE_SUBHEADER,
    borderTop: 'medium',
    borderColor: BORDER_MID,
  });
  applyMoneyStyle(totRow.getCell(7), Math.round(sumDebeBs * 100) / 100, {
    bold: true,
    fillColor: SLATE_SUBHEADER,
    borderTop: 'medium',
    borderColor: BORDER_MID,
  });
  applyMoneyStyle(totRow.getCell(8), Math.round(sumHaberBs * 100) / 100, {
    bold: true,
    fillColor: SLATE_SUBHEADER,
    borderTop: 'medium',
    borderColor: BORDER_MID,
  });
  for (let c = 9; c <= 11; c++) {
    applyMoneyStyle(totRow.getCell(c), null, {
      fillColor: SLATE_SUBHEADER,
      borderTop: 'medium',
      borderColor: BORDER_MID,
    });
  }
  rIdx += 1;

  // Closing Balance row
  const closeRow = ws.getRow(rIdx);
  closeRow.height = 20;
  applyTextStyle(closeRow.getCell(1), '', {
    fillColor: EMERALD_SOFT,
    borderBottom: 'double',
    borderColor: BORDER_ACCENT,
  });
  applyTextStyle(closeRow.getCell(2), t.mayor.saldoFinal, {
    bold: true,
    fillColor: EMERALD_SOFT,
    textColor: EMERALD_DARK,
    borderBottom: 'double',
    borderColor: BORDER_ACCENT,
  });
  applyTextStyle(
    closeRow.getCell(3),
    ledger.diferenciaCambioBs && Math.abs(ledger.diferenciaCambioBs) >= 0.005
      ? `${t.mayor.diferenciaCambio}: ${ledger.diferenciaCambioBs.toFixed(2)} Bs`
      : '',
    {
      italic: true,
      fillColor: EMERALD_SOFT,
      textColor: SLATE_MUTED,
      borderBottom: 'double',
      borderColor: BORDER_ACCENT,
    }
  );
  for (let c = 4; c <= 8; c++) {
    applyMoneyStyle(closeRow.getCell(c), null, {
      fillColor: EMERALD_SOFT,
      borderBottom: 'double',
      borderColor: BORDER_ACCENT,
    });
  }
  applyMoneyStyle(closeRow.getCell(9), ledger.saldoFinalUsd ?? 0, {
    bold: true,
    fillColor: EMERALD_SOFT,
    textColor: EMERALD_DARK,
    borderBottom: 'double',
    borderColor: BORDER_ACCENT,
  });
  applyMoneyStyle(closeRow.getCell(10), ledger.saldoHistoricoBs ?? ledger.saldoFinalBs ?? 0, {
    bold: true,
    fillColor: EMERALD_SOFT,
    textColor: EMERALD_DARK,
    borderBottom: 'double',
    borderColor: BORDER_ACCENT,
  });
  applyMoneyStyle(closeRow.getCell(11), ledger.saldoFinalBs ?? 0, {
    bold: true,
    fillColor: EMERALD_SOFT,
    textColor: EMERALD_DARK,
    borderBottom: 'double',
    borderColor: BORDER_ACCENT,
  });
  rIdx += 1;

  if (!includeSummaryBanner && movs.length > 0) {
    ws.autoFilter = {
      from: { row: tableHeaderRow, column: 1 },
      to: { row: tableHeaderRow + movs.length + 1, column: 11 },
    };
  }

  return rIdx;
}

export function populateLibroMayorSheet(
  wb: ExcelJS.Workbook,
  input: LibroMayorSheetInput,
  lang: Language
): ExcelJS.Worksheet {
  const t = translations[lang];
  const ws = wb.addWorksheet(sanitizeSheetName(t.excel.sheets.mayor));
  const accountsByKey = buildAccountsLookup(input.accounts);
  const accountLabel = resolveAccountCleanLabel(input.ledger.cuenta, accountsByKey, lang);
  const moneda =
    typeof input.ledger.cuenta === 'object' ? input.ledger.cuenta.moneda || 'Bs' : 'Bs';

  const effectiveTc = input.ledger.tcUtilizado ?? input.tcVigente;

  const meta: Array<[string, string]> = [
    [t.excel.cuenta, accountLabel],
    [t.excel.moneda, moneda],
    [t.excel.periodo, formatGestionDisplay(input.gestion, lang)],
    [t.excel.tcValoracion, effectiveTc ? String(effectiveTc) : t.common.noData],
    [t.excel.ultimaSync, formatSyncTimestamp(input.lastSyncAt, lang)],
    [t.excel.totalRegistros, String(input.ledger.movimientos?.length ?? 0)],
  ];
  if (input.filtersSummary) {
    meta.push([t.diario.filtrar, input.filtersSummary]);
  }

  const startRow = setupSheetHeader(
    ws,
    `${t.mayor.title} — ${accountLabel}`,
    meta,
    11
  );

  // Summary metrics bar
  const mHdr = ws.getRow(startRow);
  applyTextStyle(mHdr.getCell(1), t.mayor.saldoInicial, { bold: true, fillColor: SLATE_SUBHEADER });
  applyMoneyStyle(mHdr.getCell(2), input.ledger.saldoInicialBs ?? 0, { bold: true, fillColor: SLATE_SUBHEADER });
  applyMoneyStyle(mHdr.getCell(3), input.ledger.saldoInicialUsd ?? 0, { fillColor: SLATE_SUBHEADER, textColor: EMERALD_DARK });

  applyTextStyle(mHdr.getCell(4), t.mayor.saldoFinal, { bold: true, fillColor: SLATE_SUBHEADER });
  applyMoneyStyle(mHdr.getCell(5), input.ledger.saldoFinalBs ?? 0, { bold: true, fillColor: SLATE_SUBHEADER });
  applyMoneyStyle(mHdr.getCell(6), input.ledger.saldoFinalUsd ?? 0, { fillColor: SLATE_SUBHEADER, textColor: EMERALD_DARK });

  applyTextStyle(mHdr.getCell(7), t.mayor.saldoHistorico, { bold: true, fillColor: SLATE_SUBHEADER });
  applyMoneyStyle(mHdr.getCell(8), input.ledger.saldoHistoricoBs ?? 0, { bold: true, fillColor: SLATE_SUBHEADER });

  applyTextStyle(mHdr.getCell(9), t.mayor.diferenciaCambio, { bold: true, fillColor: SLATE_SUBHEADER });
  applyMoneyStyle(mHdr.getCell(10), input.ledger.diferenciaCambioBs ?? 0, { bold: true, fillColor: SLATE_SUBHEADER });
  applyTextStyle(mHdr.getCell(11), 'Bs', { fillColor: SLATE_SUBHEADER, textColor: SLATE_MUTED });

  ws.getRow(startRow + 1).height = 8;
  const tableHeaderRow = startRow + 2;

  writeLedgerBlock(
    ws,
    tableHeaderRow,
    accountLabel,
    moneda,
    input.ledger,
    effectiveTc,
    lang,
    false
  );

  ws.views = [{ showGridLines: true, state: 'frozen', ySplit: tableHeaderRow }];

  applyAutoColumnWidths(
    ws,
    [
      { min: 13, max: 15, fixed: 13 },
      { min: 26, max: 40 },
      { min: 20, max: 32 },
      { min: 13, max: 17 },
      { min: 13, max: 17 },
      { min: 9, max: 12 },
      { min: 13, max: 17 },
      { min: 13, max: 17 },
      { min: 13, max: 17 },
      { min: 14, max: 18 },
      { min: 14, max: 18 },
    ],
    tableHeaderRow
  );

  return ws;
}

export function populateMultiLibroMayorSheet(
  wb: ExcelJS.Workbook,
  items: MultiAccountLedgerItem[],
  gestion: string,
  tcVigente: number | null,
  lastSyncAt: string | null,
  lang: Language
): ExcelJS.Worksheet {
  const t = translations[lang];
  const ws = wb.addWorksheet(sanitizeSheetName(t.excel.sheets.mayor));
  let curRow = setupSheetHeader(
    ws,
    t.mayor.title,
    [
      [t.excel.periodo, formatGestionDisplay(gestion, lang)],
      [t.excel.tcValoracion, tcVigente ? String(tcVigente) : t.common.noData],
      [t.excel.ultimaSync, formatSyncTimestamp(lastSyncAt, lang)],
      [t.excel.cuentasConMovimientos, String(items.length)],
    ],
    11
  );

  if (items.length === 0) {
    const r = ws.getRow(curRow);
    applyTextStyle(r.getCell(1), t.excel.sinMovimientos, { italic: true, textColor: SLATE_MUTED });
    ws.mergeCells(curRow, 1, curRow, 11);
  } else {
    for (const item of items) {
      const label =
        stripAccountCodePrefix(
          getAccountDisplayName(item.account, lang),
          item.account.codigo,
          item.account.id
        ) || getAccountDisplayName(item.account, lang);
      const moneda = item.account.moneda || 'Bs';
      curRow = writeLedgerBlock(
        ws,
        curRow,
        label,
        moneda,
        item.ledger,
        tcVigente,
        lang,
        true
      );
      ws.getRow(curRow).height = 10;
      curRow += 1;
    }
  }

  applyAutoColumnWidths(
    ws,
    [
      { min: 13, max: 15, fixed: 13 },
      { min: 26, max: 40 },
      { min: 20, max: 32 },
      { min: 13, max: 17 },
      { min: 13, max: 17 },
      { min: 9, max: 12 },
      { min: 13, max: 17 },
      { min: 13, max: 17 },
      { min: 13, max: 17 },
      { min: 14, max: 18 },
      { min: 14, max: 18 },
    ],
    1
  );

  return ws;
}

export async function buildLibroMayorWorkbook(
  input: LibroMayorSheetInput,
  lang: Language
): Promise<ExcelJS.Workbook> {
  const ExcelLib = await loadExcelJS();
  const wb = createWorkbookBase(ExcelLib, lang);
  populateLibroMayorSheet(wb, input, lang);
  return wb;
}

// ============================================================================
// 3. ESTADO DE RESULTADOS SHEET & WORKBOOK (§4)
// ============================================================================

export interface EstadoResultadosSheetInput {
  data: IncomeStatementData;
  gestion: string;
  tcVigente: number | null;
  lastSyncAt: string | null;
}

function writeHierarchyTreeRows(
  ws: ExcelJS.Worksheet,
  nodes: HierarchyNode[],
  startRow: number,
  lang: Language,
  depth = 0,
  boldOriginalCurrency = false
): number {
  let rowIdx = startRow;
  for (const node of nodes) {
    const hasChildren = Boolean(node.hijos && node.hijos.length > 0);
    const isGroup = hasChildren || node.esCuentaImputable === false;
    const isImputable = !hasChildren && !node.esTotal && node.esCuentaImputable !== false;
    const label = resolveCleanNodeLabel(node, lang);
    const monedaUpper = String(node.moneda ?? (node.monedaOriginal as string | undefined) ?? '')
      .trim()
      .toUpperCase();
    const isOrigUsd =
      boldOriginalCurrency &&
      isImputable &&
      (monedaUpper === 'USD' || monedaUpper === 'US$' || monedaUpper === 'DOLARES' || monedaUpper === 'DÓLARES');
    const isOrigBs =
      boldOriginalCurrency &&
      isImputable &&
      (monedaUpper === 'BS' || monedaUpper === 'BOB');

    const r = ws.getRow(rowIdx);
    const fill = isGroup ? SLATE_SUBTOTAL : WHITE;
    applyTextStyle(r.getCell(1), label, {
      bold: isGroup,
      indent: depth + 1,
      fillColor: fill,
      wrapText: true,
    });
    applyMoneyStyle(r.getCell(2), node.montoBs ?? 0, {
      bold: isGroup || isOrigBs,
      fillColor: isOrigBs ? EMERALD_SOFT : fill,
      textColor: isOrigBs ? EMERALD_DARK : SLATE_TEXT,
    });
    applyMoneyStyle(r.getCell(3), node.montoUsd ?? 0, {
      bold: isGroup || isOrigUsd,
      fillColor: isOrigUsd ? EMERALD_SOFT : fill,
      textColor: isOrigUsd ? EMERALD_DARK : isGroup ? SLATE_TEXT : SLATE_MUTED,
    });

    rowIdx += 1;
    if (hasChildren && node.hijos) {
      rowIdx = writeHierarchyTreeRows(
        ws,
        node.hijos,
        rowIdx,
        lang,
        depth + 1,
        boldOriginalCurrency
      );
    }
  }
  return rowIdx;
}

export function populateEstadoResultadosSheet(
  wb: ExcelJS.Workbook,
  input: EstadoResultadosSheetInput,
  lang: Language
): ExcelJS.Worksheet {
  const t = translations[lang];
  const ws = wb.addWorksheet(sanitizeSheetName(t.excel.sheets.resultados));

  const effectiveTc = input.data.tcUtilizado ?? input.tcVigente;

  const headerRowIdx = setupSheetHeader(
    ws,
    t.resultados.title,
    [
      [t.excel.periodo, formatGestionDisplay(input.gestion, lang)],
      [t.excel.tcValoracion, effectiveTc ? String(effectiveTc) : t.common.noData],
      [t.excel.ultimaSync, formatSyncTimestamp(input.lastSyncAt, lang)],
    ],
    3
  );

  styleTableHeaderRow(
    ws.getRow(headerRowIdx),
    [t.resultados.cuenta, t.resultados.montoBs, t.resultados.montoUsd],
    ['left', 'right', 'right']
  );
  ws.views = [{ showGridLines: true, state: 'frozen', ySplit: headerRowIdx }];

  const ingresos = unwrapCategoryContainer(input.data.ingresos || [], [
    'ingreso',
    'ingresos',
    'ertrag',
    'ertrage',
  ]);
  const gastos = unwrapCategoryContainer(input.data.gastos || [], [
    'gasto',
    'gastos',
    'egreso',
    'egresos',
    'aufwand',
    'aufwendungen',
  ]);

  let rIdx = headerRowIdx + 1;

  // Ingresos Section Banner
  const ingBanner = ws.getRow(rIdx);
  applyTextStyle(ingBanner.getCell(1), t.resultados.ingresos, {
    bold: true,
    fillColor: EMERALD_SOFT,
    textColor: EMERALD_DARK,
  });
  applyTextStyle(ingBanner.getCell(2), '', { fillColor: EMERALD_SOFT });
  applyTextStyle(ingBanner.getCell(3), '', { fillColor: EMERALD_SOFT });
  rIdx += 1;

  rIdx = writeHierarchyTreeRows(ws, ingresos, rIdx, lang, 0, false);

  const totIngRow = ws.getRow(rIdx);
  applyTextStyle(totIngRow.getCell(1), t.resultados.totalIngresos, {
    bold: true,
    fillColor: SLATE_SUBHEADER,
    borderTop: 'medium',
    borderColor: BORDER_MID,
  });
  applyMoneyStyle(totIngRow.getCell(2), input.data.totalIngresosBs ?? 0, {
    bold: true,
    fillColor: SLATE_SUBHEADER,
    borderTop: 'medium',
    borderColor: BORDER_MID,
  });
  applyMoneyStyle(totIngRow.getCell(3), input.data.totalIngresosUsd ?? 0, {
    bold: true,
    fillColor: SLATE_SUBHEADER,
    borderTop: 'medium',
    borderColor: BORDER_MID,
  });
  rIdx += 1;

  // Gastos Section Banner
  const gasBanner = ws.getRow(rIdx);
  applyTextStyle(gasBanner.getCell(1), t.resultados.gastos, {
    bold: true,
    fillColor: SLATE_SUBHEADER,
  });
  applyTextStyle(gasBanner.getCell(2), '', { fillColor: SLATE_SUBHEADER });
  applyTextStyle(gasBanner.getCell(3), '', { fillColor: SLATE_SUBHEADER });
  rIdx += 1;

  rIdx = writeHierarchyTreeRows(ws, gastos, rIdx, lang, 0, false);

  const totGasRow = ws.getRow(rIdx);
  applyTextStyle(totGasRow.getCell(1), t.resultados.totalGastos, {
    bold: true,
    fillColor: SLATE_SUBHEADER,
    borderTop: 'medium',
    borderColor: BORDER_MID,
  });
  applyMoneyStyle(totGasRow.getCell(2), input.data.totalGastosBs ?? 0, {
    bold: true,
    fillColor: SLATE_SUBHEADER,
    borderTop: 'medium',
    borderColor: BORDER_MID,
  });
  applyMoneyStyle(totGasRow.getCell(3), input.data.totalGastosUsd ?? 0, {
    bold: true,
    fillColor: SLATE_SUBHEADER,
    borderTop: 'medium',
    borderColor: BORDER_MID,
  });
  rIdx += 1;

  // Resultado Final
  const resultLabel = isAllGestiones(input.gestion)
    ? t.resultados.resultadoAcumulado
    : t.resultados.resultadoFinal;
  const resRow = ws.getRow(rIdx);
  resRow.height = 22;
  applyTextStyle(resRow.getCell(1), resultLabel, {
    bold: true,
    fillColor: EMERALD_SOFT,
    textColor: EMERALD_DARK,
    borderTop: 'medium',
    borderBottom: 'double',
    borderColor: BORDER_ACCENT,
  });
  applyMoneyStyle(resRow.getCell(2), input.data.resultadoBs ?? 0, {
    bold: true,
    fillColor: EMERALD_SOFT,
    textColor: EMERALD_DARK,
    borderTop: 'medium',
    borderBottom: 'double',
    borderColor: BORDER_ACCENT,
  });
  applyMoneyStyle(resRow.getCell(3), input.data.resultadoUsd ?? 0, {
    bold: true,
    fillColor: EMERALD_SOFT,
    textColor: EMERALD_DARK,
    borderTop: 'medium',
    borderBottom: 'double',
    borderColor: BORDER_ACCENT,
  });
  rIdx += 1;

  // Separated Historical Rounding Regularization
  const hasReg =
    (input.data.regularizacionHistoricaBs !== undefined &&
      input.data.regularizacionHistoricaBs !== null &&
      Math.abs(input.data.regularizacionHistoricaBs) >= 0.005) ||
    (input.data.regularizacionHistoricaDebeBs !== undefined &&
      input.data.regularizacionHistoricaDebeBs !== null &&
      Math.abs(input.data.regularizacionHistoricaDebeBs) >= 0.005);

  if (hasReg) {
    ws.getRow(rIdx).height = 8;
    rIdx += 1;
    const regRow = ws.getRow(rIdx);
    applyTextStyle(
      regRow.getCell(1),
      `${t.resultados.regularizacionHistorica} (${t.resultados.regularizacionHistoricaHint})`,
      {
        italic: true,
        fillColor: SLATE_SUBTOTAL,
        textColor: SLATE_MUTED,
        wrapText: true,
      }
    );
    applyMoneyStyle(regRow.getCell(2), input.data.regularizacionHistoricaBs ?? 0, {
      fillColor: SLATE_SUBTOTAL,
      textColor: SLATE_MUTED,
    });
    applyMoneyStyle(regRow.getCell(3), input.data.regularizacionHistoricaUsd ?? 0, {
      fillColor: SLATE_SUBTOTAL,
      textColor: SLATE_MUTED,
    });
  }

  applyAutoColumnWidths(
    ws,
    [
      { min: 42, max: 62 },
      { min: 16, max: 22 },
      { min: 16, max: 22 },
    ],
    headerRowIdx
  );

  return ws;
}

export async function buildEstadoResultadosWorkbook(
  input: EstadoResultadosSheetInput,
  lang: Language
): Promise<ExcelJS.Workbook> {
  const ExcelLib = await loadExcelJS();
  const wb = createWorkbookBase(ExcelLib, lang);
  populateEstadoResultadosSheet(wb, input, lang);
  return wb;
}

// ============================================================================
// 4. BALANCE GENERAL SHEET & WORKBOOK (§5)
// ============================================================================

export interface BalanceGeneralSheetInput {
  data: BalanceSheetData;
  gestion: string;
  tcVigente: number | null;
  lastSyncAt: string | null;
}

export function populateBalanceGeneralSheet(
  wb: ExcelJS.Workbook,
  input: BalanceGeneralSheetInput,
  lang: Language
): ExcelJS.Worksheet {
  const t = translations[lang];
  const ws = wb.addWorksheet(sanitizeSheetName(t.excel.sheets.balance));
  const valuationTc = input.data.tcUtilizado ?? input.tcVigente ?? null;

  const headerRowIdx = setupSheetHeader(
    ws,
    t.balance.title,
    [
      [t.excel.periodo, formatGestionDisplay(input.gestion, lang)],
      [t.balance.tcUtilizado, valuationTc ? String(valuationTc) : t.common.noData],
      [t.excel.ultimaSync, formatSyncTimestamp(input.lastSyncAt, lang)],
      [t.balance.monedaOrigen, t.excel.si],
    ],
    3
  );

  styleTableHeaderRow(
    ws.getRow(headerRowIdx),
    [t.balance.cuenta, t.resultados.montoBs, t.resultados.montoUsd],
    ['left', 'right', 'right']
  );
  ws.views = [{ showGridLines: true, state: 'frozen', ySplit: headerRowIdx }];

  const ac = unwrapCategoryContainer(input.data.activosCorrientes || [], [
    'activo',
    'activos',
    'aktiva',
    'activo corriente',
    'activos corrientes',
    'umlaufvermogen',
  ]);
  const anc = unwrapCategoryContainer(input.data.activosNoCorrientes || [], [
    'activo',
    'activos',
    'aktiva',
    'activo no corriente',
    'activos no corrientes',
    'anlagevermogen',
  ]);
  const pc = unwrapCategoryContainer(input.data.pasivosCorrientes || [], [
    'pasivo',
    'pasivos',
    'passiva',
    'fremdkapital',
    'pasivo corriente',
    'pasivos corrientes',
    'kurzfristige verbindlichkeiten',
  ]);
  const pnc = unwrapCategoryContainer(input.data.pasivosNoCorrientes || [], [
    'pasivo',
    'pasivos',
    'passiva',
    'fremdkapital',
    'pasivo no corriente',
    'pasivos no corrientes',
    'langfristige verbindlichkeiten',
  ]);
  const pat = unwrapCategoryContainer(input.data.patrimonio || [], [
    'patrimonio',
    'patrimonio neto',
    'eigenkapital',
  ]);

  let rIdx = headerRowIdx + 1;

  const writeSectionTitle = (label: string, fillColor: string, textColor: string) => {
    const r = ws.getRow(rIdx);
    applyTextStyle(r.getCell(1), label, { bold: true, fillColor, textColor });
    applyTextStyle(r.getCell(2), '', { fillColor });
    applyTextStyle(r.getCell(3), '', { fillColor });
    rIdx += 1;
  };

  const writeTotalRow = (
    label: string,
    bsVal: number | null | undefined,
    usdVal: number | null | undefined,
    strong = false
  ) => {
    const r = ws.getRow(rIdx);
    r.height = strong ? 22 : 19;
    const fill = strong ? EMERALD_SOFT : SLATE_SUBHEADER;
    const color = strong ? EMERALD_DARK : SLATE_TEXT;
    const borderColor = strong ? BORDER_ACCENT : BORDER_MID;
    applyTextStyle(r.getCell(1), label, {
      bold: true,
      fillColor: fill,
      textColor: color,
      borderTop: 'medium',
      borderBottom: strong ? 'double' : 'thin',
      borderColor,
    });
    applyMoneyStyle(r.getCell(2), bsVal ?? 0, {
      bold: true,
      fillColor: fill,
      textColor: color,
      borderTop: 'medium',
      borderBottom: strong ? 'double' : 'thin',
      borderColor,
    });
    applyMoneyStyle(r.getCell(3), usdVal ?? 0, {
      bold: true,
      fillColor: fill,
      textColor: color,
      borderTop: 'medium',
      borderBottom: strong ? 'double' : 'thin',
      borderColor,
    });
    rIdx += 1;
  };

  // ACTIVOS
  writeSectionTitle(t.balance.activos, EMERALD_SOFT, EMERALD_DARK);
  writeSectionTitle(t.balance.activosCorrientes, SLATE_SUBHEADER, SLATE_TEXT);
  rIdx = writeHierarchyTreeRows(ws, ac, rIdx, lang, 0, true);
  writeSectionTitle(t.balance.activosNoCorrientes, SLATE_SUBHEADER, SLATE_TEXT);
  rIdx = writeHierarchyTreeRows(ws, anc, rIdx, lang, 0, true);
  writeTotalRow(t.balance.totalActivos, input.data.totalActivosBs, input.data.totalActivosUsd);

  // PASIVOS
  writeSectionTitle(t.balance.pasivos, SLATE_SUBHEADER, SLATE_TEXT);
  writeSectionTitle(t.balance.pasivosCorrientes, SLATE_SUBTOTAL, SLATE_TEXT);
  rIdx = writeHierarchyTreeRows(ws, pc, rIdx, lang, 0, true);
  writeSectionTitle(t.balance.pasivosNoCorrientes, SLATE_SUBTOTAL, SLATE_TEXT);
  rIdx = writeHierarchyTreeRows(ws, pnc, rIdx, lang, 0, true);
  writeTotalRow(t.balance.totalPasivos, input.data.totalPasivosBs, input.data.totalPasivosUsd);

  // PATRIMONIO
  writeSectionTitle(t.balance.patrimonioSection, EMERALD_SOFT, EMERALD_DARK);
  rIdx = writeHierarchyTreeRows(ws, pat, rIdx, lang, 0, true);

  if (input.data.resultadosPorGestion && input.data.resultadosPorGestion.length > 0) {
    writeSectionTitle(t.balance.resultadosPorGestion, SLATE_SUBTOTAL, SLATE_TEXT);
    for (const resItem of input.data.resultadosPorGestion) {
      const r = ws.getRow(rIdx);
      applyTextStyle(
        r.getCell(1),
        formatGestionLabel(resItem.gestion) || resItem.gestion,
        { indent: 2 }
      );
      // Resultados por gestión original currency is Bs -> bold Bs cell
      applyMoneyStyle(r.getCell(2), resItem.montoBs ?? 0, {
        bold: true,
        fillColor: EMERALD_SOFT,
        textColor: EMERALD_DARK,
      });
      applyMoneyStyle(r.getCell(3), resItem.montoUsd ?? 0, {
        textColor: SLATE_MUTED,
      });
      rIdx += 1;
    }
  }

  writeTotalRow(
    t.balance.totalPatrimonio,
    input.data.totalPatrimonioBs,
    input.data.totalPatrimonioUsd
  );

  const totalPasPatBs =
    input.data.totalPasivosPatrimonioBs ??
    Math.round(((input.data.totalPasivosBs ?? 0) + (input.data.totalPatrimonioBs ?? 0)) * 100) / 100;
  const totalPasPatUsd =
    input.data.totalPasivosPatrimonioUsd ??
    Math.round(((input.data.totalPasivosUsd ?? 0) + (input.data.totalPatrimonioUsd ?? 0)) * 100) / 100;
  writeTotalRow(t.balance.totalPasivosPatrimonio, totalPasPatBs, totalPasPatUsd, true);

  // Visual separation before independent Diferencia de cuadre
  ws.getRow(rIdx).height = 10;
  rIdx += 1;

  const diffBs =
    input.data.diferenciaCuadreBs ??
    Math.round(((input.data.totalActivosBs ?? 0) - totalPasPatBs) * 100) / 100;
  const diffUsd =
    input.data.diferenciaCuadreUsd ??
    Math.round(((input.data.totalActivosUsd ?? 0) - totalPasPatUsd) * 100) / 100;

  const diffRow = ws.getRow(rIdx);
  applyTextStyle(diffRow.getCell(1), t.balance.diferenciaCuadre, {
    bold: true,
    fillColor: SLATE_SUBTOTAL,
    borderTop: 'thin',
    borderBottom: 'thin',
    borderColor: BORDER_MID,
  });
  applyMoneyStyle(diffRow.getCell(2), diffBs, {
    bold: true,
    fillColor: SLATE_SUBTOTAL,
    borderTop: 'thin',
    borderBottom: 'thin',
    borderColor: BORDER_MID,
  });
  applyMoneyStyle(diffRow.getCell(3), diffUsd, {
    bold: true,
    fillColor: SLATE_SUBTOTAL,
    borderTop: 'thin',
    borderBottom: 'thin',
    borderColor: BORDER_MID,
  });

  applyAutoColumnWidths(
    ws,
    [
      { min: 42, max: 60 },
      { min: 16, max: 22 },
      { min: 16, max: 22 },
    ],
    headerRowIdx
  );

  return ws;
}

export async function buildBalanceGeneralWorkbook(
  input: BalanceGeneralSheetInput,
  lang: Language
): Promise<ExcelJS.Workbook> {
  const ExcelLib = await loadExcelJS();
  const wb = createWorkbookBase(ExcelLib, lang);
  populateBalanceGeneralSheet(wb, input, lang);
  return wb;
}

// ============================================================================
// 5. BALANCE DE COMPROBACIÓN SHEET & WORKBOOK (§6)
// ============================================================================

export interface BalanceComprobacionSheetInput {
  data: TrialBalanceData;
  gestion: string;
  tcVigente: number | null;
  lastSyncAt: string | null;
}

export function populateBalanceComprobacionSheet(
  wb: ExcelJS.Workbook,
  input: BalanceComprobacionSheetInput,
  lang: Language
): ExcelJS.Worksheet {
  const t = translations[lang];
  const ws = wb.addWorksheet(sanitizeSheetName(t.excel.sheets.comprobacion));

  const headerRowIdx = setupSheetHeader(
    ws,
    t.reportes.comprobacion,
    [
      [t.excel.periodo, formatGestionDisplay(input.gestion, lang)],
      [t.excel.tcValoracion, input.tcVigente ? String(input.tcVigente) : t.common.noData],
      [t.excel.ultimaSync, formatSyncTimestamp(input.lastSyncAt, lang)],
      [t.excel.totalRegistros, String(input.data.filas.length)],
    ],
    5
  );

  styleTableHeaderRow(
    ws.getRow(headerRowIdx),
    [
      t.resultados.cuenta,
      t.reportes.debeBs,
      t.reportes.haberBs,
      t.reportes.deudorBs,
      t.reportes.acreedorBs,
    ],
    ['left', 'right', 'right', 'right', 'right']
  );
  ws.views = [{ showGridLines: true, state: 'frozen', ySplit: headerRowIdx }];

  const getCleanTrialName = (row: TrialBalanceRow): string => {
    const raw =
      lang === 'de'
        ? (row.nombreDe && row.nombreDe.trim()) ||
          (row.nombreEs && row.nombreEs.trim()) ||
          row.nombre
        : (row.nombreEs && row.nombreEs.trim()) ||
          row.nombre ||
          (row.nombreDe && row.nombreDe.trim()) ||
          '';
    return stripAccountCodePrefix(raw, row.codigo, row.cuentaId) || raw;
  };

  let rIdx = headerRowIdx + 1;
  if (input.data.filas.length === 0) {
    const r = ws.getRow(rIdx);
    applyTextStyle(r.getCell(1), t.excel.sinMovimientos, { italic: true, textColor: SLATE_MUTED });
    ws.mergeCells(rIdx, 1, rIdx, 5);
  } else {
    for (const row of input.data.filas) {
      const r = ws.getRow(rIdx);
      applyTextStyle(r.getCell(1), getCleanTrialName(row), { wrapText: true });
      applyMoneyStyle(r.getCell(2), row.debeBs);
      applyMoneyStyle(r.getCell(3), row.haberBs);
      applyMoneyStyle(r.getCell(4), row.saldoDeudorBs);
      applyMoneyStyle(r.getCell(5), row.saldoAcreedorBs);
      rIdx += 1;
    }

    ws.autoFilter = {
      from: { row: headerRowIdx, column: 1 },
      to: { row: rIdx - 1, column: 5 },
    };

    const totRow = ws.getRow(rIdx);
    totRow.height = 21;
    applyTextStyle(totRow.getCell(1), t.diario.totales, {
      bold: true,
      fillColor: EMERALD_SOFT,
      textColor: EMERALD_DARK,
      borderTop: 'medium',
      borderBottom: 'double',
      borderColor: BORDER_ACCENT,
    });
    applyMoneyStyle(totRow.getCell(2), input.data.totalDebeBs, {
      bold: true,
      fillColor: EMERALD_SOFT,
      textColor: EMERALD_DARK,
      borderTop: 'medium',
      borderBottom: 'double',
      borderColor: BORDER_ACCENT,
    });
    applyMoneyStyle(totRow.getCell(3), input.data.totalHaberBs, {
      bold: true,
      fillColor: EMERALD_SOFT,
      textColor: EMERALD_DARK,
      borderTop: 'medium',
      borderBottom: 'double',
      borderColor: BORDER_ACCENT,
    });
    applyMoneyStyle(totRow.getCell(4), input.data.totalSaldoDeudorBs, {
      bold: true,
      fillColor: EMERALD_SOFT,
      textColor: EMERALD_DARK,
      borderTop: 'medium',
      borderBottom: 'double',
      borderColor: BORDER_ACCENT,
    });
    applyMoneyStyle(totRow.getCell(5), input.data.totalSaldoAcreedorBs, {
      bold: true,
      fillColor: EMERALD_SOFT,
      textColor: EMERALD_DARK,
      borderTop: 'medium',
      borderBottom: 'double',
      borderColor: BORDER_ACCENT,
    });
    rIdx += 1;

    // Difference row
    const diffDebeHaber =
      Math.round((input.data.totalDebeBs - input.data.totalHaberBs) * 100) / 100;
    const diffDeudorAcreedor =
      Math.round((input.data.totalSaldoDeudorBs - input.data.totalSaldoAcreedorBs) * 100) / 100;
    const diffRow = ws.getRow(rIdx);
    applyTextStyle(diffRow.getCell(1), t.excel.diferencia, {
      bold: true,
      fillColor: SLATE_SUBTOTAL,
    });
    applyMoneyStyle(diffRow.getCell(2), diffDebeHaber, {
      bold: true,
      fillColor: SLATE_SUBTOTAL,
    });
    applyMoneyStyle(diffRow.getCell(3), null, { fillColor: SLATE_SUBTOTAL });
    applyMoneyStyle(diffRow.getCell(4), diffDeudorAcreedor, {
      bold: true,
      fillColor: SLATE_SUBTOTAL,
    });
    applyMoneyStyle(diffRow.getCell(5), null, { fillColor: SLATE_SUBTOTAL });
  }

  applyAutoColumnWidths(
    ws,
    [
      { min: 36, max: 54 },
      { min: 16, max: 22 },
      { min: 16, max: 22 },
      { min: 16, max: 22 },
      { min: 16, max: 22 },
    ],
    headerRowIdx
  );

  return ws;
}

export async function buildBalanceComprobacionWorkbook(
  input: BalanceComprobacionSheetInput,
  lang: Language
): Promise<ExcelJS.Workbook> {
  const ExcelLib = await loadExcelJS();
  const wb = createWorkbookBase(ExcelLib, lang);
  populateBalanceComprobacionSheet(wb, input, lang);
  return wb;
}

// ============================================================================
// 6. RESULTADOS MENSUALES SHEET & WORKBOOK (§7 & §10)
// ============================================================================

export interface ResultadosMensualesSheetInput {
  data: MonthlyResultsData;
  rows?: MonthlyResultRow[];
  gestiones?: GestionItem[];
  gestion: string;
  tcVigente: number | null;
  lastSyncAt: string | null;
}

export function populateResultadosMensualesSheet(
  wb: ExcelJS.Workbook,
  input: ResultadosMensualesSheetInput,
  lang: Language
): ExcelJS.Worksheet {
  const t = translations[lang];
  const ws = wb.addWorksheet(sanitizeSheetName(t.excel.sheets.mensuales));

  const rows =
    input.rows ||
    expandMonthlyResultsRows(input.data, input.gestion, input.gestiones || []);
  const allMode = isAllGestiones(input.gestion);

  const headerRowIdx = setupSheetHeader(
    ws,
    t.reportes.mensuales,
    [
      [t.excel.periodo, formatGestionDisplay(input.gestion, lang)],
      [t.excel.tcValoracion, input.tcVigente ? String(input.tcVigente) : t.common.noData],
      [t.excel.ultimaSync, formatSyncTimestamp(input.lastSyncAt, lang)],
      [t.excel.totalRegistros, String(rows.length)],
    ],
    7
  );

  styleTableHeaderRow(
    ws.getRow(headerRowIdx),
    [
      t.reportes.mes,
      `${t.inicio.ingresos} Bs`,
      `${t.inicio.gastos} Bs`,
      `${t.inicio.resultado} Bs`,
      `${t.inicio.ingresos} USD`,
      `${t.inicio.gastos} USD`,
      `${t.inicio.resultado} USD`,
    ],
    ['center', 'right', 'right', 'right', 'right', 'right', 'right']
  );
  ws.views = [{ showGridLines: true, state: 'frozen', ySplit: headerRowIdx }];

  let rIdx = headerRowIdx + 1;

  if (rows.length === 0) {
    const r = ws.getRow(rIdx);
    applyTextStyle(r.getCell(1), t.excel.sinMovimientos, { italic: true, textColor: SLATE_MUTED });
    ws.mergeCells(rIdx, 1, rIdx, 7);
  } else {
    const distinctYears = new Set(
      rows.map((r) => r.mes.slice(0, 4)).filter((y) => /^\d{4}$/.test(y))
    );
    const showAnnualSubtotals = allMode && distinctYears.size > 1;

    let currentYear = '';
    let yrIngBs = 0;
    let yrGasBs = 0;
    let yrResBs = 0;
    let yrIngUsd = 0;
    let yrGasUsd = 0;
    let yrResUsd = 0;

    const flushYearSubtotal = () => {
      if (!showAnnualSubtotals || !currentYear) return;
      const subRow = ws.getRow(rIdx);
      applyTextStyle(subRow.getCell(1), `${t.excel.subtotalAnual} ${currentYear}`, {
        bold: true,
        align: 'center',
        fillColor: SLATE_SUBHEADER,
        borderTop: 'thin',
        borderBottom: 'medium',
        borderColor: BORDER_MID,
      });
      applyMoneyStyle(subRow.getCell(2), Math.round(yrIngBs * 100) / 100, {
        bold: true,
        fillColor: SLATE_SUBHEADER,
        borderBottom: 'medium',
        borderColor: BORDER_MID,
      });
      applyMoneyStyle(subRow.getCell(3), Math.round(yrGasBs * 100) / 100, {
        bold: true,
        fillColor: SLATE_SUBHEADER,
        borderBottom: 'medium',
        borderColor: BORDER_MID,
      });
      applyMoneyStyle(subRow.getCell(4), Math.round(yrResBs * 100) / 100, {
        bold: true,
        fillColor: SLATE_SUBHEADER,
        borderBottom: 'medium',
        borderColor: BORDER_MID,
      });
      applyMoneyStyle(subRow.getCell(5), Math.round(yrIngUsd * 100) / 100, {
        bold: true,
        fillColor: SLATE_SUBHEADER,
        borderBottom: 'medium',
        borderColor: BORDER_MID,
      });
      applyMoneyStyle(subRow.getCell(6), Math.round(yrGasUsd * 100) / 100, {
        bold: true,
        fillColor: SLATE_SUBHEADER,
        borderBottom: 'medium',
        borderColor: BORDER_MID,
      });
      applyMoneyStyle(subRow.getCell(7), Math.round(yrResUsd * 100) / 100, {
        bold: true,
        fillColor: SLATE_SUBHEADER,
        borderBottom: 'medium',
        borderColor: BORDER_MID,
      });
      rIdx += 1;
      yrIngBs = 0;
      yrGasBs = 0;
      yrResBs = 0;
      yrIngUsd = 0;
      yrGasUsd = 0;
      yrResUsd = 0;
    };

    for (const row of rows) {
      const rowYr = row.mes.slice(0, 4);
      if (showAnnualSubtotals && currentYear && rowYr !== currentYear) {
        flushYearSubtotal();
      }
      currentYear = rowYr;

      const r = ws.getRow(rIdx);
      applyTextStyle(r.getCell(1), row.mes, { align: 'center' });
      applyMoneyStyle(r.getCell(2), row.ingresosBs);
      applyMoneyStyle(r.getCell(3), row.gastosBs);
      applyMoneyStyle(r.getCell(4), row.resultadoBs, { bold: true });
      applyMoneyStyle(r.getCell(5), row.ingresosUsd, { textColor: SLATE_MUTED });
      applyMoneyStyle(r.getCell(6), row.gastosUsd, { textColor: SLATE_MUTED });
      applyMoneyStyle(r.getCell(7), row.resultadoUsd, { textColor: EMERALD_DARK });

      yrIngBs += row.ingresosBs;
      yrGasBs += row.gastosBs;
      yrResBs += row.resultadoBs;
      yrIngUsd += row.ingresosUsd;
      yrGasUsd += row.gastosUsd;
      yrResUsd += row.resultadoUsd;
      rIdx += 1;
    }

    if (showAnnualSubtotals && currentYear) {
      flushYearSubtotal();
    }

    const totRow = ws.getRow(rIdx);
    totRow.height = 21;
    applyTextStyle(totRow.getCell(1), t.diario.totales, {
      bold: true,
      align: 'center',
      fillColor: EMERALD_SOFT,
      textColor: EMERALD_DARK,
      borderTop: 'medium',
      borderBottom: 'double',
      borderColor: BORDER_ACCENT,
    });
    const totVals = [
      input.data.totalIngresosBs,
      input.data.totalGastosBs,
      input.data.totalResultadoBs,
      input.data.totalIngresosUsd,
      input.data.totalGastosUsd,
      input.data.totalResultadoUsd,
    ];
    totVals.forEach((v, i) => {
      applyMoneyStyle(totRow.getCell(i + 2), v, {
        bold: true,
        fillColor: EMERALD_SOFT,
        textColor: EMERALD_DARK,
        borderTop: 'medium',
        borderBottom: 'double',
        borderColor: BORDER_ACCENT,
      });
    });
    rIdx += 1;

    if (
      input.data.regularizacionHistoricaBs !== undefined &&
      input.data.regularizacionHistoricaBs !== null &&
      Math.abs(input.data.regularizacionHistoricaBs) >= 0.005
    ) {
      rIdx += 1;
      const regRow = ws.getRow(rIdx);
      applyTextStyle(regRow.getCell(1), t.excel.regularizacionImportacion, {
        italic: true,
        fillColor: SLATE_SUBTOTAL,
        textColor: SLATE_MUTED,
        wrapText: true,
      });
      applyTextStyle(regRow.getCell(2), '', { fillColor: SLATE_SUBTOTAL });
      applyTextStyle(regRow.getCell(3), '', { fillColor: SLATE_SUBTOTAL });
      applyMoneyStyle(regRow.getCell(4), input.data.regularizacionHistoricaBs, {
        fillColor: SLATE_SUBTOTAL,
        textColor: SLATE_MUTED,
      });
      applyTextStyle(regRow.getCell(5), '', { fillColor: SLATE_SUBTOTAL });
      applyTextStyle(regRow.getCell(6), '', { fillColor: SLATE_SUBTOTAL });
      applyMoneyStyle(regRow.getCell(7), input.data.regularizacionHistoricaUsd ?? 0, {
        fillColor: SLATE_SUBTOTAL,
        textColor: SLATE_MUTED,
      });
    }
  }

  applyAutoColumnWidths(
    ws,
    [
      { min: 14, max: 20 },
      { min: 15, max: 20 },
      { min: 15, max: 20 },
      { min: 15, max: 20 },
      { min: 15, max: 20 },
      { min: 15, max: 20 },
      { min: 15, max: 20 },
    ],
    headerRowIdx
  );

  return ws;
}

export async function buildResultadosMensualesWorkbook(
  input: ResultadosMensualesSheetInput,
  lang: Language
): Promise<ExcelJS.Workbook> {
  const ExcelLib = await loadExcelJS();
  const wb = createWorkbookBase(ExcelLib, lang);
  populateResultadosMensualesSheet(wb, input, lang);
  return wb;
}

// ============================================================================
// 7. 10% A IGLESIA SHEET & WORKBOOK (§8)
// ============================================================================

export interface IglesiaSheetInput {
  moduleData: ChurchViewData;
  gestion: string;
  tcVigente: number | null;
  lastSyncAt: string | null;
  recordsOverride?: ChurchViewData['records'];
}

function getObligationPeriodLabel(o: ChurchObligationItem, lang: Language): string {
  const key = String(o.gestionId || o.id || '').toUpperCase();
  if (key === 'IGLESIA_HISTORICA' || (o.anio === null && o.esHistorica)) {
    return (
      o.nombre ||
      o.concepto ||
      (lang === 'de' ? 'Historische Konsolidierung (bis 2025)' : 'Consolidado histórico (hasta 2025)')
    );
  }
  return o.nombre || formatGestionLabel(o.gestion || o.gestionId) || o.periodo || o.id;
}

export function populateIglesiaSheet(
  wb: ExcelJS.Workbook,
  input: IglesiaSheetInput,
  lang: Language
): ExcelJS.Worksheet {
  const t = translations[lang];
  const ws = wb.addWorksheet(sanitizeSheetName(t.excel.sheets.iglesia));
  const data = input.moduleData;
  const records = input.recordsOverride ?? data.records;

  const summaryTarget = data.effectiveSummaryGestion || input.gestion;
  let rIdx = setupSheetHeader(
    ws,
    t.iglesia.title,
    [
      [t.excel.periodo, formatGestionDisplay(input.gestion, lang)],
      [t.iglesia.detalleGestion, formatGestionDisplay(summaryTarget, lang) || t.common.noData],
      [t.excel.tcValoracion, input.tcVigente ? String(input.tcVigente) : t.common.noData],
      [t.excel.ultimaSync, formatSyncTimestamp(input.lastSyncAt, lang)],
    ],
    7
  );

  // 1. Consolidated Pending KPIs
  const kpiHeader = ws.getRow(rIdx);
  applyTextStyle(kpiHeader.getCell(1), t.excel.concepto, { bold: true, fillColor: EMERALD_DARK, textColor: WHITE });
  applyTextStyle(kpiHeader.getCell(2), 'Bs', { bold: true, align: 'right', fillColor: EMERALD_DARK, textColor: WHITE });
  applyTextStyle(kpiHeader.getCell(3), 'USD', { bold: true, align: 'right', fillColor: EMERALD_DARK, textColor: WHITE });
  rIdx += 1;

  const kpiRows: Array<[string, number | null, number | null, boolean?]> = [
    [t.iglesia.saldoHistorico, data.saldoHistoricoBs, data.saldoHistoricoUsd],
    [
      `${t.iglesia.pendienteGestion}${data.activeGestionId ? ` (${formatGestionLabel(data.activeGestionId) || data.activeGestionId})` : ''}`,
      data.pendienteGestionBs,
      data.pendienteGestionUsd,
    ],
    [t.iglesia.totalPendiente, data.totalPendienteBs, data.totalPendienteUsd, true],
  ];

  for (const [label, bs, usd, highlight] of kpiRows) {
    const r = ws.getRow(rIdx);
    const fill = highlight ? EMERALD_SOFT : WHITE;
    applyTextStyle(r.getCell(1), label, { bold: Boolean(highlight), fillColor: fill });
    applyMoneyStyle(r.getCell(2), bs, { bold: Boolean(highlight), fillColor: fill });
    applyMoneyStyle(r.getCell(3), usd, {
      bold: Boolean(highlight),
      fillColor: fill,
      textColor: highlight ? EMERALD_DARK : SLATE_MUTED,
    });
    rIdx += 1;
  }

  // 2. Consulted Gestión Summary
  if (data.summary) {
    rIdx += 1;
    const s = data.summary;
    const sumBanner = ws.getRow(rIdx);
    applyTextStyle(
      sumBanner.getCell(1),
      `${t.iglesia.detalleGestion} (${formatGestionDisplay(summaryTarget, lang)})`,
      { bold: true, fillColor: SLATE_SUBHEADER }
    );
    applyTextStyle(sumBanner.getCell(2), 'Bs', { bold: true, align: 'right', fillColor: SLATE_SUBHEADER });
    applyTextStyle(sumBanner.getCell(3), 'USD', { bold: true, align: 'right', fillColor: SLATE_SUBHEADER });
    rIdx += 1;

    const sumItems: Array<[string, number | null | undefined, number | null | undefined, boolean?]> =
      data.isHistoricalGestion
        ? [
            [
              t.iglesia.calculadoHistorico,
              s.calculadoHistoricoBs ?? s.deboEntregarBs ?? s.diezmoCalculadoBs ?? s.baseCalculoBs,
              s.calculadoHistoricoUsd ?? s.deboEntregarUsd ?? s.diezmoCalculadoUsd ?? s.baseCalculoUsd,
            ],
            [t.iglesia.reconocidoHistorico, s.reconocidoHistoricoBs, s.reconocidoHistoricoUsd, true],
            [t.iglesia.diferenciaRedondeo, s.diferenciaRedondeoBs, s.diferenciaRedondeoUsd],
            [t.iglesia.pagadoEfectivo, s.pagadoEfectivoBs ?? s.entregadoBs ?? s.aportadoBs, s.pagadoEfectivoUsd ?? s.entregadoUsd ?? s.aportadoUsd],
            [t.iglesia.pendiente, s.pendienteBs ?? s.quedaPorEntregarBs, s.pendienteUsd ?? s.quedaPorEntregarUsd, true],
          ]
        : [
            [t.iglesia.ingresosSujetos, s.ingresosSujetosBs, s.ingresosSujetosUsd],
            [t.iglesia.descuentosBase, s.descuentosBaseBs, s.descuentosBaseUsd],
            [t.iglesia.baseCalculo, s.baseCalculoBs, s.baseCalculoUsd],
            [t.iglesia.deboEntregar, s.deboEntregarBs ?? s.diezmoCalculadoBs, s.deboEntregarUsd ?? s.diezmoCalculadoUsd, true],
            ...(Math.abs(s.ajusteGestionesAnterioresBs ?? 0) >= 0.005 ||
            Math.abs(s.ajusteGestionesAnterioresUsd ?? 0) >= 0.005
              ? [
                  [
                    t.iglesia.ajusteGestionesAnteriores,
                    s.ajusteGestionesAnterioresBs,
                    s.ajusteGestionesAnterioresUsd,
                  ] as [string, number | null | undefined, number | null | undefined],
                ]
              : []),
            [t.iglesia.entregado, s.entregadoBs ?? s.aportadoBs, s.entregadoUsd ?? s.aportadoUsd],
            [t.iglesia.transferidoPasivo, s.transferidoPasivoBs ?? data.transferredToLiabilityBs, s.transferidoPasivoUsd ?? data.transferredToLiabilityUsd],
            [t.iglesia.quedaPorEntregar, s.quedaPorEntregarBs ?? s.pendienteBs, s.quedaPorEntregarUsd ?? s.pendienteUsd, true],
            ...((s.saldoFavorBs ?? 0) >= 0.005 || (s.saldoFavorUsd ?? 0) >= 0.005
              ? [
                  [
                    t.iglesia.saldoFavor,
                    s.saldoFavorBs,
                    s.saldoFavorUsd,
                    true,
                  ] as [string, number | null | undefined, number | null | undefined, boolean],
                ]
              : []),
            [t.iglesia.pagosAnteriores, s.pagosAnterioresBs ?? data.priorPaymentsBs, s.pagosAnterioresUsd ?? data.priorPaymentsUsd],
          ];

    for (const [label, bs, usd, bold] of sumItems) {
      const r = ws.getRow(rIdx);
      const fill = bold ? SLATE_SUBTOTAL : WHITE;
      applyTextStyle(r.getCell(1), label, { bold: Boolean(bold), fillColor: fill });
      applyMoneyStyle(r.getCell(2), bs, { bold: Boolean(bold), fillColor: fill });
      applyMoneyStyle(r.getCell(3), usd, { bold: Boolean(bold), fillColor: fill, textColor: SLATE_MUTED });
      rIdx += 1;
    }
  }

  // 3. Prior Obligations (deduplicated IGLESIA_HISTORICA + post-cutoff obligations)
  rIdx += 1;
  const oblTitle = ws.getRow(rIdx);
  applyTextStyle(oblTitle.getCell(1), t.iglesia.obligacionesPendientes, {
    bold: true,
    fillColor: EMERALD_SOFT,
    textColor: EMERALD_DARK,
  });
  ws.mergeCells(rIdx, 1, rIdx, 7);
  rIdx += 1;

  styleTableHeaderRow(
    ws.getRow(rIdx),
    [
      t.iglesia.periodo,
      `${t.iglesia.calculadoCol} Bs`,
      `${t.iglesia.reconocidoCol} Bs`,
      `${t.iglesia.pagadoCol} Bs`,
      `${t.iglesia.pendiente} Bs`,
      `${t.iglesia.pendiente} USD`,
      t.iglesia.estado,
    ],
    ['left', 'right', 'right', 'right', 'right', 'right', 'left']
  );
  rIdx += 1;

  if (data.obligations.length === 0) {
    const r = ws.getRow(rIdx);
    applyTextStyle(r.getCell(1), t.common.noData, { italic: true, textColor: SLATE_MUTED });
    ws.mergeCells(rIdx, 1, rIdx, 7);
    rIdx += 1;
  } else {
    for (const obl of data.obligations) {
      const r = ws.getRow(rIdx);
      applyTextStyle(r.getCell(1), getObligationPeriodLabel(obl, lang), { wrapText: true });
      applyMoneyStyle(r.getCell(2), obl.calculadoBs);
      applyMoneyStyle(r.getCell(3), obl.reconocidoBs ?? obl.montoBs);
      applyMoneyStyle(r.getCell(4), obl.pagadoBs);
      applyMoneyStyle(r.getCell(5), obl.pendienteBs ?? obl.montoBs, { bold: true });
      applyMoneyStyle(r.getCell(6), obl.pendienteUsd ?? obl.montoUsd, { textColor: EMERALD_DARK });
      applyTextStyle(r.getCell(7), obl.estado || '');
      rIdx += 1;
    }
  }

  // 4. Records History
  rIdx += 1;
  const recTitle = ws.getRow(rIdx);
  applyTextStyle(recTitle.getCell(1), t.iglesia.historialTitle, {
    bold: true,
    fillColor: EMERALD_SOFT,
    textColor: EMERALD_DARK,
  });
  ws.mergeCells(rIdx, 1, rIdx, 6);
  rIdx += 1;

  styleTableHeaderRow(
    ws.getRow(rIdx),
    [
      t.iglesia.fecha,
      t.iglesia.categoria,
      t.excel.concepto,
      'Bs',
      'USD',
      t.iglesia.estado,
    ],
    ['center', 'left', 'left', 'right', 'right', 'left']
  );
  rIdx += 1;

  if (records.length === 0) {
    const r = ws.getRow(rIdx);
    applyTextStyle(r.getCell(1), t.excel.sinMovimientos, { italic: true, textColor: SLATE_MUTED });
    ws.mergeCells(rIdx, 1, rIdx, 6);
  } else {
    for (const rec of records) {
      const r = ws.getRow(rIdx);
      const dt = toExcelDate(rec.fecha);
      const catLabel = rec.categoria
        ? t.iglesia.categorias[rec.categoria] || rec.categoria
        : rec.tipo || '';
      applyTextStyle(r.getCell(1), dt, { isDate: dt instanceof Date, align: 'center' });
      applyTextStyle(r.getCell(2), catLabel);
      applyTextStyle(r.getCell(3), rec.glosa || rec.concepto || '', { wrapText: true });
      applyMoneyStyle(r.getCell(4), rec.montoBs ?? rec.baseBs);
      applyMoneyStyle(r.getCell(5), rec.montoUsd ?? rec.baseUsd, { textColor: SLATE_MUTED });
      applyTextStyle(r.getCell(6), rec.estado || '');
      rIdx += 1;
    }
  }

  applyAutoColumnWidths(
    ws,
    [
      { min: 28, max: 42 },
      { min: 16, max: 22 },
      { min: 22, max: 36 },
      { min: 14, max: 18 },
      { min: 14, max: 18 },
      { min: 14, max: 18 },
      { min: 14, max: 18 },
    ],
    1
  );

  return ws;
}

export async function buildIglesiaWorkbook(
  input: IglesiaSheetInput,
  lang: Language
): Promise<ExcelJS.Workbook> {
  const ExcelLib = await loadExcelJS();
  const wb = createWorkbookBase(ExcelLib, lang);
  populateIglesiaSheet(wb, input, lang);
  return wb;
}

// ============================================================================
// 8. CONCILIACIÓN BANCARIA SHEET & WORKBOOK (§9 & §10)
// ============================================================================

export interface ConciliacionSheetInput {
  conciliacion: ConciliacionItem;
  detalles: ConciliacionDetalleItem[];
  accounts: AccountItem[];
  saldoInicial: number;
  saldoLibros: number;
  saldoFinal: number;
  moneda: CurrencyCode;
  lastSyncAt: string | null;
}

function getCleanConcAccountName(
  c: ConciliacionItem,
  accountsByKey: Map<string, AccountItem>,
  lang: Language
): string {
  const acc =
    (c.cuentaId ? accountsByKey.get(c.cuentaId) : undefined) ||
    (c.cuentaCodigo ? accountsByKey.get(c.cuentaCodigo) : undefined);
  if (acc) {
    return stripAccountCodePrefix(getAccountDisplayName(acc, lang), acc.codigo, acc.id) || getAccountDisplayName(acc, lang);
  }
  return stripAccountCodePrefix(c.cuentaNombre || '', c.cuentaCodigo, c.cuentaId) || c.cuentaNombre || '—';
}

function formatPeriodText(c: ConciliacionItem, noData: string): string {
  const desde = c.fechaDesde ? formatDateDDMMYYYY(c.fechaDesde) : '';
  const hasta = c.fechaHasta || c.fechaCorte || c.fecha;
  const hastaStr = hasta ? formatDateDDMMYYYY(hasta) : '';
  if (desde && hastaStr) return `${desde} – ${hastaStr}`;
  return hastaStr || desde || noData;
}

function writeConciliacionDetailBlock(
  ws: ExcelJS.Worksheet,
  startRow: number,
  conciliacion: ConciliacionItem,
  detalles: ConciliacionDetalleItem[],
  accountsByKey: Map<string, AccountItem>,
  saldoInicial: number,
  saldoLibros: number,
  saldoFinal: number,
  moneda: CurrencyCode,
  lang: Language,
  enableAutoFilter: boolean
): { nextRow: number; headerRow: number } {
  const t = translations[lang];
  let rIdx = startRow;

  const accountLabel = getCleanConcAccountName(conciliacion, accountsByKey, lang);
  const periodLabel = formatPeriodText(conciliacion, t.common.noData);
  const closed = Boolean(
    conciliacion.cerrada || String(conciliacion.estado || '').toUpperCase() === 'CERRADA'
  );
  const estadoLabel = closed ? t.conciliacion.cerrada : t.conciliacion.abierta;
  const diferencia =
    conciliacion.diferencia !== null && conciliacion.diferencia !== undefined
      ? conciliacion.diferencia
      : conciliacion.saldoBanco !== null && conciliacion.saldoBanco !== undefined
        ? Math.round((conciliacion.saldoBanco - saldoLibros) * 100) / 100
        : null;

  // Header metadata block (2 columns wide pairs across 7 cols)
  const metaPairs: Array<[string, string | number | null, boolean?]> = [
    [t.conciliacion.cuenta, accountLabel],
    [t.conciliacion.periodo, periodLabel],
    [t.conciliacion.moneda, moneda],
    [t.conciliacion.estado, estadoLabel],
    [t.conciliacion.saldoInicial, saldoInicial, true],
    [t.conciliacion.saldoLibros, saldoLibros, true],
    [t.conciliacion.saldoBanco, conciliacion.saldoBanco ?? null, true],
    [t.conciliacion.diferencia, diferencia, true],
  ];

  for (let i = 0; i < metaPairs.length; i += 2) {
    const left = metaPairs[i];
    const right = metaPairs[i + 1];
    const r = ws.getRow(rIdx);
    applyTextStyle(r.getCell(1), left[0], { bold: true, fillColor: SLATE_SUBTOTAL });
    if (left[2]) {
      applyMoneyStyle(r.getCell(2), left[1] as number | null, { bold: true, fillColor: SLATE_SUBTOTAL });
    } else {
      applyTextStyle(r.getCell(2), String(left[1] ?? ''), { fillColor: SLATE_SUBTOTAL });
    }
    if (right) {
      applyTextStyle(r.getCell(3), right[0], { bold: true, fillColor: SLATE_SUBTOTAL });
      if (right[2]) {
        applyMoneyStyle(r.getCell(4), right[1] as number | null, { bold: true, fillColor: SLATE_SUBTOTAL });
      } else {
        applyTextStyle(r.getCell(4), String(right[1] ?? ''), { fillColor: SLATE_SUBTOTAL });
      }
    }
    rIdx += 1;
  }

  if (conciliacion.observacion) {
    const obsRow = ws.getRow(rIdx);
    applyTextStyle(obsRow.getCell(1), t.conciliacion.observacion, {
      bold: true,
      fillColor: SLATE_SUBTOTAL,
    });
    applyTextStyle(obsRow.getCell(2), conciliacion.observacion, {
      fillColor: SLATE_SUBTOTAL,
      wrapText: true,
    });
    ws.mergeCells(rIdx, 2, rIdx, 7);
    rIdx += 1;
  }

  ws.getRow(rIdx).height = 8;
  rIdx += 1;

  const headerRow = rIdx;
  styleTableHeaderRow(
    ws.getRow(headerRow),
    [
      t.conciliacion.fecha,
      t.conciliacion.glosa1,
      t.conciliacion.glosa2,
      `${t.conciliacion.debe} (${moneda})`,
      `${t.conciliacion.haber} (${moneda})`,
      `${t.conciliacion.saldoAcumulado} (${moneda})`,
      t.conciliacion.verificado,
    ],
    ['center', 'left', 'left', 'right', 'right', 'right', 'center']
  );
  rIdx += 1;

  // Saldo inicial row
  const openRow = ws.getRow(rIdx);
  const openDt = toExcelDate(conciliacion.fechaDesde);
  applyTextStyle(openRow.getCell(1), openDt, {
    isDate: openDt instanceof Date,
    align: 'center',
    fillColor: SLATE_SUBTOTAL,
  });
  applyTextStyle(openRow.getCell(2), t.conciliacion.saldoInicial, {
    bold: true,
    fillColor: SLATE_SUBTOTAL,
  });
  applyTextStyle(openRow.getCell(3), '', { fillColor: SLATE_SUBTOTAL });
  applyMoneyStyle(openRow.getCell(4), null, { fillColor: SLATE_SUBTOTAL });
  applyMoneyStyle(openRow.getCell(5), null, { fillColor: SLATE_SUBTOTAL });
  applyMoneyStyle(openRow.getCell(6), saldoInicial, {
    bold: true,
    fillColor: SLATE_SUBTOTAL,
  });
  applyTextStyle(openRow.getCell(7), '—', { align: 'center', fillColor: SLATE_SUBTOTAL });
  rIdx += 1;

  let sumDebe = 0;
  let sumHaber = 0;

  for (const d of detalles) {
    const r = ws.getRow(rIdx);
    const dt = toExcelDate(d.fecha);
    const verificado = Boolean(d.verificado);
    const fill = verificado ? EMERALD_SOFT : WHITE;
    applyTextStyle(r.getCell(1), dt, { isDate: dt instanceof Date, align: 'center', fillColor: fill });
    applyTextStyle(r.getCell(2), d.glosa1 || d.glosa || '', { wrapText: true, fillColor: fill });
    applyTextStyle(r.getCell(3), d.glosa2 || '', {
      wrapText: true,
      fillColor: fill,
      textColor: SLATE_MUTED,
    });
    applyMoneyStyle(r.getCell(4), d.debe, { fillColor: fill });
    applyMoneyStyle(r.getCell(5), d.haber, { fillColor: fill });
    applyMoneyStyle(r.getCell(6), d.saldoAcumulado, { bold: true, fillColor: fill });
    applyTextStyle(r.getCell(7), verificado ? t.excel.si : t.excel.no, {
      align: 'center',
      bold: verificado,
      textColor: verificado ? EMERALD_DARK : SLATE_MUTED,
      fillColor: fill,
    });

    sumDebe += toNumOrNull(d.debe) ?? 0;
    sumHaber += toNumOrNull(d.haber) ?? 0;
    rIdx += 1;
  }

  if (enableAutoFilter && detalles.length > 0) {
    ws.autoFilter = {
      from: { row: headerRow, column: 1 },
      to: { row: rIdx - 1, column: 7 },
    };
  }

  // Closing summary row
  const totRow = ws.getRow(rIdx);
  totRow.height = 21;
  applyTextStyle(totRow.getCell(1), '', {
    fillColor: EMERALD_SOFT,
    borderTop: 'medium',
    borderBottom: 'double',
    borderColor: BORDER_ACCENT,
  });
  applyTextStyle(totRow.getCell(2), `${t.diario.totales} / ${t.conciliacion.saldoFinal}`, {
    bold: true,
    fillColor: EMERALD_SOFT,
    textColor: EMERALD_DARK,
    borderTop: 'medium',
    borderBottom: 'double',
    borderColor: BORDER_ACCENT,
  });
  applyTextStyle(totRow.getCell(3), '', {
    fillColor: EMERALD_SOFT,
    borderTop: 'medium',
    borderBottom: 'double',
    borderColor: BORDER_ACCENT,
  });
  applyMoneyStyle(totRow.getCell(4), Math.round(sumDebe * 100) / 100, {
    bold: true,
    fillColor: EMERALD_SOFT,
    textColor: EMERALD_DARK,
    borderTop: 'medium',
    borderBottom: 'double',
    borderColor: BORDER_ACCENT,
  });
  applyMoneyStyle(totRow.getCell(5), Math.round(sumHaber * 100) / 100, {
    bold: true,
    fillColor: EMERALD_SOFT,
    textColor: EMERALD_DARK,
    borderTop: 'medium',
    borderBottom: 'double',
    borderColor: BORDER_ACCENT,
  });
  applyMoneyStyle(totRow.getCell(6), saldoFinal, {
    bold: true,
    fillColor: EMERALD_SOFT,
    textColor: EMERALD_DARK,
    borderTop: 'medium',
    borderBottom: 'double',
    borderColor: BORDER_ACCENT,
  });
  applyTextStyle(
    totRow.getCell(7),
    `${detalles.filter((d) => d.verificado).length}/${detalles.length}`,
    {
      bold: true,
      align: 'center',
      fillColor: EMERALD_SOFT,
      textColor: EMERALD_DARK,
      borderTop: 'medium',
      borderBottom: 'double',
      borderColor: BORDER_ACCENT,
    }
  );

  return { nextRow: rIdx + 1, headerRow };
}

export function populateConciliacionSheet(
  wb: ExcelJS.Workbook,
  input: ConciliacionSheetInput,
  lang: Language
): ExcelJS.Worksheet {
  const t = translations[lang];
  const ws = wb.addWorksheet(sanitizeSheetName(t.excel.sheets.conciliaciones));
  const accountsByKey = buildAccountsLookup(input.accounts);
  const accName = getCleanConcAccountName(input.conciliacion, accountsByKey, lang);

  const startRow = setupSheetHeader(
    ws,
    `${t.conciliacion.title} — ${accName}`,
    [
      [t.conciliacion.cuenta, accName],
      [t.conciliacion.periodo, formatPeriodText(input.conciliacion, t.common.noData)],
      [t.excel.ultimaSync, formatSyncTimestamp(input.lastSyncAt, lang)],
    ],
    7
  );

  const { headerRow } = writeConciliacionDetailBlock(
    ws,
    startRow,
    input.conciliacion,
    input.detalles,
    accountsByKey,
    input.saldoInicial,
    input.saldoLibros,
    input.saldoFinal,
    input.moneda,
    lang,
    true
  );

  ws.views = [{ showGridLines: true, state: 'frozen', ySplit: headerRow }];

  applyAutoColumnWidths(
    ws,
    [
      { min: 13, max: 16, fixed: 14 },
      { min: 26, max: 42 },
      { min: 20, max: 32 },
      { min: 15, max: 19 },
      { min: 15, max: 19 },
      { min: 16, max: 20 },
      { min: 12, max: 15 },
    ],
    startRow
  );

  return ws;
}

export function populateAllConciliacionesSheet(
  wb: ExcelJS.Workbook,
  entries: ConciliacionExportEntry[],
  accounts: AccountItem[],
  gestion: string,
  lastSyncAt: string | null,
  lang: Language
): ExcelJS.Worksheet {
  const t = translations[lang];
  const ws = wb.addWorksheet(sanitizeSheetName(t.excel.sheets.conciliaciones));
  const accountsByKey = buildAccountsLookup(accounts);

  let rIdx = setupSheetHeader(
    ws,
    t.conciliacion.title,
    [
      [t.excel.periodo, formatGestionDisplay(gestion, lang)],
      [t.excel.conciliacionesCount, String(entries.length)],
      [t.excel.ultimaSync, formatSyncTimestamp(lastSyncAt, lang)],
    ],
    7
  );

  if (entries.length === 0) {
    const r = ws.getRow(rIdx);
    applyTextStyle(r.getCell(1), t.conciliacion.emptyTitle, { italic: true, textColor: SLATE_MUTED });
    ws.mergeCells(rIdx, 1, rIdx, 7);
    return ws;
  }

  // History overview table
  styleTableHeaderRow(
    ws.getRow(rIdx),
    [
      t.conciliacion.cuenta,
      t.conciliacion.periodo,
      t.conciliacion.moneda,
      t.conciliacion.saldoLibros,
      t.conciliacion.saldoBanco,
      t.conciliacion.diferencia,
      t.conciliacion.estado,
    ],
    ['left', 'left', 'center', 'right', 'right', 'right', 'center']
  );
  rIdx += 1;

  for (const { conciliacion: c, enriched } of entries) {
    const r = ws.getRow(rIdx);
    const closed = Boolean(c.cerrada || String(c.estado || '').toUpperCase() === 'CERRADA');
    const saldoLibros =
      c.saldoLibros !== null && c.saldoLibros !== undefined ? c.saldoLibros : enriched.saldoLibros;
    const diff =
      c.diferencia !== null && c.diferencia !== undefined
        ? c.diferencia
        : c.saldoBanco !== null && c.saldoBanco !== undefined
          ? Math.round((c.saldoBanco - saldoLibros) * 100) / 100
          : null;
    applyTextStyle(r.getCell(1), getCleanConcAccountName(c, accountsByKey, lang));
    applyTextStyle(r.getCell(2), formatPeriodText(c, t.common.noData));
    applyTextStyle(r.getCell(3), enriched.moneda, { align: 'center' });
    applyMoneyStyle(r.getCell(4), saldoLibros);
    applyMoneyStyle(r.getCell(5), c.saldoBanco ?? null);
    applyMoneyStyle(r.getCell(6), diff, { bold: true });
    applyTextStyle(r.getCell(7), closed ? t.conciliacion.cerrada : t.conciliacion.abierta, {
      align: 'center',
      textColor: closed ? SLATE_MUTED : EMERALD_DARK,
    });
    rIdx += 1;
  }

  // Detailed blocks for each reconciliation
  for (const { conciliacion: c, enriched } of entries) {
    ws.getRow(rIdx).height = 12;
    rIdx += 1;
    const saldoLibros =
      c.saldoLibros !== null && c.saldoLibros !== undefined ? c.saldoLibros : enriched.saldoLibros;
    const res = writeConciliacionDetailBlock(
      ws,
      rIdx,
      c,
      enriched.detalles,
      accountsByKey,
      enriched.saldoInicial,
      saldoLibros,
      enriched.saldoFinal,
      enriched.moneda,
      lang,
      false
    );
    rIdx = res.nextRow;
  }

  applyAutoColumnWidths(
    ws,
    [
      { min: 22, max: 36 },
      { min: 24, max: 38 },
      { min: 18, max: 30 },
      { min: 15, max: 19 },
      { min: 15, max: 19 },
      { min: 16, max: 20 },
      { min: 13, max: 16 },
    ],
    1
  );

  return ws;
}

export async function buildConciliacionWorkbook(
  input: ConciliacionSheetInput,
  lang: Language
): Promise<ExcelJS.Workbook> {
  const ExcelLib = await loadExcelJS();
  const wb = createWorkbookBase(ExcelLib, lang);
  populateConciliacionSheet(wb, input, lang);
  return wb;
}

// ============================================================================
// 9. CONTABILIDAD COMPLETA (9-SHEET WORKBOOK) (§10)
// ============================================================================

export function populateResumenSheet(
  wb: ExcelJS.Workbook,
  bundle: CompleteAccountingExportBundle,
  lang: Language
): ExcelJS.Worksheet {
  const t = translations[lang];
  const ws = wb.addWorksheet(sanitizeSheetName(t.excel.sheets.resumen));

  let rIdx = setupSheetHeader(
    ws,
    t.excel.exportarCompleta,
    [
      [t.excel.periodo, formatGestionDisplay(bundle.gestion, lang)],
      [t.excel.tcValoracion, bundle.tcVigente ? String(bundle.tcVigente) : t.common.noData],
      [t.excel.ultimaSync, formatSyncTimestamp(bundle.consistency.lastSyncAt, lang)],
      [t.excel.generadoEl, formatSyncTimestamp(new Date().toISOString(), lang)],
    ],
    3
  );

  styleTableHeaderRow(
    ws.getRow(rIdx),
    [t.excel.concepto, 'Bs', 'USD'],
    ['left', 'right', 'right']
  );
  rIdx += 1;

  const summaryRows: Array<[string, number | null | undefined, number | null | undefined, boolean?]> = [
    [t.inicio.ingresos, bundle.resultados?.totalIngresosBs, bundle.resultados?.totalIngresosUsd],
    [t.inicio.gastos, bundle.resultados?.totalGastosBs, bundle.resultados?.totalGastosUsd],
    [
      isAllGestiones(bundle.gestion)
        ? t.resultados.resultadoAcumulado
        : t.resultados.resultadoFinal,
      bundle.resultados?.resultadoBs,
      bundle.resultados?.resultadoUsd,
      true,
    ],
    [t.balance.totalActivos, bundle.balance?.totalActivosBs, bundle.balance?.totalActivosUsd],
    [t.balance.totalPasivos, bundle.balance?.totalPasivosBs, bundle.balance?.totalPasivosUsd],
    [t.balance.totalPatrimonio, bundle.balance?.totalPatrimonioBs, bundle.balance?.totalPatrimonioUsd, true],
    [t.balance.diferenciaCuadre, bundle.balance?.diferenciaCuadreBs, bundle.balance?.diferenciaCuadreUsd],
    [t.iglesia.totalPendiente, bundle.iglesia.totalPendienteBs, bundle.iglesia.totalPendienteUsd],
  ];

  for (const [label, bs, usd, bold] of summaryRows) {
    const r = ws.getRow(rIdx);
    const fill = bold ? EMERALD_SOFT : WHITE;
    applyTextStyle(r.getCell(1), label, { bold: Boolean(bold), fillColor: fill });
    applyMoneyStyle(r.getCell(2), bs, {
      bold: Boolean(bold),
      fillColor: fill,
      textColor: bold ? EMERALD_DARK : SLATE_TEXT,
    });
    applyMoneyStyle(r.getCell(3), usd, {
      bold: Boolean(bold),
      fillColor: fill,
      textColor: bold ? EMERALD_DARK : SLATE_MUTED,
    });
    rIdx += 1;
  }

  rIdx += 1;
  styleTableHeaderRow(
    ws.getRow(rIdx),
    [t.excel.hojasIncluidas, t.excel.valor, ''],
    ['left', 'right', 'left']
  );
  rIdx += 1;

  const sheetIndex: Array<[string, string | number]> = [
    [t.excel.sheets.diario, `${bundle.diario.length} ${t.diario.registros}`],
    [t.excel.sheets.mayor, `${bundle.mayores.length} ${t.excel.cuentasConMovimientos}`],
    [t.excel.sheets.resultados, formatGestionDisplay(bundle.gestion, lang)],
    [t.excel.sheets.balance, formatGestionDisplay(bundle.gestion, lang)],
    [t.excel.sheets.comprobacion, `${bundle.comprobacion?.filas.length ?? 0} ${t.excel.totalRegistros}`],
    [t.excel.sheets.mensuales, `${bundle.mensualesRows.length} ${t.reportes.mes}`],
    [t.excel.sheets.iglesia, `${bundle.iglesia.obligations.length} / ${bundle.iglesia.records.length}`],
    [t.excel.sheets.conciliaciones, `${bundle.conciliaciones.length}`],
  ];

  for (const [name, info] of sheetIndex) {
    const r = ws.getRow(rIdx);
    applyTextStyle(r.getCell(1), sanitizeSheetName(name), { bold: true });
    applyTextStyle(r.getCell(2), String(info), { align: 'right', textColor: SLATE_MUTED });
    applyTextStyle(r.getCell(3), '');
    rIdx += 1;
  }

  applyAutoColumnWidths(
    ws,
    [
      { min: 36, max: 48 },
      { min: 20, max: 28 },
      { min: 18, max: 24 },
    ],
    1
  );

  return ws;
}

export async function buildContabilidadCompletaWorkbook(
  bundle: CompleteAccountingExportBundle,
  lang: Language
): Promise<ExcelJS.Workbook> {
  const ExcelLib = await loadExcelJS();
  const wb = createWorkbookBase(ExcelLib, lang);
  const lastSync = bundle.consistency.lastSyncAt;

  // Sheet 1: Resumen
  populateResumenSheet(wb, bundle, lang);

  // Sheet 2: Libro Diario
  populateLibroDiarioSheet(
    wb,
    {
      rows: bundle.diario,
      accounts: bundle.accounts,
      gestion: bundle.gestion,
      tcVigente: bundle.tcVigente,
      lastSyncAt: lastSync,
    },
    lang
  );

  // Sheet 3: Libro Mayor (all accounts with movements/balances in period)
  populateMultiLibroMayorSheet(
    wb,
    bundle.mayores,
    bundle.gestion,
    bundle.tcVigente,
    lastSync,
    lang
  );

  // Sheet 4: Estado de Resultados
  populateEstadoResultadosSheet(
    wb,
    {
      data: bundle.resultados || {
        ingresos: [],
        gastos: [],
        totalIngresosBs: 0,
        totalIngresosUsd: 0,
        totalGastosBs: 0,
        totalGastosUsd: 0,
        resultadoBs: 0,
        resultadoUsd: 0,
      },
      gestion: bundle.gestion,
      tcVigente: bundle.tcVigente,
      lastSyncAt: lastSync,
    },
    lang
  );

  // Sheet 5: Balance General
  populateBalanceGeneralSheet(
    wb,
    {
      data: bundle.balance || {
        activosCorrientes: [],
        activosNoCorrientes: [],
        pasivosCorrientes: [],
        pasivosNoCorrientes: [],
        patrimonio: [],
        resultadosPorGestion: [],
        totalActivosBs: 0,
        totalActivosUsd: 0,
        totalPasivosBs: 0,
        totalPasivosUsd: 0,
        totalPatrimonioBs: 0,
        totalPatrimonioUsd: 0,
        totalPasivosPatrimonioBs: 0,
        totalPasivosPatrimonioUsd: 0,
        diferenciaCuadreBs: 0,
        diferenciaCuadreUsd: 0,
        tcUtilizado: bundle.tcVigente,
      },
      gestion: bundle.gestion,
      tcVigente: bundle.tcVigente,
      lastSyncAt: lastSync,
    },
    lang
  );

  // Sheet 6: Balance de comprobación
  populateBalanceComprobacionSheet(
    wb,
    {
      data: bundle.comprobacion || {
        filas: [],
        totalDebeBs: 0,
        totalHaberBs: 0,
        totalSaldoDeudorBs: 0,
        totalSaldoAcreedorBs: 0,
        totalDebeUsd: 0,
        totalHaberUsd: 0,
        totalSaldoDeudorUsd: 0,
        totalSaldoAcreedorUsd: 0,
      },
      gestion: bundle.gestion,
      tcVigente: bundle.tcVigente,
      lastSyncAt: lastSync,
    },
    lang
  );

  // Sheet 7: Resultados mensuales
  populateResultadosMensualesSheet(
    wb,
    {
      data: bundle.mensuales || {
        meses: [],
        totalIngresosBs: 0,
        totalGastosBs: 0,
        totalResultadoBs: 0,
        totalIngresosUsd: 0,
        totalGastosUsd: 0,
        totalResultadoUsd: 0,
      },
      rows: bundle.mensualesRows,
      gestiones: bundle.gestiones,
      gestion: bundle.gestion,
      tcVigente: bundle.tcVigente,
      lastSyncAt: lastSync,
    },
    lang
  );

  // Sheet 8: 10% a Iglesia
  populateIglesiaSheet(
    wb,
    {
      moduleData: bundle.iglesia,
      gestion: bundle.gestion,
      tcVigente: bundle.tcVigente,
      lastSyncAt: lastSync,
    },
    lang
  );

  // Sheet 9: Conciliaciones
  populateAllConciliacionesSheet(
    wb,
    bundle.conciliaciones,
    bundle.accounts,
    bundle.gestion,
    lastSync,
    lang
  );

  return wb;
}

// ============================================================================
// 10. BROWSER DOWNLOAD & CONSISTENCY-CHECKED ORCHESTRATION
// ============================================================================

export function downloadXlsxBuffer(buffer: ArrayBuffer | Uint8Array, filename: string): void {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  // Delay URL revocation for iOS Safari / Android WebView download reliability
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}

async function ensureConsistentLocalExport(lang: Language): Promise<{
  lastSyncAt: string | null;
  latestTc: number | null;
}> {
  const t = translations[lang];
  const status = await getLocalExportConsistencyStatus();
  if (!status.consistent) {
    throw new Error(t.excel.sinSyncPrevia);
  }
  return {
    lastSyncAt: status.lastSyncAt,
    latestTc: status.latestTc,
  };
}

export async function exportLibroDiarioXlsx(
  input: Omit<LibroDiarioSheetInput, 'lastSyncAt'>,
  lang: Language
): Promise<void> {
  const { lastSyncAt, latestTc } = await ensureConsistentLocalExport(lang);
  const wb = await buildLibroDiarioWorkbook(
    {
      ...input,
      tcVigente: input.tcVigente ?? latestTc,
      lastSyncAt,
    },
    lang
  );
  const buf = await wb.xlsx.writeBuffer();
  downloadXlsxBuffer(buf as ArrayBuffer, buildExportFilename(lang, 'diario', input.gestion));
}

export async function exportLibroMayorXlsx(
  input: Omit<LibroMayorSheetInput, 'lastSyncAt'>,
  lang: Language
): Promise<void> {
  const { lastSyncAt, latestTc } = await ensureConsistentLocalExport(lang);
  const accountsByKey = buildAccountsLookup(input.accounts);
  const cleanName = resolveAccountCleanLabel(input.ledger.cuenta, accountsByKey, lang);
  const wb = await buildLibroMayorWorkbook(
    {
      ...input,
      tcVigente: input.tcVigente ?? latestTc,
      lastSyncAt,
    },
    lang
  );
  const buf = await wb.xlsx.writeBuffer();
  downloadXlsxBuffer(
    buf as ArrayBuffer,
    buildExportFilename(lang, 'mayor', input.gestion, cleanName)
  );
}

export async function exportEstadoResultadosXlsx(
  input: Omit<EstadoResultadosSheetInput, 'lastSyncAt'>,
  lang: Language
): Promise<void> {
  const { lastSyncAt, latestTc } = await ensureConsistentLocalExport(lang);
  const wb = await buildEstadoResultadosWorkbook(
    {
      ...input,
      tcVigente: input.tcVigente ?? latestTc,
      lastSyncAt,
    },
    lang
  );
  const buf = await wb.xlsx.writeBuffer();
  downloadXlsxBuffer(buf as ArrayBuffer, buildExportFilename(lang, 'resultados', input.gestion));
}

export async function exportBalanceGeneralXlsx(
  input: Omit<BalanceGeneralSheetInput, 'lastSyncAt'>,
  lang: Language
): Promise<void> {
  const { lastSyncAt, latestTc } = await ensureConsistentLocalExport(lang);
  const wb = await buildBalanceGeneralWorkbook(
    {
      ...input,
      tcVigente: input.tcVigente ?? latestTc,
      lastSyncAt,
    },
    lang
  );
  const buf = await wb.xlsx.writeBuffer();
  downloadXlsxBuffer(buf as ArrayBuffer, buildExportFilename(lang, 'balance', input.gestion));
}

export async function exportBalanceComprobacionXlsx(
  input: Omit<BalanceComprobacionSheetInput, 'lastSyncAt'>,
  lang: Language
): Promise<void> {
  const { lastSyncAt, latestTc } = await ensureConsistentLocalExport(lang);
  const wb = await buildBalanceComprobacionWorkbook(
    {
      ...input,
      tcVigente: input.tcVigente ?? latestTc,
      lastSyncAt,
    },
    lang
  );
  const buf = await wb.xlsx.writeBuffer();
  downloadXlsxBuffer(buf as ArrayBuffer, buildExportFilename(lang, 'comprobacion', input.gestion));
}

export async function exportResultadosMensualesXlsx(
  input: Omit<ResultadosMensualesSheetInput, 'lastSyncAt'>,
  lang: Language
): Promise<void> {
  const { lastSyncAt, latestTc } = await ensureConsistentLocalExport(lang);
  const wb = await buildResultadosMensualesWorkbook(
    {
      ...input,
      tcVigente: input.tcVigente ?? latestTc,
      lastSyncAt,
    },
    lang
  );
  const buf = await wb.xlsx.writeBuffer();
  downloadXlsxBuffer(buf as ArrayBuffer, buildExportFilename(lang, 'mensuales', input.gestion));
}

export async function exportIglesiaXlsx(
  input: Omit<IglesiaSheetInput, 'lastSyncAt'>,
  lang: Language
): Promise<void> {
  const { lastSyncAt, latestTc } = await ensureConsistentLocalExport(lang);
  const wb = await buildIglesiaWorkbook(
    {
      ...input,
      tcVigente: input.tcVigente ?? latestTc,
      lastSyncAt,
    },
    lang
  );
  const buf = await wb.xlsx.writeBuffer();
  downloadXlsxBuffer(buf as ArrayBuffer, buildExportFilename(lang, 'iglesia', input.gestion));
}

export async function exportConciliacionXlsx(
  input: Omit<ConciliacionSheetInput, 'lastSyncAt'>,
  lang: Language
): Promise<void> {
  const { lastSyncAt } = await ensureConsistentLocalExport(lang);
  const accountsByKey = buildAccountsLookup(input.accounts);
  const cleanName = getCleanConcAccountName(input.conciliacion, accountsByKey, lang);
  const wb = await buildConciliacionWorkbook(
    {
      ...input,
      lastSyncAt,
    },
    lang
  );
  const buf = await wb.xlsx.writeBuffer();
  downloadXlsxBuffer(
    buf as ArrayBuffer,
    buildExportFilename(
      lang,
      'conciliacion',
      input.conciliacion.gestion || '',
      cleanName
    )
  );
}

export async function exportContabilidadCompletaXlsx(params: {
  gestion: string;
  activeGestion?: string;
  tcVigente?: number | null;
  lang: Language;
}): Promise<void> {
  const { lang } = params;
  const t = translations[lang];
  await ensureConsistentLocalExport(lang);

  // Optionally notify backend reportes.export if online (non-blocking if GAS has no reportes.export handler)
  if (typeof navigator !== 'undefined' && navigator.onLine) {
    void backendService
      .reportesExport({
        gestion: isAllGestiones(params.gestion) ? undefined : params.gestion || undefined,
        tipo: 'completa',
        formato: 'xlsx',
      })
      .catch(() => {});
  }

  const bundle = await collectCompleteExportDataLocal(
    params.gestion,
    params.activeGestion,
    params.tcVigente
  );
  if (!bundle.consistency.consistent) {
    throw new Error(t.excel.sinSyncPrevia);
  }

  const wb = await buildContabilidadCompletaWorkbook(bundle, lang);
  const buf = await wb.xlsx.writeBuffer();
  downloadXlsxBuffer(buf as ArrayBuffer, buildExportFilename(lang, 'completa', params.gestion));
}
