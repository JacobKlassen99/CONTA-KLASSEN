import type { BackupDriveItem, BackupExportPayload } from '../types/accounting';

export const BACKUP_FILE_FORMAT = 'CONTA_KLASSEN_BACKUP' as const;
export const BACKUP_FILE_VERSION = 1 as const;
export const BACKUP_KDF = 'PBKDF2-SHA256' as const;
export const BACKUP_CIPHER = 'AES-256-GCM' as const;
export const BACKUP_MIN_ITERATIONS = 600_000;
export const BACKUP_DEFAULT_ITERATIONS = 600_000;
export const BACKUP_MAX_ITERATIONS = 5_000_000;
export const BACKUP_SALT_BYTES = 16;
export const BACKUP_IV_BYTES = 12;

export interface EncryptedBackupEnvelope {
  formato: typeof BACKUP_FILE_FORMAT;
  version: typeof BACKUP_FILE_VERSION;
  kdf: typeof BACKUP_KDF;
  iterations: number;
  cipher: typeof BACKUP_CIPHER;
  salt: string;
  iv: string;
  ciphertext: string;
}

export type BackupDecryptErrorCode =
  | 'INVALID_FORMAT'
  | 'UNSUPPORTED_VERSION'
  | 'INVALID_CRYPTO_PARAMS'
  | 'WRONG_PASSWORD_OR_CORRUPTED'
  | 'INVALID_PAYLOAD';

export type BackupDecryptResult =
  | { ok: true; payload: BackupExportPayload; rawPlaintext: string }
  | { ok: false; code: BackupDecryptErrorCode };

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

function getSubtle(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c || !c.subtle) {
    throw new Error('Web Crypto API is not available in this environment.');
  }
  return c.subtle;
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(length);
  const bytes = new Uint8Array(buffer);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> | null {
  try {
    const clean = base64.trim();
    if (!clean) return null;
    const binary = atob(clean);
    const buffer = new ArrayBuffer(binary.length);
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function deriveAesGcmKey(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const keyMaterial = await subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Generates standard filename: CONTA-KLASSEN_YYYY-MM-DD_HH-mm.ckbackup
 */
export function formatBackupFilename(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  return `CONTA-KLASSEN_${yyyy}-${mm}-${dd}_${hh}-${min}.ckbackup`;
}

export function isValidBackupExportPayload(value: unknown): value is BackupExportPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  if (typeof obj.sha256 !== 'string' || obj.sha256.trim().length === 0) return false;
  const datos = obj.datos;
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) return false;
  const d = datos as Record<string, unknown>;
  if (d.formato !== 'CONTA_KLASSEN') return false;
  if (d.version !== 1) return false;
  if (!d.tablas || typeof d.tablas !== 'object' || Array.isArray(d.tablas)) return false;
  return true;
}

/**
 * Encrypts the exact backend export payload `{ datos, sha256 }` without rebuilding
 * or reordering keys, using AES-256-GCM + PBKDF2-SHA256 (>= 600,000 iterations).
 */
export async function encryptBackupFile(
  payload: BackupExportPayload,
  password: string,
  options?: { iterations?: number; now?: Date }
): Promise<{
  envelope: EncryptedBackupEnvelope;
  jsonString: string;
  bytes: Uint8Array;
  filename: string;
}> {
  if (!password) {
    throw new Error('Password is required to encrypt the backup.');
  }
  if (!isValidBackupExportPayload(payload)) {
    throw new Error('Invalid backup export payload structure.');
  }

  const iterations = Math.max(
    BACKUP_MIN_ITERATIONS,
    Math.min(BACKUP_MAX_ITERATIONS, Math.floor(options?.iterations ?? BACKUP_DEFAULT_ITERATIONS))
  );
  const salt = randomBytes(BACKUP_SALT_BYTES);
  const iv = randomBytes(BACKUP_IV_BYTES);
  const key = await deriveAesGcmKey(password, salt, iterations);

  // Serialize the exact payload intact without reconstructing or sorting properties
  const plaintextJson = JSON.stringify(payload);
  const plaintextBytes = encoder.encode(plaintextJson);

  const cipherBuffer = await getSubtle().encrypt(
    { name: 'AES-GCM', iv },
    key,
    plaintextBytes
  );

  const envelope: EncryptedBackupEnvelope = {
    formato: BACKUP_FILE_FORMAT,
    version: BACKUP_FILE_VERSION,
    kdf: BACKUP_KDF,
    iterations,
    cipher: BACKUP_CIPHER,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
  };

  const jsonString = JSON.stringify(envelope);
  const bytes = encoder.encode(jsonString);
  const filename = formatBackupFilename(options?.now);

  return { envelope, jsonString, bytes, filename };
}

/**
 * Validates and decrypts a `.ckbackup` file strictly locally in memory.
 * Preserves the exact `{ datos, sha256 }` payload without altering keys, numbers, dates, or sha256.
 */
export async function decryptBackupFile(
  rawText: string,
  password: string
): Promise<BackupDecryptResult> {
  if (!rawText || typeof rawText !== 'string') {
    return { ok: false, code: 'INVALID_FORMAT' };
  }

  let outer: unknown;
  try {
    outer = JSON.parse(rawText);
  } catch {
    return { ok: false, code: 'INVALID_FORMAT' };
  }

  if (!outer || typeof outer !== 'object' || Array.isArray(outer)) {
    return { ok: false, code: 'INVALID_FORMAT' };
  }

  const env = outer as Record<string, unknown>;
  if (env.formato !== BACKUP_FILE_FORMAT) {
    return { ok: false, code: 'INVALID_FORMAT' };
  }

  if (typeof env.version !== 'number' || env.version !== BACKUP_FILE_VERSION) {
    return { ok: false, code: 'UNSUPPORTED_VERSION' };
  }

  if (
    env.kdf !== BACKUP_KDF ||
    env.cipher !== BACKUP_CIPHER ||
    typeof env.iterations !== 'number' ||
    !Number.isInteger(env.iterations) ||
    env.iterations < BACKUP_MIN_ITERATIONS ||
    env.iterations > BACKUP_MAX_ITERATIONS ||
    typeof env.salt !== 'string' ||
    typeof env.iv !== 'string' ||
    typeof env.ciphertext !== 'string'
  ) {
    return { ok: false, code: 'INVALID_CRYPTO_PARAMS' };
  }

  const saltBytes = base64ToBytes(env.salt);
  const ivBytes = base64ToBytes(env.iv);
  const ctBytes = base64ToBytes(env.ciphertext);

  if (
    !saltBytes ||
    saltBytes.length < BACKUP_SALT_BYTES ||
    !ivBytes ||
    ivBytes.length !== BACKUP_IV_BYTES ||
    !ctBytes ||
    ctBytes.length < 16
  ) {
    return { ok: false, code: 'INVALID_CRYPTO_PARAMS' };
  }

  if (!password) {
    return { ok: false, code: 'WRONG_PASSWORD_OR_CORRUPTED' };
  }

  let plainBuffer: ArrayBuffer;
  try {
    const key = await deriveAesGcmKey(password, saltBytes, env.iterations);
    plainBuffer = await getSubtle().decrypt({ name: 'AES-GCM', iv: ivBytes }, key, ctBytes);
  } catch {
    return { ok: false, code: 'WRONG_PASSWORD_OR_CORRUPTED' };
  }

  let rawPlaintext: string;
  let parsed: unknown;
  try {
    rawPlaintext = decoder.decode(plainBuffer);
    parsed = JSON.parse(rawPlaintext);
  } catch {
    return { ok: false, code: 'INVALID_PAYLOAD' };
  }

  if (!isValidBackupExportPayload(parsed)) {
    return { ok: false, code: 'INVALID_PAYLOAD' };
  }

  return { ok: true, payload: parsed, rawPlaintext };
}

/**
 * Validates that a Google Drive / Sheets backup link is strictly HTTPS on a trusted Google domain.
 */
export function isSafeDriveUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'drive.google.com' ||
      host === 'docs.google.com' ||
      host === 'sheets.google.com'
    );
  } catch {
    return false;
  }
}

export function classifyBackupType(item: { nombre?: string; tipo?: string }): 'emergency' | 'manual' {
  const hay = `${item.tipo || ''} ${item.nombre || ''}`.toLowerCase();
  if (
    hay.includes('emergencia') ||
    hay.includes('emergency') ||
    hay.includes('pre-restore') ||
    hay.includes('prerestore') ||
    hay.includes('pre_restore') ||
    hay.includes('notfall')
  ) {
    return 'emergency';
  }
  return 'manual';
}

export function normalizeBackupDriveList(raw: unknown): BackupDriveItem[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.copias)) list = obj.copias;
    else if (Array.isArray(obj.backups)) list = obj.backups;
    else if (Array.isArray(obj.items)) list = obj.items;
    else if (Array.isArray(obj.archivos)) list = obj.archivos;
  }

  const normalized: BackupDriveItem[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const r = entry as Record<string, unknown>;
    const id = String(r.id ?? r.ID ?? '').trim();
    const nombre = String(r.nombre ?? r.name ?? r.Nombre ?? '').trim();
    const fecha = String(r.fecha ?? r.createdTime ?? r.Fecha ?? '').trim();
    const url = String(r.url ?? r.webViewLink ?? r.URL ?? '').trim();
    const tipo = typeof r.tipo === 'string' ? r.tipo : undefined;
    if (!id && !nombre) continue;
    normalized.push({ id: id || nombre, nombre: nombre || id, fecha, url, tipo });
  }

  // Sort newest to oldest
  return normalized.sort((a, b) => {
    const ta = Date.parse(a.fecha);
    const tb = Date.parse(b.fecha);
    if (!Number.isNaN(ta) && !Number.isNaN(tb) && tb !== ta) {
      return tb - ta;
    }
    return b.fecha.localeCompare(a.fecha);
  });
}

/**
 * Triggers file download on desktop or native Web Share API on compatible mobile/touch devices.
 */
export async function deliverBackupDownload(
  bytes: Uint8Array,
  filename: string
): Promise<'shared' | 'downloaded'> {
  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const blob = new Blob([safeCopy.buffer], { type: 'application/octet-stream' });

  const isTouchMobile =
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    (window.matchMedia?.('(pointer: coarse)').matches ||
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent));

  if (isTouchMobile && typeof File !== 'undefined') {
    try {
      const file = new File([blob], filename, { type: 'application/octet-stream' });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: filename });
        return 'shared';
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'shared';
      }
      // Fallback to direct download below
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'downloaded';
}
