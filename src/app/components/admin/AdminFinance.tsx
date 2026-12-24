import { joinAmounts } from './AttributionCharts';
import { WorkspacePayments } from './workspace/WorkspacePayments';
import { useWorkspaceGuard, useWorkspaceNavigation } from './workspace/useWorkspaceGuard';
import { invoiceIsOverdue, invoiceReceipts, invoiceReceived, invoiceOutstanding, type WorkPayment, type WorkspaceTarget } from '../../../../shared/admin-workspace';
import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import {
  ArrowRight, ChartColumn, ChevronDown, Clock3, CircleDollarSign, Handshake, Plus, Receipt, RefreshCw, Save, Trash2, Trophy, Wallet, Pencil,
} from 'lucide-react';
import { AdminDecimalInput, AdminSelect } from './AdminUI';
import { AdminBlank, AdminSectionSkeleton, confirmAsk, notify } from './AdminFeedback';

/**
 * Финансы: счета, свои расходы и часы по клиентам в одном разделе.
 *
 * Три темы связаны одной логикой — деньги клиента от выставленного счёта до
 * прибыли в кармане и цена этих денег в часах. «Цели и деньги» — это про план,
 * а здесь только факт.
 *
 * Разные валюты не складываются: курсов в системе нет, а придуманный курс
 * превратил бы прибыль в фантазию.
 */

type Tab = 'control' | 'invoices' | 'totals' | 'time';
type InvoiceStatus = 'draft' | 'issued' | 'paid' | 'cancelled';

/**
 * За что деньги. Абонентка — то, чем были все счета до миграции 0041, поэтому
 * она же значение по умолчанию: подписать старый счёт иначе значило бы соврать.
 */
type InvoiceKind = 'retainer' | 'consultation' | 'audit' | 'setup' | 'other';

const KIND_LABEL: Record<InvoiceKind, string> = {
  retainer: 'Абонентка',
  consultation: 'Консультация',
  audit: 'Аудит',
  setup: 'Настройка',
  other: 'Другое',
};

const KIND_OPTIONS = (Object.keys(KIND_LABEL) as InvoiceKind[]).map((value) => ({ value, label: KIND_LABEL[value] }));

/** Разовые продажи — всё, кроме абонентки: они не повторяются каждый месяц. */
const ONE_OFF_KINDS = new Set<InvoiceKind>(['consultation', 'audit', 'setup', 'other']);

interface Invoice {
  work_id?: number | null;
  payments?: WorkPayment[];
  id: number;
  client_id: number | null;
  number: string;
  period: string;
  amount: number;
  currency: string;
  issued_at: string | null;
  due_at: string | null;
  paid_at: string | null;
  status: InvoiceStatus;
  note: string;
  /** Приходят с миграцией 0041; до неё сервер их не отдаёт. */
  kind?: InvoiceKind;
  payer?: string;
}

interface Expense {
  id: number;
  day: string;
  category: string;
  amount: number;
  currency: string;
  note: string;
}

interface TimeEntry {
  id: number;
  work_id?: number | null;
  client_id: number | null;
  day: string;
  hours: number;
  note: string;
}

/** Черновик разовой продажи: минимум полей, чтобы записать её за десять секунд. */
interface OneOffSale {
  client_id?: number | null;
  kind: InvoiceKind;
  payer: string;
  amount: number;
  day: string;
  paid: boolean;
  note: string;
}

interface FinanceClient {
  id: number;
  name: string;
  status: string;
  retainer_amount: number;
  retainer_currency: string;
  billing_day: number | null;
}
type FinanceWork = {id:number;client_id:number;title:string;status:string;billing:string;amount:number;currency:string};

interface Settings {
  tax_rate: number;
  target_hourly_rate: number;
  main_currency: string;
  requisites: string;
}

const STATUS_LABEL: Record<InvoiceStatus, string> = {
  draft: 'черновик',
  issued: 'выставлен',
  paid: 'оплачен',
  cancelled: 'отменён',
};

const STATUS_OPTIONS = (Object.keys(STATUS_LABEL) as InvoiceStatus[]).map((value) => ({ value, label: STATUS_LABEL[value] }));

type Money = Map<string, number>;

function addMoney(target: Money, currency: string, amount: number): void {
  if (!amount) return;
  const key = currency || '—';
  target.set(key, (target.get(key) || 0) + amount);
}

function formatMoney(money: Money): string {
  if (!money.size) return '—';
  return joinAmounts([...money.entries()]
    .map(([currency, amount]) => `${amount.toLocaleString('ru-RU',{maximumFractionDigits:2})} ${currency}`));
}

function formatOne(amount: number, currency: string): string {
  return `${amount.toLocaleString('ru-RU',{maximumFractionDigits:2})} ${currency}`;
}

function monthOf(day: string | null): string {
  return day ? day.slice(0, 7) : '';
}

function inHistory(day: string | null, from: string, today: string): day is string {
  return Boolean(day && day >= from && day <= today);
}

/** Текущий месяц по местному времени владельца, а не по Гринвичу. */
function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Прибыль и налог по валютам — одна формула для плитки «в этом месяце» и
 * таблицы «По месяцам». Две копии уже расходились: таблица перебирала только
 * приходы, и месяц, где в валюте были одни расходы, показывал «—» вместо
 * минуса, хотя плитка за тот же месяц показывала минус.
 *
 * Валюта попадает в расчёт, если в ней было хоть что-то — приход или расход.
 * Налог считается только там, где был приход: облагать нечего — нечего и
 * писать. Валюты между собой не складываются: курсов в системе нет.
 */
export function profitByCurrency(received: Money, spent: Money, taxRate: number): { profit: Money; tax: Money } {
  const profit: Money = new Map();
  const tax: Money = new Map();
  const rate = Number(taxRate) || 0;
  const currencies = new Set<string>([...received.keys(), ...spent.keys()]);
  currencies.forEach((currency) => {
    const income = received.get(currency) || 0;
    const taxAmount = income * rate / 100;
    if (received.has(currency)) tax.set(currency, taxAmount);
    profit.set(currency, income - taxAmount - (spent.get(currency) || 0));
  });
  return { profit, tax };
}

/**
 * Смена статуса счёта в форме. «Оплачен» без даты оплаты сводки не видят:
 * «Получено», «Прибыль» и «По месяцам» считают по `paid_at`, и счёт, который
 * отметили оплаченным в форме, из них выпадал. Поэтому при переключении на
 * «оплачен» дата подставляется сегодняшней и показывается в форме: счёт из
 * прошлого месяца владелец относит к его месяцу сам, а не получает молча
 * текущий. Для любого другого статуса дата оплаты снимается — иначе
 * «оплачен → выставлен → оплачен» принёс бы старую дату, а не настоящую.
 */
/** Форма счёта: у нового счёта сумма пустая, а не 0 (CL-40). */
type InvoiceDraft = Omit<Invoice, 'amount'> & { amount: number | null };

export function withInvoiceStatus<T extends Pick<Invoice, 'status' | 'paid_at'>>(invoice: T, status: InvoiceStatus, today: string): T {
  if (status !== 'paid') return { ...invoice, status, paid_at: null };
  return { ...invoice, status, paid_at: invoice.paid_at || today };
}

function formatMonthLabel(month: string): string {
  const [year, monthPart] = month.split('-').map(Number);
  if (!year || !monthPart) return month;
  return new Date(Date.UTC(year, monthPart - 1, 1))
    .toLocaleDateString('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** Используем ту же выборку, что и в таблице. Поступление относится
 * к месяцу платежа, даже если счёт выставлен или выигран раньше. */
function CashFlowChart({ months, primary }: {
  months: Array<[string, { received: Money; spent: Money }]>;
  primary: string;
}) {
  const [selection, setSelection] = useState('');
  const [activeMonth, setActiveMonth] = useState('');
  const currencies = [...new Set(months.flatMap(([, m]) => [...m.received.keys(), ...m.spent.keys()]))];
  const currency = currencies.includes(selection) ? selection : currencies.includes(primary) ? primary : currencies[0];
  if (!currency) return null;
  const rows = months.map(([month, {received, spent}]) => ({
    month, income: received.get(currency), expenses: spent.get(currency),
  })).filter((item) => item.income !== undefined || item.expenses !== undefined).reverse();
  const highest = Math.max(...rows.flatMap((item) => [item.income ?? 0, item.expenses ?? 0]));
  if (!rows.length || highest <= 0) return null;
  const current = rows.find((item) => item.month === activeMonth) || rows[rows.length - 1];
  const amount = (value: number | undefined) => value === undefined ? '—' : formatOne(value, currency);

  return (
    <section className="admin-panel adm-card orbit-cash">
      <header className="adm-card__head adm-card__head--row">
        <div>
          <h3 className="admin-card-title"><ChartColumn aria-hidden="true" /> Поступления и расходы</h3>
          <p className="admin-hint">Месяцы с операциями в {currency}. Оплаты по дате поступления, расходы по дате записи.</p>
        </div>
        {currencies.length > 1 && (
          <AdminSelect compact ariaLabel="Валюта графика" value={currency} onValueChange={setSelection}
            options={currencies.map((value) => ({value, label: value}))} />
        )}
      </header>
      <div className="orbit-cash-summary" aria-live="polite">
        <strong>{formatMonthLabel(current.month)}</strong>
        <span>Получено <b>{amount(current.income)}</b></span>
        <span>Расходы <b>{amount(current.expenses)}</b></span>
      </div>
      <div className="orbit-cash-plot" role="group" aria-label="Сравнение по месяцам">
        {rows.map(({month, income, expenses}) => (
          <button type="button" key={month} aria-pressed={month === current.month}
            aria-label={`${formatMonthLabel(month)}, получено ${amount(income)}, расходы ${amount(expenses)}`}
            onPointerEnter={() => setActiveMonth(month)}
            onFocus={() => setActiveMonth(month)}
            onClick={() => setActiveMonth(month)}>
            <span aria-hidden="true">
              <i style={{ height: `${100 * (income ?? 0) / highest}%` }} />
              <i style={{ height: `${100 * (expenses ?? 0) / highest}%` }} />
            </span>
            <small>{formatMonthLabel(month).slice(0, 3)} {month.slice(2,4)}</small>
          </button>
        ))}
      </div>
    </section>
  );
}

export default function AdminFinance({ password, target, onNavigate, onRegisterLeaveGuard }: { password: string; target?: WorkspaceTarget; onNavigate?: (t:WorkspaceTarget)=>void; onRegisterLeaveGuard?: (g:(()=>Promise<boolean>)|null)=>void }) {
  const [connectedWorkspace, setConnectedWorkspace] = useState(false);
  const [work, setWork] = useState<FinanceWork[]>([]);
  const [historyFrom, setHistoryFrom] = useState('');
  const [paymentTarget, setPaymentTarget] = useState<WorkspaceTarget|undefined>(target);
  const [newClientName,setNewClientName] = useState('');
  const requestKeys=useRef(new Map<string,string>()),requestLock=useRef(false),workspaceEventSource=useRef(Symbol('finance'));
  const [tab, setTab] = useState<Tab>('invoices');
  const [mobileSummaryOpen, setMobileSummaryOpen] = useState(false);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [timeEntries, setTimeEntries] = useState<TimeEntry[]>([]);
  const [clients, setClients] = useState<FinanceClient[]>([]);
  const [savedSettings, setSavedSettings] = useState<Settings | null>(null);
  type RateField = 'tax_rate' | 'target_hourly_rate';
  const [rateEdits, setRateEdits] = useState<Partial<Record<RateField, { expected: number; value: number }>>>({});
  const settings: Settings = { ...(savedSettings ?? {tax_rate: 0, target_hourly_rate: 0, main_currency: 'USD', requisites: ''}),
    ...(rateEdits.tax_rate && {tax_rate: rateEdits.tax_rate.value}),
    ...(rateEdits.target_hourly_rate && {target_hourly_rate: rateEdits.target_hourly_rate.value}) };
  const editRate = (field: RateField, value: number) => {
    if (!savedSettings) return;
    setRateEdits(current => {
      const next = { ...current };
      if (savedSettings[field] === value) delete next[field];
      else next[field] = { expected: current[field]?.expected ?? savedSettings[field], value };
      return next;
    });
  };
  const [today, setToday] = useState(() => new Date().toLocaleDateString('sv-SE'));
  const [loaded, setLoaded] = useState(false);
  const loadSequence = useRef(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [migration, setMigration] = useState('');
  const [busy, setBusy] = useState(false);

  const [invoiceDraft, setInvoiceDraft] = useState<InvoiceDraft | null>(null);
  const [expenseDraft, setExpenseDraft] = useState<Expense | null>(null);
  const [timeDraft, setTimeDraft] = useState<TimeEntry | null>(null);
  const [issueMonth, setIssueMonth] = useState(currentMonth());
  const [saleDraft, setSaleDraft] = useState<OneOffSale | null>(null);
  const saleForm = useRef(0);
  // Разовые продажи включаются применённой миграцией: предлагать кнопку,
  // которой некуда писать, нельзя.
  const [oneOffSales, setOneOffSales] = useState(false);
  const [oneOffMigration, setOneOffMigration] = useState('');

  const clientName = useCallback((id: number | null) => (
    clients.find((client) => client.id === id)?.name || (id ? `#${id}` : 'без клиента')
  ), [clients]);

  /** Кому выставлен счёт: карточка клиента, иначе имя разового покупателя. */
  const invoiceParty = useCallback((invoice: Invoice) => (
    invoice.client_id ? clientName(invoice.client_id) : (invoice.payer?.trim() || 'без клиента')
  ), [clientName]);

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`/api/admin/finance?timezone_offset=${new Date().getTimezoneOffset()}`, {
        headers: { 'X-Admin-Password': password },
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const payload = await response.json().catch(() => null) as {
        success?: boolean; error?: string; migration?: string;
        invoices?: Invoice[]; expenses?: Expense[]; timeEntries?: TimeEntry[];
        clients?: FinanceClient[]; settings?: Settings; today?: string;
        oneOffSales?: boolean; oneOffSalesMigration?: string; connectedWorkspace?: boolean; historyFrom?:string; work?:FinanceWork[];
      } | null;
      if (sequence !== loadSequence.current) return;
      if (!response.ok || !payload?.success) {
        setMigration(payload?.migration || '');
        throw new Error(payload?.error || `HTTP ${response.status}`);
      }
      setMigration('');
      setInvoices(payload.invoices || []);
      setExpenses(payload.expenses || []);
      setTimeEntries(payload.timeEntries || []);
      setClients(payload.clients || []);
      if (payload.settings) {
        setSavedSettings(payload.settings);
      }
      if (payload.today) setToday(payload.today);
      setOneOffSales(payload.oneOffSales === true);
      setConnectedWorkspace(payload.connectedWorkspace === true);
      setWork(payload.work || []);setHistoryFrom(payload.historyFrom || '');
      setOneOffMigration(payload.oneOffSalesMigration || '');
      setLoaded(true);
    } catch (loadError) {
      if (sequence === loadSequence.current) setError(loadError instanceof Error ? loadError.message : 'Не удалось загрузить финансы');
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [password]);

  useEffect(() => {
    void load();
    const refresh = (event: Event) => {
      if ((event as CustomEvent).detail !== workspaceEventSource.current) void load();
    };
    window.addEventListener('ww-workspace-changed', refresh);
    return () => window.removeEventListener('ww-workspace-changed', refresh);
  }, [load]);
  useEffect(() => {
    if (target?.section !== 'finance' || !loaded) return;
    setPaymentTarget(target);
    const tab = target.tab;
    setTab(tab === 'time' || tab === 'totals' || tab === 'invoices' ? tab : connectedWorkspace ? 'control' : 'invoices');
    if (tab === 'time') {
      setTimeDraft({ id: 0, client_id: target.clientId || null, work_id: target.workId || null,
        day: new Date().toLocaleDateString('sv-SE'), hours: 1, note: '' });
    }
  }, [target, loaded, connectedWorkspace]);
  const rateFields = Object.keys(rateEdits) as RateField[];
  const settingsChanged = rateFields.length > 0;
  const settingsConflict = rateFields.some(field => Boolean(savedSettings && savedSettings[field] !== rateEdits[field]?.expected));
  useWorkspaceGuard(Boolean(settingsChanged||invoiceDraft||expenseDraft||timeDraft||saleDraft),onRegisterLeaveGuard);
  const beforeNavigate = useWorkspaceNavigation(onRegisterLeaveGuard);
  const changeTab = (next: Tab) => {
    if (next === tab) return;
    beforeNavigate(() => {
      if (next === 'control') setPaymentTarget(undefined);
      setTab(next);
    });
  };
  const openPayments = (invoiceId: number) => beforeNavigate(() => {
    setPaymentTarget({section:'finance',invoiceId,nonce:Date.now()});
    setTab('control');
  });

  const request = useCallback(async (payload: Record<string, unknown>, success?: string) => {
    if(requestLock.current)return null;requestLock.current=true;
    const fingerprint=JSON.stringify(payload),key=requestKeys.current.get(fingerprint)||crypto.randomUUID();requestKeys.current.set(fingerprint,key);
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/finance?timezone_offset=${new Date().getTimezoneOffset()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Password': password },
        credentials: 'same-origin',
        body: JSON.stringify({...payload,request_key:key}),
      });
      const result = await response.json().catch(() => null) as Record<string, unknown> | null;
      if (!response.ok || !result?.success) {
        if (result?.migration) setMigration(String(result.migration));
        throw new Error(String(result?.error || `HTTP ${response.status}`));
      }
      requestKeys.current.delete(fingerprint);
      if (success) notify.success(success);
      await load();
      window.dispatchEvent(new CustomEvent('ww-workspace-changed', { detail: workspaceEventSource.current }));
      return result;
    } catch (requestError) {
      notify.error('Не получилось', requestError instanceof Error ? requestError.message : undefined);
      return null;
    } finally {
      requestLock.current=false;setBusy(false);
    }
  }, [load, password]);

  const createSaleClient = async () => {
    const name = newClientName.trim();
    if (!saleDraft || !name || requestLock.current) return;
    const form = saleForm.current;
    const initialClient = saleDraft.client_id;
    const fingerprint = `client:${name}`;
    const key = requestKeys.current.get(fingerprint) || crypto.randomUUID();
    requestKeys.current.set(fingerprint, key);
    requestLock.current = true;
    setBusy(true);
    try {
      const response = await fetch('/api/admin/workspace', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Password': password },
        body: JSON.stringify({ action: 'create_client', name, relationship_type: 'one_off', request_key: key }),
      });
      const payload = await response.json().catch(() => null) as { success?: boolean; id?: number; error?: string } | null;
      if (!response.ok || !payload?.success || !payload.id) throw new Error(payload?.error || `HTTP ${response.status}`);
      requestKeys.current.delete(fingerprint);
      const clientId = payload.id;
      await load();
      window.dispatchEvent(new CustomEvent('ww-workspace-changed', { detail: workspaceEventSource.current }));
      if (saleForm.current === form) {
        setSaleDraft((current) => current && current.client_id === initialClient ? { ...current, client_id: clientId } : current);
        setNewClientName((current) => current === newClientName ? '' : current);
      }
    } catch (error) {
      notify.error('Не удалось создать клиента', error instanceof Error ? error.message : undefined);
    } finally {
      requestLock.current = false;
      setBusy(false);
    }
  };

  // ---------- Сводки ----------

  const summary = useMemo(() => {
    const outstanding: Money = new Map();
    const overdue: Money = new Map();
    const receivedThisMonth: Money = new Map();
    const spentThisMonth: Money = new Map();
    const month = monthOf(today);

    invoices.forEach((invoice) => {
      if (invoice.status === 'issued') {
        addMoney(outstanding, invoice.currency, invoiceOutstanding(invoice));
        if (invoiceIsOverdue(invoice, today)) addMoney(overdue, invoice.currency, invoiceOutstanding(invoice));
      }
      invoiceReceipts(invoice).forEach((payment) => {
        if (inHistory(payment.day, historyFrom, today) && monthOf(payment.day) === month) addMoney(receivedThisMonth, invoice.currency, payment.amount);
      });
    });
    expenses.forEach((expense) => {
      if (inHistory(expense.day, historyFrom, today) && monthOf(expense.day) === month) addMoney(spentThisMonth, expense.currency, expense.amount);
    });

    // Прибыль считается по каждой валюте отдельно: вычитать рублёвые расходы
    // из долларов нельзя, курсов в системе нет. Формула общая с таблицей
    // «По месяцам» — см. profitByCurrency.
    const { profit, tax } = profitByCurrency(receivedThisMonth, spentThisMonth, Number(settings.tax_rate) || 0);

    return { outstanding, overdue, receivedThisMonth, spentThisMonth, profit, tax };
  }, [expenses, historyFrom, invoices, settings.tax_rate, today]);

  /**
   * Разовые продажи за месяц: сколько штук и на какую сумму.
   *
   * Считаются по оплате, а не по выставлению: пока за консультацию не
   * заплатили, денег в месяце нет, и показывать их как приход нельзя.
   */
  const oneOffThisMonth = useMemo(() => {
    const month = monthOf(today);
    const money: Money = new Map();
    const byKind = new Map<InvoiceKind, number>();
    let count = 0;

    invoices.forEach((invoice) => {
      const kind = invoice.kind || 'retainer';
      if (!ONE_OFF_KINDS.has(kind)) return;
      const receipts = invoiceReceipts(invoice).filter((payment) => inHistory(payment.day, historyFrom, today) && monthOf(payment.day) === month);
      if (!receipts.length) return;
      count += 1;
      receipts.forEach(p=>addMoney(money, invoice.currency, p.amount));
      byKind.set(kind, (byKind.get(kind) || 0) + 1);
    });

    const breakdown = [...byKind.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([kind, kindCount]) => `${KIND_LABEL[kind].toLowerCase()} — ${kindCount}`)
      .join(', ');

    return { count, money, breakdown };
  }, [historyFrom, invoices, today]);

  const byMonth = useMemo(() => {
    const map = new Map<string, { received: Money; spent: Money }>();
    const ensure = (month: string) => {
      const found = map.get(month);
      if (found) return found;
      const created = { received: new Map() as Money, spent: new Map() as Money };
      map.set(month, created);
      return created;
    };
    invoices.forEach((invoice) => {
      invoiceReceipts(invoice).forEach((payment) => {
        if (inHistory(payment.day, historyFrom, today)) addMoney(ensure(monthOf(payment.day)).received, invoice.currency, payment.amount);
      });
    });
    expenses.forEach((expense) => {
      if (inHistory(expense.day, historyFrom, today)) addMoney(ensure(monthOf(expense.day)).spent, expense.currency, expense.amount);
    });
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12);
  }, [expenses, historyFrom, invoices, today]);

  const byClient = useMemo(() => {
    const map = new Map<number, Money>();
    invoices.forEach((invoice) => {
      if (!invoiceReceived(invoice) || invoice.client_id === null) return;
      const money = map.get(invoice.client_id) || new Map();
      invoiceReceipts(invoice).filter((payment) => inHistory(payment.day, historyFrom, today)).forEach((payment) => addMoney(money, invoice.currency, payment.amount));
      if (!money.size) return;
      map.set(invoice.client_id, money);
    });
    // Порядок в списке «кто сколько принёс» — по основной валюте, а не по
    // сумме всех валют разом. Складывать рубли с долларами нельзя нигде, в том
    // числе для сортировки: 100 000 ₽ обгоняли 5000 $, и список показывал
    // неверную картину того, кто на самом деле приносит больше.
    //
    // Кто в основной валюте не платил, идёт следом по алфавиту: придумывать им
    // курс, чтобы поставить в общий ряд, нельзя.
    const primary = settings.main_currency || 'USD';
    return [...map.entries()]
      .map(([id, money]) => ({ id, name: clientName(id), money, primaryTotal: money.get(primary) || 0 }))
      .sort((a, b) => b.primaryTotal - a.primaryTotal || a.name.localeCompare(b.name, 'ru'));
  }, [clientName, historyFrom, invoices, settings.main_currency, today]);

  const hoursByClient = useMemo(() => {
    const month = monthOf(today);
    const map = new Map<number | null, number>();
    timeEntries.forEach((entry) => {
      if (monthOf(entry.day) !== month) return;
      map.set(entry.client_id, (map.get(entry.client_id) || 0) + entry.hours);
    });
    return [...map.entries()].flatMap(([id, hours]) => {
      const client = clients.find((item) => item.id === id);
      const clientMonthlyWork = work.filter((w) => w.client_id === id && w.billing === 'monthly');
      const amounts = new Map<string,number>();
      if (clientMonthlyWork.length) clientMonthlyWork.filter((w) => w.status === 'active').forEach((w) => addMoney(amounts, w.currency, w.amount));
      else if (client) addMoney(amounts, client.retainer_currency, client.retainer_amount);
      if (!amounts.size) amounts.set('', 0);
      return [...amounts].map(([currency,retainer])=>{
      const rate = retainer > 0 && hours > 0 ? retainer / hours : null;
      return {
        id,
        key: `${id}:${currency}`,
        name: clientName(id),
        hours,
        retainer,
        currency,
        rate,
        low: currency === settings.main_currency && rate !== null && settings.target_hourly_rate > 0 && rate < settings.target_hourly_rate,
      };});
    }).sort((a, b) => b.hours - a.hours);
  }, [clientName, clients, work, settings.main_currency, settings.target_hourly_rate, timeEntries, today]);

  const clientOptions = useMemo(() => (
    [{ value: '0', label: 'Без клиента' }, ...clients.map((client) => ({ value: String(client.id), label: client.name }))]
  ), [clients]);

  if (loading && !loaded && !migration && !error) return <AdminSectionSkeleton tiles={3} rows={5} />;

  if (migration) {
    return (
      <div className="admin-notice admin-notice--warning" role="status">
        Примените миграцию <code>{migration}</code> — до неё раздел «Финансы» негде хранить.
      </div>
    );
  }

  if (!loaded && error) return (
    <AdminBlank
      title="Финансы не загрузились"
      text={error}
      actions={<button className="admin-button admin-button--secondary" type="button" onClick={() => void load()}>Повторить</button>}
    />
  );

  return (
    <div className="admin-stack admin-stack--lg finance">
      <div className="admin-section-header">
        <div>
          <h2 className="admin-title"><Wallet aria-hidden="true" /> Финансы</h2>
          <p className="admin-subtitle">
            Поступления учитываются в день оплаты счёта. Суммы выигранных сделок смотрите в CRM.
          </p>
        </div>
        <div className="finance__head-actions">
          {onNavigate && <button type="button" className="admin-button"
            onClick={() => onNavigate({section: 'leads', tab: 'analytics'})}>
            <Trophy aria-hidden="true" /> Сделки CRM <ArrowRight aria-hidden="true" />
          </button>}
          <button type="button" className="admin-button admin-button--secondary" disabled={loading} onClick={() => void load()}>
            <RefreshCw className={loading ? 'animate-spin' : ''} aria-hidden="true" /> Обновить
          </button>
        </div>
      </div>

      {error && <div className="admin-notice admin-notice--danger" role="alert">{error}</div>}

      {tab === 'control' && (
        <button type="button" className="admin-button admin-button--secondary finance__overview-toggle"
          aria-expanded={mobileSummaryOpen} aria-controls="finance-overview"
          onClick={() => setMobileSummaryOpen((open) => !open)}>
          <span>Общая сводка · все клиенты</span>
          <ChevronDown aria-hidden="true" />
        </button>
      )}
      <div id="finance-overview" className={`adm-tiles orbit-finance-tiles${tab === 'control' && !mobileSummaryOpen ? ' finance__overview--collapsed' : ''}`}>
        <div className="adm-tile">
          <span className="adm-tile__title"><Receipt aria-hidden="true" /> Ждём оплаты</span>
          <strong className="adm-tile__value">{formatMoney(summary.outstanding)}</strong>
          <span className="admin-hint">
            {summary.overdue.size ? `Просрочено: ${formatMoney(summary.overdue)}` : 'Просроченных счетов нет.'}
          </span>
        </div>
        <div className="adm-tile">
          <span className="adm-tile__title"><Wallet aria-hidden="true" /> Получено в этом месяце</span>
          <strong className="adm-tile__value">{formatMoney(summary.receivedThisMonth)}</strong>
          <span className="admin-hint">
            {settings.tax_rate > 0 ? `Отложить на налог: ${formatMoney(summary.tax)}` : 'Ставка налога не задана — налог не считается.'}
          </span>
        </div>
        <div className="adm-tile">
          <span className="adm-tile__title"><CircleDollarSign aria-hidden="true" /> Прибыль в этом месяце</span>
          <strong className="adm-tile__value">{formatMoney(summary.profit)}</strong>
          <span className="admin-hint">Получено за вычетом налога и расходов.</span>
        </div>
        {oneOffSales && (
          <div className="adm-tile">
            <span className="adm-tile__title"><Handshake aria-hidden="true" /> Разовые продажи за месяц</span>
            <strong className="adm-tile__value">
              {oneOffThisMonth.count === 0 ? '—' : `${oneOffThisMonth.count} · ${formatMoney(oneOffThisMonth.money)}`}
            </strong>
            <span className="admin-hint">
              {oneOffThisMonth.count === 0
                ? 'Пока нет оплаченных разовых услуг.'
                : `${oneOffThisMonth.breakdown}. Считаются по дате оплаты.`}
            </span>
          </div>
        )}
      </div>

      <div className="crm-view-switch" role="group" aria-label="Разделы финансов">
        {connectedWorkspace && <button type="button" aria-pressed={tab==='control'} className={tab==='control'?'is-active':''} onClick={()=>changeTab('control')}>Контроль оплат</button>}
        {([['invoices', 'Счета'], ['totals', 'Итоги'], ['time', 'Время']] as const).map(([value, label]) => (
          <button key={value} type="button" aria-pressed={tab === value} className={tab === value ? 'is-active' : ''} onClick={() => changeTab(value)}>
            {label}
          </button>
        ))}
      </div>

      {tab==='control' && <WorkspacePayments password={password} target={paymentTarget} onNavigate={onNavigate} onRegisterLeaveGuard={onRegisterLeaveGuard}/>}

      {/* ---------- Счета ---------- */}
      {tab === 'invoices' && (
        <section className="admin-panel adm-card">
          <header className="adm-card__head adm-card__head--row">
            <div>
              <h3 className="admin-card-title"><Receipt aria-hidden="true" /> Счета</h3>
              <p className="admin-hint">У абонентки счета из месяца в месяц одинаковые — выставляйте их разом.</p>
            </div>
            <div className="finance__head-actions">
              {oneOffSales && (
                <button type="button" className="admin-button admin-button--compact" onClick={() => {
                  saleForm.current++;
                  setNewClientName('');
                  setSaleDraft({ kind: 'consultation', payer: '', client_id: null, amount: 0, day: today, paid: true, note: '' });
                }}>
                  <Handshake aria-hidden="true" /> Продал консультацию
                </button>
              )}
              <input id="admin-fin-issue-month" name="issueMonth" className="admin-input" type="month" value={issueMonth} onChange={(event) => setIssueMonth(event.target.value)} aria-label="Месяц выставления" />
              <button type="button" className="admin-button admin-button--compact" disabled={busy} onClick={async () => {
                const result = await request({ action: 'issue_month', period: issueMonth });
                if (result) {
                  const created = Number(result.created || 0);
                  const active = Number(result.active_clients || 0);
                  const billed = Number(result.skipped || 0);
                  const drafts = Number(result.skipped_drafts || 0);
                  const noRetainer = Number(result.without_retainer || 0);
                  const beforeStart = Number(result.before_start || 0);
                  const reasons: string[] = [];
                  if (billed) reasons.push(`счетов за этот месяц уже есть: ${billed}`);
                  // Черновик клиент не получил — его надо выставить вручную (DA-52).
                  if (drafts) reasons.push(`черновиков ждут выставления: ${drafts} — откройте их в списке счетов и выставьте`);
                  if (beforeStart) reasons.push(`работа ещё не началась в этом месяце: ${beforeStart}`);
                  if (noRetainer) reasons.push(`позиций без суммы: ${noRetainer}`);
                  if (!active) reasons.push('активных клиентов нет');
                  const detail = reasons.join('. ');
                  if (created) notify.success(`Выставлено счетов: ${created}`, detail || undefined);
                  else notify.info('Новых счетов не появилось', detail || 'Нет активных позиций для выставления.');
                }
              }}>
                Выставить за месяц
              </button>
              <button type="button" className="admin-button admin-button--primary admin-button--compact" onClick={() => setInvoiceDraft({
                id: 0, client_id: null, number: '', period: currentMonth(), amount: null,
                currency: settings.main_currency, issued_at: today, due_at: null, paid_at: null, status: 'issued', note: '',
              })}>
                <Plus aria-hidden="true" /> Счёт
              </button>
            </div>
          </header>

          {!oneOffSales && oneOffMigration && (
            <div className="admin-notice" role="status">
              Разовые продажи (консультация, аудит, настройка) появятся после миграции <code>{oneOffMigration}</code>.
              До неё раздел работает как раньше: счета по абонентке.
            </div>
          )}

          {/*
            Разовая продажа — не тот же счёт, что абонентка: у неё нет клиента в
            базе, нет срока оплаты и она не повторяется. Поэтому у неё своя
            короткая форма из четырёх полей, а не общая форма счёта.
          */}
          {saleDraft && (
            <div className="finance__form">
              <p className="admin-hint">
                {connectedWorkspace ? 'Выберите клиента: консультация и её оплата появятся в его общей истории. Новый клиент создаётся здесь, без большого проекта.' : 'Запишите имя или контакт покупателя, услугу и сумму.'}
              </p>
              <div className="admin-crm-form-grid">
                {connectedWorkspace && <>
                  <AdminSelect label="Клиент" value={String(saleDraft.client_id || 0)}
                    options={[{ value: '0', label: 'Выберите клиента' }, ...clients.map((client) => ({ value: String(client.id), label: client.name }))]}
                    onValueChange={(value) => setSaleDraft({ ...saleDraft, client_id: Number(value) || null })} />
                  <div className="admin-field">
                    <label className="admin-label" htmlFor="finance-new-sale-client">Новый клиент</label>
                    <input id="finance-new-sale-client" className="admin-input" placeholder="Имя или компания" value={newClientName} onChange={(event) => setNewClientName(event.target.value)} />
                    <button type="button" className="admin-button admin-button--quiet" disabled={busy || !newClientName.trim()} onClick={() => void createSaleClient()}>
                      Создать и выбрать
                    </button>
                  </div>
                </>}
                <AdminSelect label="За что" value={saleDraft.kind}
                  options={KIND_OPTIONS.filter((option) => option.value !== 'retainer')}
                  onValueChange={(value) => setSaleDraft({ ...saleDraft, kind: value as InvoiceKind })} />
                <label className="admin-field"><span className="admin-label">Кому продано</span>
                  <input id="admin-fin-sale-payer" name="salePayer" className="admin-input" maxLength={120} placeholder="имя или @телеграм" value={saleDraft.payer}
                    onChange={(event) => setSaleDraft({ ...saleDraft, payer: event.target.value })} />
                </label>
                <label className="admin-field"><span className="admin-label">Сумма, $</span>
                  <AdminDecimalInput className="admin-input" value={saleDraft.amount}
                    onValueChange={(amount) => setSaleDraft({ ...saleDraft, amount: amount ?? 0 })} />
                </label>
                <label className="admin-field"><span className="admin-label">Дата</span>
                  <input id="admin-fin-sale-day" name="saleDay" className="admin-input" type="date" value={saleDraft.day}
                    onChange={(event) => setSaleDraft({ ...saleDraft, day: event.target.value })} />
                </label>
                <label className="admin-field admin-field--wide"><span className="admin-label">Комментарий</span>
                  <input id="admin-fin-sale-note" name="saleNote" className="admin-input" maxLength={500} placeholder="о чём был разбор" value={saleDraft.note}
                    onChange={(event) => setSaleDraft({ ...saleDraft, note: event.target.value })} />
                </label>
                <label className="admin-field admin-field--wide admin-field--check">
                  <input id="admin-fin-sale-paid" name="salePaid" type="checkbox" checked={saleDraft.paid}
                    onChange={(event) => setSaleDraft({ ...saleDraft, paid: event.target.checked })} />
                  <span>Деньги уже получены</span>
                </label>
              </div>
              <div className="finance__form-actions">
                {(!(saleDraft.amount > 0) || (connectedWorkspace && !saleDraft.client_id)) && <span className="admin-hint">Укажите сумму больше нуля{connectedWorkspace ? " и клиента" : ""}.</span>}
                <button type="button" className="admin-button admin-button--primary" disabled={busy || !(saleDraft.amount > 0) || (connectedWorkspace && !saleDraft.client_id)} onClick={async () => {
                  if (connectedWorkspace && !saleDraft.client_id) { notify.error('Выберите клиента или создайте нового'); return; }
                  if (saleDraft.amount <= 0) {
                    notify.error('Нужна сумма', 'Продажа без суммы ничего не добавит в итоги месяца.');
                    return;
                  }
                  const saved = await request({
                    action: 'save_invoice',
                    id: 0,
                    client_id: saleDraft.client_id || null,
                    kind: saleDraft.kind,
                    payer: saleDraft.payer.trim(),
                    number: '',
                    // Месяц берётся из даты продажи: по нему считаются итоги.
                    period: saleDraft.day.slice(0, 7),
                    amount: saleDraft.amount,
                    issued_at: saleDraft.day,
                    due_at: null,
                    paid_at: saleDraft.paid ? saleDraft.day : null,
                    status: saleDraft.paid ? 'paid' : 'issued',
                    note: saleDraft.note,
                  }, saleDraft.paid ? 'Продажа записана' : 'Счёт за разовую услугу выставлен');
                  if (saved) setSaleDraft(null);
                }}>
                  <Save aria-hidden="true" /> Записать
                </button>
                <button type="button" className="admin-button admin-button--quiet" onClick={() => {
                  saleForm.current++;
                  setSaleDraft(null);
                }}>Отмена</button>
              </div>
            </div>
          )}

          {invoiceDraft && (
            <div className="finance__form">
              <fieldset className="admin-crm-form-grid min-w-0" disabled={busy}>
                {oneOffSales && (
                <AdminSelect label="За что" value={invoiceDraft.kind || 'retainer'} options={KIND_OPTIONS}
                    onValueChange={(value) => setInvoiceDraft({ ...invoiceDraft, kind: value as InvoiceKind })} />
                )}
                <AdminSelect label="Клиент" value={String(invoiceDraft.client_id || 0)} options={clientOptions}
                  onValueChange={(value) => setInvoiceDraft({ ...invoiceDraft, client_id: Number(value) || null, work_id:null })} />
                {connectedWorkspace && <AdminSelect label="Проект или услуга" value={String(invoiceDraft.work_id||0)} options={[{value:'0',label:'Общий счёт клиента'},...work.filter(w=>w.client_id===invoiceDraft.client_id).map(w=>({value:String(w.id),label:w.title}))]} onValueChange={value=>setInvoiceDraft({...invoiceDraft,work_id:Number(value)||null})}/>}
                {oneOffSales && !invoiceDraft.client_id && (
                  <label className="admin-field"><span className="admin-label">Кому продано</span>
                    <input id="admin-fin-inv-payer" name="invoicePayer" className="admin-input" maxLength={120} placeholder="имя или @телеграм" value={invoiceDraft.payer || ''}
                      onChange={(event) => setInvoiceDraft({ ...invoiceDraft, payer: event.target.value })} />
                  </label>
                )}
                <label className="admin-field"><span className="admin-label">За месяц</span>
                  <input id="admin-fin-inv-period" name="invoicePeriod" className="admin-input" type="month" value={invoiceDraft.period} onChange={(e) => setInvoiceDraft({ ...invoiceDraft, period: e.target.value })} />
                </label>
                <label className="admin-field"><span className="admin-label">Сумма, {invoiceDraft.currency || 'USD'}</span>
                  <AdminDecimalInput className="admin-input" disabled={Boolean(invoiceDraft.payments?.length)} value={invoiceDraft.amount} onValueChange={(amount) => setInvoiceDraft({ ...invoiceDraft, amount })} />
                </label>
                <label className="admin-field"><span className="admin-label">Выставлен</span>
                  <input id="admin-fin-inv-issued" name="invoiceIssuedAt" className="admin-input" type="date" value={invoiceDraft.issued_at || ''} onChange={(e) => setInvoiceDraft({ ...invoiceDraft, issued_at: e.target.value || null })} />
                </label>
                <label className="admin-field"><span className="admin-label">Оплатить до</span>
                  <input id="admin-fin-inv-due" name="invoiceDueAt" className="admin-input" type="date" value={invoiceDraft.due_at || ''} onChange={(e) => setInvoiceDraft({ ...invoiceDraft, due_at: e.target.value || null })} />
                </label>
                <AdminSelect label="Статус" value={invoiceDraft.status} options={STATUS_OPTIONS} disabled={Boolean(invoiceDraft.payments?.length)}
                  onValueChange={(value) => setInvoiceDraft(withInvoiceStatus(invoiceDraft, value as InvoiceStatus, today))} />
                {invoiceDraft.status === 'paid' && (
                  <label className="admin-field"><span className="admin-label">Оплачен</span>
                    <input id="admin-fin-inv-paid" name="invoicePaidAt" className="admin-input" type="date" disabled={Boolean(invoiceDraft.payments?.length)} value={invoiceDraft.paid_at || ''} onChange={(e) => setInvoiceDraft({ ...invoiceDraft, paid_at: e.target.value || null })} />
                  </label>
                )}
                <label className="admin-field"><span className="admin-label">Номер</span>
                  <input id="admin-fin-inv-number" name="invoiceNumber" className="admin-input" maxLength={60} value={invoiceDraft.number} onChange={(e) => setInvoiceDraft({ ...invoiceDraft, number: e.target.value })} />
                </label>
              </fieldset>
              <div className="finance__form-actions">
                <button type="button" className="admin-button admin-button--primary" disabled={busy} onClick={async () => {
                  // Выставленный счёт на 0 попал бы в «Ждём оплаты» и отчёты (CL-40).
                  if ((invoiceDraft.status === 'issued' || invoiceDraft.status === 'paid') && !((invoiceDraft.amount ?? 0) > 0)) {
                    notify.error('Укажите сумму счёта', 'Выставленный или оплаченный счёт должен быть больше нуля. Без суммы сохраните его черновиком.');
                    return;
                  }
                  const saved = await request({ ...invoiceDraft, action: 'save_invoice' }, 'Счёт сохранён');
                  if (saved) setInvoiceDraft((current) => current === invoiceDraft ? null : current);
                }}>
                  <Save aria-hidden="true" /> Сохранить
                </button>
                {Boolean(invoiceDraft.payments?.length) && <span className="admin-hint">Поступления и исправления оплат — в «Контроле оплат».</span>}
                <button type="button" className="admin-button admin-button--quiet" onClick={() => setInvoiceDraft(null)}>Отмена</button>
              </div>
            </div>
          )}

          {invoices.length === 0 && !invoiceDraft ? (
            <AdminBlank inline title="Счетов пока нет" text="Выставьте счета за&nbsp;месяц одной кнопкой — по&nbsp;всем активным клиентам с&nbsp;заполненным&nbsp;чеком." />
          ) : (
            <div className="adm-table-scroll" role="region" aria-label="Счета" tabIndex={0}>
              <table className="adm-data-table finance__invoices">
                <thead>
                  <tr>
                    <th>Клиент / проект</th>{oneOffSales && <th>За что</th>}<th>За месяц</th><th className="is-numeric">Сумма</th>
                    <th>Срок</th><th>Статус</th><th />
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((invoice) => {
                    const overdue = invoiceIsOverdue(invoice, today);
                    return (
                      <tr key={invoice.id}>
                        <td>
                          {connectedWorkspace && invoice.client_id ? <button type="button" className="ws-text-button" onClick={()=>onNavigate?.({section:'clients',clientId:invoice.client_id!,returnTo:{section:'finance',invoiceId:invoice.id}})}>{invoiceParty(invoice)}</button> : invoiceParty(invoice)}
                          {invoice.work_id && <span className="admin-meta ws-cell-note">{work.find(w=>w.id===invoice.work_id)?.title}</span>}
                        </td>
                        {oneOffSales && <td>{KIND_LABEL[invoice.kind || 'retainer']}</td>}
                        <td>{invoice.period ? formatMonthLabel(invoice.period) : '—'}</td>
                        <td className="is-numeric">{formatOne(invoice.amount, invoice.currency)}</td>
                        <td className={overdue ? 'is-bad' : ''}>{invoice.due_at ? new Date(invoice.due_at+'T12:00:00Z').toLocaleDateString('ru-RU') : '—'}</td>
                        <td className={overdue ? 'is-bad' : invoice.status === 'paid' ? 'is-good' : ''}>
                          {overdue ? 'просрочен' : invoice.status==='issued' && invoiceReceived(invoice)>0 ? 'частично оплачен' : STATUS_LABEL[invoice.status]}
                        </td>
                        <td>
                          <div className="finance__row-actions">
                            {connectedWorkspace ? <button type="button" className="admin-icon-button" aria-label="Открыть оплаты" title="Счёт и история оплат" onClick={()=>openPayments(invoice.id)}><Receipt aria-hidden="true"/></button> : invoice.status !== 'paid' && invoice.status !== 'cancelled' && (
                              <button type="button" className="admin-button admin-button--compact" disabled={busy}
                                onClick={() => connectedWorkspace ? openPayments(invoice.id) : void request({ action: 'mark_paid', id: invoice.id }, 'Оплата отмечена')}>
                                {connectedWorkspace ? 'Открыть оплаты' : 'Оплачен'}
                              </button>
                            )}
                            <button type="button" className="admin-icon-button" aria-label="Изменить счёт" title="Изменить реквизиты счёта" onClick={() => setInvoiceDraft(invoice)}>
                              <Pencil aria-hidden="true" />
                            </button>
                            <button type="button" className="admin-icon-button" aria-label="Удалить счёт" disabled={connectedWorkspace && Boolean(invoice.payments?.length)} title={invoice.payments?.length ? 'Счёт с историей оплат сохраняется в учёте' : 'Удалить счёт'} onClick={async () => {
                              const confirmed = await confirmAsk({ title: 'Удалить счёт?', description: 'Восстановить его будет нельзя.', confirmLabel: 'Удалить', tone: 'danger' });
                              if (!confirmed) return;
                              // deleted: 0 — счёта уже не было, например его удалили в другой вкладке (DA-11).
                              const result = await request({ action: 'delete_invoice', id: invoice.id });
                              if (result) {
                                if (Number(result.deleted ?? 1) === 0) notify.info('Счёт уже был удалён', 'Например, в другой вкладке. Список обновлён.');
                                else notify.success('Счёт удалён');
                              }
                            }}>
                              <Trash2 aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* ---------- Итоги ---------- */}
      {tab === 'totals' && (
        <>
          <CashFlowChart months={byMonth} primary={settings.main_currency} />
          <section className="admin-panel adm-card">
            <header className="adm-card__head">
              <h3 className="admin-card-title"><Wallet aria-hidden="true" /> Настройки расчёта</h3>
              <p className="admin-hint">Налог рассчитывается от поступлений в каждой валюте отдельно.</p>
            </header>
            <div className="admin-crm-form-grid">
              <label className="admin-field"><span className="admin-label">Ставка налога, %</span>
                <AdminDecimalInput className="admin-input" value={settings.tax_rate} onValueChange={(rate) => editRate('tax_rate', rate ?? 0)} />
              </label>
              <label className="admin-field"><span className="admin-label">Целевая ставка в час, $</span>
                <AdminDecimalInput className="admin-input" value={settings.target_hourly_rate} onValueChange={(rate) => editRate('target_hourly_rate', rate ?? 0)} />
              </label>
            </div>
            {settings.tax_rate > 100 && <p role="alert" className="admin-notice">Ставка налога не может превышать 100%.</p>}
            {settingsConflict && <p className="admin-notice" role="alert">Эта ставка изменилась в другой вкладке. <button type="button" className="admin-button" onClick={() => setRateEdits({})}>Взять сохранённые значения</button></p>}
            <button type="button" className="admin-button admin-button--primary fin-settings-save" disabled={busy || !settingsChanged || settingsConflict || settings.tax_rate > 100}
              onClick={async () => {
                const submitted = rateEdits;
                if (await request({ action: 'update_rates', rates: submitted }, 'Настройки сохранены')) {
                  setRateEdits(current => Object.fromEntries(Object.entries(current).filter(([key, value]) => submitted[key as RateField] !== value)));
                } else { void load(); }
              }}>
              <Save aria-hidden="true" /> Сохранить настройки
            </button>
          </section>

          <section className="admin-panel adm-card">
            <header className="adm-card__head adm-card__head--row">
              <div>
                <h3 className="admin-card-title"><CircleDollarSign aria-hidden="true" /> Расходы</h3>
                <p className="admin-hint">Сервисы, подписки, реклама на себя — всё, что вычитается из дохода.</p>
              </div>
              <button type="button" className="admin-button admin-button--compact" onClick={() => setExpenseDraft({
                id: 0, day: today, category: '', amount: 0, currency: settings.main_currency, note: '',
              })}>
                <Plus aria-hidden="true" /> Расход
              </button>
            </header>

            {expenseDraft && (
              <div className="finance__form">
                <fieldset className="admin-crm-form-grid min-w-0" disabled={busy}>
                  <label className="admin-field"><span className="admin-label">Дата</span>
                    <input id="admin-fin-exp-day" name="expenseDay" className="admin-input" type="date" value={expenseDraft.day} onChange={(e) => setExpenseDraft({ ...expenseDraft, day: e.target.value })} />
                  </label>
                  <label className="admin-field"><span className="admin-label">Категория</span>
                    <input id="admin-fin-exp-cat" name="expenseCategory" className="admin-input" maxLength={80} placeholder="сервисы, реклама, налоги" value={expenseDraft.category} onChange={(e) => setExpenseDraft({ ...expenseDraft, category: e.target.value })} />
                  </label>
                  <label className="admin-field"><span className="admin-label">Сумма, $</span>
                    <AdminDecimalInput className="admin-input" value={expenseDraft.amount} onValueChange={(amount) => setExpenseDraft({ ...expenseDraft, amount: amount ?? 0 })} />
                  </label>
                  <label className="admin-field admin-field--wide"><span className="admin-label">Комментарий</span>
                    <input id="admin-fin-exp-note" name="expenseNote" className="admin-input" maxLength={300} value={expenseDraft.note} onChange={(e) => setExpenseDraft({ ...expenseDraft, note: e.target.value })} />
                  </label>
                </fieldset>
                <div className="finance__form-actions">
                  <button type="button" className="admin-button admin-button--primary" disabled={busy || !(expenseDraft.amount > 0) || !expenseDraft.day} onClick={async () => {
                    const saved = await request({ ...expenseDraft, action: 'save_expense' }, 'Расход записан');
                    if (saved) setExpenseDraft((current) => current === expenseDraft ? null : current);
                  }}>Сохранить</button>
                  <button type="button" className="admin-button admin-button--quiet" onClick={() => setExpenseDraft(null)}>Отмена</button>
                </div>
              </div>
            )}

            {expenses.length > 0 && (
              <ul className="finance__list">
                {expenses.map((expense) => (
                  <li key={expense.id}>
                    <span className="finance__list-day">{expense.day}</span>
                    <span className="finance__list-main">{expense.category || 'без категории'}{expense.note ? ` · ${expense.note}` : ''}</span>
                    <strong>{formatOne(expense.amount, expense.currency)}</strong>
                    <button type="button" className="admin-icon-button" aria-label="Удалить расход"
                      onClick={() => void (async () => {
                        const confirmed = await confirmAsk({ title: 'Удалить расход?', description: 'Восстановить его будет нельзя.', confirmLabel: 'Удалить', tone: 'danger' });
                        if (confirmed) await request({ action: 'delete_expense', id: expense.id });
                      })()}>
                      <Trash2 aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="admin-panel adm-card">
            <header className="adm-card__head">
              <h3 className="admin-card-title">По месяцам</h3>
            </header>
            {byMonth.length === 0 ? (
              <AdminBlank inline title="Пока нечего считать" text="За отчётный период нет поступлений с датой или расходов." />
            ) : (
              <div className="adm-table-scroll" role="region" aria-label="Итоги по месяцам" tabIndex={0}>
                <table className="adm-data-table">
                  <thead><tr><th>Месяц</th><th>Получено</th><th>Расходы</th><th>Налог</th><th>Прибыль</th></tr></thead>
                  <tbody>
                    {byMonth.map(([month, data]) => {
                      const { profit, tax } = profitByCurrency(data.received, data.spent, Number(settings.tax_rate) || 0);
                      return (
                        <tr key={month}>
                          <td>{formatMonthLabel(month)}</td>
                          <td>{formatMoney(data.received)}</td>
                          <td>{formatMoney(data.spent)}</td>
                          <td>{formatMoney(tax)}</td>
                          <td className="is-key">{formatMoney(profit)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {byClient.length > 0 && (
            <section className="admin-panel adm-card">
              <header className="adm-card__head">
                <h3 className="admin-card-title">Кто сколько принёс</h3>
                <p className="admin-hint">Фактические поступления за последний год, включая частичные оплаты. Общая история — в карточке клиента.</p>
              </header>
              <ul className="finance__list">
                {byClient.map((row) => (
                  <li key={row.id}>
                    <span className="finance__list-main">{row.name}</span>
                    <strong>{formatMoney(row.money)}</strong>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {/* ---------- Время ---------- */}
      {tab === 'time' && (
        <>
          <section className="admin-panel adm-card">
            <header className="adm-card__head adm-card__head--row">
              <div>
                <h3 className="admin-card-title"><Clock3 aria-hidden="true" /> Часы по клиентам</h3>
                <p className="admin-hint">Ставка в час — единственный способ увидеть, кто платит мало за много вашего времени.</p>
              </div>
              <button type="button" className="admin-button admin-button--primary admin-button--compact" onClick={() => setTimeDraft({
                id: 0, client_id: clients[0]?.id || null, day: today, hours: 1, note: '',
              })}>
                <Plus aria-hidden="true" /> Записать часы
              </button>
            </header>

            {timeDraft && (
              <div className="finance__form">
                <fieldset className="admin-crm-form-grid min-w-0" disabled={busy}>
                  <AdminSelect label="Клиент" value={String(timeDraft.client_id || 0)} options={clientOptions}
                    onValueChange={(value) => setTimeDraft({ ...timeDraft, client_id: Number(value) || null, work_id:null })} />
                  {connectedWorkspace && <AdminSelect label="Проект или услуга" value={String(timeDraft.work_id||0)} options={[{value:'0',label:'Общее по клиенту'},...work.filter(w=>w.client_id===timeDraft.client_id).map(w=>({value:String(w.id),label:w.title}))]} onValueChange={v=>setTimeDraft({...timeDraft,work_id:Number(v)||null})}/>}
                  <label className="admin-field"><span className="admin-label">Дата</span>
                    <input id="admin-fin-time-day" name="timeDay" className="admin-input" type="date" value={timeDraft.day} onChange={(e) => setTimeDraft({ ...timeDraft, day: e.target.value })} />
                  </label>
                  <label className="admin-field"><span className="admin-label">Часов</span>
                    <AdminDecimalInput className="admin-input" value={timeDraft.hours} onValueChange={(hours) => setTimeDraft({ ...timeDraft, hours: hours ?? 0 })} />
                  </label>
                  <label className="admin-field admin-field--wide"><span className="admin-label">Что делали</span>
                    <input id="admin-fin-time-note" name="timeNote" className="admin-input" maxLength={300} value={timeDraft.note} onChange={(e) => setTimeDraft({ ...timeDraft, note: e.target.value })} />
                  </label>
                </fieldset>
                <div className="finance__form-actions">
                  <button type="button" className="admin-button admin-button--primary" disabled={busy || !(timeDraft.hours > 0) || !timeDraft.day} onClick={async () => {
                    const saved = await request({ ...timeDraft, action: 'save_time' }, 'Часы записаны');
                    if (saved) setTimeDraft((current) => current === timeDraft ? null : current);
                  }}>Сохранить</button>
                  <button type="button" className="admin-button admin-button--quiet" onClick={() => setTimeDraft(null)}>Отмена</button>
                </div>
              </div>
            )}

            {hoursByClient.length === 0 ? (
              <AdminBlank inline title="За этот месяц часов не записано" text="Запишите хотя бы приблизительно — даже грубая оценка показывает перекос между клиентами." />
            ) : (
              <div className="adm-table-scroll" role="region" aria-label="Ставка в час по клиентам" tabIndex={0}>
                <table className="adm-data-table">
                  <thead><tr><th>Клиент</th><th className="is-numeric">Часов за месяц</th><th className="is-numeric">Чек</th><th className="is-numeric">Ставка в час</th></tr></thead>
                  <tbody>
                    {hoursByClient.map((row) => (
                      <tr key={row.key}>
                        <td>{row.name}</td>
                        <td className="is-numeric">{row.hours.toLocaleString('ru-RU')}</td>
                        <td className="is-numeric">{row.retainer > 0 ? formatOne(row.retainer, row.currency) : '—'}</td>
                        <td className={`is-numeric ${row.low ? 'is-bad' : row.rate !== null ? 'is-good' : ''}`}>
                          {row.rate !== null ? formatOne(row.rate, row.currency) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {timeEntries.length > 0 && (
            <section className="admin-panel adm-card">
              <header className="adm-card__head"><h3 className="admin-card-title">Последние записи</h3></header>
              <ul className="finance__list">
                {timeEntries.map((entry) => (
                  <li key={entry.id}>
                    <span className="finance__list-day">{entry.day}</span>
                    <span className="finance__list-main">{clientName(entry.client_id)}{entry.note ? ` · ${entry.note}` : ''}</span>
                    <strong>{entry.hours.toLocaleString('ru-RU')} ч</strong>
                    <button type="button" className="admin-icon-button" aria-label="Удалить запись"
                      onClick={() => void (async () => {
                        const confirmed = await confirmAsk({ title: 'Удалить запись часов?', description: 'Восстановить её будет нельзя.', confirmLabel: 'Удалить', tone: 'danger' });
                        if (confirmed) await request({ action: 'delete_time', id: entry.id });
                      })()}>
                      <Trash2 aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
