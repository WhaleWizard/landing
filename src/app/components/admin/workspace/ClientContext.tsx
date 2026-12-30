import { ArrowUpRight, Clock3, Files, ReceiptText } from 'lucide-react';
import type { WorkClient, WorkInvoice, WorkspaceData } from '../../../../../shared/admin-workspace';
import { clientWeekEvents } from '../clientWeekModel';
import { latestPayment, usableLink } from './projectInsights';
import { date, money } from './WorkspaceUI';
import '../../../../styles/admin-project-insights.css';

export function ClientContext({ data, client, bills, open }: {
  data: WorkspaceData; client: WorkClient; bills: WorkInvoice[]; open: (id: number) => void;
}) {
  const {latest, undated} = latestPayment(bills);
  const work = new Map(data.work.filter(w => w.client_id === client.id).map(w => [w.id,w.title]));
  const events = clientWeekEvents(data)
    .filter(e => e.clientId === client.id && !e.done && e.kind !== 'due')
    .map(e => ({day:e.day, time:e.time, title:e.title, kind:e.kind === 'call' ? 'Созвон' : 'Задача'}));
  if (client.next_touch_at || client.next_touch_text) {
    events.push({ day:client.next_touch_at, time:undefined, title:client.next_touch_text || 'Связаться', kind:'Контакт' });
  }
  const next = events.sort((a,b)=>(a.day||'9999').localeCompare(b.day||'9999') || (a.time||'').localeCompare(b.time||''))[0];
  const files = data.resources.filter(r => work.has(r.work_id) && ['link','file'].includes(r.kind))
    .map(r => ({label:r.title, project:work.get(r.work_id), url:r.url}));
  if (client.contract_file_url) files.unshift({label:'Договор', project:undefined,url:client.contract_file_url});
  const links = files.filter(f=>usableLink(f.url));
  return <>
    {next && <div className="cd-next pi-next">
      <Clock3 aria-hidden/><div>
        <small>{next.kind} · {date(next.day)} {next.time}{next.day && next.day < data.today && <b> · Просрочено</b>}</small>
        <p>{next.title}</p>
      </div>
    </div>}
    {(latest || undated > 0) && <div className="pi-previous">
      {latest && <button className="cd-row" type="button" onClick={()=>open(latest.invoice.id)}>
        <ReceiptText aria-hidden/><span>Последняя оплата с датой<small>{date(latest.day)} · счёт № {latest.invoice.number || latest.invoice.id}</small></span>
        <b className="cd-ok">{money(latest.amount,latest.invoice.currency)}</b><ArrowUpRight aria-hidden/>
      </button>}
      {undated > 0 && <small>Оплат без даты — {undated}. Они уменьшают долг, но не входят в итог месяца.</small>}
    </div>}
    {(links.length > 0 || client.needs || client.interests || client.scope_included) &&
      <details className="pi-details">
        <summary><Files aria-hidden/>Задача клиента и материалы{links.length > 0 && <span>{links.length}</span>}</summary>
        <div>
          {client.needs && <p>{client.needs}</p>}
          {client.interests && <p>Интересуют услуги · {client.interests}</p>}
          {client.scope_included && <p>В договоре · {client.scope_included}</p>}
          {links.map((link,i)=><a key={i} className="cd-link" href={link.url} target="_blank" rel="noopener noreferrer">
            <span>{link.label}{link.project && <small>{link.project}</small>}</span><ArrowUpRight aria-hidden/>
          </a>)}
        </div>
      </details>}
  </>;
}
