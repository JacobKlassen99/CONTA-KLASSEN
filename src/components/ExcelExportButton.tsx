import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, FileSpreadsheet, Loader2 } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

export interface ExcelExportOption {
  id: string;
  label: string;
  onSelect: () => Promise<void>;
}

interface ExcelExportButtonProps {
  onExport: () => Promise<void>;
  options?: ExcelExportOption[];
  disabled?: boolean;
  onError?: (message: string | null) => void;
  compactOnMobile?: boolean;
  className?: string;
}

export const ExcelExportButton: React.FC<ExcelExportButtonProps> = ({
  onExport,
  options,
  disabled = false,
  onError,
  compactOnMobile = false,
  className = '',
}) => {
  const { t } = useI18n();
  const [exporting, setExporting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const hasOptions = Boolean(options && options.length > 0);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [menuOpen]);

  const runAction = async (fn: () => Promise<void>) => {
    if (exporting || disabled) return;
    setMenuOpen(false);
    setExporting(true);
    if (onError) onError(null);
    try {
      await fn();
    } catch (err) {
      const msg = err instanceof Error && err.message ? err.message : t.excel.errorGenerar;
      if (onError) onError(msg);
    } finally {
      setExporting(false);
    }
  };

  const handleClick = () => {
    if (exporting || disabled) return;
    if (hasOptions) {
      setMenuOpen((v) => !v);
    } else {
      void runAction(onExport);
    }
  };

  return (
    <div className="no-print relative inline-block" ref={menuRef}>
      <button
        type="button"
        onClick={handleClick}
        disabled={disabled || exporting}
        title={t.excel.exportarExcel}
        aria-expanded={hasOptions ? menuOpen : undefined}
        aria-haspopup={hasOptions ? 'menu' : undefined}
        className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-3 py-1.5 min-h-[36px] text-xs font-semibold text-slate-700 hover:bg-[#E5F5ED]/60 hover:border-[#009B70]/45 hover:text-[#006B52] transition-colors cursor-pointer whitespace-nowrap shadow-[0_1px_2px_rgba(15,23,42,0.03)] disabled:opacity-45 disabled:cursor-not-allowed ${className}`}
      >
        {exporting ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#009B70] shrink-0" />
        ) : (
          <FileSpreadsheet className="h-3.5 w-3.5 text-[#009B70] shrink-0" />
        )}
        <span className={compactOnMobile ? 'hidden sm:inline' : ''}>
          {exporting ? t.excel.exportando : t.excel.exportarExcel}
        </span>
        {hasOptions && !exporting && (
          <ChevronDown className="h-3 w-3 text-slate-400 shrink-0" />
        )}
      </button>

      {hasOptions && menuOpen && !disabled && !exporting && (
        <div
          role="menu"
          className="absolute right-0 mt-1.5 w-58 rounded-xl border border-slate-200/90 ck-glass-sheet p-1.5 shadow-xl z-30"
        >
          {options!.map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="menuitem"
              onClick={() => void runAction(opt.onSelect)}
              className="w-full text-left rounded-lg px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-[#E5F5ED] hover:text-[#006B52] transition-colors cursor-pointer"
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
