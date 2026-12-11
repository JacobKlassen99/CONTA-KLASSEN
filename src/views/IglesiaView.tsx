import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Banknote, CheckCircle2, RefreshCw } from 'lucide-react';
import { AccountCombobox } from '../components/AccountCombobox';
import { EmptyStateBox, ErrorStateBox } from '../components/StateFeedback';
import {
  AdaptiveModal,
  InfoIconButton,
  LiquidGlassIcon,
  ResponsiveExportBar,
  SegmentedControl,
  StickyTableContainer,
} from '../components/ui/AppleUI';
import { useViewport } from '../hooks/useViewport';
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
  highlightPaid?: boolean;
}

export const IglesiaView: React.FC<IglesiaViewProps> = ({
  selectedGestion,
  activeGestion,
  accounts,
  defaultTc,
  tcFecha,
}) => {
  const { t, lang } = useI18n();
  const { isMobile } = useViewport();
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

    // Consolidated "Todas las gestiones" summary — simplified, no internal 10% base breakdown
    if (isAllMode) {
      const ajusteTotalBs = summary.ajusteGestionesAnterioresBs ?? 0;
      const ajusteTotalUsd = summary.ajusteGestionesAnterioresUsd ?? 0;
      const saldoFavorTotalBs = summary.saldoFavorBs ?? 0;
      const saldoFavorTotalUsd = summary.saldoFavorUsd ?? 0;

      const rows: SummaryRowSpec[] = [
        {
          key: 'obligacionesGeneradas',
          label: t.iglesia.deboEntregar,
          bs: summary.deboEntregarBs ?? summary.diezmoCalculadoBs,
          usd: summary.deboEntregarUsd ?? summary.diezmoCalculadoUsd,
        },
        {
          key: 'pagosEfectuados',
          label: t.iglesia.entregado,
          bs: summary.pagadoEfectivoBs ?? summary.entregadoBs ?? 0,
          usd: summary.pagadoEfectivoUsd ?? summary.entregadoUsd ?? 0,
          highlightPaid: true,
        },
      ];

      if (Math.abs(ajusteTotalBs) >= 0.005 || Math.abs(ajusteTotalUsd) >= 0.005) {
        rows.push({
          key: 'ajustesTotal',
          label: t.iglesia.ajustesTotal,
          bs: ajusteTotalBs,
          usd: ajusteTotalUsd,
          signed: true,
        });
      }

      if (saldoFavorTotalBs >= 0.005 || saldoFavorTotalUsd >= 0.005) {
        rows.push({
          key: 'saldoFavor',
          label: t.iglesia.saldoFavor,
          bs: saldoFavorTotalBs,
          usd: saldoFavorTotalUsd,
          highlightCredit: true,
        });
      }

      rows.push({
        key: 'pendienteTotalActual',
        label: t.iglesia.pendiente,
        bs: summary.pendienteTotalBs ?? moduleData?.totalPendienteBs ?? 0,
        usd: summary.pendienteTotalUsd ?? moduleData?.totalPendienteUsd ?? 0,
        bold: true,
      });

      return rows;
    }

    // Simplified single-gestion summary: Debo entregar, Entregado, Pendiente (+ real adjustments/credits if non-zero)
    const rows: SummaryRowSpec[] = [
      {
        key: 'deboEntregar',
        label: t.iglesia.deboEntregar,
        bs: summary.deboEntregarBs ?? summary.diezmoCalculadoBs ?? summary.calculadoHistoricoBs,
        usd: summary.deboEntregarUsd ?? summary.diezmoCalculadoUsd ?? summary.calculadoHistoricoUsd,
      },
      {
        key: 'entregado',
        label: t.iglesia.entregado,
        bs: summary.pagadoEfectivoBs ?? summary.entregadoBs ?? summary.aportadoBs ?? 0,
        usd: summary.pagadoEfectivoUsd ?? summary.entregadoUsd ?? summary.aportadoUsd ?? 0,
        highlightPaid: true,
      },
    ];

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

    const saldoFavorBs = summary.saldoFavorBs ?? 0;
    const saldoFavorUsd = summary.saldoFavorUsd ?? 0;
    if (saldoFavorBs >= 0.005 || saldoFavorUsd >= 0.005) {
      rows.push({
        key: 'saldoFavor',
        label: t.iglesia.saldoFavor,
        bs: saldoFavorBs,
        usd: saldoFavorUsd,
        highlightCredit: true,
      });
    }

    rows.push({
      key: 'pendienteGestionRow',
      label: t.iglesia.pendiente,
      bs: summary.quedaPorEntregarBs ?? summary.pendienteBs ?? 0,
      usd: summary.quedaPorEntregarUsd ?? summary.pendienteUsd ?? 0,
      bold: true,
    });

    return rows;
  }, [summary, isAllMode, moduleData, t]);

  // Filter out internal 10% income/discount calculation lines from the visible UI history
  const visibleRecords = useMemo(
    () =>
      records.filter(
        (rec) => rec.categoria !== 'ingreso_sujeto' && rec.categoria !== 'descuento_base'
      ),
    [records]
  );

  const consolidatedHasSaldoFavor = useMemo(
    () => consolidatedRows.some((r) => (r.saldoFavorBs ?? 0) >= 0.005),
    [consolidatedRows]
  );

  const verificationInfoText = useMemo(() => {
    const parts: string[] = [];
    if (moduleData?.lastVerifiedAt) {
      parts.push(
        t.iglesia.ultimaVerificacion.replace(
          '{fecha}',
          formatVerifiedTimestamp(moduleData.lastVerifiedAt, lang) || moduleData.lastVerifiedAt
        )
      );
    } else {
      parts.push(t.iglesia.datosLocalesHint);
    }
    if (isPendingBgSync || (verificationPendingUpdate && !checkingServer && !syncingOfficial)) {
      parts.push(t.iglesia.pendienteActualizacion);
    } else if (moduleData?.validation === 'official_fallback') {
      parts.push(t.reportes.validationOfficial);
    } else if (moduleData?.validation === 'pending_validation' && !checkingServer && !syncingOfficial) {
      parts.push(t.reportes.validationPending);
    }
    return parts.join(' · ');
  }, [
    moduleData?.lastVerifiedAt,
    moduleData?.validation,
    isPendingBgSync,
    verificationPendingUpdate,
    checkingServer,
    syncingOfficial,
    lang,
    t,
  ]);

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
    <div className="max-w-5xl space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1">
            <h1 className="text-[20px] sm:text-xl font-bold tracking-tight text-slate-900">
              {t.iglesia.title}
            </h1>
            <InfoIconButton
              title={t.iglesia.estadoVerificacionTitle}
              description={verificationInfoText}
            />
          </div>
          {(isPendingBgSync ||
            (verificationPendingUpdate && !checkingServer && !syncingOfficial)) && (
            <p className="mt-0.5 text-[11px] font-semibold text-[#B26E06]">
              {t.iglesia.pendienteActualizacion}
            </p>
          )}
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          {(hasCurrentGestionPending || hasPriorObligations) && (
            <button
              type="button"
              onClick={() => openPayModal()}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#009B70] px-3.5 py-2 min-h-[38px] text-xs font-semibold text-white hover:bg-[#006B52] active:scale-[0.98] transition-all cursor-pointer shadow-[0_2px_6px_rgba(0,155,112,0.22)]"
            >
              <Banknote className="h-3.5 w-3.5" />
              <span>{t.iglesia.registrarPago}</span>
            </button>
          )}
          {moduleData && (
            <ResponsiveExportBar
              onExportExcel={async () => {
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
              onExcelError={(msg) => setExportError(msg)}
              buildPrintSource={() => ({
                reportId: 'iglesia',
                moduleData,
                records,
                gestion: selectedGestion || '',
                tcValor: defaultTc,
                tcFecha,
              })}
            />
          )}
          <button
            type="button"
            onClick={() => void handleVerifyServer()}
            disabled={checkingServer}
            title={t.iglesia.consultarServidor}
            aria-label={t.iglesia.consultarServidor}
            className="inline-flex items-center justify-center rounded-xl p-1 min-h-[38px] min-w-[38px] border border-slate-200/85 bg-white hover:bg-slate-50 active:scale-[0.96] transition-all cursor-pointer disabled:opacity-50 shadow-[0_1px_2px_rgba(15,23,42,0.04)] shrink-0"
          >
            <LiquidGlassIcon
              icon={RefreshCw}
              tone="amber"
              size="sm"
              iconClassName={checkingServer ? 'animate-spin' : ''}
            />
          </button>
        </div>
      </div>

      {exportError && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
          <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0" />
          <span>{exportError}</span>
        </div>
      )}

      {successNotice && (
        <div className="flex items-center gap-2 rounded-xl border border-[#009B70]/25 bg-[#E5F5ED] px-3.5 py-2.5 text-xs font-medium text-[#006B52]">
          <CheckCircle2 className="h-4 w-4 text-[#009B70] shrink-0" />
          <span>{successNotice}</span>
        </div>
      )}

      {serverError && <ErrorStateBox message={serverError} onRetry={() => void handleVerifyServer()} />}

      {/* Main Executive Summary: Single grouped white card + Prominent soft-gold Total Pending card */}
      {showPendingBreakdown && moduleData && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch">
          <div className="lg:col-span-7 rounded-[20px] ck-surface divide-y divide-slate-100 overflow-hidden flex flex-col justify-center">
            {isViewingDifferentHistoricalYear && (
              <div className="px-4 sm:px-5 py-3.5 flex items-baseline justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-[11.5px] font-semibold text-slate-500">
                    {t.iglesia.pendienteGestionAnio.replace('{anio}', summaryGestionLabel)}
                  </p>
                  <p className="mt-0.5 text-[18px] font-bold tabular-nums text-slate-900">
                    {formatAmount(moduleData.selectedGestionPendingBs ?? 0, lang)}{' '}
                    <span className="text-xs font-semibold text-slate-500">Bs</span>
                  </p>
                </div>
                {moduleData.selectedGestionPendingUsd !== null &&
                  moduleData.selectedGestionPendingUsd !== undefined && (
                    <div className="text-right shrink-0">
                      <p className="text-sm font-semibold tabular-nums text-[#006B52]">
                        {formatAmount(moduleData.selectedGestionPendingUsd, lang)}{' '}
                        <span className="text-[11px] font-medium">USD</span>
                      </p>
                      {moduleData.valuationTcUsed ? (
                        <p className="text-[10.5px] tabular-nums text-slate-400">
                          TC {formatRate(moduleData.valuationTcUsed, lang)}
                        </p>
                      ) : null}
                    </div>
                  )}
              </div>
            )}

            <div className="px-4 sm:px-5 py-3.5 flex items-baseline justify-between gap-4">
              <div className="min-w-0">
                <p className="text-[11.5px] font-semibold text-slate-500">
                  {t.iglesia.pasivoHistoricoHasta.replace('{anio}', String(cutoffYear))}
                </p>
                <p className="mt-0.5 text-[18px] sm:text-[19px] font-bold tabular-nums text-slate-900">
                  {formatAmount(moduleData.saldoHistoricoBs, lang)}{' '}
                  <span className="text-xs font-semibold text-slate-500">Bs</span>
                </p>
              </div>
              {moduleData.saldoHistoricoUsd !== null && (
                <p className="text-sm sm:text-[15px] font-semibold tabular-nums text-[#006B52] shrink-0">
                  {formatAmount(moduleData.saldoHistoricoUsd, lang)}{' '}
                  <span className="text-[11px] font-medium">USD</span>
                </p>
              )}
            </div>

            <div className="px-4 sm:px-5 py-3.5 flex items-baseline justify-between gap-4">
              <div className="min-w-0">
                <p className="text-[11.5px] font-semibold text-slate-500">
                  {operationalGestionLabel
                    ? t.iglesia.pendienteGestionAnio.replace('{anio}', operationalGestionLabel)
                    : t.iglesia.pendienteGestion}
                </p>
                <p className="mt-0.5 text-[18px] sm:text-[19px] font-bold tabular-nums text-slate-900">
                  {formatAmount(moduleData.pendienteGestionBs, lang)}{' '}
                  <span className="text-xs font-semibold text-slate-500">Bs</span>
                </p>
                {moduleData.saldoFavorGestionBs !== null &&
                  moduleData.saldoFavorGestionBs !== undefined &&
                  moduleData.saldoFavorGestionBs >= 0.005 && (
                    <p className="mt-1 text-[11px] font-semibold text-[#006B52]">
                      {t.iglesia.saldoFavor}:{' '}
                      <span className="tabular-nums font-bold">
                        {formatAmount(moduleData.saldoFavorGestionBs, lang)} Bs
                      </span>
                    </p>
                  )}
              </div>
              {moduleData.pendienteGestionUsd !== null && (
                <p className="text-sm sm:text-[15px] font-semibold tabular-nums text-[#006B52] shrink-0">
                  {formatAmount(moduleData.pendienteGestionUsd, lang)}{' '}
                  <span className="text-[11px] font-medium">USD</span>
                </p>
              )}
            </div>
          </div>

          <div className="lg:col-span-5 rounded-[20px] border border-[#E89B19]/40 bg-gradient-to-br from-[#FFF9EE] via-[#FFFDF7] to-white shadow-[0_4px_16px_rgba(232,155,25,0.10)] px-5 py-4 sm:py-5 flex flex-col justify-center">
            <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#B26E06]">
              {t.iglesia.pendienteTotalActual}
            </p>
            <p className="mt-1.5 text-[24px] sm:text-[26px] font-extrabold tabular-nums tracking-tight text-slate-900 leading-tight">
              {formatAmount(moduleData.totalPendienteBs, lang)}{' '}
              <span className="text-sm font-bold text-[#B26E06]">Bs</span>
            </p>
            {moduleData.totalPendienteUsd !== null && (
              <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-[14px] font-bold tabular-nums text-[#B26E06]">
                  {formatAmount(moduleData.totalPendienteUsd, lang)}{' '}
                  <span className="text-xs font-semibold">USD</span>
                </p>
                {moduleData.currentTcUsed ? (
                  <span className="text-[11px] font-medium tabular-nums text-amber-900/65">
                    {t.iglesia.tcActualAplicado} {formatRate(moduleData.currentTcUsed, lang)}
                  </span>
                ) : null}
              </div>
            )}
          </div>
        </div>
      )}

      {!hasValues && obligations.length === 0 && visibleRecords.length === 0 ? (
        <EmptyStateBox title={t.iglesia.emptyTitle} description={t.iglesia.emptyDesc} />
      ) : (
        <>
          {/* Simplified Selected Gestion Table (Debo entregar / Entregado / Pendiente) */}
          {hasValues && (
            <section className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                <h2 className="text-xs font-bold uppercase tracking-wide text-slate-600">
                  {isAllMode
                    ? t.iglesia.todasConsolidadoTitle
                    : `${t.iglesia.gestionSeleccionada} · ${summaryGestionLabel}`}
                </h2>
                {moduleData?.valuationTcUsed ? (
                  <span className="text-[11px] tabular-nums text-slate-500">
                    {moduleData.valuationTcSource === 'cierre'
                      ? t.iglesia.tcCierreAplicado
                      : t.iglesia.tcActualAplicado}
                    : <strong className="text-slate-800">{formatRate(moduleData.valuationTcUsed, lang)}</strong>
                  </span>
                ) : null}
              </div>
              <div className="rounded-[20px] ck-surface overflow-hidden">
                <table className="w-full border-collapse text-[13px]">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-[#EFF4F2] text-[11px] font-semibold text-slate-600">
                      <th className="py-2.5 px-4 text-left">{t.iglesia.conceptoCol}</th>
                      <th className="py-2.5 px-3 sm:px-4 text-right w-[108px] sm:w-40">Bs</th>
                      <th className="py-2.5 px-3 sm:px-4 text-right w-[96px] sm:w-40">USD</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summaryRows.map((r) => (
                      <tr
                        key={r.key}
                        className={
                          r.bold
                            ? 'bg-[#FFF9EE]/85 font-bold'
                            : r.highlightCredit
                              ? 'bg-[#E5F5ED]/55 font-medium'
                              : 'hover:bg-slate-50/60'
                        }
                      >
                        <td
                          className={`py-3 px-4 ${
                            r.highlightPaid || r.highlightCredit
                              ? 'text-[#006B52] font-semibold'
                              : r.bold
                                ? 'text-slate-900 font-bold'
                                : 'text-slate-800 font-medium'
                          }`}
                        >
                          <span className="leading-snug block">{r.label}</span>
                        </td>
                        <td
                          className={`py-3 px-3 sm:px-4 text-right tabular-nums whitespace-nowrap ${
                            r.highlightPaid || r.highlightCredit
                              ? 'text-[#006B52] font-semibold'
                              : r.bold
                                ? 'text-[#B26E06] font-bold'
                                : r.signed && (r.bs ?? 0) < -0.004
                                  ? 'text-[#006B52] font-semibold'
                                  : r.signed && (r.bs ?? 0) > 0.004
                                    ? 'text-[#B26E06] font-semibold'
                                    : 'text-slate-900 font-semibold'
                          }`}
                        >
                          {r.signed && r.bs !== null && r.bs !== undefined && r.bs > 0.004 ? '+' : ''}
                          {formatAmount(r.bs, lang)}
                        </td>
                        <td
                          className={`py-3 px-3 sm:px-4 text-right tabular-nums whitespace-nowrap ${
                            r.bold
                              ? 'text-[#B26E06] font-bold'
                              : r.highlightPaid || r.highlightCredit
                                ? 'text-[#006B52] font-semibold'
                                : 'text-slate-700 font-medium'
                          }`}
                        >
                          {r.signed && r.usd !== null && r.usd !== undefined && r.usd > 0.004 ? '+' : ''}
                          {formatAmount(r.usd, lang)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Consolidated Per-Gestion Overview (simplified — no internal ingresos sujetos / descuentos / base) */}
          {isAllMode && consolidatedRows.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-xs font-bold uppercase tracking-wide text-slate-600 px-0.5">
                {t.iglesia.resumenPorGestionTitle} ({consolidatedRows.length})
              </h2>

              {/* Desktop Table */}
              <div className="hidden md:block rounded-[20px] ck-surface overflow-hidden">
                <StickyTableContainer maxHeightClass="max-h-[55vh]">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-[#EFF4F2] text-[11px] font-semibold text-slate-600">
                        <th className="py-2.5 px-4 text-left whitespace-nowrap">{t.iglesia.gestionCol}</th>
                        <th className="py-2.5 px-4 text-right whitespace-nowrap">{t.iglesia.deboEntregar}</th>
                        <th className="py-2.5 px-4 text-right whitespace-nowrap">{t.iglesia.entregado}</th>
                        <th className="py-2.5 px-4 text-right whitespace-nowrap">{t.iglesia.pendiente} Bs</th>
                        {consolidatedHasSaldoFavor && (
                          <th className="py-2.5 px-4 text-right whitespace-nowrap">{t.iglesia.saldoFavorCol}</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {consolidatedRows.map((row) => (
                        <tr key={row.gestionId} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4 font-bold tabular-nums text-slate-900 whitespace-nowrap">
                            {row.anio ?? formatGestionLabel(row.gestionId)}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-slate-900 font-medium whitespace-nowrap">
                            {formatAmount(row.deboEntregarBs, lang)}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-[#006B52] font-medium whitespace-nowrap">
                            {formatAmount(row.entregadoBs, lang)}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums font-bold text-[#B26E06] whitespace-nowrap">
                            {formatAmount(row.pendienteBs, lang)}
                          </td>
                          {consolidatedHasSaldoFavor && (
                            <td className="py-2.5 px-4 text-right tabular-nums font-semibold text-[#006B52] whitespace-nowrap">
                              {formatAmount(row.saldoFavorBs ?? 0, lang)}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </StickyTableContainer>
              </div>

              {/* Mobile Compact Cards (Zero Horizontal Scroll) */}
              <div className="md:hidden space-y-2">
                {consolidatedRows.map((row) => (
                  <div key={`m-${row.gestionId}`} className="rounded-[18px] ck-surface p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold tabular-nums text-slate-900">
                        {row.anio ?? formatGestionLabel(row.gestionId)}
                      </span>
                      <span className="text-xs font-bold tabular-nums text-[#B26E06]">
                        {t.iglesia.pendiente}: {formatAmount(row.pendienteBs, lang)} Bs
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100 text-xs">
                      <div>
                        <span className="block text-[11px] text-slate-500">{t.iglesia.deboEntregar}</span>
                        <span className="font-semibold tabular-nums text-slate-900">
                          {formatAmount(row.deboEntregarBs, lang)} Bs
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="block text-[11px] text-slate-500">{t.iglesia.entregado}</span>
                        <span className="font-semibold tabular-nums text-[#006B52]">
                          {formatAmount(row.entregadoBs, lang)} Bs
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Gestiones anteriores — Clean White Rounded Cards with hairline dividers */}
          {obligations.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wide text-slate-600 px-0.5">
                {t.iglesia.gestionesAnteriores} ({obligations.length})
              </h2>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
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
                    <div
                      key={rowKey}
                      className="rounded-[20px] ck-surface overflow-hidden divide-y divide-slate-100 flex flex-col justify-between"
                    >
                      <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                        <h3 className="text-[14px] font-bold text-slate-900 truncate">{label}</h3>
                        {canPay && (
                          <button
                            type="button"
                            onClick={() => openPayModal(obl)}
                            className="no-print inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#009B70] px-3 py-1.5 min-h-[34px] text-xs font-semibold text-white hover:bg-[#006B52] active:scale-[0.98] transition-all cursor-pointer shrink-0 shadow-[0_1px_4px_rgba(0,155,112,0.22)]"
                          >
                            <Banknote className="h-3.5 w-3.5" />
                            <span>{t.iglesia.registrarPago}</span>
                          </button>
                        )}
                      </div>

                      <div className="px-4 py-3 grid grid-cols-3 gap-2.5 bg-white">
                        <div className="min-w-0">
                          <span className="block text-[11px] font-medium text-slate-500 truncate">
                            {t.iglesia.reconocidoCol}
                          </span>
                          <span className="mt-0.5 block text-[13px] font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                            {formatAmount(recognizedBs, lang)} Bs
                          </span>
                        </div>
                        <div className="min-w-0">
                          <span className="block text-[11px] font-medium text-slate-500 truncate">
                            {t.iglesia.entregado}
                          </span>
                          <span className="mt-0.5 block text-[13px] font-semibold tabular-nums text-[#006B52] whitespace-nowrap">
                            {formatAmount(obl.pagadoBs ?? 0, lang)} Bs
                          </span>
                        </div>
                        <div className="min-w-0 text-right">
                          <span className="block text-[11px] font-medium text-slate-500 truncate">
                            {t.iglesia.pendiente}
                          </span>
                          <span className="mt-0.5 block text-[13.5px] font-bold tabular-nums text-[#B26E06] whitespace-nowrap">
                            {formatAmount(obl.pendienteBs ?? obl.montoBs, lang)} Bs
                          </span>
                          <span className="block text-[11px] font-semibold tabular-nums text-[#006B52] whitespace-nowrap">
                            {formatAmount(pendingUsdDisplay, lang)} USD
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Historial de pagos / registros (internal 10% income/discount rows excluded) */}
          {visibleRecords.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-xs font-bold uppercase tracking-wide text-slate-600 px-0.5">
                {t.iglesia.historialTitle} ({visibleRecords.length})
              </h2>

              {/* Desktop Table */}
              <div className="hidden md:block rounded-[20px] ck-surface overflow-hidden">
                <StickyTableContainer maxHeightClass="max-h-[48vh]">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-[#EFF4F2] text-[11px] font-semibold text-slate-600">
                        <th className="py-2.5 px-3.5 text-left">{t.iglesia.fecha}</th>
                        <th className="py-2.5 px-3.5 text-left">{t.iglesia.categoria}</th>
                        <th className="py-2.5 px-3.5 text-left">{t.iglesia.periodo}</th>
                        <th className="py-2.5 px-3.5 text-right">Bs</th>
                        <th className="py-2.5 px-3.5 text-right">USD</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {visibleRecords.map((rec, idx) => {
                        const catKey = rec.categoria || 'otro';
                        return (
                          <tr key={rec.id ? `${rec.id}-${idx}` : `rec-${idx}`} className="hover:bg-slate-50/60">
                            <td className="py-2.5 px-3.5 tabular-nums text-slate-600 whitespace-nowrap">
                              {formatDateDisplay(rec.fecha)}
                            </td>
                            <td className="py-2.5 px-3.5 text-slate-700 whitespace-nowrap">
                              {t.iglesia.categorias[catKey] ?? t.iglesia.categorias.otro}
                              {rec.gestionOrigen ? ` (${rec.gestionOrigen})` : ''}
                            </td>
                            <td className="py-2.5 px-3.5 text-slate-800 max-w-[280px] truncate">
                              {rec.concepto || rec.glosa || rec.tipo || t.common.noData}
                            </td>
                            <td className="py-2.5 px-3.5 text-right tabular-nums text-slate-900 font-medium whitespace-nowrap">
                              {formatAmount(rec.montoBs ?? rec.baseBs, lang)}
                            </td>
                            <td className="py-2.5 px-3.5 text-right tabular-nums text-[#006B52] whitespace-nowrap">
                              {formatAmount(rec.montoUsd ?? rec.baseUsd, lang)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </StickyTableContainer>
              </div>

              {/* Mobile Compact Cards (Zero Horizontal Scroll) */}
              <div className="md:hidden rounded-[20px] ck-surface divide-y divide-slate-100 overflow-hidden">
                {visibleRecords.map((rec, idx) => {
                  const catKey = rec.categoria || 'otro';
                  return (
                    <div key={`m-rec-${rec.id || idx}-${idx}`} className="p-3.5 space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="tabular-nums text-slate-500">
                          {formatDateDisplay(rec.fecha)}
                        </span>
                        <span className="font-semibold text-[#B26E06] truncate">
                          {t.iglesia.categorias[catKey] ?? t.iglesia.categorias.otro}
                          {rec.gestionOrigen ? ` (${rec.gestionOrigen})` : ''}
                        </span>
                      </div>
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-medium text-slate-900 break-words flex-1">
                          {rec.concepto || rec.glosa || rec.tipo || t.common.noData}
                        </p>
                        <div className="text-right shrink-0">
                          <p className="text-xs font-bold tabular-nums text-slate-900">
                            {formatAmount(rec.montoBs ?? rec.baseBs, lang)} Bs
                          </p>
                          <p className="text-[11px] tabular-nums text-[#006B52]">
                            {formatAmount(rec.montoUsd ?? rec.baseUsd, lang)} USD
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}

      {/* Payment Modal — Modern CONTA KLASSEN iOS 27 / macOS styling */}
      <AdaptiveModal
        open={payModalOpen}
        onClose={() => {
          if (!paying) setPayModalOpen(false);
        }}
        disableClose={paying}
        headerIcon={<LiquidGlassIcon icon={Banknote} tone="emerald" size="md" />}
        title={t.iglesia.modalTitle}
        headerTitleExtra={
          <InfoIconButton
            title={t.iglesia.infoPagoTitle}
            description={payMode === 'current' ? t.iglesia.modalHintCurrent : t.iglesia.modalHint}
          />
        }
        maxWidthClass="sm:max-w-lg"
        footerClassName={
          isMobile
            ? 'px-4 py-3 border-t border-slate-200/80 bg-[#F7FAF8] shrink-0'
            : undefined
        }
        footer={
          isMobile ? (
            <button
              type="submit"
              form="iglesia-pay-form"
              disabled={paying || (payMode === 'current' && !iglesiaExpenseAccount)}
              className="w-full rounded-xl bg-[#009B70] px-4 min-h-[44px] text-[14px] font-semibold text-white hover:bg-[#006B52] disabled:opacity-50 cursor-pointer transition-colors"
            >
              {paying
                ? t.iglesia.pagando
                : payPreviewWarnings.length > 0
                  ? t.forms.confirmarConAdvertencias
                  : t.iglesia.confirmarPago}
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={paying}
                onClick={() => setPayModalOpen(false)}
                className="rounded-xl border border-slate-200 bg-white px-4 min-h-[38px] text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {t.forms.cancelar}
              </button>
              <button
                type="submit"
                form="iglesia-pay-form"
                disabled={paying || (payMode === 'current' && !iglesiaExpenseAccount)}
                className="rounded-xl bg-[#009B70] px-4 min-h-[38px] text-xs font-semibold text-white hover:bg-[#006B52] disabled:opacity-50 cursor-pointer transition-colors"
              >
                {paying
                  ? t.iglesia.pagando
                  : payPreviewWarnings.length > 0
                    ? t.forms.confirmarConAdvertencias
                    : t.iglesia.confirmarPago}
              </button>
            </>
          )
        }
      >
        <form
          id="iglesia-pay-form"
          onSubmit={(e) => void handleSubmitPay(e)}
          className="space-y-3.5"
        >
          {/* Destination selector */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              {t.iglesia.tipoPago}
            </label>
            <div className="grid grid-cols-2 rounded-xl border border-slate-200/90 bg-[#E8EEEC] p-0.5 gap-0.5">
              <button
                type="button"
                disabled={paying || !hasCurrentGestionPending}
                onClick={() => handleChangePayMode('current')}
                className={`rounded-[9px] py-2 px-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                  payMode === 'current'
                    ? 'bg-white text-[#006B52] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.iglesia.pagarGestionActual}
              </button>
              <button
                type="button"
                disabled={paying || !hasPriorObligations}
                onClick={() => handleChangePayMode('obligations')}
                className={`rounded-[9px] py-2 px-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                  payMode === 'obligations'
                    ? 'bg-white text-[#006B52] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.iglesia.gestionesAnteriores}
              </button>
            </div>
          </div>

          {/* Selected Target Gestion / Obligation + Pending Balance */}
          {payMode === 'current' ? (
            <div className="rounded-xl border border-[#E89B19]/35 bg-[#FFF9EE]/80 px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-[#B26E06]">
                  {operationalGestionLabel
                    ? t.iglesia.pendienteGestionAnio.replace('{anio}', operationalGestionLabel)
                    : t.iglesia.pagarGestionActual}
                </p>
                <p
                  className={`text-xs mt-0.5 truncate ${
                    iglesiaExpenseAccount
                      ? 'font-semibold text-slate-900'
                      : 'font-semibold text-[#DC4545]'
                  }`}
                >
                  {iglesiaExpenseAccount
                    ? getAccountDisplayName(iglesiaExpenseAccount, lang)
                    : t.iglesia.errCuentaIglesiaNoEncontrada}
                </p>
              </div>
              <div className="text-right shrink-0">
                <p className="text-sm font-bold tabular-nums text-[#B26E06]">
                  {formatAmount(currentPendingBs, lang)} Bs
                </p>
                {payTcNum && payTcNum > 0 && (
                  <p className="text-[11px] font-semibold tabular-nums text-[#006B52]">
                    {formatAmount(round2(currentPendingBs / payTcNum), lang)} USD
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {t.iglesia.obligacionLabel}
                </label>
                <select
                  value={selectedObligationId}
                  onChange={(e) => handleChangeObligation(e.target.value)}
                  disabled={paying}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 min-h-[40px] sm:min-h-[38px] text-xs font-medium text-slate-900 focus:border-[#009B70] focus:ring-2 focus:ring-[#009B70]/15 focus:outline-none"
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

              {selectedPayObligation && (
                <div className="rounded-xl border border-[#E89B19]/35 bg-[#FFF9EE]/80 px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-700 truncate">
                    {formatObligationLabel(selectedPayObligation, selectedPayObligation.id)}
                  </span>
                  <span className="font-bold tabular-nums text-[#B26E06] shrink-0">
                    {t.iglesia.pendiente}:{' '}
                    {formatAmount(selectedPayObligation.pendienteBs ?? selectedPayObligation.montoBs, lang)} Bs
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Compact Fecha + TC on desktop, 2-col on mobile */}
          <div className="grid grid-cols-2 gap-3 sm:flex sm:items-end sm:gap-3">
            <div className="sm:w-[162px]">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                {t.forms.fecha}
              </label>
              <input
                type="date"
                value={payFecha}
                onChange={(e) => setPayFecha(e.target.value)}
                disabled={paying}
                className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 min-h-[40px] sm:min-h-[38px] text-xs tabular-nums text-slate-900 focus:border-[#009B70] focus:ring-2 focus:ring-[#009B70]/15 focus:outline-none"
              />
            </div>
            <div className="sm:w-[112px]">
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
                className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 min-h-[40px] sm:min-h-[38px] text-xs font-semibold tabular-nums text-right text-slate-900 focus:border-[#009B70] focus:ring-2 focus:ring-[#009B70]/15 focus:outline-none"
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
              <SegmentedControl<CurrencyCode>
                value={payMoneda}
                onChange={handleChangePayMoneda}
                disabled={paying}
                fullWidth
                size="sm"
                options={[
                  { value: 'Bs', label: 'Bs' },
                  { value: 'USD', label: 'USD' },
                ]}
              />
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
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 min-h-[40px] sm:min-h-[38px] text-xs font-semibold tabular-nums text-right text-slate-900 focus:border-[#009B70] focus:ring-2 focus:ring-[#009B70]/15 focus:outline-none"
              />
              {payEquivalentText && (
                <p className="mt-1 text-[11px] font-medium tabular-nums text-[#006B52] text-right">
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
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 min-h-[40px] sm:min-h-[38px] text-xs text-slate-900 focus:border-[#009B70] focus:ring-2 focus:ring-[#009B70]/15 focus:outline-none"
            />
          </div>

          {payPreviewWarnings.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900 space-y-1">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#E89B19]" />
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
            <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {payError}
            </p>
          )}
        </form>
      </AdaptiveModal>
    </div>
  );
};
