import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileSpreadsheet, FileText, Info, Loader2, MoreHorizontal, Printer, Share2, X } from 'lucide-react';
import { useViewport } from '../../hooks/useViewport';
import { useI18n } from '../../i18n/I18nContext';
import type { Language } from '../../i18n/translations';
import type { PrintReportSource } from '../../utils/printDocumentBuilder';
import { ExcelExportButton, type ExcelExportOption } from '../ExcelExportButton';
import { PrintPreviewModal } from '../PrintPreviewModal';
import { ReportPrintActions } from '../ReportPrintActions';
import {
  LiquidGlassIcon,
  SuccessConfirmationPanel,
  type LiquidGlassSize,
  type LiquidGlassTone,
} from './LiquidGlassIcon';

export {
  LiquidGlassIcon,
  SuccessConfirmationPanel,
  type LiquidGlassSize,
  type LiquidGlassTone,
};

/**
 * Crisp inline SVG country flags for ES / DE — renders identically across Windows,
 * macOS, iOS, and Android (never falls back to "ES"/"DE" text letters on Windows).
 */
export const LanguageFlag: React.FC<{
  lang: Language;
  size?: 'sm' | 'md';
}> = ({ lang, size = 'md' }) => {
  const dim = size === 'sm' ? 'w-[18px] h-[13px] rounded-[3px]' : 'w-[22px] h-[16px] rounded-[4px]';
  if (lang === 'es') {
    return (
      <svg
        viewBox="0 0 24 16"
        aria-hidden="true"
        className={`${dim} shrink-0 ring-1 ring-slate-900/12 shadow-[0_1px_1px_rgba(15,23,42,0.08)]`}
      >
        <rect width="24" height="16" fill="#AA151B" />
        <rect y="4" width="24" height="8" fill="#F1BF00" />
        <rect x="5" y="5.6" width="3.2" height="4.8" rx="0.8" fill="#AA151B" opacity="0.85" />
        <rect x="5.7" y="6.4" width="1.8" height="3.2" rx="0.4" fill="#F1BF00" opacity="0.9" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 24 16"
      aria-hidden="true"
      className={`${dim} shrink-0 ring-1 ring-slate-900/12 shadow-[0_1px_1px_rgba(15,23,42,0.08)]`}
    >
      <rect width="24" height="5.34" y="0" fill="#111827" />
      <rect width="24" height="5.34" y="5.33" fill="#DD0000" />
      <rect width="24" height="5.34" y="10.66" fill="#FFCE00" />
    </svg>
  );
};

/**
 * Compact clickable (i) info button that reveals full accounting notes on tap/click
 * via a portaled popover on desktop or bottom sheet on mobile.
 */
export const InfoIconButton: React.FC<{
  title: string;
  description: string;
  ariaLabel?: string;
  className?: string;
}> = ({ title, description, ariaLabel, className }) => {
  const { isMobile } = useViewport();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  useLayoutEffect(() => {
    if (!open || isMobile || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const popW = 296;
    const left = Math.max(12, Math.min(rect.left - 12, window.innerWidth - popW - 12));
    const spaceBelow = window.innerHeight - rect.bottom;
    const top = spaceBelow < 150 ? Math.max(12, rect.top - 120) : rect.bottom + 6;
    setCoords({ top, left });
  }, [open, isMobile]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        popRef.current &&
        !popRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onScroll = () => {
      if (!isMobile) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, isMobile]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label={ariaLabel || `${t.common.masInfo}: ${title}`}
        title={title}
        className={`no-print inline-flex h-[18px] w-[18px] items-center justify-center rounded-full text-slate-400 hover:text-[#006B52] hover:bg-[#E5F5ED] active:bg-[#E5F5ED] transition-colors cursor-pointer shrink-0 align-[-3px] ml-1 ${className ?? ''}`}
      >
        <Info className="h-3.5 w-3.5" />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          isMobile ? (
            <div
              className="no-print fixed inset-0 z-[60] bg-slate-900/38 backdrop-blur-[2px] flex items-end justify-center p-3 pb-safe"
              onClick={() => setOpen(false)}
            >
              <div
                ref={popRef}
                role="dialog"
                aria-modal="true"
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-md rounded-[22px] ck-glass-sheet border border-white/90 p-4 space-y-2.5 shadow-2xl"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#E5F5ED] text-[#006B52] shrink-0">
                      <Info className="h-4 w-4" />
                    </span>
                    <h4 className="text-[14px] font-semibold text-slate-900 leading-snug">{title}</h4>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    aria-label={t.common.cerrar}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-slate-100 text-slate-500 active:bg-slate-200 cursor-pointer shrink-0"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="text-[13.5px] text-slate-600 leading-relaxed">{description}</p>
              </div>
            </div>
          ) : (
            <div
              ref={popRef}
              role="dialog"
              style={{ top: coords.top, left: coords.left }}
              onClick={(e) => e.stopPropagation()}
              className="no-print fixed z-[60] w-[296px] rounded-2xl border border-slate-200/90 ck-glass-sheet p-3.5 shadow-[0_14px_34px_rgba(15,23,42,0.14)] space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900">{title}</span>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label={t.common.cerrar}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
              <p className="text-[11.5px] text-slate-600 leading-relaxed">{description}</p>
            </div>
          ),
          document.body
        )}
    </>
  );
};

/**
 * Apple-style iOS 27 Liquid Glass squircle icon tile used in Settings, More, and module cards.
 * Aligned to the exact CONTA KLASSEN semantic palette.
 */
export type IconTileTone =
  | 'emerald'
  | 'greenDark'
  | 'blue'
  | 'indigo'
  | 'amber'
  | 'orange'
  | 'slate'
  | 'teal'
  | 'rose'
  | 'red'
  | 'violet';

function mapIconTileTone(tone: IconTileTone): LiquidGlassTone {
  return tone === 'rose' ? 'red' : tone;
}

export const SettingsIconTile: React.FC<{
  icon: React.ComponentType<{ className?: string }>;
  tone?: IconTileTone;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}> = ({ icon, tone = 'emerald', size = 'md', className }) => (
  <LiquidGlassIcon
    icon={icon as React.ComponentType<{ className?: string }> as never}
    tone={mapIconTileTone(tone)}
    size={size}
    className={className}
  />
);

/**
 * Unified sticky-header scrollable container for accounting tables.
 * When `fillViewport` is enabled on desktop (>=768px), dynamically extends
 * to leave only a clean 8–12px bottom margin against the actual viewport.
 */
export interface StickyTableContainerProps {
  children: React.ReactNode;
  className?: string;
  maxHeightClass?: string;
  fillViewport?: boolean;
  /** Bottom clearance in px from viewport bottom (default 11px -> ~10px outside card border) */
  bottomGap?: number;
  minHeight?: number;
  /** For inline tables placed below other page sections (e.g. Trial Balance in Reportes) */
  belowContent?: boolean;
}

export const StickyTableContainer = React.forwardRef<HTMLDivElement, StickyTableContainerProps>(
  (
    {
      children,
      className = '',
      maxHeightClass = 'max-h-[calc(100dvh-230px)]',
      fillViewport = false,
      bottomGap = 11,
      minHeight = 240,
      belowContent = false,
    },
    forwardedRef
  ) => {
    const innerRef = useRef<HTMLDivElement | null>(null);
    const [dynamicMaxHeight, setDynamicMaxHeight] = useState<number | null>(null);

    const assignRef = (node: HTMLDivElement | null) => {
      innerRef.current = node;
      if (typeof forwardedRef === 'function') {
        forwardedRef(node);
      } else if (forwardedRef) {
        forwardedRef.current = node;
      }
    };

    useLayoutEffect(() => {
      if (!fillViewport || typeof window === 'undefined') {
        setDynamicMaxHeight(null);
        return;
      }

      let rafId = 0;

      const measure = () => {
        const el = innerRef.current;
        if (!el) return;
        if (window.innerWidth < 768) {
          setDynamicMaxHeight(null);
          return;
        }
        const rect = el.getBoundingClientRect();
        let nextHeight: number;
        if (belowContent && rect.top > window.innerHeight * 0.45) {
          // Reserve space for desktop header + section heading so scrolling to this table fills the screen
          nextHeight = Math.max(minHeight, Math.floor(window.innerHeight - 130 - bottomGap));
        } else {
          const effectiveTop = Math.max(0, rect.top);
          nextHeight = Math.max(minHeight, Math.floor(window.innerHeight - effectiveTop - bottomGap));
        }
        setDynamicMaxHeight((prev) => (prev === nextHeight ? prev : nextHeight));
      };

      const scheduleMeasure = () => {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(measure);
      };

      measure();
      window.addEventListener('resize', scheduleMeasure);

      const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleMeasure) : null;
      if (ro) {
        const mainScroller = document.querySelector<HTMLElement>('[data-ck-main-scroll]');
        if (mainScroller?.firstElementChild) {
          ro.observe(mainScroller.firstElementChild);
        }
        if (innerRef.current?.parentElement?.parentElement) {
          ro.observe(innerRef.current.parentElement.parentElement);
        }
      }

      return () => {
        if (rafId) cancelAnimationFrame(rafId);
        window.removeEventListener('resize', scheduleMeasure);
        ro?.disconnect();
      };
    }, [fillViewport, bottomGap, minHeight, belowContent]);

    const inlineStyle: React.CSSProperties | undefined =
      fillViewport && dynamicMaxHeight !== null
        ? { height: `${dynamicMaxHeight}px`, maxHeight: `${dynamicMaxHeight}px` }
        : undefined;

    return (
      <div
        ref={assignRef}
        style={inlineStyle}
        className={`ck-table-scroll overflow-auto overscroll-contain ledger-scroll ${
          fillViewport && dynamicMaxHeight !== null ? '' : maxHeightClass
        } ${className}`}
      >
        {children}
      </div>
    );
  }
);

StickyTableContainer.displayName = 'StickyTableContainer';

/**
 * Apple-style segmented control for compact binary / multi-option switches.
 */
export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  badge?: number;
}

export type SegmentedAccent = 'emerald' | 'violet' | 'blue' | 'orange';

const SEGMENTED_BADGE_ACTIVE: Record<SegmentedAccent, string> = {
  emerald: 'bg-[#009B70] text-white',
  violet: 'bg-[#6462A6] text-white',
  blue: 'bg-[#2476D2] text-white',
  orange: 'bg-[#E89B19] text-white',
};

const SEGMENTED_TEXT_ACTIVE: Record<SegmentedAccent, string> = {
  emerald: 'text-[#006B52]',
  violet: 'text-[#4E4C8A]',
  blue: 'text-[#1B5EA8]',
  orange: 'text-[#B26E06]',
};

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  disabled = false,
  fullWidth = false,
  size = 'sm',
  accent = 'emerald',
}: {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (next: T) => void;
  disabled?: boolean;
  fullWidth?: boolean;
  size?: 'xs' | 'sm';
  accent?: SegmentedAccent;
}) {
  return (
    <div
      role="tablist"
      className={`inline-flex items-center rounded-[12px] bg-[#E8EEEC] p-[3px] border border-slate-300/50 ${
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
            className={`${fullWidth ? 'flex-1' : ''} inline-flex items-center justify-center gap-1.5 rounded-[9px] font-semibold transition-all duration-150 cursor-pointer whitespace-nowrap disabled:opacity-50 ${
              size === 'xs'
                ? 'px-2.5 py-1 text-[11.5px] min-h-[32px]'
                : 'px-3 py-1.5 text-xs min-h-[36px]'
            } ${
              active
                ? `bg-white ${SEGMENTED_TEXT_ACTIVE[accent]} shadow-[0_1px_3px_rgba(15,23,42,0.10),0_0_0_0.5px_rgba(15,23,42,0.06)]`
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span className="truncate">{opt.label}</span>
            {opt.badge !== undefined && opt.badge > 0 && (
              <span
                className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold tabular-nums ${
                  active ? SEGMENTED_BADGE_ACTIVE[accent] : 'bg-[#E89B19] text-white'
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
 * Adaptive Modal: centered macOS window on desktop, iOS 27 Liquid Glass Bottom Sheet
 * (or full-screen sheet) on mobile with virtual-keyboard awareness so Save/Cancel stay visible.
 */
export const AdaptiveModal: React.FC<{
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  headerIcon?: React.ReactNode;
  headerTitleExtra?: React.ReactNode;
  maxWidthClass?: string;
  fullScreenMobile?: boolean;
  disableClose?: boolean;
  footer?: React.ReactNode;
  footerClassName?: string;
  bodyClassName?: string;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
}> = ({
  open,
  onClose,
  title,
  subtitle,
  headerIcon,
  headerTitleExtra,
  maxWidthClass = 'sm:max-w-lg',
  fullScreenMobile = false,
  disableClose = false,
  footer,
  footerClassName,
  bodyClassName,
  headerRight,
  children,
}) => {
  const { isMobile } = useViewport();
  const [vvHeight, setVvHeight] = useState<number | null>(null);

  // Lock background scrolling (both main scroll container and body) while modal is open
  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const mainScroller = document.querySelector<HTMLElement>('[data-ck-main-scroll]');
    const lockCount = Number(document.body.dataset.ckModalLocks || '0') + 1;
    document.body.dataset.ckModalLocks = String(lockCount);
    if (mainScroller) mainScroller.style.overflowY = 'hidden';
    document.body.style.touchAction = 'none';

    return () => {
      const remaining = Math.max(0, Number(document.body.dataset.ckModalLocks || '1') - 1);
      document.body.dataset.ckModalLocks = String(remaining);
      if (remaining === 0) {
        if (mainScroller) mainScroller.style.removeProperty('overflow-y');
        document.body.style.removeProperty('touch-action');
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (document.querySelector('[data-ck-account-combobox-menu="true"]')) return;
      if (e.key === 'Escape' && !disableClose) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, disableClose, onClose]);

  useEffect(() => {
    if (!open || !isMobile || typeof window === 'undefined' || !window.visualViewport) {
      setVvHeight(null);
      return;
    }
    const vv = window.visualViewport;
    const update = () => {
      // Constrain cleanly whenever visual viewport shrinks (virtual keyboard active)
      if (window.innerHeight - vv.height > 80) {
        setVvHeight(Math.max(240, Math.floor(vv.height)));
      } else {
        setVvHeight(null);
      }
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [open, isMobile]);

  if (!open || typeof document === 'undefined') return null;

  const mobileSheetStyle: React.CSSProperties | undefined =
    isMobile && vvHeight
      ? {
          maxHeight: `${fullScreenMobile ? vvHeight : Math.floor(vvHeight * 0.96)}px`,
          height: fullScreenMobile ? `${vvHeight}px` : undefined,
        }
      : undefined;

  return createPortal(
    <div
      className={`no-print fixed inset-0 z-50 bg-slate-900/42 backdrop-blur-[3px] flex ${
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
        style={mobileSheetStyle}
        className={`w-full border border-slate-200/90 shadow-2xl flex flex-col overflow-hidden ${
          isMobile
            ? fullScreenMobile
              ? 'h-dvh bg-white rounded-none pt-safe pb-safe'
              : 'max-h-[92dvh] ck-glass-sheet rounded-t-[24px] pb-safe'
            : `${maxWidthClass} max-h-[88vh] bg-white rounded-2xl`
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {isMobile && !fullScreenMobile && (
          <div className="flex justify-center pt-2.5 pb-1 shrink-0">
            <span className="h-1 w-10 rounded-full bg-slate-300/90" />
          </div>
        )}
        {(title || headerRight || headerIcon) && (
          <div className="px-4 sm:px-5 py-3 border-b border-slate-200/80 flex items-center justify-between gap-3 shrink-0 bg-white/95">
            <div className="flex items-center gap-2.5 min-w-0">
              {headerIcon}
              <div className="min-w-0">
                {title && (
                  <div className="flex items-center gap-1 min-w-0">
                    <h3 className="text-[16px] sm:text-[15.5px] font-bold tracking-tight text-slate-900 truncate">
                      {title}
                    </h3>
                    {headerTitleExtra}
                  </div>
                )}
                {subtitle && <p className="text-[12px] text-slate-500 mt-0.5 leading-snug">{subtitle}</p>}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {headerRight}
              {!disableClose && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Cerrar"
                  className="inline-flex h-9 w-9 sm:h-8 sm:w-8 items-center justify-center rounded-full bg-slate-100 text-slate-500 hover:bg-slate-200 hover:text-slate-900 transition-colors cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        )}

        <div
          className={`flex-1 min-h-0 overflow-y-auto overscroll-y-contain ck-thin-scroll bg-white ${
            bodyClassName ?? 'px-4 sm:px-5 py-4'
          }`}
        >
          {children}
        </div>

        {footer && (
          <div
            className={
              footerClassName ??
              'px-4 sm:px-5 py-3 border-t border-slate-200/80 bg-[#F7FAF8] flex items-center justify-end gap-2 shrink-0'
            }
          >
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};

/**
 * Contextual Action Menu: portaled macOS popover menu on desktop,
 * iOS 27 Liquid Glass Bottom Action Sheet on mobile.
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
    const menuWidth = 220;
    const estHeight = Math.max(48, items.length * 38 + 16);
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
          `inline-flex items-center justify-center h-9 w-9 sm:h-8 sm:w-8 rounded-xl border border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100 hover:border-slate-200/80 transition-colors cursor-pointer ${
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
              className="no-print fixed inset-0 z-[65] bg-slate-900/42 backdrop-blur-[3px] flex items-end justify-center p-3 pb-safe"
              onClick={() => setOpen(false)}
            >
              <div
                ref={menuRef}
                role="menu"
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-md space-y-2.5"
              >
                <div className="rounded-[22px] ck-glass-sheet border border-white/90 overflow-hidden divide-y divide-slate-200/70">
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
                        className={`w-full min-h-[50px] px-4 py-3 flex items-center justify-center gap-2.5 text-[15px] font-medium transition-colors cursor-pointer disabled:opacity-45 ${
                          item.destructive
                            ? 'text-[#DC4545] hover:bg-red-50/70 active:bg-red-50'
                            : 'text-slate-900 hover:bg-slate-50 active:bg-slate-100'
                        }`}
                      >
                        {Icon && (
                          <Icon
                            className={`h-[18px] w-[18px] shrink-0 ${
                              item.destructive ? 'text-[#DC4545]' : 'text-[#009B70]'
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
                  className="w-full min-h-[50px] rounded-[20px] bg-white text-[15px] font-semibold text-slate-900 shadow-lg border border-slate-200/80 active:bg-slate-50 cursor-pointer"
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
              className="no-print fixed z-50 w-56 rounded-xl border border-slate-200/90 ck-glass-sheet shadow-[0_14px_38px_rgba(15,23,42,0.14)] p-1.5"
            >
              {visibleItems.map((item) => {
                const Icon = item.icon;
                return (
                  <React.Fragment key={item.id}>
                    {item.dividerBefore && <div className="my-1 border-t border-slate-200/80" />}
                    <button
                      type="button"
                      role="menuitem"
                      disabled={item.disabled}
                      onClick={() => {
                        setOpen(false);
                        item.onClick();
                      }}
                      className={`w-full rounded-lg px-2.5 py-2 text-left text-xs font-medium flex items-center gap-2.5 transition-colors cursor-pointer disabled:opacity-45 ${
                        item.destructive
                          ? 'text-[#DC4545] hover:bg-red-50'
                          : 'text-slate-700 hover:bg-[#E5F5ED]/70 hover:text-[#006B52]'
                      }`}
                    >
                      {Icon && (
                        <Icon
                          className={`h-3.5 w-3.5 shrink-0 ${
                            item.destructive ? 'text-[#DC4545]' : 'text-slate-400'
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

/**
 * Responsive Export Bar:
 * - Desktop (>=768px): Renders the familiar inline Excel, Print, and PDF buttons side-by-side.
 * - Mobile (<768px): Consolidates Excel, Print, and PDF into one clean "Exportar" button
 *   opening an iOS 27 Liquid Glass bottom action sheet — zero toolbar crowding!
 */
export const ResponsiveExportBar: React.FC<{
  onExportExcel?: () => Promise<void>;
  excelOptions?: ExcelExportOption[];
  buildPrintSource?: () => PrintReportSource | null;
  disabled?: boolean;
  onExcelError?: (message: string | null) => void;
  excelLabel?: string;
}> = ({
  onExportExcel,
  excelOptions,
  buildPrintSource,
  disabled = false,
  onExcelError,
}) => {
  const { t } = useI18n();
  const { isMobile } = useViewport();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [previewSource, setPreviewSource] = useState<PrintReportSource | null>(null);

  const runExcel = async (fn: () => Promise<void>) => {
    if (exportingExcel || disabled) return;
    setSheetOpen(false);
    setExportingExcel(true);
    if (onExcelError) onExcelError(null);
    try {
      await fn();
    } catch (err) {
      const msg = err instanceof Error && err.message ? err.message : t.excel.errorGenerar;
      if (onExcelError) onExcelError(msg);
    } finally {
      setExportingExcel(false);
    }
  };

  const openPrintPreview = () => {
    setSheetOpen(false);
    if (disabled || !buildPrintSource) return;
    const src = buildPrintSource();
    if (src) setPreviewSource(src);
  };

  if (!isMobile) {
    return (
      <div className="no-print inline-flex items-center gap-1.5 shrink-0">
        {onExportExcel && (
          <ExcelExportButton
            onExport={onExportExcel}
            options={excelOptions}
            disabled={disabled}
            onError={onExcelError}
          />
        )}
        {buildPrintSource && (
          <ReportPrintActions buildSource={buildPrintSource} disabled={disabled} />
        )}
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        disabled={disabled || exportingExcel}
        onClick={() => setSheetOpen(true)}
        className="no-print inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-3 min-h-[38px] text-xs font-semibold text-slate-700 hover:bg-slate-50 active:scale-[0.98] transition-all cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.04)] disabled:opacity-45 shrink-0 whitespace-nowrap"
      >
        {exportingExcel ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#009B70]" />
        ) : (
          <Share2 className="h-3.5 w-3.5 text-[#009B70]" />
        )}
        <span>{exportingExcel ? t.excel.exportando : t.common.exportar}</span>
      </button>

      {sheetOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="no-print fixed inset-0 z-50 bg-slate-900/42 backdrop-blur-[3px] flex items-end justify-center p-3 pb-safe"
            onClick={() => setSheetOpen(false)}
          >
            <div
              role="menu"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md space-y-2.5"
            >
              <div className="rounded-[22px] ck-glass-sheet border border-white/90 overflow-hidden divide-y divide-slate-200/70">
                <div className="px-4 py-2.5 text-center text-xs font-semibold text-slate-500">
                  {t.common.exportar}
                </div>

                {onExportExcel &&
                  (excelOptions && excelOptions.length > 0 ? (
                    excelOptions.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        role="menuitem"
                        onClick={() => void runExcel(opt.onSelect)}
                        className="w-full min-h-[50px] px-4 py-3 flex items-center justify-center gap-2.5 text-[15px] font-medium text-slate-900 hover:bg-[#E5F5ED]/60 active:bg-[#E5F5ED] transition-colors cursor-pointer"
                      >
                        <FileSpreadsheet className="h-[18px] w-[18px] text-[#009B70] shrink-0" />
                        <span>{opt.label}</span>
                      </button>
                    ))
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void runExcel(onExportExcel)}
                      className="w-full min-h-[50px] px-4 py-3 flex items-center justify-center gap-2.5 text-[15px] font-medium text-slate-900 hover:bg-[#E5F5ED]/60 active:bg-[#E5F5ED] transition-colors cursor-pointer"
                    >
                      <FileSpreadsheet className="h-[18px] w-[18px] text-[#009B70] shrink-0" />
                      <span>{t.excel.exportarExcel}</span>
                    </button>
                  ))}

                {buildPrintSource && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={openPrintPreview}
                      className="w-full min-h-[50px] px-4 py-3 flex items-center justify-center gap-2.5 text-[15px] font-medium text-slate-900 hover:bg-slate-50 active:bg-slate-100 transition-colors cursor-pointer"
                    >
                      <Printer className="h-[18px] w-[18px] text-[#2476D2] shrink-0" />
                      <span>{t.print.imprimir}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={openPrintPreview}
                      className="w-full min-h-[50px] px-4 py-3 flex items-center justify-center gap-2.5 text-[15px] font-medium text-slate-900 hover:bg-slate-50 active:bg-slate-100 transition-colors cursor-pointer"
                    >
                      <FileText className="h-[18px] w-[18px] text-[#DC4545] shrink-0" />
                      <span>{t.print.descargarPdf}</span>
                    </button>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                className="w-full min-h-[50px] rounded-[20px] bg-white text-[15px] font-semibold text-slate-900 shadow-lg border border-slate-200/80 active:bg-slate-50 cursor-pointer"
              >
                {t.print.cancelar}
              </button>
            </div>
          </div>,
          document.body
        )}

      {previewSource && (
        <PrintPreviewModal
          source={previewSource}
          onClose={() => setPreviewSource(null)}
        />
      )}
    </>
  );
};
