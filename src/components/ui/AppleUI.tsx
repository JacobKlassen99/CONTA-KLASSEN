import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreHorizontal, X } from 'lucide-react';
import { useViewport } from '../../hooks/useViewport';

/**
 * Apple-style colored rounded-square icon tile used in Settings and More menus.
 */
export type IconTileTone =
  | 'emerald'
  | 'blue'
  | 'indigo'
  | 'amber'
  | 'slate'
  | 'teal'
  | 'rose'
  | 'violet';

const TONE_CLASSES: Record<IconTileTone, string> = {
  emerald: 'bg-emerald-600 text-white',
  blue: 'bg-sky-600 text-white',
  indigo: 'bg-indigo-600 text-white',
  amber: 'bg-amber-500 text-white',
  slate: 'bg-slate-600 text-white',
  teal: 'bg-teal-600 text-white',
  rose: 'bg-rose-600 text-white',
  violet: 'bg-violet-600 text-white',
};

export const SettingsIconTile: React.FC<{
  icon: React.ComponentType<{ className?: string }>;
  tone?: IconTileTone;
  size?: 'sm' | 'md';
}> = ({ icon: Icon, tone = 'emerald', size = 'md' }) => (
  <span
    className={`inline-flex items-center justify-center shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] ${
      size === 'sm' ? 'h-6 w-6 rounded-[6px]' : 'h-7 w-7 rounded-[7px]'
    } ${TONE_CLASSES[tone]}`}
  >
    <Icon className={size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
  </span>
);

/**
 * Unified sticky-header scrollable container for accounting tables.
 * Keeping vertical and horizontal overflow on the exact same container guarantees
 * sticky <thead> stays locked vertically while staying pixel-aligned horizontally,
 * without ever colliding with the fixed top app bar or mobile bottom bar.
 */
export const StickyTableContainer: React.FC<{
  children: React.ReactNode;
  className?: string;
  maxHeightClass?: string;
}> = ({ children, className = '', maxHeightClass = 'max-h-[calc(100dvh-230px)]' }) => (
  <div
    className={`ck-table-scroll overflow-auto overscroll-contain ledger-scroll ${maxHeightClass} ${className}`}
  >
    {children}
  </div>
);

/**
 * Apple-style segmented control for compact binary / multi-option switches.
 */
export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  badge?: number;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  disabled = false,
  fullWidth = false,
  size = 'sm',
}: {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (next: T) => void;
  disabled?: boolean;
  fullWidth?: boolean;
  size?: 'xs' | 'sm';
}) {
  return (
    <div
      role="tablist"
      className={`inline-flex items-center rounded-[10px] bg-slate-100/90 p-0.5 border border-slate-200/70 ${
        fullWidth ? 'w-full' : ''
      }`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={disabled}
            onClick={() => onChange(opt.value)}
            className={`${fullWidth ? 'flex-1' : ''} inline-flex items-center justify-center gap-1.5 rounded-[8px] font-semibold transition-all duration-150 cursor-pointer whitespace-nowrap disabled:opacity-50 ${
              size === 'xs'
                ? 'px-2.5 py-1 text-[11px] min-h-[30px]'
                : 'px-3 py-1.5 text-xs min-h-[34px]'
            } ${
              active
                ? 'bg-white text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.08),0_0_0_0.5px_rgba(15,23,42,0.06)]'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span className="truncate">{opt.label}</span>
            {opt.badge !== undefined && opt.badge > 0 && (
              <span
                className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold tabular-nums ${
                  active ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-white'
                }`}
              >
                {opt.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Adaptive Modal: centered macOS window on desktop, iOS Bottom Sheet (or full-screen sheet) on mobile.
 */
export const AdaptiveModal: React.FC<{
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  maxWidthClass?: string;
  fullScreenMobile?: boolean;
  disableClose?: boolean;
  footer?: React.ReactNode;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
}> = ({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'sm:max-w-lg',
  fullScreenMobile = false,
  disableClose = false,
  footer,
  headerRight,
  children,
}) => {
  const { isMobile } = useViewport();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !disableClose) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, disableClose, onClose]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={`no-print fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[3px] flex ${
        isMobile
          ? fullScreenMobile
            ? 'items-stretch justify-center p-0'
            : 'items-end justify-center p-0'
          : 'items-center justify-center p-4'
      }`}
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !disableClose) onClose();
      }}
    >
      <div
        className={`w-full bg-white border border-slate-200/90 shadow-2xl flex flex-col overflow-hidden ${
          isMobile
            ? fullScreenMobile
              ? 'h-dvh rounded-none pt-safe pb-safe'
              : 'max-h-[90dvh] rounded-t-[20px] pb-safe'
            : `${maxWidthClass} max-h-[88vh] rounded-2xl`
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {isMobile && !fullScreenMobile && (
          <div className="flex justify-center pt-2 pb-1 shrink-0">
            <span className="h-1 w-9 rounded-full bg-slate-300/80" />
          </div>
        )}
        {(title || headerRight) && (
          <div className="px-4 sm:px-5 py-3 border-b border-slate-200/80 flex items-center justify-between gap-3 shrink-0 bg-white">
            <div className="min-w-0">
              {title && (
                <h3 className="text-sm sm:text-[15px] font-bold tracking-tight text-slate-900 truncate">
                  {title}
                </h3>
              )}
              {subtitle && <p className="text-[11px] text-slate-500 mt-0.5">{subtitle}</p>}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {headerRight}
              {!disableClose && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Cerrar"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-slate-100/80 text-slate-500 hover:bg-slate-200/80 hover:text-slate-800 transition-colors cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4">{children}</div>

        {footer && (
          <div className="px-4 sm:px-5 py-3 border-t border-slate-200/80 bg-slate-50/75 flex items-center justify-end gap-2 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};

/**
 * Contextual Action Menu: portaled macOS popover menu on desktop, iOS Bottom Sheet on mobile.
 * Because it renders via React Portal, it is NEVER clipped by overflow-auto tables.
 */
export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  onClick: () => void;
  disabled?: boolean;
  destructive?: boolean;
  dividerBefore?: boolean;
}

export const ContextMenuButton: React.FC<{
  items: ContextMenuItem[];
  ariaLabel: string;
  cancelLabel?: string;
  title?: string;
  triggerClassName?: string;
  triggerIcon?: React.ReactNode;
}> = ({
  items,
  ariaLabel,
  cancelLabel = 'Cancelar',
  title,
  triggerClassName,
  triggerIcon,
}) => {
  const { isMobile } = useViewport();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number; openUp: boolean }>({
    top: 0,
    left: 0,
    openUp: false,
  });

  useLayoutEffect(() => {
    if (!open || isMobile || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const menuWidth = 216;
    const estHeight = Math.max(48, items.length * 36 + 16);
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < estHeight + 16 && rect.top > estHeight + 16;
    const left = Math.max(12, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 12));
    const top = openUp ? Math.max(12, rect.top - estHeight - 6) : rect.bottom + 6;
    setCoords({ top, left, openUp });
  }, [open, isMobile, items.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onScrollOrResize = () => {
      if (!isMobile) setOpen(false);
    };

    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open, isMobile]);

  const visibleItems = items.filter(Boolean);
  if (visibleItems.length === 0) return null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={
          triggerClassName ||
          `inline-flex items-center justify-center h-8 w-8 rounded-lg border border-transparent text-slate-500 hover:text-slate-900 hover:bg-slate-100 hover:border-slate-200/80 transition-colors cursor-pointer ${
            open ? 'bg-slate-100 border-slate-200 text-slate-900' : ''
          }`
        }
      >
        {triggerIcon || <MoreHorizontal className="h-4 w-4" />}
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          isMobile ? (
            <div
              className="no-print fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-end justify-center p-2.5 pb-safe"
              onClick={() => setOpen(false)}
            >
              <div
                ref={menuRef}
                role="menu"
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-md space-y-2"
              >
                <div className="rounded-2xl bg-white/95 backdrop-blur-xl border border-slate-200/80 shadow-2xl overflow-hidden divide-y divide-slate-100">
                  {title && (
                    <div className="px-4 py-2.5 text-center text-xs font-semibold text-slate-500">
                      {title}
                    </div>
                  )}
                  {visibleItems.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        disabled={item.disabled}
                        onClick={() => {
                          setOpen(false);
                          item.onClick();
                        }}
                        className={`w-full min-h-[48px] px-4 py-3 flex items-center justify-center gap-2 text-sm font-medium transition-colors cursor-pointer disabled:opacity-45 ${
                          item.destructive
                            ? 'text-red-600 hover:bg-red-50/70'
                            : 'text-slate-900 hover:bg-slate-50'
                        }`}
                      >
                        {Icon && (
                          <Icon
                            className={`h-4 w-4 shrink-0 ${
                              item.destructive ? 'text-red-600' : 'text-slate-500'
                            }`}
                          />
                        )}
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="w-full min-h-[48px] rounded-2xl bg-white text-sm font-semibold text-slate-900 shadow-lg border border-slate-200/80 cursor-pointer"
                >
                  {cancelLabel}
                </button>
              </div>
            </div>
          ) : (
            <div
              ref={menuRef}
              role="menu"
              style={{ top: coords.top, left: coords.left }}
              onClick={(e) => e.stopPropagation()}
              className="no-print fixed z-50 w-54 rounded-xl border border-slate-200/90 bg-white/95 backdrop-blur-xl shadow-[0_12px_36px_rgba(15,23,42,0.14)] p-1"
            >
              {visibleItems.map((item) => {
                const Icon = item.icon;
                return (
                  <React.Fragment key={item.id}>
                    {item.dividerBefore && <div className="my-1 border-t border-slate-100" />}
                    <button
                      type="button"
                      role="menuitem"
                      disabled={item.disabled}
                      onClick={() => {
                        setOpen(false);
                        item.onClick();
                      }}
                      className={`w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-45 ${
                        item.destructive
                          ? 'text-red-600 hover:bg-red-50'
                          : 'text-slate-700 hover:bg-slate-100/90 hover:text-slate-900'
                      }`}
                    >
                      {Icon && (
                        <Icon
                          className={`h-3.5 w-3.5 shrink-0 ${
                            item.destructive ? 'text-red-600' : 'text-slate-400'
                          }`}
                        />
                      )}
                      <span className="truncate">{item.label}</span>
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          ),
          document.body
        )}
    </>
  );
};
