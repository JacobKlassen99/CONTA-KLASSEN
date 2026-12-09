import React, { useEffect } from 'react';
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

interface AppShellProps {
  activeRoute: NavRoute;
  canGoBack?: boolean;
  onGoBack?: () => void;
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

  const primaryItems: Array<{
    id: NavRoute;
    label: string;
    mobileLabel: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'inicio', label: t.nav.inicio, mobileLabel: t.nav.inicio, icon: Home },
    { id: 'diario', label: t.nav.diario, mobileLabel: t.nav.diarioShort, icon: BookOpen },
    { id: 'resultados', label: t.nav.resultados, mobileLabel: t.nav.resultadosShort, icon: BarChart3 },
    { id: 'balance', label: t.nav.balance, mobileLabel: t.nav.balanceShort, icon: Scale },
  ];

  const moduleItems: Array<{
    id: NavRoute;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'mayor', label: t.nav.mayor, icon: BookText },
    { id: 'cuentas', label: t.nav.cuentas, icon: FolderTree },
    { id: 'iglesia', label: t.nav.iglesia, icon: HeartHandshake },
    { id: 'conciliacion', label: t.nav.conciliacion, icon: Building2 },
    { id: 'recurrentes', label: t.nav.recurrentes, icon: Repeat, badge: pendingCount },
    { id: 'reportes', label: t.nav.reportes, icon: FileSpreadsheet },
    { id: 'ajustes', label: t.nav.ajustes, icon: Settings },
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
  const showMobileBack = Boolean(onGoBack) && (canGoBack || MOBILE_SUBROUTES.includes(activeRoute));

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

  return (
    <div className="min-h-screen bg-[#f6f7f9] text-slate-900 flex flex-col lg:flex-row">
      {/* macOS-style Fixed Compact Translucent Sidebar */}
      <aside className="no-print hidden lg:flex lg:flex-col lg:w-[232px] lg:fixed lg:inset-y-0 lg:left-0 border-r border-slate-200/80 ck-glass-sidebar z-30">
        <div className="h-[52px] px-4 flex items-center gap-2.5 border-b border-slate-200/70 shrink-0">
          <BrandLogo size="md" />
          <span className="text-[13.5px] font-bold tracking-tight text-slate-900 whitespace-nowrap">
            {t.appName}
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5" aria-label={t.nav.principal}>
          <div>
            <p className="px-2.5 mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
              {t.nav.principal}
            </p>
            <ul className="space-y-0.5">
              {primaryItems.map((item) => {
                const Icon = item.icon;
                const active = activeRoute === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onNavigate(item.id)}
                      className={`w-full flex items-center gap-2.5 rounded-[9px] px-2.5 py-[7px] text-[13px] transition-all duration-150 cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-emerald-600/12 text-emerald-800 font-semibold shadow-[inset_0_0_0_1px_rgba(5,150,105,0.14)]'
                          : 'text-slate-600 font-medium hover:bg-slate-200/55 hover:text-slate-900'
                      }`}
                    >
                      <Icon
                        className={`h-[16px] w-[16px] shrink-0 ${
                          active ? 'text-emerald-600 stroke-[2.2]' : 'text-slate-400 stroke-[1.8]'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="border-t border-slate-200/70 pt-4">
            <p className="px-2.5 mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
              {t.nav.modulos}
            </p>
            <ul className="space-y-0.5">
              {moduleItems.map((item) => {
                const Icon = item.icon;
                const active = activeRoute === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onNavigate(item.id)}
                      className={`w-full flex items-center justify-between gap-2 rounded-[9px] px-2.5 py-[7px] text-[13px] transition-all duration-150 cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-emerald-600/12 text-emerald-800 font-semibold shadow-[inset_0_0_0_1px_rgba(5,150,105,0.14)]'
                          : 'text-slate-600 font-medium hover:bg-slate-200/55 hover:text-slate-900'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`h-[16px] w-[16px] shrink-0 ${
                            active ? 'text-emerald-600 stroke-[2.2]' : 'text-slate-400 stroke-[1.8]'
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.badge !== undefined && item.badge > 0 && (
                        <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-white text-[10px] font-bold tabular-nums shrink-0">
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
            className="w-full flex items-center gap-2.5 rounded-[9px] px-2.5 py-[7px] text-xs font-medium text-slate-600 hover:bg-red-50/80 hover:text-red-700 transition-colors cursor-pointer whitespace-nowrap group"
          >
            <LogOut className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-red-600 transition-colors" />
            <span>{t.auth.logout}</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-[232px]">
        {/* Sticky Translucent Liquid Glass Header (Compact macOS toolbar / iOS Nav Bar) */}
        <header className="no-print sticky top-0 z-20 min-h-[48px] lg:h-[52px] border-b border-slate-200/80 ck-glass-header px-2.5 sm:px-5 flex items-center justify-between gap-2 sm:gap-3 pt-safe">
          {/* Left: Mobile Back Arrow OR Brand */}
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 shrink-0">
            {showMobileBack && onGoBack ? (
              <button
                type="button"
                onClick={onGoBack}
                className="lg:hidden inline-flex items-center gap-0.5 -ml-1 px-1.5 py-1.5 min-h-[36px] rounded-lg text-emerald-700 hover:bg-emerald-50/70 active:opacity-70 text-xs font-semibold transition-colors cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4 shrink-0 stroke-[2.4]" />
                <span>{t.common.back}</span>
              </button>
            ) : (
              <div className="flex items-center gap-1.5 sm:gap-2 lg:hidden shrink-0">
                <BrandLogo size="sm" />
                <span className="text-[13px] sm:text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap">
                  {t.appName}
                </span>
              </div>
            )}

            {/* Desktop subtle back button when navigating to Libro Mayor from reports */}
            {canGoBack && onGoBack && (
              <button
                type="button"
                onClick={onGoBack}
                className="hidden lg:inline-flex items-center gap-1 rounded-lg border border-slate-200/90 bg-white/80 hover:bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:text-slate-900 transition-colors cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5 text-slate-500" />
                <span>{t.common.back}</span>
              </button>
            )}
          </div>

          {/* Right: Gestión + TC vigente + Sync */}
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0 text-[11px] sm:text-xs">
            {/* Gestión selector */}
            <div className="flex items-center gap-1.5">
              <span className="hidden md:inline text-slate-400 font-medium whitespace-nowrap">
                {t.header.gestion}
              </span>
              {sortedGestiones.length > 0 ? (
                <select
                  aria-label={t.header.gestion}
                  value={selectedGestion}
                  onChange={(e) => onSelectGestion(e.target.value)}
                  className="rounded-lg border border-slate-200/90 bg-white/90 hover:bg-white px-2 py-1 text-[11px] sm:text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:outline-none cursor-pointer shadow-[0_1px_1px_rgba(15,23,42,0.03)]"
                >
                  <option value={ALL_GESTIONES_ID}>{t.header.todasGestiones}</option>
                  {sortedGestiones.map((g) => (
                    <option key={g.id} value={g.id}>
                      {formatGestionLabel(g)}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="font-mono font-semibold text-slate-700 whitespace-nowrap">
                  {isAllGestiones(selectedGestion)
                    ? t.header.todasGestiones
                    : formatGestionLabel(selectedGestion) || t.header.sinGestion}
                </span>
              )}
            </div>

            <span className="h-3.5 w-px bg-slate-200/90" aria-hidden="true" />

            {/* TC vigente + Actualizar TC */}
            <div className="flex items-center gap-1.5 whitespace-nowrap">
              <div className="flex items-center gap-1">
                <span className="hidden sm:inline text-slate-400 font-medium">{t.header.tcVigente}</span>
                <span className="sm:hidden text-slate-400 font-medium">TC</span>
                <span className="font-mono font-semibold tabular-nums text-emerald-700">
                  {formattedTc}
                </span>
              </div>
              {onOpenTcModal && (
                <button
                  type="button"
                  onClick={onOpenTcModal}
                  aria-label={t.tc.actualizarTc}
                  title={t.tc.actualizarTc}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200/90 bg-white/90 hover:bg-emerald-50/60 hover:border-emerald-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:text-emerald-800 transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-[0_1px_1px_rgba(15,23,42,0.03)]"
                >
                  <RefreshCw className="h-3 w-3 text-emerald-600 shrink-0" />
                  <span className="hidden sm:inline">{t.tc.actualizarTc}</span>
                </button>
              )}
            </div>

            <SyncStatusIndicator syncState={syncState} onManualSync={onManualSync} />
          </div>
        </header>

        {/* Main Scrollable Viewport — generous desktop horizontal breathing room */}
        <main className="flex-1 w-full max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-7 py-4 sm:py-5 pb-24 lg:pb-8">
          {children}
        </main>
      </div>

      {/* iOS-style Liquid Glass Fixed Bottom Tab Bar (5 touch-friendly items) */}
      <nav
        aria-label={t.nav.principal}
        className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200/80 ck-glass-tabbar pb-safe shadow-[0_-4px_20px_rgba(15,23,42,0.04)]"
      >
        <div className="grid grid-cols-5 h-[54px] max-w-lg mx-auto">
          {primaryItems.map((item) => {
            const Icon = item.icon;
            const active = activeRoute === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors cursor-pointer ${
                  active ? 'text-emerald-600' : 'text-slate-500 active:text-slate-800'
                }`}
              >
                <Icon className={`h-[20px] w-[20px] ${active ? 'stroke-[2.25]' : 'stroke-[1.75]'}`} />
                <span
                  className={`text-[10px] leading-none truncate max-w-full px-1 ${
                    active ? 'font-semibold' : 'font-medium'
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
            className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors cursor-pointer ${
              isMasActive ? 'text-emerald-600' : 'text-slate-500 active:text-slate-800'
            }`}
          >
            <span className="relative">
              <MoreHorizontal
                className={`h-[20px] w-[20px] ${isMasActive ? 'stroke-[2.25]' : 'stroke-[1.75]'}`}
              />
              {pendingCount > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute -top-0.5 -right-1.5 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-white"
                />
              )}
            </span>
            <span className={`text-[10px] leading-none ${isMasActive ? 'font-semibold' : 'font-medium'}`}>
              {t.nav.mas}
            </span>
          </button>
        </div>
      </nav>
    </div>
  );
};
