import type { GestionCloseResultData, GestionItem } from '../types/accounting';

export type GestionErrorCategory =
  | 'registros_asociados'
  | 'gestion_anterior_abierta'
  | 'gestion_posterior_cerrada'
  | 'tc_requerido'
  | 'pendientes_recurrentes'
  | 'descuadre_contable'
  | 'error_conexion'
  | 'pendiente_confirmacion';

/**
 * Classifies a backend error or impediment ONLY when the server's real code or message
 * clearly matches a known accounting/network category. Returns null for generic errors
 * so the UI never invents a cause.
 */
export function classifyGestionErrorCategory(
  code?: string | null,
  message?: string | null
): GestionErrorCategory | null {
  const c = String(code || '').trim().toUpperCase();
  const m = String(message || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (c === 'PENDING_CONFIRMATION') return 'pendiente_confirmacion';
  if (
    c === 'UPSTREAM_TIMEOUT' ||
    c === 'TIMEOUT' ||
    c === 'NETWORK_ERROR' ||
    c === 'UPSTREAM_UNREACHABLE' ||
    c === 'OFFLINE_WRITE_BLOCKED' ||
    m.includes('sin conexion') ||
    m.includes('internet') ||
    m.includes('tardo demasiado') ||
    m.includes('timeout')
  ) {
    return 'error_conexion';
  }

  if (
    c.includes('HAS_RECORDS') ||
    c.includes('NOT_EMPTY') ||
    c.includes('REGISTROS_ASOCIADOS') ||
    c.includes('ASSOCIATED_RECORDS') ||
    c.includes('DEPENDENC') ||
    m.includes('dependencias') ||
    m.includes('registros asociados') ||
    m.includes('movimientos asociados') ||
    m.includes('tiene asientos') ||
    m.includes('tiene movimientos') ||
    m.includes('no esta vacia') ||
    (m.includes('no se puede eliminar') &&
      (m.includes('asiento') ||
        m.includes('movimiento') ||
        m.includes('iglesia') ||
        m.includes('conciliacion') ||
        m.includes('registro') ||
        m.includes('dependencia')))
  ) {
    return 'registros_asociados';
  }

  if (
    c.includes('PREVIOUS_OPEN') ||
    c.includes('PRIOR_OPEN') ||
    c.includes('ANTERIOR_ABIERTA') ||
    (m.includes('anterior') && m.includes('abierta')) ||
    (m.includes('previa') && m.includes('abierta'))
  ) {
    return 'gestion_anterior_abierta';
  }

  if (
    c.includes('NEXT_CLOSED') ||
    c.includes('POSTERIOR_CERRADA') ||
    c.includes('LATER_CLOSED') ||
    (m.includes('posterior') && m.includes('cerrada')) ||
    (m.includes('siguiente') && m.includes('cerrada'))
  ) {
    return 'gestion_posterior_cerrada';
  }

  if (
    c.includes('TC_REQUIRED') ||
    c.includes('TC_INVALID') ||
    c.includes('MISSING_TC') ||
    m.includes('introduce el tc de cierre') ||
    (m.includes('tipo de cambio') && (m.includes('requerido') || m.includes('obligatorio') || m.includes('invalido') || m.includes('mayor a cero'))) ||
    (m.includes('tc de cierre') && (m.includes('requerido') || m.includes('obligatorio') || m.includes('invalido') || m.includes('introduce')))
  ) {
    return 'tc_requerido';
  }

  if (
    c.includes('PENDING_RECURRENT') ||
    c.includes('PENDIENTES') ||
    (m.includes('recurrente') && m.includes('pendiente')) ||
    m.includes('movimientos pendientes')
  ) {
    return 'pendientes_recurrentes';
  }

  if (
    c.includes('UNBALANCED') ||
    c.includes('DESCUADRE') ||
    c.includes('IMBALANCE') ||
    m.includes('descuadre') ||
    m.includes('desequilibr') ||
    m.includes('no cuadra')
  ) {
    return 'descuadre_contable';
  }

  return null;
}

export function formatDeleteConfirmationMessage(template: string, yearDisplay: string): string {
  return template.replace(/\{anio\}/g, yearDisplay);
}

/**
 * Extracts a 4-digit year from a GestionItem (preferring explicit `anio`).
 */
export function extractGestionYearNumber(g: GestionItem): number | null {
  if (typeof g.anio === 'number' && Number.isFinite(g.anio) && g.anio >= 1900 && g.anio <= 2100) {
    return Math.trunc(g.anio);
  }
  const match = `${g.nombre || ''} ${g.id || ''}`.match(/\b(19\d{2}|20\d{2})\b/);
  return match ? Number(match[1]) : null;
}

/**
 * Suggests the next available fiscal year (max existing year + 1, e.g., 2027 when 2026 is the latest).
 */
export function suggestNextAvailableYear(gestiones: GestionItem[]): number {
  let maxYear = 0;
  for (const g of gestiones) {
    const yr = extractGestionYearNumber(g);
    if (yr !== null && yr > maxYear) {
      maxYear = yr;
    }
  }
  if (maxYear > 0) return maxYear + 1;
  return new Date().getFullYear() + 1;
}

/**
 * Returns true if the given 4-digit year already exists in the fiscal years list.
 */
export function hasExistingGestionYear(gestiones: GestionItem[], anio: number): boolean {
  if (!Number.isInteger(anio)) return false;
  return gestiones.some((g) => {
    const yr = extractGestionYearNumber(g);
    if (yr !== null && yr === anio) return true;
    const targetStr = String(anio);
    return g.id.trim() === targetStr || (g.nombre || '').trim() === targetStr;
  });
}

/**
 * Translates known Google Apps Script validation messages to German when `lang === 'de'`,
 * while preserving the exact server message in Spanish or for unrecognized/generic errors.
 */
export function translateBackendValidationMessage(
  message: string | null | undefined,
  code: string | null | undefined,
  lang: 'es' | 'de'
): string {
  const raw = String(message || '').trim();
  if (!raw || lang !== 'de') return raw;

  const normalize = (s: string) =>
    s
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[.!?\s]+$/g, '');

  const translateSingleClause = (clause: string): string | null => {
    const trimmed = clause.trim();
    if (!trimmed) return null;
    const norm = normalize(trimmed);

    if (norm === 'anio invalido' || norm === 'ano invalido') {
      return 'Ungültiges Geschäftsjahr.';
    }
    if (norm === 'gestion no abierta' || norm === 'la gestion no esta abierta') {
      return 'Das Geschäftsjahr ist nicht geöffnet.';
    }
    if (norm === 'gestion no cerrada' || norm === 'la gestion no esta cerrada') {
      return 'Das Geschäftsjahr ist nicht abgeschlossen.';
    }
    if (norm === 'gestion ya cerrada' || norm === 'la gestion ya esta cerrada') {
      return 'Das Geschäftsjahr ist bereits abgeschlossen.';
    }
    if (norm === 'gestion no encontrada' || norm === 'no se encontro la gestion') {
      return 'Geschäftsjahr nicht gefunden.';
    }
    if (norm.includes('gestion ya existe') || norm.includes('ya existe una gestion') || norm.includes('anio ya existe')) {
      return 'Dieses Geschäftsjahr existiert bereits.';
    }
    if (norm === 'introduce el tc de cierre' || norm.includes('introduce el tc de cierre')) {
      return 'Bitte den Abschluss-Wechselkurs eingeben.';
    }
    if (norm.includes('tc de cierre invalido') || norm.includes('tipo de cambio invalido')) {
      return 'Ungültiger Abschluss-Wechselkurs.';
    }
    const depMatch = trimmed.match(/gesti[oó]n\s+con\s+dependencias\s+en\s+(.+?)\.?\s*$/i);
    if (depMatch) {
      const target = depMatch[1].trim();
      const targetMap: Record<string, string> = {
        asientos: 'Buchungen (Asientos)',
        movimientos: 'Buchungszeilen (Movimientos)',
        iglesia: 'Kirchenabgabe (Iglesia)',
        conciliaciones: 'Bankabstimmungen (Conciliaciones)',
        conciliacion: 'Bankabstimmung (Conciliación)',
        recurrentes: 'Wiederkehrende Buchungen',
        pendientes: 'Ausstehende wiederkehrende Buchungen',
        tipos_cambio: 'Wechselkurse (Tipos_Cambio)',
      };
      const localizedTarget = targetMap[normalize(target)] || target;
      return `Das Geschäftsjahr hat verknüpfte Datensätze in ${localizedTarget}.`;
    }
    if (norm.includes('registros asociados') || norm.includes('movimientos asociados') || norm.includes('no esta vacia')) {
      return 'Das Geschäftsjahr kann nicht gelöscht werden, da verknüpfte Datensätze vorhanden sind.';
    }
    if ((norm.includes('anterior') || norm.includes('previa')) && norm.includes('abierta')) {
      return 'Ein vorheriges Geschäftsjahr ist noch geöffnet und muss zuerst abgeschlossen werden.';
    }
    if ((norm.includes('posterior') || norm.includes('siguiente')) && norm.includes('cerrada')) {
      return 'Ein nachfolgendes Geschäftsjahr ist bereits abgeschlossen und verhindert die Wiedereröffnung.';
    }
    if (norm.includes('movimientos pendientes') || (norm.includes('recurrente') && norm.includes('pendiente'))) {
      return 'Es bestehen noch ausstehende wiederkehrende Buchungen in diesem Geschäftsjahr.';
    }
    if (norm.includes('descuadre') || norm.includes('no cuadra')) {
      return 'Es liegt eine Buchungsdifferenz vor, die vor dem Abschluss korrigiert werden muss.';
    }
    if (norm.includes('confirmar explicitamente la eliminacion')) {
      return 'Für das Löschen des Geschäftsjahres ist eine ausdrückliche Bestätigung erforderlich.';
    }
    return null;
  };

  // Handle multi-sentence backend validations like "Gestion no abierta. Introduce el TC de cierre."
  // before whole-string substring checks so earlier sentences are never swallowed.
  const parts = raw
    .split(/(?<=[.!?])\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length > 1) {
    let anyTranslated = false;
    const translatedParts = parts.map((part) => {
      const tr = translateSingleClause(part);
      if (tr) {
        anyTranslated = true;
        return tr;
      }
      return part;
    });
    if (anyTranslated) {
      return translatedParts.join(' ');
    }
  }

  // Single-clause match
  const whole = translateSingleClause(raw);
  if (whole) return whole;

  // Code-based fallback only for explicit known validation codes
  const upperCode = String(code || '').trim().toUpperCase();
  if (upperCode === 'INVALID_YEAR') return 'Ungültiges Geschäftsjahr.';

  return raw;
}

/**
 * Resolves the next active gestion ID after a close operation, prioritizing `siguienteGestion`
 * returned by Google Apps Script and reconciling against the synced local list.
 */
export function resolveNextGestionAfterClose(
  result: GestionCloseResultData,
  localGestiones: GestionItem[]
): { id?: string; nombre?: string } {
  const rawNext = result.siguienteGestion || result.gestionSiguienteId;
  if (rawNext) {
    const matched = localGestiones.find(
      (g) =>
        g.id === rawNext ||
        g.nombre === rawNext ||
        (g.anio !== null && g.anio !== undefined && String(g.anio) === rawNext)
    );
    if (matched) {
      return {
        id: matched.id,
        nombre: result.gestionSiguienteNombre || matched.nombre || matched.id,
      };
    }
    return {
      id: rawNext,
      nombre: result.gestionSiguienteNombre || rawNext,
    };
  }

  const fallback =
    localGestiones.find((g) => g.activa && !g.cerrada && g.id !== result.gestionCerradaId) ||
    localGestiones
      .filter((g) => !g.cerrada && g.id !== result.gestionCerradaId)
      .sort((a, b) => (a.anio ?? 9999) - (b.anio ?? 9999))[0];

  if (fallback) {
    return { id: fallback.id, nombre: fallback.nombre || fallback.id };
  }
  return {};
}
