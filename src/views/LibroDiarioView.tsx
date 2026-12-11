import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Columns3, Filter, RotateCcw, X } from 'lucide-react';
import { AsientoDetailModal } from '../components/AsientoDetailModal';
import { JournalColumnFilter } from '../components/JournalColumnFilter';
import { ResponsiveExportBar, SegmentedControl, StickyTableContainer } from '../components/ui/AppleUI';
import { useViewport } from '../hooks/useViewport';
import { useI18n } from '../i18n/I18nContext';
import { computeLibroDiarioLocal } from '../local/accountingEngine';
import {
  readPreferenceLocal,
  useLocalDataVersion,
  writePreferenceLocal,
} from '../local/store';
import type { AccountItem, JournalRow } from '../types/accounting';
import {
  applyDiarioColumnFilters,
  clearSingleColumnFilter,
  countActiveColumnFilters,
  EMPTY_COLUMN_FILTERS,
  type DiarioColumnFilters,
  type DiarioFilterableColumn,
  type PersistedDiarioViewState,
} from '../utils/diarioFilters';
import { exportLibroDiarioXlsx } from '../utils/excelExport';
import {
  formatAmount,
  formatDateDDMMYYYY,
  formatRate,
  getAccountDisplayName,
  matchesMovementOriginFilter,
  type MovementOriginFilter,
} from '../utils/format';

type JournalColumnKey = DiarioFilterableColumn;

const ALL_COLUMNS: JournalColumnKey[] = [
  'fecha',
  'detalle',
  'glosa1',
  'glosa2',
  'debeBs',
  'haberBs',
  'debeUsd',
  'haberUsd',
  'tc',
  'debeHoyBs',
  'haberHoyBs',
];

const DEFAULT_DESKTOP_COLS: JournalColumnKey[] = [...ALL_COLUMNS];
const DEFAULT_MOBILE_COLS: JournalColumnKey[] = [
  'fecha',
  'detalle',
  'glosa1',
  'debeBs',
  'haberBs',
  'debeUsd',
  'haberUsd',
];

const PREF_KEY_DESKTOP = 'diario_cols_desktop';
const PREF_KEY_MOBILE = 'diario_cols_mobile';

const NUMERIC_COLS = new Set<JournalColumnKey>([
  'debeBs',
  'haberBs',
  'debeUsd',
  'haberUsd',
  'tc',
  'debeHoyBs',
  'haberHoyBs',
]);

const SUMMABLE_COLS = new Set<JournalColumnKey>([
  'debeBs',
  'haberBs',
  'debeUsd',
  'haberUsd',
  'debeHoyBs',
  'haberHoyBs',
]);

interface LibroDiarioViewProps {
  selectedGestion: string;
  accounts: AccountItem[];
  defaultTc: number | null;
  tcFecha?: string;
  persistedState?: PersistedDiarioViewState;
  onPersistedStateChange?: (next: PersistedDiarioViewState) => void;
}

interface JournalTableRowProps {
  row: JournalRow;
  visibleCols: JournalColumnKey[];
  lang: 'es' | 'de';
  accountName: string;
  onSelect: (row: JournalRow) => void;
}

const JournalTableRow = React.memo<JournalTableRowProps>(
  ({ row, visibleCols, lang, accountName, onSelect }) => (
    <tr
      onClick={() => onSelect(row)}
      className="odd:bg-white even:bg-[#FAFDFC] hover:bg-[#E5F5ED]/60 transition-colors cursor-pointer"
    >
      {visibleCols.map((col) => {
        const isGlosa = col === 'glosa1' || col === 'glosa2';
        let content: React.ReactNode;
        switch (col) {
          case 'fecha':
            content = (
              <span className="tabular-nums text-slate-600 whitespace-nowrap">
                {formatDateDDMMYYYY(row.fecha)}
              </span>
            );
            break;
          case 'detalle':
            content = <span className="font-semibold text-slate-900">{accountName}</span>;
            break;
          case 'glosa1':
            content = (
              <span title={row.glosa1 || undefined} className="text-slate-700">
                {row.glosa1 || ''}
              </span>
            );
            break;
          case 'glosa2':
            content = (
              <span title={row.glosa2 || undefined} className="text-slate-500">
                {row.glosa2 || ''}
              </span>
            );
            break;
          case 'tc':
            content = (
              <span className="tabular-nums text-slate-500">{formatRate(row.tc, lang)}</span>
            );
            break;
          default: {
            const num = row[col] as number | null | undefined;
            const isUsdCol = col === 'debeUsd' || col === 'haberUsd';
            const isZero = num === null || num === undefined || Math.abs(num) < 0.0001;
            content = (
              <span
                className={`tabular-nums ${
                  isZero
                    ? 'text-slate-300'
                    : isUsdCol
                      ? 'text-[#006B52] font-medium'
                      : 'text-slate-900 font-medium'
                }`}
              >
                {num !== null && num !== undefined ? formatAmount(num, lang) : ''}
              </span>
            );
          }
        }
        return (
          <td
            key={col}
            className={`py-2 px-2.5 border-r last:border-r-0 border-slate-100 ${
              NUMERIC_COLS.has(col)
                ? 'text-right whitespace-nowrap'
                : isGlosa
                  ? 'text-left w-36 max-w-[144px] truncate'
                  : 'text-left max-w-[220px] truncate'
            }`}
          >
            {content}
          </td>
        );
      })}
    </tr>
  )
);

interface MobileJournalCardProps {
  row: JournalRow;
  visibleCols: JournalColumnKey[];
  lang: 'es' | 'de';
  accountName: string;
  debeLabel: string;
  haberLabel: string;
  hideDate?: boolean;
  onSelect: (row: JournalRow) => void;
}

const MobileJournalCard = React.memo<MobileJournalCardProps>(
  ({ row, visibleCols, lang, accountName, debeLabel, haberLabel, hideDate = false, onSelect }) => {
    const colSet = new Set(visibleCols);
    const debeBs = typeof row.debeBs === 'number' ? row.debeBs : 0;
    const haberBs = typeof row.haberBs === 'number' ? row.haberBs : 0;
    const debeUsd = typeof row.debeUsd === 'number' ? row.debeUsd : 0;
    const haberUsd = typeof row.haberUsd === 'number' ? row.haberUsd : 0;
    const debeHoy = typeof row.debeHoyBs === 'number' ? row.debeHoyBs : 0;
    const haberHoy = typeof row.haberHoyBs === 'number' ? row.haberHoyBs : 0;

    const isDebe = Math.abs(debeBs) >= 0.005 || Math.abs(debeUsd) >= 0.005;
    const isHaber = !isDebe && (Math.abs(haberBs) >= 0.005 || Math.abs(haberUsd) >= 0.005);

    const primaryBs = isDebe ? debeBs : haberBs;
    const primaryUsd = isDebe ? debeUsd : haberUsd;
    const primaryHoy = isDebe ? debeHoy : haberHoy;

    const showBs = colSet.has('debeBs') || colSet.has('haberBs');
    const showUsd = colSet.has('debeUsd') || colSet.has('haberUsd');
    const showHoy = (colSet.has('debeHoyBs') || colSet.has('haberHoyBs')) && Math.abs(primaryHoy) >= 0.005;
    const showTc = colSet.has('tc') && row.tc !== null && row.tc !== undefined;
    const showGlosa1 = colSet.has('glosa1') && Boolean(row.glosa1?.trim());
    const showGlosa2 = colSet.has('glosa2') && Boolean(row.glosa2?.trim());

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
              {colSet.has('detalle') && (
                <span className="text-[13.5px] font-semibold text-slate-900 leading-snug truncate">
                  {accountName}
                </span>
              )}
            </div>
            {showGlosa1 && (
              <p className="mt-0.5 text-[12px] text-slate-600 leading-snug line-clamp-2">
                {row.glosa1}
              </p>
            )}
            {showGlosa2 && (
              <p className="mt-0.5 text-[11px] text-slate-400 leading-snug line-clamp-1">
                {row.glosa2}
              </p>
            )}
          </div>

          <div className="text-right shrink-0 space-y-0.5">
            {showBs && (
              <p className="text-[13.5px] font-semibold tabular-nums text-slate-900 whitespace-nowrap leading-snug">
                {formatAmount(primaryBs, lang)}{' '}
                <span className="text-[10.5px] font-medium text-slate-500">Bs</span>
              </p>
            )}
            {showUsd && (
              <p className="text-[12px] font-medium tabular-nums text-[#006B52] whitespace-nowrap leading-snug">
                {formatAmount(primaryUsd, lang)}{' '}
                <span className="text-[10px] font-normal text-[#006B52]/75">USD</span>
              </p>
            )}
          </div>
        </div>

        {(showTc || showHoy) && (
          <div className="mt-1 pt-1 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
            <span>{showTc ? `TC ${formatRate(row.tc, lang)}` : ''}</span>
            <span>
              {showHoy ? `${formatAmount(primaryHoy, lang)} Bs hoy` : ''}
            </span>
          </div>
        )}
      </button>
    );
  }
);

export const LibroDiarioView: React.FC<LibroDiarioViewProps> = ({
  selectedGestion,
  accounts,
  defaultTc,
  tcFecha,
  persistedState,
  onPersistedStateChange,
}) => {
  const { t, lang } = useI18n();
  const { isMobile } = useViewport();
  const localVersion = useLocalDataVersion();

  const [rows, setRows] = useState<JournalRow[]>([]);
  const [exportError, setExportError] = useState<string | null>(null);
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

  const openAsientoModal = useCallback((row: JournalRow) => {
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

  useEffect(() => {
    if (!pendingScrollRestoreRef.current || selectedRow) return;
    pendingScrollRestoreRef.current = false;
    requestAnimationFrame(restoreSavedScroll);
  }, [rows, selectedRow]);

  // Filters hydrated from persistedState so navigation preserves them
  const [showFilters, setShowFilters] = useState(() =>
    Boolean(
      persistedState &&
        (persistedState.desde ||
          persistedState.hasta ||
          persistedState.cuenta ||
          persistedState.search)
    )
  );
  const [originFilter, setOriginFilter] = useState<MovementOriginFilter>(
    persistedState?.originFilter ?? 'movimientos'
  );
  const [draftDesde, setDraftDesde] = useState(persistedState?.desde ?? '');
  const [draftHasta, setDraftHasta] = useState(persistedState?.hasta ?? '');
  const [draftCuenta, setDraftCuenta] = useState(persistedState?.cuenta ?? '');
  const [draftQuery, setDraftQuery] = useState(persistedState?.search ?? '');
  const [appliedFilters, setAppliedFilters] = useState({
    desde: persistedState?.desde ?? '',
    hasta: persistedState?.hasta ?? '',
    cuenta: persistedState?.cuenta ?? '',
    query: persistedState?.search ?? '',
  });
  const [columnFilters, setColumnFilters] = useState<DiarioColumnFilters>(
    persistedState?.columnFilters ?? EMPTY_COLUMN_FILTERS
  );

  useEffect(() => {
    if (!onPersistedStateChange) return;
    onPersistedStateChange({
      desde: appliedFilters.desde,
      hasta: appliedFilters.hasta,
      cuenta: appliedFilters.cuenta,
      search: appliedFilters.query,
      originFilter,
      columnFilters,
    });
  }, [appliedFilters, originFilter, columnFilters, onPersistedStateChange]);

  const [desktopCols, setDesktopCols] = useState<JournalColumnKey[]>(DEFAULT_DESKTOP_COLS);
  const [mobileCols, setMobileCols] = useState<JournalColumnKey[]>(DEFAULT_MOBILE_COLS);
  const [showColumnMenu, setShowColumnMenu] = useState(false);
  const columnMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      readPreferenceLocal<JournalColumnKey[]>(PREF_KEY_DESKTOP),
      readPreferenceLocal<JournalColumnKey[]>(PREF_KEY_MOBILE),
    ])
      .then(([savedDesktop, savedMobile]) => {
        if (!active) return;
        if (Array.isArray(savedDesktop)) {
          const valid = savedDesktop.filter((c): c is JournalColumnKey => ALL_COLUMNS.includes(c));
          if (valid.length > 0) setDesktopCols(valid);
        }
        if (Array.isArray(savedMobile)) {
          const valid = savedMobile.filter((c): c is JournalColumnKey => ALL_COLUMNS.includes(c));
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

  useEffect(() => {
    let active = true;
    computeLibroDiarioLocal({
      gestion: selectedGestion || undefined,
      desde: appliedFilters.desde || undefined,
      hasta: appliedFilters.hasta || undefined,
      cuenta: appliedFilters.cuenta || undefined,
      query: appliedFilters.query || undefined,
      tcVigente: defaultTc,
    })
      .then((localRows) => {
        if (active) setRows(localRows);
      })
      .catch(() => {
        if (active) setRows([]);
      });
    return () => {
      active = false;
    };
  }, [selectedGestion, appliedFilters, localVersion, defaultTc]);

  const visibleCols = isMobile ? mobileCols : desktopCols;

  const updateVisibleCols = (next: JournalColumnKey[]) => {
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

  const toggleColumn = (col: JournalColumnKey) => {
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

  const accountsByKey = useMemo(() => {
    const map = new Map<string, AccountItem>();
    for (const acc of accounts) {
      if (acc.id) map.set(acc.id, acc);
      if (acc.codigo) map.set(acc.codigo, acc);
    }
    return map;
  }, [accounts]);

  const getRowAccountName = useCallback(
    (row: JournalRow): string => {
      const cuentaId = typeof row.cuentaId === 'string' ? row.cuentaId : '';
      const acc =
        (cuentaId ? accountsByKey.get(cuentaId) : undefined) ||
        (row.cuentaCodigo ? accountsByKey.get(row.cuentaCodigo) : undefined);
      if (acc) {
        return getAccountDisplayName(acc, lang);
      }
      const fallback = (row.cuentaNombre || row.detalle || '').trim();
      if (!fallback) return t.common.noData;
      if (row.cuentaCodigo && fallback.startsWith(`${row.cuentaCodigo} — `)) {
        return fallback.slice(row.cuentaCodigo.length + 3).trim() || fallback;
      }
      return fallback;
    },
    [accountsByKey, lang, t.common.noData]
  );

  const detailFilterOptions = useMemo(() => {
    const seen = new Set<string>();
    for (const row of rows) {
      const label = getRowAccountName(row).trim();
      if (label) seen.add(label);
    }
    return Array.from(seen).sort((a, b) => a.localeCompare(b));
  }, [rows, getRowAccountName]);

  const originFilteredRows = useMemo(
    () => rows.filter((row) => matchesMovementOriginFilter(row.origen, originFilter)),
    [rows, originFilter]
  );

  const visibleRows = useMemo(
    () => applyDiarioColumnFilters(originFilteredRows, columnFilters, getRowAccountName),
    [originFilteredRows, columnFilters, getRowAccountName]
  );

  const activeColumnFilterCount = useMemo(
    () => countActiveColumnFilters(columnFilters),
    [columnFilters]
  );

  const hasPanelFilters = Boolean(
    appliedFilters.desde || appliedFilters.hasta || appliedFilters.cuenta || appliedFilters.query
  );

  const hasExcludedRows = rows.length > visibleRows.length;
  const hasActiveFilter = originFilter !== 'todos' || activeColumnFilterCount > 0;

  useEffect(() => {
    if (!hasExcludedRows && showSubtotals) {
      setShowSubtotals(false);
    }
  }, [hasExcludedRows, showSubtotals]);

  const summarizeJournalTotals = useCallback((sourceRows: JournalRow[]) => {
    const acc: Record<string, number> = {
      debeBs: 0,
      haberBs: 0,
      debeUsd: 0,
      haberUsd: 0,
      debeHoyBs: 0,
      haberHoyBs: 0,
    };
    for (const row of sourceRows) {
      for (const k of Object.keys(acc)) {
        const val = row[k as keyof JournalRow];
        if (typeof val === 'number' && Number.isFinite(val)) {
          acc[k] += val;
        }
      }
    }
    for (const k of Object.keys(acc)) {
      acc[k] = Math.round(acc[k] * 100) / 100;
    }
    return acc;
  }, []);

  const visibleTotals = useMemo(
    () => summarizeJournalTotals(visibleRows),
    [visibleRows, summarizeJournalTotals]
  );

  const completeTotals = useMemo(
    () => summarizeJournalTotals(rows),
    [rows, summarizeJournalTotals]
  );

  const handleApplyFilters = (e: React.FormEvent) => {
    e.preventDefault();
    setAppliedFilters({
      desde: draftDesde,
      hasta: draftHasta,
      cuenta: draftCuenta,
      query: draftQuery,
    });
    if (isMobile) setShowFilters(false);
  };

  const handleClearPanelFilters = () => {
    setDraftDesde('');
    setDraftHasta('');
    setDraftCuenta('');
    setDraftQuery('');
    setAppliedFilters({ desde: '', hasta: '', cuenta: '', query: '' });
  };

  const handleClearAllFilters = () => {
    handleClearPanelFilters();
    setColumnFilters(EMPTY_COLUMN_FILTERS);
  };

  const handleApplyColumnFilter = useCallback(
    (col: DiarioFilterableColumn, nextValue: unknown) => {
      setColumnFilters((prev) => ({
        ...prev,
        [col]: nextValue,
      }));
    },
    []
  );

  const handleClearColumnFilter = useCallback((col: DiarioFilterableColumn) => {
    setColumnFilters((prev) => clearSingleColumnFilter(prev, col));
  }, []);

  const buildFilterSummary = useCallback(
    (includeDisplayFilters: boolean): string | undefined => {
      const filterParts: string[] = [];
      if (includeDisplayFilters && originFilter !== 'todos') {
        filterParts.push(
          originFilter === 'movimientos' ? t.diario.movimientos : t.diario.ajustesTc
        );
      }
      if (appliedFilters.desde) filterParts.push(`${t.diario.desde}: ${appliedFilters.desde}`);
      if (appliedFilters.hasta) filterParts.push(`${t.diario.hasta}: ${appliedFilters.hasta}`);
      if (appliedFilters.cuenta) {
        const acc = accountsByKey.get(appliedFilters.cuenta);
        filterParts.push(
          `${t.diario.cuenta}: ${acc ? getAccountDisplayName(acc, lang) : appliedFilters.cuenta}`
        );
      }
      if (appliedFilters.query) filterParts.push(`${t.diario.buscar}: ${appliedFilters.query}`);
      if (includeDisplayFilters && activeColumnFilterCount > 0) {
        filterParts.push(`${t.diario.filtrosActivos}: ${activeColumnFilterCount}`);
      }
      return filterParts.length > 0 ? filterParts.join(' · ') : undefined;
    },
    [originFilter, appliedFilters, accountsByKey, lang, activeColumnFilterCount, t.diario]
  );

  const handleExportExcel = async (mode: 'filtered' | 'all' = 'all') => {
    await exportLibroDiarioXlsx(
      {
        rows: mode === 'filtered' ? visibleRows : rows,
        accounts,
        gestion: selectedGestion || '',
        tcVigente: defaultTc,
        filtersSummary: buildFilterSummary(mode === 'filtered'),
      },
      lang
    );
  };

  return (
    <div className="space-y-2.5 sm:space-y-3.5">
      {/* Header & Toolbar — clean, compact counter */}
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex items-baseline gap-2">
          <h1 className="text-[19px] sm:text-lg font-bold tracking-tight text-slate-900">
            {t.diario.title}
          </h1>
          <span className="text-xs font-medium text-slate-400 tabular-nums">
            {!hasExcludedRows
              ? `${rows.length}`
              : `${visibleRows.length}/${rows.length}`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 min-h-[38px] sm:min-h-[36px] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${
              showFilters || hasPanelFilters
                ? 'border-[#009B70]/55 bg-[#E5F5ED] text-[#006B52]'
                : 'border-slate-200/90 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Filter className="h-3.5 w-3.5" />
            <span>{showFilters ? t.diario.ocultarFiltros : t.diario.filtrar}</span>
          </button>

          {/* Column selector popover */}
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
                        <span>{t.diario.cols[col]}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <ResponsiveExportBar
            disabled={rows.length === 0}
            onExportExcel={() => handleExportExcel('all')}
            excelOptions={
              hasActiveFilter
                ? [
                    {
                      id: 'filtered',
                      label: t.excel.exportarFiltrado,
                      onSelect: () => handleExportExcel('filtered'),
                    },
                    {
                      id: 'all',
                      label: t.excel.exportarTodosMovimientos,
                      onSelect: () => handleExportExcel('all'),
                    },
                  ]
                : undefined
            }
            onExcelError={setExportError}
            buildPrintSource={() => ({
              reportId: 'diario',
              allRows: rows,
              visibleRows,
              accounts,
              gestion: selectedGestion || '',
              originFilter,
              filtersSummary: buildFilterSummary(true),
              hasActiveFilter,
              tcValor: defaultTc,
              tcFecha,
            })}
          />
        </div>
      </div>

      {exportError && (
        <div className="no-print rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-[#DC4545]">
          {exportError}
        </div>
      )}

      {/* Segmented Origin Filter + Clear All Filters Control */}
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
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

        {(activeColumnFilterCount > 0 || hasPanelFilters) && (
          <button
            type="button"
            onClick={handleClearAllFilters}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#009B70]/30 bg-[#E5F5ED] px-3 py-1.5 min-h-[34px] text-xs font-semibold text-[#006B52] hover:bg-[#d4efe2] transition-colors cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
            <span>{t.diario.limpiarTodosFiltros}</span>
            {activeColumnFilterCount > 0 && (
              <span className="text-[11px] tabular-nums text-[#006B52]">
                ({activeColumnFilterCount})
              </span>
            )}
          </button>
        )}
      </div>

      {/* Collapsible Filter Panel */}
      {showFilters && (
        <form
          onSubmit={handleApplyFilters}
          className="no-print rounded-2xl ck-surface p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
        >
          <div>
            <label htmlFor="diario-desde" className="block text-[11px] font-semibold text-slate-600 mb-1">
              {t.diario.desde}
            </label>
            <input
              id="diario-desde"
              type="date"
              value={draftDesde}
              onChange={(e) => setDraftDesde(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 min-h-[40px] sm:min-h-[36px] text-xs text-slate-800 focus:border-[#009B70] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="diario-hasta" className="block text-[11px] font-semibold text-slate-600 mb-1">
              {t.diario.hasta}
            </label>
            <input
              id="diario-hasta"
              type="date"
              value={draftHasta}
              onChange={(e) => setDraftHasta(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 min-h-[40px] sm:min-h-[36px] text-xs text-slate-800 focus:border-[#009B70] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="diario-cuenta" className="block text-[11px] font-semibold text-slate-600 mb-1">
              {t.diario.cuenta}
            </label>
            <select
              id="diario-cuenta"
              value={draftCuenta}
              onChange={(e) => setDraftCuenta(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 min-h-[40px] sm:min-h-[36px] text-xs text-slate-800 focus:border-[#009B70] focus:outline-none"
            >
              <option value="">{t.diario.todasCuentas}</option>
              {accounts.map((acc) => (
                <option key={acc.id || acc.codigo} value={acc.codigo}>
                  {acc.codigo} — {getAccountDisplayName(acc, lang)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="diario-buscar" className="block text-[11px] font-semibold text-slate-600 mb-1">
              {t.diario.buscar}
            </label>
            <input
              id="diario-buscar"
              type="text"
              value={draftQuery}
              onChange={(e) => setDraftQuery(e.target.value)}
              placeholder={t.diario.buscarPlaceholder}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 min-h-[40px] sm:min-h-[36px] text-xs text-slate-800 focus:border-[#009B70] focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="flex-1 rounded-xl bg-[#009B70] px-3 py-1.5 min-h-[40px] sm:min-h-[36px] text-xs font-semibold text-white hover:bg-[#006B52] transition-colors cursor-pointer"
            >
              {t.diario.aplicar}
            </button>
            <button
              type="button"
              onClick={handleClearPanelFilters}
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 min-h-[40px] sm:min-h-[36px] text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              {t.diario.limpiar}
            </button>
          </div>
        </form>
      )}

      {/* MOBILE VIEW (<768px): Compact iOS-native movement rows grouped by consecutive date */}
      {isMobile ? (
        <div className="space-y-2.5">
          <div className="rounded-[18px] ck-surface overflow-hidden divide-y divide-slate-100">
            {visibleRows.length === 0 ? (
              <div className="py-10 px-4 text-center">
                <p className="text-sm font-semibold text-slate-700">{t.diario.emptyTitle}</p>
                <p className="mt-1 text-xs text-slate-500 max-w-sm mx-auto">{t.diario.emptyDesc}</p>
                {(activeColumnFilterCount > 0 || hasPanelFilters) && (
                  <button
                    type="button"
                    onClick={handleClearAllFilters}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-[#009B70]/35 bg-[#E5F5ED] px-3.5 py-2 text-xs font-semibold text-[#006B52] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>{t.diario.limpiarTodosFiltros}</span>
                  </button>
                )}
              </div>
            ) : (
              (() => {
                const showDateHeader = visibleCols.includes('fecha');
                return visibleRows.map((row, idx) => {
                  const currentDate = formatDateDDMMYYYY(row.fecha);
                  const prevDate = idx > 0 ? formatDateDDMMYYYY(visibleRows[idx - 1].fecha) : null;
                  const startsDateGroup = showDateHeader && currentDate !== prevDate;
                  return (
                    <React.Fragment key={row.id || `jm-${idx}`}>
                      {startsDateGroup && (
                        <div className="bg-[#F3F6F5]/90 px-3 py-1 text-[11px] font-semibold tabular-nums text-slate-500 tracking-wide">
                          {currentDate}
                        </div>
                      )}
                      <MobileJournalCard
                        row={row}
                        visibleCols={visibleCols}
                        lang={lang}
                        accountName={getRowAccountName(row)}
                        debeLabel={t.resultados.debeLabel}
                        haberLabel={t.resultados.haberLabel}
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
                <span className="text-xs font-bold text-slate-900">{t.diario.totalContable}</span>
                {hasExcludedRows && (
                  <button
                    type="button"
                    onClick={() => setShowSubtotals((v) => !v)}
                    className="inline-flex items-center gap-0.5 rounded-lg px-2 py-1 text-[11px] font-semibold text-[#006B52] bg-[#E5F5ED] cursor-pointer"
                  >
                    <span>
                      {showSubtotals ? t.diario.ocultarSubtotales : t.diario.verSubtotales}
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
                  <p className="text-[10.5px] font-semibold text-slate-500">{t.diario.cols.debeBs}</p>
                  <p className="font-bold text-slate-900 mt-0.5">{formatAmount(completeTotals.debeBs, lang)}</p>
                  <p className="text-[11px] font-semibold text-[#006B52]">
                    {formatAmount(completeTotals.debeUsd, lang)} USD
                  </p>
                </div>
                <div className="rounded-xl bg-white border border-slate-200/75 px-3 py-2">
                  <p className="text-[10.5px] font-semibold text-slate-500">{t.diario.cols.haberBs}</p>
                  <p className="font-bold text-slate-900 mt-0.5">{formatAmount(completeTotals.haberBs, lang)}</p>
                  <p className="text-[11px] font-semibold text-[#006B52]">
                    {formatAmount(completeTotals.haberUsd, lang)} USD
                  </p>
                </div>
              </div>

              {hasExcludedRows && showSubtotals && (
                <div className="pt-2 border-t border-slate-200/75 space-y-1.5">
                  <p className="text-[11px] font-semibold text-slate-500">
                    {t.diario.subtotalFiltrado} ({visibleRows.length})
                  </p>
                  <div className="grid grid-cols-2 gap-2 text-xs tabular-nums text-slate-700">
                    <div>
                      <span className="text-[10.5px] text-slate-500 block">{t.diario.cols.debeBs}</span>
                      <span className="font-semibold">{formatAmount(visibleTotals.debeBs, lang)} Bs</span>
                      <span className="block text-[11px] text-[#006B52]">
                        {formatAmount(visibleTotals.debeUsd, lang)} USD
                      </span>
                    </div>
                    <div>
                      <span className="text-[10.5px] text-slate-500 block">{t.diario.cols.haberBs}</span>
                      <span className="font-semibold">{formatAmount(visibleTotals.haberBs, lang)} Bs</span>
                      <span className="block text-[11px] text-[#006B52]">
                        {formatAmount(visibleTotals.haberUsd, lang)} USD
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        /* DESKTOP / TABLET VIEW (>=768px): Excel/Numbers-Style Accounting Table */
        <div className="rounded-2xl ck-surface overflow-hidden">
          <StickyTableContainer ref={tableScrollRef} fillViewport>
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-700">
                  {visibleCols.map((col) => {
                    const isGlosa = col === 'glosa1' || col === 'glosa2';
                    const isNum = NUMERIC_COLS.has(col);
                    return (
                      <th
                        key={col}
                        className={`py-2.5 px-2.5 border-r last:border-r-0 border-slate-200/80 whitespace-nowrap font-semibold ${
                          isNum ? 'text-right' : 'text-left'
                        } ${isGlosa ? 'w-36 max-w-[144px]' : ''}`}
                      >
                        <div
                          className={`inline-flex items-center gap-1 ${
                            isNum ? 'justify-end w-full' : 'justify-between w-full'
                          }`}
                        >
                          <span className="truncate">{t.diario.cols[col]}</span>
                          <JournalColumnFilter
                            column={col}
                            columnLabel={t.diario.cols[col]}
                            filters={columnFilters}
                            detailOptions={col === 'detalle' ? detailFilterOptions : undefined}
                            onApply={handleApplyColumnFilter}
                            onClear={handleClearColumnFilter}
                            align={isNum ? 'right' : 'left'}
                          />
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleRows.length === 0 ? (
                  <tr>
                    <td colSpan={visibleCols.length} className="p-0">
                      <div className="py-10 px-4 text-center">
                        <p className="text-xs font-semibold text-slate-700">{t.diario.emptyTitle}</p>
                        <p className="mt-1 text-[11px] text-slate-500 max-w-md mx-auto">
                          {t.diario.emptyDesc}
                        </p>
                        {(activeColumnFilterCount > 0 || hasPanelFilters) && (
                          <button
                            type="button"
                            onClick={handleClearAllFilters}
                            className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#006B52] hover:bg-[#E5F5ED] transition-colors cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                            <span>{t.diario.limpiarTodosFiltros}</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ) : (
                  visibleRows.map((row, idx) => (
                    <JournalTableRow
                      key={row.id || `j-${idx}`}
                      row={row}
                      visibleCols={visibleCols}
                      lang={lang}
                      accountName={getRowAccountName(row)}
                      onSelect={openAsientoModal}
                    />
                  ))
                )}
              </tbody>
              {rows.length > 0 && (
                <tfoot>
                  <tr className="border-t-2 border-slate-300 bg-[#EFF4F2] font-bold text-slate-900">
                    {visibleCols.map((col, idx) => (
                      <td
                        key={`all-${col}`}
                        className={`py-2.5 px-2.5 border-r last:border-r-0 border-slate-200/80 whitespace-nowrap ${
                          NUMERIC_COLS.has(col) ? 'text-right tabular-nums' : 'text-left'
                        } ${col === 'debeUsd' || col === 'haberUsd' ? 'text-[#006B52]' : ''}`}
                      >
                        {idx === 0 ? (
                          <div className="flex items-center gap-2">
                            <span>{t.diario.totalContable}</span>
                            {hasExcludedRows && (
                              <button
                                type="button"
                                onClick={() => setShowSubtotals((v) => !v)}
                                className="no-print inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-[#006B52] hover:bg-[#E5F5ED] transition-colors cursor-pointer"
                              >
                                <span>
                                  {showSubtotals ? t.diario.ocultarSubtotales : t.diario.verSubtotales}
                                </span>
                                {showSubtotals ? (
                                  <ChevronUp className="h-3 w-3" />
                                ) : (
                                  <ChevronDown className="h-3 w-3" />
                                )}
                              </button>
                            )}
                          </div>
                        ) : SUMMABLE_COLS.has(col) ? (
                          formatAmount(completeTotals[col], lang)
                        ) : (
                          ''
                        )}
                      </td>
                    ))}
                  </tr>

                  {hasExcludedRows && showSubtotals && (
                    <tr className="border-t border-slate-200 bg-white text-slate-600">
                      {visibleCols.map((col, idx) => (
                        <td
                          key={`vis-${col}`}
                          className={`py-2 px-2.5 border-r last:border-r-0 border-slate-200/60 whitespace-nowrap ${
                            NUMERIC_COLS.has(col)
                              ? 'text-right tabular-nums font-semibold'
                              : 'text-left text-[11px] font-semibold text-slate-500'
                          }`}
                        >
                          {idx === 0
                            ? `${t.diario.subtotalFiltrado} (${visibleRows.length})`
                            : SUMMABLE_COLS.has(col)
                              ? formatAmount(visibleTotals[col], lang)
                              : ''}
                        </td>
                      ))}
                    </tr>
                  )}
                </tfoot>
              )}
            </table>
          </StickyTableContainer>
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
