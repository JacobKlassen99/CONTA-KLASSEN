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
    desc: string;
    icon: React.ComponentType<{ className?: string }>;
    tone: IconTileTone;
    badge?: number;
  }> = [
    {
      route: 'mayor',
      label: t.nav.mayor,
      desc: t.mas.mayorDesc,
      icon: BookText,
      tone: 'emerald',
    },
    {
      route: 'cuentas',
      label: t.nav.cuentas,
      desc: t.mas.cuentasDesc,
      icon: FolderTree,
      tone: 'teal',
    },
    {
      route: 'conciliacion',
      label: t.nav.conciliacion,
      desc: t.mas.conciliacionDesc,
      icon: Building2,
      tone: 'blue',
    },
    {
      route: 'recurrentes',
      label: t.nav.recurrentes,
      desc: t.mas.recurrentesDesc,
      icon: Repeat,
      tone: 'indigo',
      badge: pendingCount,
    },
    {
      route: 'iglesia',
      label: t.nav.iglesia,
      desc: t.mas.iglesiaDesc,
      icon: HeartHandshake,
      tone: 'amber',
    },
    {
      route: 'reportes',
      label: t.nav.reportes,
      desc: t.mas.reportesDesc,
      icon: FileSpreadsheet,
      tone: 'violet',
    },
  ];

  return (
    <div className="space-y-5 max-w-2xl">
      <div className="px-0.5">
        <h1 className="text-xl sm:text-lg font-bold tracking-tight text-slate-900">
          {t.mas.title}
        </h1>
        <p className="text-xs text-slate-500 mt-0.5">{t.mas.subtitle}</p>
      </div>

      {/* Accounting Modules Group */}
      <div className="rounded-2xl border border-slate-200/80 bg-white divide-y divide-slate-100 overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
        {accountingItems.map((item) => (
          <button
            key={item.route}
            type="button"
            onClick={() => onNavigate(item.route)}
            className="w-full min-h-[56px] px-4 py-3 flex items-center gap-3.5 text-left hover:bg-slate-50/80 active:bg-slate-100/80 transition-colors cursor-pointer"
          >
            <SettingsIconTile icon={item.icon} tone={item.tone} />
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-semibold text-slate-900 truncate">{item.label}</p>
              <p className="text-[11.5px] text-slate-500 mt-0.5 line-clamp-1">{item.desc}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {item.badge !== undefined && item.badge > 0 && (
                <span className="inline-flex items-center justify-center min-w-[20px] h-[20px] px-1.5 rounded-full bg-amber-500 text-white text-[11px] font-bold tabular-nums">
                  {item.badge}
                </span>
              )}
              <ChevronRight className="h-4 w-4 text-slate-300" />
            </div>
          </button>
        ))}
      </div>

      {/* Settings Group */}
      <div className="rounded-2xl border border-slate-200/80 bg-white overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
        <button
          type="button"
          onClick={() => onNavigate('ajustes')}
          className="w-full min-h-[56px] px-4 py-3 flex items-center gap-3.5 text-left hover:bg-slate-50/80 active:bg-slate-100/80 transition-colors cursor-pointer"
        >
          <SettingsIconTile icon={Settings} tone="slate" />
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-semibold text-slate-900">{t.nav.ajustes}</p>
            <p className="text-[11.5px] text-slate-500 mt-0.5 line-clamp-1">{t.mas.ajustesDesc}</p>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-300 shrink-0" />
        </button>
      </div>

      {/* Separated Logout Action */}
      <div className="rounded-2xl border border-slate-200/80 bg-white overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
        <button
          type="button"
          onClick={onLogout}
          className="w-full min-h-[50px] px-4 py-3 flex items-center gap-3.5 text-left text-red-600 hover:bg-red-50/60 active:bg-red-50 transition-colors cursor-pointer"
        >
          <SettingsIconTile icon={LogOut} tone="rose" />
          <span className="text-[14px] font-medium">{t.auth.logout}</span>
        </button>
      </div>
    </div>
  );
};
