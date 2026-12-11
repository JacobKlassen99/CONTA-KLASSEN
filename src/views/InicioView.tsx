import React, { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CalendarClock,
  ChevronRight,
  FilePenLine,
  Landmark,
} from 'lucide-react';
import { MovementFormModal } from '../components/MovementFormModal';
import { ErrorStateBox } from '../components/StateFeedback';
import { LiquidGlassIcon, type LiquidGlassTone } from '../components/ui/LiquidGlassIcon';
import { useI18n } from '../i18n/I18nContext';
import type {
  AccountItem,
  MovementDraftType,
  NavRoute,
  PendingRecurrentItem,
  PeriodSummaryData,
} from '../types/accounting';
import { formatAmount, formatDateDisplay } from '../utils/format';

interface InicioViewProps {
  accounts: AccountItem[];
  defaultTc: number | null;
  summary: PeriodSummaryData | null;
  pendingRecurrences: PendingRecurrentItem[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onNavigate: (route: NavRoute) => void;
}

export const InicioView: React.FC<InicioViewProps> = ({
  accounts,
  defaultTc,
  summary,
  pendingRecurrences,
  loading,
  error,
  onRetry,
  onNavigate,
}) => {
  const { t, lang } = useI18n();
  const [selectedDraft, setSelectedDraft] = useState<MovementDraftType | null>(null);

  const actionButtons: Array<{
    type: MovementDraftType;
    label: string;
    icon: typeof ArrowDownLeft;
    tone: LiquidGlassTone;
    cardHover: string;
    mobileSurface: string;
    labelColor: string;
  }> = [
    {
      type: 'ingreso',
      label: t.inicio.ingreso,
      icon: ArrowDownLeft,
      tone: 'emerald',
      cardHover: 'hover:border-[#009B70]/55 hover:bg-[#E5F5ED]/45',
      mobileSurface: 'bg-gradient-to-br from-[#F4FBF7] to-white border-[#009B70]/20',
      labelColor: 'text-[#006B52]',
    },
    {
      type: 'gasto',
      label: t.inicio.gasto,
      icon: ArrowUpRight,
      tone: 'red',
      cardHover: 'hover:border-[#DC4545]/50 hover:bg-red-50/50',
      mobileSurface: 'bg-gradient-to-br from-[#FFF6F6] to-white border-[#DC4545]/20',
      labelColor: 'text-[#B42323]',
    },
    {
      type: 'traspaso',
      label: t.inicio.traspaso,
      icon: ArrowLeftRight,
      tone: 'blue',
      cardHover: 'hover:border-[#2476D2]/50 hover:bg-blue-50/50',
      mobileSurface: 'bg-gradient-to-br from-[#F3F8FF] to-white border-[#2476D2]/20',
      labelColor: 'text-[#1B5EA8]',
    },
    {
      type: 'asiento',
      label: t.inicio.asientoManual,
      icon: FilePenLine,
      tone: 'violet',
      cardHover: 'hover:border-[#6462A6]/50 hover:bg-[#EEEDF7]/60',
      mobileSurface: 'bg-gradient-to-br from-[#EEEDF7] to-white border-[#6462A6]/22',
      labelColor: 'text-[#4E4C8A]',
    },
  ];

  const resultadoBs = summary?.resultadoBs ?? null;
  const resultadoUsd = summary?.resultadoUsd ?? null;
  const isResultadoNegativo = resultadoBs !== null && resultadoBs < -0.004;

  const operatingRows: Array<{
    key: string;
    label: string;
    bs: number | null | undefined;
    usd: number | null | undefined;
    accentBar: string;
    valueClass: string;
    usdClass: string;
    rowBg: string;
    emphasize?: boolean;
  }> = [
    {
      key: 'ingresos',
      label: t.inicio.ingresos,
      bs: summary?.ingresosBs,
      usd: summary?.ingresosUsd,
      accentBar: 'bg-[#009B70]',
      valueClass: 'text-[#006B52] font-semibold',
      usdClass: 'text-[#009B70] font-medium',
      rowBg: 'bg-white',
    },
    {
      key: 'gastos',
      label: t.inicio.gastos,
      bs: summary?.gastosBs,
      usd: summary?.gastosUsd,
      accentBar: 'bg-[#DC4545]',
      valueClass: 'text-[#C43030] font-semibold',
      usdClass: 'text-[#DC4545] font-medium',
      rowBg: 'bg-white',
    },
    {
      key: 'resultado',
      label: t.inicio.resultado,
      bs: resultadoBs,
      usd: resultadoUsd,
      accentBar: isResultadoNegativo ? 'bg-[#DC4545]' : 'bg-[#009B70]',
      valueClass: isResultadoNegativo ? 'text-[#C43030] font-bold' : 'text-[#006B52] font-bold',
      usdClass: isResultadoNegativo ? 'text-[#DC4545] font-bold' : 'text-[#009B70] font-bold',
      rowBg: isResultadoNegativo ? 'bg-red-50/45' : 'bg-[#E5F5ED]/55',
      emphasize: true,
    },
  ];

  return (
    <div className="max-w-3xl space-y-3.5 sm:space-y-6">
      {error && <ErrorStateBox message={error} onRetry={onRetry} />}

      {/* 1. Registrar movimiento */}
      <section aria-labelledby="heading-registrar">
        <h2
          id="heading-registrar"
          className="text-[13px] sm:text-sm font-bold tracking-tight text-slate-900 mb-2 px-0.5"
        >
          {t.inicio.registrarMovimiento}
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5">
          {actionButtons.map((btn) => (
            <button
              key={btn.type}
              type="button"
              onClick={() => setSelectedDraft(btn.type)}
              className={`group flex flex-row items-center justify-start gap-2.5 rounded-[16px] sm:rounded-2xl border px-3 py-2.5 sm:px-3.5 sm:py-3 min-h-[54px] sm:min-h-[50px] shadow-[0_1px_2px_rgba(15,23,42,0.045),inset_0_1px_0_rgba(255,255,255,0.9)] active:scale-[0.98] transition-all cursor-pointer ${btn.mobileSurface} sm:bg-none sm:bg-white sm:border-slate-200/90 ${btn.cardHover}`}
            >
              <LiquidGlassIcon icon={btn.icon} tone={btn.tone} size="md" className="sm:h-7 sm:w-7 sm:rounded-[8.5px]" />
              <span
                className={`text-[13px] font-bold sm:font-semibold leading-tight text-left line-clamp-2 ${btn.labelColor} sm:text-slate-800`}
              >
                {btn.label}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* 2. Movimientos recurrentes pendientes (SOLO si existen pendientes) */}
      {pendingRecurrences.length > 0 && (
        <section aria-labelledby="heading-recurrentes">
          <div className="flex items-center justify-between gap-2 mb-2.5 px-0.5">
            <h2
              id="heading-recurrentes"
              className="text-[13px] sm:text-sm font-bold tracking-tight text-slate-900 flex items-center gap-2"
            >
              <span>{t.inicio.recurrentesPendientes}</span>
              <span className="inline-flex items-center justify-center min-w-[21px] h-[21px] px-1.5 rounded-full bg-[#E89B19] text-white text-[11px] font-bold tabular-nums">
                {pendingRecurrences.length}
              </span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('recurrentes')}
              className="inline-flex items-center gap-0.5 text-xs font-semibold text-[#6462A6] hover:text-[#4E4C8A] cursor-pointer shrink-0"
            >
              <span>{t.inicio.revisarPendientes}</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="rounded-[18px] sm:rounded-2xl ck-surface divide-y divide-slate-100 overflow-hidden">
            {pendingRecurrences.slice(0, 5).map((item, idx) => (
              <button
                key={item.id || `${item.nombre || 'rec'}-${idx}`}
                type="button"
                onClick={() => onNavigate('recurrentes')}
                className="w-full px-3.5 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#EEEDF7]/45 active:bg-[#EEEDF7]/75 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <LiquidGlassIcon icon={CalendarClock} tone="violet" size="md" />
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-slate-900 truncate">
                      {item.nombre || item.glosa1 || item.descripcion || t.inicio.pendienteConfirmar}
                    </p>
                    <p className="text-[11.5px] text-slate-500 mt-0.5">
                      {[
                        formatDateDisplay(item.fechaContable || item.fechaProgramada || item.fecha),
                        item.frecuencia,
                        String(item.estado || '').toUpperCase() === 'CONFIRMANDO'
                          ? t.recurrentes.estados.CONFIRMANDO
                          : t.inicio.pendienteConfirmar,
                      ]
                        .filter((v) => v && v !== '—')
                        .join(' · ')}
                    </p>
                  </div>
                </div>
                <div className="text-right text-xs sm:text-[13px] font-bold tabular-nums text-slate-900 whitespace-nowrap shrink-0">
                  {item.monto !== null && item.monto !== undefined
                    ? `${formatAmount(item.monto, lang)} ${item.moneda || ''}`.trim()
                    : t.common.noData}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* 3. Resumen de la gestión */}
      <section aria-labelledby="heading-resumen" className="space-y-2.5 sm:space-y-3">
        <h2
          id="heading-resumen"
          className="text-[13px] sm:text-sm font-bold tracking-tight text-slate-900 px-0.5"
        >
          {t.inicio.resumenGestion}
        </h2>

        {/* Compact Operating Summary Table (Ingresos, Gastos, Resultado) */}
        <div className="rounded-[18px] sm:rounded-2xl ck-surface overflow-hidden">
          <table className="w-full border-collapse text-[13.5px] sm:text-[13px]">
            <thead>
              <tr className="border-b border-slate-200/90 bg-[#EFF4F2] text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                <th className="py-2 sm:py-2.5 px-3 sm:px-3.5 text-left font-semibold">{t.resultados.cuenta}</th>
                <th className="py-2 sm:py-2.5 px-2.5 sm:px-3 text-right font-semibold w-[108px] sm:w-36">Bs</th>
                <th className="py-2 sm:py-2.5 px-3 sm:px-3.5 text-right font-semibold w-[100px] sm:w-36">USD</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading
                ? operatingRows.map((row) => (
                    <tr key={row.key}>
                      <td className="py-2.5 sm:py-3 px-3 sm:px-3.5 font-medium text-slate-700">{row.label}</td>
                      <td className="py-2.5 sm:py-3 px-2.5 sm:px-3 text-right">
                        <span className="inline-block h-3.5 w-20 rounded bg-slate-100 animate-pulse" />
                      </td>
                      <td className="py-2.5 sm:py-3 px-3 sm:px-3.5 text-right">
                        <span className="inline-block h-3.5 w-16 rounded bg-slate-100 animate-pulse" />
                      </td>
                    </tr>
                  ))
                : operatingRows.map((row) => (
                    <tr key={row.key} className={row.rowBg}>
                      <td className="py-2.5 sm:py-3 px-3 sm:px-3.5">
                        <div className="flex items-center gap-2">
                          <span className={`h-2.5 w-1 rounded-full shrink-0 ${row.accentBar}`} />
                          <span
                            className={
                              row.emphasize
                                ? 'font-bold text-slate-900'
                                : 'font-semibold text-slate-700'
                            }
                          >
                            {row.label}
                          </span>
                        </div>
                      </td>
                      <td className={`py-2.5 sm:py-3 px-2.5 sm:px-3 text-right tabular-nums whitespace-nowrap ${row.valueClass}`}>
                        {formatAmount(row.bs, lang)}
                      </td>
                      <td className={`py-2.5 sm:py-3 px-3 sm:px-3.5 text-right tabular-nums whitespace-nowrap ${row.usdClass}`}>
                        {formatAmount(row.usd, lang)}
                      </td>
                    </tr>
                  ))}
            </tbody>
          </table>
          {!loading && !summary && (
            <div className="border-t border-slate-100 px-3.5 py-2 text-[11.5px] text-slate-500">
              {t.inicio.sinDatosResumen}
            </div>
          )}
        </div>

        {/* Compact Differentiated Card for Patrimonio Neto */}
        <div className="rounded-[18px] sm:rounded-2xl border border-[#009B70]/25 bg-gradient-to-br from-[#E5F5ED]/85 via-white to-white px-3.5 py-3 sm:p-4 shadow-[0_2px_10px_-4px_rgba(0,107,82,0.14),inset_0_1px_0_rgba(255,255,255,0.95)]">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <LiquidGlassIcon icon={Landmark} tone="greenDark" size="lg" />
              <div className="min-w-0">
                <p className="text-[10.5px] sm:text-[11px] font-bold uppercase tracking-wider text-[#006B52]/80 leading-tight">
                  {t.inicio.patrimonioNeto}
                </p>
                <p className="text-[17px] sm:text-[22px] font-bold tracking-tight tabular-nums text-slate-950 leading-tight mt-0.5 whitespace-nowrap">
                  {loading ? (
                    <span className="inline-block h-5 w-28 rounded bg-slate-200/70 animate-pulse" />
                  ) : (
                    <>
                      {formatAmount(summary?.patrimonioNetoBs, lang)}{' '}
                      <span className="text-xs sm:text-sm font-semibold text-slate-500">Bs</span>
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="text-right shrink-0">
              <span className="block text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-slate-500 leading-tight">
                USD
              </span>
              <span className="text-[14.5px] sm:text-lg font-bold tabular-nums text-[#006B52] whitespace-nowrap leading-tight mt-0.5 block">
                {loading ? (
                  <span className="inline-block h-5 w-20 rounded bg-slate-200/70 animate-pulse" />
                ) : (
                  formatAmount(summary?.patrimonioNetoUsd, lang)
                )}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Complete accounting entry modal (Ingreso, Gasto, Traspaso, Asiento manual) */}
      {selectedDraft && (
        <MovementFormModal
          mode={selectedDraft}
          accounts={accounts}
          defaultTc={defaultTc}
          onClose={() => setSelectedDraft(null)}
          onSaved={() => setSelectedDraft(null)}
        />
      )}
    </div>
  );
};
