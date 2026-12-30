import { useState } from 'react';
import { Link2, ReceiptText, Unlink } from 'lucide-react';
import type { WorkspaceTarget } from '../../../../shared/admin-workspace';
import type { ReceiptBreakdown, ReceiptCandidate } from '../../../../shared/attribution-insights';
import { formatMoney, formatNumber } from './AttributionCharts';
import '../../../styles/admin-attribution-insights.css';

const block = 6;
const money = (row: {cents: number; currency: string}) => formatMoney(row.cents / 100, row.currency);

export default function RevenueSources({ report, onNavigate, password, disabled, onRefresh }: {
  report?: ReceiptBreakdown | null;
  onNavigate?: (target: WorkspaceTarget) => void;
  password: string;
  disabled: boolean;
  onRefresh: () => void;
}) {
  const [page, setPage] = useState(0);
  const [confirm, setConfirm] = useState<ReceiptCandidate | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const rows = report?.candidates ?? [];
  const lastPage = Math.ceil(rows.length / block) - 1;
  const active = Math.min(page, Math.max(0, lastPage));
  const pending = rows.filter(row => !row.confirmed).length;

  async function submit(row: ReceiptCandidate) {
    if (busy || disabled || row !== confirm) return;
    setBusy(true);
    setFeedback('');
    setError('');
    const { paymentId, invoiceId, currency, paidOn, cents, leadId, placementId, placementRevision, revision } = row;
    try {
      const response = await fetch('/api/admin/receipt-source?timezone_offset=' + new Date().getTimezoneOffset(), {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'X-Admin-Password': password, 'Content-Type': 'application/json' },
        body: JSON.stringify({action: row.confirmed ? 'unlink' : 'link', paymentId, invoiceId, currency,
          paidOn, cents, leadId, placementId, placementRevision, revision}),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.success) {
        setError(body?.error || 'Обновите воронку и проверьте связь.');
      } else {
        setFeedback((row.confirmed ? 'Связь снята' : 'Источник подтверждён') + ' · ' + money(row) + ' · ' + row.title);
        onRefresh();
      }
    } catch {
      setError('Ответ не получен. Обновите воронку перед повторной сверкой.');
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  return (
    <section className="admin-panel adm-card attr-insights" aria-label="Поступления по источникам">
      <header className="adm-card__head">
        <h3 className="admin-card-title"><ReceiptText aria-hidden="true" /> Поступления по источникам</h3>
        <p className="admin-hint">Оплаты по дате поступления за выбранный период. В источник попадают только подтверждённые суммы.</p>
      </header>
      {!report ? <p className="admin-hint">Данные по оплатам недоступны. Проверьте раздел «Финансы».</p> : (
        <>
          {report.totals.length === 0 && <p className="admin-hint">За этот период поступлений с указанной датой нет.</p>}
          {report.totals.map(total => (
            <div key={total.currency} className="attr-insights__balance">
              <div className="attr-insights__amounts">
                <div>Получено<strong>{money(total)}</strong></div>
                <div>Подтверждено<strong>{report.ready ? formatMoney(total.matched / 100, total.currency) : '—'}</strong></div>
                <div>Без источника<strong>{report.ready ? formatMoney((total.cents - total.matched) / 100, total.currency) : '—'}</strong></div>
              </div>
              {report.ready && <>
                <div className="attr-insights__meter" aria-hidden="true"><span style={{width: 100 * total.matched / total.cents + '%'}} /></div>
                {total.matched > 0 && <div className="attr-insights__line">
                  {report.sources.filter(item => item.currency === total.currency).map(item =>
                    <span key={item.source}>{item.source} · <b>{money(item)}</b></span>)}
                </div>}
              </>}
            </div>
          ))}
          {report.undated > 0 && <p className="admin-hint">Вне периода · оплат без даты {formatNumber(report.undated)}.</p>}
          {!report.ready && <p className="admin-hint">Для сверки нужны журнал платежей и миграции 0055 и 0056.</p>}
          {report.ready && report.totals.length > 0 && (
            <details className="attr-insights__review">
              <summary>Сверка оплат · к проверке {pending} · подтверждено {rows.length - pending}</summary>
              <p className="admin-hint">Здесь только клиенты с одной заявкой, согласием на маркетинг и точным совпадением четырёх UTM-меток с вашим размещением. Проверяйте каждую оплату отдельно. Снятие связи не меняет счёт или оплату.</p>
              {rows.length === 0 && <p className="admin-hint">Подходящих совпадений пока нет.</p>}
              {error && <p role="alert" className="admin-notice admin-notice--warning">{error}</p>}
              {feedback && <p role="status" className="admin-hint">{feedback}</p>}
              {rows.slice(active * block, (active + 1) * block).map(row => (
                <div key={row.paymentId} className="attr-insights__payment">
                  <div>
                    <strong>{money(row)} · {row.paidOn.split('-').reverse().join('.')}</strong>
                    <div className="attr-insights__line">
                      {onNavigate ? <>
                        <button type="button" className="attr-insights__link" onClick={() => onNavigate({section:'finance',invoiceId:row.invoiceId})}>Счёт {row.invoice || '№' + row.invoiceId}</button>
                        <button type="button" className="attr-insights__link" onClick={() => onNavigate({section:'leads',leadId:row.leadId})}>Заявка №{row.leadId}</button>
                      </> : <span>Счёт {row.invoice || '№' + row.invoiceId} · Заявка №{row.leadId}</span>}
                      <span>Платёж №{row.paymentId}</span>
                    </div>
                  </div>
                  <div><strong>{row.title}</strong><p className="admin-hint">{[row.source,row.medium,row.campaign,row.content].join(' / ')}</p></div>
                  <div className="attr-insights__line">
                    {row === confirm ? <>
                      <button type="button" className="admin-button admin-button--compact admin-button--primary" disabled={busy || disabled} onClick={() => void submit(row)}>
                        {busy ? 'Сохраняю…' : row.confirmed ? 'Да, снять связь' : 'Да, связать'}
                      </button>
                      <button type="button" className="admin-button admin-button--compact admin-button--quiet" disabled={busy} onClick={() => setConfirm(null)}>Отмена</button>
                    </> : (
                      <button type="button" disabled={busy || disabled} className="admin-button admin-button--compact"
                        onClick={() => { setConfirm(row); setError(''); setFeedback(''); }}>
                        {row.confirmed ? <><Unlink aria-hidden="true" /> Снять связь</> : <><Link2 aria-hidden="true" /> Связать с рекламой</>}
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {lastPage > 0 && <div className="attr-insights__line">
                <button disabled={busy || !active} type="button" className="admin-button admin-button--compact" onClick={() => {setConfirm(null); setPage(active - 1);}}>Назад</button>
                <span>{active + 1} из {lastPage + 1}</span>
                <button disabled={busy || active === lastPage} type="button" className="admin-button admin-button--compact" onClick={() => {setConfirm(null); setPage(active + 1);}}>Далее</button>
              </div>}
            </details>
          )}
        </>
      )}
    </section>
  );
}
