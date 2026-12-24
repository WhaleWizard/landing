/** Signed 12-hour server-registered sessions. Logout revokes one ID; 2FA policy changes revoke all. */

import type { Env } from './types';

export const ADMIN_SESSION_COOKIE = 'ww_admin_session';
export const ADMIN_SESSION_TTL_SECONDS = 12 * 60 * 60;

const TOKEN_VERSION = '2';

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer)).map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(value: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return difference === 0;
}

async function signingKey(env: Env): Promise<string | null> {
  const secret = String(env.ADMIN_PASSWORD || '').trim();
  if (!secret) return null;
  return sha256Hex(`ww-admin-session-key-v2|${JSON.stringify([secret, env.ADMIN_SESSION_SIGNING_KEY || ''])}`);
}

async function hmacHex(keyHex: string, message: string): Promise<string> {
  const keyBytes = new Uint8Array(keyHex.length / 2);
  for (let index = 0; index < keyHex.length; index += 2) {
    keyBytes[index / 2] = Number.parseInt(keyHex.slice(index, index + 2), 16);
  }
  const key = await crypto.subtle.importKey('raw', keyBytes as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message) as BufferSource));
}

export function readCookie(request: Request, name: string): string {
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return '';
}

/** Токен v2: срок, случайный идентификатор и подпись; D1 определяет отзыв. */
export async function createAdminSessionToken(env: Env, nowMs = Date.now(), expectedTwoFactor?: boolean): Promise<string | null> {
  const keyHex = await signingKey(env);
  if (!keyHex) return null;

  const expiresAt = Math.floor(nowMs / 1000) + ADMIN_SESSION_TTL_SECONDS;
  if (!env.DB) return null;
  const id = crypto.randomUUID();
  // Re-check policy inside the INSERT: a concurrent 2FA enable must win.
  const result = await env.DB.prepare(`INSERT INTO admin_sessions(id,expires_at)
    SELECT ?,? WHERE ? IS NULL OR EXISTS(SELECT 1 FROM admin_2fa WHERE enabled_at IS NOT NULL) = ?`)
    .bind(id, expiresAt, expectedTwoFactor == null ? null : Number(expectedTwoFactor), Number(expectedTwoFactor || false)).run();
  if (!result.meta?.changes) return null;
  await env.DB.prepare('DELETE FROM admin_sessions WHERE id IN (SELECT id FROM admin_sessions WHERE expires_at <= ? LIMIT 50)').bind(Math.floor(nowMs / 1000)).run();
  const payload = `${TOKEN_VERSION}.${expiresAt}.${id}`;
  return `${payload}.${await hmacHex(keyHex, payload)}`;
}

export async function verifyAdminSessionToken(env: Env, token: string, nowMs = Date.now()): Promise<boolean> {
  const keyHex = await signingKey(env);
  if (!keyHex) return false;

  const parts = String(token || '').split('.');
  if (!env.DB || parts.length !== 4) return false;

  const [version, expiresRaw, id, signature] = parts;
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return false;
  if (version !== TOKEN_VERSION) return false;
  if (!/^\d{10,11}$/.test(expiresRaw)) return false;
  if (!/^[0-9a-f]{64}$/.test(signature)) return false;

  // Срок проверяется до подписи только для дешёвого отсева; подпись всё равно
  // обязательна, подделать срок без ключа нельзя.
  if (Number(expiresRaw) <= Math.floor(nowMs / 1000)) return false;

  if (!safeEqual(await hmacHex(keyHex, `${version}.${expiresRaw}.${id}`), signature)) return false;
  return Boolean(await env.DB.prepare('SELECT 1 AS present FROM admin_sessions WHERE id=? AND expires_at=?').bind(id, Number(expiresRaw)).first());
}

export async function revokeAdminSession(request: Request, env: Env): Promise<void> {
  const token = readCookie(request, ADMIN_SESSION_COOKIE);
  if (!(await verifyAdminSessionToken(env, token))) return;
  await env.DB!.prepare('DELETE FROM admin_sessions WHERE id=?').bind(token.split('.')[2]).run();
}

export async function hasValidAdminSession(request: Request, env: Env): Promise<boolean> {
  const token = readCookie(request, ADMIN_SESSION_COOKIE);
  if (!token) return false;
  return verifyAdminSessionToken(env, token);
}

/**
 * `SameSite=Strict` — админка целиком свой домен, межсайтовые переходы в неё
 * не ведут; это заодно закрывает CSRF без отдельных токенов.
 */
export function buildSessionCookie(token: string): string {
  return [
    `${ADMIN_SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'Secure',
    'SameSite=Strict',
    `Max-Age=${ADMIN_SESSION_TTL_SECONDS}`,
  ].join('; ');
}

export function buildSessionClearCookie(): string {
  return `${ADMIN_SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}
