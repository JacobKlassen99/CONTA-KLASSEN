import React from 'react';
import {
  BarChart3,
  BookOpen,
  BookText,
  Building2,
  FileSpreadsheet,
  FolderTree,
  HeartHandshake,
  Home,
  LogOut,
  MoreHorizontal,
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
  onNavigate: (route: NavRoute) => void;
  gestiones: GestionItem[];
  selectedGestion: string;
  onSelectGestion: (gestion: string) => void;
  tc: ExchangeRateInfo | null;
  syncState: SyncStatusSnapshot;
  onManualSync: () => void;
  onLogout: () => void;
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

export const AppShell: React.FC<AppShellProps> = ({
  activeRoute,
  onNavigate,
  gestiones,
  selectedGestion,
  onSelectGestion,
  tc,
  syncState,
  onManualSync,
  onLogout,
  children,
}) => {
  const { t, lang } = useI18n();

  const primaryItems: Array<{ id: NavRoute; label: string; mobileLabel: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'inicio', label: t.nav.inicio, mobileLabel: t.nav.inicio, icon: Home },
    { id: 'diario', label: t.nav.diario, mobileLabel: t.nav.diarioShort, icon: BookOpen },
    { id: 'resultados', label: t.nav.resultados, mobileLabel: t.nav.resultadosShort, icon: BarChart3 },
    { id: 'balance', label: t.nav.balance, mobileLabel: t.nav.balanceShort, icon: Scale },
  ];

  const moduleItems: Array<{ id: NavRoute; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'mayor', label: t.nav.mayor, icon: BookText },
    { id: 'cuentas', label: t.nav.cuentas, icon: FolderTree },
    { id: 'iglesia', label: t.nav.iglesia, icon: HeartHandshake },
    { id: 'conciliacion', label: t.nav.conciliacion, icon: Building2 },
    { id: 'recurrentes', label: t.nav.recurrentes, icon: Repeat },
    { id: 'reportes', label: t.nav.reportes, icon: FileSpreadsheet },
    { id: 'ajustes', label: t.nav.ajustes, icon: Settings },
  ];

  const isMasActive = MAS_SUBROUTES.includes(activeRoute);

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
    <div className="min-h-screen bg-white text-slate-900 flex flex-col lg:flex-row">
      {/* Desktop Fixed Sidebar */}
      <aside className="no-print hidden lg:flex lg:flex-col lg:w-60 lg:fixed lg:inset-y-0 lg:left-0 border-r border-slate-200 bg-white z-30">
        <div className="h-14 px-4 flex items-center gap-2.5 border-b border-slate-200 shrink-0">
          <BrandLogo size="md" />
          <span className="text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap">
            {t.appName}
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5" aria-label={t.nav.principal}>
          <div>
            <p className="px-2.5 mb-1.5 text-[11px] font-semibold text-slate-400">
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
                      className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-emerald-50 text-emerald-800 font-semibold'
                          : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-emerald-600' : 'text-slate-400'}`} />
                      <span className="truncate">{item.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="border-t border-slate-100 pt-4">
            <p className="px-2.5 mb-1.5 text-[11px] font-semibold text-slate-400">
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
                      className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-emerald-50 text-emerald-800 font-semibold'
                          : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-emerald-600' : 'text-slate-400'}`} />
                      <span className="truncate">{item.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </nav>

        <div className="border-t border-slate-200 p-2.5 space-y-1.5 shrink-0">
          <PWAInstallButton variant="sidebar" />
          <button
            type="button"
            onClick={onLogout}
            className="w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer whitespace-nowrap"
          >
            <LogOut className="h-4 w-4 shrink-0 text-slate-400" />
            <span>{t.auth.logout}</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-60">
        {/* Sticky Compact Header */}
        <header className="no-print sticky top-0 z-20 h-13 lg:h-14 border-b border-slate-200 bg-white/95 backdrop-blur-sm px-2.5 sm:px-5 flex items-center justify-between gap-2 sm:gap-3 pt-safe">
          {/* App Name — always shown in full */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <div className="lg:hidden shrink-0">
              <BrandLogo size="sm" />
            </div>
            <span className="text-[13px] sm:text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
              {t.appName}
            </span>
          </div>

          {/* Gestión + TC vigente */}
          <div className="flex items-center gap-1.5 sm:gap-3.5 shrink-0 text-[11px] sm:text-xs">
            {/* Gestión selector */}
            <div className="flex items-center gap-1.5">
              <span className="hidden md:inline text-slate-400 whitespace-nowrap">{t.header.gestion}</span>
              {sortedGestiones.length > 0 ? (
                <select
                  aria-label={t.header.gestion}
                  value={selectedGestion}
                  onChange={(e) => onSelectGestion(e.target.value)}
                  className="rounded-md border border-slate-200 bg-white px-1.5 sm:px-2 py-0.5 sm:py-1 text-[11px] sm:text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:outline-none cursor-pointer"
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

            <span className="h-3.5 w-px bg-slate-200" aria-hidden="true" />

            {/* TC vigente */}
            <div className="flex items-center gap-1 whitespace-nowrap">
              <span className="hidden sm:inline text-slate-400">{t.header.tcVigente}</span>
              <span className="sm:hidden text-slate-400">TC</span>
              <span className="font-mono font-semibold tabular-nums text-emerald-700">
                {formattedTc}
              </span>
            </div>

            <SyncStatusIndicator syncState={syncState} onManualSync={onManualSync} />
          </div>
        </header>

        {/* Main Scrollable Viewport */}
        <main className="flex-1 w-full max-w-[1360px] mx-auto px-3 sm:px-6 py-4 sm:py-6 pb-20 lg:pb-8">
          {children}
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation (5 items) */}
      <nav
        aria-label={t.nav.principal}
        className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-sm pb-safe"
      >
        <div className="grid grid-cols-5 h-14">
          {primaryItems.map((item) => {
            const Icon = item.icon;
            const active = activeRoute === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors cursor-pointer ${
                  active ? 'text-emerald-700' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className={`h-[18px] w-[18px] ${active ? 'stroke-[2.3]' : 'stroke-[1.8]'}`} />
                <span className={`text-[10px] leading-none truncate max-w-full px-1 ${active ? 'font-semibold' : 'font-medium'}`}>
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => onNavigate('mas')}
            className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors cursor-pointer ${
              isMasActive ? 'text-emerald-700' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <MoreHorizontal className={`h-[18px] w-[18px] ${isMasActive ? 'stroke-[2.3]' : 'stroke-[1.8]'}`} />
            <span className={`text-[10px] leading-none ${isMasActive ? 'font-semibold' : 'font-medium'}`}>
              {t.nav.mas}
            </span>
          </button>
        </div>
      </nav>
    </div>
  );
};
