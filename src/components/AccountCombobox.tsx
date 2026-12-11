import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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

interface FloatingMenuCoords {
  left: number;
  width: number;
  maxHeight: number;
  openUp: boolean;
  top?: number;
  bottom?: number;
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
  const [menuCoords, setMenuCoords] = useState<FloatingMenuCoords | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const localInputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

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

  const closeMenu = useCallback(() => {
    setOpen(false);
    setQuery('');
  }, []);

  const updateMenuPosition = useCallback(() => {
    if (!containerRef.current || typeof window === 'undefined') return;
    const rect = containerRef.current.getBoundingClientRect();

    // If the anchor scrolled completely out of the visible viewport, close cleanly
    if (rect.width === 0 || rect.height === 0 || rect.bottom < 0 || rect.top > window.innerHeight) {
      closeMenu();
      return;
    }

    const vv = window.visualViewport;
    const vpTop = vv ? vv.offsetTop : 0;
    const vpLeft = vv ? vv.offsetLeft : 0;
    const vpWidth = vv ? vv.width : window.innerWidth;
    const vpHeight = vv ? vv.height : window.innerHeight;
    const vpBottom = vpTop + vpHeight;

    const margin = 8;
    const gap = 4;
    const isDesktop = vpWidth >= 768;
    const desiredMinWidth = compact ? (isDesktop ? 348 : 280) : isDesktop ? 316 : 260;
    const width = Math.min(vpWidth - margin * 2, Math.max(rect.width, desiredMinWidth));

    let left = rect.left;
    if (left + width > vpLeft + vpWidth - margin) {
      left = vpLeft + vpWidth - margin - width;
    }
    if (left < vpLeft + margin) {
      left = vpLeft + margin;
    }

    const spaceBelow = vpBottom - rect.bottom - margin - gap;
    const spaceAbove = rect.top - vpTop - margin - gap;
    const targetDesktopHeight = 348; // ~9-10 accounts visible simultaneously on desktop
    const targetMobileHeight = 276;
    const targetMax = isDesktop ? targetDesktopHeight : targetMobileHeight;

    const openUp = spaceBelow < Math.min(230, targetMax) && spaceAbove > spaceBelow;
    const availableSpace = openUp ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(140, Math.min(targetMax, Math.floor(availableSpace)));

    if (openUp) {
      const bottom = Math.max(margin, window.innerHeight - rect.top + gap);
      setMenuCoords({ left, width, maxHeight, openUp: true, bottom });
    } else {
      const top = Math.min(window.innerHeight - margin - 120, rect.bottom + gap);
      setMenuCoords({ left, width, maxHeight, openUp: false, top });
    }
  }, [closeMenu, compact]);

  useEffect(() => {
    setHighlightIndex(0);
  }, [query, open]);

  // Keep keyboard-highlighted account visible inside the floating scroll list
  useEffect(() => {
    if (!open) return;
    const el = optionRefs.current[highlightIndex];
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightIndex, open]);

  // Measure and reposition floating portal on open, scroll, resize, and mobile virtual keyboard changes
  useLayoutEffect(() => {
    if (!open || disabled) {
      setMenuCoords(null);
      return;
    }
    updateMenuPosition();

    let rafId = 0;
    const schedule = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(updateMenuPosition);
    };

    const handleScroll = (e: Event) => {
      // Ignore scrolling inside the dropdown list itself
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      schedule();
    };

    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', handleScroll, true);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', schedule);
    vv?.addEventListener('scroll', schedule);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', handleScroll, true);
      vv?.removeEventListener('resize', schedule);
      vv?.removeEventListener('scroll', schedule);
    };
  }, [open, disabled, updateMenuPosition]);

  // Close on outside click (checking both trigger container AND portaled menu)
  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      closeMenu();
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside, { passive: true });
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [open, closeMenu]);

  // Capture Escape before parent modals so pressing Escape closes only the combobox dropdown
  useEffect(() => {
    if (!open) return;
    const handleEscCapture = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        closeMenu();
      }
    };
    window.addEventListener('keydown', handleEscCapture, true);
    return () => window.removeEventListener('keydown', handleEscCapture, true);
  }, [open, closeMenu]);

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
    closeMenu();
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

  optionRefs.current.length = sortedAccounts.length;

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
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          value={open ? query : displayLabel}
          placeholder={selectedAccount && open ? displayLabel : placeholder || t.forms.buscarCuenta}
          onFocus={() => {
            if (!disabled) {
              setOpen(true);
              setQuery('');
            }
          }}
          onClick={() => {
            if (!disabled && !open) {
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
              if (!open) {
                setOpen(true);
              } else {
                setHighlightIndex((idx) => Math.max(0, idx - 1));
              }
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
                e.preventDefault();
                e.stopPropagation();
                closeMenu();
              }
            } else if (e.key === 'Tab') {
              closeMenu();
            }
          }}
          className={`w-full rounded-lg border bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#009B70] focus:ring-2 focus:ring-[#009B70]/15 focus:outline-none disabled:bg-slate-50 disabled:text-slate-400 ${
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
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (open) {
                closeMenu();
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

      {open &&
        !disabled &&
        menuCoords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            data-ck-account-combobox-menu="true"
            style={{
              position: 'fixed',
              left: `${menuCoords.left}px`,
              width: `${menuCoords.width}px`,
              maxHeight: `${menuCoords.maxHeight}px`,
              ...(menuCoords.openUp
                ? { bottom: `${menuCoords.bottom}px` }
                : { top: `${menuCoords.top}px` }),
            }}
            className="no-print z-[80] overflow-y-auto overscroll-contain ck-thin-scroll rounded-xl border border-slate-200/95 bg-white shadow-[0_14px_38px_rgba(15,23,42,0.16),0_2px_8px_rgba(15,23,42,0.06)] py-1"
          >
            {sortedAccounts.length === 0 ? (
              <p className="px-3 py-3 text-xs text-slate-500 text-center">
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
                      <div className="sticky top-0 z-[1] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#006B52] bg-[#F5F9F7] border-b border-slate-100">
                        {t.forms.favoritas}
                      </div>
                    )}
                    {showOtherHeader && (
                      <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400 bg-slate-50/90 border-y border-slate-100">
                        {prioritizeDisponibilidad ? t.forms.disponibilidad : t.forms.otrasCuentas}
                      </div>
                    )}
                    <button
                      ref={(el) => {
                        optionRefs.current[idx] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseDown={(e) => {
                        // Keep focus on the combobox input on desktop without firing before touch-scroll
                        e.preventDefault();
                      }}
                      onClick={() => selectAccount(acc)}
                      onMouseEnter={() => setHighlightIndex(idx)}
                      className={`w-full px-2.5 py-2 sm:py-1.5 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        isHighlighted
                          ? 'bg-[#E5F5ED] text-[#006B52]'
                          : isSelected
                            ? 'bg-slate-50 text-slate-900 font-semibold'
                            : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {acc.favorito && (
                          <Star className="h-3 w-3 text-[#E89B19] fill-[#E89B19] shrink-0" />
                        )}
                        {!hideCode && (
                          <span className="font-mono text-[11px] text-slate-500 shrink-0">
                            {acc.codigo}
                          </span>
                        )}
                        <span
                          className={`truncate font-medium ${
                            isHighlighted ? 'text-[#006B52]' : 'text-slate-900'
                          }`}
                        >
                          {getAccountDisplayName(acc, lang)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[10px] text-slate-400 shrink-0">
                        {acc.sujetoIglesia && (
                          <span className="text-[#006B52] font-semibold">10%</span>
                        )}
                        {acc.moneda && (
                          <span className="font-mono font-semibold text-slate-500">
                            {acc.moneda}
                          </span>
                        )}
                      </div>
                    </button>
                  </React.Fragment>
                );
              })
            )}
          </div>,
          document.body
        )}
    </div>
  );
};
