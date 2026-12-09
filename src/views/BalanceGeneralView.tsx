import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { ExcelExportButton } from '../components/ExcelExportButton';
import { ReportPrintActions } from '../components/ReportPrintActions';
import { EmptyStateBox } from '../components/StateFeedback';
import { StickyTableContainer } from '../components/ui/AppleUI';
import { useI18n } from '../i18n/I18nContext';
import {
  computeBalanceGeneralLocal,
  type ReportValidationState,
  unwrapCategoryContainer,
} from '../local/accountingEngine';
import { isReportPendingBackgroundSync, useLocalDataVersion } from '../local/store';
import { verifyBalanceGeneralOnDemand } from '../local/syncEngine';
import type { BalanceSheetData, HierarchyNode } from '../types/accounting';
import { exportBalanceGeneralXlsx } from '../utils/excelExport';
import { formatAmount, formatGestionLabel, formatRate, isAllGestiones } from '../utils/format';

interface BalanceGeneralViewProps {
  selectedGestion: string;
  defaultTc?: number | null;
  tcFecha?: string;
  onOpenLedgerAccount: (accountCode: string) => void;
}

export const BalanceGeneralView: React.FC<BalanceGeneralViewProps> = ({
  selectedGestion,
  defaultTc = null,
  tcFecha,
  onOpenLedgerAccount,
}) => {
  const { t, lang } = useI18n();
  const localVersion = useLocalDataVersion();

  const [data, setData] = useState<BalanceSheetData | null>(null);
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

  // Resolve Balance General locally and verify only this single report on-demand if uncached
  useEffect(() => {
    let active = true;
    const g = selectedGestion || '';
    computeBalanceGeneralLocal(g, defaultTc)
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
            void verifyBalanceGeneralOnDemand(g);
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
  }, [selectedGestion, defaultTc, localVersion, isPendingBgSync]);

  const toggleNode = (key: string) => {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const getNodeLabel = (node: HierarchyNode): string => {
    if (lang === 'de') {
      return (node.nombreDe && node.nombreDe.trim()) || (node.nombreEs && node.nombreEs.trim()) || node.nombre;
    }
    return (node.nombreEs && node.nombreEs.trim()) || node.nombre || (node.nombreDe && node.nombreDe.trim()) || '';
  };

  // Safety unwrap for both local and official_fallback payloads to prevent repeated section headers
  const cleanSections = useMemo(() => {
    if (!data) {
      return {
        ac: [] as HierarchyNode[],
        anc: [] as HierarchyNode[],
        pc: [] as HierarchyNode[],
        pnc: [] as HierarchyNode[],
        pat: [] as HierarchyNode[],
      };
    }
    return {
      ac: unwrapCategoryContainer(data.activosCorrientes || [], [
        'activo',
        'activos',
        'aktiva',
        'activo corriente',
        'activos corrientes',
        'umlaufvermogen',
      ]),
      anc: unwrapCategoryContainer(data.activosNoCorrientes || [], [
        'activo',
        'activos',
        'aktiva',
        'activo no corriente',
        'activos no corrientes',
        'anlagevermogen',
      ]),
      pc: unwrapCategoryContainer(data.pasivosCorrientes || [], [
        'pasivo',
        'pasivos',
        'passiva',
        'fremdkapital',
        'pasivo corriente',
        'pasivos corrientes',
        'kurzfristige verbindlichkeiten',
      ]),
      pnc: unwrapCategoryContainer(data.pasivosNoCorrientes || [], [
        'pasivo',
        'pasivos',
        'passiva',
        'fremdkapital',
        'pasivo no corriente',
        'pasivos no corrientes',
        'langfristige verbindlichkeiten',
      ]),
      pat: unwrapCategoryContainer(data.patrimonio || [], ['patrimonio', 'patrimonio neto', 'eigenkapital']),
    };
  }, [data]);

  const renderNodes = (nodes: HierarchyNode[], prefix: string, depth = 0): React.ReactNode[] => {
    const out: React.ReactNode[] = [];
    nodes.forEach((node, idx) => {
      const key = `${prefix}-${node.codigo || idx}-${depth}`;
      const hasChildren = Boolean(node.hijos && node.hijos.length > 0);
      const isCollapsed = Boolean(collapsed[key]);
      const isImputable = !hasChildren && !node.esTotal && node.esCuentaImputable !== false;
      const canOpen = Boolean(node.codigo && isImputable);

      const monedaUpper = String(node.moneda || '').trim().toUpperCase();
      const isOriginalBs = isImputable && (monedaUpper === 'BS' || monedaUpper === 'BOB');
      const isOriginalUsd =
        isImputable &&
        (monedaUpper === 'USD' ||
          monedaUpper === 'US$' ||
          monedaUpper === 'DOLARES' ||
          monedaUpper === 'DÓLARES');

      out.push(
        <tr
          key={key}
          onDoubleClick={() => {
            if (!isMobile && canOpen && node.codigo) onOpenLedgerAccount(node.codigo);
          }}
          onClick={() => {
            if (isMobile && canOpen && node.codigo) onOpenLedgerAccount(node.codigo);
          }}
          className={`border-b border-slate-100 transition-colors ${
            hasChildren || node.esCuentaImputable === false
              ? 'bg-slate-50/50 font-semibold text-slate-900'
              : 'text-slate-700'
          } ${canOpen ? 'hover:bg-emerald-50/40 cursor-pointer' : ''}`}
        >
          <td className="py-2 pr-3 text-left" style={{ paddingLeft: `${12 + depth * 18}px` }}>
            <div className="flex items-center gap-1.5 min-w-0">
              {hasChildren ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleNode(key);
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
              {(isOriginalBs || isOriginalUsd) && (
                <span className="text-[10px] font-mono text-emerald-700 shrink-0">
                  · {isOriginalUsd ? 'USD' : 'Bs'}
                </span>
              )}
            </div>
          </td>
          <td
            className={`py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
              isOriginalBs ? 'bg-emerald-50/80 font-bold text-emerald-950' : 'text-slate-600'
            }`}
          >
            {formatAmount(node.montoBs, lang)}
          </td>
          <td
            className={`py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
              isOriginalUsd ? 'bg-emerald-50/80 font-bold text-emerald-950' : 'text-slate-600'
            }`}
          >
            {formatAmount(node.montoUsd, lang)}
          </td>
        </tr>
      );

      if (hasChildren && !isCollapsed && node.hijos) {
        out.push(...renderNodes(node.hijos, key, depth + 1));
      }
    });
    return out;
  };

  const hasData =
    data &&
    (cleanSections.ac.length > 0 ||
      cleanSections.anc.length > 0 ||
      cleanSections.pc.length > 0 ||
      cleanSections.pnc.length > 0 ||
      cleanSections.pat.length > 0 ||
      (data.resultadosPorGestion && data.resultadosPorGestion.length > 0) ||
      data.totalActivosBs !== null);

  const valuationTc = data?.tcUtilizado ?? defaultTc ?? null;

  const totalPasivosPatrimonioBs =
    data?.totalPasivosPatrimonioBs !== undefined && data?.totalPasivosPatrimonioBs !== null
      ? data.totalPasivosPatrimonioBs
      : data?.totalPasivosBs !== null &&
          data?.totalPasivosBs !== undefined &&
          data?.totalPatrimonioBs !== null &&
          data?.totalPatrimonioBs !== undefined
        ? Math.round((data.totalPasivosBs + data.totalPatrimonioBs) * 100) / 100
        : null;

  const totalPasivosPatrimonioUsd =
    data?.totalPasivosPatrimonioUsd !== undefined && data?.totalPasivosPatrimonioUsd !== null
      ? data.totalPasivosPatrimonioUsd
      : data?.totalPasivosUsd !== null &&
          data?.totalPasivosUsd !== undefined &&
          data?.totalPatrimonioUsd !== null &&
          data?.totalPatrimonioUsd !== undefined
        ? Math.round((data.totalPasivosUsd + data.totalPatrimonioUsd) * 100) / 100
        : null;

  const diferenciaCuadreBs =
    data?.diferenciaCuadreBs !== undefined && data?.diferenciaCuadreBs !== null
      ? data.diferenciaCuadreBs
      : data?.totalActivosBs !== null &&
          data?.totalActivosBs !== undefined &&
          totalPasivosPatrimonioBs !== null
        ? Math.round((data.totalActivosBs - totalPasivosPatrimonioBs) * 100) / 100
        : null;

  const diferenciaCuadreUsd =
    data?.diferenciaCuadreUsd !== undefined && data?.diferenciaCuadreUsd !== null
      ? data.diferenciaCuadreUsd
      : data?.totalActivosUsd !== null &&
          data?.totalActivosUsd !== undefined &&
          totalPasivosPatrimonioUsd !== null
        ? Math.round((data.totalActivosUsd - totalPasivosPatrimonioUsd) * 100) / 100
        : null;

  const diferenciaContableRealBs =
    data?.diferenciaContableRealBs !== undefined && data?.diferenciaContableRealBs !== null
      ? data.diferenciaContableRealBs
      : null;

  // Keep internal real accounting check to highlight only genuine accounting imbalances
  const effectiveRealDiffBs = diferenciaContableRealBs ?? diferenciaCuadreBs;
  const hasRealDiscrepancy =
    effectiveRealDiffBs !== null && Math.abs(effectiveRealDiffBs) >= 0.01;

  return (
    <div className="max-w-4xl space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
            {t.balance.title}
          </h1>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {t.balance.monedaOrigen} · {isMobile ? t.resultados.hintMobile : t.resultados.hintDesktop}
            {hasData && validation === 'official_fallback' ? ` · ${t.reportes.validationOfficial}` : ''}
            {isPendingBgSync ? ` · ${t.reportes.pendienteActualizacion}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 min-h-[36px] text-xs text-slate-700">
            <span className="text-slate-500 font-medium">{t.balance.tcUtilizado}:</span>
            <span className="font-mono font-semibold tabular-nums text-slate-900">
              {formatRate(valuationTc, lang)}
            </span>
          </div>

          <ExcelExportButton
            disabled={!hasData || !data}
            onError={setExportError}
            onExport={async () => {
              if (!data) return;
              await exportBalanceGeneralXlsx(
                {
                  data,
                  gestion: selectedGestion || '',
                  tcVigente: valuationTc,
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
                    reportId: 'balance',
                    data,
                    gestion: selectedGestion || '',
                    tcValor: valuationTc,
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
        <div className="space-y-3">
          <EmptyStateBox title={t.balance.emptyTitle} description={t.balance.emptyDesc} />
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <th className="py-2 px-3 text-left">{t.balance.cuenta}</th>
                  <th className="py-2 px-3 text-right w-28 sm:w-36">Bs</th>
                  <th className="py-2 px-3 text-right w-28 sm:w-36">USD</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="py-2 px-3 font-semibold text-slate-700">{t.balance.activosCorrientes}</td>
                  <td className="py-2 px-3 text-right font-mono text-slate-400">—</td>
                  <td className="py-2 px-3 text-right font-mono text-slate-400">—</td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-semibold text-slate-700">{t.balance.activosNoCorrientes}</td>
                  <td className="py-2 px-3 text-right font-mono text-slate-400">—</td>
                  <td className="py-2 px-3 text-right font-mono text-slate-400">—</td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-semibold text-slate-700">{t.balance.pasivosCorrientes}</td>
                  <td className="py-2 px-3 text-right font-mono text-slate-400">—</td>
                  <td className="py-2 px-3 text-right font-mono text-slate-400">—</td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-semibold text-slate-700">{t.balance.pasivosNoCorrientes}</td>
                  <td className="py-2 px-3 text-right font-mono text-slate-400">—</td>
                  <td className="py-2 px-3 text-right font-mono text-slate-400">—</td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-semibold text-slate-700">{t.balance.patrimonio}</td>
                  <td className="py-2 px-3 text-right font-mono text-slate-400">—</td>
                  <td className="py-2 px-3 text-right font-mono text-slate-400">—</td>
                </tr>
                <tr className="bg-slate-50/50">
                  <td className="py-2 pl-7 pr-3 text-slate-500">{t.balance.resultadosPorGestion}</td>
                  <td className="py-2 px-3 text-right font-mono text-slate-400">—</td>
                  <td className="py-2 px-3 text-right font-mono text-slate-400">—</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
          <StickyTableContainer maxHeightClass="max-h-[calc(100dvh-235px)]">
            <table className="w-full border-collapse text-xs sm:text-[13px]">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <th className="py-2 px-3 text-left font-semibold">{t.balance.cuenta}</th>
                  <th className="py-2 px-3 text-right font-semibold w-32 sm:w-40">Bs</th>
                  <th className="py-2 px-3 text-right font-semibold w-32 sm:w-40">USD</th>
                </tr>
              </thead>
              <tbody>
                {/* ACTIVOS */}
                <tr className="border-b border-emerald-200/80 bg-emerald-50/70">
                  <td colSpan={3} className="py-2 px-3 text-xs font-bold tracking-wide text-emerald-950 uppercase">
                    {t.balance.activos}
                  </td>
                </tr>
                <tr className="border-b border-slate-200 bg-slate-50/80">
                  <td colSpan={3} className="py-1.5 px-3 text-xs font-semibold text-slate-800">
                    {t.balance.activosCorrientes}
                  </td>
                </tr>
                {renderNodes(cleanSections.ac, 'ac')}

                <tr className="border-b border-slate-200 bg-slate-50/80">
                  <td colSpan={3} className="py-1.5 px-3 text-xs font-semibold text-slate-800">
                    {t.balance.activosNoCorrientes}
                  </td>
                </tr>
                {renderNodes(cleanSections.anc, 'anc')}

                <tr className="border-b-2 border-slate-200 bg-slate-50 font-bold text-slate-900">
                  <td className="py-2 px-3">{t.balance.totalActivos}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {formatAmount(data?.totalActivosBs, lang)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {formatAmount(data?.totalActivosUsd, lang)}
                  </td>
                </tr>

                {/* PASIVOS */}
                <tr className="border-b border-slate-200 bg-slate-100">
                  <td colSpan={3} className="py-2 px-3 text-xs font-bold tracking-wide text-slate-900 uppercase">
                    {t.balance.pasivos}
                  </td>
                </tr>
                <tr className="border-b border-slate-200 bg-slate-50/80">
                  <td colSpan={3} className="py-1.5 px-3 text-xs font-semibold text-slate-800">
                    {t.balance.pasivosCorrientes}
                  </td>
                </tr>
                {renderNodes(cleanSections.pc, 'pc')}

                <tr className="border-b border-slate-200 bg-slate-50/80">
                  <td colSpan={3} className="py-1.5 px-3 text-xs font-semibold text-slate-800">
                    {t.balance.pasivosNoCorrientes}
                  </td>
                </tr>
                {renderNodes(cleanSections.pnc, 'pnc')}

                <tr className="border-b-2 border-slate-200 bg-slate-50 font-bold text-slate-900">
                  <td className="py-2 px-3">{t.balance.totalPasivos}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {formatAmount(data?.totalPasivosBs, lang)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {formatAmount(data?.totalPasivosUsd, lang)}
                  </td>
                </tr>

                {/* PATRIMONIO */}
                <tr className="border-b border-emerald-200/80 bg-emerald-50/70">
                  <td colSpan={3} className="py-2 px-3 text-xs font-bold tracking-wide text-emerald-950 uppercase">
                    {t.balance.patrimonioSection}
                  </td>
                </tr>
                {renderNodes(cleanSections.pat, 'pat')}

                {data?.resultadosPorGestion && data.resultadosPorGestion.length > 0 && (
                  <>
                    <tr className="border-b border-slate-100 bg-slate-50/70">
                      <td colSpan={3} className="py-1.5 px-3 text-xs font-semibold text-slate-800">
                        {t.balance.resultadosPorGestion}
                      </td>
                    </tr>
                    {data.resultadosPorGestion.map((resItem, idx) => (
                      <tr key={`res-g-${resItem.gestion}-${idx}`} className="border-b border-slate-100 text-slate-700">
                        <td className="py-2 pl-8 pr-3">{formatGestionLabel(resItem.gestion) || resItem.gestion}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums bg-emerald-50/80 font-bold text-emerald-950">
                          {formatAmount(resItem.montoBs, lang)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                          {formatAmount(resItem.montoUsd, lang)}
                        </td>
                      </tr>
                    ))}
                  </>
                )}

                <tr className="border-b border-slate-200 bg-slate-50 font-bold text-slate-900">
                  <td className="py-2 px-3">{t.balance.totalPatrimonio}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {formatAmount(data?.totalPatrimonioBs, lang)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {formatAmount(data?.totalPatrimonioUsd, lang)}
                  </td>
                </tr>

                {/* TOTAL PASIVOS + PATRIMONIO */}
                <tr className="border-t-2 border-emerald-600 bg-emerald-50/60 font-bold text-slate-900">
                  <td className="py-2.5 px-3">{t.balance.totalPasivosPatrimonio}</td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-900">
                    {formatAmount(totalPasivosPatrimonioBs, lang)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-800">
                    {formatAmount(totalPasivosPatrimonioUsd, lang)}
                  </td>
                </tr>
              </tbody>
            </table>
          </StickyTableContainer>
        </div>

        {/* DIFERENCIA DE CUADRE — separada visualmente del patrimonio y de los totales contables */}
        <div
          className={`rounded-xl border overflow-hidden ${
            hasRealDiscrepancy
              ? 'border-amber-300 bg-amber-50 text-amber-900'
              : 'border-slate-200 bg-slate-50/80 text-slate-600'
          }`}
        >
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs sm:text-[13px]">
              <tbody className="divide-y divide-slate-200/70">
                <tr className="font-semibold">
                  <td className="py-2 px-3">{t.balance.diferenciaCuadre}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums w-32 sm:w-40">
                    {formatAmount(diferenciaCuadreBs, lang)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums w-32 sm:w-40">
                    {formatAmount(diferenciaCuadreUsd, lang)}
                  </td>
                </tr>
                {data?.regularizacionHistoricaBs !== undefined &&
                  data?.regularizacionHistoricaBs !== null &&
                  Math.abs(data.regularizacionHistoricaBs) >= 0.005 && (
                    <tr className="text-[11.5px] text-slate-500">
                      <td className="py-1.5 px-3">{t.balance.regularizacionHistorica}</td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums w-32 sm:w-40">
                        {formatAmount(data.regularizacionHistoricaBs, lang)}
                      </td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums w-32 sm:w-40">
                        {formatAmount(data.regularizacionHistoricaUsd ?? 0, lang)}
                      </td>
                    </tr>
                  )}
                {data?.redondeoPresentacionBs !== undefined &&
                  data?.redondeoPresentacionBs !== null &&
                  Math.abs(data.redondeoPresentacionBs) >= 0.005 && (
                    <tr className="text-[11.5px] text-slate-500">
                      <td className="py-1.5 px-3">
                        <span>{t.balance.redondeoPresentacion}</span>
                        <span className="block text-[10px] font-normal text-slate-400 mt-0.5">
                          {t.balance.redondeoPresentacionHint}
                        </span>
                      </td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums w-32 sm:w-40">
                        {formatAmount(data.redondeoPresentacionBs, lang)}
                      </td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums w-32 sm:w-40">
                        {formatAmount(data.redondeoPresentacionUsd ?? 0, lang)}
                      </td>
                    </tr>
                  )}
              </tbody>
            </table>
          </div>
        </div>
        </div>
      )}
    </div>
  );
};
