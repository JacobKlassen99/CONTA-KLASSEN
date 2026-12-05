import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, Star, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import type { AccountItem } from '../types/accounting';
import { getAccountDisplayName } from '../utils/format';

export interface AccountComboboxProps {
  id?: string;
  accounts: AccountItem[];
  value: string; // ID_Cuenta (account.id)
  onChange: (accountId: string, account: AccountItem | null) => void;
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
  prioritizeDisponibilidad?: boolean;
  hideCode?: boolean;
  onEnterMoveNext?: () => void;
  inputRef?: React.Ref<HTMLInputElement>;
}

export const AccountCombobox: React.FC<AccountComboboxProps> = ({
  id,
  accounts,
  value,
  onChange,
  placeholder,
  disabled = false,
  compact = false,
  prioritizeDisponibilidad = false,
  hideCode = false,
  onEnterMoveNext,
  inputRef,
}) => {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIndex, setHighlightIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const localInputRef = useRef<HTMLInputElement | null>(null);

  const selectedAccount = useMemo(() => {
    if (!value) return null;
    return accounts.find((a) => a.id === value || a.codigo === value) || null;
  }, [accounts, value]);

  const sortedAccounts = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = accounts.filter((a) => {
      if (!q) return true;
      const hay = `${a.codigo} ${a.nombreEs || a.nombre} ${a.nombreDe || ''}`.toLowerCase();
      return hay.includes(q);
    });

    return [...list].sort((a, b) => {
      const favA = a.favorito ? 1 : 0;
      const favB = b.favorito ? 1 : 0;
      if (favA !== favB) return favB - favA;

      if (prioritizeDisponibilidad) {
        const dA = a.esDisponibilidad ? 1 : 0;
        const dB = b.esDisponibilidad ? 1 : 0;
        if (dA !== dB) return dB - dA;
      }

      const ordDiff = (a.orden ?? 0) - (b.orden ?? 0);
      if (ordDiff !== 0) return ordDiff;
      return a.codigo.localeCompare(b.codigo, undefined, { numeric: true });
    });
  }, [accounts, query, prioritizeDisponibilidad]);

  useEffect(() => {
    setHighlightIndex(0);
  }, [query, open]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const assignRef = (el: HTMLInputElement | null) => {
    localInputRef.current = el;
    if (typeof inputRef === 'function') {
      inputRef(el);
    } else if (inputRef && typeof inputRef === 'object') {
      (inputRef as React.MutableRefObject<HTMLInputElement | null>).current = el;
    }
  };

  const selectAccount = (acc: AccountItem) => {
    onChange(acc.id, acc);
    setOpen(false);
    setQuery('');
    if (onEnterMoveNext) {
      window.setTimeout(() => onEnterMoveNext(), 0);
    }
  };

  const displayLabel = selectedAccount
    ? hideCode
      ? getAccountDisplayName(selectedAccount, lang)
      : `${selectedAccount.codigo} — ${getAccountDisplayName(selectedAccount, lang)}`
    : '';

  const favoritesCount = useMemo(
    () => sortedAccounts.filter((a) => a.favorito).length,
    [sortedAccounts]
  );

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="relative flex items-center">
        {!compact && (
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
        )}
        <input
          id={id}
          ref={assignRef}
          type="text"
          disabled={disabled}
          autoComplete="off"
          value={open ? query : displayLabel}
          placeholder={selectedAccount && open ? displayLabel : (placeholder || t.forms.buscarCuenta)}
          onFocus={() => {
            if (!disabled) {
              setOpen(true);
              setQuery('');
            }
          }}
          onChange={(e) => {
            if (!open) setOpen(true);
            setQuery(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              if (!open) {
                setOpen(true);
              } else {
                setHighlightIndex((idx) => Math.min(idx + 1, Math.max(0, sortedAccounts.length - 1)));
              }
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setHighlightIndex((idx) => Math.max(0, idx - 1));
            } else if (e.key === 'Enter') {
              if (open && sortedAccounts.length > 0) {
                e.preventDefault();
                const chosen = sortedAccounts[highlightIndex] || sortedAccounts[0];
                if (chosen) selectAccount(chosen);
              } else if (!open && onEnterMoveNext) {
                e.preventDefault();
                onEnterMoveNext();
              }
            } else if (e.key === 'Escape') {
              if (open) {
                e.stopPropagation();
                setOpen(false);
                setQuery('');
              }
            } else if (e.key === 'Tab') {
              setOpen(false);
              setQuery('');
            }
          }}
          className={`w-full rounded-lg border bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none disabled:bg-slate-50 disabled:text-slate-400 ${
            compact
              ? 'border-slate-200 pl-2 pr-6 py-1.5 min-h-[32px]'
              : 'border-slate-200 pl-8 pr-12 py-2 min-h-[38px]'
          }`}
        />

        <div className="absolute right-1.5 flex items-center gap-0.5">
          {selectedAccount && !disabled && !compact && (
            <button
              type="button"
              tabIndex={-1}
              onClick={() => {
                onChange('', null);
                setQuery('');
                localInputRef.current?.focus();
              }}
              aria-label={t.diario.limpiar}
              className="h-5 w-5 rounded flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              <X className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            onClick={() => {
              if (open) {
                setOpen(false);
                setQuery('');
              } else {
                setOpen(true);
                localInputRef.current?.focus();
              }
            }}
            aria-label={t.forms.buscarCuenta}
            className="h-5 w-5 rounded flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {open && !disabled && (
        <div className="absolute left-0 right-0 mt-1 max-h-60 min-w-[240px] overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg z-50 py-1">
          {sortedAccounts.length === 0 ? (
            <p className="px-3 py-2.5 text-xs text-slate-500 text-center">
              {t.forms.sinResultadosCuenta}
            </p>
          ) : (
            sortedAccounts.map((acc, idx) => {
              const isSelected = acc.id === value || acc.codigo === value;
              const isHighlighted = idx === highlightIndex;
              const showFavHeader = idx === 0 && favoritesCount > 0;
              const showOtherHeader = favoritesCount > 0 && idx === favoritesCount;

              return (
                <React.Fragment key={acc.id}>
                  {showFavHeader && (
                    <div className="px-2.5 py-1 text-[10px] font-semibold text-emerald-700 bg-slate-50/80 border-b border-slate-100">
                      {t.forms.favoritas}
                    </div>
                  )}
                  {showOtherHeader && (
                    <div className="px-2.5 py-1 text-[10px] font-semibold text-slate-400 bg-slate-50/80 border-y border-slate-100">
                      {prioritizeDisponibilidad ? t.forms.disponibilidad : t.forms.otrasCuentas}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectAccount(acc);
                    }}
                    onMouseEnter={() => setHighlightIndex(idx)}
                    className={`w-full px-2.5 py-1.5 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isHighlighted
                        ? 'bg-emerald-50 text-emerald-950'
                        : isSelected
                          ? 'bg-slate-50 text-slate-900 font-medium'
                          : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      {acc.favorito && (
                        <Star className="h-3 w-3 text-amber-500 fill-amber-400 shrink-0" />
                      )}
                      {!hideCode && (
                        <span className="font-mono text-[11px] text-slate-500 shrink-0">
                          {acc.codigo}
                        </span>
                      )}
                      <span className="truncate font-medium text-slate-900">
                        {getAccountDisplayName(acc, lang)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] text-slate-400 shrink-0">
                      {acc.sujetoIglesia && <span className="text-emerald-700 font-semibold">10%</span>}
                      {acc.moneda && <span className="font-mono font-semibold text-slate-500">{acc.moneda}</span>}
                    </div>
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
