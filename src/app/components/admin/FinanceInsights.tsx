import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, CalendarClock, Calculator, ChevronRight, ClipboardCheck, Repeat2 } from 'lucide-react';
import { invoiceIsOverdue, invoiceOutstanding, moneyGroups, type WorkInvoice } from '../../../../shared/admin-workspace';
import { AdminDecimalInput, AdminSelect } from './AdminUI';
import { AdminBlank } from './AdminFeedback';
import {
  closingReview, expectedPayments, hourlyScenario, recurringInvoiceHistory, regularContracts, shiftMonth, timeByProject,
  type Contract, type FinanceClient, type FinanceExpense, type FinanceTime, type FinanceWork, type TimeRow,
} from './financeInsightsModel';
import '../../../styles/admin-finance-insights.css';

type Data = {
  today: string;
  historyFrom: string;
  clients: FinanceClient[];
  work: FinanceWork[];
  invoices: WorkInvoice[];
};
type Amount = { amount: number; currency: string };

const monthLabel = (period: string) => new Date(period + '-01T12:00:00Z')
  .toLocaleDateString('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const amountLabel = (amount: number, currency: string) =>
  amount.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ' + currency;
const amountsLabel = (sums: Amount[]) =>
  sums.map(s => amountLabel(s.amount, s.currency)).join(' · ') || '—';
const dateLabel = (day: string) => day.split('-').reverse().join('.');
const contractKey = (row: Contract) => row.client.id + '/' + (row.project?.id || 0);

function monthOptions({ today, historyFrom }: Data, future = false) {
  const months = Array.from({ length: future ? 2 : 12 }, (_, i) => shiftMonth(today, future ? i : -i));
  return months.filter(m => !historyFrom || m >= historyFrom.slice(0, 7))
    .map(value => ({ value, label: monthLabel(value) }));
}

function ContractRow({ row, hint }: { row: Contract; hint: string }) {
  return <div className="fin-pulse__row">
    <div><strong>{row.client.name}</strong><small>{row.project?.title || 'Общий договор'}</small></div>
    <span className="fin-pulse__reason">{hint}</span>
    <b>{row.amount > 0 ? amountLabel(row.amount, row.currency) : 'Ставка не указана'}</b>
  </div>;
}

type Change = {
  id:number; name:string; title:string|null; changed_at:string;
  old_status:string; new_status:string; old_amount:number|null; old_currency:string;
  new_amount:number|null; new_currency:string;
};
const statusText: Record<string,string> = {
  active:'В работе', proposed:'Предложение', paused:'Пауза', finished:'Завершён', completed:'Завершён', cancelled:'Отменён',
};
function terms(status:string,amount:number|null,currency:string) {
  const rate = amount==null?'Без абонентки':amount>0?amountLabel(amount,currency):'Без ставки';
  return (statusText[status]??status)+' · '+rate;
}
function ContractChanges({password}:{password:string}) {
  const [open,setOpen] = useState(false);
  return <details onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Изменения ставок и паузы</summary>
    <p className="admin-hint">История с момента включения журнала. Время показывает, когда запись изменили в CRM.</p>
    {open && <ChangesPage password={password}/>}
  </details>;
}
function ChangesPage({password}:{password:string}) {
  const [cursors,setCursors] = useState([0]);
  const [changes,setChanges] = useState<Change[]>([]);
  const [more,setMore] = useState(false);
  const [status,setStatus] = useState('Загружаю…');
  useEffect(()=>{
    const controller=new AbortController();
    setStatus('Загружаю…');
    setMore(false);
    void (async()=>{
      try {
        const response=await fetch('/api/admin/workflow?view=contracts&before='+cursors[cursors.length-1],{
          signal:controller.signal,headers:{'X-Admin-Password':password},cache:'no-store',
        });
        const result=await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok || !Array.isArray(result.entries)) { setStatus(result.error||'Журнал недоступен.'); return; }
        setChanges(result.entries);
        setMore(result.more);
        setStatus(result.entries.length?'':'Изменений пока нет.');
      } catch { if (!controller.signal.aborted) setStatus('Не удалось открыть журнал. Закройте его и повторите попытку.'); }
    })();
    return ()=>controller.abort();
  },[cursors,password]);
  return <div className="fin-pulse__list">
    {status?<p role="status">{status}</p>:changes.map(c=><div key={c.id} className="fin-pulse__row">
      <div><strong>{c.name} · {c.title||'Клиент'}</strong>
        <small>{new Date(c.changed_at.replace(' ','T')+'Z').toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'})}</small></div>
      <span className="fin-pulse__reason">Было · {terms(c.old_status,c.old_amount,c.old_currency)}</span>
      <b>Стало · {terms(c.new_status,c.new_amount,c.new_currency)}</b>
    </div>)}
    {cursors.length>1 && <button type="button" className="admin-button" onClick={()=>setCursors(cursors.slice(0,-1))}>Новее</button>}
    {more && changes.length>0 && <button type="button" className="admin-button" onClick={()=>setCursors([...cursors,changes[changes.length-1].id])}>Раньше</button>}
  </div>;
}
type View = 'bills' | 'contracts' | 'review';
export function FinanceInsights({ data, openBill, password }: { data: Data; openBill: (bill: WorkInvoice) => void; password: string }) {
  const { today, clients, work, invoices } = data;
  const [view, setView] = useState<View | null>(null);
  const [forecastMonth, setForecastMonth] = useState(today.slice(0, 7));
  const [reviewMonth, setReviewMonth] = useState(today.slice(0, 7));
  const names = useMemo(() => new Map(clients.map(c => [c.id, c.name])), [clients]);
  const projects = useMemo(() => new Map(work.map(w => [w.id, w.title])), [work]);
  const contracts = useMemo(() => regularContracts(clients, work), [clients, work]);
  const history = useMemo(() => recurringInvoiceHistory(invoices), [invoices]);
  const active = contracts.filter(r => !r.paused && r.amount > 0 && (!r.client.started_at || r.client.started_at <= today));
  const forecast = useMemo(() => expectedPayments(invoices, contracts, forecastMonth, today),
    [invoices, contracts, forecastMonth, today]);
  const review = useMemo(() => closingReview(invoices, reviewMonth, today), [invoices, reviewMonth, today]);
  const checks = review.rows.length + review.undated.length;
  const overviews = [
    { id: 'bills', Icon: CalendarClock, title: 'Платежи по сроку', value: amountsLabel(forecast.dueAmount),
      caption: monthLabel(forecastMonth) + ' · счета и продления' },
    { id: 'contracts', Icon: Repeat2, title: 'Регулярные договоры', value: amountsLabel(moneyGroups(active)),
      caption: active.length + ' со ставкой · ' + contracts.filter(r => r.paused).length + ' на паузе' },
    { id: 'review', Icon: ClipboardCheck, title: 'Сверка месяца', value: checks ? 'Проверить · ' + checks : invoices.length ? 'Без замечаний' : 'Нет счетов',
      caption: monthLabel(reviewMonth) + ' и оплаты без даты' },
  ] as const;
  const billRow = (bill: WorkInvoice, hint: string, amount: number) =>
    <button key={bill.id} type="button" className="fin-pulse__row" onClick={() => openBill(bill)}>
      <span><strong>{names.get(bill.client_id || 0) || bill.payer || 'Без клиента'}</strong>
        <small>{['Счёт ' + (bill.number || '№' + bill.id), projects.get(bill.work_id || 0)].filter(Boolean).join(' · ')}</small>
      </span>
      <span className="fin-pulse__reason">{hint}</span>
      <b>{amountLabel(amount, bill.currency)} <ArrowUpRight aria-hidden /></b>
    </button>;
  return <section className="admin-panel fin-pulse" aria-label="Платежи и договоры">
    <div className="fin-pulse__tiles">
      {overviews.map(({ id, Icon, title, value, caption }) =>
        <button type="button" key={id} aria-expanded={view === id} className="fin-pulse__tile"
          onClick={() => setView(view === id ? null : id)}>
          <span><Icon aria-hidden />{title}<ChevronRight aria-hidden /></span><strong>{value}</strong><small>{caption}</small>
        </button>)}
    </div>
    {view === 'bills' && <div className="fin-pulse__panel">
      <div className="fin-pulse__bar"><h3>Остатки по выставленным счетам</h3>
        <AdminSelect compact ariaLabel="Месяц прогноза" options={monthOptions(data, true)} value={forecastMonth} onValueChange={setForecastMonth} />
      </div>
      <div className="fin-pulse__list">{forecast.due.map(bill => billRow(bill,
        dateLabel(bill.due_at!) + (invoiceIsOverdue(bill, today) ? ' · просрочен' : ''), invoiceOutstanding(bill)))}</div>
      {!forecast.due.length && <p className="admin-hint">На этот месяц нет счетов с неоплаченным остатком и указанным сроком.</p>}
      <div className="fin-pulse__bar"><h3>Возможные продления</h3><strong>{amountsLabel(forecast.possibleAmount)}</strong></div>
      <p className="admin-hint">Это оценка по текущей ставке за выбранный месяц. Она не входит в остатки и поступления. Даже черновик счёта за этот период исключает повторный расчёт.</p>
      <div className="fin-pulse__list">{forecast.possible.map(row =>
        <ContractRow key={contractKey(row)} row={row} hint={row.billingDay ? 'Выставление · ' + row.billingDay + '-го' : 'День не указан'} />)}</div>
      {!forecast.possible.length && <p className="admin-hint">Нет действующих договоров со ставкой без счёта на этот месяц.</p>}
    </div>}
    {view === 'contracts' && <div className="fin-pulse__panel">
      <h3>Условия на {dateLabel(today)}</h3>
      <p className="admin-hint">В сумму входят действующие месячные ставки. Общий договор учитывается только у клиента без ежемесячных проектов.</p>
      <div className="fin-pulse__list">{contracts.map(row => <ContractRow key={contractKey(row)} row={row}
        hint={row.paused ? 'На паузе' : row.client.started_at && row.client.started_at > today
          ? 'С ' + dateLabel(row.client.started_at) : 'В работе'} />)}</div>
      {!contracts.length && <p className="admin-hint">Ежемесячных договоров пока нет.</p>}
      <ContractChanges password={password}/>
      <details>
        <summary>История счетов за обслуживание</summary>
        <p className="admin-hint">Разница указана к счёту за предыдущий месяц по тому же договору. Изменение суммы счёта само по себе не означает смену ставки.</p>
        {history.length ? <div className="fin-pulse__list">
          {history.map(({ bill, difference }) => billRow(bill,
            (bill.period ? monthLabel(bill.period) : 'Без периода') +
            (difference ? ' · ' + (difference > 0 ? '+' : '') + amountLabel(difference, bill.currency) : ''), bill.amount))}
        </div> : <p className="admin-hint">Счетов за обслуживание пока нет.</p>}
      </details>
    </div>}
    {view === 'review' && <div className="fin-pulse__panel">
      <div className="fin-pulse__bar"><h3>Перед закрытием месяца</h3>
        <AdminSelect compact ariaLabel="Месяц сверки" options={monthOptions(data)} value={reviewMonth} onValueChange={setReviewMonth} />
      </div>
      <p className="admin-hint">Просрочки по сроку оплаты, черновики и расхождения по периоду счёта. Нажмите на строку для проверки. Сверка ничего не меняет.</p>
      <div className="fin-pulse__list">{review.rows.map(({ bill, issues }) =>
        billRow(bill, issues.join(' · '), invoiceOutstanding(bill) || bill.amount))}</div>
      {!review.rows.length && <p className="admin-hint">В загруженных счетах за месяц таких расхождений нет.</p>}
      {review.undated.length > 0 && <>
        <h3>Поступления без даты</h3>
        <p className="admin-hint">За всю загруженную историю. Эти деньги уменьшают долг, но не попадают в итоги месяца.</p>
        <div className="fin-pulse__list">{review.undated.map(({ bill, amount }) => billRow(bill, 'Нет даты платежа', amount))}</div>
      </>}
    </div>}
  </section>;
}

function RatePreview({ row, expenses, close }: { row: TimeRow; expenses: FinanceExpense[]; close: () => void }) {
  const [price, setPrice] = useState<number | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panel.current?.querySelector('input')?.focus({ preventScroll: true });
    panel.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  const { amount, currency } = row.amounts[0];
  const eligible = expenses.filter(e => e.currency === currency);
  const costs = eligible.filter(e => selected.includes(e.id));
  const total = costs.length ? costs.reduce((sum, e) => sum + Math.round(e.amount * 100), 0) / 100 : null;
  const result = hourlyScenario(row.hours, amount, price, total);
  if (!result) return null;
  return <div ref={panel} className="fin-pulse__panel fin-rate">
    <div className="fin-pulse__bar">
      <h3><Calculator aria-hidden />{row.name}{row.project && ' · ' + row.project.title}</h3>
      <button type="button" className="admin-button admin-button--compact" onClick={close}>Закрыть расчёт</button>
    </div>
    <p className="admin-hint">Для сравнения взяты {row.hours.toLocaleString('ru-RU')} ч и {amountLabel(amount, currency)}. Расчёт временный, договор и журнал не меняются.</p>
    <div className="fin-rate__grid">
      <label className="admin-field"><span className="admin-label">Новая цена, {currency}</span>
        <AdminDecimalInput className="admin-input" placeholder="Введите сумму" value={price} onValueChange={setPrice} />
      </label>
      <div><small>{total === null ? 'За час до расходов' : 'За час после расходов'}</small>
        <strong>{amountLabel(result.afterCost ?? result.actual, currency)}</strong></div>
      <div><small>При новой цене за час</small>
        <strong>{result.proposed === null ? '—' : amountLabel(result.proposed, currency)}</strong></div>
      <div><small>Разница за период</small>
        <strong>{result.delta === null ? '—' : (result.delta > 0 ? '+' : '') + amountLabel(result.delta, currency)}</strong></div>
    </div>
    {eligible.length > 0 ? <details>
      <summary>Прямые расходы · {total === null ? 'не выбраны' : amountLabel(total, currency)}</summary>
      <p className="admin-hint">Выберите из журнала только расходы этого проекта за месяц. Сравнение вычитает их из обеих цен. Налоги и общие затраты остаются за рамками расчёта.</p>
      <div className="fin-pulse__list">{eligible.map(e => <label className="fin-rate__cost" key={e.id}>
        <input type="checkbox" checked={selected.includes(e.id)} onChange={event => setSelected(event.target.checked
          ? [...selected, e.id] : selected.filter(id => id !== e.id))} />
        <span>{dateLabel(e.day)} · {e.category || 'Расход №' + e.id}{e.note && <small>{e.note}</small>}</span><strong>{amountLabel(e.amount, currency)}</strong>
      </label>)}</div>
    </details> : <p className="admin-hint">В журнале за этот месяц нет расходов в {currency}. Расходы и налоги не учтены.</p>}
  </div>;
}

export function TimeInsights({ data, entries, expenses, target, currency }: {
  data: Data; entries: FinanceTime[]; expenses: FinanceExpense[]; target: number; currency: string;
}) {
  const { today, clients, work, invoices } = data;
  const [month, setMonth] = useState(today.slice(0, 7));
  const [key, select] = useState('');
  const trigger = useRef<HTMLButtonElement | null>(null);
  const rows = useMemo(() => timeByProject(entries, clients, work, invoices, month, today),
    [entries, clients, work, invoices, month, today]);
  const selected = rows.find(r => r.key === key);
  return <div className="fin-pulse fin-time">
    <div className="fin-pulse__bar">
      <AdminSelect compact ariaLabel="Месяц учёта времени" value={month} options={monthOptions(data)}
        onValueChange={value => { select(''); setMonth(value); }} />
      <strong>{rows.reduce((sum, row) => sum + row.hours, 0).toLocaleString('ru-RU')} ч за месяц</strong>
    </div>
    {!rows.length ? <AdminBlank inline title="За этот месяц часов не записано" text="Добавьте запись или выберите другой месяц." /> :
      <div className="adm-table-scroll" role="region" aria-label="Ставка в час по клиентам" tabIndex={0}>
        <table className="adm-data-table">
          <thead><tr><th>Клиент и проект</th><th className="is-numeric">Часов</th><th>Основа расчёта</th>
            <th className="is-numeric">Ставка в час</th><th>Сравнение</th></tr></thead>
          <tbody>{rows.map(row => {
            const base = row.amounts.length === 1 && row.amounts[0].amount > 0 ? row.amounts[0] : null;
            const low = base && currency === base.currency && target > 0 && base.amount / row.hours < target;
            return <tr key={row.key}>
              <td>{row.name}<small>{row.project?.title || (row.clientId ? 'Общее по клиенту' : 'Без проекта')}</small></td>
              <td className="is-numeric">{row.hours.toLocaleString('ru-RU')}</td>
              <td>{amountsLabel(row.amounts)}<small>{row.source === 'invoice' ? 'По счетам' : row.source === 'current' ? 'Текущий договор' : 'Нет суммы за период'}</small></td>
              <td className={low ? 'is-bad is-numeric' : 'is-numeric'}>{base ? amountLabel(base.amount / row.hours, base.currency) : '—'}</td>
              <td>{base ? <button className="admin-button admin-button--compact" type="button"
                aria-expanded={key === row.key} onClick={event => {
                  trigger.current = event.currentTarget;
                  select(key === row.key ? '' : row.key);
                }}>
                {key === row.key ? 'Свернуть' : 'Сравнить цену'}</button> : row.amounts.length > 1 ? 'Разные валюты' : '—'}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
    {selected && selected.amounts.length === 1 && <RatePreview key={key + '/' + selected.amounts[0].currency} row={selected}
      expenses={expenses.filter(e => e.day.slice(0, 7) === month && e.day <= today)}
      close={() => { select(''); trigger.current?.focus(); }} />}
  </div>;
}
