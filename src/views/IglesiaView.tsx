import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Banknote, CheckCircle2, Info, RefreshCw, X } from 'lucide-react';
import { AccountCombobox } from '../components/AccountCombobox';
import { EmptyStateBox, ErrorStateBox } from '../components/StateFeedback';
import { useI18n } from '../i18n/I18nContext';
import {
  computeChurchModuleLocal,
  findIglesiaExpenseAccount,
  type ChurchViewData,
} from '../local/accountingEngine';
import { formatMonetaryInput, formatRateInput } from '../local/historicoHelpers';
import { normalizePreviewResponse } from '../local/normalizers';
import { readConfigLocal, readGestionesLocal, useLocalDataVersion } from '../local/store';
import {
  confirmedMutations,
  fetchServerIglesiaList,
  previewAsiento,
  refreshChurchModuleOfficial,
} from '../local/syncEngine';
import type {
  AccountItem,
  AsientoCreatePayload,
  ChurchObligationItem,
  ChurchRecordItem,
  CurrencyCode,
  GestionItem,
} from '../types/accounting';
import {
  createRequestId,
  formatAmount,
  formatDateDisplay,
  formatGestionLabel,
  getAccountDisplayName,
  isAllGestiones,
  todayIsoDate,
  toNullableNumber,
} from '../utils/format';

interface IglesiaViewProps {
  selectedGestion: string;
  activeGestion: string;
  accounts: AccountItem[];
  defaultTc: number | null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function getObligationKey(obl: ChurchObligationItem): string {
  return obl.gestionId || obl.id;
}

function formatObligationLabel(
  obl: ChurchObligationItem,
  fallbackText: string
): string {
  const baseName =
    (obl.nombre && obl.nombre.trim()) ||
    (obl.concepto && obl.concepto.trim()) ||
    (obl.periodo && obl.periodo.trim()) ||
    (obl.anio !== null && obl.anio !== undefined ? String(obl.anio) : '') ||
    formatGestionLabel(obl.gestion);

  if (!baseName) return fallbackText;
  if (
    obl.anio !== null &&
    obl.anio !== undefined &&
    !baseName.includes(String(obl.anio))
  ) {
    return `${obl.anio} · ${baseName}`;
  }
  return baseName;
}

function resolveObligationAmountForCurrency(
  obl: ChurchObligationItem,
  currency: CurrencyCode,
  tcNum: number | null,
  defaultTc: number | null
): number | null {
  const bsVal = obl.pendienteBs ?? obl.montoBs ?? null;
  if (currency === 'Bs') return bsVal;

  const activeTc =
    tcNum && tcNum > 0 ? tcNum : defaultTc && defaultTc > 0 ? defaultTc : null;
  if (activeTc && bsVal !== null) {
    return Math.abs(bsVal) < 0.005 ? 0 : round2(bsVal / activeTc);
  }
  return obl.pendienteUsd ?? obl.montoUsd ?? null;
}

type ChurchPaymentMode = 'current' | 'obligations';

interface SummaryRowSpec {
  key: string;
  label: string;
  hint?: string;
  bs: number | null | undefined;
  usd: number | null | undefined;
  bold?: boolean;
  muted?: boolean;
}

export const IglesiaView: React.FC<IglesiaViewProps> = ({
  selectedGestion,
  activeGestion,
  accounts,
  defaultTc,
}) => {
  const { t, lang } = useI18n();
  const localVersion = useLocalDataVersion();
  const [moduleData, setModuleData] = useState<ChurchViewData | null>(null);
  const [configData, setConfigData] = useState<Record<string, unknown> | null>(null);
  const [gestiones, setGestiones] = useState<GestionItem[]>([]);
  const [serverRecords, setServerRecords] = useState<ChurchRecordItem[] | null>(null);
  const [checkingServer, setCheckingServer] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  // Payment modal state
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payMode, setPayMode] = useState<ChurchPaymentMode>('obligations');
  const [selectedObligationId, setSelectedObligationId] = useState('');
  const [payFecha, setPayFecha] = useState(todayIsoDate());
  const [payTcText, setPayTcText] = useState(formatRateInput(defaultTc));
  const [payCuentaId, setPayCuentaId] = useState('');
  const [payMoneda, setPayMoneda] = useState<CurrencyCode>('Bs');
  const [payImporteText, setPayImporteText] = useState('');
  const [payGlosa, setPayGlosa] = useState('');
  const [payError, setPayError] = useState<string | null>(null);
  const [payPreviewWarnings, setPayPreviewWarnings] = useState<string[]>([]);
  const [payPreviewSignature, setPayPreviewSignature] = useState('');
  const [paying, setPaying] = useState(false);
  const payRequestIdRef = useRef<string>(createRequestId('iglpay'));

  useEffect(() => {
    let active = true;
    Promise.all([readConfigLocal(), readGestionesLocal()])
      .then(([cfg, ges]) => {
        if (!active) return;
        setConfigData(cfg);
        setGestiones(ges);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [localVersion]);

  useEffect(() => {
    if (!payModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !paying) {
        setPayModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [payModalOpen, paying]);

  const loadLocal = useCallback(async () => {
    try {
      const res = await computeChurchModuleLocal(
        selectedGestion || '',
        activeGestion || undefined,
        defaultTc
      );
      setModuleData(res);
    } catch {
      setModuleData(null);
    }
  }, [selectedGestion, activeGestion, defaultTc]);

  useEffect(() => {
    let active = true;
    setServerRecords(null);
    setServerError(null);
    computeChurchModuleLocal(selectedGestion || '', activeGestion || undefined, defaultTc)
      .then((res) => {
        if (active) setModuleData(res);
      })
      .catch(() => {
        if (active) setModuleData(null);
      });
    return () => {
      active = false;
    };
  }, [selectedGestion, activeGestion, defaultTc, localVersion]);

  // Background refresh of official iglesia.summary (single gestion) & global iglesia.obligations
  useEffect(() => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    let cancelled = false;
    const syncOfficialChurch = async () => {
      const targetGestion = isAllGestiones(selectedGestion) ? activeGestion : selectedGestion;
      await refreshChurchModuleOfficial(targetGestion || undefined).catch(() => {});
      if (!cancelled) {
        await loadLocal();
      }
    };
    void syncOfficialChurch();
    return () => {
      cancelled = true;
    };
  }, [selectedGestion, activeGestion, loadLocal]);

  const handleVerifyServer = async () => {
    if (!navigator.onLine) {
      setServerError(t.pwa.offlineNotice);
      return;
    }
    setServerError(null);
    setCheckingServer(true);
    const allMode = isAllGestiones(selectedGestion);
    const targetGestion = allMode ? activeGestion : selectedGestion;
    const [listRes] = await Promise.all([
      fetchServerIglesiaList(allMode ? undefined : selectedGestion || undefined),
      refreshChurchModuleOfficial(targetGestion || undefined),
    ]);
    setCheckingServer(false);
    if (!listRes.ok) {
      setServerError(listRes.error || t.common.errorTitle);
      return;
    }
    if (listRes.data) {
      setServerRecords(listRes.data);
    }
    await loadLocal();
  };

  const summary = moduleData?.summary ?? null;
  const obligations = moduleData?.obligations ?? [];
  const records = serverRecords ?? moduleData?.records ?? [];
  const isHistoricalGestion = Boolean(moduleData?.isHistoricalGestion);

  const summaryTargetGestion =
    moduleData?.effectiveSummaryGestion ||
    (isAllGestiones(selectedGestion) ? activeGestion : selectedGestion);
  const summaryGestionLabel = formatGestionLabel(summaryTargetGestion);

  const payableObligations = useMemo(
    () =>
      obligations.filter((o) => {
        const pending = o.pendienteBs ?? o.montoBs ?? 0;
        return pending > 0.005;
      }),
    [obligations]
  );

  const paymentAccounts = useMemo(
    () =>
      accounts.filter(
        (a) => a.activo !== false && a.esGrupo !== true && a.permiteMovimientos !== false
      ),
    [accounts]
  );

  const iglesiaExpenseAccount = useMemo(
    () => findIglesiaExpenseAccount(accounts, configData),
    [accounts, configData]
  );

  const targetGestionObj = useMemo(
    () =>
      gestiones.find(
        (g) => g.id === summaryTargetGestion || g.nombre === summaryTargetGestion
      ) || null,
    [gestiones, summaryTargetGestion]
  );

  const currentPendingBs = round2(Math.max(0, moduleData?.pendienteGestionBs ?? 0));
  const hasCurrentGestionPending =
    !isHistoricalGestion && Boolean(summaryTargetGestion) && currentPendingBs > 0.005;
  const hasPriorObligations = payableObligations.length > 0;

  const summaryRows = useMemo<SummaryRowSpec[]>(() => {
    if (!summary) return [];

    if (isHistoricalGestion) {
      const rows: SummaryRowSpec[] = [
        {
          key: 'calculadoHistorico',
          label: t.iglesia.calculadoHistorico,
          bs:
            summary.calculadoHistoricoBs ??
            summary.deboEntregarBs ??
            summary.diezmoCalculadoBs ??
            summary.baseCalculoBs,
          usd:
            summary.calculadoHistoricoUsd ??
            summary.deboEntregarUsd ??
            summary.diezmoCalculadoUsd ??
            summary.baseCalculoUsd,
        },
        {
          key: 'reconocidoHistorico',
          label: t.iglesia.reconocidoHistorico,
          bs: summary.reconocidoHistoricoBs,
          usd: summary.reconocidoHistoricoUsd,
        },
        {
          key: 'diferenciaRedondeo',
          label: t.iglesia.diferenciaRedondeo,
          bs: summary.diferenciaRedondeoBs,
          usd: summary.diferenciaRedondeoUsd,
          muted: true,
        },
        {
          key: 'pagadoEfectivo',
          label: t.iglesia.pagadoEfectivo,
          hint: t.iglesia.pagadoEfectivoHint,
          bs: summary.pagadoEfectivoBs ?? summary.entregadoBs ?? summary.aportadoBs,
          usd: summary.pagadoEfectivoUsd ?? summary.entregadoUsd ?? summary.aportadoUsd,
        },
      ];

      const transBs = summary.transferidoPasivoBs ?? moduleData?.transferredToLiabilityBs;
      const transUsd = summary.transferidoPasivoUsd ?? moduleData?.transferredToLiabilityUsd;
      if ((transBs ?? 0) !== 0 || (transUsd ?? 0) !== 0) {
        rows.push({
          key: 'transferidoPasivo',
          label: t.iglesia.transferidoPasivo,
          bs: transBs,
          usd: transUsd,
        });
      }

      rows.push({
        key: 'pendiente',
        label: t.iglesia.pendiente,
        bs: summary.pendienteBs ?? summary.quedaPorEntregarBs,
        usd: summary.pendienteUsd ?? summary.quedaPorEntregarUsd,
        bold: true,
      });

      return rows;
    }

    const rows: SummaryRowSpec[] = [
      {
        key: 'ingresosSujetos',
        label: t.iglesia.ingresosSujetos,
        bs: summary.ingresosSujetosBs,
        usd: summary.ingresosSujetosUsd,
      },
      {
        key: 'descuentosBase',
        label: t.iglesia.descuentosBase,
        bs: summary.descuentosBaseBs ?? 0,
        usd: summary.descuentosBaseUsd ?? 0,
      },
      {
        key: 'baseCalculo',
        label: t.iglesia.baseCalculo,
        bs: summary.baseCalculoBs,
        usd: summary.baseCalculoUsd,
      },
      {
        key: 'deboEntregar',
        label: t.iglesia.deboEntregar,
        bs: summary.deboEntregarBs ?? summary.diezmoCalculadoBs,
        usd: summary.deboEntregarUsd ?? summary.diezmoCalculadoUsd,
      },
      {
        key: 'entregado',
        label: t.iglesia.entregado,
        bs: summary.entregadoBs ?? summary.aportadoBs ?? summary.pagadoEfectivoBs,
        usd: summary.entregadoUsd ?? summary.aportadoUsd ?? summary.pagadoEfectivoUsd,
      },
    ];

    const transBs = summary.transferidoPasivoBs ?? moduleData?.transferredToLiabilityBs ?? 0;
    const transUsd = summary.transferidoPasivoUsd ?? moduleData?.transferredToLiabilityUsd ?? 0;
    if (Math.abs(transBs) >= 0.005 || Math.abs(transUsd) >= 0.005) {
      rows.push({
        key: 'transferidoPasivo',
        label: t.iglesia.transferidoPasivo,
        bs: transBs,
        usd: transUsd,
      });
    }

    rows.push({
      key: 'quedaPorEntregar',
      label: t.iglesia.quedaPorEntregar,
      bs: summary.quedaPorEntregarBs ?? summary.pendienteBs,
      usd: summary.quedaPorEntregarUsd ?? summary.pendienteUsd,
      bold: true,
    });

    const pagosAntBs = summary.pagosAnterioresBs ?? moduleData?.priorPaymentsBs ?? 0;
    const pagosAntUsd = summary.pagosAnterioresUsd ?? moduleData?.priorPaymentsUsd ?? 0;
    if (pagosAntBs > 0 || pagosAntUsd > 0) {
      rows.push({
        key: 'pagosAnteriores',
        label: t.iglesia.pagosAnteriores,
        bs: pagosAntBs,
        usd: pagosAntUsd,
        muted: true,
      });
    }

    return rows;
  }, [summary, isHistoricalGestion, moduleData, t]);

  const hasValues =
    summary &&
    summaryRows.some(
      (r) => (r.bs !== null && r.bs !== undefined) || (r.usd !== null && r.usd !== undefined)
    );

  const showPendingBreakdown =
    !isHistoricalGestion &&
    moduleData !== null &&
    (moduleData.saldoHistoricoBs !== null || moduleData.pendienteGestionBs !== null);

  const resolveCurrentPendingForCurrency = useCallback(
    (currency: CurrencyCode, tcVal: number | null): number | null => {
      if (currency === 'Bs') return currentPendingBs;
      const activeTc =
        tcVal && tcVal > 0 ? tcVal : defaultTc && defaultTc > 0 ? defaultTc : null;
      if (activeTc && activeTc > 0) {
        return Math.abs(currentPendingBs) < 0.005 ? 0 : round2(currentPendingBs / activeTc);
      }
      return null;
    },
    [currentPendingBs, defaultTc]
  );

  const isDateInCurrentGestion = useCallback(
    (isoDate: string): boolean => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return false;
      if (targetGestionObj?.fechaInicio && isoDate < targetGestionObj.fechaInicio) return false;
      if (targetGestionObj?.fechaFin && isoDate > targetGestionObj.fechaFin) return false;
      if (!targetGestionObj?.fechaInicio && !targetGestionObj?.fechaFin) {
        const yearMatch = (summaryTargetGestion || '').match(/(20\d{2}|19\d{2})/);
        if (yearMatch && !isoDate.startsWith(`${yearMatch[1]}-`)) {
          return false;
        }
      }
      return true;
    },
    [targetGestionObj, summaryTargetGestion]
  );

  const openPayModal = (targetObligation?: ChurchObligationItem) => {
    const nextMode: ChurchPaymentMode = targetObligation
      ? 'obligations'
      : hasCurrentGestionPending
        ? 'current'
        : 'obligations';
    const chosen = targetObligation || payableObligations[0] || null;
    if (nextMode === 'obligations' && !chosen) return;

    const defaultAcc =
      paymentAccounts.find((a) => a.esDisponibilidad) || paymentAccounts[0] || null;
    const accCurrency: CurrencyCode =
      defaultAcc?.moneda?.toUpperCase() === 'USD' ? 'USD' : 'Bs';

    const initialAmount =
      nextMode === 'current'
        ? resolveCurrentPendingForCurrency(accCurrency, defaultTc)
        : resolveObligationAmountForCurrency(chosen!, accCurrency, defaultTc, defaultTc);

    payRequestIdRef.current = createRequestId('iglpay');
    setPayMode(nextMode);
    setSelectedObligationId(chosen ? getObligationKey(chosen) : '');
    setPayFecha(todayIsoDate());
    setPayTcText(formatRateInput(defaultTc));
    setPayCuentaId(defaultAcc?.id || '');
    setPayMoneda(accCurrency);
    setPayImporteText(formatMonetaryInput(initialAmount));
    setPayGlosa('');
    setPayError(null);
    setPayPreviewWarnings([]);
    setPayPreviewSignature('');
    setPayModalOpen(true);
  };

  const selectedPayObligation = useMemo(
    () =>
      payableObligations.find(
        (o) => getObligationKey(o) === selectedObligationId || o.id === selectedObligationId
      ) ||
      obligations.find(
        (o) => getObligationKey(o) === selectedObligationId || o.id === selectedObligationId
      ) ||
      null,
    [payableObligations, obligations, selectedObligationId]
  );

  const payTcNum = toNullableNumber(payTcText);
  const payImporteNum = toNullableNumber(payImporteText);

  const currentPaySignature = useMemo(
    () =>
      JSON.stringify({
        payMode,
        selectedObligationId,
        payFecha,
        payTcNum,
        payCuentaId,
        payMoneda,
        payImporteText,
        payGlosa: payGlosa.trim(),
      }),
    [payMode, selectedObligationId, payFecha, payTcNum, payCuentaId, payMoneda, payImporteText, payGlosa]
  );

  useEffect(() => {
    if (payPreviewSignature && payPreviewSignature !== currentPaySignature) {
      setPayPreviewWarnings([]);
      setPayPreviewSignature('');
    }
  }, [payPreviewSignature, currentPaySignature]);

  const handleChangePayMode = (nextMode: ChurchPaymentMode) => {
    if (nextMode === payMode) return;
    setPayMode(nextMode);
    setPayError(null);
    setPayPreviewWarnings([]);
    setPayPreviewSignature('');

    if (nextMode === 'current') {
      const val = resolveCurrentPendingForCurrency(payMoneda, payTcNum);
      setPayImporteText(formatMonetaryInput(val));
      return;
    }

    const chosen =
      selectedPayObligation || payableObligations[0] || obligations[0] || null;
    if (chosen) {
      setSelectedObligationId(getObligationKey(chosen));
      const val = resolveObligationAmountForCurrency(chosen, payMoneda, payTcNum, defaultTc);
      setPayImporteText(formatMonetaryInput(val));
    }
  };

  const handleChangeObligation = (nextKey: string) => {
    setSelectedObligationId(nextKey);
    const obl = obligations.find((o) => getObligationKey(o) === nextKey || o.id === nextKey);
    if (obl) {
      const val = resolveObligationAmountForCurrency(obl, payMoneda, payTcNum, defaultTc);
      setPayImporteText(formatMonetaryInput(val));
    }
    setPayError(null);
  };

  const handleChangePayMoneda = (nextCurrency: CurrencyCode) => {
    setPayMoneda(nextCurrency);
    if (payMode === 'current') {
      const val = resolveCurrentPendingForCurrency(nextCurrency, payTcNum);
      setPayImporteText(formatMonetaryInput(val));
    } else if (selectedPayObligation) {
      const val = resolveObligationAmountForCurrency(
        selectedPayObligation,
        nextCurrency,
        payTcNum,
        defaultTc
      );
      setPayImporteText(formatMonetaryInput(val));
    }
    setPayError(null);
  };

  const payEquivalentText = useMemo(() => {
    if (!payImporteNum || payImporteNum <= 0 || !payTcNum || payTcNum <= 0) return null;
    if (payMoneda === 'Bs') {
      return `${formatAmount(round2(payImporteNum / payTcNum), lang)} USD`;
    }
    return `${formatAmount(round2(payImporteNum * payTcNum), lang)} Bs`;
  }, [payImporteNum, payTcNum, payMoneda, lang]);

  const handleSubmitPay = async (e: React.FormEvent) => {
    e.preventDefault();
    setPayError(null);

    if (!navigator.onLine) {
      setPayError(t.forms.errOffline);
      return;
    }
    if (!payFecha) {
      setPayError(t.forms.errFecha);
      return;
    }
    if (!payTcNum || payTcNum <= 0) {
      setPayError(t.forms.errTc);
      return;
    }
    if (!payCuentaId) {
      setPayError(t.iglesia.errCuenta);
      return;
    }
    if (!payImporteNum || payImporteNum <= 0) {
      setPayError(t.forms.errImporte);
      return;
    }

    const montoBs =
      payMoneda === 'Bs' ? round2(payImporteNum) : round2(payImporteNum * payTcNum);
    const montoUsd =
      payMoneda === 'USD' ? round2(payImporteNum) : round2(payImporteNum / payTcNum);

    if (payMode === 'current') {
      if (!iglesiaExpenseAccount) {
        setPayError(t.iglesia.errCuentaIglesiaNoEncontrada);
        return;
      }
      if (!isDateInCurrentGestion(payFecha)) {
        setPayError(t.iglesia.errFechaGestionActual);
        return;
      }
      if (montoBs > currentPendingBs + 0.01) {
        setPayError(t.iglesia.errExcedePendienteGestion);
        return;
      }

      const glosa = payGlosa.trim() || t.iglesia.pagoGestionActualGlosa;
      const payload: AsientoCreatePayload = {
        fecha: payFecha,
        tc: payTcNum,
        tipo: 'GASTO',
        requestId: payRequestIdRef.current,
        lineas: [
          {
            ID_Cuenta: iglesiaExpenseAccount.id,
            Moneda_Original: payMoneda,
            Debe_Original: round2(payImporteNum),
            Haber_Original: 0,
            Glosa_1: glosa,
            Glosa_2: '',
          },
          {
            ID_Cuenta: payCuentaId,
            Moneda_Original: payMoneda,
            Debe_Original: 0,
            Haber_Original: round2(payImporteNum),
            Glosa_1: glosa,
            Glosa_2: '',
          },
        ],
      };

      if (payPreviewSignature !== currentPaySignature) {
        setPaying(true);
        const previewRes = await previewAsiento(payload as unknown as Record<string, unknown>);
        setPaying(false);
        if (!previewRes.ok) {
          setPayError(previewRes.error || t.common.errorTitle);
          return;
        }
        const preview = normalizePreviewResponse(previewRes.data);
        if (preview.advertencias.length > 0) {
          setPayPreviewWarnings(preview.advertencias);
          setPayPreviewSignature(currentPaySignature);
          return;
        }
      }

      setPaying(true);
      const res = await confirmedMutations.contabilidadCreate(
        payload as unknown as Record<string, unknown>
      );
      setPaying(false);

      if (!res.ok) {
        setPayError(res.error || t.common.errorTitle);
        return;
      }

      payRequestIdRef.current = createRequestId('iglpay');
      setPayModalOpen(false);
      setSuccessNotice(t.iglesia.pagoRegistrado);
      window.setTimeout(() => setSuccessNotice(null), 4000);
      await handleVerifyServer();
      return;
    }

    if (!selectedPayObligation) {
      setPayError(t.iglesia.errSinObligaciones);
      return;
    }

    const maxPendingBs = round2(
      selectedPayObligation.pendienteBs ?? selectedPayObligation.montoBs ?? 0
    );
    const maxPendingUsd =
      resolveObligationAmountForCurrency(selectedPayObligation, 'USD', payTcNum, defaultTc) ??
      round2(maxPendingBs / payTcNum);

    if (
      (payMoneda === 'Bs' && montoBs > maxPendingBs + 0.01) ||
      (payMoneda === 'USD' && round2(payImporteNum) > maxPendingUsd + 0.01)
    ) {
      setPayError(t.iglesia.errExcedePendiente);
      return;
    }

    const obligationKey = getObligationKey(selectedPayObligation);

    setPaying(true);
    const res = await confirmedMutations.iglesiaPay({
      obligacionId: obligationKey,
      gestionId: selectedPayObligation.gestionId || obligationKey,
      fecha: payFecha,
      tc: payTcNum,
      cuentaId: payCuentaId,
      cuentaPagoId: payCuentaId,
      moneda: payMoneda,
      importe: round2(payImporteNum),
      montoBs,
      montoUsd,
      glosa: payGlosa.trim() || undefined,
      requestId: payRequestIdRef.current,
    });
    setPaying(false);

    if (!res.ok) {
      setPayError(res.error || t.common.errorTitle);
      return;
    }

    payRequestIdRef.current = createRequestId('iglpay');
    setPayModalOpen(false);
    setSuccessNotice(t.iglesia.pagoRegistrado);
    window.setTimeout(() => setSuccessNotice(null), 4000);
    await handleVerifyServer();
  };

  return (
    <div className="max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
            {t.iglesia.title}
          </h1>
          {moduleData && hasValues && moduleData.validation !== 'verified' && (
            <p className="text-[11px] text-slate-500 mt-0.5">{t.reportes.validationOfficial}</p>
          )}
        </div>

        <div className="no-print flex items-center gap-2">
          {(hasCurrentGestionPending || hasPriorObligations) && (
            <button
              type="button"
              onClick={() => openPayModal()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 transition-colors cursor-pointer"
            >
              <Banknote className="h-3.5 w-3.5" />
              <span>{t.iglesia.registrarPago}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleVerifyServer()}
            disabled={checkingServer}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checkingServer ? 'animate-spin' : ''}`} />
            <span>{t.iglesia.consultarServidor}</span>
          </button>
        </div>
      </div>

      {successNotice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          <span>{successNotice}</span>
        </div>
      )}

      {serverError && <ErrorStateBox message={serverError} onRetry={() => void handleVerifyServer()} />}

      {showPendingBreakdown && moduleData && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
            <p className="text-[11px] font-medium text-slate-500">{t.iglesia.saldoHistorico}</p>
            <p className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-slate-900">
              {formatAmount(moduleData.saldoHistoricoBs, lang)} Bs
            </p>
            {moduleData.saldoHistoricoUsd !== null && (
              <p className="text-[11px] font-mono tabular-nums text-slate-500">
                {formatAmount(moduleData.saldoHistoricoUsd, lang)} USD
              </p>
            )}
          </div>
          <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
            <p className="text-[11px] font-medium text-slate-500">
              {t.iglesia.pendienteGestion}
              {summaryGestionLabel ? ` (${summaryGestionLabel})` : ''}
            </p>
            <p className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-slate-900">
              {formatAmount(moduleData.pendienteGestionBs, lang)} Bs
            </p>
            {moduleData.pendienteGestionUsd !== null && (
              <p className="text-[11px] font-mono tabular-nums text-slate-500">
                {formatAmount(moduleData.pendienteGestionUsd, lang)} USD
              </p>
            )}
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 px-3.5 py-2.5">
            <p className="text-[11px] font-semibold text-emerald-800">{t.iglesia.totalPendiente}</p>
            <p className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-emerald-950">
              {formatAmount(moduleData.totalPendienteBs, lang)} Bs
            </p>
            {moduleData.totalPendienteUsd !== null && (
              <p className="text-[11px] font-mono tabular-nums text-emerald-700">
                {formatAmount(moduleData.totalPendienteUsd, lang)} USD
              </p>
            )}
          </div>
        </div>
      )}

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
                    <tr
                      key={r.key}
                      className={
                        r.bold
                          ? 'bg-emerald-50/40 font-semibold'
                          : r.muted
                            ? 'text-slate-500'
                            : ''
                      }
                    >
                      <td className="py-2.5 px-3.5 text-slate-800">
                        <span>{r.label}</span>
                        {r.hint && (
                          <span className="block text-[10px] font-normal text-slate-500 mt-0.5">
                            {r.hint}
                          </span>
                        )}
                      </td>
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
                        <th className="py-2 px-3 text-right whitespace-nowrap">
                          {t.iglesia.reconocidoCol}
                        </th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">
                          {t.iglesia.pagadoCol}
                        </th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">
                          {t.iglesia.pendiente} Bs
                        </th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">
                          {t.iglesia.pendiente} USD
                        </th>
                        <th className="no-print py-2 px-3 text-right">{t.iglesia.accion}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {obligations.map((obl) => {
                        const rowKey = getObligationKey(obl);
                        const label = formatObligationLabel(obl, t.common.noData);
                        const pendingBs = obl.pendienteBs ?? obl.montoBs ?? 0;
                        const pendingUsdDisplay =
                          defaultTc && defaultTc > 0
                            ? Math.abs(pendingBs) < 0.005
                              ? 0
                              : round2(pendingBs / defaultTc)
                            : obl.pendienteUsd ?? obl.montoUsd;
                        const canPay = pendingBs > 0.005;
                        return (
                          <tr key={rowKey} className="hover:bg-slate-50/60">
                            <td className="py-2 px-3 font-medium text-slate-800 whitespace-nowrap">
                              {label}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {formatAmount(obl.reconocidoBs ?? obl.montoBs, lang)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {formatAmount(obl.pagadoBs ?? 0, lang)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                              {formatAmount(obl.pendienteBs ?? obl.montoBs, lang)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-800 whitespace-nowrap">
                              {formatAmount(pendingUsdDisplay, lang)}
                            </td>
                            <td className="no-print py-2 px-3 text-right whitespace-nowrap">
                              {canPay ? (
                                <button
                                  type="button"
                                  onClick={() => openPayModal(obl)}
                                  className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 transition-colors cursor-pointer"
                                >
                                  {t.iglesia.pagar}
                                </button>
                              ) : (
                                <span className="text-slate-400">{t.common.noData}</span>
                              )}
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
                      {records.map((rec, idx) => {
                        const catKey = rec.categoria || 'otro';
                        return (
                          <tr key={rec.id ? `${rec.id}-${idx}` : `rec-${idx}`} className="hover:bg-slate-50/60">
                            <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">
                              {formatDateDisplay(rec.fecha)}
                            </td>
                            <td className="py-2 px-3 text-slate-700 whitespace-nowrap">
                              {t.iglesia.categorias[catKey] ?? t.iglesia.categorias.otro}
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

      {payModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-3 sm:p-4"
          onClick={() => {
            if (!paying) setPayModalOpen(false);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h2 className="text-sm font-bold text-slate-900">
                {payMode === 'current'
                  ? t.iglesia.modalTitleCurrent
                  : t.iglesia.modalTitleObligation}
              </h2>
              <button
                type="button"
                disabled={paying}
                onClick={() => setPayModalOpen(false)}
                className="h-7 w-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label={t.pwa.close}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSubmitPay(e)}
              className="p-4 space-y-3.5 max-h-[82vh] overflow-y-auto"
            >
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {t.iglesia.tipoPago}
                </label>
                <div className="grid grid-cols-2 rounded-lg border border-slate-200 bg-slate-50 p-0.5 gap-0.5">
                  <button
                    type="button"
                    disabled={paying || !hasCurrentGestionPending}
                    onClick={() => handleChangePayMode('current')}
                    className={`rounded-md py-1.5 px-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      payMode === 'current'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t.iglesia.pagarGestionActual}
                  </button>
                  <button
                    type="button"
                    disabled={paying || !hasPriorObligations}
                    onClick={() => handleChangePayMode('obligations')}
                    className={`rounded-md py-1.5 px-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      payMode === 'obligations'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t.iglesia.pagarObligacionAnterior}
                  </button>
                </div>
              </div>

              <div className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                <Info className="h-3.5 w-3.5 text-emerald-700 shrink-0 mt-0.5" />
                <span>
                  {payMode === 'current' ? t.iglesia.modalHintCurrent : t.iglesia.modalHint}
                </span>
              </div>

              {payMode === 'current' ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 space-y-1">
                  <p className="text-[11px] font-semibold text-slate-600">
                    {t.iglesia.cuentaGastoIglesia}
                  </p>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span
                      className={
                        iglesiaExpenseAccount
                          ? 'font-medium text-slate-900 truncate'
                          : 'font-medium text-rose-700'
                      }
                    >
                      {iglesiaExpenseAccount
                        ? getAccountDisplayName(iglesiaExpenseAccount, lang)
                        : t.iglesia.errCuentaIglesiaNoEncontrada}
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-emerald-800 shrink-0">
                      {formatAmount(currentPendingBs, lang)} Bs
                    </span>
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {t.iglesia.obligacionLabel}
                  </label>
                  <select
                    value={selectedObligationId}
                    onChange={(e) => handleChangeObligation(e.target.value)}
                    disabled={paying}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                  >
                    {payableObligations.map((obl) => {
                      const key = getObligationKey(obl);
                      return (
                        <option key={key} value={key}>
                          {formatObligationLabel(obl, obl.id)} —{' '}
                          {formatAmount(obl.pendienteBs ?? obl.montoBs, lang)} Bs
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {t.forms.fecha}
                  </label>
                  <input
                    type="date"
                    value={payFecha}
                    onChange={(e) => setPayFecha(e.target.value)}
                    disabled={paying}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {t.forms.tc}
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={payTcText}
                    onChange={(e) => setPayTcText(e.target.value)}
                    onBlur={() => {
                      const parsed = toNullableNumber(payTcText);
                      if (parsed !== null && parsed > 0) {
                        setPayTcText(formatRateInput(parsed));
                      }
                    }}
                    disabled={paying}
                    placeholder="0,00"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-mono text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {t.iglesia.cuentaPago}
                </label>
                <AccountCombobox
                  accounts={paymentAccounts}
                  value={payCuentaId}
                  onChange={(id, acc) => {
                    setPayCuentaId(id);
                    if (acc?.moneda) {
                      const nextCur: CurrencyCode =
                        acc.moneda.toUpperCase() === 'USD' ? 'USD' : 'Bs';
                      handleChangePayMoneda(nextCur);
                    }
                  }}
                  prioritizeDisponibilidad
                  hideCode
                  disabled={paying}
                />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {t.forms.moneda}
                  </label>
                  <div className="grid grid-cols-2 rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                    {(['Bs', 'USD'] as CurrencyCode[]).map((cur) => (
                      <button
                        key={cur}
                        type="button"
                        disabled={paying}
                        onClick={() => handleChangePayMoneda(cur)}
                        className={`rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                          payMoneda === cur
                            ? 'bg-emerald-600 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {cur}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {t.forms.importe} ({payMoneda})
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={payImporteText}
                    onChange={(e) => {
                      setPayImporteText(e.target.value);
                      if (payError) setPayError(null);
                    }}
                    onBlur={() => {
                      const parsed = toNullableNumber(payImporteText);
                      if (parsed !== null && parsed > 0) {
                        setPayImporteText(formatMonetaryInput(parsed));
                      }
                    }}
                    disabled={paying}
                    placeholder="0,00"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-mono text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                  {payEquivalentText && (
                    <p className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
                      {t.forms.equivalente}: {payEquivalentText}
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {t.iglesia.glosaOpcional}
                </label>
                <input
                  type="text"
                  value={payGlosa}
                  onChange={(e) => setPayGlosa(e.target.value)}
                  disabled={paying}
                  placeholder={
                    payMode === 'current'
                      ? t.iglesia.pagoGestionActualGlosa
                      : t.forms.glosa1Placeholder
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>

              {payPreviewWarnings.length > 0 && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900 space-y-1">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <span>{t.forms.advertenciasServidor}</span>
                  </div>
                  <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                    {payPreviewWarnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {payError && (
                <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {payError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={paying}
                  onClick={() => setPayModalOpen(false)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {t.forms.cancelar}
                </button>
                <button
                  type="submit"
                  disabled={paying || (payMode === 'current' && !iglesiaExpenseAccount)}
                  className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                >
                  {paying
                    ? t.iglesia.pagando
                    : payPreviewWarnings.length > 0
                      ? t.forms.confirmarConAdvertencias
                      : t.iglesia.confirmarPago}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
