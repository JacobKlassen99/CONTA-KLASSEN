import type { jsPDF as JsPDFInstance } from 'jspdf';
import type { RowInput, Styles, UserOptions } from 'jspdf-autotable';
import { translations, type Language } from '../i18n/translations';
import type { PrintReportPreferences } from '../types/accounting';
import type {
  BuiltPrintDocument,
  PrintTableColumn,
  PrintTableRow,
  PrintTableRowKind,
} from './printDocumentBuilder';

interface FontScaleSpec {
  title: number;
  subtitle: number;
  meta: number;
  sectionTitle: number;
  summaryLabel: number;
  summaryValue: number;
  tableHead: number;
  tableBody: number;
  cellPadY: number;
  cellPadX: number;
}

const FONT_SCALES: Record<PrintReportPreferences['textSize'], FontScaleSpec> = {
  compact: {
    title: 12.5,
    subtitle: 8.5,
    meta: 7.5,
    sectionTitle: 9,
    summaryLabel: 6.8,
    summaryValue: 8.5,
    tableHead: 7.2,
    tableBody: 7.2,
    cellPadY: 1.5,
    cellPadX: 1.8,
  },
  normal: {
    title: 14,
    subtitle: 9.5,
    meta: 8,
    sectionTitle: 9.8,
    summaryLabel: 7.2,
    summaryValue: 9.2,
    tableHead: 8,
    tableBody: 8,
    cellPadY: 2.0,
    cellPadX: 2.2,
  },
  large: {
    title: 15.5,
    subtitle: 10.5,
    meta: 8.8,
    sectionTitle: 10.5,
    summaryLabel: 7.8,
    summaryValue: 10,
    tableHead: 9,
    tableBody: 9,
    cellPadY: 2.4,
    cellPadX: 2.5,
  },
};

/**
 * Standard Helvetica in jsPDF uses WinAnsiEncoding (Windows-1252).
 * Spanish and German accented characters (áéíóúñüäößÁÉÍÓÚÑÜÄÖ€·—–) are natively supported,
 * while non-WinAnsi Unicode symbols (−, ≤, ≥, →, ✓) are normalized cleanly.
 */
export function normalizePdfText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/\u2212/g, '-')
    .replace(/\u2264/g, '<=')
    .replace(/\u2265/g, '>=')
    .replace(/\u2192/g, '->')
    .replace(/\u2713|\u2714/g, 'OK')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u200B-\u200D\uFEFF]/g, '');
}

async function loadPdfLibs() {
  const [{ jsPDF }, autoTableMod] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const autoTable =
    (autoTableMod as unknown as { default?: typeof import('jspdf-autotable').default }).default ??
    (autoTableMod as unknown as typeof import('jspdf-autotable').default);
  return { jsPDF, autoTable };
}

function drawHeader(
  doc: JsPDFInstance,
  docModel: BuiltPrintDocument,
  prefs: PrintReportPreferences,
  scale: FontScaleSpec,
  marginX: number,
  marginTop: number,
  contentWidth: number
): number {
  let y = marginTop;

  if (prefs.showLogo) {
    // Discreet CONTA KLASSEN monochrome-safe vector monogram
    doc.setFillColor(15, 23, 42);
    doc.roundedRect(marginX, y, 6.2, 6.2, 1.1, 1.1, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(255, 255, 255);
    doc.text('JL', marginX + 3.1, y + 4.3, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(51, 65, 85);
    doc.text('CONTA KLASSEN', marginX + 8.2, y + 4.2);

    y += 8.8;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(scale.title);
  doc.setTextColor(15, 23, 42);
  doc.text(normalizePdfText(docModel.title), marginX, y + 2.5);
  y += scale.title * 0.48;

  if (docModel.subtitle) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(scale.subtitle);
    doc.setTextColor(71, 85, 105);
    const subLines = doc.splitTextToSize(normalizePdfText(docModel.subtitle), contentWidth) as string[];
    doc.text(subLines, marginX, y + 1.5);
    y += subLines.length * (scale.subtitle * 0.42) + 1.5;
  } else {
    y += 1.5;
  }

  // Metadata 2-column grid
  if (docModel.meta.length > 0) {
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.line(marginX, y, marginX + contentWidth, y);
    y += 3.2;

    const colWidth = (contentWidth - 6) / 2;
    for (let i = 0; i < docModel.meta.length; i += 2) {
      const left = docModel.meta[i];
      const right = docModel.meta[i + 1];

      doc.setFontSize(scale.meta);
      let rowHeight = 0;

      const drawPair = (item: { label: string; value: string }, x: number) => {
        const labelStr = normalizePdfText(`${item.label}: `);
        const valueStr = normalizePdfText(item.value);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        const labelW = doc.getTextWidth(labelStr);
        doc.text(labelStr, x, y);

        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        const availW = Math.max(20, colWidth - labelW);
        const lines = doc.splitTextToSize(valueStr, availW) as string[];
        doc.text(lines, x + labelW, y);
        rowHeight = Math.max(rowHeight, lines.length * (scale.meta * 0.44));
      };

      drawPair(left, marginX);
      if (right) {
        drawPair(right, marginX + colWidth + 6);
      }
      y += Math.max(3.8, rowHeight + 0.8);
    }

    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.line(marginX, y - 0.5, marginX + contentWidth, y - 0.5);
    y += 3.5;
  }

  return y;
}

function computeColumnWidths(
  cols: PrintTableColumn[],
  contentWidth: number
): Record<number, Partial<Styles>> {
  const columnStyles: Record<number, Partial<Styles>> = {};
  if (cols.length === 0) return columnStyles;

  const weightForCol = (col: PrintTableColumn): number => {
    if (col.key === 'fecha' || col.key === 'mes') return 1.15;
    if (col.key === 'tc' || col.key === 'estado') return 0.95;
    if (col.key === 'detalle' || col.key === 'cuenta' || col.key === 'periodo') return 2.4;
    if (col.key === 'glosa1' || col.key === 'glosa2' || col.key === 'concepto') return 2.1;
    if (col.numeric) return 1.28;
    return 1.4;
  };

  const weights = cols.map(weightForCol);
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;

  cols.forEach((col, idx) => {
    const w = (weights[idx] / totalWeight) * contentWidth;
    columnStyles[idx] = {
      halign: col.align,
      cellWidth: w,
    };
  });

  return columnStyles;
}

function rowStyleForKind(kind: PrintTableRowKind): {
  fillColor?: [number, number, number];
  textColor?: [number, number, number];
  fontStyle?: 'normal' | 'bold' | 'italic' | 'bolditalic';
} {
  switch (kind) {
    case 'section':
      return { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' };
    case 'subsection':
      return { fillColor: [248, 250, 252], textColor: [30, 41, 59], fontStyle: 'bold' };
    case 'group':
      return { fillColor: [250, 251, 252], textColor: [15, 23, 42], fontStyle: 'bold' };
    case 'opening':
      return { fillColor: [248, 250, 252], textColor: [15, 23, 42], fontStyle: 'bold' };
    case 'subtotal':
      return { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' };
    case 'total':
      return { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' };
    case 'grandTotal':
      return { fillColor: [226, 232, 240], textColor: [15, 23, 42], fontStyle: 'bold' };
    case 'muted':
      return { textColor: [100, 116, 139], fontStyle: 'normal' };
    default:
      return { textColor: [15, 23, 42], fontStyle: 'normal' };
  }
}

export async function buildReportPdfUint8Array(
  docModel: BuiltPrintDocument,
  prefs: PrintReportPreferences,
  lang: Language
): Promise<{ bytes: Uint8Array; filename: string }> {
  const t = translations[lang];
  const { jsPDF, autoTable } = await loadPdfLibs();

  const doc = new jsPDF({
    orientation: prefs.orientation,
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 11;
  const marginTop = 10;
  const marginBottom = 13;
  const contentWidth = pageWidth - marginX * 2;
  const scale = FONT_SCALES[prefs.textSize];

  let cursorY = drawHeader(doc, docModel, prefs, scale, marginX, marginTop, contentWidth);

  const ensureSpace = (needed: number) => {
    if (cursorY + needed > pageHeight - marginBottom) {
      doc.addPage();
      cursorY = marginTop;
    }
  };

  // Summary blocks (Mayor, Iglesia, Conciliacion)
  for (const block of docModel.summaryBlocks) {
    if (block.title) {
      ensureSpace(14);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(scale.sectionTitle);
      doc.setTextColor(30, 41, 59);
      doc.text(normalizePdfText(block.title), marginX, cursorY + 2);
      cursorY += 4.5;
    }

    const colsPerRow = Math.min(block.columns, Math.max(1, block.fields.length));
    const cellW = contentWidth / colsPerRow;
    const rowsOfFields: Array<typeof block.fields> = [];
    for (let i = 0; i < block.fields.length; i += colsPerRow) {
      rowsOfFields.push(block.fields.slice(i, i + colsPerRow));
    }

    for (const rowFields of rowsOfFields) {
      const boxHeight = rowFields.some((f) => Boolean(f.secondaryValue)) ? 12.5 : 10;
      ensureSpace(boxHeight + 2);

      rowFields.forEach((field, idx) => {
        const fx = marginX + idx * cellW;
        if (field.isAlert) {
          doc.setFillColor(254, 242, 242);
        } else if (field.isEmphasis) {
          doc.setFillColor(241, 245, 249);
        } else {
          doc.setFillColor(255, 255, 255);
        }
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.2);
        doc.rect(fx, cursorY, cellW, boxHeight, 'FD');

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(scale.summaryLabel);
        doc.setTextColor(71, 85, 105);
        const lblLines = doc.splitTextToSize(
          normalizePdfText(field.label),
          cellW - 3.2
        ) as string[];
        doc.text(lblLines[0] || '', fx + 1.6, cursorY + 3.4);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(scale.summaryValue);
        if (field.isNegative || field.isAlert) {
          doc.setTextColor(153, 27, 27);
        } else {
          doc.setTextColor(15, 23, 42);
        }
        doc.text(normalizePdfText(field.value), fx + 1.6, cursorY + 7.5);

        if (field.secondaryValue) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(scale.summaryLabel);
          doc.setTextColor(71, 85, 105);
          doc.text(normalizePdfText(field.secondaryValue), fx + 1.6, cursorY + 10.9);
        }
      });

      cursorY += boxHeight;
    }

    cursorY += 4;
  }

  // Table sections
  for (const section of docModel.sections) {
    if (section.title) {
      ensureSpace(14);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(scale.sectionTitle);
      doc.setTextColor(15, 23, 42);
      doc.text(normalizePdfText(section.title), marginX, cursorY + 2);
      cursorY += 4.2;
    }

    const allRows: PrintTableRow[] = [...section.rows, ...(section.footRows || [])];
    if (allRows.length === 0) {
      ensureSpace(8);
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(scale.tableBody);
      doc.setTextColor(100, 116, 139);
      doc.text(
        normalizePdfText(section.emptyMessage || t.print.sinRegistros),
        marginX,
        cursorY + 3
      );
      cursorY += 8;
      continue;
    }

    const headRow: RowInput = section.columns.map((c) => ({
      content: normalizePdfText(c.label),
      styles: { halign: c.align },
    }));

    const colCount = section.columns.length;
    const bodyInput: RowInput[] = allRows.map((row) => {
      const baseStyle = rowStyleForKind(row.kind);

      if (row.colSpanFullText !== undefined) {
        return [
          {
            content: normalizePdfText(row.colSpanFullText),
            colSpan: colCount,
            styles: {
              ...baseStyle,
              halign: 'left',
              fontSize: row.kind === 'section' ? scale.tableBody + 0.4 : scale.tableBody,
            },
          },
        ];
      }

      return row.cells.map((cell, cIdx) => {
        const col = section.columns[cIdx];
        const depthIndent = cell.depth ? cell.depth * 3.5 : 0;
        const padLeft = scale.cellPadX + (cIdx === 0 ? depthIndent : 0);

        let textColor = baseStyle.textColor;
        if (cell.isNegative) {
          textColor = [153, 27, 27];
        } else if (cell.isMuted && row.kind === 'normal') {
          textColor = [71, 85, 105];
        }

        return {
          content: normalizePdfText(cell.text),
          styles: {
            ...baseStyle,
            textColor,
            fontStyle: cell.isBold || baseStyle.fontStyle === 'bold' ? 'bold' : 'normal',
            halign: col?.align || 'left',
            cellPadding: {
              top: scale.cellPadY,
              right: scale.cellPadX,
              bottom: scale.cellPadY,
              left: padLeft,
            },
          },
        };
      });
    });

    const columnStyles = computeColumnWidths(section.columns, contentWidth);

    const tableOptions: UserOptions = {
      startY: cursorY,
      margin: { top: marginTop, right: marginX, bottom: marginBottom, left: marginX },
      theme: 'plain',
      showHead: 'everyPage',
      rowPageBreak: 'avoid',
      tableWidth: contentWidth,
      head: [headRow],
      body: bodyInput,
      styles: {
        font: 'helvetica',
        fontSize: scale.tableBody,
        textColor: [15, 23, 42],
        overflow: 'linebreak',
        valign: 'middle',
        cellPadding: {
          top: scale.cellPadY,
          right: scale.cellPadX,
          bottom: scale.cellPadY,
          left: scale.cellPadX,
        },
        lineColor: [226, 232, 240],
        lineWidth: { bottom: 0.15 },
      },
      headStyles: {
        fillColor: [248, 250, 252],
        textColor: [51, 65, 85],
        fontStyle: 'bold',
        fontSize: scale.tableHead,
        lineColor: [148, 163, 184],
        lineWidth: { top: 0.3, bottom: 0.4 },
      },
      columnStyles,
      didParseCell: (hookData) => {
        if (hookData.section !== 'body') return;
        const rowSpec = allRows[hookData.row.index];
        if (!rowSpec) return;
        if (rowSpec.kind === 'subtotal') {
          hookData.cell.styles.lineColor = [148, 163, 184];
          hookData.cell.styles.lineWidth = { top: 0.3, bottom: 0.3 };
        } else if (rowSpec.kind === 'total') {
          hookData.cell.styles.lineColor = [71, 85, 105];
          hookData.cell.styles.lineWidth = { top: 0.35, bottom: 0.45 };
        } else if (rowSpec.kind === 'grandTotal') {
          hookData.cell.styles.lineColor = [15, 23, 42];
          hookData.cell.styles.lineWidth = { top: 0.55, bottom: 0.7 };
        } else if (rowSpec.kind === 'section') {
          hookData.cell.styles.lineColor = [148, 163, 184];
          hookData.cell.styles.lineWidth = { top: 0.35, bottom: 0.25 };
        }
      },
    };

    autoTable(doc, tableOptions);
    const lastAuto = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable;
    cursorY = (lastAuto?.finalY ?? cursorY) + 4.5;
  }

  // Separated callouts (Diferencia de cuadre, Regularización histórica)
  for (const callout of docModel.callouts) {
    const boxH = callout.hint ? 12 : 9;
    ensureSpace(boxH + 3);

    doc.setFillColor(callout.isWarning ? 254 : 248, callout.isWarning ? 243 : 250, callout.isWarning ? 199 : 252);
    doc.setDrawColor(callout.isWarning ? 217 : 148, callout.isWarning ? 119 : 163, callout.isWarning ? 6 : 184);
    doc.setLineWidth(0.3);
    doc.rect(marginX, cursorY, contentWidth, boxH, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(scale.tableBody);
    doc.setTextColor(15, 23, 42);
    doc.text(normalizePdfText(callout.label), marginX + 2.5, cursorY + 4.8);

    if (callout.hint) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(scale.meta - 0.5);
      doc.setTextColor(71, 85, 105);
      doc.text(normalizePdfText(callout.hint), marginX + 2.5, cursorY + 9.2);
    }

    const valStr = callout.values.map((v) => normalizePdfText(v.text)).join('   |   ');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(scale.tableBody + 0.3);
    if (callout.values.some((v) => v.isNegative) || callout.isWarning) {
      doc.setTextColor(153, 27, 27);
    } else {
      doc.setTextColor(15, 23, 42);
    }
    doc.text(valStr, marginX + contentWidth - 2.5, cursorY + 5.2, { align: 'right' });

    cursorY += boxH + 3.5;
  }

  // Footnotes / observations
  for (const note of docModel.notes) {
    const lines = doc.splitTextToSize(normalizePdfText(note), contentWidth) as string[];
    ensureSpace(lines.length * 4 + 2);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(scale.meta);
    doc.setTextColor(71, 85, 105);
    doc.text(lines, marginX, cursorY + 2);
    cursorY += lines.length * 3.8 + 1.5;
  }

  // Page numbering ("Página X de Y" / "Seite X von Y") when > 1 page
  const totalPages = doc.getNumberOfPages();
  if (totalPages > 1) {
    for (let p = 1; p <= totalPages; p += 1) {
      doc.setPage(p);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      const label = normalizePdfText(
        t.print.paginaDe.replace('{page}', String(p)).replace('{total}', String(totalPages))
      );
      doc.text(label, pageWidth - marginX, pageHeight - 6.5, { align: 'right' });
    }
  }

  const arrBuf = doc.output('arraybuffer');
  return {
    bytes: new Uint8Array(arrBuf),
    filename: docModel.filename,
  };
}

export async function deliverPdfBytes(bytes: Uint8Array, filename: string): Promise<void> {
  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const blob = new Blob([safeCopy], { type: 'application/pdf' });

  // Use native Web Share on mobile touch devices only if supported for files,
  // falling back seamlessly to standard Blob download when share is cancelled/unsupported.
  const isTouchDevice =
    typeof navigator !== 'undefined' &&
    typeof window !== 'undefined' &&
    window.matchMedia('(pointer: coarse)').matches;

  if (
    isTouchDevice &&
    typeof File !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  ) {
    try {
      const file = new File([blob], filename, { type: 'application/pdf' });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: filename });
        return;
      }
    } catch (err) {
      // If user explicitly aborted share sheet, don't force duplicate download
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function generateAndDownloadReportPdf(
  docModel: BuiltPrintDocument,
  prefs: PrintReportPreferences,
  lang: Language
): Promise<void> {
  const { bytes, filename } = await buildReportPdfUint8Array(docModel, prefs, lang);
  await deliverPdfBytes(bytes, filename);
}
