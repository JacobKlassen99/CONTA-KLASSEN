import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  BookText,
  CalendarRange,
  ChevronRight,
  Download,
  FileSpreadsheet,
  HeartHandshake,
  Loader2,
  Scale,
  Table2,
} from 'lucide-react';
import { ExcelExportButton } from '../components/ExcelExportButton';
import { ReportPrintActions } from '../components/ReportPrintActions';
import { StickyTableContainer } from '../components/ui/AppleUI';
import { useI18n } from '../i18n/I18nContext';
import {
  computeBalanceComprobacionLocal,
  computeResultadosMensualesLocal,
  expandMonthlyResultsRows,
  getLocalExportConsistencyStatus,
  type ReportValidationState,
} from '../local/accountingEngine';
import { isReportPendingBackgroundSync, useLocalDataVersion } from '../local/store';
import { verifyComprobacionOnDemand, verifyMensualesOnDemand } from '../local/syncEngine';
import type {
  GestionItem,
  MonthlyResultsData,
  NavRoute,
  TrialBalanceData,
  TrialBalanceRow,
} from '../types/accounting';
import {
  ALL_GESTIONES_ID,
  formatAmount,
  formatGestionLabel,
  isAllGestiones,
} from '../utils/format';
import {
  exportBalanceComprobacionXlsx,
  exportContabilidadCompletaXlsx,
  exportResultadosMensualesXlsx,
} from '../utils/excelExport';

interface ReportesViewProps {
  selectedGestion: string;
  activeGestion?: string;
  gestiones?: GestionItem[];
  defaultTc?: number | null;
  tcFecha?: string;
  lastSyncAt?: string | null;
  onNavigate: (route: NavRoute) => void;
}

export const ReportesView: React.FC<ReportesViewProps> = ({
  selectedGestion,
  activeGestion = '',
  gestiones = [],
  defaultTc = null,
  tcFecha,
  lastSyncAt = null,
  onNavigate,
}) => {
  const { t, lang } = useI18n();
  const localVersion = useLocalDataVersion();

  const [inlineTab, setInlineTab] = useState<'none' | 'comprobacion' | 'mensuales'>('none');
  const [trialBalance, setTrialBalance] = useState<TrialBalanceData | null>(null);
  const [trialValidation, setTrialValidation] = useState<ReportValidationState>('pending_validation');
  const [trialHasOfficial, setTrialHasOfficial] = useState(false);
  const [monthly, setMonthly] = useState<MonthlyResultsData | null>(null);
  const [monthlyValidation, setMonthlyValidation] = useState<ReportValidationState>('pending_validation');
  const [monthlyHasOfficial, setMonthlyHasOfficial] = useState(false);

  const [exportGestion, setExportGestion] = useState<string>(
    selectedGestion || activeGestion || ALL_GESTIONES_ID
  );
  const [exportingComplete, setExportingComplete] = useState(false);
  const [completeError, setCompleteError] = useState<string | null>(null);
  const [inlineExportError, setInlineExportError] = useState<string | null>(null);
  const [localSyncReady, setLocalSyncReady] = useState(true);
  const [resolvedLastSyncAt, setResolvedLastSyncAt] = useState<string | null>(lastSyncAt);
  const attemptedVerifyRef = useRef<Set<string>>(new Set());
  const isPendingBgSync = isReportPendingBackgroundSync(selectedGestion);

  useEffect(() => {
    if (selectedGestion) {
      setExportGestion(selectedGestion);
    }
  }, [selectedGestion]);

  useEffect(() => {
    let active = true;
    const g = selectedGestion || '';
    Promise.all([
      computeBalanceComprobacionLocal(g),
      computeResultadosMensualesLocal(g),
      getLocalExportConsistencyStatus(),
    ])
      .then(([tb, mon, consistency]) => {
        if (!active) return;
        setTrialBalance(tb.data);
        setTrialValidation(tb.validation);
        setTrialHasOfficial(tb.hasOfficialReference);
        setMonthly(mon.data);
        setMonthlyValidation(mon.validation);
        setMonthlyHasOfficial(mon.hasOfficialReference);
        setLocalSyncReady(consistency.consistent);
        setResolvedLastSyncAt(consistency.lastSyncAt || lastSyncAt);
      })
      .catch(() => {
        if (!active) return;
        setTrialBalance(null);
        setTrialHasOfficial(false);
        setMonthly(null);
        setMonthlyHasOfficial(false);
      });
    return () => {
      active = false;
    };
  }, [selectedGestion, localVersion, lastSyncAt]);

  // Verify ONLY the specific opened inline report when uncached and not awaiting background sync
  useEffect(() => {
    const g = selectedGestion || '';
    if (
      inlineTab === 'none' ||
      !g ||
      isAllGestiones(g) ||
      isPendingBgSync ||
      (typeof navigator !== 'undefined' && navigator.onLine === false)
    ) {
      return;
    }
    if (inlineTab === 'comprobacion' && !trialHasOfficial) {
      const key = `comprobacion:${g}:${localVersion}`;
      if (!attemptedVerifyRef.current.has(key)) {
        attemptedVerifyRef.current.add(key);
        void verifyComprobacionOnDemand(g);
      }
    } else if (inlineTab === 'mensuales' && !monthlyHasOfficial) {
      const key = `mensuales:${g}:${localVersion}`;
      if (!attemptedVerifyRef.current.has(key)) {
        attemptedVerifyRef.current.add(key);
        void verifyMensualesOnDemand(g);
      }
    }
  }, [inlineTab, selectedGestion, localVersion, isPendingBgSync, trialHasOfficial, monthlyHasOfficial]);

  const expandedMonthlyRows = useMemo(
    () => expandMonthlyResultsRows(monthly, selectedGestion || '', gestiones),
    [monthly, selectedGestion, gestiones]
  );

  const formattedSyncTime = useMemo(() => {
    if (!resolvedLastSyncAt) return null;
    const d = new Date(resolvedLastSyncAt);
    if (Number.isNaN(d.getTime())) return resolvedLastSyncAt;
    return d.toLocaleString(lang === 'de' ? 'de-DE' : 'es-BO', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }, [resolvedLastSyncAt, lang]);

  const handleExportComplete = async () => {
    if (exportingComplete) return;
    setCompleteError(null);
    setExportingComplete(true);
    try {
      await exportContabilidadCompletaXlsx({
        gestion: exportGestion || ALL_GESTIONES_ID,
        activeGestion: activeGestion || undefined,
        tcVigente: defaultTc,
        lang,
      });
    } catch (err) {
      setCompleteError(err instanceof Error && err.message ? err.message : t.excel.errorGenerar);
    } finally {
      setExportingComplete(false);
    }
  };

  const getTrialRowLabel = (row: TrialBalanceRow): string => {
    if (lang === 'de') {
      return (row.nombreDe && row.nombreDe.trim()) || (row.nombreEs && row.nombreEs.trim()) || row.nombre;
    }
    return (row.nombreEs && row.nombreEs.trim()) || row.nombre || (row.nombreDe && row.nombreDe.trim()) || '';
  };

  const reports: Array<{
    id: NavRoute;
    title: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'resultados', title: t.nav.resultados, icon: BarChart3 },
    { id: 'balance', title: t.nav.balance, icon: Scale },
    { id: 'mayor', title: t.nav.mayor, icon: BookText },
    { id: 'diario', title: t.nav.diario, icon: BookOpen },
    { id: 'iglesia', title: t.nav.iglesia, icon: HeartHandshake },
  ];

  return (
    <div className="max-w-4xl space-y-5">
      <div>
        <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
          {t.reportes.title}
        </h1>
        <p className="mt-0.5 text-xs text-slate-500">{t.reportes.subtitle}</p>
      </div>

      {/* Complete Accounting Export Card */}
      <section className="rounded-2xl border border-emerald-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
        <div className="px-4 py-3 border-b border-emerald-100 bg-emerald-50/50 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <FileSpreadsheet className="h-4.5 w-4.5 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">{t.excel.exportarCompleta}</h2>
              <p className="mt-0.5 text-xs text-slate-600">{t.excel.exportarCompletaDesc}</p>
            </div>
          </div>
        </div>

        <div className="p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-5">
              <label
                htmlFor="complete-export-gestion"
                className="block text-[11px] font-medium text-slate-500 mb-1"
              >
                {t.excel.gestionExportar}
              </label>
              <select
                id="complete-export-gestion"
                value={exportGestion}
                onChange={(e) => {
                  setExportGestion(e.target.value);
                  setCompleteError(null);
                }}
                disabled={exportingComplete}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none min-h-[38px]"
              >
                <option value={ALL_GESTIONES_ID}>{t.header.todasGestiones}</option>
                {gestiones.map((g) => (
                  <option key={g.id} value={g.id}>
                    {formatGestionLabel(g)}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-7 flex sm:justify-end">
              <button
                type="button"
                onClick={() => void handleExportComplete()}
                disabled={exportingComplete || !localSyncReady}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-4 py-2 text-xs font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed min-h-[38px]"
              >
                {exportingComplete ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                ) : (
                  <Download className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>{exportingComplete ? t.excel.exportando : t.excel.exportarAhora}</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1 border-t border-slate-100">
            <span>
              {localSyncReady ? t.excel.offlineDisponible : t.excel.sinSyncPrevia}
            </span>
            {formattedSyncTime && (
              <span className="font-mono text-slate-500">
                {t.excel.ultimaSync}: {formattedSyncTime}
              </span>
            )}
          </div>

          {completeError && (
            <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
              <span>{completeError}</span>
            </div>
          )}
        </div>
      </section>

      <div className="rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] divide-y divide-slate-100 overflow-hidden">
        {reports.map((rep) => {
          const Icon = rep.icon;
          return (
            <button
              key={rep.id}
              type="button"
              onClick={() => onNavigate(rep.id)}
              className="w-full px-4 py-3 min-h-[48px] flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <Icon className="h-4 w-4 text-emerald-600 shrink-0" />
                <span className="text-[13px] font-semibold text-slate-900">{rep.title}</span>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                <span>{t.reportes.abrir}</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => {
            setInlineExportError(null);
            setInlineTab((cur) => (cur === 'comprobacion' ? 'none' : 'comprobacion'));
          }}
          className={`w-full px-4 py-3 min-h-[48px] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
            inlineTab === 'comprobacion' ? 'bg-emerald-50/50' : 'hover:bg-slate-50'
          }`}
        >
          <div className="flex items-center gap-3">
            <Table2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <span className="text-[13px] font-semibold text-slate-900">{t.reportes.comprobacion}</span>
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
            <span>{t.reportes.abrir}</span>
            <ChevronRight className={`h-3.5 w-3.5 transition-transform ${inlineTab === 'comprobacion' ? 'rotate-90' : ''}`} />
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setInlineExportError(null);
            setInlineTab((cur) => (cur === 'mensuales' ? 'none' : 'mensuales'));
          }}
          className={`w-full px-4 py-3 min-h-[48px] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
            inlineTab === 'mensuales' ? 'bg-emerald-50/50' : 'hover:bg-slate-50'
          }`}
        >
          <div className="flex items-center gap-3">
            <CalendarRange className="h-4 w-4 text-emerald-600 shrink-0" />
            <span className="text-[13px] font-semibold text-slate-900">{t.reportes.mensuales}</span>
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
            <span>{t.reportes.abrir}</span>
            <ChevronRight className={`h-3.5 w-3.5 transition-transform ${inlineTab === 'mensuales' ? 'rotate-90' : ''}`} />
          </span>
        </button>
      </div>

      {inlineExportError && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
          <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
          <span>{inlineExportError}</span>
        </div>
      )}

      {inlineTab === 'comprobacion' && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">{t.reportes.comprobacion}</h2>
              <span className="text-[11px] text-slate-500">
                {isPendingBgSync
                  ? t.reportes.pendienteActualizacion
                  : trialValidation === 'verified'
                    ? t.reportes.validationVerified
                    : trialValidation === 'official_fallback'
                      ? t.reportes.validationOfficial
                      : t.reportes.validationPending}
              </span>
            </div>
            {trialBalance && trialBalance.filas.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <ExcelExportButton
                  onExport={async () => {
                    setInlineExportError(null);
                    await exportBalanceComprobacionXlsx(
                      {
                        data: trialBalance,
                        gestion: selectedGestion || '',
                        tcVigente: defaultTc,
                      },
                      lang
                    );
                  }}
                  onError={(msg) => setInlineExportError(msg)}
                />
                <ReportPrintActions
                  compactOnMobile
                  buildSource={() => ({
                    reportId: 'comprobacion',
                    data: trialBalance,
                    gestion: selectedGestion || '',
                    tcValor: defaultTc,
                    tcFecha,
                  })}
                />
              </div>
            )}
          </div>
          {!trialBalance || trialBalance.filas.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-4 text-xs text-slate-500">
              {t.reportes.sinDatosOficiales}
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
              <StickyTableContainer maxHeightClass="max-h-[62vh]">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                      <th className="py-2 px-3 text-left">{t.resultados.cuenta}</th>
                      <th className="py-2 px-3 text-right">{t.reportes.debeBs}</th>
                      <th className="py-2 px-3 text-right">{t.reportes.haberBs}</th>
                      <th className="py-2 px-3 text-right">{t.reportes.deudorBs}</th>
                      <th className="py-2 px-3 text-right">{t.reportes.acreedorBs}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {trialBalance.filas.map((row) => (
                      <tr key={row.cuentaId || row.codigo || row.nombre} className="hover:bg-slate-50/60">
                        <td className="py-1.5 px-3 text-slate-800">{getTrialRowLabel(row)}</td>
                        <td className="py-1.5 px-3 text-right font-mono tabular-nums">{formatAmount(row.debeBs, lang)}</td>
                        <td className="py-1.5 px-3 text-right font-mono tabular-nums">{formatAmount(row.haberBs, lang)}</td>
                        <td className="py-1.5 px-3 text-right font-mono tabular-nums">{formatAmount(row.saldoDeudorBs, lang)}</td>
                        <td className="py-1.5 px-3 text-right font-mono tabular-nums">{formatAmount(row.saldoAcreedorBs, lang)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                      <td className="py-2 px-3">{t.diario.totales}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{formatAmount(trialBalance.totalDebeBs, lang)}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{formatAmount(trialBalance.totalHaberBs, lang)}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{formatAmount(trialBalance.totalSaldoDeudorBs, lang)}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{formatAmount(trialBalance.totalSaldoAcreedorBs, lang)}</td>
                    </tr>
                  </tfoot>
                </table>
              </StickyTableContainer>
            </div>
          )}
        </section>
      )}

      {inlineTab === 'mensuales' && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">{t.reportes.mensuales}</h2>
              <span className="text-[11px] text-slate-500">
                {isPendingBgSync
                  ? t.reportes.pendienteActualizacion
                  : monthlyValidation === 'verified'
                    ? t.reportes.validationVerified
                    : monthlyValidation === 'official_fallback'
                      ? t.reportes.validationOfficial
                      : t.reportes.validationPending}
              </span>
            </div>
            {monthly && expandedMonthlyRows.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <ExcelExportButton
                  onExport={async () => {
                    setInlineExportError(null);
                    await exportResultadosMensualesXlsx(
                      {
                        data: monthly,
                        rows: expandedMonthlyRows,
                        gestiones,
                        gestion: selectedGestion || '',
                        tcVigente: defaultTc,
                      },
                      lang
                    );
                  }}
                  onError={(msg) => setInlineExportError(msg)}
                />
                <ReportPrintActions
                  compactOnMobile
                  buildSource={() => ({
                    reportId: 'mensuales',
                    data: monthly,
                    rows: expandedMonthlyRows,
                    gestiones,
                    gestion: selectedGestion || '',
                    tcValor: defaultTc,
                    tcFecha,
                  })}
                />
              </div>
            )}
          </div>
          {!monthly || expandedMonthlyRows.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-4 text-xs text-slate-500">
              {t.reportes.sinDatosOficiales}
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
              <StickyTableContainer maxHeightClass="max-h-[62vh]">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                      <th className="py-2 px-3 text-left">{t.reportes.mes}</th>
                      <th className="py-2 px-3 text-right">{t.inicio.ingresos} Bs</th>
                      <th className="py-2 px-3 text-right">{t.inicio.gastos} Bs</th>
                      <th className="py-2 px-3 text-right">{t.inicio.resultado} Bs</th>
                      <th className="py-2 px-3 text-right">{t.inicio.resultado} USD</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {expandedMonthlyRows.map((row) => (
                      <tr key={row.mes} className="hover:bg-slate-50/60">
                        <td className="py-1.5 px-3 font-mono text-slate-700">{row.mes}</td>
                        <td className="py-1.5 px-3 text-right font-mono tabular-nums">{formatAmount(row.ingresosBs, lang)}</td>
                        <td className="py-1.5 px-3 text-right font-mono tabular-nums">{formatAmount(row.gastosBs, lang)}</td>
                        <td className="py-1.5 px-3 text-right font-mono tabular-nums font-medium">{formatAmount(row.resultadoBs, lang)}</td>
                        <td className="py-1.5 px-3 text-right font-mono tabular-nums text-emerald-800">{formatAmount(row.resultadoUsd, lang)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                      <td className="py-2 px-3">{t.diario.totales}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{formatAmount(monthly.totalIngresosBs, lang)}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{formatAmount(monthly.totalGastosBs, lang)}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{formatAmount(monthly.totalResultadoBs, lang)}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-800">{formatAmount(monthly.totalResultadoUsd, lang)}</td>
                    </tr>
                  </tfoot>
                </table>
              </StickyTableContainer>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
