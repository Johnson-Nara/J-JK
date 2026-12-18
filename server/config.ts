import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const ROOT_DIR = process.cwd();
export const STORAGE_DIR = path.resolve(ROOT_DIR, 'storage');
export const SCENES_DIR = path.resolve(STORAGE_DIR, 'scenes');
export const AUDIO_DIR = path.resolve(STORAGE_DIR, 'audio');
export const THUMBNAILS_DIR = path.resolve(STORAGE_DIR, 'thumbnails');
export const RENDERS_DIR = path.resolve(STORAGE_DIR, 'renders');
export const TOKENS_DIR = path.resolve(STORAGE_DIR, 'tokens');
export const DEFAULT_CHANNEL_NAME = 'Triple Circuit';
export const DEFAULT_TARGET_HANDLE = '@Triple_Circuit';

export function ensureStorageDirs(): void {
  for (const dir of [STORAGE_DIR, SCENES_DIR, AUDIO_DIR, THUMBNAILS_DIR, RENDERS_DIR, TOKENS_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export function safeResolve(baseDir: string, ...segments: string[]): string {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, ...segments);
  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Invalid file path');
  }
  return resolved;
}

export function isSafeId(value: string): boolean {
  return typeof value === 'string' && value.length >= 1 && value.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(value);
}

export function isSafeFilename(value: string): boolean {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= 200 &&
    /^[a-zA-Z0-9._-]+$/.test(value) &&
    !value.includes('..')
  );
}

// Encryption key for backend-only OAuth tokens (AES-256-GCM)
// Uses process.env.TOKEN_ENCRYPTION_KEY when set (64 hex chars), otherwise persists a local 0600 key in storage/tokens/.local_key
// so dev server restarts do not invalidate connected YouTube OAuth tokens.
let cachedLocalKey: Buffer | null = null;

function getOrCreateLocalFallbackKey(): Buffer {
  if (cachedLocalKey) return cachedLocalKey;
  const keyPath = safeResolve(TOKENS_DIR, '.local_key');
  try {
    if (fs.existsSync(keyPath)) {
      const hex = fs.readFileSync(keyPath, 'utf8').trim();
      if (/^[0-9a-fA-F]{64}$/.test(hex)) {
        cachedLocalKey = Buffer.from(hex, 'hex');
        return cachedLocalKey;
      }
    }
    fs.mkdirSync(TOKENS_DIR, { recursive: true });
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(keyPath, generated.toString('hex'), { mode: 0o600 });
    cachedLocalKey = generated;
    return generated;
  } catch {
    cachedLocalKey = crypto.randomBytes(32);
    return cachedLocalKey;
  }
}

function getEncryptionKey(): Buffer {
  const raw = process.env.TOKEN_ENCRYPTION_KEY?.trim();
  if (raw && /^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  if (raw && raw.length >= 16) {
    return crypto.createHash('sha256').update(raw).digest();
  }
  return getOrCreateLocalFallbackKey();
}

export interface EncryptedBlob {
  iv: string;
  authTag: string;
  ciphertext: string;
}

export function encryptText(plaintext: string): EncryptedBlob {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

export function decryptText(blob: EncryptedBlob): string {
  try {
    const iv = Buffer.from(blob.iv, 'base64');
    const authTag = Buffer.from(blob.authTag, 'base64');
    const ciphertext = Buffer.from(blob.ciphertext, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    throw new Error(
      'YouTube authorization expired after a server key change. Please click Connect YouTube Channel to reconnect.',
    );
  }
}

// HMAC signing secret for short-lived media playback tokens & OAuth CSRF state
function getSigningSecret(): Buffer {
  return crypto.createHash('sha256').update(Buffer.concat([Buffer.from('hmac:'), getEncryptionKey()])).digest();
}
const signingSecret = getSigningSecret();

export function signPayload(payload: Record<string, unknown>, ttlSeconds: number): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const body = Buffer.from(JSON.stringify({ ...payload, exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', signingSecret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifySignedPayload<T extends Record<string, unknown>>(token: string): (T & { exp: number }) | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', signingSecret).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T & { exp: number };
    if (typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function createSignedMediaUrl(uid: string, folder: 'scenes' | 'audio' | 'thumbnails' | 'renders', filename: string): string {
  const token = signPayload({ uid, folder, filename }, 60 * 60 * 6); // 6-hour playback URL
  return `/api/media/${encodeURIComponent(folder)}/${encodeURIComponent(filename)}?token=${encodeURIComponent(token)}`;
}

export function getAppBaseUrl(): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl) return envUrl.replace(/\/+$/, '');
  return 'http://localhost:3000';
}

export function loadFirebaseProjectId(): string {
  try {
    const configPath = path.resolve(ROOT_DIR, 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    return parsed.projectId || '';
  } catch {
    return '';
  }
}
