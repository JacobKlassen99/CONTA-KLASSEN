import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Plus,
  RefreshCw,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { formatMonetaryInput, formatRateInput } from '../local/historicoHelpers';
import {
  deriveFrequencyUiState,
  formatScheduleFrequencyLabel,
  isDateInClosedGestion,
  normalizeAsientoTipo,
  normalizeCurrencyCode,
  previewUpcomingScheduleDates,
  resolveFrequencyPayload,
  summarizeDatosLineas,
  validateRecurrentDatosDoubleEntry,
  type CustomFrequencyUnit,
  type ScheduleFrequencyMode,
} from '../local/recurrentesHelpers';
import {
  confirmPendientesInBatches,
  confirmedMutations,
  type BatchConfirmAggregateResult,
  type BatchConfirmProgress,
} from '../local/syncEngine';
import type {
  AccountItem,
  AsientoLinePayload,
  AsientoTipo,
  CurrencyCode,
  GestionItem,
  PendingRecurrentItem,
  PlantillaItem,
  RecurrentDatosPayload,
  RecurrenteScheduleItem,
  RecurrentFrequency,
} from '../types/accounting';
import {
  createRequestId,
  formatAmount,
  formatDateDisplay,
  getAccountDisplayName,
  todayIsoDate,
  toNullableNumber,
} from '../utils/format';
import { AccountCombobox } from './AccountCombobox';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function detectCategory(acc: AccountItem): 'ACTIVO' | 'PASIVO' | 'PATRIMONIO' | 'INGRESO' | 'GASTO' | 'OTRO' {
  const t = (acc.tipo || '').toUpperCase();
  if (t.includes('ACTIVO')) return 'ACTIVO';
  if (t.includes('PASIVO')) return 'PASIVO';
  if (t.includes('PATRIMONIO')) return 'PATRIMONIO';
  if (t.includes('INGRESO')) return 'INGRESO';
  if (t.includes('GASTO') || t.includes('EGRESO')) return 'GASTO';
  const c = (acc.codigo || '').trim()[0];
  if (c === '1') return 'ACTIVO';
  if (c === '2') return 'PASIVO';
  if (c === '3') return 'PATRIMONIO';
  if (c === '4') return 'INGRESO';
  if (c === '5' || c === '6') return 'GASTO';
  return 'OTRO';
}

interface ManualEditorLine {
  uid: string;
  accountId: string;
  glosa1: string;
  glosa2: string;
  monedaOriginal: CurrencyCode;
  lado: 'debe' | 'haber';
  importeText: string;
}

function makeManualLine(moneda: CurrencyCode = 'Bs', lado: 'debe' | 'haber' = 'debe'): ManualEditorLine {
  return {
    uid: createRequestId('ml'),
    accountId: '',
    glosa1: '',
    glosa2: '',
    monedaOriginal: moneda,
    lado,
    importeText: '',
  };
}

interface MovementDatosEditorState {
  tipo: AsientoTipo;
  primaryAccountId: string;
  counterAccountId: string;
  moneda: CurrencyCode;
  importeText: string;
  glosa1: string;
  glosa2: string;
  showGlosa2: boolean;
  manualLines: ManualEditorLine[];
}

function initEditorStateFromDatos(datos?: RecurrentDatosPayload | null): MovementDatosEditorState {
  const tipo = normalizeAsientoTipo(datos?.tipo, 'GASTO');
  const lines = datos?.lineas || [];
  const hasG2 = lines.some((l) => Boolean(l.Glosa_2 && l.Glosa_2.trim()));

  if (tipo !== 'MANUAL' && lines.length === 2) {
    const debeLine = lines.find((l) => l.Debe_Original > 0) || lines[0];
    const haberLine = lines.find((l) => l.Haber_Original > 0) || lines[1];
    let primaryAccountId = '';
    let counterAccountId = '';
    let moneda: CurrencyCode = 'Bs';
    let importeVal = 0;

    if (tipo === 'INGRESO') {
      counterAccountId = debeLine.ID_Cuenta;
      primaryAccountId = haberLine.ID_Cuenta;
      moneda = normalizeCurrencyCode(debeLine.Moneda_Original, 'Bs');
      importeVal = debeLine.Debe_Original || haberLine.Haber_Original;
    } else if (tipo === 'GASTO') {
      primaryAccountId = debeLine.ID_Cuenta;
      counterAccountId = haberLine.ID_Cuenta;
      moneda = normalizeCurrencyCode(debeLine.Moneda_Original, 'Bs');
      importeVal = debeLine.Debe_Original || haberLine.Haber_Original;
    } else {
      primaryAccountId = haberLine.ID_Cuenta; // origen
      counterAccountId = debeLine.ID_Cuenta; // destino
      moneda = normalizeCurrencyCode(haberLine.Moneda_Original, 'Bs');
      importeVal = haberLine.Haber_Original || debeLine.Debe_Original;
    }

    return {
      tipo,
      primaryAccountId,
      counterAccountId,
      moneda,
      importeText: importeVal > 0 ? formatMonetaryInput(importeVal) : '',
      glosa1: debeLine.Glosa_1 || haberLine.Glosa_1 || '',
      glosa2: debeLine.Glosa_2 || haberLine.Glosa_2 || '',
      showGlosa2: hasG2,
      manualLines: [makeManualLine('Bs', 'debe'), makeManualLine('Bs', 'haber')],
    };
  }

  const manualLines: ManualEditorLine[] =
    lines.length > 0
      ? lines.map((l) => {
          const isDebe = l.Debe_Original > 0 || l.Haber_Original === 0;
          const val = isDebe ? l.Debe_Original : l.Haber_Original;
          return {
            uid: createRequestId('ml'),
            accountId: l.ID_Cuenta,
            glosa1: l.Glosa_1 || '',
            glosa2: l.Glosa_2 || '',
            monedaOriginal: normalizeCurrencyCode(l.Moneda_Original, 'Bs'),
            lado: isDebe ? 'debe' : 'haber',
            importeText: val > 0 ? formatMonetaryInput(val) : '',
          };
        })
      : [makeManualLine('Bs', 'debe'), makeManualLine('Bs', 'haber')];

  while (manualLines.length < 2) {
    manualLines.push(makeManualLine('Bs', 'haber'));
  }

  return {
    tipo: lines.length > 0 && tipo !== 'MANUAL' ? 'MANUAL' : tipo,
    primaryAccountId: '',
    counterAccountId: '',
    moneda: 'Bs',
    importeText: '',
    glosa1: '',
    glosa2: '',
    showGlosa2: hasG2,
    manualLines,
  };
}

function useAccountBuckets(accounts: AccountItem[]) {
  const accountsById = useMemo(() => {
    const map = new Map<string, AccountItem>();
    for (const acc of accounts) {
      map.set(acc.id, acc);
      map.set(acc.codigo, acc);
    }
    return map;
  }, [accounts]);

  const imputableAccounts = useMemo(
    () => accounts.filter((a) => !a.esGrupo && a.permiteMovimientos !== false && a.activa !== false),
    [accounts]
  );

  const disponibilidadAccounts = useMemo(() => {
    const flagged = imputableAccounts.filter((a) => a.esDisponibilidad);
    if (flagged.length > 0) return flagged;
    return imputableAccounts.filter((a) => detectCategory(a) === 'ACTIVO');
  }, [imputableAccounts]);

  const ingresoAccounts = useMemo(() => {
    const list = imputableAccounts.filter((a) => detectCategory(a) === 'INGRESO');
    return list.length > 0 ? list : imputableAccounts;
  }, [imputableAccounts]);

  const gastoAccounts = useMemo(() => {
    const list = imputableAccounts.filter((a) => detectCategory(a) === 'GASTO');
    return list.length > 0 ? list : imputableAccounts;
  }, [imputableAccounts]);

  return {
    accountsById,
    imputableAccounts,
    disponibilidadAccounts,
    ingresoAccounts,
    gastoAccounts,
  };
}

function buildLineasFromEditor(
  editor: MovementDatosEditorState,
  tcNum: number | null,
  accountsById: Map<string, AccountItem>
): AsientoLinePayload[] {
  const g1 = editor.glosa1.trim();
  const g2 = editor.showGlosa2 ? editor.glosa2.trim() : '';

  if (editor.tipo !== 'MANUAL') {
    const amt = toNullableNumber(editor.importeText);
    if (!editor.primaryAccountId || !editor.counterAccountId || !amt || amt <= 0) return [];
    const rounded = round2(amt);

    if (editor.tipo === 'INGRESO') {
      return [
        { ID_Cuenta: editor.counterAccountId, Moneda_Original: editor.moneda, Debe_Original: rounded, Haber_Original: 0, Glosa_1: g1, Glosa_2: g2 },
        { ID_Cuenta: editor.primaryAccountId, Moneda_Original: editor.moneda, Debe_Original: 0, Haber_Original: rounded, Glosa_1: g1, Glosa_2: g2 },
      ];
    }
    if (editor.tipo === 'GASTO') {
      return [
        { ID_Cuenta: editor.primaryAccountId, Moneda_Original: editor.moneda, Debe_Original: rounded, Haber_Original: 0, Glosa_1: g1, Glosa_2: g2 },
        { ID_Cuenta: editor.counterAccountId, Moneda_Original: editor.moneda, Debe_Original: 0, Haber_Original: rounded, Glosa_1: g1, Glosa_2: g2 },
      ];
    }
    // TRASPASO (cross-currency aware)
    const origAcc = accountsById.get(editor.primaryAccountId);
    const destAcc = accountsById.get(editor.counterAccountId);
    const origCur: CurrencyCode = origAcc?.moneda?.toUpperCase() === 'USD' ? 'USD' : 'Bs';
    const destCur: CurrencyCode = destAcc?.moneda?.toUpperCase() === 'USD' ? 'USD' : 'Bs';
    if (origAcc?.moneda && destAcc?.moneda && origCur !== destCur && tcNum && tcNum > 0) {
      const bsAmount = editor.moneda === 'Bs' ? rounded : round2(rounded * tcNum);
      const usdAmount = editor.moneda === 'USD' ? rounded : round2(rounded / tcNum);
      return [
        {
          ID_Cuenta: editor.counterAccountId,
          Moneda_Original: destCur,
          Debe_Original: destCur === 'USD' ? usdAmount : bsAmount,
          Haber_Original: 0,
          Glosa_1: g1,
          Glosa_2: g2,
        },
        {
          ID_Cuenta: editor.primaryAccountId,
          Moneda_Original: origCur,
          Debe_Original: 0,
          Haber_Original: origCur === 'USD' ? usdAmount : bsAmount,
          Glosa_1: g1,
          Glosa_2: g2,
        },
      ];
    }
    return [
      { ID_Cuenta: editor.counterAccountId, Moneda_Original: editor.moneda, Debe_Original: rounded, Haber_Original: 0, Glosa_1: g1, Glosa_2: g2 },
      { ID_Cuenta: editor.primaryAccountId, Moneda_Original: editor.moneda, Debe_Original: 0, Haber_Original: rounded, Glosa_1: g1, Glosa_2: g2 },
    ];
  }

  return editor.manualLines
    .map((l): AsientoLinePayload | null => {
      const amt = toNullableNumber(l.importeText);
      if (!l.accountId || !amt || amt <= 0) return null;
      return {
        ID_Cuenta: l.accountId,
        Moneda_Original: l.monedaOriginal,
        Debe_Original: l.lado === 'debe' ? round2(amt) : 0,
        Haber_Original: l.lado === 'haber' ? round2(amt) : 0,
        Glosa_1: l.glosa1.trim(),
        Glosa_2: editor.showGlosa2 ? l.glosa2.trim() : '',
      };
    })
    .filter((x): x is AsientoLinePayload => x !== null);
}

interface MovementDatosFieldsProps {
  editor: MovementDatosEditorState;
  onChange: React.Dispatch<React.SetStateAction<MovementDatosEditorState>>;
  accounts: AccountItem[];
  tcNum: number | null;
}

const MovementDatosFields: React.FC<MovementDatosFieldsProps> = ({
  editor,
  onChange,
  accounts,
  tcNum,
}) => {
  const { t, lang } = useI18n();
  const {
    accountsById,
    imputableAccounts,
    disponibilidadAccounts,
    ingresoAccounts,
    gastoAccounts,
  } = useAccountBuckets(accounts);

  const importeNum = toNullableNumber(editor.importeText);
  const equivalentAmount = useMemo(() => {
    if (!importeNum || importeNum <= 0 || !tcNum || tcNum <= 0) return null;
    return editor.moneda === 'Bs' ? round2(importeNum / tcNum) : round2(importeNum * tcNum);
  }, [importeNum, tcNum, editor.moneda]);

  const builtLines = useMemo(
    () => buildLineasFromEditor(editor, tcNum, accountsById),
    [editor, tcNum, accountsById]
  );

  const manualBalance = useMemo(() => {
    if (editor.tipo !== 'MANUAL') return null;
    return validateRecurrentDatosDoubleEntry(
      { tipo: 'MANUAL', tc: tcNum, lineas: builtLines },
      tcNum
    );
  }, [editor.tipo, builtLines, tcNum]);

  const tipoOptions: AsientoTipo[] = ['INGRESO', 'GASTO', 'TRASPASO', 'MANUAL'];

  return (
    <div className="space-y-3">
      {/* Tipo selector */}
      <div>
        <span className="block text-[11px] font-semibold text-slate-600 mb-1">
          {t.recurrentes.tipo}
        </span>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {tipoOptions.map((tp) => {
            const active = editor.tipo === tp;
            return (
              <button
                key={tp}
                type="button"
                onClick={() =>
                  onChange((prev) => ({
                    ...prev,
                    tipo: tp,
                    primaryAccountId: '',
                    counterAccountId: '',
                  }))
                }
                className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-400'
                }`}
              >
                {t.recurrentes.tipos[tp]}
              </button>
            );
          })}
        </div>
      </div>

      {editor.tipo !== 'MANUAL' ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                {editor.tipo === 'INGRESO'
                  ? t.forms.itemIngreso
                  : editor.tipo === 'GASTO'
                    ? t.forms.itemGasto
                    : t.forms.cuentaOrigen}
              </label>
              <AccountCombobox
                hideCode
                accounts={
                  editor.tipo === 'INGRESO'
                    ? ingresoAccounts
                    : editor.tipo === 'GASTO'
                      ? gastoAccounts
                      : imputableAccounts
                }
                value={editor.primaryAccountId}
                prioritizeDisponibilidad={editor.tipo === 'TRASPASO'}
                onChange={(accId, acc) =>
                  onChange((prev) => ({
                    ...prev,
                    primaryAccountId: accId,
                    ...(prev.tipo === 'TRASPASO' && !prev.importeText && acc?.moneda
                      ? { moneda: normalizeCurrencyCode(acc.moneda, prev.moneda) }
                      : {}),
                  }))
                }
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                {editor.tipo === 'INGRESO'
                  ? t.forms.recibidoEn
                  : editor.tipo === 'GASTO'
                    ? t.forms.pagadoDesde
                    : t.forms.cuentaDestino}
              </label>
              <AccountCombobox
                hideCode
                accounts={editor.tipo === 'TRASPASO' ? imputableAccounts : disponibilidadAccounts}
                value={editor.counterAccountId}
                prioritizeDisponibilidad
                onChange={(accId, acc) =>
                  onChange((prev) => ({
                    ...prev,
                    counterAccountId: accId,
                    ...(prev.tipo !== 'TRASPASO' && !prev.importeText && acc?.moneda
                      ? { moneda: normalizeCurrencyCode(acc.moneda, prev.moneda) }
                      : {}),
                  }))
                }
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-3">
              <span className="block text-[11px] font-semibold text-slate-600 mb-1">
                {t.forms.moneda}
              </span>
              <div className="grid grid-cols-2 rounded-lg border border-slate-200 bg-slate-50 p-0.5 min-h-[38px]">
                {(['Bs', 'USD'] as CurrencyCode[]).map((cur) => (
                  <button
                    key={cur}
                    type="button"
                    onClick={() => onChange((prev) => ({ ...prev, moneda: cur }))}
                    className={`rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      editor.moneda === cur
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {cur}
                  </button>
                ))}
              </div>
            </div>

            <div className="sm:col-span-5">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                {t.forms.importe} ({editor.moneda})
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={editor.importeText}
                onChange={(e) => onChange((prev) => ({ ...prev, importeText: e.target.value }))}
                onBlur={() => {
                  const v = toNullableNumber(editor.importeText);
                  if (v !== null) {
                    onChange((prev) => ({ ...prev, importeText: formatMonetaryInput(v) }));
                  }
                }}
                placeholder="0,00"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 min-h-[38px] text-sm font-mono font-bold tabular-nums text-right text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-4">
              <span className="block text-[11px] font-semibold text-slate-500 mb-1">
                {t.forms.equivalente} ({editor.moneda === 'Bs' ? 'USD' : 'Bs'})
              </span>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 min-h-[38px] flex items-center justify-end font-mono text-xs sm:text-sm font-semibold tabular-nums text-emerald-700">
                {equivalentAmount !== null
                  ? `${formatAmount(equivalentAmount, lang)} ${editor.moneda === 'Bs' ? 'USD' : 'Bs'}`
                  : `0,00 ${editor.moneda === 'Bs' ? 'USD' : 'Bs'}`}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold text-slate-600">{t.forms.glosa1}</label>
                {!editor.showGlosa2 ? (
                  <button
                    type="button"
                    onClick={() => onChange((prev) => ({ ...prev, showGlosa2: true }))}
                    className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                  >
                    {t.forms.anadirGlosa}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onChange((prev) => ({ ...prev, showGlosa2: false, glosa2: '' }))}
                    className="text-[11px] font-medium text-slate-500 hover:text-slate-700 cursor-pointer"
                  >
                    {t.forms.ocultarGlosa2}
                  </button>
                )}
              </div>
              <input
                type="text"
                value={editor.glosa1}
                onChange={(e) => onChange((prev) => ({ ...prev, glosa1: e.target.value }))}
                placeholder={t.forms.glosa1Placeholder}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 min-h-[38px] text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            {editor.showGlosa2 && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {t.forms.glosa2}
                </label>
                <input
                  type="text"
                  value={editor.glosa2}
                  onChange={(e) => onChange((prev) => ({ ...prev, glosa2: e.target.value }))}
                  placeholder={t.forms.glosa2Placeholder}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 min-h-[38px] text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onChange((prev) => ({ ...prev, showGlosa2: !prev.showGlosa2 }))}
              className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
            >
              {editor.showGlosa2 ? t.forms.ocultarGlosa2 : t.forms.anadirGlosa}
            </button>
            <button
              type="button"
              onClick={() =>
                onChange((prev) => ({
                  ...prev,
                  manualLines: [...prev.manualLines, makeManualLine('Bs', 'debe')],
                }))
              }
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-emerald-500 cursor-pointer"
            >
              <Plus className="h-3 w-3" />
              <span>{t.forms.agregarLinea.replace(/^\+\s*/, '')}</span>
            </button>
          </div>

          <div className="space-y-2">
            {editor.manualLines.map((row, idx) => {
              const rawVal = toNullableNumber(row.importeText);
              const eq =
                rawVal && rawVal > 0 && tcNum && tcNum > 0
                  ? row.monedaOriginal === 'Bs'
                    ? round2(rawVal / tcNum)
                    : round2(rawVal * tcNum)
                  : null;
              return (
                <div key={row.uid} className="rounded-xl border border-slate-200 bg-slate-50/40 p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-500">
                      {t.forms.linea} {idx + 1}
                    </span>
                    <button
                      type="button"
                      disabled={editor.manualLines.length <= 2}
                      onClick={() =>
                        onChange((prev) => ({
                          ...prev,
                          manualLines:
                            prev.manualLines.length <= 2
                              ? prev.manualLines
                              : prev.manualLines.filter((r) => r.uid !== row.uid),
                        }))
                      }
                      aria-label={t.forms.eliminarLinea}
                      className="h-6 w-6 rounded inline-flex items-center justify-center text-slate-400 hover:text-red-600 disabled:opacity-25 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <AccountCombobox
                    hideCode
                    accounts={imputableAccounts}
                    value={row.accountId}
                    onChange={(accId, acc) =>
                      onChange((prev) => ({
                        ...prev,
                        manualLines: prev.manualLines.map((r) =>
                          r.uid === row.uid
                            ? {
                                ...r,
                                accountId: accId,
                                monedaOriginal:
                                  !r.importeText && acc?.moneda
                                    ? normalizeCurrencyCode(acc.moneda, r.monedaOriginal)
                                    : r.monedaOriginal,
                              }
                            : r
                        ),
                      }))
                    }
                  />

                  <div className="grid grid-cols-12 gap-2 items-center">
                    <div className="col-span-4 grid grid-cols-2 rounded-lg border border-slate-200 bg-white p-0.5 min-h-[34px]">
                      {(['debe', 'haber'] as const).map((side) => (
                        <button
                          key={side}
                          type="button"
                          onClick={() =>
                            onChange((prev) => ({
                              ...prev,
                              manualLines: prev.manualLines.map((r) =>
                                r.uid === row.uid ? { ...r, lado: side } : r
                              ),
                            }))
                          }
                          className={`rounded text-[11px] font-semibold cursor-pointer ${
                            row.lado === side
                              ? 'bg-emerald-600 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {side === 'debe' ? t.asientoDetail.debe : t.asientoDetail.haber}
                        </button>
                      ))}
                    </div>

                    <div className="col-span-3 grid grid-cols-2 rounded-lg border border-slate-200 bg-white p-0.5 min-h-[34px]">
                      {(['Bs', 'USD'] as CurrencyCode[]).map((cur) => (
                        <button
                          key={cur}
                          type="button"
                          onClick={() =>
                            onChange((prev) => ({
                              ...prev,
                              manualLines: prev.manualLines.map((r) =>
                                r.uid === row.uid ? { ...r, monedaOriginal: cur } : r
                              ),
                            }))
                          }
                          className={`rounded text-[11px] font-semibold cursor-pointer ${
                            row.monedaOriginal === cur
                              ? 'bg-slate-800 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {cur}
                        </button>
                      ))}
                    </div>

                    <div className="col-span-5">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={row.importeText}
                        onChange={(e) =>
                          onChange((prev) => ({
                            ...prev,
                            manualLines: prev.manualLines.map((r) =>
                              r.uid === row.uid ? { ...r, importeText: e.target.value } : r
                            ),
                          }))
                        }
                        onBlur={() => {
                          const v = toNullableNumber(row.importeText);
                          if (v !== null) {
                            onChange((prev) => ({
                              ...prev,
                              manualLines: prev.manualLines.map((r) =>
                                r.uid === row.uid ? { ...r, importeText: formatMonetaryInput(v) } : r
                              ),
                            }));
                          }
                        }}
                        placeholder="0,00"
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 min-h-[34px] text-xs font-mono font-bold tabular-nums text-right text-slate-900 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  {eq !== null && (
                    <div className="text-[11px] font-mono tabular-nums text-right text-emerald-700">
                      ≈ {formatAmount(eq, lang)} {row.monedaOriginal === 'Bs' ? 'USD' : 'Bs'}
                    </div>
                  )}

                  <input
                    type="text"
                    value={row.glosa1}
                    onChange={(e) =>
                      onChange((prev) => ({
                        ...prev,
                        manualLines: prev.manualLines.map((r) =>
                          r.uid === row.uid ? { ...r, glosa1: e.target.value } : r
                        ),
                      }))
                    }
                    placeholder={t.forms.glosa1}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />

                  {editor.showGlosa2 && (
                    <input
                      type="text"
                      value={row.glosa2}
                      onChange={(e) =>
                        onChange((prev) => ({
                          ...prev,
                          manualLines: prev.manualLines.map((r) =>
                            r.uid === row.uid ? { ...r, glosa2: e.target.value } : r
                          ),
                        }))
                      }
                      placeholder={t.forms.glosa2}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-emerald-600 focus:outline-none"
                    />
                  )}
                </div>
              );
            })}
          </div>

          {manualBalance && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2 ${
                manualBalance.ok
                  ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                  : 'border-amber-200 bg-amber-50/70 text-amber-900'
              }`}
            >
              <span className="font-medium">
                {manualBalance.ok
                  ? t.forms.equilibradoBs
                  : `${t.forms.desequilibradoBs}: ${formatAmount(Math.abs(manualBalance.diffBs), lang)} Bs`}
              </span>
              <span className="font-mono text-[11px] tabular-nums">
                {formatAmount(manualBalance.totalDebeBs, lang)} / {formatAmount(manualBalance.totalHaberBs, lang)} Bs
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 1. Template Create / Edit Modal
 * ============================================================================ */
interface TemplateModalProps {
  template: PlantillaItem | null;
  accounts: AccountItem[];
  defaultTc: number | null;
  onClose: () => void;
  onSaved: () => void;
}

export const TemplateModal: React.FC<TemplateModalProps> = ({
  template,
  accounts,
  defaultTc,
  onClose,
  onSaved,
}) => {
  const { t } = useI18n();
  const { accountsById } = useAccountBuckets(accounts);
  const [nombre, setNombre] = useState(template?.nombre || '');
  const [favorito, setFavorito] = useState(Boolean(template?.favorito));
  const [editor, setEditor] = useState<MovementDatosEditorState>(() =>
    initEditorStateFromDatos(template?.datos)
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectiveTc = defaultTc && defaultTc > 0 ? defaultTc : template?.datos?.tc ?? 6.96;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!nombre.trim()) {
      setError(t.recurrentes.errNombre);
      return;
    }

    const lineas = buildLineasFromEditor(editor, effectiveTc, accountsById);
    if (editor.tipo !== 'MANUAL') {
      if (!editor.primaryAccountId || !editor.counterAccountId) {
        setError(t.forms.errCuentas);
        return;
      }
      if (editor.tipo === 'TRASPASO' && editor.primaryAccountId === editor.counterAccountId) {
        setError(t.forms.errMismaCuenta);
        return;
      }
      const amt = toNullableNumber(editor.importeText);
      if (!amt || amt <= 0) {
        setError(t.forms.errImporte);
        return;
      }
    } else {
      const check = validateRecurrentDatosDoubleEntry(
        { tipo: 'MANUAL', tc: effectiveTc, lineas },
        effectiveTc,
        accountsById
      );
      if (!check.ok) {
        setError(check.error || t.forms.errDesequilibrioBs);
        return;
      }
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError(t.forms.errOffline);
      return;
    }

    setSaving(true);
    const res = await confirmedMutations.plantillasSave({
      ...(template?.id ? { id: template.id } : {}),
      nombre: nombre.trim(),
      favorito,
      ...(template?.orden !== undefined ? { orden: template.orden } : {}),
      datos: {
        tipo: editor.tipo,
        fecha: todayIsoDate(),
        tc: effectiveTc,
        lineas,
      },
    });
    setSaving(false);

    if (!res.ok) {
      setError(res.error || t.common.errorTitle);
      return;
    }
    onSaved();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full sm:max-w-xl bg-white border border-slate-200 shadow-xl flex flex-col max-h-[94vh] rounded-t-2xl sm:rounded-2xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <h2 className="text-sm sm:text-base font-bold text-slate-900">
            {template ? t.recurrentes.editarPlantilla : t.recurrentes.nuevaPlantilla}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.recurrentes.cerrar}
            className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-8">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {t.forms.nombrePlantilla}
                </label>
                <input
                  type="text"
                  required
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  placeholder={t.forms.nombrePlantillaPlaceholder}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 min-h-[38px] text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>

              <label className="sm:col-span-4 inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 min-h-[38px] text-xs font-medium text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={favorito}
                  onChange={(e) => setFavorito(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                />
                <Star className={`h-3.5 w-3.5 ${favorito ? 'text-amber-500 fill-amber-400' : 'text-slate-400'}`} />
                <span>{t.recurrentes.favorita}</span>
              </label>
            </div>

            <MovementDatosFields
              editor={editor}
              onChange={setEditor}
              accounts={accounts}
              tcNum={effectiveTc}
            />

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 flex items-start gap-2"
              >
                <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}
          </div>

          <div className="px-4 sm:px-5 py-3 border-t border-slate-200 bg-slate-50/70 flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 min-h-[38px] text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              {t.recurrentes.cancelar}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 min-h-[38px] text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
            >
              {saving && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
              <span>{saving ? t.recurrentes.guardando : t.recurrentes.guardar}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. Crear / Editar Programación Modal
 * ============================================================================ */
export interface ProgramadoSavedInfo {
  mode: 'create' | 'edit';
  id?: string;
  name: string;
  isActive: boolean;
}

interface ProgramadoModalProps {
  schedule?: RecurrenteScheduleItem | null;
  accounts: AccountItem[];
  defaultTc: number | null;
  onClose: () => void;
  onSaved: (info: ProgramadoSavedInfo) => void;
}

function initScheduleEditorState(schedule?: RecurrenteScheduleItem | null): MovementDatosEditorState {
  const base = initEditorStateFromDatos(
    schedule?.datos || { tipo: normalizeAsientoTipo(schedule?.tipo, 'GASTO'), lineas: [] }
  );
  if (!schedule) return base;
  return {
    ...base,
    moneda: !base.importeText && schedule.moneda ? normalizeCurrencyCode(schedule.moneda, base.moneda) : base.moneda,
    importeText:
      !base.importeText && schedule.monto !== null && schedule.monto !== undefined && schedule.monto > 0
        ? formatMonetaryInput(schedule.monto)
        : base.importeText,
    glosa1: base.glosa1 || schedule.glosa1 || '',
    glosa2: base.glosa2 || schedule.glosa2 || '',
    showGlosa2: base.showGlosa2 || Boolean(schedule.glosa2 && schedule.glosa2.trim()),
  };
}

export const ProgramadoModal: React.FC<ProgramadoModalProps> = ({
  schedule,
  accounts,
  defaultTc,
  onClose,
  onSaved,
}) => {
  const { t } = useI18n();
  const { accountsById } = useAccountBuckets(accounts);
  const isEdit = Boolean(schedule?.id);

  const initialFreq = useMemo(
    () => deriveFrequencyUiState(schedule?.frecuencia, schedule?.intervalo),
    [schedule]
  );

  const [nombre, setNombre] = useState(() => schedule?.nombre || '');
  const [fechaInicio, setFechaInicio] = useState(() => schedule?.fechaInicio || todayIsoDate());
  const [fechaFin, setFechaFin] = useState(() => schedule?.fechaFin || '');
  const [freqMode, setFreqMode] = useState<ScheduleFrequencyMode>(initialFreq.mode);
  const [customUnit, setCustomUnit] = useState<CustomFrequencyUnit>(initialFreq.unit);
  const [intervaloText, setIntervaloText] = useState(() => String(initialFreq.intervalo));
  const [editor, setEditor] = useState<MovementDatosEditorState>(() =>
    initScheduleEditorState(schedule)
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectiveTc = defaultTc && defaultTc > 0 ? defaultTc : schedule?.datos?.tc ?? 6.96;
  const parsedIntervalRaw = toNullableNumber(intervaloText);
  const resolvedFreq = useMemo(
    () =>
      resolveFrequencyPayload(
        freqMode,
        customUnit,
        parsedIntervalRaw !== null && parsedIntervalRaw >= 1 ? parsedIntervalRaw : 1
      ),
    [freqMode, customUnit, parsedIntervalRaw]
  );

  const frequencySummary = useMemo(
    () =>
      formatScheduleFrequencyLabel(
        {
          frecuencia: resolvedFreq.frecuencia,
          intervalo: resolvedFreq.intervalo,
          fechaInicio,
        },
        {
          frecuencias: t.recurrentes.frecuencias,
          cadaLabel: t.recurrentes.cadaLabel,
          diaLabel: t.recurrentes.diaLabel,
          unidadesPlural: t.recurrentes.unidadesPlural,
          noData: t.common.noData,
        }
      ),
    [resolvedFreq, fechaInicio, t]
  );

  const previewDates = useMemo(
    () =>
      previewUpcomingScheduleDates({
        fechaInicio,
        frecuencia: resolvedFreq.frecuencia,
        intervalo: resolvedFreq.intervalo,
        fechaFin: fechaFin || undefined,
        ultimaGeneracion: schedule?.ultimaGeneracion,
        count: 3,
      }),
    [fechaInicio, resolvedFreq, fechaFin, schedule?.ultimaGeneracion]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  const handleSelectFreqMode = (nextMode: ScheduleFrequencyMode) => {
    setFreqMode(nextMode);
    if (nextMode !== 'PERSONALIZADA') {
      setIntervaloText('1');
    } else if (!toNullableNumber(intervaloText) || (toNullableNumber(intervaloText) ?? 0) < 1) {
      setIntervaloText('2');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!nombre.trim()) {
      setError(t.recurrentes.errNombre);
      return;
    }
    if (!fechaInicio) {
      setError(t.recurrentes.errFechaInicio);
      return;
    }
    if (fechaFin && fechaFin < fechaInicio) {
      setError(t.recurrentes.errFechaFin);
      return;
    }
    if (freqMode === 'PERSONALIZADA') {
      if (!parsedIntervalRaw || parsedIntervalRaw < 1) {
        setError(t.recurrentes.errIntervalo);
        return;
      }
    }

    const lineas = buildLineasFromEditor(editor, effectiveTc, accountsById);
    if (editor.tipo !== 'MANUAL') {
      if (!editor.primaryAccountId || !editor.counterAccountId) {
        setError(t.forms.errCuentas);
        return;
      }
      if (editor.tipo === 'TRASPASO' && editor.primaryAccountId === editor.counterAccountId) {
        setError(t.forms.errMismaCuenta);
        return;
      }
      const amt = toNullableNumber(editor.importeText);
      if (!amt || amt <= 0) {
        setError(t.forms.errImporte);
        return;
      }
    } else {
      const check = validateRecurrentDatosDoubleEntry(
        { tipo: 'MANUAL', tc: effectiveTc, lineas },
        effectiveTc,
        accountsById
      );
      if (!check.ok) {
        setError(check.error || t.forms.errDesequilibrioBs);
        return;
      }
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError(t.forms.errOffline);
      return;
    }

    const datos: RecurrentDatosPayload = {
      tipo: editor.tipo,
      fecha: fechaInicio,
      tc: effectiveTc,
      lineas,
    };
    const summary = summarizeDatosLineas(datos, editor.moneda, toNullableNumber(editor.importeText));
    const trimmedName = nombre.trim();

    setSaving(true);
    const res = isEdit
      ? await confirmedMutations.recurrentesUpdate({
          id: schedule!.id,
          nombre: trimmedName,
          frecuencia: resolvedFreq.frecuencia,
          intervalo: resolvedFreq.intervalo,
          fechaInicio,
          ...(fechaFin ? { fechaFin } : schedule?.fechaFin ? { fechaFin: '' } : {}),
          moneda: summary.moneda,
          ...(summary.monto !== null ? { importe: summary.monto } : {}),
          datos: datos as unknown as Record<string, unknown>,
        })
      : await confirmedMutations.recurrentesCreate({
          nombre: trimmedName,
          frecuencia: resolvedFreq.frecuencia,
          intervalo: resolvedFreq.intervalo,
          fechaInicio,
          ...(fechaFin ? { fechaFin } : {}),
          moneda: summary.moneda,
          ...(summary.monto !== null ? { importe: summary.monto } : {}),
          datos: datos as unknown as Record<string, unknown>,
        });
    setSaving(false);

    if (!res.ok) {
      setError(res.error || t.common.errorTitle);
      return;
    }

    const returnedId =
      res.data && typeof res.data === 'object'
        ? String(
            (res.data as Record<string, unknown>).id ??
              ((res.data as Record<string, unknown>).recurrente as Record<string, unknown> | undefined)?.ID_Recurrente ??
              schedule?.id ??
              ''
          )
        : schedule?.id;
    const isActive = !isEdit || String(schedule?.estado || 'ACTIVO').toUpperCase() === 'ACTIVO';

    onSaved({
      mode: isEdit ? 'edit' : 'create',
      id: returnedId || undefined,
      name: trimmedName,
      isActive,
    });
    onClose();
  };

  const presetFrequencies: RecurrentFrequency[] = ['SEMANAL', 'MENSUAL', 'TRIMESTRAL', 'SEMESTRAL', 'ANUAL'];
  const customUnits: CustomFrequencyUnit[] = ['SEMANAL', 'MENSUAL', 'ANUAL'];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full sm:max-w-xl bg-white border border-slate-200 shadow-xl flex flex-col max-h-[94vh] rounded-t-2xl sm:rounded-2xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <h2 className="text-sm sm:text-base font-bold text-slate-900">
            {isEdit ? t.recurrentes.editarProgramacion : t.recurrentes.nuevaProgramacion}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label={t.recurrentes.cerrar}
            className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-3.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                {t.recurrentes.nombre}
              </label>
              <input
                type="text"
                required
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder={t.forms.nombrePlantillaPlaceholder}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 min-h-[38px] text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <MovementDatosFields
              editor={editor}
              onChange={setEditor}
              accounts={accounts}
              tcNum={effectiveTc}
            />

            {/* Schedule fields */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-3">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1.5">
                  <span className="text-[11px] font-semibold text-slate-600">
                    {t.recurrentes.frecuencia}
                  </span>
                  <span className="text-[11px] font-medium text-emerald-700">
                    {frequencySummary}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {presetFrequencies.map((freq) => {
                    const active = freqMode === freq;
                    return (
                      <button
                        key={freq}
                        type="button"
                        onClick={() => handleSelectFreqMode(freq)}
                        className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-400'
                        }`}
                      >
                        {t.recurrentes.frecuencias[freq]}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => handleSelectFreqMode('PERSONALIZADA')}
                    className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                      freqMode === 'PERSONALIZADA'
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-400'
                    }`}
                  >
                    {t.recurrentes.personalizada}
                  </button>
                </div>
              </div>

              {freqMode === 'PERSONALIZADA' && (
                <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-white p-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {t.recurrentes.cadaLabel} / {t.recurrentes.intervalo}
                    </label>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      required
                      value={intervaloText}
                      onChange={(e) => setIntervaloText(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 min-h-[38px] text-xs font-mono tabular-nums text-right text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {t.recurrentes.unidadLabel}
                    </label>
                    <select
                      value={customUnit}
                      onChange={(e) => setCustomUnit(e.target.value as CustomFrequencyUnit)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 min-h-[38px] text-xs font-medium text-slate-900 focus:border-emerald-600 focus:outline-none"
                    >
                      {customUnits.map((u) => (
                        <option key={u} value={u}>
                          {t.recurrentes.unidadesPlural[u]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {t.recurrentes.fechaInicio}
                  </label>
                  <input
                    type="date"
                    required
                    value={fechaInicio}
                    onChange={(e) => setFechaInicio(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 min-h-[38px] text-xs font-mono text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {t.recurrentes.fechaFin}
                  </label>
                  <input
                    type="date"
                    value={fechaFin}
                    onChange={(e) => setFechaFin(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 min-h-[38px] text-xs font-mono text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
              </div>

              {previewDates.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-slate-700">
                      {t.recurrentes.proximasFechasPreview}:
                    </span>
                    {previewDates.map((d, idx) => (
                      <span
                        key={d}
                        className={`rounded border px-2 py-0.5 font-mono text-[10px] ${
                          idx === 0
                            ? 'border-emerald-300 bg-emerald-50 font-semibold text-emerald-800'
                            : 'border-slate-200 bg-white text-slate-700'
                        }`}
                      >
                        {idx === 0 ? `${t.recurrentes.proximaEjecucionLabel}: ` : ''}
                        {formatDateDisplay(d)}
                      </span>
                    ))}
                  </div>
                  {isEdit && (
                    <p className="text-[10px] text-slate-500">
                      {t.recurrentes.vistaPreviaEdicionHint}
                    </p>
                  )}
                </div>
              )}
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 flex items-start gap-2"
              >
                <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}
          </div>

          <div className="px-4 sm:px-5 py-3 border-t border-slate-200 bg-slate-50/70 flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 min-h-[38px] text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              {t.recurrentes.cancelar}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 min-h-[38px] text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
            >
              {saving && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
              <span>
                {saving
                  ? isEdit
                    ? t.recurrentes.guardando
                    : t.recurrentes.creando
                  : isEdit
                    ? t.recurrentes.guardarCambios
                    : t.recurrentes.guardar}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ============================================================================
 * 3. Edit Pending Modal (Save Changes or Save & Confirm)
 * ============================================================================ */
interface PendienteEditModalProps {
  item: PendingRecurrentItem;
  accounts: AccountItem[];
  gestiones: GestionItem[];
  defaultTc: number | null;
  onClose: () => void;
  onDone: () => void;
}

export const PendienteEditModal: React.FC<PendienteEditModalProps> = ({
  item,
  accounts,
  gestiones,
  defaultTc,
  onClose,
  onDone,
}) => {
  const { t, lang } = useI18n();
  const { accountsById } = useAccountBuckets(accounts);

  const [fechaContable, setFechaContable] = useState<string>(
    () => item.fechaContable || item.fechaProgramada || item.fecha || todayIsoDate()
  );
  const [tcText, setTcText] = useState<string>(() => {
    const initialTc = defaultTc && defaultTc > 0 ? defaultTc : item.datos?.tc ?? 6.96;
    return formatRateInput(initialTc);
  });
  const [editor, setEditor] = useState<MovementDatosEditorState>(() =>
    initEditorStateFromDatos(item.datos)
  );
  const [saving, setSaving] = useState<'update' | 'confirm' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tcNum = useMemo(() => {
    const n = toNullableNumber(tcText);
    return n !== null && n > 0 ? n : null;
  }, [tcText]);

  const closedStatus = useMemo(
    () => isDateInClosedGestion(fechaContable, gestiones),
    [fechaContable, gestiones]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const buildValidatedCambios = (): { ok: true; cambios: Record<string, unknown> } | { ok: false; error: string } => {
    if (!fechaContable) {
      return { ok: false, error: t.forms.errFecha };
    }
    if (!tcNum || tcNum <= 0) {
      return { ok: false, error: t.forms.errTc };
    }

    const lineas = buildLineasFromEditor(editor, tcNum, accountsById);
    if (editor.tipo !== 'MANUAL') {
      if (!editor.primaryAccountId || !editor.counterAccountId) {
        return { ok: false, error: t.forms.errCuentas };
      }
      if (editor.tipo === 'TRASPASO' && editor.primaryAccountId === editor.counterAccountId) {
        return { ok: false, error: t.forms.errMismaCuenta };
      }
      const amt = toNullableNumber(editor.importeText);
      if (!amt || amt <= 0) {
        return { ok: false, error: t.forms.errImporte };
      }
    }

    const datos: RecurrentDatosPayload = {
      tipo: editor.tipo,
      fecha: fechaContable,
      tc: tcNum,
      lineas,
    };

    const check = validateRecurrentDatosDoubleEntry(datos, tcNum, accountsById);
    if (!check.ok) {
      return { ok: false, error: check.error || t.forms.errDesequilibrioBs };
    }

    return {
      ok: true,
      cambios: {
        fechaContable,
        Fecha_Contable: fechaContable,
        datos,
      },
    };
  };

  const handleSaveChangesOnly = async () => {
    setError(null);
    if (!item.id) return;
    const built = buildValidatedCambios();
    if (!built.ok) {
      setError(built.error);
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError(t.forms.errOffline);
      return;
    }
    setSaving('update');
    const res = await confirmedMutations.pendientesUpdate({
      id: item.id,
      cambios: built.cambios,
    });
    setSaving(null);
    if (!res.ok) {
      setError(res.error || t.common.errorTitle);
      return;
    }
    onDone();
    onClose();
  };

  const handleSaveAndConfirm = async () => {
    setError(null);
    if (!item.id) return;
    if (closedStatus.closed) {
      setError(t.recurrentes.gestionCerradaError);
      return;
    }
    const built = buildValidatedCambios();
    if (!built.ok) {
      setError(built.error);
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError(t.forms.errOffline);
      return;
    }
    setSaving('confirm');
    const res = await confirmedMutations.pendientesConfirm({
      id: item.id,
      cambios: built.cambios,
    });
    setSaving(null);
    if (!res.ok) {
      setError(res.error || t.common.errorTitle);
      return;
    }
    onDone();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full sm:max-w-xl bg-white border border-slate-200 shadow-xl flex flex-col max-h-[94vh] rounded-t-2xl sm:rounded-2xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
              {t.recurrentes.editarPendiente}
            </h2>
            {item.nombre && (
              <p className="text-[11px] text-slate-500 truncate">{item.nombre}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.recurrentes.cerrar}
            className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-3.5">
          {item.fechaProgramada && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 flex items-center justify-between gap-2">
              <span className="font-medium">{t.recurrentes.fechaProgramada}</span>
              <span className="font-mono font-semibold text-slate-900">
                {formatDateDisplay(item.fechaProgramada)}
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                {t.recurrentes.fechaContable}
              </label>
              <input
                type="date"
                required
                value={fechaContable}
                onChange={(e) => setFechaContable(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 min-h-[38px] text-xs font-mono text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold text-slate-600">{t.forms.tc}</label>
                {defaultTc && defaultTc > 0 && (
                  <button
                    type="button"
                    onClick={() => setTcText(formatRateInput(defaultTc))}
                    className="text-[10px] font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                  >
                    {t.recurrentes.usarTcVigente} ({formatAmount(defaultTc, lang)})
                  </button>
                )}
              </div>
              <input
                type="text"
                inputMode="decimal"
                required
                value={tcText}
                onChange={(e) => setTcText(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 min-h-[38px] text-xs font-mono tabular-nums text-right text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>
          </div>

          {closedStatus.closed && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{t.recurrentes.gestionCerradaError}</span>
            </div>
          )}

          <MovementDatosFields
            editor={editor}
            onChange={setEditor}
            accounts={accounts}
            tcNum={tcNum}
          />

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 flex items-start gap-2"
            >
              <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="px-4 sm:px-5 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={saving !== null}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 min-h-[38px] text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            {t.recurrentes.cancelar}
          </button>
          <button
            type="button"
            onClick={() => void handleSaveChangesOnly()}
            disabled={saving !== null}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 min-h-[38px] text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
          >
            {saving === 'update' && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
            <span>{saving === 'update' ? t.recurrentes.guardando : t.recurrentes.guardarCambios}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSaveAndConfirm()}
            disabled={saving !== null || closedStatus.closed}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 min-h-[38px] text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
          >
            {saving === 'confirm' && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
            <span>{saving === 'confirm' ? t.recurrentes.confirmando : t.recurrentes.guardarYConfirmar}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 4. Confirm All in Batches Modal (max 20 per call)
 * ============================================================================ */
interface ConfirmAllModalProps {
  items: PendingRecurrentItem[];
  gestiones: GestionItem[];
  onClose: () => void;
  onFinished: () => void;
}

export const ConfirmAllModal: React.FC<ConfirmAllModalProps> = ({
  items,
  gestiones,
  onClose,
  onFinished,
}) => {
  const { t, lang } = useI18n();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<BatchConfirmProgress | null>(null);
  const [result, setResult] = useState<BatchConfirmAggregateResult | null>(null);

  const eligibleItems = useMemo(() => {
    return items.filter((item) => {
      if (!item.id) return false;
      const fecha = item.fechaContable || item.fechaProgramada || item.fecha || '';
      return !isDateInClosedGestion(fecha, gestiones).closed;
    });
  }, [items, gestiones]);

  const closedBlockedCount = items.length - eligibleItems.length;
  const recoverableCount = eligibleItems.filter(
    (item) => String(item.estado || '').toUpperCase() === 'CONFIRMANDO'
  ).length;

  const handleRun = async () => {
    const ids = eligibleItems.map((i) => i.id!).filter(Boolean);
    if (ids.length === 0) return;
    setRunning(true);
    setResult(null);
    const agg = await confirmPendientesInBatches({
      ids,
      onProgress: (p) => setProgress(p),
    });
    setRunning(false);
    setResult(agg);
    if (agg.totalConfirmados > 0) {
      onFinished();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full sm:max-w-lg bg-white border border-slate-200 shadow-xl flex flex-col max-h-[90vh] rounded-t-2xl sm:rounded-2xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
          <h2 className="text-sm sm:text-base font-bold text-slate-900">
            {t.recurrentes.confirmarTodosTitle}
          </h2>
          {!running && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t.recurrentes.cerrar}
              className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="p-4 sm:p-5 space-y-3 overflow-y-auto text-xs">
          <p className="text-slate-600">{t.recurrentes.confirmarTodosDesc}</p>

          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-slate-600">{t.recurrentes.pendientesTitle}</span>
              <span className="font-mono font-bold text-slate-900">{eligibleItems.length}</span>
            </div>
            {recoverableCount > 0 && (
              <p className="text-[11px] text-amber-700">
                {t.recurrentes.confirmandoRecuperable}: {recoverableCount}
              </p>
            )}
            {closedBlockedCount > 0 && (
              <p className="text-[11px] text-red-700">
                {t.recurrentes.gestionCerradaShort}: {closedBlockedCount}
              </p>
            )}
          </div>

          {!result && (
            <div className="max-h-44 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
              {eligibleItems.slice(0, 30).map((item) => (
                <div key={item.id} className="px-3 py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-slate-800 truncate">
                      {item.nombre || item.glosa1 || item.id}
                    </p>
                    <p className="text-[11px] text-slate-500 font-mono">
                      {formatDateDisplay(item.fechaContable || item.fechaProgramada)}
                    </p>
                  </div>
                  <span className="font-mono font-semibold text-slate-900 shrink-0">
                    {item.monto !== null && item.monto !== undefined
                      ? `${formatAmount(item.monto, lang)} ${item.moneda || ''}`.trim()
                      : '—'}
                  </span>
                </div>
              ))}
              {eligibleItems.length > 30 && (
                <div className="px-3 py-1.5 text-[11px] text-slate-500 text-center">
                  +{eligibleItems.length - 30}
                </div>
              )}
            </div>
          )}

          {running && progress && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 space-y-2">
              <div className="flex items-center justify-between text-emerald-900 font-semibold">
                <span className="inline-flex items-center gap-1.5">
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  <span>
                    {t.recurrentes.progresoLote} {progress.batchIndex} {t.recurrentes.deLabel}{' '}
                    {progress.totalBatches}
                  </span>
                </span>
                <span className="font-mono">
                  {progress.processedIds}/{progress.totalIds}
                </span>
              </div>
              <div className="h-2 rounded-full bg-emerald-100 overflow-hidden">
                <div
                  className="h-full bg-emerald-600 transition-all"
                  style={{
                    width: `${Math.round((progress.processedIds / Math.max(1, progress.totalIds)) * 100)}%`,
                  }}
                />
              </div>
            </div>
          )}

          {result && (
            <div
              className={`rounded-xl border p-3 space-y-2 ${
                result.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                  : 'border-amber-200 bg-amber-50 text-amber-950'
              }`}
            >
              <div className="flex items-center gap-2 font-semibold">
                {result.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                )}
                <span>{t.recurrentes.loteCompletado}</span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-[11px]">
                <div>
                  <span className="text-slate-500 block">{t.recurrentes.confirmadosLabel}</span>
                  <strong className="font-mono text-sm">{result.totalConfirmados}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">{t.recurrentes.erroresLabel}</span>
                  <strong className="font-mono text-sm">{result.errores.length}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">{t.recurrentes.restantesLabel}</span>
                  <strong className="font-mono text-sm">{result.restantes}</strong>
                </div>
              </div>
              {result.error && <p className="text-red-700">{result.error}</p>}
              {result.errores.length > 0 && (
                <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-red-800 max-h-28 overflow-y-auto">
                  {result.errores.map((er, idx) => (
                    <li key={idx}>
                      {er.id ? `${er.id}: ` : ''}
                      {er.error}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="px-4 sm:px-5 py-3 border-t border-slate-200 bg-slate-50/70 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 min-h-[38px] text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
          >
            {result ? t.recurrentes.cerrar : t.recurrentes.cancelar}
          </button>
          {!result && (
            <button
              type="button"
              disabled={running || eligibleItems.length === 0}
              onClick={() => void handleRun()}
              className="rounded-lg bg-emerald-600 px-4 py-2 min-h-[38px] text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
            >
              {running
                ? t.recurrentes.confirmando
                : `${t.recurrentes.confirmarEnLotesBtn} (${eligibleItems.length})`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export function renderAccountNamesInline(
  datos: RecurrentDatosPayload | null | undefined,
  accounts: AccountItem[],
  lang: 'es' | 'de'
): string {
  if (!datos?.lineas || datos.lineas.length === 0) return '';
  const byId = new Map<string, AccountItem>();
  for (const a of accounts) {
    byId.set(a.id, a);
    byId.set(a.codigo, a);
  }
  const seen = new Set<string>();
  const names: string[] = [];
  for (const l of datos.lineas) {
    const acc = byId.get(l.ID_Cuenta);
    const label = acc ? getAccountDisplayName(acc, lang) : '';
    if (label && !seen.has(label)) {
      seen.add(label);
      names.push(label);
    }
  }
  return names.join(' → ');
}
