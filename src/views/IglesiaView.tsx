import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Banknote, CheckCircle2, Info, RefreshCw, X } from 'lucide-react';
import { AccountCombobox } from '../components/AccountCombobox';
import { ExcelExportButton } from '../components/ExcelExportButton';
import { ReportPrintActions } from '../components/ReportPrintActions';
import { EmptyStateBox, ErrorStateBox } from '../components/StateFeedback';
import { StickyTableContainer } from '../components/ui/AppleUI';
import { useI18n } from '../i18n/I18nContext';
import {
  computeChurchModuleLocal,
  findIglesiaExpenseAccount,
  type ChurchViewData,
} from '../local/accountingEngine';
import { translateBackendValidationMessage } from '../local/gestionHelpers';
import { formatMonetaryInput, formatRateInput } from '../local/historicoHelpers';
import { normalizePreviewResponse } from '../local/normalizers';
import {
  isReportPendingBackgroundSync,
  readConfigLocal,
  readGestionesLocal,
  useLocalDataVersion,
} from '../local/store';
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
  formatRate,
  getAccountDisplayName,
  isAllGestiones,
  todayIsoDate,
  toNullableNumber,
} from '../utils/format';
import { exportIglesiaXlsx } from '../utils/excelExport';

interface IglesiaViewProps {
  selectedGestion: string;
  activeGestion: string;
  accounts: AccountItem[];
  defaultTc: number | null;
  tcFecha?: string;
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

function formatVerifiedTimestamp(iso: string | null | undefined, lang: 'es' | 'de'): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(lang === 'de' ? 'de-DE' : 'es-BO', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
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
  signed?: boolean;
  highlightCredit?: boolean;
}

export const IglesiaView: React.FC<IglesiaViewProps> = ({
  selectedGestion,
  activeGestion,
  accounts,
  defaultTc,
  tcFecha,
}) => {
  const { t, lang } = useI18n();
  const localVersion = useLocalDataVersion();
  const [moduleData, setModuleData] = useState<ChurchViewData | null>(null);
  const [configData, setConfigData] = useState<Record<string, unknown> | null>(null);
  const [gestiones, setGestiones] = useState<GestionItem[]>([]);
  const [serverRecords, setServerRecords] = useState<ChurchRecordItem[] | null>(null);
  const [checkingServer, setCheckingServer] = useState(false);
  const [syncingOfficial, setSyncingOfficial] = useState(false);
  const [verificationPendingUpdate, setVerificationPendingUpdate] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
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
    setVerificationPendingUpdate(false);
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

  const isPendingBgSync = isReportPendingBackgroundSync(selectedGestion);

  // Background refresh of official iglesia.summary & global iglesia.obligations.
  // In ALL mode, skips already-cached closed historical gestiones unless user clicks Consultar servidor.
  useEffect(() => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (isPendingBgSync) return;
    let cancelled = false;
    const syncOfficialChurch = async () => {
      setSyncingOfficial(true);
      try {
        const res = await refreshChurchModuleOfficial(
          selectedGestion || undefined,
          activeGestion || undefined,
          { forceRefreshAllGestiones: false }
        );
        if (!cancelled) {
          if (res.ok) {
            setVerificationPendingUpdate(false);
            await loadLocal();
          } else {
            setVerificationPendingUpdate(true);
          }
        }
      } finally {
        if (!cancelled) {
          setSyncingOfficial(false);
        }
      }
    };
    void syncOfficialChurch();
    return () => {
      cancelled = true;
    };
  }, [selectedGestion, activeGestion, isPendingBgSync, loadLocal]);

  const handleVerifyServer = async () => {
    if (!navigator.onLine) {
      setServerError(t.pwa.offlineNotice);
      setVerificationPendingUpdate(true);
      return;
    }
    setServerError(null);
    setCheckingServer(true);
    const allMode = isAllGestiones(selectedGestion);
    const [refreshRes, listRes] = await Promise.all([
      refreshChurchModuleOfficial(selectedGestion || undefined, activeGestion || undefined, {
        forceRefreshAllGestiones: true,
      }),
      fetchServerIglesiaList(allMode ? undefined : selectedGestion || undefined),
    ]);
    setCheckingServer(false);

    if (!refreshRes.ok) {
      setVerificationPendingUpdate(true);
      setServerError(
        translateBackendValidationMessage(
          refreshRes.error || t.common.errorTitle,
          refreshRes.code,
          lang
        )
      );
      await loadLocal();
      return;
    }

    if (!listRes.ok) {
      setVerificationPendingUpdate(true);
      setServerError(
        translateBackendValidationMessage(listRes.error || t.common.errorTitle, listRes.code, lang)
      );
      await loadLocal();
      return;
    }

    setVerificationPendingUpdate(false);
    if (listRes.data) {
      setServerRecords(listRes.data);
    }
    await loadLocal();
    setSuccessNotice(t.iglesia.verificacionExitosa);
    window.setTimeout(() => setSuccessNotice(null), 3500);
  };

  const summary = moduleData?.summary ?? null;
  const obligations = moduleData?.obligations ?? [];
  const records = serverRecords ?? moduleData?.records ?? [];
  const isAllMode = Boolean(moduleData?.isAllGestionesMode ?? isAllGestiones(selectedGestion));
  const isHistoricalGestion = Boolean(moduleData?.isHistoricalGestion) && !isAllMode;
  const consolidatedRows = moduleData?.consolidatedRows ?? [];

  const resolvedActiveGestion = moduleData?.activeGestionId || activeGestion;
  const currentOperationalGestion =
    moduleData?.currentOperationalGestionId || resolvedActiveGestion;
  const operationalGestionLabel = formatGestionLabel(currentOperationalGestion);

  const summaryTargetGestion =
    moduleData?.effectiveSummaryGestion ||
    (isAllMode ? 'ALL' : selectedGestion || resolvedActiveGestion);
  const summaryGestionLabel = isAllMode ? '' : formatGestionLabel(summaryTargetGestion);
  const cutoffYear = moduleData?.historicalCutoffYear ?? 2025;
  const isViewingDifferentHistoricalYear =
    !isAllMode &&
    Boolean(summaryGestionLabel) &&
    Boolean(operationalGestionLabel) &&
    summaryGestionLabel !== operationalGestionLabel;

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

  const activeGestionObj = useMemo(
    () =>
      gestiones.find(
        (g) => g.id === currentOperationalGestion || g.nombre === currentOperationalGestion
      ) || null,
    [gestiones, currentOperationalGestion]
  );

  const currentPendingBs = round2(Math.max(0, moduleData?.pendienteGestionBs ?? 0));
  const hasCurrentGestionPending = Boolean(currentOperationalGestion) && currentPendingBs > 0.005;
  const hasPriorObligations = payableObligations.length > 0;

  const summaryRows = useMemo<SummaryRowSpec[]>(() => {
    if (!summary) return [];

    // Consolidated "Todas las gestiones" summary — displays all 10 accounting concepts clearly
    if (isAllMode) {
      const recHistBs = summary.reconocidoHistoricoBs ?? 0;
      const recHistUsd = summary.reconocidoHistoricoUsd ?? 0;
      const transPasivoBs = summary.transferidoPasivoBs ?? moduleData?.transferredToLiabilityBs ?? 0;
      const transPasivoUsd = summary.transferidoPasivoUsd ?? moduleData?.transferredToLiabilityUsd ?? 0;
      const ajusteTotalBs = summary.ajusteGestionesAnterioresBs ?? 0;
      const ajusteTotalUsd = summary.ajusteGestionesAnterioresUsd ?? 0;
      const saldoFavorTotalBs = summary.saldoFavorBs ?? 0;
      const saldoFavorTotalUsd = summary.saldoFavorUsd ?? 0;

      const rows: SummaryRowSpec[] = [
        {
          key: 'ingresosAcumulados',
          label: t.iglesia.ingresosAcumulados,
          bs: summary.ingresosSujetosBs,
          usd: summary.ingresosSujetosUsd,
        },
        {
          key: 'descuentosAcumulados',
          label: t.iglesia.descuentosAcumulados,
          bs: summary.descuentosBaseBs ?? 0,
          usd: summary.descuentosBaseUsd ?? 0,
        },
        {
          key: 'baseAcumulada',
          label: t.iglesia.baseAcumulada,
          bs: summary.baseCalculoBs,
          usd: summary.baseCalculoUsd,
        },
        {
          key: 'obligacionesGeneradas',
          label: t.iglesia.obligacionesGeneradas,
          bs: summary.deboEntregarBs ?? summary.diezmoCalculadoBs,
          usd: summary.deboEntregarUsd ?? summary.diezmoCalculadoUsd,
        },
        {
          key: 'reconocimientosHistoricos',
          label: t.iglesia.reconocimientosHistoricos,
          hint: t.iglesia.reconocimientoHint,
          bs: recHistBs,
          usd: recHistUsd,
          muted: true,
        },
        {
          key: 'pagosEfectuados',
          label: t.iglesia.pagosEfectuados,
          hint: t.iglesia.pagadoEfectivoHint,
          bs: summary.pagadoEfectivoBs ?? summary.entregadoBs ?? 0,
          usd: summary.pagadoEfectivoUsd ?? summary.entregadoUsd ?? 0,
        },
        {
          key: 'transferidoPasivo',
          label: t.iglesia.transferidoPasivo,
          bs: transPasivoBs,
          usd: transPasivoUsd,
        },
        {
          key: 'ajustesTotal',
          label: t.iglesia.ajustesTotal,
          bs: ajusteTotalBs,
          usd: ajusteTotalUsd,
          signed: true,
        },
        {
          key: 'pasivoPendienteActual',
          label: t.iglesia.pasivoPendienteActual,
          bs: summary.saldoHistoricoBs ?? moduleData?.saldoHistoricoBs ?? 0,
          usd: summary.saldoHistoricoUsd ?? moduleData?.saldoHistoricoUsd ?? 0,
        },
        {
          key: 'pendienteTotalActual',
          label: t.iglesia.pendienteTotalActual,
          bs: summary.pendienteTotalBs ?? moduleData?.totalPendienteBs ?? 0,
          usd: summary.pendienteTotalUsd ?? moduleData?.totalPendienteUsd ?? 0,
          bold: true,
        },
        {
          key: 'saldoFavor',
          label: t.iglesia.saldoFavor,
          bs: saldoFavorTotalBs,
          usd: saldoFavorTotalUsd,
          highlightCredit: saldoFavorTotalBs >= 0.005,
          muted: saldoFavorTotalBs < 0.005,
        },
      ];

      return rows;
    }

    // Unified single-gestion summary (works uniformly for both historical and modern years)
    const rows: SummaryRowSpec[] = [];
    const hasIng = summary.ingresosSujetosBs !== null && summary.ingresosSujetosBs !== undefined;
    if (hasIng) {
      rows.push(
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
        }
      );
    }

    rows.push(
      {
        key: 'deboEntregar',
        label: t.iglesia.deboEntregar,
        bs: summary.deboEntregarBs ?? summary.diezmoCalculadoBs ?? summary.calculadoHistoricoBs,
        usd: summary.deboEntregarUsd ?? summary.diezmoCalculadoUsd ?? summary.calculadoHistoricoUsd,
      },
      {
        key: 'entregado',
        label: t.iglesia.entregado,
        hint: isHistoricalGestion ? t.iglesia.pagadoEfectivoHint : undefined,
        bs: summary.pagadoEfectivoBs ?? summary.entregadoBs ?? summary.aportadoBs ?? 0,
        usd: summary.pagadoEfectivoUsd ?? summary.entregadoUsd ?? summary.aportadoUsd ?? 0,
      }
    );

    const recHistBs = summary.reconocidoHistoricoBs ?? 0;
    const recHistUsd = summary.reconocidoHistoricoUsd ?? 0;
    if (Math.abs(recHistBs) >= 0.005 || Math.abs(recHistUsd) >= 0.005) {
      rows.push({
        key: 'reconocidoHistorico',
        label: t.iglesia.reconocidoHistorico,
        hint: t.iglesia.reconocimientoHint,
        bs: recHistBs,
        usd: recHistUsd,
      });
    }

    const difRedBs = summary.diferenciaRedondeoBs ?? 0;
    const difRedUsd = summary.diferenciaRedondeoUsd ?? 0;
    if (Math.abs(difRedBs) >= 0.005) {
      rows.push({
        key: 'diferenciaRedondeo',
        label: t.iglesia.diferenciaRedondeo,
        bs: difRedBs,
        usd: difRedUsd,
        muted: true,
      });
    }

    const ajusteAntBs = summary.ajusteGestionesAnterioresBs ?? 0;
    const ajusteAntUsd = summary.ajusteGestionesAnterioresUsd ?? 0;
    if (Math.abs(ajusteAntBs) >= 0.005 || Math.abs(ajusteAntUsd) >= 0.005) {
      rows.push({
        key: 'ajusteGestionesAnteriores',
        label: t.iglesia.ajusteGestionesAnteriores,
        bs: ajusteAntBs,
        usd: ajusteAntUsd,
        signed: true,
      });
    }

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

    const saldoFavorBs = summary.saldoFavorBs ?? 0;
    const saldoFavorUsd = summary.saldoFavorUsd ?? 0;
    if (saldoFavorBs >= 0.005 || saldoFavorUsd >= 0.005) {
      rows.push({
        key: 'saldoFavor',
        label: t.iglesia.saldoFavor,
        hint: t.iglesia.saldoFavorHint,
        bs: saldoFavorBs,
        usd: saldoFavorUsd,
        highlightCredit: true,
      });
    }

    const pendingRowLabel = summaryGestionLabel
      ? t.iglesia.pendienteGestionAnio.replace('{anio}', summaryGestionLabel)
      : t.iglesia.quedaPorEntregar;

    rows.push({
      key: 'pendienteGestionRow',
      label: pendingRowLabel,
      bs: summary.quedaPorEntregarBs ?? summary.pendienteBs ?? 0,
      usd: summary.quedaPorEntregarUsd ?? summary.pendienteUsd ?? 0,
      bold: true,
    });

    const pagosAntBs = summary.pagosAnterioresBs ?? moduleData?.priorPaymentsBs ?? 0;
    const pagosAntUsd = summary.pagosAnterioresUsd ?? moduleData?.priorPaymentsUsd ?? 0;
    if (pagosAntBs > 0.004 || pagosAntUsd > 0.004) {
      rows.push({
        key: 'pagosAnteriores',
        label: t.iglesia.pagosAnteriores,
        bs: pagosAntBs,
        usd: pagosAntUsd,
        muted: true,
      });
    }

    return rows;
  }, [summary, isAllMode, isHistoricalGestion, summaryGestionLabel, moduleData, t]);

  const hasValues =
    summary &&
    summaryRows.some(
      (r) => (r.bs !== null && r.bs !== undefined) || (r.usd !== null && r.usd !== undefined)
    );

  const showPendingBreakdown =
    moduleData !== null &&
    (moduleData.saldoHistoricoBs !== null ||
      moduleData.pendienteGestionBs !== null ||
      moduleData.totalPendienteBs !== null);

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
      if (activeGestionObj?.fechaInicio && isoDate < activeGestionObj.fechaInicio) return false;
      if (activeGestionObj?.fechaFin && isoDate > activeGestionObj.fechaFin) return false;
      if (!activeGestionObj?.fechaInicio && !activeGestionObj?.fechaFin) {
        const yearMatch = (currentOperationalGestion || '').match(/(20\d{2}|19\d{2})/);
        if (yearMatch && !isoDate.startsWith(`${yearMatch[1]}-`)) {
          return false;
        }
      }
      return true;
    },
    [activeGestionObj, currentOperationalGestion]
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
        setPayError(
          translateBackendValidationMessage(res.error || t.common.errorTitle, res.code, lang)
        );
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
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 mt-0.5 text-[11px] text-slate-500">
            {moduleData?.lastVerifiedAt && (
              <span>
                {t.iglesia.ultimaVerificacion.replace(
                  '{fecha}',
                  formatVerifiedTimestamp(moduleData.lastVerifiedAt, lang) || moduleData.lastVerifiedAt
                )}
              </span>
            )}
            {(isPendingBgSync || (verificationPendingUpdate && !checkingServer && !syncingOfficial)) && (
              <span className="text-amber-700 font-medium">
                {t.iglesia.pendienteActualizacion}
              </span>
            )}
            {!isPendingBgSync &&
              !verificationPendingUpdate &&
              moduleData &&
              hasValues &&
              moduleData.validation === 'official_fallback' && (
                <span>{t.reportes.validationOfficial}</span>
              )}
            {!isPendingBgSync &&
              !verificationPendingUpdate &&
              moduleData &&
              hasValues &&
              moduleData.validation === 'pending_validation' &&
              !checkingServer &&
              !syncingOfficial && <span>{t.reportes.validationPending}</span>}
          </div>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          {moduleData && (
            <>
              <ExcelExportButton
                onExport={async () => {
                  setExportError(null);
                  await exportIglesiaXlsx(
                    {
                      moduleData,
                      gestion: selectedGestion || '',
                      tcVigente: defaultTc,
                      recordsOverride: records,
                    },
                    lang
                  );
                }}
                onError={(msg) => setExportError(msg)}
              />
              <ReportPrintActions
                compactOnMobile
                buildSource={() => ({
                  reportId: 'iglesia',
                  moduleData,
                  records,
                  gestion: selectedGestion || '',
                  tcValor: defaultTc,
                  tcFecha,
                })}
              />
            </>
          )}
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

      {exportError && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
          <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
          <span>{exportError}</span>
        </div>
      )}

      {successNotice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          <span>{successNotice}</span>
        </div>
      )}

      {serverError && <ErrorStateBox message={serverError} onRetry={() => void handleVerifyServer()} />}

      {showPendingBreakdown && moduleData && (
        <div
          className={`grid grid-cols-1 gap-2.5 ${
            isViewingDifferentHistoricalYear
              ? 'sm:grid-cols-2 lg:grid-cols-4'
              : 'sm:grid-cols-3'
          }`}
        >
          {isViewingDifferentHistoricalYear ? (
            <>
              <div className="rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] px-3.5 py-2.5">
                <p className="text-[11px] font-medium text-slate-500">
                  {t.iglesia.pendienteGestionAnio.replace('{anio}', summaryGestionLabel)}
                </p>
                <p className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-slate-900">
                  {formatAmount(moduleData.selectedGestionPendingBs ?? 0, lang)} Bs
                </p>
                {moduleData.selectedGestionPendingUsd !== null &&
                  moduleData.selectedGestionPendingUsd !== undefined && (
                    <p className="text-[11px] font-mono tabular-nums text-slate-500">
                      {formatAmount(moduleData.selectedGestionPendingUsd, lang)} USD
                      {moduleData.valuationTcUsed ? (
                        <span className="ml-1 text-[10px] text-slate-400">
                          · {moduleData.valuationTcSource === 'cierre' ? t.iglesia.tcCierreAplicado : t.iglesia.tcActualAplicado}{' '}
                          {formatRate(moduleData.valuationTcUsed, lang)}
                        </span>
                      ) : null}
                    </p>
                  )}
              </div>
              <div className="rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] px-3.5 py-2.5">
                <p className="text-[11px] font-medium text-slate-500">
                  {t.iglesia.pasivoHistoricoHasta.replace('{anio}', String(cutoffYear))}
                </p>
                <p className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-slate-900">
                  {formatAmount(moduleData.saldoHistoricoBs, lang)} Bs
                </p>
                {moduleData.saldoHistoricoUsd !== null && (
                  <p className="text-[11px] font-mono tabular-nums text-slate-500">
                    {formatAmount(moduleData.saldoHistoricoUsd, lang)} USD
                  </p>
                )}
              </div>
              <div className="rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] px-3.5 py-2.5">
                <p className="text-[11px] font-medium text-slate-500">
                  {operationalGestionLabel
                    ? t.iglesia.pendienteGestionAnio.replace('{anio}', operationalGestionLabel)
                    : t.iglesia.pendienteGestion}
                </p>
                <p className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-slate-900">
                  {formatAmount(moduleData.pendienteGestionBs, lang)} Bs
                </p>
                {moduleData.pendienteGestionUsd !== null && (
                  <p className="text-[11px] font-mono tabular-nums text-slate-500">
                    {formatAmount(moduleData.pendienteGestionUsd, lang)} USD
                  </p>
                )}
                {moduleData.saldoFavorGestionBs !== null &&
                  moduleData.saldoFavorGestionBs !== undefined &&
                  moduleData.saldoFavorGestionBs >= 0.005 && (
                    <p className="mt-1 text-[11px] font-medium text-emerald-700">
                      {t.iglesia.saldoFavor}:{' '}
                      <span className="font-mono tabular-nums font-semibold">
                        {formatAmount(moduleData.saldoFavorGestionBs, lang)} Bs
                      </span>
                    </p>
                  )}
              </div>
              <div className="rounded-2xl border border-emerald-200/90 bg-emerald-50/50 shadow-[0_1px_2px_rgba(15,23,42,0.04)] px-3.5 py-2.5">
                <p className="text-[11px] font-semibold text-emerald-800">
                  {t.iglesia.pendienteTotalActual}
                </p>
                <p className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-emerald-950">
                  {formatAmount(moduleData.totalPendienteBs, lang)} Bs
                </p>
                {moduleData.totalPendienteUsd !== null && (
                  <p className="text-[11px] font-mono tabular-nums text-emerald-700">
                    {formatAmount(moduleData.totalPendienteUsd, lang)} USD
                    {moduleData.currentTcUsed ? (
                      <span className="ml-1 text-[10px] text-emerald-700/75">
                        · {t.iglesia.tcActualAplicado} {formatRate(moduleData.currentTcUsed, lang)}
                      </span>
                    ) : null}
                  </p>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] px-3.5 py-2.5">
                <p className="text-[11px] font-medium text-slate-500">
                  {t.iglesia.pasivoHistoricoHasta.replace('{anio}', String(cutoffYear))}
                </p>
                <p className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-slate-900">
                  {formatAmount(moduleData.saldoHistoricoBs, lang)} Bs
                </p>
                {moduleData.saldoHistoricoUsd !== null && (
                  <p className="text-[11px] font-mono tabular-nums text-slate-500">
                    {formatAmount(moduleData.saldoHistoricoUsd, lang)} USD
                  </p>
                )}
              </div>
              <div className="rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] px-3.5 py-2.5">
                <p className="text-[11px] font-medium text-slate-500">
                  {operationalGestionLabel
                    ? t.iglesia.pendienteGestionAnio.replace('{anio}', operationalGestionLabel)
                    : t.iglesia.pendienteGestion}
                </p>
                <p className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-slate-900">
                  {formatAmount(moduleData.pendienteGestionBs, lang)} Bs
                </p>
                {moduleData.pendienteGestionUsd !== null && (
                  <p className="text-[11px] font-mono tabular-nums text-slate-500">
                    {formatAmount(moduleData.pendienteGestionUsd, lang)} USD
                  </p>
                )}
                {moduleData.saldoFavorGestionBs !== null &&
                  moduleData.saldoFavorGestionBs !== undefined &&
                  moduleData.saldoFavorGestionBs >= 0.005 && (
                    <p className="mt-1 text-[11px] font-medium text-emerald-700">
                      {t.iglesia.saldoFavor}:{' '}
                      <span className="font-mono tabular-nums font-semibold">
                        {formatAmount(moduleData.saldoFavorGestionBs, lang)} Bs
                      </span>
                    </p>
                  )}
              </div>
              <div className="rounded-2xl border border-emerald-200/90 bg-emerald-50/50 shadow-[0_1px_2px_rgba(15,23,42,0.04)] px-3.5 py-2.5">
                <p className="text-[11px] font-semibold text-emerald-800">
                  {t.iglesia.pendienteTotalActual}
                </p>
                <p className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-emerald-950">
                  {formatAmount(moduleData.totalPendienteBs, lang)} Bs
                </p>
                {moduleData.totalPendienteUsd !== null && (
                  <p className="text-[11px] font-mono tabular-nums text-emerald-700">
                    {formatAmount(moduleData.totalPendienteUsd, lang)} USD
                    {moduleData.currentTcUsed ? (
                      <span className="ml-1 text-[10px] text-emerald-700/75">
                        · {t.iglesia.tcActualAplicado} {formatRate(moduleData.currentTcUsed, lang)}
                      </span>
                    ) : null}
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {!hasValues && obligations.length === 0 && records.length === 0 ? (
        <EmptyStateBox title={t.iglesia.emptyTitle} description={t.iglesia.emptyDesc} />
      ) : (
        <>
          {hasValues && (
            <section className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {isAllMode
                    ? t.iglesia.todasConsolidadoTitle
                    : `${t.iglesia.detalleGestion} ${summaryGestionLabel}`}
                </h2>
                {moduleData?.valuationTcUsed ? (
                  <span className="text-[11px] font-mono text-slate-500">
                    {moduleData.valuationTcSource === 'cierre'
                      ? t.iglesia.tcCierreAplicado
                      : t.iglesia.tcActualAplicado}
                    : <strong className="text-slate-700">{formatRate(moduleData.valuationTcUsed, lang)}</strong>
                  </span>
                ) : null}
              </div>
              <div className="rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
                <StickyTableContainer maxHeightClass="max-h-[55vh]">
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
                            : r.highlightCredit
                              ? 'bg-emerald-50/30 font-medium'
                              : r.muted
                                ? 'text-slate-500'
                                : ''
                        }
                      >
                        <td
                          className={`py-2.5 px-3.5 ${
                            r.highlightCredit ? 'text-emerald-900' : 'text-slate-800'
                          }`}
                        >
                          <span>{r.label}</span>
                          {r.hint && (
                            <span className="block text-[10px] font-normal text-slate-500 mt-0.5">
                              {r.hint}
                            </span>
                          )}
                        </td>
                        <td
                          className={`py-2.5 px-3.5 text-right font-mono tabular-nums ${
                            r.highlightCredit
                              ? 'text-emerald-800 font-semibold'
                              : r.signed && (r.bs ?? 0) < -0.004
                                ? 'text-emerald-700'
                                : r.signed && (r.bs ?? 0) > 0.004
                                  ? 'text-amber-800'
                                  : 'text-slate-900'
                          }`}
                        >
                          {r.signed && r.bs !== null && r.bs !== undefined && r.bs > 0.004 ? '+' : ''}
                          {formatAmount(r.bs, lang)}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-emerald-800">
                          {r.signed && r.usd !== null && r.usd !== undefined && r.usd > 0.004 ? '+' : ''}
                          {formatAmount(r.usd, lang)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </StickyTableContainer>
              </div>
            </section>
          )}

          {isAllMode && consolidatedRows.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t.iglesia.resumenPorGestionTitle} ({consolidatedRows.length})
              </h2>
              <div className="rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        <th className="py-2 px-3 text-left whitespace-nowrap">{t.iglesia.gestionCol}</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">{t.iglesia.ingresosSujetos}</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">{t.iglesia.descuentosBase}</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">{t.iglesia.baseCol}</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">{t.iglesia.deboEntregar}</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">{t.iglesia.reconocidoCol}</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">{t.iglesia.entregado}</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">{t.iglesia.transferidoCol}</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">{t.iglesia.ajustesCol}</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">{t.iglesia.pendiente} Bs</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">{t.iglesia.saldoFavorCol}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {consolidatedRows.map((row) => (
                        <tr key={row.gestionId} className="hover:bg-slate-50/70">
                          <td className="py-1.5 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                            {row.anio ?? formatGestionLabel(row.gestionId)}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {formatAmount(row.ingresosSujetosBs, lang)}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {formatAmount(row.descuentosBaseBs, lang)}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {formatAmount(row.baseCalculoBs, lang)}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                            {formatAmount(row.deboEntregarBs, lang)}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {formatAmount(row.reconocidoHistoricoBs, lang)}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {formatAmount(row.entregadoBs, lang)}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {formatAmount(row.transferidoPasivoBs, lang)}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {row.ajusteGestionesAnterioresBs > 0.004 ? '+' : ''}
                            {formatAmount(row.ajusteGestionesAnterioresBs, lang)}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                            {formatAmount(row.pendienteBs, lang)}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                            {formatAmount(row.saldoFavorBs ?? 0, lang)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {obligations.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t.iglesia.obligacionesPendientes} ({obligations.length})
              </h2>
              <div className="rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
                <StickyTableContainer maxHeightClass="max-h-[55vh]">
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
                        const recognizedBs =
                          obl.reconocidoBs ??
                          obl.montoBs ??
                          (obl.pendienteBs !== null && obl.pendienteBs !== undefined
                            ? round2((obl.pagadoBs ?? 0) + obl.pendienteBs)
                            : obl.calculadoBs ?? null);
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
                              {formatAmount(recognizedBs, lang)}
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
                </StickyTableContainer>
              </div>
            </section>
          )}

          {records.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t.iglesia.historialTitle} ({records.length})
              </h2>
              <div className="rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
                <StickyTableContainer maxHeightClass="max-h-[55vh]">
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
                </StickyTableContainer>
              </div>
            </section>
          )}
        </>
      )}

      {payModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => {
            if (!paying) setPayModalOpen(false);
          }}
        >
          <div
            className="w-full max-w-md rounded-t-[20px] sm:rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden pb-safe"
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
