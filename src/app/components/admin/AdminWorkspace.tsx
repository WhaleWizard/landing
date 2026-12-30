import QuickProject from './workspace/QuickProject';
import { DeskActions } from './workspace/ClientDesk';
import { Awaiting, CampaignSummary, ProjectReport, WaitingButton } from './workspace/ProjectResults';
import { pendingAccess, usableLink } from './workspace/projectInsights';
import { ProjectCampaigns } from './workspace/ProjectCampaigns';
import RemoveCrmRecord from './workspace/RemoveCrmRecord';
import { typographText } from "../../utils/typography";
import {
  useWorkspaceGuard,
  useWorkspaceNavigation,
  type RegisterLeaveGuard,
} from "./workspace/useWorkspaceGuard";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarDays,
  ChevronRight,
  FolderOpen,
  LayoutGrid,
  List,
  Plus,
  Search,
  Settings2,
  Users,
  Wallet,
} from "lucide-react";
import type {
  ClientWork,
  WorkspaceTarget,
} from "../../../../shared/admin-workspace";
import {
  invoiceOutstanding,
  invoiceReceived,
} from "../../../../shared/admin-workspace";
import { AdminButton, AdminSelect } from "./AdminUI";
import { AdminBlank, AdminSectionSkeleton } from "./AdminFeedback";
import { useWorkspace, type WorkspaceStore } from "./workspace/useWorkspace";
import {
  date,
  money,
  MoneyTotal,
  WorkspacePanel,
  WorkspaceStats,
  WORK_STATUS,
  SERVICES,
} from "./workspace/WorkspaceUI";
import { InvoiceTable, TaskList } from "./workspace/WorkspaceTables";
import WorkspaceInvoice from "./workspace/WorkspaceInvoice";
import WorkspaceForms, {
  type WorkspaceFormState,
} from "./workspace/WorkspaceForms";

type Props = {
  password: string;
  target?: WorkspaceTarget | null;
  onNavigate?: (t: WorkspaceTarget) => void;
  onRegisterLeaveGuard?: RegisterLeaveGuard;
};
type Preferences = {
  view: "table" | "cards";
  sort: "attention" | "name" | "due" | "updated";
  status: string;
  query: string;
  compact: boolean;
  columns: string[];
};
const defaults: Preferences = {
  view: "table",
  sort: "attention",
  status: "all",
  query: "",
  compact: false,
  columns: ["service", "due", "money", "status"],
};
const PROJECT_TABS = [
  ["overview", "Обзор"],
  ["tasks", "Задачи"],
  ["money", "Счета и оплаты"],
  ["resources", "Материалы"],
  ["results", "Результаты"],
  ["history", "История"],
] as const;

function projectTab(tab?: string) {
  return PROJECT_TABS.find(([id]) => id === tab)?.[0] || "overview";
}
function readPrefs(): Preferences {
  try {
    return {
      ...defaults,
      ...JSON.parse(localStorage.getItem("ww_workspace_view") || "{}"),
    };
  } catch {
    return defaults;
  }
}
function HistoryWarning({ store }: { store: WorkspaceStore }) {
  return store.historyIncomplete ? <p className="admin-notice" role="status">Показана только часть истории; итоги по историческим данным могут быть неполными.</p> : null;
}
function EmptyState({ store }: { store: WorkspaceStore }) {
  return (
    <AdminBlank
      title={
        store.migration
          ? "Связанные проекты готовы к подключению"
          : "Не удалось загрузить"
      }
      text={store.error}
      actions={
        <AdminButton onClick={() => void store.load()}>Повторить</AdminButton>
      }
    />
  );
}
export default function AdminWorkspace({
  password,
  target,
  onNavigate: navigateExternal,
  onRegisterLeaveGuard,
}: Props) {
  const [paymentDirty, setPaymentDirty] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [reportMonth, setReportMonth] = useState<string>();
  const [invoiceDirty, setInvoiceDirty] = useState(false);
  const beforeNavigate=useWorkspaceNavigation(onRegisterLeaveGuard);
  const openForm=(next:WorkspaceFormState)=>beforeNavigate(()=>{setPaymentDirty(false);setForm(next);});
  const store = useWorkspace(password),
    { data } = store;
  const [selected, setSelected] = useState<number | null>(
      target?.workId || null,
    ),
    [tab, setTab] = useState(() => projectTab(target?.tab)),
    [form, setForm] = useState<WorkspaceFormState | null>(null),
    [invoiceId, setInvoiceId] = useState<number | null>(
      target?.invoiceId || null,
    ),
    [prefs, setPrefs] = useState<Preferences>(readPrefs),
    [settings, setSettings] = useState(false),
    [invoiceMonth, setInvoiceMonth] = useState(
      new Date().toLocaleDateString("sv-SE").slice(0, 7),
    );
  const changePrefs = (p: Partial<Preferences>) =>
    setPrefs((v) => ({ ...v, ...p }));
  const viewRevision = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    viewRevision.current = Symbol();
    return () => { viewRevision.current = null; };
  }, [selected, tab, invoiceId, target?.nonce, target?.workId, target?.invoiceId, target?.tab]);
  useEffect(() => {
    try {
      localStorage.setItem("ww_workspace_view", JSON.stringify(prefs));
    } catch {}
  }, [prefs]);
  useEffect(() => {
    setForm(null);
    setReportMonth(undefined);
    setSelected(target?.workId || null);
    setInvoiceId(target?.invoiceId || null);
    setTab(projectTab(target?.tab));
  }, [target?.nonce, target?.workId, target?.invoiceId, target?.tab]);
  useWorkspaceGuard(Boolean(form) || invoiceDirty || paymentDirty, onRegisterLeaveGuard);

  const matches = useMemo(() => {
    if (!data) return [];
    const query = prefs.query.toLocaleLowerCase("ru");
    const list = data.work.filter(
      (w) =>
        w.kind === "project" &&
        (prefs.status === "all" || w.status === prefs.status) &&
        (!target?.clientId || w.client_id === target.clientId) &&
        `${w.title} ${data.clients.find((c) => c.id === w.client_id)?.name}`
          .toLocaleLowerCase("ru")
          .includes(query),
    );
    const overdue = (w: ClientWork) =>
      data.invoices.some(
        (i) =>
          i.work_id === w.id &&
          invoiceOutstanding(i) > 0 &&
          i.due_at &&
          i.due_at < data.today,
      ) ||
      data.tasks.some(
        (t) =>
          t.work_id === w.id && !t.done && t.due_at && t.due_at < data.today,
      );
    return list.sort((a, b) =>
      prefs.sort === "name"
        ? a.title.localeCompare(b.title, "ru")
        : prefs.sort === "due"
          ? (a.due_at || "9999").localeCompare(b.due_at || "9999")
          : prefs.sort === "updated"
            ? b.updated_at.localeCompare(a.updated_at)
            : Number(overdue(b)) - Number(overdue(a)) ||
              (a.due_at || "9999").localeCompare(b.due_at || "9999"),
    );
  }, [data, prefs, target?.clientId]);
  const access = useMemo(() => data && pendingAccess(data), [data]);
  if (!data || !access)
    return store.loading ? (
      <AdminSectionSkeleton tiles={3} rows={5} />
    ) : (
      <EmptyState store={store} />
    );
  const awaiting = matches.filter(w=>access.projects.has(w.id) || access.clients.has(w.client_id));
  const visible = waiting ? awaiting : matches;
  const scopedClient = data.clients.find((c) => c.id === target?.clientId);
  const work = data.work.find((w) => w.id === selected),
    client = data.clients.find((c) => c.id === work?.client_id),
    invoices = work
      ? data.invoices.filter((i) => i.work_id === work.id)
      : data.invoices.filter((i) => visible.some((w) => w.id === i.work_id)),
    tasks = work ? data.tasks.filter((t) => t.work_id === work.id) : [];
  const resultMonths = work && tab === "results" ? data.months.filter((m) => m.work_id === work.id) : [];
  const onNavigate=(t:WorkspaceTarget)=>navigateExternal?.({...t,returnTo:{section:'projects',workId:work?.id,clientId:target?.clientId,tab,invoiceId:invoiceId||undefined}});
  const open = (id: number) => {
    setForm(null);
    setReportMonth(undefined);
    setPaymentDirty(false);
    setSelected(id);
    setTab("overview");
    setInvoiceId(null);
  };
  const navigate = (t: WorkspaceTarget) => {
    const workId = t.workId;
    if (t.section === "projects" && workId) beforeNavigate(() => {
      open(workId);
      setTab(projectTab(t.tab));
      setInvoiceId(t.invoiceId || null);
    });
    else onNavigate?.(t);
  };
  const invoice = data.invoices.find((i) => i.id === invoiceId);
  const canIssue = work && (work.status === 'active' || work.status === 'completed') && work.amount > 0;
  return (
    <div
      className="ws-root admin-stack admin-stack--lg"
      data-compact={prefs.compact}
    >
      <div className="ws-heading">
        <div>
          {work && (
            <div className="ws-breadcrumb">
              <button
                onClick={() => beforeNavigate(() => {
                  setSelected(null);
                  setPaymentDirty(false);
                  setInvoiceId(null);
                  setForm(null);
                })}
              >
                <ArrowLeft />
                {target?.clientId ? "Проекты клиента" : "Все проекты"}
              </button>
              <button
                onClick={() => beforeNavigate(() =>
                  onNavigate({ section: "clients", clientId: work.client_id })
                )}
              >
                <ChevronRight aria-hidden="true" /> <span>Клиент · {client?.name}</span>
              </button>
            </div>
          )}
          <h2>{work?.title ? typographText(work.title) : scopedClient ? `Проекты · ${scopedClient.name}` : "Проекты"}</h2>
          {work && <p className="admin-meta">
            {work.kind === "service" ? "Разовая услуга" : "Проект"} · {WORK_STATUS[work.status]}
          </p>}
          {!work && target?.clientId && (
            <button type="button" className="ws-text-button" onClick={() => navigateExternal?.({ section: "projects" })}>
              Все проекты
            </button>
          )}
        </div>
        <div className="ws-toolbar">
          {work ? (
            <>
            {client && <DeskActions store={store} clientId={client.id} workId={work.id}
              payment={data.invoices.some(i=>i.client_id===client.id && invoiceOutstanding(i)>0)}
              canRenew={work.billing==='monthly' && work.status==='active' && work.amount>0}
              disabled={!!form || invoiceDirty || paymentDirty} />}
            <AdminButton
              tone="quiet"
              onClick={() => openForm({ kind: "work", work })}
            >
              <Settings2 />
              Настройки
            </AdminButton>
            <RemoveCrmRecord password={password} kind="work" id={work.id}
              disabled={!!form || invoiceDirty || store.busy} onRemoved={() => {
                setPaymentDirty(false); setSelected(null); setInvoiceId(null); setTab("overview");
              }} />
            </>
          ) : (
            <>
              <AdminButton onClick={() => openForm({ kind: "client" })}>
                <Users />
                Новый клиент
              </AdminButton>
              <AdminButton
                tone="primary"
                disabled={!data.clients.length}
                onClick={() => openForm({ kind: "work", client: data.clients.find((entry) => entry.id === target?.clientId) })}
              >
                <Plus />
                Создать проект
              </AdminButton>
            </>
          )}
        </div>
      </div>
      <HistoryWarning store={store} />
      {store.error && (
        <p className="admin-hint" role="alert">
          {store.error}
        </p>
      )}
      {work && (
        <div className="ws-tabs">
          {PROJECT_TABS.map(([id, label]) => (
            <button
              key={id}
              className={tab === id ? "is-active" : ""}
              aria-pressed={tab === id}
              onClick={() => beforeNavigate(() => {
                setForm(null);
                setPaymentDirty(false);
                setTab(id);
                setInvoiceId(null);
              })}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {form && (
        <WorkspaceForms
          key={JSON.stringify(form)}
          form={form}
          data={data}
          store={store}
          onClose={() => setForm(null)}
          onSaved={(r) => {
            if (form.kind === "work" && r.id) open(Number(r.id));
          }}
        />
      )}
      {invoice ? (
        <WorkspaceInvoice
          key={invoice.id}
          invoice={invoice}
          store={store}
          onDirtyChange={setInvoiceDirty}
          onClose={() => setInvoiceId(null)}
          onNavigate={navigate}
        />
      ) : !work ? (
        <>
          <WorkspaceStats invoices={invoices} today={data.today} />
          <div className="admin-panel ws-filter-panel">
            <div className="ws-toolbar">
              <label className="ws-search">
                <Search />
                <input
                  id="admin-ws-search"
                  name="workspaceSearch"
                  aria-label="Поиск проекта или клиента"
                  placeholder="Проект или клиент"
                  value={prefs.query}
                  onChange={(e) => changePrefs({ query: e.target.value })}
                />
              </label>
              <AdminSelect
                ariaLabel="Состояние проектов"
                value={prefs.status}
                options={[
                  { value: "all", label: "Все состояния" },
                  ...Object.entries(WORK_STATUS).map(([value, label]) => ({
                    value,
                    label,
                  })),
                ]}
                onValueChange={(status) => changePrefs({ status })}
              />
              <AdminSelect
                ariaLabel="Сортировка проектов"
                value={prefs.sort}
                options={[
                  { value: "attention", label: "Сначала требуют внимания" },
                  { value: "due", label: "По ближайшему сроку" },
                  { value: "name", label: "По названию" },
                  { value: "updated", label: "Недавно изменённые" },
                ]}
                onValueChange={(sort) =>
                  changePrefs({ sort: sort as Preferences["sort"] })
                }
              />
              <div className="ws-view-switch">
                <AdminButton
                  aria-label="Таблица проектов"
                  aria-pressed={prefs.view === "table"}
                  onClick={() => changePrefs({ view: "table" })}
                >
                  <List />
                </AdminButton>
                <AdminButton
                  aria-label="Карточки проектов"
                  aria-pressed={prefs.view === "cards"}
                  onClick={() => changePrefs({ view: "cards" })}
                >
                  <LayoutGrid />
                </AdminButton>
                <AdminButton
                  aria-label="Настроить отображение"
                  aria-expanded={settings}
                  onClick={() => setSettings(!settings)}
                >
                  <Settings2 />
                </AdminButton>
              </div>
            </div>
            <div className="pi-filter">
              <WaitingButton pressed={waiting} toggle={()=>setWaiting(v=>!v)} count={awaiting.length}/>
              {visible.length > 0 && <CampaignSummary work={visible} months={data.months} open={(id,month)=>beforeNavigate(()=>{
                open(id); setReportMonth(month); setTab("results");
              })}/>}
            </div>
            {settings && (
              <div className="ws-display-options">
                <label>
                  <input
                    id="admin-ws-compact"
                    name="workspaceCompact"
                    checked={prefs.compact}
                    type="checkbox"
                    onChange={(e) => changePrefs({ compact: e.target.checked })}
                  />
                  Компактные строки
                </label>
                {[
                  ["service", "Услуга"],
                  ["due", "Срок"],
                  ["money", "Оплаты"],
                  ["status", "Состояние"],
                ].map(([key, label]) => (
                  <label key={key}>
                    <input
                      id={`admin-ws-col-${key}`}
                      name={`workspaceCol_${key}`}
                      checked={prefs.columns.includes(key)}
                      type="checkbox"
                      onChange={(e) =>
                        changePrefs({
                          columns: e.target.checked
                            ? [...prefs.columns, key]
                            : prefs.columns.filter((c) => c !== key),
                        })
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>
            )}
          </div>
          {!visible.length ? (
            <AdminBlank
              title={waiting ? "Нет ожидаемых доступов" : "Проектов по этим условиям нет"}
              text={waiting ? "Снимите фильтр «Ждём доступы», чтобы увидеть остальные проекты." : "Создайте проект или&nbsp;измените фильтр. Разовые консультации находятся в&nbsp;карточках&nbsp;клиентов."}
            />
          ) : prefs.view === "cards" ? (
            <div className="ws-project-grid">
              {visible.map((w) => {
                const inv = data.invoices.filter((i) => i.work_id === w.id),
                  ts = data.tasks.filter((t) => t.work_id === w.id);
                return (
                  <button
                    type="button"
                    className="admin-panel ws-project-card"
                    key={w.id}
                    onClick={() => beforeNavigate(()=>open(w.id))}
                  >
                    <span className="ws-project-card__top">
                      <span className="ws-project-icon">
                        <FolderOpen />
                      </span>
                      <span className="ws-badge">{WORK_STATUS[w.status]}</span>
                      <ArrowUpRight />
                    </span>
                    <span className="admin-meta">
                      {data.clients.find((c) => c.id === w.client_id)?.name}
                    </span>
                    <span className="ws-project-card__title">{w.title}</span>
                    {waiting && <Awaiting work={w} client={data.clients.find(c=>c.id===w.client_id)} access={access}/>}
                    <span className="ws-project-card__stats">
                      <span className="block">
                        <span className="admin-meta">К оплате</span>
                        <MoneyTotal
                          items={inv.map((i) => ({
                            currency: i.currency,
                            amount: invoiceOutstanding(i),
                          }))}
                        />
                      </span>
                      <span className="block">
                        <span className="admin-meta">Задачи</span>
                        <strong>
                          {ts.filter((t) => t.done).length} / {ts.length}
                        </strong>
                      </span>
                    </span>
                    <span className="ws-progress">
                      <span
                        style={{
                          width: `${ts.length ? (ts.filter((t) => t.done).length / ts.length) * 100 : 0}%`,
                        }}
                      />
                    </span>
                    <span className="admin-meta">
                      <CalendarDays />
                      {date(w.due_at)}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div
              className="admin-panel adm-table-scroll ws-table"
              role="region"
              aria-label="Проекты"
              tabIndex={0}
            >
              <table className="adm-data-table">
                <thead>
                  <tr>
                    <th>Клиент / проект</th>
                    {prefs.columns.includes("service") && <th>Услуга</th>}
                    {prefs.columns.includes("due") && <th>Ближайший срок</th>}
                    {prefs.columns.includes("money") && (
                      <th className="is-numeric">К оплате</th>
                    )}
                    {prefs.columns.includes("status") && <th>Состояние</th>}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {visible.map((w) => (
                    <tr key={w.id}>
                      <td>
                        <button
                          className="ws-text-button"
                          onClick={() => beforeNavigate(()=>open(w.id))}
                        >
                          {w.title}
                        </button>
                        <span className="admin-meta ws-cell-note">
                          {data.clients.find((c) => c.id === w.client_id)?.name}
                        </span>
                        {waiting && <Awaiting work={w} client={data.clients.find(c=>c.id===w.client_id)} access={access}/>}
                      </td>
                      {prefs.columns.includes("service") && (
                        <td>{SERVICES.find(s=>s.value===w.service)?.label || w.service}</td>
                      )}
                      {prefs.columns.includes("due") && (
                        <td className="ws-nowrap">{date(w.due_at)}</td>
                      )}
                      {prefs.columns.includes("money") && (
                        <td className="is-numeric">
                          <MoneyTotal
                            items={data.invoices
                              .filter((i) => i.work_id === w.id)
                              .map((i) => ({
                                currency: i.currency,
                                amount: invoiceOutstanding(i),
                              }))}
                          />
                        </td>
                      )}
                      {prefs.columns.includes("status") && (
                        <td>
                          <span className="ws-badge">
                            {WORK_STATUS[w.status]}
                          </span>
                        </td>
                      )}
                      <td>
                        <AdminButton
                          tone="quiet"
                          compact
                          aria-label={`Открыть ${w.title}`}
                          onClick={() => beforeNavigate(()=>open(w.id))}
                        >
                          <ArrowUpRight />
                        </AdminButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <>
          {client && !form && (tab === "overview" || tab === "money") &&
            <QuickProject key={work.id} store={store} client={client} project={work} onDirty={setPaymentDirty} />}
          {tab === "overview" && (
            <>
              <WorkspaceStats invoices={invoices} today={data.today} />
              <div className="ws-two-col">
                <div className="ws-stack">
                  <WorkspacePanel
                    title="Ближайшие дела"
                    action={
                      <AdminButton
                        compact
                        onClick={() => openForm({ kind: "task", work })}
                      >
                        <Plus />
                        Задача
                      </AdminButton>
                    }
                  >
                    <TaskList
                      tasks={tasks.filter((t) => !t.done).slice(0, 5)}
                      data={data}
                      store={store}
                      onNavigate={navigate}
                    />
                  </WorkspacePanel>
                  <WorkspacePanel title="Что входит в работу">
                    <p className="ws-long-text">
                      {work.scope || "Границы работы пока не описаны."}
                    </p>
                    <div className="ws-detail-line">
                      <span className="admin-meta">Стоимость услуг</span>
                      <strong>
                        {money(work.amount, work.currency)}
                        {work.billing === "monthly" ? " / месяц" : " · разово"}
                      </strong>
                    </div>
                  </WorkspacePanel>
                </div>
                <div className="ws-stack">
                  <WorkspacePanel
                    title="Клиент"
                    action={
                      <AdminButton
                        compact
                        tone="quiet"
                        aria-label="Открыть карточку клиента"
                        onClick={() =>
                          onNavigate?.({
                            section: "clients",
                            clientId: work.client_id,
                          })
                        }
                      >
                        <ArrowUpRight />
                      </AdminButton>
                    }
                  >
                    <h3>{client?.name}</h3>
                    {(client?.contact_method || client?.contact_value) && (
                      <p className="admin-meta">{client.contact_method} {client.contact_value}</p>
                    )}
                    {client?.needs && <p className="ws-long-text">{client.needs}</p>}
                    {data.work
                      .filter(
                        (w) =>
                          w.client_id === work.client_id && w.id !== work.id,
                      )
                      .map((w) => (
                        <button
                          key={w.id}
                          className="ws-linked-row"
                          onClick={() => beforeNavigate(()=>open(w.id))}
                        >
                          {w.title}
                          <ArrowUpRight />
                        </button>
                      ))}
                  </WorkspacePanel>
                  <WorkspacePanel
                    title="Оплаты"
                    action={
                      <AdminButton
                        compact
                        tone="quiet"
                        onClick={() => beforeNavigate(()=>{setForm(null);setTab("money");})}
                      >
                        Все счета
                      </AdminButton>
                    }
                  >
                    {invoices
                      .filter((i) => invoiceOutstanding(i) > 0)
                      .map((i) => (
                        <button
                          className="ws-linked-row"
                          key={i.id}
                          onClick={() => setInvoiceId(i.id)}
                        >
                          <span>
                            Счёт {i.number || `№ ${i.id}`}
                            <small>{date(i.due_at)}</small>
                          </span>
                          <strong>
                            {money(invoiceOutstanding(i), i.currency)}
                          </strong>
                        </button>
                      ))}
                    {!invoices.some((i) => invoiceOutstanding(i) > 0) && (
                      <p className="admin-meta">
                        Открытых долгов по проекту нет.
                      </p>
                    )}
                  </WorkspacePanel>
                </div>
              </div>
            </>
          )}
          {tab === "tasks" && (
            <WorkspacePanel
              title="Задачи проекта"
              action={
                <AdminButton onClick={() => openForm({ kind: "task", work })}>
                  <Plus />
                  Добавить
                </AdminButton>
              }
            >
              <TaskList
                tasks={tasks}
                data={data}
                store={store}
                onNavigate={navigate}
              />
            </WorkspacePanel>
          )}
          {tab === "money" && (
            <>
              <WorkspaceStats invoices={invoices} today={data.today} />
              <div className="ws-toolbar">
                {work.billing === "monthly" && (
                  <input
                    id="admin-ws-invoice-month"
                    name="invoiceMonth"
                    className="admin-input"
                    aria-label="Месяц счёта"
                    value={invoiceMonth}
                    onChange={(e) => setInvoiceMonth(e.target.value)}
                  />
                )}
                <AdminButton
                  tone="primary"
                  disabled={store.busy || !canIssue}
                  onClick={async () => {
                    const revision = viewRevision.current;
                    const result = await store.mutate(
                      {
                        action: "issue_work",
                        work_id: work.id,
                        period: invoiceMonth,
                      },
                      "Черновик счёта готов",
                    );
                    if (result?.id && revision === viewRevision.current) setInvoiceId(Number(result.id));
                  }}
                >
                  <Plus />
                  Подготовить счёт
                  {work.billing === "monthly" ? ` за ${invoiceMonth}` : ""}
                </AdminButton>
                {!canIssue && (
                  <p className="admin-hint">
                    Для счёта укажите стоимость и статус «В работе» или «Завершено».{' '}
                    <button type="button" className="ws-text-button" onClick={() => openForm({ kind: 'work', work })}>
                      Настройки проекта
                    </button>
                  </p>
                )}
                <AdminButton
                  tone="quiet"
                  onClick={() =>
                    onNavigate?.({
                      section: "finance",
                      workId: work.id,
                      clientId: work.client_id,
                    })
                  }
                >
                  <Wallet />В общих финансах
                </AdminButton>
              </div>
              <InvoiceTable
                invoices={invoices}
                data={data}
                onOpen={setInvoiceId}
                onNavigate={navigate}
              />
            </>
          )}
          {tab === "money" && <WorkspacePanel title="Время по проекту" action={<AdminButton onClick={()=>onNavigate({section:'finance',tab:'time',workId:work.id,clientId:work.client_id})}>Записать часы</AdminButton>}><div className="ws-rows">{data.times?.filter(t=>t.work_id===work.id).map(t=><div className="ws-row" key={t.id}><span className="ws-grow"><strong>{t.note||'Работа над проектом'}</strong><span className="admin-meta">{date(t.day)}</span></span><strong className="ws-nowrap">{t.hours} ч</strong></div>)}</div><p className="admin-meta">Общее время без проекта остаётся в Финансах. Записи здесь и там — одни и те же.</p></WorkspacePanel>}
          {tab === "resources" && (
            <>
              <WorkspacePanel
                title="Материалы, доступы и заметки"
                action={
                  <AdminButton
                    onClick={() => openForm({ kind: "resource", work })}
                  >
                    <Plus />
                    Добавить
                  </AdminButton>
                }
              >
                <div className="ws-rows">
                  {data.resources
                    .filter((r) => r.work_id === work.id)
                    .map((r) => (
                      <div className="ws-row" key={r.id}>
                        <div className="ws-grow">
                          <strong>{r.title}</strong>
                          {r.kind === "access" && (
                            <span className="ws-badge">
                              {r.state === "granted"
                                ? "Доступ предоставлен"
                                : r.state === "revoked"
                                  ? "Отозван"
                                  : "Ожидается"}
                            </span>
                          )}
                          <p className="admin-meta ws-long-text">{r.body}</p>
                          {r.url && (
                            <a
                              href={r.url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Открыть документ <ArrowUpRight />
                            </a>
                          )}
                        </div>
                        <AdminButton
                          compact
                          tone="quiet"
                          onClick={() =>
                            openForm({ kind: "resource", work, resource: r })
                          }
                        >
                          Изменить
                        </AdminButton>
                      </div>
                    ))}
                  {!data.resources.some((r) => r.work_id === work.id) && (
                    <p className="admin-meta">
                      Прикрепите ссылку на документ, доступ или заметку. Пароли
                      здесь не хранятся.
                    </p>
                  )}
                </div>
              </WorkspacePanel>
              <WorkspacePanel title="Общее по клиенту">
                <p className="admin-meta">
                  Договоры и общие доступы остаются в карточке клиента и не
                  копируются в каждый проект.
                </p>
                <div className="ws-toolbar">
                  <AdminButton
                    onClick={() =>
                      onNavigate?.({
                        section: "clients",
                        clientId: work.client_id,
                      })
                    }
                  >
                    Открыть клиента
                  </AdminButton>
                  <AdminButton
                    onClick={() =>
                      onNavigate?.({
                        section: "media",
                        folder: work.media_folder || client?.media_folder || "",
                      })
                    }
                  >
                    Медиатека проекта
                  </AdminButton>
                </div>
              </WorkspacePanel>
            </>
          )}
          {tab === "results" && !form && <ProjectCampaigns key={work.id} workId={work.id} password={password}/>}
          {tab === "results" && (form?.kind !== "month" || resultMonths.length > 0) && (
            <WorkspacePanel
              title="Результаты по месяцам"
              className="ws-results"
              action={form?.kind !== "month" &&
                <AdminButton onClick={() => openForm({ kind: "month", work })}>
                  <Plus />
                  Добавить месяц
                </AdminButton>
              }
            >
              {resultMonths.length > 0 && <ProjectReport key={work.id} months={resultMonths} initial={reportMonth}/>}
              {resultMonths.length === 0 ? (
                <div className="ws-results__empty">
                  <CalendarDays aria-hidden="true" />
                  <div>
                    <strong>В проекте пока нет результатов</strong>
                    <p className="admin-meta">Добавьте месяц, чтобы отслеживать расходы на рекламу, заявки и продажи.</p>
                  </div>
                </div>
              ) : (
                <div
                  className="adm-table-scroll ws-table monthly-table"
                  role="region"
                  aria-label="Результаты проекта"
                  tabIndex={0}
                >
                  <table className="adm-data-table">
                    <thead>
                      <tr>
                        <th>Месяц</th>
                        <th className="is-numeric">Расход</th>
                        <th className="is-numeric">Заявки</th>
                        <th className="is-numeric">Цена заявки</th>
                        <th className="is-numeric">Продажи</th>
                        <th className="is-numeric">Выручка</th>
                        <th>Отчёт</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {resultMonths.map((m) => (
                        <tr key={m.month}>
                          <td>{m.month}</td>
                          <td className="is-numeric">
                            {m.spend === null
                              ? "—"
                              : money(m.spend, m.currency)}
                          </td>
                          <td className="is-numeric">{m.leads ?? "—"}</td>
                          <td className="is-numeric">
                            {m.spend !== null && m.leads
                              ? money(m.spend / m.leads, m.currency)
                              : "—"}
                          </td>
                          <td className="is-numeric">{m.sales ?? "—"}</td>
                          <td className="is-numeric">
                            {m.revenue === null
                              ? "—"
                              : money(m.revenue, m.currency)}
                          </td>
                          <td>
                            {m.report_sent_at
                              ? date(m.report_sent_at)
                              : "Не отправлен"}
                            {usableLink(m.report_url) && <a className="ws-cell-note ws-text-button" href={m.report_url} target="_blank" rel="noopener noreferrer">Открыть отчёт</a>}
                          </td>
                          <td>
                            <AdminButton
                              compact
                              tone="quiet"
                              onClick={() =>
                                openForm({ kind: "month", work, month: m })
                              }
                            >
                              Изменить
                            </AdminButton>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {data.common?.months.some((month) => month.client_id === work.client_id) && (
                <p className="admin-meta ws-results__note">
                  Общие результаты за месяц смотрите в карточке клиента на вкладке «Отчёты».
                </p>
              )}
            </WorkspacePanel>
          )}
          {tab === "history" && (
            <WorkspacePanel title="История работы">
              <div className="ws-timeline">
                {data.activity
                  .filter((a) => a.work_id === work.id)
                  .map((a) => (
                    <div key={a.id}>
                      <span className="admin-meta">{date(a.created_at)}</span>
                      <p>{a.text}</p>
                    </div>
                  ))}
                {invoices.flatMap((i) =>
                  (i.payments || []).map((p) => (
                    <div key={`p${p.id}`}>
                      <span className="admin-meta">
                        {p.paid_on ? date(p.paid_on) : "Дата неизвестна"}
                      </span>
                      <p>
                        {p.voided_at ? "Отменена отметка" : "Получено"}{" "}
                        {money(p.amount_cents / 100, i.currency)} · счёт{" "}
                        {i.number || i.id}
                      </p>
                    </div>
                  )),
                )}
              </div>
            </WorkspacePanel>
          )}
        </>
      )}
    </div>
  );
}

export function WorkspaceClient({
  password,
  clientId,
  initialInvoiceId,
  onRemoved,
  onNavigate: navigateExternal,
  onEdit,
  onCreateCase,
  onRegisterLeaveGuard,
}: {
  password: string;
  clientId: number;
  initialInvoiceId?: number;
  onRemoved?: () => void;
  onRegisterLeaveGuard?: RegisterLeaveGuard;
  onNavigate?: (t: WorkspaceTarget) => void;
  onEdit?: () => void;
  /** «Собрать кейс» прямо из обзора клиента (FX-02). */
  onCreateCase?: () => void;
}) {
  const [paymentDirty, setPaymentDirty] = useState(false);
  const [invoiceDirty, setInvoiceDirty] = useState(false);
  const beforeNavigate=useWorkspaceNavigation(onRegisterLeaveGuard);
  const openForm=(next:WorkspaceFormState)=>beforeNavigate(()=>{setPaymentDirty(false);setForm(next);});
  const store = useWorkspace(password),
    { data } = store;
  const [form, setForm] = useState<WorkspaceFormState | null>(null),
    [invoiceId, setInvoiceId] = useState<number | null>(initialInvoiceId ?? null);
  useWorkspaceGuard(Boolean(form) || invoiceDirty || paymentDirty, onRegisterLeaveGuard);
  const onNavigate=(t:WorkspaceTarget)=>navigateExternal?.({...t,returnTo:{section:'clients',clientId,invoiceId:invoiceId ?? undefined}});
  if (!data)
    return store.loading ? (
      <AdminSectionSkeleton tiles={3} rows={3} />
    ) : (
      <EmptyState store={store} />
    );
  const client = data.clients.find((c) => c.id === clientId);
  if (!client) return <AdminBlank title="Клиент не найден" />;
  const work = data.work.filter((w) => w.client_id === clientId),
    invoices = data.invoices.filter((i) => i.client_id === clientId),
    invoice = invoices.find((i) => i.id === invoiceId);
  return (
    <div className="ws-root ws-stack">
      <HistoryWarning store={store} />
      {store.error && <div className="admin-notice" role="alert">{store.error} <AdminButton onClick={()=>void store.load()}>Обновить данные</AdminButton></div>}
      <div className="ws-heading">
        <div>
          <h2>{client.name}</h2>
          <p className="admin-meta">
            {client.contact_method} {client.contact_value}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <DeskActions store={store} clientId={client.id} label="Сводка и история"
            payment={invoices.some(i=>invoiceOutstanding(i)>0)} disabled={!!form || invoiceDirty || paymentDirty}/>
          {/* Кнопка была только в полной карточке, на шаг глубже обзора (FX-02). */}
          {onCreateCase && <AdminButton tone="quiet" onClick={()=>beforeNavigate(()=>onCreateCase())}>Собрать кейс</AdminButton>}
          <AdminButton onClick={()=>beforeNavigate(()=>onEdit?.())}>Карточка и договор</AdminButton>
          {onRemoved && <RemoveCrmRecord password={password} kind="client" id={clientId} disabled={!!form || invoiceDirty || store.busy} onRemoved={onRemoved} />}
        </div>
      </div>
      {form && (
        <WorkspaceForms
          form={form}
          key={JSON.stringify(form)}
          data={data}
          store={store}
          onClose={() => setForm(null)}
        />
      )}
      {invoice ? (
        <WorkspaceInvoice
          key={invoice.id}
          invoice={invoice}
          store={store}
          onDirtyChange={setInvoiceDirty}
          onClose={() => setInvoiceId(null)}
          onNavigate={onNavigate}
        />
      ) : (
        <>
          {!form && <QuickProject store={store} client={client} onDirty={setPaymentDirty} />}
          <WorkspaceStats invoices={invoices} today={data.today} client />
          <div className="ws-two-col">
            <div className="ws-stack">
              <WorkspacePanel
                title="Что нужно клиенту"
                action={
                  <AdminButton
                    compact
                    tone="quiet"
                    onClick={() => openForm({ kind: "profile", client })}
                  >
                    Изменить
                  </AdminButton>
                }
              >
                <p className="ws-long-text">
                  {client.needs || "Запишите задачу, с которой пришёл клиент."}
                </p>
                {client.interests && (
                  <p className="admin-meta ws-long-text">
                    Интересуют: {client.interests}
                  </p>
                )}
              </WorkspacePanel>
              <WorkspacePanel
                title="Проекты и услуги"
                action={
                  <AdminButton
                    compact
                    onClick={() =>
                      openForm({ kind: "work", client, workKind: "service" })
                    }
                  >
                    <Plus />
                    Услуга
                  </AdminButton>
                }
              >
                {work.map((w) => (
                  <button
                    className="ws-linked-row"
                    key={w.id}
                    onClick={() =>
                      onNavigate?.({ section: "projects", workId: w.id })
                    }
                  >
                    <span>
                      <strong>{w.title}</strong>
                      <small>
                        {WORK_STATUS[w.status]} · {money(w.amount, w.currency)}
                        {w.billing === "monthly" ? " / месяц" : " · разово"}
                      </small>
                    </span>
                    <ArrowUpRight />
                  </button>
                ))}
                {invoices
                  .filter((i) => !i.work_id && i.kind !== "retainer")
                  .map((i) => (
                    <button
                      className="ws-linked-row"
                      key={`i${i.id}`}
                      onClick={() => setInvoiceId(i.id)}
                    >
                      <span>
                        {i.kind === "consultation"
                          ? "Консультация"
                          : i.kind === "audit"
                            ? "Аудит"
                            : i.kind === "setup"
                              ? "Настройка"
                              : i.note || "Разовая услуга"}
                        <small>
                          {/* Примечание — в подписи, только если оно не стало
                              заголовком строки и не пустое (CL-39): иначе выходило
                              «· получено 0 $» или примечание дважды. */}
                          {[
                            ["consultation", "audit", "setup"].includes(i.kind || "") ? i.note : "",
                            `получено ${money(invoiceReceived(i), i.currency)}`,
                          ].filter(Boolean).join(" · ")}
                        </small>
                      </span>
                      <ArrowUpRight />
                    </button>
                  ))}
                <AdminButton
                  tone="quiet"
                  onClick={() =>
                    openForm({ kind: "work", client, workKind: "project" })
                  }
                >
                  Добавить проект
                </AdminButton>
              </WorkspacePanel>
              <WorkspacePanel
                title="Следующие шаги"
                action={
                  <AdminButton
                    compact
                    onClick={() => openForm({ kind: "task", client })}
                  >
                    <Plus />
                    Задача
                  </AdminButton>
                }
              >
                <TaskList
                  tasks={data.tasks.filter((t) => t.client_id === clientId)}
                  data={data}
                  store={store}
                  onNavigate={onNavigate}
                />
                {client.next_touch_text && (
                  <p className="admin-meta">
                    Следующее касание: {client.next_touch_text} ·{" "}
                    {date(client.next_touch_at)}
                  </p>
                )}
                {data.common?.crmTasks
                  .filter(
                    (t) => t.lead_id === client.lead_id && t.status === "open",
                  )
                  .map((t) => (
                    <button
                      className="ws-linked-row"
                      key={`crm${t.id}`}
                      onClick={() =>
                        onNavigate?.({
                          section: "leads",
                          leadId: client.lead_id!,
                        })
                      }
                    >
                      <span>
                        {t.title}
                        <small>Задача CRM · {date(t.due_at)}</small>
                      </span>
                      <ArrowUpRight />
                    </button>
                  ))}
              </WorkspacePanel>
            </div>
            <div className="ws-stack">
              <WorkspacePanel
                title="Счета и оплаты"
                action={
                  <AdminButton
                    compact
                    tone="quiet"
                    onClick={() =>
                      onNavigate?.({ section: "finance", clientId })
                    }
                  >
                    В финансах
                  </AdminButton>
                }
              >
                {invoices.map((i) => (
                  <button
                    className="ws-linked-row"
                    key={i.id}
                    onClick={() => setInvoiceId(i.id)}
                  >
                    <span>
                      Счёт {i.number || `№ ${i.id}`}
                      <small>
                        Получено {money(invoiceReceived(i), i.currency)} из{" "}
                        {money(i.amount, i.currency)}
                      </small>
                    </span>
                    <ArrowUpRight />
                  </button>
                ))}
                {!invoices.length && (
                  <p className="admin-meta">Счетов пока нет.</p>
                )}
              </WorkspacePanel>
              <WorkspacePanel title="Материалы и доступы">
                {client.contract_file_url && (
                  <a
                    href={client.contract_file_url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Открыть договор
                  </a>
                )}
                {data.common?.access
                  .filter((a) => a.client_id === clientId)
                  .map((a) => (
                    <div className="ws-row" key={a.id}>
                      <span>{a.name}</span>
                      <span className="ws-badge">
                        {a.status === "granted"
                          ? "Получен"
                          : a.status === "revoked"
                            ? "Отозван"
                            : "Ожидается"}
                      </span>
                    </div>
                  ))}
                <AdminButton
                  tone="quiet"
                  onClick={() =>
                    onNavigate?.({
                      section: "media",
                      folder: client.media_folder,
                    })
                  }
                >
                  Медиатека клиента
                </AdminButton>
                {data.common?.notes
                  .filter((n) => n.client_id === clientId)
                  .map((n) => (
                    <p className="ws-note" key={n.id}>
                      {n.body}
                    </p>
                  ))}
              </WorkspacePanel>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
