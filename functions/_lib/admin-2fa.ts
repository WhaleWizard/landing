/**
 * Хранилище настроек двухфакторного входа.
 *
 * Одна строка в D1: секрет TOTP, хеши резервных кодов и номер уже
 * использованного интервала. Пишется редко — при настройке и при входе, —
 * поэтому суточному лимиту записей на бесплатном тарифе Cloudflare ничего
 * не угрожает.
 */

import { hashBackupCode } from './admin-totp';
import type { Env } from './types';

export interface Admin2faState {
  /** Секрет создан, но подтверждающий код ещё не введён. */
  configured: boolean;
  /** Защита включена: без кода в админку не пускать. */
  enabled: boolean;
  secret: string;
  /** Compare-and-swap token for concurrent settings writes. Never return to the client. */
  storedSecret: string;
  backupCodeHashes: string[];
  lastStep: number;
  backupCodesLeft: number;
}

const EMPTY_STATE: Admin2faState = {
  configured: false,
  enabled: false,
  secret: '',
  storedSecret: '',
  backupCodeHashes: [],
  lastStep: 0,
  backupCodesLeft: 0,
};

interface Admin2faRow {
  totp_secret?: string;
  enabled_at?: number | null;
  backup_codes?: string;
  last_step?: number;
}

/**
 * Последнее известное состояние «включена ли защита».
 *
 * Нужно на случай, когда D1 недоступна: см. `isAdmin2faEnabled`.
 */
let cachedEnabled: { value: boolean; at: number } | null = null;
const ENABLED_CACHE_TTL_MS = 30_000;

function parseBackupCodes(raw: string | undefined): string[] {
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function isMissingAdmin2faSchema(error: unknown): boolean {
  return /no such table|no such column/i.test(error instanceof Error ? error.message : String(error));
}

function listUniqueSecrets(values: Array<string | undefined>): string[] {
  const result: string[] = [];
  for (const raw of values) {
    const trimmed = String(raw || '').trim();
    if (trimmed && !result.includes(trimmed)) result.push(trimmed);
  }
  return result;
}

function getPrimary2faSecret(env: Env): string {
  return String(env.ADMIN_2FA_ENCRYPTION_KEY || env.ADMIN_PASSWORD || '').trim();
}

function get2faDecryptSecrets(env: Env): string[] {
  return listUniqueSecrets([
    env.ADMIN_2FA_ENCRYPTION_KEY,
    env.ADMIN_2FA_ENCRYPTION_KEY_PREVIOUS,
    env.ADMIN_PASSWORD,
    env.ADMIN_PASSWORD_PREVIOUS,
  ]);
}

async function get2faCipherKeyForSecret(secret: string): Promise<CryptoKey> {
  const rawDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`ww-2fa-secret-encryption-v1|${secret}`));
  return crypto.subtle.importKey('raw', rawDigest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptTotpSecret(env: Env, plaintext: string): Promise<string> {
  const secret = getPrimary2faSecret(env);
  if (!secret) throw new Error('2fa_encryption_key_unavailable');
  const key = await get2faCipherKeyForSecret(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertextWithTag = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  const ivHex = Array.from(iv).map((b) => b.toString(16).padStart(2, '0')).join('');
  const cipherHex = Array.from(new Uint8Array(ciphertextWithTag)).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `enc:v1:${ivHex}:${cipherHex}`;
}

async function decryptTotpSecretWithInfo(
  env: Env,
  stored: string,
): Promise<{ plaintext: string; usedFallbackKey: boolean }> {
  if (!stored.startsWith('enc:v1:')) return { plaintext: stored, usedFallbackKey: false };
  const parts = stored.split(':');
  if (parts.length !== 4) throw new Error('2fa_ciphertext_invalid');
  const [, , ivHex, cipherHex] = parts;
  if (!/^[0-9a-f]{24}$/i.test(ivHex) || !/^[0-9a-f]+$/i.test(cipherHex)) {
    throw new Error('2fa_ciphertext_invalid');
  }
  const secrets = get2faDecryptSecrets(env);
  if (secrets.length === 0) return { plaintext: '', usedFallbackKey: false };
  const iv = new Uint8Array(ivHex.length / 2);
  for (let i = 0; i < ivHex.length; i += 2) iv[i / 2] = Number.parseInt(ivHex.slice(i, i + 2), 16);
  const ciphertext = new Uint8Array(cipherHex.length / 2);
  for (let i = 0; i < cipherHex.length; i += 2) ciphertext[i / 2] = Number.parseInt(cipherHex.slice(i, i + 2), 16);

  for (let idx = 0; idx < secrets.length; idx += 1) {
    try {
      const key = await get2faCipherKeyForSecret(secrets[idx]);
      const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
      return { plaintext: new TextDecoder().decode(decrypted), usedFallbackKey: idx > 0 };
    } catch {
      // Try previous key / ADMIN_PASSWORD_PREVIOUS fallback during rotation.
    }
  }
  console.error('[Admin 2FA] Не удалось расшифровать TOTP-секрет ни текущим, ни предыдущим ключом (проверьте ADMIN_2FA_ENCRYPTION_KEY_PREVIOUS / ADMIN_PASSWORD_PREVIOUS).');
  return { plaintext: '', usedFallbackKey: false };
}

export async function decryptTotpSecret(env: Env, stored: string): Promise<string> {
  const { plaintext } = await decryptTotpSecretWithInfo(env, stored);
  return plaintext;
}

export async function readAdmin2faState(env: Env): Promise<Admin2faState> {
  if (!env.DB) throw new Error('2fa_storage_unavailable');

  const row = await env.DB.prepare(
    'SELECT totp_secret, enabled_at, backup_codes, last_step FROM admin_2fa WHERE id = 1',
  ).first<Admin2faRow>();

  if (!row?.totp_secret) return EMPTY_STATE;

  let storedSecret = String(row.totp_secret);
  const { plaintext: decryptedSecret, usedFallbackKey } = await decryptTotpSecretWithInfo(env, storedSecret);
  if (usedFallbackKey && decryptedSecret) {
    try {
      const reencrypted = await encryptTotpSecret(env, decryptedSecret);
      if (reencrypted && reencrypted !== storedSecret) {
        const result = await env.DB.prepare('UPDATE admin_2fa SET totp_secret = ? WHERE id = 1 AND totp_secret = ?').bind(reencrypted, storedSecret).run();
        if(result.meta?.changes) storedSecret = reencrypted;
      }
    } catch {
      // Best-effort lazy re-encryption with the active primary key.
    }
  }
  const backupCodeHashes = parseBackupCodes(row.backup_codes);
  return {
    configured: true,
    enabled: Boolean(row.enabled_at),
    secret: decryptedSecret,
    storedSecret,
    backupCodeHashes,
    lastStep: Number(row.last_step || 0),
    backupCodesLeft: backupCodeHashes.length,
  };
}

/** Remember only the restrictive state; an outage never enables password-only access. */
export async function isAdmin2faEnabled(env: Env): Promise<boolean> {
  const now = Date.now();
  if (cachedEnabled?.value === true && now - cachedEnabled.at < ENABLED_CACHE_TTL_MS) return true;

  try {
    const state = await readAdmin2faState(env);
    cachedEnabled = { value: state.enabled, at: now };
    return state.enabled;
  } catch (error) {
    if (!isMissingAdmin2faSchema(error)) {
      console.error('[Admin 2FA] Не удалось прочитать состояние:', error);
      if (cachedEnabled?.value === true) return true;
      throw error;
    }
    throw error;
  }
}

function forgetEnabledCache(): void {
  cachedEnabled = null;
}

/** Создаёт или перезаписывает секрет. Защита при этом остаётся выключенной. */
export async function storeAdmin2faSecret(env: Env, secret: string): Promise<void> {
  if (!env.DB) throw new Error('db_not_configured');
  const storedSecret = await encryptTotpSecret(env, secret);
  const result = await env.DB.prepare(
    `INSERT INTO admin_2fa (id, totp_secret, enabled_at, backup_codes, last_step, updated_at)
     VALUES (1, ?, NULL, '[]', 0, strftime('%s','now'))
     ON CONFLICT(id) DO UPDATE SET
       totp_secret = excluded.totp_secret,
       enabled_at = NULL,
       backup_codes = '[]',
       last_step = 0,
       updated_at = excluded.updated_at WHERE admin_2fa.enabled_at IS NULL`,
  ).bind(storedSecret).run();
  if (!result.meta?.changes) throw new Error('2fa_state_changed');
  forgetEnabledCache();
}

export async function enableAdmin2fa(env: Env, backupCodes: string[], usedStep: number, storedSecret:string): Promise<void> {
  if (!env.DB) throw new Error('db_not_configured');
  const hashes = await Promise.all(backupCodes.map((code) => hashBackupCode(code)));
  const result = await env.DB.prepare(
    `UPDATE admin_2fa
     SET enabled_at = strftime('%s','now'), backup_codes = ?, last_step = ?, updated_at = strftime('%s','now')
     WHERE id = 1 AND enabled_at IS NULL AND totp_secret = ?`,
  ).bind(JSON.stringify(hashes), usedStep, storedSecret).run();
  if(!result.meta?.changes) throw new Error('2fa_state_changed');
  forgetEnabledCache();
}

export async function disableAdmin2fa(env: Env, storedSecret:string): Promise<void> {
  if (!env.DB) throw new Error('db_not_configured');
  const result=await env.DB.prepare('DELETE FROM admin_2fa WHERE id = 1 AND totp_secret=? AND enabled_at IS NOT NULL').bind(storedSecret).run();
  if(!result.meta?.changes) throw new Error('2fa_state_changed');
  forgetEnabledCache();
}

/**
 * Отмечает интервал использованным.
 *
 * Условие `last_step < ?` делает отметку атомарной: два одновременных входа с
 * одним кодом не пройдут оба, потому что второй апдейт не изменит ни строки.
 */
export async function claimTotpStep(env: Env, step: number): Promise<boolean> {
  if (!env.DB) throw new Error('db_not_configured');
  const result = await env.DB.prepare(
    'UPDATE admin_2fa SET last_step = ?, updated_at = strftime(\'%s\',\'now\') WHERE id = 1 AND last_step < ?',
  ).bind(step, step).run() as { meta?: { changes?: number } };
  return Number(result.meta?.changes || 0) > 0;
}

/**
 * Сжигает резервный код: повторно им уже не войти.
 *
 * Запись идёт с условием на прежнее значение — так же, как отметка интервала
 * TOTP выше. Без условия два одновременных входа с **одним и тем же** кодом
 * оба прочитали бы состояние, оба нашли бы код в списке и оба вернули бы
 * `true`: обещанная одноразовость не выполнялась бы.
 */
export async function consumeBackupCode(env: Env, state: Admin2faState, code: string): Promise<boolean> {
  if (!env.DB) throw new Error('db_not_configured');
  const hash = await hashBackupCode(code);
  if (!state.backupCodeHashes.includes(hash)) return false;

  const previous = JSON.stringify(state.backupCodeHashes);
  const remaining = state.backupCodeHashes.filter((item) => item !== hash);
  const result = await env.DB.prepare(
    'UPDATE admin_2fa SET backup_codes = ?, updated_at = strftime(\'%s\',\'now\') WHERE id = 1 AND backup_codes = ?',
  ).bind(JSON.stringify(remaining), previous).run() as { meta?: { changes?: number } };
  return Number(result.meta?.changes || 0) > 0;
}
