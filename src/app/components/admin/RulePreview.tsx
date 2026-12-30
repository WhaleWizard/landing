import { useState } from 'react';
import { ArrowRight, ListChecks, RefreshCw } from 'lucide-react';
import { invoiceOutstanding, type WorkspaceTarget, type WorkspaceData } from '../../../../shared/admin-workspace';
import { useWorkspace } from './workspace/useWorkspace';
import '../../../styles/admin-workflow.css';

const labels = {invoice:'Счета с остатком', task:'Задачи к сроку', contact:'Повторный контакт'};
type Kind = keyof typeof labels;
interface Event { key:string; kind:Kind; day:string; name:string; client:string; target:WorkspaceTarget }
export function upcoming(data: WorkspaceData) {
  const names = new Map(data.clients.map(c=>[c.id,c.name]));
  const rows = new Map<string,Event>();
  const add = (kind:Kind,id:number,day:string|null,name:string,target:WorkspaceTarget)=>{
    if (!day || day>data.today) return;
    const key = [kind,id,day].join('/');
    rows.set(key,{key,kind,day,name,client:names.get(target.clientId??0)??'',target});
  };
  for (const i of data.invoices) {
    if (i.status==='issued' && invoiceOutstanding(i)>0)
      add('invoice',i.id,i.due_at,'Проверить счёт '+(i.number||'№'+i.id),{section:'finance',clientId:i.client_id??undefined,invoiceId:i.id});
  }
  for (const t of data.tasks) {
    if (!t.done) add('task',t.id,t.due_at,t.title,t.work_id?{section:'projects',workId:t.work_id,clientId:t.client_id}:{section:'clients',clientId:t.client_id});
  }
  for (const c of data.clients) {
    if (c.status==='active') add('contact',c.id,c.next_touch_at,c.next_touch_text||'Связаться с клиентом',{section:'clients',clientId:c.id});
  }
  return Array.from(rows.values()).sort((a,b)=>a.day.localeCompare(b.day)||a.key.localeCompare(b.key));
}
type Props = { password:string; onNavigate:(target:WorkspaceTarget)=>void };
export default function RulePreview(props:Props) {
  const [open,setOpen] = useState(false);
  return <section className="admin-panel wf-panel">
    <div className="wf-header"><div><h3><ListChecks aria-hidden/>Проверка правил</h3>
      <p className="admin-hint">Посмотрите, о чём система напомнила бы сегодня. Отправка отключена, деньги и задачи не меняются.</p></div>
      <button className="admin-button" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'Скрыть проверку':'Проверить правила'}</button>
    </div>
    {open && <Simulation {...props}/>}
  </section>;
}
function Simulation({password,onNavigate}:Props) {
  const {data,loading,error,load} = useWorkspace(password);
  const [active,setActive] = useState({invoice:true,task:true,contact:true});
  const rows = data?upcoming(data).filter(r=>active[r.kind]):[];
  return <>
    <div className="wf-row">{(Object.keys(labels) as Kind[]).map(k=>
      <button key={k} className={'admin-crm-chip '+(active[k]?'is-active is-primary':'')} aria-pressed={active[k]}
        onClick={()=>setActive({...active,[k]:!active[k]})}>{labels[k]} · {active[k]?'вкл':'выкл'}</button>)}
      <button className="admin-button" disabled={loading} onClick={()=>void load()}><RefreshCw/>Обновить</button>
    </div>
    <div className="admin-hint">Только для этой проверки. Один сигнал на запись и дату, включая просроченные.</div>
    <div className="wf-events" role="status">{loading?'Сверяю сроки…':error||(!rows.length?'Нет совпадений для выбранных правил.':
      rows.map(r=><button key={r.key} title={r.key} onClick={()=>onNavigate(r.target)}>
        <time dateTime={r.day}>{r.day.split('-').reverse().join('.')}</time><span>{r.client}</span><span>{r.name}</span><ArrowRight aria-hidden/>
      </button>))}</div>
  </>;
}
