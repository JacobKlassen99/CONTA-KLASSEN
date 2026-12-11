import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCheck,
  CheckCircle2,
  Edit3,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  SkipForward,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react';
import { MovementFormModal } from '../components/MovementFormModal';
import {
  ConfirmAllModal,
  PendienteEditModal,
  ProgramadoModal,
  renderAccountNamesInline,
  TemplateModal,
  type ProgramadoSavedInfo,
} from '../components/RecurrentesModals';
import { EmptyStateBox, ErrorStateBox } from '../components/StateFeedback';
import { AdaptiveModal, SegmentedControl, StickyTableContainer } from '../components/ui/AppleUI';
import { useViewport } from '../hooks/useViewport';
import { useI18n } from '../i18n/I18nContext';
import {
  buildDraftFromPlantilla,
  formatScheduleFrequencyLabel,
  isDateInClosedGestion,
  normalizeAsientoTipo,
  type TemplateLaunchDraft,
} from '../local/recurrentesHelpers';
import {
  readPendientesLocal,
  readPlantillasLocal,
  readRecurrentesLocal,
  useLocalDataVersion,
} from '../local/store';
import {
  confirmedMutations,
  getSyncStatusSnapshot,
  runRecurrentesGenerate,
  subscribeSyncStatus,
} from '../local/syncEngine';
import type {
  AccountItem,
  AsientoTipo,
  GestionItem,
  PendingRecurrentItem,
  PlantillaItem,
  RecurrenteScheduleItem,
} from '../types/accounting';
import { formatAmount, formatDateDisplay } from '../utils/format';

type RecurrentesTab = 'plantillas' | 'programados' | 'pendientes';

interface RecurrentesViewProps {
  selectedGestion: string;
  accounts: AccountItem[];
  gestiones: GestionItem[];
  defaultTc: number | null;
}

export const RecurrentesView: React.FC<RecurrentesViewProps> = ({
  selectedGestion,
  accounts,
  gestiones,
  defaultTc,
}) => {
  const { t, lang } = useI18n();
  const { isMobile } = useViewport();
  const localVersion = useLocalDataVersion();

  const [online, setOnline] = useState<boolean>(() => getSyncStatusSnapshot().online);
  const [pendientes, setPendientes] = useState<PendingRecurrentItem[]>([]);
  const [recurrentes, setRecurrentes] = useState<RecurrenteScheduleItem[]>([]);
  const [plantillas, setPlantillas] = useState<PlantillaItem[]>([]);
  const [loadedOnce, setLoadedOnce] = useState(false);

  const [activeTab, setActiveTab] = useState<RecurrentesTab>('plantillas');
  const initialTabSelectedRef = useRef(false);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionWarning, setActionWarning] = useState<string | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showSuccessNotice = (msg: string) => {
    setActionNotice(msg);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => {
      setActionNotice(null);
      noticeTimerRef.current = null;
    }, 5000);
  };

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, []);

  // Filters for Plantillas
  const [tplSearch, setTplSearch] = useState('');
  const [tplOnlyFavorites, setTplOnlyFavorites] = useState(false);

  // Selection for Pendientes
  const [selectedPendIds, setSelectedPendIds] = useState<Set<string>>(new Set());

  // Modals
  const [launchDraft, setLaunchDraft] = useState<TemplateLaunchDraft | null>(null);
  const [editingTemplate, setEditingTemplate] = useState<PlantillaItem | null | undefined>(undefined); // undefined = closed, null = new
  const [deletingTemplate, setDeletingTemplate] = useState<PlantillaItem | null>(null);

  const [editingProgramado, setEditingProgramado] = useState<RecurrenteScheduleItem | null | undefined>(undefined); // undefined = closed, null = new
  const [deletingSchedule, setDeletingSchedule] = useState<RecurrenteScheduleItem | null>(null);

  const [editingPendiente, setEditingPendiente] = useState<PendingRecurrentItem | null>(null);
  const [confirmAllTargets, setConfirmAllTargets] = useState<PendingRecurrentItem[] | null>(null);

  useEffect(() => {
    return subscribeSyncStatus((snap) => setOnline(snap.online));
  }, []);

  useEffect(() => {
    let active = true;
    const g = selectedGestion || undefined;
    Promise.all([readPendientesLocal(g), readRecurrentesLocal(g), readPlantillasLocal()])
      .then(([localPend, localRec, localTpl]) => {
        if (!active) return;
        setPendientes(localPend);
        setRecurrentes(localRec);
        setPlantillas(localTpl);
        setLoadedOnce(true);

        if (!initialTabSelectedRef.current) {
          initialTabSelectedRef.current = true;
          if (localPend.length > 0) {
            setActiveTab('pendientes');
          }
        }
      })
      .catch(() => {
        if (!active) return;
        setPendientes([]);
        setRecurrentes([]);
        setPlantillas([]);
        setLoadedOnce(true);
      });
    return () => {
      active = false;
    };
  }, [selectedGestion, localVersion]);

  // Keep selected pending IDs valid as list updates
  useEffect(() => {
    const validIds = new Set(pendientes.map((p) => p.id).filter(Boolean) as string[]);
    setSelectedPendIds((prev) => {
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [pendientes]);

  const filteredPlantillas = useMemo(() => {
    const q = tplSearch.trim().toLowerCase();
    return plantillas.filter((tpl) => {
      if (tplOnlyFavorites && !tpl.favorito) return false;
      if (!q) return true;
      const acctNames = renderAccountNamesInline(tpl.datos, accounts, lang).toLowerCase();
      return (
        tpl.nombre.toLowerCase().includes(q) ||
        (tpl.glosa1 || '').toLowerCase().includes(q) ||
        acctNames.includes(q)
      );
    });
  }, [plantillas, tplOnlyFavorites, tplSearch, accounts, lang]);

  const tipoLabel = (raw?: string) => {
    const k = normalizeAsientoTipo(raw, 'MANUAL') as AsientoTipo;
    return t.recurrentes.tipos[k] || k;
  };

  const tipoBadgeClass = (raw?: string) => {
    const k = normalizeAsientoTipo(raw, 'MANUAL') as AsientoTipo;
    if (k === 'INGRESO') return 'bg-[#E5F5ED] text-[#006B52]';
    if (k === 'GASTO') return 'bg-[#FDECEC] text-[#B83232]';
    if (k === 'TRASPASO') return 'bg-[#EDF4FC] text-[#1B5EA8]';
    return 'bg-[#EEEDF7] text-[#4E4C8A]';
  };

  const freqLabel = (rec: RecurrenteScheduleItem) =>
    formatScheduleFrequencyLabel(rec, {
      frecuencias: t.recurrentes.frecuencias,
      cadaLabel: t.recurrentes.cadaLabel,
      diaLabel: t.recurrentes.diaLabel,
      unidadesPlural: t.recurrentes.unidadesPlural,
      noData: t.common.noData,
    });

  const estadoLabel = (raw?: string) => {
    const u = String(raw || '').toUpperCase();
    if (u in t.recurrentes.estados) {
      return t.recurrentes.estados[u as keyof typeof t.recurrentes.estados];
    }
    return raw || t.common.noData;
  };

  const requireOnlineOrErr = (): boolean => {
    if (!online || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      setActionError(t.forms.errOffline);
      return false;
    }
    return true;
  };

  // Plantilla actions
  const handleToggleTemplateFavorite = async (tpl: PlantillaItem) => {
    if (!requireOnlineOrErr()) return;
    setActionError(null);
    setBusyKey(`fav:${tpl.id}`);
    const res = await confirmedMutations.plantillasSave({
      id: tpl.id,
      nombre: tpl.nombre,
      favorito: !tpl.favorito,
      ...(tpl.orden !== undefined ? { orden: tpl.orden } : {}),
      datos: (tpl.datos || {
        tipo: normalizeAsientoTipo(tpl.tipo, 'MANUAL'),
        lineas: tpl.lineas || [],
      }) as unknown as Record<string, unknown>,
    });
    setBusyKey(null);
    if (!res.ok) setActionError(res.error);
  };

  const handleDeleteTemplateConfirm = async () => {
    if (!deletingTemplate || !requireOnlineOrErr()) return;
    setActionError(null);
    setBusyKey(`del-tpl:${deletingTemplate.id}`);
    const res = await confirmedMutations.plantillasDelete({ id: deletingTemplate.id });
    setBusyKey(null);
    if (!res.ok) {
      setActionError(res.error);
      return;
    }
    setDeletingTemplate(null);
  };

  // Schedule actions
  const handleToggleScheduleStatus = async (rec: RecurrenteScheduleItem) => {
    if (!requireOnlineOrErr()) return;
    const nextEstado = String(rec.estado || '').toUpperCase() === 'PAUSADO' ? 'ACTIVO' : 'PAUSADO';
    setActionError(null);
    setBusyKey(`status:${rec.id}`);
    const res = await confirmedMutations.recurrentesStatus({ id: rec.id, estado: nextEstado });
    setBusyKey(null);
    if (!res.ok) setActionError(res.error);
  };

  const handleDeleteScheduleConfirm = async () => {
    if (!deletingSchedule || !requireOnlineOrErr()) return;
    setActionError(null);
    setBusyKey(`del-rec:${deletingSchedule.id}`);
    const res = await confirmedMutations.recurrentesStatus({
      id: deletingSchedule.id,
      estado: 'ELIMINADO',
    });
    setBusyKey(null);
    if (!res.ok) {
      setActionError(res.error);
      return;
    }
    setDeletingSchedule(null);
  };

  const handleGenerateDue = async () => {
    if (!requireOnlineOrErr()) return;
    setActionError(null);
    setActionWarning(null);
    setBusyKey('generate');
    const res = await runRecurrentesGenerate({ trigger: 'manual', force: true, forceSync: true });
    setBusyKey(null);
    if (!res.ok && res.error) setActionError(res.error);
  };

  const handleProgramadoSaved = (info: ProgramadoSavedInfo) => {
    setEditingProgramado(undefined);
    setActionError(null);
    setActionWarning(null);
    showSuccessNotice(
      info.mode === 'edit'
        ? t.recurrentes.programacionActualizadaOk
        : t.recurrentes.programacionCreadaOk
    );
    if (info.isActive) {
      void runRecurrentesGenerate({
        trigger: info.mode === 'edit' ? 'schedule_edit' : 'schedule_create',
      }).then((genRes) => {
        if (!genRes.ok) {
          setActionWarning(t.recurrentes.generacionPendientesWarn);
        }
      });
    }
  };

  // Pending actions
  const handleConfirmPending = async (item: PendingRecurrentItem) => {
    if (!item.id || !requireOnlineOrErr()) return;
    const fecha = item.fechaContable || item.fechaProgramada || item.fecha || '';
    if (isDateInClosedGestion(fecha, gestiones).closed) {
      setActionError(t.recurrentes.gestionCerradaError);
      return;
    }
    setActionError(null);
    setBusyKey(`confirm:${item.id}`);
    const res = await confirmedMutations.pendientesConfirm({
      id: item.id,
      ...(defaultTc && defaultTc > 0 && (!item.datos?.tc || item.datos.tc !== defaultTc)
        ? {
            cambios: {
              fechaContable: fecha,
              datos: {
                ...(item.datos || { tipo: normalizeAsientoTipo(item.tipo, 'MANUAL'), lineas: [] }),
                fecha,
                tc: defaultTc,
              },
            },
          }
        : {}),
    });
    setBusyKey(null);
    if (!res.ok) setActionError(res.error);
  };

  const handleSkipPending = async (item: PendingRecurrentItem) => {
    if (!item.id || !requireOnlineOrErr()) return;
    setActionError(null);
    setBusyKey(`skip:${item.id}`);
    const res = await confirmedMutations.pendientesSkip({ id: item.id });
    setBusyKey(null);
    if (!res.ok) setActionError(res.error);
  };

  const selectedPendientesList = useMemo(() => {
    if (selectedPendIds.size === 0) return pendientes;
    return pendientes.filter((p) => p.id && selectedPendIds.has(p.id));
  }, [pendientes, selectedPendIds]);

  const toggleAllSelected = () => {
    if (selectedPendIds.size === pendientes.length) {
      setSelectedPendIds(new Set());
    } else {
      setSelectedPendIds(new Set(pendientes.map((p) => p.id).filter(Boolean) as string[]));
    }
  };

  const tabs: Array<{ id: RecurrentesTab; label: string; badge?: number }> = [
    { id: 'plantillas', label: t.recurrentes.plantillasTitle },
    { id: 'programados', label: t.recurrentes.recurrentesTitle },
    {
      id: 'pendientes',
      label: t.recurrentes.pendientesTitle,
      badge: pendientes.length > 0 ? pendientes.length : undefined,
    },
  ];

  return (
    <div className="max-w-5xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900">
          {t.recurrentes.title}
        </h1>
      </div>

      {!online && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 text-[#E89B19] shrink-0 mt-0.5" />
          <span>{t.recurrentes.offlineReadOnlyHint}</span>
        </div>
      )}

      {actionError && <ErrorStateBox message={actionError} />}

      {actionNotice && (
        <div
          role="status"
          className="rounded-xl border border-[#009B70]/25 bg-[#E5F5ED] px-3.5 py-2.5 text-xs font-medium text-[#006B52] flex items-center gap-2"
        >
          <CheckCircle2 className="h-4 w-4 text-[#009B70] shrink-0" />
          <span>{actionNotice}</span>
        </div>
      )}

      {actionWarning && (
        <div
          role="alert"
          className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2"
        >
          <AlertTriangle className="h-4 w-4 text-[#E89B19] shrink-0 mt-0.5" />
          <span>{actionWarning}</span>
        </div>
      )}

      {/* 3-Tab Navigation (Apple Segmented Control - Violet Module Accent) */}
      <div className="no-print">
        <SegmentedControl<RecurrentesTab>
          value={activeTab}
          accent="violet"
          fullWidth={isMobile}
          onChange={(nextTab) => {
            setActionError(null);
            setActiveTab(nextTab);
          }}
          options={tabs.map((tab) => ({
            value: tab.id,
            label: tab.label,
            badge: tab.badge,
          }))}
        />
      </div>

      {/* ====================================================================
       * TAB 1: PLANTILLAS
       * ==================================================================== */}
      {activeTab === 'plantillas' && (
        <section className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="relative flex-1 sm:max-w-xs">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={tplSearch}
                onChange={(e) => setTplSearch(e.target.value)}
                placeholder={t.recurrentes.buscarPlantilla}
                className="w-full rounded-xl border border-slate-200/90 bg-white pl-9 pr-3 py-2 min-h-[42px] sm:min-h-[36px] text-[13px] sm:text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#6462A6] focus:outline-none shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
              />
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-2">
              <button
                type="button"
                onClick={() => setTplOnlyFavorites((v) => !v)}
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 min-h-[40px] sm:min-h-[36px] text-xs font-semibold transition-colors cursor-pointer ${
                  tplOnlyFavorites
                    ? 'border-[#E89B19]/45 bg-[#FFF9EE] text-[#B26E06]'
                    : 'border-slate-200/90 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Star
                  className={`h-3.5 w-3.5 ${
                    tplOnlyFavorites ? 'text-[#E89B19] fill-[#E89B19]' : 'text-slate-400'
                  }`}
                />
                <span>{tplOnlyFavorites ? t.recurrentes.soloFavoritas : t.recurrentes.todas}</span>
              </button>

              <button
                type="button"
                disabled={!online || busyKey !== null}
                onClick={() => setEditingTemplate(null)}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#6462A6] px-3.5 py-2 min-h-[40px] sm:min-h-[36px] text-xs font-semibold text-white hover:bg-[#4E4C8A] disabled:opacity-50 cursor-pointer shadow-[0_2px_6px_rgba(100,98,166,0.26)]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t.recurrentes.nuevaPlantilla}</span>
              </button>
            </div>
          </div>

          {loadedOnce && filteredPlantillas.length === 0 ? (
            <EmptyStateBox
              title={t.recurrentes.plantillasTitle}
              description={t.recurrentes.emptyPlantillas}
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredPlantillas.map((tpl) => {
                const acctSummary = renderAccountNamesInline(tpl.datos, accounts, lang);
                return (
                  <div
                    key={tpl.id}
                    className="ck-surface p-3.5 flex flex-col justify-between gap-3 hover:border-[#6462A6]/40 transition-colors"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={!online || busyKey !== null}
                              onClick={() => void handleToggleTemplateFavorite(tpl)}
                              aria-label={
                                tpl.favorito
                                  ? t.recurrentes.quitarFavorita
                                  : t.recurrentes.marcarFavorita
                              }
                              className="p-1 -ml-1 rounded-lg text-slate-400 hover:text-[#E89B19] disabled:opacity-50 cursor-pointer shrink-0"
                            >
                              <Star
                                className={`h-4 w-4 ${
                                  tpl.favorito
                                    ? 'text-[#E89B19] fill-[#E89B19]'
                                    : 'text-slate-300'
                                }`}
                              />
                            </button>
                            <h3 className="text-[13px] font-semibold text-slate-900 truncate">
                              {tpl.nombre}
                            </h3>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10.5px] font-semibold ${tipoBadgeClass(
                                tpl.tipo
                              )}`}
                            >
                              {tipoLabel(tpl.tipo)}
                            </span>
                            {acctSummary && (
                              <span className="text-[11px] text-slate-500 truncate max-w-[240px]">
                                {acctSummary}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="text-right text-[13px] sm:text-sm font-bold tabular-nums text-slate-900 whitespace-nowrap shrink-0">
                          {tpl.monto !== null && tpl.monto !== undefined
                            ? `${formatAmount(tpl.monto, lang)} ${tpl.moneda || ''}`.trim()
                            : t.common.noData}
                        </div>
                      </div>

                      {tpl.glosa1 && (
                        <p className="text-[11.5px] text-slate-600 line-clamp-2">{tpl.glosa1}</p>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-slate-100">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={!online || busyKey !== null}
                          onClick={() => setEditingTemplate(tpl)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 min-h-[36px] sm:min-h-[32px] text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>{t.recurrentes.editar}</span>
                        </button>
                        <button
                          type="button"
                          disabled={!online || busyKey !== null}
                          onClick={() => setDeletingTemplate(tpl)}
                          aria-label={t.recurrentes.eliminarPlantilla}
                          className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white min-h-[36px] min-w-[36px] sm:min-h-[32px] sm:min-w-[32px] text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-[#DC4545] disabled:opacity-50 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setLaunchDraft(
                            buildDraftFromPlantilla(
                              tpl,
                              defaultTc,
                              t.recurrentes.notaFechaTcPlantilla
                            )
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#009B70] px-3.5 min-h-[36px] sm:min-h-[32px] text-xs font-semibold text-white hover:bg-[#006B52] cursor-pointer"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>{t.recurrentes.usarPlantilla}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* ====================================================================
       * TAB 2: PROGRAMADOS
       * ==================================================================== */}
      {activeTab === 'programados' && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={!online || busyKey !== null}
              onClick={() => void handleGenerateDue()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 min-h-[40px] sm:min-h-[36px] text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-[#6462A6] ${busyKey === 'generate' ? 'animate-spin' : ''}`} />
              <span>
                {busyKey === 'generate' ? t.recurrentes.generando : t.recurrentes.generarPendientes}
              </span>
            </button>

            <button
              type="button"
              disabled={!online || busyKey !== null}
              onClick={() => setEditingProgramado(null)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#6462A6] px-3.5 py-2 min-h-[40px] sm:min-h-[36px] text-xs font-semibold text-white hover:bg-[#4E4C8A] disabled:opacity-50 cursor-pointer shadow-[0_2px_6px_rgba(100,98,166,0.26)]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t.recurrentes.nuevaProgramacion}</span>
            </button>
          </div>

          {loadedOnce && recurrentes.length === 0 ? (
            <EmptyStateBox
              title={t.recurrentes.recurrentesTitle}
              description={t.recurrentes.emptyProgramados}
            />
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block ck-surface overflow-hidden">
                <StickyTableContainer maxHeightClass="max-h-[64vh]">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-[#EFF4F2] text-[11px] font-semibold text-slate-600">
                      <th className="py-2.5 px-3 text-left">{t.recurrentes.nombre}</th>
                      <th className="py-2.5 px-3 text-left">{t.recurrentes.frecuencia}</th>
                      <th className="py-2.5 px-3 text-left">{t.recurrentes.proximaFecha}</th>
                      <th className="py-2.5 px-3 text-right">{t.recurrentes.monto}</th>
                      <th className="py-2.5 px-3 text-left">{t.recurrentes.estado}</th>
                      <th className="py-2.5 px-3 text-right">{t.recurrentes.acciones}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {recurrentes.map((rec) => {
                      const stUpper = String(rec.estado || 'ACTIVO').toUpperCase();
                      const isPaused = stUpper === 'PAUSADO';
                      const isFinal = stUpper === 'FINALIZADO';
                      const acctSummary = renderAccountNamesInline(rec.datos, accounts, lang);
                      return (
                        <tr key={rec.id} className="hover:bg-slate-50/60">
                          <td className="py-2.5 px-3">
                            <p className="font-semibold text-slate-900">{rec.nombre}</p>
                            <div className="mt-0.5 flex items-center gap-1.5">
                              <span
                                className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold ${tipoBadgeClass(
                                  rec.tipo
                                )}`}
                              >
                                {tipoLabel(rec.tipo)}
                              </span>
                              {acctSummary && (
                                <span className="text-[11px] text-slate-500 truncate max-w-[240px]">
                                  {acctSummary}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                            {freqLabel(rec)}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums text-slate-700 whitespace-nowrap">
                            {formatDateDisplay(rec.proximaFecha || rec.fechaInicio)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                            {rec.monto !== null && rec.monto !== undefined
                              ? `${formatAmount(rec.monto, lang)} ${rec.moneda || ''}`.trim()
                              : t.common.noData}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                                stUpper === 'ACTIVO'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : isPaused
                                    ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                    : 'bg-slate-100 text-slate-600 border border-slate-200'
                              }`}
                            >
                              {estadoLabel(stUpper)}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={!online || busyKey !== null}
                                onClick={() => setEditingProgramado(rec)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                              >
                                <Edit3 className="h-3 w-3" />
                                <span>{t.recurrentes.editar}</span>
                              </button>
                              {!isFinal && (
                                <button
                                  type="button"
                                  disabled={!online || busyKey !== null}
                                  onClick={() => void handleToggleScheduleStatus(rec)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                                >
                                  {isPaused ? (
                                    <>
                                      <Play className="h-3 w-3 text-emerald-600" />
                                      <span>{t.recurrentes.reactivar}</span>
                                    </>
                                  ) : (
                                    <>
                                      <Pause className="h-3 w-3 text-amber-600" />
                                      <span>{t.recurrentes.pausar}</span>
                                    </>
                                  )}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={!online || busyKey !== null}
                                onClick={() => setDeletingSchedule(rec)}
                                aria-label={t.recurrentes.eliminarProgramacion}
                                className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-50 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </StickyTableContainer>
              </div>

              {/* Mobile Cards (Zero Horizontal Scroll) */}
              <div className="md:hidden space-y-2.5">
                {recurrentes.map((rec) => {
                  const stUpper = String(rec.estado || 'ACTIVO').toUpperCase();
                  const isPaused = stUpper === 'PAUSADO';
                  const isFinal = stUpper === 'FINALIZADO';
                  const acctSummary = renderAccountNamesInline(rec.datos, accounts, lang);
                  return (
                    <div
                      key={rec.id}
                      className="ck-surface p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[13px] font-semibold text-slate-900 truncate">
                            {rec.nombre}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold ${tipoBadgeClass(
                                rec.tipo
                              )}`}
                            >
                              {tipoLabel(rec.tipo)}
                            </span>
                            {acctSummary && (
                              <span className="text-[11px] text-slate-500 truncate max-w-[180px]">
                                {acctSummary}
                              </span>
                            )}
                          </div>
                        </div>
                        <span className="text-[13px] font-bold tabular-nums text-slate-900 whitespace-nowrap shrink-0">
                          {rec.monto !== null && rec.monto !== undefined
                            ? `${formatAmount(rec.monto, lang)} ${rec.moneda || ''}`.trim()
                            : t.common.noData}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-slate-600">
                        <span>{freqLabel(rec)}</span>
                        <span className="tabular-nums">
                          {t.recurrentes.proximaFecha}:{' '}
                          <strong className="text-slate-800">{formatDateDisplay(rec.proximaFecha || rec.fechaInicio)}</strong>
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                        <span
                          className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                            stUpper === 'ACTIVO'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : isPaused
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : 'bg-slate-100 text-slate-600 border border-slate-200'
                          }`}
                        >
                          {estadoLabel(stUpper)}
                        </span>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={!online || busyKey !== null}
                            onClick={() => setEditingProgramado(rec)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 disabled:opacity-50 cursor-pointer"
                          >
                            <Edit3 className="h-3 w-3" />
                            <span>{t.recurrentes.editar}</span>
                          </button>
                          {!isFinal && (
                            <button
                              type="button"
                              disabled={!online || busyKey !== null}
                              onClick={() => void handleToggleScheduleStatus(rec)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 disabled:opacity-50 cursor-pointer"
                            >
                              {isPaused ? (
                                <>
                                  <Play className="h-3 w-3 text-emerald-600" />
                                  <span>{t.recurrentes.reactivar}</span>
                                </>
                              ) : (
                                <>
                                  <Pause className="h-3 w-3 text-amber-600" />
                                  <span>{t.recurrentes.pausar}</span>
                                </>
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={!online || busyKey !== null}
                            onClick={() => setDeletingSchedule(rec)}
                            aria-label={t.recurrentes.eliminarProgramacion}
                            className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:text-red-600 disabled:opacity-50 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      )}

      {/* ====================================================================
       * TAB 3: PENDIENTES
       * ==================================================================== */}
      {activeTab === 'pendientes' && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!online || busyKey !== null}
                onClick={() => void handleGenerateDue()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 min-h-[36px] text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${busyKey === 'generate' ? 'animate-spin' : ''}`}
                />
                <span>
                  {busyKey === 'generate'
                    ? t.recurrentes.generando
                    : t.recurrentes.generarPendientes}
                </span>
              </button>

              {pendientes.length > 1 && (
                <button
                  type="button"
                  onClick={toggleAllSelected}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 min-h-[36px] text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <span>
                    {selectedPendIds.size === pendientes.length
                      ? t.recurrentes.deseleccionarTodos
                      : t.recurrentes.seleccionarTodos}
                  </span>
                </button>
              )}
            </div>

            {pendientes.length > 0 && (
              <button
                type="button"
                disabled={!online || busyKey !== null}
                onClick={() => setConfirmAllTargets(selectedPendientesList)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#009B70] px-3.5 py-2 min-h-[40px] sm:min-h-[36px] text-xs font-semibold text-white hover:bg-[#006B52] disabled:opacity-50 cursor-pointer shadow-[0_2px_6px_rgba(0,155,112,0.22)]"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                <span>
                  {selectedPendIds.size > 0
                    ? `${t.recurrentes.confirmarSeleccionados} (${selectedPendIds.size})`
                    : `${t.recurrentes.confirmarTodos} (${pendientes.length})`}
                </span>
              </button>
            )}
          </div>

          {loadedOnce && pendientes.length === 0 ? (
            <EmptyStateBox
              title={t.recurrentes.pendientesTitle}
              description={t.recurrentes.emptyPendientes}
            />
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block ck-surface overflow-hidden">
                <StickyTableContainer maxHeightClass="max-h-[64vh]">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-[#EFF4F2] text-[11px] font-semibold text-slate-600">
                      <th className="py-2.5 px-2.5 w-8 text-center">
                        <input
                          type="checkbox"
                          checked={
                            pendientes.length > 0 && selectedPendIds.size === pendientes.length
                          }
                          onChange={toggleAllSelected}
                          aria-label={t.recurrentes.seleccionarTodos}
                          className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                        />
                      </th>
                      <th className="py-2.5 px-3 text-left">{t.recurrentes.nombre}</th>
                      <th className="py-2.5 px-3 text-left">{t.recurrentes.fechaProgramada}</th>
                      <th className="py-2.5 px-3 text-left">{t.recurrentes.fechaContable}</th>
                      <th className="py-2.5 px-3 text-right">{t.recurrentes.monto}</th>
                      <th className="py-2.5 px-3 text-left">{t.recurrentes.estado}</th>
                      <th className="py-2.5 px-3 text-right">{t.recurrentes.acciones}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pendientes.map((item, idx) => {
                      const stUpper = String(item.estado || 'PENDIENTE').toUpperCase();
                      const isConfirmando = stUpper === 'CONFIRMANDO';
                      const fechaCont = item.fechaContable || item.fechaProgramada || item.fecha || '';
                      const closed = isDateInClosedGestion(fechaCont, gestiones).closed;
                      const acctSummary = renderAccountNamesInline(item.datos, accounts, lang);
                      const checked = Boolean(item.id && selectedPendIds.has(item.id));
                      return (
                        <tr key={item.id || `pend-${idx}`} className="hover:bg-slate-50/60">
                          <td className="py-2.5 px-2.5 text-center">
                            {item.id && (
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  const next = new Set(selectedPendIds);
                                  if (next.has(item.id!)) next.delete(item.id!);
                                  else next.add(item.id!);
                                  setSelectedPendIds(next);
                                }}
                                aria-label={item.nombre || item.id}
                                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                              />
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            <p className="font-semibold text-slate-900">
                              {item.nombre || item.glosa1 || t.common.noData}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {[tipoLabel(item.tipo || item.datos?.tipo), acctSummary]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                            {formatDateDisplay(item.fechaProgramada || item.fecha)}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-800 whitespace-nowrap">
                            <span>{formatDateDisplay(fechaCont)}</span>
                            {closed && (
                              <span className="ml-1.5 inline-flex items-center rounded bg-red-50 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-red-700 border border-red-200">
                                {t.recurrentes.gestionCerradaShort}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                            {item.monto !== null && item.monto !== undefined
                              ? `${formatAmount(item.monto, lang)} ${item.moneda || ''}`.trim()
                              : t.common.noData}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                                isConfirmando
                                  ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                  : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              }`}
                            >
                              {estadoLabel(stUpper)}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            {item.id && (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={!online || busyKey !== null || closed}
                                  onClick={() => void handleConfirmPending(item)}
                                  title={closed ? t.recurrentes.gestionCerradaError : undefined}
                                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                                >
                                  <Check className="h-3 w-3" />
                                  <span>
                                    {busyKey === `confirm:${item.id}`
                                      ? t.recurrentes.confirmando
                                      : t.recurrentes.confirmar}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  disabled={!online || busyKey !== null}
                                  onClick={() => setEditingPendiente(item)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                                >
                                  <Edit3 className="h-3 w-3" />
                                  <span>{t.recurrentes.editar}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={!online || busyKey !== null}
                                  onClick={() => void handleSkipPending(item)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                                >
                                  <SkipForward className="h-3 w-3" />
                                  <span>{t.recurrentes.omitir}</span>
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </StickyTableContainer>
              </div>

              {/* Mobile Cards (Zero Horizontal Scroll) */}
              <div className="md:hidden space-y-2.5">
                {pendientes.map((item, idx) => {
                  const stUpper = String(item.estado || 'PENDIENTE').toUpperCase();
                  const isConfirmando = stUpper === 'CONFIRMANDO';
                  const fechaCont = item.fechaContable || item.fechaProgramada || item.fecha || '';
                  const closed = isDateInClosedGestion(fechaCont, gestiones).closed;
                  const acctSummary = renderAccountNamesInline(item.datos, accounts, lang);
                  const checked = Boolean(item.id && selectedPendIds.has(item.id));
                  return (
                    <div
                      key={item.id || `pend-m-${idx}`}
                      className="rounded-xl border border-slate-200 bg-white p-3 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          {item.id && (
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                const next = new Set(selectedPendIds);
                                if (next.has(item.id!)) next.delete(item.id!);
                                else next.add(item.id!);
                                setSelectedPendIds(next);
                              }}
                              className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                            />
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 truncate">
                              {item.nombre || item.glosa1 || t.common.noData}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">
                              {[tipoLabel(item.tipo || item.datos?.tipo), acctSummary]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>
                        </div>
                        <span className="font-mono text-xs font-bold tabular-nums text-slate-900 whitespace-nowrap shrink-0">
                          {item.monto !== null && item.monto !== undefined
                            ? `${formatAmount(item.monto, lang)} ${item.moneda || ''}`.trim()
                            : t.common.noData}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-600">
                        <div>
                          <span className="text-slate-400 block">{t.recurrentes.fechaProgramada}</span>
                          <span className="font-mono">
                            {formatDateDisplay(item.fechaProgramada || item.fecha)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">{t.recurrentes.fechaContable}</span>
                          <span className="font-mono">{formatDateDisplay(fechaCont)}</span>
                        </div>
                      </div>

                      {closed && (
                        <p className="text-[11px] font-medium text-red-700">
                          {t.recurrentes.gestionCerradaError}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                        <span
                          className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                            isConfirmando
                              ? 'bg-amber-50 text-amber-800 border border-amber-200'
                              : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          }`}
                        >
                          {estadoLabel(stUpper)}
                        </span>

                        {item.id && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={!online || busyKey !== null || closed}
                              onClick={() => void handleConfirmPending(item)}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50 cursor-pointer"
                            >
                              <Check className="h-3 w-3" />
                              <span>{t.recurrentes.confirmar}</span>
                            </button>
                            <button
                              type="button"
                              disabled={!online || busyKey !== null}
                              onClick={() => setEditingPendiente(item)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 disabled:opacity-50 cursor-pointer"
                            >
                              <Edit3 className="h-3 w-3" />
                              <span>{t.recurrentes.editar}</span>
                            </button>
                            <button
                              type="button"
                              disabled={!online || busyKey !== null}
                              onClick={() => void handleSkipPending(item)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 disabled:opacity-50 cursor-pointer"
                            >
                              <SkipForward className="h-3 w-3" />
                              <span>{t.recurrentes.omitir}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      )}

      {/* Launch MovementFormModal from Plantilla (current date + current TC, posts only on confirm) */}
      {launchDraft && (
        <MovementFormModal
          mode={launchDraft.mode}
          accounts={accounts}
          defaultTc={defaultTc}
          draftAsiento={launchDraft.draftAsiento}
          onClose={() => setLaunchDraft(null)}
          onSaved={() => setLaunchDraft(null)}
        />
      )}

      {/* Create / Edit Plantilla Modal */}
      {editingTemplate !== undefined && (
        <TemplateModal
          template={editingTemplate}
          accounts={accounts}
          defaultTc={defaultTc}
          onClose={() => setEditingTemplate(undefined)}
          onSaved={() => {
            setEditingTemplate(undefined);
            showSuccessNotice(t.recurrentes.plantillaGuardadaOk);
          }}
        />
      )}

      {/* Confirm Delete Plantilla */}
      <AdaptiveModal
        open={Boolean(deletingTemplate)}
        onClose={() => {
          if (busyKey === null) setDeletingTemplate(null);
        }}
        disableClose={busyKey !== null}
        title={t.recurrentes.eliminarPlantilla}
        maxWidthClass="sm:max-w-sm"
        footer={
          <>
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={() => setDeletingTemplate(null)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 min-h-[40px] text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              {t.recurrentes.cancelar}
            </button>
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={() => void handleDeleteTemplateConfirm()}
              className="rounded-xl bg-[#DC4545] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
            >
              {t.recurrentes.siEliminar}
            </button>
          </>
        }
      >
        <div className="space-y-2 text-xs">
          <p className="text-slate-600">{t.recurrentes.confirmarEliminarPlantilla}</p>
          {deletingTemplate && (
            <p className="font-semibold text-slate-900">{deletingTemplate.nombre}</p>
          )}
        </div>
      </AdaptiveModal>

      {/* Create / Edit Programado Modal */}
      {editingProgramado !== undefined && (
        <ProgramadoModal
          schedule={editingProgramado}
          accounts={accounts}
          defaultTc={defaultTc}
          onClose={() => setEditingProgramado(undefined)}
          onSaved={handleProgramadoSaved}
        />
      )}

      {/* Confirm Delete Schedule */}
      <AdaptiveModal
        open={Boolean(deletingSchedule)}
        onClose={() => {
          if (busyKey === null) setDeletingSchedule(null);
        }}
        disableClose={busyKey !== null}
        title={t.recurrentes.eliminarProgramacion}
        maxWidthClass="sm:max-w-sm"
        footer={
          <>
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={() => setDeletingSchedule(null)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 min-h-[40px] text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              {t.recurrentes.cancelar}
            </button>
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={() => void handleDeleteScheduleConfirm()}
              className="rounded-xl bg-[#DC4545] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
            >
              {t.recurrentes.siEliminar}
            </button>
          </>
        }
      >
        <div className="space-y-2 text-xs">
          <div className="flex items-start gap-2 text-slate-600">
            <CalendarClock className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
            <p>{t.recurrentes.confirmarEliminarProgramacion}</p>
          </div>
          {deletingSchedule && (
            <p className="font-semibold text-slate-900">{deletingSchedule.nombre}</p>
          )}
        </div>
      </AdaptiveModal>

      {/* Edit Pending Modal */}
      {editingPendiente && (
        <PendienteEditModal
          item={editingPendiente}
          accounts={accounts}
          gestiones={gestiones}
          defaultTc={defaultTc}
          onClose={() => setEditingPendiente(null)}
          onDone={() => {
            setEditingPendiente(null);
            showSuccessNotice(t.recurrentes.cambiosGuardadosOk);
          }}
        />
      )}

      {/* Confirm All in Batches Modal */}
      {confirmAllTargets && (
        <ConfirmAllModal
          items={confirmAllTargets}
          gestiones={gestiones}
          onClose={() => setConfirmAllTargets(null)}
          onFinished={() => setSelectedPendIds(new Set())}
        />
      )}
    </div>
  );
};
