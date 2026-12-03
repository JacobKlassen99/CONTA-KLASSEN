import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { EmptyStateBox, ErrorStateBox } from '../components/StateFeedback';
import { useI18n } from '../i18n/I18nContext';
import { computeChurchModuleLocal, type ChurchViewData } from '../local/accountingEngine';
import { readGestionesLocal, useLocalDataVersion } from '../local/store';
import { fetchServerIglesiaList, refreshOfficialReportsForGestion } from '../local/syncEngine';
import type { ChurchRecordItem } from '../types/accounting';
import { formatAmount, formatDateDisplay, formatGestionLabel, isAllGestiones } from '../utils/format';

interface IglesiaViewProps {
  selectedGestion: string;
}

export const IglesiaView: React.FC<IglesiaViewProps> = ({ selectedGestion }) => {
  const { t, lang } = useI18n();
  const localVersion = useLocalDataVersion();
  const [moduleData, setModuleData] = useState<ChurchViewData | null>(null);
  const [serverRecords, setServerRecords] = useState<ChurchRecordItem[] | null>(null);
  const [checkingServer, setCheckingServer] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setServerRecords(null);
    setServerError(null);
    computeChurchModuleLocal(selectedGestion || '')
      .then((res) => {
        if (active) setModuleData(res);
      })
      .catch(() => {
        if (active) setModuleData(null);
      });
    return () => {
      active = false;
    };
  }, [selectedGestion, localVersion]);

  const handleVerifyServer = async () => {
    if (!navigator.onLine) {
      setServerError(t.pwa.offlineNotice);
      return;
    }
    setServerError(null);
    setCheckingServer(true);
    const allMode = isAllGestiones(selectedGestion);
    const gestionesToRefresh = allMode
      ? (await readGestionesLocal()).map((g) => g.id)
      : selectedGestion
        ? [selectedGestion]
        : [];
    const [listRes] = await Promise.all([
      fetchServerIglesiaList(allMode ? undefined : selectedGestion || undefined),
      Promise.all(gestionesToRefresh.map((gId) => refreshOfficialReportsForGestion(gId))),
    ]);
    setCheckingServer(false);
    if (!listRes.ok) {
      setServerError(listRes.error || t.common.errorTitle);
      return;
    }
    if (listRes.data) {
      setServerRecords(listRes.data);
    }
  };

  const summary = moduleData?.summary ?? null;
  const obligations = moduleData?.obligations ?? [];
  const records = serverRecords ?? moduleData?.records ?? [];

  const summaryRows = [
    { label: t.iglesia.baseCalculo, bs: summary?.baseCalculoBs, usd: summary?.baseCalculoUsd },
    { label: t.iglesia.diezmoCalculado, bs: summary?.diezmoCalculadoBs, usd: summary?.diezmoCalculadoUsd },
    { label: t.iglesia.aportado, bs: summary?.aportadoBs, usd: summary?.aportadoUsd },
    { label: t.iglesia.pendiente, bs: summary?.pendienteBs, usd: summary?.pendienteUsd, bold: true },
    {
      label: t.iglesia.transferidoPasivo,
      bs: summary?.transferidoPasivoBs ?? (moduleData?.transferredToLiabilityBs || null),
      usd: summary?.transferidoPasivoUsd ?? (moduleData?.transferredToLiabilityUsd || null),
    },
    {
      label: t.iglesia.pagosAnteriores,
      bs: summary?.pagosAnterioresBs ?? (moduleData?.priorPaymentsBs || null),
      usd: summary?.pagosAnterioresUsd ?? (moduleData?.priorPaymentsUsd || null),
    },
  ];

  const hasValues =
    summary &&
    summaryRows.some(
      (r) => (r.bs !== null && r.bs !== undefined) || (r.usd !== null && r.usd !== undefined)
    );

  return (
    <div className="max-w-4xl space-y-5">
      <div className="flex items-center justify-between gap-2.5">
        <div>
          <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
            {t.iglesia.title}
          </h1>
          {moduleData && hasValues && moduleData.validation !== 'verified' && (
            <p className="text-[11px] text-slate-500 mt-0.5">{t.reportes.validationOfficial}</p>
          )}
        </div>

        <button
          type="button"
          onClick={() => void handleVerifyServer()}
          disabled={checkingServer}
          className="no-print inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${checkingServer ? 'animate-spin' : ''}`} />
          <span>{t.iglesia.consultarServidor}</span>
        </button>
      </div>

      {serverError && <ErrorStateBox message={serverError} onRetry={() => void handleVerifyServer()} />}

      {!hasValues && obligations.length === 0 && records.length === 0 ? (
        <EmptyStateBox title={t.iglesia.emptyTitle} description={t.iglesia.emptyDesc} />
      ) : (
        <>
          {hasValues && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <table className="w-full border-collapse text-xs sm:text-[13px]">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <th className="py-2 px-3.5 text-left">{t.resultados.cuenta}</th>
                    <th className="py-2 px-3.5 text-right w-32 sm:w-36">Bs</th>
                    <th className="py-2 px-3.5 text-right w-32 sm:w-36">USD</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summaryRows.map((r) => (
                    <tr key={r.label} className={r.bold ? 'bg-emerald-50/40 font-semibold' : ''}>
                      <td className="py-2.5 px-3.5 text-slate-800">{r.label}</td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-slate-900">
                        {formatAmount(r.bs, lang)}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-emerald-800">
                        {formatAmount(r.usd, lang)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {obligations.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t.iglesia.obligacionesPendientes} ({obligations.length})
              </h2>
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="overflow-x-auto ledger-scroll">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        <th className="py-2 px-3 text-left">{t.iglesia.periodo}</th>
                        <th className="py-2 px-3 text-right">{t.iglesia.pendiente} Bs</th>
                        <th className="py-2 px-3 text-right">{t.iglesia.pendiente} USD</th>
                        <th className="py-2 px-3 text-left">{t.iglesia.estado}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {obligations.map((obl) => {
                        const gLabel = formatGestionLabel(obl.gestion);
                        const baseLabel = obl.concepto || obl.periodo || gLabel || t.common.noData;
                        const label =
                          gLabel && !baseLabel.includes(gLabel) ? `${gLabel} · ${baseLabel}` : baseLabel;
                        return (
                        <tr key={`${obl.gestion || ''}-${obl.id}`} className="hover:bg-slate-50/60">
                          <td className="py-2 px-3 font-medium text-slate-800">
                            {label}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                            {formatAmount(obl.pendienteBs ?? obl.montoBs, lang)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-800 whitespace-nowrap">
                            {formatAmount(obl.pendienteUsd ?? obl.montoUsd, lang)}
                          </td>
                          <td className="py-2 px-3 text-slate-600">{obl.estado || t.common.noData}</td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {records.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t.iglesia.historialTitle} ({records.length})
              </h2>
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="overflow-x-auto ledger-scroll">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        <th className="py-2 px-3 text-left">{t.iglesia.fecha}</th>
                        <th className="py-2 px-3 text-left">{t.iglesia.categoria}</th>
                        <th className="py-2 px-3 text-left">{t.iglesia.periodo}</th>
                        <th className="py-2 px-3 text-right">Bs</th>
                        <th className="py-2 px-3 text-right">USD</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {records.map((rec) => {
                        const catKey = rec.categoria || 'otro';
                        return (
                          <tr key={rec.id} className="hover:bg-slate-50/60">
                            <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">
                              {formatDateDisplay(rec.fecha)}
                            </td>
                            <td className="py-2 px-3 text-slate-700 whitespace-nowrap">
                              {t.iglesia.categorias[catKey]}
                              {rec.gestionOrigen ? ` (${rec.gestionOrigen})` : ''}
                            </td>
                            <td className="py-2 px-3 text-slate-800 max-w-[260px] truncate">
                              {rec.concepto || rec.glosa || rec.tipo || t.common.noData}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                              {formatAmount(rec.montoBs ?? rec.baseBs, lang)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-800 whitespace-nowrap">
                              {formatAmount(rec.montoUsd ?? rec.baseUsd, lang)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
};
