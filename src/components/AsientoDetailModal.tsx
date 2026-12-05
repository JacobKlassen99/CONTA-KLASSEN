import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Edit3,
  Lock,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { readAsientoDetailLocal, readHistoricalMovementLocal } from '../local/accountingEngine';
import {
  buildHistoricalChanges,
  buildInitialHistoricalEditDraft,
  formatMonetaryInput,
  type HistoricalEditDraft,
  type HistoricalEditErrorKey,
} from '../local/historicoHelpers';
import { normalizeAsientoDetail, normalizeHistoricoPreview } from '../local/normalizers';
import { confirmedMutations, fetchAsientoDetail, previewHistorico } from '../local/syncEngine';
import type {
  AccountItem,
  AsientoDetailRecord,
  CurrencyCode,
  HistoricalMovementRecord,
  HistoricoPreviewResult,
} from '../types/accounting';
import {
  createRequestId,
  formatAmount,
  formatDateDDMMYYYY,
  formatGestionLabel,
  formatRate,
  getAccountDisplayName,
  todayIsoDate,
  toNullableNumber,
} from '../utils/format';
import { AccountCombobox } from './AccountCombobox';
import { MovementFormModal } from './MovementFormModal';

interface AsientoDetailModalProps {
  asientoId: string;
  movimientoId?: string;
  origen?: string;
  gestion?: string;
  accounts: AccountItem[];
  defaultTc: number | null;
  onClose: () => void;
  onChanged?: () => void;
}

export const AsientoDetailModal: React.FC<AsientoDetailModalProps> = ({
  asientoId,
  movimientoId,
  origen,
  gestion,
  accounts,
  defaultTc,
  onClose,
  onChanged,
}) => {
  const { t, lang } = useI18n();

  const [detail, setDetail] = useState<AsientoDetailRecord | null>(null);
  const [historicalDetail, setHistoricalDetail] = useState<HistoricalMovementRecord | null>(null);
  const [loadingLocal, setLoadingLocal] = useState(true);
  const [loadingServer, setLoadingServer] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [duplicating, setDuplicating] = useState(false);

  // Historical individual movement edit/delete/duplicate state
  const [histEditing, setHistEditing] = useState(false);
  const [histInitialDraft, setHistInitialDraft] = useState<HistoricalEditDraft | null>(null);
  const [histDraft, setHistDraft] = useState<HistoricalEditDraft | null>(null);
  const [showHistGlosa2, setShowHistGlosa2] = useState(false);
  const [histPreviewLoading, setHistPreviewLoading] = useState(false);
  const [histEditPreview, setHistEditPreview] = useState<{
    result: HistoricoPreviewResult;
    changes: Record<string, unknown>;
  } | null>(null);
  const [histSaving, setHistSaving] = useState(false);
  const [histDeletePreviewLoading, setHistDeletePreviewLoading] = useState(false);
  const [histDeletePreview, setHistDeletePreview] = useState<HistoricoPreviewResult | null>(null);
  const [histDeleting, setHistDeleting] = useState(false);
  const [duplicatingHistorical, setDuplicatingHistorical] = useState(false);

  // Persistent requestIds for safe retries
  const duplicateRequestIdRef = useRef<string>(createRequestId('dup'));
  const histEditRequestIdRef = useRef<string>(createRequestId('hist_upd'));
  const histDeleteRequestIdRef = useRef<string>(createRequestId('hist_del'));

  const accountsByKey = useMemo(() => {
    const map = new Map<string, AccountItem>();
    for (const acc of accounts) {
      if (acc.id) map.set(acc.id, acc);
      if (acc.codigo) map.set(acc.codigo, acc);
    }
    return map;
  }, [accounts]);

  const imputableAccounts = useMemo(
    () => accounts.filter((a) => !a.esGrupo && a.permiteMovimientos !== false && a.activa !== false),
    [accounts]
  );

  const modalBusy =
    deleting ||
    duplicating ||
    histSaving ||
    histDeleting ||
    histPreviewLoading ||
    histDeletePreviewLoading;

  // Escape closes detail modal (unless in sub-modal or busy)
  useEffect(() => {
    if (editing || duplicatingHistorical) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !modalBusy) {
        if (histEditing) {
          setHistEditing(false);
          setHistEditPreview(null);
          setError(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editing, duplicatingHistorical, histEditing, modalBusy, onClose]);

  const explicitImportacion = origen?.trim().toUpperCase() === 'IMPORTACION';

  useEffect(() => {
    let active = true;
    setLoadingLocal(true);
    setLoadingServer(false);
    setDetail(null);
    setHistoricalDetail(null);
    setError(null);
    setSuccessMsg(null);
    setConfirmingDelete(false);
    setHistEditing(false);
    setHistInitialDraft(null);
    setHistDraft(null);
    setHistEditPreview(null);
    setHistDeletePreview(null);
    setDuplicatingHistorical(false);
    duplicateRequestIdRef.current = createRequestId('dup');
    histEditRequestIdRef.current = createRequestId('hist_upd');
    histDeleteRequestIdRef.current = createRequestId('hist_del');

    const loadDetails = async () => {
      try {
        if (movimientoId) {
          const hist = await readHistoricalMovementLocal(movimientoId, defaultTc);
          if (!active) return;
          if (hist || explicitImportacion) {
            setHistoricalDetail(hist);
            setLoadingLocal(false);
            return;
          }
        } else if (explicitImportacion) {
          setLoadingLocal(false);
          return;
        }

        const localDetail = await readAsientoDetailLocal(asientoId);
        if (!active) return;
        setDetail(localDetail);
        setLoadingLocal(false);

        if (typeof navigator !== 'undefined' && navigator.onLine) {
          setLoadingServer(true);
          fetchAsientoDetail(asientoId, gestion)
            .then((res) => {
              if (!active) return;
              setLoadingServer(false);
              if (res.ok && res.data) {
                const normalized = normalizeAsientoDetail(res.data, accountsByKey);
                if (normalized) {
                  setDetail((prev) => ({
                    ...normalized,
                    // Preserve local lock flags if server didn't explicitly provide false
                    gestionCerrada: normalized.gestionCerrada ?? prev?.gestionCerrada,
                    conciliado: normalized.conciliado ?? prev?.conciliado,
                    automatico: normalized.automatico ?? prev?.automatico,
                  }));
                }
              }
            })
            .catch(() => {
              if (active) setLoadingServer(false);
            });
        }
      } catch {
        if (active) setLoadingLocal(false);
      }
    };

    void loadDetails();

    return () => {
      active = false;
    };
  }, [asientoId, movimientoId, explicitImportacion, gestion, defaultTc, accountsByKey]);

  const lockReasons = useMemo(() => {
    if (!detail) return [];
    const reasons: string[] = [];
    if (detail.gestionCerrada) reasons.push(t.asientoDetail.bloqueoGestionCerrada);
    if (detail.conciliado) reasons.push(t.asientoDetail.bloqueoConciliado);
    if (detail.automatico) reasons.push(t.asientoDetail.bloqueoAutomatico);
    if (detail.motivoBloqueo && !reasons.includes(detail.motivoBloqueo)) {
      reasons.push(detail.motivoBloqueo);
    }
    return reasons;
  }, [detail, t]);

  const canEdit = Boolean(
    detail &&
      !detail.gestionCerrada &&
      !detail.conciliado &&
      !detail.automatico &&
      detail.editable !== false
  );

  const canDelete = Boolean(
    detail &&
      !detail.gestionCerrada &&
      !detail.conciliado &&
      !detail.automatico &&
      detail.eliminable !== false
  );

  const canDuplicate = Boolean(detail && detail.duplicable !== false);

  const hasGlosa2 = useMemo(
    () => Boolean(detail?.lineas.some((l) => (l.Glosa_2 || '').trim().length > 0)),
    [detail]
  );

  const hasDistinctLineDates = useMemo(
    () => Boolean(detail?.lineas.some((l) => l.fecha && detail.fecha && l.fecha !== detail.fecha)),
    [detail]
  );

  const totals = useMemo(() => {
    let debeBs = 0;
    let haberBs = 0;
    let debeUsd = 0;
    let haberUsd = 0;
    if (detail) {
      for (const line of detail.lineas) {
        debeBs += line.debeBs || 0;
        haberBs += line.haberBs || 0;
        debeUsd += line.debeUsd || 0;
        haberUsd += line.haberUsd || 0;
      }
    }
    return { debeBs, haberBs, debeUsd, haberUsd };
  }, [detail]);

  const handleDuplicate = async () => {
    if (!detail) return;
    if (!navigator.onLine) {
      setError(t.forms.errOffline);
      return;
    }
    setError(null);
    setSuccessMsg(null);
    setDuplicating(true);
    const res = await confirmedMutations.contabilidadDuplicate({
      id: detail.id,
      asientoId: detail.id,
      requestId: duplicateRequestIdRef.current,
    });
    setDuplicating(false);
    if (!res.ok) {
      setError(res.error || t.common.errorTitle);
      return;
    }
    duplicateRequestIdRef.current = createRequestId('dup');
    setSuccessMsg(t.asientoDetail.duplicadoOk);
    onChanged?.();
  };

  const handleDelete = async () => {
    if (!detail) return;
    if (!navigator.onLine) {
      setError(t.forms.errOffline);
      return;
    }
    setError(null);
    setDeleting(true);
    const res = await confirmedMutations.contabilidadDelete({
      id: detail.id,
      asientoId: detail.id,
      version: detail.version,
    });
    setDeleting(false);
    if (!res.ok) {
      setError(res.error || t.common.errorTitle);
      return;
    }
    onChanged?.();
    onClose();
  };

  const isHistoricalView = Boolean(historicalDetail) || explicitImportacion;
  const historicalAccountName = useMemo(() => {
    if (!historicalDetail) return '';
    const acc = historicalDetail.cuentaId ? accountsByKey.get(historicalDetail.cuentaId) : undefined;
    return acc ? getAccountDisplayName(acc, lang) : historicalDetail.cuentaNombre;
  }, [historicalDetail, accountsByKey, lang]);

  const historicalLockReasons = useMemo(() => {
    if (!historicalDetail) return [];
    const reasons: string[] = [];
    if (historicalDetail.gestionCerrada) reasons.push(t.asientoDetail.bloqueoGestionCerrada);
    if (historicalDetail.conciliado) reasons.push(t.asientoDetail.bloqueoConciliadoMov);
    if (historicalDetail.vinculadoIglesia) reasons.push(t.asientoDetail.bloqueoIglesia);
    return reasons;
  }, [historicalDetail, t]);

  const canEditHist = Boolean(
    historicalDetail &&
      !historicalDetail.gestionCerrada &&
      !historicalDetail.conciliado &&
      !historicalDetail.vinculadoIglesia
  );
  const canDeleteHist = canEditHist;
  const canDuplicateHist = Boolean(historicalDetail);

  const mapHistErrorKey = (key: HistoricalEditErrorKey): string => {
    switch (key) {
      case 'errFecha':
        return t.forms.errFecha;
      case 'errFechaGestion':
        return t.asientoDetail.errFechaGestion;
      case 'errCuentas':
        return t.forms.errCuentas;
      case 'errImportesInvalidos':
        return t.asientoDetail.errImportesInvalidos;
      case 'errDebeOHaber':
        return t.asientoDetail.errDebeOHaber;
      case 'errTc':
        return t.forms.errTc;
    }
  };

  const handleStartHistEdit = () => {
    if (!historicalDetail || !canEditHist) return;
    setError(null);
    setSuccessMsg(null);
    setHistDeletePreview(null);
    const initial = buildInitialHistoricalEditDraft(historicalDetail);
    setHistInitialDraft(initial);
    setHistDraft(initial);
    setShowHistGlosa2(Boolean(initial.glosa2.trim()));
    setHistEditPreview(null);
    histEditRequestIdRef.current = createRequestId('hist_upd');
    setHistEditing(true);
  };

  const updateHistDraft = (patch: Partial<HistoricalEditDraft>) => {
    setHistDraft((prev) => (prev ? { ...prev, ...patch } : prev));
    setHistEditPreview(null);
    setError(null);
  };

  const histEquivalents = useMemo(() => {
    if (!histDraft) return { debe: null as number | null, haber: null as number | null };
    const tc = toNullableNumber(histDraft.tcText);
    if (!tc || tc <= 0) return { debe: null, haber: null };
    const round2 = (n: number) => Math.round(n * 100) / 100;
    const convert = (rawText: string) => {
      const val = toNullableNumber(rawText);
      if (val === null || val <= 0) return null;
      return histDraft.monedaOriginal === 'Bs' ? round2(val / tc) : round2(val * tc);
    };
    return {
      debe: convert(histDraft.debeText),
      haber: convert(histDraft.haberText),
    };
  }, [histDraft]);

  const commitHistoricalUpdate = async (
    changes: Record<string, unknown>,
    confirmarDescuadre: boolean
  ) => {
    if (!historicalDetail) return;
    if (!navigator.onLine) {
      setError(t.forms.errOffline);
      return;
    }
    setError(null);
    setHistSaving(true);
    const saveRes = await confirmedMutations.historicoUpdate({
      id: historicalDetail.id,
      version: historicalDetail.asientoVersion,
      requestId: histEditRequestIdRef.current,
      confirmarDescuadre,
      changes,
    });
    setHistSaving(false);
    if (!saveRes.ok) {
      setError(saveRes.error || t.common.errorTitle);
      return;
    }
    histEditRequestIdRef.current = createRequestId('hist_upd');
    onChanged?.();
    onClose();
  };

  const handleHistEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!historicalDetail || !histInitialDraft || !histDraft) return;
    setError(null);

    if (!navigator.onLine) {
      setError(t.forms.errOffline);
      return;
    }

    const { changes, errorKey } = buildHistoricalChanges(
      historicalDetail,
      histInitialDraft,
      histDraft
    );
    if (errorKey) {
      setError(mapHistErrorKey(errorKey));
      return;
    }
    if (Object.keys(changes).length === 0) {
      setError(t.asientoDetail.sinCambios);
      return;
    }

    setHistPreviewLoading(true);
    const previewRes = await previewHistorico({
      id: historicalDetail.id,
      version: historicalDetail.asientoVersion,
      changes,
    });
    setHistPreviewLoading(false);

    if (!previewRes.ok) {
      setError(previewRes.error || t.common.errorTitle);
      return;
    }

    const normalized = normalizeHistoricoPreview(previewRes.data);
    if (normalized.requiereConfirmacion) {
      setHistEditPreview({ result: normalized, changes });
      return;
    }

    await commitHistoricalUpdate(changes, false);
  };

  const handleStartHistDelete = async () => {
    if (!historicalDetail || !canDeleteHist) return;
    if (histDeletePreview) {
      setHistDeletePreview(null);
      return;
    }
    if (!navigator.onLine) {
      setError(t.forms.errOffline);
      return;
    }
    setError(null);
    setHistDeletePreviewLoading(true);
    const previewRes = await previewHistorico({
      id: historicalDetail.id,
      version: historicalDetail.asientoVersion,
      eliminar: true,
    });
    setHistDeletePreviewLoading(false);
    if (!previewRes.ok) {
      setError(previewRes.error || t.common.errorTitle);
      return;
    }
    histDeleteRequestIdRef.current = createRequestId('hist_del');
    setHistDeletePreview(normalizeHistoricoPreview(previewRes.data));
  };

  const handleConfirmHistDelete = async () => {
    if (!historicalDetail || !histDeletePreview) return;
    if (!navigator.onLine) {
      setError(t.forms.errOffline);
      return;
    }
    setError(null);
    setHistDeleting(true);
    const delRes = await confirmedMutations.historicoDelete({
      id: historicalDetail.id,
      version: historicalDetail.asientoVersion,
      requestId: histDeleteRequestIdRef.current,
      confirmarDescuadre: Boolean(histDeletePreview.requiereConfirmacion),
    });
    setHistDeleting(false);
    if (!delRes.ok) {
      setError(delRes.error || t.common.errorTitle);
      return;
    }
    histDeleteRequestIdRef.current = createRequestId('hist_del');
    onChanged?.();
    onClose();
  };

  // Switch seamlessly into the edit modal preserving all entry fields & auto-showing Glosa 2 when present
  if (editing && detail && !isHistoricalView) {
    return (
      <MovementFormModal
        mode="asiento"
        accounts={accounts}
        defaultTc={detail.tc ?? defaultTc}
        editAsiento={detail}
        onClose={() => setEditing(false)}
        onSaved={() => {
          setEditing(false);
          onChanged?.();
          onClose();
        }}
      />
    );
  }

  // Duplicate a historical movement as a draft of a new normal entry
  if (duplicatingHistorical && historicalDetail && isHistoricalView) {
    const draftFecha = historicalDetail.gestionCerrada
      ? todayIsoDate()
      : historicalDetail.fecha || todayIsoDate();
    const draftTc = historicalDetail.gestionCerrada
      ? (defaultTc ?? historicalDetail.tc)
      : (historicalDetail.tc ?? defaultTc);

    return (
      <MovementFormModal
        mode="asiento"
        accounts={accounts}
        defaultTc={draftTc}
        draftAsiento={{
          fecha: draftFecha,
          tc: draftTc,
          glosa1: historicalDetail.glosa1,
          glosa2: historicalDetail.glosa2,
          draftHint: t.asientoDetail.duplicarHistoricoHint,
          lineas: [
            {
              ID_Cuenta: historicalDetail.cuentaId,
              Moneda_Original: historicalDetail.monedaOriginal,
              Debe_Original: historicalDetail.debeOriginal,
              Haber_Original: historicalDetail.haberOriginal,
              debeBs: historicalDetail.debeBs,
              haberBs: historicalDetail.haberBs,
              debeUsd: historicalDetail.debeUsd,
              haberUsd: historicalDetail.haberUsd,
              Glosa_1: historicalDetail.glosa1,
              Glosa_2: historicalDetail.glosa2,
            },
          ],
        }}
        onClose={() => setDuplicatingHistorical(false)}
        onSaved={() => {
          setDuplicatingHistorical(false);
          onChanged?.();
          onClose();
        }}
      />
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="asiento-detail-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !modalBusy && !histEditing) {
          onClose();
        }
      }}
    >
      <div
        className={`w-full ${
          isHistoricalView ? 'max-w-xl' : 'max-w-4xl'
        } max-h-[92dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden`}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3 bg-white shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 id="asiento-detail-title" className="text-sm sm:text-base font-bold text-slate-900 truncate">
                {isHistoricalView
                  ? histEditing
                    ? t.asientoDetail.editarHistorico
                    : t.asientoDetail.titleHistorico
                  : t.asientoDetail.title}
              </h2>
              {!isHistoricalView && detail?.tipo && (
                <span className="text-[11px] font-semibold text-emerald-700 uppercase tracking-wide">
                  {detail.tipo}
                </span>
              )}
            </div>
            {!isHistoricalView && (
              <p className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                {detail?.id || asientoId}
                {loadingServer ? ` · ${t.asientoDetail.cargandoServidor}` : ''}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={modalBusy}
            aria-label={t.pwa.close}
            className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          {loadingLocal && !detail && !historicalDetail ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
              <RefreshCw className="h-4 w-4 animate-spin text-emerald-600" />
              <span>{t.common.loading}</span>
            </div>
          ) : isHistoricalView ? (
            !historicalDetail ? (
              <div className="py-10 text-center text-xs text-slate-500">
                {t.asientoDetail.sinLineas}
              </div>
            ) : histEditing && histDraft ? (
              <form id="hist-edit-form" onSubmit={(e) => void handleHistEditSubmit(e)} className="space-y-3">
                {/* Fecha + TC histórico */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="hist-edit-fecha" className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {t.asientoDetail.fecha}
                    </label>
                    <input
                      id="hist-edit-fecha"
                      type="date"
                      required
                      min={historicalDetail.gestionFechaInicio || undefined}
                      max={historicalDetail.gestionFechaFin || undefined}
                      value={histDraft.fecha}
                      onChange={(e) => updateHistDraft({ fecha: e.target.value })}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 min-h-[38px] text-xs font-mono text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="hist-edit-tc" className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {t.asientoDetail.tcHistorico}
                    </label>
                    <input
                      id="hist-edit-tc"
                      type="text"
                      inputMode="decimal"
                      required
                      value={histDraft.tcText}
                      onChange={(e) => updateHistDraft({ tcText: e.target.value })}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 min-h-[38px] text-xs font-mono tabular-nums text-right text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Cuenta */}
                <div>
                  <label htmlFor="hist-edit-cuenta" className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {t.asientoDetail.cuenta}
                  </label>
                  <AccountCombobox
                    id="hist-edit-cuenta"
                    accounts={imputableAccounts}
                    value={histDraft.cuentaId}
                    onChange={(accId) => updateHistDraft({ cuentaId: accId })}
                  />
                </div>

                {/* Moneda + Debe + Haber */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
                  <div className="sm:col-span-4">
                    <span className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {t.asientoDetail.monedaOriginal}
                    </span>
                    <div className="grid grid-cols-2 rounded-lg border border-slate-200 bg-slate-50 p-0.5 min-h-[38px]">
                      {(['Bs', 'USD'] as CurrencyCode[]).map((cur) => (
                        <button
                          key={cur}
                          type="button"
                          onClick={() => updateHistDraft({ monedaOriginal: cur })}
                          className={`rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                            histDraft.monedaOriginal === cur
                              ? 'bg-emerald-600 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {cur}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="sm:col-span-4">
                    <label htmlFor="hist-edit-debe" className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {t.asientoDetail.debe} ({histDraft.monedaOriginal})
                    </label>
                    <input
                      id="hist-edit-debe"
                      type="text"
                      inputMode="decimal"
                      value={histDraft.debeText}
                      onChange={(e) => updateHistDraft({ debeText: e.target.value })}
                      onBlur={() => {
                        const val = toNullableNumber(histDraft.debeText);
                        if (val !== null) {
                          const nextText = formatMonetaryInput(val);
                          if (nextText !== histDraft.debeText) {
                            setHistDraft((prev) => (prev ? { ...prev, debeText: nextText } : prev));
                          }
                        }
                      }}
                      placeholder="0,00"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 min-h-[38px] text-xs font-mono font-bold tabular-nums text-right text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                    {histEquivalents.debe !== null && (
                      <p className="mt-1 text-[11px] font-mono tabular-nums text-emerald-700 text-right">
                        {t.forms.equivalente}: {formatAmount(histEquivalents.debe, lang)}{' '}
                        {histDraft.monedaOriginal === 'Bs' ? 'USD' : 'Bs'}
                      </p>
                    )}
                  </div>
                  <div className="sm:col-span-4">
                    <label htmlFor="hist-edit-haber" className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {t.asientoDetail.haber} ({histDraft.monedaOriginal})
                    </label>
                    <input
                      id="hist-edit-haber"
                      type="text"
                      inputMode="decimal"
                      value={histDraft.haberText}
                      onChange={(e) => updateHistDraft({ haberText: e.target.value })}
                      onBlur={() => {
                        const val = toNullableNumber(histDraft.haberText);
                        if (val !== null) {
                          const nextText = formatMonetaryInput(val);
                          if (nextText !== histDraft.haberText) {
                            setHistDraft((prev) => (prev ? { ...prev, haberText: nextText } : prev));
                          }
                        }
                      }}
                      placeholder="0,00"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 min-h-[38px] text-xs font-mono font-bold tabular-nums text-right text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                    {histEquivalents.haber !== null && (
                      <p className="mt-1 text-[11px] font-mono tabular-nums text-emerald-700 text-right">
                        {t.forms.equivalente}: {formatAmount(histEquivalents.haber, lang)}{' '}
                        {histDraft.monedaOriginal === 'Bs' ? 'USD' : 'Bs'}
                      </p>
                    )}
                  </div>
                </div>

                {/* Glosa 1 + Optional Glosa 2 */}
                <div className="space-y-2">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label htmlFor="hist-edit-glosa1" className="text-[11px] font-semibold text-slate-600">
                        {t.asientoDetail.glosa1}
                      </label>
                      {!showHistGlosa2 ? (
                        <button
                          type="button"
                          onClick={() => setShowHistGlosa2(true)}
                          className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                        >
                          {t.forms.anadirGlosa}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setShowHistGlosa2(false);
                            updateHistDraft({ glosa2: '' });
                          }}
                          className="text-[11px] font-medium text-slate-500 hover:text-slate-700 cursor-pointer"
                        >
                          {t.forms.ocultarGlosa2}
                        </button>
                      )}
                    </div>
                    <input
                      id="hist-edit-glosa1"
                      type="text"
                      value={histDraft.glosa1}
                      onChange={(e) => updateHistDraft({ glosa1: e.target.value })}
                      placeholder={t.forms.glosa1Placeholder}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 min-h-[38px] text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>

                  {showHistGlosa2 && (
                    <div>
                      <label htmlFor="hist-edit-glosa2" className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {t.asientoDetail.glosa2}
                      </label>
                      <input
                        id="hist-edit-glosa2"
                        type="text"
                        value={histDraft.glosa2}
                        onChange={(e) => updateHistDraft({ glosa2: e.target.value })}
                        placeholder={t.forms.glosa2Placeholder}
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 min-h-[38px] text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                  )}
                </div>

                {/* Imbalance preview confirmation when requiereConfirmacion is true */}
                {histEditPreview && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50/90 p-3.5 space-y-2.5">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs font-semibold text-amber-950">
                          {t.asientoDetail.previewDescuadreTitle}
                        </p>
                        <p className="text-xs text-amber-900 mt-0.5">
                          {t.asientoDetail.previewDescuadreDesc}
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2 rounded-lg border border-amber-200 bg-white/80 p-2.5 text-xs">
                      <div>
                        <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                          {t.asientoDetail.descuadreAnterior}
                        </span>
                        <span className="font-mono font-semibold tabular-nums text-slate-900">
                          {formatAmount(histEditPreview.result.diferenciaAntesBs, lang)} Bs
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                          {t.asientoDetail.nuevoDescuadre}
                        </span>
                        <span className="font-mono font-semibold tabular-nums text-amber-800">
                          {formatAmount(histEditPreview.result.diferenciaDespuesBs, lang)} Bs
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                          {t.asientoDetail.variacion}
                        </span>
                        <span className="font-mono font-semibold tabular-nums text-rose-700">
                          {histEditPreview.result.variacionBs > 0 ? '+' : ''}
                          {formatAmount(histEditPreview.result.variacionBs, lang)} Bs
                        </span>
                      </div>
                    </div>
                    {histEditPreview.result.advertencias.length > 0 && (
                      <ul className="list-disc pl-5 text-xs text-amber-900 space-y-0.5">
                        {histEditPreview.result.advertencias.map((msg, i) => (
                          <li key={i}>{msg}</li>
                        ))}
                      </ul>
                    )}
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setHistEditPreview(null)}
                        disabled={histSaving}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        {t.forms.cancelar}
                      </button>
                      <button
                        type="button"
                        onClick={() => void commitHistoricalUpdate(histEditPreview.changes, true)}
                        disabled={histSaving}
                        className="rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer disabled:opacity-50"
                      >
                        {histSaving ? t.forms.guardando : t.asientoDetail.confirmarDescuadreGuardar}
                      </button>
                    </div>
                  </div>
                )}

                {error && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 flex items-start gap-2 text-xs text-rose-800">
                    <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}
              </form>
            ) : (
              <div className="space-y-3">
                {/* Lock restriction notice for historical movement */}
                {historicalLockReasons.length > 0 && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-900">
                    <Lock className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      {historicalLockReasons.map((reason, idx) => (
                        <p key={idx}>{reason}</p>
                      ))}
                    </div>
                  </div>
                )}

                {/* Compact primary details */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 divide-y divide-slate-200 overflow-hidden">
                  <div className="px-3.5 py-2.5 bg-white">
                    <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      {t.asientoDetail.cuenta}
                    </span>
                    <span className="text-sm font-semibold text-slate-900">
                      {historicalAccountName || t.common.noData}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 divide-x divide-slate-200">
                    <div className="px-3 py-2">
                      <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        {t.asientoDetail.fecha}
                      </span>
                      <span className="font-mono text-xs font-semibold text-slate-900">
                        {formatDateDDMMYYYY(historicalDetail.fecha)}
                      </span>
                    </div>
                    <div className="px-3 py-2">
                      <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        {t.asientoDetail.monedaOriginal}
                      </span>
                      <span className="text-xs font-semibold text-slate-900">
                        {historicalDetail.monedaOriginal}
                      </span>
                    </div>
                    <div className="px-3 py-2">
                      <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        {t.asientoDetail.tcHistorico}
                      </span>
                      <span className="font-mono text-xs font-semibold tabular-nums text-emerald-700">
                        {formatRate(historicalDetail.tc, lang)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Glosas */}
                <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden">
                  <div className="px-3.5 py-2">
                    <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      {t.asientoDetail.glosa1}
                    </span>
                    <p className="text-xs text-slate-800 mt-0.5 break-words">
                      {historicalDetail.glosa1 || t.common.noData}
                    </p>
                  </div>
                  {(historicalDetail.glosa2 || '').trim().length > 0 && (
                    <div className="px-3.5 py-2">
                      <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        {t.asientoDetail.glosa2}
                      </span>
                      <p className="text-xs text-slate-600 mt-0.5 break-words">
                        {historicalDetail.glosa2}
                      </p>
                    </div>
                  )}
                </div>

                {/* Compact amounts grid */}
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="grid grid-cols-2 divide-x divide-y divide-slate-200 text-xs">
                    <div className="px-3.5 py-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-500">
                        {t.asientoDetail.debeBs}
                      </span>
                      <span
                        className={`font-mono tabular-nums ${
                          historicalDetail.monedaOriginal === 'Bs' && historicalDetail.debeBs > 0
                            ? 'font-bold text-slate-900'
                            : 'font-medium text-slate-700'
                        }`}
                      >
                        {formatAmount(historicalDetail.debeBs, lang)}
                      </span>
                    </div>
                    <div className="px-3.5 py-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-500">
                        {t.asientoDetail.haberBs}
                      </span>
                      <span
                        className={`font-mono tabular-nums ${
                          historicalDetail.monedaOriginal === 'Bs' && historicalDetail.haberBs > 0
                            ? 'font-bold text-slate-900'
                            : 'font-medium text-slate-700'
                        }`}
                      >
                        {formatAmount(historicalDetail.haberBs, lang)}
                      </span>
                    </div>
                    <div className="px-3.5 py-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-500">
                        {t.asientoDetail.debeUsd}
                      </span>
                      <span
                        className={`font-mono tabular-nums ${
                          historicalDetail.monedaOriginal === 'USD' && historicalDetail.debeUsd > 0
                            ? 'font-bold text-emerald-800'
                            : 'font-medium text-slate-700'
                        }`}
                      >
                        {formatAmount(historicalDetail.debeUsd, lang)}
                      </span>
                    </div>
                    <div className="px-3.5 py-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-500">
                        {t.asientoDetail.haberUsd}
                      </span>
                      <span
                        className={`font-mono tabular-nums ${
                          historicalDetail.monedaOriginal === 'USD' && historicalDetail.haberUsd > 0
                            ? 'font-bold text-emerald-800'
                            : 'font-medium text-slate-700'
                        }`}
                      >
                        {formatAmount(historicalDetail.haberUsd, lang)}
                      </span>
                    </div>
                    <div className="px-3.5 py-2 flex items-center justify-between gap-2 bg-slate-50/60">
                      <span className="text-[11px] font-medium text-slate-500">
                        {t.asientoDetail.debeHoyBs}
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-slate-900">
                        {formatAmount(historicalDetail.debeHoyBs, lang)}
                      </span>
                    </div>
                    <div className="px-3.5 py-2 flex items-center justify-between gap-2 bg-slate-50/60">
                      <span className="text-[11px] font-medium text-slate-500">
                        {t.asientoDetail.haberHoyBs}
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-slate-900">
                        {formatAmount(historicalDetail.haberHoyBs, lang)}
                      </span>
                    </div>
                  </div>
                </div>

                {error && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 flex items-start gap-2 text-xs text-rose-800">
                    <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}

                {/* Individual historical delete preview & confirmation */}
                {histDeletePreview && (
                  <div className="rounded-xl border border-rose-300 bg-rose-50/90 p-3.5 space-y-2.5">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs font-semibold text-rose-900">
                          {t.asientoDetail.confirmarEliminarHistoricoTitle}
                        </p>
                        <p className="text-xs text-rose-800 mt-0.5">
                          {t.asientoDetail.confirmarEliminarHistoricoDesc}
                        </p>
                      </div>
                    </div>

                    <div className="rounded-lg border border-rose-200 bg-white/90 px-3 py-2 text-xs space-y-1">
                      <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        {t.asientoDetail.movimientoAEliminar}
                      </span>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-slate-800">
                        <span className="font-medium">
                          {formatDateDDMMYYYY(historicalDetail.fecha)} · {historicalAccountName}
                        </span>
                        <span className="font-mono font-semibold tabular-nums">
                          {historicalDetail.debeBs > 0
                            ? `${t.asientoDetail.debe}: ${formatAmount(historicalDetail.debeBs, lang)} Bs`
                            : `${t.asientoDetail.haber}: ${formatAmount(historicalDetail.haberBs, lang)} Bs`}
                        </span>
                      </div>
                      {historicalDetail.glosa1 && (
                        <p className="text-[11px] text-slate-600">{historicalDetail.glosa1}</p>
                      )}
                    </div>

                    <div className="rounded-lg border border-rose-200 bg-white/90 p-2.5 space-y-1.5">
                      <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        {t.asientoDetail.consecuenciasCuadre}
                      </span>
                      <div className="grid grid-cols-3 gap-2 text-xs">
                        <div>
                          <span className="block text-[10px] text-slate-500">
                            {t.asientoDetail.descuadreAnterior}
                          </span>
                          <span className="font-mono font-semibold tabular-nums text-slate-900">
                            {formatAmount(histDeletePreview.diferenciaAntesBs, lang)} Bs
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-slate-500">
                            {t.asientoDetail.nuevoDescuadre}
                          </span>
                          <span className="font-mono font-semibold tabular-nums text-rose-800">
                            {formatAmount(histDeletePreview.diferenciaDespuesBs, lang)} Bs
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-slate-500">
                            {t.asientoDetail.variacion}
                          </span>
                          <span className="font-mono font-semibold tabular-nums text-rose-700">
                            {histDeletePreview.variacionBs > 0 ? '+' : ''}
                            {formatAmount(histDeletePreview.variacionBs, lang)} Bs
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setHistDeletePreview(null)}
                        disabled={histDeleting}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        {t.forms.cancelar}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleConfirmHistDelete()}
                        disabled={histDeleting}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>
                          {histDeleting
                            ? t.asientoDetail.eliminando
                            : histDeletePreview.requiereConfirmacion
                              ? t.asientoDetail.confirmarDescuadreEliminar
                              : t.asientoDetail.siEliminar}
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )
          ) : !detail ? (
            <div className="py-10 text-center text-xs text-slate-500">
              {t.asientoDetail.sinLineas}
            </div>
          ) : (
            <>
              {/* Metadata bar */}
              <div className="grid grid-cols-2 sm:grid-cols-5 rounded-xl border border-slate-200 bg-slate-50/70 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 overflow-hidden">
                <div className="px-3 py-2">
                  <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    {t.asientoDetail.fecha}
                  </span>
                  <span className="font-mono text-xs font-semibold text-slate-900">
                    {formatDateDDMMYYYY(detail.fecha)}
                  </span>
                </div>
                <div className="px-3 py-2">
                  <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    {t.asientoDetail.tc}
                  </span>
                  <span className="font-mono text-xs font-semibold tabular-nums text-emerald-700">
                    {formatRate(detail.tc, lang)}
                  </span>
                </div>
                <div className="px-3 py-2">
                  <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    {t.asientoDetail.gestion}
                  </span>
                  <span className="font-mono text-xs font-semibold text-slate-800">
                    {detail.gestion ? formatGestionLabel(detail.gestion) : t.common.noData}
                  </span>
                </div>
                <div className="px-3 py-2">
                  <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    {t.asientoDetail.estado}
                  </span>
                  <span className="text-xs font-medium text-slate-800">
                    {detail.estado || t.common.noData}
                  </span>
                </div>
                <div className="px-3 py-2 col-span-2 sm:col-span-1">
                  <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    {t.asientoDetail.version}
                  </span>
                  <span className="font-mono text-xs text-slate-700">
                    {detail.version !== '' && detail.version !== undefined ? String(detail.version) : t.common.noData}
                  </span>
                </div>
              </div>

              {/* Lock restriction notice */}
              {lockReasons.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-900">
                  <Lock className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    {lockReasons.map((reason, idx) => (
                      <p key={idx}>{reason}</p>
                    ))}
                  </div>
                </div>
              )}

              {/* Lines table */}
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="overflow-x-auto ledger-scroll">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        {hasDistinctLineDates && (
                          <th className="py-2 px-2.5 text-left border-r border-slate-200/70 whitespace-nowrap">
                            {t.diario.cols.fecha}
                          </th>
                        )}
                        <th className="py-2 px-2.5 text-left border-r border-slate-200/70 whitespace-nowrap">
                          {t.forms.itemCol}
                        </th>
                        <th className="py-2 px-2.5 text-left border-r border-slate-200/70 whitespace-nowrap">
                          {t.forms.glosa1}
                        </th>
                        {hasGlosa2 && (
                          <th className="py-2 px-2.5 text-left border-r border-slate-200/70 whitespace-nowrap">
                            {t.forms.glosa2}
                          </th>
                        )}
                        <th className="py-2 px-2.5 text-right border-r border-slate-200/70 whitespace-nowrap">
                          {t.forms.debeBs}
                        </th>
                        <th className="py-2 px-2.5 text-right border-r border-slate-200/70 whitespace-nowrap">
                          {t.forms.haberBs}
                        </th>
                        <th className="py-2 px-2.5 text-right border-r border-slate-200/70 whitespace-nowrap">
                          {t.forms.debeUsd}
                        </th>
                        <th className="py-2 px-2.5 text-right whitespace-nowrap">
                          {t.forms.haberUsd}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {detail.lineas.length === 0 ? (
                        <tr>
                          <td
                            colSpan={6 + (hasGlosa2 ? 1 : 0) + (hasDistinctLineDates ? 1 : 0)}
                            className="py-8 text-center text-slate-500"
                          >
                            {t.asientoDetail.sinLineas}
                          </td>
                        </tr>
                      ) : (
                        detail.lineas.map((line, idx) => {
                          const acc = accountsByKey.get(line.ID_Cuenta) || (line.codigo ? accountsByKey.get(line.codigo) : undefined);
                          const label = acc
                            ? `${acc.codigo} — ${getAccountDisplayName(acc, lang)}`
                            : [line.codigo, line.nombre].filter(Boolean).join(' — ') || line.ID_Cuenta;
                          const isBsOrig = line.Moneda_Original === 'Bs';
                          const isUsdOrig = line.Moneda_Original === 'USD';

                          return (
                            <tr key={line.id || `dl-${idx}`} className="hover:bg-slate-50/60">
                              {hasDistinctLineDates && (
                                <td className="py-1.5 px-2.5 border-r border-slate-100 font-mono text-slate-600 whitespace-nowrap">
                                  {formatDateDDMMYYYY(line.fecha || detail.fecha)}
                                </td>
                              )}
                              <td className="py-1.5 px-2.5 border-r border-slate-100 font-medium text-slate-900">
                                {label}
                              </td>
                              <td className="py-1.5 px-2.5 border-r border-slate-100 text-slate-700">
                                {line.Glosa_1 || ''}
                              </td>
                              {hasGlosa2 && (
                                <td className="py-1.5 px-2.5 border-r border-slate-100 text-slate-500">
                                  {line.Glosa_2 || ''}
                                </td>
                              )}
                              <td
                                className={`py-1.5 px-2.5 border-r border-slate-100 text-right font-mono tabular-nums whitespace-nowrap ${
                                  isBsOrig && line.debeBs > 0 ? 'font-bold text-slate-900' : 'text-slate-700'
                                }`}
                              >
                                {line.debeBs > 0 ? formatAmount(line.debeBs, lang) : ''}
                              </td>
                              <td
                                className={`py-1.5 px-2.5 border-r border-slate-100 text-right font-mono tabular-nums whitespace-nowrap ${
                                  isBsOrig && line.haberBs > 0 ? 'font-bold text-slate-900' : 'text-slate-700'
                                }`}
                              >
                                {line.haberBs > 0 ? formatAmount(line.haberBs, lang) : ''}
                              </td>
                              <td
                                className={`py-1.5 px-2.5 border-r border-slate-100 text-right font-mono tabular-nums whitespace-nowrap ${
                                  isUsdOrig && line.debeUsd > 0 ? 'font-bold text-emerald-800' : 'text-slate-600'
                                }`}
                              >
                                {line.debeUsd > 0 ? formatAmount(line.debeUsd, lang) : ''}
                              </td>
                              <td
                                className={`py-1.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap ${
                                  isUsdOrig && line.haberUsd > 0 ? 'font-bold text-emerald-800' : 'text-slate-600'
                                }`}
                              >
                                {line.haberUsd > 0 ? formatAmount(line.haberUsd, lang) : ''}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                    {detail.lineas.length > 0 && (
                      <tfoot>
                        <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                          <td
                            colSpan={2 + (hasGlosa2 ? 1 : 0) + (hasDistinctLineDates ? 1 : 0)}
                            className="py-2 px-2.5 border-r border-slate-200/70"
                          >
                            {t.forms.totales}
                          </td>
                          <td className="py-2 px-2.5 text-right font-mono tabular-nums border-r border-slate-200/70 whitespace-nowrap">
                            {formatAmount(totals.debeBs, lang)}
                          </td>
                          <td className="py-2 px-2.5 text-right font-mono tabular-nums border-r border-slate-200/70 whitespace-nowrap">
                            {formatAmount(totals.haberBs, lang)}
                          </td>
                          <td className="py-2 px-2.5 text-right font-mono tabular-nums border-r border-slate-200/70 whitespace-nowrap">
                            {formatAmount(totals.debeUsd, lang)}
                          </td>
                          <td className="py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatAmount(totals.haberUsd, lang)}
                          </td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>

              {error && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 flex items-start gap-2 text-xs text-rose-800">
                  <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {successMsg && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 flex items-start gap-2 text-xs text-emerald-800">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>{successMsg}</span>
                </div>
              )}

              {/* Explicit inline delete confirmation */}
              {confirmingDelete && (
                <div className="rounded-xl border border-rose-300 bg-rose-50/90 p-3.5 space-y-2.5">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-xs font-semibold text-rose-900">
                        {t.asientoDetail.confirmarEliminarTitle}
                      </p>
                      <p className="text-xs text-rose-800 mt-0.5">
                        {t.asientoDetail.confirmarEliminarDesc}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmingDelete(false)}
                      disabled={deleting}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      {t.forms.cancelar}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete()}
                      disabled={deleting}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{deleting ? t.asientoDetail.eliminando : t.asientoDetail.siEliminar}</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer actions */}
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
          {isHistoricalView ? (
            histEditing ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setHistEditing(false);
                    setHistEditPreview(null);
                    setError(null);
                  }}
                  disabled={histSaving || histPreviewLoading}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 min-h-[38px] text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-40"
                >
                  {t.forms.cancelar}
                </button>
                <button
                  type="submit"
                  form="hist-edit-form"
                  disabled={histSaving || histPreviewLoading || Boolean(histEditPreview)}
                  className="rounded-lg bg-emerald-600 px-4 py-2 min-h-[38px] text-xs font-semibold text-white hover:bg-emerald-700 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {histSaving
                    ? t.forms.guardando
                    : histPreviewLoading
                      ? t.forms.verificando
                      : t.forms.actualizar}
                </button>
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  {historicalDetail && (
                    <>
                      <button
                        type="button"
                        onClick={handleStartHistEdit}
                        disabled={!canEditHist || modalBusy}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 min-h-[38px] text-xs font-semibold text-white hover:bg-emerald-700 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        <span>{t.asientoDetail.editar}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setError(null);
                          setDuplicatingHistorical(true);
                        }}
                        disabled={!canDuplicateHist || modalBusy}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 min-h-[38px] text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        <span>{t.asientoDetail.duplicar}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleStartHistDelete()}
                        disabled={!canDeleteHist || modalBusy}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-2 min-h-[38px] text-xs font-medium text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>
                          {histDeletePreviewLoading ? t.forms.verificando : t.asientoDetail.eliminar}
                        </span>
                      </button>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={onClose}
                  disabled={modalBusy}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 min-h-[38px] text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-40 ml-auto"
                >
                  {t.pwa.close}
                </button>
              </>
            )
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {detail && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setEditing(true);
                      }}
                      disabled={!canEdit || deleting || duplicating}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 min-h-[38px] text-xs font-semibold text-white hover:bg-emerald-700 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>{t.asientoDetail.editar}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleDuplicate()}
                      disabled={!canDuplicate || deleting || duplicating}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 min-h-[38px] text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>{duplicating ? t.asientoDetail.duplicando : t.asientoDetail.duplicar}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setConfirmingDelete((v) => !v);
                      }}
                      disabled={!canDelete || deleting || duplicating}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-2 min-h-[38px] text-xs font-medium text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{t.asientoDetail.eliminar}</span>
                    </button>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={onClose}
                disabled={deleting || duplicating}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 min-h-[38px] text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-40 ml-auto"
              >
                {t.pwa.close}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
