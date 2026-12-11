import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import type { SyncStatusSnapshot } from '../local/syncEngine';
import { SYNC_ENTITIES } from '../types/accounting';

interface SyncStatusIndicatorProps {
  syncState: SyncStatusSnapshot;
  onManualSync: () => void;
}

export const SyncStatusIndicator: React.FC<SyncStatusIndicatorProps> = ({
  syncState,
  onManualSync,
}) => {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  const formattedLastSync = syncState.lastSyncAt
    ? new Intl.DateTimeFormat(lang === 'de' ? 'de-DE' : 'es-BO', {
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(new Date(syncState.lastSyncAt))
    : t.sync.never;

  const statusMeta = (() => {
    switch (syncState.status) {
      case 'syncing':
        return {
          label: t.sync.syncing,
          icon: <RefreshCw className="h-4 w-4 text-[#009B70] animate-spin" />,
          ring: 'border-[#009B70]/30 bg-[#E5F5ED]/60 hover:bg-[#E5F5ED]',
        };
      case 'offline':
        return {
          label: t.sync.offline,
          icon: <WifiOff className="h-4 w-4 text-slate-500" />,
          ring: 'border-slate-200/90 bg-white hover:bg-slate-50',
        };
      case 'error':
        return {
          label: t.sync.error,
          icon: <AlertTriangle className="h-4 w-4 text-[#E89B19]" />,
          ring: 'border-[#E89B19]/40 bg-amber-50/70 hover:bg-amber-50',
        };
      default:
        return {
          label: t.sync.synced,
          icon: <CheckCircle2 className="h-4 w-4 text-[#009B70]" />,
          ring: 'border-slate-200/90 bg-white hover:bg-[#E5F5ED]/45 hover:border-[#009B70]/35',
        };
    }
  })();

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={statusMeta.label}
        title={statusMeta.label}
        aria-expanded={open}
        className={`inline-flex h-8 w-8 items-center justify-center rounded-xl border transition-colors cursor-pointer shrink-0 shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${statusMeta.ring}`}
      >
        {statusMeta.icon}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-[min(300px,calc(100vw-24px))] rounded-2xl border border-slate-200/90 ck-glass-sheet p-3.5 shadow-xl z-50 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {statusMeta.icon}
              <span className="font-semibold text-slate-900 truncate">{statusMeta.label}</span>
            </div>
            <span
              className={`inline-flex items-center gap-1 text-[11px] font-semibold shrink-0 ${
                syncState.online ? 'text-[#006B52]' : 'text-slate-500'
              }`}
            >
              {syncState.online ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
              <span>{syncState.online ? t.sync.connected : t.sync.disconnected}</span>
            </span>
          </div>

          <div className="mt-2.5 pt-2.5 border-t border-slate-200/70 space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">{t.sync.lastSync}</span>
              <span className="font-semibold text-slate-800 tabular-nums">
                {formattedLastSync}
              </span>
            </div>
            {syncState.generalRevision && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">{t.sync.revision}</span>
                <span className="text-slate-600 tabular-nums truncate max-w-[150px]">
                  {syncState.generalRevision}
                </span>
              </div>
            )}
          </div>

          <div className="mt-2.5 pt-2.5 border-t border-slate-200/70">
            <p className="text-[11px] font-semibold text-slate-600 mb-1.5">{t.sync.entityCounts}</p>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
              {SYNC_ENTITIES.map((ent) => (
                <div key={ent} className="flex items-center justify-between gap-1.5">
                  <span className="text-slate-500 truncate">{t.sync.entities[ent]}</span>
                  <span className="font-semibold text-slate-800 tabular-nums shrink-0">
                    {syncState.entityCounts[ent] ?? 0}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {syncState.status === 'error' && syncState.lastSyncError && (
            <p className="mt-2.5 rounded-xl border border-[#E89B19]/35 bg-amber-50/80 px-2.5 py-1.5 text-[11px] text-amber-950 leading-snug">
              {syncState.lastSyncError}
            </p>
          )}

          {syncState.status === 'offline' && (
            <p className="mt-2.5 text-[11px] text-slate-500 leading-snug">
              {t.sync.offlineReadOnlyHint}
            </p>
          )}

          <button
            type="button"
            onClick={() => {
              onManualSync();
            }}
            disabled={syncState.status === 'syncing' || syncState.status === 'offline'}
            className="mt-3 w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#009B70] px-3 py-2 text-xs font-semibold text-white hover:bg-[#006B52] transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${syncState.status === 'syncing' ? 'animate-spin' : ''}`}
            />
            <span>{t.sync.syncNow}</span>
          </button>
        </div>
      )}
    </div>
  );
};
