import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Columns3, Filter, RotateCcw, X } from 'lucide-react';
import { AsientoDetailModal } from '../components/AsientoDetailModal';
import { ExcelExportButton } from '../components/ExcelExportButton';
import { JournalColumnFilter } from '../components/JournalColumnFilter';
import { ReportPrintActions } from '../components/ReportPrintActions';
import { SegmentedControl } from '../components/ui/AppleUI';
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
      className="hover:bg-emerald-50/45 transition-colors cursor-pointer"
    >
      {visibleCols.map((col) => {
        const isGlosa = col === 'glosa1' || col === 'glosa2';
        let content: React.ReactNode;
        switch (col) {
          case 'fecha':
            content = (
              <span className="font-mono text-slate-600 whitespace-nowrap">
                {formatDateDDMMYYYY(row.fecha)}
              </span>
            );
            break;
          case 'detalle':
            content = <span className="font-medium text-slate-900">{accountName}</span>;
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
              <span className="font-mono tabular-nums text-slate-500">{formatRate(row.tc, lang)}</span>
            );
            break;
          default: {
            const num = row[col] as number | null | undefined;
            const isUsdCol = col === 'debeUsd' || col === 'haberUsd';
            content = (
              <span
                className={`font-mono tabular-nums ${
                  isUsdCol ? 'text-emerald-800/90' : 'text-slate-800'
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
            className={`py-2 px-2.5 border-r last:border-r-0 border-slate-100/90 ${
              NUMERIC_COLS.has(col)
                ? 'text-right whitespace-nowrap'
                : isGlosa
                  ? 'text-left w-36 max-w-[144px] truncate'
                  : 'text-left max-w-[210px] truncate'
            }`}
          >
            {content}
          </td>
        );
      })}
    </tr>
  )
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

  // Sync filter state back to App so back navigation preserves all filters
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

  // Independent column preferences for desktop & mobile stored in IndexedDB
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 1023px)').matches : false
  );
  const [desktopCols, setDesktopCols] = useState<JournalColumnKey[]>(DEFAULT_DESKTOP_COLS);
  const [mobileCols, setMobileCols] = useState<JournalColumnKey[]>(DEFAULT_MOBILE_COLS);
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

  // Query IndexedDB locally (asientos + movimientos + cuentas + tiposCambio)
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

  const visibleCols = isMobileViewport ? mobileCols : desktopCols;

  const updateVisibleCols = (next: JournalColumnKey[]) => {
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

  const toggleColumn = (col: JournalColumnKey) => {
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

  // Unique account display labels available in the current dataset for Detalle multi-select filter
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
    <div className="space-y-3.5">
      {/* Toolbar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2.5">
            <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
              {t.diario.title}
            </h1>
            <span className="text-xs text-slate-400 font-mono tabular-nums">
              {!hasExcludedRows
                ? `${rows.length} ${t.diario.registros}`
                : `${visibleRows.length} / ${rows.length} ${t.diario.registros}`}
            </span>
          </div>
          {visibleRows.length > 0 && (
            <p className="text-[11px] text-slate-500 mt-0.5">{t.asientoDetail.hintClickRow}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 min-h-[36px] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              showFilters || hasPanelFilters
                ? 'border-emerald-600/70 bg-emerald-50 text-emerald-800'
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
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-3 py-1.5 min-h-[36px] text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Columns3 className="h-3.5 w-3.5" />
              <span>{t.diario.columnas}</span>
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
                        <span>{t.diario.cols[col]}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <ExcelExportButton
            onExport={() => handleExportExcel('all')}
            options={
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
            onError={setExportError}
            compactOnMobile
          />

          <ReportPrintActions
            compactOnMobile
            disabled={rows.length === 0}
            buildSource={() => ({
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
        <div className="no-print rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700">
          {exportError}
        </div>
      )}

      {/* Segmented Origin Filter + Clear All Filters Control */}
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

        {(activeColumnFilterCount > 0 || hasPanelFilters) && (
          <button
            type="button"
            onClick={handleClearAllFilters}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 min-h-[34px] text-xs font-semibold text-emerald-800 hover:bg-emerald-100/70 transition-colors cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
            <span>{t.diario.limpiarTodosFiltros}</span>
            {activeColumnFilterCount > 0 && (
              <span className="font-mono text-[11px] tabular-nums text-emerald-700">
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
          className="no-print rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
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
              className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 min-h-[36px] text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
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
              className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 min-h-[36px] text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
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
              className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 min-h-[36px] text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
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
              className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 min-h-[36px] text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="flex-1 rounded-xl bg-emerald-600 px-3 py-1.5 min-h-[36px] text-xs font-semibold text-white hover:bg-emerald-700 transition-colors cursor-pointer"
            >
              {t.diario.aplicar}
            </button>
            <button
              type="button"
              onClick={handleClearPanelFilters}
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 min-h-[36px] text-xs font-medium text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              {t.diario.limpiar}
            </button>
          </div>
        </form>
      )}

      {/* Excel/Numbers-Style Accounting Table with Sticky Headers + Per-Column Filters */}
      <div className="rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
        <div
          ref={tableScrollRef}
          className="ck-table-scroll overflow-auto overscroll-contain ledger-scroll max-h-[calc(100dvh-250px)]"
        >
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                {visibleCols.map((col) => {
                  const isGlosa = col === 'glosa1' || col === 'glosa2';
                  const isNum = NUMERIC_COLS.has(col);
                  return (
                    <th
                      key={col}
                      className={`py-2 px-2.5 border-r last:border-r-0 border-slate-200/70 whitespace-nowrap font-semibold ${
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
                          className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 transition-colors cursor-pointer"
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
                {/* Primary Accounting Total Row (always reflects complete accounting totals) */}
                <tr className="border-t-2 border-slate-200 bg-slate-50/95 font-semibold text-slate-900">
                  {visibleCols.map((col, idx) => (
                    <td
                      key={`all-${col}`}
                      className={`py-2.5 px-2.5 border-r last:border-r-0 border-slate-200/70 whitespace-nowrap ${
                        NUMERIC_COLS.has(col) ? 'text-right font-mono tabular-nums' : 'text-left'
                      }`}
                    >
                      {idx === 0 ? (
                        <div className="flex items-center gap-2">
                          <span>{t.diario.totalContable}</span>
                          {hasExcludedRows && (
                            <button
                              type="button"
                              onClick={() => setShowSubtotals((v) => !v)}
                              className="no-print inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100/70 transition-colors cursor-pointer"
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

                {/* Optional Secondary Filtered Subtotal Row (only shown when expanded & filters exclude rows) */}
                {hasExcludedRows && showSubtotals && (
                  <tr className="border-t border-slate-200/80 bg-white text-slate-600">
                    {visibleCols.map((col, idx) => (
                      <td
                        key={`vis-${col}`}
                        className={`py-2 px-2.5 border-r last:border-r-0 border-slate-200/60 whitespace-nowrap ${
                          NUMERIC_COLS.has(col)
                            ? 'text-right font-mono tabular-nums font-medium'
                            : 'text-left text-[11px] font-medium text-slate-500'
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
        </div>
      </div>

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
