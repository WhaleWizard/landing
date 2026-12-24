/**
 * Общая проверка доступа для всех разделов админки.
 *
 * Каждый эндпоинт `/api/admin/*` по-прежнему проверяет пароль сам — это не
 * трогается намеренно, иначе пришлось бы переписать три десятка обработчиков
 * ради одной правки. Здесь решается ровно один вопрос: как этот пароль до них
 * доходит.
 *
 * - есть действующая сессия → пароль подставляется на месте, из окружения, и
 *   по сети больше не ходит вообще;
 * - сессии нет, а двухфакторная защита включена → запрос отклоняется до
 *   обработчика: иначе один только пароль в заголовке обходил бы второй
 *   фактор целиком, и вся защита была бы декоративной;
 * - сессии нет и защита не включена → всё работает по-старому, по заголовку.
 *
 * Сам вход (`/api/admin/auth`) обязан оставаться открытым, иначе войти
 * будет нечем.
 */

import { isAllowedAdminOrigin } from '../../_lib/admin-origin';
import { json } from '../../_lib/http';
import { CACHE_CONTROL } from '../../_lib/cache';
import { hasValidAdminSession } from '../../_lib/admin-session';
import { isAdmin2faEnabled } from '../../_lib/admin-2fa';
import type { Env } from '../../_lib/types';

const AUTH_PATH = '/api/admin/auth';
export const onRequest: PagesFunction<Env> = async ({ request, env, next }) => {
  if (!isAllowedAdminOrigin(request)) {
    return json(
      { success: false, code: 'UNTRUSTED_ORIGIN', error: 'Запрос с постороннего домена отклонён' },
      { status: 403, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
    );
  }
  if (new URL(request.url).pathname === AUTH_PATH) return next();

  let validSession = false;
  try { validSession = await hasValidAdminSession(request, env); } catch {
    return json({success:false,code:'AUTH_STORAGE_UNAVAILABLE',error:'Служба авторизации временно недоступна'},{status:503,headers:{'Cache-Control':CACHE_CONTROL.noStore,'Retry-After':'5'}});
  }
  if (validSession) {
    const headers = new Headers(request.headers);
    headers.set('X-Admin-Password', String(env.ADMIN_PASSWORD || ''));
    let forwarded: Request;
    try {
      forwarded = new Request(request, { headers });
    } catch (error) {
      // A consumed body cannot be reconstructed safely. Never retry a write.
      console.error('[Admin auth] Не удалось передать запрос дальше:', error);
      return json({ success: false, code: 'ADMIN_FORWARD_FAILED' }, { status: 503, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
    }
    return next(forwarded);
  }

  try {
    if (await isAdmin2faEnabled(env)) {
      // Сессия живёт 12 часов и не продлевается: это модель защиты из
      // docs/SECURITY.md, скользящая сессия позволила бы украденной cookie жить
      // сколько угодно. Поэтому через 12 часов любой раздел получает этот
      // ответ, и он обязан быть понятным: разделы выводят `error` как есть,
      // а `code` даёт оболочке повод предложить войти заново, не теряя правок.
      return json(
        { success: false, code: 'SESSION_EXPIRED', error: 'Сессия истекла — войдите в админку заново' },
        { status: 401, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
      );
    }
  } catch (error) {
    // Fail-Closed: при сбое базы данных нельзя снимать проверку второго фактора.
    // Иначе атакующий мог бы спровоцировать ошибку D1 и зайти по одному только паролю.
    console.error('[Admin auth] Сбой проверки статуса двухфакторной защиты:', error);
    return json(
      { success: false, code: 'AUTH_STORAGE_UNAVAILABLE', error: 'Служба авторизации временно недоступна' },
      { status: 503, headers: { 'Cache-Control': CACHE_CONTROL.noStore, 'Retry-After': '5' } },
    );
  }

  return next();
};
