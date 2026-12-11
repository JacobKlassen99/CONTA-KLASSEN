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
  details?: string;
  data?: Record<string, unknown>;
  version?: string | null;
}

export type BackendResponse<T = unknown> = BackendSuccessResponse<T> | BackendErrorResponse;

export interface GestionItem {
  id: string;
  nombre: string;
  anio?: number | null;
  estado?: string;
  activa?: boolean;
  cerrada?: boolean;
  fechaInicio?: string;
  fechaFin?: string;
  tcCierre?: number | null;
  resultadoAnualBs?: number | null;
  resultadoAnualUsd?: number | null;
  fechaCierre?: string;
  asientoCierreId?: string;
  [key: string]: unknown;
}

export interface GestionCloseImpediment {
  codigo?: string;
  mensaje: string;
  detalle?: string;
}

export interface GestionCloseExtraAmount {
  clave: string;
  etiqueta: string;
  valorBs: number | null;
  valorUsd: number | null;
}

export interface GestionClosePreviewData {
  gestionId: string;
  gestionNombre: string;
  anio?: number | null;
  puedeCerrar: boolean;
  contabilizarDiferencias?: boolean;
  tcSugerido: number | null;
  tcAplicado: number | null;
  tcVigenteActual?: number | null;
  totalIngresosBs?: number | null;
  totalIngresosUsd?: number | null;
  totalGastosBs?: number | null;
  totalGastosUsd?: number | null;
  gananciaCambioBs: number;
  gananciaCambioUsd?: number | null;
  perdidaCambioBs: number;
  perdidaCambioUsd?: number | null;
  resultadoCambioNetoBs?: number | null;
  resultadoCambioNetoUsd?: number | null;
  resultadoAntesCierreBs: number;
  resultadoAntesCierreUsd?: number | null;
  resultadoConCambioBs?: number | null;
  resultadoConCambioUsd?: number | null;
  deboIglesiaBs?: number | null;
  deboIglesiaUsd?: number | null;
  entregadoIglesiaBs?: number | null;
  entregadoIglesiaUsd?: number | null;
  pendienteIglesiaBs: number;
  pendienteIglesiaUsd?: number | null;
  ajusteIglesiaAnteriorBs?: number | null;
  ajusteIglesiaAnteriorUsd?: number | null;
  saldoFavorIglesiaBs?: number | null;
  saldoFavorIglesiaUsd?: number | null;
  resultadoAnualBs: number;
  resultadoAnualUsd?: number | null;
  cuentasRevaluadas?: number | null;
  extraImportes?: GestionCloseExtraAmount[];
  impedimentos: GestionCloseImpediment[];
  advertencias: string[];
  raw?: Record<string, unknown>;
}

export interface GestionCloseResultData {
  gestionCerradaId: string;
  siguienteGestion?: string;
  gestionSiguienteId?: string;
  gestionSiguienteNombre?: string;
  creoNuevaGestion?: boolean;
  contabilizarDiferencias?: boolean;
  tcCierre?: number | null;
  tcVigente?: number | null;
  resultadoAnualBs?: number | null;
  resultadoAnualUsd?: number | null;
  asientoCierreId?: string;
  mensaje?: string;
  raw?: Record<string, unknown>;
}

export interface GestionReopenResultData {
  gestionId: string;
  reabierta: boolean;
  impedimentos: GestionCloseImpediment[];
  mensaje?: string;
  raw?: Record<string, unknown>;
}

export interface GestionDeleteResultData {
  gestionId: string;
  eliminada: boolean;
  gestionActivaId?: string;
  mensaje?: string;
  raw?: Record<string, unknown>;
}

export type TcMode = 'MANUAL' | 'AUTOMATICO';

export interface ExchangeRateInfo {
  valor: number | null;
  fecha?: string;
  fuente?: string;
  modo?: TcMode;
  [key: string]: unknown;
}

export interface BcbQuoteInfo {
  tc: number | null;
  fecha?: string;
  fuente?: string;
  disponible: boolean;
  fechaConsulta?: string;
  mensaje?: string;
  [key: string]: unknown;
}

export interface TcSimulationAccountItem {
  cuentaId?: string;
  codigo?: string;
  nombre?: string;
  moneda?: string;
  saldoUsd?: number | null;
  saldoAnteriorBs?: number | null;
  saldoNuevoBs?: number | null;
  diferenciaBs?: number | null;
  tipoImpacto?: 'GANANCIA' | 'PERDIDA' | string;
}

export interface TcSimulationResult {
  tcActual: number | null;
  fechaActual?: string;
  tcNuevo: number | null;
  fechaNueva?: string;
  variacion: number;
  gananciaBs: number;
  perdidaBs: number;
  resultadoNetoBs: number;
  cuentasAfectadas: number;
  diferenciasPendientes?: boolean;
  requiereRegularizacion?: boolean;
  detalles?: TcSimulationAccountItem[];
  mensaje?: string;
  [key: string]: unknown;
}

export interface TcApplyResult {
  tc?: number | null;
  fecha?: string;
  modo?: TcMode;
  asientoId?: string;
  asientos?: string[];
  gananciaBs?: number | null;
  perdidaBs?: number | null;
  resultadoNetoBs?: number | null;
  cuentasAfectadas?: number | null;
  actualizado?: boolean;
  mensaje?: string;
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
  descontarBaseIglesia?: boolean;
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
  Descontar_Base_Iglesia?: boolean;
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
  regularizacionHistoricaBs?: number | null;
  regularizacionHistoricaUsd?: number | null;
  regularizacionHistoricaDebeBs?: number | null;
  regularizacionHistoricaHaberBs?: number | null;
  redondeoConsolidadoBs?: number | null;
  redondeoConsolidadoUsd?: number | null;
  resultadoUsdEquivalenteTc?: number | null;
  tcUtilizado?: number | null;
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
  diferenciaContableRealBs?: number | null;
  diferenciaContableRealUsd?: number | null;
  redondeoPresentacionBs?: number | null;
  redondeoPresentacionUsd?: number | null;
  redondeoActivosBs?: number | null;
  redondeoPasivosBs?: number | null;
  redondeoPatrimonioBs?: number | null;
  redondeoResultadosBs?: number | null;
  regularizacionHistoricaBs?: number | null;
  regularizacionHistoricaUsd?: number | null;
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
  isUsdAccount?: boolean;
  isUsdActualizaTc?: boolean;
  saldoHistoricoSinAjustesBs?: number | null;
  diferenciaCambioContabilizadaBs?: number | null;
  diferenciaValoracionPendienteBs?: number | null;
  saldoContableBs?: number | null;
  saldoActualizadoBs?: number | null;
  tcUtilizado?: number | null;
  movimientos?: LedgerRow[];
  [key: string]: unknown;
}

export type RecurrentFrequency = 'SEMANAL' | 'MENSUAL' | 'TRIMESTRAL' | 'SEMESTRAL' | 'ANUAL';

export type RecurrentScheduleStatus = 'ACTIVO' | 'PAUSADO' | 'FINALIZADO' | 'ELIMINADO';

export type PendienteStatus = 'PENDIENTE' | 'CONFIRMANDO' | 'CONFIRMADO' | 'OMITIDO';

export interface RecurrentDatosPayload {
  tipo: AsientoTipo;
  fecha?: string;
  tc?: number | null;
  lineas: AsientoLinePayload[];
}

export interface RecurrenteScheduleItem {
  id: string;
  nombre: string;
  tipo?: AsientoTipo | string;
  frecuencia?: RecurrentFrequency | string;
  intervalo?: number;
  diaProgramado?: number | null;
  fechaInicio?: string;
  fechaFin?: string;
  proximaFecha?: string;
  ultimaGeneracion?: string;
  moneda?: CurrencyCode | string;
  monto?: number | null;
  importe?: number | null;
  glosa1?: string;
  glosa2?: string;
  datos?: RecurrentDatosPayload | null;
  estado?: RecurrentScheduleStatus | string;
  fechaCreacion?: string;
  gestion?: string;
  [key: string]: unknown;
}

export interface PendingRecurrentItem {
  id?: string;
  recurrenteId?: string;
  gestion?: string;
  nombre?: string;
  descripcion?: string;
  tipo?: AsientoTipo | string;
  fecha?: string;
  fechaProgramada?: string;
  fechaContable?: string;
  frecuencia?: RecurrentFrequency | string;
  monto?: number | null;
  moneda?: CurrencyCode | string;
  glosa1?: string;
  glosa2?: string;
  datos?: RecurrentDatosPayload | null;
  estado?: PendienteStatus | string;
  asientoId?: string;
  claveIdempotencia?: string;
  fechaCreacion?: string;
  fechaConfirmacion?: string;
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
  ajusteGestionesAnterioresBs?: number | null;
  ajusteGestionesAnterioresUsd?: number | null;
  saldoFavorBs?: number | null;
  saldoFavorUsd?: number | null;
  saldoFirmadoBs?: number | null;
  saldoFirmadoUsd?: number | null;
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
  verifiedAt?: string | null;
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
    | 'ajuste_anterior'
    | 'reconocimiento_historico'
    | 'otro';
  concepto?: string;
  glosa?: string;
  montoBs?: number | null;
  montoUsd?: number | null;
  baseBs?: number | null;
  baseUsd?: number | null;
  estado?: string;
  gestionRegistro?: string;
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
  nombreEs?: string;
  nombreDe?: string;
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
  regularizacionHistoricaBs?: number | null;
  regularizacionHistoricaUsd?: number | null;
  [key: string]: unknown;
}

export interface PlantillaItem {
  id: string;
  nombre: string;
  descripcion?: string;
  tipo?: AsientoTipo | string;
  moneda?: CurrencyCode | string;
  monto?: number | null;
  glosa1?: string;
  glosa2?: string;
  favorito?: boolean;
  orden?: number;
  activo?: boolean;
  fechaCreacion?: string;
  datos?: RecurrentDatosPayload | null;
  lineas?: AsientoLinePayload[];
  [key: string]: unknown;
}

export interface RecurrentesBundleData {
  plantillas: PlantillaItem[];
  recurrentes: RecurrenteScheduleItem[];
  pendientes: PendingRecurrentItem[];
}

export interface ConfirmAllItemResult {
  id: string;
  ok: boolean;
  asientoId?: string;
  error?: string;
  estado?: string;
}

export interface ConfirmAllResponseData {
  resultados?: ConfirmAllItemResult[];
  confirmados?: number;
  errores?: Array<{ id?: string; error?: string; mensaje?: string } | string>;
  restantes?: number;
  [key: string]: unknown;
}

export interface ConciliacionItem {
  id: string;
  gestion?: string;
  cuentaId?: string;
  cuentaCodigo?: string;
  cuentaNombre?: string;
  fecha?: string;
  fechaCreacion?: string;
  fechaDesde?: string;
  fechaHasta?: string;
  fechaCorte?: string;
  fechaCierre?: string;
  moneda?: CurrencyCode | string;
  saldoInicial?: number | null;
  saldoLibros?: number | null;
  saldoBanco?: number | null;
  diferencia?: number | null;
  observacion?: string;
  estado?: string;
  cerrada?: boolean;
  version?: string | number;
  movimientosTotal?: number | null;
  movimientosVerificados?: number | null;
  [key: string]: unknown;
}

export interface ConciliacionDetalleItem {
  id: string;
  detalleId?: string;
  rawId?: string;
  conciliacionId: string;
  movimientoId?: string;
  asientoId?: string;
  origen?: string;
  fecha?: string;
  fechaVerificacion?: string;
  observacion?: string;
  movimiento?: Record<string, unknown>;
  glosa?: string;
  glosa1?: string;
  glosa2?: string;
  monto?: number | null;
  debe?: number | null;
  haber?: number | null;
  saldoAcumulado?: number | null;
  moneda?: CurrencyCode | string;
  verificado?: boolean;
  requerido?: boolean;
  esAjusteTc?: boolean;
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

export type PrintableReportId =
  | 'diario'
  | 'mayor'
  | 'balance'
  | 'resultados'
  | 'comprobacion'
  | 'mensuales'
  | 'iglesia'
  | 'conciliacion';

export type PrintOrientation = 'portrait' | 'landscape';
export type PrintCurrencyMode = 'Bs' | 'USD' | 'both';
export type PrintTextSize = 'compact' | 'normal' | 'large';
export type PrintScopeMode = 'filtered' | 'all';
export type PrintHierarchyMode = 'expanded' | 'summarized';
export type PrintConciliacionMode = 'summary' | 'complete';

export interface PrintReportPreferences {
  orientation: PrintOrientation;
  currency: PrintCurrencyMode;
  textSize: PrintTextSize;
  showLogo: boolean;
  showEmissionDate: boolean;
  columns: string[];
  scopeMode: PrintScopeMode;
  hierarchyMode: PrintHierarchyMode;
  conciliacionMode: PrintConciliacionMode;
}

export interface BackupDataEnvelope {
  formato: string;
  version: number;
  fecha?: string;
  tablas: Record<string, unknown[]>;
  [key: string]: unknown;
}

export interface BackupExportPayload {
  datos: BackupDataEnvelope;
  sha256: string;
  [key: string]: unknown;
}

export interface BackupDriveItem {
  id: string;
  nombre: string;
  fecha: string;
  url: string;
  tipo?: string;
  [key: string]: unknown;
}

export interface BackupValidateResult {
  respaldo: {
    fecha?: string;
    gestiones?: number;
    cuentas?: number;
    asientos?: number;
    movimientos?: number;
    sha256?: string;
    [key: string]: unknown;
  };
  actual: {
    movimientos?: number;
    gestiones?: number;
    cuentas?: number;
    asientos?: number;
    [key: string]: unknown;
  };
  revisionActual: string | number;
  [key: string]: unknown;
}

export interface BackupRestoreResult {
  restaurado: boolean;
  resumen?: Record<string, unknown>;
  emergencia?: BackupDriveItem | null;
  idBaseAnterior?: string;
  idBaseNueva?: string;
  requiereSincronizacionCompleta?: boolean;
  [key: string]: unknown;
}

export interface GestionCreateResultData {
  gestionId: string;
  anio: number | null;
  nombre?: string;
  estado?: string;
  mensaje?: string;
  raw?: Record<string, unknown>;
}

export interface ChurchConsolidatedRow {
  gestionId: string;
  gestion?: string;
  anio: number | null;
  esHistorica: boolean;
  ingresosSujetosBs: number;
  descuentosBaseBs: number;
  baseCalculoBs: number;
  deboEntregarBs: number;
  reconocidoHistoricoBs: number;
  entregadoBs: number;
  ajusteGestionesAnterioresBs: number;
  transferidoPasivoBs: number;
  pendienteBs: number;
  saldoFavorBs?: number;
  tcAplicado?: number | null;
  tcFuente?: 'cierre' | 'vigente';
}
