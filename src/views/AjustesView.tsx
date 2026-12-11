import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  CalendarRange,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Download,
  Eye,
  EyeOff,
  Globe,
  HardDriveDownload,
  History,
  KeyRound,
  LogOut,
  RefreshCw,
  Server,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import type { MobileSubBackConfig } from '../components/AppShell';
import { BackupSection } from '../components/BackupSection';
import { GestionesSection } from '../components/GestionesSection';
import { PWAInstallButton } from '../components/PWAInstallButton';
import {
  AdaptiveModal,
  InfoIconButton,
  LanguageFlag,
  LiquidGlassIcon,
  SettingsIconTile,
  StickyTableContainer,
  SuccessConfirmationPanel,
  type IconTileTone,
} from '../components/ui/AppleUI';
import { useViewport } from '../hooks/useViewport';
import { useI18n } from '../i18n/I18nContext';
import {
  invalidateSettingsCache,
  preloadSettingsFromLocalDb,
  refreshSettingsSilentlyIfStale,
  useSettingsCache,
} from '../local/settingsCache';
import { rewrapLocalVaultPin } from '../local/store';
import { confirmedMutations, fetchTcHistory } from '../local/syncEngine';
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
  onMobileSubBackChange?: (config: MobileSubBackConfig | null) => void;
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
  onMobileSubBackChange,
}) => {
  const { t, lang, setLang } = useI18n();
  const { isMobile } = useViewport();
  const settingsCache = useSettingsCache();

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
  const [pinUpdatedDone, setPinUpdatedDone] = useState(false);

  // Advanced / Backend config state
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
  const [tcHistoryModalOpen, setTcHistoryModalOpen] = useState(false);
  const [tcHistoryRemote, setTcHistoryRemote] = useState<ExchangeRateInfo[] | null>(null);
  const [tcHistoryLoading, setTcHistoryLoading] = useState(false);

  useEffect(() => {
    setCurrentTcMode(tcMode);
  }, [tcMode]);

  // Hydrate immediately from IndexedDB if needed; silently refresh stale metadata in background (zero blocking!)
  useEffect(() => {
    if (!settingsCache.hydrated) {
      void preloadSettingsFromLocalDb();
    }
    refreshSettingsSilentlyIfStale({ includeTc: true });
  }, [settingsCache.hydrated]);

  // Refresh config silently ONLY when entering Advanced section and cache is stale
  const activeSection: SettingsSectionId | null = isMobile ? mobileSection : desktopSection;

  useEffect(() => {
    if (activeSection === 'avanzada') {
      refreshSettingsSilentlyIfStale({ includeConfig: true });
    }
  }, [activeSection]);

  // Wire SINGLE contextual back button into AppShell header on mobile subscreens
  useEffect(() => {
    if (!onMobileSubBackChange) return;
    if (isMobile && mobileSection !== null) {
      onMobileSubBackChange({
        label: t.ajustes.title,
        onBack: () => setMobileSection(null),
      });
    } else {
      onMobileSubBackChange(null);
    }
    return () => {
      onMobileSubBackChange(null);
    };
  }, [isMobile, mobileSection, onMobileSubBackChange, t.ajustes.title]);

  // Reset main scroll container cleanly when navigating between root and subscreens
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const scroller = document.querySelector<HTMLElement>('[data-ck-main-scroll]');
    scroller?.scrollTo({ top: 0 });
  }, [mobileSection]);

  const tcHistory = useMemo(() => {
    const base = tcHistoryRemote && tcHistoryRemote.length > 0 ? tcHistoryRemote : settingsCache.tcHistory;
    return [...base].sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
  }, [tcHistoryRemote, settingsCache.tcHistory]);

  const handleOpenTcHistory = async () => {
    setTcHistoryModalOpen(true);
    if (typeof navigator !== 'undefined' && navigator.onLine && !tcHistoryLoading) {
      setTcHistoryLoading(true);
      const res = await fetchTcHistory().catch(() => null);
      setTcHistoryLoading(false);
      if (res?.ok && res.data && res.data.length > 0) {
        setTcHistoryRemote(res.data);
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
    invalidateSettingsCache({ tc: true, config: true });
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
    setPinUpdatedDone(false);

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
    setPinUpdatedDone(true);
  };

  const activeGestionLabel = useMemo(() => {
    const found = gestiones.find((g) => g.id === selectedGestion || g.nombre === selectedGestion);
    return found ? formatGestionLabel(found) : formatGestionLabel(selectedGestion) || t.common.noData;
  }, [gestiones, selectedGestion, t.common.noData]);

  const formattedTcValue =
    tc?.valor !== null && tc?.valor !== undefined ? formatRate(tc.valor, lang) : t.common.noData;
  const formattedTcDate = tc?.fecha ? formatDateDDMMYYYY(tc.fecha) : t.common.noData;

  const { primary: visibleConfigEntries, technical: technicalConfigEntries } = useMemo(
    () => formatBackendConfigEntries(settingsCache.config || {}, lang),
    [settingsCache.config, lang]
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
          preview: lang === 'es' ? t.ajustes.espanol : t.ajustes.aleman,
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
          preview: formattedTcValue !== t.common.noData ? `${formattedTcValue} Bs` : undefined,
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
          tone: 'emerald',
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

  const handleSelectSection = (id: SettingsSectionId) => {
    if (id === 'sesion') {
      onLogout();
      return;
    }
    if (isMobile) {
      setMobileSection(id);
    } else {
      setDesktopSection(id);
    }
  };

  const renderSectionTitle = (title: string, info?: { title: string; description: string }) => (
    <div className="flex items-center gap-1.5 px-1">
      <h1 className="text-[22px] sm:text-[19px] font-bold tracking-tight text-slate-950 leading-tight">
        {title}
      </h1>
      {info && <InfoIconButton title={info.title} description={info.description} />}
    </div>
  );

  const renderSectionContent = (section: SettingsSectionId) => {
    switch (section) {
      case 'idioma':
        return (
          <div className="space-y-4">
            {renderSectionTitle(t.ajustes.idioma, {
              title: t.ajustes.idioma,
              description: t.ajustes.idiomaDesc,
            })}

            <div className="rounded-[20px] ck-surface overflow-hidden divide-y divide-slate-100">
              {(['es', 'de'] as const).map((code) => {
                const selected = lang === code;
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setLang(code)}
                    className={`w-full px-4 py-3.5 min-h-[56px] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                      selected ? 'bg-[#E5F5ED]/45' : 'bg-white hover:bg-slate-50 active:bg-slate-100/80'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <LanguageFlag lang={code} size="md" />
                      <span className="text-[15px] font-semibold text-slate-900">
                        {code === 'es' ? t.ajustes.espanol : t.ajustes.aleman}
                      </span>
                    </span>
                    {selected && <Check className="h-5 w-5 text-[#009B70] stroke-[2.5] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        );

      case 'gestiones':
        return (
          <GestionesSection
            embedded
            gestiones={gestiones}
            activeGestion={selectedGestion}
            tc={tc}
            onSelectGestion={onSelectGestion}
            onGestionLifecycleComplete={onGestionLifecycleComplete}
          />
        );

      case 'tc': {
        const modalityOptions: Array<{
          value: TcMode;
          label: string;
          icon: typeof ShieldCheck;
          tone: 'emerald' | 'blue';
        }> = [
          {
            value: 'MANUAL',
            label: t.tc.modoConfirmacionShort,
            icon: ShieldCheck,
            tone: 'emerald',
          },
          {
            value: 'AUTOMATICO',
            label: t.tc.modoAutomaticaShort,
            icon: RefreshCw,
            tone: 'blue',
          },
        ];

        const modalityInfoText = `${t.tc.modoConfirmacionShort}: ${t.tc.modoManualDesc} ${t.tc.modoAutomaticaShort}: ${t.tc.modoAutomaticoDesc}`;

        return (
          <div className="space-y-4">
            {renderSectionTitle(t.ajustes.tipoCambioTitle, {
              title: t.ajustes.tipoCambioTitle,
              description: t.ajustes.tcGuardadoNota,
            })}

            {/* Main Applied Exchange Rate Card */}
            <div className="rounded-[20px] ck-surface p-4 sm:p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <LiquidGlassIcon icon={ArrowLeftRight} tone="teal" size="lg" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1">
                      <span className="text-[12.5px] font-semibold text-slate-500">
                        {t.tc.tcAplicadoShort}
                      </span>
                      <InfoIconButton
                        title={t.tc.tcAplicadoActual}
                        description={t.ajustes.tcGuardadoNota}
                      />
                    </div>
                    <p className="text-[24px] sm:text-[26px] font-bold tracking-tight tabular-nums text-slate-950 leading-tight mt-0.5">
                      {formattedTcValue}{' '}
                      <span className="text-[14px] font-semibold text-slate-500">Bs/USD</span>
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 text-[13px]">
                <span className="text-slate-500">{t.tc.fechaTcAplicado}</span>
                <span className="font-semibold tabular-nums text-slate-900">{formattedTcDate}</span>
              </div>

              <button
                type="button"
                onClick={onOpenTcModal}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-[14px] bg-[#009B70] hover:bg-[#006B52] active:scale-[0.99] px-4 py-3 sm:py-2.5 min-h-[46px] sm:min-h-[40px] text-[15px] sm:text-[13.5px] font-semibold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className="h-4 w-4 shrink-0" />
                <span>{t.tc.actualizarTc}</span>
              </button>
            </div>

            {/* Modality Selector — iOS 27 Grouped Vertical List (zero horizontal overflow at any width!) */}
            <div className="space-y-2">
              <div className="flex items-center gap-1 px-1">
                <h2 className="text-[12px] font-semibold uppercase tracking-wider text-slate-500">
                  {t.tc.modalidad}
                </h2>
                <InfoIconButton title={t.tc.modalidad} description={modalityInfoText} />
              </div>

              <div
                role="radiogroup"
                aria-label={t.tc.modalidad}
                className="rounded-[20px] ck-surface overflow-hidden divide-y divide-slate-100"
              >
                {modalityOptions.map((opt) => {
                  const selected = currentTcMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={modeSaving}
                      onClick={() => void handleChangeTcMode(opt.value)}
                      className={`w-full px-4 py-3.5 min-h-[56px] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer disabled:opacity-60 ${
                        selected ? 'bg-[#E5F5ED]/45' : 'bg-white hover:bg-slate-50 active:bg-slate-100/80'
                      }`}
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <LiquidGlassIcon icon={opt.icon} tone={opt.tone} size="md" />
                        <span className="text-[15px] font-semibold text-slate-900">{opt.label}</span>
                      </span>
                      {selected && <Check className="h-5 w-5 text-[#009B70] stroke-[2.5] shrink-0" />}
                    </button>
                  );
                })}
              </div>

              {modeFeedback && (
                <p
                  role="status"
                  className="px-1 text-[13px] font-medium text-[#006B52] flex items-center gap-1.5"
                >
                  <CheckCircle2 className="h-4 w-4 text-[#009B70] shrink-0" />
                  <span>{modeFeedback}</span>
                </p>
              )}
              {modeError && (
                <p role="alert" className="px-1 text-[13px] font-medium text-[#DC4545]">
                  {modeError}
                </p>
              )}
            </div>

            {/* Compact History Row opening clean modal */}
            <div className="rounded-[20px] ck-surface overflow-hidden">
              <button
                type="button"
                onClick={() => void handleOpenTcHistory()}
                className="w-full px-4 py-3.5 min-h-[56px] flex items-center justify-between gap-3 text-left bg-white hover:bg-slate-50 active:bg-slate-100/80 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <LiquidGlassIcon icon={History} tone="blue" size="md" />
                  <span className="text-[15px] font-semibold text-slate-900 truncate">
                    {t.tc.historialTitulo}
                  </span>
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[13.5px] font-medium tabular-nums text-slate-500">
                    {tcHistory.length}
                  </span>
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                </span>
              </button>
            </div>
          </div>
        );
      }

      case 'backup':
        return <BackupSection embedded />;

      case 'pin':
        return (
          <div className="space-y-4">
            {renderSectionTitle(t.ajustes.cambiarPin, {
              title: t.ajustes.pinInfoTitle,
              description: t.ajustes.cambiarPinDesc,
            })}

            {pinUpdatedDone ? (
              <div className="rounded-[20px] ck-surface p-5">
                <SuccessConfirmationPanel
                  title={t.ajustes.pinUpdatedTitle}
                  subtitle={t.ajustes.pinUpdated}
                  actionLabel={t.backup.listo}
                  onAction={() => setPinUpdatedDone(false)}
                />
              </div>
            ) : (
              <form
                onSubmit={(e) => void handlePinSubmit(e)}
                className="rounded-[20px] ck-surface p-4 sm:p-5 space-y-4"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  <div>
                    <label
                      htmlFor="pin-actual"
                      className="block text-[13px] font-semibold text-slate-700 mb-1.5"
                    >
                      {t.ajustes.pinActual}
                    </label>
                    <div className="relative">
                      <input
                        id="pin-actual"
                        type={showPinActual ? 'text' : 'password'}
                        inputMode="numeric"
                        autoComplete="current-password"
                        value={pinActual}
                        onChange={(e) => setPinActual(e.target.value)}
                        className="w-full min-h-[46px] sm:min-h-[40px] rounded-[13px] border border-slate-200 bg-white pl-3.5 pr-11 py-2 text-[15px] sm:text-[14px] text-slate-900 focus:border-[#009B70] focus:ring-2 focus:ring-[#009B70]/15 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPinActual((v) => !v)}
                        aria-label={showPinActual ? t.backup.hidePassword : t.backup.showPassword}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {showPinActual ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="pin-nuevo"
                      className="block text-[13px] font-semibold text-slate-700 mb-1.5"
                    >
                      {t.ajustes.pinNuevo}
                    </label>
                    <div className="relative">
                      <input
                        id="pin-nuevo"
                        type={showPinNuevo ? 'text' : 'password'}
                        inputMode="numeric"
                        autoComplete="new-password"
                        value={pinNuevo}
                        onChange={(e) => setPinNuevo(e.target.value)}
                        className="w-full min-h-[46px] sm:min-h-[40px] rounded-[13px] border border-slate-200 bg-white pl-3.5 pr-11 py-2 text-[15px] sm:text-[14px] text-slate-900 focus:border-[#009B70] focus:ring-2 focus:ring-[#009B70]/15 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPinNuevo((v) => !v)}
                        aria-label={showPinNuevo ? t.backup.hidePassword : t.backup.showPassword}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {showPinNuevo ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="pin-confirmar"
                      className="block text-[13px] font-semibold text-slate-700 mb-1.5"
                    >
                      {t.ajustes.pinConfirmar}
                    </label>
                    <div className="relative">
                      <input
                        id="pin-confirmar"
                        type={showPinConfirmar ? 'text' : 'password'}
                        inputMode="numeric"
                        autoComplete="new-password"
                        value={pinConfirmar}
                        onChange={(e) => setPinConfirmar(e.target.value)}
                        className="w-full min-h-[46px] sm:min-h-[40px] rounded-[13px] border border-slate-200 bg-white pl-3.5 pr-11 py-2 text-[15px] sm:text-[14px] text-slate-900 focus:border-[#009B70] focus:ring-2 focus:ring-[#009B70]/15 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPinConfirmar((v) => !v)}
                        aria-label={showPinConfirmar ? t.backup.hidePassword : t.backup.showPassword}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {showPinConfirmar ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                </div>

                {pinError && (
                  <p
                    role="alert"
                    className="rounded-[12px] border border-[#DC4545]/25 bg-[#DC4545]/8 px-3.5 py-2.5 text-[13px] font-medium text-[#B83232]"
                  >
                    {pinError}
                  </p>
                )}

                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={pinSubmitting}
                    className="w-full sm:w-auto inline-flex items-center justify-center rounded-[14px] bg-[#009B70] hover:bg-[#006B52] active:scale-[0.99] px-5 py-3 sm:py-2.5 min-h-[46px] sm:min-h-[40px] text-[15px] sm:text-[13.5px] font-semibold text-white shadow-xs transition-all cursor-pointer disabled:opacity-50"
                  >
                    {pinSubmitting ? t.forms.guardando : t.ajustes.guardarPin}
                  </button>
                </div>
              </form>
            )}
          </div>
        );

      case 'instalar':
        return (
          <div className="space-y-4">
            {renderSectionTitle(t.ajustes.instalacionPwa)}
            <PWAInstallButton variant="settings" />
          </div>
        );

      case 'avanzada':
        return (
          <div className="space-y-4">
            {renderSectionTitle(t.ajustes.configAvanzada, {
              title: t.ajustes.avanzadaInfoTitle,
              description: t.ajustes.configAvanzadaDesc,
            })}

            {/* Connection Verification Row */}
            <div className="rounded-[20px] ck-surface p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <LiquidGlassIcon icon={Server} tone="slate" size="md" />
                  <div className="min-w-0">
                    <h2 className="text-[15px] font-semibold text-slate-900">
                      {t.ajustes.conexionBackend}
                    </h2>
                    <p className="text-[12.5px] text-slate-500 mt-0.5">
                      {t.ajustes.versionLabel} {appVersion || APP_BUILD_VERSION}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleVerifyConnection()}
                  disabled={healthStatus.checking}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-[13px] border border-slate-200 bg-white hover:bg-slate-50 active:scale-[0.99] px-4 py-2.5 min-h-[44px] sm:min-h-[38px] text-[14px] sm:text-[13px] font-semibold text-slate-800 transition-all cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <RefreshCw className={`h-4 w-4 text-[#009B70] ${healthStatus.checking ? 'animate-spin' : ''}`} />
                  <span>{t.auth.verifyConnection}</span>
                </button>
              </div>

              {healthStatus.ok !== null && (
                <div
                  role={healthStatus.ok ? 'status' : 'alert'}
                  className={`rounded-[13px] border px-3.5 py-2.5 text-[13px] flex items-center gap-2.5 ${
                    healthStatus.ok
                      ? 'border-[#009B70]/25 bg-[#E5F5ED]/75 text-[#006B52]'
                      : 'border-[#DC4545]/25 bg-[#DC4545]/8 text-[#B83232]'
                  }`}
                >
                  <CheckCircle2
                    className={`h-4 w-4 shrink-0 ${healthStatus.ok ? 'text-[#009B70]' : 'text-[#DC4545]'}`}
                  />
                  <span>
                    {healthStatus.message}
                    {healthStatus.version ? ` · v${healthStatus.version}` : ''}
                  </span>
                </div>
              )}
            </div>

            {/* General Server Parameters (hydrated immediately from IndexedDB — zero blocking spinner) */}
            <div className="space-y-2">
              <h2 className="text-[12px] font-semibold uppercase tracking-wider text-slate-500 px-1">
                {t.ajustes.configBackend}
              </h2>

              <div className="rounded-[20px] ck-surface overflow-hidden">
                {visibleConfigEntries.length === 0 ? (
                  <p className="px-4 py-4 text-[13.5px] text-slate-500">{t.ajustes.configVacia}</p>
                ) : (
                  <dl className="divide-y divide-slate-100">
                    {visibleConfigEntries.map((entry) => (
                      <div
                        key={entry.rawKey}
                        className="px-4 py-3 flex items-center justify-between gap-3 text-[14px]"
                      >
                        <dt className="text-slate-600 font-medium">{entry.label}</dt>
                        <dd className="font-semibold text-slate-900 tabular-nums text-right break-words max-w-[58%]">
                          {entry.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>

              {technicalConfigEntries.length > 0 && (
                <div className="rounded-[20px] ck-surface overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowTechnicalDetails((v) => !v)}
                    className="w-full px-4 py-3.5 min-h-[52px] flex items-center justify-between gap-3 text-left text-[14px] font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <span>
                      {showTechnicalDetails ? t.ajustes.ocultarTecnicos : t.ajustes.mostrarTecnicos}
                    </span>
                    {showTechnicalDetails ? (
                      <ChevronUp className="h-4 w-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" />
                    )}
                  </button>

                  {showTechnicalDetails && (
                    <dl className="border-t border-slate-100 divide-y divide-slate-100 bg-[#F7FAF8]/70">
                      {technicalConfigEntries.map((entry) => (
                        <div
                          key={entry.rawKey}
                          className="px-4 py-2.5 flex items-start justify-between gap-3 text-[12.5px]"
                        >
                          <dt className="text-slate-500 font-medium break-words">{entry.label}</dt>
                          <dd className="font-mono text-[12px] text-slate-700 text-right break-all max-w-[60%]">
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
          <div className="space-y-4">
            {renderSectionTitle(t.ajustes.sesion)}
            <div className="rounded-[20px] ck-surface p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <LiquidGlassIcon icon={LogOut} tone="red" size="md" />
                <p className="text-[14px] text-slate-600 leading-snug">{t.ajustes.sesionDesc}</p>
              </div>
              <button
                type="button"
                onClick={onLogout}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-[14px] bg-[#DC4545] hover:bg-[#B83232] px-4 py-3 sm:py-2.5 min-h-[46px] sm:min-h-[40px] text-[15px] sm:text-[13.5px] font-semibold text-white transition-colors cursor-pointer shrink-0"
              >
                <LogOut className="h-4 w-4" />
                <span>{t.auth.logout}</span>
              </button>
            </div>
          </div>
        );
    }
  };

  return (
    <>
      {isMobile ? (
        mobileSection === null ? (
          /* Mobile Root View — iOS 27 Liquid Glass Native Settings */
          <div className="max-w-xl mx-auto space-y-5">
            <h1 className="text-[24px] font-bold tracking-tight text-slate-950 px-1">
              {t.ajustes.title}
            </h1>

            {navGroups.map((group) => (
              <section key={group.title} className="space-y-1.5">
                <h2 className="px-3 text-[11.5px] font-semibold uppercase tracking-wider text-slate-500">
                  {group.title}
                </h2>
                <div className="rounded-[20px] ck-surface divide-y divide-slate-100 overflow-hidden">
                  {group.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectSection(item.id)}
                      className="w-full px-4 py-3 min-h-[54px] flex items-center justify-between gap-3 text-left bg-white active:bg-[#E5F5ED]/60 transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <SettingsIconTile icon={item.icon} tone={item.tone} size="md" />
                        <span className="text-[15px] font-semibold text-slate-900 truncate">
                          {item.label}
                        </span>
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0 max-w-[44%]">
                        {item.preview && (
                          <span className="text-[13.5px] text-slate-500 truncate tabular-nums">
                            {item.preview}
                          </span>
                        )}
                        <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            ))}

            {/* Session / Logout Independent Inset Card */}
            <div className="rounded-[20px] ck-surface overflow-hidden">
              <button
                type="button"
                onClick={onLogout}
                className="w-full px-4 py-3 min-h-[54px] flex items-center justify-between gap-3 text-left bg-white active:bg-red-50 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <SettingsIconTile icon={LogOut} tone="red" size="md" />
                  <span className="text-[15px] font-semibold text-[#DC4545]">{t.auth.logout}</span>
                </span>
                <ChevronRight className="h-4 w-4 text-red-300 shrink-0" />
              </button>
            </div>

            <p className="text-center text-[12px] text-slate-400 pb-1">
              {t.appName} · {t.ajustes.versionLabel} {appVersion || APP_BUILD_VERSION}
            </p>
          </div>
        ) : (
          /* Mobile Subscreen — single back button lives in AppShell header (zero duplicate back buttons!) */
          <div className="max-w-xl mx-auto space-y-4">
            {renderSectionContent(mobileSection)}
          </div>
        )
      ) : (
        /* Desktop macOS System Settings Two-Pane Layout */
        <div className="max-w-6xl mx-auto">
          <div className="mb-4">
            <h1 className="text-[20px] font-bold tracking-tight text-slate-950">{t.ajustes.title}</h1>
          </div>

          <div className="grid grid-cols-[248px_minmax(0,1fr)] gap-5 items-start">
            <aside
              aria-label={t.ajustes.title}
              className="rounded-[20px] ck-surface p-2.5 space-y-4 sticky top-4"
            >
              {navGroups.map((group, gIdx) => (
                <div
                  key={group.title}
                  className={gIdx > 0 ? 'border-t border-slate-100 pt-3' : ''}
                >
                  <p className="px-2.5 mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                    {group.title}
                  </p>
                  <ul className="space-y-0.5">
                    {group.items.map((item) => {
                      const active = desktopSection === item.id;
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => handleSelectSection(item.id)}
                            className={`w-full flex items-center justify-between gap-2 rounded-[11px] px-2 py-2 text-[13.5px] transition-all cursor-pointer ${
                              active
                                ? 'bg-[#E5F5ED] text-[#006B52] font-semibold shadow-[inset_0_0_0_1px_rgba(0,155,112,0.18)]'
                                : 'text-slate-700 font-medium hover:bg-slate-100/80 hover:text-slate-900'
                            }`}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <SettingsIconTile icon={item.icon} tone={item.tone} size="sm" />
                              <span className="truncate">{item.label}</span>
                            </span>
                            {item.preview && (
                              <span className="text-[11.5px] text-slate-400 truncate max-w-[74px] tabular-nums">
                                {item.preview}
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}

              <div className="border-t border-slate-100 pt-2.5">
                <button
                  type="button"
                  onClick={onLogout}
                  className="w-full flex items-center gap-2.5 rounded-[11px] px-2 py-2 text-[13.5px] font-semibold text-[#DC4545] hover:bg-red-50 transition-colors cursor-pointer"
                >
                  <SettingsIconTile icon={LogOut} tone="red" size="sm" />
                  <span className="truncate">{t.auth.logout}</span>
                </button>
              </div>
            </aside>

            <div className="min-w-0 max-w-3xl">{renderSectionContent(desktopSection)}</div>
          </div>
        </div>
      )}

      {/* Modal: Exchange Rate History */}
      <AdaptiveModal
        open={tcHistoryModalOpen}
        onClose={() => setTcHistoryModalOpen(false)}
        title={t.tc.historialTitulo}
        headerIcon={<LiquidGlassIcon icon={History} tone="blue" size="md" />}
        maxWidthClass="sm:max-w-lg"
        footer={
          <button
            type="button"
            onClick={() => setTcHistoryModalOpen(false)}
            className="w-full sm:w-auto inline-flex items-center justify-center rounded-[13px] bg-[#009B70] hover:bg-[#006B52] px-5 py-2.5 min-h-[44px] sm:min-h-[38px] text-[15px] sm:text-[13px] font-semibold text-white transition-colors cursor-pointer"
          >
            {t.tc.listo}
          </button>
        }
      >
        <div className="space-y-3">
          {tcHistoryLoading && tcHistory.length === 0 ? (
            <div className="py-10 flex items-center justify-center gap-2 text-[13.5px] text-slate-500">
              <RefreshCw className="h-4 w-4 animate-spin text-[#009B70]" />
              <span>{t.common.loading}</span>
            </div>
          ) : tcHistory.length === 0 ? (
            <p className="py-8 text-center text-[14px] text-slate-500">{t.tc.sinHistorial}</p>
          ) : (
            <StickyTableContainer
              maxHeightClass="max-h-[55vh]"
              className="rounded-[16px] border border-slate-200/85 bg-white"
            >
              <table className="w-full border-collapse text-[13.5px]">
                <thead>
                  <tr className="bg-[#EFF4F2] text-slate-600 border-b border-slate-200/80 text-[12px]">
                    <th className="py-2.5 px-3.5 text-left font-semibold">{t.diario.cols.fecha}</th>
                    <th className="py-2.5 px-3.5 text-right font-semibold">{t.diario.cols.tc}</th>
                    <th className="py-2.5 px-3.5 text-left font-semibold">{t.backup.driveColTipo}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tcHistory.slice(0, 60).map((row, idx) => (
                    <tr key={`${row.fecha || 'f'}-${row.valor ?? idx}-${idx}`}>
                      <td className="py-2.5 px-3.5 tabular-nums text-slate-700 whitespace-nowrap">
                        {formatDateDDMMYYYY(row.fecha)}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-bold tabular-nums text-slate-900 whitespace-nowrap">
                        {row.valor !== null ? formatRate(row.valor, lang) : t.common.noData}
                      </td>
                      <td className="py-2.5 px-3.5 text-slate-500 truncate max-w-[140px]">
                        {row.fuente || t.common.noData}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </StickyTableContainer>
          )}
        </div>
      </AdaptiveModal>
    </>
  );
};
