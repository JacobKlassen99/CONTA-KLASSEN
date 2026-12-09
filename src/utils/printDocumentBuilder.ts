import { translations, type Language } from '../i18n/translations';
import {
  unwrapCategoryContainer,
  type ChurchViewData,
} from '../local/accountingEngine';
import { stripAccountCodePrefix } from '../local/normalizers';
import type {
  AccountItem,
  BalanceSheetData,
  ChurchObligationItem,
  ChurchRecordItem,
  ConciliacionDetalleItem,
  ConciliacionItem,
  CurrencyCode,
  GestionItem,
  HierarchyNode,
  IncomeStatementData,
  JournalRow,
  LedgerData,
  LedgerRow,
  MonthlyResultRow,
  MonthlyResultsData,
  PrintReportPreferences,
  PrintableReportId,
  TrialBalanceData,
  TrialBalanceRow,
} from '../types/accounting';
import {
  formatAmount,
  formatDateDDMMYYYY,
  formatGestionLabel,
  formatRate,
  getAccountDisplayName,
  isAllGestiones,
  type MovementOriginFilter,
} from './format';
import { resolveEffectiveColumns } from './printPreferences';

export type PrintTableRowKind =
  | 'normal'
  | 'opening'
  | 'section'
  | 'subsection'
  | 'group'
  | 'subtotal'
  | 'total'
  | 'grandTotal'
  | 'muted';

export interface PrintTableColumn {
  key: string;
  label: string;
  align: 'left' | 'center' | 'right';
  numeric?: boolean;
  widthHint?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
}

export interface PrintTableCell {
  text: string;
  isNegative?: boolean;
  isBold?: boolean;
  isMuted?: boolean;
  depth?: number;
}

export interface PrintTableRow {
  kind: PrintTableRowKind;
  cells: PrintTableCell[];
  colSpanFullText?: string;
}

export interface PrintTableSection {
  id: string;
  title?: string;
  columns: PrintTableColumn[];
  rows: PrintTableRow[];
  footRows?: PrintTableRow[];
  emptyMessage?: string;
}

export interface PrintSummaryField {
  label: string;
  value: string;
  secondaryValue?: string;
  isEmphasis?: boolean;
  isAlert?: boolean;
  isNegative?: boolean;
}

export interface PrintSummaryBlock {
  id: string;
  title?: string;
  columns: 2 | 3 | 4 | 5 | 6;
  fields: PrintSummaryField[];
}

export interface PrintCallout {
  id: string;
  label: string;
  hint?: string;
  values: Array<{ currency: string; text: string; isNegative?: boolean }>;
  isWarning?: boolean;
}

export interface PrintMetaItem {
  label: string;
  value: string;
}

export interface BuiltPrintDocument {
  reportId: PrintableReportId;
  title: string;
  subtitle?: string;
  filename: string;
  meta: PrintMetaItem[];
  summaryBlocks: PrintSummaryBlock[];
  sections: PrintTableSection[];
  callouts: PrintCallout[];
  notes: string[];
}

export type PrintReportSource =
  | {
      reportId: 'diario';
      allRows: JournalRow[];
      visibleRows: JournalRow[];
      accounts: AccountItem[];
      gestion: string;
      originFilter: MovementOriginFilter;
      filtersSummary?: string;
      hasActiveFilter: boolean;
      tcValor: number | null;
      tcFecha?: string;
    }
  | {
      reportId: 'mayor';
      ledger: LedgerData;
      visibleRows: LedgerRow[];
      accounts: AccountItem[];
      gestion: string;
      originFilter: MovementOriginFilter;
      hasActiveFilter: boolean;
      tcValor: number | null;
      tcFecha?: string;
    }
  | {
      reportId: 'balance';
      data: BalanceSheetData;
      gestion: string;
      tcValor: number | null;
      tcFecha?: string;
    }
  | {
      reportId: 'resultados';
      data: IncomeStatementData;
      gestion: string;
      tcValor: number | null;
      tcFecha?: string;
    }
  | {
      reportId: 'comprobacion';
      data: TrialBalanceData;
      gestion: string;
      tcValor: number | null;
      tcFecha?: string;
    }
  | {
      reportId: 'mensuales';
      data: MonthlyResultsData;
      rows: MonthlyResultRow[];
      gestiones?: GestionItem[];
      gestion: string;
      tcValor: number | null;
      tcFecha?: string;
    }
  | {
      reportId: 'iglesia';
      moduleData: ChurchViewData;
      records: ChurchRecordItem[];
      gestion: string;
      tcValor: number | null;
      tcFecha?: string;
    }
  | {
      reportId: 'conciliacion';
      conciliacion: ConciliacionItem;
      detalles: ConciliacionDetalleItem[];
      accounts: AccountItem[];
      saldoInicial: number;
      saldoLibros: number;
      saldoBanco: number | null;
      diferencia: number | null;
      moneda: CurrencyCode;
      closed: boolean;
      tcValor: number | null;
      tcFecha?: string;
    };

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function sanitizeFilenameSegment(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[^A-Za-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-+/g, '-');
}

export function buildPdfFilename(
  lang: Language,
  reportId: PrintableReportId,
  gestion: string,
  extraSegment?: string
): string {
  const t = translations[lang];
  const base = t.print.fileNames[reportId];
  const periodLabel = isAllGestiones(gestion)
    ? lang === 'de'
      ? 'Alle-Geschaeftsjahre'
      : 'Todas-las-gestiones'
    : formatGestionLabel(gestion) || gestion || (lang === 'de' ? 'Zeitraum' : 'Periodo');

  const parts = ['CONTA-KLASSEN', base];
  if (extraSegment) {
    const cleanExtra = sanitizeFilenameSegment(extraSegment);
    if (cleanExtra) parts.push(cleanExtra.slice(0, 42));
  }
  const cleanPeriod = sanitizeFilenameSegment(periodLabel);
  if (cleanPeriod) parts.push(cleanPeriod);
  return `${parts.join('_')}.pdf`;
}

export function formatEmissionDateTime(lang: Language, date = new Date()): string {
  return date.toLocaleString(lang === 'de' ? 'de-DE' : 'es-BO', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatGestionDisplay(gestion: string, lang: Language): string {
  const t = translations[lang];
  if (!gestion || isAllGestiones(gestion)) return t.header.todasGestiones;
  return formatGestionLabel(gestion) || gestion;
}

function formatTcMetaValue(
  tcValor: number | null | undefined,
  tcFecha: string | undefined,
  lang: Language
): string {
  const t = translations[lang];
  if (tcValor === null || tcValor === undefined || tcValor <= 0) return t.common.noData;
  const rateText = `${formatRate(tcValor, lang)} Bs/USD`;
  const fechaFormatted = tcFecha ? formatDateDDMMYYYY(tcFecha) : '';
  return fechaFormatted && fechaFormatted !== '—' ? `${rateText} (${fechaFormatted})` : rateText;
}

function buildAccountLookup(accounts: AccountItem[]): Map<string, AccountItem> {
  const map = new Map<string, AccountItem>();
  for (const acc of accounts) {
    if (acc.id) map.set(acc.id, acc);
    if (acc.codigo) map.set(acc.codigo, acc);
  }
  return map;
}

function resolveJournalAccountName(
  row: JournalRow,
  accountsByKey: Map<string, AccountItem>,
  lang: Language,
  fallbackEmpty: string
): string {
  const cuentaId = typeof row.cuentaId === 'string' ? row.cuentaId : '';
  const acc =
    (cuentaId ? accountsByKey.get(cuentaId) : undefined) ||
    (row.cuentaCodigo ? accountsByKey.get(row.cuentaCodigo) : undefined);
  if (acc) {
    return getAccountDisplayName(acc, lang);
  }
  const fallback = (row.cuentaNombre || row.detalle || '').trim();
  if (!fallback) return fallbackEmpty;
  if (row.cuentaCodigo && fallback.startsWith(`${row.cuentaCodigo} — `)) {
    return fallback.slice(row.cuentaCodigo.length + 3).trim() || fallback;
  }
  return fallback;
}

function resolveNodeLabel(node: HierarchyNode, lang: Language): string {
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

function resolveCleanAccountName(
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

function formatNumCell(val: number | null | undefined, lang: Language): PrintTableCell {
  if (val === null || val === undefined || !Number.isFinite(val)) {
    return { text: '' };
  }
  return {
    text: formatAmount(val, lang),
    isNegative: val < -0.004,
  };
}

function formatMoneyWithUnit(
  val: number | null | undefined,
  unit: string,
  lang: Language
): string {
  if (val === null || val === undefined || !Number.isFinite(val)) {
    return translations[lang].common.noData;
  }
  return `${formatAmount(val, lang)} ${unit}`;
}

function buildBaseMeta(
  gestion: string,
  tcValor: number | null,
  tcFecha: string | undefined,
  prefs: PrintReportPreferences,
  lang: Language,
  extraMeta: PrintMetaItem[] = []
): PrintMetaItem[] {
  const t = translations[lang];
  const meta: PrintMetaItem[] = [
    { label: t.print.gestionPeriodo, value: formatGestionDisplay(gestion, lang) },
    { label: t.print.tcAplicado, value: formatTcMetaValue(tcValor, tcFecha, lang) },
    ...extraMeta,
  ];
  if (prefs.showEmissionDate) {
    meta.push({ label: t.print.emitidoEl, value: formatEmissionDateTime(lang) });
  }
  return meta;
}

function colWidthHintForKey(key: string): PrintTableColumn['widthHint'] {
  if (key === 'fecha' || key === 'mes' || key === 'tc' || key === 'estado') return 'sm';
  if (key === 'detalle' || key === 'cuenta' || key === 'glosa1' || key === 'glosa2') return 'lg';
  return 'md';
}

// ----------------------------------------------------------------------------
// 1. LIBRO DIARIO
// ----------------------------------------------------------------------------
function buildDiarioDoc(
  source: Extract<PrintReportSource, { reportId: 'diario' }>,
  prefs: PrintReportPreferences,
  lang: Language
): BuiltPrintDocument {
  const t = translations[lang];
  const accountsByKey = buildAccountLookup(source.accounts);
  const useFiltered = source.hasActiveFilter && prefs.scopeMode === 'filtered';
  const printRows = useFiltered ? source.visibleRows : source.allRows;

  const cols = resolveEffectiveColumns('diario', prefs, lang);
  const tableCols: PrintTableColumn[] = cols.map((c) => ({
    key: c.key,
    label: c.label,
    align: c.align,
    numeric: c.numeric,
    widthHint: colWidthHintForKey(c.key),
  }));

  const summarize = (rows: JournalRow[]) => {
    const acc = {
      debeBs: 0,
      haberBs: 0,
      debeUsd: 0,
      haberUsd: 0,
      debeHoyBs: 0,
      haberHoyBs: 0,
    };
    for (const r of rows) {
      for (const k of Object.keys(acc) as Array<keyof typeof acc>) {
        const v = r[k];
        if (typeof v === 'number' && Number.isFinite(v)) acc[k] += v;
      }
    }
    return {
      debeBs: round2(acc.debeBs),
      haberBs: round2(acc.haberBs),
      debeUsd: round2(acc.debeUsd),
      haberUsd: round2(acc.haberUsd),
      debeHoyBs: round2(acc.debeHoyBs),
      haberHoyBs: round2(acc.haberHoyBs),
    };
  };

  const visibleTotals = summarize(printRows);
  const completeTotals = summarize(source.allRows);

  const bodyRows: PrintTableRow[] = printRows.map((row) => ({
    kind: 'normal',
    cells: cols.map((col) => {
      switch (col.key) {
        case 'fecha':
          return { text: formatDateDDMMYYYY(row.fecha) };
        case 'detalle':
          return {
            text: resolveJournalAccountName(row, accountsByKey, lang, t.common.noData),
            isBold: true,
          };
        case 'glosa1':
          return { text: row.glosa1 || '' };
        case 'glosa2':
          return { text: row.glosa2 || '', isMuted: true };
        case 'tc':
          return {
            text: row.tc !== null && row.tc !== undefined ? formatRate(row.tc, lang) : '',
          };
        default: {
          const val = row[col.key as keyof JournalRow] as number | null | undefined;
          return formatNumCell(val, lang);
        }
      }
    }),
  }));

  const summable = new Set(['debeBs', 'haberBs', 'debeUsd', 'haberUsd', 'debeHoyBs', 'haberHoyBs']);
  const buildTotalRow = (
    label: string,
    totals: ReturnType<typeof summarize>,
    kind: PrintTableRowKind
  ): PrintTableRow => ({
    kind,
    cells: cols.map((col, idx) => {
      if (idx === 0) return { text: label, isBold: true };
      if (summable.has(col.key)) {
        return {
          ...formatNumCell(totals[col.key as keyof typeof totals], lang),
          isBold: true,
        };
      }
      return { text: '' };
    }),
  });

  const footRows: PrintTableRow[] = [];
  if (printRows.length > 0) {
    if (useFiltered && source.originFilter !== 'todos') {
      footRows.push(buildTotalRow(t.diario.totalesVisibles, visibleTotals, 'subtotal'));
      footRows.push(buildTotalRow(t.diario.totalesContables, completeTotals, 'total'));
    } else {
      footRows.push(buildTotalRow(t.diario.totales, visibleTotals, 'total'));
    }
  }

  const extraMeta: PrintMetaItem[] = [];
  if (useFiltered && source.filtersSummary) {
    extraMeta.push({ label: t.print.filtroAplicado, value: source.filtersSummary });
  } else if (!useFiltered && source.filtersSummary && source.originFilter !== 'todos') {
    extraMeta.push({ label: t.print.alcanceDatos, value: t.print.historialCompleto });
  }

  return {
    reportId: 'diario',
    title: t.print.reportNames.diario,
    filename: buildPdfFilename(lang, 'diario', source.gestion),
    meta: buildBaseMeta(source.gestion, source.tcValor, source.tcFecha, prefs, lang, extraMeta),
    summaryBlocks: [],
    sections: [
      {
        id: 'diario-table',
        columns: tableCols,
        rows: bodyRows,
        footRows,
        emptyMessage: t.diario.emptyTitle,
      },
    ],
    callouts: [],
    notes:
      useFiltered && source.originFilter !== 'todos' && printRows.length > 0
        ? [t.print.notaSaldosCompletos]
        : [],
  };
}

// ----------------------------------------------------------------------------
// 2. LIBRO MAYOR
// ----------------------------------------------------------------------------
function buildMayorDoc(
  source: Extract<PrintReportSource, { reportId: 'mayor' }>,
  prefs: PrintReportPreferences,
  lang: Language
): BuiltPrintDocument {
  const t = translations[lang];
  const accountsByKey = buildAccountLookup(source.accounts);
  const { ledger } = source;
  const accountObj =
    typeof ledger.cuenta === 'object'
      ? ledger.cuenta
      : accountsByKey.get(String(ledger.cuenta || ''));
  const cleanAccountName = resolveCleanAccountName(ledger.cuenta, accountsByKey, lang);
  const accountCurrency: CurrencyCode =
    accountObj?.moneda?.toUpperCase() === 'USD' || ledger.isUsdAccount ? 'USD' : 'Bs';

  const useFiltered = source.hasActiveFilter && prefs.scopeMode === 'filtered';
  const allRows = ledger.movimientos || [];
  const printRows = useFiltered ? source.visibleRows : allRows;

  const cols = resolveEffectiveColumns('mayor', prefs, lang);
  const tableCols: PrintTableColumn[] = cols.map((c) => ({
    key: c.key,
    label: c.label,
    align: c.align,
    numeric: c.numeric,
    widthHint: colWidthHintForKey(c.key),
  }));

  const summarizeRows = (rows: LedgerRow[]) => {
    let debeUsd = 0;
    let haberUsd = 0;
    let debeBs = 0;
    let haberBs = 0;
    for (const r of rows) {
      if (typeof r.debeUsd === 'number' && Number.isFinite(r.debeUsd)) debeUsd += r.debeUsd;
      if (typeof r.haberUsd === 'number' && Number.isFinite(r.haberUsd)) haberUsd += r.haberUsd;
      if (typeof r.debeBs === 'number' && Number.isFinite(r.debeBs)) debeBs += r.debeBs;
      if (typeof r.haberBs === 'number' && Number.isFinite(r.haberBs)) haberBs += r.haberBs;
    }
    return {
      debeUsd: round2(debeUsd),
      haberUsd: round2(haberUsd),
      debeBs: round2(debeBs),
      haberBs: round2(haberBs),
    };
  };

  const visibleTotals = summarizeRows(printRows);
  const completeTotals = summarizeRows(allRows);

  const isUsdAccount = Boolean(ledger.isUsdAccount || accountCurrency === 'USD');
  const hasPendingValuationDiff =
    ledger.diferenciaValoracionPendienteBs !== null &&
    ledger.diferenciaValoracionPendienteBs !== undefined &&
    Math.abs(ledger.diferenciaValoracionPendienteBs) >= 0.005;

  const showBs = prefs.currency === 'Bs' || prefs.currency === 'both';
  const showUsd = prefs.currency === 'USD' || prefs.currency === 'both';

  const formatSummaryPair = (bsVal: number | null | undefined, usdVal: number | null | undefined) => {
    if (showBs && showUsd) {
      return {
        value: formatMoneyWithUnit(bsVal, 'Bs', lang),
        secondaryValue:
          usdVal !== null && usdVal !== undefined ? formatMoneyWithUnit(usdVal, 'USD', lang) : undefined,
        isNegative: (bsVal ?? 0) < -0.004,
      };
    }
    if (showUsd && !showBs) {
      const target = usdVal !== null && usdVal !== undefined ? usdVal : bsVal;
      const unit = usdVal !== null && usdVal !== undefined ? 'USD' : 'Bs';
      return {
        value: formatMoneyWithUnit(target, unit, lang),
        isNegative: (target ?? 0) < -0.004,
      };
    }
    return {
      value: formatMoneyWithUnit(bsVal, 'Bs', lang),
      isNegative: (bsVal ?? 0) < -0.004,
    };
  };

  const periodoNetBs = round2(completeTotals.debeBs - completeTotals.haberBs);
  const periodoNetUsd = round2(completeTotals.debeUsd - completeTotals.haberUsd);

  const summaryFields: PrintSummaryField[] = isUsdAccount
    ? [
        {
          label: t.mayor.saldoInicial,
          ...formatSummaryPair(ledger.saldoInicialBs ?? 0, ledger.saldoInicialUsd ?? 0),
        },
        {
          label: t.print.movimientosPeriodo,
          ...formatSummaryPair(periodoNetBs, periodoNetUsd),
        },
        {
          label: t.mayor.saldoFinal,
          ...formatSummaryPair(
            ledger.saldoFinalBs ?? ledger.saldoActualizadoBs ?? 0,
            ledger.saldoFinalUsd ?? 0
          ),
          isEmphasis: true,
        },
        {
          label: t.mayor.saldoHistoricoSinAjustes,
          value: formatMoneyWithUnit(
            ledger.saldoHistoricoSinAjustesBs ?? ledger.saldoHistoricoBs ?? 0,
            'Bs',
            lang
          ),
          isNegative: (ledger.saldoHistoricoSinAjustesBs ?? ledger.saldoHistoricoBs ?? 0) < -0.004,
        },
        {
          label: t.mayor.diferenciaContabilizada,
          value: formatMoneyWithUnit(ledger.diferenciaCambioContabilizadaBs ?? 0, 'Bs', lang),
          isNegative: (ledger.diferenciaCambioContabilizadaBs ?? 0) < -0.004,
        },
        ...(hasPendingValuationDiff
          ? [
              {
                label: t.mayor.diferenciaPendiente,
                value: formatMoneyWithUnit(ledger.diferenciaValoracionPendienteBs ?? 0, 'Bs', lang),
                isNegative: (ledger.diferenciaValoracionPendienteBs ?? 0) < -0.004,
                isAlert: true,
              },
            ]
          : []),
        {
          label: t.mayor.saldoActualizadoTc,
          ...formatSummaryPair(
            ledger.saldoActualizadoBs ?? ledger.saldoFinalBs ?? 0,
            ledger.saldoFinalUsd ?? 0
          ),
          isEmphasis: true,
        },
      ]
    : [
        {
          label: t.mayor.saldoInicial,
          ...formatSummaryPair(ledger.saldoInicialBs ?? 0, ledger.saldoInicialUsd),
        },
        {
          label: t.print.movimientosPeriodo,
          ...formatSummaryPair(periodoNetBs, periodoNetUsd),
        },
        {
          label: t.mayor.saldoFinal,
          ...formatSummaryPair(ledger.saldoFinalBs ?? 0, ledger.saldoFinalUsd),
          isEmphasis: true,
        },
        {
          label: t.mayor.saldoHistorico,
          value: formatMoneyWithUnit(ledger.saldoHistoricoBs ?? 0, 'Bs', lang),
          isNegative: (ledger.saldoHistoricoBs ?? 0) < -0.004,
        },
        ...(ledger.diferenciaCambioBs !== null &&
        ledger.diferenciaCambioBs !== undefined &&
        Math.abs(ledger.diferenciaCambioBs) >= 0.005
          ? [
              {
                label: t.mayor.diferenciaCambio,
                value: formatMoneyWithUnit(ledger.diferenciaCambioBs, 'Bs', lang),
                isNegative: ledger.diferenciaCambioBs < -0.004,
              },
            ]
          : []),
      ];

  const bodyRows: PrintTableRow[] = [];
  const hasOpeningBalance =
    Math.abs(ledger.saldoInicialBs ?? 0) >= 0.005 || Math.abs(ledger.saldoInicialUsd ?? 0) >= 0.005;

  if (hasOpeningBalance) {
    bodyRows.push({
      kind: 'opening',
      cells: cols.map((col, idx) => {
        if (idx === 0) return { text: '—' };
        if (col.key === 'glosa1' || (idx === 1 && !cols.some((c) => c.key === 'glosa1'))) {
          return { text: t.mayor.saldoInicial, isBold: true };
        }
        if (col.key === 'saldoUsd') {
          return { ...formatNumCell(ledger.saldoInicialUsd ?? 0, lang), isBold: true };
        }
        if (col.key === 'saldoBs' || col.key === 'saldoHoyBs') {
          return { ...formatNumCell(ledger.saldoInicialBs ?? 0, lang), isBold: true };
        }
        return { text: '' };
      }),
    });
  }

  for (const row of printRows) {
    bodyRows.push({
      kind: 'normal',
      cells: cols.map((col) => {
        switch (col.key) {
          case 'fecha':
            return { text: formatDateDDMMYYYY(row.fecha) };
          case 'glosa1':
            return { text: row.glosa1 || '' };
          case 'glosa2':
            return { text: row.glosa2 || '', isMuted: true };
          case 'tc':
            return {
              text: row.tc !== null && row.tc !== undefined ? formatRate(row.tc, lang) : '',
            };
          default: {
            const val = row[col.key as keyof LedgerRow] as number | null | undefined;
            const cell = formatNumCell(val, lang);
            if (col.key === 'saldoHoyBs') cell.isBold = true;
            return cell;
          }
        }
      }),
    });
  }

  const footRows: PrintTableRow[] = [];
  if (allRows.length > 0) {
    if (useFiltered && source.originFilter !== 'todos' && printRows.length > 0) {
      footRows.push({
        kind: 'subtotal',
        cells: cols.map((col, idx) => {
          if (idx === 0) return { text: t.mayor.totalesVisibles, isBold: true };
          if (col.key === 'debeUsd') return { ...formatNumCell(visibleTotals.debeUsd, lang), isBold: true };
          if (col.key === 'haberUsd') return { ...formatNumCell(visibleTotals.haberUsd, lang), isBold: true };
          if (col.key === 'debeBs') return { ...formatNumCell(visibleTotals.debeBs, lang), isBold: true };
          if (col.key === 'haberBs') return { ...formatNumCell(visibleTotals.haberBs, lang), isBold: true };
          return { text: '' };
        }),
      });
    }

    const bookBs = ledger.saldoContableBs ?? ledger.saldoHistoricoBs;
    const valBs = ledger.saldoActualizadoBs ?? ledger.saldoFinalBs;
    footRows.push({
      kind: 'total',
      cells: cols.map((col, idx) => {
        if (idx === 0) {
          return {
            text:
              useFiltered && source.originFilter !== 'todos'
                ? t.mayor.saldosContablesCompletos
                : t.diario.totales,
            isBold: true,
          };
        }
        if (col.key === 'debeUsd') return { ...formatNumCell(completeTotals.debeUsd, lang), isBold: true };
        if (col.key === 'haberUsd') return { ...formatNumCell(completeTotals.haberUsd, lang), isBold: true };
        if (col.key === 'debeBs') return { ...formatNumCell(completeTotals.debeBs, lang), isBold: true };
        if (col.key === 'haberBs') return { ...formatNumCell(completeTotals.haberBs, lang), isBold: true };
        if (col.key === 'saldoUsd') return { ...formatNumCell(ledger.saldoFinalUsd, lang), isBold: true };
        if (col.key === 'saldoBs') return { ...formatNumCell(bookBs, lang), isBold: true };
        if (col.key === 'saldoHoyBs') return { ...formatNumCell(valBs, lang), isBold: true };
        return { text: '' };
      }),
    });
  }

  const extraMeta: PrintMetaItem[] = [
    { label: t.print.cuenta, value: cleanAccountName },
    { label: t.print.monedaOriginal, value: accountCurrency },
  ];
  if (source.originFilter !== 'todos') {
    extraMeta.push({
      label: t.print.filtroAplicado,
      value: useFiltered
        ? source.originFilter === 'movimientos'
          ? t.diario.movimientos
          : t.diario.ajustesTc
        : t.print.historialCompleto,
    });
  }

  return {
    reportId: 'mayor',
    title: t.print.reportNames.mayor,
    subtitle: `${cleanAccountName} (${accountCurrency})`,
    filename: buildPdfFilename(lang, 'mayor', source.gestion, cleanAccountName),
    meta: buildBaseMeta(
      source.gestion,
      ledger.tcUtilizado ?? source.tcValor,
      source.tcFecha,
      prefs,
      lang,
      extraMeta
    ),
    summaryBlocks: [
      {
        id: 'mayor-summary',
        title: t.print.resumenCuenta,
        columns: summaryFields.length >= 6 ? 6 : summaryFields.length >= 5 ? 5 : 4,
        fields: summaryFields,
      },
    ],
    sections: [
      {
        id: 'mayor-table',
        columns: tableCols,
        rows: bodyRows,
        footRows,
        emptyMessage: t.mayor.emptyRowsTitle,
      },
    ],
    callouts: [],
    notes:
      useFiltered && source.originFilter !== 'todos'
        ? [t.print.notaSaldosCompletos]
        : [],
  };
}

// ----------------------------------------------------------------------------
// 3 & 4 SHARED HIERARCHY HELPER (BALANCE & RESULTADOS)
// ----------------------------------------------------------------------------
function buildHierarchyColumns(
  accountLabel: string,
  currency: PrintReportPreferences['currency'],
  lang: Language
): PrintTableColumn[] {
  const t = translations[lang];
  const cols: PrintTableColumn[] = [
    { key: 'cuenta', label: accountLabel, align: 'left', widthHint: 'xl' },
  ];
  if (currency === 'Bs' || currency === 'both') {
    cols.push({
      key: 'montoBs',
      label: t.resultados.montoBs,
      align: 'right',
      numeric: true,
      widthHint: 'md',
    });
  }
  if (currency === 'USD' || currency === 'both') {
    cols.push({
      key: 'montoUsd',
      label: t.resultados.montoUsd,
      align: 'right',
      numeric: true,
      widthHint: 'md',
    });
  }
  return cols;
}

function makeMoneyCells(
  bs: number | null | undefined,
  usd: number | null | undefined,
  currency: PrintReportPreferences['currency'],
  lang: Language,
  bold = false
): PrintTableCell[] {
  const out: PrintTableCell[] = [];
  if (currency === 'Bs' || currency === 'both') {
    out.push({ ...formatNumCell(bs, lang), isBold: bold });
  }
  if (currency === 'USD' || currency === 'both') {
    out.push({ ...formatNumCell(usd, lang), isBold: bold });
  }
  return out;
}

function appendHierarchyRows(
  nodes: HierarchyNode[],
  currency: PrintReportPreferences['currency'],
  summarized: boolean,
  lang: Language,
  out: PrintTableRow[],
  depth = 0
): void {
  for (const node of nodes) {
    const hasChildren = Boolean(node.hijos && node.hijos.length > 0);
    const isGroup = hasChildren || node.esCuentaImputable === false;
    const label = resolveNodeLabel(node, lang);

    out.push({
      kind: isGroup ? 'group' : 'normal',
      cells: [
        { text: label, depth, isBold: isGroup },
        ...makeMoneyCells(node.montoBs, node.montoUsd, currency, lang, isGroup),
      ],
    });

    if (hasChildren && !summarized && node.hijos) {
      appendHierarchyRows(node.hijos, currency, summarized, lang, out, depth + 1);
    }
  }
}

// ----------------------------------------------------------------------------
// 3. BALANCE GENERAL
// ----------------------------------------------------------------------------
function buildBalanceDoc(
  source: Extract<PrintReportSource, { reportId: 'balance' }>,
  prefs: PrintReportPreferences,
  lang: Language
): BuiltPrintDocument {
  const t = translations[lang];
  const { data } = source;
  const summarized = prefs.hierarchyMode === 'summarized';
  const currency = prefs.currency;

  const ac = unwrapCategoryContainer(data.activosCorrientes || [], [
    'activo', 'activos', 'aktiva', 'activo corriente', 'activos corrientes', 'umlaufvermogen',
  ]);
  const anc = unwrapCategoryContainer(data.activosNoCorrientes || [], [
    'activo', 'activos', 'aktiva', 'activo no corriente', 'activos no corrientes', 'anlagevermogen',
  ]);
  const pc = unwrapCategoryContainer(data.pasivosCorrientes || [], [
    'pasivo', 'pasivos', 'passiva', 'fremdkapital', 'pasivo corriente', 'pasivos corrientes', 'kurzfristige verbindlichkeiten',
  ]);
  const pnc = unwrapCategoryContainer(data.pasivosNoCorrientes || [], [
    'pasivo', 'pasivos', 'passiva', 'fremdkapital', 'pasivo no corriente', 'pasivos no corrientes', 'langfristige verbindlichkeiten',
  ]);
  const pat = unwrapCategoryContainer(data.patrimonio || [], [
    'patrimonio', 'patrimonio neto', 'eigenkapital',
  ]);

  const cols = buildHierarchyColumns(t.balance.cuenta, currency, lang);
  const rows: PrintTableRow[] = [];

  const pushFullSpan = (kind: 'section' | 'subsection', title: string) => {
    rows.push({
      kind,
      colSpanFullText: title,
      cells: [{ text: title, isBold: true }],
    });
  };

  // ACTIVOS
  pushFullSpan('section', t.balance.activos);
  pushFullSpan('subsection', t.balance.activosCorrientes);
  appendHierarchyRows(ac, currency, summarized, lang, rows, 0);
  pushFullSpan('subsection', t.balance.activosNoCorrientes);
  appendHierarchyRows(anc, currency, summarized, lang, rows, 0);
  rows.push({
    kind: 'total',
    cells: [
      { text: t.balance.totalActivos, isBold: true },
      ...makeMoneyCells(data.totalActivosBs, data.totalActivosUsd, currency, lang, true),
    ],
  });

  // PASIVOS
  pushFullSpan('section', t.balance.pasivos);
  pushFullSpan('subsection', t.balance.pasivosCorrientes);
  appendHierarchyRows(pc, currency, summarized, lang, rows, 0);
  pushFullSpan('subsection', t.balance.pasivosNoCorrientes);
  appendHierarchyRows(pnc, currency, summarized, lang, rows, 0);
  rows.push({
    kind: 'total',
    cells: [
      { text: t.balance.totalPasivos, isBold: true },
      ...makeMoneyCells(data.totalPasivosBs, data.totalPasivosUsd, currency, lang, true),
    ],
  });

  // PATRIMONIO
  pushFullSpan('section', t.balance.patrimonioSection);
  appendHierarchyRows(pat, currency, summarized, lang, rows, 0);

  if (data.resultadosPorGestion && data.resultadosPorGestion.length > 0) {
    if (summarized) {
      const totalResBs = round2(
        data.resultadosPorGestion.reduce((s, r) => s + (r.montoBs ?? 0), 0)
      );
      const totalResUsd = round2(
        data.resultadosPorGestion.reduce((s, r) => s + (r.montoUsd ?? 0), 0)
      );
      rows.push({
        kind: 'group',
        cells: [
          { text: t.balance.resultadosPorGestion, isBold: true },
          ...makeMoneyCells(totalResBs, totalResUsd, currency, lang, true),
        ],
      });
    } else {
      pushFullSpan('subsection', t.balance.resultadosPorGestion);
      for (const item of data.resultadosPorGestion) {
        rows.push({
          kind: 'normal',
          cells: [
            { text: formatGestionLabel(item.gestion) || item.gestion, depth: 1 },
            ...makeMoneyCells(item.montoBs, item.montoUsd, currency, lang, false),
          ],
        });
      }
    }
  }

  rows.push({
    kind: 'total',
    cells: [
      { text: t.balance.totalPatrimonio, isBold: true },
      ...makeMoneyCells(data.totalPatrimonioBs, data.totalPatrimonioUsd, currency, lang, true),
    ],
  });

  const totalPasivosPatrimonioBs =
    data.totalPasivosPatrimonioBs !== undefined && data.totalPasivosPatrimonioBs !== null
      ? data.totalPasivosPatrimonioBs
      : data.totalPasivosBs !== null &&
          data.totalPasivosBs !== undefined &&
          data.totalPatrimonioBs !== null &&
          data.totalPatrimonioBs !== undefined
        ? round2(data.totalPasivosBs + data.totalPatrimonioBs)
        : null;

  const totalPasivosPatrimonioUsd =
    data.totalPasivosPatrimonioUsd !== undefined && data.totalPasivosPatrimonioUsd !== null
      ? data.totalPasivosPatrimonioUsd
      : data.totalPasivosUsd !== null &&
          data.totalPasivosUsd !== undefined &&
          data.totalPatrimonioUsd !== null &&
          data.totalPatrimonioUsd !== undefined
        ? round2(data.totalPasivosUsd + data.totalPatrimonioUsd)
        : null;

  rows.push({
    kind: 'grandTotal',
    cells: [
      { text: t.balance.totalPasivosPatrimonio, isBold: true },
      ...makeMoneyCells(totalPasivosPatrimonioBs, totalPasivosPatrimonioUsd, currency, lang, true),
    ],
  });

  const diferenciaCuadreBs =
    data.diferenciaCuadreBs !== undefined && data.diferenciaCuadreBs !== null
      ? data.diferenciaCuadreBs
      : data.totalActivosBs !== null &&
          data.totalActivosBs !== undefined &&
          totalPasivosPatrimonioBs !== null
        ? round2(data.totalActivosBs - totalPasivosPatrimonioBs)
        : null;

  const diferenciaCuadreUsd =
    data.diferenciaCuadreUsd !== undefined && data.diferenciaCuadreUsd !== null
      ? data.diferenciaCuadreUsd
      : data.totalActivosUsd !== null &&
          data.totalActivosUsd !== undefined &&
          totalPasivosPatrimonioUsd !== null
        ? round2(data.totalActivosUsd - totalPasivosPatrimonioUsd)
        : null;

  const effectiveRealDiffBs =
    data.diferenciaContableRealBs !== undefined && data.diferenciaContableRealBs !== null
      ? data.diferenciaContableRealBs
      : diferenciaCuadreBs;
  const hasRealDiscrepancy =
    effectiveRealDiffBs !== null && Math.abs(effectiveRealDiffBs) >= 0.01;

  const calloutValues: PrintCallout['values'] = [];
  if ((currency === 'Bs' || currency === 'both') && diferenciaCuadreBs !== null) {
    calloutValues.push({
      currency: 'Bs',
      text: `${formatAmount(diferenciaCuadreBs, lang)} Bs`,
      isNegative: diferenciaCuadreBs < -0.004,
    });
  }
  if ((currency === 'USD' || currency === 'both') && diferenciaCuadreUsd !== null) {
    calloutValues.push({
      currency: 'USD',
      text: `${formatAmount(diferenciaCuadreUsd, lang)} USD`,
      isNegative: diferenciaCuadreUsd < -0.004,
    });
  }

  const effectiveTc = data.tcUtilizado ?? source.tcValor;

  return {
    reportId: 'balance',
    title: t.print.reportNames.balance,
    subtitle: summarized ? t.print.resumido : undefined,
    filename: buildPdfFilename(lang, 'balance', source.gestion),
    meta: buildBaseMeta(source.gestion, effectiveTc, source.tcFecha, prefs, lang, [
      { label: t.print.estructura, value: summarized ? t.print.resumido : t.print.expandido },
    ]),
    summaryBlocks: [],
    sections: [
      {
        id: 'balance-table',
        columns: cols,
        rows,
        emptyMessage: t.balance.emptyTitle,
      },
    ],
    callouts:
      calloutValues.length > 0
        ? [
            {
              id: 'diferencia-cuadre',
              label: t.balance.diferenciaCuadre,
              values: calloutValues,
              isWarning: hasRealDiscrepancy,
            },
          ]
        : [],
    notes: [],
  };
}

// ----------------------------------------------------------------------------
// 4. ESTADO DE RESULTADOS
// ----------------------------------------------------------------------------
function buildResultadosDoc(
  source: Extract<PrintReportSource, { reportId: 'resultados' }>,
  prefs: PrintReportPreferences,
  lang: Language
): BuiltPrintDocument {
  const t = translations[lang];
  const { data } = source;
  const summarized = prefs.hierarchyMode === 'summarized';
  const currency = prefs.currency;

  const ingresos = unwrapCategoryContainer(data.ingresos || [], [
    'ingreso', 'ingresos', 'ertrag', 'ertrage',
  ]);
  const gastos = unwrapCategoryContainer(data.gastos || [], [
    'gasto', 'gastos', 'egreso', 'egresos', 'aufwand', 'aufwendungen',
  ]);

  const cols = buildHierarchyColumns(t.resultados.cuenta, currency, lang);
  const rows: PrintTableRow[] = [];

  rows.push({
    kind: 'section',
    colSpanFullText: t.resultados.ingresos,
    cells: [{ text: t.resultados.ingresos, isBold: true }],
  });
  appendHierarchyRows(ingresos, currency, summarized, lang, rows, 0);
  rows.push({
    kind: 'subtotal',
    cells: [
      { text: t.resultados.totalIngresos, isBold: true },
      ...makeMoneyCells(data.totalIngresosBs, data.totalIngresosUsd, currency, lang, true),
    ],
  });

  rows.push({
    kind: 'section',
    colSpanFullText: t.resultados.gastos,
    cells: [{ text: t.resultados.gastos, isBold: true }],
  });
  appendHierarchyRows(gastos, currency, summarized, lang, rows, 0);
  rows.push({
    kind: 'subtotal',
    cells: [
      { text: t.resultados.totalGastos, isBold: true },
      ...makeMoneyCells(data.totalGastosBs, data.totalGastosUsd, currency, lang, true),
    ],
  });

  const resultLabel = isAllGestiones(source.gestion)
    ? t.resultados.resultadoAcumulado
    : t.resultados.resultadoFinal;

  rows.push({
    kind: 'grandTotal',
    cells: [
      { text: resultLabel, isBold: true },
      ...makeMoneyCells(data.resultadoBs, data.resultadoUsd, currency, lang, true),
    ],
  });

  const hasHistoricalReg =
    (data.regularizacionHistoricaBs !== undefined &&
      data.regularizacionHistoricaBs !== null &&
      Math.abs(data.regularizacionHistoricaBs) >= 0.005) ||
    (data.regularizacionHistoricaDebeBs !== undefined &&
      data.regularizacionHistoricaDebeBs !== null &&
      Math.abs(data.regularizacionHistoricaDebeBs) >= 0.005) ||
    (data.regularizacionHistoricaHaberBs !== undefined &&
      data.regularizacionHistoricaHaberBs !== null &&
      Math.abs(data.regularizacionHistoricaHaberBs) >= 0.005);

  const callouts: PrintCallout[] = [];
  if (hasHistoricalReg) {
    const regVals: PrintCallout['values'] = [];
    if (currency === 'Bs' || currency === 'both') {
      regVals.push({
        currency: 'Bs',
        text: `${formatAmount(data.regularizacionHistoricaBs ?? 0, lang)} Bs`,
        isNegative: (data.regularizacionHistoricaBs ?? 0) < -0.004,
      });
    }
    if (currency === 'USD' || currency === 'both') {
      regVals.push({
        currency: 'USD',
        text: `${formatAmount(data.regularizacionHistoricaUsd ?? 0, lang)} USD`,
        isNegative: (data.regularizacionHistoricaUsd ?? 0) < -0.004,
      });
    }
    callouts.push({
      id: 'reg-historica',
      label: t.resultados.regularizacionHistorica,
      hint: t.resultados.regularizacionHistoricaHint,
      values: regVals,
    });
  }

  return {
    reportId: 'resultados',
    title: t.print.reportNames.resultados,
    subtitle: summarized ? t.print.resumido : undefined,
    filename: buildPdfFilename(lang, 'resultados', source.gestion),
    meta: buildBaseMeta(
      source.gestion,
      data.tcUtilizado ?? source.tcValor,
      source.tcFecha,
      prefs,
      lang,
      [{ label: t.print.estructura, value: summarized ? t.print.resumido : t.print.expandido }]
    ),
    summaryBlocks: [],
    sections: [
      {
        id: 'resultados-table',
        columns: cols,
        rows,
        emptyMessage: t.resultados.emptyTitle,
      },
    ],
    callouts,
    notes: [],
  };
}

// ----------------------------------------------------------------------------
// 5. BALANCE DE COMPROBACIÓN
// ----------------------------------------------------------------------------
function buildComprobacionDoc(
  source: Extract<PrintReportSource, { reportId: 'comprobacion' }>,
  prefs: PrintReportPreferences,
  lang: Language
): BuiltPrintDocument {
  const t = translations[lang];
  const { data } = source;
  const cols = resolveEffectiveColumns('comprobacion', prefs, lang);
  const tableCols: PrintTableColumn[] = cols.map((c) => ({
    key: c.key,
    label: c.label,
    align: c.align,
    numeric: c.numeric,
    widthHint: c.key === 'cuenta' ? 'xl' : 'md',
  }));

  const getLabel = (r: TrialBalanceRow) => {
    const raw =
      lang === 'de'
        ? (r.nombreDe && r.nombreDe.trim()) || (r.nombreEs && r.nombreEs.trim()) || r.nombre
        : (r.nombreEs && r.nombreEs.trim()) || r.nombre || (r.nombreDe && r.nombreDe.trim()) || '';
    return stripAccountCodePrefix(raw, r.codigo, r.cuentaId) || raw;
  };

  const bodyRows: PrintTableRow[] = data.filas.map((row) => ({
    kind: 'normal',
    cells: cols.map((col) => {
      if (col.key === 'cuenta') return { text: getLabel(row) };
      const val = row[col.key as keyof TrialBalanceRow] as number | undefined;
      return formatNumCell(val, lang);
    }),
  }));

  const footRows: PrintTableRow[] = [];
  if (data.filas.length > 0) {
    const totalMap: Record<string, number> = {
      debeBs: data.totalDebeBs,
      haberBs: data.totalHaberBs,
      saldoDeudorBs: data.totalSaldoDeudorBs,
      saldoAcreedorBs: data.totalSaldoAcreedorBs,
      debeUsd: data.totalDebeUsd,
      haberUsd: data.totalHaberUsd,
      saldoDeudorUsd: data.totalSaldoDeudorUsd,
      saldoAcreedorUsd: data.totalSaldoAcreedorUsd,
    };

    footRows.push({
      kind: 'total',
      cells: cols.map((col, idx) => {
        if (idx === 0) return { text: t.diario.totales, isBold: true };
        return { ...formatNumCell(totalMap[col.key], lang), isBold: true };
      }),
    });

    const diffDebeHaberBs = round2(data.totalDebeBs - data.totalHaberBs);
    const diffDeudorAcreedorBs = round2(data.totalSaldoDeudorBs - data.totalSaldoAcreedorBs);
    const diffDebeHaberUsd = round2(data.totalDebeUsd - data.totalHaberUsd);
    const diffDeudorAcreedorUsd = round2(data.totalSaldoDeudorUsd - data.totalSaldoAcreedorUsd);

    footRows.push({
      kind: 'subtotal',
      cells: cols.map((col, idx) => {
        if (idx === 0) return { text: t.excel.diferencia, isBold: true };
        if (col.key === 'debeBs') return { ...formatNumCell(diffDebeHaberBs, lang), isBold: true };
        if (col.key === 'saldoDeudorBs') return { ...formatNumCell(diffDeudorAcreedorBs, lang), isBold: true };
        if (col.key === 'debeUsd') return { ...formatNumCell(diffDebeHaberUsd, lang), isBold: true };
        if (col.key === 'saldoDeudorUsd') return { ...formatNumCell(diffDeudorAcreedorUsd, lang), isBold: true };
        return { text: '' };
      }),
    });
  }

  return {
    reportId: 'comprobacion',
    title: t.print.reportNames.comprobacion,
    filename: buildPdfFilename(lang, 'comprobacion', source.gestion),
    meta: buildBaseMeta(source.gestion, source.tcValor, source.tcFecha, prefs, lang),
    summaryBlocks: [],
    sections: [
      {
        id: 'comprobacion-table',
        columns: tableCols,
        rows: bodyRows,
        footRows,
        emptyMessage: t.reportes.sinDatosOficiales,
      },
    ],
    callouts: [],
    notes: [],
  };
}

// ----------------------------------------------------------------------------
// 6. RESULTADOS MENSUALES
// ----------------------------------------------------------------------------
function buildMensualesDoc(
  source: Extract<PrintReportSource, { reportId: 'mensuales' }>,
  prefs: PrintReportPreferences,
  lang: Language
): BuiltPrintDocument {
  const t = translations[lang];
  const { data, rows } = source;
  const cols = resolveEffectiveColumns('mensuales', prefs, lang);
  const tableCols: PrintTableColumn[] = cols.map((c) => ({
    key: c.key,
    label: c.label,
    align: c.align,
    numeric: c.numeric,
    widthHint: c.key === 'mes' ? 'sm' : 'md',
  }));

  const allMode = isAllGestiones(source.gestion);
  const distinctYears = new Set(rows.map((r) => r.mes.slice(0, 4)).filter((y) => /^\d{4}$/.test(y)));
  const showAnnualSubtotals = allMode && distinctYears.size > 1;

  const bodyRows: PrintTableRow[] = [];
  let currentYear = '';
  let yr = { ingresosBs: 0, gastosBs: 0, resultadoBs: 0, ingresosUsd: 0, gastosUsd: 0, resultadoUsd: 0 };

  const flushYear = () => {
    if (!showAnnualSubtotals || !currentYear) return;
    bodyRows.push({
      kind: 'subtotal',
      cells: cols.map((col, idx) => {
        if (idx === 0) return { text: `${t.excel.subtotalAnual} ${currentYear}`, isBold: true };
        const val = yr[col.key as keyof typeof yr];
        return { ...formatNumCell(round2(val), lang), isBold: true };
      }),
    });
    yr = { ingresosBs: 0, gastosBs: 0, resultadoBs: 0, ingresosUsd: 0, gastosUsd: 0, resultadoUsd: 0 };
  };

  for (const r of rows) {
    const rowYr = r.mes.slice(0, 4);
    if (showAnnualSubtotals && currentYear && rowYr !== currentYear) {
      flushYear();
    }
    currentYear = rowYr;

    bodyRows.push({
      kind: 'normal',
      cells: cols.map((col) => {
        if (col.key === 'mes') return { text: r.mes };
        const val = r[col.key as keyof MonthlyResultRow] as number;
        const cell = formatNumCell(val, lang);
        if (col.key === 'resultadoBs' || col.key === 'resultadoUsd') cell.isBold = true;
        return cell;
      }),
    });

    yr.ingresosBs += r.ingresosBs;
    yr.gastosBs += r.gastosBs;
    yr.resultadoBs += r.resultadoBs;
    yr.ingresosUsd += r.ingresosUsd;
    yr.gastosUsd += r.gastosUsd;
    yr.resultadoUsd += r.resultadoUsd;
  }
  if (showAnnualSubtotals && currentYear) {
    flushYear();
  }

  const footRows: PrintTableRow[] = [];
  if (rows.length > 0) {
    const totMap: Record<string, number> = {
      ingresosBs: data.totalIngresosBs,
      gastosBs: data.totalGastosBs,
      resultadoBs: data.totalResultadoBs,
      ingresosUsd: data.totalIngresosUsd,
      gastosUsd: data.totalGastosUsd,
      resultadoUsd: data.totalResultadoUsd,
    };
    footRows.push({
      kind: 'grandTotal',
      cells: cols.map((col, idx) => {
        if (idx === 0) return { text: t.diario.totales, isBold: true };
        return { ...formatNumCell(totMap[col.key], lang), isBold: true };
      }),
    });
  }

  const callouts: PrintCallout[] = [];
  if (
    data.regularizacionHistoricaBs !== undefined &&
    data.regularizacionHistoricaBs !== null &&
    Math.abs(data.regularizacionHistoricaBs) >= 0.005
  ) {
    const vals: PrintCallout['values'] = [];
    if (prefs.currency === 'Bs' || prefs.currency === 'both') {
      vals.push({
        currency: 'Bs',
        text: `${formatAmount(data.regularizacionHistoricaBs, lang)} Bs`,
        isNegative: data.regularizacionHistoricaBs < -0.004,
      });
    }
    if (prefs.currency === 'USD' || prefs.currency === 'both') {
      vals.push({
        currency: 'USD',
        text: `${formatAmount(data.regularizacionHistoricaUsd ?? 0, lang)} USD`,
        isNegative: (data.regularizacionHistoricaUsd ?? 0) < -0.004,
      });
    }
    callouts.push({
      id: 'mensuales-reg',
      label: t.excel.regularizacionImportacion,
      values: vals,
    });
  }

  return {
    reportId: 'mensuales',
    title: t.print.reportNames.mensuales,
    filename: buildPdfFilename(lang, 'mensuales', source.gestion),
    meta: buildBaseMeta(source.gestion, source.tcValor, source.tcFecha, prefs, lang),
    summaryBlocks: [],
    sections: [
      {
        id: 'mensuales-table',
        columns: tableCols,
        rows: bodyRows,
        footRows,
        emptyMessage: t.reportes.sinDatosOficiales,
      },
    ],
    callouts,
    notes: [],
  };
}

// ----------------------------------------------------------------------------
// 7. 10% A IGLESIA
// ----------------------------------------------------------------------------
function buildIglesiaDoc(
  source: Extract<PrintReportSource, { reportId: 'iglesia' }>,
  prefs: PrintReportPreferences,
  lang: Language
): BuiltPrintDocument {
  const t = translations[lang];
  const { moduleData, records } = source;
  const currency = prefs.currency;
  const summary = moduleData.summary;

  const summaryBlocks: PrintSummaryBlock[] = [];
  if (
    moduleData.saldoHistoricoBs !== null ||
    moduleData.pendienteGestionBs !== null ||
    moduleData.totalPendienteBs !== null
  ) {
    const activeLbl = formatGestionLabel(moduleData.activeGestionId || '');
    const fmtPair = (bs: number | null | undefined, usd: number | null | undefined) => {
      if (currency === 'USD') {
        return { value: formatMoneyWithUnit(usd, 'USD', lang), isNegative: (usd ?? 0) < -0.004 };
      }
      return {
        value: formatMoneyWithUnit(bs, 'Bs', lang),
        secondaryValue:
          currency === 'both' && usd !== null && usd !== undefined
            ? formatMoneyWithUnit(usd, 'USD', lang)
            : undefined,
        isNegative: (bs ?? 0) < -0.004,
      };
    };

    summaryBlocks.push({
      id: 'iglesia-pending',
      columns: 3,
      fields: [
        {
          label: t.iglesia.saldoHistorico,
          ...fmtPair(moduleData.saldoHistoricoBs, moduleData.saldoHistoricoUsd),
        },
        {
          label: `${t.iglesia.pendienteGestion}${activeLbl ? ` (${activeLbl})` : ''}`,
          ...fmtPair(moduleData.pendienteGestionBs, moduleData.pendienteGestionUsd),
        },
        {
          label: t.iglesia.totalPendiente,
          ...fmtPair(moduleData.totalPendienteBs, moduleData.totalPendienteUsd),
          isEmphasis: true,
        },
      ],
    });
  }

  const sections: PrintTableSection[] = [];

  if (summary) {
    const summaryCols = buildHierarchyColumns(t.excel.concepto, currency, lang);
    const sumRows: PrintTableRow[] = [];
    const pushSumRow = (
      label: string,
      bs: number | null | undefined,
      usd: number | null | undefined,
      kind: PrintTableRowKind = 'normal'
    ) => {
      sumRows.push({
        kind,
        cells: [
          { text: label, isBold: kind === 'total' || kind === 'subtotal', isMuted: kind === 'muted' },
          ...makeMoneyCells(
            bs,
            usd,
            currency,
            lang,
            kind === 'total' || kind === 'subtotal'
          ),
        ],
      });
    };

    if (moduleData.isHistoricalGestion) {
      pushSumRow(
        t.iglesia.calculadoHistorico,
        summary.calculadoHistoricoBs ?? summary.deboEntregarBs ?? summary.diezmoCalculadoBs ?? summary.baseCalculoBs,
        summary.calculadoHistoricoUsd ?? summary.deboEntregarUsd ?? summary.diezmoCalculadoUsd ?? summary.baseCalculoUsd
      );
      pushSumRow(t.iglesia.reconocidoHistorico, summary.reconocidoHistoricoBs, summary.reconocidoHistoricoUsd);
      pushSumRow(t.iglesia.diferenciaRedondeo, summary.diferenciaRedondeoBs, summary.diferenciaRedondeoUsd, 'muted');
      pushSumRow(
        t.iglesia.pagadoEfectivo,
        summary.pagadoEfectivoBs ?? summary.entregadoBs ?? summary.aportadoBs,
        summary.pagadoEfectivoUsd ?? summary.entregadoUsd ?? summary.aportadoUsd
      );
      const transBs = summary.transferidoPasivoBs ?? moduleData.transferredToLiabilityBs ?? 0;
      const transUsd = summary.transferidoPasivoUsd ?? moduleData.transferredToLiabilityUsd ?? 0;
      if (Math.abs(transBs) >= 0.005 || Math.abs(transUsd) >= 0.005) {
        pushSumRow(t.iglesia.transferidoPasivo, transBs, transUsd);
      }
      pushSumRow(
        t.iglesia.pendiente,
        summary.pendienteBs ?? summary.quedaPorEntregarBs,
        summary.pendienteUsd ?? summary.quedaPorEntregarUsd,
        'total'
      );
    } else {
      pushSumRow(t.iglesia.ingresosSujetos, summary.ingresosSujetosBs, summary.ingresosSujetosUsd);
      pushSumRow(t.iglesia.descuentosBase, summary.descuentosBaseBs ?? 0, summary.descuentosBaseUsd ?? 0);
      pushSumRow(t.iglesia.baseCalculo, summary.baseCalculoBs, summary.baseCalculoUsd, 'subtotal');
      pushSumRow(
        t.iglesia.deboEntregar,
        summary.deboEntregarBs ?? summary.diezmoCalculadoBs,
        summary.deboEntregarUsd ?? summary.diezmoCalculadoUsd
      );
      const ajusteAntBs = summary.ajusteGestionesAnterioresBs ?? 0;
      const ajusteAntUsd = summary.ajusteGestionesAnterioresUsd ?? 0;
      if (Math.abs(ajusteAntBs) >= 0.005 || Math.abs(ajusteAntUsd) >= 0.005) {
        pushSumRow(t.iglesia.ajusteGestionesAnteriores, ajusteAntBs, ajusteAntUsd);
      }
      pushSumRow(
        t.iglesia.entregado,
        summary.entregadoBs ?? summary.aportadoBs ?? summary.pagadoEfectivoBs,
        summary.entregadoUsd ?? summary.aportadoUsd ?? summary.pagadoEfectivoUsd
      );
      const transBs = summary.transferidoPasivoBs ?? moduleData.transferredToLiabilityBs ?? 0;
      const transUsd = summary.transferidoPasivoUsd ?? moduleData.transferredToLiabilityUsd ?? 0;
      if (Math.abs(transBs) >= 0.005 || Math.abs(transUsd) >= 0.005) {
        pushSumRow(t.iglesia.transferidoPasivo, transBs, transUsd);
      }
      pushSumRow(
        t.iglesia.quedaPorEntregar,
        summary.quedaPorEntregarBs ?? summary.pendienteBs,
        summary.quedaPorEntregarUsd ?? summary.pendienteUsd,
        'total'
      );
      const saldoFavorBs = summary.saldoFavorBs ?? 0;
      const saldoFavorUsd = summary.saldoFavorUsd ?? 0;
      if (saldoFavorBs >= 0.005 || saldoFavorUsd >= 0.005) {
        pushSumRow(t.iglesia.saldoFavor, saldoFavorBs, saldoFavorUsd, 'subtotal');
      }
      const pagosAntBs = summary.pagosAnterioresBs ?? moduleData.priorPaymentsBs ?? 0;
      const pagosAntUsd = summary.pagosAnterioresUsd ?? moduleData.priorPaymentsUsd ?? 0;
      if (pagosAntBs > 0 || pagosAntUsd > 0) {
        pushSumRow(t.iglesia.pagosAnteriores, pagosAntBs, pagosAntUsd, 'muted');
      }
    }

    const summaryGestionLbl = formatGestionLabel(
      moduleData.effectiveSummaryGestion || source.gestion
    );
    sections.push({
      id: 'iglesia-summary',
      title: summaryGestionLbl
        ? `${t.iglesia.detalleGestion} ${summaryGestionLbl}`
        : t.print.resumenCalculo,
      columns: summaryCols,
      rows: sumRows,
    });
  }

  // Obligations table
  if (moduleData.obligations.length > 0) {
    const oblCols: PrintTableColumn[] = [
      { key: 'periodo', label: t.iglesia.periodo, align: 'left', widthHint: 'lg' },
      ...(currency === 'Bs' || currency === 'both'
        ? [
            { key: 'reconocido', label: `${t.iglesia.reconocidoCol} Bs`, align: 'right' as const, numeric: true, widthHint: 'md' as const },
            { key: 'pagado', label: `${t.iglesia.pagadoCol} Bs`, align: 'right' as const, numeric: true, widthHint: 'md' as const },
            { key: 'pendienteBs', label: `${t.iglesia.pendiente} Bs`, align: 'right' as const, numeric: true, widthHint: 'md' as const },
          ]
        : []),
      ...(currency === 'USD' || currency === 'both'
        ? [
            { key: 'pendienteUsd', label: `${t.iglesia.pendiente} USD`, align: 'right' as const, numeric: true, widthHint: 'md' as const },
          ]
        : []),
    ];

    const fmtOblLabel = (o: ChurchObligationItem) =>
      o.nombre ||
      o.periodo ||
      o.concepto ||
      (o.anio ? String(o.anio) : undefined) ||
      (o.gestion ? formatGestionLabel(o.gestion) : undefined) ||
      o.gestionId ||
      t.common.noData;

    const oblRows: PrintTableRow[] = moduleData.obligations.map((obl) => {
      const pendingBs = obl.pendienteBs ?? obl.montoBs ?? 0;
      const recognizedBs =
        obl.reconocidoBs ??
        obl.montoBs ??
        (obl.pendienteBs !== null && obl.pendienteBs !== undefined
          ? round2((obl.pagadoBs ?? 0) + obl.pendienteBs)
          : obl.calculadoBs ?? null);
      const pendingUsd =
        source.tcValor && source.tcValor > 0
          ? Math.abs(pendingBs) < 0.005
            ? 0
            : round2(pendingBs / source.tcValor)
          : obl.pendienteUsd ?? obl.montoUsd;

      const cells: PrintTableCell[] = [{ text: fmtOblLabel(obl) }];
      if (currency === 'Bs' || currency === 'both') {
        cells.push(formatNumCell(recognizedBs, lang));
        cells.push(formatNumCell(obl.pagadoBs ?? 0, lang));
        cells.push({ ...formatNumCell(pendingBs, lang), isBold: true });
      }
      if (currency === 'USD' || currency === 'both') {
        cells.push({ ...formatNumCell(pendingUsd, lang), isBold: true });
      }
      return { kind: 'normal', cells };
    });

    sections.push({
      id: 'iglesia-obligations',
      title: `${t.print.obligacionesAnteriores} (${moduleData.obligations.length})`,
      columns: oblCols,
      rows: oblRows,
    });
  }

  // Records history table
  if (records.length > 0) {
    const recCols: PrintTableColumn[] = [
      { key: 'fecha', label: t.iglesia.fecha, align: 'left', widthHint: 'sm' },
      { key: 'tipo', label: t.iglesia.categoria, align: 'left', widthHint: 'md' },
      { key: 'concepto', label: t.excel.concepto, align: 'left', widthHint: 'xl' },
      ...(currency === 'Bs' || currency === 'both'
        ? [{ key: 'bs', label: 'Bs', align: 'right' as const, numeric: true, widthHint: 'md' as const }]
        : []),
      ...(currency === 'USD' || currency === 'both'
        ? [{ key: 'usd', label: 'USD', align: 'right' as const, numeric: true, widthHint: 'md' as const }]
        : []),
    ];

    const recRows: PrintTableRow[] = records.map((rec) => {
      const catKey = rec.categoria || 'otro';
      const catLabel = t.iglesia.categorias[catKey] || rec.tipo || t.iglesia.categorias.otro;
      const cells: PrintTableCell[] = [
        { text: formatDateDDMMYYYY(rec.fecha) },
        { text: catLabel },
        { text: rec.concepto || rec.glosa || t.common.noData },
      ];
      if (currency === 'Bs' || currency === 'both') cells.push(formatNumCell(rec.montoBs, lang));
      if (currency === 'USD' || currency === 'both') cells.push(formatNumCell(rec.montoUsd, lang));
      return { kind: 'normal', cells };
    });

    sections.push({
      id: 'iglesia-records',
      title: `${t.print.historialRegistros} (${records.length})`,
      columns: recCols,
      rows: recRows,
    });
  }

  return {
    reportId: 'iglesia',
    title: t.print.reportNames.iglesia,
    filename: buildPdfFilename(lang, 'iglesia', source.gestion),
    meta: buildBaseMeta(source.gestion, source.tcValor, source.tcFecha, prefs, lang),
    summaryBlocks,
    sections,
    callouts: [],
    notes: [],
  };
}

// ----------------------------------------------------------------------------
// 8. CONCILIACIÓN BANCARIA
// ----------------------------------------------------------------------------
function buildConciliacionDoc(
  source: Extract<PrintReportSource, { reportId: 'conciliacion' }>,
  prefs: PrintReportPreferences,
  lang: Language
): BuiltPrintDocument {
  const t = translations[lang];
  const accountsByKey = buildAccountLookup(source.accounts);
  const { conciliacion: c, detalles, moneda } = source;

  const acc =
    (c.cuentaId ? accountsByKey.get(c.cuentaId) : undefined) ||
    (c.cuentaCodigo ? accountsByKey.get(c.cuentaCodigo) : undefined);
  const cleanAccountName = acc
    ? stripAccountCodePrefix(getAccountDisplayName(acc, lang), acc.codigo, acc.id) ||
      getAccountDisplayName(acc, lang)
    : stripAccountCodePrefix(c.cuentaNombre || '', c.cuentaCodigo, c.cuentaId) ||
      c.cuentaNombre ||
      t.common.noData;

  const desde = c.fechaDesde ? formatDateDDMMYYYY(c.fechaDesde) : '';
  const hasta = c.fechaHasta || c.fechaCorte || c.fecha;
  const hastaStr = hasta ? formatDateDDMMYYYY(hasta) : '';
  const periodLabel =
    desde && hastaStr ? `${desde} - ${hastaStr}` : hastaStr || desde || t.common.noData;

  const requiredRows = detalles.filter((d) => d.requerido !== false);
  const verifiedCount = requiredRows.filter((d) => Boolean(d.verificado)).length;
  const statusLabel = source.closed ? t.conciliacion.cerrada : t.conciliacion.abierta;
  const isDiffZero = source.diferencia !== null && Math.abs(source.diferencia) < 0.005;

  const gestionDisplay = c.gestion || (c.fechaHasta || '').slice(0, 4);

  const summaryBlocks: PrintSummaryBlock[] = [
    {
      id: 'conc-summary',
      title: t.print.resumenConciliacion,
      columns: 4,
      fields: [
        {
          label: t.conciliacion.saldoInicial,
          value: formatMoneyWithUnit(source.saldoInicial, moneda, lang),
          isNegative: source.saldoInicial < -0.004,
        },
        {
          label: t.conciliacion.saldoLibros,
          value: formatMoneyWithUnit(source.saldoLibros, moneda, lang),
          isNegative: source.saldoLibros < -0.004,
          isEmphasis: true,
        },
        {
          label: t.conciliacion.saldoBanco,
          value: formatMoneyWithUnit(source.saldoBanco, moneda, lang),
          isNegative: (source.saldoBanco ?? 0) < -0.004,
          isEmphasis: true,
        },
        {
          label: t.conciliacion.diferencia,
          value: formatMoneyWithUnit(source.diferencia, moneda, lang),
          secondaryValue:
            source.diferencia !== null
              ? isDiffZero
                ? t.conciliacion.diferenciaCero
                : t.conciliacion.diferenciaPendiente
              : undefined,
          isNegative: (source.diferencia ?? 0) < -0.004,
          isAlert: source.diferencia !== null && !isDiffZero,
          isEmphasis: true,
        },
        {
          label: t.conciliacion.estado,
          value: statusLabel,
        },
        {
          label: t.conciliacion.progresoVerificacion,
          value: `${verifiedCount} / ${requiredRows.length}`,
        },
      ],
    },
  ];

  const sections: PrintTableSection[] = [];
  if (prefs.conciliacionMode === 'complete') {
    const cols = resolveEffectiveColumns('conciliacion', prefs, lang);
    const tableCols: PrintTableColumn[] = cols.map((col) => ({
      key: col.key,
      label:
        col.key === 'debe' || col.key === 'haber' || col.key === 'saldoAcumulado'
          ? `${col.label} (${moneda})`
          : col.label,
      align: col.align,
      numeric: col.numeric,
      widthHint: colWidthHintForKey(col.key),
    }));

    let totDebe = 0;
    let totHaber = 0;
    const bodyRows: PrintTableRow[] = [
      {
        kind: 'opening',
        cells: cols.map((col, idx) => {
          if (idx === 0) return { text: desde || '—' };
          if (col.key === 'glosa1' || (idx === 1 && !cols.some((cl) => cl.key === 'glosa1'))) {
            return { text: t.conciliacion.saldoInicial, isBold: true };
          }
          if (col.key === 'saldoAcumulado') {
            return { ...formatNumCell(source.saldoInicial, lang), isBold: true };
          }
          return { text: '' };
        }),
      },
    ];

    for (const d of detalles) {
      totDebe += d.debe ?? 0;
      totHaber += d.haber ?? 0;
      bodyRows.push({
        kind: 'normal',
        cells: cols.map((col) => {
          switch (col.key) {
            case 'fecha':
              return { text: formatDateDDMMYYYY(d.fecha) };
            case 'glosa1':
              return { text: d.glosa1 || d.glosa || '' };
            case 'glosa2':
              return { text: d.glosa2 || '', isMuted: true };
            case 'debe':
              return formatNumCell(d.debe, lang);
            case 'haber':
              return formatNumCell(d.haber, lang);
            case 'saldoAcumulado':
              return { ...formatNumCell(d.saldoAcumulado, lang), isBold: true };
            case 'estado':
              return {
                text: d.verificado ? t.conciliacion.verificado : t.conciliacion.pendiente,
                isBold: Boolean(d.verificado),
                isMuted: !d.verificado,
              };
            default:
              return { text: '' };
          }
        }),
      });
    }

    const footRows: PrintTableRow[] = [
      {
        kind: 'total',
        cells: cols.map((col, idx) => {
          if (idx === 0) return { text: t.diario.totales, isBold: true };
          if (col.key === 'debe') return { ...formatNumCell(round2(totDebe), lang), isBold: true };
          if (col.key === 'haber') return { ...formatNumCell(round2(totHaber), lang), isBold: true };
          if (col.key === 'saldoAcumulado') {
            return { ...formatNumCell(source.saldoLibros, lang), isBold: true };
          }
          return { text: '' };
        }),
      },
    ];

    sections.push({
      id: 'conc-movements',
      title: t.conciliacion.detalleTitle,
      columns: tableCols,
      rows: bodyRows,
      footRows,
      emptyMessage: t.conciliacion.sinDetalle,
    });
  }

  const notes: string[] = [];
  if (c.observacion && c.observacion.trim()) {
    notes.push(`${t.conciliacion.observacion}: ${c.observacion.trim()}`);
  }
  if (moneda === 'USD') {
    notes.push(t.conciliacion.exclusionAjusteTc);
  }

  return {
    reportId: 'conciliacion',
    title: t.print.reportNames.conciliacion,
    subtitle: `${cleanAccountName} (${moneda}) · ${periodLabel}`,
    filename: buildPdfFilename(lang, 'conciliacion', gestionDisplay, cleanAccountName),
    meta: buildBaseMeta(gestionDisplay, source.tcValor, source.tcFecha, prefs, lang, [
      { label: t.conciliacion.cuenta, value: cleanAccountName },
      { label: t.conciliacion.periodo, value: periodLabel },
      { label: t.conciliacion.moneda, value: moneda },
      { label: t.conciliacion.estado, value: statusLabel },
    ]),
    summaryBlocks,
    sections,
    callouts: [],
    notes,
  };
}

// ----------------------------------------------------------------------------
// UNIFIED ENTRY POINT
// ----------------------------------------------------------------------------
export function buildPrintableDocument(
  source: PrintReportSource,
  prefs: PrintReportPreferences,
  lang: Language
): BuiltPrintDocument {
  switch (source.reportId) {
    case 'diario':
      return buildDiarioDoc(source, prefs, lang);
    case 'mayor':
      return buildMayorDoc(source, prefs, lang);
    case 'balance':
      return buildBalanceDoc(source, prefs, lang);
    case 'resultados':
      return buildResultadosDoc(source, prefs, lang);
    case 'comprobacion':
      return buildComprobacionDoc(source, prefs, lang);
    case 'mensuales':
      return buildMensualesDoc(source, prefs, lang);
    case 'iglesia':
      return buildIglesiaDoc(source, prefs, lang);
    case 'conciliacion':
      return buildConciliacionDoc(source, prefs, lang);
  }
}
