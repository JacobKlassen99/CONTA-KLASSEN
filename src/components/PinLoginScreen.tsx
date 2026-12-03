import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Delete, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useI18n } from '../i18n/I18nContext';
import { BrandLogo } from './BrandLogo';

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
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setError(initialError);
  }, [initialError]);

  const missingApiKey = health.code === 'MISSING_API_KEY';
  const missingGasUrl = health.code === 'MISSING_GAS_URL';
  const isConfigMissing = (missingApiKey || missingGasUrl) && !hasLocalVault;
  // Never block PIN entry while health checks run if local encrypted vault exists!
  const formBlocked = submitting || isConfigMissing;

  const appendDigit = (digit: string) => {
    if (formBlocked) return;
    setError(null);
    setPin((prev) => `${prev}${digit}`);
  };

  const removeLastDigit = () => {
    if (formBlocked) return;
    setError(null);
    setPin((prev) => prev.slice(0, -1));
  };

  const clearPin = () => {
    if (formBlocked) return;
    setError(null);
    setPin('');
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isConfigMissing) return;
    if (!pin.trim()) {
      setError(t.auth.emptyPinError);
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

  const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

  return (
    <div className="min-h-screen bg-white flex flex-col justify-between px-4 py-6 sm:px-6">
      {/* Top minimal bar with language switch */}
      <div className="w-full max-w-5xl mx-auto flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <BrandLogo size="sm" />
          <span className="text-sm font-bold tracking-tight text-slate-900">{t.appName}</span>
        </div>
        <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setLang('es')}
            className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
              lang === 'es' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            ES
          </button>
          <button
            type="button"
            onClick={() => setLang('de')}
            className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
              lang === 'de' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            DE
          </button>
        </div>
      </div>

      {/* Main PIN card */}
      <main className="w-full max-w-sm mx-auto my-auto py-8">
        <div className="flex flex-col items-center text-center mb-6">
          <BrandLogo size="lg" />
          <h1 className="mt-4 text-xl font-bold tracking-tight text-slate-900">{t.appName}</h1>
          <p className="mt-1 text-xs text-slate-500">{t.auth.subtitle}</p>
        </div>

        <form onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="relative">
            <label htmlFor="ck-pin-input" className="sr-only">
              {t.auth.title}
            </label>
            <div className="flex items-center rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 focus-within:border-emerald-600 focus-within:bg-white transition-colors">
              <Lock className="h-4 w-4 text-slate-400 shrink-0 mr-2.5" />
              <input
                ref={inputRef}
                id="ck-pin-input"
                type="password"
                inputMode="numeric"
                autoComplete="current-password"
                value={pin}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/\D/g, '');
                  setError(null);
                  setPin(cleaned);
                }}
                placeholder={t.auth.pinPlaceholder}
                className="w-full bg-transparent text-center font-mono text-lg tracking-[0.35em] text-slate-900 placeholder:tracking-normal placeholder:font-sans placeholder:text-sm placeholder:text-slate-400 focus:outline-none disabled:opacity-50"
                disabled={formBlocked}
              />
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-3 rounded-lg border border-red-200 bg-red-50/80 px-3 py-2 text-xs text-red-700"
            >
              {error}
            </div>
          )}

          {/* Tactile numeric keypad */}
          <div className="mt-4 grid grid-cols-3 gap-2">
            {digits.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => appendDigit(d)}
                disabled={formBlocked}
                className="h-12 rounded-xl border border-slate-200 bg-white text-base font-semibold font-mono text-slate-900 hover:bg-slate-50 active:bg-emerald-50 active:border-emerald-300 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {d}
              </button>
            ))}
            <button
              type="button"
              onClick={clearPin}
              disabled={formBlocked || pin.length === 0}
              className="h-12 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-40"
            >
              {t.auth.clear}
            </button>
            <button
              type="button"
              onClick={() => appendDigit('0')}
              disabled={formBlocked}
              className="h-12 rounded-xl border border-slate-200 bg-white text-base font-semibold font-mono text-slate-900 hover:bg-slate-50 active:bg-emerald-50 active:border-emerald-300 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              0
            </button>
            <button
              type="button"
              onClick={removeLastDigit}
              disabled={formBlocked || pin.length === 0}
              aria-label={t.auth.deleteDigit}
              className="h-12 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-40"
            >
              <Delete className="h-4 w-4" />
            </button>
          </div>

          <button
            type="submit"
            disabled={formBlocked || pin.length === 0}
            className="mt-4 w-full h-11 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 active:scale-[0.99] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <span>{submitting ? t.auth.verifying : t.auth.submit}</span>
            {!submitting && <ArrowRight className="h-4 w-4" />}
          </button>
        </form>

        {/* Local offline unlock notice OR backend health status */}
        {!isOnline && hasLocalVault ? (
          <div className="mt-4 flex items-center gap-2 px-1 text-[11px] text-slate-600">
            <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>{t.auth.offlineVaultReady}</span>
          </div>
        ) : isConfigMissing ? (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-left">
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
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-950 hover:bg-amber-50 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${health.checking ? 'animate-spin' : ''}`} />
              <span>{health.checking ? t.auth.verifyingConnection : t.auth.verifyConnection}</span>
            </button>
          </div>
        ) : (
          <div className="mt-4 flex items-center justify-between gap-2 px-1 text-[11px] text-slate-500">
            <div className="flex items-center gap-1.5 min-w-0">
              {health.ok && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />}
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
              className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:text-emerald-800 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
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
