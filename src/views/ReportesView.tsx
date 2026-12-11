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
import {
  ResponsiveExportBar,
  SettingsIconTile,
  StickyTableContainer,
  type IconTileTone,
} from '../components/ui/AppleUI';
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
  const comprobacionSectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (inlineTab === 'comprobacion' && comprobacionSectionRef.current) {
      requestAnimationFrame(() => {
        comprobacionSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }, [inlineTab]);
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
    tone: IconTileTone;
  }> = [
    { id: 'resultados', title: t.nav.resultados, icon: BarChart3, tone: 'emerald' },
    { id: 'balance', title: t.nav.balance, icon: Scale, tone: 'blue' },
    { id: 'mayor', title: t.nav.mayor, icon: BookText, tone: 'indigo' },
    { id: 'diario', title: t.nav.diario, icon: BookOpen, tone: 'teal' },
    { id: 'iglesia', title: t.nav.iglesia, icon: HeartHandshake, tone: 'amber' },
  ];

  return (
    <div className="max-w-6xl space-y-5">
      <div>
        <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900">
          {t.reportes.title}
        </h1>
      </div>

      {/* Complete Accounting Export Card */}
      <section className="ck-surface rounded-2xl overflow-hidden border border-[#009B70]/20">
        <div className="px-4 py-3.5 border-b border-[#009B70]/15 bg-[#E5F5ED]/65 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <SettingsIconTile icon={FileSpreadsheet} tone="emerald" />
            <div>
              <h2 className="text-sm font-bold text-[#006B52]">{t.excel.exportarCompleta}</h2>
              <p className="mt-0.5 text-xs text-slate-600">{t.excel.exportarCompletaDesc}</p>
            </div>
          </div>
        </div>

        <div className="p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-5">
              <label
                htmlFor="complete-export-gestion"
                className="block text-[11px] font-semibold text-slate-600 mb-1"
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
                className="w-full rounded-xl border border-slate-200/90 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#009B70] focus:ring-2 focus:ring-[#009B70]/15 focus:outline-none min-h-[42px]"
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
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#009B70] hover:bg-[#006B52] disabled:opacity-50 text-white px-4 py-2 text-xs font-semibold shadow-xs transition-colors cursor-pointer disabled:cursor-not-allowed min-h-[42px]"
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

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-2 border-t border-slate-100">
            <span>
              {localSyncReady ? t.excel.offlineDisponible : t.excel.sinSyncPrevia}
            </span>
            {formattedSyncTime && (
              <span className="tabular-nums text-slate-500">
                {t.excel.ultimaSync}: {formattedSyncTime}
              </span>
            )}
          </div>

          {completeError && (
            <div className="flex items-center gap-2 rounded-xl border border-[#DC4545]/25 bg-[#DC4545]/8 px-3 py-2 text-xs text-[#B83232]">
              <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0" />
              <span>{completeError}</span>
            </div>
          )}
        </div>
      </section>

      {/* Grouped Report List */}
      <div className="ck-surface rounded-2xl divide-y divide-slate-100 overflow-hidden">
        {reports.map((rep) => (
          <button
            key={rep.id}
            type="button"
            onClick={() => onNavigate(rep.id)}
            className="w-full px-3.5 sm:px-4 py-2.5 min-h-[52px] flex items-center justify-between gap-3 text-left hover:bg-slate-50/80 active:bg-slate-100/70 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <SettingsIconTile icon={rep.icon} tone={rep.tone} />
              <span className="text-[13.5px] font-semibold text-slate-900 truncate">{rep.title}</span>
            </div>
            <ChevronRight className="h-4 w-4 text-slate-300 shrink-0" />
          </button>
        ))}

        <button
          type="button"
          onClick={() => {
            setInlineExportError(null);
            setInlineTab((cur) => (cur === 'comprobacion' ? 'none' : 'comprobacion'));
          }}
          className={`w-full px-3.5 sm:px-4 py-2.5 min-h-[52px] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
            inlineTab === 'comprobacion' ? 'bg-[#E5F5ED]/60' : 'hover:bg-slate-50/80 active:bg-slate-100/70'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <SettingsIconTile icon={Table2} tone="teal" />
            <span className="text-[13.5px] font-semibold text-slate-900 truncate">
              {t.reportes.comprobacion}
            </span>
          </div>
          <ChevronRight
            className={`h-4 w-4 shrink-0 transition-transform ${
              inlineTab === 'comprobacion' ? 'rotate-90 text-[#009B70]' : 'text-slate-300'
            }`}
          />
        </button>

        <button
          type="button"
          onClick={() => {
            setInlineExportError(null);
            setInlineTab((cur) => (cur === 'mensuales' ? 'none' : 'mensuales'));
          }}
          className={`w-full px-3.5 sm:px-4 py-2.5 min-h-[52px] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
            inlineTab === 'mensuales' ? 'bg-[#EEEDF7]/80' : 'hover:bg-slate-50/80 active:bg-slate-100/70'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <SettingsIconTile icon={CalendarRange} tone="violet" />
            <span className="text-[13.5px] font-semibold text-slate-900 truncate">
              {t.reportes.mensuales}
            </span>
          </div>
          <ChevronRight
            className={`h-4 w-4 shrink-0 transition-transform ${
              inlineTab === 'mensuales' ? 'rotate-90 text-[#6462A6]' : 'text-slate-300'
            }`}
          />
        </button>
      </div>

      {inlineExportError && (
        <div className="flex items-center gap-2 rounded-xl border border-[#DC4545]/25 bg-[#DC4545]/8 px-3.5 py-2.5 text-xs text-[#B83232]">
          <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0" />
          <span>{inlineExportError}</span>
        </div>
      )}

      {inlineTab === 'comprobacion' && (
        <section ref={comprobacionSectionRef} className="space-y-3 scroll-mt-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">{t.reportes.comprobacion}</h2>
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
              <ResponsiveExportBar
                onExportExcel={async () => {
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
                onExcelError={(msg) => setInlineExportError(msg)}
                buildPrintSource={() => ({
                  reportId: 'comprobacion',
                  data: trialBalance,
                  gestion: selectedGestion || '',
                  tcValor: defaultTc,
                  tcFecha,
                })}
              />
            )}
          </div>
          {!trialBalance || trialBalance.filas.length === 0 ? (
            <div className="ck-surface rounded-2xl px-4 py-5 text-xs text-slate-500 text-center">
              {t.reportes.sinDatosOficiales}
            </div>
          ) : (
            <>
              {/* Desktop Accounting Table */}
              <div className="hidden md:block ck-surface rounded-2xl overflow-hidden">
                <StickyTableContainer fillViewport belowContent>
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/90 bg-[#EFF4F2] text-[11px] font-semibold text-slate-600">
                        <th className="py-2.5 px-3 text-left">{t.resultados.cuenta}</th>
                        <th className="py-2.5 px-3 text-right">{t.reportes.debeBs}</th>
                        <th className="py-2.5 px-3 text-right text-[#1E5CA8]">{t.reportes.haberBs}</th>
                        <th className="py-2.5 px-3 text-right">{t.reportes.deudorBs}</th>
                        <th className="py-2.5 px-3 text-right text-[#1E5CA8]">{t.reportes.acreedorBs}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {trialBalance.filas.map((row) => (
                        <tr key={row.cuentaId || row.codigo || row.nombre} className="hover:bg-[#E5F5ED]/25">
                          <td className="py-2 px-3 text-slate-800 font-medium">{getTrialRowLabel(row)}</td>
                          <td className="py-2 px-3 text-right tabular-nums text-slate-900">
                            {formatAmount(row.debeBs, lang)}
                          </td>
                          <td className="py-2 px-3 text-right tabular-nums text-[#1E5CA8]">
                            {formatAmount(row.haberBs, lang)}
                          </td>
                          <td className="py-2 px-3 text-right tabular-nums text-slate-900 font-medium">
                            {formatAmount(row.saldoDeudorBs, lang)}
                          </td>
                          <td className="py-2 px-3 text-right tabular-nums text-[#1E5CA8] font-medium">
                            {formatAmount(row.saldoAcreedorBs, lang)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-slate-200 bg-[#EFF4F2] font-bold text-slate-900">
                        <td className="py-2.5 px-3">{t.diario.totales}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums">
                          {formatAmount(trialBalance.totalDebeBs, lang)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-[#1E5CA8]">
                          {formatAmount(trialBalance.totalHaberBs, lang)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums">
                          {formatAmount(trialBalance.totalSaldoDeudorBs, lang)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-[#1E5CA8]">
                          {formatAmount(trialBalance.totalSaldoAcreedorBs, lang)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </StickyTableContainer>
              </div>

              {/* Mobile Zero-Horizontal-Scroll Cards */}
              <div className="md:hidden space-y-2">
                <div className="ck-surface rounded-2xl p-3.5 border border-[#009B70]/20 bg-[#E5F5ED]/35 space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#006B52]">
                    {t.diario.totales}
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="block text-[10.5px] text-slate-500">{t.reportes.debeBs}</span>
                      <span className="font-bold tabular-nums text-slate-900">
                        {formatAmount(trialBalance.totalDebeBs, lang)}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="block text-[10.5px] text-[#1E5CA8]/80">{t.reportes.haberBs}</span>
                      <span className="font-bold tabular-nums text-[#1E5CA8]">
                        {formatAmount(trialBalance.totalHaberBs, lang)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10.5px] text-slate-500">{t.reportes.deudorBs}</span>
                      <span className="font-bold tabular-nums text-slate-900">
                        {formatAmount(trialBalance.totalSaldoDeudorBs, lang)}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="block text-[10.5px] text-[#1E5CA8]/80">{t.reportes.acreedorBs}</span>
                      <span className="font-bold tabular-nums text-[#1E5CA8]">
                        {formatAmount(trialBalance.totalSaldoAcreedorBs, lang)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="ck-surface rounded-2xl divide-y divide-slate-100 overflow-hidden">
                  {trialBalance.filas.map((row) => (
                    <div key={row.cuentaId || row.codigo || row.nombre} className="px-3.5 py-2.5 space-y-1.5">
                      <p className="text-xs font-semibold text-slate-900 leading-snug">
                        {getTrialRowLabel(row)}
                      </p>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                        <div className="flex justify-between gap-1">
                          <span className="text-slate-400">{t.reportes.debeBs}:</span>
                          <span className="tabular-nums text-slate-800">{formatAmount(row.debeBs, lang)}</span>
                        </div>
                        <div className="flex justify-between gap-1">
                          <span className="text-[#1E5CA8]/75">{t.reportes.haberBs}:</span>
                          <span className="tabular-nums text-[#1E5CA8]">{formatAmount(row.haberBs, lang)}</span>
                        </div>
                        <div className="flex justify-between gap-1">
                          <span className="text-slate-400">{t.reportes.deudorBs}:</span>
                          <span className="tabular-nums font-semibold text-slate-900">
                            {formatAmount(row.saldoDeudorBs, lang)}
                          </span>
                        </div>
                        <div className="flex justify-between gap-1">
                          <span className="text-[#1E5CA8]/75">{t.reportes.acreedorBs}:</span>
                          <span className="tabular-nums font-semibold text-[#1E5CA8]">
                            {formatAmount(row.saldoAcreedorBs, lang)}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {inlineTab === 'mensuales' && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">{t.reportes.mensuales}</h2>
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
              <ResponsiveExportBar
                onExportExcel={async () => {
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
                onExcelError={(msg) => setInlineExportError(msg)}
                buildPrintSource={() => ({
                  reportId: 'mensuales',
                  data: monthly,
                  rows: expandedMonthlyRows,
                  gestiones,
                  gestion: selectedGestion || '',
                  tcValor: defaultTc,
                  tcFecha,
                })}
              />
            )}
          </div>
          {!monthly || expandedMonthlyRows.length === 0 ? (
            <div className="ck-surface rounded-2xl px-4 py-5 text-xs text-slate-500 text-center">
              {t.reportes.sinDatosOficiales}
            </div>
          ) : (
            <>
              {/* Desktop Accounting Table */}
              <div className="hidden md:block ck-surface rounded-2xl overflow-hidden">
                <StickyTableContainer maxHeightClass="max-h-[62vh]">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/90 bg-[#EFF4F2] text-[11px] font-semibold text-slate-600">
                        <th className="py-2.5 px-3 text-left">{t.reportes.mes}</th>
                        <th className="py-2.5 px-3 text-right text-[#006B52]">{t.inicio.ingresos} Bs</th>
                        <th className="py-2.5 px-3 text-right text-[#DC4545]">{t.inicio.gastos} Bs</th>
                        <th className="py-2.5 px-3 text-right">{t.inicio.resultado} Bs</th>
                        <th className="py-2.5 px-3 text-right">{t.inicio.resultado} USD</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {expandedMonthlyRows.map((row) => {
                        const neg = row.resultadoBs < -0.004;
                        return (
                          <tr key={row.mes} className="hover:bg-[#E5F5ED]/25">
                            <td className="py-2 px-3 tabular-nums font-medium text-slate-800">{row.mes}</td>
                            <td className="py-2 px-3 text-right tabular-nums text-[#006B52]">
                              {formatAmount(row.ingresosBs, lang)}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums text-[#DC4545]">
                              {formatAmount(row.gastosBs, lang)}
                            </td>
                            <td
                              className={`py-2 px-3 text-right tabular-nums font-semibold ${
                                neg ? 'text-[#DC4545]' : 'text-[#006B52]'
                              }`}
                            >
                              {formatAmount(row.resultadoBs, lang)}
                            </td>
                            <td
                              className={`py-2 px-3 text-right tabular-nums font-medium ${
                                neg ? 'text-[#DC4545]/85' : 'text-[#009B70]'
                              }`}
                            >
                              {formatAmount(row.resultadoUsd, lang)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-slate-200 bg-[#EFF4F2] font-bold text-slate-900">
                        <td className="py-2.5 px-3">{t.diario.totales}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-[#006B52]">
                          {formatAmount(monthly.totalIngresosBs, lang)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-[#DC4545]">
                          {formatAmount(monthly.totalGastosBs, lang)}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right tabular-nums ${
                            monthly.totalResultadoBs < -0.004 ? 'text-[#DC4545]' : 'text-[#006B52]'
                          }`}
                        >
                          {formatAmount(monthly.totalResultadoBs, lang)}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right tabular-nums ${
                            monthly.totalResultadoBs < -0.004 ? 'text-[#DC4545]' : 'text-[#009B70]'
                          }`}
                        >
                          {formatAmount(monthly.totalResultadoUsd, lang)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </StickyTableContainer>
              </div>

              {/* Mobile Zero-Horizontal-Scroll Monthly Cards */}
              <div className="md:hidden space-y-2">
                <div className="ck-surface rounded-2xl p-3.5 border border-[#009B70]/20 bg-[#E5F5ED]/35 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#006B52]">
                      {t.diario.totales}
                    </span>
                    <span
                      className={`text-sm font-bold tabular-nums ${
                        monthly.totalResultadoBs < -0.004 ? 'text-[#DC4545]' : 'text-[#006B52]'
                      }`}
                    >
                      {formatAmount(monthly.totalResultadoBs, lang)} Bs
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-[11px] pt-1 border-t border-[#009B70]/15">
                    <div>
                      <span className="block text-[10px] text-slate-500">{t.inicio.ingresos}</span>
                      <span className="font-semibold tabular-nums text-[#006B52]">
                        {formatAmount(monthly.totalIngresosBs, lang)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] text-slate-500">{t.inicio.gastos}</span>
                      <span className="font-semibold tabular-nums text-[#DC4545]">
                        {formatAmount(monthly.totalGastosBs, lang)}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="block text-[10px] text-slate-500">USD</span>
                      <span
                        className={`font-semibold tabular-nums ${
                          monthly.totalResultadoBs < -0.004 ? 'text-[#DC4545]' : 'text-[#009B70]'
                        }`}
                      >
                        {formatAmount(monthly.totalResultadoUsd, lang)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="ck-surface rounded-2xl divide-y divide-slate-100 overflow-hidden">
                  {expandedMonthlyRows.map((row) => {
                    const neg = row.resultadoBs < -0.004;
                    return (
                      <div key={row.mes} className="px-3.5 py-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold tabular-nums text-slate-900">
                            {row.mes}
                          </span>
                          <span
                            className={`text-xs font-bold tabular-nums ${
                              neg ? 'text-[#DC4545]' : 'text-[#006B52]'
                            }`}
                          >
                            {formatAmount(row.resultadoBs, lang)} Bs
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-[11px]">
                          <div className="tabular-nums text-[#006B52]">
                            +{formatAmount(row.ingresosBs, lang)}
                          </div>
                          <div className="tabular-nums text-[#DC4545]">
                            -{formatAmount(row.gastosBs, lang)}
                          </div>
                          <div
                            className={`text-right tabular-nums ${
                              neg ? 'text-[#DC4545]/85' : 'text-[#009B70]'
                            }`}
                          >
                            {formatAmount(row.resultadoUsd, lang)} USD
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
};
