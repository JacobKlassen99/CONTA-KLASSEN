import type {
  AccountItem,
  BackendResponse,
  BalanceSheetData,
  BootstrapData,
  ChurchObligationItem,
  ChurchRecordItem,
  ChurchSummaryData,
  ConciliacionItem,
  ExchangeRateInfo,
  GestionItem,
  IncomeStatementData,
  JournalRow,
  LedgerData,
  MonthlyResultsData,
  PendingRecurrentItem,
  PlantillaItem,
  SyncChangesData,
  SyncEntityName,
  SyncManifestData,
  SyncSnapshotData,
  TrialBalanceData,
} from '../types/accounting';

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
  | 'cuentas.list'
  | 'cuentas.get'
  | 'cuentas.create'
  | 'cuentas.update'
  | 'cuentas.delete'
  | 'cuentas.favorite'
  | 'cuentas.reorder'
  | 'tc.get'
  | 'tc.history'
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
  | 'iglesia.summary'
  | 'iglesia.obligations'
  | 'iglesia.list'
  | 'iglesia.pay'
  | 'conciliacion.list'
  | 'conciliacion.get'
  | 'conciliacion.create'
  | 'conciliacion.verify'
  | 'conciliacion.close'
  | 'plantillas.save'
  | 'plantillas.delete'
  | 'recurrentes.list'
  | 'recurrentes.create'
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

function normalizeClientResponse<T>(raw: Record<string, unknown>): BackendResponse<T> {
  if (raw.ok === true) {
    return {
      ok: true,
      data: raw.data as T,
      version: typeof raw.version === 'string' ? raw.version : null,
      ...(typeof raw.token === 'string' ? { token: raw.token } : {}),
    };
  }

  let message = 'Error al comunicarse con el backend.';
  let code = typeof raw.code === 'string' ? raw.code : undefined;

  if (typeof raw.error === 'string' && raw.error.trim()) {
    message = raw.error.trim();
  } else if (raw.error && typeof raw.error === 'object') {
    const errObj = raw.error as Record<string, unknown>;
    if (typeof errObj.message === 'string' && errObj.message.trim()) {
      message = errObj.message.trim();
    }
    if (typeof errObj.code === 'string' && errObj.code.trim()) {
      code = errObj.code.trim();
    }
  }

  return {
    ok: false,
    error: message,
    code,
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

export async function callBackend<T = unknown>(
  action: BackendAction,
  payload: Record<string, unknown> = {},
  options?: { signal?: AbortSignal; tokenOverride?: string | null }
): Promise<BackendResponse<T>> {
  const tokenToUse = options?.tokenOverride !== undefined ? options.tokenOverride : memoryToken;

  try {
    const res = await fetch(BACKEND_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ContaKlassen',
      },
      credentials: 'same-origin',
      cache: 'no-store',
      signal: options?.signal,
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
        error: 'El servidor proxy devolvió una respuesta inesperada.',
        code: 'INVALID_PROXY_RESPONSE',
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
    if (err instanceof DOMException && err.name === 'AbortError') {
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
  }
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
  gestionesSelect: (gestion: string) => callBackend<Record<string, unknown>>('gestiones.select', { gestion }),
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
  tcGet: (payload: Record<string, unknown> = {}) => callBackend<ExchangeRateInfo | number>('tc.get', payload),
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

  // 10% a Iglesia
  iglesiaSummary: (filters: { gestion?: string } = {}) =>
    callBackend<ChurchSummaryData>('iglesia.summary', filters),

  iglesiaObligations: (filters: { gestion?: string } = {}) =>
    callBackend<
      ChurchObligationItem[] | { obligations?: ChurchObligationItem[]; obligaciones?: ChurchObligationItem[]; items?: ChurchObligationItem[] }
    >('iglesia.obligations', filters),

  iglesiaList: (filters: { gestion?: string; soloActivos?: boolean } = {}) =>
    callBackend<ChurchRecordItem[] | { registros?: ChurchRecordItem[]; items?: ChurchRecordItem[]; iglesia?: ChurchRecordItem[] }>(
      'iglesia.list',
      filters
    ),

  iglesiaPay: (payload: Record<string, unknown>) =>
    callBackend<Record<string, unknown>>('iglesia.pay', payload),

  // Conciliación bancaria
  conciliacionList: (filters: { gestion?: string; cuenta?: string } = {}) =>
    callBackend<ConciliacionItem[] | { conciliaciones?: ConciliacionItem[]; items?: ConciliacionItem[] }>(
      'conciliacion.list',
      filters
    ),

  conciliacionGet: (payload: { id: string; conciliacionId?: string; gestion?: string }) =>
    callBackend<Record<string, unknown>>('conciliacion.get', payload),

  conciliacionCreate: (payload: Record<string, unknown>) =>
    callBackend<Record<string, unknown>>('conciliacion.create', payload),

  conciliacionVerify: (payload: Record<string, unknown>) =>
    callBackend<Record<string, unknown>>('conciliacion.verify', payload),

  conciliacionClose: (payload: Record<string, unknown>) =>
    callBackend<Record<string, unknown>>('conciliacion.close', payload),

  // Plantillas, movimientos recurrentes y pendientes
  recurrentesList: (filters: { soloPendientes?: boolean; gestion?: string } = {}) =>
    callBackend<
      | PendingRecurrentItem[]
      | {
          plantillas?: PlantillaItem[];
          recurrentes?: PendingRecurrentItem[];
          pendientes?: PendingRecurrentItem[];
          items?: PendingRecurrentItem[];
        }
    >('recurrentes.list', filters),

  plantillasSave: (payload: Record<string, unknown>) =>
    callBackend<Record<string, unknown>>('plantillas.save', payload),

  plantillasDelete: (payload: Record<string, unknown>) =>
    callBackend<Record<string, unknown>>('plantillas.delete', payload),

  recurrentesCreate: (payload: Record<string, unknown>) =>
    callBackend<Record<string, unknown>>('recurrentes.create', payload),

  recurrentesGenerate: (payload: Record<string, unknown> = {}) =>
    callBackend<Record<string, unknown>>('recurrentes.generate', payload),

  recurrentesStatus: (payload: Record<string, unknown>) =>
    callBackend<Record<string, unknown>>('recurrentes.status', payload),

  pendientesUpdate: (payload: Record<string, unknown>) =>
    callBackend<Record<string, unknown>>('pendientes.update', payload),

  pendientesConfirm: (payload: Record<string, unknown>) =>
    callBackend<Record<string, unknown>>('pendientes.confirm', payload),

  pendientesConfirmAll: (payload: Record<string, unknown> = {}) =>
    callBackend<Record<string, unknown>>('pendientes.confirmAll', payload),

  pendientesSkip: (payload: Record<string, unknown>) =>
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
