import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, CheckCircle2, Eye, EyeOff, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useI18n } from '../i18n/I18nContext';
import { BrandLogo } from './BrandLogo';
import { LanguageFlag } from './ui/AppleUI';

export interface BackendHealthState {
  checked: boolean;
  ok: boolean;
  checking: boolean;
  version: string | null;
  code?: string;
  error?: string | null;
}

interface PinLoginScreenProps {
  onSubmitPin: (pin: string) => Promise<{ ok: boolean; error?: string; code?: string }>;
  health: BackendHealthState;
  hasLocalVault: boolean;
  initialError: string | null;
  onCheckHealth: () => void;
}

export const PinLoginScreen: React.FC<PinLoginScreenProps> = ({
  onSubmitPin,
  health,
  hasLocalVault,
  initialError,
  onCheckHealth,
}) => {
  const { t, lang, setLang } = useI18n();
  const isOnline = useOnlineStatus();
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setError(initialError);
  }, [initialError]);

  const missingApiKey = health.code === 'MISSING_API_KEY';
  const missingGasUrl = health.code === 'MISSING_GAS_URL';
  const isConfigMissing = (missingApiKey || missingGasUrl) && !hasLocalVault;
  // Never block PIN entry while health checks run if local encrypted vault exists
  const formBlocked = submitting || isConfigMissing;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isConfigMissing) return;
    if (!pin.trim()) {
      setError(t.auth.emptyPinError);
      inputRef.current?.focus();
      return;
    }
    setSubmitting(true);
    setError(null);
    const result = await onSubmitPin(pin);
    setSubmitting(false);
    if (!result.ok) {
      setError(result.error || t.common.errorTitle);
      setPin('');
      inputRef.current?.focus();
    }
  };

  return (
    <div className="h-dvh overflow-y-auto overscroll-y-contain bg-[#F3F6F5] flex flex-col justify-between px-4 py-5 sm:px-6 pt-safe pb-safe">
      {/* Top minimal bar with Brand and Flag language switch */}
      <header className="w-full max-w-5xl mx-auto flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <BrandLogo size="sm" />
          <span className="text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap truncate">
            {t.appName}
          </span>
        </div>
        <div className="inline-flex items-center rounded-[12px] border border-slate-200/90 bg-white/95 p-0.5 text-xs shrink-0 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          {(
            [
              { code: 'es' as const, label: t.ajustes.espanol },
              { code: 'de' as const, label: t.ajustes.aleman },
            ] as const
          ).map((opt) => {
            const active = lang === opt.code;
            return (
              <button
                key={opt.code}
                type="button"
                onClick={() => setLang(opt.code)}
                aria-pressed={active}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[32px] rounded-[9px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#E5F5ED] text-[#006B52]'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                <LanguageFlag lang={opt.code} size="sm" />
                <span className="hidden min-[370px]:inline">{opt.label}</span>
                {active && <Check className="h-3.5 w-3.5 text-[#009B70] stroke-[2.6] shrink-0" />}
              </button>
            );
          })}
        </div>
      </header>

      {/* Compact minimalist iOS-style PIN card */}
      <main className="w-full max-w-[368px] mx-auto my-auto py-8">
        <div className="flex flex-col items-center text-center mb-6">
          <BrandLogo size="lg" />
          <h1 className="mt-4 text-[22px] font-bold tracking-tight text-slate-900">{t.appName}</h1>
          <p className="mt-1.5 text-[12.5px] text-slate-500 max-w-[290px] leading-relaxed">
            {t.auth.subtitle}
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="rounded-[24px] ck-surface p-5 sm:p-6"
        >
          <div>
            <label htmlFor="ck-pin-input" className="sr-only">
              {t.auth.title}
            </label>
            <div className="flex items-center rounded-2xl border border-slate-200/90 bg-[#F7FAF8] pl-3.5 pr-1.5 py-1.5 focus-within:border-[#009B70] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#009B70]/15 transition-all">
              <Lock className="h-4 w-4 text-slate-400 shrink-0 mr-2.5" />
              <input
                ref={inputRef}
                id="ck-pin-input"
                type={showPin ? 'text' : 'password'}
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="current-password"
                autoFocus
                value={pin}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/\D/g, '');
                  setError(null);
                  setPin(cleaned);
                }}
                placeholder={t.auth.pinPlaceholder}
                className="w-full min-h-[40px] bg-transparent text-center text-lg font-semibold tabular-nums tracking-[0.28em] text-slate-900 placeholder:tracking-normal placeholder:font-normal placeholder:text-sm placeholder:text-slate-400 focus:outline-none disabled:opacity-50"
                disabled={formBlocked}
              />
              <button
                type="button"
                onClick={() => setShowPin((prev) => !prev)}
                disabled={formBlocked}
                aria-label={showPin ? t.auth.hidePin : t.auth.showPin}
                title={showPin ? t.auth.hidePin : t.auth.showPin}
                className="h-9 w-9 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100/80 transition-colors cursor-pointer shrink-0 disabled:opacity-40"
              >
                {showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-3 rounded-xl border border-[#DC4545]/25 bg-[#DC4545]/8 px-3 py-2 text-xs font-medium text-[#B83232] text-center"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={formBlocked || pin.length === 0}
            className="mt-4 w-full min-h-[46px] rounded-2xl bg-[#009B70] text-white text-sm font-semibold hover:bg-[#006B52] active:scale-[0.99] transition-all flex items-center justify-center gap-2 cursor-pointer shadow-[0_6px_16px_-4px_rgba(0,155,112,0.42)] disabled:opacity-50 disabled:shadow-none disabled:cursor-not-allowed whitespace-nowrap"
          >
            <span>{submitting ? t.auth.verifying : t.auth.submit}</span>
            {!submitting && <ArrowRight className="h-4 w-4" />}
          </button>
        </form>

        {/* Connection / Local vault status */}
        {!isOnline && hasLocalVault ? (
          <div className="mt-4 flex items-center justify-center gap-2 px-2 text-[11.5px] text-slate-600 text-center">
            <ShieldCheck className="h-4 w-4 text-[#009B70] shrink-0" />
            <span>{t.auth.offlineVaultReady}</span>
          </div>
        ) : isConfigMissing ? (
          <div className="mt-4 rounded-2xl border border-[#E89B19]/35 bg-[#E89B19]/10 p-4 text-left">
            <p className="text-xs font-semibold text-amber-950">
              {missingApiKey ? t.auth.missingApiKeyTitle : t.auth.missingGasUrlTitle}
            </p>
            <p className="mt-1 text-xs text-amber-900/90 leading-relaxed">
              {missingApiKey ? t.auth.missingApiKeyHelp : t.auth.missingGasUrlHelp}
            </p>
            <button
              type="button"
              onClick={onCheckHealth}
              disabled={health.checking}
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-[#E89B19]/40 bg-white px-3 py-1.5 min-h-[36px] text-xs font-semibold text-amber-950 hover:bg-amber-50 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${health.checking ? 'animate-spin' : ''}`} />
              <span>{health.checking ? t.auth.verifyingConnection : t.auth.verifyConnection}</span>
            </button>
          </div>
        ) : (
          <div className="mt-4 flex items-center justify-between gap-2 px-1 text-[11.5px] text-slate-500">
            <div className="flex items-center gap-1.5 min-w-0">
              {health.ok && <CheckCircle2 className="h-3.5 w-3.5 text-[#009B70] shrink-0" />}
              <span className="truncate">
                {health.checking
                  ? t.auth.verifyingConnection
                  : health.ok
                    ? `${t.auth.connectionVerified}${health.version ? ` · v${health.version}` : ''}`
                    : health.error || t.common.errorTitle}
              </span>
            </div>
            <button
              type="button"
              onClick={onCheckHealth}
              disabled={health.checking}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 -mr-2 min-h-[34px] font-semibold text-[#006B52] hover:bg-[#E5F5ED]/70 hover:text-[#009B70] whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${health.checking ? 'animate-spin' : ''}`} />
              <span>{t.auth.verifyConnection}</span>
            </button>
          </div>
        )}
      </main>

      <footer className="text-center text-[11px] text-slate-400">
        {t.appName} · Bs / USD
      </footer>
    </div>
  );
};
