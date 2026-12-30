import { useState } from 'react';
import { ArrowUpRight, ChartColumn, ChevronDown, Clock3 } from 'lucide-react';
import type { ClientWork, WorkClient, WorkMonth } from '../../../../../shared/admin-workspace';
import { monthLabel } from '../caseFromClient';
import { AdminButton, AdminSelect } from '../AdminUI';
import { date, money } from './WorkspaceUI';
import { monthByCurrency, pendingAccess, totalFigures, usableLink } from './projectInsights';

export function Awaiting({ work, client, access }: {
  work: ClientWork; client?: WorkClient; access: ReturnType<typeof pendingAccess>;
}) {
  const own = access.projects.get(work.id), common = access.clients.get(work.client_id);
  return <span className="pi-await">
    {own && <span>Доступы проекта · {own.join(', ')}</span>}
    {common && <span>Общие доступы клиента · {common.join(', ')}</span>}
    <span>Контакт · {client?.contact_value || client?.contact_method || client?.name || 'не указан'}</span>
    <span>{client?.next_touch_text || 'Связаться'} · {date(client?.next_touch_at)}</span>
  </span>;
}

export function FiguresStrip({ values, currency }: {values: ReturnType<typeof totalFigures>; currency: string}) {
  const cost = (n: number|null) => n == null ? '—' : money(n,currency);
  return <dl className="pi-figures">
    <div><dt>Расход на рекламу</dt><dd>{cost(values.spend)}</dd></div>
    <div><dt>Заявки</dt><dd>{values.leads ?? '—'}</dd></div>
    <div><dt>Цена заявки</dt><dd>{cost(values.cpl)}</dd></div>
    <div><dt>Продажи</dt><dd>{values.sales ?? '—'}</dd></div>
    <div><dt>Выручка клиента</dt><dd>{cost(values.revenue)}</dd></div>
  </dl>;
}

function PeriodPicker({ dates, value, change }: { dates: string[]; value: string; change:(value: string)=>void }) {
  return <AdminSelect ariaLabel="Месяц результатов" value={value} onValueChange={change}
    options={dates.map(m=>({value:m,label:monthLabel(m)}))} />;
}

export function CampaignSummary({ work, months, open }: {
  work: ClientWork[]; months: WorkMonth[]; open: (id: number, month?: string) => void;
}) {
  const [picked,setPicked] = useState('');
  const ids = new Set(work.map(w=>w.id));
  const dates = [...new Set(months.filter(m=>ids.has(m.work_id)).map(m=>m.month))].sort().reverse();
  const month = dates.includes(picked) ? picked : dates[0];
  const groups = monthByCurrency(months,month,ids);
  const included = new Set(groups.flatMap(g=>g.entries.map(m=>m.work_id)));
  const titles = new Map(work.map(w=>[w.id,w.title]));
  return <details className="pi-details pi-campaign">
    <summary><ChartColumn aria-hidden/>Реклама по проектам
      <span>{month ? monthLabel(month) : 'Нет отчётов'}</span><ChevronDown aria-hidden/>
    </summary>
    <div>
      <div className="pi-bar">
        {month && <PeriodPicker dates={dates} value={month} change={setPicked}/>}
        <span className="admin-meta">{included.size} из {work.length} · Учитываются месячные отчёты выбранных проектов.</span>
      </div>
      {groups.map(g=><div className="pi-group" key={g.currency}>
        <FiguresStrip values={g} currency={g.currency}/>
        <div className="pi-bar">
          {g.entries.map(row=><button className="ws-text-button" type="button" key={row.work_id} onClick={()=>open(row.work_id,month)}>
            {titles.get(row.work_id)} · {row.leads == null ? 'нет данных о заявках' : 'заявки ' + row.leads}<ArrowUpRight aria-hidden/>
          </button>)}
        </div>
      </div>)}
      {groups.length > 0 && <p className="admin-hint">Валюты разделены. Прочерк означает, что данных для расчёта не хватает. Общие отчёты клиента не суммируются с проектными.</p>}
      {work.length > included.size && <div className="pi-bar"><span className="admin-meta">Нет отчёта</span>
        {work.filter(w=>!included.has(w.id)).map(w=><button type="button" key={w.id} className="ws-text-button" onClick={()=>open(w.id)}>{w.title}<ArrowUpRight aria-hidden/></button>)}
      </div>}
    </div>
  </details>;
}

export function ProjectReport({ months, initial }: { months: WorkMonth[]; initial?: string }) {
  const [picked,setPicked] = useState(initial ?? '');
  const dates = months.map(m=>m.month).sort().reverse();
  const row = months.find(m=>m.month === (dates.includes(picked) ? picked : dates[0]));
  if (!row) return null;
  return <div className="pi-group">
    <div className="pi-bar">
      <PeriodPicker dates={dates} value={row.month} change={setPicked}/>
      <span className="admin-meta"><Clock3 aria-hidden/>{row.report_sent_at ? 'Отправлен ' + date(row.report_sent_at) : 'Нет отметки об отправке'}</span>
      {usableLink(row.report_url) && <a className="ws-text-button" href={row.report_url} target="_blank" rel="noopener noreferrer">Оригинал отчёта<ArrowUpRight aria-hidden/></a>}
    </div>
    <FiguresStrip values={totalFigures([row])} currency={row.currency}/>
    {row.note && <details className="pi-details"><summary>Комментарий к результатам<ChevronDown aria-hidden/></summary><div className="ws-long-text">{row.note}</div></details>}
  </div>;
}

export function WaitingButton({ pressed, toggle, count }: { pressed:boolean; toggle:()=>void; count:number }) {
  return <AdminButton compact tone={pressed ? 'primary':'quiet'} aria-pressed={pressed} onClick={toggle}>
    <Clock3 aria-hidden/>Ждём доступы · {count}
  </AdminButton>;
}
