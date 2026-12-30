import { useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { CalendarCheck, Check, Phone, X } from 'lucide-react';
import type { WorkClient, WorkspaceData, WorkspaceTarget } from '../../../../shared/admin-workspace';
import type { ClientWeekEvent } from './clientWeekModel';
import { AdminButton, AdminSelect } from './AdminUI';
import { useWorkspaceGuard } from './workspace/useWorkspaceGuard';
import { formatDayShort, toIsoDate } from './plannerModel';
import { useAutosizeTextarea } from '../hooks/useAutosizeTextarea';

export type EditorStart = {
  kind: 'task' | 'call';
  clientId?: number;
  day: string;
  event?: ClientWeekEvent;
};

export function clientLabel(c: WorkClient) {
  return c.company && c.company.trim().toLowerCase() !== c.name.trim().toLowerCase()
    ? c.name + ' · ' + c.company : c.name;
}

function clientTime(day: string, time: string, offset?: number | null) {
  if (offset == null || !day || !time) return '';
  const instant = new Date(day + 'T' + time);
  if (!Number.isFinite(instant.getTime()) || -instant.getTimezoneOffset() === offset) return '';
  const local = new Date(instant.getTime() + offset * 60_000);
  const localDay = local.toISOString().slice(0, 10);
  return 'У клиента ' + local.toISOString().slice(11, 16) + (localDay !== day
    ? ', ' + formatDayShort(new Date(localDay + 'T12:00:00')) : '');
}

type Props = {
  initial: EditorStart;
  data: WorkspaceData;
  busy: boolean;
  onSave: (payload: Record<string, unknown>, crm: boolean, message: string, day: string, clientId: number) => Promise<boolean>;
  onClose: () => void;
  onNavigate: (target: WorkspaceTarget) => void;
};

export default function ClientWeekEditor({ initial, data, busy, onSave, onClose, onNavigate }: Props) {
  const { event } = initial;
  const [kind, setKind] = useState(initial.kind);
  const [clientId, setClientId] = useState(initial.clientId);
  const [workId, setWorkId] = useState(event?.workId ?? null);
  const [title, setTitle] = useState(event?.title ?? '');
  const [note, setNote] = useState(event?.task?.note ?? '');
  const titleRef = useAutosizeTextarea(title, 1);
  const noteRef = useAutosizeTextarea(note, 2);
  const [day, setDay] = useState(initial.day);
  const [time, setTime] = useState(event?.time ?? '');
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [saving, setSaving] = useState(false);
  const returnFocus = useRef(document.activeElement);
  const call = kind === 'call';
  const crm = Boolean(event?.crm || call);
  const client = data.clients.find(c => c.id === clientId);
  const leadId = client?.active_lead_id;
  const works = data.work.filter(w => w.client_id === clientId);
  const missingLead = crm && client && (!leadId || (event?.crm && leadId !== event.crm.lead_id));
  const caption = call ? (event ? 'Изменить созвон' : 'Новый созвон') : (event ? 'Изменить задачу' : 'Новая задача');
  const origin: WorkspaceTarget | undefined = !event ? undefined
    : event.invoice ? { section: 'finance', invoiceId: event.invoice.id }
    : event.crm ? { section: 'leads', leadId: event.crm.lead_id }
    : workId ? { section: 'projects', workId, clientId, tab: 'tasks' }
    : { section: 'clients', clientId };
  useWorkspaceGuard(dirty || saving);

  function close() {
    if (saving) return;
    if (dirty) setDiscard(true);
    else onClose();
  }
  async function submit() {
    if (!client || busy || saving || missingLead || !title.trim()) return;
    setError('');
    let due: string | null = day || null;
    if (crm) {
      if (event && day === initial.day && time === (event.time ?? '')) {
        due = event.crm?.due_at ?? null;
      } else if (day && time) {
        const value = new Date(day + 'T' + time);
        if (!Number.isFinite(value.getTime()) || toIsoDate(value) !== day ||
          value.toTimeString().slice(0, 5) !== time) {
          setError('Проверьте дату и время в своём часовом поясе.');
          return;
        }
        due = value.toISOString();
      } else if (day || time) {
        setError('Укажите и дату, и время.');
        return;
      }
    }
    const payload = crm ? {
      ...(event?.crm
        ? { action: 'update_task', task_id: event.crm.id, expected_revision: event.crm.revision }
        : { action: 'create_task', kind: 'call' }),
      lead_id: leadId, title: title.trim(), due_at: due,
    } : {
      ...event?.task, action: 'save_task', client_id: client.id, work_id: workId,
      title: title.trim(), due_at: due, note,
    };
    setSaving(true);
    const success = await onSave(payload, crm, call ? 'Созвон сохранён' : 'Задача сохранена', day, client.id);
    if (!success) {
      setError('Изменения не подтверждены. Проверьте данные и повторите сохранение.');
      setSaving(false);
    }
  }

  return <Dialog.Root open onOpenChange={open => { if (!open) close(); }}>
    <Dialog.Portal container={document.querySelector('.admin-root')}>
      <Dialog.Overlay className="orbit-shade cw-shade" />
      <Dialog.Content className="cw-editor" aria-describedby={undefined}
        onCloseAutoFocus={e => { e.preventDefault(); if (returnFocus.current instanceof HTMLElement) returnFocus.current.focus(); }}>
        <div className="cw-editor-heading">
          <Dialog.Title>{caption}</Dialog.Title>
          <button type="button" className="admin-icon-button" aria-label="Закрыть" onClick={close} disabled={saving}><X aria-hidden /></button>
        </div>
        <form onChange={() => setDirty(true)} onSubmit={e => { e.preventDefault(); void submit(); }}>
          {!event && <div className="planner-mode" role="group" aria-label="Что запланировать">
            <button type="button" aria-pressed={!call} onClick={() => { setKind('task'); setError(''); }}><CalendarCheck aria-hidden />Задача</button>
            <button type="button" aria-pressed={call} onClick={() => { setKind('call'); setError(''); }}><Phone aria-hidden />Созвон</button>
          </div>}
          <AdminSelect label="Клиент" value={clientId ? String(clientId) : ''} disabled={!!event || saving}
            placeholder="Выберите клиента" options={data.clients.map(c => ({ value: String(c.id), label: clientLabel(c) }))}
            onValueChange={v => { setClientId(Number(v)); setWorkId(null); setDirty(true); }} />
          {missingLead && <div className="cw-help" role="status">
            Для созвона нужна связанная заявка в CRM. {event ? 'Проверьте связь в карточке клиента.' : 'Этому клиенту можно поставить задачу с датой.'}
          </div>}
          {!crm && (works.length > 0 || workId) && <AdminSelect label="Проект или услуга" value={String(workId || 'none')}
            disabled={!!event || saving} onValueChange={v => { setWorkId(v === 'none' ? null : Number(v)); setDirty(true); }}
            options={[{ value: 'none', label: 'Без проекта' }, ...works.map(w => ({ value: String(w.id), label: w.title }))]} />}
          <label>{call ? 'Тема созвона' : 'Что сделать'}
            <textarea ref={titleRef} rows={1} className="admin-input cw-title-input" required
              maxLength={crm ? 240 : 200} value={title} disabled={saving}
              placeholder={call ? 'Например, обсудить запуск' : 'Например, согласовать объявления'}
              onChange={e => setTitle(e.target.value.replace(/[\r\n]+/g, ' '))}
              onKeyDown={e => {
                if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }} />
          </label>
          <div className="cw-date-fields">
            <label>{call ? 'Дата' : 'Срок'}
              <input className="admin-input" type="date" value={day} disabled={saving} required={call && (!event || !!event.day)}
                onChange={e => setDay(e.target.value)} />
            </label>
            {crm && <label>Моё время
              <input className="admin-input" type="time" value={time} disabled={saving} required={call && (!event || !!event.time)}
                onChange={e => setTime(e.target.value)} />
            </label>}
          </div>
          {crm && <span className="cw-help">{['Время на этом компьютере', clientTime(day, time, client?.timezone_offset)].filter(Boolean).join(' · ')}</span>}
          {!crm && <label>Подробности
            <textarea ref={noteRef} rows={2} maxLength={2000} className="admin-input" value={note} disabled={saving} onChange={e => setNote(e.target.value)} />
          </label>}
          {event?.invoice && <span className="cw-help">Меняется только напоминание. Срок оплаты останется в счёте.</span>}
          {error && <span role="alert" className="cw-error">{error}</span>}
          {discard ? <div className="cw-editor-actions" role="alert">
            <span>Отменить правки?</span>
            <AdminButton onClick={() => setDiscard(false)}>Продолжить</AdminButton>
            <AdminButton tone="danger" onClick={onClose}>Закрыть без сохранения</AdminButton>
          </div> : <div className="cw-editor-actions">
            {origin && <AdminButton tone="quiet" disabled={saving || dirty} onClick={() => onNavigate(origin)}>
              {event?.invoice ? 'К счёту' : event?.crm ? 'К заявке' : workId ? 'К проекту' : 'К клиенту'}
            </AdminButton>}
            <AdminButton onClick={close} disabled={saving}>Отмена</AdminButton>
            <AdminButton tone="primary" type="submit" disabled={!client || !!missingLead || !title.trim() || busy || saving}>
              <Check aria-hidden />{saving ? 'Сохраняем…' : 'Сохранить'}
            </AdminButton>
          </div>}
        </form>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
