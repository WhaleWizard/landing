import { MonthlyResultsFields } from "../MonthlyResultsFields";
import { useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, Layers } from "lucide-react";
import { confirmAsk } from "../AdminFeedback";
import { RegionDraft } from "./RegionDraft";
import type {
  ClientWork,
  WorkClient,
  WorkMonth,
  WorkResource,
  WorkTask,
  WorkspaceData,
} from "../../../../../shared/admin-workspace";
import { AdminButton, AdminDecimalInput, AdminSelect } from "../AdminUI";
import type { WorkspaceStore } from "./useWorkspace";
import { SERVICES, WORK_STATUS, WorkspacePanel } from "./WorkspaceUI";
import { useWorkspaceGuard } from './useWorkspaceGuard';

const packages = [
  { title: "Ведение Google Ads", service: "google", billing: "monthly", scope: "Подбор запросов, проверка конверсий, оптимизация кампаний и отчёт за месяц." },
  { title: "Ведение Meta Ads", service: "meta", billing: "monthly", scope: "Подбор аудиторий, тестирование объявлений, оптимизация кампаний и отчёт за месяц." },
  { title: "Продвижение приложения", service: "meta-apps", billing: "monthly", scope: "Проверка событий приложения, запуск и оптимизация рекламы в Meta, отчёт за месяц." },
  { title: "Аудит рекламы", service: "audit", billing: "one_off", scope: "Проверка кампаний, конверсий и расходов. Рекомендации по приоритету." },
] as const;

type FormKind = "work" | "task" | "profile" | "resource" | "month" | "client";
export interface WorkspaceFormState {
  kind: FormKind;
  work?: ClientWork;
  client?: WorkClient;
  resource?: WorkResource;
  month?: WorkMonth;
  task?: WorkTask;
  workKind?: "project" | "service";
}
export default function WorkspaceForms({
  form,
  data,
  store,
  onClose,
  onSaved,
}: {
  form: WorkspaceFormState;
  data: WorkspaceData;
  store: WorkspaceStore;
  onClose: () => void;
  onSaved?: (result: Record<string, unknown>) => void;
}) {
  const { kind, work, client } = form;
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const [v, setV] = useState<Record<string, unknown>>(() =>
    kind === "work"
      ? {
          client_id: work?.client_id || client?.id || data.clients[0]?.id || "",
          kind: work?.kind || form.workKind || "project",
          title: "",
          service: form.workKind === "service" ? "consultation" : "google",
          status: "proposed",
          billing: form.workKind === "service" ? "one_off" : "monthly",
          amount: 0,
          currency: "USD",
          billing_day: 1,
          scope: "",
          ...work,
        }
      : kind === "profile"
        ? { ...client }
        : kind === "resource"
          ? {
              work_id: work?.id,
              kind: "link",
              state: "waiting",
              title: "",
              url: "",
              body: "",
              ...form.resource,
            }
          : kind === "month"
            ? {
                work_id: work?.id,
                month: data.today.slice(0, 7),
                currency: "USD",
                spend: null,
                leads: null,
                sales: null,
                revenue: null,
                ...form.month,
              }
            : kind === "task"
              ? {
                  client_id: client?.id || work?.client_id,
                  work_id: work?.id || null,
                  title: "",
                  due_at: data.today,
                  note: "",
                  ...form.task,
                }
              : {
                  name: "",
                  contact_method: "telegram",
                  contact_value: "",
                  relationship_type: "one_off",
                },
  );
  const initialJson = useRef(JSON.stringify(v));
  const [geoDirty, setGeoDirty] = useState(false);
  const dirty = geoDirty || JSON.stringify(v) !== initialJson.current;
  useWorkspaceGuard(dirty);
  const applyPackage = async (draft: typeof packages[number]) => {
    if ((v.title || v.scope || v.service !== "google" || v.billing !== "monthly") &&
      !await confirmAsk({
        title: "Заменить условия проекта?",
        description: "Обновятся название, услуга, периодичность оплаты и состав работ. Цена и сроки останутся прежними.",
        confirmLabel: "Применить пакет",
      })) return;
    if (active.current) setV(previous => ({ ...previous, ...draft }));
  };
  const set = (k: string, val: unknown) =>
    setV((p) => ({
      ...p,
      [k]: val,
      ...(k === "kind" && val === "service" ? { billing: "one_off", service:"consultation" } : {}),
    }));
  const input = (
    key: string,
    label: string,
    type = "text",
    wide = false,
    required = false,
    placeholder?: string,
  ) => (
    <label className={`admin-field ${wide ? "ws-span" : ""}`}>
      <span className="admin-label">{label}</span>
      <input
        id={`ws-form-${key}`}
        name={key}
        className="admin-input"
        type={type}
        value={String(v[key] ?? "")}
        placeholder={placeholder}
        required={required}
        disabled={store.busy || (key === 'month' && Boolean(form.month))}
        min={key === 'billing_day' ? 1 : undefined}
        max={key === 'billing_day' ? 28 : key === 'report_sent_at' ? data.today : undefined}
        maxLength={type === "text" ? 200 : undefined}
        onChange={(e) => set(key, e.target.value)}
      />
    </label>
  );
  const area = (key: string, label: string, placeholder?: string) => (
    <label className="admin-field ws-span">
      <span className="admin-label">{label}</span>
      <textarea
        id={`ws-form-${key}`}
        name={key}
        className="admin-input"
        rows={placeholder ? 2 : 3}
        placeholder={placeholder}
        maxLength={4000}
        disabled={store.busy}
        value={String(v[key] || "")}
        onChange={(e) => set(key, e.target.value)}
      />
    </label>
  );
  const amount = (key: string, label: string) => (
    <label className="admin-field">
      <span className="admin-label">{label}</span>
      <AdminDecimalInput
        className="admin-input"
        disabled={store.busy}
        value={v[key] === null || v[key] === undefined ? null : Number(v[key])}
        onValueChange={(n) => set(key, n)}
      />
    </label>
  );
  const select = (
    key: string,
    label: string,
    opts: Array<{ value: string; label: string }>,
  ) => (
    <AdminSelect
      label={label}
      value={String(v[key] ?? "")}
      options={opts}
      disabled={store.busy || (key === 'client_id' && Boolean(work || client))}
      onValueChange={(n) => set(key, n)}
    />
  );
  const titles = {
    work: work ? "Настройки работы" : "Новый проект или услуга",
    task: form.task ? "Изменить задачу" : "Новая задача",
    profile: "Потребности клиента",
    resource: "Материалы и доступы",
    month: "Результаты месяца",
    client: "Новый клиент",
  };
  return (
    <WorkspacePanel title={titles[kind]} className="ws-form-panel">
      <form
        className="ws-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (geoDirty || store.busy) return;
          const action = {
            work: "save_work",
            task: "save_task",
            profile: "save_profile",
            resource: "save_resource",
            month: "save_month",
            client: "create_client",
          }[kind];
          const result = await store.mutate({
            ...v,
            action,
            client_id: kind === "profile" ? client?.id : v.client_id,
          });
          if (result && active.current) {
            onSaved?.(result);
            onClose();
          }
        }}
      >
        {kind === "work" && (
          <>
            {select(
              "client_id",
              "Клиент",
              data.clients.map((c) => ({ value: String(c.id), label: c.name })),
            )}
            {!work &&
              select("kind", "Формат", [
                { value: "project", label: "Проект" },
                { value: "service", label: "Разовая услуга" },
              ])}
            {!work && v.kind === "project" && (
              <details className="pi-details pi-packages ws-span">
                <summary><Layers aria-hidden/>Начать с пакета услуг<ChevronDown aria-hidden/></summary>
                <div>
                  <div className="pi-bar">
                    {packages.map(draft =>
                      <AdminButton key={draft.service} type="button" compact disabled={store.busy}
                        onClick={() => void applyPackage(draft)}>{draft.title}</AdminButton>)}
                  </div>
                  <p className="admin-hint">Проверьте состав работ и периодичность оплаты. Цену и сроки укажите сами. Правки останутся в этом проекте.</p>
                </div>
              </details>
            )}
            {input("title", "Название", "text", true, true)}
            {select("service", "Услуга", SERVICES)}
            {select(
              "status",
              "Состояние",
              Object.entries(WORK_STATUS).map(([value, label]) => ({
                value,
                label,
              })),
            )}
            {select(
              "billing",
              "Оплата",
              v.kind === "service"
                ? [{ value: "one_off", label: "Один раз" }]
                : [
                    { value: "monthly", label: "Ежемесячно" },
                    { value: "one_off", label: "Один раз" },
                  ],
            )}
            {amount("amount", `Стоимость, ${v.currency}`)}
            {v.billing === "monthly" &&
              input("billing_day", "День выставления (1–28)", "number")}
            {input("due_at", "Ближайший срок", "date")}
            {area("scope", "Что входит в работу")}
            {input("media_folder", "Папка медиатеки", "text", true)}
          </>
        )}
        {kind === "client" && (
          <>
            {input("name", "Имя / компания", "text", true, true)}
            {select("relationship_type", "Формат сотрудничества", [
              { value: "one_off", label: "Консультация / разовые услуги" },
              { value: "ongoing", label: "Постоянное ведение" },
            ])}
            {input("contact_method", "Способ связи")}
            {input("contact_value", "Контакт", "text", true)}
          </>
        )}
        {kind === "profile" && (
          <>
            {area("needs", "С чем пришёл клиент")}
            {area("interests", "Какие услуги интересуют")}
            {select("relationship_type", "Формат сотрудничества", [
              { value: "one_off", label: "Консультации / разовые услуги" },
              { value: "ongoing", label: "Постоянное ведение" },
            ])}
          </>
        )}
        {kind === "task" && (
          <>
            {input("title", "Что сделать", "text", true, true)}
            {input("due_at", "Срок", "date")}
            {area("note", "Подробности")}
          </>
        )}
        {kind === "resource" && (
          <>
            {select("kind", "Тип", [
              { value: "link", label: "Ссылка" },
              { value: "file", label: "Файл из медиатеки / документ" },
              { value: "access", label: "Доступ без пароля" },
              { value: "note", label: "Заметка" },
            ])}
            {input("title", "Название", "text", false, true)}
            {(v.kind === "file" || v.kind === "link") &&
              input("url", "Ссылка", "text", true, false, "https://... или /uploads/...")}
            {v.kind === "access" &&
              select("state", "Доступ", [
                { value: "waiting", label: "Ожидается" },
                { value: "granted", label: "Предоставлен" },
                { value: "revoked", label: "Отозван" },
              ])}
            {area(
              "body",
              v.kind === "access"
                ? "Примечание — пароли здесь не хранить"
                : "Описание",
            )}
          </>
        )}
        {kind === "month" && (
          <RegionDraft currency={String(v.currency)} values={v} busy={store.busy} dirty={geoDirty}
            onDirty={setGeoDirty} onApply={totals => setV(previous => ({ ...previous, ...totals }))}/>
        )}
        {kind === "month" && (
          <MonthlyResultsFields
            metrics={<>
              {input("month", "Месяц", "month", false, true)}
              {amount("spend", `Расход на рекламу, ${v.currency}`)}
              {amount("leads", "Заявки")}
              {amount("sales", "Продажи")}
              {amount("revenue", `Выручка клиента, ${v.currency}`)}
            </>}
            link={input("report_url", "Ссылка на отчёт · необязательно", "url", false, false, "https://…")}
            sent={input("report_sent_at", "Дата отправки отчёта", "date")}
            note={area("note", "Комментарий к результатам", "Например, с 15-го числа увеличили бюджет и получили больше заявок")}
          />
        )}
        {geoDirty && <p className="ws-span admin-hint">Для сохранения перенесите итог по странам в форму или очистите расчёт.</p>}
        <div className="ws-form-actions">
          <AdminButton type="submit" tone="primary" disabled={store.busy || geoDirty}>
            {store.busy ? "Сохраняю…" : "Сохранить"}
          </AdminButton>
          <AdminButton onClick={onClose} disabled={store.busy}>
            Отмена
          </AdminButton>
        </div>
      </form>
    </WorkspacePanel>
  );
}
