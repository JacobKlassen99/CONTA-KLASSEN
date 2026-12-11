import React from 'react';
import {
  BookText,
  Building2,
  ChevronRight,
  FileSpreadsheet,
  FolderTree,
  HeartHandshake,
  LogOut,
  Repeat,
  Settings,
} from 'lucide-react';
import { SettingsIconTile, type IconTileTone } from '../components/ui/AppleUI';
import { useI18n } from '../i18n/I18nContext';
import type { NavRoute } from '../types/accounting';

interface MasViewProps {
  onNavigate: (route: NavRoute) => void;
  onLogout: () => void;
  pendingCount?: number;
}

export const MasView: React.FC<MasViewProps> = ({ onNavigate, onLogout, pendingCount = 0 }) => {
  const { t } = useI18n();

  const accountingItems: Array<{
    route: NavRoute;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    tone: IconTileTone;
    badge?: number;
  }> = [
    {
      route: 'mayor',
      label: t.nav.mayor,
      icon: BookText,
      tone: 'emerald',
    },
    {
      route: 'cuentas',
      label: t.nav.cuentas,
      icon: FolderTree,
      tone: 'teal',
    },
    {
      route: 'conciliacion',
      label: t.nav.conciliacion,
      icon: Building2,
      tone: 'blue',
    },
    {
      route: 'recurrentes',
      label: t.nav.recurrentes,
      icon: Repeat,
      tone: 'violet',
      badge: pendingCount,
    },
    {
      route: 'iglesia',
      label: t.nav.iglesia,
      icon: HeartHandshake,
      tone: 'orange',
    },
    {
      route: 'reportes',
      label: t.nav.reportes,
      icon: FileSpreadsheet,
      tone: 'greenDark',
    },
  ];

  return (
    <div className="space-y-4 max-w-xl">
      <div className="px-0.5">
        <h1 className="text-[22px] sm:text-xl font-bold tracking-tight text-slate-900">
          {t.mas.title}
        </h1>
      </div>

      {/* Accounting Modules Group — clean compact iOS list, no subtitles or descriptions */}
      <div className="rounded-[20px] ck-surface divide-y divide-slate-100 overflow-hidden">
        {accountingItems.map((item) => (
          <button
            key={item.route}
            type="button"
            onClick={() => onNavigate(item.route)}
            className="w-full min-h-[52px] px-4 py-3 flex items-center gap-3.5 text-left hover:bg-slate-50/90 active:bg-slate-100/90 transition-colors cursor-pointer"
          >
            <SettingsIconTile icon={item.icon} tone={item.tone} />
            <span className="min-w-0 flex-1 text-[15px] font-semibold text-slate-900 truncate">
              {item.label}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              {item.badge !== undefined && item.badge > 0 && (
                <span className="inline-flex items-center justify-center min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#E89B19] text-white text-[11px] font-bold tabular-nums">
                  {item.badge}
                </span>
              )}
              <ChevronRight className="h-4 w-4 text-slate-300" />
            </div>
          </button>
        ))}
      </div>

      {/* Settings — visually separated group */}
      <div className="rounded-[20px] ck-surface overflow-hidden">
        <button
          type="button"
          onClick={() => onNavigate('ajustes')}
          className="w-full min-h-[52px] px-4 py-3 flex items-center gap-3.5 text-left hover:bg-slate-50/90 active:bg-slate-100/90 transition-colors cursor-pointer"
        >
          <SettingsIconTile icon={Settings} tone="slate" />
          <span className="min-w-0 flex-1 text-[15px] font-semibold text-slate-900 truncate">
            {t.nav.ajustes}
          </span>
          <ChevronRight className="h-4 w-4 text-slate-300 shrink-0" />
        </button>
      </div>

      {/* Separated Logout Action */}
      <div className="rounded-[20px] ck-surface overflow-hidden">
        <button
          type="button"
          onClick={onLogout}
          className="w-full min-h-[52px] px-4 py-3 flex items-center gap-3.5 text-left text-[#DC4545] hover:bg-red-50/70 active:bg-red-50 transition-colors cursor-pointer"
        >
          <SettingsIconTile icon={LogOut} tone="red" />
          <span className="text-[15px] font-semibold">{t.auth.logout}</span>
        </button>
      </div>
    </div>
  );
};
