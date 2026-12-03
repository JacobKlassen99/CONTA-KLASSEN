import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { EmptyStateBox } from '../components/StateFeedback';
import { useI18n } from '../i18n/I18nContext';
import { computeBalanceGeneralLocal, type ReportValidationState } from '../local/accountingEngine';
import { useLocalDataVersion } from '../local/store';
import type { BalanceSheetData, HierarchyNode } from '../types/accounting';
import { formatAmount, formatGestionLabel } from '../utils/format';

interface BalanceGeneralViewProps {
  selectedGestion: string;
  onOpenLedgerAccount: (accountCode: string) => void;
}

export const BalanceGeneralView: React.FC<BalanceGeneralViewProps> = ({
  selectedGestion,
  onOpenLedgerAccount,
}) => {
  const { t, lang } = useI18n();
  const localVersion = useLocalDataVersion();

  const [data, setData] = useState<BalanceSheetData | null>(null);
  const [validation, setValidation] = useState<ReportValidationState>('verified');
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

  // Resolve Balance General locally with strict official parity verification
  useEffect(() => {
    let active = true;
    computeBalanceGeneralLocal(selectedGestion || '')
      .then((res) => {
        if (!active) return;
        setData(res.data);
        setValidation(res.validation);
      })
      .catch(() => {
        if (!active) return;
        setData(null);
        setValidation('pending_validation');
      });
    return () => {
      active = false;
    };
  }, [selectedGestion, localVersion]);

  const toggleNode = (key: string) => {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const getNodeLabel = (node: HierarchyNode): string => {
    if (lang === 'de') {
      return (node.nombreDe && node.nombreDe.trim()) || (node.nombreEs && node.nombreEs.trim()) || node.nombre;
    }
    return (node.nombreEs && node.nombreEs.trim()) || node.nombre || (node.nombreDe && node.nombreDe.trim()) || '';
  };

  const renderNodes = (nodes: HierarchyNode[], prefix: string, depth = 0): React.ReactNode[] => {
    const out: React.ReactNode[] = [];
    nodes.forEach((node, idx) => {
      const key = `${prefix}-${node.codigo || idx}-${depth}`;
      const hasChildren = Boolean(node.hijos && node.hijos.length > 0);
      const isCollapsed = Boolean(collapsed[key]);
      const canOpen = Boolean(node.codigo && !hasChildren && !node.esTotal && node.esCuentaImputable !== false);

      const isOriginalBs = node.moneda === 'BS' || node.moneda === 'BOB';
      const isOriginalUsd = node.moneda === 'USD' || node.moneda === 'US$';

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
              isOriginalBs ? 'bg-emerald-50/70 font-semibold text-emerald-950' : 'text-slate-600'
            }`}
          >
            {formatAmount(node.montoBs, lang)}
          </td>
          <td
            className={`py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
              isOriginalUsd ? 'bg-emerald-50/70 font-semibold text-emerald-950' : 'text-slate-600'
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

  const sections = [
    { key: 'ac', title: t.balance.activosCorrientes, nodes: data?.activosCorrientes || [] },
    { key: 'anc', title: t.balance.activosNoCorrientes, nodes: data?.activosNoCorrientes || [] },
    { key: 'pc', title: t.balance.pasivosCorrientes, nodes: data?.pasivosCorrientes || [] },
    { key: 'pnc', title: t.balance.pasivosNoCorrientes, nodes: data?.pasivosNoCorrientes || [] },
    { key: 'pat', title: t.balance.patrimonio, nodes: data?.patrimonio || [] },
  ];

  const hasData =
    data &&
    (sections.some((s) => s.nodes.length > 0) ||
      (data.resultadosPorGestion && data.resultadosPorGestion.length > 0) ||
      data.totalActivosBs !== null);

  return (
    <div className="max-w-4xl space-y-4">
      <div>
        <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
          {t.balance.title}
        </h1>
        <p className="text-[11px] text-slate-500 mt-0.5">
          {t.balance.monedaOrigen} · {isMobile ? t.resultados.hintMobile : t.resultados.hintDesktop}
          {hasData && validation === 'official_fallback' ? ` · ${t.reportes.validationOfficial}` : ''}
        </p>
      </div>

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
                {sections.map((sec) => (
                  <tr key={sec.key}>
                    <td className="py-2 px-3 font-semibold text-slate-700">{sec.title}</td>
                    <td className="py-2 px-3 text-right font-mono text-slate-400">—</td>
                    <td className="py-2 px-3 text-right font-mono text-slate-400">—</td>
                  </tr>
                ))}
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
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs sm:text-[13px]">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <th className="py-2 px-3 text-left font-semibold">{t.balance.cuenta}</th>
                  <th className="py-2 px-3 text-right font-semibold w-32 sm:w-40">Bs</th>
                  <th className="py-2 px-3 text-right font-semibold w-32 sm:w-40">USD</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-slate-200 bg-emerald-50/40">
                  <td colSpan={3} className="py-2 px-3 text-xs font-bold text-emerald-900">
                    {t.balance.activosCorrientes}
                  </td>
                </tr>
                {renderNodes(data?.activosCorrientes || [], 'ac')}

                <tr className="border-b border-slate-200 bg-emerald-50/40">
                  <td colSpan={3} className="py-2 px-3 text-xs font-bold text-emerald-900">
                    {t.balance.activosNoCorrientes}
                  </td>
                </tr>
                {renderNodes(data?.activosNoCorrientes || [], 'anc')}

                <tr className="border-b-2 border-slate-200 bg-slate-50 font-bold text-slate-900">
                  <td className="py-2 px-3">{t.balance.totalActivos}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {formatAmount(data?.totalActivosBs, lang)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {formatAmount(data?.totalActivosUsd, lang)}
                  </td>
                </tr>

                <tr className="border-b border-slate-200 bg-slate-100/70">
                  <td colSpan={3} className="py-2 px-3 text-xs font-bold text-slate-900">
                    {t.balance.pasivosCorrientes}
                  </td>
                </tr>
                {renderNodes(data?.pasivosCorrientes || [], 'pc')}

                <tr className="border-b border-slate-200 bg-slate-100/70">
                  <td colSpan={3} className="py-2 px-3 text-xs font-bold text-slate-900">
                    {t.balance.pasivosNoCorrientes}
                  </td>
                </tr>
                {renderNodes(data?.pasivosNoCorrientes || [], 'pnc')}

                <tr className="border-b-2 border-slate-200 bg-slate-50 font-bold text-slate-900">
                  <td className="py-2 px-3">{t.balance.totalPasivos}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {formatAmount(data?.totalPasivosBs, lang)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {formatAmount(data?.totalPasivosUsd, lang)}
                  </td>
                </tr>

                <tr className="border-b border-slate-200 bg-emerald-50/40">
                  <td colSpan={3} className="py-2 px-3 text-xs font-bold text-emerald-900">
                    {t.balance.patrimonio}
                  </td>
                </tr>
                {renderNodes(data?.patrimonio || [], 'pat')}

                {data?.resultadosPorGestion && data.resultadosPorGestion.length > 0 && (
                  <>
                    <tr className="border-b border-slate-100 bg-slate-50/50">
                      <td colSpan={3} className="py-1.5 pl-6 pr-3 text-[11px] font-semibold text-slate-600">
                        {t.balance.resultadosPorGestion}
                      </td>
                    </tr>
                    {data.resultadosPorGestion.map((resItem, idx) => (
                      <tr key={`res-g-${resItem.gestion}-${idx}`} className="border-b border-slate-100 text-slate-700">
                        <td className="py-2 pl-9 pr-3">{formatGestionLabel(resItem.gestion) || resItem.gestion}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {formatAmount(resItem.montoBs, lang)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                          {formatAmount(resItem.montoUsd, lang)}
                        </td>
                      </tr>
                    ))}
                  </>
                )}

                <tr className="border-t-2 border-emerald-600 bg-emerald-50/60 font-bold text-slate-900">
                  <td className="py-2.5 px-3">{t.balance.totalPatrimonio}</td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-900">
                    {formatAmount(data?.totalPatrimonioBs, lang)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-800">
                    {formatAmount(data?.totalPatrimonioUsd, lang)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
