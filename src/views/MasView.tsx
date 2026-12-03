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
import { PWAInstallButton } from '../components/PWAInstallButton';
import { useI18n } from '../i18n/I18nContext';
import type { NavRoute } from '../types/accounting';

interface MasViewProps {
  onNavigate: (route: NavRoute) => void;
  onLogout: () => void;
}

export const MasView: React.FC<MasViewProps> = ({ onNavigate, onLogout }) => {
  const { t } = useI18n();

  const items: Array<{
    id: NavRoute;
    title: string;
    desc: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'mayor', title: t.nav.mayor, desc: t.mas.mayorDesc, icon: BookText },
    { id: 'cuentas', title: t.nav.cuentas, desc: t.mas.cuentasDesc, icon: FolderTree },
    { id: 'iglesia', title: t.nav.iglesia, desc: t.mas.iglesiaDesc, icon: HeartHandshake },
    { id: 'conciliacion', title: t.nav.conciliacion, desc: t.mas.conciliacionDesc, icon: Building2 },
    { id: 'recurrentes', title: t.nav.recurrentes, desc: t.mas.recurrentesDesc, icon: Repeat },
    { id: 'reportes', title: t.nav.reportes, desc: t.mas.reportesDesc, icon: FileSpreadsheet },
    { id: 'ajustes', title: t.nav.ajustes, desc: t.mas.ajustesDesc, icon: Settings },
  ];

  return (
    <div className="max-w-2xl space-y-5">
      <div>
        <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">{t.mas.title}</h1>
        <p className="mt-0.5 text-xs text-slate-500">{t.mas.subtitle}</p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className="w-full px-4 py-3 min-h-[54px] flex items-center justify-between gap-3 text-left hover:bg-slate-50 active:bg-emerald-50/40 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-9 w-9 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center text-emerald-700 shrink-0">
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-slate-900 truncate">{item.title}</p>
                  <p className="text-[11px] text-slate-500 truncate">{item.desc}</p>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
            </button>
          );
        })}
      </div>

      <div className="space-y-2 lg:hidden">
        <PWAInstallButton variant="sidebar" />
        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 min-h-[44px] text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
        >
          <LogOut className="h-4 w-4 text-slate-500" />
          <span>{t.auth.logout}</span>
        </button>
      </div>
    </div>
  );
};
