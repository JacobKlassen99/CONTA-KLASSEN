import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock } from 'lucide-react';
import { EmptyStateBox } from '../components/StateFeedback';
import { useI18n } from '../i18n/I18nContext';
import {
  readConciliacionDetallesLocal,
  readConciliacionesLocal,
  useLocalDataVersion,
} from '../local/store';
import type { ConciliacionDetalleItem, ConciliacionItem } from '../types/accounting';
import { formatAmount, formatDateDisplay } from '../utils/format';

interface ConciliacionViewProps {
  selectedGestion?: string;
}

export const ConciliacionView: React.FC<ConciliacionViewProps> = ({ selectedGestion }) => {
  const { t, lang } = useI18n();
  const localVersion = useLocalDataVersion();
  const [items, setItems] = useState<ConciliacionItem[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [detalles, setDetalles] = useState<ConciliacionDetalleItem[]>([]);

  useEffect(() => {
    let active = true;
    readConciliacionesLocal(selectedGestion || undefined)
      .then((list) => {
        if (!active) return;
        setItems(list);
        setSelectedId((prev) => {
          if (list.length === 0) return '';
          return list.some((c) => c.id === prev) ? prev : list[0].id;
        });
      })
      .catch(() => {
        if (!active) return;
        setItems([]);
        setSelectedId('');
      });
    return () => {
      active = false;
    };
  }, [selectedGestion, localVersion]);

  useEffect(() => {
    let active = true;
    if (!selectedId) {
      setDetalles([]);
      return;
    }
    readConciliacionDetallesLocal(selectedId)
      .then((list) => {
        if (active) setDetalles(list);
      })
      .catch(() => {
        if (active) setDetalles([]);
      });
    return () => {
      active = false;
    };
  }, [selectedId, localVersion]);

  const selectedItem = items.find((c) => c.id === selectedId) || null;

  return (
    <div className="max-w-4xl space-y-5">
      <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
        {t.conciliacion.title}
      </h1>

      {items.length === 0 ? (
        <EmptyStateBox title={t.conciliacion.emptyTitle} description={t.conciliacion.emptyDesc} />
      ) : (
        <>
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="overflow-x-auto ledger-scroll">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <th className="py-2 px-3 text-left">{t.conciliacion.cuenta}</th>
                    <th className="py-2 px-3 text-left">{t.conciliacion.fechaCorte}</th>
                    <th className="py-2 px-3 text-right">{t.conciliacion.saldoLibros}</th>
                    <th className="py-2 px-3 text-right">{t.conciliacion.saldoBanco}</th>
                    <th className="py-2 px-3 text-right">{t.conciliacion.diferencia}</th>
                    <th className="py-2 px-3 text-left">{t.conciliacion.estado}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((c) => {
                    const isSelected = c.id === selectedId;
                    return (
                      <tr
                        key={c.id}
                        onClick={() => setSelectedId(c.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-emerald-50/60' : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <td className="py-2 px-3 font-medium text-slate-900">
                          {[c.cuentaCodigo, c.cuentaNombre].filter(Boolean).join(' · ') || c.id}
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">
                          {formatDateDisplay(c.fechaCorte || c.fecha)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                          {formatAmount(c.saldoLibros, lang)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                          {formatAmount(c.saldoBanco, lang)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                          {formatAmount(c.diferencia, lang)}
                        </td>
                        <td className="py-2 px-3 text-slate-600">{c.estado || t.common.noData}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {selectedItem && (
            <section className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t.conciliacion.detalleTitle}
              </h2>
              {detalles.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-500">
                  {t.conciliacion.sinDetalle}
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="overflow-x-auto ledger-scroll">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                          <th className="py-2 px-3 text-left">{t.conciliacion.fecha}</th>
                          <th className="py-2 px-3 text-left">{t.conciliacion.glosa}</th>
                          <th className="py-2 px-3 text-right">{t.conciliacion.monto}</th>
                          <th className="py-2 px-3 text-left">{t.conciliacion.estado}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {detalles.map((d) => {
                          const amount =
                            d.monto !== null && d.monto !== undefined
                              ? d.monto
                              : d.debe !== null && d.debe !== undefined
                                ? d.debe
                                : d.haber;
                          return (
                            <tr key={d.id} className="hover:bg-slate-50/60">
                              <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">
                                {formatDateDisplay(d.fecha)}
                              </td>
                              <td className="py-2 px-3 text-slate-800">{d.glosa || t.common.noData}</td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                                {formatAmount(amount, lang)} {d.moneda || selectedItem.moneda || ''}
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap">
                                {d.verificado ? (
                                  <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    {t.conciliacion.verificado}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-slate-500">
                                    <Clock className="h-3.5 w-3.5" />
                                    {d.estado || t.conciliacion.pendiente}
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
};
