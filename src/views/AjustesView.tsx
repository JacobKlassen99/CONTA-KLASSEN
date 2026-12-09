import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  CalendarRange,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Eye,
  EyeOff,
  Globe,
  HardDriveDownload,
  KeyRound,
  LogOut,
  RefreshCw,
  Server,
  SlidersHorizontal,
} from 'lucide-react';
import { BackupSection } from '../components/BackupSection';
import { GestionesSection } from '../components/GestionesSection';
import { PWAInstallButton } from '../components/PWAInstallButton';
import {
  SegmentedControl,
  SettingsIconTile,
  StickyTableContainer,
  type IconTileTone,
} from '../components/ui/AppleUI';
import { useI18n } from '../i18n/I18nContext';
import { readTcHistoryLocal, rewrapLocalVaultPin, useLocalDataVersion } from '../local/store';
import { confirmedMutations, fetchTcHistory, fetchTcStatus } from '../local/syncEngine';
import { backendService } from '../services/backend';
import type { ExchangeRateInfo, GestionItem, TcMode } from '../types/accounting';
import { formatBackendConfigEntries } from '../utils/configLabels';
import { formatDateDDMMYYYY, formatGestionLabel, formatRate } from '../utils/format';

interface AjustesViewProps {
  gestiones: GestionItem[];
  selectedGestion: string;
  onSelectGestion: (gestion: string) => void;
  onGestionLifecycleComplete: (
    nextGestionId?: string,
    options?: { isReopen?: boolean }
  ) => void | Promise<void>;
  tc: ExchangeRateInfo | null;
  tcMode: TcMode;
  onOpenTcModal: () => void;
  onLogout: () => void;
  appVersion?: string | null;
}

type SettingsSectionId =
  | 'idioma'
  | 'gestiones'
  | 'tc'
  | 'backup'
  | 'pin'
  | 'instalar'
  | 'avanzada'
  | 'sesion';

interface SettingsNavItem {
  id: SettingsSectionId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  tone: IconTileTone;
  preview?: string;
  destructive?: boolean;
}

const APP_BUILD_VERSION = '2.0';

export const AjustesView: React.FC<AjustesViewProps> = ({
  gestiones,
  selectedGestion,
  onSelectGestion,
  onGestionLifecycleComplete,
  tc,
  tcMode,
  onOpenTcModal,
  onLogout,
  appVersion,
}) => {
  const { t, lang, setLang } = useI18n();
  const localVersion = useLocalDataVersion();

  // Desktop always shows a selected pane; mobile starts on the grouped root list (null)
  const [desktopSection, setDesktopSection] = useState<SettingsSectionId>('idioma');
  const [mobileSection, setMobileSection] = useState<SettingsSectionId | null>(null);

  // PIN change state (with individual show/hide eye toggles on all 3 inputs)
  const [pinActual, setPinActual] = useState('');
  const [pinNuevo, setPinNuevo] = useState('');
  const [pinConfirmar, setPinConfirmar] = useState('');
  const [showPinActual, setShowPinActual] = useState(false);
  const [showPinNuevo, setShowPinNuevo] = useState(false);
  const [showPinConfirmar, setShowPinConfirmar] = useState(false);
  const [pinSubmitting, setPinSubmitting] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinSuccess, setPinSuccess] = useState<string | null>(null);

  // Advanced / Backend config state
  const [backendConfig, setBackendConfig] = useState<Record<string, unknown>>({});
  const [configLoaded, setConfigLoaded] = useState(false);
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const [healthStatus, setHealthStatus] = useState<{
    checking: boolean;
    ok: boolean | null;
    version: string | null;
    message: string | null;
  }>({ checking: false, ok: null, version: null, message: null });

  // TC modality & history state
  const [currentTcMode, setCurrentTcMode] = useState<TcMode>(tcMode);
  const [modeSaving, setModeSaving] = useState(false);
  const [modeFeedback, setModeFeedback] = useState<string | null>(null);
  const [modeError, setModeError] = useState<string | null>(null);
  const [showTcHistory, setShowTcHistory] = useState(false);
  const [tcHistory, setTcHistory] = useState<ExchangeRateInfo[]>([]);
  const [tcHistoryLoading, setTcHistoryLoading] = useState(false);

  useEffect(() => {
    setCurrentTcMode(tcMode);
  }, [tcMode]);

  useEffect(() => {
    let active = true;
    backendService.configGet().then((res) => {
      if (!active) return;
      setConfigLoaded(true);
      if (res.ok && res.data && typeof res.data === 'object') {
        setBackendConfig(res.data);
      }
    });
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      void fetchTcStatus().then((res) => {
        if (active && res.ok && res.data?.modo) {
          setCurrentTcMode(res.data.modo);
        }
      });
    }
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    readTcHistoryLocal()
      .then((rows) => {
        if (!active) return;
        const sorted = [...rows].sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
        setTcHistory(sorted);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [localVersion]);

  const handleToggleTcHistory = async () => {
    const nextOpen = !showTcHistory;
    setShowTcHistory(nextOpen);
    if (nextOpen && typeof navigator !== 'undefined' && navigator.onLine) {
      setTcHistoryLoading(true);
      const res = await fetchTcHistory();
      setTcHistoryLoading(false);
      if (res.ok && res.data && res.data.length > 0) {
        setTcHistory(res.data);
      }
    }
  };

  const handleChangeTcMode = async (nextMode: TcMode) => {
    if (nextMode === currentTcMode || modeSaving) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setModeError(t.tc.offlineNotice);
      return;
    }
    setModeError(null);
    setModeFeedback(null);
    setModeSaving(true);
    const res = await confirmedMutations.tcMode({ modo: nextMode });
    setModeSaving(false);
    if (!res.ok) {
      setModeError(res.error || t.common.errorTitle);
      return;
    }
    setCurrentTcMode(nextMode);
    setModeFeedback(t.tc.modoActualizadoOk);
  };

  const handleVerifyConnection = async () => {
    setHealthStatus({ checking: true, ok: null, version: null, message: null });
    const res = await backendService.health();
    if (res.ok) {
      setHealthStatus({
        checking: false,
        ok: true,
        version: res.version ?? null,
        message: t.auth.connectionVerified,
      });
    } else {
      setHealthStatus({
        checking: false,
        ok: false,
        version: res.version ?? null,
        message: res.error,
      });
    }
  };

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError(null);
    setPinSuccess(null);

    if (!pinActual.trim() || !pinNuevo.trim() || !pinConfirmar.trim()) {
      setPinError(t.ajustes.pinRequired);
      return;
    }
    if (pinNuevo !== pinConfirmar) {
      setPinError(t.ajustes.pinMismatch);
      return;
    }

    setPinSubmitting(true);
    const res = await backendService.authChangePin(pinActual.trim(), pinNuevo.trim());
    if (res.ok) {
      await rewrapLocalVaultPin(pinActual.trim(), pinNuevo.trim()).catch(() => {});
    }
    setPinSubmitting(false);

    if (!res.ok) {
      setPinError(res.error);
      return;
    }
    setPinActual('');
    setPinNuevo('');
    setPinConfirmar('');
    setShowPinActual(false);
    setShowPinNuevo(false);
    setShowPinConfirmar(false);
    setPinSuccess(t.ajustes.pinUpdated);
  };

  const activeGestionLabel = useMemo(() => {
    const found = gestiones.find((g) => g.id === selectedGestion || g.nombre === selectedGestion);
    return found ? formatGestionLabel(found) : formatGestionLabel(selectedGestion) || t.common.noData;
  }, [gestiones, selectedGestion, t.common.noData]);

  const formattedTcValue =
    tc?.valor !== null && tc?.valor !== undefined ? formatRate(tc.valor, lang) : t.common.noData;
  const formattedTcDate = tc?.fecha ? formatDateDDMMYYYY(tc.fecha) : t.common.noData;

  const { primary: primaryConfigEntries, technical: technicalConfigEntries } = useMemo(
    () => formatBackendConfigEntries(backendConfig, lang),
    [backendConfig, lang]
  );

  const navGroups: Array<{ title: string; items: SettingsNavItem[] }> = [
    {
      title: t.ajustes.catGeneral,
      items: [
        {
          id: 'idioma',
          label: t.ajustes.idioma,
          icon: Globe,
          tone: 'blue',
          preview: lang === 'de' ? 'Deutsch' : 'Español',
        },
        {
          id: 'gestiones',
          label: t.gestiones.title,
          icon: CalendarRange,
          tone: 'emerald',
          preview: activeGestionLabel,
        },
        {
          id: 'tc',
          label: t.ajustes.tipoCambioTitle,
          icon: ArrowLeftRight,
          tone: 'teal',
          preview: formattedTcValue,
        },
      ],
    },
    {
      title: t.ajustes.catSeguridad,
      items: [
        {
          id: 'backup',
          label: t.backup.title,
          icon: HardDriveDownload,
          tone: 'indigo',
        },
        {
          id: 'pin',
          label: t.ajustes.cambiarPin,
          icon: KeyRound,
          tone: 'amber',
        },
      ],
    },
    {
      title: t.ajustes.catAplicacion,
      items: [
        {
          id: 'instalar',
          label: t.ajustes.instalacionPwa,
          icon: Download,
          tone: 'violet',
        },
        {
          id: 'avanzada',
          label: t.ajustes.configAvanzada,
          icon: SlidersHorizontal,
          tone: 'slate',
        },
      ],
    },
  ];

  const allItemsMap = useMemo(() => {
    const map = new Map<SettingsSectionId, SettingsNavItem>();
    for (const grp of navGroups) {
      for (const item of grp.items) map.set(item.id, item);
    }
    map.set('sesion', {
      id: 'sesion',
      label: t.auth.logout,
      icon: LogOut,
      tone: 'rose',
      destructive: true,
    });
    return map;
  }, [navGroups, t.auth.logout]);

  const versionDisplay = appVersion || healthStatus.version || APP_BUILD_VERSION;

  const renderSectionContent = (section: SettingsSectionId) => {
    switch (section) {
      case 'idioma':
        return (
          <div className="space-y-4">
            <p className="text-xs text-slate-500">{t.ajustes.idiomaDesc}</p>
            <div className="rounded-2xl border border-slate-200/85 bg-white divide-y divide-slate-100 overflow-hidden max-w-md">
              {(
                [
                  { code: 'es' as const, flag: '🇪🇸', label: t.ajustes.espanol },
                  { code: 'de' as const, flag: '🇩🇪', label: t.ajustes.aleman },
                ] as const
              ).map((opt) => {
                const active = lang === opt.code;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => setLang(opt.code)}
                    className={`w-full min-h-[50px] px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                      active ? 'bg-emerald-50/45' : 'hover:bg-slate-50/80'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <span className="text-lg leading-none" aria-hidden="true">
                        {opt.flag}
                      </span>
                      <span
                        className={`text-[13.5px] ${
                          active ? 'font-semibold text-emerald-950' : 'font-medium text-slate-800'
                        }`}
                      >
                        {opt.label}
                      </span>
                    </span>
                    {active && <Check className="h-4 w-4 text-emerald-600 stroke-[2.5] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        );

      case 'gestiones':
        return (
          <GestionesSection
            gestiones={gestiones}
            activeGestion={selectedGestion}
            tc={tc}
            onSelectGestion={onSelectGestion}
            onGestionLifecycleComplete={onGestionLifecycleComplete}
            embedded
          />
        );

      case 'tc':
        return (
          <div className="space-y-4">
            {/* Hero Applied TC Card */}
            <div className="rounded-2xl border border-slate-200/85 bg-white p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    {t.tc.tcAplicadoActual}
                  </span>
                  <div className="mt-1 flex items-baseline gap-2.5">
                    <span className="font-mono text-2xl sm:text-3xl font-bold tabular-nums tracking-tight text-slate-900">
                      {formattedTcValue}
                    </span>
                    <span className="text-xs font-mono text-slate-500">Bs / USD</span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    {t.tc.fechaTcAplicado}:{' '}
                    <span className="font-mono font-medium text-slate-700">{formattedTcDate}</span>
                  </p>
                </div>

                <button
                  type="button"
                  onClick={onOpenTcModal}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>{t.tc.actualizarTc}</span>
                </button>
              </div>

              <p className="text-[11.5px] text-slate-500 border-t border-slate-100 pt-3 leading-relaxed">
                {t.ajustes.tcGuardadoNota}
              </p>
            </div>

            {/* Modality Selector */}
            <div className="rounded-2xl border border-slate-200/85 bg-white p-4 sm:p-5 space-y-3">
              <div>
                <h3 className="text-xs font-semibold text-slate-900">{t.tc.modalidad}</h3>
                <p className="text-[11.5px] text-slate-500 mt-0.5 leading-relaxed">
                  {currentTcMode === 'AUTOMATICO' ? t.tc.modoAutomaticoDesc : t.tc.modoManualDesc}
                </p>
              </div>

              <SegmentedControl<TcMode>
                fullWidth
                disabled={modeSaving}
                value={currentTcMode}
                onChange={(m) => void handleChangeTcMode(m)}
                options={[
                  { value: 'MANUAL', label: t.tc.modoManual },
                  { value: 'AUTOMATICO', label: t.tc.modoAutomatico },
                ]}
              />

              {modeFeedback && (
                <div className="flex items-center gap-1.5 text-xs text-emerald-700 font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{modeFeedback}</span>
                </div>
              )}

              {modeError && (
                <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {modeError}
                </div>
              )}
            </div>

            {/* Collapsible History Table with Sticky Header */}
            <div className="rounded-2xl border border-slate-200/85 bg-white overflow-hidden">
              <button
                type="button"
                onClick={() => void handleToggleTcHistory()}
                className="w-full min-h-[46px] px-4 py-3 flex items-center justify-between text-xs font-semibold text-slate-800 hover:bg-slate-50/80 transition-colors cursor-pointer"
              >
                <span>
                  {t.tc.historialTitulo} ({tcHistory.length})
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                  <span>{showTcHistory ? t.tc.ocultarHistorial : t.tc.mostrarHistorial}</span>
                  {showTcHistory ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </span>
              </button>

              {showTcHistory && (
                <div className="border-t border-slate-100">
                  {tcHistoryLoading && tcHistory.length === 0 ? (
                    <div className="px-4 py-6 text-xs text-slate-500 flex items-center justify-center gap-2">
                      <RefreshCw className="h-3.5 w-3.5 animate-spin text-emerald-600" />
                      <span>{t.common.loading}</span>
                    </div>
                  ) : tcHistory.length === 0 ? (
                    <p className="px-4 py-5 text-xs text-slate-500 text-center">{t.common.noData}</p>
                  ) : (
                    <StickyTableContainer maxHeightClass="max-h-64">
                      <table className="w-full border-collapse text-xs">
                        <thead>
                          <tr className="text-[11px] font-semibold text-slate-500">
                            <th className="py-2 px-4 text-left">{t.diario.cols.fecha}</th>
                            <th className="py-2 px-4 text-right">{t.diario.cols.tc}</th>
                            <th className="py-2 px-4 text-left">{t.recurrentes.tipo}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {tcHistory.slice(0, 60).map((item, idx) => (
                            <tr key={String(item.id || `${item.fecha || 'tc'}-${idx}`)} className="hover:bg-slate-50/70">
                              <td className="py-2 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                {item.fecha ? formatDateDDMMYYYY(item.fecha) : t.common.noData}
                              </td>
                              <td className="py-2 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                {formatRate(item.valor, lang)}
                              </td>
                              <td className="py-2 px-4 text-slate-500 truncate max-w-[180px]">
                                {item.fuente || t.common.noData}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </StickyTableContainer>
                  )}
                </div>
              )}
            </div>
          </div>
        );

      case 'backup':
        return (
          <div className="space-y-3">
            <p className="text-xs text-slate-500">{t.backup.subtitle}</p>
            <BackupSection embedded />
          </div>
        );

      case 'pin':
        return (
          <div className="space-y-4">
            <p className="text-xs text-slate-500">{t.ajustes.cambiarPinDesc}</p>
            <form
              onSubmit={handlePinSubmit}
              className="rounded-2xl border border-slate-200/85 bg-white p-4 sm:p-5 space-y-3.5 max-w-md"
            >
              {[
                {
                  id: 'pin-actual',
                  label: t.ajustes.pinActual,
                  value: pinActual,
                  onChange: setPinActual,
                  shown: showPinActual,
                  onToggle: () => setShowPinActual((v) => !v),
                  autoComplete: 'current-password',
                },
                {
                  id: 'pin-nuevo',
                  label: t.ajustes.pinNuevo,
                  value: pinNuevo,
                  onChange: setPinNuevo,
                  shown: showPinNuevo,
                  onToggle: () => setShowPinNuevo((v) => !v),
                  autoComplete: 'new-password',
                },
                {
                  id: 'pin-confirmar',
                  label: t.ajustes.pinConfirmar,
                  value: pinConfirmar,
                  onChange: setPinConfirmar,
                  shown: showPinConfirmar,
                  onToggle: () => setShowPinConfirmar((v) => !v),
                  autoComplete: 'new-password',
                },
              ].map((field) => (
                <div key={field.id}>
                  <label
                    htmlFor={field.id}
                    className="block text-[11.5px] font-semibold text-slate-700 mb-1"
                  >
                    {field.label}
                  </label>
                  <div className="relative">
                    <input
                      id={field.id}
                      type={field.shown ? 'text' : 'password'}
                      inputMode="numeric"
                      autoComplete={field.autoComplete}
                      value={field.value}
                      onChange={(e) => {
                        setPinError(null);
                        setPinSuccess(null);
                        field.onChange(e.target.value);
                      }}
                      className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-slate-50/50 pl-3.5 pr-10 py-2 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none transition-colors"
                    />
                    <button
                      type="button"
                      onClick={field.onToggle}
                      aria-label={field.shown ? t.auth.hidePin : t.auth.showPin}
                      title={field.shown ? t.auth.hidePin : t.auth.showPin}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                    >
                      {field.shown ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              ))}

              {pinError && (
                <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {pinError}
                </div>
              )}

              {pinSuccess && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                  <span>{pinSuccess}</span>
                </div>
              )}

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={pinSubmitting}
                  className="w-full sm:w-auto min-h-[40px] rounded-xl bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {pinSubmitting ? t.auth.verifying : t.ajustes.guardarPin}
                </button>
              </div>
            </form>
          </div>
        );

      case 'instalar':
        return <PWAInstallButton variant="settings" />;

      case 'avanzada':
        return (
          <div className="space-y-4">
            {/* Connection Check Card */}
            <div className="rounded-2xl border border-slate-200/85 bg-white p-4 sm:p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <SettingsIconTile icon={Server} tone="slate" />
                  <div className="min-w-0">
                    <h3 className="text-xs font-semibold text-slate-900">
                      {t.ajustes.conexionBackend}
                    </h3>
                    <p className="text-[11.5px] text-slate-500 mt-0.5">{t.ajustes.conexionDesc}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleVerifyConnection()}
                  disabled={healthStatus.checking}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${healthStatus.checking ? 'animate-spin' : ''}`} />
                  <span>
                    {healthStatus.checking ? t.auth.verifyingConnection : t.auth.verifyConnection}
                  </span>
                </button>
              </div>

              {healthStatus.message && (
                <div
                  className={`rounded-xl border px-3 py-2 text-xs flex items-center gap-2 ${
                    healthStatus.ok
                      ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                      : 'border-red-200 bg-red-50 text-red-700'
                  }`}
                >
                  {healthStatus.ok && <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />}
                  <span>
                    {healthStatus.message}
                    {healthStatus.version ? ` · v${healthStatus.version}` : ''}
                  </span>
                </div>
              )}
            </div>

            {/* Friendly Server Configuration */}
            <div className="rounded-2xl border border-slate-200/85 bg-white overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100">
                <h3 className="text-xs font-semibold text-slate-900">{t.ajustes.configBackend}</h3>
              </div>

              {!configLoaded ? (
                <div className="px-4 py-6 text-xs text-slate-500 flex items-center gap-2">
                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-emerald-600" />
                  <span>{t.common.loading}</span>
                </div>
              ) : primaryConfigEntries.length === 0 && technicalConfigEntries.length === 0 ? (
                <p className="px-4 py-5 text-xs text-slate-500">{t.ajustes.configVacia}</p>
              ) : (
                <dl className="divide-y divide-slate-100 text-xs">
                  {primaryConfigEntries.map((entry) => (
                    <div
                      key={entry.rawKey}
                      className="px-4 py-2.5 flex items-center justify-between gap-4"
                    >
                      <dt className="text-slate-600 font-medium">{entry.label}</dt>
                      <dd className="font-mono text-slate-900 text-right truncate max-w-[60%]">
                        {entry.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}

              {/* Collapsible Raw Technical Details */}
              {technicalConfigEntries.length > 0 && (
                <div className="border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setShowTechnicalDetails((v) => !v)}
                    className="w-full px-4 py-2.5 flex items-center justify-between text-[11.5px] font-medium text-slate-500 hover:bg-slate-50/80 transition-colors cursor-pointer"
                  >
                    <span>
                      {showTechnicalDetails
                        ? t.ajustes.ocultarTecnicos
                        : t.ajustes.mostrarTecnicos}{' '}
                      ({technicalConfigEntries.length})
                    </span>
                    {showTechnicalDetails ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>

                  {showTechnicalDetails && (
                    <dl className="border-t border-slate-100 bg-slate-50/50 divide-y divide-slate-100 text-[11.5px]">
                      {technicalConfigEntries.map((entry) => (
                        <div
                          key={entry.rawKey}
                          className="px-4 py-2 flex items-center justify-between gap-4"
                        >
                          <dt className="text-slate-500 font-mono truncate">{entry.label}</dt>
                          <dd className="font-mono text-slate-700 text-right truncate max-w-[60%]">
                            {entry.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>
              )}
            </div>
          </div>
        );

      case 'sesion':
        return (
          <div className="rounded-2xl border border-slate-200/85 bg-white p-5 space-y-4 max-w-md">
            <p className="text-xs text-slate-600 leading-relaxed">{t.ajustes.sesionDesc}</p>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50/70 hover:bg-red-100/80 px-4 py-2.5 text-xs font-semibold text-red-700 transition-colors cursor-pointer"
            >
              <LogOut className="h-4 w-4 shrink-0" />
              <span>{t.auth.logout}</span>
            </button>
          </div>
        );
    }
  };

  const activeDesktopItem = allItemsMap.get(desktopSection);
  const activeMobileItem = mobileSection ? allItemsMap.get(mobileSection) : null;

  return (
    <div className="space-y-4">
      {/* Desktop macOS System Settings 2-Pane Layout */}
      <div className="hidden lg:grid lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-6 lg:items-start">
        {/* Left Settings Sidebar */}
        <aside className="space-y-4 sticky top-[68px]">
          <h1 className="text-lg font-bold tracking-tight text-slate-900 px-1">
            {t.ajustes.title}
          </h1>

          <div className="space-y-4">
            {navGroups.map((group) => (
              <div key={group.title} className="space-y-1">
                <p className="px-2.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                  {group.title}
                </p>
                <div className="rounded-2xl border border-slate-200/80 bg-white/95 p-1 space-y-0.5 shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
                  {group.items.map((item) => {
                    const active = desktopSection === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setDesktopSection(item.id)}
                        className={`w-full flex items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 text-left transition-all duration-150 cursor-pointer ${
                          active
                            ? 'bg-emerald-600/12 text-emerald-950 font-semibold'
                            : 'text-slate-700 font-medium hover:bg-slate-100/80'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <SettingsIconTile icon={item.icon} tone={item.tone} size="sm" />
                          <span className="text-[13px] truncate">{item.label}</span>
                        </span>
                        {item.preview && (
                          <span className="text-[11px] font-mono text-slate-400 truncate max-w-[78px] shrink-0">
                            {item.preview}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}

            {/* Separated Session Group */}
            <div className="space-y-1 pt-1">
              <p className="px-2.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                {t.ajustes.catSesion}
              </p>
              <div className="rounded-2xl border border-slate-200/80 bg-white/95 p-1 shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
                <button
                  type="button"
                  onClick={() => setDesktopSection('sesion')}
                  className={`w-full flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer ${
                    desktopSection === 'sesion'
                      ? 'bg-red-50 text-red-700 font-semibold'
                      : 'text-red-600 font-medium hover:bg-red-50/70'
                  }`}
                >
                  <SettingsIconTile icon={LogOut} tone="rose" size="sm" />
                  <span className="text-[13px]">{t.auth.logout}</span>
                </button>
              </div>
            </div>
          </div>

          <p className="px-2.5 pt-2 text-[11px] text-slate-400 font-mono">
            {t.appName} · {t.ajustes.versionLabel} {versionDisplay}
          </p>
        </aside>

        {/* Right Detail Panel */}
        <section className="min-w-0 space-y-4">
          {activeDesktopItem && (
            <div className="flex items-center gap-3 pb-1 border-b border-slate-200/75">
              <SettingsIconTile icon={activeDesktopItem.icon} tone={activeDesktopItem.tone} />
              <h2 className="text-base font-bold tracking-tight text-slate-900">
                {activeDesktopItem.label}
              </h2>
            </div>
          )}
          <div>{renderSectionContent(desktopSection)}</div>
        </section>
      </div>

      {/* Mobile / Tablet iOS Grouped Inset List & Sub-screen Drilldown */}
      <div className="lg:hidden">
        {mobileSection === null ? (
          <div className="space-y-5">
            <h1 className="text-xl font-bold tracking-tight text-slate-900 px-0.5">
              {t.ajustes.title}
            </h1>

            {navGroups.map((group) => (
              <div key={group.title} className="space-y-1.5">
                <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  {group.title}
                </p>
                <div className="rounded-2xl border border-slate-200/80 bg-white divide-y divide-slate-100 overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
                  {group.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setMobileSection(item.id)}
                      className="w-full min-h-[50px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left active:bg-slate-100/80 transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <SettingsIconTile icon={item.icon} tone={item.tone} />
                        <span className="text-[14px] font-medium text-slate-900 truncate">
                          {item.label}
                        </span>
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        {item.preview && (
                          <span className="text-xs font-mono text-slate-400 truncate max-w-[110px]">
                            {item.preview}
                          </span>
                        )}
                        <ChevronRight className="h-4 w-4 text-slate-300" />
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ))}

            {/* Separated Session Action */}
            <div className="space-y-1.5 pt-1">
              <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {t.ajustes.catSesion}
              </p>
              <div className="rounded-2xl border border-slate-200/80 bg-white overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
                <button
                  type="button"
                  onClick={onLogout}
                  className="w-full min-h-[50px] px-3.5 py-2.5 flex items-center gap-3 text-left text-red-600 active:bg-red-50/80 transition-colors cursor-pointer"
                >
                  <SettingsIconTile icon={LogOut} tone="rose" />
                  <span className="text-[14px] font-medium">{t.auth.logout}</span>
                </button>
              </div>
            </div>

            <footer className="pt-3 pb-2 text-center text-[11px] text-slate-400 font-mono">
              {t.appName} · {t.ajustes.versionLabel} {versionDisplay}
            </footer>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200/80">
              <button
                type="button"
                onClick={() => setMobileSection(null)}
                className="inline-flex items-center gap-1 -ml-1.5 px-2 py-1.5 min-h-[40px] rounded-xl text-emerald-700 active:bg-emerald-50 text-xs font-semibold cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4 stroke-[2.4]" />
                <span>{t.ajustes.title}</span>
              </button>
              {activeMobileItem && (
                <h2 className="text-sm font-bold text-slate-900 truncate">
                  {activeMobileItem.label}
                </h2>
              )}
              <span className="w-12 shrink-0" aria-hidden="true" />
            </div>

            <div>{renderSectionContent(mobileSection)}</div>
          </div>
        )}
      </div>
    </div>
  );
};
