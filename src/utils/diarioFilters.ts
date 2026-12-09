import type { JournalRow } from '../types/accounting';
import type { MovementOriginFilter } from './format';

export type DiarioFilterableColumn =
  | 'fecha'
  | 'detalle'
  | 'glosa1'
  | 'glosa2'
  | 'debeBs'
  | 'haberBs'
  | 'debeUsd'
  | 'haberUsd'
  | 'tc'
  | 'debeHoyBs'
  | 'haberHoyBs';

export type TextFilterOp =
  | 'contains'
  | 'equals'
  | 'not_contains'
  | 'empty'
  | 'not_empty';

export type NumericFilterOp =
  | 'eq'
  | 'gt'
  | 'lt'
  | 'between'
  | 'zero'
  | 'nonzero';

export interface DateColumnFilter {
  mode: 'exact' | 'range';
  exact?: string; // YYYY-MM-DD
  from?: string; // YYYY-MM-DD
  to?: string; // YYYY-MM-DD
}

export interface DetailColumnFilter {
  search?: string;
  selected: string[]; // Selected account display names (empty means no checkbox filter)
}

export interface TextColumnFilter {
  op: TextFilterOp;
  value: string;
}

export interface NumericColumnFilter {
  op: NumericFilterOp;
  value?: number | null;
  min?: number | null;
  max?: number | null;
}

export interface DiarioColumnFilters {
  fecha?: DateColumnFilter;
  detalle?: DetailColumnFilter;
  glosa1?: TextColumnFilter;
  glosa2?: TextColumnFilter;
  debeBs?: NumericColumnFilter;
  haberBs?: NumericColumnFilter;
  debeUsd?: NumericColumnFilter;
  haberUsd?: NumericColumnFilter;
  tc?: NumericColumnFilter;
  debeHoyBs?: NumericColumnFilter;
  haberHoyBs?: NumericColumnFilter;
}

export interface PersistedDiarioViewState {
  desde: string;
  hasta: string;
  cuenta: string;
  search: string;
  originFilter: MovementOriginFilter;
  columnFilters: DiarioColumnFilters;
}

export const EMPTY_COLUMN_FILTERS: DiarioColumnFilters = {};

const EPS = 0.005;
const TC_EPS = 0.00005;

export function isColumnFilterActive(
  col: DiarioFilterableColumn,
  filters: DiarioColumnFilters
): boolean {
  switch (col) {
    case 'fecha': {
      const f = filters.fecha;
      if (!f) return false;
      if (f.mode === 'exact') return Boolean(f.exact && f.exact.trim());
      return Boolean((f.from && f.from.trim()) || (f.to && f.to.trim()));
    }
    case 'detalle': {
      const f = filters.detalle;
      if (!f) return false;
      return Boolean((f.search && f.search.trim()) || (f.selected && f.selected.length > 0));
    }
    case 'glosa1':
    case 'glosa2': {
      const f = filters[col];
      if (!f) return false;
      if (f.op === 'empty' || f.op === 'not_empty') return true;
      return Boolean(f.value && f.value.trim());
    }
    default: {
      const f = filters[col];
      if (!f) return false;
      if (f.op === 'zero' || f.op === 'nonzero') return true;
      if (f.op === 'between') {
        return (
          (f.min !== null && f.min !== undefined && Number.isFinite(f.min)) ||
          (f.max !== null && f.max !== undefined && Number.isFinite(f.max))
        );
      }
      return f.value !== null && f.value !== undefined && Number.isFinite(f.value);
    }
  }
}

export function countActiveColumnFilters(filters: DiarioColumnFilters): number {
  const cols: DiarioFilterableColumn[] = [
    'fecha',
    'detalle',
    'glosa1',
    'glosa2',
    'debeBs',
    'haberBs',
    'debeUsd',
    'haberUsd',
    'tc',
    'debeHoyBs',
    'haberHoyBs',
  ];
  return cols.reduce((acc, col) => acc + (isColumnFilterActive(col, filters) ? 1 : 0), 0);
}

function normalizeText(v: string | undefined | null): string {
  return String(v ?? '')
    .trim()
    .toLowerCase();
}

function matchText(raw: string | undefined | null, filter: TextColumnFilter): boolean {
  const text = normalizeText(raw);
  const query = normalizeText(filter.value);
  switch (filter.op) {
    case 'empty':
      return text.length === 0;
    case 'not_empty':
      return text.length > 0;
    case 'contains':
      return query.length === 0 || text.includes(query);
    case 'not_contains':
      return query.length === 0 || !text.includes(query);
    case 'equals':
      return query.length === 0 || text === query;
    default:
      return true;
  }
}

function matchNumeric(
  raw: number | null | undefined,
  filter: NumericColumnFilter,
  isTc = false
): boolean {
  const val = raw !== null && raw !== undefined && Number.isFinite(raw) ? raw : 0;
  const eps = isTc ? TC_EPS : EPS;
  switch (filter.op) {
    case 'zero':
      return Math.abs(val) < eps;
    case 'nonzero':
      return Math.abs(val) >= eps;
    case 'eq': {
      if (filter.value === null || filter.value === undefined || !Number.isFinite(filter.value)) {
        return true;
      }
      return Math.abs(val - filter.value) < eps;
    }
    case 'gt': {
      if (filter.value === null || filter.value === undefined || !Number.isFinite(filter.value)) {
        return true;
      }
      return val > filter.value + (isTc ? 1e-6 : 1e-4);
    }
    case 'lt': {
      if (filter.value === null || filter.value === undefined || !Number.isFinite(filter.value)) {
        return true;
      }
      return val < filter.value - (isTc ? 1e-6 : 1e-4);
    }
    case 'between': {
      const hasMin = filter.min !== null && filter.min !== undefined && Number.isFinite(filter.min);
      const hasMax = filter.max !== null && filter.max !== undefined && Number.isFinite(filter.max);
      if (hasMin && val < (filter.min as number) - (isTc ? 1e-6 : 1e-4)) return false;
      if (hasMax && val > (filter.max as number) + (isTc ? 1e-6 : 1e-4)) return false;
      return true;
    }
    default:
      return true;
  }
}

export function applyDiarioColumnFilters(
  rows: JournalRow[],
  filters: DiarioColumnFilters,
  resolveDetailLabel: (row: JournalRow) => string
): JournalRow[] {
  if (countActiveColumnFilters(filters) === 0) return rows;

  const selectedDetailSet =
    filters.detalle && filters.detalle.selected.length > 0
      ? new Set(filters.detalle.selected.map((s) => normalizeText(s)))
      : null;
  const detailSearch = filters.detalle?.search ? normalizeText(filters.detalle.search) : '';

  return rows.filter((row) => {
    if (filters.fecha && isColumnFilterActive('fecha', filters)) {
      const rowDate = (row.fecha || '').slice(0, 10);
      if (filters.fecha.mode === 'exact') {
        if (filters.fecha.exact && rowDate !== filters.fecha.exact) return false;
      } else {
        if (filters.fecha.from && (!rowDate || rowDate < filters.fecha.from)) return false;
        if (filters.fecha.to && (!rowDate || rowDate > filters.fecha.to)) return false;
      }
    }

    if (filters.detalle && isColumnFilterActive('detalle', filters)) {
      const detailLabel = normalizeText(resolveDetailLabel(row));
      if (selectedDetailSet && !selectedDetailSet.has(detailLabel)) {
        return false;
      }
      if (detailSearch && !detailLabel.includes(detailSearch)) {
        return false;
      }
    }

    if (filters.glosa1 && isColumnFilterActive('glosa1', filters)) {
      if (!matchText(row.glosa1, filters.glosa1)) return false;
    }

    if (filters.glosa2 && isColumnFilterActive('glosa2', filters)) {
      if (!matchText(row.glosa2, filters.glosa2)) return false;
    }

    if (filters.debeBs && isColumnFilterActive('debeBs', filters)) {
      if (!matchNumeric(row.debeBs, filters.debeBs)) return false;
    }
    if (filters.haberBs && isColumnFilterActive('haberBs', filters)) {
      if (!matchNumeric(row.haberBs, filters.haberBs)) return false;
    }
    if (filters.debeUsd && isColumnFilterActive('debeUsd', filters)) {
      if (!matchNumeric(row.debeUsd, filters.debeUsd)) return false;
    }
    if (filters.haberUsd && isColumnFilterActive('haberUsd', filters)) {
      if (!matchNumeric(row.haberUsd, filters.haberUsd)) return false;
    }
    if (filters.tc && isColumnFilterActive('tc', filters)) {
      if (!matchNumeric(row.tc, filters.tc, true)) return false;
    }
    if (filters.debeHoyBs && isColumnFilterActive('debeHoyBs', filters)) {
      if (!matchNumeric(row.debeHoyBs, filters.debeHoyBs)) return false;
    }
    if (filters.haberHoyBs && isColumnFilterActive('haberHoyBs', filters)) {
      if (!matchNumeric(row.haberHoyBs, filters.haberHoyBs)) return false;
    }

    return true;
  });
}

export function clearSingleColumnFilter(
  filters: DiarioColumnFilters,
  col: DiarioFilterableColumn
): DiarioColumnFilters {
  const next = { ...filters };
  delete next[col];
  return next;
}
