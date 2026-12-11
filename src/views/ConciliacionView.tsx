import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Filter,
  Lock,
  MoreVertical,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { AccountCombobox } from '../components/AccountCombobox';
import { AsientoDetailModal } from '../components/AsientoDetailModal';
import { MonetaryInput } from '../components/MonetaryInput';
import { EmptyStateBox } from '../components/StateFeedback';
import {
  AdaptiveModal,
  ContextMenuButton,
  ResponsiveExportBar,
  SegmentedControl,
  StickyTableContainer,
} from '../components/ui/AppleUI';
import { useI18n } from '../i18n/I18nContext';
import {
  computeLocalReconciliationPreview,
  enrichConciliacionViewData,
  type EnrichedConciliacionResult,
  type LocalReconciliationPreview,
} from '../local/accountingEngine';
import {
  canDeleteReconciliation,
  canReopenReconciliation,
  hasReconciliationPeriodChanged,
  isConciliacionClosed,
  validateReconciliationPeriod,
  type ReconciliationPeriodErrorCode,
} from '../local/conciliacionHelpers';
import { stripAccountCodePrefix } from '../local/normalizers';
import {
  readConciliacionDetallesLocal,
  readConciliacionesLocal,
  useLocalDataVersion,
} from '../local/store';
import {
  confirmedMutations,
  fetchConciliacionDetail,
  fetchConciliacionList,
} from '../local/syncEngine';
import type {
  AccountItem,
  ConciliacionDetalleItem,
  ConciliacionItem,
  CurrencyCode,
  GestionItem,
} from '../types/accounting';
import {
  ALL_GESTIONES_ID,
  formatAmount,
  formatDateDDMMYYYY,
  getAccountDisplayName,
  isAllGestiones,
  todayIsoDate,
  toNullableNumber,
} from '../utils/format';
import { exportConciliacionXlsx } from '../utils/excelExport';
import { numberToMonetaryDisplay, parseMonetaryText } from '../utils/monetaryInput';

interface ConciliacionViewProps {
  selectedGestion?: string;
  activeGestion?: string;
  accounts: AccountItem[];
  gestiones: GestionItem[];
  defaultTc: number | null;
  tcFecha?: string;
}

type HistoryStatusFilter = 'todas' | 'abiertas' | 'cerradas';
type MovementStatusFilter = 'todos' | 'verificados' | 'pendientes';

function round2(n: number): number {
  const r = Math.round(n * 100) / 100;
  return Math.abs(r) < 0.0005 ? 0 : r;
}

function isZeroDiff(val: number | null | undefined): boolean {
  if (val === null || val === undefined || !Number.isFinite(val)) return false;
  return Math.abs(val) < 0.005;
}

function defaultDatesForGestion(gestionId: string, gestiones: GestionItem[]): { desde: string; hasta: string } {
  const today = todayIsoDate();
  if (!gestionId || isAllGestiones(gestionId)) {
    const startOfMonth = `${today.slice(0, 7)}-01`;
    return { desde: startOfMonth, hasta: today };
  }
  const g = gestiones.find((item) => item.id === gestionId || item.nombre === gestionId);
  const gStart = g?.fechaInicio ? g.fechaInicio.slice(0, 10) : '';
  const gEnd = g?.fechaFin ? g.fechaFin.slice(0, 10) : '';
  if (gStart && gEnd) {
    const cappedHasta = today >= gStart && today <= gEnd ? today : gEnd;
    return { desde: gStart, hasta: cappedHasta };
  }
  const yr = gestionId.match(/\b(20\d{2}|19\d{2})\b/)?.[1];
  if (yr) {
    const desde = `${yr}-01-01`;
    const hasta = today.startsWith(yr) ? today : `${yr}-12-31`;
    return { desde, hasta };
  }
  return { desde: `${today.slice(0, 7)}-01`, hasta: today };
}

export const ConciliacionView: React.FC<ConciliacionViewProps> = ({
  selectedGestion,
  activeGestion,
  accounts,
  gestiones,
  defaultTc,
  tcFecha,
}) => {
  const { t, lang } = useI18n();
  const localVersion = useLocalDataVersion();

  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  useEffect(() => {
    const onUp = () => setOnline(true);
    const onDown = () => setOnline(false);
    window.addEventListener('online', onUp);
    window.addEventListener('offline', onDown);
    return () => {
      window.removeEventListener('online', onUp);
      window.removeEventListener('offline', onDown);
    };
  }, []);

  // Filters
  const [filterAccount, setFilterAccount] = useState<string>('');
  const [filterGestion, setFilterGestion] = useState<string>(
    selectedGestion || activeGestion || ALL_GESTIONES_ID
  );
  const [filterEstado, setFilterEstado] = useState<HistoryStatusFilter>('todas');

  // Sync filterGestion when header selectedGestion changes
  useEffect(() => {
    if (selectedGestion) {
      setFilterGestion(selectedGestion);
    }
  }, [selectedGestion]);

  // History list & selection
  const [allItems, setAllItems] = useState<ConciliacionItem[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [rawDetalles, setRawDetalles] = useState<ConciliacionDetalleItem[]>([]);
  const [enriched, setEnriched] = useState<EnrichedConciliacionResult | null>(null);
  const [loadingDetailServer, setLoadingDetailServer] = useState(false);

  // Detail filters
  const [movFilter, setMovFilter] = useState<MovementStatusFilter>('todos');
  const [movQuery, setMovQuery] = useState<string>('');

  // Feedback & busy states
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [verifyingIds, setVerifyingIds] = useState<Record<string, boolean>>({});
  const [updatingMovements, setUpdatingMovements] = useState(false);

  // Mobile filter sheet
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  // Edit reconciliation modal state (saldoBanco, fechas, observacion)
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editFechaDesde, setEditFechaDesde] = useState('');
  const [editFechaHasta, setEditFechaHasta] = useState('');
  const [editSaldoBancoText, setEditSaldoBancoText] = useState('');
  const [editObservacion, setEditObservacion] = useState('');
  const [editPreview, setEditPreview] = useState<LocalReconciliationPreview | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // Close, Delete, Reopen confirmation modals
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmReopenOpen, setConfirmReopenOpen] = useState(false);
  const [reopening, setReopening] = useState(false);

  // New reconciliation modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newCuentaId, setNewCuentaId] = useState('');
  const [newFechaDesde, setNewFechaDesde] = useState('');
  const [newFechaHasta, setNewFechaHasta] = useState('');
  const [newSaldoBancoText, setNewSaldoBancoText] = useState('');
  const [newObservacion, setNewObservacion] = useState('');
  const [newPreview, setNewPreview] = useState<LocalReconciliationPreview | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Asiento / historical movement inspection modal
  const [inspectedRow, setInspectedRow] = useState<{
    asientoId: string;
    movimientoId?: string;
    origen?: string;
    gestion?: string;
  } | null>(null);

  const accountsByKey = useMemo(() => {
    const map = new Map<string, AccountItem>();
    for (const acc of accounts) {
      if (acc.id) map.set(acc.id, acc);
      if (acc.codigo) map.set(acc.codigo, acc);
      if (acc.nombre) map.set(acc.nombre.toLowerCase(), acc);
      if (acc.nombreEs) map.set(acc.nombreEs.toLowerCase(), acc);
      if (acc.nombreDe) map.set(acc.nombreDe.toLowerCase(), acc);
    }
    return map;
  }, [accounts]);

  const resolveAccountForItem = useCallback(
    (item: ConciliacionItem): AccountItem | null => {
      if (item.cuentaId && accountsByKey.has(item.cuentaId)) {
        return accountsByKey.get(item.cuentaId) || null;
      }
      if (item.cuentaCodigo && accountsByKey.has(item.cuentaCodigo)) {
        return accountsByKey.get(item.cuentaCodigo) || null;
      }
      if (item.cuentaNombre && accountsByKey.has(item.cuentaNombre.toLowerCase())) {
        return accountsByKey.get(item.cuentaNombre.toLowerCase()) || null;
      }
      return null;
    },
    [accountsByKey]
  );

  // Never show internal account codes in Conciliación UI
  const cleanAccountName = useCallback(
    (acc: AccountItem): string =>
      stripAccountCodePrefix(getAccountDisplayName(acc, lang), acc.codigo, acc.id),
    [lang]
  );

  const getCleanAccountLabel = useCallback(
    (item: ConciliacionItem): string => {
      const acc = resolveAccountForItem(item);
      if (acc) return cleanAccountName(acc);
      const fallback = stripAccountCodePrefix(item.cuentaNombre || '', item.cuentaCodigo, item.cuentaId);
      return fallback || t.common.noData;
    },
    [resolveAccountForItem, cleanAccountName, t.common.noData]
  );

  // Bank / availability accounts for New Reconciliation modal
  const bankAccounts = useMemo(() => {
    const activeImputable = accounts.filter(
      (a) => !a.esGrupo && a.permiteMovimientos !== false && a.activa !== false
    );
    const disp = activeImputable.filter((a) => a.esDisponibilidad);
    if (disp.length > 0) return disp;
    const liquidAssets = activeImputable.filter((a) => {
      const tipo = (a.tipo || '').toLowerCase();
      const sub = `${a.grupo || ''} ${a.subgrupo || ''} ${a.nombre || ''}`.toLowerCase();
      return (
        tipo.includes('activo') ||
        (a.codigo || '').startsWith('1') ||
        sub.includes('banco') ||
        sub.includes('caja') ||
        sub.includes('dispon')
      );
    });
    return liquidAssets.length > 0 ? liquidAssets : activeImputable;
  }, [accounts]);

  // Unique accounts available in Filter dropdown (from bankAccounts + existing reconciliations)
  const filterAccountOptions = useMemo(() => {
    const map = new Map<string, { key: string; label: string; moneda?: string }>();
    for (const acc of bankAccounts) {
      map.set(acc.id, {
        key: acc.id,
        label: cleanAccountName(acc),
        moneda: acc.moneda,
      });
    }
    for (const item of allItems) {
      const acc = resolveAccountForItem(item);
      const key = acc?.id || item.cuentaId || item.cuentaCodigo || '';
      if (key && !map.has(key)) {
        map.set(key, {
          key,
          label: getCleanAccountLabel(item),
          moneda: item.moneda,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [bankAccounts, allItems, lang, resolveAccountForItem, getCleanAccountLabel]);

  // Load local reconciliations (and refresh online list quietly)
  useEffect(() => {
    let active = true;
    readConciliacionesLocal(ALL_GESTIONES_ID)
      .then((list) => {
        if (active) setAllItems(list);
      })
      .catch(() => {
        if (active) setAllItems([]);
      });
    return () => {
      active = false;
    };
  }, [localVersion]);

  useEffect(() => {
    if (!online) return;
    void fetchConciliacionList({}).catch(() => {});
  }, [online]);

  // Apply account, gestion, and status filters
  const filteredItems = useMemo(() => {
    return allItems.filter((item) => {
      if (filterGestion && !isAllGestiones(filterGestion)) {
        const g = item.gestion || (item.fechaHasta ? item.fechaHasta.slice(0, 4) : '');
        if (g) {
          const targetYr = filterGestion.match(/\b(20\d{2}|19\d{2})\b/)?.[1];
          const itemYr = g.match(/\b(20\d{2}|19\d{2})\b/)?.[1];
          const matches = g === filterGestion || (Boolean(targetYr) && targetYr === itemYr);
          if (!matches) return false;
        }
      }

      if (filterAccount) {
        const resolved = resolveAccountForItem(item);
        const matchesAcc =
          item.cuentaId === filterAccount ||
          item.cuentaCodigo === filterAccount ||
          resolved?.id === filterAccount ||
          resolved?.codigo === filterAccount;
        if (!matchesAcc) return false;
      }

      const closed = isConciliacionClosed(item);
      if (filterEstado === 'abiertas' && closed) return false;
      if (filterEstado === 'cerradas' && !closed) return false;

      return true;
    });
  }, [allItems, filterGestion, filterAccount, filterEstado, resolveAccountForItem]);

  // Keep selectedId valid within filteredItems
  useEffect(() => {
    setSelectedId((prev) => {
      if (filteredItems.length === 0) return '';
      if (prev && filteredItems.some((c) => c.id === prev)) return prev;
      return filteredItems[0].id;
    });
  }, [filteredItems]);

  const selectedItem = useMemo(
    () => filteredItems.find((c) => c.id === selectedId) || null,
    [filteredItems, selectedId]
  );

  // Reset detail filters & refresh from backend when selectedId/online changes
  useEffect(() => {
    let active = true;
    setEditModalOpen(false);
    setConfirmCloseOpen(false);
    setConfirmDeleteOpen(false);
    setConfirmReopenOpen(false);
    setBannerError(null);
    setMovFilter('todos');
    setMovQuery('');

    if (!selectedId) {
      setRawDetalles([]);
      setEnriched(null);
      setLoadingDetailServer(false);
      return;
    }

    if (online) {
      setLoadingDetailServer(true);
      fetchConciliacionDetail(selectedId)
        .then((res) => {
          if (!active) return;
          setLoadingDetailServer(false);
          if (res.ok && res.detalles && res.detalles.length === 0) {
            setRawDetalles([]);
          }
        })
        .catch(() => {
          if (active) setLoadingDetailServer(false);
        });
    } else {
      setLoadingDetailServer(false);
    }

    return () => {
      active = false;
    };
  }, [selectedId, online]);

  // Read local detalles whenever selectedId or encrypted store updates
  useEffect(() => {
    let active = true;
    if (!selectedId) {
      setRawDetalles([]);
      return;
    }
    readConciliacionDetallesLocal(selectedId)
      .then((list) => {
        if (active) setRawDetalles(list);
      })
      .catch(() => {
        if (active) setRawDetalles([]);
      });
    return () => {
      active = false;
    };
  }, [selectedId, localVersion]);

  // Enrich details with Fecha_Contable, glosa1/2, running balance, and USD Ajuste_TC exclusion
  useEffect(() => {
    let active = true;
    if (!selectedItem) {
      setEnriched(null);
      return;
    }
    enrichConciliacionViewData({
      conciliacion: selectedItem,
      detalles: rawDetalles,
    })
      .then((res) => {
        if (active) setEnriched(res);
      })
      .catch(() => {
        if (active) setEnriched(null);
      });
    return () => {
      active = false;
    };
  }, [selectedItem, rawDetalles, localVersion]);

  // Live preview inside New Conciliación modal
  useEffect(() => {
    let active = true;
    if (!createOpen || !newCuentaId || !newFechaHasta) {
      setNewPreview(null);
      return;
    }
    computeLocalReconciliationPreview({
      cuentaIdOrCode: newCuentaId,
      fechaDesde: newFechaDesde || undefined,
      fechaHasta: newFechaHasta,
    })
      .then((res) => {
        if (active) setNewPreview(res);
      })
      .catch(() => {
        if (active) setNewPreview(null);
      });
    return () => {
      active = false;
    };
  }, [createOpen, newCuentaId, newFechaDesde, newFechaHasta]);

  // Live preview inside Edit Conciliación modal when dates change
  useEffect(() => {
    let active = true;
    if (!editModalOpen || !selectedItem || !editFechaHasta) {
      setEditPreview(null);
      return;
    }
    const periodChanged = hasReconciliationPeriodChanged(
      selectedItem,
      editFechaDesde,
      editFechaHasta
    );
    if (!periodChanged) {
      setEditPreview(null);
      return;
    }
    const resolvedAcc = resolveAccountForItem(selectedItem);
    const cuentaKey = resolvedAcc?.id || selectedItem.cuentaId || selectedItem.cuentaCodigo || '';
    if (!cuentaKey) {
      setEditPreview(null);
      return;
    }
    computeLocalReconciliationPreview({
      cuentaIdOrCode: cuentaKey,
      fechaDesde: editFechaDesde || undefined,
      fechaHasta: editFechaHasta,
    })
      .then((res) => {
        if (active) setEditPreview(res);
      })
      .catch(() => {
        if (active) setEditPreview(null);
      });
    return () => {
      active = false;
    };
  }, [editModalOpen, selectedItem, editFechaDesde, editFechaHasta, resolveAccountForItem]);

  const mapPeriodErrorMessage = useCallback(
    (code?: ReconciliationPeriodErrorCode): string => {
      switch (code) {
        case 'FUTURE_DATE':
          return t.conciliacion.errFechaFutura;
        case 'OUTSIDE_GESTION':
          return t.conciliacion.errFechaGestion;
        case 'OVERLAP':
          return t.conciliacion.errSolapamiento;
        default:
          return t.conciliacion.errFechas;
      }
    },
    [t]
  );

  const selectedNewAccount = useMemo(
    () => bankAccounts.find((a) => a.id === newCuentaId || a.codigo === newCuentaId) || null,
    [bankAccounts, newCuentaId]
  );

  const newAccountCurrency: CurrencyCode = useMemo(() => {
    if (selectedNewAccount?.moneda?.toUpperCase() === 'USD') return 'USD';
    if (newPreview?.moneda) return newPreview.moneda;
    return 'Bs';
  }, [selectedNewAccount, newPreview]);

  const openCreateModal = () => {
    const defaultG =
      !isAllGestiones(filterGestion) && filterGestion
        ? filterGestion
        : activeGestion || selectedGestion || '';
    const { desde, hasta } = defaultDatesForGestion(defaultG, gestiones);
    const defaultAccId =
      filterAccount && bankAccounts.some((a) => a.id === filterAccount)
        ? filterAccount
        : bankAccounts[0]?.id || '';
    setNewCuentaId(defaultAccId);
    setNewFechaDesde(desde);
    setNewFechaHasta(hasta);
    setNewSaldoBancoText('');
    setNewObservacion('');
    setCreateError(null);
    setCreateOpen(true);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);

    if (!online) {
      setCreateError(t.conciliacion.errOfflineWrite);
      return;
    }
    if (!newCuentaId) {
      setCreateError(t.conciliacion.errCuenta);
      return;
    }

    const acc = selectedNewAccount;
    const targetGestion =
      (!isAllGestiones(filterGestion) && filterGestion) ||
      gestiones.find((g) => {
        const s = g.fechaInicio?.slice(0, 10);
        const f = g.fechaFin?.slice(0, 10);
        return s && f && newFechaHasta >= s && newFechaHasta <= f;
      })?.id ||
      newFechaHasta.slice(0, 4);

    const periodCheck = validateReconciliationPeriod({
      desde: newFechaDesde,
      hasta: newFechaHasta,
      cuentaId: acc?.id || newCuentaId,
      cuentaCodigo: acc?.codigo,
      gestionId: targetGestion,
      gestiones,
      existingReconciliations: allItems,
    });
    if (!periodCheck.ok) {
      setCreateError(mapPeriodErrorMessage(periodCheck.code));
      return;
    }

    const parsedBanco = parseMonetaryText(newSaldoBancoText);
    if (parsedBanco === null) {
      setCreateError(t.conciliacion.errSaldoBanco);
      return;
    }

    setCreating(true);
    const res = await confirmedMutations.conciliacionCreate({
      cuentaId: acc?.id || newCuentaId,
      gestionId: targetGestion,
      desde: newFechaDesde,
      hasta: newFechaHasta,
      saldoReal: round2(parsedBanco),
      observacion: newObservacion.trim(),
    });
    setCreating(false);

    if (!res.ok) {
      setCreateError(res.error || t.common.errorTitle);
      return;
    }

    const createdObj =
      res.data && typeof res.data === 'object'
        ? ((res.data as Record<string, unknown>).conciliacion as Record<string, unknown> | undefined) ||
          (res.data as Record<string, unknown>)
        : null;
    const createdId = createdObj
      ? String(createdObj.ID_Conciliacion ?? createdObj.id ?? createdObj.conciliacionId ?? '')
      : '';

    setCreateOpen(false);
    setBannerError(null);
    setBannerSuccess(t.conciliacion.createdOk);

    // Ensure filters show the newly created reconciliation
    setFilterEstado('todas');
    if (createdId) {
      setSelectedId(createdId);
      await fetchConciliacionDetail(createdId).catch(() => {});
    }
  };

  // Open Edit Reconciliation modal
  const openEditModal = () => {
    if (!selectedItem || isConciliacionClosed(selectedItem)) return;
    setEditFechaDesde((selectedItem.fechaDesde || '').slice(0, 10));
    setEditFechaHasta((selectedItem.fechaHasta || selectedItem.fechaCorte || '').slice(0, 10));
    setEditSaldoBancoText(
      selectedItem.saldoBanco !== null && selectedItem.saldoBanco !== undefined
        ? numberToMonetaryDisplay(selectedItem.saldoBanco)
        : ''
    );
    setEditObservacion(selectedItem.observacion || '');
    setEditError(null);
    setBannerError(null);
    setBannerSuccess(null);
    setEditModalOpen(true);
  };

  const handleSaveEditModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem || isConciliacionClosed(selectedItem)) return;
    setEditError(null);

    if (!online) {
      setEditError(t.conciliacion.errOfflineWrite);
      return;
    }

    const resolvedAcc = resolveAccountForItem(selectedItem);
    const periodCheck = validateReconciliationPeriod({
      desde: editFechaDesde,
      hasta: editFechaHasta,
      cuentaId: resolvedAcc?.id || selectedItem.cuentaId || '',
      cuentaCodigo: resolvedAcc?.codigo || selectedItem.cuentaCodigo,
      gestionId: selectedItem.gestion || (selectedItem.fechaHasta || '').slice(0, 4),
      gestiones,
      existingReconciliations: allItems,
      excludeId: selectedItem.id,
    });
    if (!periodCheck.ok) {
      setEditError(mapPeriodErrorMessage(periodCheck.code));
      return;
    }

    const parsedBanco = parseMonetaryText(editSaldoBancoText);
    if (parsedBanco === null) {
      setEditError(t.conciliacion.errSaldoBanco);
      return;
    }

    setSavingEdit(true);
    setBannerError(null);
    setBannerSuccess(null);
    const res = await confirmedMutations.conciliacionUpdate({
      id: selectedItem.id,
      desde: editFechaDesde,
      hasta: editFechaHasta,
      saldoReal: round2(parsedBanco),
      observacion: editObservacion.trim(),
    });
    setSavingEdit(false);

    if (!res.ok) {
      setEditError(res.error || t.common.errorTitle);
      return;
    }

    setEditModalOpen(false);
    setBannerSuccess(t.conciliacion.savedOk);
    await fetchConciliacionDetail(selectedItem.id).catch(() => {});
  };

  const openDeleteModal = () => {
    if (!selectedItem) return;
    const check = canDeleteReconciliation(selectedItem);
    if (!check.ok) {
      setBannerError(t.conciliacion.eliminarSoloAbiertas);
      return;
    }
    setBannerError(null);
    setBannerSuccess(null);
    setConfirmDeleteOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (!selectedItem || isConciliacionClosed(selectedItem)) return;
    if (!online) {
      setBannerError(t.conciliacion.errOfflineWrite);
      setConfirmDeleteOpen(false);
      return;
    }
    setDeleting(true);
    setBannerError(null);
    setBannerSuccess(null);

    const deletedId = selectedItem.id;
    const res = await confirmedMutations.conciliacionDelete({
      id: deletedId,
      confirmar: true,
    });
    setDeleting(false);

    if (!res.ok) {
      setConfirmDeleteOpen(false);
      setBannerError(res.error || t.common.errorTitle);
      return;
    }

    setConfirmDeleteOpen(false);
    setAllItems((prev) => prev.filter((item) => item.id !== deletedId));
    setSelectedId('');
    setRawDetalles([]);
    setEnriched(null);
    setBannerSuccess(t.conciliacion.eliminadaOk);
  };

  const openReopenModal = () => {
    if (!selectedItem) return;
    const check = canReopenReconciliation(selectedItem, gestiones);
    if (!check.ok) {
      if (check.reason === 'GESTION_CLOSED') {
        setBannerError(t.conciliacion.reabrirGestionCerrada);
      }
      return;
    }
    setBannerError(null);
    setBannerSuccess(null);
    setConfirmReopenOpen(true);
  };

  const handleReopenConfirm = async () => {
    if (!selectedItem || !isConciliacionClosed(selectedItem)) return;
    const check = canReopenReconciliation(selectedItem, gestiones);
    if (!check.ok) {
      setConfirmReopenOpen(false);
      if (check.reason === 'GESTION_CLOSED') {
        setBannerError(t.conciliacion.reabrirGestionCerrada);
      }
      return;
    }
    if (!online) {
      setBannerError(t.conciliacion.errOfflineWrite);
      setConfirmReopenOpen(false);
      return;
    }
    setReopening(true);
    setBannerError(null);
    setBannerSuccess(null);

    const res = await confirmedMutations.conciliacionReopen({
      id: selectedItem.id,
      confirmar: true,
    });
    setReopening(false);

    if (!res.ok) {
      setConfirmReopenOpen(false);
      setBannerError(res.error || t.common.errorTitle);
      return;
    }

    setConfirmReopenOpen(false);
    setBannerSuccess(t.conciliacion.reabiertaOk);
    if (filterEstado === 'cerradas') {
      setFilterEstado('todas');
    }
    await fetchConciliacionDetail(selectedItem.id).catch(() => {});
  };

  const handleRefreshMovements = async () => {
    if (!selectedItem || isConciliacionClosed(selectedItem)) return;
    if (!online) {
      setBannerError(t.conciliacion.errOfflineWrite);
      return;
    }
    setUpdatingMovements(true);
    setBannerError(null);
    setBannerSuccess(null);

    // Contract: send strictly { id } to recalculate and update movements
    const res = await confirmedMutations.conciliacionUpdate({
      id: selectedItem.id,
    });
    setUpdatingMovements(false);

    if (!res.ok) {
      setBannerError(res.error || t.common.errorTitle);
      return;
    }

    setBannerSuccess(t.conciliacion.savedOk);
    await fetchConciliacionDetail(selectedItem.id).catch(() => {});
  };

  const handleToggleVerify = async (row: ConciliacionDetalleItem) => {
    if (!selectedItem || isConciliacionClosed(selectedItem) || enriched?.fromLocalFallback) return;
    if (!online) {
      setBannerError(t.conciliacion.errOfflineWrite);
      return;
    }
    const targetVerify = !row.verificado;
    const rowKey = row.id;
    const targetDetalleId =
      row.detalleId ||
      (row.id.includes('::') ? row.id.split('::').pop() || row.id : row.id);

    setVerifyingIds((prev) => ({ ...prev, [rowKey]: true }));
    setBannerError(null);
    setBannerSuccess(null);

    const res = await confirmedMutations.conciliacionVerify({
      id: targetDetalleId,
      verificado: targetVerify,
      conciliacionId: selectedItem.id,
    });

    setVerifyingIds((prev) => {
      const next = { ...prev };
      delete next[rowKey];
      return next;
    });

    if (!res.ok) {
      setBannerError(res.error || t.common.errorTitle);
      return;
    }

    // Optimistic local state mirror + live server detail refresh
    setRawDetalles((prev) =>
      prev.map((d) => (d.id === row.id ? { ...d, verificado: targetVerify } : d))
    );
    await fetchConciliacionDetail(selectedItem.id).catch(() => {});
  };

  const handleCloseConfirm = async () => {
    if (!selectedItem || isConciliacionClosed(selectedItem)) return;
    if (!online) {
      setBannerError(t.conciliacion.errOfflineWrite);
      setConfirmCloseOpen(false);
      return;
    }
    setClosing(true);
    setBannerError(null);
    setBannerSuccess(null);

    const res = await confirmedMutations.conciliacionClose({
      id: selectedItem.id,
    });
    setClosing(false);

    if (!res.ok) {
      setConfirmCloseOpen(false);
      setBannerError(res.error || t.common.errorTitle);
      return;
    }

    setConfirmCloseOpen(false);
    setBannerSuccess(t.conciliacion.closedOk);
    await fetchConciliacionDetail(selectedItem.id).catch(() => {});
  };

  // Derived metrics for selected reconciliation
  const selectedClosed = selectedItem ? isConciliacionClosed(selectedItem) : false;
  const displayMoneda: CurrencyCode = enriched?.moneda || (selectedItem?.moneda === 'USD' ? 'USD' : 'Bs');
  const displaySaldoInicial = enriched?.saldoInicial ?? selectedItem?.saldoInicial ?? 0;
  const displaySaldoLibros =
    selectedItem?.saldoLibros !== null && selectedItem?.saldoLibros !== undefined
      ? round2(selectedItem.saldoLibros)
      : (enriched?.saldoLibros ?? 0);
  const displaySaldoBanco = selectedItem?.saldoBanco ?? null;
  const displayDiferencia =
    selectedItem?.diferencia !== null && selectedItem?.diferencia !== undefined
      ? round2(selectedItem.diferencia)
      : displaySaldoBanco !== null
        ? round2(displaySaldoBanco - displaySaldoLibros)
        : null;
  const diffIsZero = isZeroDiff(displayDiferencia);

  const visibleDetails = enriched?.detalles ?? [];
  const requiredRows = useMemo(
    () => visibleDetails.filter((d) => d.requerido !== false),
    [visibleDetails]
  );
  const verifiedCount = useMemo(
    () => requiredRows.filter((d) => Boolean(d.verificado)).length,
    [requiredRows]
  );
  const totalRequiredCount = requiredRows.length;
  const allRequiredVerified = totalRequiredCount === 0 || verifiedCount === totalRequiredCount;
  const verificationPct =
    totalRequiredCount > 0 ? Math.round((verifiedCount / totalRequiredCount) * 100) : 100;

  const canCloseReconciliation =
    Boolean(selectedItem) &&
    !selectedClosed &&
    diffIsZero &&
    allRequiredVerified &&
    online &&
    !closing &&
    !updatingMovements &&
    !savingEdit &&
    !deleting &&
    !reopening;

  const editPeriodChanged = useMemo(() => {
    if (!selectedItem || !editModalOpen) return false;
    return hasReconciliationPeriodChanged(selectedItem, editFechaDesde, editFechaHasta);
  }, [selectedItem, editModalOpen, editFechaDesde, editFechaHasta]);

  const editSaldoContableDisplay = useMemo(() => {
    if (editPeriodChanged && editPreview) {
      return round2(editPreview.saldoFinal);
    }
    return displaySaldoLibros;
  }, [editPeriodChanged, editPreview, displaySaldoLibros]);

  const editParsedBanco = useMemo(() => parseMonetaryText(editSaldoBancoText), [editSaldoBancoText]);

  const editLiveDiferencia = useMemo(() => {
    if (editParsedBanco === null) return null;
    return round2(editParsedBanco - editSaldoContableDisplay);
  }, [editParsedBanco, editSaldoContableDisplay]);

  const newParsedBanco = useMemo(() => parseMonetaryText(newSaldoBancoText), [newSaldoBancoText]);

  const newLiveDiferencia = useMemo(() => {
    if (!newPreview || newParsedBanco === null) return null;
    return round2(newParsedBanco - newPreview.saldoFinal);
  }, [newPreview, newParsedBanco]);

  const filteredDetails = useMemo(() => {
    const q = movQuery.trim().toLowerCase();
    const numericQ = q ? toNullableNumber(q) : null;
    return visibleDetails.filter((d) => {
      if (movFilter === 'verificados' && !d.verificado) return false;
      if (movFilter === 'pendientes' && d.verificado) return false;
      if (!q) return true;
      const textMatch =
        (d.glosa1 || '').toLowerCase().includes(q) ||
        (d.glosa2 || '').toLowerCase().includes(q) ||
        (d.glosa || '').toLowerCase().includes(q) ||
        (d.fecha || '').includes(q);
      if (textMatch) return true;
      if (numericQ !== null) {
        const vals = [d.debe, d.haber, d.saldoAcumulado].filter(
          (v): v is number => v !== null && v !== undefined
        );
        if (vals.some((v) => Math.abs(v - numericQ) < 0.01 || formatAmount(v, lang).includes(q))) {
          return true;
        }
      }
      return false;
    });
  }, [visibleDetails, movFilter, movQuery, lang]);

  const formatPeriod = (c: ConciliacionItem): string => {
    const desde = c.fechaDesde ? formatDateDDMMYYYY(c.fechaDesde) : '';
    const hasta = c.fechaHasta || c.fechaCorte || c.fecha;
    const hastaStr = hasta ? formatDateDDMMYYYY(hasta) : '';
    if (desde && hastaStr) return `${desde} – ${hastaStr}`;
    return hastaStr || desde || t.common.noData;
  };

  const openMovementInspection = (row: ConciliacionDetalleItem) => {
    const asientoId = row.asientoId || row.movimientoId || row.rawId;
    if (!asientoId) return;
    setInspectedRow({
      asientoId: String(asientoId),
      movimientoId: row.movimientoId ? String(row.movimientoId) : undefined,
      origen: row.origen,
      gestion: selectedItem?.gestion,
    });
  };

  const activeFilterCount = (filterAccount ? 1 : 0) + (filterEstado !== 'todas' ? 1 : 0);

  return (
    <div className="max-w-6xl space-y-4">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <span className="h-2.5 w-2.5 rounded-full bg-[#2476D2] shrink-0" />
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 truncate">
            {t.conciliacion.title}
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Mobile Filters Sheet Trigger */}
          <button
            type="button"
            onClick={() => setMobileFiltersOpen(true)}
            className="md:hidden inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-3 py-2 min-h-[40px] text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
          >
            <Filter className="h-3.5 w-3.5 text-[#2476D2]" />
            <span>{t.common.filtros}</span>
            {activeFilterCount > 0 && (
              <span className="inline-flex items-center justify-center h-4 min-w-[16px] px-1 rounded-full bg-[#2476D2] text-[10px] font-bold text-white tabular-nums">
                {activeFilterCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2476D2] hover:bg-[#1B5EA8] text-white px-3.5 py-2 min-h-[40px] sm:min-h-[36px] text-xs font-semibold transition-colors cursor-pointer shadow-[0_2px_6px_rgba(36,118,210,0.24)]"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{t.conciliacion.nuevaConciliacion}</span>
          </button>
        </div>
      </div>

      {/* Offline / Action Banners */}
      {!online && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-[#E89B19] shrink-0" />
          <span>{t.conciliacion.errOfflineWrite}</span>
        </div>
      )}

      {bannerError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0" />
            <span>{bannerError}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerError(null)}
            className="text-[#DC4545] hover:text-red-800 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {bannerSuccess && (
        <div className="rounded-xl border border-[#009B70]/25 bg-[#E5F5ED] px-3.5 py-2.5 text-xs font-medium text-[#006B52] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-[#009B70] shrink-0" />
            <span>{bannerSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerSuccess(null)}
            className="text-[#006B52] hover:text-slate-900 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Desktop History Filters (Gestión controlled globally from top bar — no duplicate dropdown) */}
      <div className="hidden md:block ck-surface p-3">
        <div className="grid grid-cols-2 gap-3 items-end">
          <div>
            <label
              htmlFor="conc-filter-account"
              className="block text-[11px] font-semibold text-slate-500 mb-1"
            >
              {t.conciliacion.filtroCuenta}
            </label>
            <select
              id="conc-filter-account"
              value={filterAccount}
              onChange={(e) => setFilterAccount(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#2476D2] focus:outline-none min-h-[38px]"
            >
              <option value="">{t.conciliacion.todasCuentas}</option>
              {filterAccountOptions.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                  {opt.moneda ? ` (${opt.moneda})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <span className="block text-[11px] font-semibold text-slate-500 mb-1">
              {t.conciliacion.filtroEstado}
            </span>
            <SegmentedControl<HistoryStatusFilter>
              value={filterEstado}
              onChange={setFilterEstado}
              accent="blue"
              fullWidth
              size="sm"
              options={[
                { value: 'todas', label: t.conciliacion.estadoTodas },
                { value: 'abiertas', label: t.conciliacion.estadoAbiertas },
                { value: 'cerradas', label: t.conciliacion.estadoCerradas },
              ]}
            />
          </div>
        </div>
      </div>

      {/* History List */}
      {allItems.length === 0 ? (
        <EmptyStateBox title={t.conciliacion.emptyTitle} description={t.conciliacion.emptyDesc} />
      ) : filteredItems.length === 0 ? (
        <div className="ck-surface px-4 py-6 text-center text-xs text-slate-500">
          <Filter className="h-4 w-4 mx-auto mb-1.5 text-slate-400" />
          <p>{t.conciliacion.emptyFiltered}</p>
        </div>
      ) : (
        <>
          {/* Desktop History Table */}
          <div className="hidden md:block ck-surface overflow-hidden">
            <div className="px-3.5 py-2 border-b border-slate-100 bg-[#F7FAF8] flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                {t.conciliacion.historialTitle}
              </span>
              <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                {filteredItems.length}
              </span>
            </div>
            <StickyTableContainer maxHeightClass="max-h-[42vh]">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-[#EFF4F2] text-[11px] font-semibold text-slate-600">
                    <th className="py-2 px-3 text-left">{t.conciliacion.cuenta}</th>
                    <th className="py-2 px-3 text-left">{t.conciliacion.periodo}</th>
                    <th className="py-2 px-3 text-right">{t.conciliacion.saldoLibros}</th>
                    <th className="py-2 px-3 text-right">{t.conciliacion.saldoBanco}</th>
                    <th className="py-2 px-3 text-right">{t.conciliacion.diferencia}</th>
                    <th className="py-2 px-3 text-left">{t.conciliacion.estado}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredItems.map((c) => {
                    const isSelected = c.id === selectedId;
                    const closed = isConciliacionClosed(c);
                    const cMoneda = c.moneda || resolveAccountForItem(c)?.moneda || 'Bs';
                    const diff =
                      c.diferencia !== null && c.diferencia !== undefined
                        ? c.diferencia
                        : c.saldoBanco !== null &&
                            c.saldoBanco !== undefined &&
                            c.saldoLibros !== null &&
                            c.saldoLibros !== undefined
                          ? round2(c.saldoBanco - c.saldoLibros)
                          : null;
                    const zero = isZeroDiff(diff);

                    return (
                      <tr
                        key={c.id}
                        onClick={() => setSelectedId(c.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[#EDF4FC]/85'
                            : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="py-2 px-3 font-semibold text-slate-900">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate">{getCleanAccountLabel(c)}</span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold shrink-0 ${
                                cMoneda === 'USD'
                                  ? 'bg-[#E5F5ED] text-[#006B52]'
                                  : 'bg-[#EDF4FC] text-[#1B5EA8]'
                              }`}
                            >
                              {cMoneda}
                            </span>
                          </div>
                        </td>
                        <td className="py-2 px-3 tabular-nums text-slate-600 whitespace-nowrap">
                          {formatPeriod(c)}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums text-slate-800 whitespace-nowrap">
                          {formatAmount(c.saldoLibros, lang)}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums text-slate-800 whitespace-nowrap">
                          {formatAmount(c.saldoBanco, lang)}
                        </td>
                        <td
                          className={`py-2 px-3 text-right tabular-nums font-bold whitespace-nowrap ${
                            diff === null
                              ? 'text-slate-500'
                              : zero
                                ? 'text-[#006B52]'
                                : 'text-[#DC4545]'
                          }`}
                        >
                          {formatAmount(diff, lang)}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          {closed ? (
                            <span className="inline-flex items-center gap-1 text-slate-600 font-medium">
                              <Lock className="h-3 w-3 text-slate-500" />
                              {t.conciliacion.cerrada}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[#2476D2] font-semibold">
                              <Clock className="h-3 w-3" />
                              {t.conciliacion.abierta}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </StickyTableContainer>
          </div>

          {/* Mobile History Cards (zero horizontal scroll) */}
          <div className="md:hidden space-y-2">
            <div className="flex items-center justify-between px-0.5">
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                {t.conciliacion.historialTitle}
              </span>
              <span className="text-[11px] font-semibold tabular-nums text-slate-500">
                {filteredItems.length}
              </span>
            </div>
            {filteredItems.map((c) => {
              const isSelected = c.id === selectedId;
              const closed = isConciliacionClosed(c);
              const cMoneda = c.moneda || resolveAccountForItem(c)?.moneda || 'Bs';
              const diff =
                c.diferencia !== null && c.diferencia !== undefined
                  ? c.diferencia
                  : c.saldoBanco !== null &&
                      c.saldoBanco !== undefined &&
                      c.saldoLibros !== null &&
                      c.saldoLibros !== undefined
                    ? round2(c.saldoBanco - c.saldoLibros)
                    : null;
              const zero = isZeroDiff(diff);

              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedId(c.id)}
                  className={`w-full text-left rounded-2xl border p-3.5 transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-[#2476D2] bg-[#EDF4FC]/60 shadow-[0_2px_8px_rgba(36,118,210,0.12)]'
                      : 'border-slate-200/85 bg-white hover:bg-slate-50 shadow-[0_1px_2px_rgba(15,23,42,0.03)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="text-[13px] font-semibold text-slate-900 truncate">
                          {getCleanAccountLabel(c)}
                        </p>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold shrink-0 ${
                            cMoneda === 'USD'
                              ? 'bg-[#E5F5ED] text-[#006B52]'
                              : 'bg-[#EDF4FC] text-[#1B5EA8]'
                          }`}
                        >
                          {cMoneda}
                        </span>
                      </div>
                      <p className="text-[11px] tabular-nums text-slate-500 mt-0.5">{formatPeriod(c)}</p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-semibold shrink-0 ${
                        closed ? 'text-slate-600' : 'text-[#2476D2]'
                      }`}
                    >
                      {closed ? <Lock className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
                      {closed ? t.conciliacion.cerrada : t.conciliacion.abierta}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 mt-2.5 pt-2 border-t border-slate-100 text-[11px]">
                    <div>
                      <span className="block text-slate-400">{t.conciliacion.saldoLibros}</span>
                      <span className="tabular-nums font-semibold text-slate-800">
                        {formatAmount(c.saldoLibros, lang)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-slate-400">{t.conciliacion.saldoBanco}</span>
                      <span className="tabular-nums font-semibold text-slate-800">
                        {formatAmount(c.saldoBanco, lang)}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="block text-slate-400">{t.conciliacion.diferencia}</span>
                      <span
                        className={`tabular-nums font-bold ${
                          diff === null ? 'text-slate-500' : zero ? 'text-[#006B52]' : 'text-[#DC4545]'
                        }`}
                      >
                        {formatAmount(diff, lang)}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </>
      )}

      {/* Selected Reconciliation Workspace */}
      {selectedItem && (
        <section className="space-y-3 pt-1">
          {/* Summary Bar */}
          <div className="ck-surface overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 bg-[#EDF4FC]/45">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h2 className="text-sm font-bold text-slate-900 truncate">
                    {getCleanAccountLabel(selectedItem)}
                  </h2>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10.5px] font-semibold ${
                      displayMoneda === 'USD'
                        ? 'bg-[#E5F5ED] text-[#006B52]'
                        : 'bg-[#EDF4FC] text-[#1B5EA8]'
                    }`}
                  >
                    {displayMoneda}
                  </span>
                  <span className="text-slate-300">·</span>
                  <span className="text-xs tabular-nums text-slate-600">
                    {formatPeriod(selectedItem)}
                  </span>
                </div>
                {selectedClosed ? (
                  <p className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 mt-0.5">
                    <Lock className="h-3 w-3 text-slate-500" />
                    {t.conciliacion.soloLecturaCerrada}
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {t.conciliacion.diferenciaFormulaHint}
                  </p>
                )}
              </div>

              <div className="no-print flex flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
                <ResponsiveExportBar
                  onExportExcel={async () => {
                    setBannerError(null);
                    await exportConciliacionXlsx(
                      {
                        conciliacion: selectedItem,
                        detalles: visibleDetails,
                        accounts,
                        saldoInicial: displaySaldoInicial,
                        saldoLibros: displaySaldoLibros,
                        saldoFinal: enriched?.saldoFinal ?? displaySaldoLibros,
                        moneda: displayMoneda,
                      },
                      lang
                    );
                  }}
                  onExcelError={(msg) => setBannerError(msg)}
                  buildPrintSource={() => ({
                    reportId: 'conciliacion',
                    conciliacion: selectedItem,
                    detalles: visibleDetails,
                    accounts,
                    saldoInicial: displaySaldoInicial,
                    saldoLibros: displaySaldoLibros,
                    saldoBanco: displaySaldoBanco,
                    diferencia: displayDiferencia,
                    moneda: displayMoneda,
                    closed: selectedClosed,
                    tcValor: defaultTc,
                    tcFecha,
                  })}
                />

                {!selectedClosed && (
                  <button
                    type="button"
                    disabled={!canCloseReconciliation}
                    onClick={() => setConfirmCloseOpen(true)}
                    title={
                      !diffIsZero
                        ? t.conciliacion.cerrarRequiereCero
                        : !allRequiredVerified
                          ? t.conciliacion.cerrarRequiereVerificados
                          : undefined
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#009B70] hover:bg-[#006B52] disabled:bg-slate-200 disabled:text-slate-500 text-white px-3 py-1.5 min-h-[38px] sm:min-h-[32px] text-xs font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    <span>{closing ? t.conciliacion.cerrando : t.conciliacion.cerrarConciliacion}</span>
                  </button>
                )}

                {/* Vertical Three-Dots Actions Menu (macOS popover on desktop, iOS Liquid Glass sheet on mobile) */}
                <div className="relative">
                  <ContextMenuButton
                    ariaLabel={t.conciliacion.masAcciones}
                    title={getCleanAccountLabel(selectedItem)}
                    cancelLabel={t.conciliacion.cancelar}
                    triggerIcon={
                      <span className="relative inline-flex items-center justify-center">
                        <MoreVertical className="h-4 w-4" />
                        {!selectedClosed && enriched?.localDriftDetected && (
                          <span
                            aria-hidden="true"
                            className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-[#E89B19] ring-2 ring-white"
                          />
                        )}
                      </span>
                    }
                    triggerClassName="inline-flex items-center justify-center rounded-xl border border-slate-200/90 bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900 min-h-[38px] min-w-[38px] sm:min-h-[32px] sm:min-w-[32px] transition-colors cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                    items={
                      !selectedClosed
                        ? [
                            {
                              id: 'edit',
                              label: t.conciliacion.editarConciliacion,
                              icon: Pencil,
                              disabled: !online,
                              onClick: openEditModal,
                            },
                            {
                              id: 'refresh-movs',
                              label: updatingMovements
                                ? t.conciliacion.actualizando
                                : t.conciliacion.actualizarMovimientos,
                              icon: RefreshCw,
                              disabled: !online || updatingMovements,
                              onClick: () => void handleRefreshMovements(),
                            },
                            {
                              id: 'delete',
                              label: t.conciliacion.eliminarConciliacion,
                              icon: Trash2,
                              disabled: !online || deleting,
                              destructive: true,
                              dividerBefore: true,
                              onClick: openDeleteModal,
                            },
                          ]
                        : [
                            {
                              id: 'reopen',
                              label: t.conciliacion.reabrirConciliacion,
                              icon: RotateCcw,
                              disabled: !online || reopening,
                              onClick: openReopenModal,
                            },
                          ]
                    }
                  />
                </div>
              </div>
            </div>

            {/* Drift notice when local movements changed since last calculation */}
            {!selectedClosed && enriched?.localDriftDetected && (
              <div className="px-4 py-2 bg-[#FFF9EE] border-b border-amber-200/80 text-[11px] text-amber-900 flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 text-[#E89B19] shrink-0" />
                  {t.conciliacion.driftHint}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  {enriched.localSaldoLibros !== null && (
                    <span className="tabular-nums font-bold">
                      {formatAmount(enriched.localSaldoLibros, lang)} {displayMoneda}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={!online || updatingMovements}
                    onClick={() => void handleRefreshMovements()}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${updatingMovements ? 'animate-spin' : ''}`} />
                    {t.conciliacion.actualizarMovimientos}
                  </button>
                </div>
              </div>
            )}

            {/* 4 Key Summary Figures */}
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-100">
              <div className="p-3.5">
                <span className="block text-[11px] font-semibold text-slate-500">
                  {t.conciliacion.saldoLibros}
                </span>
                <p className="mt-1 text-base font-bold tabular-nums text-slate-900">
                  {formatAmount(displaySaldoLibros, lang)}{' '}
                  <span className="text-xs font-semibold text-slate-500">{displayMoneda}</span>
                </p>
                <span className="block text-[11px] text-slate-400 mt-0.5 tabular-nums">
                  {t.conciliacion.saldoInicial}: {formatAmount(displaySaldoInicial, lang)} {displayMoneda}
                </span>
              </div>

              <div className="p-3.5">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="block text-[11px] font-semibold text-slate-500">
                    {t.conciliacion.saldoBanco}
                  </span>
                  {!selectedClosed && (
                    <button
                      type="button"
                      disabled={!online}
                      onClick={openEditModal}
                      title={t.conciliacion.editarSaldoRapido}
                      aria-label={t.conciliacion.editarSaldoRapido}
                      className="no-print inline-flex items-center justify-center rounded-lg p-1 text-slate-400 hover:text-[#2476D2] hover:bg-[#EDF4FC] disabled:opacity-40 transition-colors cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <p className="mt-1 text-base font-bold tabular-nums text-slate-900">
                  {formatAmount(displaySaldoBanco, lang)}{' '}
                  <span className="text-xs font-semibold text-slate-500">{displayMoneda}</span>
                </p>
                {selectedItem.observacion && (
                  <p className="text-[11px] text-slate-500 mt-0.5 truncate" title={selectedItem.observacion}>
                    {selectedItem.observacion}
                  </p>
                )}
              </div>

              <div className="p-3.5">
                <span className="block text-[11px] font-semibold text-slate-500">
                  {t.conciliacion.diferencia}
                </span>
                <p
                  className={`mt-1 text-base font-bold tabular-nums ${
                    displayDiferencia === null
                      ? 'text-slate-500'
                      : diffIsZero
                        ? 'text-[#006B52]'
                        : 'text-[#DC4545]'
                  }`}
                >
                  {formatAmount(displayDiferencia, lang)}{' '}
                  <span className="text-xs font-semibold">{displayMoneda}</span>
                </p>
                {displayDiferencia !== null && (
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] font-semibold mt-0.5 ${
                      diffIsZero ? 'text-[#006B52]' : 'text-[#DC4545]'
                    }`}
                  >
                    {diffIsZero ? (
                      <>
                        <CheckCircle2 className="h-3 w-3" />
                        {t.conciliacion.diferenciaCero}
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-3 w-3" />
                        {t.conciliacion.diferenciaPendiente}
                      </>
                    )}
                  </span>
                )}
              </div>

              <div className="p-3.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
                  <span>{t.conciliacion.progresoVerificacion}</span>
                  <span className="tabular-nums font-bold text-slate-700">
                    {verifiedCount} / {totalRequiredCount}
                  </span>
                </div>
                <div className="mt-2 h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      allRequiredVerified ? 'bg-[#009B70]' : 'bg-[#2476D2]'
                    }`}
                    style={{ width: `${verificationPct}%` }}
                  />
                </div>
                {!selectedClosed && (!diffIsZero || !allRequiredVerified) && (
                  <p className="text-[11px] text-slate-500 mt-1.5">
                    {!diffIsZero
                      ? t.conciliacion.cerrarRequiereCero
                      : t.conciliacion.cerrarRequiereVerificados}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Movement Verification Toolbar & List */}
          <div className="ck-surface overflow-hidden">
            <div className="p-3 border-b border-slate-200/80 bg-[#F7FAF8] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-800">
                  {t.conciliacion.detalleTitle}
                </span>
                {loadingDetailServer && (
                  <RefreshCw className="h-3.5 w-3.5 text-[#2476D2] animate-spin" />
                )}
                {displayMoneda === 'USD' && (
                  <span className="text-[11px] text-slate-500">
                    · {t.conciliacion.exclusionAjusteTc}
                  </span>
                )}
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <SegmentedControl<MovementStatusFilter>
                  value={movFilter}
                  onChange={setMovFilter}
                  accent="blue"
                  size="xs"
                  options={[
                    { value: 'todos', label: t.conciliacion.todosMovimientos },
                    { value: 'verificados', label: t.conciliacion.soloVerificados },
                    { value: 'pendientes', label: t.conciliacion.soloPendientes },
                  ]}
                />

                <div className="relative">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={movQuery}
                    onChange={(e) => setMovQuery(e.target.value)}
                    placeholder={t.conciliacion.buscarMovimiento}
                    className="w-full sm:w-52 rounded-xl border border-slate-200 bg-white pl-8 pr-7 py-1.5 min-h-[36px] text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#2476D2] focus:outline-none"
                  />
                  {movQuery && (
                    <button
                      type="button"
                      onClick={() => setMovQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {visibleDetails.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-500">
                <p>{t.conciliacion.sinDetalle}</p>
                <p className="mt-1 tabular-nums text-slate-700 font-medium">
                  {t.conciliacion.saldoInicial}: {formatAmount(displaySaldoInicial, lang)} {displayMoneda}
                  {' · '}
                  {t.conciliacion.saldoFinal}: {formatAmount(enriched?.saldoFinal ?? displaySaldoLibros, lang)}{' '}
                  {displayMoneda}
                </p>
              </div>
            ) : filteredDetails.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-500">
                {t.conciliacion.sinResultadosFiltro}
              </div>
            ) : (
              <>
                {/* Desktop Verification Table */}
                <StickyTableContainer className="hidden md:block" maxHeightClass="max-h-[calc(100dvh-280px)]">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-[#EFF4F2] text-[11px] font-semibold text-slate-600">
                        <th className="py-2 px-3 text-center w-20">{t.conciliacion.verificado}</th>
                        <th className="py-2 px-3 text-left">{t.conciliacion.fecha}</th>
                        <th className="py-2 px-3 text-left">{t.conciliacion.glosa1}</th>
                        <th className="py-2 px-3 text-left">{t.conciliacion.glosa2}</th>
                        <th className="py-2 px-3 text-right">{t.conciliacion.debe}</th>
                        <th className="py-2 px-3 text-right">{t.conciliacion.haber}</th>
                        <th className="py-2 px-3 text-right">{t.conciliacion.saldoAcumulado}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {/* Saldo Inicial Row */}
                      <tr className="bg-[#F7FAF8] font-medium text-slate-700">
                        <td className="py-2 px-3 text-center text-slate-400">—</td>
                        <td className="py-2 px-3 tabular-nums whitespace-nowrap">
                          {selectedItem.fechaDesde ? formatDateDDMMYYYY(selectedItem.fechaDesde) : '—'}
                        </td>
                        <td className="py-2 px-3" colSpan={2}>
                          {t.conciliacion.saldoInicial}
                        </td>
                        <td className="py-2 px-3 text-right text-slate-400">—</td>
                        <td className="py-2 px-3 text-right text-slate-400">—</td>
                        <td className="py-2 px-3 text-right tabular-nums font-bold text-slate-900 whitespace-nowrap">
                          {formatAmount(displaySaldoInicial, lang)} {displayMoneda}
                        </td>
                      </tr>

                      {filteredDetails.map((d) => {
                        const rowVerifying = Boolean(verifyingIds[d.id]);
                        const canCheck = !selectedClosed && online && !rowVerifying && !enriched?.fromLocalFallback;
                        const hasDebe = d.debe !== null && d.debe !== undefined && Math.abs(d.debe) >= 0.005;
                        const hasHaber = d.haber !== null && d.haber !== undefined && Math.abs(d.haber) >= 0.005;
                        const canInspect = Boolean(d.asientoId || d.movimientoId || d.rawId);

                        return (
                          <tr
                            key={d.id}
                            className={`transition-colors ${
                              d.verificado ? 'bg-[#E5F5ED]/35 hover:bg-[#E5F5ED]/60' : 'hover:bg-slate-50/70'
                            }`}
                          >
                            <td className="py-2 px-3 text-center">
                              <button
                                type="button"
                                role="checkbox"
                                aria-checked={Boolean(d.verificado)}
                                disabled={!canCheck}
                                onClick={() => void handleToggleVerify(d)}
                                className={`inline-flex h-5 w-5 items-center justify-center rounded border transition-colors ${
                                  d.verificado
                                    ? 'bg-[#009B70] border-[#009B70] text-white'
                                    : 'bg-white border-slate-300 text-transparent hover:border-[#2476D2]'
                                } ${!canCheck ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                                aria-label={d.verificado ? t.conciliacion.verificado : t.conciliacion.pendiente}
                              >
                                {rowVerifying ? (
                                  <RefreshCw className="h-3 w-3 animate-spin text-current" />
                                ) : (
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </td>
                            <td className="py-2 px-3 tabular-nums text-slate-600 whitespace-nowrap">
                              {formatDateDDMMYYYY(d.fecha)}
                            </td>
                            <td className="py-2 px-3 text-slate-900">
                              {canInspect ? (
                                <button
                                  type="button"
                                  onClick={() => openMovementInspection(d)}
                                  className="text-left hover:text-[#2476D2] inline-flex items-center gap-1 cursor-pointer group"
                                  title={t.conciliacion.verAsiento}
                                >
                                  <span>{d.glosa1 || d.glosa || t.common.noData}</span>
                                  <ExternalLink className="h-3 w-3 text-slate-300 group-hover:text-[#2476D2] shrink-0" />
                                </button>
                              ) : (
                                <span>{d.glosa1 || d.glosa || t.common.noData}</span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-slate-500">
                              {d.glosa2 || '—'}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums text-slate-900 whitespace-nowrap">
                              {hasDebe ? formatAmount(d.debe, lang) : '—'}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums text-[#1E5CA8] whitespace-nowrap">
                              {hasHaber ? formatAmount(d.haber, lang) : '—'}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums font-bold text-slate-900 whitespace-nowrap">
                              {formatAmount(d.saldoAcumulado, lang)}
                            </td>
                          </tr>
                        );
                      })}

                      {/* Saldo Final Row */}
                      <tr className="bg-[#EFF4F2] font-semibold text-slate-900 border-t border-slate-200">
                        <td className="py-2 px-3 text-center text-slate-400">—</td>
                        <td className="py-2 px-3 tabular-nums whitespace-nowrap">
                          {selectedItem.fechaHasta || selectedItem.fechaCorte
                            ? formatDateDDMMYYYY(selectedItem.fechaHasta || selectedItem.fechaCorte)
                            : '—'}
                        </td>
                        <td className="py-2 px-3" colSpan={2}>
                          {t.conciliacion.saldoFinal}
                        </td>
                        <td className="py-2 px-3 text-right text-slate-400">—</td>
                        <td className="py-2 px-3 text-right text-slate-400">—</td>
                        <td className="py-2 px-3 text-right tabular-nums font-bold text-slate-900 whitespace-nowrap">
                          {formatAmount(enriched?.saldoFinal ?? displaySaldoLibros, lang)} {displayMoneda}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </StickyTableContainer>

                {/* Mobile Compact Vertical Rows (ZERO horizontal scroll) */}
                <div className="md:hidden divide-y divide-slate-100">
                  <div className="px-3.5 py-2.5 bg-[#F7FAF8] flex items-center justify-between text-xs font-semibold text-slate-700">
                    <span>{t.conciliacion.saldoInicial}</span>
                    <span className="tabular-nums font-bold text-slate-900">
                      {formatAmount(displaySaldoInicial, lang)} {displayMoneda}
                    </span>
                  </div>

                  {filteredDetails.map((d) => {
                    const rowVerifying = Boolean(verifyingIds[d.id]);
                    const canCheck = !selectedClosed && online && !rowVerifying && !enriched?.fromLocalFallback;
                    const hasDebe = d.debe !== null && d.debe !== undefined && Math.abs(d.debe) >= 0.005;
                    const hasHaber = d.haber !== null && d.haber !== undefined && Math.abs(d.haber) >= 0.005;
                    const canInspect = Boolean(d.asientoId || d.movimientoId || d.rawId);

                    return (
                      <div
                        key={d.id}
                        className={`p-3 space-y-1.5 ${d.verificado ? 'bg-[#E5F5ED]/30' : 'bg-white'}`}
                      >
                        <div className="flex items-start gap-2.5">
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={Boolean(d.verificado)}
                            disabled={!canCheck}
                            onClick={() => void handleToggleVerify(d)}
                            className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition-colors ${
                              d.verificado
                                ? 'bg-[#009B70] border-[#009B70] text-white'
                                : 'bg-white border-slate-300 text-transparent'
                            } ${!canCheck ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                            aria-label={d.verificado ? t.conciliacion.verificado : t.conciliacion.pendiente}
                          >
                            {rowVerifying ? (
                              <RefreshCw className="h-3.5 w-3.5 animate-spin text-current" />
                            ) : (
                              <CheckCircle2 className="h-4 w-4" />
                            )}
                          </button>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] tabular-nums text-slate-500">
                                {formatDateDDMMYYYY(d.fecha)}
                              </span>
                              <span className="text-xs tabular-nums font-bold text-slate-900">
                                {formatAmount(d.saldoAcumulado, lang)} {displayMoneda}
                              </span>
                            </div>

                            {canInspect ? (
                              <button
                                type="button"
                                onClick={() => openMovementInspection(d)}
                                className="mt-0.5 text-left text-[13px] font-medium text-slate-900 hover:text-[#2476D2] inline-flex items-start gap-1 cursor-pointer"
                              >
                                <span className="break-words">{d.glosa1 || d.glosa || t.common.noData}</span>
                                <ExternalLink className="h-3 w-3 mt-1 text-slate-400 shrink-0" />
                              </button>
                            ) : (
                              <p className="mt-0.5 text-[13px] font-medium text-slate-900 break-words">
                                {d.glosa1 || d.glosa || t.common.noData}
                              </p>
                            )}

                            {d.glosa2 && (
                              <p className="text-[11px] text-slate-500 break-words mt-0.5">{d.glosa2}</p>
                            )}

                            <div className="flex items-center justify-between gap-3 mt-1.5 text-[11px]">
                              <div className="flex items-center gap-3 tabular-nums">
                                {hasDebe && (
                                  <span className="font-semibold text-slate-800">
                                    {t.conciliacion.debe}: {formatAmount(d.debe, lang)}
                                  </span>
                                )}
                                {hasHaber && (
                                  <span className="font-semibold text-[#1E5CA8]">
                                    {t.conciliacion.haber}: {formatAmount(d.haber, lang)}
                                  </span>
                                )}
                              </div>
                              <span
                                className={`font-semibold ${
                                  d.verificado ? 'text-[#006B52]' : 'text-slate-400'
                                }`}
                              >
                                {d.verificado ? t.conciliacion.verificado : t.conciliacion.pendiente}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  <div className="px-3.5 py-2.5 bg-[#EFF4F2] flex items-center justify-between text-xs font-bold text-slate-900">
                    <span>{t.conciliacion.saldoFinal}</span>
                    <span className="tabular-nums">
                      {formatAmount(enriched?.saldoFinal ?? displaySaldoLibros, lang)} {displayMoneda}
                    </span>
                  </div>
                </div>
              </>
            )}
          </div>
        </section>
      )}

      {/* Mobile Filters Bottom Sheet */}
      <AdaptiveModal
        open={mobileFiltersOpen}
        onClose={() => setMobileFiltersOpen(false)}
        title={t.common.filtros}
        maxWidthClass="sm:max-w-md"
        footer={
          <div className="flex items-center justify-between w-full gap-2">
            <button
              type="button"
              onClick={() => {
                setFilterAccount('');
                setFilterEstado('todas');
              }}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 min-h-[40px] text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              {t.conciliacion.estadoTodas}
            </button>
            <button
              type="button"
              onClick={() => setMobileFiltersOpen(false)}
              className="rounded-xl bg-[#2476D2] px-5 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#1B5EA8] cursor-pointer"
            >
              {t.common.cerrar}
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <div>
            <label
              htmlFor="conc-filter-account-m"
              className="block text-[11px] font-semibold text-slate-600 mb-1.5"
            >
              {t.conciliacion.filtroCuenta}
            </label>
            <select
              id="conc-filter-account-m"
              value={filterAccount}
              onChange={(e) => setFilterAccount(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#2476D2] focus:outline-none min-h-[42px]"
            >
              <option value="">{t.conciliacion.todasCuentas}</option>
              {filterAccountOptions.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                  {opt.moneda ? ` (${opt.moneda})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <span className="block text-[11px] font-semibold text-slate-600 mb-1.5">
              {t.conciliacion.filtroEstado}
            </span>
            <SegmentedControl<HistoryStatusFilter>
              value={filterEstado}
              onChange={setFilterEstado}
              accent="blue"
              fullWidth
              size="sm"
              options={[
                { value: 'todas', label: t.conciliacion.estadoTodas },
                { value: 'abiertas', label: t.conciliacion.estadoAbiertas },
                { value: 'cerradas', label: t.conciliacion.estadoCerradas },
              ]}
            />
          </div>
        </div>
      </AdaptiveModal>

      {/* Modal: Nueva Conciliación */}
      <AdaptiveModal
        open={createOpen}
        onClose={() => {
          if (!creating) setCreateOpen(false);
        }}
        disableClose={creating}
        title={t.conciliacion.nuevaConciliacion}
        maxWidthClass="sm:max-w-lg"
        footer={
          <>
            <button
              type="button"
              disabled={creating}
              onClick={() => setCreateOpen(false)}
              className="rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-4 py-2 min-h-[40px] text-xs font-semibold text-slate-700 cursor-pointer"
            >
              {t.conciliacion.cancelar}
            </button>
            <button
              type="submit"
              form="conc-create-form"
              disabled={creating || !online}
              className="rounded-xl bg-[#2476D2] hover:bg-[#1B5EA8] disabled:opacity-50 text-white px-4 py-2 min-h-[40px] text-xs font-semibold cursor-pointer"
            >
              {creating ? t.conciliacion.creando : t.conciliacion.crearBtn}
            </button>
          </>
        }
      >
        <form id="conc-create-form" onSubmit={(e) => void handleCreateSubmit(e)} className="space-y-3.5">
          {createError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
              <span>{createError}</span>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-semibold text-slate-700">
                {t.conciliacion.cuenta}
              </label>
              {selectedNewAccount && (
                <span className="text-[11px] text-slate-500">
                  {t.conciliacion.moneda}:{' '}
                  <strong className="text-slate-900">{newAccountCurrency}</strong>
                </span>
              )}
            </div>
            <AccountCombobox
              accounts={bankAccounts}
              value={newCuentaId}
              onChange={(id) => setNewCuentaId(id)}
              prioritizeDisponibilidad
              hideCode
              disabled={creating}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="new-conc-desde"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                {t.conciliacion.fechaDesde}
              </label>
              <input
                id="new-conc-desde"
                type="date"
                max={todayIsoDate()}
                value={newFechaDesde}
                onChange={(e) => setNewFechaDesde(e.target.value)}
                disabled={creating}
                required
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs tabular-nums text-slate-900 focus:border-[#2476D2] focus:outline-none min-h-[40px]"
              />
            </div>

            <div>
              <label
                htmlFor="new-conc-hasta"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                {t.conciliacion.fechaHasta}
              </label>
              <input
                id="new-conc-hasta"
                type="date"
                max={todayIsoDate()}
                value={newFechaHasta}
                onChange={(e) => setNewFechaHasta(e.target.value)}
                disabled={creating}
                required
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs tabular-nums text-slate-900 focus:border-[#2476D2] focus:outline-none min-h-[40px]"
              />
            </div>
          </div>

          {newPreview && (
            <div className="rounded-xl border border-slate-200 bg-[#F7FAF8] p-3 space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">{t.conciliacion.saldoInicial}</span>
                <span className="tabular-nums text-slate-700">
                  {formatAmount(newPreview.saldoInicial, lang)} {newAccountCurrency}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600 font-medium">
                  {t.conciliacion.saldoLibros}
                </span>
                <span className="tabular-nums font-bold text-slate-900">
                  {formatAmount(newPreview.saldoFinal, lang)} {newAccountCurrency}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>{t.conciliacion.movimientosEnPeriodo}</span>
                <span className="tabular-nums">{newPreview.rows.length}</span>
              </div>
              {newAccountCurrency === 'USD' && (
                <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-200/70">
                  {t.conciliacion.exclusionAjusteTc}
                </p>
              )}
            </div>
          )}

          <div>
            <label
              htmlFor="new-conc-banco"
              className="block text-xs font-semibold text-slate-800 mb-1.5"
            >
              {t.conciliacion.saldoBanco}
            </label>
            <MonetaryInput
              id="new-conc-banco"
              value={newSaldoBancoText}
              onChange={setNewSaldoBancoText}
              currency={newAccountCurrency}
              placeholder={t.conciliacion.saldoExtractoPlaceholder}
              helperText={t.conciliacion.saldoExtractoHelper}
              disabled={creating}
              required
              prominent
            />
            {newLiveDiferencia !== null && (
              <div className="mt-2 rounded-xl border border-slate-200 bg-[#F7FAF8] px-3 py-2 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-600">{t.conciliacion.diferencia}</span>
                <span
                  className={`tabular-nums font-bold ${
                    isZeroDiff(newLiveDiferencia) ? 'text-[#006B52]' : 'text-[#DC4545]'
                  }`}
                >
                  {formatAmount(newLiveDiferencia, lang)} {newAccountCurrency}
                </span>
              </div>
            )}
          </div>

          <div>
            <label
              htmlFor="new-conc-obs"
              className="block text-[11px] font-semibold text-slate-700 mb-1"
            >
              {t.conciliacion.observacionOpcional}
            </label>
            <input
              id="new-conc-obs"
              type="text"
              value={newObservacion}
              onChange={(e) => setNewObservacion(e.target.value)}
              placeholder={t.conciliacion.observacionPlaceholder}
              disabled={creating}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#2476D2] focus:outline-none min-h-[40px]"
            />
          </div>
        </form>
      </AdaptiveModal>

      {/* Modal: Editar Conciliación */}
      <AdaptiveModal
        open={Boolean(editModalOpen && selectedItem && !selectedClosed)}
        onClose={() => {
          if (!savingEdit) setEditModalOpen(false);
        }}
        disableClose={savingEdit}
        title={t.conciliacion.editarConciliacion}
        maxWidthClass="sm:max-w-lg"
        footer={
          <>
            <button
              type="button"
              disabled={savingEdit}
              onClick={() => setEditModalOpen(false)}
              className="rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-4 py-2 min-h-[40px] text-xs font-semibold text-slate-700 cursor-pointer"
            >
              {t.conciliacion.cancelar}
            </button>
            <button
              type="submit"
              form="conc-edit-form"
              disabled={savingEdit || !online}
              className="rounded-xl bg-[#2476D2] hover:bg-[#1B5EA8] disabled:opacity-50 text-white px-4 py-2 min-h-[40px] text-xs font-semibold cursor-pointer"
            >
              {savingEdit ? t.conciliacion.guardando : t.conciliacion.guardarCambios}
            </button>
          </>
        }
      >
        {selectedItem && (
          <form id="conc-edit-form" onSubmit={(e) => void handleSaveEditModal(e)} className="space-y-3.5">
            {editError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
                <span>{editError}</span>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-[#F7FAF8] px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="block text-[11px] font-medium text-slate-500">
                  {t.conciliacion.cuenta}
                </span>
                <p className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                  {getCleanAccountLabel(selectedItem)}
                </p>
              </div>
              <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-bold text-slate-700 shrink-0">
                {displayMoneda}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="edit-conc-desde"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  {t.conciliacion.fechaDesde}
                </label>
                <input
                  id="edit-conc-desde"
                  type="date"
                  max={todayIsoDate()}
                  value={editFechaDesde}
                  onChange={(e) => setEditFechaDesde(e.target.value)}
                  disabled={savingEdit}
                  required
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs tabular-nums text-slate-900 focus:border-[#2476D2] focus:outline-none min-h-[40px]"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-conc-hasta"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  {t.conciliacion.fechaHasta}
                </label>
                <input
                  id="edit-conc-hasta"
                  type="date"
                  max={todayIsoDate()}
                  value={editFechaHasta}
                  onChange={(e) => setEditFechaHasta(e.target.value)}
                  disabled={savingEdit}
                  required
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs tabular-nums text-slate-900 focus:border-[#2476D2] focus:outline-none min-h-[40px]"
                />
              </div>
            </div>

            {editPeriodChanged && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-[#E89B19] shrink-0 mt-0.5" />
                <span>{t.conciliacion.periodoCambioAviso}</span>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-[#F7FAF8] px-3.5 py-2.5 flex items-center justify-between text-xs">
              <span className="font-medium text-slate-600">
                {editPeriodChanged ? t.conciliacion.vistaPreviaLocal : t.conciliacion.saldoLibros}
              </span>
              <span className="tabular-nums font-bold text-slate-900">
                {formatAmount(editSaldoContableDisplay, lang)} {displayMoneda}
              </span>
            </div>

            <div>
              <label
                htmlFor="edit-conc-saldo-banco"
                className="block text-xs font-semibold text-slate-800 mb-1.5"
              >
                {t.conciliacion.saldoBanco}
              </label>
              <MonetaryInput
                id="edit-conc-saldo-banco"
                value={editSaldoBancoText}
                onChange={setEditSaldoBancoText}
                currency={displayMoneda}
                placeholder={t.conciliacion.saldoExtractoPlaceholder}
                helperText={t.conciliacion.saldoExtractoHelper}
                disabled={savingEdit}
                required
                autoFocus
                prominent
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-[#F7FAF8] px-3.5 py-2.5 flex items-center justify-between text-xs">
              <span className="font-medium text-slate-600">{t.conciliacion.diferencia}</span>
              <span
                className={`tabular-nums text-sm font-bold ${
                  editLiveDiferencia === null
                    ? 'text-slate-500'
                    : isZeroDiff(editLiveDiferencia)
                      ? 'text-[#006B52]'
                      : 'text-[#DC4545]'
                }`}
              >
                {editLiveDiferencia !== null
                  ? `${formatAmount(editLiveDiferencia, lang)} ${displayMoneda}`
                  : t.common.noData}
              </span>
            </div>

            <div>
              <label
                htmlFor="edit-conc-obs"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                {t.conciliacion.observacionOpcional}
              </label>
              <input
                id="edit-conc-obs"
                type="text"
                value={editObservacion}
                onChange={(e) => setEditObservacion(e.target.value)}
                placeholder={t.conciliacion.observacionPlaceholder}
                disabled={savingEdit}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#2476D2] focus:outline-none min-h-[40px]"
              />
            </div>
          </form>
        )}
      </AdaptiveModal>

      {/* Modal: Confirmar Cierre de Conciliación */}
      <AdaptiveModal
        open={Boolean(confirmCloseOpen && selectedItem)}
        onClose={() => {
          if (!closing) setConfirmCloseOpen(false);
        }}
        disableClose={closing}
        title={t.conciliacion.cerrarConfirmTitle}
        maxWidthClass="sm:max-w-md"
        footer={
          <>
            <button
              type="button"
              disabled={closing}
              onClick={() => setConfirmCloseOpen(false)}
              className="rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-4 py-2 min-h-[40px] text-xs font-semibold text-slate-700 cursor-pointer"
            >
              {t.conciliacion.cancelar}
            </button>
            <button
              type="button"
              disabled={closing || !canCloseReconciliation}
              onClick={() => void handleCloseConfirm()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#009B70] hover:bg-[#006B52] disabled:opacity-50 text-white px-4 py-2 min-h-[40px] text-xs font-semibold cursor-pointer"
            >
              <Lock className="h-3.5 w-3.5" />
              {closing ? t.conciliacion.cerrando : t.conciliacion.cerrarConciliacion}
            </button>
          </>
        }
      >
        {selectedItem && (
          <div className="space-y-3 text-xs text-slate-700">
            <p>{t.conciliacion.cerrarConfirmDesc}</p>

            <div className="rounded-xl border border-slate-200 bg-[#F7FAF8] p-3 space-y-1.5">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">{t.conciliacion.cuenta}</span>
                <span className="font-semibold text-slate-900 truncate">
                  {getCleanAccountLabel(selectedItem)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">{t.conciliacion.periodo}</span>
                <span className="tabular-nums text-slate-800">{formatPeriod(selectedItem)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">{t.conciliacion.diferencia}</span>
                <span className="tabular-nums font-bold text-[#006B52]">
                  {formatAmount(displayDiferencia, lang)} {displayMoneda}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">{t.conciliacion.progresoVerificacion}</span>
                <span className="tabular-nums font-semibold text-[#006B52]">
                  {verifiedCount} / {totalRequiredCount}
                </span>
              </div>
            </div>
          </div>
        )}
      </AdaptiveModal>

      {/* Modal: Confirmar Eliminación de Conciliación */}
      <AdaptiveModal
        open={Boolean(confirmDeleteOpen && selectedItem && !selectedClosed)}
        onClose={() => {
          if (!deleting) setConfirmDeleteOpen(false);
        }}
        disableClose={deleting}
        title={t.conciliacion.eliminarConfirmTitle}
        maxWidthClass="sm:max-w-md"
        footer={
          <>
            <button
              type="button"
              disabled={deleting}
              onClick={() => setConfirmDeleteOpen(false)}
              className="rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-4 py-2 min-h-[40px] text-xs font-semibold text-slate-700 cursor-pointer"
            >
              {t.conciliacion.cancelar}
            </button>
            <button
              type="button"
              disabled={deleting || !online}
              onClick={() => void handleDeleteConfirm()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#DC4545] hover:bg-red-700 disabled:opacity-50 text-white px-4 py-2 min-h-[40px] text-xs font-semibold cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {deleting ? t.conciliacion.eliminando : t.conciliacion.confirmarEliminar}
            </button>
          </>
        }
      >
        {selectedItem && (
          <div className="space-y-3 text-xs text-slate-700">
            <p className="leading-relaxed">{t.conciliacion.eliminarConfirmDesc}</p>
            <div className="rounded-xl border border-slate-200 bg-[#F7FAF8] p-3 space-y-1.5">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">{t.conciliacion.cuenta}</span>
                <span className="font-semibold text-slate-900 truncate">
                  {getCleanAccountLabel(selectedItem)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">{t.conciliacion.periodo}</span>
                <span className="tabular-nums text-slate-800">{formatPeriod(selectedItem)}</span>
              </div>
            </div>
          </div>
        )}
      </AdaptiveModal>

      {/* Modal: Confirmar Reapertura de Conciliación */}
      <AdaptiveModal
        open={Boolean(confirmReopenOpen && selectedItem && selectedClosed)}
        onClose={() => {
          if (!reopening) setConfirmReopenOpen(false);
        }}
        disableClose={reopening}
        title={t.conciliacion.reabrirConfirmTitle}
        maxWidthClass="sm:max-w-md"
        footer={
          <>
            <button
              type="button"
              disabled={reopening}
              onClick={() => setConfirmReopenOpen(false)}
              className="rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-4 py-2 min-h-[40px] text-xs font-semibold text-slate-700 cursor-pointer"
            >
              {t.conciliacion.cancelar}
            </button>
            <button
              type="button"
              disabled={reopening || !online}
              onClick={() => void handleReopenConfirm()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#2476D2] hover:bg-[#1B5EA8] disabled:opacity-50 text-white px-4 py-2 min-h-[40px] text-xs font-semibold cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {reopening ? t.conciliacion.reabriendo : t.conciliacion.confirmarReabrir}
            </button>
          </>
        }
      >
        {selectedItem && (
          <div className="space-y-3 text-xs text-slate-700">
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 text-[#E89B19] shrink-0 mt-0.5" />
              <span>{t.conciliacion.reabrirConfirmDesc}</span>
            </div>

            <div className="rounded-xl border border-slate-200 bg-[#F7FAF8] p-3 space-y-1.5">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">{t.conciliacion.cuenta}</span>
                <span className="font-semibold text-slate-900 truncate">
                  {getCleanAccountLabel(selectedItem)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">{t.conciliacion.periodo}</span>
                <span className="tabular-nums text-slate-800">{formatPeriod(selectedItem)}</span>
              </div>
            </div>
          </div>
        )}
      </AdaptiveModal>

      {/* Modal: Inspect Original Asiento / Historical Movement */}
      {inspectedRow && (
        <AsientoDetailModal
          asientoId={inspectedRow.asientoId}
          movimientoId={inspectedRow.movimientoId}
          origen={inspectedRow.origen}
          gestion={inspectedRow.gestion}
          accounts={accounts}
          defaultTc={defaultTc}
          onClose={() => setInspectedRow(null)}
          onChanged={() => {
            if (selectedItem && online) {
              void fetchConciliacionDetail(selectedItem.id);
            }
          }}
        />
      )}
    </div>
  );
};
