import type { ConciliacionItem, GestionItem } from '../types/accounting';
import { todayIsoDate } from '../utils/format';

export type ReconciliationPeriodErrorCode =
  | 'INVALID_RANGE'
  | 'FUTURE_DATE'
  | 'OUTSIDE_GESTION'
  | 'OVERLAP';

export interface ReconciliationPeriodValidationResult {
  ok: boolean;
  code?: ReconciliationPeriodErrorCode;
  conflictingId?: string;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isConciliacionClosed(c: ConciliacionItem): boolean {
  if (c.cerrada === true) return true;
  const st = (c.estado || '').trim().toUpperCase();
  return st === 'CERRADA' || st === 'CERRADO' || st === 'CLOSED';
}

export function resolveGestionBounds(
  gestionId: string | undefined,
  gestiones: GestionItem[]
): { start: string; end: string; gestion: GestionItem | null } | null {
  if (!gestionId) return null;
  const cleanId = gestionId.trim();
  const targetYr = cleanId.match(/\b(20\d{2}|19\d{2})\b/)?.[1];

  const matched =
    gestiones.find((g) => g.id === cleanId || g.nombre === cleanId) ||
    (targetYr
      ? gestiones.find(
          (g) =>
            g.id.includes(targetYr) ||
            g.nombre.includes(targetYr) ||
            (g.fechaInicio && g.fechaInicio.startsWith(targetYr))
        )
      : undefined) ||
    null;

  if (matched?.fechaInicio && matched?.fechaFin) {
    return {
      start: matched.fechaInicio.slice(0, 10),
      end: matched.fechaFin.slice(0, 10),
      gestion: matched,
    };
  }

  if (targetYr) {
    return {
      start: `${targetYr}-01-01`,
      end: `${targetYr}-12-31`,
      gestion: matched,
    };
  }

  return null;
}

export function hasReconciliationPeriodChanged(
  original: ConciliacionItem,
  nextDesde: string,
  nextHasta: string
): boolean {
  const origDesde = (original.fechaDesde || '').slice(0, 10);
  const origHasta = (original.fechaHasta || original.fechaCorte || '').slice(0, 10);
  return origDesde !== nextDesde.slice(0, 10) || origHasta !== nextHasta.slice(0, 10);
}

export function validateReconciliationPeriod(params: {
  desde: string;
  hasta: string;
  cuentaId: string;
  cuentaCodigo?: string;
  gestionId?: string;
  gestiones: GestionItem[];
  existingReconciliations: ConciliacionItem[];
  excludeId?: string;
  today?: string;
}): ReconciliationPeriodValidationResult {
  const desde = (params.desde || '').trim().slice(0, 10);
  const hasta = (params.hasta || '').trim().slice(0, 10);

  if (!ISO_DATE_RE.test(desde) || !ISO_DATE_RE.test(hasta) || desde > hasta) {
    return { ok: false, code: 'INVALID_RANGE' };
  }

  const today = (params.today || todayIsoDate()).slice(0, 10);
  if (hasta > today) {
    return { ok: false, code: 'FUTURE_DATE' };
  }

  const bounds = resolveGestionBounds(params.gestionId, params.gestiones);
  if (bounds) {
    if (desde < bounds.start || hasta > bounds.end) {
      return { ok: false, code: 'OUTSIDE_GESTION' };
    }
  }

  // Overlap validation against other reconciliations for the same bank account
  const targetCuentaId = (params.cuentaId || '').trim();
  const targetCuentaCodigo = (params.cuentaCodigo || '').trim();

  for (const existing of params.existingReconciliations) {
    if (params.excludeId && existing.id === params.excludeId) continue;

    const sameAccount =
      (Boolean(targetCuentaId) &&
        (existing.cuentaId === targetCuentaId || existing.cuentaCodigo === targetCuentaId)) ||
      (Boolean(targetCuentaCodigo) &&
        (existing.cuentaCodigo === targetCuentaCodigo || existing.cuentaId === targetCuentaCodigo));

    if (!sameAccount) continue;

    const exDesde = (existing.fechaDesde || '').slice(0, 10);
    const exHasta = (existing.fechaHasta || existing.fechaCorte || '').slice(0, 10);
    if (!ISO_DATE_RE.test(exDesde) || !ISO_DATE_RE.test(exHasta)) continue;

    if (desde <= exHasta && exDesde <= hasta) {
      return { ok: false, code: 'OVERLAP', conflictingId: existing.id };
    }
  }

  return { ok: true };
}

export function canDeleteReconciliation(conciliacion: ConciliacionItem): {
  ok: boolean;
  reason?: 'CLOSED';
} {
  if (isConciliacionClosed(conciliacion)) {
    return { ok: false, reason: 'CLOSED' };
  }
  return { ok: true };
}

export function canReopenReconciliation(
  conciliacion: ConciliacionItem,
  gestiones: GestionItem[]
): {
  ok: boolean;
  reason?: 'NOT_CLOSED' | 'GESTION_CLOSED';
} {
  if (!isConciliacionClosed(conciliacion)) {
    return { ok: false, reason: 'NOT_CLOSED' };
  }
  const bounds = resolveGestionBounds(
    conciliacion.gestion || conciliacion.fechaHasta?.slice(0, 4),
    gestiones
  );
  if (bounds?.gestion?.cerrada === true) {
    return { ok: false, reason: 'GESTION_CLOSED' };
  }
  return { ok: true };
}
