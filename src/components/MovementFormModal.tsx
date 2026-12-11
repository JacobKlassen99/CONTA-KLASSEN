import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleDot,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useViewport } from '../hooks/useViewport';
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
import { AdaptiveModal, ContextMenuButton, InfoIconButton } from './ui/AppleUI';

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
    const lines = Array.isArray(draftAsiento.lineas) ? draftAsiento.lineas : [];
    if (lines.length === 2) {
      if (tipo === 'INGRESO') return 'ingreso';
      if (tipo === 'GASTO') return 'gasto';
      if (tipo === 'TRASPASO') return 'traspaso';
    }
    return 'asiento';
  }
  if (!editAsiento) return mode;
  const tipo = String(editAsiento.tipo || '').toUpperCase();
  const lines = Array.isArray(editAsiento.lineas) ? editAsiento.lineas : [];
  if (lines.length !== 2) return 'asiento';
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
  const { isMobile } = useViewport();
  const isEditing = Boolean(editAsiento);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const initialSnapshotRef = useRef<string | null>(null);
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
    const rawLines = editAsiento?.lineas || draftAsiento?.lineas;
    const lines = Array.isArray(rawLines) ? rawLines : null;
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
    const sourceLines = Array.isArray(source.lineas) ? source.lineas : [];
    const hasG2 =
      sourceLines.some((l) => Boolean(l.Glosa_2 && l.Glosa_2.trim())) ||
      Boolean(source.glosa2 && source.glosa2.trim());
    setShowGlosa2(hasG2);

    if (effectiveMode !== 'asiento' && sourceLines.length === 2) {
      const debeLine = sourceLines.find((l) => l.debeBs > 0 || l.Debe_Original > 0);
      const haberLine = sourceLines.find((l) => l.haberBs > 0 || l.Haber_Original > 0);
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
    } else if (sourceLines.length > 0) {
      const effectiveRate =
        draftAsiento?.useCurrentDateAndTc && !editAsiento
          ? defaultTc && defaultTc > 0
            ? defaultTc
            : source.tc ?? null
          : source.tc ?? defaultTc ?? null;
      const hydrated: ManualRowState[] = sourceLines.map((l) => {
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
        if (draftAsiento && sourceLines[0]) {
          extra.glosa1 = sourceLines[0].Glosa_1 || draftAsiento.glosa1 || '';
          extra.glosa2 = sourceLines[0].Glosa_2 || draftAsiento.glosa2 || '';
          extra.monedaOriginal = sourceLines[0].Moneda_Original === 'USD' ? 'USD' : 'Bs';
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

  const formSnapshot = useMemo(() => {
    if (effectiveMode !== 'asiento') {
      return JSON.stringify({
        fecha,
        tcText,
        primaryAccountId,
        counterAccountId,
        moneda,
        importeText,
        glosa1,
        glosa2,
      });
    }
    return JSON.stringify({
      fecha,
      tcText,
      rows: manualRows.map((r) => ({
        accountId: r.accountId,
        glosa1: r.glosa1,
        glosa2: r.glosa2,
        debeBsText: r.debeBsText,
        haberBsText: r.haberBsText,
        debeUsdText: r.debeUsdText,
        haberUsdText: r.haberUsdText,
      })),
    });
  }, [
    effectiveMode,
    fecha,
    tcText,
    primaryAccountId,
    counterAccountId,
    moneda,
    importeText,
    glosa1,
    glosa2,
    manualRows,
  ]);

  useEffect(() => {
    initialSnapshotRef.current = null;
  }, [editAsiento, draftAsiento, effectiveMode]);

  useEffect(() => {
    if ((editAsiento || draftAsiento) && initialSnapshotRef.current === null) {
      // Wait one tick after hydration state settles so edit/draft forms start clean
      const id = window.setTimeout(() => {
        initialSnapshotRef.current = formSnapshot;
      }, 60);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [editAsiento, draftAsiento, formSnapshot]);

  const isDirty = useMemo(() => {
    if (!editAsiento && !draftAsiento) {
      if (effectiveMode !== 'asiento') {
        return Boolean(
          primaryAccountId ||
            counterAccountId ||
            importeText.trim() ||
            glosa1.trim() ||
            glosa2.trim()
        );
      }
      return manualRows.some((r) =>
        Boolean(
          r.accountId ||
            r.glosa1.trim() ||
            r.glosa2.trim() ||
            r.debeBsText.trim() ||
            r.haberBsText.trim() ||
            r.debeUsdText.trim() ||
            r.haberUsdText.trim()
        )
      );
    }
    if (initialSnapshotRef.current === null) return false;
    return formSnapshot !== initialSnapshotRef.current;
  }, [
    editAsiento,
    draftAsiento,
    effectiveMode,
    primaryAccountId,
    counterAccountId,
    importeText,
    glosa1,
    glosa2,
    manualRows,
    formSnapshot,
  ]);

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

  const modeAccent =
    effectiveMode === 'ingreso'
      ? {
          badge: 'bg-[#E5F5ED] text-[#006B52] border-[#009B70]/25',
          activeBtn: 'bg-[#009B70] text-white',
          primaryBtn: 'bg-[#009B70] hover:bg-[#006B52]',
          link: 'text-[#006B52] hover:text-[#009B70]',
          focus: 'focus:border-[#009B70] focus:ring-2 focus:ring-[#009B70]/15',
          eqText: 'text-[#006B52]',
        }
      : effectiveMode === 'gasto'
        ? {
            badge: 'bg-[#DC4545]/10 text-[#B83232] border-[#DC4545]/25',
            activeBtn: 'bg-[#DC4545] text-white',
            primaryBtn: 'bg-[#DC4545] hover:bg-[#B83232]',
            link: 'text-[#B83232] hover:text-[#DC4545]',
            focus: 'focus:border-[#DC4545] focus:ring-2 focus:ring-[#DC4545]/15',
            eqText: 'text-[#B83232]',
          }
        : effectiveMode === 'traspaso'
          ? {
              badge: 'bg-[#2476D2]/10 text-[#1B5EA8] border-[#2476D2]/25',
              activeBtn: 'bg-[#2476D2] text-white',
              primaryBtn: 'bg-[#2476D2] hover:bg-[#1B5EA8]',
              link: 'text-[#1B5EA8] hover:text-[#2476D2]',
              focus: 'focus:border-[#2476D2] focus:ring-2 focus:ring-[#2476D2]/15',
              eqText: 'text-[#1B5EA8]',
            }
          : {
              badge: 'bg-[#EEEDF7] text-[#4E4C8A] border-[#6462A6]/25',
              activeBtn: 'bg-[#6462A6] text-white',
              primaryBtn: 'bg-[#6462A6] hover:bg-[#4E4C8A]',
              link: 'text-[#4E4C8A] hover:text-[#6462A6]',
              focus: 'focus:border-[#6462A6] focus:ring-2 focus:ring-[#6462A6]/15',
              eqText: 'text-[#4E4C8A]',
            };

  // Three clear states for manual entry balance indicator (preserving exact 0.01 Bs tolerance)
  const manualBalanceState: 'balanced' | 'unbalanced' | 'incomplete' = useMemo(() => {
    if (localPreviewSummary.isBalancedBs) return 'balanced';
    if (
      localPreviewSummary.rows.length >= 2 &&
      (localPreviewSummary.totalDebeBs > 0 || localPreviewSummary.totalHaberBs > 0) &&
      Math.abs(localPreviewSummary.diffBs) > 0.01
    ) {
      return 'unbalanced';
    }
    return 'incomplete';
  }, [localPreviewSummary]);

  const handleRequestClose = useCallback(() => {
    if (saving) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  }, [saving, isDirty, onClose]);

  const handleRunVerify = useCallback(async () => {
    setError(null);
    const err = validateClientSide();
    if (err) {
      setError(err);
      return;
    }
    const r = await runServerPreview();
    if (!r.ok) setError(r.error || t.common.errorTitle);
    else setShowAccountingPreview(true);
  }, [runServerPreview, t.common.errorTitle, validateClientSide]);

  const handleOpenSaveTemplate = useCallback(() => {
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
  }, [glosa1, manualRows, tplNombre, validateClientSide]);

  const primarySubmitLabel = saving
    ? t.forms.guardando
    : previewLoading
      ? t.forms.verificando
      : hasPendingWarnings
        ? t.forms.confirmarConAdvertencias
        : isEditing
          ? t.forms.actualizar
          : t.forms.guardar;

  const mobileSecondaryMenu = (
    <ContextMenuButton
      ariaLabel={t.forms.masAcciones}
      title={t.forms.masAcciones}
      cancelLabel={t.forms.cancelar}
      triggerIcon={<MoreHorizontal className="h-4 w-4" />}
      triggerClassName="inline-flex items-center justify-center h-8 w-8 rounded-full bg-slate-100/90 text-slate-600 hover:bg-slate-200/80 hover:text-slate-900 transition-colors cursor-pointer shrink-0"
      items={[
        {
          id: 'verify',
          label: previewLoading ? t.forms.verificando : t.forms.verificarPreview,
          icon: RefreshCw,
          disabled: previewLoading || saving || builtLines.length < 2,
          onClick: () => void handleRunVerify(),
        },
        {
          id: 'template',
          label: t.forms.guardarComoPlantilla,
          icon: BookmarkPlus,
          disabled: saving || tplSaving || builtLines.length < 2,
          onClick: handleOpenSaveTemplate,
        },
      ]}
    />
  );

  return (
    <>
    <AdaptiveModal
      open
      onClose={handleRequestClose}
      disableClose={saving || confirmDiscardOpen}
      maxWidthClass={effectiveMode === 'asiento' ? 'sm:max-w-5xl' : 'sm:max-w-xl'}
      title={modalTitle}
      headerRight={
        isMobile ? (
          <div className="flex items-center gap-1.5">
            {isEditing && effectiveMode !== 'asiento' && (
              <span
                className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${modeAccent.badge}`}
              >
                {backendTipo}
              </span>
            )}
            {mobileSecondaryMenu}
          </div>
        ) : effectiveMode !== 'asiento' ? (
          <span
            className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide ${modeAccent.badge}`}
          >
            {backendTipo}
          </span>
        ) : undefined
      }
      footerClassName={
        isMobile
          ? 'px-3.5 py-2.5 border-t border-slate-200/80 bg-[#F7FAF8] shrink-0'
          : undefined
      }
      footer={
        isMobile ? (
          <button
            type="submit"
            form="ck-movement-form"
            disabled={saving || previewLoading}
            className={`w-full rounded-xl px-4 min-h-[44px] text-[14px] font-semibold text-white transition-colors cursor-pointer disabled:opacity-50 ${
              hasPendingWarnings
                ? 'bg-[#E89B19] hover:bg-[#C67F0C]'
                : modeAccent.primaryBtn
            }`}
          >
            {primarySubmitLabel}
          </button>
        ) : (
          <div className="w-full flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={previewLoading || saving || builtLines.length < 2}
                onClick={() => void handleRunVerify()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 min-h-[38px] text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${previewLoading ? 'animate-spin' : ''}`} />
                <span>{previewLoading ? t.forms.verificando : t.forms.verificarPreview}</span>
              </button>

              <button
                type="button"
                disabled={saving || tplSaving || builtLines.length < 2}
                onClick={handleOpenSaveTemplate}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 min-h-[38px] text-xs font-medium text-slate-700 hover:border-[#6462A6]/50 hover:text-[#4E4C8A] disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                <BookmarkPlus className="h-3.5 w-3.5 text-[#6462A6]" />
                <span>{t.forms.guardarComoPlantilla}</span>
              </button>
            </div>

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={handleRequestClose}
                disabled={saving}
                className="rounded-xl border border-slate-200 bg-white px-3.5 min-h-[38px] text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
              >
                {t.forms.cancelar}
              </button>
              <button
                type="submit"
                form="ck-movement-form"
                disabled={saving || previewLoading}
                className={`rounded-xl px-4 min-h-[38px] text-xs font-semibold text-white transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                  hasPendingWarnings
                    ? 'bg-[#E89B19] hover:bg-[#C67F0C]'
                    : modeAccent.primaryBtn
                }`}
              >
                {primarySubmitLabel}
              </button>
            </div>
          </div>
        )
      }
    >
      <form id="ck-movement-form" onSubmit={handleSubmit} className="space-y-3.5">
        {!isEditing && draftAsiento?.draftHint && (
          <div className="rounded-xl border border-[#009B70]/25 bg-[#E5F5ED]/75 px-3.5 py-2 text-xs text-[#006B52]">
            {draftAsiento.draftHint}
          </div>
        )}

        {/* Top row: compact Fecha + TC on desktop; unified with manual toolbar when effectiveMode === 'asiento' */}
        {effectiveMode !== 'asiento' ? (
          <div className="grid grid-cols-2 gap-3 sm:flex sm:items-end sm:gap-3">
            <div className="sm:w-[162px]">
              <label htmlFor="mov-fecha" className="block text-[11px] font-semibold text-slate-600 mb-1">
                {t.forms.fecha}
              </label>
              <input
                id="mov-fecha"
                type="date"
                required
                value={fecha}
                onChange={(e) => setFecha(e.target.value)}
                className={`w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 min-h-[40px] sm:min-h-[38px] text-xs tabular-nums text-slate-900 focus:outline-none ${modeAccent.focus}`}
              />
            </div>

            <div className="sm:w-[112px]">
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
                className={`w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 min-h-[40px] sm:min-h-[38px] text-xs font-semibold tabular-nums text-right text-slate-900 focus:outline-none ${modeAccent.focus}`}
              />
            </div>
          </div>
        ) : (
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-2.5 md:gap-3">
            <div className="grid grid-cols-2 gap-3 md:flex md:items-end md:gap-3">
              <div className="md:w-[162px]">
                <label htmlFor="mov-fecha" className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {t.forms.fecha}
                </label>
                <input
                  id="mov-fecha"
                  type="date"
                  required
                  value={fecha}
                  onChange={(e) => setFecha(e.target.value)}
                  className={`w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 min-h-[40px] sm:min-h-[38px] text-xs tabular-nums text-slate-900 focus:outline-none ${modeAccent.focus}`}
                />
              </div>

              <div className="md:w-[112px]">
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
                  className={`w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 min-h-[40px] sm:min-h-[38px] text-xs font-semibold tabular-nums text-right text-slate-900 focus:outline-none ${modeAccent.focus}`}
                />
              </div>
            </div>

            <div className="flex items-center justify-between md:justify-end gap-2.5 md:pb-0.5">
              <InfoIconButton
                title={t.forms.importeOriginalInfoTitle}
                description={t.forms.importeOriginalHint}
                className="ml-0 h-7 w-7 text-slate-400 hover:text-[#4E4C8A] hover:bg-[#EEEDF7]"
              />
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowGlosa2((v) => !v)}
                  className="text-xs font-semibold text-[#4E4C8A] hover:text-[#6462A6] px-1.5 py-1 rounded-lg hover:bg-[#EEEDF7]/70 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {showGlosa2 ? t.forms.ocultarGlosa2 : t.forms.anadirGlosa}
                </button>
                <button
                  type="button"
                  onClick={() => setManualRows((prev) => [...prev, makeEmptyManualRow()])}
                  className="inline-flex items-center gap-1 rounded-xl border border-[#6462A6]/30 bg-[#EEEDF7]/75 px-3 min-h-[36px] text-xs font-semibold text-[#4E4C8A] hover:bg-[#EEEDF7] hover:border-[#6462A6]/60 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{t.forms.agregarLinea.replace(/^\+\s*/, '')}</span>
                </button>
              </div>
            </div>
          </div>
        )}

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
              <div className="rounded-xl border border-[#E89B19]/30 bg-[#E89B19]/10 px-3 py-2 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[#B26E06]">{t.forms.iglesiaAplicable}</span>
                {iglesia10Bs !== null && iglesia10Usd !== null && (
                  <span className="tabular-nums font-semibold text-amber-950">
                    {t.forms.iglesiaReferencia}: {formatAmount(iglesia10Bs, lang)} Bs · {formatAmount(iglesia10Usd, lang)} USD
                  </span>
                )}
              </div>
            )}

            {/* Cross-currency transfer explanation & exact amounts */}
            {isCrossCurrencyTransfer && (
              <div className="rounded-xl border border-[#2476D2]/25 bg-[#2476D2]/8 px-3 py-2 text-xs text-slate-800 space-y-1">
                <p className="font-semibold text-[#1B5EA8]">{t.forms.traspasoMultimoneda}</p>
                {transferAmounts && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] tabular-nums text-slate-700">
                    <span>
                      {t.forms.origenEn}: <strong className="text-slate-900">{formatAmount(transferAmounts.origenOriginal, lang)} {origenCurrency}</strong>
                    </span>
                    <span>
                      {t.forms.destinoEn}: <strong className="text-[#1B5EA8]">{formatAmount(transferAmounts.destinoOriginal, lang)} {destinoCurrency}</strong>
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
                <div className="grid grid-cols-2 rounded-xl border border-slate-200 bg-[#F3F6F5] p-0.5 min-h-[40px] sm:min-h-[38px]">
                  {(['Bs', 'USD'] as CurrencyCode[]).map((cur) => (
                    <button
                      key={cur}
                      type="button"
                      onClick={() => setMoneda(cur)}
                      className={`rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        moneda === cur
                          ? modeAccent.activeBtn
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
                  className={`w-full rounded-xl border border-slate-200 bg-white px-3 py-2 min-h-[40px] sm:min-h-[38px] text-sm font-bold tabular-nums text-right text-slate-900 focus:outline-none ${modeAccent.focus}`}
                />
              </div>

              <div className="sm:col-span-4">
                <span className="block text-[11px] font-semibold text-slate-500 mb-1">
                  {t.forms.equivalente} ({moneda === 'Bs' ? 'USD' : 'Bs'})
                </span>
                <div className={`rounded-xl border border-slate-200 bg-[#F7FAF8] px-3 py-2 min-h-[40px] sm:min-h-[38px] flex items-center justify-end text-xs sm:text-sm font-semibold tabular-nums ${modeAccent.eqText}`}>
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
                      className={`text-[11px] font-semibold cursor-pointer ${modeAccent.link}`}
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
                  className={`w-full rounded-xl border border-slate-200 bg-white px-3 py-2 min-h-[40px] sm:min-h-[38px] text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none ${modeAccent.focus}`}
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
                    className={`w-full rounded-xl border border-slate-200 bg-white px-3 py-2 min-h-[40px] sm:min-h-[38px] text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none ${modeAccent.focus}`}
                  />
                </div>
              )}
            </div>

            {/* Collapsible Ver asiento contable */}
            <div className="rounded-xl border border-slate-200/90 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowAccountingPreview((v) => !v)}
                className="w-full px-3 min-h-[38px] bg-[#F7FAF8] hover:bg-[#EFF4F2] flex items-center justify-between text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
              >
                <span>{t.forms.verAsiento}</span>
                <span className="flex items-center gap-1.5 text-[11px] font-normal text-slate-500">
                  {previewLoading && <RefreshCw className="h-3 w-3 animate-spin text-[#009B70]" />}
                  {showAccountingPreview ? (
                    <ChevronUp className="h-4 w-4 text-slate-400" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-slate-400" />
                  )}
                </span>
              </button>

              {showAccountingPreview && (
                <div className="border-t border-slate-200/80 overflow-x-auto">
                  {previewRowsToDisplay.length === 0 ? (
                    <p className="px-3 py-3 text-[11px] text-slate-500">
                      {t.forms.errCuentas}
                    </p>
                  ) : (
                    <table className="w-full border-collapse text-[11.5px]">
                      <thead>
                        <tr className="bg-[#EFF4F2] border-b border-slate-200/80 text-slate-600">
                          <th className="py-1.5 px-2.5 text-left font-semibold">{t.forms.itemCol}</th>
                          <th className="py-1.5 px-2 text-right font-semibold">{t.forms.debeBs}</th>
                          <th className="py-1.5 px-2 text-right font-semibold text-[#1E5CA8]">{t.forms.haberBs}</th>
                          <th className="py-1.5 px-2 text-right font-semibold">{t.forms.debeUsd}</th>
                          <th className="py-1.5 px-2 text-right font-semibold text-[#1E5CA8]">{t.forms.haberUsd}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {previewRowsToDisplay.map((r) => (
                          <tr key={r.key}>
                            <td className="py-1.5 px-2.5 text-slate-800 max-w-[200px] truncate">{r.cuenta}</td>
                            <td className="py-1.5 px-2 text-right tabular-nums text-slate-900">
                              {r.debeBs > 0 ? formatAmount(r.debeBs, lang) : ''}
                            </td>
                            <td className="py-1.5 px-2 text-right tabular-nums text-[#1E5CA8]">
                              {r.haberBs > 0 ? formatAmount(r.haberBs, lang) : ''}
                            </td>
                            <td className="py-1.5 px-2 text-right tabular-nums text-slate-700">
                              {r.debeUsd > 0 ? formatAmount(r.debeUsd, lang) : ''}
                            </td>
                            <td className="py-1.5 px-2 text-right tabular-nums text-[#1E5CA8]/90">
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
                {/* Desktop Excel-style Table with dynamic viewport-aware height & sticky header/totals */}
                <div className="hidden md:block rounded-xl border border-slate-200/90 overflow-hidden">
                  <div className="ck-table-scroll overflow-auto ledger-scroll max-h-[min(56dvh,calc(100dvh-280px))]">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-[#EFF4F2] text-[11px] font-semibold text-slate-600">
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
                        <th className="py-2 px-2 text-right border-r border-slate-200/70 w-24 text-[#1E5CA8]">
                          {t.forms.haberBs}
                        </th>
                        <th className="py-2 px-2 text-right border-r border-slate-200/70 w-24">
                          {t.forms.debeUsd}
                        </th>
                        <th className="py-2 px-2 text-right border-r border-slate-200/70 w-24 text-[#1E5CA8]">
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
                                className={`w-full rounded border border-transparent hover:border-slate-200 focus:border-emerald-600 focus:bg-white bg-transparent px-1.5 py-1.5 text-xs tabular-nums text-right focus:outline-none ${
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
                                className={`w-full rounded border border-transparent hover:border-slate-200 focus:border-emerald-600 focus:bg-white bg-transparent px-1.5 py-1.5 text-xs tabular-nums text-right focus:outline-none ${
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
                                className={`w-full rounded border border-transparent hover:border-slate-200 focus:border-emerald-600 focus:bg-white bg-transparent px-1.5 py-1.5 text-xs tabular-nums text-right focus:outline-none ${
                                  origUsd && row.lado === 'debe'
                                    ? 'font-bold text-[#006B52]'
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
                                className={`w-full rounded border border-transparent hover:border-slate-200 focus:border-emerald-600 focus:bg-white bg-transparent px-1.5 py-1.5 text-xs tabular-nums text-right focus:outline-none ${
                                  origUsd && row.lado === 'haber'
                                    ? 'font-bold text-[#006B52]'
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
                      <tr className="border-t-2 border-slate-200 bg-[#EFF4F2] font-semibold text-slate-900">
                        <td colSpan={showGlosa2 ? 3 : 2} className="py-2 px-2.5 text-left text-[11px]">
                          {t.forms.totales}
                        </td>
                        <td className="py-2 px-2 text-right tabular-nums">
                          {formatAmount(localPreviewSummary.totalDebeBs, lang)}
                        </td>
                        <td className="py-2 px-2 text-right tabular-nums text-[#1E5CA8]">
                          {formatAmount(localPreviewSummary.totalHaberBs, lang)}
                        </td>
                        <td className="py-2 px-2 text-right tabular-nums text-slate-700">
                          {formatAmount(localPreviewSummary.totalDebeUsd, lang)}
                        </td>
                        <td className="py-2 px-2 text-right tabular-nums text-[#1E5CA8]">
                          {formatAmount(localPreviewSummary.totalHaberUsd, lang)}
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                  </div>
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
                              className={`w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs tabular-nums text-right focus:border-emerald-600 focus:outline-none ${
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
                              className={`w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs tabular-nums text-right focus:border-emerald-600 focus:outline-none ${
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
                              className={`w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs tabular-nums text-right focus:border-emerald-600 focus:outline-none ${
                                origUsd && row.lado === 'debe' ? 'font-bold text-[#006B52]' : 'text-slate-500'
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
                              className={`w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs tabular-nums text-right focus:border-emerald-600 focus:outline-none ${
                                origUsd && row.lado === 'haber' ? 'font-bold text-[#006B52]' : 'text-slate-500'
                              }`}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {/* Mobile Totals Summary */}
                  <div className="rounded-xl border border-slate-200 bg-[#F7FAF8] px-3 py-2 text-[11.5px] tabular-nums grid grid-cols-2 gap-1.5">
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
                      <span className="font-semibold text-[#006B52]">{formatAmount(localPreviewSummary.totalDebeUsd, lang)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">{t.forms.haberUsd}:</span>
                      <span className="font-semibold text-[#006B52]">{formatAmount(localPreviewSummary.totalHaberUsd, lang)}</span>
                    </div>
                  </div>
                </div>

                {/* Balance status bar (3 states: incomplete / unbalanced / balanced) */}
                <div
                  data-ck-balance-state={manualBalanceState}
                  className={`rounded-xl border px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2 ${
                    manualBalanceState === 'balanced'
                      ? 'border-[#009B70]/25 bg-[#E5F5ED]/75 text-[#006B52]'
                      : manualBalanceState === 'unbalanced'
                        ? 'border-[#E89B19]/40 bg-[#E89B19]/10 text-amber-950'
                        : 'border-slate-200/90 bg-slate-50/90 text-slate-600'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-medium">
                    {manualBalanceState === 'balanced' ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#009B70] shrink-0" />
                        <span>{t.forms.asientoCuadrado}</span>
                      </>
                    ) : manualBalanceState === 'unbalanced' ? (
                      <>
                        <AlertTriangle className="h-3.5 w-3.5 text-[#E89B19] shrink-0" />
                        <span>
                          {t.forms.desequilibradoBs}:{' '}
                          <strong className="tabular-nums">
                            {formatAmount(Math.abs(localPreviewSummary.diffBs), lang)} Bs
                          </strong>
                        </span>
                      </>
                    ) : (
                      <>
                        <CircleDot className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span>{t.forms.pendienteCompletar}</span>
                      </>
                    )}
                  </div>
                  {manualBalanceState !== 'incomplete' && Math.abs(localPreviewSummary.diffUsd) > 0.005 && (
                    <span className="text-[11px] tabular-nums text-slate-600">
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
                className="rounded-xl border border-[#E89B19]/40 bg-[#E89B19]/10 px-3.5 py-2.5 text-xs text-amber-950 space-y-1"
              >
                <div className="flex items-center gap-1.5 font-semibold text-amber-950">
                  <AlertTriangle className="h-4 w-4 text-[#E89B19] shrink-0" />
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
                className="rounded-xl border border-[#DC4545]/25 bg-[#DC4545]/8 px-3.5 py-2.5 text-xs font-medium text-[#B83232] flex items-start gap-2"
              >
                <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Template saved toast */}
            {tplSuccessMsg && (
              <div
                role="status"
                className="rounded-xl border border-[#009B70]/25 bg-[#E5F5ED]/80 px-3.5 py-2 text-xs font-medium text-[#006B52] flex items-center gap-2"
              >
                <CheckCircle2 className="h-4 w-4 text-[#009B70] shrink-0" />
                <span>{tplSuccessMsg}</span>
              </div>
            )}

            {/* Inline Save as Template drawer */}
            {saveTplOpen && (
              <div className="rounded-xl border border-[#6462A6]/25 bg-[#EEEDF7]/75 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#4E4C8A]">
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
                    className="sm:col-span-7 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 min-h-[38px] text-xs text-slate-900 focus:border-[#6462A6] focus:outline-none"
                  />
                  <label className="sm:col-span-5 inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={tplFavorita}
                      onChange={(e) => setTplFavorita(e.target.checked)}
                      className="rounded border-slate-300 accent-[#6462A6]"
                    />
                    <Star className={`h-3.5 w-3.5 ${tplFavorita ? 'text-[#E89B19] fill-[#E89B19]' : 'text-slate-400'}`} />
                    <span>{t.forms.plantillaFavorita}</span>
                  </label>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={tplSaving}
                    onClick={() => setSaveTplOpen(false)}
                    className="rounded-xl border border-slate-200 bg-white px-3 min-h-[34px] text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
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
                    className="rounded-xl bg-[#6462A6] px-3.5 min-h-[34px] text-[11px] font-semibold text-white hover:bg-[#4E4C8A] disabled:opacity-50 cursor-pointer"
                  >
                    {tplSaving ? t.forms.guardandoPlantilla : t.forms.guardarPlantilla}
                  </button>
                </div>
              </div>
            )}
      </form>
    </AdaptiveModal>

    <AdaptiveModal
      open={confirmDiscardOpen}
      onClose={() => setConfirmDiscardOpen(false)}
      title={t.forms.descartarCambiosTitle}
      maxWidthClass="sm:max-w-sm"
      footer={
        <div className="w-full flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => setConfirmDiscardOpen(false)}
            className="flex-1 sm:flex-initial rounded-xl border border-slate-200 bg-white px-3.5 min-h-[40px] sm:min-h-[36px] text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            {t.forms.seguirEditando}
          </button>
          <button
            type="button"
            onClick={() => {
              setConfirmDiscardOpen(false);
              onClose();
            }}
            className="flex-1 sm:flex-initial rounded-xl bg-[#DC4545] hover:bg-[#B83232] px-3.5 min-h-[40px] sm:min-h-[36px] text-xs font-semibold text-white cursor-pointer"
          >
            {t.forms.descartar}
          </button>
        </div>
      }
    >
      <p className="text-[13px] text-slate-600 leading-relaxed">{t.forms.descartarCambiosDesc}</p>
    </AdaptiveModal>
    </>
  );
};
