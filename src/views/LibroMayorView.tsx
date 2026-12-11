import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Columns3, RefreshCw, RotateCcw } from 'lucide-react';
import { AsientoDetailModal } from '../components/AsientoDetailModal';
import { EmptyStateBox, ErrorStateBox } from '../components/StateFeedback';
import { ResponsiveExportBar, SegmentedControl, StickyTableContainer } from '../components/ui/AppleUI';
import { useViewport } from '../hooks/useViewport';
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
    className="odd:bg-white even:bg-[#FAFDFC] hover:bg-[#E5F5ED]/60 transition-colors cursor-pointer"
  >
    {visibleCols.map((col, cIdx) => {
      let content: React.ReactNode;
      switch (col) {
        case 'fecha':
          content = (
            <span className="tabular-nums text-slate-600 whitespace-nowrap">
              {formatDateDDMMYYYY(row.fecha)}
            </span>
          );
          break;
        case 'glosa1':
          content = <span className="text-slate-800 font-medium">{row.glosa1 || ''}</span>;
          break;
        case 'glosa2':
          content = <span className="text-slate-500">{row.glosa2 || ''}</span>;
          break;
        case 'tc':
          content = (
            <span className="tabular-nums text-slate-500">{formatRate(row.tc, lang)}</span>
          );
          break;
        case 'saldoUsd':
          content = (
            <span className="font-semibold tabular-nums text-[#006B52]">
              {row.saldoUsd !== null && row.saldoUsd !== undefined ? formatAmount(row.saldoUsd, lang) : ''}
            </span>
          );
          break;
        case 'saldoBs':
          content = (
            <span className="font-semibold tabular-nums text-slate-800">
              {row.saldoBs !== null && row.saldoBs !== undefined ? formatAmount(row.saldoBs, lang) : ''}
            </span>
          );
          break;
        case 'saldoHoyBs':
          content = (
            <span className="font-bold tabular-nums text-slate-900">
              {row.saldoHoyBs !== null && row.saldoHoyBs !== undefined ? formatAmount(row.saldoHoyBs, lang) : ''}
            </span>
          );
          break;
        default: {
          const val = row[col] as number | null | undefined;
          const isUsd = col === 'debeUsd' || col === 'haberUsd';
          const isZero = val === null || val === undefined || Math.abs(val) < 0.0001;
          content = (
            <span
              className={`tabular-nums ${
                isZero ? 'text-slate-300' : isUsd ? 'text-[#006B52] font-medium' : 'text-slate-900 font-medium'
              }`}
            >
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
          } ${col === 'saldoHoyBs' ? 'bg-[#F2F7F5]/75' : ''} ${
            cIdx < visibleCols.length - 1 ? 'border-r border-slate-100' : ''
          }`}
        >
          {content}
        </td>
      );
    })}
  </tr>
));

interface MobileLedgerCardProps {
  row: LedgerRow;
  visibleCols: MayorColumnKey[];
  lang: 'es' | 'de';
  debeLabel: string;
  haberLabel: string;
  saldoLabel: string;
  hideDate?: boolean;
  onSelect: (row: LedgerRow) => void;
}

const MobileLedgerCard = React.memo<MobileLedgerCardProps>(
  ({ row, visibleCols, lang, debeLabel, haberLabel, saldoLabel, hideDate = false, onSelect }) => {
    const colSet = new Set(visibleCols);
    const debeBs = typeof row.debeBs === 'number' ? row.debeBs : 0;
    const haberBs = typeof row.haberBs === 'number' ? row.haberBs : 0;
    const debeUsd = typeof row.debeUsd === 'number' ? row.debeUsd : 0;
    const haberUsd = typeof row.haberUsd === 'number' ? row.haberUsd : 0;

    const isDebe = Math.abs(debeBs) >= 0.005 || Math.abs(debeUsd) >= 0.005;
    const isHaber = !isDebe && (Math.abs(haberBs) >= 0.005 || Math.abs(haberUsd) >= 0.005);

    const amountBs = isDebe ? debeBs : haberBs;
    const amountUsd = isDebe ? debeUsd : haberUsd;

    const showSaldoBs = colSet.has('saldoBs') && row.saldoBs !== null && row.saldoBs !== undefined;
    const showSaldoHoy = colSet.has('saldoHoyBs') && row.saldoHoyBs !== null && row.saldoHoyBs !== undefined;
    const showSaldoUsd = colSet.has('saldoUsd') && row.saldoUsd !== null && row.saldoUsd !== undefined;
    const showTc = colSet.has('tc') && row.tc !== null && row.tc !== undefined;

    return (
      <button
        type="button"
        onClick={() => onSelect(row)}
        className="w-full text-left px-3 py-2 hover:bg-[#E5F5ED]/35 active:bg-[#E5F5ED]/65 transition-colors cursor-pointer"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              {!hideDate && colSet.has('fecha') && (
                <span className="text-[11px] font-medium tabular-nums text-slate-500">
                  {formatDateDDMMYYYY(row.fecha)}
                </span>
              )}
              {(isDebe || isHaber) && (
                <span
                  className={`inline-flex items-center rounded px-1.5 py-[1px] text-[10px] font-bold uppercase tracking-wide shrink-0 ${
                    isDebe
                      ? 'bg-slate-200/80 text-slate-700'
                      : 'bg-[#EBF3FD] text-[#1B5EA8]'
                  }`}
                >
                  {isDebe ? debeLabel : haberLabel}
                </span>
              )}
              {showTc && (
                <span className="text-[10.5px] tabular-nums text-slate-400">
                  TC {formatRate(row.tc, lang)}
                </span>
              )}
            </div>

            {colSet.has('glosa1') && row.glosa1 && (
              <p className="mt-0.5 text-[13px] font-semibold text-slate-900 leading-snug line-clamp-2">
                {row.glosa1}
              </p>
            )}
            {colSet.has('glosa2') && row.glosa2 && (
              <p className="mt-0.5 text-[11px] text-slate-500 leading-snug line-clamp-1">
                {row.glosa2}
              </p>
            )}
          </div>

          <div className="text-right shrink-0 space-y-0.5">
            {(colSet.has('debeBs') || colSet.has('haberBs')) && (
              <p className="text-[13.5px] font-semibold tabular-nums text-slate-900 whitespace-nowrap leading-snug">
                {formatAmount(amountBs, lang)}{' '}
                <span className="text-[10.5px] font-medium text-slate-500">Bs</span>
              </p>
            )}
            {(colSet.has('debeUsd') || colSet.has('haberUsd')) && Math.abs(amountUsd) >= 0.005 && (
              <p className="text-[11.5px] font-medium tabular-nums text-[#006B52] whitespace-nowrap leading-snug">
                {formatAmount(amountUsd, lang)} USD
              </p>
            )}
          </div>
        </div>

        {(showSaldoBs || showSaldoHoy || showSaldoUsd) && (
          <div className="mt-1.5 pt-1 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] tabular-nums">
            <span className="font-medium text-slate-400">{saldoLabel}</span>
            <div className="flex items-center gap-2 flex-wrap justify-end">
              {showSaldoBs && (
                <span className="font-medium text-slate-700">
                  {formatAmount(row.saldoBs, lang)} Bs
                </span>
              )}
              {showSaldoHoy &&
                (!showSaldoBs ||
                  Math.abs((row.saldoHoyBs ?? 0) - (row.saldoBs ?? 0)) >= 0.005) && (
                  <span className="font-semibold text-slate-900">
                    {formatAmount(row.saldoHoyBs, lang)} Bs hoy
                  </span>
                )}
              {showSaldoUsd && (
                <span className="font-semibold text-[#006B52]">
                  {formatAmount(row.saldoUsd, lang)} USD
                </span>
              )}
            </div>
          </div>
        )}
      </button>
    );
  }
);

export const LibroMayorView: React.FC<LibroMayorViewProps> = ({
  selectedGestion,
  accounts,
  selectedAccount,
  defaultTc,
  tcFecha,
  onSelectAccount,
}) => {
  const { t, lang } = useI18n();
  const { isMobile } = useViewport();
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

  const [desktopCols, setDesktopCols] = useState<MayorColumnKey[]>(DEFAULT_DESKTOP_COLS);
  const [mobileCols, setMobileCols] = useState<MayorColumnKey[]>(DEFAULT_MOBILE_COLS);
  const [showColumnMenu, setShowColumnMenu] = useState(false);
  const columnMenuRef = useRef<HTMLDivElement>(null);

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

  const visibleCols = isMobile ? mobileCols : desktopCols;

  const updateVisibleCols = (next: MayorColumnKey[]) => {
    if (next.length === 0) return;
    const ordered = ALL_COLUMNS.filter((c) => next.includes(c));
    if (isMobile) {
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
    updateVisibleCols(isMobile ? DEFAULT_MOBILE_COLS : DEFAULT_DESKTOP_COLS);
  };

  const openAsientoModal = useCallback((row: LedgerRow) => {
    const asientoId = row.asientoId || row.id;
    if (!asientoId) return;
    const mainEl = document.querySelector<HTMLElement>('[data-ck-main-scroll]');
    savedScrollRef.current = {
      winY: mainEl ? mainEl.scrollTop : window.scrollY,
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
    const mainEl = document.querySelector<HTMLElement>('[data-ck-main-scroll]');
    if (mainEl) {
      mainEl.scrollTo({ top: savedScrollRef.current.winY });
    } else {
      window.scrollTo({ top: savedScrollRef.current.winY });
    }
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
    highlight?: boolean;
  }> =
    ledger && isUsdAccount
      ? [
          {
            label: t.mayor.cols.saldoUsd,
            bs: null,
            usd: ledger.saldoFinalUsd ?? 0,
            primaryUsdOnly: true,
            highlight: true,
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
            highlight: true,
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
            highlight: true,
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
    <div className="space-y-3 sm:space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-[19px] sm:text-lg font-bold tracking-tight text-slate-900">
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
            className="w-full sm:w-72 rounded-xl border border-slate-200/90 bg-white px-3 py-1.5 min-h-[40px] sm:min-h-[36px] text-xs font-semibold text-slate-800 focus:border-[#009B70] focus:outline-none shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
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
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-3 py-1.5 min-h-[38px] sm:min-h-[36px] text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
            >
              <Columns3 className="h-3.5 w-3.5 text-slate-500" />
              <span>{t.diario.columnas}</span>
            </button>

            {showColumnMenu && (
              <div className="absolute right-0 mt-1.5 w-60 rounded-2xl border border-slate-200/90 ck-glass-sheet p-3 shadow-xl z-30">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
                  <span className="text-[11px] font-semibold text-slate-600">
                    {isMobile ? t.diario.columnasMobile : t.diario.columnasDesktop}
                  </span>
                  <button
                    type="button"
                    onClick={resetColumns}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#009B70] hover:text-[#006B52] cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>{t.diario.restablecer}</span>
                  </button>
                </div>
                <div className="space-y-0.5 max-h-64 overflow-y-auto">
                  {ALL_COLUMNS.map((col) => {
                    const checked = visibleCols.includes(col);
                    return (
                      <label
                        key={col}
                        className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-[#E5F5ED]/50 cursor-pointer select-none"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleColumn(col)}
                          className="h-4 w-4 rounded border-slate-300 accent-[#009B70]"
                        />
                        <span>{t.mayor.cols[col]}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <ResponsiveExportBar
            disabled={!selectedAccount || !ledger}
            onExcelError={setError}
            excelOptions={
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
            onExportExcel={async () => {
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
            buildPrintSource={() =>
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
            className="inline-flex h-[38px] w-[38px] sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200/90 bg-white text-slate-600 hover:bg-[#E5F5ED]/60 hover:text-[#006B52] transition-colors cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.03)] disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${verifying ? 'animate-spin text-[#009B70]' : ''}`} />
          </button>
        </div>
      </div>

      {/* Balance metrics strip */}
      <div
        className={`grid grid-cols-2 ${
          summaryMetrics.length >= 6
            ? 'lg:grid-cols-6'
            : summaryMetrics.length === 5
              ? 'lg:grid-cols-5'
              : 'lg:grid-cols-4'
        } rounded-2xl ck-surface divide-x divide-y lg:divide-y-0 divide-slate-200/75 overflow-hidden`}
      >
        {summaryMetrics.map((m) => (
          <div
            key={m.label}
            className={`px-3.5 py-2.5 flex flex-col justify-between ${
              m.highlight ? 'bg-[#E5F5ED]/45' : 'bg-white'
            }`}
          >
            <span className="text-[11px] font-semibold text-slate-500 leading-tight">{m.label}</span>
            <div className="mt-1 flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-0.5 sm:gap-2">
              {m.primaryUsdOnly ? (
                <span className="text-[13.5px] sm:text-sm font-bold tabular-nums text-[#006B52]">
                  {m.usd !== null && m.usd !== undefined
                    ? `${formatAmount(m.usd, lang)} USD`
                    : t.common.noData}
                </span>
              ) : (
                <>
                  <span className="text-[13.5px] sm:text-sm font-bold tabular-nums text-slate-900">
                    {m.bs !== null && m.bs !== undefined
                      ? `${formatAmount(m.bs, lang)} Bs`
                      : t.common.noData}
                  </span>
                  {m.usd !== null && m.usd !== undefined && (
                    <span className="text-[11px] font-semibold tabular-nums text-[#006B52]">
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
        <div className="space-y-3">
          {/* Segmented Origin Filter + Simplified Record Count */}
          <div className="no-print flex items-center justify-between gap-2">
            <div className="flex-1 min-w-0 sm:flex-none">
              <SegmentedControl<MovementOriginFilter>
                value={originFilter}
                onChange={setOriginFilter}
                fullWidth={isMobile}
                options={[
                  { value: 'movimientos', label: t.diario.movimientos },
                  { value: 'ajustes_tc', label: t.diario.ajustesTc },
                  { value: 'todos', label: t.diario.todos },
                ]}
              />
            </div>

            <span className="text-xs font-medium tabular-nums text-slate-400 shrink-0">
              {!hasExcludedRows ? `${rows.length}` : `${visibleRows.length}/${rows.length}`}
            </span>
          </div>

          {isMobile ? (
            /* MOBILE VIEW (<768px): Compact ledger rows grouped by consecutive date */
            <div className="space-y-2.5">
              <div className="rounded-[18px] ck-surface overflow-hidden divide-y divide-slate-100">
                {visibleRows.length === 0 ? (
                  <div className="py-10 px-4 text-center">
                    <p className="text-sm font-semibold text-slate-700">{t.mayor.emptyRowsTitle}</p>
                    <p className="mt-1 text-xs text-slate-500">{t.mayor.emptyRowsDesc}</p>
                  </div>
                ) : (
                  (() => {
                    const showDateHeader = visibleCols.includes('fecha');
                    return visibleRows.map((row, idx) => {
                      const currentDate = formatDateDDMMYYYY(row.fecha);
                      const prevDate = idx > 0 ? formatDateDDMMYYYY(visibleRows[idx - 1].fecha) : null;
                      const startsDateGroup = showDateHeader && currentDate !== prevDate;
                      return (
                        <React.Fragment key={row.id ? `${row.id}-${idx}` : `mm-${idx}`}>
                          {startsDateGroup && (
                            <div className="bg-[#F3F6F5]/90 px-3 py-1 text-[11px] font-semibold tabular-nums text-slate-500 tracking-wide">
                              {currentDate}
                            </div>
                          )}
                          <MobileLedgerCard
                            row={row}
                            visibleCols={visibleCols}
                            lang={lang}
                            debeLabel={t.resultados.debeLabel}
                            haberLabel={t.resultados.haberLabel}
                            saldoLabel={t.mayor.saldoFinal}
                            hideDate={showDateHeader}
                            onSelect={openAsientoModal}
                          />
                        </React.Fragment>
                      );
                    });
                  })()
                )}
              </div>

              {rows.length > 0 && (
                <div className="rounded-[20px] ck-surface p-3.5 space-y-2.5 bg-gradient-to-b from-[#F5FAF7] to-white">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">{t.mayor.totalContable}</span>
                    {hasExcludedRows && (
                      <button
                        type="button"
                        onClick={() => setShowSubtotals((v) => !v)}
                        className="inline-flex items-center gap-0.5 rounded-lg px-2 py-1 text-[11px] font-semibold text-[#006B52] bg-[#E5F5ED] cursor-pointer"
                      >
                        <span>
                          {showSubtotals ? t.mayor.ocultarSubtotales : t.mayor.verSubtotales}
                        </span>
                        {showSubtotals ? (
                          <ChevronUp className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs tabular-nums">
                    <div className="rounded-xl bg-white border border-slate-200/75 px-3 py-2">
                      <p className="text-[10.5px] font-semibold text-slate-500">{t.mayor.cols.debeBs}</p>
                      <p className="font-bold text-slate-900 mt-0.5">{formatAmount(completeTotals.debeBs, lang)}</p>
                      <p className="text-[11px] font-semibold text-[#006B52]">
                        {formatAmount(completeTotals.debeUsd, lang)} USD
                      </p>
                    </div>
                    <div className="rounded-xl bg-white border border-slate-200/75 px-3 py-2">
                      <p className="text-[10.5px] font-semibold text-slate-500">{t.mayor.cols.haberBs}</p>
                      <p className="font-bold text-slate-900 mt-0.5">{formatAmount(completeTotals.haberBs, lang)}</p>
                      <p className="text-[11px] font-semibold text-[#006B52]">
                        {formatAmount(completeTotals.haberUsd, lang)} USD
                      </p>
                    </div>
                  </div>

                  {hasExcludedRows && showSubtotals && (
                    <div className="pt-2 border-t border-slate-200/75 space-y-1.5 text-xs tabular-nums">
                      <p className="text-[11px] font-semibold text-slate-500">
                        {t.mayor.subtotalFiltrado} ({visibleRows.length})
                      </p>
                      <div className="grid grid-cols-2 gap-2 text-slate-700">
                        <div>
                          <span className="text-[10.5px] text-slate-500 block">{t.mayor.cols.debeBs}</span>
                          <span className="font-semibold">{formatAmount(visibleTotals.debeBs, lang)} Bs</span>
                        </div>
                        <div>
                          <span className="text-[10.5px] text-slate-500 block">{t.mayor.cols.haberBs}</span>
                          <span className="font-semibold">{formatAmount(visibleTotals.haberBs, lang)} Bs</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            /* DESKTOP / TABLET VIEW (>=768px): Excel/Numbers-Style Ledger Table */
            <div className="rounded-2xl ck-surface overflow-hidden">
              <StickyTableContainer ref={tableScrollRef} fillViewport>
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-700">
                      {visibleCols.map((col, idx) => (
                        <th
                          key={col}
                          className={`py-2.5 px-2.5 whitespace-nowrap ${
                            NUMERIC_COLS.has(col) ? 'text-right' : 'text-left'
                          } ${idx < visibleCols.length - 1 ? 'border-r border-slate-200/80' : ''}`}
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
                      <tr className="border-t-2 border-slate-300 bg-[#EFF4F2] font-bold text-slate-900">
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
                                    className="no-print inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-[#006B52] hover:bg-[#E5F5ED] transition-colors cursor-pointer"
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
                              className={`py-2.5 px-2.5 border-r last:border-r-0 border-slate-200/80 whitespace-nowrap ${
                                NUMERIC_COLS.has(col) ? 'text-right tabular-nums' : 'text-left'
                              } ${col === 'saldoUsd' || col === 'debeUsd' || col === 'haberUsd' ? 'text-[#006B52]' : ''}`}
                            >
                              {cellContent}
                            </td>
                          );
                        })}
                      </tr>

                      {hasExcludedRows && showSubtotals && (
                        <tr className="border-t border-slate-200 bg-white text-slate-600">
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
                                    ? 'text-right tabular-nums font-semibold'
                                    : 'text-left text-[11px] font-semibold text-slate-500'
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
              </StickyTableContainer>
            </div>
          )}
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
