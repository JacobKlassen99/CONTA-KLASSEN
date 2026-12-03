export interface EncryptedPayload {
  iv: string;
  ct: string;
}

export interface VaultKeyRecord {
  salt: string;
  iterations: number;
  wrappedDekIv: string;
  wrappedDekCt: string;
  verifierIv: string;
  verifierCt: string;
}

const PBKDF2_ITERATIONS = 210_000;
const VERIFIER_TEXT = 'CONTA_KLASSEN_VAULT_V1';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(length);
  const bytes = new Uint8Array(buffer);
  crypto.getRandomValues(bytes);
  return bytes;
}

async function deriveKek(pin: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(pin),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function importDekNonExtractable(rawDek: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', rawDek, { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
}

async function wrapRawDek(pin: string, rawDek: Uint8Array<ArrayBuffer>): Promise<VaultKeyRecord> {
  const salt = randomBytes(16);
  const kek = await deriveKek(pin, salt, PBKDF2_ITERATIONS);

  const wrappedDekIv = randomBytes(12);
  const wrappedDekBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: wrappedDekIv },
    kek,
    rawDek
  );

  const verifierIv = randomBytes(12);
  const dek = await importDekNonExtractable(rawDek);
  const verifierBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: verifierIv },
    dek,
    encoder.encode(VERIFIER_TEXT)
  );

  return {
    salt: bytesToBase64(salt),
    iterations: PBKDF2_ITERATIONS,
    wrappedDekIv: bytesToBase64(wrappedDekIv),
    wrappedDekCt: bytesToBase64(new Uint8Array(wrappedDekBuf)),
    verifierIv: bytesToBase64(verifierIv),
    verifierCt: bytesToBase64(new Uint8Array(verifierBuf)),
  };
}

export async function createNewVaultKey(pin: string): Promise<{
  record: VaultKeyRecord;
  dek: CryptoKey;
}> {
  const rawDek = randomBytes(32);
  const record = await wrapRawDek(pin, rawDek);
  const dek = await importDekNonExtractable(rawDek);
  rawDek.fill(0);
  return { record, dek };
}

export async function unwrapVaultKey(pin: string, record: VaultKeyRecord): Promise<CryptoKey | null> {
  try {
    const salt = base64ToBytes(record.salt);
    const kek = await deriveKek(pin, salt, record.iterations || PBKDF2_ITERATIONS);

    const wrappedDekIv = base64ToBytes(record.wrappedDekIv);
    const wrappedDekCt = base64ToBytes(record.wrappedDekCt);
    const rawDekBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: wrappedDekIv },
      kek,
      wrappedDekCt
    );

    const rawDek = new Uint8Array(rawDekBuf);
    const dek = await importDekNonExtractable(rawDek);
    rawDek.fill(0);

    // Cryptographically verify key integrity against verifier tag
    const verifierIv = base64ToBytes(record.verifierIv);
    const verifierCt = base64ToBytes(record.verifierCt);
    const verifiedBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: verifierIv },
      dek,
      verifierCt
    );

    if (decoder.decode(verifiedBuf) !== VERIFIER_TEXT) {
      return null;
    }

    return dek;
  } catch {
    return null;
  }
}

export async function rewrapVaultKeyWithNewPin(
  currentPin: string,
  newPin: string,
  existingRecord: VaultKeyRecord
): Promise<{ record: VaultKeyRecord; dek: CryptoKey } | null> {
  try {
    const salt = base64ToBytes(existingRecord.salt);
    const oldKek = await deriveKek(currentPin, salt, existingRecord.iterations || PBKDF2_ITERATIONS);
    const rawDekBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(existingRecord.wrappedDekIv) },
      oldKek,
      base64ToBytes(existingRecord.wrappedDekCt)
    );
    const rawDek = new Uint8Array(rawDekBuf);
    const nextRecord = await wrapRawDek(newPin, rawDek);
    const dek = await importDekNonExtractable(rawDek);
    rawDek.fill(0);
    return { record: nextRecord, dek };
  } catch {
    return null;
  }
}

export async function encryptJson(dek: CryptoKey, value: unknown): Promise<EncryptedPayload> {
  const iv = randomBytes(12);
  const plaintext = encoder.encode(JSON.stringify(value));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, dek, plaintext);
  return {
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuf)),
  };
}

export async function decryptJson<T>(dek: CryptoKey, payload: EncryptedPayload): Promise<T> {
  const iv = base64ToBytes(payload.iv);
  const ct = base64ToBytes(payload.ct);
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, dek, ct);
  return JSON.parse(decoder.decode(plainBuf)) as T;
}
