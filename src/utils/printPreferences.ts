import { translations, type Language } from '../i18n/translations';
import { readPreferenceLocal, writePreferenceLocal } from '../local/store';
import type {
  PrintConciliacionMode,
  PrintCurrencyMode,
  PrintHierarchyMode,
  PrintOrientation,
  PrintReportPreferences,
  PrintScopeMode,
  PrintTextSize,
  PrintableReportId,
} from '../types/accounting';

export interface PrintColumnDefinition {
  key: string;
  label: string;
  align: 'left' | 'center' | 'right';
  numeric?: boolean;
  currencyTag?: 'Bs' | 'USD' | 'common';
}

export interface ReportPrintCapabilities {
  supportsOrientation: boolean;
  supportsCurrency: boolean;
  allowedCurrencies: PrintCurrencyMode[];
  supportsColumns: boolean;
  supportsScopeMode: boolean;
  supportsHierarchyMode: boolean;
  supportsConciliacionMode: boolean;
}

const PREF_PREFIX = 'print_prefs_';

export function getReportPrintCapabilities(reportId: PrintableReportId): ReportPrintCapabilities {
  switch (reportId) {
    case 'diario':
      return {
        supportsOrientation: true,
        supportsCurrency: true,
        allowedCurrencies: ['Bs', 'USD', 'both'],
        supportsColumns: true,
        supportsScopeMode: true,
        supportsHierarchyMode: false,
        supportsConciliacionMode: false,
      };
    case 'mayor':
      return {
        supportsOrientation: true,
        supportsCurrency: true,
        allowedCurrencies: ['Bs', 'USD', 'both'],
        supportsColumns: true,
        supportsScopeMode: true,
        supportsHierarchyMode: false,
        supportsConciliacionMode: false,
      };
    case 'balance':
    case 'resultados':
      return {
        supportsOrientation: true,
        supportsCurrency: true,
        allowedCurrencies: ['Bs', 'USD', 'both'],
        supportsColumns: false,
        supportsScopeMode: false,
        supportsHierarchyMode: true,
        supportsConciliacionMode: false,
      };
    case 'comprobacion':
      return {
        supportsOrientation: true,
        supportsCurrency: true,
        allowedCurrencies: ['Bs', 'USD', 'both'],
        supportsColumns: true,
        supportsScopeMode: false,
        supportsHierarchyMode: false,
        supportsConciliacionMode: false,
      };
    case 'mensuales':
      return {
        supportsOrientation: true,
        supportsCurrency: true,
        allowedCurrencies: ['Bs', 'USD', 'both'],
        supportsColumns: true,
        supportsScopeMode: false,
        supportsHierarchyMode: false,
        supportsConciliacionMode: false,
      };
    case 'iglesia':
      return {
        supportsOrientation: true,
        supportsCurrency: true,
        allowedCurrencies: ['Bs', 'USD', 'both'],
        supportsColumns: false,
        supportsScopeMode: false,
        supportsHierarchyMode: false,
        supportsConciliacionMode: false,
      };
    case 'conciliacion':
      return {
        supportsOrientation: true,
        supportsCurrency: false,
        allowedCurrencies: [],
        supportsColumns: true,
        supportsScopeMode: false,
        supportsHierarchyMode: false,
        supportsConciliacionMode: true,
      };
  }
}

export function getPrintableColumnDefinitions(
  reportId: PrintableReportId,
  lang: Language
): PrintColumnDefinition[] {
  const t = translations[lang];

  switch (reportId) {
    case 'diario':
      return [
        { key: 'fecha', label: t.diario.cols.fecha, align: 'left', currencyTag: 'common' },
        { key: 'detalle', label: t.diario.cols.detalle, align: 'left', currencyTag: 'common' },
        { key: 'glosa1', label: t.diario.cols.glosa1, align: 'left', currencyTag: 'common' },
        { key: 'glosa2', label: t.diario.cols.glosa2, align: 'left', currencyTag: 'common' },
        { key: 'debeBs', label: t.diario.cols.debeBs, align: 'right', numeric: true, currencyTag: 'Bs' },
        { key: 'haberBs', label: t.diario.cols.haberBs, align: 'right', numeric: true, currencyTag: 'Bs' },
        { key: 'debeUsd', label: t.diario.cols.debeUsd, align: 'right', numeric: true, currencyTag: 'USD' },
        { key: 'haberUsd', label: t.diario.cols.haberUsd, align: 'right', numeric: true, currencyTag: 'USD' },
        { key: 'tc', label: t.diario.cols.tc, align: 'right', numeric: true, currencyTag: 'common' },
        { key: 'debeHoyBs', label: t.diario.cols.debeHoyBs, align: 'right', numeric: true, currencyTag: 'Bs' },
        { key: 'haberHoyBs', label: t.diario.cols.haberHoyBs, align: 'right', numeric: true, currencyTag: 'Bs' },
      ];
    case 'mayor':
      return [
        { key: 'fecha', label: t.mayor.cols.fecha, align: 'left', currencyTag: 'common' },
        { key: 'glosa1', label: t.mayor.cols.glosa1, align: 'left', currencyTag: 'common' },
        { key: 'glosa2', label: t.mayor.cols.glosa2, align: 'left', currencyTag: 'common' },
        { key: 'debeUsd', label: t.mayor.cols.debeUsd, align: 'right', numeric: true, currencyTag: 'USD' },
        { key: 'haberUsd', label: t.mayor.cols.haberUsd, align: 'right', numeric: true, currencyTag: 'USD' },
        { key: 'tc', label: t.mayor.cols.tc, align: 'right', numeric: true, currencyTag: 'common' },
        { key: 'debeBs', label: t.mayor.cols.debeBs, align: 'right', numeric: true, currencyTag: 'Bs' },
        { key: 'haberBs', label: t.mayor.cols.haberBs, align: 'right', numeric: true, currencyTag: 'Bs' },
        { key: 'saldoUsd', label: t.mayor.cols.saldoUsd, align: 'right', numeric: true, currencyTag: 'USD' },
        { key: 'saldoBs', label: t.mayor.cols.saldoBs, align: 'right', numeric: true, currencyTag: 'Bs' },
        { key: 'saldoHoyBs', label: t.mayor.cols.saldoHoyBs, align: 'right', numeric: true, currencyTag: 'Bs' },
      ];
    case 'comprobacion':
      return [
        { key: 'cuenta', label: t.resultados.cuenta, align: 'left', currencyTag: 'common' },
        { key: 'debeBs', label: t.reportes.debeBs, align: 'right', numeric: true, currencyTag: 'Bs' },
        { key: 'haberBs', label: t.reportes.haberBs, align: 'right', numeric: true, currencyTag: 'Bs' },
        { key: 'saldoDeudorBs', label: t.reportes.deudorBs, align: 'right', numeric: true, currencyTag: 'Bs' },
        { key: 'saldoAcreedorBs', label: t.reportes.acreedorBs, align: 'right', numeric: true, currencyTag: 'Bs' },
        { key: 'debeUsd', label: `${t.forms.debeUsd}`, align: 'right', numeric: true, currencyTag: 'USD' },
        { key: 'haberUsd', label: `${t.forms.haberUsd}`, align: 'right', numeric: true, currencyTag: 'USD' },
        {
          key: 'saldoDeudorUsd',
          label: lang === 'de' ? 'Sollsaldo USD' : 'Deudor USD',
          align: 'right',
          numeric: true,
          currencyTag: 'USD',
        },
        {
          key: 'saldoAcreedorUsd',
          label: lang === 'de' ? 'Habensaldo USD' : 'Acreedor USD',
          align: 'right',
          numeric: true,
          currencyTag: 'USD',
        },
      ];
    case 'mensuales':
      return [
        { key: 'mes', label: t.reportes.mes, align: 'center', currencyTag: 'common' },
        { key: 'ingresosBs', label: `${t.inicio.ingresos} Bs`, align: 'right', numeric: true, currencyTag: 'Bs' },
        { key: 'gastosBs', label: `${t.inicio.gastos} Bs`, align: 'right', numeric: true, currencyTag: 'Bs' },
        { key: 'resultadoBs', label: `${t.inicio.resultado} Bs`, align: 'right', numeric: true, currencyTag: 'Bs' },
        { key: 'ingresosUsd', label: `${t.inicio.ingresos} USD`, align: 'right', numeric: true, currencyTag: 'USD' },
        { key: 'gastosUsd', label: `${t.inicio.gastos} USD`, align: 'right', numeric: true, currencyTag: 'USD' },
        { key: 'resultadoUsd', label: `${t.inicio.resultado} USD`, align: 'right', numeric: true, currencyTag: 'USD' },
      ];
    case 'conciliacion':
      return [
        { key: 'fecha', label: t.conciliacion.fecha, align: 'left', currencyTag: 'common' },
        { key: 'glosa1', label: t.conciliacion.glosa1, align: 'left', currencyTag: 'common' },
        { key: 'glosa2', label: t.conciliacion.glosa2, align: 'left', currencyTag: 'common' },
        { key: 'debe', label: t.conciliacion.debe, align: 'right', numeric: true, currencyTag: 'common' },
        { key: 'haber', label: t.conciliacion.haber, align: 'right', numeric: true, currencyTag: 'common' },
        {
          key: 'saldoAcumulado',
          label: t.conciliacion.saldoAcumulado,
          align: 'right',
          numeric: true,
          currencyTag: 'common',
        },
        { key: 'estado', label: t.conciliacion.estado, align: 'center', currencyTag: 'common' },
      ];
    default:
      return [];
  }
}

export function getDefaultPrintPreferences(reportId: PrintableReportId): PrintReportPreferences {
  switch (reportId) {
    case 'diario':
      return {
        orientation: 'landscape',
        currency: 'both',
        textSize: 'compact',
        showLogo: true,
        showEmissionDate: true,
        columns: [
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
        ],
        scopeMode: 'filtered',
        hierarchyMode: 'expanded',
        conciliacionMode: 'complete',
      };
    case 'mayor':
      return {
        orientation: 'landscape',
        currency: 'both',
        textSize: 'compact',
        showLogo: true,
        showEmissionDate: true,
        columns: [
          'fecha',
          'glosa1',
          'glosa2',
          'debeUsd',
          'haberUsd',
          'tc',
          'debeBs',
          'haberBs',
          'saldoUsd',
          'saldoBs',
          'saldoHoyBs',
        ],
        scopeMode: 'filtered',
        hierarchyMode: 'expanded',
        conciliacionMode: 'complete',
      };
    case 'balance':
      return {
        orientation: 'portrait',
        currency: 'both',
        textSize: 'normal',
        showLogo: true,
        showEmissionDate: true,
        columns: [],
        scopeMode: 'all',
        hierarchyMode: 'expanded',
        conciliacionMode: 'complete',
      };
    case 'resultados':
      return {
        orientation: 'portrait',
        currency: 'both',
        textSize: 'normal',
        showLogo: true,
        showEmissionDate: true,
        columns: [],
        scopeMode: 'all',
        hierarchyMode: 'expanded',
        conciliacionMode: 'complete',
      };
    case 'comprobacion':
      return {
        orientation: 'landscape',
        currency: 'Bs',
        textSize: 'compact',
        showLogo: true,
        showEmissionDate: true,
        columns: [
          'cuenta',
          'debeBs',
          'haberBs',
          'saldoDeudorBs',
          'saldoAcreedorBs',
          'debeUsd',
          'haberUsd',
          'saldoDeudorUsd',
          'saldoAcreedorUsd',
        ],
        scopeMode: 'all',
        hierarchyMode: 'expanded',
        conciliacionMode: 'complete',
      };
    case 'mensuales':
      return {
        orientation: 'landscape',
        currency: 'both',
        textSize: 'normal',
        showLogo: true,
        showEmissionDate: true,
        columns: [
          'mes',
          'ingresosBs',
          'gastosBs',
          'resultadoBs',
          'ingresosUsd',
          'gastosUsd',
          'resultadoUsd',
        ],
        scopeMode: 'all',
        hierarchyMode: 'expanded',
        conciliacionMode: 'complete',
      };
    case 'iglesia':
      return {
        orientation: 'portrait',
        currency: 'both',
        textSize: 'normal',
        showLogo: true,
        showEmissionDate: true,
        columns: [],
        scopeMode: 'all',
        hierarchyMode: 'expanded',
        conciliacionMode: 'complete',
      };
    case 'conciliacion':
      return {
        orientation: 'portrait',
        currency: 'Bs',
        textSize: 'normal',
        showLogo: true,
        showEmissionDate: true,
        columns: ['fecha', 'glosa1', 'glosa2', 'debe', 'haber', 'saldoAcumulado', 'estado'],
        scopeMode: 'all',
        hierarchyMode: 'expanded',
        conciliacionMode: 'complete',
      };
  }
}

function isValidOrientation(v: unknown): v is PrintOrientation {
  return v === 'portrait' || v === 'landscape';
}

function isValidCurrency(v: unknown): v is PrintCurrencyMode {
  return v === 'Bs' || v === 'USD' || v === 'both';
}

function isValidTextSize(v: unknown): v is PrintTextSize {
  return v === 'compact' || v === 'normal' || v === 'large';
}

function isValidScopeMode(v: unknown): v is PrintScopeMode {
  return v === 'filtered' || v === 'all';
}

function isValidHierarchyMode(v: unknown): v is PrintHierarchyMode {
  return v === 'expanded' || v === 'summarized';
}

function isValidConciliacionMode(v: unknown): v is PrintConciliacionMode {
  return v === 'summary' || v === 'complete';
}

export function sanitizePrintPreferences(
  reportId: PrintableReportId,
  raw: Partial<PrintReportPreferences> | null | undefined,
  lang: Language = 'es'
): PrintReportPreferences {
  const defaults = getDefaultPrintPreferences(reportId);
  if (!raw || typeof raw !== 'object') return defaults;

  const validColumnKeys = new Set(getPrintableColumnDefinitions(reportId, lang).map((c) => c.key));
  const savedCols = Array.isArray(raw.columns)
    ? raw.columns.filter((c): c is string => typeof c === 'string' && validColumnKeys.has(c))
    : [];

  return {
    orientation: isValidOrientation(raw.orientation) ? raw.orientation : defaults.orientation,
    currency: isValidCurrency(raw.currency) ? raw.currency : defaults.currency,
    textSize: isValidTextSize(raw.textSize) ? raw.textSize : defaults.textSize,
    showLogo: typeof raw.showLogo === 'boolean' ? raw.showLogo : defaults.showLogo,
    showEmissionDate:
      typeof raw.showEmissionDate === 'boolean' ? raw.showEmissionDate : defaults.showEmissionDate,
    columns: savedCols.length > 0 ? savedCols : defaults.columns,
    scopeMode: isValidScopeMode(raw.scopeMode) ? raw.scopeMode : defaults.scopeMode,
    hierarchyMode: isValidHierarchyMode(raw.hierarchyMode)
      ? raw.hierarchyMode
      : defaults.hierarchyMode,
    conciliacionMode: isValidConciliacionMode(raw.conciliacionMode)
      ? raw.conciliacionMode
      : defaults.conciliacionMode,
  };
}

export async function loadPrintPreferences(
  reportId: PrintableReportId,
  lang: Language
): Promise<PrintReportPreferences> {
  try {
    const saved = await readPreferenceLocal<Partial<PrintReportPreferences>>(`${PREF_PREFIX}${reportId}`);
    return sanitizePrintPreferences(reportId, saved, lang);
  } catch {
    return getDefaultPrintPreferences(reportId);
  }
}

export async function savePrintPreferences(
  reportId: PrintableReportId,
  prefs: PrintReportPreferences
): Promise<void> {
  await writePreferenceLocal(`${PREF_PREFIX}${reportId}`, prefs);
}

export function resolveEffectiveColumns(
  reportId: PrintableReportId,
  prefs: PrintReportPreferences,
  lang: Language
): PrintColumnDefinition[] {
  const allDefs = getPrintableColumnDefinitions(reportId, lang);
  const caps = getReportPrintCapabilities(reportId);
  const selectedSet = new Set(prefs.columns.length > 0 ? prefs.columns : allDefs.map((c) => c.key));

  const filtered = allDefs.filter((col) => {
    if (!selectedSet.has(col.key)) return false;
    if (caps.supportsCurrency && prefs.currency !== 'both') {
      if (col.currencyTag === 'Bs' && prefs.currency !== 'Bs') return false;
      if (col.currencyTag === 'USD' && prefs.currency !== 'USD') return false;
    }
    return true;
  });

  if (filtered.length > 0) return filtered;
  return allDefs.slice(0, 1);
}
