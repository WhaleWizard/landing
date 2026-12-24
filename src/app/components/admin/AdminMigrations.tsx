import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Clock, Copy, Database, RefreshCw } from 'lucide-react';
import { AdminBlank, AdminSectionSkeleton, notify } from './AdminFeedback';
import { AdminButton, AdminPanel, AdminSectionHeading } from './AdminUI';
import { withPlural } from '../../utils/plural';

/**
 * Раздел «Миграции»: что применено в базе, а что ещё ждёт.
 *
 * Раннера миграций в проекте нет — владелец применяет их вручную в консоли D1.
 * До этого раздела узнать состояние базы можно было только косвенно: открыть
 * раздел админки и посмотреть, не ругается ли он на отсутствующую таблицу.
 */

type MigrationState = 'applied' | 'pending' | 'partial';

interface MigrationRow {
  file: string;
  number: string;
  state: MigrationState;
  unlocks: string;
  missing: string[];
  checked: number;
  found: number;
}

interface MigrationsResponse {
  success?: boolean;
  error?: string;
  code?: string;
  total?: number;
  applied?: number;
  pending?: number;
  partial?: number;
  next?: string | null;
  migrations?: MigrationRow[];
}

const STATE_LABEL: Record<MigrationState, string> = {
  applied: 'Применена',
  pending: 'Ждёт',
  partial: 'Применена частично',
};

function StateIcon({ state }: { state: MigrationState }) {
  if (state === 'applied') return <CheckCircle2 aria-hidden="true" />;
  if (state === 'partial') return <AlertTriangle aria-hidden="true" />;
  return <Clock aria-hidden="true" />;
}

function MigrationCard({ row, password, isNext }: { row: MigrationRow; password: string; isNext: boolean }) {
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [manualSql, setManualSql] = useState('');
  const copyTimer = useRef<number | null>(null);

  useEffect(() => () => {
    if (copyTimer.current !== null) {
      window.clearTimeout(copyTimer.current);
      copyTimer.current = null;
    }
  }, []);

  const copySql = async () => {
    setLoading(true);
    setCopied(false);
    const sqlPromise = (async () => {
      const response = await fetch(`/api/admin/migrations?sql=${encodeURIComponent(row.file)}`, {
        headers: { 'X-Admin-Password': password },
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const data = await response.json().catch(() => null) as { sql?: string } | null;
      if (!response.ok || !data?.sql) throw new Error('Не удалось загрузить текст миграции');
      return data.sql;
    })();
    try {
      // Safari разрешает запись в буфер только в ответ на нажатие и считает
      // жест истёкшим, пока идёт запрос. `ClipboardItem` с обещанием
      // запускает запись сразу, а текст подставляет, когда он загрузится.
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const blob = sqlPromise.then((sql) => new Blob([sql], { type: 'text/plain' }));
        void blob.catch(() => undefined);
        const item = new ClipboardItem({ 'text/plain': blob });
        await navigator.clipboard.write([item]);
      } else {
        await navigator.clipboard.writeText(await sqlPromise);
      }
      setManualSql('');
      setCopied(true);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => {
        setCopied(false);
        copyTimer.current = null;
      }, 2000);
    } catch {
      const sql = await sqlPromise.catch(() => '');
      setManualSql(sql);
      if (!sql) notify.error('Не удалось загрузить текст миграции', 'Попробуйте ещё раз через минуту или скопируйте его из папки migrations в репозитории');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AdminPanel className={`admin-mig-card admin-mig-card--${row.state}${isNext ? ' admin-mig-card--next' : ''}`}>
      <div className="admin-mig-card__head">
        <span className="admin-mig-card__number">{row.number}</span>
        <span className={`admin-badge admin-mig-state admin-mig-state--${row.state}`}>
          <StateIcon state={row.state} />
          {STATE_LABEL[row.state]}
        </span>
      </div>

      <p className="admin-mig-card__unlocks">{row.unlocks}</p>

      <p className="admin-mig-card__file"><code>{row.file}</code></p>

      {row.state === 'applied' ? (
        <p className="admin-mig-card__note admin-mig-card__note--quiet">
          {withPlural(row.checked, ['изменение', 'изменения', 'изменений'])} схемы на месте.
        </p>
      ) : (
        <div className="admin-mig-card__missing">
          <p className="admin-mig-card__note">
            {row.state === 'partial'
              ? `Выполнена не до конца: на месте ${row.found} из ${row.checked}. Не запускайте весь SQL повторно. Сверьте схему с резервной копией и примените только отсутствующие изменения.`
              : `Не применена: ни одного из ${row.checked} изменений схемы нет.`}
          </p>
          <ul>
            {row.missing.slice(0, 6).map((item) => <li key={item}>{item}</li>)}
            {row.missing.length > 6 ? <li className="admin-mig-more">и ещё {row.missing.length - 6}</li> : null}
          </ul>
        </div>
      )}

      <div className="admin-mig-card__actions">
        <AdminButton tone={isNext ? 'primary' : 'quiet'} compact onClick={copySql} disabled={loading}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? 'Скопировано' : loading ? 'Читаю…' : 'Скопировать SQL'}
        </AdminButton>
      </div>
      {manualSql && <label className="admin-field">
        <span className="admin-label">Скопируйте SQL вручную</span>
        <textarea name="manualMigrationSql" className="admin-input" rows={5} dir="ltr" readOnly value={manualSql} onFocus={(event) => event.currentTarget.select()} />
      </label>}
    </AdminPanel>
  );
}

/** Состояние миграций базы: что применено, что ждёт и что применять следующим. */
export default function AdminMigrations({ password }: { password: string }) {
  const [data, setData] = useState<MigrationsResponse | null>(null);
  const [failure, setFailure] = useState<{ message: string; code?: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [onlyPending, setOnlyPending] = useState(false);
  const loadSequence = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++loadSequence.current;
    setLoading(true);
    setFailure(null);
    try {
      const response = await fetch('/api/admin/migrations', {
        headers: { 'X-Admin-Password': password },
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const payload = await response.json().catch(() => null) as MigrationsResponse | null;
      if (requestId !== loadSequence.current) return;
      if (!response.ok || !payload?.success || !Array.isArray(payload.migrations)
        || ![payload.total, payload.applied, payload.pending, payload.partial].every(Number.isInteger)) {
        setFailure({ message: payload?.error || 'Не удалось прочитать состояние базы', code: payload?.code });
        return;
      }
      setData(payload);
    } catch {
      if (requestId === loadSequence.current) setFailure({ message: 'Не удалось прочитать состояние базы' });
    } finally {
      if (requestId === loadSequence.current) setLoading(false);
    }
  }, [password]);

  const invalidateLoad = useCallback(() => { loadSequence.current++; }, []);
  useEffect(() => {
    void load();
    return invalidateLoad;
  }, [invalidateLoad, load]);

  const rows = useMemo(() => {
    const all = data?.migrations || [];
    // Свежие сверху: неприменённые почти всегда последние по номеру, и листать
    // до них снизу пришлось бы каждый раз.
    const ordered = [...all].reverse();
    return onlyPending ? ordered.filter((row) => row.state !== 'applied') : ordered;
  }, [data, onlyPending]);

  if (loading && !data) return <AdminSectionSkeleton tiles={3} rows={6} />;

  if (!data?.success) {
    return (
      <div className="admin-mig">
        <AdminSectionHeading title="Миграции" description="Что применено в базе, а что ещё ждёт." />
        <AdminBlank
          icon={<Database />}
          title={failure?.code === 'D1_NOT_BOUND' ? 'Локально состояние не читается' : 'Не удалось прочитать состояние'}
          text={failure?.message || 'Состояние миграций читается из базы и доступно на production.'}
          actions={<AdminButton onClick={() => void load()}><RefreshCw aria-hidden="true" /> Обновить</AdminButton>}
        />
      </div>
    );
  }

  const pendingTotal = (data.pending || 0) + (data.partial || 0);

  return (
    <div className="admin-mig">
      <AdminSectionHeading
        title="Миграции"
        description="Что уже применено в базе, а что ещё ждёт. Состояние читается из самой схемы, а не из записей о ней."
        action={(
          <AdminButton compact onClick={() => void load()} disabled={loading}>
            <RefreshCw aria-hidden="true" /> Обновить
          </AdminButton>
        )}
      />

      {failure && (
        <div className="admin-notice admin-notice--warning" role="alert">
          {failure.message}. Показан последний успешный результат проверки.
        </div>
      )}

      <div className="admin-mig-summary">
        <AdminPanel className="admin-mig-stat">
          <span className="admin-mig-stat__value">{data.applied}</span>
          <span className="admin-mig-stat__label">из {data.total} применено</span>
        </AdminPanel>
        <AdminPanel className="admin-mig-stat">
          <span className="admin-mig-stat__value">{data.pending}</span>
          <span className="admin-mig-stat__label">ждут применения</span>
        </AdminPanel>
        <AdminPanel className="admin-mig-stat">
          <span className="admin-mig-stat__value">{data.partial}</span>
          <span className="admin-mig-stat__label">выполнены не до конца</span>
        </AdminPanel>
      </div>

      {!loading && !failure && (pendingTotal === 0 ? (
        <AdminPanel className="admin-mig-banner admin-mig-banner--ok">
          <CheckCircle2 aria-hidden="true" />
          <div>
            <strong>База в актуальном состоянии</strong>
            <p>Все миграции применены. Применять нечего.</p>
          </div>
        </AdminPanel>
      ) : (
        <AdminPanel className="admin-mig-banner admin-mig-banner--todo">
          <Clock aria-hidden="true" />
          <div>
            <strong>Следующая по порядку — {data.next?.slice(0, 4)}</strong>
            <p>
              Применять строго по возрастанию номера: поздние миграции опираются на таблицы ранних.
              Скопируйте SQL кнопкой и выполните в консоли D1, затем обновите этот раздел.
            </p>
          </div>
        </AdminPanel>
      ))}

      <AdminPanel className="admin-mig-filter">
        <label>
          <input
            id="admin-migrations-only-pending"
            name="onlyPendingMigrations"
            type="checkbox"
            checked={onlyPending}
            onChange={(input) => setOnlyPending(input.target.checked)}
          />
          Показывать только неприменённые
        </label>
      </AdminPanel>

      {rows.length ? (
        <div className="admin-mig-list">
          {rows.map((row) => (
            <MigrationCard key={row.file} row={row} password={password} isNext={!loading && !failure && row.file === data.next} />
          ))}
        </div>
      ) : (
        <AdminBlank
          icon={<CheckCircle2 />}
          title="Неприменённых нет"
          text="Все миграции на месте — снимите галочку, чтобы увидеть список целиком."
        />
      )}
    </div>
  );
}
