import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Filter, Search, X } from 'lucide-react';
import { useViewport } from '../hooks/useViewport';
import { useI18n } from '../i18n/I18nContext';
import {
  isColumnFilterActive,
  type DateColumnFilter,
  type DetailColumnFilter,
  type DiarioColumnFilters,
  type DiarioFilterableColumn,
  type NumericColumnFilter,
  type NumericFilterOp,
  type TextColumnFilter,
  type TextFilterOp,
} from '../utils/diarioFilters';

interface JournalColumnFilterProps {
  column: DiarioFilterableColumn;
  columnLabel: string;
  filters: DiarioColumnFilters;
  detailOptions?: string[];
  onApply: (col: DiarioFilterableColumn, nextValue: unknown) => void;
  onClear: (col: DiarioFilterableColumn) => void;
  align?: 'left' | 'right';
}

function parseOptionalNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export const JournalColumnFilter: React.FC<JournalColumnFilterProps> = ({
  column,
  columnLabel,
  filters,
  detailOptions = [],
  onApply,
  onClear,
  align = 'left',
}) => {
  const { t } = useI18n();
  const { isMobile } = useViewport();
  const active = isColumnFilterActive(column, filters);

  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  // Local draft state synced whenever popover opens
  const [dateMode, setDateMode] = useState<'exact' | 'range'>('range');
  const [dateExact, setDateExact] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [detailSearch, setDetailSearch] = useState('');
  const [detailSelected, setDetailSelected] = useState<string[]>([]);

  const [textOp, setTextOp] = useState<TextFilterOp>('contains');
  const [textValue, setTextValue] = useState('');

  const [numOp, setNumOp] = useState<NumericFilterOp>('gt');
  const [numValue, setNumValue] = useState('');
  const [numMin, setNumMin] = useState('');
  const [numMax, setNumMax] = useState('');

  const isTcColumn = column === 'tc';
  const isTextColumn = column === 'glosa1' || column === 'glosa2';
  const isDateColumn = column === 'fecha';
  const isDetailColumn = column === 'detalle';

  const hydrateDraft = () => {
    if (isDateColumn) {
      const f = filters.fecha;
      setDateMode(f?.mode ?? 'range');
      setDateExact(f?.exact ?? '');
      setDateFrom(f?.from ?? '');
      setDateTo(f?.to ?? '');
      return;
    }
    if (isDetailColumn) {
      const f = filters.detalle;
      setDetailSearch(f?.search ?? '');
      setDetailSelected(f?.selected ? [...f.selected] : []);
      return;
    }
    if (isTextColumn) {
      const f = filters[column] as TextColumnFilter | undefined;
      setTextOp(f?.op ?? 'contains');
      setTextValue(f?.value ?? '');
      return;
    }
    const f = filters[column] as NumericColumnFilter | undefined;
    setNumOp(f?.op ?? (isTcColumn ? 'between' : 'nonzero'));
    setNumValue(f?.value !== null && f?.value !== undefined ? String(f.value) : '');
    setNumMin(f?.min !== null && f?.min !== undefined ? String(f.min) : '');
    setNumMax(f?.max !== null && f?.max !== undefined ? String(f.max) : '');
  };

  useLayoutEffect(() => {
    if (!open || isMobile || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const width = isDetailColumn ? 288 : 264;
    const estHeight = isDetailColumn ? 340 : 250;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < estHeight + 16 && rect.top > estHeight + 16;
    const preferredLeft = align === 'right' ? rect.right - width : rect.left;
    const left = Math.max(12, Math.min(preferredLeft, window.innerWidth - width - 12));
    const top = openUp ? Math.max(12, rect.top - estHeight - 6) : rect.bottom + 6;
    setCoords({ top, left });
  }, [open, isMobile, align, isDetailColumn]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        popoverRef.current &&
        !popoverRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onResize = () => {
      if (!isMobile) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('resize', onResize);
    };
  }, [open, isMobile]);

  const filteredDetailOptions = useMemo(() => {
    if (!isDetailColumn) return [];
    const q = detailSearch.trim().toLowerCase();
    if (!q) return detailOptions;
    return detailOptions.filter((opt) => opt.toLowerCase().includes(q));
  }, [isDetailColumn, detailOptions, detailSearch]);

  const handleToggleOpen = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!open) {
      hydrateDraft();
    }
    setOpen((v) => !v);
  };

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isDateColumn) {
      const next: DateColumnFilter =
        dateMode === 'exact'
          ? { mode: 'exact', exact: dateExact.trim() || undefined }
          : {
              mode: 'range',
              from: dateFrom.trim() || undefined,
              to: dateTo.trim() || undefined,
            };
      if (
        (next.mode === 'exact' && !next.exact) ||
        (next.mode === 'range' && !next.from && !next.to)
      ) {
        onClear(column);
      } else {
        onApply(column, next);
      }
      setOpen(false);
      return;
    }

    if (isDetailColumn) {
      const cleanedSearch = detailSearch.trim();
      const next: DetailColumnFilter = {
        search: cleanedSearch || undefined,
        selected: detailSelected,
      };
      if (!next.search && next.selected.length === 0) {
        onClear(column);
      } else {
        onApply(column, next);
      }
      setOpen(false);
      return;
    }

    if (isTextColumn) {
      const next: TextColumnFilter = {
        op: textOp,
        value: textOp === 'empty' || textOp === 'not_empty' ? '' : textValue,
      };
      if (next.op !== 'empty' && next.op !== 'not_empty' && !next.value.trim()) {
        onClear(column);
      } else {
        onApply(column, next);
      }
      setOpen(false);
      return;
    }

    const next: NumericColumnFilter = {
      op: numOp,
      value: numOp === 'eq' || numOp === 'gt' || numOp === 'lt' ? parseOptionalNumber(numValue) : null,
      min: numOp === 'between' ? parseOptionalNumber(numMin) : null,
      max: numOp === 'between' ? parseOptionalNumber(numMax) : null,
    };
    if (
      (next.op === 'eq' || next.op === 'gt' || next.op === 'lt') &&
      (next.value === null || next.value === undefined)
    ) {
      onClear(column);
    } else if (next.op === 'between' && next.min === null && next.max === null) {
      onClear(column);
    } else {
      onApply(column, next);
    }
    setOpen(false);
  };

  const handleClear = () => {
    onClear(column);
    setOpen(false);
  };

  const toggleDetailSelection = (name: string) => {
    setDetailSelected((prev) =>
      prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name]
    );
  };

  const numericOperators: Array<{ value: NumericFilterOp; label: string }> = isTcColumn
    ? [
        { value: 'eq', label: t.diario.colFilter.igualA },
        { value: 'gt', label: t.diario.colFilter.mayorQue },
        { value: 'lt', label: t.diario.colFilter.menorQue },
        { value: 'between', label: t.diario.colFilter.entre },
      ]
    : [
        { value: 'nonzero', label: t.diario.colFilter.distintoCero },
        { value: 'zero', label: t.diario.colFilter.igualCero },
        { value: 'eq', label: t.diario.colFilter.igualA },
        { value: 'gt', label: t.diario.colFilter.mayorQue },
        { value: 'lt', label: t.diario.colFilter.menorQue },
        { value: 'between', label: t.diario.colFilter.entre },
      ];

  const textOperators: Array<{ value: TextFilterOp; label: string }> = [
    { value: 'contains', label: t.diario.colFilter.contiene },
    { value: 'equals', label: t.diario.colFilter.coincideExacto },
    { value: 'not_contains', label: t.diario.colFilter.noContiene },
    { value: 'empty', label: t.diario.colFilter.vacio },
    { value: 'not_empty', label: t.diario.colFilter.conContenido },
  ];

  const formBody = (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
        <span className="text-xs font-bold text-slate-900 truncate">
          {columnLabel}
        </span>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label={t.pwa.close}
          className="inline-flex h-6 w-6 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Date Filter */}
      {isDateColumn && (
        <div className="space-y-2.5">
          <div className="inline-flex w-full rounded-lg bg-slate-100 p-0.5 border border-slate-200/70">
            <button
              type="button"
              onClick={() => setDateMode('range')}
              className={`flex-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-all cursor-pointer ${
                dateMode === 'range'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.diario.colFilter.rangoFechas}
            </button>
            <button
              type="button"
              onClick={() => setDateMode('exact')}
              className={`flex-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-all cursor-pointer ${
                dateMode === 'exact'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.diario.colFilter.fechaExacta}
            </button>
          </div>

          {dateMode === 'exact' ? (
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                {t.diario.colFilter.fechaExacta}
              </label>
              <input
                type="date"
                value={dateExact}
                onChange={(e) => setDateExact(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 min-h-[36px] text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
              />
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  {t.diario.desde}
                </label>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 min-h-[36px] text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  {t.diario.hasta}
                </label>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 min-h-[36px] text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Detail / Account Multi-select + Search Filter */}
      {isDetailColumn && (
        <div className="space-y-2">
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={detailSearch}
              onChange={(e) => setDetailSearch(e.target.value)}
              placeholder={t.diario.colFilter.buscarCuenta}
              className="w-full rounded-lg border border-slate-200 bg-white pl-8 pr-2.5 py-1.5 min-h-[36px] text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between text-[11px]">
            <button
              type="button"
              onClick={() => setDetailSelected([...filteredDetailOptions])}
              className="font-medium text-emerald-700 hover:text-emerald-800 cursor-pointer"
            >
              {t.diario.colFilter.seleccionarTodas}
            </button>
            <button
              type="button"
              onClick={() => setDetailSelected([])}
              className="font-medium text-slate-500 hover:text-slate-700 cursor-pointer"
            >
              {t.diario.colFilter.ningunaCuenta}
            </button>
          </div>

          <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-200/80 divide-y divide-slate-100 bg-slate-50/40">
            {filteredDetailOptions.length === 0 ? (
              <p className="px-3 py-4 text-center text-[11px] text-slate-400">
                {t.diario.colFilter.sinOpciones}
              </p>
            ) : (
              filteredDetailOptions.map((opt) => {
                const checked = detailSelected.includes(opt);
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => toggleDetailSelection(opt)}
                    className={`w-full px-2.5 py-2 text-left text-xs flex items-center gap-2 transition-colors cursor-pointer ${
                      checked ? 'bg-emerald-50/70 text-emerald-950 font-medium' : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    <span
                      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                        checked
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'bg-white border-slate-300'
                      }`}
                    >
                      {checked && <Check className="h-3 w-3" />}
                    </span>
                    <span className="truncate">{opt}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Text Filter (Glosa 1 / Glosa 2) */}
      {isTextColumn && (
        <div className="space-y-2.5">
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">
              {t.diario.colFilter.operador}
            </label>
            <select
              value={textOp}
              onChange={(e) => setTextOp(e.target.value as TextFilterOp)}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 min-h-[36px] text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
            >
              {textOperators.map((op) => (
                <option key={op.value} value={op.value}>
                  {op.label}
                </option>
              ))}
            </select>
          </div>
          {textOp !== 'empty' && textOp !== 'not_empty' && (
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                {t.diario.colFilter.valor}
              </label>
              <input
                type="text"
                value={textValue}
                onChange={(e) => setTextValue(e.target.value)}
                autoFocus={!isMobile}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 min-h-[36px] text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
              />
            </div>
          )}
        </div>
      )}

      {/* Numeric / Monetary / TC Filter */}
      {!isDateColumn && !isDetailColumn && !isTextColumn && (
        <div className="space-y-2.5">
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">
              {t.diario.colFilter.operador}
            </label>
            <select
              value={numOp}
              onChange={(e) => setNumOp(e.target.value as NumericFilterOp)}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 min-h-[36px] text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
            >
              {numericOperators.map((op) => (
                <option key={op.value} value={op.value}>
                  {op.label}
                </option>
              ))}
            </select>
          </div>

          {(numOp === 'eq' || numOp === 'gt' || numOp === 'lt') && (
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                {t.diario.colFilter.valor}
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={numValue}
                onChange={(e) => setNumValue(e.target.value)}
                placeholder="0.00"
                autoFocus={!isMobile}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 min-h-[36px] text-xs font-mono tabular-nums text-slate-800 focus:border-emerald-600 focus:outline-none"
              />
            </div>
          )}

          {numOp === 'between' && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  {t.diario.colFilter.valorMin}
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={numMin}
                  onChange={(e) => setNumMin(e.target.value)}
                  placeholder="0.00"
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 min-h-[36px] text-xs font-mono tabular-nums text-slate-800 focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  {t.diario.colFilter.valorMax}
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={numMax}
                  onChange={(e) => setNumMax(e.target.value)}
                  placeholder="0.00"
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 min-h-[36px] text-xs font-mono tabular-nums text-slate-800 focus:border-emerald-600 focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Footer Actions */}
      <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleClear}
          className="rounded-lg px-2.5 py-1.5 min-h-[34px] text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
        >
          {t.diario.colFilter.limpiar}
        </button>
        <button
          type="submit"
          className="rounded-lg bg-emerald-600 px-3.5 py-1.5 min-h-[34px] text-xs font-semibold text-white hover:bg-emerald-700 transition-colors cursor-pointer shadow-xs"
        >
          {t.diario.colFilter.aplicar}
        </button>
      </div>
    </form>
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggleOpen}
        aria-label={`${t.diario.colFilter.filtrarColumna}: ${columnLabel}`}
        aria-expanded={open}
        title={`${t.diario.colFilter.filtrarColumna}: ${columnLabel}`}
        className={`no-print inline-flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors cursor-pointer ${
          active
            ? 'bg-emerald-600 text-white shadow-xs'
            : open
              ? 'bg-slate-200 text-slate-800'
              : 'text-slate-400 hover:bg-slate-200/70 hover:text-slate-700'
        }`}
      >
        <Filter className="h-3 w-3" />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          isMobile ? (
            <div
              className="no-print fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-end justify-center"
              onClick={() => setOpen(false)}
            >
              <div
                ref={popoverRef}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-md rounded-t-[20px] bg-white border-t border-slate-200 shadow-2xl px-4 pt-2 pb-5 pb-safe"
              >
                <div className="flex justify-center mb-2">
                  <span className="h-1 w-9 rounded-full bg-slate-300" />
                </div>
                {formBody}
              </div>
            </div>
          ) : (
            <div
              ref={popoverRef}
              style={{ top: coords.top, left: coords.left, width: isDetailColumn ? 288 : 264 }}
              onClick={(e) => e.stopPropagation()}
              className="no-print fixed z-50 rounded-xl border border-slate-200/90 bg-white/98 backdrop-blur-xl shadow-[0_14px_38px_rgba(15,23,42,0.14)] p-3"
            >
              {formBody}
            </div>
          ),
          document.body
        )}
    </>
  );
};
