import React, { useEffect, useState } from 'react';
import { Check, CheckCheck, SkipForward } from 'lucide-react';
import { EmptyStateBox, ErrorStateBox } from '../components/StateFeedback';
import { useI18n } from '../i18n/I18nContext';
import {
  readPendientesLocal,
  readPlantillasLocal,
  readRecurrentesLocal,
  useLocalDataVersion,
} from '../local/store';
import { confirmedMutations } from '../local/syncEngine';
import type { PendingRecurrentItem, PlantillaItem } from '../types/accounting';
import { formatAmount, formatDateDisplay } from '../utils/format';

interface RecurrentesViewProps {
  selectedGestion: string;
}

export const RecurrentesView: React.FC<RecurrentesViewProps> = ({ selectedGestion }) => {
  const { t, lang } = useI18n();
  const localVersion = useLocalDataVersion();
  const [pendientes, setPendientes] = useState<PendingRecurrentItem[]>([]);
  const [recurrentes, setRecurrentes] = useState<PendingRecurrentItem[]>([]);
  const [plantillas, setPlantillas] = useState<PlantillaItem[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const g = selectedGestion || undefined;
    Promise.all([readPendientesLocal(g), readRecurrentesLocal(g), readPlantillasLocal()])
      .then(([localPend, localRec, localTpl]) => {
        if (!active) return;
        setPendientes(localPend);
        setRecurrentes(localRec);
        setPlantillas(localTpl);
      })
      .catch(() => {
        if (!active) return;
        setPendientes([]);
        setRecurrentes([]);
        setPlantillas([]);
      });
    return () => {
      active = false;
    };
  }, [selectedGestion, localVersion]);

  const handleConfirmPending = async (item: PendingRecurrentItem) => {
    if (!item.id) return;
    setActionError(null);
    setBusyId(`confirm:${item.id}`);
    const res = await confirmedMutations.pendientesConfirm({
      id: item.id,
      pendienteId: item.id,
      gestion: selectedGestion || undefined,
    });
    setBusyId(null);
    if (!res.ok) setActionError(res.error);
  };

  const handleSkipPending = async (item: PendingRecurrentItem) => {
    if (!item.id) return;
    setActionError(null);
    setBusyId(`skip:${item.id}`);
    const res = await confirmedMutations.pendientesSkip({
      id: item.id,
      pendienteId: item.id,
      gestion: selectedGestion || undefined,
    });
    setBusyId(null);
    if (!res.ok) setActionError(res.error);
  };

  const handleConfirmAll = async () => {
    setActionError(null);
    setBusyId('confirmAll');
    const res = await confirmedMutations.pendientesConfirmAll({
      gestion: selectedGestion || undefined,
    });
    setBusyId(null);
    if (!res.ok) setActionError(res.error);
  };

  const isEmpty = pendientes.length === 0 && recurrentes.length === 0 && plantillas.length === 0;

  return (
    <div className="max-w-4xl space-y-5">
      <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
        {t.recurrentes.title}
      </h1>

      {actionError && <ErrorStateBox message={actionError} />}

      {isEmpty ? (
        <EmptyStateBox title={t.recurrentes.emptyTitle} description={t.recurrentes.emptyDesc} />
      ) : (
        <>
          {pendientes.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {t.recurrentes.pendientesTitle} ({pendientes.length})
                </h2>
                {pendientes.length > 1 && (
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => void handleConfirmAll()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <CheckCheck className="h-3.5 w-3.5" />
                    <span>{t.recurrentes.confirmarTodos}</span>
                  </button>
                )}
              </div>
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="overflow-x-auto ledger-scroll">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        <th className="py-2 px-3 text-left">{t.recurrentes.nombre}</th>
                        <th className="py-2 px-3 text-left">{t.recurrentes.fecha}</th>
                        <th className="py-2 px-3 text-right">{t.recurrentes.monto}</th>
                        <th className="py-2 px-3 text-right">{t.recurrentes.acciones}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pendientes.map((item, idx) => (
                        <tr key={item.id || `pend-${idx}`} className="hover:bg-slate-50/60">
                          <td className="py-2 px-3 font-medium text-slate-900">
                            {item.nombre || item.descripcion || t.common.noData}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">
                            {formatDateDisplay(item.fecha)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                            {item.monto !== null && item.monto !== undefined
                              ? `${formatAmount(item.monto, lang)} ${item.moneda || ''}`.trim()
                              : t.common.noData}
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            {item.id ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busyId !== null}
                                  onClick={() => void handleConfirmPending(item)}
                                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                                >
                                  <Check className="h-3 w-3" />
                                  <span>{t.recurrentes.confirmar}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId !== null}
                                  onClick={() => void handleSkipPending(item)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                                >
                                  <SkipForward className="h-3 w-3" />
                                  <span>{t.recurrentes.omitir}</span>
                                </button>
                              </div>
                            ) : (
                              t.common.noData
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {recurrentes.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t.recurrentes.recurrentesTitle} ({recurrentes.length})
              </h2>
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="overflow-x-auto ledger-scroll">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        <th className="py-2 px-3 text-left">{t.recurrentes.nombre}</th>
                        <th className="py-2 px-3 text-left">{t.recurrentes.frecuencia}</th>
                        <th className="py-2 px-3 text-left">{t.recurrentes.fecha}</th>
                        <th className="py-2 px-3 text-right">{t.recurrentes.monto}</th>
                        <th className="py-2 px-3 text-left">{t.recurrentes.estado}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {recurrentes.map((item, idx) => (
                        <tr key={item.id || `rec-${idx}`} className="hover:bg-slate-50/60">
                          <td className="py-2 px-3 font-medium text-slate-900">
                            {item.nombre || item.descripcion || t.common.noData}
                          </td>
                          <td className="py-2 px-3 text-slate-600">{item.frecuencia || t.common.noData}</td>
                          <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">
                            {formatDateDisplay(item.fecha)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                            {item.monto !== null && item.monto !== undefined
                              ? `${formatAmount(item.monto, lang)} ${item.moneda || ''}`.trim()
                              : t.common.noData}
                          </td>
                          <td className="py-2 px-3 text-slate-600">
                            {item.estado || (item.pendiente ? t.inicio.pendienteConfirmar : t.common.noData)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {plantillas.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t.recurrentes.plantillasTitle} ({plantillas.length})
              </h2>
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="overflow-x-auto ledger-scroll">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        <th className="py-2 px-3 text-left">{t.recurrentes.nombre}</th>
                        <th className="py-2 px-3 text-left">{t.recurrentes.tipo}</th>
                        <th className="py-2 px-3 text-right">{t.recurrentes.monto}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {plantillas.map((tpl) => (
                        <tr key={tpl.id} className="hover:bg-slate-50/60">
                          <td className="py-2 px-3 font-medium text-slate-900">{tpl.nombre}</td>
                          <td className="py-2 px-3 text-slate-600">{tpl.tipo || t.common.noData}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                            {tpl.monto !== null && tpl.monto !== undefined
                              ? `${formatAmount(tpl.monto, lang)} ${tpl.moneda || ''}`.trim()
                              : t.common.noData}
                          </td>
                        </tr>
                      ))}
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
