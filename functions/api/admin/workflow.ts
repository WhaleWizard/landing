import { verifyAdminPassword } from '../../_lib/auth';
import { CACHE_CONTROL } from '../../_lib/cache';
import { json, readCappedJsonBody } from '../../_lib/http';
import { localTodayIso, sqliteLocalModifier, timezoneOffsetFromRequest } from '../../_lib/local-day';
import { isMissingSchemaError, migrationRequiredResponse } from '../../_lib/migration-guard';
import { enforceRateLimit } from '../../_lib/rate-limit';
import type { Env } from '../../_lib/types';
import { cleanLink, tagFields } from '../../../shared/admin-workflow';

const reply = (body: object, status = 200) => json({success: status < 400, ...body}, {
  status, headers: { 'Cache-Control': CACHE_CONTROL.noStore },
});
const bad = (error: string) => reply({ error }, 400);
const conflict = () => reply({error:'Запись уже существует или изменилась. Обновите данные перед повтором.'},409);
const text = (v: unknown) => typeof v === 'string' ? v.trim() : '';
const dateOk = (s: string) => /^20\d\d-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s))
  && new Date(s).toISOString().startsWith(s);
const integer = (v: unknown, max = 1e10) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;

const handle: PagesFunction<Env> = async ({request,env}) => {
  const limited = await enforceRateLimit(request,'admin');
  if (limited) return limited;
  if (!verifyAdminPassword(request.headers.get('X-Admin-Password') || '',env)) return reply({error:'Unauthorized'},401);
  const db = env.DB;
  if (!db) return reply({error:'База данных не подключена.'},503);
  const params = new URL(request.url).searchParams;
  const view = params.get('view');
  const today = localTodayIso(request);
  try {
    if (request.method === 'GET') {
      if (view === 'contracts') {
        const before = Number(params.get('before') ?? 0);
        if (!integer(before,Number.MAX_SAFE_INTEGER)) return bad('Неверная страница журнала.');
        const changes = await db.prepare(`SELECT t.*,c.name,w.title FROM ww_contract_changes t
          JOIN clients c ON c.id=t.client_id LEFT JOIN client_work w ON w.id=t.work_id
          WHERE (?=0 OR t.id<?) ORDER BY t.id DESC LIMIT 31`).bind(before,before).all();
        return reply({entries:changes.results?.slice(0,30),more:(changes.results?.length??0)>30});
      }
      if (view === 'directory') {
        // No contact details, notes, amounts, addresses or document links in search.
        const list = await db.prepare(`SELECT 'client' kind,id,id client_id,name,coalesce(company,'') detail FROM clients
          UNION ALL SELECT 'project',w.id,w.client_id,w.title,c.name FROM client_work w JOIN clients c ON c.id=w.client_id WHERE w.kind='project'
          UNION ALL SELECT 'invoice',i.id,i.client_id,i.number,coalesce(c.name,'') FROM invoices i LEFT JOIN clients c ON c.id=i.client_id
          ORDER BY id DESC`).all();
        return reply({entries:list.results});
      }
      if (view === 'placements') {
        const days = Number(params.get('days') ?? 30);
        if (![7,14,30,90].includes(days)) return bad('Проверьте период.');
        const [entries,projects,metrics] = await Promise.all([
          db.prepare('SELECT * FROM ww_placements ORDER BY created_at DESC,id').all(),
          db.prepare("SELECT w.id,w.title,c.name client FROM client_work w JOIN clients c ON c.id=w.client_id WHERE w.kind='project' ORDER BY c.name,w.title").all(),
          db.prepare("SELECT * FROM ww_ad_days WHERE day BETWEEN date(?,?) AND ? ORDER BY day DESC").bind(today,(1-days)+' days',today).all(),
        ]);
        return reply({today,entries:entries.results,projects:projects.results,metrics:metrics.results});
      }
      if (view === 'experiments') {
        // Both windows contain seven full local days. The day of the change belongs to neither.
        const changes = await db.prepare(`WITH daily AS (
          SELECT date(COALESCE(last_submitted_at,created_at),?) d, count(*) n FROM leads WHERE deleted_at IS NULL GROUP BY d
        ) SELECT e.*,
        (SELECT coalesce(sum(n),0) FROM daily WHERE d BETWEEN date(e.day,'-7 days') AND date(e.day,'-1 day')) AS "before",
        CASE WHEN date(e.day,'+7 days') < ? THEN
          (SELECT coalesce(sum(n),0) FROM daily WHERE d BETWEEN date(e.day,'+1 day') AND date(e.day,'+7 days')) END AS "after",
        (SELECT count(*) FROM ww_experiments a WHERE a.id<>e.id AND a.day BETWEEN date(e.day,'-7 days') AND date(e.day,'+7 days')) AS overlaps
        FROM ww_experiments e ORDER BY e.day DESC,e.id`).bind(sqliteLocalModifier(timezoneOffsetFromRequest(request)),today).all();
        return reply({today,entries:changes.results});
      }
      return bad('Неизвестный раздел.');
    }
    const data = await readCappedJsonBody(request,16384) as Record<string,unknown> | null;
    if (!data || typeof data !== 'object') return bad('Проверьте поля формы.');
    const id = text(data.id), day = text(data.day), revision = data.revision;
    if (!/^[a-z0-9_-]{1,80}$/i.test(id) || !integer(revision)) return bad('Проверьте версию записи.');
    const title = text(data.title);
    if (view === 'asset') {
      // The URL is independent of the four attribution tags and payment links.
      if (typeof data.previous!=='string' || typeof data.asset_url!=='string') return bad('Проверьте адрес исходника.');
      const asset = text(data.asset_url);
      if (asset && !cleanLink(asset)) return bad('Нужна ссылка HTTPS или путь к файлу.');
      const change = await db.prepare('UPDATE ww_placements SET asset_url=? WHERE id=? AND asset_url=? AND revision=?')
        .bind(asset,id,data.previous,revision).run();
      return change.meta?.changes ? reply({id}) : conflict();
    }
    if (view === 'placements') {
      const own = data.scope === 'own';
      const work = data.work_id;
      const version = text(data.version), tags = tagFields.map(key=>text(data[key]));
      const asset = text(data.asset_url), landing = cleanLink(text(data.landing),own);
      if (revision !== 0 || !title || title.length>150 || !version || version.length>60 ||
          !landing || landing.length>800 || (asset && !cleanLink(asset)) ||
          tags.some(t=>!t || t.length>100 || /[{}\u0000-\u001f]/.test(t)) ||
          (own ? work !== null : data.scope !== 'project' || !integer(work) || !work)) return bad('Проверьте проект, ссылки и четыре метки.');
      const created = await db.prepare(`INSERT INTO ww_placements(id,scope,work_id,asset_url,title,version,source,medium,campaign,content,landing)
        SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE ? IS NULL OR EXISTS(SELECT 1 FROM client_work WHERE id=? AND kind='project')
        ON CONFLICT DO NOTHING`).bind(id,own?'own':'project',work,asset,title,version,...tags,landing,work,work).run();
      return created.meta?.changes ? reply({id}) : reply({error:'Проверьте проект и уникальность UTM. Для новой версии измените utm_content.'},409);
    }
    if (!dateOk(day) || day>today) return bad('Выберите прошедший день или сегодня.');
    if (view === 'metrics') {
      const {clicks,impressions,spend_cents:spend,currency} = data;
      if (!integer(clicks) || !integer(impressions) || (spend!==null && !integer(spend,1e12)) ||
          typeof currency!=='string' || !/^[A-Z]{3}$/.test(currency)) return bad('Проверьте показатели за день и валюту.');
      const change = revision === 0
        ? db.prepare(`INSERT INTO ww_ad_days(placement_id,day,impressions,clicks,spend_cents,currency)
            SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM ww_placements WHERE id=? AND archived=0)
            ON CONFLICT DO NOTHING`).bind(id,day,impressions,clicks,spend,currency,id)
        : db.prepare(`UPDATE ww_ad_days SET impressions=?,clicks=?,spend_cents=?,currency=?,revision=revision+1
            WHERE placement_id=? AND day=? AND revision=?`).bind(impressions,clicks,spend,currency,id,day,revision);
      return (await change.run()).meta?.changes ? reply({id}) : conflict();
    }
    if (view === 'experiments') {
      const context = text(data.context), decision = text(data.decision);
      if (!title || title.length>180 || context.length>1000 || decision.length>1000) return bad('Проверьте описание изменения.');
      const change = revision === 0
        ? db.prepare('INSERT INTO ww_experiments(id,day,title,context,decision) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING')
            .bind(id,day,title,context,decision)
        : db.prepare('UPDATE ww_experiments SET day=?,title=?,context=?,decision=?,revision=revision+1 WHERE id=? AND revision=?')
            .bind(day,title,context,decision,id,revision);
      return (await change.run()).meta?.changes ? reply({id}) : conflict();
    }
    return bad('Неизвестное действие.');
  } catch (err) {
    if (isMissingSchemaError(err) && view==='contracts') return migrationRequiredResponse(err,'0057_contract_changes.sql','для журнала изменений договоров нужна миграция 0057');
    if (isMissingSchemaError(err) && view!=='directory') return migrationRequiredResponse(err,'0055_workflow.sql','нужны таблицы рекламных размещений и изменений');
    return reply({error:'Данные раздела временно недоступны. Обновите страницу.'},503);
  }
};
export const onRequestGet = handle;
export const onRequestPost = handle;
