import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Columns3, Download, Filter, Printer, RotateCcw } from 'lucide-react';
import { AsientoDetailModal } from '../components/AsientoDetailModal';
import { useI18n } from '../i18n/I18nContext';
import { computeLibroDiarioLocal } from '../local/accountingEngine';
import {
  readPreferenceLocal,
  useLocalDataVersion,
  writePreferenceLocal,
} from '../local/store';
import type { AccountItem, JournalRow } from '../types/accounting';
import {
  exportTableToExcel,
  formatAmount,
  formatDateDDMMYYYY,
  formatRate,
  getAccountDisplayName,
  isAllGestiones,
} from '../utils/format';

type JournalColumnKey =
  | 'fecha'
  | 'detalle'
  | 'glosa1'
  | 'glosa2'
  | 'debeBs'
  | 'haberBs'
  | 'debeUsd'
  | 'haberUsd'
  | 'tc'
  | 'debeHoyBs'
  | 'haberHoyBs';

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
const DEFAULT_MOBILE_COLS: JournalColumnKey[] = ['fecha', 'detalle', 'debeBs', 'haberBs', 'debeUsd', 'haberUsd'];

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
}

export const LibroDiarioView: React.FC<LibroDiarioViewProps> = ({
  selectedGestion,
  accounts,
  defaultTc,
}) => {
  const { t, lang } = useI18n();
  const localVersion = useLocalDataVersion();

  const [rows, setRows] = useState<JournalRow[]>([]);
  const [selectedRow, setSelectedRow] = useState<{
    movimientoId?: string;
    asientoId: string;
    origen?: string;
  } | null>(null);
  const savedScrollRef = useRef<{ winY: number; tableLeft: number }>({ winY: 0, tableLeft: 0 });
  const pendingScrollRestoreRef = useRef(false);
  const mutatedDuringModalRef = useRef(false);
  const tableScrollRef = useRef<HTMLDivElement>(null);

  const openAsientoModal = (row: JournalRow) => {
    const asientoId = row.asientoId || row.id;
    if (!asientoId) return;
    savedScrollRef.current = {
      winY: window.scrollY,
      tableLeft: tableScrollRef.current?.scrollLeft ?? 0,
    };
    mutatedDuringModalRef.current = false;
    setSelectedRow({
      movimientoId: row.id ? String(row.id) : undefined,
      asientoId: String(asientoId),
      origen: typeof row.origen === 'string' ? row.origen : undefined,
    });
  };

  const restoreSavedScroll = () => {
    window.scrollTo({ top: savedScrollRef.current.winY });
    if (tableScrollRef.current) {
      tableScrollRef.current.scrollLeft = savedScrollRef.current.tableLeft;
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

  // Filters hidden by default until user presses "Filtrar"
  const [showFilters, setShowFilters] = useState(false);
  const [draftDesde, setDraftDesde] = useState('');
  const [draftHasta, setDraftHasta] = useState('');
  const [draftCuenta, setDraftCuenta] = useState('');
  const [draftQuery, setDraftQuery] = useState('');
  const [appliedFilters, setAppliedFilters] = useState({ desde: '', hasta: '', cuenta: '', query: '' });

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
    ]).then(([savedDesktop, savedMobile]) => {
      if (!active) return;
      if (Array.isArray(savedDesktop)) {
        const valid = savedDesktop.filter((c): c is JournalColumnKey => ALL_COLUMNS.includes(c));
        if (valid.length > 0) setDesktopCols(valid);
      }
      if (Array.isArray(savedMobile)) {
        const valid = savedMobile.filter((c): c is JournalColumnKey => ALL_COLUMNS.includes(c));
        if (valid.length > 0) setMobileCols(valid);
      }
    }).catch(() => {});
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

  // Query IndexedDB locally (asientos + movimientos + cuentas + tiposCambio, zero network per filter/view switch)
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

  const totals = useMemo(() => {
    const acc: Record<string, number> = {
      debeBs: 0,
      haberBs: 0,
      debeUsd: 0,
      haberUsd: 0,
      debeHoyBs: 0,
      haberHoyBs: 0,
    };
    for (const row of rows) {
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
  }, [rows]);

  const handleApplyFilters = (e: React.FormEvent) => {
    e.preventDefault();
    setAppliedFilters({
      desde: draftDesde,
      hasta: draftHasta,
      cuenta: draftCuenta,
      query: draftQuery,
    });
  };

  const handleClearFilters = () => {
    setDraftDesde('');
    setDraftHasta('');
    setDraftCuenta('');
    setDraftQuery('');
    setAppliedFilters({ desde: '', hasta: '', cuenta: '', query: '' });
  };

  const accountsByKey = useMemo(() => {
    const map = new Map<string, AccountItem>();
    for (const acc of accounts) {
      if (acc.id) map.set(acc.id, acc);
      if (acc.codigo) map.set(acc.codigo, acc);
    }
    return map;
  }, [accounts]);

  const getRowAccountName = (row: JournalRow): string => {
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
  };

  const handleExportExcel = () => {
    const specs = visibleCols.map((key) => ({
      header: t.diario.cols[key],
      numeric: NUMERIC_COLS.has(key),
    }));
    const dataRows = rows.map((row) =>
      visibleCols.map((key) => {
        if (key === 'fecha') return formatDateDDMMYYYY(row.fecha);
        if (key === 'detalle') return getRowAccountName(row);
        const val = row[key];
        return val === undefined ? null : (val as string | number | null);
      })
    );
    const totalRow =
      rows.length > 0
        ? visibleCols.map((key, idx) => {
            if (idx === 0) return t.diario.totales;
            if (SUMMABLE_COLS.has(key)) return totals[key];
            return '';
          })
        : undefined;

    exportTableToExcel(
      `conta-klassen-diario-${isAllGestiones(selectedGestion) ? 'todas' : selectedGestion || 'periodo'}.xls`,
      t.diario.title,
      specs,
      dataRows,
      totalRow
    );
  };

  const renderCell = (row: JournalRow, key: JournalColumnKey) => {
    switch (key) {
      case 'fecha':
        return <span className="font-mono text-slate-600 whitespace-nowrap">{formatDateDDMMYYYY(row.fecha)}</span>;
      case 'detalle':
        return <span className="font-medium text-slate-900">{getRowAccountName(row)}</span>;
      case 'glosa1':
        return (
          <span title={row.glosa1 || undefined} className="text-slate-700">
            {row.glosa1 || ''}
          </span>
        );
      case 'glosa2':
        return (
          <span title={row.glosa2 || undefined} className="text-slate-500">
            {row.glosa2 || ''}
          </span>
        );
      case 'tc':
        return <span className="font-mono tabular-nums text-slate-600">{formatRate(row.tc, lang)}</span>;
      default: {
        const num = row[key] as number | null | undefined;
        return (
          <span className="font-mono tabular-nums text-slate-800">
            {num !== null && num !== undefined ? formatAmount(num, lang) : ''}
          </span>
        );
      }
    }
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
              {rows.length} {t.diario.registros}
            </span>
          </div>
          {rows.length > 0 && (
            <p className="text-[11px] text-slate-500 mt-0.5">{t.asientoDetail.hintClickRow}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 min-h-[36px] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              showFilters
                ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 min-h-[36px] text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Columns3 className="h-3.5 w-3.5" />
              <span>{t.diario.columnas}</span>
            </button>

            {showColumnMenu && (
              <div className="absolute right-0 mt-1.5 w-60 rounded-xl border border-slate-200 bg-white p-3 shadow-lg z-30">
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
                        className="flex items-center gap-2 rounded-md px-1.5 py-1 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer select-none"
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

          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 min-h-[36px] text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t.diario.exportarExcel}</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 min-h-[36px] text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t.diario.imprimir}</span>
          </button>
        </div>
      </div>

      {/* Collapsible Filter Panel (hidden until clicking Filtrar) */}
      {showFilters && (
        <form
          onSubmit={handleApplyFilters}
          className="no-print rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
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
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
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
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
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
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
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
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="flex-1 rounded-lg bg-emerald-600 px-3 py-1.5 min-h-[34px] text-xs font-semibold text-white hover:bg-emerald-700 transition-colors cursor-pointer"
            >
              {t.diario.aplicar}
            </button>
            <button
              type="button"
              onClick={handleClearFilters}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 min-h-[34px] text-xs font-medium text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              {t.diario.limpiar}
            </button>
          </div>
        </form>
      )}

      {/* Compact Excel-like Accounting Table (Instant from IndexedDB) */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div ref={tableScrollRef} className="overflow-x-auto ledger-scroll">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                {visibleCols.map((col) => {
                  const isGlosa = col === 'glosa1' || col === 'glosa2';
                  return (
                    <th
                      key={col}
                      className={`py-2 px-2.5 border-r last:border-r-0 border-slate-200/70 whitespace-nowrap font-semibold ${
                        NUMERIC_COLS.has(col) ? 'text-right' : 'text-left'
                      } ${isGlosa ? 'w-32 max-w-[130px]' : ''}`}
                    >
                      {t.diario.cols[col]}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={visibleCols.length} className="p-0">
                    <div className="py-10 px-4 text-center">
                      <p className="text-xs font-semibold text-slate-700">{t.diario.emptyTitle}</p>
                      <p className="mt-1 text-[11px] text-slate-500 max-w-md mx-auto">{t.diario.emptyDesc}</p>
                    </div>
                  </td>
                </tr>
              ) : (
                rows.map((row, idx) => (
                  <tr
                    key={row.id || `j-${idx}`}
                    onClick={() => openAsientoModal(row)}
                    className="hover:bg-emerald-50/40 transition-colors cursor-pointer"
                  >
                    {visibleCols.map((col) => {
                      const isGlosa = col === 'glosa1' || col === 'glosa2';
                      return (
                        <td
                          key={col}
                          className={`py-1.5 px-2.5 border-r last:border-r-0 border-slate-100 ${
                            NUMERIC_COLS.has(col)
                              ? 'text-right whitespace-nowrap'
                              : isGlosa
                                ? 'text-left w-32 max-w-[130px] truncate'
                                : 'text-left max-w-[200px] truncate'
                          }`}
                        >
                          {renderCell(row, col)}
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                  {visibleCols.map((col, idx) => (
                    <td
                      key={col}
                      className={`py-2 px-2.5 border-r last:border-r-0 border-slate-200/70 whitespace-nowrap ${
                        NUMERIC_COLS.has(col) ? 'text-right font-mono tabular-nums' : 'text-left'
                      }`}
                    >
                      {idx === 0
                        ? t.diario.totales
                        : SUMMABLE_COLS.has(col)
                          ? formatAmount(totals[col], lang)
                          : ''}
                    </td>
                  ))}
                </tr>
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
