import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Columns3, RefreshCw, RotateCcw } from 'lucide-react';
import { AsientoDetailModal } from '../components/AsientoDetailModal';
import { ExcelExportButton } from '../components/ExcelExportButton';
import { ReportPrintActions } from '../components/ReportPrintActions';
import { EmptyStateBox, ErrorStateBox } from '../components/StateFeedback';
import { SegmentedControl } from '../components/ui/AppleUI';
import { useI18n } from '../i18n/I18nContext';
import { computeLibroMayorLocal, type ReportValidationState } from '../local/accountingEngine';
import {
  readConfigLocal,
  readPreferenceLocal,
  useLocalDataVersion,
  writePreferenceLocal,
} from '../local/store';
import { fetchAndCacheMayorAccount } from '../local/syncEngine';
import type { AccountItem, LedgerData, LedgerRow } from '../types/accounting';
import { exportLibroMayorXlsx } from '../utils/excelExport';
import {
  formatAmount,
  formatDateDDMMYYYY,
  formatRate,
  getAccountDisplayName,
  isAllGestiones,
  isFxGainLossAccount,
  matchesMovementOriginFilter,
  type MovementOriginFilter,
} from '../utils/format';

type MayorColumnKey =
  | 'fecha'
  | 'glosa1'
  | 'glosa2'
  | 'debeUsd'
  | 'haberUsd'
  | 'tc'
  | 'debeBs'
  | 'haberBs'
  | 'saldoUsd'
  | 'saldoBs'
  | 'saldoHoyBs';

const ALL_COLUMNS: MayorColumnKey[] = [
  'fecha',
  'glosa1',
  'glosa2',
  'debeUsd',
  'haberUsd',
  'tc',
  'debeBs',
  'haberBs',
  'saldoUsd',
  'saldoBs',
  'saldoHoyBs',
];

const DEFAULT_DESKTOP_COLS: MayorColumnKey[] = [...ALL_COLUMNS];
const DEFAULT_MOBILE_COLS: MayorColumnKey[] = [
  'fecha',
  'glosa1',
  'debeBs',
  'haberBs',
  'saldoUsd',
  'saldoBs',
  'saldoHoyBs',
];

const PREF_KEY_DESKTOP = 'mayor_cols_desktop';
const PREF_KEY_MOBILE = 'mayor_cols_mobile';

const NUMERIC_COLS = new Set<MayorColumnKey>([
  'debeUsd',
  'haberUsd',
  'tc',
  'debeBs',
  'haberBs',
  'saldoUsd',
  'saldoBs',
  'saldoHoyBs',
]);

interface LibroMayorViewProps {
  selectedGestion: string;
  accounts: AccountItem[];
  selectedAccount: string;
  defaultTc: number | null;
  tcFecha?: string;
  onSelectAccount: (code: string) => void;
}

interface LedgerTableRowProps {
  row: LedgerRow;
  visibleCols: MayorColumnKey[];
  lang: 'es' | 'de';
  onSelect: (row: LedgerRow) => void;
}

const LedgerTableRow = React.memo<LedgerTableRowProps>(({ row, visibleCols, lang, onSelect }) => (
  <tr
    onClick={() => onSelect(row)}
    className="hover:bg-emerald-50/45 transition-colors cursor-pointer"
  >
    {visibleCols.map((col, cIdx) => {
      let content: React.ReactNode;
      switch (col) {
        case 'fecha':
          content = (
            <span className="font-mono text-slate-600 whitespace-nowrap">
              {formatDateDDMMYYYY(row.fecha)}
            </span>
          );
          break;
        case 'glosa1':
          content = <span className="text-slate-800">{row.glosa1 || ''}</span>;
          break;
        case 'glosa2':
          content = <span className="text-slate-500">{row.glosa2 || ''}</span>;
          break;
        case 'tc':
          content = (
            <span className="font-mono tabular-nums text-slate-500">{formatRate(row.tc, lang)}</span>
          );
          break;
        case 'saldoUsd':
          content = (
            <span className="font-mono font-medium tabular-nums text-emerald-800">
              {row.saldoUsd !== null && row.saldoUsd !== undefined ? formatAmount(row.saldoUsd, lang) : ''}
            </span>
          );
          break;
        case 'saldoBs':
          content = (
            <span className="font-mono font-medium tabular-nums text-slate-800">
              {row.saldoBs !== null && row.saldoBs !== undefined ? formatAmount(row.saldoBs, lang) : ''}
            </span>
          );
          break;
        case 'saldoHoyBs':
          content = (
            <span className="font-mono font-semibold tabular-nums text-slate-900">
              {row.saldoHoyBs !== null && row.saldoHoyBs !== undefined ? formatAmount(row.saldoHoyBs, lang) : ''}
            </span>
          );
          break;
        default: {
          const val = row[col] as number | null | undefined;
          const isUsd = col === 'debeUsd' || col === 'haberUsd';
          content = (
            <span className={`font-mono tabular-nums ${isUsd ? 'text-emerald-800/90' : 'text-slate-800'}`}>
              {val !== null && val !== undefined ? formatAmount(val, lang) : ''}
            </span>
          );
        }
      }
      return (
        <td
          key={col}
          className={`py-2 px-2.5 ${
            NUMERIC_COLS.has(col)
              ? 'text-right whitespace-nowrap'
              : col === 'glosa1'
                ? 'max-w-[220px] truncate'
                : col === 'glosa2'
                  ? 'max-w-[200px] truncate'
                  : 'whitespace-nowrap'
          } ${col === 'saldoHoyBs' ? 'bg-slate-50/40' : ''} ${
            cIdx < visibleCols.length - 1 ? 'border-r border-slate-100/90' : ''
          }`}
        >
          {content}
        </td>
      );
    })}
  </tr>
));

export const LibroMayorView: React.FC<LibroMayorViewProps> = ({
  selectedGestion,
  accounts,
  selectedAccount,
  defaultTc,
  tcFecha,
  onSelectAccount,
}) => {
  const { t, lang } = useI18n();
  const localVersion = useLocalDataVersion();

  const [showSubtotals, setShowSubtotals] = useState(false);
  const [selectedRow, setSelectedRow] = useState<{
    movimientoId?: string;
    asientoId: string;
    origen?: string;
  } | null>(null);
  const savedScrollRef = useRef<{ winY: number; tableLeft: number; tableTop: number }>({
    winY: 0,
    tableLeft: 0,
    tableTop: 0,
  });
  const pendingScrollRestoreRef = useRef(false);
  const mutatedDuringModalRef = useRef(false);
  const tableScrollRef = useRef<HTMLDivElement>(null);

  // Independent desktop & mobile column configuration
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 1023px)').matches : false
  );
  const [desktopCols, setDesktopCols] = useState<MayorColumnKey[]>(DEFAULT_DESKTOP_COLS);
  const [mobileCols, setMobileCols] = useState<MayorColumnKey[]>(DEFAULT_MOBILE_COLS);
  const [showColumnMenu, setShowColumnMenu] = useState(false);
  const columnMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    const handler = (e: MediaQueryListEvent) => setIsMobileViewport(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      readPreferenceLocal<MayorColumnKey[]>(PREF_KEY_DESKTOP),
      readPreferenceLocal<MayorColumnKey[]>(PREF_KEY_MOBILE),
    ])
      .then(([savedDesktop, savedMobile]) => {
        if (!active) return;
        if (Array.isArray(savedDesktop)) {
          const valid = savedDesktop.filter((c): c is MayorColumnKey => ALL_COLUMNS.includes(c));
          if (valid.length > 0) setDesktopCols(valid);
        }
        if (Array.isArray(savedMobile)) {
          const valid = savedMobile.filter((c): c is MayorColumnKey => ALL_COLUMNS.includes(c));
          if (valid.length > 0) setMobileCols(valid);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onOutsideClick = (e: MouseEvent) => {
      if (columnMenuRef.current && !columnMenuRef.current.contains(e.target as Node)) {
        setShowColumnMenu(false);
      }
    };
    document.addEventListener('mousedown', onOutsideClick);
    return () => document.removeEventListener('mousedown', onOutsideClick);
  }, []);

  const visibleCols = isMobileViewport ? mobileCols : desktopCols;

  const updateVisibleCols = (next: MayorColumnKey[]) => {
    if (next.length === 0) return;
    const ordered = ALL_COLUMNS.filter((c) => next.includes(c));
    if (isMobileViewport) {
      setMobileCols(ordered);
      void writePreferenceLocal(PREF_KEY_MOBILE, ordered);
    } else {
      setDesktopCols(ordered);
      void writePreferenceLocal(PREF_KEY_DESKTOP, ordered);
    }
  };

  const toggleColumn = (col: MayorColumnKey) => {
    if (visibleCols.includes(col)) {
      if (visibleCols.length === 1) return;
      updateVisibleCols(visibleCols.filter((c) => c !== col));
    } else {
      updateVisibleCols([...visibleCols, col]);
    }
  };

  const resetColumns = () => {
    updateVisibleCols(isMobileViewport ? DEFAULT_MOBILE_COLS : DEFAULT_DESKTOP_COLS);
  };

  const openAsientoModal = useCallback((row: LedgerRow) => {
    const asientoId = row.asientoId || row.id;
    if (!asientoId) return;
    savedScrollRef.current = {
      winY: window.scrollY,
      tableLeft: tableScrollRef.current?.scrollLeft ?? 0,
      tableTop: tableScrollRef.current?.scrollTop ?? 0,
    };
    mutatedDuringModalRef.current = false;
    setSelectedRow({
      movimientoId: row.id ? String(row.id) : undefined,
      asientoId: String(asientoId),
      origen: typeof row.origen === 'string' ? row.origen : undefined,
    });
  }, []);

  const restoreSavedScroll = () => {
    window.scrollTo({ top: savedScrollRef.current.winY });
    if (tableScrollRef.current) {
      tableScrollRef.current.scrollLeft = savedScrollRef.current.tableLeft;
      tableScrollRef.current.scrollTop = savedScrollRef.current.tableTop;
    }
  };

  const closeAsientoModal = () => {
    setSelectedRow(null);
    pendingScrollRestoreRef.current = mutatedDuringModalRef.current;
    requestAnimationFrame(restoreSavedScroll);
  };

  const [ledger, setLedger] = useState<LedgerData | null>(null);
  const [validation, setValidation] = useState<ReportValidationState>('verified');
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [configData, setConfigData] = useState<Record<string, unknown> | null>(null);
  const [originFilter, setOriginFilter] = useState<MovementOriginFilter>('movimientos');
  const lastAutoFilterAccountRef = useRef<string>('');

  useEffect(() => {
    let active = true;
    readConfigLocal()
      .then((cfg) => {
        if (active) setConfigData(cfg);
      })
      .catch(() => {
        if (active) setConfigData(null);
      });
    return () => {
      active = false;
    };
  }, [localVersion]);

  useEffect(() => {
    if (!selectedAccount) {
      lastAutoFilterAccountRef.current = '';
      setOriginFilter('movimientos');
      return;
    }
    const matched = accounts.find(
      (a) => a.codigo === selectedAccount || a.id === selectedAccount
    );
    const resolvedKey = `${selectedAccount}::${matched ? '1' : '0'}`;
    if (lastAutoFilterAccountRef.current === resolvedKey) {
      return;
    }
    lastAutoFilterAccountRef.current = resolvedKey;
    setOriginFilter(isFxGainLossAccount(matched, configData) ? 'ajustes_tc' : 'movimientos');
  }, [selectedAccount, accounts, configData]);

  const loadLocalLedger = useCallback(async () => {
    if (!selectedAccount) {
      setLedger(null);
      setError(null);
      return;
    }
    setError(null);
    const res = await computeLibroMayorLocal(selectedGestion || '', selectedAccount, {
      tcVigente: defaultTc,
    }).catch(() => ({
      data: null,
      validation: 'pending_validation' as const,
      hasOfficialReference: false,
    }));
    setLedger(res.data);
    setValidation(res.validation);
  }, [selectedAccount, selectedGestion, defaultTc]);

  useEffect(() => {
    void loadLocalLedger();
  }, [loadLocalLedger, localVersion]);

  useEffect(() => {
    if (!pendingScrollRestoreRef.current || selectedRow) return;
    pendingScrollRestoreRef.current = false;
    requestAnimationFrame(restoreSavedScroll);
  }, [ledger, selectedRow]);

  const handleVerifyWithServer = async () => {
    if (!selectedAccount) return;
    if (!navigator.onLine) {
      setError(t.pwa.offlineNotice);
      return;
    }
    setError(null);
    setVerifying(true);
    const serverGestion = isAllGestiones(selectedGestion) ? '' : selectedGestion || '';
    const res = await fetchAndCacheMayorAccount(serverGestion, selectedAccount);
    setVerifying(false);
    if (!res.ok) {
      setError(res.error || t.common.errorTitle);
      return;
    }
    await loadLocalLedger();
  };

  const rows = ledger?.movimientos || [];

  const visibleRows = useMemo(
    () => rows.filter((r) => matchesMovementOriginFilter(r.origen, originFilter)),
    [rows, originFilter]
  );

  const hasExcludedRows = rows.length > visibleRows.length;

  useEffect(() => {
    if (!hasExcludedRows && showSubtotals) {
      setShowSubtotals(false);
    }
  }, [hasExcludedRows, showSubtotals]);

  const summarizeLedgerRows = useCallback((sourceRows: LedgerRow[]) => {
    let debeUsd = 0;
    let haberUsd = 0;
    let debeBs = 0;
    let haberBs = 0;
    for (const r of sourceRows) {
      if (typeof r.debeUsd === 'number' && Number.isFinite(r.debeUsd)) debeUsd += r.debeUsd;
      if (typeof r.haberUsd === 'number' && Number.isFinite(r.haberUsd)) haberUsd += r.haberUsd;
      if (typeof r.debeBs === 'number' && Number.isFinite(r.debeBs)) debeBs += r.debeBs;
      if (typeof r.haberBs === 'number' && Number.isFinite(r.haberBs)) haberBs += r.haberBs;
    }
    return {
      debeUsd: Math.round(debeUsd * 100) / 100,
      haberUsd: Math.round(haberUsd * 100) / 100,
      debeBs: Math.round(debeBs * 100) / 100,
      haberBs: Math.round(haberBs * 100) / 100,
    };
  }, []);

  const visibleTotals = useMemo(
    () => summarizeLedgerRows(visibleRows),
    [visibleRows, summarizeLedgerRows]
  );

  const completeTotals = useMemo(
    () => summarizeLedgerRows(rows),
    [rows, summarizeLedgerRows]
  );

  const isUsdAccount = Boolean(
    ledger &&
      (ledger.isUsdAccount ||
        (typeof ledger.cuenta === 'object' && ledger.cuenta.moneda?.toUpperCase() === 'USD'))
  );

  const hasPendingValuationDiff = Boolean(
    ledger &&
      ledger.diferenciaValoracionPendienteBs !== null &&
      ledger.diferenciaValoracionPendienteBs !== undefined &&
      Math.abs(ledger.diferenciaValoracionPendienteBs) >= 0.005
  );

  const summaryMetrics: Array<{
    label: string;
    bs?: number | null;
    usd?: number | null;
    primaryUsdOnly?: boolean;
  }> =
    ledger && isUsdAccount
      ? [
          {
            label: t.mayor.cols.saldoUsd,
            bs: null,
            usd: ledger.saldoFinalUsd ?? 0,
            primaryUsdOnly: true,
          },
          {
            label: t.mayor.saldoHistoricoSinAjustes,
            bs: ledger.saldoHistoricoSinAjustesBs ?? ledger.saldoHistoricoBs ?? 0,
            usd: null,
          },
          {
            label: t.mayor.diferenciaContabilizada,
            bs: ledger.diferenciaCambioContabilizadaBs ?? 0,
            usd: null,
          },
          ...(hasPendingValuationDiff
            ? [
                {
                  label: t.mayor.diferenciaPendiente,
                  bs: ledger.diferenciaValoracionPendienteBs ?? 0,
                  usd: null,
                },
              ]
            : []),
          {
            label: t.mayor.saldoContableBs,
            bs: ledger.saldoContableBs ?? ledger.saldoHistoricoBs ?? 0,
            usd: null,
          },
          {
            label: t.mayor.saldoActualizadoTc,
            bs: ledger.saldoActualizadoBs ?? ledger.saldoFinalBs ?? 0,
            usd: ledger.saldoFinalUsd ?? 0,
          },
        ]
      : [
          {
            label: t.mayor.saldoInicial,
            bs: ledger?.saldoInicialBs,
            usd: ledger?.saldoInicialUsd,
          },
          {
            label: t.mayor.saldoFinal,
            bs: ledger?.saldoFinalBs,
            usd: ledger?.saldoFinalUsd,
          },
          {
            label: t.mayor.saldoHistorico,
            bs: ledger?.saldoHistoricoBs,
            usd: null,
          },
          {
            label: t.mayor.diferenciaCambio,
            bs: ledger?.diferenciaCambioBs,
            usd: null,
          },
        ];

  const effectiveTc = ledger?.tcUtilizado ?? defaultTc ?? null;
  const usesHistoricalClosingTc = Boolean(
    ledger?.tcUtilizado !== null &&
      ledger?.tcUtilizado !== undefined &&
      defaultTc !== null &&
      defaultTc !== undefined &&
      Math.abs(ledger.tcUtilizado - defaultTc) >= 0.0001
  );

  const validationNote =
    selectedAccount && ledger
      ? validation === 'verified'
        ? t.reportes.validationVerified
        : validation === 'official_fallback'
          ? t.reportes.validationOfficial
          : t.reportes.validationPending
      : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div>
          <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
            {t.mayor.title}
          </h1>
          {(validationNote || (usesHistoricalClosingTc && effectiveTc !== null)) && (
            <p className="text-[11px] text-slate-500 mt-0.5">
              {validationNote}
              {usesHistoricalClosingTc && effectiveTc !== null
                ? `${validationNote ? ' · ' : ''}${t.gestiones.tcHistoricoNota}: ${formatRate(effectiveTc, lang)}`
                : ''}
            </p>
          )}
        </div>

        <div className="no-print flex flex-wrap items-center gap-1.5 sm:gap-2">
          <label htmlFor="mayor-account-select" className="sr-only">
            {t.mayor.seleccionarCuenta}
          </label>
          <select
            id="mayor-account-select"
            value={selectedAccount}
            onChange={(e) => onSelectAccount(e.target.value)}
            className="w-full sm:w-72 rounded-xl border border-slate-200/90 bg-white px-3 py-1.5 min-h-[36px] text-xs font-medium text-slate-800 focus:border-emerald-600 focus:outline-none"
          >
            <option value="">{t.mayor.placeholderCuenta}</option>
            {accounts
              .filter((acc) => !acc.esGrupo && acc.permiteMovimientos !== false && acc.imputable !== false)
              .map((acc) => (
                <option key={acc.id || acc.codigo} value={acc.codigo}>
                  {acc.codigo} — {getAccountDisplayName(acc, lang)}
                </option>
              ))}
          </select>

          <div className="relative" ref={columnMenuRef}>
            <button
              type="button"
              onClick={() => setShowColumnMenu((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-2.5 py-1.5 h-9 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Columns3 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t.diario.columnas}</span>
            </button>

            {showColumnMenu && (
              <div className="absolute right-0 mt-1.5 w-60 rounded-xl border border-slate-200/90 bg-white/98 backdrop-blur-xl p-3 shadow-[0_14px_36px_rgba(15,23,42,0.12)] z-30">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
                  <span className="text-[11px] font-semibold text-slate-600">
                    {isMobileViewport ? t.diario.columnasMobile : t.diario.columnasDesktop}
                  </span>
                  <button
                    type="button"
                    onClick={resetColumns}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 hover:text-emerald-800 cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>{t.diario.restablecer}</span>
                  </button>
                </div>
                <div className="space-y-1 max-h-64 overflow-y-auto">
                  {ALL_COLUMNS.map((col) => {
                    const checked = visibleCols.includes(col);
                    return (
                      <label
                        key={col}
                        className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer select-none"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleColumn(col)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                        />
                        <span>{t.mayor.cols[col]}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <ExcelExportButton
            disabled={!selectedAccount || !ledger}
            compactOnMobile
            onError={setError}
            options={
              ledger && originFilter !== 'todos'
                ? [
                    {
                      id: 'filtered',
                      label: t.excel.exportarFiltrado,
                      onSelect: async () => {
                        await exportLibroMayorXlsx(
                          {
                            ledger: { ...ledger, movimientos: visibleRows },
                            accounts,
                            gestion: selectedGestion || '',
                            tcVigente: effectiveTc,
                            filtersSummary:
                              originFilter === 'movimientos'
                                ? t.diario.movimientos
                                : t.diario.ajustesTc,
                          },
                          lang
                        );
                      },
                    },
                    {
                      id: 'all',
                      label: t.excel.exportarTodosMovimientos,
                      onSelect: async () => {
                        await exportLibroMayorXlsx(
                          {
                            ledger,
                            accounts,
                            gestion: selectedGestion || '',
                            tcVigente: effectiveTc,
                          },
                          lang
                        );
                      },
                    },
                  ]
                : undefined
            }
            onExport={async () => {
              if (!ledger) return;
              await exportLibroMayorXlsx(
                {
                  ledger,
                  accounts,
                  gestion: selectedGestion || '',
                  tcVigente: effectiveTc,
                },
                lang
              );
            }}
          />

          <ReportPrintActions
            compactOnMobile
            disabled={!selectedAccount || !ledger}
            buildSource={() =>
              ledger
                ? {
                    reportId: 'mayor',
                    ledger,
                    visibleRows,
                    accounts,
                    gestion: selectedGestion || '',
                    originFilter,
                    hasActiveFilter: originFilter !== 'todos',
                    tcValor: effectiveTc,
                    tcFecha,
                  }
                : null
            }
          />

          <button
            type="button"
            onClick={() => void handleVerifyWithServer()}
            disabled={verifying || !selectedAccount}
            aria-label={t.header.actualizar}
            title={t.iglesia.consultarServidor}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200/90 bg-white text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${verifying ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Compact balance metrics strip */}
      <div
        className={`grid grid-cols-2 ${
          summaryMetrics.length >= 6
            ? 'lg:grid-cols-6'
            : summaryMetrics.length === 5
              ? 'lg:grid-cols-5'
              : 'lg:grid-cols-4'
        } rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 overflow-hidden`}
      >
        {summaryMetrics.map((m) => (
          <div key={m.label} className="px-3.5 py-2.5 flex flex-col justify-between">
            <span className="text-[11px] font-medium text-slate-500">{m.label}</span>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              {m.primaryUsdOnly ? (
                <span className="font-mono text-xs sm:text-sm font-semibold tabular-nums text-emerald-700">
                  {m.usd !== null && m.usd !== undefined
                    ? `${formatAmount(m.usd, lang)} USD`
                    : t.common.noData}
                </span>
              ) : (
                <>
                  <span className="font-mono text-xs sm:text-sm font-semibold tabular-nums text-slate-900">
                    {m.bs !== null && m.bs !== undefined
                      ? `${formatAmount(m.bs, lang)} Bs`
                      : t.common.noData}
                  </span>
                  {m.usd !== null && m.usd !== undefined && (
                    <span className="font-mono text-[11px] tabular-nums text-emerald-700">
                      {formatAmount(m.usd, lang)} USD
                    </span>
                  )}
                </>
              )}
            </div>
          </div>
        ))}
      </div>

      {error && <ErrorStateBox message={error} onRetry={() => void handleVerifyWithServer()} />}

      {!selectedAccount ? (
        <EmptyStateBox title={t.mayor.emptySelectTitle} description={t.mayor.emptySelectDesc} />
      ) : (
        <div className="space-y-2.5">
          {/* Segmented Origin Filter + Record Count */}
          <div className="no-print flex flex-wrap items-center justify-between gap-2">
            <SegmentedControl<MovementOriginFilter>
              value={originFilter}
              onChange={setOriginFilter}
              options={[
                { value: 'movimientos', label: t.diario.movimientos },
                { value: 'ajustes_tc', label: t.diario.ajustesTc },
                { value: 'todos', label: t.diario.todos },
              ]}
            />

            <div className="flex items-center gap-3 text-[11px] text-slate-500">
              {visibleRows.length > 0 && <span>{t.asientoDetail.hintClickRow}</span>}
              <span className="font-mono tabular-nums text-slate-400">
                {!hasExcludedRows
                  ? `${rows.length} ${t.diario.registros}`
                  : `${visibleRows.length} / ${rows.length} ${t.diario.registros}`}
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
            <div
              ref={tableScrollRef}
              className="ck-table-scroll overflow-auto overscroll-contain ledger-scroll max-h-[calc(100dvh-280px)]"
            >
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                    {visibleCols.map((col, idx) => (
                      <th
                        key={col}
                        className={`py-2 px-2.5 whitespace-nowrap ${
                          NUMERIC_COLS.has(col) ? 'text-right' : 'text-left'
                        } ${idx < visibleCols.length - 1 ? 'border-r border-slate-200/70' : ''}`}
                      >
                        {t.mayor.cols[col]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleRows.length === 0 ? (
                    <tr>
                      <td colSpan={visibleCols.length} className="py-10 px-4 text-center">
                        <p className="text-xs font-semibold text-slate-700">{t.mayor.emptyRowsTitle}</p>
                        <p className="mt-1 text-[11px] text-slate-500">{t.mayor.emptyRowsDesc}</p>
                      </td>
                    </tr>
                  ) : (
                    visibleRows.map((row, idx) => (
                      <LedgerTableRow
                        key={row.id ? `${row.id}-${idx}` : `m-${idx}`}
                        row={row}
                        visibleCols={visibleCols}
                        lang={lang}
                        onSelect={openAsientoModal}
                      />
                    ))
                  )}
                </tbody>
                {rows.length > 0 && (
                  <tfoot>
                    {/* Single Primary Accounting Total Row */}
                    <tr className="border-t-2 border-slate-200 bg-slate-50/95 font-semibold text-slate-900">
                      {visibleCols.map((col, idx) => {
                        let cellContent: React.ReactNode = '';
                        if (idx === 0) {
                          cellContent = (
                            <div className="flex items-center gap-2">
                              <span>{t.mayor.totalContable}</span>
                              {hasExcludedRows && (
                                <button
                                  type="button"
                                  onClick={() => setShowSubtotals((v) => !v)}
                                  className="no-print inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100/70 transition-colors cursor-pointer"
                                >
                                  <span>
                                    {showSubtotals
                                      ? t.mayor.ocultarSubtotales
                                      : t.mayor.verSubtotales}
                                  </span>
                                  {showSubtotals ? (
                                    <ChevronUp className="h-3 w-3" />
                                  ) : (
                                    <ChevronDown className="h-3 w-3" />
                                  )}
                                </button>
                              )}
                            </div>
                          );
                        } else if (col === 'debeUsd') {
                          cellContent = formatAmount(completeTotals.debeUsd, lang);
                        } else if (col === 'haberUsd') {
                          cellContent = formatAmount(completeTotals.haberUsd, lang);
                        } else if (col === 'debeBs') {
                          cellContent = formatAmount(completeTotals.debeBs, lang);
                        } else if (col === 'haberBs') {
                          cellContent = formatAmount(completeTotals.haberBs, lang);
                        } else if (
                          col === 'saldoUsd' &&
                          ledger?.saldoFinalUsd !== null &&
                          ledger?.saldoFinalUsd !== undefined
                        ) {
                          cellContent = formatAmount(ledger.saldoFinalUsd, lang);
                        } else if (col === 'saldoBs') {
                          const bookBs = ledger?.saldoContableBs ?? ledger?.saldoHistoricoBs;
                          if (bookBs !== null && bookBs !== undefined) {
                            cellContent = formatAmount(bookBs, lang);
                          }
                        } else if (col === 'saldoHoyBs') {
                          const valBs = ledger?.saldoActualizadoBs ?? ledger?.saldoFinalBs;
                          if (valBs !== null && valBs !== undefined) {
                            cellContent = formatAmount(valBs, lang);
                          }
                        }
                        return (
                          <td
                            key={`m-all-${col}`}
                            className={`py-2.5 px-2.5 border-r last:border-r-0 border-slate-200/70 whitespace-nowrap ${
                              NUMERIC_COLS.has(col) ? 'text-right font-mono tabular-nums' : 'text-left'
                            }`}
                          >
                            {cellContent}
                          </td>
                        );
                      })}
                    </tr>

                    {/* Optional Secondary Filtered Subtotal Row (only shown when expanded & filters exclude rows) */}
                    {hasExcludedRows && showSubtotals && (
                      <tr className="border-t border-slate-200/80 bg-white text-slate-600">
                        {visibleCols.map((col, idx) => {
                          let cellText = '';
                          if (idx === 0) {
                            cellText = `${t.mayor.subtotalFiltrado} (${visibleRows.length})`;
                          } else if (col === 'debeUsd') {
                            cellText = formatAmount(visibleTotals.debeUsd, lang);
                          } else if (col === 'haberUsd') {
                            cellText = formatAmount(visibleTotals.haberUsd, lang);
                          } else if (col === 'debeBs') {
                            cellText = formatAmount(visibleTotals.debeBs, lang);
                          } else if (col === 'haberBs') {
                            cellText = formatAmount(visibleTotals.haberBs, lang);
                          }
                          return (
                            <td
                              key={`m-vis-${col}`}
                              className={`py-2 px-2.5 border-r last:border-r-0 border-slate-200/60 whitespace-nowrap ${
                                NUMERIC_COLS.has(col)
                                  ? 'text-right font-mono tabular-nums font-medium'
                                  : 'text-left text-[11px] font-medium text-slate-500'
                              }`}
                            >
                              {cellText}
                            </td>
                          );
                        })}
                      </tr>
                    )}
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      )}

      {selectedRow && (
        <AsientoDetailModal
          asientoId={selectedRow.asientoId}
          movimientoId={selectedRow.movimientoId}
          origen={selectedRow.origen}
          gestion={selectedGestion}
          accounts={accounts}
          defaultTc={defaultTc}
          onChanged={() => {
            mutatedDuringModalRef.current = true;
          }}
          onClose={closeAsientoModal}
        />
      )}
    </div>
  );
};
