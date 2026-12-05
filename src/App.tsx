import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppShell } from './components/AppShell';
import { InitialSyncScreen } from './components/InitialSyncScreen';
import { PinLoginScreen, type BackendHealthState } from './components/PinLoginScreen';
import { I18nProvider, useI18n } from './i18n/I18nContext';
import {
  getVaultStatus,
  initializeVaultForOnlineLogin,
  lockLocalVault,
  readActiveGestionLocal,
  readCuentasLocal,
  readGestionesLocal,
  readLatestTcLocal,
  readPendientesLocal,
  saveActiveGestionLocal,
  unlockLocalVault,
  useLocalDataVersion,
} from './local/store';
import { computeResumenInicioLocal } from './local/accountingEngine';
import { normalizeTc } from './local/normalizers';
import {
  getSyncStatusSnapshot,
  hydrateSyncStatusFromVault,
  notifyNetworkConnectivity,
  refreshOfficialReportsForGestion,
  setPendingAuthPromise,
  subscribeSyncStatus,
  triggerSync,
  type SyncStatusSnapshot,
} from './local/syncEngine';
import { backendService, clearSessionToken, setOnSessionExpired } from './services/backend';
import type {
  AccountItem,
  ExchangeRateInfo,
  GestionItem,
  NavRoute,
  PendingRecurrentItem,
  PeriodSummaryData,
} from './types/accounting';
import { ALL_GESTIONES_ID, isAllGestiones } from './utils/format';
import { AjustesView } from './views/AjustesView';
import { BalanceGeneralView } from './views/BalanceGeneralView';
import { ConciliacionView } from './views/ConciliacionView';
import { EstadoResultadosView } from './views/EstadoResultadosView';
import { IglesiaView } from './views/IglesiaView';
import { InicioView } from './views/InicioView';
import { LibroDiarioView } from './views/LibroDiarioView';
import { LibroMayorView } from './views/LibroMayorView';
import { MasView } from './views/MasView';
import { PlanCuentasView } from './views/PlanCuentasView';
import { RecurrentesView } from './views/RecurrentesView';
import { ReportesView } from './views/ReportesView';

type AppPhase = 'locked' | 'initial_sync' | 'ready';

const SYNC_INTERVAL_MS = 60_000;
const FOCUS_THROTTLE_MS = 15_000;

const ContaKlassenApp: React.FC = () => {
  const { t } = useI18n();
  const localVersion = useLocalDataVersion();

  const [phase, setPhase] = useState<AppPhase>('locked');
  const [hasLocalVault, setHasLocalVault] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [health, setHealth] = useState<BackendHealthState>({
    checked: false,
    ok: false,
    checking: false,
    version: null,
  });
  const [syncState, setSyncState] = useState<SyncStatusSnapshot>(getSyncStatusSnapshot);

  const [activeRoute, setActiveRoute] = useState<NavRoute>('inicio');
  const [selectedLedgerAccount, setSelectedLedgerAccount] = useState('');

  // Reactive local-first state hydrated from encrypted IndexedDB
  const [gestiones, setGestiones] = useState<GestionItem[]>([]);
  const [activeGestion, setActiveGestion] = useState('');
  const [selectedGestion, setSelectedGestion] = useState('');
  const [tc, setTc] = useState<ExchangeRateInfo | null>(null);
  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [summary, setSummary] = useState<PeriodSummaryData | null>(null);
  const [pendingRecurrences, setPendingRecurrences] = useState<PendingRecurrentItem[]>([]);

  const lastFocusSyncAtRef = useRef<number>(0);
  const tcFallbackFetchedRef = useRef<boolean>(false);

  // Subscribe to background sync status updates
  useEffect(() => {
    return subscribeSyncStatus(setSyncState);
  }, []);

  const resetMemoryState = useCallback(() => {
    tcFallbackFetchedRef.current = false;
    setSummary(null);
    setPendingRecurrences([]);
    setAccounts([]);
    setGestiones([]);
    setActiveGestion('');
    setSelectedGestion('');
    setTc(null);
  }, []);

  const loadFromLocalDb = useCallback(async (activeOverride?: string) => {
    const [localGestiones, savedActiveGestion, localTc, localAccounts] = await Promise.all([
      readGestionesLocal(),
      readActiveGestionLocal(),
      readLatestTcLocal(),
      readCuentasLocal(),
    ]);

    const candidateActive =
      (activeOverride && !isAllGestiones(activeOverride) ? activeOverride : '') ||
      (savedActiveGestion && !isAllGestiones(savedActiveGestion) ? savedActiveGestion : '') ||
      (localGestiones.find((g) => g.activa)?.id ?? localGestiones[0]?.id ?? '');

    const [localSummaryRes, localPendientes] = await Promise.all([
      computeResumenInicioLocal(candidateActive),
      readPendientesLocal(candidateActive),
    ]);

    setGestiones(localGestiones);
    setActiveGestion(candidateActive);
    setSelectedGestion((prev) => (prev ? prev : candidateActive));
    if (localTc && localTc.valor !== null) {
      setTc(localTc);
    } else if (typeof navigator !== 'undefined' && navigator.onLine && !tcFallbackFetchedRef.current) {
      tcFallbackFetchedRef.current = true;
      void backendService.tcGet().then((res) => {
        if (res.ok && res.data) {
          const serverTc = normalizeTc(res.data);
          if (serverTc && serverTc.valor !== null) {
            setTc(serverTc);
          }
        }
      });
    } else {
      setTc(localTc);
    }
    setAccounts(localAccounts);
    setSummary(localSummaryRes.data);
    setPendingRecurrences(localPendientes);
  }, []);

  // Re-hydrate core global views instantaneously whenever IndexedDB commits atomically
  useEffect(() => {
    if (phase === 'ready') {
      void loadFromLocalDb(activeGestion || undefined);
    }
  }, [phase, localVersion, loadFromLocalDb, activeGestion]);

  const checkHealth = useCallback(async () => {
    if (!navigator.onLine) {
      setHealth((prev) => ({ ...prev, checking: false, ok: false }));
      return;
    }
    setHealth((prev) => ({ ...prev, checking: true }));
    const res = await backendService.health();
    if (res.ok) {
      setHealth({
        checked: true,
        ok: true,
        checking: false,
        version: res.version ?? null,
        error: null,
      });
    } else {
      setHealth({
        checked: true,
        ok: false,
        checking: false,
        version: res.version ?? null,
        code: res.code,
        error: res.error,
      });
    }
  }, []);

  // Fast startup: inspect local IndexedDB vault immediately (never blocks PIN screen on GAS)
  useEffect(() => {
    let active = true;
    getVaultStatus()
      .then((status) => {
        if (!active) return;
        setHasLocalVault(status.hasVault && status.initialSyncCompleted);
        void hydrateSyncStatusFromVault();
      })
      .catch(() => {});

    void checkHealth();
    return () => {
      active = false;
    };
  }, [checkHealth]);

  // Register global session expiry handler (locks local vault if server rejects session)
  useEffect(() => {
    setOnSessionExpired(() => {
      void lockLocalVault();
      resetMemoryState();
      setPhase('locked');
    });
    return () => setOnSessionExpired(null);
  }, [resetMemoryState]);

  // Automatic Manifest Sync checks (open, return to app, online recovery, 60s visible interval)
  useEffect(() => {
    if (phase !== 'ready') return;

    const handleOnline = () => {
      notifyNetworkConnectivity(true);
      void triggerSync({ reason: 'online' });
    };

    const handleOffline = () => {
      notifyNetworkConnectivity(false);
    };

    const triggerReturnSync = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      const now = Date.now();
      if (now - lastFocusSyncAtRef.current < FOCUS_THROTTLE_MS) return;
      lastFocusSyncAtRef.current = now;
      void triggerSync({ reason: 'visibility' });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        triggerReturnSync();
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('focus', triggerReturnSync);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void triggerSync({ reason: 'interval' });
      }
    }, SYNC_INTERVAL_MS);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('focus', triggerReturnSync);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.clearInterval(intervalId);
    };
  }, [phase]);

  const runFirstDownload = useCallback(async () => {
    const result = await triggerSync({ isFirstDownload: true, reason: 'open' });
    if (result.ok) {
      setHasLocalVault(true);
      await loadFromLocalDb();
      setPhase('ready');
    }
  }, [loadFromLocalDb]);

  const handleLoginPin = async (pin: string) => {
    setAuthError(null);
    const vaultStatus = await getVaultStatus();

    // FAST LOCAL-FIRST PATH: If encrypted vault + completed initial sync exist, unlock immediately!
    if (vaultStatus.hasVault && vaultStatus.initialSyncCompleted) {
      const unlocked = await unlockLocalVault(pin);
      if (unlocked) {
        await hydrateSyncStatusFromVault();
        await loadFromLocalDb();
        setPhase('ready');

        // Immediately sync in background without blocking the UI
        if (navigator.onLine) {
          const authTask = (async () => {
            const loginRes = await backendService.authLogin(pin);
            if (!loginRes.ok) {
              const code = (loginRes.code || '').toUpperCase();
              if (code === 'INVALID_PIN' || code === 'WRONG_PIN' || code === 'INVALID_CREDENTIALS') {
                await lockLocalVault();
                clearSessionToken();
                resetMemoryState();
                setAuthError(loginRes.error);
                setPhase('locked');
                return false;
              }
            }
            return true;
          })().finally(() => {
            setPendingAuthPromise(null);
          });
          setPendingAuthPromise(authTask);
          void authTask.then((canSync) => {
            if (canSync) {
              return triggerSync({ reason: 'open' });
            }
            return undefined;
          });
        } else {
          notifyNetworkConnectivity(false);
        }

        return { ok: true };
      }

      // Local PIN decrypt failed: if offline, reject immediately (zero auth bypass!)
      if (!navigator.onLine) {
        return { ok: false, error: t.auth.offlineInvalidPin };
      }
    }

    // FIRST LOGIN ON DEVICE (or PIN changed on another device): verify online with Google Apps Script
    if (!navigator.onLine) {
      return { ok: false, error: t.auth.offlineFirstLoginError };
    }

    const res = await backendService.authLogin(pin);
    if (!res.ok) {
      if (res.code === 'MISSING_API_KEY' || res.code === 'MISSING_GAS_URL') {
        setHealth({
          checked: true,
          ok: false,
          checking: false,
          version: res.version ?? null,
          code: res.code,
          error: res.error,
        });
      }
      return { ok: false, error: res.error, code: res.code };
    }

    const { existingVaultUnlocked } = await initializeVaultForOnlineLogin(pin);
    const postStatus = await getVaultStatus();

    if (existingVaultUnlocked && postStatus.initialSyncCompleted) {
      await hydrateSyncStatusFromVault();
      await loadFromLocalDb();
      setPhase('ready');
      void triggerSync({ reason: 'open' });
    } else {
      setPhase('initial_sync');
      void runFirstDownload();
    }

    return { ok: true };
  };

  const handleLogout = async () => {
    // Immediately lock local encrypted vault & purge in-memory data
    await lockLocalVault();
    resetMemoryState();
    setActiveRoute('inicio');
    setPhase('locked');

    if (navigator.onLine) {
      await backendService.authLogout().catch(() => {});
    }
    clearSessionToken();

    const status = await getVaultStatus().catch(() => null);
    if (status) {
      setHasLocalVault(status.hasVault && status.initialSyncCompleted);
    }
    void checkHealth();
  };

  const handleSelectActiveGestion = async (gestionId: string) => {
    if (!gestionId || isAllGestiones(gestionId)) return;
    setActiveGestion(gestionId);
    setSelectedGestion(gestionId);
    await saveActiveGestionLocal(gestionId);
    await loadFromLocalDb(gestionId);

    // Sync active fiscal year preference & official report references in background when online
    if (navigator.onLine) {
      void refreshOfficialReportsForGestion(gestionId);
      void backendService.gestionesSelect(gestionId).then((res) => {
        if (res.ok) {
          void triggerSync({ reason: 'mutation' });
        }
      });
    }
  };

  const handleSelectHeaderGestion = async (gestionId: string) => {
    if (isAllGestiones(gestionId)) {
      // Query/view filter only — never overwrite persisted active accounting gestión
      setSelectedGestion(ALL_GESTIONES_ID);
      return;
    }
    await handleSelectActiveGestion(gestionId);
  };

  const handleOpenLedgerAccount = (accountCode: string) => {
    setSelectedLedgerAccount(accountCode);
    setActiveRoute('mayor');
  };

  if (phase === 'locked') {
    return (
      <PinLoginScreen
        onSubmitPin={handleLoginPin}
        health={health}
        hasLocalVault={hasLocalVault}
        initialError={authError}
        onCheckHealth={checkHealth}
      />
    );
  }

  if (phase === 'initial_sync') {
    return (
      <InitialSyncScreen
        syncState={syncState}
        onRetry={() => void runFirstDownload()}
        onLogout={() => void handleLogout()}
      />
    );
  }

  return (
    <AppShell
      activeRoute={activeRoute}
      onNavigate={setActiveRoute}
      gestiones={gestiones}
      selectedGestion={selectedGestion}
      onSelectGestion={(g) => void handleSelectHeaderGestion(g)}
      tc={tc}
      syncState={syncState}
      onManualSync={() => void triggerSync({ reason: 'manual' })}
      onLogout={() => void handleLogout()}
    >
      {activeRoute === 'inicio' && (
        <InicioView
          accounts={accounts}
          defaultTc={tc?.valor ?? null}
          summary={summary}
          pendingRecurrences={pendingRecurrences}
          loading={false}
          error={null}
          onRetry={() => void triggerSync({ reason: 'manual' })}
          onNavigate={setActiveRoute}
        />
      )}

      {activeRoute === 'diario' && (
        <LibroDiarioView
          selectedGestion={selectedGestion}
          accounts={accounts}
          defaultTc={tc?.valor ?? null}
        />
      )}

      {activeRoute === 'resultados' && (
        <EstadoResultadosView
          selectedGestion={selectedGestion}
          onOpenLedgerAccount={handleOpenLedgerAccount}
        />
      )}

      {activeRoute === 'balance' && (
        <BalanceGeneralView
          selectedGestion={selectedGestion}
          defaultTc={tc?.valor ?? null}
          onOpenLedgerAccount={handleOpenLedgerAccount}
        />
      )}

      {activeRoute === 'mas' && (
        <MasView onNavigate={setActiveRoute} onLogout={() => void handleLogout()} />
      )}

      {activeRoute === 'mayor' && (
        <LibroMayorView
          selectedGestion={selectedGestion}
          accounts={accounts}
          selectedAccount={selectedLedgerAccount}
          defaultTc={tc?.valor ?? null}
          onSelectAccount={setSelectedLedgerAccount}
        />
      )}

      {activeRoute === 'cuentas' && (
        <PlanCuentasView
          accounts={accounts}
          onOpenLedgerAccount={handleOpenLedgerAccount}
        />
      )}

      {activeRoute === 'iglesia' && (
        <IglesiaView
          selectedGestion={selectedGestion}
          activeGestion={activeGestion}
          accounts={accounts}
          defaultTc={tc?.valor ?? null}
        />
      )}

      {activeRoute === 'conciliacion' && <ConciliacionView selectedGestion={activeGestion} />}

      {activeRoute === 'recurrentes' && <RecurrentesView selectedGestion={activeGestion} />}

      {activeRoute === 'reportes' && (
        <ReportesView selectedGestion={selectedGestion} onNavigate={setActiveRoute} />
      )}

      {activeRoute === 'ajustes' && (
        <AjustesView
          gestiones={gestiones}
          selectedGestion={activeGestion}
          onSelectGestion={(g) => void handleSelectActiveGestion(g)}
          onLogout={() => void handleLogout()}
        />
      )}
    </AppShell>
  );
};

export default function App() {
  return (
    <I18nProvider>
      <ContaKlassenApp />
    </I18nProvider>
  );
}
