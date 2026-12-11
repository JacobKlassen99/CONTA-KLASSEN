import React from 'react';
import { AlertCircle, LogOut, RefreshCw } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import type { SyncStatusSnapshot } from '../local/syncEngine';
import { BrandLogo } from './BrandLogo';

interface InitialSyncScreenProps {
  syncState: SyncStatusSnapshot;
  onRetry: () => void;
  onLogout: () => void;
}

export const InitialSyncScreen: React.FC<InitialSyncScreenProps> = ({
  syncState,
  onRetry,
  onLogout,
}) => {
  const { t } = useI18n();
  const progress = syncState.progress;
  const percent = progress ? Math.max(4, Math.min(100, progress.percent)) : 0;

  const stepLabel = progress
    ? t.sync.steps[progress.stepKey]
    : syncState.status === 'syncing'
      ? t.sync.steps.manifest
      : t.sync.firstDownloadTitle;

  const hasError = !syncState.initialSyncInProgress && (syncState.status === 'error' || syncState.status === 'offline');

  return (
    <div className="h-dvh overflow-y-auto overscroll-y-contain bg-[#F3F6F5] flex flex-col items-center justify-center px-4 py-8 pt-safe pb-safe">
      <div className="w-full max-w-sm rounded-[24px] ck-surface p-6">
        <div className="flex flex-col items-center text-center">
          <BrandLogo size="lg" />
          <h1 className="mt-4 text-lg font-bold tracking-tight text-slate-900">
            {t.sync.firstDownloadTitle}
          </h1>
          <p className="mt-1 text-xs text-slate-500 leading-relaxed">
            {t.sync.firstDownloadSubtitle}
          </p>
        </div>

        {!hasError ? (
          <div className="mt-6 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700 truncate pr-2">
                {stepLabel}
                {progress?.detail ? ` (${progress.detail})` : ''}
              </span>
              <span className="font-semibold text-[#006B52] tabular-nums shrink-0">
                {percent}%
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#E5F5ED] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#009B70] transition-all duration-300"
                style={{ width: `${percent}%` }}
              />
            </div>
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            <div
              role="alert"
              className="rounded-xl border border-[#DC4545]/25 bg-[#DC4545]/8 p-3.5 flex items-start gap-2.5 text-left"
            >
              <AlertCircle className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-semibold text-[#9B2525]">{t.sync.firstDownloadErrorTitle}</p>
                <p className="mt-0.5 text-xs text-[#B83232] leading-relaxed">
                  {syncState.lastSyncError || t.pwa.offlineNotice}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onRetry}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#009B70] px-4 min-h-[42px] text-xs font-semibold text-white hover:bg-[#006B52] transition-colors cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{t.common.retry}</span>
              </button>
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 min-h-[42px] text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>{t.auth.logout}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
