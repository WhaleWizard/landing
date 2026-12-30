import { useEffect, useState } from 'react';
import { ChevronDown, Radio } from 'lucide-react';
import type { CreativeData } from '../../../../../shared/admin-workflow';
import { AdminButton } from '../AdminUI';
import { date, money } from './WorkspaceUI';
import { projectCampaigns } from './projectInsights';

type Props = { password: string; workId: number };

export function ProjectCampaigns(props: Props) {
  const [expanded, setExpanded] = useState(false);
  const [days, setDays] = useState(30);
  const [retry, setRetry] = useState(0);
  return <details className="pi-details" onToggle={e=>setExpanded(e.currentTarget.open)}>
    <summary><Radio aria-hidden/>Рекламные кампании проекта<ChevronDown aria-hidden/></summary>
    {expanded && <div>
      <div className="pi-bar">
        {[7,14,30,90].map(count => <AdminButton type="button" compact key={count} aria-pressed={days === count}
          tone={days === count ? 'primary':'quiet'} onClick={()=>setDays(count)}>{count} дней</AdminButton>)}
        <AdminButton type="button" compact onClick={()=>setRetry(n=>n+1)}>Обновить</AdminButton>
      </div>
      <CampaignRows key={days+'-'+retry} {...props} days={days}/>
    </div>}
  </details>;
}

function CampaignRows({password, workId, days}: Props & {days: number}) {
  const [rows,setRows] = useState<ReturnType<typeof projectCampaigns>>();
  const [through,setThrough] = useState('');
  const [error,setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const query = new URLSearchParams({view:'placements',days:String(days),timezone_offset:String(new Date().getTimezoneOffset())});
        const response = await fetch('/api/admin/workflow?'+query, {
          headers:{'X-Admin-Password':password}, credentials:'same-origin', cache:'no-store', signal:controller.signal,
        });
        const data: CreativeData & {success:boolean; migration?:string; error?:string} = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok || !data.success || !Array.isArray(data.entries) || !Array.isArray(data.metrics)) {
          setError(data.migration ? 'Для данных кампаний нужна миграция '+data.migration : data.error || 'Не удалось загрузить кампании. Попробуйте обновить.');
          return;
        }
        setRows(projectCampaigns(data, workId));
        setThrough(data.today);
      } catch {
        if (!controller.signal.aborted) setError('Не удалось получить данные кампаний. Попробуйте обновить.');
      }
    }
    void load();
    return () => controller.abort();
  }, [days,password,workId]);
  if (error) return <p role="status" className="admin-hint">{error}</p>;
  if (!rows) return <p className="admin-hint" role="status">Загружаю кампании…</p>;
  if (!rows.length) return <p className="admin-hint">Для этого проекта пока нет размещений. При добавлении креатива выберите этот проект.</p>;
  return <>
    <p className="admin-hint">По {date(through)} включительно. Учтены только дни с данными. Эти расходы могут уже входить в месячный отчёт.</p>
    {rows.map(({placement:p,totals})=><div className="pi-group" key={p.id}>
      <div className="pi-bar">
        <strong>{p.title} · {p.version}{p.archived ? ' · Архив' : ''}</strong>
        <span className="admin-meta">{p.source} · {p.campaign}</span>
      </div>
      {!totals.length && <p className="admin-hint">Нет данных за этот период.</p>}
      {totals.map(g=><dl className="pi-figures" key={g.currency}>
        <div><dt>Дней с данными</dt><dd>{g.days}</dd></div>
        <div><dt>Показы</dt><dd>{g.impressions.toLocaleString('ru-RU')}</dd></div>
        <div><dt>Клики</dt><dd>{g.clicks.toLocaleString('ru-RU')}</dd></div>
        <div><dt>CTR</dt><dd>{g.impressions ? (g.clicks / g.impressions).toLocaleString('ru-RU',{style:'percent',maximumFractionDigits:2}) : '—'}</dd></div>
        <div><dt>Расход · {g.currency}</dt><dd>{g.cents == null ? 'Не все дни' : money(g.cents/100,g.currency)}</dd></div>
      </dl>)}
    </div>)}
  </>;
}
