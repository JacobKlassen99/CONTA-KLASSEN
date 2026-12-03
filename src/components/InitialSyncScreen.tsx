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
    <div className="min-h-screen bg-white flex flex-col items-center justify-center px-4 py-8">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6">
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
              <span className="font-mono font-semibold text-emerald-700 tabular-nums shrink-0">
                {percent}%
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                style={{ width: `${percent}%` }}
              />
            </div>
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50/70 p-3.5 flex items-start gap-2.5 text-left"
            >
              <AlertCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-semibold text-red-900">{t.sync.firstDownloadErrorTitle}</p>
                <p className="mt-0.5 text-xs text-red-700 leading-relaxed">
                  {syncState.lastSyncError || t.pwa.offlineNotice}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onRetry}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{t.common.retry}</span>
              </button>
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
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
