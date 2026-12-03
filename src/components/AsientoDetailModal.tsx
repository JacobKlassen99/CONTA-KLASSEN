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
import { readAsientoDetailLocal } from '../local/accountingEngine';
import { normalizeAsientoDetail } from '../local/normalizers';
import { confirmedMutations, fetchAsientoDetail } from '../local/syncEngine';
import type { AccountItem, AsientoDetailRecord } from '../types/accounting';
import {
  createRequestId,
  formatAmount,
  formatDateDDMMYYYY,
  formatGestionLabel,
  formatRate,
  getAccountDisplayName,
} from '../utils/format';
import { MovementFormModal } from './MovementFormModal';

interface AsientoDetailModalProps {
  asientoId: string;
  gestion?: string;
  accounts: AccountItem[];
  defaultTc: number | null;
  onClose: () => void;
  onChanged?: () => void;
}

export const AsientoDetailModal: React.FC<AsientoDetailModalProps> = ({
  asientoId,
  gestion,
  accounts,
  defaultTc,
  onClose,
  onChanged,
}) => {
  const { t, lang } = useI18n();

  const [detail, setDetail] = useState<AsientoDetailRecord | null>(null);
  const [loadingLocal, setLoadingLocal] = useState(true);
  const [loadingServer, setLoadingServer] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [duplicating, setDuplicating] = useState(false);

  // Persistent requestId for duplicate retries
  const duplicateRequestIdRef = useRef<string>(createRequestId('dup'));

  const accountsByKey = useMemo(() => {
    const map = new Map<string, AccountItem>();
    for (const acc of accounts) {
      if (acc.id) map.set(acc.id, acc);
      if (acc.codigo) map.set(acc.codigo, acc);
    }
    return map;
  }, [accounts]);

  // Escape closes detail modal (unless editing or deleting)
  useEffect(() => {
    if (editing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deleting && !duplicating) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editing, deleting, duplicating, onClose]);

  useEffect(() => {
    let active = true;
    setLoadingLocal(true);
    setError(null);
    setSuccessMsg(null);
    setConfirmingDelete(false);
    duplicateRequestIdRef.current = createRequestId('dup');

    readAsientoDetailLocal(asientoId)
      .then((localDetail) => {
        if (!active) return;
        setDetail(localDetail);
        setLoadingLocal(false);
      })
      .catch(() => {
        if (!active) return;
        setLoadingLocal(false);
      });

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

    return () => {
      active = false;
    };
  }, [asientoId, gestion, accountsByKey]);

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

  // Switch seamlessly into the edit modal preserving all entry fields & auto-showing Glosa 2 when present
  if (editing && detail) {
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="asiento-detail-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !deleting && !duplicating) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-4xl max-h-[92dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3 bg-white shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 id="asiento-detail-title" className="text-sm sm:text-base font-bold text-slate-900 truncate">
                {t.asientoDetail.title}
              </h2>
              {detail?.tipo && (
                <span className="text-[11px] font-semibold text-emerald-700 uppercase tracking-wide">
                  {detail.tipo}
                </span>
              )}
            </div>
            <p className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
              {detail?.id || asientoId}
              {loadingServer ? ` · ${t.asientoDetail.cargandoServidor}` : ''}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={deleting || duplicating}
            aria-label={t.pwa.close}
            className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {loadingLocal && !detail ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
              <RefreshCw className="h-4 w-4 animate-spin text-emerald-600" />
              <span>{t.common.loading}</span>
            </div>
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
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 min-h-[38px] text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-40"
          >
            {t.pwa.close}
          </button>
        </div>
      </div>
    </div>
  );
};
