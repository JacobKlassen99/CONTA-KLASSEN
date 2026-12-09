import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  CloudUpload,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileUp,
  History,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { SettingsIconTile, StickyTableContainer } from './ui/AppleUI';
import { useI18n } from '../i18n/I18nContext';
import {
  classifyBackupType,
  decryptBackupFile,
  deliverBackupDownload,
  encryptBackupFile,
  isSafeDriveUrl,
  normalizeBackupDriveList,
  type BackupDecryptErrorCode,
} from '../local/backupCrypto';
import {
  readLastBackupAtLocal,
  saveLastBackupAtLocal,
  useLocalDataVersion,
} from '../local/store';
import {
  executeBackupRestoreFlow,
  releaseRestoreLock,
  subscribeRestoreLock,
  verifyServerStateAfterUnknownRestore,
} from '../local/syncEngine';
import { backendService } from '../services/backend';
import type {
  BackupDriveItem,
  BackupExportPayload,
  BackupRestoreResult,
  BackupValidateResult,
} from '../types/accounting';
import { formatDateDDMMYYYY } from '../utils/format';

function formatDateTimeParts(raw: string | undefined): { date: string; time: string } {
  if (!raw) return { date: '—', time: '—' };
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    const pad = (n: number) => String(n).padStart(2, '0');
    const dd = pad(parsed.getDate());
    const mm = pad(parsed.getMonth() + 1);
    const yyyy = parsed.getFullYear();
    const hh = pad(parsed.getHours());
    const min = pad(parsed.getMinutes());
    return { date: `${dd}/${mm}/${yyyy}`, time: `${hh}:${min}` };
  }
  const isoDate = raw.slice(0, 10);
  const timeMatch = raw.match(/(\d{2}:\d{2})/);
  return {
    date: /^\d{4}-\d{2}-\d{2}$/.test(isoDate) ? formatDateDDMMYYYY(isoDate) : raw,
    time: timeMatch ? timeMatch[1] : '—',
  };
}

function formatNumberCount(val: number | undefined | null): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return String(Math.round(val));
}

type RestoreWizardStep =
  | 'select'
  | 'password'
  | 'validating'
  | 'confirm'
  | 'restoring'
  | 'revision_changed'
  | 'unknown'
  | 'success';

export const BackupSection: React.FC<{ embedded?: boolean }> = ({ embedded = false }) => {
  const { t } = useI18n();
  const localVersion = useLocalDataVersion();

  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [restoreLocked, setRestoreLocked] = useState(false);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(null);

  // Google Drive manual backup state
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [driveCreated, setDriveCreated] = useState<BackupDriveItem | null>(null);

  // Download to PC modal state
  const [downloadModalOpen, setDownloadModalOpen] = useState(false);
  const [dlPassword, setDlPassword] = useState('');
  const [dlConfirmPassword, setDlConfirmPassword] = useState('');
  const [dlShowPassword, setDlShowPassword] = useState(false);
  const [dlStage, setDlStage] = useState<'idle' | 'exporting' | 'encrypting' | 'done'>('idle');
  const [dlError, setDlError] = useState<string | null>(null);
  const [dlFilename, setDlFilename] = useState<string | null>(null);

  // Drive History modal state
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyItems, setHistoryItems] = useState<BackupDriveItem[]>([]);

  // Restore 5-step wizard modal state
  const [restoreModalOpen, setRestoreModalOpen] = useState(false);
  const [restoreStep, setRestoreStep] = useState<RestoreWizardStep>('select');
  const [restoreFileName, setRestoreFileName] = useState('');
  const [restoreRawText, setRestoreRawText] = useState('');
  const [restorePassword, setRestorePassword] = useState('');
  const [restoreShowPassword, setRestoreShowPassword] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreBusyText, setRestoreBusyText] = useState('');
  const [restoreDecryptedPayload, setRestoreDecryptedPayload] = useState<BackupExportPayload | null>(null);
  const [restoreValidation, setRestoreValidation] = useState<BackupValidateResult | null>(null);
  const [restoreConfirmedCheck, setRestoreConfirmedCheck] = useState(false);
  const [restoreResult, setRestoreResult] = useState<BackupRestoreResult | null>(null);
  const [verifyingUnknown, setVerifyingUnknown] = useState(false);
  const [unknownVerifiedMsg, setUnknownVerifiedMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const restoreSubmitGuardRef = useRef(false);

  useEffect(() => {
    const onUp = () => setOnline(true);
    const onDown = () => setOnline(false);
    window.addEventListener('online', onUp);
    window.addEventListener('offline', onDown);
    return () => {
      window.removeEventListener('online', onUp);
      window.removeEventListener('offline', onDown);
    };
  }, []);

  useEffect(() => {
    return subscribeRestoreLock(setRestoreLocked);
  }, []);

  useEffect(() => {
    let active = true;
    readLastBackupAtLocal()
      .then((ts) => {
        if (active) setLastBackupAt(ts);
      })
      .catch(() => {
        if (active) setLastBackupAt(null);
      });
    return () => {
      active = false;
    };
  }, [localVersion]);

  const mapDecryptError = useCallback(
    (code: BackupDecryptErrorCode): string => {
      switch (code) {
        case 'INVALID_FORMAT':
          return t.backup.errDecryptInvalidFormat;
        case 'UNSUPPORTED_VERSION':
          return t.backup.errDecryptUnsupportedVersion;
        case 'INVALID_CRYPTO_PARAMS':
          return t.backup.errDecryptInvalidCrypto;
        case 'INVALID_PAYLOAD':
          return t.backup.errDecryptInvalidPayload;
        default:
          return t.backup.errDecryptWrongPassword;
      }
    },
    [t]
  );

  // --- Action 1: Download encrypted backup to PC ---
  const openDownloadModal = () => {
    setDlPassword('');
    setDlConfirmPassword('');
    setDlShowPassword(false);
    setDlStage('idle');
    setDlError(null);
    setDlFilename(null);
    setDownloadModalOpen(true);
  };

  const closeDownloadModal = () => {
    if (dlStage === 'exporting' || dlStage === 'encrypting') return;
    setDlPassword('');
    setDlConfirmPassword('');
    setDlShowPassword(false);
    setDownloadModalOpen(false);
  };

  const handleDownloadBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setDlError(null);

    if (!online) {
      setDlError(t.backup.offlineNotice);
      return;
    }
    if (!dlPassword || !dlConfirmPassword) {
      setDlError(t.backup.errPasswordRequired);
      return;
    }
    if (dlPassword.length < 6) {
      setDlError(t.backup.errPasswordMin);
      return;
    }
    if (dlPassword !== dlConfirmPassword) {
      setDlError(t.backup.errPasswordMismatch);
      return;
    }

    const passwordInMemory = dlPassword;
    setDlStage('exporting');
    const exportRes = await backendService.backupExport();
    if (!exportRes.ok) {
      setDlStage('idle');
      setDlError(exportRes.error || t.common.errorTitle);
      return;
    }

    setDlStage('encrypting');
    try {
      const encrypted = await encryptBackupFile(exportRes.data, passwordInMemory);
      // Immediately scrub passwords from React state
      setDlPassword('');
      setDlConfirmPassword('');
      setDlShowPassword(false);

      await deliverBackupDownload(encrypted.bytes, encrypted.filename);
      const nowIso = new Date().toISOString();
      await saveLastBackupAtLocal(nowIso).catch(() => {});
      setLastBackupAt(nowIso);
      setDlFilename(encrypted.filename);
      setDlStage('done');
    } catch (err) {
      setDlStage('idle');
      setDlError(err instanceof Error ? err.message : t.common.errorTitle);
    }
  };

  // --- Action 2: Save manual backup in Google Drive ---
  const handleCreateDriveBackup = async () => {
    if (driveLoading || restoreLocked) return;
    setDriveError(null);
    setDriveCreated(null);
    if (!online) {
      setDriveError(t.backup.offlineNotice);
      return;
    }
    setDriveLoading(true);
    const res = await backendService.backupCreate();
    setDriveLoading(false);
    if (!res.ok) {
      setDriveError(res.error || t.common.errorTitle);
      return;
    }
    setDriveCreated(res.data);
    const nowIso = res.data?.fecha || new Date().toISOString();
    await saveLastBackupAtLocal(nowIso).catch(() => {});
    setLastBackupAt(nowIso);
  };

  // --- Action 4: Drive Backup History ---
  const loadDriveHistory = useCallback(async () => {
    if (!online) {
      setHistoryError(t.backup.offlineNotice);
      return;
    }
    setHistoryLoading(true);
    setHistoryError(null);
    const res = await backendService.backupList();
    setHistoryLoading(false);
    if (!res.ok) {
      setHistoryError(res.error || t.common.errorTitle);
      return;
    }
    setHistoryItems(normalizeBackupDriveList(res.data));
  }, [online, t.backup.offlineNotice, t.common.errorTitle]);

  const openHistoryModal = () => {
    setHistoryModalOpen(true);
    void loadDriveHistory();
  };

  // --- Action 3: Restore from .ckbackup (5-Step Wizard) ---
  const resetRestoreState = () => {
    setRestoreStep('select');
    setRestoreFileName('');
    setRestoreRawText('');
    setRestorePassword('');
    setRestoreShowPassword(false);
    setRestoreError(null);
    setRestoreBusyText('');
    setRestoreDecryptedPayload(null);
    setRestoreValidation(null);
    setRestoreConfirmedCheck(false);
    setRestoreResult(null);
    setVerifyingUnknown(false);
    setUnknownVerifiedMsg(null);
    restoreSubmitGuardRef.current = false;
  };

  const openRestoreModal = () => {
    resetRestoreState();
    setRestoreModalOpen(true);
  };

  const closeRestoreModal = () => {
    if (restoreStep === 'restoring' || restoreStep === 'validating' || verifyingUnknown) return;
    if (restoreStep === 'unknown') {
      releaseRestoreLock();
    }
    resetRestoreState();
    setRestoreModalOpen(false);
  };

  const handleSelectBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setRestoreError(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.ckbackup')) {
      setRestoreError(t.backup.errInvalidExtension);
      return;
    }

    try {
      const text = await file.text();
      setRestoreFileName(file.name);
      setRestoreRawText(text);
      setRestorePassword('');
      setRestoreShowPassword(false);
      setRestoreStep('password');
    } catch {
      setRestoreError(t.backup.errDecryptInvalidFormat);
    }
  };

  const validateDecryptedPayloadWithBackend = async (payload: BackupExportPayload) => {
    setRestoreStep('validating');
    setRestoreBusyText(t.backup.validatingStep);
    setRestoreError(null);

    const valRes = await backendService.backupValidate({ archivo: payload });
    if (!valRes.ok) {
      setRestoreStep('password');
      setRestoreError(valRes.error || t.common.errorTitle);
      return;
    }

    setRestoreDecryptedPayload(payload);
    setRestoreValidation(valRes.data);
    setRestoreConfirmedCheck(false);
    setRestoreStep('confirm');
  };

  const handleDecryptAndValidate = async (e: React.FormEvent) => {
    e.preventDefault();
    setRestoreError(null);

    if (!online) {
      setRestoreError(t.backup.offlineNotice);
      return;
    }
    if (!restorePassword) {
      setRestoreError(t.backup.errPasswordRequired);
      return;
    }

    const pw = restorePassword;
    setRestoreStep('validating');
    setRestoreBusyText(t.backup.decryptingStep);

    const decRes = await decryptBackupFile(restoreRawText, pw);
    // Clear password immediately after decryption attempt
    setRestorePassword('');
    setRestoreShowPassword(false);

    if (!decRes.ok) {
      setRestoreStep('password');
      setRestoreError(mapDecryptError(decRes.code));
      return;
    }

    await validateDecryptedPayloadWithBackend(decRes.payload);
  };

  const handleRevalidateAfterConflict = async () => {
    if (!restoreDecryptedPayload) {
      setRestoreStep('select');
      return;
    }
    if (!online) {
      setRestoreError(t.backup.offlineNotice);
      return;
    }
    await validateDecryptedPayloadWithBackend(restoreDecryptedPayload);
  };

  const handleExecuteRestore = async () => {
    // Prevent duplicate submission strictly
    if (restoreSubmitGuardRef.current) return;
    if (!restoreConfirmedCheck || !restoreDecryptedPayload || !restoreValidation) return;
    if (!online) {
      setRestoreError(t.backup.offlineNotice);
      return;
    }

    restoreSubmitGuardRef.current = true;
    setRestoreError(null);
    setRestoreStep('restoring');
    setRestoreBusyText(t.backup.restaurandoSubtitle);

    const flowRes = await executeBackupRestoreFlow({
      archivo: restoreDecryptedPayload,
      revisionActual: restoreValidation.revisionActual,
      onStageChange: (stage) => {
        setRestoreBusyText(
          stage === 'resyncing' ? t.backup.resyncingSubtitle : t.backup.restaurandoSubtitle
        );
      },
    });

    restoreSubmitGuardRef.current = false;

    if (flowRes.status === 'success') {
      // Clear decrypted backup payload from memory once restored
      setRestoreDecryptedPayload(null);
      setRestoreRawText('');
      setRestoreResult(flowRes.data || { restaurado: true });
      setRestoreStep('success');
      return;
    }

    if (flowRes.status === 'revision_changed') {
      setRestoreError(flowRes.error || null);
      setRestoreConfirmedCheck(false);
      setRestoreStep('revision_changed');
      return;
    }

    if (flowRes.status === 'unknown') {
      setRestoreError(flowRes.error || null);
      setUnknownVerifiedMsg(null);
      setRestoreStep('unknown');
      return;
    }

    setRestoreError(flowRes.error || t.common.errorTitle);
    setRestoreStep('confirm');
  };

  const handleVerifyUnknownState = async () => {
    if (verifyingUnknown) return;
    setVerifyingUnknown(true);
    setRestoreError(null);
    const syncRes = await verifyServerStateAfterUnknownRestore();
    setVerifyingUnknown(false);
    if (syncRes.ok) {
      setUnknownVerifiedMsg(t.backup.estadoVerificadoOk);
    } else {
      setRestoreError(syncRes.error || t.common.errorTitle);
    }
  };

  const lastBackupParts = lastBackupAt ? formatDateTimeParts(lastBackupAt) : null;

  return (
    <>
      <section
        className={
          embedded
            ? 'space-y-4'
            : 'rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]'
        }
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5">
          {!embedded && (
            <div>
              <h2 className="text-sm font-semibold text-slate-900">{t.backup.title}</h2>
              <p className="text-xs text-slate-500 mt-0.5">{t.backup.subtitle}</p>
            </div>
          )}
          <div className={`text-[11px] text-slate-500 shrink-0 ${embedded ? 'flex items-center gap-2' : 'sm:text-right'}`}>
            <span className="font-medium text-slate-400">{t.backup.ultimaCopia}:</span>
            <span className="font-mono text-slate-700 tabular-nums">
              {lastBackupParts ? `${lastBackupParts.date} · ${lastBackupParts.time}` : t.backup.sinCopiasRegistradas}
            </span>
          </div>
        </div>

        {!online && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
            <span>{t.backup.offlineNotice}</span>
          </div>
        )}

        {restoreLocked && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-center gap-2">
            <Lock className="h-4 w-4 text-amber-600 shrink-0" />
            <span>{t.backup.lockActiveNotice}</span>
          </div>
        )}

        {/* Uniform Apple Settings Grouped Action List */}
        <div className="rounded-2xl border border-slate-200/85 bg-white divide-y divide-slate-100 overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
          <button
            type="button"
            disabled={!online || restoreLocked}
            onClick={openDownloadModal}
            className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/80 active:bg-slate-100/70 disabled:opacity-45 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <SettingsIconTile icon={Download} tone="emerald" />
              <span className="text-[13px] font-medium text-slate-900 truncate">
                {t.backup.descargarPc}
              </span>
            </div>
            <ChevronRight className="h-4 w-4 text-slate-300 shrink-0" />
          </button>

          <button
            type="button"
            disabled={!online || driveLoading || restoreLocked}
            onClick={() => void handleCreateDriveBackup()}
            className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/80 active:bg-slate-100/70 disabled:opacity-45 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <SettingsIconTile icon={driveLoading ? RefreshCw : CloudUpload} tone="blue" />
              <span className="text-[13px] font-medium text-slate-900 truncate">
                {driveLoading ? t.backup.driveCreating : t.backup.guardarDrive}
              </span>
            </div>
            {driveLoading ? (
              <RefreshCw className="h-4 w-4 text-emerald-600 animate-spin shrink-0" />
            ) : (
              <ChevronRight className="h-4 w-4 text-slate-300 shrink-0" />
            )}
          </button>

          <button
            type="button"
            disabled={!online || restoreLocked}
            onClick={openRestoreModal}
            className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/80 active:bg-slate-100/70 disabled:opacity-45 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <SettingsIconTile icon={RotateCcw} tone="amber" />
              <span className="text-[13px] font-medium text-slate-900 truncate">
                {t.backup.restaurarArchivo}
              </span>
            </div>
            <ChevronRight className="h-4 w-4 text-slate-300 shrink-0" />
          </button>

          <button
            type="button"
            disabled={!online || restoreLocked}
            onClick={openHistoryModal}
            className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/80 active:bg-slate-100/70 disabled:opacity-45 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <SettingsIconTile icon={History} tone="slate" />
              <span className="text-[13px] font-medium text-slate-900 truncate">
                {t.backup.historialDrive}
              </span>
            </div>
            <ChevronRight className="h-4 w-4 text-slate-300 shrink-0" />
          </button>
        </div>

        {/* Feedback for Google Drive manual backup */}
        {driveError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
            <span>{driveError}</span>
          </div>
        )}

        {driveCreated && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-950 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-semibold">{t.backup.driveCreatedOk}</p>
                {driveCreated.nombre && (
                  <p className="text-[11px] text-emerald-800 truncate">{driveCreated.nombre}</p>
                )}
              </div>
            </div>
            {isSafeDriveUrl(driveCreated.url) && (
              <a
                href={driveCreated.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 shrink-0 self-start sm:self-auto"
              >
                <span>{t.backup.abrirEnDrive}</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        )}

        <p className="text-[11px] text-slate-500 leading-relaxed flex items-start gap-2 px-0.5">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
          <span>{t.backup.driveSecurityNote}</span>
        </p>
      </section>

      {/* Modal 1: Descargar copia cifrada al PC */}
      {downloadModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-3 overflow-y-auto">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden my-auto">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">{t.backup.downloadModalTitle}</h3>
              <button
                type="button"
                disabled={dlStage === 'exporting' || dlStage === 'encrypting'}
                onClick={closeDownloadModal}
                className="rounded-lg p-1 text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {dlStage === 'done' ? (
              <div className="p-4 space-y-3.5 text-xs">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 flex items-start gap-2.5 text-emerald-950">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="space-y-1 min-w-0">
                    <p className="font-semibold">{t.backup.downloadSuccess}</p>
                    {dlFilename && (
                      <p className="font-mono text-[11px] text-emerald-800 break-all">{dlFilename}</p>
                    )}
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={closeDownloadModal}
                    className="rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
                  >
                    {t.backup.cerrar}
                  </button>
                </div>
              </div>
            ) : dlStage === 'exporting' || dlStage === 'encrypting' ? (
              <div className="p-6 text-center space-y-3">
                <div className="mx-auto h-8 w-8 rounded-full border-2 border-emerald-600 border-t-transparent animate-spin" />
                <p className="text-xs font-semibold text-slate-800">
                  {dlStage === 'exporting' ? t.backup.exportingStep : t.backup.encryptingStep}
                </p>
              </div>
            ) : (
              <form onSubmit={(e) => void handleDownloadBackup(e)} className="p-4 space-y-3.5 text-xs">
                <p className="text-slate-600 leading-relaxed">{t.backup.downloadModalDesc}</p>

                {dlError && (
                  <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{dlError}</span>
                  </div>
                )}

                <div>
                  <label htmlFor="backup-dl-pw" className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {t.backup.passwordLabel}
                  </label>
                  <div className="relative">
                    <input
                      id="backup-dl-pw"
                      type={dlShowPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={dlPassword}
                      onChange={(e) => setDlPassword(e.target.value)}
                      placeholder={t.backup.passwordPlaceholder}
                      required
                      className="w-full rounded-lg border border-slate-200 bg-white pl-3 pr-9 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none min-h-[38px]"
                    />
                    <button
                      type="button"
                      onClick={() => setDlShowPassword((v) => !v)}
                      aria-label={dlShowPassword ? t.backup.hidePassword : t.backup.showPassword}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {dlShowPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="backup-dl-pw-confirm" className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {t.backup.confirmPasswordLabel}
                  </label>
                  <input
                    id="backup-dl-pw-confirm"
                    type={dlShowPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={dlConfirmPassword}
                    onChange={(e) => setDlConfirmPassword(e.target.value)}
                    placeholder={t.backup.confirmPasswordPlaceholder}
                    required
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none min-h-[38px]"
                  />
                </div>

                <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-950 leading-relaxed flex items-start gap-2">
                  <Lock className="h-3.5 w-3.5 text-amber-700 shrink-0 mt-0.5" />
                  <span>{t.backup.passwordNotice}</span>
                </div>

                <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={closeDownloadModal}
                    className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 cursor-pointer"
                  >
                    {t.backup.cancelar}
                  </button>
                  <button
                    type="submit"
                    disabled={!online}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{t.backup.downloadBtn}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Modal 2: Historial de copias en Google Drive */}
      {historyModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-3 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden my-auto">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">{t.backup.driveHistoryTitle}</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">{t.backup.driveHistoryDesc}</p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={historyLoading || !online}
                  onClick={() => void loadDriveHistory()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${historyLoading ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">{t.backup.actualizarLista}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryModalOpen(false)}
                  className="rounded-lg p-1 text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="p-4 max-h-[70vh] overflow-y-auto">
              {historyError && (
                <div role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{historyError}</span>
                </div>
              )}

              {historyLoading ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <RefreshCw className="h-4 w-4 animate-spin text-emerald-600" />
                  <span>{t.common.loading}</span>
                </div>
              ) : historyItems.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">{t.backup.driveHistoryEmpty}</p>
              ) : (
                <>
                  {/* Desktop Table with Sticky Header */}
                  <div className="hidden md:block rounded-xl border border-slate-200 overflow-hidden">
                    <StickyTableContainer maxHeightClass="max-h-[55vh]">
                      <table className="w-full border-collapse text-xs">
                        <thead>
                          <tr className="text-[11px] font-semibold text-slate-600">
                            <th className="py-2.5 px-3 text-left">{t.backup.driveColNombre}</th>
                            <th className="py-2.5 px-3 text-left">{t.backup.driveColFecha}</th>
                            <th className="py-2.5 px-3 text-left">{t.backup.driveColHora}</th>
                            <th className="py-2.5 px-3 text-left">{t.backup.driveColTipo}</th>
                            <th className="py-2.5 px-3 text-right">{t.backup.driveColAccion}</th>
                          </tr>
                        </thead>
                      <tbody className="divide-y divide-slate-100">
                        {historyItems.map((item) => {
                          const { date, time } = formatDateTimeParts(item.fecha);
                          const kind = classifyBackupType(item);
                          const safeUrl = isSafeDriveUrl(item.url);
                          return (
                            <tr key={item.id} className="hover:bg-slate-50/70">
                              <td className="py-2 px-3 font-medium text-slate-900 max-w-[230px] truncate" title={item.nombre}>
                                {item.nombre}
                              </td>
                              <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">{date}</td>
                              <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">{time}</td>
                              <td className="py-2 px-3 whitespace-nowrap">
                                <span
                                  className={`text-[11px] font-semibold ${
                                    kind === 'emergency' ? 'text-amber-700' : 'text-emerald-700'
                                  }`}
                                >
                                  {kind === 'emergency' ? t.backup.tipoEmergencia : t.backup.tipoManual}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-right whitespace-nowrap">
                                {safeUrl ? (
                                  <a
                                    href={item.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-emerald-700 hover:text-emerald-800 font-semibold"
                                  >
                                    <span>{t.backup.abrirEnDrive}</span>
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      </table>
                    </StickyTableContainer>
                  </div>

                  {/* Mobile Compact Vertical Cards */}
                  <div className="md:hidden space-y-2">
                    {historyItems.map((item) => {
                      const { date, time } = formatDateTimeParts(item.fecha);
                      const kind = classifyBackupType(item);
                      const safeUrl = isSafeDriveUrl(item.url);
                      return (
                        <div
                          key={item.id}
                          className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-semibold text-slate-900 break-words min-w-0">{item.nombre}</p>
                            <span
                              className={`text-[11px] font-semibold shrink-0 ${
                                kind === 'emergency' ? 'text-amber-700' : 'text-emerald-700'
                              }`}
                            >
                              {kind === 'emergency' ? t.backup.tipoEmergencia : t.backup.tipoManual}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100">
                            <span className="font-mono text-[11px] text-slate-500">
                              {date} · {time}
                            </span>
                            {safeUrl && (
                              <a
                                href={item.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:text-emerald-800"
                              >
                                <span>{t.backup.abrirEnDrive}</span>
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            <div className="px-4 py-3 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => setHistoryModalOpen(false)}
                className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 cursor-pointer"
              >
                {t.backup.cerrar}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 3: Restaurar copia de seguridad (5-Step Wizard) */}
      {restoreModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-3 overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden my-auto">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">{t.backup.restoreTitle}</h3>
              {restoreStep !== 'restoring' && restoreStep !== 'validating' && !verifyingUnknown && (
                <button
                  type="button"
                  onClick={closeRestoreModal}
                  className="rounded-lg p-1 text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {/* Step 1: Select .ckbackup file */}
            {restoreStep === 'select' && (
              <div className="p-4 space-y-4 text-xs">
                <div>
                  <h4 className="font-semibold text-slate-900">{t.backup.restoreStep1Title}</h4>
                  <p className="text-slate-500 mt-0.5">{t.backup.restoreStep1Desc}</p>
                </div>

                {restoreError && (
                  <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{restoreError}</span>
                  </div>
                )}

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".ckbackup"
                  onChange={(e) => void handleSelectBackupFile(e)}
                  className="hidden"
                />

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full rounded-xl border-2 border-dashed border-slate-300 hover:border-emerald-500 hover:bg-emerald-50/30 p-6 flex flex-col items-center justify-center gap-2 text-center transition-colors cursor-pointer"
                >
                  <FileUp className="h-7 w-7 text-emerald-600" />
                  <span className="text-xs font-semibold text-slate-800">{t.backup.selectFileBtn}</span>
                  <span className="text-[11px] font-mono text-slate-400">*.ckbackup</span>
                </button>

                <div className="pt-2 border-t border-slate-100 flex justify-end">
                  <button
                    type="button"
                    onClick={closeRestoreModal}
                    className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 cursor-pointer"
                  >
                    {t.backup.cancelar}
                  </button>
                </div>
              </div>
            )}

            {/* Step 2: Enter password to decrypt locally */}
            {restoreStep === 'password' && (
              <form onSubmit={(e) => void handleDecryptAndValidate(e)} className="p-4 space-y-3.5 text-xs">
                <div>
                  <h4 className="font-semibold text-slate-900">{t.backup.restoreStep2Title}</h4>
                  <p className="text-slate-500 mt-0.5">{t.backup.restoreStep2Desc}</p>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-500 shrink-0">{t.backup.fileSelectedLabel}</span>
                  <span className="font-mono text-[11px] font-semibold text-slate-900 truncate">
                    {restoreFileName}
                  </span>
                </div>

                {restoreError && (
                  <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{restoreError}</span>
                  </div>
                )}

                <div>
                  <label htmlFor="restore-pw" className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {t.backup.passwordLabel}
                  </label>
                  <div className="relative">
                    <input
                      id="restore-pw"
                      type={restoreShowPassword ? 'text' : 'password'}
                      autoComplete="off"
                      autoFocus
                      value={restorePassword}
                      onChange={(e) => setRestorePassword(e.target.value)}
                      placeholder={t.backup.passwordPlaceholder}
                      required
                      className="w-full rounded-lg border border-slate-200 bg-white pl-3 pr-9 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none min-h-[38px]"
                    />
                    <button
                      type="button"
                      onClick={() => setRestoreShowPassword((v) => !v)}
                      aria-label={restoreShowPassword ? t.backup.hidePassword : t.backup.showPassword}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {restoreShowPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRestorePassword('');
                      setRestoreError(null);
                      setRestoreStep('select');
                    }}
                    className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 cursor-pointer"
                  >
                    {t.backup.volver}
                  </button>
                  <button
                    type="submit"
                    disabled={!online}
                    className="rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
                  >
                    {t.backup.decryptAndValidateBtn}
                  </button>
                </div>
              </form>
            )}

            {/* Step 3: Decrypting / Validating with backend */}
            {restoreStep === 'validating' && (
              <div className="p-6 text-center space-y-3">
                <div className="mx-auto h-8 w-8 rounded-full border-2 border-emerald-600 border-t-transparent animate-spin" />
                <p className="text-xs font-semibold text-slate-800">{restoreBusyText}</p>
              </div>
            )}

            {/* Step 4: Comparison & Explicit Confirmation */}
            {restoreStep === 'confirm' && restoreValidation && (
              <div className="p-4 space-y-3.5 text-xs">
                <h4 className="font-semibold text-slate-900">{t.backup.restoreStep4Title}</h4>

                {restoreError && (
                  <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{restoreError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* DATOS ACTUALES */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                    <span className="block text-[10px] font-bold tracking-wider uppercase text-slate-500">
                      {t.backup.datosActuales}
                    </span>
                    <dl className="space-y-1.5">
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-500">{t.backup.gestionesLabel}</dt>
                        <dd className="font-mono font-bold tabular-nums text-slate-900">
                          {formatNumberCount(restoreValidation.actual?.gestiones)}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-500">{t.backup.movimientosLabel}</dt>
                        <dd className="font-mono font-bold tabular-nums text-slate-900">
                          {formatNumberCount(restoreValidation.actual?.movimientos)}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  {/* COPIA SELECCIONADA */}
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 space-y-2">
                    <span className="block text-[10px] font-bold tracking-wider uppercase text-emerald-700">
                      {t.backup.copiaSeleccionada}
                    </span>
                    <dl className="space-y-1.5">
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-600">{t.backup.fechaRespaldo}</dt>
                        <dd className="font-mono font-semibold text-slate-900 text-right">
                          {(() => {
                            const dt = formatDateTimeParts(restoreValidation.respaldo?.fecha);
                            return dt.time !== '—' ? `${dt.date} ${dt.time}` : dt.date;
                          })()}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-600">{t.backup.gestionesLabel}</dt>
                        <dd className="font-mono font-bold tabular-nums text-slate-900">
                          {formatNumberCount(restoreValidation.respaldo?.gestiones)}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-600">{t.backup.cuentasLabel}</dt>
                        <dd className="font-mono font-bold tabular-nums text-slate-900">
                          {formatNumberCount(restoreValidation.respaldo?.cuentas)}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-600">{t.backup.asientosLabel}</dt>
                        <dd className="font-mono font-bold tabular-nums text-slate-900">
                          {formatNumberCount(restoreValidation.respaldo?.asientos)}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-600">{t.backup.movimientosLabel}</dt>
                        <dd className="font-mono font-bold tabular-nums text-slate-900">
                          {formatNumberCount(restoreValidation.respaldo?.movimientos)}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </div>

                {/* Clear Replace Warning */}
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-red-900 flex items-start gap-2.5">
                  <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                  <span className="font-semibold leading-relaxed">{t.backup.warningReplace}</span>
                </div>

                {/* Automatic Emergency Backup Notice */}
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-3.5 py-2.5 text-emerald-950 flex items-start gap-2.5">
                  <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{t.backup.emergencyNotice}</span>
                </div>

                {/* Mandatory Confirmation Checkbox */}
                <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={restoreConfirmedCheck}
                    onChange={(e) => setRestoreConfirmedCheck(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-emerald-600 cursor-pointer shrink-0"
                  />
                  <span className="font-semibold text-slate-900 leading-snug">
                    {t.backup.confirmCheckboxLabel}
                  </span>
                </label>

                <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={closeRestoreModal}
                    className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 cursor-pointer"
                  >
                    {t.backup.cancelar}
                  </button>
                  <button
                    type="button"
                    disabled={!restoreConfirmedCheck || !online}
                    onClick={() => void handleExecuteRestore()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:bg-slate-200 disabled:text-slate-500 text-white px-4 py-2 text-xs font-semibold cursor-pointer disabled:cursor-not-allowed"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{t.backup.restaurarBtn}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Step 5: Blocking Restore & Full Resync Progress */}
            {restoreStep === 'restoring' && (
              <div className="p-6 text-center space-y-3.5">
                <div className="mx-auto h-9 w-9 rounded-full border-2 border-emerald-600 border-t-transparent animate-spin" />
                <div className="space-y-1">
                  <p className="text-sm font-bold text-slate-900">{t.backup.restaurandoTitle}</p>
                  <p className="text-xs text-slate-600 leading-relaxed max-w-sm mx-auto">
                    {restoreBusyText || t.backup.restaurandoSubtitle}
                  </p>
                </div>
              </div>
            )}

            {/* Revision Changed Conflict */}
            {restoreStep === 'revision_changed' && (
              <div className="p-4 space-y-3.5 text-xs">
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 flex items-start gap-2.5 text-amber-950">
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-bold">{t.backup.revisionChangedTitle}</p>
                    <p className="leading-relaxed">{t.backup.revisionChangedDesc}</p>
                    {restoreError && <p className="text-[11px] text-amber-800">{restoreError}</p>}
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={closeRestoreModal}
                    className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 cursor-pointer"
                  >
                    {t.backup.cancelar}
                  </button>
                  <button
                    type="button"
                    disabled={!online}
                    onClick={() => void handleRevalidateAfterConflict()}
                    className="rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
                  >
                    {t.backup.revalidarBtn}
                  </button>
                </div>
              </div>
            )}

            {/* Unknown Network Outcome (NO auto-retry) */}
            {restoreStep === 'unknown' && (
              <div className="p-4 space-y-3.5 text-xs">
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 flex items-start gap-2.5 text-amber-950">
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-bold">{t.backup.unknownStateTitle}</p>
                    <p className="leading-relaxed">{t.backup.unknownStateDesc}</p>
                    {restoreError && <p className="text-[11px] text-amber-800">{restoreError}</p>}
                  </div>
                </div>

                {unknownVerifiedMsg && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900 flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                    <span>{unknownVerifiedMsg}</span>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={verifyingUnknown}
                    onClick={closeRestoreModal}
                    className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 cursor-pointer"
                  >
                    {t.backup.cerrar}
                  </button>
                  <button
                    type="button"
                    disabled={verifyingUnknown || !online}
                    onClick={() => void handleVerifyUnknownState()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${verifyingUnknown ? 'animate-spin' : ''}`} />
                    <span>
                      {verifyingUnknown ? t.backup.verificandoEstado : t.backup.verificarEstadoBtn}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {/* Final Success Screen */}
            {restoreStep === 'success' && (
              <div className="p-4 space-y-4 text-xs">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 flex items-start gap-3 text-emerald-950">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-bold">{t.backup.restoreSuccessTitle}</p>
                    <p className="leading-relaxed text-emerald-900">{t.backup.restoreSuccessDesc}</p>
                  </div>
                </div>

                {restoreResult?.emergencia && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div className="min-w-0">
                      <span className="block text-[11px] font-semibold text-slate-700">
                        {t.backup.emergencyBackupCreated}
                      </span>
                      {restoreResult.emergencia.nombre && (
                        <p className="text-[11px] text-slate-500 truncate">
                          {restoreResult.emergencia.nombre}
                        </p>
                      )}
                    </div>
                    {isSafeDriveUrl(restoreResult.emergencia.url) && (
                      <a
                        href={restoreResult.emergencia.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 shrink-0 self-start sm:self-auto"
                      >
                        <span>{t.backup.abrirEnDrive}</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                )}

                <div className="pt-2 border-t border-slate-100 flex justify-end">
                  <button
                    type="button"
                    onClick={closeRestoreModal}
                    className="rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
                  >
                    {t.backup.cerrar}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};
