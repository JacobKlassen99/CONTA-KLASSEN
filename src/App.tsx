import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { AppShell, type MobileSubBackConfig } from './components/AppShell';
import { ErrorBoundary } from './components/ErrorBoundary';
import { InitialSyncScreen } from './components/InitialSyncScreen';
import { PinLoginScreen, type BackendHealthState } from './components/PinLoginScreen';
import { TcUpdateModal } from './components/TcUpdateModal';
import { I18nProvider, useI18n } from './i18n/I18nContext';
import {
  clearSettingsCache,
  markTcStatusRefreshed,
  preloadSettingsFromLocalDb,
} from './local/settingsCache';
import {
  getVaultStatus,
  initializeVaultForOnlineLogin,
  lockLocalVault,
  readActiveGestionLocal,
  readCuentasLocal,
  readGestionesLocal,
  readLatestTcLocal,
  readPendientesLocal,
  readTcModeLocal,
  saveActiveGestionLocal,
  unlockLocalVault,
  useLocalDataVersion,
} from './local/store';
import { computeResumenInicioLocal } from './local/accountingEngine';
import {
  fetchTcStatus,
  getSyncStatusSnapshot,
  hydrateSyncStatusFromVault,
  notifyNetworkConnectivity,
  runRecurrentesGenerate,
  setPendingAuthPromise,
  subscribeRestoreCompleted,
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
  TcMode,
} from './types/accounting';
import type { PersistedDiarioViewState } from './utils/diarioFilters';
import { ALL_GESTIONES_ID, isAllGestiones, todayIsoDate } from './utils/format';
import { AjustesView } from './views/AjustesView';
import { BalanceGeneralView } from './views/BalanceGeneralView';
import { EstadoResultadosView } from './views/EstadoResultadosView';
import { InicioView } from './views/InicioView';
import { LibroDiarioView } from './views/LibroDiarioView';
import { LibroMayorView } from './views/LibroMayorView';
import { MasView } from './views/MasView';

const ConciliacionView = lazy(() => import('./views/ConciliacionView').then((m) => ({ default: m.ConciliacionView })));
const IglesiaView = lazy(() => import('./views/IglesiaView').then((m) => ({ default: m.IglesiaView })));
const PlanCuentasView = lazy(() => import('./views/PlanCuentasView').then((m) => ({ default: m.PlanCuentasView })));
const RecurrentesView = lazy(() => import('./views/RecurrentesView').then((m) => ({ default: m.RecurrentesView })));
const ReportesView = lazy(() => import('./views/ReportesView').then((m) => ({ default: m.ReportesView })));

type AppPhase = 'locked' | 'initial_sync' | 'ready';

const SYNC_INTERVAL_MS = 60_000;
const FOCUS_THROTTLE_MS = 15_000;
const PRIMARY_TAB_ROUTES: NavRoute[] = ['inicio', 'diario', 'resultados', 'balance', 'mas'];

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
  const [routeHistory, setRouteHistory] = useState<NavRoute[]>([]);
  const [mobileSubBack, setMobileSubBack] = useState<MobileSubBackConfig | null>(null);
  const [selectedLedgerAccount, setSelectedLedgerAccount] = useState('');
  const [diarioFilterState, setDiarioFilterState] = useState<PersistedDiarioViewState>({
    desde: '',
    hasta: '',
    cuenta: '',
    search: '',
    originFilter: 'movimientos',
    columnFilters: {},
  });

  // Reactive local-first state hydrated from encrypted IndexedDB
  const [gestiones, setGestiones] = useState<GestionItem[]>([]);
  const [activeGestion, setActiveGestion] = useState('');
  const [selectedGestion, setSelectedGestion] = useState('');
  const [tc, setTc] = useState<ExchangeRateInfo | null>(null);
  const [tcMode, setTcMode] = useState<TcMode>('MANUAL');
  const [showTcModal, setShowTcModal] = useState(false);
  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [summary, setSummary] = useState<PeriodSummaryData | null>(null);
  const [pendingRecurrences, setPendingRecurrences] = useState<PendingRecurrentItem[]>([]);

  const lastFocusSyncAtRef = useRef<number>(0);
  const tcFallbackFetchedRef = useRef<boolean>(false);
  const startupGenerateDoneRef = useRef<boolean>(false);
  const lastAutoDayRef = useRef<string>(todayIsoDate());
  const scrollByRouteRef = useRef<Partial<Record<NavRoute, number>>>({});

  // Subscribe to background sync status updates
  useEffect(() => {
    return subscribeSyncStatus(setSyncState);
  }, []);

  const restoreScrollForRoute = useCallback((route: NavRoute, resetIfMissing = false) => {
    if (typeof window === 'undefined') return;
    const saved = scrollByRouteRef.current[route];
    window.requestAnimationFrame(() => {
      window.scrollTo({
        top: saved !== undefined ? saved : resetIfMissing ? 0 : 0,
        behavior: 'instant' as ScrollBehavior,
      });
    });
  }, []);

  const handleNavigate = useCallback(
    (nextRoute: NavRoute, options?: { pushHistory?: boolean }) => {
      if (nextRoute === activeRoute) return;
      if (typeof window !== 'undefined') {
        scrollByRouteRef.current[activeRoute] = window.scrollY;
      }
      const isPrimary = PRIMARY_TAB_ROUTES.includes(nextRoute);
      if (options?.pushHistory) {
        setRouteHistory((prev) => [...prev.slice(-12), activeRoute]);
      } else if (isPrimary) {
        setRouteHistory([]);
      } else {
        setRouteHistory((prev) => [...prev.slice(-12), activeRoute]);
      }
      setActiveRoute(nextRoute);
      restoreScrollForRoute(nextRoute, true);
    },
    [activeRoute, restoreScrollForRoute]
  );

  const handleGoBack = useCallback(() => {
    if (typeof window !== 'undefined') {
      scrollByRouteRef.current[activeRoute] = window.scrollY;
    }
    setRouteHistory((prev) => {
      if (prev.length > 0) {
        const target = prev[prev.length - 1];
        setActiveRoute(target);
        restoreScrollForRoute(target);
        return prev.slice(0, -1);
      }
      setActiveRoute('mas');
      restoreScrollForRoute('mas');
      return [];
    });
  }, [activeRoute, restoreScrollForRoute]);

  // Ensure any sub-view contextual back override clears when leaving that route
  useEffect(() => {
    if (activeRoute !== 'ajustes') {
      setMobileSubBack(null);
    }
  }, [activeRoute]);

  const resetMemoryState = useCallback(() => {
    tcFallbackFetchedRef.current = false;
    startupGenerateDoneRef.current = false;
    lastAutoDayRef.current = todayIsoDate();
    scrollByRouteRef.current = {};
    clearSettingsCache();
    setMobileSubBack(null);
    setRouteHistory([]);
    setShowTcModal(false);
    setSummary(null);
    setPendingRecurrences([]);
    setAccounts([]);
    setGestiones([]);
    setActiveGestion('');
    setSelectedGestion('');
    setTc(null);
    setTcMode('MANUAL');
    setDiarioFilterState({
      desde: '',
      hasta: '',
      cuenta: '',
      search: '',
      originFilter: 'movimientos',
      columnFilters: {},
    });
  }, []);

  const loadFromLocalDb = useCallback(async (activeOverride?: string) => {
    const [localGestiones, savedActiveGestion, localTc, localTcMode, localAccounts] = await Promise.all([
      readGestionesLocal(),
      readActiveGestionLocal(),
      readLatestTcLocal(),
      readTcModeLocal(),
      readCuentasLocal(),
    ]);

    const validGestionIds = new Set(localGestiones.map((g) => g.id));
    const pickValid = (id?: string): string => {
      if (!id || isAllGestiones(id)) return '';
      if (localGestiones.length === 0 || validGestionIds.has(id)) return id;
      return '';
    };

    const fallbackGestion =
      localGestiones.find((g) => g.activa && !g.cerrada)?.id ??
      localGestiones.find((g) => g.activa)?.id ??
      localGestiones.find((g) => !g.cerrada)?.id ??
      localGestiones[0]?.id ??
      '';

    const candidateActive =
      pickValid(activeOverride) || pickValid(savedActiveGestion) || fallbackGestion;

    // Persist repaired active gestion if the previously saved one was deleted on the server
    if (
      candidateActive &&
      savedActiveGestion &&
      savedActiveGestion !== candidateActive &&
      localGestiones.length > 0 &&
      !validGestionIds.has(savedActiveGestion)
    ) {
      void saveActiveGestionLocal(candidateActive).catch(() => {});
    }

    const [localSummaryRes, localPendientes] = await Promise.all([
      computeResumenInicioLocal(candidateActive),
      readPendientesLocal(),
      preloadSettingsFromLocalDb(),
    ]);

    setGestiones(localGestiones);
    setActiveGestion(candidateActive);
    setSelectedGestion((prev) => {
      if (!prev) return candidateActive;
      if (isAllGestiones(prev)) return prev;
      if (localGestiones.length > 0 && !validGestionIds.has(prev)) {
        return candidateActive;
      }
      return prev;
    });
    setTcMode(localTc?.modo ?? localTcMode);
    if (localTc && localTc.valor !== null) {
      setTc(localTc);
    } else if (typeof navigator !== 'undefined' && navigator.onLine && !tcFallbackFetchedRef.current) {
      tcFallbackFetchedRef.current = true;
      void fetchTcStatus().then((res) => {
        if (res.ok && res.data) {
          markTcStatusRefreshed();
          if (res.data.valor !== null) setTc(res.data);
          if (res.data.modo) setTcMode(res.data.modo);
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

  // Reset accounting view caches & reload fresh active gestión/TC/accounts after a backup restore (local or other tab)
  useEffect(() => {
    return subscribeRestoreCompleted(() => {
      tcFallbackFetchedRef.current = false;
      setSelectedLedgerAccount('');
      setActiveGestion('');
      setSelectedGestion('');
      void loadFromLocalDb();
    });
  }, [loadFromLocalDb]);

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

  // Automatic Manifest Sync checks + recurrentes.generate (session start, online recovery, day rollover)
  useEffect(() => {
    if (phase !== 'ready') return;

    const maybeRunDayRolloverGenerate = () => {
      const today = todayIsoDate();
      if (today !== lastAutoDayRef.current) {
        lastAutoDayRef.current = today;
        if (navigator.onLine) {
          void runRecurrentesGenerate({ trigger: 'day_rollover' });
        }
      }
    };

    if (!startupGenerateDoneRef.current && navigator.onLine) {
      startupGenerateDoneRef.current = true;
      lastAutoDayRef.current = todayIsoDate();
      void runRecurrentesGenerate({ trigger: 'session_start' });
      void fetchTcStatus()
        .then((res) => {
          if (res.ok) markTcStatusRefreshed();
        })
        .catch(() => {});
    }

    const handleOnline = () => {
      notifyNetworkConnectivity(true);
      void triggerSync({ reason: 'online' });
      lastAutoDayRef.current = todayIsoDate();
      void runRecurrentesGenerate({ trigger: 'online_recovery' });
    };

    const handleOffline = () => {
      notifyNetworkConnectivity(false);
    };

    const triggerReturnSync = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      maybeRunDayRolloverGenerate();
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
        maybeRunDayRolloverGenerate();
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

    // Sync active fiscal year preference in background without triggering batch report refreshes
    if (navigator.onLine) {
      void backendService.gestionesSelect(gestionId).then((res) => {
        if (res.ok) {
          void triggerSync({ reason: 'mutation' });
        }
      });
    }
  };

  const handleSelectHeaderGestion = async (gestionId: string) => {
    // Consultation view filter only — never alters persisted activeGestion or calls GAS/report refreshes
    setSelectedGestion(isAllGestiones(gestionId) ? ALL_GESTIONES_ID : gestionId);
  };

  const handleGestionLifecycleComplete = async (
    nextGestionId?: string,
    options?: { isReopen?: boolean }
  ) => {
    const localGestiones = await readGestionesLocal().catch(() => gestiones);
    const validIds = new Set(localGestiones.map((g) => g.id));
    const requested = nextGestionId && !isAllGestiones(nextGestionId) ? nextGestionId : '';

    if (options?.isReopen) {
      // Reopening a historical year must keep the current operational open year as activeGestion
      const currentActiveObj = localGestiones.find((g) => g.id === activeGestion);
      const preservedActive =
        (currentActiveObj && !currentActiveObj.cerrada ? currentActiveObj.id : '') ||
        localGestiones.find((g) => g.activa && !g.cerrada)?.id ||
        [...localGestiones]
          .filter((g) => !g.cerrada)
          .sort((a, b) => (b.anio ?? 0) - (a.anio ?? 0))[0]?.id ||
        (activeGestion && validIds.has(activeGestion) ? activeGestion : '') ||
        requested;

      if (preservedActive) {
        setActiveGestion(preservedActive);
        await saveActiveGestionLocal(preservedActive).catch(() => {});
      }
      if (requested && (localGestiones.length === 0 || validIds.has(requested))) {
        setSelectedGestion(requested);
      } else if (preservedActive) {
        setSelectedGestion(preservedActive);
      }
      await loadFromLocalDb(preservedActive || undefined);
      return;
    }

    const resolvedTarget =
      (requested && (localGestiones.length === 0 || validIds.has(requested)) ? requested : '') ||
      (activeGestion && validIds.has(activeGestion) ? activeGestion : '') ||
      localGestiones.find((g) => g.activa && !g.cerrada)?.id ||
      localGestiones.find((g) => g.activa)?.id ||
      localGestiones.find((g) => !g.cerrada)?.id ||
      localGestiones[0]?.id ||
      '';

    if (resolvedTarget) {
      setActiveGestion(resolvedTarget);
      setSelectedGestion(resolvedTarget);
      await saveActiveGestionLocal(resolvedTarget).catch(() => {});
    }
    await loadFromLocalDb(resolvedTarget || undefined);
  };

  const handleOpenLedgerAccount = (accountCode: string) => {
    setSelectedLedgerAccount(accountCode);
    handleNavigate('mayor', { pushHistory: true });
  };

  const activePendingCount = pendingRecurrences.filter((p) => {
    const st = String(p.estado || 'PENDIENTE').toUpperCase();
    return st === 'PENDIENTE' || st === 'CONFIRMANDO';
  }).length;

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
      canGoBack={routeHistory.length > 0}
      onGoBack={handleGoBack}
      mobileSubBack={mobileSubBack}
      onNavigate={handleNavigate}
      gestiones={gestiones}
      selectedGestion={selectedGestion}
      onSelectGestion={(g) => void handleSelectHeaderGestion(g)}
      tc={tc}
      onOpenTcModal={() => setShowTcModal(true)}
      syncState={syncState}
      onManualSync={() => void triggerSync({ reason: 'manual' })}
      onLogout={() => void handleLogout()}
      pendingCount={activePendingCount}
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
          onNavigate={handleNavigate}
        />
      )}

      {activeRoute === 'diario' && (
        <LibroDiarioView
          selectedGestion={selectedGestion}
          accounts={accounts}
          defaultTc={tc?.valor ?? null}
          tcFecha={tc?.fecha}
          persistedState={diarioFilterState}
          onPersistedStateChange={setDiarioFilterState}
        />
      )}

      {activeRoute === 'resultados' && (
        <EstadoResultadosView
          selectedGestion={selectedGestion}
          defaultTc={tc?.valor ?? null}
          tcFecha={tc?.fecha}
          onOpenLedgerAccount={handleOpenLedgerAccount}
        />
      )}

      {activeRoute === 'balance' && (
        <BalanceGeneralView
          selectedGestion={selectedGestion}
          defaultTc={tc?.valor ?? null}
          tcFecha={tc?.fecha}
          onOpenLedgerAccount={handleOpenLedgerAccount}
        />
      )}

      {activeRoute === 'mas' && (
        <MasView
          onNavigate={handleNavigate}
          onLogout={() => void handleLogout()}
          pendingCount={activePendingCount}
        />
      )}

      {activeRoute === 'mayor' && (
        <LibroMayorView
          selectedGestion={selectedGestion}
          accounts={accounts}
          selectedAccount={selectedLedgerAccount}
          defaultTc={tc?.valor ?? null}
          tcFecha={tc?.fecha}
          onSelectAccount={setSelectedLedgerAccount}
        />
      )}

      {activeRoute === 'ajustes' && (
        <AjustesView
          gestiones={gestiones}
          selectedGestion={activeGestion}
          onSelectGestion={(g) => void handleSelectActiveGestion(g)}
          onGestionLifecycleComplete={handleGestionLifecycleComplete}
          tc={tc}
          tcMode={tcMode}
          onOpenTcModal={() => setShowTcModal(true)}
          onLogout={() => void handleLogout()}
          appVersion={health.version}
          onMobileSubBackChange={setMobileSubBack}
        />
      )}

      <Suspense
        fallback={
          <div className="flex items-center justify-center py-16">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent" />
          </div>
        }
      >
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
            tcFecha={tc?.fecha}
          />
        )}

        {activeRoute === 'conciliacion' && (
          <ConciliacionView
            selectedGestion={selectedGestion}
            activeGestion={activeGestion}
            accounts={accounts}
            gestiones={gestiones}
            defaultTc={tc?.valor ?? null}
            tcFecha={tc?.fecha}
          />
        )}

        {activeRoute === 'recurrentes' && (
          <RecurrentesView
            selectedGestion={selectedGestion || activeGestion}
            accounts={accounts}
            gestiones={gestiones}
            defaultTc={tc?.valor ?? null}
          />
        )}

        {activeRoute === 'reportes' && (
          <ReportesView
            selectedGestion={selectedGestion}
            activeGestion={activeGestion}
            gestiones={gestiones}
            defaultTc={tc?.valor ?? null}
            tcFecha={tc?.fecha}
            lastSyncAt={syncState.lastSyncAt}
            onNavigate={handleNavigate}
          />
        )}
      </Suspense>

      {showTcModal && (
        <TcUpdateModal
          tc={tc}
          tcMode={tcMode}
          onClose={() => setShowTcModal(false)}
          onApplied={() => void loadFromLocalDb(activeGestion || undefined)}
        />
      )}
    </AppShell>
  );
};

const LocalizedRootBoundary: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { t } = useI18n();
  return (
    <ErrorBoundary
      title={t.common.renderErrorTitle}
      description={t.common.renderErrorDesc}
      retryLabel={t.common.retry}
      backLabel={t.common.back}
    >
      {children}
    </ErrorBoundary>
  );
};

export default function App() {
  return (
    <I18nProvider>
      <LocalizedRootBoundary>
        <ContaKlassenApp />
      </LocalizedRootBoundary>
    </I18nProvider>
  );
}
