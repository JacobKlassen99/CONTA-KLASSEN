import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  X,
} from 'lucide-react';
import { SegmentedControl, StickyTableContainer } from './ui/AppleUI';
import { useI18n } from '../i18n/I18nContext';
import { normalizeTcApplyResult } from '../local/normalizers';
import {
  confirmedMutations,
  fetchBcbQuote,
  fetchTcStatus,
  simulateTcImpact,
} from '../local/syncEngine';
import type {
  BcbQuoteInfo,
  ExchangeRateInfo,
  TcApplyResult,
  TcMode,
  TcSimulationResult,
} from '../types/accounting';
import {
  createRequestId,
  formatAmount,
  formatDateDDMMYYYY,
  formatRate,
  todayIsoDate,
  toNullableNumber,
} from '../utils/format';

interface TcUpdateModalProps {
  tc: ExchangeRateInfo | null;
  tcMode: TcMode;
  onClose: () => void;
  onApplied?: () => void;
}

type QuoteSourceTab = 'bcb' | 'custom';

export const TcUpdateModal: React.FC<TcUpdateModalProps> = ({
  tc,
  tcMode,
  onClose,
  onApplied,
}) => {
  const { t, lang } = useI18n();
  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;

  const [sourceTab, setSourceTab] = useState<QuoteSourceTab>('bcb');
  const [appliedInfo, setAppliedInfo] = useState<ExchangeRateInfo | null>(tc);
  const [activeMode, setActiveMode] = useState<TcMode>(tcMode);

  // BCB consultation + simulation state
  const [bcbLoading, setBcbLoading] = useState<boolean>(false);
  const [bcbQuote, setBcbQuote] = useState<BcbQuoteInfo | null>(null);
  const [bcbError, setBcbError] = useState<string | null>(null);
  const [bcbSim, setBcbSim] = useState<TcSimulationResult | null>(null);
  const [bcbRequestId, setBcbRequestId] = useState<string>(() => createRequestId('bcb'));

  // Custom TC state
  const [customTcInput, setCustomTcInput] = useState<string>(() =>
    tc?.valor !== null && tc?.valor !== undefined ? String(tc.valor) : ''
  );
  const [customFecha, setCustomFecha] = useState<string>(() => todayIsoDate());
  const [customSimLoading, setCustomSimLoading] = useState<boolean>(false);
  const [customSim, setCustomSim] = useState<TcSimulationResult | null>(null);
  const [customRequestId, setCustomRequestId] = useState<string>(() => createRequestId('tc'));

  // Shared execution / feedback state
  const [showDetails, setShowDetails] = useState<boolean>(false);
  const [applying, setApplying] = useState<boolean>(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [applyResult, setApplyResult] = useState<TcApplyResult | null>(null);
  const applyingRef = useRef(false);

  // Sync props into local display if parent updates
  useEffect(() => {
    setAppliedInfo(tc);
  }, [tc]);

  useEffect(() => {
    setActiveMode(tcMode);
  }, [tcMode]);

  // Escape key close (disabled while applying)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !applyingRef.current) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const loadBcbAndSimulate = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setBcbError(t.tc.offlineNotice);
      return;
    }

    setBcbLoading(true);
    setBcbError(null);
    setError(null);
    setNotice(null);

    // Read-only refresh of currently applied TC and modality
    let baseTc = tc?.valor ?? null;
    let baseFecha = tc?.fecha ?? '';
    const statusRes = await fetchTcStatus().catch(() => null);
    if (statusRes?.ok && statusRes.data) {
      setAppliedInfo(statusRes.data);
      if (statusRes.data.modo) {
        setActiveMode(statusRes.data.modo);
      }
      if (statusRes.data.valor !== null && statusRes.data.valor > 0) {
        baseTc = statusRes.data.valor;
      }
      if (statusRes.data.fecha) {
        baseFecha = statusRes.data.fecha;
      }
    }

    const quoteRes = await fetchBcbQuote();
    if (!quoteRes.ok || !quoteRes.data || quoteRes.data.tc === null || quoteRes.data.tc <= 0) {
      setBcbQuote(null);
      setBcbSim(null);
      setBcbLoading(false);
      setBcbError(t.tc.bcbNoDisponible);
      return;
    }

    const quote = quoteRes.data;
    const quoteTc = quote.tc as number;
    const simFecha = quote.fecha || todayIsoDate();
    setBcbQuote(quote);
    setCustomTcInput((prev) => (prev ? prev : String(quoteTc)));

    const simRes = await simulateTcImpact({
      tc: quoteTc,
      fecha: simFecha,
      tcActual: baseTc,
      fechaActual: baseFecha,
    });

    setBcbLoading(false);
    if (!simRes.ok || !simRes.data) {
      setBcbSim(null);
      setBcbError(simRes.error || t.tc.bcbNoDisponible);
      return;
    }

    setBcbSim(simRes.data);
    setBcbRequestId(createRequestId('bcb'));
  }, [tc?.valor, tc?.fecha, t.tc.offlineNotice, t.tc.bcbNoDisponible]);

  useEffect(() => {
    if (isOnline) {
      void loadBcbAndSimulate();
    }
  }, [isOnline, loadBcbAndSimulate]);

  const handleSimulateCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError(t.tc.offlineNotice);
      return;
    }

    const parsedTc = toNullableNumber(customTcInput);
    if (parsedTc === null || parsedTc <= 0) {
      setError(t.tc.errTcInvalido);
      return;
    }
    if (!customFecha) {
      setError(t.tc.errFechaInvalida);
      return;
    }

    setCustomSimLoading(true);
    const simRes = await simulateTcImpact({
      tc: parsedTc,
      fecha: customFecha,
      tcActual: appliedInfo?.valor ?? tc?.valor ?? null,
      fechaActual: appliedInfo?.fecha ?? tc?.fecha ?? '',
    });
    setCustomSimLoading(false);

    if (!simRes.ok || !simRes.data) {
      setCustomSim(null);
      setError(simRes.error || t.common.errorTitle);
      return;
    }

    setCustomSim(simRes.data);
    setCustomRequestId(createRequestId('tc'));
  };

  const activeSim = sourceTab === 'bcb' ? bcbSim : customSim;
  const simHasDelta = Boolean(
    activeSim &&
      (Math.abs(activeSim.variacion) >= 0.00005 ||
        activeSim.diferenciasPendientes ||
        activeSim.cuentasAfectadas > 0 ||
        Math.abs(activeSim.gananciaBs) >= 0.005 ||
        Math.abs(activeSim.perdidaBs) >= 0.005)
  );
  const simSameRateWithPendingDiff = Boolean(
    activeSim &&
      Math.abs(activeSim.variacion) < 0.00005 &&
      (activeSim.diferenciasPendientes ||
        activeSim.cuentasAfectadas > 0 ||
        Math.abs(activeSim.gananciaBs) >= 0.005 ||
        Math.abs(activeSim.perdidaBs) >= 0.005)
  );
  const simNoPendingChanges = Boolean(activeSim && !simHasDelta);

  const canApply =
    Boolean(isOnline) &&
    !applying &&
    !applyResult &&
    Boolean(activeSim) &&
    simHasDelta &&
    (sourceTab === 'bcb' ? Boolean(bcbQuote?.tc) && !bcbLoading : !customSimLoading);

  const handleConfirmApply = async () => {
    if (applyingRef.current || !canApply || !activeSim) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError(t.tc.offlineNotice);
      return;
    }

    setError(null);
    setNotice(null);
    applyingRef.current = true;
    setApplying(true);

    try {
      if (sourceTab === 'bcb') {
        if (!bcbQuote || bcbQuote.tc === null || bcbQuote.tc <= 0) {
          setError(t.tc.bcbNoDisponible);
          return;
        }

        // Re-verify live BCB quote immediately before applying so stale rates are never posted
        const freshRes = await fetchBcbQuote();
        if (!freshRes.ok || !freshRes.data || freshRes.data.tc === null || freshRes.data.tc <= 0) {
          setError(t.tc.bcbNoDisponible);
          return;
        }

        const freshQuote = freshRes.data;
        const freshTc = freshQuote.tc as number;
        const currentQuoteTc = bcbQuote.tc as number;
        const freshFecha = freshQuote.fecha || todayIsoDate();
        const simulatedFecha = bcbQuote.fecha || todayIsoDate();
        const quoteChanged =
          Math.abs(freshTc - currentQuoteTc) > 1e-6 || freshFecha !== simulatedFecha;

        if (quoteChanged) {
          setBcbQuote(freshQuote);
          const reSim = await simulateTcImpact({
            tc: freshTc,
            fecha: freshFecha,
            tcActual: appliedInfo?.valor ?? tc?.valor ?? null,
            fechaActual: appliedInfo?.fecha ?? tc?.fecha ?? '',
          });
          setBcbSim(reSim.ok && reSim.data ? reSim.data : null);
          setBcbRequestId(createRequestId('bcb'));
          setNotice(t.tc.bcbCambioReSimulado);
          return;
        }

        const applyRes = await confirmedMutations.bcbApply({
          tc: currentQuoteTc,
          fecha: simulatedFecha,
          requestId: bcbRequestId,
        });

        if (!applyRes.ok) {
          setError(applyRes.error || t.common.errorTitle);
          return;
        }

        const parsed = normalizeTcApplyResult(applyRes.data);
        setApplyResult(parsed);
        setAppliedInfo((prev) => ({
          ...(prev || {}),
          valor: parsed.tc ?? bcbQuote.tc,
          fecha: parsed.fecha || simulatedFecha,
          modo: parsed.modo ?? activeMode,
        }));
        onApplied?.();
      } else {
        const parsedTc = toNullableNumber(customTcInput);
        if (parsedTc === null || parsedTc <= 0 || !customFecha) {
          setError(t.tc.errTcInvalido);
          return;
        }

        const applyRes = await confirmedMutations.tcApply({
          tc: parsedTc,
          fecha: customFecha,
          requestId: customRequestId,
        });

        if (!applyRes.ok) {
          setError(applyRes.error || t.common.errorTitle);
          return;
        }

        const parsed = normalizeTcApplyResult(applyRes.data);
        setApplyResult(parsed);
        setAppliedInfo((prev) => ({
          ...(prev || {}),
          valor: parsed.tc ?? parsedTc,
          fecha: parsed.fecha || customFecha,
          modo: parsed.modo ?? activeMode,
        }));
        onApplied?.();
      }
    } finally {
      applyingRef.current = false;
      setApplying(false);
    }
  };

  const displayAppliedTc =
    appliedInfo?.valor !== null && appliedInfo?.valor !== undefined
      ? formatRate(appliedInfo.valor, lang)
      : t.common.noData;
  const displayAppliedFecha = appliedInfo?.fecha
    ? formatDateDDMMYYYY(appliedInfo.fecha)
    : t.common.noData;

  const targetTcDisplay =
    sourceTab === 'bcb'
      ? bcbQuote?.tc !== null && bcbQuote?.tc !== undefined
        ? formatRate(bcbQuote.tc, lang)
        : t.common.noData
      : activeSim?.tcNuevo !== null && activeSim?.tcNuevo !== undefined
        ? formatRate(activeSim.tcNuevo, lang)
        : t.common.noData;

  const targetFechaDisplay =
    sourceTab === 'bcb'
      ? bcbQuote?.fecha
        ? formatDateDDMMYYYY(bcbQuote.fecha)
        : t.common.noData
      : activeSim?.fechaNueva
        ? formatDateDDMMYYYY(activeSim.fechaNueva)
        : customFecha
          ? formatDateDDMMYYYY(customFecha)
          : t.common.noData;

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-[1px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tc-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !applying) onClose();
      }}
    >
      <div className="w-full sm:max-w-xl max-h-[92dvh] bg-white rounded-t-[20px] sm:rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden pb-safe">
        <div className="sm:hidden flex justify-center pt-2 pb-0.5 shrink-0">
          <span className="h-1 w-9 rounded-full bg-slate-300/80" />
        </div>
        {/* Sticky Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/80 flex items-start justify-between gap-3 shrink-0 bg-white">
          <div className="min-w-0">
            <h2 id="tc-modal-title" className="text-sm sm:text-base font-bold tracking-tight text-slate-900">
              {t.tc.modalTitle}
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {activeMode === 'AUTOMATICO' ? t.tc.modoAutomatico : t.tc.modoManual} · {t.tc.modalSubtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={applying}
            aria-label={t.tc.cerrar}
            className="h-8 w-8 rounded-full bg-slate-100/80 flex items-center justify-center text-slate-500 hover:bg-slate-200/80 hover:text-slate-800 transition-colors cursor-pointer disabled:opacity-40 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
          {!isOnline && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900">
              {t.tc.offlineNotice}
            </div>
          )}

          {/* Current Applied TC Summary */}
          <div className="grid grid-cols-2 rounded-xl border border-slate-200 bg-slate-50/60 divide-x divide-slate-200">
            <div className="px-3.5 py-2.5">
              <span className="block text-[11px] font-medium text-slate-500">
                {t.tc.tcAplicadoActual}
              </span>
              <span className="mt-0.5 block font-mono text-sm font-bold tabular-nums text-slate-900">
                {displayAppliedTc}
              </span>
            </div>
            <div className="px-3.5 py-2.5">
              <span className="block text-[11px] font-medium text-slate-500">
                {t.tc.fechaTcAplicado}
              </span>
              <span className="mt-0.5 block font-mono text-sm font-semibold tabular-nums text-slate-800">
                {displayAppliedFecha}
              </span>
            </div>
          </div>

          {applyResult ? (
            /* Confirmation Success State */
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-semibold text-emerald-950">
                    {t.tc.aplicadoOk}
                  </p>
                  {applyResult.mensaje && (
                    <p className="text-xs text-emerald-800 mt-0.5">{applyResult.mensaje}</p>
                  )}
                </div>
              </div>

              <dl className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-emerald-200/80">
                <div>
                  <dt className="text-emerald-700/80">{t.tc.tcAplicadoActual}</dt>
                  <dd className="font-mono font-semibold tabular-nums text-emerald-950">
                    {displayAppliedTc}
                  </dd>
                </div>
                <div>
                  <dt className="text-emerald-700/80">{t.tc.fechaAplicacion}</dt>
                  <dd className="font-mono font-semibold tabular-nums text-emerald-950">
                    {displayAppliedFecha}
                  </dd>
                </div>
                {(applyResult.asientoId ||
                  (applyResult.asientos && applyResult.asientos.length > 0)) && (
                  <div className="col-span-2">
                    <dt className="text-emerald-700/80">{t.tc.asientoGenerado}</dt>
                    <dd className="font-mono font-medium text-emerald-950">
                      {applyResult.asientoId || applyResult.asientos?.join(', ')}
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          ) : (
            <>
              {/* Source Segmented Selector: Cotización BCB | TC personalizado */}
              <SegmentedControl<QuoteSourceTab>
                value={sourceTab}
                disabled={applying}
                onChange={(next) => {
                  setSourceTab(next);
                  setError(null);
                  setNotice(null);
                  setShowDetails(false);
                  if (next === 'custom' && !customTcInput && bcbQuote?.tc) {
                    setCustomTcInput(String(bcbQuote.tc));
                  }
                }}
                options={[
                  { value: 'bcb', label: t.tc.fuenteBcb },
                  { value: 'custom', label: t.tc.fuentePersonalizado },
                ]}
              />

              {sourceTab === 'bcb' ? (
                <div className="space-y-3">
                  {bcbLoading ? (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/50 px-4 py-6 flex items-center justify-center gap-2.5 text-xs text-slate-600">
                      <RefreshCw className="h-4 w-4 animate-spin text-emerald-600 shrink-0" />
                      <span>{t.tc.consultandoBcb}</span>
                    </div>
                  ) : bcbError ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-2.5">
                      <div className="flex items-start gap-2 text-xs text-amber-900">
                        <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                        <span>{bcbError}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={!isOnline || bcbLoading}
                          onClick={() => void loadBcbAndSimulate()}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-50 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          <span>{t.tc.reintentarBcb}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSourceTab('custom')}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                        >
                          <span>{t.tc.fuentePersonalizado}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    bcbQuote && (
                      <div className="grid grid-cols-3 rounded-xl border border-emerald-200/80 bg-emerald-50/40 divide-x divide-emerald-200/70">
                        <div className="px-3 py-2.5">
                          <span className="block text-[11px] font-medium text-emerald-800/80">
                            {t.tc.cotizacionBcb}
                          </span>
                          <span className="mt-0.5 block font-mono text-sm font-bold tabular-nums text-emerald-950">
                            {targetTcDisplay}
                          </span>
                        </div>
                        <div className="px-3 py-2.5">
                          <span className="block text-[11px] font-medium text-emerald-800/80">
                            {t.tc.fechaCotizacionBcb}
                          </span>
                          <span className="mt-0.5 block font-mono text-xs sm:text-sm font-semibold tabular-nums text-emerald-950">
                            {targetFechaDisplay}
                          </span>
                        </div>
                        <div className="px-3 py-2.5">
                          <span className="block text-[11px] font-medium text-emerald-800/80">
                            {t.tc.variacion}
                          </span>
                          <span
                            className={`mt-0.5 block font-mono text-xs sm:text-sm font-semibold tabular-nums ${
                              (bcbSim?.variacion ?? 0) > 0
                                ? 'text-emerald-700'
                                : (bcbSim?.variacion ?? 0) < 0
                                  ? 'text-red-700'
                                  : 'text-slate-700'
                            }`}
                          >
                            {bcbSim
                              ? `${bcbSim.variacion > 0 ? '+' : ''}${formatRate(bcbSim.variacion, lang)}`
                              : t.common.noData}
                          </span>
                        </div>
                      </div>
                    )
                  )}
                </div>
              ) : (
                /* Custom TC form */
                <form
                  onSubmit={(e) => void handleSimulateCustom(e)}
                  className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
                >
                  <div>
                    <label
                      htmlFor="tc-custom-value"
                      className="block text-[11px] font-semibold text-slate-600 mb-1"
                    >
                      {t.tc.nuevoTcLabel}
                    </label>
                    <input
                      id="tc-custom-value"
                      type="number"
                      step="0.0001"
                      min="0.0001"
                      disabled={applying}
                      value={customTcInput}
                      onChange={(e) => {
                        setCustomTcInput(e.target.value);
                        setCustomSim(null);
                      }}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="tc-custom-date"
                      className="block text-[11px] font-semibold text-slate-600 mb-1"
                    >
                      {t.tc.fechaAplicacion}
                    </label>
                    <input
                      id="tc-custom-date"
                      type="date"
                      disabled={applying}
                      value={customFecha}
                      onChange={(e) => {
                        setCustomFecha(e.target.value);
                        setCustomSim(null);
                      }}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!isOnline || customSimLoading || applying}
                    className="rounded-lg border border-emerald-600 bg-white px-3 py-1.5 min-h-[34px] text-xs font-semibold text-emerald-700 hover:bg-emerald-50 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-45"
                  >
                    {customSimLoading ? t.tc.simulando : t.tc.simular}
                  </button>
                </form>
              )}

              {notice && (
                <div
                  role="status"
                  className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2"
                >
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>{notice}</span>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
                >
                  {error}
                </div>
              )}

              {/* Simulation Summary Card */}
              {activeSim && (
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800">
                      {t.tc.simulacionTitulo}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-slate-500">
                      {targetTcDisplay} · {targetFechaDisplay}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
                    <div className="px-3 py-2.5">
                      <span className="block text-[11px] text-slate-500">
                        {t.tc.gananciaCambiaria}
                      </span>
                      <span className="mt-0.5 block font-mono text-xs sm:text-sm font-semibold tabular-nums text-emerald-700">
                        {formatAmount(activeSim.gananciaBs, lang)} Bs
                      </span>
                    </div>
                    <div className="px-3 py-2.5">
                      <span className="block text-[11px] text-slate-500">
                        {t.tc.perdidaCambiaria}
                      </span>
                      <span className="mt-0.5 block font-mono text-xs sm:text-sm font-semibold tabular-nums text-red-700">
                        {formatAmount(activeSim.perdidaBs, lang)} Bs
                      </span>
                    </div>
                    <div className="px-3 py-2.5">
                      <span className="block text-[11px] text-slate-500">
                        {t.tc.resultadoNeto}
                      </span>
                      <span
                        className={`mt-0.5 block font-mono text-xs sm:text-sm font-bold tabular-nums ${
                          activeSim.resultadoNetoBs > 0
                            ? 'text-emerald-700'
                            : activeSim.resultadoNetoBs < 0
                              ? 'text-red-700'
                              : 'text-slate-900'
                        }`}
                      >
                        {formatAmount(activeSim.resultadoNetoBs, lang)} Bs
                      </span>
                    </div>
                    <div className="px-3 py-2.5">
                      <span className="block text-[11px] text-slate-500">
                        {t.tc.cuentasAfectadas}
                      </span>
                      <span className="mt-0.5 block font-mono text-xs sm:text-sm font-bold tabular-nums text-slate-900">
                        {activeSim.cuentasAfectadas}
                      </span>
                    </div>
                  </div>

                  {simSameRateWithPendingDiff && (
                    <div className="px-3.5 py-2 border-t border-slate-100 bg-emerald-50/50 text-[11px] text-emerald-900">
                      {t.tc.mismoTcConDiferencias}
                    </div>
                  )}

                  {simNoPendingChanges && (
                    <div className="px-3.5 py-2 border-t border-slate-100 bg-slate-50 text-[11px] text-slate-600">
                      {t.tc.sinCambiosPendientes}
                    </div>
                  )}

                  {(activeSim.detalles?.length ?? 0) > 0 && (
                    <div className="border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => setShowDetails((v) => !v)}
                        className="w-full px-3.5 py-2 flex items-center justify-between text-[11px] font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                      >
                        <span>
                          {t.tc.detalleCuentas} ({activeSim.detalles?.length ?? 0})
                        </span>
                        {showDetails ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>

                      {showDetails && (
                        <StickyTableContainer className="border-t border-slate-100" maxHeightClass="max-h-52">
                          <table className="w-full border-collapse text-[11px]">
                            <thead>
                              <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                                <th className="py-1.5 px-2.5 text-left font-semibold">
                                  {t.diario.cuenta}
                                </th>
                                <th className="py-1.5 px-2.5 text-right font-semibold whitespace-nowrap">
                                  USD
                                </th>
                                <th className="py-1.5 px-2.5 text-right font-semibold whitespace-nowrap">
                                  {t.resultados.montoBs}
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {(activeSim.detalles || []).map((d, idx) => (
                                <tr key={d.cuentaId || d.codigo || `d-${idx}`}>
                                  <td className="py-1.5 px-2.5 text-slate-800 truncate max-w-[200px]">
                                    {d.nombre || d.codigo || d.cuentaId || t.common.noData}
                                  </td>
                                  <td className="py-1.5 px-2.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                    {d.saldoUsd !== null && d.saldoUsd !== undefined
                                      ? formatAmount(d.saldoUsd, lang)
                                      : '—'}
                                  </td>
                                  <td
                                    className={`py-1.5 px-2.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                                      (d.diferenciaBs ?? 0) > 0
                                        ? 'text-emerald-700'
                                        : (d.diferenciaBs ?? 0) < 0
                                          ? 'text-red-700'
                                          : 'text-slate-700'
                                    }`}
                                  >
                                    {d.diferenciaBs !== null && d.diferenciaBs !== undefined
                                      ? `${d.diferenciaBs > 0 ? '+' : ''}${formatAmount(d.diferenciaBs, lang)}`
                                      : '—'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </StickyTableContainer>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-slate-200 bg-slate-50/70 flex items-center justify-end gap-2 shrink-0">
          {applyResult ? (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors cursor-pointer"
            >
              {t.tc.cerrar}
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={applying}
                onClick={onClose}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-45"
              >
                {t.tc.cancelar}
              </button>
              <button
                type="button"
                disabled={!canApply}
                onClick={() => void handleConfirmApply()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {applying && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
                <span>{applying ? t.tc.aplicando : t.tc.aplicarYContabilizar}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
