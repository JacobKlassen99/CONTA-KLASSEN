import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Columns3,
  Download,
  Loader2,
  Printer,
  RotateCcw,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import type {
  PrintCurrencyMode,
  PrintOrientation,
  PrintReportPreferences,
  PrintTextSize,
} from '../types/accounting';
import { generateAndDownloadReportPdf } from '../utils/pdfExport';
import {
  buildPrintableDocument,
  type BuiltPrintDocument,
  type PrintReportSource,
  type PrintTableRow,
} from '../utils/printDocumentBuilder';
import {
  getDefaultPrintPreferences,
  getPrintableColumnDefinitions,
  getReportPrintCapabilities,
  loadPrintPreferences,
  savePrintPreferences,
} from '../utils/printPreferences';

interface PrintPreviewModalProps {
  source: PrintReportSource;
  onClose: () => void;
}

const SHEET_TEXT_CLASSES: Record<PrintTextSize, { base: string; title: string; meta: string }> = {
  compact: {
    base: 'text-[10.5px] leading-[1.35]',
    title: 'text-[15px]',
    meta: 'text-[10px]',
  },
  normal: {
    base: 'text-[11.5px] leading-[1.4]',
    title: 'text-[17px]',
    meta: 'text-[11px]',
  },
  large: {
    base: 'text-[13px] leading-[1.45]',
    title: 'text-[19px]',
    meta: 'text-[12px]',
  },
};

const PrintableSheetContent: React.FC<{
  doc: BuiltPrintDocument;
  prefs: PrintReportPreferences;
}> = ({ doc, prefs }) => {
  const { t } = useI18n();
  const scale = SHEET_TEXT_CLASSES[prefs.textSize];

  const rowClassName = (row: PrintTableRow): string => {
    switch (row.kind) {
      case 'section':
        return 'bg-slate-100 border-t border-b border-slate-400 font-bold text-slate-950 uppercase tracking-wide';
      case 'subsection':
        return 'bg-slate-50 border-b border-slate-300 font-semibold text-slate-900';
      case 'group':
        return 'bg-slate-50/60 border-b border-slate-200 font-semibold text-slate-950';
      case 'opening':
        return 'bg-slate-50 border-b border-slate-300 font-semibold text-slate-900';
      case 'subtotal':
        return 'bg-slate-100/80 border-t border-b border-slate-400 font-semibold text-slate-950';
      case 'total':
        return 'bg-slate-100 border-t border-b-2 border-slate-600 font-bold text-slate-950';
      case 'grandTotal':
        return 'bg-slate-200/80 border-t-2 border-b-2 border-slate-900 font-bold text-slate-950';
      case 'muted':
        return 'border-b border-slate-200 text-slate-500';
      default:
        return 'border-b border-slate-200 text-slate-900';
    }
  };

  return (
    <div className={`ck-print-sheet bg-white text-slate-950 ${scale.base}`}>
      {/* Header */}
      <header className="pb-3 border-b border-slate-300 space-y-2">
        {prefs.showLogo && (
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-flex h-5 w-5 items-center justify-center rounded bg-slate-900 text-[9px] font-bold tracking-tight text-white"
            >
              JL
            </span>
            <span className="text-[11px] font-bold tracking-wider text-slate-700">
              {t.appName}
            </span>
          </div>
        )}

        <div>
          <h2 className={`${scale.title} font-bold tracking-tight text-slate-950`}>
            {doc.title}
          </h2>
          {doc.subtitle && (
            <p className="text-slate-600 font-medium mt-0.5">{doc.subtitle}</p>
          )}
        </div>

        {doc.meta.length > 0 && (
          <div
            className={`grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 pt-2 border-t border-slate-200 ${scale.meta}`}
          >
            {doc.meta.map((m, idx) => (
              <div key={`${m.label}-${idx}`} className="flex items-baseline gap-1.5 min-w-0">
                <span className="font-semibold text-slate-600 shrink-0">{m.label}:</span>
                <span className="text-slate-950 truncate">{m.value}</span>
              </div>
            ))}
          </div>
        )}
      </header>

      {/* Summary Blocks */}
      {doc.summaryBlocks.map((block) => (
        <section key={block.id} className="mt-3 ck-print-avoid-break">
          {block.title && (
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-700 mb-1.5">
              {block.title}
            </h3>
          )}
          <div
            className={`grid grid-cols-2 ${
              block.columns >= 6
                ? 'sm:grid-cols-6'
                : block.columns === 5
                  ? 'sm:grid-cols-5'
                  : block.columns === 4
                    ? 'sm:grid-cols-4'
                    : block.columns === 3
                      ? 'sm:grid-cols-3'
                      : 'sm:grid-cols-2'
            } border border-slate-300 divide-y sm:divide-y-0 sm:divide-x divide-slate-300`}
          >
            {block.fields.map((f, idx) => (
              <div
                key={`${f.label}-${idx}`}
                className={`px-2.5 py-2 ${
                  f.isAlert
                    ? 'bg-red-50/70'
                    : f.isEmphasis
                      ? 'bg-slate-100/70'
                      : 'bg-white'
                }`}
              >
                <span className="block text-[9.5px] font-medium text-slate-600 leading-tight">
                  {f.label}
                </span>
                <span
                  className={`block mt-1 font-mono tabular-nums font-bold ${
                    f.isNegative || f.isAlert ? 'text-red-800' : 'text-slate-950'
                  }`}
                >
                  {f.value}
                </span>
                {f.secondaryValue && (
                  <span className="block font-mono tabular-nums text-[9.5px] text-slate-600 mt-0.5">
                    {f.secondaryValue}
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}

      {/* Table Sections */}
      {doc.sections.map((section) => {
        const allBodyRows = [...section.rows, ...(section.footRows || [])];
        return (
          <section key={section.id} className="mt-3.5">
            {section.title && (
              <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-700 mb-1.5">
                {section.title}
              </h3>
            )}
            {allBodyRows.length === 0 ? (
              <p className="py-3 text-slate-500 italic border-y border-slate-200">
                {section.emptyMessage || t.print.sinRegistros}
              </p>
            ) : (
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-t border-b-2 border-slate-400 bg-slate-50 text-slate-700">
                    {section.columns.map((col) => (
                      <th
                        key={col.key}
                        className={`py-1.5 px-2 font-semibold whitespace-nowrap ${
                          col.align === 'right'
                            ? 'text-right'
                            : col.align === 'center'
                              ? 'text-center'
                              : 'text-left'
                        }`}
                      >
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {allBodyRows.map((row, rIdx) => {
                    if (row.colSpanFullText !== undefined) {
                      return (
                        <tr key={`r-${rIdx}`} className={rowClassName(row)}>
                          <td colSpan={section.columns.length} className="py-1.5 px-2">
                            {row.colSpanFullText}
                          </td>
                        </tr>
                      );
                    }
                    return (
                      <tr key={`r-${rIdx}`} className={rowClassName(row)}>
                        {row.cells.map((cell, cIdx) => {
                          const col = section.columns[cIdx];
                          const indentPx = cIdx === 0 && cell.depth ? cell.depth * 14 : 0;
                          return (
                            <td
                              key={`c-${cIdx}`}
                              style={indentPx > 0 ? { paddingLeft: `${8 + indentPx}px` } : undefined}
                              className={`py-1 px-2 align-top ${
                                col?.align === 'right'
                                  ? 'text-right font-mono tabular-nums whitespace-nowrap'
                                  : col?.align === 'center'
                                    ? 'text-center whitespace-nowrap'
                                    : 'text-left'
                              } ${cell.isBold ? 'font-bold' : ''} ${
                                cell.isNegative
                                  ? 'text-red-800'
                                  : cell.isMuted
                                    ? 'text-slate-600'
                                    : ''
                              }`}
                            >
                              {cell.text}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
        );
      })}

      {/* Separated Callouts (Diferencia de cuadre, Regularización histórica) */}
      {doc.callouts.map((c) => (
        <div
          key={c.id}
          className={`ck-print-avoid-break mt-3 border px-3 py-2 flex flex-wrap items-center justify-between gap-2 ${
            c.isWarning
              ? 'border-amber-500 bg-amber-50/70 text-amber-950'
              : 'border-slate-300 bg-slate-50 text-slate-900'
          }`}
        >
          <div>
            <span className="font-bold">{c.label}</span>
            {c.hint && <span className="block text-[9.5px] text-slate-600 mt-0.5">{c.hint}</span>}
          </div>
          <div className="flex items-center gap-4 font-mono tabular-nums font-bold">
            {c.values.map((v) => (
              <span key={v.currency} className={v.isNegative ? 'text-red-800' : 'text-slate-950'}>
                {v.text}
              </span>
            ))}
          </div>
        </div>
      ))}

      {/* Notes */}
      {doc.notes.length > 0 && (
        <div className={`mt-3 space-y-1 text-slate-600 ${scale.meta}`}>
          {doc.notes.map((n, idx) => (
            <p key={idx}>{n}</p>
          ))}
        </div>
      )}
    </div>
  );
};

export const PrintPreviewModal: React.FC<PrintPreviewModalProps> = ({ source, onClose }) => {
  const { t, lang } = useI18n();
  const reportId = source.reportId;
  const capabilities = useMemo(() => getReportPrintCapabilities(reportId), [reportId]);
  const allColumns = useMemo(
    () => getPrintableColumnDefinitions(reportId, lang),
    [reportId, lang]
  );

  const [prefs, setPrefs] = useState<PrintReportPreferences>(() =>
    getDefaultPrintPreferences(reportId)
  );
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [showColumnsPopover, setShowColumnsPopover] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const colMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    loadPrintPreferences(reportId, lang)
      .then((loaded) => {
        if (!active) return;
        setPrefs(loaded);
        setPrefsLoaded(true);
      })
      .catch(() => {
        if (active) setPrefsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [reportId, lang]);

  // Inject dynamic @page orientation while preview modal is open + mark body for print portal isolation
  useEffect(() => {
    document.body.classList.add('ck-print-active');
    const styleEl = document.createElement('style');
    styleEl.setAttribute('data-ck-print-page', 'true');
    styleEl.textContent = `@page { size: A4 ${prefs.orientation}; margin: 10mm; }`;
    document.head.appendChild(styleEl);

    return () => {
      document.body.classList.remove('ck-print-active');
      styleEl.remove();
    };
  }, [prefs.orientation]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onOutsideClick = (e: MouseEvent) => {
      if (colMenuRef.current && !colMenuRef.current.contains(e.target as Node)) {
        setShowColumnsPopover(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onOutsideClick);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onOutsideClick);
    };
  }, [onClose]);

  const updatePrefs = (updater: (prev: PrintReportPreferences) => PrintReportPreferences) => {
    setPrefs((prev) => {
      const next = updater(prev);
      void savePrintPreferences(reportId, next);
      return next;
    });
  };

  const toggleColumn = (key: string) => {
    updatePrefs((prev) => {
      const has = prev.columns.includes(key);
      if (has) {
        if (prev.columns.length <= 1) return prev;
        return { ...prev, columns: prev.columns.filter((k) => k !== key) };
      }
      const ordered = allColumns
        .map((c) => c.key)
        .filter((k) => prev.columns.includes(k) || k === key);
      return { ...prev, columns: ordered };
    });
  };

  const resetColumns = () => {
    const defaults = getDefaultPrintPreferences(reportId);
    updatePrefs((prev) => ({ ...prev, columns: defaults.columns }));
  };

  const builtDoc = useMemo(
    () => buildPrintableDocument(source, prefs, lang),
    [source, prefs, lang]
  );

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadPdf = async () => {
    if (downloadingPdf) return;
    setPdfError(null);
    setDownloadingPdf(true);
    try {
      await generateAndDownloadReportPdf(builtDoc, prefs, lang);
    } catch (err) {
      setPdfError(err instanceof Error && err.message ? err.message : t.print.errorPdf);
    } finally {
      setDownloadingPdf(false);
    }
  };

  const showFilterScopeToggle =
    capabilities.supportsScopeMode &&
    ((source.reportId === 'diario' && source.hasActiveFilter) ||
      (source.reportId === 'mayor' && source.hasActiveFilter));

  const paperMaxWidthClass =
    prefs.orientation === 'landscape' ? 'max-w-[1060px]' : 'max-w-[760px]';

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t.print.vistaPrevia}
        className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="flex h-full max-h-[94vh] w-full max-w-6xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
          {/* Modal Header */}
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 bg-white shrink-0">
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                {t.print.vistaPrevia} · {builtDoc.title}
              </h2>
              <p className="text-[11px] text-slate-500 truncate">{builtDoc.filename}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t.print.cancelar}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Controls Toolbar */}
          <div className="border-b border-slate-200 bg-slate-50/80 px-4 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 shrink-0">
            {/* Orientation */}
            {capabilities.supportsOrientation && (
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-500">
                  {t.print.orientacion}:
                </span>
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                  {(
                    [
                      { id: 'portrait', label: t.print.vertical },
                      { id: 'landscape', label: t.print.horizontal },
                    ] as Array<{ id: PrintOrientation; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updatePrefs((p) => ({ ...p, orientation: opt.id }))}
                      className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        prefs.orientation === opt.id
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Currency */}
            {capabilities.supportsCurrency && (
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-500">
                  {t.print.moneda}:
                </span>
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                  {(
                    [
                      { id: 'Bs', label: 'Bs' },
                      { id: 'USD', label: 'USD' },
                      { id: 'both', label: t.print.monedaAmbas },
                    ] as Array<{ id: PrintCurrencyMode; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updatePrefs((p) => ({ ...p, currency: opt.id }))}
                      className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        prefs.currency === opt.id
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Text size */}
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-500">
                {t.print.tamanoTexto}:
              </span>
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                {(
                  [
                    { id: 'compact', label: t.print.tamanoCompacto },
                    { id: 'normal', label: t.print.tamanoNormal },
                    { id: 'large', label: t.print.tamanoGrande },
                  ] as Array<{ id: PrintTextSize; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updatePrefs((p) => ({ ...p, textSize: opt.id }))}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      prefs.textSize === opt.id
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Scope toggle (Diario / Mayor when filtered) */}
            {showFilterScopeToggle && (
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-500">
                  {t.print.alcanceDatos}:
                </span>
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                  <button
                    type="button"
                    onClick={() => updatePrefs((p) => ({ ...p, scopeMode: 'filtered' }))}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      prefs.scopeMode === 'filtered'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {t.print.vistaFiltrada}
                  </button>
                  <button
                    type="button"
                    onClick={() => updatePrefs((p) => ({ ...p, scopeMode: 'all' }))}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      prefs.scopeMode === 'all'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {t.print.historialCompleto}
                  </button>
                </div>
              </div>
            )}

            {/* Hierarchy toggle (Balance / Resultados) */}
            {capabilities.supportsHierarchyMode && (
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-500">
                  {t.print.estructura}:
                </span>
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                  <button
                    type="button"
                    onClick={() => updatePrefs((p) => ({ ...p, hierarchyMode: 'expanded' }))}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      prefs.hierarchyMode === 'expanded'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {t.print.expandido}
                  </button>
                  <button
                    type="button"
                    onClick={() => updatePrefs((p) => ({ ...p, hierarchyMode: 'summarized' }))}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      prefs.hierarchyMode === 'summarized'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {t.print.resumido}
                  </button>
                </div>
              </div>
            )}

            {/* Conciliación mode */}
            {capabilities.supportsConciliacionMode && (
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-500">
                  {t.print.contenido}:
                </span>
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                  <button
                    type="button"
                    onClick={() => updatePrefs((p) => ({ ...p, conciliacionMode: 'summary' }))}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      prefs.conciliacionMode === 'summary'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {t.print.soloResumen}
                  </button>
                  <button
                    type="button"
                    onClick={() => updatePrefs((p) => ({ ...p, conciliacionMode: 'complete' }))}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      prefs.conciliacionMode === 'complete'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {t.print.informeCompleto}
                  </button>
                </div>
              </div>
            )}

            {/* Visible columns selector */}
            {capabilities.supportsColumns &&
              allColumns.length > 0 &&
              !(reportId === 'conciliacion' && prefs.conciliacionMode === 'summary') && (
                <div className="relative" ref={colMenuRef}>
                  <button
                    type="button"
                    onClick={() => setShowColumnsPopover((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                  >
                    <Columns3 className="h-3.5 w-3.5" />
                    <span>{t.print.columnasVisibles}</span>
                  </button>
                  {showColumnsPopover && (
                    <div className="absolute left-0 mt-1.5 w-56 rounded-xl border border-slate-200 bg-white p-3 shadow-lg z-40">
                      <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
                        <span className="text-[11px] font-semibold text-slate-600">
                          {t.print.columnasVisibles}
                        </span>
                        <button
                          type="button"
                          onClick={resetColumns}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 hover:text-emerald-800 cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>{t.print.restablecer}</span>
                        </button>
                      </div>
                      <div className="space-y-1 max-h-60 overflow-y-auto">
                        {allColumns.map((col) => {
                          const checked = prefs.columns.includes(col.key);
                          return (
                            <label
                              key={col.key}
                              className="flex items-center gap-2 rounded-md px-1.5 py-1 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer select-none"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleColumn(col.key)}
                                className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                              />
                              <span>{col.label}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

            {/* Logo & Emission Date toggles */}
            <div className="flex items-center gap-3 ml-auto">
              <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={prefs.showLogo}
                  onChange={(e) => updatePrefs((p) => ({ ...p, showLogo: e.target.checked }))}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>{t.print.mostrarLogo}</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={prefs.showEmissionDate}
                  onChange={(e) =>
                    updatePrefs((p) => ({ ...p, showEmissionDate: e.target.checked }))
                  }
                  className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>{t.print.mostrarFechaEmision}</span>
              </label>
            </div>
          </div>

          {pdfError && (
            <div className="mx-4 mt-3 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 shrink-0">
              <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
              <span>{pdfError}</span>
            </div>
          )}

          {/* Live Paper Preview Canvas */}
          <div className="flex-1 overflow-auto bg-slate-200/70 p-3 sm:p-6 ledger-scroll">
            <article
              className={`mx-auto ${paperMaxWidthClass} bg-white border border-slate-300 shadow-sm p-5 sm:p-8 transition-all ${
                prefsLoaded ? 'opacity-100' : 'opacity-60'
              }`}
            >
              <PrintableSheetContent doc={builtDoc} prefs={prefs} />
            </article>
          </div>

          {/* Modal Footer */}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-white px-4 py-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              {t.print.cancelar}
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>{t.print.imprimir}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleDownloadPdf()}
              disabled={downloadingPdf}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-4 py-2 text-xs font-semibold text-white transition-colors cursor-pointer disabled:cursor-wait whitespace-nowrap"
            >
              {downloadingPdf ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>{downloadingPdf ? t.print.generandoPdf : t.print.descargarPdf}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Dedicated portal sheet visible strictly in @media print */}
      {typeof document !== 'undefined' &&
        createPortal(
          <div className="hidden ck-print-portal">
            <PrintableSheetContent doc={builtDoc} prefs={prefs} />
          </div>,
          document.body
        )}
    </>
  );
};
