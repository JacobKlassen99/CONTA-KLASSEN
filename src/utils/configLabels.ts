import type { Language } from '../i18n/translations';

export interface FriendlyConfigEntry {
  rawKey: string;
  label: string;
  value: string;
  isPrimary: boolean;
}

const FRIENDLY_CONFIG_MAP: Record<
  string,
  { es: string; de: string; primary?: boolean }
> = {
  APP_NOMBRE: { es: 'Nombre de la aplicación', de: 'Anwendungsname', primary: true },
  MONEDA_BASE: { es: 'Moneda principal', de: 'Hauptwährung', primary: true },
  MONEDA_SECUNDARIA: { es: 'Moneda secundaria', de: 'Zweitwährung', primary: true },
  ZONA_HORARIA: { es: 'Zona horaria', de: 'Zeitzone', primary: true },
  GESTION_ACTIVA: { es: 'Gestión activa', de: 'Aktives Geschäftsjahr', primary: true },
  TC_MODO: { es: 'Modalidad de actualización', de: 'Aktualisierungsmodus', primary: true },
  TC_VIGENTE: { es: 'TC vigente', de: 'Aktueller Wechselkurs', primary: true },
  TC_FECHA: { es: 'Fecha del TC vigente', de: 'Datum des aktuellen Kurses', primary: true },
  IDIOMA_DEFECTO: { es: 'Idioma predeterminado', de: 'Standardsprache', primary: true },
  VERSION: { es: 'Versión del servidor', de: 'Serverversion', primary: true },
  IGLESIA_PORCENTAJE: { es: 'Porcentaje Iglesia', de: 'Prozentsatz Kirche', primary: true },
  DECIMALES: { es: 'Decimales de presentación', de: 'Nachkommastellen', primary: false },
  DECIMALES_TC: { es: 'Decimales de tipo de cambio', de: 'Wechselkurs-Dezimalstellen', primary: false },
  SESSION_TTL_MIN: { es: 'Duración de sesión (min)', de: 'Sitzungsdauer (Min.)', primary: false },
};

function humanizeConfigValue(key: string, val: unknown, lang: Language): string {
  if (val === null || val === undefined || val === '') return '—';
  const raw = typeof val === 'object' ? JSON.stringify(val) : String(val);
  const normKey = key.trim().toUpperCase();
  const normVal = raw.trim().toUpperCase();
  if (normKey === 'TC_MODO') {
    if (normVal === 'MANUAL') {
      return lang === 'de' ? 'Aktualisierung nach Bestätigung' : 'Actualización por confirmación';
    }
    if (normVal === 'AUTOMATICO') {
      return lang === 'de' ? 'Automatische Aktualisierung' : 'Actualización automática';
    }
  }
  return raw;
}

export function formatBackendConfigEntries(
  config: Record<string, unknown>,
  lang: Language
): { primary: FriendlyConfigEntry[]; technical: FriendlyConfigEntry[] } {
  const primary: FriendlyConfigEntry[] = [];
  const technical: FriendlyConfigEntry[] = [];

  for (const [rawKey, rawVal] of Object.entries(config)) {
    const normKey = rawKey.trim().toUpperCase();
    const mapped = FRIENDLY_CONFIG_MAP[normKey];
    const value = humanizeConfigValue(rawKey, rawVal, lang);
    if (mapped) {
      const entry: FriendlyConfigEntry = {
        rawKey,
        label: mapped[lang],
        value,
        isPrimary: Boolean(mapped.primary),
      };
      if (mapped.primary) {
        primary.push(entry);
      } else {
        technical.push(entry);
      }
    } else {
      technical.push({
        rawKey,
        label: rawKey,
        value,
        isPrimary: false,
      });
    }
  }

  return { primary, technical };
}
