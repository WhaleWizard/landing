import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowUpRight, Copy, Plus } from 'lucide-react';
import { adTotals, placementLink, sameTags, tagFields,
  type CreativeData, type ExperimentResult, type Placement } from '../../../../shared/admin-workflow';
import type { PlacementStat } from '../../../../shared/attribution-insights';
import { useWorkspaceGuard, useWorkspaceNavigation } from './workspace/useWorkspaceGuard';
import '../../../styles/admin-workflow.css';

function useWorkflow<T>(password:string, view:string, days=30) {
  const [data,setData] = useState<T>();
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const sequence = useRef(0);
  const lock = useRef(false);
  const request = useCallback(async (target:string, body?:object) => {
    const url = '/api/admin/workflow?view='+target+'&days='+days+'&timezone_offset='+new Date().getTimezoneOffset();
    const response = await fetch(url,{
      headers:{'X-Admin-Password':password,'Content-Type':'application/json'},cache:'no-store',
      method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,
    });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || 'Не удалось загрузить раздел.');
    return result;
  },[password,days]);
  const load = useCallback(async()=>{
    const n = ++sequence.current;
    setError('');
    try {
      const result = await request(view);
      if (n===sequence.current) setData(result);
    } catch (e) {
      if (n===sequence.current) { setData(undefined); setError(message(e)); }
    }
  },[request,view]);
  useEffect(()=>{ void load(); return ()=>{sequence.current++;}; },[load]);
  async function save(target:string, body:object, close:()=>void) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await request(target,body);
      setData(undefined);
      close();
      await load();
    } catch (e) { setError(message(e)); }
    finally { lock.current=false; setBusy(false); }
  }
  return {data,error,busy,load,save};
}
function message(e:unknown) {
  return e instanceof Error && !(e instanceof SyntaxError) ? e.message : 'Проверьте соединение и повторите попытку.';
}
function Wait({error,reload}:{error:string;reload:()=>void}) {
  return <div className="admin-panel wf-panel" role="status">{error||'Загружаю…'}
    {error && <button className="admin-button" onClick={reload}>Повторить</button>}</div>;
}
function Editor({children,onSubmit,onCancel,busy,error,action}:{
  children:ReactNode; onSubmit:(form:FormData)=>void; onCancel:()=>void; busy:boolean; error:string; action:string;
}) {
  const [dirty,setDirty] = useState(false);
  const leave = useWorkspaceNavigation();
  useWorkspaceGuard(dirty||busy);
  const submit = (event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    onSubmit(new FormData(event.currentTarget));
  };
  return <form className="admin-panel wf-panel" onSubmit={submit} onChange={()=>setDirty(true)}>
    <fieldset className="wf-fields" disabled={busy}>{children}</fieldset>
    {error && <div role="alert" className="wf-error">{error}</div>}
    <div className="wf-row">
      <button className="admin-button admin-button--primary" disabled={busy}>{busy?'Сохраняю…':action}</button>
      <button className="admin-button" type="button" disabled={busy} onClick={()=>leave(onCancel)}>Отмена</button>
    </div>
  </form>;
}
const formatDate = (s:string) => new Date(s+'T12:00:00').toLocaleDateString('ru-RU',{day:'numeric',month:'short',year:'numeric'});
const money = (cents:number, currency:string) => (cents/100).toLocaleString('ru-RU')+' '+currency;
type Journal = {today:string; entries:ExperimentResult[]};
export function ChangeLog({password}:{password:string}) {
  const api = useWorkflow<Journal>(password,'experiments');
  const [edit,setEdit] = useState<Partial<ExperimentResult>>();
  if (!api.data) return <Wait error={api.error} reload={api.load}/>;
  const {entries,today} = api.data;
  const close = ()=>setEdit(undefined);
  return <section className="wf-flow" aria-label="Изменения рекламы">
    {edit?<Editor busy={api.busy} error={api.error} action="Сохранить изменение" onCancel={close}
      onSubmit={form=>void api.save('experiments',{...Object.fromEntries(form),id:edit.id,revision:edit.revision??0},close)}>
      <label>Дата изменения<input className="admin-input" type="date" name="day" required defaultValue={edit.day??today} max={today}/></label>
      <label className="wf-wide">Что изменилось<input className="admin-input" required name="title" maxLength={180} defaultValue={edit.title} placeholder="Например, сменили оффер на странице услуги"/></label>
      <label>Гипотеза и другие факторы<textarea className="admin-input" rows={3} name="context" maxLength={1000} defaultValue={edit.context}/></label>
      <label>Решение по результатам<textarea className="admin-input" rows={3} name="decision" maxLength={1000} defaultValue={edit.decision}/></label>
    </Editor>:<div className="wf-row"><button className="admin-button admin-button--primary" onClick={()=>setEdit({id:crypto.randomUUID()})}><Plus/>Отметить изменение</button>
      <span className="admin-hint">По всем источникам, по дате последней заявки контакта. Сравнение не доказывает причину роста.</span></div>}
    {!entries.length && !edit && <div className="admin-panel wf-panel">Добавьте первую отметку, чтобы сравнить две недели.</div>}
    {!edit && entries.map(row=><article className="admin-panel wf-panel" key={row.id}>
      <div className="wf-header"><div><div className="admin-meta">{formatDate(row.day)}</div><h3>{row.title}</h3></div>
        <button className="admin-button" onClick={()=>{setEdit(row);window.scrollTo({top:0});}}>Уточнить и записать решение</button></div>
      {row.context && <p>{row.context}</p>}
      <div className="wf-metrics">
        <Metric label="Заявки до" value={row.before}/><Metric label="Заявки после" value={row.after??'Идёт наблюдение'}/>
        <Metric label="Разница" value={row.after===null?'—':(row.after>row.before?'+':'')+(row.after-row.before)}/>
        <Metric label="Других изменений в окне" value={row.overlaps}/>
      </div>
      {row.decision && <p><b>Решение</b> · {row.decision}</p>}
    </article>)}
  </section>;
}
function Metric({label,value}:{label:string;value:ReactNode}) {
  return <div><span>{label}</span><strong>{value}</strong></div>;
}

type Draft = Partial<Placement>;
type CreativeProps = {password:string;days:number;seed?:{url:string;name:string};stats?:PlacementStat[]|null;onSaved:()=>void};
export function CreativePanel({password,days,seed,stats,onSaved}:CreativeProps) {
  const api = useWorkflow<CreativeData>(password,'placements',days);
  const [draft,setDraft] = useState<Draft|undefined>(()=>seed?{asset_url:seed.url,title:seed.name,id:crypto.randomUUID()}:undefined);
  const [work,setWork] = useState('');
  const [active,setActive] = useState<Placement>();
  const [asset,setAsset] = useState<Placement>();
  const [copyState,setCopyState] = useState('');
  const [day,setDay] = useState('');
  const [scope,setScope] = useState<'project'|'own'>('own');
  const leave = useWorkspaceNavigation();
  if (!api.data) return <Wait error={api.error} reload={api.load}/>;
  const {today,entries,metrics,projects} = api.data;
  const from = new Date(Date.parse(today)-(days-1)*86400000).toISOString().slice(0,10);
  const list = entries.filter(p=>p.scope===scope && !p.archived && (!work || p.work_id===Number(work)));
  const row = metrics.find(r=>r.placement_id===active?.id && r.day===day);
  const close = ()=>{setDraft(undefined);setActive(undefined);setAsset(undefined);};
  const start = (p?:Placement)=>{
    setDraft({...p,id:crypto.randomUUID(),scope,work_id:p?.work_id??(Number(work)||null),version:'',content:''});
    setCopyState('');
    window.scrollTo({top:0});
  };
  if (asset) return <Editor busy={api.busy} error={api.error} onCancel={close} action="Сохранить ссылку"
    onSubmit={form=>void api.save('asset',{id:asset.id,previous:asset.asset_url,revision:asset.revision,asset_url:form.get('asset_url')},close)}>
    <h3 className="wf-wide">{asset.title} · {asset.version}</h3>
    <label className="wf-wide">Исходник<input name="asset_url" className="admin-input" maxLength={800} defaultValue={asset.asset_url} placeholder="https://…"/></label>
    <p className="admin-hint wf-wide">Оставьте поле пустым, чтобы убрать связь с файлом. Метки, статистика и оплаты сохранятся.</p>
  </Editor>;
  if (draft) return <Editor busy={api.busy} error={api.error} onCancel={close} action="Создать размещение"
    onSubmit={form=>{
      const body = Object.fromEntries(form);
      void api.save('placements',{...body,id:draft.id,revision:0,scope,work_id:scope==='own'?null:Number(body.work_id)},()=>{
        setWork(String(body.work_id||''));close();onSaved();
      });
    }}>
    <label>Чья реклама<select className="admin-input" value={scope} onChange={e=>{setScope(e.target.value==='own'?'own':'project');setWork('');}}>
      <option value="own">Моя реклама</option><option value="project">Реклама клиента</option></select></label>
    {scope==='project' && <label>Проект<select className="admin-input" name="work_id" required defaultValue={draft.work_id||''}>
      <option value="">{projects.length?'Выбрать проект':'Сначала создайте проект'}</option>
      {projects.map(p=><option value={p.id} key={p.id}>{p.client} · {p.title}</option>)}</select></label>}
    <label>Название креатива<input className="admin-input" name="title" required maxLength={150} defaultValue={draft.title}/></label>
    <label>Версия<input className="admin-input" name="version" required maxLength={60} defaultValue={draft.version} placeholder="Например, вертикальная 02"/></label>
    <label>Исходник · необязательно<input className="admin-input" name="asset_url" maxLength={800} defaultValue={draft.asset_url} placeholder="https://…"/></label>
    <label className="wf-wide">Посадочная страница<input className="admin-input" name="landing" required maxLength={800} defaultValue={draft.landing} placeholder={scope==='own'?'https://www.whalewzrd.com/…':'https://…'}/></label>
    {tagFields.map((key,i)=><label key={key}>{['Источник','Канал','Кампания','Объявление'][i]} · utm_{key}
      <input className="admin-input" required name={key} maxLength={100} defaultValue={draft[key]} placeholder={['meta','paid_social','launch','video_02'][i]}/></label>)}
    <p className="admin-hint wf-wide">Проверьте четыре метки. Они закрепляются за размещением. Для каждой новой версии укажите отдельную метку объявления.</p>
  </Editor>;
  if (active) return <Editor busy={api.busy} error={api.error} onCancel={close} action={row?'Обновить день':'Сохранить день'}
    onSubmit={form=>{
      const spend = String(form.get('spend')).trim().replace(',','.');
      void api.save('metrics',{id:active.id,revision:row?.revision??0,day,
        impressions:Number(form.get('impressions')),clicks:Number(form.get('clicks')),
        spend_cents:spend?Math.round(Number(spend)*100):null,currency:String(form.get('currency')).toUpperCase()},close);
    }}>
    <h3 className="wf-wide">{active.title} · {active.version}</h3>
    <label>День<input type="date" required className="admin-input" value={day} min={from} max={today}
      onChange={e=>{const value=e.target.value;leave(()=>setDay(value));}}/></label>
    <p className="admin-hint">{row?'За этот день уже есть цифры. Сохранение заменит их.':'Укажите итоги за один день. Можно оставить расход пустым.'}</p>
    <label key={'i'+day}>Показы<input className="admin-input" name="impressions" type="number" min="0" required defaultValue={row?.impressions}/></label>
    <label key={'c'+day}>Клики<input className="admin-input" name="clicks" type="number" min="0" required defaultValue={row?.clicks}/></label>
    <label key={'s'+day}>Расход<input className="admin-input" name="spend" inputMode="decimal" pattern="[0-9]+([,.][0-9]{1,2})?" defaultValue={row?.spend_cents==null?'':row.spend_cents/100}/></label>
    <label key={'u'+day}>Валюта<input className="admin-input" name="currency" required pattern="[A-Za-z]{3}" maxLength={3} defaultValue={row?.currency??'USD'}/></label>
  </Editor>;
  return <section className="wf-flow" aria-label="Размещения">
    <div className="wf-header">
      <div className="wf-row">{(['own','project'] as const).map(s=><button type="button" key={s} className={'admin-crm-chip '+(scope===s?'is-active is-primary':'')}
        aria-pressed={scope===s} onClick={()=>{setScope(s);setWork('');setCopyState('');}}>{s==='own'?'Моя реклама':'Клиенты'}</button>)}
        {scope==='project' && <select aria-label="Фильтр проектов" className="admin-input" value={work} onChange={e=>setWork(e.target.value)}>
          <option value="">Все проекты</option>{projects.map(p=><option value={p.id} key={p.id}>{p.client} · {p.title}</option>)}</select>}
      </div>
      <button className="admin-button admin-button--primary" onClick={()=>start()}><Plus/>Новое размещение</button>
    </div>
    <p className="admin-hint">{scope==='own'?'Совпадение по четырём меткам. Поступления показываются только после подтверждения связи с платежом.':'Показы, клики и расходы клиента вводятся вручную. Заявки вашего сайта здесь не учитываются.'}</p>
    {copyState && <p role="status">{copyState}</p>}
    {!list.length && <div className="admin-panel wf-panel">Размещений пока нет. Добавьте креатив здесь или из просмотра файла в медиатеке.</div>}
    {list.map(p=>{
      const sum = adTotals(metrics.filter(m=>m.placement_id===p.id));
      const stat = stats?.find(s=>sameTags(s,p));
      const url = placementLink(p);
      return <article className="admin-panel wf-panel" key={p.id}>
        <div className="wf-header"><div><div className="admin-meta">{p.work_id ? projects.find(w=>w.id===p.work_id)?.client+' · ':''}{p.source} / {p.medium} · {p.campaign} / {p.content}</div>
          <h3>{p.title} · {p.version}</h3></div>
          <div className="wf-row">{p.asset_url && <a className="admin-button" target="_blank" rel="noreferrer" href={p.asset_url}>Исходник <ArrowUpRight/></a>}
          <button className="admin-button" onClick={()=>{setAsset(p);window.scrollTo({top:0});}}>{p.asset_url?'Изменить ссылку':'Привязать файл'}</button>
          <button className="admin-button" onClick={()=>start(p)}>Новая версия</button>
          <button className="admin-button" onClick={()=>{setDay(today);setActive(p);window.scrollTo({top:0});}}>Внести показатели</button></div>
        </div>
        <div className="wf-metrics">
          <Metric label="Показы" value={sum?.impressions??'—'}/><Metric label="Клики" value={sum?.clicks??'—'}/>
          <Metric label="Расход" value={sum?.cents==null?'—':money(sum.cents,sum.currency)}/>
          {scope==='own' && <><Metric label="Заявки" value={stats?stat?.leads??0:'—'}/>
            <Metric label="Целевые" value={stat?.qualified??'—'}/>
            <Metric label="Подтверждено" value={stat?.receipts?.map(r=>money(r.cents,r.currency)).join(' · ')||'—'}/></>}
        </div>
        <div className="wf-row"><button className="admin-button" onClick={async()=>{
          try {await navigator.clipboard.writeText(url);setCopyState('Ссылка скопирована · '+p.title);}
          catch {setCopyState('Выделите ссылку и скопируйте её вручную.');}
        }}><Copy/>Копировать UTM</button>
        <input className="admin-input" aria-label="Ссылка с метками" readOnly value={url} onFocus={e=>e.target.select()}/></div>
        <p className="admin-hint">Заполнено дней · {sum?.days??0} из {days}. {sum && sum.cents===null?'Расход не суммируется при разных валютах или пропусках.':''}</p>
      </article>;
    })}
  </section>;
}
