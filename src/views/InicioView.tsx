import React, { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CalendarClock,
  ChevronRight,
  FilePenLine,
} from 'lucide-react';
import { MovementFormModal } from '../components/MovementFormModal';
import { ErrorStateBox } from '../components/StateFeedback';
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
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { type: 'ingreso', label: t.inicio.ingreso, icon: ArrowDownLeft },
    { type: 'gasto', label: t.inicio.gasto, icon: ArrowUpRight },
    { type: 'traspaso', label: t.inicio.traspaso, icon: ArrowLeftRight },
    { type: 'asiento', label: t.inicio.asientoManual, icon: FilePenLine },
  ];

  const summaryRows: Array<{
    key: string;
    label: string;
    bs: number | null | undefined;
    usd: number | null | undefined;
    emphasize?: boolean;
  }> = [
    { key: 'ingresos', label: t.inicio.ingresos, bs: summary?.ingresosBs, usd: summary?.ingresosUsd },
    { key: 'gastos', label: t.inicio.gastos, bs: summary?.gastosBs, usd: summary?.gastosUsd },
    {
      key: 'resultado',
      label: t.inicio.resultado,
      bs: summary?.resultadoBs,
      usd: summary?.resultadoUsd,
      emphasize: true,
    },
    {
      key: 'patrimonio',
      label: t.inicio.patrimonioNeto,
      bs: summary?.patrimonioNetoBs,
      usd: summary?.patrimonioNetoUsd,
      emphasize: true,
    },
  ];

  return (
    <div className="max-w-3xl space-y-6">
      {error && <ErrorStateBox message={error} onRetry={onRetry} />}

      {/* 1. Registrar movimiento (4 botones compactos) */}
      <section aria-labelledby="heading-registrar">
        <h2 id="heading-registrar" className="text-sm font-semibold text-slate-900 mb-2.5">
          {t.inicio.registrarMovimiento}
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {actionButtons.map((btn) => {
            const Icon = btn.icon;
            return (
              <button
                key={btn.type}
                type="button"
                onClick={() => setSelectedDraft(btn.type)}
                className="flex items-center justify-center sm:justify-start gap-2 rounded-2xl border border-slate-200/85 bg-white px-3.5 py-2.5 min-h-[46px] text-xs sm:text-[13px] font-semibold text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:border-emerald-500/80 hover:bg-emerald-50/40 hover:text-emerald-800 active:scale-[0.99] transition-all cursor-pointer whitespace-nowrap"
              >
                <Icon className="h-4 w-4 text-emerald-600 shrink-0" />
                <span className="truncate">{btn.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Movimientos recurrentes pendientes (SOLO si existen pendientes) */}
      {pendingRecurrences.length > 0 && (
        <section aria-labelledby="heading-recurrentes">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <h2 id="heading-recurrentes" className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <span>{t.inicio.recurrentesPendientes}</span>
              <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-emerald-100 text-emerald-800 font-mono text-[11px] font-bold">
                {pendingRecurrences.length}
              </span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('recurrentes')}
              className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-800 cursor-pointer shrink-0"
            >
              <span>{t.inicio.revisarPendientes}</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] divide-y divide-slate-100 overflow-hidden">
            {pendingRecurrences.slice(0, 5).map((item, idx) => (
              <button
                key={item.id || `${item.nombre || 'rec'}-${idx}`}
                type="button"
                onClick={() => onNavigate('recurrentes')}
                className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <CalendarClock className="h-4 w-4 text-emerald-600 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs sm:text-[13px] font-medium text-slate-900 truncate">
                      {item.nombre || item.glosa1 || item.descripcion || t.inicio.pendienteConfirmar}
                    </p>
                    <p className="text-[11px] text-slate-500">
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
                <div className="text-right font-mono text-xs font-semibold tabular-nums text-slate-900 whitespace-nowrap shrink-0">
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
      <section aria-labelledby="heading-resumen">
        <h2 id="heading-resumen" className="text-sm font-semibold text-slate-900 mb-2.5">
          {t.inicio.resumenGestion}
        </h2>
        <div className="rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
          <div className="ck-table-scroll overflow-auto">
            <table className="w-full border-collapse text-xs sm:text-[13px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/90 text-[11px] font-semibold text-slate-500">
                <th className="py-2 px-3.5 text-left font-semibold">{t.resultados.cuenta}</th>
                <th className="py-2 px-3.5 text-right font-semibold w-32 sm:w-36">Bs</th>
                <th className="py-2 px-3.5 text-right font-semibold w-32 sm:w-36">USD</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                summaryRows.map((row) => (
                  <tr key={row.key}>
                    <td className="py-2.5 px-3.5 font-medium text-slate-700">{row.label}</td>
                    <td className="py-2.5 px-3.5 text-right">
                      <span className="inline-block h-3.5 w-20 rounded bg-slate-100 animate-pulse" />
                    </td>
                    <td className="py-2.5 px-3.5 text-right">
                      <span className="inline-block h-3.5 w-16 rounded bg-slate-100 animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : (
                summaryRows.map((row) => (
                  <tr
                    key={row.key}
                    className={row.emphasize ? 'bg-slate-50/40' : 'bg-white'}
                  >
                    <td
                      className={`py-2.5 px-3.5 ${
                        row.emphasize ? 'font-semibold text-slate-900' : 'font-medium text-slate-700'
                      }`}
                    >
                      {row.label}
                    </td>
                    <td
                      className={`py-2.5 px-3.5 text-right font-mono tabular-nums ${
                        row.emphasize ? 'font-semibold text-slate-900' : 'text-slate-700'
                      }`}
                    >
                      {formatAmount(row.bs, lang)}
                    </td>
                    <td
                      className={`py-2.5 px-3.5 text-right font-mono tabular-nums ${
                        row.emphasize ? 'font-semibold text-emerald-700' : 'text-slate-600'
                      }`}
                    >
                      {formatAmount(row.usd, lang)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          </div>
          {!loading && !summary && (
            <div className="border-t border-slate-100 px-3.5 py-2 text-[11px] text-slate-400">
              {t.inicio.sinDatosResumen}
            </div>
          )}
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
