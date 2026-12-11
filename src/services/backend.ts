import type {
  AccountItem,
  BackendResponse,
  BackupDriveItem,
  BackupExportPayload,
  BackupRestoreResult,
  BackupValidateResult,
  BalanceSheetData,
  BcbQuoteInfo,
  BootstrapData,
  ChurchObligationItem,
  ChurchRecordItem,
  ChurchSummaryData,
  ConciliacionItem,
  ConfirmAllResponseData,
  ExchangeRateInfo,
  GestionItem,
  IncomeStatementData,
  JournalRow,
  LedgerData,
  MonthlyResultsData,
  PendingRecurrentItem,
  PlantillaItem,
  RecurrenteScheduleItem,
  SyncChangesData,
  SyncEntityName,
  SyncManifestData,
  SyncSnapshotData,
  TcApplyResult,
  TcMode,
  TcSimulationResult,
  TrialBalanceData,
} from '../types/accounting';
import { isAllGestiones } from '../utils/format';

export type BackendAction =
  | 'health'
  | 'auth.status'
  | 'auth.login'
  | 'auth.session'
  | 'auth.logout'
  | 'auth.changePin'
  | 'app.bootstrap'
  | 'config.get'
  | 'config.update'
  | 'gestiones.list'
  | 'gestiones.select'
  | 'gestiones.create'
  | 'gestiones.previewClose'
  | 'gestiones.close'
  | 'gestiones.reopen'
  | 'gestiones.delete'
  | 'cuentas.list'
  | 'cuentas.get'
  | 'cuentas.create'
  | 'cuentas.update'
  | 'cuentas.delete'
  | 'cuentas.favorite'
  | 'cuentas.reorder'
  | 'tc.get'
  | 'tc.mode'
  | 'tc.simulate'
  | 'tc.apply'
  | 'tc.history'
  | 'bcb.get'
  | 'bcb.apply'
  | 'contabilidad.list'
  | 'contabilidad.get'
  | 'contabilidad.preview'
  | 'contabilidad.create'
  | 'contabilidad.update'
  | 'contabilidad.delete'
  | 'contabilidad.duplicate'
  | 'historico.preview'
  | 'historico.update'
  | 'historico.delete'
  | 'reportes.resultados'
  | 'reportes.balance'
  | 'reportes.mayor'
  | 'reportes.comprobacion'
  | 'reportes.mensuales'
  | 'reportes.export'
  | 'iglesia.summary'
  | 'iglesia.obligations'
  | 'iglesia.list'
  | 'iglesia.pay'
  | 'conciliacion.list'
  | 'conciliacion.get'
  | 'conciliacion.create'
  | 'conciliacion.update'
  | 'conciliacion.verify'
  | 'conciliacion.close'
  | 'conciliacion.delete'
  | 'conciliacion.reopen'
  | 'backup.export'
  | 'backup.create'
  | 'backup.list'
  | 'backup.validate'
  | 'backup.restore'
  | 'plantillas.save'
  | 'plantillas.delete'
  | 'recurrentes.list'
  | 'recurrentes.create'
  | 'recurrentes.update'
  | 'recurrentes.generate'
  | 'recurrentes.status'
  | 'pendientes.update'
  | 'pendientes.confirm'
  | 'pendientes.confirmAll'
  | 'pendientes.skip'
  | 'sync.manifest'
  | 'sync.snapshot'
  | 'sync.changes';

const BACKEND_ENDPOINT = '/api/backend';

// Session token held in memory; proxy also maintains an HttpOnly cookie for page reload continuity.
let memoryToken: string | null = null;
let onUnauthorizedSession: (() => void) | null = null;

export function setSessionToken(token: string | null): void {
  memoryToken = token && token.trim().length > 0 ? token.trim() : null;
}

export function getSessionToken(): string | null {
  return memoryToken;
}

export function clearSessionToken(): void {
  memoryToken = null;
}

export function setOnSessionExpired(handler: (() => void) | null): void {
  onUnauthorizedSession = handler;
}

function extractToken(response: BackendResponse<unknown>): string | null {
  if (!response.ok) return null;
  if (typeof response.token === 'string' && response.token.trim()) {
    return response.token.trim();
  }
  const data = response.data as Record<string, unknown> | null | undefined;
  if (data && typeof data === 'object') {
    if (typeof data.token === 'string' && data.token.trim()) {
      return data.token.trim();
    }
    const session = data.session as Record<string, unknown> | null | undefined;
    if (session && typeof session === 'object' && typeof session.token === 'string' && session.token.trim()) {
      return session.token.trim();
    }
  }
  return null;
}

function pickFirstString(...values: unknown[]): string | null {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) {
      return v.trim();
    }
  }
  return null;
}

function normalizeClientResponse<T>(raw: Record<string, unknown>): BackendResponse<T> {
  if (raw.ok === true) {
    return {
      ok: true,
      data: raw.data as T,
      version: typeof raw.version === 'string' ? raw.version : null,
      ...(typeof raw.token === 'string' ? { token: raw.token } : {}),
    };
  }

  const errObj =
    raw.error && typeof raw.error === 'object' && !Array.isArray(raw.error)
      ? (raw.error as Record<string, unknown>)
      : null;
  const dataObj =
    raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)
      ? (raw.data as Record<string, unknown>)
      : null;

  const code =
    pickFirstString(
      errObj?.code,
      errObj?.codigo,
      raw.code,
      raw.codigo,
      dataObj?.code,
      dataObj?.codigo
    ) ?? undefined;

  const primaryMessage = pickFirstString(
    typeof raw.error === 'string' ? raw.error : null,
    errObj?.message,
    errObj?.mensaje,
    errObj?.error,
    errObj?.descripcion,
    errObj?.motivo,
    raw.mensaje,
    raw.message,
    raw.motivo,
    dataObj?.error,
    dataObj?.mensaje,
    dataObj?.message
  );

  const details =
    pickFirstString(
      errObj?.detalle,
      errObj?.details,
      errObj?.detail,
      errObj?.cause,
      raw.detalle,
      raw.details,
      raw.detail,
      raw.cause,
      dataObj?.detalle,
      dataObj?.details,
      dataObj?.detail
    ) ?? undefined;

  let message = primaryMessage || details || 'Error al comunicarse con el backend.';
  if (primaryMessage && details && !primaryMessage.toLowerCase().includes(details.toLowerCase())) {
    message = `${primaryMessage} (${details})`;
  }

  return {
    ok: false,
    error: message,
    code,
    ...(details ? { details } : {}),
    ...(dataObj ? { data: dataObj } : {}),
    version: typeof raw.version === 'string' ? raw.version : null,
  };
}

const SESSION_EXPIRED_CODES = new Set([
  'SESSION_EXPIRED',
  'INVALID_SESSION',
  'INVALID_TOKEN',
  'TOKEN_EXPIRED',
  'UNAUTHENTICATED',
  'AUTH_REQUIRED',
]);

const DEFAULT_CLIENT_TIMEOUT_MS = 35_000;
const LONG_CLIENT_TIMEOUT_MS = 95_000;

function isLongTimeoutAction(action: BackendAction): boolean {
  return (
    action.startsWith('backup.') ||
    action === 'gestiones.create' ||
    action === 'gestiones.previewClose' ||
    action === 'gestiones.close' ||
    action === 'gestiones.reopen' ||
    action === 'gestiones.delete' ||
    action === 'iglesia.summary' ||
    action === 'iglesia.obligations'
  );
}

const DEDUPLICATED_READ_ACTIONS = new Set<BackendAction>([
  'sync.manifest',
  'reportes.resultados',
  'reportes.balance',
  'reportes.comprobacion',
  'reportes.mensuales',
  'reportes.mayor',
  'iglesia.summary',
  'iglesia.obligations',
  'iglesia.list',
  'gestiones.list',
  'tc.get',
  'tc.history',
  'bcb.get',
  'conciliacion.list',
  'conciliacion.get',
  'recurrentes.list',
  'cuentas.list',
  'cuentas.get',
  'config.get',
  'backup.export',
  'backup.list',
]);

// Strictly read-only idempotent backup queries that are safe to auto-retry once or twice
// on transient proxy/gateway/cold-start failures. NEVER include backup.restore, backup.create,
// or any mutating accounting operation here.
const RETRYABLE_READ_ONLY_ACTIONS = new Set<BackendAction>(['backup.export', 'backup.list']);
const TRANSIENT_RETRY_CODES = new Set<string>([
  'INVALID_PROXY_RESPONSE',
  'INVALID_UPSTREAM_RESPONSE',
  'UPSTREAM_HTML_ERROR',
  'UPSTREAM_TIMEOUT',
  'UPSTREAM_UNREACHABLE',
  'NETWORK_ERROR',
]);

function waitWithSignal(ms: number, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'undefined';
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(',')}}`;
}

const inFlightReadRequests = new Map<string, Promise<BackendResponse<unknown>>>();

export async function callBackend<T = unknown>(
  action: BackendAction,
  payload: Record<string, unknown> = {},
  options?: {
    signal?: AbortSignal;
    tokenOverride?: string | null;
    timeoutMs?: number;
    maxRetries?: number;
    onRetry?: (attempt: number, maxRetries: number) => void;
  }
): Promise<BackendResponse<T>> {
  const tokenToUse = options?.tokenOverride !== undefined ? options.tokenOverride : memoryToken;
  const canDeduplicate = !options?.signal && DEDUPLICATED_READ_ACTIONS.has(action);
  const dedupKey = canDeduplicate
    ? `${action}::${tokenToUse ?? ''}::${stableStringify(payload)}`
    : '';

  if (canDeduplicate) {
    const existing = inFlightReadRequests.get(dedupKey);
    if (existing) {
      return existing as Promise<BackendResponse<T>>;
    }
  }

  const allowedRetries = RETRYABLE_READ_ONLY_ACTIONS.has(action)
    ? Math.max(0, Math.min(2, options?.maxRetries ?? 2))
    : 0;

  const executeSingleAttempt = async (): Promise<BackendResponse<T>> => {
    const timeoutMs =
      typeof options?.timeoutMs === 'number' && options.timeoutMs > 0
        ? options.timeoutMs
        : isLongTimeoutAction(action)
          ? LONG_CLIENT_TIMEOUT_MS
          : DEFAULT_CLIENT_TIMEOUT_MS;

    const controller = new AbortController();
    let timedOut = false;
    const timerId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const onExternalAbort = () => controller.abort();
    if (options?.signal) {
      if (options.signal.aborted) {
        clearTimeout(timerId);
        return {
          ok: false,
          error: 'Solicitud cancelada.',
          code: 'ABORTED',
          version: null,
        };
      }
      options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

  try {
    const res = await fetch(BACKEND_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ContaKlassen',
      },
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
      body: JSON.stringify({
        action,
        payload,
        token: tokenToUse,
      }),
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        error:
          res.status === 504
            ? 'El servidor tardó demasiado en responder. Verifique el estado real antes de reintentar.'
            : 'El servidor proxy devolvió una respuesta inesperada.',
        code: res.status === 504 ? 'UPSTREAM_TIMEOUT' : 'INVALID_PROXY_RESPONSE',
        version: null,
      };
    }

    const rawJson = (await res.json()) as Record<string, unknown>;
    const parsed = normalizeClientResponse<T>(rawJson);

    if (action === 'auth.login' && parsed.ok) {
      const token = extractToken(parsed);
      if (token) setSessionToken(token);
    } else if (action === 'auth.logout') {
      clearSessionToken();
    } else if (
      !parsed.ok &&
      !action.startsWith('auth.') &&
      action !== 'health' &&
      parsed.code &&
      SESSION_EXPIRED_CODES.has(parsed.code.toUpperCase())
    ) {
      clearSessionToken();
      if (onUnauthorizedSession) {
        onUnauthorizedSession();
      }
    }

    return parsed;
  } catch (err) {
    const errName =
      err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
    if (timedOut || errName === 'TimeoutError') {
      return {
        ok: false,
        error: 'El backend de Google Apps Script tardó demasiado en responder. Verificando estado real...',
        code: 'UPSTREAM_TIMEOUT',
        version: null,
      };
    }
    if (errName === 'AbortError' || options?.signal?.aborted) {
      return {
        ok: false,
        error: 'Solicitud cancelada.',
        code: 'ABORTED',
        version: null,
      };
    }
    return {
      ok: false,
      error: 'Sin conexión con el servidor. Verifique su conexión a Internet.',
      code: 'NETWORK_ERROR',
      version: null,
    };
    } finally {
      clearTimeout(timerId);
      if (options?.signal) {
        options.signal.removeEventListener('abort', onExternalAbort);
      }
    }
  };

  const executeCall = async (): Promise<BackendResponse<T>> => {
    let lastResult = await executeSingleAttempt();
    if (lastResult.ok || allowedRetries <= 0) {
      return lastResult;
    }

    const backoffMs = [1200, 2200];
    for (let attempt = 1; attempt <= allowedRetries; attempt++) {
      const code = (lastResult.code || '').toUpperCase();
      const isTransient = TRANSIENT_RETRY_CODES.has(code);
      if (!isTransient || options?.signal?.aborted) {
        break;
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        break;
      }
      options?.onRetry?.(attempt, allowedRetries);
      const continued = await waitWithSignal(backoffMs[attempt - 1] ?? 2000, options?.signal);
      if (!continued) {
        break;
      }
      lastResult = await executeSingleAttempt();
      if (lastResult.ok) {
        return lastResult;
      }
    }

    return lastResult;
  };

  if (!canDeduplicate) {
    return executeCall();
  }

  const promise = executeCall().finally(() => {
    if (inFlightReadRequests.get(dedupKey) === promise) {
      inFlightReadRequests.delete(dedupKey);
    }
  });
  inFlightReadRequests.set(dedupKey, promise as Promise<BackendResponse<unknown>>);
  return promise;
}

export const backendService = {
  // Verificación de conexión
  health: () => callBackend<Record<string, unknown>>('health'),

  // Autenticación
  authStatus: () => callBackend<Record<string, unknown>>('auth.status'),
  authLogin: (pin: string) => callBackend<{ token?: string; [key: string]: unknown }>('auth.login', { pin }),
  authSession: () => callBackend<{ authenticated?: boolean; active?: boolean; [key: string]: unknown }>('auth.session'),
  authLogout: () => callBackend<Record<string, unknown>>('auth.logout'),
  authChangePin: (currentPin: string, newPin: string) =>
    callBackend<Record<string, unknown>>('auth.changePin', { currentPin, newPin }),

  // Inicialización y configuración
  appBootstrap: (payload: Record<string, unknown> = {}) => callBackend<BootstrapData>('app.bootstrap', payload),
  configGet: () => callBackend<Record<string, unknown>>('config.get'),
  configUpdate: (payload: Record<string, unknown>) => callBackend<Record<string, unknown>>('config.update', payload),

  // Gestiones, cuentas y tipo de cambio
  gestionesList: () => callBackend<GestionItem[] | { gestiones?: GestionItem[] }>('gestiones.list'),
  gestionesSelect: (gestion: string) =>
    callBackend<Record<string, unknown>>('gestiones.select', { id: gestion, gestion }),
  gestionesCreate: (payload: { anio: number; requestId?: string }) =>
    callBackend<Record<string, unknown>>('gestiones.create', {
      anio: payload.anio,
      ...(payload.requestId ? { requestId: payload.requestId } : {}),
    }),
  gestionesPreviewClose: (
    payload: {
      gestionId: string;
      tcCierre?: number | null;
      contabilizarDiferencias?: boolean;
    },
    options?: { signal?: AbortSignal }
  ) =>
    callBackend<Record<string, unknown>>(
      'gestiones.previewClose',
      {
        id: payload.gestionId,
        gestionId: payload.gestionId,
        gestion: payload.gestionId,
        ...(payload.tcCierre !== undefined &&
        payload.tcCierre !== null &&
        Number.isFinite(payload.tcCierre) &&
        payload.tcCierre > 0
          ? { tcCierre: payload.tcCierre, tc: payload.tcCierre }
          : {}),
        ...(typeof payload.contabilizarDiferencias === 'boolean'
          ? {
              contabilizarDiferencias: payload.contabilizarDiferencias,
              contabilizarDiferenciasCambiarias: payload.contabilizarDiferencias,
            }
          : {}),
      },
      options
    ),
  gestionesClose: (payload: {
    gestionId: string;
    tcCierre: number;
    contabilizarDiferencias: boolean;
    requestId: string;
  }) =>
    callBackend<Record<string, unknown>>('gestiones.close', {
      id: payload.gestionId,
      gestionId: payload.gestionId,
      gestion: payload.gestionId,
      tcCierre: payload.tcCierre,
      tc: payload.tcCierre,
      contabilizarDiferencias: payload.contabilizarDiferencias,
      contabilizarDiferenciasCambiarias: payload.contabilizarDiferencias,
      confirmar: true,
      requestId: payload.requestId,
    }),
  gestionesReopen: (payload: { gestionId: string; requestId: string }) =>
    callBackend<Record<string, unknown>>('gestiones.reopen', {
      id: payload.gestionId,
      gestionId: payload.gestionId,
      gestion: payload.gestionId,
      confirmar: true,
      requestId: payload.requestId,
    }),
  gestionesDelete: (payload: { gestionId: string; confirmado: boolean; requestId: string }) =>
    callBackend<Record<string, unknown>>('gestiones.delete', {
      id: payload.gestionId,
      gestionId: payload.gestionId,
      gestion: payload.gestionId,
      confirmar: payload.confirmado,
      confirmado: payload.confirmado,
      confirm: payload.confirmado,
      requestId: payload.requestId,
    }),
  cuentasList: (payload: Record<string, unknown> = {}) =>
    callBackend<AccountItem[] | { cuentas?: AccountItem[] }>('cuentas.list', payload),
  cuentasGet: (payload: { id: string }) =>
    callBackend<Record<string, unknown>>('cuentas.get', payload),
  cuentasCreate: (payload: Record<string, unknown>) =>
    callBackend<Record<string, unknown>>('cuentas.create', payload),
  cuentasUpdate: (payload: { id: string; changes: Record<string, unknown> }) =>
    callBackend<Record<string, unknown>>('cuentas.update', payload),
  cuentasDelete: (payload: { id: string }) =>
    callBackend<Record<string, unknown>>('cuentas.delete', payload),
  cuentasFavorite: (payload: Record<string, unknown>) =>
    callBackend<Record<string, unknown>>('cuentas.favorite', payload),
  cuentasReorder: (payload: Record<string, unknown>) =>
    callBackend<Record<string, unknown>>('cuentas.reorder', payload),
  tcGet: (payload: Record<string, unknown> = {}) =>
    callBackend<ExchangeRateInfo | Record<string, unknown> | number>('tc.get', payload),
  tcMode: (payload: { modo: TcMode }) =>
    callBackend<Record<string, unknown>>('tc.mode', payload),
  tcSimulate: (payload: { tc: number; fecha: string }) =>
    callBackend<TcSimulationResult | Record<string, unknown>>('tc.simulate', payload),
  tcApply: (payload: { tc: number; fecha: string; requestId: string }) =>
    callBackend<TcApplyResult | Record<string, unknown>>('tc.apply', payload),
  bcbGet: (payload: Record<string, unknown> = {}) =>
    callBackend<BcbQuoteInfo | Record<string, unknown>>('bcb.get', payload),
  bcbApply: (payload: { tc: number; fecha: string; requestId: string }) =>
    callBackend<TcApplyResult | Record<string, unknown>>('bcb.apply', payload),
  tcHistory: (payload: Record<string, unknown> = {}) =>
    callBackend<ExchangeRateInfo[] | { history?: ExchangeRateInfo[]; historial?: ExchangeRateInfo[]; items?: ExchangeRateInfo[] }>(
      'tc.history',
      payload
    ),

  // Contabilidad
  contabilidadList: (filters: {
    gestion?: string;
    desde?: string;
    hasta?: string;
    cuenta?: string;
    page?: number;
    limit?: number;
    offset?: number;
    cursor?: string;
  } = {}) =>
    callBackend<
      | JournalRow[]
      | {
          filas?: JournalRow[];
          movimientos?: JournalRow[];
          items?: JournalRow[];
          rows?: JournalRow[];
          hasMore?: boolean;
          hasNext?: boolean;
          nextCursor?: string | null;
          nextPage?: number | null;
          page?: number;
          totalPages?: number;
          total?: number;
          limit?: number;
          pagination?: Record<string, unknown>;
          meta?: Record<string, unknown>;
        }
    >('contabilidad.list', filters),

  contabilidadGet: (payload: { id?: string; asientoId?: string; gestion?: string }) =>
    callBackend<Record<string, unknown>>('contabilidad.get', payload),

  contabilidadPreview: (payload: Record<string, unknown>) =>
    callBackend<Record<string, unknown>>('contabilidad.preview', payload),

  contabilidadCreate: (payload: Record<string, unknown>) =>
    callBackend<Record<string, unknown>>('contabilidad.create', payload),

  contabilidadUpdate: (payload: Record<string, unknown>) =>
    callBackend<Record<string, unknown>>('contabilidad.update', payload),

  contabilidadDelete: (payload: Record<string, unknown>) =>
    callBackend<Record<string, unknown>>('contabilidad.delete', payload),

  contabilidadDuplicate: (payload: Record<string, unknown>) =>
    callBackend<Record<string, unknown>>('contabilidad.duplicate', payload),

  historicoPreview: (payload: {
    id: string;
    version: string | number;
    changes?: Record<string, unknown>;
    eliminar?: boolean;
  }) => callBackend<Record<string, unknown>>('historico.preview', payload),

  historicoUpdate: (payload: {
    id: string;
    version: string | number;
    requestId: string;
    confirmarDescuadre: boolean;
    changes: Record<string, unknown>;
  }) => callBackend<Record<string, unknown>>('historico.update', payload),

  historicoDelete: (payload: {
    id: string;
    version: string | number;
    requestId: string;
    confirmarDescuadre: boolean;
  }) => callBackend<Record<string, unknown>>('historico.delete', payload),

  // Reportes
  reportesResultados: (filters: { gestion?: string; desde?: string; hasta?: string } = {}) =>
    callBackend<IncomeStatementData>('reportes.resultados', filters),

  reportesBalance: (filters: { gestion?: string; hasta?: string } = {}) =>
    callBackend<BalanceSheetData>('reportes.balance', filters),

  reportesMayor: (filters: { cuenta: string; gestion?: string; desde?: string; hasta?: string }) =>
    callBackend<LedgerData>('reportes.mayor', filters),

  reportesComprobacion: (filters: { gestion?: string; desde?: string; hasta?: string } = {}) =>
    callBackend<TrialBalanceData>('reportes.comprobacion', filters),

  reportesMensuales: (filters: { gestion?: string } = {}) =>
    callBackend<MonthlyResultsData>('reportes.mensuales', filters),

  reportesExport: (payload: { gestion?: string; tipo?: string; formato?: string } = {}) =>
    callBackend<Record<string, unknown>>('reportes.export', payload),

  // 10% a Iglesia
  iglesiaSummary: (filters: { gestionId?: string; gestion?: string } = {}) => {
    const gid = (filters.gestionId || filters.gestion || '').trim();
    if (gid && isAllGestiones(gid)) {
      return Promise.resolve({
        ok: false,
        error: 'La acción iglesia.summary requiere una gestión individual, no "Todas las gestiones".',
        code: 'INVALID_GESTION_ID',
        version: null,
      } as BackendResponse<ChurchSummaryData>);
    }
    const payload = gid ? { gestionId: gid, gestion: gid } : {};
    return callBackend<ChurchSummaryData>('iglesia.summary', payload);
  },

  iglesiaObligations: (filters: { gestionId?: string; gestion?: string } = {}) => {
    const gid = (filters.gestionId || filters.gestion || '').trim();
    const payload = gid && !isAllGestiones(gid)
      ? { gestionId: gid, gestion: gid }
      : {};
    return callBackend<
      ChurchObligationItem[] | { obligations?: ChurchObligationItem[]; obligaciones?: ChurchObligationItem[]; items?: ChurchObligationItem[] }
    >('iglesia.obligations', payload);
  },

  iglesiaList: (filters: { gestionId?: string; gestion?: string; soloActivos?: boolean } = {}) => {
    const gid = (filters.gestionId || filters.gestion || '').trim();
    const payload: Record<string, unknown> = {};
    if (gid && !isAllGestiones(gid)) {
      payload.gestionId = gid;
      payload.gestion = gid;
    }
    if (filters.soloActivos !== undefined) {
      payload.soloActivos = filters.soloActivos;
    }
    return callBackend<
      ChurchRecordItem[] | { registros?: ChurchRecordItem[]; items?: ChurchRecordItem[]; iglesia?: ChurchRecordItem[] }
    >('iglesia.list', payload);
  },

  iglesiaPay: (payload: Record<string, unknown>) =>
    callBackend<Record<string, unknown>>('iglesia.pay', payload),

  // Conciliación bancaria
  conciliacionList: (filters: { cuentaId?: string; gestionId?: string } = {}) =>
    callBackend<ConciliacionItem[] | { conciliaciones?: ConciliacionItem[]; items?: ConciliacionItem[] }>(
      'conciliacion.list',
      filters
    ),

  conciliacionGet: (payload: { id: string }) =>
    callBackend<Record<string, unknown>>('conciliacion.get', payload),

  conciliacionCreate: (payload: {
    cuentaId: string;
    gestionId: string;
    desde: string;
    hasta: string;
    saldoReal: number;
    observacion?: string;
  }) => callBackend<Record<string, unknown>>('conciliacion.create', payload),

  conciliacionUpdate: (payload: {
    id: string;
    desde?: string;
    hasta?: string;
    saldoReal?: number;
    observacion?: string;
  }) => callBackend<Record<string, unknown>>('conciliacion.update', payload),

  conciliacionVerify: (payload: { id: string; verificado: boolean; observacion?: string }) =>
    callBackend<Record<string, unknown>>('conciliacion.verify', payload),

  conciliacionClose: (payload: { id: string }) =>
    callBackend<Record<string, unknown>>('conciliacion.close', payload),

  conciliacionDelete: (payload: { id: string; confirmar: true }) =>
    callBackend<{ id?: string; eliminada?: boolean; [key: string]: unknown }>(
      'conciliacion.delete',
      payload
    ),

  conciliacionReopen: (payload: { id: string; confirmar: true }) =>
    callBackend<Record<string, unknown>>('conciliacion.reopen', payload),

  // Copias de seguridad y restauración
  backupExport: (options?: { onRetry?: (attempt: number, maxRetries: number) => void }) =>
    callBackend<BackupExportPayload>('backup.export', {}, { maxRetries: 2, onRetry: options?.onRetry }),

  backupCreate: () => callBackend<BackupDriveItem>('backup.create'),

  backupList: (options?: { onRetry?: (attempt: number, maxRetries: number) => void }) =>
    callBackend<
      | BackupDriveItem[]
      | { copias?: BackupDriveItem[]; backups?: BackupDriveItem[]; items?: BackupDriveItem[] }
    >('backup.list', {}, { maxRetries: 1, onRetry: options?.onRetry }),

  backupValidate: (payload: { archivo: BackupExportPayload }) =>
    callBackend<BackupValidateResult>('backup.validate', payload),

  backupRestore: (payload: {
    archivo: BackupExportPayload;
    confirmacion: 'RESTAURAR';
    revisionActual: string | number;
  }) => callBackend<BackupRestoreResult>('backup.restore', payload),

  // Plantillas, movimientos recurrentes y pendientes
  recurrentesList: (filters: { soloPendientes?: boolean; gestion?: string } = {}) =>
    callBackend<
      | PendingRecurrentItem[]
      | {
          plantillas?: PlantillaItem[];
          recurrentes?: RecurrenteScheduleItem[];
          pendientes?: PendingRecurrentItem[];
          items?: PendingRecurrentItem[];
        }
    >('recurrentes.list', filters),

  plantillasSave: (payload: {
    id?: string;
    nombre: string;
    datos: Record<string, unknown>;
    favorito?: boolean;
    orden?: number;
  }) => callBackend<Record<string, unknown>>('plantillas.save', payload),

  plantillasDelete: (payload: { id: string }) =>
    callBackend<Record<string, unknown>>('plantillas.delete', payload),

  recurrentesCreate: (payload: {
    nombre: string;
    frecuencia: string;
    intervalo: number;
    fechaInicio: string;
    fechaFin?: string;
    moneda?: string;
    importe?: number;
    datos: Record<string, unknown>;
  }) => callBackend<Record<string, unknown>>('recurrentes.create', payload),

  recurrentesUpdate: (payload: {
    id: string;
    nombre?: string;
    frecuencia?: string;
    intervalo?: number;
    fechaInicio?: string;
    fechaFin?: string;
    moneda?: string;
    importe?: number;
    datos?: Record<string, unknown>;
  }) => callBackend<Record<string, unknown>>('recurrentes.update', payload),

  recurrentesGenerate: (payload: Record<string, unknown> = {}) =>
    callBackend<{ generados?: number; pendientes?: unknown[]; [key: string]: unknown }>(
      'recurrentes.generate',
      payload
    ),

  recurrentesStatus: (payload: { id: string; estado: 'ACTIVO' | 'PAUSADO' | 'ELIMINADO' }) =>
    callBackend<Record<string, unknown>>('recurrentes.status', payload),

  pendientesUpdate: (payload: { id: string; cambios: Record<string, unknown> }) =>
    callBackend<Record<string, unknown>>('pendientes.update', payload),

  pendientesConfirm: (payload: { id: string; cambios?: Record<string, unknown> }) =>
    callBackend<Record<string, unknown>>('pendientes.confirm', payload),

  pendientesConfirmAll: (payload: { ids: string[] } | Record<string, unknown> = {}) =>
    callBackend<ConfirmAllResponseData>('pendientes.confirmAll', payload),

  pendientesSkip: (payload: { id: string }) =>
    callBackend<Record<string, unknown>>('pendientes.skip', payload),

  // Sincronización Local-First (manifiesto, snapshot paginado y cambios incrementales)
  syncManifest: () => callBackend<SyncManifestData>('sync.manifest'),

  syncSnapshot: (payload: {
    entidad: SyncEntityName;
    revision: string | number;
    offset: number;
    limit: number;
  }) => callBackend<SyncSnapshotData>('sync.snapshot', payload),

  syncChanges: (payload: {
    entidad: SyncEntityName;
    revision: string | number;
    conocidas: Array<{ id: string; version: string }>;
    offset: number;
    limit: number;
  }) => callBackend<SyncChangesData>('sync.changes', payload),
};

export async function fetchAllBackendJournalRows(filters: {
  gestion?: string;
  desde?: string;
  hasta?: string;
  cuenta?: string;
  limit?: number;
} = {}): Promise<{ ok: boolean; rows: JournalRow[]; error?: string }> {
  const limit = filters.limit ?? 500;
  const collected: JournalRow[] = [];
  let page = 1;
  let cursor: string | undefined;

  for (let safety = 0; safety < 100; safety++) {
    const res = await backendService.contabilidadList({
      gestion: filters.gestion,
      desde: filters.desde,
      hasta: filters.hasta,
      cuenta: filters.cuenta,
      limit,
      page,
      ...(cursor ? { cursor } : {}),
    });

    if (!res.ok) {
      return { ok: false, rows: collected, error: res.error };
    }

    const raw = res.data;
    const chunk: JournalRow[] = Array.isArray(raw)
      ? raw
      : Array.isArray(raw?.filas)
        ? raw.filas
        : Array.isArray(raw?.movimientos)
          ? raw.movimientos
          : Array.isArray(raw?.items)
            ? raw.items
            : Array.isArray(raw?.rows)
              ? raw.rows
              : [];

    collected.push(...chunk);

    if (Array.isArray(raw)) break;
    const nextCursor = typeof raw?.nextCursor === 'string' && raw.nextCursor ? raw.nextCursor : undefined;
    const nextPage = typeof raw?.nextPage === 'number' && raw.nextPage > page ? raw.nextPage : undefined;
    const hasMore = Boolean(raw?.hasMore || raw?.hasNext || nextCursor || nextPage);
    if (!hasMore || chunk.length === 0) break;

    if (nextCursor) {
      cursor = nextCursor;
    } else if (nextPage) {
      page = nextPage;
    } else {
      page += 1;
    }
  }

  return { ok: true, rows: collected };
}
