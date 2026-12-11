import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { EmptyStateBox } from '../components/StateFeedback';
import { InfoIconButton, ResponsiveExportBar, StickyTableContainer } from '../components/ui/AppleUI';
import { useViewport } from '../hooks/useViewport';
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

const isZeroAmount = (value: number | null | undefined): boolean =>
  value === null || value === undefined || Math.abs(value) < 0.005;

export const EstadoResultadosView: React.FC<EstadoResultadosViewProps> = ({
  selectedGestion,
  defaultTc = null,
  tcFecha,
  onOpenLedgerAccount,
}) => {
  const { t, lang } = useI18n();
  const { isMobile } = useViewport();
  const localVersion = useLocalDataVersion();

  const [data, setData] = useState<IncomeStatementData | null>(null);
  const [validation, setValidation] = useState<ReportValidationState>('verified');
  const [exportError, setExportError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const attemptedVerifyRef = useRef<Set<string>>(new Set());
  const isPendingBgSync = isReportPendingBackgroundSync(selectedGestion);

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

  const renderTreeRows = (
    nodes: HierarchyNode[],
    prefix: string,
    section: 'ingresos' | 'gastos',
    depth = 0
  ): React.ReactNode[] => {
    const elements: React.ReactNode[] = [];
    nodes.forEach((node, idx) => {
      const nodeKey = `${prefix}-${node.codigo || idx}-${depth}`;
      const hasChildren = Boolean(node.hijos && node.hijos.length > 0);
      const isCollapsed = Boolean(collapsed[nodeKey]);
      const canOpenLedger = Boolean(
        node.codigo && !hasChildren && !node.esTotal && node.esCuentaImputable !== false
      );
      const isGroupRow = hasChildren || node.esCuentaImputable === false;

      const bsZero = isZeroAmount(node.montoBs);
      const usdZero = isZeroAmount(node.montoUsd);
      const paddingLeftPx = isMobile
        ? 10 + Math.min(depth, 2) * 8
        : 12 + depth * 16;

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
            isGroupRow
              ? 'bg-[#F8FAF9]/85 font-medium text-slate-800'
              : 'bg-white text-slate-800'
          } ${
            canOpenLedger
              ? section === 'ingresos'
                ? 'hover:bg-[#E5F5ED]/35 cursor-pointer'
                : 'hover:bg-[#DC4545]/[0.05] cursor-pointer'
              : ''
          }`}
        >
          <td
            className="py-2 sm:py-1.5 pr-1.5 sm:pr-3 text-left align-top sm:align-middle w-full"
            style={{ paddingLeft: `${paddingLeftPx}px` }}
          >
            <div className="flex items-start sm:items-center gap-1 sm:gap-1.5 min-w-0">
              {hasChildren ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleNode(nodeKey);
                  }}
                  className="h-5 w-5 flex items-center justify-center rounded text-slate-400 hover:text-slate-700 cursor-pointer shrink-0 mt-0.5 sm:mt-0"
                  aria-label={isCollapsed ? t.common.expandAll : t.common.collapseAll}
                >
                  {isCollapsed ? (
                    <ChevronRight className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              ) : (
                <span className="hidden sm:inline-block sm:w-5 shrink-0" />
              )}
              <span className="leading-[1.32] break-words min-w-0">{getNodeLabel(node)}</span>
            </div>
          </td>
          <td
            className={`py-2 sm:py-1.5 px-1.5 sm:px-3 text-right tabular-nums whitespace-nowrap align-top sm:align-middle ${
              bsZero
                ? 'text-slate-400 font-normal'
                : isGroupRow
                  ? 'text-slate-900 font-medium'
                  : 'text-slate-800 font-medium'
            }`}
          >
            {formatAmount(node.montoBs, lang)}
          </td>
          <td
            className={`py-2 sm:py-1.5 pl-1.5 pr-2.5 sm:px-3 text-right tabular-nums whitespace-nowrap align-top sm:align-middle ${
              usdZero
                ? 'text-slate-400 font-normal'
                : isGroupRow
                  ? 'text-slate-800 font-medium'
                  : 'text-slate-600 font-normal'
            }`}
          >
            {formatAmount(node.montoUsd, lang)}
          </td>
        </tr>
      );

      if (hasChildren && !isCollapsed && node.hijos) {
        elements.push(...renderTreeRows(node.hijos, nodeKey, section, depth + 1));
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

  const isResultadoNegativo =
    data?.resultadoBs !== null && data?.resultadoBs !== undefined && data.resultadoBs < -0.004;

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

  const hasUsdEquivalente = Boolean(
    data?.resultadoUsdEquivalenteTc !== null &&
      data?.resultadoUsdEquivalenteTc !== undefined &&
      effectiveTc !== null
  );

  const hasRedondeoConsolidado = Boolean(
    isAllGestiones(selectedGestion) &&
      data?.redondeoConsolidadoBs !== null &&
      data?.redondeoConsolidadoBs !== undefined &&
      Math.abs(data.redondeoConsolidadoBs) >= 0.005
  );

  const metaParts: string[] = [];
  if (usesHistoricalClosingTc && effectiveTc !== null) {
    metaParts.push(`${t.gestiones.tcHistoricoNota}: ${formatRate(effectiveTc, lang)}`);
  }
  if (hasData && validation === 'official_fallback') {
    metaParts.push(t.reportes.validationOfficial);
  }
  if (isPendingBgSync) {
    metaParts.push(t.reportes.pendienteActualizacion);
  }

  const tableContent = (
    <table className="w-full border-collapse text-[14px] sm:text-[13px] table-auto">
      <thead className="sticky top-0 z-10 bg-[#F7F9F8]/95 backdrop-blur-sm">
        <tr className="border-b border-slate-200/90 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          <th className="py-2 pl-2.5 pr-1.5 sm:px-3 text-left font-semibold w-full">{t.resultados.cuenta}</th>
          <th className="py-2 px-1.5 sm:px-3 text-right font-semibold whitespace-nowrap sm:w-36">
            {t.resultados.montoBs}
          </th>
          <th className="py-2 pl-1.5 pr-2.5 sm:px-3 text-right font-semibold whitespace-nowrap sm:w-36">
            {t.resultados.montoUsd}
          </th>
        </tr>
      </thead>
      <tbody>
        {/* INGRESOS */}
        <tr className="border-y border-[#009B70]/20 bg-[#E5F5ED]/65">
          <td colSpan={3} className="py-2 px-2.5 sm:px-3 text-[12px] font-semibold text-[#006B52] uppercase tracking-wide">
            {t.resultados.ingresos}
          </td>
        </tr>
        {renderTreeRows(cleanTrees.ingresos, 'ing', 'ingresos')}
        <tr className="border-t border-[#009B70]/35 border-b border-slate-200 bg-[#F7FBF9] font-semibold text-[#006B52] text-[14.5px] sm:text-[13px]">
          <td className="py-2.5 sm:py-2 pl-2.5 pr-1.5 sm:px-3">{t.resultados.totalIngresos}</td>
          <td className="py-2.5 sm:py-2 px-1.5 sm:px-3 text-right tabular-nums whitespace-nowrap">
            {formatAmount(data?.totalIngresosBs, lang)}
          </td>
          <td className="py-2.5 sm:py-2 pl-1.5 pr-2.5 sm:px-3 text-right tabular-nums whitespace-nowrap">
            {formatAmount(data?.totalIngresosUsd, lang)}
          </td>
        </tr>

        {/* GASTOS */}
        <tr className="border-y border-[#DC4545]/20 bg-[#DC4545]/[0.07]">
          <td colSpan={3} className="py-2 px-2.5 sm:px-3 text-[12px] font-semibold text-[#B42323] uppercase tracking-wide">
            {t.resultados.gastos}
          </td>
        </tr>
        {renderTreeRows(cleanTrees.gastos, 'gas', 'gastos')}
        <tr className="border-t border-[#DC4545]/30 border-b border-slate-200 bg-[#FDF8F8] font-semibold text-[#B42323] text-[14.5px] sm:text-[13px]">
          <td className="py-2.5 sm:py-2 pl-2.5 pr-1.5 sm:px-3">{t.resultados.totalGastos}</td>
          <td className="py-2.5 sm:py-2 px-1.5 sm:px-3 text-right tabular-nums whitespace-nowrap">
            {formatAmount(data?.totalGastosBs, lang)}
          </td>
          <td className="py-2.5 sm:py-2 pl-1.5 pr-2.5 sm:px-3 text-right tabular-nums whitespace-nowrap">
            {formatAmount(data?.totalGastosUsd, lang)}
          </td>
        </tr>

        {/* RESULTADO FINAL */}
        <tr
          className={`border-t-2 border-b font-semibold text-[14.5px] sm:text-[13.5px] ${
            isResultadoNegativo
              ? 'border-t-[#DC4545]/60 border-b-[#DC4545]/20 bg-[#DC4545]/[0.08] text-[#B42323]'
              : 'border-t-[#009B70]/65 border-b-[#009B70]/20 bg-[#E5F5ED]/75 text-[#006B52]'
          }`}
        >
          <td className="py-2.5 sm:py-2.5 pl-2.5 pr-1.5 sm:px-3">
            <span className="leading-snug">
              {resultLabel}
              <InfoIconButton
                title={resultLabel}
                description={t.resultados.usdHistoricoNota}
                className={
                  isResultadoNegativo
                    ? 'text-[#B42323]/65 hover:text-[#B42323] hover:bg-[#DC4545]/10'
                    : 'text-[#006B52]/65 hover:text-[#006B52] hover:bg-[#009B70]/15'
                }
              />
            </span>
          </td>
          <td className="py-2.5 sm:py-2.5 px-1.5 sm:px-3 text-right tabular-nums whitespace-nowrap">
            {formatAmount(data?.resultadoBs, lang)}
          </td>
          <td className="py-2.5 sm:py-2.5 pl-1.5 pr-2.5 sm:px-3 text-right tabular-nums whitespace-nowrap">
            {formatAmount(data?.resultadoUsd, lang)}
          </td>
        </tr>

        {/* Equivalente USD al TC dinámico de valoración */}
        {hasUsdEquivalente && effectiveTc !== null && (
          <tr
            className={`${
              hasRedondeoConsolidado || hasHistoricalRegularization ? 'border-b border-slate-100' : ''
            } bg-[#FAFBFB] text-slate-700`}
          >
            <td className="py-2 sm:py-1.5 pl-2.5 pr-1.5 sm:px-3 leading-snug">
              {`${t.resultados.usdEquivalenteAlTc} ${formatRate(effectiveTc, lang)}`}
            </td>
            <td className="py-2 sm:py-1.5 px-1.5 sm:px-3 text-right tabular-nums text-slate-400">
              —
            </td>
            <td
              className={`py-2 sm:py-1.5 pl-1.5 pr-2.5 sm:px-3 text-right tabular-nums whitespace-nowrap font-semibold ${
                (data?.resultadoUsdEquivalenteTc ?? 0) < -0.004 ? 'text-[#B42323]' : 'text-[#006B52]'
              }`}
            >
              {formatAmount(data?.resultadoUsdEquivalenteTc, lang)}
            </td>
          </tr>
        )}

        {hasRedondeoConsolidado && data?.redondeoConsolidadoBs !== undefined && data?.redondeoConsolidadoBs !== null && (
          <tr className={`${hasHistoricalRegularization ? 'border-b border-slate-100' : ''} bg-[#FAFBFB] text-slate-600`}>
            <td className="py-2 sm:py-1.5 pl-2.5 pr-1.5 sm:px-3">
              <span className="leading-snug">
                {t.resultados.redondeoConsolidado}
                <InfoIconButton
                  title={t.resultados.redondeoConsolidado}
                  description={t.resultados.redondeoConsolidadoHint}
                />
              </span>
            </td>
            <td className="py-2 sm:py-1.5 px-1.5 sm:px-3 text-right tabular-nums whitespace-nowrap text-slate-700">
              {data.redondeoConsolidadoBs > 0 ? '+' : ''}
              {formatAmount(data.redondeoConsolidadoBs, lang)}
            </td>
            <td className="py-2 sm:py-1.5 pl-1.5 pr-2.5 sm:px-3 text-right tabular-nums whitespace-nowrap text-slate-500">
              {data.redondeoConsolidadoUsd !== null &&
              data.redondeoConsolidadoUsd !== undefined &&
              Math.abs(data.redondeoConsolidadoUsd) >= 0.005
                ? `${data.redondeoConsolidadoUsd > 0 ? '+' : ''}${formatAmount(data.redondeoConsolidadoUsd, lang)}`
                : '0,00'}
            </td>
          </tr>
        )}

        {hasHistoricalRegularization && (
          <tr className="bg-[#FAFBFB] text-slate-600">
            <td className="py-2 sm:py-1.5 pl-2.5 pr-1.5 sm:px-3">
              <span className="leading-snug">
                {t.resultados.regularizacionHistorica}
                <InfoIconButton
                  title={t.resultados.regularizacionHistorica}
                  description={t.resultados.regularizacionHistoricaHint}
                />
              </span>
            </td>
            <td className="py-2 sm:py-1.5 px-1.5 sm:px-3 text-right tabular-nums whitespace-nowrap text-slate-700">
              {formatAmount(data?.regularizacionHistoricaBs, lang)}
            </td>
            <td
              className={`py-2 sm:py-1.5 pl-1.5 pr-2.5 sm:px-3 text-right tabular-nums whitespace-nowrap ${
                isZeroAmount(data?.regularizacionHistoricaUsd)
                  ? 'text-slate-400'
                  : 'text-slate-700'
              }`}
            >
              {formatAmount(data?.regularizacionHistoricaUsd, lang)}
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );

  return (
    <div className="max-w-6xl space-y-3 sm:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-[20px] sm:text-lg font-bold tracking-tight text-slate-900">
            {t.resultados.title}
          </h1>
          {metaParts.length > 0 && (
            <p className="text-[11px] text-slate-500 mt-0.5">{metaParts.join(' · ')}</p>
          )}
        </div>

        <ResponsiveExportBar
          disabled={!hasData || !data}
          onExcelError={setExportError}
          onExportExcel={async () => {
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
          buildPrintSource={() =>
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

      {exportError && (
        <div className="no-print rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-[#DC4545]">
          {exportError}
        </div>
      )}

      {!hasData ? (
        <EmptyStateBox title={t.resultados.emptyTitle} description={t.resultados.emptyDesc} />
      ) : isMobile ? (
        <div className="-mx-3 sm:mx-0 border-y sm:border sm:rounded-2xl border-slate-200/80 bg-white overflow-x-clip">
          {tableContent}
        </div>
      ) : (
        <div className="rounded-2xl ck-surface overflow-hidden">
          <StickyTableContainer fillViewport>
            {tableContent}
          </StickyTableContainer>
        </div>
      )}
    </div>
  );
};
