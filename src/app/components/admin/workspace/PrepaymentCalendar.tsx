import { useMemo, useState, type ComponentProps } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ArrowUpRight } from 'lucide-react';
import { invoiceReceipts } from '../../../../../shared/admin-workspace';
import { monthLabel } from '../caseFromClient';
import { date, money } from './WorkspaceUI';
import { calendarItems, plusDays, type CalendarItem } from './clientJourney';
import { ClientDesk } from './ClientDesk';
import type { WorkspaceStore } from './useWorkspace';

const days = ['Вс','Пн','Вт','Ср','Чт','Пт','Сб'];
const dayLabel = (d:string) => date(d).replace(/\s*\d{4}.*/, '');

export function PrepaymentCalendar({store, clientId, workId, openInvoice}:{
  store:WorkspaceStore; clientId:string; workId:string; openInvoice:(id:number)=>void;
}) {
  const data=store.data!;
  const [expanded,toggle]=useState(false);
  const [offset,move]=useState(0);
  const [day,select]=useState('');
  const [all,showAll]=useState(false);
  const [entry,setEntry]=useState<Omit<ComponentProps<typeof ClientDesk>,'close'|'store'>>();
  const start=plusDays(data.today,offset);
  const last=plusDays(start,13);
  const events=useMemo(()=>{
    const projects=data.work.filter(w=>(clientId==='all'||w.client_id===Number(clientId)) &&
      (workId==='all'||w.id===Number(workId)));
    const invoices=data.invoices.filter(i=>(clientId==='all'||i.client_id===Number(clientId)) &&
      (workId==='all'||i.work_id===Number(workId)||(!i.work_id && i.kind==='retainer' && i.client_id===projects[0]?.client_id)));
    return calendarItems(start,invoices,projects);
  },[data,clientId,workId,start]);
  const names=useMemo(()=>new Map(data.clients.map(c=>[c.id,c.name])),[data.clients]);
  const visible=day?events.filter(e=>e.day===day):events;
  function show(e:CalendarItem){
    const bill=e.invoice;
    if (bill && !bill.client_id) return openInvoice(bill.id);
    const id=bill?.client_id || e.work?.client_id;
    if (id) setEntry({clientId:id,invoiceId:bill?.id,workId:e.work?.id,period:e.period,
      screen:bill?'bill':'renew'});
  }
  const shift=(n:number)=>{move(n);select('');showAll(false);};
  return <section className="admin-panel prepay" aria-label="Календарь предоплат">
    <button type="button" className="prepay-head" onClick={()=>toggle(!expanded)} aria-expanded={expanded}>
      <CalendarDays aria-hidden/><b>Календарь предоплат</b>
      <span>{dayLabel(start)} — {dayLabel(last)}</span>
      <small>{events.length ? 'Событий · '+events.length : 'Без событий'}</small>
      <ChevronDown aria-hidden/>
    </button>
    {expanded && <>
      <div className="prepay-nav">
        <button type="button" className="cd-link" onClick={()=>select('')} aria-pressed={!day}>Все даты</button>
        <span className="prepay-legend"><i data-tone="due">К оплате</i><i data-tone="paid">Оплачено</i><i data-tone="plan">План или черновик</i></span>
        <button type="button" className="admin-button" aria-label="Предыдущие 14 дней" disabled={offset===0} onClick={()=>shift(offset-14)}><ChevronLeft/></button>
        <button type="button" className="admin-button" onClick={()=>shift(0)}>Сегодня</button>
        <button type="button" className="admin-button" aria-label="Следующие 14 дней" onClick={()=>shift(offset+14)}><ChevronRight/></button>
      </div>
      <div className="prepay-dates">
        {Array.from({length:14},(_,n)=>{
          const d=plusDays(start,n);
          const items=events.filter(e=>e.day===d);
          return <button key={d} type="button" aria-pressed={d===day} aria-current={d===data.today?'date':undefined}
            aria-label={date(d)+', событий '+items.length} onClick={()=>select(day===d?'':d)}>
            <small>{days[new Date(d+'T12:00:00Z').getUTCDay()]}</small>
            <b>{Number(d.slice(-2))}</b>
            <i>{Array.from(new Set(items.map(e=>e.kind==='plan' || e.invoice?.status==='draft' ? 'plan' :
              e.kind==='payment'||e.invoice?.status==='paid'?'paid':'due'))).map(k=><span key={k} data-tone={k}/>)}</i>
          </button>;
        })}
      </div>
      {!visible.length && <p className="admin-meta">На эти даты нет запланированных оплат или поступлений.</p>}
      <div className="prepay-list" key={day+start} data-full={all}>
        {visible.slice(0,all?undefined:4).map((e,n)=>{
          const i=e.invoice, paid=e.kind==='payment', settled=i?.status==='paid';
          const receipts=i?invoiceReceipts(i):[];
          const lastDay=receipts.at(-1)?.day;
          const sum=paid || !i ? e.amount : settled || i.status==='draft'? i.amount : e.amount;
          const status=paid?'Получено':settled?'Оплачено':!i?'Без счёта':i.status==='draft'?'Черновик':'К оплате';
          const title=i && !i.work_id && i.kind==='retainer'?'Общий счёт':i?.note || e.work?.title || 'Счёт';
          return <button key={n} type="button" onClick={()=>show(e)}>
            <span>{dayLabel(e.day)}<small>{paid?'Поступление':e.kind==='period'?'Начало периода':e.kind==='plan'?'По ставке':'Срок оплаты'}</small></span>
            <span><b>{names.get(i?.client_id || e.work?.client_id || 0) || i?.payer || 'Без клиента'}</b><small>{title}</small></span>
            <span>{e.period?monthLabel(e.period):'Разовая услуга'}
              <small>{!paid && lastDay?'Платёж '+date(lastDay):i?'№ '+(i.number||i.id):'План'}</small></span>
            <b>{money(sum,e.currency)}</b>
            <span data-tone={paid||settled?'paid':i?.status==='issued'?'due':'plan'}>{status}</span>
            <ArrowUpRight aria-hidden/>
          </button>;
        })}
      </div>
      {visible.length>4 && <button type="button" className="cd-link prepay-more" aria-expanded={all}
        onClick={()=>showAll(!all)}>{all?'Свернуть список':'Показать все события · '+visible.length}</button>}
    </>}
    {entry && <ClientDesk store={store} {...entry} close={()=>setEntry(undefined)}/>}
  </section>;
}
