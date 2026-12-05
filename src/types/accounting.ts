export type CurrencyCode = 'Bs' | 'USD';

export type NavRoute =
  | 'inicio'
  | 'diario'
  | 'resultados'
  | 'balance'
  | 'mas'
  | 'mayor'
  | 'cuentas'
  | 'iglesia'
  | 'conciliacion'
  | 'recurrentes'
  | 'reportes'
  | 'ajustes';

export type MovementDraftType = 'ingreso' | 'gasto' | 'traspaso' | 'asiento';

export interface BackendSuccessResponse<T = unknown> {
  ok: true;
  data: T;
  version?: string | null;
  token?: string;
}

export interface BackendErrorResponse {
  ok: false;
  error: string;
  code?: string;
  version?: string | null;
}

export type BackendResponse<T = unknown> = BackendSuccessResponse<T> | BackendErrorResponse;

export interface GestionItem {
  id: string;
  nombre: string;
  activa?: boolean;
  cerrada?: boolean;
  fechaInicio?: string;
  fechaFin?: string;
  [key: string]: unknown;
}

export interface ExchangeRateInfo {
  valor: number | null;
  fecha?: string;
  fuente?: string;
  [key: string]: unknown;
}

export type AccountMainType = 'ACTIVO' | 'PASIVO' | 'PATRIMONIO' | 'INGRESO' | 'GASTO';

export type AsientoTipo = 'INGRESO' | 'GASTO' | 'TRASPASO' | 'MANUAL';

export interface AccountItem {
  id: string;
  codigo: string;
  nombre: string;
  nombreEs?: string;
  nombreDe?: string;
  tipo?: AccountMainType | string;
  grupo?: string;
  subgrupo?: string;
  moneda?: CurrencyCode | string;
  nivel?: number;
  padre?: string;
  padreId?: string;
  esGrupo?: boolean;
  actualizarTc?: boolean;
  sujetoIglesia?: boolean;
  esDisponibilidad?: boolean;
  permiteMovimientos?: boolean;
  favorito?: boolean;
  orden?: number;
  imputable?: boolean;
  activa?: boolean;
  version?: string;
  [key: string]: unknown;
}

export interface AccountBackendFields {
  Codigo: string;
  Nombre_ES: string;
  Nombre_DE: string;
  Tipo: AccountMainType;
  ID_Cuenta_Padre: string;
  Es_Grupo: boolean;
  Moneda_Original: CurrencyCode;
  Actualizar_TC: boolean;
  Sujeto_Iglesia: boolean;
  Es_Disponibilidad: boolean;
  Permite_Movimientos: boolean;
  Favorito: boolean;
  Orden: number;
  Activo: boolean;
}

export interface AsientoLinePayload {
  ID_Cuenta: string;
  Moneda_Original: CurrencyCode;
  Debe_Original: number;
  Haber_Original: number;
  Glosa_1: string;
  Glosa_2: string;
}

export interface AsientoCreatePayload {
  fecha: string;
  tc: number;
  tipo: AsientoTipo;
  requestId: string;
  lineas: AsientoLinePayload[];
}

export interface AsientoUpdatePayload extends AsientoCreatePayload {
  id: string;
  version: string | number;
}

export interface AsientoPreviewLine {
  ID_Cuenta?: string;
  codigo?: string;
  nombre?: string;
  cuenta?: string;
  Moneda_Original?: CurrencyCode | string;
  Debe_Original?: number;
  Haber_Original?: number;
  debeBs?: number;
  haberBs?: number;
  debeUsd?: number;
  haberUsd?: number;
  Glosa_1?: string;
  Glosa_2?: string;
}

export interface AsientoPreviewResult {
  valido?: boolean;
  equilibrado?: boolean;
  totalDebeBs?: number;
  totalHaberBs?: number;
  totalDebeUsd?: number;
  totalHaberUsd?: number;
  diferenciaBs?: number;
  advertencias: string[];
  lineas: AsientoPreviewLine[];
  iglesia?: Record<string, unknown> | null;
  raw?: Record<string, unknown>;
}

export interface AsientoDetailRecord {
  id: string;
  version: string | number;
  fecha: string;
  tc: number | null;
  tipo: AsientoTipo | string;
  gestion?: string;
  estado?: string;
  glosa1?: string;
  glosa2?: string;
  editable?: boolean;
  eliminable?: boolean;
  duplicable?: boolean;
  conciliado?: boolean;
  gestionCerrada?: boolean;
  automatico?: boolean;
  motivoBloqueo?: string;
  lineas: Array<{
    id?: string;
    fecha?: string;
    ID_Cuenta: string;
    codigo?: string;
    nombre?: string;
    Moneda_Original: CurrencyCode;
    Debe_Original: number;
    Haber_Original: number;
    debeBs: number;
    haberBs: number;
    debeUsd: number;
    haberUsd: number;
    Glosa_1: string;
    Glosa_2: string;
  }>;
}

export interface JournalRow {
  id?: string;
  asientoId?: string;
  fecha?: string;
  detalle?: string;
  glosa1?: string;
  glosa2?: string;
  cuenta?: string;
  cuentaCodigo?: string;
  cuentaNombre?: string;
  debeBs?: number | null;
  haberBs?: number | null;
  debeUsd?: number | null;
  haberUsd?: number | null;
  tc?: number | null;
  debeHoyBs?: number | null;
  haberHoyBs?: number | null;
  origen?: string;
  [key: string]: unknown;
}

export interface HistoricalMovementRecord {
  id: string;
  asientoId: string;
  asientoVersion: string | number;
  origen: 'IMPORTACION';
  fecha: string;
  cuentaId: string;
  cuentaNombre: string;
  monedaOriginal: CurrencyCode;
  debeOriginal: number;
  haberOriginal: number;
  tc: number | null;
  glosa1: string;
  glosa2: string;
  debeBs: number;
  haberBs: number;
  debeUsd: number;
  haberUsd: number;
  debeHoyBs: number | null;
  haberHoyBs: number | null;
  gestion?: string;
  gestionFechaInicio?: string;
  gestionFechaFin?: string;
  gestionCerrada?: boolean;
  conciliado?: boolean;
  vinculadoIglesia?: boolean;
}

export interface HistoricoPreviewSnapshot {
  fecha?: string;
  cuenta?: string;
  cuentaId?: string;
  glosa1?: string;
  glosa2?: string;
  monedaOriginal?: CurrencyCode | string;
  debeOriginal?: number | null;
  haberOriginal?: number | null;
  debeBs?: number | null;
  haberBs?: number | null;
  debeUsd?: number | null;
  haberUsd?: number | null;
  tc?: number | null;
}

export interface HistoricoPreviewResult {
  anterior: HistoricoPreviewSnapshot | null;
  nuevo: HistoricoPreviewSnapshot | null;
  diferenciaAntesBs: number;
  diferenciaDespuesBs: number;
  variacionBs: number;
  requiereConfirmacion: boolean;
  advertencias: string[];
}

export interface HierarchyNode {
  codigo?: string;
  nombre: string;
  nombreEs?: string;
  nombreDe?: string;
  moneda?: CurrencyCode | string;
  montoBs?: number | null;
  montoUsd?: number | null;
  esTotal?: boolean;
  esCuentaImputable?: boolean;
  gestion?: string;
  hijos?: HierarchyNode[];
  [key: string]: unknown;
}

export interface IncomeStatementData {
  ingresos?: HierarchyNode[];
  gastos?: HierarchyNode[];
  totalIngresosBs?: number | null;
  totalIngresosUsd?: number | null;
  totalGastosBs?: number | null;
  totalGastosUsd?: number | null;
  resultadoBs?: number | null;
  resultadoUsd?: number | null;
  [key: string]: unknown;
}

export interface BalanceSheetData {
  activosCorrientes?: HierarchyNode[];
  activosNoCorrientes?: HierarchyNode[];
  pasivosCorrientes?: HierarchyNode[];
  pasivosNoCorrientes?: HierarchyNode[];
  patrimonio?: HierarchyNode[];
  resultadosPorGestion?: Array<{
    gestion: string;
    montoBs?: number | null;
    montoUsd?: number | null;
  }>;
  totalActivosBs?: number | null;
  totalActivosUsd?: number | null;
  totalPasivosBs?: number | null;
  totalPasivosUsd?: number | null;
  totalPatrimonioBs?: number | null;
  totalPatrimonioUsd?: number | null;
  totalPasivosPatrimonioBs?: number | null;
  totalPasivosPatrimonioUsd?: number | null;
  diferenciaCuadreBs?: number | null;
  diferenciaCuadreUsd?: number | null;
  tcUtilizado?: number | null;
  [key: string]: unknown;
}

export interface LedgerRow {
  id?: string;
  asientoId?: string;
  fecha?: string;
  glosa1?: string;
  glosa2?: string;
  debeUsd?: number | null;
  haberUsd?: number | null;
  tc?: number | null;
  debeBs?: number | null;
  haberBs?: number | null;
  saldoUsd?: number | null;
  saldoBs?: number | null;
  saldoHoyBs?: number | null;
  origen?: string;
  [key: string]: unknown;
}

export interface LedgerData {
  cuenta?: AccountItem | string;
  saldoInicialBs?: number | null;
  saldoInicialUsd?: number | null;
  saldoFinalBs?: number | null;
  saldoFinalUsd?: number | null;
  saldoHistoricoBs?: number | null;
  diferenciaCambioBs?: number | null;
  movimientos?: LedgerRow[];
  [key: string]: unknown;
}

export interface PendingRecurrentItem {
  id?: string;
  nombre?: string;
  descripcion?: string;
  fecha?: string;
  frecuencia?: string;
  monto?: number | null;
  moneda?: CurrencyCode | string;
  estado?: string;
  pendiente?: boolean;
  [key: string]: unknown;
}

export interface PeriodSummaryData {
  ingresosBs?: number | null;
  ingresosUsd?: number | null;
  gastosBs?: number | null;
  gastosUsd?: number | null;
  resultadoBs?: number | null;
  resultadoUsd?: number | null;
  patrimonioNetoBs?: number | null;
  patrimonioNetoUsd?: number | null;
  [key: string]: unknown;
}

export const SYNC_ENTITIES = [
  'gestiones',
  'cuentas',
  'asientos',
  'movimientos',
  'tiposCambio',
  'iglesia',
  'recurrentes',
  'pendientes',
  'plantillas',
  'conciliaciones',
  'conciliacionDetalle',
] as const;

export type SyncEntityName = (typeof SYNC_ENTITIES)[number];

export interface SyncEntityManifestEntry {
  revision: string | number;
  total: number;
}

export interface SyncManifestData {
  version?: string;
  fechaServidor?: string;
  revision: string | number;
  entidades: Partial<Record<SyncEntityName, SyncEntityManifestEntry>>;
  configuracion?: {
    revision: string | number;
    datos: Record<string, unknown>;
  };
  [key: string]: unknown;
}

export interface SyncRawRecord {
  id: string;
  version: string;
  datos: Record<string, unknown>;
}

export interface SyncSnapshotData {
  reiniciar: boolean;
  entidad: SyncEntityName;
  revision: string | number;
  total: number;
  registros: SyncRawRecord[];
  offset: number;
  hayMas: boolean;
  nextOffset: number | null;
}

export interface SyncChangeUpsert {
  tipo: 'UPSERT';
  id: string;
  version: string;
  datos: Record<string, unknown>;
}

export interface SyncChangeDelete {
  tipo: 'DELETE';
  id: string;
}

export type SyncChangeItem = SyncChangeUpsert | SyncChangeDelete;

export interface SyncChangesData {
  reiniciar: boolean;
  entidad: SyncEntityName;
  revision: string | number;
  totalServidor: number;
  totalCambios: number;
  totalModificados: number;
  totalEliminados: number;
  cambios: SyncChangeItem[];
  hayMas: boolean;
  nextOffset: number | null;
}

export interface ChurchSummaryData {
  gestion?: string;
  anio?: number | null;
  esHistorica?: boolean;
  ingresosSujetosBs?: number | null;
  ingresosSujetosUsd?: number | null;
  descuentosBaseBs?: number | null;
  descuentosBaseUsd?: number | null;
  baseCalculoBs?: number | null;
  baseCalculoUsd?: number | null;
  deboEntregarBs?: number | null;
  deboEntregarUsd?: number | null;
  diezmoCalculadoBs?: number | null;
  diezmoCalculadoUsd?: number | null;
  entregadoBs?: number | null;
  entregadoUsd?: number | null;
  aportadoBs?: number | null;
  aportadoUsd?: number | null;
  transferidoPasivoBs?: number | null;
  transferidoPasivoUsd?: number | null;
  quedaPorEntregarBs?: number | null;
  quedaPorEntregarUsd?: number | null;
  pendienteBs?: number | null;
  pendienteUsd?: number | null;
  calculadoHistoricoBs?: number | null;
  calculadoHistoricoUsd?: number | null;
  reconocidoHistoricoBs?: number | null;
  reconocidoHistoricoUsd?: number | null;
  diferenciaRedondeoBs?: number | null;
  diferenciaRedondeoUsd?: number | null;
  pagadoEfectivoBs?: number | null;
  pagadoEfectivoUsd?: number | null;
  pagosAnterioresBs?: number | null;
  pagosAnterioresUsd?: number | null;
  saldoHistoricoBs?: number | null;
  saldoHistoricoUsd?: number | null;
  pendienteTotalBs?: number | null;
  pendienteTotalUsd?: number | null;
  detalle?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface ChurchRecordItem {
  id: string;
  gestion?: string;
  fecha?: string;
  tipo?: string;
  categoria?:
    | 'ingreso_sujeto'
    | 'descuento_base'
    | 'aporte'
    | 'transferencia_pasivo'
    | 'pago_anterior'
    | 'reconocimiento_historico'
    | 'otro';
  concepto?: string;
  glosa?: string;
  montoBs?: number | null;
  montoUsd?: number | null;
  baseBs?: number | null;
  baseUsd?: number | null;
  estado?: string;
  gestionOrigen?: string;
  obligacionId?: string;
  esPagoAnterior?: boolean;
  esTransferenciaPasivo?: boolean;
  [key: string]: unknown;
}

export interface ChurchObligationItem {
  id: string;
  gestionId?: string;
  anio?: number | null;
  nombre?: string;
  gestion?: string | null;
  concepto?: string;
  periodo?: string;
  fecha?: string;
  esHistorica?: boolean;
  calculadoBs?: number | null;
  calculadoUsd?: number | null;
  reconocidoBs?: number | null;
  reconocidoUsd?: number | null;
  diferenciaRedondeoBs?: number | null;
  diferenciaRedondeoUsd?: number | null;
  montoBs?: number | null;
  montoUsd?: number | null;
  pagadoBs?: number | null;
  pagadoUsd?: number | null;
  pendienteBs?: number | null;
  pendienteUsd?: number | null;
  estado?: string;
  [key: string]: unknown;
}

export interface TrialBalanceRow {
  cuentaId?: string;
  codigo: string;
  nombre: string;
  tipo?: string;
  moneda?: string;
  debeBs: number;
  haberBs: number;
  saldoDeudorBs: number;
  saldoAcreedorBs: number;
  debeUsd: number;
  haberUsd: number;
  saldoDeudorUsd: number;
  saldoAcreedorUsd: number;
}

export interface TrialBalanceData {
  filas: TrialBalanceRow[];
  totalDebeBs: number;
  totalHaberBs: number;
  totalSaldoDeudorBs: number;
  totalSaldoAcreedorBs: number;
  totalDebeUsd: number;
  totalHaberUsd: number;
  totalSaldoDeudorUsd: number;
  totalSaldoAcreedorUsd: number;
  [key: string]: unknown;
}

export interface MonthlyResultRow {
  mes: string;
  ingresosBs: number;
  gastosBs: number;
  resultadoBs: number;
  ingresosUsd: number;
  gastosUsd: number;
  resultadoUsd: number;
}

export interface MonthlyResultsData {
  meses: MonthlyResultRow[];
  totalIngresosBs: number;
  totalGastosBs: number;
  totalResultadoBs: number;
  totalIngresosUsd: number;
  totalGastosUsd: number;
  totalResultadoUsd: number;
  [key: string]: unknown;
}

export interface PlantillaItem {
  id: string;
  nombre: string;
  descripcion?: string;
  tipo?: string;
  moneda?: CurrencyCode | string;
  monto?: number | null;
  lineas?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface RecurrentesBundleData {
  plantillas: PlantillaItem[];
  recurrentes: PendingRecurrentItem[];
  pendientes: PendingRecurrentItem[];
}

export interface ConciliacionItem {
  id: string;
  gestion?: string;
  cuentaCodigo?: string;
  cuentaNombre?: string;
  fecha?: string;
  fechaCorte?: string;
  moneda?: CurrencyCode | string;
  saldoLibros?: number | null;
  saldoBanco?: number | null;
  diferencia?: number | null;
  estado?: string;
  [key: string]: unknown;
}

export interface ConciliacionDetalleItem {
  id: string;
  conciliacionId: string;
  fecha?: string;
  glosa?: string;
  monto?: number | null;
  debe?: number | null;
  haber?: number | null;
  moneda?: CurrencyCode | string;
  verificado?: boolean;
  estado?: string;
  [key: string]: unknown;
}

export interface BootstrapData {
  gestionActual?: GestionItem | string | null;
  gestiones?: GestionItem[];
  tc?: ExchangeRateInfo | number | null;
  resumen?: PeriodSummaryData | null;
  recurrentesPendientes?: PendingRecurrentItem[];
  config?: Record<string, unknown> | null;
  [key: string]: unknown;
}
