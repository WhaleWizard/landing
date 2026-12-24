import type { ScheduleRequestItem } from '../hooks/useArticlesApi';
import { memo, useMemo, useRef, useState } from 'react';
import type { Article, ScheduleSaveResult } from '../hooks/useArticlesApi';
import { AdminButton, AdminSelect } from './AdminUI';
import { notify, useConfirm } from './AdminFeedback';
import { searchTitleOf } from './SeoAssistant';
import { ownerToday, ownerTomorrow, planSchedule, type ScheduledItem } from '../../utils/publishSchedule';
import { plural, withPlural } from '../../utils/plural';

/**
 * Расписание публикаций.
 *
 * Владелец пишет статьи пачкой и хочет, чтобы они выходили сами: несколько
 * в день, в случайное время рабочего дня. Панель берёт черновики (и уже
 * запланированные — их можно перераспределить), раскладывает их по дням и
 * сохраняет одним запросом. Сохраняется только статус и дата выхода, текст
 * статей не трогается. До даты выхода статья на сайте не видна, после —
 * появляется сама, без пересборки.
 *
 * Время — по Ташкенту. Ритм по умолчанию — две статьи в день: всплеск из
 * десятков материалов за день на молодом сайте выглядит как массовая
 * генерация.
 */
const PROTECTED_ARTICLE_SLUG = 'kak-meta-ads-i-google-ads-sozdayut-effektivnuyu-voronku-prodazh';
const HOURS = Array.from({ length: 25 }, (_, hour) => ({ value: String(hour), label: `${String(hour).padStart(2, '0')}:00` }));

function isSchedulable(article: Article, now: number): boolean {
  if (article.slug === PROTECTED_ARTICLE_SLUG) return false;
  return article.status === 'draft' || Boolean(article.publishedAt && Date.parse(article.publishedAt) > now);
}

function formatLocal(item: ScheduledItem): string {
  const [year, month, day] = item.localDate.split('-');
  return `${day}.${month}.${year} ${item.localTime}`;
}

function describeState(article: Article): string {
  if (article.status === 'draft') return 'черновик';
  const at = article.publishedAt ? new Date(article.publishedAt) : null;
  return at
    ? `запланирована на ${at.toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`
    : 'запланирована';
}

function PublishSchedulePanel({
  articles,
  onSchedule,
}: {
  articles: Article[];
  onSchedule: (items: ScheduleRequestItem[]) => Promise<ScheduleSaveResult>;
}) {
  const confirmDialog = useConfirm();
  const candidates = useMemo(() => {
    const now = Date.now();
    return articles.filter((article) => isSchedulable(article, now));
  }, [articles]);
  // Keep an existing date unless its current version was explicitly selected.
  // New candidates can arrive asynchronously, so do not snapshot defaults on mount.
  const [selection, setSelection] = useState<Map<string, boolean>>(() => new Map());
  const selectionKey = (article: Article) => JSON.stringify([article.slug, article.status || 'published', article.publishedAt || null]);
  const isSelected = (article: Article) => selection.get(selectionKey(article)) ?? (article.status === 'draft');
  const [startDate, setStartDate] = useState(() => ownerTomorrow());
  const [days, setDays] = useState(21);
  const [perDay, setPerDay] = useState(2);
  const [fromHour, setFromHour] = useState(9);
  const [toHour, setToHour] = useState(21);
  const [shuffle, setShuffle] = useState(true);
  const [plan, setPlan] = useState<ScheduledItem[] | null>(null);
  const [overflow, setOverflow] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const savePending = useRef(false);
  const previewVersions = useRef(new Map<string, Pick<ScheduleRequestItem, 'expectedStatus' | 'expectedPublishedAt'>>());
  const currentVersions = useRef(new Map<string, string>());
  currentVersions.current = new Map(candidates.map((article) => [article.slug, selectionKey(article)]));
  const previewFresh = (rows: ScheduledItem[]) => rows.every(({ slug }) => {
    const old = previewVersions.current.get(slug);
    return !!old && currentVersions.current.get(slug) === JSON.stringify([slug, old.expectedStatus, old.expectedPublishedAt]);
  });

  const selected = candidates.filter(isSelected);
  const titleBySlug = useMemo(() => new Map(articles.map((article) => [article.slug, article.title])), [articles]);

  const resetPlan = () => { setPlan(null); setOverflow([]); };
  const toggle = (article: Article, checked: boolean) => {
    setSelection((current) => new Map(current).set(selectionKey(article), checked));
    resetPlan();
  };

  const buildPlan = () => {
    // `now` обязателен: без него слоты сегодняшнего дня раньше текущего
    // времени выпускали бы статьи сразу и задним числом.
    const result = planSchedule(selected.map((article) => article.slug), { startDate, days, perDay, fromHour, toHour, shuffle, now: Date.now() });
    if (result.error) {
      notify.error('Расписание не собрать', result.error);
      resetPlan();
      return;
    }
    previewVersions.current = new Map(selected.map((a) => [a.slug, {expectedStatus: a.status || 'published', expectedPublishedAt: a.publishedAt || null}]));
    setPlan(result.items);
    setOverflow(result.overflow);
  };

  const savePlan = async () => {
    if (!plan || plan.length === 0 || savePending.current) return;
    savePending.current = true;
    const first = plan.reduce((a, b) => (a.publishedAt < b.publishedAt ? a : b));
    const last = plan.reduce((a, b) => (a.publishedAt > b.publishedAt ? a : b));
    setSaving(true);
    let processed = 0;
    const scheduled: string[] = [];
    const skipped: string[] = [];
    let skippedPast = 0;
    try {
      const confirmed = await confirmDialog({
        title: `Запланировать ${withPlural(plan.length, ['статью', 'статьи', 'статей'])}?`,
        description: `Первая выйдет ${formatLocal(first)}, последняя — ${formatLocal(last)} (время ташкентское). До своей даты статья на сайте не видна. Текст статей не меняется.`,
        confirmLabel: 'Запланировать',
      });
      if (!confirmed) return;
      if (!previewFresh(plan)) {
        resetPlan(); notify.error('Список публикаций изменился', 'Постройте план заново: прежние даты не перезаписаны.'); return;
      }
      // Сервер принимает до двухсот за раз — больше за одну раскладку обычно не бывает.
      while (processed < plan.length) {
        const batch = plan.slice(processed, processed + 200).map(({ slug, publishedAt }) => ({ slug, publishedAt, ...previewVersions.current.get(slug) }));
        const result = await onSchedule(batch);
        scheduled.push(...result.scheduled);
        skipped.push(...result.skipped);
        skippedPast += result.skippedPast?.length ?? 0;
        processed += batch.length;
      }
      if (skipped.length > 0) {
        notify.error(
          `Запланировано: ${scheduled.length}, пропущено: ${skipped.length}`,
          [
            skippedPast ? `Время публикации уже прошло: ${skippedPast}. Постройте новый план для этих статей.` : '',
            skipped.length > skippedPast ? `Недоступно для планирования: ${skipped.length - skippedPast}.` : '',
          ].filter(Boolean).join(' '),
        );
      } else {
        notify.success(`Запланировано: ${withPlural(scheduled.length, ['статья', 'статьи', 'статей'])}`, 'Выйдут сами в назначенное время.');
      }
      resetPlan();
    } catch (error) {
      setPlan(plan.slice(processed));
      const message = error instanceof Error ? error.message : 'Неизвестная ошибка';
      notify.error(processed ? `Запланировано: ${scheduled.length}, пропущено: ${skipped.length}, осталось подтвердить: ${plan.length - processed}` : 'Не удалось подтвердить сохранение расписания', message);
    } finally {
      savePending.current = false;
      setSaving(false);
    }
  };

  if (candidates.length === 0) {
    return (
      <p className="admin-meta">
        Планировать нечего: черновиков нет. Сохраните статьи черновиками — они появятся здесь, и их можно будет разложить по дням.
      </p>
    );
  }

  const byDay = plan
    ? [...plan].sort((a, b) => a.publishedAt.localeCompare(b.publishedAt))
    : [];

  return (
    <div className="space-y-3">
      <p className="admin-meta">
        По умолчанию выбраны только черновики. Чтобы перенести публикацию с уже заданной датой, отметьте её отдельно или нажмите «Все». Время ташкентское.
        Безопасный темп — 2–3 статьи/день; ускорение до 4–5/день включается в разделе «Индексация и Sitemap» при индексации Google &ge; 90%.
      </p>

      <div className="flex items-center justify-between gap-2 text-xs schedule-selection-summary">
        <span>Выбрано {selected.length} из {candidates.length}</span>
        <span className="flex gap-3 schedule-selection-actions">
          <button type="button" className="text-[var(--adm-primary)]" disabled={saving} onClick={() => { setSelection(new Map(candidates.map((a) => [selectionKey(a), true]))); resetPlan(); }}>Все</button>
          <button type="button" className="text-[var(--adm-primary)]" disabled={saving} onClick={() => { setSelection(new Map(candidates.map((a) => [selectionKey(a), false]))); resetPlan(); }}>Ни одной</button>
        </span>
      </div>
      <div className="max-h-48 space-y-1 overflow-y-auto scrollbar-brand">
        {candidates.map((article) => {
          const titleLen = searchTitleOf(article).length;
          const longTitle = titleLen > 60;
          return (
            <label key={article.slug} className="admin-field admin-field--check">
              <input name="scheduleArticleSlug" type="checkbox" checked={isSelected(article)} disabled={saving} onChange={(event) => toggle(article, event.target.checked)} />
              <span className="min-w-0">
                <span className="block truncate">{article.title || article.slug}</span>
                <span className="admin-meta">
                  {describeState(article)}
                  {longTitle ? ` · ⚠ длинный <title> (${titleLen} симв.)` : ''}
                </span>
              </span>
            </label>
          );
        })}
      </div>

      <fieldset className="admin-form-grid" disabled={saving}>
        <label className="admin-field">
          <span className="admin-label">Начать с</span>
          <input id="publish-schedule-start-date" name="scheduleStartDate" className="admin-input" type="date" min={ownerToday()} value={startDate} onChange={(event) => { setStartDate(event.target.value); resetPlan(); }} />
        </label>
        <label className="admin-field">
          <span className="admin-label">Дней</span>
          <input id="publish-schedule-days" name="scheduleDays" className="admin-input" type="number" min={1} max={366} value={days} onChange={(event) => { setDays(Number(event.target.value) || 0); resetPlan(); }} />
        </label>
        <label className="admin-field">
          <span className="admin-label">Статей в день</span>
          <input id="publish-schedule-per-day" name="schedulePerDay" className="admin-input" type="number" min={1} max={12} value={perDay} onChange={(event) => { setPerDay(Number(event.target.value) || 0); resetPlan(); }} />
        </label>
        <AdminSelect label="С" value={String(fromHour)} options={HOURS.slice(0, 24)} onValueChange={(value) => { setFromHour(Number(value)); resetPlan(); }} />
        <AdminSelect label="До" value={String(toHour)} options={HOURS.slice(1)} onValueChange={(value) => { setToHour(Number(value)); resetPlan(); }} />
        <label className="admin-field admin-field--check">
          <input id="publish-schedule-shuffle" name="scheduleShuffle" type="checkbox" checked={shuffle} onChange={(event) => { setShuffle(event.target.checked); resetPlan(); }} />
          <span>Случайный порядок статей</span>
        </label>
      </fieldset>

      <div className="flex flex-wrap gap-2">
        <AdminButton onClick={buildPlan} disabled={selected.length === 0 || saving}>Разложить</AdminButton>
        {plan && plan.length > 0 && (
          <AdminButton tone="primary" onClick={() => void savePlan()} disabled={saving}>
            {saving ? 'Сохраняю…' : `Сохранить расписание (${plan.length})`}
          </AdminButton>
        )}
      </div>

      {plan && (
        <div className="space-y-2">
          {overflow.length > 0 && (
            <p className="admin-meta text-[var(--adm-danger)]">
              Не {plural(overflow.length, ['поместилась', 'поместились', 'поместились'])} {withPlural(overflow.length, ['статья', 'статьи', 'статей'])}: увеличьте число дней или статей в день.
            </p>
          )}
          <ol className="max-h-64 space-y-1 overflow-y-auto scrollbar-brand text-xs">
            {byDay.map((item) => (
              <li key={item.slug} className="flex gap-2">
                <span className="shrink-0 tabular-nums text-[var(--adm-fg)]/60">{formatLocal(item)}</span>
                <span className="min-w-0 truncate">{titleBySlug.get(item.slug) || item.slug}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

// memo: панель получает список и стабильный обработчик — без memo она
// перерисовывалась на каждую букву в редакторе статьи.
export default memo(PublishSchedulePanel);
