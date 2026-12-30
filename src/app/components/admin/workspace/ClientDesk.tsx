import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import AdminOverlay from '../AdminOverlay';
import {
  ArrowDownLeft, ArrowRight, Check, ChevronLeft, CircleUserRound,
  FileText, History, Layers, MessagesSquare, RefreshCw, Wallet, X,
} from 'lucide-react';
import {
  invoiceOutstanding, invoiceReceived, invoiceReceipts, moneyGroups,
  type ClientWork, type WorkInvoice, type WorkspaceData,
} from '../../../../../shared/admin-workspace';
import { useDialogFocus, useDialogScrollLock } from '../../hooks/useDialogFocus';
import { monthLabel } from '../caseFromClient';
import { useWorkspace, type WorkspaceStore } from './useWorkspace';
import QuickProject from './QuickProject';
import { ClientContext } from './ClientContext';
import { useWorkspaceGuard } from './useWorkspaceGuard';
import { date, money } from './WorkspaceUI';
import {
  billTitle, dueDay, historyFor, nextMonth, openBills, paymentPayload, renewalBills,
  renewalPayload, type LeadHistory,
} from './clientJourney';
import '../../../../styles/admin-client-desk.css';

type Screen = 'overview' | 'payment' | 'history' | 'renew' | 'bill';
type Entry = { clientId: number; workId?: number; invoiceId?: number; period?: string; screen: Screen };
interface DeskProps extends Entry { store: WorkspaceStore; close: () => void }
type TriggerProps = {
  store?: WorkspaceStore; password?: string; clientId: number; workId?: number; invoiceId?: number;
  canRenew?: boolean; payment?: boolean; label?: string; disabled?: boolean;
};

export function DeskActions({store,password,clientId,workId,invoiceId,canRenew,payment,label,disabled}:TriggerProps) {
  const [screen,setScreen] = useState<Screen>();
  const close = () => setScreen(undefined);
  const props = { clientId,workId,invoiceId,close };
  return <>
    <button type="button" className="admin-button desk-trigger" aria-haspopup="dialog" disabled={disabled}
      onClick={()=>setScreen('overview')}><CircleUserRound aria-hidden />{label || 'Клиент'}</button>
    {payment && <button type="button" className="admin-button desk-trigger" aria-haspopup="dialog" disabled={disabled}
      onClick={()=>setScreen('payment')}><Wallet aria-hidden />Принять оплату</button>}
    {canRenew && <button type="button" className="admin-button desk-trigger" aria-haspopup="dialog" disabled={disabled}
      onClick={()=>setScreen('renew')}><RefreshCw aria-hidden />Продлить на месяц</button>}
    {screen && (store ? <ClientDesk {...props} store={store} screen={screen} /> :
      <LoadClientDesk {...props} password={password || ''} screen={screen} />)}
  </>;
}

function LoadClientDesk({password,...props}: Omit<DeskProps,'store'> & {password: string}) {
  const store = useWorkspace(password);
  return <ClientDesk {...props} store={store}/>;
}

const tabs = [
  ['overview','Обзор',Layers], ['payment','Оплата',Wallet], ['history','История',History],
] as const;

function BillRow({i, work, open}: {i: WorkInvoice; work?: ClientWork; open: () => void}) {
  const left = invoiceOutstanding(i);
  return <button type="button" className="cd-row" onClick={open}>
    <span><b>{billTitle(i,work)}</b><small>№ {i.number || i.id} · {i.due_at ? 'до ' + date(i.due_at) : 'без срока'}</small></span>
    <span className="cd-number">{money(left || i.amount,i.currency)}
      <small>{i.status === 'draft' ? 'Черновик' : i.status === 'paid' ? 'Оплачен' : i.status === 'cancelled' ? 'Отменён' : invoiceReceived(i) ? 'Остаток' : 'К оплате'}</small>
    </span><ArrowRight aria-hidden />
  </button>;
}

export function ClientDesk({store,clientId,workId,invoiceId,period,screen: initial,close}: DeskProps) {
  const {data} = store;
  const client = data?.clients.find(c=>c.id === clientId);
  const bills = data?.invoices.filter(i=>i.client_id === clientId) || [];
  const projects = data?.work.filter(w=>w.client_id === clientId) || [];
  const active = projects.filter(w=>w.status === 'active');
  const pending = openBills(bills,clientId,workId);
  const [screen,setScreen] = useState(initial);
  const [selectedWork,setWork] = useState(workId);
  const [selected,setSelected] = useState<number | null | undefined>(invoiceId);
  const [dirty,setDirty] = useState(false);
  const [submitting,setSubmitting] = useState(false);
  const [discard,setDiscard] = useState<(() => void) | null>(null);
  const [receipt,setReceipt] = useState<{amount:number;currency:string;day:string;id:number}>();
  const [issued,setIssued] = useState(false);
  const [preparing,prepare] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const previous = useRef<HTMLElement|null>(null);
  useWorkspaceGuard(dirty || submitting);
  const leave = (action:()=>void) => {
    if (submitting || discard) return;
    if (!dirty) return action();
    previous.current = document.activeElement as HTMLElement;
    setDiscard(()=>action);
  };
  const stay = () => {
    setDiscard(null);
    requestAnimationFrame(()=>previous.current?.focus());
  };
  const ref = useDialogFocus<HTMLElement>(true,()=>discard ? stay() : leave(close),closeButton);
  useDialogScrollLock(true);
  useEffect(()=>{ if (discard) keepButton.current?.focus(); },[discard]);
  const go = (next:Screen,id?:number|null,w?:number) => {
    setDirty(false);
    setScreen(next);
    setSelected(id);
    setWork(w ?? workId);
    setReceipt(undefined);
    setIssued(false);
    prepare(false);
    body.current?.scrollTo?.(0,0);
    body.current?.focus({preventScroll:true});
  };
  const pay = (id?:number|null) => leave(()=>go('payment',id));
  const selectedId = selected === undefined && screen === 'payment' && pending.length === 1 ? pending[0].id : selected;
  const invoice = bills.find(i=>i.id === (receipt?.id ?? selectedId));
  const work = projects.find(w=>w.id === selectedWork);
  const renew = (w:ClientWork) => leave(()=>go('renew',undefined,w.id));
  const view = (id:number) => leave(()=>go('bill',id));
  const due = moneyGroups(pending.map(i=>({amount:invoiceOutstanding(i),currency:i.currency})));
  const got = moneyGroups(bills.filter(i=>i.status !== 'cancelled').flatMap(i=>invoiceReceipts(i)
    .filter(p=>p.day?.slice(0,7)===data?.today.slice(0,7)).map(p=>({currency:i.currency,amount:p.amount}))));
  const rows = (list: WorkInvoice[], choose: (id:number)=>void) => list.map(i=>
    <BillRow key={i.id} i={i} work={projects.find(w=>w.id===i.work_id)} open={()=>choose(i.id)}/>);
  return <AdminOverlay><div className="cd-shade" onClick={e=>{if(e.target===e.currentTarget)leave(close)}}>
    <aside className="cd-desk" ref={ref} role="dialog" aria-modal="true" aria-label="Клиент и расчёты">
      <div className="cd-head">
        <span className="cd-initial" aria-hidden>{client?.name.trim().slice(0,1).toUpperCase() || '·'}</span>
        <div><h2>{client?.name || 'Клиент'}</h2>
          <p>{[client?.company !== client?.name && client?.company,client?.contact_method,client?.contact_value].filter(Boolean).join(' · ') || (client ? 'Контакт не указан' : '')}</p></div>
        <button type="button" ref={closeButton} className="admin-button admin-button--quiet" aria-label="Закрыть панель клиента" disabled={submitting} onClick={()=>leave(close)}><X/></button>
      </div>
      {client && <div className="cd-tabs" role="group" aria-label="Сведения о клиенте">
        {tabs.map(([key,title,Icon])=><button key={key} type="button" disabled={!!discard || submitting}
          aria-pressed={(screen==='bill'||screen==='renew'?'overview':screen)===key}
          onClick={()=>{if(key!==screen)leave(()=>go(key,key==='payment' && pending.some(i=>i.id===invoiceId) ? invoiceId : undefined));}}>
          <Icon aria-hidden/>{title}</button>)}
      </div>}
      <div className="cd-body" tabIndex={-1} ref={body} hidden={!!discard}>
        {store.error && <div className="cd-notice" role="alert">{store.migration || store.error}
          <button className="admin-button" type="button" onClick={()=>void store.load()}>Повторить</button></div>}
        {(!data || !client) && !store.error && <p role="status">{store.loading ? 'Загружаю данные…' : 'Карточка недоступна. Обновите список клиентов.'}</p>}
        {data && client && <>
          {store.historyIncomplete && <p role="status" className="cd-notice">Загружена часть истории. Старые записи могут отсутствовать.</p>}
          {screen === 'overview' && <>
            <div className="cd-totals">
              <div><span>Получено · {monthLabel(data.today.slice(0,7))}</span>
                {got.length ? got.map(v=><strong className="cd-ok" key={v.currency}>{money(v.amount,v.currency)}</strong>) : <strong>Нет оплат</strong>}</div>
              <div><span>Осталось по счетам</span>
                {due.length ? due.map(v=><strong key={v.currency}>{money(v.amount,v.currency)}</strong>) : <strong>Нет долга</strong>}</div>
            </div>
            {pending.length>0 && <button type="button" className="admin-button admin-button--primary cd-wide" onClick={()=>pay(pending.some(i=>i.id===invoiceId)?invoiceId:undefined)}><ArrowDownLeft/>Принять оплату</button>}
            <ClientContext data={data} client={client} bills={bills} open={view}/>
            <h3>В работе <span>{active.length}</span></h3>
            {active.map(w=><div key={w.id} className="cd-row cd-project">
              <span><b>{w.title}</b><small>{money(w.amount,w.currency)} {w.billing==='monthly' ? 'в месяц' : 'разово'}</small></span>
              {w.billing==='monthly' && w.amount>0 && <button type="button" className="admin-button" onClick={()=>renew(w)}><RefreshCw/>Продлить на месяц</button>}
            </div>)}
            {!active.length && <p>Активных проектов нет.</p>}
            <h3>Счета клиента <span>{bills.length}</span></h3>
            {rows([...pending,...bills.filter(i=>invoiceOutstanding(i)===0)].slice(0,5),view)}
            {!bills.length && <p>Счетов пока нет.</p>}
            {bills.length>5 && <button type="button" className="cd-link" onClick={()=>go('history')}>Посмотреть историю <ArrowRight/></button>}
          </>}
          {screen === 'payment' && (receipt ? <div className="cd-success" role="status">
            <Check/><h3>Оплата записана</h3><strong>{money(receipt.amount,receipt.currency)}</strong>
            <p>{date(receipt.day)} · В поступлениях за {monthLabel(receipt.day.slice(0,7))}</p>
            {invoice && !store.error && <p>Остаток по счёту № {invoice.number || receipt.id} · <b>{money(invoiceOutstanding(invoice),invoice.currency)}</b></p>}
            <button type="button" className="admin-button" onClick={()=>go('history')}>В историю <ArrowRight/></button>
          </div> : invoice && invoiceOutstanding(invoice)>0 ? <>
            <button type="button" className="cd-link" onClick={()=>pay(null)}><ChevronLeft/>К счетам клиента</button>
            <PaymentForm key={invoice.id} invoice={invoice} work={projects.find(w=>w.id===invoice.work_id)} store={store}
              setDirty={setDirty} saving={setSubmitting} success={(amount, day)=>{
                setDirty(false); setReceipt({amount,day,currency:invoice.currency,id:invoice.id});
              }}/>
          </> : <>
            <h3>Выберите счёт <span>{pending.length}</span></h3>
            {rows(pending,pay)}
            {!pending.length && <p>Выставленных счетов с остатком нет.</p>}
            {!pending.length && !bills.some(i=>i.status==='draft') && (preparing ?
              <QuickProject store={store} client={client} project={work} onDirty={setDirty} onSaved={()=>go('overview')} /> :
              <button type="button" className="admin-button" onClick={()=>prepare(true)}><FileText/>Проект и новый счёт</button>)}
            {bills.some(i=>i.status==='draft') && <><h3>Сначала нужно выставить</h3>{rows(bills.filter(i=>i.status==='draft'),view)}</>}
          </>)}
          {screen === 'history' && <ClientHistory data={data} store={store} id={clientId} leadId={client.lead_id} open={view}/>}
          {screen === 'renew' && work && <Renew work={work} initialPeriod={period} store={store}
            rows={list=>rows(list,view)} pay={pay} back={()=>go('overview')} saving={setSubmitting}
            onIssue={id=>{go('bill',id);setIssued(true);}}/>}
          {screen === 'bill' && <>
            <button type="button" className="cd-link" onClick={()=>go('overview')}><ChevronLeft/>К обзору</button>
            {issued && <p className="cd-ok" role="status">Счёт выставлен. Оплата учитывается отдельно.</p>}
            {invoice ? <BillDetails invoice={invoice} work={projects.find(w=>w.id===invoice.work_id)} pay={()=>pay(invoice.id)}/> :
              <p>Обновите данные, чтобы увидеть счёт.</p>}
            {invoice?.status==='draft' && <button type="button" className="admin-button admin-button--primary cd-wide"
              disabled={store.busy} onClick={async()=>{
                setSubmitting(true);
                try {
                  const result=await store.mutate({...invoice,action:'save_invoice',status:'issued',issued_at:invoice.issued_at || data.today},'Счёт выставлен');
                  if (result) setIssued(true);
                } finally { setSubmitting(false); }
              }}>Отметить выставленным</button>}
          </>}
        </>}
      </div>
      {discard && <div className="cd-body" role="alert"><h3>Выйти без сохранения?</h3><p>Введённые данные оплаты будут потеряны.</p>
        <div className="cd-actions"><button ref={keepButton} className="admin-button admin-button--primary" type="button" onClick={stay}>Продолжить ввод</button>
          <button type="button" className="admin-button" onClick={()=>{setDiscard(null);discard();}}>Выйти без сохранения</button></div></div>}
    </aside>
  </div></AdminOverlay>;
}

function BillDetails({invoice:i,work,pay}:{invoice: WorkInvoice; work?:ClientWork; pay?:()=>void}) {
  const paid = invoiceReceived(i);
  return <>
    <h3>Счёт № {i.number || i.id}</h3>
    <p>{billTitle(i,work)}</p>
    <div className="cd-summary pi-chain">
      <div><span>Согласовано{work && <small>Текущая цена · {work.billing === 'monthly' ? 'в месяц' : 'разово'}</small>}</span>
        <b>{work && work.status !== 'proposed' && work.status !== 'cancelled' && work.amount > 0 ? money(work.amount,work.currency) : '—'}</b></div>
      <div><span>{i.status === 'draft' ? 'Черновик' : i.status === 'cancelled' ? 'Сумма отменённого счёта' : 'Выставлено'}
        {i.issued_at && <small>{date(i.issued_at)}</small>}</span><b>{money(i.amount,i.currency)}</b></div>
      <div><span>Получено<small>По этому счёту</small></span><b className="cd-ok">{money(paid,i.currency)}</b></div>
      <div><span>Осталось{i.due_at && <small>До {date(i.due_at)}</small>}</span>
        <b>{i.status==='cancelled' ? 'Отменён' : i.status==='draft' ? 'Черновик' : money(invoiceOutstanding(i),i.currency)}</b>
      </div>
      {i.amount>0 && <progress aria-label="Доля оплаты" value={paid} max={i.amount}/>}
    </div>
    {i.status==='draft' && <p>Проверьте сумму и период перед выставлением. Платёж можно будет записать следующим шагом.</p>}
    {pay && invoiceOutstanding(i)>0 && <button type="button" className="admin-button admin-button--primary cd-wide" onClick={pay}>
      <Wallet/>Принять оплату</button>}
    {pay && invoiceReceipts(i).map(p=><div key={p.id} className="cd-row"><span>{p.day?date(p.day):'Дата не указана'}</span><b>{money(p.amount,i.currency)}</b></div>)}
  </>;
}

type Saving = {store: WorkspaceStore; saving:(value:boolean)=>void};
function PaymentForm({invoice,work,store,setDirty,saving,success}: Saving & {
  invoice:WorkInvoice; work?:ClientWork; setDirty:(value:boolean)=>void; success:(amount:number,day:string)=>void;
}) {
  const today=store.data!.today;
  const [snapshot]=useState(invoice);
  const left=invoiceOutstanding(snapshot);
  const [raw,setRaw]=useState(String(left));
  const [day,setDay]=useState(today);
  const [note,setNote]=useState('');
  const [failed,setFailed]=useState(false);
  const clean=raw.replace(/[\s\u00a0]/g,'').replace(',','.');
  const amount=/^\d+([.]\d{1,2})?$/.test(clean) ? Number(clean) : NaN;
  const remain=Math.round((left-amount)*100)/100;
  const error = !(amount>0) ? 'Введите сумму с точностью до сотых.' : remain<0 ? 'Сумма превышает остаток.' :
    !day || day>today ? 'Дата поступления не может быть позже сегодняшней.' : '';
  const stale = left!==invoiceOutstanding(invoice) || snapshot.amount!==invoice.amount ||
    snapshot.currency!==invoice.currency || snapshot.period!==invoice.period || snapshot.work_id!==invoice.work_id;
  return <form className="cd-form" onChange={()=>setDirty(true)} onSubmit={async e=>{
    e.preventDefault();
    if (error || store.busy || stale) return;
    saving(true);
    try {
      const saved=await store.mutate(paymentPayload(snapshot,amount,day,note.trim()),'Оплата записана в финансах');
      if (saved) success(amount,day);
      else setFailed(true);
    } finally { saving(false); }
  }}>
    <BillDetails invoice={snapshot} work={work}/>
    <div className="cd-fields">
      <label className="admin-field"><span className="admin-label">Получено, {snapshot.currency}</span>
        <input className="admin-input" inputMode="decimal" value={raw} onChange={e=>setRaw(e.target.value)} disabled={store.busy} required/>
      </label>
      <label className="admin-field"><span className="admin-label">Дата поступления</span>
        <input className="admin-input" type="date" max={today} value={day} onChange={e=>setDay(e.target.value)} disabled={store.busy} required/>
      </label>
    </div>
    <label className="admin-field"><span className="admin-label">Комментарий</span>
      <input className="admin-input" placeholder="Необязательно" value={note} maxLength={500} onChange={e=>setNote(e.target.value)} disabled={store.busy}/>
    </label>
    {stale || failed ? <div className="cd-notice" role="alert">{stale ? 'Счёт изменился. Выберите его заново и проверьте остаток.' : 'Не удалось подтвердить оплату. Проверьте поступления перед повтором.'}
      <button type="button" className="admin-button" disabled={store.loading} onClick={()=>void store.load()}>Обновить</button></div> : null}
    {error ? <p role="alert">{error}</p> : <div className="cd-row" aria-live="polite">
      <span>Остаток после оплаты<small>Поступление за {monthLabel(day.slice(0,7))}</small></span>
      <b>{money(remain,invoice.currency)}</b>
    </div>}
    <button disabled={!!error || stale || store.busy} type="submit" className="admin-button admin-button--primary cd-wide">
      <Check/>{error ? 'Подтвердить оплату' : 'Записать '+money(amount,invoice.currency)}
    </button>
  </form>;
}

function Renew({work,store,initialPeriod,rows,pay,back,saving,onIssue}:Saving & {
  work:ClientWork; initialPeriod?:string; rows:(b:WorkInvoice[])=>ReactNode; pay:(id:number)=>void; back:()=>void; onIssue:(id:number)=>void;
}) {
  const data=store.data!;
  const [period,setPeriod]=useState(initialPeriod || nextMonth(data.today));
  const bills=renewalBills(data.invoices,work,period);
  const [failed,setFailed]=useState(false);
  const valid=/^\d{4}-\d\d$/.test(period) && period>=data.today.slice(0,7);
  const allowed=valid && work.status==='active' && work.amount>0 && work.billing==='monthly';
  return <>
    <button type="button" className="cd-link" onClick={back}><ChevronLeft/>К обзору</button>
    <h3>Продлить на месяц</h3><p>{work.title}</p>
    <label className="admin-field"><span className="admin-label">Месяц работы</span>
      <input className="admin-input" type="month" value={period} min={data.today.slice(0,7)}
        disabled={store.busy} onChange={e=>{setPeriod(e.target.value);setFailed(false);}}/></label>
    {!valid ? <p>Укажите текущий или будущий месяц.</p> : bills.length===1 && bills[0].status!=='draft' ? <>
      <p>Ставка {money(work.amount,work.currency)} в месяц. За {monthLabel(period)} счёт уже выставлен.</p>
      <BillDetails invoice={bills[0]} work={bills[0].work_id ? work : undefined} pay={()=>pay(bills[0].id)}/>
    </> : <>
      <div className="cd-summary">
        <div><span>Ставка в месяц</span><b>{money(work.amount,work.currency)}</b></div>
        {!bills.length && <div><span>Срок оплаты</span><b>{date(dueDay(work,period))}</b></div>}
        {bills.length ? bills.map(i=><div key={i.id}><span>Получено по № {i.number||i.id}</span><b>{money(invoiceReceived(i),i.currency)}</b></div>) :
          <div><span>Внесено по счетам</span><b>{money(0,work.currency)}</b></div>}
      </div>
      {bills.length ? <>
        <p>За {monthLabel(period)} уже есть счёт. Повторно выставлять его не нужно.</p>{rows(bills)}
      </> : allowed ? <>
        <p>Создастся счёт за {monthLabel(period)}. Оплату можно записать отдельно, когда поступят деньги.</p>
        {failed && <button className="cd-link" type="button" onClick={()=>void store.load()}>Обновить список счетов</button>}
        <button type="button" className="admin-button admin-button--primary cd-wide" disabled={store.busy} onClick={async()=>{
          saving(true);
          try {
            const result=await store.mutate(renewalPayload(work,period),'Счёт выставлен');
            if (result?.invoiceId) onIssue(Number(result.invoiceId));
            else {setFailed(true);await store.load();}
          } finally {saving(false);}
        }}><FileText/>Выставить счёт на {money(work.amount,work.currency)}</button>
      </> : <p>Для продления нужен действующий ежемесячный проект с указанной ставкой.</p>}
    </>}
  </>;
}

function ClientHistory({store,data,id,leadId,open}:{store:WorkspaceStore;data:WorkspaceData;id:number;leadId:number|null;open:(id:number)=>void}) {
  const [crm,setCrm]=useState<LeadHistory>();
  const [failed,setFailed]=useState(false);
  const [attempt,retry]=useState(0);
  const [group,filter]=useState('all');
  const [limit,setLimit]=useState(20);
  const {readLead}=store;
  useEffect(()=>{
    if (!leadId) return;
    const controller=new AbortController();
    setFailed(false);
    void readLead(leadId,controller.signal).then(bundle=>{
      if (!controller.signal.aborted) setCrm(bundle);
    }).catch(()=>{ if (!controller.signal.aborted) setFailed(true); });
    return ()=>controller.abort();
  },[readLead,leadId,attempt]);
  const events=useMemo(()=>historyFor(data,id,crm?.lead.id===leadId?crm:undefined),[data,id,crm,leadId]);
  const list=events.filter(e=>group==='all'||e.group===group);
  return <>
    <div className="cd-filters" role="group" aria-label="Фильтр истории">
      {[['all','Всё'],['money','Деньги'],['talk','Договорённости'],['project','Работа']].map(([value,title])=>
        <button key={value} type="button" aria-pressed={value===group} onClick={()=>{filter(value);setLimit(20);}}>{title}</button>)}
    </div>
    {leadId && !crm && (failed ? <p>История заявки недоступна. <button type="button" className="cd-link" onClick={()=>retry(v=>v+1)}>Повторить</button></p>:<p>Загружаю заявку…</p>)}
    {store.historyIncomplete || crm?.activities.length===200 ? <small>Показана часть событий.</small> : null}
    {data.historySince && (group==='all'||group==='money') && <small>Счета с {date(data.historySince)} и все открытые.</small>}
    {!list.length && <p>Нет записей в этой группе.</p>}
    <ol className="cd-events">
      {list.slice(0,limit).map((event,n)=>{
        const Icon=event.group==='money'?Wallet:event.group==='talk'?MessagesSquare:Layers;
        return <li key={n} data-kind={event.group}>
          {list[n-1]?.day!==event.day && <h4>{date(event.day)}</h4>}
          <div><i><Icon aria-hidden/></i>
            <div><b>{event.title}</b><p>{event.detail}</p></div>
            {event.bill && <button type="button" className="admin-button admin-button--quiet" aria-label={'Открыть счёт '+(event.bill.number || event.bill.id)} onClick={()=>open(event.bill!.id)}><ArrowRight/></button>}
          </div>
        </li>;
      })}
    </ol>
    {list.length>limit && <button type="button" className="cd-link" onClick={()=>setLimit(limit+20)}>Показать ещё</button>}
  </>;
}
