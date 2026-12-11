import React, { useState } from 'react';
import { FileText, Printer } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import type { PrintReportSource } from '../utils/printDocumentBuilder';
import { PrintPreviewModal } from './PrintPreviewModal';

interface ReportPrintActionsProps {
  buildSource: () => PrintReportSource | null;
  disabled?: boolean;
  compactOnMobile?: boolean;
}

export const ReportPrintActions: React.FC<ReportPrintActionsProps> = ({
  buildSource,
  disabled = false,
  compactOnMobile = false,
}) => {
  const { t } = useI18n();
  const [previewSource, setPreviewSource] = useState<PrintReportSource | null>(null);

  const openPreview = () => {
    if (disabled) return;
    const src = buildSource();
    if (src) {
      setPreviewSource(src);
    }
  };

  return (
    <>
      <div className="no-print inline-flex items-center gap-1.5">
        <button
          type="button"
          onClick={openPreview}
          disabled={disabled}
          title={t.print.imprimir}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-2.5 sm:px-3 py-1.5 min-h-[36px] text-xs font-semibold text-slate-700 hover:bg-blue-50/60 hover:border-[#2476D2]/40 hover:text-[#1B5EA8] transition-colors cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.03)] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
        >
          <Printer className="h-3.5 w-3.5 text-[#2476D2] shrink-0" />
          <span className={compactOnMobile ? 'hidden sm:inline' : ''}>{t.print.imprimir}</span>
        </button>

        <button
          type="button"
          onClick={openPreview}
          disabled={disabled}
          title={t.print.descargarPdf}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-2.5 sm:px-3 py-1.5 min-h-[36px] text-xs font-semibold text-slate-700 hover:bg-red-50/60 hover:border-[#DC4545]/40 hover:text-[#B91C1C] transition-colors cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.03)] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
        >
          <FileText className="h-3.5 w-3.5 text-[#DC4545] shrink-0" />
          <span className={compactOnMobile ? 'hidden sm:inline' : ''}>PDF</span>
        </button>
      </div>

      {previewSource && (
        <PrintPreviewModal
          source={previewSource}
          onClose={() => setPreviewSource(null)}
        />
      )}
    </>
  );
};
