import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { ExcelExportButton } from '../components/ExcelExportButton';
import { ReportPrintActions } from '../components/ReportPrintActions';
import { EmptyStateBox } from '../components/StateFeedback';
import { StickyTableContainer } from '../components/ui/AppleUI';
import { useI18n } from '../i18n/I18nContext';
import {
  computeEstadoResultadosLocal,
  type ReportValidationState,
  unwrapCategoryContainer,
} from '../local/accountingEngine';
import { isReportPendingBackgroundSync, useLocalDataVersion } from '../local/store';
import { verifyEstadoResultadosOnDemand } from '../local/syncEngine';
import type { HierarchyNode, IncomeStatementData } from '../types/accounting';
import { exportEstadoResultadosXlsx } from '../utils/excelExport';
import { formatAmount, formatRate, isAllGestiones } from '../utils/format';

interface EstadoResultadosViewProps {
  selectedGestion: string;
  defaultTc?: number | null;
  tcFecha?: string;
  onOpenLedgerAccount: (accountCode: string) => void;
}

export const EstadoResultadosView: React.FC<EstadoResultadosViewProps> = ({
  selectedGestion,
  defaultTc = null,
  tcFecha,
  onOpenLedgerAccount,
}) => {
  const { t, lang } = useI18n();
  const localVersion = useLocalDataVersion();

  const [data, setData] = useState<IncomeStatementData | null>(null);
  const [validation, setValidation] = useState<ReportValidationState>('verified');
  const [exportError, setExportError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 1023px)').matches : false
  );

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const attemptedVerifyRef = useRef<Set<string>>(new Set());
  const isPendingBgSync = isReportPendingBackgroundSync(selectedGestion);

  // Resolve Estado de Resultados locally and verify only this single report on-demand if uncached
  useEffect(() => {
    let active = true;
    const g = selectedGestion || '';
    computeEstadoResultadosLocal(g)
      .then((res) => {
        if (!active) return;
        setData(res.data);
        setValidation(res.validation);
        if (
          g &&
          !isAllGestiones(g) &&
          !res.hasOfficialReference &&
          !isPendingBgSync &&
          (typeof navigator === 'undefined' || navigator.onLine !== false)
        ) {
          const attemptKey = `${g}:${localVersion}`;
          if (!attemptedVerifyRef.current.has(attemptKey)) {
            attemptedVerifyRef.current.add(attemptKey);
            void verifyEstadoResultadosOnDemand(g);
          }
        }
      })
      .catch(() => {
        if (!active) return;
        setData(null);
        setValidation('pending_validation');
      });
    return () => {
      active = false;
    };
  }, [selectedGestion, localVersion, isPendingBgSync]);

  const toggleNode = (key: string) => {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const getNodeLabel = (node: HierarchyNode): string => {
    if (lang === 'de') {
      return (node.nombreDe && node.nombreDe.trim()) || (node.nombreEs && node.nombreEs.trim()) || node.nombre;
    }
    return (node.nombreEs && node.nombreEs.trim()) || node.nombre || (node.nombreDe && node.nombreDe.trim()) || '';
  };

  const cleanTrees = useMemo(() => {
    if (!data) {
      return { ingresos: [] as HierarchyNode[], gastos: [] as HierarchyNode[] };
    }
    return {
      ingresos: unwrapCategoryContainer(data.ingresos || [], ['ingreso', 'ingresos', 'ertrag', 'ertrage']),
      gastos: unwrapCategoryContainer(data.gastos || [], [
        'gasto',
        'gastos',
        'egreso',
        'egresos',
        'aufwand',
        'aufwendungen',
      ]),
    };
  }, [data]);

  const renderTreeRows = (nodes: HierarchyNode[], prefix: string, depth = 0): React.ReactNode[] => {
    const elements: React.ReactNode[] = [];
    nodes.forEach((node, idx) => {
      const nodeKey = `${prefix}-${node.codigo || idx}-${depth}`;
      const hasChildren = Boolean(node.hijos && node.hijos.length > 0);
      const isCollapsed = Boolean(collapsed[nodeKey]);
      const canOpenLedger = Boolean(
        node.codigo && !hasChildren && !node.esTotal && node.esCuentaImputable !== false
      );

      elements.push(
        <tr
          key={nodeKey}
          onDoubleClick={() => {
            if (!isMobile && canOpenLedger && node.codigo) {
              onOpenLedgerAccount(node.codigo);
            }
          }}
          onClick={() => {
            if (isMobile && canOpenLedger && node.codigo) {
              onOpenLedgerAccount(node.codigo);
            }
          }}
          className={`border-b border-slate-100 transition-colors ${
            hasChildren || node.esCuentaImputable === false
              ? 'bg-slate-50/50 font-semibold text-slate-900'
              : 'text-slate-700'
          } ${canOpenLedger ? 'hover:bg-emerald-50/40 cursor-pointer' : ''}`}
        >
          <td className="py-2 pr-3 text-left" style={{ paddingLeft: `${12 + depth * 18}px` }}>
            <div className="flex items-center gap-1.5 min-w-0">
              {hasChildren ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleNode(nodeKey);
                  }}
                  className="h-5 w-5 flex items-center justify-center rounded text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
                  aria-label={isCollapsed ? t.common.expandAll : t.common.collapseAll}
                >
                  {isCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </button>
              ) : (
                <span className="w-5 shrink-0" />
              )}
              <span className="truncate">{getNodeLabel(node)}</span>
            </div>
          </td>
          <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
            {formatAmount(node.montoBs, lang)}
          </td>
          <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap text-slate-600">
            {formatAmount(node.montoUsd, lang)}
          </td>
        </tr>
      );

      if (hasChildren && !isCollapsed && node.hijos) {
        elements.push(...renderTreeRows(node.hijos, nodeKey, depth + 1));
      }
    });
    return elements;
  };

  const hasData =
    data &&
    (cleanTrees.ingresos.length > 0 || cleanTrees.gastos.length > 0 || data.resultadoBs !== null);

  const resultLabel = isAllGestiones(selectedGestion)
    ? t.resultados.resultadoAcumulado
    : t.resultados.resultadoFinal;

  const hasHistoricalRegularization = Boolean(
    data &&
      ((data.regularizacionHistoricaBs !== undefined &&
        data.regularizacionHistoricaBs !== null &&
        Math.abs(data.regularizacionHistoricaBs) >= 0.005) ||
        (data.regularizacionHistoricaDebeBs !== undefined &&
          data.regularizacionHistoricaDebeBs !== null &&
          Math.abs(data.regularizacionHistoricaDebeBs) >= 0.005) ||
        (data.regularizacionHistoricaHaberBs !== undefined &&
          data.regularizacionHistoricaHaberBs !== null &&
          Math.abs(data.regularizacionHistoricaHaberBs) >= 0.005))
  );

  const effectiveTc = data?.tcUtilizado ?? defaultTc ?? null;
  const usesHistoricalClosingTc = Boolean(
    data?.tcUtilizado !== null &&
      data?.tcUtilizado !== undefined &&
      defaultTc !== null &&
      defaultTc !== undefined &&
      Math.abs(data.tcUtilizado - defaultTc) >= 0.0001
  );

  return (
    <div className="max-w-4xl space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
            {t.resultados.title}
          </h1>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {isMobile ? t.resultados.hintMobile : t.resultados.hintDesktop}
            {usesHistoricalClosingTc && effectiveTc !== null
              ? ` · ${t.gestiones.tcHistoricoNota}: ${formatRate(effectiveTc, lang)}`
              : ''}
            {hasData && validation === 'official_fallback' ? ` · ${t.reportes.validationOfficial}` : ''}
            {isPendingBgSync ? ` · ${t.reportes.pendienteActualizacion}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ExcelExportButton
            disabled={!hasData || !data}
            onError={setExportError}
            onExport={async () => {
              if (!data) return;
              await exportEstadoResultadosXlsx(
                {
                  data,
                  gestion: selectedGestion || '',
                  tcVigente: effectiveTc,
                },
                lang
              );
            }}
          />

          <ReportPrintActions
            compactOnMobile
            disabled={!hasData || !data}
            buildSource={() =>
              data
                ? {
                    reportId: 'resultados',
                    data,
                    gestion: selectedGestion || '',
                    tcValor: effectiveTc,
                    tcFecha,
                  }
                : null
            }
          />
        </div>
      </div>

      {exportError && (
        <div className="no-print rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700">
          {exportError}
        </div>
      )}

      {!hasData ? (
        <EmptyStateBox title={t.resultados.emptyTitle} description={t.resultados.emptyDesc} />
      ) : (
        <div className="space-y-3">
          <div className="rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
            <StickyTableContainer maxHeightClass="max-h-[calc(100dvh-225px)]">
              <table className="w-full border-collapse text-xs sm:text-[13px]">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <th className="py-2 px-3 text-left font-semibold">{t.resultados.cuenta}</th>
                    <th className="py-2 px-3 text-right font-semibold w-32 sm:w-40">{t.resultados.montoBs}</th>
                    <th className="py-2 px-3 text-right font-semibold w-32 sm:w-40">{t.resultados.montoUsd}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-slate-200 bg-emerald-50/40">
                    <td colSpan={3} className="py-2 px-3 text-xs font-bold text-emerald-900">
                      {t.resultados.ingresos}
                    </td>
                  </tr>
                  {renderTreeRows(cleanTrees.ingresos, 'ing')}
                  <tr className="border-b border-slate-200 bg-slate-50/80 font-semibold text-slate-900">
                    <td className="py-2 px-3">{t.resultados.totalIngresos}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {formatAmount(data?.totalIngresosBs, lang)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {formatAmount(data?.totalIngresosUsd, lang)}
                    </td>
                  </tr>

                  <tr className="border-b border-slate-200 bg-slate-100/70">
                    <td colSpan={3} className="py-2 px-3 text-xs font-bold text-slate-900">
                      {t.resultados.gastos}
                    </td>
                  </tr>
                  {renderTreeRows(cleanTrees.gastos, 'gas')}
                  <tr className="border-b border-slate-200 bg-slate-50/80 font-semibold text-slate-900">
                    <td className="py-2 px-3">{t.resultados.totalGastos}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {formatAmount(data?.totalGastosBs, lang)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {formatAmount(data?.totalGastosUsd, lang)}
                    </td>
                  </tr>

                  <tr className="border-t-2 border-emerald-600 bg-emerald-50/60 font-bold text-slate-900">
                    <td className="py-2.5 px-3">{resultLabel}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-900">
                      {formatAmount(data?.resultadoBs, lang)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-800">
                      {formatAmount(data?.resultadoUsd, lang)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </StickyTableContainer>
          </div>

          {(hasHistoricalRegularization ||
            (data?.resultadoUsdEquivalenteTc !== null &&
              data?.resultadoUsdEquivalenteTc !== undefined &&
              effectiveTc !== null) ||
            (isAllGestiones(selectedGestion) &&
              data?.redondeoConsolidadoBs !== null &&
              data?.redondeoConsolidadoBs !== undefined &&
              Math.abs(data.redondeoConsolidadoBs) >= 0.005)) && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <tbody className="divide-y divide-slate-200/70">
                    {data?.resultadoUsdEquivalenteTc !== null &&
                      data?.resultadoUsdEquivalenteTc !== undefined &&
                      effectiveTc !== null && (
                        <tr className="text-slate-600">
                          <td className="py-2 px-3">
                            <span className="font-semibold text-slate-700">
                              {t.resultados.usdEquivalenteTc}
                            </span>
                            <span className="block text-[10px] text-slate-500 mt-0.5">
                              {t.resultados.usdHistoricoNota} · TC {formatRate(effectiveTc, lang)}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500 w-32 sm:w-40 align-top">
                            —
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-medium text-slate-700 w-32 sm:w-40 align-top">
                            {formatAmount(data.resultadoUsdEquivalenteTc, lang)}
                          </td>
                        </tr>
                      )}
                    {isAllGestiones(selectedGestion) &&
                      data?.redondeoConsolidadoBs !== null &&
                      data?.redondeoConsolidadoBs !== undefined &&
                      Math.abs(data.redondeoConsolidadoBs) >= 0.005 && (
                        <tr className="text-slate-600">
                          <td className="py-2 px-3">
                            <span className="font-semibold text-slate-700">
                              {t.resultados.redondeoConsolidado}
                            </span>
                            <span className="block text-[10px] text-slate-500 mt-0.5">
                              {t.resultados.redondeoConsolidadoHint}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-medium text-slate-700 w-32 sm:w-40 align-top">
                            {data.redondeoConsolidadoBs > 0 ? '+' : ''}
                            {formatAmount(data.redondeoConsolidadoBs, lang)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500 w-32 sm:w-40 align-top">
                            {data.redondeoConsolidadoUsd !== null &&
                            data.redondeoConsolidadoUsd !== undefined &&
                            Math.abs(data.redondeoConsolidadoUsd) >= 0.005
                              ? `${data.redondeoConsolidadoUsd > 0 ? '+' : ''}${formatAmount(data.redondeoConsolidadoUsd, lang)}`
                              : '0,00'}
                          </td>
                        </tr>
                      )}
                    {hasHistoricalRegularization && (
                      <tr className="text-slate-600">
                        <td className="py-2 px-3">
                          <span className="font-semibold text-slate-700">
                            {t.resultados.regularizacionHistorica}
                          </span>
                          <span className="block text-[10px] text-slate-500 mt-0.5">
                            {t.resultados.regularizacionHistoricaHint}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-medium text-slate-700 w-32 sm:w-40 align-top">
                          {formatAmount(data?.regularizacionHistoricaBs, lang)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500 w-32 sm:w-40 align-top">
                          {formatAmount(data?.regularizacionHistoricaUsd, lang)}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
