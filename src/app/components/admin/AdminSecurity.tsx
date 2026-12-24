import { useWorkspaceGuard } from './workspace/useWorkspaceGuard';
import { useCallback, useEffect, useState } from 'react';
import { Copy, KeyRound, LogOut, ShieldCheck, ShieldOff } from 'lucide-react';
import { AdminButton, AdminPanel, AdminSectionHeading } from './AdminUI';
import { notify, useConfirm } from './AdminFeedback';

/**
 * Вход в админку: двухфакторная защита и выход.
 *
 * За одним паролем здесь лежат контакты клиентов, финансы и договоры, поэтому
 * пароля мало. Второй фактор — обычный одноразовый код из приложения
 * (Google Authenticator и любое совместимое).
 *
 * QR-кода нет намеренно: ради одной страницы настройки пришлось бы тащить в
 * сборку генератор QR. Google Authenticator умеет «Ввести ключ настройки»
 * руками, а ключ показывается группами по четыре символа, чтобы его можно
 * было спокойно перепечатать.
 */

interface TwoFactorState {
  configured: boolean;
  enabled: boolean;
  backupCodesLeft: number;
  migrationRequired?: boolean;
}

type SetupData = {
  secretForHuman: string;
  otpauthUri: string;
  account: string;
};

const ERROR_TEXT: Record<string, string> = {
  invalid_code: 'Код не подошёл. Проверьте время на телефоне и введите свежий',
  password_required: 'Введите пароль от админки',
  invalid_credentials: 'Неверный пароль',
  setup_required: 'Сначала создайте ключ',
  disable_first: 'Защита уже включена — сначала выключите её кодом из приложения',
  network: 'Не удалось связаться с сервером. Попробуйте ещё раз.',
};

async function callAuth(body: Record<string, unknown>): Promise<{ ok: boolean; payload: Record<string, unknown> | null }> {
  try {
    const res = await fetch('/api/admin/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    });
    const payload = await res.json().catch(() => null) as Record<string, unknown> | null;
    return { ok: res.ok && payload?.success === true, payload };
  } catch {
    return { ok: false, payload: { error: 'network' } };
  }
}

function describeError(payload: Record<string, unknown> | null): string {
  // Собственный ключ карты, а не любой: код ответа `toString` вернул бы
  // функцию вместо текста. То же сделано на экране входа.
  const code = String(payload?.error || '');
  return Object.prototype.hasOwnProperty.call(ERROR_TEXT, code)
    ? ERROR_TEXT[code]
    : 'Не получилось. Попробуйте ещё раз';
}

export default function AdminSecurity() {
  const confirmAsk = useConfirm();
  const [state, setState] = useState<TwoFactorState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [statusError, setStatusError] = useState('');

  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<SetupData | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  // One-time codes must never persist in browser storage; warn before leaving instead.
  useWorkspaceGuard(Boolean(backupCodes?.length));

  const refresh = useCallback(async () => {
    setLoading(true);
    setStatusError('');
    const { ok, payload } = await callAuth({ action: 'status' });
    const twoFactor = payload?.twoFactor as TwoFactorState | undefined;
    if (ok && typeof twoFactor?.enabled === 'boolean') setState(twoFactor);
    else setStatusError('Не удалось проверить состояние двухфакторной защиты.');
    setLoading(false);
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const startSetup = async () => {
    if (!password.trim()) {
      notify.error('Нужен пароль', 'Введите пароль от админки — он подтверждает, что это вы.');
      return;
    }
    setBusy(true);
    const { ok, payload } = await callAuth({ action: 'setup', password });
    setBusy(false);
    if (!ok) {
      notify.error('Не удалось создать ключ', describeError(payload));
      return;
    }
    setSetup({
      secretForHuman: String(payload?.secretForHuman || ''),
      otpauthUri: String(payload?.otpauthUri || ''),
      account: String(payload?.account || ''),
    });
    setBackupCodes(null);
  };

  const confirmSetup = async () => {
    setBusy(true);
    const { ok, payload } = await callAuth({ action: 'enable', password, code });
    setBusy(false);
    if (!ok) {
      notify.error('Код не принят', describeError(payload));
      return;
    }
    const codes = Array.isArray(payload?.backupCodes) ? (payload.backupCodes as string[]) : [];
    setBackupCodes(codes);
    setSetup(null);
    setCode('');
    setPassword('');
    await refresh();
    notify.success('Двухфакторная защита включена', 'Сохраните резервные коды — они показываются один раз.');
  };

  const disable = async () => {
    const sure = await confirmAsk({
      title: 'Выключить двухфакторную защиту?',
      description: 'Админка снова будет открываться одним паролем. За ним лежат контакты клиентов и финансы.',
      confirmLabel: 'Выключить',
      tone: 'danger',
    });
    if (!sure) return;

    setBusy(true);
    const { ok, payload } = await callAuth({ action: 'disable', password, code });
    setBusy(false);
    if (!ok) {
      notify.error('Не выключено', describeError(payload));
      return;
    }
    setCode('');
    setPassword('');
    await refresh();
    notify.success('Двухфакторная защита выключена', 'Включить обратно можно в любой момент.');
  };

  const logout = async () => {
    setBusy(true);
    const { ok, payload } = await callAuth({ action: 'logout' });
    if (ok) window.location.reload();
    else {
      setBusy(false);
      notify.error('Не удалось выйти', describeError(payload));
    }
  };

  const copy = async (value: string, what: string) => {
    try {
      await navigator.clipboard.writeText(value);
      notify.success('Скопировано', what);
    } catch {
      notify.error('Не удалось скопировать', 'Выделите текст и скопируйте вручную.');
    }
  };

  if (loading && !backupCodes) {
    return (
      <AdminPanel className="p-6 admin-stack admin-security-panel">
        <AdminSectionHeading title="Вход в админку" description="Проверяю настройки…" />
      </AdminPanel>
    );
  }

  return (
    <AdminPanel className="p-6 admin-stack admin-security-panel">
      <AdminSectionHeading
        title="Вход в админку"
        description="Пароль плюс одноразовый код из приложения на телефоне."
        action={<AdminButton tone="quiet" disabled={busy} onClick={() => { void logout(); }}><LogOut aria-hidden="true" /> Выйти</AdminButton>}
      />

      {statusError && <div className="admin-notice admin-notice--warning" role="alert">
        <p>{statusError}</p>
        <AdminButton compact disabled={loading || busy} onClick={() => void refresh()}>Повторить проверку</AdminButton>
      </div>}

      {backupCodes ? (
        <div className="admin-stack">
          <p className="admin-meta">
            <ShieldCheck aria-hidden="true" /> Готово. <b>Сохраните резервные коды в менеджер паролей прямо сейчас</b> — второй раз
            они не показываются. Каждый работает один раз и заменяет код из приложения, если телефон потерян.
          </p>
          <p className="admin-secret">{backupCodes.join('   ')}</p>
          <div className="admin-row-actions">
            <AdminButton tone="quiet" onClick={() => { void copy(backupCodes.join('\n'), 'Резервные коды'); }}>
              <Copy aria-hidden="true" /> Скопировать коды
            </AdminButton>
            <AdminButton tone="primary" onClick={() => setBackupCodes(null)}>Я сохранил</AdminButton>
          </div>
        </div>
      ) : statusError || !state ? null : state.migrationRequired ? (
        <p className="admin-meta">
          Для проверки двухфакторной защиты нужна миграция <code>0036_admin_2fa.sql</code>. Примените её в консоли D1. Пока состояние защиты не подтверждено, вход по одному паролю недоступен.
        </p>
      ) : state?.enabled ? (
        <form className="admin-security-form" onSubmit={(e) => { e.preventDefault(); void disable(); }}>
          <p className="admin-meta admin-security-status">
            <ShieldCheck aria-hidden="true" /> Защита включена. Резервных кодов осталось: {state.backupCodesLeft}.
          </p>
          <div className="admin-field">
            <label htmlFor="sec-password" className="admin-label">Пароль от админки</label>
            <input id="sec-password" type="password" autoComplete="current-password" className="admin-input" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <div className="admin-field">
            <label htmlFor="sec-code" className="admin-label">Код из приложения или резервный код</label>
            {/* Не numeric: резервный код из букв и дефиса на цифровой клавиатуре iPhone не набрать. */}
            <input id="sec-code" type="text" inputMode="text" autoComplete="one-time-code" autoCapitalize="none" autoCorrect="off" spellCheck={false} className="admin-input" value={code} onChange={(e) => setCode(e.target.value)} />
          </div>
          <AdminButton type="submit" tone="danger" disabled={busy}>
            <ShieldOff aria-hidden="true" /> Выключить защиту
          </AdminButton>
        </form>
      ) : setup ? (
        <form className="admin-stack" onSubmit={(e) => { e.preventDefault(); void confirmSetup(); }}>
          <p className="admin-meta">
            Откройте Google Authenticator → «Добавить» → <b>«Ввести ключ настройки»</b>. Название — {setup.account},
            тип ключа — «По времени».
          </p>
          <div className="admin-field">
            <span className="admin-label">Ключ</span>
            <p className="admin-secret">{setup.secretForHuman}</p>
            <AdminButton compact tone="quiet" onClick={() => { void copy(setup.secretForHuman.replace(/\s+/g, ''), 'Ключ настройки'); }}>
              <Copy aria-hidden="true" /> Скопировать ключ
            </AdminButton>
          </div>
          <div className="admin-field">
            <label htmlFor="sec-confirm" className="admin-label">Код из приложения</label>
            <input id="sec-confirm" type="text" inputMode="numeric" autoComplete="one-time-code" placeholder="6 цифр" className="admin-input" value={code} onChange={(e) => setCode(e.target.value)} />
            <p className="admin-meta">Введите текущий код — так проверяется, что приложение настроено верно.</p>
          </div>
          <div className="admin-row-actions">
            <AdminButton type="submit" tone="primary" disabled={busy}>Включить защиту</AdminButton>
            <AdminButton tone="quiet" disabled={busy} onClick={() => { setSetup(null); setCode(''); }}>Отмена</AdminButton>
          </div>
        </form>
      ) : (
        <form className="admin-stack" onSubmit={(e) => { e.preventDefault(); void startSetup(); }}>
          <p className="admin-meta">
            Сейчас админка открывается одним паролем. Второй фактор закрывает случай, когда пароль утёк: без телефона
            войти всё равно нельзя.
          </p>
          <div className="admin-field">
            <label htmlFor="sec-start-password" className="admin-label">Пароль от админки</label>
            <input id="sec-start-password" type="password" autoComplete="current-password" className="admin-input" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <AdminButton type="submit" tone="primary" disabled={busy}>
            <KeyRound aria-hidden="true" /> Настроить код на телефоне
          </AdminButton>
        </form>
      )}
    </AdminPanel>
  );
}
