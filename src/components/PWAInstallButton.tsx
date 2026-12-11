import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Laptop,
  MonitorDown,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
  type LucideIcon,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useI18n } from '../i18n/I18nContext';
import { BrandLogo } from './BrandLogo';
import { AdaptiveModal, LiquidGlassIcon, type LiquidGlassTone } from './ui/AppleUI';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'settings';
}

type DevicePlatform = 'ios' | 'android' | 'desktop';

interface VisualStep {
  icon: LucideIcon;
  tone: LiquidGlassTone;
  text: string;
}

interface DeviceGuide {
  id: DevicePlatform;
  title: string;
  deviceIcon: LucideIcon;
  deviceTone: LiquidGlassTone;
  steps: VisualStep[];
}

function detectPlatform(): DevicePlatform {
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
  const [showOtherDevices, setShowOtherDevices] = useState(false);
  const platform = useMemo<DevicePlatform>(() => (isIOS ? 'ios' : detectPlatform()), [isIOS]);

  const guides = useMemo<DeviceGuide[]>(
    () => [
      {
        id: 'ios',
        title: t.ajustes.installIphoneTitle,
        deviceIcon: Share,
        deviceTone: 'blue',
        steps: [
          { icon: Share, tone: 'blue', text: t.pwa.pasoCompartir },
          { icon: PlusSquare, tone: 'emerald', text: t.pwa.pasoAgregarInicio },
        ],
      },
      {
        id: 'android',
        title: t.ajustes.installAndroidTitle,
        deviceIcon: Smartphone,
        deviceTone: 'emerald',
        steps: [
          { icon: MoreVertical, tone: 'slate', text: t.pwa.pasoMenuChrome },
          { icon: Download, tone: 'emerald', text: t.pwa.pasoInstalarApp },
        ],
      },
      {
        id: 'desktop',
        title: t.ajustes.installDesktopTitle,
        deviceIcon: Laptop,
        deviceTone: 'indigo',
        steps: [
          { icon: MonitorDown, tone: 'blue', text: t.pwa.pasoBarraDir },
          { icon: Check, tone: 'emerald', text: t.pwa.pasoConfirmarDesktop },
        ],
      },
    ],
    [t]
  );

  if (variant === 'settings') {
    const currentGuide = guides.find((g) => g.id === platform) || guides[0];
    const otherGuides = guides.filter((g) => g.id !== currentGuide.id);

    return (
      <div className="space-y-4">
        {/* Brand Identity + Verified Installed Status (ONLY when isInstalled === true) */}
        <div className="rounded-[20px] ck-surface p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              <BrandLogo size="lg" />
              <div className="min-w-0">
                <p className="text-[17px] font-bold tracking-tight text-slate-900 truncate">
                  CONTA KLASSEN
                </p>
                <p className="text-[13px] text-slate-500">
                  {currentGuide.title} · {t.pwa.dispositivoActual}
                </p>
              </div>
            </div>

            {isInstalled && (
              <span
                data-ck-pwa-installed="true"
                className="inline-flex items-center gap-1.5 rounded-full border border-[#009B70]/25 bg-[#E5F5ED] px-3 py-1 text-[12.5px] font-semibold text-[#006B52] shrink-0"
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-[#009B70]" />
                <span>{t.pwa.estadoInstaladaBadge}</span>
              </span>
            )}
          </div>

          {!isInstalled && isInstallable && (
            <button
              type="button"
              onClick={install}
              className="w-full inline-flex items-center justify-center gap-2 rounded-[14px] bg-[#009B70] hover:bg-[#006B52] active:scale-[0.99] px-4 py-3 min-h-[46px] text-[15px] font-semibold text-white shadow-xs transition-all cursor-pointer"
            >
              <Download className="h-4.5 w-4.5 shrink-0" />
              <span>{t.pwa.install}</span>
            </button>
          )}
        </div>

        {/* Detected Current Device Visual Steps ONLY */}
        <div className="space-y-2">
          <p className="text-[12px] font-semibold uppercase tracking-wider text-slate-500 px-1">
            {currentGuide.title}
          </p>
          <div className="rounded-[20px] ck-surface divide-y divide-slate-100 overflow-hidden">
            {currentGuide.steps.map((step, idx) => (
              <div
                key={idx}
                className="px-4 py-3.5 flex items-center gap-3.5 bg-white"
              >
                <LiquidGlassIcon icon={step.icon} tone={step.tone} size="md" />
                <span className="text-[14.5px] font-medium text-slate-800 leading-snug">
                  {step.text}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Collapsible Other Devices Section */}
        <div className="rounded-[20px] ck-surface overflow-hidden">
          <button
            type="button"
            onClick={() => setShowOtherDevices((v) => !v)}
            aria-expanded={showOtherDevices}
            className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 text-left bg-white hover:bg-slate-50 active:bg-slate-100/80 transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-3 min-w-0">
              <LiquidGlassIcon icon={Smartphone} tone="slate" size="sm" />
              <span className="text-[14.5px] font-semibold text-slate-800 truncate">
                {t.pwa.otrosDispositivos}
              </span>
            </span>
            {showOtherDevices ? (
              <ChevronUp className="h-4 w-4 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" />
            )}
          </button>

          {showOtherDevices && (
            <div className="border-t border-slate-100 divide-y divide-slate-100 bg-[#FAFCFB]">
              {otherGuides.map((g) => (
                <div key={g.id} className="px-4 py-3.5 space-y-2.5">
                  <div className="flex items-center gap-2.5">
                    <LiquidGlassIcon icon={g.deviceIcon} tone={g.deviceTone} size="xs" />
                    <span className="text-[13.5px] font-semibold text-slate-900">{g.title}</span>
                  </div>
                  <div className="space-y-2 pl-1">
                    {g.steps.map((step, sIdx) => (
                      <div key={sIdx} className="flex items-center gap-2.5 text-[13.5px] text-slate-600">
                        <LiquidGlassIcon icon={step.icon} tone={step.tone} size="xs" />
                        <span>{step.text}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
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
        className="w-full flex items-center gap-2.5 rounded-[11px] border border-[#009B70]/25 bg-[#E5F5ED]/75 px-2.5 py-2 text-[12.5px] font-semibold text-[#006B52] hover:bg-[#E5F5ED] transition-colors whitespace-nowrap cursor-pointer"
      >
        <LiquidGlassIcon icon={Download} tone="emerald" size="xs" />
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
          className="w-full flex items-center gap-2.5 rounded-[11px] border border-slate-200/80 bg-white/90 px-2.5 py-2 text-[12.5px] font-semibold text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap cursor-pointer"
        >
          <LiquidGlassIcon icon={Share} tone="blue" size="xs" />
          <span>{t.pwa.installIos}</span>
        </button>

        <AdaptiveModal
          open={showIOSGuide}
          onClose={() => setShowIOSGuide(false)}
          title={t.pwa.iosTitle}
          headerIcon={<LiquidGlassIcon icon={Share} tone="blue" size="md" />}
          maxWidthClass="max-w-sm"
        >
          <div className="space-y-4">
            <div className="rounded-[16px] border border-slate-200/80 bg-white divide-y divide-slate-100 overflow-hidden">
              <div className="px-3.5 py-3 flex items-center gap-3">
                <LiquidGlassIcon icon={Share} tone="blue" size="sm" />
                <span className="text-[14px] text-slate-800 font-medium">{t.pwa.pasoCompartir}</span>
              </div>
              <div className="px-3.5 py-3 flex items-center gap-3">
                <LiquidGlassIcon icon={PlusSquare} tone="emerald" size="sm" />
                <span className="text-[14px] text-slate-800 font-medium">{t.pwa.pasoAgregarInicio}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full rounded-[14px] bg-[#009B70] hover:bg-[#006B52] px-4 py-3 min-h-[44px] text-[14.5px] font-semibold text-white transition-colors cursor-pointer"
            >
              {t.pwa.close}
            </button>
          </div>
        </AdaptiveModal>
      </>
    );
  }

  return null;
};
