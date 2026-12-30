import { verifyAdminPassword } from '../../_lib/auth';
import { CACHE_CONTROL } from '../../_lib/cache';
import { json, readCappedJsonBody } from '../../_lib/http';
import { sqliteLocalModifier, timezoneOffsetFromRequest } from '../../_lib/local-day';
import { enforceRateLimit } from '../../_lib/rate-limit';
import { setReceiptSource } from '../../_lib/attribution-receipts';
import type { ReceiptCandidate } from '../../../shared/attribution-insights';
import type { Env } from '../../_lib/types';

const headers = { 'Cache-Control': CACHE_CONTROL.noStore };
const reject = (status: number, error: string) => json({success:false,error}, {status,headers});

export const onRequestPost: PagesFunction<Env> = async ({request,env}) => {
  const limited = await enforceRateLimit(request,'admin');
  if (limited) return limited;
  if (!verifyAdminPassword(request.headers.get('X-Admin-Password') || '',env)) return reject(401,'Unauthorized');
  if (!env.DB) return reject(503,'База данных не подключена.');
  const body = await readCappedJsonBody(request, 4096) as (ReceiptCandidate & { action: string }) | null;
  if (!body || !['link','unlink'].includes(body.action) ||
      ![body.paymentId,body.invoiceId,body.leadId,body.cents,body.placementRevision].every(n=>Number.isSafeInteger(n)&&n>0) ||
      !Number.isSafeInteger(body.revision) || body.revision < 0 ||
      typeof body.currency !== 'string' || !/^[A-Z]{3}$/.test(body.currency) ||
      typeof body.paidOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.paidOn) ||
      typeof body.placementId !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(body.placementId)) {
    return reject(400,'Проверьте данные платежа и размещения.');
  }
  try {
    const ok = await setReceiptSource(env.DB, body.action === 'link' ? 'link' : 'unlink', body,
      sqliteLocalModifier(timezoneOffsetFromRequest(request)));
    return ok ? json({success:true},{headers}) : reject(409,'Данные изменились. Обновите воронку и проверьте связь заново.');
  } catch {
    return reject(503,'Не удалось подтвердить связь. Проверьте миграции 0055 и 0056 и обновите воронку.');
  }
};
