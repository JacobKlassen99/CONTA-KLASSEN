import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Columns3, RefreshCw, RotateCcw } from 'lucide-react';
import { AsientoDetailModal } from '../components/AsientoDetailModal';
import { EmptyStateBox, ErrorStateBox } from '../components/StateFeedback';
import { useI18n } from '../i18n/I18nContext';
import { computeLibroMayorLocal, type ReportValidationState } from '../local/accountingEngine';
import {
  readPreferenceLocal,
  useLocalDataVersion,
  writePreferenceLocal,
} from '../local/store';
import { fetchAndCacheMayorAccount } from '../local/syncEngine';
import type { AccountItem, LedgerData, LedgerRow } from '../types/accounting';
import {
  formatAmount,
  formatDateDDMMYYYY,
  formatRate,
  getAccountDisplayName,
  isAllGestiones,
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
  onSelectAccount: (code: string) => void;
}

export const LibroMayorView: React.FC<LibroMayorViewProps> = ({
  selectedGestion,
  accounts,
  selectedAccount,
  defaultTc,
  onSelectAccount,
}) => {
  const { t, lang } = useI18n();
  const localVersion = useLocalDataVersion();

  const [selectedRow, setSelectedRow] = useState<{
    movimientoId?: string;
    asientoId: string;
    origen?: string;
  } | null>(null);
  const savedScrollRef = useRef<{ winY: number; tableLeft: number }>({ winY: 0, tableLeft: 0 });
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

  const openAsientoModal = (row: LedgerRow) => {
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

  const [ledger, setLedger] = useState<LedgerData | null>(null);
  const [validation, setValidation] = useState<ReportValidationState>('verified');
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const summaryMetrics = [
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

  const validationNote =
    selectedAccount && ledger
      ? validation === 'verified'
        ? t.reportes.validationVerified
        : validation === 'official_fallback'
          ? t.reportes.validationOfficial
          : t.reportes.validationPending
      : null;

  const renderCell = (row: LedgerRow, col: MayorColumnKey) => {
    switch (col) {
      case 'fecha':
        return (
          <span className="font-mono text-slate-600 whitespace-nowrap">
            {formatDateDDMMYYYY(row.fecha)}
          </span>
        );
      case 'glosa1':
        return <span className="text-slate-800">{row.glosa1 || ''}</span>;
      case 'glosa2':
        return <span className="text-slate-500">{row.glosa2 || ''}</span>;
      case 'tc':
        return (
          <span className="font-mono tabular-nums text-slate-500">
            {formatRate(row.tc, lang)}
          </span>
        );
      case 'saldoUsd':
        return (
          <span className="font-mono font-medium tabular-nums text-emerald-800">
            {row.saldoUsd !== null && row.saldoUsd !== undefined ? formatAmount(row.saldoUsd, lang) : ''}
          </span>
        );
      case 'saldoBs':
        return (
          <span className="font-mono font-medium tabular-nums text-slate-800">
            {row.saldoBs !== null && row.saldoBs !== undefined ? formatAmount(row.saldoBs, lang) : ''}
          </span>
        );
      case 'saldoHoyBs':
        return (
          <span className="font-mono font-semibold tabular-nums text-slate-900">
            {row.saldoHoyBs !== null && row.saldoHoyBs !== undefined
              ? formatAmount(row.saldoHoyBs, lang)
              : ''}
          </span>
        );
      default: {
        const val = row[col] as number | null | undefined;
        return (
          <span className="font-mono tabular-nums text-slate-800">
            {val !== null && val !== undefined ? formatAmount(val, lang) : ''}
          </span>
        );
      }
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div>
          <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
            {t.mayor.title}
          </h1>
          {validationNote && (
            <p className="text-[11px] text-slate-500 mt-0.5">{validationNote}</p>
          )}
        </div>

        <div className="no-print flex items-center gap-2">
          <label htmlFor="mayor-account-select" className="sr-only">
            {t.mayor.seleccionarCuenta}
          </label>
          <select
            id="mayor-account-select"
            value={selectedAccount}
            onChange={(e) => onSelectAccount(e.target.value)}
            className="w-full sm:w-72 rounded-lg border border-slate-200 bg-white px-3 py-1.5 min-h-[36px] text-xs font-medium text-slate-800 focus:border-emerald-600 focus:outline-none"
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 h-9 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Columns3 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t.diario.columnas}</span>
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
                        <span>{t.mayor.cols[col]}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleVerifyWithServer()}
            disabled={verifying || !selectedAccount}
            aria-label={t.header.actualizar}
            title={t.iglesia.consultarServidor}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${verifying ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Compact 4-column balance metrics strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 rounded-xl border border-slate-200 bg-white divide-y lg:divide-y-0 lg:divide-x divide-slate-200 overflow-hidden">
        {summaryMetrics.map((m) => (
          <div key={m.label} className="px-3.5 py-2.5 flex flex-col justify-between">
            <span className="text-[11px] font-medium text-slate-500">{m.label}</span>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs sm:text-sm font-semibold tabular-nums text-slate-900">
                {m.bs !== null && m.bs !== undefined ? `${formatAmount(m.bs, lang)} Bs` : t.common.noData}
              </span>
              {m.usd !== null && m.usd !== undefined && (
                <span className="font-mono text-[11px] tabular-nums text-emerald-700">
                  {formatAmount(m.usd, lang)} USD
                </span>
              )}
            </div>
          </div>
        ))}
      </div>

      {error && <ErrorStateBox message={error} onRetry={() => void handleVerifyWithServer()} />}

      {!selectedAccount ? (
        <EmptyStateBox title={t.mayor.emptySelectTitle} description={t.mayor.emptySelectDesc} />
      ) : (
        <div className="space-y-2">
          {rows.length > 0 && (
            <p className="no-print text-[11px] text-slate-500">{t.asientoDetail.hintClickRow}</p>
          )}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div ref={tableScrollRef} className="overflow-x-auto ledger-scroll">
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
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={visibleCols.length} className="py-10 px-4 text-center">
                        <p className="text-xs font-semibold text-slate-700">{t.mayor.emptyRowsTitle}</p>
                        <p className="mt-1 text-[11px] text-slate-500">{t.mayor.emptyRowsDesc}</p>
                      </td>
                    </tr>
                  ) : (
                    rows.map((row, idx) => (
                      <tr
                        key={row.id ? `${row.id}-${idx}` : `m-${idx}`}
                        onClick={() => openAsientoModal(row)}
                        className="hover:bg-emerald-50/40 transition-colors cursor-pointer"
                      >
                        {visibleCols.map((col, cIdx) => (
                          <td
                            key={col}
                            className={`py-1.5 px-2.5 ${
                              NUMERIC_COLS.has(col)
                                ? 'text-right whitespace-nowrap'
                                : col === 'glosa1'
                                  ? 'max-w-[220px] truncate'
                                  : col === 'glosa2'
                                    ? 'max-w-[200px] truncate'
                                    : 'whitespace-nowrap'
                            } ${
                              col === 'saldoHoyBs' ? 'bg-slate-50/40' : ''
                            } ${cIdx < visibleCols.length - 1 ? 'border-r border-slate-100' : ''}`}
                          >
                            {renderCell(row, col)}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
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
