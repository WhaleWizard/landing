import { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { confirmAsk, notify } from '../AdminFeedback';
import { promptAsk } from '../AdminPrompt';

interface Props {
  password: string;
  kind: 'client' | 'work';
  id: number;
  onRemoved: () => void;
  disabled?: boolean;
}

interface Preview {
  name: string;
  confirmation: string;
  token: string;
  counts: Record<string, number>;
  totals: { currency: string; cents: number }[];
}

export default function RemoveCrmRecord({ password, kind, id, onRemoved, disabled }: Props) {
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const generation = useRef(0);
  useEffect(() => {
    pending.current = false;
    setBusy(false);
    return () => { generation.current += 1; };
  }, [id, kind, password]);

  const client = kind === 'client';
  const label = client ? 'Удалить клиента' : 'Удалить проект';
  const remove = async () => {
    if (pending.current || disabled) return;
    const current = generation.current;
    pending.current = true;
    setBusy(true);
    const request = async (body: Record<string, unknown>) => {
      const response = await fetch('/api/admin/crm-removal', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'X-Admin-Password': password, 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, id, ...body }),
      });
      const data = await response.json();
      if (!response.ok || !data?.success) throw new Error(data?.error || 'Проверьте соединение и обновите карточку.');
      return data;
    };
    try {
      const preview: Preview = await request({ action: 'preview' });
      const { counts: c, name, confirmation, token } = preview;
      const money = preview.totals.map(({ currency, cents }) =>
        (cents / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ' + currency,
      ).join(', ');
      const keep = client
        ? 'Исходная заявка останется. Все проекты, услуги, заметки и доступы клиента будут удалены.'
        : 'Клиент, исходная заявка и другие проекты останутся.';
      const consequences = [
        keep,
        client ? `Проектов и услуг — ${c.client_work}.` : '',
        `Задач — ${c.client_tasks}, отчётов — ${c.client_work_months + (c.client_months || 0)}, записей времени — ${c.time_entries}, материалов — ${c.client_work_resources}.`,
        `Счетов — ${c.invoices}, записей об оплатах — ${c.invoice_payments}.`,
        money ? `Из поступлений исчезнет ${money}.` : '',
      ].filter(Boolean).join(' ');
      if (current !== generation.current || !await confirmAsk({
        title: `${label} «${name}»?`, description: consequences,
        confirmLabel: 'Продолжить', tone: 'danger',
      })) return;
      if (current !== generation.current) return;
      const answer = await promptAsk({
        title: 'Восстановить данные будет невозможно',
        description: `«${name}» · № ${id}. ${money ? 'Полученные платежи тоже удалятся.' : keep}`,
        label: 'Введите «' + confirmation + '»',
        validate: (value) => value.trim() === confirmation ? '' : 'Введите фразу целиком вместе с номером.',
        confirmLabel: 'Продолжить',
      });
      if (answer?.trim() !== confirmation || current !== generation.current) return;
      if (!await confirmAsk({
        title: `Удалить «${name}» навсегда?`,
        description: money ? `Поступления уменьшатся на ${money}. Деньги клиенту не возвращаются.` : 'Данные не попадут в корзину.',
        tone: 'danger', confirmLabel: 'Удалить навсегда',
      }) || current !== generation.current) return;
      await request({ action: 'remove', confirmation: answer.trim(), token });
      window.dispatchEvent(new CustomEvent('ww-workspace-changed'));
      notify.success(client ? 'Клиент удалён' : 'Проект удалён');
      if (current === generation.current) onRemoved();
    } catch (error) {
      notify.error('Удаление не подтверждено', error instanceof Error ? error.message : 'Обновите список.');
    } finally {
      if (current === generation.current) {
        pending.current = false;
        setBusy(false);
      }
    }
  };

  return (
    // Во время запроса повторный запуск блокирует pending. Оставляем точку возврата
    // фокуса для отмены диалога с клавиатуры.
    <button type="button" className="admin-button admin-button--danger" disabled={disabled}
      aria-disabled={busy || disabled || undefined} aria-busy={busy || undefined} onClick={() => void remove()}>
      <Trash2 aria-hidden="true" /> {label}
    </button>
  );
}
