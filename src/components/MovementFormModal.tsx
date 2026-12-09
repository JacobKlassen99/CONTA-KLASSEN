import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Plus,
  RefreshCw,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { formatMonetaryInput, formatRateInput } from '../local/historicoHelpers';
import { normalizePreviewResponse } from '../local/normalizers';
import { confirmedMutations, previewAsiento } from '../local/syncEngine';
import type {
  AccountItem,
  AsientoCreatePayload,
  AsientoDetailRecord,
  AsientoLinePayload,
  AsientoPreviewResult,
  AsientoTipo,
  AsientoUpdatePayload,
  CurrencyCode,
  MovementDraftType,
} from '../types/accounting';
import {
  createRequestId,
  formatAmount,
  getAccountDisplayName,
  todayIsoDate,
  toNullableNumber,
} from '../utils/format';
import { AccountCombobox } from './AccountCombobox';

export interface DraftAsientoInput {
  tipo?: AsientoTipo | string;
  fecha?: string;
  tc?: number | null;
  glosa1?: string;
  glosa2?: string;
  draftHint?: string;
  useCurrentDateAndTc?: boolean;
  lineas: AsientoDetailRecord['lineas'];
}

interface MovementFormModalProps {
  mode: MovementDraftType;
  accounts: AccountItem[];
  defaultTc: number | null;
  editAsiento?: AsientoDetailRecord | null;
  draftAsiento?: DraftAsientoInput | null;
  onClose: () => void;
  onSaved?: () => void;
}

interface ManualRowState {
  uid: string;
  accountId: string;
  glosa1: string;
  glosa2: string;
  monedaOriginal: CurrencyCode;
  lado: 'debe' | 'haber' | null;
  importeOriginal: number | null;
  debeBsText: string;
  haberBsText: string;
  debeUsdText: string;
  haberUsdText: string;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function numToInputText(val: number | null | undefined): string {
  return formatMonetaryInput(val);
}

function makeEmptyManualRow(): ManualRowState {
  return {
    uid: createRequestId('row'),
    accountId: '',
    glosa1: '',
    glosa2: '',
    monedaOriginal: 'Bs',
    lado: null,
    importeOriginal: null,
    debeBsText: '',
    haberBsText: '',
    debeUsdText: '',
    haberUsdText: '',
  };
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

function resolveInitialFormMode(
  mode: MovementDraftType,
  editAsiento?: AsientoDetailRecord | null,
  draftAsiento?: DraftAsientoInput | null
): MovementDraftType {
  if (draftAsiento) {
    const tipo = String(draftAsiento.tipo || '').toUpperCase();
    if (draftAsiento.lineas.length === 2) {
      if (tipo === 'INGRESO') return 'ingreso';
      if (tipo === 'GASTO') return 'gasto';
      if (tipo === 'TRASPASO') return 'traspaso';
    }
    return 'asiento';
  }
  if (!editAsiento) return mode;
  const tipo = String(editAsiento.tipo || '').toUpperCase();
  if (editAsiento.lineas.length !== 2) return 'asiento';
  if (tipo === 'INGRESO') return 'ingreso';
  if (tipo === 'GASTO') return 'gasto';
  if (tipo === 'TRASPASO') return 'traspaso';
  return 'asiento';
}

export const MovementFormModal: React.FC<MovementFormModalProps> = ({
  mode,
  accounts,
  defaultTc,
  editAsiento,
  draftAsiento,
  onClose,
  onSaved,
}) => {
  const { t, lang } = useI18n();
  const isEditing = Boolean(editAsiento);
  const effectiveMode = useMemo(
    () => resolveInitialFormMode(mode, editAsiento, draftAsiento),
    [mode, editAsiento, draftAsiento]
  );

  // Persistent requestId per operation — preserved across retries to prevent duplicates
  const requestIdRef = useRef<string>(createRequestId('req'));

  // Account maps & filtered lists (never allow group accounts)
  const accountsById = useMemo(() => {
    const map = new Map<string, AccountItem>();
    for (const acc of accounts) {
      map.set(acc.id, acc);
      map.set(acc.codigo, acc);
    }
    return map;
  }, [accounts]);

  const imputableAccounts = useMemo(() => {
    return accounts.filter((a) => !a.esGrupo && a.permiteMovimientos !== false && a.activa !== false);
  }, [accounts]);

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

  // Shared header fields
  const [fecha, setFecha] = useState<string>(() => {
    if (editAsiento?.fecha) return editAsiento.fecha;
    if (draftAsiento?.useCurrentDateAndTc) return todayIsoDate();
    return draftAsiento?.fecha || todayIsoDate();
  });
  const [tcText, setTcText] = useState<string>(() => {
    if (editAsiento?.tc !== undefined && editAsiento?.tc !== null) {
      return formatRateInput(editAsiento.tc);
    }
    if (draftAsiento?.useCurrentDateAndTc) {
      return formatRateInput(defaultTc);
    }
    const initTc = draftAsiento?.tc ?? defaultTc;
    return formatRateInput(initTc);
  });

  // Glosa 2 visibility: hidden by default, auto-shown when editing/duplicating an entry that has Glosa_2
  const [showGlosa2, setShowGlosa2] = useState<boolean>(() => {
    const lines = editAsiento?.lineas || draftAsiento?.lineas;
    if (!lines) return Boolean(draftAsiento?.glosa2 && draftAsiento.glosa2.trim());
    return lines.some((l) => Boolean(l.Glosa_2 && l.Glosa_2.trim()));
  });

  // Simple forms state (Ingreso / Gasto / Traspaso)
  const [primaryAccountId, setPrimaryAccountId] = useState<string>(''); // Ítem ingreso / Ítem gasto / Cuenta origen
  const [counterAccountId, setCounterAccountId] = useState<string>(''); // Recibido en / Pagado desde / Cuenta destino
  const [glosa1, setGlosa1] = useState<string>('');
  const [glosa2, setGlosa2] = useState<string>('');
  const [moneda, setMoneda] = useState<CurrencyCode>('Bs');
  const [importeText, setImporteText] = useState<string>('');
  const [showAccountingPreview, setShowAccountingPreview] = useState<boolean>(false);

  // Manual form state
  const [manualRows, setManualRows] = useState<ManualRowState[]>(() => [
    makeEmptyManualRow(),
    makeEmptyManualRow(),
  ]);

  // Hydrate initial values when editing an existing asiento or preloading a draft
  useEffect(() => {
    const source = editAsiento || draftAsiento;
    if (!source) return;
    if (draftAsiento?.useCurrentDateAndTc && !editAsiento) {
      setFecha(todayIsoDate());
      if (defaultTc && defaultTc > 0) {
        setTcText(formatRateInput(defaultTc));
      }
    } else {
      setFecha(source.fecha || todayIsoDate());
      if (source.tc && source.tc > 0) {
        setTcText(formatRateInput(source.tc));
      }
    }
    const hasG2 =
      source.lineas.some((l) => Boolean(l.Glosa_2 && l.Glosa_2.trim())) ||
      Boolean(source.glosa2 && source.glosa2.trim());
    setShowGlosa2(hasG2);

    if (effectiveMode !== 'asiento' && source.lineas.length === 2) {
      const debeLine = source.lineas.find((l) => l.debeBs > 0 || l.Debe_Original > 0);
      const haberLine = source.lineas.find((l) => l.haberBs > 0 || l.Haber_Original > 0);
      if (debeLine && haberLine) {
        if (effectiveMode === 'ingreso') {
          setCounterAccountId(debeLine.ID_Cuenta);
          setPrimaryAccountId(haberLine.ID_Cuenta);
          setMoneda(debeLine.Moneda_Original === 'USD' ? 'USD' : 'Bs');
          setImporteText(numToInputText(debeLine.Debe_Original || (debeLine.Moneda_Original === 'USD' ? debeLine.debeUsd : debeLine.debeBs)));
        } else if (effectiveMode === 'gasto') {
          setPrimaryAccountId(debeLine.ID_Cuenta);
          setCounterAccountId(haberLine.ID_Cuenta);
          setMoneda(debeLine.Moneda_Original === 'USD' ? 'USD' : 'Bs');
          setImporteText(numToInputText(debeLine.Debe_Original || (debeLine.Moneda_Original === 'USD' ? debeLine.debeUsd : debeLine.debeBs)));
        } else if (effectiveMode === 'traspaso') {
          setPrimaryAccountId(haberLine.ID_Cuenta); // origen
          setCounterAccountId(debeLine.ID_Cuenta); // destino
          setMoneda(haberLine.Moneda_Original === 'USD' ? 'USD' : 'Bs');
          setImporteText(numToInputText(haberLine.Haber_Original || (haberLine.Moneda_Original === 'USD' ? haberLine.haberUsd : haberLine.haberBs)));
        }
        setGlosa1(debeLine.Glosa_1 || haberLine.Glosa_1 || source.glosa1 || '');
        setGlosa2(debeLine.Glosa_2 || haberLine.Glosa_2 || source.glosa2 || '');
      }
    } else if (source.lineas.length > 0) {
      const effectiveRate =
        draftAsiento?.useCurrentDateAndTc && !editAsiento
          ? defaultTc && defaultTc > 0
            ? defaultTc
            : source.tc ?? null
          : source.tc ?? defaultTc ?? null;
      const hydrated: ManualRowState[] = source.lineas.map((l) => {
        const isDebe = l.Debe_Original > 0 || l.debeBs > 0 || l.debeUsd > 0;
        const mon: CurrencyCode = l.Moneda_Original === 'USD' ? 'USD' : 'Bs';
        const origVal = isDebe
          ? (l.Debe_Original || (mon === 'USD' ? l.debeUsd : l.debeBs))
          : (l.Haber_Original || (mon === 'USD' ? l.haberUsd : l.haberBs));
        const derivedDebeBs =
          mon === 'Bs' ? origVal : effectiveRate ? round2(origVal * effectiveRate) : l.debeBs;
        const derivedDebeUsd =
          mon === 'USD' ? origVal : effectiveRate ? round2(origVal / effectiveRate) : l.debeUsd;
        const derivedHaberBs =
          mon === 'Bs' ? origVal : effectiveRate ? round2(origVal * effectiveRate) : l.haberBs;
        const derivedHaberUsd =
          mon === 'USD' ? origVal : effectiveRate ? round2(origVal / effectiveRate) : l.haberUsd;
        return {
          uid: createRequestId('row'),
          accountId: l.ID_Cuenta,
          glosa1: l.Glosa_1 || '',
          glosa2: l.Glosa_2 || '',
          monedaOriginal: mon,
          lado: origVal > 0 ? (isDebe ? 'debe' : 'haber') : null,
          importeOriginal: origVal > 0 ? origVal : null,
          debeBsText: isDebe && origVal > 0 ? numToInputText(derivedDebeBs) : numToInputText(l.debeBs),
          haberBsText: !isDebe && origVal > 0 ? numToInputText(derivedHaberBs) : numToInputText(l.haberBs),
          debeUsdText: isDebe && origVal > 0 ? numToInputText(derivedDebeUsd) : numToInputText(l.debeUsd),
          haberUsdText: !isDebe && origVal > 0 ? numToInputText(derivedHaberUsd) : numToInputText(l.haberUsd),
        };
      });
      while (hydrated.length < 2) {
        const extra = makeEmptyManualRow();
        if (draftAsiento && source.lineas[0]) {
          extra.glosa1 = source.lineas[0].Glosa_1 || draftAsiento.glosa1 || '';
          extra.glosa2 = source.lineas[0].Glosa_2 || draftAsiento.glosa2 || '';
          extra.monedaOriginal = source.lineas[0].Moneda_Original === 'USD' ? 'USD' : 'Bs';
        }
        hydrated.push(extra);
      }
      setManualRows(hydrated);
    }
  }, [editAsiento, draftAsiento, effectiveMode, defaultTc]);

  // Keep default TC updated if loaded asynchronously on new form
  useEffect(() => {
    if (!editAsiento && !draftAsiento && !tcText && defaultTc && defaultTc > 0) {
      setTcText(formatRateInput(defaultTc));
    }
  }, [defaultTc, editAsiento, draftAsiento, tcText]);

  // Escape to close modal
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const tcNum = useMemo(() => {
    const n = toNullableNumber(tcText);
    return n !== null && n > 0 ? n : null;
  }, [tcText]);

  const importeNum = useMemo(() => {
    const n = toNullableNumber(importeText);
    return n !== null && n > 0 ? n : null;
  }, [importeText]);

  const equivalentAmount = useMemo(() => {
    if (!importeNum || !tcNum) return null;
    return moneda === 'Bs' ? round2(importeNum / tcNum) : round2(importeNum * tcNum);
  }, [importeNum, tcNum, moneda]);

  const primaryAccount = useMemo(
    () => (primaryAccountId ? accountsById.get(primaryAccountId) || null : null),
    [accountsById, primaryAccountId]
  );
  const counterAccount = useMemo(
    () => (counterAccountId ? accountsById.get(counterAccountId) || null : null),
    [accountsById, counterAccountId]
  );

  // Auto-select currency from liquidity/origin account on new simple forms if user hasn't typed amount yet
  const handleSelectCounterAccount = (accId: string, acc: AccountItem | null) => {
    setCounterAccountId(accId);
    if (!isEditing && !importeText && acc?.moneda) {
      const m = acc.moneda.toUpperCase();
      if (m === 'USD') setMoneda('USD');
      else if (m === 'BS') setMoneda('Bs');
    }
  };

  const handleSelectPrimaryAccount = (accId: string, acc: AccountItem | null) => {
    setPrimaryAccountId(accId);
    if (effectiveMode === 'traspaso' && !isEditing && !importeText && acc?.moneda) {
      const m = acc.moneda.toUpperCase();
      if (m === 'USD') setMoneda('USD');
      else if (m === 'BS') setMoneda('Bs');
    }
  };

  // Detect cross-currency transfer
  const origenCurrency: CurrencyCode = primaryAccount?.moneda?.toUpperCase() === 'USD' ? 'USD' : 'Bs';
  const destinoCurrency: CurrencyCode = counterAccount?.moneda?.toUpperCase() === 'USD' ? 'USD' : 'Bs';
  const isCrossCurrencyTransfer =
    effectiveMode === 'traspaso' &&
    Boolean(primaryAccount?.moneda) &&
    Boolean(counterAccount?.moneda) &&
    origenCurrency !== destinoCurrency;

  const transferAmounts = useMemo(() => {
    if (!importeNum || !tcNum) return null;
    const bsAmount = moneda === 'Bs' ? round2(importeNum) : round2(importeNum * tcNum);
    const usdAmount = moneda === 'USD' ? round2(importeNum) : round2(importeNum / tcNum);
    return {
      bsAmount,
      usdAmount,
      origenOriginal: origenCurrency === 'USD' ? usdAmount : bsAmount,
      destinoOriginal: destinoCurrency === 'USD' ? usdAmount : bsAmount,
    };
  }, [importeNum, tcNum, moneda, origenCurrency, destinoCurrency]);

  // Manual row numeric helper: re-compute derived currency when TC changes
  useEffect(() => {
    if (effectiveMode !== 'asiento' || !tcNum) return;
    setManualRows((prev) =>
      prev.map((row) => {
        if (!row.lado || row.importeOriginal === null || row.importeOriginal <= 0) return row;
        if (row.monedaOriginal === 'Bs') {
          const usd = round2(row.importeOriginal / tcNum);
          return row.lado === 'debe'
            ? { ...row, debeUsdText: numToInputText(usd) }
            : { ...row, haberUsdText: numToInputText(usd) };
        } else {
          const bs = round2(row.importeOriginal * tcNum);
          return row.lado === 'debe'
            ? { ...row, debeBsText: numToInputText(bs) }
            : { ...row, haberBsText: numToInputText(bs) };
        }
      })
    );
  }, [tcNum, effectiveMode]);

  const updateManualAmount = (
    uid: string,
    field: 'debeBs' | 'haberBs' | 'debeUsd' | 'haberUsd',
    rawText: string
  ) => {
    const parsed = toNullableNumber(rawText);
    const isBs = field === 'debeBs' || field === 'haberBs';
    const lado: 'debe' | 'haber' = field === 'debeBs' || field === 'debeUsd' ? 'debe' : 'haber';

    setManualRows((prev) =>
      prev.map((row) => {
        if (row.uid !== uid) return row;
        if (!rawText.trim() || parsed === null || parsed <= 0) {
          return {
            ...row,
            lado: null,
            importeOriginal: null,
            debeBsText: field === 'debeBs' ? rawText : '',
            haberBsText: field === 'haberBs' ? rawText : '',
            debeUsdText: field === 'debeUsd' ? rawText : '',
            haberUsdText: field === 'haberUsd' ? rawText : '',
          };
        }

        const otherVal = tcNum
          ? isBs
            ? round2(parsed / tcNum)
            : round2(parsed * tcNum)
          : null;

        if (lado === 'debe') {
          return {
            ...row,
            monedaOriginal: isBs ? 'Bs' : 'USD',
            lado: 'debe',
            importeOriginal: parsed,
            debeBsText: isBs ? rawText : numToInputText(otherVal),
            debeUsdText: isBs ? numToInputText(otherVal) : rawText,
            haberBsText: '',
            haberUsdText: '',
          };
        }

        return {
          ...row,
          monedaOriginal: isBs ? 'Bs' : 'USD',
          lado: 'haber',
          importeOriginal: parsed,
          haberBsText: isBs ? rawText : numToInputText(otherVal),
          haberUsdText: isBs ? numToInputText(otherVal) : rawText,
          debeBsText: '',
          debeUsdText: '',
        };
      })
    );
  };

  // Build exact backend payload lines
  const builtLines = useMemo<AsientoLinePayload[]>(() => {
    const g1 = glosa1.trim();
    const g2 = showGlosa2 ? glosa2.trim() : '';

    if (effectiveMode === 'ingreso') {
      if (!primaryAccountId || !counterAccountId || !importeNum) return [];
      return [
        {
          ID_Cuenta: counterAccountId,
          Moneda_Original: moneda,
          Debe_Original: round2(importeNum),
          Haber_Original: 0,
          Glosa_1: g1,
          Glosa_2: g2,
        },
        {
          ID_Cuenta: primaryAccountId,
          Moneda_Original: moneda,
          Debe_Original: 0,
          Haber_Original: round2(importeNum),
          Glosa_1: g1,
          Glosa_2: g2,
        },
      ];
    }

    if (effectiveMode === 'gasto') {
      if (!primaryAccountId || !counterAccountId || !importeNum) return [];
      return [
        {
          ID_Cuenta: primaryAccountId,
          Moneda_Original: moneda,
          Debe_Original: round2(importeNum),
          Haber_Original: 0,
          Glosa_1: g1,
          Glosa_2: g2,
        },
        {
          ID_Cuenta: counterAccountId,
          Moneda_Original: moneda,
          Debe_Original: 0,
          Haber_Original: round2(importeNum),
          Glosa_1: g1,
          Glosa_2: g2,
        },
      ];
    }

    if (effectiveMode === 'traspaso') {
      if (!primaryAccountId || !counterAccountId || !importeNum || !tcNum) return [];
      if (isCrossCurrencyTransfer && transferAmounts) {
        return [
          {
            ID_Cuenta: counterAccountId,
            Moneda_Original: destinoCurrency,
            Debe_Original: transferAmounts.destinoOriginal,
            Haber_Original: 0,
            Glosa_1: g1,
            Glosa_2: g2,
          },
          {
            ID_Cuenta: primaryAccountId,
            Moneda_Original: origenCurrency,
            Debe_Original: 0,
            Haber_Original: transferAmounts.origenOriginal,
            Glosa_1: g1,
            Glosa_2: g2,
          },
        ];
      }
      return [
        {
          ID_Cuenta: counterAccountId,
          Moneda_Original: moneda,
          Debe_Original: round2(importeNum),
          Haber_Original: 0,
          Glosa_1: g1,
          Glosa_2: g2,
        },
        {
          ID_Cuenta: primaryAccountId,
          Moneda_Original: moneda,
          Debe_Original: 0,
          Haber_Original: round2(importeNum),
          Glosa_1: g1,
          Glosa_2: g2,
        },
      ];
    }

    // Manual mode
    const out: AsientoLinePayload[] = [];
    for (const row of manualRows) {
      if (!row.accountId || !row.lado || row.importeOriginal === null || row.importeOriginal <= 0) {
        continue;
      }
      out.push({
        ID_Cuenta: row.accountId,
        Moneda_Original: row.monedaOriginal,
        Debe_Original: row.lado === 'debe' ? round2(row.importeOriginal) : 0,
        Haber_Original: row.lado === 'haber' ? round2(row.importeOriginal) : 0,
        Glosa_1: row.glosa1.trim(),
        Glosa_2: showGlosa2 ? row.glosa2.trim() : '',
      });
    }
    return out;
  }, [
    effectiveMode,
    primaryAccountId,
    counterAccountId,
    importeNum,
    tcNum,
    moneda,
    glosa1,
    glosa2,
    showGlosa2,
    isCrossCurrencyTransfer,
    transferAmounts,
    destinoCurrency,
    origenCurrency,
    manualRows,
  ]);

  // Local computed preview lines & totals (used immediately before server preview responds)
  const localPreviewSummary = useMemo(() => {
    const rate = tcNum || 0;
    const rows = builtLines.map((l) => {
      const acc = accountsById.get(l.ID_Cuenta);
      const debeBs =
        l.Moneda_Original === 'Bs' ? l.Debe_Original : rate ? round2(l.Debe_Original * rate) : 0;
      const haberBs =
        l.Moneda_Original === 'Bs' ? l.Haber_Original : rate ? round2(l.Haber_Original * rate) : 0;
      const debeUsd =
        l.Moneda_Original === 'USD' ? l.Debe_Original : rate ? round2(l.Debe_Original / rate) : 0;
      const haberUsd =
        l.Moneda_Original === 'USD' ? l.Haber_Original : rate ? round2(l.Haber_Original / rate) : 0;
      return {
        ...l,
        codigo: acc?.codigo || l.ID_Cuenta,
        nombre: acc ? getAccountDisplayName(acc, lang) : l.ID_Cuenta,
        debeBs,
        haberBs,
        debeUsd,
        haberUsd,
      };
    });

    const totalDebeBs = round2(rows.reduce((s, r) => s + r.debeBs, 0));
    const totalHaberBs = round2(rows.reduce((s, r) => s + r.haberBs, 0));
    const totalDebeUsd = round2(rows.reduce((s, r) => s + r.debeUsd, 0));
    const totalHaberUsd = round2(rows.reduce((s, r) => s + r.haberUsd, 0));
    const diffBs = round2(totalDebeBs - totalHaberBs);
    const diffUsd = round2(totalDebeUsd - totalHaberUsd);

    return {
      rows,
      totalDebeBs,
      totalHaberBs,
      totalDebeUsd,
      totalHaberUsd,
      diffBs,
      diffUsd,
      isBalancedBs: rows.length >= 2 && totalDebeBs > 0 && Math.abs(diffBs) <= 0.01,
    };
  }, [builtLines, tcNum, accountsById, lang]);

  // Preview & Save state
  const [previewData, setPreviewData] = useState<AsientoPreviewResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewSignature, setPreviewSignature] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Save-as-template inline state
  const [saveTplOpen, setSaveTplOpen] = useState(false);
  const [tplNombre, setTplNombre] = useState('');
  const [tplFavorita, setTplFavorita] = useState(false);
  const [tplSaving, setTplSaving] = useState(false);
  const [tplSuccessMsg, setTplSuccessMsg] = useState<string | null>(null);

  const backendTipo: AsientoTipo =
    effectiveMode === 'ingreso'
      ? 'INGRESO'
      : effectiveMode === 'gasto'
        ? 'GASTO'
        : effectiveMode === 'traspaso'
          ? 'TRASPASO'
          : 'MANUAL';

  const buildRequestPayload = useCallback((): AsientoCreatePayload | AsientoUpdatePayload | null => {
    if (!fecha || !tcNum || builtLines.length < 2) return null;
    const base: AsientoCreatePayload = {
      fecha,
      tc: tcNum,
      tipo: backendTipo,
      requestId: requestIdRef.current,
      lineas: builtLines,
    };
    if (isEditing && editAsiento) {
      return {
        ...base,
        id: editAsiento.id,
        version: editAsiento.version,
      };
    }
    return base;
  }, [fecha, tcNum, backendTipo, builtLines, isEditing, editAsiento]);

  const currentPayloadSignature = useMemo(() => {
    return JSON.stringify({ fecha, tc: tcNum, tipo: backendTipo, lineas: builtLines });
  }, [fecha, tcNum, backendTipo, builtLines]);

  // Clear outdated server preview whenever form inputs change
  useEffect(() => {
    if (previewSignature && previewSignature !== currentPayloadSignature) {
      setPreviewData(null);
      setPreviewSignature('');
    }
  }, [currentPayloadSignature, previewSignature]);

  const validateClientSide = (): string | null => {
    if (!fecha) return t.forms.errFecha;
    if (!tcNum || tcNum <= 0) return t.forms.errTc;

    if (effectiveMode !== 'asiento') {
      if (!primaryAccountId || !counterAccountId) return t.forms.errCuentas;
      if (effectiveMode === 'traspaso' && primaryAccountId === counterAccountId) {
        return t.forms.errMismaCuenta;
      }
      if (!importeNum || importeNum <= 0) return t.forms.errImporte;
    } else {
      if (builtLines.length < 2) return t.forms.errMinLineas;
      if (!localPreviewSummary.isBalancedBs) return t.forms.errDesequilibrioBs;
    }
    return null;
  };

  const runServerPreview = useCallback(async (): Promise<{
    ok: boolean;
    result?: AsientoPreviewResult;
    error?: string;
  }> => {
    const payload = buildRequestPayload();
    if (!payload) return { ok: false, error: t.forms.errMinLineas };
    if (!navigator.onLine) {
      return { ok: false, error: t.forms.errOffline };
    }
    setPreviewLoading(true);
    const res = await previewAsiento(payload as unknown as Record<string, unknown>);
    setPreviewLoading(false);
    if (!res.ok) {
      return { ok: false, error: res.error };
    }
    const normalized = normalizePreviewResponse(res.data);
    setPreviewData(normalized);
    setPreviewSignature(currentPayloadSignature);
    return { ok: true, result: normalized };
  }, [buildRequestPayload, currentPayloadSignature, t.forms.errMinLineas, t.forms.errOffline]);

  // Automatic debounced preview for Gasto (to show negative balance warnings proactively) or when Ver asiento is open
  useEffect(() => {
    const shouldAutoPreview =
      (effectiveMode === 'gasto' || showAccountingPreview) &&
      builtLines.length >= 2 &&
      Boolean(fecha) &&
      Boolean(tcNum) &&
      (effectiveMode !== 'asiento' || localPreviewSummary.isBalancedBs) &&
      navigator.onLine;

    if (!shouldAutoPreview) return;
    if (previewSignature === currentPayloadSignature) return;

    const timer = window.setTimeout(() => {
      void runServerPreview();
    }, 450);

    return () => window.clearTimeout(timer);
  }, [
    effectiveMode,
    showAccountingPreview,
    builtLines.length,
    fecha,
    tcNum,
    localPreviewSummary.isBalancedBs,
    previewSignature,
    currentPayloadSignature,
    runServerPreview,
  ]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const validationErr = validateClientSide();
    if (validationErr) {
      setError(validationErr);
      return;
    }

    if (!navigator.onLine) {
      setError(t.forms.errOffline);
      return;
    }

    const payload = buildRequestPayload();
    if (!payload) return;

    // Step 1: Verify with contabilidad.preview if not yet verified for this exact payload
    let activePreview = previewSignature === currentPayloadSignature ? previewData : null;
    if (!activePreview) {
      const previewRes = await runServerPreview();
      if (!previewRes.ok) {
        setError(previewRes.error || t.common.errorTitle);
        return;
      }
      activePreview = previewRes.result || null;
      // If backend returned warnings (e.g., negative balance), pause once so the user explicitly reviews & confirms!
      if (activePreview && activePreview.advertencias.length > 0) {
        setShowAccountingPreview(true);
        return;
      }
    }

    // Step 2: Save with persistent requestId (same requestId kept if retry needed)
    setSaving(true);
    const saveRes = isEditing
      ? await confirmedMutations.contabilidadUpdate(payload as unknown as Record<string, unknown>)
      : await confirmedMutations.contabilidadCreate(payload as unknown as Record<string, unknown>);
    setSaving(false);

    if (!saveRes.ok) {
      setError(saveRes.error || t.common.errorTitle);
      return;
    }

    // Success! Generate fresh requestId only after confirmed completion
    requestIdRef.current = createRequestId('req');
    onSaved?.();
    onClose();
  };

  // Manual Excel-like Enter navigation across cells
  const gridRefs = useRef<Map<string, HTMLElement>>(new Map());
  const registerCellRef = (rowIdx: number, colKey: string) => (el: HTMLElement | null) => {
    const key = `${rowIdx}:${colKey}`;
    if (el) gridRefs.current.set(key, el);
    else gridRefs.current.delete(key);
  };

  const manualColOrder = useMemo(() => {
    return showGlosa2
      ? ['account', 'glosa1', 'glosa2', 'debeBs', 'haberBs', 'debeUsd', 'haberUsd']
      : ['account', 'glosa1', 'debeBs', 'haberBs', 'debeUsd', 'haberUsd'];
  }, [showGlosa2]);

  const moveFocusNext = (rowIdx: number, colKey: string) => {
    const colIdx = manualColOrder.indexOf(colKey);
    if (colIdx < 0) return;

    if (colIdx + 1 < manualColOrder.length) {
      const nextEl = gridRefs.current.get(`${rowIdx}:${manualColOrder[colIdx + 1]}`);
      nextEl?.focus();
      return;
    }

    if (rowIdx + 1 < manualRows.length) {
      const nextRowEl = gridRefs.current.get(`${rowIdx + 1}:${manualColOrder[0]}`);
      nextRowEl?.focus();
      return;
    }

    // Append a new row automatically when pressing Enter on the last cell of the last row
    setManualRows((prev) => [...prev, makeEmptyManualRow()]);
    window.setTimeout(() => {
      const addedEl = gridRefs.current.get(`${rowIdx + 1}:${manualColOrder[0]}`);
      addedEl?.focus();
    }, 30);
  };

  const modalTitle = isEditing
    ? t.forms.editarAsiento
    : effectiveMode === 'ingreso'
      ? t.forms.nuevoIngreso
      : effectiveMode === 'gasto'
        ? t.forms.nuevoGasto
        : effectiveMode === 'traspaso'
          ? t.forms.nuevoTraspaso
          : t.forms.nuevoAsiento;

  const hasPendingWarnings =
    previewSignature === currentPayloadSignature &&
    Boolean(previewData && previewData.advertencias.length > 0);

  const iglesia10Bs =
    effectiveMode === 'ingreso' && primaryAccount?.sujetoIglesia && importeNum && tcNum
      ? round2((moneda === 'Bs' ? importeNum : importeNum * tcNum) * 0.1)
      : null;
  const iglesia10Usd =
    effectiveMode === 'ingreso' && primaryAccount?.sujetoIglesia && importeNum && tcNum
      ? round2((moneda === 'USD' ? importeNum : importeNum / tcNum) * 0.1)
      : null;

  const previewRowsToDisplay =
    previewData && previewData.lineas.length > 0
      ? previewData.lineas.map((l, idx) => {
          const acc = l.ID_Cuenta ? accountsById.get(l.ID_Cuenta) : undefined;
          return {
            key: `srv-${idx}`,
            cuenta: acc
              ? `${acc.codigo} — ${getAccountDisplayName(acc, lang)}`
              : [l.codigo, l.nombre || l.cuenta].filter(Boolean).join(' — ') || l.ID_Cuenta || '—',
            debeBs: l.debeBs ?? 0,
            haberBs: l.haberBs ?? 0,
            debeUsd: l.debeUsd ?? 0,
            haberUsd: l.haberUsd ?? 0,
          };
        })
      : localPreviewSummary.rows.map((r, idx) => ({
          key: `loc-${idx}`,
          cuenta: `${r.codigo} — ${r.nombre}`,
          debeBs: r.debeBs,
          haberBs: r.haberBs,
          debeUsd: r.debeUsd,
          haberUsd: r.haberUsd,
        }));

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="movement-form-title"
    >
      <div
        className={`w-full bg-white border border-slate-200 shadow-xl flex flex-col max-h-[94vh] rounded-t-2xl sm:rounded-2xl overflow-hidden ${
          effectiveMode === 'asiento' ? 'sm:max-w-5xl' : 'sm:max-w-xl'
        }`}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0 bg-white">
          <div className="min-w-0">
            <h2
              id="movement-form-title"
              className="text-sm sm:text-base font-bold tracking-tight text-slate-900 truncate"
            >
              {modalTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.pwa.close}
            className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-3.5">
            {!isEditing && draftAsiento?.draftHint && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-xs text-emerald-900">
                {draftAsiento.draftHint}
              </div>
            )}

            {/* Shared row: Fecha + TC */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="mov-fecha" className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {t.forms.fecha}
                </label>
                <input
                  id="mov-fecha"
                  type="date"
                  required
                  value={fecha}
                  onChange={(e) => setFecha(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 min-h-[38px] text-xs font-mono text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="mov-tc" className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {t.forms.tc}
                </label>
                <input
                  id="mov-tc"
                  type="text"
                  inputMode="decimal"
                  required
                  value={tcText}
                  onChange={(e) => setTcText(e.target.value)}
                  placeholder="6,96"
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 min-h-[38px] text-xs font-mono tabular-nums text-right text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>
            </div>

            {/* SIMPLE FORMS: Ingreso / Gasto / Traspaso */}
            {effectiveMode !== 'asiento' ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="mov-primary-acc" className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {effectiveMode === 'ingreso'
                        ? t.forms.itemIngreso
                        : effectiveMode === 'gasto'
                          ? t.forms.itemGasto
                          : t.forms.cuentaOrigen}
                    </label>
                    <AccountCombobox
                      id="mov-primary-acc"
                      accounts={
                        effectiveMode === 'ingreso'
                          ? ingresoAccounts
                          : effectiveMode === 'gasto'
                            ? gastoAccounts
                            : imputableAccounts
                      }
                      value={primaryAccountId}
                      onChange={handleSelectPrimaryAccount}
                      prioritizeDisponibilidad={effectiveMode === 'traspaso'}
                    />
                  </div>

                  <div>
                    <label htmlFor="mov-counter-acc" className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {effectiveMode === 'ingreso'
                        ? t.forms.recibidoEn
                        : effectiveMode === 'gasto'
                          ? t.forms.pagadoDesde
                          : t.forms.cuentaDestino}
                    </label>
                    <AccountCombobox
                      id="mov-counter-acc"
                      accounts={
                        effectiveMode === 'traspaso'
                          ? imputableAccounts
                          : disponibilidadAccounts
                      }
                      value={counterAccountId}
                      onChange={handleSelectCounterAccount}
                      prioritizeDisponibilidad
                    />
                  </div>
                </div>

                {/* 10% Iglesia info on Ingreso when item is subject to 10% */}
                {effectiveMode === 'ingreso' && primaryAccount?.sujetoIglesia && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{t.forms.iglesiaAplicable}</span>
                    {iglesia10Bs !== null && iglesia10Usd !== null && (
                      <span className="font-mono tabular-nums font-semibold text-emerald-800">
                        {t.forms.iglesiaReferencia}: {formatAmount(iglesia10Bs, lang)} Bs · {formatAmount(iglesia10Usd, lang)} USD
                      </span>
                    )}
                  </div>
                )}

                {/* Cross-currency transfer explanation & exact amounts */}
                {isCrossCurrencyTransfer && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 space-y-1">
                    <p className="font-medium text-slate-800">{t.forms.traspasoMultimoneda}</p>
                    {transferAmounts && (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums text-slate-600">
                        <span>
                          {t.forms.origenEn}: <strong className="text-slate-900">{formatAmount(transferAmounts.origenOriginal, lang)} {origenCurrency}</strong>
                        </span>
                        <span>
                          {t.forms.destinoEn}: <strong className="text-emerald-700">{formatAmount(transferAmounts.destinoOriginal, lang)} {destinoCurrency}</strong>
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Moneda + Importe + Equivalente */}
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
                          onClick={() => setMoneda(cur)}
                          className={`rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                            moneda === cur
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
                    <label htmlFor="mov-importe" className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {t.forms.importe} ({moneda})
                    </label>
                    <input
                      id="mov-importe"
                      type="text"
                      inputMode="decimal"
                      required
                      value={importeText}
                      onChange={(e) => setImporteText(e.target.value)}
                      onBlur={() => {
                        const val = toNullableNumber(importeText);
                        if (val !== null) {
                          setImporteText(formatMonetaryInput(val));
                        }
                      }}
                      placeholder="0,00"
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 min-h-[38px] text-sm font-mono font-bold tabular-nums text-right text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>

                  <div className="sm:col-span-4">
                    <span className="block text-[11px] font-semibold text-slate-500 mb-1">
                      {t.forms.equivalente} ({moneda === 'Bs' ? 'USD' : 'Bs'})
                    </span>
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 min-h-[38px] flex items-center justify-end font-mono text-xs sm:text-sm font-semibold tabular-nums text-emerald-700">
                      {equivalentAmount !== null
                        ? `${formatAmount(equivalentAmount, lang)} ${moneda === 'Bs' ? 'USD' : 'Bs'}`
                        : `0,00 ${moneda === 'Bs' ? 'USD' : 'Bs'}`}
                    </div>
                  </div>
                </div>

                {/* Glosa 1 + Optional Glosa 2 */}
                <div className="space-y-2">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label htmlFor="mov-glosa1" className="text-[11px] font-semibold text-slate-600">
                        {t.forms.glosa1}
                      </label>
                      {!showGlosa2 ? (
                        <button
                          type="button"
                          onClick={() => setShowGlosa2(true)}
                          className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                        >
                          {t.forms.anadirGlosa}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setShowGlosa2(false);
                            setGlosa2('');
                          }}
                          className="text-[11px] font-medium text-slate-500 hover:text-slate-700 cursor-pointer"
                        >
                          {t.forms.ocultarGlosa2}
                        </button>
                      )}
                    </div>
                    <input
                      id="mov-glosa1"
                      type="text"
                      value={glosa1}
                      onChange={(e) => setGlosa1(e.target.value)}
                      placeholder={t.forms.glosa1Placeholder}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 min-h-[38px] text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>

                  {showGlosa2 && (
                    <div>
                      <label htmlFor="mov-glosa2" className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {t.forms.glosa2}
                      </label>
                      <input
                        id="mov-glosa2"
                        type="text"
                        value={glosa2}
                        onChange={(e) => setGlosa2(e.target.value)}
                        placeholder={t.forms.glosa2Placeholder}
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 min-h-[38px] text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                  )}
                </div>

                {/* Collapsible Ver asiento contable */}
                <div className="rounded-xl border border-slate-200 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowAccountingPreview((v) => !v)}
                    className="w-full px-3 py-2 bg-slate-50/90 hover:bg-slate-100/70 flex items-center justify-between text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
                  >
                    <span>{t.forms.verAsiento}</span>
                    <span className="flex items-center gap-1.5 text-[11px] font-normal text-slate-500">
                      {previewLoading && <RefreshCw className="h-3 w-3 animate-spin text-emerald-600" />}
                      {showAccountingPreview ? (
                        <ChevronUp className="h-4 w-4 text-slate-400" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-slate-400" />
                      )}
                    </span>
                  </button>

                  {showAccountingPreview && (
                    <div className="border-t border-slate-200 overflow-x-auto">
                      {previewRowsToDisplay.length === 0 ? (
                        <p className="px-3 py-3 text-[11px] text-slate-500">
                          {t.forms.errCuentas}
                        </p>
                      ) : (
                        <table className="w-full border-collapse text-[11px]">
                          <thead>
                            <tr className="bg-slate-50/60 border-b border-slate-100 text-slate-500">
                              <th className="py-1.5 px-2.5 text-left font-semibold">{t.forms.itemCol}</th>
                              <th className="py-1.5 px-2 text-right font-semibold">{t.forms.debeBs}</th>
                              <th className="py-1.5 px-2 text-right font-semibold">{t.forms.haberBs}</th>
                              <th className="py-1.5 px-2 text-right font-semibold">{t.forms.debeUsd}</th>
                              <th className="py-1.5 px-2 text-right font-semibold">{t.forms.haberUsd}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {previewRowsToDisplay.map((r) => (
                              <tr key={r.key}>
                                <td className="py-1.5 px-2.5 text-slate-800 max-w-[200px] truncate">{r.cuenta}</td>
                                <td className="py-1.5 px-2 text-right font-mono tabular-nums text-slate-900">
                                  {r.debeBs > 0 ? formatAmount(r.debeBs, lang) : ''}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono tabular-nums text-slate-900">
                                  {r.haberBs > 0 ? formatAmount(r.haberBs, lang) : ''}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono tabular-nums text-emerald-700">
                                  {r.debeUsd > 0 ? formatAmount(r.debeUsd, lang) : ''}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono tabular-nums text-emerald-700">
                                  {r.haberUsd > 0 ? formatAmount(r.haberUsd, lang) : ''}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}
                </div>
              </>
            ) : (
              /* MANUAL ASIENTO FORM: Excel-like table on desktop, compact lines on mobile */
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">
                    {t.forms.importeOriginalHint}
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setShowGlosa2((v) => !v)}
                      className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                    >
                      {showGlosa2 ? t.forms.ocultarGlosa2 : t.forms.anadirGlosa}
                    </button>
                    <button
                      type="button"
                      onClick={() => setManualRows((prev) => [...prev, makeEmptyManualRow()])}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-emerald-500 hover:text-emerald-800 cursor-pointer"
                    >
                      <Plus className="h-3 w-3" />
                      <span>{t.forms.agregarLinea.replace(/^\+\s*/, '')}</span>
                    </button>
                  </div>
                </div>

                {/* Desktop Excel-style Table */}
                <div className="hidden md:block rounded-xl border border-slate-200 overflow-x-auto">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        <th className="py-2 px-2 text-left border-r border-slate-200/70 min-w-[210px]">
                          {t.forms.itemCol}
                        </th>
                        <th className="py-2 px-2 text-left border-r border-slate-200/70 min-w-[140px]">
                          {t.forms.glosa1}
                        </th>
                        {showGlosa2 && (
                          <th className="py-2 px-2 text-left border-r border-slate-200/70 min-w-[120px]">
                            {t.forms.glosa2}
                          </th>
                        )}
                        <th className="py-2 px-2 text-right border-r border-slate-200/70 w-24">
                          {t.forms.debeBs}
                        </th>
                        <th className="py-2 px-2 text-right border-r border-slate-200/70 w-24">
                          {t.forms.haberBs}
                        </th>
                        <th className="py-2 px-2 text-right border-r border-slate-200/70 w-24">
                          {t.forms.debeUsd}
                        </th>
                        <th className="py-2 px-2 text-right border-r border-slate-200/70 w-24">
                          {t.forms.haberUsd}
                        </th>
                        <th className="py-2 px-1 w-8" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {manualRows.map((row, rowIdx) => {
                        const origBs = row.monedaOriginal === 'Bs' && row.lado !== null;
                        const origUsd = row.monedaOriginal === 'USD' && row.lado !== null;
                        return (
                          <tr key={row.uid} className="align-middle hover:bg-slate-50/40">
                            <td className="p-1 border-r border-slate-100">
                              <AccountCombobox
                                compact
                                accounts={imputableAccounts}
                                value={row.accountId}
                                onChange={(accId) => {
                                  setManualRows((prev) =>
                                    prev.map((r) => (r.uid === row.uid ? { ...r, accountId: accId } : r))
                                  );
                                }}
                                inputRef={registerCellRef(rowIdx, 'account')}
                                onEnterMoveNext={() => moveFocusNext(rowIdx, 'account')}
                              />
                            </td>
                            <td className="p-1 border-r border-slate-100">
                              <input
                                ref={registerCellRef(rowIdx, 'glosa1')}
                                type="text"
                                value={row.glosa1}
                                onChange={(e) =>
                                  setManualRows((prev) =>
                                    prev.map((r) => (r.uid === row.uid ? { ...r, glosa1: e.target.value } : r))
                                  )
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    moveFocusNext(rowIdx, 'glosa1');
                                  }
                                }}
                                className="w-full rounded border border-transparent hover:border-slate-200 focus:border-emerald-600 focus:bg-white bg-transparent px-1.5 py-1.5 text-xs text-slate-900 focus:outline-none"
                              />
                            </td>
                            {showGlosa2 && (
                              <td className="p-1 border-r border-slate-100">
                                <input
                                  ref={registerCellRef(rowIdx, 'glosa2')}
                                  type="text"
                                  value={row.glosa2}
                                  onChange={(e) =>
                                    setManualRows((prev) =>
                                      prev.map((r) => (r.uid === row.uid ? { ...r, glosa2: e.target.value } : r))
                                    )
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      moveFocusNext(rowIdx, 'glosa2');
                                    }
                                  }}
                                  className="w-full rounded border border-transparent hover:border-slate-200 focus:border-emerald-600 focus:bg-white bg-transparent px-1.5 py-1.5 text-xs text-slate-700 focus:outline-none"
                                />
                              </td>
                            )}
                            <td className="p-1 border-r border-slate-100">
                              <input
                                ref={registerCellRef(rowIdx, 'debeBs')}
                                type="text"
                                inputMode="decimal"
                                value={row.debeBsText}
                                onChange={(e) => updateManualAmount(row.uid, 'debeBs', e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    moveFocusNext(rowIdx, 'debeBs');
                                  }
                                }}
                                placeholder="0,00"
                                className={`w-full rounded border border-transparent hover:border-slate-200 focus:border-emerald-600 focus:bg-white bg-transparent px-1.5 py-1.5 text-xs font-mono tabular-nums text-right focus:outline-none ${
                                  origBs && row.lado === 'debe'
                                    ? 'font-bold text-slate-950'
                                    : 'font-normal text-slate-500'
                                }`}
                              />
                            </td>
                            <td className="p-1 border-r border-slate-100">
                              <input
                                ref={registerCellRef(rowIdx, 'haberBs')}
                                type="text"
                                inputMode="decimal"
                                value={row.haberBsText}
                                onChange={(e) => updateManualAmount(row.uid, 'haberBs', e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    moveFocusNext(rowIdx, 'haberBs');
                                  }
                                }}
                                placeholder="0,00"
                                className={`w-full rounded border border-transparent hover:border-slate-200 focus:border-emerald-600 focus:bg-white bg-transparent px-1.5 py-1.5 text-xs font-mono tabular-nums text-right focus:outline-none ${
                                  origBs && row.lado === 'haber'
                                    ? 'font-bold text-slate-950'
                                    : 'font-normal text-slate-500'
                                }`}
                              />
                            </td>
                            <td className="p-1 border-r border-slate-100">
                              <input
                                ref={registerCellRef(rowIdx, 'debeUsd')}
                                type="text"
                                inputMode="decimal"
                                value={row.debeUsdText}
                                onChange={(e) => updateManualAmount(row.uid, 'debeUsd', e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    moveFocusNext(rowIdx, 'debeUsd');
                                  }
                                }}
                                placeholder="0,00"
                                className={`w-full rounded border border-transparent hover:border-slate-200 focus:border-emerald-600 focus:bg-white bg-transparent px-1.5 py-1.5 text-xs font-mono tabular-nums text-right focus:outline-none ${
                                  origUsd && row.lado === 'debe'
                                    ? 'font-bold text-emerald-800'
                                    : 'font-normal text-slate-500'
                                }`}
                              />
                            </td>
                            <td className="p-1 border-r border-slate-100">
                              <input
                                ref={registerCellRef(rowIdx, 'haberUsd')}
                                type="text"
                                inputMode="decimal"
                                value={row.haberUsdText}
                                onChange={(e) => updateManualAmount(row.uid, 'haberUsd', e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    moveFocusNext(rowIdx, 'haberUsd');
                                  }
                                }}
                                placeholder="0,00"
                                className={`w-full rounded border border-transparent hover:border-slate-200 focus:border-emerald-600 focus:bg-white bg-transparent px-1.5 py-1.5 text-xs font-mono tabular-nums text-right focus:outline-none ${
                                  origUsd && row.lado === 'haber'
                                    ? 'font-bold text-emerald-800'
                                    : 'font-normal text-slate-500'
                                }`}
                              />
                            </td>
                            <td className="p-1 text-center">
                              <button
                                type="button"
                                tabIndex={-1}
                                disabled={manualRows.length <= 2}
                                onClick={() =>
                                  setManualRows((prev) =>
                                    prev.length <= 2 ? prev : prev.filter((r) => r.uid !== row.uid)
                                  )
                                }
                                aria-label={t.forms.eliminarLinea}
                                className="h-6 w-6 rounded inline-flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-25 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                        <td colSpan={showGlosa2 ? 3 : 2} className="py-2 px-2.5 text-left text-[11px]">
                          {t.forms.totales}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums">
                          {formatAmount(localPreviewSummary.totalDebeBs, lang)}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums">
                          {formatAmount(localPreviewSummary.totalHaberBs, lang)}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-emerald-800">
                          {formatAmount(localPreviewSummary.totalDebeUsd, lang)}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-emerald-800">
                          {formatAmount(localPreviewSummary.totalHaberUsd, lang)}
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* Mobile Compact Individual Lines */}
                <div className="md:hidden space-y-2.5">
                  {manualRows.map((row, idx) => {
                    const origBs = row.monedaOriginal === 'Bs' && row.lado !== null;
                    const origUsd = row.monedaOriginal === 'USD' && row.lado !== null;
                    return (
                      <div key={row.uid} className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-slate-500">
                            {t.forms.linea} {idx + 1}
                          </span>
                          <button
                            type="button"
                            disabled={manualRows.length <= 2}
                            onClick={() =>
                              setManualRows((prev) =>
                                prev.length <= 2 ? prev : prev.filter((r) => r.uid !== row.uid)
                              )
                            }
                            aria-label={t.forms.eliminarLinea}
                            className="h-7 w-7 rounded-md inline-flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-25 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <AccountCombobox
                          accounts={imputableAccounts}
                          value={row.accountId}
                          onChange={(accId) =>
                            setManualRows((prev) =>
                              prev.map((r) => (r.uid === row.uid ? { ...r, accountId: accId } : r))
                            )
                          }
                        />

                        <input
                          type="text"
                          value={row.glosa1}
                          onChange={(e) =>
                            setManualRows((prev) =>
                              prev.map((r) => (r.uid === row.uid ? { ...r, glosa1: e.target.value } : r))
                            )
                          }
                          placeholder={t.forms.glosa1}
                          className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                        />

                        {showGlosa2 && (
                          <input
                            type="text"
                            value={row.glosa2}
                            onChange={(e) =>
                              setManualRows((prev) =>
                                prev.map((r) => (r.uid === row.uid ? { ...r, glosa2: e.target.value } : r))
                              )
                            }
                            placeholder={t.forms.glosa2}
                            className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700 focus:border-emerald-600 focus:outline-none"
                          />
                        )}

                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                              {t.forms.debeBs}
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={row.debeBsText}
                              onChange={(e) => updateManualAmount(row.uid, 'debeBs', e.target.value)}
                              placeholder="0,00"
                              className={`w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono tabular-nums text-right focus:border-emerald-600 focus:outline-none ${
                                origBs && row.lado === 'debe' ? 'font-bold text-slate-950' : 'text-slate-500'
                              }`}
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                              {t.forms.haberBs}
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={row.haberBsText}
                              onChange={(e) => updateManualAmount(row.uid, 'haberBs', e.target.value)}
                              placeholder="0,00"
                              className={`w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono tabular-nums text-right focus:border-emerald-600 focus:outline-none ${
                                origBs && row.lado === 'haber' ? 'font-bold text-slate-950' : 'text-slate-500'
                              }`}
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                              {t.forms.debeUsd}
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={row.debeUsdText}
                              onChange={(e) => updateManualAmount(row.uid, 'debeUsd', e.target.value)}
                              placeholder="0,00"
                              className={`w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono tabular-nums text-right focus:border-emerald-600 focus:outline-none ${
                                origUsd && row.lado === 'debe' ? 'font-bold text-emerald-800' : 'text-slate-500'
                              }`}
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                              {t.forms.haberUsd}
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={row.haberUsdText}
                              onChange={(e) => updateManualAmount(row.uid, 'haberUsd', e.target.value)}
                              placeholder="0,00"
                              className={`w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono tabular-nums text-right focus:border-emerald-600 focus:outline-none ${
                                origUsd && row.lado === 'haber' ? 'font-bold text-emerald-800' : 'text-slate-500'
                              }`}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {/* Mobile Totals Summary */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-mono tabular-nums grid grid-cols-2 gap-1.5">
                    <div className="flex justify-between">
                      <span className="text-slate-500">{t.forms.debeBs}:</span>
                      <span className="font-semibold text-slate-900">{formatAmount(localPreviewSummary.totalDebeBs, lang)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">{t.forms.haberBs}:</span>
                      <span className="font-semibold text-slate-900">{formatAmount(localPreviewSummary.totalHaberBs, lang)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">{t.forms.debeUsd}:</span>
                      <span className="font-semibold text-emerald-800">{formatAmount(localPreviewSummary.totalDebeUsd, lang)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">{t.forms.haberUsd}:</span>
                      <span className="font-semibold text-emerald-800">{formatAmount(localPreviewSummary.totalHaberUsd, lang)}</span>
                    </div>
                  </div>
                </div>

                {/* Balance status bar */}
                <div
                  className={`rounded-lg border px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2 ${
                    localPreviewSummary.isBalancedBs
                      ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                      : 'border-amber-200 bg-amber-50/70 text-amber-900'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-medium">
                    {localPreviewSummary.isBalancedBs ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                        <span>{t.forms.equilibradoBs}</span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                        <span>
                          {t.forms.desequilibradoBs}:{' '}
                          <strong className="font-mono tabular-nums">
                            {formatAmount(Math.abs(localPreviewSummary.diffBs), lang)} Bs
                          </strong>
                        </span>
                      </>
                    )}
                  </div>
                  {Math.abs(localPreviewSummary.diffUsd) > 0.005 && (
                    <span className="text-[11px] font-mono tabular-nums text-slate-600">
                      {t.forms.diferenciaUsdInfo}: {formatAmount(Math.abs(localPreviewSummary.diffUsd), lang)} USD
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Backend Preview Warnings (e.g. negative balance warning on Gasto) */}
            {previewData && previewData.advertencias.length > 0 && (
              <div
                role="status"
                className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 space-y-1"
              >
                <div className="flex items-center gap-1.5 font-semibold text-amber-900">
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                  <span>{t.forms.advertenciasServidor}</span>
                </div>
                <ul className="list-disc pl-5 space-y-0.5 text-amber-900">
                  {previewData.advertencias.map((msg, i) => (
                    <li key={i}>{msg}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Validation / Server Error */}
            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 flex items-start gap-2"
              >
                <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Template saved toast */}
            {tplSuccessMsg && (
              <div
                role="status"
                className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800 flex items-center gap-2"
              >
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>{tplSuccessMsg}</span>
              </div>
            )}

            {/* Inline Save as Template drawer */}
            {saveTplOpen && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-emerald-950">
                    {t.forms.guardarComoPlantilla}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSaveTplOpen(false)}
                    className="text-slate-400 hover:text-slate-600 cursor-pointer"
                    aria-label={t.forms.cancelar}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                  <input
                    type="text"
                    value={tplNombre}
                    onChange={(e) => setTplNombre(e.target.value)}
                    placeholder={t.forms.nombrePlantillaPlaceholder}
                    className="sm:col-span-7 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 min-h-[34px] text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                  <label className="sm:col-span-5 inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={tplFavorita}
                      onChange={(e) => setTplFavorita(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                    />
                    <Star className={`h-3.5 w-3.5 ${tplFavorita ? 'text-amber-500 fill-amber-400' : 'text-slate-400'}`} />
                    <span>{t.forms.plantillaFavorita}</span>
                  </label>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={tplSaving}
                    onClick={() => setSaveTplOpen(false)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    {t.forms.cancelar}
                  </button>
                  <button
                    type="button"
                    disabled={tplSaving}
                    onClick={async () => {
                      setError(null);
                      const trimmed = tplNombre.trim();
                      if (!trimmed) {
                        setError(t.forms.errNombrePlantilla);
                        return;
                      }
                      const err = validateClientSide();
                      if (err) {
                        setError(err);
                        return;
                      }
                      if (typeof navigator !== 'undefined' && !navigator.onLine) {
                        setError(t.forms.errOffline);
                        return;
                      }
                      setTplSaving(true);
                      const res = await confirmedMutations.plantillasSave({
                        nombre: trimmed,
                        favorito: tplFavorita,
                        datos: {
                          tipo: backendTipo,
                          fecha: fecha || todayIsoDate(),
                          tc: tcNum ?? defaultTc ?? 6.96,
                          lineas: builtLines,
                        },
                      });
                      setTplSaving(false);
                      if (!res.ok) {
                        setError(res.error || t.common.errorTitle);
                        return;
                      }
                      setSaveTplOpen(false);
                      setTplSuccessMsg(t.forms.plantillaGuardadaOk);
                    }}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    {tplSaving ? t.forms.guardandoPlantilla : t.forms.guardarPlantilla}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Sticky Footer */}
          <div className="px-4 sm:px-5 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={previewLoading || saving || builtLines.length < 2}
                onClick={async () => {
                  setError(null);
                  const err = validateClientSide();
                  if (err) {
                    setError(err);
                    return;
                  }
                  const r = await runServerPreview();
                  if (!r.ok) setError(r.error || t.common.errorTitle);
                  else setShowAccountingPreview(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 min-h-[38px] text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${previewLoading ? 'animate-spin' : ''}`} />
                <span>{previewLoading ? t.forms.verificando : t.forms.verificarPreview}</span>
              </button>

              <button
                type="button"
                disabled={saving || tplSaving || builtLines.length < 2}
                onClick={() => {
                  setError(null);
                  setTplSuccessMsg(null);
                  const err = validateClientSide();
                  if (err) {
                    setError(err);
                    return;
                  }
                  if (!tplNombre.trim()) {
                    const defaultName =
                      glosa1.trim() ||
                      manualRows.find((r) => r.glosa1.trim())?.glosa1.trim() ||
                      '';
                    setTplNombre(defaultName);
                  }
                  setSaveTplOpen((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 min-h-[38px] text-xs font-medium text-slate-700 hover:border-emerald-500 hover:text-emerald-800 disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                <BookmarkPlus className="h-3.5 w-3.5 text-emerald-600" />
                <span>{t.forms.guardarComoPlantilla}</span>
              </button>
            </div>

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 min-h-[38px] text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
              >
                {t.forms.cancelar}
              </button>
              <button
                type="submit"
                disabled={saving || previewLoading}
                className={`rounded-lg px-4 py-2 min-h-[38px] text-xs font-semibold text-white transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                  hasPendingWarnings
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {saving
                  ? t.forms.guardando
                  : previewLoading
                    ? t.forms.verificando
                    : hasPendingWarnings
                      ? t.forms.confirmarConAdvertencias
                      : isEditing
                        ? t.forms.actualizar
                        : t.forms.guardar}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
