import { json, readRequestText } from '../../_lib/http';
import { CACHE_CONTROL } from '../../_lib/cache';
import { verifyAdminPassword } from '../../_lib/auth';
import { enforceRateLimit } from '../../_lib/rate-limit';
import { WorkspaceError } from '../../_lib/admin-workspace';
import { removeCrmRecord } from '../../_lib/crm-removal';
import type { Env } from '../../_lib/types';

const headers = { 'Cache-Control': CACHE_CONTROL.noStore };
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const limited = await enforceRateLimit(request, 'admin');
  if (limited) return limited;
  if (!verifyAdminPassword(request.headers.get('X-Admin-Password') || '', env))
    return json({ success: false, error: 'Unauthorized' }, { status: 401, headers });
  if (!env.DB) return json({ success: false, error: 'База недоступна.' }, { status: 503, headers });
  const raw = await readRequestText(request, 4096);
  if (!raw.ok) return json({ success: false, error: 'Слишком большой запрос.' }, { status: 413, headers });
  let body;
  try {
    body = JSON.parse(raw.text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
  } catch {
    return json({ success: false, error: 'Некорректный запрос.' }, { status: 400, headers });
  }
  try {
    const result = await removeCrmRecord(env.DB, body);
    return json(result, { status: result.success ? 200 : 503, headers });
  } catch (error) {
    if (error instanceof WorkspaceError)
      return json({ success: false, error: error.message }, { status: error.status, headers });
    return json({ success: false, error: 'Не удалось проверить или удалить карточку. Обновите список.' }, { status: 500, headers });
  }
};
