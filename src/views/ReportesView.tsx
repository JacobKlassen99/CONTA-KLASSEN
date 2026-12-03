import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  BookText,
  CalendarRange,
  ChevronRight,
  HeartHandshake,
  Scale,
  Table2,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import {
  computeBalanceComprobacionLocal,
  computeResultadosMensualesLocal,
  type ReportValidationState,
} from '../local/accountingEngine';
import { useLocalDataVersion } from '../local/store';
import type { MonthlyResultsData, NavRoute, TrialBalanceData } from '../types/accounting';
import { formatAmount } from '../utils/format';

interface ReportesViewProps {
  selectedGestion: string;
  onNavigate: (route: NavRoute) => void;
}

export const ReportesView: React.FC<ReportesViewProps> = ({ selectedGestion, onNavigate }) => {
  const { t, lang } = useI18n();
  const localVersion = useLocalDataVersion();

  const [inlineTab, setInlineTab] = useState<'none' | 'comprobacion' | 'mensuales'>('none');
  const [trialBalance, setTrialBalance] = useState<TrialBalanceData | null>(null);
  const [trialValidation, setTrialValidation] = useState<ReportValidationState>('pending_validation');
  const [monthly, setMonthly] = useState<MonthlyResultsData | null>(null);
  const [monthlyValidation, setMonthlyValidation] = useState<ReportValidationState>('pending_validation');

  useEffect(() => {
    let active = true;
    const g = selectedGestion || '';
    Promise.all([computeBalanceComprobacionLocal(g), computeResultadosMensualesLocal(g)])
      .then(([tb, mon]) => {
        if (!active) return;
        setTrialBalance(tb.data);
        setTrialValidation(tb.validation);
        setMonthly(mon.data);
        setMonthlyValidation(mon.validation);
      })
      .catch(() => {
        if (!active) return;
        setTrialBalance(null);
        setMonthly(null);
      });
    return () => {
      active = false;
    };
  }, [selectedGestion, localVersion]);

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

      <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden">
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
          onClick={() => setInlineTab((cur) => (cur === 'comprobacion' ? 'none' : 'comprobacion'))}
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
          onClick={() => setInlineTab((cur) => (cur === 'mensuales' ? 'none' : 'mensuales'))}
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

      {inlineTab === 'comprobacion' && (
        <section className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">{t.reportes.comprobacion}</h2>
            <span className="text-[11px] text-slate-500">
              {trialValidation === 'verified'
                ? t.reportes.validationVerified
                : trialBalance
                  ? t.reportes.validationOfficial
                  : t.reportes.validationPending}
            </span>
          </div>
          {!trialBalance || trialBalance.filas.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-4 text-xs text-slate-500">
              {t.reportes.sinDatosOficiales}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="overflow-x-auto ledger-scroll">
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
                      <tr key={row.codigo || row.nombre} className="hover:bg-slate-50/60">
                        <td className="py-1.5 px-3 text-slate-800">
                          <span className="font-mono text-[11px] text-slate-400 mr-1.5">{row.codigo}</span>
                          {row.nombre}
                        </td>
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
              </div>
            </div>
          )}
        </section>
      )}

      {inlineTab === 'mensuales' && (
        <section className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">{t.reportes.mensuales}</h2>
            <span className="text-[11px] text-slate-500">
              {monthlyValidation === 'verified'
                ? t.reportes.validationVerified
                : monthly
                  ? t.reportes.validationOfficial
                  : t.reportes.validationPending}
            </span>
          </div>
          {!monthly || monthly.meses.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-4 text-xs text-slate-500">
              {t.reportes.sinDatosOficiales}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="overflow-x-auto ledger-scroll">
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
                    {monthly.meses.map((row) => (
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
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
