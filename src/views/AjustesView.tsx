import React, { useEffect, useState } from 'react';
import { Check, CheckCircle2, LogOut, RefreshCw } from 'lucide-react';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { useI18n } from '../i18n/I18nContext';
import { readConfigLocal, rewrapLocalVaultPin, useLocalDataVersion } from '../local/store';
import { executeConfirmedMutation } from '../local/syncEngine';
import { backendService } from '../services/backend';
import type { GestionItem } from '../types/accounting';
import { formatGestionLabel } from '../utils/format';

interface AjustesViewProps {
  gestiones: GestionItem[];
  selectedGestion: string;
  onSelectGestion: (gestion: string) => void;
  onLogout: () => void;
}

export const AjustesView: React.FC<AjustesViewProps> = ({
  gestiones,
  selectedGestion,
  onSelectGestion,
  onLogout,
}) => {
  const { t, lang, setLang } = useI18n();
  const localVersion = useLocalDataVersion();

  // Change PIN form
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinLoading, setPinLoading] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinSuccess, setPinSuccess] = useState<string | null>(null);

  // Backend config loaded from encrypted IndexedDB
  const [configData, setConfigData] = useState<Record<string, unknown> | null>(null);

  // Backend health check
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthResult, setHealthResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    let active = true;
    readConfigLocal()
      .then((cfg) => {
        if (active) setConfigData(cfg);
      })
      .catch(() => {
        if (active) setConfigData(null);
      });
    return () => {
      active = false;
    };
  }, [localVersion]);

  const handleCheckHealth = async () => {
    setHealthLoading(true);
    const res = await backendService.health();
    setHealthLoading(false);
    if (res.ok) {
      setHealthResult({
        ok: true,
        message: `${t.auth.connectionVerified}${res.version ? ` · v${res.version}` : ''}`,
      });
    } else {
      setHealthResult({
        ok: false,
        message: res.error,
      });
    }
  };

  const handleChangePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError(null);
    setPinSuccess(null);

    if (!currentPin.trim() || !newPin.trim() || !confirmPin.trim()) {
      setPinError(t.ajustes.pinRequired);
      return;
    }
    if (newPin !== confirmPin) {
      setPinError(t.ajustes.pinMismatch);
      return;
    }

    setPinLoading(true);
    const res = await executeConfirmedMutation({
      sendToBackend: () => backendService.authChangePin(currentPin.trim(), newPin.trim()),
      applyLocalUpdate: async () => {
        await rewrapLocalVaultPin(currentPin.trim(), newPin.trim());
      },
    });
    setPinLoading(false);

    if (res.ok) {
      setPinSuccess(t.ajustes.pinUpdated);
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
    } else {
      setPinError(res.error);
    }
  };

  const configEntries = configData ? Object.entries(configData) : [];

  return (
    <div className="max-w-2xl space-y-5">
      <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
        {t.ajustes.title}
      </h1>

      {/* Idioma */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">{t.ajustes.idioma}</h2>
          <p className="text-xs text-slate-500 mt-0.5">{t.ajustes.idiomaDesc}</p>
        </div>
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1 gap-1">
          <button
            type="button"
            onClick={() => setLang('es')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              lang === 'es' ? 'bg-emerald-600 text-white' : 'text-slate-700 hover:bg-white'
            }`}
          >
            {t.ajustes.espanol}
          </button>
          <button
            type="button"
            onClick={() => setLang('de')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              lang === 'de' ? 'bg-emerald-600 text-white' : 'text-slate-700 hover:bg-white'
            }`}
          >
            {t.ajustes.aleman}
          </button>
        </div>
      </section>

      {/* Gestión activa */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">{t.ajustes.gestionActiva}</h2>
          <p className="text-xs text-slate-500 mt-0.5">{t.ajustes.gestionDesc}</p>
        </div>
        {gestiones.length > 0 ? (
          <select
            aria-label={t.ajustes.gestionActiva}
            value={selectedGestion}
            onChange={(e) => onSelectGestion(e.target.value)}
            className="w-full sm:w-64 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-emerald-600 focus:outline-none"
          >
            {gestiones.map((g) => (
              <option key={g.id} value={g.id}>
                {formatGestionLabel(g)}
              </option>
            ))}
          </select>
        ) : (
          <p className="text-xs font-mono text-slate-500">
            {formatGestionLabel(selectedGestion) || t.header.sinGestion}
          </p>
        )}
      </section>

      {/* Cambiar PIN */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">{t.ajustes.cambiarPin}</h2>
        <form onSubmit={handleChangePin} className="space-y-3 max-w-sm">
          <div>
            <label htmlFor="pin-current" className="block text-[11px] font-semibold text-slate-600 mb-1">
              {t.ajustes.pinActual}
            </label>
            <input
              id="pin-current"
              type="password"
              inputMode="numeric"
              value={currentPin}
              onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, ''))}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="pin-new" className="block text-[11px] font-semibold text-slate-600 mb-1">
              {t.ajustes.pinNuevo}
            </label>
            <input
              id="pin-new"
              type="password"
              inputMode="numeric"
              value={newPin}
              onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="pin-confirm" className="block text-[11px] font-semibold text-slate-600 mb-1">
              {t.ajustes.pinConfirmar}
            </label>
            <input
              id="pin-confirm"
              type="password"
              inputMode="numeric"
              value={confirmPin}
              onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ''))}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          {pinError && (
            <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {pinError}
            </p>
          )}
          {pinSuccess && (
            <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex items-center gap-1.5">
              <Check className="h-3.5 w-3.5" />
              <span>{pinSuccess}</span>
            </p>
          )}

          <button
            type="submit"
            disabled={pinLoading}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors cursor-pointer disabled:opacity-50"
          >
            {pinLoading ? t.auth.verifying : t.ajustes.guardarPin}
          </button>
        </form>
      </section>

      {/* Verificación de conexión (health) */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">{t.ajustes.conexionBackend}</h2>
            <p className="text-xs text-slate-500 mt-0.5">{t.ajustes.conexionDesc}</p>
          </div>
          <button
            type="button"
            onClick={handleCheckHealth}
            disabled={healthLoading}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${healthLoading ? 'animate-spin' : ''}`} />
            <span>{healthLoading ? t.auth.verifyingConnection : t.auth.verifyConnection}</span>
          </button>
        </div>
        {healthResult && (
          <div
            className={`rounded-lg border px-3 py-2 text-xs flex items-center gap-2 ${
              healthResult.ok
                ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                : 'border-red-200 bg-red-50/70 text-red-700'
            }`}
          >
            {healthResult.ok && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />}
            <span>{healthResult.message}</span>
          </div>
        )}
      </section>

      {/* Parámetros del backend (desde IndexedDB) */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
        <h2 className="text-sm font-semibold text-slate-900">{t.ajustes.configBackend}</h2>
        {configEntries.length === 0 ? (
          <p className="text-xs text-slate-500">{t.ajustes.configVacia}</p>
        ) : (
          <dl className="divide-y divide-slate-100 text-xs">
            {configEntries.map(([k, v]) => (
              <div key={k} className="py-1.5 flex items-center justify-between gap-4">
                <dt className="font-medium text-slate-600">{k}</dt>
                <dd className="font-mono text-slate-900 truncate max-w-[60%]">
                  {typeof v === 'object' ? JSON.stringify(v) : String(v ?? '—')}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      {/* PWA Install */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">{t.ajustes.instalacionPwa}</h2>
          <p className="text-xs text-slate-500 mt-0.5">{t.ajustes.instalacionDesc}</p>
        </div>
        <PWAInstallButton variant="settings" />
      </section>

      {/* Sesión */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">{t.ajustes.sesion}</h2>
          <p className="text-xs text-slate-500 mt-0.5">{t.ajustes.sesionDesc}</p>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>{t.auth.logout}</span>
        </button>
      </section>
    </div>
  );
};
