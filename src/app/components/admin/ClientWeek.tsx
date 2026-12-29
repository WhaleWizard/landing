import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, CalendarCheck, CalendarClock, CalendarDays, Check, ChevronLeft, ChevronRight,
  CircleDollarSign, Clock3, ExternalLink, ListChecks, Phone, Plus, RefreshCw, UsersRound,
} from 'lucide-react';
import type { WorkspaceTarget } from '../../../../shared/admin-workspace';
import { AdminButton, AdminSelect } from './AdminUI';
import { notify } from './AdminFeedback';
import { useWorkspace } from './workspace/useWorkspace';
import { date, money } from './workspace/WorkspaceUI';
import { currentWeekStart, formatDayShort, formatWeekRange, mondayOf, parseIsoDate,
  shiftWeek, toIsoDate, weekDates, WEEKDAY_SHORT } from './plannerModel';
import { clientWeekEvents, type ClientWeekEvent } from './clientWeekModel';
import ClientWeekEditor, { clientLabel, type EditorStart } from './ClientWeekEditor';

const lanes = [
  { key: 'task', title: 'Задачи', icon: ListChecks },
  { key: 'call', title: 'Созвоны', icon: Phone },
  { key: 'due', title: 'Сроки оплат', icon: CircleDollarSign },
] as const;

type Props = {
  password: string;
  view: WorkspaceTarget;
  onViewChange: (view: WorkspaceTarget) => void;
  onNavigate: (target: WorkspaceTarget) => void;
};

function useWeekWriter(password: string, store: ReturnType<typeof useWorkspace>) {
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const pending = useRef(new Map<string, string>());
  const save = async (body: Record<string, unknown>, crm: boolean, message: string) => {
    if (lock.current || store.busy) return false;
    lock.current = true;
    setSaving(true);
    try {
      if (!crm) return Boolean(await store.mutate(body, message));
      // Reuse the same CRM action if the connection failed after the server committed.
      const key = JSON.stringify(body);
      const actionId = pending.current.get(key) ?? crypto.randomUUID();
      pending.current.set(key, actionId);
      const response = await fetch('/api/admin/lead-crm?timezone_offset=' + new Date().getTimezoneOffset(), {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Password': password },
        body: JSON.stringify({ ...body, action_id: actionId }),
      });
      const payload = await response.json();
      if (!response.ok || !payload.success) throw new Error(payload.error || 'Проверьте соединение');
      pending.current.delete(key);
      window.dispatchEvent(new CustomEvent('ww-workspace-changed'));
      notify.success(message);
      return true;
    } catch (e) {
      notify.error('Не удалось сохранить', e instanceof Error ? e.message : 'Проверьте соединение');
      return false;
    } finally {
      lock.current = false;
      setSaving(false);
    }
  };
  return { save, busy: saving || store.busy };
}

export default function ClientWeek({ password, view, onViewChange, onNavigate }: Props) {
  const store = useWorkspace(password);
  const { data, load } = store;
  const { save, busy } = useWeekWriter(password, store);
  const [editor, setEditor] = useState<EditorStart | null>(null);
  const [drawer, setDrawer] = useState<'late' | 'unscheduled' | null>(null);
  const [today, setToday] = useState(() => toIsoDate(new Date()));
  const start = view.clientWeek ?? currentWeekStart();
  const days = weekDates(start);
  const dates = days.map(toIsoDate);
  const current = dates.includes(today);
  const changeWeek = (clientWeek: string) => { setDrawer(null); onViewChange({ ...view, clientWeek }); };
  const events = useMemo(() => data ? clientWeekEvents(data) : [], [data]);
  const clientMap = useMemo(() => new Map(data?.clients.map(c => [c.id, c])), [data]);
  const workMap = useMemo(() => new Map(data?.work.map(w => [w.id, w.title])), [data]);
  const clientId = view.clientId && clientMap.has(view.clientId) ? view.clientId : undefined;
  const scoped = events.filter(e => !clientId || e.clientId === clientId);
  const week = scoped.filter(e => e.day && dates.includes(e.day) && (!e.done || view.showCompleted));
  const late = scoped.filter(e => !e.done && e.day && e.day < today);
  const undated = scoped.filter(e => !e.day && (!e.done || view.showCompleted));
  const extras = drawer === 'late' ? late : drawer === 'unscheduled' ? undated : [];
  const due = week.filter(e => e.kind === 'due');
  const totals = new Map<string, number>();
  for (const item of due) {
    if (item.invoice && item.amount != null) {
      const currency = item.invoice.currency;
      totals.set(currency, (totals.get(currency) ?? 0) + Math.round(item.amount * 100));
    }
  }

  const refresh = useCallback(() => {
    setToday(toIsoDate(new Date()));
    void load();
  }, [load]);
  useEffect(() => {
    const onVisible = () => { if (!document.hidden && !editor) refresh(); };
    const midnight = window.setInterval(() => {
      if (!document.hidden && toIsoDate(new Date()) !== today) refresh();
    }, 60_000);
    document.addEventListener('visibilitychange', onVisible);
    return () => { document.removeEventListener('visibilitychange', onVisible); window.clearInterval(midnight); };
  }, [today, editor, refresh]);

  function create(kind: 'task' | 'call', day = current ? today : start) {
    setEditor({ kind, day, clientId: clientId ?? (data?.clients.length === 1 ? data.clients[0].id : undefined) });
  }

  function open(item: ClientWeekEvent) {
    if (item.kind === 'due') {
      onNavigate({ section: 'finance', invoiceId: item.invoice!.id, clientId: item.clientId });
      return;
    }
    setEditor({ kind: item.kind, day: item.day ?? '', clientId: item.clientId, event: item });
  }

  async function toggle(item: ClientWeekEvent) {
    if (!item.task && !item.crm) return;
    const payload = item.crm ? {
      action: 'update_task', lead_id: item.crm.lead_id, task_id: item.crm.id,
      expected_revision: item.crm.revision, status: item.done ? 'open' : 'completed',
    } : { ...item.task, action: 'save_task', done: !item.done };
    await save(payload, Boolean(item.crm), item.done ? 'Возвращено в работу' : 'Отмечено выполненным');
  }

  function renderItem(item: ClientWeekEvent, outside = false) {
    const client = clientMap.get(item.clientId)!;
    const work = item.workId ? workMap.get(item.workId) : undefined;
    const overdue = !item.done && item.day && item.day < today;
    const title = item.kind === 'due' ? money(item.amount!, item.invoice!.currency) : item.title;
    const label = [clientLabel(client), work, item.time, item.title, item.kind === 'due' && title].filter(Boolean).join(' · ');
    return <div key={item.key} className="cw-item" data-lane={item.kind} data-done={item.done} data-overdue={!!overdue}>
      <button type="button" className="cw-detail" onClick={() => open(item)} title={label}
        aria-label={(item.kind === 'due' ? 'Открыть счёт' : 'Изменить') + ' · ' + label}>
        <span className="cw-client">{client.name}</span>
        {outside && item.day && <span className="cw-meta">{date(item.day)}</span>}
        {item.time && <span className="cw-time"><Clock3 aria-hidden />{item.time}</span>}
        <strong>{item.kind === 'due' ? title.replace(/\u00a0(?=[^0-9]+$)/, ' ') : title}</strong>
        {item.kind === 'due' && <span className="cw-meta">{item.title} <ExternalLink aria-hidden /></span>}
        {work && item.kind !== 'due' && work !== item.title && <span className="cw-meta">{work}</span>}
        {overdue && <span className="cw-late">Просрочено</span>}
      </button>
      {item.kind !== 'due' && <button type="button" className="cw-check" role="checkbox" aria-checked={item.done}
        aria-label={(item.done ? 'Вернуть в работу' : 'Выполнено') + ' · ' + label}
        disabled={busy} onClick={() => void toggle(item)}><span>{item.done && <Check aria-hidden />}</span></button>}
    </div>;
  }

  const retry = <AdminButton onClick={refresh} disabled={store.loading} compact><RefreshCw aria-hidden />Обновить</AdminButton>;
  if (!data) return <div className="client-week admin-panel" role="status">
    {store.error ? <div className="cw-tools">{store.error} {retry}</div> : 'Загружаем задачи, созвоны и счета…'}
  </div>;
  if (!Array.isArray(data.common?.crmTasks)) return <div role="alert" className="client-week admin-panel">
    Не удалось получить задачи CRM. {retry}
  </div>;
  if (!data.clients.length) return <div className="client-week admin-panel">
    <div className="cw-tools"><h2 className="admin-title">Неделя клиентов</h2>{retry}</div>
    <p className="admin-meta">Здесь появятся задачи, созвоны и сроки оплат. Для начала добавьте клиента.</p>
    <AdminButton tone="primary" onClick={() => onNavigate({ section: 'clients' })}><UsersRound aria-hidden />К клиентам</AdminButton>
  </div>;
  return <section className="client-week" aria-label="Клиентская неделя">
    <div className="cw-tools">
      <h2 className="admin-title">Неделя клиентов</h2>
      <div className="cw-dates">
        <button type="button" aria-label="Предыдущая неделя" onClick={() => changeWeek(shiftWeek(start, -1))}><ChevronLeft aria-hidden /></button>
        <strong aria-live="polite">{formatWeekRange(start)}</strong>
        <button type="button" aria-label="Следующая неделя" onClick={() => changeWeek(shiftWeek(start, 1))}><ChevronRight aria-hidden /></button>
      </div>
      {!current && <AdminButton tone="quiet" compact onClick={() => changeWeek(currentWeekStart())}>Сегодня</AdminButton>}
      <div className="cw-add">
        <button type="button" className="admin-icon-button" onClick={refresh} disabled={store.loading}
          aria-label="Обновить неделю" title="Обновить неделю"><RefreshCw aria-hidden /></button>
        <AdminButton onClick={() => create('call')} disabled={busy}><Phone aria-hidden />Созвон</AdminButton>
        <AdminButton tone="primary" onClick={() => create('task')} disabled={busy}><Plus aria-hidden />Задача</AdminButton>
      </div>
    </div>
    {store.error && <div role="alert" className="admin-notice admin-notice--warning">
      {store.error} Показаны последние загруженные данные. {retry}
    </div>}
    <div className="cw-filter">
      <AdminSelect compact ariaLabel="Клиенты недели" value={String(clientId || 'all')}
        options={[{ value: 'all', label: 'Все клиенты' }, ...data.clients.map(c => ({ value: String(c.id), label: clientLabel(c) }))]}
        onValueChange={v => { setDrawer(null); onViewChange({ ...view, clientId: Number(v) || undefined }); }} />
      <button type="button" className="cw-filter-btn" aria-pressed={!!view.showCompleted}
        onClick={() => onViewChange({ ...view, showCompleted: !view.showCompleted })}>
        <CalendarCheck aria-hidden />{view.showCompleted ? 'Скрыть выполненные' : 'Показать выполненные'}
      </button>
      {late.length > 0 && <button type="button" className="cw-filter-btn cw-alert" aria-expanded={drawer === 'late'}
        onClick={() => setDrawer(drawer === 'late' ? null : 'late')}><AlertCircle aria-hidden />Просрочено <b>{late.length}</b></button>}
      {undated.length > 0 && <button type="button" className="cw-filter-btn" aria-expanded={drawer === 'unscheduled'}
        onClick={() => setDrawer(drawer === 'unscheduled' ? null : 'unscheduled')}><CalendarClock aria-hidden />Без даты <b>{undated.length}</b></button>}
    </div>
    {extras.length > 0 && <div className="cw-extras">
      <h3>{drawer === 'late' ? 'Все просроченные' : 'Без даты'}</h3>
      <div>{extras.map(item => renderItem(item, true))}</div>
    </div>}
    <div className="cw-scroll" role="region" aria-label="Расписание с понедельника по воскресенье" tabIndex={0}>
      <table className="cw-grid">
        <thead><tr>
          <th scope="col"><CalendarDays aria-hidden /> Дни недели</th>
          {days.map((day, i) => <th key={dates[i]} scope="col" aria-current={dates[i] === today ? 'date' : undefined}>
            <span>{WEEKDAY_SHORT[i]}</span> {formatDayShort(day)}
          </th>)}
        </tr></thead>
        <tbody>
          {lanes.map(({ key, title, icon: Icon }) => {
            const list = week.filter(e => e.kind === key);
            return <tr key={key} data-lane={key}>
              <th scope="row"><div className="cw-row-heading"><Icon aria-hidden />{title}</div><b>{list.length}</b></th>
              {dates.map((day, i) => {
                const items = list.filter(e => e.day === day);
                return <td key={day + '/' + clientId} data-today={day === today}>
                  {items.slice(0, 2).map(item => renderItem(item))}
                  {items.length > 2 && <details className="cw-more">
                    <summary><span>Ещё {items.length - 2}</span><span>Свернуть</span></summary>
                    {items.slice(2).map(item => renderItem(item))}
                  </details>}
                  {key !== 'due' && !items.length && <button type="button" disabled={busy} className="cw-slot"
                    aria-label={(key === 'task' ? 'Добавить задачу' : 'Назначить созвон') + ', ' + formatDayShort(days[i])}
                    onClick={() => create(key, day)}><Plus aria-hidden /></button>}
                </td>;
              })}
            </tr>;
          })}
        </tbody>
      </table>
    </div>
    <div className="cw-summary">
      <span>{totals.size ? 'Осталось получить за неделю' : 'На эту неделю нет неоплаченных счетов со сроком'}</span>
      {[...totals].map(([currency, cents]) => <strong key={currency}>{money(cents / 100, currency)}</strong>)}
      <AdminButton compact tone="quiet" onClick={() => onNavigate({ section: 'finance', clientId })}>Счета и оплаты <ExternalLink aria-hidden /></AdminButton>
    </div>
    {editor && <ClientWeekEditor initial={editor} data={data} busy={busy} onClose={() => setEditor(null)}
      onNavigate={onNavigate} onSave={async (payload, crm, message, day, selectedId) => {
        if (!await save(payload, crm, message)) return false;
        setEditor(null);
        onViewChange({ ...view, clientId: clientId ? selectedId : undefined,
          clientWeek: day ? toIsoDate(mondayOf(parseIsoDate(day))) : start });
        setDrawer(day ? null : 'unscheduled');
        return true;
      }} />}
  </section>;
}
