import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Info,
  Lock,
  LockOpen,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  AdaptiveModal,
  ContextMenuButton,
  LiquidGlassIcon,
  type ContextMenuItem,
} from './ui/AppleUI';
import { useI18n } from '../i18n/I18nContext';
import {
  computeAnnualResultsByGestionLocal,
  getLastHistoricalTcForGestionLocal,
  type HistoricalGestionTcLookup,
} from '../local/accountingEngine';
import {
  classifyGestionErrorCategory,
  formatDeleteConfirmationMessage,
  hasExistingGestionYear,
  suggestNextAvailableYear,
  translateBackendValidationMessage,
  type GestionErrorCategory,
} from '../local/gestionHelpers';
import { formatRateInput } from '../local/historicoHelpers';
import { useLocalDataVersion } from '../local/store';
import {
  confirmedMutations,
  fetchGestionClosePreview,
  isGestionTimeoutOrUncertainError,
  verifyGestionLifecycleAfterTimeout,
} from '../local/syncEngine';
import type {
  ExchangeRateInfo,
  GestionClosePreviewData,
  GestionItem,
} from '../types/accounting';
import {
  createRequestId,
  formatAmount,
  formatDateDisplay,
  formatGestionLabel,
  formatRate,
  toNullableNumber,
} from '../utils/format';

interface GestionesSectionProps {
  gestiones: GestionItem[];
  activeGestion: string;
  tc: ExchangeRateInfo | null;
  onSelectGestion: (gestionId: string) => void;
  onGestionLifecycleComplete: (
    nextGestionId?: string,
    options?: { isReopen?: boolean }
  ) => void | Promise<void>;
  embedded?: boolean;
}

function isGestionClosed(g: GestionItem): boolean {
  if (g.cerrada === true) return true;
  const est = String(g.estado || '').trim().toUpperCase();
  return est === 'CERRADA' || est === 'CERRADO' || est === 'CLOSED';
}

function extractGestionSortYear(g: GestionItem): number {
  if (typeof g.anio === 'number' && Number.isFinite(g.anio)) return g.anio;
  const text = `${g.nombre || ''} ${g.id || ''}`;
  const m = text.match(/(20\d{2}|19\d{2})/);
  return m ? Number(m[1]) : 0;
}

function getGestionYearDisplay(g: GestionItem): string {
  if (typeof g.anio === 'number' && Number.isFinite(g.anio)) {
    return String(g.anio);
  }
  const lbl = formatGestionLabel(g);
  return lbl || g.id;
}

export const GestionesSection: React.FC<GestionesSectionProps> = ({
  gestiones,
  activeGestion,
  tc,
  onSelectGestion,
  onGestionLifecycleComplete,
  embedded = false,
}) => {
  const { t, lang } = useI18n();
  const localVersion = useLocalDataVersion();

  const [annualResults, setAnnualResults] = useState<
    Record<string, { resultadoBs: number; resultadoUsd: number; tcUtilizado: number | null }>
  >({});
  const [sectionFeedback, setSectionFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Close review modal state
  const [closingGestion, setClosingGestion] = useState<GestionItem | null>(null);
  const [tcInputText, setTcInputText] = useState('');
  const [tcUserEdited, setTcUserEdited] = useState(false);
  const [contabilizarDiferencias, setContabilizarDiferencias] = useState(true);
  const [historicalTcLookup, setHistoricalTcLookup] = useState<HistoricalGestionTcLookup | null>(null);
  const [historicalTcLoading, setHistoricalTcLoading] = useState(false);
  const [previewData, setPreviewData] = useState<GestionClosePreviewData | null>(null);
  const [previewSignature, setPreviewSignature] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<{ message: string; category: GestionErrorCategory | null } | null>(null);
  const [closeConfirmed, setCloseConfirmed] = useState(false);
  const [closeExecuting, setCloseExecuting] = useState(false);
  const [closeVerifyingTimeout, setCloseVerifyingTimeout] = useState(false);
  const [closePendingConfirmation, setClosePendingConfirmation] = useState(false);
  const [closeError, setCloseError] = useState<{ message: string; category: GestionErrorCategory | null } | null>(null);
  const previewSeqRef = useRef(0);
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewCacheRef = useRef<Map<string, GestionClosePreviewData>>(new Map());
  const openModalSeqRef = useRef(0);
  const closeRequestIdRef = useRef(createRequestId('gclose'));
  const closeInFlightRef = useRef(false);

  // Reopen confirmation modal state
  const [reopeningGestion, setReopeningGestion] = useState<GestionItem | null>(null);
  const [reopenConfirmed, setReopenConfirmed] = useState(false);
  const [reopenExecuting, setReopenExecuting] = useState(false);
  const [reopenVerifyingTimeout, setReopenVerifyingTimeout] = useState(false);
  const [reopenPendingConfirmation, setReopenPendingConfirmation] = useState(false);
  const [reopenError, setReopenError] = useState<{ message: string; category: GestionErrorCategory | null } | null>(null);
  const [reopenImpediments, setReopenImpediments] = useState<string[]>([]);
  const reopenRequestIdRef = useRef(createRequestId('greopen'));
  const reopenInFlightRef = useRef(false);

  // Delete confirmation modal state
  const [deletingGestion, setDeletingGestion] = useState<GestionItem | null>(null);
  const [deleteExecuting, setDeleteExecuting] = useState(false);
  const [deleteVerifyingTimeout, setDeleteVerifyingTimeout] = useState(false);
  const [deletePendingConfirmation, setDeletePendingConfirmation] = useState(false);
  const [deleteError, setDeleteError] = useState<{ message: string; category: GestionErrorCategory | null } | null>(null);
  const deleteRequestIdRef = useRef(createRequestId('gdel'));
  const deleteInFlightRef = useRef(false);

  // Create fiscal year modal state
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createYearText, setCreateYearText] = useState('');
  const [createExecuting, setCreateExecuting] = useState(false);
  const [createVerifyingTimeout, setCreateVerifyingTimeout] = useState(false);
  const [createPendingConfirmation, setCreatePendingConfirmation] = useState(false);
  const [createError, setCreateError] = useState<{ message: string; category: GestionErrorCategory | null } | null>(null);
  const createRequestIdRef = useRef(createRequestId('gcreate'));
  const createInFlightRef = useRef(false);

  const getErrorCategoryLabel = useCallback(
    (category: GestionErrorCategory | null): string | null => {
      if (!category) return null;
      switch (category) {
        case 'registros_asociados':
          return t.gestiones.errCatRegistrosAsociados;
        case 'gestion_anterior_abierta':
          return t.gestiones.errCatGestionAnteriorAbierta;
        case 'gestion_posterior_cerrada':
          return t.gestiones.errCatGestionPosteriorCerrada;
        case 'tc_requerido':
          return t.gestiones.errCatTcRequerido;
        case 'pendientes_recurrentes':
          return t.gestiones.errCatPendientesRecurrentes;
        case 'descuadre_contable':
          return t.gestiones.errCatDescuadreContable;
        case 'error_conexion':
          return t.gestiones.errCatErrorConexion;
        case 'pendiente_confirmacion':
          return t.gestiones.errCatPendienteConfirmacion;
        default:
          return null;
      }
    },
    [t.gestiones]
  );

  const gestionesSignature = useMemo(
    () =>
      gestiones
        .map((g) => `${g.id}:${g.cerrada ? 1 : 0}:${g.resultadoAnualBs ?? ''}:${g.tcCierre ?? ''}`)
        .join('|'),
    [gestiones]
  );

  // Compute annual results per fiscal year locally for instant display
  useEffect(() => {
    let active = true;
    computeAnnualResultsByGestionLocal(tc?.valor ?? null)
      .then((res) => {
        if (active) setAnnualResults(res);
      })
      .catch(() => {
        if (active) setAnnualResults({});
      });
    return () => {
      active = false;
    };
  }, [tc?.valor, localVersion, gestionesSignature]);

  // Abort any pending preview call on unmount
  useEffect(() => {
    return () => {
      previewAbortRef.current?.abort();
    };
  }, []);

  // Sort fiscal years newest first
  const sortedGestiones = useMemo(() => {
    return [...gestiones].sort((a, b) => {
      const ya = extractGestionSortYear(a);
      const yb = extractGestionSortYear(b);
      if (ya !== yb) return yb - ya;
      return b.id.localeCompare(a.id);
    });
  }, [gestiones]);

  // Modal Escape key handling
  useEffect(() => {
    if (!closingGestion && !reopeningGestion && !deletingGestion && !createModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (createModalOpen && !createExecuting && !createVerifyingTimeout) {
        setCreateModalOpen(false);
      } else if (closingGestion && !closeExecuting && !closeVerifyingTimeout) {
        previewAbortRef.current?.abort();
        setClosingGestion(null);
      } else if (reopeningGestion && !reopenExecuting && !reopenVerifyingTimeout) {
        setReopeningGestion(null);
      } else if (deletingGestion && !deleteExecuting && !deleteVerifyingTimeout) {
        setDeletingGestion(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    createModalOpen,
    createExecuting,
    createVerifyingTimeout,
    closingGestion,
    closeExecuting,
    closeVerifyingTimeout,
    reopeningGestion,
    reopenExecuting,
    reopenVerifyingTimeout,
    deletingGestion,
    deleteExecuting,
    deleteVerifyingTimeout,
  ]);

  const buildPreviewSignature = (
    gestionId: string,
    tcVal: number,
    incluirDif: boolean
  ): string => `${gestionId}|${tcVal.toFixed(6)}|${incluirDif ? '1' : '0'}`;

  const runClosePreview = useCallback(
    async (gestion: GestionItem, tcVal: number, incluirDiferencias: boolean) => {
      const targetSig = buildPreviewSignature(gestion.id, tcVal, incluirDiferencias);
      const cacheKey = `${targetSig}|${localVersion}`;
      const cached = previewCacheRef.current.get(cacheKey);
      if (cached) {
        previewAbortRef.current?.abort();
        previewSeqRef.current += 1;
        setPreviewLoading(false);
        setPreviewError(null);
        setCloseError(null);
        setPreviewData(cached);
        setPreviewSignature(targetSig);
        return;
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setPreviewData(null);
        setPreviewSignature(null);
        setPreviewError({ message: t.gestiones.offlineNotice, category: 'error_conexion' });
        setPreviewLoading(false);
        return;
      }
      previewAbortRef.current?.abort();
      const controller = new AbortController();
      previewAbortRef.current = controller;

      const seq = ++previewSeqRef.current;
      setPreviewLoading(true);
      setPreviewError(null);
      setCloseError(null);

      const res = await fetchGestionClosePreview({
        gestionId: gestion.id,
        gestionNombre: gestion.nombre,
        tcCierre: tcVal,
        contabilizarDiferencias: incluirDiferencias,
        signal: controller.signal,
      });

      if (seq !== previewSeqRef.current || controller.signal.aborted) return;
      setPreviewLoading(false);

      if (!res.ok || !res.data) {
        if (res.code === 'ABORTED') return;
        setPreviewData(null);
        setPreviewSignature(null);
        setCloseConfirmed(false);
        const rawMessage = res.error || t.common.errorTitle;
        const message = translateBackendValidationMessage(rawMessage, res.code, lang);
        setPreviewError({
          message,
          category: classifyGestionErrorCategory(res.code, rawMessage),
        });
        return;
      }

      previewCacheRef.current.set(cacheKey, res.data);
      setPreviewData(res.data);
      setPreviewSignature(targetSig);
    },
    [t.gestiones.offlineNotice, t.common.errorTitle, lang, localVersion]
  );

  const openCloseModal = (gestion: GestionItem) => {
    setSectionFeedback(null);
    previewAbortRef.current?.abort();
    const openSeq = ++openModalSeqRef.current;
    previewSeqRef.current += 1;
    closeRequestIdRef.current = createRequestId('gclose');
    closeInFlightRef.current = false;
    setClosingGestion(gestion);
    setPreviewData(null);
    setPreviewSignature(null);
    setPreviewError(null);
    setCloseError(null);
    setCloseConfirmed(false);
    setCloseVerifyingTimeout(false);
    setClosePendingConfirmation(false);
    setTcUserEdited(false);
    setContabilizarDiferencias(true);
    setTcInputText('');
    setHistoricalTcLookup(null);
    setHistoricalTcLoading(true);

    // Resolve the last historical TC recorded specifically inside this fiscal year (never global TC vigente)
    getLastHistoricalTcForGestionLocal(gestion.id)
      .then((lookup) => {
        if (openSeq !== openModalSeqRef.current) return;
        setHistoricalTcLoading(false);
        setHistoricalTcLookup(lookup);
        if (lookup.tc !== null && lookup.tc > 0) {
          setTcInputText(formatRateInput(lookup.tc));
          void runClosePreview(gestion, lookup.tc, true);
        } else {
          // No historical TC found for this fiscal year: leave field empty for manual input
          setTcInputText('');
        }
      })
      .catch(() => {
        if (openSeq !== openModalSeqRef.current) return;
        setHistoricalTcLoading(false);
        setHistoricalTcLookup({ tc: null, fuente: 'none' });
        setTcInputText('');
      });
  };

  const contabilizarDiferenciasRef = useRef(contabilizarDiferencias);
  contabilizarDiferenciasRef.current = contabilizarDiferencias;

  // Debounced simulation refresh whenever the user modifies the closing TC
  useEffect(() => {
    if (!closingGestion || !tcUserEdited) return;
    const parsedTc = toNullableNumber(tcInputText);
    if (parsedTc === null || parsedTc <= 0) {
      previewAbortRef.current?.abort();
      setPreviewData(null);
      setPreviewSignature(null);
      setCloseConfirmed(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setCloseConfirmed(false);
      void runClosePreview(closingGestion, parsedTc, contabilizarDiferenciasRef.current);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [closingGestion, tcInputText, tcUserEdited, runClosePreview]);

  const parsedCloseTc = toNullableNumber(tcInputText);
  const currentPreviewSignature =
    closingGestion && parsedCloseTc !== null && parsedCloseTc > 0
      ? buildPreviewSignature(closingGestion.id, parsedCloseTc, contabilizarDiferencias)
      : null;

  const hasValidSimulation = Boolean(
    closingGestion &&
      previewData &&
      currentPreviewSignature &&
      previewSignature === currentPreviewSignature &&
      !previewLoading &&
      !previewError
  );

  const closeImpediments = hasValidSimulation ? (previewData?.impedimentos ?? []) : [];
  const closeWarnings = hasValidSimulation ? (previewData?.advertencias ?? []) : [];
  const hasCloseImpediments = Boolean(
    hasValidSimulation &&
      (closeImpediments.length > 0 || previewData?.puedeCerrar !== true)
  );
  const serverAllowsClose = Boolean(
    hasValidSimulation &&
      previewData?.puedeCerrar === true &&
      closeImpediments.length === 0
  );

  const canExecuteClose = Boolean(
    closingGestion &&
      serverAllowsClose &&
      !closeExecuting &&
      !closeVerifyingTimeout &&
      !closePendingConfirmation &&
      parsedCloseTc !== null &&
      parsedCloseTc > 0 &&
      closeConfirmed
  );

  const handleToggleContabilizarDiferencias = (nextChecked: boolean) => {
    setContabilizarDiferencias(nextChecked);
    setCloseConfirmed(false);
    setCloseError(null);
    if (closingGestion && parsedCloseTc !== null && parsedCloseTc > 0) {
      void runClosePreview(closingGestion, parsedCloseTc, nextChecked);
    }
  };

  const handleManualRecalculate = () => {
    if (!closingGestion || previewLoading) return;
    if (parsedCloseTc === null || parsedCloseTc <= 0) {
      setPreviewError({ message: t.gestiones.errTcInvalido, category: 'tc_requerido' });
      return;
    }
    setCloseConfirmed(false);
    void runClosePreview(closingGestion, parsedCloseTc, contabilizarDiferencias);
  };

  const handleVerifyCloseStateOnServer = async (targetGestion: GestionItem) => {
    setCloseVerifyingTimeout(true);
    setCloseError(null);
    const recovery = await verifyGestionLifecycleAfterTimeout({
      gestionId: targetGestion.id,
      operation: 'close',
    });
    setCloseVerifyingTimeout(false);

    if (recovery.status === 'confirmed_applied') {
      previewCacheRef.current.clear();
      closeRequestIdRef.current = createRequestId('gclose');
      setClosePendingConfirmation(false);
      setClosingGestion(null);
      await onGestionLifecycleComplete(recovery.nextActiveGestionId);
      const nextLabel =
        recovery.nextActiveGestionNombre ||
        (recovery.nextActiveGestionId ? formatGestionLabel(recovery.nextActiveGestionId) : '');
      const msg = nextLabel
        ? `${t.gestiones.timeoutConfirmadoCierre} ${t.gestiones.siguienteGestionActivada} ${nextLabel}`
        : t.gestiones.timeoutConfirmadoCierre;
      setSectionFeedback({ type: 'success', message: msg });
      return;
    }

    if (recovery.status === 'not_applied') {
      setClosePendingConfirmation(false);
      setCloseError({
        message: t.gestiones.timeoutNoAplicado,
        category: 'error_conexion',
      });
      return;
    }

    setClosePendingConfirmation(true);
    setCloseError({
      message: recovery.error
        ? `${t.gestiones.timeoutPendienteConfirmacion} (${recovery.error})`
        : t.gestiones.timeoutPendienteConfirmacion,
      category: 'pendiente_confirmacion',
    });
  };

  const handleExecuteClose = async () => {
    if (!closingGestion || closeInFlightRef.current) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setCloseError({ message: t.gestiones.offlineNotice, category: 'error_conexion' });
      return;
    }
    if (parsedCloseTc === null || parsedCloseTc <= 0) {
      setCloseError({ message: t.gestiones.errTcInvalido, category: 'tc_requerido' });
      return;
    }
    if (!canExecuteClose) return;

    closeInFlightRef.current = true;
    const target = closingGestion;
    setCloseError(null);
    setCloseExecuting(true);
    try {
      const res = await confirmedMutations.gestionesClose({
        gestionId: target.id,
        tcCierre: parsedCloseTc,
        contabilizarDiferencias,
        requestId: closeRequestIdRef.current,
      });

      if (!res.ok) {
        if (isGestionTimeoutOrUncertainError(res.code, res.error)) {
          setCloseExecuting(false);
          await handleVerifyCloseStateOnServer(target);
          return;
        }
        const rawMessage = res.error || t.common.errorTitle;
        const message = translateBackendValidationMessage(rawMessage, res.code, lang);
        setCloseError({
          message,
          category: classifyGestionErrorCategory(res.code, rawMessage),
        });
        return;
      }

      const nextGestionId = res.data?.siguienteGestion || res.data?.gestionSiguienteId;
      const nextGestionLabel =
        res.data?.gestionSiguienteNombre || (nextGestionId ? formatGestionLabel(nextGestionId) : '');
      const createdNew = res.data?.creoNuevaGestion === true;

      previewCacheRef.current.clear();
      closeRequestIdRef.current = createRequestId('gclose');
      setClosingGestion(null);
      await onGestionLifecycleComplete(nextGestionId);

      const activationLabel = createdNew
        ? t.gestiones.nuevaGestionActivada
        : t.gestiones.siguienteGestionActivada;
      const msg = nextGestionLabel
        ? `${t.gestiones.cierreExitoso} ${activationLabel} ${nextGestionLabel}`
        : t.gestiones.cierreExitoso;
      setSectionFeedback({ type: 'success', message: msg });
    } finally {
      closeInFlightRef.current = false;
      setCloseExecuting(false);
    }
  };

  const openReopenModal = (gestion: GestionItem) => {
    setSectionFeedback(null);
    reopenRequestIdRef.current = createRequestId('greopen');
    reopenInFlightRef.current = false;
    setReopeningGestion(gestion);
    setReopenConfirmed(false);
    setReopenVerifyingTimeout(false);
    setReopenPendingConfirmation(false);
    setReopenError(null);
    setReopenImpediments([]);
  };

  const handleVerifyReopenStateOnServer = async (targetGestion: GestionItem) => {
    setReopenVerifyingTimeout(true);
    setReopenError(null);
    const recovery = await verifyGestionLifecycleAfterTimeout({
      gestionId: targetGestion.id,
      operation: 'reopen',
    });
    setReopenVerifyingTimeout(false);

    if (recovery.status === 'confirmed_applied') {
      previewCacheRef.current.clear();
      reopenRequestIdRef.current = createRequestId('greopen');
      setReopenPendingConfirmation(false);
      setReopeningGestion(null);
      await onGestionLifecycleComplete(targetGestion.id, { isReopen: true });
      setSectionFeedback({ type: 'success', message: t.gestiones.timeoutConfirmadoReapertura });
      return;
    }

    if (recovery.status === 'not_applied') {
      setReopenPendingConfirmation(false);
      setReopenError({
        message: t.gestiones.timeoutNoAplicado,
        category: 'error_conexion',
      });
      return;
    }

    setReopenPendingConfirmation(true);
    setReopenError({
      message: recovery.error
        ? `${t.gestiones.timeoutPendienteConfirmacion} (${recovery.error})`
        : t.gestiones.timeoutPendienteConfirmacion,
      category: 'pendiente_confirmacion',
    });
  };

  const handleExecuteReopen = async () => {
    if (
      !reopeningGestion ||
      !reopenConfirmed ||
      reopenExecuting ||
      reopenVerifyingTimeout ||
      reopenPendingConfirmation ||
      reopenInFlightRef.current
    ) {
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setReopenError({ message: t.gestiones.offlineNotice, category: 'error_conexion' });
      return;
    }

    reopenInFlightRef.current = true;
    const target = reopeningGestion;
    setReopenError(null);
    setReopenImpediments([]);
    setReopenExecuting(true);
    try {
      const res = await confirmedMutations.gestionesReopen({
        gestionId: target.id,
        requestId: reopenRequestIdRef.current,
      });

      if (!res.ok) {
        if (isGestionTimeoutOrUncertainError(res.code, res.error)) {
          setReopenExecuting(false);
          await handleVerifyReopenStateOnServer(target);
          return;
        }
        const rawMessage = res.error || t.common.errorTitle;
        const message = translateBackendValidationMessage(rawMessage, res.code, lang);
        setReopenError({
          message,
          category: classifyGestionErrorCategory(res.code, rawMessage),
        });
        return;
      }

      if (res.data?.impedimentos && res.data.impedimentos.length > 0) {
        setReopenImpediments(
          res.data.impedimentos.map((imp) =>
            translateBackendValidationMessage(imp.mensaje, imp.codigo, lang)
          )
        );
        return;
      }

      const reopenedId = res.data?.gestionId || target.id;
      previewCacheRef.current.clear();
      reopenRequestIdRef.current = createRequestId('greopen');
      setReopeningGestion(null);
      await onGestionLifecycleComplete(reopenedId, { isReopen: true });
      setSectionFeedback({ type: 'success', message: t.gestiones.reaperturaExitosa });
    } finally {
      reopenInFlightRef.current = false;
      setReopenExecuting(false);
    }
  };

  const openDeleteModal = (gestion: GestionItem) => {
    setSectionFeedback(null);
    deleteRequestIdRef.current = createRequestId('gdel');
    deleteInFlightRef.current = false;
    setDeletingGestion(gestion);
    setDeleteVerifyingTimeout(false);
    setDeletePendingConfirmation(false);
    setDeleteError(null);
  };

  const handleVerifyDeleteStateOnServer = async (targetGestion: GestionItem) => {
    setDeleteVerifyingTimeout(true);
    setDeleteError(null);
    const recovery = await verifyGestionLifecycleAfterTimeout({
      gestionId: targetGestion.id,
      operation: 'delete',
    });
    setDeleteVerifyingTimeout(false);

    if (recovery.status === 'confirmed_applied') {
      previewCacheRef.current.clear();
      deleteRequestIdRef.current = createRequestId('gdel');
      setDeletePendingConfirmation(false);
      setDeletingGestion(null);
      await onGestionLifecycleComplete(recovery.nextActiveGestionId);
      setSectionFeedback({ type: 'success', message: t.gestiones.timeoutConfirmadoEliminacion });
      return;
    }

    if (recovery.status === 'not_applied') {
      setDeletePendingConfirmation(false);
      setDeleteError({
        message: t.gestiones.timeoutNoAplicado,
        category: 'error_conexion',
      });
      return;
    }

    setDeletePendingConfirmation(true);
    setDeleteError({
      message: recovery.error
        ? `${t.gestiones.timeoutPendienteConfirmacion} (${recovery.error})`
        : t.gestiones.timeoutPendienteConfirmacion,
      category: 'pendiente_confirmacion',
    });
  };

  const handleExecuteDelete = async () => {
    if (
      !deletingGestion ||
      deleteExecuting ||
      deleteVerifyingTimeout ||
      deletePendingConfirmation ||
      deleteInFlightRef.current
    ) {
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setDeleteError({ message: t.gestiones.offlineNotice, category: 'error_conexion' });
      return;
    }

    deleteInFlightRef.current = true;
    const target = deletingGestion;
    setDeleteError(null);
    setDeleteExecuting(true);
    try {
      const res = await confirmedMutations.gestionesDelete({
        gestionId: target.id,
        confirmado: true,
        requestId: deleteRequestIdRef.current,
      });

      if (!res.ok) {
        if (isGestionTimeoutOrUncertainError(res.code, res.error)) {
          setDeleteExecuting(false);
          await handleVerifyDeleteStateOnServer(target);
          return;
        }
        const rawMessage = res.error || t.common.errorTitle;
        const message = translateBackendValidationMessage(rawMessage, res.code, lang);
        setDeleteError({
          message,
          category: classifyGestionErrorCategory(res.code, rawMessage),
        });
        return;
      }

      const nextActiveId = res.data?.gestionActivaId;
      previewCacheRef.current.clear();
      deleteRequestIdRef.current = createRequestId('gdel');
      setDeletingGestion(null);
      await onGestionLifecycleComplete(nextActiveId);
      setSectionFeedback({ type: 'success', message: t.gestiones.eliminacionExitosa });
    } finally {
      deleteInFlightRef.current = false;
      setDeleteExecuting(false);
    }
  };

  const openCreateModal = () => {
    setSectionFeedback(null);
    createRequestIdRef.current = createRequestId('gcreate');
    createInFlightRef.current = false;
    const suggested = suggestNextAvailableYear(gestiones);
    setCreateYearText(String(suggested));
    setCreateError(null);
    setCreateVerifyingTimeout(false);
    setCreatePendingConfirmation(false);
    setCreateModalOpen(true);
  };

  const handleVerifyCreateStateOnServer = async (targetYearNum: number) => {
    setCreateVerifyingTimeout(true);
    setCreateError(null);
    const recovery = await verifyGestionLifecycleAfterTimeout({
      gestionId: String(targetYearNum),
      operation: 'create',
    });
    setCreateVerifyingTimeout(false);

    if (recovery.status === 'confirmed_applied') {
      previewCacheRef.current.clear();
      createRequestIdRef.current = createRequestId('gcreate');
      setCreatePendingConfirmation(false);
      setCreateModalOpen(false);
      // Preserve currently active gestion; only refresh gestiones list
      await onGestionLifecycleComplete(undefined);
      setSectionFeedback({
        type: 'success',
        message: t.gestiones.timeoutConfirmadoCreacion,
      });
      return;
    }

    if (recovery.status === 'not_applied') {
      setCreatePendingConfirmation(false);
      setCreateError({
        message: t.gestiones.timeoutNoAplicado,
        category: 'error_conexion',
      });
      return;
    }

    setCreatePendingConfirmation(true);
    setCreateError({
      message: recovery.error
        ? `${t.gestiones.timeoutPendienteConfirmacion} (${recovery.error})`
        : t.gestiones.timeoutPendienteConfirmacion,
      category: 'pendiente_confirmacion',
    });
  };

  const handleExecuteCreate = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (
      createExecuting ||
      createVerifyingTimeout ||
      createPendingConfirmation ||
      createInFlightRef.current
    ) {
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setCreateError({ message: t.gestiones.offlineNotice, category: 'error_conexion' });
      return;
    }

    const trimmed = createYearText.trim();
    const anioNum = /^\d{4}$/.test(trimmed) ? Number(trimmed) : NaN;
    if (!Number.isInteger(anioNum) || anioNum < 1900 || anioNum > 2100) {
      setCreateError({ message: t.gestiones.errAnioInvalido, category: null });
      return;
    }

    if (hasExistingGestionYear(gestiones, anioNum)) {
      setCreateError({
        message: formatDeleteConfirmationMessage(t.gestiones.errAnioDuplicado, String(anioNum)),
        category: null,
      });
      return;
    }

    createInFlightRef.current = true;
    setCreateError(null);
    setCreateExecuting(true);
    try {
      const res = await confirmedMutations.gestionesCreate({
        anio: anioNum,
        requestId: createRequestIdRef.current,
      });

      if (!res.ok) {
        if (isGestionTimeoutOrUncertainError(res.code, res.error)) {
          setCreateExecuting(false);
          await handleVerifyCreateStateOnServer(anioNum);
          return;
        }
        const rawMessage = res.error || t.common.errorTitle;
        const message = translateBackendValidationMessage(rawMessage, res.code, lang);
        setCreateError({
          message,
          category: classifyGestionErrorCategory(res.code, rawMessage),
        });
        return;
      }

      previewCacheRef.current.clear();
      createRequestIdRef.current = createRequestId('gcreate');
      setCreateModalOpen(false);
      // Explicitly pass undefined so the active/selected gestion remains unchanged
      await onGestionLifecycleComplete(undefined);
      const createdYearLabel = String(res.data?.anio ?? anioNum);
      setSectionFeedback({
        type: 'success',
        message: formatDeleteConfirmationMessage(t.gestiones.creacionExitosa, createdYearLabel),
      });
    } finally {
      createInFlightRef.current = false;
      setCreateExecuting(false);
    }
  };

  const resolveRowMetrics = (g: GestionItem) => {
    const localSummary = annualResults[g.id] || (g.nombre ? annualResults[g.nombre] : undefined);
    const resultadoBs =
      g.resultadoAnualBs !== null && g.resultadoAnualBs !== undefined
        ? g.resultadoAnualBs
        : (localSummary?.resultadoBs ?? null);
    const resultadoUsd =
      g.resultadoAnualUsd !== null && g.resultadoAnualUsd !== undefined
        ? g.resultadoAnualUsd
        : (localSummary?.resultadoUsd ?? null);
    const tcCierre =
      g.tcCierre !== null && g.tcCierre !== undefined && g.tcCierre > 0
        ? g.tcCierre
        : (localSummary?.tcUtilizado ?? null);
    return { resultadoBs, resultadoUsd, tcCierre };
  };

  const buildRowActions = (g: GestionItem, closed: boolean, isActive: boolean): ContextMenuItem[] => {
    const items: ContextMenuItem[] = [];
    if (!closed && !isActive) {
      items.push({
        id: 'activate',
        label: t.gestiones.activar,
        icon: Check,
        onClick: () => onSelectGestion(g.id),
      });
    }
    if (!closed) {
      items.push({
        id: 'close',
        label: t.gestiones.cerrarGestion,
        icon: Lock,
        onClick: () => openCloseModal(g),
      });
    } else {
      items.push({
        id: 'reopen',
        label: t.gestiones.reabrir,
        icon: LockOpen,
        onClick: () => openReopenModal(g),
      });
    }
    items.push({
      id: 'delete',
      label: t.gestiones.eliminarGestion,
      icon: Trash2,
      destructive: true,
      dividerBefore: true,
      onClick: () => openDeleteModal(g),
    });
    return items;
  };

  const activeGestionItem =
    sortedGestiones.find((g) => g.id === activeGestion || g.nombre === activeGestion) ?? null;
  const otherGestiones = activeGestionItem
    ? sortedGestiones.filter((g) => g.id !== activeGestionItem.id)
    : sortedGestiones;

  return (
    <section
      className={
        embedded
          ? 'space-y-4'
          : 'ck-surface rounded-2xl p-4 sm:p-5 space-y-4'
      }
    >
      {/* Clean iOS / macOS Header: Title + compact top-right + button */}
      <div className="flex items-center justify-between gap-3 px-1">
        <h1 className="text-[22px] sm:text-[19px] font-bold tracking-tight text-slate-950 leading-tight">
          {t.gestiones.title}
        </h1>
        <button
          type="button"
          onClick={openCreateModal}
          aria-label={t.gestiones.nuevaGestion}
          title={t.gestiones.nuevaGestion}
          className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-b from-[#14B887] via-[#009B70] to-[#007D5A] text-white shadow-[inset_0_1px_0.5px_rgba(255,255,255,0.45),0_2px_6px_-1px_rgba(0,107,82,0.32)] hover:brightness-105 active:scale-95 transition-all cursor-pointer shrink-0"
        >
          <Plus className="h-[18px] w-[18px] stroke-[2.5]" />
        </button>
      </div>

      {sectionFeedback && (
        <div
          role={sectionFeedback.type === 'error' ? 'alert' : 'status'}
          className={`flex items-center justify-between gap-2.5 rounded-[16px] border px-3.5 py-3 text-[13px] ${
            sectionFeedback.type === 'success'
              ? 'border-[#009B70]/25 bg-[#E5F5ED]/80 text-[#006B52]'
              : 'border-[#DC4545]/25 bg-[#DC4545]/8 text-[#B83232]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {sectionFeedback.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 text-[#009B70] shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0" />
            )}
            <span className="font-medium">{sectionFeedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setSectionFeedback(null)}
            className="text-slate-400 hover:text-slate-600 cursor-pointer shrink-0 p-0.5"
            aria-label={t.pwa.close}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {sortedGestiones.length === 0 ? (
        <p className="text-[14px] text-slate-500 py-6 text-center">{t.gestiones.sinGestiones}</p>
      ) : (
        <>
          {/* Highlighted Independent Card: Gestión Activa */}
          {activeGestionItem && (() => {
            const g = activeGestionItem;
            const closed = isGestionClosed(g);
            const { resultadoBs, resultadoUsd, tcCierre } = resolveRowMetrics(g);
            const showClosingTc = closed && tcCierre !== null && tcCierre > 0;
            const yearDisplay = getGestionYearDisplay(g);
            const rowActions = buildRowActions(g, closed, true);

            return (
              <div className="space-y-1.5">
                <h2 className="px-2 text-[11.5px] font-semibold uppercase tracking-wider text-slate-500">
                  {t.gestiones.gestionActivaLabel}
                </h2>
                <div className="rounded-[20px] border border-[#009B70]/30 bg-gradient-to-br from-[#EEF9F3] via-white to-white p-4 shadow-[0_2px_10px_-4px_rgba(0,107,82,0.14),inset_0_1px_0_rgba(255,255,255,0.95)] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                      <span className="text-[22px] font-bold tracking-tight tabular-nums text-[#006B52]">
                        {yearDisplay}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#006B52]">
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#009B70]" />
                        <span>{t.gestiones.activa}</span>
                      </span>
                      <span className="text-slate-300">·</span>
                      <span
                        className={`inline-flex items-center gap-1 text-[12.5px] font-semibold ${
                          closed ? 'text-slate-500' : 'text-[#006B52]'
                        }`}
                      >
                        {closed ? (
                          <Lock className="h-3.5 w-3.5 text-slate-400" />
                        ) : (
                          <LockOpen className="h-3.5 w-3.5 text-[#009B70]" />
                        )}
                        <span>{closed ? t.gestiones.cerrada : t.gestiones.abierta}</span>
                      </span>
                    </div>

                    <ContextMenuButton
                      items={rowActions}
                      ariaLabel={`${t.gestiones.colAcciones} ${yearDisplay}`}
                      cancelLabel={t.forms.cancelar}
                      title={`${t.header.gestion} ${yearDisplay}`}
                      triggerIcon={<MoreHorizontal className="h-4 w-4" />}
                      triggerClassName="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-[#009B70]/10 active:bg-[#009B70]/15 transition-colors cursor-pointer"
                    />
                  </div>

                  <div className="flex items-end justify-between gap-3 pt-2.5 border-t border-[#009B70]/15">
                    <div className="min-w-0">
                      <span className="block text-[11.5px] font-medium text-slate-500">
                        {t.gestiones.colResultadoAnual}
                      </span>
                      {resultadoBs !== null ? (
                        <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 tabular-nums">
                          <span
                            className={`text-[18px] font-bold ${
                              resultadoBs < -0.004 ? 'text-[#DC4545]' : 'text-[#006B52]'
                            }`}
                          >
                            {formatAmount(resultadoBs, lang)} Bs
                          </span>
                          {resultadoUsd !== null && (
                            <span
                              className={`text-[13.5px] font-semibold ${
                                resultadoUsd < -0.004 ? 'text-[#DC4545]/85' : 'text-slate-600'
                              }`}
                            >
                              {formatAmount(resultadoUsd, lang)} USD
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-[14px] text-slate-400">—</span>
                      )}
                    </div>

                    {showClosingTc && (
                      <div className="text-right shrink-0">
                        <span className="block text-[11px] font-medium text-slate-500">
                          {t.gestiones.tcCierreCorto}
                        </span>
                        <span className="text-[13.5px] font-semibold tabular-nums text-slate-800">
                          {formatRate(tcCierre, lang)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Otras gestiones */}
          {otherGestiones.length > 0 && (
            <div className="space-y-1.5">
              <h2 className="px-2 text-[11.5px] font-semibold uppercase tracking-wider text-slate-500">
                {t.gestiones.otrasGestionesLabel}
              </h2>

              {/* Desktop Compact Accounting Table */}
              <div className="hidden sm:block ck-surface rounded-[20px] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-[13px]">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-[#EFF4F2] text-[11.5px] font-semibold text-slate-600">
                        <th className="py-2.5 px-3.5 text-left">{t.gestiones.colAnio}</th>
                        <th className="py-2.5 px-3.5 text-left">{t.gestiones.colEstado}</th>
                        <th className="py-2.5 px-3.5 text-right">{t.gestiones.colResultadoAnual}</th>
                        <th className="py-2.5 px-3.5 text-right">{t.gestiones.colTcCierre}</th>
                        <th className="py-2.5 px-3.5 text-right w-12">{t.gestiones.colAcciones}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {otherGestiones.map((g) => {
                        const closed = isGestionClosed(g);
                        const { resultadoBs, resultadoUsd, tcCierre } = resolveRowMetrics(g);
                        const showClosingTc = closed && tcCierre !== null && tcCierre > 0;
                        const yearDisplay = getGestionYearDisplay(g);
                        const rowActions = buildRowActions(g, closed, false);

                        return (
                          <tr
                            key={g.id}
                            className="bg-white hover:bg-slate-50/75 transition-colors"
                          >
                            <td className="py-2.5 px-3.5 whitespace-nowrap">
                              <span className="text-[14px] font-bold tabular-nums text-slate-900">
                                {yearDisplay}
                              </span>
                            </td>
                            <td className="py-2.5 px-3.5 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1.5 text-[12px] font-semibold ${
                                  closed ? 'text-slate-500' : 'text-[#006B52]'
                                }`}
                              >
                                {closed ? (
                                  <Lock className="h-3.5 w-3.5 text-slate-400" />
                                ) : (
                                  <LockOpen className="h-3.5 w-3.5 text-[#009B70]" />
                                )}
                                <span>{closed ? t.gestiones.cerrada : t.gestiones.abierta}</span>
                              </span>
                            </td>
                            <td className="py-2.5 px-3.5 text-right tabular-nums whitespace-nowrap">
                              {resultadoBs !== null ? (
                                <div className="inline-flex items-baseline justify-end gap-2">
                                  <span
                                    className={`font-semibold ${
                                      resultadoBs < -0.004 ? 'text-[#DC4545]' : 'text-[#006B52]'
                                    }`}
                                  >
                                    {formatAmount(resultadoBs, lang)} Bs
                                  </span>
                                  {resultadoUsd !== null && (
                                    <span className="text-[11.5px] text-slate-500">
                                      ({formatAmount(resultadoUsd, lang)} USD)
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3.5 text-right tabular-nums text-slate-600 whitespace-nowrap">
                              {showClosingTc ? formatRate(tcCierre, lang) : ''}
                            </td>
                            <td className="py-1.5 px-3.5 text-right whitespace-nowrap">
                              <ContextMenuButton
                                items={rowActions}
                                ariaLabel={`${t.gestiones.colAcciones} ${yearDisplay}`}
                                cancelLabel={t.forms.cancelar}
                                title={`${t.header.gestion} ${yearDisplay}`}
                                triggerIcon={<MoreHorizontal className="h-4 w-4" />}
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile iOS 27 Grouped White Inset List */}
              <div className="sm:hidden ck-surface rounded-[20px] divide-y divide-slate-100 overflow-hidden">
                {otherGestiones.map((g) => {
                  const closed = isGestionClosed(g);
                  const { resultadoBs, resultadoUsd, tcCierre } = resolveRowMetrics(g);
                  const showClosingTc = closed && tcCierre !== null && tcCierre > 0;
                  const yearDisplay = getGestionYearDisplay(g);
                  const rowActions = buildRowActions(g, closed, false);

                  return (
                    <div
                      key={g.id}
                      className="px-4 py-3.5 bg-white flex items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[16px] font-bold tabular-nums text-slate-950">
                            {yearDisplay}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 text-[12px] font-semibold ${
                              closed ? 'text-slate-500' : 'text-[#006B52]'
                            }`}
                          >
                            {closed ? (
                              <Lock className="h-3 w-3 text-slate-400" />
                            ) : (
                              <LockOpen className="h-3 w-3 text-[#009B70]" />
                            )}
                            <span>{closed ? t.gestiones.cerrada : t.gestiones.abierta}</span>
                          </span>
                        </div>
                        {showClosingTc && (
                          <p className="mt-0.5 text-[12px] text-slate-500 tabular-nums">
                            {t.gestiones.tcCierreCorto} {formatRate(tcCierre, lang)}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {resultadoBs !== null && (
                          <div className="text-right tabular-nums leading-tight">
                            <span
                              className={`block text-[14px] font-bold ${
                                resultadoBs < -0.004 ? 'text-[#DC4545]' : 'text-[#006B52]'
                              }`}
                            >
                              {formatAmount(resultadoBs, lang)} Bs
                            </span>
                            {resultadoUsd !== null && (
                              <span className="block text-[12px] text-slate-500 mt-0.5">
                                {formatAmount(resultadoUsd, lang)} USD
                              </span>
                            )}
                          </div>
                        )}

                        <ContextMenuButton
                          items={rowActions}
                          ariaLabel={`${t.gestiones.colAcciones} ${yearDisplay}`}
                          cancelLabel={t.forms.cancelar}
                          title={`${t.header.gestion} ${yearDisplay}`}
                          triggerClassName="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 active:bg-slate-200/70 transition-colors cursor-pointer"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}

      {/* Modal: Revisión de cierre anual */}
      <AdaptiveModal
        open={Boolean(closingGestion)}
        onClose={() => {
          previewAbortRef.current?.abort();
          setClosingGestion(null);
        }}
        title={t.gestiones.cerrarTitle}
        headerIcon={<LiquidGlassIcon icon={Lock} tone="amber" size="md" />}
        maxWidthClass="sm:max-w-lg"
        disableClose={closeExecuting || closeVerifyingTimeout}
        footer={
          <div className="w-full flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={closeExecuting || closeVerifyingTimeout}
              onClick={() => {
                previewAbortRef.current?.abort();
                setClosingGestion(null);
              }}
              className="hidden sm:inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 min-h-[38px] text-[13px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
            >
              {t.forms.cancelar}
            </button>
            <button
              type="button"
              disabled={!canExecuteClose}
              onClick={() => void handleExecuteClose()}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-[14px] sm:rounded-xl bg-[#009B70] px-5 py-2.5 sm:py-2 min-h-[46px] sm:min-h-[38px] text-[15px] sm:text-[13px] font-semibold text-white hover:bg-[#006B52] transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {closeExecuting || closeVerifyingTimeout ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <Check className="h-4 w-4" />
              )}
              <span>
                {closeExecuting ? t.gestiones.cerrando : t.gestiones.ejecutarCierre}
              </span>
            </button>
          </div>
        }
      >
        {closingGestion && (
          <div className="space-y-3.5">
            {/* Gestión + Editable TC de cierre + Contabilizar diferencias cambiarias */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-slate-200/80 bg-[#F3F6F5] p-3.5">
              <div>
                <span className="block text-[11px] font-medium text-slate-500">
                  {t.gestiones.gestionSeleccionada}
                </span>
                <span className="mt-1 block text-base font-bold tabular-nums text-slate-900">
                  {getGestionYearDisplay(closingGestion)}
                </span>
              </div>

              <div>
                <label
                  htmlFor="gestion-close-tc"
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  {t.gestiones.tcCierreLabel}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    id="gestion-close-tc"
                    type="text"
                    inputMode="decimal"
                    disabled={closeExecuting || historicalTcLoading}
                    placeholder={t.gestiones.tcCierrePlaceholder}
                    value={tcInputText}
                    onChange={(e) => {
                      setTcUserEdited(true);
                      setCloseConfirmed(false);
                      setTcInputText(e.target.value);
                    }}
                    className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 py-1.5 tabular-nums text-xs font-semibold text-slate-900 focus:border-[#009B70] focus:ring-2 focus:ring-[#009B70]/15 focus:outline-none disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={handleManualRecalculate}
                    disabled={previewLoading || closeExecuting || historicalTcLoading}
                    title={t.gestiones.recalcular}
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer disabled:opacity-40"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${previewLoading ? 'animate-spin' : ''}`}
                    />
                  </button>
                </div>
              </div>

              <div className="sm:col-span-2 pt-2.5 border-t border-slate-200/75 space-y-2">
                <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={contabilizarDiferencias}
                    disabled={closeExecuting || previewLoading}
                    onChange={(e) => handleToggleContabilizarDiferencias(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#009B70]"
                  />
                  <span>
                    <span className="font-semibold text-slate-900">
                      {t.gestiones.contabilizarDiferenciasLabel}
                    </span>
                    <span className="block text-[11px] text-slate-500 mt-0.5">
                      {contabilizarDiferencias
                        ? t.gestiones.contabilizarDiferenciasHint
                        : t.gestiones.contabilizarDiferenciasDesactivadoHint}
                    </span>
                  </span>
                </label>

                {!historicalTcLoading && historicalTcLookup?.tc !== null && historicalTcLookup?.tc !== undefined ? (
                  <p className="text-[11px] text-slate-500">
                    {t.gestiones.tcCierreHint}
                    {historicalTcLookup.fecha ? (
                      <>
                        {' '}
                        <span className="font-medium text-slate-600">
                          ({t.gestiones.tcSugeridoFecha} {formatDateDisplay(historicalTcLookup.fecha)})
                        </span>
                      </>
                    ) : null}
                  </p>
                ) : !historicalTcLoading && historicalTcLookup?.fuente === 'none' ? (
                  <p className="text-[11px] text-[#9A6300] bg-[#E89B19]/12 border border-[#E89B19]/30 rounded-xl px-3 py-2">
                    {t.gestiones.sinTcHistoricoHint}
                  </p>
                ) : null}
              </div>
            </div>

            {(previewLoading || historicalTcLoading) && (
              <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-[#F3F6F5] px-3 py-2.5 text-xs text-slate-600">
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#009B70] shrink-0" />
                <span>{t.gestiones.simulando}</span>
              </div>
            )}

            {previewError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-[#DC4545]/25 bg-[#DC4545]/8 px-3 py-2.5 text-xs text-[#B83232]"
              >
                <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-0.5">
                  {getErrorCategoryLabel(previewError.category) && (
                    <p className="font-semibold text-[#9E2424]">
                      {getErrorCategoryLabel(previewError.category)}
                    </p>
                  )}
                  <p className="break-words">{previewError.message}</p>
                </div>
              </div>
            )}

            {!previewLoading && !historicalTcLoading && !previewError && !hasValidSimulation && (
              <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-[#F3F6F5] px-3 py-2.5 text-xs text-slate-600">
                <Info className="h-3.5 w-3.5 text-slate-500 shrink-0 mt-0.5" />
                <span>{t.gestiones.simulacionRequerida}</span>
              </div>
            )}

            {hasValidSimulation && previewData && (
              <div className="rounded-xl border border-slate-200/90 overflow-hidden bg-white">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-[#EFF4F2] text-[11px] font-semibold text-slate-600">
                      <th className="py-2 px-3 text-left">{t.resultados.cuenta}</th>
                      <th className="py-2 px-2.5 text-right">Bs</th>
                      <th className="py-2 px-2.5 text-right">USD</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {previewData.totalIngresosBs !== null &&
                      previewData.totalIngresosBs !== undefined && (
                        <tr>
                          <td className="py-2 px-3 text-slate-700">
                            {t.gestiones.totalIngresos}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums text-[#006B52] font-medium">
                            {formatAmount(previewData.totalIngresosBs, lang)}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums text-slate-500">
                            {formatAmount(previewData.totalIngresosUsd, lang)}
                          </td>
                        </tr>
                      )}
                    {previewData.totalGastosBs !== null &&
                      previewData.totalGastosBs !== undefined && (
                        <tr>
                          <td className="py-2 px-3 text-slate-700">
                            {t.gestiones.totalGastos}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums text-[#DC4545] font-medium">
                            {formatAmount(previewData.totalGastosBs, lang)}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums text-slate-500">
                            {formatAmount(previewData.totalGastosUsd, lang)}
                          </td>
                        </tr>
                      )}
                    <tr>
                      <td className="py-2 px-3 text-slate-700">{t.gestiones.gananciasCambio}</td>
                      <td className="py-2 px-2.5 text-right tabular-nums text-slate-900">
                        {formatAmount(previewData.gananciaCambioBs, lang)}
                      </td>
                      <td className="py-2 px-2.5 text-right tabular-nums text-slate-500">
                        {formatAmount(previewData.gananciaCambioUsd, lang)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2 px-3 text-slate-700">{t.gestiones.perdidasCambio}</td>
                      <td className="py-2 px-2.5 text-right tabular-nums text-slate-900">
                        {formatAmount(previewData.perdidaCambioBs, lang)}
                      </td>
                      <td className="py-2 px-2.5 text-right tabular-nums text-slate-500">
                        {formatAmount(previewData.perdidaCambioUsd, lang)}
                      </td>
                    </tr>
                    {previewData.resultadoCambioNetoBs !== null &&
                      previewData.resultadoCambioNetoBs !== undefined && (
                        <tr className="bg-slate-50/50">
                          <td className="py-2 px-3 text-slate-700">
                            {t.gestiones.diferenciaCambioNeta}
                            {previewData.cuentasRevaluadas !== null &&
                            previewData.cuentasRevaluadas !== undefined ? (
                              <span className="ml-1.5 text-[10px] text-slate-500">
                                ({previewData.cuentasRevaluadas} {t.gestiones.cuentasRevaluadas.toLowerCase()})
                              </span>
                            ) : null}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums text-slate-900">
                            {formatAmount(previewData.resultadoCambioNetoBs, lang)}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums text-slate-500">
                            {formatAmount(previewData.resultadoCambioNetoUsd, lang)}
                          </td>
                        </tr>
                      )}
                    <tr className="bg-[#EFF4F2]/55 font-medium">
                      <td className="py-2 px-3 text-slate-800">
                        {t.gestiones.resultadoAntesCierre}
                      </td>
                      <td className="py-2 px-2.5 text-right tabular-nums text-slate-900">
                        {formatAmount(previewData.resultadoAntesCierreBs, lang)}
                      </td>
                      <td className="py-2 px-2.5 text-right tabular-nums text-slate-600">
                        {formatAmount(previewData.resultadoAntesCierreUsd, lang)}
                      </td>
                    </tr>
                    {previewData.resultadoConCambioBs !== null &&
                      previewData.resultadoConCambioBs !== undefined && (
                        <tr>
                          <td className="py-2 px-3 text-slate-700">
                            {t.gestiones.resultadoConCambio}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums text-slate-900">
                            {formatAmount(previewData.resultadoConCambioBs, lang)}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums text-slate-500">
                            {formatAmount(previewData.resultadoConCambioUsd, lang)}
                          </td>
                        </tr>
                      )}
                    {previewData.deboIglesiaBs !== null &&
                      previewData.deboIglesiaBs !== undefined && (
                        <tr>
                          <td className="py-2 px-3 text-slate-700">
                            {t.gestiones.deboIglesia}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums text-slate-900">
                            {formatAmount(previewData.deboIglesiaBs, lang)}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums text-slate-500">
                            {formatAmount(previewData.deboIglesiaUsd, lang)}
                          </td>
                        </tr>
                      )}
                    {previewData.entregadoIglesiaBs !== null &&
                      previewData.entregadoIglesiaBs !== undefined && (
                        <tr>
                          <td className="py-2 px-3 text-slate-700">
                            {t.gestiones.entregadoIglesia}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums text-slate-900">
                            {formatAmount(previewData.entregadoIglesiaBs, lang)}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums text-slate-500">
                            {formatAmount(previewData.entregadoIglesiaUsd, lang)}
                          </td>
                        </tr>
                      )}
                    {previewData.ajusteIglesiaAnteriorBs !== null &&
                      previewData.ajusteIglesiaAnteriorBs !== undefined &&
                      Math.abs(previewData.ajusteIglesiaAnteriorBs) >= 0.005 && (
                        <tr>
                          <td className="py-2 px-3 text-slate-700">
                            {t.iglesia.ajusteGestionesAnteriores}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums text-slate-900">
                            {previewData.ajusteIglesiaAnteriorBs > 0 ? '+' : ''}
                            {formatAmount(previewData.ajusteIglesiaAnteriorBs, lang)}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums text-slate-500">
                            {previewData.ajusteIglesiaAnteriorUsd !== null &&
                            previewData.ajusteIglesiaAnteriorUsd !== undefined
                              ? formatAmount(previewData.ajusteIglesiaAnteriorUsd, lang)
                              : parsedCloseTc && parsedCloseTc > 0
                                ? formatAmount(
                                    Math.round((previewData.ajusteIglesiaAnteriorBs / parsedCloseTc) * 100) / 100,
                                    lang
                                  )
                                : '—'}
                          </td>
                        </tr>
                      )}
                    <tr>
                      <td className="py-2 px-3 text-slate-700">{t.gestiones.pendienteIglesia}</td>
                      <td className="py-2 px-2.5 text-right tabular-nums text-[#B46E00] font-medium">
                        {formatAmount(previewData.pendienteIglesiaBs, lang)}
                      </td>
                      <td className="py-2 px-2.5 text-right tabular-nums text-slate-500">
                        {formatAmount(previewData.pendienteIglesiaUsd, lang)}
                      </td>
                    </tr>
                    {previewData.saldoFavorIglesiaBs !== null &&
                      previewData.saldoFavorIglesiaBs !== undefined &&
                      previewData.saldoFavorIglesiaBs >= 0.005 && (
                        <tr className="bg-[#E5F5ED]/45">
                          <td className="py-2 px-3 text-[#006B52] font-medium">
                            {t.iglesia.saldoFavor}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums font-medium text-[#006B52]">
                            {formatAmount(previewData.saldoFavorIglesiaBs, lang)}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums text-[#009B70]">
                            {previewData.saldoFavorIglesiaUsd !== null &&
                            previewData.saldoFavorIglesiaUsd !== undefined
                              ? formatAmount(previewData.saldoFavorIglesiaUsd, lang)
                              : parsedCloseTc && parsedCloseTc > 0
                                ? formatAmount(
                                    Math.round((previewData.saldoFavorIglesiaBs / parsedCloseTc) * 100) / 100,
                                    lang
                                  )
                                : '—'}
                          </td>
                        </tr>
                      )}
                    {previewData.extraImportes &&
                      previewData.extraImportes.map((extra) => (
                        <tr key={extra.clave}>
                          <td className="py-2 px-3 text-slate-700">{extra.etiqueta}</td>
                          <td className="py-2 px-2.5 text-right tabular-nums text-slate-900">
                            {extra.valorBs !== null ? formatAmount(extra.valorBs, lang) : '—'}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums text-slate-500">
                            {extra.valorUsd !== null ? formatAmount(extra.valorUsd, lang) : '—'}
                          </td>
                        </tr>
                      ))}
                    <tr className="border-t-2 border-[#009B70] bg-[#E5F5ED]/75 font-bold">
                      <td className="py-2.5 px-3 text-slate-900">
                        {t.gestiones.resultadoAnualDefinitivo}
                      </td>
                      <td
                        className={`py-2.5 px-2.5 text-right tabular-nums ${
                          (previewData.resultadoAnualBs ?? 0) < -0.004
                            ? 'text-[#DC4545]'
                            : 'text-[#006B52]'
                        }`}
                      >
                        {formatAmount(previewData.resultadoAnualBs, lang)}
                      </td>
                      <td
                        className={`py-2.5 px-2.5 text-right tabular-nums ${
                          (previewData.resultadoAnualBs ?? 0) < -0.004
                            ? 'text-[#DC4545]'
                            : 'text-[#009B70]'
                        }`}
                      >
                        {formatAmount(previewData.resultadoAnualUsd, lang)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}

            {closeWarnings.length > 0 && (
              <div className="rounded-xl border border-[#E89B19]/35 bg-[#E89B19]/10 px-3 py-2.5 space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#8A5800]">
                  <Info className="h-3.5 w-3.5 text-[#E89B19] shrink-0" />
                  <span>{t.gestiones.advertenciasTitle}</span>
                </div>
                <ul className="list-disc pl-5 text-[11px] text-[#8A5800] space-y-0.5">
                  {closeWarnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            {hasCloseImpediments && (
              <div
                role="alert"
                className="rounded-xl border border-[#DC4545]/25 bg-[#DC4545]/8 px-3 py-2.5 space-y-1.5"
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#B83232]">
                  <AlertTriangle className="h-3.5 w-3.5 text-[#DC4545] shrink-0" />
                  <span>{t.gestiones.impedimentosTitle}</span>
                </div>
                {closeImpediments.length > 0 ? (
                  <ul className="list-disc pl-5 text-[11px] text-[#B83232] space-y-0.5">
                    {closeImpediments.map((imp, idx) => (
                      <li key={`${imp.codigo || 'imp'}-${idx}`}>
                        {translateBackendValidationMessage(imp.mensaje, imp.codigo, lang)}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[11px] text-[#B83232]">{t.gestiones.impedimentosBlocked}</p>
                )}
              </div>
            )}

            {closeVerifyingTimeout && (
              <div className="flex items-center gap-2 rounded-xl border border-[#E89B19]/35 bg-[#E89B19]/10 px-3 py-2 text-xs text-[#8A5800]">
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#E89B19] shrink-0" />
                <span>{t.gestiones.verificandoEstadoServidor}</span>
              </div>
            )}

            {closeError && (
              <div
                role="alert"
                className="rounded-xl border border-[#DC4545]/25 bg-[#DC4545]/8 px-3 py-2.5 text-xs text-[#B83232] space-y-2"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
                  <div className="min-w-0 space-y-0.5">
                    {getErrorCategoryLabel(closeError.category) && (
                      <p className="font-semibold text-[#9E2424]">
                        {getErrorCategoryLabel(closeError.category)}
                      </p>
                    )}
                    <p className="break-words">{closeError.message}</p>
                  </div>
                </div>
                {closePendingConfirmation && closingGestion && (
                  <div className="pl-6">
                    <button
                      type="button"
                      disabled={closeVerifyingTimeout}
                      onClick={() => void handleVerifyCloseStateOnServer(closingGestion)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#DC4545]/35 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#B83232] hover:bg-[#DC4545]/8 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${closeVerifyingTimeout ? 'animate-spin' : ''}`} />
                      <span>{t.gestiones.verificarEstadoBtn}</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {serverAllowsClose && (
              <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-[#F3F6F5] px-3.5 py-2.5 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={closeConfirmed}
                  disabled={closeExecuting || closeVerifyingTimeout || previewLoading}
                  onChange={(e) => setCloseConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#009B70]"
                />
                <span>{t.gestiones.confirmCheckLabel}</span>
              </label>
            )}
          </div>
        )}
      </AdaptiveModal>

      {/* Modal: Reabrir gestión cerrada */}
      <AdaptiveModal
        open={Boolean(reopeningGestion)}
        onClose={() => setReopeningGestion(null)}
        title={t.gestiones.reabrirTitle}
        headerIcon={<LiquidGlassIcon icon={LockOpen} tone="orange" size="md" />}
        maxWidthClass="sm:max-w-md"
        disableClose={reopenExecuting || reopenVerifyingTimeout}
        footer={
          <div className="w-full flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={reopenExecuting || reopenVerifyingTimeout}
              onClick={() => setReopeningGestion(null)}
              className="hidden sm:inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 min-h-[38px] text-[13px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
            >
              {t.forms.cancelar}
            </button>
            <button
              type="button"
              disabled={!reopenConfirmed || reopenExecuting || reopenVerifyingTimeout || reopenPendingConfirmation}
              onClick={() => void handleExecuteReopen()}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-[14px] sm:rounded-xl bg-[#E89B19] px-5 py-2.5 sm:py-2 min-h-[46px] sm:min-h-[38px] text-[15px] sm:text-[13px] font-semibold text-white hover:bg-[#CF860C] transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {reopenExecuting || reopenVerifyingTimeout ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <LockOpen className="h-4 w-4" />
              )}
              <span>
                {reopenExecuting ? t.gestiones.reabriendo : t.gestiones.confirmarReaperturaBtn}
              </span>
            </button>
          </div>
        }
      >
        {reopeningGestion && (
          <div className="space-y-3.5">
            <div className="rounded-xl border border-slate-200/80 bg-[#F3F6F5] px-3.5 py-2.5 flex items-center justify-between text-xs">
              <span className="text-slate-500">{t.gestiones.gestionSeleccionada}</span>
              <span className="font-bold tabular-nums text-slate-900">
                {getGestionYearDisplay(reopeningGestion)}
              </span>
            </div>

            <div className="flex items-start gap-2 rounded-xl border border-[#E89B19]/35 bg-[#E89B19]/10 px-3.5 py-2.5 text-xs text-[#8A5800]">
              <Info className="h-4 w-4 text-[#E89B19] shrink-0 mt-0.5" />
              <span>{t.gestiones.reabrirAviso}</span>
            </div>

            {reopenVerifyingTimeout && (
              <div className="flex items-center gap-2 rounded-xl border border-[#E89B19]/35 bg-[#E89B19]/10 px-3 py-2 text-xs text-[#8A5800]">
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#E89B19] shrink-0" />
                <span>{t.gestiones.verificandoEstadoServidor}</span>
              </div>
            )}

            {reopenImpediments.length > 0 && (
              <div
                role="alert"
                className="rounded-xl border border-[#DC4545]/25 bg-[#DC4545]/8 px-3 py-2.5 space-y-1"
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#B83232]">
                  <AlertTriangle className="h-3.5 w-3.5 text-[#DC4545] shrink-0" />
                  <span>{t.gestiones.impedimentosTitle}</span>
                </div>
                <ul className="list-disc pl-5 text-[11px] text-[#B83232] space-y-0.5">
                  {reopenImpediments.map((msg, idx) => (
                    <li key={idx}>{msg}</li>
                  ))}
                </ul>
              </div>
            )}

            {reopenError && (
              <div
                role="alert"
                className="rounded-xl border border-[#DC4545]/25 bg-[#DC4545]/8 px-3 py-2.5 text-xs text-[#B83232] space-y-2"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
                  <div className="min-w-0 space-y-0.5">
                    {getErrorCategoryLabel(reopenError.category) && (
                      <p className="font-semibold text-[#9E2424]">
                        {getErrorCategoryLabel(reopenError.category)}
                      </p>
                    )}
                    <p className="break-words">{reopenError.message}</p>
                  </div>
                </div>
                {reopenPendingConfirmation && (
                  <div className="pl-6">
                    <button
                      type="button"
                      disabled={reopenVerifyingTimeout}
                      onClick={() => void handleVerifyReopenStateOnServer(reopeningGestion)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#DC4545]/35 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#B83232] hover:bg-[#DC4545]/8 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${reopenVerifyingTimeout ? 'animate-spin' : ''}`} />
                      <span>{t.gestiones.verificarEstadoBtn}</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-[#F3F6F5] px-3.5 py-2.5 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={reopenConfirmed}
                disabled={reopenExecuting || reopenVerifyingTimeout}
                onChange={(e) => setReopenConfirmed(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#009B70]"
              />
              <span>{t.gestiones.confirmReopenCheck}</span>
            </label>
          </div>
        )}
      </AdaptiveModal>

      {/* Modal: Eliminar gestión vacía */}
      <AdaptiveModal
        open={Boolean(deletingGestion)}
        onClose={() => setDeletingGestion(null)}
        title={t.gestiones.eliminarTitle}
        headerIcon={<LiquidGlassIcon icon={Trash2} tone="red" size="md" />}
        maxWidthClass="sm:max-w-md"
        disableClose={deleteExecuting || deleteVerifyingTimeout}
        footer={
          <div className="w-full flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={deleteExecuting || deleteVerifyingTimeout}
              onClick={() => setDeletingGestion(null)}
              className="hidden sm:inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 min-h-[38px] text-[13px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
            >
              {t.forms.cancelar}
            </button>
            <button
              type="button"
              disabled={deleteExecuting || deleteVerifyingTimeout || deletePendingConfirmation}
              onClick={() => void handleExecuteDelete()}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-[14px] sm:rounded-xl bg-[#DC4545] px-5 py-2.5 sm:py-2 min-h-[46px] sm:min-h-[38px] text-[15px] sm:text-[13px] font-semibold text-white hover:bg-[#B83232] transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {deleteExecuting || deleteVerifyingTimeout ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
              <span>
                {deleteExecuting ? t.gestiones.eliminando : t.gestiones.eliminarBtn}
              </span>
            </button>
          </div>
        }
      >
        {deletingGestion && (
          <div className="space-y-3.5">
            <div className="rounded-xl border border-slate-200/80 bg-[#F3F6F5] px-3.5 py-2.5 flex items-center justify-between text-xs">
              <span className="text-slate-500">{t.gestiones.gestionSeleccionada}</span>
              <span className="font-bold tabular-nums text-slate-900">
                {getGestionYearDisplay(deletingGestion)}
              </span>
            </div>

            <div className="flex items-start gap-2 rounded-xl border border-[#DC4545]/25 bg-[#DC4545]/8 px-3.5 py-2.5 text-xs text-[#9E2424]">
              <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
              <span>
                {formatDeleteConfirmationMessage(
                  t.gestiones.eliminarConfirmDesc,
                  getGestionYearDisplay(deletingGestion)
                )}
              </span>
            </div>

            {deleteVerifyingTimeout && (
              <div className="flex items-center gap-2 rounded-xl border border-[#E89B19]/35 bg-[#E89B19]/10 px-3 py-2 text-xs text-[#8A5800]">
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#E89B19] shrink-0" />
                <span>{t.gestiones.verificandoEstadoServidor}</span>
              </div>
            )}

            {deleteError && (
              <div
                role="alert"
                className="rounded-xl border border-[#DC4545]/25 bg-[#DC4545]/8 px-3 py-2.5 text-xs text-[#B83232] space-y-2"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
                  <div className="min-w-0 space-y-0.5">
                    {getErrorCategoryLabel(deleteError.category) && (
                      <p className="font-semibold text-[#9E2424]">
                        {getErrorCategoryLabel(deleteError.category)}
                      </p>
                    )}
                    <p className="break-words">{deleteError.message}</p>
                  </div>
                </div>
                {deletePendingConfirmation && (
                  <div className="pl-6">
                    <button
                      type="button"
                      disabled={deleteVerifyingTimeout}
                      onClick={() => void handleVerifyDeleteStateOnServer(deletingGestion)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#DC4545]/35 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#B83232] hover:bg-[#DC4545]/8 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${deleteVerifyingTimeout ? 'animate-spin' : ''}`} />
                      <span>{t.gestiones.verificarEstadoBtn}</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </AdaptiveModal>

      {/* Modal: Crear nueva gestión */}
      <AdaptiveModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        title={t.gestiones.crearTitle}
        headerIcon={<LiquidGlassIcon icon={Plus} tone="emerald" size="md" />}
        maxWidthClass="sm:max-w-md"
        disableClose={createExecuting || createVerifyingTimeout}
        footer={
          <div className="w-full flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={createExecuting || createVerifyingTimeout}
              onClick={() => setCreateModalOpen(false)}
              className="hidden sm:inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 min-h-[38px] text-[13px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
            >
              {t.forms.cancelar}
            </button>
            <button
              type="submit"
              form="gestion-create-form"
              disabled={
                createExecuting ||
                createVerifyingTimeout ||
                createPendingConfirmation ||
                !/^\d{4}$/.test(createYearText.trim())
              }
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-[14px] sm:rounded-xl bg-[#009B70] px-5 py-2.5 sm:py-2 min-h-[46px] sm:min-h-[38px] text-[15px] sm:text-[13px] font-semibold text-white hover:bg-[#006B52] transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {createExecuting || createVerifyingTimeout ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              <span>{createExecuting ? t.gestiones.creando : t.gestiones.crearBtn}</span>
            </button>
          </div>
        }
      >
        <form id="gestion-create-form" onSubmit={(e) => void handleExecuteCreate(e)} className="space-y-3.5">
          <div>
            <label
              htmlFor="gestion-create-year"
              className="block text-[11.5px] font-semibold text-slate-700 mb-1"
            >
              {t.gestiones.anioLabel}
            </label>
            <input
              id="gestion-create-year"
              type="text"
              inputMode="numeric"
              maxLength={4}
              autoFocus
              disabled={createExecuting || createVerifyingTimeout}
              placeholder={t.gestiones.anioPlaceholder}
              value={createYearText}
              onChange={(e) => {
                const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 4);
                setCreateYearText(digits);
                setCreateError(null);
                setCreatePendingConfirmation(false);
              }}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3.5 py-2 tabular-nums text-sm font-semibold text-slate-900 focus:border-[#009B70] focus:ring-2 focus:ring-[#009B70]/15 focus:outline-none disabled:opacity-60"
            />
            <p className="mt-1.5 text-[11px] text-slate-500 leading-relaxed">
              {t.gestiones.anioSugeridoHint}
            </p>
          </div>

          {createVerifyingTimeout && (
            <div className="flex items-center gap-2 rounded-xl border border-[#E89B19]/35 bg-[#E89B19]/10 px-3 py-2 text-xs text-[#8A5800]">
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#E89B19] shrink-0" />
              <span>{t.gestiones.verificandoEstadoServidor}</span>
            </div>
          )}

          {createError && (
            <div
              role="alert"
              className="rounded-xl border border-[#DC4545]/25 bg-[#DC4545]/8 px-3 py-2.5 text-xs text-[#B83232] space-y-2"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-0.5">
                  {getErrorCategoryLabel(createError.category) && (
                    <p className="font-semibold text-[#9E2424]">
                      {getErrorCategoryLabel(createError.category)}
                    </p>
                  )}
                  <p className="break-words">{createError.message}</p>
                </div>
              </div>
              {createPendingConfirmation && /^\d{4}$/.test(createYearText.trim()) && (
                <div className="pl-6">
                  <button
                    type="button"
                    disabled={createVerifyingTimeout}
                    onClick={() =>
                      void handleVerifyCreateStateOnServer(Number(createYearText.trim()))
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#DC4545]/35 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#B83232] hover:bg-[#DC4545]/8 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${createVerifyingTimeout ? 'animate-spin' : ''}`}
                    />
                    <span>{t.gestiones.verificarEstadoBtn}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </form>
      </AdaptiveModal>
    </section>
  );
};
