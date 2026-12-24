import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CircleDollarSign, FileUp, Plus, RefreshCw, Trash2, Wallet } from 'lucide-react';
import { formatMoney, joinAmounts } from './AttributionCharts';
import { confirmAsk, notify } from './AdminFeedback';
import { toIsoDate } from './plannerModel';

interface SpendEntry {
  id: number;
  day: string;
  source: string;
  campaign: string;
  amount: number;
  currency: string;
  note: string;
}

interface SpendResponse {
  success?: boolean;
  error?: string;
  code?: string;
  migration?: string;
  entries?: SpendEntry[];
  totals?: Array<{ currency: string; amount: number }>;
  /** Всего строк за период; список показывает не больше 2 000 (DA-66). */
  total_rows?: number;
  truncated?: boolean;
  knownSources?: string[];
  saved?: number;
  skipped?: number;
  /** Сколько строк действительно удалено: 0 — её уже не было (DA-98). */
  deleted?: number;
  /** Сколько строк CSV с одинаковым ключом сложено в одну (import_csv). */
  merged?: number;
}

/** Сегодня по календарю владельца: по Гринвичу до пяти утра это ещё «вчера», и сегодняшний расход было не ввести. */
function today(): string {
  return toIsoDate(new Date());
}

function formatDay(day: string): string {
  const parsed = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(parsed.getTime())
    ? day
    : parsed.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', timeZone: 'UTC' });
}

/**
 * Ручной ввод рекламных расходов. Без него воронка не может показать цену
 * лида и окупаемость — эти числа неоткуда взять, и подставлять их нельзя.
 */
export default function AdminAdSpend({
  password,
  days,
  onSaved,
}: {
  password: string;
  days: number;
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<{ days: number; data: SpendResponse } | null>(null);
  const activeData = snapshot?.days === days ? snapshot.data : null;
  const entries = activeData?.entries;
  const totals = activeData?.totals;
  const [knownSources, setKnownSources] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [migration, setMigration] = useState('');
  const [draft, setDraft] = useState({ day: today(), source: '', campaign: '', amount: '', currency: 'USD', note: '' });
  const [csvOpen, setCsvOpen] = useState(false);
  const [csv, setCsv] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const csvRevision = useRef(0);
  const loadSequence = useRef(0);
  const savingRef = useRef(false);

  const load = useCallback(async () => {
    const requestId = ++loadSequence.current;
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`/api/admin/ad-spend?days=${days}&timezone_offset=${new Date().getTimezoneOffset()}`, {
        headers: { 'X-Admin-Password': password },
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const payload = await response.json().catch(() => null) as SpendResponse | null;
      if (requestId !== loadSequence.current) return;
      if (!response.ok || !payload?.success) {
        setMigration(payload?.migration || '');
        throw new Error(payload?.error || `HTTP ${response.status}`);
      }
      setMigration('');
      setSnapshot({ days, data: payload });
      setKnownSources(payload.knownSources || []);
    } catch (loadError) {
      if (requestId === loadSequence.current) setError(loadError instanceof Error ? loadError.message : 'Не удалось загрузить расходы');
    } finally {
      if (requestId === loadSequence.current) setLoading(false);
    }
  }, [days, password]);

  useEffect(() => {
    if (open) void load();
    return () => { loadSequence.current += 1; };
  }, [load, open]);
  const currentLoad = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => {
    currentLoad.current = open ? load : null;
    return () => { currentLoad.current = null; };
  }, [load, open]);

  /** true — сохранилось; false — ошибка показана, введённое остаётся в полях. */
  const post = useCallback(async (body: Record<string, unknown>, success: (payload: SpendResponse) => string): Promise<boolean> => {
    if (savingRef.current) return false;
    savingRef.current = true;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`/api/admin/ad-spend?timezone_offset=${new Date().getTimezoneOffset()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Password': password },
        credentials: 'same-origin',
        body: JSON.stringify({ ...body, days }),
      });
      const payload = await response.json().catch(() => null) as SpendResponse | null;
      if (!response.ok || !payload?.success) {
        setMigration(payload?.migration || '');
        throw new Error(payload?.error || `HTTP ${response.status}`);
      }
      notify.success(success(payload));
      onSaved();
      await currentLoad.current?.();
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Не удалось сохранить расход');
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [days, onSaved, password]);

  // Поля очищаются только после удачного ответа: при ошибке сервера сумма и
  // вставленная выгрузка остаются на месте, чтобы поправить и отправить снова.
  const submitDraft = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft.source.trim()) { setError('Укажите источник — он должен совпадать с utm_source заявок'); return; }
    if (!draft.amount.trim()) { setError('Укажите сумму расхода'); return; }
    const ok = await post({ action: 'upsert', entries: [draft] }, () => `Расход за ${formatDay(draft.day)} сохранён`);
    if (ok) setDraft((current) => current === draft ? { ...current, amount: '', note: '' } : current);
  };

  const changeCsv = (text: string) => {
    csvRevision.current++;
    setCsv(text);
  };

  const importCsv = async () => {
    if (!csv.trim()) { setError('Вставьте содержимое CSV или выберите файл'); return; }
    const revision = csvRevision.current;
    const ok = await post({ action: 'import_csv', csv }, (payload) => (
      `Загружено строк: ${payload.saved || 0}`
      + `${payload.skipped ? `, пропущено: ${payload.skipped}` : ''}`
      + `${payload.merged ? `, объединено: ${payload.merged}` : ''}`
    ));
    if (ok && revision === csvRevision.current) {
      changeCsv('');
      setCsvOpen(false);
    }
  };

  const readFile = async (file: File | null | undefined) => {
    if (!file) return;
    const revision = ++csvRevision.current;
    if (file.size > 512 * 1024) { setError('Файл больше 512 КБ — загрузите выгрузку меньшего периода'); return; }
    setError('');
    try {
      const text = await file.text();
      if (revision === csvRevision.current) setCsv(text);
    } catch {
      if (revision === csvRevision.current) setError('Не удалось прочитать CSV. Выберите файл ещё раз или вставьте данные вручную.');
    }
  };

  const toggleCsv = () => {
    csvRevision.current++;
    setCsvOpen((value) => !value);
  };

  const grouped = useMemo(() => {
    const map = new Map<string, SpendEntry[]>();
    for (const entry of entries ?? []) {
      const list = map.get(entry.day) || [];
      list.push(entry);
      map.set(entry.day, list);
    }
    return [...map.entries()];
  }, [entries]);

  return (
    <section className="admin-panel adm-spend" aria-label="Рекламные расходы">
      <div className="adm-spend__header">
        <div>
          <h3 className="admin-card-title"><Wallet aria-hidden="true" /> Рекламные расходы</h3>
          <p className="admin-hint">
            Единственные данные, которых нет в системе автоматически. Введи их — и воронка покажет цену лида, цену целевого лида и окупаемость.
          </p>
          {Boolean(totals?.length) && (
            <p className="adm-spend__totals">
              За период: {joinAmounts((totals || []).map((total) => formatMoney(total.amount, total.currency)))}
            </p>
          )}
          {activeData?.truncated ? (
            <p className="admin-hint" role="status">
              В списке первые {activeData.entries?.length ?? 0} строк из {activeData.total_rows}. Итог выше посчитан по всем строкам периода.
            </p>
          ) : null}
        </div>
        <button type="button" className="admin-button" onClick={() => {
          if (open) csvRevision.current++;
          setOpen((value) => !value);
        }} aria-expanded={open}>
          <CircleDollarSign aria-hidden="true" /> {open ? 'Свернуть' : 'Ввести расходы'}
        </button>
      </div>

      {open && (
        <div className="adm-spend__body">
          {migration ? (
            <div className="admin-notice admin-notice--warning" role="status">
              Примените миграцию <code>{migration}</code> к production D1 — до неё расходы негде хранить.
            </div>
          ) : null}
          {error ? <div className="admin-notice admin-notice--danger" role="alert">{error}</div> : null}
          {notice ? <div className="admin-notice admin-notice--success" role="status">{notice}</div> : null}

          <form className="adm-spend__form" onSubmit={submitDraft}>
            <label className="admin-field">
              <span className="admin-label">Дата</span>
              <input id="admin-spend-day" name="spendDay" type="date" value={draft.day} max={today()} required onChange={(event) => setDraft({ ...draft, day: event.target.value })} />
            </label>
            <label className="admin-field">
              <span className="admin-label">Источник</span>
              <input
                id="admin-spend-source"
                list="adm-spend-sources"
                name="spendSource"
                type="text"
                placeholder="google, facebook…"
                value={draft.source}
                required
                onChange={(event) => setDraft({ ...draft, source: event.target.value })}
              />
              <datalist id="adm-spend-sources">
                {knownSources.map((source) => <option key={source} value={source} />)}
              </datalist>
            </label>
            <label className="admin-field">
              <span className="admin-label">Кампания</span>
              <input
                id="admin-spend-campaign"
                name="spendCampaign"
                type="text"
                placeholder="необязательно"
                value={draft.campaign}
                onChange={(event) => setDraft({ ...draft, campaign: event.target.value })}
              />
            </label>
            <label className="admin-field adm-spend__amount">
              <span className="admin-label">Сумма, $</span>
              <input
                id="admin-spend-amount"
                name="spendAmount"
                type="text"
                inputMode="decimal"
                placeholder="0"
                value={draft.amount}
                required
                onChange={(event) => setDraft({ ...draft, amount: event.target.value })}
              />
            </label>
            <div className="adm-spend__form-actions">
              <button type="submit" className="admin-button admin-button--primary" disabled={saving}>
                <Plus aria-hidden="true" /> {saving ? 'Сохраняю…' : 'Добавить'}
              </button>
              <button type="button" className="admin-button admin-button--quiet" onClick={toggleCsv}>
                <FileUp aria-hidden="true" /> Загрузить CSV
              </button>
            </div>
          </form>

          <p className="admin-hint">
            Повторный ввод той же даты, источника и кампании заменяет сумму — задвоения не будет.
          </p>

          {csvOpen && (
            <div className="adm-spend__csv">
              <p className="admin-hint">
                Нужны колонки с датой и суммой: <code>date</code>/<code>день</code> и <code>amount</code>/<code>сумма</code>.
                Необязательные: <code>source</code>, <code>campaign</code>. Суммы читаются как доллары.
              </p>
              <input
                ref={fileRef}
                id="admin-spend-csv-file"
                name="spendCsvFile"
                type="file"
                accept=".csv,text/csv,text/plain"
                className="adm-spend__file"
                aria-label="Файл CSV с расходами"
                onChange={(event) => { void readFile(event.target.files?.[0]); event.target.value = ''; }}
              />
              <textarea
                id="admin-spend-csv-text"
                name="spendCsvText"
                value={csv}
                onChange={(event) => changeCsv(event.target.value)}
                rows={6}
                spellCheck={false}
                placeholder={'date,source,campaign,amount,currency\n2026-07-01,facebook,retargeting,120.50,USD'}
                aria-label="Содержимое CSV"
              />
              <div className="adm-spend__form-actions">
                <button type="button" className="admin-button admin-button--primary" onClick={() => void importCsv()} disabled={saving}>
                  <FileUp aria-hidden="true" /> {saving ? 'Загружаю…' : 'Загрузить'}
                </button>
                <button type="button" className="admin-button admin-button--quiet" onClick={() => { changeCsv(''); setCsvOpen(false); }}>Отмена</button>
              </div>
            </div>
          )}

          <div className="adm-spend__list-head">
            <strong>{activeData ? `Введено строк: ${entries?.length ?? 0}` : 'Расходы за период'}</strong>
            <button type="button" className="admin-button admin-button--quiet" onClick={() => void load()} disabled={loading}>
              <RefreshCw className={loading ? 'animate-spin' : ''} aria-hidden="true" /> Обновить
            </button>
          </div>

          {loading && !activeData ? <p className="admin-muted" role="status">Загружаю расходы…</p> : null}
          {!loading && activeData && !entries?.length && !migration && !error ? (
            <div className="admin-empty">
              <div>
                <strong>Расходов пока нет</strong>
                <p>Добавь первую строку — воронка сразу пересчитает цену лида и окупаемость.</p>
              </div>
            </div>
          ) : null}

          {grouped.map(([day, rows]) => (
            <div className="adm-spend__day" key={day}>
              <h4>{formatDay(day)}</h4>
              <ul>
                {rows.map((row) => (
                  <li key={row.id}>
                    <span className="adm-spend__source">{row.source}{row.campaign ? ` / ${row.campaign}` : ''}</span>
                    <span className="adm-spend__value">{formatMoney(row.amount, row.currency)}</span>
                    {row.note ? <span className="adm-spend__note">{row.note}</span> : null}
                    <button
                      type="button"
                      className="admin-icon-button admin-icon-button--danger"
                      aria-label={`Удалить расход ${row.source} за ${formatDay(row.day)}`}
                      disabled={saving}
                      onClick={() => {
                        void confirmAsk({
                          title: 'Удалить расход?',
                          description: `${row.source} за ${formatDay(row.day)} — ${formatMoney(row.amount, row.currency)}.`,
                          confirmLabel: 'Удалить',
                          tone: 'danger',
                        }).then((ok) => {
                          if (ok) void post({ action: 'delete', id: row.id }, (payload) => (payload.deleted === 0 ? 'Строка уже была удалена' : 'Строка удалена'));
                        });
                      }}
                    >
                      <Trash2 aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
