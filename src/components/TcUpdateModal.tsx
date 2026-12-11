import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  RefreshCw,
} from 'lucide-react';
import {
  AdaptiveModal,
  LiquidGlassIcon,
  SegmentedControl,
  StickyTableContainer,
  SuccessConfirmationPanel,
} from './ui/AppleUI';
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
    <AdaptiveModal
      open
      onClose={onClose}
      disableClose={applying}
      maxWidthClass="sm:max-w-xl"
      title={t.tc.modalTitle}
      headerIcon={<LiquidGlassIcon icon={ArrowLeftRight} tone="teal" size="md" />}
      footer={
        applyResult ? undefined : (
          <>
            <button
              type="button"
              disabled={applying}
              onClick={onClose}
              className="hidden sm:inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 min-h-[38px] text-[13px] font-medium text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-45"
            >
              {t.tc.cancelar}
            </button>
            <button
              type="button"
              disabled={!canApply}
              onClick={() => void handleConfirmApply()}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-[14px] sm:rounded-xl bg-[#009B70] px-5 min-h-[46px] sm:min-h-[38px] text-[15px] sm:text-[13px] font-semibold text-white hover:bg-[#006B52] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {applying && <RefreshCw className="h-4 w-4 animate-spin" />}
              <span>{applying ? t.tc.aplicando : t.tc.aplicarYContabilizar}</span>
            </button>
          </>
        )
      }
    >
      <div className="space-y-4">
        {!isOnline && (
          <div className="rounded-[14px] border border-[#E89B19]/35 bg-[#E89B19]/10 px-3.5 py-2.5 text-[13px] text-amber-950">
            {t.tc.offlineNotice}
          </div>
        )}

        {applyResult ? (
          <SuccessConfirmationPanel
            title={t.tc.aplicadoOk}
            subtitle={applyResult.mensaje || undefined}
            meta={[
              { label: t.tc.tcAplicadoActual, value: `${displayAppliedTc} Bs/USD` },
              { label: t.tc.fechaAplicacion, value: displayAppliedFecha },
              ...(applyResult.asientoId || (applyResult.asientos && applyResult.asientos.length > 0)
                ? [
                    {
                      label: t.tc.asientoGenerado,
                      value: applyResult.asientoId || applyResult.asientos?.join(', ') || '',
                      mono: true,
                    },
                  ]
                : []),
            ]}
            actionLabel={t.tc.listo}
            onAction={onClose}
          />
        ) : (
          <>
            {/* Current Applied TC Summary */}
            <div className="grid grid-cols-2 rounded-[16px] border border-slate-200/85 bg-[#F7FAF8] divide-x divide-slate-200/80">
              <div className="px-3.5 py-3">
                <span className="block text-[11.5px] font-medium text-slate-500">
                  {t.tc.tcAplicadoShort}
                </span>
                <span className="mt-0.5 block text-[16px] font-bold tabular-nums text-slate-950">
                  {displayAppliedTc}
                </span>
              </div>
              <div className="px-3.5 py-3">
                <span className="block text-[11.5px] font-medium text-slate-500">
                  {t.tc.fechaTcAplicado}
                </span>
                <span className="mt-0.5 block text-[15px] font-semibold tabular-nums text-slate-800">
                  {displayAppliedFecha}
                </span>
              </div>
            </div>
            {/* Source Segmented Selector: Cotización BCB | TC personalizado */}
            <SegmentedControl<QuoteSourceTab>
              value={sourceTab}
              fullWidth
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
                  <div className="rounded-xl border border-slate-200/90 bg-[#F7FAF8] px-4 py-6 flex items-center justify-center gap-2.5 text-xs text-slate-600">
                    <RefreshCw className="h-4 w-4 animate-spin text-[#009B70] shrink-0" />
                    <span>{t.tc.consultandoBcb}</span>
                  </div>
                ) : bcbError ? (
                  <div className="rounded-xl border border-[#E89B19]/35 bg-[#E89B19]/10 p-3.5 space-y-2.5">
                    <div className="flex items-start gap-2 text-xs text-amber-950">
                      <AlertTriangle className="h-4 w-4 text-[#E89B19] shrink-0 mt-0.5" />
                      <span>{bcbError}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!isOnline || bcbLoading}
                        onClick={() => void loadBcbAndSimulate()}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#E89B19]/40 bg-white px-3 min-h-[36px] text-xs font-semibold text-amber-950 hover:bg-amber-50 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>{t.tc.reintentarBcb}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSourceTab('custom')}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 min-h-[36px] text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                      >
                        <span>{t.tc.fuentePersonalizado}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  bcbQuote && (
                    <div className="grid grid-cols-3 rounded-[16px] border border-[#009B70]/25 bg-[#E5F5ED]/65 divide-x divide-[#009B70]/20">
                      <div className="px-3 py-2.5">
                        <span className="block text-[11px] font-medium text-[#006B52]/85">
                          {t.tc.bcbVerificadoLabel}
                        </span>
                        <span className="mt-0.5 block text-[15px] font-bold tabular-nums text-[#006B52]">
                          {targetTcDisplay}
                        </span>
                      </div>
                      <div className="px-3 py-2.5">
                        <span className="block text-[11px] font-medium text-[#006B52]/85">
                          {t.tc.fechaCotizacionBcb}
                        </span>
                        <span className="mt-0.5 block text-xs sm:text-sm font-semibold tabular-nums text-slate-900">
                          {targetFechaDisplay}
                        </span>
                      </div>
                      <div className="px-3 py-2.5">
                        <span className="block text-[11px] font-medium text-[#006B52]/85">
                          {t.tc.variacion}
                        </span>
                        <span
                          className={`mt-0.5 block text-xs sm:text-sm font-semibold tabular-nums ${
                            (bcbSim?.variacion ?? 0) > 0
                              ? 'text-[#009B70]'
                              : (bcbSim?.variacion ?? 0) < 0
                                ? 'text-[#DC4545]'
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
                className="rounded-xl border border-slate-200/90 bg-[#F7FAF8] p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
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
                    className="w-full min-h-[40px] sm:min-h-[36px] rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold tabular-nums text-slate-900 focus:border-[#009B70] focus:ring-2 focus:ring-[#009B70]/15 focus:outline-none"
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
                    className="w-full min-h-[40px] sm:min-h-[36px] rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs tabular-nums text-slate-900 focus:border-[#009B70] focus:ring-2 focus:ring-[#009B70]/15 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!isOnline || customSimLoading || applying}
                  className="rounded-xl border border-[#009B70] bg-white px-3 min-h-[40px] sm:min-h-[36px] text-xs font-semibold text-[#006B52] hover:bg-[#E5F5ED]/60 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-45"
                >
                  {customSimLoading ? t.tc.simulando : t.tc.simular}
                </button>
              </form>
            )}

            {notice && (
              <div
                role="status"
                className="rounded-xl border border-[#E89B19]/35 bg-[#E89B19]/10 px-3.5 py-2.5 text-xs text-amber-950 flex items-start gap-2"
              >
                <AlertTriangle className="h-4 w-4 text-[#E89B19] shrink-0 mt-0.5" />
                <span>{notice}</span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-[#DC4545]/25 bg-[#DC4545]/8 px-3.5 py-2.5 text-xs font-medium text-[#B83232]"
              >
                {error}
              </div>
            )}

            {/* Simulation Summary Card */}
            {activeSim && (
              <div className="rounded-xl border border-slate-200/90 bg-white overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-slate-100 bg-[#EFF4F2] flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    {t.tc.simulacionTitulo}
                  </span>
                  <span className="text-[11px] font-medium tabular-nums text-slate-600">
                    {targetTcDisplay} · {targetFechaDisplay}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80">
                  <div className="px-3 py-2.5">
                    <span className="block text-[11px] text-slate-500">
                      {t.tc.gananciaCambiaria}
                    </span>
                    <span className="mt-0.5 block text-xs sm:text-sm font-semibold tabular-nums text-[#009B70]">
                      {formatAmount(activeSim.gananciaBs, lang)} Bs
                    </span>
                  </div>
                  <div className="px-3 py-2.5">
                    <span className="block text-[11px] text-slate-500">
                      {t.tc.perdidaCambiaria}
                    </span>
                    <span className="mt-0.5 block text-xs sm:text-sm font-semibold tabular-nums text-[#DC4545]">
                      {formatAmount(activeSim.perdidaBs, lang)} Bs
                    </span>
                  </div>
                  <div className="px-3 py-2.5">
                    <span className="block text-[11px] text-slate-500">
                      {t.tc.resultadoNeto}
                    </span>
                    <span
                      className={`mt-0.5 block text-xs sm:text-sm font-bold tabular-nums ${
                        activeSim.resultadoNetoBs > 0
                          ? 'text-[#009B70]'
                          : activeSim.resultadoNetoBs < 0
                            ? 'text-[#DC4545]'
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
                    <span className="mt-0.5 block text-xs sm:text-sm font-bold tabular-nums text-slate-900">
                      {activeSim.cuentasAfectadas}
                    </span>
                  </div>
                </div>

                {simSameRateWithPendingDiff && (
                  <div className="px-3.5 py-2 border-t border-slate-100 bg-[#E5F5ED]/60 text-[11px] text-[#006B52]">
                    {t.tc.mismoTcConDiferencias}
                  </div>
                )}

                {simNoPendingChanges && (
                  <div className="px-3.5 py-2 border-t border-slate-100 bg-[#F7FAF8] text-[11px] text-slate-600">
                    {t.tc.sinCambiosPendientes}
                  </div>
                )}

                {(activeSim.detalles?.length ?? 0) > 0 && (
                  <div className="border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setShowDetails((v) => !v)}
                      className="w-full px-3.5 min-h-[38px] flex items-center justify-between text-[11.5px] font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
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
                        <table className="w-full border-collapse text-[11.5px]">
                          <thead>
                            <tr className="bg-[#EFF4F2] text-slate-600 border-b border-slate-200/80">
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
                                <td className="py-1.5 px-2.5 text-slate-800 truncate max-w-[180px] sm:max-w-[220px]">
                                  {d.nombre || d.codigo || d.cuentaId || t.common.noData}
                                </td>
                                <td className="py-1.5 px-2.5 text-right tabular-nums text-slate-600 whitespace-nowrap">
                                  {d.saldoUsd !== null && d.saldoUsd !== undefined
                                    ? formatAmount(d.saldoUsd, lang)
                                    : '—'}
                                </td>
                                <td
                                  className={`py-1.5 px-2.5 text-right tabular-nums font-semibold whitespace-nowrap ${
                                    (d.diferenciaBs ?? 0) > 0
                                      ? 'text-[#009B70]'
                                      : (d.diferenciaBs ?? 0) < 0
                                        ? 'text-[#DC4545]'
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
    </AdaptiveModal>
  );
};
