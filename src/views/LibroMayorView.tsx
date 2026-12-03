import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { AsientoDetailModal } from '../components/AsientoDetailModal';
import { EmptyStateBox, ErrorStateBox } from '../components/StateFeedback';
import { useI18n } from '../i18n/I18nContext';
import { computeLibroMayorLocal, type ReportValidationState } from '../local/accountingEngine';
import { useLocalDataVersion } from '../local/store';
import { fetchAndCacheMayorAccount } from '../local/syncEngine';
import type { AccountItem, LedgerData, LedgerRow } from '../types/accounting';
import {
  formatAmount,
  formatDateDDMMYYYY,
  formatRate,
  getAccountDisplayName,
  isAllGestiones,
} from '../utils/format';

interface LibroMayorViewProps {
  selectedGestion: string;
  accounts: AccountItem[];
  selectedAccount: string;
  defaultTc: number | null;
  onSelectAccount: (code: string) => void;
}

export const LibroMayorView: React.FC<LibroMayorViewProps> = ({
  selectedGestion,
  accounts,
  selectedAccount,
  defaultTc,
  onSelectAccount,
}) => {
  const { t, lang } = useI18n();
  const localVersion = useLocalDataVersion();

  const [selectedAsientoId, setSelectedAsientoId] = useState<string | null>(null);
  const savedScrollRef = useRef<{ winY: number; tableLeft: number }>({ winY: 0, tableLeft: 0 });
  const tableScrollRef = useRef<HTMLDivElement>(null);

  const openAsientoModal = (row: LedgerRow) => {
    const id = row.asientoId || row.id;
    if (!id) return;
    savedScrollRef.current = {
      winY: window.scrollY,
      tableLeft: tableScrollRef.current?.scrollLeft ?? 0,
    };
    setSelectedAsientoId(String(id));
  };

  const closeAsientoModal = () => {
    setSelectedAsientoId(null);
    requestAnimationFrame(() => {
      window.scrollTo({ top: savedScrollRef.current.winY });
      if (tableScrollRef.current) {
        tableScrollRef.current.scrollLeft = savedScrollRef.current.tableLeft;
      }
    });
  };

  const [ledger, setLedger] = useState<LedgerData | null>(null);
  const [validation, setValidation] = useState<ReportValidationState>('verified');
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLocalLedger = useCallback(async () => {
    if (!selectedAccount) {
      setLedger(null);
      setError(null);
      return;
    }
    setError(null);
    const res = await computeLibroMayorLocal(selectedGestion || '', selectedAccount).catch(() => ({
      data: null,
      validation: 'pending_validation' as const,
      hasOfficialReference: false,
    }));
    setLedger(res.data);
    setValidation(res.validation);
  }, [selectedAccount, selectedGestion]);

  useEffect(() => {
    void loadLocalLedger();
  }, [loadLocalLedger, localVersion]);

  const handleVerifyWithServer = async () => {
    if (!selectedAccount) return;
    if (!navigator.onLine) {
      setError(t.pwa.offlineNotice);
      return;
    }
    setError(null);
    setVerifying(true);
    const serverGestion = isAllGestiones(selectedGestion) ? '' : selectedGestion || '';
    const res = await fetchAndCacheMayorAccount(serverGestion, selectedAccount);
    setVerifying(false);
    if (!res.ok) {
      setError(res.error || t.common.errorTitle);
      return;
    }
    await loadLocalLedger();
  };

  const rows = ledger?.movimientos || [];

  const summaryMetrics = [
    {
      label: t.mayor.saldoInicial,
      bs: ledger?.saldoInicialBs,
      usd: ledger?.saldoInicialUsd,
    },
    {
      label: t.mayor.saldoFinal,
      bs: ledger?.saldoFinalBs,
      usd: ledger?.saldoFinalUsd,
    },
    {
      label: t.mayor.saldoHistorico,
      bs: ledger?.saldoHistoricoBs,
      usd: null,
    },
    {
      label: t.mayor.diferenciaCambio,
      bs: ledger?.diferenciaCambioBs,
      usd: null,
    },
  ];

  const validationNote =
    selectedAccount && ledger
      ? validation === 'verified'
        ? t.reportes.validationVerified
        : validation === 'official_fallback'
          ? t.reportes.validationOfficial
          : t.reportes.validationPending
      : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div>
          <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
            {t.mayor.title}
          </h1>
          {validationNote && (
            <p className="text-[11px] text-slate-500 mt-0.5">{validationNote}</p>
          )}
        </div>

        <div className="no-print flex items-center gap-2">
          <label htmlFor="mayor-account-select" className="sr-only">
            {t.mayor.seleccionarCuenta}
          </label>
          <select
            id="mayor-account-select"
            value={selectedAccount}
            onChange={(e) => onSelectAccount(e.target.value)}
            className="w-full sm:w-72 rounded-lg border border-slate-200 bg-white px-3 py-1.5 min-h-[36px] text-xs font-medium text-slate-800 focus:border-emerald-600 focus:outline-none"
          >
            <option value="">{t.mayor.placeholderCuenta}</option>
            {accounts
              .filter((acc) => !acc.esGrupo && acc.permiteMovimientos !== false && acc.imputable !== false)
              .map((acc) => (
                <option key={acc.id || acc.codigo} value={acc.codigo}>
                  {acc.codigo} — {getAccountDisplayName(acc, lang)}
                </option>
              ))}
          </select>

          <button
            type="button"
            onClick={() => void handleVerifyWithServer()}
            disabled={verifying || !selectedAccount}
            aria-label={t.header.actualizar}
            title={t.iglesia.consultarServidor}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${verifying ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Compact 4-column balance metrics strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 rounded-xl border border-slate-200 bg-white divide-y lg:divide-y-0 lg:divide-x divide-slate-200 overflow-hidden">
        {summaryMetrics.map((m) => (
          <div key={m.label} className="px-3.5 py-2.5 flex flex-col justify-between">
            <span className="text-[11px] font-medium text-slate-500">{m.label}</span>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs sm:text-sm font-semibold tabular-nums text-slate-900">
                {m.bs !== null && m.bs !== undefined ? `${formatAmount(m.bs, lang)} Bs` : t.common.noData}
              </span>
              {m.usd !== null && m.usd !== undefined && (
                <span className="font-mono text-[11px] tabular-nums text-emerald-700">
                  {formatAmount(m.usd, lang)} USD
                </span>
              )}
            </div>
          </div>
        ))}
      </div>

      {error && <ErrorStateBox message={error} onRetry={() => void handleVerifyWithServer()} />}

      {!selectedAccount ? (
        <EmptyStateBox title={t.mayor.emptySelectTitle} description={t.mayor.emptySelectDesc} />
      ) : (
        <div className="space-y-2">
          {rows.length > 0 && (
            <p className="no-print text-[11px] text-slate-500">{t.asientoDetail.hintClickRow}</p>
          )}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div ref={tableScrollRef} className="overflow-x-auto ledger-scroll">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <th className="py-2 px-2.5 text-left border-r border-slate-200/70 whitespace-nowrap">{t.mayor.cols.fecha}</th>
                    <th className="py-2 px-2.5 text-left border-r border-slate-200/70 whitespace-nowrap">{t.mayor.cols.glosa1}</th>
                    <th className="py-2 px-2.5 text-left border-r border-slate-200/70 whitespace-nowrap">{t.mayor.cols.glosa2}</th>
                    <th className="py-2 px-2.5 text-right border-r border-slate-200/70 whitespace-nowrap">{t.mayor.cols.debeUsd}</th>
                    <th className="py-2 px-2.5 text-right border-r border-slate-200/70 whitespace-nowrap">{t.mayor.cols.haberUsd}</th>
                    <th className="py-2 px-2.5 text-right border-r border-slate-200/70 whitespace-nowrap">{t.mayor.cols.tc}</th>
                    <th className="py-2 px-2.5 text-right border-r border-slate-200/70 whitespace-nowrap">{t.mayor.cols.debeBs}</th>
                    <th className="py-2 px-2.5 text-right border-r border-slate-200/70 whitespace-nowrap">{t.mayor.cols.haberBs}</th>
                    <th className="py-2 px-2.5 text-right border-r border-slate-200/70 whitespace-nowrap">{t.mayor.cols.saldoUsd}</th>
                    <th className="py-2 px-2.5 text-right whitespace-nowrap">{t.mayor.cols.saldoHoyBs}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-10 px-4 text-center">
                        <p className="text-xs font-semibold text-slate-700">{t.mayor.emptyRowsTitle}</p>
                        <p className="mt-1 text-[11px] text-slate-500">{t.mayor.emptyRowsDesc}</p>
                      </td>
                    </tr>
                  ) : (
                    rows.map((row, idx) => (
                      <tr
                        key={row.id || `m-${idx}`}
                        onClick={() => openAsientoModal(row)}
                        className="hover:bg-emerald-50/40 transition-colors cursor-pointer"
                      >
                        <td className="py-1.5 px-2.5 font-mono text-slate-600 border-r border-slate-100 whitespace-nowrap">
                          {formatDateDDMMYYYY(row.fecha)}
                        </td>
                        <td className="py-1.5 px-2.5 text-slate-800 border-r border-slate-100 max-w-[220px] truncate">
                          {row.glosa1 || ''}
                        </td>
                        <td className="py-1.5 px-2.5 text-slate-500 border-r border-slate-100 max-w-[200px] truncate">
                          {row.glosa2 || ''}
                        </td>
                        <td className="py-1.5 px-2.5 text-right font-mono tabular-nums border-r border-slate-100 whitespace-nowrap">
                          {row.debeUsd !== null && row.debeUsd !== undefined ? formatAmount(row.debeUsd, lang) : ''}
                        </td>
                        <td className="py-1.5 px-2.5 text-right font-mono tabular-nums border-r border-slate-100 whitespace-nowrap">
                          {row.haberUsd !== null && row.haberUsd !== undefined ? formatAmount(row.haberUsd, lang) : ''}
                        </td>
                        <td className="py-1.5 px-2.5 text-right font-mono tabular-nums text-slate-500 border-r border-slate-100 whitespace-nowrap">
                          {formatRate(row.tc, lang)}
                        </td>
                        <td className="py-1.5 px-2.5 text-right font-mono tabular-nums border-r border-slate-100 whitespace-nowrap">
                          {row.debeBs !== null && row.debeBs !== undefined ? formatAmount(row.debeBs, lang) : ''}
                        </td>
                        <td className="py-1.5 px-2.5 text-right font-mono tabular-nums border-r border-slate-100 whitespace-nowrap">
                          {row.haberBs !== null && row.haberBs !== undefined ? formatAmount(row.haberBs, lang) : ''}
                        </td>
                        <td className="py-1.5 px-2.5 text-right font-mono font-medium tabular-nums text-emerald-800 border-r border-slate-100 whitespace-nowrap">
                          {row.saldoUsd !== null && row.saldoUsd !== undefined ? formatAmount(row.saldoUsd, lang) : ''}
                        </td>
                        <td className="py-1.5 px-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                          {row.saldoHoyBs !== null && row.saldoHoyBs !== undefined ? formatAmount(row.saldoHoyBs, lang) : ''}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {selectedAsientoId && (
        <AsientoDetailModal
          asientoId={selectedAsientoId}
          gestion={selectedGestion}
          accounts={accounts}
          defaultTc={defaultTc}
          onClose={closeAsientoModal}
        />
      )}
    </div>
  );
};
