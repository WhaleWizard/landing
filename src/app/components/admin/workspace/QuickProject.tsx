import { confirmWorkspaceLeave, useWorkspaceGuard } from './useWorkspaceGuard';
import { useState } from 'react';
import { Check, Wallet } from 'lucide-react';
import { invoiceReceived, type WorkClient, type ClientWork } from '../../../../../shared/admin-workspace';
import { useWorkspace, type WorkspaceStore } from './useWorkspace';
import { money, SERVICES, WORK_STATUS } from './WorkspaceUI';
import '../../../../styles/admin-client-details.css';

function price(raw: string) {
  const value = raw.replace(/[\s\u00a0]/g, '').replace(',', '.');
  return /^\d+(\.\d{1,2})?$/.test(value) && Number(value) <= 1e9 ? Number(value) : NaN;
}

export function LeadProject({ password, clientId }: { password: string; clientId: number }) {
  const store = useWorkspace(password);
  const client = store.data?.clients.find(c => c.id === clientId);
  return client ? <QuickProject store={store} client={client} /> : (
    <div className="admin-hint" role="status">
      {store.loading ? 'Загружаю проекты…' : store.error || 'Обновите заявку, чтобы проверить связь с клиентом.'}
      {!store.loading && <button type="button" className="admin-button" onClick={() => void store.load()}>Повторить</button>}
    </div>
  );
}

interface Props {
  store: WorkspaceStore;
  client: WorkClient;
  project?: ClientWork;
  onDirty?: (dirty: boolean) => void;
  onSaved?: () => void;
}

export default function QuickProject(props: Props) {
  const { client, project, store } = props;
  const work = (store.data?.work || []).filter(w => w.client_id === client.id && w.status !== 'cancelled');
  const active = work.filter(w => w.status !== 'completed');
  const [dirty, setDirty] = useState(false);
  useWorkspaceGuard(dirty);
  const reportDirty = (value: boolean) => { setDirty(value); props.onDirty?.(value); };
  const [selected, setSelected] = useState<number>();
  const current = project || active.find(w => w.id === selected) || (active.length === 1 ? active[0] : undefined);
  if (project?.status === 'cancelled' || !store.data) return null;
  if (!current && client.status !== 'active' && !active.length) return <p className="admin-hint">Для нового проекта верните клиента в активные в карточке.</p>;
  return <section className="admin-panel quick-project" aria-label="Проект и оплата">
    {!project && active.length > 1 && <label className="admin-field">
      <span className="admin-label">Выберите проект или услугу для оплаты</span>
      <select className="admin-input" value={current?.id || ''} onChange={e => { const next = Number(e.target.value); void confirmWorkspaceLeave(dirty).then(allowed => { if (allowed) {setSelected(next); reportDirty(false);} }); }}>
        <option value="">Выберите из списка</option>
        {active.map(w => <option key={w.id} value={w.id}>{w.title} · {money(w.amount,w.currency)} · №{w.id}</option>)}
      </select>
    </label>}
    {(current || !active.length) && <ProjectPayment key={current?.id || 'new'} {...props} project={current} onDirty={reportDirty} />}
  </section>;
}

function ProjectPayment({ store, client, project, onDirty, onSaved }: Props) {
  const data = store.data!;
  const today = data.today;
  const initial = client.lead_service || client.needs || '';
  const [title, setTitle] = useState(initial.slice(0,200));
  const [billing, setBilling] = useState(client.relationship_type === 'one_off' ? 'one_off' : 'monthly');
  const [fee, setFee] = useState(!project && client.relationship_type !== 'one_off' && client.retainer_currency === 'USD' && client.retainer_amount ? String(client.retainer_amount) : '');
  const [paid, setPaid] = useState('');
  const [day, setDay] = useState(today);
  const [period, setPeriod] = useState(today.slice(0,7));
  const [issue, setIssue] = useState(false);
  const monthly = (project?.billing || billing) === 'monthly';
  const open = project && ['active','completed'].includes(project.status);
  const common = monthly && data.invoices.some(i => i.client_id === client.id && !i.work_id &&
    i.kind === 'retainer' && i.period === period && i.status !== 'cancelled');
  const relevant = data.invoices.filter(i => project && i.client_id === client.id && i.work_id === project.id &&
    i.status !== 'cancelled' && (!monthly || i.period === period));
  const pending = relevant.filter(i => i.status !== 'paid');
  const invoice = pending[0] || relevant[0];
  const currency = project?.currency || 'USD';
  const total = invoice?.amount ?? (project?.amount || (fee.trim() ? price(fee) : 0));
  const recorded = invoice ? invoiceReceived(invoice) : 0;
  const amount = paid.trim() ? price(paid) : 0;
  const remaining = Math.round((total - recorded - amount) * 100) / 100;
  const intent = paid.trim() ? 'pay' : issue ? 'issue' : 'start';
  const blocked = common && !invoice ? 'На этот месяц уже есть общий счёт. Он доступен в сводке клиента.'
    : pending.length > 1 ? 'Несколько счетов. Выберите нужный через «Принять оплату».'
    : invoice && invoice.currency !== currency ? 'Валюта счёта отличается от валюты работы. Откройте сам счёт.'
    : invoice?.status === 'paid' ? 'Счёт оплачен полностью.'
    : '';
  const invalid = !Number.isFinite(total) || !Number.isFinite(amount) || amount < 0 || remaining < 0 ||
    (intent === 'pay' && (!day || day > today || amount <= 0)) || (monthly && !period) ||
    (!project && !title.trim()) || (intent !== 'start' && total <= 0) || (open && intent === 'start');
  const submit = async () => {
    if (store.busy || invalid || (blocked && intent !== 'start')) return;
    const result = await store.mutate({
      action: 'quick_project', intent, client_id: client.id, work_id: project?.id, revision: project?.revision,
      title: project?.title || title.trim(), service: project?.service || SERVICES.find(s => s.label.toLowerCase() === title.trim().toLowerCase())?.value || 'other',
      amount: intent === 'start' && project ? project.amount || (!invoice ? total : 0) : total, currency, billing: project?.billing || billing,
      period: monthly ? period : (invoice?.period || ''), invoice_id: intent === 'pay' ? invoice?.id : undefined,
      received: amount, paid_on: day, received_cents: Math.round(recorded * 100),
    }, intent === 'pay' ? 'Поступление записано в финансах' : intent === 'issue' ? 'Счёт выставлен' : 'Проект в работе');
    if (result) { setPaid(''); setIssue(false); onDirty?.(false); onSaved?.(); }
  };
  return <div className="qp-body" data-compact={!!(project && blocked && open)} onChange={(event) => { if (!(event.target instanceof Element) || !event.target.hasAttribute('data-payment-context')) onDirty?.(true); }}>
    <div className="qp-head">
      <strong><Wallet aria-hidden />{project ? project.title : 'Начать работу'}</strong>
      <span className="admin-meta">{project ? WORK_STATUS[project.status] : 'Новый проект'} · {client.name}</span>
    </div>
    <fieldset className="qp-grid" disabled={store.busy}>
      {!project && <>
        <label className="admin-field qp-name"><span className="admin-label">Услуга или проект</span>
          <input className="admin-input" value={title} maxLength={200} placeholder="Например, ведение Google Ads" onChange={e => setTitle(e.target.value)} />
        </label>
        <label className="admin-field"><span className="admin-label">Условия</span>
          <select className="admin-input" value={billing} data-payment-context onChange={e => { const next=e.target.value; void confirmWorkspaceLeave(Boolean(fee.trim() || paid.trim() || issue)).then(ok => { if (ok) { setBilling(next); setFee(''); setPaid(''); setIssue(false); onDirty?.(true); } }); }}>
            <option value="monthly">Ежемесячно</option><option value="one_off">Разово</option>
          </select>
        </label>
      </>}
      {!project?.amount && !invoice &&
        <label className="admin-field"><span className="admin-label">{monthly ? 'Чек в месяц' : 'Стоимость'}, {currency}</span>
          <input className="admin-input" inputMode="decimal" value={fee} placeholder="По договору" onChange={e => setFee(e.target.value)} />
        </label>
      }
      {monthly && <label className="admin-field"><span className="admin-label">За какой месяц</span>
        <input className="admin-input" type="month" value={period} data-payment-context onChange={e => { const next=e.target.value; void confirmWorkspaceLeave(Boolean(paid.trim() || issue)).then(ok => { if (ok) { setPeriod(next); setPaid(''); setIssue(false); onDirty?.(!project || !!fee.trim()); } }); }} />
      </label>}
      {!blocked && (!project || open) && <>
        <label className="admin-field"><span className="admin-label">{recorded ? 'Доплата' : 'Внесено сейчас'}, {currency}</span>
          <input className="admin-input" inputMode="decimal" value={paid} placeholder="Фактически получено" onChange={e => setPaid(e.target.value)} />
        </label>
        <label className="admin-field"><span className="admin-label">Дата получения</span>
          <input className="admin-input" type="date" value={day} max={today} onChange={e => setDay(e.target.value)} />
        </label>
      </>}
    </fieldset>
    {!project && client.deal_value != null && client.deal_value > 0 && <span className="admin-meta">Сумма сделки {money(client.deal_value,client.deal_currency || 'USD')}. Укажите отдельно стоимость и полученную часть.</span>}
    {(project || total > 0) && <div className="qp-totals">
      <span>{invoice ? 'Счёт №' + (invoice.number || invoice.id) : 'Стоимость'} <b>{Number.isFinite(total) ? money(total,invoice?.currency || currency) : '—'}</b></span>
      <span>Уже получено <b>{money(recorded,invoice?.currency || currency)}</b></span>
      {Number.isFinite(remaining) && remaining >= 0 && <span>{amount ? 'Останется' : 'Остаток'} <b>{money(remaining,invoice?.currency || currency)}</b></span>}
    </div>}
    {blocked && <p className="admin-hint">{blocked}</p>}
    {(!blocked || !open) && <div className="qp-actions">
      <div>
        {intent === 'pay' ? <span className="admin-hint" role="status">{!total ? 'Укажите стоимость по договору.' : !Number.isFinite(amount) || amount <= 0 ? 'Укажите сумму с точностью до цента.' : remaining < 0 ? 'Поступление больше остатка. Проверьте стоимость.' : !day || day > today ? 'Проверьте дату поступления.' : invoice?.status === 'issued' ? 'Оплата по выбранному счёту.' : 'Счёт и поступление сохранятся вместе.'}</span> :
          !invoice && !blocked && (open || !project) ? <label className="qp-issue"><input type="checkbox" checked={issue} onChange={e => setIssue(e.target.checked)} /> Выставить счёт без оплаты</label> : null}
      </div>
      <button className="admin-button admin-button--primary" type="button" onClick={() => void submit()} disabled={store.busy || invalid}>
        <Check aria-hidden />{intent === 'pay' ? (project ? 'Записать оплату' : 'В работу с оплатой') : intent === 'issue' ? 'Выставить счёт' : open ? 'Записать оплату' : 'В работу'}
      </button>
    </div>}
  </div>;
}
