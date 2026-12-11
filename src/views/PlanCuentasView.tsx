import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Edit3,
  Folder,
  FolderPlus,
  MoreVertical,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { EmptyStateBox } from '../components/StateFeedback';
import {
  AdaptiveModal,
  ContextMenuButton,
  SegmentedControl,
  StickyTableContainer,
  type ContextMenuItem,
} from '../components/ui/AppleUI';
import { useViewport } from '../hooks/useViewport';
import { useI18n } from '../i18n/I18nContext';
import { normalizeAccounts } from '../local/normalizers';
import { confirmedMutations, fetchCuentaDetail } from '../local/syncEngine';
import type { AccountBackendFields, AccountItem, AccountMainType, CurrencyCode } from '../types/accounting';
import { getAccountDisplayName } from '../utils/format';

interface PlanCuentasViewProps {
  accounts: AccountItem[];
  onOpenLedgerAccount: (code: string) => void;
}

const MAIN_GROUPS: AccountMainType[] = ['ACTIVO', 'PASIVO', 'PATRIMONIO', 'INGRESO', 'GASTO'];

const GROUP_STYLES: Record<
  AccountMainType,
  { headerBg: string; titleColor: string; dotColor: string; folderColor: string }
> = {
  ACTIVO: {
    headerBg: 'bg-[#E5F5ED]/65',
    titleColor: 'text-[#006B52]',
    dotColor: 'bg-[#009B70]',
    folderColor: 'text-[#009B70]',
  },
  PASIVO: {
    headerBg: 'bg-[#EDF4FC]/85',
    titleColor: 'text-[#1B5EA8]',
    dotColor: 'bg-[#2476D2]',
    folderColor: 'text-[#2476D2]',
  },
  PATRIMONIO: {
    headerBg: 'bg-[#E8F6F4]/85',
    titleColor: 'text-[#00695C]',
    dotColor: 'bg-[#00897B]',
    folderColor: 'text-[#00897B]',
  },
  INGRESO: {
    headerBg: 'bg-[#E5F5ED]/80',
    titleColor: 'text-[#006B52]',
    dotColor: 'bg-[#009B70]',
    folderColor: 'text-[#009B70]',
  },
  GASTO: {
    headerBg: 'bg-[#FDF0F0]/85',
    titleColor: 'text-[#B83232]',
    dotColor: 'bg-[#DC4545]',
    folderColor: 'text-[#DC4545]',
  },
};

interface TreeNode {
  account: AccountItem;
  depth: number;
  children: TreeNode[];
}

function resolveMainGroup(acc: AccountItem): AccountMainType {
  const t = (acc.tipo || '').toUpperCase().trim();
  if (t.includes('ACTIVO')) return 'ACTIVO';
  if (t.includes('PASIVO')) return 'PASIVO';
  if (t.includes('PATRIMONIO') || t.includes('CAPITAL')) return 'PATRIMONIO';
  if (t.includes('INGRESO')) return 'INGRESO';
  if (t.includes('GASTO') || t.includes('EGRESO')) return 'GASTO';
  const first = (acc.codigo || '').trim()[0];
  if (first === '1') return 'ACTIVO';
  if (first === '2') return 'PASIVO';
  if (first === '3') return 'PATRIMONIO';
  if (first === '4') return 'INGRESO';
  return 'GASTO';
}

function isGroupingAccount(acc: AccountItem): boolean {
  return Boolean(acc.esGrupo || acc.permiteMovimientos === false || acc.imputable === false);
}

function sortAccounts(list: AccountItem[]): AccountItem[] {
  return [...list].sort((a, b) => {
    const oa = a.orden ?? Number.MAX_SAFE_INTEGER;
    const ob = b.orden ?? Number.MAX_SAFE_INTEGER;
    if (oa !== ob) return oa - ob;
    return (a.codigo || '').localeCompare(b.codigo || '', undefined, { numeric: true });
  });
}

function buildGroupTrees(accounts: AccountItem[]): Record<AccountMainType, TreeNode[]> {
  const byGroup: Record<AccountMainType, AccountItem[]> = {
    ACTIVO: [],
    PASIVO: [],
    PATRIMONIO: [],
    INGRESO: [],
    GASTO: [],
  };

  for (const acc of accounts) {
    byGroup[resolveMainGroup(acc)].push(acc);
  }

  const result = {} as Record<AccountMainType, TreeNode[]>;

  for (const group of MAIN_GROUPS) {
    const groupAccounts = sortAccounts(byGroup[group]);
    const byId = new Map<string, AccountItem>();
    const byCode = new Map<string, AccountItem>();
    for (const acc of groupAccounts) {
      if (acc.id) byId.set(acc.id, acc);
      if (acc.codigo) byCode.set(acc.codigo, acc);
    }

    const childrenMap = new Map<string, AccountItem[]>();
    const roots: AccountItem[] = [];

    for (const acc of groupAccounts) {
      const parentKey = acc.padreId ? acc.padreId.trim() : '';
      const parent = parentKey ? byId.get(parentKey) || byCode.get(parentKey) : undefined;
      if (parent && parent !== acc) {
        const key = parent.id || parent.codigo;
        const arr = childrenMap.get(key) || [];
        arr.push(acc);
        childrenMap.set(key, arr);
      } else {
        roots.push(acc);
      }
    }

    const visited = new Set<string>();
    const makeNodes = (items: AccountItem[], depth: number): TreeNode[] => {
      const nodes: TreeNode[] = [];
      for (const acc of sortAccounts(items)) {
        const key = acc.id || acc.codigo;
        if (visited.has(key)) continue;
        visited.add(key);
        const kids = childrenMap.get(key) || [];
        nodes.push({
          account: acc,
          depth,
          children: makeNodes(kids, depth + 1),
        });
      }
      return nodes;
    };

    result[group] = makeNodes(roots, 0);
  }

  return result;
}

function filterTree(
  nodes: TreeNode[],
  query: string,
  onlyFavorites: boolean
): TreeNode[] {
  const q = query.trim().toLowerCase();
  if (!q && !onlyFavorites) return nodes;

  const matchesSelf = (acc: AccountItem): boolean => {
    if (onlyFavorites && !acc.favorito) return false;
    if (!q) return true;
    const haystack = `${acc.codigo} ${acc.nombre} ${acc.nombreEs || ''} ${acc.nombreDe || ''}`.toLowerCase();
    return haystack.includes(q);
  };

  const walk = (list: TreeNode[]): TreeNode[] => {
    const out: TreeNode[] = [];
    for (const node of list) {
      const filteredKids = walk(node.children);
      if (matchesSelf(node.account) || filteredKids.length > 0) {
        out.push({
          ...node,
          children: filteredKids,
        });
      }
    }
    return out;
  };

  return walk(nodes);
}

function collectDescendantKeys(rootId: string, accounts: AccountItem[]): Set<string> {
  const blocked = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const acc of accounts) {
      const accKey = acc.id || acc.codigo;
      const parentKey = (acc.padreId || '').trim();
      if (parentKey && blocked.has(parentKey) && !blocked.has(accKey)) {
        blocked.add(accKey);
        if (acc.codigo) blocked.add(acc.codigo);
        changed = true;
      }
    }
  }
  return blocked;
}

interface AccountModalState {
  mode: 'create' | 'edit';
  accountId?: string;
  initialIsGroup: boolean;
  initialTipo: AccountMainType;
  initialParentId: string;
  account?: AccountItem;
}

export const PlanCuentasView: React.FC<PlanCuentasViewProps> = ({
  accounts,
  onOpenLedgerAccount,
}) => {
  const { t, lang } = useI18n();
  const { isMobile } = useViewport();

  const [query, setQuery] = useState('');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(() => new Set());
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyAccountId, setBusyAccountId] = useState<string | null>(null);

  const [modalState, setModalState] = useState<AccountModalState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AccountItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const trees = useMemo(() => buildGroupTrees(accounts), [accounts]);

  const filteredTrees = useMemo(() => {
    const out = {} as Record<AccountMainType, TreeNode[]>;
    for (const group of MAIN_GROUPS) {
      out[group] = filterTree(trees[group], query, onlyFavorites);
    }
    return out;
  }, [trees, query, onlyFavorites]);

  const totalVisibleCount = useMemo(() => {
    const countNodes = (list: TreeNode[]): number =>
      list.reduce((sum, n) => sum + 1 + countNodes(n.children), 0);
    return MAIN_GROUPS.reduce((sum, g) => sum + countNodes(filteredTrees[g]), 0);
  }, [filteredTrees]);

  const allCollapsibleKeys = useMemo(() => {
    const keys: string[] = [...MAIN_GROUPS];
    const visit = (nodes: TreeNode[]) => {
      for (const n of nodes) {
        if (n.children.length > 0 || isGroupingAccount(n.account)) {
          keys.push(n.account.id || n.account.codigo);
        }
        visit(n.children);
      }
    };
    for (const g of MAIN_GROUPS) visit(trees[g]);
    return keys;
  }, [trees]);

  const toggleCollapse = (key: string) => {
    setCollapsedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleExpandAll = () => setCollapsedKeys(new Set());
  const handleCollapseAll = () => setCollapsedKeys(new Set(allCollapsibleKeys));

  const handleToggleFavorite = async (acc: AccountItem) => {
    const id = acc.id || acc.codigo;
    if (!id) return;
    if (!navigator.onLine) {
      setActionError(t.forms.errOffline);
      return;
    }
    setActionError(null);
    setBusyAccountId(id);
    const nextFav = !acc.favorito;
    const res = await confirmedMutations.cuentasFavorite({
      id,
      favorito: nextFav,
      Favorito: nextFav,
    });
    setBusyAccountId(null);
    if (!res.ok) {
      setActionError(res.error || t.common.errorTitle);
    }
  };

  const handleReorderSibling = async (siblings: TreeNode[], index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= siblings.length) return;
    if (!navigator.onLine) {
      setActionError(t.forms.errOffline);
      return;
    }
    const current = siblings[index].account;
    const id = current.id || current.codigo;
    if (!id) return;

    const reordered = [...siblings];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIdx, 0, moved);

    const orderedIds = reordered.map((n) => n.account.id || n.account.codigo);
    const items = reordered.map((n, idx) => ({
      id: n.account.id || n.account.codigo,
      orden: idx + 1,
      Orden: idx + 1,
    }));

    setActionError(null);
    setBusyAccountId(id);
    const res = await confirmedMutations.cuentasReorder({
      id,
      orden: targetIdx + 1,
      Orden: targetIdx + 1,
      parentId: current.padreId || '',
      ID_Cuenta_Padre: current.padreId || '',
      ids: orderedIds,
      items,
    });
    setBusyAccountId(null);
    if (!res.ok) {
      setActionError(res.error || t.common.errorTitle);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const id = deleteTarget.id || deleteTarget.codigo;
    if (!id) return;
    if (!navigator.onLine) {
      setActionError(t.forms.errOffline);
      return;
    }
    setActionError(null);
    setDeleting(true);
    const res = await confirmedMutations.cuentasDelete({ id });
    setDeleting(false);
    if (!res.ok) {
      setActionError(res.error || t.common.errorTitle);
      setDeleteTarget(null);
      return;
    }
    setDeleteTarget(null);
  };

  const buildMobileRowMenuItems = (
    acc: AccountItem,
    siblings: TreeNode[],
    index: number,
    isGroup: boolean,
    mainType: AccountMainType,
    isBusy: boolean
  ): ContextMenuItem[] => {
    const items: ContextMenuItem[] = [];
    if (!isGroup) {
      items.push({
        id: 'mayor',
        label: t.cuentas.abrirMayor,
        icon: BookOpen,
        onClick: () => onOpenLedgerAccount(acc.codigo),
      });
    } else {
      items.push({
        id: 'add-child',
        label: t.cuentas.nuevaCuenta,
        icon: Plus,
        onClick: () =>
          setModalState({
            mode: 'create',
            initialIsGroup: false,
            initialTipo: mainType,
            initialParentId: acc.id || acc.codigo,
          }),
      });
    }
    items.push({
      id: 'fav',
      label: acc.favorito ? t.cuentas.quitarFavorito : t.cuentas.marcarFavorito,
      icon: Star,
      disabled: isBusy,
      onClick: () => void handleToggleFavorite(acc),
    });
    items.push({
      id: 'up',
      label: t.cuentas.subirOrden,
      icon: ArrowUp,
      disabled: isBusy || index === 0,
      onClick: () => void handleReorderSibling(siblings, index, -1),
    });
    items.push({
      id: 'down',
      label: t.cuentas.bajarOrden,
      icon: ArrowDown,
      disabled: isBusy || index === siblings.length - 1,
      onClick: () => void handleReorderSibling(siblings, index, 1),
    });
    items.push({
      id: 'edit',
      label: isGroup ? t.cuentas.editarSubgrupo : t.cuentas.editarCuenta,
      icon: Edit3,
      disabled: isBusy,
      onClick: () =>
        setModalState({
          mode: 'edit',
          accountId: acc.id || acc.codigo,
          initialIsGroup: isGroup,
          initialTipo: mainType,
          initialParentId: acc.padreId || '',
          account: acc,
        }),
    });
    items.push({
      id: 'delete',
      label: t.cuentas.eliminarCuenta,
      icon: Trash2,
      disabled: isBusy,
      destructive: true,
      dividerBefore: true,
      onClick: () => {
        setActionError(null);
        setDeleteTarget(acc);
      },
    });
    return items;
  };

  const renderTreeRows = (nodes: TreeNode[]): React.ReactNode => {
    return nodes.map((node, index) => {
      const acc = node.account;
      const key = acc.id || acc.codigo;
      const isGroup = isGroupingAccount(acc);
      const hasChildren = node.children.length > 0;
      const isCollapsed = !query.trim() && collapsedKeys.has(key);
      const isBusy = busyAccountId === key;
      const displayName = getAccountDisplayName(acc, lang);
      const mainType = resolveMainGroup(acc);
      const groupStyle = GROUP_STYLES[mainType];
      const curUpper = (acc.moneda || '').toUpperCase();

      return (
        <React.Fragment key={key}>
          <tr
            onDoubleClick={() => {
              if (!isGroup) onOpenLedgerAccount(acc.codigo);
            }}
            className={`group transition-colors ${
              isGroup
                ? 'bg-[#F7FAF8] hover:bg-[#EDF5F1]'
                : 'bg-white hover:bg-[#E5F5ED]/45'
            } ${acc.activa === false ? 'opacity-55' : ''}`}
          >
            {/* Código + Tree hierarchy + Nombre */}
            <td className="py-2 px-3">
              <div
                className="flex items-center gap-1.5 min-w-0"
                style={{ paddingLeft: `${node.depth * 18}px` }}
              >
                {hasChildren || isGroup ? (
                  <button
                    type="button"
                    onClick={() => toggleCollapse(key)}
                    aria-label={isCollapsed ? t.common.expandAll : t.common.collapseAll}
                    className="h-5 w-5 rounded flex items-center justify-center text-slate-400 hover:bg-slate-200/70 hover:text-slate-800 shrink-0 cursor-pointer"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                ) : (
                  <span className="inline-block w-5 shrink-0" />
                )}

                {isGroup && <Folder className={`h-3.5 w-3.5 shrink-0 ${groupStyle.folderColor}`} />}

                <span className="tabular-nums text-[11px] font-medium text-slate-500 shrink-0">
                  {acc.codigo}
                </span>

                <span
                  className={`truncate ${
                    isGroup ? 'font-semibold text-slate-900' : 'font-medium text-slate-800'
                  }`}
                >
                  {displayName}
                </span>
              </div>
            </td>

            {/* Moneda */}
            <td className="py-2 px-2.5 whitespace-nowrap w-16">
              {acc.moneda ? (
                <span
                  className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums ${
                    curUpper === 'USD'
                      ? 'bg-[#E5F5ED] text-[#006B52]'
                      : 'bg-[#EDF4FC] text-[#1B5EA8]'
                  }`}
                >
                  {acc.moneda}
                </span>
              ) : (
                <span className="text-[11px] text-slate-400">{t.common.noData}</span>
              )}
            </td>

            {/* Compact properties */}
            <td className="py-2 px-2.5 text-[11px] text-slate-500 whitespace-nowrap hidden md:table-cell">
              <div className="flex items-center gap-2">
                {isGroup && <span className="font-semibold text-slate-600">{t.cuentas.grupoTag}</span>}
                {acc.esDisponibilidad && (
                  <span className="font-semibold text-[#006B52]">{t.cuentas.disponibilidadTag}</span>
                )}
                {acc.sujetoIglesia && (
                  <span className="font-semibold text-[#B26E06]">{t.cuentas.iglesiaTag}</span>
                )}
                {acc.actualizarTc && (
                  <span className="font-semibold text-[#2476D2]">{t.cuentas.autoTcTag}</span>
                )}
                {acc.activa === false && (
                  <span className="font-semibold text-[#DC4545]">{t.cuentas.inactiva}</span>
                )}
              </div>
            </td>

            {/* Actions */}
            <td className="py-2 px-2.5 whitespace-nowrap text-right">
              <div className="inline-flex items-center justify-end gap-0.5">
                {!isGroup && (
                  <button
                    type="button"
                    onClick={() => onOpenLedgerAccount(acc.codigo)}
                    title={t.cuentas.abrirMayor}
                    aria-label={t.cuentas.abrirMayor}
                    className="h-7 w-7 rounded-md inline-flex items-center justify-center text-slate-400 hover:bg-[#E5F5ED] hover:text-[#006B52] cursor-pointer"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                  </button>
                )}

                {isGroup && (
                  <button
                    type="button"
                    onClick={() =>
                      setModalState({
                        mode: 'create',
                        initialIsGroup: false,
                        initialTipo: mainType,
                        initialParentId: acc.id || acc.codigo,
                      })
                    }
                    title={t.cuentas.nuevaCuenta}
                    aria-label={t.cuentas.nuevaCuenta}
                    className="h-7 w-7 rounded-md inline-flex items-center justify-center text-slate-400 hover:bg-[#E5F5ED] hover:text-[#006B52] cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleToggleFavorite(acc)}
                  disabled={isBusy}
                  title={acc.favorito ? t.cuentas.quitarFavorito : t.cuentas.marcarFavorito}
                  aria-label={acc.favorito ? t.cuentas.quitarFavorito : t.cuentas.marcarFavorito}
                  className={`h-7 w-7 rounded-md inline-flex items-center justify-center cursor-pointer disabled:opacity-40 ${
                    acc.favorito
                      ? 'text-[#E89B19] hover:bg-amber-50'
                      : 'text-slate-300 hover:bg-slate-100 hover:text-[#E89B19]'
                  }`}
                >
                  <Star className={`h-3.5 w-3.5 ${acc.favorito ? 'fill-[#E89B19]' : ''}`} />
                </button>

                <button
                  type="button"
                  onClick={() => void handleReorderSibling(nodes, index, -1)}
                  disabled={isBusy || index === 0}
                  title={t.cuentas.subirOrden}
                  aria-label={t.cuentas.subirOrden}
                  className="h-7 w-6 rounded-md inline-flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer disabled:opacity-25 disabled:cursor-not-allowed"
                >
                  <ArrowUp className="h-3 w-3" />
                </button>

                <button
                  type="button"
                  onClick={() => void handleReorderSibling(nodes, index, 1)}
                  disabled={isBusy || index === nodes.length - 1}
                  title={t.cuentas.bajarOrden}
                  aria-label={t.cuentas.bajarOrden}
                  className="h-7 w-6 rounded-md inline-flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer disabled:opacity-25 disabled:cursor-not-allowed"
                >
                  <ArrowDown className="h-3 w-3" />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setModalState({
                      mode: 'edit',
                      accountId: acc.id || acc.codigo,
                      initialIsGroup: isGroup,
                      initialTipo: mainType,
                      initialParentId: acc.padreId || '',
                      account: acc,
                    })
                  }
                  disabled={isBusy}
                  title={isGroup ? t.cuentas.editarSubgrupo : t.cuentas.editarCuenta}
                  aria-label={isGroup ? t.cuentas.editarSubgrupo : t.cuentas.editarCuenta}
                  className="h-7 w-7 rounded-md inline-flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-800 cursor-pointer disabled:opacity-40"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActionError(null);
                    setDeleteTarget(acc);
                  }}
                  disabled={isBusy}
                  title={t.cuentas.eliminarCuenta}
                  aria-label={t.cuentas.eliminarCuenta}
                  className="h-7 w-7 rounded-md inline-flex items-center justify-center text-slate-400 hover:bg-red-50 hover:text-[#DC4545] cursor-pointer disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </td>
          </tr>

          {!isCollapsed && hasChildren && renderTreeRows(node.children)}
        </React.Fragment>
      );
    });
  };

  const renderMobileTreeRows = (nodes: TreeNode[]): React.ReactNode => {
    return nodes.map((node, index) => {
      const acc = node.account;
      const key = acc.id || acc.codigo;
      const isGroup = isGroupingAccount(acc);
      const hasChildren = node.children.length > 0;
      const isCollapsed = !query.trim() && collapsedKeys.has(key);
      const isBusy = busyAccountId === key;
      const displayName = getAccountDisplayName(acc, lang);
      const mainType = resolveMainGroup(acc);
      const groupStyle = GROUP_STYLES[mainType];
      const curUpper = (acc.moneda || '').toUpperCase();
      const indentPx = Math.min(node.depth * 12, 36);

      return (
        <React.Fragment key={`m-${key}`}>
          <div
            className={`flex items-center gap-1.5 pr-2 py-2.5 transition-colors ${
              isGroup ? 'bg-[#F7FAF8]' : 'bg-white active:bg-[#E5F5ED]/40'
            } ${acc.activa === false ? 'opacity-55' : ''}`}
            style={{ paddingLeft: `${12 + indentPx}px` }}
          >
            {hasChildren || isGroup ? (
              <button
                type="button"
                onClick={() => toggleCollapse(key)}
                aria-label={isCollapsed ? t.common.expandAll : t.common.collapseAll}
                className="h-7 w-7 rounded-lg flex items-center justify-center text-slate-400 active:bg-slate-200/70 shrink-0 cursor-pointer"
              >
                {isCollapsed ? (
                  <ChevronRight className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </button>
            ) : (
              <span className="w-2 shrink-0" />
            )}

            <button
              type="button"
              onClick={() => {
                if (isGroup || hasChildren) toggleCollapse(key);
                else onOpenLedgerAccount(acc.codigo);
              }}
              className="flex-1 min-w-0 text-left cursor-pointer"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                {isGroup && <Folder className={`h-3.5 w-3.5 shrink-0 ${groupStyle.folderColor}`} />}
                <span className="text-[11px] font-medium tabular-nums text-slate-400 shrink-0">
                  {acc.codigo}
                </span>
                <span
                  className={`text-[13px] truncate ${
                    isGroup ? 'font-semibold text-slate-900' : 'font-medium text-slate-800'
                  }`}
                >
                  {displayName}
                </span>
              </div>
              {(acc.moneda || acc.esDisponibilidad || acc.sujetoIglesia || acc.actualizarTc || acc.activa === false) && (
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px]">
                  {acc.moneda && (
                    <span
                      className={`font-semibold ${
                        curUpper === 'USD' ? 'text-[#006B52]' : 'text-[#1B5EA8]'
                      }`}
                    >
                      {acc.moneda}
                    </span>
                  )}
                  {acc.esDisponibilidad && (
                    <span className="text-[#006B52]">{t.cuentas.disponibilidadTag}</span>
                  )}
                  {acc.sujetoIglesia && (
                    <span className="text-[#B26E06]">{t.cuentas.iglesiaTag}</span>
                  )}
                  {acc.actualizarTc && (
                    <span className="text-[#2476D2]">{t.cuentas.autoTcTag}</span>
                  )}
                  {acc.activa === false && (
                    <span className="text-[#DC4545]">{t.cuentas.inactiva}</span>
                  )}
                </div>
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleToggleFavorite(acc)}
              disabled={isBusy}
              aria-label={acc.favorito ? t.cuentas.quitarFavorito : t.cuentas.marcarFavorito}
              className={`h-9 w-9 rounded-xl inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40 ${
                acc.favorito ? 'text-[#E89B19]' : 'text-slate-300'
              }`}
            >
              <Star className={`h-4 w-4 ${acc.favorito ? 'fill-[#E89B19]' : ''}`} />
            </button>

            <ContextMenuButton
              ariaLabel={t.gestiones.colAcciones}
              title={`${acc.codigo} · ${displayName}`}
              cancelLabel={t.cuentas.cancelar}
              triggerIcon={<MoreVertical className="h-4 w-4" />}
              items={buildMobileRowMenuItems(acc, nodes, index, isGroup, mainType, isBusy)}
            />
          </div>

          {!isCollapsed && hasChildren && renderMobileTreeRows(node.children)}
        </React.Fragment>
      );
    });
  };

  return (
    <div className="max-w-5xl space-y-4">
      {/* Header & Primary CRUD buttons */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div className="flex items-baseline gap-2.5">
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900">
            {t.cuentas.title}
          </h1>
          <span className="text-xs font-semibold tabular-nums text-slate-400">
            {totalVisibleCount}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:items-center gap-2">
          <button
            type="button"
            onClick={() =>
              setModalState({
                mode: 'create',
                initialIsGroup: true,
                initialTipo: 'ACTIVO',
                initialParentId: '',
              })
            }
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-3 py-2 min-h-[40px] sm:min-h-[36px] text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
          >
            <FolderPlus className="h-3.5 w-3.5 text-[#009B70] shrink-0" />
            <span className="truncate">{t.cuentas.nuevoSubgrupo}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              setModalState({
                mode: 'create',
                initialIsGroup: false,
                initialTipo: 'ACTIVO',
                initialParentId: '',
              })
            }
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#009B70] px-3.5 py-2 min-h-[40px] sm:min-h-[36px] text-xs font-semibold text-white hover:bg-[#006B52] transition-colors cursor-pointer shadow-[0_2px_6px_rgba(0,155,112,0.22)]"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{t.cuentas.nuevaCuenta}</span>
          </button>
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 flex-1">
          <div className="relative flex-1 sm:max-w-xs">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t.cuentas.buscar}
              className="w-full rounded-xl border border-slate-200/90 bg-white pl-9 pr-3 py-2 min-h-[42px] sm:min-h-[36px] text-[13px] sm:text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#009B70] focus:outline-none shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
            />
          </div>

          <SegmentedControl<'all' | 'fav'>
            value={onlyFavorites ? 'fav' : 'all'}
            onChange={(val) => setOnlyFavorites(val === 'fav')}
            fullWidth={isMobile}
            size="sm"
            options={[
              { value: 'all', label: t.cuentas.todas },
              { value: 'fav', label: t.cuentas.soloFavoritas },
            ]}
          />
        </div>

        <div className="flex items-center justify-end gap-2 text-xs">
          <button
            type="button"
            onClick={handleExpandAll}
            className="text-slate-600 hover:text-[#006B52] font-semibold cursor-pointer py-1"
          >
            {t.common.expandAll}
          </button>
          <span className="text-slate-300">·</span>
          <button
            type="button"
            onClick={handleCollapseAll}
            className="text-slate-600 hover:text-[#006B52] font-semibold cursor-pointer py-1"
          >
            {t.common.collapseAll}
          </button>
        </div>
      </div>

      {actionError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 flex items-start justify-between gap-2 text-xs text-red-800">
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label={t.pwa.close}
            className="text-[#DC4545] hover:text-red-800 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {accounts.length === 0 ? (
        <EmptyStateBox title={t.cuentas.emptyTitle} description={t.cuentas.emptyDesc} />
      ) : (
        <div className="space-y-3">
          {MAIN_GROUPS.map((group) => {
            const nodes = filteredTrees[group];
            const isGroupCollapsed = !query.trim() && collapsedKeys.has(group);
            if ((query.trim() || onlyFavorites) && nodes.length === 0) {
              return null;
            }
            const style = GROUP_STYLES[group];

            return (
              <section
                key={group}
                className="ck-surface overflow-hidden"
              >
                <div className={`px-3.5 py-2.5 ${style.headerBg} border-b border-slate-200/80 flex items-center justify-between gap-2`}>
                  <button
                    type="button"
                    onClick={() => toggleCollapse(group)}
                    className="flex items-center gap-2 text-left cursor-pointer min-h-[28px]"
                  >
                    {isGroupCollapsed ? (
                      <ChevronRight className={`h-4 w-4 ${style.titleColor}`} />
                    ) : (
                      <ChevronDown className={`h-4 w-4 ${style.titleColor}`} />
                    )}
                    <span className={`h-2 w-2 rounded-full ${style.dotColor}`} />
                    <span className={`text-xs font-bold tracking-wide uppercase ${style.titleColor}`}>
                      {t.cuentas.grupos[group]}
                    </span>
                  </button>

                  <ContextMenuButton
                    ariaLabel={t.cuentas.nuevaCuenta}
                    title={t.cuentas.grupos[group]}
                    cancelLabel={t.cuentas.cancelar}
                    triggerIcon={<Plus className="h-4 w-4" />}
                    triggerClassName={`inline-flex items-center justify-center h-8 w-8 rounded-lg ${style.titleColor} hover:bg-white/70 transition-colors cursor-pointer`}
                    items={[
                      {
                        id: 'new-account',
                        label: t.cuentas.nuevaCuenta,
                        icon: Plus,
                        onClick: () =>
                          setModalState({
                            mode: 'create',
                            initialIsGroup: false,
                            initialTipo: group,
                            initialParentId: '',
                          }),
                      },
                      {
                        id: 'new-subgroup',
                        label: t.cuentas.nuevoSubgrupo,
                        icon: FolderPlus,
                        onClick: () =>
                          setModalState({
                            mode: 'create',
                            initialIsGroup: true,
                            initialTipo: group,
                            initialParentId: '',
                          }),
                      },
                    ]}
                  />
                </div>

                {!isGroupCollapsed && (
                  <>
                    {/* Desktop Accounting Table */}
                    <StickyTableContainer className="hidden md:block" maxHeightClass="max-h-[58vh]">
                      <table className="w-full border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 bg-[#EFF4F2] text-[11px] font-semibold text-slate-600">
                            <th className="py-2 px-3 text-left">{t.cuentas.nombre}</th>
                            <th className="py-2 px-2.5 text-left w-16">{t.cuentas.moneda}</th>
                            <th className="py-2 px-2.5 text-left">{t.cuentas.estado}</th>
                            <th className="py-2 px-2.5 text-right w-40">{t.gestiones.colAcciones}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {nodes.length === 0 ? (
                            <tr>
                              <td colSpan={4} className="py-4 px-3 text-center text-[11px] text-slate-400">
                                {t.common.noData}
                              </td>
                            </tr>
                          ) : (
                            renderTreeRows(nodes)
                          )}
                        </tbody>
                      </table>
                    </StickyTableContainer>

                    {/* Mobile Native Hierarchical List */}
                    <div className="md:hidden divide-y divide-slate-100">
                      {nodes.length === 0 ? (
                        <div className="py-4 px-3 text-center text-xs text-slate-400">
                          {t.common.noData}
                        </div>
                      ) : (
                        renderMobileTreeRows(nodes)
                      )}
                    </div>
                  </>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Create / Edit Account Modal */}
      {modalState && (
        <AccountEditorModal
          state={modalState}
          accounts={accounts}
          onClose={() => setModalState(null)}
        />
      )}

      {/* Delete Confirmation Modal */}
      <AdaptiveModal
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        disableClose={deleting}
        title={t.cuentas.eliminarCuenta}
        subtitle={
          deleteTarget
            ? `${deleteTarget.codigo} — ${getAccountDisplayName(deleteTarget, lang)}`
            : undefined
        }
        maxWidthClass="sm:max-w-md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              disabled={deleting}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 min-h-[40px] text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              {t.cuentas.cancelar}
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmDelete()}
              disabled={deleting}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#DC4545] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-red-700 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{deleting ? t.asientoDetail.eliminando : t.cuentas.eliminar}</span>
            </button>
          </>
        }
      >
        <div className="flex items-start gap-2.5 text-xs text-slate-600 leading-relaxed">
          <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
          <p>{t.cuentas.confirmarEliminar}</p>
        </div>
      </AdaptiveModal>
    </div>
  );
};

interface AccountEditorModalProps {
  state: AccountModalState;
  accounts: AccountItem[];
  onClose: () => void;
}

const AccountEditorModal: React.FC<AccountEditorModalProps> = ({
  state,
  accounts,
  onClose,
}) => {
  const { t, lang } = useI18n();
  const isEdit = state.mode === 'edit';

  const initialAcc = state.account;

  const [codigo, setCodigo] = useState(initialAcc?.codigo || '');
  const [nombreEs, setNombreEs] = useState(initialAcc?.nombreEs || initialAcc?.nombre || '');
  const [nombreDe, setNombreDe] = useState(initialAcc?.nombreDe || '');
  const [tipo, setTipo] = useState<AccountMainType>(
    initialAcc ? resolveMainGroup(initialAcc) : state.initialTipo
  );
  const [padreId, setPadreId] = useState(initialAcc?.padreId || state.initialParentId || '');
  const [esGrupo, setEsGrupo] = useState(
    initialAcc ? isGroupingAccount(initialAcc) : state.initialIsGroup
  );
  const [moneda, setMoneda] = useState<CurrencyCode>(
    (initialAcc?.moneda || '').toUpperCase() === 'USD' ? 'USD' : 'Bs'
  );
  const [actualizarTc, setActualizarTc] = useState(Boolean(initialAcc?.actualizarTc));
  const [sujetoIglesia, setSujetoIglesia] = useState(Boolean(initialAcc?.sujetoIglesia));
  const [esDisponibilidad, setEsDisponibilidad] = useState(Boolean(initialAcc?.esDisponibilidad));
  const [permiteMovimientos, setPermiteMovimientos] = useState(
    initialAcc ? !isGroupingAccount(initialAcc) && initialAcc.permiteMovimientos !== false : !state.initialIsGroup
  );
  const [favorito, setFavorito] = useState(Boolean(initialAcc?.favorito));
  const [ordenText, setOrdenText] = useState(
    initialAcc?.orden !== undefined && initialAcc?.orden !== null ? String(initialAcc.orden) : '1'
  );
  const [activo, setActivo] = useState(initialAcc ? initialAcc.activa !== false : true);

  const [loadingDetail, setLoadingDetail] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Hydrate fresh server account details via cuentas.get when editing online
  useEffect(() => {
    if (!isEdit || !state.accountId || !navigator.onLine) return;
    let active = true;
    setLoadingDetail(true);
    fetchCuentaDetail(state.accountId)
      .then((res) => {
        if (!active) return;
        setLoadingDetail(false);
        if (res.ok && res.data) {
          const rawObj =
            typeof res.data === 'object' && res.data !== null && 'cuenta' in (res.data as Record<string, unknown>)
              ? (res.data as Record<string, unknown>).cuenta
              : res.data;
          const normalized = normalizeAccounts([rawObj])[0];
          if (normalized) {
            setCodigo(normalized.codigo || '');
            setNombreEs(normalized.nombreEs || normalized.nombre || '');
            setNombreDe(normalized.nombreDe || '');
            setTipo(resolveMainGroup(normalized));
            setPadreId(normalized.padreId || '');
            const grp = isGroupingAccount(normalized);
            setEsGrupo(grp);
            setMoneda((normalized.moneda || '').toUpperCase() === 'USD' ? 'USD' : 'Bs');
            setActualizarTc(Boolean(normalized.actualizarTc));
            setSujetoIglesia(Boolean(normalized.sujetoIglesia));
            setEsDisponibilidad(Boolean(normalized.esDisponibilidad));
            setPermiteMovimientos(!grp && normalized.permiteMovimientos !== false);
            setFavorito(Boolean(normalized.favorito));
            if (normalized.orden !== undefined && normalized.orden !== null) {
              setOrdenText(String(normalized.orden));
            }
            setActivo(normalized.activa !== false);
          }
        }
      })
      .catch(() => {
        if (active) setLoadingDetail(false);
      });
    return () => {
      active = false;
    };
  }, [isEdit, state.accountId]);

  // Enforce grouping accounts cannot allow movements
  useEffect(() => {
    if (esGrupo) {
      setPermiteMovimientos(false);
      setEsDisponibilidad(false);
      setSujetoIglesia(false);
    }
  }, [esGrupo]);

  // Escape closes modal when not saving
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saving, onClose]);

  const blockedParentKeys = useMemo(() => {
    if (!isEdit || !state.accountId) return new Set<string>();
    return collectDescendantKeys(state.accountId, accounts);
  }, [isEdit, state.accountId, accounts]);

  // Valid parent groups matching the selected Tipo (excluding self & descendants)
  const parentOptions = useMemo(() => {
    return sortAccounts(
      accounts.filter((acc) => {
        if (!isGroupingAccount(acc)) return false;
        if (resolveMainGroup(acc) !== tipo) return false;
        const key = acc.id || acc.codigo;
        if (blockedParentKeys.has(key) || blockedParentKeys.has(acc.codigo)) return false;
        return true;
      })
    );
  }, [accounts, tipo, blockedParentKeys]);

  // If Tipo changes and current padreId isn't in parentOptions, clear padreId
  useEffect(() => {
    if (!padreId) return;
    const stillValid = parentOptions.some((p) => p.id === padreId || p.codigo === padreId);
    if (!stillValid) {
      setPadreId('');
    }
  }, [parentOptions, padreId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!navigator.onLine) {
      setError(t.forms.errOffline);
      return;
    }

    const trimmedCodigo = codigo.trim();
    const trimmedEs = nombreEs.trim();
    if (!trimmedCodigo || !trimmedEs) {
      setError(t.cuentas.errCamposRequeridos);
      return;
    }

    const parsedOrden = Number.parseInt(ordenText, 10);
    const ordenValue = Number.isFinite(parsedOrden) && parsedOrden >= 0 ? parsedOrden : 0;

    const fields: AccountBackendFields = {
      Codigo: trimmedCodigo,
      Nombre_ES: trimmedEs,
      Nombre_DE: nombreDe.trim() || trimmedEs,
      Tipo: tipo,
      ID_Cuenta_Padre: padreId.trim(),
      Es_Grupo: esGrupo,
      Moneda_Original: moneda,
      Actualizar_TC: actualizarTc,
      Sujeto_Iglesia: esGrupo ? false : sujetoIglesia,
      Es_Disponibilidad: esGrupo ? false : esDisponibilidad,
      Permite_Movimientos: esGrupo ? false : permiteMovimientos,
      Favorito: favorito,
      Orden: ordenValue,
      Activo: activo,
    };

    setSaving(true);
    const res =
      isEdit && state.accountId
        ? await confirmedMutations.cuentasUpdate({
            id: state.accountId,
            changes: fields as unknown as Record<string, unknown>,
          })
        : await confirmedMutations.cuentasCreate(fields as unknown as Record<string, unknown>);
    setSaving(false);

    if (!res.ok) {
      setError(res.error || t.common.errorTitle);
      return;
    }

    onClose();
  };

  const title = isEdit
    ? esGrupo
      ? t.cuentas.editarSubgrupo
      : t.cuentas.editarCuenta
    : esGrupo
      ? t.cuentas.nuevoSubgrupo
      : t.cuentas.nuevaCuenta;

  return (
    <AdaptiveModal
      open
      onClose={onClose}
      disableClose={saving}
      title={title}
      subtitle={loadingDetail ? t.asientoDetail.cargandoServidor : undefined}
      maxWidthClass="sm:max-w-xl"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-xl border border-slate-200 bg-white px-4 py-2 min-h-[40px] text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-40"
          >
            {t.cuentas.cancelar}
          </button>
          <button
            type="submit"
            form="account-editor-form"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#009B70] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#006B52] transition-colors cursor-pointer disabled:opacity-50"
          >
            {saving && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
            <span>
              {saving ? t.forms.guardando : isEdit ? t.cuentas.guardar : t.cuentas.crear}
            </span>
          </button>
        </>
      }
    >
      <form id="account-editor-form" onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5 text-xs">
        {/* Code + Tipo */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="acc-codigo" className="block text-[11px] font-semibold text-slate-600 mb-1">
              {t.cuentas.codigo} *
            </label>
            <input
              id="acc-codigo"
              type="text"
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
              required
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 min-h-[40px] tabular-nums text-xs text-slate-900 focus:border-[#009B70] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="acc-tipo" className="block text-[11px] font-semibold text-slate-600 mb-1">
              {t.cuentas.tipo} *
            </label>
            <select
              id="acc-tipo"
              value={tipo}
              onChange={(e) => setTipo(e.target.value as AccountMainType)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 min-h-[40px] text-xs font-medium text-slate-900 focus:border-[#009B70] focus:outline-none"
            >
              {MAIN_GROUPS.map((g) => (
                <option key={g} value={g}>
                  {t.cuentas.grupos[g]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Nombre ES & DE */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="acc-nombre-es" className="block text-[11px] font-semibold text-slate-600 mb-1">
              {t.cuentas.nombreEs} *
            </label>
            <input
              id="acc-nombre-es"
              type="text"
              value={nombreEs}
              onChange={(e) => setNombreEs(e.target.value)}
              required
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 min-h-[40px] text-xs text-slate-900 focus:border-[#009B70] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="acc-nombre-de" className="block text-[11px] font-semibold text-slate-600 mb-1">
              {t.cuentas.nombreDe}
            </label>
            <input
              id="acc-nombre-de"
              type="text"
              value={nombreDe}
              onChange={(e) => setNombreDe(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 min-h-[40px] text-xs text-slate-900 focus:border-[#009B70] focus:outline-none"
            />
          </div>
        </div>

        {/* Grupo superior */}
        <div>
          <label htmlFor="acc-padre" className="block text-[11px] font-semibold text-slate-600 mb-1">
            {t.cuentas.grupoSuperior}
          </label>
          <select
            id="acc-padre"
            value={padreId}
            onChange={(e) => setPadreId(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 min-h-[40px] text-xs text-slate-900 focus:border-[#009B70] focus:outline-none"
          >
            <option value="">{t.cuentas.sinPadre}</option>
            {parentOptions.map((p) => (
              <option key={p.id || p.codigo} value={p.id || p.codigo}>
                {p.codigo} — {getAccountDisplayName(p, lang)}
              </option>
            ))}
          </select>
        </div>

        {/* Moneda original & Orden */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              {t.cuentas.monedaOriginal}
            </label>
            <SegmentedControl<CurrencyCode>
              value={moneda}
              onChange={setMoneda}
              fullWidth
              size="sm"
              options={[
                { value: 'Bs', label: 'Bs' },
                { value: 'USD', label: 'USD' },
              ]}
            />
          </div>

          <div>
            <label htmlFor="acc-orden" className="block text-[11px] font-semibold text-slate-600 mb-1">
              {t.cuentas.orden}
            </label>
            <input
              id="acc-orden"
              type="number"
              min={0}
              step={1}
              value={ordenText}
              onChange={(e) => setOrdenText(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 min-h-[40px] tabular-nums text-xs text-slate-900 focus:border-[#009B70] focus:outline-none"
            />
          </div>
        </div>

        {/* Flags / Checkboxes */}
        <div className="rounded-xl border border-slate-200 bg-[#F7FAF8] p-3 space-y-2.5">
          <label className="flex items-start gap-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={esGrupo}
              onChange={(e) => {
                const checked = e.target.checked;
                setEsGrupo(checked);
                if (!checked) setPermiteMovimientos(true);
              }}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#009B70] focus:ring-[#009B70]"
            />
            <div>
              <span className="font-semibold text-slate-900 block">{t.cuentas.esGrupo}</span>
              <span className="text-[11px] text-slate-500">{t.cuentas.esGrupoHint}</span>
            </div>
          </label>

          <div className="border-t border-slate-200/70 pt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label
              className={`flex items-center gap-2 select-none ${
                esGrupo ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
              }`}
            >
              <input
                type="checkbox"
                checked={esGrupo ? false : permiteMovimientos}
                disabled={esGrupo}
                onChange={(e) => setPermiteMovimientos(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#009B70] focus:ring-[#009B70]"
              />
              <span className="text-slate-700">{t.cuentas.permiteMovimientos}</span>
            </label>

            <label
              className={`flex items-center gap-2 select-none ${
                esGrupo ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
              }`}
            >
              <input
                type="checkbox"
                checked={esGrupo ? false : esDisponibilidad}
                disabled={esGrupo}
                onChange={(e) => setEsDisponibilidad(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#009B70] focus:ring-[#009B70]"
              />
              <span className="text-slate-700">{t.cuentas.esDisponibilidad}</span>
            </label>

            <label
              className={`flex items-center gap-2 select-none ${
                esGrupo ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
              }`}
            >
              <input
                type="checkbox"
                checked={esGrupo ? false : sujetoIglesia}
                disabled={esGrupo}
                onChange={(e) => setSujetoIglesia(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#009B70] focus:ring-[#009B70]"
              />
              <span className="text-slate-700">{t.cuentas.sujetoIglesia}</span>
            </label>

            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={actualizarTc}
                onChange={(e) => setActualizarTc(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#009B70] focus:ring-[#009B70]"
              />
              <span className="text-slate-700">{t.cuentas.actualizarTc}</span>
            </label>

            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={favorito}
                onChange={(e) => setFavorito(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#009B70] focus:ring-[#009B70]"
              />
              <span className="text-slate-700">{t.cuentas.favorito}</span>
            </label>

            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={activo}
                onChange={(e) => setActivo(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#009B70] focus:ring-[#009B70]"
              />
              <span className="text-slate-700">{t.cuentas.activoLabel}</span>
            </label>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 flex items-start gap-2 text-xs text-red-800">
            <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </form>
    </AdaptiveModal>
  );
};
