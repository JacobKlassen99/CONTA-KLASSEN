import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, Laptop, Share, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useI18n } from '../i18n/I18nContext';
import { SettingsIconTile } from './ui/AppleUI';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'settings';
}

function detectPlatform(): 'ios' | 'android' | 'desktop' {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/i.test(ua)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'sidebar' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const { t } = useI18n();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const platform = useMemo(() => (isIOS ? 'ios' : detectPlatform()), [isIOS]);

  if (variant === 'settings') {
    const guides: Array<{
      id: 'ios' | 'android' | 'desktop';
      title: string;
      steps: string;
      icon: React.ComponentType<{ className?: string }>;
      tone: 'blue' | 'emerald' | 'slate';
    }> = [
      {
        id: 'ios',
        title: t.ajustes.installIphoneTitle,
        steps: t.ajustes.installIphoneSteps,
        icon: Share,
        tone: 'blue',
      },
      {
        id: 'android',
        title: t.ajustes.installAndroidTitle,
        steps: t.ajustes.installAndroidSteps,
        icon: Smartphone,
        tone: 'emerald',
      },
      {
        id: 'desktop',
        title: t.ajustes.installDesktopTitle,
        steps: t.ajustes.installDesktopSteps,
        icon: Laptop,
        tone: 'slate',
      },
    ];

    // Put the user's detected device first
    const orderedGuides = [...guides].sort((a, b) =>
      a.id === platform ? -1 : b.id === platform ? 1 : 0
    );

    return (
      <div className="space-y-4">
        {isInstalled ? (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3.5 flex items-center gap-3 text-xs text-emerald-900">
            <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
            <span className="font-semibold">{t.ajustes.instalada}</span>
          </div>
        ) : isInstallable ? (
          <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/40 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <p className="text-xs text-slate-700">{t.ajustes.instalacionDesc}</p>
            <button
              type="button"
              onClick={install}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-4 w-4 shrink-0" />
              <span>{t.pwa.install}</span>
            </button>
          </div>
        ) : null}

        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-1">
            {t.ajustes.installDeviceTitle}
          </p>
          <div className="rounded-2xl border border-slate-200/85 bg-white divide-y divide-slate-100 overflow-hidden">
            {orderedGuides.map((g) => {
              const isCurrent = g.id === platform;
              return (
                <div
                  key={g.id}
                  className={`px-4 py-3.5 flex items-start gap-3 ${
                    isCurrent ? 'bg-emerald-50/25' : 'bg-white'
                  }`}
                >
                  <SettingsIconTile icon={g.icon} tone={g.tone} />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-slate-900">{g.title}</p>
                    <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">{g.steps}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // Sidebar compact variant
  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="w-full flex items-center gap-2.5 rounded-[9px] border border-emerald-200/90 bg-emerald-50/75 px-2.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100/80 transition-colors whitespace-nowrap cursor-pointer"
      >
        <Download className="h-4 w-4 shrink-0 text-emerald-600" />
        <span>{t.pwa.install}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="w-full flex items-center gap-2.5 rounded-[9px] border border-slate-200/80 bg-white/80 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap cursor-pointer"
        >
          <Share className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{t.pwa.installIos}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4">
            <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
              <h3 className="text-base font-semibold text-slate-900">{t.pwa.iosTitle}</h3>
              <div className="mt-3 space-y-2 text-sm text-slate-600">
                <p>{t.pwa.iosStep1}</p>
                <p>{t.pwa.iosStep2}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-700 transition-colors cursor-pointer"
              >
                {t.pwa.close}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
