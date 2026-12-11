import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronRight,
  CloudUpload,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileKey2,
  History,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { useViewport } from '../hooks/useViewport';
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
  updateCachedLastBackupAt,
  useSettingsCache,
} from '../local/settingsCache';
import {
  countLocalSyncEntities,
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
  SyncEntityName,
} from '../types/accounting';
import { formatDateDDMMYYYY } from '../utils/format';
import {
  AdaptiveModal,
  InfoIconButton,
  LiquidGlassIcon,
  StickyTableContainer,
  SuccessConfirmationPanel,
} from './ui/AppleUI';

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

type DownloadStage = 'idle' | 'preparing' | 'encrypting' | 'generating' | 'done';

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
  const { isMobile } = useViewport();
  const localVersion = useLocalDataVersion();
  const settingsCache = useSettingsCache();

  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [restoreLocked, setRestoreLocked] = useState(false);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(() => settingsCache.lastBackupAt);

  // Google Drive manual backup state
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [driveCreated, setDriveCreated] = useState<BackupDriveItem | null>(null);

  // Download encrypted backup modal state
  const [downloadModalOpen, setDownloadModalOpen] = useState(false);
  const [dlPassword, setDlPassword] = useState('');
  const [dlConfirmPassword, setDlConfirmPassword] = useState('');
  const [dlShowPassword, setDlShowPassword] = useState(false);
  const [dlShowConfirmPassword, setDlShowConfirmPassword] = useState(false);
  const [dlStage, setDlStage] = useState<DownloadStage>('idle');
  const [dlRetrying, setDlRetrying] = useState(false);
  const [dlError, setDlError] = useState<string | null>(null);
  const [dlCanRetry, setDlCanRetry] = useState(false);
  const [dlFilename, setDlFilename] = useState<string | null>(null);
  const [dlCompletedAt, setDlCompletedAt] = useState<string | null>(null);

  // Drive History modal state
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyItems, setHistoryItems] = useState<BackupDriveItem[]>([]);

  // Restore wizard modal state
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
  const [localActualCounts, setLocalActualCounts] = useState<Partial<Record<SyncEntityName, number>>>(
    () => settingsCache.entityCounts
  );
  const [restoreConfirmedCheck, setRestoreConfirmedCheck] = useState(false);
  const [restoreResult, setRestoreResult] = useState<BackupRestoreResult | null>(null);
  const [verifyingUnknown, setVerifyingUnknown] = useState(false);
  const [unknownVerifiedMsg, setUnknownVerifiedMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const restoreSubmitGuardRef = useRef(false);

  useEffect(() => {
    if (settingsCache.lastBackupAt) {
      setLastBackupAt(settingsCache.lastBackupAt);
    }
  }, [settingsCache.lastBackupAt]);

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
        if (active && ts) {
          setLastBackupAt(ts);
          updateCachedLastBackupAt(ts);
        }
      })
      .catch(() => {
        // Keep cached value on local read failure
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

  // --- Action 1: Download encrypted backup (.ckbackup) ---
  const dlBusy = dlStage === 'preparing' || dlStage === 'encrypting' || dlStage === 'generating';

  const openDownloadModal = () => {
    setDlPassword('');
    setDlConfirmPassword('');
    setDlShowPassword(false);
    setDlShowConfirmPassword(false);
    setDlStage('idle');
    setDlRetrying(false);
    setDlError(null);
    setDlCanRetry(false);
    setDlFilename(null);
    setDlCompletedAt(null);
    setDownloadModalOpen(true);
  };

  const closeDownloadModal = () => {
    if (dlBusy) return;
    setDlPassword('');
    setDlConfirmPassword('');
    setDlShowPassword(false);
    setDlShowConfirmPassword(false);
    setDlRetrying(false);
    setDlError(null);
    setDlCanRetry(false);
    setDownloadModalOpen(false);
  };

  const runDownloadBackup = async () => {
    setDlError(null);
    setDlCanRetry(false);
    setDlRetrying(false);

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
    setDlStage('preparing');
    const exportRes = await backendService.backupExport({
      onRetry: () => setDlRetrying(true),
    });
    setDlRetrying(false);

    if (!exportRes.ok) {
      // Preserve entered passwords on transient server/proxy failure so user can retry immediately
      setDlStage('idle');
      setDlError(exportRes.error || t.common.errorTitle);
      setDlCanRetry(true);
      return;
    }

    setDlStage('encrypting');
    try {
      const encrypted = await encryptBackupFile(exportRes.data, passwordInMemory);
      // Immediately scrub passwords from React state once encrypted
      setDlPassword('');
      setDlConfirmPassword('');
      setDlShowPassword(false);
      setDlShowConfirmPassword(false);

      setDlStage('generating');
      await deliverBackupDownload(encrypted.bytes, encrypted.filename);
      const nowIso = new Date().toISOString();
      await saveLastBackupAtLocal(nowIso).catch(() => {});
      updateCachedLastBackupAt(nowIso);
      setLastBackupAt(nowIso);
      setDlFilename(encrypted.filename);
      setDlCompletedAt(nowIso);
      setDlStage('done');
    } catch (err) {
      setDlStage('idle');
      setDlError(err instanceof Error ? err.message : t.common.errorTitle);
      setDlCanRetry(true);
    }
  };

  const handleDownloadBackup = (e: React.FormEvent) => {
    e.preventDefault();
    void runDownloadBackup();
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
    updateCachedLastBackupAt(nowIso);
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

  // --- Action 3: Restore from .ckbackup ---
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

    const [valRes, freshCounts] = await Promise.all([
      backendService.backupValidate({ archivo: payload }),
      countLocalSyncEntities().catch(() => settingsCache.entityCounts),
    ]);

    if (!valRes.ok) {
      setRestoreStep('password');
      setRestoreError(valRes.error || t.common.errorTitle);
      return;
    }

    setLocalActualCounts(freshCounts);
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
  const dlCompletedParts = dlCompletedAt ? formatDateTimeParts(dlCompletedAt) : null;
  const driveCreatedParts = driveCreated ? formatDateTimeParts(driveCreated.fecha || new Date().toISOString()) : null;

  const downloadStages: Array<{ id: 'preparing' | 'encrypting' | 'generating'; label: string }> = [
    { id: 'preparing', label: t.backup.stagePreparing },
    { id: 'encrypting', label: t.backup.stageEncrypting },
    { id: 'generating', label: t.backup.stageGenerating },
  ];
  const stageOrder = ['preparing', 'encrypting', 'generating'];
  const currentStageIdx = stageOrder.indexOf(dlStage);

  // Comparison rows for Restore confirmation table
  const comparisonRows = restoreValidation
    ? [
        {
          label: t.backup.gestionesLabel,
          actual: restoreValidation.actual?.gestiones ?? localActualCounts.gestiones,
          copia: restoreValidation.respaldo?.gestiones,
        },
        {
          label: t.backup.cuentasLabel,
          actual: restoreValidation.actual?.cuentas ?? localActualCounts.cuentas,
          copia: restoreValidation.respaldo?.cuentas,
        },
        {
          label: t.backup.asientosLabel,
          actual: restoreValidation.actual?.asientos ?? localActualCounts.asientos,
          copia: restoreValidation.respaldo?.asientos,
        },
        {
          label: t.backup.movimientosLabel,
          actual: restoreValidation.actual?.movimientos ?? localActualCounts.movimientos,
          copia: restoreValidation.respaldo?.movimientos,
        },
      ]
    : [];

  return (
    <>
      <section className={embedded ? 'space-y-4' : 'ck-surface rounded-[20px] p-4 sm:p-5 space-y-4'}>
        {/* Clean Section Header with (i) info button + discreet last backup date */}
        <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1 px-0.5">
          <h2 className="text-[20px] sm:text-[18px] font-bold tracking-tight text-slate-900 inline-flex items-center gap-1">
            <span>{t.backup.title}</span>
            <InfoIconButton
              title={t.backup.title}
              description={t.backup.driveSecurityNote}
            />
          </h2>
          <p className="text-[12.5px] text-slate-500 tabular-nums">
            <span>{t.backup.ultimaCopia}: </span>
            <span className="font-medium text-slate-700">
              {lastBackupParts
                ? `${lastBackupParts.date} · ${lastBackupParts.time}`
                : t.backup.sinCopiasRegistradas}
            </span>
          </p>
        </div>

        {!online && (
          <div className="rounded-[14px] border border-[#E89B19]/35 bg-[#E89B19]/10 px-3.5 py-2.5 text-[13px] text-[#8A5800] flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 text-[#E89B19] shrink-0" />
            <span>{t.backup.offlineNotice}</span>
          </div>
        )}

        {restoreLocked && (
          <div className="rounded-[14px] border border-[#E89B19]/35 bg-[#E89B19]/12 px-3.5 py-2.5 text-[13px] text-[#8A5800] flex items-center gap-2.5">
            <Lock className="h-4 w-4 text-[#E89B19] shrink-0" />
            <span>{t.backup.lockActiveNotice}</span>
          </div>
        )}

        {/* iOS 27 / macOS Grouped Action List */}
        <div className="ck-surface rounded-[20px] divide-y divide-slate-100 overflow-hidden">
          <button
            type="button"
            disabled={!online || restoreLocked}
            onClick={openDownloadModal}
            className="w-full min-h-[58px] px-4 py-3.5 flex items-center justify-between gap-3 text-left bg-white hover:bg-slate-50/90 active:bg-slate-100/80 disabled:opacity-45 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <LiquidGlassIcon icon={Download} tone="emerald" size="md" />
              <span className="text-[15px] font-medium text-slate-900 truncate">
                {isMobile ? t.backup.descargarDispositivo : t.backup.descargarCopia}
              </span>
            </div>
            <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
          </button>

          <button
            type="button"
            disabled={!online || driveLoading || restoreLocked}
            onClick={() => void handleCreateDriveBackup()}
            className="w-full min-h-[58px] px-4 py-3.5 flex items-center justify-between gap-3 text-left bg-white hover:bg-slate-50/90 active:bg-slate-100/80 disabled:opacity-45 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <LiquidGlassIcon
                icon={driveLoading ? RefreshCw : CloudUpload}
                tone="blue"
                size="md"
                iconClassName={driveLoading ? 'animate-spin' : ''}
              />
              <span className="text-[15px] font-medium text-slate-900 truncate">
                {driveLoading ? t.backup.driveCreating : t.backup.guardarDrive}
              </span>
            </div>
            {driveLoading ? (
              <RefreshCw className="h-4 w-4 text-[#009B70] animate-spin shrink-0" />
            ) : (
              <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
            )}
          </button>

          <button
            type="button"
            disabled={!online || restoreLocked}
            onClick={openRestoreModal}
            className="w-full min-h-[58px] px-4 py-3.5 flex items-center justify-between gap-3 text-left bg-white hover:bg-slate-50/90 active:bg-slate-100/80 disabled:opacity-45 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <LiquidGlassIcon icon={Upload} tone="orange" size="md" />
              <span className="text-[15px] font-medium text-slate-900 truncate">
                {t.backup.restaurarArchivo}
              </span>
            </div>
            <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
          </button>

          <button
            type="button"
            disabled={!online || restoreLocked}
            onClick={openHistoryModal}
            className="w-full min-h-[58px] px-4 py-3.5 flex items-center justify-between gap-3 text-left bg-white hover:bg-slate-50/90 active:bg-slate-100/80 disabled:opacity-45 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <LiquidGlassIcon icon={History} tone="indigo" size="md" />
              <span className="text-[15px] font-medium text-slate-900 truncate">
                {t.backup.historialDrive}
              </span>
            </div>
            <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
          </button>
        </div>

        {/* Inline error feedback for Google Drive manual backup */}
        {driveError && (
          <div
            role="alert"
            className="rounded-[14px] border border-[#DC4545]/25 bg-[#DC4545]/8 px-3.5 py-2.5 text-[13px] text-[#B83232] flex items-start justify-between gap-2.5"
          >
            <div className="flex items-start gap-2 min-w-0">
              <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
              <span>{driveError}</span>
            </div>
            <button
              type="button"
              onClick={() => void handleCreateDriveBackup()}
              disabled={!online || driveLoading}
              className="shrink-0 rounded-lg border border-[#DC4545]/30 bg-white px-2.5 py-1 text-[12px] font-semibold text-[#B83232] hover:bg-red-50 cursor-pointer"
            >
              {t.backup.reintentar}
            </button>
          </div>
        )}
      </section>

      {/* Modal 0: Google Drive Backup Created Confirmation */}
      <AdaptiveModal
        open={Boolean(driveCreated)}
        onClose={() => setDriveCreated(null)}
        title={t.backup.guardarDrive}
        headerIcon={<LiquidGlassIcon icon={CloudUpload} tone="blue" size="md" />}
        maxWidthClass="max-w-sm"
      >
        {driveCreated && (
          <SuccessConfirmationPanel
            title={t.backup.driveDoneTitle}
            meta={[
              ...(driveCreatedParts
                ? [
                    {
                      label: t.backup.fechaYHora,
                      value: `${driveCreatedParts.date} · ${driveCreatedParts.time}`,
                    },
                  ]
                : []),
              ...(driveCreated.nombre
                ? [{ label: t.backup.archivoLabel, value: driveCreated.nombre, mono: true }]
                : []),
            ]}
            secondaryAction={
              isSafeDriveUrl(driveCreated.url) ? (
                <a
                  href={driveCreated.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 rounded-[14px] border border-[#009B70]/30 bg-[#E5F5ED]/60 hover:bg-[#E5F5ED] px-4 py-2.5 min-h-[44px] text-[14px] font-semibold text-[#006B52] transition-colors"
                >
                  <span>{t.backup.abrirEnDrive}</span>
                  <ExternalLink className="h-4 w-4" />
                </a>
              ) : undefined
            }
            actionLabel={t.backup.listo}
            onAction={() => setDriveCreated(null)}
          />
        )}
      </AdaptiveModal>

      {/* Modal 1: Descargar copia de seguridad cifrada (.ckbackup) */}
      <AdaptiveModal
        open={downloadModalOpen}
        onClose={closeDownloadModal}
        title={t.backup.downloadModalTitleShort}
        headerIcon={<LiquidGlassIcon icon={ShieldCheck} tone="emerald" size="md" />}
        headerTitleExtra={
          <InfoIconButton
            title={t.backup.encryptionInfoTitle}
            description={`${t.backup.downloadModalDesc} ${t.backup.passwordNotice}`}
          />
        }
        maxWidthClass="max-w-md"
        disableClose={dlBusy}
      >
        {dlStage === 'done' ? (
          <SuccessConfirmationPanel
            title={t.backup.downloadDoneTitle}
            meta={[
              ...(dlCompletedParts
                ? [
                    {
                      label: t.backup.fechaYHora,
                      value: `${dlCompletedParts.date} · ${dlCompletedParts.time}`,
                    },
                  ]
                : []),
              ...(dlFilename
                ? [{ label: t.backup.archivoLabel, value: dlFilename, mono: true }]
                : []),
            ]}
            actionLabel={t.backup.listo}
            onAction={closeDownloadModal}
          />
        ) : dlBusy ? (
          <div className="py-4 space-y-4">
            <div className="rounded-[16px] border border-slate-200/80 bg-[#F7FAF8] divide-y divide-slate-200/70 overflow-hidden">
              {downloadStages.map((st, idx) => {
                const isDone = currentStageIdx > idx;
                const isCurrent = currentStageIdx === idx;
                return (
                  <div
                    key={st.id}
                    className="px-4 py-3.5 flex items-center gap-3"
                  >
                    <div
                      className={`h-7 w-7 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                        isDone
                          ? 'bg-[#009B70] text-white'
                          : isCurrent
                            ? 'bg-[#E5F5ED] text-[#006B52]'
                            : 'bg-slate-200/70 text-slate-400'
                      }`}
                    >
                      {isDone ? (
                        <Check className="h-4 w-4 stroke-[2.5]" />
                      ) : isCurrent ? (
                        <RefreshCw className="h-4 w-4 animate-spin" />
                      ) : (
                        <span className="h-2 w-2 rounded-full bg-current" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-[14.5px] font-semibold ${
                          isDone || isCurrent ? 'text-slate-900' : 'text-slate-400'
                        }`}
                      >
                        {st.label}
                      </p>
                      {isCurrent && st.id === 'preparing' && dlRetrying && (
                        <p className="text-[12.5px] text-[#006B52] mt-0.5">
                          {t.backup.retryingNotice}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <form onSubmit={handleDownloadBackup} className="space-y-4">
            {dlError && (
              <div
                role="alert"
                className="rounded-[14px] border border-[#DC4545]/25 bg-[#DC4545]/8 px-3.5 py-3 text-[13px] text-[#B83232] space-y-2.5"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
                  <span className="leading-snug">{dlError}</span>
                </div>
                {dlCanRetry && (
                  <button
                    type="button"
                    onClick={() => void runDownloadBackup()}
                    disabled={!online}
                    className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#DC4545]/30 bg-white hover:bg-red-50 px-3 py-1.5 text-[12.5px] font-semibold text-[#B83232] cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>{t.backup.reintentar}</span>
                  </button>
                )}
              </div>
            )}

            <div>
              <label
                htmlFor="backup-dl-pw"
                className="block text-[13px] font-semibold text-slate-700 mb-1.5"
              >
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
                  className="w-full min-h-[46px] sm:min-h-[42px] rounded-[13px] border border-slate-200 bg-white pl-3.5 pr-11 py-2 text-[15px] sm:text-[14px] text-slate-900 focus:border-[#009B70] focus:ring-2 focus:ring-[#009B70]/15 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setDlShowPassword((v) => !v)}
                  aria-label={dlShowPassword ? t.backup.hidePassword : t.backup.showPassword}
                  data-ck-eye="dl-password"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {dlShowPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="backup-dl-pw-confirm"
                className="block text-[13px] font-semibold text-slate-700 mb-1.5"
              >
                {t.backup.confirmPasswordLabel}
              </label>
              <div className="relative">
                <input
                  id="backup-dl-pw-confirm"
                  type={dlShowConfirmPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={dlConfirmPassword}
                  onChange={(e) => setDlConfirmPassword(e.target.value)}
                  placeholder={t.backup.confirmPasswordPlaceholder}
                  required
                  className="w-full min-h-[46px] sm:min-h-[42px] rounded-[13px] border border-slate-200 bg-white pl-3.5 pr-11 py-2 text-[15px] sm:text-[14px] text-slate-900 focus:border-[#009B70] focus:ring-2 focus:ring-[#009B70]/15 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setDlShowConfirmPassword((v) => !v)}
                  aria-label={dlShowConfirmPassword ? t.backup.hidePassword : t.backup.showPassword}
                  data-ck-eye="dl-confirm-password"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {dlShowConfirmPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            <p className="rounded-[12px] bg-slate-50 border border-slate-200/75 px-3 py-2.5 text-[12.5px] text-slate-600 flex items-start gap-2 leading-snug">
              <Lock className="h-4 w-4 text-[#009B70] shrink-0 mt-0.5" />
              <span>{t.backup.passwordShortWarning}</span>
            </p>

            <div className="pt-1 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={closeDownloadModal}
                className="hidden sm:inline-flex items-center justify-center rounded-[12px] border border-slate-200 bg-white hover:bg-slate-50 px-4 py-2.5 min-h-[42px] text-[13.5px] font-semibold text-slate-700 cursor-pointer"
              >
                {t.backup.cancelar}
              </button>
              <button
                type="submit"
                disabled={!online}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-[14px] bg-[#009B70] hover:bg-[#006B52] active:scale-[0.99] disabled:opacity-50 text-white px-5 py-3 sm:py-2.5 min-h-[46px] sm:min-h-[42px] text-[15px] sm:text-[13.5px] font-semibold shadow-xs transition-all cursor-pointer"
              >
                <Download className="h-4 w-4" />
                <span>{t.backup.downloadBtn}</span>
              </button>
            </div>
          </form>
        )}
      </AdaptiveModal>

      {/* Modal 2: Historial de copias en Google Drive */}
      <AdaptiveModal
        open={historyModalOpen}
        onClose={() => setHistoryModalOpen(false)}
        title={t.backup.driveHistoryTitle}
        headerIcon={<LiquidGlassIcon icon={History} tone="indigo" size="md" />}
        maxWidthClass="max-w-2xl"
        headerRight={
          <button
            type="button"
            disabled={historyLoading || !online}
            onClick={() => void loadDriveHistory()}
            className="inline-flex items-center gap-1.5 rounded-[10px] border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-[12px] font-semibold text-slate-700 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${historyLoading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{t.backup.actualizarLista}</span>
          </button>
        }
        footer={
          <div className="hidden sm:flex justify-end">
            <button
              type="button"
              onClick={() => setHistoryModalOpen(false)}
              className="rounded-[12px] border border-slate-200 bg-white hover:bg-slate-50 px-4 py-2 min-h-[40px] text-[13.5px] font-semibold text-slate-700 cursor-pointer"
            >
              {t.backup.cerrar}
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          {historyError && (
            <div
              role="alert"
              className="rounded-[12px] border border-[#DC4545]/25 bg-[#DC4545]/8 px-3.5 py-2.5 text-[13px] text-[#B83232] flex items-start gap-2"
            >
              <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
              <span>{historyError}</span>
            </div>
          )}

          {historyLoading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-[13.5px] text-slate-500">
              <RefreshCw className="h-4 w-4 animate-spin text-[#009B70]" />
              <span>{t.common.loading}</span>
            </div>
          ) : historyItems.length === 0 ? (
            <p className="py-8 text-center text-[13.5px] text-slate-500">
              {t.backup.driveHistoryEmpty}
            </p>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block rounded-[14px] border border-slate-200 bg-white overflow-hidden">
                <StickyTableContainer maxHeightClass="max-h-[55vh]">
                  <table className="w-full border-collapse text-[13px] bg-white">
                    <thead>
                      <tr className="text-[11.5px] font-semibold text-slate-600 bg-slate-50 border-b border-slate-200">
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
                            <td
                              className="py-2.5 px-3 font-medium text-slate-900 max-w-[240px] truncate"
                              title={item.nombre}
                            >
                              {item.nombre}
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                              {date}
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                              {time}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span
                                className={`text-[12px] font-semibold ${
                                  kind === 'emergency' ? 'text-[#B45309]' : 'text-[#006B52]'
                                }`}
                              >
                                {kind === 'emergency' ? t.backup.tipoEmergencia : t.backup.tipoManual}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              {safeUrl ? (
                                <a
                                  href={item.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[#006B52] hover:text-[#009B70] font-semibold"
                                >
                                  <span>{t.backup.abrirEnDrive}</span>
                                  <ExternalLink className="h-3.5 w-3.5" />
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

              {/* Mobile Grouped Inset List */}
              <div className="md:hidden rounded-[18px] border border-slate-200/85 bg-white divide-y divide-slate-100 overflow-hidden">
                {historyItems.map((item) => {
                  const { date, time } = formatDateTimeParts(item.fecha);
                  const kind = classifyBackupType(item);
                  const safeUrl = isSafeDriveUrl(item.url);
                  return (
                    <div key={item.id} className="px-3.5 py-3 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-[14px] font-semibold text-slate-900 break-all min-w-0 leading-snug">
                          {item.nombre}
                        </p>
                        <span
                          className={`text-[12px] font-semibold shrink-0 ${
                            kind === 'emergency' ? 'text-[#B45309]' : 'text-[#006B52]'
                          }`}
                        >
                          {kind === 'emergency' ? t.backup.tipoEmergencia : t.backup.tipoManual}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[12.5px] tabular-nums text-slate-500">
                          {date} · {time}
                        </span>
                        {safeUrl && (
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#006B52]"
                          >
                            <span>{t.backup.abrirEnDrive}</span>
                            <ExternalLink className="h-3.5 w-3.5" />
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
      </AdaptiveModal>

      {/* Modal 3: Restaurar copia de seguridad */}
      <AdaptiveModal
        open={restoreModalOpen}
        onClose={closeRestoreModal}
        title={t.backup.restoreModalTitle}
        headerIcon={<LiquidGlassIcon icon={Upload} tone="orange" size="md" />}
        maxWidthClass="max-w-md"
        disableClose={restoreStep === 'restoring' || restoreStep === 'validating' || verifyingUnknown}
      >
        {/* Step 1: Clean file selector (NO step numbers, NO giant dashed box) */}
        {restoreStep === 'select' && (
          <div className="py-2 flex flex-col items-center text-center space-y-4">
            <LiquidGlassIcon icon={FileKey2} tone="indigo" size="xl" />

            <div className="space-y-1">
              <h4 className="text-[17px] font-bold tracking-tight text-slate-900">
                {t.backup.restoreSelectPrompt}
              </h4>
              <p className="text-[13.5px] text-slate-500">{t.backup.restoreFormatHint}</p>
            </div>

            {restoreError && (
              <div
                role="alert"
                className="w-full rounded-[12px] border border-[#DC4545]/25 bg-[#DC4545]/8 px-3.5 py-2.5 text-[13px] text-[#B83232] text-left flex items-start gap-2"
              >
                <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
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

            <div className="w-full pt-1 space-y-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-[14px] bg-[#009B70] hover:bg-[#006B52] active:scale-[0.99] text-white px-4 py-3 min-h-[46px] text-[15px] font-semibold shadow-xs transition-all cursor-pointer"
              >
                <Upload className="h-4 w-4" />
                <span>{t.backup.selectFileShortBtn}</span>
              </button>
              <button
                type="button"
                onClick={closeRestoreModal}
                className="hidden sm:inline-flex w-full items-center justify-center rounded-[12px] border border-slate-200 bg-white hover:bg-slate-50 px-4 py-2.5 text-[13.5px] font-semibold text-slate-700 cursor-pointer"
              >
                {t.backup.cancelar}
              </button>
            </div>
          </div>
        )}

        {/* Step 2: Enter password to decrypt & verify */}
        {restoreStep === 'password' && (
          <form onSubmit={(e) => void handleDecryptAndValidate(e)} className="space-y-4">
            <div className="rounded-[14px] border border-slate-200/85 bg-[#F7FAF8] px-3.5 py-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-slate-500">
                  {t.backup.archivoLabel}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setRestorePassword('');
                    setRestoreShowPassword(false);
                    setRestoreError(null);
                    setRestoreStep('select');
                  }}
                  className="text-[12.5px] font-semibold text-[#006B52] hover:text-[#009B70] cursor-pointer"
                >
                  {t.backup.cambiarArchivo}
                </button>
              </div>
              <p className="font-mono text-[12.5px] font-semibold text-slate-900 break-all leading-snug">
                {restoreFileName}
              </p>
            </div>

            {restoreError && (
              <div
                role="alert"
                className="rounded-[12px] border border-[#DC4545]/25 bg-[#DC4545]/8 px-3.5 py-2.5 text-[13px] text-[#B83232] flex items-start gap-2"
              >
                <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
                <span>{restoreError}</span>
              </div>
            )}

            <div>
              <label
                htmlFor="restore-pw"
                className="block text-[13px] font-semibold text-slate-700 mb-1.5"
              >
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
                  className="w-full min-h-[46px] sm:min-h-[42px] rounded-[13px] border border-slate-200 bg-white pl-3.5 pr-11 py-2 text-[15px] sm:text-[14px] text-slate-900 focus:border-[#009B70] focus:ring-2 focus:ring-[#009B70]/15 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setRestoreShowPassword((v) => !v)}
                  aria-label={restoreShowPassword ? t.backup.hidePassword : t.backup.showPassword}
                  data-ck-eye="restore-password"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {restoreShowPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            <div className="pt-1 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setRestorePassword('');
                  setRestoreShowPassword(false);
                  setRestoreError(null);
                  setRestoreStep('select');
                }}
                className="hidden sm:inline-flex items-center justify-center rounded-[12px] border border-slate-200 bg-white hover:bg-slate-50 px-4 py-2.5 min-h-[42px] text-[13.5px] font-semibold text-slate-700 cursor-pointer"
              >
                {t.backup.volver}
              </button>
              <button
                type="submit"
                disabled={!online}
                className="w-full sm:w-auto inline-flex items-center justify-center rounded-[14px] bg-[#009B70] hover:bg-[#006B52] active:scale-[0.99] disabled:opacity-50 text-white px-5 py-3 sm:py-2.5 min-h-[46px] sm:min-h-[42px] text-[15px] sm:text-[13.5px] font-semibold shadow-xs transition-all cursor-pointer"
              >
                {t.backup.decryptAndValidateBtn}
              </button>
            </div>
          </form>
        )}

        {/* Step 3: Decrypting / Validating */}
        {restoreStep === 'validating' && (
          <div className="py-8 text-center space-y-3">
            <div className="mx-auto h-9 w-9 rounded-full border-2 border-[#009B70] border-t-transparent animate-spin" />
            <p className="text-[14.5px] font-semibold text-slate-800">{restoreBusyText}</p>
          </div>
        )}

        {/* Step 4: Single Compact Comparison Table & Explicit Confirmation */}
        {restoreStep === 'confirm' && restoreValidation && (
          <div className="space-y-3.5">
            {/* Verified header + backup date */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
              <span className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#006B52]">
                <CheckCircle2 className="h-4 w-4 text-[#009B70] shrink-0" />
                <span>{t.backup.copiaVerificada}</span>
              </span>
              <span className="font-mono text-[12.5px] tabular-nums text-slate-500">
                {(() => {
                  const dt = formatDateTimeParts(restoreValidation.respaldo?.fecha);
                  return dt.time !== '—' ? `${dt.date} · ${dt.time}` : dt.date;
                })()}
              </span>
            </div>

            {restoreError && (
              <div
                role="alert"
                className="rounded-[12px] border border-[#DC4545]/25 bg-[#DC4545]/8 px-3 py-2 text-[13px] text-[#B83232] flex items-start gap-2"
              >
                <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0 mt-0.5" />
                <span>{restoreError}</span>
              </div>
            )}

            {/* ONE Compact Comparison Table (solid white, high readability) */}
            <div className="rounded-[14px] border border-slate-200/90 bg-white overflow-hidden">
              <table className="w-full border-collapse text-[14px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200/80 text-[12px] font-semibold text-slate-500">
                    <th className="py-2 px-3 text-left">{t.backup.colInformacion}</th>
                    <th className="py-2 px-3 text-right">{t.backup.colActual}</th>
                    <th className="py-2 px-3 text-right text-[#006B52]">{t.backup.colCopia}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {comparisonRows.map((row) => (
                    <tr key={row.label}>
                      <td className="py-2.5 px-3 font-medium text-slate-700">{row.label}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatNumberCount(row.actual)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#006B52]">
                        {formatNumberCount(row.copia)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Concise Notices */}
            <div className="space-y-1.5 text-[13px] leading-snug">
              <div className="rounded-[12px] border border-[#DC4545]/25 bg-[#DC4545]/8 px-3 py-2 text-[#B83232] font-medium flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-[#DC4545] shrink-0" />
                <span>{t.backup.warningReplaceShort}</span>
              </div>
              <div className="rounded-[12px] bg-[#F7FAF8] border border-slate-200/80 px-3 py-2 text-slate-600 flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#009B70] shrink-0" />
                <span>{t.backup.emergencyNoticeShort}</span>
              </div>
            </div>

            {/* Mandatory Confirmation Checkbox */}
            <label className="flex items-center gap-3 rounded-[14px] border border-slate-200 bg-white px-3.5 py-2.5 min-h-[46px] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={restoreConfirmedCheck}
                onChange={(e) => setRestoreConfirmedCheck(e.target.checked)}
                className="h-4.5 w-4.5 rounded border-slate-300 accent-[#DC4545] cursor-pointer shrink-0"
              />
              <span className="text-[13.5px] font-semibold text-slate-900 leading-snug">
                {t.backup.confirmCheckboxLabel}
              </span>
            </label>

            <div className="pt-0.5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={closeRestoreModal}
                className="hidden sm:inline-flex items-center justify-center rounded-[12px] border border-slate-200 bg-white hover:bg-slate-50 px-4 py-2.5 min-h-[42px] text-[13.5px] font-semibold text-slate-700 cursor-pointer"
              >
                {t.backup.cancelar}
              </button>
              <button
                type="button"
                disabled={!restoreConfirmedCheck || !online}
                onClick={() => void handleExecuteRestore()}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-[14px] bg-[#DC4545] hover:bg-[#B83232] disabled:bg-slate-200 disabled:text-slate-500 text-white px-5 py-3 sm:py-2.5 min-h-[46px] sm:min-h-[42px] text-[15px] sm:text-[13.5px] font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <RotateCcw className="h-4 w-4" />
                <span>{t.backup.restaurarBtn}</span>
              </button>
            </div>
          </div>
        )}

        {/* Step 5: Blocking Restore & Full Resync Progress */}
        {restoreStep === 'restoring' && (
          <div className="py-8 text-center space-y-3.5">
            <div className="mx-auto h-9 w-9 rounded-full border-2 border-[#009B70] border-t-transparent animate-spin" />
            <div className="space-y-1">
              <p className="text-[16px] font-bold text-slate-900">{t.backup.restaurandoTitle}</p>
              <p className="text-[13.5px] text-slate-600 leading-relaxed max-w-sm mx-auto">
                {restoreBusyText || t.backup.restaurandoSubtitle}
              </p>
            </div>
          </div>
        )}

        {/* Revision Changed Conflict */}
        {restoreStep === 'revision_changed' && (
          <div className="space-y-4">
            <div className="rounded-[14px] border border-[#E89B19]/35 bg-[#E89B19]/10 p-3.5 flex items-start gap-2.5 text-[#7C4E00] text-[13.5px]">
              <AlertTriangle className="h-4 w-4 text-[#E89B19] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold">{t.backup.revisionChangedTitle}</p>
                <p className="leading-relaxed">{t.backup.revisionChangedDesc}</p>
                {restoreError && <p className="text-[12.5px] opacity-90">{restoreError}</p>}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={closeRestoreModal}
                className="hidden sm:inline-flex items-center justify-center rounded-[12px] border border-slate-200 bg-white hover:bg-slate-50 px-4 py-2.5 text-[13.5px] font-semibold text-slate-700 cursor-pointer"
              >
                {t.backup.cancelar}
              </button>
              <button
                type="button"
                disabled={!online}
                onClick={() => void handleRevalidateAfterConflict()}
                className="w-full sm:w-auto inline-flex items-center justify-center rounded-[14px] bg-[#009B70] hover:bg-[#006B52] disabled:opacity-50 text-white px-5 py-3 sm:py-2.5 min-h-[46px] sm:min-h-[42px] text-[15px] sm:text-[13.5px] font-semibold cursor-pointer"
              >
                {t.backup.revalidarBtn}
              </button>
            </div>
          </div>
        )}

        {/* Unknown Network Outcome (NO auto-retry) */}
        {restoreStep === 'unknown' && (
          <div className="space-y-4">
            <div className="rounded-[14px] border border-[#E89B19]/35 bg-[#E89B19]/10 p-3.5 flex items-start gap-2.5 text-[#7C4E00] text-[13.5px]">
              <AlertTriangle className="h-4 w-4 text-[#E89B19] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold">{t.backup.unknownStateTitle}</p>
                <p className="leading-relaxed">{t.backup.unknownStateDesc}</p>
                {restoreError && <p className="text-[12.5px] opacity-90">{restoreError}</p>}
              </div>
            </div>

            {unknownVerifiedMsg && (
              <div className="rounded-[12px] border border-[#009B70]/25 bg-[#E5F5ED]/80 px-3.5 py-2.5 text-[13px] text-[#006B52] flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#009B70] shrink-0 mt-0.5" />
                <span>{unknownVerifiedMsg}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={verifyingUnknown}
                onClick={closeRestoreModal}
                className="hidden sm:inline-flex items-center justify-center rounded-[12px] border border-slate-200 bg-white hover:bg-slate-50 px-4 py-2.5 text-[13.5px] font-semibold text-slate-700 cursor-pointer"
              >
                {t.backup.cerrar}
              </button>
              <button
                type="button"
                disabled={verifyingUnknown || !online}
                onClick={() => void handleVerifyUnknownState()}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-[14px] bg-[#009B70] hover:bg-[#006B52] disabled:opacity-50 text-white px-5 py-3 sm:py-2.5 min-h-[46px] sm:min-h-[42px] text-[15px] sm:text-[13.5px] font-semibold cursor-pointer"
              >
                <RefreshCw className={`h-4 w-4 ${verifyingUnknown ? 'animate-spin' : ''}`} />
                <span>
                  {verifyingUnknown ? t.backup.verificandoEstado : t.backup.verificarEstadoBtn}
                </span>
              </button>
            </div>
          </div>
        )}

        {/* Final Success Screen */}
        {restoreStep === 'success' && (
          <SuccessConfirmationPanel
            title={t.backup.restoreSuccessTitle}
            subtitle={t.backup.restoreSuccessDesc}
            meta={
              restoreResult?.emergencia?.nombre
                ? [
                    {
                      label: t.backup.emergencyBackupCreated,
                      value: restoreResult.emergencia.nombre,
                      mono: true,
                    },
                  ]
                : undefined
            }
            secondaryAction={
              restoreResult?.emergencia && isSafeDriveUrl(restoreResult.emergencia.url) ? (
                <a
                  href={restoreResult.emergencia.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 rounded-[14px] border border-[#009B70]/30 bg-[#E5F5ED]/60 hover:bg-[#E5F5ED] px-4 py-2.5 min-h-[44px] text-[14px] font-semibold text-[#006B52] transition-colors"
                >
                  <span>{t.backup.abrirEnDrive}</span>
                  <ExternalLink className="h-4 w-4" />
                </a>
              ) : undefined
            }
            actionLabel={t.backup.listo}
            onAction={closeRestoreModal}
          />
        )}
      </AdaptiveModal>
    </>
  );
};
