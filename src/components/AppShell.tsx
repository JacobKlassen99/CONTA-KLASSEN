import React, { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  BookText,
  Building2,
  ChevronLeft,
  FileSpreadsheet,
  FolderTree,
  HeartHandshake,
  Home,
  LogOut,
  MoreHorizontal,
  RefreshCw,
  Repeat,
  Scale,
  Settings,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import type { SyncStatusSnapshot } from '../local/syncEngine';
import type { ExchangeRateInfo, GestionItem, NavRoute } from '../types/accounting';
import { ALL_GESTIONES_ID, formatGestionLabel, formatRate, isAllGestiones } from '../utils/format';
import { BrandLogo } from './BrandLogo';
import { PWAInstallButton } from './PWAInstallButton';
import { SyncStatusIndicator } from './SyncStatusIndicator';
import { LiquidGlassIcon, type LiquidGlassTone } from './ui/LiquidGlassIcon';

export interface MobileSubBackConfig {
  label: string;
  onBack: () => void;
}

interface AppShellProps {
  activeRoute: NavRoute;
  canGoBack?: boolean;
  onGoBack?: () => void;
  mobileSubBack?: MobileSubBackConfig | null;
  onNavigate: (route: NavRoute) => void;
  gestiones: GestionItem[];
  selectedGestion: string;
  onSelectGestion: (gestion: string) => void;
  tc: ExchangeRateInfo | null;
  onOpenTcModal?: () => void;
  syncState: SyncStatusSnapshot;
  onManualSync: () => void;
  onLogout: () => void;
  pendingCount?: number;
  children: React.ReactNode;
}

const MAS_SUBROUTES: NavRoute[] = [
  'mas',
  'mayor',
  'cuentas',
  'iglesia',
  'conciliacion',
  'recurrentes',
  'reportes',
  'ajustes',
];

const MOBILE_SUBROUTES: NavRoute[] = [
  'mayor',
  'cuentas',
  'iglesia',
  'conciliacion',
  'recurrentes',
  'reportes',
  'ajustes',
];

export const AppShell: React.FC<AppShellProps> = ({
  activeRoute,
  canGoBack = false,
  onGoBack,
  mobileSubBack = null,
  onNavigate,
  gestiones,
  selectedGestion,
  onSelectGestion,
  tc,
  onOpenTcModal,
  syncState,
  onManualSync,
  onLogout,
  pendingCount = 0,
  children,
}) => {
  const { t, lang } = useI18n();
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const mainScrollRef = useRef<HTMLElement>(null);

  // Reset single main scroll container to top when switching views
  useEffect(() => {
    mainScrollRef.current?.scrollTo({ top: 0 });
  }, [activeRoute]);

  // Hide floating mobile bottom dock smoothly when the on-screen keyboard opens
  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    const check = () => {
      setKeyboardOpen(window.innerWidth < 1024 && window.innerHeight - vv.height > 130);
    };
    check();
    vv.addEventListener('resize', check);
    return () => vv.removeEventListener('resize', check);
  }, []);

  const primaryItems: Array<{
    id: NavRoute;
    label: string;
    mobileLabel: string;
    icon: typeof Home;
    tone: LiquidGlassTone;
  }> = [
    { id: 'inicio', label: t.nav.inicio, mobileLabel: t.nav.inicio, icon: Home, tone: 'emerald' },
    { id: 'diario', label: t.nav.diario, mobileLabel: t.nav.diarioShort, icon: BookOpen, tone: 'emerald' },
    { id: 'resultados', label: t.nav.resultados, mobileLabel: t.nav.resultadosShort, icon: BarChart3, tone: 'greenDark' },
    { id: 'balance', label: t.nav.balance, mobileLabel: t.nav.balanceShort, icon: Scale, tone: 'blue' },
  ];

  const moduleItems: Array<{
    id: NavRoute;
    label: string;
    icon: typeof BookText;
    tone: LiquidGlassTone;
    badge?: number;
  }> = [
    { id: 'mayor', label: t.nav.mayor, icon: BookText, tone: 'teal' },
    { id: 'cuentas', label: t.nav.cuentas, icon: FolderTree, tone: 'greenDark' },
    { id: 'iglesia', label: t.nav.iglesia, icon: HeartHandshake, tone: 'orange' },
    { id: 'conciliacion', label: t.nav.conciliacion, icon: Building2, tone: 'blue' },
    { id: 'recurrentes', label: t.nav.recurrentes, icon: Repeat, tone: 'violet', badge: pendingCount },
    { id: 'reportes', label: t.nav.reportes, icon: FileSpreadsheet, tone: 'indigo' },
    { id: 'ajustes', label: t.nav.ajustes, icon: Settings, tone: 'slate' },
  ];

  // Desktop keyboard navigation shortcuts (Alt+1..5, Alt+,)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      switch (e.key) {
        case '1':
          e.preventDefault();
          onNavigate('inicio');
          break;
        case '2':
          e.preventDefault();
          onNavigate('diario');
          break;
        case '3':
          e.preventDefault();
          onNavigate('resultados');
          break;
        case '4':
          e.preventDefault();
          onNavigate('balance');
          break;
        case '5':
          e.preventDefault();
          onNavigate('mayor');
          break;
        case ',':
          e.preventDefault();
          onNavigate('ajustes');
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onNavigate]);

  const isMasActive = MAS_SUBROUTES.includes(activeRoute);
  const effectiveMobileBackHandler = mobileSubBack ? mobileSubBack.onBack : onGoBack;
  const effectiveMobileBackLabel = mobileSubBack ? mobileSubBack.label : t.common.back;
  const showMobileBack =
    Boolean(mobileSubBack) ||
    (Boolean(onGoBack) && (canGoBack || MOBILE_SUBROUTES.includes(activeRoute)));

  const sortedGestiones = React.useMemo(
    () =>
      [...gestiones].sort((a, b) => {
        const la = formatGestionLabel(a);
        const lb = formatGestionLabel(b);
        const cmp = lb.localeCompare(la, undefined, { numeric: true });
        if (cmp !== 0) return cmp;
        return String(b.id).localeCompare(String(a.id), undefined, { numeric: true });
      }),
    [gestiones]
  );

  const formattedTc = tc && tc.valor !== null ? formatRate(tc.valor, lang) : t.common.noData;

  const renderGestionControl = (compactMobile = false) =>
    sortedGestiones.length > 0 ? (
      <select
        aria-label={t.header.gestion}
        value={selectedGestion}
        onChange={(e) => onSelectGestion(e.target.value)}
        className={`rounded-xl border border-slate-200/90 bg-white hover:border-[#009B70]/50 font-semibold text-slate-800 focus:border-[#009B70] focus:outline-none cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${
          compactMobile
            ? 'px-2 py-1 text-[12.5px] min-h-[30px] max-w-[92px] min-[400px]:max-w-[116px] truncate'
            : 'px-2.5 py-1 text-xs min-h-[32px]'
        }`}
      >
        <option value={ALL_GESTIONES_ID}>{t.header.todasGestiones}</option>
        {sortedGestiones.map((g) => (
          <option key={g.id} value={g.id}>
            {formatGestionLabel(g)}
          </option>
        ))}
      </select>
    ) : (
      <span className="font-semibold text-slate-700 whitespace-nowrap tabular-nums text-xs">
        {isAllGestiones(selectedGestion)
          ? t.header.todasGestiones
          : formatGestionLabel(selectedGestion) || t.header.sinGestion}
      </span>
    );

  return (
    <div className="h-dvh w-full overflow-hidden bg-[#F3F6F5] text-slate-900 flex flex-col lg:flex-row">
      {/* macOS-style Fixed Compact Sidebar */}
      <aside className="no-print hidden lg:flex lg:flex-col lg:w-[236px] lg:fixed lg:inset-y-0 lg:left-0 ck-glass-sidebar z-30">
        <div className="h-[54px] px-4 flex items-center gap-2.5 border-b border-slate-200/75 shrink-0">
          <BrandLogo size="md" />
          <span className="text-[14px] font-bold tracking-tight text-slate-900 whitespace-nowrap">
            {t.appName}
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 py-3.5 space-y-5" aria-label={t.nav.principal}>
          <div>
            <p className="px-2.5 mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
              {t.nav.principal}
            </p>
            <ul className="space-y-0.5">
              {primaryItems.map((item) => {
                const active = activeRoute === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onNavigate(item.id)}
                      className={`w-full flex items-center gap-2.5 rounded-[11px] px-2 py-[6.5px] text-[13px] transition-all duration-150 cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#E5F5ED] text-[#006B52] font-semibold shadow-[inset_0_0_0_1px_rgba(0,155,112,0.18)]'
                          : 'text-slate-700 font-medium hover:bg-slate-200/55 hover:text-slate-900'
                      }`}
                    >
                      <LiquidGlassIcon icon={item.icon} tone={item.tone} size="xs" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="border-t border-slate-200/75 pt-4">
            <p className="px-2.5 mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
              {t.nav.modulos}
            </p>
            <ul className="space-y-0.5">
              {moduleItems.map((item) => {
                const active = activeRoute === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onNavigate(item.id)}
                      className={`w-full flex items-center justify-between gap-2 rounded-[11px] px-2 py-[6.5px] text-[13px] transition-all duration-150 cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#E5F5ED] text-[#006B52] font-semibold shadow-[inset_0_0_0_1px_rgba(0,155,112,0.18)]'
                          : 'text-slate-700 font-medium hover:bg-slate-200/55 hover:text-slate-900'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <LiquidGlassIcon icon={item.icon} tone={item.tone} size="xs" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.badge !== undefined && item.badge > 0 && (
                        <span className="inline-flex items-center justify-center min-w-[19px] h-[19px] px-1.5 rounded-full bg-[#E89B19] text-white text-[10px] font-bold tabular-nums shrink-0">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </nav>

        <div className="border-t border-slate-200/75 p-2.5 space-y-1 shrink-0">
          <PWAInstallButton variant="sidebar" />
          <button
            type="button"
            onClick={onLogout}
            className="w-full flex items-center gap-2.5 rounded-[10px] px-2.5 py-[8px] text-xs font-medium text-slate-600 hover:bg-red-50 hover:text-[#DC4545] transition-colors cursor-pointer whitespace-nowrap group"
          >
            <LogOut className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-[#DC4545] transition-colors" />
            <span>{t.auth.logout}</span>
          </button>
        </div>
      </aside>

      {/* Main Column — single vertical scroll viewport so header and bottom nav stay motionless */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 h-full lg:pl-[236px]">
        {/* Fixed Liquid Glass Header (pinned above the single scroll container) */}
        <header className="no-print shrink-0 z-30 ck-glass-header pt-safe">
          {/* Desktop & Tablet >= 640px compact single-row bar */}
          <div className="hidden sm:flex h-[50px] px-4 lg:px-6 items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0 shrink-0">
              {showMobileBack && effectiveMobileBackHandler ? (
                <button
                  type="button"
                  onClick={effectiveMobileBackHandler}
                  className="lg:hidden inline-flex items-center gap-0.5 -ml-1 px-2 py-1 min-h-[34px] rounded-xl text-[#006B52] hover:bg-[#E5F5ED] text-[13px] font-semibold transition-colors cursor-pointer"
                >
                  <ChevronLeft className="h-4 w-4 shrink-0 stroke-[2.4]" />
                  <span>{effectiveMobileBackLabel}</span>
                </button>
              ) : (
                <div className="flex items-center gap-2 lg:hidden shrink-0">
                  <BrandLogo size="sm" />
                  <span className="text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap">
                    {t.appName}
                  </span>
                </div>
              )}

              {canGoBack && onGoBack && (
                <button
                  type="button"
                  onClick={onGoBack}
                  className="hidden lg:inline-flex items-center gap-1 rounded-xl border border-slate-200/90 bg-white hover:bg-[#E5F5ED]/60 hover:border-[#009B70]/40 hover:text-[#006B52] px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
                >
                  <ChevronLeft className="h-3.5 w-3.5 text-[#009B70]" />
                  <span>{t.common.back}</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2.5 sm:gap-3 shrink-0 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="hidden md:inline text-slate-500 font-medium whitespace-nowrap">
                  {t.header.gestion}
                </span>
                {renderGestionControl(false)}
              </div>

              <span className="h-4 w-px bg-slate-200" aria-hidden="true" />

              <div className="flex items-center gap-2 whitespace-nowrap">
                <div className="flex items-center gap-1.5">
                  <span className="text-slate-500 font-medium">{t.header.tcVigente}</span>
                  <span className="font-bold tabular-nums text-[#006B52] bg-[#E5F5ED] px-2 py-0.5 rounded-lg">
                    {formattedTc}
                  </span>
                </div>
                {onOpenTcModal && (
                  <button
                    type="button"
                    onClick={onOpenTcModal}
                    aria-label={t.tc.actualizarTc}
                    title={t.tc.actualizarTc}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white hover:bg-[#E5F5ED]/70 hover:border-[#009B70]/45 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:text-[#006B52] transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-[#009B70] shrink-0" />
                    <span>{t.tc.actualizarTc}</span>
                  </button>
                )}
              </div>

              <SyncStatusIndicator syncState={syncState} onManualSync={onManualSync} />
            </div>
          </div>

          {/* Mobile < 640px ultra-compact header: single 48px row on >=360px, clean wrap on 320px */}
          <div className="sm:hidden px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1">
            <div className="flex items-center gap-1.5 min-w-0">
              {showMobileBack && effectiveMobileBackHandler ? (
                <button
                  type="button"
                  onClick={effectiveMobileBackHandler}
                  data-ck-header-back
                  className="inline-flex items-center gap-0.5 -ml-1 px-1.5 py-1 min-h-[32px] rounded-xl text-[#006B52] active:bg-[#E5F5ED] text-[13px] font-semibold transition-colors cursor-pointer"
                >
                  <ChevronLeft className="h-[18px] w-[18px] shrink-0 stroke-[2.4]" />
                  <span>{effectiveMobileBackLabel}</span>
                </button>
              ) : (
                <div className="flex items-center gap-1.5 min-w-0">
                  <BrandLogo size="sm" />
                  <span className="text-[13px] min-[390px]:text-[13.5px] font-bold tracking-tight text-slate-900 whitespace-nowrap">
                    {t.appName}
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0 ml-auto">
              {renderGestionControl(true)}

              {onOpenTcModal ? (
                <button
                  type="button"
                  onClick={onOpenTcModal}
                  aria-label={t.tc.actualizarTc}
                  className="inline-flex items-center gap-1 rounded-xl border border-[#009B70]/25 bg-[#E5F5ED]/85 active:bg-[#E5F5ED] px-2 min-h-[30px] text-[12px] font-semibold text-[#006B52] transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <span className="hidden min-[410px]:inline text-[11px] font-medium text-[#006B52]/80">
                    TC
                  </span>
                  <span className="font-bold tabular-nums">{formattedTc}</span>
                  <RefreshCw className="h-3 w-3 text-[#009B70] shrink-0" />
                </button>
              ) : (
                <div className="inline-flex items-center gap-1 rounded-xl bg-[#E5F5ED]/85 px-2 min-h-[30px] text-[12px] font-bold tabular-nums text-[#006B52] shrink-0">
                  <span className="hidden min-[410px]:inline text-[11px] font-medium text-[#006B52]/80">
                    TC
                  </span>
                  <span>{formattedTc}</span>
                </div>
              )}

              <SyncStatusIndicator syncState={syncState} onManualSync={onManualSync} />
            </div>
          </div>
        </header>

        {/* Single Vertical Scroll Viewport — reserves generous bottom clearance for the floating dock + safe area */}
        <main
          ref={mainScrollRef}
          data-ck-main-scroll
          className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain"
        >
          <div className="w-full max-w-[1440px] mx-auto px-3 sm:px-5 lg:px-7 pt-2.5 sm:pt-4 lg:pt-5 pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] lg:pb-2.5">
            {children}
          </div>
        </main>
      </div>

      {/* iOS 27 Liquid Glass Floating Fixed Bottom Dock (<1024px) — completely motionless against viewport */}
      <nav
        aria-label={t.nav.principal}
        className={`no-print lg:hidden fixed bottom-0 inset-x-0 z-30 pointer-events-none px-3 pt-1 pb-[calc(env(safe-area-inset-bottom,0px)+10px)] transition-transform duration-200 ${
          keyboardOpen ? 'translate-y-[140%]' : 'translate-y-0'
        }`}
      >
        <div className="pointer-events-auto mx-auto max-w-[440px] rounded-[24px] ck-glass-dock p-1.5 grid grid-cols-5 gap-0.5">
          {primaryItems.map((item) => {
            const Icon = item.icon;
            const active = activeRoute === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[46px] rounded-[18px] transition-all duration-150 cursor-pointer ${
                  active
                    ? 'bg-[#E5F5ED] text-[#006B52] shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]'
                    : 'text-slate-500 active:bg-slate-100/80 active:text-slate-900'
                }`}
              >
                <Icon
                  className={`h-[19px] w-[19px] ${
                    active ? 'text-[#009B70] stroke-[2.3]' : 'stroke-[1.85]'
                  }`}
                />
                <span
                  className={`text-[10px] leading-none truncate max-w-full px-1 ${
                    active ? 'font-bold text-[#006B52]' : 'font-medium'
                  }`}
                >
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => onNavigate('mas')}
            className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[46px] rounded-[18px] transition-all duration-150 cursor-pointer ${
              isMasActive
                ? 'bg-[#E5F5ED] text-[#006B52] shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]'
                : 'text-slate-500 active:bg-slate-100/80 active:text-slate-900'
            }`}
          >
            <span className="relative">
              <MoreHorizontal
                className={`h-[19px] w-[19px] ${
                  isMasActive ? 'text-[#009B70] stroke-[2.3]' : 'stroke-[1.85]'
                }`}
              />
              {pendingCount > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute -top-0.5 -right-1.5 h-2.5 w-2.5 rounded-full bg-[#E89B19] ring-2 ring-white"
                />
              )}
            </span>
            <span
              className={`text-[10px] leading-none ${
                isMasActive ? 'font-bold text-[#006B52]' : 'font-medium'
              }`}
            >
              {t.nav.mas}
            </span>
          </button>
        </div>
      </nav>
    </div>
  );
};
